import { SystemSetting, SETTING_KEYS } from "../models/systemSettingModel.js";
import { difference } from "./financialCalculations.js";

export const MARKET_SCOPING_GATE_MODES = ["mandatory"];

export const DEFAULT_MARKET_SCOPING_POLICY = Object.freeze({
  gateMode: "mandatory",
  mandatoryThresholdAbc: 200_000,
  abcVarianceWarningPct: 15,
  highVariationWarningPct: 30,
  staleDataDays: 365,
  longLeadTimeDays: 90,
  // Advisory benchmark only — NEVER a hardcoded universal 3-quotation gate.
  minRecommendedObservations: 3,
  validityDays: 180,
});

const STATUS_PRIORITY = {
  completed: 7,
  verified: 6,
  submittedForVerification: 5,
  inProgress: 4,
  draft: 3,
  returnedForRevision: 2,
  archived: 1,
};

const toPositiveNumber = (value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
  return n;
};

export function parseMarketScopingPolicy(raw) {
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return { ...DEFAULT_MARKET_SCOPING_POLICY };
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return { ...DEFAULT_MARKET_SCOPING_POLICY };
  }

  return {
    gateMode: MARKET_SCOPING_GATE_MODES.includes(obj.gateMode)
      ? obj.gateMode
      : DEFAULT_MARKET_SCOPING_POLICY.gateMode,
    mandatoryThresholdAbc: toPositiveNumber(
      obj.mandatoryThresholdAbc,
      DEFAULT_MARKET_SCOPING_POLICY.mandatoryThresholdAbc,
      { min: 0, max: 1_000_000_000 }
    ),
    abcVarianceWarningPct: toPositiveNumber(
      obj.abcVarianceWarningPct,
      DEFAULT_MARKET_SCOPING_POLICY.abcVarianceWarningPct,
      { min: 1, max: 200 }
    ),
    highVariationWarningPct: toPositiveNumber(
      obj.highVariationWarningPct,
      DEFAULT_MARKET_SCOPING_POLICY.highVariationWarningPct,
      { min: 5, max: 500 }
    ),
    staleDataDays: Math.round(
      toPositiveNumber(obj.staleDataDays, DEFAULT_MARKET_SCOPING_POLICY.staleDataDays, {
        min: 30,
        max: 1825,
      })
    ),
    longLeadTimeDays: Math.round(
      toPositiveNumber(obj.longLeadTimeDays, DEFAULT_MARKET_SCOPING_POLICY.longLeadTimeDays, {
        min: 7,
        max: 730,
      })
    ),
    minRecommendedObservations: Math.round(
      toPositiveNumber(
        obj.minRecommendedObservations,
        DEFAULT_MARKET_SCOPING_POLICY.minRecommendedObservations,
        { min: 1, max: 20 }
      )
    ),
    validityDays: Math.round(
      toPositiveNumber(obj.validityDays, DEFAULT_MARKET_SCOPING_POLICY.validityDays, {
        min: 30,
        max: 730,
      })
    ),
  };
}

export async function loadMarketScopingPolicy({ transaction } = {}) {
  try {
    const row = await SystemSetting.findOne({
      where: { key: SETTING_KEYS.MARKET_SCOPING_POLICY },
      transaction,
    });
    if (!row) return { ...DEFAULT_MARKET_SCOPING_POLICY };
    return parseMarketScopingPolicy(row.value);
  } catch {
    return { ...DEFAULT_MARKET_SCOPING_POLICY };
  }
}

export function todayManilaDateOnly(now = new Date()) {
  const shifted = new Date(now.getTime() + 8 * 3_600_000);
  return shifted.toISOString().slice(0, 10);
}

export function isStudyExpired(study, now = new Date()) {
  if (!study?.validUntil) return false;
  const validUntilStr = String(study.validUntil).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntilStr)) return false;
  return validUntilStr < todayManilaDateOnly(now);
}

export function selectPrimaryStudyForAppEntry(studies = []) {
  const candidates = (studies ?? []).filter((s) => s && s.isLatestRevision !== false);
  if (!candidates.length) return null;

  return [...candidates].sort((a, b) => {
    const rankDiff = (STATUS_PRIORITY[b.status] ?? 0) - (STATUS_PRIORITY[a.status] ?? 0);
    if (rankDiff !== 0) return rankDiff;
    const verDiff = Number(b.version ?? 1) - Number(a.version ?? 1);
    if (verDiff !== 0) return verDiff;
    return Number(b.id ?? 0) - Number(a.id ?? 0);
  })[0];
}

export function summarizeMarketScopingForAppEntry(
  entry,
  linkedStudies = [],
  policy = DEFAULT_MARKET_SCOPING_POLICY,
  now = new Date()
) {
  const effectivePolicy = parseMarketScopingPolicy(policy);
  const latestStudies = (linkedStudies ?? []).filter(s => s && s.isLatestRevision !== false &&
    (!s.category || !entry?.category || s.category === entry.category) &&
    (!s.departmentId || !entry?.implementingUnitId || Number(s.departmentId) === Number(entry.implementingUnitId)) &&
    (!s.fiscalYear || !entry?.fiscalYear || Number(s.fiscalYear) === Number(entry.fiscalYear)));
  const primary = selectPrimaryStudyForAppEntry(latestStudies);

  if (!primary) {
    return {
      linked: false,
      readiness: "missing",
      studyCount: 0,
      studyId: null,
      referenceNo: null,
      version: null,
      title: null,
      status: null,
      validUntil: null,
      isExpired: false,
      comparableObservationCount: 0,
      minTotalPrice: null,
      medianTotalPrice: null,
      maxTotalPrice: null,
      averageTotalPrice: null,
      abcVsMedianDiff: null,
      abcVsMedianDiffPct: null,
      abcAboveMedianWarning: false,
      suppliersIdentifiedCount: 0,
      suppliersCapableCount: 0,
      verifiedAt: null,
      completedAt: null,
      warnings: [],
    };
  }

  const expired = isStudyExpired(primary, now);
  const isVerifiedOrCompleted = ["verified", "completed"].includes(primary.status);
  let readiness = "inProgress";
  if (isVerifiedOrCompleted && !expired) readiness = "ready";
  else if (isVerifiedOrCompleted && expired) readiness = "expired";
  else if (primary.status === "archived") readiness = "archived";

  const entryAbc = entry?.abc != null && entry.abc !== "" ? Number(entry.abc) : null;
  const medianTotal =
    primary.medianTotalPrice != null && primary.medianTotalPrice !== ""
      ? Number(primary.medianTotalPrice)
      : null;

  let abcVsMedianDiff = null;
  let abcVsMedianDiffPct = null;
  if (
    entryAbc !== null &&
    Number.isFinite(entryAbc) &&
    medianTotal !== null &&
    Number.isFinite(medianTotal)
  ) {
    abcVsMedianDiff = difference(entryAbc, medianTotal);
    if (medianTotal > 0) {
      abcVsMedianDiffPct = Number(((abcVsMedianDiff / medianTotal) * 100).toFixed(2));
    }
  } else if (primary.abcMedianDiff != null) {
    abcVsMedianDiff = Number(primary.abcMedianDiff);
    abcVsMedianDiffPct = primary.abcMedianDiffPct == null ? null : Number(primary.abcMedianDiffPct);
  }

  const abcAboveMedianWarning =
    abcVsMedianDiffPct !== null && abcVsMedianDiffPct > effectivePolicy.abcVarianceWarningPct;

  const comparableCount = Number(primary.comparableObservationCount ?? 0);
  const warnings = [];
  if (!isVerifiedOrCompleted) {
    warnings.push({
      code: "MARKET_SCOPING_NOT_VERIFIED",
      severity: "medium",
      message: `Linked market scoping study ${primary.referenceNo} is currently "${primary.status}" and has not yet been BAC-verified.`,
    });
  }
  if (expired) {
    warnings.push({
      code: "MARKET_SCOPING_EXPIRED",
      severity: "high",
      message: `Linked market scoping study ${primary.referenceNo} expired on ${primary.validUntil}. Create a new revision or update market observations.`,
    });
  }
  if (abcAboveMedianWarning) {
    warnings.push({
      code: "ABC_ABOVE_MARKET_MEDIAN",
      severity: "high",
      message: `Proposed APP ABC exceeds the market scoping median by ${abcVsMedianDiffPct}% (above ${effectivePolicy.abcVarianceWarningPct}% threshold).`,
    });
  }
  if (comparableCount < effectivePolicy.minRecommendedObservations) {
    warnings.push({
      code: "LIMITED_MARKET_DATA",
      severity: "low",
      message:
        comparableCount === 0
          ? "Linked study has no comparable price observations; verify that market limitations are documented."
          : `Linked study has ${comparableCount} comparable observation(s) (advisory benchmark: ${effectivePolicy.minRecommendedObservations}); confirm documented market context.`,
    });
  }

  return {
    linked: true,
    readiness,
    studyCount: latestStudies.length,
    studyId: primary.id,
    referenceNo: primary.referenceNo,
    version: Number(primary.version ?? 1),
    title: primary.title,
    status: primary.status,
    validUntil: primary.validUntil ?? null,
    isExpired: expired,
    comparableObservationCount: comparableCount,
    minTotalPrice: primary.minTotalPrice == null ? null : Number(primary.minTotalPrice),
    medianTotalPrice: medianTotal,
    maxTotalPrice: primary.maxTotalPrice == null ? null : Number(primary.maxTotalPrice),
    averageTotalPrice: primary.averageTotalPrice == null ? null : Number(primary.averageTotalPrice),
    abcVsMedianDiff,
    abcVsMedianDiffPct,
    abcAboveMedianWarning,
    suppliersIdentifiedCount: Number(primary.suppliersIdentifiedCount ?? 0),
    suppliersCapableCount: Number(primary.suppliersCapableCount ?? 0),
    verifiedAt: primary.verifiedAt ?? null,
    completedAt: primary.completedAt ?? null,
    warnings,
  };
}

/**
 * Require a reviewed checklist for every submission. Warning settings do not waive this rule.
 * Never imposes a hardcoded 3-quotation gate; warns cleanly and respects documented limitations.
 */
export function evaluateAppMarketScopingGate({
  entry,
  linkedStudies = [],
  policy = DEFAULT_MARKET_SCOPING_POLICY,
  now = new Date(),
}) {
  const effectivePolicy = parseMarketScopingPolicy(policy);
  const summary = summarizeMarketScopingForAppEntry(entry, linkedStudies, effectivePolicy, now);
  const warnings = [...summary.warnings];
  const entryAbc = Number(entry?.abc ?? 0);

  if (!summary.linked) {
    warnings.unshift({
      code: "MISSING_MARKET_SCOPING",
      severity: entryAbc >= effectivePolicy.mandatoryThresholdAbc ? "high" : "medium",
      message:
        "No Market Scoping study (RA 12009 Sec. 10) is linked to this PPMP/APP line. Link or prepare a study to substantiate market availability, technical feasibility, and ABC.",
    });
  }

  // Legacy threshold settings can affect warning severity, never waive the checklist.
  if (summary.readiness !== "ready") {
    let blockedReason;
    if (!summary.linked) {
      blockedReason =
        `RA 12009 Sec. 10 Market Scoping is required before submitting this PPMP/APP entry ` +
        `(ABC ₱${entryAbc.toLocaleString("en-PH")} / policy mode: ${effectivePolicy.gateMode}). ` +
        `Link a current verified or completed checklist for the same year, office and procurement category.`;
    } else if (summary.readiness === "expired") {
      blockedReason =
        `Linked Market Scoping study ${summary.referenceNo} expired on ${summary.validUntil}. ` +
        `Create a new revision and complete BAC verification before submitting this PPMP/APP entry.`;
    } else {
      blockedReason =
        `Linked Market Scoping study ${summary.referenceNo} is "${summary.status}". ` +
        `Complete BAC verification on the study before submitting this PPMP/APP entry.`;
    }

    return {
      allowed: false,
      code: "MARKET_SCOPING_REQUIRED",
      blockedReason,
      readiness: summary.readiness,
      summary,
      warnings,
      policy: effectivePolicy,
    };
  }

  return {
    allowed: true,
    code: null,
    blockedReason: null,
    readiness: summary.readiness,
    summary,
    warnings,
    policy: effectivePolicy,
  };
}
