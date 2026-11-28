import express from "express";
import {
  listAuditLog,
  verifyAuditChain,
  getAuditFacets,
  getEntityTimeline,
  exportAuditLog,
} from "../controllers/auditController.js";
import { getDssOverview, postDssAiBrief, postDssAiAsk, getDssAiHistory } from "../controllers/dssController.js";
import { getMyWork } from "../controllers/myWorkController.js";
import { requirePermission, requireAnyPermission } from "../middleware/permissionMiddleware.js";
import { requireAuth } from "../middleware/authMiddleware.js";
import { rateLimit } from "../middleware/rateLimitMiddleware.js";

const router = express.Router();
const aiAdvisoryRateLimit = rateLimit({
  bucket: "dss-ai",
  max: Math.max(5, Number(process.env.AI_ADVISORY_RATE_LIMIT_MAX || 20)),
  key: (req) => String(req.currentUser?.id ?? req.ip),
});

// An authenticated officer's server-authorised next actions.  It is separate
// from audit/DSS permissions because every active role needs an inbox, while
// the controller itself filters each workflow by the permission set fresh from
// the database.
router.get("/my-work", requireAuth, getMyWork);

// ── Audit log ───────────────────────────────────────────────────────────────
router.get("/audit", requireAnyPermission("audit.viewAll", "audit.viewLogs"), listAuditLog);
router.get("/audit/facets", requireAnyPermission("audit.viewAll", "audit.viewLogs"), getAuditFacets);
router.get("/audit/verify", requireAnyPermission("audit.viewAll", "audit.viewLogs"), verifyAuditChain);
router.get("/audit/timeline/:entityRef/:entityId", requirePermission("audit.viewAll"), getEntityTimeline);
router.get("/audit/export", requirePermission("audit.export"), exportAuditLog);

// ── Decision Support (Section 7.8) ──────────────────────────────────────────
// Read access for HOPE, Budget Officer and Internal Auditor.
router.get("/dss", requireAnyPermission("audit.viewAll", "budget.view"), getDssOverview);
router.get("/dss/ai/history", requireAnyPermission("audit.viewAll", "budget.view"), getDssAiHistory);
router.post("/dss/ai/brief", requireAnyPermission("audit.viewAll", "budget.view"), aiAdvisoryRateLimit, postDssAiBrief);
router.post("/dss/ai/ask", requireAnyPermission("audit.viewAll", "budget.view"), aiAdvisoryRateLimit, postDssAiAsk);

// ── Transparency Portal ─────────────────────────────────────────────────────
// Moved to routes/publicRoutes.js (/api/public/transparency/*). Published
// procurement records are open to the public and require no account, so they
// must not sit behind this router — staff read the same endpoints.

export default router;
