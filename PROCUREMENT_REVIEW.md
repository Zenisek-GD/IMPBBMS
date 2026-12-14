# BUDGETPRO procurement workflow review

Reviewed on 15 December 2026 against the municipal process described in Procurement.docx and Procurement.1.docx. The interview describes Bongabong. Confirm the proposed local operating procedures with the Roxas BAC, General Services Office and accounting personnel before adoption.

## Follow one purchase

| Where | Officer and action | Result |
| --- | --- | --- |
| Procurement plans | The end user selects an expense group, frequency, dated procurement periods, quantities, amounts and any extra PR documents. | The final PPMP needs a schedule within the target quarters. Periods must reconcile to the whole approved budget. The PR cutoff defaults to 14 days before procurement and can be set up to 21 days before. |
| Market Scoping | For each listed item, link a BAC indexed price or enter a market observation. Supply specifications or an image. In a multi-item study, put the exact item name in the image description. | An indexed price can supply the benchmark without entering a duplicate canvass. The verified study remains linked by reference, ID and version. |
| APP approval | The BAC, Budget Office and approving authority use the existing consolidation, certification and approval actions. | The approved plan shows the schedule and document list. Changes go through the existing revision or amendment process. |
| Purchase requisitions | Choose the final plan and procurement date. Save a draft and open its details to upload any additional required files. Use generic specifications. | On submission the server checks Manila dates, the period balance and total remaining APP balance. Earlier submission is allowed. A missed cutoff requires formal rescheduling. |
| BAC pre-check | The Secretariat checks the scoping copy, documents and technical specifications, assigns the canvasser for SVP and records the signed check reference or returns the PR with a reason. | The department head cannot endorse the new PR until checked. A returned PR must pass review again. The existing certification, authorization, ORS and mode determination steps follow. |
| Small Value Procurement | The designated canvasser records invitations and proof for three different verified suppliers with recorded PhilGEPS information. | The existing opening, evaluation and award checks still apply. Invitations and responsive quotations are counted separately. |
| Contracts | After signing, the Secretariat opens **GSO handover** on the active order. File the signed PR and PO or contract. For SVP include the canvass set, signed abstract and signed award acceptance. Other solicited modes use their award records. | GSO receives the internal documents. Award acceptance and physical delivery acceptance are separate records. |
| Deliveries | GSO compares the proof against the order. For goods, enter quantities received in this batch and upload a distinct JPEG or PNG per delivered PR line. | Acceptance checks prior batches and the final quantities. Supplier invoicing follows acceptance. Photographs are internal and cannot be replaced by a supplier upload. |
| Direct Acquisition | After BAC determines the mode, the HoPE records the source, authority, eligibility basis and settlement route in PR details. The requesting office head uploads proof of purchase and records payee, date, amount and acceptance. | One receipt-based claim goes to Accounting without a synthetic solicitation, abstract, PO or delivery. A returned claim reuses the invoice. Normal voucher approval and Treasury release apply. |
| Invoices and year-end balances | Accounting enters assessed deductions and a reference. A separate officer reviews the voucher, then Treasury records release. | The released gross payment follows the original PR and ORS. A partial payment does not restore the remaining obligation to the available budget. |

## Deployment and local decisions

* Run the standard additive migration from municipal_backend with **node migrate.js** before restarting the API. Rebuild municipal-frontend with **npm run build**. Back up the target first. Existing approved records retain their workflow. Revised and newly submitted final plans use the new requirements.
* The migration adds schedule references and reminder history to AppEntry, planned date, review packet and direct purchase data to PrHeader, technical exceptions to PrLineItem, and PR, fiscal year and claim data to Invoice. Existing Document, Delivery.stockReceipt, Payment, Notification and audit records are reused.
* The Node deadline job checks hourly. It notifies the plan creator and designated department head once in the seven days leading up to the cutoff and once on the cutoff date for periods with remaining amounts. Ensure the job is running. Worker-only deployments need a scheduled invocation of sendPrReminders.
* Set **FOOD_SUPPLY_DEPARTMENTS** to comma-separated approved parent department codes if the municipality restricts food supplies. An empty value applies no office restriction. **SUPPLY_OFFICE_CODE** defaults to GSO. Its active office or division personnel need delivery.report. Check office codes, assignments, signatories, procurement dates and document lists with Roxas.
* The files and check references are evidence for human review. The application does not authenticate handwritten signatures, infer every brand, verify stock from pixels or query PhilGEPS. Staff must verify technical necessity, source records, supplier credentials, receipts and duplicate claims across separate purchases.
* The schedule lead time, office restrictions, signed attachments and photo requirements are local controls. The proposed receipt route supports one reimbursement or petty cash replenishment per PR. Confirm eligible items, delegated authority, COA rules, cash limits and tax treatment before use. It does not issue a cash advance or send funds.
* The [GPPB implementing rules for RA 12009](https://www.gppb.gov.ph/wp-content/uploads/2025/02/IRR-of-RA-No-12009-as-of-11022025.pdf) inform planning and scoping (sections 7 and 10), technical references (11.2), Direct Acquisition (32) and SVP (34). Retain the approved procurement category and method rules. A low quotation alone does not establish eligibility. Ink and cartridges have no automatic brand exception.

## Review with test accounts

Use a test database. Keep outbound mail and external posting disabled. Start with a department requester, then use separate Secretariat, department head, Treasury, HoPE, Budget, Accounting and BAC accounts. For a delivery, use an authorized Supply Office account.

1. Save a two-period plan, enter a deadline 13 days before procurement and submit. Expect a lead-time error. Choose a valid date and complete scoping. Submit, consolidate, certify and approve.
2. Try submitting a PR against an expired date and another above the period budget. Both should be refused. File a valid PR and try endorsing it before intake. Record a BAC return, correct the record and resubmit for a fresh check.
3. Complete the ordinary approval chain. For SVP, confirm a different canvasser and a supplier without a recorded PhilGEPS registration cannot record a qualifying invitation.
4. Use the signed order handover. Try acceptance before filing the required documents and again without a photo. Then record two partial batches that reconcile to the PR. Check the invoice and payment history.
5. On a separate eligible Direct Acquisition plan, have the approving official authorize a purchase. Verify that a claim without proof or above the ORS is blocked. Return a claim for correction and confirm the invoice number stays the same. After voucher approval and release, verify the original project ledger reflects the payment once.

The automated scenarios use synthetic data and test file contents. They exercise the application controls and do not establish the authenticity of a real invoice, photo, signature or PhilGEPS registration.
