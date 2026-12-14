import { cents, difference, fiscalYearFilter, money } from "../services/financialCalculations.js";
import { Op } from "sequelize";
import { outsideAcademicCase } from "../services/academicCase.js";
import { AppEntry, AppEvidenceWorksheet, QUARTERS, PLAN_STAGE_LABELS, PLAN_CYCLE_LABELS, PLAN_STAGES } from "../models/appEntryModel.js";
import { Department } from "../models/departmentModel.js";
import { User } from "../models/userModel.js";
import { getLguProfile } from "../models/systemSettingModel.js";
import { scheduleError, officeScheduleError } from "../services/planSchedule.js";
import { procurementAmountError, suggestProcurementMode } from "../services/procurementThresholds.js";
import { Appropriation } from "../models/appropriationModel.js";
import { AipEntry, InvestmentProgram } from "../models/investmentProgramModel.js";
import { BudgetProposalLine, BudgetProposal, ExecutiveBudget } from "../models/budgetPreparationModel.js";
import { PrHeader } from "../models/prModel.js";
import { LIVE_PR_STATUSES } from "../services/prWorkflow.js";
import { programmedFor } from "../services/budgetLedger.js";
import {
  evaluateTransition,
  permissionForTransition,
  isEditable,
  RELEASED_APP_STATUSES,
} from "../services/appWorkflow.js";
import { notifyUsers, NOTIFICATION_EVENTS } from "../services/notifier.js";
import { AUDIT_ACTIONS, withAuditTransaction } from "../services/auditLog.js";
import { assertBacAction, committeeSnapshot } from "../services/procurementGovernance.js";
import { actorAudit, workflowError } from "../services/workflowSupport.js";
import { parseListParams, pageEnvelope, searchCondition } from "../services/listQuery.js";
import {
  APP_CENTRAL_PERMISSIONS,
  activeDepartment,
  assertDepartmentScope,
  getAccessibleDepartmentIds,
  intersectDepartmentFilter,
  recordState,
  resolveDepartmentAndParent,
} from "../services/requisitionRecords.js";
import { assertUnitCanChargeAppropriation } from "../services/divisionAllocations.js";
import { justificationError, missingOptionalValue, placeholderAnswer } from "../services/procurementInformation.js";
import { evidenceUpdate, procurementEvidence } from "../services/procurementEvidence.js";
import { isFy2025HistoricalAward } from "../services/historicalAwards.js";
import { assertRecoveryNotHeld, recoveryField } from "../services/procurementRecovery.js";
import { MarketScoping } from "../models/marketScopingModel.js";
import {
  loadMarketScopingPolicy,
  summarizeMarketScopingForAppEntry,
  evaluateAppMarketScopingGate,
} from "../services/marketScopingPolicy.js";

// IRR Sec. 7.7 — the lump sum for foreseeable emergencies "shall not be more
// than four percent (4%) of the Procuring Entity's total appropriations for
// MOOE".
const CONTINGENCY_RATE = 0.04;

const MARKET_SCOPING_SUMMARY_ATTRS = [
  "category", "departmentId", "fiscalYear",
  "id",
  "referenceNo",
  "version",
  "title",
  "status",
  "appEntryId",
  "isLatestRevision",
  "validUntil",
  "comparableObservationCount",
  "minTotalPrice",
  "medianTotalPrice",
  "maxTotalPrice",
  "averageTotalPrice",
  "abcMedianDiff",
  "abcMedianDiffPct",
  "suppliersIdentifiedCount",
  "suppliersCapableCount",
  "verifiedAt",
  "completedAt",
];

const loadLinkedStudiesMap = async (entries, { transaction } = {}) => {
  const ids = [...new Set((entries ?? []).map((e) => Number(e?.id)).filter((id) => Number.isInteger(id) && id > 0))];
  const map = new Map();
  if (!ids.length) return map;
  try {
    const studies = await MarketScoping.findAll({
      where: { appEntryId: { [Op.in]: ids }, isLatestRevision: true },
      attributes: MARKET_SCOPING_SUMMARY_ATTRS,
      lock: transaction?.LOCK?.UPDATE,
      order: [["version", "DESC"], ["id", "DESC"]],
      transaction,
    });
    for (const study of studies ?? []) {
      const key = Number(study.appEntryId);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(study);
    }
  } catch (err) {
    // Allow pre-migration databases without MarketScopings table to keep reading APP entries
    if (err?.parent?.code !== "ER_NO_SUCH_TABLE" && err?.original?.code !== "ER_NO_SUCH_TABLE") {
      throw err;
    }
  }
  return map;
};

const serialize = (entry, { marketScopingStudies = null, marketScopingPolicy = null } = {}) => ({
  id: entry.id,
  projectTitle: entry.projectTitle,
  description: entry.description,
  categoryDetails: entry.categoryDetails,
  mfoId: entry.mfoId,
  papCode: entry.papCode,
  uacsCode: entry.uacsCode,
  category: entry.category,
  procurementMode: entry.procurementMode,
  abc: entry.abc == null ? null : Number(entry.abc),
  unit: entry.unit,
  quantity: entry.quantity,
  fundSource: entry.fundSource,
  accountCode: entry.accountCode,
  sourcingProfile: entry.sourcingProfile,
  procurementSchedule: entry.procurementSchedule,
  scopingCopy: entry.scopingCopy,
  targetStartQuarter: entry.targetStartQuarter,
  targetCompletionQuarter: entry.targetCompletionQuarter,
  justification: entry.justification,
  justificationStatus: entry.justificationStatus,
  fiscalYear: entry.fiscalYear,
  status: entry.status,
  planStage: entry.planStage,
  planStageLabel: PLAN_STAGE_LABELS[entry.planStage] ?? null,
  planCycle: entry.planCycle,
  planCycleLabel: PLAN_CYCLE_LABELS[entry.planCycle] ?? null,
  // IRR Sec. 7.7.2(i) — whether this project runs as an Early Procurement
  // Activity, i.e. everything short of award before the ordinance is enacted.
  earlyProcurement: entry.earlyProcurement,
  bidEvaluationCriteria: entry.bidEvaluationCriteria,
  procurementStrategy: entry.procurementStrategy,
  modeRecommendedAt: entry.modeRecommendedAt,
  modeRecommendationBasis: entry.modeRecommendationBasis,
  postedAt: entry.postedAt,
  gppbSubmittedAt: entry.gppbSubmittedAt,
  indicativeOriginId: entry.indicativeOriginId ?? null,
  indicativeOrigin: entry.indicativeOrigin
    ? {
        id: entry.indicativeOrigin.id,
        projectTitle: entry.indicativeOrigin.projectTitle,
        abc: entry.indicativeOrigin.abc == null ? null : Number(entry.indicativeOrigin.abc),
        status: entry.indicativeOrigin.status,
        planCycle: entry.indicativeOrigin.planCycle,
        planStage: entry.indicativeOrigin.planStage,
        abcVariance:
          entry.indicativeOrigin.abc != null && entry.abc != null
            ? difference(entry.abc, entry.indicativeOrigin.abc)
            : null,
      }
    : null,
  budgetProposalLineId: entry.budgetProposalLineId ?? null,
  budgetProposalLine: entry.budgetProposalLine
    ? {
        id: entry.budgetProposalLine.id,
        title: entry.budgetProposalLine.title,
        expenseClass: entry.budgetProposalLine.expenseClass,
        fund: entry.budgetProposalLine.fund,
        papCode: entry.budgetProposalLine.papCode ?? null,
        uacsCode: entry.budgetProposalLine.uacsCode ?? null,
        proposedAmount: Number(entry.budgetProposalLine.proposedAmount ?? 0),
        recommendedAmount:
          entry.budgetProposalLine.recommendedAmount == null
            ? null
            : Number(entry.budgetProposalLine.recommendedAmount),
        finalAmount:
          entry.budgetProposalLine.finalAmount == null
            ? null
            : Number(entry.budgetProposalLine.finalAmount),
        proposalId: entry.budgetProposalLine.budgetProposalId,
        proposalStatus: entry.budgetProposalLine.proposal?.status ?? null,
        fiscalYear: entry.budgetProposalLine.proposal?.budget?.fiscalYear ?? null,
        ordinanceNo: entry.budgetProposalLine.proposal?.budget?.ordinanceNo ?? null,
        departmentId: entry.budgetProposalLine.proposal?.departmentId ?? null,
        departmentName: entry.budgetProposalLine.proposal?.office?.name ?? null,
        divisionId: entry.budgetProposalLine.divisionId ?? null,
        divisionName: entry.budgetProposalLine.division?.name ?? null,
        aipEntryId: entry.budgetProposalLine.aipEntryId ?? null,
      }
    : null,
  isPpmpStage: entry.planStage === "ppmp",
  isConsolidatedAppStage: ["indicativeApp", "updatedIndicativeApp", "finalApp"].includes(entry.planStage),
  returnRemarks: entry.returnRemarks,
  lockedAt: entry.lockedAt,
  implementingUnitId: entry.implementingUnitId,
  implementingUnitName: entry.implementingUnit?.name ?? null,
  implementingUnitCode: entry.implementingUnit?.code ?? null,
  createdById: entry.createdById ?? null,
  createdByName: entry.createdBy?.name ?? null,
  recoveryImport: entry.recoveryImport ?? null,
  editable: isEditable(entry.status) && !entry.recoveryImport?.hold,
  // The budget line this plan is charged against.
  appropriationId: entry.appropriationId ?? null,
  appropriationOrdinanceNo: entry.appropriation?.ordinanceNo ?? null,
  appropriationTitle: entry.appropriation?.title ?? null,
  appropriationExpenseClass: entry.appropriation?.expenseClass ?? null,
  // The investment-program project this procurement serves — the other half of
  // the authority: the appropriation says the money exists, this says it was
  // programmed for this purpose.
  aipEntryId: entry.aipEntryId ?? null,
  aipEntryTitle: entry.aipEntry?.title ?? null,
  expectedOutput: entry.aipEntry?.expectedOutput ?? recoveryField(entry.recoveryImport, "Expected Output"),
  revisionRemarks: entry.revisionRemarks,
  revisedAt: entry.revisedAt,
  cancelledAt: entry.cancelledAt,
  marketScoping: marketScopingStudies
    ? summarizeMarketScopingForAppEntry(entry, marketScopingStudies, marketScopingPolicy)
    : null,
});

const withIncludes = {
  include: [
    { model: Department, as: "implementingUnit" },
    { model: User, as: "createdBy", attributes: ["id", "name"] },
    { model: Appropriation, as: "appropriation" },
    { model: AipEntry, as: "aipEntry" },
    {
      model: AppEntry,
      as: "indicativeOrigin",
      attributes: ["id", "projectTitle", "abc", "status", "planCycle", "planStage", "budgetProposalLineId"],
    },
    {
      model: BudgetProposalLine,
      as: "budgetProposalLine",
      include: [
        {
          model: BudgetProposal,
          as: "proposal",
          include: [
            { model: ExecutiveBudget, as: "budget", attributes: ["id", "fiscalYear", "status", "ordinanceNo"] },
            { model: Department, as: "office", attributes: ["id", "code", "name"] },
          ],
        },
        { model: Department, as: "division", attributes: ["id", "code", "name"] },
      ],
    },
  ],
};

// ── What an office may actually write on a plan line ─────────────────────────
// `status`, `planStage`, `lockedAt`, `revisedAt`, `cancelledAt` and the remarks
// fields all belong to the state machine. Spreading the request body let a
// requester holding only `app.create` PATCH a draft straight to
// status "locked" / planStage "finalApp", skipping consolidation, the Budget
// Officer's certification and the Mayor's approval in one call.
const EDITABLE_APP_FIELDS = [
  "projectTitle",
  "description",
  "categoryDetails",
  "mfoId",
  "papCode",
  "uacsCode",
  "category",
  "procurementMode",
  "abc",
  "unit",
  "quantity",
  "fundSource",
  "accountCode",
  "sourcingProfile", "procurementSchedule",
  "targetStartQuarter",
  "targetCompletionQuarter",
  "justification",
  "justificationStatus",
  "fiscalYear",
  "implementingUnitId",
  "appropriationId",
  "aipEntryId",
  // IRR Sec. 7.7 — the indicative cycle and the fields the Indicative APP is
  // required to carry.
  "planCycle",
  "earlyProcurement",
  "bidEvaluationCriteria",
  "procurementStrategy",
  "indicativeOriginId",
  "budgetProposalLineId",
];

const pickEditable = (body, allowed) =>
  Object.fromEntries(Object.entries(body ?? {}).filter(([key]) => allowed.includes(key)));

// An APP entry is a plan to spend appropriated money. Before the appropriation
// register existed there was nothing to check that plan against, so the APP
// could plan more procurement than the LGU had budget for and nothing would
// object. Two things are verified here:
//
//   · the line exists and is enacted — a draft ordinance authorises nothing
//   · the ABC fits in what that line has not already been planned against
//
// Note this is *programmed* against, not *obligated* against. Planning and
// committing are different acts checked at different moments: this one guards
// the plan, and the Budget Officer's certification later guards the commitment.
const validateAppropriation = async (appropriationId, abc, { excludeAppEntryId, cycle = "final", fiscalYear, transaction } = {}) => {
  // ── The indicative cycle (IRR Sec. 7.7.1–7.7.2) ────────────────────────────
  // An indicative PPMP exists precisely because nothing has been appropriated
  // yet: it is prepared to SUPPORT the budget proposal. Requiring an enacted
  // appropriation here is what previously collapsed all three plan stages into
  // the post-enactment one and made the "indicative APP" indicative of nothing.
  //
  // The indicative line is still not unbounded — it is measured against the
  // office's budget proposal instead, one layer up the same chain.
  if (cycle === "indicative") {
    if (appropriationId) {
      return {
        error:
          "An indicative PPMP line is filed before the ordinance exists and must not cite an " +
          "appropriation. Cite the budget proposal line it supports instead.",
      };
    }
    return { balance: null };
  }

  if (!appropriationId) {
    return { error: "An appropriation line is required. A plan cannot be filed against no budget." };
  }

  const balance = await programmedFor(Number(appropriationId), { excludeAppEntryId, transaction });
  if (!balance) return { error: "That appropriation line does not exist." };

  if (balance.status !== "enacted") {
    return {
      error: `Ordinance ${balance.ordinanceNo} is "${balance.status}". Only an enacted appropriation can be planned against.`,
    };
  }

  if (Number(balance.fiscalYear) !== Number(fiscalYear)) {
    return { error: `Ordinance ${balance.ordinanceNo} is for FY ${balance.fiscalYear}, not FY ${fiscalYear}.` };
  }

  if (Number(abc) > balance.unprogrammed) {
    return {
      error:
        `An ABC of ₱${Number(abc).toLocaleString()} exceeds the ₱${balance.unprogrammed.toLocaleString()} ` +
        `still unprogrammed under ${balance.ordinanceNo} (₱${balance.amount.toLocaleString()} appropriated, ` +
        `₱${balance.programmed.toLocaleString()} already planned).`,
      balance,
    };
  }

  return { balance };
};

// The other half of the authority check. The appropriation says the money
// exists; the investment program says the municipality actually planned to
// spend it on this. Without both, an office could file a PPMP line for anything
// at all so long as some budget line had room — which is how an appropriation
// for a health centre ends up buying something else entirely.
const validateAipLink = async (aipEntryId, fiscalYear, { transaction } = {}) => {
  if (!aipEntryId) {
    return {
      error:
        "An investment program entry is required. A PPMP line must procure for a project the LGU programmed.",
    };
  }

  const aipEntry = await AipEntry.findByPk(Number(aipEntryId), {
    include: [{ model: InvestmentProgram, as: "program" }], transaction,
  });
  if (!aipEntry) return { error: "That investment program entry does not exist." };

  if (aipEntry.program?.status !== "adopted") {
    return { error: "That entry belongs to an investment program that has not been adopted." };
  }
  if (aipEntry.status !== "planned") {
    return { error: "That investment program entry has been dropped." };
  }
  if (fiscalYear && aipEntry.program.fiscalYear !== Number(fiscalYear)) {
    return {
      error: `That entry is from the ${aipEntry.program.fiscalYear} investment program, not ${fiscalYear}.`,
    };
  }

  return { aipEntry };
};

// Requisitions that are still live against this plan line. Reopening or
// cancelling a line that money has already been committed against would leave
// those requisitions charged to a plan that no longer exists.
const liveRequisitionsFor = (appEntryId, transaction) =>
  PrHeader.findAll({
    where: { appEntryId, status: { [Op.in]: LIVE_PR_STATUSES } },
    attributes: ["id", "prNumber", "status"], transaction,
  });

// Section 4.3 validation rules, enforced server-side.
const validateEntry = ({ fiscalYear, abc, targetStartQuarter, targetCompletionQuarter, procurementMode, justification, justificationStatus, projectTitle, category, categoryDetails }, { draft }) => {
  if (typeof projectTitle !== "string" || !projectTitle.trim() || placeholderAnswer(projectTitle)) return "Project title is required.";
  if ((!draft || category != null) && !["goods", "infrastructure", "consulting"].includes(category)) return "Select a procurement category.";
  if ((!draft || procurementMode != null) && (typeof procurementMode !== "string" || !procurementMode.trim() || placeholderAnswer(procurementMode))) return "Select a procurement mode.";
  if (categoryDetails != null && (typeof categoryDetails !== "string" || categoryDetails.length > 255)) return "Category details must be text of at most 255 characters.";
  if (justification != null && typeof justification !== "string") return "The procurement mode justification must be text.";
  if (fiscalYear !== undefined && (!Number.isInteger(Number(fiscalYear)) || Number(fiscalYear) < 2000 || Number(fiscalYear) > 2100)) {
    return "A valid fiscal year is required.";
  }
  if (!draft && abc == null) return "ABC is required.";

  const numericAbc = Number(abc);
  if (abc != null && !Number.isFinite(numericAbc)) return "ABC must be a finite number.";
  // Section 4.3: "ABC must be greater than 0."
  if (abc != null && numericAbc <= 0) return "ABC must be greater than 0.";

  if ((!draft || targetStartQuarter != null) && !QUARTERS.includes(targetStartQuarter)) return "Select a valid target start quarter.";
  if ((!draft || targetCompletionQuarter != null) && !QUARTERS.includes(targetCompletionQuarter)) return "Select a valid target completion quarter.";

  // Section 4.3: start quarter must not be after the completion quarter.
  if (targetStartQuarter && targetCompletionQuarter && QUARTERS.indexOf(targetStartQuarter) > QUARTERS.indexOf(targetCompletionQuarter)) {
    return "Target start quarter must not be after the target completion quarter.";
  }

  // Section 4.3: alternative procurement modes require a justification.
  const reasonError = justificationError({ status: justificationStatus, text: justification, applicable: procurementMode && procurementMode !== "competitiveBidding", label: "Alternative procurement mode justification", draft });
  if (reasonError) return reasonError;

  return null;
};

// ── The mode on the plan, measured against the ceilings ──────────────────────
// IRR Sec. 7.7.2 makes the mode a required field of the Indicative APP and puts
// the recommendation with the BAC. The requesting office was choosing it here
// with nothing checking it against the Sec. 32/34 ceilings, and the committee
// later determined a mode again on the requisition with nothing reconciling the
// two — so the plan could advertise Competitive Bidding while the requisition
// was determined Small Value Procurement and no one would be told.
//
// This does not overrule the office: an alternative mode may be justified on
// grounds the ABC alone cannot express. It refuses only the silent mismatch.
const validateModeAgainstCeilings = async (entry) => {
  const mode = entry.procurementMode;
  if (!mode) return null;

  const lgu = await getLguProfile();
  const suggestion = suggestProcurementMode(Number(entry.abc), lgu, entry.category, entry.sourcingProfile);
  const issue = suggestion.ineligible[mode] || procurementAmountError(entry.abc, mode, lgu, entry.category);
  if (issue) return issue;

  if (mode === suggestion.suggested) return null;

  // Competitive Bidding is always lawfully available — it is the default mode
  // and narrowing downward is what the ceilings govern, never upward.
  if (mode === "competitiveBidding") return null;

  if (!entry.justification?.trim()) {
    return (
      `The ceilings indicate ${suggestion.suggested} for an ABC of ` +
      `₱${Number(entry.abc).toLocaleString()} (${suggestion.rationale}) but this line specifies ${mode}. ` +
      `Record why.`
    );
  }

  return null;
};

const effectiveProposalCeiling = (line) => {
  if (!line) return 0;
  if (line.finalAmount != null) return Number(line.finalAmount);
  if (line.recommendedAmount != null) return Number(line.recommendedAmount);
  return Number(line.proposedAmount ?? 0);
};

const proposalLineBalanceFor = async (lineId, { excludeAppEntryId, transaction } = {}) => {
  const line = await BudgetProposalLine.findByPk(Number(lineId), {
    include: [
      {
        model: BudgetProposal,
        as: "proposal",
        include: [
          { model: ExecutiveBudget, as: "budget" },
          { model: Department, as: "office" },
        ],
      },
      { model: Department, as: "division" },
      { model: AipEntry, as: "aipEntry" },
    ],
    transaction,
  });
  if (!line) return null;

  const where = {
    budgetProposalLineId: line.id,
    planCycle: "indicative",
    status: { [Op.notIn]: RELEASED_APP_STATUSES },
  };
  if (excludeAppEntryId) where.id = { [Op.ne]: Number(excludeAppEntryId) };

  const activeRows = await AppEntry.findAll({
    where,
    attributes: ["id", "abc"],
    transaction,
  });
  const ceilingPesos = effectiveProposalCeiling(line);
  const ceilingCents = cents(ceilingPesos);
  const committedCents = activeRows.reduce((sum, row) => sum + cents(row.abc ?? 0), 0);
  const remainingCents = ceilingCents - committedCents;

  return {
    line,
    ceiling: ceilingPesos,
    ceilingCents,
    committed: committedCents / 100,
    committedCents,
    remaining: remainingCents / 100,
    remainingCents,
  };
};

const listBaseScopeWhere = async (req, query = {}) => {
  const { fiscalYear, status, department, search, planCycle, planStage, view, budgetProposalLineId } = query;
  const where = {};

  const year = fiscalYearFilter(fiscalYear);
  if (year !== null) where.fiscalYear = year;
  if (status) where.status = status;
  if (department) where.implementingUnitId = Number(department);
  if (query.procurementMode) where.procurementMode = query.procurementMode;
  if (query.targetStartQuarter) where.targetStartQuarter = query.targetStartQuarter;
  if (planCycle && ["indicative", "final"].includes(planCycle)) where.planCycle = planCycle;
  if (budgetProposalLineId && Number.isInteger(Number(budgetProposalLineId))) {
    where.budgetProposalLineId = Number(budgetProposalLineId);
  }
  if (view === "ppmp") {
    where.planStage = "ppmp";
  } else if (view === "consolidatedApp") {
    if (planStage && ["indicativeApp", "updatedIndicativeApp", "finalApp"].includes(planStage)) {
      where.planStage = planStage;
    } else {
      where.planStage = { [Op.in]: ["indicativeApp", "updatedIndicativeApp", "finalApp"] };
    }
  } else if (planStage && PLAN_STAGES.includes(planStage)) {
    where.planStage = planStage;
  }

  const searched = searchCondition(search, ["projectTitle", "description", "fundSource", "accountCode"]);
  if (searched) Object.assign(where, searched);

  // Section 2.2: observers see approved/published entries only.
  if (!req.permissions.has("app.view") && req.permissions.has("app.viewPublished")) {
    where.status = { [Op.in]: ["approved", "locked"] };
    where[Op.and] = [outsideAcademicCase];
  }

  // A requester without a wider view sees only their own department's entries
  // (or parent head's central + child divisions).
  const canSeeAll = ["app.consolidate", "app.certify", "app.approve", "audit.viewAll"].some((permission) =>
    req.permissions.has(permission)
  );
  if (!canSeeAll && req.permissions.has("app.create")) {
    const accessibleIds = await getAccessibleDepartmentIds(req);
    where.implementingUnitId = intersectDepartmentFilter(department, accessibleIds);
  }

  return where;
};

export const listAppEntries = async (req, res) => {
  const where = await listBaseScopeWhere(req, req.query);

  const paged = ["page", "pageSize", "sort"].some((key) => req.query[key] !== undefined);
  const marketScopingPolicy = await loadMarketScopingPolicy();
  if (!paged) {
    const entries = await AppEntry.findAll({ where, ...withIncludes, order: [["createdAt", "DESC"]] });
    const msMap = await loadLinkedStudiesMap(entries);
    return res.json(
      entries.map((entry) =>
        serialize(entry, {
          marketScopingStudies: msMap.get(Number(entry.id)) ?? [],
          marketScopingPolicy,
        })
      )
    );
  }
  const page = parseListParams(req.query, {
    sorts: { projectTitle: "projectTitle", abc: "abc", targetStartQuarter: "targetStartQuarter", status: "status", createdAt: "createdAt" },
    defaultSort: { field: "createdAt", direction: "desc" },
  });
  const { count, rows } = await AppEntry.findAndCountAll({ where, ...withIncludes, ...page, distinct: true });
  const msMap = await loadLinkedStudiesMap(rows);
  res.json(
    pageEnvelope({
      rows: rows.map((entry) =>
        serialize(entry, {
          marketScopingStudies: msMap.get(Number(entry.id)) ?? [],
          marketScopingPolicy,
        })
      ),
      total: count,
      page: page.page,
      pageSize: page.pageSize,
    })
  );
};

export const getAppSummary = async (req, res) => {
  const where = await listBaseScopeWhere(req, {
    fiscalYear: req.query.fiscalYear,
    department: req.query.department,
  });
  const entries = await AppEntry.findAll({
    where,
    attributes: ["id", "abc", "status", "planStage", "planCycle", "gppbSubmittedAt", "indicativeOriginId"],
  });

  const carriedIndicativeIds = new Set(
    entries
      .filter((e) => e.planCycle === "final" && e.indicativeOriginId && !RELEASED_APP_STATUSES.includes(e.status))
      .map((e) => Number(e.indicativeOriginId))
  );

  let ppmpCount = 0;
  let ppmpDraftCount = 0;
  let ppmpAbcCents = 0;
  let consolidatedAppCount = 0;
  let indicativeAppCount = 0;
  let updatedIndicativeAppCount = 0;
  let finalAppCount = 0;
  let consolidatedAbcCents = 0;
  let readyForCarryForwardCount = 0;
  let gppbSubmittedCount = 0;

  for (const row of entries) {
    const active = !RELEASED_APP_STATUSES.includes(row.status);
    const abcCents = active && row.abc != null ? cents(row.abc) : 0;

    if (row.planStage === "ppmp") {
      ppmpCount += 1;
      if (["draft", "returned"].includes(row.status)) ppmpDraftCount += 1;
      ppmpAbcCents += abcCents;
    } else {
      consolidatedAppCount += 1;
      if (row.planStage === "indicativeApp") indicativeAppCount += 1;
      if (row.planStage === "updatedIndicativeApp") updatedIndicativeAppCount += 1;
      if (row.planStage === "finalApp") finalAppCount += 1;
      consolidatedAbcCents += abcCents;
      if (row.gppbSubmittedAt) gppbSubmittedCount += 1;
    }

    if (
      row.planCycle === "indicative" &&
      ["pendingConsolidation", "pendingBudgetCertification", "pendingHopeApproval", "approved", "locked"].includes(row.status) &&
      !carriedIndicativeIds.has(Number(row.id))
    ) {
      readyForCarryForwardCount += 1;
    }
  }

  res.json({
    ppmpCount,
    ppmpDraftCount,
    ppmpTotalAbc: ppmpAbcCents / 100,
    consolidatedAppCount,
    indicativeAppCount,
    updatedIndicativeAppCount,
    finalAppCount,
    consolidatedTotalAbc: consolidatedAbcCents / 100,
    readyForCarryForwardCount,
    gppbSubmittedCount,
  });
};

export const getProposalLineOptions = async (req, res) => {
  const year = fiscalYearFilter(req.query.fiscalYear);
  const canSeeAll = APP_CENTRAL_PERMISSIONS.some((permission) => req.permissions.has(permission));
  const accessibleIds = canSeeAll ? null : await getAccessibleDepartmentIds(req);

  const unitId = req.query.implementingUnitId ? Number(req.query.implementingUnitId) : null;
  let targetParentId = null;
  if (unitId) {
    if (!canSeeAll && accessibleIds && !accessibleIds.includes(unitId)) {
      throw workflowError("You may only inspect budget proposal lines for your authorized department.", 403);
    }
    const { parentId } = await resolveDepartmentAndParent(unitId);
    targetParentId = parentId;
  }

  const budgetWhere = {};
  if (year !== null) budgetWhere.fiscalYear = year;

  const proposalWhere = {};
  if (unitId) {
    const allowedDepts = targetParentId ? [unitId, targetParentId] : [unitId];
    proposalWhere.departmentId = { [Op.in]: allowedDepts };
  } else if (accessibleIds) {
    const parents = await Department.findAll({
      where: { id: { [Op.in]: accessibleIds } },
      attributes: ["id", "parentDepartmentId"],
    });
    const combinedIds = [
      ...new Set([
        ...accessibleIds,
        ...parents.map((d) => Number(d.parentDepartmentId)).filter(Boolean),
      ]),
    ];
    proposalWhere.departmentId = { [Op.in]: combinedIds };
  }

  const lines = await BudgetProposalLine.findAll({
    include: [
      {
        model: BudgetProposal,
        as: "proposal",
        where: proposalWhere,
        required: true,
        include: [
          { model: ExecutiveBudget, as: "budget", where: budgetWhere, required: true },
          { model: Department, as: "office", attributes: ["id", "code", "name"] },
        ],
      },
      { model: Department, as: "division", attributes: ["id", "code", "name"] },
      { model: AipEntry, as: "aipEntry", attributes: ["id", "reference", "title", "estimatedCost"] },
    ],
    order: [["id", "ASC"]],
  });

  const filteredLines = unitId
    ? lines.filter(
        (line) =>
          !line.divisionId ||
          Number(line.divisionId) === unitId ||
          Number(line.proposal?.departmentId) === unitId
      )
    : lines;

  const lineIds = filteredLines.map((line) => line.id);
  const committedByLine = new Map();
  const enactedAppByLine = new Map();

  if (lineIds.length) {
    const [indicativeRows, appropriations] = await Promise.all([
      AppEntry.findAll({
        where: {
          budgetProposalLineId: { [Op.in]: lineIds },
          planCycle: "indicative",
          status: { [Op.notIn]: RELEASED_APP_STATUSES },
        },
        attributes: ["budgetProposalLineId", "abc"],
      }),
      Appropriation.findAll({
        where: {
          budgetProposalLineId: { [Op.in]: lineIds },
          status: "enacted",
        },
        attributes: ["id", "ordinanceNo", "fiscalYear", "amount", "budgetProposalLineId", "departmentId"],
      }),
    ]);

    for (const row of indicativeRows) {
      const k = Number(row.budgetProposalLineId);
      committedByLine.set(k, (committedByLine.get(k) ?? 0) + cents(row.abc ?? 0));
    }
    for (const approp of appropriations) {
      const k = Number(approp.budgetProposalLineId);
      if (!enactedAppByLine.has(k)) enactedAppByLine.set(k, approp);
    }
  }

  res.json(
    filteredLines.map((line) => {
      const activeCeiling = effectiveProposalCeiling(line);
      const ceilingCents = cents(activeCeiling);
      const committedCents = committedByLine.get(Number(line.id)) ?? 0;
      const approp = enactedAppByLine.get(Number(line.id)) ?? null;
      return {
        id: line.id,
        title: line.title,
        expenseClass: line.expenseClass,
        fund: line.fund,
        papCode: line.papCode ?? null,
        uacsCode: line.uacsCode ?? null,
        proposedAmount: Number(line.proposedAmount ?? 0),
        recommendedAmount: line.recommendedAmount == null ? null : Number(line.recommendedAmount),
        finalAmount: line.finalAmount == null ? null : Number(line.finalAmount),
        activeCeiling,
        committedIndicativeAbc: committedCents / 100,
        remainingIndicativeBalance: (ceilingCents - committedCents) / 100,
        proposalId: line.budgetProposalId,
        proposalStatus: line.proposal?.status ?? null,
        fiscalYear: line.proposal?.budget?.fiscalYear ?? null,
        budgetStatus: line.proposal?.budget?.status ?? null,
        ordinanceNo: line.proposal?.budget?.ordinanceNo ?? null,
        departmentId: line.proposal?.departmentId ?? null,
        departmentName: line.proposal?.office?.name ?? null,
        departmentCode: line.proposal?.office?.code ?? null,
        divisionId: line.divisionId ?? null,
        divisionName: line.division?.name ?? null,
        aipEntryId: line.aipEntryId ?? null,
        aipReference: line.aipEntry?.reference ?? null,
        aipTitle: line.aipEntry?.title ?? null,
        linkedAppropriationId: approp?.id ?? null,
        linkedAppropriationOrdinanceNo: approp?.ordinanceNo ?? null,
      };
    })
  );
};

// ── Submission of the approved APP to the GPPB (Sec. 7.7.5) ──────────────────
// "The approved final APP shall be posted on the website of the Procuring
// Entity and submitted to the GPPB on or before the end of January of the
// budget year." Posting happens automatically on approval; this records the
// submission, which is a separate act with its own deadline.
export const recordGppbSubmission = async (req, res) => {
  const fiscalYear = Number(req.body?.fiscalYear ?? new Date().getFullYear());
  if (!Number.isInteger(fiscalYear) || fiscalYear < 2000 || fiscalYear > 2100) throw workflowError("A valid fiscal year is required.", 400);
  const reference = req.body?.reference?.trim() || null;
  const submittedAt = new Date(), deadline = new Date(Date.UTC(fiscalYear, 0, 31, 23, 59, 59));
  const result = await withAuditTransaction(async (transaction, audit) => {
    const entries = await AppEntry.findAll({ where: { fiscalYear, planCycle: "final", status: { [Op.in]: ["approved", "locked"] }, gppbSubmittedAt: null }, order: [["id", "ASC"]], transaction, lock: transaction.LOCK.UPDATE });
    if (!entries.length) throw workflowError(`No approved final APP lines for ${fiscalYear} remain awaiting GPPB submission.`);
    const beforeState = { entries: entries.map(recordState) };
    for (const entry of entries) await entry.update({ gppbSubmittedAt: submittedAt }, { transaction });
    await audit(actorAudit(req, { actionType: AUDIT_ACTIONS.APP_TRANSITION, entityRef: "appEntry", entityId: entries[0].id,
      summary: `FY ${fiscalYear} approved APP submitted to the GPPB`, beforeState, afterState: { entries: entries.map(recordState), fiscalYear, reference, submittedAt, late: submittedAt > deadline } }));
    return { fiscalYear, lines: entries.length, submittedAt, deadline, onTime: submittedAt <= deadline,
      notice: submittedAt > deadline ? "Submitted after the end-of-January deadline. The submission date is retained in the record." : "Submitted within the end-of-January deadline." };
  });
  res.json(result);
};

// IRR Sec. 7.7 — the APP "shall include provisions for foreseeable emergencies
// based on historical records", as a lump sum not exceeding four percent of the
// Procuring Entity's total appropriations for MOOE. Reported rather than
// created: the lump sum is an APP line the Secretariat files like any other,
// and what the system owes them is the ceiling and how much of it is used.
export const contingencyStatus = async (req, res) => {
  const fiscalYear = Number(req.query.fiscalYear) || new Date().getFullYear();

  const mooeTotal = Number(
    (await Appropriation.sum("amount", {
      where: { fiscalYear, expenseClass: "mooe", status: "enacted" },
    })) ?? 0
  );

  const contingencyUsed = Number(
    (await AppEntry.sum("abc", {
      where: {
        fiscalYear,
        planCycle: "final",
        category: "contingency",
        status: { [Op.notIn]: RELEASED_APP_STATUSES },
      },
    })) ?? 0
  );

  const ceiling = Math.round(mooeTotal * CONTINGENCY_RATE * 100) / 100;

  res.json({
    fiscalYear,
    mooeAppropriations: mooeTotal,
    rate: CONTINGENCY_RATE,
    ceiling,
    programmed: contingencyUsed,
    remaining: Math.max(0, ceiling - contingencyUsed),
    withinCeiling: contingencyUsed <= ceiling,
    citation: "IRR Sec. 7.7",
  });
};

export const getModeSuggestion = async (req, res) => {
  const abc = Number(req.query.abc);
  if (!abc || Number.isNaN(abc) || abc <= 0) {
    return res.status(400).json({ message: "Provide a positive ABC." });
  }

  const lgu = await getLguProfile();
  const category = ["goods", "infrastructure", "consulting"].includes(req.query.category) ? req.query.category : "all";
  res.json({ lgu, ...suggestProcurementMode(abc, lgu, category, req.query.sourcingProfile) });
};

const lockFundingLines = async (ids, transaction) => {
  for (const id of [...new Set(ids.filter(Boolean).map(Number))].sort((a, b) => a - b)) await Appropriation.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
};

const lockBudgetProposalLines = async (ids, transaction) => {
  for (const id of [...new Set(ids.filter(Boolean).map(Number))].sort((a, b) => a - b)) await BudgetProposalLine.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
};

const validatePlanLinks = async (payload, { excludeAppEntryId, transaction, draft = false } = {}) => {
  await activeDepartment(payload.implementingUnitId, { transaction });
  const { parentId } = await resolveDepartmentAndParent(payload.implementingUnitId, { transaction });
  const error = validateEntry(payload, { draft });
  if (error) throw workflowError(error, 400);
  if (!Number.isInteger(Number(payload.fiscalYear)) || Number(payload.fiscalYear) < 2000 || Number(payload.fiscalYear) > 2100) throw workflowError("A valid fiscal year is required.", 400);
  if (!["indicative", "final"].includes(payload.planCycle)) throw workflowError("Choose a valid procurement plan cycle.", 400);

  if (payload.budgetProposalLineId) {
    const balance = await proposalLineBalanceFor(payload.budgetProposalLineId, { excludeAppEntryId, transaction });
    if (!balance) throw workflowError("The cited budget proposal line does not exist.", 404);

    const { line } = balance;
    const proposalFiscalYear = line.proposal?.budget?.fiscalYear;
    if (Number(proposalFiscalYear) !== Number(payload.fiscalYear)) {
      throw workflowError(
        `Budget proposal line "${line.title}" belongs to FY ${proposalFiscalYear}, not FY ${payload.fiscalYear}.`,
        400
      );
    }

    const proposalDeptId = Number(line.proposal?.departmentId);
    const unitId = Number(payload.implementingUnitId);
    const unitBelongsToProposalDept = unitId === proposalDeptId || (parentId != null && Number(parentId) === proposalDeptId);
    if (!unitBelongsToProposalDept) {
      throw workflowError("The cited budget proposal line belongs to another department.", 400);
    }
    if (line.divisionId != null && Number(line.divisionId) !== unitId && unitId !== proposalDeptId) {
      throw workflowError("The cited budget proposal line is assigned to another division.", 400);
    }

    if (line.aipEntryId) {
      if (payload.aipEntryId && Number(line.aipEntryId) !== Number(payload.aipEntryId)) {
        throw workflowError("The cited budget proposal line is linked to a different investment program (AIP) entry.", 400);
      }
      if (!payload.aipEntryId) payload.aipEntryId = line.aipEntryId;
    }

    if (payload.planCycle === "indicative" && payload.abc != null) {
      if (cents(payload.abc) > balance.remainingCents) {
        throw workflowError(
          `An indicative ABC of ₱${money(payload.abc).toLocaleString()} exceeds the ₱${balance.remaining.toLocaleString()} ` +
            `remaining under proposal line "${line.title}" (₱${balance.ceiling.toLocaleString()} budgeted, ` +
            `₱${balance.committed.toLocaleString()} already planned in indicative PPMPs).`,
          400,
          { proposalLineBalance: balance }
        );
      }
    }
  }

  let fundingLine = null;
  if (!draft || payload.appropriationId) {
    const funding = await validateAppropriation(payload.appropriationId, payload.abc, { excludeAppEntryId, cycle: payload.planCycle, fiscalYear: payload.fiscalYear, transaction });
    if (funding.error) throw workflowError(funding.error, 400, { balance: funding.balance });
  }
  if (!draft || payload.aipEntryId) {
    const programmed = await validateAipLink(payload.aipEntryId, payload.fiscalYear, { transaction });
    if (programmed.error) throw workflowError(programmed.error, 400);
    if (
      programmed.aipEntry.implementingUnitId &&
      Number(programmed.aipEntry.implementingUnitId) !== Number(payload.implementingUnitId) &&
      Number(programmed.aipEntry.implementingUnitId) !== Number(parentId)
    ) {
      throw workflowError("The investment program entry belongs to another implementing department.", 400);
    }
  }
  if (payload.appropriationId) {
    fundingLine = await Appropriation.findByPk(payload.appropriationId, { transaction });
    if (fundingLine.fiscalYear !== Number(payload.fiscalYear)) throw workflowError("The appropriation and procurement plan must use the same fiscal year.", 400);
    if (
      payload.budgetProposalLineId &&
      fundingLine.budgetProposalLineId &&
      Number(fundingLine.budgetProposalLineId) !== Number(payload.budgetProposalLineId)
    ) {
      throw workflowError("The appropriation line cites a different budget proposal line than the PPMP.", 400);
    }
    if (!payload.budgetProposalLineId && fundingLine.budgetProposalLineId) {
      payload.budgetProposalLineId = fundingLine.budgetProposalLineId;
    }
    await assertUnitCanChargeAppropriation({
      appropriation: fundingLine,
      unitId: payload.implementingUnitId,
      amount: payload.abc ?? 0,
      track: "planning",
      excludeAppEntryId,
      transaction,
    });
  }
  if (payload.indicativeOriginId) {
    const origin = await AppEntry.findByPk(payload.indicativeOriginId, { transaction });
    const originUnitMatches = origin && (
      Number(origin.implementingUnitId) === Number(payload.implementingUnitId) ||
      Number(origin.implementingUnitId) === Number(parentId)
    );
    if (!origin || origin.planCycle !== "indicative" || origin.fiscalYear !== Number(payload.fiscalYear) || !originUnitMatches) {
      throw workflowError("The indicative origin must be a plan for the same department and fiscal year.", 400);
    }
    if (!payload.budgetProposalLineId && origin.budgetProposalLineId) {
      payload.budgetProposalLineId = origin.budgetProposalLineId;
    }
  }
  if (!draft) {
    const office = await Department.findByPk(payload.implementingUnitId,{ transaction });
    const parent = office?.parentDepartmentId ? await Department.findByPk(office.parentDepartmentId,{transaction}) : office;
    const issue = scheduleError(payload) || officeScheduleError(payload,parent?.code);
    if (issue) throw workflowError(issue, 400);
  }
  const modeError = draft ? null : await validateModeAgainstCeilings(payload);
  if (modeError) throw workflowError(modeError, 400);
};

const editablePlan = (body) => {
  const payload = pickEditable(body, EDITABLE_APP_FIELDS);
  for (const key of ["abc", "category", "procurementMode", "targetStartQuarter", "targetCompletionQuarter", "aipEntryId", "appropriationId", "budgetProposalLineId", "indicativeOriginId", "justificationStatus", "quantity", "justification"]) {
    if (Object.hasOwn(payload, key) && missingOptionalValue(payload[key])) payload[key] = null;
  }
  return payload;
};

export const createAppEntry = async (req, res) => {
  const payload = editablePlan(req.body);
  payload.implementingUnitId = Number(payload.implementingUnitId ?? req.currentUser.departmentId);
  payload.fiscalYear = Number(payload.fiscalYear ?? new Date().getFullYear());
  payload.planCycle = payload.planCycle ?? "final";
  payload.procurementMode ??= null;
  await assertDepartmentScope(req, payload.implementingUnitId, APP_CENTRAL_PERMISSIONS, "procurement plans");
  const entry = await withAuditTransaction(async (transaction, audit) => {
    await lockFundingLines([payload.appropriationId], transaction);
    await lockBudgetProposalLines([payload.budgetProposalLineId], transaction);
    await validatePlanLinks(payload, { transaction, draft: true });
    const created = await AppEntry.create({ ...payload, createdById: req.currentUser.id, status: "draft", planStage: "ppmp" }, { transaction });
    await audit(actorAudit(req, { actionType: "app.created", entityRef: "appEntry", entityId: created.id, summary: `${created.projectTitle}: procurement plan created`, beforeState: null, afterState: recordState(created) }));
    return created;
  });
  const loaded = await AppEntry.findByPk(entry.id, withIncludes);
  const [msMap, msPolicy] = await Promise.all([
    loadLinkedStudiesMap([loaded]),
    loadMarketScopingPolicy(),
  ]);
  res.status(201).json(
    serialize(loaded, {
      marketScopingStudies: msMap.get(Number(loaded.id)) ?? [],
      marketScopingPolicy: msPolicy,
    })
  );
};

export const updateAppEntry = async (req, res) => {
  const initial = await AppEntry.findByPk(req.params.id);
  if (!initial) throw workflowError("APP entry not found.", 404);
  assertRecoveryNotHeld(initial);
  const body = editablePlan(req.body);
  const entry = await withAuditTransaction(async (transaction, audit) => {
    await lockFundingLines([initial.appropriationId, body.appropriationId], transaction);
    await lockBudgetProposalLines([initial.budgetProposalLineId, body.budgetProposalLineId], transaction);
    const current = await AppEntry.findByPk(initial.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (current.appropriationId !== initial.appropriationId) throw workflowError("The plan's funding changed. Reload before editing.");
    if (!isEditable(current.status)) throw workflowError(`This entry is in "${current.status}" and can no longer be edited.`);
    await assertDepartmentScope(req, current.implementingUnitId, APP_CENTRAL_PERMISSIONS, "procurement plans", { transaction });
    if (body.planCycle !== undefined && body.planCycle !== current.planCycle) throw workflowError("The plan cycle cannot be changed after creation. Create a new plan line for the other cycle.");
    const beforeState = recordState(current);
    const merged = { ...beforeState, ...body };
    await assertDepartmentScope(req, merged.implementingUnitId, APP_CENTRAL_PERMISSIONS, "procurement plans", { transaction });
    await validatePlanLinks(merged, { excludeAppEntryId: current.id, transaction, draft: true });
    if (!Object.hasOwn(body, "aipEntryId") && merged.aipEntryId !== current.aipEntryId) {
      body.aipEntryId = merged.aipEntryId;
    }
    if (!Object.hasOwn(body, "budgetProposalLineId") && merged.budgetProposalLineId !== current.budgetProposalLineId) {
      body.budgetProposalLineId = merged.budgetProposalLineId;
    }
    if (current.procurementSchedule?.periods?.length && Object.hasOwn(body, "procurementSchedule")) {
      const issue = scheduleError(merged, current.procurementSchedule);
      if (issue) throw workflowError(issue, 400);
    }
    await current.update(body, { transaction });
    await audit(actorAudit(req, { actionType: "app.updated", entityRef: "appEntry", entityId: current.id, summary: `${current.projectTitle}: procurement plan updated`, beforeState, afterState: recordState(current) }));
    return current;
  });
  const loaded = await AppEntry.findByPk(entry.id, withIncludes);
  const [msMap, msPolicy] = await Promise.all([
    loadLinkedStudiesMap([loaded]),
    loadMarketScopingPolicy(),
  ]);
  res.json(
    serialize(loaded, {
      marketScopingStudies: msMap.get(Number(loaded.id)) ?? [],
      marketScopingPolicy: msPolicy,
    })
  );
};

// Sec. 7.7.5 carry-forward: convert a prepared/approved indicative PPMP line
// into an editable Final PPMP draft once the Appropriation Ordinance is enacted,
// linking both indicativeOriginId and budgetProposalLineId for full auditability.
export const carryForwardAppEntry = async (req, res) => {
  const source = await AppEntry.findByPk(req.params.id);
  if (!source) throw workflowError("Indicative procurement plan entry not found.", 404);
  assertRecoveryNotHeld(source);
  await assertDepartmentScope(req, source.implementingUnitId, APP_CENTRAL_PERMISSIONS, "procurement plans");

  if (source.planCycle !== "indicative") {
    throw workflowError("Only indicative PPMP entries can be carried forward to the Final APP.", 400);
  }
  if (["draft", "returned", "cancelled"].includes(source.status)) {
    throw workflowError(
      `Submit the indicative PPMP before carrying it forward to the Final APP (current status: "${source.status}").`,
      409
    );
  }

  const created = await withAuditTransaction(async (transaction, audit) => {
    const lockedSource = await AppEntry.findByPk(source.id, { transaction, lock: transaction.LOCK.UPDATE });
    const existingFinal = await AppEntry.findOne({
      where: {
        indicativeOriginId: lockedSource.id,
        planCycle: "final",
        status: { [Op.notIn]: RELEASED_APP_STATUSES },
      },
      transaction,
    });
    if (existingFinal) {
      throw workflowError(
        `This indicative PPMP has already been carried forward to Final APP entry #${existingFinal.id} ("${existingFinal.projectTitle}").`,
        409
      );
    }

    let targetAppropriationId = req.body?.appropriationId ? Number(req.body.appropriationId) : null;
    if (!targetAppropriationId && lockedSource.budgetProposalLineId) {
      const matchedAppropriation = await Appropriation.findOne({
        where: {
          budgetProposalLineId: lockedSource.budgetProposalLineId,
          fiscalYear: lockedSource.fiscalYear,
          status: "enacted",
        },
        order: [["id", "ASC"]],
        transaction,
      });
      targetAppropriationId = matchedAppropriation?.id ?? null;
    }

    if (!targetAppropriationId) {
      throw workflowError(
        "No enacted appropriation was found for this indicative PPMP. Select an enacted appropriation before carrying forward.",
        400
      );
    }

    await lockFundingLines([targetAppropriationId], transaction);
    await lockBudgetProposalLines([lockedSource.budgetProposalLineId], transaction);

    const payload = {
      projectTitle: lockedSource.projectTitle,
      description: lockedSource.description,
      categoryDetails: lockedSource.categoryDetails,
      mfoId: lockedSource.mfoId,
      papCode: lockedSource.papCode,
      uacsCode: lockedSource.uacsCode,
      category: lockedSource.category,
      sourcingProfile: lockedSource.sourcingProfile,
      procurementSchedule: lockedSource.procurementSchedule,
      procurementMode: req.body?.procurementMode ?? lockedSource.procurementMode,
      abc: req.body?.abc != null && req.body.abc !== "" ? Number(req.body.abc) : Number(lockedSource.abc),
      unit: lockedSource.unit,
      quantity: lockedSource.quantity,
      fundSource: lockedSource.fundSource,
      accountCode: lockedSource.accountCode,
      targetStartQuarter: req.body?.targetStartQuarter ?? lockedSource.targetStartQuarter,
      targetCompletionQuarter: req.body?.targetCompletionQuarter ?? lockedSource.targetCompletionQuarter,
      justification: Object.hasOwn(req.body ?? {}, "justification") ? req.body.justification : lockedSource.justification,
      justificationStatus: Object.hasOwn(req.body ?? {}, "justificationStatus")
        ? req.body.justificationStatus
        : lockedSource.justificationStatus,
      fiscalYear: lockedSource.fiscalYear,
      implementingUnitId: lockedSource.implementingUnitId,
      appropriationId: targetAppropriationId,
      aipEntryId: lockedSource.aipEntryId,
      budgetProposalLineId: lockedSource.budgetProposalLineId ?? null,
      indicativeOriginId: lockedSource.id,
      planCycle: "final",
      planStage: "ppmp",
      earlyProcurement: false,
      bidEvaluationCriteria: lockedSource.bidEvaluationCriteria,
      procurementStrategy: lockedSource.procurementStrategy,
    };

    await validatePlanLinks(payload, { transaction, draft: true });
    const entry = await AppEntry.create(
      {
        ...payload,
        createdById: req.currentUser.id,
        status: "draft",
      },
      { transaction }
    );

    await audit(
      actorAudit(req, {
        actionType: "app.carriedForward",
        entityRef: "appEntry",
        entityId: entry.id,
        summary: `${entry.projectTitle}: carried forward from indicative PPMP #${lockedSource.id} to Final PPMP`,
        beforeState: recordState(lockedSource),
        afterState: recordState(entry),
      })
    );
    return entry;
  });

  const loaded = await AppEntry.findByPk(created.id, withIncludes);
  const [msMap, msPolicy] = await Promise.all([
    loadLinkedStudiesMap([loaded]),
    loadMarketScopingPolicy(),
  ]);
  res.status(201).json(
    serialize(loaded, {
      marketScopingStudies: msMap.get(Number(loaded.id)) ?? [],
      marketScopingPolicy: msPolicy,
    })
  );
};

export const getAppEvidence = async (req, res) => {
  const entry = await AppEntry.findByPk(req.params.id);
  if (!entry) throw workflowError("Procurement plan not found.", 404);
  await assertDepartmentScope(req, entry.implementingUnitId, [...APP_CENTRAL_PERMISSIONS, "audit.viewAll"], "procurement evidence");
  const worksheet = await AppEvidenceWorksheet.findByPk(entry.id);
  res.json(procurementEvidence(entry, worksheet?.entries));
};

export const updateAppEvidence = async (req, res) => {
  const key = req.params.stage;
  const evidence = await withAuditTransaction(async (transaction, audit) => {
    const entry = await AppEntry.findByPk(req.params.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!entry) throw workflowError("Procurement plan not found.", 404);
    await assertDepartmentScope(req, entry.implementingUnitId, APP_CENTRAL_PERMISSIONS, "procurement evidence", { transaction });
    const next = evidenceUpdate(key, req.body, { clientConfirmation: isFy2025HistoricalAward(entry) });
    const worksheet = await AppEvidenceWorksheet.findByPk(entry.id, { transaction, lock: transaction.LOCK.UPDATE });
    const entries = { ...worksheet?.entries };
    const previous = entries[key] ?? null;
    const previousContent = Object.fromEntries(Object.entries(previous ?? {})
      .filter(([field]) => !["recordedAt", "recordedBy", "recordedById"].includes(field)));
    const same = previous && next && Object.keys(previousContent).length === Object.keys(next).length
      && Object.entries(next).every(([field, value]) => previousContent[field] === value);
    if ((!previous && !next) || same) return procurementEvidence(entry, entries);
    const saved = next?.status === "Client-confirmed" ? {
      ...next, recordedAt: new Date().toISOString(), recordedBy: req.currentUser.name, recordedById: req.currentUser.id,
    } : next;
    if (saved) entries[key] = saved;
    else delete entries[key];
    if (worksheet) await worksheet.update({ entries }, { transaction });
    else await AppEvidenceWorksheet.create({ appEntryId: entry.id, entries }, { transaction });
    await audit(actorAudit(req, { actionType: "app.evidenceUpdated", entityRef: "appEntry", entityId: entry.id,
      summary: "Procurement evidence worksheet updated.", beforeState: { stage: key, entry: previous }, afterState: { stage: key, entry: saved } }));
    return procurementEvidence(entry, entries);
  });
  res.json(evidence);
};

// Every status change goes through the state machine — no direct status writes.
export const transitionAppEntry = async (req, res) => {
  const { action, remarks } = req.body;
  const entry = await AppEntry.findByPk(req.params.id, withIncludes);
  if (!entry) return res.status(404).json({ message: "APP entry not found." });
  assertRecoveryNotHeld(entry);

  const requiredPermission = permissionForTransition(action, entry.status);
  if (!requiredPermission || !req.permissions.has(requiredPermission)) {
    return res.status(403).json({ message: "You do not have permission to perform this action." });
  }

  // Captured before the update so the audit entry can show the transition.
  const previousStatus = entry.status;

  const result = evaluateTransition({ action, currentStatus: entry.status, remarks });
  if (!result.ok) return res.status(409).json({ message: result.message });

  // Reopening or dropping a plan line that requisitions are already drawing on
  // would strand them: they would be charged to a plan that no longer says what
  // they are for, and a cancelled line releases its programmed amount while
  // their obligations go on holding the appropriation.
  if (action === "revise" || action === "cancel") {
    const live = await liveRequisitionsFor(entry.id);
    if (live.length > 0) {
      return res.status(409).json({
        message:
          `${live.length} requisition(s) are still live against this entry ` +
          `(${live.map((pr) => pr.prNumber).join(", ")}). Return or complete them before ` +
          `${action === "cancel" ? "cancelling" : "revising"} the plan line.`,
        requisitions: live.map((pr) => ({ prNumber: pr.prNumber, status: pr.status })),
      });
    }
  }

  // Section 13: state-changing operations run inside a transaction.
  let marketScopingGate = null;
  await withAuditTransaction(async (transaction, audit) => {
    const fundingId = entry.appropriationId;
    await lockFundingLines([fundingId], transaction);
    await lockBudgetProposalLines([entry.budgetProposalLineId], transaction);
    await entry.reload({ transaction, lock: transaction.LOCK.UPDATE });
    if (entry.appropriationId !== fundingId) throw workflowError("The plan's funding changed. Reload before continuing.");
    const beforeState = recordState(entry);
    const permission = permissionForTransition(action, entry.status);
    if (!permission || !req.permissions.has(permission)) throw workflowError("You do not have permission to perform this action.", 403);
    if (["submit", "revise", "cancel"].includes(action)) await assertDepartmentScope(req, entry.implementingUnitId, APP_CENTRAL_PERMISSIONS, "procurement plans", { transaction });
    const transition = evaluateTransition({ action, currentStatus: entry.status, remarks });
    if (!transition.ok) throw workflowError(transition.message);
    if (action === "submit") {
      await validatePlanLinks(recordState(entry), { excludeAppEntryId: entry.id, transaction });
      const [msMap, msPolicy] = await Promise.all([
        loadLinkedStudiesMap([entry], { transaction }),
        loadMarketScopingPolicy({ transaction }),
      ]);
      marketScopingGate = evaluateAppMarketScopingGate({
        entry,
        linkedStudies: msMap.get(Number(entry.id)) ?? [],
        policy: msPolicy,
      });
      if (!marketScopingGate.allowed) {
        throw workflowError(marketScopingGate.blockedReason, 409, {
          code: marketScopingGate.code,
          marketScopingWarnings: marketScopingGate.warnings,
          marketScoping: marketScopingGate.summary,
        });
      }
    }
    if (["revise", "cancel"].includes(action) && (await liveRequisitionsFor(entry.id, transaction)).length) throw workflowError("Live requisitions still use this plan. Return or complete them before changing it.");
    if (entry.status !== previousStatus) throw workflowError("This plan has already moved to another stage. Refresh before continuing.");
    if (["consolidate", "certify", "approve"].includes(action) && entry.createdById === req.currentUser.id) throw workflowError("Another authorized officer must review your procurement plan.", 403);
    const committee = action === "consolidate" ? await assertBacAction(req, { transaction }) : null;
    const changes = { status: result.to };

    if (action === "return") changes.returnRemarks = remarks.trim();
    if (action === "submit") {
      changes.returnRemarks = null;
      const {studyId, referenceNo, version} = marketScopingGate.summary;
      changes.scopingCopy = studyId ? {studyId,referenceNo,version} : null;
      changes.prReminders = null;
    }

    // A revised line goes back to draft and must travel the whole approval
    // chain again — consolidation, certification, approval. That is the point:
    // the plan the Mayor approved is not the plan the office has now.
    if (action === "revise") {
      changes.revisionRemarks = remarks.trim();
      changes.revisedAt = new Date();
      changes.lockedAt = null;
      changes.planStage = "ppmp";
    }

    if (action === "cancel") {
      changes.revisionRemarks = remarks.trim();
      changes.cancelledAt = new Date();
    }

    // ── The plan document advances with the workflow ─────────────────────────
    // Which document a line lands in depends on which cycle it is in. An
    // indicative line consolidates into the Indicative APP and is approved as
    // the updated Indicative APP (IRR Sec. 7.7.4) — the basis for Early
    // Procurement Activities. A final-cycle line consolidates into the Final
    // APP, which still requires funding certification and approval (Sec. 7.7.5).
    if (action === "consolidate") {
      changes.planStage = entry.planCycle === "indicative" ? "indicativeApp" : "finalApp";
    }
    if (result.to === "approved") {
      changes.planStage = entry.planCycle === "indicative" ? "updatedIndicativeApp" : "finalApp";
      // Sec. 7.7.5 — the approved final APP is posted on the website of the
      // Procuring Entity. The indicative APP is posted too, under Sec. 7.7.4.
      changes.postedAt = new Date();
    }

    // Sec. 7.7.2 — "The Indicative APP shall be submitted to the BAC for its
    // final recommendation to the HoPE on the appropriate mode of procurement."
    // The consolidation step is where the Secretariat carries the committee's
    // recommendation, so the basis is stamped there rather than being left as
    // whatever the requesting office happened to type.
    if (action === "consolidate") {
      changes.modeRecommendedAt = new Date();
      changes.modeRecommendationBasis =
        req.body.modeRecommendationBasis?.trim() ||
        `Recommended by the BAC on consolidation of the ${entry.planCycle} APP.`;
    }

    // Section 4.2: an approved APP becomes locked and cannot be edited.
    if (result.to === "approved") {
      changes.status = "locked";
      changes.lockedAt = new Date();
    }

    await entry.update(changes, { transaction });
    await audit(actorAudit(req, {
    actionType: AUDIT_ACTIONS.APP_TRANSITION,
    entityRef: "appEntry",
    entityId: entry.id,
    summary: `${entry.projectTitle}: ${action}`,
    beforeState,
    afterState: {
      ...recordState(entry),
      remarks: remarks?.trim() ?? null,
      ...(committee ? { members: committeeSnapshot(committee), quorum: committee.quorum, presidingMemberId: committee.presidingId } : {}),
      ...(marketScopingGate ? { marketScopingReadiness: marketScopingGate.readiness, marketScopingWarnings: marketScopingGate.warnings } : {}),
    },
    }));
  });

  if (result.to === "approved") {
    await notifyUsers([entry.createdById], {
      type: NOTIFICATION_EVENTS.APP_APPROVED,
      title: `APP entry approved: ${entry.projectTitle}`,
      body: "The entry is approved and locked. You may now raise a requisition against it.",
      link: "/app-entries",
      refEntity: "appEntry",
      refId: entry.id,
      severity: "success",
    });
  }

  const updated = await AppEntry.findByPk(entry.id, withIncludes);
  const [msMap, msPolicy] = await Promise.all([
    loadLinkedStudiesMap([updated]),
    loadMarketScopingPolicy(),
  ]);
  res.json({
    ...serialize(updated, {
      marketScopingStudies: msMap.get(Number(updated.id)) ?? [],
      marketScopingPolicy: msPolicy,
    }),
    ...(marketScopingGate ? { marketScopingWarnings: marketScopingGate.warnings } : {}),
  });
};
