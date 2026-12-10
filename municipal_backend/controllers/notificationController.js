import { Op } from "sequelize";
import { Notification } from "../models/notificationModel.js";
import { signalInboxChange, subscribeToInbox, unreadCountFor } from "../services/notifier.js";
import { parseListParams, searchCondition, pageEnvelope } from "../services/listQuery.js";

const serialize = (notification) => ({
  id: notification.id,
  type: notification.type,
  title: notification.title,
  body: notification.body,
  link: notification.link,
  refEntity: notification.refEntity,
  refId: notification.refId,
  severity: notification.severity,
  readAt: notification.readAt,
  createdAt: notification.createdAt,
});

// A user only ever sees their own inbox — there is no cross-user read.
export const listMyNotifications = async (req, res) => {
  const { unreadOnly, limit, search, sort, page, pageSize } = req.query;

  const where = { recipientId: req.currentUser.id };
  if (unreadOnly === "true") where.readAt = { [Op.is]: null };

  const searchWhere = searchCondition(search, ["title", "body", "type"]);
  const scoped = searchWhere ? { [Op.and]: [where, searchWhere] } : where;
  const unreadCount = await unreadCountFor(req.currentUser.id);

  // Paginated shape is opt-in (see listAuditLog): ?page= returns
  // { unreadCount, rows, total, page, pageSize, totalPages }.
  // Older callers (notification bell, dashboards) keep the plain shape.
  if (page !== undefined || pageSize !== undefined || sort !== undefined || search !== undefined) {
    const params = parseListParams(req.query, {
      sorts: { createdAt: "createdAt", severity: "severity" },
      defaultSort: { field: "createdAt", direction: "desc" },
    });
    const { count, rows } = await Notification.findAndCountAll({
      where: scoped,
      order: params.order,
      limit: params.limit,
      offset: params.offset,
    });
    return res.json({
      unreadCount,
      ...pageEnvelope({ rows: rows.map(serialize), total: count, page: params.page, pageSize: params.pageSize }),
    });
  }

  const notifications = await Notification.findAll({
    where: scoped,
    order: [["createdAt", "DESC"], ["id", "DESC"]],
    limit: Math.min(Number(limit) || 30, 100),
  });

  res.json({
    unreadCount,
    notifications: notifications.map(serialize),
  });
};

export const streamMyNotifications = (req, res) => {
  // The process-local signal is available on the standalone Node server.
  // Worker isolates use the same persisted inbox through the regular API.
  if (process.env.CLOUDFLARE_WORKER === "true") return res.status(204).end();

  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  res.write("retry: 1000\n\n");

  const send = (message) => {
    if (res.destroyed || res.writableEnded) return;
    if (res.writableNeedDrain) return res.destroy();
    res.write(message);
  };
  // Send only an invalidation. The client reads the inbox through a fresh
  // authenticated request, even if a session ends while the stream is open.
  const unsubscribe = subscribeToInbox(req.currentUser.id, () => send("event: inbox-changed\ndata: {}\n\n"));
  const heartbeat = setInterval(() => send(": heartbeat\n\n"), 15_000);
  const reconnect = setTimeout(() => res.end(), 60_000);
  res.once("close", () => {
    unsubscribe();
    clearInterval(heartbeat);
    clearTimeout(reconnect);
  });
};

export const markRead = async (req, res) => {
  const notification = await Notification.findOne({
    where: { id: req.params.id, recipientId: req.currentUser.id },
  });
  if (!notification) return res.status(404).json({ message: "Notification not found." });

  if (!notification.readAt) {
    notification.readAt = new Date();
    await notification.save();
    signalInboxChange(req.currentUser.id);
  }

  res.json(serialize(notification));
};

export const markAllRead = async (req, res) => {
  const [changed] = await Notification.update(
    { readAt: new Date() },
    { where: { recipientId: req.currentUser.id, readAt: { [Op.is]: null } } }
  );
  if (changed) signalInboxChange(req.currentUser.id);
  res.json({ unreadCount: 0 });
};
