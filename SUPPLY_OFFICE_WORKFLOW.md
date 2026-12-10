# Supply Office workflow

A reported delivery or service completion is the Supply Office record. The system keeps its contract, procurement reference, original delivery or completion reference, supporting documents, and inspection decision together on the existing Delivery record. Each partial report is tracked separately. Supply Office staff record the inspection result and the accepted value for a partial report. Service completions follow the same review and acceptance process without stock quantities.

Reusing the same delivery or completion reference on the same contract returns the existing report when its details match. Reports without an external reference still use the application's existing request-retry protection. Physical processing ends at inspection and acceptance in the current workflow. Tracking continues through invoicing and payment.

Inspection and acceptance remain under the existing `delivery.report` permission. Initial in-app notices go to active users with that permission in the configured Supply Office or its divisions. The transaction details show the current office, responsible officer when one is eligible, and the documented history from the award and contract through delivery, invoicing, and payment. Older records use reliable stored dates and audit entries where available. A stage with no known start date has no calculated deadline.

## Internal turnaround targets

The scheduler measures elapsed hours. These targets are operational settings rather than statutory deadlines. Contract due dates and existing procurement rules continue to apply independently.

| Stage | Default | Setting | Recipients |
| --- | ---: | --- | --- |
| Inspection and acceptance | 72 hours | `SUPPLY_INSPECTION_HOURS` | Eligible Supply Office personnel |
| Submit an invoice | 120 hours | `SUPPLY_INVOICE_HOURS` | Supplier account for the contract |
| Correct a returned invoice | 120 hours | `SUPPLY_CORRECTION_HOURS` | Supplier account for the contract |
| Invoice certification | 72 hours | `SUPPLY_CERTIFICATION_HOURS` | Eligible Accounting personnel |
| Payment release | 72 hours | `SUPPLY_RELEASE_HOURS` | Eligible Treasury personnel |

The inspection timer starts when the report enters the queue. Invoice submission uses the acceptance date. A correction uses the recorded return event. Certification uses the latest submission date, and release uses the voucher preparation date.

`SUPPLY_OFFICE_CODE`, `SUPPLY_ACCOUNTING_CODE`, and `SUPPLY_TREASURY_CODE` default to `GSO`, `ACCTG`, and `TREAS`. Assign the existing workflow permission to active personnel in the configured offices. Accounting and Treasury recipients also need `payment.view`. The worker checks the current permission and account status before sending.

## Migration and email setup

1. Run `npm run migrate` in `municipal_backend`. The additive migration adds the report classification, reference, and partial indicator to existing deliveries. Model sync creates the email outbox and the unique contract and delivery-reference index. Re-running the migration preserves existing records.
2. Set `FRONTEND_ORIGIN` to the authenticated application URL. For production, use HTTPS. Configure the existing SMTP settings in `municipal_backend/.env.example` and confirm that the deployment runtime can reach the configured SMTP server.
3. Enable real workflow email with `SUPPLY_ALERT_EMAIL_ENABLED=true` after validating a sandbox transport. Without that setting, overdue detection and in-app notifications still run, and outgoing email records remain queued while the stage is open.

The Node backend checks every five minutes. The Cloudflare deployment uses its existing 30-minute scheduled trigger. The initial alert is recorded once per recipient and stage. `SUPPLY_ALERT_REMINDER_HOURS` defaults to 48 hours. Set it to zero to disable reminders. Advancing the workflow resolves the old alert and cancels unsent reminders. Rejected or closed transactions receive no further alerts for that stage.

The email outbox records queued, retry, sent, failed, uncertain, and cancelled states. Explicit temporary failures retry with backoff up to five attempts. The system records a send only after the SMTP provider confirms acceptance. If acceptance is uncertain, it records that outcome and avoids automatically replaying the same interval. SMTP acceptance confirms handoff to the provider.
