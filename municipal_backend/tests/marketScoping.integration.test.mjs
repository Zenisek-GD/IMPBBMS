import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { sequelize } from "../models/db.js";
import {
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingReview,
  MarketScopingEvidence,
} from "../models/marketScopingModel.js";
import { Department } from "../models/departmentModel.js";
import { User } from "../models/userModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { AipEntry, InvestmentProgram } from "../models/investmentProgramModel.js";
import { Appropriation } from "../models/appropriationModel.js";
import { Document } from "../models/documentModel.js";
import { DocumentTemplate, DocumentTemplateVersion } from "../models/documentTemplateModel.js";
import { GeneratedDocument } from "../models/generatedDocumentModel.js";
import { SystemSetting, SETTING_KEYS } from "../models/systemSettingModel.js";
import { ProcurementLimit } from "../models/procurementLimitModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import { Notification } from "../models/notificationModel.js";
import { Role } from "../models/roleModel.js";
import { ROLE_PERMISSIONS } from "../config/permissionMatrix.js";
import { credentialStamp } from "../services/authPolicy.js";
import { DEFAULT_TEMPLATES } from "../config/defaultTemplates.js";
import { createDocumentFiscalYearResolver } from "../services/documentFiscalYear.js";
import marketScopingRoutes from "../routes/marketScopingRoutes.js";
import appRoutes from "../routes/appRoutes.js";
import documentTemplateRoutes from "../routes/documentTemplateRoutes.js";
import { wrapRouterStack, errorHandler } from "../middleware/asyncHandler.js";

after(async () => {
  try {
    await sequelize.close();
  } catch {
    /* ignore */
  }
});

function createIntegrationMockStore(t) {
  const settings = new Map([
    [SETTING_KEYS.LGU_NAME, "Municipality of Roxas"],
    [SETTING_KEYS.LGU_ADDRESS, "Roxas, Oriental Mindoro"],
    [SETTING_KEYS.LGU_TYPE, "municipality"],
    [SETTING_KEYS.LGU_INCOME_CLASS, "2nd"],
  ]);

  const departments = new Map([
    [1, { id: 1, code: "ENGR", name: "Engineering Office", status: "active", headUserId: 12 }],
    [2, { id: 2, code: "HEALTH", name: "Health Office", status: "active", headUserId: 22 }],
  ]);

  const makeUser = (id, name, email, departmentId, roleKey, roleName) => ({
    id,
    name,
    email,
    password: "$2a$10$mockhashvalueforintegrationtesting",
    roleId: id,
    departmentId,
    status: "active",
    Role: {
      id,
      key: roleKey,
      name: roleName,
      Permissions: (ROLE_PERMISSIONS[roleKey] ?? []).map((key) => ({ key })),
    },
  });

  const users = new Map([
    [10, makeUser(10, "Engr Requester", "engr.req@lgu.test", 1, "departmentRequester", "Department Requester")],
    [12, makeUser(12, "Engr Head", "engr.head@lgu.test", 1, "headOfOffice", "Head of Office")],
    [20, makeUser(20, "Health Requester", "health.req@lgu.test", 2, "departmentRequester", "Department Requester")],
    [30, makeUser(30, "BAC Sec Officer", "bacsec@lgu.test", 3, "bacSecretariat", "BAC Secretariat")],
  ]);

  const aipPrograms = new Map([[1, { id: 1, fiscalYear: 2026, status: "adopted" }]]);
  const aipEntries = new Map([
    [1, { id: 1, title: "Municipal Water System", implementingUnitId: 1, status: "planned", program: aipPrograms.get(1) }],
  ]);
  const appropriations = new Map([
    [1, { id: 1, ordinanceNo: "ORD-2026-01", title: "ENGR Capital Outlay", fiscalYear: 2026, departmentId: 1, expenseClass: "capitalOutlay", amount: 5_000_000, status: "enacted" }],
  ]);

  const tables = {
    MarketScoping: [],
    MarketScopingItem: [],
    MarketScopingMethod: [],
    MarketScopingSupplier: [],
    MarketScopingObservation: [],
    MarketScopingAssessment: [],
    MarketScopingRisk: [],
    MarketScopingReview: [],
    MarketScopingEvidence: [],
    AppEntry: [],
    DocumentTemplate: [],
    DocumentTemplateVersion: [],
    GeneratedDocument: [],
    AuditLog: [],
  };

  const MODEL_BY_NAME = {
    MarketScoping,
    MarketScopingItem,
    MarketScopingMethod,
    MarketScopingSupplier,
    MarketScopingObservation,
    MarketScopingAssessment,
    MarketScopingRisk,
    MarketScopingReview,
    MarketScopingEvidence,
    AppEntry,
    DocumentTemplate,
    DocumentTemplateVersion,
    GeneratedDocument,
    AuditLog,
  };

  let nextId = 1;
  const makeInstance = (tableName, row) => {
    const inst = {
      ...row,
      constructor: MODEL_BY_NAME[tableName] ?? Object,
      update: async (patch) => {
        Object.assign(row, patch, { updatedAt: new Date() });
        Object.assign(inst, row);
        return inst;
      },
      reload: async () => {
        Object.assign(inst, row);
        return inst;
      },
      destroy: async () => {
        const arr = tables[tableName];
        const idx = arr.findIndex((r) => r.id === row.id);
        if (idx >= 0) arr.splice(idx, 1);
      },
      toJSON: () => ({ ...row }),
      get: (opts) => (opts?.plain ? { ...row } : row[opts]),
    };
    return inst;
  };

  // Seed default GPPB template in mock DB
  const msfSpec = DEFAULT_TEMPLATES.find((tpl) => tpl.key === "market-scoping-form-gppb");
  const tplRow = {
    id: 1,
    key: msfSpec.key,
    name: msfSpec.name,
    documentType: msfSpec.documentType,
    description: msfSpec.description,
    status: "active",
    activeVersionId: 1,
    publishable: false,
    isSystemTemplate: true,
    createdAt: new Date(),
  };
  const verRow = {
    id: 1,
    documentTemplateId: 1,
    versionNo: 1,
    bodyHtml: msfSpec.bodyHtml,
    headerHtml: msfSpec.headerHtml ?? null,
    footerHtml: msfSpec.footerHtml ?? null,
    css: msfSpec.css ?? null,
    pageSize: "A4",
    landscape: false,
    margins: msfSpec.margins,
    createdAt: new Date(),
  };
  tables.DocumentTemplate.push(tplRow);
  tables.DocumentTemplateVersion.push(verRow);

  // Seed one ENGR indicative AppEntry (no appropriation needed, clean submit path!)
  const appEntryRow = {
    id: 100,
    projectTitle: "Water Pump Rehab Project",
    description: "Pump replacement and testing",
    category: "goods",
    procurementMode: "smallValueProcurement",
    abc: 350000,
    unit: "lot",
    quantity: 1,
    targetStartQuarter: "Q2",
    targetCompletionQuarter: "Q3",
    sourcingProfile: "nonCse",
    justification: "Within municipal SVP ceiling",
    justificationStatus: "provided",
    fiscalYear: 2026,
    status: "draft",
    planStage: "ppmp",
    planCycle: "indicative",
    implementingUnitId: 1,
    aipEntryId: 1,
    appropriationId: null,
    createdById: 10,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  tables.AppEntry.push(appEntryRow);

  const matchWhere = (row, where = {}) => {
    for (const [k, v] of Object.entries(where)) {
      if (typeof k === "symbol") continue;
      if (v && typeof v === "object" && !Array.isArray(v)) {
        const syms = Object.getOwnPropertySymbols(v);
        if (syms.length) {
          for (const sym of syms) {
            const name = sym.description;
            if (name === "in") {
              if (!v[sym].map(Number).includes(Number(row[k]))) return false;
            } else if (name === "like") {
              const prefix = String(v[sym]).replace(/%$/, "");
              if (!String(row[k] ?? "").startsWith(prefix)) return false;
            } else if (name === "ne") {
              if (row[k] === v[sym]) return false;
            }
          }
          continue;
        }
      }
      if (row[k] !== v) return false;
    }
    return true;
  };

  const hydrateStudy = (row) => {
    const inst = makeInstance("MarketScoping", row);
    inst.department = departments.get(row.departmentId) ?? null;
    inst.createdBy = users.get(row.createdById) ?? null;
    inst.conductedBy = users.get(row.conductedById) ?? null;
    inst.verifiedBy = users.get(row.verifiedById) ?? null;
    inst.completedBy = users.get(row.completedById) ?? null;
    inst.appEntry = tables.AppEntry.find((e) => e.id === row.appEntryId) ?? null;
    inst.items = tables.MarketScopingItem.filter((r) => r.marketScopingId === row.id);
    inst.methods = tables.MarketScopingMethod.filter((r) => r.marketScopingId === row.id);
    inst.suppliers = tables.MarketScopingSupplier.filter((r) => r.marketScopingId === row.id);
    inst.observations = tables.MarketScopingObservation.filter((r) => r.marketScopingId === row.id);
    inst.assessment = tables.MarketScopingAssessment.find((r) => r.marketScopingId === row.id) ?? null;
    inst.risks = tables.MarketScopingRisk.filter((r) => r.marketScopingId === row.id);
    inst.reviews = tables.MarketScopingReview.filter((r) => r.marketScopingId === row.id).map((rev) => ({
      ...rev,
      reviewer: users.get(rev.reviewerId) ?? null,
    }));
    inst.evidenceLinks = tables.MarketScopingEvidence.filter((r) => r.marketScopingId === row.id);
    return inst;
  };

  const hydrateAppEntry = (row) => {
    const inst = makeInstance("AppEntry", row);
    inst.implementingUnit = departments.get(row.implementingUnitId) ?? null;
    inst.createdBy = users.get(row.createdById) ?? null;
    inst.aipEntry = aipEntries.get(row.aipEntryId) ?? null;
    inst.appropriation = appropriations.get(row.appropriationId) ?? null;
    return inst;
  };

  const hydrateGeneratedDoc = (row) => {
    const inst = makeInstance("GeneratedDocument", row);
    inst.template = tables.DocumentTemplate.find((tpl) => tpl.id === row.documentTemplateId) ?? null;
    inst.templateVersion = tables.DocumentTemplateVersion.find((v) => v.id === row.documentTemplateVersionId) ?? null;
    inst.generatedBy = users.get(row.generatedById) ?? null;
    return inst;
  };

  // Patch Sequelize transaction + AuditLog hash chain + model methods
  t.mock.method(sequelize, "transaction", async (fn) => {
    const fakeTx = { LOCK: { UPDATE: "UPDATE" } };
    return fn(fakeTx);
  });
  t.mock.method(AuditLog, "findOne", async () => tables.AuditLog.at(-1) ?? null);
  t.mock.method(AuditLog, "create", async (data) => {
    const row = { id: nextId++, ...data };
    tables.AuditLog.push(row);
    return makeInstance("AuditLog", row);
  });
  t.mock.method(Notification, "bulkCreate", async () => []);
  t.mock.method(Notification, "create", async (d) => d);
  t.mock.method(Role, "findOne", async () => null);
  t.mock.method(Department, "findByPk", async (id) => departments.get(Number(id)) ?? null);
  t.mock.method(User, "findByPk", async (id) => users.get(Number(id)) ?? null);
  t.mock.method(User, "findOne", async () => null);
  t.mock.method(AipEntry, "findByPk", async (id) => aipEntries.get(Number(id)) ?? null);
  t.mock.method(Appropriation, "findByPk", async (id) => appropriations.get(Number(id)) ?? null);
  t.mock.method(ProcurementLimit, "findAll", async () => []);

  t.mock.method(SystemSetting, "findAll", async () =>
    [...settings.entries()].map(([key, value]) => ({ key, value }))
  );
  t.mock.method(SystemSetting, "findOne", async ({ where } = {}) => {
    const key = where?.key;
    return settings.has(key) ? { key, value: settings.get(key) } : null;
  });

  // Generic table mocks
  for (const [name, Model] of [
    ["MarketScopingItem", MarketScopingItem],
    ["MarketScopingMethod", MarketScopingMethod],
    ["MarketScopingSupplier", MarketScopingSupplier],
    ["MarketScopingObservation", MarketScopingObservation],
    ["MarketScopingAssessment", MarketScopingAssessment],
    ["MarketScopingRisk", MarketScopingRisk],
    ["MarketScopingReview", MarketScopingReview],
    ["MarketScopingEvidence", MarketScopingEvidence],
  ]) {
    t.mock.method(Model, "findAll", async ({ where } = {}) =>
      tables[name].filter((r) => matchWhere(r, where)).map((r) => makeInstance(name, r))
    );
    t.mock.method(Model, "findOne", async ({ where } = {}) => {
      const found = tables[name].find((r) => matchWhere(r, where));
      return found ? makeInstance(name, found) : null;
    });
    t.mock.method(Model, "create", async (data) => {
      const row = { id: nextId++, ...data, createdAt: new Date(), updatedAt: new Date() };
      tables[name].push(row);
      return makeInstance(name, row);
    });
  }

  t.mock.method(MarketScoping, "findAll", async ({ where } = {}) =>
    tables.MarketScoping.filter((r) => matchWhere(r, where)).map(hydrateStudy)
  );
  t.mock.method(MarketScoping, "findByPk", async (id) => {
    const found = tables.MarketScoping.find((r) => r.id === Number(id));
    return found ? hydrateStudy(found) : null;
  });

  t.mock.method(AppEntry, "findAll", async ({ where } = {}) =>
    tables.AppEntry.filter((r) => matchWhere(r, where)).map(hydrateAppEntry)
  );
  t.mock.method(AppEntry, "findByPk", async (id) => {
    const found = tables.AppEntry.find((r) => r.id === Number(id));
    return found ? hydrateAppEntry(found) : null;
  });

  t.mock.method(DocumentTemplate, "findOne", async ({ where } = {}) => {
    const found = tables.DocumentTemplate.find((r) => matchWhere(r, where));
    if (!found) return null;
    return { ...found, versions: tables.DocumentTemplateVersion.filter((v) => v.documentTemplateId === found.id) };
  });
  t.mock.method(DocumentTemplate, "findByPk", async (id) => {
    const found = tables.DocumentTemplate.find((r) => r.id === Number(id));
    if (!found) return null;
    return { ...found, versions: tables.DocumentTemplateVersion.filter((v) => v.documentTemplateId === found.id) };
  });
  t.mock.method(GeneratedDocument, "count", async ({ where } = {}) =>
    tables.GeneratedDocument.filter((r) => matchWhere(r, where)).length
  );
  t.mock.method(GeneratedDocument, "create", async (data) => {
    const row = { id: nextId++, printCount: 0, isPublic: false, manuallyEdited: false, ...data, createdAt: new Date() };
    tables.GeneratedDocument.push(row);
    return hydrateGeneratedDoc(row);
  });
  t.mock.method(GeneratedDocument, "findByPk", async (id) => {
    const found = tables.GeneratedDocument.find((r) => r.id === Number(id));
    return found ? hydrateGeneratedDoc(found) : null;
  });
  t.mock.method(Document, "findByPk", async () => null);
  t.mock.method(InvestmentProgram, "findByPk", async (id) => aipPrograms.get(Number(id)) ?? null);

  return { tables, settings, users };
}

function makeTestApp(getSession) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    const s = getSession();
    if (s) {
      req.session = s;
    }
    next();
  });
  app.use("/api/market-scoping", marketScopingRoutes);
  app.use("/api/app-entries", appRoutes);
  app.use("/api/doc-generation", documentTemplateRoutes);
  wrapRouterStack(app._router);
  app.use(errorHandler);
  return app;
}

const sessionFor = (user) => ({
  userId: user.id,
  authAt: Date.now() - 1000,
  lastActivityAt: Date.now(),
  loginSessionExpiresAt: Date.now() + 3_600_000,
  credentialHash: credentialStamp(user),
});

describe("MS-10, MS-11, MS-12 HTTP Integration: PPMP/APP Gate, GPPB MSF Form & System Risk Sync", () => {
  it("runs full PPMP/APP gate, standalone study linkage, GPPB MSF generation, and system risk sync", async (t) => {
    const store = createIntegrationMockStore(t);

    // Seed a standalone verified ENGR Market Scoping study (1 comparable observation — NO 3-quote gate!)
    const studyRow = {
      id: 50,
      referenceNo: "MS-2026-0050",
      version: 1,
      isLatestRevision: true,
      fiscalYear: 2026,
      title: "Water Pump Market Scoping",
      projectName: "Water Pump Rehab Project",
      category: "goods",
      proposedAbc: 350000,
      comparableObservationCount: 1,
      minTotalPrice: 280000,
      medianTotalPrice: 280000,
      maxTotalPrice: 280000,
      averageTotalPrice: 280000,
      abcMedianDiff: 70000,
      abcMedianDiffPct: 25,
      priceVariationPct: 0,
      suppliersIdentifiedCount: 1,
      suppliersCapableCount: 1,
      status: "verified",
      validUntil: "2026-12-31",
      departmentId: 1,
      appEntryId: null,
      createdById: 10,
      conductedById: 10,
      verifiedById: 30,
      verifiedAt: new Date("2026-04-01T08:00:00Z"),
      verificationRemarks: "Verified with documented single local distributor limitation.",
      createdAt: new Date("2026-03-15T08:00:00Z"),
      updatedAt: new Date("2026-04-01T08:00:00Z"),
    };
    store.tables.MarketScoping.push(studyRow);
    store.tables.MarketScopingMethod.push({
      id: 1,
      marketScopingId: 50,
      methodType: "canvassing",
      isConducted: true,
      activityDate: "2026-03-20",
      summary: "Written canvass from regional pump supplier.",
      limitationsNote: "Only one authorized distributor serves Oriental Mindoro.",
    });
    store.tables.MarketScopingObservation.push({
      id: 1,
      marketScopingId: 50,
      sourceType: "canvass",
      sourceName: "Regional Pump Distributor",
      unit: "lot",
      quantity: 1,
      unitPrice: 280000,
      vatIncluded: true,
      totalNormalizedPrice: 280000,
      normalizedUnitPrice: 280000,
      observedDate: "2026-03-20",
      isComparable: true,
      excludedFromAnalysis: false,
    });
    store.tables.MarketScopingAssessment.push({
      id: 1,
      marketScopingId: 50,
      observedFactsSummary: "Single regional distributor stocks required pump specs.",
      costEstimateStatus: "yes",
      costEstimateRemarks: "ABC includes 25% contingency buffer.",
      designSpecStatus: "yes",
      designSpecRemarks: "Standard submersible pump.",
      technicalCriteriaStatus: "yes",
      technicalCriteriaRemarks: "Generic performance spec.",
      deliveryLeadTimeStatus: "yes",
      deliveryLeadTimeRemarks: "30 days delivery.",
      storageWarehousingStatus: "na",
      storageWarehousingRemarks: "Installed directly at pump house.",
      identifiedRisksStatus: "yes",
      identifiedRisksRemarks: "Single supplier monitored.",
      isMarketAvailable: true,
      sufficientSuppliers: false,
      specsFeasible: true,
      abcSupportedByEvidence: true,
      conclusionExplanation: "Proceed with transparent BAC review.",
      recommendations: "Review 25% ABC buffer before final approval.",
    });

    let currentSession = sessionFor(store.users.get(10)); // ENGR Requester
    const app = makeTestApp(() => currentSession);
    const server = app.listen(0);
    await new Promise((resolve) => server.once("listening", resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // 1. Policy endpoint returns defaults
      const polRes = await fetch(`${baseUrl}/api/market-scoping/policy`);
      assert.equal(polRes.status, 200);
      assert.equal((await polRes.json()).gateMode, "mandatory");

      // 2. Enable mandatoryAboveThreshold (₱200k) -> unlinked APP entry ₱350k submit MUST return 409 MARKET_SCOPING_REQUIRED
      store.settings.set(
        SETTING_KEYS.MARKET_SCOPING_POLICY,
        JSON.stringify({ gateMode: "mandatoryAboveThreshold", mandatoryThresholdAbc: 200000 })
      );
      const blockedSubmit = await fetch(`${baseUrl}/api/app-entries/100/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit" }),
      });
      assert.equal(blockedSubmit.status, 409);
      const blockedBody = await blockedSubmit.json();
      assert.equal(blockedBody.code, "MARKET_SCOPING_REQUIRED");

      // 3. Health requester (dept 2) cannot link ENGR study (dept 1) -> 403
      currentSession = sessionFor(store.users.get(20));
      const idorLink = await fetch(`${baseUrl}/api/market-scoping/50/link-app-entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appEntryId: 100 }),
      });
      assert.equal(idorLink.status, 403);

      // 4. ENGR requester links verified standalone study #50 -> APP #100 cleanly!
      currentSession = sessionFor(store.users.get(10));
      const linkRes = await fetch(`${baseUrl}/api/market-scoping/50/link-app-entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appEntryId: 100 }),
      });
      assert.equal(linkRes.status, 200);
      assert.equal((await linkRes.json()).appEntryId, 100);

      // Cannot unlink while verified -> 409
      const unlinkRes = await fetch(`${baseUrl}/api/market-scoping/50/link-app-entry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appEntryId: null }),
      });
      assert.equal(unlinkRes.status, 409);

      // 5. GET /api/app-entries shows live Market Scoping summary & +25% ABC variance
      const listApps = await (await fetch(`${baseUrl}/api/app-entries`)).json();
      assert.equal(listApps.length, 1);
      assert.equal(listApps[0].marketScoping.linked, true);
      assert.equal(listApps[0].marketScoping.readiness, "ready");
      assert.equal(listApps[0].marketScoping.referenceNo, "MS-2026-0050");
      assert.equal(listApps[0].marketScoping.abcVsMedianDiffPct, 25);
      assert.equal(listApps[0].marketScoping.abcAboveMedianWarning, true);

      // 6. Submit APP entry NOW SUCCEEDS even with 1 comparable observation (no universal 3-quote block!) and emits advisory warnings
      const submitOk = await fetch(`${baseUrl}/api/app-entries/100/transition`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "submit" }),
      });
      assert.equal(submitOk.status, 200);
      const submitBody = await submitOk.json();
      assert.equal(submitBody.status, "pendingConsolidation");
      assert.ok(submitBody.marketScopingWarnings.some((w) => w.code === "ABC_ABOVE_MARKET_MEDIAN"));
      assert.ok(submitBody.marketScopingWarnings.some((w) => w.code === "LIMITED_MARKET_DATA"));

      // 7. MS-11 Printable GPPB Form endpoint + cross-dept isolation
      const printRes = await fetch(`${baseUrl}/api/market-scoping/50/printable-form`);
      assert.equal(printRes.status, 200);
      const printData = await printRes.json();
      assert.deepEqual(printData.missingTokens, []);
      assert.match(printData.html, /MARKET SCOPING CHECKLIST/);
      assert.match(printData.html, /Water Pump Rehab Project/);
      assert.match(printData.html, /Engr Head/);

      // Health requester cannot view ENGR printable form -> 403
      currentSession = sessionFor(store.users.get(20));
      assert.equal((await fetch(`${baseUrl}/api/market-scoping/50/printable-form`)).status, 403);

      // 8. MS-11 Official GeneratedDocument (`MSF-YYYY-NNNN`) via /api/doc-generation/documents
      currentSession = sessionFor(store.users.get(10));
      const genRes = await fetch(`${baseUrl}/api/doc-generation/documents`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ templateId: 1, entityId: 50, manualValues: {} }),
      });
      assert.equal(genRes.status, 201);
      const genDoc = await genRes.json();
      assert.match(genDoc.documentNo, /^MSF-\d{4}-0001$/);
      assert.equal(genDoc.documentType, "marketScopingForm");
      assert.deepEqual(genDoc.missingTokens, []);
      assert.match(genDoc.renderedHtml, /MARKET SCOPING CHECKLIST/);

      // Fiscal year resolver resolves marketScoping entityRef -> 2026
      const resolveFy = createDocumentFiscalYearResolver();
      assert.equal(await resolveFy({ entityRef: "marketScoping", entityId: 50 }), 2026);

      // 9. MS-12 Deterministic System Risk Sync preserves manual risks & existing user acknowledgements
      store.tables.MarketScopingRisk.push({
        id: 700,
        marketScopingId: 50,
        source: "manual",
        title: "Seasonal road access issue",
        severity: "low",
        acknowledgedByUser: false,
      });
      const evalRes = await fetch(`${baseUrl}/api/market-scoping/50/evaluate-risks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      assert.equal(evalRes.status, 200);
      const evalData = await evalRes.json();
      const codes = new Set(evalData.risks.filter((r) => r.source === "system").map((r) => r.riskCode));
      assert.ok(codes.has("abcAboveMarketMedian"));
      assert.ok(codes.has("singleSourceMarketRisk"));
      assert.ok(codes.has("missingSupportingEvidence"));
      // Manual risk preserved
      assert.ok(evalData.risks.some((r) => r.source === "manual" && r.title === "Seasonal road access issue"));

      // Re-evaluating preserves existing user acknowledgement on system risk
      const abcRisk = store.tables.MarketScopingRisk.find((r) => r.riskCode === "abcAboveMarketMedian");
      abcRisk.acknowledgedByUser = true;
      abcRisk.mitigationNotes = "Justified by pump site civil works.";
      const evalRes2 = await fetch(`${baseUrl}/api/market-scoping/50/evaluate-risks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const evalData2 = await evalRes2.json();
      const persistedAbcRisk = evalData2.risks.find((r) => r.riskCode === "abcAboveMarketMedian");
      assert.equal(persistedAbcRisk.acknowledgedByUser, true);
      assert.equal(persistedAbcRisk.mitigationNotes, "Justified by pump site civil works.");
    } finally {
      server.close();
    }
  });
});
