import { Op } from "sequelize";
import { PrHeader } from "../models/prModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { Invoice } from "../models/paymentModel.js";
import { Rfq } from "../models/biddingModel.js";
import { ProcurementMode } from "../models/procurementModeModel.js";
import { Obligation } from "../models/appropriationModel.js";
import { Document } from "../models/documentModel.js";
import { withAuditTransaction } from "../services/auditLog.js";
import { workflowError, actorAudit } from "../services/workflowSupport.js";
import { nextSequenceNo, withSequenceRetry } from "../services/sequenceNo.js";
import { assertRecoveryNotHeld } from "../services/procurementRecovery.js";
import { getAccessibleDepartmentIds } from "../services/requisitionRecords.js";
import { notifyUsers, notifyByPermission, NOTIFICATION_EVENTS } from "../services/notifier.js";
import { cents } from "../services/financialCalculations.js";
import { manilaDate } from "../services/planSchedule.js";
import { validDateOnly } from "../services/procurementInformation.js";
import { procurementAmountError, sourcingError } from "../services/procurementThresholds.js";
import { getLguProfile } from "../models/systemSettingModel.js";

const required = (value, name) => {
  if (typeof value !== "string" || !value.trim() || value.length > 240)
    throw workflowError("Enter a valid " + name + ".", 400);
  return value.trim();
};

export const directPurchase = async (req, res) => {
  const { action, channel, method, amount, purchasedOn } = req.body;
  const authorizing = action === "authorize";
  if (!["authorize", "claim"].includes(action) || !req.permissions.has(authorizing ? "pr.approve" : "pr.endorse"))
    throw workflowError(
      "Only the designated approving officer or requesting office head may perform this step.",
      403,
    );
  const saved = await withSequenceRetry(() =>
    withAuditTransaction(async (transaction, audit) => {
      const pr = await PrHeader.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (
        !pr ||
        pr.status !== "approved" ||
        !pr.reviewPacket?.checked ||
        (await ProcurementMode.findByPk(pr.procurementModeId, { transaction }))?.key !== "directAcquisition"
      )
        throw workflowError("A BAC-checked approved Direct Acquisition PR is required.", 409);
      const app = await AppEntry.findByPk(pr.appEntryId, { transaction });
      assertRecoveryNotHeld(app);
      const issue =
        sourcingError("directAcquisition", app.category, app.sourcingProfile) ||
        procurementAmountError(Number(app.abc), "directAcquisition", await getLguProfile(), app.category);
      if (issue || !["approved", "locked"].includes(app.status))
        throw workflowError(issue || "Plan not final.", 409);
      const ors = await Obligation.findOne({
        where: { prHeaderId: pr.id, status: "obligated", appropriationId: app.appropriationId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (
        !ors ||
        (await Rfq.count({
          where: { prHeaderId: pr.id, status: { [Op.notIn]: ["cancelled", "failed"] } },
          transaction,
        }))
      )
        throw workflowError("A valid ORS without an active solicitation is required.", 409);
      const beforeState = pr.directPurchase;
      const stamp = { by: req.currentUser.id, name: req.currentUser.name, at: new Date().toISOString() };
      let record;
      if (authorizing) {
        if (beforeState || pr.requesterId === stamp.by)
          throw workflowError("An independent, one-time authorization is required.", 409);
        if (
          !["philgeps", "ecommerce", "offShelf"].includes(channel) ||
          !["reimbursement", "pettyCash"].includes(method)
        )
          throw workflowError("Choose a sourcing basis and settlement method.", 400);
        record = {
          stage: "authorized",
          authorization: stamp,
          channel,
          method,
          supplier: required(req.body.supplier, "supplier"),
          verification: required(req.body.verification, "supplier verification and eligibility basis"),
          reference: required(req.body.reference, "HoPE authority reference"),
        };
      } else {
        if (beforeState?.stage !== "authorized") throw workflowError("This PR is not awaiting a receipt.", 409);
        if (
          beforeState.authorization.by === stamp.by ||
          !(await getAccessibleDepartmentIds(req, { transaction })).includes(Number(pr.departmentId))
        )
          throw workflowError("Only the originating office head may file this claim.", 403);
        if (
          !validDateOnly(purchasedOn) ||
          purchasedOn > manilaDate() ||
          purchasedOn < manilaDate(new Date(beforeState.authorization.at))
        )
          throw workflowError("Purchase must be on or after authorization and no later than today.", 400);
        if (
          !/^\d+(\.\d{1,2})?$/.test(String(amount)) ||
          cents(amount) <= 0 ||
          cents(amount) > Math.min(cents(pr.totalAmount), cents(ors.amount))
        )
          throw workflowError("Enter a positive receipt amount within the PR and ORS.", 400);
        const receipt = await Document.findOne({
          where: { entityRef: "prPacket", entityId: pr.id, docType: "directReceipt" },
          order: [["id", "DESC"]],
          transaction,
        });
        if (!receipt) throw workflowError("Upload the invoice or acceptable proof of purchase first.", 409);
        const claim = {
          ...beforeState,
          stage: "submitted",
          claimant: stamp,
          prNumber: pr.prNumber,
          receiptId: receipt.id,
          amount: Number(amount),
          purchasedOn,
          receiptNo: required(req.body.receiptNo, "receipt reference"),
          payee: required(req.body.payee, "claimant or petty cash custodian"),
          acceptance: required(req.body.acceptance, "receipt and acceptance certification"),
        };
        let invoice = await Invoice.findOne({
          where: { directPrId: pr.id },
          transaction,
          lock: transaction.LOCK.UPDATE,
        });
        const data = {
          directPrId: pr.id,
          directFiscalYear: app.fiscalYear,
          directClaim: claim,
          status: "submitted",
          amount,
          supplierInvoiceRef: claim.receiptNo,
          submittedAt: new Date(),
          remarks: null,
        };
        if (invoice) {
          if (invoice.status !== "returned") throw workflowError("This PR already has a claim.", 409);
          await invoice.update(data, { transaction });
        } else
          invoice = await Invoice.create(
            {
              ...data,
              invoiceNo: await nextSequenceNo(Invoice, "invoiceNo", "INV", new Date().getFullYear(), {
                transaction,
              }),
            },
            { transaction },
          );
        record = { ...claim, invoiceId: invoice.id, invoiceNo: invoice.invoiceNo };
      }
      await pr.update({ directPurchase: record }, { transaction });
      await audit(
        actorAudit(req, {
          actionType: "pr.direct." + action,
          entityRef: "pr",
          entityId: pr.id,
          summary: pr.prNumber + " Direct Acquisition " + action,
          beforeState,
          afterState: record,
        }),
      );
      return { record, requesterId: pr.requesterId, prNumber: pr.prNumber };
    }),
  );
  const notice = {
    type: NOTIFICATION_EVENTS.PR_APPROVED,
    title: saved.prNumber + " Direct Acquisition " + saved.record.stage,
    body: saved.record.supplier,
    link: authorizing ? "/purchase-requisitions" : "/invoices",
    refEntity: "pr",
    refId: Number(req.params.id),
    severity: "info",
  };
  if (authorizing) await notifyUsers([saved.requesterId], notice);
  else await notifyByPermission("payment.certify", notice);
  res.json(saved.record);
};

export function claimDeductions(invoice, body) {
  const gross = cents(invoice.amount);
  const values = ["ewtAmount", "vatWithheldAmount", "otherDeductions"].map((k) => {
    if (!/^\d+(\.\d{1,2})?$/.test(String(body[k])))
      throw workflowError("Accounting must specify each withholding amount, including zero.", 400);
    return cents(body[k]);
  });
  const net = gross - values.reduce((sum, v) => sum + v, 0);
  if (net <= 0) throw workflowError("Deductions must be below the gross claim.", 400);
  return {
    grossAmount: gross / 100,
    ewtAmount: values[0] / 100,
    vatWithheldAmount: values[1] / 100,
    otherDeductions: values[2] / 100,
    netAmount: net / 100,
    retentionAmount: 0,
    liquidatedDamages: 0,
    breakdown: { basis: required(body.basis, "accounting assessment reference") },
  };
}
