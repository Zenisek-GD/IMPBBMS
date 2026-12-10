import { workflowError } from "./workflowSupport.js";
import { normalizeObservationPrice } from "./marketScopingCalculator.js";

/**
 * MS-13 Future Automation Architecture Contract — MarketResearchSourceAdapter
 *
 * Architectural boundaries (strictly enforced for any future adapter):
 *   1. Public, legally permissible data sources only (PhilGEPS Open Data, PS-DBM
 *      catalog, DTI SRP bulletins, DPWH CMPD, authorized public APIs). Never
 *      bypass authentication, paywalls, CAPTCHAs, robots.txt, or ToS.
 *   2. SSRF & domain allow-listing: only explicitly allow-listed HTTPS domains
 *      are permitted; localhost, private RFC1918, link-local, and cloud metadata
 *      IPs are unconditionally blocked.
 *   3. Human-in-the-loop grounding: imported items always enter as unverified
 *      draft observations (`isComparable: false` until officer review) with full
 *      `sourceUrl`, `observedDate`, and attribution metadata.
 *   4. Zero sealed-bid access, zero bidder eligibility determination, and zero
 *      LLM-fabricated prices.
 */

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|169\.254\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+|0\.0\.0\.0|\[::1\]|::1|.*\.local|.*\.internal)$/i;

export function assertAllowedSourceUrl(rawUrl, allowedDomains = []) {
  if (!rawUrl || typeof rawUrl !== "string") {
    throw workflowError("Source URL is required.", 400);
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw workflowError("Source URL must be a valid HTTPS URL.", 400);
  }
  if (parsed.protocol !== "https:") {
    throw workflowError("Automated market research adapters only permit https:// URLs.", 400);
  }
  const host = parsed.hostname.toLowerCase();
  if (PRIVATE_OR_LOCAL_HOST_RE.test(host)) {
    throw workflowError("Source URL points to a disallowed internal or local host.", 400);
  }
  if (Array.isArray(allowedDomains) && allowedDomains.length > 0) {
    const allowed = allowedDomains.some((domain) => {
      const clean = String(domain).toLowerCase().trim();
      return host === clean || host.endsWith(`.${clean}`);
    });
    if (!allowed) {
      throw workflowError(
        `Host "${host}" is not in the adapter's allow-listed public domains (${allowedDomains.join(", ")}).`,
        400
      );
    }
  }
  return parsed.toString();
}

export class MarketResearchSourceAdapter {
  constructor({
    sourceId,
    sourceName,
    description = "",
    legalBasis = "Public government/market reference data (RA 12009 Sec. 10)",
    allowedDomains = [],
    enabled = false,
  }) {
    if (!sourceId || !sourceName) {
      throw new Error("MarketResearchSourceAdapter requires sourceId and sourceName.");
    }
    this.sourceId = sourceId;
    this.sourceName = sourceName;
    this.description = description;
    this.legalBasis = legalBasis;
    this.allowedDomains = [...allowedDomains];
    this.enabled = Boolean(enabled);
    // Non-negotiable governance invariant: automated fetches always require human review
    this.requiresHumanReview = true;
  }

  getSourceAttribution() {
    return {
      sourceId: this.sourceId,
      sourceName: this.sourceName,
      description: this.description,
      legalBasis: this.legalBasis,
      allowedDomains: [...this.allowedDomains],
      enabled: this.enabled,
      requiresHumanReview: true,
    };
  }

  async healthCheck() {
    return {
      sourceId: this.sourceId,
      status: this.enabled ? "ready" : "planned_not_enabled",
      requiresHumanReview: true,
    };
  }

  async search(_query, _options = {}) {
    throw workflowError(
      `Automated market research adapter "${this.sourceId}" is planned for a future phase and is not enabled.`,
      501,
      { code: "AUTOMATION_NOT_ENABLED", sourceId: this.sourceId }
    );
  }

  async fetchProductDetail(_sourceRef, _options = {}) {
    throw workflowError(
      `Automated market research adapter "${this.sourceId}" is planned for a future phase and is not enabled.`,
      501,
      { code: "AUTOMATION_NOT_ENABLED", sourceId: this.sourceId }
    );
  }

  /**
   * Converts a raw public source record into a normalized, human-review-required
   * draft observation candidate ready for Market Scoping officer inspection.
   */
  normalizeToDraftObservation(rawItem, { accessedDate = new Date().toISOString().slice(0, 10) } = {}) {
    if (!rawItem || typeof rawItem !== "object") {
      throw workflowError("Raw source item payload is required.", 400);
    }
    const sourceUrl = assertAllowedSourceUrl(rawItem.sourceUrl, this.allowedDomains);
    const normalized = normalizeObservationPrice({
      unitPrice: rawItem.unitPrice,
      quantity: rawItem.quantity ?? 1,
      vatIncluded: rawItem.vatIncluded ?? true,
      vatAdjustment: rawItem.vatAdjustment ?? 0,
      shippingCost: rawItem.shippingCost ?? 0,
      installationCost: rawItem.installationCost ?? 0,
      otherCosts: rawItem.otherCosts ?? 0,
    });

    return {
      sourceType: "catalog",
      sourceName: `${this.sourceName}${rawItem.merchantName ? ` — ${rawItem.merchantName}` : ""}`,
      sourceReference: rawItem.sourceReference ?? null,
      sourceUrl,
      brandModel: rawItem.brandModel ?? rawItem.itemName ?? null,
      specifications: rawItem.specifications ?? null,
      unit: rawItem.unit ?? null,
      quantity: normalized.originalQuantity,
      unitPrice: normalized.originalUnitPrice,
      vatIncluded: normalized.vatIncluded,
      vatAmount: normalized.vatAdjustmentApplied,
      shippingCost: normalized.shippingCost,
      installationCost: normalized.installationCost,
      otherCosts: normalized.otherCosts,
      totalNormalizedPrice: normalized.totalNormalizedPrice,
      normalizedUnitPrice: normalized.normalizedUnitPrice,
      observedDate: rawItem.observedDate ?? accessedDate,
      // Always enters unverified/non-comparable until a municipal officer validates spec match
      isComparable: false,
      nonComparableReason:
        "Imported from public catalog adapter — pending officer verification of technical specification comparability.",
      requiresOfficerReview: true,
      adapterMetadata: {
        sourceId: this.sourceId,
        accessedDate,
        legalBasis: this.legalBasis,
      },
    };
  }
}

export class MarketResearchAdapterRegistry {
  constructor() {
    this._adapters = new Map();
  }

  register(adapter) {
    if (!(adapter instanceof MarketResearchSourceAdapter)) {
      throw new Error("Only MarketResearchSourceAdapter instances may be registered.");
    }
    this._adapters.set(adapter.sourceId, adapter);
    return this;
  }

  get(sourceId) {
    return this._adapters.get(sourceId) ?? null;
  }

  list() {
    return [...this._adapters.values()].map((a) => a.getSourceAttribution());
  }
}

export function createPlannedAdapterRegistry() {
  const registry = new MarketResearchAdapterRegistry();
  registry.register(
    new MarketResearchSourceAdapter({
      sourceId: "philgeps_open_data",
      sourceName: "PhilGEPS Open Data Portal",
      description: "Publicly published historical award notices and reference contract prices.",
      legalBasis: "RA 12009 Sec. 10 & Open Contracting transparency data",
      allowedDomains: ["philgeps.gov.ph", "notices.philgeps.gov.ph", "data.gov.ph"],
      enabled: false,
    })
  );
  registry.register(
    new MarketResearchSourceAdapter({
      sourceId: "ps_dbm_catalog",
      sourceName: "PS-DBM Common-Use Supplies & Equipment (CSE) Catalog",
      description: "Official Procurement Service – DBM published catalog unit prices.",
      legalBasis: "RA 12009 IRR Sec. 10 / PS-DBM Official Price List",
      allowedDomains: ["ps-philgeps.gov.ph"],
      enabled: false,
    })
  );
  registry.register(
    new MarketResearchSourceAdapter({
      sourceId: "dti_srp_bulletin",
      sourceName: "DTI Suggested Retail Price (SRP) Bulletins",
      description: "Published Department of Trade and Industry retail price guides.",
      legalBasis: "DTI Public Price Monitoring Bulletins",
      allowedDomains: ["dti.gov.ph"],
      enabled: false,
    })
  );
  registry.register(
    new MarketResearchSourceAdapter({
      sourceId: "dpwh_cmpd_reference",
      sourceName: "DPWH Construction Materials Price Data (CMPD)",
      description: "Regional construction materials reference pricing for infrastructure market scoping.",
      legalBasis: "DPWH Public Infrastructure Cost Reference",
      allowedDomains: ["dpwh.gov.ph"],
      enabled: false,
    })
  );
  return registry;
}
