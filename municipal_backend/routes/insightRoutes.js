import express from "express";
import {
  listAuditLog,
  verifyAuditChain,
  getAuditFacets,
  getEntityTimeline,
  exportAuditLog,
} from "../controllers/auditController.js";
import {
  getDssOverview,
  postDssAiBrief,
  postDssAiAsk,
  getDssAiHistory,
  getDssMethodology,
  listDssAiThreads,
  createDssAiThread,
  getDssAiThread,
  deleteDssAiThread,
  postDssAiThreadMessage,
  postDssAiThreadStream,
  postDssAiCopilot,
  postDssAiCopilotStream,
  postDssSimulateBudgetShift,
  postDssAiMessageFeedback,
  getDssAiQualityMetrics,
} from "../controllers/dssController.js";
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
router.get("/dss/methodology", requirePermission("dss.viewMethodology"), getDssMethodology);
router.get(
  "/dss/ai/quality-metrics",
  requireAnyPermission("audit.viewAll", "dss.viewMethodology"),
  getDssAiQualityMetrics
);
router.post(
  "/dss/ai/messages/:id/feedback",
  requireAnyPermission("audit.viewAll", "budget.view", "dss.aiCopilot"),
  postDssAiMessageFeedback
);
router.post(
  "/dss/simulate-budget-shift",
  requireAnyPermission("budget.allocateDivisions", "budget.manageAppropriations", "audit.viewAll"),
  postDssSimulateBudgetShift
);
router.get("/dss/ai/history", requireAnyPermission("audit.viewAll", "budget.view"), getDssAiHistory);
router.post("/dss/ai/brief", requireAnyPermission("audit.viewAll", "budget.view"), aiAdvisoryRateLimit, postDssAiBrief);
router.post("/dss/ai/ask", requireAnyPermission("audit.viewAll", "budget.view"), aiAdvisoryRateLimit, postDssAiAsk);

// Persistent multi-turn advisory threads & SSE streaming (/dss)
router.get("/dss/ai/threads", requireAnyPermission("audit.viewAll", "budget.view"), listDssAiThreads);
router.post("/dss/ai/threads", requireAnyPermission("audit.viewAll", "budget.view"), createDssAiThread);
router.get("/dss/ai/threads/:id", requireAnyPermission("audit.viewAll", "budget.view"), getDssAiThread);
router.delete("/dss/ai/threads/:id", requireAnyPermission("audit.viewAll", "budget.view"), deleteDssAiThread);
router.post("/dss/ai/threads/:id/messages", requireAnyPermission("audit.viewAll", "budget.view"), aiAdvisoryRateLimit, postDssAiThreadMessage);
router.post("/dss/ai/threads/:id/stream", requireAnyPermission("audit.viewAll", "budget.view"), aiAdvisoryRateLimit, postDssAiThreadStream);

// Scoped inline contextual workflow co-pilot (strict RBAC per record inside controller)
router.post("/dss/ai/copilot", requirePermission("dss.aiCopilot"), aiAdvisoryRateLimit, postDssAiCopilot);
router.post("/dss/ai/copilot/stream", requirePermission("dss.aiCopilot"), aiAdvisoryRateLimit, postDssAiCopilotStream);

// ── Transparency Portal ─────────────────────────────────────────────────────
// Moved to routes/publicRoutes.js (/api/public/transparency/*). Published
// procurement records are open to the public and require no account, so they
// must not sit behind this router — staff read the same endpoints.

export default router;
