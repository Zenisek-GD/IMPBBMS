# IMPBBMS (ProcureNance) — Remaining Recommended Functions

**Backlog Tracker:** 4 of 7 functions complete ([RECOMMENDED_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/RECOMMENDED_FUNCTIONS.md)); **3 remaining functions** are detailed below in recommended implementation order.

---

## Completed Functions Summary

| # | Function | Status | Module Doc |
|---|---|---|---|
| **1** | **Market Scoping (RA 12009 Sec. 10)** | ✅ Completed & Verified (`MS-01`..`MS-13`) | [MARKET_SCOPING_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/MARKET_SCOPING_MODULE.md) |
| **2** | **Department & Division Budget Allocation** | ✅ Completed & Verified (`DB-01`..`DB-05`) | [DIVISION_BUDGET_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/DIVISION_BUDGET_MODULE.md) |
| **3** | **Proposals-to-Procurement & PPMP / APP Separation** | ✅ Completed & Verified (`P3-01`..`P3-05`) | [PROPOSALS_TO_PROCUREMENT_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/PROPOSALS_TO_PROCUREMENT_MODULE.md) |
| **6** | **AI Decision Support Explainability, Agentic Co-Pilot & Testing** | ✅ Completed & Verified (`AI-01`..`AI-05`, `DE-01`..`DE-05`) | [AI_DSS_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/AI_DSS_MODULE.md) |

---

## Remaining Function 4 — Bid Retention, MEARB & GPPB 2025 Compliance

**Status:** `Queued`  
**Source:** Panelist 2 (PDF p. 18) + BAC Consultation Request Letter  
**Statutory Baseline:** RA 12009 & 2025 IRR (Most Economically Advantageous & Responsive Bid — MEARB; mandatory record retention schedules; GPPB / mPhilGEPS reporting)

### Scope & Planned Capabilities
1. **5-Year / 10-Year Automated Retention & Legal Hold:**
   - Compute deterministic retention expiry dates (`retainedUntil` = `5 years` from contract completion/closure for routine procurements, `10 years` for COA/audit-flagged or protested/high-value records) on `Rfq`, `Bid`, `Contract`, and `Document` records.
   - Add `legalHold` boolean + `legalHoldReason` / `legalHoldById` + backend HTTP `409 Conflict` guard blocking purge, deletion, or archival destruction of held/unexpired procurement records.
   - Expose a **Retention Compliance** oversight tab/filter (for `bacSecretariat`, `internalAuditor`, `systemAdministrator`) surfacing records approaching retention expiry vs. under legal hold.
2. **MEARB Award Basis Support (`Award.awardBasis`):**
   - Extend `Award.awardBasis` ENUM (`["LCRB", "HRRB"]` -> add `"MEARB"` via idempotent migration in [biddingModel.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/models/biddingModel.js)) cleanly across evaluation scoring, BAC resolution generation, and public transparency portal displays.
   - Support quality-cost weighted scoring rubrics alongside LCRB/HRRB without weakening blind evaluation guarantees.
3. **mPhilGEPS / GPPB 2025 Structured Exports:**
   - Add downloadable GPPB 2025 / mPhilGEPS compliant CSV & JSON export builders for Annual Procurement Plans, Bid Opening / Award Summaries, and PMR/APCPI compliance schedules (respecting sealed-bid confidentiality and department RBAC).

### Likely Touchpoints
- Backend: `municipal_backend/models/biddingModel.js`, `models/documentModel.js`, `services/migrateRetentionAndMearb.js`, `controllers/biddingController.js`, `controllers/documentController.js`, `services/reportService.js`, `routes/reportRoutes.js`.
- Frontend: `municipal-frontend/src/pages/bidding/EvaluationWorkspace.jsx`, `pages/documents/GeneratedDocuments.jsx`, `pages/reports/Reports.jsx`.

---

## Remaining Function 5 — Missing Official Printable Templates

**Status:** `Queued`  
**Source:** BAC Consultation Request Letter  
**Dependency Benefit:** Builds directly on [PROPOSALS_TO_PROCUREMENT_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/PROPOSALS_TO_PROCUREMENT_MODULE.md) (`view=ppmp | consolidatedApp`) and follows the HTML + PDF template pattern shipped in Function 1 (`MSF` / [marketScopingFormBuilder.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/marketScopingFormBuilder.js)).

### Scope & Planned Capabilities
Register 4 new official municipal printable document types (`DocumentTemplate` / `DEFAULT_TEMPLATES` + PDF/HTML builders + Print modals):
1. **Request for Quotation (`rfqForm`):** Official LGU Request for Quotation / Canvass sheet generated from `Rfq` + `PrLineItem` technical specifications, delivery period, ABC ceiling, BAC Secretariat signatories, and vendor quotation fill blocks (`RfqManagement.jsx`).
2. **Abstract of Bids / Quotations (`abstractOfBids`):** Official comparative bidder matrix generated from `Rfq` + opened `Bid` + `Evaluation` + `PostQualification` records with BAC Chairperson / Vice-Chairperson / Member attendance & signature blocks (strictly gated until financial envelope opening — never exposes sealed bids prior to opening).
3. **Consolidated Annual Procurement Plan (`consolidatedApp`):** Official GPPB-format Consolidated APP report separated cleanly by **Indicative APP**, **Updated Indicative APP (EPA)**, and **Final APP**, including 4% MOOE contingency summary and GPPB submission header (`AppEntries.jsx`).
4. **Office Project Procurement Management Plan (`officePpmp`):** Department/division-level PPMP printable form showing quarter-by-quarter schedules, AIP references, linked `BudgetProposalLine` / enacted `Appropriation`, and Market Scoping median benchmarks (`AppEntries.jsx`).

### Likely Touchpoints
- Backend: `municipal_backend/models/documentTemplateModel.js`, `config/defaultTemplates.js`, `services/placeholderResolver.js`, `controllers/documentGenerationController.js`, plus new template builder helpers.
- Frontend: `municipal-frontend/src/pages/app/AppEntries.jsx`, `pages/bidding/RfqManagement.jsx`, `pages/bidding/EvaluationWorkspace.jsx`, `pages/documents/TemplateManager.jsx`.

---

## Remaining Function 7 — System Performance & Load Testing

**Status:** `Queued`  
**Source:** Panelist 1 (PDF p. 14 — *"evaluate system performance under concurrent load / response metrics"*)  
**Recommended Placement:** Execute **last** after Functions 4 & 5 land so benchmarks cover the complete finalized system.

### Scope & Planned Capabilities
1. **Automated Load & Concurrency Harness (`npm run benchmark:performance` in `municipal_backend/scripts/`):**
   - Spins up clean instrumented HTTP benchmark runs across **8 core endpoints** (`/auth/me`, `/app-entries`, `/app-entries/:id/traceability`, `/budget-preparation/budgets`, `/finance/appropriations`, `/market-scoping`, `/purchase-requisitions`, `/dss` / `/dss/methodology`) at concurrency levels **`1`, `10`, `25`, and `50`**.
   - Reports deterministic summary telemetry: **`p50`, `p95`, `p99` latency (ms)**, **throughput (requests/sec)**, **HTTP error rate (%)**, **DB pool wait time**, and **Node RSS/heap memory delta**.
2. **Regression Threshold Gate & Performance Report:**
   - Outputs both machine-readable JSON artifact and structured Markdown benchmark summary (`PERFORMANCE_BENCHMARK.md`) suitable for capstone defense documentation.
   - Identifies any slow N+1 queries or missing composite indexes found under `50`-concurrent load and adds verified index tuning if needed.

---

## Recommended Execution Order

1. **Function 4 (`Bid Retention, MEARB & GPPB 2025 Compliance`)** — establishes `MEARB` & retention/export compliance metadata first.
2. **Function 5 (`Missing Official Printable Templates`)** — renders official RFQ, Abstract of Bids (with MEARB support), Consolidated APP, and Office PPMP PDFs using the completed Function 3 & Function 4 schemas.
3. **Function 7 (`System Performance & Load Testing`)** — profiles the finalized end-to-end codebase under concurrency and captures thesis/panel metrics.
