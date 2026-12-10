import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import mysql from "mysql2/promise";

test(
  "Advanced AI DSS (AI-01..AI-05): threads, unique turnIndex, cascade delete, retention sweep, v2Reset & cross-division IDOR",
  { skip: process.env.RUN_PROCUREMENT_DB_TESTS !== "1", timeout: 180000 },
  async (t) => {
    const scratch = `impbbms_ai_dss_${crypto.randomBytes(8).toString("hex")}`;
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
      assert.match(scratch, /^impbbms_ai_dss_[a-f0-9]{16}$/);
      await admin.query(`DROP DATABASE \`${scratch}\``);
      await admin.end();
    });

    m = await import("../models/index.js");
    await m.sequelize.sync();

    const { migrateAiDecisionSupport } = await import("../migrateAiDecisionSupport.js");
    const { planV2Reset } = await import("../services/v2Reset.js");
    const { pruneExpiredAiAdvisoryLogs } = await import("../services/geminiDssService.js");
    const dssApi = await import("../controllers/dssController.js");
    const { ROLE_PERMISSIONS } = await import("../config/permissionMatrix.js");
    const { attachRecordChangeAudit, withRecordChangeAudit } = await import("../services/recordChangeAudit.js");
    attachRecordChangeAudit();

    await migrateAiDecisionSupport();
    // Idempotent second run must succeed cleanly
    await migrateAiDecisionSupport();

    // Seed roles, departments (with divisions), and actors
    const [adminRole] = await m.Role.findOrCreate({
      where: { key: "systemAdministrator" },
      defaults: { key: "systemAdministrator", name: "System Administrator" },
    });
    const [hopeRole] = await m.Role.findOrCreate({
      where: { key: "hope" },
      defaults: { key: "hope", name: "Head of Procuring Entity" },
    });
    const [reqRole] = await m.Role.findOrCreate({
      where: { key: "departmentRequester" },
      defaults: { key: "departmentRequester", name: "Department Requester" },
    });
    const [auditorRole] = await m.Role.findOrCreate({
      where: { key: "internalAuditor" },
      defaults: { key: "internalAuditor", name: "Internal Auditor" },
    });

    const deptA = await m.Department.create({ code: "ENGR", name: "Engineering Office", status: "active", unitType: "department" });
    const deptB = await m.Department.create({ code: "HEALTH", name: "Health Office", status: "active", unitType: "department" });

    const adminUser = await m.User.create({
      name: "Admin Test",
      email: "admin.ai@roxas.test",
      password: "hash",
      roleId: adminRole.id,
      status: "active",
    });
    adminUser.Role = adminRole;

    const hopeUser = await m.User.create({
      name: "Mayor Test",
      email: "mayor.ai@roxas.test",
      password: "hash",
      roleId: hopeRole.id,
      status: "active",
    });
    hopeUser.Role = hopeRole;

    const auditorUser = await m.User.create({
      name: "Auditor Test",
      email: "auditor.ai@roxas.test",
      password: "hash",
      roleId: auditorRole.id,
      status: "active",
    });
    auditorUser.Role = auditorRole;

    const reqA = await m.User.create({
      name: "Requester A",
      email: "reqa.ai@roxas.test",
      password: "hash",
      roleId: reqRole.id,
      departmentId: deptA.id,
      status: "active",
    });
    reqA.Role = reqRole;

    const call = async (handler, actor, { params = {}, body = {}, query = {} } = {}) => {
      const permissions = new Set(ROLE_PERMISSIONS[actor.Role.key] ?? []);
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
      return res;
    };

    await t.test("1. v2Reset plan classifies all 4 AI models and preserves PolicyKnowledgeChunk", async () => {
      const plan = await planV2Reset({ adminEmail: adminUser.email });
      const byModel = new Map((plan.rows ?? []).map((p) => [p.model, p.policy]));
      assert.equal(byModel.get("PolicyKnowledgeChunk"), "retain reference data");
      assert.equal(byModel.get("AiAdvisoryLog"), "clear");
      assert.equal(byModel.get("AiAdvisoryThread"), "clear");
      assert.equal(byModel.get("AiAdvisoryMessage"), "clear");
    });

    await t.test("2. Thread creation, unique turnIndex constraint, owner isolation, auditor read, and cascade delete", async () => {
      const createdRes = await call(dssApi.createDssAiThread, hopeUser, {
        body: { fiscalYear: 2026, scopeContext: "dss", title: "FY 2026 Reversion Check" },
      });
      assert.equal(createdRes.statusCode, 201);
      const threadId = createdRes.body.id;

      await m.AiAdvisoryMessage.create({
        threadId,
        senderRole: "user",
        turnIndex: 1,
        contentText: "Which offices risk Dec 31 reversion?",
      });
      await assert.rejects(
        () =>
          m.AiAdvisoryMessage.create({
            threadId,
            senderRole: "advisor",
            turnIndex: 1,
            contentText: "Duplicate turnIndex must fail unique index",
          }),
        /SequelizeUniqueConstraintError/
      );

      // Internal Auditor can inspect read-only and receives serialized role/content
      const auditorView = await call(dssApi.getDssAiThread, auditorUser, { params: { id: threadId } });
      assert.equal(auditorView.body.messages.length, 1);
      assert.equal(auditorView.body.messages[0].role, "user");
      assert.equal(auditorView.body.messages[0].content, "Which offices risk Dec 31 reversion?");

      // Other user cannot delete Hope's thread
      await assert.rejects(
        () => call(dssApi.deleteDssAiThread, auditorUser, { params: { id: threadId } }),
        (err) => (err?.status ?? err?.statusCode) === 403
      );

      // Owner delete cascades messages
      const delRes = await call(dssApi.deleteDssAiThread, hopeUser, { params: { id: threadId } });
      assert.equal(delRes.body.deleted, true);
      const remainingMsgs = await m.AiAdvisoryMessage.count({ where: { threadId } });
      assert.equal(remainingMsgs, 0);
    });

    await t.test("3. Retention sweep destroys expired threads and logs while keeping active ones", async () => {
      const oldDate = new Date(Date.now() - 120 * 86_400_000);
      const expiredThread = await m.AiAdvisoryThread.create({
        actorId: hopeUser.id,
        roleKey: "hope",
        fiscalYear: "2026",
        scopeContext: "dss",
        title: "Old Thread",
        lastMessageAt: oldDate,
      });
      await m.AiAdvisoryMessage.create({
        threadId: expiredThread.id,
        senderRole: "user",
        turnIndex: 1,
        contentText: "Old question",
      });

      const freshThread = await m.AiAdvisoryThread.create({
        actorId: hopeUser.id,
        roleKey: "hope",
        fiscalYear: "2026",
        scopeContext: "dss",
        title: "Fresh Thread",
        lastMessageAt: new Date(),
      });

      const deleted = await pruneExpiredAiAdvisoryLogs({ AI_ADVISORY_RETENTION_DAYS: "90" });
      assert.ok(deleted >= 1);
      assert.equal(await m.AiAdvisoryThread.findByPk(expiredThread.id), null);
      assert.equal(await m.AiAdvisoryMessage.count({ where: { threadId: expiredThread.id } }), 0);
      assert.ok(await m.AiAdvisoryThread.findByPk(freshThread.id));
    });

    await t.test("4. Inline AI Co-Pilot blocks cross-department IDOR with HTTP 403 before calling Gemini", async () => {
      const studyB = await m.MarketScoping.create({
        referenceNo: "MS-2026-9991",
        fiscalYear: 2026,
        departmentId: deptB.id,
        title: "Health Diagnostics Study",
        category: "goods",
        proposedAbc: 500_000,
        status: "draft",
        createdById: hopeUser.id,
      });

      await assert.rejects(
        () =>
          call(dssApi.postDssAiCopilot, reqA, {
            body: {
              scopeContext: "marketScoping",
              entityId: studyB.id,
              question: "Audit this study's ABC variance.",
            },
          }),
        (err) => (err?.status ?? err?.statusCode) === 403
      );
    });

    await t.test("5. GET /api/dss/methodology returns complete transparent config with zero secrets", async () => {
      const methRes = await call(dssApi.getDssMethodology, auditorUser);
      assert.equal(methRes.statusCode, 200);
      assert.ok(methRes.body.ragCorpus.totalChunks >= 50);
      assert.equal(methRes.body.readOnlyTools.length, 8);
      assert.equal(methRes.body.deterministicRiskRules.length, 5);
      assert.doesNotMatch(JSON.stringify(methRes.body), /GEMINI_API_KEY|apiKey/i);
    });

    await t.test("6. DE-05 migration adds feedback columns & rfq/contract scopeContexts idempotently", async () => {
      const qi = m.sequelize.getQueryInterface();
      const msgDesc = await qi.describeTable(String(m.AiAdvisoryMessage.getTableName()));
      const logDesc = await qi.describeTable(String(m.AiAdvisoryLog.getTableName()));
      const threadDesc = await qi.describeTable(String(m.AiAdvisoryThread.getTableName()));
      assert.ok(msgDesc.feedbackRating && msgDesc.feedbackNote && msgDesc.feedbackById && msgDesc.feedbackAt);
      assert.ok(logDesc.feedbackRating && logDesc.feedbackNote && logDesc.feedbackById && logDesc.feedbackAt);
      assert.match(String(threadDesc.scopeContext.type).toLowerCase(), /rfq/);
      assert.match(String(threadDesc.scopeContext.type).toLowerCase(), /contract/);
    });

    await t.test("7. DE-02 & DE-03: POST /api/dss/simulate-budget-shift + buildDssOverview divisionPools, expenseClassBreakdown & yoyComparison", async () => {
      const divRoads = await m.Department.create({
        code: "ENGR-ROADS",
        name: "Roads Division",
        status: "active",
        unitType: "division",
        parentDepartmentId: deptA.id,
      });
      const divBldg = await m.Department.create({
        code: "ENGR-BLDG",
        name: "Buildings Division",
        status: "active",
        unitType: "division",
        parentDepartmentId: deptA.id,
      });

      const appr2025 = await m.Appropriation.create({
        fiscalYear: 2025,
        ordinanceNo: "ORD-2025-01",
        ordinanceDate: "2025-01-05",
        fund: "generalFund",
        expenseClass: "mooe",
        title: "Prior Year Engineering MOOE",
        amount: 2_000_000,
        status: "enacted",
        departmentId: deptA.id,
      });
      assert.ok(appr2025.id);

      const appr2026 = await m.Appropriation.create({
        fiscalYear: 2026,
        ordinanceNo: "ORD-2026-01",
        ordinanceDate: "2026-01-05",
        fund: "generalFund",
        expenseClass: "mooe",
        title: "FY 2026 Engineering MOOE",
        amount: 3_000_000,
        status: "enacted",
        departmentId: deptA.id,
      });

      await m.DivisionAllocation.create({
        appropriationId: appr2026.id,
        divisionId: divRoads.id,
        fiscalYear: 2026,
        amount: 1_500_000,
        status: "active",
        allocatedById: hopeUser.id,
      });
      await m.DivisionAllocation.create({
        appropriationId: appr2026.id,
        divisionId: divBldg.id,
        fiscalYear: 2026,
        amount: 500_000,
        status: "active",
        allocatedById: hopeUser.id,
      });

      // Verify DE-02 & DE-03 payloads in buildDssOverview
      const overview = await dssApi.buildDssOverview(2026, { user: hopeUser });
      assert.ok(Array.isArray(overview.divisionPools) && overview.divisionPools.length >= 1);
      const poolRow = overview.divisionPools.find((p) => Number(p.appropriationId) === Number(appr2026.id));
      assert.ok(poolRow);
      assert.equal(poolRow.unallocatedParentPool, 1_000_000);
      assert.equal(poolRow.divisions.length, 2);

      const mooeRow = overview.expenseClassBreakdown.find((c) => c.expenseClass === "mooe");
      assert.ok(mooeRow);
      assert.equal(mooeRow.appropriated, 3_000_000);
      assert.equal(mooeRow.revertsAtYearEnd, true);
      assert.equal(overview.yoyComparison.available, true);
      assert.equal(overview.yoyComparison.previousFiscalYear, 2025);
      assert.equal(overview.yoyComparison.appropriatedDeltaPct, 50);

      // Verify stateless POST /api/dss/simulate-budget-shift computes exact centavos & writes NOTHING
      const simRes = await call(dssApi.postDssSimulateBudgetShift, hopeUser, {
        body: {
          appropriationId: appr2026.id,
          fromUnitId: String(divRoads.id),
          toUnitId: String(divBldg.id),
          amount: 250_000.25,
        },
      });
      assert.equal(simRes.statusCode, 200);
      assert.equal(simRes.body.simulatedOnly, true);
      assert.equal(simRes.body.feasible, true);
      assert.equal(simRes.body.after.fromUnit.allocated, 1_249_999.75);
      assert.equal(simRes.body.after.toUnit.allocated, 750_000.25);

      // Confirm DB row is completely untouched
      const unchanged = await m.DivisionAllocation.findOne({
        where: { appropriationId: appr2026.id, divisionId: divRoads.id },
      });
      assert.equal(Number(unchanged.amount), 1_500_000);
    });

    await t.test("8. DE-05: Message feedback enforces owner-only 403, records audit log, and populates GET /api/dss/ai/quality-metrics", async () => {
      const thread = await m.AiAdvisoryThread.create({
        actorId: hopeUser.id,
        roleKey: "hope",
        fiscalYear: "2026",
        scopeContext: "dss",
        title: "Feedback Telemetry Thread",
        lastMessageAt: new Date(),
      });
      const advisorMsg = await m.AiAdvisoryMessage.create({
        threadId: thread.id,
        senderRole: "advisor",
        turnIndex: 1,
        contentText: "Obligate MOOE lines via ORS before Dec 31 under LGC Sec. 322.",
        modelTier: "deep",
        latencyMs: 1420,
        grounded: true,
        refused: false,
      });
      await m.AiAdvisoryLog.create({
        kind: "brief",
        fiscalYear: "2026",
        roleKey: "hope",
        actorId: hopeUser.id,
        requestSummary: "FY 2026 executive brief",
        responsePayload: { ok: true },
        citationsUsed: ["LGC Sec. 322"],
        grounded: true,
        refused: false,
        modelUsed: "gemini-3.6-flash",
        latencyMs: 1850,
      });

      // Non-owner cannot rate Hope's message -> 403
      await assert.rejects(
        () =>
          call(dssApi.postDssAiMessageFeedback, auditorUser, {
            params: { id: advisorMsg.id },
            body: { rating: "inaccurate", note: "Should be blocked" },
          }),
        (err) => (err?.status ?? err?.statusCode) === 403
      );

      // Owner succeeds and records hash-chained audit entry
      const fbRes = await call(dssApi.postDssAiMessageFeedback, hopeUser, {
        params: { id: advisorMsg.id },
        body: { rating: "helpful", note: "Clear LGC Sec. 322 guidance." },
      });
      assert.equal(fbRes.statusCode, 200);
      assert.equal(fbRes.body.message.feedbackRating, "helpful");
      const auditEntry = await m.AuditLog.findOne({
        where: { actionType: "dss.ai.feedback.recorded", entityId: advisorMsg.id },
      });
      assert.ok(auditEntry);

      // Quality telemetry endpoint returns aggregated metrics cleanly
      const qRes = await call(dssApi.getDssAiQualityMetrics, auditorUser);
      assert.equal(qRes.statusCode, 200);
      assert.ok(qRes.body.feedback.totalRated >= 1);
      assert.ok(qRes.body.feedback.helpfulCount >= 1);
      assert.equal(qRes.body.feedback.helpfulRatePct, 100);
      assert.ok(qRes.body.latencyMs.p50 > 0);
    });
  }
);
