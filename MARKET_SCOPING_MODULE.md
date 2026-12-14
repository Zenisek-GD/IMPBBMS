# IMPBBMS — Market Scoping Module Specification & Status

**Module:** Function 1 — Market Scoping (RA 12009 Sec. 10 & IRR Sec. 10.4)  
**Compliance Baseline:** GPPB Resolution No. 03-2025 (`NGPA_Market-Scoping-Form.docx`)  
**Current Milestone:** **MS-01 through MS-13 Completed & Live-MySQL Verified (`quality-check.ps1` + Market Scoping Integration Suite Pass)**

---

## 1. Milestone Status Tracker

Distinction of lifecycle states:
- **Planned** — Designed only, not yet coded.
- **In Development** — Partial implementation.
- **Implemented** — Feature code complete across backend & frontend.
- **Tested** — Automated unit, HTTP, security, or build checks executed and passing against current code.
- **Completed** — All code implemented, live MySQL migration applied with zero drift, automated tests passing, and live operational checks verified.

| Milestone | Scope | Status |
|---|---|---|
| **MS-01** | Project Inspection & Architectural Assessment | **Completed** |
| **MS-02** | Database Models, Relationships, RBAC Permissions & Migrations (`MarketScoping*`, `migrateMarketScoping.js`) | **Completed** *(Live MySQL migrated, `0` drift)* |
| **MS-03** | Study Management API & Department Scope (`marketScopingController.js`, `marketScopingRoutes.js`) | **Completed** *(HTTP, RBAC & MySQL suite pass)* |
| **MS-04** | Research Methodologies (RFI, Canvassing, Historical Price, Catalog, PhilGEPS, Consultations, Summits, Other) | **Completed** |
| **MS-05** | Supplier & Market Availability (`MarketScopingSupplier` separated from `Vendor`, non-eligibility guards, funnel) | **Completed** |
| **MS-06** | Price Normalization & Analysis Calculator (centavo math, VAT safety, shipping/install, exclusions with audit) | **Completed** |
| **MS-07** | Evidence Upload & History Preservation (PDF/PNG/JPEG 10 MB via `documentController`, SHA-256 checksums, freeze on review) | **Completed** |
| **MS-08** | Technical Feasibility & Market Findings (Observed Facts vs. Officer Conclusions, GPPB Sec. 10.4 6-param matrix) | **Completed** |
| **MS-09** | Submission, BAC Verification, Return, Complete, Archive & Full Revision Snapshot Cloning + SoD | **Completed** |
| **MS-10** | PPMP / APP Integration (`appEntryController.js`, `marketScopingPolicy.js`, `AppEntries.jsx` status/benchmarks/link modal) | **Completed** *(Live MySQL + UI verified)* |
| **MS-11** | Official Printable GPPB Market Scoping Form (`marketScopingForm` / `MSF` + Annexes A–G in `marketScopingFormBuilder.js`) | **Completed** *(Verified against `NGPA_Market-Scoping-Form.docx`; PDF print modal in `MarketScopingDetail.jsx`)* |
| **MS-12** | Deterministic DSS Risk Rules (`dssRiskEngine.js`, `ra12009PolicyCorpus.json`), Full React UI (`MarketScoping.jsx`, `MarketScopingForm.jsx`, `MarketScopingDetail.jsx`, `RiskSignalsCard.jsx`), & Automated Tests | **Completed** |
| **MS-13** | Future Automation Architecture (`MarketResearchSourceAdapter`) & Final Documentation/Verification | **Completed** |

---

## 2. Module Purpose & Business Workflow

Market Scoping is a preliminary procurement planning workspace conducted prior to PPMP/APP finalization to document:
1. Whether required goods, infrastructure, or services are available in the market.
2. Whether capable suppliers exist locally, regionally, or nationally (distinct from formal procurement eligibility).
3. Whether the proposed ABC is reasonable against normalized comparable market observations.
4. Whether technical specifications are feasible and free of overly restrictive requirements.
5. Whether delivery, warehousing, or supply risks require mitigation.
6. Whether documented evidence supports the procurement planning decision.

### Approved Status State Machine (MS-09)
```
draft ↔ inProgress → submittedForVerification → returnedForRevision (loops back to inProgress / resubmits)
                                              └→ verified → completed → archived
```
- **Draft / In Progress:** Editable by the owning department (`marketScoping.edit`); incomplete drafts can be saved anytime.
- **Submitted for Verification (`POST /api/market-scoping/:id/submit`):** Validates at least one conducted method, GPPB Sec. 10.4 matrix & feasibility assessment, and either comparable price observation(s) or a documented explanation for limited/unavailable market data (**never a hardcoded 3-quotation gate**). Locks the study against ordinary editing.
- **Returned for Revision (`POST /api/market-scoping/:id/return`):** Requires `remarks` (`marketScoping.return`); department revises and resubmits while preserving prior submitted evidence.
- **Verified (`POST /api/market-scoping/:id/verify`):** Restricted to `bacSecretariat`, `bacChairperson`, and `bacViceChairperson`. Separation of duties strictly blocks `createdById`, `conductedById`, and `submittedById` from verifying their own study (enforced in controller + `assertCanVerifyMarketScoping` + `MarketScoping` `beforeSave` hook + hidden verify button in UI).
- **Completed (`POST /api/market-scoping/:id/complete`):** Separate finalization action (`headOfOffice`, `hope`, `bacSecretariat`; NOT granted to `bacChairperson` / `bacViceChairperson` / `bacMember`). Read-only.
- **Archived (`POST /api/market-scoping/:id/archive`):** Restricted to `completed` studies (`hope`, `bacSecretariat`); historical reference only.
- **Post-Verification / Post-Completion Material Revision (`POST /api/market-scoping/:id/revise`):** Requires a `reason`; clones the complete study snapshot (`version + 1`, `originStudyId`, `previousRevisionId`, `isLatestRevision: true`, `status: "inProgress"`) via `cloneMarketScopingRevision`, leaves prior revision untouched (`isLatestRevision: false`) for audit, preserves evidence (`preservedOnRevision: true`), and requires fresh BAC submission & verification.

---

## 3. User Roles & Permissions (`permissionMatrix.js`)

| Role | `view` | `create` | `edit` | `submit` | `return` | `verify` | `complete` | `archive` | `viewAudit` |
|---|---|---|---|---|---|---|---|---|---|
| `departmentRequester` | Own Dept | Yes | Own Dept | Own Dept | — | — | — | — | — |
| `headOfOffice` | Own Dept | Yes | Own Dept | Own Dept | — | — | Own Dept | — | Yes |
| `bacSecretariat` | All | Yes | All | All | Yes | Non-Self | Yes | Yes | Yes |
| `bacChairperson` | All | — | — | — | Yes | Non-Self | — | — | Yes |
| `bacViceChairperson` | All | — | — | — | Yes | Non-Self | — | — | Yes |
| `bacMember` | All | — | — | — | — | — | — | — | Yes |
| `twgMember` | All | — | — | — | — | — | — | — | — |
| `hope` | All | — | — | — | — | — | Yes | Yes | Yes |
| `planningOfficer` / `internalAuditor` | All | — | — | — | — | — | — | — | Yes |
| `budgetOfficer` | All | — | — | — | — | — | — | — | — |

---

## 4. Database Relationships (`models/marketScopingModel.js` & `migrateMarketScoping.js`)

- **`MarketScopings`**: Core study profile, `referenceNo` (`MS-YYYY-NNNN`), revision chain (`version`, `originStudyId`, `previousRevisionId`, `isLatestRevision`), explicit actor IDs (`createdById`, `conductedById`, `updatedById`, `submittedById`, `verifiedById`, `completedById`, `archivedById`), optional links (`appEntryId` → `AppEntries`, `aipEntryId` → `AipEntries`, `budgetProposalLineId` → `BudgetProposalLines`), server-computed price summary cache, and cumulative supplier funnel counts.
- **`MarketScopingItems`**: Granular line items per study.
- **`MarketScopingMethods`**: Multi-methodology tracking (`rfi`, `canvassing`, `historicalPrice`, `catalogBenchmark`, `supplierConsultation`, `summitConference`, `philgepsData`, `other`).
- **`MarketScopingSuppliers`**: Preliminary participants (`identified → contacted → responded → preliminarilyCapable`), optionally linked (`linkedVendorId` → `Vendors`) without granting bidding eligibility.
- **`MarketScopingObservations`**: Quoted prices, adjustments (`vatIncluded`, `vatAmount`, `shippingCost`, `installationCost`, `otherCosts`), normalized outputs, comparability flags, and auditable exclusions (`excludedById`, `excludedAt`, `exclusionReason`).
- **`MarketScopingAssessments`**: 1:1 technical feasibility facts, 6 problem flags, 6 GPPB Res. 03-2025 matrix ratings + remarks, and officer conclusions.
- **`MarketScopingRisks`**: Deterministic system indicators (`source: "system"`) and officer manual risks (`source: "manual"`).
- **`MarketScopingReviews`**: Structured BAC review history (`submitted`, `returned`, `verified`, `completed`, `archived`).
- **`MarketScopingEvidences`**: Linked metadata to `Documents` (`entityRef: "marketScoping"`), version tracking, and `preservedOnRevision`.

---

## 5. Price Normalization & Calculation Formulas (MS-06)

All monetary computations use integer centavo arithmetic (`financialCalculations.js`, `services/marketScopingCalculator.js`):
- `normalizedTotal = (unitPrice × quantity) + VATAdjustment + shipping + installation + otherCosts`
- `normalizedUnitPrice = normalizedTotal / quantity`
- Supports explicit `vatAdjustment`/`vatAmount` or optional `applyStandardVat: true` (12% VAT in centavos) when `vatIncluded === false`; prevents VAT double-counting when `vatIncluded === true`.
- Computes **Minimum, Median, Maximum, Average, Range, and Price Variation %** for both normalized total cost and normalized unit price across active comparable observations.
- **ABC Variance:** `abcMedianDiff = proposedAbc - medianTotalPrice`, `abcMedianDiffPct = (abcMedianDiff / medianTotalPrice) × 100`.
- **Comparability & Exclusions:** Zero/negative quantities rejected (`400`); non-comparable rows require `nonComparableReason`; excluded observations require `exclusionReason`, stamp `excludedById`/`excludedAt`, and log `MARKET_SCOPING_OBSERVATION_EXCLUDED`.

---

## 6. PPMP / APP Integration & Printable Official GPPB Form (MS-10 & MS-11)

- **PPMP / APP Integration (`controllers/appEntryController.js`, `services/marketScopingPolicy.js`, `AppEntries.jsx`):**
  - `AppEntry` serialization exposes `marketScoping` summary (`linked`, `readiness`, `referenceNo`, `version`, `status`, `validUntil`, `comparableObservationCount`, `medianTotalPrice`, `abcVsMedianDiff`, `abcVsMedianDiffPct`, supplier counts, and advisory warnings).
  - Submission requires a current BAC-verified or completed study. Drafts remain editable. Legacy advisory or threshold modes cannot bypass this check. Variance, age, validity and observation warnings remain tunable.
  - Open **BAC Price Index** to submit revisions, verify evidence or export an Excel-compatible TSV. In a study, save a matching item and unit before choosing a verified price under observations. Prices are VAT-inclusive. An indexed observation retains its source revision after a new price takes effect.
  - `AppEntries.jsx` displays Market Scoping status pills, ABC vs. median comparisons, warning badges, a **Market Scoping & Price Benchmark** card in details view, and one-click actions to open an existing study, link an eligible study (`LinkMarketScopingModal`), or launch a pre-filled `/market-scoping/new` study.
- **Printable GPPB Market Scoping Form (`marketScopingFormBuilder.js`, `defaultTemplates.js`, `MarketScopingDetail.jsx`):**
  - Registered `documentType: "marketScopingForm"` (`MSF-${referenceNo}-v${version}`) preserving all sections of `NGPA_Market-Scoping-Form.docx` (GPPB Res. No. 03-2025): Agency/Project header, RA 12009 Sec. 10 & IRR Sec. 10.4 legal text, 7 Market Scoping Activities checklist & evidence table, Sec. 10.4 6-parameter Results Matrix, Recommendations, and Prepared/Reviewed/Approved signatures, followed by analytical Annexes A–G (Line Items, Suppliers Funnel, Normalized Price Observations & Exclusions, Technical Feasibility, Risk Register, Evidence Index, Revision/Review History).
  - Accessible via `GET /api/market-scoping/:id/printable-form` (HTML JSON or `?format=pdf`) and rendered inside `PrintableFormModal` in `MarketScopingDetail.jsx`.

---

## 7. Deterministic DSS Risk Indicators & Frontend UI (MS-12)

- **Deterministic Risk Rules (`services/dssRiskEngine.js`, `controllers/dssController.js`, `data/ra12009PolicyCorpus.json`, `RiskSignalsCard.jsx`):**
  - Emits explainable rule-based indicators: `missingMarketScoping`, `abcAboveMarketMedian`, `singleSourceMarketRisk`, `insufficientObservations`, `outdatedMarketData`, `missingSupportingEvidence`, `incompleteTechnicalFeasibility`, `longDeliveryLeadTime`, `limitedReplacementParts`, `highPriceVariation`, `restrictiveSpecsRisk`, and `marketScopingExpired` — grounded in RA 12009 Sec. 10 & IRR Sec. 10.4 in the RAG policy corpus without fabricating prices/suppliers or exposing sealed bids.
- **Frontend Workspace (`municipal-frontend/src/pages/app/`):**
  - `MarketScoping.jsx`: Dashboard KPI `StatCard`s, policy banner, fiscal-year filter, search/status/category filters, sortable table.
  - `MarketScopingForm.jsx`: 7-step `LargeFormPage` workflow covering General & Line Items, Methodologies (8 GPPB methods + limitation notes), Suppliers & Market Availability funnel, Live Price Normalization Calculator & Observations (with `ReasonModal` exclusions), Technical Feasibility & GPPB Matrix, Evidence Uploads (PDF/PNG/JPEG 10 MB), and Deterministic Risk Check + Submit.
  - `MarketScopingDetail.jsx`: Tabbed inspection (`Overview & Pricing`, `Methods & Suppliers`, `Feasibility & Matrix`, `Evidence & Risks`, `Reviews & Audit Trail`), BAC Verification modal (`validUntil` + remarks, separation of duties enforced), Return/Complete/Archive/Revise modals, Official GPPB Form iframe preview + print + PDF download.
  - Navigation (`navigation.js`, `recordAccess.js`) and routes (`App.jsx`) wired for all authorized roles under `"Market Scoping"`.

---

## 8. Future Automation Architecture (MS-13 — `services/marketResearchSourceAdapter.js`)

Defines the pluggable contract (`MarketResearchSourceAdapter`, `MarketResearchAdapterRegistry`, `assertAllowedSourceUrl`) for future public market research automation (PhilGEPS notices, official agency catalogs, public manufacturer/distributor listings):
- Strictly read-only, public `http:` / `https:` URLs only (`assertAllowedSourceUrl` blocks private IPs / loopback / credentials / hidden forms).
- Respects robots directives, rate limits, and source attribution (`sourceUrl`, `retrievedAt`, checksum).
- Any fetched pricing **must** enter as `sourceType: "catalog"` / `"other"` indicative candidate with `isIndicativeOnly: true`, mandatory duplicate detection (`normalizeDedupeKey`), and **mandatory human verification** before import into a `MarketScopingObservation`.
- Web scraping is not enabled or required for manual Market Scoping operations.

---

## 9. Security Considerations

- Backend enforces RBAC (`requirePermission`), department isolation (`assertDepartmentScope`), edit-state locking (`loadAndLockEditableStudy`), separation of duties (`assertCanVerifyMarketScoping` + model hook), and atomic `Idempotency-Key` protection.
- Uploaded files enforce PDF/PNG/JPEG magic-byte validation, 10 MB size limits, private authenticated streaming (`/api/documents/:id/download`), and append-only preservation after review/submission.
- External AI integration (`geminiDssService.js`) never receives sealed bidding data or ungrounded vendor PII and enforces statutory citation verification.

---

## 10. Verification Results & Known Limitations

- **Executed & Passing Tests / Checks:**
  - `.\scripts\quality-check.ps1` (with live local MySQL 8.4.3): **Exit 0** (`test:security` **20/20 pass**, `test:ai-dss` **34/34 pass**, `node migrate.js --check` schema up to date with **0 drift**, `municipal-frontend` ESLint **0 errors / 0 warnings** & production `vite build`).
  - `RUN_PROCUREMENT_DB_TESTS=1 npm run test:market-scoping`: **all suites passed** (`marketScopingSchema.test.mjs`, `marketScopingStudyApi.test.mjs`, `marketScopingWorkflow.test.mjs`, `marketScoping.test.mjs`, and `marketScoping.integration.test.mjs` against live MySQL).
- **Intentionally Deferred Scope:**
  - `.docx` / `.xlsx` uploads remain disabled pending malware scanning and OOXML validation.
  - Live external web scraping implementations remain deferred behind `MarketResearchSourceAdapter`.
