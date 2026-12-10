# Function 3 — Proposals-to-Procurement & PPMP / APP Separation (`PROPOSALS_TO_PROCUREMENT_MODULE.md`)

**Status:** `Completed & Verified (P3-01..P3-05)`  
**Priority Source:** Panelist 2 (Evaluation Comment, PDF p. 15): *"Proposals to Procurement"*, *"PPMP"*, *"APP"*, *"Revisit/Reconduct the flow/process of budget, procurement & bidding"*  
**Statutory Baseline:** RA 12009 Sec. 7 & IRR Sec. 7.7 (Indicative PPMP, Indicative APP, Updated Indicative APP / EPA, Final APP) + RA 7160 (LGC Budget Authorization & Appropriation Ordinance)

---

## 1. Module Purpose & Gaps Addressed

IMPBBMS already implements the upstream local planning/budget entities (`DevelopmentPlan`, `DevelopmentGoal`, `InvestmentProgram`, `AipEntry`, `ExecutiveBudget`, `BudgetProposal`, `BudgetProposalLine`, `Appropriation`, `DivisionAllocation`) and the downstream procurement entities (`AppEntry`, `MarketScoping`, `PrHeader`, `Obligation`, `Rfq`, `Bid`, `Award`, `Contract`, `Delivery`, `Invoice`, `Payment`).

However, inspection identified three structural gaps between Budget Proposals and Procurement Execution:

1. **Missing Indicative PPMP -> Budget Proposal Line FK (`AppEntry.budgetProposalLineId`):**
   - `appEntryController.js` explicitly instructs indicative PPMP authors to *"Cite the budget proposal line it supports instead"*, yet `AppEntry` has no `budgetProposalLineId` column, `validatePlanLinks()` skips ceiling validation for `planCycle === "indicative"`, and `EntryFormModal` in `AppEntries.jsx` offers no Budget Proposal Line selector.
   - Because `Appropriation.budgetProposalLineId` already exists (recorded when `budgetPreparationController.releaseAppropriations()` releases enacted appropriations), linking `AppEntry.budgetProposalLineId` closes the bridge from **Budget Proposal -> Appropriation -> Indicative PPMP -> Final APP**.
2. **Unseparated Office PPMPs vs. Consolidated APP Workspace:**
   - The backend defines `PLAN_CYCLES = ["indicative", "final"]` and `PLAN_STAGES = ["ppmp", "indicativeApp", "updatedIndicativeApp", "finalApp"]`, yet `AppEntries.jsx` renders a single unseparated *"Annual Procurement Plan"* list, offers no dedicated Office PPMP vs. Consolidated APP views, lacks a carry-forward workflow (`indicativeOriginId`) once the ordinance is enacted, and buries GPPB submission tracking (`recordGppbSubmission`).
3. **No Internal End-to-End Proposals-to-Procurement Traceability:**
   - `services/projectLifecycle.js` traces downstream from `AppEntry` to `Payment` for public transparency only (stripped of internal IDs, planning/budget records, Market Scoping, and Obligations). Internal officers, Budget Officers, BAC Secretariat, and Auditors have no unified view tying CDP -> Goal -> AIP -> Budget Proposal Line -> Appropriation -> PPMP -> APP -> Market Scoping -> PR -> ORS -> Bidding -> Contract -> Payment together.

---

## 2. Architecture & Schema Design

### 2.1 Additive Schema Changes (`P3-01`)
1. **`AppEntries` table (`municipal_backend/models/appEntryModel.js`):**
   - Add `budgetProposalLineId`: `DataTypes.INTEGER`, `allowNull: true`, indexed (`idx_appentries_budget_proposal_line`), referencing `BudgetProposalLines(id)` (`ON UPDATE CASCADE`, `ON DELETE SET NULL`).
   - Add Sequelize association in `appEntryModel.js` (zero circular import because `budgetPreparationModel.js` does not import `appEntryModel.js`):
     - `AppEntry.belongsTo(BudgetProposalLine, { as: "budgetProposalLine", foreignKey: "budgetProposalLineId" })`
     - `BudgetProposalLine.hasMany(AppEntry, { as: "ppmpLines", foreignKey: "budgetProposalLineId" })`
   - Wire safe cross-associations in `municipal_backend/models/index.js`:
     - `Appropriation.belongsTo(BudgetProposalLine, { as: "budgetProposalLine", foreignKey: "budgetProposalLineId" })`
     - `BudgetProposalLine.hasMany(Appropriation, { as: "appropriations", foreignKey: "budgetProposalLineId" })`
2. **Idempotent Migration (`municipal_backend/services/migrateProposalsToProcurement.js`):**
   - Integrated into `municipal_backend/migrate.js` with `SystemSetting` version marker `'migration.proposalsToProcurement.v1'` (also registered in `retainedSettingKeys` inside `municipal_backend/services/v2Reset.js`).
   - Verifies/adds `budgetProposalLineId`, FK constraint, and index idempotently.

---

## 3. Core Workflow Rules & Centavo Calculations

### 3.1 Indicative PPMP <-> Budget Proposal Line Validation (`P3-02`)
- When `AppEntry` cites `budgetProposalLineId`:
  1. The `BudgetProposalLine` must exist and belong to a `BudgetProposal` within an `ExecutiveBudget` whose `fiscalYear` matches `AppEntry.fiscalYear`.
  2. Department/division scoping must match: `BudgetProposal.departmentId` matches `implementingUnitId` OR matches the parent department of `implementingUnitId` (and if `line.divisionId` is set, matches `implementingUnitId`).
  3. If `line.aipEntryId` and `appEntry.aipEntryId` are both provided, they must match (if `appEntry.aipEntryId` is omitted, inherit `line.aipEntryId`).
  4. **Centavo Ceiling Check (`planCycle === "indicative"`):**
     - Active ceiling = `cents(line.finalAmount ?? line.recommendedAmount ?? line.proposedAmount)`.
     - Sum of active indicative `AppEntry` records (`status NOT IN ["cancelled", "rejected"]`, excluding current `id` on update) linked to that `budgetProposalLineId` plus new `cents(abc)` must not exceed active ceiling (`<=`).
- **Backward Compatibility:** `budgetProposalLineId` remains nullable in DB and optional on direct API creation if omitted so legacy indicative drafts and existing integration suites (`marketScoping.integration.test.mjs`, `workflowInformation.test.mjs`) continue functioning without breaking changes.

### 3.2 Carry Forward: Indicative PPMP -> Final APP (`POST /api/app-entries/:id/carry-forward`)
- Preconditions:
  - Source `AppEntry` has `planCycle === "indicative"` and status in `["submitted", "consolidated", "certified", "approved"]` (not `draft`/`returned`/`cancelled`).
  - No non-cancelled `final` `AppEntry` already has `indicativeOriginId === source.id`.
  - Target `appropriationId` (explicitly passed or auto-resolved from `Appropriation` where `budgetProposalLineId === source.budgetProposalLineId` and active `fiscalYear` / department matches) exists and has sufficient uncommitted balance (`validateAppropriation`) computed in centavos.
- Result (inside `withAuditTransaction` + `actorAudit`):
  - Creates a `final` `AppEntry` (`planCycle: "final"`, `planStage: "finalApp"`, `status: "draft"`) carrying `indicativeOriginId: source.id`, `budgetProposalLineId: source.budgetProposalLineId`, `appropriationId`, `aipEntryId`, `implementingUnitId`, defaulting `abc` to user override or `min(source.abc, availableBalance)`.

### 3.3 Office PPMPs vs. Consolidated APP Views
- Extend `GET /api/app-entries` with `?view=ppmp | consolidatedApp`:
  - `ppmp`: office-level planning & drafts (`planStage === "ppmp"` or pre-consolidation statuses `["draft", "submitted", "returned"]`).
  - `consolidatedApp`: secretariat/finance/HoPE APP register (`planStage IN ["indicativeApp", "updatedIndicativeApp", "finalApp"]` or post-consolidation statuses `["consolidated", "certified", "approved", "locked", "archived"]`).
- Return summary counters (`ppmpCount`, `indicativeAppCount`, `updatedIndicativeAppCount`, `finalAppCount`, `readyForCarryForwardCount`, `gppbSubmittedCount`) in `meta` / summary endpoint using `financialCalculations.js`.

---

## 4. End-to-End Traceability (`services/procurementTraceability.js`)

Supports read-only 12-stage statutory lineage lookup from any entry point:
- `GET /api/app-entries/:id/traceability` (`app.view` + department scope or `app.viewPublished` redacted observer view)
- `GET /api/budget-preparation/proposal-lines/:lineId/traceability` (`budget.view` + department scope)
- `GET /api/finance/appropriations/:id/traceability` (`budget.view` + department scope)

**12 Statutory Stages & Centavo Waterfall:**
1. `DevelopmentPlan` -> 2. `DevelopmentGoal` -> 3. `AipEntry` -> 4. `BudgetProposal` / `BudgetProposalLine` / `ExecutiveBudget` -> 5. `Appropriation` / `DivisionAllocation` -> 6. Indicative PPMP (`AppEntry`) -> 7. Consolidated / Final APP (`AppEntry`) -> 8. `MarketScoping` -> 9. `PrHeader` -> 10. `Obligation` (ORS) -> 11. `Rfq` / `Bid` / `Evaluation` / `PostQualification` / `Award` -> 12. `Contract` / `Delivery` / `Invoice` / `Payment`.

**Security & Confidentiality Rules:**
- Backend enforces `assertDepartmentScope()` via `getAccessibleDepartmentIds(req.currentUser, req.permissions)`.
- Never exposes `Bid.totalBidPrice` while `Bid.financialSealed === true` and applies `bidDisclosure` rules before showing vendor names during active sealed bidding.
- Redacts detailed Market Scoping pricing/notes unless caller holds `marketScoping.view`.
- Redacts internal unapproved budget deliberations for `observer` (`app.viewPublished` only).

---

## 5. Verification Checklist & Observed Results (`P3-05`)

- [x] **Idempotent live MySQL migration & drift check:** `node migrate.js` and `node migrate.js --check` passed (`0` schema drift, `AppEntries.budgetProposalLineId` + FK + index + `migration.proposalsToProcurement.v1` verified).
- [x] **Backend integration & RBAC tests (`municipal_backend/tests/proposalsToProcurement.integration.test.mjs`):** 5/5 passed — idempotent migration check, centavo proposal-line ceiling enforcement (`finalAmount ?? recommendedAmount ?? proposedAmount`), department/division/AIP mismatch rejection, Office PPMP vs Consolidated APP filtering, `Carry forward` Indicative PPMP -> Final APP with variance, 12-stage traceability from all 3 anchors (`appEntryId`, `budgetProposalLineId`, `appropriationId`), sealed-bid confidentiality masking, cross-department `403`, and observer redaction.
- [x] **Frontend UI browser verification (`municipal_backend/tests/proposalsToProcurement-ui.browser.mjs`):** Passed in headless Chrome — Budget Proposal Line selector on `NEW INDICATIVE PPMP`, `Office PPMPs` vs `Consolidated APP` tabs, `CarryForwardModal`, `GppbSubmissionModal`, and `TraceabilityDrawer` on `/app-entries`, `/budget/preparation`, and `/budget/appropriations` (`0` page errors).
- [x] **Regression gates (`.\scripts\quality-check.ps1` + integration suites):**
  - `test:security`: 20/20 passed
  - `test:ai-dss`: 34/34 passed
  - Frontend ESLint (`eslint .`) & production `vite build`: passed (`0` errors, `0` warnings)
  - Related integration & browser suites (`fiscalLists.browser.mjs`, `procurementInformation-ui.browser.mjs`, `frontendNavigation.test.mjs`, `financialListFilters.test.mjs`, `workflowInformation.test.mjs`, `divisionBudget.integration.test.mjs`, `marketScoping.integration.test.mjs`, `budgetGovernance.integration.test.mjs`, `requisitionRecords.integration.test.mjs`, `aiDssAdvanced.integration.test.mjs`, `budgetOpening.browser.mjs`, `budgetRecords.integration.test.mjs`, `deploymentMigrationSimulation.test.mjs`, `procurementWorkflow.integration.test.mjs`, `v2Reset.integration.test.mjs`): all passed (`0` failures).
