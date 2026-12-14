import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { Op } from "sequelize";

import marketScopingRoutes from "../routes/marketScopingRoutes.js";
import documentRoutes from "../routes/documentRoutes.js";
import rootRouter from "../routes/index.js";
import { errorHandler, wrapRouterStack } from "../middleware/asyncHandler.js";
import { credentialStamp } from "../middleware/permissionMiddleware.js";
import { ROLE_PERMISSIONS } from "../config/permissionMatrix.js";
import { sequelize } from "../models/db.js";
import { User } from "../models/userModel.js";
import { Department } from "../models/departmentModel.js";
import { Vendor } from "../models/vendorModel.js";
import { Document } from "../models/documentModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import { Notification } from "../models/notificationModel.js";
import { MutationReceipt } from "../models/mutationReceiptModel.js";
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
import { AUDIT_ACTIONS, verifyAuditEntries } from "../services/auditLog.js";
import {
  normalizeObservationPrice,
  evaluateObservationWarnings,
  computeStudyPriceAnalysis,
} from "../services/marketScopingCalculator.js";
import {
  normalizeMethodPayload,
  normalizeSupplierPayload,
  computeSupplierFunnel,
  EVIDENCE_PRESERVATION_MESSAGE,
} from "../services/marketScopingService.js";

function makeUser(id, name, roleKey, departmentId) {
  return {
    id,
    name,
    status: "active",
    departmentId,
    roleId: id,
    Role: {
      id,
      key: roleKey,
      name: roleKey,
      twoFactorRequired: false,
      sessionVersion: 0,
      Permissions: (ROLE_PERMISSIONS[roleKey] ?? []).map((key) => ({ key })),
    },
  };
}

function makeSession(user) {
  const now = Date.now();
  return {
    userId: user.id,
    roleId: user.roleId,
    roleSessionVersion: 0,
    authAt: now,
    loginSessionExpiresAt: now + 30 * 60_000,
    credentialHash: credentialStamp(user),
  };
}

function matchesWhere(row, where) {
  if (!where || typeof where !== "object") return true;
  if (where[Op.or]) {
    if (!where[Op.or].some((sub) => matchesWhere(row, sub))) return false;
  }
  for (const [key, expected] of Object.entries(where)) {
    const val = row[key];
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      if (Object.hasOwn(expected, Op.in)) {
        if (!expected[Op.in].includes(val)) return false;
        continue;
      }
      if (Object.hasOwn(expected, Op.ne)) {
        if (val === expected[Op.ne]) return false;
        continue;
      }
      if (Object.hasOwn(expected, Op.like)) {
        const pattern = String(expected[Op.like]).replace(/%/g, ".*");
        if (!new RegExp(`^${pattern}$`).test(String(val ?? ""))) return false;
        continue;
      }
    }
    if (val !== expected) return false;
  }
  return true;
}

function createInMemoryStore(t) {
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
    Document: [],
    AuditLog: [],
    Notification: [],
    MutationReceipt: [],
  };
  const seqs = Object.fromEntries(Object.keys(tables).map((k) => [k, 0]));
  const modelsByTable = {
    MarketScoping,
    MarketScopingItem,
    MarketScopingMethod,
    MarketScopingSupplier,
    MarketScopingObservation,
    MarketScopingAssessment,
    MarketScopingRisk,
    MarketScopingReview,
    MarketScopingEvidence,
    Document,
    AuditLog,
    Notification,
    MutationReceipt,
  };

  const departments = new Map([
    [1, { id: 1, code: "MO", name: "Office of the Mayor", status: "active" }],
    [4, { id: 4, code: "BAC", name: "BAC Secretariat", status: "active" }],
    [10, { id: 10, code: "ENGR", name: "Engineering", status: "active" }],
    [20, { id: 20, code: "HLTH", name: "Health", status: "active" }],
  ]);

  const vendors = new Map([
    [501, { id: 501, businessName: "Accredited Builders Inc.", registrationStatus: "verified" }],
    [502, { id: 502, businessName: "Sanctioned Corp.", registrationStatus: "blacklisted" }],
  ]);

  const users = new Map([
    [10, makeUser(10, "Engr Requester", "departmentRequester", 10)],
    [11, makeUser(11, "Engr Head", "headOfOffice", 10)],
    [12, makeUser(12, "Health Head", "headOfOffice", 20)],
    [20, makeUser(20, "BAC Chair", "bacChairperson", 4)],
    [21, makeUser(21, "BAC Secretariat", "bacSecretariat", 4)],
    [22, makeUser(22, "BAC Vice Chair", "bacViceChairperson", 4)],
    [30, makeUser(30, "Mayor HoPE", "hope", 1)],
    [40, makeUser(40, "Internal Auditor", "internalAuditor", 2)],
    [99, makeUser(99, "Bidder User", "vendor", null)],
  ]);

  const attachHelpers = (Model, tableName, row) => {
    const attrs = Model.getAttributes();
    const record = { ...row };
    Object.defineProperty(record, "constructor", {
      value: { getAttributes: () => attrs },
      enumerable: false,
    });
    record.get = (k) => (k ? record[k] : { ...record });
    record.toJSON = () => {
      const out = { ...record };
      delete out.get;
      delete out.toJSON;
      delete out.update;
      delete out.destroy;
      delete out.reload;
      return out;
    };
    record.update = async (patch) => {
      Object.assign(record, patch);
      if (Model === MarketScoping) {
        await MarketScoping.runHooks("beforeSave", record);
      }
      const idx = tables[tableName].findIndex((r) => r.id === record.id);
      if (idx !== -1) Object.assign(tables[tableName][idx], record.toJSON());
      return record;
    };
    record.destroy = async () => {
      tables[tableName] = tables[tableName].filter((r) => r.id !== record.id);
      return 1;
    };
    return record;
  };

  const hydrateIncludes = (tableName, record, include = []) => {
    const out = attachHelpers(modelsByTable[tableName] ?? MarketScoping, tableName, record);
    if (tableName === "MarketScoping") {
      out.department = departments.get(out.departmentId) ?? null;
      out.createdBy = users.get(out.createdById) ?? null;
      out.conductedBy = users.get(out.conductedById) ?? null;
      out.verifiedBy = users.get(out.verifiedById) ?? null;
      out.submittedBy = users.get(out.submittedById) ?? null;
      out.completedBy = users.get(out.completedById) ?? null;
      out.archivedBy = users.get(out.archivedById) ?? null;
      out.updatedBy = users.get(out.updatedById) ?? null;
      if (include?.length) {
        out.items = tables.MarketScopingItem.filter((r) => r.marketScopingId === out.id);
        out.methods = tables.MarketScopingMethod.filter((r) => r.marketScopingId === out.id);
        out.suppliers = tables.MarketScopingSupplier.filter((r) => r.marketScopingId === out.id).map(
          (s) => ({ ...s, linkedVendor: vendors.get(s.linkedVendorId) ?? null })
        );
        out.observations = tables.MarketScopingObservation.filter((r) => r.marketScopingId === out.id);
        out.assessment =
          tables.MarketScopingAssessment.find((r) => r.marketScopingId === out.id) ?? null;
        out.risks = tables.MarketScopingRisk.filter((r) => r.marketScopingId === out.id);
        out.reviews = tables.MarketScopingReview.filter((r) => r.marketScopingId === out.id).map(
          (rev) => ({ ...rev, reviewer: users.get(rev.reviewerId) ?? null })
        );
        out.evidenceLinks = tables.MarketScopingEvidence.filter(
          (r) => r.marketScopingId === out.id
        ).map((ev) => ({
          ...ev,
          document: tables.Document.find((d) => d.id === ev.documentId) ?? null,
          relatedSupplier:
            tables.MarketScopingSupplier.find((s) => s.id === ev.relatedSupplierId) ?? null,
          relatedMethod:
            tables.MarketScopingMethod.find((m) => m.id === ev.relatedMethodId) ?? null,
        }));
      }
    } else if (tableName === "MarketScopingEvidence") {
      out.document = tables.Document.find((d) => d.id === out.documentId) ?? null;
      out.relatedSupplier =
        tables.MarketScopingSupplier.find((s) => s.id === out.relatedSupplierId) ?? null;
      out.relatedMethod =
        tables.MarketScopingMethod.find((m) => m.id === out.relatedMethodId) ?? null;
    } else if (tableName === "MarketScopingSupplier") {
      out.linkedVendor = vendors.get(out.linkedVendorId) ?? null;
    } else if (tableName === "MarketScopingObservation") {
      out.excludedBy = users.get(out.excludedById) ?? null;
    } else if (tableName === "Document") {
      out.uploadedBy = users.get(out.uploadedById) ?? null;
    } else if (tableName === "MarketScopingReview") {
      out.reviewer = users.get(out.reviewerId) ?? null;
    }
    return out;
  };

  const wireModel = (Model, tableName) => {
    t.mock.method(Model, "findByPk", async (id, opts = {}) => {
      const row = tables[tableName].find((r) =>
        typeof r.id === "string" || typeof id === "string" && !/^\d+$/.test(id)
          ? String(r.id) === String(id)
          : Number(r.id) === Number(id)
      );
      if (!row) return null;
      return opts.include ? hydrateIncludes(tableName, row, opts.include) : attachHelpers(Model, tableName, row);
    });
    t.mock.method(Model, "findOne", async (opts = {}) => {
      let rows = tables[tableName].filter((r) => matchesWhere(r, opts.where));
      if (opts.order?.length) {
        const [[field, dir]] = opts.order;
        rows = [...rows].sort((a, b) =>
          dir === "DESC" ? (b[field] > a[field] ? 1 : -1) : a[field] > b[field] ? 1 : -1
        );
      }
      const row = rows[0];
      if (!row) return null;
      return opts.include ? hydrateIncludes(tableName, row, opts.include) : attachHelpers(Model, tableName, row);
    });
    t.mock.method(Model, "findAll", async (opts = {}) => {
      let rows = tables[tableName].filter((r) => matchesWhere(r, opts.where));
      if (opts.order?.length) {
        const [[field, dir]] = opts.order;
        rows = [...rows].sort((a, b) =>
          dir === "DESC" ? (b[field] > a[field] ? 1 : -1) : a[field] > b[field] ? 1 : -1
        );
      }
      return rows.map((r) =>
        opts.include ? hydrateIncludes(tableName, r, opts.include) : attachHelpers(Model, tableName, r)
      );
    });
    t.mock.method(Model, "count", async (opts = {}) =>
      tables[tableName].filter((r) => matchesWhere(r, opts.where)).length
    );
    t.mock.method(Model, "create", async (data) => {
      if (Model === MutationReceipt && tables[tableName].some((r) => r.id === data.id)) {
        throw Object.assign(new Error("duplicate"), { name: "SequelizeUniqueConstraintError" });
      }
      const defaults = {};
      for (const [k, def] of Object.entries(Model.getAttributes())) {
        if (def.defaultValue !== undefined && typeof def.defaultValue !== "function") {
          defaults[k] = def.defaultValue;
        }
      }
      const row = {
        ...defaults,
        ...data,
        id: data.id ?? ++seqs[tableName],
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      if (Model === MarketScoping) {
        await MarketScoping.runHooks("beforeSave", row);
      }
      tables[tableName].push(row);
      return attachHelpers(Model, tableName, row);
    });
    t.mock.method(Model, "bulkCreate", async (rows) => {
      const created = [];
      for (const r of rows) {
        created.push(await Model.create(r));
      }
      return created;
    });
    t.mock.method(Model, "destroy", async (opts = {}) => {
      const before = tables[tableName].length;
      tables[tableName] = tables[tableName].filter((r) => !matchesWhere(r, opts.where));
      return before - tables[tableName].length;
    });
  };

  const fakeTx = { LOCK: { UPDATE: "UPDATE" } };
  t.mock.method(sequelize, "transaction", async (fn) => fn(fakeTx));
  t.mock.method(User, "findByPk", async (id) => users.get(Number(id)) ?? null);
  t.mock.method(User, "findAll", async () => [...users.values()]);
  t.mock.method(Department, "findByPk", async (id) => departments.get(Number(id)) ?? null);
  t.mock.method(Department, "findAll", async () => [...departments.values()]);
  t.mock.method(Vendor, "findByPk", async (id) => vendors.get(Number(id)) ?? null);
  t.mock.method(Vendor, "update", async () => {
    assert.fail("Market Scoping must NEVER call Vendor.update");
  });
  t.mock.method(Vendor, "create", async () => {
    assert.fail("Market Scoping must NEVER call Vendor.create");
  });

  wireModel(MarketScoping, "MarketScoping");
  wireModel(MarketScopingItem, "MarketScopingItem");
  wireModel(MarketScopingMethod, "MarketScopingMethod");
  wireModel(MarketScopingSupplier, "MarketScopingSupplier");
  wireModel(MarketScopingObservation, "MarketScopingObservation");
  wireModel(MarketScopingAssessment, "MarketScopingAssessment");
  wireModel(MarketScopingRisk, "MarketScopingRisk");
  wireModel(MarketScopingReview, "MarketScopingReview");
  wireModel(MarketScopingEvidence, "MarketScopingEvidence");
  wireModel(Document, "Document");
  wireModel(AuditLog, "AuditLog");
  wireModel(Notification, "Notification");
  wireModel(MutationReceipt, "MutationReceipt");

  return { tables, users, vendors };
}

function makeTestApp(getActiveSession) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = getActiveSession();
    next();
  });
  wrapRouterStack(marketScopingRoutes);
  wrapRouterStack(documentRoutes);
  app.use("/api/market-scoping", marketScopingRoutes);
  app.use("/api/documents", documentRoutes);
  app.use(errorHandler);
  return app;
}

async function withServer(app, fn) {
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

describe("MS-04..MS-09: Market Scoping Workflow, Evidence, Calculator & Revision Lifecycle", () => {
  it("validates MS-04 methods, MS-05 non-eligibility guardrails & funnel, and MS-06 calculator edge cases", () => {
    // MS-04 method validation
    assert.throws(
      () => normalizeMethodPayload({ methodType: "invalidType" }),
      (e) => e.status === 400
    );
    assert.throws(
      () =>
        normalizeMethodPayload({
          methodType: "catalogBenchmark",
          isConducted: true,
          metadata: { catalogUrl: "javascript:alert(1)" },
        }),
      (e) => e.status === 400
    );
    assert.throws(
      () => normalizeMethodPayload({ methodType: "other", isConducted: true }),
      (e) => e.status === 400 && /other/i.test(e.message)
    );
    const histMethod = normalizeMethodPayload({
      methodType: "historicalPrice",
      isConducted: true,
      activityDate: "2026-05-10",
      summary: "Reviewed 2022 award prices",
      metadata: { priorContractYear: 2022, priorUnitPrice: "42000.50" },
    });
    assert.equal(histMethod.metadata.historicalAgeWarning, true);
    assert.equal(histMethod.metadata.priorUnitPrice, 42000.5);

    // MS-05 non-eligibility guardrail & cumulative funnel
    for (const forbidden of ["eligibleToBid", "registrationStatus", "canBid", "accreditationStatus"]) {
      assert.throws(
        () => normalizeSupplierPayload({ supplierName: "ABC Supply", [forbidden]: true }),
        (e) => e.status === 400 && /eligibility/i.test(e.message)
      );
    }
    const funnel = computeSupplierFunnel([
      { researchStage: "identified", geographicScope: "local" },
      { researchStage: "contacted", geographicScope: "local" },
      { researchStage: "responded", geographicScope: "regional" },
      { researchStage: "preliminarilyCapable", geographicScope: "national" },
    ]);
    assert.equal(funnel.suppliersIdentifiedCount, 4);
    assert.equal(funnel.suppliersContactedCount, 3);
    assert.equal(funnel.suppliersRespondedCount, 2);
    assert.equal(funnel.suppliersCapableCount, 1);
    assert.equal(funnel.byGeographicScope.local, 2);

    // MS-06 applyStandardVat & double-counting guard + historical staleness warnings
    const stdVat = normalizeObservationPrice({
      unitPrice: 1000,
      quantity: 2,
      vatIncluded: false,
      applyStandardVat: true,
      shippingCost: 150,
    });
    assert.equal(stdVat.vatAdjustmentApplied, 240);
    assert.equal(stdVat.totalNormalizedPrice, 2390);
    assert.equal(stdVat.normalizedUnitPrice, 1195);

    assert.throws(
      () =>
        normalizeObservationPrice({
          unitPrice: 1000,
          quantity: 2,
          vatIncluded: true,
          applyStandardVat: true,
        }),
      (e) => e.status === 400 && /double-counting/i.test(e.message)
    );

    const refDate = new Date(Date.UTC(2026, 5, 1));
    const staleWarn = evaluateObservationWarnings(
      { sourceType: "canvass", observedDate: "2024-01-01", validityDate: "2026-05-01" },
      refDate
    );
    assert.equal(staleWarn.isHistoricalWarning, true);
    assert.equal(staleWarn.isExpiredQuote, true);

    const analysis = computeStudyPriceAnalysis(
      { proposedAbc: 200000 },
      [
        {
          marketScopingItemId: 1,
          unitPrice: 10000,
          quantity: 10,
          vatIncluded: true,
          unit: "unit",
        },
        {
          marketScopingItemId: 1,
          unitPrice: 15000,
          quantity: 10,
          vatIncluded: true,
          unit: "box",
        },
      ],
      [{ id: 1, itemNo: 1, itemName: "Laptop", quantity: 10, estimatedTotalCost: 120000 }],
      refDate
    );
    assert.equal(analysis.insufficientDataWarning, true);
    assert.equal(analysis.perItemBreakdown.length, 1);
    assert.equal(analysis.perItemBreakdown[0].medianTotalPrice, 125000);
    assert.ok(analysis.warnings.some((w) => w.code === "LIMITED_MARKET_DATA"));
    assert.ok(analysis.warnings.some((w) => w.code === "HIGH_PRICE_VARIATION"));
    assert.ok(analysis.warnings.some((w) => w.code === "ABC_ABOVE_MARKET_MEDIAN"));
    assert.ok(analysis.warnings.some((w) => w.code === "UNIT_BASIS_MISMATCH"));
  });

  it("executes full MS-04..MS-09 API lifecycle, evidence preservation, separation of duties, and v1->v2 revision cloning", async (t) => {
    const store = createInMemoryStore(t);
    let session = makeSession(store.users.get(10)); // ENGR requester
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      const jsonPost = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const jsonPatch = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const jsonPut = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

      // 1. Create study in draft with 1 item
      const createRes = await jsonPost("/api/market-scoping", {
        title: "Solar Streetlights Phase 1",
        fiscalYear: 2026,
        category: "goods",
        proposedAbc: 500000,
        intendedQuantity: 10,
        unitOfMeasurement: "set",
        items: [{ itemName: "Solar LED Assembly", unit: "set", quantity: 10, estimatedUnitCost: 50000 }],
      });
      assert.equal(createRes.status, 201);
      const study = await createRes.json();
      assert.equal(study.referenceNo, "MS-2026-0001");
      assert.equal(study.version, 1);
      const itemId = study.items[0].id;

      // 2. MS-04: Sync & add research methodologies (preserving IDs on sync!)
      const methodRes = await jsonPost(`/api/market-scoping/${study.id}/methods`, {
        methodType: "canvassing",
        isConducted: true,
        activityDate: "2026-05-15",
        summary: "Sent canvass forms to 3 suppliers.",
        metadata: { canvassMode: "email", quotationsRequested: 3, quotationsReceived: 2 },
      });
      assert.equal(methodRes.status, 201);
      const canvassMethod = await methodRes.json();

      const syncRes = await jsonPut(`/api/market-scoping/${study.id}/methods`, {
        methods: [
          {
            methodType: "canvassing",
            isConducted: true,
            summary: "Updated canvass summary",
          },
          {
            methodType: "rfi",
            isConducted: true,
            activityDate: "2026-05-12",
            summary: "Published technical RFI",
            metadata: { recipientCount: 4 },
          },
        ],
      });
      assert.equal(syncRes.status, 200);
      const synced = await syncRes.json();
      assert.equal(synced.methods[0].id, canvassMethod.id);

      // 3. MS-05: Suppliers + non-eligibility guardrails + funnel
      const badSupplier = await jsonPost(`/api/market-scoping/${study.id}/suppliers`, {
        supplierName: "Sneaky Bidder",
        eligibleToBid: true,
      });
      assert.equal(badSupplier.status, 400);

      const s1Res = await jsonPost(`/api/market-scoping/${study.id}/suppliers`, {
        supplierName: "Accredited Builders Inc.",
        linkedVendorId: 501,
        geographicScope: "local",
        researchStage: "preliminarilyCapable",
      });
      assert.equal(s1Res.status, 201);
      const s1Body = await s1Res.json();
      assert.equal(s1Body.supplier.procurementEligibilityGranted, false);
      assert.equal(s1Body.funnel.suppliersIdentifiedCount, 1);
      assert.equal(s1Body.funnel.suppliersCapableCount, 1);

      const s2Res = await jsonPost(`/api/market-scoping/${study.id}/suppliers`, {
        supplierName: "Regional Solar Supply",
        geographicScope: "regional",
        researchStage: "contacted",
      });
      assert.equal(s2Res.status, 201);
      assert.equal((await s2Res.json()).funnel.suppliersIdentifiedCount, 2);

      const availRes = await jsonPut(`/api/market-scoping/${study.id}/market-availability`, {
        localAvailability: true,
        regionalAvailability: true,
        nationalAvailability: true,
        alternativeProductsAvailable: false,
        supplyLimitations: "Only 2 local/regional respondents within 15-day timeframe.",
        marketObservations: "Documented limited local competition; sufficient capability.",
      });
      assert.equal(availRes.status, 200);

      // 4. MS-06: Observations + preview + exclusion reason enforcement (ONLY 2 comparable obs -> NO 3-quote block!)
      const previewRes = await jsonPost("/api/market-scoping/calculate-preview", {
        unitPrice: 45000,
        quantity: 10,
        vatIncluded: false,
        vatAdjustment: 54000,
        shippingCost: 6000,
      });
      assert.equal(previewRes.status, 200);
      assert.equal((await previewRes.json()).totalNormalizedPrice, 510000);

      const obs1Res = await jsonPost(`/api/market-scoping/${study.id}/observations`, {
        marketScopingItemId: itemId,
        marketScopingMethodId: canvassMethod.id,
        marketScopingSupplierId: s1Body.supplier.id,
        sourceType: "canvass",
        sourceName: "Accredited Builders Inc.",
        unit: "set",
        quantity: 10,
        unitPrice: 46000,
        vatIncluded: true,
        shippingCost: 10000,
      });
      assert.equal(obs1Res.status, 201);
      const obs1 = await obs1Res.json();
      assert.equal(obs1.observation.totalNormalizedPrice, 470000);
      assert.equal(obs1.analysis.comparableObservationCount, 1);

      // Add a second observation, then exclude it and verify exclusionReason required
      const obs2Res = await jsonPost(`/api/market-scoping/${study.id}/observations`, {
        marketScopingItemId: itemId,
        sourceType: "catalog",
        sourceName: "Outlier Online Listing",
        unit: "set",
        quantity: 10,
        unitPrice: 95000,
        vatIncluded: true,
      });
      assert.equal(obs2Res.status, 201);
      const obs2 = await obs2Res.json();

      const badExclude = await jsonPost(
        `/api/market-scoping/${study.id}/observations/${obs2.observation.id}/exclude`,
        { excludedFromAnalysis: true, exclusionReason: "  " }
      );
      assert.equal(badExclude.status, 400);

      const okExclude = await jsonPost(
        `/api/market-scoping/${study.id}/observations/${obs2.observation.id}/exclude`,
        { excludedFromAnalysis: true, exclusionReason: "Includes civil tower erection not in scope" }
      );
      assert.equal(okExclude.status, 200);
      const excludedData = await okExclude.json();
      assert.equal(excludedData.observation.excludedById, 10);
      assert.equal(excludedData.analysis.comparableObservationCount, 1);
      assert.equal(excludedData.analysis.excludedObservationCount, 1);
      assert.equal(excludedData.analysis.medianTotalPrice, 470000);

      // 5. MS-07: Evidence upload via /api/documents (PDF accepted, spoofed/DOCX rejected, append-only)
      const spoofForm = new FormData();
      spoofForm.append("file", new Blob(["<script>alert(1)</script>"], { type: "application/pdf" }), "quote.pdf");
      spoofForm.append("entityRef", "marketScoping");
      spoofForm.append("entityId", String(study.id));
      const spoofRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: spoofForm });
      assert.equal(spoofRes.status, 400);

      const docxForm = new FormData();
      docxForm.append(
        "file",
        new Blob(["PK"], {
          type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        }),
        "notes.docx"
      );
      docxForm.append("entityRef", "marketScoping");
      docxForm.append("entityId", String(study.id));
      const docxRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: docxForm });
      assert.equal(docxRes.status, 400);

      const pdfForm1 = new FormData();
      pdfForm1.append("file", new Blob(["%PDF-1.7\nCanvass Quote 1"], { type: "application/pdf" }), "quote1.pdf");
      pdfForm1.append("entityRef", "marketScoping");
      pdfForm1.append("entityId", String(study.id));
      pdfForm1.append("docType", "quotation");
      pdfForm1.append("label", "Supplier 1 Quote");
      const upload1 = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: pdfForm1 });
      assert.equal(upload1.status, 201);
      const doc1 = await upload1.json();

      // Upload a second quotation with SAME docType -> append-only, doc1 must NOT be destroyed!
      const pngBytes = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
      const pngForm2 = new FormData();
      pngForm2.append("file", new Blob([pngBytes], { type: "image/png" }), "screenshot.png");
      pngForm2.append("entityRef", "marketScoping");
      pngForm2.append("entityId", String(study.id));
      pngForm2.append("docType", "quotation");
      pngForm2.append("label", "Catalog Screenshot");
      const upload2 = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: pngForm2 });
      assert.equal(upload2.status, 201);
      const doc2 = await upload2.json();

      const evListRes = await fetch(`${baseUrl}/api/market-scoping/${study.id}/evidence`);
      assert.equal(evListRes.status, 200);
      const evList = await evListRes.json();
      assert.equal(evList.evidenceLinks.length, 2);

      // Upload & delete a draft typo document BEFORE submission -> allowed
      const draftTypoForm = new FormData();
      draftTypoForm.append("file", new Blob(["%PDF-1.4\ntypo"], { type: "application/pdf" }), "typo.pdf");
      draftTypoForm.append("entityRef", "marketScoping");
      draftTypoForm.append("entityId", String(study.id));
      const typoDoc = await (await fetch(`${baseUrl}/api/documents`, { method: "POST", body: draftTypoForm })).json();
      const delDraftRes = await fetch(`${baseUrl}/api/documents/${typoDoc.id}`, { method: "DELETE" });
      assert.equal(delDraftRes.status, 200);

      // 6. MS-09: Submission blocked before assessment, then MS-08 assessment & manual risk, then submit with ONLY 1 comparable observation!
      const prematureSubmit = await jsonPost(`/api/market-scoping/${study.id}/submit`, {});
      assert.equal(prematureSubmit.status, 400);

      const assessmentRes = await jsonPut(`/api/market-scoping/${study.id}/assessment`, {
        observedFacts: {
          proposedSpecs: "60W Solar LED with LiFePO4 battery",
          marketAvailableSpecs: "60W Solar LED available from 2 suppliers",
          requiredFeaturesAvailable: true,
          observedFactsSummary: "Verified market availability across local and regional suppliers.",
          problemFlags: { limitedSpareParts: false, excessiveDeliveryPeriod: false },
        },
        gppbMatrix: {
          costEstimate: { status: "yes", remarks: "ABC is within 6.4% of normalized quote." },
          designSpec: { status: "yes", remarks: "Specs are standard commercial off-the-shelf." },
          technicalCriteria: { status: "yes", remarks: "Non-restrictive." },
          deliveryLeadTime: { status: "yes", remarks: "15 days achievable." },
          storageWarehousing: { status: "na", remarks: "Direct installation upon delivery." },
          identifiedRisks: { status: "no", remarks: "Limited to 1 comparable local quote; monitored." },
        },
        officerConclusions: {
          isMarketAvailable: true,
          sufficientSuppliers: true,
          specsFeasible: true,
          abcSupportedByEvidence: true,
          deliveryOrSupplyRisksExist: true,
          specAdjustmentsRecommended: false,
          conclusionExplanation: "Market supports the proposed ABC even with limited local quotations.",
          recommendations: "Proceed to PPMP inclusion and competitive bidding.",
        },
      });
      assert.equal(assessmentRes.status, 200);
      const assessmentData = await assessmentRes.json();
      assert.equal(assessmentData.structured.observedFacts.proposedSpecs, "60W Solar LED with LiFePO4 battery");
      assert.equal(assessmentData.structured.gppbMatrix.length, 6);
      assert.equal(assessmentData.structured.officerConclusions.abcSupportedByEvidence, true);

      const riskRes = await jsonPost(`/api/market-scoping/${study.id}/risks`, {
        title: "Single comparable quote",
        severity: "medium",
        explanation: "Only 1 comparable observation remained after excluding outlier.",
      });
      assert.equal(riskRes.status, 201);

      // Submit with 1 comparable observation (proving no 3-quote hard block!)
      const submitRes = await jsonPost(`/api/market-scoping/${study.id}/submit`, {
        remarks: "Ready for BAC review",
      });
      assert.equal(submitRes.status, 200);
      const submitted = await submitRes.json();
      assert.equal(submitted.status, "submittedForVerification");
      assert.equal(submitted.editable, false);

      // Locked after submission: PATCH, observation add, and document delete/upload all blocked
      assert.equal((await jsonPatch(`/api/market-scoping/${study.id}`, { title: "Tamper" })).status, 409);
      assert.equal(
        (
          await jsonPost(`/api/market-scoping/${study.id}/observations`, {
            unitPrice: 100,
            quantity: 1,
          })
        ).status,
        409
      );
      assert.equal((await fetch(`${baseUrl}/api/documents/${doc1.id}`, { method: "DELETE" })).status, 409);

      // 7. MS-09: BAC Return -> evidence preserved -> resubmit
      session = makeSession(store.users.get(20)); // BAC Chair
      const badReturn = await jsonPost(`/api/market-scoping/${study.id}/return`, { remarks: "" });
      assert.equal(badReturn.status, 400);

      const returnRes = await jsonPost(`/api/market-scoping/${study.id}/return`, {
        remarks: "Clarify battery warranty duration.",
      });
      assert.equal(returnRes.status, 200);
      assert.equal((await returnRes.json()).status, "returnedForRevision");

      // Back to ENGR requester: cannot delete previously submitted doc1/doc2 (409!), can update study & resubmit
      session = makeSession(store.users.get(10));
      const delAfterReturn = await fetch(`${baseUrl}/api/documents/${doc1.id}`, { method: "DELETE" });
      assert.equal(delAfterReturn.status, 409);
      assert.equal((await delAfterReturn.json()).message, EVIDENCE_PRESERVATION_MESSAGE);

      const evId1 = evList.evidenceLinks[0].id;
      const delEvAfterReturn = await fetch(`/api/market-scoping/${study.id}/evidence/${evId1}`.replace(/^/, baseUrl), {
        method: "DELETE",
      });
      assert.equal(delEvAfterReturn.status, 409);

      const resubmitRes = await jsonPost(`/api/market-scoping/${study.id}/submit`, {
        remarks: "Added battery warranty note.",
      });
      assert.equal(resubmitRes.status, 200);

      // 8. Separation of duties check: requester cannot verify (403); even if BAC Secretariat created a study, they cannot verify their own!
      session = makeSession(store.users.get(10)); // lacks verify -> 403
      assert.equal((await jsonPost(`/api/market-scoping/${study.id}/verify`, {})).status, 403);

      // Create a study as BAC Secretariat (user 21) and try self-verification
      session = makeSession(store.users.get(21));
      const createSecRes = await jsonPost("/api/market-scoping", { title: "BAC Own Study", fiscalYear: 2026 });
      assert.equal(createSecRes.status, 201);
      const secStudy = await createSecRes.json();
      assert.equal(
        (
          await jsonPost(`/api/market-scoping/${secStudy.id}/methods`, {
            methodType: "canvassing",
            isConducted: true,
            summary: "Canvassed",
          })
        ).status,
        201
      );
      assert.equal(
        (
          await jsonPut(`/api/market-scoping/${secStudy.id}/market-availability`, {
            marketObservations: "Documented zero-price market inquiry",
          })
        ).status,
        200
      );
      assert.equal(
        (
          await jsonPut(`/api/market-scoping/${secStudy.id}/assessment`, {
            observedFactsSummary: "Specs checked",
            costEstimateStatus: "yes",
            designSpecStatus: "yes",
            technicalCriteriaStatus: "yes",
            deliveryLeadTimeStatus: "yes",
            storageWarehousingStatus: "yes",
            identifiedRisksStatus: "yes",
            conclusionExplanation: "Complete",
          })
        ).status,
        200
      );
      assert.equal((await jsonPost(`/api/market-scoping/${secStudy.id}/submit`, {})).status, 200);
      const selfVerify = await jsonPost(`/api/market-scoping/${secStudy.id}/verify`, {});
      assert.equal(selfVerify.status, 403);
      assert.match((await selfVerify.json()).message, /separation of duties/i);

      // 9. Independent BAC Chairperson verifies Study #1 (cannot complete/archive!)
      session = makeSession(store.users.get(20)); // BAC Chair
      const pastDateVerify = await jsonPost(`/api/market-scoping/${study.id}/verify`, {
        validUntil: "2020-01-01",
      });
      assert.equal(pastDateVerify.status, 400);

      const verifyRes = await jsonPost(`/api/market-scoping/${study.id}/verify`, {
        remarks: "Verified per GPPB Res. 03-2025.",
        validUntil: "2027-06-30",
      });
      assert.equal(verifyRes.status, 200);
      const verified = await verifyRes.json();
      assert.equal(verified.status, "verified");
      assert.equal(verified.verifiedById, 20);

      // BAC Chair does NOT have marketScoping.complete or marketScoping.archive -> 403
      assert.equal((await jsonPost(`/api/market-scoping/${study.id}/complete`, {})).status, 403);
      assert.equal((await jsonPost(`/api/market-scoping/${study.id}/archive`, {})).status, 403);

      // Other department head (Health Head 12) cannot complete Engineering's study -> 403
      session = makeSession(store.users.get(12));
      assert.equal((await jsonPost(`/api/market-scoping/${study.id}/complete`, {})).status, 403);

      // Engineering Head of Office (11) completes study (separate action from verify!)
      session = makeSession(store.users.get(11));
      assert.equal((await jsonPost(`/api/market-scoping/${study.id}/archive`, {})).status, 403);
      const completeRes = await jsonPost(`/api/market-scoping/${study.id}/complete`, {
        remarks: "Noted and completed for PPMP.",
      });
      assert.equal(completeRes.status, 200);
      assert.equal((await completeRes.json()).status, "completed");

      // 10. Post-completion revision cloning (v1 -> v2)
      session = makeSession(store.users.get(10));
      const badRevise = await jsonPost(`/api/market-scoping/${study.id}/revise`, { reason: "" });
      assert.equal(badRevise.status, 400);

      const reviseRes = await jsonPost(`/api/market-scoping/${study.id}/revise`, {
        reason: "Increase quantity from 10 to 15 sets for barangay expansion.",
      });
      assert.equal(reviseRes.status, 201);
      const v2 = await reviseRes.json();
      assert.equal(v2.version, 2);
      assert.equal(v2.originStudyId, study.id);
      assert.equal(v2.previousRevisionId, study.id);
      assert.equal(v2.isLatestRevision, true);
      assert.equal(v2.status, "inProgress");
      assert.equal(v2.verifiedById, null);
      assert.equal(v2.evidenceLinks.length, 2);
      assert.equal(v2.evidenceLinks[0].preservedOnRevision, true);

      // Prior v1 remains completed & read-only
      const v1Check = await (await fetch(`${baseUrl}/api/market-scoping/${study.id}`)).json();
      assert.equal(v1Check.isLatestRevision, false);
      assert.equal(v1Check.status, "completed");
      assert.equal(v1Check.editable, false);

      // Preserved evidence cannot be deleted on v2 (409)
      const v2EvId = v2.evidenceLinks[0].id;
      const v2DelEv = await fetch(`${baseUrl}/api/market-scoping/${v2.id}/evidence/${v2EvId}`, {
        method: "DELETE",
      });
      assert.equal(v2DelEv.status, 409);

      // Revisions list & Audit trail RBAC
      const revisionsList = await (
        await fetch(`${baseUrl}/api/market-scoping/${v2.id}/revisions`)
      ).json();
      assert.equal(revisionsList.revisions.length, 2);

      // departmentRequester lacks marketScoping.viewAudit -> 403
      assert.equal((await fetch(`${baseUrl}/api/market-scoping/${v2.id}/audit`)).status, 403);

      // Internal Auditor can inspect full lineage audit & download preserved doc1
      session = makeSession(store.users.get(40));
      const auditRes = await fetch(`${baseUrl}/api/market-scoping/${v2.id}/audit`);
      assert.equal(auditRes.status, 200);
      const auditBody = await auditRes.json();
      assert.ok(auditBody.auditLogs.some((a) => a.actionType === AUDIT_ACTIONS.MARKET_SCOPING_VERIFIED));
      assert.ok(auditBody.auditLogs.some((a) => a.actionType === AUDIT_ACTIONS.MARKET_SCOPING_REVISION_CREATED));

      const dlRes = await fetch(`${baseUrl}/api/documents/${doc2.id}/download`);
      assert.equal(dlRes.status, 200);

      // Verify v2 can be submitted, verified by BAC Chair, completed by Head, and archived by HoPE
      session = makeSession(store.users.get(10));
      assert.equal((await jsonPost(`/api/market-scoping/${v2.id}/submit`, {})).status, 200);
      session = makeSession(store.users.get(22)); // BAC Vice-Chair
      assert.equal((await jsonPost(`/api/market-scoping/${v2.id}/verify`, { remarks: "Verified v2" })).status, 200);
      session = makeSession(store.users.get(11)); // ENGR Head
      assert.equal((await jsonPost(`/api/market-scoping/${v2.id}/complete`, {})).status, 200);
      session = makeSession(store.users.get(30)); // HoPE
      const archiveRes = await jsonPost(`/api/market-scoping/${v2.id}/archive`, { remarks: "Archived v2" });
      assert.equal(archiveRes.status, 200);
      assert.equal((await archiveRes.json()).status, "archived");

      // Tamper-evident hash chain verification over all recorded AuditLog entries!
      const chainResult = verifyAuditEntries(store.tables.AuditLog);
      assert.equal(chainResult.intact, true, JSON.stringify(chainResult.problems));
    });
  });

  it("enforces edge-case guards across MS-04..MS-09 (IDOR, system risks, conductor SoD, ABC recompute, JPEG upload, state errors)", async (t) => {
    const store = createInMemoryStore(t);
    let session = makeSession(store.users.get(10)); // ENGR requester
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      const jsonPost = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const jsonPatch = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const jsonPut = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

      // Create Study A (ENGR, conductedById = BAC Vice Chair 22!) and Study B (HLTH)
      const sARes = await jsonPost("/api/market-scoping", {
        title: "Study A",
        fiscalYear: 2026,
        proposedAbc: 100000,
        conductedById: 22,
        items: [{ itemName: "Generator", quantity: 1, estimatedUnitCost: 100000 }],
      });
      assert.equal(sARes.status, 201);
      const studyA = await sARes.json();

      session = makeSession(store.users.get(12)); // HLTH Head
      const sBRes = await jsonPost("/api/market-scoping", {
        title: "Study B",
        fiscalYear: 2026,
        items: [{ itemName: "Medicine", quantity: 10, estimatedUnitCost: 500 }],
      });
      assert.equal(sBRes.status, 201);
      const studyB = await sBRes.json();

      // Upload a document on Study B (HLTH)
      const jpgBytes = Buffer.from("ffd8ffe000104a464946", "hex");
      const hlthForm = new FormData();
      hlthForm.append("file", new Blob([jpgBytes], { type: "image/jpeg" }), "hlth.jpg");
      hlthForm.append("entityRef", "marketScoping");
      hlthForm.append("entityId", String(studyB.id));
      const hlthDocRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: hlthForm });
      assert.equal(hlthDocRes.status, 201);
      const hlthDoc = await hlthDocRes.json();

      // Switch back to ENGR requester (Study A)
      session = makeSession(store.users.get(10));

      // Cannot download HLTH document from ENGR -> 403
      assert.equal((await fetch(`${baseUrl}/api/documents/${hlthDoc.id}/download`)).status, 403);

      // Cannot IDOR-attach Study B's document onto Study A -> 403
      assert.equal(
        (
          await jsonPost(`/api/market-scoping/${studyA.id}/evidence`, {
            documentId: hlthDoc.id,
            evidenceCategory: "quotation",
          })
        ).status,
        403
      );

      // Cannot IDOR-link Study B's item onto Study A's observation -> 400
      assert.equal(
        (
          await jsonPost(`/api/market-scoping/${studyA.id}/observations`, {
            marketScopingItemId: studyB.items[0].id,
            unitPrice: 90000,
            quantity: 1,
          })
        ).status,
        400
      );

      // MS-06 calculate-preview error handling returns 400 cleanly (not 500!)
      assert.equal(
        (
          await jsonPost("/api/market-scoping/calculate-preview", {
            unitPrice: 100,
            quantity: 1,
            vatIncluded: true,
            vatAdjustment: 12,
          })
        ).status,
        400
      );

      // MS-04 method PATCH & DELETE
      const mRes = await jsonPost(`/api/market-scoping/${studyA.id}/methods`, {
        methodType: "rfi",
        isConducted: true,
        summary: "Initial RFI",
      });
      const m = await mRes.json();
      const mPatch = await jsonPatch(`/api/market-scoping/${studyA.id}/methods/${m.id}`, {
        limitationsNote: "Only 1 response",
      });
      assert.equal(mPatch.status, 200);
      assert.equal((await mPatch.json()).summary, "Initial RFI");

      const mList = await fetch(`/api/market-scoping/${studyA.id}/methods`.replace(/^/, baseUrl));
      assert.equal(mList.status, 200);
      assert.ok((await mList.json()).catalog.rfi);

      // MS-05 supplier PATCH, DELETE, bad linkedVendorId, blacklisted linkedVendor warning
      assert.equal(
        (
          await jsonPost(`/api/market-scoping/${studyA.id}/suppliers`, {
            supplierName: "Unknown",
            linkedVendorId: 99999,
          })
        ).status,
        400
      );
      const supRes = await jsonPost(`/api/market-scoping/${studyA.id}/suppliers`, {
        supplierName: "Sanctioned Corp.",
        linkedVendorId: 502,
        researchStage: "identified",
      });
      assert.equal(supRes.status, 201);
      const sup = (await supRes.json()).supplier;
      assert.equal(sup.linkedVendor.isBlacklisted, true);

      const supPatch = await jsonPatch(`/api/market-scoping/${studyA.id}/suppliers/${sup.id}`, {
        researchStage: "responded",
      });
      assert.equal(supPatch.status, 200);
      assert.equal((await supPatch.json()).funnel.suppliersRespondedCount, 1);

      // MS-06 observation PATCH, restore excluded, ABC recompute, DELETE
      const obsRes = await jsonPost(`/api/market-scoping/${studyA.id}/observations`, {
        marketScopingItemId: studyA.items[0].id,
        unitPrice: 80000,
        quantity: 1,
      });
      const obs = (await obsRes.json()).observation;

      // Update proposedAbc on study -> abcMedianDiff must recompute!
      const abcPatch = await jsonPatch(`/api/market-scoping/${studyA.id}`, { proposedAbc: 90000 });
      assert.equal(abcPatch.status, 200);
      assert.equal((await abcPatch.json()).abcMedianDiff, 10000);

      // Toggle isComparable: false without reason -> 400
      assert.equal(
        (
          await jsonPatch(`/api/market-scoping/${studyA.id}/observations/${obs.id}`, {
            isComparable: false,
          })
        ).status,
        400
      );

      // Exclude then restore observation
      await jsonPost(`/api/market-scoping/${studyA.id}/observations/${obs.id}/exclude`, {
        excludedFromAnalysis: true,
        exclusionReason: "Temp exclude",
      });
      const restoreRes = await jsonPost(`/api/market-scoping/${studyA.id}/observations/${obs.id}/exclude`, {
        excludedFromAnalysis: false,
      });
      assert.equal(restoreRes.status, 200);
      const restored = await restoreRes.json();
      assert.equal(restored.observation.excludedById, null);
      assert.equal(restored.analysis.comparableObservationCount, 1);

      // MS-07 JPEG upload & metadata PATCH
      const engrForm = new FormData();
      engrForm.append("file", new Blob([jpgBytes], { type: "image/jpeg" }), "canvass.jpg");
      engrForm.append("entityRef", "marketScoping");
      engrForm.append("entityId", String(studyA.id));
      const engrDoc = await (await fetch(`${baseUrl}/api/documents`, { method: "POST", body: engrForm })).json();
      const evRows = await (await fetch(`${baseUrl}/api/market-scoping/${studyA.id}/evidence`)).json();
      const evId = evRows.evidenceLinks[0].id;
      const patchEv = await jsonPatch(`/api/market-scoping/${studyA.id}/evidence/${evId}`, {
        evidenceCategory: "quotation",
        sourceName: "Sanctioned Corp.",
        obtainedDate: "2026-05-10",
        relatedSupplierId: sup.id,
        relatedMethodId: m.id,
      });
      assert.equal(patchEv.status, 200);
      assert.equal((await patchEv.json()).evidenceCategory, "quotation");
      assert.ok(engrDoc.checksum);

      // MS-08 system risk vs manual risk protections & GPPB matrix validation
      const sysRisk = await MarketScopingRisk.create({
        marketScopingId: studyA.id,
        source: "system",
        riskCode: "singleSourceMarketRisk",
        title: "Single market source",
        severity: "high",
      });
      // Cannot delete system risk -> 409
      assert.equal(
        (await fetch(`${baseUrl}/api/market-scoping/${studyA.id}/risks/${sysRisk.id}`, { method: "DELETE" })).status,
        409
      );
      // Acknowledging system risk ignores attempted title/severity tamper
      const ackRes = await jsonPatch(`/api/market-scoping/${studyA.id}/risks/${sysRisk.id}`, {
        title: "Tampered Title",
        severity: "low",
        acknowledgedByUser: true,
        mitigationNotes: "Expanded canvass nationally.",
      });
      assert.equal(ackRes.status, 200);
      const ackRisk = await ackRes.json();
      assert.equal(ackRisk.title, "Single market source");
      assert.equal(ackRisk.severity, "high");
      assert.equal(ackRisk.acknowledgedByUser, true);

      // Invalid matrix status -> 400
      assert.equal(
        (
          await jsonPut(`/api/market-scoping/${studyA.id}/assessment`, {
            costEstimateStatus: "maybe",
          })
        ).status,
        400
      );

      // Matrix with "no" missing remarks -> blocks submission (400)
      await jsonPut(`/api/market-scoping/${studyA.id}/assessment`, {
        observedFactsSummary: "Checked local availability.",
        costEstimateStatus: "no",
        designSpecStatus: "yes",
        technicalCriteriaStatus: "yes",
        deliveryLeadTimeStatus: "yes",
        storageWarehousingStatus: "yes",
        identifiedRisksStatus: "yes",
        conclusionExplanation: "Need ABC adjustment.",
      });
      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/submit`, {})).status, 400);

      // Provide remarks for "no" and submit -> 200
      await jsonPut(`/api/market-scoping/${studyA.id}/assessment`, {
        costEstimateRemarks: "Market price is 10% below ABC.",
      });
      // Cannot verify/complete/archive/revise before appropriate stages -> 409
      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/revise`, { reason: "Early" })).status, 409);

      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/submit`, {})).status, 200);
      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/complete`, {})).status, 403);
      session = makeSession(store.users.get(11)); // ENGR Head has marketScoping.complete -> 409 because not verified yet
      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/complete`, {})).status, 409);

      // Conductor SoD check: BAC Vice Chair (user 22) is conductedById on Study A -> 403!
      session = makeSession(store.users.get(22));
      const conductorVerify = await jsonPost(`/api/market-scoping/${studyA.id}/verify`, {});
      assert.equal(conductorVerify.status, 403);
      assert.match((await conductorVerify.json()).message, /conducted/i);

      // BAC Chair (user 20) can verify Study A, and cannot archive before complete (409 for Secretariat)
      session = makeSession(store.users.get(20));
      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/verify`, {})).status, 200);

      session = makeSession(store.users.get(21)); // Secretariat
      assert.equal((await jsonPost(`/api/market-scoping/${studyA.id}/archive`, {})).status, 409);

      // Reviews endpoint returns full trail
      const reviewsRes = await fetch(`${baseUrl}/api/market-scoping/${studyA.id}/reviews`);
      assert.equal(reviewsRes.status, 200);
      const reviewsData = await reviewsRes.json();
      assert.deepEqual(
        reviewsData.reviews.map((r) => r.action),
        ["verified", "submitted"]
      );

      // Verify full AuditLog hash chain integrity
      const chainResult = verifyAuditEntries(store.tables.AuditLog);
      assert.equal(chainResult.intact, true, JSON.stringify(chainResult.problems));
    });
  });

  it("covers all CRUD DELETE/GET endpoints, boolean/type edge cases, evidence metadata freeze, and Idempotency-Key via routes/index.js", async (t) => {
    const store = createInMemoryStore(t);
    let session = makeSession(store.users.get(10)); // ENGR requester

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.session = session;
      next();
    });
    wrapRouterStack(rootRouter);
    app.use("/", rootRouter);
    app.use(errorHandler);

    await withServer(app, async (baseUrl) => {
      const headers = {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
      };
      const post = (path, body, extraHeaders = {}) =>
        fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { ...headers, ...extraHeaders },
          body: JSON.stringify(body),
        });
      const patch = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PATCH",
          headers,
          body: JSON.stringify(body),
        });
      const put = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PUT",
          headers,
          body: JSON.stringify(body),
        });

      // 1. Type safety & boolean coercion fixes (never 500 on malformed inputs)
      assert.equal(
        (
          await post("/api/market-scoping", {
            title: "Bad Conductor",
            fiscalYear: 2026,
            conductedById: 999999,
          })
        ).status,
        400
      );
      assert.equal(
        (
          await post("/api/market-scoping", {
            title: { bad: true },
            fiscalYear: 2026,
          })
        ).status,
        400
      );

      // Idempotency-Key E2E through routes/index.js (protectRouterMutations)
      const createKey = "ms_create_idemp_key_0001";
      const create1 = await post(
        "/api/market-scoping",
        {
          title: "Network Switches",
          fiscalYear: 2026,
          proposedAbc: 150000,
          items: [
            { itemName: "24-Port Managed Switch", unit: "unit", quantity: 5, estimatedUnitCost: 30000 },
          ],
        },
        { "Idempotency-Key": createKey }
      );
      assert.equal(create1.status, 201);
      const study = await create1.json();
      const itemId = study.items[0].id;

      // Exact retry replays original 201 without creating duplicate study
      const createReplay = await post(
        "/api/market-scoping",
        {
          title: "Network Switches",
          fiscalYear: 2026,
          proposedAbc: 150000,
          items: [
            { itemName: "24-Port Managed Switch", unit: "unit", quantity: 5, estimatedUnitCost: 30000 },
          ],
        },
        { "Idempotency-Key": createKey }
      );
      assert.equal(createReplay.status, 201);
      assert.equal(createReplay.headers.get("Idempotency-Replayed"), "true");
      assert.equal((await createReplay.json()).id, study.id);
      assert.equal(store.tables.MarketScoping.length, 1);

      // Reusing same Idempotency-Key with altered payload -> 409 ACTION_REFERENCE_CONFLICT
      const createConflict = await post(
        "/api/market-scoping",
        { title: "Altered Title", fiscalYear: 2026 },
        { "Idempotency-Key": createKey }
      );
      assert.equal(createConflict.status, 409);
      assert.equal((await createConflict.json()).code, "ACTION_REFERENCE_CONFLICT");

      // 2. Method sync id:0 / duplicate rejection, and DELETE /methods/:methodId clears child links
      assert.equal(
        (
          await put(`/api/market-scoping/${study.id}/methods`, {
            methods: [{ id: 0, methodType: "rfi" }],
          })
        ).status,
        400
      );
      const m1 = await (
        await post(`/api/market-scoping/${study.id}/methods`, {
          methodType: "canvassing",
          isConducted: "false", // string "false" must stay false!
          summary: "Pending canvass",
        })
      ).json();
      assert.equal(m1.isConducted, false);

      assert.equal(
        (
          await put(`/api/market-scoping/${study.id}/methods`, {
            methods: [
              { id: m1.id, methodType: "canvassing", isConducted: true },
              { id: m1.id, methodType: "canvassing", isConducted: false },
            ],
          })
        ).status,
        400
      );
      const m2 = await (
        await post(`/api/market-scoping/${study.id}/methods`, {
          methodType: "rfi",
          isConducted: true,
          summary: "Technical RFI",
        })
      ).json();

      // 3. Supplier GET, eligibility case-variant block, and DELETE /suppliers/:supplierId
      assert.equal(
        (
          await post(`/api/market-scoping/${study.id}/suppliers`, {
            supplierName: "Sneaky Supplier",
            procurementEligibilityGranted: true,
          })
        ).status,
        400
      );
      const sup1 = (
        await (
          await post(`/api/market-scoping/${study.id}/suppliers`, {
            supplierName: "Metro Switch Co.",
            researchStage: "responded",
          })
        ).json()
      ).supplier;
      const supList = await (await fetch(`${baseUrl}/api/market-scoping/${study.id}/suppliers`)).json();
      assert.equal(supList.suppliers.length, 1);
      assert.equal(supList.funnel.suppliersRespondedCount, 1);

      // 4. Observations: string boolean safety, vatAmount:0 + applyStandardVat:true, QUANTITY_BASIS_MISMATCH, DECIMAL(8,2) overflow guard, GET & DELETE
      // vatIncluded: false + vatAmount: 0 + applyStandardVat: true -> computes 12% VAT
      const vatCalc = await (
        await post("/api/market-scoping/calculate-preview", {
          unitPrice: 1000,
          quantity: 5,
          vatIncluded: "false",
          vatAmount: 0,
          applyStandardVat: true,
        })
      ).json();
      assert.equal(vatCalc.vatAdjustmentApplied, 600);
      assert.equal(vatCalc.totalNormalizedPrice, 5600);

      // Conflicting vatAmount > 0 AND applyStandardVat: true -> 400
      assert.equal(
        (
          await post("/api/market-scoping/calculate-preview", {
            unitPrice: 1000,
            quantity: 5,
            vatIncluded: false,
            vatAmount: 100,
            applyStandardVat: true,
          })
        ).status,
        400
      );

      // Create 2 comparable observations with differing quantities (1 vs 5) + huge outlier ratio
      const obs1 = (
        await (
          await post(`/api/market-scoping/${study.id}/observations`, {
            marketScopingItemId: itemId,
            marketScopingMethodId: m1.id,
            marketScopingSupplierId: sup1.id,
            unit: "unit",
            quantity: 5,
            unitPrice: 28000,
            vatIncluded: "false",
            applyStandardVat: true,
          })
        ).json()
      ).observation;
      assert.equal(obs1.vatIncluded, false);
      assert.equal(obs1.vatAmount, 16800);

      const obs2 = (
        await (
          await post(`/api/market-scoping/${study.id}/observations`, {
            marketScopingItemId: itemId,
            unit: "unit",
            quantity: 1,
            unitPrice: 32000,
            vatIncluded: true,
          })
        ).json()
      ).observation;

      // Update item in-place with item.id -> observation keeps its marketScopingItemId!
      const itemUpdateRes = await patch(`/api/market-scoping/${study.id}`, {
        items: [{ id: itemId, itemName: "24-Port Managed Switch PoE+", technicalSpecifications:"24 gigabit ports, 370W power budget", unit: "unit", quantity: 5, estimatedUnitCost: 30000 }],
      });
      assert.equal(itemUpdateRes.status, 200);
      assert.equal((await itemUpdateRes.json()).observations[0].marketScopingItemId, itemId);

      // GET /observations & GET /price-analysis
      const obsList = await (await fetch(`${baseUrl}/api/market-scoping/${study.id}/observations`)).json();
      assert.equal(obsList.observations.length, 2);
      const analysisBody = await (
        await fetch(`${baseUrl}/api/market-scoping/${study.id}/price-analysis`)
      ).json();
      assert.ok(analysisBody.warnings.some((w) => w.code === "QUANTITY_BASIS_MISMATCH"));

      // Exclude with long >300 char reason (audit summary clamped <= 255), then restore via string "false"
      await post(`/api/market-scoping/${study.id}/observations/${obs2.id}/exclude`, {
        excludedFromAnalysis: true,
        exclusionReason: "Long reason: ".padEnd(320, "x"),
      });
      const restoreStr = await post(`/api/market-scoping/${study.id}/observations/${obs2.id}/exclude`, {
        excludedFromAnalysis: "false",
      });
      assert.equal(restoreStr.status, 200);
      assert.equal((await restoreStr.json()).observation.excludedFromAnalysis, false);

      // Delete method m1 and supplier sup1 -> linked observation FKs cleared cleanly & funnel drops to 0
      assert.equal(
        (await fetch(`${baseUrl}/api/market-scoping/${study.id}/methods/${m1.id}`, { method: "DELETE" })).status,
        200
      );
      const delSupRes = await fetch(`${baseUrl}/api/market-scoping/${study.id}/suppliers/${sup1.id}`, {
        method: "DELETE",
      });
      assert.equal(delSupRes.status, 200);
      assert.equal((await delSupRes.json()).funnel.suppliersIdentifiedCount, 0);

      // Delete obs2 -> recomputes summary cleanly
      const delObsRes = await fetch(`${baseUrl}/api/market-scoping/${study.id}/observations/${obs2.id}`, {
        method: "DELETE",
      });
      assert.equal(delObsRes.status, 200);
      assert.equal((await delObsRes.json()).analysis.comparableObservationCount, 1);

      // Extreme price ratio (>1,000,000%) clamps studySummaryFields percentages safely for DECIMAL(8,2)
      const tinyObs = (
        await (
          await post(`/api/market-scoping/${study.id}/observations`, {
            unitPrice: 0.01,
            quantity: 1,
            vatIncluded: true,
          })
        ).json()
      ).observation;
      const delTiny = await fetch(`${baseUrl}/api/market-scoping/${study.id}/observations/${tinyObs.id}`, {
        method: "DELETE",
      });
      assert.equal(delTiny.status, 200);

      // 5. Evidence upload + POST /evidence link + draft edit + freeze after submission/return
      const pdfForm = new FormData();
      pdfForm.append("file", new Blob(["%PDF-1.7\nSwitch Quote"], { type: "application/pdf" }), "switch.pdf");
      pdfForm.append("entityRef", "marketScoping");
      pdfForm.append("entityId", String(study.id));
      const upDoc = await (
        await fetch(`${baseUrl}/api/documents`, {
          method: "POST",
          headers: { Origin: "http://localhost:5173" },
          body: pdfForm,
        })
      ).json();
      const evAfterUpload = await (await fetch(`${baseUrl}/api/market-scoping/${study.id}/evidence`)).json();
      const evId = evAfterUpload.evidenceLinks[0].id;

      // POST /evidence success path on unsubmitted draft updates link metadata cleanly
      const postEvOk = await post(`/api/market-scoping/${study.id}/evidence`, {
        documentId: upDoc.id,
        evidenceCategory: "quotation",
        sourceName: "Switch Supplier",
        obtainedDate: "2026-06-01",
      });
      assert.equal(postEvOk.status, 200);
      assert.equal((await postEvOk.json()).evidenceCategory, "quotation");

      // 6. Assessment & Risks GET / PATCH / DELETE
      await put(`/api/market-scoping/${study.id}/assessment`, {
        observedFactsSummary: "Available from multiple vendors.",
        costEstimateStatus: "yes",
        designSpecStatus: "yes",
        technicalCriteriaStatus: "yes",
        deliveryLeadTimeStatus: "yes",
        storageWarehousingStatus: "yes",
        identifiedRisksStatus: "yes",
        conclusionExplanation: "Specs and budget feasible.",
      });
      const getAssess = await fetch(`${baseUrl}/api/market-scoping/${study.id}/assessment`);
      assert.equal(getAssess.status, 200);
      assert.equal((await getAssess.json()).matrixDefinitions.length, 6);

      const manualRisk = await (
        await post(`/api/market-scoping/${study.id}/risks`, {
          title: "Initial manual risk",
          severity: "low",
        })
      ).json();
      const riskPatch = await patch(`/api/market-scoping/${study.id}/risks/${manualRisk.id}`, {
        severity: "medium",
        acknowledgedByUser: "false",
      });
      assert.equal(riskPatch.status, 200);
      assert.equal((await riskPatch.json()).acknowledgedByUser, false);
      assert.equal((await fetch(`${baseUrl}/api/market-scoping/${study.id}/risks`)).status, 200);
      assert.equal(
        (await fetch(`${baseUrl}/api/market-scoping/${study.id}/risks/${manualRisk.id}`, { method: "DELETE" })).status,
        200
      );

      // 7. Submit (with Idempotency-Key replay!) -> document upload blocked (403) -> return -> PATCH status jump blocked (409) -> evidence metadata frozen (409)
      const submitKey = "ms_submit_idemp_key_0001";
      const sub1 = await post(
        `/api/market-scoping/${study.id}/submit`,
        { remarks: "First submit" },
        { "Idempotency-Key": submitKey }
      );
      assert.equal(sub1.status, 200);
      const subReplay = await post(
        `/api/market-scoping/${study.id}/submit`,
        { remarks: "First submit" },
        { "Idempotency-Key": submitKey }
      );
      assert.equal(subReplay.status, 200);
      assert.equal(subReplay.headers.get("Idempotency-Replayed"), "true");

      // Cannot upload document when submittedForVerification -> 403
      const blockedForm = new FormData();
      blockedForm.append("file", new Blob(["%PDF-1.7\nLate"], { type: "application/pdf" }), "late.pdf");
      blockedForm.append("entityRef", "marketScoping");
      blockedForm.append("entityId", String(study.id));
      assert.equal(
        (
          await fetch(`${baseUrl}/api/documents`, {
            method: "POST",
            headers: { Origin: "http://localhost:5173" },
            body: blockedForm,
          })
        ).status,
        403
      );

      session = makeSession(store.users.get(20)); // BAC Chair
      // Non-string remarks -> 400 (never 500)
      assert.equal(
        (await post(`/api/market-scoping/${study.id}/verify`, { remarks: 123 })).status,
        400
      );
      assert.equal(
        (await post(`/api/market-scoping/${study.id}/return`, { remarks: "Check warranty." })).status,
        200
      );

      // Returned study cannot silently revert status back to draft via PATCH -> 409
      session = makeSession(store.users.get(10));
      assert.equal((await patch(`/api/market-scoping/${study.id}`, { status: "draft" })).status, 409);

      // Previously submitted evidence metadata cannot be overwritten after return -> 409
      assert.equal((await patch(`/api/market-scoping/${study.id}/evidence/${evId}`, { sourceName: "Tamper" })).status, 409);
      assert.equal(
        (
          await post(`/api/market-scoping/${study.id}/evidence`, {
            documentId: upDoc.id,
            sourceName: "Tamper",
          })
        ).status,
        409
      );

      // Resubmit -> Verify with validUntil -> Revise v1 -> v2 -> check v2 validUntil is null & GET /api/documents lists preserved doc!
      assert.equal((await post(`/api/market-scoping/${study.id}/submit`, {})).status, 200);
      session = makeSession(store.users.get(20));
      assert.equal(
        (
          await post(`/api/market-scoping/${study.id}/verify`, {
            validUntil: "2027-12-31",
            remarks: "Verified v1",
          })
        ).status,
        200
      );

      session = makeSession(store.users.get(10));
      const v2 = await (
        await post(`/api/market-scoping/${study.id}/revise`, {
          reason: "Long revision reason: ".padEnd(320, "r"),
        })
      ).json();
      assert.equal(v2.version, 2);
      assert.equal(v2.validUntil, null);

      // GET /api/documents?entityRef=marketScoping&entityId=<v2.id> includes preserved v1 document!
      const docsV2Res = await fetch(
        `${baseUrl}/api/documents?entityRef=marketScoping&entityId=${v2.id}`
      );
      assert.equal(docsV2Res.status, 200);
      const docsV2 = await docsV2Res.json();
      assert.equal(docsV2.length, 1);
      assert.equal(docsV2[0].id, upDoc.id);

      // Verify all AuditLog entries fit VARCHAR(255) and keep intact SHA-256 hash chain
      for (const entry of store.tables.AuditLog) {
        assert.ok((entry.summary ?? "").length <= 255, `AuditLog summary too long: ${entry.summary}`);
      }
      const chainResult = verifyAuditEntries(store.tables.AuditLog);
      assert.equal(chainResult.intact, true, JSON.stringify(chainResult.problems));
    });
  });

  it("accepts POST /api/documents multipart upload with all 10 Market Scoping metadata fields while preserving strict Multer bounds", async (t) => {
    const store = createInMemoryStore(t);
    const session = makeSession(store.users.get(10)); // ENGR requester
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      const jsonPost = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

      const study = await (
        await jsonPost("/api/market-scoping", {
          title: "Multipart Metadata Study",
          fiscalYear: 2026,
          category: "goods",
        })
      ).json();

      const method = await (
        await jsonPost(`/api/market-scoping/${study.id}/methods`, {
          methodType: "canvassing",
          isConducted: true,
          summary: "Requested written price quotes from local suppliers.",
        })
      ).json();

      const supplier = (
        await (
          await jsonPost(`/api/market-scoping/${study.id}/suppliers`, {
            supplierName: "Accredited Builders Inc.",
            linkedVendorId: 501,
            geographicScope: "local",
            researchStage: "responded",
          })
        ).json()
      ).supplier;

      // Upload a valid PDF with ALL 10 Market Scoping metadata fields at once
      const fullForm = new FormData();
      fullForm.append(
        "file",
        new Blob(["%PDF-1.7\nFull Metadata Quote"], { type: "application/pdf" }),
        "full-quote.pdf"
      );
      fullForm.append("entityRef", "marketScoping");
      fullForm.append("entityId", String(study.id));
      fullForm.append("docType", "quotation");
      fullForm.append("label", "Official Signed Supplier Quotation");
      fullForm.append("evidenceCategory", "rfiResponse");
      fullForm.append("sourceName", "Accredited Builders Inc.");
      fullForm.append("obtainedDate", "2026-05-18");
      fullForm.append("relatedSupplierId", String(supplier.id));
      fullForm.append("relatedMethodId", String(method.id));
      fullForm.append(
        "description",
        "Signed canvass response with unit pricing, VAT breakdown, and 15-day delivery guarantee."
      );

      const uploadRes = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        body: fullForm,
      });
      assert.equal(uploadRes.status, 201);
      const uploadedDoc = await uploadRes.json();
      assert.equal(uploadedDoc.entityRef, "marketScoping");
      assert.equal(uploadedDoc.entityId, study.id);
      assert.equal(uploadedDoc.docType, "quotation");
      assert.equal(uploadedDoc.label, "Official Signed Supplier Quotation");
      assert.equal(uploadedDoc.mimeType, "application/pdf");
      assert.ok(uploadedDoc.checksum);

      // Verify all MarketScopingEvidence metadata fields persisted accurately
      const evRes = await fetch(`${baseUrl}/api/market-scoping/${study.id}/evidence`);
      assert.equal(evRes.status, 200);
      const evBody = await evRes.json();
      assert.equal(evBody.evidenceLinks.length, 1);
      const ev = evBody.evidenceLinks[0];
      assert.equal(ev.documentId, uploadedDoc.id);
      assert.equal(ev.studyVersion, 1);
      assert.equal(ev.evidenceCategory, "rfiResponse");
      assert.equal(ev.sourceName, "Accredited Builders Inc.");
      assert.equal(ev.obtainedDate, "2026-05-18");
      assert.equal(ev.relatedSupplierId, supplier.id);
      assert.equal(ev.relatedMethodId, method.id);
      assert.equal(
        ev.description,
        "Signed canvass response with unit pricing, VAT breakdown, and 15-day delivery guarantee."
      );
      assert.equal(ev.preservedOnRevision, false);

      // Exceeding Multer fields limit (17 non-file fields > 16) is still rejected cleanly with 400
      const tooManyFields = new FormData();
      tooManyFields.append(
        "file",
        new Blob(["%PDF-1.7\nExtra fields"], { type: "application/pdf" }),
        "extra.pdf"
      );
      tooManyFields.append("entityRef", "marketScoping");
      tooManyFields.append("entityId", String(study.id));
      for (let i = 1; i <= 15; i += 1) {
        tooManyFields.append(`extraField${i}`, "val");
      }
      const tooManyRes = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        body: tooManyFields,
      });
      assert.equal(tooManyRes.status, 400);
      assert.match((await tooManyRes.json()).message, /too many fields/i);

      // Exceeding Multer fieldSize limit (> 2048 bytes) is still rejected cleanly with 400
      const oversizedField = new FormData();
      oversizedField.append(
        "file",
        new Blob(["%PDF-1.7\nLong field"], { type: "application/pdf" }),
        "long.pdf"
      );
      oversizedField.append("entityRef", "marketScoping");
      oversizedField.append("entityId", String(study.id));
      oversizedField.append("description", "x".repeat(2049));
      const oversizedRes = await fetch(`${baseUrl}/api/documents`, {
        method: "POST",
        body: oversizedField,
      });
      assert.equal(oversizedRes.status, 400);
      assert.match((await oversizedRes.json()).message, /field value too long/i);

      const chainResult = verifyAuditEntries(store.tables.AuditLog);
      assert.equal(chainResult.intact, true, JSON.stringify(chainResult.problems));
    });
  });

  it("handles blank multipart defaults, >10 MB & multi-file Multer guards, cross-study IDOR links, method sync ID reservation, and strict numeric type checks", async (t) => {
    const store = createInMemoryStore(t);
    let session = makeSession(store.users.get(10)); // ENGR requester
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      const jsonPost = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const jsonPatch = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const jsonPut = (path, body) =>
        fetch(`${baseUrl}${path}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

      const studyA = await (
        await jsonPost("/api/market-scoping", { title: "Study Alpha", fiscalYear: 2026 })
      ).json();

      session = makeSession(store.users.get(12)); // HLTH Head
      const studyB = await (
        await jsonPost("/api/market-scoping", { title: "Study Beta", fiscalYear: 2026 })
      ).json();
      const hlthSup = (
        await (
          await jsonPost(`/api/market-scoping/${studyB.id}/suppliers`, {
            supplierName: "Health Supplier",
          })
        ).json()
      ).supplier;
      const hlthMethod = await (
        await jsonPost(`/api/market-scoping/${studyB.id}/methods`, {
          methodType: "canvassing",
          isConducted: true,
        })
      ).json();

      session = makeSession(store.users.get(10));

      // 1. Blank form strings evidenceCategory="" & description="" fall back to docType/label cleanly
      const blankMetaForm = new FormData();
      blankMetaForm.append("file", new Blob(["%PDF-1.7\nBlank meta"], { type: "application/pdf" }), "blank.pdf");
      blankMetaForm.append("entityRef", "marketScoping");
      blankMetaForm.append("entityId", String(studyA.id));
      blankMetaForm.append("docType", "quotation");
      blankMetaForm.append("label", "Fallback Quote Label");
      blankMetaForm.append("evidenceCategory", "");
      blankMetaForm.append("description", "   ");
      const blankRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: blankMetaForm });
      assert.equal(blankRes.status, 201);
      const evAfterBlank = await (await fetch(`${baseUrl}/api/market-scoping/${studyA.id}/evidence`)).json();
      assert.equal(evAfterBlank.evidenceLinks[0].evidenceCategory, "quotation");
      assert.equal(evAfterBlank.evidenceLinks[0].description, "Fallback Quote Label");

      // Direct multipart upload with ALL 10 Market Scoping metadata fields succeeds (within updated Multer field/part cap)
      const engrSup = (
        await (
          await jsonPost(`/api/market-scoping/${studyA.id}/suppliers`, {
            supplierName: "Alpha Supplier Inc.",
          })
        ).json()
      ).supplier;
      const engrMethod = await (
        await jsonPost(`/api/market-scoping/${studyA.id}/methods`, {
          methodType: "rfi",
          isConducted: true,
        })
      ).json();
      const fullMetaForm = new FormData();
      fullMetaForm.append("file", new Blob(["%PDF-1.7\nFull meta"], { type: "application/pdf" }), "full-meta.pdf");
      fullMetaForm.append("entityRef", "marketScoping");
      fullMetaForm.append("entityId", String(studyA.id));
      fullMetaForm.append("docType", "rfiResponse");
      fullMetaForm.append("label", "Full RFI Package");
      fullMetaForm.append("evidenceCategory", "rfiResponse");
      fullMetaForm.append("sourceName", "Alpha Supplier Inc.");
      fullMetaForm.append("obtainedDate", "2026-06-01");
      fullMetaForm.append("relatedSupplierId", String(engrSup.id));
      fullMetaForm.append("relatedMethodId", String(engrMethod.id));
      fullMetaForm.append("description", "All 10 multipart metadata fields supplied at once");
      const fullMetaRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: fullMetaForm });
      assert.equal(fullMetaRes.status, 201);
      const evAfterFull = await (await fetch(`${baseUrl}/api/market-scoping/${studyA.id}/evidence`)).json();
      const linkedFull = evAfterFull.evidenceLinks.find((l) => l.sourceName === "Alpha Supplier Inc.");
      assert.ok(linkedFull);
      assert.equal(linkedFull.evidenceCategory, "rfiResponse");
      assert.equal(linkedFull.relatedSupplierId, engrSup.id);
      assert.equal(linkedFull.relatedMethodId, engrMethod.id);

      // Invalid non-empty evidenceCategory still returns 400
      const badCatForm = new FormData();
      badCatForm.append("file", new Blob(["%PDF-1.7\nBad cat"], { type: "application/pdf" }), "badcat.pdf");
      badCatForm.append("entityRef", "marketScoping");
      badCatForm.append("entityId", String(studyA.id));
      badCatForm.append("evidenceCategory", "notAValidCategory");
      assert.equal(
        (await fetch(`${baseUrl}/api/documents`, { method: "POST", body: badCatForm })).status,
        400
      );

      // Cross-study relatedSupplierId & relatedMethodId on POST /api/documents rejected with 400
      const crossSupForm = new FormData();
      crossSupForm.append("file", new Blob(["%PDF-1.7\nCross sup"], { type: "application/pdf" }), "cs.pdf");
      crossSupForm.append("entityRef", "marketScoping");
      crossSupForm.append("entityId", String(studyA.id));
      crossSupForm.append("relatedSupplierId", String(hlthSup.id));
      assert.equal(
        (await fetch(`${baseUrl}/api/documents`, { method: "POST", body: crossSupForm })).status,
        400
      );

      const crossMethodForm = new FormData();
      crossMethodForm.append("file", new Blob(["%PDF-1.7\nCross method"], { type: "application/pdf" }), "cm.pdf");
      crossMethodForm.append("entityRef", "marketScoping");
      crossMethodForm.append("entityId", String(studyA.id));
      crossMethodForm.append("relatedMethodId", String(hlthMethod.id));
      assert.equal(
        (await fetch(`${baseUrl}/api/documents`, { method: "POST", body: crossMethodForm })).status,
        400
      );

      // Non-numeric entityId logs clean PERMISSION_DENIED AuditLog (entityId: null) and returns 403
      const badEntityForm = new FormData();
      badEntityForm.append("file", new Blob(["%PDF-1.7\nBad entity"], { type: "application/pdf" }), "badid.pdf");
      badEntityForm.append("entityRef", "marketScoping");
      badEntityForm.append("entityId", "abc-not-an-id");
      const badEntityRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: badEntityForm });
      assert.equal(badEntityRes.status, 403);
      const lastAudit = store.tables.AuditLog.at(-1);
      assert.equal(lastAudit.entityId, null);

      // > 10 MB file rejected with 400 (LIMIT_FILE_SIZE)
      const hugeBuf = Buffer.alloc(10 * 1024 * 1024 + 1, 0x41);
      Buffer.from("%PDF-1.7\n").copy(hugeBuf);
      const hugeForm = new FormData();
      hugeForm.append("file", new Blob([hugeBuf], { type: "application/pdf" }), "huge.pdf");
      hugeForm.append("entityRef", "marketScoping");
      hugeForm.append("entityId", String(studyA.id));
      const hugeRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: hugeForm });
      assert.equal(hugeRes.status, 400);
      assert.match((await hugeRes.json()).message, /10 MB limit/i);

      // 2-file upload against upload.single("file") rejected with 400
      const twoFilesForm = new FormData();
      twoFilesForm.append("file", new Blob(["%PDF-1.7\n1"], { type: "application/pdf" }), "one.pdf");
      twoFilesForm.append("file", new Blob(["%PDF-1.7\n2"], { type: "application/pdf" }), "two.pdf");
      twoFilesForm.append("entityRef", "marketScoping");
      twoFilesForm.append("entityId", String(studyA.id));
      const twoFilesRes = await fetch(`${baseUrl}/api/documents`, { method: "POST", body: twoFilesForm });
      assert.equal(twoFilesRes.status, 400);

      // 2. syncMarketScopingMethods reserves explicit IDs so un-ID'd entry before explicit ID never clobbers or drops
      const c1 = await (
        await jsonPost(`/api/market-scoping/${studyA.id}/methods`, {
          methodType: "canvassing",
          isConducted: true,
          summary: "Email canvass",
        })
      ).json();
      const c2 = await (
        await jsonPost(`/api/market-scoping/${studyA.id}/methods`, {
          methodType: "canvassing",
          isConducted: true,
          summary: "Counter canvass",
        })
      ).json();
      const syncSameType = await jsonPut(`/api/market-scoping/${studyA.id}/methods`, {
        methods: [
          { methodType: "canvassing", isConducted: true, summary: "Updated counter canvass" },
          { id: c1.id, methodType: "canvassing", isConducted: true, summary: "Kept email canvass" },
        ],
      });
      assert.equal(syncSameType.status, 200);
      const syncedRows = (await syncSameType.json()).methods;
      assert.equal(syncedRows.length, 2);
      assert.equal(syncedRows[0].id, c2.id);
      assert.equal(syncedRows[0].summary, "Updated counter canvass");
      assert.equal(syncedRows[1].id, c1.id);
      assert.equal(syncedRows[1].summary, "Kept email canvass");

      // Clearing priorContractYear clears stale historicalAgeWarning
      const hist = normalizeMethodPayload({
        methodType: "historicalPrice",
        metadata: { priorContractYear: null, historicalAgeYears: 5, historicalAgeWarning: true },
      });
      assert.equal(hist.metadata.historicalAgeWarning, undefined);

      // 3. Strict type checks reject booleans, arrays, and hex strings on numeric inputs
      assert.equal((await jsonPost("/api/market-scoping/calculate-preview", { unitPrice: 100, quantity: true })).status, 400);
      assert.equal((await jsonPost("/api/market-scoping/calculate-preview", { unitPrice: 100, quantity: "0x10" })).status, 400);
      assert.equal((await jsonPost("/api/market-scoping/calculate-preview", { unitPrice: 100, quantity: [5] })).status, 400);
      assert.equal((await jsonPost("/api/market-scoping", { title: "Bad FY", fiscalYear: [2026] })).status, 400);
      assert.equal(
        (
          await jsonPost("/api/market-scoping", {
            title: "Bad Lead Days",
            fiscalYear: 2026,
            items: [{ itemName: "Chair", expectedLeadTimeDays: false }],
          })
        ).status,
        400
      );
      assert.equal(
        (
          await jsonPost(`/api/market-scoping/${studyA.id}/suppliers`, {
            supplierName: "Bad Linked Vendor",
            linkedVendorId: true,
          })
        ).status,
        400
      );

      // 4. PATCH observation restoring isComparable: true clears stale nonComparableReason
      const ncObs = (
        await (
          await jsonPost(`/api/market-scoping/${studyA.id}/observations`, {
            unitPrice: 500,
            quantity: 2,
            isComparable: false,
            nonComparableReason: "Lower RAM",
          })
        ).json()
      ).observation;
      const compRes = await jsonPatch(`/api/market-scoping/${studyA.id}/observations/${ncObs.id}`, {
        isComparable: true,
      });
      assert.equal(compRes.status, 200);
      assert.equal((await compRes.json()).observation.nonComparableReason, null);

      const chainResult = verifyAuditEntries(store.tables.AuditLog);
      assert.equal(chainResult.intact, true, JSON.stringify(chainResult.problems));
    });
  });
});
