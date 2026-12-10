import {
  svpCeilingFor,
  minimumPostingDays,
  requiresPrebidConference,
  postingExemptionFor,
  configuredLimitFor,
  DIRECT_ACQUISITION_CEILING,
  MANDATORY_PREBID_CONFERENCE_FLOOR,
} from "./procurementThresholds.js";
import { sumMoney, difference } from "./financialCalculations.js";
import { liquidatedDamagesFor } from "./deductions.js";
import {
  DEFAULT_MARKET_SCOPING_POLICY,
  parseMarketScopingPolicy,
  isStudyExpired,
  selectPrimaryStudyForAppEntry,
} from "./marketScopingPolicy.js";
import { GPPB_MATRIX_PARAMETERS } from "./marketScopingService.js";

// ── DETERMINISTIC PROCUREMENT & REVERSION RISK ENGINE ────────────────────────
// Pure, repeatable server-side forensics over live municipal records.
//
// Design principles:
//   1. Zero LLM arithmetic — every threshold, peso total, statutory day
//      estimate, and liquidated-damages figure is computed deterministically
//      from RA 12009 / LGC rules in procurementThresholds.js and deductions.js.
//   2. Strict sealed-bid isolation — bid pricing checks ONLY inspect bids where
//      parent Rfq.status is opened/evaluated/awarded AND financialSealed === false.
//   3. Honest thin-data handling — statistical concentration checks require at
//      least MIN_AWARDS_FOR_CONCENTRATION awards rather than flagging noise.
//   4. Full coverage — evaluates both unfinished APP lines AND unprogrammed
//      enacted appropriations, item-aware splitting, post-opening competition,
//      and live operational compliance bottlenecks (protests, failed biddings,
//      stalled PRs, delayed contracts, EPA award holds).

const DAY_MS = 86_400_000;
const MANILA_OFFSET_MS = 8 * 3_600_000;

const SPLITTING_WINDOW_DAYS = 30;
const REVERSION_MEDIUM_BUFFER_DAYS = 14;
const MIN_AWARDS_FOR_CONCENTRATION = 3;
const STALLED_PR_MEDIUM_DAYS = 14;
const STALLED_PR_HIGH_DAYS = 30;
const MIN_UNPROGRAMMED_MATERIAL_AMOUNT = 10_000;
const MIN_PS_UNOBLIGATED_ALERT = 50_000;

const POST_OPENING_RFQ_STATUSES = new Set(["opened", "evaluated", "awarded"]);
const LOW_COMPLEXITY_MODES = new Set(["smallValueProcurement", "directAcquisition", "directContracting", "shopping"]);
const COMPETITIVE_MODES = new Set(["competitiveBidding", "competitiveDialogue", "limitedSourceBidding"]);
const ACTIVE_PR_ROUTING_STATES = new Set([
  "pendingDepartmentHeadEndorsement",
  "pendingCashCertification",
  "pendingMayorApproval",
  "pendingBudgetCertification",
  "pendingAccountantObligation",
  "pendingModeDetermination",
]);

const ITEM_STOP_WORDS = new Set([
  "and", "for", "the", "with", "of", "to", "in", "on", "per", "unit", "units",
  "pcs", "piece", "pieces", "lot", "lots", "set", "sets", "box", "boxes",
  "pack", "packs", "supply", "delivery", "purchase", "procurement", "municipal",
  "office", "various", "assorted", "general", "item", "items",
]);

const num = (value) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const plain = (row) => (row && typeof row.get === "function" ? row.get({ plain: true }) : row);

const toTimestamp = (value) => {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
};

const sortChronologically = (rows, datePicker) =>
  [...rows].sort((a, b) => {
    const ta = toTimestamp(datePicker(a)) ?? 0;
    const tb = toTimestamp(datePicker(b)) ?? 0;
    return ta - tb || (num(a.id) - num(b.id));
  });

const extractItemTokens = (text) => {
  const raw = String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/);
  const out = new Set();
  for (const w of raw) {
    if (w.length < 3 || ITEM_STOP_WORDS.has(w) || /^\d+$/.test(w)) continue;
    out.add(w.endsWith("s") && w.length > 4 ? w.slice(0, -1) : w);
  }
  return out;
};

// Matches appropriationController.js so DSS and Budget Monitor never disagree on
// how many calendar days remain in the selected fiscal year (Asia/Manila UTC+8).
export const daysUntilFiscalYearEnd = (fiscalYear, now = new Date()) => {
  if (fiscalYear === null || fiscalYear === undefined || fiscalYear === "all") return null;
  const year = Number(fiscalYear);
  if (!Number.isInteger(year)) return null;
  const yearEndUtc = Date.UTC(year + 1, 0, 1) - MANILA_OFFSET_MS;
  return Math.max(0, Math.ceil((yearEndUtc - now.getTime()) / DAY_MS));
};

export const fiscalYearTimeline = (fiscalYear, now = new Date()) => {
  if (fiscalYear === null || fiscalYear === undefined || fiscalYear === "all") {
    return {
      fiscalYear: "all",
      status: "all",
      daysToYearEnd: null,
      daysElapsed: null,
      totalDaysInYear: null,
      progressPct: null,
    };
  }
  const year = Number(fiscalYear);
  if (!Number.isInteger(year)) {
    return {
      fiscalYear: String(fiscalYear),
      status: "all",
      daysToYearEnd: null,
      daysElapsed: null,
      totalDaysInYear: null,
      progressPct: null,
    };
  }

  const yearStartUtc = Date.UTC(year, 0, 1) - MANILA_OFFSET_MS;
  const yearEndUtc = Date.UTC(year + 1, 0, 1) - MANILA_OFFSET_MS;
  const totalDaysInYear = Math.round((yearEndUtc - yearStartUtc) / DAY_MS);
  const nowMs = now.getTime();

  if (nowMs >= yearEndUtc) {
    return {
      fiscalYear: year,
      status: "past",
      daysToYearEnd: 0,
      daysElapsed: totalDaysInYear,
      totalDaysInYear,
      progressPct: 100,
    };
  }
  if (nowMs < yearStartUtc) {
    return {
      fiscalYear: year,
      status: "future",
      daysToYearEnd: Math.ceil((yearEndUtc - nowMs) / DAY_MS),
      daysElapsed: 0,
      totalDaysInYear,
      progressPct: 0,
    };
  }

  const daysToYearEnd = Math.max(0, Math.ceil((yearEndUtc - nowMs) / DAY_MS));
  const daysElapsed = Math.min(totalDaysInYear, Math.max(0, Math.floor((nowMs - yearStartUtc) / DAY_MS)));
  const progressPct = Number(((daysElapsed / totalDaysInYear) * 100).toFixed(1));
  return {
    fiscalYear: year,
    status: "active",
    daysToYearEnd,
    daysElapsed,
    totalDaysInYear,
    progressPct,
  };
};

const resolveSvpCeiling = (lgu = {}) => {
  try {
    return svpCeilingFor({
      lguType: lgu.lguType ?? "municipality",
      incomeClass: lgu.incomeClass ?? "2nd",
      applicableLimits: lgu.applicableLimits ?? [],
    });
  } catch {
    return 400_000;
  }
};

export const resolveLguThresholds = (lgu = {}) => {
  const svpCeiling = resolveSvpCeiling(lgu);
  const directRule = configuredLimitFor("directAcquisition", lgu, "all");
  const directAcquisitionCeiling = directRule
    ? directRule.maximumAmount == null
      ? Infinity
      : Number(directRule.maximumAmount)
    : DIRECT_ACQUISITION_CEILING;
  const postingExemptionCeiling = postingExemptionFor(lgu, "all");
  const prebidRule = configuredLimitFor("mandatoryPrebidConference", lgu, "all");
  const prebidFloor = Number(prebidRule?.minimumAmount ?? MANDATORY_PREBID_CONFERENCE_FLOOR);
  const capitalizationThreshold = Number(lgu.capitalizationThreshold ?? 50_000);

  return {
    lguType: lgu.lguType ?? "municipality",
    incomeClass: lgu.incomeClass ?? "2nd",
    svpCeiling,
    directAcquisitionCeiling,
    postingExemptionCeiling,
    prebidFloor,
    capitalizationThreshold,
  };
};

const estimateStageRemainingDays = ({ entry, latestPr, latestRfq, lgu, now }) => {
  const abc = num(entry.abc);
  const modeKey = latestRfq?.mode?.key ?? latestPr?.procurementMode?.key ?? entry.procurementMode ?? "competitiveBidding";
  const category = String(latestRfq?.category ?? entry.category ?? "goods").toLowerCase();
  const lowComplexity = LOW_COMPLEXITY_MODES.has(modeKey);

  const postingExemption = postingExemptionFor(lgu, category);
  const postingRequired =
    latestRfq?.postingRequired !== undefined
      ? Boolean(latestRfq.postingRequired)
      : modeKey === "smallValueProcurement"
        ? abc > postingExemption
        : !["directAcquisition", "directContracting"].includes(modeKey);

  const postingDays = minimumPostingDays({ postingRequired, modeKey });
  const prebidMandatory = !lowComplexity && requiresPrebidConference(abc, lgu, category);
  const prebidBuffer = prebidMandatory ? 12 : 0; // IRR Sec. 51.1: >= 12 calendar days before deadline
  const evalPostQualAward = lowComplexity ? 7 : 15; // Opening + evaluation + post-qualification + NOA

  if (latestRfq) {
    const expectedMs = toTimestamp(latestRfq.expectedAwardAt);
    const scheduledDays =
      expectedMs && expectedMs > now.getTime()
        ? Math.ceil((expectedMs - now.getTime()) / DAY_MS)
        : 0;

    if (latestRfq.status === "evaluated") {
      return { days: Math.max(5, scheduledDays), stageLabel: "Post-qualification & award" };
    }
    if (latestRfq.status === "opened") {
      return {
        days: Math.max(lowComplexity ? 5 : 10, scheduledDays),
        stageLabel: "Bid evaluation & post-qualification",
      };
    }
    if (latestRfq.status === "closed") {
      return {
        days: Math.max(lowComplexity ? 6 : 12, scheduledDays),
        stageLabel: "Bid opening through award",
      };
    }
    if (latestRfq.status === "published") {
      const closeMs = toTimestamp(latestRfq.closingDate);
      const daysToClose =
        closeMs && closeMs > now.getTime()
          ? Math.ceil((closeMs - now.getTime()) / DAY_MS)
          : 1;
      return {
        days: Math.max(daysToClose + evalPostQualAward, scheduledDays),
        stageLabel: "Published solicitation to award",
      };
    }
    // Draft solicitation
    return {
      days: Math.max(postingDays + prebidBuffer + evalPostQualAward, scheduledDays),
      stageLabel: "Draft solicitation (not yet published)",
    };
  }

  if (latestPr) {
    const routingDays = latestPr.status === "approved" ? 2 : 5;
    return {
      days: routingDays + postingDays + prebidBuffer + evalPostQualAward,
      stageLabel:
        latestPr.status === "approved"
          ? "Approved PR awaiting solicitation"
          : `PR in routing (${latestPr.status})`,
    };
  }

  // Unstarted APP entry: PR prep + 5-officer LGC Sec. 344 certifications (~7 days) + bidding cycle
  return {
    days: 7 + postingDays + prebidBuffer + evalPostQualAward,
    stageLabel: "Unstarted APP line (no PR yet)",
  };
};

// ── 1. Year-End Reversion Feasibility (APP Lines + Unprogrammed Appropriations) ─
export const detectReversionFeasibilityRisks = ({
  fiscalYear,
  entries = [],
  prs = [],
  rfqs = [],
  awards = [],
  contracts = [],
  obligations = [],
  ledgerLines = [],
  lgu = {},
  now = new Date(),
}) => {
  const timeline = fiscalYearTimeline(fiscalYear, now);
  if (timeline.daysToYearEnd === null || timeline.status === "future") return [];
  const daysToYearEnd = timeline.daysToYearEnd;
  const isPastYear = timeline.status === "past";

  const plainEntries = entries.map(plain);
  const plainPrs = sortChronologically(prs.map(plain), (p) => p.submittedAt ?? p.createdAt);
  const plainRfqs = sortChronologically(rfqs.map(plain), (r) => r.createdAt ?? r.publishDate);
  const plainAwards = awards.map(plain);
  const plainContracts = contracts.map(plain);
  const plainObligations = obligations.map(plain);
  const plainLedgerLines = ledgerLines.map(plain);

  const thresholds = resolveLguThresholds(lgu);

  const awardedRfqIds = new Set(
    plainAwards
      .filter((a) => ["issued", "accepted"].includes(a.status))
      .map((a) => Number(a.rfqId))
  );
  const completedAwardIds = new Set(
    plainContracts
      .filter((c) => ["active", "completed"].includes(c.status))
      .map((c) => Number(c.awardId))
  );
  for (const award of plainAwards) {
    if (completedAwardIds.has(Number(award.id))) awardedRfqIds.add(Number(award.rfqId));
  }

  const obligatedPrIds = new Set(
    plainObligations
      .filter((o) => o.status === "obligated" && o.prHeaderId)
      .map((o) => Number(o.prHeaderId))
  );

  const findings = [];

  // Part A: Unfinished approved Final APP entries
  for (const entry of plainEntries) {
    if (!["approved", "locked"].includes(entry.status)) continue;
    // Indicative APP entries support budget proposals or pre-enactment EPA; they
    // are not yet charged to an enacted appropriation.
    if (entry.planCycle === "indicative") continue;

    const entryPrs = plainPrs.filter((p) => Number(p.appEntryId) === Number(entry.id) && p.status !== "returned");
    const prIds = new Set(entryPrs.map((p) => Number(p.id)));
    const entryRfqs = plainRfqs.filter(
      (r) =>
        (Number(r.appEntryId) === Number(entry.id) || prIds.has(Number(r.prHeaderId))) &&
        !["cancelled", "failed"].includes(r.status)
    );

    // Already awarded or contracted — no longer exposed to procurement-timeline reversion
    if (entryRfqs.some((r) => r.status === "awarded" || awardedRfqIds.has(Number(r.id)))) continue;

    const latestPr = entryPrs.at(-1) ?? null;
    const latestRfq = entryRfqs.at(-1) ?? null;
    const { days: estimatedRemainingDays, stageLabel } = estimateStageRemainingDays({
      entry,
      latestPr,
      latestRfq,
      lgu,
      now,
    });

    const slackDays = daysToYearEnd - estimatedRemainingDays;
    if (!isPastYear && slackDays > REVERSION_MEDIUM_BUFFER_DAYS) continue;

    const expenseClass = entry.appropriation?.expenseClass ?? null;
    const restricted = Boolean(entry.appropriation?.fund && entry.appropriation.fund !== "generalFund");
    const revertsAtYearEnd = !restricted && expenseClass !== "capitalOutlay" && entry.appropriation?.type !== "continuing";
    const alreadyObligated =
      Boolean(latestPr?.fundsReservedAt) || (latestPr ? obligatedPrIds.has(Number(latestPr.id)) : false);
    const severity =
      isPastYear || slackDays < 0
        ? revertsAtYearEnd && !alreadyObligated
          ? "high"
          : "medium"
        : "medium";
    const departmentCode = entry.implementingUnit?.code ?? "UNASSIGNED";
    const departmentName = entry.implementingUnit?.name ?? "Unassigned Office";

    const summary = restricted
      ? `${entry.projectTitle} (${stageLabel}) needs year-end review under the applicable funding terms. Preserve valid commitments and fund restrictions.`
      : isPastYear
      ? revertsAtYearEnd
        ? `${entry.projectTitle} (${stageLabel}) remained unawarded after FY ${fiscalYear} closed. Reconcile valid commitments and check the recorded year-end reversion under LGC Sec. 322.`
        : `${entry.projectTitle} (${stageLabel}) remained unawarded after FY ${fiscalYear} closed; Capital Outlay carries forward only as a continuing appropriation.`
      : revertsAtYearEnd
        ? alreadyObligated
          ? `${entry.projectTitle} (${stageLabel}) has an active obligation and needs about ${estimatedRemainingDays} statutory days with ${daysToYearEnd} day(s) left in FY ${fiscalYear}. Review execution and preserve valid unpaid obligations.`
          : `${entry.projectTitle} (${stageLabel}) requires ~${estimatedRemainingDays} statutory days with only ${daysToYearEnd} day(s) left in FY ${fiscalYear}; unobligated funds revert to the General Fund at year-end.`
        : `${entry.projectTitle} (${stageLabel}) requires ~${estimatedRemainingDays} statutory days with ${daysToYearEnd} day(s) left in FY ${fiscalYear}; Capital Outlay remains a continuing appropriation but faces execution rollover delay.`;

    findings.push({
      id: `reversion:app:${entry.id}`,
      type: "reversionFeasibility",
      severity,
      appEntryId: entry.id,
      departmentCode,
      departmentName,
      title: entry.projectTitle,
      abc: num(entry.abc),
      expenseClass: expenseClass ?? "unspecified",
      revertsAtYearEnd,
      alreadyObligated,
      stageLabel,
      daysToYearEnd,
      estimatedRemainingDays,
      slackDays,
      ruleRef: "LGC Sec. 322 / RA 12009 IRR Sec. 50.3",
      summary,
    });
  }

  // Part B: Unprogrammed / Unobligated Enacted Appropriations (closes the blind
  // spot where enacted funds sit idle with NO APP entries created at all).
  for (const line of plainLedgerLines) {
    if (line.status !== "enacted" || line.superseded) continue;
    const appropriated = num(line.appropriated);
    if (appropriated <= 0) continue;

    const expenseClass = line.expenseClass ?? "mooe";
    const restricted = Boolean(line.fund && line.fund !== "generalFund");
    const revertsAtYearEnd = !restricted && expenseClass !== "capitalOutlay" && line.type !== "continuing";
    const unprogrammed = Math.max(0, num(line.unprogrammed));
    const unobligated = Math.max(0, num(line.unobligated));

    if (expenseClass === "personalServices") {
      // Personal Services (payroll) does not flow through the APP; flag only
      // material unobligated PS balances in the final 30 days of the year.
      if (unobligated < MIN_PS_UNOBLIGATED_ALERT) continue;
      if (!isPastYear && daysToYearEnd > 30) continue;
      findings.push({
        id: `reversion:approp:${line.id}`,
        type: "unprogrammedReversion",
        severity: isPastYear || daysToYearEnd <= 15 ? "high" : "medium",
        appropriationId: line.id,
        ordinanceNo: line.ordinanceNo ?? null,
        departmentCode: line.departmentCode ?? "UNASSIGNED",
        departmentName: line.departmentName ?? "Unassigned Office",
        title: line.title,
        abc: unobligated,
        unprogrammedAmount: unprogrammed,
        unobligatedAmount: unobligated,
        expenseClass,
        revertsAtYearEnd,
        alreadyObligated: false,
        stageLabel: "Unobligated enacted PS appropriation",
        daysToYearEnd,
        estimatedRemainingDays: 15,
        slackDays: daysToYearEnd - 15,
        ruleRef: "LGC Sec. 322",
        summary: restricted ? `${line.title} needs documented year-end review under its funding restrictions.` : isPastYear
          ? `${line.title} (${line.ordinanceNo}) ended FY ${fiscalYear} with ₱${unobligated.toLocaleString("en-PH")} unobligated Personal Services funds subject to year-end reversion.`
          : `${line.title} (${line.ordinanceNo}) has ₱${unobligated.toLocaleString("en-PH")} in unobligated Personal Services funds with only ${daysToYearEnd} day(s) left in FY ${fiscalYear}; unobligated PS balances revert to the General Fund on Dec 31.`,
      });
      continue;
    }

    // For MOOE and Capital Outlay, check unprogrammed balance (funds with no
    // APP entry yet) against the minimum statutory procurement cycle.
    if (unprogrammed < MIN_UNPROGRAMMED_MATERIAL_AMOUNT) continue;

    const estimatedRemainingDays =
      unprogrammed >= thresholds.prebidFloor
        ? 46 // APP + PR + LGC 344 + 7d posting + 12d pre-bid + 15d eval/award + buffer
        : unprogrammed > thresholds.svpCeiling
          ? 34 // APP + PR + LGC 344 + 7d posting + 15d eval/award + buffer
          : unprogrammed > thresholds.postingExemptionCeiling
            ? 20 // APP + PR + 3d SVP posting + 7d eval/award
            : 15; // APP + PR + direct/SVP <= 200k

    const slackDays = daysToYearEnd - estimatedRemainingDays;
    if (!isPastYear && slackDays > REVERSION_MEDIUM_BUFFER_DAYS) continue;

    const severity =
      revertsAtYearEnd && (isPastYear || slackDays < 0)
        ? "high"
        : "medium";

    findings.push({
      id: `reversion:approp:${line.id}`,
      type: "unprogrammedReversion",
      severity,
      appropriationId: line.id,
      ordinanceNo: line.ordinanceNo ?? null,
      departmentCode: line.departmentCode ?? "UNASSIGNED",
      departmentName: line.departmentName ?? "Unassigned Office",
      title: line.title,
      abc: unprogrammed,
      unprogrammedAmount: unprogrammed,
      unobligatedAmount: unobligated,
      expenseClass,
      revertsAtYearEnd,
      alreadyObligated: false,
      stageLabel: "Unprogrammed enacted appropriation (no APP line yet)",
      daysToYearEnd,
      estimatedRemainingDays,
      slackDays,
      ruleRef: "LGC Sec. 322 / RA 12009 IRR Sec. 7.7.5",
      summary: restricted ? `${line.title} needs documented year-end review under its funding restrictions.` : isPastYear
        ? `${line.departmentName} appropriation "${line.title}" (${line.ordinanceNo}) left ₱${unprogrammed.toLocaleString("en-PH")} unprogrammed after FY ${fiscalYear} closed${revertsAtYearEnd ? " — MOOE reverts to the General Fund." : " — Capital Outlay rolls over as continuing appropriation."}`
        : revertsAtYearEnd
          ? `${line.departmentName} has ₱${unprogrammed.toLocaleString("en-PH")} unprogrammed in enacted MOOE "${line.title}" (${line.ordinanceNo}) with only ${daysToYearEnd} day(s) left in FY ${fiscalYear} (needs ~${estimatedRemainingDays} statutory days). Unobligated MOOE reverts to the General Fund on Dec 31.`
          : `${line.departmentName} has ₱${unprogrammed.toLocaleString("en-PH")} unprogrammed in enacted Capital Outlay "${line.title}" (${line.ordinanceNo}) with ${daysToYearEnd} day(s) left in FY ${fiscalYear} (needs ~${estimatedRemainingDays} statutory days). Capital Outlay remains continuing under LGC Sec. 322, but faces rollover delay.`,
    });
  }

  return findings.sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2 };
    return (
      rank[a.severity] - rank[b.severity] ||
      Number(b.revertsAtYearEnd) - Number(a.revertsAtYearEnd) ||
      b.abc - a.abc
    );
  });
};

// ── 2. Smart Procurement Splitting Detection (SVP Clustering + Item Similarity) ─
const buildSplittingFinding = ({
  cluster,
  id,
  scope = "unit",
  departmentId,
  departmentCode,
  departmentName,
  parentDepartmentId = null,
  divisionIds = null,
  unitLabels = [],
  svpCeiling,
  windowDays,
}) => {
  const combinedAmount = sumMoney(cluster, (row) => num(row.totalAmount));
  const prNumbers = cluster.map((row) => row.prNumber).filter(Boolean);

  // Analyze item / APP-line / category similarity so auditors can tell
  // true same-item splitting apart from unrelated sub-ceiling PRs.
  const appIds = cluster.map((row) => row.appEntryId).filter(Boolean);
  const sameAppEntry = appIds.length >= 2 && new Set(appIds).size < appIds.length;
  const categories = [
    ...new Set(
      cluster
        .map((row) => String(row.appEntry?.category ?? "").toLowerCase().trim())
        .filter(Boolean)
    ),
  ];

  const tokenSets = cluster.map((row) => {
    const lineText = (row.lineItems ?? []).map((li) => li.description).join(" ");
    return extractItemTokens(`${row.purpose ?? ""} ${row.appEntry?.projectTitle ?? ""} ${lineText}`);
  });
  const hasItemMetadata = tokenSets.some((s) => s.size > 0) || categories.length > 0 || appIds.length > 0;

  const tokenDocFreq = new Map();
  for (const set of tokenSets) {
    for (const tok of set) {
      tokenDocFreq.set(tok, (tokenDocFreq.get(tok) ?? 0) + 1);
    }
  }
  const sharedItemTerms = [...tokenDocFreq.entries()]
    .filter(([, count]) => count >= 2)
    .map(([tok]) => tok)
    .slice(0, 5);

  const similarItems = sameAppEntry || sharedItemTerms.length > 0;
  const mixedCategories = categories.length > 1 && !similarItems;

  let similarityConfidence = "standard";
  let severity = combinedAmount >= svpCeiling * 1.5 ? "high" : "medium";
  if (hasItemMetadata) {
    if (similarItems) {
      similarityConfidence = "high";
      severity = combinedAmount >= svpCeiling * 1.25 || sameAppEntry ? "high" : "medium";
    } else if (mixedCategories) {
      similarityConfidence = "advisory";
      severity = combinedAmount >= svpCeiling * 1.5 ? "medium" : "low";
    }
  }

  const contextClause = sameAppEntry
    ? " Multiple PRs draw from the same APP line."
    : sharedItemTerms.length > 0
      ? ` Overlapping item terms detected (${sharedItemTerms.join(", ")}).`
      : mixedCategories
        ? " Items span distinct procurement categories—advisory check only."
        : "";

  const summary =
    scope === "crossDivision"
      ? `Cross-division advisory: ${divisionIds?.length ?? 2} units under ${departmentName}${unitLabels.length ? ` (${unitLabels.join(", ")})` : ""} filed ${cluster.length} sub-ceiling requisitions (${prNumbers.join(", ")}) totaling ₱${combinedAmount.toLocaleString("en-PH")} within ${windowDays} days—exceeding the ₱${svpCeiling.toLocaleString("en-PH")} municipal SVP ceiling.${contextClause} Review for potential cross-division contract splitting.`
      : `${departmentName} filed ${cluster.length} sub-ceiling requisitions (${prNumbers.join(", ")}) totaling ₱${combinedAmount.toLocaleString("en-PH")} within ${windowDays} days—exceeding the ₱${svpCeiling.toLocaleString("en-PH")} municipal SVP ceiling.${contextClause} Review for possible contract splitting.`;

  return {
    id,
    type: "potentialSplitting",
    scope,
    severity,
    similarityConfidence,
    sameAppEntry,
    sharedItemTerms,
    departmentId,
    departmentCode,
    departmentName,
    ...(parentDepartmentId != null ? { parentDepartmentId } : {}),
    ...(divisionIds ? { divisionIds, divisionCount: divisionIds.length } : {}),
    prCount: cluster.length,
    prNumbers,
    combinedAmount,
    svpCeiling,
    windowDays,
    ruleRef: "RA 12009 IRR Sec. 22 & Sec. 34.2",
    summary,
  };
};

export const detectProcurementSplittingRisks = ({
  prs = [],
  lgu = {},
  windowDays = SPLITTING_WINDOW_DAYS,
}) => {
  const svpCeiling = resolveSvpCeiling(lgu);
  const windowMs = windowDays * DAY_MS;

  const eligible = prs
    .map(plain)
    .filter((pr) => {
      if (pr.status === "returned") return false;
      // PRs already assigned Competitive Bidding / Competitive Dialogue / LSB
      // cannot be evading competitive thresholds.
      const modeKey = pr.procurementMode?.key ?? pr.modeKey ?? null;
      if (modeKey && COMPETITIVE_MODES.has(modeKey)) return false;

      const amount = num(pr.totalAmount);
      const deptId = pr.departmentId ?? pr.department?.id ?? null;
      return deptId !== null && amount > 0 && amount <= svpCeiling;
    });

  const byDept = new Map();
  const byParentRoot = new Map();
  for (const pr of eligible) {
    const deptId = Number(pr.departmentId ?? pr.department?.id);
    if (!byDept.has(deptId)) byDept.set(deptId, []);
    byDept.get(deptId).push(pr);

    const parentId = pr.department?.parentDepartmentId ?? null;
    const rootId = parentId != null ? Number(parentId) : deptId;
    if (!byParentRoot.has(rootId)) byParentRoot.set(rootId, []);
    byParentRoot.get(rootId).push(pr);
  }

  const findings = [];
  for (const [departmentId, list] of byDept) {
    const sorted = list
      .map((pr) => ({
        pr,
        ts: toTimestamp(pr.submittedAt ?? pr.createdAt) ?? 0,
      }))
      .sort((a, b) => a.ts - b.ts || (num(a.pr.id) - num(b.pr.id)));

    let cursor = 0;
    while (cursor < sorted.length) {
      const startTs = sorted[cursor].ts;
      const cluster = [sorted[cursor].pr];
      let end = cursor + 1;
      while (end < sorted.length && sorted[end].ts - startTs <= windowMs) {
        cluster.push(sorted[end].pr);
        end += 1;
      }

      const combinedAmount = sumMoney(cluster, (row) => num(row.totalAmount));
      if (cluster.length >= 2 && combinedAmount > svpCeiling) {
        const dept = cluster[0].department ?? {};
        const prNumbers = cluster.map((row) => row.prNumber).filter(Boolean);
        findings.push(
          buildSplittingFinding({
            cluster,
            id: `splitting:dept:${departmentId}:${prNumbers[0] ?? cursor}`,
            scope: "unit",
            departmentId,
            departmentCode: dept.code ?? `DEPT-${departmentId}`,
            departmentName: dept.name ?? `Department #${departmentId}`,
            svpCeiling,
            windowDays,
          })
        );
        cursor = end; // Non-overlapping maximal cluster
      } else {
        cursor += 1;
      }
    }
  }

  for (const [rootId, list] of byParentRoot) {
    const distinctUnitsInRoot = new Set(list.map((p) => Number(p.departmentId ?? p.department?.id)));
    if (distinctUnitsInRoot.size < 2) continue;

    const sorted = list
      .map((pr) => ({
        pr,
        ts: toTimestamp(pr.submittedAt ?? pr.createdAt) ?? 0,
      }))
      .sort((a, b) => a.ts - b.ts || (num(a.pr.id) - num(b.pr.id)));

    let cursor = 0;
    while (cursor < sorted.length) {
      const startTs = sorted[cursor].ts;
      const cluster = [sorted[cursor].pr];
      let end = cursor + 1;
      while (end < sorted.length && sorted[end].ts - startTs <= windowMs) {
        cluster.push(sorted[end].pr);
        end += 1;
      }

      const distinctClusterUnits = [...new Set(cluster.map((p) => Number(p.departmentId ?? p.department?.id)))];
      const combinedAmount = sumMoney(cluster, (row) => num(row.totalAmount));
      if (cluster.length >= 2 && distinctClusterUnits.length >= 2 && combinedAmount > svpCeiling) {
        const parentRef =
          cluster.find((p) => Number(p.department?.id) === rootId)?.department ??
          cluster.find((p) => p.department?.parentDepartment)?.department?.parentDepartment ??
          {};
        const unitLabels = [
          ...new Set(cluster.map((p) => p.department?.code ?? p.department?.name).filter(Boolean)),
        ];
        const prNumbers = cluster.map((row) => row.prNumber).filter(Boolean);
        findings.push(
          buildSplittingFinding({
            cluster,
            id: `splitting:parent:${rootId}:${prNumbers[0] ?? cursor}`,
            scope: "crossDivision",
            departmentId: rootId,
            departmentCode: parentRef.code ?? `DEPT-${rootId}`,
            departmentName: parentRef.name ?? `Department #${rootId}`,
            parentDepartmentId: rootId,
            divisionIds: distinctClusterUnits,
            unitLabels,
            svpCeiling,
            windowDays,
          })
        );
        cursor = end;
      } else {
        cursor += 1;
      }
    }
  }

  return findings.sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2 };
    return rank[a.severity] - rank[b.severity] || b.combinedAmount - a.combinedAmount;
  });
};

// ── 3. Post-Opening Bid & Competition Anomalies ──────────────────────────────
export const detectPostOpeningBiddingRisks = ({
  rfqs = [],
  bids = [],
  awards = [],
  bidCounts = [],
}) => {
  const plainRfqs = rfqs.map(plain);
  const plainBids = bids.map(plain);
  const plainAwards = awards.map(plain);

  const findings = [];
  const rfqMap = new Map(plainRfqs.map((r) => [Number(r.id), r]));

  // Group STRICTLY post-opening, unsealed financial bids only.
  const openBidsByRfq = new Map();
  for (const bid of plainBids) {
    const rfq = rfqMap.get(Number(bid.rfqId));
    if (!rfq || !POST_OPENING_RFQ_STATUSES.has(rfq.status)) continue;
    // Hard sealed-bid guard (IRR Sec. 54.1 / Sec. 58): NEVER inspect sealed bids.
    if (bid.financialSealed !== false) continue;
    const price = num(bid.totalBidPrice);
    if (price <= 0) continue;
    if (!openBidsByRfq.has(rfq.id)) openBidsByRfq.set(rfq.id, []);
    openBidsByRfq.get(rfq.id).push({ bid, price });
  }

  for (const [rfqId, entries] of openBidsByRfq) {
    const rfq = rfqMap.get(rfqId);
    const abc = num(rfq?.abc);
    if (!rfq || abc <= 0 || entries.length < 2) continue;

    const compliantPrices = entries
      .map((item) => item.price)
      .filter((price) => price <= abc)
      .sort((a, b) => a - b);

    if (compliantPrices.length < 2) continue;

    const nearAbc99 = compliantPrices.filter((p) => p / abc >= 0.99);
    const topTwoLowest = compliantPrices.slice(0, 2);
    const spreadPct = ((topTwoLowest[1] - topTwoLowest[0]) / abc) * 100;
    const tightNearCeiling =
      nearAbc99.length >= 2 ||
      (topTwoLowest[0] / abc >= 0.98 && topTwoLowest[1] / abc >= 0.98 && spreadPct <= 0.5);

    if (tightNearCeiling) {
      const highestRatioPct = Number(((Math.max(...compliantPrices) / abc) * 100).toFixed(2));
      findings.push({
        id: `bidding:abcCluster:${rfq.id}`,
        type: "tightAbcClustering",
        severity: nearAbc99.length >= 2 ? "medium" : "low",
        rfqId: rfq.id,
        referenceNo: rfq.referenceNo,
        title: rfq.title,
        abc,
        evaluatedBidCount: compliantPrices.length,
        closestToAbcPct: highestRatioPct,
        spreadPct: Number(spreadPct.toFixed(2)),
        ruleRef: "RA 12009 IRR Sec. 59 & Competition Review",
        summary: `${rfq.referenceNo} has ${compliantPrices.length} post-opening bids clustered tightly near the ₱${abc.toLocaleString("en-PH")} ABC (up to ${highestRatioPct}% of ceiling, ${spreadPct.toFixed(2)}% spread). Advisory only—review market pricing and technical specifications.`,
      });
    }
  }

  // Single-bidder procurement indicator on closed/post-opening competitive tenders.
  // Never exposes bid prices or bidder identities; checks aggregate bid counts only.
  for (const row of bidCounts) {
    if (Number(row.bids) !== 1) continue;
    const rfq = rfqMap.get(Number(row.rfqId));
    if (!rfq || !["closed", "opened", "evaluated", "awarded"].includes(rfq.status)) continue;
    const modeKey = rfq.mode?.key ?? "competitiveBidding";
    if (["directAcquisition", "directContracting"].includes(modeKey)) continue;

    findings.push({
      id: `bidding:singleBidder:${rfq.id}`,
      type: "singleBidderTender",
      severity: "low",
      rfqId: rfq.id,
      referenceNo: rfq.referenceNo,
      title: rfq.title,
      abc: num(rfq.abc),
      evaluatedBidCount: 1,
      ruleRef: "RA 12009 IRR Sec. 65 (SCRB/SRRB) & Competition Review",
      summary: `${rfq.referenceNo} (${rfq.title}) attracted only 1 bidder. Single Calculated/Rated Responsive Bid award is lawful if fully compliant after post-qualification, but BAC should review specifications and market outreach for future rounds.`,
    });
  }

  // Vendor award concentration — only evaluated once >= 3 valid awards exist.
  const validAwards = plainAwards.filter((a) => ["issued", "accepted"].includes(a.status));
  if (validAwards.length >= MIN_AWARDS_FOR_CONCENTRATION) {
    const totalAwardValue = sumMoney(validAwards, (a) => num(a.amount));
    const byVendor = new Map();
    for (const award of validAwards) {
      const key = award.vendorId ?? award.vendor?.businessName ?? "unknown";
      const name = award.vendor?.businessName ?? `Supplier #${key}`;
      if (!byVendor.has(key)) byVendor.set(key, { vendorId: award.vendorId ?? null, name, awards: 0, value: 0 });
      const bucket = byVendor.get(key);
      bucket.awards += 1;
      bucket.value = sumMoney([bucket.value, num(award.amount)], (v) => v);
    }

    const ranked = [...byVendor.values()].sort((a, b) => b.awards - a.awards || b.value - a.value);
    ranked.forEach((supplier, index) => {
      const awardSharePct = Number(((supplier.awards / validAwards.length) * 100).toFixed(1));
      const valueSharePct = totalAwardValue > 0 ? Number(((supplier.value / totalAwardValue) * 100).toFixed(1)) : 0;
      if (awardSharePct >= 50 || valueSharePct >= 60) {
        const rankLabel = `Vendor #${index + 1}`;
        findings.push({
          id: `bidding:concentration:${index + 1}`,
          type: "awardConcentration",
          severity: awardSharePct >= 66 || valueSharePct >= 75 ? "medium" : "low",
          vendorName: supplier.name, // Displayable in authenticated DSS; strictly stripped before Gemini
          vendorRankLabel: rankLabel,
          awardsCount: supplier.awards,
          totalAwards: validAwards.length,
          awardSharePct,
          valueSharePct,
          ruleRef: "RA 12009 Competition & Integrity Review",
          summary: `${rankLabel} holds ${supplier.awards} of ${validAwards.length} issued awards (${awardSharePct}% by count, ${valueSharePct}% by value). Advisory indicator—verify open market outreach and non-restrictive specifications.`,
        });
      }
    });
  }

  return findings;
};

// ── 4. Operational & Statutory Bottleneck Signals ────────────────────────────
export const detectOperationalRisks = ({
  prs = [],
  rfqs = [],
  protests = [],
  contracts = [],
  now = new Date(),
}) => {
  const plainPrs = prs.map(plain);
  const plainRfqs = rfqs.map(plain);
  const plainProtests = protests.map(plain);
  const plainContracts = contracts.map(plain);

  const rfqMap = new Map(plainRfqs.map((r) => [Number(r.id), r]));
  const findings = [];

  // 4a. Pending Protests & Requests for Reconsideration (IRR Sec. 83–84)
  for (const protest of plainProtests) {
    if (protest.status !== "filed") continue;
    const rfq = rfqMap.get(Number(protest.rfqId));
    const dueMs = toTimestamp(protest.dueAt);
    const overdue = dueMs !== null && now.getTime() > dueMs;
    const stageLabel = protest.stage === "protest" ? "Formal Protest (HoPE)" : "Request for Reconsideration (BAC)";
    findings.push({
      id: `operational:protest:${protest.id}`,
      type: "pendingProtest",
      severity: "high",
      referenceNo: rfq?.referenceNo ?? `RFQ-#${protest.rfqId}`,
      stage: protest.stage,
      overdue,
      ruleRef: protest.stage === "protest" ? "RA 12009 IRR Sec. 86" : "RA 12009 IRR Sec. 83.1",
      summary: `${stageLabel} is pending on ${rfq?.referenceNo ?? `RFQ #${protest.rfqId}`}${overdue ? " and has passed its 7-day statutory resolution deadline" : ""}. Resolve the pending challenge before award.`,
    });
  }

  // 4b. Failed Biddings & Two-Failed-Biddings Governance (IRR Sec. 64 / 35.1)
  const failedByProject = new Map();
  for (const rfq of plainRfqs) {
    if (rfq.status !== "failed") continue;
    const key = rfq.appEntryId ? `app:${rfq.appEntryId}` : rfq.prHeaderId ? `pr:${rfq.prHeaderId}` : `rfq:${rfq.id}`;
    if (!failedByProject.has(key)) failedByProject.set(key, []);
    failedByProject.get(key).push(rfq);
  }
  for (const [projectKey, failedRfqs] of failedByProject) {
    const latest = sortChronologically(failedRfqs, (r) => r.createdAt).at(-1);
    const count = failedRfqs.length;
    const eligibleForNegotiated = count >= 2;
    findings.push({
      id: `operational:failed:${projectKey}`,
      type: "failedBidding",
      severity: eligibleForNegotiated ? "medium" : "low",
      referenceNo: latest.referenceNo,
      title: latest.title,
      abc: num(latest.abc),
      failedCount: count,
      eligibleForNegotiated,
      ruleRef: eligibleForNegotiated ? "RA 12009 IRR Sec. 64 & Sec. 35.1" : "RA 12009 IRR Sec. 64",
      summary: eligibleForNegotiated
        ? `${latest.title} (${latest.referenceNo}) has ${count} recorded failed bidding attempt(s). BAC must complete mandatory review and may assess eligibility for Negotiated Procurement (Two Failed Biddings) under IRR Sec. 35.1.`
        : `${latest.title} (${latest.referenceNo}) recorded a failure of bidding. Under IRR Sec. 64, BAC must conduct a mandatory review of terms, specifications, and ABC before rebidding.`,
    });
  }

  // 4c. Active Contract Delays & Liquidated Damages (IRR Sec. 71)
  for (const contract of plainContracts) {
    if (contract.status !== "active") continue;
    const ld = liquidatedDamagesFor(contract, { asOf: now });
    if (!ld || ld.daysOfDelay <= 0) continue;
    findings.push({
      id: `operational:delay:${contract.id}`,
      type: "contractDelay",
      severity: ld.rescindable ? "high" : "medium",
      referenceNo: contract.contractNo,
      abc: num(contract.amount),
      daysOfDelay: ld.daysOfDelay,
      estimatedLdAmount: ld.amount,
      rescindable: ld.rescindable,
      ruleRef: "RA 12009 IRR Sec. 71 (Liquidated Damages)",
      summary: `Contract ${contract.contractNo} is ${ld.daysOfDelay} day(s) past its NTP contract period (estimated liquidated damages: ₱${ld.amount.toLocaleString("en-PH")})${ld.rescindable ? " — reached the 10% rescission threshold for HoPE review" : ""}.`,
    });
  }

  // 4d. Stalled Purchase Requisitions in Approval Routing
  for (const pr of plainPrs) {
    if (!ACTIVE_PR_ROUTING_STATES.has(pr.status)) continue;
    const lastTouchedMs = toTimestamp(pr.updatedAt ?? pr.submittedAt ?? pr.createdAt);
    if (!lastTouchedMs) continue;
    const daysStalled = Math.floor((now.getTime() - lastTouchedMs) / DAY_MS);
    if (daysStalled < STALLED_PR_MEDIUM_DAYS) continue;
    const deptCode = pr.department?.code ?? `DEPT-${pr.departmentId ?? "?"}`;
    findings.push({
      id: `operational:stalledPr:${pr.id}`,
      type: "stalledRequisition",
      severity: daysStalled >= STALLED_PR_HIGH_DAYS ? "high" : "medium",
      departmentCode: deptCode,
      referenceNo: pr.prNumber,
      abc: num(pr.totalAmount),
      daysStalled,
      stageLabel: pr.status,
      ruleRef: "LGC Sec. 344 / Procurement Efficiency",
      summary: `Requisition ${pr.prNumber} (${deptCode}, ₱${num(pr.totalAmount).toLocaleString("en-PH")}) has been waiting in "${pr.status}" for ${daysStalled} calendar days.`,
    });
  }

  // 4e. Active Early Procurement Activities (EPA) Awaiting Ordinance Enactment
  for (const rfq of plainRfqs) {
    if (!rfq.isEarlyProcurement) continue;
    if (!["published", "closed", "opened", "evaluated"].includes(rfq.status)) continue;
    findings.push({
      id: `operational:epa:${rfq.id}`,
      type: "epaAwardHold",
      severity: "low",
      referenceNo: rfq.referenceNo,
      title: rfq.title,
      abc: num(rfq.abc),
      ruleRef: "RA 12009 IRR Sec. 12.4",
      summary: `Early Procurement Activity ${rfq.referenceNo} (${rfq.title}) is in the "${rfq.status}" stage. Before award, verify that funding is approved and effective and that the Head of the Procuring Entity approved the Final APP.`,
    });
  }

  return findings.sort((a, b) => {
    const rank = { high: 0, medium: 1, low: 2 };
    return rank[a.severity] - rank[b.severity] || num(b.abc) - num(a.abc);
  });
};

// ── 5. Market Scoping Compliance & Pre-Procurement Risks (RA 12009 Sec. 10) ──
const ACTIVE_MS_ASSESSMENT_STATUSES = new Set([
  "submittedForVerification",
  "verified",
  "completed",
]);

const parseDateOnlyMs = (value) => {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value).trim());
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return ms;
};

/**
 * Evaluates deterministic market-scoping risk indicators for a single study.
 * Used both by the Market Scoping module (system risk syncing) and by DSS.
 */
export const evaluateStudyRiskIndicators = ({
  study,
  items = null,
  methods = null,
  suppliers = null,
  observations = null,
  assessment = null,
  evidenceLinks = null,
  lgu = {},
  policy = DEFAULT_MARKET_SCOPING_POLICY,
  fiscalYear = null,
  now = new Date(),
}) => {
  if (!study) return [];
  const p = plain(study);
  if (p.isLatestRevision === false || p.status === "archived") return [];

  const effPolicy = parseMarketScopingPolicy(policy);
  const thresholds = resolveLguThresholds(lgu);
  const timeline = fiscalYearTimeline(fiscalYear ?? p.fiscalYear ?? null, now);
  const daysToYearEnd = timeline.daysToYearEnd;

  const studyItems = (items ?? p.items ?? []).map(plain);
  const studyMethods = (methods ?? p.methods ?? []).map(plain);
  const studySuppliers = (suppliers ?? p.suppliers ?? []).map(plain);
  const studyObs = (observations ?? p.observations ?? []).map(plain);
  const studyAssessment = assessment ? plain(assessment) : p.assessment ? plain(p.assessment) : null;
  const hasEvidenceArray = Array.isArray(evidenceLinks) || Array.isArray(p.evidenceLinks) || typeof p.evidenceCount === "number";
  const evidenceCount = Array.isArray(evidenceLinks)
    ? evidenceLinks.length
    : Array.isArray(p.evidenceLinks)
      ? p.evidenceLinks.length
      : typeof p.evidenceCount === "number"
        ? p.evidenceCount
        : null;

  const isSubmittedOrLater = ACTIVE_MS_ASSESSMENT_STATUSES.has(p.status);
  const deptCode = p.department?.code ?? p.departmentCode ?? "UNASSIGNED";
  const deptName = p.department?.name ?? p.departmentName ?? "Unassigned Office";
  const ref = p.referenceNo ?? `MS-#${p.id ?? "new"}`;
  const abc = num(p.proposedAbc);
  const median = p.medianTotalPrice != null ? num(p.medianTotalPrice) : null;
  const variationPct = p.priceVariationPct != null ? num(p.priceVariationPct) : null;

  const activeObs = studyObs.filter((o) => !o.excludedFromAnalysis && o.isComparable !== false);
  const comparableCount =
    studyObs.length > 0 ? activeObs.length : Number(p.comparableObservationCount ?? 0);

  const capableCount =
    studySuppliers.length > 0
      ? studySuppliers.filter((s) => s.researchStage === "preliminarilyCapable").length
      : Number(p.suppliersCapableCount ?? 0);
  const identifiedCount =
    studySuppliers.length > 0
      ? studySuppliers.length
      : Number(p.suppliersIdentifiedCount ?? 0);

  const findings = [];
  const pushFinding = (type, severity, title, details) => {
    findings.push({
      id: `ms:${type}:${p.id ?? ref}`,
      type,
      riskCode: type,
      severity,
      marketScopingId: p.id ?? null,
      appEntryId: p.appEntryId ?? null,
      referenceNo: ref,
      departmentCode: deptCode,
      departmentName: deptName,
      title,
      projectTitle: p.projectName || p.title,
      abc,
      medianTotalPrice: median,
      comparableObservationCount: comparableCount,
      suppliersCapableCount: capableCount,
      ruleRef: details.ruleRef ?? "RA 12009 Sec. 10 & IRR Sec. 10.4",
      triggeringCondition: details.triggeringCondition ?? "",
      evidenceSummary: details.evidenceSummary ?? "",
      explanation: details.summary,
      suggestedAction: details.suggestedAction ?? "",
      summary: details.summary,
      ...(details.extra ?? {}),
    });
  };

  // Rule 2: abcAboveMarketMedian
  if (abc > 0 && median !== null && median > 0) {
    const diff = difference(abc, median);
    const diffPct = Number(((diff / median) * 100).toFixed(2));
    if (diffPct > effPolicy.abcVarianceWarningPct) {
      pushFinding(
        "abcAboveMarketMedian",
        diffPct > 25 ? "high" : "medium",
        "Proposed ABC Exceeds Market Median",
        {
          triggeringCondition: `Proposed ABC exceeds normalized market median by ${diffPct}% (threshold: ${effPolicy.abcVarianceWarningPct}%).`,
          evidenceSummary: `Proposed ABC ₱${abc.toLocaleString("en-PH")} vs. Market Median ₱${median.toLocaleString("en-PH")} (${comparableCount} comparable observation(s)).`,
          summary: `${ref} (${p.title}) sets a proposed ABC of ₱${abc.toLocaleString("en-PH")}, which is ${diffPct}% above the comparable market median of ₱${median.toLocaleString("en-PH")} (exceeding the ${effPolicy.abcVarianceWarningPct}% threshold).`,
          suggestedAction:
            "Review cost build-up, adjust proposed ABC toward prevailing market median, or record detailed technical/location justification.",
          extra: { abcMedianDiff: diff, abcMedianDiffPct: diffPct },
        }
      );
    }
  }

  // Rule 3: singleSourceMarketRisk
  const hasSupplierCheck = isSubmittedOrLater || identifiedCount > 0 || capableCount > 0;
  if (hasSupplierCheck && capableCount <= 1 && (identifiedCount <= 1 || isSubmittedOrLater)) {
    const severity = abc > thresholds.svpCeiling ? "high" : "medium";
    pushFinding(
      "singleSourceMarketRisk",
      severity,
      "Single-Source / Thin Supplier Market",
      {
        triggeringCondition: `Preliminarily capable suppliers = ${capableCount}, identified = ${identifiedCount}.`,
        evidenceSummary: `Supplier funnel recorded ${identifiedCount} identified and ${capableCount} preliminarily capable market participant(s).`,
        summary: `${ref} (${p.title}) found ${capableCount} preliminarily capable supplier(s) (${identifiedCount} identified). Review specifications for brand-locking and expand market outreach prior to bidding.`,
        suggestedAction:
          "Broaden technical specifications, check regional/national market sources, or document statutory basis if exclusive source applies.",
        ruleRef: "RA 12009 Sec. 10 & Competition Review",
      }
    );
  }

  // Rule 4: insufficientObservations (Advisory — NEVER a universal 3-quotation bar)
  if (isSubmittedOrLater && comparableCount < effPolicy.minRecommendedObservations) {
    const hasDocumentedLimitations = Boolean(
      (p.supplyLimitations && String(p.supplyLimitations).trim()) ||
        (p.marketObservations && String(p.marketObservations).trim()) ||
        (studyAssessment?.observedFactsSummary && String(studyAssessment.observedFactsSummary).trim()) ||
        studyMethods.some((m) => m.limitationsNote && String(m.limitationsNote).trim())
    );
    const severity =
      comparableCount === 0 && !hasDocumentedLimitations
        ? "high"
        : comparableCount === 0
          ? "medium"
          : "low";
    pushFinding(
      "insufficientObservations",
      severity,
      "Limited Comparable Price Observations",
      {
        triggeringCondition: `Comparable price observations (${comparableCount}) below advisory benchmark (${effPolicy.minRecommendedObservations}).`,
        evidenceSummary: `${comparableCount} comparable observation(s); limitations documented: ${hasDocumentedLimitations ? "yes" : "no"}.`,
        summary: `${ref} (${p.title}) relies on ${comparableCount} comparable price observation(s) (advisory benchmark: ${effPolicy.minRecommendedObservations}).${hasDocumentedLimitations ? " Market limitations are documented for BAC proportionality review." : " Document market constraints or gather additional comparable references."}`,
        suggestedAction:
          "Record additional comparable quotations/catalog references if available, or confirm documented proportionality rationale.",
      }
    );
  }

  // Rule 5: outdatedMarketData
  const refDayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const expiredStudy = isStudyExpired(p, now);
  let staleObsCount = 0;
  let expiredQuoteCount = 0;
  let historicalOnly = activeObs.length > 0 && activeObs.every((o) => o.sourceType === "historical");
  for (const o of activeObs) {
    const obsMs = parseDateOnlyMs(o.observedDate);
    if (obsMs !== null && Math.floor((refDayMs - obsMs) / DAY_MS) > effPolicy.staleDataDays) {
      staleObsCount += 1;
    }
    const valMs = parseDateOnlyMs(o.validityDate);
    if (valMs !== null && valMs < refDayMs) {
      expiredQuoteCount += 1;
    }
  }
  if (expiredStudy || staleObsCount > 0 || expiredQuoteCount > 0 || historicalOnly) {
    const reasons = [];
    if (expiredStudy) reasons.push(`study validity expired on ${p.validUntil}`);
    if (staleObsCount > 0) reasons.push(`${staleObsCount} observation(s) older than ${effPolicy.staleDataDays} days`);
    if (expiredQuoteCount > 0) reasons.push(`${expiredQuoteCount} expired quotation(s)`);
    if (historicalOnly) reasons.push("price basis relies solely on historical contracts");

    pushFinding(
      "outdatedMarketData",
      expiredStudy ? "high" : "medium",
      "Outdated or Expired Market Price Data",
      {
        triggeringCondition: reasons.join("; "),
        evidenceSummary: `Checked ${activeObs.length} active observation(s) against ${effPolicy.staleDataDays}-day freshness threshold.`,
        summary: `${ref} (${p.title}) relies on dated market data (${reasons.join("; ")}). Refresh price benchmarks before finalizing ABC or posting solicitation.`,
        suggestedAction: "Obtain current market quotations/catalog benchmarks or create an updated study revision.",
      }
    );
  }

  // Rule 6: missingSupportingEvidence
  if (isSubmittedOrLater && hasEvidenceArray && evidenceCount === 0) {
    pushFinding(
      "missingSupportingEvidence",
      ["verified", "completed"].includes(p.status) ? "high" : "medium",
      "Missing Supporting Evidence Attachments",
      {
        triggeringCondition: `Study status is "${p.status}" with 0 attached supporting documents.`,
        evidenceSummary: "0 supporting PDF/image evidence files linked.",
        summary: `${ref} (${p.title}) is "${p.status}" with no uploaded supporting evidence (quotations, brochures, RFI responses, or PhilGEPS screenshots).`,
        suggestedAction: "Upload scanned canvass sheets, RFI replies, or published price screenshots (PDF/PNG/JPEG) to substantiate COA audit trail.",
      }
    );
  }

  // Rule 7: incompleteTechnicalFeasibility
  if (isSubmittedOrLater || studyAssessment) {
    const missingMatrix = studyAssessment
      ? GPPB_MATRIX_PARAMETERS.filter((param) => !["yes", "no", "na"].includes(studyAssessment[param.statusField]))
      : GPPB_MATRIX_PARAMETERS;
    const adverseFeasibility =
      studyAssessment &&
      (studyAssessment.specsFeasible === false ||
        studyAssessment.isMarketAvailable === false ||
        studyAssessment.abcSupportedByEvidence === false);

    if ((isSubmittedOrLater && (!studyAssessment || missingMatrix.length > 0)) || adverseFeasibility) {
      const severity =
        studyAssessment?.specsFeasible === false || studyAssessment?.isMarketAvailable === false
          ? "high"
          : "medium";
      const issueDetail = !studyAssessment
        ? "no technical feasibility assessment recorded"
        : missingMatrix.length > 0
          ? `${missingMatrix.length} GPPB Sec. 10.4 matrix parameter(s) unanswered`
          : "officer assessment flagged unfeasible specifications, unavailable market, or unsupported ABC";
      pushFinding(
        "incompleteTechnicalFeasibility",
        severity,
        "Technical Feasibility / Sec. 10.4 Gap",
        {
          triggeringCondition: issueDetail,
          evidenceSummary: `Unanswered GPPB parameters: ${missingMatrix.length}; adverse conclusion flag: ${Boolean(adverseFeasibility)}.`,
          summary: `${ref} (${p.title}) has a technical feasibility concern (${issueDetail}). Resolve specification or market-availability issues before PPMP/APP lock.`,
          suggestedAction: "Complete all six GPPB IRR Sec. 10.4 parameters and revise specifications or budget assumptions accordingly.",
        }
      );
    }
  }

  // Rule 8: longDeliveryLeadTime
  const leadDaysValues = [
    ...studyObs.map((o) => Number(o.deliveryLeadDays)).filter((d) => Number.isFinite(d) && d > 0),
    ...studyItems.map((i) => Number(i.expectedLeadTimeDays)).filter((d) => Number.isFinite(d) && d > 0),
  ];
  const maxLeadDays = leadDaysValues.length ? Math.max(...leadDaysValues) : 0;
  const flaggedDelivery =
    maxLeadDays > effPolicy.longLeadTimeDays ||
    Boolean(studyAssessment?.excessiveDeliveryPeriod) ||
    studyAssessment?.deliveryLeadTimeStatus === "no";
  if (flaggedDelivery) {
    const exceedsYearEnd = daysToYearEnd !== null && maxLeadDays > 0 && maxLeadDays > daysToYearEnd;
    pushFinding(
      "longDeliveryLeadTime",
      exceedsYearEnd ? "high" : "medium",
      "Extended Delivery Lead Time Risk",
      {
        triggeringCondition:
          maxLeadDays > effPolicy.longLeadTimeDays
            ? `Max observed/expected lead time (${maxLeadDays} days) exceeds ${effPolicy.longLeadTimeDays}-day threshold.`
            : "Delivery lead time flagged as excessive or infeasible in technical assessment.",
        evidenceSummary: `Max lead time: ${maxLeadDays || "flagged qualitatively"} days; days remaining in FY: ${daysToYearEnd ?? "N/A"}.`,
        summary: `${ref} (${p.title}) indicates extended delivery lead time${maxLeadDays ? ` (up to ${maxLeadDays} calendar days)` : ""}${exceedsYearEnd ? `, exceeding the ${daysToYearEnd} day(s) remaining in the fiscal year` : ""}. Plan early procurement (EPA) or phased schedules.`,
        suggestedAction:
          "Consider Early Procurement Activities under IRR Sec. 12, adjust PPMP target quarters, or verify supplier stock availability.",
        extra: { maxLeadDays: maxLeadDays || null },
      }
    );
  }

  // Rule 9: limitedReplacementParts
  if (
    studyAssessment?.limitedSpareParts ||
    studyAssessment?.requiresSpecializedInstallation ||
    studyAssessment?.incompatibleEquipment
  ) {
    const factors = [
      studyAssessment.limitedSpareParts && "limited replacement/spare parts",
      studyAssessment.requiresSpecializedInstallation && "specialized installation required",
      studyAssessment.incompatibleEquipment && "equipment compatibility concerns",
    ].filter(Boolean);
    pushFinding(
      "limitedReplacementParts",
      "medium",
      "Lifecycle Support / Spare Parts Risk",
      {
        triggeringCondition: factors.join("; "),
        evidenceSummary: `Technical feasibility flagged: ${factors.join(", ")}.`,
        summary: `${ref} (${p.title}) identified lifecycle/after-sales risks (${factors.join(", ")}). Include warranty, installation, and parts availability clauses in technical specifications.`,
        suggestedAction:
          "Specify local service support, warranty terms, and spare-parts availability requirements in bidding documents.",
      }
    );
  }

  // Rule 10: highPriceVariation
  if (variationPct !== null && variationPct > effPolicy.highVariationWarningPct) {
    pushFinding(
      "highPriceVariation",
      variationPct > 60 ? "high" : "medium",
      "High Market Price Dispersion",
      {
        triggeringCondition: `Comparable total price variation (${variationPct}%) exceeds ${effPolicy.highVariationWarningPct}% threshold.`,
        evidenceSummary: `Min ₱${num(p.minTotalPrice).toLocaleString("en-PH")} to Max ₱${num(p.maxTotalPrice).toLocaleString("en-PH")} (${variationPct}% spread).`,
        summary: `${ref} (${p.title}) shows wide price dispersion (${variationPct}% variation across comparable observations, threshold ${effPolicy.highVariationWarningPct}%). Verify specification comparability and outlier quotes.`,
        suggestedAction:
          "Verify whether observations cover identical specs, quantities, VAT, and delivery inclusions; mark non-comparable rows with documented reasons.",
        extra: { priceVariationPct: variationPct },
      }
    );
  }

  // Rule 11: restrictiveSpecsRisk
  if (
    studyAssessment?.tooRestrictive ||
    studyAssessment?.technicalCriteriaStatus === "no" ||
    (studyAssessment?.unavailableLocally && capableCount <= 1)
  ) {
    const reasons = [
      studyAssessment.tooRestrictive && "specifications flagged as overly restrictive",
      studyAssessment.technicalCriteriaStatus === "no" && "GPPB technical criteria marked 'No'",
      studyAssessment.unavailableLocally && capableCount <= 1 && "unavailable locally with <= 1 capable supplier",
    ].filter(Boolean);
    pushFinding(
      "restrictiveSpecsRisk",
      studyAssessment.tooRestrictive || studyAssessment.technicalCriteriaStatus === "no" ? "high" : "medium",
      "Potentially Restrictive Specifications",
      {
        triggeringCondition: reasons.join("; "),
        evidenceSummary: reasons.join("; "),
        summary: `${ref} (${p.title}) exhibits restrictive specification indicators (${reasons.join("; ")}). Ensure technical requirements are generic, performance-based, and non-brand-specific under RA 12009.`,
        suggestedAction:
          "Revise technical specifications to neutral performance standards or accept equivalent models before publishing bidding documents.",
        ruleRef: "RA 12009 Sec. 10 & IRR Sec. 10.4 (Non-Restrictive Specs)",
      }
    );
  }

  return findings;
};

export const detectMarketScopingRisks = ({
  fiscalYear = null,
  entries = [],
  marketScopings = [],
  lgu = {},
  policy = DEFAULT_MARKET_SCOPING_POLICY,
  now = new Date(),
}) => {
  const effPolicy = parseMarketScopingPolicy(policy);
  const thresholds = resolveLguThresholds(lgu);
  const plainEntries = (entries ?? []).map(plain);
  const plainStudies = (marketScopings ?? []).map(plain).filter((s) => s && s.isLatestRevision !== false);

  const studiesByAppEntry = new Map();
  for (const s of plainStudies) {
    if (s.appEntryId != null) {
      const key = Number(s.appEntryId);
      if (!studiesByAppEntry.has(key)) studiesByAppEntry.set(key, []);
      studiesByAppEntry.get(key).push(s);
    }
  }

  const findings = [];

  // Rule 1: missingMarketScoping on active/approved APP lines above threshold or competitive bidding
  for (const entry of plainEntries) {
    if (["cancelled", "returned"].includes(entry.status)) continue;
    const abc = num(entry.abc);
    const requiresCheck =
      abc >= effPolicy.mandatoryThresholdAbc || entry.procurementMode === "competitiveBidding";
    if (!requiresCheck) continue;

    const linked = studiesByAppEntry.get(Number(entry.id)) ?? [];
    const primary = selectPrimaryStudyForAppEntry(linked);
    const hasValidVerified =
      primary && ["verified", "completed"].includes(primary.status) && !isStudyExpired(primary, now);

    if (!hasValidVerified) {
      const deptCode = entry.implementingUnit?.code ?? entry.implementingUnitCode ?? "UNASSIGNED";
      const deptName = entry.implementingUnit?.name ?? entry.implementingUnitName ?? "Unassigned Office";
      const reason = !primary
        ? "has no linked Market Scoping study"
        : isStudyExpired(primary, now)
          ? `links to expired Market Scoping study ${primary.referenceNo} (valid until ${primary.validUntil})`
          : `links to unverified Market Scoping study ${primary.referenceNo} (status: ${primary.status})`;

      findings.push({
        id: `ms:missingMarketScoping:app:${entry.id}`,
        type: "missingMarketScoping",
        riskCode: "missingMarketScoping",
        severity: abc >= thresholds.svpCeiling || entry.procurementMode === "competitiveBidding" ? "high" : "medium",
        appEntryId: entry.id,
        marketScopingId: primary?.id ?? null,
        referenceNo: primary?.referenceNo ?? `APP-#${entry.id}`,
        departmentCode: deptCode,
        departmentName: deptName,
        title: entry.projectTitle,
        abc,
        ruleRef: "RA 12009 Sec. 10 & IRR Sec. 10.4",
        summary: `APP entry "${entry.projectTitle}" (${deptCode}, ₱${abc.toLocaleString("en-PH")}) ${reason}. Conduct and complete BAC verification of Market Scoping to validate ABC and market feasibility.`,
        suggestedAction: "Complete and submit a Market Scoping study for BAC verification and link it to this PPMP/APP line.",
      });
    }
  }

  // Rules 2–11 per latest-revision Market Scoping study
  for (const study of plainStudies) {
    const studyFindings = evaluateStudyRiskIndicators({
      study,
      lgu,
      policy: effPolicy,
      fiscalYear,
      now,
    });
    findings.push(...studyFindings);
  }

  const rank = { high: 0, medium: 1, low: 2 };
  return findings.sort(
    (a, b) => (rank[a.severity] ?? 2) - (rank[b.severity] ?? 2) || num(b.abc) - num(a.abc)
  );
};

// ── Combined Entry Point ─────────────────────────────────────────────────────
export const computeDssRiskSignals = ({
  fiscalYear = null,
  entries = [],
  prs = [],
  rfqs = [],
  bids = [],
  bidCounts = [],
  awards = [],
  contracts = [],
  obligations = [],
  ledgerLines = [],
  protests = [],
  marketScopings = null,
  marketScopingPolicy = DEFAULT_MARKET_SCOPING_POLICY,
  supplyFindings = [],
  lgu = {},
  now = new Date(),
}) => {
  const timeline = fiscalYearTimeline(fiscalYear, now);
  const thresholds = resolveLguThresholds(lgu);

  const reversionRisks = detectReversionFeasibilityRisks({
    fiscalYear,
    entries,
    prs,
    rfqs,
    awards,
    contracts,
    obligations,
    ledgerLines,
    lgu,
    now,
  });
  const splittingRisks = detectProcurementSplittingRisks({ prs, lgu });
  const biddingRisks = detectPostOpeningBiddingRisks({ rfqs, bids, awards, bidCounts });
  const operationalRisks = [...detectOperationalRisks({ prs, rfqs, protests, contracts, now }), ...supplyFindings];
  const marketScopingRisks = Array.isArray(marketScopings)
    ? detectMarketScopingRisks({
        fiscalYear,
        entries,
        marketScopings,
        lgu,
        policy: marketScopingPolicy,
        now,
      })
    : [];

  const all = [
    ...reversionRisks,
    ...splittingRisks,
    ...biddingRisks,
    ...operationalRisks,
    ...marketScopingRisks,
  ];
  const validAwardCount = awards.map(plain).filter((a) => ["issued", "accepted"].includes(a.status)).length;
  const openedRfqCount = rfqs.map(plain).filter((r) => POST_OPENING_RFQ_STATUSES.has(r.status)).length;

  return {
    fiscalYear: fiscalYear ?? "all",
    fiscalYearStatus: timeline.status,
    fiscalYearProgressPct: timeline.progressPct,
    daysToYearEnd: timeline.daysToYearEnd,
    svpCeiling: thresholds.svpCeiling,
    thresholds,
    summary: {
      total: all.length,
      high: all.filter((f) => f.severity === "high").length,
      medium: all.filter((f) => f.severity === "medium").length,
      low: all.filter((f) => f.severity === "low").length,
    },
    sampleAdequacy: {
      reversionReady: timeline.daysToYearEnd !== null && timeline.status !== "future",
      splittingPrSample: prs.length,
      postOpeningRfqSample: openedRfqCount,
      awardConcentrationReady: validAwardCount >= MIN_AWARDS_FOR_CONCENTRATION,
      marketScopingSample: Array.isArray(marketScopings) ? marketScopings.length : 0,
      note:
        validAwardCount < MIN_AWARDS_FOR_CONCENTRATION
          ? `Award concentration checks activate once at least ${MIN_AWARDS_FOR_CONCENTRATION} awards are issued (currently ${validAwardCount}). Reversion feasibility, unprogrammed-budget, splitting, market scoping, and operational compliance checks run immediately on live records.`
          : null,
    },
    reversionRisks,
    splittingRisks,
    biddingRisks,
    operationalRisks,
    marketScopingRisks,
  };
};
