import { indexedObservation } from "./priceIndexController.js";
import { Op } from "sequelize";
import {
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingReview,
  MarketScopingEvidence,
  MARKET_SCOPING_CATEGORIES,
  MARKET_SCOPING_STATUSES,
  assertCanVerifyMarketScoping,
} from "../models/marketScopingModel.js";
import { Department } from "../models/departmentModel.js";
import { User } from "../models/userModel.js";
import { Vendor } from "../models/vendorModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { AipEntry } from "../models/investmentProgramModel.js";
import { BudgetProposalLine, BudgetProposal } from "../models/budgetPreparationModel.js";
import { Document, DOCUMENT_METADATA_ATTRIBUTES } from "../models/documentModel.js";
import { DocumentTemplate, DocumentTemplateVersion } from "../models/documentTemplateModel.js";
import { AuditLog } from "../models/auditLogModel.js";
import { getLguProfile } from "../models/systemSettingModel.js";
import { DEFAULT_TEMPLATES } from "../config/defaultTemplates.js";
import { AUDIT_ACTIONS, withAuditTransaction } from "../services/auditLog.js";
import { cents, fiscalYearFilter } from "../services/financialCalculations.js";
import { parseListParams, pageEnvelope, searchCondition } from "../services/listQuery.js";
import { nextSequenceNo, withSequenceRetry } from "../services/sequenceNo.js";
import {
  activeDepartment,
  assertDepartmentScope,
  getAccessibleDepartmentIds,
  intersectDepartmentFilter,
  resolveDepartmentAndParent,
} from "../services/requisitionRecords.js";
import { actorAudit, workflowError } from "../services/workflowSupport.js";
import { notifyByPermission, notifyUsers, NOTIFICATION_EVENTS } from "../services/notifier.js";
import {
  normalizeObservationPrice,
  summarizeMarketScopingPrices,
  computeStudyPriceAnalysis,
} from "../services/marketScopingCalculator.js";
import { cloneMarketScopingRevision } from "../services/marketScopingRevision.js";
import { loadMarketScopingPolicy } from "../services/marketScopingPolicy.js";
import { buildMarketScopingContext } from "../services/marketScopingFormBuilder.js";
import { renderTemplate } from "../services/templateRenderer.js";
import { renderPdf, BrowserUnavailableError } from "../services/pdfRenderer.js";
import { evaluateStudyRiskIndicators } from "../services/dssRiskEngine.js";
import {
  EDITABLE_STATUSES,
  DRAFT_ENTRY_STATUSES,
  CENTRAL_VIEW_PERMISSIONS,
  CENTRAL_EDIT_PERMISSIONS,
  CENTRAL_COMPLETE_PERMISSIONS,
  EVIDENCE_PRESERVATION_MESSAGE,
  NON_ELIGIBILITY_DISCLAIMER,
  MARKET_SCOPING_METHOD_CATALOG,
  GPPB_MATRIX_PARAMETERS,
  safeRecordState,
  assertStudyEditable,
  nullablePositiveInt,
  nullableNonNegativeInt,
  optionalPositiveDecimal,
  optionalPositiveMoney,
  validateDateOnly,
  cleanOptionalText,
  cleanBoundedText,
  clampAuditSummary,
  parseOptionalBoolean,
  normalizeMethodPayload,
  normalizeSupplierPayload,
  computeSupplierFunnel,
  normalizeMarketAvailabilityPayload,
  normalizeObservationPayload,
  isEvidenceImmutableForStudy,
  normalizeEvidenceMetadata,
  normalizeAssessmentPayload,
  structureAssessment,
  normalizeManualRiskPayload,
  validateStudyForSubmission,
} from "../services/marketScopingService.js";

const EDITABLE_STUDY_FIELDS = [
  "title",
  "projectName",
  "description",
  "category",
  "fiscalYear",
  "departmentId",
  "appEntryId",
  "aipEntryId",
  "budgetProposalLineId",
  "intendedQuantity",
  "unitOfMeasurement",
  "proposedAbc",
  "targetProcurementPeriod",
  "deliveryLocation",
  "expectedDeliveryTimeframe",
  "initialSpecifications",
  "notes",
  "conductedById",
  "status",
  "localAvailability",
  "regionalAvailability",
  "nationalAvailability",
  "alternativeProductsAvailable",
  "supplyLimitations",
  "marketObservations",
];

const USER_SUMMARY_ATTRS = ["id", "name"];

const listIncludes = [
  {
    model: Department,
    as: "department",
    attributes: ["id", "code", "name", "unitType", "parentDepartmentId", "headUserId"],
    include: [{ model: Department, as: "parentDepartment", attributes: ["id", "code", "name", "headUserId"] }],
  },
  { model: User, as: "createdBy", attributes: USER_SUMMARY_ATTRS },
  { model: User, as: "conductedBy", attributes: USER_SUMMARY_ATTRS },
  { model: User, as: "verifiedBy", attributes: USER_SUMMARY_ATTRS },
  { model: AppEntry, as: "appEntry", attributes: ["id", "projectTitle", "planStage", "planCycle", "status"] },
];

const detailIncludes = [
  ...listIncludes,
  { model: User, as: "updatedBy", attributes: USER_SUMMARY_ATTRS },
  { model: User, as: "submittedBy", attributes: USER_SUMMARY_ATTRS },
  { model: User, as: "completedBy", attributes: USER_SUMMARY_ATTRS },
  { model: User, as: "archivedBy", attributes: USER_SUMMARY_ATTRS },
  { model: AipEntry, as: "aipEntry", attributes: ["id", "title", "reference"] },
  { model: BudgetProposalLine, as: "budgetProposalLine", attributes: ["id", "title", "proposedAmount", "finalAmount"] },
  { model: MarketScopingItem, as: "items" },
  { model: MarketScopingMethod, as: "methods" },
  {
    model: MarketScopingSupplier,
    as: "suppliers",
    include: [{ model: Vendor, as: "linkedVendor", attributes: ["id", "businessName", "registrationStatus"] }],
  },
  {
    model: MarketScopingObservation,
    as: "observations",
    include: [{ model: User, as: "excludedBy", attributes: USER_SUMMARY_ATTRS }],
  },
  { model: MarketScopingAssessment, as: "assessment" },
  { model: MarketScopingRisk, as: "risks" },
  {
    model: MarketScopingReview,
    as: "reviews",
    include: [{ model: User, as: "reviewer", attributes: USER_SUMMARY_ATTRS }],
  },
  {
    model: MarketScopingEvidence,
    as: "evidenceLinks",
    include: [
      { model: Document, as: "document", attributes: DOCUMENT_METADATA_ATTRIBUTES },
      { model: MarketScopingSupplier, as: "relatedSupplier", attributes: ["id", "supplierName"] },
      { model: MarketScopingMethod, as: "relatedMethod", attributes: ["id", "methodType"] },
    ],
  },
];

const pickEditable = (body) =>
  Object.fromEntries(
    Object.entries(body ?? {}).filter(([key]) => EDITABLE_STUDY_FIELDS.includes(key))
  );

const toNullableNumber = (v) => (v == null ? null : Number(v));

const serializeItem = (item) => {
  const plain = typeof item?.toJSON === "function" ? item.toJSON() : { ...item };
  return {
    ...plain,
    quantity: toNullableNumber(plain.quantity),
    estimatedUnitCost: toNullableNumber(plain.estimatedUnitCost),
    estimatedTotalCost: toNullableNumber(plain.estimatedTotalCost),
  };
};

const serializeMethod = (method) => {
  const plain = typeof method?.toJSON === "function" ? method.toJSON() : { ...method };
  const def = MARKET_SCOPING_METHOD_CATALOG[plain.methodType] ?? {};
  return {
    ...plain,
    label: def.label ?? plain.methodType,
    gppbActivity: def.gppbActivity ?? null,
  };
};

const serializeSupplier = (supplier) => {
  const plain = typeof supplier?.toJSON === "function" ? supplier.toJSON() : { ...supplier };
  const linkedVendor = plain.linkedVendor ?? null;
  return {
    ...plain,
    procurementEligibilityGranted: false,
    disclaimer: NON_ELIGIBILITY_DISCLAIMER,
    linkedVendor: linkedVendor
      ? {
          id: linkedVendor.id,
          businessName: linkedVendor.businessName,
          registrationStatus: linkedVendor.registrationStatus,
          isBlacklisted: linkedVendor.registrationStatus === "blacklisted",
        }
      : null,
  };
};

const serializeObservation = (obs) => {
  const plain = typeof obs?.toJSON === "function" ? obs.toJSON() : { ...obs };
  return {
    ...plain,
    quantity: toNullableNumber(plain.quantity),
    unitPrice: toNullableNumber(plain.unitPrice),
    vatAmount: toNullableNumber(plain.vatAmount),
    shippingCost: toNullableNumber(plain.shippingCost),
    installationCost: toNullableNumber(plain.installationCost),
    otherCosts: toNullableNumber(plain.otherCosts),
    totalNormalizedPrice: toNullableNumber(plain.totalNormalizedPrice),
    normalizedUnitPrice: toNullableNumber(plain.normalizedUnitPrice),
  };
};

const normalizeItems = (items) => {
  if (items === undefined) return undefined;
  if (!Array.isArray(items)) {
    throw workflowError("items must be an array.", 400);
  }

  return items.map((item, idx) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw workflowError(`Item #${idx + 1} must be an object.`, 400);
    }
    const itemName = cleanBoundedText(item.itemName, `Item #${idx + 1} itemName`, 255) ?? "";
    if (!itemName) {
      throw workflowError(`Item #${idx + 1}: itemName is required.`, 400);
    }

    const id =
      Object.hasOwn(item, "id") && item.id !== null && item.id !== ""
        ? nullablePositiveInt(item.id, `Item #${idx + 1} id`)
        : null;

    const quantity = optionalPositiveDecimal(item.quantity, `Item #${idx + 1} quantity`);
    const estimatedUnitCost = optionalPositiveMoney(
      item.estimatedUnitCost,
      `Item #${idx + 1} estimatedUnitCost`
    );

    let estimatedTotalCost = optionalPositiveMoney(
      item.estimatedTotalCost,
      `Item #${idx + 1} estimatedTotalCost`
    );
    if (estimatedTotalCost == null && quantity != null && estimatedUnitCost != null) {
      estimatedTotalCost = normalizeObservationPrice({
        unitPrice: estimatedUnitCost,
        quantity,
        vatIncluded: true,
      }).totalNormalizedPrice;
    }

    const leadDays = nullableNonNegativeInt(
      item.expectedLeadTimeDays,
      `Item #${idx + 1} expectedLeadTimeDays`
    );

    return {
      ...(id != null ? { id } : {}),
      itemNo: idx + 1,
      itemName,
      description: cleanOptionalText(item.description, `Item #${idx + 1} description`),
      technicalSpecifications: cleanOptionalText(
        item.technicalSpecifications,
        `Item #${idx + 1} technicalSpecifications`
      ),
      unit: cleanBoundedText(item.unit, `Item #${idx + 1} unit`, 64),
      quantity,
      estimatedUnitCost,
      estimatedTotalCost,
      deliveryLocation: cleanBoundedText(
        item.deliveryLocation,
        `Item #${idx + 1} deliveryLocation`,
        255
      ),
      expectedLeadTimeDays: leadDays,
    };
  });
};

const validateConductedByUser = async (conductedById, currentUser, { transaction } = {}) => {
  if (!conductedById) return;
  if (currentUser && Number(conductedById) === Number(currentUser.id)) return;
  const conductor = await User.findByPk(conductedById, {
    attributes: ["id", "status"],
    transaction,
  });
  if (!conductor || conductor.status !== "active") {
    throw workflowError("Selected conductedById user is not an active user.", 400);
  }
};

const clearRemovedItemLinks = async (studyId, removedIds, transaction) => {
  if (!removedIds.length) return;
  const linkedObservations = await MarketScopingObservation.findAll({
    where: { marketScopingId: studyId, marketScopingItemId: { [Op.in]: removedIds } },
    transaction,
  });
  for (const obs of linkedObservations) {
    await obs.update({ marketScopingItemId: null }, { transaction });
  }
};

const clearRemovedMethodLinks = async (studyId, removedIds, transaction) => {
  if (!removedIds.length) return;
  const [linkedObs, linkedEv] = await Promise.all([
    MarketScopingObservation.findAll({
      where: { marketScopingId: studyId, marketScopingMethodId: { [Op.in]: removedIds } },
      transaction,
    }),
    MarketScopingEvidence.findAll({
      where: { marketScopingId: studyId, relatedMethodId: { [Op.in]: removedIds } },
      transaction,
    }),
  ]);
  for (const obs of linkedObs) {
    await obs.update({ marketScopingMethodId: null }, { transaction });
  }
  for (const ev of linkedEv) {
    await ev.update({ relatedMethodId: null }, { transaction });
  }
};

const clearRemovedSupplierLinks = async (studyId, removedIds, transaction) => {
  if (!removedIds.length) return;
  const [linkedObs, linkedEv] = await Promise.all([
    MarketScopingObservation.findAll({
      where: { marketScopingId: studyId, marketScopingSupplierId: { [Op.in]: removedIds } },
      transaction,
    }),
    MarketScopingEvidence.findAll({
      where: { marketScopingId: studyId, relatedSupplierId: { [Op.in]: removedIds } },
      transaction,
    }),
  ]);
  for (const obs of linkedObs) {
    await obs.update({ marketScopingSupplierId: null }, { transaction });
  }
  for (const ev of linkedEv) {
    await ev.update({ relatedSupplierId: null }, { transaction });
  }
};

const validateLinkedRecords = async (payload, departmentId, { transaction } = {}) => {
  const { parentId, isDivision } = await resolveDepartmentAndParent(departmentId, { transaction });

  if (payload.appEntryId) {
    const appEntry = await AppEntry.findByPk(payload.appEntryId, { transaction });
    if (!appEntry) throw workflowError("Linked PPMP/APP entry does not exist.", 400);
    if (
      appEntry.implementingUnitId &&
      Number(appEntry.implementingUnitId) !== Number(departmentId)
    ) {
      throw workflowError("Linked PPMP/APP entry belongs to another department.", 400);
    }
  }

  if (payload.aipEntryId) {
    const aipEntry = await AipEntry.findByPk(payload.aipEntryId, { transaction });
    if (!aipEntry) throw workflowError("Linked AIP entry does not exist.", 400);
    if (
      aipEntry.implementingUnitId &&
      Number(aipEntry.implementingUnitId) !== Number(departmentId) &&
      Number(aipEntry.implementingUnitId) !== Number(parentId)
    ) {
      throw workflowError("Linked AIP entry belongs to another department.", 400);
    }
  }

  if (payload.budgetProposalLineId) {
    const line = await BudgetProposalLine.findByPk(payload.budgetProposalLineId, {
      include: [{ model: BudgetProposal, as: "proposal", attributes: ["departmentId"] }],
      transaction,
    });
    if (!line) throw workflowError("Linked budget proposal line does not exist.", 400);
    if (
      line.proposal?.departmentId &&
      Number(line.proposal.departmentId) !== Number(parentId)
    ) {
      throw workflowError("Linked budget proposal line belongs to another department.", 400);
    }
    if (
      isDivision &&
      line.divisionId != null &&
      Number(line.divisionId) !== Number(departmentId)
    ) {
      throw workflowError("Linked budget proposal line is assigned to another division.", 400);
    }
  }
};

const verifyChildLinks = async (
  studyId,
  { marketScopingItemId, marketScopingMethodId, marketScopingSupplierId, relatedSupplierId, relatedMethodId },
  transaction
) => {
  if (marketScopingItemId) {
    const item = await MarketScopingItem.findOne({
      where: { id: marketScopingItemId, marketScopingId: studyId },
      transaction,
    });
    if (!item) throw workflowError("marketScopingItemId does not belong to this study.", 400);
  }

  const methodId = marketScopingMethodId ?? relatedMethodId;
  if (methodId) {
    const method = await MarketScopingMethod.findOne({
      where: { id: methodId, marketScopingId: studyId },
      transaction,
    });
    if (!method) throw workflowError("Referenced research method does not belong to this study.", 400);
  }

  const supplierId = marketScopingSupplierId ?? relatedSupplierId;
  if (supplierId) {
    const supplier = await MarketScopingSupplier.findOne({
      where: { id: supplierId, marketScopingId: studyId },
      transaction,
    });
    if (!supplier) throw workflowError("Referenced market scoping supplier does not belong to this study.", 400);
  }
};

const recomputeStudyPriceCache = async (study, transaction) => {
  const [observations, items] = await Promise.all([
    MarketScopingObservation.findAll({ where: { marketScopingId: study.id }, transaction }),
    MarketScopingItem.findAll({ where: { marketScopingId: study.id }, transaction }),
  ]);
  const analysis = computeStudyPriceAnalysis(study, observations, items);
  await study.update(analysis.studySummaryFields, { transaction });
  return analysis;
};

const recomputeStudySupplierFunnel = async (study, transaction) => {
  const suppliers = await MarketScopingSupplier.findAll({
    where: { marketScopingId: study.id },
    transaction,
  });
  const funnel = computeSupplierFunnel(suppliers);
  await study.update(
    {
      suppliersIdentifiedCount: funnel.suppliersIdentifiedCount,
      suppliersContactedCount: funnel.suppliersContactedCount,
      suppliersRespondedCount: funnel.suppliersRespondedCount,
      suppliersCapableCount: funnel.suppliersCapableCount,
    },
    { transaction }
  );
  return funnel;
};

const loadAndVerifyStudyForView = async (req, rawId) => {
  const id = nullablePositiveInt(rawId, "Market scoping study ID");
  const study = await MarketScoping.findByPk(id);
  if (!study) throw workflowError("Market scoping study not found.", 404);
  await assertDepartmentScope(req, study.departmentId, CENTRAL_VIEW_PERMISSIONS, "market scoping studies");
  return study;
};

const loadAndLockEditableStudy = async (req, rawId, transaction) => {
  const id = nullablePositiveInt(rawId, "Market scoping study ID");
  const study = await MarketScoping.findByPk(id, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!study) throw workflowError("Market scoping study not found.", 404);
  await assertDepartmentScope(req, study.departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });
  assertStudyEditable(study);
  return study;
};

export const serializeMarketScoping = (study, { includeDetails = false } = {}) => {
  const base = {
    id: study.id,
    referenceNo: study.referenceNo,
    version: study.version,
    originStudyId: study.originStudyId ?? null,
    previousRevisionId: study.previousRevisionId ?? null,
    isLatestRevision: Boolean(study.isLatestRevision),

    fiscalYear: study.fiscalYear,
    title: study.title,
    projectName: study.projectName,
    description: study.description,
    category: study.category,
    intendedQuantity: study.intendedQuantity == null ? null : Number(study.intendedQuantity),
    unitOfMeasurement: study.unitOfMeasurement,
    proposedAbc: study.proposedAbc == null ? null : Number(study.proposedAbc),
    targetProcurementPeriod: study.targetProcurementPeriod,
    deliveryLocation: study.deliveryLocation,
    expectedDeliveryTimeframe: study.expectedDeliveryTimeframe,
    initialSpecifications: study.initialSpecifications,
    notes: study.notes,

    comparableObservationCount: Number(study.comparableObservationCount ?? 0),
    minTotalPrice: study.minTotalPrice == null ? null : Number(study.minTotalPrice),
    medianTotalPrice: study.medianTotalPrice == null ? null : Number(study.medianTotalPrice),
    maxTotalPrice: study.maxTotalPrice == null ? null : Number(study.maxTotalPrice),
    averageTotalPrice: study.averageTotalPrice == null ? null : Number(study.averageTotalPrice),
    minUnitPrice: study.minUnitPrice == null ? null : Number(study.minUnitPrice),
    medianUnitPrice: study.medianUnitPrice == null ? null : Number(study.medianUnitPrice),
    maxUnitPrice: study.maxUnitPrice == null ? null : Number(study.maxUnitPrice),
    averageUnitPrice: study.averageUnitPrice == null ? null : Number(study.averageUnitPrice),
    abcMedianDiff: study.abcMedianDiff == null ? null : Number(study.abcMedianDiff),
    abcMedianDiffPct: study.abcMedianDiffPct == null ? null : Number(study.abcMedianDiffPct),
    priceVariationPct: study.priceVariationPct == null ? null : Number(study.priceVariationPct),

    suppliersIdentifiedCount: Number(study.suppliersIdentifiedCount ?? 0),
    suppliersContactedCount: Number(study.suppliersContactedCount ?? 0),
    suppliersRespondedCount: Number(study.suppliersRespondedCount ?? 0),
    suppliersCapableCount: Number(study.suppliersCapableCount ?? 0),
    localAvailability: study.localAvailability,
    regionalAvailability: study.regionalAvailability,
    nationalAvailability: study.nationalAvailability,
    alternativeProductsAvailable: study.alternativeProductsAvailable,
    supplyLimitations: study.supplyLimitations,
    marketObservations: study.marketObservations,

    status: study.status,
    editable: EDITABLE_STATUSES.has(study.status) && Boolean(study.isLatestRevision),
    submittedAt: study.submittedAt,
    verifiedAt: study.verifiedAt,
    completedAt: study.completedAt,
    archivedAt: study.archivedAt,
    validUntil: study.validUntil,
    returnRemarks: study.returnRemarks,
    verificationRemarks: study.verificationRemarks,

    departmentId: study.departmentId,
    departmentCode: study.department?.code ?? null,
    departmentName: study.department?.name ?? null,
    appEntryId: study.appEntryId ?? null,
    appEntryTitle: study.appEntry?.projectTitle ?? null,
    aipEntryId: study.aipEntryId ?? null,
    budgetProposalLineId: study.budgetProposalLineId ?? null,

    createdById: study.createdById ?? null,
    createdByName: study.createdBy?.name ?? null,
    conductedById: study.conductedById ?? null,
    conductedByName: study.conductedBy?.name ?? null,
    verifiedById: study.verifiedById ?? null,
    verifiedByName: study.verifiedBy?.name ?? null,
    createdAt: study.createdAt,
    updatedAt: study.updatedAt,
  };

  if (!includeDetails) return base;

  return {
    ...base,
    updatedById: study.updatedById ?? null,
    updatedByName: study.updatedBy?.name ?? null,
    submittedById: study.submittedById ?? null,
    submittedByName: study.submittedBy?.name ?? null,
    completedById: study.completedById ?? null,
    completedByName: study.completedBy?.name ?? null,
    archivedById: study.archivedById ?? null,
    archivedByName: study.archivedBy?.name ?? null,
    aipEntry: study.aipEntry ?? null,
    budgetProposalLine: study.budgetProposalLine ?? null,
    items: (study.items ?? []).map(serializeItem).sort((a, b) => a.itemNo - b.itemNo),
    methods: (study.methods ?? []).map(serializeMethod),
    suppliers: (study.suppliers ?? []).map(serializeSupplier),
    observations: (study.observations ?? []).map(serializeObservation),
    assessment: study.assessment ?? null,
    structuredAssessment: study.assessment ? structureAssessment(study.assessment) : null,
    risks: study.risks ?? [],
    reviews: [...(study.reviews ?? [])].sort(
      (a, b) => new Date(b.reviewedAt) - new Date(a.reviewedAt) || (b.id ?? 0) - (a.id ?? 0)
    ),
    evidenceLinks: study.evidenceLinks ?? [],
  };
};

const buildListWhere = async (req) => {
  const { fiscalYear, status, departmentId, category, appEntryId, isLatestRevision, search } = req.query;
  const where = {};

  if (fiscalYear !== undefined && fiscalYear !== "") {
    const fy = fiscalYearFilter(fiscalYear);
    if (fy !== null) where.fiscalYear = fy;
  }

  if (status) {
    if (!MARKET_SCOPING_STATUSES.includes(status)) {
      throw workflowError(`Invalid status filter "${status}".`, 400);
    }
    where.status = status;
  }

  if (category) {
    if (!MARKET_SCOPING_CATEGORIES.includes(category)) {
      throw workflowError(`Invalid category filter "${category}".`, 400);
    }
    where.category = category;
  }

  if (appEntryId) {
    where.appEntryId = nullablePositiveInt(appEntryId, "appEntryId");
  }

  if (isLatestRevision === "false") {
    where.isLatestRevision = false;
  } else if (isLatestRevision !== "all") {
    where.isLatestRevision = true;
  }

  const hasCentralView = CENTRAL_VIEW_PERMISSIONS.some((perm) => req.permissions?.has(perm));
  if (!hasCentralView) {
    const accessibleIds = await getAccessibleDepartmentIds(req);
    where.departmentId = intersectDepartmentFilter(departmentId, accessibleIds);
  } else if (departmentId) {
    where.departmentId = nullablePositiveInt(departmentId, "departmentId");
  }

  const searched = searchCondition(search, ["referenceNo", "title", "projectName", "description"]);
  if (searched) Object.assign(where, searched);

  return where;
};

// ── MS-03: Core Study Endpoints ──────────────────────────────────────────────

export const getMarketScopingSummary = async (req, res) => {
  const where = await buildListWhere(req);
  delete where.status;

  const rows = await MarketScoping.findAll({
    where,
    attributes: ["status"],
    raw: true,
  });

  const counts = {
    total: rows.length,
    draft: 0,
    inProgress: 0,
    submittedForVerification: 0,
    returnedForRevision: 0,
    verified: 0,
    completed: 0,
    archived: 0,
  };
  for (const row of rows) {
    if (Object.hasOwn(counts, row.status)) counts[row.status] += 1;
  }

  res.json(counts);
};

export const listMarketScopings = async (req, res) => {
  const where = await buildListWhere(req);
  const paged = ["page", "pageSize", "sort"].some((k) => req.query[k] !== undefined);

  if (!paged) {
    const studies = await MarketScoping.findAll({
      where,
      include: listIncludes,
      order: [["updatedAt", "DESC"], ["id", "DESC"]],
    });
    return res.json(studies.map((s) => serializeMarketScoping(s)));
  }

  const page = parseListParams(req.query, {
    sorts: {
      referenceNo: "referenceNo",
      title: "title",
      proposedAbc: "proposedAbc",
      status: "status",
      createdAt: "createdAt",
      updatedAt: "updatedAt",
    },
    defaultSort: { field: "updatedAt", direction: "desc" },
  });

  const { count, rows } = await MarketScoping.findAndCountAll({
    where,
    include: listIncludes,
    ...page,
    distinct: true,
  });

  res.json(
    pageEnvelope({
      rows: rows.map((s) => serializeMarketScoping(s)),
      total: count,
      page: page.page,
      pageSize: page.pageSize,
    })
  );
};

export const getMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const study = await MarketScoping.findByPk(id, { include: detailIncludes });
  if (!study) throw workflowError("Market scoping study not found.", 404);

  await assertDepartmentScope(req, study.departmentId, CENTRAL_VIEW_PERMISSIONS, "market scoping studies");
  res.json(serializeMarketScoping(study, { includeDetails: true }));
};

const parseStudyFiscalYear = (value) => {
  if (typeof value !== "number" && typeof value !== "string") {
    throw workflowError("A valid fiscal year is required.", 400);
  }
  const text = typeof value === "string" ? value.trim() : String(value);
  if (!text || /^0[xbo]/i.test(text)) {
    throw workflowError("A valid fiscal year is required.", 400);
  }
  const fy = Number(text);
  if (!Number.isInteger(fy) || fy < 2000 || fy > 2100) {
    throw workflowError("A valid fiscal year is required.", 400);
  }
  return fy;
};

export const createMarketScoping = async (req, res) => {
  const body = pickEditable(req.body);
  const title = cleanBoundedText(body.title, "Study title", 255) ?? "";
  if (!title) throw workflowError("Study title is required.", 400);

  const fiscalYear = Object.hasOwn(body, "fiscalYear")
    ? parseStudyFiscalYear(body.fiscalYear)
    : new Date().getFullYear();

  const category = body.category ?? "goods";
  if (!MARKET_SCOPING_CATEGORIES.includes(category)) {
    throw workflowError("Select a valid procurement category.", 400);
  }

  const status = body.status ?? "draft";
  if (!DRAFT_ENTRY_STATUSES.has(status)) {
    throw workflowError('New studies may only start in "draft" or "inProgress".', 400);
  }

  const departmentId =
    nullablePositiveInt(body.departmentId, "departmentId") ?? req.currentUser?.departmentId;
  await assertDepartmentScope(req, departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies");

  const normalizedItems = normalizeItems(req.body?.items);
  const intendedQuantity = optionalPositiveDecimal(body.intendedQuantity, "intendedQuantity");
  const proposedAbc = optionalPositiveMoney(body.proposedAbc, "proposedAbc");
  const conductedById =
    nullablePositiveInt(body.conductedById, "conductedById") ?? req.currentUser.id;
  const appEntryId = nullablePositiveInt(body.appEntryId, "appEntryId");
  const aipEntryId = nullablePositiveInt(body.aipEntryId, "aipEntryId");
  const budgetProposalLineId = nullablePositiveInt(
    body.budgetProposalLineId,
    "budgetProposalLineId"
  );
  const availability = normalizeMarketAvailabilityPayload(body);

  const studyFields = {
    projectName: cleanBoundedText(body.projectName, "projectName", 255),
    description: cleanOptionalText(body.description, "description"),
    unitOfMeasurement: cleanBoundedText(body.unitOfMeasurement, "unitOfMeasurement", 64),
    targetProcurementPeriod: cleanBoundedText(
      body.targetProcurementPeriod,
      "targetProcurementPeriod",
      100
    ),
    deliveryLocation: cleanBoundedText(body.deliveryLocation, "deliveryLocation", 255),
    expectedDeliveryTimeframe: cleanBoundedText(
      body.expectedDeliveryTimeframe,
      "expectedDeliveryTimeframe",
      100
    ),
    initialSpecifications: cleanOptionalText(body.initialSpecifications, "initialSpecifications"),
    notes: cleanOptionalText(body.notes, "notes"),
  };

  const created = await withSequenceRetry(() =>
    withAuditTransaction(async (transaction, audit) => {
      await activeDepartment(departmentId, { transaction });
      await validateConductedByUser(conductedById, req.currentUser, { transaction });
      await validateLinkedRecords(
        { appEntryId, aipEntryId, budgetProposalLineId },
        departmentId,
        { transaction }
      );

      const referenceNo = await nextSequenceNo(
        MarketScoping,
        "referenceNo",
        "MS",
        fiscalYear,
        { transaction }
      );

      const study = await MarketScoping.create(
        {
          referenceNo,
          version: 1,
          isLatestRevision: true,
          fiscalYear,
          title,
          ...studyFields,
          category,
          departmentId,
          appEntryId,
          aipEntryId,
          budgetProposalLineId,
          intendedQuantity,
          proposedAbc,
          ...availability,
          status,
          createdById: req.currentUser.id,
          conductedById,
          updatedById: req.currentUser.id,
        },
        { transaction }
      );

      if (normalizedItems?.length) {
        await MarketScopingItem.bulkCreate(
          normalizedItems.map(({ id: _ignored, ...item }) => ({
            ...item,
            marketScopingId: study.id,
          })),
          { transaction }
        );
      }

      await audit(
        actorAudit(req, {
          actionType: AUDIT_ACTIONS.MARKET_SCOPING_CREATED,
          entityRef: "marketScoping",
          entityId: study.id,
          summary: clampAuditSummary(`${study.referenceNo} (${study.title}) created in ${study.status}.`),
          beforeState: null,
          afterState: safeRecordState(study),
        })
      );

      return study;
    })
  );

  const full = await MarketScoping.findByPk(created.id, { include: detailIncludes });
  res.status(201).json(serializeMarketScoping(full, { includeDetails: true }));
};

export const updateMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const body = pickEditable(req.body);
  const normalizedItems = normalizeItems(req.body?.items);
  const availabilityUpdates = normalizeMarketAvailabilityPayload(body);

  await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, id, transaction);

    const beforeState = safeRecordState(study);
    const updates = { updatedById: req.currentUser.id, ...availabilityUpdates };

    if (Object.hasOwn(body, "title")) {
      const title = cleanBoundedText(body.title, "Study title", 255) ?? "";
      if (!title) throw workflowError("Study title is required.", 400);
      updates.title = title;
    }

    if (Object.hasOwn(body, "category")) {
      if (!MARKET_SCOPING_CATEGORIES.includes(body.category)) {
        throw workflowError("Select a valid procurement category.", 400);
      }
      updates.category = body.category;
    }

    if (Object.hasOwn(body, "fiscalYear")) {
      updates.fiscalYear = parseStudyFiscalYear(body.fiscalYear);
    }

    if (Object.hasOwn(body, "status")) {
      if (study.status === "returnedForRevision") {
        if (body.status !== "returnedForRevision") {
          throw workflowError(
            "A returned study stays in returnedForRevision until resubmitted via POST /submit.",
            409
          );
        }
      } else if (!DRAFT_ENTRY_STATUSES.has(body.status)) {
        throw workflowError(
          'Use dedicated workflow endpoints to submit, verify, complete, or archive a study.',
          409
        );
      } else {
        updates.status = body.status;
      }
    }

    const boundedFields = {
      projectName: 255,
      unitOfMeasurement: 64,
      targetProcurementPeriod: 100,
      deliveryLocation: 255,
      expectedDeliveryTimeframe: 100,
    };
    for (const [textField, maxLen] of Object.entries(boundedFields)) {
      if (Object.hasOwn(body, textField)) {
        updates[textField] = cleanBoundedText(body[textField], textField, maxLen);
      }
    }
    for (const textField of ["description", "initialSpecifications", "notes"]) {
      if (Object.hasOwn(body, textField)) {
        updates[textField] = cleanOptionalText(body[textField], textField);
      }
    }

    if (Object.hasOwn(body, "intendedQuantity")) {
      updates.intendedQuantity = optionalPositiveDecimal(body.intendedQuantity, "intendedQuantity");
    }
    if (Object.hasOwn(body, "proposedAbc")) {
      updates.proposedAbc = optionalPositiveMoney(body.proposedAbc, "proposedAbc");
    }
    if (Object.hasOwn(body, "conductedById")) {
      const nextConductor = nullablePositiveInt(body.conductedById, "conductedById");
      await validateConductedByUser(nextConductor, req.currentUser, { transaction });
      updates.conductedById = nextConductor;
    }

    const targetDepartmentId = Object.hasOwn(body, "departmentId")
      ? nullablePositiveInt(body.departmentId, "departmentId")
      : study.departmentId;
    if (Object.hasOwn(body, "departmentId")) {
      await assertDepartmentScope(req, targetDepartmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });
      await activeDepartment(targetDepartmentId, { transaction });
      updates.departmentId = targetDepartmentId;
    }

    for (const fkField of ["appEntryId", "aipEntryId", "budgetProposalLineId"]) {
      if (Object.hasOwn(body, fkField)) {
        updates[fkField] = nullablePositiveInt(body[fkField], fkField);
      }
    }

    await validateLinkedRecords(
      {
        appEntryId: Object.hasOwn(updates, "appEntryId") ? updates.appEntryId : study.appEntryId,
        aipEntryId: Object.hasOwn(updates, "aipEntryId") ? updates.aipEntryId : study.aipEntryId,
        budgetProposalLineId: Object.hasOwn(updates, "budgetProposalLineId")
          ? updates.budgetProposalLineId
          : study.budgetProposalLineId,
      },
      targetDepartmentId,
      { transaction }
    );

    await study.update(updates, { transaction });

    if (normalizedItems !== undefined) {
      if (normalizedItems.some((item) => item.id != null)) {
        const existingItems = await MarketScopingItem.findAll({
          where: { marketScopingId: study.id },
          transaction,
        });
        const existingById = new Map(existingItems.map((row) => [Number(row.id), row]));
        const unclaimedIds = new Set(existingItems.map((row) => Number(row.id)));
        const seenPayloadIds = new Set();
        const toCreate = [];

        for (const item of normalizedItems) {
          const { id: itemId, ...itemData } = item;
          if (itemId != null) {
            if (seenPayloadIds.has(itemId)) {
              throw workflowError(`Duplicate item id #${itemId} in items payload.`, 400);
            }
            seenPayloadIds.add(itemId);
            const target = existingById.get(itemId);
            if (!target) {
              throw workflowError(`Item #${itemId} does not belong to this study.`, 400);
            }
            unclaimedIds.delete(itemId);
            await target.update(itemData, { transaction });
          } else {
            toCreate.push({ ...itemData, marketScopingId: study.id });
          }
        }

        if (unclaimedIds.size > 0) {
          const removedIds = [...unclaimedIds];
          await clearRemovedItemLinks(study.id, removedIds, transaction);
          await MarketScopingItem.destroy({
            where: { marketScopingId: study.id, id: { [Op.in]: removedIds } },
            transaction,
          });
        }
        if (toCreate.length) {
          await MarketScopingItem.bulkCreate(toCreate, { transaction });
        }
      } else {
        const priorItems = await MarketScopingItem.findAll({
          where: { marketScopingId: study.id },
          attributes: ["id"],
          transaction,
        });
        if (priorItems.length) {
          await clearRemovedItemLinks(
            study.id,
            priorItems.map((i) => i.id),
            transaction
          );
        }
        await MarketScopingItem.destroy({ where: { marketScopingId: study.id }, transaction });
        if (normalizedItems.length) {
          await MarketScopingItem.bulkCreate(
            normalizedItems.map(({ id: _ignored, ...item }) => ({
              ...item,
              marketScopingId: study.id,
            })),
            { transaction }
          );
        }
      }
    }

    if (Object.hasOwn(updates, "proposedAbc") || normalizedItems !== undefined) {
      await recomputeStudyPriceCache(study, transaction);
    }

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(`${study.referenceNo} updated.`),
        beforeState,
        afterState: safeRecordState(study),
      })
    );
  });

  const updated = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(updated, { includeDetails: true }));
};

// ── MS-04: Research Methodologies ────────────────────────────────────────────

export const listMarketScopingMethods = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const methods = await MarketScopingMethod.findAll({
    where: { marketScopingId: study.id },
    order: [["id", "ASC"]],
  });
  res.json({
    catalog: MARKET_SCOPING_METHOD_CATALOG,
    methods: methods.map(serializeMethod),
  });
};

export const syncMarketScopingMethods = async (req, res) => {
  const incoming = req.body?.methods;
  if (!Array.isArray(incoming)) {
    throw workflowError("methods must be an array.", 400);
  }

  const methods = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const existingRows = await MarketScopingMethod.findAll({
      where: { marketScopingId: study.id },
      transaction,
    });
    const beforeState = existingRows.map(safeRecordState);

    const existingById = new Map(existingRows.map((row) => [Number(row.id), row]));
    const unclaimedIds = new Set(existingRows.map((row) => Number(row.id)));
    const reservedExplicitIds = new Set();

    // Reserve explicit IDs upfront so entries without an ID never claim a row
    // that is explicitly addressed later in the same payload.
    for (const entry of incoming) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
        throw workflowError("Each research method entry must be an object.", 400);
      }
      const hasEntryId = Object.hasOwn(entry, "id") && entry.id !== null && entry.id !== "";
      const entryId = hasEntryId ? nullablePositiveInt(entry.id, "method id") : null;
      if (entryId) {
        if (!existingById.has(entryId)) {
          throw workflowError(`Research method #${entryId} does not belong to this study.`, 400);
        }
        if (reservedExplicitIds.has(entryId)) {
          throw workflowError(`Duplicate research method id #${entryId} in payload.`, 400);
        }
        reservedExplicitIds.add(entryId);
      }
    }

    const results = [];
    for (const entry of incoming) {
      const hasEntryId = Object.hasOwn(entry, "id") && entry.id !== null && entry.id !== "";
      const entryId = hasEntryId ? nullablePositiveInt(entry.id, "method id") : null;
      let target = entryId ? existingById.get(entryId) : null;
      if (!target) {
        target = existingRows.find(
          (row) =>
            unclaimedIds.has(Number(row.id)) &&
            !reservedExplicitIds.has(Number(row.id)) &&
            row.methodType === entry?.methodType
        );
      }

      const normalized = normalizeMethodPayload(entry, { existing: target ?? null });

      if (target) {
        unclaimedIds.delete(Number(target.id));
        await target.update(normalized, { transaction });
        results.push(target);
      } else {
        const created = await MarketScopingMethod.create(
          { ...normalized, marketScopingId: study.id },
          { transaction }
        );
        results.push(created);
      }
    }

    if (unclaimedIds.size > 0) {
      const removedIds = [...unclaimedIds];
      await clearRemovedMethodLinks(study.id, removedIds, transaction);
      await MarketScopingMethod.destroy({
        where: { marketScopingId: study.id, id: { [Op.in]: removedIds } },
        transaction,
      });
    }

    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(
          `${study.referenceNo} research methodologies updated (${results.length} entries).`
        ),
        beforeState: { methods: beforeState },
        afterState: { methods: results.map(safeRecordState) },
      })
    );
    return results;
  });

  res.json({ methods: methods.map(serializeMethod) });
};

export const createMarketScopingMethod = async (req, res) => {
  const normalized = normalizeMethodPayload(req.body);
  const created = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const method = await MarketScopingMethod.create(
      { ...normalized, marketScopingId: study.id },
      { transaction }
    );
    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: added ${method.methodType} research method.`,
        beforeState: null,
        afterState: safeRecordState(method),
      })
    );
    return method;
  });

  res.status(201).json(serializeMethod(created));
};

export const updateMarketScopingMethod = async (req, res) => {
  const methodId = nullablePositiveInt(req.params.methodId, "Method ID");
  const updated = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const method = await MarketScopingMethod.findOne({
      where: { id: methodId, marketScopingId: study.id },
      transaction,
    });
    if (!method) throw workflowError("Research method not found for this study.", 404);

    const beforeState = safeRecordState(method);
    const normalized = normalizeMethodPayload(req.body, { existing: method });
    await method.update(normalized, { transaction });
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: updated ${method.methodType} research method.`,
        beforeState,
        afterState: safeRecordState(method),
      })
    );
    return method;
  });

  res.json(serializeMethod(updated));
};

export const deleteMarketScopingMethod = async (req, res) => {
  const methodId = nullablePositiveInt(req.params.methodId, "Method ID");
  await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const method = await MarketScopingMethod.findOne({
      where: { id: methodId, marketScopingId: study.id },
      transaction,
    });
    if (!method) throw workflowError("Research method not found for this study.", 404);

    const beforeState = safeRecordState(method);
    await clearRemovedMethodLinks(study.id, [method.id], transaction);
    await method.destroy({ transaction });
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: removed ${beforeState.methodType} research method.`,
        beforeState,
        afterState: null,
      })
    );
  });

  res.json({ deleted: true });
};

// ── MS-05: Supplier & Market Availability ────────────────────────────────────

export const listMarketScopingSuppliers = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const suppliers = await MarketScopingSupplier.findAll({
    where: { marketScopingId: study.id },
    include: [{ model: Vendor, as: "linkedVendor", attributes: ["id", "businessName", "registrationStatus"] }],
    order: [["id", "ASC"]],
  });
  const funnel = computeSupplierFunnel(suppliers);
  res.json({
    funnel,
    marketAvailability: {
      localAvailability: study.localAvailability ?? null,
      regionalAvailability: study.regionalAvailability ?? null,
      nationalAvailability: study.nationalAvailability ?? null,
      alternativeProductsAvailable: study.alternativeProductsAvailable ?? null,
      supplyLimitations: study.supplyLimitations ?? null,
      marketObservations: study.marketObservations ?? null,
    },
    suppliers: suppliers.map(serializeSupplier),
    disclaimer: NON_ELIGIBILITY_DISCLAIMER,
  });
};

export const createMarketScopingSupplier = async (req, res) => {
  const normalized = normalizeSupplierPayload(req.body);
  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    let linkedVendor = null;
    if (normalized.linkedVendorId) {
      linkedVendor = await Vendor.findByPk(normalized.linkedVendorId, {
        attributes: ["id", "businessName", "registrationStatus"],
        transaction,
      });
      if (!linkedVendor) throw workflowError("Linked vendor record does not exist.", 400);
    }

    const supplier = await MarketScopingSupplier.create(
      { ...normalized, marketScopingId: study.id },
      { transaction }
    );
    const funnel = await recomputeStudySupplierFunnel(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(`${study.referenceNo}: added market participant "${supplier.supplierName}".`),
        beforeState: null,
        afterState: { supplier: safeRecordState(supplier), funnel },
      })
    );

    return { supplier, linkedVendor, funnel };
  });

  res.status(201).json({
    supplier: serializeSupplier({
      ...safeRecordState(result.supplier),
      linkedVendor: result.linkedVendor,
    }),
    funnel: result.funnel,
    disclaimer: NON_ELIGIBILITY_DISCLAIMER,
  });
};

export const updateMarketScopingSupplier = async (req, res) => {
  const supplierId = nullablePositiveInt(req.params.supplierId, "Supplier ID");
  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const supplier = await MarketScopingSupplier.findOne({
      where: { id: supplierId, marketScopingId: study.id },
      transaction,
    });
    if (!supplier) throw workflowError("Market scoping supplier not found for this study.", 404);

    const normalized = normalizeSupplierPayload(req.body, { existing: supplier });
    let linkedVendor = null;
    if (normalized.linkedVendorId) {
      linkedVendor = await Vendor.findByPk(normalized.linkedVendorId, {
        attributes: ["id", "businessName", "registrationStatus"],
        transaction,
      });
      if (!linkedVendor) throw workflowError("Linked vendor record does not exist.", 400);
    }

    const beforeState = safeRecordState(supplier);
    await supplier.update(normalized, { transaction });
    const funnel = await recomputeStudySupplierFunnel(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(`${study.referenceNo}: updated market participant "${supplier.supplierName}".`),
        beforeState,
        afterState: { supplier: safeRecordState(supplier), funnel },
      })
    );

    return { supplier, linkedVendor, funnel };
  });

  res.json({
    supplier: serializeSupplier({
      ...safeRecordState(result.supplier),
      linkedVendor: result.linkedVendor,
    }),
    funnel: result.funnel,
    disclaimer: NON_ELIGIBILITY_DISCLAIMER,
  });
};

export const deleteMarketScopingSupplier = async (req, res) => {
  const supplierId = nullablePositiveInt(req.params.supplierId, "Supplier ID");
  const funnel = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const supplier = await MarketScopingSupplier.findOne({
      where: { id: supplierId, marketScopingId: study.id },
      transaction,
    });
    if (!supplier) throw workflowError("Market scoping supplier not found for this study.", 404);

    const beforeState = safeRecordState(supplier);
    await clearRemovedSupplierLinks(study.id, [supplier.id], transaction);
    await supplier.destroy({ transaction });
    const nextFunnel = await recomputeStudySupplierFunnel(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(
          `${study.referenceNo}: removed market participant "${beforeState.supplierName}".`
        ),
        beforeState,
        afterState: { funnel: nextFunnel },
      })
    );
    return nextFunnel;
  });

  res.json({ deleted: true, funnel });
};

export const updateMarketAvailability = async (req, res) => {
  const updates = normalizeMarketAvailabilityPayload(req.body);
  const study = await withAuditTransaction(async (transaction, audit) => {
    const locked = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const beforeState = safeRecordState(locked);
    await locked.update({ ...updates, updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: locked.id,
        summary: `${locked.referenceNo}: updated market availability assessment.`,
        beforeState,
        afterState: safeRecordState(locked),
      })
    );
    return locked;
  });

  res.json({
    marketAvailability: {
      localAvailability: study.localAvailability ?? null,
      regionalAvailability: study.regionalAvailability ?? null,
      nationalAvailability: study.nationalAvailability ?? null,
      alternativeProductsAvailable: study.alternativeProductsAvailable ?? null,
      supplyLimitations: study.supplyLimitations ?? null,
      marketObservations: study.marketObservations ?? null,
    },
  });
};

// ── MS-06: Price Normalization & Observations ────────────────────────────────

export const previewPriceCalculation = async (req, res) => {
  if (Object.hasOwn(req.body ?? {}, "observations")) {
    if (!Array.isArray(req.body.observations)) {
      throw workflowError("observations must be an array.", 400);
    }
    const summary = summarizeMarketScopingPrices(
      req.body.observations,
      req.body.proposedAbc ?? null
    );
    return res.json(summary);
  }
  const normalized = normalizeObservationPrice(req.body);
  res.json(normalized);
};

export const listMarketScopingObservations = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const [observations, items] = await Promise.all([
    MarketScopingObservation.findAll({
      where: { marketScopingId: study.id },
      include: [{ model: User, as: "excludedBy", attributes: USER_SUMMARY_ATTRS }],
      order: [["id", "ASC"]],
    }),
    MarketScopingItem.findAll({
      where: { marketScopingId: study.id },
      order: [["itemNo", "ASC"]],
    }),
  ]);
  const analysis = computeStudyPriceAnalysis(study, observations, items);
  res.json({
    analysis,
    observations: observations.map(serializeObservation),
  });
};

export const getMarketScopingPriceAnalysis = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const [observations, items] = await Promise.all([
    MarketScopingObservation.findAll({
      where: { marketScopingId: study.id },
      order: [["id", "ASC"]],
    }),
    MarketScopingItem.findAll({
      where: { marketScopingId: study.id },
      order: [["itemNo", "ASC"]],
    }),
  ]);
  const analysis = computeStudyPriceAnalysis(study, observations, items);
  res.json(analysis);
};

export const createMarketScopingObservation = async (req, res) => {
  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const indexed = req.body.priceIndexId ? await indexedObservation(study, req.body, transaction) : null;
    const normalized = normalizeObservationPayload(indexed ?? req.body, { actorId: req.currentUser.id });
    if (indexed) normalized.priceIndexSnapshot = indexed.priceIndexSnapshot;
    await verifyChildLinks(study.id, normalized, transaction);

    const observation = await MarketScopingObservation.create(
      { ...normalized, marketScopingId: study.id },
      { transaction }
    );
    const analysis = await recomputeStudyPriceCache(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: observation.excludedFromAnalysis
          ? AUDIT_ACTIONS.MARKET_SCOPING_OBSERVATION_EXCLUDED
          : AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(
          `${study.referenceNo}: added price observation (${observation.sourceType}, normalized total ${observation.totalNormalizedPrice}).`
        ),
        beforeState: null,
        afterState: {
          observation: safeRecordState(observation),
          summary: analysis.studySummaryFields,
        },
      })
    );

    return { observation, analysis };
  });

  res.status(201).json({
    observation: serializeObservation(result.observation),
    analysis: result.analysis,
  });
};

export const updateMarketScopingObservation = async (req, res) => {
  const observationId = nullablePositiveInt(req.params.observationId, "Observation ID");
  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const existing = await MarketScopingObservation.findOne({
      where: { id: observationId, marketScopingId: study.id },
      transaction,
    });
    if (!existing) throw workflowError("Price observation not found for this study.", 404);
    if (existing.priceIndexSnapshot) throw workflowError("Indexed observations are snapshots. Replace the observation in an editable study.",409);

    const beforeState = safeRecordState(existing);
    const wasExcluded = Boolean(existing.excludedFromAnalysis);
    const normalized = normalizeObservationPayload(req.body, {
      existing,
      actorId: req.currentUser.id,
    });
    await verifyChildLinks(study.id, normalized, transaction);

    await existing.update(normalized, { transaction });
    const analysis = await recomputeStudyPriceCache(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    const newlyExcluded = !wasExcluded && Boolean(existing.excludedFromAnalysis);
    await audit(
      actorAudit(req, {
        actionType: newlyExcluded
          ? AUDIT_ACTIONS.MARKET_SCOPING_OBSERVATION_EXCLUDED
          : AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(
          newlyExcluded
            ? `${study.referenceNo}: excluded price observation #${existing.id} (${existing.exclusionReason}).`
            : `${study.referenceNo}: updated price observation #${existing.id}.`
        ),
        beforeState,
        afterState: {
          observation: safeRecordState(existing),
          summary: analysis.studySummaryFields,
        },
      })
    );

    return { observation: existing, analysis };
  });

  res.json({
    observation: serializeObservation(result.observation),
    analysis: result.analysis,
  });
};

export const excludeMarketScopingObservation = async (req, res) => {
  const observationId = nullablePositiveInt(req.params.observationId, "Observation ID");
  const excludedFromAnalysis =
    Object.hasOwn(req.body ?? {}, "excludedFromAnalysis")
      ? parseOptionalBoolean(req.body.excludedFromAnalysis, "excludedFromAnalysis") ?? true
      : true;
  const exclusionReason = req.body?.exclusionReason;

  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const existing = await MarketScopingObservation.findOne({
      where: { id: observationId, marketScopingId: study.id },
      transaction,
    });
    if (!existing) throw workflowError("Price observation not found for this study.", 404);

    const beforeState = safeRecordState(existing);
    const normalized = normalizeObservationPayload(
      {
        excludedFromAnalysis,
        exclusionReason: excludedFromAnalysis
          ? exclusionReason
          : exclusionReason ?? null,
      },
      { existing, actorId: req.currentUser.id }
    );

    await existing.update(normalized, { transaction });
    const analysis = await recomputeStudyPriceCache(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_OBSERVATION_EXCLUDED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(
          excludedFromAnalysis
            ? `${study.referenceNo}: excluded observation #${existing.id} (${existing.exclusionReason}).`
            : `${study.referenceNo}: restored observation #${existing.id} to comparable analysis.`
        ),
        beforeState,
        afterState: {
          observation: safeRecordState(existing),
          summary: analysis.studySummaryFields,
        },
      })
    );

    return { observation: existing, analysis };
  });

  res.json({
    observation: serializeObservation(result.observation),
    analysis: result.analysis,
  });
};

export const deleteMarketScopingObservation = async (req, res) => {
  const observationId = nullablePositiveInt(req.params.observationId, "Observation ID");
  const analysis = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const existing = await MarketScopingObservation.findOne({
      where: { id: observationId, marketScopingId: study.id },
      transaction,
    });
    if (!existing) throw workflowError("Price observation not found for this study.", 404);

    const beforeState = safeRecordState(existing);
    await existing.destroy({ transaction });
    const nextAnalysis = await recomputeStudyPriceCache(study, transaction);
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: deleted price observation #${observationId}.`,
        beforeState,
        afterState: { summary: nextAnalysis.studySummaryFields },
      })
    );

    return nextAnalysis;
  });

  res.json({ deleted: true, analysis });
};

// ── MS-07: Evidence Metadata & Preservation ──────────────────────────────────

const collectLineageIds = async (study, transaction) => {
  const rootId = study.originStudyId ?? study.id;
  const rows = await MarketScoping.findAll({
    where: { [Op.or]: [{ id: rootId }, { originStudyId: rootId }] },
    attributes: ["id"],
    transaction,
  });
  return new Set(rows.map((r) => Number(r.id)).concat(Number(study.id)));
};

export const listMarketScopingEvidence = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const evidenceLinks = await MarketScopingEvidence.findAll({
    where: { marketScopingId: study.id },
    include: [
      { model: Document, as: "document", attributes: DOCUMENT_METADATA_ATTRIBUTES },
      { model: MarketScopingSupplier, as: "relatedSupplier", attributes: ["id", "supplierName"] },
      { model: MarketScopingMethod, as: "relatedMethod", attributes: ["id", "methodType"] },
    ],
    order: [["id", "ASC"]],
  });
  res.json({
    studyId: study.id,
    studyVersion: study.version,
    editable: EDITABLE_STATUSES.has(study.status) && Boolean(study.isLatestRevision),
    evidenceLinks,
  });
};

export const attachMarketScopingEvidence = async (req, res) => {
  const documentId = nullablePositiveInt(req.body?.documentId, "documentId");
  if (!documentId) throw workflowError("documentId is required.", 400);

  const meta = normalizeEvidenceMetadata(req.body);

  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const doc = await Document.findByPk(documentId, {
      attributes: DOCUMENT_METADATA_ATTRIBUTES,
      transaction,
    });
    if (!doc) throw workflowError("Document not found.", 404);

    const lineageIds = await collectLineageIds(study, transaction);
    if (doc.entityRef !== "marketScoping" || !lineageIds.has(Number(doc.entityId))) {
      throw workflowError(
        "Document does not belong to this market scoping study or its revision history.",
        403
      );
    }

    await verifyChildLinks(study.id, meta, transaction);

    let evidence = await MarketScopingEvidence.findOne({
      where: { marketScopingId: study.id, documentId: doc.id },
      transaction,
    });

    let status = 201;
    const beforeState = evidence ? safeRecordState(evidence) : null;
    if (evidence) {
      const [crossRevisionRefCount, currentVersionReviewCount] = await Promise.all([
        MarketScopingEvidence.count({
          where: {
            documentId: evidence.documentId,
            marketScopingId: { [Op.ne]: study.id },
          },
          transaction,
        }),
        MarketScopingReview.count({
          where: { marketScopingId: study.id, studyVersion: study.version },
          transaction,
        }),
      ]);
      if (
        isEvidenceImmutableForStudy(study, evidence, {
          currentVersionReviewCount,
          crossRevisionRefCount,
        })
      ) {
        throw workflowError(EVIDENCE_PRESERVATION_MESSAGE, 409);
      }
      await evidence.update(meta, { transaction });
      status = 200;
    } else {
      evidence = await MarketScopingEvidence.create(
        {
          marketScopingId: study.id,
          documentId: doc.id,
          studyVersion: study.version,
          ...meta,
          preservedOnRevision: false,
        },
        { transaction }
      );
    }

    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_EVIDENCE_ATTACHED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: linked evidence document #${doc.id} (${meta.evidenceCategory}).`,
        beforeState,
        afterState: safeRecordState(evidence),
      })
    );

    return { evidence, status };
  });

  const full = await MarketScopingEvidence.findByPk(result.evidence.id, {
    include: [
      { model: Document, as: "document", attributes: DOCUMENT_METADATA_ATTRIBUTES },
      { model: MarketScopingSupplier, as: "relatedSupplier", attributes: ["id", "supplierName"] },
      { model: MarketScopingMethod, as: "relatedMethod", attributes: ["id", "methodType"] },
    ],
  });
  res.status(result.status).json(full ?? result.evidence);
};

export const updateMarketScopingEvidence = async (req, res) => {
  const evidenceId = nullablePositiveInt(req.params.evidenceId, "Evidence ID");
  const updated = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const evidence = await MarketScopingEvidence.findOne({
      where: { id: evidenceId, marketScopingId: study.id },
      transaction,
    });
    if (!evidence) throw workflowError("Evidence link not found for this study.", 404);

    const [crossRevisionRefCount, currentVersionReviewCount] = await Promise.all([
      MarketScopingEvidence.count({
        where: {
          documentId: evidence.documentId,
          marketScopingId: { [Op.ne]: study.id },
        },
        transaction,
      }),
      MarketScopingReview.count({
        where: { marketScopingId: study.id, studyVersion: study.version },
        transaction,
      }),
    ]);

    if (
      isEvidenceImmutableForStudy(study, evidence, {
        currentVersionReviewCount,
        crossRevisionRefCount,
      })
    ) {
      throw workflowError(EVIDENCE_PRESERVATION_MESSAGE, 409);
    }

    const beforeState = safeRecordState(evidence);
    const meta = normalizeEvidenceMetadata(req.body, { existing: evidence });
    await verifyChildLinks(study.id, meta, transaction);

    await evidence.update(meta, { transaction });
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: updated evidence metadata #${evidence.id}.`,
        beforeState,
        afterState: safeRecordState(evidence),
      })
    );

    return evidence;
  });

  res.json(updated);
};

export const deleteMarketScopingEvidence = async (req, res) => {
  const evidenceId = nullablePositiveInt(req.params.evidenceId, "Evidence ID");
  await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const evidence = await MarketScopingEvidence.findOne({
      where: { id: evidenceId, marketScopingId: study.id },
      transaction,
    });
    if (!evidence) throw workflowError("Evidence link not found for this study.", 404);

    const [crossRevisionRefCount, currentVersionReviewCount] = await Promise.all([
      MarketScopingEvidence.count({
        where: {
          documentId: evidence.documentId,
          marketScopingId: { [Op.ne]: study.id },
        },
        transaction,
      }),
      MarketScopingReview.count({
        where: { marketScopingId: study.id, studyVersion: study.version },
        transaction,
      }),
    ]);

    if (
      isEvidenceImmutableForStudy(study, evidence, {
        currentVersionReviewCount,
        crossRevisionRefCount,
      })
    ) {
      throw workflowError(EVIDENCE_PRESERVATION_MESSAGE, 409);
    }

    const beforeState = safeRecordState(evidence);
    const documentId = evidence.documentId;
    await evidence.destroy({ transaction });

    const remainingRefs = await MarketScopingEvidence.count({
      where: { documentId },
      transaction,
    });
    if (remainingRefs === 0) {
      const doc = await Document.findByPk(documentId, {
        attributes: DOCUMENT_METADATA_ATTRIBUTES,
        transaction,
      });
      if (doc && doc.entityRef === "marketScoping" && Number(doc.entityId) === Number(study.id)) {
        await doc.destroy({ transaction });
      }
    }

    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_EVIDENCE_REMOVED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: removed unsubmitted draft evidence #${evidenceId}.`,
        beforeState,
        afterState: null,
      })
    );
  });

  res.json({ deleted: true });
};

// ── MS-08: Technical Feasibility, GPPB Sec. 10.4 Matrix & Risks ──────────────

export const getMarketScopingAssessment = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const [assessment, risks] = await Promise.all([
    MarketScopingAssessment.findOne({ where: { marketScopingId: study.id } }),
    MarketScopingRisk.findAll({ where: { marketScopingId: study.id }, order: [["id", "ASC"]] }),
  ]);
  res.json({
    assessment,
    structured: structureAssessment(assessment),
    risks,
    matrixDefinitions: GPPB_MATRIX_PARAMETERS,
  });
};

export const upsertMarketScopingAssessment = async (req, res) => {
  const assessment = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const existing = await MarketScopingAssessment.findOne({
      where: { marketScopingId: study.id },
      transaction,
    });
    const beforeState = existing ? safeRecordState(existing) : null;
    const normalized = normalizeAssessmentPayload(req.body, { existing });

    let saved;
    if (existing) {
      await existing.update(normalized, { transaction });
      saved = existing;
    } else {
      saved = await MarketScopingAssessment.create(
        { ...normalized, marketScopingId: study.id },
        { transaction }
      );
    }

    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: updated technical feasibility & GPPB Sec. 10.4 assessment.`,
        beforeState,
        afterState: safeRecordState(saved),
      })
    );
    return saved;
  });

  res.json({
    assessment,
    structured: structureAssessment(assessment),
  });
};

export const listMarketScopingRisks = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const risks = await MarketScopingRisk.findAll({
    where: { marketScopingId: study.id },
    order: [["id", "ASC"]],
  });
  res.json({ risks });
};

export const createMarketScopingRisk = async (req, res) => {
  const normalized = normalizeManualRiskPayload(req.body);
  const risk = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const created = await MarketScopingRisk.create(
      { ...normalized, marketScopingId: study.id },
      { transaction }
    );
    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(`${study.referenceNo}: added manual risk "${created.title}".`),
        beforeState: null,
        afterState: safeRecordState(created),
      })
    );
    return created;
  });

  res.status(201).json(risk);
};

export const updateMarketScopingRisk = async (req, res) => {
  const riskId = nullablePositiveInt(req.params.riskId, "Risk ID");
  const updated = await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const risk = await MarketScopingRisk.findOne({
      where: { id: riskId, marketScopingId: study.id },
      transaction,
    });
    if (!risk) throw workflowError("Risk indicator not found for this study.", 404);

    const beforeState = safeRecordState(risk);
    if (risk.source === "system") {
      const patch = {};
      if (Object.hasOwn(req.body ?? {}, "acknowledgedByUser")) {
        patch.acknowledgedByUser =
          parseOptionalBoolean(req.body.acknowledgedByUser, "acknowledgedByUser") ?? false;
      }
      if (Object.hasOwn(req.body ?? {}, "mitigationNotes")) {
        patch.mitigationNotes = cleanOptionalText(req.body.mitigationNotes, "mitigationNotes");
      }
      await risk.update(patch, { transaction });
    } else {
      const normalized = normalizeManualRiskPayload(req.body, { existing: risk });
      await risk.update(normalized, { transaction });
    }

    await study.update({ updatedById: req.currentUser.id }, { transaction });
    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: updated risk #${risk.id}.`,
        beforeState,
        afterState: safeRecordState(risk),
      })
    );
    return risk;
  });

  res.json(updated);
};

export const deleteMarketScopingRisk = async (req, res) => {
  const riskId = nullablePositiveInt(req.params.riskId, "Risk ID");
  await withAuditTransaction(async (transaction, audit) => {
    const study = await loadAndLockEditableStudy(req, req.params.id, transaction);
    const risk = await MarketScopingRisk.findOne({
      where: { id: riskId, marketScopingId: study.id },
      transaction,
    });
    if (!risk) throw workflowError("Risk indicator not found for this study.", 404);
    if (risk.source === "system") {
      throw workflowError(
        "System-generated risk indicators cannot be deleted; record mitigationNotes or acknowledge them instead.",
        409
      );
    }

    const beforeState = safeRecordState(risk);
    await risk.destroy({ transaction });
    await study.update({ updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: clampAuditSummary(`${study.referenceNo}: removed manual risk "${beforeState.title}".`),
        beforeState,
        afterState: null,
      })
    );
  });

  res.json({ deleted: true });
};

// ── MS-09: Submission, BAC Verification, Return, Complete, Archive & Revision ─

export const submitMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const remarks = cleanOptionalText(req.body?.remarks, "remarks");

  const submittedStudy = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    await assertDepartmentScope(req, study.departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });

    if (!study.isLatestRevision) {
      throw workflowError("Historical superseded revisions cannot be submitted.", 409);
    }
    if (!EDITABLE_STATUSES.has(study.status)) {
      throw workflowError(
        `Study ${study.referenceNo} is "${study.status}" and cannot be submitted for verification.`,
        409
      );
    }

    const [methods, observations, items, suppliers, assessment] = await Promise.all([
      MarketScopingMethod.findAll({ where: { marketScopingId: study.id }, transaction }),
      MarketScopingObservation.findAll({ where: { marketScopingId: study.id }, transaction }),
      MarketScopingItem.findAll({ where: { marketScopingId: study.id }, transaction }),
      MarketScopingSupplier.findAll({ where: { marketScopingId: study.id }, transaction }),
      MarketScopingAssessment.findOne({ where: { marketScopingId: study.id }, transaction }),
    ]);

    validateStudyForSubmission({ study, methods, observations, assessment });
    const photos=await MarketScopingEvidence.findAll({
      where:{marketScopingId:study.id},
      include:[{model:Document,as:"document",attributes:["mimeType"]}],transaction
    });
    if(!items.length && study.appEntryId && !photos.some(p=>p.document?.mimeType?.startsWith("image/")) &&
      ![study.description,...observations.map(o=>o.specifications || o.priceIndexSnapshot?.specifications)].some(v=>v?.trim()?.length>=8))
      throw workflowError("Add a description, technical specifications or an item photo to the linked study.",400);
    for(const item of items){
      const sources=observations.filter(o=>!o.excludedFromAnalysis && (o.marketScopingItemId===item.id || (!o.marketScopingItemId && items.length===1)));
      const illustrated=photos.some(p=>p.document?.mimeType?.startsWith("image/") &&
        (items.length===1 || p.description?.toLowerCase().includes(item.itemName.toLowerCase())));
      const detailed=[item.description,item.technicalSpecifications,...sources.map(o=>o.specifications || o.priceIndexSnapshot?.specifications)]
        .some(s=>s?.trim().length>=8 && s.trim()!==item.itemName);
      if(!illustrated && !detailed) throw workflowError("Add detailed specifications or a photo naming the item in its description: "+item.itemName,400);
      if(!sources.length) throw workflowError("Link a BAC Price Index entry or specific market observation to "+item.itemName,400);
    }

    const analysis = computeStudyPriceAnalysis(study, observations, items);
    const funnel = computeSupplierFunnel(suppliers);
    const previousStatus = study.status;
    const beforeState = safeRecordState(study);
    const submittedAt = new Date();

    await study.update(
      {
        ...analysis.studySummaryFields,
        suppliersIdentifiedCount: funnel.suppliersIdentifiedCount,
        suppliersContactedCount: funnel.suppliersContactedCount,
        suppliersRespondedCount: funnel.suppliersRespondedCount,
        suppliersCapableCount: funnel.suppliersCapableCount,
        status: "submittedForVerification",
        submittedById: req.currentUser.id,
        submittedAt,
        updatedById: req.currentUser.id,
        returnRemarks: null,
      },
      { transaction }
    );

    await MarketScopingReview.create(
      {
        marketScopingId: study.id,
        studyVersion: study.version,
        reviewerId: req.currentUser.id,
        action: "submitted",
        previousStatus,
        newStatus: "submittedForVerification",
        remarks,
        reviewedAt: submittedAt,
      },
      { transaction }
    );

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_SUBMITTED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo} v${study.version} submitted for BAC verification.`,
        beforeState,
        afterState: { ...safeRecordState(study), remarks },
      })
    );

    return study;
  });

  await notifyByPermission("marketScoping.verify", {
    type: NOTIFICATION_EVENTS.MARKET_SCOPING_SUBMITTED,
    title: `Market scoping submitted: ${submittedStudy.referenceNo}`,
    body: `${submittedStudy.title} (v${submittedStudy.version}) is awaiting BAC verification.`,
    link: `/market-scoping/${submittedStudy.id}`,
    refEntity: "marketScoping",
    refId: submittedStudy.id,
    severity: "info",
  });

  const full = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(full ?? submittedStudy, { includeDetails: true }));
};

export const returnMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const remarks = cleanOptionalText(req.body?.remarks, "remarks");
  if (!remarks) {
    throw workflowError(
      "Return remarks are required when returning a market scoping study for revision.",
      400
    );
  }

  const returnedStudy = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    if (!study.isLatestRevision) {
      throw workflowError("Historical superseded revisions cannot be returned.", 409);
    }
    if (study.status !== "submittedForVerification") {
      throw workflowError(
        `Only studies awaiting verification can be returned (current status: "${study.status}").`,
        409
      );
    }

    const beforeState = safeRecordState(study);
    const reviewedAt = new Date();

    await study.update(
      {
        status: "returnedForRevision",
        returnRemarks: remarks,
        updatedById: req.currentUser.id,
      },
      { transaction }
    );

    await MarketScopingReview.create(
      {
        marketScopingId: study.id,
        studyVersion: study.version,
        reviewerId: req.currentUser.id,
        action: "returned",
        previousStatus: "submittedForVerification",
        newStatus: "returnedForRevision",
        remarks,
        reviewedAt,
      },
      { transaction }
    );

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_RETURNED,
        entityRef: "marketScoping",
        entityId: study.id,
        outcome: "denied",
        summary: `${study.referenceNo} v${study.version} returned for revision.`,
        beforeState,
        afterState: { ...safeRecordState(study), remarks },
      })
    );

    return study;
  });

  await notifyUsers(
    [returnedStudy.createdById, returnedStudy.conductedById, returnedStudy.submittedById],
    {
      type: NOTIFICATION_EVENTS.MARKET_SCOPING_RETURNED,
      title: `Market scoping returned: ${returnedStudy.referenceNo}`,
      body: remarks,
      link: `/market-scoping/${returnedStudy.id}`,
      refEntity: "marketScoping",
      refId: returnedStudy.id,
      severity: "warning",
    }
  );

  const full = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(full ?? returnedStudy, { includeDetails: true }));
};

export const verifyMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const remarks = cleanOptionalText(req.body?.remarks, "remarks");
  const validUntil = Object.hasOwn(req.body ?? {}, "validUntil")
    ? validateDateOnly(req.body.validUntil, "validUntil")
    : undefined;

  if (validUntil) {
    const todayManila = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
    if (validUntil < todayManila) {
      throw workflowError("validUntil cannot be in the past.", 400);
    }
  }

  const verifiedStudy = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    if (!study.isLatestRevision) {
      throw workflowError("Historical superseded revisions cannot be verified.", 409);
    }
    if (study.status !== "submittedForVerification") {
      throw workflowError(
        `Only studies awaiting verification can be verified (current status: "${study.status}").`,
        409
      );
    }

    assertCanVerifyMarketScoping(study, req.currentUser.id);
    if (
      study.submittedById != null &&
      Number(study.submittedById) === Number(req.currentUser.id)
    ) {
      throw workflowError(
        "Separation of duties violation: the officer who submitted the study cannot verify it.",
        403
      );
    }

    const beforeState = safeRecordState(study);
    const verifiedAt = new Date();

    await study.update(
      {
        status: "verified",
        verifiedById: req.currentUser.id,
        verifiedAt,
        verificationRemarks: remarks,
        ...(validUntil !== undefined ? { validUntil } : {}),
        updatedById: req.currentUser.id,
      },
      { transaction }
    );

    await MarketScopingReview.create(
      {
        marketScopingId: study.id,
        studyVersion: study.version,
        reviewerId: req.currentUser.id,
        action: "verified",
        previousStatus: "submittedForVerification",
        newStatus: "verified",
        remarks,
        reviewedAt: verifiedAt,
      },
      { transaction }
    );

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_VERIFIED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo} v${study.version} verified by BAC reviewer.`,
        beforeState,
        afterState: { ...safeRecordState(study), remarks },
      })
    );

    return study;
  });

  await notifyUsers(
    [verifiedStudy.createdById, verifiedStudy.conductedById, verifiedStudy.submittedById],
    {
      type: NOTIFICATION_EVENTS.MARKET_SCOPING_VERIFIED,
      title: `Market scoping verified: ${verifiedStudy.referenceNo}`,
      body: "BAC verification is complete. An authorized officer may now finalize and complete the study.",
      link: `/market-scoping/${verifiedStudy.id}`,
      refEntity: "marketScoping",
      refId: verifiedStudy.id,
      severity: "success",
    }
  );

  const full = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(full ?? verifiedStudy, { includeDetails: true }));
};

export const completeMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const remarks = cleanOptionalText(req.body?.remarks, "remarks");

  const completedStudy = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    await assertDepartmentScope(req, study.departmentId, CENTRAL_COMPLETE_PERMISSIONS, "market scoping studies", { transaction });

    if (!study.isLatestRevision) {
      throw workflowError("Historical superseded revisions cannot be completed.", 409);
    }
    if (study.status !== "verified") {
      throw workflowError(
        `Only a BAC-verified market scoping study can be completed (current status: "${study.status}").`,
        409
      );
    }

    const beforeState = safeRecordState(study);
    const completedAt = new Date();

    await study.update(
      {
        status: "completed",
        completedById: req.currentUser.id,
        completedAt,
        updatedById: req.currentUser.id,
      },
      { transaction }
    );

    await MarketScopingReview.create(
      {
        marketScopingId: study.id,
        studyVersion: study.version,
        reviewerId: req.currentUser.id,
        action: "completed",
        previousStatus: "verified",
        newStatus: "completed",
        remarks,
        reviewedAt: completedAt,
      },
      { transaction }
    );

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_COMPLETED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo} v${study.version} finalized as completed.`,
        beforeState,
        afterState: { ...safeRecordState(study), remarks },
      })
    );

    return study;
  });

  await notifyUsers(
    [completedStudy.createdById, completedStudy.conductedById, completedStudy.submittedById],
    {
      type: NOTIFICATION_EVENTS.MARKET_SCOPING_COMPLETED,
      title: `Market scoping completed: ${completedStudy.referenceNo}`,
      body: "The market scoping study is now completed and ready for PPMP/APP reference.",
      link: `/market-scoping/${completedStudy.id}`,
      refEntity: "marketScoping",
      refId: completedStudy.id,
      severity: "success",
    }
  );

  const full = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(full ?? completedStudy, { includeDetails: true }));
};

export const archiveMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const remarks = cleanOptionalText(req.body?.remarks, "remarks");

  const archivedStudy = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    if (!study.isLatestRevision) {
      throw workflowError("Historical superseded revisions cannot be archived separately.", 409);
    }
    if (study.status !== "completed") {
      throw workflowError(
        `Only completed market scoping studies can be archived (current status: "${study.status}").`,
        409
      );
    }

    const beforeState = safeRecordState(study);
    const archivedAt = new Date();

    await study.update(
      {
        status: "archived",
        archivedById: req.currentUser.id,
        archivedAt,
        updatedById: req.currentUser.id,
      },
      { transaction }
    );

    await MarketScopingReview.create(
      {
        marketScopingId: study.id,
        studyVersion: study.version,
        reviewerId: req.currentUser.id,
        action: "archived",
        previousStatus: "completed",
        newStatus: "archived",
        remarks,
        reviewedAt: archivedAt,
      },
      { transaction }
    );

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_ARCHIVED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo} v${study.version} archived for historical reference.`,
        beforeState,
        afterState: { ...safeRecordState(study), remarks },
      })
    );

    return study;
  });

  const full = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(full ?? archivedStudy, { includeDetails: true }));
};

export const reviseMarketScoping = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const rawReason = Object.hasOwn(req.body ?? {}, "reason") ? req.body.reason : req.body?.remarks;
  const reason = cleanOptionalText(rawReason, "reason");
  if (!reason) {
    throw workflowError(
      "A revision reason is required when creating a new revision of a verified or completed study.",
      400
    );
  }

  const newStudy = await withAuditTransaction(async (transaction, audit) => {
    const source = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!source) throw workflowError("Market scoping study not found.", 404);
    await assertDepartmentScope(req, source.departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });

    const sourceSnapshotState = safeRecordState(source);
    const cloned = await cloneMarketScopingRevision(id, req.currentUser.id, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_REVISION_CREATED,
        entityRef: "marketScoping",
        entityId: cloned.id,
        summary: clampAuditSummary(
          `${source.referenceNo}: created revision v${cloned.version} from v${source.version} (${reason}).`
        ),
        beforeState: sourceSnapshotState,
        afterState: {
          ...safeRecordState(cloned),
          revisionReason: reason,
        },
      })
    );

    return cloned;
  });

  const full = await MarketScoping.findByPk(newStudy.id, { include: detailIncludes });
  res.status(201).json(serializeMarketScoping(full ?? newStudy, { includeDetails: true }));
};

export const listMarketScopingReviews = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const reviews = await MarketScopingReview.findAll({
    where: { marketScopingId: study.id },
    include: [{ model: User, as: "reviewer", attributes: USER_SUMMARY_ATTRS }],
    order: [["reviewedAt", "DESC"], ["id", "DESC"]],
  });
  res.json({ studyId: study.id, version: study.version, reviews });
};

export const listMarketScopingRevisions = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const rootId = study.originStudyId ?? study.id;
  const revisions = await MarketScoping.findAll({
    where: { [Op.or]: [{ id: rootId }, { originStudyId: rootId }] },
    include: listIncludes,
    order: [["version", "ASC"]],
  });
  res.json({
    originStudyId: rootId,
    revisions: revisions.map((r) => serializeMarketScoping(r)),
  });
};

export const getMarketScopingAuditTrail = async (req, res) => {
  const study = await loadAndVerifyStudyForView(req, req.params.id);
  const lineageIds = [...(await collectLineageIds(study))];

  const [reviews, auditLogs] = await Promise.all([
    MarketScopingReview.findAll({
      where: { marketScopingId: study.id },
      include: [{ model: User, as: "reviewer", attributes: USER_SUMMARY_ATTRS }],
      order: [["reviewedAt", "DESC"], ["id", "DESC"]],
    }),
    AuditLog.findAll({
      where: {
        entityRef: "marketScoping",
        entityId: { [Op.in]: lineageIds },
      },
      order: [["sequence", "DESC"]],
    }),
  ]);

  res.json({
    studyId: study.id,
    referenceNo: study.referenceNo,
    version: study.version,
    lineageIds,
    reviews,
    auditLogs,
  });
};

// ── MS-10 / MS-11 / MS-12: Policy, PPMP/APP Linkage, Printable GPPB Form & System Risk Sync ──

export const getMarketScopingPolicyConfig = async (req, res) => {
  const policy = await loadMarketScopingPolicy();
  res.json(policy);
};

/**
 * Links an existing latest-revision Market Scoping study (including standalone
 * verified or completed studies created before PPMP filing) to an AppEntry
 * without altering analytical study data or requiring a new revision.
 */
export const linkMarketScopingAppEntry = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const hasAppEntryId = Object.hasOwn(req.body ?? {}, "appEntryId");
  if (!hasAppEntryId) {
    throw workflowError("appEntryId is required (pass a positive ID to link or null to unlink).", 400);
  }
  const appEntryId =
    req.body.appEntryId === null || req.body.appEntryId === ""
      ? null
      : nullablePositiveInt(req.body.appEntryId, "appEntryId");

  const updatedStudy = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    await assertDepartmentScope(req, study.departmentId, CENTRAL_EDIT_PERMISSIONS, "market scoping studies", { transaction });

    if (!study.isLatestRevision) {
      throw workflowError("Historical superseded revisions cannot change PPMP/APP linkage.", 409);
    }
    if (study.status === "archived") {
      throw workflowError("Archived market scoping studies cannot change PPMP/APP linkage.", 409);
    }

    if (appEntryId === null) {
      if (!EDITABLE_STATUSES.has(study.status)) {
        throw workflowError(
          `Cannot unlink PPMP/APP entry while study ${study.referenceNo} is "${study.status}". Create a new revision first.`,
          409
        );
      }
    } else {
      const appEntry = await AppEntry.findByPk(appEntryId, { transaction });
      if (!appEntry) throw workflowError("Linked PPMP/APP entry does not exist.", 404);
      if (appEntry.status === "cancelled") {
        throw workflowError("Cannot link a market scoping study to a cancelled PPMP/APP entry.", 409);
      }
      if (
        appEntry.implementingUnitId &&
        Number(appEntry.implementingUnitId) !== Number(study.departmentId)
      ) {
        throw workflowError("Linked PPMP/APP entry belongs to another department.", 400);
      }
      if (Number(appEntry.fiscalYear) !== Number(study.fiscalYear)) {
        throw workflowError(
          `Fiscal year mismatch: study is for FY ${study.fiscalYear} while APP entry is for FY ${appEntry.fiscalYear}.`,
          400
        );
      }
    }

    const beforeState = safeRecordState(study);
    await study.update({ appEntryId, updatedById: req.currentUser.id }, { transaction });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: appEntryId
          ? `${study.referenceNo} linked to PPMP/APP entry #${appEntryId}.`
          : `${study.referenceNo} unlinked from PPMP/APP entry.`,
        beforeState,
        afterState: safeRecordState(study),
      })
    );
    return study;
  });

  const full = await MarketScoping.findByPk(id, { include: detailIncludes });
  res.json(serializeMarketScoping(full ?? updatedStudy, { includeDetails: true }));
};

/**
 * Renders the Official GPPB Market Scoping Checklist (GPPB Res. No. 03-2025)
 * plus supplementary analytical schedules for live preview, print, or PDF download.
 */
export const getMarketScopingPrintableForm = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");
  const study = await MarketScoping.findByPk(id, { include: detailIncludes });
  if (!study) throw workflowError("Market scoping study not found.", 404);
  await assertDepartmentScope(req, study.departmentId, CENTRAL_VIEW_PERMISSIONS, "market scoping studies");

  const resolvedHeadId = study.department?.headUserId ?? study.department?.parentDepartment?.headUserId ?? null;
  const [lgu, departmentHead] = await Promise.all([
    getLguProfile().catch(() => ({ name: "Municipality", address: "" })),
    resolvedHeadId
      ? User.findByPk(resolvedHeadId, { attributes: ["id", "name"] }).catch(() => null)
      : Promise.resolve(null),
  ]);

  let version = null;
  try {
    const dbTemplate = await DocumentTemplate.findOne({
      where: { documentType: "marketScopingForm", status: "active" },
      include: [{ model: DocumentTemplateVersion, as: "versions" }],
    });
    if (dbTemplate?.activeVersionId) {
      version = (dbTemplate.versions ?? []).find((v) => v.id === dbTemplate.activeVersionId) ?? null;
    }
  } catch {
    // Fall back to canonical default template when template table isn't seeded
  }

  const fallbackSpec = DEFAULT_TEMPLATES.find((t) => t.key === "market-scoping-form-gppb");
  const effectiveVersion = version ?? {
    bodyHtml: fallbackSpec.bodyHtml,
    headerHtml: fallbackSpec.headerHtml ?? null,
    footerHtml: fallbackSpec.footerHtml ?? null,
    css: fallbackSpec.css ?? null,
    pageSize: fallbackSpec.pageSize ?? "A4",
    landscape: Boolean(fallbackSpec.landscape),
    margins: fallbackSpec.margins ?? { top: "14mm", right: "14mm", bottom: "16mm", left: "14mm" },
  };

  const manualValues = {
    representative_designation: req.query.representativeDesignation ?? "",
    approving_officer_name: req.query.approvingOfficerName ?? "",
    approving_officer_designation: req.query.approvingOfficerDesignation ?? "",
  };
  const documentNo = `MSF-${study.referenceNo}-v${study.version ?? 1}`;
  const context = buildMarketScopingContext(study, {
    lgu,
    currentUser: req.currentUser,
    departmentHead,
    manualValues,
    documentNo,
  });
  const title = `${study.referenceNo} v${study.version ?? 1} — Market Scoping Checklist`;
  const rendered = renderTemplate({ version: effectiveVersion, context, title });

  if (req.query.format === "pdf") {
    try {
      const pdfBuffer = await renderPdf(rendered.html, {
        pageSize: effectiveVersion.pageSize ?? "A4",
        landscape: Boolean(effectiveVersion.landscape),
        margins: effectiveVersion.margins ?? undefined,
        headerHtml: rendered.headerHtml,
        footerHtml: rendered.footerHtml,
      });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", `attachment; filename="${documentNo}.pdf"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
      return res.send(pdfBuffer);
    } catch (err) {
      if (err instanceof BrowserUnavailableError) {
        return res.status(503).json({ message: err.message, code: err.code });
      }
      throw err;
    }
  }

  res.json({
    studyId: study.id,
    referenceNo: study.referenceNo,
    version: study.version ?? 1,
    documentNo,
    title,
    html: rendered.html,
    bodyHtml: rendered.bodyHtml,
    headerHtml: rendered.headerHtml,
    footerHtml: rendered.footerHtml,
    missingTokens: rendered.missingTokens,
  });
};

/**
 * Deterministically evaluates and syncs `source: "system"` risk indicators for a study
 * while preserving existing user acknowledgements, mitigation notes, and manual risks.
 */
export const evaluateMarketScopingSystemRisks = async (req, res) => {
  const id = nullablePositiveInt(req.params.id, "Market scoping study ID");

  const result = await withAuditTransaction(async (transaction, audit) => {
    const study = await MarketScoping.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!study) throw workflowError("Market scoping study not found.", 404);
    await assertDepartmentScope(
      req,
      study.departmentId,
      [...CENTRAL_EDIT_PERMISSIONS, "marketScoping.verify"],
      "market scoping studies",
      { transaction }
    );
    if (!study.isLatestRevision || study.status === "archived") {
      throw workflowError(
        "Historical superseded or archived studies are read-only and cannot modify risk records.",
        409
      );
    }

    const [items, methods, suppliers, observations, assessment, evidenceLinks, existingRisks, policy, lgu] =
      await Promise.all([
        MarketScopingItem.findAll({ where: { marketScopingId: study.id }, transaction }),
        MarketScopingMethod.findAll({ where: { marketScopingId: study.id }, transaction }),
        MarketScopingSupplier.findAll({ where: { marketScopingId: study.id }, transaction }),
        MarketScopingObservation.findAll({ where: { marketScopingId: study.id }, transaction }),
        MarketScopingAssessment.findOne({ where: { marketScopingId: study.id }, transaction }),
        MarketScopingEvidence.findAll({ where: { marketScopingId: study.id }, transaction }),
        MarketScopingRisk.findAll({ where: { marketScopingId: study.id }, transaction }),
        loadMarketScopingPolicy({ transaction }),
        getLguProfile().catch(() => ({})),
      ]);

    const detected = evaluateStudyRiskIndicators({
      study,
      items,
      methods,
      suppliers,
      observations,
      assessment,
      evidenceLinks,
      lgu,
      policy,
    });

    const existingSystemByCode = new Map(
      existingRisks
        .filter((r) => r.source === "system" && r.riskCode)
        .map((r) => [r.riskCode, r])
    );
    const activeCodes = new Set();

    for (const indicator of detected) {
      activeCodes.add(indicator.riskCode);
      const existing = existingSystemByCode.get(indicator.riskCode);
      const fields = {
        source: "system",
        riskCode: indicator.riskCode,
        title: indicator.title,
        severity: indicator.severity,
        triggeringCondition: indicator.triggeringCondition,
        evidenceSummary: indicator.evidenceSummary,
        explanation: indicator.explanation,
        suggestedAction: indicator.suggestedAction,
      };
      if (existing) {
        await existing.update(fields, { transaction });
      } else {
        await MarketScopingRisk.create(
          {
            ...fields,
            marketScopingId: study.id,
            acknowledgedByUser: false,
            mitigationNotes: null,
          },
          { transaction }
        );
      }
    }

    // Remove resolved system risks whose condition no longer holds (manual risks stay untouched)
    for (const [code, row] of existingSystemByCode) {
      if (!activeCodes.has(code)) {
        await row.destroy({ transaction });
      }
    }

    const updatedRisks = await MarketScopingRisk.findAll({
      where: { marketScopingId: study.id },
      order: [["id", "ASC"]],
      transaction,
    });

    await audit(
      actorAudit(req, {
        actionType: AUDIT_ACTIONS.MARKET_SCOPING_UPDATED,
        entityRef: "marketScoping",
        entityId: study.id,
        summary: `${study.referenceNo}: evaluated deterministic system risks (${detected.length} active).`,
        beforeState: { systemRiskCodes: [...existingSystemByCode.keys()] },
        afterState: { systemRiskCodes: [...activeCodes] },
      })
    );

    return { detected, risks: updatedRisks };
  });

  res.json(result);
};
