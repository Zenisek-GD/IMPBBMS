// Called only by the disposable procurement-information integration test.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { handoverCase, engineeringStudy, documentedVoucher } from "./validationFixtures.mjs";

export async function runEngineeringCase(ctx) {
  const {
    m,
    call,
    office,
    requester,
    secretariat,
    chair,
    head,
    year,
    program,
    hope,
    budget,
    treasurer,
    accountant,
    member,
    twg,
    supplier,
    attendance,
    requiredDate,
    appApi,
    prApi,
    bidding,
    schedules,
    twgApi,
    evaluation,
    contracts,
    payments,
    COMPLIANCE_REQUIREMENTS,
    OtpChallenge,
    verifyChain,
  } = ctx;
  assert.match(m.sequelize.getDatabaseName(), /^impbbms_information_test_[a-f0-9]{16}$/);
  const title = "Survey kits for municipal road mapping";
  const mode = await m.ProcurementMode.create({
    key: "smallValueProcurement",
    name: "Small Value Procurement",
    minimumOffers: 1,
    requiresBidSecurity: false,
    requiresJustification: true,
  });
  const aip = await m.AipEntry.create({
    title,
    investmentProgramId: program.id,
    implementingUnitId: office.id,
    expectedOutput: "200 field survey kits for road mapping",
    estimatedCost: 200000,
  });
  const funding = await m.Appropriation.create({
    title,
    ordinanceNo: "SIM-ORD-02",
    fiscalYear: year,
    departmentId: office.id,
    amount: 200000,
    status: "enacted",
    expenseClass: "mooe",
    fund: "generalFund",
  });
  const justification =
    "Non-CSE field kits unavailable at PS-DBM. Seek comparable offers for one consolidated package.";
  const app = await call(
    appApi.createAppEntry,
    requester,
    {},
    {
      projectTitle: title,
      category: "goods",
      abc: 200000,
      quantity: 200,
      fiscalYear: year,
      targetStartQuarter: "Q1",
      targetCompletionQuarter: "Q4",
      sourcingProfile: "nonCse",
      implementingUnitId: office.id,
      aipEntryId: aip.id,
      appropriationId: funding.id,
      procurementMode: mode.key,
      justificationStatus: "provided",
      justification,
      procurementSchedule: {
        supplyType: "Other supplies",
        frequency: "annual",
        periods: [{ quantity: 200, deadline: `${year}-12-31`, amount: 200000 }],
      },
    },
  );
  await engineeringStudy({ ...ctx, app, assert, quantity: 200 });
  for (const [action, actor] of [
    ["submit", requester],
    ["consolidate", chair],
    ["certify", budget],
    ["approve", hope],
  ])
    await call(appApi.transitionAppEntry, actor, { id: app.id }, { action, ...attendance });
  const { executeAiTool } = await import("../services/aiToolsRegistry.js");
  const dss = await executeAiTool(
    "check_app_entry_compliance",
    { appEntryId: app.id },
    { req: { currentUser: chair, permissions: new Set(["app.view", "app.consolidate"]) } },
  );
  assert.ok(dss.ok, JSON.stringify(dss));
  assert.equal(dss.result.modeCompliance.validForSelectedMode, true);
  assert.equal(dss.result.marketScopingGate.allowed, true);
  await m.ProjectAllocation.create({
    appEntryId: app.id,
    appropriationId: funding.id,
    fiscalYear: year,
    amount: 200000,
    status: "active",
  });
  const pr = await call(
    prApi.createPr,
    requester,
    {},
    {
      appEntryId: app.id,
      purpose: title,
      plannedDate: `${year}-12-31`,
      dateRequired: requiredDate,
      isEmergency: false,
      justificationStatus: "notApplicable",
      lineItems: [
        ["30 m fiberglass tape", 650],
        ["Weatherproof marker set", 350],
      ].map(([description, unitCost]) => ({
        description,
        technicalSpecifications: description,
        quantity: 200,
        unitCost,
        unit: "piece",
        hasUsefulLifeOverOneYear: false,
      })),
    },
  );
  await call(prApi.transitionPr, requester, { id: pr.id }, { action: "submit" });
  await call(
    prApi.reviewIntake,
    secretariat,
    { id: pr.id },
    { decision: "check", reference: "QA-INTAKE-2" },
    { permissions: new Set(["pr.review", "bidding.publish"]) },
  );
  for (const [action, actor] of [
    ["endorse", head],
    ["certifyCash", treasurer],
    ["approve", hope],
    ["certify", budget],
    ["obligate", accountant],
    ["determineMode", chair],
  ])
    await call(
      prApi.transitionPr,
      actor,
      { id: pr.id },
      { action, procurementModeKey: mode.key, justification, justificationStatus: "provided", ...attendance },
    );
  const future = new Date(Date.now() + 14 * 86400000).toISOString();
  const rfq = await call(
    bidding.createRfq,
    secretariat,
    {},
    {
      prHeaderId: pr.id,
      title,
      category: "goods",
      closingDate: future,
      openingDate: future,
      prebidRequired: false,
      svpTechnicalSpecifications:
        "200 kits with 30 m tapes and weatherproof markers. Deliver in 14 days. File eligibility documents with offer.",
      svpEligibilityDueStage: "offer",
    },
  );
  const rid = { id: rfq.id };
  await call(schedules.approveSchedule, chair, rid, attendance);
  await call(bidding.publishRfq, secretariat, rid, {});
  const stored = await m.Rfq.findByPk(rfq.id);
  assert.equal(stored.postingRequired, false);
  const { saveEvidence } = await import("../controllers/procurementEvidenceController.js");
  const vendor = await m.Vendor.findOne({ where: { userId: supplier.id } });
  const recipients = [vendor];
  for (const name of ["Engineering source B", "Engineering source C"])
    recipients.push(
      await m.Vendor.create({
        businessName: name,
        registrationStatus: "verified",
        philgepsRegistrationNo: "QA-" + name,
        philgepsMembership: "red",
      }),
    );
  const invitation = {
    channel: "invitation",
    vendorId: vendor.id,
    method: "Filed letter",
    eventAt: new Date().toISOString(),
    reference: "TEST-01",
    proof: "Filed",
  };
  await assert.rejects(call(saveEvidence, chair, rid, invitation), { status: 403 });
  const unregistered = await m.Vendor.create({
    businessName: "Missing PhilGEPS data",
    registrationStatus: "verified",
  });
  await assert.rejects(
    call(saveEvidence, secretariat, rid, { ...invitation, vendorId: unregistered.id }),
    /PhilGEPS/,
  );
  for (const recipient of recipients)
    await call(saveEvidence, secretariat, rid, {
      channel: "invitation",
      vendorId: recipient.id,
      method: "Fictional letter",
      eventAt: new Date().toISOString(),
      reference: "SIM-" + recipient.id,
      proof: "Filed invitation " + recipient.id,
    });
  const reference = crypto.randomUUID(),
    ticket = crypto.randomBytes(32).toString("hex");
  await OtpChallenge.create({
    reference,
    purpose: "bidSubmission",
    codeHash: "test-fixture",
    deliveredTo: supplier.email,
    userId: supplier.id,
    expiresAt: new Date(Date.now() + 600000),
    consumedAt: new Date(),
    ticketHash: crypto.createHash("sha256").update(ticket).digest("hex"),
    ticketExpiresAt: new Date(Date.now() + 600000),
    contextRef: "rfq",
    contextId: rfq.id,
  });
  const file = (name) => {
    const buffer = Buffer.from("%PDF-1.4\nFictional " + name + "\n%%EOF");
    return { buffer, mimetype: "application/pdf", originalname: name + ".pdf", size: buffer.length };
  };
  const bid = await call(
    bidding.submitBid,
    supplier,
    rid,
    { totalBidPrice: 150000, reference, ticket },
    { files: { technicalOffer: [file("offer")], eligibilityEvidence: [file("eligibility")] } },
  );
  // Simulate elapsed time only in the random test schema.
  const elapsed = new Date(Date.now() - 60000);
  await stored.update({ closingDate: elapsed, openingDate: elapsed });
  await m.ProcurementEvidence.update({ eventAt: new Date(Date.now() - 3600000) }, { where: { rfqId: rfq.id } });
  await call(bidding.closeRfq, secretariat, rid);
  await call(bidding.openBids, secretariat, rid, { witnesses: "Fictional witness" });
  const abstract = await call(bidding.abstractOfBids, chair, rid);
  assert.equal(abstract.abc, 200000);
  const params = { bidId: bid.id };
  await call(twgApi.declareTwgConflict, twg, rid, { declared: true });
  await call(twgApi.saveTwg, twg, params, {
    status: "submitted",
    requirements: [{ requirement: "Tape length", complianceStatus: "compliant", findings: "30 m tape offered" }],
    recommendation: "compliant",
    remarks: "Both items meet the terms.",
  });
  const criteriaBreakdown = Object.fromEntries(
    COMPLIANCE_REQUIREMENTS.goods.map((row) => [row.key, "compliant"]),
  );
  await call(evaluation.submitEvaluation, member, params, {
    noConflictDeclared: true,
    criteriaBreakdown,
    verdict: "passed",
    recommendation: "Verify supplier documents.",
  });
  await call(evaluation.closeEvaluation, chair, rid, attendance);
  await call(bidding.submitPostQualification, member, params, {
    result: "passed",
    remarks: "Verified offer and filed legal, technical and financial evidence.",
    checklist: { legal: "ok", technical: "ok", financial: "ok" },
  });
  const award = await call(bidding.recommendAward, chair, params, {
    ...attendance,
    resolutionNo: "SIM-BAC-002",
    remarks: "Single responsive quotation.",
  });
  assert.equal(award.offersReceived, 1);
  const today = new Date(Date.now() + 28800000).toISOString().slice(0, 10);
  await call(bidding.approveAward, hope, { id: award.id }, { noaDate: today });
  await call(bidding.recordAwardReceipt, secretariat, { id: award.id }, { supplierReceivedAt: today });
  const draftScope = { permissions: new Set(["contract.draft"]) },
    signScope = { permissions: new Set(["contract.sign"]) };
  const seller = { permissions: new Set(["delivery.submitInvoice"]) };
  const po = await call(
    contracts.createContract,
    secretariat,
    {},
    { awardId: award.id, contractDays: 14, poReference: "SIM-PO-001" },
    draftScope,
  );
  const id = { id: po.id };
  await call(contracts.issueForSignature, secretariat, id, {}, draftScope);
  await call(contracts.postPerformanceSecurity, supplier, id, { form: "cash", amount: 7500 }, seller);
  await call(contracts.signContract, hope, id, {}, signScope);
  await call(contracts.signContract, supplier, id, {}, seller);
  await call(contracts.issueNoticeToProceed, hope, id, {}, signScope);
  for (const n of [1, 2]) {
    const delivery = await call(
      contracts.reportDelivery,
      supplier,
      id,
      {
        description: `Batch ${n}, 100 kits`,
        deliveryReference: "SIM-DR-" + n,
        fulfillmentType: "goods",
        isPartial: n === 1,
      },
      seller,
    );
    const receivedItems = await handoverCase({
      call,
      assert,
      contracts,
      contractId: po.id,
      delivery,
      head,
      secretariat,
      batch: n,
      qty: 100,
    });
    await call(
      contracts.inspectDelivery,
      head,
      { deliveryId: delivery.id },
      {
        result: "accepted",
        receivedItems,
        acceptedValue: 75000,
        stockReference: "SIM-STOCK-01",
        stockUnit: "kit",
        stockQuantity: 100,
        acceptedQuantityNote: "100 kits",
      },
      { permissions: new Set(["delivery.report"]) },
    );
    assert.equal((await m.Delivery.findByPk(delivery.id)).stockReceipt.quantity, "100");
    const invoice = await call(
      payments.submitInvoice,
      supplier,
      {},
      { contractId: po.id, deliveryId: delivery.id, amount: 75000 },
      seller,
    );
    await call(payments.certifyInvoice, accountant, { id: invoice.id }, { decision: "certify" });
    const dv = await m.Payment.findOne({ where: { invoiceId: invoice.id } });
    await call(
      payments.approveVoucher,
      hope,
      { paymentId: dv.id },
      { ...documentedVoucher, authority: "SIM-DV-" + n },
    );
    await call(
      payments.releasePayment,
      treasurer,
      { paymentId: dv.id },
      { method: "bankTransfer", reference: "SIM-PAY-" + n },
    );
  }
  const { readBudgetYearEnd } = await import("../services/budgetYearEndBalances.js");
  const [report] = await readBudgetYearEnd([funding]);
  const project = report.projects.find((row) => row.id === app.id);
  assert.equal(project.packages[0].biddingDifference, 50000);
  assert.equal(project.recordedPayments, 150000);
  assert.equal(project.validatedSavings, 0);
  assert.equal(project.unobligatedBalance, 0);
  assert.equal(project.unpaidObligations, 50000);
  const { BudgetControlRequest } = await import("../models/budgetControlModel.js");
  const { executeYearEndControl } = await import("../services/budgetYearEndWorkflow.js");
  const review = await BudgetControlRequest.create({
    kind: "savingsReview",
    sourceProjectId: app.id,
    sourceAppropriationId: funding.id,
    reason: "Review the bidding difference",
    authorityReference: "SIM-REVIEW",
    fiscalYear: year,
    amount: 50000,
    requesterId: budget.id,
    payload: {
      effectiveDate: today,
      accountsCertified: true,
      savingsBasis: "completed",
      certificationReference: "SIM-BUDGET",
    },
  });
  await assert.rejects(
    m.sequelize.transaction((transaction) => executeYearEndControl(review, transaction)),
    /unobligated balance/,
  );
  const balance = await call(
    prApi.getAppBalance,
    budget,
    { appEntryId: app.id },
    {},
    { permissions: new Set(["budget.view", "audit.viewAll"]) },
  );
  assert.equal(balance.financial.biddingDifference, 50000);
  assert.equal(balance.financial.validated, 0);
  assert.equal((await prApi.remainingBalanceFor(app.id)).remaining, 0);
  const publicApi = await import("../controllers/transparencyController.js");
  const disclosed = await call(
    publicApi.listPublishedAwards,
    null,
    {},
    {},
    { permissions: new Set(), query: { fiscalYear: year } },
  );
  assert.match(JSON.stringify(disclosed), /150000/);
  assert.doesNotMatch(JSON.stringify(disclosed), /SIM-DV|TEST-TREAS|@example.test|philgepsRegistrationNo/);
  assert.ok((await verifyChain()).intact);
}
