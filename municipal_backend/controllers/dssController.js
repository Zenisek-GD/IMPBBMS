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
import { AiAdvisoryLog } from "../models/aiDssModel.js";
import { getLguProfile } from "../models/systemSettingModel.js";
import { buildLedger } from "../services/budgetLedger.js";
import { fiscalYearFilter, sumMoney } from "../services/financialCalculations.js";
import { computeDssRiskSignals, resolveLguThresholds } from "../services/dssRiskEngine.js";
import { getPolicyIndexStats } from "../services/policyRag.js";
import {
  getAiConfig,
  getModelHealthSummary,
  findCachedExecutiveBrief,
  generateExecutiveBrief,
  answerPolicyQuestion,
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

export const buildDssOverview = async (rawFiscalYear, { user = null } = {}) => {
  const fiscalYear = fiscalYearFilter(rawFiscalYear);
  const [entries, ledger, lgu, policyStats, securityAlertSummary] = await Promise.all([
    AppEntry.findAll({
      where: {
        ...(fiscalYear === null
          ? {}
          : { [Op.or]: [{ "$appropriation.fiscalYear$": fiscalYear }, { appropriationId: null, fiscalYear }] }),
        status: { [Op.in]: ["approved", "locked"] },
      },
      include: [
        { model: Department, as: "implementingUnit" },
        { model: Appropriation, as: "appropriation", attributes: ["fiscalYear", "expenseClass", "title", "ordinanceNo"] },
      ],
      order: [["id", "ASC"]],
    }),
    buildLedger({ fiscalYear: fiscalYear ?? "all" }),
    getLguProfile(),
    getPolicyIndexStats(),
    userCanViewSecuritySummary(user) ? buildSanitizedSecuritySummary() : Promise.resolve(null),
  ]);

  const entryIds = entries.map((row) => row.id);
  const prs = entryIds.length
    ? await PrHeader.findAll({
        where: { appEntryId: { [Op.in]: entryIds } },
        include: [
          { model: PrLineItem, as: "lineItems" },
          { model: Department, as: "department", attributes: ["id", "code", "name"] },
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
        unexpended: office.unexpended,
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
    lgu,
  });

  const aiConfig = getAiConfig();
  const modelHealth = getModelHealthSummary();
  const lguThresholds = resolveLguThresholds(lgu);

  return {
    fiscalYear: fiscalYear ?? "all",
    sampleSize: { appEntries: entries.length, requisitions: prs.length, procurements: rfqs.length },
    thin: prs.length < MIN_SAMPLE_FOR_TRENDS,
    lguThresholds,
    headline: {
      totalAppropriated: ledger.totals.appropriated,
      totalPlanned: ledger.totals.programmed,
      totalSupplierPaid: ledger.totals.supplierPaid,
      totalGrossExpenses: ledger.totals.grossExpenses,
      totalAvailable: ledger.totals.unallocated,
      totalRemaining: ledger.totals.unexpended,
      recognizedSavings: ledger.totals.recognizedSavings,
      totalObligated: ledger.totals.obligated,
      totalTaxesWithheld: ledger.totals.taxesWithheld,
      totalRetention: ledger.totals.retention,
      totalUnpaid: ledger.totals.unpaid,
      totalAllocated,
      totalDisbursed,
      utilisationRatio: ledger.totals.appropriated > 0 ? Number((totalDisbursed / ledger.totals.appropriated).toFixed(4)) : 0,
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
      activeModel: modelHealth.activeModel,
      fallbackModels: aiConfig.fallbackModels,
      embeddingModel: aiConfig.embeddingModel,
      indexedChunks: policyStats.indexedChunks,
      embeddedChunks: policyStats.embeddedChunks,
      retrievalMode: policyStats.embeddedChunks > 0 ? "hybrid" : "lexical",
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
