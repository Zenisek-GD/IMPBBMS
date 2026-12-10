import { describe, it } from "node:test";
import assert from "node:assert/strict";
import express from "express";

import marketScopingRoutes from "../routes/marketScopingRoutes.js";
import { errorHandler, wrapRouterStack } from "../middleware/asyncHandler.js";
import { credentialStamp } from "../middleware/permissionMiddleware.js";
import { User } from "../models/userModel.js";
import { Department } from "../models/departmentModel.js";
import { MarketScoping, MarketScopingItem } from "../models/marketScopingModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import { sequelize } from "../models/db.js";
import { AUDIT_ACTIONS } from "../services/auditLog.js";
import { serializeMarketScoping } from "../controllers/marketScopingController.js";

function makeSession(user) {
  const now = Date.now();
  return {
    userId: user.id,
    authAt: now,
    loginSessionExpiresAt: now + 30 * 60_000,
    credentialHash: credentialStamp(user),
  };
}

function makeTestApp(getActiveSession) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.session = getActiveSession();
    next();
  });
  wrapRouterStack(marketScopingRoutes);
  app.use("/api/market-scoping", marketScopingRoutes);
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

describe("MS-03: Market Scoping Study Management API, RBAC & Department Isolation", () => {
  it("defines all Market Scoping AUDIT_ACTIONS", () => {
    for (const key of [
      "MARKET_SCOPING_CREATED",
      "MARKET_SCOPING_UPDATED",
      "MARKET_SCOPING_SUBMITTED",
      "MARKET_SCOPING_RETURNED",
      "MARKET_SCOPING_VERIFIED",
      "MARKET_SCOPING_COMPLETED",
      "MARKET_SCOPING_ARCHIVED",
      "MARKET_SCOPING_REVISION_CREATED",
      "MARKET_SCOPING_OBSERVATION_EXCLUDED",
    ]) {
      assert.ok(AUDIT_ACTIONS[key], `Missing AUDIT_ACTIONS.${key}`);
    }
  });

  it("enforces 401 when unauthenticated and 403 when role lacks marketScoping permissions", async (t) => {
    const vendorUser = {
      id: 99,
      name: "Demo Vendor",
      status: "active",
      departmentId: null,
      Role: { key: "vendor", name: "Vendor", Permissions: [{ key: "bidding.submitBid" }] },
    };
    t.mock.method(User, "findByPk", async (id) => (id === 99 ? vendorUser : null));

    let session = {};
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      const unauth = await fetch(`${baseUrl}/api/market-scoping`);
      assert.equal(unauth.status, 401);

      session = makeSession(vendorUser);
      const forbiddenList = await fetch(`${baseUrl}/api/market-scoping`);
      assert.equal(forbiddenList.status, 403);

      const forbiddenCreate = await fetch(`${baseUrl}/api/market-scoping`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Test", fiscalYear: 2026 }),
      });
      assert.equal(forbiddenCreate.status, 403);
    });
  });

  it("enforces department isolation on GET list, GET detail, and summary", async (t) => {
    const engrRequester = {
      id: 10,
      name: "Engineering Requester",
      status: "active",
      departmentId: 10,
      Role: {
        key: "departmentRequester",
        name: "Department Requester",
        Permissions: [
          { key: "marketScoping.view" },
          { key: "marketScoping.create" },
          { key: "marketScoping.edit" },
          { key: "marketScoping.submit" },
        ],
      },
    };
    const bacChair = {
      id: 20,
      name: "BAC Chair",
      status: "active",
      departmentId: 4,
      Role: {
        key: "bacChairperson",
        name: "BAC Chairperson",
        Permissions: [
          { key: "marketScoping.view" },
          { key: "marketScoping.verify" },
          { key: "marketScoping.return" },
        ],
      },
    };

    t.mock.method(User, "findByPk", async (id) =>
      id === 10 ? engrRequester : id === 20 ? bacChair : null
    );

    let capturedListWhere = null;
    t.mock.method(MarketScoping, "findAll", async (opts) => {
      capturedListWhere = opts?.where ?? null;
      return [{ status: "draft" }, { status: "inProgress" }];
    });

    t.mock.method(MarketScoping, "findByPk", async (id) => {
      if (Number(id) === 501) {
        return {
          id: 501,
          referenceNo: "MS-2026-0001",
          version: 1,
          isLatestRevision: true,
          fiscalYear: 2026,
          title: "Health Clinic Supplies",
          category: "goods",
          status: "draft",
          departmentId: 20, // HEALTH, not ENGR (10)
          items: [],
          reviews: [],
        };
      }
      return null;
    });

    let session = makeSession(engrRequester);
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      // List forces departmentId = 10 even if query requests departmentId=20
      const listRes = await fetch(`${baseUrl}/api/market-scoping?departmentId=20`);
      assert.equal(listRes.status, 200);
      assert.equal(capturedListWhere.departmentId, 10);

      // Summary scoped to dept 10
      const sumRes = await fetch(`${baseUrl}/api/market-scoping/summary`);
      assert.equal(sumRes.status, 200);
      const counts = await sumRes.json();
      assert.equal(counts.total, 2);
      assert.equal(counts.draft, 1);
      assert.equal(counts.inProgress, 1);

      // Detail on another department's study is 403
      const detailDenied = await fetch(`${baseUrl}/api/market-scoping/501`);
      assert.equal(detailDenied.status, 403);

      // BAC Chair can view across departments
      session = makeSession(bacChair);
      const detailAllowed = await fetch(`${baseUrl}/api/market-scoping/501`);
      assert.equal(detailAllowed.status, 200);
      const body = await detailAllowed.json();
      assert.equal(body.referenceNo, "MS-2026-0001");
    });
  });

  it("validates createMarketScoping inputs and rejects non-editable or direct status jumps on PATCH", async (t) => {
    const engrRequester = {
      id: 10,
      name: "Engineering Requester",
      status: "active",
      departmentId: 10,
      Role: {
        key: "departmentRequester",
        name: "Department Requester",
        Permissions: [
          { key: "marketScoping.view" },
          { key: "marketScoping.create" },
          { key: "marketScoping.edit" },
        ],
      },
    };
    t.mock.method(User, "findByPk", async (id) => (id === 10 ? engrRequester : null));

    const fakeTx = { LOCK: { UPDATE: "UPDATE" } };
    t.mock.method(sequelize, "transaction", async (fn) => fn(fakeTx));
    t.mock.method(Department, "findByPk", async () => ({ id: 10, status: "active" }));
    t.mock.method(AuditLog, "findOne", async () => null);
    t.mock.method(AuditLog, "create", async (entry) => ({ id: 1, ...entry }));

    let createdStudyPayload = null;
    let createdItemsPayload = null;
    let updatedPayload = null;

    t.mock.method(MarketScoping, "findAll", async () => []);
    t.mock.method(MarketScoping, "create", async (data) => {
      createdStudyPayload = data;
      return {
        id: 77,
        ...data,
        get(k) {
          return this[k];
        },
        constructor: { getAttributes: () => ({ id: {}, referenceNo: {}, title: {}, status: {} }) },
      };
    });
    t.mock.method(MarketScopingItem, "bulkCreate", async (rows) => {
      createdItemsPayload = rows;
      return rows;
    });
    t.mock.method(MarketScopingItem, "destroy", async () => 0);

    let mockStudyStatus = "verified";
    t.mock.method(MarketScoping, "findByPk", async (id) => {
      if (Number(id) === 77) {
        return {
          id: 77,
          ...(createdStudyPayload ?? {}),
          status: createdStudyPayload?.status ?? "draft",
          isLatestRevision: true,
          departmentId: 10,
          items: createdItemsPayload ?? [],
          reviews: [],
        };
      }
      if (Number(id) === 88) {
        return {
          id: 88,
          referenceNo: "MS-2026-0002",
          title: "Road Gravel",
          status: mockStudyStatus,
          isLatestRevision: true,
          departmentId: 10,
          get(k) {
            return this[k];
          },
          constructor: { getAttributes: () => ({ id: {}, referenceNo: {}, title: {}, status: {} }) },
          async update(vals) {
            updatedPayload = vals;
            Object.assign(this, vals);
            return this;
          },
          items: [],
          reviews: [],
        };
      }
      return null;
    });

    const session = makeSession(engrRequester);
    const app = makeTestApp(() => session);

    await withServer(app, async (baseUrl) => {
      // Missing title -> 400
      const badTitle = await fetch(`${baseUrl}/api/market-scoping`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fiscalYear: 2026 }),
      });
      assert.equal(badTitle.status, 400);

      // Direct status jump on create -> 400
      const badStatus = await fetch(`${baseUrl}/api/market-scoping`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "IT Laptops", fiscalYear: 2026, status: "verified" }),
      });
      assert.equal(badStatus.status, 400);

      // Valid draft with items -> 201
      const okCreate = await fetch(`${baseUrl}/api/market-scoping`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Office Laptops",
          fiscalYear: 2026,
          category: "goods",
          proposedAbc: 200000,
          items: [{ itemName: "Laptop", quantity: 20, estimatedUnitCost: 10000 }],
        }),
      });
      assert.equal(okCreate.status, 201);
      assert.equal(createdStudyPayload.referenceNo, "MS-2026-0001");
      assert.equal(createdStudyPayload.createdById, 10);
      assert.equal(createdStudyPayload.conductedById, 10);
      assert.equal(createdItemsPayload.length, 1);
      assert.equal(createdItemsPayload[0].estimatedTotalCost, 200000);

      // PATCH on verified study -> 409
      const patchVerified = await fetch(`${baseUrl}/api/market-scoping/88`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Silent Edit" }),
      });
      assert.equal(patchVerified.status, 409);

      // PATCH trying to jump draft -> verified -> 409
      mockStudyStatus = "draft";
      const patchJump = await fetch(`${baseUrl}/api/market-scoping/88`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "verified" }),
      });
      assert.equal(patchJump.status, 409);

      // Valid PATCH moving draft -> inProgress -> 200
      const patchOk = await fetch(`${baseUrl}/api/market-scoping/88`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "inProgress", notes: "Initial inquiry started" }),
      });
      assert.equal(patchOk.status, 200);
      assert.equal(updatedPayload.status, "inProgress");
      assert.equal(updatedPayload.updatedById, 10);
    });
  });

  it("serializeMarketScoping exposes editable flag accurately", () => {
    assert.equal(
      serializeMarketScoping({ status: "draft", isLatestRevision: true }).editable,
      true
    );
    assert.equal(
      serializeMarketScoping({ status: "returnedForRevision", isLatestRevision: true }).editable,
      true
    );
    assert.equal(
      serializeMarketScoping({ status: "submittedForVerification", isLatestRevision: true }).editable,
      false
    );
    assert.equal(
      serializeMarketScoping({ status: "draft", isLatestRevision: false }).editable,
      false
    );
  });
});
