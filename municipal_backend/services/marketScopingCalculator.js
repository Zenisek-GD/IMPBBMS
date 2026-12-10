import { cents, difference } from "./financialCalculations.js";
import { workflowError } from "./workflowSupport.js";

function parseCalcBoolean(value, fieldLabel, defaultValue) {
  if (value === undefined || value === null || value === "") return defaultValue;
  if (typeof value === "boolean") return value;
  if (value === "true" || value === 1 || value === "1") return true;
  if (value === "false" || value === 0 || value === "0") return false;
  throw workflowError(`${fieldLabel} must be a boolean value.`, 400);
}

function clampDecimalPct(value) {
  if (value === null || value === undefined) return null;
  if (value > 999999.99) return 999999.99;
  if (value < -999999.99) return -999999.99;
  return value;
}

function parseQuantityScaled(value) {
  if (value === null || value === undefined || value === "") {
    throw workflowError("Observation quantity must be greater than zero.", 400);
  }
  if (typeof value !== "number" && typeof value !== "string") {
    throw workflowError("Observation quantity must be a finite number greater than zero.", 400);
  }
  const text = String(value).trim();
  if (!text) {
    throw workflowError("Observation quantity must be greater than zero.", 400);
  }
  const num = Number(text);
  if (!Number.isFinite(num) || num <= 0 || !/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/i.test(text)) {
    throw workflowError("Observation quantity must be a finite number greater than zero.", 400);
  }
  // Scale to 4 decimal places as BigInt to match DECIMAL(12,2..4) without IEEE-754 drift.
  const match = /^([+-]?)(\d+)(?:\.(\d*))?$/.exec(text);
  if (!match) {
    // Fallback for scientific notation
    const scaled = BigInt(Math.round(num * 10000));
    if (scaled <= 0n) {
      throw workflowError("Observation quantity must be greater than zero.", 400);
    }
    return scaled;
  }
  const [, sign, whole, frac = ""] = match;
  if (sign === "-") {
    throw workflowError("Observation quantity must be greater than zero.", 400);
  }
  const paddedFrac = (frac + "0000").slice(0, 4);
  const scaled = BigInt(whole + paddedFrac);
  if (scaled <= 0n) {
    throw workflowError("Observation quantity must be greater than zero.", 400);
  }
  return scaled;
}

function assertNonNegativeCents(value, fieldLabel) {
  if (value === null || value === undefined || value === "") return 0;
  let c;
  try {
    c = cents(value);
  } catch {
    throw workflowError(`${fieldLabel} must be a valid finite decimal amount.`, 400);
  }
  if (c < 0) {
    throw workflowError(`${fieldLabel} cannot be negative.`, 400);
  }
  return c;
}

function roundDivBigInt(numerator, denominator) {
  if (denominator <= 0n) {
    throw workflowError("Division by non-positive quantity is not allowed.", 400);
  }
  const half = denominator / 2n;
  return (numerator + half) / denominator;
}

/**
 * Normalizes a single price observation using centavo-safe integer arithmetic.
 * Formula:
 *   normalizedTotal = (unitPrice * quantity) + VATAdjustment + shipping + installation + otherCosts
 *   normalizedUnitPrice = normalizedTotal / quantity
 *
 * Preserves original quoted unitPrice & quantity.
 * Prevents double-counting VAT when vatIncluded is true.
 */
export function normalizeObservationPrice(observation) {
  if (!observation || typeof observation !== "object") {
    throw workflowError("Observation payload is required.", 400);
  }

  if (observation.unitPrice === null || observation.unitPrice === undefined || observation.unitPrice === "") {
    throw workflowError("Observation unitPrice is required.", 400);
  }

  const unitPriceCents = assertNonNegativeCents(observation.unitPrice, "unitPrice");
  const qtyScaled = parseQuantityScaled(observation.quantity); // quantity * 10000

  const vatIncluded = parseCalcBoolean(observation.vatIncluded, "vatIncluded", true);
  const rawVatInput = observation.vatAdjustment ?? observation.vatAmount;
  const hasExplicitVat = rawVatInput !== null && rawVatInput !== undefined && rawVatInput !== "";
  const vatAdjustmentCents = assertNonNegativeCents(hasExplicitVat ? rawVatInput : 0, "vatAdjustment");
  const applyStandardVat = parseCalcBoolean(observation.applyStandardVat, "applyStandardVat", false);

  if (vatIncluded && (vatAdjustmentCents > 0 || applyStandardVat)) {
    throw workflowError(
      "VAT double-counting prevented: vatAdjustment/vatAmount must be 0 and applyStandardVat cannot be enabled when vatIncluded is true.",
      400
    );
  }
  if (!vatIncluded && applyStandardVat && vatAdjustmentCents > 0) {
    throw workflowError(
      "Provide either an explicit vatAdjustment/vatAmount or applyStandardVat: true, not both.",
      400
    );
  }

  const shippingCents = assertNonNegativeCents(observation.shippingCost ?? 0, "shippingCost");
  const installationCents = assertNonNegativeCents(
    observation.installationCost ?? 0,
    "installationCost"
  );
  const otherCents = assertNonNegativeCents(observation.otherCosts ?? 0, "otherCosts");

  // baseTotalCents = round((unitPriceCents * qtyScaled) / 10000)
  const baseTotalCents = roundDivBigInt(BigInt(unitPriceCents) * qtyScaled, 10000n);
  const effectiveVatCents = vatIncluded
    ? 0
    : applyStandardVat
      ? Number(roundDivBigInt(baseTotalCents * 12n, 100n))
      : hasExplicitVat
        ? vatAdjustmentCents
        : 0;
  const totalNormalizedCents =
    baseTotalCents +
    BigInt(effectiveVatCents) +
    BigInt(shippingCents) +
    BigInt(installationCents) +
    BigInt(otherCents);

  // normalizedUnitPriceCents = round((totalNormalizedCents * 10000) / qtyScaled)
  const normalizedUnitPriceCents = roundDivBigInt(totalNormalizedCents * 10000n, qtyScaled);
  if (
    totalNormalizedCents > BigInt(Number.MAX_SAFE_INTEGER) ||
    normalizedUnitPriceCents > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw workflowError("Normalized price amount exceeds supported precision.", 400);
  }

  return {
    originalUnitPrice: Number(unitPriceCents) / 100,
    originalQuantity: Number(qtyScaled) / 10000,
    vatIncluded,
    vatAdjustmentApplied: Number(effectiveVatCents) / 100,
    shippingCost: Number(shippingCents) / 100,
    installationCost: Number(installationCents) / 100,
    otherCosts: Number(otherCents) / 100,
    totalNormalizedPrice: Number(totalNormalizedCents) / 100,
    normalizedUnitPrice: Number(normalizedUnitPriceCents) / 100,
    totalNormalizedCents: Number(totalNormalizedCents),
    normalizedUnitPriceCents: Number(normalizedUnitPriceCents),
  };
}

function computeStatsFromCents(centsValues) {
  if (!centsValues.length) {
    return {
      min: null,
      median: null,
      max: null,
      average: null,
      range: null,
      variationPct: null,
    };
  }
  const sorted = [...centsValues].sort((a, b) => a - b);
  const count = sorted.length;
  const minCents = sorted[0];
  const maxCents = sorted[count - 1];

  let medianCents;
  const mid = Math.floor(count / 2);
  if (count % 2 === 1) {
    medianCents = sorted[mid];
  } else {
    medianCents = Number(roundDivBigInt(BigInt(sorted[mid - 1]) + BigInt(sorted[mid]), 2n));
  }

  const sumCents = sorted.reduce((acc, v) => acc + BigInt(v), 0n);
  const avgCents = Number(roundDivBigInt(sumCents, BigInt(count)));
  const rangeCents = maxCents - minCents;
  const variationPct =
    minCents > 0 ? Number((((maxCents - minCents) / minCents) * 100).toFixed(2)) : null;

  return {
    min: minCents / 100,
    median: medianCents / 100,
    max: maxCents / 100,
    average: avgCents / 100,
    range: rangeCents / 100,
    variationPct,
  };
}

/**
 * Validates comparability/exclusion rules and computes summary statistics for both
 * normalizedTotal and normalizedUnitPrice across active comparable observations.
 */
export function summarizeMarketScopingPrices(observations = [], proposedAbc = null) {
  if (!Array.isArray(observations)) {
    throw workflowError("observations must be an array.", 400);
  }
  const normalizedRows = [];
  const activeComparable = [];
  let excludedObservationCount = 0;
  let nonComparableObservationCount = 0;

  for (const obs of observations) {
    if (!obs || typeof obs !== "object") {
      throw workflowError("Each price observation entry must be an object.", 400);
    }
    const isExcluded = parseCalcBoolean(obs.excludedFromAnalysis, "excludedFromAnalysis", false);
    const isComparable = parseCalcBoolean(obs.isComparable, "isComparable", true);

    if (isExcluded && (!obs.exclusionReason || !String(obs.exclusionReason).trim())) {
      throw workflowError("Excluded price observations must include a non-empty exclusionReason.", 400);
    }

    if (!isComparable && (!obs.nonComparableReason || !String(obs.nonComparableReason).trim())) {
      throw workflowError(
        "Non-comparable price observations must include a non-empty nonComparableReason.",
        400
      );
    }

    const normalized = normalizeObservationPrice(obs);
    normalizedRows.push({ observation: obs, normalized });

    if (isExcluded) {
      excludedObservationCount += 1;
      continue;
    }
    if (!isComparable) {
      nonComparableObservationCount += 1;
      continue;
    }

    activeComparable.push(normalized);
  }

  const totalStats = computeStatsFromCents(activeComparable.map((r) => r.totalNormalizedCents));
  const unitStats = computeStatsFromCents(activeComparable.map((r) => r.normalizedUnitPriceCents));

  let abcMedianDiff = null;
  let abcMedianDiffPct = null;
  if (proposedAbc != null && proposedAbc !== "") {
    const abcCents = assertNonNegativeCents(proposedAbc, "proposedAbc");
    if (totalStats.median != null) {
      const abcPesos = abcCents / 100;
      abcMedianDiff = difference(abcPesos, totalStats.median);
      if (totalStats.median > 0) {
        abcMedianDiffPct = Number(((abcMedianDiff / totalStats.median) * 100).toFixed(2));
      }
    }
  }

  const comparableObservationCount = activeComparable.length;
  const insufficientDataWarning = comparableObservationCount < 3;

  return {
    comparableObservationCount,
    excludedObservationCount,
    nonComparableObservationCount,
    insufficientDataWarning,
    minTotalPrice: totalStats.min,
    medianTotalPrice: totalStats.median,
    maxTotalPrice: totalStats.max,
    averageTotalPrice: totalStats.average,
    totalPriceRange: totalStats.range,
    priceVariationPct: totalStats.variationPct,
    minUnitPrice: unitStats.min,
    medianUnitPrice: unitStats.median,
    maxUnitPrice: unitStats.max,
    averageUnitPrice: unitStats.average,
    unitPriceRange: unitStats.range,
    unitPriceVariationPct: unitStats.variationPct,
    abcMedianDiff,
    abcMedianDiffPct,
    normalizedRows,
  };
}

function parseUtcDayMs(dateValue) {
  if (!dateValue) return null;
  if (dateValue instanceof Date && !Number.isNaN(dateValue.getTime())) {
    return Date.UTC(dateValue.getUTCFullYear(), dateValue.getUTCMonth(), dateValue.getUTCDate());
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(dateValue).trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return ms;
}

/**
 * Evaluates deterministic staleness, historical-data, and quotation-validity warnings
 * for a single observation.
 */
export function evaluateObservationWarnings(observation, referenceDate = new Date()) {
  const refMs = Date.UTC(
    referenceDate.getUTCFullYear(),
    referenceDate.getUTCMonth(),
    referenceDate.getUTCDate()
  );
  const observedMs = parseUtcDayMs(observation?.observedDate);
  const validityMs = parseUtcDayMs(observation?.validityDate);

  const daysSinceObserved =
    observedMs !== null ? Math.floor((refMs - observedMs) / 86_400_000) : null;
  const isExpiredQuote = validityMs !== null ? validityMs < refMs : false;
  const isHistoricalWarning =
    Boolean(observation?.isHistoricalWarning) ||
    observation?.sourceType === "historical" ||
    (daysSinceObserved !== null && daysSinceObserved > 365);

  return {
    isHistoricalWarning,
    isExpiredQuote,
    daysSinceObserved,
  };
}

/**
 * Computes full study-level and per-item price analysis, warnings, and summary columns
 * ready for persistence onto MarketScoping.
 */
export function computeStudyPriceAnalysis(
  study,
  observations = [],
  items = [],
  referenceDate = new Date()
) {
  const summary = summarizeMarketScopingPrices(observations, study?.proposedAbc ?? null);
  const activeObservations = observations.filter(
    (obs) => !obs.excludedFromAnalysis && obs.isComparable !== false
  );

  const perItemBreakdown = (items ?? []).map((item) => {
    const itemObs = observations.filter(
      (obs) => obs.marketScopingItemId != null && Number(obs.marketScopingItemId) === Number(item.id)
    );
    const itemSummary = summarizeMarketScopingPrices(itemObs, item.estimatedTotalCost ?? null);
    return {
      itemId: item.id,
      itemNo: item.itemNo,
      itemName: item.itemName,
      unit: item.unit ?? null,
      quantity: item.quantity == null ? null : Number(item.quantity),
      estimatedUnitCost: item.estimatedUnitCost == null ? null : Number(item.estimatedUnitCost),
      estimatedTotalCost: item.estimatedTotalCost == null ? null : Number(item.estimatedTotalCost),
      comparableObservationCount: itemSummary.comparableObservationCount,
      excludedObservationCount: itemSummary.excludedObservationCount,
      nonComparableObservationCount: itemSummary.nonComparableObservationCount,
      minTotalPrice: itemSummary.minTotalPrice,
      medianTotalPrice: itemSummary.medianTotalPrice,
      maxTotalPrice: itemSummary.maxTotalPrice,
      averageTotalPrice: itemSummary.averageTotalPrice,
      minUnitPrice: itemSummary.minUnitPrice,
      medianUnitPrice: itemSummary.medianUnitPrice,
      maxUnitPrice: itemSummary.maxUnitPrice,
      averageUnitPrice: itemSummary.averageUnitPrice,
      abcMedianDiff: itemSummary.abcMedianDiff,
      abcMedianDiffPct: itemSummary.abcMedianDiffPct,
      priceVariationPct: itemSummary.priceVariationPct,
    };
  });

  const warnings = [];
  if (summary.comparableObservationCount === 0) {
    warnings.push({
      code: "NO_COMPARABLE_OBSERVATIONS",
      severity: "high",
      message:
        "No active comparable price observations are recorded. Document limited market data or supply constraints.",
    });
  } else if (summary.insufficientDataWarning) {
    warnings.push({
      code: "LIMITED_MARKET_DATA",
      severity: "medium",
      message:
        "Fewer than 3 comparable price observations recorded. Document market participation context and limitations.",
    });
  }

  if (summary.priceVariationPct !== null && summary.priceVariationPct > 30) {
    warnings.push({
      code: "HIGH_PRICE_VARIATION",
      severity: "medium",
      message: `Comparable total prices vary by ${summary.priceVariationPct}% (above 30% threshold).`,
    });
  }

  if (summary.abcMedianDiffPct !== null && summary.abcMedianDiffPct > 15) {
    warnings.push({
      code: "ABC_ABOVE_MARKET_MEDIAN",
      severity: "high",
      message: `Proposed ABC exceeds the normalized market median by ${summary.abcMedianDiffPct}% (above 15% threshold).`,
    });
  }

  const hasHistoricalOrExpired = activeObservations.some((obs) => {
    const w = evaluateObservationWarnings(obs, referenceDate);
    return w.isHistoricalWarning || w.isExpiredQuote;
  });
  if (hasHistoricalOrExpired) {
    warnings.push({
      code: "STALE_OR_HISTORICAL_DATA",
      severity: "medium",
      message:
        "One or more comparable observations rely on historical prices, data older than 365 days, or expired quotes.",
    });
  }

  // Check unit and quantity-basis consistency within each comparable grouping
  const unitGroups = new Map();
  const quantityGroups = new Map();
  for (const obs of activeObservations) {
    const scopeKey = obs.marketScopingItemId != null ? `item:${obs.marketScopingItemId}` : "study";
    const unit = obs.unit ? String(obs.unit).trim().toLowerCase() : "";
    if (unit) {
      if (!unitGroups.has(scopeKey)) unitGroups.set(scopeKey, new Set());
      unitGroups.get(scopeKey).add(unit);
    }
    if (obs.quantity !== null && obs.quantity !== undefined && obs.quantity !== "") {
      const qtyNum = Number(obs.quantity);
      if (Number.isFinite(qtyNum) && qtyNum > 0) {
        if (!quantityGroups.has(scopeKey)) quantityGroups.set(scopeKey, new Set());
        quantityGroups.get(scopeKey).add(qtyNum.toFixed(4));
      }
    }
  }
  const hasUnitMismatch = [...unitGroups.values()].some((units) => units.size > 1);
  if (hasUnitMismatch) {
    warnings.push({
      code: "UNIT_BASIS_MISMATCH",
      severity: "medium",
      message:
        "Comparable observations within the same scope use differing units of measurement; verify unit basis or mark non-comparable.",
    });
  }
  const hasQuantityMismatch = [...quantityGroups.values()].some((qtys) => qtys.size > 1);
  if (hasQuantityMismatch) {
    warnings.push({
      code: "QUANTITY_BASIS_MISMATCH",
      severity: "medium",
      message:
        "Comparable observations within the same scope quote differing quantities; verify total-cost comparability or mark non-comparable.",
    });
  }

  const studySummaryFields = {
    comparableObservationCount: summary.comparableObservationCount,
    minTotalPrice: summary.minTotalPrice,
    medianTotalPrice: summary.medianTotalPrice,
    maxTotalPrice: summary.maxTotalPrice,
    averageTotalPrice: summary.averageTotalPrice,
    minUnitPrice: summary.minUnitPrice,
    medianUnitPrice: summary.medianUnitPrice,
    maxUnitPrice: summary.maxUnitPrice,
    averageUnitPrice: summary.averageUnitPrice,
    abcMedianDiff: summary.abcMedianDiff,
    abcMedianDiffPct: clampDecimalPct(summary.abcMedianDiffPct),
    priceVariationPct: clampDecimalPct(summary.priceVariationPct),
  };

  return {
    ...summary,
    perItemBreakdown,
    warnings,
    studySummaryFields,
  };
}
