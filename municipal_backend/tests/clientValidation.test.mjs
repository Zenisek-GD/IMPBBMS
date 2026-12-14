import test from "node:test";
import assert from "node:assert/strict";
import { suggestProcurementMode, procurementAmountError } from "../services/procurementThresholds.js";
import { scheduleError } from "../services/planSchedule.js";
import { evidenceIssues } from "../controllers/procurementEvidenceController.js";
import { voucherRecord, assertVoucherRelease } from "../controllers/paymentController.js";
import { documentedVoucher } from "./validationFixtures.mjs";
import { checkVendorEligibility } from "../services/vendorEligibility.js";
import { ROLE_PERMISSIONS } from "../config/permissionMatrix.js";
import { priceFields } from "../controllers/priceIndexController.js";

const lgu = { lguType: "municipality", incomeClass: "1st" };
test("mode screening checks category, sourcing and centavo boundaries", () => {
  const mode = (amount, category, profile) => suggestProcurementMode(amount, lgu, category, profile).suggested;
  assert.equal(mode(180000, "infrastructure"), "smallValueProcurement");
  assert.ok(procurementAmountError(180000, "directAcquisition", lgu, "infrastructure"));
  assert.equal(mode(180000, "consulting"), "smallValueProcurement");
  assert.equal(mode(180000, "goods"), "competitiveBidding");
  assert.equal(mode(180000, "goods", "available"), "competitiveBidding");
  assert.equal(mode(200000, "goods", "nonCse"), "directAcquisition");
  assert.equal(mode(200000.01, "goods", "unavailable"), "smallValueProcurement");
  assert.equal(mode(400000, "goods", "nonCse"), "smallValueProcurement");
  assert.equal(mode(400000.01, "goods", "nonCse"), "competitiveBidding");
});
test("price references require complete support, real dates and exact monetary precision", () => {
  const row = {
    code: "abc",
    name: "Paper",
    category: "Office",
    specifications: "A4",
    unit: "ream",
    source: "Filed list",
    unitPrice: 220.01,
    effective: "2026-01-01",
    validUntil: "2026-03-01",
    evidence: "Memo 01",
  };
  assert.equal(priceFields(row).code, "ABC");
  for (const attrs of [
    { evidence: "" },
    { unitPrice: 0.001 },
    { validUntil: "2026-02-30" },
    { effective: "2026-05-01" },
  ])
    assert.throws(() => priceFields({ ...row, ...attrs }));
});
test("schedules reconcile centavos and periods, with reasons for changes", () => {
  const schedule = {
    frequency: "semestral",
    periods: [
      { deadline: "2026-01-14", quantity: 1, amount: 0.1 },
      { deadline: "2026-09-01", quantity: 2, amount: 0.2 },
    ],
  };
  const plan = {
    fiscalYear: 2026,
    abc: 0.3,
    quantity: 3,
    targetStartQuarter: "Q1",
    targetCompletionQuarter: "Q4",
    procurementSchedule: schedule,
  };
  assert.equal(scheduleError(plan), null);
  assert.match(scheduleError({ ...plan, abc: 0.31 }), /totals/);
  assert.match(scheduleError(plan, { ...schedule, frequency: "custom" }), /reason/);
  schedule.periods[1].deadline = "2026-04-30";
  assert.match(scheduleError(plan), /duplicate/);
});
test("three distinct SVP recipients and timely verified postings are independent of responses", () => {
  const rfq = { mode: { key: "smallValueProcurement" }, closingDate: "2026-10-10", postingRequired: false };
  const records = [1, 1, 2].map((vendorId) => ({
    channel: "invitation",
    status: "recorded",
    vendorId,
    eventAt: "2026-10-02",
  }));
  assert.equal(evidenceIssues(rfq, records).length, 1);
  records[1].vendorId = 3;
  assert.deepEqual(evidenceIssues(rfq, records), []);
  rfq.postingRequired = true;
  assert.equal(evidenceIssues(rfq, records).length, 3);
  for (const channel of ["philgeps", "premises"])
    records.push({ channel, status: "verified", eventAt: "2026-10-07" });
  assert.deepEqual(evidenceIssues(rfq, records, "2026-10-07"), []);
  records.at(-1).eventAt = "2026-10-08";
  assert.equal(evidenceIssues(rfq, records, "2026-10-07").length, 1);
});
test("Red is not Platinum for competitive bidding, SVP evidence remains a separate review", () => {
  const vendor = {
    registrationStatus: "verified",
    philgepsMembership: "red",
    philgepsRegistrationNo: "SIM-ORG-ID",
  };
  assert.equal(checkVendorEligibility(vendor, { modeKey: "competitiveBidding" }).eligible, false);
  assert.equal(checkVendorEligibility(vendor, { modeKey: "smallValueProcurement" }).eligible, true);
});
test("voucher separation and documented recurring exceptions", () => {
  const payment = { grossAmount: 1000, amount: 950, preparedById: 1, status: "prepared" };
  const body = { ...documentedVoucher, basis: "recurring" };
  assert.throws(() => voucherRecord(payment, 2, body), /exceptionReason/);
  assert.throws(() => voucherRecord(payment, 1, documentedVoucher), /preparer/);
  payment.voucherApproval = voucherRecord(payment, 2, {
    ...body,
    exceptionReason: "Regular metered lighting account",
  });
  assert.throws(() => assertVoucherRelease(payment, 2), /separate/);
  assertVoucherRelease(payment, 3);
  assert.throws(() => assertVoucherRelease({ ...payment, amount: 960 }, 3), /approval/);
  assert.ok(ROLE_PERMISSIONS.hope.includes("payment.approveVoucher"));
  for (const role of ["municipalTreasurer", "vendor", "municipalAccountant", "departmentRequester"])
    assert.ok(!ROLE_PERMISSIONS[role].includes("payment.approveVoucher"));
});

test("both routing profiles require all certification actors before obligation", async () => {
  const { evaluateTransition } = await import("../services/prWorkflow.js");
  for (const [routing, order] of [
    ["standard", ["certifyCash", "approve", "certify"]],
    ["budgetFirst", ["certify", "certifyCash", "approve"]],
  ]) {
    let currentStatus = "draft";
    for (const action of ["submit", "endorse", ...order]) {
      const result = evaluateTransition({ currentStatus, action, routing });
      assert.equal(result.ok, true);
      currentStatus = result.to;
    }
    assert.equal(currentStatus, "pendingAccountantObligation");
  }
});

test("legacy advisory setting cannot authorize a mismatched checklist", async () => {
  const { evaluateAppMarketScopingGate } = await import("../services/marketScopingPolicy.js");
  const entry = { implementingUnitId: 1, category: "goods", fiscalYear: 2026, abc: 200 };
  for (const mismatch of [
    { category: "consulting" },
    { fiscalYear: 2025 },
    { departmentId: 2 },
    { isLatestRevision: false },
  ]) {
    const gate = evaluateAppMarketScopingGate({
      entry,
      linkedStudies: [{ status: "completed", ...mismatch }],
      policy: { gateMode: "advisory" },
    });
    assert.equal(gate.allowed, false);
  }
});

test("Municipal PR deadlines, per-period limits, expense groups and brand justifications", async () => {
  const { officeScheduleError, periodIssue, brandIssue, manilaDate, prDeadline } =
    await import("../services/planSchedule.js");
  const row = { deadline: "2027-02-10", amount: 1000, quantity: 10 };
  const plan = { procurementSchedule: { periods: [row], supplyType: "Food supplies" } };
  assert.match(officeScheduleError({}, "X"), /dated/);
  assert.equal(officeScheduleError(plan, "X", "X, BAC"), null);
  assert.match(officeScheduleError(plan, "Y", "X, BAC"), /food supplies/);
  assert.equal(prDeadline(row), "2027-01-27");
  assert.equal(manilaDate(new Date("2027-01-27T16:00:00Z")), "2027-01-28");
  assert.match(periodIssue(row, "2027-01-28", 1, []), /deadline/);
  assert.equal(periodIssue(row, "2027-01-27", 1, [{ plannedDate: row.deadline, totalAmount: 999 }]), null);
  assert.match(
    periodIssue(row, "2027-01-27", 1.01, [{ plannedDate: row.deadline, totalAmount: 999 }]),
    /balance/,
  );
  row.prDue = "2027-01-19";
  assert.match(officeScheduleError(plan, "X", ""), /14 to 21/);
  row.prDue = "2027-01-20";
  assert.equal(officeScheduleError(plan, "X", ""), null);
  const ink = { description: "Epson ink refill" };
  assert.match(brandIssue(ink), /generic/);
  ink.brandException = {
    basis: "compatibility",
    unit: "L-3150",
    reason: "Only the documented cartridge fits the existing print head.",
  };
  assert.equal(brandIssue(ink), null);
});
