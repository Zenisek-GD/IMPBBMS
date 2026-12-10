# IMPBBMS (ProcureNance) — Recommended System Functions Backlog

This file tracks the **7 system-level enhancements** derived from the Panelist Comments and BAC Consultation Letter. **4 of 7 functions (`1`, `2`, `3`, `6`) are Completed & Verified**; for the remaining unbuilt backlog (`4`, `5`, `7`), see [REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md).

### Completion Checklist
- [x] **Function 1** — Market Scoping (RA 12009 Sec. 10) (`MS-01`–`MS-13`)
- [x] **Function 2** — Department & Division Budget Allocation (`DB-01`–`DB-05`)
- [x] **Function 3** — Proposals-to-Procurement & PPMP / APP Separation (`P3-01`–`P3-05`)
- [ ] **Function 4** — Bid Retention, MEARB & GPPB 2025 Compliance *(Queued — see [REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md))*
- [ ] **Function 5** — Missing Official Printable Templates *(Queued — see [REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md))*
- [x] **Function 6** — AI Decision Support Explainability, Agentic Co-Pilot & Testing (`AI-01`–`AI-05`, `DE-01`–`DE-05`)
- [ ] **Function 7** — System Performance & Load Testing *(Queued — see [REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md))*

| # | Function Area | Source | Status | Summary of Functions to Create |
|---|---|---|---|---|
| **1** | **Market Scoping (RA 12009 Sec. 10)** | Panelist 2 (p. 15) | ✅ **Completed & Verified (`MS-01`..`MS-13`)** | Full Market Scoping module (`MS-YYYY-NNNN` studies, 8 GPPB methodologies, `MarketScopingSupplier` funnel separated from `Vendor`, centavo-safe normalized price calculator, PDF/PNG/JPEG evidence preservation, GPPB Res. 03-2025 printable form `MSF` + Annexes A–G, BAC verification with separation of duties & full revision snapshot cloning, PPMP/APP integration, deterministic DSS risk rules, React workspace, and future `MarketResearchSourceAdapter`). See [MARKET_SCOPING_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/MARKET_SCOPING_MODULE.md). |
| **2** | **Department & Division Budget Allocation** | Panelist 2 (p. 15) | ✅ **Completed & Verified (`DB-01`..`DB-05`)** | 2-level `Department` hierarchy (`unitType: department | division`, `parentDepartmentId`), `DivisionAllocation` sub-allocations (`budget.allocateDivisions` for Budget Officer & Parent Department Head), `BudgetProposalLine.divisionId` auto-allocation on release, centavo pool/ceiling & closure enforcement, zero double-counting ledger + `office.divisions` rollup, Admin hierarchy UI, `LargeFormPage` division allocation form, Appropriations & Unexpended Monitor sub-rows, and cross-division DSS splitting alerts. See [DIVISION_BUDGET_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/DIVISION_BUDGET_MODULE.md). |
| **3** | **Proposals-to-Procurement & PPMP / APP Separation** | Panelist 2 (p. 15) | ✅ **Completed & Verified (`P3-01`..`P3-05`)** | Nullable `AppEntry.budgetProposalLineId` + idempotent migration (`migrateProposalsToProcurement.js`), centavo proposal-line ceiling & department/division/AIP alignment validation, `Carry forward` (`POST /api/app-entries/:id/carry-forward`) from Indicative PPMP to Final APP preserving `indicativeOriginId` & ABC variance, `GET /api/app-entries?view=ppmp\|consolidatedApp` + `/summary` + `/proposal-line-options`, **Office PPMPs** vs **Consolidated APP** tabs & GPPB/contingency tracker in `AppEntries.jsx`, and 12-stage `TraceabilityDrawer` across `/app-entries`, `/budget/preparation`, and `/budget/appropriations` with sealed-bid masking & department isolation. See [PROPOSALS_TO_PROCUREMENT_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/PROPOSALS_TO_PROCUREMENT_MODULE.md). |
| **4** | **Bid Retention, MEARB & GPPB 2025 Compliance** | Panelist 2 (p. 18) + BAC Letter | ⏳ Queued ([REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md#L18)) | Auto `5-year` / `10-year` bid & record retention dates, Legal Hold & HTTP 409 deletion lock, Retention Compliance view, `MEARB` award basis, and `mPhilGEPS` / GPPB 2025 CSV & JSON exports. |
| **5** | **Missing Official Printable Templates** | BAC Letter | ⏳ Queued ([REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md#L41)) | Add 4 system templates & PDF generators: **Request for Quotation (RFQ)**, **Abstract of Bids**, **Consolidated APP**, and **Office PPMP**. |
| **6** | **AI Decision Support Explainability & Testing (+ Agentic Co-Pilot & Enhancements)** | Panelist 1 (pp. 8, 13) | ✅ **Completed & Verified (`AI-01`..`AI-05`, `DE-01`..`DE-05`)** | `GET /api/dss/methodology`, **"How AI DSS Works"** modal + live quality telemetry (`GET /api/dss/ai/quality-metrics`), per-answer **Technical Trace** + inline prose verifier (`ALOBS`->`ORS`, splitting `Sec. 54.1`->`IRR Sec. 22`), Hybrid RRF RAG, 8 read-only `@google/genai` tools incl. `get_rfq_compliance_status`, `get_contract_delivery_health` & visual centavo-exact **What-If Budget Sandbox** (`POST /api/dss/simulate-budget-shift`), Recharts Execution Runway + YoY pacing, role-safe risk drill-downs, printable LFC/BAC Executive Compliance Memo, 👍/⚑ officer message feedback, persistent multi-turn SSE streaming threads, 7 inline `<InlineAiCopilot />` workflow screens (Market Scoping, APP, PR, Appropriations, RFQ, Evaluation, Contracts), and 62-case evaluation benchmark (`100%` offline F1, `0/62` PII/sealed-bid leaks). See [AI_DSS_MODULE.md](file:///c:/Users/aaron/Downloads/IMPBBMS/AI_DSS_MODULE.md). |
| **7** | **System Performance & Load Testing** | Panelist 1 (p. 14) | ⏳ Queued ([REMAINING_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/REMAINING_FUNCTIONS.md#L60)) | Automated concurrency benchmark (`npm run benchmark:performance`) across 8 core endpoints (1, 10, 25, 50 concurrent requests) reporting `p50/p95/p99` latency, RPS, error rate, and memory usage. |

---

## Function 1 Deep Dive: How Market Scoping Works

### Purpose (RA 12009 Sec. 10 / 2025 IRR)
Before an end-user office locks an Approved Budget for the Contract (ABC) into a PPMP/APP line, **Market Scoping** documents real-world market evidence — confirming that:
1. Potential suppliers exist (including local/municipal suppliers).
2. Technical specifications are not overly restrictive or tailored to a single brand.
3. The proposed **ABC** is grounded in actual canvass/RFI/historical prices rather than guesswork.

### Step-by-Step Workflow

```mermaid
flowchart LR
    A["1. Department creates<br/>Market Scoping Study (Draft)"] --> B["2. Add Quotes &<br/>Canvass / RFI Evidence"]
    B --> C["3. System auto-computes<br/>Min / Median / Max & Variance %"]
    C --> D["4. Department marks<br/>Study Completed"]
    D --> E{"5. BAC Secretariat / Chair<br/>reviews & Verifies"}
    E -->|"Needs revision"| A
    E -->|"Verified"| F["6. Linked to PPMP / APP Line<br/>& Checked at Submit"]
    F -->|"Missing or ABC inflated"| G["7. AI DSS flags<br/>Sec. 10 Compliance Risk"]
```

### Detailed Lifecycle & Rules
1. **Creation (`draft`) — Who: `Department Requester` / `Head of Office` / `BAC Secretariat`**
   - Can be created **standalone** (before filing a PPMP/APP line) or directly from an existing **APP/PPMP draft** or **Budget Proposal Line**.
   - Auto-assigned a monotonic serial reference: `MS-YYYY-NNNN` (e.g., `MS-2026-0001`).
   - Captures: Fiscal Year, Project/Item Title, Category (`goods`, `infrastructure`, `consulting`), Methodology (`canvassing`, `rfi`, `historicalPrice`, `catalogBenchmark`, `marketConsultation`), Proposed/Estimated ABC, Technical Feasibility & Non-Restrictiveness Notes, and Local Supplier Availability.
2. **Adding Price Quotes & Evidence (`MarketScopingQuote` + `Document`)**
   - Officer logs 1 or more market references (supplier/source name, source type: `writtenCanvass` / `rfiResponse` / `philgepsHistorical` / `psDbmCatalog` / `onlinePriceCheck`, unit price, quantity, total quoted price, quote date, validity days).
   - Server **automatically calculates** (never hand-typed):
     - `supplierCount` (distinct quotes)
     - `minQuotedPrice`, `medianQuotedPrice`, `maxQuotedPrice`
     - `recommendedAbc` (defaults to `medianQuotedPrice`, or can carry officer justification if using min/max/weighted average)
     - `variancePct` = `((estimatedAbc - medianQuotedPrice) / medianQuotedPrice) * 100`
   - Officer uploads supporting canvass PDFs/scans via the existing SHA-256 `Document` attachment store (`entityRef: "marketScoping"`).
3. **Completion (`completed`) — Who: Creator's Department**
   - Requires: `technicalFeasibilityNotes`, `conductedAt`, and **at least 1 quote** (recommended ≥ 3 quotes for Goods/SVP/Competitive; warns if `< 3` quotes so BAC knows market depth was thin).
   - Locks draft quote edits (must be returned/reopened if figures need changing).
4. **Verification (`verified`) — Who: `BAC Secretariat` or `BAC Chair` (Separation of Duties: verifier cannot be the creator)**
   - Reviews the quotes, canvass PDFs, and ABC vs. Median variance.
   - Can **Verify** (stamps `verifiedById`, `verifiedAt`, optional BAC `verificationRemarks`, and `validUntil` — e.g., 180 calendar days) or **Return to Draft** with remarks if quotes are insufficient or specs look brand-locked.
5. **Linkage & Gate on PPMP / APP Submission (`appEntryController.js`)**
   - `AppEntry` links to a `MarketScoping` study (`marketScopingId` or `MarketScoping.appEntryId`).
   - When submitting an `AppEntry` (`action === "submit"` -> `pendingConsolidation`):
     - Checks whether a `completed` or `verified` Market Scoping exists for that project (and is not expired).
     - **Gate mode (to confirm with user):**
       - *Option A (Recommended):* **Mandatory** when `ABC >= ₱200,000` (above Direct Acquisition / posting exemption ceiling); **Advisory** below ₱200,000.
       - *Option B:* **Mandatory** for Competitive Bidding only (`ABC > SVP ceiling`).
       - *Option C:* **Advisory-only** everywhere (records warning without blocking submission).
6. **AI Decision Support Integration (`dssRiskEngine.js`)**
   - Automatically inspects all active APP lines and emits deterministic **RA 12009 Sec. 10** findings when:
     - `missingMarketScoping`: Approved/pending project above threshold has no verified Market Scoping record.
     - `abcAboveMarketMedian`: Proposed ABC exceeds the Market Scoping median price by > 15% without documented justification.
     - `singleSourceMarketRisk`: Market Scoping found only 1 available supplier (`supplierCount <= 1`), alerting BAC to check for restrictive technical specs.

### Proposed Data & API Footprint (For Review Before Implementation)
- **Models (`municipal_backend/models/marketScopingModel.js`):**
  - `MarketScoping` (header, computed price summary, status workflow, links to `Department`, `AppEntry`, `BudgetProposalLine`, `User`)
  - `MarketScopingQuote` (individual canvass/RFI/catalog rows)
- **Permissions (`permissionMatrix.js`):**
  - `marketScoping.view`, `marketScoping.create`, `marketScoping.verify` (or mapped cleanly to existing department, Secretariat, BAC Chair, and Auditor roles)
- **API Endpoints (`/api/market-scoping`):**
  - `GET /` (list & filter by FY, status, department, appEntryId)
  - `GET /:id` (full detail + quotes + computed variance + attached evidence)
  - `POST /` (create draft + initial quotes)
  - `PATCH /:id` (update draft + replace/add quotes)
  - `POST /:id/complete` (submit completed study)
  - `POST /:id/verify` (BAC verify)
  - `POST /:id/return` (BAC return for additional quotes/clarification)
- **Frontend UI:**
  - Standalone `/market-scoping` workspace + embedded **Market Scoping** panel/modal directly inside `AppEntries.jsx` (so departments never lose context when preparing PPMP/APP lines).
