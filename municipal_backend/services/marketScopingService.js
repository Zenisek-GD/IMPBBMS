import {
  MARKET_SCOPING_METHOD_TYPES,
  MARKET_SCOPING_GEO_SCOPES,
  MARKET_SCOPING_SUPPLIER_STAGES,
  MARKET_SCOPING_SOURCE_TYPES,
  MARKET_SCOPING_MATRIX_STATUSES,
  MARKET_SCOPING_RISK_SEVERITIES,
  MARKET_SCOPING_EVIDENCE_CATEGORIES,
} from "../models/marketScopingModel.js";
import { cents } from "./financialCalculations.js";
import {
  normalizeObservationPrice,
  evaluateObservationWarnings,
  summarizeMarketScopingPrices,
} from "./marketScopingCalculator.js";
import { recordState } from "./requisitionRecords.js";
import { workflowError } from "./workflowSupport.js";

export const EDITABLE_STATUSES = new Set(["draft", "inProgress", "returnedForRevision"]);
export const DRAFT_ENTRY_STATUSES = new Set(["draft", "inProgress"]);

export const CENTRAL_VIEW_PERMISSIONS = [
  "marketScoping.verify",
  "marketScoping.return",
  "app.consolidate",
  "app.certify",
  "app.approve",
  "audit.viewAll",
  "bidding.evaluate",
  "bidding.technicalInput",
];

export const CENTRAL_EDIT_PERMISSIONS = ["app.consolidate"];
export const CENTRAL_COMPLETE_PERMISSIONS = ["app.consolidate", "app.approve"];

export const EVIDENCE_PRESERVATION_MESSAGE =
  "Market scoping evidence is permanently preserved once submitted, verified, or carried into a revision. Attach an additional supporting document instead.";

export const NON_ELIGIBILITY_DISCLAIMER =
  "Preliminary market participant only; this record does not determine or grant formal procurement eligibility under RA 12009.";

const FORBIDDEN_ELIGIBILITY_FIELDS = [
  "eligibleToBid",
  "isEligible",
  "isProcurementEligible",
  "procurementEligible",
  "procurementEligibilityGranted",
  "grantEligibility",
  "eligibilityStatus",
  "eligibility",
  "registrationStatus",
  "canBid",
  "accreditationStatus",
  "isAccredited",
  "accredited",
  "philgepsVerified",
  "philgepsStatus",
  "blacklisted",
  "isBlacklisted",
  "blacklistStatus",
  "bidderStatus",
];
const FORBIDDEN_ELIGIBILITY_FIELDS_LOWER = new Set(
  FORBIDDEN_ELIGIBILITY_FIELDS.map((f) => f.toLowerCase())
);

export const MARKET_SCOPING_METHOD_CATALOG = {
  rfi: {
    label: "Request for Information (RFI)",
    gppbActivity: "Price sourcing / technical information inquiry with suppliers",
  },
  canvassing: {
    label: "Price Canvassing / Quotations",
    gppbActivity: "Price sourcing for quotations or cost estimates",
  },
  historicalPrice: {
    label: "Historical Price Review",
    gppbActivity: "Review of prior awarded contracts / PhilGEPS historical awards",
  },
  catalogBenchmark: {
    label: "Published Catalog / Website Benchmark",
    gppbActivity: "Use of data from PhilGEPS, agency websites, or published price catalogs",
  },
  supplierConsultation: {
    label: "Supplier / Industry Consultation",
    gppbActivity: "Consultations with suppliers, contractors, consultants, or industry associations",
  },
  summitConference: {
    label: "Summits, Fora, or Conferences",
    gppbActivity: "Participation in industry summits, fora, or conferences",
  },
  philgepsData: {
    label: "PhilGEPS & Agency Website Data",
    gppbActivity: "Use of market data from PhilGEPS or procuring entity websites",
  },
  other: {
    label: "Other Market Scoping Activity",
    gppbActivity: "Other analogous market scoping activities (with explanation)",
  },
};

export const GPPB_MATRIX_PARAMETERS = [
  {
    key: "costEstimate",
    statusField: "costEstimateStatus",
    remarksField: "costEstimateRemarks",
    label: "Project Cost Estimate",
    description: "Whether the proposed cost estimate / ABC aligns with prevailing market prices.",
  },
  {
    key: "designSpec",
    statusField: "designSpecStatus",
    remarksField: "designSpecRemarks",
    label: "Project Design and Specification",
    description: "Whether available suppliers can meet the proposed design and specifications.",
  },
  {
    key: "technicalCriteria",
    statusField: "technicalCriteriaStatus",
    remarksField: "technicalCriteriaRemarks",
    label: "Technical Criteria",
    description: "Whether technical criteria support competition without undue restriction.",
  },
  {
    key: "deliveryLeadTime",
    statusField: "deliveryLeadTimeStatus",
    remarksField: "deliveryLeadTimeRemarks",
    label: "Delivery Lead Time",
    description: "Whether expected delivery timeframes and lead times are achievable in the market.",
  },
  {
    key: "storageWarehousing",
    statusField: "storageWarehousingStatus",
    remarksField: "storageWarehousingRemarks",
    label: "Storage and Warehousing Requirements",
    description: "Whether handling, storage, and warehousing requirements are feasible.",
  },
  {
    key: "identifiedRisks",
    statusField: "identifiedRisksStatus",
    remarksField: "identifiedRisksRemarks",
    label: "Identified Risk/s",
    description: "Whether supply, lead-time, spare-parts, or price-volatility risks have been addressed.",
  },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@,]+\.[a-z]{2,}$/i;

export function safeRecordState(row) {
  if (!row) return null;
  if (typeof row?.constructor?.getAttributes === "function" && typeof row?.get === "function") {
    return recordState(row);
  }
  if (typeof row?.toJSON === "function") return row.toJSON();
  return { ...row };
}

export function assertStudyEditable(study) {
  if (!study) throw workflowError("Market scoping study not found.", 404);
  if (!study.isLatestRevision) {
    throw workflowError("Historical superseded revisions are read-only.", 409);
  }
  if (!EDITABLE_STATUSES.has(study.status)) {
    throw workflowError(
      `Study ${study.referenceNo} is "${study.status}" and cannot be edited directly. Create a new revision for post-verification changes.`,
      409
    );
  }
}

function normalizeNumericInput(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^([+-]?)0[xbo]/i.test(trimmed)) return NaN;
    return Number(trimmed);
  }
  if (typeof value === "number") return value;
  return NaN;
}

export function nullablePositiveInt(value, label) {
  const n = normalizeNumericInput(value);
  if (n === null) return null;
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw workflowError(`${label} must be a positive integer.`, 400);
  }
  return n;
}

export function nullableNonNegativeInt(value, label) {
  const n = normalizeNumericInput(value);
  if (n === null) return null;
  if (!Number.isSafeInteger(n) || n < 0) {
    throw workflowError(`${label} must be a non-negative integer.`, 400);
  }
  return n;
}

export function optionalPositiveDecimal(value, label) {
  const n = normalizeNumericInput(value);
  if (n === null) return null;
  if (!Number.isFinite(n) || n <= 0) {
    throw workflowError(`${label} must be greater than zero.`, 400);
  }
  return n;
}

export function optionalPositiveMoney(value, label) {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) return null;
  if (typeof value !== "number" && typeof value !== "string") {
    throw workflowError(`${label} must be a valid decimal amount.`, 400);
  }
  let c;
  try {
    c = cents(value);
  } catch {
    throw workflowError(`${label} must be a valid decimal amount.`, 400);
  }
  if (c <= 0) throw workflowError(`${label} must be greater than zero.`, 400);
  return c / 100;
}

export function validateDateOnly(value, label) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) {
    throw workflowError(`${label} must be a valid YYYY-MM-DD date.`, 400);
  }
  const [, y, m, d] = match.map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw workflowError(`${label} must be a valid calendar date.`, 400);
  }
  return text;
}

export function validateHttpUrl(value, label) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.length > 512) {
    throw workflowError(`${label} must be at most 512 characters.`, 400);
  }
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw workflowError(`${label} must be a valid http:// or https:// URL.`, 400);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw workflowError(`${label} must use http:// or https://.`, 400);
  }
  return text;
}

export function validateEmail(value, label) {
  if (value === null || value === undefined || value === "") return null;
  const text = String(value).trim().toLowerCase();
  if (!text) return null;
  if (text.length > 190 || !EMAIL_PATTERN.test(text)) {
    throw workflowError(`${label} must be a valid email address.`, 400);
  }
  return text;
}

export function cleanOptionalText(value, label = "Text field") {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") {
    throw workflowError(`${label} must be a text string.`, 400);
  }
  const trimmed = value.trim();
  return trimmed || null;
}

export function cleanBoundedText(value, label, maxLength = 255) {
  const cleaned = cleanOptionalText(value, label);
  if (cleaned && cleaned.length > maxLength) {
    throw workflowError(`${label} must be at most ${maxLength} characters.`, 400);
  }
  return cleaned;
}

export function clampAuditSummary(text, maxLength = 255) {
  const s = String(text ?? "").trim();
  if (s.length <= maxLength) return s;
  return `${s.slice(0, maxLength - 3)}...`;
}

export function parseOptionalBoolean(value, label) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value;
  if (value === "true" || value === 1 || value === "1") return true;
  if (value === "false" || value === 0 || value === "0") return false;
  throw workflowError(`${label} must be a boolean value.`, 400);
}

// ── MS-04: Research Methodologies ────────────────────────────────────────────

export function normalizeMethodPayload(input, { existing = null } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Research method payload must be an object.", 400);
  }

  const methodType = Object.hasOwn(input, "methodType")
    ? input.methodType
    : existing?.methodType;
  if (!MARKET_SCOPING_METHOD_TYPES.includes(methodType)) {
    throw workflowError(
      `Invalid research methodType "${methodType}". Allowed: ${MARKET_SCOPING_METHOD_TYPES.join(", ")}.`,
      400
    );
  }

  const isConducted = Object.hasOwn(input, "isConducted")
    ? parseOptionalBoolean(input.isConducted, "isConducted") ?? false
    : Boolean(existing?.isConducted ?? false);

  const activityDate = Object.hasOwn(input, "activityDate")
    ? validateDateOnly(input.activityDate, "activityDate")
    : existing?.activityDate ?? null;

  const summary = Object.hasOwn(input, "summary")
    ? cleanOptionalText(input.summary, "summary")
    : existing?.summary ?? null;

  const limitationsNote = Object.hasOwn(input, "limitationsNote")
    ? cleanOptionalText(input.limitationsNote, "limitationsNote")
    : existing?.limitationsNote ?? null;

  const rawMeta = Object.hasOwn(input, "metadata")
    ? input.metadata
    : existing?.metadata ?? null;

  if (rawMeta !== null && (typeof rawMeta !== "object" || Array.isArray(rawMeta))) {
    throw workflowError("Method metadata must be a JSON object or null.", 400);
  }

  const meta = rawMeta ? { ...rawMeta } : {};
  if (meta.catalogUrl !== undefined) {
    meta.catalogUrl = validateHttpUrl(meta.catalogUrl, "catalogUrl");
  }
  if (meta.referenceUrl !== undefined) {
    meta.referenceUrl = validateHttpUrl(meta.referenceUrl, "referenceUrl");
  }
  if (meta.accessedDate !== undefined) {
    meta.accessedDate = validateDateOnly(meta.accessedDate, "accessedDate");
  }
  if (meta.publishedDate !== undefined) {
    meta.publishedDate = validateDateOnly(meta.publishedDate, "publishedDate");
  }
  if (meta.responseDeadline !== undefined) {
    meta.responseDeadline = validateDateOnly(meta.responseDeadline, "responseDeadline");
  }
  if (meta.recipientCount !== undefined) {
    meta.recipientCount = nullableNonNegativeInt(meta.recipientCount, "recipientCount");
  }
  if (meta.quotationsRequested !== undefined) {
    meta.quotationsRequested = nullableNonNegativeInt(
      meta.quotationsRequested,
      "quotationsRequested"
    );
  }
  if (meta.quotationsReceived !== undefined) {
    meta.quotationsReceived = nullableNonNegativeInt(
      meta.quotationsReceived,
      "quotationsReceived"
    );
  }
  if (meta.priorContractYear !== undefined && meta.priorContractYear !== null && String(meta.priorContractYear).trim() !== "") {
    const yr = normalizeNumericInput(meta.priorContractYear);
    if (!Number.isInteger(yr) || yr < 1990 || yr > 2100) {
      throw workflowError("priorContractYear must be a valid 4-digit year.", 400);
    }
    meta.priorContractYear = yr;
    const ageYears = new Date().getUTCFullYear() - yr;
    meta.historicalAgeYears = ageYears;
    meta.historicalAgeWarning = ageYears > 2;
  } else if (Object.hasOwn(meta, "priorContractYear")) {
    meta.priorContractYear = null;
    delete meta.historicalAgeYears;
    delete meta.historicalAgeWarning;
  }
  if (meta.priorUnitPrice !== undefined && meta.priorUnitPrice !== null && String(meta.priorUnitPrice).trim() !== "") {
    if (typeof meta.priorUnitPrice !== "number" && typeof meta.priorUnitPrice !== "string") {
      throw workflowError("priorUnitPrice must be a valid decimal amount.", 400);
    }
    let priceCents;
    try {
      priceCents = cents(meta.priorUnitPrice);
    } catch {
      throw workflowError("priorUnitPrice must be a valid decimal amount.", 400);
    }
    if (priceCents < 0) throw workflowError("priorUnitPrice cannot be negative.", 400);
    meta.priorUnitPrice = priceCents / 100;
  }

  if (
    methodType === "other" &&
    isConducted &&
    !summary &&
    !limitationsNote &&
    !cleanOptionalText(meta.otherMethodTitle)
  ) {
    throw workflowError(
      'Other market scoping activity requires a summary, limitationsNote, or metadata.otherMethodTitle when marked conducted.',
      400
    );
  }

  return {
    methodType,
    isConducted,
    activityDate,
    summary,
    limitationsNote,
    metadata: Object.keys(meta).length ? meta : null,
  };
}

// ── MS-05: Suppliers & Market Availability ───────────────────────────────────

export function assertNoEligibilityClaim(input) {
  if (!input || typeof input !== "object") return;
  for (const key of Object.keys(input)) {
    if (FORBIDDEN_ELIGIBILITY_FIELDS_LOWER.has(key.toLowerCase())) {
      throw workflowError(
        `Field "${key}" is not permitted. Market scoping suppliers track preliminary market participation only and cannot confer or alter formal procurement eligibility (RA 12009 Sec. 10).`,
        400
      );
    }
  }
}

export function normalizeSupplierPayload(input, { existing = null } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Supplier payload must be an object.", 400);
  }
  assertNoEligibilityClaim(input);

  const supplierName = Object.hasOwn(input, "supplierName")
    ? cleanBoundedText(input.supplierName, "supplierName", 255) ?? ""
    : String(existing?.supplierName ?? "").trim();

  if (!supplierName) {
    throw workflowError("supplierName is required.", 400);
  }

  const geographicScope = Object.hasOwn(input, "geographicScope")
    ? input.geographicScope ?? "local"
    : existing?.geographicScope ?? "local";
  if (!MARKET_SCOPING_GEO_SCOPES.includes(geographicScope)) {
    throw workflowError(
      `Invalid geographicScope "${geographicScope}". Allowed: ${MARKET_SCOPING_GEO_SCOPES.join(", ")}.`,
      400
    );
  }

  const researchStage = Object.hasOwn(input, "researchStage")
    ? input.researchStage ?? "identified"
    : existing?.researchStage ?? "identified";
  if (!MARKET_SCOPING_SUPPLIER_STAGES.includes(researchStage)) {
    throw workflowError(
      `Invalid researchStage "${researchStage}". Allowed: ${MARKET_SCOPING_SUPPLIER_STAGES.join(", ")}.`,
      400
    );
  }

  const linkedVendorId = Object.hasOwn(input, "linkedVendorId")
    ? nullablePositiveInt(input.linkedVendorId, "linkedVendorId")
    : existing?.linkedVendorId ?? null;

  const contactEmail = Object.hasOwn(input, "contactEmail")
    ? validateEmail(input.contactEmail, "contactEmail")
    : existing?.contactEmail ?? null;

  return {
    linkedVendorId,
    supplierName,
    contactPerson: Object.hasOwn(input, "contactPerson")
      ? cleanBoundedText(input.contactPerson, "contactPerson", 255)
      : existing?.contactPerson ?? null,
    contactEmail,
    contactPhone: Object.hasOwn(input, "contactPhone")
      ? cleanBoundedText(input.contactPhone, "contactPhone", 64)
      : existing?.contactPhone ?? null,
    address: Object.hasOwn(input, "address")
      ? cleanBoundedText(input.address, "address", 255)
      : existing?.address ?? null,
    geographicScope,
    researchStage,
    deliveryCapabilityNotes: Object.hasOwn(input, "deliveryCapabilityNotes")
      ? cleanOptionalText(input.deliveryCapabilityNotes, "deliveryCapabilityNotes")
      : existing?.deliveryCapabilityNotes ?? null,
    capacityNotes: Object.hasOwn(input, "capacityNotes")
      ? cleanOptionalText(input.capacityNotes, "capacityNotes")
      : existing?.capacityNotes ?? null,
    observations: Object.hasOwn(input, "observations")
      ? cleanOptionalText(input.observations, "observations")
      : existing?.observations ?? null,
  };
}

const STAGE_RANK = {
  identified: 0,
  contacted: 1,
  responded: 2,
  preliminarilyCapable: 3,
};

export function computeSupplierFunnel(suppliers = []) {
  let suppliersIdentifiedCount = 0;
  let suppliersContactedCount = 0;
  let suppliersRespondedCount = 0;
  let suppliersCapableCount = 0;

  const byStage = {
    identified: 0,
    contacted: 0,
    responded: 0,
    preliminarilyCapable: 0,
  };

  const byGeographicScope = {
    local: 0,
    regional: 0,
    national: 0,
    international: 0,
  };

  for (const supplier of suppliers) {
    const stage = supplier.researchStage ?? "identified";
    const rank = STAGE_RANK[stage] ?? 0;

    if (Object.hasOwn(byStage, stage)) byStage[stage] += 1;
    if (Object.hasOwn(byGeographicScope, supplier.geographicScope)) {
      byGeographicScope[supplier.geographicScope] += 1;
    }

    if (rank >= 0) suppliersIdentifiedCount += 1;
    if (rank >= 1) suppliersContactedCount += 1;
    if (rank >= 2) suppliersRespondedCount += 1;
    if (rank >= 3) suppliersCapableCount += 1;
  }

  return {
    suppliersIdentifiedCount,
    suppliersContactedCount,
    suppliersRespondedCount,
    suppliersCapableCount,
    byStage,
    byGeographicScope,
  };
}

export function normalizeMarketAvailabilityPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Market availability payload must be an object.", 400);
  }
  const updates = {};
  for (const boolField of [
    "localAvailability",
    "regionalAvailability",
    "nationalAvailability",
    "alternativeProductsAvailable",
  ]) {
    if (Object.hasOwn(input, boolField)) {
      updates[boolField] = parseOptionalBoolean(input[boolField], boolField);
    }
  }
  for (const textField of ["supplyLimitations", "marketObservations"]) {
    if (Object.hasOwn(input, textField)) {
      updates[textField] = cleanOptionalText(input[textField], textField);
    }
  }
  return updates;
}

// ── MS-06: Price Observations ────────────────────────────────────────────────

export function normalizeObservationPayload(
  input,
  { existing = null, actorId = null, referenceDate = new Date() } = {}
) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Price observation payload must be an object.", 400);
  }

  const sourceType = Object.hasOwn(input, "sourceType")
    ? input.sourceType ?? "canvass"
    : existing?.sourceType ?? "canvass";
  if (!MARKET_SCOPING_SOURCE_TYPES.includes(sourceType)) {
    throw workflowError(
      `Invalid sourceType "${sourceType}". Allowed: ${MARKET_SCOPING_SOURCE_TYPES.join(", ")}.`,
      400
    );
  }

  const observedDate = Object.hasOwn(input, "observedDate")
    ? validateDateOnly(input.observedDate, "observedDate")
    : existing?.observedDate ?? null;
  const validityDate = Object.hasOwn(input, "validityDate")
    ? validateDateOnly(input.validityDate, "validityDate")
    : existing?.validityDate ?? null;

  if (observedDate && validityDate && validityDate < observedDate) {
    throw workflowError("Observation validityDate cannot be earlier than observedDate.", 400);
  }

  const deliveryLeadDays = Object.hasOwn(input, "deliveryLeadDays")
    ? nullableNonNegativeInt(input.deliveryLeadDays, "deliveryLeadDays")
    : existing?.deliveryLeadDays ?? null;

  const isComparable = Object.hasOwn(input, "isComparable")
    ? parseOptionalBoolean(input.isComparable, "isComparable") ?? true
    : existing?.isComparable !== false;

  const nonComparableReason = Object.hasOwn(input, "nonComparableReason")
    ? cleanOptionalText(input.nonComparableReason, "nonComparableReason")
    : isComparable && existing?.isComparable === false
      ? null
      : existing?.nonComparableReason ?? null;

  if (!isComparable && !nonComparableReason) {
    throw workflowError(
      "Non-comparable price observations must include a non-empty nonComparableReason.",
      400
    );
  }

  const excludedFromAnalysis = Object.hasOwn(input, "excludedFromAnalysis")
    ? parseOptionalBoolean(input.excludedFromAnalysis, "excludedFromAnalysis") ?? false
    : Boolean(existing?.excludedFromAnalysis ?? false);

  const exclusionReason = Object.hasOwn(input, "exclusionReason")
    ? cleanOptionalText(input.exclusionReason, "exclusionReason")
    : !excludedFromAnalysis && existing?.excludedFromAnalysis
      ? null
      : existing?.exclusionReason ?? null;

  if (excludedFromAnalysis && !exclusionReason) {
    throw workflowError(
      "Excluded price observations must include a non-empty exclusionReason.",
      400
    );
  }

  const vatIncluded = Object.hasOwn(input, "vatIncluded")
    ? parseOptionalBoolean(input.vatIncluded, "vatIncluded") ?? true
    : existing?.vatIncluded !== false;

  const applyStandardVat = parseOptionalBoolean(input.applyStandardVat, "applyStandardVat") ?? false;

  const rawVatInput = Object.hasOwn(input, "vatAdjustment")
    ? input.vatAdjustment
    : Object.hasOwn(input, "vatAmount")
      ? input.vatAmount
      : vatIncluded || applyStandardVat
        ? 0
        : existing?.vatAmount ?? 0;

  const normalized = normalizeObservationPrice({
    unitPrice: Object.hasOwn(input, "unitPrice") ? input.unitPrice : existing?.unitPrice,
    quantity: Object.hasOwn(input, "quantity") ? input.quantity : existing?.quantity ?? 1,
    vatIncluded,
    vatAdjustment: rawVatInput,
    applyStandardVat,
    shippingCost: Object.hasOwn(input, "shippingCost")
      ? input.shippingCost
      : existing?.shippingCost ?? 0,
    installationCost: Object.hasOwn(input, "installationCost")
      ? input.installationCost
      : existing?.installationCost ?? 0,
    otherCosts: Object.hasOwn(input, "otherCosts")
      ? input.otherCosts
      : existing?.otherCosts ?? 0,
  });

  const warnings = evaluateObservationWarnings(
    {
      sourceType,
      observedDate,
      validityDate,
      isHistoricalWarning: Object.hasOwn(input, "isHistoricalWarning")
        ? parseOptionalBoolean(input.isHistoricalWarning, "isHistoricalWarning") ?? false
        : Boolean(existing?.isHistoricalWarning),
    },
    referenceDate
  );

  let excludedById = existing?.excludedById ?? null;
  let excludedAt = existing?.excludedAt ?? null;
  if (
    excludedFromAnalysis &&
    (!existing?.excludedFromAnalysis || exclusionReason !== (existing?.exclusionReason ?? null))
  ) {
    excludedById = actorId;
    excludedAt = new Date();
  } else if (!excludedFromAnalysis) {
    excludedById = null;
    excludedAt = null;
  }

  return {
    marketScopingItemId: Object.hasOwn(input, "marketScopingItemId")
      ? nullablePositiveInt(input.marketScopingItemId, "marketScopingItemId")
      : existing?.marketScopingItemId ?? null,
    marketScopingMethodId: Object.hasOwn(input, "marketScopingMethodId")
      ? nullablePositiveInt(input.marketScopingMethodId, "marketScopingMethodId")
      : existing?.marketScopingMethodId ?? null,
    marketScopingSupplierId: Object.hasOwn(input, "marketScopingSupplierId")
      ? nullablePositiveInt(input.marketScopingSupplierId, "marketScopingSupplierId")
      : existing?.marketScopingSupplierId ?? null,
    sourceType,
    sourceName: Object.hasOwn(input, "sourceName")
      ? cleanBoundedText(input.sourceName, "sourceName", 255)
      : existing?.sourceName ?? null,
    sourceReference: Object.hasOwn(input, "sourceReference")
      ? cleanBoundedText(input.sourceReference, "sourceReference", 255)
      : existing?.sourceReference ?? null,
    sourceUrl: Object.hasOwn(input, "sourceUrl")
      ? validateHttpUrl(input.sourceUrl, "sourceUrl")
      : existing?.sourceUrl ?? null,
    brandModel: Object.hasOwn(input, "brandModel")
      ? cleanBoundedText(input.brandModel, "brandModel", 255)
      : existing?.brandModel ?? null,
    specifications: Object.hasOwn(input, "specifications")
      ? cleanOptionalText(input.specifications, "specifications")
      : existing?.specifications ?? null,
    unit: Object.hasOwn(input, "unit")
      ? cleanBoundedText(input.unit, "unit", 64)
      : existing?.unit ?? null,
    quantity: normalized.originalQuantity,
    unitPrice: normalized.originalUnitPrice,
    vatIncluded: normalized.vatIncluded,
    vatAmount: normalized.vatAdjustmentApplied,
    shippingCost: normalized.shippingCost,
    installationCost: normalized.installationCost,
    otherCosts: normalized.otherCosts,
    totalNormalizedPrice: normalized.totalNormalizedPrice,
    normalizedUnitPrice: normalized.normalizedUnitPrice,
    observedDate,
    validityDate,
    warrantyTerms: Object.hasOwn(input, "warrantyTerms")
      ? cleanBoundedText(input.warrantyTerms, "warrantyTerms", 255)
      : existing?.warrantyTerms ?? null,
    deliveryLeadDays,
    isComparable,
    nonComparableReason,
    excludedFromAnalysis,
    exclusionReason,
    excludedById,
    excludedAt,
    isHistoricalWarning: warnings.isHistoricalWarning,
    remarks: Object.hasOwn(input, "remarks")
      ? cleanOptionalText(input.remarks, "remarks")
      : existing?.remarks ?? null,
  };
}

// ── MS-07: Evidence Preservation & Metadata ──────────────────────────────────

export function isEvidenceImmutableForStudy(
  study,
  evidenceLink,
  { currentVersionReviewCount = 0, crossRevisionRefCount = 0 } = {}
) {
  if (!study || !study.isLatestRevision) return true;
  if (!["draft", "inProgress"].includes(study.status)) return true;
  if (study.submittedAt != null) return true;
  if (currentVersionReviewCount > 0) return true;
  if (crossRevisionRefCount > 0) return true;
  if (evidenceLink) {
    if (evidenceLink.preservedOnRevision) return true;
    if (Number(evidenceLink.studyVersion ?? 1) < Number(study.version ?? 1)) return true;
  }
  return false;
}

export function normalizeEvidenceMetadata(input, { existing = null } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Evidence metadata payload must be an object.", 400);
  }
  const evidenceCategory = Object.hasOwn(input, "evidenceCategory")
    ? input.evidenceCategory ?? "other"
    : existing?.evidenceCategory ?? "other";
  if (!MARKET_SCOPING_EVIDENCE_CATEGORIES.includes(evidenceCategory)) {
    throw workflowError(
      `Invalid evidenceCategory "${evidenceCategory}". Allowed: ${MARKET_SCOPING_EVIDENCE_CATEGORIES.join(", ")}.`,
      400
    );
  }

  return {
    evidenceCategory,
    sourceName: Object.hasOwn(input, "sourceName")
      ? cleanBoundedText(input.sourceName, "sourceName", 255)
      : existing?.sourceName ?? null,
    obtainedDate: Object.hasOwn(input, "obtainedDate")
      ? validateDateOnly(input.obtainedDate, "obtainedDate")
      : existing?.obtainedDate ?? null,
    relatedSupplierId: Object.hasOwn(input, "relatedSupplierId")
      ? nullablePositiveInt(input.relatedSupplierId, "relatedSupplierId")
      : existing?.relatedSupplierId ?? null,
    relatedMethodId: Object.hasOwn(input, "relatedMethodId")
      ? nullablePositiveInt(input.relatedMethodId, "relatedMethodId")
      : existing?.relatedMethodId ?? null,
    description: Object.hasOwn(input, "description")
      ? cleanOptionalText(input.description, "description")
      : existing?.description ?? null,
  };
}

// ── MS-08: Technical Feasibility, GPPB Sec. 10.4 Matrix & Findings ───────────

const ASSESSMENT_FACT_TEXT_FIELDS = [
  "proposedSpecs",
  "marketAvailableSpecs",
  "alternativeSpecs",
  "compatibilityConcerns",
  "maintenanceRequirements",
  "warrantyConsiderations",
  "technicalLimitations",
  "observedFactsSummary",
];

const ASSESSMENT_CONCLUSION_TEXT_FIELDS = [
  "specAdjustmentRecommendations",
  "conclusionExplanation",
  "recommendations",
];

const ASSESSMENT_PROBLEM_FLAGS = [
  "tooRestrictive",
  "unavailableLocally",
  "requiresSpecializedInstallation",
  "incompatibleEquipment",
  "limitedSpareParts",
  "excessiveDeliveryPeriod",
];

const ASSESSMENT_CONCLUSION_BOOLEANS = [
  "isMarketAvailable",
  "sufficientSuppliers",
  "specsFeasible",
  "abcSupportedByEvidence",
  "deliveryOrSupplyRisksExist",
  "specAdjustmentsRecommended",
];

function flattenAssessmentInput(input) {
  const flat = { ...input };

  if (input.observedFacts && typeof input.observedFacts === "object" && !Array.isArray(input.observedFacts)) {
    Object.assign(flat, input.observedFacts);
    if (
      input.observedFacts.problemFlags &&
      typeof input.observedFacts.problemFlags === "object" &&
      !Array.isArray(input.observedFacts.problemFlags)
    ) {
      Object.assign(flat, input.observedFacts.problemFlags);
    }
  }

  if (
    input.officerConclusions &&
    typeof input.officerConclusions === "object" &&
    !Array.isArray(input.officerConclusions)
  ) {
    Object.assign(flat, input.officerConclusions);
  }

  if (input.gppbMatrix) {
    if (Array.isArray(input.gppbMatrix)) {
      for (const row of input.gppbMatrix) {
        const param = GPPB_MATRIX_PARAMETERS.find((p) => p.key === row?.key);
        if (!param) continue;
        if (Object.hasOwn(row, "status")) flat[param.statusField] = row.status;
        if (Object.hasOwn(row, "remarks")) flat[param.remarksField] = row.remarks;
      }
    } else if (typeof input.gppbMatrix === "object") {
      for (const param of GPPB_MATRIX_PARAMETERS) {
        const row = input.gppbMatrix[param.key];
        if (!row || typeof row !== "object") continue;
        if (Object.hasOwn(row, "status")) flat[param.statusField] = row.status;
        if (Object.hasOwn(row, "remarks")) flat[param.remarksField] = row.remarks;
      }
    }
  }

  return flat;
}

export function normalizeAssessmentPayload(input, { existing = null } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Assessment payload must be an object.", 400);
  }

  const flat = flattenAssessmentInput(input);
  const out = {};

  for (const field of [...ASSESSMENT_FACT_TEXT_FIELDS, ...ASSESSMENT_CONCLUSION_TEXT_FIELDS]) {
    if (Object.hasOwn(flat, field)) {
      out[field] = cleanOptionalText(flat[field], field);
    } else if (existing) {
      out[field] = existing[field] ?? null;
    }
  }

  if (Object.hasOwn(flat, "requiredFeaturesAvailable")) {
    out.requiredFeaturesAvailable = parseOptionalBoolean(
      flat.requiredFeaturesAvailable,
      "requiredFeaturesAvailable"
    );
  } else if (existing) {
    out.requiredFeaturesAvailable = existing.requiredFeaturesAvailable ?? null;
  }

  for (const flag of ASSESSMENT_PROBLEM_FLAGS) {
    if (Object.hasOwn(flat, flag)) {
      const parsed = parseOptionalBoolean(flat[flag], flag);
      out[flag] = parsed === null ? false : parsed;
    } else if (existing) {
      out[flag] = Boolean(existing[flag]);
    } else {
      out[flag] = false;
    }
  }

  for (const boolField of ASSESSMENT_CONCLUSION_BOOLEANS) {
    if (Object.hasOwn(flat, boolField)) {
      out[boolField] = parseOptionalBoolean(flat[boolField], boolField);
    } else if (existing) {
      out[boolField] = existing[boolField] ?? null;
    }
  }

  for (const param of GPPB_MATRIX_PARAMETERS) {
    if (Object.hasOwn(flat, param.statusField)) {
      const val = flat[param.statusField];
      if (val === null || val === undefined || val === "") {
        out[param.statusField] = null;
      } else {
        if (!MARKET_SCOPING_MATRIX_STATUSES.includes(val)) {
          throw workflowError(
            `${param.statusField} must be one of: ${MARKET_SCOPING_MATRIX_STATUSES.join(", ")}.`,
            400
          );
        }
        out[param.statusField] = val;
      }
    } else if (existing) {
      out[param.statusField] = existing[param.statusField] ?? null;
    }

    if (Object.hasOwn(flat, param.remarksField)) {
      out[param.remarksField] = cleanOptionalText(flat[param.remarksField], param.remarksField);
    } else if (existing) {
      out[param.remarksField] = existing[param.remarksField] ?? null;
    }
  }

  return out;
}

export function structureAssessment(assessment) {
  if (!assessment) return null;
  const plain = typeof assessment.toJSON === "function" ? assessment.toJSON() : { ...assessment };

  return {
    observedFacts: {
      proposedSpecs: plain.proposedSpecs ?? null,
      marketAvailableSpecs: plain.marketAvailableSpecs ?? null,
      requiredFeaturesAvailable: plain.requiredFeaturesAvailable ?? null,
      alternativeSpecs: plain.alternativeSpecs ?? null,
      compatibilityConcerns: plain.compatibilityConcerns ?? null,
      maintenanceRequirements: plain.maintenanceRequirements ?? null,
      warrantyConsiderations: plain.warrantyConsiderations ?? null,
      technicalLimitations: plain.technicalLimitations ?? null,
      observedFactsSummary: plain.observedFactsSummary ?? null,
      problemFlags: {
        tooRestrictive: Boolean(plain.tooRestrictive),
        unavailableLocally: Boolean(plain.unavailableLocally),
        requiresSpecializedInstallation: Boolean(plain.requiresSpecializedInstallation),
        incompatibleEquipment: Boolean(plain.incompatibleEquipment),
        limitedSpareParts: Boolean(plain.limitedSpareParts),
        excessiveDeliveryPeriod: Boolean(plain.excessiveDeliveryPeriod),
      },
    },
    gppbMatrix: GPPB_MATRIX_PARAMETERS.map((param) => ({
      key: param.key,
      label: param.label,
      description: param.description,
      citation: "GPPB Res. 03-2025 / IRR Sec. 10.4",
      status: plain[param.statusField] ?? null,
      remarks: plain[param.remarksField] ?? null,
    })),
    officerConclusions: {
      isMarketAvailable: plain.isMarketAvailable ?? null,
      sufficientSuppliers: plain.sufficientSuppliers ?? null,
      specsFeasible: plain.specsFeasible ?? null,
      abcSupportedByEvidence: plain.abcSupportedByEvidence ?? null,
      deliveryOrSupplyRisksExist: plain.deliveryOrSupplyRisksExist ?? null,
      specAdjustmentsRecommended: plain.specAdjustmentsRecommended ?? null,
      specAdjustmentRecommendations: plain.specAdjustmentRecommendations ?? null,
      conclusionExplanation: plain.conclusionExplanation ?? null,
      recommendations: plain.recommendations ?? null,
    },
  };
}

export function normalizeManualRiskPayload(input, { existing = null } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw workflowError("Risk payload must be an object.", 400);
  }

  const title = Object.hasOwn(input, "title")
    ? cleanBoundedText(input.title, "Risk title", 255) ?? ""
    : String(existing?.title ?? "").trim();
  if (!title) throw workflowError("Risk title is required.", 400);

  const severity = Object.hasOwn(input, "severity")
    ? input.severity ?? "medium"
    : existing?.severity ?? "medium";
  if (!MARKET_SCOPING_RISK_SEVERITIES.includes(severity)) {
    throw workflowError(
      `Invalid risk severity "${severity}". Allowed: ${MARKET_SCOPING_RISK_SEVERITIES.join(", ")}.`,
      400
    );
  }

  return {
    source: "manual",
    riskCode: Object.hasOwn(input, "riskCode")
      ? cleanBoundedText(input.riskCode, "riskCode", 64)
      : existing?.riskCode ?? null,
    title,
    severity,
    triggeringCondition: Object.hasOwn(input, "triggeringCondition")
      ? cleanOptionalText(input.triggeringCondition, "triggeringCondition")
      : existing?.triggeringCondition ?? null,
    evidenceSummary: Object.hasOwn(input, "evidenceSummary")
      ? cleanOptionalText(input.evidenceSummary, "evidenceSummary")
      : existing?.evidenceSummary ?? null,
    explanation: Object.hasOwn(input, "explanation")
      ? cleanOptionalText(input.explanation, "explanation")
      : existing?.explanation ?? null,
    suggestedAction: Object.hasOwn(input, "suggestedAction")
      ? cleanOptionalText(input.suggestedAction, "suggestedAction")
      : existing?.suggestedAction ?? null,
    acknowledgedByUser: Object.hasOwn(input, "acknowledgedByUser")
      ? parseOptionalBoolean(input.acknowledgedByUser, "acknowledgedByUser") ?? false
      : Boolean(existing?.acknowledgedByUser ?? false),
    mitigationNotes: Object.hasOwn(input, "mitigationNotes")
      ? cleanOptionalText(input.mitigationNotes, "mitigationNotes")
      : existing?.mitigationNotes ?? null,
  };
}

// ── MS-09: Submission Readiness & Workflow Validation ────────────────────────

export function validateAssessmentForSubmission(assessment) {
  if (!assessment) {
    throw workflowError(
      "Complete the technical feasibility assessment and GPPB Sec. 10.4 matrix before submitting.",
      400
    );
  }

  for (const param of GPPB_MATRIX_PARAMETERS) {
    const status = assessment[param.statusField];
    const remarks = cleanOptionalText(assessment[param.remarksField]);
    if (!MARKET_SCOPING_MATRIX_STATUSES.includes(status)) {
      throw workflowError(
        `GPPB Sec. 10.4 parameter "${param.label}" must be marked yes, no, or na before submitting.`,
        400
      );
    }
    if ((status === "no" || status === "na") && !remarks) {
      throw workflowError(
        `GPPB Sec. 10.4 parameter "${param.label}" is marked "${status}" and requires remarks explaining the finding.`,
        400
      );
    }
  }

  const hasObservedFacts = Boolean(
    cleanOptionalText(assessment.observedFactsSummary) ||
      cleanOptionalText(assessment.marketAvailableSpecs) ||
      cleanOptionalText(assessment.proposedSpecs)
  );
  if (!hasObservedFacts) {
    throw workflowError(
      "Document observed market facts (observedFactsSummary, marketAvailableSpecs, or proposedSpecs) before submitting.",
      400
    );
  }

  const hasAdverseFlag =
    assessment.isMarketAvailable === false ||
    assessment.sufficientSuppliers === false ||
    assessment.specsFeasible === false ||
    assessment.abcSupportedByEvidence === false ||
    assessment.deliveryOrSupplyRisksExist === true ||
    assessment.specAdjustmentsRecommended === true ||
    ASSESSMENT_PROBLEM_FLAGS.some((flag) => Boolean(assessment[flag]));

  const hasConclusionNarrative = Boolean(
    cleanOptionalText(assessment.conclusionExplanation) ||
      cleanOptionalText(assessment.recommendations) ||
      cleanOptionalText(assessment.specAdjustmentRecommendations)
  );

  if (hasAdverseFlag && !hasConclusionNarrative) {
    throw workflowError(
      "Adverse feasibility findings or spec adjustments require an officer conclusionExplanation or recommendations.",
      400
    );
  }

  if (!cleanOptionalText(assessment.conclusionExplanation) && !cleanOptionalText(assessment.recommendations)) {
    throw workflowError(
      "Document the officer conclusionExplanation or recommendations before submitting.",
      400
    );
  }
}

export function validateStudyForSubmission({
  study,
  methods = [],
  observations = [],
  assessment = null,
}) {
  if (!study?.title || !String(study.title).trim()) {
    throw workflowError("Study title is required before submitting.", 400);
  }

  const conductedMethods = (methods ?? []).filter((m) => Boolean(m.isConducted));
  if (conductedMethods.length === 0) {
    throw workflowError(
      "Record at least one conducted market scoping research methodology before submitting.",
      400
    );
  }

  const priceSummary = summarizeMarketScopingPrices(observations ?? [], study.proposedAbc ?? null);
  if (priceSummary.comparableObservationCount === 0) {
    const hasLimitedDataExplanation = Boolean(
      cleanOptionalText(study.marketObservations) ||
        cleanOptionalText(study.supplyLimitations) ||
        cleanOptionalText(assessment?.observedFactsSummary) ||
        cleanOptionalText(assessment?.conclusionExplanation) ||
        conductedMethods.some((m) => cleanOptionalText(m.limitationsNote))
    );
    if (!hasLimitedDataExplanation) {
      throw workflowError(
        "Record at least one comparable price observation or document an explanation for limited/unavailable market price data.",
        400
      );
    }
  }

  validateAssessmentForSubmission(assessment);

  return priceSummary;
}
