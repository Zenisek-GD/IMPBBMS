import { ProcurementEvidence } from "../models/procurementEvidenceModel.js";
import { Op } from "sequelize";
import { Type } from "@google/genai";
import { Department } from "../models/departmentModel.js";
import { Appropriation } from "../models/appropriationModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { PrHeader, PrLineItem } from "../models/prModel.js";
import { ProcurementMode } from "../models/procurementModeModel.js";
import { Rfq, Bid, Evaluation, Award } from "../models/biddingModel.js";
import { Contract, Delivery, originalAmountOf, VARIATION_ORDER_CEILING_RATE } from "../models/contractModel.js";
import { Invoice, Payment } from "../models/paymentModel.js";
import { Protest } from "../models/protestModel.js";
import { ObserverInvitation, OBSERVER_NOTICE_DAYS } from "../models/observerModel.js";
import { TwgDeclaration, TwgAssessment } from "../models/twgModel.js";
import { ProcurementAttempt } from "../models/procurementAttemptModel.js";
import { Security } from "../models/securityModel.js";
import {
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingEvidence,
} from "../models/marketScopingModel.js";
import { getLguProfile } from "../models/systemSettingModel.js";
import { buildLedger } from "./budgetLedger.js";
import { computeAppropriationUnitPool } from "./divisionAllocations.js";
import { cents, fiscalYearFilter, sumMoney } from "./financialCalculations.js";
import {
  loadMarketScopingPolicy,
  evaluateAppMarketScopingGate,
  isStudyExpired,
} from "./marketScopingPolicy.js";
import { GPPB_MATRIX_PARAMETERS, CENTRAL_VIEW_PERMISSIONS } from "./marketScopingService.js";
import {
  suggestProcurementMode, postingExemptionFor,
  requiresPrebidConference,
  procurementAmountError,
  minimumPostingDays,
} from "./procurementThresholds.js";
import {
  contractTimeStatus,
  liquidatedDamagesFor,
} from "./deductions.js";
import {
  resolveLguThresholds,
  detectProcurementSplittingRisks,
  evaluateStudyRiskIndicators,
} from "./dssRiskEngine.js";
import {
  loadActivePolicyChunks,
  buildDynamicPolicyContextChunks,
  rankPolicyChunks,
  embedTextWithGemini,
} from "./policyRag.js";
import { checkPrebidTiming } from "./dssStatutoryChecks.js";
import {
  APP_CENTRAL_PERMISSIONS,
  PR_CENTRAL_PERMISSIONS,
  hasCentralAccess,
  getAccessibleDepartmentIds,
} from "./requisitionRecords.js";

// ── READ-ONLY AGENT TOOL REGISTRY (AI-01) ────────────────────────────────────
// Every tool registered here is strictly READ-ONLY. No tool may create, update,
// delete, approve, verify, obligate, or award any record. All financial math
// runs deterministically in integer centavos via financialCalculations.js and
// divisionAllocations.js. Every tool enforces RBAC department/division scope
// and strips all PII and sealed-bid data before returning to the LLM.

const BUDGET_CENTRAL_PERMISSIONS = [
  "audit.viewAll",
  "budget.manageAppropriations",
  "budget.certify",
  "budget.approve",
  "app.consolidate",
  "app.certify",
  "app.approve",
];

const MS_CENTRAL_PERMISSIONS = [
  ...CENTRAL_VIEW_PERMISSIONS,
  "budget.manageAppropriations",
  "budget.approve",
];
const APP_ALL_CENTRAL = [
  ...APP_CENTRAL_PERMISSIONS,
  "audit.viewAll",
  "budget.manageAppropriations",
  "budget.approve",
];
const PR_ALL_CENTRAL = [
  ...PR_CENTRAL_PERMISSIONS,
  "audit.viewAll",
  "budget.manageAppropriations",
  "budget.approve",
];
const RFQ_VIEW_PERMISSIONS = [
  "bidding.view",
  "bidding.publish",
  "bidding.evaluate",
  "bidding.technicalInput",
  "bidding.chairEvaluation",
  "bidding.award",
  "audit.viewAll",
];
const CONTRACT_CENTRAL_PERMISSIONS = [
  "contract.view",
  "contract.draft",
  "contract.sign",
  "payment.view",
  "payment.certify",
  "payment.release",
  "audit.viewAll",
];
const CONTRACT_SCOPED_PERMISSIONS = ["delivery.report", "pr.view", "app.view"];

const STALLED_PR_STATES = new Set([
  "pendingDepartmentHeadEndorsement",
  "pendingCashCertification",
  "pendingMayorApproval",
  "pendingBudgetCertification",
  "pendingAccountantObligation",
  "pendingModeDetermination",
]);

const DAY_MS = 86_400_000;

const num = (v) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const pesosFromCents = (centavos) => Number((Number(centavos ?? 0) / 100).toFixed(2));

const toPositiveInt = (v) => {
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

const hasAnyPerm = (req, perms) => {
  if (!req) return false;
  if (hasCentralAccess(req, perms)) return true;
  const rolePerms = req.currentUser?.Role?.Permissions ?? [];
  return rolePerms.some((p) => perms.includes(typeof p === "string" ? p : p?.key));
};

const checkDepartmentAccess = async (req, targetDepartmentId, centralPerms, deps = {}) => {
  if (hasAnyPerm(req, centralPerms)) return { allowed: true, central: true, accessibleIds: null };
  const getAccessible = deps.getAccessibleDepartmentIds ?? getAccessibleDepartmentIds;
  const accessibleIds = await getAccessible(req);
  if (targetDepartmentId == null) {
    return { allowed: accessibleIds.length > 0, central: false, accessibleIds };
  }
  const target = Number(targetDepartmentId);
  if (accessibleIds.includes(target)) {
    return { allowed: true, central: false, accessibleIds };
  }
  return {
    allowed: false,
    central: false,
    accessibleIds,
    error: "Access denied: requested record is outside your authorized department or division scope.",
  };
};

// ── 1. @google/genai FunctionDeclarations ────────────────────────────────────

export const AI_TOOL_DECLARATIONS = Object.freeze([
  {
    name: "get_department_and_division_pools",
    description:
      "Read-only query of enacted appropriations, unobligated and unexpended balances, unpaid obligations, parent unallocated pools, and per-division budget allocations for a fiscal year and optional department or division. Appropriation-level balances are separate from division allocation limits.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        fiscalYear: {
          type: Type.INTEGER,
          description: "Target fiscal year (e.g. 2026). Defaults to active fiscal year.",
        },
        departmentId: {
          type: Type.INTEGER,
          description: "Optional parent Department ID or Division ID to narrow results.",
        },
      },
    },
  },
  {
    name: "get_market_scoping_diagnostics",
    description:
      "Read-only compliance diagnostic for a single RA 12009 Sec. 10 Market Scoping study. Returns proposed ABC vs. normalized market median variance, supplier funnel counts (no supplier contact PII), GPPB Sec. 10.4 results matrix completeness, restrictive specification flags, and deterministic risk indicators.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        studyId: {
          type: Type.INTEGER,
          description: "Numeric ID of the Market Scoping study to inspect.",
        },
      },
      required: ["studyId"],
    },
  },
  {
    name: "check_app_entry_compliance",
    description:
      "Read-only RA 12009 & budget compliance check for a single PPMP/APP entry. Verifies procurement mode vs. LGU monetary thresholds (SVP ceiling, Direct Acquisition ceiling, mandatory pre-bid conference floor), Market Scoping linkage/expiry gate, and parent/division appropriation planning headroom.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        appEntryId: {
          type: Type.INTEGER,
          description: "Numeric ID of the AppEntry to check.",
        },
      },
      required: ["appEntryId"],
    },
  },
  {
    name: "get_pr_bottlenecks_and_splitting",
    description:
      "Read-only scan of active Purchase Requisitions for routing bottlenecks (days waiting in current signature step) and RA 12009 IRR Sec. 22 splitting clusters (both single-unit and cross-division parent clusters exceeding the LGU SVP ceiling within 30 days).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        fiscalYear: {
          type: Type.INTEGER,
          description: "Target fiscal year (e.g. 2026).",
        },
        departmentId: {
          type: Type.INTEGER,
          description: "Optional parent Department or Division ID filter.",
        },
      },
    },
  },
  {
    name: "simulate_budget_shift",
    description:
      "Read-only, stateless centavo-exact What-If simulator for shifting a Division allocation ceiling between two units (division-to-division, parent-pool-to-division, or division-to-parent-pool) within the SAME enacted Appropriation. Writes NOTHING to the database; validates committed floors and the enacted ordinance ceiling.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        appropriationId: {
          type: Type.INTEGER,
          description: "Numeric ID of the enacted Appropriation.",
        },
        fromUnitId: {
          type: Type.STRING,
          description:
            "Source unit: either 'parent' (parent department unallocated pool) or the numeric Division ID as a string (e.g. '12').",
        },
        toUnitId: {
          type: Type.STRING,
          description:
            "Destination unit: either 'parent' (parent department unallocated pool) or the numeric Division ID as a string (e.g. '14').",
        },
        amount: {
          type: Type.NUMBER,
          description: "Positive peso amount to simulate shifting (e.g. 150000).",
        },
      },
      required: ["appropriationId", "fromUnitId", "toUnitId", "amount"],
    },
  },
  {
    name: "search_statutory_policy",
    description:
      "Read-only Reciprocal Rank Fusion (RRF) search over the RA 12009 (NGPA), IRR, RA 7160 (LGC), COA Circular, GPPB Market Scoping, and live LGU threshold policy corpus. Returns grounded statutory excerpts with exact citation labels.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Legal, statutory, threshold, or procurement procedure search query.",
        },
        topK: {
          type: Type.INTEGER,
          description: "Maximum number of policy chunks to return (1 to 8, default 5).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_rfq_compliance_status",
    description:
      "Read-only procedural compliance diagnostic for a single RFQ / ITB solicitation. Checks posting (IRR Sec. 50.3 / 34.3), pre-bid conference requirements (IRR Sec. 51.1 and 51.2), Early Procurement Activity award prerequisites (IRR Sec. 12.4), observer notice (IRR Sec. 43), TWG and BAC blind evaluation progress, active protests blocking award (IRR Sec. 86), and Two-Failed-Biddings review (IRR Sec. 64 / 35.1). Never exposes sealed bid prices or bidder identities.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        rfqId: {
          type: Type.INTEGER,
          description: "Numeric ID of the RFQ / ITB solicitation to inspect.",
        },
      },
      required: ["rfqId"],
    },
  },
  {
    name: "get_contract_delivery_health",
    description:
      "Read-only post-award compliance diagnostic for a single Contract or Purchase Order. Computes deterministic contract time remaining or days of delay from Notice to Proceed, centavo-exact Liquidated Damages and the 10% rescission threshold (IRR Sec. 71), variation order ceiling check (10%), performance/warranty security status (IRR Sec. 68), delivery acceptance counts, and unpaid/certified invoice totals with zero supplier PII.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        contractId: {
          type: Type.INTEGER,
          description: "Numeric ID of the Contract / Purchase Order to inspect.",
        },
      },
      required: ["contractId"],
    },
  },
]);

export const AI_TOOL_SPEC_LIST = Object.freeze([
  {
    name: "get_department_and_division_pools",
    mode: "read-only",
    label: "Checking Department & Division Budget Pools",
    rbacScope: "Central budget/audit roles view all; department heads & division users scoped to authorized units.",
    purpose: "Reads enacted appropriations, parent unallocated pools, and division allocation ceilings/utilization.",
  },
  {
    name: "get_market_scoping_diagnostics",
    mode: "read-only",
    label: "Auditing Market Scoping Study (RA 12009 Sec. 10)",
    rbacScope: "BAC/central roles view all; requesters & heads scoped to authorized department/divisions.",
    purpose: "Evaluates ABC vs. normalized market median, GPPB Sec. 10.4 matrix completeness, spec flags, and risk indicators without exposing supplier contact PII.",
  },
  {
    name: "check_app_entry_compliance",
    mode: "read-only",
    label: "Checking PPMP / APP Compliance & Ceilings",
    rbacScope: "Central planning/budget/audit roles view all; department users scoped to authorized units.",
    purpose: "Checks RA 12009 procurement mode ceilings, Market Scoping readiness gate, and division/parent planning headroom.",
  },
  {
    name: "get_pr_bottlenecks_and_splitting",
    mode: "read-only",
    label: "Scanning PR Bottlenecks & Splitting Clusters",
    rbacScope: "Central PR/budget/audit roles view all; department users scoped to authorized units.",
    purpose: "Detects stalled Purchase Requisitions and 30-day unit or cross-division splitting clusters above SVP ceiling.",
  },
  {
    name: "simulate_budget_shift",
    mode: "read-only",
    label: "Running Centavo-Exact What-If Budget Shift Simulation",
    rbacScope: "Central budget/audit roles or authorized Department Head for the appropriation's parent office.",
    purpose: "Simulates shifting division ceilings inside one enacted appropriation against committed floors with zero database writes.",
  },
  {
    name: "search_statutory_policy",
    mode: "read-only",
    label: "Searching Statutory Policy Corpus (RRF RAG)",
    rbacScope: "Available to all authorized AI advisory callers.",
    purpose: "Retrieves top grounded legal excerpts from RA 12009, IRR, LGC, COA, and live LGU threshold rules via Reciprocal Rank Fusion.",
  },
  {
    name: "get_rfq_compliance_status",
    mode: "read-only",
    label: "Auditing Solicitation & Evaluation Compliance",
    rbacScope: "Restricted to BAC, TWG, HoPE, and Audit roles (strictly zero sealed-bid prices or bidder PII).",
    purpose: "Checks PhilGEPS posting window, pre-bid floor, EPA hold, observer 5-day notices, blind evaluation progress, active protests, and failed-bidding status.",
  },
  {
    name: "get_contract_delivery_health",
    mode: "read-only",
    label: "Checking Contract Delivery, Securities & Liquidated Damages",
    rbacScope: "Central contract/finance/audit roles view all; department users scoped to authorized units (zero supplier PII).",
    purpose: "Computes centavo-exact Liquidated Damages, 10% rescission & variation ceilings, performance/warranty security status, and invoice/delivery progress.",
  },
]);

export const TOOL_LABEL_MAP = Object.freeze(
  Object.fromEntries(AI_TOOL_SPEC_LIST.map((s) => [s.name, s.label]))
);

// ── 2. Individual Tool Handlers ──────────────────────────────────────────────

async function handleGetDepartmentAndDivisionPools(args = {}, ctx = {}, deps = {}) {
  const fy = fiscalYearFilter(args.fiscalYear ?? ctx.fiscalYear ?? null);
  const requestedDeptId = toPositiveInt(args.departmentId);

  const scope = await checkDepartmentAccess(ctx.req, requestedDeptId, BUDGET_CENTRAL_PERMISSIONS, deps);
  if (!scope.allowed) {
    return { error: scope.error, statusCode: 403 };
  }

  const ledgerFn = deps.buildLedger ?? buildLedger;
  let deptFilter = requestedDeptId;
  if (!scope.central) {
    if (requestedDeptId && scope.accessibleIds.includes(requestedDeptId)) {
      deptFilter = requestedDeptId;
    } else if (scope.accessibleIds.length === 1) {
      deptFilter = scope.accessibleIds[0];
    } else {
      // Department Head with multiple child divisions — filter via parent department
      const deptRows = await (deps.Department ?? Department).findAll({
        where: { id: { [Op.in]: scope.accessibleIds } },
        attributes: ["id", "unitType", "parentDepartmentId"],
      });
      const parentRow = deptRows.find((d) => d.unitType !== "division") ?? deptRows[0];
      deptFilter = parentRow?.parentDepartmentId ?? parentRow?.id ?? scope.accessibleIds[0];
    }
  }

  const ledger = await ledgerFn({
    fiscalYear: fy ?? "all",
    ...(deptFilter ? { departmentId: deptFilter } : {}),
  });

  const allowedSet = scope.central ? null : new Set(scope.accessibleIds.map(Number));
  const lines = (ledger.lines ?? [])
    .filter((line) => {
      if (!allowedSet) return true;
      if (allowedSet.has(Number(line.departmentId))) return true;
      return (line.divisionAllocations ?? []).some((d) => allowedSet.has(Number(d.divisionId)));
    })
    .slice(0, 30)
    .map((line) => {
      const divs = (line.divisionAllocations ?? [])
        .filter((d) => !allowedSet || allowedSet.has(Number(d.divisionId)) || allowedSet.has(Number(line.departmentId)))
        .map((d) => ({
          divisionId: d.divisionId,
          divisionCode: d.divisionCode,
          divisionName: d.divisionName,
          allocatedAmount: num(d.allocatedAmount ?? d.amount),
          programmed: num(d.programmed),
          reserved: num(d.reserved),
          obligated: num(d.obligated),
          disbursed: num(d.disbursed),
          committed: num(d.committed),
          programAvailable: num(d.programAvailable ?? d.availableForPlanning),
          reserveAvailable: num(d.reserveAvailable ?? d.availableForAllocation),
          utilizationPct:
            num(d.allocatedAmount ?? d.amount) > 0
              ? Number(((num(d.obligated) / num(d.allocatedAmount ?? d.amount)) * 100).toFixed(1))
              : 0,
        }));
      return {
        appropriationId: line.appropriationId ?? line.id,
        ordinanceNo: line.ordinanceNo,
        fiscalYear: line.fiscalYear,
        fund: line.fund,
        expenseClass: line.expenseClass,
        title: line.title,
        departmentId: line.departmentId,
        departmentCode: line.departmentCode ?? line.office?.code ?? null,
        departmentName: line.departmentName ?? line.office?.name ?? null,
        appropriated: num(line.appropriated),
        programmed: num(line.programmed),
        obligated: num(line.obligated),
        disbursed: num(line.disbursed),
        unprogrammed: num(line.unprogrammed),
        unobligated: num(line.unobligated),
        unexpended: num(line.unexpended),
        unpaidObligations: num(line.unpaid),
        divisionAllocatedTotal: num(line.divisionAllocatedTotal),
        unallocatedParentPool: num(line.unallocatedParentPool),
        divisions: divs,
      };
    });

  return {
    fiscalYear: ledger.fiscalYear ?? fy ?? "all",
    scopeMode: scope.central ? "municipalWide" : "departmentScoped",
    appropriationCount: lines.length,
    totals: {
      appropriated: sumMoney(lines, (l) => l.appropriated),
      programmed: sumMoney(lines, (l) => l.programmed),
      obligated: sumMoney(lines, (l) => l.obligated),
      disbursed: sumMoney(lines, (l) => l.disbursed),
      unobligated: sumMoney(lines, (l) => l.unobligated),
      unexpended: sumMoney(lines, (l) => l.unexpended),
      unpaidObligations: sumMoney(lines, (l) => l.unpaidObligations),
      divisionAllocatedTotal: sumMoney(lines, (l) => l.divisionAllocatedTotal),
      unallocatedParentPool: sumMoney(lines, (l) => l.unallocatedParentPool),
    },
    appropriations: lines,
  };
}

async function handleGetMarketScopingDiagnostics(args = {}, ctx = {}, deps = {}) {
  const studyId = toPositiveInt(args.studyId ?? ctx.entityId);
  if (!studyId) return { error: "A valid numeric studyId is required.", statusCode: 400 };

  const MsModel = deps.MarketScoping ?? MarketScoping;
  const study = await MsModel.findByPk(studyId, {
    include: [
      { model: Department, as: "department", attributes: ["id", "code", "name", "unitType", "parentDepartmentId"] },
      { model: MarketScopingItem, as: "items", attributes: ["id", "itemNo", "itemName", "quantity", "unit", "estimatedTotalCost", "expectedLeadTimeDays"] },
      { model: MarketScopingMethod, as: "methods", attributes: ["id", "methodType", "isConducted", "activityDate", "limitationsNote"] },
      // Strict zero-PII projection: NEVER pull contactPerson, contactEmail, contactPhone, or address.
      { model: MarketScopingSupplier, as: "suppliers", attributes: ["id", "geographicScope", "researchStage"] },
      {
        model: MarketScopingObservation,
        as: "observations",
        attributes: [
          "id",
          "sourceType",
          "quantity",
          "unitPrice",
          "vatIncluded",
          "vatAmount",
          "shippingCost",
          "installationCost",
          "totalNormalizedPrice",
          "normalizedUnitPrice",
          "observedDate",
          "validityDate",
          "deliveryLeadDays",
          "isComparable",
          "excludedFromAnalysis",
          "exclusionReason",
          "isHistoricalWarning",
        ],
      },
      { model: MarketScopingAssessment, as: "assessment" },
      { model: MarketScopingRisk, as: "risks" },
      { model: MarketScopingEvidence, as: "evidenceLinks", attributes: ["id", "evidenceCategory", "obtainedDate"] },
    ],
  });

  if (!study) return { error: `Market Scoping study #${studyId} was not found.`, statusCode: 404 };

  const scope = await checkDepartmentAccess(ctx.req, study.departmentId, MS_CENTRAL_PERMISSIONS, deps);
  if (!scope.allowed) return { error: scope.error, statusCode: 403 };

  const [lgu, policy] = await Promise.all([
    (deps.getLguProfile ?? getLguProfile)(),
    (deps.loadMarketScopingPolicy ?? loadMarketScopingPolicy)(),
  ]);

  const riskIndicators = evaluateStudyRiskIndicators({
    study,
    lgu,
    policy,
    fiscalYear: study.fiscalYear,
  });

  const assessment = study.assessment ?? null;
  const matrixParameters = GPPB_MATRIX_PARAMETERS.map((param) => {
    const statusVal = assessment?.[param.statusField] ?? null;
    const remarksVal = assessment?.[param.remarksField] ?? null;
    return {
      key: param.key,
      label: param.label,
      status: statusVal,
      hasRemarks: Boolean(remarksVal && String(remarksVal).trim()),
      missing: !statusVal,
    };
  });

  const missingMatrixItems = matrixParameters.filter((m) => m.missing).map((m) => m.label);
  const technicalFlags = assessment
    ? {
        tooRestrictive: Boolean(assessment.tooRestrictive),
        unavailableLocally: Boolean(assessment.unavailableLocally),
        requiresSpecializedInstallation: Boolean(assessment.requiresSpecializedInstallation),
        incompatibleEquipment: Boolean(assessment.incompatibleEquipment),
        limitedSpareParts: Boolean(assessment.limitedSpareParts),
        excessiveDeliveryPeriod: Boolean(assessment.excessiveDeliveryPeriod),
      }
    : null;

  const observations = study.observations ?? [];
  const excludedCount = observations.filter((o) => o.excludedFromAnalysis).length;
  const nonComparableCount = observations.filter((o) => o.isComparable === false).length;
  const conductedMethods = (study.methods ?? [])
    .filter((m) => m.isConducted)
    .map((m) => m.methodType);

  return {
    studyId: study.id,
    referenceNo: study.referenceNo,
    version: Number(study.version ?? 1),
    isLatestRevision: Boolean(study.isLatestRevision),
    fiscalYear: study.fiscalYear,
    title: study.title,
    category: study.category,
    status: study.status,
    validUntil: study.validUntil ?? null,
    isExpired: isStudyExpired(study),
    department: study.department
      ? {
          id: study.department.id,
          code: study.department.code,
          name: study.department.name,
          unitType: study.department.unitType ?? "department",
        }
      : { id: study.departmentId },
    appEntryId: study.appEntryId ?? null,
    pricing: {
      proposedAbc: num(study.proposedAbc),
      comparableObservationCount: Number(study.comparableObservationCount ?? 0),
      totalObservationCount: observations.length,
      excludedObservationCount: excludedCount,
      nonComparableObservationCount: nonComparableCount,
      minTotalPrice: study.minTotalPrice != null ? num(study.minTotalPrice) : null,
      medianTotalPrice: study.medianTotalPrice != null ? num(study.medianTotalPrice) : null,
      maxTotalPrice: study.maxTotalPrice != null ? num(study.maxTotalPrice) : null,
      averageTotalPrice: study.averageTotalPrice != null ? num(study.averageTotalPrice) : null,
      abcMedianDiff: study.abcMedianDiff != null ? num(study.abcMedianDiff) : null,
      abcMedianDiffPct: study.abcMedianDiffPct != null ? num(study.abcMedianDiffPct) : null,
      priceVariationPct: study.priceVariationPct != null ? num(study.priceVariationPct) : null,
      policyVarianceWarningPct: policy.abcVarianceWarningPct,
    },
    supplierFunnel: {
      identified: Number(study.suppliersIdentifiedCount ?? (study.suppliers ?? []).length),
      capable: Number(
        study.suppliersCapableCount ??
          (study.suppliers ?? []).filter((s) => s.researchStage === "preliminarilyCapable").length
      ),
      geographicMix: {
        local: (study.suppliers ?? []).filter((s) => s.geographicScope === "local").length,
        regional: (study.suppliers ?? []).filter((s) => s.geographicScope === "regional").length,
        national: (study.suppliers ?? []).filter((s) => s.geographicScope === "national").length,
      },
      nonEligibilityNote:
        "Preliminary market participants only; formal procurement eligibility is determined separately by the BAC.",
    },
    conductedMethods,
    evidenceCount: (study.evidenceLinks ?? []).length,
    gppbSec10_4Matrix: {
      complete: missingMatrixItems.length === 0,
      missingCount: missingMatrixItems.length,
      missingItems: missingMatrixItems,
      parameters: matrixParameters,
    },
    technicalFlags,
    conclusions: assessment
      ? {
          isMarketAvailable: assessment.isMarketAvailable,
          sufficientSuppliers: assessment.sufficientSuppliers,
          specsFeasible: assessment.specsFeasible,
          abcSupportedByEvidence: assessment.abcSupportedByEvidence,
          deliveryOrSupplyRisksExist: assessment.deliveryOrSupplyRisksExist,
          specAdjustmentsRecommended: assessment.specAdjustmentsRecommended,
        }
      : null,
    deterministicRisks: riskIndicators.map((r) => ({
      riskCode: r.riskCode ?? r.type,
      severity: r.severity,
      title: r.title,
      ruleRef: r.ruleRef,
      summary: r.summary,
      suggestedAction: r.suggestedAction,
    })),
    recordedRisksCount: (study.risks ?? []).length,
  };
}

async function handleCheckAppEntryCompliance(args = {}, ctx = {}, deps = {}) {
  const appEntryId = toPositiveInt(args.appEntryId ?? ctx.entityId);
  if (!appEntryId) return { error: "A valid numeric appEntryId is required.", statusCode: 400 };

  const EntryModel = deps.AppEntry ?? AppEntry;
  const entry = await EntryModel.findByPk(appEntryId, {
    include: [
      {
        model: Department,
        as: "implementingUnit",
        attributes: ["id", "code", "name", "unitType", "parentDepartmentId"],
      },
      {
        model: Appropriation,
        as: "appropriation",
        attributes: ["id", "ordinanceNo", "title", "fiscalYear", "fund", "expenseClass", "amount", "status", "departmentId"],
      },
    ],
  });
  if (!entry) return { error: `APP / PPMP entry #${appEntryId} was not found.`, statusCode: 404 };

  const scope = await checkDepartmentAccess(ctx.req, entry.implementingUnitId, APP_ALL_CENTRAL, deps);
  if (!scope.allowed) return { error: scope.error, statusCode: 403 };

  const [lgu, policy, linkedStudies] = await Promise.all([
    (deps.getLguProfile ?? getLguProfile)(),
    (deps.loadMarketScopingPolicy ?? loadMarketScopingPolicy)(),
    (deps.MarketScoping ?? MarketScoping).findAll({
      where: { appEntryId: entry.id, isLatestRevision: true },
      order: [["id", "DESC"]],
    }),
  ]);

  const abc = num(entry.abc);
  const category = String(entry.category ?? "all").toLowerCase();
  const thresholds = resolveLguThresholds(lgu);
  const modeSuggestion = suggestProcurementMode(abc, lgu, category, entry.sourcingProfile);
  const modeLimitError = entry.procurementMode
    ? modeSuggestion.ineligible[entry.procurementMode] || procurementAmountError(abc, entry.procurementMode, lgu, category)
    : null;
  const selectedMode = entry.procurementMode || modeSuggestion.suggested;
  const prebidMandatory = ["competitiveBidding","limitedSourceBidding","competitiveDialogue","unsolicitedOffer"].includes(selectedMode)
    && requiresPrebidConference(abc, lgu, category);
  const marketScopingGate = evaluateAppMarketScopingGate({ entry, linkedStudies, policy });

  let budgetPoolCheck = null;
  if (entry.appropriationId) {
    const pool = await (deps.computeAppropriationUnitPool ?? computeAppropriationUnitPool)(
      entry.appropriationId
    );
    if (pool) {
      const unitId = Number(entry.implementingUnitId);
      const isDivision = entry.implementingUnit?.unitType === "division";
      const divSlice = isDivision ? pool.divisionsById.get(unitId) ?? null : null;
      budgetPoolCheck = {
        appropriationId: pool.appropriationId,
        appropriationAmount: pool.amount,
        unitScope: isDivision ? "division" : "parent",
        unitCode: entry.implementingUnit?.code ?? null,
        unitAllocatedCeiling: isDivision ? (divSlice?.amount ?? 0) : pool.unallocatedParentPool,
        unitProgrammed: isDivision ? (divSlice?.programmed ?? 0) : pool.parentDirectProgrammed,
        unitAvailableForPlanning: isDivision
          ? (divSlice?.availableForPlanning ?? 0)
          : pool.unallocatedParentProgramAvailable,
        divisionAllocationMissing: isDivision && !divSlice,
      };
    }
  }

  const issues = [];
  if (modeLimitError) {
    issues.push({
      code: "MODE_CEILING_EXCEEDED",
      severity: "high",
      ruleRef: "RA 12009 IRR Sec. 32.1 / Sec. 34.2",
      message: modeLimitError,
    });
  }
  if (entry.procurementMode && entry.procurementMode !== "competitiveBidding" && !entry.justification) {
    issues.push({
      code: "MISSING_ALTERNATIVE_MODE_JUSTIFICATION",
      severity: "medium",
      ruleRef: "RA 12009 IRR Sec. 26 / Sec. 34",
      message: `Alternative procurement mode "${entry.procurementMode}" requires a documented statutory justification.`,
    });
  }
  if (budgetPoolCheck?.divisionAllocationMissing) {
    issues.push({
      code: "MISSING_DIVISION_CEILING",
      severity: "high",
      ruleRef: "LGC Sec. 305 & Division Budget Control",
      message: "Implementing division has no active DivisionAllocation ceiling under the linked appropriation.",
    });
  }
  for (const w of marketScopingGate.warnings ?? []) {
    issues.push({
      code: w.code,
      severity: w.severity,
      ruleRef: "RA 12009 Sec. 10 & IRR Sec. 10.4",
      message: w.message,
    });
  }

  return {
    appEntryId: entry.id,
    projectTitle: entry.projectTitle,
    fiscalYear: entry.fiscalYear,
    planCycle: entry.planCycle,
    planStage: entry.planStage,
    status: entry.status,
    category,
    abc,
    selectedProcurementMode: entry.procurementMode,
    implementingUnit: entry.implementingUnit
      ? {
          id: entry.implementingUnit.id,
          code: entry.implementingUnit.code,
          name: entry.implementingUnit.name,
          unitType: entry.implementingUnit.unitType ?? "department",
        }
      : { id: entry.implementingUnitId },
    thresholds: {
      lguType: thresholds.lguType,
      incomeClass: thresholds.incomeClass,
      svpCeiling: thresholds.svpCeiling,
      directAcquisitionCeiling: thresholds.directAcquisitionCeiling,
      postingExemptionCeiling: thresholds.postingExemptionCeiling,
      prebidConferenceFloor: thresholds.prebidFloor,
    },
    schedule: {
      frequency: entry.procurementSchedule?.frequency ?? "quarter range",
      periods: entry.procurementSchedule?.periods?.length ?? 0,
      guidance: "Review deadlines against delivery lead times. Apply thresholds to the full package and document schedule changes.",
    },
    reviewGuidance: "Confirm market evidence, recorded justification and human approvals. Bidding differences require review of open obligations, funding restrictions and certified savings. Only authorized officers may post changes.",
    modeCompliance: {
      validForSelectedMode: !modeLimitError,
      modeLimitError,
      suggestedMode: modeSuggestion.suggested,
      rationale: modeSuggestion.rationale,
      citation: modeSuggestion.citation,
      postingRequired: selectedMode === "directAcquisition" ? false :
        selectedMode === "smallValueProcurement" ? abc > postingExemptionFor(lgu, category) : true,
      mandatoryPrebidConference: prebidMandatory,
    },
    marketScopingGate: {
      allowed: marketScopingGate.allowed,
      readiness: marketScopingGate.readiness,
      blockedReason: marketScopingGate.blockedReason,
      studyRef: marketScopingGate.summary?.referenceNo ?? null,
      studyStatus: marketScopingGate.summary?.status ?? null,
      abcVsMedianDiffPct: marketScopingGate.summary?.abcVsMedianDiffPct ?? null,
      policyGateMode: marketScopingGate.policy?.gateMode ?? "mandatory",
    },
    budgetPoolCheck,
    issues,
  };
}

async function handleGetPrBottlenecksAndSplitting(args = {}, ctx = {}, deps = {}) {
  const fy = fiscalYearFilter(args.fiscalYear ?? ctx.fiscalYear ?? null);
  const requestedDeptId = toPositiveInt(args.departmentId);

  const scope = await checkDepartmentAccess(ctx.req, requestedDeptId, PR_ALL_CENTRAL, deps);
  if (!scope.allowed) return { error: scope.error, statusCode: 403 };

  const where = {};
  if (!scope.central) {
    const allowed =
      requestedDeptId && scope.accessibleIds.includes(requestedDeptId)
        ? [requestedDeptId]
        : scope.accessibleIds;
    where.departmentId = allowed.length === 1 ? allowed[0] : { [Op.in]: allowed };
  } else if (requestedDeptId) {
    // Include child divisions if a parent department is requested
    const childDepts = await (deps.Department ?? Department).findAll({
      where: { parentDepartmentId: requestedDeptId, status: "active" },
      attributes: ["id"],
    });
    const ids = [requestedDeptId, ...childDepts.map((d) => Number(d.id))];
    where.departmentId = ids.length === 1 ? ids[0] : { [Op.in]: ids };
  }

  const [prs, lgu] = await Promise.all([
    (deps.PrHeader ?? PrHeader).findAll({
      where,
      include: [
        { model: PrLineItem, as: "lineItems", attributes: ["id", "description", "quantity", "unit", "lineTotal"] },
        {
          model: Department,
          as: "department",
          attributes: ["id", "code", "name", "unitType", "parentDepartmentId"],
          include: [{ model: Department, as: "parentDepartment", attributes: ["id", "code", "name"] }],
        },
        { model: ProcurementMode, as: "procurementMode", attributes: ["id", "key", "name"] },
        {
          model: AppEntry,
          as: "appEntry",
          attributes: ["id", "fiscalYear", "category", "projectTitle"],
          ...(fy !== null ? { where: { fiscalYear: fy }, required: true } : {}),
        },
      ],
      order: [
        ["submittedAt", "ASC"],
        ["createdAt", "ASC"],
      ],
      limit: 200,
    }),
    (deps.getLguProfile ?? getLguProfile)(),
  ]);

  const nowMs = Date.now();
  const bottlenecks = [];
  for (const pr of prs) {
    if (!STALLED_PR_STATES.has(pr.status)) continue;
    const refTs = new Date(pr.updatedAt ?? pr.submittedAt ?? pr.createdAt).getTime();
    const daysWaiting = Number.isFinite(refTs) ? Math.max(0, Math.floor((nowMs - refTs) / DAY_MS)) : 0;
    if (daysWaiting >= 7) {
      bottlenecks.push({
        prId: pr.id,
        prNumber: pr.prNumber,
        status: pr.status,
        daysWaiting,
        severity: daysWaiting >= 30 ? "high" : daysWaiting >= 14 ? "medium" : "low",
        totalAmount: num(pr.totalAmount),
        departmentCode: pr.department?.code ?? null,
        departmentName: pr.department?.name ?? null,
        isEmergency: Boolean(pr.isEmergency),
      });
    }
  }
  bottlenecks.sort((a, b) => b.daysWaiting - a.daysWaiting || b.totalAmount - a.totalAmount);

  const splittingRisks = detectProcurementSplittingRisks({ prs, lgu }).slice(0, 15).map((r) => ({
    id: r.id,
    scope: r.scope ?? "unit",
    severity: r.severity,
    departmentCode: r.departmentCode,
    departmentName: r.departmentName,
    unitLabels: r.unitLabels ?? null,
    prCount: r.prCount,
    prNumbers: r.prNumbers,
    combinedAmount: r.combinedAmount,
    svpCeiling: r.svpCeiling,
    ruleRef: r.ruleRef,
    summary: r.summary,
  }));

  return {
    fiscalYear: fy ?? "all",
    scopeMode: scope.central ? "municipalWide" : "departmentScoped",
    scannedPrCount: prs.length,
    svpCeiling: resolveLguThresholds(lgu).svpCeiling,
    stalledBottleneckCount: bottlenecks.length,
    stalledBottlenecks: bottlenecks.slice(0, 15),
    splittingClusterCount: splittingRisks.length,
    splittingClusters: splittingRisks,
  };
}

async function handleSimulateBudgetShift(args = {}, ctx = {}, deps = {}) {
  const appropriationId = toPositiveInt(args.appropriationId ?? ctx.entityId);
  if (!appropriationId) {
    return { error: "A valid numeric appropriationId is required.", statusCode: 400 };
  }

  const amountCents = cents(args.amount);
  if (amountCents <= 0) {
    return { error: "Simulation shift amount must be greater than ₱0.00.", statusCode: 400 };
  }

  const poolFn = deps.computeAppropriationUnitPool ?? computeAppropriationUnitPool;
  const pool = await poolFn(appropriationId);
  if (!pool) {
    return { error: `Appropriation #${appropriationId} was not found.`, statusCode: 404 };
  }

  const scope = await checkDepartmentAccess(ctx.req, pool.departmentId, BUDGET_CENTRAL_PERMISSIONS, deps);
  if (!scope.allowed) return { error: scope.error, statusCode: 403 };

  const normalizeUnitKey = (raw) => {
    const str = String(raw ?? "").trim().toLowerCase();
    if (!str || str === "parent" || str === "unallocated" || Number(str) === Number(pool.departmentId)) {
      return "parent";
    }
    const id = toPositiveInt(str);
    return id ?? null;
  };

  const fromKey = normalizeUnitKey(args.fromUnitId);
  const toKey = normalizeUnitKey(args.toUnitId);
  if (fromKey == null || toKey == null) {
    return {
      error: "Both fromUnitId and toUnitId must be either 'parent' or a valid numeric division ID.",
      statusCode: 400,
    };
  }
  if (fromKey === toKey) {
    return { error: "Source unit and destination unit must be different.", statusCode: 400 };
  }

  const describeUnit = (key) => {
    if (key === "parent") {
      const currentCents = cents(pool.unallocatedParentPool);
      const committedCents = cents(pool.parentDirectCommitted);
      const programmedCents = cents(pool.parentDirectProgrammed);
      const reservedCents = cents(pool.parentDirectReserved);
      return {
        unitKey: "parent",
        unitType: "parentPool",
        label: "Parent Department Unallocated Pool",
        currentCents,
        committedCents,
        programmedCents,
        reservedCents,
        maxShiftableOutCents: Math.max(0, currentCents - committedCents),
        exists: true,
      };
    }
    const div = pool.divisionsById.get(Number(key)) ?? null;
    if (!div) {
      return {
        unitKey: Number(key),
        unitType: "division",
        label: `Division #${key}`,
        currentCents: 0,
        committedCents: 0,
        programmedCents: 0,
        reservedCents: 0,
        maxShiftableOutCents: 0,
        exists: false,
      };
    }
    const currentCents = div.status === "active" ? cents(div.amount) : 0;
    const committedCents = cents(div.committed);
    return {
      unitKey: div.divisionId,
      unitType: "division",
      divisionCode: div.divisionCode,
      label: `${div.divisionCode ?? `DIV-${div.divisionId}`} — ${div.divisionName ?? "Division"}`,
      currentCents,
      committedCents,
      programmedCents: cents(div.programmed),
      reservedCents: cents(div.reserved),
      maxShiftableOutCents: Math.max(0, currentCents - committedCents),
      exists: true,
    };
  };

  const fromUnit = describeUnit(fromKey);
  const toUnit = describeUnit(toKey);

  // If destination is a division not yet allocated on this appropriation, confirm it belongs to parent
  if (toKey !== "parent" && !toUnit.exists) {
    const divRow = await (deps.Department ?? Department).findByPk(Number(toKey), {
      attributes: ["id", "code", "name", "unitType", "parentDepartmentId", "status"],
    });
    if (
      !divRow ||
      divRow.status !== "active" ||
      divRow.unitType !== "division" ||
      Number(divRow.parentDepartmentId) !== Number(pool.departmentId)
    ) {
      return {
        error: `Destination Division #${toKey} is not an active child division of Appropriation #${appropriationId}'s parent department.`,
        statusCode: 400,
      };
    }
    toUnit.divisionCode = divRow.code;
    toUnit.label = `${divRow.code} — ${divRow.name} (New Allocation)`;
    toUnit.exists = true;
  }

  if (fromKey !== "parent" && !fromUnit.exists) {
    return {
      error: `Source Division #${fromKey} has no active allocation under Appropriation #${appropriationId}.`,
      statusCode: 400,
    };
  }

  const fromAfterCents = fromUnit.currentCents - amountCents;
  const toAfterCents = toUnit.currentCents + amountCents;

  const enactedCents = cents(pool.amount);
  const currentDivTotalCents = cents(pool.divisionAllocatedTotal);
  const deltaDivTotalCents =
    fromKey === "parent" && toKey !== "parent"
      ? amountCents
      : fromKey !== "parent" && toKey === "parent"
        ? -amountCents
        : 0;
  const afterDivTotalCents = currentDivTotalCents + deltaDivTotalCents;

  let feasible = true;
  let reason =
    "Feasible within the enacted appropriation ordinance. No Sangguniang Bayan supplemental ordinance is required because the shift stays inside the same parent appropriation and respects committed floors.";

  if (amountCents > fromUnit.maxShiftableOutCents) {
    feasible = false;
    reason = `Infeasible: ${fromUnit.label} has ₱${pesosFromCents(fromUnit.currentCents).toLocaleString("en-PH")} allocated and ₱${pesosFromCents(fromUnit.committedCents).toLocaleString("en-PH")} already programmed/reserved (floor). Maximum shiftable surplus is ₱${pesosFromCents(fromUnit.maxShiftableOutCents).toLocaleString("en-PH")}, which is less than the requested ₱${pesosFromCents(amountCents).toLocaleString("en-PH")}.`;
  } else if (afterDivTotalCents > enactedCents) {
    feasible = false;
    reason = `Infeasible: resulting division allocations (₱${pesosFromCents(afterDivTotalCents).toLocaleString("en-PH")}) would exceed the enacted appropriation ceiling (₱${pesosFromCents(enactedCents).toLocaleString("en-PH")}).`;
  }

  return {
    simulatedOnly: true,
    noDatabaseChanges: true,
    feasible,
    reason,
    statutoryBasis:
      "LGC (RA 7160) Sec. 305 & Sec. 336 — intra-appropriation division ceiling adjustments must preserve committed obligations/APP plans and never exceed the enacted Appropriation Ordinance.",
    appropriation: {
      appropriationId: pool.appropriationId,
      fiscalYear: pool.fiscalYear,
      parentDepartmentId: pool.departmentId,
      enactedCeiling: pesosFromCents(enactedCents),
      divisionAllocatedBefore: pesosFromCents(currentDivTotalCents),
      divisionAllocatedAfter: pesosFromCents(afterDivTotalCents),
      unallocatedParentPoolBefore: pesosFromCents(cents(pool.unallocatedParentPool)),
      unallocatedParentPoolAfter: pesosFromCents(enactedCents - afterDivTotalCents),
    },
    shiftAmount: pesosFromCents(amountCents),
    before: {
      fromUnit: {
        unitKey: fromUnit.unitKey,
        label: fromUnit.label,
        allocated: pesosFromCents(fromUnit.currentCents),
        committedFloor: pesosFromCents(fromUnit.committedCents),
        availableSurplus: pesosFromCents(fromUnit.maxShiftableOutCents),
      },
      toUnit: {
        unitKey: toUnit.unitKey,
        label: toUnit.label,
        allocated: pesosFromCents(toUnit.currentCents),
        committedFloor: pesosFromCents(toUnit.committedCents),
        availableSurplus: pesosFromCents(toUnit.maxShiftableOutCents),
      },
    },
    after: {
      fromUnit: {
        unitKey: fromUnit.unitKey,
        label: fromUnit.label,
        allocated: pesosFromCents(fromAfterCents),
        committedFloor: pesosFromCents(fromUnit.committedCents),
        availableSurplus: pesosFromCents(Math.max(0, fromAfterCents - fromUnit.committedCents)),
      },
      toUnit: {
        unitKey: toUnit.unitKey,
        label: toUnit.label,
        allocated: pesosFromCents(toAfterCents),
        committedFloor: pesosFromCents(toUnit.committedCents),
        availableSurplus: pesosFromCents(Math.max(0, toAfterCents - toUnit.committedCents)),
      },
    },
  };
}

async function handleSearchStatutoryPolicy(args = {}, ctx = {}, deps = {}) {
  const query = String(args.query ?? "").trim();
  if (!query) return { error: "A non-empty policy search query is required.", statusCode: 400 };
  const topK = Math.min(8, Math.max(1, Number(args.topK ?? 5) || 5));

  const [baseChunks, lgu, marketScopingPolicy] = await Promise.all([
    (deps.loadActivePolicyChunks ?? loadActivePolicyChunks)(),
    (deps.getLguProfile ?? getLguProfile)().catch(() => null),
    (deps.loadMarketScopingPolicy ?? loadMarketScopingPolicy)().catch(() => null),
  ]);

  const dynamicChunks = buildDynamicPolicyContextChunks({ lgu, marketScopingPolicy });
  const allChunks = [...baseChunks, ...dynamicChunks];

  let queryEmbedding = null;
  const hasStoredEmbeddings = allChunks.some(
    (c) => Array.isArray(c.embeddingVector) && c.embeddingVector.length > 0
  );
  if (hasStoredEmbeddings && (ctx.aiClient || ctx.env?.GEMINI_API_KEY || process.env.GEMINI_API_KEY)) {
    try {
      queryEmbedding = await (deps.embedTextWithGemini ?? embedTextWithGemini)(query, {
        aiClient: ctx.aiClient,
        env: ctx.env ?? process.env,
      });
    } catch {
      queryEmbedding = null;
    }
  }

  const retrieval = rankPolicyChunks(query, allChunks, {
    queryEmbedding,
    topK,
  });

  return {
    query,
    fusionMethod: retrieval.fusionMethod ?? (queryEmbedding ? "rrf" : "lexical"),
    retrievalMode: retrieval.retrievalMode ?? "lexical",
    topScore: retrieval.topScore ?? 0,
    resultCount: (retrieval.chunks ?? []).length,
    chunks: (retrieval.chunks ?? []).map((c) => ({
      chunkKey: c.chunkKey,
      law: c.law,
      sectionRef: c.sectionRef,
      title: c.title,
      score: c.score,
      rrfScore: c.rrfScore ?? null,
      lexRank: c.lexRank ?? null,
      vecRank: c.vecRank ?? null,
      content: c.content,
    })),
  };
}

async function handleGetRfqComplianceStatus(args = {}, ctx = {}, deps = {}) {
  const rfqId = toPositiveInt(args.rfqId ?? ctx.entityId);
  if (!rfqId) return { error: "A valid numeric rfqId is required.", statusCode: 400 };

  const roleKey = ctx.req?.currentUser?.Role?.key ?? ctx.user?.Role?.key ?? null;
  if (roleKey === "vendor" || !hasAnyPerm(ctx.req, RFQ_VIEW_PERMISSIONS)) {
    return {
      error: "Access denied: solicitation compliance diagnostics require BAC, TWG, HoPE, or Audit authorization.",
      statusCode: 403,
    };
  }

  const RfqModel = deps.Rfq ?? Rfq;
  const rfq = await RfqModel.findByPk(rfqId, {
    attributes: [
      "id",
      "referenceNo",
      "title",
      "abc",
      "category",
      "publishDate",
      "closingDate",
      "openingDate",
      "prebidRequired",
      "prebidAt",
      "postingRequired",
      "philgepsPostedAt",
      "philgepsReference",
      "isEarlyProcurement",
      "twgRequired",
      "status",
      "prHeaderId",
      "appEntryId",
      "procurementModeId",
    ],
    include: [
      { model: ProcurementMode, as: "mode", attributes: ["id", "key", "name"] },
      {
        model: PrHeader,
        as: "purchaseRequisition",
        attributes: ["id", "prNumber", "departmentId", "status"],
        include: [{ model: Department, as: "department", attributes: ["id", "code", "name"] }],
      },
      {
        model: AppEntry,
        as: "appEntry",
        attributes: ["id", "fiscalYear", "projectTitle", "planStage", "status", "appropriationId", "implementingUnitId"],
        include: [{ model: Department, as: "implementingUnit", attributes: ["id", "code", "name"] }],
      },
      // Strict IRR Sec. 54.1 / Sec. 58 sealed-bid projection: NEVER query totalBidPrice,
      // vendorId, or Vendor records in this advisory tool.
      {
        model: Bid,
        as: "bids",
        attributes: ["id", "technicalSubmitted", "financialSealed", "submittedAt", "blindLabel", "status"],
      },
      {
        model: Protest,
        as: "protests",
        attributes: ["id", "stage", "status", "filedAt", "dueAt", "decidedLate", "filedOnTime"],
      },
      {
        model: ProcurementAttempt,
        as: "attempt",
        attributes: ["id", "projectKey", "attemptNumber", "status", "failureReason"],
      },
    ],
  });

  if (!rfq) return { error: `Solicitation (RFQ/ITB) #${rfqId} was not found.`, statusCode: 404 };

  const bids = Array.isArray(rfq.bids) ? rfq.bids : [];
  const bidIds = bids.map((b) => b.id).filter(Boolean);

  const [lgu, observerInvitations, twgDeclarationsCount, twgAssessments, evaluations, failedAttemptCount] =
    await Promise.all([
      (deps.getLguProfile ?? getLguProfile)(),
      (deps.ObserverInvitation ?? ObserverInvitation).findAll({
        where: { rfqId: rfq.id },
        attributes: ["id", "stage", "scheduledAt", "invitedAt"],
      }),
      (deps.TwgDeclaration ?? TwgDeclaration).count({
        where: { rfqId: rfq.id, noConflictDeclared: true },
      }),
      bidIds.length > 0
        ? (deps.TwgAssessment ?? TwgAssessment).findAll({
            where: { bidId: { [Op.in]: bidIds } },
            attributes: ["id", "bidId", "status", "excludedForConflict", "noConflictDeclared"],
          })
        : Promise.resolve([]),
      bidIds.length > 0
        ? (deps.Evaluation ?? Evaluation).findAll({
            where: { bidId: { [Op.in]: bidIds } },
            attributes: ["id", "bidId", "status", "blindFlag", "noConflictDeclared"],
          })
        : Promise.resolve([]),
      rfq.attempt?.projectKey
        ? (deps.ProcurementAttempt ?? ProcurementAttempt).count({
            where: { projectKey: rfq.attempt.projectKey, status: "failed" },
          })
        : Promise.resolve(rfq.status === "failed" ? 1 : 0),
    ]);

  const abc = num(rfq.abc);
  const category = String(rfq.category ?? "goods").toLowerCase();
  const modeKey = rfq.mode?.key ?? null;
  const minPostDays = minimumPostingDays(rfq);
  const records = await (deps.ProcurementEvidence ?? ProcurementEvidence).findAll({
    where:{rfqId:rfq.id}, attributes:["channel","status","eventAt","vendorId"]
  });
  const external = records.find(row => row.channel === "philgeps" && row.status === "verified");
  const philgepsPosted = Boolean(external?.eventAt);
  const premisesVerified = records.some(row => row.channel === "premises" && row.status === "verified");
  const invitations = new Set(records.filter(row=>row.channel==="invitation" && row.status==="recorded").map(row=>row.vendorId)).size;
  const postingDurationDays =
    philgepsPosted && rfq.closingDate
      ? Math.floor((new Date(rfq.closingDate).getTime() - new Date(external.eventAt).getTime()) / DAY_MS)
      : null;
  const postingWindowCompliant =
    !rfq.postingRequired ||
    minPostDays === 0 ||
    (philgepsPosted && (postingDurationDays == null || postingDurationDays >= minPostDays));

  const prebidMandatory = Boolean(rfq.prebidRequired) ||
    (["competitiveBidding", "competitiveDialogue", "limitedSourceBidding", "unsolicitedOffer"].includes(modeKey) &&
      requiresPrebidConference(abc, lgu, category));
  const prebidRecorded = Boolean(rfq.prebidAt);
  const prebidReference = /consult/.test(category) ? "shortlist determination" : "PhilGEPS posting";
  const prebidTiming = checkPrebidTiming({
    // The solicitation has no shortlist determination timestamp. Leave that gap unverified.
    referenceAt: prebidReference === "PhilGEPS posting" ? external?.eventAt ?? null : null,
    conferenceAt: rfq.prebidAt,
    deadlineAt: rfq.closingDate,
  });
  const prebidCompliant = prebidRecorded ? prebidTiming.compliant : !prebidMandatory;

  const timelyObserverCount = observerInvitations.filter((inv) => {
    if (!inv.scheduledAt || !inv.invitedAt) return false;
    const leadDays = (new Date(inv.scheduledAt).getTime() - new Date(inv.invitedAt).getTime()) / DAY_MS;
    return leadDays >= OBSERVER_NOTICE_DAYS;
  }).length;
  const lateObserverCount = Math.max(0, observerInvitations.length - timelyObserverCount);

  const protests = Array.isArray(rfq.protests) ? rfq.protests : [];
  const activeProtests = protests.filter((p) => p.status === "filed");
  const nowMs = Date.now();
  const overdueProtests = activeProtests.filter((p) => p.dueAt && new Date(p.dueAt).getTime() < nowMs);

  const isPreOpening = ["draft", "published", "closed"].includes(rfq.status);
  const sealedFinancialCount = bids.filter((b) => b.financialSealed !== false).length;
  const unsealedFinancialCount = bids.length - sealedFinancialCount;
  const epaAwardHold = Boolean(rfq.isEarlyProcurement) && (
    !rfq.appEntry?.appropriationId || rfq.appEntry?.planStage !== "finalApp" || rfq.appEntry?.status !== "approved"
  );

  const complianceIssues = [];
  if (modeKey === "smallValueProcurement" && invitations < 3) {
    complianceIssues.push({ code:"SVP_DISTRIBUTION", severity:"high", message:"Document three distinct qualified RFQ recipients. One response permits evaluation, not automatic award.", ruleRef:"IRR 34.3(c)" });
  }
  if (minPostDays && !premisesVerified) {
    complianceIssues.push({ code:"PREMISES_EVIDENCE",severity:"high",message:"Check physical posting evidence and the linked public notice before opening.",ruleRef:"IRR 50.3" });
  }
  if (rfq.postingRequired && !philgepsPosted && !["draft", "cancelled"].includes(rfq.status)) {
    complianceIssues.push({
      code: "MISSING_PHILGEPS_POSTING",
      severity: "high",
      ruleRef: modeKey === "smallValueProcurement" ? "IRR Sec. 34.3(b)" : "IRR Sec. 50.3",
      message: "PhilGEPS posting timestamp/reference has not been recorded for a solicitation requiring public posting.",
    });
  } else if (rfq.postingRequired && postingDurationDays != null && postingDurationDays < minPostDays) {
    complianceIssues.push({
      code: "SHORT_POSTING_WINDOW",
      severity: "high",
      ruleRef: modeKey === "smallValueProcurement" ? "IRR Sec. 34.3(b)" : "IRR Sec. 50.3.1",
      message: `Recorded PhilGEPS posting window (${postingDurationDays} days) is below the required ${minPostDays} calendar days.`,
    });
  }

  if (prebidMandatory && !prebidRecorded && !["draft", "cancelled"].includes(rfq.status)) {
    complianceIssues.push({
      code: "MISSING_MANDATORY_PREBID",
      severity: "high",
      ruleRef: "IRR Sec. 51.1",
      message: `ABC (₱${abc.toLocaleString("en-PH")}) meets/exceeds the mandatory Pre-Bid Conference floor, but no Pre-Bid date is recorded.`,
    });
  }
  if (prebidTiming.tooLate) {
    complianceIssues.push({
      code: "PREBID_LEAD_TIME_SHORT",
      severity: "medium",
      ruleRef: "IRR Sec. 51.2",
      message: `The pre-bid conference is ${prebidTiming.daysBeforeDeadline} calendar days before the submission deadline (minimum 12).`,
    });
  }
  if (prebidTiming.tooEarly) {
    complianceIssues.push({
      code: "PREBID_TOO_EARLY",
      severity: "medium",
      ruleRef: "IRR Sec. 51.2",
      message: `The pre-bid conference is ${prebidTiming.daysAfterReference} calendar days after ${prebidReference} (minimum 7).`,
    });
  }

  if (epaAwardHold) {
    complianceIssues.push({
      code: "EPA_AWARD_HOLD",
      severity: "medium",
      ruleRef: "IRR Sec. 12.4",
      message: "The EPA record does not show both a linked appropriation and an approved Final APP entry. Verify funding approval and effectivity and HoPE approval of the Final APP before award.",
    });
  }

  if (activeProtests.length > 0) {
    complianceIssues.push({
      code: "ACTIVE_PROTEST_HOLD",
      severity: "high",
      ruleRef: activeProtests.some((protest) => protest.stage === "protest") ? "IRR Sec. 86" : "IRR Sec. 66.4",
      message: `${activeProtests.length} active Request for Reconsideration / Protest must be formally resolved before any contract award may proceed.`,
    });
  }

  if (modeKey === "competitiveBidding" && observerInvitations.length === 0 && !["draft", "cancelled"].includes(rfq.status)) {
    complianceIssues.push({
      code: "NO_OBSERVER_INVITATION",
      severity: "medium",
      ruleRef: "IRR Sec. 43",
      message: "No COA / CSO observer invitations are logged yet (minimum 5 calendar days written notice required before each covered stage).",
    });
  } else if (lateObserverCount > 0) {
    complianceIssues.push({
      code: "LATE_OBSERVER_NOTICE",
      severity: "low",
      ruleRef: "IRR Sec. 43",
      message: `${lateObserverCount} observer invitation(s) were sent fewer than ${OBSERVER_NOTICE_DAYS} calendar days before the scheduled stage.`,
    });
  }

  if (bids.length === 1 && !["draft", "published", "cancelled"].includes(rfq.status)) {
    complianceIssues.push({
      code: "SINGLE_BIDDER_TENDER",
      severity: "medium",
      ruleRef: "IRR Sec. 65",
      message: "Only 1 bid was received. Verify technical responsiveness and non-restrictive specifications carefully during evaluation/post-qualification.",
    });
  }

  if (failedAttemptCount >= 2) {
    complianceIssues.push({
      code: "TWO_FAILED_BIDDINGS_REVIEW",
      severity: "medium",
      ruleRef: "IRR Sec. 64 / Sec. 35.1",
      message: `${failedAttemptCount} failed bidding attempts recorded. Mandatory BAC review of terms, specs, and ABC applies before considering Negotiated Procurement (Two Failed Biddings).`,
    });
  }

  const dept = rfq.purchaseRequisition?.department ?? rfq.appEntry?.implementingUnit ?? null;

  return {
    rfqId: rfq.id,
    referenceNo: rfq.referenceNo,
    title: rfq.title,
    status: rfq.status,
    category,
    abc,
    procurementMode: rfq.mode ? { key: rfq.mode.key, name: rfq.mode.name } : null,
    department: dept ? { id: dept.id, code: dept.code, name: dept.name } : null,
    fiscalYear: rfq.appEntry?.fiscalYear ?? null,
    isEarlyProcurement: Boolean(rfq.isEarlyProcurement),
    epaAwardHold,
    posting: {
      postingRequired: Boolean(rfq.postingRequired),
      minimumPostingDays: minPostDays,
      philgepsPosted,
      premisesVerified, invitations,
      philgepsReferenceRecorded: philgepsPosted && Boolean(rfq.philgepsReference),
      postingDurationDays,
      postingWindowCompliant,
    },
    prebid: {
      prebidMandatory,
      prebidRecorded,
      prebidLeadDays: prebidTiming.daysBeforeDeadline,
      prebidDaysAfterReference: prebidTiming.daysAfterReference,
      prebidReference,
      prebidCompliant,
    },
    sealedBidAndEvaluation: {
      isPreOpening,
      totalBidsReceived: bids.length,
      sealedFinancialCount,
      unsealedFinancialCount,
      blindLabelsAssignedCount: bids.filter((b) => Boolean(b.blindLabel)).length,
      twgRequired: Boolean(rfq.twgRequired),
      twgNoConflictDeclarationsCount: twgDeclarationsCount,
      twgAssessmentsSubmitted: twgAssessments.filter((a) => a.status === "submitted").length,
      twgAssessmentsDraft: twgAssessments.filter((a) => a.status === "draft").length,
      bacEvaluationsSubmitted: evaluations.filter((e) => e.status === "submitted").length,
      bacEvaluationsReturned: evaluations.filter((e) => e.status === "returned").length,
      allEvaluationsBlind: evaluations.every((e) => e.blindFlag !== false),
      sealedBidNotice:
        "Financial bid prices and bidder identities are strictly excluded (RA 12009 IRR Sec. 54.1 & Sec. 58). Award recommendation and approval follow IRR Sec. 66.",
    },
    observers: {
      invitationsCount: observerInvitations.length,
      timelyCount: timelyObserverCount,
      lateCount: lateObserverCount,
      requiredLeadDays: OBSERVER_NOTICE_DAYS,
    },
    protests: {
      totalCount: protests.length,
      activeCount: activeProtests.length,
      overdueCount: overdueProtests.length,
      awardBlockedByProtest: activeProtests.length > 0,
    },
    attempts: {
      attemptNumber: rfq.attempt?.attemptNumber ?? 1,
      failedAttemptCount,
      eligibleForNegotiatedTwoFailedBiddings: failedAttemptCount >= 2,
    },
    complianceIssues,
  };
}

async function handleGetContractDeliveryHealth(args = {}, ctx = {}, deps = {}) {
  const contractId = toPositiveInt(args.contractId ?? ctx.entityId);
  if (!contractId) return { error: "A valid numeric contractId is required.", statusCode: 400 };

  const roleKey = ctx.req?.currentUser?.Role?.key ?? ctx.user?.Role?.key ?? null;
  if (roleKey === "vendor") {
    return {
      error: "Access denied: contract advisory diagnostics are restricted to authorized municipal officers.",
      statusCode: 403,
    };
  }

  const ContractModel = deps.Contract ?? Contract;
  const contract = await ContractModel.findByPk(contractId, {
    attributes: [
      "id",
      "contractNo",
      "poRef",
      "amount",
      "amountPaid",
      "instrumentType",
      "category",
      "startDate",
      "deliveryDeadline",
      "noticeToProceedAt",
      "contractDays",
      "timeExtensionDays",
      "actualCompletionAt",
      "status",
      "signedByLguAt",
      "signedByVendorAt",
      "retentionHeld",
      "retentionReleasedAt",
      "variationTotal",
      "terminatedAt",
      "terminationGround",
      "awardId",
    ],
    include: [
      {
        model: Award,
        as: "award",
        attributes: ["id", "noaNumber", "noaDate", "amount", "awardBasis", "status", "rfqId"],
        include: [
          {
            model: Rfq,
            as: "rfq",
            attributes: ["id", "referenceNo", "title", "abc", "category", "prHeaderId", "appEntryId"],
            include: [
              {
                model: PrHeader,
                as: "purchaseRequisition",
                attributes: ["id", "prNumber", "departmentId"],
                include: [{ model: Department, as: "department", attributes: ["id", "code", "name", "unitType"] }],
              },
              {
                model: AppEntry,
                as: "appEntry",
                attributes: ["id", "fiscalYear", "projectTitle", "implementingUnitId"],
                include: [{ model: Department, as: "implementingUnit", attributes: ["id", "code", "name", "unitType"] }],
              },
            ],
          },
        ],
      },
    ],
  });

  if (!contract) return { error: `Contract #${contractId} was not found.`, statusCode: 404 };

  const rfq = contract.award?.rfq ?? null;
  const dept = rfq?.purchaseRequisition?.department ?? rfq?.appEntry?.implementingUnit ?? null;
  const targetDepartmentId = dept?.id ?? rfq?.purchaseRequisition?.departmentId ?? rfq?.appEntry?.implementingUnitId ?? null;

  const isCentral = hasAnyPerm(ctx.req, CONTRACT_CENTRAL_PERMISSIONS);
  if (!isCentral) {
    if (!hasAnyPerm(ctx.req, CONTRACT_SCOPED_PERMISSIONS)) {
      return {
        error: "Access denied: you do not have permission to inspect contract delivery health.",
        statusCode: 403,
      };
    }
    const scope = await checkDepartmentAccess(ctx.req, targetDepartmentId, CONTRACT_CENTRAL_PERMISSIONS, deps);
    if (!scope.allowed) return { error: scope.error, statusCode: 403 };
  }

  const [deliveries, invoices, securities] = await Promise.all([
    (deps.Delivery ?? Delivery).findAll({
      where: { contractId: contract.id },
      attributes: ["id", "deliveredAt", "inspectedAt", "status"],
    }),
    (deps.Invoice ?? Invoice).findAll({
      where: { contractId: contract.id },
      attributes: ["id", "invoiceNo", "amount", "submittedAt", "status"],
      include: [
        {
          model: Payment,
          as: "payment",
          attributes: ["id", "grossAmount", "ewtAmount", "vatWithheldAmount", "retentionAmount", "liquidatedDamages", "amount", "status", "releasedAt"],
        },
      ],
    }),
    (deps.Security ?? Security).findAll({
      where: { entityRef: "contract", entityId: contract.id },
      attributes: ["id", "type", "form", "amount", "percentage", "status", "postedAt", "validUntil"],
    }),
  ]);

  const contractAmountCents = cents(contract.amount);
  const amountPaidCents = cents(contract.amountPaid);
  const unpaidCents = Math.max(0, contractAmountCents - amountPaidCents);
  const variationCents = cents(contract.variationTotal);
  const originalAmount = originalAmountOf(contract);
  const originalAmountCents = cents(originalAmount);
  const variationPctOfOriginal =
    originalAmountCents > 0 ? Number(((variationCents / originalAmountCents) * 100).toFixed(2)) : 0;
  const exceedsVariationCeiling = variationCents > Math.round(originalAmountCents * VARIATION_ORDER_CEILING_RATE);

  const timeInfo = contractTimeStatus(contract);
  const ldInfo = liquidatedDamagesFor(contract);
  const ldPctOfContract =
    contractAmountCents > 0 ? Number(((cents(ldInfo.amount) / contractAmountCents) * 100).toFixed(2)) : 0;
  const daysRemaining =
    timeInfo.started && timeInfo.dueAt && !contract.actualCompletionAt
      ? Math.max(0, Math.ceil((new Date(timeInfo.dueAt).getTime() - Date.now()) / DAY_MS))
      : null;
  const timeStatusLabel = !timeInfo.started
    ? "notStarted"
    : contract.actualCompletionAt
      ? "completed"
      : timeInfo.daysOfDelay > 0
        ? "delayed"
        : "onTrack";

  const perfSec = securities.find((s) => s.type === "performance" && s.status === "posted") ?? null;
  const warrantySec = securities.find((s) => s.type === "warranty" && s.status === "posted") ?? null;
  const missingPerformanceSecurity =
    ["active", "pendingSignatures"].includes(contract.status) && !perfSec;

  const deliveryCounts = {
    total: deliveries.length,
    reported: deliveries.filter((d) => d.status === "reported").length,
    underInspection: deliveries.filter((d) => d.status === "underInspection").length,
    accepted: deliveries.filter((d) => d.status === "accepted").length,
    rejected: deliveries.filter((d) => d.status === "rejected").length,
  };

  const pendingCertInvoices = invoices.filter((i) => i.status === "submitted");
  const certifiedUnpaidInvoices = invoices.filter((i) => i.status === "certified");
  const paidInvoices = invoices.filter((i) => i.status === "paid");
  const totalUnpaidInvoicesCents = [...pendingCertInvoices, ...certifiedUnpaidInvoices].reduce(
    (sum, i) => sum + cents(i.amount),
    0
  );
  const totalLdDeductedCents = invoices.reduce((sum, i) => sum + cents(i.payment?.liquidatedDamages ?? 0), 0);
  const totalRetentionDeductedCents = invoices.reduce((sum, i) => sum + cents(i.payment?.retentionAmount ?? 0), 0);

  const healthIssues = [];
  if (ldInfo.daysOfDelay > 0) {
    healthIssues.push({
      code: ldInfo.rescindable ? "LD_RESCISSION_THRESHOLD_REACHED" : "CONTRACT_DELAY_LD_ACCRUING",
      severity: ldInfo.rescindable ? "high" : "medium",
      ruleRef: "IRR Sec. 71",
      message: ldInfo.rescindable
        ? `Contract is delayed by ${ldInfo.daysOfDelay} day(s) with estimated Liquidated Damages of ₱${num(ldInfo.amount).toLocaleString("en-PH")} (${ldPctOfContract}% of contract price), reaching the 10% statutory rescission threshold.`
        : `Contract is delayed by ${ldInfo.daysOfDelay} day(s); estimated Liquidated Damages are ₱${num(ldInfo.amount).toLocaleString("en-PH")} (${ldPctOfContract}% of contract price).`,
    });
  }
  if (missingPerformanceSecurity) {
    healthIssues.push({
      code: "MISSING_PERFORMANCE_SECURITY",
      severity: "high",
      ruleRef: "IRR Sec. 68",
      message: "No active posted Performance Security is recorded on this contract.",
    });
  }
  if (exceedsVariationCeiling) {
    healthIssues.push({
      code: "VARIATION_CEILING_EXCEEDED",
      severity: "high",
      ruleRef: "IRR Sec. 71",
      message: `Cumulative variation orders (${variationPctOfOriginal}%) exceed the 10% statutory ceiling of the original contract price.`,
    });
  }
  if (contract.status === "active" && !contract.noticeToProceedAt) {
    healthIssues.push({
      code: "MISSING_NOTICE_TO_PROCEED",
      severity: "medium",
      ruleRef: "IRR Sec. 67",
      message: "Active contract has no recorded Notice to Proceed (NTP) timestamp; contract clock and delay tracking cannot start until NTP is recorded.",
    });
  }
  if (deliveryCounts.rejected > 0) {
    healthIssues.push({
      code: "REJECTED_DELIVERIES",
      severity: "medium",
      ruleRef: "IRR Sec. 71",
      message: `${deliveryCounts.rejected} delivery inspection(s) were rejected and require supplier rectification before payment certification.`,
    });
  }

  return {
    contractId: contract.id,
    contractNo: contract.contractNo,
    poRef: contract.poRef ?? null,
    status: contract.status,
    instrumentType: contract.instrumentType,
    category: contract.category,
    fiscalYear: rfq?.appEntry?.fiscalYear ?? null,
    department: dept ? { id: dept.id, code: dept.code, name: dept.name } : null,
    rfqReferenceNo: rfq?.referenceNo ?? null,
    awardNoaNumber: contract.award?.noaNumber ?? null,
    financials: {
      contractAmount: pesosFromCents(contractAmountCents),
      originalContractAmount: pesosFromCents(originalAmountCents),
      amountPaid: pesosFromCents(amountPaidCents),
      unpaidContractBalance: pesosFromCents(unpaidCents),
      disbursementPct:
        contractAmountCents > 0 ? Number(((amountPaidCents / contractAmountCents) * 100).toFixed(1)) : 0,
      retentionHeld: num(contract.retentionHeld),
      retentionReleased: Boolean(contract.retentionReleasedAt),
      variationTotal: pesosFromCents(variationCents),
      variationPctOfOriginal,
      exceedsVariationCeiling,
    },
    schedule: {
      timeStatus: timeStatusLabel,
      started: Boolean(timeInfo.started),
      noticeToProceedAt: contract.noticeToProceedAt ?? null,
      contractDays: contract.contractDays ?? null,
      timeExtensionDays: Number(contract.timeExtensionDays ?? 0),
      dueAt: timeInfo.dueAt ? new Date(timeInfo.dueAt).toISOString() : null,
      daysRemaining,
      daysOfDelay: ldInfo.daysOfDelay,
      actualCompletionAt: contract.actualCompletionAt ?? null,
    },
    liquidatedDamages: {
      estimatedAmount: num(ldInfo.amount),
      daysOfDelay: ldInfo.daysOfDelay,
      ldPctOfContract,
      rescissionThresholdPct: 10,
      rescindable: Boolean(ldInfo.rescindable),
      note: ldInfo.note,
    },
    securities: {
      performanceSecurityPosted: Boolean(perfSec),
      performanceSecurityForm: perfSec?.form ?? null,
      performanceSecurityAmount: perfSec ? num(perfSec.amount) : 0,
      performanceSecurityValidUntil: perfSec?.validUntil ?? null,
      warrantySecurityPosted: Boolean(warrantySec),
      warrantySecurityForm: warrantySec?.form ?? null,
      warrantySecurityAmount: warrantySec ? num(warrantySec.amount) : 0,
      missingPerformanceSecurity,
    },
    deliveries: deliveryCounts,
    invoices: {
      totalCount: invoices.length,
      submittedPendingCertificationCount: pendingCertInvoices.length,
      certifiedUnpaidCount: certifiedUnpaidInvoices.length,
      paidCount: paidInvoices.length,
      totalUnpaidInvoicesAmount: pesosFromCents(totalUnpaidInvoicesCents),
      totalLiquidatedDamagesDeducted: pesosFromCents(totalLdDeductedCents),
      totalRetentionDeducted: pesosFromCents(totalRetentionDeductedCents),
    },
    healthIssues,
  };
}

// ── 3. Dispatcher ────────────────────────────────────────────────────────────

const TOOL_HANDLERS = Object.freeze({
  get_department_and_division_pools: handleGetDepartmentAndDivisionPools,
  get_market_scoping_diagnostics: handleGetMarketScopingDiagnostics,
  check_app_entry_compliance: handleCheckAppEntryCompliance,
  get_pr_bottlenecks_and_splitting: handleGetPrBottlenecksAndSplitting,
  simulate_budget_shift: handleSimulateBudgetShift,
  search_statutory_policy: handleSearchStatutoryPolicy,
  get_rfq_compliance_status: handleGetRfqComplianceStatus,
  get_contract_delivery_health: handleGetContractDeliveryHealth,
});

export async function executeAiTool(name, args = {}, ctx = {}, deps = {}) {
  const handler = TOOL_HANDLERS[name];
  if (!handler) {
    return {
      ok: false,
      tool: name,
      error: `Unknown or unauthorized AI tool "${name}". Only read-only advisory tools are permitted.`,
    };
  }
  const startedAt = Date.now();
  try {
    const result = await handler(args ?? {}, ctx, deps);
    const durationMs = Date.now() - startedAt;
    if (result && result.error) {
      return {
        ok: false,
        tool: name,
        label: TOOL_LABEL_MAP[name] ?? name,
        durationMs,
        statusCode: result.statusCode ?? 400,
        error: result.error,
      };
    }
    return {
      ok: true,
      tool: name,
      label: TOOL_LABEL_MAP[name] ?? name,
      durationMs,
      result,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    return {
      ok: false,
      tool: name,
      label: TOOL_LABEL_MAP[name] ?? name,
      durationMs,
      statusCode: err?.statusCode ?? 500,
      error: err?.statusCode ? err.message : "Tool execution failed while reading municipal records.",
    };
  }
}
