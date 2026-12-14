import { Op } from "sequelize";
import { AuditLog } from "../models/auditLogModel.js";
import { Invoice, Payment } from "../models/paymentModel.js";

const timelineActions = {
  "award.recommended": "Award recommended for approval",
  "award.approved": "Award approved",
  "award.published": "Notice of Award published",
  "contract.drafted": "Contract drafted",
  "contract.issuedForSignature": "Contract issued for signature",
  "contract.signed": "Contract signature recorded",
  "contract.ntp.issued": "Notice to Proceed issued",
  "contract.terminated": "Contract terminated",
  "delivery.routedToSupply": "Reported and routed to Supply Office",
  "delivery.accepted": "Inspection completed and accepted",
  "delivery.rejected": "Inspection completed and rejected",
  "invoice.submitted": "Supplier invoice submitted",
  "invoice.resubmitted": "Corrected invoice resubmitted",
  "invoice.returned": "Invoice returned for correction",
  "invoice.certified": "Invoice certified",
  "payment.prepared": "Disbursement voucher prepared",
  "payment.voucherApproved": "Voucher approval recorded",
  "payment.released": "Payment released",
};

export async function supplyTimeline(delivery, currentInvoice) {
  const { contract } = delivery;
  const olderInvoices = await Invoice.findAll({
    where: { deliveryId: delivery.id, status: "cancelled" },
    include: [{ model: Payment, as: "payment" }],
  });
  const invoices = [...olderInvoices, ...(currentInvoice ? [currentInvoice] : [])];
  const references = [
    { entityRef: "contract", entityId: contract.id },
    { entityRef: "delivery", entityId: delivery.id },
    ...(contract.awardId ? [{ entityRef: "award", entityId: contract.awardId }] : []),
    ...invoices.flatMap((invoice) => [
      { entityRef: "invoice", entityId: invoice.id },
      ...(invoice.payment ? [{ entityRef: "payment", entityId: invoice.payment.id }] : []),
    ]),
  ];
  const audit = await AuditLog.findAll({
    where: { [Op.or]: references, actionType: { [Op.in]: Object.keys(timelineActions) }, outcome: "success" },
    attributes: ["id", "entityRef", "entityId", "actionType", "recordedAt", "actorId", "actorName", "afterState"],
    order: [["sequence", "ASC"]],
  });
  const events = audit.map((entry) => ({
    id: `audit:${entry.id}`, label: timelineActions[entry.actionType], timestamp: entry.recordedAt,
    actorId: entry.actorId, actorName: entry.actorName, source: "audit",
    remarks: ["invoice.returned", "delivery.accepted", "delivery.rejected"].includes(entry.actionType)
      ? entry.afterState?.remarks ?? null : null,
  }));
  const hasAudit = (action, id) => audit.some((entry) => entry.actionType === action && entry.entityId === id);
  const fallback = (action, id, date, actor, remarks = null) => {
    if (!date || hasAudit(action, id)) return;
    events.push({
      id: `source:${action}:${id}`, label: timelineActions[action], timestamp: date,
      actorId: actor?.id ?? null, actorName: actor?.name ?? null, remarks, source: "record",
    });
  };
  fallback("contract.ntp.issued", contract.id, contract.noticeToProceedAt, null);
  fallback("delivery.routedToSupply", delivery.id, delivery.createdAt, delivery.reportedBy);
  if (["accepted", "rejected"].includes(delivery.status)) {
    fallback(`delivery.${delivery.status}`, delivery.id, delivery.inspectedAt, delivery.inspectedBy, delivery.remarks);
  }
  for (const invoice of invoices) {
    if (!hasAudit("invoice.resubmitted", invoice.id)) fallback("invoice.submitted", invoice.id, invoice.submittedAt, null);
    if (invoice.payment) {
      const payment = invoice.payment;
      fallback("payment.prepared", payment.id, payment.preparedAt, { id: payment.preparedById });
      fallback("payment.released", payment.id, payment.releasedAt, { id: payment.releasedById });
    }
  }
  events.sort((left, right) => new Date(left.timestamp) - new Date(right.timestamp));
  return {
    timeline: events,
    lastAction: events.at(-1) ?? null,
    historyIncomplete: !hasAudit("delivery.routedToSupply", delivery.id) ||
      (["accepted", "rejected"].includes(delivery.status) && !delivery.inspectedAt && !hasAudit(`delivery.${delivery.status}`, delivery.id)) ||
      (currentInvoice?.status === "returned" && !hasAudit("invoice.returned", currentInvoice.id)),
  };
}
