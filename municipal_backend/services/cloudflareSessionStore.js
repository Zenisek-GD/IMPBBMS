import session from "express-session";
import { env } from "cloudflare:workers";
import { sessionDurationFor, sessionDurationMs } from "./authPolicy.js";

const FALLBACK_TTL_MS = 8 * 60 * 60 * 1000;
const REVOKED_TTL_MS = 24 * 60 * 60 * 1000;

const expiresAt = (sessionData) => {
  const deadline = sessionData.loginSessionExpiresAt ?? sessionData.pendingMfaExpiresAt;
  if (Number.isFinite(deadline)) return deadline;
  const expires = sessionData?.cookie?.expires;
  const value = expires ? new Date(expires).getTime() : NaN;
  return Number.isFinite(value) ? value : Date.now() + FALLBACK_TTL_MS;
};

// express-session expects Node-style callbacks. D1 is promise based, so this
// tiny adapter gives the existing authentication code durable sessions without
// changing every req.session call in the application.
class CloudflareD1SessionStore extends session.Store {
  #db;

  constructor(db = env.SESSIONS) {
    super();
    if (!db) throw new Error("The SESSIONS D1 binding is missing.");
    this.#db = db;
  }

  get(sid, callback) {
    this.#db
      .prepare("SELECT data FROM sessions WHERE sid = ? AND expires_at > ? AND json_extract(data, '$.revoked') IS NULL")
      .bind(sid, Date.now())
      .first()
      .then((row) => callback(null, row ? JSON.parse(row.data) : null))
      .catch(callback);
  }

  set(sid, sessionData, callback = () => {}) {
    const now = Date.now();
    const deadline = expiresAt(sessionData);
    if (deadline <= now || sessionData.sessionExpired) return callback(null);
    this.#db
      .prepare(
        `INSERT INTO sessions (sid, data, expires_at) VALUES (?, ?, ?)
         ON CONFLICT(sid) DO UPDATE SET data = CASE
           WHEN json_extract(sessions.data, '$.userId') IS NOT NULL
           THEN json_set(excluded.data, '$.loginSessionExpiresAt', json_extract(sessions.data, '$.loginSessionExpiresAt'))
           ELSE excluded.data END
         WHERE sessions.expires_at > ? AND json_extract(sessions.data, '$.revoked') IS NULL`
      )
      .bind(sid, JSON.stringify(sessionData), deadline, now)
      .run()
      .then(() => callback(null))
      .catch(callback);
  }

  destroy(sid, callback = () => {}) {
    this.#db
      .prepare(
        `INSERT INTO sessions (sid, data, expires_at) VALUES (?, '{"revoked":true}', ?)
         ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires_at = excluded.expires_at`
      )
      .bind(sid, Date.now() + REVOKED_TTL_MS)
      .run()
      .then(() => callback(null))
      .catch(callback);
  }

  touch(_sid, _data, callback = () => {}) { callback(null); }

  async renewActivity(sid, sessionData) {
    const now = Date.now();
    const deadline = now + sessionDurationMs(sessionDurationFor(sessionData));
    const row = await this.#db.prepare(
      `UPDATE sessions
       SET data = json_set(data, '$.loginSessionExpiresAt', MAX(json_extract(data, '$.loginSessionExpiresAt'), ?)),
           expires_at = MAX(json_extract(data, '$.loginSessionExpiresAt'), ?)
       WHERE sid = ? AND expires_at > ? AND json_extract(data, '$.loginSessionExpiresAt') > ?
         AND json_extract(data, '$.userId') IS NOT NULL
       RETURNING expires_at`
    ).bind(deadline, deadline, sid, now, now).first();
    return row?.expires_at ?? null;
  }
}

export const createCloudflareSessionStore = () => new CloudflareD1SessionStore();
