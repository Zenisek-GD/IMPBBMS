import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import mysql from "mysql2/promise";
import { describeBudgetBalance } from "../services/financialCalculations.js";

test("appropriation, obligations and settlements remain distinct down to the centavo", () => {
  const obligations = [{ status: "obligated", amount: "850000.00" }];
  const released = [{ status: "released", grossAmount: "600000.00" }];
  const position = describeBudgetBalance({ original: "1000000.00", authorized: "1000000.00", obligations, released });
  assert.equal(position.unobligatedBalance, 150_000);
  assert.equal(position.unpaidObligations, 250_000);
  const later = describeBudgetBalance({ authorized: "1000000.00", obligations,
    released: [...released, { status: "released", grossAmount: "0.01" }] });
  assert.equal(later.unobligatedBalance, 150_000);
  assert.equal(later.unpaidObligations, 249_999.99);
});

test("budget closing posts and consumes authority once, with independent documented approval", {
  skip: process.env.RUN_PROCUREMENT_DB_TESTS !== "1", timeout: 120_000,
}, async (t) => {
  const schema = `impbbms_closing_test_${randomBytes(8).toString("hex")}`;
  const port = Number(process.env.PROCUREMENT_TEST_DB_PORT ?? 33317);
  const admin = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "" });
  assert.match(schema, /^impbbms_closing_test_[a-f0-9]{16}$/);
  await admin.query(`CREATE DATABASE \`${schema}\``);
  Object.assign(process.env, { NODE_ENV: "test", DB_HOST: "127.0.0.1", DB_PORT: String(port), DB_NAME: schema, DB_USER: "root", DB_PASSWORD: "" });
  const m = await import("../models/index.js");
  t.after(async () => {
    await m.sequelize.close();
    await admin.query(`DROP DATABASE \`${schema}\``);
    await admin.end();
  });
  assert.equal(m.sequelize.getDatabaseName(), schema);
  await m.sequelize.sync();
  const { createBudgetControl, transitionBudgetControl } = await import("../controllers/budgetControlController.js");
  const { getBudgetYearEnd } = await import("../controllers/budgetYearEndController.js");
  const { migrateBudgetYearEnd } = await import("../services/migrateBudgetYearEnd.js");
  const { manilaDate, readBudgetYearEnd } = await import("../services/budgetYearEndBalances.js");
  const { assertAppropriationCanIncurObligations } = await import("../services/budgetYearEndWorkflow.js");
  const { buildLedger } = await import("../services/budgetLedger.js");
  const year = Number(manilaDate().slice(0, 4));
  const prior = year - 1;
  const office = await m.Department.create({ code: "TEST", name: "Test Office" });
  const actor = async (key, name) => {
    const role = await m.Role.create({ key, name });
    const user = await m.User.create({ roleId: role.id, name, email: `${key}@example.test`, password: "SyntheticBudgetTest!" });
    return { id: user.id, name, Role: { key } };
  };
  const requester = await actor("budgetOfficer", "Budget Officer");
  const approver = await actor("hope", "Mayor");
  const viewer = await actor("observer", "Viewer");
  const requestRole = new Set(["budget.view", "budget.requestControl"]);
  const approveRole = new Set(["budget.view", "budget.approveControl"]);
  const call = async (handler, actor, permissions, body = {}, params = {}, query = {}) => {
    let output;
    await handler({ currentUser: actor, permissions, body, params, query }, { status() { return this; }, json(value) { output = value; } });
    return output;
  };
  const draft = (kind, source, input = {}) => call(createBudgetControl, requester, requestRole, {
    kind, sourceAppropriationId: source.id, fiscalYear: year, amount: "100.00",
    reason: "Supporting accounting and authorization records reviewed.", authorityReference: "QA ordinance",
    ...input, payload: { effectiveDate: manilaDate(), ...input.payload },
  });
  const transition = (row, action, actor = approver, permissions = approveRole) =>
    call(transitionBudgetControl, actor, permissions, { action, remarks: "Ledger and signed evidence reviewed." }, { id: row.id });
  const submit = async (row) => {
    await m.Document.create({ entityRef: "budgetControlRequest", entityId: row.id, filename: "authority.pdf", mimeType: "application/pdf",
      docType: "budgetAuthority", sizeBytes: 4, content: Buffer.from("%PDF"), checksum: "a".repeat(64), uploadedAt: new Date() });
    await transition(row, "submit", requester, requestRole);
    return row;
  };
  const line = (title, input = {}) => m.Appropriation.create({ title, fiscalYear: year, ordinanceNo: "QA ordinance",
    ordinanceDate: `${year}-01-01`, amount: 1_000_000, status: "enacted", expenseClass: "mooe", departmentId: office.id, ...input });
  const allocation = async (funding, title, sum = Number(funding.amount)) => {
    const project = await m.AppEntry.create({ projectTitle: title, fiscalYear: funding.fiscalYear, abc: sum, appropriationId: funding.id,
      planCycle: "final", status: "approved", implementingUnitId: office.id });
    await m.ProjectAllocation.create({ appEntryId: project.id, appropriationId: funding.id, fiscalYear: funding.fiscalYear, amount: sum });
    return project;
  };
  const ors = (funding, value, key, pr = null) => m.Obligation.create({ appropriationId: funding.id, prHeaderId: pr?.id, obligationNo: key,
    amount: value, certifiedAt: `${funding.fiscalYear}-06-01T00:00:00Z` });
  const funding = await line("Ordinary prior-year project", { fiscalYear: prior });
  const project = await allocation(funding, "Project with multiple packages");
  const vendor = await m.Vendor.create({ businessName: "Synthetic supplier" });
  const procurement = async (ref, abc, awarded, committed, paid = 0) => {
    const pr = await m.PrHeader.create({ prNumber: ref, dateRequired: `${prior}-07-01`, totalAmount: committed, status: "approved", appEntryId: project.id });
    await ors(funding, committed, `ORS-${ref}`, pr);
    const rfq = await m.Rfq.create({ referenceNo: ref, title: ref, abc, status: "awarded", appEntryId: project.id, prHeaderId: pr.id,
      closingDate: `${prior}-07-01`, openingDate: `${prior}-07-02` });
    const award = await m.Award.create({ rfqId: rfq.id, vendorId: vendor.id, status: "accepted", amount: awarded,
      noaNumber: `NOA-${ref}`, noaDate: `${prior}-07-10` });
    const contract = await m.Contract.create({ contractNo: ref, awardId: award.id, vendorId: vendor.id, amount: awarded, status: "active" });
    if (paid) {
      const invoice = await m.Invoice.create({ invoiceNo: ref, contractId: contract.id, vendorId: vendor.id, amount: paid, status: "paid", submittedAt: `${prior}-08-01` });
      await m.Payment.create({ invoiceId: invoice.id, disbursementNo: ref, grossAmount: paid, amount: paid, status: "released",
        releasedAt: `${year}-01-03T00:00:00Z` });
    }
  };
  const read = async (row) => (await readBudgetYearEnd([await row.reload()]))[0];
  await procurement("ITB-1", 1_000_000, 850_000, 850_000, 600_000);
  let position = await read(funding);
  assert.equal(position.projects[0].packages[0].biddingDifference, 150_000);
  assert.equal(position.projects[0].validatedSavings, 0);
  assert.equal(position.unobligatedBalance, 150_000);
  assert.equal(position.unpaidObligations, 250_000);
  assert.equal(position.recordedPayments, 600_000);
  await procurement("ITB-2", 80_000, 60_000, 60_000);
  await ors(funding, 10_000, "ORS-OTHER");
  position = await read(funding);
  assert.equal(position.projects[0].packages.length, 2);
  assert.equal(position.netObligations, 920_000);
  assert.equal(position.unobligatedBalance, 80_000);
  assert.equal(position.unpaidObligations, 320_000);
  assert.equal(position.projects[0].netObligations, 910_000);
  await assert.rejects(assertAppropriationCanIncurObligations(funding), /lapsed/);

  const close = (source, treatment, value, extra = {}) => draft("yearEnd", source, {
    fiscalYear: prior, amount: value, payload: { treatment, certificationReference: "Certified close", accountsCertified: true,
      unrestrictedCertified: true, ...extra },
  });
  const yielding = await submit(await close(funding, "annualReversion", "80000.00"));
  await assert.rejects(transition(yielding, "approve", viewer, new Set(["budget.view"])), { status: 403 });
  await assert.rejects(transition(yielding, "approve", requester, approveRole), { status: 403 });
  await transition(yielding, "approve");
  await assert.rejects(transition(yielding, "approve"), /submitted request/);
  position = await read(funding);
  assert.equal(position.originalAppropriation, 1_000_000);
  assert.equal(position.currentAuthorizedAppropriation, 920_000);
  assert.equal(position.unobligatedBalance, 0);
  assert.equal(position.unpaidObligations, 320_000);
  assert.equal(position.history[0].unpaidAtClosing, 920_000);
  assert.equal(position.reverted, 80_000);
  assert.equal(position.status, "closed");
  const duplicate = await submit(await close(funding, "annualReversion", "0.00"));
  await assert.rejects(transition(duplicate, "approve"), /already has a posted closing/);

  const currentDestination = await line("Supplemental receiving item", { status: "draft", type: "supplemental", amount: 60_000 });
  const use = (destination, value) => draft("reappropriation", funding, {
    amount: value, destinationAppropriationId: destination.id, reversionId: position.history[0].id,
    payload: { treasurerCertification: "Treasurer sworn certification", accountantCertification: "Accountant sworn certification",
      executiveAttestation: "Mayor attested", reviewReference: "Provincial review recorded" },
  });
  const reuse = await submit(await use(currentDestination, "60000.00"));
  await transition(reuse, "approve");
  assert.equal((await currentDestination.reload()).status, "enacted");
  assert.equal((await read(funding)).history[0].remainingSurplus, 20_000);
  const double = await line("Duplicate reuse attempt", { status: "draft", type: "supplemental", amount: 60_000 });
  await assert.rejects(transition(await submit(await use(double, "60000.00")), "approve"), /surplus has already been used/);
  assert.equal((await double.reload()).status, "draft");

  const capital = await line("Continuing road project", { expenseClass: "capitalOutlay", fiscalYear: prior, amount: 500_000 });
  await ors(capital, 100_000, "ORS-ROAD");
  const premature = await submit(await close(capital, "continuingReversion", "400000.00", {
    capitalDisposition: "completed", completionReference: "Certificate", executiveRecommendation: "Mayor recommendation", councilReference: "Resolution",
  }));
  await assert.rejects(transition(premature, "approve"), /Fully pay or otherwise settle/);
  await transition(await submit(await close(capital, "continuingCarry", "0.00", { completionReference: "Engineering progress report" })), "approve");
  assert.equal((await read(capital)).unpaidObligations, 100_000);
  assert.equal((await read(capital)).currentAuthorizedAppropriation, 500_000);
  assert.equal((await capital.reload()).status, "enacted");

  const completedCapital = await line("Completed capital works", { expenseClass: "capitalOutlay", fiscalYear: prior, amount: 900 });
  const settledOrs = await ors(completedCapital, 500, "ORS-COMPLETED");
  const settlement = await submit(await draft("obligationSettlement", completedCapital, { amount: "500.00", fiscalYear: prior,
    payload: { component: "obligation", obligationId: settledOrs.id, certificationReference: "Settlement posted in the general ledger",
      effectiveDate: `${prior}-09-01` } }));
  await transition(settlement, "approve");
  assert.equal((await read(completedCapital)).unpaidObligations, 0);
  assert.equal((await read(completedCapital)).unobligatedBalance, 400);
  assert.equal((await buildLedger({ fiscalYear: prior })).lines.find((row) => row.id === completedCapital.id).unpaid, 0);
  const finalReversion = await submit(await close(completedCapital, "continuingReversion", "400.00", {
    capitalDisposition: "completed", completionReference: "Certificate of completion", executiveRecommendation: "Mayor recommendation", councilReference: "Resolution",
  }));
  await transition(finalReversion, "approve");
  assert.equal((await read(completedCapital)).reverted, 400);

  const restricted = await line("Restricted grant", { fund: "trustFund", fiscalYear: prior, amount: 300_000 });
  await assert.rejects(transition(await submit(await close(restricted, "annualReversion", "300000.00")), "approve"), /funding restrictions/);
  await transition(await submit(await close(restricted, "restrictedHold", "0.00", { restrictionReference: "Grant agreement 2025-3" })), "approve");
  assert.equal((await read(restricted)).reverted, 0);
  assert.equal((await restricted.reload()).fund, "trustFund");
  assert.equal((await restricted.reload()).status, "closed");
  assert.equal(Number(restricted.amount), 300_000);

  const savingsSource = await line("Completed operations", { amount: 10_000 });
  const savingsProject = await allocation(savingsSource, "Completed service activity");
  const savings = await submit(await draft("savingsReview", savingsSource, { sourceProjectId: savingsProject.id, amount: "2000.00",
    payload: { accountsCertified: true, savingsBasis: "completed", certificationReference: "Certified final accounts" } }));
  await transition(savings, "approve");
  assert.equal((await read(savingsSource)).unobligatedBalance, 10_000);
  assert.equal((await read(savingsSource)).projects[0].validatedSavings, 2000);
  const beneficiary = await line("Existing deficient item", { amount: 9000 });
  const augmentation = await submit(await draft("augmentation", savingsSource, { sourceProjectId: savingsProject.id,
    destinationAppropriationId: beneficiary.id, amount: "500.00", payload: { unrestrictedCertified: true, deficiencyAmount: "500.00",
      certificationReference: "Certified deficiency", authorizingOfficial: "Municipal Mayor" } }));
  await transition(augmentation, "approve");
  assert.equal((await read(savingsSource)).projects[0].remainingValidatedSavings, 1500);
  assert.equal((await read(savingsSource)).currentAuthorizedAppropriation, 9500);
  assert.equal(Number((await beneficiary.reload()).amount), 9500);
  const inYear = await submit(await draft("savingsReversion", savingsSource, { sourceProjectId: savingsProject.id, amount: "250.00",
    payload: { unrestrictedCertified: true, treasurerCertification: "Treasurer certification", accountantCertification: "Accountant certification" } }));
  await transition(inYear, "approve");
  assert.equal((await read(savingsSource)).projects[0].remainingValidatedSavings, 1250);

  const result = await call(getBudgetYearEnd, requester, requestRole, {}, {}, { fiscalYear: String(prior) });
  assert.equal(result.summary.find((row) => row.fund === "generalFund" && row.fiscalYear === prior).reverted, 80_400);
  assert.equal(result.summary.find((row) => row.fund === "trustFund").reverted, 0);
  assert.deepEqual(await migrateBudgetYearEnd(), { appropriations: 0, allocations: 0 });
});
