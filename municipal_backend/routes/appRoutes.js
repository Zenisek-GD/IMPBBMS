import express from "express";
import {
  listAppEntries,
  getAppSummary,
  getProposalLineOptions,
  createAppEntry,
  updateAppEntry,
  carryForwardAppEntry,
  getAppEvidence,
  updateAppEvidence,
  transitionAppEntry,
  getModeSuggestion,
  recordGppbSubmission,
  contingencyStatus,
} from "../controllers/appEntryController.js";
import { traceAppEntry } from "../controllers/traceabilityController.js";
import { requirePermission, requireAnyPermission } from "../middleware/permissionMiddleware.js";

const router = express.Router();

// Observers hold app.viewPublished only; the controller narrows the query for
// them so they never see drafts or pre-approval entries.
router.get("/", requireAnyPermission("app.view", "app.viewPublished"), listAppEntries);
router.get("/summary", requireAnyPermission("app.view", "app.viewPublished"), getAppSummary);
router.get("/proposal-line-options", requireAnyPermission("app.view", "app.create"), getProposalLineOptions);

router.get("/mode-suggestion", requireAnyPermission("app.view", "app.create"), getModeSuggestion);

router.post("/", requirePermission("app.create"), createAppEntry);
router.get("/:id/traceability", requireAnyPermission("app.view", "app.viewPublished"), traceAppEntry);
router.post("/:id/carry-forward", requirePermission("app.create"), carryForwardAppEntry);
router.patch("/:id", requirePermission("app.create"), updateAppEntry);
router.get("/:id/evidence", requirePermission("app.view"), getAppEvidence);
router.patch("/:id/evidence/:stage", requirePermission("app.create"), updateAppEvidence);

// The specific permission depends on the action and the entry's current state,
// so it is checked inside the controller against the state machine.
router.post(
  "/:id/transition",
  requireAnyPermission(
    "app.submit",
    "app.consolidate",
    "app.certify",
    "app.approve",
    // Revision and cancellation of an approved line. Missing from this list the
    // holder would have the permission and still be refused before the
    // controller ran — keep it in step with APP_TRANSITIONS.
    "app.revise"
  ),
  transitionAppEntry
);

// IRR Sec. 7.7 — the 4% MOOE lump sum for foreseeable emergencies, and the
// submission of the approved APP to the GPPB by the end of January.
router.get("/contingency", requireAnyPermission("app.view", "app.consolidate"), contingencyStatus);
router.post("/gppb-submission", requirePermission("app.consolidate"), recordGppbSubmission);

export default router;
