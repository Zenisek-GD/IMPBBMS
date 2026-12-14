import { PrHeader } from "../models/prModel.js";
const invitationEligible = (vendor, day) =>
  vendor?.registrationStatus === "verified" &&
  vendor.philgepsRegistrationNo?.trim() &&
  ["red", "platinum"].includes(vendor.philgepsMembership) &&
  (!vendor.philgepsExpiry || vendor.philgepsExpiry >= day);
import { withAuditTransaction } from "../services/auditLog.js";
import { actorAudit, workflowError } from "../services/workflowSupport.js";
import { minimumPostingDays } from "../services/procurementThresholds.js";
import { todayManilaDateOnly } from "../services/marketScopingPolicy.js";
import { ProcurementEvidence } from "../models/procurementEvidenceModel.js";
import { Rfq } from "../models/biddingModel.js";
import { Announcement } from "../models/announcementModel.js";
import { ProcurementMode } from "../models/procurementModeModel.js";
import { Vendor } from "../models/vendorModel.js";

const rfqLookup = async (id, transaction) => {
  const rfq = await Rfq.findByPk(id, {
    include: [{ model: ProcurementMode, as: "mode" }],
    transaction,
    lock: transaction?.LOCK.UPDATE,
  });
  if (!rfq) throw workflowError("Solicitation not found.", 404);
  return rfq;
};

export function postingDeadline(rfq) {
  const days = minimumPostingDays(rfq);
  if (!days) return null;
  return todayManilaDateOnly(new Date(new Date(rfq.closingDate).getTime() - days * 86400000));
}

export function evidenceIssues(rfq, records, portalAt) {
  const issues = [];
  if (rfq.mode?.key === "smallValueProcurement") {
    const invited = new Set(
      records
        .filter(
          (r) =>
            r.channel === "invitation" &&
            r.status === "recorded" &&
            r.vendorId &&
            new Date(r.eventAt) < new Date(rfq.closingDate),
        )
        .map((r) => r.vendorId),
    );
    if (invited.size < 3)
      issues.push("Record distribution to at least three distinct qualified suppliers (IRR 34.3.c).");
  }
  const deadline = postingDeadline(rfq);
  if (deadline) {
    for (const channel of ["philgeps", "premises"]) {
      if (
        !records.some(
          (r) =>
            r.channel === channel &&
            r.status === "verified" &&
            todayManilaDateOnly(new Date(r.eventAt)) <= deadline,
        )
      )
        issues.push(`Verify timely ${channel} posting by ${deadline} (Manila).`);
    }
    if (!portalAt || todayManilaDateOnly(new Date(portalAt)) > deadline)
      issues.push(`A timely linked public announcement is required by ${deadline}.`);
  }
  return issues;
}

async function evidenceSummary(rfq, transaction) {
  const records = await ProcurementEvidence.findAll({
    where: { rfqId: rfq.id },
    order: [["id", "ASC"]],
    transaction,
  });
  const portalAt = await Announcement.min("publishedAt", {
    where: { rfqId: rfq.id, status: "published" },
    transaction,
  });
  return {
    records,
    portalAt: portalAt || null,
    internalAt: rfq.schedulePublishedAt,
    deadline: postingDeadline(rfq),
    issues: evidenceIssues(rfq, records, portalAt),
  };
}

export async function assertDistribution(rfq, transaction) {
  const summary = await evidenceSummary(rfq, transaction);
  if (summary.issues.length) throw workflowError(summary.issues.join(" "), 409);
}

export async function listEvidence(req, res) {
  const rfq = await rfqLookup(req.params.id);
  const suppliers =
    rfq.mode.key === "smallValueProcurement"
      ? await Vendor.findAll({
          where: { registrationStatus: "verified" },
          attributes: [
            "id",
            "businessName",
            "registrationStatus",
            "philgepsMembership",
            "philgepsRegistrationNo",
            "philgepsExpiry",
          ],
          order: [["businessName", "ASC"]],
        })
      : [];
  const check = rfq.prHeaderId && (await PrHeader.findByPk(rfq.prHeaderId))?.reviewPacket?.checked;
  const list = check ? suppliers.filter((v) => invitationEligible(v, todayManilaDateOnly())) : suppliers;
  res.json({
    ...(await evidenceSummary(rfq)),
    canvasser: check?.canvasser,
    suppliers: list.map(({ id, businessName }) => ({ id, businessName })),
  });
}

const required = (body, key) => {
  const value = body[key];
  if (typeof value !== "string" || !value.trim() || value.length > 255)
    throw workflowError(`Enter a valid ${key} (up to 255 characters).`, 400);
  return value.trim();
};

export async function saveEvidence(req, res) {
  const result = await withAuditTransaction(async (transaction, audit) => {
    const rfq = await rfqLookup(req.params.id, transaction);
    if (!["published", "closed"].includes(rfq.status))
      throw workflowError("Record evidence after publication and before opening.", 409);
    const body = req.body;
    const channel = body.channel;
    if (!["philgeps", "premises", "invitation"].includes(channel))
      throw workflowError("Select a posting channel.", 400);
    const eventAt = new Date(required(body, "eventAt"));
    if (
      !Number.isFinite(eventAt.getTime()) ||
      eventAt > new Date() ||
      eventAt >= new Date(rfq.closingDate) ||
      (rfq.schedulePublishedAt && eventAt < new Date(rfq.schedulePublishedAt))
    )
      throw workflowError(
        "Use the actual time after local publication, before closing, and not in the future.",
        400,
      );
    const entry = {
      channel,
      rfqId: rfq.id,
      eventAt,
      reference: required(body, "reference"),
      proof: required(body, "proof"),
      recordedById: req.currentUser.id,
      status: "pending",
    };
    if (channel === "invitation") {
      if (rfq.mode.key !== "smallValueProcurement")
        throw workflowError("Only SVP uses this distribution register.", 400);
      const vendor = await Vendor.findByPk(body.vendorId, { transaction });
      if (vendor?.registrationStatus !== "verified") throw workflowError("Select a verified recipient.", 400);
      const check =
        rfq.prHeaderId && (await PrHeader.findByPk(rfq.prHeaderId, { transaction }))?.reviewPacket?.checked;
      if (check?.canvasserId && check.canvasserId !== req.currentUser.id)
        throw workflowError("Only the designated canvasser may record invitations: " + check.canvasser, 403);
      if (check && !invitationEligible(vendor, todayManilaDateOnly(eventAt)))
        throw workflowError("Verify the supplier's PhilGEPS registration for this invitation.", 400);
      Object.assign(entry, {
        method: required(body, "method"),
        vendorId: vendor.id,
        recipient: vendor.businessName,
        status: "recorded",
      });
    } else if (
      await ProcurementEvidence.findOne({
        where: { rfqId: rfq.id, channel, status: ["pending", "verified"] },
        transaction,
      })
    ) {
      throw workflowError(
        "A posting for this channel is already filed. Resolve the existing evidence first.",
        409,
      );
    }
    const row = await ProcurementEvidence.create(entry, { transaction });
    await audit(
      actorAudit(req, {
        actionType: "rfq.evidenceFiled",
        entityRef: "rfq",
        entityId: rfq.id,
        summary: `${rfq.referenceNo} ? ${channel} ? ${entry.reference}`,
        afterState: row.toJSON(),
      }),
    );
    return row;
  });
  res.status(201).json(result);
}

export async function reviewEvidence(req, res) {
  await withAuditTransaction(async (transaction, audit) => {
    const rfq = await rfqLookup(req.params.id, transaction);
    const row = await ProcurementEvidence.findOne({
      where: { id: req.params.recordId, rfqId: rfq.id },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    const status = req.body.status;
    if (
      !["published", "closed"].includes(rfq.status) ||
      row?.status !== "pending" ||
      !["verified", "rejected"].includes(status)
    )
      throw workflowError("Select pending posting evidence and a valid decision.", 409);
    if (row.recordedById === req.currentUser.id)
      throw workflowError("A separate reviewer must verify the posting.", 403);
    await row.update(
      {
        status,
        verifiedById: req.currentUser.id,
        verifiedAt: new Date(),
        remarks: required(req.body, "remarks"),
      },
      { transaction },
    );
    if (status === "verified" && row.channel === "philgeps")
      await rfq.update({ philgepsPostedAt: row.eventAt, philgepsReference: row.reference }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: "rfq.evidenceReviewed",
        entityRef: "rfq",
        entityId: rfq.id,
        summary: `${rfq.referenceNo} ? ${row.channel} ? ${status}`,
        afterState: row.toJSON(),
      }),
    );
  });
  res.json({ message: "Review recorded." });
}
