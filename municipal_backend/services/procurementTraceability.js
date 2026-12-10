import { Op } from "sequelize";
import {
  DevelopmentPlan,
  DevelopmentGoal,
  InvestmentProgram,
  AipEntry,
  ExecutiveBudget,
  BudgetProposal,
  BudgetProposalLine,
  Appropriation,
  DivisionAllocation,
  AppEntry,
  MarketScoping,
  PrHeader,
  PrLineItem,
  Obligation,
  ProcurementMode,
  Rfq,
  Bid,
  Evaluation,
  PostQualification,
  Award,
  Contract,
  Delivery,
  Invoice,
  Payment,
  Vendor,
  Department,
  User,
} from "../models/index.js";
import { cents, difference, paymentGross, sumMoney } from "./financialCalculations.js";
import { RELEASED_APP_STATUSES } from "./appWorkflow.js";
import { LIVE_PR_STATUSES } from "./prWorkflow.js";
import { bidDisclosure } from "./reportPolicy.js";
import { outsideAcademicCase } from "./academicCase.js";
import {
  assertDepartmentScope,
  getAccessibleDepartmentIds,
  hasCentralAccess,
} from "./requisitionRecords.js";
import { workflowError } from "./workflowSupport.js";

// Permissions granting LGU-wide cross-department read visibility on internal
// planning/budget/procurement chains. Notice `budget.view`, `app.view`, and
// `pr.view` alone are intentionally excluded because departmentRequesters and
// headOfOffice hold them strictly for their own department / divisions.
export const TRACEABILITY_CENTRAL_PERMISSIONS = [
  "app.consolidate",
  "app.certify",
  "app.approve",
  "budget.prepareExecutive",
  "budget.reviewProposal",
  "budget.consolidateProposals",
  "budget.finaliseExecutive",
  "budget.approveExecutive",
  "budget.enactOrdinance",
  "budget.recordProvincialReview",
  "budget.conductForum",
  "budget.conductHearing",
  "budget.certify",
  "budget.manageAppropriations",
  "pr.review",
  "pr.certify",
  "pr.certifyCash",
  "pr.obligate",
  "pr.approve",
  "pr.determineMode",
  "bidding.view",
  "contract.view",
  "payment.view",
  "audit.viewAll",
];

const numOrNull = (val) => (val == null ? null : Number(val));

const normalizeScope = (req) => {
  const perms = req?.permissions instanceof Set ? req.permissions : new Set(req?.permissions ?? []);
  const observerOnly = !perms.has("app.view") && !perms.has("budget.view") && perms.has("app.viewPublished");
  const canViewMarketScoping = !observerOnly && perms.has("marketScoping.view");
  const isCentral = hasCentralAccess({ permissions: perms }, TRACEABILITY_CENTRAL_PERMISSIONS);
  return { perms, observerOnly, canViewMarketScoping, isCentral };
};

const safeDivisionDepartmentScope = async (req, { departmentId, divisionId = null, appropriationId = null }, entityLabel) => {
  if (hasCentralAccess(req, TRACEABILITY_CENTRAL_PERMISSIONS)) return;
  const accessibleIds = await getAccessibleDepartmentIds(req);
  const directCandidates = [departmentId, divisionId].filter((v) => v != null).map(Number);

  // If a division has been allocated a sub-pool on an appropriation, or a proposal
  // line specifically designates that division, permit its division requesters too.
  if (directCandidates.some((id) => accessibleIds.includes(id))) return;

  if (appropriationId && departmentId != null) {
    const childDivs = await Department.findAll({
      where: { id: { [Op.in]: accessibleIds }, parentDepartmentId: Number(departmentId) },
      attributes: ["id"],
    });
    if (childDivs.length > 0) {
      const allocCount = await DivisionAllocation.count({
        where: {
          appropriationId: Number(appropriationId),
          divisionId: { [Op.in]: childDivs.map((d) => d.id) },
        },
      });
      if (allocCount > 0) return;
    }
  }

  return assertDepartmentScope(req, divisionId ?? departmentId, TRACEABILITY_CENTRAL_PERMISSIONS, entityLabel);
};

async function loadFromAppEntry(appEntryId, req, scope) {
  const entry = await AppEntry.findByPk(Number(appEntryId), {
    include: [
      { model: Department, as: "implementingUnit" },
      { model: Appropriation, as: "appropriation", include: [{ model: Department, as: "office" }] },
      { model: AipEntry, as: "aipEntry" },
      { model: AppEntry, as: "indicativeOrigin" },
      {
        model: BudgetProposalLine,
        as: "budgetProposalLine",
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
        ],
      },
    ],
  });
  if (!entry) throw workflowError("Procurement plan entry not found.", 404);

  if (scope.observerOnly) {
    const visible =
      ["approved", "locked"].includes(entry.status) &&
      (await AppEntry.count({
        where: { id: entry.id, [Op.and]: [outsideAcademicCase] },
      })) > 0;
    if (!visible) {
      throw workflowError("You do not have permission to view unapproved procurement plans.", 403);
    }
  } else {
    await assertDepartmentScope(req, entry.implementingUnitId, TRACEABILITY_CENTRAL_PERMISSIONS, "traceability");
  }

  let indicativePpmp = null;
  let finalApp = null;

  if (entry.planCycle === "indicative") {
    indicativePpmp = entry;
    finalApp = await AppEntry.findOne({
      where: {
        indicativeOriginId: entry.id,
        planCycle: "final",
        status: { [Op.notIn]: RELEASED_APP_STATUSES },
      },
      include: [
        { model: Department, as: "implementingUnit" },
        { model: Appropriation, as: "appropriation", include: [{ model: Department, as: "office" }] },
      ],
      order: [["id", "DESC"]],
    });
  } else {
    finalApp = entry;
    indicativePpmp = entry.indicativeOrigin ?? null;
    if (!indicativePpmp && entry.budgetProposalLineId) {
      indicativePpmp = await AppEntry.findOne({
        where: {
          budgetProposalLineId: entry.budgetProposalLineId,
          planCycle: "indicative",
          status: { [Op.notIn]: RELEASED_APP_STATUSES },
        },
        include: [{ model: Department, as: "implementingUnit" }],
        order: [["id", "DESC"]],
      });
    }
  }

  const appropriation = finalApp?.appropriation ?? entry.appropriation ?? null;
  const budgetProposalLineId =
    entry.budgetProposalLineId ??
    indicativePpmp?.budgetProposalLineId ??
    appropriation?.budgetProposalLineId ??
    null;
  const aipEntryId =
    entry.aipEntryId ??
    finalApp?.aipEntryId ??
    indicativePpmp?.aipEntryId ??
    entry.budgetProposalLine?.aipEntryId ??
    null;

  return {
    anchorType: "appEntry",
    anchorId: entry.id,
    title: entry.projectTitle,
    fiscalYear: entry.fiscalYear,
    department: entry.implementingUnit ?? null,
    indicativePpmp,
    finalApp,
    appropriation,
    budgetProposalLineId,
    aipEntryId,
  };
}

async function loadFromBudgetProposalLine(lineId, req) {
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
  });
  if (!line) throw workflowError("Budget proposal line not found.", 404);

  await safeDivisionDepartmentScope(
    req,
    { departmentId: line.proposal?.departmentId, divisionId: line.divisionId },
    "budget proposal traceability"
  );

  const appropriations = await Appropriation.findAll({
    where: { budgetProposalLineId: line.id },
    include: [{ model: Department, as: "office" }],
    order: [["id", "ASC"]],
  });
  const appropriation = appropriations.find((a) => a.status === "enacted") ?? appropriations[0] ?? null;

  const appEntries = await AppEntry.findAll({
    where: {
      [Op.or]: [
        { budgetProposalLineId: line.id },
        ...(appropriation ? [{ appropriationId: appropriation.id }] : []),
      ],
      status: { [Op.notIn]: RELEASED_APP_STATUSES },
    },
    include: [
      { model: Department, as: "implementingUnit" },
      { model: Appropriation, as: "appropriation", include: [{ model: Department, as: "office" }] },
    ],
    order: [["id", "DESC"]],
  });

  const finalApp = appEntries.find((e) => e.planCycle === "final") ?? null;
  const indicativePpmp =
    (finalApp?.indicativeOriginId
      ? appEntries.find((e) => Number(e.id) === Number(finalApp.indicativeOriginId))
      : null) ??
    appEntries.find((e) => e.planCycle === "indicative") ??
    null;

  return {
    anchorType: "budgetProposalLine",
    anchorId: line.id,
    title: line.title,
    fiscalYear: line.proposal?.budget?.fiscalYear ?? appropriation?.fiscalYear ?? null,
    department: line.division ?? line.proposal?.office ?? appropriation?.office ?? null,
    indicativePpmp,
    finalApp,
    allAppEntries: appEntries,
    appropriation,
    preloadedProposalLine: line,
    budgetProposalLineId: line.id,
    aipEntryId: line.aipEntryId ?? finalApp?.aipEntryId ?? indicativePpmp?.aipEntryId ?? null,
  };
}

async function loadFromAppropriation(appropriationId, req) {
  const appropriation = await Appropriation.findByPk(Number(appropriationId), {
    include: [{ model: Department, as: "office" }],
  });
  if (!appropriation) throw workflowError("Appropriation not found.", 404);

  await safeDivisionDepartmentScope(
    req,
    { departmentId: appropriation.departmentId, appropriationId: appropriation.id },
    "appropriation traceability"
  );

  const appEntries = await AppEntry.findAll({
    where: {
      [Op.or]: [
        { appropriationId: appropriation.id },
        ...(appropriation.budgetProposalLineId
          ? [{ budgetProposalLineId: appropriation.budgetProposalLineId }]
          : []),
      ],
      status: { [Op.notIn]: RELEASED_APP_STATUSES },
    },
    include: [{ model: Department, as: "implementingUnit" }],
    order: [["id", "DESC"]],
  });

  const finalApp = appEntries.find((e) => e.planCycle === "final") ?? null;
  const indicativePpmp =
    (finalApp?.indicativeOriginId
      ? appEntries.find((e) => Number(e.id) === Number(finalApp.indicativeOriginId))
      : null) ??
    appEntries.find((e) => e.planCycle === "indicative") ??
    null;

  const budgetProposalLineId =
    appropriation.budgetProposalLineId ??
    finalApp?.budgetProposalLineId ??
    indicativePpmp?.budgetProposalLineId ??
    null;

  return {
    anchorType: "appropriation",
    anchorId: appropriation.id,
    title: appropriation.title,
    fiscalYear: appropriation.fiscalYear,
    department: appropriation.office ?? null,
    indicativePpmp,
    finalApp,
    allAppEntries: appEntries,
    appropriation,
    budgetProposalLineId,
    aipEntryId: finalApp?.aipEntryId ?? indicativePpmp?.aipEntryId ?? null,
  };
}

export async function buildProcurementTraceability({
  appEntryId = null,
  budgetProposalLineId = null,
  appropriationId = null,
  req,
}) {
  const scope = normalizeScope(req);
  if (scope.observerOnly && !appEntryId) {
    throw workflowError("Observers may only inspect published APP entries.", 403);
  }

  let anchor;
  if (appEntryId) anchor = await loadFromAppEntry(appEntryId, req, scope);
  else if (budgetProposalLineId) anchor = await loadFromBudgetProposalLine(budgetProposalLineId, req);
  else if (appropriationId) anchor = await loadFromAppropriation(appropriationId, req);
  else throw workflowError("A traceability anchor ID is required.", 400);

  // Load upstream proposal line & AIP/Goal/CDP cleanly.
  let proposalLine = anchor.preloadedProposalLine ?? null;
  if (!proposalLine && anchor.budgetProposalLineId) {
    proposalLine = await BudgetProposalLine.findByPk(Number(anchor.budgetProposalLineId), {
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
    });
  }

  const resolvedAipId = anchor.aipEntryId ?? proposalLine?.aipEntryId ?? null;
  const aipEntry = resolvedAipId
    ? await AipEntry.findByPk(Number(resolvedAipId), {
        include: [
          { model: InvestmentProgram, as: "program" },
          {
            model: DevelopmentGoal,
            as: "goal",
            include: [{ model: DevelopmentPlan, as: "plan" }],
          },
          { model: Department, as: "implementingUnit" },
        ],
      })
    : null;

  const devGoal = aipEntry?.goal ?? null;
  const devPlan = devGoal?.plan ?? null;
  const execBudget = proposalLine?.proposal?.budget ?? null;

  // Division allocations on the appropriation (if Function 2 pools exist)
  const divisionAllocations = anchor.appropriation
    ? await DivisionAllocation.findAll({
        where: { appropriationId: anchor.appropriation.id },
        include: [{ model: Department, as: "division", attributes: ["id", "code", "name"] }],
        order: [["id", "ASC"]],
      })
    : [];

  const targetAppIds = [
    ...new Set(
      [
        anchor.finalApp?.id,
        anchor.indicativePpmp?.id,
        ...(anchor.allAppEntries ?? []).map((e) => e.id),
      ]
        .filter(Boolean)
        .map(Number)
    ),
  ];

  // Market Scoping: prefer linked AppEntry, fall back to budgetProposalLineId or aipEntryId.
  let marketScoping = null;
  if (!scope.observerOnly) {
    const msOr = [];
    if (targetAppIds.length) msOr.push({ appEntryId: { [Op.in]: targetAppIds } });
    if (anchor.budgetProposalLineId) msOr.push({ budgetProposalLineId: Number(anchor.budgetProposalLineId) });
    if (resolvedAipId) msOr.push({ aipEntryId: Number(resolvedAipId) });
    if (msOr.length) {
      marketScoping = await MarketScoping.findOne({
        where: { [Op.or]: msOr, isLatestRevision: true },
        order: [
          ["verifiedAt", "DESC"],
          ["version", "DESC"],
          ["id", "DESC"],
        ],
      });
    }
  }

  // Downstream Purchase Requisitions, Obligations, RFQs, Awards, Contracts, Deliveries, Invoices, Payments.
  const prs = targetAppIds.length
    ? await PrHeader.findAll({
        where: { appEntryId: { [Op.in]: targetAppIds } },
        include: [
          { model: Department, as: "department" },
          { model: User, as: "requester", attributes: ["id", "name"] },
          { model: ProcurementMode, as: "procurementMode" },
          { model: PrLineItem, as: "lineItems" },
          {
            model: Obligation,
            as: "obligations",
            include: [{ model: User, as: "certifiedBy", attributes: ["id", "name"] }],
          },
        ],
        order: [["id", "ASC"]],
      })
    : [];

  const prIds = prs.map((p) => p.id);
  const obligations = prs.flatMap((p) => p.obligations ?? []);

  const rfqOr = [];
  if (prIds.length) rfqOr.push({ prHeaderId: { [Op.in]: prIds } });
  if (targetAppIds.length) rfqOr.push({ appEntryId: { [Op.in]: targetAppIds } });
  const rfqs = rfqOr.length
    ? await Rfq.findAll({
        where: { [Op.or]: rfqOr },
        include: [
          { model: ProcurementMode, as: "mode" },
          {
            model: Bid,
            as: "bids",
            include: [
              { model: Vendor, as: "vendor", attributes: ["id", "businessName"] },
              { model: Evaluation, as: "evaluations" },
              { model: PostQualification, as: "postQualifications" },
            ],
          },
        ],
        order: [["id", "ASC"]],
      })
    : [];

  const rfqIds = rfqs.map((r) => r.id);
  const awards = rfqIds.length
    ? await Award.findAll({
        where: { rfqId: { [Op.in]: rfqIds } },
        include: [{ model: Vendor, as: "vendor", attributes: ["id", "businessName"] }],
        order: [["id", "ASC"]],
      })
    : [];

  const awardIds = awards.map((a) => a.id);
  const contracts = awardIds.length
    ? await Contract.findAll({
        where: { awardId: { [Op.in]: awardIds } },
        include: [
          { model: Vendor, as: "vendor", attributes: ["id", "businessName"] },
          { model: Delivery, as: "deliveries" },
        ],
        order: [["id", "ASC"]],
      })
    : [];

  const contractIds = contracts.map((c) => c.id);
  const invoices = contractIds.length
    ? await Invoice.findAll({
        where: { contractId: { [Op.in]: contractIds } },
        include: [
          {
            model: Payment,
            as: "payment",
            include: [
              { model: User, as: "preparedBy", attributes: ["id", "name"] },
              { model: User, as: "releasedBy", attributes: ["id", "name"] },
            ],
          },
        ],
        order: [["id", "ASC"]],
      })
    : [];

  const deliveries = contracts.flatMap((c) => c.deliveries ?? []);
  const releasedPayments = invoices
    .map((inv) => inv.payment)
    .filter((p) => p && p.status === "released");

  // Compute centavo budget waterfall safely.
  const proposalVisible = !scope.observerOnly;
  const proposedAmt = proposalVisible && proposalLine ? numOrNull(proposalLine.proposedAmount) : null;
  const recommendedAmt = proposalVisible && proposalLine ? numOrNull(proposalLine.recommendedAmount) : null;
  const finalProposalAmt = proposalVisible && proposalLine ? numOrNull(proposalLine.finalAmount) : null;
  const appropriatedAmt = anchor.appropriation ? numOrNull(anchor.appropriation.amount) : null;

  const activePrs = prs.filter((p) => LIVE_PR_STATUSES.includes(p.status));
  const activeObligations = obligations.filter((o) => o.status === "obligated");
  const activeAwards = awards.filter((a) => !["cancelled", "declined", "disapproved"].includes(a.status));
  const activeContracts = contracts.filter((c) => !["cancelled", "rescinded"].includes(c.status));

  const prCommittedTotal = activePrs.length ? sumMoney(activePrs, (p) => p.totalAmount ?? 0) : null;
  const obligatedTotal = activeObligations.length ? sumMoney(activeObligations, (o) => o.amount ?? 0) : null;
  const awardedTotal = activeAwards.length ? sumMoney(activeAwards, (a) => a.amount ?? 0) : null;
  const contractTotal = activeContracts.length ? sumMoney(activeContracts, (c) => c.amount ?? 0) : null;
  const grossDisbursedTotal = releasedPayments.length ? sumMoney(releasedPayments, paymentGross) : null;
  const netPaidTotal = releasedPayments.length ? sumMoney(releasedPayments, (p) => p.amount ?? 0) : null;

  const marketMedian =
    scope.canViewMarketScoping && marketScoping?.medianTotalPrice != null
      ? Number(marketScoping.medianTotalPrice)
      : null;

  const waterfall = {
    aipEstimatedCost: aipEntry ? numOrNull(aipEntry.estimatedCost) : null,
    proposedAmount: proposedAmt,
    recommendedAmount: recommendedAmt,
    finalProposalAmount: finalProposalAmt,
    appropriatedAmount: appropriatedAmt,
    indicativeAbc: anchor.indicativePpmp ? numOrNull(anchor.indicativePpmp.abc) : null,
    finalAbc: anchor.finalApp ? numOrNull(anchor.finalApp.abc) : null,
    marketScopingMedian: marketMedian,
    prCommittedTotal,
    obligatedTotal,
    awardedTotal,
    contractTotal,
    grossDisbursedTotal,
    netPaidTotal,
  };

  // Diagnostic flags for planners/auditors.
  const warnings = [];
  if (proposedAmt != null && finalProposalAmt != null && cents(finalProposalAmt) < cents(proposedAmt)) {
    warnings.push({
      code: "PROPOSAL_REDUCED",
      severity: "info",
      message: `Proposal amount reduced from ₱${proposedAmt.toLocaleString()} to ₱${finalProposalAmt.toLocaleString()} during budget deliberation.`,
    });
  }
  if (
    anchor.indicativePpmp &&
    !anchor.finalApp &&
    anchor.appropriation?.status === "enacted"
  ) {
    warnings.push({
      code: "AWAITING_FINAL_CARRY_FORWARD",
      severity: "warning",
      message:
        "Ordinance is enacted and an indicative PPMP exists, but it has not yet been carried forward into the Final APP.",
    });
  }
  if (
    waterfall.finalAbc != null &&
    marketMedian != null &&
    marketMedian > 0 &&
    cents(waterfall.finalAbc) > Math.round(cents(marketMedian) * 1.1)
  ) {
    const diff = difference(waterfall.finalAbc, marketMedian);
    warnings.push({
      code: "ABC_ABOVE_MARKET_MEDIAN",
      severity: "warning",
      message: `Final APP ABC exceeds Market Scoping median (₱${marketMedian.toLocaleString()}) by ₱${diff.toLocaleString()}.`,
    });
  }

  // Build uniform 12-stage chronological payload (preserving sealed bid confidentiality).
  const stages = [
    {
      key: "developmentPlan",
      order: 1,
      title: "Comprehensive Development Plan",
      status: devPlan ? (devPlan.status === "adopted" ? "completed" : "inProgress") : "notStarted",
      route: "/planning",
      record: devPlan
        ? {
            id: devPlan.id,
            title: devPlan.title,
            horizon: `${devPlan.startYear}–${devPlan.endYear}`,
            status: devPlan.status,
            resolutionNo: devPlan.resolutionNo ?? null,
            adoptedAt: devPlan.adoptedAt ?? null,
          }
        : null,
    },
    {
      key: "developmentGoal",
      order: 2,
      title: "Development Goal & Executive Priority",
      status: devGoal ? (devGoal.isMayorPriority ? "completed" : "inProgress") : "notStarted",
      route: "/planning",
      record: devGoal
        ? {
            id: devGoal.id,
            title: devGoal.title,
            sector: devGoal.sector,
            subsector: devGoal.subsector ?? null,
            isMayorPriority: Boolean(devGoal.isMayorPriority),
            priorityRank: devGoal.priorityRank ?? null,
          }
        : null,
    },
    {
      key: "aipEntry",
      order: 3,
      title: "Annual Investment Program (AIP)",
      status: aipEntry ? (aipEntry.program?.status === "adopted" ? "completed" : "inProgress") : "notStarted",
      route: "/planning",
      record: aipEntry
        ? {
            id: aipEntry.id,
            reference: aipEntry.reference,
            title: aipEntry.title,
            papCode: aipEntry.papCode ?? null,
            expenseClass: aipEntry.expenseClass,
            fund: aipEntry.fund,
            estimatedCost: numOrNull(aipEntry.estimatedCost),
            programStatus: aipEntry.program?.status ?? null,
            fiscalYear: aipEntry.program?.fiscalYear ?? null,
          }
        : null,
    },
    {
      key: "budgetProposal",
      order: 4,
      title: "Department Budget Proposal",
      status:
        !proposalVisible
          ? "restricted"
          : proposalLine
            ? proposalLine.proposal?.status === "finalised"
              ? "completed"
              : "inProgress"
            : "notStarted",
      route: "/budget/preparation",
      record:
        proposalVisible && proposalLine
          ? {
              lineId: proposalLine.id,
              proposalId: proposalLine.budgetProposalId,
              title: proposalLine.title,
              departmentName: proposalLine.proposal?.office?.name ?? null,
              divisionName: proposalLine.division?.name ?? null,
              proposalStatus: proposalLine.proposal?.status ?? null,
              executiveBudgetStatus: execBudget?.status ?? null,
              proposedAmount: numOrNull(proposalLine.proposedAmount),
              recommendedAmount: numOrNull(proposalLine.recommendedAmount),
              finalAmount: numOrNull(proposalLine.finalAmount),
            }
          : null,
    },
    {
      key: "appropriation",
      order: 5,
      title: "Appropriation Ordinance & Division Pool",
      status: anchor.appropriation
        ? anchor.appropriation.status === "enacted"
          ? "completed"
          : "inProgress"
        : "notStarted",
      route: "/budget/appropriations",
      record: anchor.appropriation
        ? {
            id: anchor.appropriation.id,
            ordinanceNo: anchor.appropriation.ordinanceNo,
            ordinanceDate: anchor.appropriation.ordinanceDate ?? null,
            title: anchor.appropriation.title,
            amount: numOrNull(anchor.appropriation.amount),
            status: anchor.appropriation.status,
            departmentName: anchor.appropriation.office?.name ?? null,
            divisionAllocations: scope.observerOnly
              ? []
              : divisionAllocations.map((alloc) => ({
                  id: alloc.id,
                  divisionName: alloc.division?.name ?? null,
                  allocatedAmount: numOrNull(alloc.amount),
                  status: alloc.status,
                })),
          }
        : null,
    },
    {
      key: "indicativePpmp",
      order: 6,
      title: "Indicative PPMP & Early Procurement Plan",
      status: anchor.indicativePpmp
        ? ["approved", "locked"].includes(anchor.indicativePpmp.status)
          ? "completed"
          : "inProgress"
        : "notStarted",
      route: "/app-entries?tab=ppmp",
      record: anchor.indicativePpmp
        ? {
            id: anchor.indicativePpmp.id,
            projectTitle: anchor.indicativePpmp.projectTitle,
            abc: numOrNull(anchor.indicativePpmp.abc),
            planStage: anchor.indicativePpmp.planStage,
            status: anchor.indicativePpmp.status,
            earlyProcurement: Boolean(anchor.indicativePpmp.earlyProcurement),
            unitName: anchor.indicativePpmp.implementingUnit?.name ?? null,
          }
        : null,
    },
    {
      key: "finalApp",
      order: 7,
      title: "Consolidated / Final APP",
      status: anchor.finalApp
        ? ["approved", "locked"].includes(anchor.finalApp.status)
          ? "completed"
          : "inProgress"
        : "notStarted",
      route: "/app-entries?tab=consolidated-app",
      record: anchor.finalApp
        ? {
            id: anchor.finalApp.id,
            projectTitle: anchor.finalApp.projectTitle,
            abc: numOrNull(anchor.finalApp.abc),
            planStage: anchor.finalApp.planStage,
            status: anchor.finalApp.status,
            procurementMode: anchor.finalApp.procurementMode,
            postedAt: anchor.finalApp.postedAt ?? null,
            gppbSubmittedAt: anchor.finalApp.gppbSubmittedAt ?? null,
            lockedAt: anchor.finalApp.lockedAt ?? null,
          }
        : null,
    },
    {
      key: "marketScoping",
      order: 8,
      title: "Market Scoping Study",
      status: scope.observerOnly
        ? "restricted"
        : marketScoping
          ? ["verified", "completed"].includes(marketScoping.status)
            ? "completed"
            : "inProgress"
          : "notStarted",
      route: marketScoping ? `/market-scoping/${marketScoping.id}` : "/market-scoping",
      record: scope.observerOnly || !marketScoping
        ? null
        : scope.canViewMarketScoping
          ? {
              id: marketScoping.id,
              referenceNo: marketScoping.referenceNo,
              version: marketScoping.version,
              title: marketScoping.title,
              status: marketScoping.status,
              proposedAbc: numOrNull(marketScoping.proposedAbc),
              medianTotalPrice: numOrNull(marketScoping.medianTotalPrice),
              comparableObservationCount: marketScoping.comparableObservationCount ?? 0,
              suppliersCapableCount: marketScoping.suppliersCapableCount ?? 0,
              verifiedAt: marketScoping.verifiedAt ?? null,
            }
          : {
              id: marketScoping.id,
              referenceNo: marketScoping.referenceNo,
              status: marketScoping.status,
              restrictedPricing: true,
            },
    },
    {
      key: "purchaseRequisition",
      order: 9,
      title: "Purchase Requisition (LGC Sec. 344)",
      status: prs.length
        ? activePrs.some((p) => ["approved", "locked"].includes(p.status) || p.obligatedById != null)
          ? "completed"
          : "inProgress"
        : "notStarted",
      route: "/purchase-requisitions",
      record: prs.length
        ? {
            count: prs.length,
            totalAmount: prCommittedTotal,
            items: prs.map((p) => ({
              id: p.id,
              prNumber: p.prNumber,
              status: p.status,
              totalAmount: numOrNull(p.totalAmount),
              mode: p.procurementMode?.name ?? null,
              cashCertifiedAt: scope.observerOnly ? null : p.cashCertifiedAt,
              mayorApprovedAt: scope.observerOnly ? null : p.mayorApprovedAt,
              appropriationCertifiedAt: scope.observerOnly ? null : p.appropriationCertifiedAt,
              fundsReservedAt: scope.observerOnly ? null : p.fundsReservedAt,
            })),
          }
        : null,
    },
    {
      key: "obligation",
      order: 10,
      title: "Obligation Request & Status (ORS)",
      status: scope.observerOnly
        ? "restricted"
        : activeObligations.length
          ? "completed"
          : "notStarted",
      route: "/purchase-requisitions",
      record:
        !scope.observerOnly && obligations.length
          ? {
              count: obligations.length,
              activeTotal: obligatedTotal,
              items: obligations.map((o) => ({
                id: o.id,
                obligationNo: o.obligationNo,
                amount: numOrNull(o.amount),
                status: o.status,
                certifiedAt: o.certifiedAt,
                certifiedByName: o.certifiedBy?.name ?? null,
              })),
            }
          : null,
    },
    {
      key: "biddingAndAward",
      order: 11,
      title: "Solicitation, Evaluation & Notice of Award",
      status: activeAwards.length
        ? activeAwards.some((a) => ["issued", "accepted"].includes(a.status))
          ? "completed"
          : "inProgress"
        : rfqs.length
          ? "inProgress"
          : "notStarted",
      route: rfqs.length ? "/evaluation" : "/secretariat/rfq",
      record: rfqs.length || awards.length
        ? {
            solicitations: rfqs.map((r) => ({
              id: r.id,
              referenceNo: r.referenceNo,
              status: r.status,
              mode: r.mode?.name ?? null,
              isEarlyProcurement: Boolean(r.isEarlyProcurement),
              philgepsReference: r.philgepsReference ?? null,
              bidCount: (r.bids ?? []).length,
              bids: (r.bids ?? []).map((b) => bidDisclosure(b, r)),
            })),
            awards: awards.map((a) => ({
              id: a.id,
              noaNumber: a.noaNumber,
              noaDate: a.noaDate,
              status: a.status,
              amount: numOrNull(a.amount),
              awardBasis: a.awardBasis ?? null,
              vendorName: a.vendor?.businessName ?? null,
            })),
          }
        : null,
    },
    {
      key: "contractAndPayment",
      order: 12,
      title: "Contract / PO, Delivery & Payment",
      status: releasedPayments.length
        ? activeContracts.every((c) => c.status === "completed")
          ? "completed"
          : "inProgress"
        : contracts.length
          ? "inProgress"
          : "notStarted",
      route: releasedPayments.length || invoices.length ? "/invoices" : "/contracts",
      record: contracts.length
        ? {
            contracts: contracts.map((c) => ({
              id: c.id,
              contractNo: c.contractNo,
              instrumentType: c.instrumentType,
              amount: numOrNull(c.amount),
              amountPaid: numOrNull(c.amountPaid),
              status: c.status,
              vendorName: c.vendor?.businessName ?? null,
            })),
            deliveryCount: deliveries.length,
            acceptedDeliveryCount: deliveries.filter((d) => d.status === "accepted").length,
            invoiceCount: invoices.length,
            grossDisbursedTotal,
            netPaidTotal,
          }
        : null,
    },
  ];

  return {
    anchor: {
      type: anchor.anchorType,
      id: anchor.anchorId,
      title: anchor.title,
      fiscalYear: anchor.fiscalYear,
      departmentId: anchor.department?.id ?? null,
      departmentName: anchor.department?.name ?? null,
      departmentCode: anchor.department?.code ?? null,
    },
    waterfall,
    warnings,
    stages,
  };
}
