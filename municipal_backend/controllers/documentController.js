import { packetAccess, requirePacket } from "../services/procurementPacket.js";
const packetRefs=["prPacket","gsoPhoto","orderPacket"];
import { Op } from "sequelize";
import { Document, DOCUMENT_METADATA_ATTRIBUTES } from "../models/documentModel.js";
import { Vendor } from "../models/vendorModel.js";
import { Contract, Delivery } from "../models/contractModel.js";
import { Bid, BidOpeningRecord, Rfq } from "../models/biddingModel.js";
import { ProcurementMode } from "../models/procurementModeModel.js";
import { TwgAssessment } from "../models/twgModel.js";
import { EvaluationReturn, EvaluatorDeclaration } from "../models/evaluationWorkflowModel.js";
import { Invoice } from "../models/paymentModel.js";
import { User } from "../models/userModel.js";
import { BudgetControlRequest } from "../models/budgetControlModel.js";
import {
  MarketScoping,
  MarketScopingEvidence,
  MarketScopingMethod,
  MarketScopingReview,
  MarketScopingSupplier,
  MARKET_SCOPING_EVIDENCE_CATEGORIES,
} from "../models/marketScopingModel.js";
import { checksumOf, safeFilename, validateFileContent } from "../services/documentStore.js";
import { svpQuotationsDisclosable } from "../services/svpDisclosure.js";
import { BID_ENVELOPE_ENTITY, TECHNICAL_ENVELOPE, FINANCIAL_ENVELOPE, envelopeOpeningTypes, openBidEnvelope } from "../services/bidEnvelopes.js";
import { auditFromRequest, AUDIT_ACTIONS, withAuditTransaction } from "../services/auditLog.js";
import { actorAudit, workflowError } from "../services/workflowSupport.js";
import { assertDepartmentScope, getAccessibleDepartmentIds } from "../services/requisitionRecords.js";
import {
  CENTRAL_EDIT_PERMISSIONS,
  CENTRAL_VIEW_PERMISSIONS,
  EDITABLE_STATUSES,
  EVIDENCE_PRESERVATION_MESSAGE,
  clampAuditSummary,
  cleanBoundedText,
  isEvidenceImmutableForStudy,
  normalizeEvidenceMetadata,
} from "../services/marketScopingService.js";

// Design doc Section 12: "File uploads and document access restricted by
// permission (e.g., vendor documents visible only to authorized reviewers)."
//
// Access is decided per attachment point rather than globally, because a
// supplier must reach their own documents and nobody else's, while reviewers
// need to reach everyone's. Returns { read, write } for the caller.
export const accessFor = async (req, entityRef, entityId, { docType } = {}) => {
  if(packetRefs.includes(entityRef)) return packetAccess(req,entityRef,entityId,docType);
  const has = (permission) => req.permissions.has(permission);

  // The vendor profile belonging to this caller, if any.
  const ownVendor = has("bidding.submitBid")
    ? await Vendor.findOne({ where: { userId: req.currentUser.id } })
    : null;

  switch (entityRef) {
    case "budgetControlRequest": {
      const request = await BudgetControlRequest.findByPk(entityId);
      return { read: Boolean(request) && (has("budget.view") || has("audit.viewAll")), write: Boolean(request) && request.status === "draft" && request.requesterId === req.currentUser.id && has("budget.requestControl") };
    }
    case "rfq": {
      const rfq = await Rfq.findByPk(entityId);
      const hopeEvidence = docType === "rfqCancellationEvidence" && req.currentUser.Role?.key === "hope" && has("bidding.award");
      return { read: Boolean(rfq) && (has("bidding.view") || has("audit.viewAll")), write: Boolean(rfq) && !["awarded", "cancelled"].includes(rfq.status) && (has("bidding.publish") || has("bidding.chairEvaluation") || hopeEvidence) };
    }
    case "twgAssessment": {
      const assessment = await TwgAssessment.findByPk(entityId, { include: [{ model: Bid, as: "bid", include: [{ model: Rfq, as: "rfq" }] }] });
      const owner = assessment?.memberId === req.currentUser.id;
      return {
        read: Boolean(assessment) && ((owner && has("bidding.technicalInput")) || (assessment.status === "submitted" && (has("bidding.view") || has("bidding.evaluate") || has("bidding.chairEvaluation") || has("audit.viewAll")))),
        write: owner && has("bidding.technicalInput") && assessment.status === "draft" && assessment.bid?.rfq?.status === "opened",
      };
    }
    case "vendor": {
      const isOwner = ownVendor?.id === Number(entityId);
      return {
        // The bidder can still see what the office holds on file for them.
        read: isOwner || has("bidding.publish") || has("bidding.view") || has("audit.viewAll"),
        // Write is the REVIEWER's, not the bidder's — the reverse of what it used
        // to be. Accreditation documents are submitted on paper at the BAC
        // office, so the only files that should ever land on a vendor record are
        // the ones an officer scanned in from that counter submission. A bidder
        // who could still upload here would have a route back to submitting
        // requirements through the website, which is exactly what was removed.
        write: has("bidding.publish"),
      };
    }

    case "announcement": {
      // Bidding documents, terms of reference and specifications hung off an
      // Invitation to Bid.
      //
      // Read is wide on purpose: these are the papers a prospective bidder
      // needs, and once the notice is published they are public anyway — the
      // unauthenticated download lives on the public router, which checks that
      // the notice is published before serving anything. This branch governs
      // the *internal* view, so it is scoped to the offices that work on
      // procurement rather than to everyone with a login.
      //
      // Write is the publishing office alone. An attachment on a notice is part
      // of the invitation: whoever can add one can change what bidders are
      // asked to price.
      return {
        read: has("bidding.view") || has("announcements.manage") || has("audit.viewAll"),
        write: has("announcements.manage"),
      };
    }

    case BID_ENVELOPE_ENTITY: {
      const bid = await Bid.findByPk(entityId, { attributes: ["id", "vendorId", "rfqId", "status", "financialSealed"],
        include: [{ model: Rfq, as: "rfq", attributes: ["status"] }] });
      if (!bid) return { read: false, write: false };
      let types = [];
      if (ownVendor?.id === bid.vendorId) {
        types = [TECHNICAL_ENVELOPE, FINANCIAL_ENVELOPE];
      } else if (["opened", "evaluated", "awarded"].includes(bid.rfq?.status)) {
        const opening = await BidOpeningRecord.findOne({ where: { rfqId: bid.rfqId }, attributes: ["id"] });
        types = envelopeOpeningTypes(bid, bid.rfq, Boolean(opening), req.permissions);
      }
      return { read: docType ? types.includes(docType) : types.length > 0, write: false, envelopeTypes: types };
    }

    case "bid": {
      // Bid attachments follow the same disclosure rule as the bid itself, so
      // they are readable by evaluators and by the bid's owner — but "the bid's
      // owner" means THIS bid's vendor, not any vendor. Checking only that the
      // caller has a vendor profile would let one bidder read, replace or delete
      // a competitor's bid documents, which are confidential until opening.
      const bid = await Bid.findByPk(entityId, { include: [{ model: Rfq, as: "rfq", include: [{ model: ProcurementMode, as: "mode" }] }] });
      const isOwner = Boolean(ownVendor) && bid?.vendorId === ownVendor.id;
      // Raw attachments are neither redacted nor separated into envelopes.
      // They cannot be disclosed to reviewers while sealed or under blind scoring.
      const opening = bid?.rfq?.mode?.key === "smallValueProcurement" ? await BidOpeningRecord.findOne({ where: { rfqId: bid.rfqId }, attributes: ["id", "openedAt"] }) : null;
      const svpDisclosed = bid?.rfq?.mode?.key === "smallValueProcurement" && svpQuotationsDisclosable(bid.rfq, opening);
      const disclosed = bid && ((!bid.financialSealed && ["evaluated", "awarded"].includes(bid.rfq?.status)) || svpDisclosed);
      return {
        read: isOwner || (disclosed && (has("bidding.view") || has("bidding.evaluate") || has("bidding.technicalInput") || has("audit.viewAll"))),
        write: isOwner && !bid.submittedAt && bid.rfq?.status === "published" && new Date(bid.rfq.closingDate) > new Date(),
      };
    }

    case "contract": {
      const contract = await Contract.findByPk(entityId);
      const isOwner = ownVendor && contract?.vendorId === ownVendor.id;
      return {
        read: isOwner || has("contract.view") || has("contract.draft") || has("audit.viewAll"),
        write: isOwner || has("contract.draft"),
      };
    }

    case "delivery": {
      // A delivery belongs to one contract, which belongs to one vendor. A
      // supplier may only reach delivery papers on their OWN contract; checking
      // just that the caller is a vendor would expose another supplier's
      // delivery and inspection records. Officers keep their permission-based
      // access.
      const delivery = await Delivery.findByPk(entityId, {
        include: [{ model: Contract, as: "contract" }],
      });
      const isOwner = Boolean(ownVendor) && delivery?.contract?.vendorId === ownVendor.id;
      return {
        read: isOwner || has("delivery.report") || has("contract.view"),
        write: isOwner || has("delivery.report"),
      };
    }

    case "invoice": {
      const invoice = await Invoice.findByPk(entityId);
      const isOwner = ownVendor && invoice?.vendorId === ownVendor.id;
      return {
        read: isOwner || has("payment.view") || has("audit.viewAll"),
        write: isOwner,
      };
    }

    case "marketScoping": {
      const id = Number(entityId);
      if (!Number.isSafeInteger(id) || id <= 0) return { read: false, write: false };
      const study = await MarketScoping.findByPk(id);
      if (!study) return { read: false, write: false };

      const accessibleIds = await getAccessibleDepartmentIds({ currentUser: req.currentUser, permissions: req.permissions });
      const sameDepartment = accessibleIds.includes(Number(study.departmentId));
      const canCentralView = CENTRAL_VIEW_PERMISSIONS.some((perm) => has(perm));
      const canCentralEdit = CENTRAL_EDIT_PERMISSIONS.some((perm) => has(perm));

      return {
        read: has("marketScoping.view") && (canCentralView || sameDepartment),
        write:
          has("marketScoping.edit") &&
          Boolean(study.isLatestRevision) &&
          EDITABLE_STATUSES.has(study.status) &&
          (canCentralEdit || sameDepartment),
      };
    }

    default:
      // Unknown attachment points are refused rather than allowed — a new
      // entity type must be added here deliberately.
      return { read: false, write: false };
  }
};

const serialize = (document) => ({
  id: document.id,
  filename: document.filename,
  mimeType: document.mimeType,
  sizeBytes: document.sizeBytes,
  checksum: document.checksum,
  entityRef: document.entityRef,
  entityId: document.entityId,
  docType: document.docType,
  label: document.label,
  uploadedAt: document.uploadedAt,
  uploadedByName: document.uploadedBy?.name ?? null,
});

export const uploadDocument = async (req, res) => {
  const { entityRef, entityId, docType, label } = req.body;

  if (!req.file) return res.status(400).json({ message: "No file was received." });
  const contentError = validateFileContent(req.file);
  if (contentError) return res.status(400).json({ message: contentError });
  if (!entityRef || !entityId) {
    return res.status(400).json({ message: "entityRef and entityId are required." });
  }

  const access = await accessFor(req, entityRef, Number(entityId), { docType });
  if (!access.write) {
    // Section 2.2 requires denied actions to be recorded too.
    const parsedEntityId = Number(entityId);
    const safeEntityId =
      Number.isSafeInteger(parsedEntityId) && parsedEntityId > 0 && parsedEntityId <= 2147483647
        ? parsedEntityId
        : null;
    await auditFromRequest(req, {
      actionType: AUDIT_ACTIONS.PERMISSION_DENIED,
      entityRef: typeof entityRef === "string" ? entityRef.slice(0, 255) : null,
      entityId: safeEntityId,
      outcome: "denied",
      summary: clampAuditSummary(`Refused document upload to ${String(entityRef)}#${String(entityId)}`),
    });
    return res.status(403).json({ message: "You may not attach documents to that record." });
  }

  const filename = safeFilename(req.file.originalname);
  const checksum = checksumOf(req.file.buffer);

  if ([...packetRefs, "rfq", "twgAssessment", "budgetControlRequest", "marketScoping"].includes(entityRef)) {
    const document = await withAuditTransaction(async (transaction, audit) => {
      if (entityRef === "budgetControlRequest") {
        const request = await BudgetControlRequest.findByPk(entityId, { transaction, lock: transaction.LOCK.UPDATE });
        if (request?.status !== "draft" || request.requesterId !== req.currentUser.id || !req.permissions.has("budget.requestControl")) throw workflowError("Evidence cannot be changed after submission.", 403);
      } else if (entityRef === "marketScoping") {
        const studyId = Number(entityId);
        const study = await MarketScoping.findByPk(studyId, {
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        if (!study) throw workflowError("Market scoping study not found.", 404);
        await assertDepartmentScope(req, study.departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });
        if (!study.isLatestRevision) {
          throw workflowError("Historical superseded revisions are read-only.", 409);
        }
        if (!EDITABLE_STATUSES.has(study.status) || !req.permissions.has("marketScoping.edit")) {
          throw workflowError("Market scoping evidence cannot be attached at this stage.", 409);
        }

        const cleanDocType = cleanBoundedText(docType, "docType", 255);
        const cleanLabel = cleanBoundedText(label, "label", 255);
        const defaultCategory = MARKET_SCOPING_EVIDENCE_CATEGORIES.includes(cleanDocType)
          ? cleanDocType
          : "other";
        const rawCategory =
          typeof req.body?.evidenceCategory === "string"
            ? req.body.evidenceCategory.trim() || defaultCategory
            : (req.body?.evidenceCategory ?? defaultCategory);
        const rawDescription =
          typeof req.body?.description === "string"
            ? req.body.description.trim() || cleanLabel
            : (req.body?.description ?? cleanLabel);
        const evidenceMeta = normalizeEvidenceMetadata({
          evidenceCategory: rawCategory,
          sourceName: req.body?.sourceName,
          obtainedDate: req.body?.obtainedDate,
          relatedSupplierId: req.body?.relatedSupplierId,
          relatedMethodId: req.body?.relatedMethodId,
          description: rawDescription,
        });

        if (evidenceMeta.relatedSupplierId) {
          const supplier = await MarketScopingSupplier.findOne({
            where: { id: evidenceMeta.relatedSupplierId, marketScopingId: study.id },
            transaction,
          });
          if (!supplier) {
            throw workflowError("relatedSupplierId does not belong to this market scoping study.", 400);
          }
        }
        if (evidenceMeta.relatedMethodId) {
          const method = await MarketScopingMethod.findOne({
            where: { id: evidenceMeta.relatedMethodId, marketScopingId: study.id },
            transaction,
          });
          if (!method) {
            throw workflowError("relatedMethodId does not belong to this market scoping study.", 400);
          }
        }

        // Append-only: never overwrite or destroy prior evidence files.
        const created = await Document.create(
          {
            filename,
            mimeType: req.file.mimetype,
            sizeBytes: req.file.size,
            content: req.file.buffer,
            checksum,
            entityRef,
            entityId: studyId,
            docType: cleanDocType ?? evidenceMeta.evidenceCategory,
            label: cleanLabel ?? null,
            uploadedById: req.currentUser.id,
            uploadedAt: new Date(),
          },
          { transaction }
        );

        const evidenceLink = await MarketScopingEvidence.create(
          {
            marketScopingId: study.id,
            documentId: created.id,
            studyVersion: study.version,
            ...evidenceMeta,
            preservedOnRevision: false,
          },
          { transaction }
        );

        await audit(
          actorAudit(req, {
            actionType: "document.uploaded",
            entityRef,
            entityId: studyId,
            summary: clampAuditSummary(`Market scoping evidence uploaded (${filename}).`),
            afterState: {
              documentId: created.id,
              evidenceId: evidenceLink.id,
              studyVersion: study.version,
              filename,
              checksum,
              docType: created.docType,
              evidenceCategory: evidenceLink.evidenceCategory,
            },
          })
        );
        return created;
      } else if(packetRefs.includes(entityRef)) await requirePacket(req,entityRef,Number(entityId),docType,transaction);
      else await lockTechnicalAttachment(req, entityRef, Number(entityId), transaction, { docType });
      // New evidence is appended, never substituted for an official old file.
      const created = await Document.create({ filename, mimeType: req.file.mimetype, sizeBytes: req.file.size, content: req.file.buffer, checksum, entityRef, entityId: Number(entityId), docType: docType ?? null, label: label ?? null, uploadedById: req.currentUser.id, uploadedAt: new Date() }, { transaction });
      await audit(actorAudit(req, { actionType: "document.uploaded", entityRef, entityId: Number(entityId), summary: "Supporting procurement evidence uploaded.", afterState: { documentId: created.id, filename, checksum, docType: docType ?? null } }));
      return created;
    });
    return res.status(201).json(serialize(document));
  }

  // Re-uploading the same slot replaces rather than accumulating duplicates,
  // which is what "attach your PhilGEPS certificate" means in practice.
  if (docType) {
    await Document.destroy({ where: { entityRef, entityId: Number(entityId), docType } });
  }

  const document = await Document.create({
    filename,
    mimeType: req.file.mimetype,
    sizeBytes: req.file.size,
    content: req.file.buffer,
    checksum,
    entityRef,
    entityId: Number(entityId),
    docType: docType ?? null,
    label: label ?? null,
    uploadedById: req.currentUser.id,
    uploadedAt: new Date(),
  });

  await auditFromRequest(req, {
    actionType: "document.uploaded",
    entityRef,
    entityId: Number(entityId),
    summary: `Uploaded ${filename} (${(req.file.size / 1024).toFixed(0)} KB)`,
    afterState: { documentId: document.id, docType: docType ?? null, checksum },
  });

  res.status(201).json(serialize(document));
};

export const listDocuments = async (req, res) => {
  const { entityRef, entityId } = req.query;
  if (!entityRef || !entityId) {
    return res.status(400).json({ message: "entityRef and entityId are required." });
  }

  const access = await accessFor(req, entityRef, Number(entityId));
  if (!access.read) {
    return res.status(403).json({ message: "You may not view documents on that record." });
  }

  let where = { entityRef, entityId: Number(entityId) };
  if (entityRef === BID_ENVELOPE_ENTITY) where.docType = { [Op.in]: access.envelopeTypes };
  if (entityRef === "marketScoping") {
    const links = await MarketScopingEvidence.findAll({
      where: { marketScopingId: Number(entityId) },
      attributes: ["documentId"],
    });
    const linkedIds = [...new Set(links.map((l) => Number(l.documentId)).filter((n) => n > 0))];
    if (linkedIds.length > 0) {
      where = {
        entityRef,
        [Op.or]: [{ entityId: Number(entityId) }, { id: { [Op.in]: linkedIds } }],
      };
    }
  }

  // Metadata only — never selects the blob column.
  const documents = await Document.findAll({
    where,
    attributes: DOCUMENT_METADATA_ATTRIBUTES,
    include: [{ model: User, as: "uploadedBy", attributes: ["id", "name"] }],
    order: [["uploadedAt", "DESC"]],
  });

  res.json(documents.map(serialize));
};

export const downloadDocument = async (req, res) => {
  const document = await Document.findByPk(req.params.id, { attributes: DOCUMENT_METADATA_ATTRIBUTES });
  if (!document) return res.status(404).json({ message: "Document not found." });

  const access = await accessFor(req, document.entityRef, document.entityId, { docType: document.docType });
  if (!access.read) {
    await auditFromRequest(req, {
      actionType: AUDIT_ACTIONS.PERMISSION_DENIED,
      entityRef: document.entityRef,
      entityId: document.entityId,
      outcome: "denied",
      summary: `Refused download of document #${document.id}`,
    });
    return res.status(403).json({ message: "You may not download that document." });
  }

  const stored = await Document.findByPk(document.id, { attributes: ["id", "content"] });
  if (!stored) return res.status(404).json({ message: "Document not found." });
  const isEnvelope = document.entityRef === BID_ENVELOPE_ENTITY;
  const content = isEnvelope ? openBidEnvelope({ ...document.get({ plain: true }), content: stored.content }) : stored.content;
  if (isEnvelope) {
    await auditFromRequest(req, { actionType: "bid.envelopeDownloaded", entityRef: "bid", entityId: document.entityId,
      summary: "Authorized download of a demo bid envelope.", afterState: { documentId: document.id, docType: document.docType } });
    res.setHeader("Cache-Control", "private, no-store");
  }

  // Always a download, never rendered in place: an uploaded file must not be
  // able to execute in our origin. `nosniff` stops the browser second-guessing
  // the declared type.
  res.setHeader("Content-Type", document.mimeType);
  res.setHeader("Content-Length", document.sizeBytes);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
  res.setHeader("Content-Disposition", `attachment; filename="${document.filename}"`);
  res.send(content);
};

export const deleteDocument = async (req, res) => {
  const document = await Document.findByPk(req.params.id, {
    attributes: DOCUMENT_METADATA_ATTRIBUTES,
  });
  if (!document) return res.status(404).json({ message: "Document not found." });
  if ([...packetRefs, "rfq", "budgetControlRequest"].includes(document.entityRef)) throw workflowError("Official evidence is permanently preserved. Attach an additional supporting record instead of deleting it.");

  if (document.entityRef === "marketScoping") {
    await withAuditTransaction(async (transaction, audit) => {
      const study = await MarketScoping.findByPk(document.entityId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!study) throw workflowError("Market scoping study not found.", 404);
      if (!req.permissions.has("marketScoping.edit")) {
        throw workflowError("You may not remove that document.", 403);
      }
      await assertDepartmentScope(req, study.departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });
      const allLinks = await MarketScopingEvidence.findAll({
        where: { documentId: document.id },
        transaction,
      });
      const currentLink = allLinks.find((l) => Number(l.marketScopingId) === Number(study.id)) ?? null;
      const crossRevisionRefCount = allLinks.filter(
        (l) => Number(l.marketScopingId) !== Number(study.id)
      ).length;
      const currentVersionReviewCount = await MarketScopingReview.count({
        where: { marketScopingId: study.id, studyVersion: study.version },
        transaction,
      });

      if (
        isEvidenceImmutableForStudy(study, currentLink, {
          currentVersionReviewCount,
          crossRevisionRefCount,
        })
      ) {
        throw workflowError(EVIDENCE_PRESERVATION_MESSAGE, 409);
      }

      if (currentLink) {
        await MarketScopingEvidence.destroy({
          where: { id: currentLink.id },
          transaction,
        });
      }
      await document.destroy({ transaction });
      await audit(
        actorAudit(req, {
          actionType: "document.deleted",
          entityRef: document.entityRef,
          entityId: document.entityId,
          summary: clampAuditSummary(`Removed unsubmitted draft evidence ${document.filename}.`),
          beforeState: {
            documentId: document.id,
            evidenceId: currentLink?.id ?? null,
            checksum: document.checksum,
          },
        })
      );
    });
    return res.json({ message: "Draft evidence document removed." });
  }

  const access = await accessFor(req, document.entityRef, document.entityId);
  if (!access.write) {
    return res.status(403).json({ message: "You may not remove that document." });
  }
  if (document.entityRef === "twgAssessment") {
    await withAuditTransaction(async (transaction, audit) => {
      await lockTechnicalAttachment(req, document.entityRef, document.entityId, transaction);
      if (await EvaluationReturn.findOne({ where: { targetType: "twgAssessment", targetId: document.entityId }, transaction })) throw workflowError("Supporting files from a previously submitted assessment remain part of its correction history. Attach an additional document instead.");
      await document.destroy({ transaction });
      await audit(actorAudit(req, { actionType: "document.deleted", entityRef: document.entityRef, entityId: document.entityId, summary: "Supporting file removed from a TWG draft.", beforeState: { documentId: document.id, checksum: document.checksum } }));
    });
    return res.json({ message: "Supporting file removed from the draft." });
  }

  await auditFromRequest(req, {
    actionType: "document.deleted",
    entityRef: document.entityRef,
    entityId: document.entityId,
    summary: `Removed ${document.filename}`,
    beforeState: { documentId: document.id, checksum: document.checksum },
  });

  await document.destroy();
  res.json({ message: "Document removed." });
};

const lockTechnicalAttachment = async (req, entityRef, entityId, transaction, { docType } = {}) => {
  let assessment, rfqId = entityId;
  if (entityRef === "twgAssessment") {
    assessment = await TwgAssessment.findByPk(entityId, { include: [{ model: Bid, as: "bid" }], transaction });
    if (!assessment) throw workflowError("TWG assessment not found.", 404);
    rfqId = assessment.bid.rfqId;
  }
  const rfq = await Rfq.findByPk(rfqId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!rfq) throw workflowError("Procurement not found.", 404);
  if (assessment) {
    await assessment.reload({ transaction });
    if (assessment.excludedForConflict || await EvaluatorDeclaration.findOne({ where: { rfqId: rfq.id, userId: req.currentUser.id, noConflictDeclared: false }, transaction })) throw workflowError("A reported conflict of interest prevents changes to this evaluation's documents.", 403);
    if (assessment.status !== "draft" || rfq.status !== "opened" || assessment.memberId !== req.currentUser.id || !req.permissions.has("bidding.technicalInput")) throw workflowError("Supporting files cannot be changed after TWG submission.", 403);
  } else if (["awarded", "cancelled"].includes(rfq.status) || !(["bidding.publish", "bidding.chairEvaluation"].some((permission) => req.permissions.has(permission)) || (docType === "rfqCancellationEvidence" && req.currentUser.Role?.key === "hope" && req.permissions.has("bidding.award")))) throw workflowError("Supporting records cannot be changed at this procurement stage.", 403);
};
