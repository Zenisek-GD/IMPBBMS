import { Department } from "../models/departmentModel.js";
import { supplyConfig } from "./supplyWorkflow.js";

import { PrHeader, PrLineItem } from "../models/prModel.js";
import { Delivery, Contract } from "../models/contractModel.js";
import { Rfq, Award } from "../models/biddingModel.js";
import { Document } from "../models/documentModel.js";
import { ProcurementMode } from "../models/procurementModeModel.js";
import { workflowError } from "./workflowSupport.js";
import { getAccessibleDepartmentIds, PR_CENTRAL_PERMISSIONS } from "./requisitionRecords.js";

export async function orderPacket(id, transaction) {
  const contract = await Contract.findByPk(id, { transaction });
  const award = contract && (await Award.findByPk(contract.awardId, { transaction }));
  const rfq = award && (await Rfq.findByPk(award.rfqId, { transaction }));
  const pr = rfq?.prHeaderId && (await PrHeader.findByPk(rfq.prHeaderId, { transaction }));
  if (!pr?.reviewPacket?.checked) return null;
  const mode = await ProcurementMode.findByPk(pr.procurementModeId, { transaction });
  const svp = mode?.key === "smallValueProcurement";
  const items = await PrLineItem.findAll({
    where: { prHeaderId: pr.id },
    attributes: ["id", "description", "unit", "quantity"],
    transaction,
  });
  return {
    prNumber: pr.prNumber,
    contractId: contract.id,
    status: contract.status,
    items,
    check: pr.reviewPacket.checked.reference,
    required: ["signedPr", ...(svp ? ["canvass", "abstract", "awardAcceptance"] : ["award"]), "signedPo"],
  };
}

export async function supplyOfficer(req, transaction) {
  if (!req.permissions.has("delivery.report") || !req.currentUser.departmentId) return false;
  const dept = await Department.findByPk(req.currentUser.departmentId, { transaction });
  if (dept?.status !== "active") return false;
  const office = dept.parentDepartmentId
    ? await Department.findByPk(dept.parentDepartmentId, { transaction })
    : dept;
  return office?.status === "active" && office.code === supplyConfig().offices.inspection;
}
export const canReadPacket = async (req) =>
  ["pr.review", "contract.draft", "audit.viewAll", "payment.view"].some((k) => req.permissions.has(k)) ||
  (await supplyOfficer(req));

export const getOrderPacket = async (req, res) => {
  if (!(await canReadPacket(req))) throw workflowError("BAC, Supply or finance access required.", 403);
  res.json(await orderPacket(req.params.id));
};

export async function packetAccess(req, entityRef, id, docType, transaction) {
  const has = (p) => req.permissions.has(p);
  const opts = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
  const deny = { read: false, write: false };
  if (entityRef === "prPacket") {
    const pr = await PrHeader.findByPk(id, opts);
    if (!pr) return deny;
    const central = PR_CENTRAL_PERMISSIONS.some(has) || has("payment.view") || has("audit.viewAll");
    const local =
      has("pr.view") &&
      (pr.requesterId === req.currentUser.id ||
        (await getAccessibleDepartmentIds(req, { transaction })).includes(Number(pr.departmentId)));
    const draft = ["draft", "returned"].includes(pr.status);
    const receipt = pr.directPurchase?.stage === "authorized";
    const write =
      local &&
      ((draft && docType === "requirements" && has("pr.create")) ||
        (receipt && docType === "directReceipt" && has("pr.endorse")));
    return { read: central || local, write };
  }
  const supply = await supplyOfficer(req, transaction),
    auditor = has("audit.viewAll") || has("payment.view");
  if (entityRef === "orderPacket") {
    if (transaction) await Contract.findByPk(id, opts);
    const packet = await orderPacket(id, transaction);
    if (!packet) return deny;
    const bac = has("contract.draft") || has("pr.review");
    return {
      read: bac || supply || auditor,
      write: bac && packet.status === "active" && packet.required.includes(docType),
    };
  }
  if (entityRef === "gsoPhoto") {
    const delivery = await Delivery.findByPk(id, opts);
    if (!delivery) return deny;
    const packet = await orderPacket(delivery.contractId, transaction);
    if (!packet) return deny;
    return {
      read: supply || auditor,
      write:
        supply &&
        ["reported", "underInspection"].includes(delivery.status) &&
        packet.items.some((item) => "item-" + item.id === docType),
    };
  }
  return deny;
}

export async function requirePacket(req, ref, id, type, transaction) {
  if (!(await packetAccess(req, ref, id, type, transaction)).write)
    throw workflowError("This attachment is not permitted at the current stage.", 403);
  if (ref === "gsoPhoto" && !["image/png", "image/jpeg"].includes(req.file.mimetype))
    throw workflowError("Attach a JPEG or PNG photo of this item.", 400);
}

export async function checkReceipt(req, delivery, goods, body, transaction) {
  const packet = await orderPacket(delivery.contractId, transaction);
  if (!packet) return null;
  if (!(await supplyOfficer(req, transaction)))
    throw workflowError("Only the configured Supply Office can accept a delivery under this PR.", 403);
  const files = await Document.findAll({
    where: { entityRef: "orderPacket", entityId: delivery.contractId },
    attributes: ["id", "docType"],
    transaction,
  });
  const missing = packet.required.filter((t) => !files.some((f) => f.docType === t));
  if (missing.length) throw workflowError("BAC handover incomplete: " + missing.join(", "), 409);
  const receipt = { prNumber: packet.prNumber, documents: files.map((f) => f.id) };
  if (!goods) return receipt;
  const evidence = await Document.findAll({
    where: { entityRef: "gsoPhoto", entityId: delivery.id },
    attributes: ["id", "docType", "checksum"],
    transaction,
  });
  const prior = await Delivery.findAll({
    where: { contractId: delivery.contractId, status: "accepted" },
    transaction,
  });
  const used = new Set(prior.flatMap((d) => d.stockReceipt?.handover?.lines?.map((l) => l.checksum) ?? []));
  const lines = [];
  for (const item of packet.items) {
    const qty = Number(body.receivedItems?.[item.id] ?? 0);
    const previous = prior
      .flatMap((d) => d.stockReceipt?.handover?.lines ?? [])
      .filter((l) => l.itemId === item.id)
      .reduce((a, l) => a + l.quantity, 0);
    const totalHundredths = Math.round(previous * 100) + Math.round(qty * 100);
    if (
      !/^\d+(\.\d{1,2})?$/.test(String(qty)) ||
      totalHundredths > Math.round(Number(item.quantity) * 100) ||
      (!delivery.isPartial && totalHundredths !== Math.round(Number(item.quantity) * 100))
    )
      throw workflowError(
        "Reconcile quantities with the PR and prior accepted batches for " + item.description,
        409,
      );
    if (!qty) continue;
    const photo = evidence
      .sort((a, b) => b.id - a.id)
      .find((f) => f.docType === "item-" + item.id && !used.has(f.checksum));
    if (!photo) throw workflowError("Upload a distinct GSO delivery photo for " + item.description, 409);
    used.add(photo.checksum);
    lines.push({ itemId: item.id, quantity: qty, photoId: photo.id, checksum: photo.checksum });
  }
  if (!lines.length) throw workflowError("Record the received quantity for at least one PR item.", 400);
  return { ...receipt, lines };
}
