# IMPBBMS — Advanced AI Decision Support Module

**Module:** Function 6 + Agentic Expansion & Enhancements (`AI-01`–`AI-05`, `DE-01`–`DE-05`)  
**Status:** **Completed & Live-MySQL Verified (`AI-01`–`AI-05` + `DE-01`–`DE-05`)**  
**Source Plan:** [implementation_plan.md](file:///C:/Users/aaron/.gemini/antigravity/brain/3d2b746a-2869-4763-98a3-08066ffb0541/implementation_plan.md) | [RECOMMENDED_FUNCTIONS.md](file:///c:/Users/aaron/Downloads/IMPBBMS/RECOMMENDED_FUNCTIONS.md)

---

## 1. Objective
Upgrades IMPBBMS's existing Gemini DSS & statutory RAG module (`geminiDssService.js`, `policyRag.js`, `dssController.js`, `DssDashboard.jsx`) into an explainable, real-time streaming, multi-turn compliance and budget co-pilot across `/dss` and 7 active workflow screens (`MarketScopingDetail`, `AppEntries`, `PurchaseRequisitions`, `Appropriations`, `RfqManagement`, `EvaluationWorkspace`, `Contracts`) — while strictly enforcing RA 12009, RA 7160 (LGC), and RA 10173 guardrails (strictly advisory, zero database writes by AI, zero PII/sealed-bid exposure).

---

## 2. Architecture & Implemented Capabilities

### A. Database Schema & Retention (`AI-01`)
- **`AiAdvisoryLog` (`aiadvisorylogs`)**: Extended `kind` ENUM to `["brief", "policyQuery", "copilot"]` and added nullable officer feedback columns (`feedbackRating`, `feedbackNote`, `feedbackById`, `feedbackAt`) via idempotent `ALTER TABLE` in [migrateAiDecisionSupport.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/migrateAiDecisionSupport.js).
- **`AiAdvisoryThread` (`aiadvisorythreads`)**: Stores persistent multi-turn officer conversations (`actorId` FK -> `users.id` `SET NULL`, `roleKey`, `fiscalYear`, `scopeContext` widened to include `"rfq"` and `"contract"`, `entityId`, `title`, `status`, `lastMessageAt`).
- **`AiAdvisoryMessage` (`aiadvisorymessages`)**: Stores ordered turns (`threadId` FK -> `aiadvisorythreads.id` `CASCADE`, unique composite index `["threadId", "turnIndex"]`, `senderRole`, `contentText`, `structuredPayload`, `toolCallsTrace`, `citationsUsed`, `modelUsed`, `modelTier`, `latencyMs`, `grounded`, `refused`, plus nullable `feedbackRating`, `feedbackNote`, `feedbackById`, `feedbackAt`).
- **Retention & Reset**: `pruneExpiredAiAdvisoryLogs()` deletes expired `AiAdvisoryLog` and `AiAdvisoryThread` rows (cascading messages) past `AI_ADVISORY_RETENTION_DAYS` (default `90`). All 4 AI tables are classified in [v2Reset.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/v2Reset.js) (`PolicyKnowledgeChunk` retained; advisory logs/threads cleared).

### B. Hybrid Reciprocal Rank Fusion (RRF) RAG & Read-Only Tool Registry (`AI-01`)
- **`rankPolicyChunks()`** ([policyRag.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/policyRag.js)): Upgrades hybrid scoring with Reciprocal Rank Fusion (`RRF_K = 60`, `lexRank`, `vecRank`, `rrfScore`, `fusionMethod: "rrf+weighted"`) while preserving the `0.52` cosine floor and `MIN_GROUNDING_SCORE = 0.22` off-topic guard.
- **`buildDynamicPolicyContextChunks()`**: Dynamically injects live LGU monetary thresholds (SVP ceiling, Direct Acquisition, Mandatory Pre-Bid floor) and Market Scoping gate policy alongside the 55-chunk statutory corpus (`57` total chunks).
- **8 Strictly Read-Only Tools** ([aiToolsRegistry.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/aiToolsRegistry.js)):
  1. `get_department_and_division_pools` — enacted appropriations, parent unallocated pool, and per-division ceilings/utilization.
  2. `get_market_scoping_diagnostics` — ABC vs. normalized median gap, GPPB Sec. 10.4 matrix completeness, restrictive spec flags, and risk indicators (zero supplier contact PII).
  3. `check_app_entry_compliance` — RA 12009 mode ceilings, Market Scoping gate readiness, and parent/division planning pool headroom.
  4. `get_pr_bottlenecks_and_splitting` — stalled PR wait days + single-unit and cross-division 30-day RA 12009 IRR Sec. 22 splitting clusters above SVP ceiling.
  5. `simulate_budget_shift` — stateless centavo-exact What-If simulator validating committed floors and enacted ordinance ceilings with zero database writes.
  6. `search_statutory_policy` — live RRF RAG lookup across static and dynamic policy chunks.
  7. `get_rfq_compliance_status` — PhilGEPS posting window, mandatory pre-bid floor, EPA hold, observer 5-day notices, blind evaluation readiness, active protest hold, and Two-Failed-Biddings eligibility (SQL projection strictly omits `Bid.totalBidPrice`, `vendorId`, and `Vendor` per IRR Sec. 54.1 / Sec. 58).
  8. `get_contract_delivery_health` — NTP contract clock, centavo-exact Liquidated Damages & 10% rescission threshold (`IRR Sec. 71`), 10% cumulative variation ceiling, performance/warranty security status (`IRR Sec. 68`), delivery inspection counts, and unpaid/certified invoice totals with department RBAC isolation and zero supplier PII.

### C. Agentic Tool-Calling Loop, Inline Prose Verifier & SSE Streaming (`AI-02`, `DE-01`)
- **`selectModelTier()`** ([geminiDssService.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/services/geminiDssService.js)): Routes quick single-record/lookup queries to `fast` (`GEMINI_FAST_MODEL`, `thinkingBudget: 0`) and Executive Briefs, What-If simulations, multi-turn threads, and cross-unit synthesis to `deep` (`GEMINI_MODEL`, `thinkingBudget: 512`).
- **`verifyInlineProseCitationsAndTerms()`**: Post-generation prose verifier that normalizes non-LGU acronym slips (`ALOBS` -> `ORS`), corrects misplaced splitting citations (`Sec. 54.1` paired with splitting -> `RA 12009 IRR Sec. 22`), scrubs leaked internal tool identifiers, and flags repealed `RA 9184` or unverified inline section references into `technicalTrace.verification.inlineWarnings` with a non-destructive verification note.
- **`runAgenticAdvisoryTurn()`**: Runs a bounded `@google/genai` function-calling loop (`MAX_AGENT_TOOL_HOPS = 4`, `25s` total stream budget, `AbortSignal` cancellation) with proactive diagnostic tool nudging on broad `/dss` questions, pre-fetches and enforces backend RBAC (`403` before touching Gemini) for scoped inline entities, streams live `status` / `tool` / `token` / `complete` SSE events via `generateContentStream`, verifies citations and peso numbers post-generation, and outputs a full `technicalTrace`.
- **Upgraded Priority Briefs**: Role-tailored priorities include role-verified `targetRoute` deep links (`ROLE_ROUTE_ALLOW` / [dssRoutes.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/config/dssRoutes.js)), formal [DssPrintableMemoModal.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/DssPrintableMemoModal.jsx) export, and deterministic `reallocationOpportunities` from live division pools.

### D. RBAC Permissions & REST / SSE Endpoints (`AI-03`, `DE-02`, `DE-05`)
- **Permissions** ([permissionMatrix.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/config/permissionMatrix.js)):
  - `dss.aiCopilot` — granted to 13 operational/governance roles; every inline co-pilot endpoint enforces entity-level `assertDepartmentScope` or BAC/solicitation role checks.
  - `dss.viewMethodology` — granted to 14 internal roles (including `sanggunianSecretary`); denied to `vendor` / unauthenticated callers.
- **Endpoints** ([insightRoutes.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/routes/insightRoutes.js), [dssController.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal_backend/controllers/dssController.js)):
  - `GET /api/dss` (now includes `divisionPools`, `expenseClassBreakdown`, `yoyComparison`, and `headline.obligationRate`)
  - `GET /api/dss/methodology`
  - `POST /api/dss/simulate-budget-shift` (stateless centavo-exact visual What-If simulator; zero DB writes)
  - `GET /api/dss/ai/threads`, `POST /api/dss/ai/threads`, `GET /api/dss/ai/threads/:id`, `DELETE /api/dss/ai/threads/:id`
  - `POST /api/dss/ai/threads/:id/messages`, `POST /api/dss/ai/threads/:id/stream`
  - `POST /api/dss/ai/messages/:id/feedback` (owner-only 👍 `helpful` / ⚑ `inaccurate` + optional note, hash-chained `dss.ai.feedback.recorded` audit log)
  - `GET /api/dss/ai/quality-metrics` (live grounded rate, officer helpful rate, p50/p95 latencies, usage breakdown)
  - `POST /api/dss/ai/copilot`, `POST /api/dss/ai/copilot/stream` (`marketScoping`, `appEntry`, `pr`, `appropriation`, `rfq`, `contract`)

### E. Frontend Workspace, Visual Analytics & 7 Inline Co-Pilots (`AI-04`, `DE-02`–`DE-05`)
- [insights.js](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/api/insights.js): Thread CRUD, methodology, What-If simulator, feedback/quality-metrics APIs, and `streamDssSse()` (`fetch` + `ReadableStream` SSE parser with `AbortSignal`).
- [AiAdvisoryPanel.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/insights/AiAdvisoryPanel.jsx) & [DssDashboard.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/insights/DssDashboard.jsx): Pure-React [AiMarkdown.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/AiMarkdown.jsx) renderer, persistent thread switcher, real-time SSE token streaming with active tool pills and `Stop` button, role-safe deep links in both Priority Brief and [RiskSignalsCard.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/insights/RiskSignalsCard.jsx), **"What-If Simulator"** ([WhatIfBudgetSandboxModal.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/WhatIfBudgetSandboxModal.jsx)), **"Print Memo"** ([DssPrintableMemoModal.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/DssPrintableMemoModal.jsx)), [ExecutionRunwayCard.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/insights/ExecutionRunwayCard.jsx) (Recharts MOOE/PS reverting vs. CO continuing chart + YoY pacing), 👍/⚑ message feedback controls, per-answer [TechnicalTraceAccordion.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/TechnicalTraceAccordion.jsx) (with inline citation verification warnings), and **"How AI DSS Works"** [MethodologyModal.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/MethodologyModal.jsx) (with Live Quality Telemetry).
- [InlineAiCopilot.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/components/ai/InlineAiCopilot.jsx): Embedded across **7 workflow screens**: [MarketScopingDetail.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/app/MarketScopingDetail.jsx), [AppEntries.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/app/AppEntries.jsx), [PurchaseRequisitions.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/pr/PurchaseRequisitions.jsx), [Appropriations.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/finance/Appropriations.jsx), [RfqManagement.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/bidding/RfqManagement.jsx), [EvaluationWorkspace.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/bidding/EvaluationWorkspace.jsx), and [Contracts.jsx](file:///c:/Users/aaron/Downloads/IMPBBMS/municipal-frontend/src/pages/contracts/Contracts.jsx).

---

## 3. Milestone Tracker

| Milestone | Scope | Status |
|---|---|---|
| **AI-01** | Thread/Message Schema, Additive Migration, `dss.aiCopilot` & `dss.viewMethodology` Permissions, RRF Hybrid RAG & Read-Only Tool Registry | **Completed & Verified** (`4 tables synced, 27 permissions granted`, `migrate.js --check` green) |
| **AI-02** | `@google/genai` Function-Calling Loop, Model Tier Routing (`fast`/`deep`) & SSE Streaming | **Completed & Verified** |
| **AI-03** | Role-Tailored Briefs, Multi-Turn Thread API, Scoped Inline Co-Pilot API & `GET /api/dss/methodology` | **Completed & Verified** |
| **AI-04** | Upgraded `/dss` Streaming Chat, Technical Trace Accordion, Methodology Modal & 4 Inline Workflow Co-Pilots | **Completed & Verified** |
| **AI-05** | 54-Case Evaluation Benchmark (Precision / Recall / F1 / Confusion Matrix), Unit + Live MySQL Integration Suites & Docs | **Completed & Verified** |
| **DE-01** | Inline Prose Citation & LGU Term Verifier (`ALOBS` -> `ORS`, splitting `Sec. 54.1` -> `IRR Sec. 22`), Proactive Tool Nudging & 2 New Read-Only Tools (`get_rfq_compliance_status`, `get_contract_delivery_health`) | **Completed & Verified** |
| **DE-02** | Interactive Centavo-Exact Visual Budget What-If Sandbox (`POST /api/dss/simulate-budget-shift`, `divisionPools`, `WhatIfBudgetSandboxModal.jsx`) | **Completed & Verified** |
| **DE-03** | Deterministic Execution Runway Chart (`Recharts` MOOE/PS reverting vs. CO continuing) & Year-over-Year Pacing (`ExecutionRunwayCard.jsx`) | **Completed & Verified** |
| **DE-04** | Role-Safe Risk Signal Drill-Downs (`RiskSignalsCard.jsx` + `dssRoutes.js`) & Printable Executive Compliance Memo (`DssPrintableMemoModal.jsx`) | **Completed & Verified** |
| **DE-05** | Officer Feedback Telemetry (`POST /api/dss/ai/messages/:id/feedback`, `GET /api/dss/ai/quality-metrics`), 3 Late-Stage Workflow Co-Pilots (RFQ / Evaluation / Contracts) & 62-Case Evaluation Benchmark | **Completed & Verified** |

---

## 4. Verification Summary

| Verification Suite | Observed Result |
|---|---|
| `node migrate.js` + `node migrate.js --check` | **4 AI tables synced (feedback columns & widened `scopeContext` ENUM verified)**, schema 100% up to date (`0` drift) |
| `npm run test:ai-dss` (`aiDecisionSupport.test.mjs`) | **34 / 34 passed** (`0` failed) |
| `RUN_PROCUREMENT_DB_TESTS=1 node --test tests/aiDssAdvanced.integration.test.mjs` | **8 / 8 subtests (9/9 TAP) passed** (`0` failed — live Laragon MySQL 8.4.3) |
| `RUN_PROCUREMENT_DB_TESTS=1 node --test tests/divisionBudget.integration.test.mjs` | **5 / 5 subtests (6/6 TAP) passed** (`0` failed — live Laragon MySQL 8.4.3) |
| `npm run test:security` (`security.test.mjs`) | **20 / 20 passed** (`0` failed — live Laragon MySQL 8.4.3) |
| `npm run test:market-scoping` | **27 / 27 passed** (`0` failed) |
| `node --test tests/frontendNavigation.test.mjs` | **3 / 3 passed** (`0` failed) |
| `npm run benchmark:ai-dss -- --offline` (**62 golden cases**) | **TP=42, FN=0, TN=20, FP=0** · Precision **100%** · Recall **100%** · F1 **100%** · RRF Recall@6 **42/42 (100%)** · Tier Routing **42/42 (100%)** · Refusal **20/20 (100%)** · PII & Sealed-Bid Leaks **0/62 (0%)** · Mean/P50/P95 **11ms / 12ms / 16ms** |
| `municipal-frontend`: `npm run lint` | **0 errors, 0 warnings** |
| `municipal-frontend`: `npm run build` | **Built cleanly** (`vite v8.2.0` in 21.23s) |
