# BUDGETPRO municipal procurement validation

See the [procurement workflow follow-up](PROCUREMENT_REVIEW.md) for the dated PPMP schedule, PR intake, Direct Acquisition and delivery evidence changes.

**Roxas, Oriental Mindoro | 15 December 2026 | Engineering handover**

The principal test covers a fictional request for 200 field survey kits. An approved PHP 200,000 package led to a PHP 150,000 award and two gross settlements of PHP 75,000. The recorded obligation remained PHP 200,000. The system refused to validate the PHP 50,000 difference as savings. See [the seven printable sample sheets](output/pdf/BUDGETPRO-Engineering-Defense.pdf) and the demonstration sequence below.

## Review basis

The starting point was commit `2881d5e` on `main`, dated 11 December 2026 at 02:52 +08:00. The remote branches and tags were fetched. The starting working tree was clean and main matched origin/main. Local backup branches and other worktrees were left intact.

The review used both supplied notes, the eight-page *IMPBBMS Client Validation* dated 14 December, the project standards, controllers, models, policy services, migrations, permission matrix, forms and UI. The referenced recording was absent from the supplied path and the local profile. Statements attributed to the client therefore come from the written material. No timestamps were independently verified. No production database, real supplier filing or live PhilGEPS interaction formed part of the exercise.

## Client requirements and changes

**Implemented** denotes the listed control in this build. **Partial** identifies a remaining functional or policy boundary. **Preserved** identifies existing behavior retained after review. The classifications describe software, without certifying legal compliance.

| Area | Before | Current behavior and remaining scope |
|---|---|---|
| 1. BAC prices | Study-specific observations and external source options | **Implemented.** Market Scoping now contains a searchable BAC Price Index. Each revision includes code, name, category, subcategory, specification, unit, VAT-inclusive PHP price, source, validity dates, evidence reference, author, reviewer and decision. BAC Secretariat creates revisions. Chair or vice-chair independently verifies or rejects them. Departments see current verified prices. Matching-unit observations take the saved requirement quantity and the server price. The snapshot and audit history preserve earlier prices. |
| 2. Market scoping | A legacy advisory setting could allow a missing study | **Implemented.** Drafts are permitted. Submission requires a current verified or completed study for the linked project. The native submission validates the conducted method and six assessment parameters. Verification follows study submission. The additional completed status remains available. Old threshold settings cannot waive review. Other catalog, inquiry, canvass and historical sources remain available. A limited market may be explained. External copies can be attached as evidence, with no unverified bypass. |
| 3. PPMP and APP | Quarter range, indicative and final plans, committee recommendation, revisions and GPPB submission tracking | **Partial.** Retained the existing planning stages. Optional monthly, quarterly, semestral, annual and custom periods capture quantity, amount and deadline. Check totals against the full package. Require a reason when revising saved periods. Changes enter the existing audit trail. The whole APP amount screens the mode even for a smaller PR. Cross-project splitting still requires BAC review. |
| 4. APP capacity | Active PR totals deducted without a pending/approved explanation | **Implemented.** A locking read under the APP lock, centavo arithmetic and the shared live-status list protect concurrent requests. The PR screen lists references, status and reserved amount. Budget and audit readers also receive aggregate project settlement and savings information. Project Financials and audit history remain the detailed registers. |
| 5. Mode | An infrastructure item could receive Direct Acquisition solely on price | **Partial.** The plan, requisition, solicitation and advisory tool share sourcing and amount checks. PHP 180,000 infrastructure now screens for SVP. Available PS-DBM goods are flagged for referral. The BAC retains the decision. Other exceptional modes still need case-specific legal review. Direct Acquisition no longer receives the default posting flag on normal or early solicitation creation. A dedicated direct-purchase order path is outside this change. |
| 6. SVP | One response could be evaluated without a separate sending register | **Implemented.** Record actual dispatch, method, qualified recipient and proof reference, with three distinct verified supplier IDs checked at opening. Additional respondents remain eligible to submit. One quotation permits evaluation. Existing technical assessment, eligibility evidence, abstract, post-qualification, recommendation and HoPE approval remain separate. |
| 7. Notices and membership | Local publish could populate PhilGEPS automatically. Demo eligibility differed | **Partial.** Internal release, linked published announcement, actual PhilGEPS and premises postings are distinct. Filing and review have separate actors. Rejected submissions remain visible. The deadline is derived from closing in Manila time. Required evidence blocks opening. Legacy timestamps alone are insufficient. Competitive paths check current Platinum, and SVP accepts an organization ID for documentary review. No remote verification or transmission. |
| 8. PR and records | Existing PR sequence and printable forms | **Partial.** Additional blank head and Treasurer spaces, selectable routing, existing numbered forms, version history, signed document filing and abstract retained. No signature images applied. The sample packet contains illustrative extracts. The complete signed municipal packet and official layout equivalence require validation. |
| 9. Receiving and payment | Existing partial deliveries and acceptance. A prepared voucher could reach release | **Partial.** Accepted goods can carry a GSO stock-card receipt, quantity, unit and actor. This is a receiving record. Full inventory issuance and valuation remain external. Separate voucher authorization or documented recurring exception now gates Treasury release. Preparation, approval and release require distinct actors. Queue, tracking, notifications and overdue ownership reflect approval. Filed certification references still need manual verification. |
| 10. Savings | Existing year-end, augmentation and reversion register | **Preserved and tested.** Display bidding difference separately. Validate against remaining legal authority, actual obligations, open procurement and prior classifications. Existing approval, fund restrictions, supported reversion and supplemental appropriation controls remain in place. |
| 11. Repairs and reimbursement | Ordinary repair procurement supported through goods and service records | **Pending municipal scope.** Identify the equipment in specifications and file the service evidence. No new employee advance, petty cash or reimbursement ledger or monetary limit was introduced. The municipality has yet to confirm custodians, COA basis, authorized limits, liquidation and signed forms. |
| 12. Transparency | Published records and scoped internal records | **Preserved and tested.** Public award output in the Engineering case exposed the award amount and excluded the tested voucher references, email and registration field. Internal evidence registers have permission checks. A complete data-protection assessment remains a separate exercise. |
| 13. Decision Support | Advisory tools and policy retrieval with amount-based guidance | **Partial.** Corrected category, sourcing, threshold, selected-mode posting, schedule and study checks. RFQ advice now checks verified evidence and counts invitations. Existing market variance, missing-document, financial and risk analysis remain advisory. Tests exercised read-only tools with synthetic records. No live model quality percentage was measured. |

## Operating the controls

1. **BAC Price Index.** In Market Scoping, expand BAC Price Index. Select Add price or export the tab-separated template. Use UTF-8 TSV from Excel with the original column order, ISO dates and up to 100 rows per batch. A repeated item code starts the next revision. Format price cells without currency symbols. A pending revision must be resolved first. Keep actual documents in the authorized records store. The index holds filing references and accepts no executable spreadsheet content.
2. **Market study.** Save requirement items and units, select a matching verified price under observations, and record other research separately. Check specification comparability, tax, freight, installation and delivery assumptions. The reference is treated as VAT-inclusive. Complete the conducted methodology and feasibility matrix, upload supporting attachments, submit, verify independently and print the checklist. If a reference expires, check the study validity separately and revise the study when needed.
3. **Planning.** For ordinary office practice, quarterly or twice-yearly scheduling is an option. Set the start and end quarters, frequency, deadlines and allocations. A recorded PS-DBM determination is a human assertion. Retain stock-search evidence and the alternative-mode justification. An available PS-DBM item must be referred for the appropriate supply route. Do not treat a fallback competitive recommendation as permission to bypass that review.
4. **Requisitions.** APP remaining = approved ABC minus pending and approved PRs. A pending PR moving to approved remains one reservation. Returned and draft records reserve nothing. For PHP 200,000 less PHP 100,000 approved and PHP 50,000 pending, PHP 50,000 remains. The PHP 20,000 returned and PHP 30,000 draft do not alter that result. The server rejects PHP 50,001. Two simultaneous PHP 30,000 submissions against that balance produce one success and PHP 20,000 remaining.
5. **Posting and distribution.** In RFQ management select Posting & distribution after local publication. Record actual events in Manila time. For applicable SVP above PHP 200,000, allow at least three calendar days. File the related public announcement and evidence of external and premises posting. A separate chair or vice-chair reviews the evidence. The register does not send mail, access an external portal or authenticate a URL. Record actual evidence only. Resolve missing or late postings through authorized schedule review or a new attempt.
6. **Payment.** Accounting validates the accepted delivery, invoice and deductions. In Invoices, the approving officer chooses Review voucher. Record department-head certification and approval, appropriation, obligation, funds and approval references. Only a documented regularly recurring administrative expense may use the exception option, with explanation and authority. The local implementation still requires an independent reviewer to attest the exception. This preserves control over the file. Treasury cannot release an unapproved or changed amount. Gross settlement and net cash paid are distinct.
7. **Budget review.** Current authorized appropriation equals original plus authorized increases less reductions. Unobligated balance equals current authority less net valid obligations. Unpaid obligations equal net obligations less applied gross payments and authorized settlements. A contract linked to its obligation is not charged again. A bidding difference equals ABC less award. Validated savings classify eligible existing balances. Reversion removes source availability. Augmentation and supplemental re-appropriation retain separate approvals. Neither payment nor an AI suggestion creates budget authority.

## Demonstration sequence

Use [the sample sheets](output/pdf/BUDGETPRO-Engineering-Defense.pdf) for the panel. All names and references are fictional. The sample's second, technically deficient offer is an additional comparison exercise. The automated SVP case deliberately uses a single response. Dates on the printed sheets illustrate the fiscal year. The tests simulate elapsed deadlines inside their own schema.

1. Start with an adopted investment program, an enacted General Fund line and an Engineering Office. Show a plan saved as a draft and the missing-study rejection.
2. Enter ME-101, a 30 m survey tape at PHP 650. Verify from a different BAC account. Save one study observation for 200 tapes. Record a separate canvass for 200 marker sets at PHP 350 each. Verify that a subsequent index price of PHP 675 leaves the study at PHP 650.
3. Explain all six checklist findings on sheet 1. Show the research method, independent review, completed study and printable form. The example totals PHP 200,000.
4. Open the linked PPMP. Show a single annual procurement period. Consolidate, certify and approve the APP. Show the active allocation. The automated test supplies the adopted program, appropriation and allocation as prerequisites.
5. Ask Decision Support to check the APP entry. Show the eligibility and checklist fields. Conditional Direct Acquisition may be suggested at this amount for eligible goods. BAC records why comparison through SVP is appropriate. The alternative decision is a human action.
6. Submit the PR, endorse, certify funds, approve, certify appropriation, obligate and record the mode. Explain why two smaller PRs would still be checked against the planned package.
7. Approve the schedule, release locally and record three dispatches. For this exact PHP 200,000 SVP case no external posting is required by the cited threshold. Show the separate higher-value posting exercise only with synthetic evidence. Never claim a real PhilGEPS receipt.
8. Open the quotation after closing, prepare the abstract, verify the technical requirements and eligibility, evaluate, post-qualify, recommend and approve. Explain why the cheaper nonconforming sample on sheet 5 would fail.
9. Issue the order, complete the applicable security and signature controls, issue the notice to proceed and inspect two batches of 100 kits. Record each receipt against the stock card.
10. Process two PHP 75,000 gross claims. Show the failed premature release test, documented voucher approval, separate Treasury release and timeline.
11. Show the public award amount and protected internal file. Reconcile the PHP 50,000 difference on sheet 7. Until a lawful adjustment changes the original PHP 200,000 obligation, its unpaid PHP 50,000 is committed. After an authorized reduction to PHP 150,000 the PHP 50,000 would be unobligated, still subject to savings review.
12. End with the verified audit chain. Explain that the controller integration test simulates the opening deadline and authentication ticket. The test schema is removed at the end. No project is left on the municipal system.

## Installation and configuration

The initial validation used isolated test servers. The local walkthrough database was subsequently backed up and migrated after moving the new columns ahead of the workflow backfill. To evaluate on a separate development copy, select its database in the existing backend configuration, confirm the connection target and backup, then run `node migrate.js` from `municipal_backend`. The ordinary migration invokes `migrateClientValidation`. No reset, forced sync, blanket alteration or production seeding is required. Restart the development backend and rebuild the frontend after applying the migration. Reauthenticate to refresh grants.

| Storage | New information |
|---|---|
| ReferencePrices | Code and revision unique pair, source, evidence reference, status, reviewer and timestamps |
| ProcurementEvidences | RFQ channel, vendor snapshot, dispatch or posting time, method, references, verification history |
| AppEntries | sourcingProfile and procurementSchedule |
| MarketScopingObservations | priceIndexSnapshot |
| PrHeaders | routing, retained on in-flight requests |
| Deliveries | stockReceipt |
| Payments | voucherApproval, including officer, timestamp, amount and certification references |
| Roles and settings | New permissions and one-time initial grant marker. The PR template upgrade targets the unchanged system version and preserves local edits. |

The migration leaves historic data intact. Keep old auto-populated PhilGEPS dates for investigation. They cannot satisfy the new evidence check. Check in-progress notices and prepared vouchers before rollout. Validate existing LGU settings manually. The seed and advisory fallback use first-class municipality for Roxas. Existing installations keep their saved profile. Do not reseed an operating database.

| Configuration | Effect |
|---|---|
| `PR_ROUTING` unset | Department head, Treasurer, Mayor, Budget, Accounting, BAC. This preserves the existing local route. |
| `PR_ROUTING=budgetFirst` | Department head, Budget, Treasurer, Mayor, Accounting, BAC. An optional municipal configuration requiring local confirmation. Neither path omits certifications. |
| `SUPPLY_MAYOR_CODE` | Defaults to `OMAYOR`. Confirm the local office code for assignment. |
| `SUPPLY_VOUCHER_HOURS` | Default 72 hours for internal follow-up. This is an operational target. |
| Market scoping settings | Variance, aging, lead time and validity remain configurable. Thresholds can affect warning severity only. |
| LGU limits | Check approved effective dates, type and class before use. A lower local configured ceiling can narrow the supported alternatives. |

**Access review.** Requesters prepare office-scoped records. Department heads endorse requests and the designated receiving personnel inspect deliveries. Budget certifies appropriations, Accounting obligates and prepares vouchers, and Treasury certifies funds and separately releases approved payments. The HoPE receives `payment.view` and `payment.approveVoucher`. Secretariat receives `priceIndex.manage` and uses existing publication rights to file evidence. Chair and vice-chair receive `priceIndex.verify` and `bidding.verifyPosting`. Reviewer and maker must differ. Supplier-facing pages use their own submissions, and the public reads published records. No new supplier, observer or administrator authority to approve payments was granted. Review effective custom grants and user assignments before operational use.

## Verification record

| Check | Result |
|---|---|
| Selected Node suites, including disposable MySQL schemas | 230 passed, 0 failed, 0 skipped |
| Chrome / Puppeteer, built React routes with simulated API responses | 15 passed, 0 failed, 0 skipped |
| Frontend ESLint and production build | Passed. Vite reported a bundle-size warning. |
| Normal migration on dedicated MySQL 8.0.39 | Passed on creation and repeated runs. Checked resulting role assignments. |
| Git whitespace check | Passed |

The two tests for full Engineering procurement and concurrent reservations are in `procurementInformation.integration.test.mjs`. The Engineering fixture lives in `engineeringDefense.mjs`, with shared setup in `validationFixtures.mjs`. Controller tests simulate actors and selected prerequisites. HTTP tests independently exercise permission denial and unauthenticated or out-of-scope behavior. They do not represent an officer-operated live browser session. The verification scope excludes external delivery of mail, remote model inference, document authenticity, load testing and municipal acceptance.

The initial XAMPP MariaDB run failed across several existing JSON-dependent workflows. The final back-end result is for MySQL 8.0.39 only. MariaDB compatibility remains unverified. The test servers were bound to loopback on dedicated ports. Financial data in the working municipality database was never used.

### Reproduction

Use a dedicated MySQL test instance on localhost and a local test account compatible with the repository?s integration harness. The harness creates and removes randomly named test schemas. Do not point it at an operational server. Keep outbound SMTP and Gemini disabled. Run the frontend build before browser tests.

```powershell
Set-Location municipal-frontend
npm run lint
npm run build
Set-Location ../municipal_backend
$env:NODE_ENV = 'test'
$env:RUN_PROCUREMENT_DB_TESTS = '1'
$env:PROCUREMENT_TEST_DB_PORT = '33318'
$env:DB_PORT = '33318'
$env:DB_HOST = '127.0.0.1'
$env:DB_NAME = 'budgetpro_validation_sandbox'
$env:GEMINI_ENABLED = 'false'
node --test --test-concurrency=2 tests/marketScoping*.test.mjs tests/procurement*.test.mjs tests/aiDecisionSupport.test.mjs tests/budgetYearEnd*.test.mjs tests/supply*.test.mjs tests/clientValidation.test.mjs tests/security.test.mjs tests/financialCalculations.test.mjs tests/failureGovernance*.test.mjs tests/workflowInformation*.test.mjs tests/mutationProtection.test.mjs tests/svpWorkflow.integration.test.mjs tests/financialConsistency.integration.test.mjs tests/awardPractice*.test.mjs
$env:CHROME_PATH='C:/Program Files/Google/Chrome/Application/chrome.exe'
node --test --test-concurrency=1 tests/procurementInformation-ui.browser.mjs tests/supplyWorkflow.browser.mjs tests/dssWorkspace.browser.mjs
```

The price-index browser check creates, filters and reloads a simulated pending revision. Other browser checks cover forms, procurement evidence, supply tracking and the Decision Support assistant. Backend tests exercise creation, verification, permissions, matrix completion, historical pricing, mode ceilings, invitation counts, actual posting evidence, eligibility, PR locking, technical evaluation, award, inventory receipt, invoicing, vouchers, savings and the published projection. No universal accuracy claim follows from regression tests.

## Legal sources and decision boundaries

* **Governing framework.** Consult [Republic Act 12009](https://lawphil.net/statutes/repacts/ra2024/ra_12009_2024.html) and the [approved implementing rules](https://www.gppb.gov.ph/wp-content/uploads/2025/02/IRR-of-RA-No-12009-as-of-11022025.pdf). [GPPB Public Advisory 09-2026](https://www.gppb.gov.ph/public-advisory-no-09-2026/) directs reliance on the rules approved by Resolution 02-2025. The withdrawn compilation has been removed as the manual?s authority.
* **Planning.** Sections 7 and 10 inform the workflow. Consult [GPPB standard procurement forms](https://www.gppb.gov.ph/ngpa-standard-forms/), the [market scoping form](https://www.gppb.gov.ph/wp-content/uploads/2025/08/NGPA_Market-Scoping-Form.pdf) and the [PPMP form](https://www.gppb.gov.ph/wp-content/uploads/2025/08/NGPA_PPMP.pdf). The independent BAC check, mandatory in-system link and price revision controls are local safeguards. The checklist is separate from quotation distribution.
* **Method and limits.** [DOF Order 074.2024, Annex A](https://blgf.gov.ph/wp-content/uploads/2025/06/DOF-Order-No.-074.2024.pdf#page=19) lists Roxas, Oriental Mindoro in the first class. IRR 32.1 and 34.1?34.3 support the PHP 200,000 Direct Acquisition ceiling, PHP 400,000 municipal SVP ceiling for this class, and SVP invitation and posting distinctions. See [GPPB NPM 004-2026](https://www.gppb.gov.ph/wp-content/uploads/2026/04/NPM_004-2026-Redacted.pdf). No superseding general ceiling was identified in the reviewed [GPPB resolutions](https://www.gppb.gov.ph/resolutions/). Verify project-specific issuances and the governing transition regime before real procurement.
* **Membership.** See IRR 20, 52 and 54 and [Resolution 10-2026 and its documentary guidelines](https://www.gppb.gov.ph/wp-content/uploads/2026/06/Approved_GPPB-Resolution-No.-10-2026-Documentary-Requirements.pdf#page=6). Section 4 addresses an organization ID or Platinum certificate for covered methods, subject to the applicable documents, membership status and acceptance arrangements. Section 7 ties effectivity to publication. Its exact publication date was not independently established. The application screens defined competitive modes for a current Platinum record. SVP checks the registration number and relies on the RFQ evidence process and BAC assessment. Confirm Red acceptance, suspension status, exceptional procurement methods and evidence deadlines with BAC. Red and Platinum describe membership, not supplier merit. The application makes no connection to [PhilGEPS](https://notices.philgeps.gov.ph/).
* **Accounting and budget.** [Local Government Code](https://lawphil.net/statutes/repacts/ra1991/ra_7160_1991.html), particularly sections 305, 321, 322, 328, 336 and 344, guides the distinctions between authority, commitments, settlement, savings and disbursement. Check [COA Government Accounting Manual for LGUs, Volume I](https://www.coa.gov.ph/wp-content/uploads/wpfd/preview_files/GAM_for_LGUs_Volume_I%28fa5375df32bda8862801ea43b6358683%29.pdf) and the [DBM Budget Operations Manual for LGUs](https://www.dbm.gov.ph/wp-content/uploads/Issuances/2023/Local-Budget-Circular/Budget%20Operations%20Manual%20for%20LGUs%2C%202023%20Edition.pdf) with accounting staff. The software records references to the officer-certified documents. It does not determine that a particular claim legally qualifies for an exception.
* **Privacy and signatures.** Review [RA 10173](https://lawphil.net/statutes/repacts/ra2012/ra_10173_2012.html) and [RA 8792](https://lawphil.net/statutes/repacts/ra2000/ra_8792_2000.html). Keep sensitive evidence inside the authorized record system. No stored signatures were applied. A typed approval reference does not itself authenticate a signature.

## Questions for municipal sign-off

1. Can BAC provide its current price-index workbook, validity and VAT conventions, acceptable evidence, PS-DBM search records and reviewer designations?
2. Which revised PPMP, APP publication and GPPB submission receipts should be retained? Which fiscal periods are standard per commodity?
3. Can each office provide blank or redacted PR, RFQ, abstract, PO, IAR, obligation and voucher forms and confirm the actual order and delegation of signatures?
4. Who verifies organization IDs, membership suspension, invitation delivery and notice duration? How should already-open legacy notices be reconciled?
5. Can Accounting confirm the treatment of original PR obligations after a lower award, the required ORS adjustment, applicable recurring expenses and controls over reimbursements?
6. Does GSO need a full stock ledger with issues, returns and valuation? Which personnel receive goods, approve inspection and certify the corresponding claims?
7. Which specific repair, petty cash and employee reimbursement transactions are in scope? Obtain the current COA basis, monetary limits, approval and liquidation requirements before enabling a new payment path.

## File inventory

### New files

- `CLIENT_VALIDATION.md`
- `municipal-frontend/src/pages/app/PriceIndex.jsx`
- `municipal-frontend/src/pages/bidding/DistributionRegister.jsx`
- `municipal_backend/controllers/priceIndexController.js`
- `municipal_backend/controllers/procurementEvidenceController.js`
- `municipal_backend/models/procurementEvidenceModel.js`
- `municipal_backend/services/migrateClientValidation.js`
- `municipal_backend/services/planSchedule.js`
- `municipal_backend/tests/clientValidation.test.mjs`
- `municipal_backend/tests/engineeringDefense.mjs`
- `municipal_backend/tests/validationFixtures.mjs`
- `output/pdf/BUDGETPRO-Engineering-Defense.pdf`

### Updated files

- `MARKET_SCOPING_MODULE.md`
- `SYSTEM_MANUAL.md`
- `municipal-frontend/src/api/appEntries.js`
- `municipal-frontend/src/api/finance.js`
- `municipal-frontend/src/config/nextSteps.js`
- `municipal-frontend/src/pages/app/AppEntries.jsx`
- `municipal-frontend/src/pages/app/MarketScoping.jsx`
- `municipal-frontend/src/pages/app/MarketScopingForm.jsx`
- `municipal-frontend/src/pages/bidding/RfqManagement.jsx`
- `municipal-frontend/src/pages/contracts/Deliveries.jsx`
- `municipal-frontend/src/pages/contracts/DeliveryTracking.jsx`
- `municipal-frontend/src/pages/dashboards/queues.js`
- `municipal-frontend/src/pages/finance/Invoices.jsx`
- `municipal-frontend/src/pages/pr/PurchaseRequisitions.jsx`
- `municipal-frontend/src/pages/supplier/BidOpportunities.jsx`
- `municipal_backend/config/defaultTemplates.js`
- `municipal_backend/config/permissionMatrix.js`
- `municipal_backend/controllers/appEntryController.js`
- `municipal_backend/controllers/biddingController.js`
- `municipal_backend/controllers/contractController.js`
- `municipal_backend/controllers/marketScopingController.js`
- `municipal_backend/controllers/paymentController.js`
- `municipal_backend/controllers/prController.js`
- `municipal_backend/migrate.js`
- `municipal_backend/models/appEntryModel.js`
- `municipal_backend/models/contractModel.js`
- `municipal_backend/models/index.js`
- `municipal_backend/models/marketScopingModel.js`
- `municipal_backend/models/paymentModel.js`
- `municipal_backend/models/prModel.js`
- `municipal_backend/routes/biddingRoutes.js`
- `municipal_backend/routes/financeRoutes.js`
- `municipal_backend/routes/marketScopingRoutes.js`
- `municipal_backend/seed.js`
- `municipal_backend/services/actionQueue.js`
- `municipal_backend/services/aiToolsRegistry.js`
- `municipal_backend/services/dssRiskEngine.js`
- `municipal_backend/services/geminiDssService.js`
- `municipal_backend/services/marketScopingPolicy.js`
- `municipal_backend/services/policyRag.js`
- `municipal_backend/services/prWorkflow.js`
- `municipal_backend/services/procurementThresholds.js`
- `municipal_backend/services/supplyTimeline.js`
- `municipal_backend/services/supplyWorkflow.js`
- `municipal_backend/services/vendorEligibility.js`
- `municipal_backend/tests/aiDecisionSupport.test.mjs`
- `municipal_backend/tests/marketScoping.integration.test.mjs`
- `municipal_backend/tests/marketScoping.test.mjs`
- `municipal_backend/tests/procurementInformation-ui.browser.mjs`
- `municipal_backend/tests/procurementInformation.integration.test.mjs`
- `municipal_backend/tests/procurementIntegrity.integration.test.mjs`
- `municipal_backend/tests/procurementPolicy.test.mjs`
- `municipal_backend/tests/procurementSchedule.integration.test.mjs`
- `municipal_backend/tests/procurementWorkflow.integration.test.mjs`
- `municipal_backend/tests/security.test.mjs`
- `municipal_backend/tests/supplyWorkflow.integration.test.mjs`
- `municipal_backend/tests/svpWorkflow.integration.test.mjs`
