import { Op, fn, col } from "sequelize";
import { Appropriation, Obligation } from "../models/appropriationModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { PrHeader, PrLineItem } from "../models/prModel.js";
import { Department } from "../models/departmentModel.js";
import { Rfq, Bid, Award } from "../models/biddingModel.js";
import { ProcurementMode } from "../models/procurementModeModel.js";
import { Vendor } from "../models/vendorModel.js";
import { Contract, Delivery } from "../models/contractModel.js";
import { Protest } from "../models/protestModel.js";
import { SecurityAlert } from "../models/integrityModel.js";
import {
  AiAdvisoryLog,
  AiAdvisoryThread,
  AiAdvisoryMessage,
  AI_ADVISORY_SCOPE_CONTEXTS,
  AI_FEEDBACK_RATINGS,
} from "../models/aiDssModel.js";
import {
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingEvidence,
} from "../models/marketScopingModel.js";
import { getLguProfile } from "../models/systemSettingModel.js";
import { loadMarketScopingPolicy } from "../services/marketScopingPolicy.js";
import { buildLedger } from "../services/budgetLedger.js";
import { fiscalYearFilter, sumMoney } from "../services/financialCalculations.js";
import { computeDssRiskSignals, resolveLguThresholds } from "../services/dssRiskEngine.js";
import { listStalledSupplyFindings } from "../services/supplyWorkflow.js";
import { getPolicyIndexStats, MIN_GROUNDING_SCORE } from "../services/policyRag.js";
import { AUDIT_ACTIONS, withAuditTransaction, recordAudit } from "../services/auditLog.js";
import { workflowError } from "../services/workflowSupport.js";
import { AI_TOOL_SPEC_LIST } from "../services/aiToolsRegistry.js";
import { CENTRAL_VIEW_PERMISSIONS } from "../services/marketScopingService.js";
import {
  APP_CENTRAL_PERMISSIONS,
  PR_CENTRAL_PERMISSIONS,
  assertDepartmentScope,
} from "../services/requisitionRecords.js";
import {
  ADVISORY_DISCLAIMER,
  MAX_AGENT_TOOL_HOPS,
  DEFAULT_STREAM_TIMEOUT_MS,
  getAiConfig,
  getModelHealthSummary,
  findCachedExecutiveBrief,
  generateExecutiveBrief,
  answerPolicyQuestion,
  runAgenticAdvisoryTurn,
  computeDivisionReallocationOpportunities,
  simulateBudgetShiftScenario,
} from "../services/geminiDssService.js";

// Design doc Section 7.8: read-only analytics for HOPE, Budget Officer and
// Internal Auditor — under/over-allocated department flags, historical spending
// patterns, forward-looking reversion & procurement risk signals, and on-demand
// RA 12009 AI-assisted decision support.
//
// Everything here is derived from live records. Where a figure would be
// misleading on thin data, the response says so rather than presenting noise
// as insight.

const MIN_SAMPLE_FOR_TRENDS = 3;
const POST_OPENING_RFQ_STATUSES = ["opened", "evaluated", "awarded"];
const VALID_AWARD_STATUSES = new Set(["issued", "accepted"]);

const averageDays = (pairs) => {
  const spans = pairs
    .filter(([from, to]) => from && to)
    .map(([from, to]) => (new Date(to) - new Date(from)) / 86400000)
    .filter((days) => Number.isFinite(days) && days >= 0);

  if (spans.length === 0) return null;
  return Number((spans.reduce((sum, d) => sum + d, 0) / spans.length).toFixed(1));
};

const userCanViewSecuritySummary = (user) => {
  const perms = user?.Role?.Permissions ?? [];
  return perms.some((p) => (typeof p === "string" ? p : p?.key) === "security.view");
};

const buildSanitizedSecuritySummary = async () => {
  try {
    const open = await SecurityAlert.findAll({
      where: { status: { [Op.in]: ["open", "acknowledged"] } },
      attributes: ["type", "severity"],
      raw: true,
    });
    if (open.length === 0) return null;
    const byTypeMap = new Map();
    for (const row of open) {
      byTypeMap.set(row.type, (byTypeMap.get(row.type) ?? 0) + 1);
    }
    return {
      openTotal: open.length,
      critical: open.filter((a) => a.severity === "critical").length,
      high: open.filter((a) => a.severity === "high").length,
      medium: open.filter((a) => a.severity === "medium").length,
      low: open.filter((a) => a.severity === "low").length,
      byType: [...byTypeMap.entries()]
        .map(([type, count]) => ({ type, count }))
        .sort((a, b) => b.count - a.count),
    };
  } catch {
    return null;
  }
};

const EXPENSE_CLASS_META = [
  {
    key: "mooe",
    label: "MOOE",
    shortLabel: "MOOE",
    revertsAtYearEnd: true,
    statutoryNote: "Unobligated balances revert to General Fund on Dec 31 (LGC Sec. 322).",
  },
  {
    key: "personalServices",
    label: "Personal Services",
    shortLabel: "PS",
    revertsAtYearEnd: true,
    statutoryNote: "Unobligated balances revert to General Fund on Dec 31 (LGC Sec. 322).",
  },
  {
    key: "capitalOutlay",
    label: "Capital Outlay",
    shortLabel: "CO",
    revertsAtYearEnd: false,
    statutoryNote: "Continuing appropriation until completed or reverted by ordinance (LGC Sec. 322).",
  },
];

export const buildDssOverview = async (rawFiscalYear, { user = null } = {}) => {
  const fiscalYear = fiscalYearFilter(rawFiscalYear);
  const [
    entries,
    ledger,
    prevLedger,
    activeDivisions,
    lgu,
    policyStats,
    securityAlertSummary,
    marketScopingPolicy,
    marketScopings,
  ] = await Promise.all([
    AppEntry.findAll({
      where: {
        ...(fiscalYear === null
          ? {}
          : { [Op.or]: [{ "$appropriation.fiscalYear$": fiscalYear }, { appropriationId: null, fiscalYear }] }),
        status: { [Op.in]: ["approved", "locked"] },
      },
      include: [
        { model: Department, as: "implementingUnit" },
        { model: Appropriation, as: "appropriation", attributes: ["fiscalYear", "expenseClass", "type", "fund", "title", "ordinanceNo"] },
      ],
      order: [["id", "ASC"]],
    }),
    buildLedger({ fiscalYear: fiscalYear ?? "all" }),
    fiscalYear !== null
      ? buildLedger({ fiscalYear: fiscalYear - 1 }).catch(() => null)
      : Promise.resolve(null),
    Department.findAll({
      where: { unitType: "division", status: "active" },
      attributes: ["id", "code", "name", "parentDepartmentId"],
      order: [["code", "ASC"]],
    }).catch(() => []),
    getLguProfile(),
    getPolicyIndexStats(),
    userCanViewSecuritySummary(user) ? buildSanitizedSecuritySummary() : Promise.resolve(null),
    loadMarketScopingPolicy(),
    MarketScoping.findAll({
      where: {
        ...(fiscalYear === null ? {} : { fiscalYear }),
        isLatestRevision: true,
      },
      include: [
        {
          model: Department,
          as: "department",
          attributes: ["id", "code", "name", "unitType", "parentDepartmentId"],
        },
        { model: MarketScopingItem, as: "items", attributes: ["id", "expectedLeadTimeDays"] },
        { model: MarketScopingMethod, as: "methods", attributes: ["id", "methodType", "isConducted", "limitationsNote"] },
        { model: MarketScopingSupplier, as: "suppliers", attributes: ["id", "researchStage"] },
        {
          model: MarketScopingObservation,
          as: "observations",
          attributes: [
            "id",
            "sourceType",
            "observedDate",
            "validityDate",
            "deliveryLeadDays",
            "isComparable",
            "excludedFromAnalysis",
            "isHistoricalWarning",
          ],
        },
        { model: MarketScopingAssessment, as: "assessment" },
        { model: MarketScopingEvidence, as: "evidenceLinks", attributes: ["id"] },
      ],
      order: [["id", "ASC"]],
    }).catch((err) => {
      if (err?.parent?.code === "ER_NO_SUCH_TABLE" || err?.original?.code === "ER_NO_SUCH_TABLE") {
        return [];
      }
      throw err;
    }),
  ]);

  const entryIds = entries.map((row) => row.id);
  const prs = entryIds.length
    ? await PrHeader.findAll({
        where: { appEntryId: { [Op.in]: entryIds } },
        include: [
          { model: PrLineItem, as: "lineItems" },
          {
            model: Department,
            as: "department",
            attributes: ["id", "code", "name", "unitType", "parentDepartmentId"],
            include: [{ model: Department, as: "parentDepartment", attributes: ["id", "code", "name"] }],
          },
          { model: ProcurementMode, as: "procurementMode", attributes: ["id", "key", "name"] },
          { model: AppEntry, as: "appEntry", attributes: ["id", "category", "projectTitle"] },
        ],
        order: [
          ["submittedAt", "ASC"],
          ["createdAt", "ASC"],
          ["id", "ASC"],
        ],
      })
    : [];

  const prIds = prs.map((row) => row.id);
  const rfqOrConditions = [];
  if (prIds.length) rfqOrConditions.push({ prHeaderId: { [Op.in]: prIds } });
  if (entryIds.length) rfqOrConditions.push({ appEntryId: { [Op.in]: entryIds } });

  const [rfqs, obligations] = await Promise.all([
    rfqOrConditions.length
      ? Rfq.findAll({
          where: { [Op.or]: rfqOrConditions },
          include: [{ model: ProcurementMode, as: "mode", attributes: ["id", "key", "name"] }],
          order: [
            ["createdAt", "ASC"],
            ["id", "ASC"],
          ],
        })
      : [],
    prIds.length
      ? Obligation.findAll({
          where: { prHeaderId: { [Op.in]: prIds }, status: "obligated" },
          attributes: ["id", "prHeaderId", "appropriationId", "amount", "status"],
        })
      : [],
  ]);

  const rfqIds = rfqs.map((row) => row.id);
  const openedRfqIds = rfqs.filter((r) => POST_OPENING_RFQ_STATUSES.includes(r.status)).map((r) => r.id);

  const [awards, bidCounts, postOpeningBids, protests] = await Promise.all([
    rfqIds.length
      ? Award.findAll({
          where: { rfqId: { [Op.in]: rfqIds } },
          include: [{ model: Vendor, as: "vendor", attributes: ["id", "businessName"] }],
        })
      : [],
    rfqIds.length
      ? Bid.findAll({
          where: { rfqId: { [Op.in]: rfqIds } },
          attributes: ["rfqId", [fn("COUNT", col("id")), "bids"]],
          group: ["rfqId"],
          raw: true,
        })
      : [],
    // Strict sealed-bid isolation (RA 12009 IRR Sec. 54.1 / Sec. 58): ONLY
    // query unsealed financial bid totals after official bid opening.
    openedRfqIds.length
      ? Bid.findAll({
          where: {
            rfqId: { [Op.in]: openedRfqIds },
            financialSealed: false,
            totalBidPrice: { [Op.ne]: null },
          },
          attributes: ["id", "rfqId", "financialSealed", "totalBidPrice", "status"],
        })
      : [],
    rfqIds.length
      ? Protest.findAll({
          where: { rfqId: { [Op.in]: rfqIds }, status: "filed" },
          attributes: ["id", "rfqId", "stage", "status", "dueAt", "filedAt"],
        })
      : [],
  ]);

  const contracts = awards.length
    ? await Contract.findAll({
        where: { awardId: { [Op.in]: awards.map((row) => row.id) } },
        include: [{ model: Delivery, as: "deliveries" }],
      })
    : [];

  const totalAllocated = ledger.totals.allocated;
  const totalDisbursed = ledger.totals.grossExpenses;

  // ── Most procured items by value (Section 7.8 "historical spending") ──────
  const itemTotals = new Map();
  for (const pr of prs) {
    if (pr.status === "returned") continue;
    for (const line of pr.lineItems ?? []) {
      const key = line.description.split(/\s+/).slice(0, 2).join(" ").toLowerCase();
      itemTotals.set(key, sumMoney([itemTotals.get(key), line.lineTotal], (value) => value));
    }
  }
  const topItems = [...itemTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, value]) => ({ label, value }));

  // ── Cycle times ───────────────────────────────────────────────────────────
  const prCycleDays = averageDays(prs.map((pr) => [pr.createdAt, pr.submittedAt]));
  const procurementCycleDays = averageDays(
    contracts.map((contract) => [contract.createdAt, contract.signedByVendorAt])
  );
  const deliveryCycleDays = averageDays(
    contracts.flatMap((contract) =>
      (contract.deliveries ?? []).map((delivery) => [delivery.deliveredAt, delivery.inspectedAt])
    )
  );

  // ── Department allocation flags (Section 7.8) ─────────────────────────────
  const byDepartment = new Map(
    ledger.offices.map((office) => [
      office.departmentId,
      {
        departmentId: office.departmentId,
        code: office.departmentCode,
        name: office.departmentName,
        appropriated: office.appropriated,
        planned: office.programmed,
        allocated: office.allocated,
        committed: office.obligated,
        grossExpenses: office.grossExpenses,
        supplierPaid: office.supplierPaid,
        unallocated: office.unallocated,
        unobligated: office.unobligated,
        unexpended: office.unexpended,
        unpaidObligations: office.unpaid,
      },
    ])
  );

  const departmentFlags = [...byDepartment.values()].map((row) => {
    const ratio = row.appropriated > 0 ? row.committed / row.appropriated : 0;
    return {
      ...row,
      obligationRate: Number(ratio.toFixed(4)),
      utilisationRatio: Number(ratio.toFixed(4)),
      flag: ratio >= 0.95 ? "overCommitted" : ratio <= 0.25 ? "underUtilised" : "onTrack",
    };
  });

  // ── Supplier performance (valid issued/accepted awards only) ──────────────
  const validAwards = awards.filter((a) => VALID_AWARD_STATUSES.has(a.status));
  const supplierStats = new Map();
  for (const award of validAwards) {
    const name = award.vendor?.businessName;
    if (!name) continue;
    if (!supplierStats.has(name)) supplierStats.set(name, { name, awards: 0, value: 0 });
    const bucket = supplierStats.get(name);
    bucket.awards += 1;
    bucket.value = sumMoney([bucket.value, award.amount], (value) => value);
  }
  const suppliers = [...supplierStats.values()].sort((a, b) => b.value - a.value).slice(0, 5);

  // ── Competition health — an anti-favoritism signal (Section 7.9) ──────────
  const averageBidders =
    bidCounts.length > 0
      ? Number((bidCounts.reduce((sum, r) => sum + Number(r.bids), 0) / bidCounts.length).toFixed(2))
      : null;
  const singleBidderCount = bidCounts.filter((r) => Number(r.bids) === 1).length;

  // ── Deterministic Procurement & Reversion Risk Signals ────────────────────
  const riskSignals = computeDssRiskSignals({
    fiscalYear,
    entries,
    prs,
    rfqs,
    bids: postOpeningBids,
    bidCounts,
    awards,
    contracts,
    obligations,
    ledgerLines: ledger.lines,
    protests,
    marketScopings,
    marketScopingPolicy,
    supplyFindings: await listStalledSupplyFindings(contracts),
    lgu,
  });

  const aiConfig = getAiConfig();
  const modelHealth = getModelHealthSummary();
  const lguThresholds = resolveLguThresholds(lgu);
  const reallocationOpportunities = computeDivisionReallocationOpportunities(ledger.lines);

  // ── DE-02: Division Budget Pools for Interactive What-If Simulator ────────
  const divisionsByParent = new Map();
  for (const div of activeDivisions ?? []) {
    const pid = Number(div.parentDepartmentId);
    if (!pid) continue;
    if (!divisionsByParent.has(pid)) divisionsByParent.set(pid, []);
    divisionsByParent.get(pid).push({
      divisionId: Number(div.id),
      divisionCode: div.code,
      divisionName: div.name,
    });
  }

  const divisionPools = (ledger.lines ?? [])
    .filter((line) => !line.superseded && line.status === "enacted")
    .map((line) => {
      const parentId = Number(line.departmentId);
      const childCatalog = divisionsByParent.get(parentId) ?? [];
      const seenDivIds = new Set();
      const divisions = [];

      for (const d of line.divisionAllocations ?? []) {
        const divId = Number(d.divisionId);
        seenDivIds.add(divId);
        const allocatedAmount = Number(d.allocatedAmount ?? d.amount ?? 0);
        const committed = Number(d.committed ?? 0);
        divisions.push({
          divisionId: divId,
          divisionCode: d.divisionCode,
          divisionName: d.divisionName,
          allocatedAmount,
          committed,
          obligated: Number(d.obligated ?? 0),
          availableSurplus: Math.max(0, Number((allocatedAmount - committed).toFixed(2))),
          hasExistingAllocation: true,
        });
      }
      for (const child of childCatalog) {
        if (seenDivIds.has(child.divisionId)) continue;
        divisions.push({
          divisionId: child.divisionId,
          divisionCode: child.divisionCode,
          divisionName: child.divisionName,
          allocatedAmount: 0,
          committed: 0,
          obligated: 0,
          availableSurplus: 0,
          hasExistingAllocation: false,
        });
      }
      if (divisions.length === 0) return null;
      const unallocatedParentPool = Number(line.unallocatedParentPool ?? 0);
      const parentDirectCommitted = Number(line.parentDirectCommitted ?? 0);
      return {
        appropriationId: line.id,
        fiscalYear: line.fiscalYear,
        ordinanceNo: line.ordinanceNo,
        title: line.title,
        fund: line.fund,
        expenseClass: line.expenseClass,
        departmentId: parentId,
        departmentCode: line.departmentCode,
        departmentName: line.departmentName,
        amount: Number(line.appropriated ?? 0),
        divisionAllocatedTotal: Number(line.divisionAllocatedTotal ?? 0),
        unallocatedParentPool,
        parentDirectCommitted,
        parentAvailableSurplus: Math.max(
          0,
          Number((unallocatedParentPool - parentDirectCommitted).toFixed(2))
        ),
        divisions: divisions.sort((a, b) =>
          String(a.divisionCode ?? "").localeCompare(String(b.divisionCode ?? ""))
        ),
      };
    })
    .filter(Boolean);

  // ── DE-03: Expense-Class Execution Breakdown (Reverting vs. Continuing) ───
  const activeLedgerLines = (ledger.lines ?? []).filter((line) => !line.superseded);
  const expenseClassBreakdown = EXPENSE_CLASS_META.map((meta) => {
    const classLines = activeLedgerLines.filter((line) => line.expenseClass === meta.key);
    const appropriated = sumMoney(classLines, (row) => row.appropriated);
    const programmed = sumMoney(classLines, (row) => row.programmed);
    const obligated = sumMoney(classLines, (row) => row.obligated);
    const grossExpenses = sumMoney(classLines, (row) => row.grossExpenses);
    const unobligated = sumMoney(classLines, (row) => row.unobligated);
    return {
      expenseClass: meta.key,
      label: meta.label,
      shortLabel: meta.shortLabel,
      revertsAtYearEnd: meta.revertsAtYearEnd,
      statutoryNote: meta.statutoryNote,
      lineCount: classLines.length,
      appropriated,
      programmed,
      obligated,
      grossExpenses,
      unobligated,
      obligationRate: appropriated > 0 ? Number((obligated / appropriated).toFixed(4)) : 0,
      utilisationRatio: appropriated > 0 ? Number((grossExpenses / appropriated).toFixed(4)) : 0,
    };
  });

  // ── DE-03: Year-over-Year Pacing Comparison ───────────────────────────────
  const currentObligationRate =
    ledger.totals.appropriated > 0
      ? Number((ledger.totals.obligated / ledger.totals.appropriated).toFixed(4))
      : 0;
  const currentUtilisationRatio =
    ledger.totals.appropriated > 0
      ? Number((totalDisbursed / ledger.totals.appropriated).toFixed(4))
      : 0;

  let yoyComparison;
  if (fiscalYear === null) {
    yoyComparison = {
      available: false,
      previousFiscalYear: null,
      currentFiscalYear: "all",
      reason: "Select a single fiscal year to compare obligation and disbursement pacing against the prior year.",
    };
  } else if (!prevLedger || Number(prevLedger.totals?.appropriated ?? 0) <= 0) {
    yoyComparison = {
      available: false,
      previousFiscalYear: fiscalYear - 1,
      currentFiscalYear: fiscalYear,
      reason: `No enacted appropriations recorded for FY ${fiscalYear - 1}; year-over-year comparison will activate once prior-year baseline data exists.`,
    };
  } else {
    const prevAppropriated = Number(prevLedger.totals.appropriated ?? 0);
    const prevObligated = Number(prevLedger.totals.obligated ?? 0);
    const prevGrossExpenses = Number(prevLedger.totals.grossExpenses ?? 0);
    const prevObligationRate = Number((prevObligated / prevAppropriated).toFixed(4));
    const prevUtilisationRatio = Number((prevGrossExpenses / prevAppropriated).toFixed(4));
    const appropriatedDeltaPct = Number(
      (((ledger.totals.appropriated - prevAppropriated) / prevAppropriated) * 100).toFixed(1)
    );
    yoyComparison = {
      available: true,
      previousFiscalYear: fiscalYear - 1,
      currentFiscalYear: fiscalYear,
      previous: {
        appropriated: prevAppropriated,
        obligated: prevObligated,
        grossExpenses: prevGrossExpenses,
        obligationRate: prevObligationRate,
        utilisationRatio: prevUtilisationRatio,
      },
      current: {
        appropriated: ledger.totals.appropriated,
        obligated: ledger.totals.obligated,
        grossExpenses: totalDisbursed,
        obligationRate: currentObligationRate,
        utilisationRatio: currentUtilisationRatio,
      },
      obligationRateDeltaPctPts: Number(((currentObligationRate - prevObligationRate) * 100).toFixed(1)),
      utilisationDeltaPctPts: Number(((currentUtilisationRatio - prevUtilisationRatio) * 100).toFixed(1)),
      appropriatedDeltaPct,
    };
  }

  return {
    fiscalYear: fiscalYear ?? "all",
    sampleSize: { appEntries: entries.length, requisitions: prs.length, procurements: rfqs.length },
    thin: prs.length < MIN_SAMPLE_FOR_TRENDS,
    lguThresholds,
    reallocationOpportunities,
    divisionPools,
    expenseClassBreakdown,
    yoyComparison,
    headline: {
      totalAppropriated: ledger.totals.appropriated,
      totalPlanned: ledger.totals.programmed,
      totalSupplierPaid: ledger.totals.supplierPaid,
      totalGrossExpenses: ledger.totals.grossExpenses,
      totalAvailable: ledger.totals.unallocated,
      totalRemaining: ledger.totals.unexpended,
      totalUnobligated: ledger.totals.unobligated,
      recognizedSavings: ledger.totals.recognizedSavings,
      totalObligated: ledger.totals.obligated,
      obligationRate: currentObligationRate,
      totalTaxesWithheld: ledger.totals.taxesWithheld,
      totalRetention: ledger.totals.retention,
      totalOutstandingRetention: ledger.totals.outstandingRetention,
      totalUnpaid: ledger.totals.unpaid,
      totalAllocated,
      totalDisbursed,
      utilisationRatio: currentUtilisationRatio,
      activeProcurements: rfqs.filter((r) =>
        ["published", "closed", "opened", "evaluated"].includes(r.status)
      ).length,
      awardsIssued: validAwards.length,
    },
    cycleTimes: {
      requisitionPreparationDays: prCycleDays,
      procurementToContractDays: procurementCycleDays,
      deliveryInspectionDays: deliveryCycleDays,
    },
    topItems,
    departmentFlags: departmentFlags.sort((a, b) => a.utilisationRatio - b.utilisationRatio),
    suppliers,
    competition: {
      averageBiddersPerProcurement: averageBidders,
      singleBidderProcurements: singleBidderCount,
      note:
        singleBidderCount > 0
          ? "Procurements attracting a single bidder warrant review for restrictive specifications."
          : null,
    },
    riskSignals,
    ...(securityAlertSummary ? { securityAlertSummary } : {}),
    aiStatus: {
      enabled: aiConfig.enabled,
      configured: aiConfig.configured,
      model: aiConfig.model,
      fastModel: aiConfig.fastModel,
      activeModel: modelHealth.activeModel,
      fallbackModels: aiConfig.fallbackModels,
      embeddingModel: aiConfig.embeddingModel,
      indexedChunks: policyStats.indexedChunks,
      embeddedChunks: policyStats.embeddedChunks,
      retrievalMode: policyStats.embeddedChunks > 0 ? "hybrid" : "lexical",
      fusionMethod: policyStats.embeddedChunks > 0 ? "rrf" : "lexical",
      agentToolsCount: AI_TOOL_SPEC_LIST.length,
      healthyModels: modelHealth.healthyCount,
      primaryDegraded: modelHealth.primaryDegraded,
    },
  };
};

// GET /api/dss — fast, 100% deterministic (never calls Gemini on page load;
// hydrates a matching cached AI brief from MySQL when available)
export const getDssOverview = async (req, res) => {
  const overview = await buildDssOverview(req.query.fiscalYear, { user: req.currentUser });
  const roleKey = req.currentUser?.Role?.key ?? "authorizedOfficer";
  const cachedBrief = overview.aiStatus?.configured
    ? await findCachedExecutiveBrief({
        fiscalYear: overview.fiscalYear,
        roleKey,
        dssOverview: overview,
      }).catch(() => null)
    : null;
  res.json({ ...overview, cachedBrief });
};

// POST /api/dss/ai/brief — on-demand AI Executive & Audit Brief (Gemini + RAG)
export const postDssAiBrief = async (req, res) => {
  const fiscalYear = req.body?.fiscalYear ?? req.query.fiscalYear;
  const forceRefresh = req.body?.forceRefresh === true;
  const overview = await buildDssOverview(fiscalYear, { user: req.currentUser });

  const brief = await generateExecutiveBrief({
    fiscalYear: overview.fiscalYear,
    roleKey: req.currentUser?.Role?.key ?? "authorizedOfficer",
    dssOverview: overview,
    user: req.currentUser,
    forceRefresh,
    req,
  });

  res.json(brief);
};

// POST /api/dss/ai/ask — on-demand RA 12009 Compliance Advisor (Hybrid RAG + Live DSS)
export const postDssAiAsk = async (req, res) => {
  const question = req.body?.question;
  const history = Array.isArray(req.body?.history) ? req.body.history : [];
  const fiscalYear = req.body?.fiscalYear ?? req.query.fiscalYear;
  const overview = await buildDssOverview(fiscalYear, { user: req.currentUser });

  const result = await answerPolicyQuestion({
    question,
    fiscalYear: overview.fiscalYear,
    dssOverview: overview,
    history,
    user: req.currentUser,
    req,
  });

  res.json(result);
};

// GET /api/dss/ai/history — current officer's recent policy advisor Q&A logs
export const getDssAiHistory = async (req, res) => {
  const fy = fiscalYearFilter(req.query.fiscalYear);
  const where = {
    kind: "policyQuery",
    actorId: req.currentUser?.id,
  };
  if (fy !== null) where.fiscalYear = String(fy);

  const rows = await AiAdvisoryLog.findAll({
    where,
    order: [["createdAt", "DESC"]],
    limit: 10,
    attributes: ["id", "fiscalYear", "requestSummary", "responsePayload", "grounded", "refused", "createdAt"],
  });

  res.json(
    rows
      .map((row) => ({
        id: row.id,
        fiscalYear: row.fiscalYear,
        createdAt: row.createdAt,
        ...(row.responsePayload ?? {}),
      }))
      .reverse()
  );
};

// ── SSE Helpers & Scope Guards (AI-03) ───────────────────────────────────────

const COPILOT_SCOPES = new Set(["marketScoping", "appEntry", "pr", "appropriation", "rfq", "contract"]);
const BUDGET_CENTRAL_PERMS = [
  "audit.viewAll",
  "budget.manageAppropriations",
  "budget.certify",
  "budget.approve",
  "app.consolidate",
  "app.certify",
  "app.approve",
];
const RFQ_COPILOT_PERMS = [
  "bidding.view",
  "bidding.publish",
  "bidding.evaluate",
  "bidding.technicalInput",
  "bidding.chairEvaluation",
  "bidding.award",
  "audit.viewAll",
];
const CONTRACT_CENTRAL_PERMS = [
  "contract.view",
  "contract.draft",
  "contract.sign",
  "payment.view",
  "payment.certify",
  "payment.release",
  "audit.viewAll",
];
const CONTRACT_SCOPED_PERMS = ["delivery.report", "pr.view", "app.view"];

const userHasAnyPerm = (req, perms) => {
  const rolePerms = req?.currentUser?.Role?.Permissions ?? [];
  return rolePerms.some((p) => perms.includes(typeof p === "string" ? p : p?.key));
};

const serializeAdvisoryMessage = (row) => {
  const plain = typeof row?.get === "function" ? row.get({ plain: true }) : row;
  if (!plain) return null;
  const structured = plain.structuredPayload ?? {};
  return {
    ...plain,
    role: plain.senderRole === "advisor" ? "assistant" : plain.senderRole,
    content: plain.contentText,
    citations: Array.isArray(structured.citations) ? structured.citations : plain.citationsUsed ?? [],
    technicalTrace: structured.technicalTrace ?? null,
  };
};

const parsePositiveId = (raw) => {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const writeSseFrame = (res, event, data) => {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
};

const beginSseStream = (req, res) => {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  const abortController = new AbortController();
  req.on("close", () => {
    if (!res.writableEnded) abortController.abort();
  });
  return abortController;
};

const deriveThreadTitle = (question) => {
  const clean = String(question ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return "Advisory Conversation";
  return clean.length <= 72 ? clean : `${clean.slice(0, 69)}...`;
};

const assertCopilotScopeAccess = async ({ scopeContext, entityId, req }) => {
  if (!COPILOT_SCOPES.has(scopeContext)) {
    throw workflowError(
      "scopeContext must be one of: marketScoping, appEntry, pr, appropriation, rfq, contract.",
      400
    );
  }
  const id = parsePositiveId(entityId);
  if (!id) {
    throw workflowError("A valid numeric entityId is required for inline AI co-pilot checks.", 400);
  }

  if (scopeContext === "marketScoping") {
    const study = await MarketScoping.findByPk(id, { attributes: ["id", "departmentId", "fiscalYear"] });
    if (!study) throw workflowError(`Market Scoping study #${id} was not found.`, 404);
    await assertDepartmentScope(
      req,
      study.departmentId,
      [...CENTRAL_VIEW_PERMISSIONS, "budget.manageAppropriations", "budget.approve"],
      "Market Scoping study"
    );
    return { entityId: id, fiscalYear: study.fiscalYear ?? "all" };
  }
  if (scopeContext === "appEntry") {
    const entry = await AppEntry.findByPk(id, { attributes: ["id", "implementingUnitId", "fiscalYear"] });
    if (!entry) throw workflowError(`APP / PPMP entry #${id} was not found.`, 404);
    await assertDepartmentScope(
      req,
      entry.implementingUnitId,
      [...APP_CENTRAL_PERMISSIONS, "audit.viewAll", "budget.manageAppropriations", "budget.approve"],
      "PPMP/APP entry"
    );
    return { entityId: id, fiscalYear: entry.fiscalYear ?? "all" };
  }
  if (scopeContext === "pr") {
    const pr = await PrHeader.findByPk(id, {
      attributes: ["id", "departmentId", "appEntryId"],
      include: [{ model: AppEntry, as: "appEntry", attributes: ["fiscalYear"] }],
    });
    if (!pr) throw workflowError(`Purchase Requisition #${id} was not found.`, 404);
    await assertDepartmentScope(
      req,
      pr.departmentId,
      [...PR_CENTRAL_PERMISSIONS, "audit.viewAll", "budget.manageAppropriations", "budget.approve"],
      "Purchase Requisition"
    );
    return { entityId: id, fiscalYear: pr.appEntry?.fiscalYear ?? "all" };
  }
  if (scopeContext === "rfq") {
    const roleKey = req?.currentUser?.Role?.key ?? null;
    if (roleKey === "vendor" || !userHasAnyPerm(req, RFQ_COPILOT_PERMS)) {
      throw workflowError(
        "Access denied: solicitation AI co-pilot requires BAC, TWG, HoPE, or Audit authorization.",
        403
      );
    }
    const rfq = await Rfq.findByPk(id, {
      attributes: ["id", "appEntryId"],
      include: [{ model: AppEntry, as: "appEntry", attributes: ["fiscalYear"] }],
    });
    if (!rfq) throw workflowError(`Solicitation (RFQ/ITB) #${id} was not found.`, 404);
    return { entityId: id, fiscalYear: rfq.appEntry?.fiscalYear ?? "all" };
  }
  if (scopeContext === "contract") {
    const roleKey = req?.currentUser?.Role?.key ?? null;
    if (roleKey === "vendor") {
      throw workflowError(
        "Access denied: contract AI co-pilot is restricted to authorized municipal officers.",
        403
      );
    }
    const contract = await Contract.findByPk(id, {
      attributes: ["id", "awardId"],
      include: [
        {
          model: Award,
          as: "award",
          attributes: ["id", "rfqId"],
          include: [
            {
              model: Rfq,
              as: "rfq",
              attributes: ["id", "prHeaderId", "appEntryId"],
              include: [
                { model: PrHeader, as: "purchaseRequisition", attributes: ["id", "departmentId"] },
                { model: AppEntry, as: "appEntry", attributes: ["id", "fiscalYear", "implementingUnitId"] },
              ],
            },
          ],
        },
      ],
    });
    if (!contract) throw workflowError(`Contract #${id} was not found.`, 404);
    const rfq = contract.award?.rfq ?? null;
    const deptId = rfq?.purchaseRequisition?.departmentId ?? rfq?.appEntry?.implementingUnitId ?? null;
    if (!userHasAnyPerm(req, CONTRACT_CENTRAL_PERMS)) {
      if (!userHasAnyPerm(req, CONTRACT_SCOPED_PERMS)) {
        throw workflowError("Access denied: you do not have permission to inspect contract compliance.", 403);
      }
      await assertDepartmentScope(req, deptId, CONTRACT_CENTRAL_PERMS, "Contract");
    }
    return { entityId: id, fiscalYear: rfq?.appEntry?.fiscalYear ?? "all" };
  }
  const appr = await Appropriation.findByPk(id, { attributes: ["id", "departmentId", "fiscalYear"] });
  if (!appr) throw workflowError(`Appropriation #${id} was not found.`, 404);
  await assertDepartmentScope(req, appr.departmentId, BUDGET_CENTRAL_PERMS, "Appropriation");
  return { entityId: id, fiscalYear: appr.fiscalYear ?? "all" };
};

// ── Multi-Turn AI Advisory Threads (/api/dss/ai/threads) ─────────────────────

export const listDssAiThreads = async (req, res) => {
  const fy = fiscalYearFilter(req.query.fiscalYear);
  const where = {
    actorId: req.currentUser.id,
    status: "active",
  };
  if (fy !== null) where.fiscalYear = String(fy);
  if (req.query.scopeContext && AI_ADVISORY_SCOPE_CONTEXTS.includes(req.query.scopeContext)) {
    where.scopeContext = req.query.scopeContext;
  }

  const threads = await AiAdvisoryThread.findAll({
    where,
    order: [
      ["lastMessageAt", "DESC"],
      ["updatedAt", "DESC"],
    ],
    limit: 30,
  });

  const ids = threads.map((t) => t.id);
  const counts = ids.length
    ? await AiAdvisoryMessage.findAll({
        where: { threadId: { [Op.in]: ids } },
        attributes: ["threadId", [fn("COUNT", col("id")), "messageCount"]],
        group: ["threadId"],
        raw: true,
      })
    : [];
  const countMap = new Map(counts.map((c) => [Number(c.threadId), Number(c.messageCount)]));

  res.json(
    threads.map((t) => ({
      ...t.get({ plain: true }),
      messageCount: countMap.get(Number(t.id)) ?? 0,
    }))
  );
};

export const createDssAiThread = async (req, res) => {
  const fy = fiscalYearFilter(req.body?.fiscalYear);
  const rawScope = req.body?.scopeContext ?? "dss";
  const scopeContext = AI_ADVISORY_SCOPE_CONTEXTS.includes(rawScope) ? rawScope : "dss";
  const entityId = req.body?.entityId != null ? parsePositiveId(req.body.entityId) : null;
  const rawTitle = String(req.body?.title ?? "").trim().slice(0, 140);
  const title = rawTitle || "New Advisory Thread";

  const created = await withAuditTransaction(async (transaction, audit) => {
    const thread = await AiAdvisoryThread.create(
      {
        actorId: req.currentUser.id,
        roleKey: req.currentUser?.Role?.key ?? "authorizedOfficer",
        fiscalYear: fy === null ? "all" : String(fy),
        scopeContext,
        entityId,
        title,
        status: "active",
      },
      { transaction }
    );
    await audit({
      actionType: AUDIT_ACTIONS.DSS_AI_THREAD_CREATED,
      entityRef: "aiAdvisoryThread",
      entityId: thread.id,
      actorId: req.currentUser?.id ?? null,
      actorName: req.currentUser?.name ?? null,
      actorRole: req.currentUser?.Role?.name ?? req.currentUser?.Role?.key ?? null,
      ipAddress: req.ip ?? null,
      summary: `Started AI advisory thread "${thread.title}" (${thread.scopeContext}, FY ${thread.fiscalYear})`,
      afterState: {
        threadId: thread.id,
        scopeContext: thread.scopeContext,
        entityId: thread.entityId,
        fiscalYear: thread.fiscalYear,
      },
    });
    return thread;
  });

  res.status(201).json({ ...created.get({ plain: true }), messages: [] });
};

export const getDssAiThread = async (req, res) => {
  const threadId = parsePositiveId(req.params.id);
  if (!threadId) throw workflowError("Invalid thread ID.", 400);

  const thread = await AiAdvisoryThread.findByPk(threadId, {
    include: [
      {
        model: AiAdvisoryMessage,
        as: "messages",
        separate: true,
        order: [["turnIndex", "ASC"]],
      },
    ],
  });
  if (!thread) throw workflowError("Advisory thread not found.", 404);

  const isOwner = Number(thread.actorId) === Number(req.currentUser.id);
  const isAuditor = req.permissions?.has("audit.viewAll");
  if (!isOwner && !isAuditor) {
    throw workflowError("You do not have permission to view another officer's advisory thread.", 403);
  }

  const plainThread = thread.get({ plain: true });
  res.json({
    ...plainThread,
    messages: (plainThread.messages ?? []).map(serializeAdvisoryMessage),
  });
};

export const deleteDssAiThread = async (req, res) => {
  const threadId = parsePositiveId(req.params.id);
  if (!threadId) throw workflowError("Invalid thread ID.", 400);

  const thread = await AiAdvisoryThread.findByPk(threadId);
  if (!thread) throw workflowError("Advisory thread not found.", 404);
  if (Number(thread.actorId) !== Number(req.currentUser.id)) {
    throw workflowError("You may only delete your own advisory threads.", 403);
  }

  await thread.destroy();
  res.json({ deleted: true, id: threadId });
};

const loadOwnedThreadForTurn = async (req) => {
  const threadId = parsePositiveId(req.params.id);
  if (!threadId) throw workflowError("Invalid thread ID.", 400);

  const thread = await AiAdvisoryThread.findByPk(threadId, {
    include: [
      {
        model: AiAdvisoryMessage,
        as: "messages",
        separate: true,
        order: [["turnIndex", "ASC"]],
      },
    ],
  });
  if (!thread || thread.status !== "active") throw workflowError("Advisory thread not found.", 404);
  if (Number(thread.actorId) !== Number(req.currentUser.id)) {
    throw workflowError("You may only post messages to your own advisory threads.", 403);
  }

  const question = String(req.body?.question ?? "").trim();
  if (question.length < 5) {
    throw workflowError("Enter a procurement or budget advisory question (at least 5 characters).", 400);
  }
  if (question.length > 800) {
    throw workflowError("Keep your question under 800 characters.", 400);
  }
  return { thread, question };
};

const persistThreadTurn = async ({ req, thread, question, result }) =>
  withAuditTransaction(async (transaction, audit) => {
    const lastTurn = await AiAdvisoryMessage.max("turnIndex", {
      where: { threadId: thread.id },
      transaction,
    });
    const baseTurn = Number.isFinite(Number(lastTurn)) ? Number(lastTurn) : 0;

    const userMessage = await AiAdvisoryMessage.create(
      {
        threadId: thread.id,
        senderRole: "user",
        turnIndex: baseTurn + 1,
        contentText: result.question ?? question,
        grounded: true,
        refused: false,
      },
      { transaction }
    );

    const assistantMessage = await AiAdvisoryMessage.create(
      {
        threadId: thread.id,
        senderRole: "advisor",
        turnIndex: baseTurn + 2,
        contentText: result.answer ?? "",
        structuredPayload: {
          citations: result.citations ?? [],
          technicalTrace: result.technicalTrace ?? null,
        },
        citationsUsed: (result.citations ?? []).map((c) => c.sectionRef),
        toolCallsTrace: result.technicalTrace?.toolsInvoked ?? [],
        ragChunksUsed: result.technicalTrace?.ragChunksUsed ?? [],
        modelUsed: result.model ?? null,
        modelTier: result.modelTier ?? "fast",
        latencyMs: result.latencyMs ?? null,
        grounded: Boolean(result.grounded),
        refused: Boolean(result.refused),
      },
      { transaction }
    );

    const nextTitle =
      baseTurn === 0 && (!thread.title || thread.title === "New Advisory Thread")
        ? deriveThreadTitle(result.question ?? question)
        : thread.title;

    await thread.update(
      {
        title: nextTitle,
        lastMessageAt: new Date(),
      },
      { transaction }
    );

    await audit({
      actionType: AUDIT_ACTIONS.DSS_AI_POLICY_QUERIED,
      entityRef: "aiAdvisoryThread",
      entityId: thread.id,
      actorId: req.currentUser?.id ?? null,
      actorName: req.currentUser?.name ?? null,
      actorRole: req.currentUser?.Role?.name ?? req.currentUser?.Role?.key ?? null,
      ipAddress: req.ip ?? null,
      summary: `AI advisory thread #${thread.id} turn completed (${result.refused ? `refused: ${result.refusalCategory}` : `${(result.citations ?? []).length} citations, ${(result.technicalTrace?.toolsInvoked ?? []).length} tools`})`,
      afterState: {
        threadId: thread.id,
        model: result.model,
        modelTier: result.modelTier,
        grounded: result.grounded,
        refused: result.refused,
        toolsUsed: (result.technicalTrace?.toolsInvoked ?? []).map((t) => t.tool),
        latencyMs: result.latencyMs,
      },
    });

    return {
      thread: thread.get({ plain: true }),
      userMessage: serializeAdvisoryMessage(userMessage),
      assistantMessage: serializeAdvisoryMessage(assistantMessage),
    };
  });

export const postDssAiThreadMessage = async (req, res) => {
  const { thread, question } = await loadOwnedThreadForTurn(req);
  const fy = req.body?.fiscalYear ?? thread.fiscalYear ?? "all";
  const [overview, lguProfile, marketScopingPolicy] = await Promise.all([
    buildDssOverview(fy, { user: req.currentUser }),
    getLguProfile(),
    loadMarketScopingPolicy(),
  ]);

  const result = await runAgenticAdvisoryTurn({
    question,
    threadHistory: (thread.messages ?? []).map((m) => ({
      role: m.senderRole ?? m.role,
      content: m.contentText ?? m.content,
    })),
    scopeContext: thread.scopeContext,
    entityId: thread.entityId,
    fiscalYear: overview.fiscalYear,
    dssOverview: overview,
    lguProfile,
    marketScopingPolicy,
    user: req.currentUser,
    req,
  });

  const saved = await persistThreadTurn({ req, thread, question, result });
  res.json({ ...saved, result });
};

export const postDssAiThreadStream = async (req, res) => {
  const { thread, question } = await loadOwnedThreadForTurn(req);
  const fy = req.body?.fiscalYear ?? thread.fiscalYear ?? "all";
  const [overview, lguProfile, marketScopingPolicy] = await Promise.all([
    buildDssOverview(fy, { user: req.currentUser }),
    getLguProfile(),
    loadMarketScopingPolicy(),
  ]);

  const abortController = beginSseStream(req, res);
  try {
    const result = await runAgenticAdvisoryTurn({
      question,
      threadHistory: (thread.messages ?? []).map((m) => ({
        role: m.senderRole ?? m.role,
        content: m.contentText ?? m.content,
      })),
      scopeContext: thread.scopeContext,
      entityId: thread.entityId,
      fiscalYear: overview.fiscalYear,
      dssOverview: overview,
      lguProfile,
      marketScopingPolicy,
      user: req.currentUser,
      req,
      abortSignal: abortController.signal,
      onEvent: ({ type, data }) => {
        if (type !== "complete") writeSseFrame(res, type, data);
      },
    });

    const saved = await persistThreadTurn({ req, thread, question, result });
    writeSseFrame(res, "complete", { ...saved, result });
  } catch (err) {
    if (!abortController.signal.aborted) {
      writeSseFrame(res, "error", {
        message: err?.message ?? "AI advisory stream failed.",
        code: err?.details?.code ?? "AI_STREAM_ERROR",
        statusCode: err?.status ?? err?.statusCode ?? 500,
      });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
};

// ── Inline Contextual Workflow Co-Pilot (/api/dss/ai/copilot) ────────────────

const logCopilotRun = async ({ req, scopeContext, entityId, fiscalYear, result }) => {
  const roleKey = req.currentUser?.Role?.key ?? "authorizedOfficer";
  try {
    await AiAdvisoryLog.create({
      kind: "copilot",
      fiscalYear: String(fiscalYear ?? "all"),
      roleKey,
      actorId: req.currentUser?.id ?? null,
      cacheKey: null,
      requestSummary: `[${scopeContext}#${entityId}] ${String(result.question ?? "").slice(0, 220)}`,
      responsePayload: {
        scopeContext,
        entityId,
        answer: result.answer,
        grounded: result.grounded,
        refused: result.refused,
        citations: result.citations,
        technicalTrace: result.technicalTrace,
      },
      citationsUsed: (result.citations ?? []).map((c) => c.sectionRef),
      grounded: Boolean(result.grounded),
      refused: Boolean(result.refused),
      modelUsed: result.model ?? null,
      latencyMs: result.latencyMs ?? null,
    });
  } catch {
    /* non-blocking log write */
  }
  try {
    await recordAudit({
      actionType: AUDIT_ACTIONS.DSS_AI_COPILOT_QUERIED,
      entityRef: scopeContext,
      entityId,
      actorId: req.currentUser?.id ?? null,
      actorName: req.currentUser?.name ?? null,
      actorRole: req.currentUser?.Role?.name ?? roleKey,
      ipAddress: req.ip ?? null,
      summary: `Inline AI Co-Pilot checked ${scopeContext} #${entityId} (${result.refused ? "refused" : `${(result.citations ?? []).length} citations`})`,
      afterState: {
        scopeContext,
        entityId,
        model: result.model,
        modelTier: result.modelTier,
        grounded: result.grounded,
        refused: result.refused,
        toolsUsed: (result.technicalTrace?.toolsInvoked ?? []).map((t) => t.tool),
        latencyMs: result.latencyMs,
      },
    });
  } catch {
    /* non-blocking audit write */
  }
};

export const postDssAiCopilot = async (req, res) => {
  const scopeContext = String(req.body?.scopeContext ?? "").trim();
  const question = String(req.body?.question ?? "").trim();
  if (question.length < 5) {
    throw workflowError("Enter a question or select a quick compliance check (at least 5 characters).", 400);
  }
  const { entityId, fiscalYear } = await assertCopilotScopeAccess({
    scopeContext,
    entityId: req.body?.entityId,
    req,
  });

  const [lguProfile, marketScopingPolicy] = await Promise.all([
    getLguProfile(),
    loadMarketScopingPolicy(),
  ]);

  const result = await runAgenticAdvisoryTurn({
    question,
    threadHistory: Array.isArray(req.body?.history) ? req.body.history : [],
    scopeContext,
    entityId,
    fiscalYear: req.body?.fiscalYear ?? fiscalYear,
    dssOverview: null,
    lguProfile,
    marketScopingPolicy,
    user: req.currentUser,
    req,
  });

  await logCopilotRun({ req, scopeContext, entityId, fiscalYear, result });
  res.json({ scopeContext, entityId, ...result });
};

export const postDssAiCopilotStream = async (req, res) => {
  const scopeContext = String(req.body?.scopeContext ?? "").trim();
  const question = String(req.body?.question ?? "").trim();
  if (question.length < 5) {
    throw workflowError("Enter a question or select a quick compliance check (at least 5 characters).", 400);
  }
  // Enforces strict 403/404 RBAC isolation BEFORE switching into SSE stream
  const { entityId, fiscalYear } = await assertCopilotScopeAccess({
    scopeContext,
    entityId: req.body?.entityId,
    req,
  });

  const [lguProfile, marketScopingPolicy] = await Promise.all([
    getLguProfile(),
    loadMarketScopingPolicy(),
  ]);

  const abortController = beginSseStream(req, res);
  try {
    const result = await runAgenticAdvisoryTurn({
      question,
      threadHistory: Array.isArray(req.body?.history) ? req.body.history : [],
      scopeContext,
      entityId,
      fiscalYear: req.body?.fiscalYear ?? fiscalYear,
      dssOverview: null,
      lguProfile,
      marketScopingPolicy,
      user: req.currentUser,
      req,
      abortSignal: abortController.signal,
      onEvent: ({ type, data }) => {
        if (type !== "complete") writeSseFrame(res, type, data);
      },
    });
    await logCopilotRun({ req, scopeContext, entityId, fiscalYear, result });
    writeSseFrame(res, "complete", { scopeContext, entityId, ...result });
  } catch (err) {
    if (!abortController.signal.aborted) {
      writeSseFrame(res, "error", {
        message: err?.message ?? "Inline AI co-pilot stream failed.",
        code: err?.details?.code ?? "AI_STREAM_ERROR",
        statusCode: err?.status ?? err?.statusCode ?? 500,
      });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
};

// ── Explainability & Methodology Transparency (GET /api/dss/methodology) ─────

// ── Interactive Visual What-If Budget Shift Simulator (DE-02) ────────────────
// Strictly stateless & read-only: reuses centavo-exact `simulate_budget_shift`
// tool with full RBAC parent-department isolation and zero DB mutations.
export const postDssSimulateBudgetShift = async (req, res) => {
  const outcome = await simulateBudgetShiftScenario(
    {
      appropriationId: req.body?.appropriationId,
      fromUnitId: req.body?.fromUnitId,
      toUnitId: req.body?.toUnitId,
      amount: req.body?.amount,
    },
    { req, user: req.currentUser }
  );
  if (!outcome.ok) {
    throw workflowError(
      outcome.error || "Budget shift simulation could not be evaluated.",
      outcome.statusCode ?? 400
    );
  }
  res.json(outcome.result);
};

// ── AI Quality Feedback & Governance Telemetry (DE-05) ───────────────────────

const percentile = (sortedAsc, p) => {
  if (!sortedAsc.length) return null;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1));
  return Math.round(sortedAsc[idx]);
};

export const postDssAiMessageFeedback = async (req, res) => {
  const messageId = parsePositiveId(req.params.id);
  if (!messageId) throw workflowError("Invalid advisory message ID.", 400);

  const rating = String(req.body?.rating ?? "").trim();
  if (!AI_FEEDBACK_RATINGS.includes(rating)) {
    throw workflowError(`rating must be one of: ${AI_FEEDBACK_RATINGS.join(", ")}.`, 400);
  }
  const rawNote = req.body?.note != null ? String(req.body.note).trim() : null;
  if (rawNote && rawNote.length > 300) {
    throw workflowError("Feedback note must be 300 characters or fewer.", 400);
  }
  const cleanNote = rawNote ? rawNote.slice(0, 300) : null;

  const message = await AiAdvisoryMessage.findByPk(messageId, {
    include: [{ model: AiAdvisoryThread, as: "thread", attributes: ["id", "actorId", "scopeContext"] }],
  });
  if (!message) throw workflowError("Advisory message not found.", 404);
  if (message.senderRole !== "advisor") {
    throw workflowError("Feedback may only be recorded on AI advisor responses.", 400);
  }
  if (!message.thread || Number(message.thread.actorId) !== Number(req.currentUser?.id)) {
    throw workflowError("Access denied: you may only rate responses in your own advisory thread.", 403);
  }

  const updated = await withAuditTransaction(async (transaction, audit) => {
    const beforeState = {
      feedbackRating: message.feedbackRating ?? null,
      hasNote: Boolean(message.feedbackNote),
    };
    await message.update(
      {
        feedbackRating: rating,
        feedbackNote: cleanNote,
        feedbackById: req.currentUser.id,
        feedbackAt: new Date(),
      },
      { transaction }
    );
    await audit({
      actionType: AUDIT_ACTIONS.DSS_AI_FEEDBACK_RECORDED,
      entityRef: "aiAdvisoryMessage",
      entityId: message.id,
      actorId: req.currentUser?.id ?? null,
      actorName: req.currentUser?.name ?? null,
      actorRole: req.currentUser?.Role?.name ?? req.currentUser?.Role?.key ?? null,
      ipAddress: req.ip ?? null,
      summary: `Officer rated AI advisory message #${message.id} as ${rating}.`,
      beforeState,
      afterState: {
        threadId: message.threadId,
        feedbackRating: rating,
        hasNote: Boolean(cleanNote),
        modelTier: message.modelTier ?? null,
      },
    });
    return message;
  });

  res.json({ message: serializeAdvisoryMessage(updated) });
};

export const getDssAiQualityMetrics = async (_req, res) => {
  const [logs, advisorMessages] = await Promise.all([
    AiAdvisoryLog.findAll({
      attributes: ["id", "kind", "grounded", "refused", "latencyMs", "modelUsed", "createdAt"],
      order: [["createdAt", "DESC"]],
      limit: 500,
      raw: true,
    }),
    AiAdvisoryMessage.findAll({
      where: { senderRole: "advisor" },
      attributes: ["id", "grounded", "refused", "modelTier", "latencyMs", "feedbackRating", "feedbackAt"],
      order: [["createdAt", "DESC"]],
      limit: 500,
      raw: true,
    }),
  ]);

  const totalLogs = logs.length;
  const byKind = {
    brief: logs.filter((l) => l.kind === "brief").length,
    policyQuery: logs.filter((l) => l.kind === "policyQuery").length,
    copilot: logs.filter((l) => l.kind === "copilot").length,
  };
  const nonRefusedLogs = logs.filter((l) => !l.refused);
  const groundedLogsCount = nonRefusedLogs.filter((l) => Boolean(l.grounded)).length;
  const refusedLogsCount = logs.filter((l) => Boolean(l.refused)).length;

  const combinedLatencies = [
    ...logs.map((l) => Number(l.latencyMs)).filter((n) => Number.isFinite(n) && n > 0),
    ...advisorMessages.map((m) => Number(m.latencyMs)).filter((n) => Number.isFinite(n) && n > 0),
  ].sort((a, b) => a - b);

  const ratedMessages = advisorMessages.filter((m) => m.feedbackRating != null);
  const helpfulCount = ratedMessages.filter((m) => m.feedbackRating === "helpful").length;
  const inaccurateCount = ratedMessages.filter((m) => m.feedbackRating === "inaccurate").length;
  const helpfulRatePct =
    ratedMessages.length > 0 ? Number(((helpfulCount / ratedMessages.length) * 100).toFixed(1)) : null;

  const byTier = {
    fast: {
      total: advisorMessages.filter((m) => m.modelTier === "fast").length,
      helpful: ratedMessages.filter((m) => m.modelTier === "fast" && m.feedbackRating === "helpful").length,
      inaccurate: ratedMessages.filter((m) => m.modelTier === "fast" && m.feedbackRating === "inaccurate").length,
    },
    deep: {
      total: advisorMessages.filter((m) => m.modelTier === "deep").length,
      helpful: ratedMessages.filter((m) => m.modelTier === "deep" && m.feedbackRating === "helpful").length,
      inaccurate: ratedMessages.filter((m) => m.modelTier === "deep" && m.feedbackRating === "inaccurate").length,
    },
  };

  res.json({
    sampleWindow: {
      advisoryLogsSampled: totalLogs,
      advisorMessagesSampled: advisorMessages.length,
    },
    grounding: {
      nonRefusedCount: nonRefusedLogs.length,
      groundedCount: groundedLogsCount,
      groundedRatePct:
        nonRefusedLogs.length > 0
          ? Number(((groundedLogsCount / nonRefusedLogs.length) * 100).toFixed(1))
          : null,
      refusedCount: refusedLogsCount,
      refusalRatePct: totalLogs > 0 ? Number(((refusedLogsCount / totalLogs) * 100).toFixed(1)) : 0,
    },
    latencyMs: {
      sampleCount: combinedLatencies.length,
      p50: percentile(combinedLatencies, 50),
      p95: percentile(combinedLatencies, 95),
      average:
        combinedLatencies.length > 0
          ? Math.round(combinedLatencies.reduce((s, v) => s + v, 0) / combinedLatencies.length)
          : null,
    },
    byKind,
    feedback: {
      totalRated: ratedMessages.length,
      helpfulCount,
      inaccurateCount,
      helpfulRatePct,
      byTier,
    },
  });
};

export const getDssMethodology = async (_req, res) => {
  const [policyStats, lgu, marketScopingPolicy] = await Promise.all([
    getPolicyIndexStats(),
    getLguProfile(),
    loadMarketScopingPolicy(),
  ]);
  const aiConfig = getAiConfig();
  const modelHealth = getModelHealthSummary();
  const thresholds = resolveLguThresholds(lgu);

  const totalChunks = Number(policyStats.indexedChunks ?? 0);
  const embeddedChunks = Number(policyStats.embeddedChunks ?? 0);
  const embeddingCoveragePct =
    totalChunks > 0 ? Number(((embeddedChunks / totalChunks) * 100).toFixed(1)) : 0;

  res.json({
    advisoryDisclaimer: ADVISORY_DISCLAIMER,
    ragCorpus: {
      totalChunks,
      embeddedChunks,
      embeddingCoveragePct,
      fromDatabase: Boolean(policyStats.fromDatabase),
      byLaw: policyStats.byLaw ?? [],
      fusionMethod: embeddedChunks > 0 ? "rrf" : "lexical",
      fusionFormula:
        "Reciprocal Rank Fusion (RRF, k = 60) combining IDF-weighted lexical scoring + Filipino/Taglish synonym expansion + exact section-number boosting with floor-shifted cosine vector similarity (floor = 0.52).",
      minGroundingScore: MIN_GROUNDING_SCORE,
      dynamicPolicyContextChunks: 2,
    },
    modelRouting: {
      enabled: aiConfig.enabled,
      configured: aiConfig.configured,
      fastTierModel: aiConfig.fastModel,
      deepTierModel: aiConfig.model,
      embeddingModel: aiConfig.embeddingModel,
      fallbackModels: aiConfig.fallbackModels,
      activeModel: modelHealth.activeModel,
      healthyCandidates: modelHealth.healthyCount,
      maxToolHops: MAX_AGENT_TOOL_HOPS,
      streamTimeoutMs: DEFAULT_STREAM_TIMEOUT_MS,
      cacheMinutes: aiConfig.cacheMinutes,
      retentionDays: aiConfig.retentionDays,
      routingPolicy:
        "Fast tier handles single-record compliance checks and quick statutory lookups (0 thinking budget). Deep tier handles Executive Briefs, What-If division budget simulations, multi-turn threads, and multi-department synthesis (512 thinking budget).",
    },
    activeLguParameters: {
      lguType: thresholds.lguType,
      incomeClass: thresholds.incomeClass,
      svpCeiling: thresholds.svpCeiling,
      directAcquisitionCeiling: thresholds.directAcquisitionCeiling,
      postingExemptionCeiling: thresholds.postingExemptionCeiling,
      prebidFloor: thresholds.prebidFloor,
      capitalizationThreshold: thresholds.capitalizationThreshold,
      marketScopingGateMode: marketScopingPolicy.gateMode,
      marketScopingAbcVarianceWarningPct: marketScopingPolicy.abcVarianceWarningPct,
    },
    readOnlyTools: AI_TOOL_SPEC_LIST,
    deterministicRiskRules: [
      {
        family: "Year-End Reversion & Unprogrammed Funds",
        legalBasis: "LGC (RA 7160) Sec. 322 & RA 12009 IRR Sec. 50.3 / 51.1",
        summary:
          "Compares remaining calendar days in the fiscal year against minimum statutory procurement timelines (posting + pre-bid + evaluation) and flags MOOE/PS lines that revert on Dec 31 separately from continuing Capital Outlay.",
      },
      {
        family: "Contract Splitting (Single-Unit & Cross-Division)",
        legalBasis: "RA 12009 IRR Sec. 22 & Sec. 34.2",
        summary:
          "Scans 30-day rolling windows of Purchase Requisitions within each unit AND across sibling divisions under the same parent department whenever combined PR totals exceed the LGU SVP ceiling.",
      },
      {
        family: "Post-Opening Bidding & Award Concentration",
        legalBasis: "RA 12009 IRR Sec. 54.1, Sec. 59 & Sec. 65",
        summary:
          "Strictly ignores sealed financial bids (financialSealed !== false). Checks unsealed post-opening bids for tight ABC clustering (>=98–99% of ceiling), single-bidder tenders, and vendor award concentration (requires >= 3 valid awards).",
      },
      {
        family: "Operational Compliance Bottlenecks",
        legalBasis: "RA 12009 IRR Sec. 7.6, Sec. 64, Sec. 71 & Sec. 83–85",
        summary:
          "Tracks pending protests blocking NOA, two-failed-bidding negotiations, delayed contracts with centavo-exact Liquidated Damages (0.1%/day), stalled PRs (>=14/30 days), and Early Procurement Activity (EPA) award holds.",
      },
      {
        family: "Market Scoping Readiness & Price Diagnostics",
        legalBasis: "RA 12009 Sec. 10, IRR Sec. 10.4 & GPPB Res. No. 03-2025",
        summary:
          "Evaluates 11 deterministic checks including missing/expired studies, ABC exceeding normalized market median (>15% configurable), single-source market funnel risk, restrictive specifications, and incomplete GPPB Sec. 10.4 matrix.",
      },
    ],
    privacyAndSecurityGuardrails: [
      "Zero PII Transmission: Strict whitelist projection (sanitizeDssPayloadForAi) and regex scrubbing strip emails, IPv4 addresses, TINs, phone numbers, supplier contact persons, and vendor business names before any external model call.",
      "Strict Sealed-Bid Isolation: Financial bid prices are never queried or exposed while Bid.financialSealed !== false or before official BAC bid opening (RA 12009 IRR Sec. 54.1 / Sec. 58).",
      `Read-Only Tool Boundary: All ${AI_TOOL_SPEC_LIST.length} AI function-calling tools are read-only; zero database mutations, approvals, verifications, obligations, or awards can be executed by AI.`,
      "Department & Division RBAC Isolation: Inline co-pilot and workflow tools enforce getAccessibleDepartmentIds / assertDepartmentScope on the backend, returning HTTP 403 on cross-department requests before invoking Gemini.",
      "Post-Generation Verification: Every statutory citation is cross-checked against retrieved chunks (rejecting repealed RA 9184 or invented sections), and every peso figure is verified against deterministic backend numbers.",
    ],
    statutoryHardStops: [
      "Cannot select, rank, or recommend a winning bidder or contractor (RA 12009 IRR Sec. 65).",
      "Cannot reveal, decrypt, or unmask sealed financial bids or blind bidder identities (IRR Sec. 54.1 & Sec. 58).",
      "Cannot advise on splitting contracts or bypassing PhilGEPS posting, pre-bid conferences, or LGC Sec. 344 certifications (IRR Sec. 22 & LGC Sec. 344).",
      "Blocks prompt-injection attempts and refuses out-of-scope non-procurement trivia.",
    ],
  });
};
