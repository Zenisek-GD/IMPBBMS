import { Op } from "sequelize";
import { Delivery, Contract } from "../models/contractModel.js";
import { Award, Rfq } from "../models/biddingModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import { Department } from "../models/departmentModel.js";
import { Invoice, Payment } from "../models/paymentModel.js";
import { Permission } from "../models/permissionModel.js";
import { Role } from "../models/roleModel.js";
import { User } from "../models/userModel.js";
import { Vendor } from "../models/vendorModel.js";
import { archivedHistoricalIds } from "./historicalAwards.js";
import { fundingIncludes, fundingYearOf } from "./fundingYear.js";

const HOUR_MS = 3_600_000;
export const SUPPLY_STAGES = {
  inspection: { label: "Inspection and acceptance", office: "Supply Office", permission: "delivery.report", hours: 72,
    nextAction: "Review the reported items or completed service and record the inspection decision." },
  invoice: { label: "Awaiting supplier invoice", office: "Supplier", permission: "delivery.submitInvoice", hours: 120,
    nextAction: "Submit the invoice for this accepted delivery or completed service." },
  correction: { label: "Invoice returned for correction", office: "Supplier", permission: "delivery.submitInvoice", hours: 120,
    nextAction: "Review the return remarks, correct the invoice and resubmit it." },
  certification: { label: "Invoice certification", office: "Municipal Accounting Office", permission: "payment.certify", hours: 72,
    nextAction: "Review the submitted invoice and record the certification or return decision." },
  voucher: { label: "Voucher approval", office: "Office of the Mayor", permission: "payment.approveVoucher", hours: 72,
    nextAction: "Verify the department head approval, certifications and chief executive authority or documented exception." },
  release: { label: "Payment release", office: "Municipal Treasurer's Office", permission: "payment.release", hours: 72,
    nextAction: "Review the prepared voucher and record payment release through the existing workflow." },
  paid: { label: "Payment released" },
  rejected: { label: "Inspection rejected", nextAction: "Review the inspection remarks before reporting another delivery or completion." },
  closed: { label: "Contract closed", nextAction: "Review the contract and any recorded settlement." },
  onHold: { label: "Awaiting workflow records", nextAction: "Verify the related invoice or voucher before proceeding." },
};

export const supplyConfig = (env = process.env) => {
  const number = (key, fallback, minimum = 1) => {
    const value = Number(env[key]);
    return String(env[key] ?? "").trim() && Number.isInteger(value) && value >= minimum && value <= 8760
      ? value : fallback;
  };
  return {
    hours: {
      inspection: number("SUPPLY_INSPECTION_HOURS", 72),
      invoice: number("SUPPLY_INVOICE_HOURS", 120),
      correction: number("SUPPLY_CORRECTION_HOURS", 120),
      certification: number("SUPPLY_CERTIFICATION_HOURS", 72),
      voucher: number("SUPPLY_VOUCHER_HOURS", 72),
      release: number("SUPPLY_RELEASE_HOURS", 72),
    },
    offices: {
      inspection: env.SUPPLY_OFFICE_CODE?.trim() || "GSO",
      certification: env.SUPPLY_ACCOUNTING_CODE?.trim() || "ACCTG",
      voucher: env.SUPPLY_MAYOR_CODE?.trim() || "OMAYOR",
      release: env.SUPPLY_TREASURY_CODE?.trim() || "TREAS",
    },
    reminderHours: number("SUPPLY_ALERT_REMINDER_HOURS", 48, 0),
    emailEnabled: env.SUPPLY_ALERT_EMAIL_ENABLED === "true",
  };
};

export function fulfillmentTypeOf(delivery, category) {
  if (category === "consulting") return "services";
  if (category === "infrastructure") return "works";
  // Legacy goods-category contracts can also cover non-consulting services.
  return delivery.fulfillmentType ?? null;
}

export const fulfillmentLabel = (type) => ({
  goods: "Goods", services: "Services", works: "Infrastructure works",
})[type] ?? "Goods or services (unclassified)";

export const supplyTrackingPath = (id) => `/deliveries?delivery=${id}`;
export const supplyAssignment = (recipients) => ({
  assignedUser: recipients?.length === 1 ? recipients[0].name : null,
  assignedCount: recipients?.length ?? null,
});
const timestamp = (value) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
};

export function projectSupplyStage(delivery, invoice, returnedAt, {
  now = new Date(), config = supplyConfig(), invoiceEventId = null,
} = {}) {
  const contract = delivery.contract ?? {};
  const payment = invoice?.payment;
  let stage = "onHold";
  let startedAt = null;
  let sourceId = delivery.id;
  if (payment?.status === "released" || invoice?.status === "paid") {
    stage = "paid";
    startedAt = payment?.releasedAt;
  } else if (delivery.status === "rejected") {
    stage = "rejected";
    startedAt = delivery.inspectedAt;
  } else if (["cancelled", "rescinded", "completed"].includes(contract.status)) {
    stage = "closed";
    startedAt = contract.terminatedAt ?? contract.actualCompletionAt;
  } else if (contract.status === "active") {
    if (["reported", "underInspection"].includes(delivery.status)) {
      stage = "inspection";
      startedAt = delivery.createdAt;
    } else if (delivery.status === "accepted" && !invoice) {
      stage = "invoice";
      startedAt = delivery.inspectedAt;
    } else if (invoice?.status === "returned") {
      stage = "correction";
      startedAt = returnedAt;
      sourceId = invoice.id;
    } else if (invoice?.status === "submitted") {
      stage = "certification";
      startedAt = invoice.submittedAt;
      sourceId = invoice.id;
    } else if (invoice?.status === "certified" && payment?.status === "prepared") {
      stage = payment.voucherApproval?.at ? "release" : "voucher";
      startedAt = payment.voucherApproval?.at ?? payment.preparedAt;
      sourceId = payment.id;
    }
  }
  const definition = SUPPLY_STAGES[stage];
  const start = timestamp(startedAt);
  const timeLimitHours = fulfillmentTypeOf(delivery, contract.category) === "works" ? null : config.hours[stage] ?? null;
  const dueAt = start && timeLimitHours ? new Date(start.getTime() + timeLimitHours * HOUR_MS) : null;
  return {
    key: stage,
    stageKey: dueAt ? `${stage}:${sourceId}:${start.getTime()}${["correction", "certification"].includes(stage) && invoiceEventId ? `:${invoiceEventId}` : ""}` : null,
    label: definition.label,
    office: definition.office ?? null,
    nextAction: definition.nextAction ?? null,
    startedAt: start,
    timeLimitHours,
    dueAt,
    hoursPending: start && timeLimitHours ? Math.floor(Math.max(0, now - start) / HOUR_MS) : null,
    hoursOverdue: dueAt && now > dueAt ? Math.floor((now - dueAt) / HOUR_MS) : null,
    overdue: Boolean(dueAt && now > dueAt),
    missingStart: Boolean(timeLimitHours && !start),
  };
}

const recipientInclude = (keys) => ({
  model: Role, required: true, include: [{ model: Permission, where: { key: { [Op.in]: keys } }, required: true }],
});

// Match the designated municipal office, its divisions and the live permission
// grant. A vacant queue is left visibly unassigned.
export async function supplyRecipients(stage, delivery, config = supplyConfig(), { transaction } = {}) {
  const permission = SUPPLY_STAGES[stage]?.permission;
  if (!permission) return [];
  const attributes = ["id", "name", "email"];
  if (["invoice", "correction"].includes(stage)) {
    const vendor = await Vendor.findByPk(delivery.contract.vendorId, { attributes: ["userId"], transaction });
    if (!vendor?.userId) return [];
    return User.findAll({ where: { id: vendor.userId, status: "active" }, attributes, include: [recipientInclude([permission])], transaction });
  }
  const office = await Department.findOne({ where: { code: config.offices[stage], status: "active" }, transaction });
  if (!office) return [];
  const divisions = await Department.findAll({ where: { parentDepartmentId: office.id, status: "active" }, attributes: ["id"], transaction });
  const keys = stage === "inspection" ? [permission] : [permission, "payment.view"];
  const candidates = await User.findAll({
    where: { departmentId: { [Op.in]: [office.id, ...divisions.map((division) => division.id)] }, status: "active" },
    attributes, include: [recipientInclude(keys)], order: [["id", "ASC"]], transaction,
  });
  return candidates.filter((user) => keys.every((key) => user.Role.Permissions.some((grant) => grant.key === key)));
}

export const supplyContractInclude = (where) => ({
  model: Contract, as: "contract", required: true, where,
  include: [
    { model: Vendor, as: "vendor", attributes: ["id", "businessName", "userId"] },
    { model: Award, as: "award", include: [{ model: Rfq, as: "rfq", include: fundingIncludes() }] },
  ],
});

// Bulk-load existing invoice/voucher state. A returned invoice is anchored to the
// actual return event, never to updatedAt (which unrelated edits also change).
export async function loadSupplyStages(deliveries, options = {}) {
  if (!deliveries.length) return [];
  const invoices = await Invoice.findAll({
    where: { deliveryId: { [Op.in]: deliveries.map((delivery) => delivery.id) }, status: { [Op.ne]: "cancelled" } },
    include: [{ model: Payment, as: "payment" }],
    order: [["id", "DESC"]],
    transaction: options.transaction,
  });
  const byDelivery = new Map();
  for (const invoice of invoices) if (!byDelivery.has(invoice.deliveryId)) byDelivery.set(invoice.deliveryId, invoice);
  const reviewIds = [...byDelivery.values()].filter((invoice) => ["submitted", "returned"].includes(invoice.status)).map((invoice) => invoice.id);
  const events = reviewIds.length ? await AuditLog.findAll({
    where: {
      entityRef: "invoice", entityId: { [Op.in]: reviewIds }, outcome: "success",
      actionType: { [Op.in]: ["invoice.returned", "invoice.submitted", "invoice.resubmitted"] },
    },
    attributes: ["id", "entityId", "recordedAt", "actionType"], order: [["sequence", "ASC"]],
    transaction: options.transaction,
  }) : [];
  const latest = new Map(events.map((event) => [event.entityId, event]));
  return deliveries.map((delivery) => {
    const invoice = byDelivery.get(delivery.id);
    const event = latest.get(invoice?.id);
    const returnedAt = event?.actionType === "invoice.returned" ? event.recordedAt : null;
    return { delivery, invoice, stage: projectSupplyStage(delivery, invoice, returnedAt, { ...options, invoiceEventId: event?.id }) };
  });
}

export const supplyFiscalYear = (delivery) => fundingYearOf(delivery.contract.award?.rfq);

export async function listStalledSupplyFindings(contracts, { now = new Date(), config = supplyConfig() } = {}) {
  const active = contracts.filter((contract) => contract.status === "active");
  const deliveries = active.flatMap((contract) => (contract.deliveries ?? [])
    .map((delivery) => ({ ...delivery.get({ plain: true }), contract })));
  const stages = await loadSupplyStages(deliveries, { now, config });
  return stages.filter(({ delivery, stage }) => stage.overdue && fulfillmentTypeOf(delivery, delivery.contract.category) !== "works").map(({ delivery, stage }) => ({
    id: `supply:overdue:${delivery.id}`,
    type: "supplyStageOverdue",
    severity: "medium",
    deliveryId: delivery.id,
    contractId: delivery.contractId,
    referenceNo: delivery.contract.contractNo,
    stageLabel: stage.label,
    responsibleOffice: stage.office,
    hoursOverdue: stage.hoursOverdue,
    dueAt: stage.dueAt,
    ruleRef: "Internal Supply Office turnaround targets",
    summary: `${fulfillmentLabel(fulfillmentTypeOf(delivery, delivery.contract.category))} record #${delivery.id} is overdue at ${stage.label}. ${stage.office} has the next action.`,
    suggestedAction: stage.nextAction,
  }));
}

export async function findSupplyDelivery(id) {
  if (!Number.isSafeInteger(Number(id)) || Number(id) < 1) return null;
  const delivery = await Delivery.findByPk(id, { include: [
    supplyContractInclude({ id: { [Op.notIn]: await archivedHistoricalIds("contractId") } }),
    { model: User, as: "reportedBy", attributes: ["id", "name"] },
    { model: User, as: "inspectedBy", attributes: ["id", "name"] },
  ] });
  return delivery;
}
