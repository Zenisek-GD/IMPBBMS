import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";

import {
  sequelize,
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingReview,
  MarketScopingEvidence,
  assertCanVerifyMarketScoping,
} from "../models/index.js";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../config/permissionMatrix.js";
import {
  normalizeObservationPrice,
  summarizeMarketScopingPrices,
} from "../services/marketScopingCalculator.js";
import {
  buildClonedStudySnapshot,
  cloneMarketScopingRevision,
} from "../services/marketScopingRevision.js";

describe("MS-02: Market Scoping Schema, Associations, RBAC, Calculator & Revision Preservation", () => {
  it("registers all 9 Market Scoping models and their associations on sequelize", () => {
    const expectedModels = [
      "MarketScoping",
      "MarketScopingItem",
      "MarketScopingMethod",
      "MarketScopingSupplier",
      "MarketScopingObservation",
      "MarketScopingAssessment",
      "MarketScopingRisk",
      "MarketScopingReview",
      "MarketScopingEvidence",
    ];
    for (const name of expectedModels) {
      assert.ok(sequelize.models[name], `Missing Sequelize model: ${name}`);
    }

    // Explicit actor associations on MarketScoping
    for (const actorAlias of [
      "createdBy",
      "conductedBy",
      "updatedBy",
      "submittedBy",
      "verifiedBy",
      "completedBy",
      "archivedBy",
    ]) {
      assert.ok(
        MarketScoping.associations[actorAlias],
        `Missing actor association on MarketScoping: ${actorAlias}`
      );
      assert.equal(MarketScoping.associations[actorAlias].foreignKey, `${actorAlias}Id`);
    }

    // Planning, office, and self-referential revision associations
    for (const assoc of [
      "department",
      "appEntry",
      "aipEntry",
      "budgetProposalLine",
      "originStudy",
      "previousRevision",
      "revisions",
      "items",
      "methods",
      "suppliers",
      "observations",
      "assessment",
      "risks",
      "reviews",
      "evidenceLinks",
    ]) {
      assert.ok(
        MarketScoping.associations[assoc],
        `Missing association on MarketScoping: ${assoc}`
      );
    }

    // Child cross-links
    assert.ok(MarketScopingSupplier.associations.linkedVendor);
    assert.ok(MarketScopingObservation.associations.item);
    assert.ok(MarketScopingObservation.associations.method);
    assert.ok(MarketScopingObservation.associations.supplier);
    assert.ok(MarketScopingObservation.associations.excludedBy);
    assert.ok(MarketScopingReview.associations.reviewer);
    assert.ok(MarketScopingEvidence.associations.document);
    assert.ok(MarketScopingEvidence.associations.relatedSupplier);
    assert.ok(MarketScopingEvidence.associations.relatedMethod);

    // Composite unique index on (referenceNo, version)
    const indexes = MarketScoping.options.indexes ?? [];
    const refVerUnique = indexes.find(
      (idx) =>
        idx.unique === true &&
        Array.isArray(idx.fields) &&
        idx.fields.includes("referenceNo") &&
        idx.fields.includes("version")
    );
    assert.ok(refVerUnique, "MarketScoping must have composite unique index on (referenceNo, version)");
    assert.ok(MarketScopingItem.getAttributes().marketScopingId);
    assert.ok(MarketScopingMethod.getAttributes().methodType);
    assert.ok(MarketScopingAssessment.getAttributes().costEstimateStatus);
    assert.ok(MarketScopingRisk.getAttributes().severity);
  });

  it("enforces separation of duties for verification (creator/conductor cannot verify)", async () => {
    const study = { createdById: 10, conductedById: 20 };

    assert.doesNotThrow(() => assertCanVerifyMarketScoping(study, 30));

    assert.throws(
      () => assertCanVerifyMarketScoping(study, 10),
      (err) => err.status === 403 && /creator/i.test(err.message)
    );

    assert.throws(
      () => assertCanVerifyMarketScoping(study, 20),
      (err) => err.status === 403 && /conducted/i.test(err.message)
    );

    assert.throws(
      () => assertCanVerifyMarketScoping({ ...study, submittedById: 25 }, 25),
      (err) => err.status === 403 && /submitted/i.test(err.message)
    );

    assert.throws(
      () => assertCanVerifyMarketScoping(study, null),
      (err) => err.status === 400
    );

    // Model-level hook enforcement
    const instance = MarketScoping.build({
      referenceNo: "MS-2026-0001",
      fiscalYear: 2026,
      title: "IT Equipment",
      createdById: 10,
      conductedById: 20,
      verifiedById: 10,
    });
    await assert.rejects(
      () => instance.save(),
      (err) => err.status === 403 && /creator/i.test(err.message)
    );

    const verifiedWithoutReviewer = MarketScoping.build({
      referenceNo: "MS-2026-0002",
      fiscalYear: 2026,
      title: "IT Equipment",
      createdById: 10,
      status: "verified",
      verifiedById: null,
    });
    await assert.rejects(
      () => verifiedWithoutReviewer.save(),
      (err) => err.status === 400 && /reviewer/i.test(err.message)
    );
  });

  it("defines granular marketScoping.* permissions without giving all BAC reviewers complete/archive rights", () => {
    const expectedKeys = [
      "marketScoping.view",
      "marketScoping.create",
      "marketScoping.edit",
      "marketScoping.submit",
      "marketScoping.return",
      "marketScoping.verify",
      "marketScoping.complete",
      "marketScoping.archive",
      "marketScoping.viewAudit",
    ];
    const definedKeys = new Set(PERMISSIONS.map((p) => p.key));
    for (const key of expectedKeys) {
      assert.ok(definedKeys.has(key), `Missing permission key: ${key}`);
    }

    // Verify permission granted only to bacSecretariat, bacChairperson, bacViceChairperson
    const verifyRoles = Object.entries(ROLE_PERMISSIONS)
      .filter(([, perms]) => perms.includes("marketScoping.verify"))
      .map(([role]) => role)
      .sort();
    assert.deepEqual(verifyRoles, ["bacChairperson", "bacSecretariat", "bacViceChairperson"]);

    // BAC Chair & Vice-Chair & BAC Member do NOT get complete or archive
    for (const role of ["bacChairperson", "bacViceChairperson", "bacMember"]) {
      assert.equal(ROLE_PERMISSIONS[role].includes("marketScoping.complete"), false);
      assert.equal(ROLE_PERMISSIONS[role].includes("marketScoping.archive"), false);
    }

    // Vendor & Observer have no marketScoping permissions
    for (const role of ["vendor", "observer"]) {
      assert.equal(
        ROLE_PERMISSIONS[role].some((p) => p.startsWith("marketScoping.")),
        false
      );
    }
  });

  it("normalizes prices in centavos, prevents VAT double-counting, and rejects invalid quantities/prices", () => {
    // Exact centavo arithmetic: (100.10 * 3) + 36.04 + 50.25 + 13.41 = 300.30 + 99.70 = 400.00
    const normalized = normalizeObservationPrice({
      unitPrice: 100.1,
      quantity: 3,
      vatIncluded: false,
      vatAdjustment: 36.04,
      shippingCost: 50.25,
      installationCost: 13.41,
    });
    assert.equal(normalized.originalUnitPrice, 100.1);
    assert.equal(normalized.originalQuantity, 3);
    assert.equal(normalized.totalNormalizedPrice, 400);
    assert.equal(normalized.normalizedUnitPrice, 133.33);

    // Prevent VAT double-counting when vatIncluded is true
    assert.throws(
      () =>
        normalizeObservationPrice({
          unitPrice: 100,
          quantity: 2,
          vatIncluded: true,
          vatAdjustment: 24,
        }),
      (err) => err.status === 400 && /double-counting/i.test(err.message)
    );

    // Reject zero, negative, and non-numeric quantities
    for (const badQty of [0, -5, "abc", null, undefined]) {
      assert.throws(
        () => normalizeObservationPrice({ unitPrice: 100, quantity: badQty }),
        (err) => err.status === 400
      );
    }

    // Reject negative unitPrice or shipping
    assert.throws(
      () => normalizeObservationPrice({ unitPrice: -10, quantity: 1 }),
      (err) => err.status === 400
    );
    assert.throws(
      () => normalizeObservationPrice({ unitPrice: 10, quantity: 1, shippingCost: -1 }),
      (err) => err.status === 400
    );
  });

  it("computes min/median/max/average for total and unit prices and enforces exclusion reasons", () => {
    // Missing exclusionReason must fail
    assert.throws(
      () =>
        summarizeMarketScopingPrices([
          { unitPrice: 100, quantity: 2, excludedFromAnalysis: true, exclusionReason: "   " },
        ]),
      (err) => err.status === 400 && /exclusionReason/i.test(err.message)
    );

    // Missing nonComparableReason must fail
    assert.throws(
      () =>
        summarizeMarketScopingPrices([
          { unitPrice: 100, quantity: 2, isComparable: false, nonComparableReason: "" },
        ]),
      (err) => err.status === 400 && /nonComparableReason/i.test(err.message)
    );

    // Even-count median test (4 comparable rows + 1 excluded + 1 non-comparable)
    const summary = summarizeMarketScopingPrices(
      [
        { unitPrice: 100, quantity: 10, vatIncluded: true }, // 1000 total, 100 unit
        { unitPrice: 120, quantity: 10, vatIncluded: true }, // 1200 total, 120 unit
        { unitPrice: 140, quantity: 10, vatIncluded: true }, // 1400 total, 140 unit
        { unitPrice: 160, quantity: 10, vatIncluded: true }, // 1600 total, 160 unit
        {
          unitPrice: 500,
          quantity: 10,
          excludedFromAnalysis: true,
          exclusionReason: "Outlier luxury bundle",
        },
        {
          unitPrice: 80,
          quantity: 10,
          isComparable: false,
          nonComparableReason: "Lower wattage specification",
        },
      ],
      1500
    );

    assert.equal(summary.comparableObservationCount, 4);
    assert.equal(summary.excludedObservationCount, 1);
    assert.equal(summary.nonComparableObservationCount, 1);
    assert.equal(summary.insufficientDataWarning, false);

    assert.equal(summary.minTotalPrice, 1000);
    assert.equal(summary.medianTotalPrice, 1300);
    assert.equal(summary.maxTotalPrice, 1600);
    assert.equal(summary.averageTotalPrice, 1300);

    assert.equal(summary.minUnitPrice, 100);
    assert.equal(summary.medianUnitPrice, 130);
    assert.equal(summary.maxUnitPrice, 160);
    assert.equal(summary.averageUnitPrice, 130);

    assert.equal(summary.abcMedianDiff, 200);
    assert.equal(summary.abcMedianDiffPct, 15.38);
    assert.equal(summary.priceVariationPct, 60);

    // Odd-count median + fractional quantity + vatIncluded:false + 0-comparable edge case
    const oddSummary = summarizeMarketScopingPrices([
      { unitPrice: 100, quantity: 2.5, vatIncluded: false, vatAdjustment: 30 }, // 250 + 30 = 280 total, 112 unit
      { unitPrice: 120, quantity: 2.5, vatIncluded: true }, // 300 total, 120 unit
      { unitPrice: 160, quantity: 2.5, vatIncluded: true }, // 400 total, 160 unit
    ]);
    assert.equal(oddSummary.comparableObservationCount, 3);
    assert.equal(oddSummary.insufficientDataWarning, false);
    assert.equal(oddSummary.medianTotalPrice, 300);
    assert.equal(oddSummary.medianUnitPrice, 120);

    const emptySummary = summarizeMarketScopingPrices([]);
    assert.equal(emptySummary.comparableObservationCount, 0);
    assert.equal(emptySummary.insufficientDataWarning, true);
    assert.equal(emptySummary.medianTotalPrice, null);
    assert.equal(emptySummary.abcMedianDiff, null);

    // Negative proposedAbc must still be rejected when there are 0 comparable observations
    assert.throws(
      () => summarizeMarketScopingPrices([], -500),
      (err) => err.status === 400 && /proposedAbc/i.test(err.message)
    );
  });

  it("clones full study snapshot and all child records on post-verification revision", () => {
    const sourceSnapshot = {
      study: {
        id: 42,
        referenceNo: "MS-2026-0007",
        version: 1,
        originStudyId: null,
        previousRevisionId: null,
        isLatestRevision: true,
        fiscalYear: 2026,
        title: "Desktop Computers",
        status: "verified",
        createdById: 5,
        conductedById: 6,
        submittedById: 5,
        verifiedById: 9,
        verifiedAt: "2026-06-01T10:00:00Z",
        verificationRemarks: "Verified v1",
      },
      items: [{ id: 101, marketScopingId: 42, itemNo: 1, itemName: "Workstation", quantity: 10 }],
      methods: [{ id: 201, marketScopingId: 42, methodType: "canvassing", isConducted: true }],
      suppliers: [{ id: 301, marketScopingId: 42, supplierName: "TechCorp", researchStage: "responded" }],
      observations: [
        {
          id: 401,
          marketScopingId: 42,
          marketScopingItemId: 101,
          marketScopingMethodId: 201,
          marketScopingSupplierId: 301,
          unitPrice: 45000,
          quantity: 10,
          excludedFromAnalysis: true,
          exclusionReason: "Expired quote",
        },
      ],
      assessment: { id: 501, marketScopingId: 42, costEstimateStatus: "yes", recommendations: "Proceed" },
      risks: [{ id: 601, marketScopingId: 42, source: "system", title: "Lead time risk", severity: "medium" }],
      evidenceLinks: [
        {
          id: 701,
          marketScopingId: 42,
          documentId: 88,
          studyVersion: 1,
          evidenceCategory: "quotation",
          relatedSupplierId: 301,
          relatedMethodId: 201,
          preservedOnRevision: false,
        },
      ],
      reviews: [
        {
          id: 801,
          marketScopingId: 42,
          studyVersion: 1,
          reviewerId: 9,
          action: "verified",
          previousStatus: "submittedForVerification",
          newStatus: "verified",
          remarks: "Verified v1",
        },
      ],
    };

    // Draft study cannot be revision-cloned
    assert.throws(
      () =>
        buildClonedStudySnapshot(
          { ...sourceSnapshot, study: { ...sourceSnapshot.study, status: "draft" } },
          5
        ),
      (err) => err.status === 409
    );

    // Non-latest revision cannot be cloned
    assert.throws(
      () =>
        buildClonedStudySnapshot(
          { ...sourceSnapshot, study: { ...sourceSnapshot.study, isLatestRevision: false } },
          5
        ),
      (err) => err.status === 409 && /latest revision/i.test(err.message)
    );

    const cloned = buildClonedStudySnapshot(sourceSnapshot, 5);
    assert.equal(cloned.study.version, 2);
    assert.equal(cloned.study.originStudyId, 42);
    assert.equal(cloned.study.previousRevisionId, 42);
    assert.equal(cloned.study.isLatestRevision, true);
    assert.equal(cloned.study.status, "inProgress");
    assert.equal(cloned.study.updatedById, 5);
    assert.equal(cloned.study.verifiedById, null);
    assert.equal(cloned.study.verifiedAt, null);

    // Child collections cloned with provenance preserved
    assert.equal(cloned.items.length, 1);
    assert.equal(cloned.methods.length, 1);
    assert.equal(cloned.suppliers.length, 1);
    assert.equal(cloned.observations.length, 1);
    assert.equal(cloned.observations[0].sourceItemId, 101);
    assert.equal(cloned.observations[0].sourceMethodId, 201);
    assert.equal(cloned.observations[0].sourceSupplierId, 301);
    assert.equal(cloned.observations[0].data.exclusionReason, "Expired quote");
    assert.equal(cloned.assessment.recommendations, "Proceed");
    assert.equal(cloned.risks.length, 1);
    assert.equal(cloned.evidenceLinks.length, 1);
    assert.equal(cloned.evidenceLinks[0].data.preservedOnRevision, true);
    assert.equal(cloned.evidenceLinks[0].data.documentId, 88);
    assert.equal(cloned.reviews.length, 1);
    assert.equal(cloned.reviews[0].studyVersion, 1);
    assert.equal(cloned.reviews[0].action, "verified");

    // Source snapshot remains untouched
    assert.equal(sourceSnapshot.study.version, 1);
    assert.equal(sourceSnapshot.study.status, "verified");

    // Chained v2 -> v3 revision preserves originStudyId and advances previousRevisionId
    const v2Verified = {
      ...sourceSnapshot,
      study: {
        ...cloned.study,
        id: 43,
        status: "completed",
        verifiedById: 9,
        completedById: 12,
      },
    };
    const v3 = buildClonedStudySnapshot(v2Verified, 5);
    assert.equal(v3.study.version, 3);
    assert.equal(v3.study.originStudyId, 42);
    assert.equal(v3.study.previousRevisionId, 43);
    assert.equal(v3.study.completedById, null);
  });

  it("executes cloneMarketScopingRevision transactionally and remaps child foreign keys", async (t) => {
    const createdRows = {
      study: [],
      items: [],
      methods: [],
      suppliers: [],
      observations: [],
      assessments: [],
      risks: [],
      evidence: [],
      reviews: [],
    };
    let nextId = 1000;
    const fakeTx = { LOCK: { UPDATE: "UPDATE" } };
    const sourceRow = {
      id: 42,
      referenceNo: "MS-2026-0007",
      version: 1,
      originStudyId: null,
      previousRevisionId: null,
      isLatestRevision: true,
      fiscalYear: 2026,
      title: "Desktop Computers",
      status: "verified",
      createdById: 5,
      verifiedById: 9,
      toJSON() {
        return { ...this };
      },
      update: mock.fn(async (patch) => Object.assign(sourceRow, patch)),
    };

    t.mock.method(MarketScoping, "findByPk", async () => sourceRow);
    t.mock.method(MarketScoping, "create", async (data) => {
      const row = { ...data, id: 43 };
      createdRows.study.push(row);
      return row;
    });
    t.mock.method(MarketScopingItem, "findAll", async () => [
      { id: 101, marketScopingId: 42, itemNo: 1, itemName: "PC", toJSON: () => ({ id: 101, marketScopingId: 42, itemNo: 1, itemName: "PC" }) },
    ]);
    t.mock.method(MarketScopingItem, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.items.push(row);
      return row;
    });
    t.mock.method(MarketScopingMethod, "findAll", async () => [
      { id: 201, marketScopingId: 42, methodType: "canvassing", toJSON: () => ({ id: 201, marketScopingId: 42, methodType: "canvassing" }) },
    ]);
    t.mock.method(MarketScopingMethod, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.methods.push(row);
      return row;
    });
    t.mock.method(MarketScopingSupplier, "findAll", async () => [
      { id: 301, marketScopingId: 42, supplierName: "TechCorp", toJSON: () => ({ id: 301, marketScopingId: 42, supplierName: "TechCorp" }) },
    ]);
    t.mock.method(MarketScopingSupplier, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.suppliers.push(row);
      return row;
    });
    t.mock.method(MarketScopingObservation, "findAll", async () => [
      {
        id: 401,
        marketScopingId: 42,
        marketScopingItemId: 101,
        marketScopingMethodId: 201,
        marketScopingSupplierId: 301,
        unitPrice: 45000,
        quantity: 2,
        toJSON: () => ({
          id: 401,
          marketScopingId: 42,
          marketScopingItemId: 101,
          marketScopingMethodId: 201,
          marketScopingSupplierId: 301,
          unitPrice: 45000,
          quantity: 2,
        }),
      },
    ]);
    t.mock.method(MarketScopingObservation, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.observations.push(row);
      return row;
    });
    t.mock.method(MarketScopingAssessment, "findOne", async () => ({
      id: 501,
      marketScopingId: 42,
      recommendations: "Proceed",
      toJSON: () => ({ id: 501, marketScopingId: 42, recommendations: "Proceed" }),
    }));
    t.mock.method(MarketScopingAssessment, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.assessments.push(row);
      return row;
    });
    t.mock.method(MarketScopingRisk, "findAll", async () => []);
    t.mock.method(MarketScopingEvidence, "findAll", async () => [
      {
        id: 701,
        marketScopingId: 42,
        documentId: 88,
        relatedSupplierId: 301,
        relatedMethodId: 201,
        toJSON: () => ({
          id: 701,
          marketScopingId: 42,
          documentId: 88,
          relatedSupplierId: 301,
          relatedMethodId: 201,
        }),
      },
    ]);
    t.mock.method(MarketScopingEvidence, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.evidence.push(row);
      return row;
    });
    t.mock.method(MarketScopingReview, "findAll", async () => [
      {
        id: 801,
        marketScopingId: 42,
        studyVersion: 1,
        reviewerId: 9,
        action: "verified",
        newStatus: "verified",
        toJSON: () => ({
          id: 801,
          marketScopingId: 42,
          studyVersion: 1,
          reviewerId: 9,
          action: "verified",
          newStatus: "verified",
        }),
      },
    ]);
    t.mock.method(MarketScopingReview, "create", async (data) => {
      const row = { ...data, id: ++nextId };
      createdRows.reviews.push(row);
      return row;
    });

    const newStudy = await cloneMarketScopingRevision(42, 5, { transaction: fakeTx });
    assert.equal(newStudy.id, 43);
    assert.equal(newStudy.version, 2);
    assert.equal(sourceRow.isLatestRevision, false);
    assert.equal(sourceRow.update.mock.calls.length, 1);

    assert.equal(createdRows.observations[0].marketScopingId, 43);
    assert.equal(createdRows.observations[0].marketScopingItemId, createdRows.items[0].id);
    assert.equal(createdRows.observations[0].marketScopingMethodId, createdRows.methods[0].id);
    assert.equal(createdRows.observations[0].marketScopingSupplierId, createdRows.suppliers[0].id);
    assert.equal(createdRows.evidence[0].marketScopingId, 43);
    assert.equal(createdRows.evidence[0].relatedSupplierId, createdRows.suppliers[0].id);
    assert.equal(createdRows.evidence[0].relatedMethodId, createdRows.methods[0].id);
    assert.equal(createdRows.evidence[0].preservedOnRevision, true);
    assert.equal(createdRows.reviews[0].marketScopingId, 43);
  });
});
