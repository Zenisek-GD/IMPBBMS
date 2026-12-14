import { listPrices, createPrices, reviewPrice } from "../controllers/priceIndexController.js";
import express from "express";
import {
  getMarketScopingSummary,
  listMarketScopings,
  getMarketScoping,
  createMarketScoping,
  updateMarketScoping,
  listMarketScopingMethods,
  syncMarketScopingMethods,
  createMarketScopingMethod,
  updateMarketScopingMethod,
  deleteMarketScopingMethod,
  listMarketScopingSuppliers,
  createMarketScopingSupplier,
  updateMarketScopingSupplier,
  deleteMarketScopingSupplier,
  updateMarketAvailability,
  previewPriceCalculation,
  listMarketScopingObservations,
  getMarketScopingPriceAnalysis,
  createMarketScopingObservation,
  updateMarketScopingObservation,
  excludeMarketScopingObservation,
  deleteMarketScopingObservation,
  listMarketScopingEvidence,
  attachMarketScopingEvidence,
  updateMarketScopingEvidence,
  deleteMarketScopingEvidence,
  getMarketScopingAssessment,
  upsertMarketScopingAssessment,
  listMarketScopingRisks,
  createMarketScopingRisk,
  updateMarketScopingRisk,
  deleteMarketScopingRisk,
  submitMarketScoping,
  returnMarketScoping,
  verifyMarketScoping,
  completeMarketScoping,
  archiveMarketScoping,
  reviseMarketScoping,
  listMarketScopingReviews,
  listMarketScopingRevisions,
  getMarketScopingAuditTrail,
  getMarketScopingPolicyConfig,
  linkMarketScopingAppEntry,
  getMarketScopingPrintableForm,
  evaluateMarketScopingSystemRisks,
} from "../controllers/marketScopingController.js";
import { requirePermission, requireAnyPermission } from "../middleware/permissionMiddleware.js";

const router = express.Router();

// Static routes before parameterized /:id
router.get("/prices", requirePermission("marketScoping.view"), listPrices);
router.post("/prices", requirePermission("priceIndex.manage"), createPrices);
router.post("/prices/:priceId/review", requirePermission("priceIndex.verify"), reviewPrice);
router.get("/summary", requirePermission("marketScoping.view"), getMarketScopingSummary);
router.get("/policy", requirePermission("marketScoping.view"), getMarketScopingPolicyConfig);
router.post("/calculate-preview", requirePermission("marketScoping.view"), previewPriceCalculation);

// MS-03: Study Management
router.get("/", requirePermission("marketScoping.view"), listMarketScopings);
router.post("/", requirePermission("marketScoping.create"), createMarketScoping);
router.get("/:id", requirePermission("marketScoping.view"), getMarketScoping);
router.patch("/:id", requirePermission("marketScoping.edit"), updateMarketScoping);

// MS-04: Research Methodologies
router.get("/:id/methods", requirePermission("marketScoping.view"), listMarketScopingMethods);
router.put("/:id/methods", requirePermission("marketScoping.edit"), syncMarketScopingMethods);
router.post("/:id/methods", requirePermission("marketScoping.edit"), createMarketScopingMethod);
router.patch("/:id/methods/:methodId", requirePermission("marketScoping.edit"), updateMarketScopingMethod);
router.delete("/:id/methods/:methodId", requirePermission("marketScoping.edit"), deleteMarketScopingMethod);

// MS-05: Supplier & Market Availability
router.get("/:id/suppliers", requirePermission("marketScoping.view"), listMarketScopingSuppliers);
router.post("/:id/suppliers", requirePermission("marketScoping.edit"), createMarketScopingSupplier);
router.patch("/:id/suppliers/:supplierId", requirePermission("marketScoping.edit"), updateMarketScopingSupplier);
router.delete("/:id/suppliers/:supplierId", requirePermission("marketScoping.edit"), deleteMarketScopingSupplier);
router.put("/:id/market-availability", requirePermission("marketScoping.edit"), updateMarketAvailability);

// MS-06: Price Normalization & Observations
router.get("/:id/observations", requirePermission("marketScoping.view"), listMarketScopingObservations);
router.get("/:id/price-analysis", requirePermission("marketScoping.view"), getMarketScopingPriceAnalysis);
router.post("/:id/observations", requirePermission("marketScoping.edit"), createMarketScopingObservation);
router.patch("/:id/observations/:observationId", requirePermission("marketScoping.edit"), updateMarketScopingObservation);
router.post("/:id/observations/:observationId/exclude", requirePermission("marketScoping.edit"), excludeMarketScopingObservation);
router.delete("/:id/observations/:observationId", requirePermission("marketScoping.edit"), deleteMarketScopingObservation);

// MS-07: Evidence Metadata & Preservation
router.get("/:id/evidence", requirePermission("marketScoping.view"), listMarketScopingEvidence);
router.post("/:id/evidence", requirePermission("marketScoping.edit"), attachMarketScopingEvidence);
router.patch("/:id/evidence/:evidenceId", requirePermission("marketScoping.edit"), updateMarketScopingEvidence);
router.delete("/:id/evidence/:evidenceId", requirePermission("marketScoping.edit"), deleteMarketScopingEvidence);

// MS-08: Technical Feasibility, GPPB Sec. 10.4 Matrix & Risks
router.get("/:id/assessment", requirePermission("marketScoping.view"), getMarketScopingAssessment);
router.put("/:id/assessment", requirePermission("marketScoping.edit"), upsertMarketScopingAssessment);
router.get("/:id/risks", requirePermission("marketScoping.view"), listMarketScopingRisks);
router.post("/:id/risks", requirePermission("marketScoping.edit"), createMarketScopingRisk);
router.patch("/:id/risks/:riskId", requirePermission("marketScoping.edit"), updateMarketScopingRisk);
router.delete("/:id/risks/:riskId", requirePermission("marketScoping.edit"), deleteMarketScopingRisk);

// MS-09: Submission, BAC Verification, Return, Complete, Archive & Revision Cloning
router.post("/:id/submit", requirePermission("marketScoping.submit"), submitMarketScoping);
router.post("/:id/return", requirePermission("marketScoping.return"), returnMarketScoping);
router.post("/:id/verify", requirePermission("marketScoping.verify"), verifyMarketScoping);
router.post("/:id/complete", requirePermission("marketScoping.complete"), completeMarketScoping);
router.post("/:id/archive", requirePermission("marketScoping.archive"), archiveMarketScoping);
router.post("/:id/revise", requirePermission("marketScoping.edit"), reviseMarketScoping);
router.get("/:id/reviews", requirePermission("marketScoping.view"), listMarketScopingReviews);
router.get("/:id/revisions", requirePermission("marketScoping.view"), listMarketScopingRevisions);
router.get("/:id/audit", requirePermission("marketScoping.viewAudit"), getMarketScopingAuditTrail);

// MS-10, MS-11 & MS-12: PPMP/APP Linkage, Official GPPB Printable Form & Deterministic Risk Sync
router.post(
  "/:id/link-app-entry",
  requireAnyPermission("marketScoping.edit", "app.create"),
  linkMarketScopingAppEntry
);
router.get(
  "/:id/printable-form",
  requirePermission("marketScoping.view"),
  getMarketScopingPrintableForm
);
router.post(
  "/:id/evaluate-risks",
  requireAnyPermission("marketScoping.edit", "marketScoping.verify"),
  evaluateMarketScopingSystemRisks
);

export default router;
