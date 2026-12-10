import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import mysql from "mysql2/promise";

test(
  "Function 3: Proposals-to-Procurement linking, PPMP vs APP separation, carry-forward & 12-stage traceability",
  { skip: process.env.RUN_PROCUREMENT_DB_TESTS !== "1", timeout: 240000 },
  async (t) => {
    const scratch = `impbbms_prop_proc_${crypto.randomBytes(8).toString("hex")}`;
    const port = Number(process.env.PROCUREMENT_TEST_DB_PORT ?? 3306);
    Object.assign(process.env, {
      DB_HOST: "127.0.0.1",
      DB_PORT: String(port),
      DB_NAME: scratch,
      DB_USER: "root",
      DB_PASSWORD: "",
      NODE_ENV: "test",
    });

    const admin = await mysql.createConnection({ host: "127.0.0.1", port, user: "root", password: "" });
    await admin.query(`CREATE DATABASE \`${scratch}\``);
    let m;
    t.after(async () => {
      if (m) await m.sequelize.close();
      assert.match(scratch, /^impbbms_prop_proc_[a-f0-9]{16}$/);
      await admin.query(`DROP DATABASE \`${scratch}\``);
      await admin.end();
    });

    m = await import("../models/index.js");
    await m.sequelize.sync();

    const {
      ensureProposalsToProcurementColumns,
      migrateProposalsToProcurement,
      PROPOSALS_TO_PROCUREMENT_MIGRATION_KEY,
    } = await import("../services/migrateProposalsToProcurement.js");
    const appApi = await import("../controllers/appEntryController.js");
    const apprApi = await import("../controllers/appropriationController.js");
    const budgetPrepApi = await import("../controllers/budgetPreparationController.js");
    const budgetProposalApi = await import("../controllers/budgetProposalController.js");
    const traceApi = await import("../controllers/traceabilityController.js");
    const { ROLE_PERMISSIONS } = await import("../config/permissionMatrix.js");
    const { attachRecordChangeAudit, withRecordChangeAudit } = await import("../services/recordChangeAudit.js");
    attachRecordChangeAudit();

    const call = async (handler, actor, params = {}, body = {}, query = {}, permissionsOverride = null) => {
      const permissions = permissionsOverride ?? new Set(ROLE_PERMISSIONS[actor.Role.key] ?? []);
      const req = { currentUser: actor, permissions, params, body, query, ip: "127.0.0.1" };
      const res = {
        statusCode: 200,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(value) {
          this.body = value;
          return this;
        },
      };
      await withRecordChangeAudit(req, () => handler(req, res));
      assert.ok(res.statusCode < 400, res.body?.message);
      return res.body;
    };

    const roleRecords = {};
    for (const key of [
      "systemAdministrator",
      "budgetOfficer",
      "headOfOffice",
      "departmentRequester",
      "bacSecretariat",
      "bacChairperson",
      "bacViceChairperson",
      "bacMember",
      "hope",
      "observer",
      "internalAuditor",
    ]) {
      roleRecords[key] = await m.Role.create({ key, name: key });
    }

    const mkUser = async (name, email, roleKey, departmentId) => {
      const user = await m.User.create({
        name,
        email,
        password: "ExamplePassword123!",
        status: "active",
        roleId: roleRecords[roleKey].id,
        departmentId,
      });
      user.Role = roleRecords[roleKey];
      return user;
    };

    const sysDept = await m.Department.create({ code: "MBO", name: "Municipal Budget Office", type: "support" });
    const engrDept = await m.Department.create({ code: "ENGR", name: "Municipal Engineering Office", type: "endUser" });
    const healthDept = await m.Department.create({ code: "MHO", name: "Municipal Health Office", type: "endUser" });
    const engrDivCivil = await m.Department.create({
      code: "ENGR-CIVIL",
      name: "Civil Works Division",
      type: "endUser",
      unitType: "division",
      parentDepartmentId: engrDept.id,
    });
    const engrDivMech = await m.Department.create({
      code: "ENGR-MECH",
      name: "Mechanical Division",
      type: "endUser",
      unitType: "division",
      parentDepartmentId: engrDept.id,
    });

    const budgetOfficer = await mkUser("Budget Officer", "bo@test.local", "budgetOfficer", sysDept.id);
    const hopeUser = await mkUser("Municipal Mayor", "mayor@test.local", "hope", sysDept.id);
    const bacSec = await mkUser("BAC Secretariat", "bacsec@test.local", "bacSecretariat", sysDept.id);
    const bacChair = await mkUser("BAC Chair", "bacchair@test.local", "bacChairperson", sysDept.id);
    const bacVice = await mkUser("BAC Vice", "bacvice@test.local", "bacViceChairperson", sysDept.id);
    const bacMember1 = await mkUser("BAC Member 1", "bacm1@test.local", "bacMember", sysDept.id);
    const bacMember2 = await mkUser("BAC Member 2", "bacm2@test.local", "bacMember", sysDept.id);
    const bacMember3 = await mkUser("BAC Member 3", "bacm3@test.local", "bacMember", sysDept.id);
    const engrHead = await mkUser("Engr Head", "engrhead@test.local", "headOfOffice", engrDept.id);
    const civilReq = await mkUser("Civil Req", "civil@test.local", "departmentRequester", engrDivCivil.id);
    const mechReq = await mkUser("Mech Req", "mech@test.local", "departmentRequester", engrDivMech.id);
    const healthReq = await mkUser("Health Req", "health@test.local", "departmentRequester", healthDept.id);
    const observerUser = await mkUser("Observer", "obs@test.local", "observer", sysDept.id);

    await engrDept.update({ headUserId: engrHead.id });

    await m.SystemSetting.findOrCreate({
      where: { key: "lgu.profile" },
      defaults: { value: JSON.stringify({ name: "Roxas Test LGU", lguType: "municipality", incomeClass: "1st", svpCeiling: 400000 }) },
    });

    const svpMode = await m.ProcurementMode.create({
      key: "smallValueProcurement",
      name: "Small Value Procurement",
      citation: "RA 12009 Sec. 34",
      isDefault: false,
      requiresJustification: true,
    });
    await m.ProcurementMode.create({
      key: "competitiveBidding",
      name: "Competitive Bidding",
      citation: "RA 12009 Sec. 26",
      isDefault: true,
    });

    await t.test("idempotent schema migration adds AppEntries.budgetProposalLineId and migration marker", async () => {
      const qi = m.sequelize.getQueryInterface();
      const appTable = String(m.AppEntry.getTableName());
      const descBefore = await qi.describeTable(appTable);
      if (descBefore.budgetProposalLineId) {
        try {
          const indexes = await qi.showIndex(appTable);
          const idx = indexes.find((i) => i.name === "idx_appentries_budget_proposal_line");
          if (idx) await qi.removeIndex(appTable, "idx_appentries_budget_proposal_line");
        } catch {
          /* ignore */
        }
        await qi.removeColumn(appTable, "budgetProposalLineId");
      }

      const first = await ensureProposalsToProcurementColumns({ queryInterface: qi });
      assert.ok(first.added.some((col) => col.toLowerCase().endsWith(".budgetproposallineid")));

      const second = await migrateProposalsToProcurement();
      assert.deepEqual(second.added, []);

      const marker = await m.SystemSetting.findOne({ where: { key: PROPOSALS_TO_PROCUREMENT_MIGRATION_KEY } });
      assert.equal(marker?.value, "complete");
    });

    const cdp = await m.DevelopmentPlan.create({
      title: "CDP 2027-2029",
      startYear: 2027,
      endYear: 2029,
      status: "adopted",
      resolutionNo: "SB-RES-2027-01",
      adoptedAt: "2026-08-01",
      preparedById: hopeUser.id,
    });
    const goal = await m.DevelopmentGoal.create({
      developmentPlanId: cdp.id,
      title: "Farm-to-Market Access & Drainage",
      sector: "infrastructure",
      isMayorPriority: true,
      priorityRank: 1,
      priorityFiscalYear: 2027,
      status: "active",
    });
    const prog = await m.InvestmentProgram.create({
      fiscalYear: 2027,
      title: "AIP FY 2027",
      status: "adopted",
      developmentPlanId: cdp.id,
    });
    const aipCivil = await m.AipEntry.create({
      investmentProgramId: prog.id,
      developmentGoalId: goal.id,
      reference: "AIP-2027-01",
      title: "Drainage Concrete Rehabilitation",
      expectedOutput: "500m reinforced drainage canal",
      expenseClass: "mooe",
      fund: "generalFund",
      papCode: "8000-01",
      estimatedCost: 500000,
      implementingUnitId: engrDept.id,
      status: "planned",
    });
    const aipHealth = await m.AipEntry.create({
      investmentProgramId: prog.id,
      developmentGoalId: goal.id,
      reference: "AIP-2027-02",
      title: "RHU Laboratory Supplies",
      expenseClass: "mooe",
      fund: "generalFund",
      estimatedCost: 200000,
      implementingUnitId: healthDept.id,
      status: "planned",
    });

    const execBudget = await call(budgetPrepApi.createBudget, budgetOfficer, {}, {
      fiscalYear: 2027,
      investmentProgramId: prog.id,
    });

    const engrProposal = await call(budgetProposalApi.createProposal, engrHead, {}, {
      executiveBudgetId: execBudget.id,
      lines: [
        {
          title: "Civil Works Culvert Precast Materials",
          expenseClass: "mooe",
          fund: "generalFund",
          papCode: "8000-01",
          proposedAmount: 300000.5,
          divisionId: engrDivCivil.id,
          aipEntryId: aipCivil.id,
        },
        {
          title: "Central Engineering Survey Gear",
          expenseClass: "mooe",
          fund: "generalFund",
          proposedAmount: 80000,
        },
      ],
    });
    const civilPropLine = engrProposal.lines[0];

    const healthProposal = await call(budgetProposalApi.createProposal, healthReq, {}, {
      executiveBudgetId: execBudget.id,
      lines: [
        {
          title: "Medical Reagents",
          expenseClass: "mooe",
          fund: "generalFund",
          proposedAmount: 100000,
          aipEntryId: aipHealth.id,
        },
      ],
    });
    const healthPropLine = healthProposal.lines[0];

    let indicative1;
    let final1;
    let appr1;

    await t.test("indicative PPMP links to BudgetProposalLine, enforces centavo ceiling & department/division/AIP guards", async () => {
      // Civil requester sees ENGR proposal lines, NOT MHO lines
      const opts = await call(appApi.getProposalLineOptions, civilReq, {}, {}, { fiscalYear: 2027, implementingUnitId: engrDivCivil.id });
      assert.ok(opts.some((o) => o.id === civilPropLine.id));
      assert.equal(opts.some((o) => o.id === healthPropLine.id), false);
      const civilOpt = opts.find((o) => o.id === civilPropLine.id);
      assert.equal(civilOpt.remainingIndicativeBalance, 300000.5);

      // Cross-department proposal line rejected
      await assert.rejects(
        call(appApi.createAppEntry, civilReq, {}, {
          projectTitle: "Unauthorized Cross Dept PPMP",
          fiscalYear: 2027,
          planCycle: "indicative",
          abc: 50000,
          category: "goods",
          procurementMode: "smallValueProcurement",
          targetStartQuarter: "Q1",
          targetCompletionQuarter: "Q2",
          budgetProposalLineId: healthPropLine.id,
        }),
        /belongs to another department/i
      );

      // Sibling division cannot consume Civil Works division's dedicated proposal line
      await assert.rejects(
        call(appApi.createAppEntry, mechReq, {}, {
          projectTitle: "Wrong Division PPMP",
          fiscalYear: 2027,
          planCycle: "indicative",
          abc: 50000,
          category: "goods",
          procurementMode: "smallValueProcurement",
          targetStartQuarter: "Q1",
          targetCompletionQuarter: "Q2",
          budgetProposalLineId: civilPropLine.id,
        }),
        /assigned to another division/i
      );

      // Mismatched AIP rejected
      await assert.rejects(
        call(appApi.createAppEntry, civilReq, {}, {
          projectTitle: "Wrong AIP Link",
          fiscalYear: 2027,
          planCycle: "indicative",
          abc: 50000,
          category: "goods",
          procurementMode: "smallValueProcurement",
          targetStartQuarter: "Q1",
          targetCompletionQuarter: "Q2",
          aipEntryId: aipHealth.id,
          budgetProposalLineId: civilPropLine.id,
        }),
        /different investment program|another implementing department/i
      );

      // Create Indicative PPMP #1 omitting aipEntryId -> inherits aipCivil automatically
      indicative1 = await call(appApi.createAppEntry, civilReq, {}, {
        projectTitle: "Precast Box Culvert Lot 1",
        description: "Pre-ordinance indicative PPMP supporting Civil Works proposal line",
        fiscalYear: 2027,
        planCycle: "indicative",
        abc: 200000.25,
        category: "goods",
        procurementMode: "smallValueProcurement",
        targetStartQuarter: "Q1",
        targetCompletionQuarter: "Q2",
        justification: "SVP per RA 12009 ceiling",
        justificationStatus: "provided",
        budgetProposalLineId: civilPropLine.id,
      });
      assert.equal(indicative1.planStage, "ppmp");
      assert.equal(indicative1.isPpmpStage, true);
      assert.equal(indicative1.aipEntryId, aipCivil.id);
      assert.equal(indicative1.budgetProposalLineId, civilPropLine.id);

      // ₱0.01 over remaining 100000.25 must be blocked (100000.26 > 100000.25)
      await assert.rejects(
        call(appApi.createAppEntry, civilReq, {}, {
          projectTitle: "Over-ceiling Lot 2",
          fiscalYear: 2027,
          planCycle: "indicative",
          abc: 100000.26,
          category: "goods",
          procurementMode: "smallValueProcurement",
          targetStartQuarter: "Q2",
          targetCompletionQuarter: "Q3",
          budgetProposalLineId: civilPropLine.id,
        }),
        /exceeds the ₱100,000\.25 remaining/i
      );

      // Exact remaining 100000.25 succeeds, then cancel releases room
      const lot2 = await call(appApi.createAppEntry, civilReq, {}, {
        projectTitle: "Drainage Grates Lot 2",
        fiscalYear: 2027,
        planCycle: "indicative",
        abc: 100000.25,
        category: "goods",
        procurementMode: "smallValueProcurement",
        targetStartQuarter: "Q2",
        targetCompletionQuarter: "Q3",
        budgetProposalLineId: civilPropLine.id,
      });
      await call(appApi.transitionAppEntry, civilReq, { id: lot2.id }, { action: "cancel", remarks: "Consolidated into main lot" });

      const afterCancelOpts = await call(appApi.getProposalLineOptions, civilReq, {}, {}, { fiscalYear: 2027, implementingUnitId: engrDivCivil.id });
      const updatedOpt = afterCancelOpts.find((o) => o.id === civilPropLine.id);
      assert.equal(updatedOpt.remainingIndicativeBalance, 100000.25);

      // Budget deliberation cut (recommendedAmount = 250,000) narrows remaining ceiling dynamically
      await m.BudgetProposalLine.update({ recommendedAmount: 250000, finalAmount: 250000 }, { where: { id: civilPropLine.id } });
      await assert.rejects(
        call(appApi.createAppEntry, civilReq, {}, {
          projectTitle: "Lot After Council Cut",
          fiscalYear: 2027,
          planCycle: "indicative",
          abc: 50000,
          category: "goods",
          procurementMode: "smallValueProcurement",
          targetStartQuarter: "Q3",
          targetCompletionQuarter: "Q4",
          budgetProposalLineId: civilPropLine.id,
        }),
        /exceeds the ₱49,999\.75 remaining/i
      );
    });

    await t.test("Office PPMPs vs Consolidated APP view separation & Carry Forward to Final APP", async () => {
      // Summary while still in PPMP stage
      const sumPpmp = await call(appApi.getAppSummary, civilReq, {}, {}, { fiscalYear: 2027 });
      assert.equal(sumPpmp.ppmpCount, 2); // indicative1 (draft) + lot2 (cancelled, still stage ppmp)
      assert.equal(sumPpmp.consolidatedAppCount, 0);

      // Submit indicative1 -> moves to pendingConsolidation (still PPMP view until consolidated)
      await call(appApi.transitionAppEntry, civilReq, { id: indicative1.id }, { action: "submit" });
      const ppmpList = await call(appApi.listAppEntries, civilReq, {}, {}, { fiscalYear: 2027, view: "ppmp" });
      assert.ok(ppmpList.some((row) => row.id === indicative1.id));

      const emptyCons = await call(appApi.listAppEntries, civilReq, {}, {}, { fiscalYear: 2027, view: "consolidatedApp" });
      assert.equal(emptyCons.some((row) => row.id === indicative1.id), false);

      // Cannot carry forward before enacted appropriation exists
      await assert.rejects(
        call(appApi.carryForwardAppEntry, civilReq, { id: indicative1.id }, {}),
        /No enacted appropriation/i
      );

      // BAC Secretariat consolidates indicative1 -> enters Indicative APP
      const consEntry = await call(
        appApi.transitionAppEntry,
        bacSec,
        { id: indicative1.id },
        {
          action: "consolidate",
          attendingMemberIds: [bacChair.id, bacVice.id, bacMember1.id, bacMember2.id, bacMember3.id],
          presidingMemberId: bacChair.id,
        }
      );
      assert.equal(consEntry.planStage, "indicativeApp");
      assert.equal(consEntry.isConsolidatedAppStage, true);

      const appListAfterCons = await call(appApi.listAppEntries, bacSec, {}, {}, { fiscalYear: 2027, view: "consolidatedApp", planStage: "indicativeApp" });
      assert.ok(appListAfterCons.some((row) => row.id === indicative1.id));

      // Record enacted Appropriation linked to civilPropLine (auto-creates/respects division allocation)
      appr1 = await m.Appropriation.create({
        fiscalYear: 2027,
        ordinanceNo: "ORD-2027-CF",
        ordinanceDate: "2027-01-05",
        type: "annual",
        fund: "generalFund",
        expenseClass: "mooe",
        papCode: "8000-01",
        title: "Civil Works Culvert Precast Materials",
        amount: 250000,
        status: "enacted",
        departmentId: engrDept.id,
        executiveBudgetId: execBudget.id,
        budgetProposalLineId: civilPropLine.id,
        recordedById: budgetOfficer.id,
      });
      await m.DivisionAllocation.create({
        appropriationId: appr1.id,
        divisionId: engrDivCivil.id,
        fiscalYear: 2027,
        amount: 250000,
        status: "active",
        allocatedById: engrHead.id,
      });

      const apprsSerialized = await call(apprApi.listAppropriations, budgetOfficer, {}, {}, { fiscalYear: 2027, budgetProposalLineId: civilPropLine.id });
      assert.equal(apprsSerialized[0].budgetProposalLineId, civilPropLine.id);

      // Carry forward indicative1 into Final PPMP with re-costed ABC = 195000 (auto-resolves appr1!)
      final1 = await call(appApi.carryForwardAppEntry, civilReq, { id: indicative1.id }, { abc: 195000 });
      assert.equal(final1.planCycle, "final");
      assert.equal(final1.planStage, "ppmp");
      assert.equal(final1.status, "draft");
      assert.equal(final1.appropriationId, appr1.id);
      assert.equal(final1.budgetProposalLineId, civilPropLine.id);
      assert.equal(final1.indicativeOriginId, indicative1.id);
      assert.equal(final1.indicativeOrigin?.abcVariance, -5000.25);

      // Duplicate carry-forward blocked with 409
      await assert.rejects(
        call(appApi.carryForwardAppEntry, civilReq, { id: indicative1.id }, {}),
        /already been carried forward/i
      );

      // Advance Final entry all the way to Approved & Locked (Final APP)
      await call(appApi.transitionAppEntry, civilReq, { id: final1.id }, { action: "submit" });
      await call(appApi.transitionAppEntry, bacSec, { id: final1.id }, {
        action: "consolidate",
        attendingMemberIds: [bacChair.id, bacVice.id, bacMember1.id, bacMember2.id, bacMember3.id],
        presidingMemberId: bacChair.id,
      });
      await call(appApi.transitionAppEntry, budgetOfficer, { id: final1.id }, { action: "certify" });
      const lockedFinal = await call(appApi.transitionAppEntry, hopeUser, { id: final1.id }, { action: "approve" });
      assert.equal(lockedFinal.status, "locked");
      assert.equal(lockedFinal.planStage, "finalApp");
    });

    await t.test("12-stage traceability resolves from ProposalLine, Appropriation & AppEntry while enforcing RBAC & sealed bids", async () => {
      await m.MarketScoping.create({
        referenceNo: "MS-2027-001",
        version: 1,
        isLatestRevision: true,
        title: "Culvert Precast Market Study",
        departmentId: engrDivCivil.id,
        appEntryId: final1.id,
        aipEntryId: aipCivil.id,
        budgetProposalLineId: civilPropLine.id,
        fiscalYear: 2027,
        proposedAbc: 195000,
        medianTotalPrice: 170000, // 195000 > 170000 * 1.1 -> triggers ABC_ABOVE_MARKET_MEDIAN warning
        comparableObservationCount: 3,
        suppliersCapableCount: 3,
        status: "verified",
        createdById: civilReq.id,
        verifiedById: bacChair.id,
        verifiedAt: new Date(),
      });

      const pr = await m.PrHeader.create({
        prNumber: "PR-2027-0001",
        purpose: "Purchase precast culvert materials",
        dateRequired: "2027-03-01",
        totalAmount: 190000,
        status: "approved",
        appEntryId: final1.id,
        departmentId: engrDivCivil.id,
        requesterId: civilReq.id,
        procurementModeId: svpMode.id,
      });
      await m.Obligation.create({
        obligationNo: "ORS-2027-0001",
        amount: 190000,
        status: "obligated",
        certifiedAt: new Date(),
        certifiedById: budgetOfficer.id,
        appropriationId: appr1.id,
        prHeaderId: pr.id,
      });
      const rfq = await m.Rfq.create({
        referenceNo: "RFQ-2027-001",
        title: "Precast Culverts RFQ",
        abc: 190000,
        prHeaderId: pr.id,
        appEntryId: final1.id,
        procurementModeId: svpMode.id,
        status: "awarded",
      });
      const vendor = await m.Vendor.create({
        businessName: "Roxas Concrete Builders",
        contactEmail: "builder@test.local",
        tin: "123-456-789-000",
        registrationStatus: "verified",
      });
      const sealedRfq = await m.Rfq.create({
        referenceNo: "RFQ-2027-EPA",
        title: "Active EPA Solicitation",
        abc: 195000,
        appEntryId: indicative1.id,
        procurementModeId: svpMode.id,
        isEarlyProcurement: true,
        status: "published",
      });
      await m.Bid.create({
        rfqId: sealedRfq.id,
        vendorId: vendor.id,
        blindLabel: "Bidder A",
        technicalSubmitted: true,
        financialSealed: true, // MUST remain completely blind + redacted!
        totalBidPrice: 165000,
        status: "submitted",
      });
      await m.Bid.create({
        rfqId: rfq.id,
        vendorId: vendor.id,
        blindLabel: "Bidder A-Award",
        technicalSubmitted: true,
        financialSealed: true, // MUST remain amount: null even on awarded RFQ!
        totalBidPrice: 175000,
        status: "submitted",
      });
      const winBid = await m.Bid.create({
        rfqId: rfq.id,
        vendorId: vendor.id,
        blindLabel: "Bidder B",
        technicalSubmitted: true,
        financialSealed: false,
        totalBidPrice: 182000,
        status: "awarded",
      });
      const award = await m.Award.create({
        noaNumber: "NOA-2027-001",
        noaDate: "2027-02-15",
        rfqId: rfq.id,
        bidId: winBid.id,
        vendorId: vendor.id,
        amount: 182000,
        awardBasis: "LCRB",
        status: "accepted",
      });
      const contract = await m.Contract.create({
        contractNo: "PO-2027-001",
        instrumentType: "purchaseOrder",
        category: "goods",
        awardId: award.id,
        vendorId: vendor.id,
        amount: 182000,
        amountPaid: 180180,
        status: "completed",
      });
      const delivery = await m.Delivery.create({
        contractId: contract.id,
        status: "accepted",
        acceptedValue: 182000,
      });
      const invoice = await m.Invoice.create({
        invoiceNo: "INV-2027-001",
        contractId: contract.id,
        deliveryId: delivery.id,
        vendorId: vendor.id,
        amount: 182000,
        submittedAt: new Date(),
        status: "paid",
      });
      await m.Payment.create({
        disbursementNo: "DV-2027-001",
        invoiceId: invoice.id,
        grossAmount: 182000,
        ewtAmount: 1820,
        amount: 180180,
        status: "released",
        releasedAt: new Date(),
        preparedById: hopeUser.id,
        releasedById: budgetOfficer.id,
      });

      const assertCompleteTrace = (trace) => {
        assert.equal(trace.stages.length, 12);
        assert.equal(trace.stages[0].record.resolutionNo, "SB-RES-2027-01");
        assert.equal(trace.stages[2].record.reference, "AIP-2027-01");
        assert.equal(trace.stages[3].record.proposedAmount, 300000.5);
        assert.equal(trace.stages[4].record.ordinanceNo, "ORD-2027-CF");
        assert.equal(trace.stages[5].record.id, indicative1.id);
        assert.equal(trace.stages[6].record.id, final1.id);
        assert.equal(trace.stages[7].record.referenceNo, "MS-2027-001");
        assert.equal(trace.stages[8].record.items[0].prNumber, "PR-2027-0001");
        assert.equal(trace.stages[9].record.items[0].obligationNo, "ORS-2027-0001");
        assert.equal(trace.stages[10].record.awards[0].noaNumber, "NOA-2027-001");
        assert.equal(trace.stages[11].record.netPaidTotal, 180180);

        // Sealed bid price & blind identity confidentiality check
        const epaRfq = trace.stages[10].record.solicitations.find((s) => s.referenceNo === "RFQ-2027-EPA");
        const epaSealed = epaRfq.bids.find((b) => b.bidder === "Bidder A");
        assert.equal(epaSealed.amount, null);
        assert.equal(epaSealed.blind, true);

        const awardedRfq = trace.stages[10].record.solicitations.find((s) => s.referenceNo === "RFQ-2027-001");
        assert.ok(awardedRfq.bids.some((b) => b.amount === null));
        assert.ok(awardedRfq.bids.some((b) => b.amount === 182000));

        // Waterfall checks
        assert.equal(trace.waterfall.proposedAmount, 300000.5);
        assert.equal(trace.waterfall.finalProposalAmount, 250000);
        assert.equal(trace.waterfall.appropriatedAmount, 250000);
        assert.equal(trace.waterfall.indicativeAbc, 200000.25);
        assert.equal(trace.waterfall.finalAbc, 195000);
        assert.equal(trace.waterfall.marketScopingMedian, 170000);
        assert.equal(trace.waterfall.obligatedTotal, 190000);
        assert.equal(trace.waterfall.awardedTotal, 182000);
        assert.equal(trace.waterfall.netPaidTotal, 180180);

        assert.ok(trace.warnings.some((w) => w.code === "PROPOSAL_REDUCED"));
        assert.ok(trace.warnings.some((w) => w.code === "ABC_ABOVE_MARKET_MEDIAN"));
      };

      const fromApp = await call(traceApi.traceAppEntry, civilReq, { id: final1.id });
      const fromLine = await call(traceApi.traceBudgetProposalLine, civilReq, { lineId: civilPropLine.id });
      const fromAppr = await call(traceApi.traceAppropriation, civilReq, { id: appr1.id });

      assertCompleteTrace(fromApp);
      assertCompleteTrace(fromLine);
      assertCompleteTrace(fromAppr);

      // Department isolation enforced across all 3 anchors
      await assert.rejects(call(traceApi.traceAppEntry, healthReq, { id: final1.id }), { status: 403 });
      await assert.rejects(call(traceApi.traceBudgetProposalLine, healthReq, { lineId: civilPropLine.id }), { status: 403 });
      await assert.rejects(call(traceApi.traceAppropriation, healthReq, { id: appr1.id }), { status: 403 });

      // Observer sees published Final APP only; proposal deliberation, market scoping & ORS are restricted
      const obsTrace = await call(traceApi.traceAppEntry, observerUser, { id: final1.id });
      assert.equal(obsTrace.stages[3].status, "restricted");
      assert.equal(obsTrace.stages[7].status, "restricted");
      assert.equal(obsTrace.stages[9].status, "restricted");
      assert.equal(obsTrace.waterfall.proposedAmount, null);
      assert.equal(obsTrace.waterfall.marketScopingMedian, null);
      assert.equal(obsTrace.stages[6].record.id, final1.id);
    });
  }
);
