import { proof, handoverCase, engineeringStudy, pastNotices, documentedVoucher } from "./validationFixtures.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import mysql from "mysql2/promise";
import { DataTypes } from "sequelize";
import { prepareWorkflowInformation } from "../services/workflowInformation.js";

// All fixtures are synthetic. No client form values or municipal records are
// imported. The uniquely named schema is the only schema this test mutates.
test("procurement information persists through planning, requisition, bidding and award", { skip: process.env.RUN_PROCUREMENT_DB_TESTS !== "1", timeout: 180000 }, async (t) => {
  const scratch = `impbbms_information_test_${crypto.randomBytes(8).toString("hex")}`;
  const port = Number(process.env.PROCUREMENT_TEST_DB_PORT ?? 33317);
  assert.match(scratch, /^impbbms_information_test_[a-f0-9]{16}$/);
  Object.assign(process.env, { DB_HOST: "127.0.0.1", DB_PORT: String(port), DB_NAME: scratch, DB_USER: "root", DB_PASSWORD: "", NODE_ENV: "test" });
  const admin = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "" });
  await admin.query(`CREATE DATABASE \`${scratch}\``);
  const m = await import("../models/index.js");
  t.after(async () => { await m.sequelize.close(); assert.match(scratch, /^impbbms_information_test_[a-f0-9]{16}$/); await admin.query(`DROP DATABASE \`${scratch}\``); await admin.end(); });
  await m.sequelize.sync();
  const appApi = await import("../controllers/appEntryController.js");
  const prApi = await import("../controllers/prController.js");
  const bidding = await import("../controllers/biddingController.js");
  const evaluation = await import("../controllers/evaluationController.js");
  const twgApi = await import("../controllers/twgController.js");
  const schedules = await import("../controllers/procurementScheduleController.js");
  const contracts = await import("../controllers/contractController.js");
  const payments = await import("../controllers/paymentController.js");
  const vendorApi = await import("../controllers/vendorController.js");
  const documentApi = await import("../controllers/documentController.js");
  const { OtpChallenge } = await import("../models/otpChallengeModel.js");
  const { COMPLIANCE_REQUIREMENTS } = await import("../services/evaluationPolicy.js");
  const { migrateProcurementInformation } = await import("../services/migrateProcurementInformation.js");
  const { verifyChain } = await import("../services/auditLog.js");
  const {buildPrPrint,printPr}=await import("../controllers/prPrintController.js");
  const { resolvePlaceholders } = await import("../services/placeholderResolver.js");
  process.env.SUPPLY_OFFICE_CODE="QA";
  const office = await m.Department.create({ name: "Municipal Engineering Office (fictional)", code: "QA" });
  const permissions = ["marketScoping.view","marketScoping.edit","marketScoping.submit","marketScoping.verify","marketScoping.complete","app.view", "app.create", "app.submit", "app.consolidate", "app.certify", "app.approve", "pr.create", "pr.view", "pr.endorse", "pr.certifyCash", "pr.approve", "pr.certify", "pr.obligate", "pr.determineMode", "bidding.view", "bidding.publish", "bidding.evaluate", "bidding.technicalInput", "bidding.chairEvaluation", "bidding.award", "bidding.submitBid"];
  const user = async (key, suffix = "") => {
    const [role] = await m.Role.findOrCreate({ where: { key }, defaults: { name: key } });
    const actor = await m.User.create({ name: `Test ${key}${suffix}`, email: `${key}${suffix}@example.test`, password: "ExampleTestPassword123!", roleId: role.id, departmentId: office.id, status: "active" });
    actor.Role = role; return actor;
  };
  const requester = await user("departmentRequester"), secretariat = await user("bacSecretariat"), chair = await user("bacChairperson"), vice = await user("bacViceChairperson"), member = await user("bacMember"), twg = await user("twgMember"), head = await user("headOfOffice"), budget = await user("budgetOfficer"), treasurer = await user("municipalTreasurer"), accountant = await user("municipalAccountant"), hope = await user("hope");
  await user("bacMember", "2"); await user("bacMember", "3");
  const attendance = { attendingMemberIds: [chair.id, vice.id, member.id], presidingMemberId: chair.id };
  const call = async (handler, actor, params = {}, body = {}, extra = {}) => {
    let output, status = 200;
    const routes = new Map([
      [appApi.createAppEntry, ['/app-entries', 'POST']], [appApi.updateAppEntry, [`/app-entries/${params.id}`, 'PATCH']],
      [prApi.createPr, ['/purchase-requisitions', 'POST']], [prApi.updatePr, [`/purchase-requisitions/${params.id}`, 'PATCH']],
      [contracts.createContract, ['/contracts', 'POST']], [contracts.updateContractDraft, [`/contracts/${params.id}`, 'PATCH']],
      [contracts.reportDelivery, [`/contracts/${params.id}/deliveries`, 'POST']],
      [payments.submitInvoice, ['/finance/invoices', 'POST']], [payments.releasePayment, [`/finance/payments/${params.paymentId}/release`, 'POST']],
    ]);
    const route = routes.get(handler);
    const information = route ? prepareWorkflowInformation(...route, body) : null;
    await handler({ currentUser: actor, permissions: new Set(permissions), params, body: information?.body ?? body, incompleteInformation: information?.missing, query: {}, ip: "127.0.0.1", ...extra }, { status(code) { status = code; return this; }, json(value) { output = value; return this; } });
    if (status >= 400) throw Object.assign(new Error(output?.message ?? "Request rejected"), { status });
    return output;
  };
  const year = new Date(Date.now() + 14*86400000 + 8 * 3600000).getUTCFullYear();
  const requiredDate = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  const program = await m.InvestmentProgram.create({ fiscalYear: year, title: "Test adopted program", status: "adopted" });
  const aip = await m.AipEntry.create({ title: "Test programmed project", investmentProgramId: program.id, implementingUnitId: office.id, expectedOutput: "Configured test output", estimatedCost: 20000 });
  const funding = await m.Appropriation.create({ title: "Test enacted appropriation", ordinanceNo: "QA-ORD-001", fiscalYear: year, departmentId: office.id, amount: 20000, status: "enacted", expenseClass: "mooe", fund: "generalFund" });
  const mode = await m.ProcurementMode.create({ key: "competitiveBidding", name: "Public bidding", requiresJustification: false, minimumOffers: 1, requiresBidSecurity: true });
  let app, pr, rfq, bid, award, supplier;

  await t.test("nullable migration preserves existing No answers and is repeatable", async () => {
    const legacy = await m.PrHeader.create({ prNumber: "PR-QA-LEGACY", dateRequired: requiredDate, isEmergency: false });
    const item = await m.PrLineItem.create({ prHeaderId: legacy.id, description: "Legacy test item", quantity: 1, unitCost: 10, lineTotal: 10, hasUsefulLifeOverOneYear: false });
    const qi = m.sequelize.getQueryInterface();
    await qi.removeColumn(m.AppEntry.getTableName(), "categoryDetails");
    await m.sequelize.models.AppEvidenceWorksheet.drop();
    await qi.changeColumn(m.PrHeader.getTableName(), "dateRequired", { ...m.PrHeader.getAttributes().dateRequired, allowNull: false });
    await qi.changeColumn(m.Obligation.getTableName(), "particulars", { type: DataTypes.STRING, allowNull: true });
    await qi.changeColumn(m.PrHeader.getTableName(), "isEmergency", { ...m.PrHeader.getAttributes().isEmergency, allowNull: false });
    await qi.changeColumn(m.PrLineItem.getTableName(), "hasUsefulLifeOverOneYear", { ...m.PrLineItem.getAttributes().hasUsefulLifeOverOneYear, allowNull: false });
    const result = await migrateProcurementInformation();
    assert.ok(result.added.includes("appentries.categoryDetails"));
    assert.ok(result.added.includes(m.sequelize.models.AppEvidenceWorksheet.getTableName()));
    assert.ok(result.changed.includes("prheaders.dateRequired"));
    assert.ok(result.changed.includes(`${m.Obligation.getTableName()}.particulars`));
    assert.equal(result.changed.length, 4);
    assert.equal((await legacy.reload()).isEmergency, false); assert.equal((await item.reload()).hasUsefulLifeOverOneYear, false);
    assert.deepEqual(await migrateProcurementInformation(), { added: [], changed: [] });
  });
  await t.test("public-bidding Not Applicable saves without sample defaults and alternative modes require real justification", async () => {
    const payload = { procurementSchedule:{supplyType:"Other supplies",frequency:"annual",periods:[{deadline:`${year}-12-31`,amount:1000,quantity:1}]},projectTitle: "Survey field kit for municipal road mapping", category: "goods", categoryDetails: "Test equipment category", abc: 1000, fiscalYear: year, targetStartQuarter: "Q1", targetCompletionQuarter: "Q4", implementingUnitId: office.id, aipEntryId: aip.id, appropriationId: funding.id, procurementMode: mode.key, justificationStatus: "notApplicable", fundSource: "Test earmarked funding", papCode: "QA-PAP", accountCode: "QA-ACCOUNT", mfoId: "QA-MFO" };
    await assert.rejects(call(appApi.createAppEntry, requester, {}, { ...payload, procurementMode: "directAcquisition" }), /cannot be marked/);
    app = await call(appApi.createAppEntry, requester, {}, { projectTitle: payload.projectTitle, fiscalYear: year, abc: "Pending", targetStartQuarter: "Not Available" });
    assert.equal(app.status, "draft"); assert.equal(app.abc, null); assert.equal(app.aipEntryId, null);
    await assert.rejects(call(appApi.transitionAppEntry, requester, { id: app.id }, { action: "submit" }), /category/);
    app = await call(appApi.updateAppEntry, requester, { id: app.id }, payload);
    assert.equal(app.justificationStatus, "notApplicable"); assert.equal(app.expectedOutput, "Configured test output");
    await assert.rejects(call(appApi.transitionAppEntry,requester,{id:app.id},{action:"submit"}),/Market Scoping/);
    await engineeringStudy({m, call, app, office, requester, secretariat, chair, head, year, assert});
    for (const [action, actor] of [["submit", requester], ["consolidate", chair], ["certify", budget], ["approve", hope]]) await call(appApi.transitionAppEntry, actor, { id: app.id }, { action, ...attendance });
    assert.equal((await m.AppEntry.findByPk(app.id)).status, "locked");
    const {sendPrReminders}=await import("../services/prReminders.js");
    const {Notification}=await import("../models/notificationModel.js");
    const events=()=>Notification.count({where:{recipientId:requester.id,refEntity:"appEntry",refId:app.id}});
    const before=await events();
    for(const day of ["10","11","17","18"]) await sendPrReminders(new Date(`${year}-12-${day}T04:00:00Z`));
    assert.equal(await events(),before+2);
    const {executeAiTool} = await import("../services/aiToolsRegistry.js");
    const advisory = await executeAiTool("check_app_entry_compliance",{appEntryId:app.id},
      {req:{currentUser:chair, permissions:new Set(permissions)}});
    assert.ok(advisory.ok, JSON.stringify(advisory));
    assert.equal(advisory.result.modeCompliance.validForSelectedMode,true);
    assert.equal((await m.AppEntry.findByPk(app.id)).status,"locked");

    await m.ProjectAllocation.create({ appEntryId: app.id, appropriationId: funding.id, fiscalYear: year, amount: 1000, status: "active" });
  });
  await t.test("historical evidence saves across stages without changing a held record or its workflow", async () => {
    const recorded = await m.AppEntry.create({ projectTitle: "Reported historical project", implementingUnitId: office.id, fiscalYear: 2025,
      recoveryKey: "form-2025:GSO-2025-001",
      recoveryImport: { hold: true, sourceStatus: "Completed / Awarded", supplierMismatch: true, historicalAward: { id: 1 } } });
    const originalUpdatedAt = (await recorded.reload()).updatedAt.getTime();
    const scoped = { permissions: new Set(["app.create", "app.view"]) };
    const initial = await call(appApi.getAppEvidence, requester, { id: recorded.id }, {}, scoped);
    assert.equal(initial.sourceStatus, "Completed / Awarded"); assert.equal(initial.supplierMismatch, true);
    assert.equal(initial.acceptsClientConfirmation, true);
    const foreignRequester = { ...requester.get(), departmentId: office.id + 1 };
    await assert.rejects(call(appApi.getAppEvidence, foreignRequester, { id: recorded.id }, {}, scoped), { status: 403 });
    const setEvidence = (stage, body, actor = requester) => call(appApi.updateAppEvidence, actor, { id: recorded.id, stage }, body, scoped);
    await assert.rejects(setEvidence("award", { status: "N/A" }), /Pending or Not Available/);
    await assert.rejects(setEvidence("award", { status: "Pending" }, foreignRequester), { status: 403 });
    await setEvidence("reported-status", { value: "Awarded / For implementation", source: "Client form, status field" });
    for (const { key } of initial.stages) await setEvidence(key, { status: key === "contacts" ? "N/A" : "Not Available", note: "Confirm against original records", statusOverride: "locked" });
    const persisted = await call(appApi.getAppEvidence, requester, { id: recorded.id }, {}, scoped);
    assert.equal(persisted.entries.contacts.status, "Not Applicable");
    assert.equal(persisted.entries["reported-status"].value, "Awarded / For implementation");
    assert.equal(persisted.entries.completion.status, "Not Available");
    assert.equal(persisted.officialStatus, "draft");
    await assert.rejects(setEvidence("planning", { status: "Client-confirmed", note: "Appropriation reference: QA-ORD" }), /cite the client's confirmation/);
    const beforeConfirmation = Date.now();
    const confirmed = await setEvidence("planning", { status: "Client-confirmed", note: "Appropriation reference: QA-ORD", source: "Synthetic client confirmation", recordedById: 0 });
    assert.equal(confirmed.entries.planning.recordedById, requester.id);
    assert.ok(new Date(confirmed.entries.planning.recordedAt).getTime() >= beforeConfirmation);
    assert.equal(confirmed.entries.planning.source, "Synthetic client confirmation");
    assert.deepEqual((await setEvidence("planning", { status: "Client-confirmed", note: "Appropriation reference: QA-ORD", source: "Synthetic client confirmation" })).entries.planning, confirmed.entries.planning);
    assert.equal((await recorded.reload()).updatedAt.getTime(), originalUpdatedAt);
    assert.deepEqual(recorded.recoveryImport, { hold: true, sourceStatus: "Completed / Awarded", supplierMismatch: true, historicalAward: { id: 1 } });
    assert.equal(await m.AuditLog.count({ where: { entityId: recorded.id, actionType: "app.evidenceUpdated" } }), initial.stages.length + 2);
    await assert.rejects(call(appApi.transitionAppEntry, requester, { id: recorded.id }, { action: "submit" }), /documented through award/);
  });
  await t.test("blank answers remain unanswered drafts; explicit No and Not Applicable persist through approvals", async () => {
    const purpose = "Test office operations and the required replacement of aging inventory. ".repeat(5).trim();
    pr = await call(prApi.createPr, requester, {}, { appEntryId: app.id, plannedDate:`${year}-12-31`,purpose, dateRequired: "Pending", lineItems: [{ description: "Test equipment", unitCost: "Not Available" }] });
    assert.equal(pr.dateRequired, null); assert.equal(pr.totalAmount, null); assert.equal(pr.lineItems[0].lineTotal, null);
    const draftPrint=await buildPrPrint({params:{id:pr.id},currentUser:requester,permissions:new Set(["pr.view"])});
    assert.match(draftPrint.html,/DRAFT - For review only/);
    assert.match(draftPrint.html,/Total: Pending/);
    assert.doesNotMatch(draftPrint.html,/ZERO PESOS/);
    await assert.rejects(call(prApi.transitionPr, requester, { id: pr.id }, { action: "submit" }), /valid date required/);
    pr = await call(prApi.updatePr, requester, { id: pr.id }, { dateRequired: requiredDate, isEmergency: false });
    await assert.rejects(call(prApi.transitionPr, requester, { id: pr.id }, { action: "submit" }), /positive quantity and unit cost/);
    pr = await call(prApi.updatePr, requester, { id: pr.id }, { isEmergency: null, lineItems: [{ description: "Test equipment", unit: "piece", quantity: 1, unitCost: 1000, technicalSpecifications: "Test specification with <text> & symbols" }] });
    assert.equal(pr.isEmergency, null); assert.equal(pr.lineItems[0].hasUsefulLifeOverOneYear, null);
    await assert.rejects(call(prApi.transitionPr, requester, { id: pr.id }, { action: "submit" }), /Emergency purchase/);
    await assert.rejects(call(prApi.updatePr, requester, { id: pr.id }, { isEmergency: true, justificationStatus: "notApplicable" }), /cannot be marked/);
    pr = await call(prApi.updatePr, requester, { id: pr.id }, { isEmergency: true, justificationStatus: "provided", justification: "An unexpected event requires immediate replacement of essential equipment.", lineItems: [{ ...pr.lineItems[0], hasUsefulLifeOverOneYear: "yes" }] });
    assert.equal(pr.isEmergency, true); assert.equal(pr.lineItems[0].hasUsefulLifeOverOneYear, true); assert.equal(pr.lineItems[0].assetClass, "semiExpendable");
    const line = { ...pr.lineItems[0], hasUsefulLifeOverOneYear: "no" };
    pr = await call(prApi.updatePr, requester, { id: pr.id }, { isEmergency: "false", justificationStatus: "notApplicable", justification: "", lineItems: [line] });
    assert.equal(pr.isEmergency, false); assert.equal(pr.lineItems[0].hasUsefulLifeOverOneYear, false); assert.equal(pr.justificationStatus, "notApplicable");
    await call(prApi.transitionPr, requester,{id:pr.id},{action:"submit"});
    await assert.rejects(call(prApi.transitionPr, head,{id:pr.id},{action:"endorse"}),/BAC Secretariat/);
    const check={decision:"check",reference:"QA-INTAKE-1"};
    await assert.rejects(call(prApi.reviewIntake, requester,{id:pr.id},check),{status:403});
    await call(prApi.listCanvassers,secretariat);
    const bacScope={permissions:new Set(["pr.review","bidding.publish"])};
    await call(prApi.reviewIntake,secretariat,{id:pr.id},{decision:"return",reference:"Confirm detailed specifications"},bacScope);
    assert.equal((await m.PrHeader.findByPk(pr.id)).reviewPacket,null);
    await call(prApi.transitionPr,requester,{id:pr.id},{action:"submit"});
    await call(prApi.reviewIntake, secretariat,{id:pr.id},check,bacScope);
    await assert.rejects(call(prApi.reviewIntake, secretariat,{id:pr.id},check,bacScope),{status:409});
    for (const [action, actor] of [["endorse", head], ["certifyCash", treasurer], ["approve", hope], ["certify", budget], ["obligate", accountant], ["determineMode", chair]]) await call(prApi.transitionPr, actor, { id: pr.id }, { action, procurementModeKey: mode.key, justificationStatus: action === "determineMode" ? "notApplicable" : undefined, ...attendance });
    const reopened = (await call(prApi.listPrs, secretariat)).find((row) => row.id === pr.id);
    assert.equal(reopened.status, "approved"); assert.equal(reopened.modeJustificationStatus, "notApplicable"); assert.match(reopened.lineItems[0].technicalSpecifications, /<text>/); assert.equal(reopened.plannedFundSource, "Test earmarked funding");
    const document = await resolvePlaceholders({ documentType: "purchaseRequest", entityId: pr.id, currentUser: requester });
    assert.equal(document.context.emergency_purchase, "No"); assert.equal(document.context.emergency_justification, "Not Applicable");
    assert.match(document.context.pr_line_items_table, /&lt;text&gt; &amp; symbols/); assert.doesNotMatch(document.context.pr_line_items_table, /<text>/);
  });
  await t.test("Print PR uses the saved request, checks office access and leaves approvals intact",async()=>{
    const req={params:{id:pr.id},currentUser:requester,permissions:new Set(["pr.view"]),ip:"127.0.0.1"};
    const before=(await m.PrHeader.findByPk(pr.id)).toJSON();
    const copy=await buildPrPrint(req);
    for(const value of [pr.prNumber,"PURCHASE REQUEST","QA-INTAKE-1","Department Head","Municipal Treasurer","Municipal Mayor","Cleared for procurement","1,000.00"])
      assert.ok(copy.html.includes(value),value);
    assert.doesNotMatch(copy.html,/<text>|\{pr_[a-z_]+\}/);
    await assert.rejects(buildPrPrint({...req,currentUser:{...requester.get(),departmentId:office.id+1}}),{status:403});
    await assert.rejects(printPr({...req,query:{format:"pdf",revision:"old"}},{setHeader(){}}),{status:409});
    if(process.env.CHROME_PATH){
      const headers={};
      let buffer;
      const {closeBrowser}=await import("../services/pdfRenderer.js");
      try{
        await printPr({...req,query:{format:"pdf",revision:copy.revision}},{
          setHeader:(key,value)=>{headers[key]=value}, send:pdf=>{buffer=pdf}
        });
        assert.equal(headers["Content-Type"],"application/pdf");
        assert.equal(buffer.subarray(0,5).toString(),"%PDF-");
        if(process.env.PR_PRINT_TEST_OUTPUT) await (await import("node:fs/promises")).writeFile(process.env.PR_PRINT_TEST_OUTPUT,buffer);
      } finally {await closeBrowser()}
    }
    assert.deepEqual((await m.PrHeader.findByPk(pr.id)).toJSON(),before);
  });
  await t.test("solicitation details and optional pre-bid No survive saving, reading and publication", async () => {
    await assert.rejects(call(bidding.createRfq, secretariat, {}, { prHeaderId: pr.id, category: "consulting" }), /match the approved procurement plan/);
    rfq = await call(bidding.createRfq, secretariat, {}, { prHeaderId: pr.id, title: "Test solicitation", closingDate: "Pending", openingVenue: "Test meeting room", procurementContactPerson: "Test contact", procurementContactEmail: "contact@example.test", requiredSupplierDocuments: "Applicable test bidding documents" });
    assert.equal(rfq.category, "goods"); assert.equal(rfq.status, "draft"); assert.equal(rfq.closingDate, null); assert.equal(rfq.openingDate, null);
    await assert.rejects(call(schedules.approveSchedule, chair, { id: rfq.id }), /deadline and bid opening/);
    await assert.rejects(call(bidding.publishRfq, secretariat, { id: rfq.id }), /deadline and bid opening/);
    const scheduledDeadline = new Date(Date.now() + 30 * 864e5).toISOString();
    await call(bidding.updateRfqSchedule, secretariat, { id: rfq.id }, { closingDate: scheduledDeadline, openingDate: scheduledDeadline, prebidRequired: false });
    assert.equal(rfq.prebidRequired, false); assert.equal(rfq.prebidAt, null); assert.match(rfq.technicalSpecifications[0].specifications, /<text>/);
    await assert.rejects(call(bidding.updateRfqInformation, secretariat, { id: rfq.id }, { procurementContactEmail: "invalid-email" }), /valid procurement contact email/);
    const blankContact = await call(bidding.updateRfqInformation, secretariat, { id: rfq.id }, { procurementContactEmail: "N/A" });
    assert.equal(blankContact.procurementContactEmail, null);
    await call(bidding.updateRfqInformation, secretariat, { id: rfq.id }, { openingVenue: "Revised test room" });
    await call(schedules.approveSchedule, chair, { id: rfq.id }, { ...attendance });
    await call(bidding.publishRfq, secretariat, { id: rfq.id });
    await assert.rejects(call(bidding.updateRfqInformation, secretariat, { id: rfq.id }, { openingVenue: "Unapproved change" }), /locked/);
    const records = await call(bidding.listRfqs, secretariat, {}, {}, { query: { page: 1, pageSize: 1 } });
    assert.equal(records.rows[0].openingVenue, "Revised test room"); assert.equal(records.total, 1);
    const document = await resolvePlaceholders({ documentType: "invitationToBid", entityId: rfq.id, currentUser: secretariat });
    assert.equal(document.context.bid_opening_venue, "Revised test room"); assert.equal(document.context.bid_opening_datetime, document.context.submission_deadline_datetime);
  });
  await t.test("paper intake accepts missing contacts and retains the same registration on resubmission", async () => {
    const paper = { businessName: "Paper intake supplier", contactPerson: "Test representative", contactEmail: "N/A", contactPhone: "Not Available", documents: [{ docType: "philgeps", label: "Test registration document" }] };
    const recorded = await call(vendorApi.recordCounterSubmission, secretariat, {}, paper);
    assert.equal(recorded.contactEmail, null);
    assert.equal(recorded.contactPhone, null);
    await assert.rejects(call(vendorApi.recordCounterSubmission, secretariat, {}, paper), /already has/);
    await assert.rejects(call(vendorApi.reviewVendor, chair, { id: recorded.id }, { decision: "verify", ...attendance }), /no email address/);
    await call(vendorApi.reviewVendor, chair, { id: recorded.id }, { decision: "return", remarks: "Confirm the account email.", ...attendance });
    const completed = { ...paper, contactEmail: "paper@example.test" };
    await assert.rejects(call(vendorApi.recordCounterSubmission, secretariat, {}, completed), /returned registration reference/);
    const resubmitted = await call(vendorApi.recordCounterSubmission, secretariat, {}, { ...completed, returnedReferenceCode: recorded.referenceCode });
    assert.equal(resubmitted.id, recorded.id);
    assert.equal(resubmitted.contactEmail, completed.contactEmail);
    assert.equal(resubmitted.registrationStatus, "submitted");
  });
  await t.test("supplier category persists and signed bid evidence remains sealed before evaluation closes", async () => {
    const recorded = await call(vendorApi.recordCounterSubmission, secretariat, {}, { businessName: "Synthetic supplier", supplierCategory: "Test supplier category", organizationType: "corporation", contactPerson: "Test representative", contactEmail: "vendor@example.test", contactPhone: "", address: "Test address", documents: [{ docType: "philgeps", label: "Test registration document" }], receivedAt: new Date().toISOString().slice(0, 10), receiptConfirmed: true });
    supplier = await user("vendor");
    const vendor = await m.Vendor.findByPk(recorded.id);
    await vendor.update({ userId: supplier.id, registrationStatus: "verified", philgepsMembership:"platinum", philgepsRegistrationNo: "QA-REG", philgepsExpiry: `${year + 1}-12-31` });
    assert.equal((await call(vendorApi.getMyVendorProfile, supplier)).supplierCategory, "Test supplier category");
    const reference = crypto.randomUUID(), ticket = crypto.randomBytes(32).toString("hex");
    await OtpChallenge.create({ reference, purpose: "bidSubmission", codeHash: "test-fixture", deliveredTo: supplier.email, userId: supplier.id, expiresAt: new Date(Date.now() + 600000), consumedAt: new Date(), ticketHash: crypto.createHash("sha256").update(ticket).digest("hex"), ticketExpiresAt: new Date(Date.now() + 600000), contextRef: "rfq", contextId: rfq.id });
    const buffer = Buffer.from("%PDF-1.4\nTest signed document\n%%EOF");
    const signedFile = { buffer, mimetype: "application/pdf", originalname: "signed-test.pdf", size: buffer.length };
    bid = await call(bidding.submitBid, supplier, { id: rfq.id }, { totalBidPrice: 900, reference, ticket, bidSecurityForm: "securingDeclaration" }, { files: {
      signedBidDocument: [signedFile], beneficialOwnershipDeclaration: [{ ...signedFile, originalname: "ownership-test.pdf" }],
    } });
    assert.equal(await m.Document.count({ where: { entityRef: "bid", entityId: bid.id, docType: "signedBidDocument" } }), 1);
    assert.equal(await m.Document.count({ where: { entityRef: "bid", entityId: bid.id, docType: "beneficialOwnershipDeclaration" } }), 1);
    const sealed = await call(bidding.listBidsForRfq, member, { id: rfq.id });
    assert.equal(sealed.blind, true); assert.equal(sealed.bids[0].vendorId, null); assert.deepEqual(sealed.bids[0].evidence, []);
    const access = await documentApi.accessFor({ currentUser: member, permissions: new Set(permissions) }, "bid", bid.id);
    assert.equal(access.read, false, "Raw signed documents stay sealed for evaluators");
  });
  await t.test("complete compliant evaluation records None and all three post-qualification checks govern award eligibility", async () => {
    // Simulate time passing in this disposable fixture. No application schedule
    // or live deadline is altered, and the actual close/open guards still run.
    const elapsedDeadline = new Date(Date.now() - 1800000);
    await m.Rfq.update({ closingDate: elapsedDeadline, openingDate: elapsedDeadline }, { where: { id: rfq.id } });
    await call(bidding.closeRfq, secretariat, { id: rfq.id });
    assert.equal((await m.Rfq.findByPk(rfq.id)).philgepsPostedAt,null);
    await assert.rejects(call(bidding.openBids, secretariat, {id:rfq.id}), /Verify timely/);
    const evidence = await import("../controllers/procurementEvidenceController.js");
    const past = new Date(Date.now()-10*86400000);
    await m.Rfq.update({schedulePublishedAt:new Date(past.getTime()-10000)},{where:{id:rfq.id}});
    await m.Announcement.create({rfqId:rfq.id,title:rfq.title,body:"Fictional RFQ notice",status:"published",publishedAt:past});
    for(const channel of ["philgeps","premises"]) {
      const row = await call(evidence.saveEvidence,secretariat,{id:rfq.id},{channel,eventAt:past.toISOString(),reference:"TEST-"+channel,proof:"TEST file 001"});
      const params = {id:rfq.id,recordId:row.id};
      const review = {status:"verified",remarks:"Checked fictional record."};
      await assert.rejects(call(evidence.reviewEvidence,secretariat,params,review),/separate reviewer/);
      await call(evidence.reviewEvidence,chair,params,review);
    }
    assert.equal((await m.Rfq.findByPk(rfq.id)).philgepsReference,"TEST-philgeps");
    await call(bidding.openBids, secretariat, { id: rfq.id }, { witnesses: "Test witness" });
    const abstract = await call(bidding.abstractOfBids,secretariat,{id:rfq.id});
    assert.equal(abstract.abc,1000);
    await call(twgApi.declareTwgConflict, twg, { id: rfq.id }, { declared: true });
    await call(twgApi.saveTwg, twg, { bidId: bid.id }, { status: "submitted", requirements: [{ requirement: "Test specification", complianceStatus: "compliant", findings: "Test evidence verified" }], recommendation: "compliant", remarks: "Test specification satisfied." });
    const checks = Object.fromEntries(COMPLIANCE_REQUIREMENTS.goods.map((row) => [row.key, "compliant"]));
    await call(evaluation.submitEvaluation, member, { bidId: bid.id }, { noConflictDeclared: true, criteriaBreakdown: checks, verdict: "passed", recommendation: "Proceed to mandatory supplier verification." });
    assert.equal((await m.Evaluation.findOne({ where: { bidId: bid.id } })).failureReason, "none");
    await call(evaluation.closeEvaluation, chair, { id: rfq.id }, attendance);
    await assert.rejects(call(bidding.submitPostQualification, member, { bidId: bid.id }, { result: "passed", checklist: { legal: "ok", technical: "notApplicable", financial: "ok" } }), /mandatory checks/);
    const passed = { result: "passed", checklist: { legal: "ok", technical: "ok", financial: "ok" } };
    await assert.rejects(call(bidding.submitPostQualification, member, { bidId: bid.id }, passed), /beneficial ownership declaration/);
    await call(bidding.submitPostQualification, member, { bidId: bid.id }, { ...passed, ownershipDeclarationReviewed: true });
    const reopened = await call(bidding.listBidsForRfq, chair, { id: rfq.id });
    assert.equal(reopened.bids[0].postQualifications[0].result, "passed");
    const ownership = reopened.bids[0].evidence.find((row) => row.docType === "beneficialOwnershipDeclaration");
    assert.ok(ownership?.checksum);
    assert.deepEqual((await m.PostQualification.findOne({ where: { bidId: bid.id } })).checklist.beneficialOwnership, { documentId: ownership.id, checksum: ownership.checksum, reviewed: true });
    const signed = reopened.bids[0].evidence.find((row) => row.docType === "signedBidDocument");
    const headers = {}; let downloaded;
    await documentApi.downloadDocument({ currentUser: member, permissions: new Set(permissions), params: { id: signed.id } }, { setHeader(key, value) { headers[key] = value; }, send(value) { downloaded = value; } });
    assert.deepEqual(downloaded, Buffer.from("%PDF-1.4\nTest signed document\n%%EOF")); assert.equal(headers["X-Content-Type-Options"], "nosniff");
    award = await call(bidding.recommendAward, chair, { bidId: bid.id }, { ...attendance, resolutionNo: "QA-BAC-001" });
    await assert.rejects(call(bidding.recordAwardReceipt, secretariat, { id: award.id }, { supplierReceivedAt: new Date().toISOString().slice(0, 10) }), /Issue the approved/);
  });
  await t.test("existing NOA reference, issue date and supplier receipt are retained without skipping approvals", async () => {
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    await assert.rejects(call(bidding.approveAward, chair, { id: award.id }, {}), /own award/);
    await call(bidding.approveAward, hope, { id: award.id }, { noaDate: today, externalNoaNumber: "QA-EXTERNAL-NOA" });
    await assert.rejects(call(bidding.recordAwardReceipt, secretariat, { id: award.id }, { supplierReceivedAt: "2000-01-01" }), /precede/);
    m.AuditLog.addHook("beforeCreate", "receiptFailure", () => { throw new Error("Test audit failure"); });
    await assert.rejects(call(bidding.recordAwardReceipt, secretariat, { id: award.id }, { supplierReceivedAt: today }), /audit failure/);
    m.AuditLog.removeHook("beforeCreate", "receiptFailure");
    assert.equal((await m.Award.findByPk(award.id)).supplierReceivedAt, null);
    await call(bidding.recordAwardReceipt, secretariat, { id: award.id }, { supplierReceivedAt: today });
    const reopened = (await call(bidding.listAwards, secretariat)).find((row) => row.id === award.id);
    assert.equal(reopened.externalNoaNumber, "QA-EXTERNAL-NOA"); assert.equal(reopened.noaDate, today); assert.equal(reopened.supplierReceivedAt, today); assert.equal(reopened.status, "issued"); assert.equal(reopened.awardBasis, "LCRB"); assert.equal(reopened.resolutionNo, "QA-BAC-001");
    const document = await resolvePlaceholders({ documentType: "noticeOfAward", entityId: award.id, currentUser: secretariat });
    assert.equal(document.context.existing_noa_number, "QA-EXTERNAL-NOA"); assert.ok(document.context.supplier_receipt_date); assert.equal(document.context.supplier_category, "Test supplier category");
    assert.deepEqual(await migrateProcurementInformation(), { added: [], changed: [] });
    assert.equal((await verifyChain()).intact, true);
  });
  await t.test("a saved partial contract completes through security, signatures, delivery and payment", async () => {
    const drafting = { permissions: new Set(["contract.draft"]) };
    const signing = { permissions: new Set(["contract.sign"]) };
    const supplierScope = { permissions: new Set(["delivery.submitInvoice"]) };
    const inspection = { permissions: new Set(["delivery.report"]) };
    const draft = await call(contracts.createContract, secretariat, {}, { awardId: award.id, contractDays: "Pending", deliveryDeadline: "Not Available" }, drafting);
    const params = { id: draft.id };
    assert.equal(draft.contractDays, null); assert.equal(draft.deliveryDeadline, null); assert.equal(draft.status, "draft");
    await assert.rejects(call(contracts.issueForSignature, secretariat, params, {}, drafting), /contract period/);
    await assert.rejects(call(contracts.createContract, secretariat, {}, { awardId: award.id }, drafting), /already has a contract/);
    const updated = await call(contracts.updateContractDraft, secretariat, params, { contractDays: 30, amount: 1 }, drafting);
    assert.equal(updated.contractDays, 30); assert.equal(updated.amount, 900);
    await call(contracts.issueForSignature, secretariat, params, {}, drafting);
    await assert.rejects(call(contracts.updateContractDraft, secretariat, params, { contractDays: 1 }, drafting), /Only a draft/);
    await assert.rejects(call(contracts.signContract, hope, params, {}, signing), /performance security/);
    await assert.rejects(call(contracts.postPerformanceSecurity, secretariat, params, { form: "cash", amount: "Pending" }, drafting), /actually posted/);
    await assert.rejects(call(contracts.postPerformanceSecurity, requester, params, { form: "cash", amount: 45 }, supplierScope), { status: 403 });
    await call(contracts.postPerformanceSecurity, supplier, params, { form: "cash", amount: 45 }, supplierScope);
    await call(contracts.signContract, hope, params, {}, signing);
    const active = await call(contracts.signContract, supplier, params, {}, supplierScope);
    assert.equal(active.status, "active");
    await assert.rejects(call(contracts.reportDelivery, supplier, params, {}, supplierScope), /No Notice to Proceed/);
    await call(contracts.issueNoticeToProceed, hope, params, {}, signing);
    const delivery = await call(contracts.reportDelivery, supplier, params, { description: "None", deliveredAt: "N/A" }, supplierScope);
    const storedDelivery = await m.Delivery.findByPk(delivery.id);
    assert.equal(storedDelivery.description, null);
    assert.equal(storedDelivery.deliveredAt, null);
    const claim = { contractId: draft.id, deliveryId: delivery.id, amount: 900 };
    await assert.rejects(call(payments.submitInvoice, supplier, {}, claim, supplierScope), /accepted delivery/);
    await assert.rejects(call(contracts.inspectDelivery,{...head.get({plain:true}),departmentId:null},{deliveryId:delivery.id},{result:"accepted",acceptedValue:900},{permissions:new Set(["delivery.report"])}),{status:403});
    const receivedItems=await handoverCase({call,assert,contracts,contractId:draft.id,delivery,head,secretariat});
    await call(contracts.inspectDelivery, head, { deliveryId: delivery.id }, { result: "accepted",receivedItems, acceptedValue: "Not Available" }, inspection);
    const invoice = await call(payments.submitInvoice, supplier, {}, claim, supplierScope);
    await call(payments.certifyInvoice, accountant, { id: invoice.id }, { decision: "certify" });
    const voucher = await m.Payment.findOne({ where: { invoiceId: invoice.id } });
    await assert.rejects(call(payments.releasePayment, accountant, { paymentId: voucher.id }, { method: "bankTransfer" }), { status: 403 });
    await assert.rejects(call(payments.releasePayment, treasurer, { paymentId:voucher.id }, {method:"bankTransfer"}), /voucher approval/);
    await call(payments.approveVoucher,hope,{paymentId:voucher.id},documentedVoucher);
    await call(payments.releasePayment, treasurer, { paymentId: voucher.id }, { method: "bankTransfer", reference: "N/A" });
    assert.equal((await m.Payment.findByPk(voucher.id)).reference, null);
    assert.equal((await m.Contract.findByPk(draft.id)).status, "completed");
    assert.equal((await m.Invoice.findByPk(invoice.id)).status, "paid");
    const { readBudgetYearEnd } = await import("../services/budgetYearEndBalances.js");
    const [report] = await readBudgetYearEnd([funding]);
    const project = report.projects.find(r=>r.id===app.id);
    assert.equal(project.packages[0].biddingDifference,100);
    assert.equal(project.recordedPayments,900);
    assert.equal(project.validatedSavings,0);
    assert.equal((await verifyChain()).intact, true);
  });

  await t.test("Direct Acquisition uses a receipt, one reviewed voucher and the originating ORS without a PO", async()=>{
    const {directPurchase}=await import("../controllers/directPurchaseController.js");
    const {readBudgetYearEnd}=await import("../services/budgetYearEndBalances.js");
    const [da]=await m.ProcurementMode.findOrCreate({where:{key:"directAcquisition"},defaults:{name:"Direct Acquisition"}});
    const plan=await m.AppEntry.create({projectTitle:"QA ICT servicing",implementingUnitId:office.id,category:"goods",abc:500,
      fiscalYear:year,appropriationId:funding.id,sourcingProfile:"nonCse",status:"locked",procurementMode:da.key});
    const direct=await m.PrHeader.create({prNumber:"QA-DA-1",appEntryId:plan.id,departmentId:office.id,requesterId:requester.id,
      totalAmount:500,procurementModeId:da.id,status:"approved",reviewPacket:{checked:{reference:"test"}}});
    await m.Obligation.create({prHeaderId:direct.id,amount:500,appropriationId:funding.id,obligationNo:"QA-DA-ORS",status:"obligated",certifiedAt:new Date()});
    const id={id:direct.id};
    const auth={action:"authorize",method:"reimbursement",channel:"offShelf",supplier:"QA shop",verification:"Item in stock, known capable supplier",reference:"QA-authority"};
    const expense={action:"claim",amount:450,receiptNo:"QA-receipt",payee:head.name,acceptance:"QA acceptance",purchasedOn:new Date(Date.now()+28800000).toISOString().slice(0,10)};
    await assert.rejects(call(directPurchase,requester,id,auth,{permissions:new Set(["pr.create"])}),{status:403});
    await call(directPurchase,hope,id,auth);
    await assert.rejects(call(directPurchase,head,id,expense),/proof of purchase/);
    await proof(call,head,"pr.endorse","prPacket",direct.id,"directReceipt");
    await assert.rejects(call(directPurchase,head,id,{...expense,amount:501}),/within the PR/);
    const record=await call(directPurchase,head,id,expense);
    await assert.rejects(call(directPurchase,head,id,expense),{status:409});
    const invoice={id:record.invoiceId};
    const list=await call(payments.listInvoices,accountant,{}, {},{permissions:new Set(["payment.view"]),query:{fiscalYear:year}});
    assert.ok(list.some(r=>r.directPrId===direct.id));
    await call(payments.certifyInvoice,accountant,invoice,{decision:"return",remarks:"Verify reference"});
    const corrected=await call(directPurchase,head,id,{...expense,receiptNo:"corrected"});
    assert.equal(record.invoiceId,corrected.invoiceId);
    await call(payments.certifyInvoice,accountant,invoice,{decision:"certify",basis:"QA tax review",ewtAmount:0,vatWithheldAmount:0,otherDeductions:0});
    const voucher=await m.Payment.findOne({where:{invoiceId:invoice.id}});
    await call(payments.approveVoucher,hope,{paymentId:voucher.id},documentedVoucher);
    await call(payments.releasePayment,treasurer,{paymentId:voucher.id},{method:"bankTransfer",reference:"TEST-DA"});
    const [report]=await readBudgetYearEnd([funding]);
    assert.equal(report.projects.find(r=>r.id===plan.id).recordedPayments,450);
    assert.equal((await m.PrHeader.findByPk(direct.id)).directPurchase.stage,"paid");
  });
  await t.test("Municipal Engineering SVP from checklist to two settled deliveries and public reporting", async () => {
    const {runEngineeringCase}=await import("./engineeringDefense.mjs");
    await runEngineeringCase({m,call,office,requester,secretariat,chair,head,year,program,hope,budget,treasurer,accountant,
      member,twg,supplier,attendance,requiredDate,appApi,prApi,bidding,schedules,twgApi,evaluation,contracts,payments,
      COMPLIANCE_REQUIREMENTS,OtpChallenge,verifyChain});
  });

  await t.test("APP reservations exclude returned and draft PRs and serialize competing submissions", async () => {
    const plan = await m.AppEntry.create({ projectTitle:"Engineering reservation check", fiscalYear:year,abc:200000,
      implementingUnitId:office.id,category:"goods",status:"locked",planStage:app.planStage,appropriationId:funding.id });
    for(const [status,totalAmount] of [["approved",100000],["pendingDepartmentHeadEndorsement",50000],["returned",20000],["draft",30000]])
      await m.PrHeader.create({prNumber:"SIM-"+status,status,totalAmount,appEntryId:plan.id,departmentId:office.id,
        requesterId:requester.id,dateRequired:requiredDate,purpose:"Reservation test"});
    const balance=await prApi.remainingBalanceFor(plan.id);
    assert.deepEqual([balance.remaining,balance.pending,balance.approved],[50000,50000,100000]);
    const create=unitCost=>call(prApi.createPr,requester,{}, {appEntryId:plan.id,purpose:"Engineering survey equipment",dateRequired:requiredDate,
      isEmergency:false,justificationStatus:"notApplicable",lineItems:[{description:"Survey equipment",unit:"kit",quantity:1,
        technicalSpecifications:"Weather resistant kit",hasUsefulLifeOverOneYear:false,unitCost}]});
    await assert.rejects(create(50001),/remaining balance/);
    const drafts=[await create(30000),await create(30000)];
    const results=await Promise.allSettled(drafts.map(row=>call(prApi.transitionPr,requester,{id:row.id},{action:"submit"})));
    assert.equal(results.filter(r=>r.status==="fulfilled").length,1,JSON.stringify(results));
    assert.match(results.find(r=>r.status==="rejected").reason.message,/remaining balance/);
    assert.equal((await prApi.remainingBalanceFor(plan.id)).remaining,20000);
  });

  await t.test("demo bid envelopes submit together, remain confidential by stage, and require financial verification", async () => {
    const { BID_ENVELOPE_ENTITY, TECHNICAL_ENVELOPE, FINANCIAL_ENVELOPE } = await import("../services/bidEnvelopes.js");
    process.env.BUDGETPRO_DEMO_BID_ENVELOPES = "true";
    process.env.BUDGETPRO_DEMO_BID_KEY = crypto.randomBytes(32).toString("hex");
    const future = new Date(Date.now() + 600_000);
    const opportunity = await m.Rfq.create({ referenceNo: "ITB-ENVELOPES-QA", title: "Demo envelopes", abc: 2000, category: "goods",
      closingDate: future, openingDate: future, procurementModeId: mode.id, status: "published", twgRequired: false });
    const vendor = await m.Vendor.findOne({ where: { userId: supplier.id } });
    const otherSupplier = await user("vendor", "sealed");
    const otherVendor = await m.Vendor.create({ businessName: "Another synthetic bidder", userId: otherSupplier.id, registrationStatus: "verified" });
    const expiry = `${year + 1}-12-31`;
    const membership = (vendor, value) => call(vendorApi.updatePhilgepsMembership, chair, { id: vendor.id }, {
      philgepsMembership: value, philgepsRegistrationNo: `QA-DEMO-${vendor.id}`, philgepsExpiry: expiry,
    });
    assert.equal((await membership(vendor, "red")).philgepsExpiry, null);
    assert.equal((await call(vendorApi.getMyVendorProfile, supplier)).philgepsMembership, "red");

    const upload = (name, text) => {
      const buffer = Buffer.from(`%PDF-1.4\n${text}\n%%EOF`);
      return { buffer, mimetype: "application/pdf", originalname: name, size: buffer.length };
    };
    const technical = upload("a-technical.pdf", "Synthetic technical bundle");
    const financial = upload("b-financial.pdf", "Synthetic financial bundle");
    const files = { technicalEnvelope: [technical], financialEnvelope: [financial] };
    const params = { id: opportunity.id };
    const submission = (user, body, files) => call(bidding.submitBid, user, params, { totalBidPrice: 900, ...body }, { files });
    await assert.rejects(call(bidding.requestBidSubmissionCode, supplier, params), /Platinum/);
    await assert.rejects(submission(supplier, {}, files), /Platinum/);
    await membership(vendor, "platinum");
    await membership(otherVendor, "platinum");
    await assert.rejects(submission(supplier, {}, { technicalEnvelope: [technical] }), /both the Technical and Financial/);
    assert.equal(await m.Bid.count({ where: { rfqId: opportunity.id } }), 0);

    const bidTicket = async (user) => {
      const reference = crypto.randomUUID(), ticket = crypto.randomBytes(32).toString("hex");
      await OtpChallenge.create({ reference, purpose: "bidSubmission", codeHash: "test-fixture", deliveredTo: user.email, userId: user.id,
        expiresAt: future, consumedAt: new Date(), ticketHash: crypto.createHash("sha256").update(ticket).digest("hex"),
        ticketExpiresAt: future, contextRef: "rfq", contextId: opportunity.id });
      return { reference, ticket };
    };
    const accepted = await submission(supplier, await bidTicket(supplier), files);
    const receipt = await m.Notification.findOne({ where: { recipientId: supplier.id, type: "bid.received", refId: accepted.id } });
    assert.match(receipt?.body ?? "", new RegExp(`DEMO-BID-${accepted.id}`));
    assert.equal(await m.Notification.count({ where: { recipientId: otherSupplier.id, type: "bid.received" } }), 0);
    const failed = await submission(otherSupplier, await bidTicket(otherSupplier), files);
    assert.equal(accepted.receipt, `DEMO-BID-${accepted.id}`);
    const records = await call(bidding.listMyBidEnvelopes, supplier);
    assert.deepEqual(records.map((entry) => entry.id), [accepted.id]);
    const docs = await m.Document.findAll({ where: { entityRef: BID_ENVELOPE_ENTITY, entityId: accepted.id } });
    assert.equal(docs.length, 2);
    assert.equal(docs[0].uploadedAt.getTime(), docs[1].uploadedAt.getTime());
    assert.equal(docs.some((row) => row.content.includes(technical.buffer) || row.content.includes(financial.buffer)), false);
    const financeFile = docs.find((row) => row.docType === FINANCIAL_ENVELOPE);

    const download = async (user, roleGrants, id) => {
      let response, status = 200;
      await documentApi.downloadDocument({ currentUser: user, permissions: new Set(roleGrants), params: { id }, ip: "127.0.0.1" }, {
        setHeader() {}, status(code) { status = code; return this; }, json(value) { response = value; }, send(value) { response = value; },
      });
      return { response, status };
    };
    assert.equal((await download(member, ["bidding.evaluate"], financeFile.id)).status, 403);
    assert.equal((await download(otherSupplier, ["bidding.submitBid"], financeFile.id)).status, 403);
    assert.deepEqual((await download(supplier, ["bidding.submitBid"], financeFile.id)).response, financial.buffer);
    assert.ok((await call(bidding.listBidsForRfq, member, params)).bids.every((entry) => !entry.envelopes.length && entry.totalBidPrice === null));

    const elapsed = new Date(Date.now() - 60_000);
    await opportunity.update({ closingDate: elapsed, openingDate: elapsed });
    await assert.rejects(submission(supplier, {}, files), /deadline/);
    await call(bidding.closeRfq, secretariat, params);
    await pastNotices(m,opportunity);
    await call(bidding.openBids, secretariat, params);
    const opened = (await call(bidding.listBidsForRfq, member, params)).bids.find((entry) => entry.id === accepted.id);
    assert.deepEqual(opened.envelopes.map((file) => file.docType), [TECHNICAL_ENVELOPE]);
    assert.deepEqual((await download(member, ["bidding.evaluate"], opened.envelopes[0].id)).response, technical.buffer);
    assert.equal((await download(member, ["bidding.evaluate"], financeFile.id)).status, 403);
    const checks = Object.fromEntries(COMPLIANCE_REQUIREMENTS.goods.map((row) => [row.key, "compliant"]));
    await call(evaluation.submitEvaluation, member, { bidId: accepted.id }, { noConflictDeclared: true, criteriaBreakdown: checks,
      verdict: "passed", recommendation: "Open the financial proposal." });
    await call(evaluation.submitEvaluation, member, { bidId: failed.id }, { noConflictDeclared: true, criteriaBreakdown: checks,
      verdict: "failed", remarks: "Missing required specification.", failureReason: "technicalSpecification", recommendation: "Reject the technical proposal." });
    await call(evaluation.closeEvaluation, chair, params, attendance);
    const evaluated = (await call(bidding.listBidsForRfq, member, params)).bids;
    assert.equal(evaluated.find((entry) => entry.id === accepted.id).envelopes.length, 2);
    assert.deepEqual(evaluated.find((entry) => entry.id === failed.id).envelopes.map((file) => file.docType), [TECHNICAL_ENVELOPE]);
    const failedFinance = await m.Document.findOne({ where: { entityRef: BID_ENVELOPE_ENTITY, entityId: failed.id, docType: FINANCIAL_ENVELOPE } });
    assert.equal((await download(member, ["bidding.evaluate"], failedFinance.id)).status, 403);
    assert.equal((await download(twg, ["bidding.technicalInput"], financeFile.id)).status, 403);
    assert.deepEqual((await download(member, ["bidding.evaluate"], financeFile.id)).response, financial.buffer);
    const passed = { result: "passed", checklist: { legal: "ok", technical: "ok", financial: "ok" } };
    await assert.rejects(call(bidding.submitPostQualification, member, { bidId: accepted.id }, passed), /signed financial envelope/);
    assert.equal((await call(bidding.submitPostQualification, member, { bidId: accepted.id }, { ...passed, financialEnvelopeReviewed: true })).result, "passed");
    assert.equal((await verifyChain()).intact, true);
  });
});
