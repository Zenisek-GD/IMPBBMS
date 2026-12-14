// Procurement monetary ceilings, transcribed from the Implementing Rules and
// Regulations of RA No. 12009 approved by the GPPB in February 2025:
// https://www.officialgazette.gov.ph/downloads/2025/02feb/20250210-IRR-RA-12009-FRM.pdf
//
// IMPORTANT: the ProcureNance design document quotes a ₱2,000,000 Small Value
// Procurement ceiling. That is the figure for National Government Agencies
// (Sec. 34.1). Sec. 34.2 sets a *separate, lower* table for LGUs by income
// classification — for a municipality it is ₱400,000 or ₱200,000. Since this
// system serves a municipal LGU, the Sec. 34.2 table is what governs.
//
// The GPPB is authorised to adjust these amounts, so they are computed from
// configuration rather than hardcoded at call sites.

// Sec. 34.2 — maximum ABC that may use Small Value Procurement, by LGU
// classification. Rows are income class, columns are LGU type.
const SVP_CEILING_BY_LGU = {
  province: { "1st": 2_000_000, "2nd": 2_000_000, "3rd": 2_000_000, "4th": 1_600_000, "5th": 1_200_000 },
  city: { "1st": 2_000_000, "2nd": 2_000_000, "3rd": 1_600_000, "4th": 1_200_000, "5th": 800_000 },
  municipality: { "1st": 400_000, "2nd": 400_000, "3rd": 400_000, "4th": 200_000, "5th": 200_000 },
};

// Sec. 34.2 — "For Barangays, 100,000." (no income-class breakdown).
const BARANGAY_SVP_CEILING = 100_000;

export const LGU_TYPES = ["province", "city", "municipality", "barangay"];
export const LGU_INCOME_CLASSES = ["1st", "2nd", "3rd", "4th", "5th"];

// Sec. 32.1 — Direct Acquisition is limited to an ABC not exceeding ₱200,000.
export const DIRECT_ACQUISITION_CEILING = 200_000;

// Sec. 34.3(b) and 50.3.2(c) — an SVP with an ABC of ₱200,000 or below need
// not be posted; above that, posting is required for three calendar days.
export const SVP_POSTING_EXEMPTION_CEILING = 200_000;

// Sec. 51.1 — a pre-bid conference is mandatory at an ABC of ₱3,000,000 or more
// for competitive selection modes.
export const MANDATORY_PREBID_CONFERENCE_FLOOR = 3_000_000;

export const configuredLimitFor = (method, lgu = {}, category = "all") => {
  const rows = (lgu.applicableLimits ?? []).filter((row) => row.procurementMethod === method && [category, "all"].includes(row.category));
  return rows.find((row) => row.category === category) ?? rows.find((row) => row.category === "all") ?? null;
};

export const svpCeilingFor = ({ lguType, incomeClass, applicableLimits }, category = "all") => {
  const override = configuredLimitFor("smallValueProcurement", { applicableLimits }, category);
  const configured = Number(override?.maximumAmount ?? Infinity);
  if (lguType === "barangay") return Math.min(configured, BARANGAY_SVP_CEILING);

  const row = SVP_CEILING_BY_LGU[lguType];
  if (!row) throw new Error(`Unknown LGU type: ${lguType}`);

  const ceiling = row[incomeClass];
  if (ceiling === undefined) throw new Error(`Unknown LGU income class: ${incomeClass}`);

  return Math.min(ceiling, configured);
};

// A price ceiling is necessary but insufficient. Unknown stock status is not evidence.
export function sourcingError(method, category, profile) {
  if (!["directAcquisition", "smallValueProcurement"].includes(method)) return null;
  if (category === "goods") {
    if (profile === "available") return "CSE available from PS-DBM. Refer to PS-DBM and review the procurement plan.";
    if (!["nonCse", "unavailable", "generalService"].includes(profile))
      return "Record the goods classification and PS-DBM availability before using this mode (IRR 32.1, 34.1).";
    return null;
  }
  if (method === "directAcquisition") return "Direct Acquisition excludes infrastructure and consulting projects (IRR 32.1).";
  return ["infrastructure", "consulting"].includes(category) ? null : "Confirm the procurement category first.";
}

export const suggestProcurementMode = (abc, lgu, category = "all", profile) => {
  const svp = "smallValueProcurement", direct = "directAcquisition";
  const reasons = Object.fromEntries([direct, svp].map(key => [key,
    sourcingError(key, category, profile) || procurementAmountError(abc, key, lgu, category)]));
  const alternatives = reasons[svp] ? ["competitiveBidding"] : [svp, "competitiveBidding"];
  const basis = { ineligible: reasons };
  if (!reasons[direct]) return {
    ...basis, suggested: direct, alternatives, requiresPosting: false, citation: "IRR Sec. 32.1?32.2",
    rationale: "Within the Direct Acquisition ceiling. Confirm APP coverage, a reputable source and the recorded PS-DBM classification before approval.",
  };
  if (!reasons[svp]) return {
    ...basis, suggested: svp, alternatives: ["competitiveBidding"],
    rationale: `${reasons[direct]} Eligible for SVP review within the LGU ceiling of PHP ${svpCeilingFor(lgu, category).toLocaleString()}. Invite at least three qualified sources. One quotation permits evaluation only.`,
    requiresPosting: abc > postingExemptionFor(lgu, category), citation: "IRR Sec. 34.1?34.3",
  };
  return {
    ...basis, suggested: "competitiveBidding", alternatives: [], requiresPosting: true,
    rationale: `${reasons[svp]} Review sourcing and the complete package with BAC before selecting a mode.`,
    citation: "IRR Sec. 32.1, 34.1?34.2, 50.3.1",
  };
};

export const requiresPrebidConference = (abc, lgu = {}, category = "all") => abc >= Number(configuredLimitFor("mandatoryPrebidConference", lgu, category)?.minimumAmount ?? MANDATORY_PREBID_CONFERENCE_FLOOR);
export const postingExemptionFor = (lgu = {}, category = "all") => {
  const rule = configuredLimitFor("postingExemption", lgu, category);
  return Math.min(SVP_POSTING_EXEMPTION_CEILING, Number(rule?.maximumAmount ?? Infinity));
};
export const procurementAmountError = (amount, method, lgu, category = "all") => {
  const rule = configuredLimitFor(method, lgu, category);
  const minimum = Number(rule?.minimumAmount ?? 0);
  if (method === "directAcquisition" && category !== "goods") return sourcingError(method, category);
  const maximum = Math.min(Number(rule?.maximumAmount ?? Infinity),
    method === "smallValueProcurement" ? svpCeilingFor(lgu, category)
      : method === "directAcquisition" ? DIRECT_ACQUISITION_CEILING : Infinity);
  if (Number(amount) <= 0) return "A positive ABC is required.";
  if (!Number.isFinite(Number(amount)) || Number(amount) < minimum || Number(amount) > maximum) {
    return `The procurement amount is outside the applicable limits for ${method}: minimum ${minimum.toLocaleString()}, maximum ${Number.isFinite(maximum) ? maximum.toLocaleString() : "no ceiling"}.`;
  }
  return null;
};

// ── How long an opportunity must stay open ───────────────────────────────────
// Sec. 50.3.1 — Competitive Bidding, Competitive Dialogue and Unsolicited Offer
// with Bid Matching are posted for seven (7) calendar days, on the PhilGEPS and
// the Procuring Entity's premises, starting on the date of advertisement.
//
// Sec. 50.3.2 — Limited Source Bidding is posted for at least three (3)
// calendar days.
//
// Sec. 34.3(b) — Small Value Procurement above ₱200,000 is posted for three (3)
// calendar days; at or below that amount it need not be posted at all.
//
// The single-source and direct modes have nothing to advertise, so they carry
// no period. Returning 0 for them means "no posting window to enforce", not
// "post for zero days".
const POSTING_DAYS_BY_MODE = {
  competitiveBidding: 7,
  competitiveDialogue: 7,
  unsolicitedOffer: 7,
  limitedSourceBidding: 3,
  smallValueProcurement: 3,
};

export const minimumPostingDays = (rfq) => {
  if (!rfq?.postingRequired) return 0;
  const modeKey = rfq.mode?.key ?? rfq.modeKey ?? null;
  return POSTING_DAYS_BY_MODE[modeKey] ?? 0;
};
