import crypto from "node:crypto";
import { Op } from "sequelize";
import { sequelize } from "../models/db.js";
import { Contract, Delivery } from "../models/contractModel.js";
import { SupplyStageEmail } from "../models/supplyStageEmailModel.js";
import { frontendOrigin, mailConfig } from "../config/mail.js";
import { archivedHistoricalIds } from "./historicalAwards.js";
import { sendSupplyStageEmail } from "./mailer.js";
import { notifyUsers, NOTIFICATION_EVENTS } from "./notifier.js";
import {
  findSupplyDelivery, fulfillmentLabel, fulfillmentTypeOf, loadSupplyStages, supplyConfig,
  supplyContractInclude, supplyRecipients, supplyTrackingPath,
} from "./supplyWorkflow.js";

const HOUR_MS = 3_600_000;
const MAX_ATTEMPTS = 5;
const SENDABLE = ["queued", "retry"];
const BATCH_SIZE = 100;

export async function resolveSupplyStageEmails(deliveryId, { transaction, onlyStage, now = new Date() } = {}) {
  if (deliveryId == null) return;
  const where = {
    deliveryId: Array.isArray(deliveryId) ? { [Op.in]: deliveryId } : deliveryId,
    resolvedAt: null,
    ...(onlyStage ? { stageKey: onlyStage } : {}),
  };
  // Preserve the delivery history of already sent emails and close only their alert.
  await SupplyStageEmail.update({ state: "cancelled", resolvedAt: now }, {
    where: { ...where, state: { [Op.in]: SENDABLE } }, transaction,
  });
  await SupplyStageEmail.update({ resolvedAt: now }, { where, transaction });
}

const clean = (value) => String(value ?? "").replace(/[\r\n]+/g, " ").trim();
const dateTime = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });

function notice(delivery, stage) {
  const reference = clean(delivery.deliveryReference || delivery.contract.contractNo);
  const classification = fulfillmentLabel(fulfillmentTypeOf(delivery, delivery.contract.category));
  return {
    title: `Overdue: ${reference} — ${stage.label}`,
    text: [
      `Transaction: ${reference} (delivery record #${delivery.id}, contract ${clean(delivery.contract.contractNo)})`,
      `Classification: ${classification}`,
      `Current stage: ${stage.label}`,
      `Responsible office: ${stage.office}`,
      `Pending time: ${stage.hoursPending} hour(s)`,
      `Internal deadline: ${dateTime.format(stage.dueAt)} Philippine time (${stage.timeLimitHours} hours)`,
      `Next action: ${stage.nextAction}`,
    ].join("\n"),
  };
}

async function queueStageEmails(delivery, stage, recipients, { now, config }) {
  const pending = [];
  for (const recipient of recipients) {
    const latest = await SupplyStageEmail.findOne({
      where: { deliveryId: delivery.id, recipientId: recipient.id, stageKey: stage.stageKey },
      order: [["intervalNumber", "DESC"]],
    });
    if (latest && (
      !config.reminderHours || SENDABLE.includes(latest.state) || latest.state === "sending" ||
      now - latest.createdAt < config.reminderHours * HOUR_MS
    )) continue;
    const intervalNumber = latest ? latest.intervalNumber + 1 : 0;
    const id = crypto.createHash("sha256").update(`${delivery.id}:${stage.stageKey}:${recipient.id}:${intervalNumber}`).digest("hex");
    pending.push({ id, intervalNumber, recipientId: recipient.id });
  }

  const message = notice(delivery, stage);
  let queued = 0;
  for (const row of pending) {
    try {
      const created = await sequelize.transaction(async (transaction) => {
        const contract = await Contract.findByPk(delivery.contractId, { transaction, lock: transaction.LOCK.UPDATE });
        const source = await Delivery.findByPk(delivery.id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!contract || !source) return false;
        const [current] = await loadSupplyStages([{ ...source.get({ plain: true }), contract }], { now, config, transaction });
        if (!current.stage.overdue || current.stage.stageKey !== stage.stageKey) return false;
        // The outbox key serializes repeated scans and workers. Put the initial
        // in-app notification in the same transaction as its outbox entry.
        await SupplyStageEmail.create({
          ...row, deliveryId: delivery.id, stageKey: stage.stageKey, nextAttemptAt: now, createdAt: now,
        }, { transaction });
        if (row.intervalNumber === 0) await notifyUsers([row.recipientId], {
          type: NOTIFICATION_EVENTS.DELIVERY_OVERDUE,
          title: message.title,
          body: `${stage.office} has the next action. ${stage.nextAction}`,
          link: supplyTrackingPath(delivery.id),
          refEntity: "delivery",
          refId: delivery.id,
          severity: "warning",
        }, { transaction });
        return true;
      });
      queued += Number(created);
    } catch (error) {
      if (error.name !== "SequelizeUniqueConstraintError") throw error;
    }
  }
  return queued;
}

async function processQueuedEmails({ now, config, sendMail, origin, limit }) {
  if (!config.emailEnabled || (!mailConfig.enabled && sendMail === sendSupplyStageEmail)) return 0;
  const base = new URL(origin);
  const local = process.env.NODE_ENV !== "production" && ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(local && base.protocol === "http:")) {
    throw new Error("Supply Office alert links require an HTTPS FRONTEND_ORIGIN.");
  }
  const jobs = await SupplyStageEmail.findAll({
    where: { state: { [Op.in]: SENDABLE }, resolvedAt: null, nextAttemptAt: { [Op.lte]: now } },
    order: [["nextAttemptAt", "ASC"], ["id", "ASC"]], limit,
  });
  let sent = 0;
  for (const job of jobs) {
    const delivery = await findSupplyDelivery(job.deliveryId);
    const current = delivery ? (await loadSupplyStages([delivery], { now, config }))[0] : null;
    const recipient = current?.stage.overdue && current.stage.stageKey === job.stageKey
      ? (await supplyRecipients(current.stage.key, delivery, config)).find((user) => user.id === job.recipientId)
      : null;
    if (!recipient?.email) {
      await SupplyStageEmail.update({ state: "cancelled", resolvedAt: now }, {
        where: { id: job.id, state: { [Op.in]: SENDABLE }, resolvedAt: null },
      });
      continue;
    }
    const attempts = job.attempts + 1;
    const [claimed] = await SupplyStageEmail.update({ state: "sending", claimedAt: now, attempts }, {
      where: { id: job.id, state: { [Op.in]: SENDABLE }, resolvedAt: null, nextAttemptAt: { [Op.lte]: now } },
    });
    if (!claimed) continue;

    const { title, text } = notice(delivery, current.stage);
    const link = new URL(supplyTrackingPath(delivery.id), base);
    let result;
    try {
      result = await sendMail({
        to: recipient.email, subject: title, text: `${text}\n\nOpen the record after signing in: ${link.href}`,
        messageId: `<supply-${job.id}@${base.hostname.replace(/[^a-z0-9.-]/gi, "")}>`,
      });
    } catch {
      result = { uncertain: true, code: "unconfirmed_transport_result" };
    }
    const state = result?.accepted ? "sent" : result?.uncertain ? "uncertain"
      : result?.retryable && attempts < MAX_ATTEMPTS ? "retry" : "failed";
    await SupplyStageEmail.update({
      state, sentAt: state === "sent" ? now : null,
      failureCode: state === "sent" ? null : result?.code ?? "unconfirmed_transport_result",
      nextAttemptAt: state === "retry" ? new Date(now.getTime() + 300_000 * 2 ** (attempts - 1)) : job.nextAttemptAt,
    }, { where: { id: job.id, state: "sending", attempts } });
    if (state === "sent") sent += 1;
  }
  return sent;
}

export async function sweepSupplyOverdue({
  now = new Date(), config = supplyConfig(), sendMail = sendSupplyStageEmail,
  origin = frontendOrigin, limit = 50,
} = {}) {
  // A worker might die after the SMTP server accepted mail. Never blindly
  // replay that interval. Explicit temporary rejection is retried normally.
  await SupplyStageEmail.update({ state: "uncertain", failureCode: "send_unconfirmed" }, {
    where: { state: "sending", claimedAt: { [Op.lt]: new Date(now.getTime() - HOUR_MS) } },
  });
  const archived = await archivedHistoricalIds("contractId");
  const openAlerts = await SupplyStageEmail.findAll({
    attributes: ["deliveryId", "stageKey"], where: { resolvedAt: null }, group: ["deliveryId", "stageKey"], raw: true,
  });
  const overdueStages = new Map();
  const recipientsByStage = new Map();
  let queued = 0;
  let cursor = 0;
  while (true) {
    const deliveries = await Delivery.findAll({
      where: { id: { [Op.gt]: cursor }, contractId: { [Op.notIn]: archived }, status: { [Op.ne]: "rejected" } },
      include: [supplyContractInclude({ status: "active" })],
      order: [["id", "ASC"]], limit: BATCH_SIZE,
    });
    if (!deliveries.length) break;
    const batch = await loadSupplyStages(deliveries, { now, config });
    for (const { delivery, stage } of batch) {
      if (!stage.overdue || fulfillmentTypeOf(delivery, delivery.contract.category) === "works") continue;
      overdueStages.set(delivery.id, stage.stageKey);
      const supplierStage = ["invoice", "correction"].includes(stage.key);
      const cacheKey = supplierStage ? `supplier:${delivery.contract.vendorId}` : stage.key;
      if (!recipientsByStage.has(cacheKey)) {
        recipientsByStage.set(cacheKey, await supplyRecipients(stage.key, delivery, config));
      }
      queued += await queueStageEmails(delivery, stage, recipientsByStage.get(cacheKey), { now, config });
    }
    cursor = deliveries.at(-1).id;
    if (deliveries.length < BATCH_SIZE) break;
  }
  // Reconcile only the specific stages that were open when the scan started.
  // A concurrent workflow change or worker may already have queued a new stage.
  for (const { deliveryId, stageKey } of openAlerts) {
    if (overdueStages.get(deliveryId) !== stageKey) await resolveSupplyStageEmails(deliveryId, { onlyStage: stageKey, now });
  }
  return { queued, sent: await processQueuedEmails({ now, config, sendMail, origin, limit }) };
}

export function startSupplyOverdueSweep() {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try { await sweepSupplyOverdue(); }
    catch (error) { console.error("[supply] overdue sweep failed:", error.name); }
    finally { running = false; }
  };
  const initial = setTimeout(run, 10_000);
  const timer = setInterval(run, 5 * 60_000);
  initial.unref?.();
  timer.unref?.();
  return () => { clearTimeout(initial); clearInterval(timer); };
}
