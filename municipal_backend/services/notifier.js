import { Op } from "sequelize";
import { Notification } from "../models/notificationModel.js";
import { User } from "../models/userModel.js";
import { Role } from "../models/roleModel.js";
import { Permission } from "../models/permissionModel.js";

// Design doc Section 7.4 lists the events that must notify: APP/RFQ
// publication, bid results, award issuance, and payment status changes.
export const NOTIFICATION_EVENTS = {
  RFQ_PUBLISHED: "rfq.published",
  RFQ_WITHDRAWN: "rfq.withdrawn",
  BID_RECEIVED: "bid.received",
  BID_RESULT: "bid.result",
  AWARD_ISSUED: "award.issued",
  AWARD_RECOMMENDED: "award.recommended",
  VENDOR_VERIFIED: "vendor.verified",
  VENDOR_RETURNED: "vendor.returned",
  BIDDER_REQUIREMENTS_SUBMITTED: "bidder.requirements.submitted",
  // The handoff between the two offices in bidder onboarding: the BAC has
  // approved the accreditation, and it now needs Admin/IT to issue the account.
  // Without this the approved registration would sit in a queue nobody is
  // prompted to look at.
  BIDDER_AWAITING_ACCOUNT: "bidder.awaiting.account",
  BIDDER_ACCOUNT_ACTIVATED: "bidder.account.activated",
  ANNOUNCEMENT_PUBLISHED: "announcement.published",
  APP_APPROVED: "app.approved",
  PR_RETURNED: "pr.returned",
  PR_APPROVED: "pr.approved",
  PAYMENT_STATUS: "payment.status",
  DELIVERY_ACCEPTED: "delivery.accepted",
  DELIVERY_REPORTED: "delivery.reported",
  DELIVERY_OVERDUE: "delivery.overdue",
  CONTRACT_READY: "contract.ready",

  // The planning and budget calendar. These are the handoffs between offices
  // that previously happened by walking a folder down the corridor — an office
  // has no way to know the budget has reached its stage unless it is told.
  // An approved Notice of Award sits waiting for someone to publish it, and the
  // office that publishes is not the office that approved — so it has to be told.
  DOCUMENT_STATUS: "document.status",

  // Reaches administrators AND the internal auditor. The case this guards
  // against includes an administrator acting improperly, and an alert that only
  // reaches the suspect is worthless.
  SECURITY_ALERT: "security.alert",

  AIP_STATUS: "aip.status",
  CDP_UPDATED: "planning.cdp.updated",
  CDP_APPROVED: "planning.cdp.approved",
  BUDGET_CALL: "budget.call",
  BUDGET_STATUS: "budget.status",
  BUDGET_ENACTED: "budget.enacted",

  MARKET_SCOPING_SUBMITTED: "marketScoping.submitted",
  MARKET_SCOPING_RETURNED: "marketScoping.returned",
  MARKET_SCOPING_VERIFIED: "marketScoping.verified",
  MARKET_SCOPING_COMPLETED: "marketScoping.completed",
};

const inboxListeners = new Map();

export const subscribeToInbox = (recipientId, listener) => {
  let listeners = inboxListeners.get(recipientId);
  if (!listeners) inboxListeners.set(recipientId, listeners = new Set());
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) inboxListeners.delete(recipientId);
  };
};

export const signalInboxChange = (recipientId) => {
  for (const listener of inboxListeners.get(recipientId) ?? []) listener();
};

// Notifications are best-effort: a delivery failure must never roll back or
// break the business action that triggered it.
const safely = async (label, fn) => {
  try {
    return await fn();
  } catch (err) {
    console.error(`[notifier] ${label} failed:`, err.message);
    return null;
  }
};

export const notifyUsers = (userIds, payload, { transaction } = {}) => {
  const create = async () => {
    const unique = [...new Set(userIds.filter(Boolean))];
    if (unique.length === 0) return [];

    const created = await Notification.bulkCreate(
      unique.map((recipientId) => ({
        recipientId,
        type: payload.type,
        title: payload.title,
        body: payload.body ?? null,
        link: payload.link ?? null,
        refEntity: payload.refEntity ?? null,
        refId: payload.refId ?? null,
        severity: payload.severity ?? "info",
      })),
      { transaction }
    );
    const signal = () => unique.forEach(signalInboxChange);
    if (transaction) transaction.afterCommit(signal);
    else signal();
    return created;
  };
  return transaction ? create() : safely("notifyUsers", create);
};

// Fan out to everyone holding a permission — used when the recipient is a
// function ("whoever can certify funds"), not a specific person.
export const notifyByPermission = (permissionKey, payload) =>
  safely("notifyByPermission", async () => {
    const users = await User.findAll({
      where: { status: "active" },
      include: [
        {
          model: Role,
          required: true,
          include: [{ model: Permission, where: { key: permissionKey }, required: true }],
        },
      ],
    });
    return notifyUsers(users.map((user) => user.id), payload);
  });

export const notifyByRole = (roleKey, payload) =>
  safely("notifyByRole", async () => {
    const users = await User.findAll({
      where: { status: "active" },
      include: [{ model: Role, where: { key: roleKey }, required: true }],
    });
    return notifyUsers(users.map((user) => user.id), payload);
  });

export const unreadCountFor = (userId) =>
  Notification.count({ where: { recipientId: userId, readAt: { [Op.is]: null } } });
