import { Op } from "sequelize";
import { ReferencePrice } from "../models/procurementEvidenceModel.js";
import { MarketScopingItem } from "../models/marketScopingModel.js";
import { todayManilaDateOnly } from "../services/marketScopingPolicy.js";
import { withAuditTransaction } from "../services/auditLog.js";
import { actorAudit, workflowError } from "../services/workflowSupport.js";

export function priceFields(body) {
  const row = {};
  for (const field of [
    "code",
    "name",
    "category",
    "subcategory",
    "specifications",
    "unit",
    "source",
    "effective",
    "validUntil",
    "evidence",
  ]) {
    row[field] = typeof body?.[field] === "string" ? body[field].trim() : "";
    const limit = { code: 50, specifications: 4000, unit: 64 }[field] ?? 255;
    if ((!row[field] && field !== "subcategory") || row[field].length > limit)
      throw workflowError(`Enter a valid ${field} (maximum ${limit} characters).`, 400);
  }
  row.code = row.code.toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._-]*$/.test(row.code))
    throw workflowError("Use letters, digits, dots, underscores or hyphens for the code.", 400);
  if (!/^\d{1,13}(\.\d{1,2})?$/.test(String(body.unitPrice)) || Number(body.unitPrice) <= 0)
    throw workflowError("Enter a positive reference price with up to two decimals.", 400);
  for (const date of [row.effective, row.validUntil]) {
    if (
      !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0, 10) !== date
    )
      throw workflowError("Use valid YYYY-MM-DD dates.", 400);
  }
  if (row.validUntil < row.effective) throw workflowError("Validity ends before the effective date.", 400);
  return { ...row, unitPrice: body.unitPrice };
}

async function applicablePrices(code, transaction) {
  const today = todayManilaDateOnly();
  const all = await ReferencePrice.findAll({
    where: { status: "verified", effective: { [Op.lte]: today }, ...(code ? { code } : {}) },
    order: [["revision", "DESC"]],
    transaction,
    lock: transaction?.LOCK.UPDATE,
  });
  // Never fall back to an older price once its replacement has expired.
  return [...new Map(all.reverse().map((row) => [row.code, row])).values()].filter(
    (row) => row.validUntil >= today,
  );
}

export async function listPrices(req, res) {
  if (
    req.query.history === "1" &&
    (req.permissions.has("priceIndex.manage") || req.permissions.has("priceIndex.verify"))
  )
    return res.json(
      await ReferencePrice.findAll({
        order: [
          ["code", "ASC"],
          ["revision", "DESC"],
        ],
      }),
    );
  res.json(await applicablePrices());
}

export async function createPrices(req, res) {
  const rows = Array.isArray(req.body.rows) ? req.body.rows : [req.body];
  if (!rows.length || rows.length > 100) throw workflowError("Submit between 1 and 100 revisions.", 400);
  const batch = rows.map(priceFields).sort((a, b) => a.code.localeCompare(b.code));
  const result = await withAuditTransaction(async (transaction, audit) => {
    const saved = [];
    for (const data of batch) {
      const latest = await ReferencePrice.findOne({
        where: { code: data.code },
        order: [["revision", "DESC"]],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (latest?.status === "pending")
        throw workflowError(`${data.code} already has a revision awaiting review.`, 409);
      const row = await ReferencePrice.create(
        { ...data, revision: (latest?.revision ?? 0) + 1, createdById: req.currentUser.id },
        { transaction },
      );
      await audit(
        actorAudit(req, {
          actionType: "priceIndex.created",
          entityRef: "referencePrice",
          entityId: row.id,
          summary: `${row.code} revision ${row.revision}`,
          afterState: row.toJSON(),
        }),
      );
      saved.push(row);
    }
    return saved;
  });
  res.status(201).json(result);
}

export async function reviewPrice(req, res) {
  const { status, remarks } = req.body;
  if (
    !["verified", "rejected"].includes(status) ||
    typeof remarks !== "string" ||
    !remarks.trim() ||
    remarks.length > 255
  )
    throw workflowError("Record a decision and review notes.", 400);
  const result = await withAuditTransaction(async (transaction, audit) => {
    const row = await ReferencePrice.findByPk(req.params.priceId, { transaction, lock: transaction.LOCK.UPDATE });
    if (row?.status !== "pending") throw workflowError("This revision is no longer pending.", 409);
    if (row.createdById === req.currentUser.id)
      throw workflowError("A different BAC reviewer must verify this revision.", 403);
    await row.update(
      { status, remarks, reviewedById: req.currentUser.id, reviewedAt: new Date() },
      { transaction },
    );
    await audit(
      actorAudit(req, {
        actionType: "priceIndex.reviewed",
        entityRef: "referencePrice",
        entityId: row.id,
        summary: `${row.code} ? ${status}`,
        afterState: row.toJSON(),
      }),
    );
    return row;
  });
  res.json(result);
}

export async function indexedObservation(study, body, transaction) {
  const requested = await ReferencePrice.findByPk(body.priceIndexId, { transaction });
  const row = requested && (await applicablePrices(requested.code, transaction))[0];
  if (!row || row.id !== requested.id)
    throw workflowError("This reference price is no longer current. Refresh the BAC index.", 409);
  const item = await MarketScopingItem.findOne({
    where: { id: body.marketScopingItemId ?? 0, marketScopingId: study.id },
    transaction,
  });
  if (!item || !item.unit || item.unit.trim().toLowerCase() !== row.unit.toLowerCase())
    throw workflowError("Select a saved item with the same unit as the BAC price.", 400);
  return {
    marketScopingItemId: item.id,
    sourceType: "historical",
    sourceName: row.source,
    sourceReference: `BAC ${row.code} r${row.revision}`,
    observedDate: row.effective,
    validityDate: row.validUntil,
    specifications: row.specifications,
    unit: row.unit,
    unitPrice: row.unitPrice,
    quantity: item.quantity ?? 1,
    vatIncluded: true,
    isComparable: true,
    remarks: row.evidence,
    priceIndexSnapshot: row.toJSON(),
  };
}
