import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import { sequelize } from "../models/db.js";
import {
  normalizeObservationPrice,
  summarizeMarketScopingPrices,
  computeStudyPriceAnalysis,
} from "../services/marketScopingCalculator.js";
import {
  DEFAULT_MARKET_SCOPING_POLICY,
  parseMarketScopingPolicy,
  isStudyExpired,
  summarizeMarketScopingForAppEntry,
  evaluateAppMarketScopingGate,
} from "../services/marketScopingPolicy.js";
import { DOCUMENT_TYPES, DOCUMENT_TYPE_LABELS } from "../models/documentTemplateModel.js";
import { DOCUMENT_TYPE_SOURCES, placeholdersFor } from "../services/documentTypes.js";
import { DEFAULT_TEMPLATES } from "../config/defaultTemplates.js";
import { buildMarketScopingContext } from "../services/marketScopingFormBuilder.js";
import { renderTemplate, tokensUsedIn, unresolvableTokens } from "../services/templateRenderer.js";
import {
  detectMarketScopingRisks,
  evaluateStudyRiskIndicators,
  computeDssRiskSignals,
} from "../services/dssRiskEngine.js";
import { sanitizeDssPayloadForAi } from "../services/geminiDssService.js";
import { loadStatutoryCorpus, rankPolicyChunks, MIN_GROUNDING_SCORE } from "../services/policyRag.js";
import {
  assertAllowedSourceUrl,
  MarketResearchSourceAdapter,
  createPlannedAdapterRegistry,
} from "../services/marketResearchSourceAdapter.js";

after(async () => {
  try {
    await sequelize.close();
  } catch {
    /* ignore */
  }
});

describe("MS-06 / MS-12: Price Normalization & Calculator Edge Cases", () => {
  it("computes centavo-exact odd/even medians, averages, VAT adjustments, and ABC variances", () => {
    // 100.10 * 3 = 300.30 + 12% VAT (36.04) + 15.50 shipping + 10.00 install = 361.84
    const exclVat = normalizeObservationPrice({
      unitPrice: "100.10",
      quantity: 3,
      vatIncluded: false,
      applyStandardVat: true,
      shippingCost: "15.50",
      installationCost: "10.00",
    });
    assert.equal(exclVat.vatAdjustmentApplied, 36.04);
    assert.equal(exclVat.totalNormalizedPrice, 361.84);
    assert.equal(exclVat.normalizedUnitPrice, 120.61);

    // Prevent VAT double counting
    assert.throws(
      () =>
        normalizeObservationPrice({
          unitPrice: 1000,
          quantity: 1,
          vatIncluded: true,
          vatAdjustment: 120,
        }),
      /VAT double-counting prevented/i
    );

    // Reject negative prices & zero quantity
    assert.throws(() => normalizeObservationPrice({ unitPrice: -50, quantity: 1 }), /cannot be negative/i);
    assert.throws(() => normalizeObservationPrice({ unitPrice: 50, quantity: 0 }), /greater than zero/i);

    // Even-count median (4 observations: 1000, 1200, 1400, 2000 -> median 1300)
    const evenSummary = summarizeMarketScopingPrices(
      [
        { unitPrice: 2000, quantity: 1, vatIncluded: true },
        { unitPrice: 1000, quantity: 1, vatIncluded: true },
        { unitPrice: 1400, quantity: 1, vatIncluded: true },
        { unitPrice: 1200, quantity: 1, vatIncluded: true },
        {
          unitPrice: 99999,
          quantity: 1,
          vatIncluded: true,
          excludedFromAnalysis: true,
          exclusionReason: "Outlier luxury specification",
        },
        {
          unitPrice: 500,
          quantity: 1,
          vatIncluded: true,
          isComparable: false,
          nonComparableReason: "Used / refurbished unit",
        },
      ],
      1690
    );
    assert.equal(evenSummary.comparableObservationCount, 4);
    assert.equal(evenSummary.excludedObservationCount, 1);
    assert.equal(evenSummary.nonComparableObservationCount, 1);
    assert.equal(evenSummary.minTotalPrice, 1000);
    assert.equal(evenSummary.medianTotalPrice, 1300);
    assert.equal(evenSummary.maxTotalPrice, 2000);
    assert.equal(evenSummary.averageTotalPrice, 1400);
    assert.equal(evenSummary.abcMedianDiff, 390);
    assert.equal(evenSummary.abcMedianDiffPct, 30);
    assert.equal(evenSummary.insufficientDataWarning, false);

    // Missing exclusionReason throws
    assert.throws(
      () =>
        summarizeMarketScopingPrices([
          { unitPrice: 500, quantity: 1, excludedFromAnalysis: true, exclusionReason: "   " },
        ]),
      /exclusionReason/i
    );
  });

  it("emits deterministic unit/quantity basis mismatch and stale-data warnings", () => {
    const analysis = computeStudyPriceAnalysis(
      { proposedAbc: 150000 },
      [
        {
          unitPrice: 10000,
          quantity: 10,
          unit: "units",
          vatIncluded: true,
          sourceType: "canvass",
          observedDate: "2024-01-01",
        },
        {
          unitPrice: 10500,
          quantity: 5,
          unit: "boxes",
          vatIncluded: true,
          sourceType: "canvass",
          observedDate: "2026-01-10",
        },
      ],
      [],
      new Date("2026-06-01T00:00:00Z")
    );
    const codes = new Set(analysis.warnings.map((w) => w.code));
    assert.ok(codes.has("LIMITED_MARKET_DATA"));
    assert.ok(codes.has("STALE_OR_HISTORICAL_DATA"));
    assert.ok(codes.has("UNIT_BASIS_MISMATCH"));
    assert.ok(codes.has("QUANTITY_BASIS_MISMATCH"));
  });
});

describe("MS-10: PPMP / APP Integration & Configurable Gate Policy", () => {
  it("parses policy safely and never imposes a universal 3-quotation block", () => {
    const fallback = parseMarketScopingPolicy("{bad-json");
    assert.deepEqual(fallback, DEFAULT_MARKET_SCOPING_POLICY);

    const custom = parseMarketScopingPolicy({
      gateMode: "mandatoryAboveThreshold",
      mandatoryThresholdAbc: 200000,
      abcVarianceWarningPct: 12,
    });
    assert.equal(custom.gateMode, "mandatoryAboveThreshold");
    assert.equal(custom.mandatoryThresholdAbc, 200000);
    assert.equal(custom.abcVarianceWarningPct, 12);

    const now = new Date("2026-06-15T00:00:00Z");
    const entry = {
      id: 42,
      projectTitle: "Supply of Medical Kits",
      abc: 350000,
      procurementMode: "smallValueProcurement",
    };

    // Single-quote verified study MUST be allowed even under mandatoryAboveThreshold!
    const singleQuoteVerified = {
      id: 7,
      referenceNo: "MS-2026-0007",
      version: 1,
      title: "Medical Kits Scoping",
      status: "verified",
      isLatestRevision: true,
      validUntil: "2026-12-31",
      comparableObservationCount: 1,
      medianTotalPrice: 300000,
      suppliersIdentifiedCount: 2,
      suppliersCapableCount: 1,
    };

    const gatePass = evaluateAppMarketScopingGate({
      entry,
      linkedStudies: [singleQuoteVerified],
      policy: custom,
      now,
    });
    assert.equal(gatePass.allowed, true);
    assert.equal(gatePass.readiness, "ready");
    assert.equal(gatePass.summary.abcVsMedianDiff, 50000);
    assert.equal(gatePass.summary.abcVsMedianDiffPct, 16.67);
    assert.equal(gatePass.summary.abcAboveMedianWarning, true);
    // Advisory warnings present for < 3 quotes and ABC > 12% variance
    const warnCodes = new Set(gatePass.warnings.map((w) => w.code));
    assert.ok(warnCodes.has("LIMITED_MARKET_DATA"));
    assert.ok(warnCodes.has("ABC_ABOVE_MARKET_MEDIAN"));

    // Advisory mode never blocks missing study
    const advisoryMissing = evaluateAppMarketScopingGate({
      entry,
      linkedStudies: [],
      policy: DEFAULT_MARKET_SCOPING_POLICY,
      now,
    });
    assert.equal(advisoryMissing.allowed, true);
    assert.equal(advisoryMissing.readiness, "missing");
    assert.ok(advisoryMissing.warnings.some((w) => w.code === "MISSING_MARKET_SCOPING"));

    // mandatoryAboveThreshold blocks missing or expired study when ABC >= threshold
    const blockedMissing = evaluateAppMarketScopingGate({
      entry,
      linkedStudies: [],
      policy: custom,
      now,
    });
    assert.equal(blockedMissing.allowed, false);
    assert.equal(blockedMissing.code, "MARKET_SCOPING_REQUIRED");

    const expiredStudy = { ...singleQuoteVerified, validUntil: "2026-01-01" };
    assert.equal(isStudyExpired(expiredStudy, now), true);
    const blockedExpired = evaluateAppMarketScopingGate({
      entry,
      linkedStudies: [expiredStudy],
      policy: custom,
      now,
    });
    assert.equal(blockedExpired.allowed, false);
    assert.equal(blockedExpired.readiness, "expired");

    // Below threshold stays advisory even in mandatoryAboveThreshold mode
    const smallEntry = { ...entry, abc: 150000 };
    const smallAllowed = evaluateAppMarketScopingGate({
      entry: smallEntry,
      linkedStudies: [],
      policy: custom,
      now,
    });
    assert.equal(smallAllowed.allowed, true);

    // mandatoryCompetitive blocks only competitiveBidding
    const compPolicy = parseMarketScopingPolicy({ gateMode: "mandatoryCompetitive" });
    assert.equal(
      evaluateAppMarketScopingGate({ entry, linkedStudies: [], policy: compPolicy, now }).allowed,
      true
    );
    assert.equal(
      evaluateAppMarketScopingGate({
        entry: { ...entry, procurementMode: "competitiveBidding" },
        linkedStudies: [],
        policy: compPolicy,
        now,
      }).allowed,
      false
    );

    // Summary prefers completed over draft when multiple studies are linked
    const summary = summarizeMarketScopingForAppEntry(
      entry,
      [
        { ...singleQuoteVerified, id: 1, status: "draft", referenceNo: "MS-2026-0001" },
        { ...singleQuoteVerified, id: 2, status: "completed", referenceNo: "MS-2026-0002" },
      ],
      custom,
      now
    );
    assert.equal(summary.studyId, 2);
    assert.equal(summary.status, "completed");
    assert.equal(summary.studyCount, 2);
  });
});

describe("MS-11: Official Printable GPPB Market Scoping Form (MSF)", () => {
  it("registers marketScopingForm cleanly with zero unresolvable tokens and renders verbatim GPPB checklist + annexes", () => {
    assert.ok(DOCUMENT_TYPES.includes("marketScopingForm"));
    assert.ok(DOCUMENT_TYPE_LABELS.marketScopingForm);
    assert.equal(DOCUMENT_TYPE_SOURCES.marketScopingForm.entityRef, "marketScoping");
    assert.equal(DOCUMENT_TYPE_SOURCES.marketScopingForm.numberPrefix, "MSF");
    assert.equal(DOCUMENT_TYPE_SOURCES.marketScopingForm.publishable, false);

    const spec = DEFAULT_TEMPLATES.find((t) => t.key === "market-scoping-form-gppb");
    assert.ok(spec, "Expected default market-scoping-form-gppb template");
    assert.equal(spec.documentType, "marketScopingForm");

    const tokens = tokensUsedIn(spec.bodyHtml, spec.headerHtml, spec.footerHtml);
    const bad = unresolvableTokens(tokens, "marketScopingForm");
    assert.deepEqual(bad, [], `Unresolvable tokens in MSF template: ${bad.join(", ")}`);
    assert.ok(placeholdersFor("marketScopingForm").length >= 4);

    // Build context with XSS payloads to verify strict escaping
    const xssStudy = {
      id: 15,
      referenceNo: "MS-2026-0015",
      version: 2,
      fiscalYear: 2026,
      title: 'Procurement of <script>alert("xss")</script> Desktop Computers',
      projectName: 'IT Upgrade & <img src=x onerror=alert(1)> Lab',
      category: "goods",
      proposedAbc: 1200000,
      targetProcurementPeriod: "Q2 2026",
      expectedDeliveryTimeframe: "06/2026",
      deliveryLocation: "Municipal Hall IT Office",
      status: "verified",
      validUntil: "2026-12-31",
      localAvailability: true,
      regionalAvailability: true,
      nationalAvailability: true,
      verificationRemarks: "Verified against 3 normalized local & regional quotes.",
      department: { id: 10, code: "IT", name: "Information Technology Office" },
      conductedBy: { id: 5, name: "Maria Santos", Role: { name: "Department Requester" } },
      verifiedBy: { id: 9, name: "Carlos Reyes", Role: { name: "BAC Secretariat" } },
      verifiedAt: "2026-04-10T08:00:00Z",
      appEntry: { id: 88, projectTitle: "Municipal IT Modernization", planCycle: "final" },
      items: [
        {
          id: 1,
          itemNo: 1,
          itemName: "Desktop Workstation",
          technicalSpecifications: "16GB RAM, 512GB SSD",
          unit: "units",
          quantity: 20,
          estimatedUnitCost: 60000,
          estimatedTotalCost: 1200000,
          expectedLeadTimeDays: 30,
        },
      ],
      methods: [
        {
          id: 11,
          methodType: "canvassing",
          isConducted: true,
          activityDate: "2026-03-05",
          summary: "Collected written quotations from 3 regional IT suppliers.",
        },
        {
          id: 12,
          methodType: "philgepsData",
          isConducted: true,
          activityDate: "2026-03-18",
          summary: "Reviewed 2025 PhilGEPS LGU workstation awards.",
        },
        {
          id: 13,
          methodType: "other",
          isConducted: true,
          activityDate: "2026-03-20",
          summary: "Verified PS-DBM catalog unit ceiling.",
          metadata: { otherMethodTitle: "PS-DBM Benchmark Check" },
        },
      ],
      suppliers: [
        {
          id: 21,
          supplierName: "Mindoro Tech <Trading> & Co.",
          geographicScope: "local",
          researchStage: "preliminarilyCapable",
          deliveryCapabilityNotes: "30-day municipal delivery",
        },
      ],
      observations: [
        {
          id: 31,
          sourceType: "canvass",
          sourceName: "Mindoro Tech <Trading> & Co.",
          unit: "units",
          quantity: 20,
          unitPrice: 55000,
          vatIncluded: true,
          observedDate: "2026-03-05",
          isComparable: true,
          excludedFromAnalysis: false,
        },
        {
          id: 32,
          sourceType: "canvass",
          sourceName: "Outlier Luxury Vendor",
          unit: "units",
          quantity: 20,
          unitPrice: 95000,
          vatIncluded: true,
          observedDate: "2026-03-06",
          isComparable: true,
          excludedFromAnalysis: true,
          exclusionReason: "Includes proprietary gaming GPU outside municipal spec",
        },
      ],
      assessment: {
        proposedSpecs: "Standard 16GB RAM office workstation",
        marketAvailableSpecs: "Widely stocked across local & regional distributors",
        observedFactsSummary: "Multiple suppliers can supply generic office workstations within 30 days.",
        costEstimateStatus: "yes",
        costEstimateRemarks: "Proposed ABC is aligned with prevailing quotes.",
        designSpecStatus: "yes",
        designSpecRemarks: "Generic performance specifications.",
        technicalCriteriaStatus: "yes",
        technicalCriteriaRemarks: "Non-restrictive; no brand lock.",
        deliveryLeadTimeStatus: "yes",
        deliveryLeadTimeRemarks: "30 days feasible.",
        storageWarehousingStatus: "na",
        storageWarehousingRemarks: "Direct deployment to office desks.",
        identifiedRisksStatus: "yes",
        identifiedRisksRemarks: "Minor exchange-rate risk monitored.",
        isMarketAvailable: true,
        sufficientSuppliers: true,
        specsFeasible: true,
        abcSupportedByEvidence: true,
        conclusionExplanation: "Market is competitive and budget is realistic.",
        recommendations: "Proceed to Final APP inclusion.",
      },
      risks: [
        {
          id: 41,
          source: "system",
          severity: "low",
          title: "Limited Comparable Price Observations",
          explanation: "1 comparable observation after outlier exclusion.",
          suggestedAction: "Document market context.",
        },
      ],
      evidenceLinks: [
        {
          id: 51,
          documentId: 901,
          studyVersion: 1,
          evidenceCategory: "quotation",
          sourceName: "Mindoro Tech",
          obtainedDate: "2026-03-05",
          preservedOnRevision: true,
          relatedMethodId: 11,
          document: { filename: "quote_mindoro.pdf", checksum: "a".repeat(64) },
        },
      ],
      reviews: [
        {
          id: 61,
          studyVersion: 2,
          reviewerId: 9,
          action: "verified",
          previousStatus: "submittedForVerification",
          newStatus: "verified",
          remarks: "Verified and consistent with IRR Sec. 10.4.",
          reviewedAt: "2026-04-10T08:00:00Z",
          reviewer: { id: 9, name: "Carlos Reyes" },
        },
      ],
    };

    const ctx = buildMarketScopingContext(xssStudy, {
      lgu: { name: "Municipality of Roxas", address: "Roxas, Oriental Mindoro" },
      departmentHead: { id: 2, name: "Engr. Jose Rizal" },
      documentNo: "MSF-2026-0001",
      now: new Date("2026-04-15T00:00:00Z"),
    });

    const rendered = renderTemplate({
      version: spec,
      context: ctx,
      title: "Market Scoping Checklist",
    });

    assert.deepEqual(rendered.missingTokens, []);
    // Verbatim GPPB headings & legal statement
    assert.match(rendered.html, /MARKET SCOPING CHECKLIST/);
    assert.match(rendered.html, /AGENCY INFORMATION/);
    assert.match(rendered.html, /PROJECT OVERVIEW/);
    assert.match(rendered.html, /Principle of Proportionality/);
    assert.match(rendered.html, /Section 10\.4 of the IRR of RA 12009/);
    assert.match(rendered.html, /Project Cost Estimate/);
    assert.match(rendered.html, /Storage and Warehousing Requirements/);
    assert.match(rendered.html, /Prepared by:/);
    assert.match(rendered.html, /Approved by:/);
    assert.match(rendered.html, /Engr\. Jose Rizal/);
    // Checked and unchecked checkboxes rendered
    assert.match(rendered.html, /☑|&#9745;/);
    assert.match(rendered.html, /☐|&#9744;/);
    // Supplementary annexes rendered
    assert.match(rendered.html, /SUPPLEMENTARY ANALYTICAL SCHEDULES/);
    assert.match(rendered.html, /Annex A\. Scoped Line Items/);
    assert.match(rendered.html, /Annex B\. Preliminary Supplier Availability/);
    assert.match(rendered.html, /Annex C\. Normalized Price Analysis/);
    assert.match(rendered.html, /Excluded or Non-Comparable Observations/);
    assert.match(rendered.html, /proprietary gaming GPU/i);
    assert.match(rendered.html, /Annex G\. BAC Verification/);
    // Strict XSS neutralization: tags are HTML-escaped, never executable HTML elements
    assert.doesNotMatch(rendered.html, /<script>/i);
    assert.doesNotMatch(rendered.html, /<img\b/i);
    assert.match(rendered.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
    // CSS preserved (no `@` banned character in template CSS)
    assert.match(rendered.html, /Arial, Helvetica, sans-serif/);
  });
});

describe("MS-12: All 11 Deterministic DSS Market Scoping Risk Rules & RAG Corpus", () => {
  it("triggers all 11 deterministic market scoping risk rules accurately and strips PII in AI sanitizer", () => {
    const now = new Date("2026-10-15T00:00:00Z"); // ~78 days left in FY 2026
    const lgu = { lguType: "municipality", incomeClass: "2nd", applicableLimits: [] }; // 400k SVP ceiling

    const entries = [
      {
        id: 100,
        projectTitle: "Unscoped Road Heavy Equipment",
        abc: 2_500_000,
        procurementMode: "competitiveBidding",
        status: "approved",
        implementingUnit: { code: "ENGR", name: "Engineering Office" },
      },
      {
        id: 101,
        projectTitle: "Scoped Lab Equipment",
        abc: 600_000,
        procurementMode: "competitiveBidding",
        status: "approved",
        implementingUnit: { code: "HEALTH", name: "Health Office" },
      },
    ];

    const riskyStudy = {
      id: 500,
      referenceNo: "MS-2026-0500",
      version: 1,
      fiscalYear: 2026,
      title: "Specialized Diagnostic Analyzer",
      status: "verified",
      isLatestRevision: true,
      appEntryId: 101,
      proposedAbc: 650_000,
      medianTotalPrice: 500_000, // +30% above median -> abcAboveMarketMedian (high)
      minTotalPrice: 400_000,
      maxTotalPrice: 680_000,
      priceVariationPct: 70, // > 30% -> highPriceVariation (high)
      comparableObservationCount: 2, // < 3 -> insufficientObservations
      suppliersIdentifiedCount: 1,
      suppliersCapableCount: 1, // <= 1 -> singleSourceMarketRisk
      validUntil: "2026-09-01", // expired -> outdatedMarketData (high)
      department: { code: "HEALTH", name: "Health Office" },
      items: [{ id: 1, expectedLeadTimeDays: 120 }], // > 90 days & > daysToYearEnd -> longDeliveryLeadTime (high)
      observations: [
        {
          id: 1,
          sourceType: "historical",
          observedDate: "2024-05-01",
          deliveryLeadDays: 120,
          isComparable: true,
          excludedFromAnalysis: false,
        },
      ],
      evidenceLinks: [], // 0 evidence -> missingSupportingEvidence (high)
      assessment: {
        costEstimateStatus: "yes",
        designSpecStatus: "yes",
        technicalCriteriaStatus: "no", // -> restrictiveSpecsRisk (high)
        deliveryLeadTimeStatus: "no",
        storageWarehousingStatus: null, // unanswered -> incompleteTechnicalFeasibility
        identifiedRisksStatus: "yes",
        tooRestrictive: true,
        limitedSpareParts: true, // -> limitedReplacementParts
        excessiveDeliveryPeriod: true,
        specsFeasible: false,
      },
    };

    const risks = detectMarketScopingRisks({
      fiscalYear: 2026,
      entries,
      marketScopings: [riskyStudy],
      lgu,
      now,
    });

    const detectedTypes = new Set(risks.map((r) => r.type));
    const expected11 = [
      "missingMarketScoping",
      "abcAboveMarketMedian",
      "singleSourceMarketRisk",
      "insufficientObservations",
      "outdatedMarketData",
      "missingSupportingEvidence",
      "incompleteTechnicalFeasibility",
      "longDeliveryLeadTime",
      "limitedReplacementParts",
      "highPriceVariation",
      "restrictiveSpecsRisk",
    ];
    for (const rule of expected11) {
      assert.ok(detectedTypes.has(rule), `Expected risk rule "${rule}" to fire. Got: ${[...detectedTypes].join(", ")}`);
    }

    // Verify computeDssRiskSignals integrates marketScopingRisks cleanly
    const combined = computeDssRiskSignals({
      fiscalYear: 2026,
      entries,
      marketScopings: [riskyStudy],
      lgu,
      now,
    });
    assert.ok(combined.marketScopingRisks.length >= 11);
    assert.ok(combined.summary.total >= combined.marketScopingRisks.length);
    assert.equal(combined.sampleAdequacy.marketScopingSample, 1);

    // Verify AI sanitizer includes marketScopingRisks with zero PII / vendor names
    const sanitized = sanitizeDssPayloadForAi(
      {
        fiscalYear: 2026,
        headline: { totalAppropriated: 10_000_000 },
        riskSignals: {
          ...combined,
          marketScopingRisks: combined.marketScopingRisks.map((r) => ({
            ...r,
            vendorName: "LEAKED_SECRET_VENDOR",
            email: "secret@vendor.ph",
          })),
        },
      },
      "internalAuditor"
    );
    const json = JSON.stringify(sanitized);
    assert.doesNotMatch(json, /LEAKED_SECRET_VENDOR/);
    assert.doesNotMatch(json, /secret@vendor\.ph/);
    assert.ok(sanitized.riskSignals.marketScopingRisks.length > 0);
  });

  it("emits zero study risk indicators for a healthy, well-evidenced verified study", () => {
    const now = new Date("2026-04-15T00:00:00Z");
    const cleanStudy = {
      id: 600,
      referenceNo: "MS-2026-0600",
      fiscalYear: 2026,
      title: "Standard Office Supplies",
      status: "completed",
      isLatestRevision: true,
      proposedAbc: 105_000,
      medianTotalPrice: 100_000, // +5% (< 15%)
      minTotalPrice: 95_000,
      maxTotalPrice: 108_000,
      priceVariationPct: 13.68, // < 30%
      comparableObservationCount: 3,
      suppliersIdentifiedCount: 4,
      suppliersCapableCount: 3,
      validUntil: "2026-12-31",
      items: [{ id: 1, expectedLeadTimeDays: 15 }],
      observations: [
        { id: 1, sourceType: "canvass", observedDate: "2026-04-01", validityDate: "2026-06-01", deliveryLeadDays: 15, isComparable: true, excludedFromAnalysis: false },
        { id: 2, sourceType: "canvass", observedDate: "2026-04-02", validityDate: "2026-06-01", deliveryLeadDays: 14, isComparable: true, excludedFromAnalysis: false },
        { id: 3, sourceType: "catalog", observedDate: "2026-04-03", deliveryLeadDays: 10, isComparable: true, excludedFromAnalysis: false },
      ],
      evidenceLinks: [{ id: 1 }],
      assessment: {
        costEstimateStatus: "yes",
        designSpecStatus: "yes",
        technicalCriteriaStatus: "yes",
        deliveryLeadTimeStatus: "yes",
        storageWarehousingStatus: "yes",
        identifiedRisksStatus: "yes",
        isMarketAvailable: true,
        sufficientSuppliers: true,
        specsFeasible: true,
        abcSupportedByEvidence: true,
      },
    };
    const findings = evaluateStudyRiskIndicators({ study: cleanStudy, now });
    assert.deepEqual(findings, []);
  });

  it("retrieves RA 12009 Sec. 10 & IRR Sec. 10.4 Market Scoping RAG chunks for English and Taglish queries", () => {
    const corpus = loadStatutoryCorpus();
    const sec10 = rankPolicyChunks(
      "What are the six parameters under RA 12009 IRR Sec. 10.4 GPPB Market Scoping Checklist?",
      corpus
    );
    assert.ok(sec10.topScore >= MIN_GROUNDING_SCORE);
    assert.ok(sec10.chunks.slice(0, 3).some((c) => /10\.4|Sec\. 10/i.test(c.sectionRef)));

    const taglish = rankPolicyChunks(
      "Kailangan ba ng tatlong quotations para sa market scoping o proportional lang sa RA 12009?",
      corpus
    );
    assert.ok(taglish.topScore >= MIN_GROUNDING_SCORE);
    assert.ok(taglish.chunks.slice(0, 3).some((c) => /Sec\. 10/i.test(c.sectionRef)));
  });
});

describe("MS-13: Future Automation Architecture (MarketResearchSourceAdapter)", () => {
  it("enforces HTTPS + public domain allow-list, blocks SSRF/localhost, and produces officer-review draft observations", async () => {
    assert.throws(() => assertAllowedSourceUrl("http://philgeps.gov.ph/item/1", ["philgeps.gov.ph"]), /https/i);
    assert.throws(() => assertAllowedSourceUrl("https://localhost/admin", ["localhost"]), /disallowed internal/i);
    assert.throws(() => assertAllowedSourceUrl("https://169.254.169.254/latest/meta-data", []), /disallowed internal/i);
    assert.throws(() => assertAllowedSourceUrl("https://evil.example.com/price", ["philgeps.gov.ph"]), /allow-listed/i);

    const registry = createPlannedAdapterRegistry();
    const list = registry.list();
    assert.equal(list.length, 4);
    assert.ok(list.every((a) => a.enabled === false && a.requiresHumanReview === true));

    const psDbm = registry.get("ps_dbm_catalog");
    assert.ok(psDbm instanceof MarketResearchSourceAdapter);
    const health = await psDbm.healthCheck();
    assert.equal(health.status, "planned_not_enabled");

    await assert.rejects(() => psDbm.search("bond paper"), (err) => err.status === 501);
    await assert.rejects(() => psDbm.fetchProductDetail("CSE-001"), (err) => err.status === 501);

    const draftObs = psDbm.normalizeToDraftObservation(
      {
        sourceUrl: "https://ps-philgeps.gov.ph/catalogue/item/123",
        itemName: "Paper Multi-Copy A4 80gsm",
        unit: "ream",
        quantity: 50,
        unitPrice: "185.50",
        vatIncluded: true,
      },
      { accessedDate: "2026-04-15" }
    );
    assert.equal(draftObs.totalNormalizedPrice, 9275);
    assert.equal(draftObs.isComparable, false);
    assert.equal(draftObs.requiresOfficerReview, true);
    assert.equal(draftObs.adapterMetadata.sourceId, "ps_dbm_catalog");
  });
});
