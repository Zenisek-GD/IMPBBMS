import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import mysql from "mysql2/promise";

test(
  "Function 2: department hierarchy, division allocations, RBAC scoping, chargeability, ledger & DSS",
  { skip: process.env.RUN_PROCUREMENT_DB_TESTS !== "1", timeout: 240000 },
  async (t) => {
    const scratch = `impbbms_division_budget_${crypto.randomBytes(8).toString("hex")}`;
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
      assert.match(scratch, /^impbbms_division_budget_[a-f0-9]{16}$/);
      await admin.query(`DROP DATABASE \`${scratch}\``);
      await admin.end();
    });

    m = await import("../models/index.js");
    await m.sequelize.sync();

    const deptApi = await import("../controllers/departmentController.js");
    const apprApi = await import("../controllers/appropriationController.js");
    const appApi = await import("../controllers/appEntryController.js");
    const prApi = await import("../controllers/prController.js");
    const budgetControlApi = await import("../controllers/budgetControlController.js");
    const budgetPrepApi = await import("../controllers/budgetPreparationController.js");
    const budgetProposalApi = await import("../controllers/budgetProposalController.js");
    const marketScopingApi = await import("../controllers/marketScopingController.js");

    const { buildLedger } = await import("../services/budgetLedger.js");
    const { listPublicProjects } = await import("../services/projectLifecycle.js");
    const { detectProcurementSplittingRisks } = await import("../services/dssRiskEngine.js");
    const { verifyChain } = await import("../services/auditLog.js");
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
      "hope",
      "municipalAccountant",
      "municipalTreasurer",
      "sanggunianSecretary",
    ]) {
      assert.ok(ROLE_PERMISSIONS[key]?.length, `Missing permissions for role ${key}`);
      roleRecords[key] = await m.Role.create({ key, name: key });
    }

    const mkUser = async (name, email, roleKey, departmentId) => {
      const user = await m.User.create({
        name,
        email,
        password: "ExamplePassword123!",
        roleId: roleRecords[roleKey].id,
        departmentId,
      });
      user.Role = roleRecords[roleKey];
      return user;
    };

    const sysDept = await m.Department.create({ code: "MBO", name: "Municipal Budget Office", type: "support" });
    const adminUser = await mkUser("Admin", "admin@test.local", "systemAdministrator", sysDept.id);
    const budgetOfficer = await mkUser("Budget Officer", "budget@test.local", "budgetOfficer", sysDept.id);
    const hopeUser = await mkUser("Municipal Mayor", "hope@test.local", "hope", sysDept.id);
    const bacUser = await mkUser("BAC Sec", "bac@test.local", "bacSecretariat", sysDept.id);
    const accountant = await mkUser("Accountant", "acct@test.local", "municipalAccountant", sysDept.id);
    const treasurer = await mkUser("Treasurer", "treas@test.local", "municipalTreasurer", sysDept.id);
    const sbMember = await mkUser("SB Member", "sb@test.local", "sanggunianSecretary", sysDept.id);

    let parentEngr;
    let parentHealth;
    let divRoads;
    let divBuildings;
    let divPharmacy;
    let engrHead;
    let roadsReq;
    let bldgReq;
    let pharmReq;

    await m.SystemSetting.findOrCreate({
      where: { key: "lgu.profile" },
      defaults: {
        value: JSON.stringify({ name: "Roxas Test LGU", svpCeiling: 200000 }),
      },
    });
    await m.ProcurementLimit.create({
      fiscalYear: 2027,
      modeKey: "svp",
      thresholdAmount: 200000,
    }).catch(() => {});

    await t.test("hierarchy CRUD enforces 2-level cap, conversion guards, deactivation guards & enriched directory", async () => {
      parentEngr = await call(deptApi.createDepartment, adminUser, {}, {
        name: "Municipal Engineering Office",
        code: "ENGR",
        type: "endUser",
        unitType: "department",
      });
      parentHealth = await call(deptApi.createDepartment, adminUser, {}, {
        name: "Municipal Health Office",
        code: "MHO",
        type: "endUser",
      });

      divRoads = await call(deptApi.createDepartment, adminUser, {}, {
        name: "Roads & Bridges Division",
        code: "ENGR-RB",
        type: "endUser",
        unitType: "division",
        parentDepartmentId: parentEngr.id,
      });
      divBuildings = await call(deptApi.createDepartment, adminUser, {}, {
        name: "Public Buildings Division",
        code: "ENGR-PB",
        type: "endUser",
        unitType: "division",
        parentDepartmentId: parentEngr.id,
      });
      divPharmacy = await call(deptApi.createDepartment, adminUser, {}, {
        name: "Pharmacy Division",
        code: "MHO-PH",
        type: "endUser",
        unitType: "division",
        parentDepartmentId: parentHealth.id,
      });

      assert.equal(divRoads.unitType, "division");
      assert.equal(divRoads.parentDepartmentId, parentEngr.id);

      // 2-level depth cap: division under a division rejected
      await assert.rejects(
        call(deptApi.createDepartment, adminUser, {}, {
          name: "Pothole Unit",
          code: "ENGR-PU",
          type: "endUser",
          unitType: "division",
          parentDepartmentId: divRoads.id,
        }),
        /top-level department|2-level|division/i
      );

      // Parent with active child divisions cannot be converted to division or deactivated
      await assert.rejects(
        call(deptApi.updateDepartment, adminUser, { id: parentEngr.id }, {
          unitType: "division",
          parentDepartmentId: parentHealth.id,
        }),
        /child division/i
      );
      await assert.rejects(
        call(deptApi.updateDepartment, adminUser, { id: parentEngr.id }, { status: "inactive" }),
        /active division/i
      );

      engrHead = await mkUser("Engr Head", "engrhead@test.local", "headOfOffice", parentEngr.id);
      roadsReq = await mkUser("Roads Requester", "roads@test.local", "departmentRequester", divRoads.id);
      bldgReq = await mkUser("Buildings Requester", "bldg@test.local", "departmentRequester", divBuildings.id);
      pharmReq = await mkUser("Pharmacy Requester", "pharm@test.local", "departmentRequester", divPharmacy.id);

      await call(deptApi.updateDepartment, adminUser, { id: parentEngr.id }, { headUserId: engrHead.id });

      const directory = await call(deptApi.listOfficeDirectory, roadsReq);
      const roadsDir = directory.find((d) => Number(d.id) === Number(divRoads.id));
      assert.equal(roadsDir.unitType, "division");
      assert.equal(roadsDir.parentDepartmentId, parentEngr.id);
      assert.equal(roadsDir.parentCode, "ENGR");
      assert.equal(roadsDir.parentName, "Municipal Engineering Office");
    });

    await t.test("RBAC: Head of Parent manages own divisions & child PRs, while Division Requesters stay isolated", async () => {
      assert.ok(ROLE_PERMISSIONS.headOfOffice.includes("budget.allocateDivisions"));
      assert.ok(ROLE_PERMISSIONS.budgetOfficer.includes("budget.allocateDivisions"));
      assert.ok(!ROLE_PERMISSIONS.departmentRequester.includes("budget.allocateDivisions"));

      const engrAppr = await m.Appropriation.create({
        fiscalYear: 2027,
        ordinanceNo: "ORD-2027-01",
        ordinanceDate: "2027-01-05",
        title: "Engineering Operations",
        amount: 1000.00,
        status: "enacted",
        fund: "generalFund",
        expenseClass: "mooe",
        departmentId: parentEngr.id,
        recordedById: budgetOfficer.id,
      });

      const healthAppr = await m.Appropriation.create({
        fiscalYear: 2027,
        ordinanceNo: "ORD-2027-02",
        ordinanceDate: "2027-01-05",
        title: "Health Operations",
        amount: 500.00,
        status: "enacted",
        fund: "generalFund",
        expenseClass: "mooe",
        departmentId: parentHealth.id,
        recordedById: budgetOfficer.id,
      });

      // Child division cannot directly own an enacted Appropriation (O1)
      await assert.rejects(
        call(apprApi.createAppropriation, budgetOfficer, {}, {
          fiscalYear: 2027,
          ordinanceNo: "ORD-BAD-1",
          ordinanceDate: "2027-01-05",
          title: "Invalid Div Appr",
          amount: 100,
          departmentId: divRoads.id,
        }),
        /parent departments/i
      );

      // Engr Head cannot allocate divisions on Health's appropriation (403)
      await assert.rejects(
        call(apprApi.updateAppropriationDivisions, engrHead, { id: healthAppr.id }, {
          allocations: [{ divisionId: divPharmacy.id, amount: 100, status: "active" }],
        }),
        /permission to allocate funds across this department/i
      );

      // Division requester lacks budget.allocateDivisions (403)
      await assert.rejects(
        call(apprApi.updateAppropriationDivisions, roadsReq, { id: engrAppr.id }, {
          allocations: [{ divisionId: divRoads.id, amount: 100, status: "active" }],
        }),
        /permission/i
      );

      // Centavo rounding overflow must fail (600.01 + 400.00 = 1000.01 > 1000.00)
      await assert.rejects(
        call(apprApi.updateAppropriationDivisions, budgetOfficer, { id: engrAppr.id }, {
          allocations: [
            { divisionId: divRoads.id, amount: 600.01, status: "active" },
            { divisionId: divBuildings.id, amount: 400.00, status: "active" },
          ],
        }),
        /exceed/i
      );

      // Cross-department division must fail
      await assert.rejects(
        call(apprApi.updateAppropriationDivisions, budgetOfficer, { id: engrAppr.id }, {
          allocations: [{ divisionId: divPharmacy.id, amount: 100, status: "active" }],
        }),
        /does not belong/i
      );

      // Exact centavo allocation by Parent Head succeeds: 400.00 to Roads, 300.00 to Buildings -> 300.00 Parent Pool
      const allocated = await call(apprApi.updateAppropriationDivisions, engrHead, { id: engrAppr.id }, {
        allocations: [
          { divisionId: divRoads.id, amount: 400.00, status: "active", remarks: "Road works Q1-Q4" },
          { divisionId: divBuildings.id, amount: 300.00, status: "active", remarks: "Buildings MOOE" },
        ],
      });
      assert.equal(allocated.divisionAllocatedTotal, 700);
      assert.equal(allocated.unallocatedParentPool, 300);

      // Verify audit log written
      const allocAudit = await m.AuditLog.findOne({
        where: { actionType: "budget.division.allocated", entityId: engrAppr.id },
      });
      assert.ok(allocAudit);
      assert.equal(allocAudit.actorId, engrHead.id);
    });

    await t.test("Chargeability ceilings, parent pool protection, closure rules, PR endorsement & ledger rollups", async () => {
      const engrAppr = await m.Appropriation.findOne({ where: { ordinanceNo: "ORD-2027-01" } });
      const prog = await m.InvestmentProgram.create({ fiscalYear: 2027, title: "AIP 2027", status: "adopted" });
      const goal = await m.DevelopmentGoal.create({ title: "Infrastructure Resilience", sector: "economic" });
      // AIP entry belongs to Parent Engineering! Both parent & divisions can cite it.
      const parentAip = await m.AipEntry.create({
        investmentProgramId: prog.id,
        developmentGoalId: goal.id,
        title: "Municipal Road & Building Maintenance",
        estimatedCost: 1000,
        implementingUnitId: parentEngr.id,
        status: "planned",
      });

      // Health pharmacy division has NO active DivisionAllocation on healthAppr -> planning blocked!
      const healthAppr = await m.Appropriation.findOne({ where: { ordinanceNo: "ORD-2027-02" } });
      const healthAip = await m.AipEntry.create({
        investmentProgramId: prog.id,
        developmentGoalId: goal.id,
        title: "Pharmacy Supplies",
        estimatedCost: 500,
        implementingUnitId: parentHealth.id,
        status: "planned",
      });
      await assert.rejects(
        call(appApi.createAppEntry, pharmReq, {}, {
          projectTitle: "Medicine Batch 1",
          abc: 100,
          fiscalYear: 2027,
          planCycle: "final",
          category: "goods",
          procurementMode: "Small Value Procurement",
          targetStartQuarter: "Q1",
          targetCompletionQuarter: "Q2",
          appropriationId: healthAppr.id,
          aipEntryId: healthAip.id,
          implementingUnitId: divPharmacy.id,
        }),
        /no active sub-allocation/i
      );

      // Roads division (400 slice) cannot plan 450
      await assert.rejects(
        call(appApi.createAppEntry, roadsReq, {}, {
          projectTitle: "Oversized Road Patching",
          abc: 450,
          fiscalYear: 2027,
          planCycle: "final",
          category: "goods",
          procurementMode: "Small Value Procurement",
          targetStartQuarter: "Q1",
          targetCompletionQuarter: "Q2",
          appropriationId: engrAppr.id,
          aipEntryId: parentAip.id,
          implementingUnitId: divRoads.id,
        }),
        /exceeds division ENGR-RB/i
      );

      // Roads division plans 250 within its 400 slice (citing Parent's AIP entry)
      const roadsApp = await call(appApi.createAppEntry, roadsReq, {}, {
        projectTitle: "Road Asphalt Patching",
        abc: 250,
        fiscalYear: 2027,
        planCycle: "final",
        category: "goods",
        procurementMode: "Small Value Procurement",
        targetStartQuarter: "Q1",
        targetCompletionQuarter: "Q2",
        appropriationId: engrAppr.id,
        aipEntryId: parentAip.id,
        implementingUnitId: divRoads.id,
      });
      await m.AppEntry.update({ status: "approved" }, { where: { id: roadsApp.id } });

      // Sibling division Requester (Buildings) cannot view Roads APP or file PR on it (403)
      await assert.rejects(
        call(prApi.createPr, bldgReq, {}, {
          appEntryId: roadsApp.id,
          dateRequired: "2027-06-30",
          purpose: "Cross division attempt",
          lineItems: [{ description: "Asphalt", quantity: 1, unit: "lot", unitCost: 100, hasUsefulLifeOverOneYear: false }],
        }),
        /access|permission|own/i
      );

      // Parent Department Head cannot directly plan 350 against central pool (only 300 unallocated!)
      await assert.rejects(
        call(appApi.createAppEntry, engrHead, {}, {
          projectTitle: "Central Pool Oversize",
          abc: 350,
          fiscalYear: 2027,
          planCycle: "final",
          category: "goods",
          procurementMode: "Small Value Procurement",
          targetStartQuarter: "Q1",
          targetCompletionQuarter: "Q2",
          appropriationId: engrAppr.id,
          aipEntryId: parentAip.id,
          implementingUnitId: parentEngr.id,
        }),
        /unallocated central pool/i
      );

      // Parent Department plans 200 directly in central pool (fits within 300)
      const parentApp = await call(appApi.createAppEntry, engrHead, {}, {
        projectTitle: "Central Engineering Software",
        abc: 200,
        fiscalYear: 2027,
        planCycle: "final",
        category: "goods",
        procurementMode: "Small Value Procurement",
        targetStartQuarter: "Q1",
        targetCompletionQuarter: "Q2",
        appropriationId: engrAppr.id,
        aipEntryId: parentAip.id,
        implementingUnitId: parentEngr.id,
      });
      await m.AppEntry.update({ status: "approved" }, { where: { id: parentApp.id } });

      // Allocate 250 project allocation to Roads project (under 400 slice -> 150 remains)
      const reqAlloc = await call(budgetControlApi.createBudgetControl, budgetOfficer, {}, {
        kind: "allocation",
        fiscalYear: 2027,
        sourceProjectId: roadsApp.id,
        amount: 250,
        reason: "Allocate road maintenance project",
        authorityReference: "ORD-2027-01",
      });
      await m.Document.create({
        entityRef: "budgetControlRequest",
        entityId: reqAlloc.id,
        filename: "alloc-roads.pdf",
        mimeType: "application/pdf",
        sizeBytes: 16,
        content: Buffer.from("%PDF-alloc"),
        checksum: `chk-${reqAlloc.id}`,
        uploadedAt: new Date(),
        uploadedById: budgetOfficer.id,
      });
      await call(budgetControlApi.transitionBudgetControl, budgetOfficer, { id: reqAlloc.id }, { action: "submit" });
      await call(
        budgetControlApi.transitionBudgetControl,
        hopeUser,
        { id: reqAlloc.id },
        { action: "approve", remarks: "Authority and balance verified for project allocation." }
      );

      // Buildings has 300 allocated, 0 committed -> CANNOT close Roads (committed 250), CAN close Buildings!
      await assert.rejects(
        call(apprApi.updateAppropriationDivisions, engrHead, { id: engrAppr.id }, {
          allocations: [
            { divisionId: divRoads.id, amount: 400, status: "closed" },
            { divisionId: divBuildings.id, amount: 300, status: "active" },
          ],
        }),
        /programmed or obligated/i
      );

      // Reducing Roads below 250 must also fail
      await assert.rejects(
        call(apprApi.updateAppropriationDivisions, engrHead, { id: engrAppr.id }, {
          allocations: [
            { divisionId: divRoads.id, amount: 200, status: "active" },
            { divisionId: divBuildings.id, amount: 300, status: "active" },
          ],
        }),
        /committed|programmed|reserved/i
      );

      // Closing Buildings (0 committed) frees 300 back to parent central pool (300 -> 600 unallocatedParentPool!)
      const afterClose = await call(apprApi.updateAppropriationDivisions, engrHead, { id: engrAppr.id }, {
        allocations: [
          { divisionId: divRoads.id, amount: 400, status: "active" },
          { divisionId: divBuildings.id, amount: 0, status: "closed", remarks: "Reverted to central pool" },
        ],
      });
      assert.equal(afterClose.divisionAllocatedTotal, 400);
      assert.equal(afterClose.unallocatedParentPool, 600);

      // Roads Requester creates & submits PR for 180; Parent Head endorses it; Treasurer certifies cash; HoPE approves; Budget Officer certifies; Accountant obligates
      const pr = await call(prApi.createPr, roadsReq, {}, {
        appEntryId: roadsApp.id,
        dateRequired: "2027-07-15",
        isEmergency: false,
        purpose: "Asphalt materials Q2",
        lineItems: [
          {
            description: "Hot mix asphalt",
            quantity: 10,
            unit: "tons",
            unitCost: 18,
            hasUsefulLifeOverOneYear: false,
          },
        ],
      });
      await call(prApi.transitionPr, roadsReq, { id: pr.id }, { action: "submit" });
      await call(prApi.transitionPr, engrHead, { id: pr.id }, { action: "endorse" });
      await call(prApi.transitionPr, treasurer, { id: pr.id }, { action: "certifyCash" });
      await call(prApi.transitionPr, hopeUser, { id: pr.id }, { action: "approve" });
      await call(prApi.transitionPr, budgetOfficer, { id: pr.id }, { action: "certify" });
      await call(prApi.transitionPr, accountant, { id: pr.id }, { action: "obligate" });

      // buildLedger zero double-counting check + division filter check + office divisions nested rollup
      const ledger = await buildLedger({ fiscalYear: 2027 });
      assert.equal(ledger.totals.appropriated, 1500);
      assert.equal(ledger.totals.allocated, 250);
      assert.equal(ledger.totals.obligated, 180);
      assert.equal(ledger.totals.divisionAllocatedTotal, 400);
      assert.equal(ledger.totals.unallocatedParentPool, 1100);
      const officeSumAppr = ledger.offices.reduce((s, o) => s + o.appropriated, 0);
      const officeSumAlloc = ledger.offices.reduce((s, o) => s + o.allocated, 0);
      assert.equal(officeSumAppr, ledger.totals.appropriated);
      assert.equal(officeSumAlloc, ledger.totals.allocated);
      const engrOfficeLedger = ledger.offices.find((o) => Number(o.departmentId) === Number(parentEngr.id));
      assert.ok(engrOfficeLedger.divisions.some((d) => Number(d.divisionId) === Number(divRoads.id)));

      const roadsOnlyLedger = await buildLedger({ fiscalYear: 2027, departmentId: divRoads.id });
      assert.equal(roadsOnlyLedger.lines.length, 1);
      assert.equal(roadsOnlyLedger.lines[0].id, engrAppr.id);

      // O6: Public portal filtering by Parent Department includes both Parent & Child Division published projects
      const publishedPublic = await listPublicProjects({ fiscalYear: 2027, department: parentEngr.id });
      const pubIds = publishedPublic.map((p) => Number(p.id));
      assert.ok(pubIds.includes(Number(roadsApp.id)));
      assert.ok(pubIds.includes(Number(parentApp.id)));
    });

    await t.test("O2 BudgetProposalLine.divisionId auto-creates DivisionAllocation upon releaseAppropriations", async () => {
      const prog28 = await m.InvestmentProgram.create({ fiscalYear: 2028, title: "AIP 2028", status: "adopted" });
      const goal28 = await m.DevelopmentGoal.create({ title: "Public Health 2028", sector: "social" });
      const aip28 = await m.AipEntry.create({
        investmentProgramId: prog28.id,
        developmentGoalId: goal28.id,
        title: "Pharmacy Restock 2028",
        estimatedCost: 500,
        implementingUnitId: parentHealth.id,
        status: "planned",
      });
      const budget = await call(budgetPrepApi.createBudget, budgetOfficer, {}, { fiscalYear: 2028 });

      // Child division cannot open its own top-level BudgetProposal (O2)
      await assert.rejects(
        call(budgetProposalApi.createProposal, pharmReq, {}, {
          executiveBudgetId: budget.id,
          lines: [{ title: "Own proposal bad", expenseClass: "mooe", fund: "generalFund", proposedAmount: 100 }],
        }),
        /parent department proposal/i
      );

      // Parent Department opens single proposal assigning line 1 to Pharmacy division & line 2 to central parent
      const healthHead = await mkUser("Health Head", "healthhead@test.local", "headOfOffice", parentHealth.id);
      await call(deptApi.updateDepartment, adminUser, { id: parentHealth.id }, { headUserId: healthHead.id });

      const proposal = await call(budgetProposalApi.createProposal, healthHead, {}, {
        executiveBudgetId: budget.id,
        lines: [
          {
            title: "Pharmacy Essential Meds",
            expenseClass: "mooe",
            fund: "generalFund",
            proposedAmount: 320,
            divisionId: divPharmacy.id,
            aipEntryId: aip28.id,
          },
          {
            title: "Central Health Admin",
            expenseClass: "mooe",
            fund: "generalFund",
            proposedAmount: 180,
          },
        ],
      });
      assert.equal(proposal.lines[0].divisionId, divPharmacy.id);
      assert.equal(proposal.lines[0].divisionCode, "MHO-PH");

      await call(budgetProposalApi.submitProposal, healthHead, { id: proposal.id });
      const allBudgetPerms = new Set([
        "budget.view",
        "budget.prepareExecutive",
        "budget.proposeBudget",
        "budget.reviewProposal",
        "budget.consolidateProposals",
        "budget.conductForum",
        "budget.conductHearing",
        "budget.finaliseExecutive",
        "budget.approveExecutive",
        "budget.enactOrdinance",
        "budget.recordProvincialReview",
      ]);
      const move = (action, payload = {}, actor = budgetOfficer) =>
        call(budgetPrepApi.transitionBudget, actor, { id: budget.id }, { action, ...payload }, {}, allBudgetPerms);
      const amountsPayload = {
        amounts: proposal.lines.map((l) => ({ lineId: l.id, amount: l.proposedAmount })),
      };

      await move("closeProposals");
      await call(budgetProposalApi.reviewProposal, budgetOfficer, { id: proposal.id }, amountsPayload, {}, allBudgetPerms);
      await move("reviewProposals");
      await move("consolidate");
      await move("holdForum", { estimatedIncome: 1000, expenditureCeiling: 800 });
      const heldAt = new Date().toISOString();
      await call(
        budgetPrepApi.recordProceeding,
        budgetOfficer,
        { id: budget.id },
        { type: "hearing", scheduledAt: heldAt, heldAt, minutes: "Division lines verified.", attendees: ["Budget Officer"] },
        {},
        allBudgetPerms
      );
      await move("concludeHearing");
      await call(budgetProposalApi.finaliseProposal, budgetOfficer, { id: proposal.id }, amountsPayload, {}, allBudgetPerms);
      await move("finalise");
      await move("approveExecutive", {}, hopeUser);
      await move("enactOrdinance", { ordinanceNo: "ORD-2028-APP", ordinanceDate: "2028-01-10" }, sbMember);
      await m.Document.create({
        entityRef: "executiveBudget",
        entityId: budget.id,
        filename: "provincial-2028.pdf",
        mimeType: "application/pdf",
        sizeBytes: 16,
        content: Buffer.from("%PDF-prov"),
        checksum: `chk-prov-${budget.id}`,
        uploadedAt: new Date(),
        uploadedById: budgetOfficer.id,
      });
      await move("recordProvincialReview", { provincialReviewOutcome: "approved" }, sbMember);

      const enactedAppr = await m.Appropriation.findOne({
        where: { fiscalYear: 2028, title: "Pharmacy Essential Meds" },
      });
      assert.ok(enactedAppr);
      assert.equal(enactedAppr.departmentId, parentHealth.id);

      const autoDivSlice = await m.DivisionAllocation.findOne({
        where: { appropriationId: enactedAppr.id, divisionId: divPharmacy.id },
      });
      assert.ok(autoDivSlice);
      assert.equal(Number(autoDivSlice.amount), 320);
      assert.equal(autoDivSlice.status, "active");
    });

    await t.test("DSS detects cross-division contract splitting advisory & MarketScoping allows parent AIP linkage", async () => {
      const now = new Date();
      const parentObj = { id: parentEngr.id, code: parentEngr.code, name: parentEngr.name, parentDepartmentId: null, unitType: "department" };
      const findings = detectProcurementSplittingRisks({
        lgu: { lguType: "municipality", incomeClass: "4th" },
        prs: [
          {
            id: 1,
            prNumber: "PR-RB-01",
            status: "submitted",
            totalAmount: 120000,
            submittedAt: now,
            departmentId: divRoads.id,
            department: { ...divRoads, parentDepartment: parentObj },
            purpose: "Supply of cement bags",
            lineItems: [{ description: "Portland cement 40kg" }],
          },
          {
            id: 2,
            prNumber: "PR-PB-01",
            status: "submitted",
            totalAmount: 130000,
            submittedAt: now,
            departmentId: divBuildings.id,
            department: { ...divBuildings, parentDepartment: parentObj },
            purpose: "Supply of cement bags for hall",
            lineItems: [{ description: "Portland cement 40kg" }],
          },
        ],
      });
      const crossFinding = findings.find((f) => f.scope === "crossDivision");
      assert.ok(crossFinding);
      assert.equal(crossFinding.parentDepartmentId, parentEngr.id);
      assert.equal(crossFinding.combinedAmount, 250000);
      assert.equal(crossFinding.divisionCount, 2);

      // Market Scoping child study can cite Parent's AIP entry cleanly
      const parentAip = await m.AipEntry.findOne({ where: { implementingUnitId: parentEngr.id } });
      const createdStudy = await call(marketScopingApi.createMarketScoping, roadsReq, {}, {
        fiscalYear: 2027,
        title: "Road Asphalt Market Scoping",
        procurementCategory: "goods",
        proposedAbc: 250000,
        aipEntryId: parentAip.id,
      });
      assert.equal(createdStudy.departmentId, divRoads.id);
      assert.equal(createdStudy.aipEntryId, parentAip.id);
      const chain = await verifyChain({});
      assert.equal(chain.intact, true, JSON.stringify(chain.problems));
    });
  }
);
