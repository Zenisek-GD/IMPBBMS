import {checkReceipt, orderPacket,canReadPacket} from "../services/procurementPacket.js";
import { fundingIncludes, fundingYearCondition, fundingYearOf, procurementProvenanceOf } from "../services/fundingYear.js";
import { Op } from "sequelize";
import { sequelize } from "../models/db.js";
import {
  Contract,
  Delivery,
  originalAmountOf,
  VARIATION_ORDER_CEILING_RATE,
} from "../models/contractModel.js";
import { Award, Rfq } from "../models/biddingModel.js";
import { Invoice } from "../models/paymentModel.js";
import { Vendor } from "../models/vendorModel.js";
import { User } from "../models/userModel.js";
import {
  Security,
  SECURITY_FORMS,
  PERFORMANCE_SECURITY_RATES,
  requiredPerformanceSecurity,
  WARRANTY_SECURITY_RATE,
} from "../models/securityModel.js";
import { notifyByPermission, notifyUsers, NOTIFICATION_EVENTS } from "../services/notifier.js";
import { auditFromRequest, AUDIT_ACTIONS, withAuditTransaction } from "../services/auditLog.js";
import { nextSequenceNo, withSequenceRetry } from "../services/sequenceNo.js";
import { parseListParams, pageEnvelope, searchCondition } from "../services/listQuery.js";
import { actorAudit, workflowError } from "../services/workflowSupport.js";
import { missingOptionalValue, validDateOnly } from "../services/procurementInformation.js";
import { archivedHistoricalIds, assertOperationalContract } from "../services/historicalAwards.js";
import {
  findSupplyDelivery, fulfillmentTypeOf, loadSupplyStages, supplyFiscalYear,
  supplyAssignment, supplyRecipients, supplyTrackingPath,
} from "../services/supplyWorkflow.js";
import { resolveSupplyStageEmails } from "../services/supplyOverdueSweep.js";
import { supplyTimeline } from "../services/supplyTimeline.js";
import { SupplyStageEmail } from "../models/supplyStageEmailModel.js";

const contractIncludes = {
  include: [
    { model: Vendor, as: "vendor" },
    { model: Award, as: "award", include: [{ model: Rfq, as: "rfq", include: fundingIncludes({ includeProvenance: true }) }] },
    { model: Delivery, as: "deliveries" },
    { model: User, as: "draftedBy", attributes: ["id", "name"] },
  ],
};

const serialize = (contract) => {
  const provenance = procurementProvenanceOf(contract.award?.rfq);
  const sourceAward = provenance?.historicalAward;
  return {
    id: contract.id,
    contractNo: contract.contractNo,
    fiscalYear: fundingYearOf(contract.award?.rfq),
    poRef: contract.poRef,
    amount: Number(contract.amount),
    amountPaid: Number(contract.amountPaid ?? 0),
    amountOutstanding: Math.max(0, Number(contract.amount) - Number(contract.amountPaid ?? 0)),
    startDate: contract.startDate,
    contractDays: contract.contractDays,
    noticeToProceedAt: contract.noticeToProceedAt,
    deliveryDeadline: contract.deliveryDeadline,
    terms: contract.terms,
    status: contract.status,
    signedByLguAt: contract.signedByLguAt,
    signedByVendorAt: contract.signedByVendorAt,
    vendorId: contract.vendorId,
    vendorName: contract.vendor?.businessName ?? (sourceAward?.supplierMismatch ? null : sourceAward?.recommendedSupplier) ?? null,
    supplierMismatch: sourceAward?.supplierMismatch ?? false,
    historicalDemonstration: Boolean(provenance?.demonstrationCompletion),
    noaNumber: contract.award?.noaNumber ?? null,
    referenceNo: contract.award?.rfq?.referenceNo ?? null,
    projectTitle: contract.award?.rfq?.title ?? null,
    draftedByName: contract.draftedBy?.name ?? null,

    // Variation and termination state. Added so the contracts screen can show the
    // Sec. 71 headroom *before* an officer drafts a variation order rather than
    // after the API refuses it — the ceiling is ten percent of the ORIGINAL price,
    // which is not derivable from `amount` alone once a variation has moved it.
    category: contract.category,
    variationTotal: Number(contract.variationTotal ?? 0),
    originalAmount: originalAmountOf(contract),
    actualCompletionAt: contract.actualCompletionAt,
    terminatedAt: contract.terminatedAt,
    terminationGround: contract.terminationGround,

    deliveries: (contract.deliveries ?? []).map((delivery) => ({
      id: delivery.id,
      fulfillmentType: fulfillmentTypeOf(delivery, contract.category),
      deliveryReference: delivery.deliveryReference,
      isPartial: delivery.isPartial,
      deliveredAt: delivery.deliveredAt,
      inspectedAt: delivery.inspectedAt,
      description: delivery.description,
      status: delivery.status,
      remarks: delivery.remarks,
    })),
  };
};

export const listContracts = async (req, res) => {
  const { status } = req.query;
  const where = { id: { [Op.notIn]: await archivedHistoricalIds("contractId") } };
  if (req.query.contractId !== undefined) {
    const id = Number(req.query.contractId);
    if (!Number.isSafeInteger(id) || id < 1) throw workflowError("Enter a valid contract ID.", 400);
    where.id[Op.eq] = id;
  }
  const fundingScope = fundingYearCondition(req.query.contractId === undefined ? req.query.fiscalYear : "all");
  if (fundingScope) where[Op.and] = [fundingScope];
  const canViewAll = req.permissions.has("contract.view");
  if (status && canViewAll) where.status = status;

  // A supplier sees only their own contracts.
  if (req.permissions.has("delivery.submitInvoice") && !canViewAll) {
    const vendor = await Vendor.findOne({ where: { userId: req.currentUser.id } });
    if (!vendor) {
      const wantsPaging = Object.hasOwn(req.query, "page") || Object.hasOwn(req.query, "pageSize");
      return res.json(wantsPaging ? pageEnvelope({ rows: [], total: 0, page: 1, pageSize: 10 }) : []);
    }
    where.vendorId = vendor.id;
    if (status) where.status = status;
  }
  // Observers see only what is already in force (Section 2.2).
  if (req.permissions.has("contract.viewPublished") && !canViewAll) {
    where.status = { [Op.in]: ["active", "completed"] };
  }

  if (req.query.signatures === "both") {
    where.signedByLguAt = { [Op.ne]: null };
    where.signedByVendorAt = { [Op.ne]: null };
  } else if (req.query.signatures === "lgu") {
    where.signedByLguAt = { [Op.ne]: null };
    where.signedByVendorAt = null;
  } else if (req.query.signatures === "vendor") {
    where.signedByLguAt = null;
    where.signedByVendorAt = { [Op.ne]: null };
  } else if (req.query.signatures === "none") {
    where.signedByLguAt = null;
    where.signedByVendorAt = null;
  }
  const search = searchCondition(req.query.search, [
    "contractNo",
    "poRef",
    "$award.noaNumber$",
    "$award.rfq.referenceNo$",
    "$award.rfq.title$",
    "$vendor.businessName$",
  ]);
  if (search) where[Op.and] = [...(where[Op.and] ?? []), search];

  const wantsPaging = Object.hasOwn(req.query, "page") || Object.hasOwn(req.query, "pageSize");
  if (!wantsPaging) {
    const contracts = await Contract.findAll({ where, ...contractIncludes, order: [["createdAt", "DESC"]] });
    return res.json(contracts.map(serialize));
  }

  const paging = parseListParams(req.query, {
    sorts: {
      contractNo: "contractNo",
      amount: "amount",
      status: "status",
      startDate: "startDate",
      deliveryDeadline: "deliveryDeadline",
      createdAt: "createdAt",
    },
    defaultSort: { field: "createdAt", direction: "desc" },
  });
  const { rows, count } = await Contract.findAndCountAll({
    where,
    ...contractIncludes,
    order: paging.order,
    limit: paging.limit,
    offset: paging.offset,
    distinct: true,
    subQuery: false,
  });
  return res.json(pageEnvelope({
    rows: rows.map(serialize),
    total: count,
    page: paging.page,
    pageSize: paging.pageSize,
  }));
};

const contractDraftFields = (body) => {
  const fields = {};
  for (const key of ["startDate", "deliveryDeadline", "terms", "poRef", "contractDays"]) {
    if (Object.hasOwn(body, key)) fields[key] = missingOptionalValue(body[key]) ? null : body[key];
  }
  for (const key of ["startDate", "deliveryDeadline"]) {
    if (fields[key] != null && !validDateOnly(fields[key])) throw workflowError("Enter valid calendar dates for the contract.", 400);
  }
  if (fields.contractDays != null) {
    const days = Number(fields.contractDays);
    if (!["string", "number"].includes(typeof fields.contractDays) || !Number.isSafeInteger(days) || days <= 0 || days > 2147483647) {
      throw workflowError("Enter a positive whole number for the contract period in calendar days.", 400);
    }
    fields.contractDays = days;
  }
  if (fields.poRef != null && (typeof fields.poRef !== "string" || fields.poRef.length > 255)) throw workflowError("Enter a PO reference of at most 255 characters.", 400);
  if (fields.terms != null && (typeof fields.terms !== "string" || Buffer.byteLength(fields.terms, "utf8") > 65535)) throw workflowError("The contract terms exceed the text field's capacity.", 400);
  return fields;
};

// Lifecycle step 10: the contract is generated from an issued award.
export const createContract = async (req, res) => {
  const { awardId } = req.body;
  const fields = contractDraftFields(req.body);
  const year = new Date().getFullYear();
  const contract = await withSequenceRetry(() => withAuditTransaction(async (transaction, audit) => {
    const award = await Award.findByPk(awardId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!award) throw workflowError("That award does not exist.", 400);
    const rfq = await Rfq.findByPk(award.rfqId, { include: fundingIncludes({ includeProvenance: true }), transaction });
    const provenance = procurementProvenanceOf(rfq);
    if (provenance?.historicalAward?.id === award.id) throw workflowError("Verify the supplier and supporting approvals before preparing a contract for this historical award.", 409);
    if (award.status !== "issued") throw workflowError("The award must be issued before a contract can be drafted.", 400);
    if (await Contract.findOne({ where: { awardId, status: { [Op.ne]: "cancelled" } }, transaction })) throw workflowError("This award already has a contract.", 409);
    const category = rfq?.category ?? "goods";
    const created = await Contract.create({
      ...fields,
      contractNo: await nextSequenceNo(Contract, "contractNo", "CON", year, { transaction }),
      amount: award.amount,
      category,
      instrumentType: category === "goods" ? "purchaseOrder" : "contract",
      awardId: award.id,
      vendorId: award.vendorId,
      draftedById: req.currentUser.id,
      status: "draft",
    }, { transaction });
    await audit(actorAudit(req, { actionType: "contract.drafted", entityRef: "contract", entityId: created.id, summary: "Contract draft saved.", afterState: { awardId: award.id, ...fields, status: created.status } }));
    return created;
  }));
  const { category, amount } = contract;

  res.status(201).json({
    ...serialize(await Contract.findByPk(contract.id, contractIncludes)),
    // Told at drafting time, so the supplier knows what to post before they are
    // asked to sign rather than being blocked at the signature.
    performanceSecurity: {
      required: true,
      rates: PERFORMANCE_SECURITY_RATES[category] ?? PERFORMANCE_SECURITY_RATES.goods,
      amountBySuretyBond: requiredPerformanceSecurity(amount, category, "suretyBond"),
      amountByCash: requiredPerformanceSecurity(amount, category, "cash"),
    },
  });
};

export const updateContractDraft = async (req, res) => {
  const fields = contractDraftFields(req.body);
  const id = await withAuditTransaction(async (transaction, audit) => {
    const contract = await Contract.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!contract) throw workflowError("Contract not found.", 404);
    await assertOperationalContract(contract.id);
    if (contract.status !== "draft") throw workflowError("Only a draft contract can be edited.", 409);
    const beforeState = Object.fromEntries(Object.keys(fields).map((key) => [key, contract[key]]));
    await contract.update(fields, { transaction });
    await audit(actorAudit(req, { actionType: "contract.draftUpdated", entityRef: "contract", entityId: contract.id, summary: "Contract draft updated.", beforeState, afterState: fields }));
    return contract.id;
  });
  res.json(serialize(await Contract.findByPk(id, contractIncludes)));
};

// ── Performance security (RA 12009 Sec. 68) ─────────────────────────────────
// "To guarantee the faithful performance by the winning bidder of its
// obligations under the contract... it shall post a performance security prior
// to the signing of the contract."
//
// The rates and the helper for this have been in `models/securityModel.js` from
// the start, and that file states the rule in its own comment — "Posted BEFORE
// contract signing... the reason a contract may not be activated without it".
// Nothing ever called it. A contract went active on two signatures and the LGU
// held nothing against non-performance.
export const postPerformanceSecurity = async (req, res) => {
  const { form, referenceNo, issuer, amount } = req.body ?? {};
  const contract = await Contract.findByPk(req.params.id, contractIncludes);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);
  if (!req.permissions.has("contract.draft") && contract.vendor?.userId !== req.currentUser.id) {
    return res.status(403).json({ message: "You may only record performance security for your own contract." });
  }

  if (!["draft", "pendingSignatures"].includes(contract.status)) {
    return res.status(409).json({
      message: `Performance security is posted before signing; this contract is "${contract.status}".`,
    });
  }
  if (!SECURITY_FORMS.includes(form)) {
    return res.status(400).json({ message: "Unknown security form.", accepted: SECURITY_FORMS });
  }

  const existing = await Security.findOne({
    where: { type: "performance", entityRef: "contract", entityId: contract.id, status: "posted" },
  });
  if (existing) {
    return res.status(409).json({ message: "A performance security is already posted for this contract." });
  }

  const required = requiredPerformanceSecurity(contract.amount, contract.category, form);
  const posted = form === "securingDeclaration" && missingOptionalValue(amount) ? 0
    : missingOptionalValue(amount) ? NaN : Number(amount);
  if (!Number.isFinite(posted) || posted < 0) return res.status(400).json({ message: "Record the amount actually posted for the performance security." });

  // Sec. 68.4 — "in the amount not less than the required percentage of the
  // total contract price". A Performance Securing Declaration carries no
  // deposit, so its zero is legitimate and is not measured against the table.
  if (form !== "securingDeclaration" && posted < required) {
    return res.status(400).json({
      message:
        `A ${form} performance security for a ${contract.category} contract of ` +
        `₱${Number(contract.amount).toLocaleString()} must be at least ₱${required.toLocaleString()} ` +
        `(RA 12009 Sec. 68.4). ₱${posted.toLocaleString()} was posted.`,
      required,
      posted,
    });
  }

  const security = await Security.create({
    type: "performance",
    form,
    amount: posted,
    percentage: (PERFORMANCE_SECURITY_RATES[contract.category] ?? PERFORMANCE_SECURITY_RATES.goods)[form] ?? 0,
    referenceNo: referenceNo ?? null,
    issuer: issuer ?? null,
    postedAt: new Date(),
    status: "posted",
    entityRef: "contract",
    entityId: contract.id,
    vendorId: contract.vendorId,
    recordedById: req.currentUser.id,
  });

  await auditFromRequest(req, {
    actionType: AUDIT_ACTIONS.SECURITY_POSTED,
    entityRef: "contract",
    entityId: contract.id,
    summary:
      `Performance security posted for ${contract.contractNo}: ${form} ₱${posted.toLocaleString()}`,
    afterState: { form, amount: posted, required },
  });

  res.status(201).json({ id: security.id, form, amount: posted, required });
};

const performanceSecurityFor = (contractId) =>
  Security.findOne({
    where: { type: "performance", entityRef: "contract", entityId: contractId, status: "posted" },
  });

export const issueForSignature = async (req, res) => {
  const id = await withAuditTransaction(async (transaction, audit) => {
    const contract = await Contract.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!contract) throw workflowError("Contract not found.", 404);
    await assertOperationalContract(contract.id);
    if (contract.status !== "draft") throw workflowError(`Cannot issue from status "${contract.status}".`, 409);
    if (!Number.isInteger(contract.contractDays) || contract.contractDays <= 0) throw workflowError("Enter the contract period in calendar days before issuing the contract for signature.", 400);
    await contract.update({ status: "pendingSignatures" }, { transaction });
    await audit(actorAudit(req, { actionType: "contract.issuedForSignature", entityRef: "contract", entityId: contract.id, summary: "Contract issued for signature.", beforeState: { status: "draft" }, afterState: { status: contract.status, contractDays: contract.contractDays } }));
    return contract.id;
  });
  const contract = await Contract.findByPk(id, contractIncludes);

  await notifyUsers([contract.vendor?.userId], {
    type: NOTIFICATION_EVENTS.CONTRACT_READY,
    title: `Contract ready to sign — ${contract.contractNo}`,
    body: `${contract.award?.rfq?.title ?? "Your awarded procurement"} — ₱${Number(contract.amount).toLocaleString()}.`,
    link: "/supplier/contracts",
    refEntity: "contract",
    refId: contract.id,
    severity: "warning",
  });

  res.json(serialize(contract));
};

// Both parties must sign before the contract becomes active. `party` is
// derived from the caller's permission rather than trusted from the body.
export const signContract = async (req, res) => {
  const contract = await Contract.findByPk(req.params.id, contractIncludes);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);
  if (contract.status !== "pendingSignatures") {
    return res.status(409).json({ message: "This contract is not awaiting signatures." });
  }

  // Sec. 68.1 — the security is posted "prior to the signing of the contract",
  // so this gate sits before either signature rather than at activation.
  const security = await performanceSecurityFor(contract.id);
  if (!security) {
    return res.status(409).json({
      message:
        `The winning bidder must post a performance security before this contract is signed ` +
        `(RA 12009 Sec. 68.1). For a ${contract.category} contract of ` +
        `₱${Number(contract.amount).toLocaleString()} that is ` +
        `₱${requiredPerformanceSecurity(contract.amount, contract.category, "suretyBond").toLocaleString()} ` +
        `by surety bond, or ` +
        `₱${requiredPerformanceSecurity(contract.amount, contract.category, "cash").toLocaleString()} in cash.`,
      requiredBySuretyBond: requiredPerformanceSecurity(contract.amount, contract.category, "suretyBond"),
      requiredByCash: requiredPerformanceSecurity(contract.amount, contract.category, "cash"),
    });
  }

  const isVendorSigning = req.permissions.has("delivery.submitInvoice") && !req.permissions.has("contract.draft");

  if (isVendorSigning) {
    const vendor = await Vendor.findOne({ where: { userId: req.currentUser.id } });
    if (!vendor || vendor.id !== contract.vendorId) {
      return res.status(403).json({ message: "This is not your contract." });
    }
    if (contract.signedByVendorAt) {
      return res.status(409).json({ message: "You have already signed this contract." });
    }
    contract.signedByVendorAt = new Date();
  } else {
    if (!req.permissions.has("contract.sign")) {
      return res.status(403).json({ message: "You do not have permission to sign contracts." });
    }
    if (contract.signedByLguAt) {
      return res.status(409).json({ message: "The LGU has already signed this contract." });
    }
    contract.signedByLguAt = new Date();
  }

  // Active only once both signatures are present.
  if (contract.signedByLguAt && contract.signedByVendorAt) {
    contract.status = "active";
  }
  await contract.save();

  if (contract.status === "active") {
    await notifyUsers([contract.vendor?.userId], {
      type: NOTIFICATION_EVENTS.CONTRACT_READY,
      title: `Contract active — ${contract.contractNo}`,
      body: "Both parties have signed. You may proceed with delivery.",
      link: "/supplier/contracts",
      refEntity: "contract",
      refId: contract.id,
      severity: "success",
    });
  }

  res.json(serialize(await Contract.findByPk(contract.id, contractIncludes)));
};

// ── Notice to Proceed ───────────────────────────────────────────────────────
// The instrument that starts contract time. A signed contract is an agreement;
// the NTP is the day the clock starts, and without it delay has no reference
// point — `services/deductions.js` returns nothing at all when
// `noticeToProceedAt` is null, which meant liquidated damages could never
// accrue on any contract this system produced.
export const issueNoticeToProceed = async (req, res) => {
  const { issuedAt } = req.body ?? {};
  const contract = await Contract.findByPk(req.params.id, contractIncludes);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);

  if (contract.status !== "active") {
    return res.status(409).json({
      message:
        `A Notice to Proceed is issued on a contract in force. This one is "${contract.status}" — ` +
        `both parties must sign before work can be ordered to begin.`,
    });
  }
  if (contract.noticeToProceedAt) {
    return res.status(409).json({
      message: `A Notice to Proceed was already issued on ${new Date(contract.noticeToProceedAt).toLocaleDateString()}.`,
    });
  }

  const effective = issuedAt ? new Date(issuedAt) : new Date();
  if (Number.isNaN(effective.getTime())) {
    return res.status(400).json({ message: "Invalid Notice to Proceed date." });
  }
  // Backdating an NTP shortens the contract period the supplier actually had,
  // and inflates the liquidated damages computed against it.
  if (contract.signedByVendorAt && effective < new Date(contract.signedByVendorAt)) {
    return res.status(400).json({
      message: "A Notice to Proceed cannot take effect before the contract was signed.",
    });
  }

  const expectedCompletion = new Date(
    effective.getTime() + Number(contract.contractDays ?? 0) * 24 * 60 * 60 * 1000
  );

  await contract.update({ noticeToProceedAt: effective, startDate: effective.toISOString().slice(0, 10) });

  await auditFromRequest(req, {
    actionType: AUDIT_ACTIONS.NOTICE_TO_PROCEED_ISSUED,
    entityRef: "contract",
    entityId: contract.id,
    summary:
      `Notice to Proceed issued on ${contract.contractNo} — ${contract.contractDays} calendar days, ` +
      `expected completion ${expectedCompletion.toISOString().slice(0, 10)}`,
    afterState: {
      noticeToProceedAt: effective,
      contractDays: contract.contractDays,
      expectedCompletion,
    },
  });

  await notifyUsers([contract.vendor?.userId], {
    type: NOTIFICATION_EVENTS.CONTRACT_READY,
    title: `Notice to Proceed — ${contract.contractNo}`,
    body:
      `You may begin. ${contract.contractDays} calendar days from ` +
      `${effective.toLocaleDateString()}; expected completion ${expectedCompletion.toLocaleDateString()}. ` +
      `Delay beyond that date attracts liquidated damages.`,
    link: "/supplier/contracts",
    refEntity: "contract",
    refId: contract.id,
    severity: "warning",
  });

  res.json({
    id: contract.id,
    noticeToProceedAt: effective,
    contractDays: contract.contractDays,
    expectedCompletion,
  });
};

// ── Delivery ────────────────────────────────────────────────────────────────

export const reportDelivery = async (req, res) => {
  const { description, deliveredAt, fulfillmentType: requestedType, isPartial } = req.body;
  if (deliveredAt != null && !Number.isFinite(new Date(deliveredAt).getTime())) return res.status(400).json({ message: "Enter a valid delivery date, or select None / N/A." });
  if (description != null && (typeof description !== "string" || Buffer.byteLength(description, "utf8") > 65_535)) throw workflowError("Enter a valid delivery description.", 400);
  if (isPartial != null && typeof isPartial !== "boolean") throw workflowError("Choose whether this is a partial delivery or completion.", 400);
  const rawReference = req.body.deliveryReference;
  if (rawReference != null && (typeof rawReference !== "string" || rawReference.trim().length > 120 || /[\x00-\x1f]/.test(rawReference))) {
    throw workflowError("Enter a valid delivery or completion reference of at most 120 characters.", 400);
  }
  const deliveryReference = rawReference?.trim() || null;
  const contract = await Contract.findByPk(req.params.id);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);
  if (!req.permissions.has("delivery.report")) {
    const vendor = await Vendor.findOne({ where: { userId: req.currentUser.id } });
    if (!vendor || vendor.id !== contract.vendorId) {
      return res.status(403).json({ message: "You may only report deliveries on your own contracts." });
    }
  }
  const fulfillmentType = fulfillmentTypeOf({ fulfillmentType: requestedType ?? "goods" }, contract.category);
  if (!["goods", "services", "works"].includes(fulfillmentType) || (requestedType != null && requestedType !== fulfillmentType) ||
      (contract.category === "goods" && fulfillmentType === "works")) {
    throw workflowError("Select a delivery or completion type that matches the contract.", 400);
  }
  const { delivery, replayed } = await withAuditTransaction(async (transaction, audit) => {
    await contract.reload({ transaction, lock: transaction.LOCK.UPDATE });
    if (deliveryReference) {
      const existing = await Delivery.findOne({ where: { contractId: contract.id, deliveryReference }, transaction });
      if (existing) {
        const matchesDate = !Object.hasOwn(req.body, "deliveredAt") ||
          (existing.deliveredAt ? new Date(existing.deliveredAt).getTime() : null) === (deliveredAt ? new Date(deliveredAt).getTime() : null);
        if (existing.fulfillmentType !== fulfillmentType || existing.description !== (description ?? null) ||
            existing.isPartial !== (isPartial ?? null) || !matchesDate) {
          throw workflowError("This delivery or completion reference is already recorded with different details.", 409);
        }
        return { delivery: existing, replayed: true };
      }
    }
    if (contract.status !== "active") throw workflowError("Deliveries can only be reported against an active contract.", 409);
    if (!contract.noticeToProceedAt) throw workflowError(
      "No Notice to Proceed has been issued on this contract, so contract time has not started. " +
      "Issue it before deliveries are reported against the contract.", 409,
    );
    const created = await Delivery.create({
      contractId: contract.id,
      reportedById: req.currentUser.id,
      deliveredAt: Object.hasOwn(req.body, "deliveredAt") ? deliveredAt : new Date(),
      description: description ?? null,
      deliveryReference,
      fulfillmentType,
      isPartial: isPartial ?? null,
      status: "reported",
    }, { transaction });
    const recipients = fulfillmentType === "works" ? [] : await supplyRecipients("inspection", { contract }, undefined, { transaction });
    await notifyUsers(recipients.map((user) => user.id), {
      type: NOTIFICATION_EVENTS.DELIVERY_REPORTED,
      title: fulfillmentType === "services" ? "Service completion awaiting review" : "Delivery awaiting inspection",
      body: `${deliveryReference || contract.contractNo} was routed to the Supply Office.`,
      link: supplyTrackingPath(created.id),
      refEntity: "delivery",
      refId: created.id,
    }, { transaction });
    await audit(actorAudit(req, {
      actionType: "delivery.routedToSupply", entityRef: "delivery", entityId: created.id,
      summary: "Reported and routed to the Supply Office for inspection and acceptance.",
      afterState: {
        contractId: contract.id, deliveryReference, fulfillmentType, isPartial,
        status: "reported", recipientIds: recipients.map((user) => user.id),
      },
    }));
    return { delivery: created, replayed: false };
  });

  if (!replayed && fulfillmentType === "works") {
    await notifyByPermission("delivery.report", {
      type: NOTIFICATION_EVENTS.DELIVERY_ACCEPTED,
      title: `Delivery reported — ${contract.contractNo}`,
      body: "The supplier reported a delivery awaiting inspection.",
      link: supplyTrackingPath(delivery.id), refEntity: "delivery", refId: delivery.id,
    });
  }
  res.status(replayed ? 200 : 201).json({
    id: delivery.id, status: delivery.status, fulfillmentType, trackingPath: supplyTrackingPath(delivery.id),
  });
};

export const inspectDelivery = async (req, res) => {
  const { result, remarks, acceptedQuantityNote, acceptedValue } = req.body;
  let stockReceipt = null;
  if (result === "accepted" && req.body.stockReference) {
    const { stockReference, stockUnit, stockQuantity } = req.body;
    if (typeof stockReference !== "string" || !stockReference.trim() || stockReference.length > 120 ||
        typeof stockUnit !== "string" || !stockUnit.trim() || stockUnit.length > 64 ||
        !/^\d{1,12}(\.\d{1,3})?$/.test(String(stockQuantity)) || Number(stockQuantity) <= 0)
      throw workflowError("Supply a stock card reference, unit and positive received quantity.",400);
    stockReceipt = { reference:stockReference.trim(), unit:stockUnit.trim(), quantity:String(stockQuantity),
      receivedById:req.currentUser.id, receivedAt:new Date() };
  }
  const delivery = await Delivery.findByPk(req.params.deliveryId, {
    include: [{ model: Contract, as: "contract", include: [{ model: Vendor, as: "vendor" }] }],
  });
  if (!delivery) return res.status(404).json({ message: "Delivery not found." });
  await assertOperationalContract(delivery.contractId);
  if (delivery.status === "accepted" || delivery.status === "rejected") {
    return res.status(409).json({ message: "This delivery has already been inspected." });
  }
  if (!["accepted", "rejected"].includes(result)) {
    return res.status(400).json({ message: "Result must be accepted or rejected." });
  }
  if (result === "rejected" && !remarks?.trim()) {
    return res.status(400).json({ message: "Remarks are required when rejecting a delivery." });
  }
  if (result === "accepted" && delivery.isPartial && missingOptionalValue(acceptedValue)) {
    return res.status(400).json({ message: "Enter the value actually accepted for this partial delivery or completion." });
  }
  const vendorUserId = delivery.contract?.vendor?.userId;
  const contractNo = delivery.contract?.contractNo;

  // The officer certifies the peso value actually delivered. Optional — left
  // blank, invoicing falls back to the contract ceiling — but when given it caps
  // what the supplier may invoice against this delivery, and it cannot exceed
  // what is still unbilled on the contract.
  let certifiedValue = null;
  if (result === "accepted" && !missingOptionalValue(acceptedValue)) {
    certifiedValue = Number(acceptedValue);
    if (!Number.isFinite(certifiedValue) || certifiedValue <= 0) {
      return res.status(400).json({ message: "Accepted value must be a positive amount." });
    }
    const contractAmount = Number(delivery.contract?.amount ?? 0);
    const billedElsewhere = Number(
      (await Invoice.sum("amount", {
        where: { contractId: delivery.contractId, status: { [Op.notIn]: ["cancelled"] } },
      })) ?? 0
    );
    if (certifiedValue > contractAmount - billedElsewhere + 0.005) {
      return res.status(400).json({
        message:
          `Accepted value ₱${certifiedValue.toLocaleString()} exceeds the ` +
          `₱${(contractAmount - billedElsewhere).toLocaleString()} still unbilled on this contract.`,
      });
    }
  }

  await withAuditTransaction(async (transaction, audit) => {
    const contract = await Contract.findByPk(delivery.contractId, { transaction, lock: transaction.LOCK.UPDATE });
    await delivery.reload({ include: [], transaction, lock: transaction.LOCK.UPDATE });
    if (!contract || contract.status !== "active" || !["reported", "underInspection"].includes(delivery.status)) {
      throw workflowError("This delivery is no longer awaiting inspection on an active contract.", 409);
    }
    if (certifiedValue != null) {
      if (delivery.isPartial && certifiedValue >= Number(contract.amount) - 0.005) {
        throw workflowError("A partial delivery or completion cannot be accepted for the full contract value.", 400);
      }
      const billed = Number(await Invoice.sum("amount", {
        where: { contractId: contract.id, status: { [Op.ne]: "cancelled" } }, transaction,
      }) ?? 0);
      if (certifiedValue > Number(contract.amount) - billed + 0.005) {
        throw workflowError("The accepted value exceeds the unbilled contract balance.", 409);
      }
    }
    if(result==="accepted"){
      const goods=fulfillmentTypeOf(delivery,contract.category)==="goods";
      const handover=await checkReceipt(req,delivery,goods,req.body,transaction);
      if(handover) stockReceipt={...stockReceipt,handover};
    }
    const previousStatus = delivery.status;
    await delivery.update(
      {
        status: result,
        inspectedById: req.currentUser.id,
        inspectedAt: new Date(),
        remarks: remarks?.trim() ?? null,
        stockReceipt: fulfillmentTypeOf(delivery, contract.category) === "goods" || stockReceipt?.handover ? stockReceipt : null,
        acceptedQuantityNote: fulfillmentTypeOf(delivery, contract.category) === "services" ? null : acceptedQuantityNote ?? null,
        acceptedValue: result === "accepted" ? certifiedValue : null,
      },
      { transaction }
    );
    await resolveSupplyStageEmails(delivery.id, { transaction });
    await audit(actorAudit(req, {
      actionType: result === "accepted" ? "delivery.accepted" : "delivery.rejected",
      entityRef: "delivery", entityId: delivery.id, summary: `Supply Office inspection recorded as ${result}.`,
      beforeState: { status: previousStatus },
      afterState: { status: delivery.status, stockReceipt:delivery.stockReceipt, remarks: delivery.remarks, acceptedValue: delivery.acceptedValue },
    }));
  });

  await notifyUsers([vendorUserId], {
    type: NOTIFICATION_EVENTS.DELIVERY_ACCEPTED,
    title: result === "accepted" ? "Delivery accepted" : "Delivery rejected",
    body:
      result === "accepted"
        ? `Your reported delivery or completion under ${contractNo} was accepted. You may now submit an invoice.`
        : remarks?.trim(),
    link: supplyTrackingPath(delivery.id),
    refEntity: "delivery",
    refId: delivery.id,
    severity: result === "accepted" ? "success" : "danger",
  });

  res.json({ id: delivery.id, status: result });
};

export const listDeliveries = async (req, res) => {
  const deliveries = await Delivery.findAll({
    where: { contractId: { [Op.notIn]: await archivedHistoricalIds("contractId") } },
    include: [
      { model: Contract, as: "contract", include: [{ model: Vendor, as: "vendor" }] },
      { model: User, as: "reportedBy", attributes: ["id", "name"] },
    ],
    order: [["createdAt", "DESC"]],
  });

  const tracked = await loadSupplyStages(deliveries);
  const assignments = new Map();
  for (const { delivery, stage } of tracked) {
    if (stage.office && stage.office !== "Supplier" && !assignments.has(stage.key)) {
      assignments.set(stage.key, await supplyRecipients(stage.key, delivery));
    }
  }
  res.json(
    tracked.map(({ delivery, stage }) => ({
      id: delivery.id,
      status: delivery.status,
      deliveredAt: delivery.deliveredAt,
      inspectedAt: delivery.inspectedAt,
      description: delivery.description,
      remarks: delivery.remarks,
      deliveryReference: delivery.deliveryReference,
      fulfillmentType: fulfillmentTypeOf(delivery, delivery.contract?.category),
      isPartial: delivery.isPartial,
      contractNo: delivery.contract?.contractNo ?? null,
      vendorName: delivery.contract?.vendor?.businessName ?? null,
      reportedByName: delivery.reportedBy?.name ?? null,
      stage: { ...stage, ...supplyAssignment(assignments.get(stage.key)) },
    }))
  );
};

export const getDeliveryTracking = async (req, res) => {
  const delivery = await findSupplyDelivery(req.params.deliveryId);
  if (!delivery) return res.status(404).json({ message: "Delivery or completion record not found." });
  const supplyReader = ["delivery.report", "contract.view", "audit.viewAll"].some((permission) => req.permissions.has(permission));
  const supplier = req.permissions.has("delivery.submitInvoice") && req.currentUser.id === delivery.contract.vendor?.userId;
  const { invoice, stage } = (await loadSupplyStages([delivery]))[0];
  const financeReader = req.permissions.has("payment.view") && Boolean(invoice);
  if (!supplyReader && !financeReader && !supplier) return res.status(404).json({ message: "Delivery or completion record not found." });

  const internal = supplyReader || financeReader;
  const recipients = stage.office && (internal || (supplier && stage.office === "Supplier"))
    ? await supplyRecipients(stage.key, delivery) : undefined;
  const alert = internal && stage.overdue ? await SupplyStageEmail.count({
    where: { deliveryId: delivery.id, resolvedAt: null, stageKey: stage.stageKey },
    group: ["state"],
  }) : [];
  res.json({
    id: delivery.id, deliveryReference: delivery.deliveryReference, status: delivery.status,
    fulfillmentType: fulfillmentTypeOf(delivery, delivery.contract.category),
    isPartial: delivery.isPartial, deliveredAt: delivery.deliveredAt,
    description: delivery.description, remarks: delivery.remarks,
    handover: !supplier && await canReadPacket(req) ? await orderPacket(delivery.contractId) : undefined,
    stockReceipt: supplier ? undefined : delivery.stockReceipt,
    acceptedQuantityNote: delivery.acceptedQuantityNote, acceptedValue: delivery.acceptedValue,
    contractId: delivery.contractId, contractNo: delivery.contract.contractNo,
    invoiceId: invoice?.id ?? null, fiscalYear: supplyFiscalYear(delivery),
    procurementReference: delivery.contract.award?.rfq?.referenceNo ?? null,
    awardReference: delivery.contract.award?.noaNumber ?? null,
    stage: { ...stage, ...supplyAssignment(recipients) },
    alertStates: alert,
    canReadDocuments: supplier || req.permissions.has("delivery.report") || req.permissions.has("contract.view"),
    canUploadDocuments: supplier || req.permissions.has("delivery.report"),
    ...(await supplyTimeline(delivery, invoice)),
  });
};

// ── Variation orders (RA 12009 Sec. 71) ──────────────────────────────────────
// Change and Extra Work Orders for infrastructure; Amendments to Order for
// goods. Two rules make this more than a figure in a text box:
//
//   · the cumulative value may not exceed ten percent of the original contract
//     price — the ceiling is on the total, not on each order; and
//   · "The winning bidder is required to update the performance security posted
//     prior to the issuance of a variation order" (Sec. 68.1). A variation that
//     enlarges the contract while the security still covers the original price
//     leaves the LGU under-secured on the difference.
export const issueVariationOrder = async (req, res) => {
  const { amount, justification } = req.body ?? {};
  const contract = await Contract.findByPk(req.params.id, contractIncludes);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);

  if (contract.status !== "active") {
    return res.status(409).json({
      message: `A variation order is issued against a contract in force. This one is "${contract.status}".`,
    });
  }

  const delta = Number(amount);
  if (!Number.isFinite(delta) || delta === 0) {
    return res.status(400).json({ message: "State the value of the variation." });
  }
  if (!justification?.trim() || justification.trim().length < 30) {
    return res.status(400).json({
      message:
        "A variation order must be justified in writing — the condition, event or necessity that " +
        "requires it (RA 12009 Sec. 71).",
    });
  }

  const original = originalAmountOf(contract);
  const newVariationTotal = Number(contract.variationTotal) + delta;
  const ceiling = original * VARIATION_ORDER_CEILING_RATE;

  if (Math.abs(newVariationTotal) > ceiling) {
    return res.status(409).json({
      message:
        `Variation orders on this contract would total ₱${Math.abs(newVariationTotal).toLocaleString()}, ` +
        `above the ₱${ceiling.toLocaleString()} ceiling — ten percent of the original contract price of ` +
        `₱${original.toLocaleString()} (RA 12009 Sec. 71). A change beyond that is a new procurement.`,
      ceiling,
      wouldTotal: newVariationTotal,
    });
  }

  const newAmount = Number(contract.amount) + delta;

  // Sec. 68.1 — the security must cover the enlarged contract before the order
  // is issued, not after.
  if (delta > 0) {
    const security = await performanceSecurityFor(contract.id);
    const requiredNow = requiredPerformanceSecurity(
      newAmount,
      contract.category,
      security?.form ?? "suretyBond"
    );
    if (!security || Number(security.amount) < requiredNow) {
      return res.status(409).json({
        message:
          `The performance security must be updated before this variation order is issued ` +
          `(RA 12009 Sec. 68.1). A contract of ₱${newAmount.toLocaleString()} requires ` +
          `₱${requiredNow.toLocaleString()}; ₱${Number(security?.amount ?? 0).toLocaleString()} is posted.`,
        required: requiredNow,
        posted: Number(security?.amount ?? 0),
      });
    }
  }

  await contract.update({ amount: newAmount, variationTotal: newVariationTotal });

  await auditFromRequest(req, {
    actionType: AUDIT_ACTIONS.VARIATION_ORDER_APPROVED,
    entityRef: "contract",
    entityId: contract.id,
    summary:
      `Variation order on ${contract.contractNo}: ${delta > 0 ? "+" : ""}₱${delta.toLocaleString()} ` +
      `(cumulative ₱${newVariationTotal.toLocaleString()} of a ₱${ceiling.toLocaleString()} ceiling)`,
    beforeState: {
      amount: Number(contract.amount) - delta,
      variationTotal: Number(contract.variationTotal) - delta,
    },
    afterState: { amount: newAmount, variationTotal: newVariationTotal, justification: justification.trim() },
  });

  res.json({
    id: contract.id,
    amount: newAmount,
    variationTotal: newVariationTotal,
    ceiling,
    headroom: ceiling - Math.abs(newVariationTotal),
  });
};

// ── Termination (RA 12009 Sec. 71) ───────────────────────────────────────────
// A contract can end without being completed. The ground matters: a termination
// for the supplier's default forfeits the performance security, while one for
// the LGU's own convenience does not — so the ground is recorded and the
// security is acted on accordingly rather than left posted indefinitely.
export const terminateContract = async (req, res) => {
  const { ground, reason } = req.body ?? {};
  const contract = await Contract.findByPk(req.params.id, contractIncludes);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);

  if (!["active", "pendingSignatures"].includes(contract.status)) {
    return res.status(409).json({ message: `Cannot terminate a contract in "${contract.status}".` });
  }
  if (!["default", "breach", "convenience", "unlawfulActs"].includes(ground)) {
    return res.status(400).json({
      message: "State the ground for termination.",
      accepted: ["default", "breach", "convenience", "unlawfulActs"],
    });
  }
  if (!reason?.trim() || reason.trim().length < 30) {
    return res.status(400).json({
      message: "A notice of termination must state the reasons in writing (RA 12009 Sec. 71).",
    });
  }

  // Forfeiture follows fault. Termination for convenience is the LGU's choice,
  // not the supplier's failure, so their security is returned.
  const forfeits = ground !== "convenience";

  await sequelize.transaction(async (transaction) => {
    await contract.update(
      {
        status: "rescinded",
        terminatedAt: new Date(),
        terminationGround: ground,
        terminationReason: reason.trim(),
      },
      { transaction }
    );

    const deliveries = await Delivery.findAll({ where: { contractId: contract.id }, attributes: ["id"], transaction });
    await resolveSupplyStageEmails(deliveries.map((delivery) => delivery.id), { transaction });
    await Security.update(
      forfeits
        ? { status: "forfeited", forfeitedAt: new Date(), forfeitureReason: reason.trim() }
        : { status: "released", releasedAt: new Date() },
      {
        where: { entityRef: "contract", entityId: contract.id, type: "performance", status: "posted" },
        transaction,
      }
    );
  });

  await auditFromRequest(req, {
    actionType: AUDIT_ACTIONS.CONTRACT_TERMINATED,
    entityRef: "contract",
    entityId: contract.id,
    summary: `${contract.contractNo} terminated for ${ground} — performance security ${forfeits ? "forfeited" : "released"}`,
    beforeState: { status: contract.status },
    afterState: { status: "rescinded", ground, reason: reason.trim(), securityForfeited: forfeits },
  });

  await notifyUsers([contract.vendor?.userId], {
    type: NOTIFICATION_EVENTS.CONTRACT_READY,
    title: `Notice of Termination — ${contract.contractNo}`,
    body: `${reason.trim()} Your performance security has been ${forfeits ? "forfeited" : "released"}.`,
    link: "/supplier/contracts",
    refEntity: "contract",
    refId: contract.id,
    severity: "danger",
  });

  res.json({ id: contract.id, status: "rescinded", ground, securityForfeited: forfeits });
};

// ── Warranty security (RA 12009 Sec. 68) ─────────────────────────────────────
// Posted on final acceptance and retained for the warranty period, covering
// defects that surface after the work is taken over. `WARRANTY_SECURITY_RATE`
// has been exported since the securities model was written and had no call
// site, so a contract could be completed with nothing standing behind it.
export const postWarrantySecurity = async (req, res) => {
  const { form, referenceNo, issuer, warrantyMonths } = req.body ?? {};
  const contract = await Contract.findByPk(req.params.id, contractIncludes);
  if (!contract) return res.status(404).json({ message: "Contract not found." });
  await assertOperationalContract(contract.id);

  if (procurementProvenanceOf(contract.award?.rfq)?.demonstrationCompletion?.contractId === contract.id) {
    return res.status(409).json({ message: "Historical demonstration records are read-only." });
  }
  if (!["active", "completed"].includes(contract.status)) {
    return res.status(409).json({
      message: "Warranty security is posted on final acceptance of a contract that ran to completion.",
    });
  }
  if (!SECURITY_FORMS.includes(form)) {
    return res.status(400).json({ message: "Unknown security form.", accepted: SECURITY_FORMS });
  }

  const required = Math.round(Number(contract.amount) * WARRANTY_SECURITY_RATE * 100) / 100;
  const months = Number(warrantyMonths) || 12;
  const validUntil = new Date();
  validUntil.setMonth(validUntil.getMonth() + months);

  const security = await Security.create({
    type: "warranty",
    form,
    amount: required,
    percentage: WARRANTY_SECURITY_RATE,
    referenceNo: referenceNo ?? null,
    issuer: issuer ?? null,
    postedAt: new Date(),
    validUntil: validUntil.toISOString().slice(0, 10),
    status: "posted",
    entityRef: "contract",
    entityId: contract.id,
    vendorId: contract.vendorId,
    recordedById: req.currentUser.id,
  });

  // The performance security has done its job once the warranty one is posted.
  await Security.update(
    { status: "released", releasedAt: new Date() },
    { where: { entityRef: "contract", entityId: contract.id, type: "performance", status: "posted" } }
  );

  await auditFromRequest(req, {
    actionType: AUDIT_ACTIONS.SECURITY_POSTED,
    entityRef: "contract",
    entityId: contract.id,
    summary:
      `Warranty security posted on ${contract.contractNo}: ₱${required.toLocaleString()} for ` +
      `${months} month(s); performance security released`,
    afterState: { type: "warranty", amount: required, validUntil, warrantyMonths: months },
  });

  res.status(201).json({ id: security.id, amount: required, validUntil, warrantyMonths: months });
};
