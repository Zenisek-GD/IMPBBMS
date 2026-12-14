import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";
import { workflowError } from "../services/workflowSupport.js";
import { Department } from "./departmentModel.js";
import { User } from "./userModel.js";
import { AppEntry } from "./appEntryModel.js";
import { AipEntry } from "./investmentProgramModel.js";
import { BudgetProposalLine } from "./budgetPreparationModel.js";
import { Vendor } from "./vendorModel.js";
import { Document } from "./documentModel.js";

export const MARKET_SCOPING_CATEGORIES = ["goods", "infrastructure", "consulting"];

export const MARKET_SCOPING_STATUSES = [
  "draft",
  "inProgress",
  "submittedForVerification",
  "returnedForRevision",
  "verified",
  "completed",
  "archived",
];

export const MARKET_SCOPING_METHOD_TYPES = [
  "rfi",
  "canvassing",
  "historicalPrice",
  "catalogBenchmark",
  "supplierConsultation",
  "summitConference",
  "philgepsData",
  "other",
];

export const MARKET_SCOPING_GEO_SCOPES = ["local", "regional", "national", "international"];

export const MARKET_SCOPING_SUPPLIER_STAGES = [
  "identified",
  "contacted",
  "responded",
  "preliminarilyCapable",
];

export const MARKET_SCOPING_SOURCE_TYPES = ["rfi", "canvass", "historical", "catalog", "other"];

export const MARKET_SCOPING_MATRIX_STATUSES = ["yes", "no", "na"];

export const MARKET_SCOPING_RISK_SOURCES = ["system", "manual"];
export const MARKET_SCOPING_RISK_SEVERITIES = ["high", "medium", "low"];

export const MARKET_SCOPING_REVIEW_ACTIONS = [
  "submitted",
  "returned",
  "verified",
  "completed",
  "archived",
];

export const MARKET_SCOPING_EVIDENCE_CATEGORIES = [
  "quotation",
  "rfiResponse",
  "brochure",
  "catalog",
  "screenshot",
  "historicalRecord",
  "marketReport",
  "technicalSpec",
  "other",
];

export function assertCanVerifyMarketScoping(study, reviewerId) {
  if (!reviewerId) {
    throw workflowError("A reviewer user ID is required to verify a market scoping study.", 400);
  }
  const reviewer = Number(reviewerId);
  if (study.createdById != null && Number(study.createdById) === reviewer) {
    throw workflowError(
      "Separation of duties violation: the study creator cannot verify their own market scoping study.",
      403
    );
  }
  if (study.conductedById != null && Number(study.conductedById) === reviewer) {
    throw workflowError(
      "Separation of duties violation: the officer who conducted the study cannot verify it.",
      403
    );
  }
  if (study.submittedById != null && Number(study.submittedById) === reviewer) {
    throw workflowError(
      "Separation of duties violation: the officer who submitted the study cannot verify it.",
      403
    );
  }
}

export const MarketScoping = sequelize.define(
  "MarketScoping",
  {
    referenceNo: { type: DataTypes.STRING(40), allowNull: false },
    version: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    originStudyId: { type: DataTypes.INTEGER, allowNull: true },
    previousRevisionId: { type: DataTypes.INTEGER, allowNull: true },
    isLatestRevision: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },

    fiscalYear: { type: DataTypes.INTEGER, allowNull: false },
    title: { type: DataTypes.STRING, allowNull: false },
    projectName: { type: DataTypes.STRING, allowNull: true },
    description: { type: DataTypes.TEXT, allowNull: true },
    category: {
      type: DataTypes.ENUM(...MARKET_SCOPING_CATEGORIES),
      allowNull: false,
      defaultValue: "goods",
    },

    intendedQuantity: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    unitOfMeasurement: { type: DataTypes.STRING(64), allowNull: true },
    proposedAbc: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    targetProcurementPeriod: { type: DataTypes.STRING(100), allowNull: true },
    deliveryLocation: { type: DataTypes.STRING, allowNull: true },
    expectedDeliveryTimeframe: { type: DataTypes.STRING(100), allowNull: true },
    initialSpecifications: { type: DataTypes.TEXT, allowNull: true },
    notes: { type: DataTypes.TEXT, allowNull: true },

    // Computed summary cache (server-side recomputed from comparable observations)
    comparableObservationCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    minTotalPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    medianTotalPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    maxTotalPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    averageTotalPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    minUnitPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    medianUnitPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    maxUnitPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    averageUnitPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    abcMedianDiff: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    abcMedianDiffPct: { type: DataTypes.DECIMAL(8, 2), allowNull: true },
    priceVariationPct: { type: DataTypes.DECIMAL(8, 2), allowNull: true },

    // Supplier availability funnel
    suppliersIdentifiedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    suppliersContactedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    suppliersRespondedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    suppliersCapableCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    localAvailability: { type: DataTypes.BOOLEAN, allowNull: true },
    regionalAvailability: { type: DataTypes.BOOLEAN, allowNull: true },
    nationalAvailability: { type: DataTypes.BOOLEAN, allowNull: true },
    alternativeProductsAvailable: { type: DataTypes.BOOLEAN, allowNull: true },
    supplyLimitations: { type: DataTypes.TEXT, allowNull: true },
    marketObservations: { type: DataTypes.TEXT, allowNull: true },

    // Workflow
    status: {
      type: DataTypes.ENUM(...MARKET_SCOPING_STATUSES),
      allowNull: false,
      defaultValue: "draft",
    },
    submittedAt: { type: DataTypes.DATE, allowNull: true },
    verifiedAt: { type: DataTypes.DATE, allowNull: true },
    completedAt: { type: DataTypes.DATE, allowNull: true },
    archivedAt: { type: DataTypes.DATE, allowNull: true },
    validUntil: { type: DataTypes.DATEONLY, allowNull: true },
    returnRemarks: { type: DataTypes.TEXT, allowNull: true },
    verificationRemarks: { type: DataTypes.TEXT, allowNull: true },

    // Explicit actor foreign keys (also wired via associations below)
    departmentId: { type: DataTypes.INTEGER, allowNull: true },
    appEntryId: { type: DataTypes.INTEGER, allowNull: true },
    aipEntryId: { type: DataTypes.INTEGER, allowNull: true },
    budgetProposalLineId: { type: DataTypes.INTEGER, allowNull: true },
    createdById: { type: DataTypes.INTEGER, allowNull: true },
    conductedById: { type: DataTypes.INTEGER, allowNull: true },
    updatedById: { type: DataTypes.INTEGER, allowNull: true },
    submittedById: { type: DataTypes.INTEGER, allowNull: true },
    verifiedById: { type: DataTypes.INTEGER, allowNull: true },
    completedById: { type: DataTypes.INTEGER, allowNull: true },
    archivedById: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    indexes: [
      { name: "ms_ref_version_uq", unique: true, fields: ["referenceNo", "version"] },
      { name: "ms_fy_status_idx", fields: ["fiscalYear", "status"] },
      { name: "ms_latest_idx", fields: ["isLatestRevision"] },
    ],
    hooks: {
      beforeSave(instance) {
        if (instance.verifiedById != null || instance.status === "verified") {
          assertCanVerifyMarketScoping(instance, instance.verifiedById);
        }
      },
    },
  }
);

export const MarketScopingItem = sequelize.define(
  "MarketScopingItem",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    itemNo: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    itemName: { type: DataTypes.STRING, allowNull: false },
    description: { type: DataTypes.TEXT, allowNull: true },
    technicalSpecifications: { type: DataTypes.TEXT, allowNull: true },
    unit: { type: DataTypes.STRING(64), allowNull: true },
    quantity: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    estimatedUnitCost: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    estimatedTotalCost: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    deliveryLocation: { type: DataTypes.STRING, allowNull: true },
    expectedLeadTimeDays: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    indexes: [{ name: "ms_item_study_idx", fields: ["marketScopingId", "itemNo"] }],
  }
);

export const MarketScopingMethod = sequelize.define(
  "MarketScopingMethod",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    methodType: { type: DataTypes.ENUM(...MARKET_SCOPING_METHOD_TYPES), allowNull: false },
    isConducted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    activityDate: { type: DataTypes.DATEONLY, allowNull: true },
    summary: { type: DataTypes.TEXT, allowNull: true },
    limitationsNote: { type: DataTypes.TEXT, allowNull: true },
    metadata: { type: DataTypes.JSON, allowNull: true },
  },
  {
    indexes: [{ name: "ms_method_study_type_idx", fields: ["marketScopingId", "methodType"] }],
  }
);

export const MarketScopingSupplier = sequelize.define(
  "MarketScopingSupplier",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    linkedVendorId: { type: DataTypes.INTEGER, allowNull: true },
    supplierName: { type: DataTypes.STRING, allowNull: false },
    contactPerson: { type: DataTypes.STRING, allowNull: true },
    contactEmail: { type: DataTypes.STRING, allowNull: true },
    contactPhone: { type: DataTypes.STRING(64), allowNull: true },
    address: { type: DataTypes.STRING, allowNull: true },
    geographicScope: {
      type: DataTypes.ENUM(...MARKET_SCOPING_GEO_SCOPES),
      allowNull: false,
      defaultValue: "local",
    },
    researchStage: {
      type: DataTypes.ENUM(...MARKET_SCOPING_SUPPLIER_STAGES),
      allowNull: false,
      defaultValue: "identified",
    },
    deliveryCapabilityNotes: { type: DataTypes.TEXT, allowNull: true },
    capacityNotes: { type: DataTypes.TEXT, allowNull: true },
    observations: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    indexes: [{ name: "ms_supplier_study_stage_idx", fields: ["marketScopingId", "researchStage"] }],
  }
);

export const MarketScopingObservation = sequelize.define(
  "MarketScopingObservation",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    marketScopingItemId: { type: DataTypes.INTEGER, allowNull: true },
    marketScopingMethodId: { type: DataTypes.INTEGER, allowNull: true },
    marketScopingSupplierId: { type: DataTypes.INTEGER, allowNull: true },

    priceIndexSnapshot: DataTypes.JSON,
    sourceType: {
      type: DataTypes.ENUM(...MARKET_SCOPING_SOURCE_TYPES),
      allowNull: false,
      defaultValue: "canvass",
    },
    sourceName: { type: DataTypes.STRING, allowNull: true },
    sourceReference: { type: DataTypes.STRING, allowNull: true },
    sourceUrl: { type: DataTypes.STRING(512), allowNull: true },
    brandModel: { type: DataTypes.STRING, allowNull: true },
    specifications: { type: DataTypes.TEXT, allowNull: true },
    unit: { type: DataTypes.STRING(64), allowNull: true },
    quantity: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 1 },
    unitPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: false },

    vatIncluded: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    vatAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    shippingCost: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    installationCost: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    otherCosts: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
    totalNormalizedPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },
    normalizedUnitPrice: { type: DataTypes.DECIMAL(15, 2), allowNull: true },

    observedDate: { type: DataTypes.DATEONLY, allowNull: true },
    validityDate: { type: DataTypes.DATEONLY, allowNull: true },
    warrantyTerms: { type: DataTypes.STRING, allowNull: true },
    deliveryLeadDays: { type: DataTypes.INTEGER, allowNull: true },

    isComparable: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    nonComparableReason: { type: DataTypes.TEXT, allowNull: true },
    excludedFromAnalysis: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    exclusionReason: { type: DataTypes.TEXT, allowNull: true },
    excludedById: { type: DataTypes.INTEGER, allowNull: true },
    excludedAt: { type: DataTypes.DATE, allowNull: true },
    isHistoricalWarning: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    remarks: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    indexes: [{ name: "ms_obs_study_comp_idx", fields: ["marketScopingId", "isComparable", "excludedFromAnalysis"] }],
  }
);

export const MarketScopingAssessment = sequelize.define(
  "MarketScopingAssessment",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false, unique: true },

    // Technical feasibility
    proposedSpecs: { type: DataTypes.TEXT, allowNull: true },
    marketAvailableSpecs: { type: DataTypes.TEXT, allowNull: true },
    requiredFeaturesAvailable: { type: DataTypes.BOOLEAN, allowNull: true },
    alternativeSpecs: { type: DataTypes.TEXT, allowNull: true },
    compatibilityConcerns: { type: DataTypes.TEXT, allowNull: true },
    maintenanceRequirements: { type: DataTypes.TEXT, allowNull: true },
    warrantyConsiderations: { type: DataTypes.TEXT, allowNull: true },
    technicalLimitations: { type: DataTypes.TEXT, allowNull: true },
    specAdjustmentRecommendations: { type: DataTypes.TEXT, allowNull: true },

    // Problem flags
    tooRestrictive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    unavailableLocally: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    requiresSpecializedInstallation: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    incompatibleEquipment: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    limitedSpareParts: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    excessiveDeliveryPeriod: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    // GPPB Sec. 10.4 Results Matrix
    costEstimateStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_MATRIX_STATUSES), allowNull: true },
    costEstimateRemarks: { type: DataTypes.TEXT, allowNull: true },
    designSpecStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_MATRIX_STATUSES), allowNull: true },
    designSpecRemarks: { type: DataTypes.TEXT, allowNull: true },
    technicalCriteriaStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_MATRIX_STATUSES), allowNull: true },
    technicalCriteriaRemarks: { type: DataTypes.TEXT, allowNull: true },
    deliveryLeadTimeStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_MATRIX_STATUSES), allowNull: true },
    deliveryLeadTimeRemarks: { type: DataTypes.TEXT, allowNull: true },
    storageWarehousingStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_MATRIX_STATUSES), allowNull: true },
    storageWarehousingRemarks: { type: DataTypes.TEXT, allowNull: true },
    identifiedRisksStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_MATRIX_STATUSES), allowNull: true },
    identifiedRisksRemarks: { type: DataTypes.TEXT, allowNull: true },

    // Final assessment conclusions
    isMarketAvailable: { type: DataTypes.BOOLEAN, allowNull: true },
    sufficientSuppliers: { type: DataTypes.BOOLEAN, allowNull: true },
    specsFeasible: { type: DataTypes.BOOLEAN, allowNull: true },
    abcSupportedByEvidence: { type: DataTypes.BOOLEAN, allowNull: true },
    deliveryOrSupplyRisksExist: { type: DataTypes.BOOLEAN, allowNull: true },
    specAdjustmentsRecommended: { type: DataTypes.BOOLEAN, allowNull: true },
    conclusionExplanation: { type: DataTypes.TEXT, allowNull: true },
    observedFactsSummary: { type: DataTypes.TEXT, allowNull: true },
    recommendations: { type: DataTypes.TEXT, allowNull: true },
  }
);

export const MarketScopingRisk = sequelize.define(
  "MarketScopingRisk",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    source: {
      type: DataTypes.ENUM(...MARKET_SCOPING_RISK_SOURCES),
      allowNull: false,
      defaultValue: "system",
    },
    riskCode: { type: DataTypes.STRING(64), allowNull: true },
    title: { type: DataTypes.STRING, allowNull: false },
    severity: {
      type: DataTypes.ENUM(...MARKET_SCOPING_RISK_SEVERITIES),
      allowNull: false,
      defaultValue: "medium",
    },
    triggeringCondition: { type: DataTypes.TEXT, allowNull: true },
    evidenceSummary: { type: DataTypes.TEXT, allowNull: true },
    explanation: { type: DataTypes.TEXT, allowNull: true },
    suggestedAction: { type: DataTypes.TEXT, allowNull: true },
    acknowledgedByUser: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    mitigationNotes: { type: DataTypes.TEXT, allowNull: true },
  },
  {
    indexes: [{ name: "ms_risk_study_sev_idx", fields: ["marketScopingId", "severity"] }],
  }
);

export const MarketScopingReview = sequelize.define(
  "MarketScopingReview",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    studyVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    reviewerId: { type: DataTypes.INTEGER, allowNull: false },
    action: { type: DataTypes.ENUM(...MARKET_SCOPING_REVIEW_ACTIONS), allowNull: false },
    previousStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_STATUSES), allowNull: true },
    newStatus: { type: DataTypes.ENUM(...MARKET_SCOPING_STATUSES), allowNull: false },
    remarks: { type: DataTypes.TEXT, allowNull: true },
    reviewedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
  },
  {
    indexes: [{ name: "ms_review_study_ver_idx", fields: ["marketScopingId", "studyVersion"] }],
  }
);

export const MarketScopingEvidence = sequelize.define(
  "MarketScopingEvidence",
  {
    marketScopingId: { type: DataTypes.INTEGER, allowNull: false },
    documentId: { type: DataTypes.INTEGER, allowNull: false },
    studyVersion: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
    evidenceCategory: {
      type: DataTypes.ENUM(...MARKET_SCOPING_EVIDENCE_CATEGORIES),
      allowNull: false,
      defaultValue: "other",
    },
    sourceName: { type: DataTypes.STRING, allowNull: true },
    obtainedDate: { type: DataTypes.DATEONLY, allowNull: true },
    relatedSupplierId: { type: DataTypes.INTEGER, allowNull: true },
    relatedMethodId: { type: DataTypes.INTEGER, allowNull: true },
    description: { type: DataTypes.TEXT, allowNull: true },
    preservedOnRevision: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  },
  {
    indexes: [{ name: "ms_evidence_study_doc_idx", fields: ["marketScopingId", "documentId"] }],
  }
);

// ── Associations ─────────────────────────────────────────────────────────────

// Core planning & office links
MarketScoping.belongsTo(Department, { as: "department", foreignKey: "departmentId" });
Department.hasMany(MarketScoping, { as: "marketScopings", foreignKey: "departmentId" });

MarketScoping.belongsTo(AppEntry, { as: "appEntry", foreignKey: "appEntryId" });
AppEntry.hasMany(MarketScoping, { as: "marketScopings", foreignKey: "appEntryId" });

MarketScoping.belongsTo(AipEntry, { as: "aipEntry", foreignKey: "aipEntryId" });
AipEntry.hasMany(MarketScoping, { as: "marketScopings", foreignKey: "aipEntryId" });

MarketScoping.belongsTo(BudgetProposalLine, {
  as: "budgetProposalLine",
  foreignKey: "budgetProposalLineId",
});
BudgetProposalLine.hasMany(MarketScoping, {
  as: "marketScopings",
  foreignKey: "budgetProposalLineId",
});

// Self-referential revision chain
MarketScoping.belongsTo(MarketScoping, { as: "originStudy", foreignKey: "originStudyId" });
MarketScoping.belongsTo(MarketScoping, {
  as: "previousRevision",
  foreignKey: "previousRevisionId",
});
MarketScoping.hasMany(MarketScoping, { as: "revisions", foreignKey: "originStudyId" });

// Explicit actor associations
MarketScoping.belongsTo(User, { as: "createdBy", foreignKey: "createdById" });
MarketScoping.belongsTo(User, { as: "conductedBy", foreignKey: "conductedById" });
MarketScoping.belongsTo(User, { as: "updatedBy", foreignKey: "updatedById" });
MarketScoping.belongsTo(User, { as: "submittedBy", foreignKey: "submittedById" });
MarketScoping.belongsTo(User, { as: "verifiedBy", foreignKey: "verifiedById" });
MarketScoping.belongsTo(User, { as: "completedBy", foreignKey: "completedById" });
MarketScoping.belongsTo(User, { as: "archivedBy", foreignKey: "archivedById" });

// Child 1:N and 1:1 tables
MarketScoping.hasMany(MarketScopingItem, {
  as: "items",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingItem.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });

MarketScoping.hasMany(MarketScopingMethod, {
  as: "methods",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingMethod.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });

MarketScoping.hasMany(MarketScopingSupplier, {
  as: "suppliers",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingSupplier.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });
MarketScopingSupplier.belongsTo(Vendor, { as: "linkedVendor", foreignKey: "linkedVendorId" });
Vendor.hasMany(MarketScopingSupplier, {
  as: "marketScopingMentions",
  foreignKey: "linkedVendorId",
});

MarketScoping.hasMany(MarketScopingObservation, {
  as: "observations",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingObservation.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });
MarketScopingObservation.belongsTo(MarketScopingItem, {
  as: "item",
  foreignKey: "marketScopingItemId",
  onDelete: "SET NULL",
});
MarketScopingItem.hasMany(MarketScopingObservation, {
  as: "observations",
  foreignKey: "marketScopingItemId",
});
MarketScopingObservation.belongsTo(MarketScopingMethod, {
  as: "method",
  foreignKey: "marketScopingMethodId",
  onDelete: "SET NULL",
});
MarketScopingMethod.hasMany(MarketScopingObservation, {
  as: "observations",
  foreignKey: "marketScopingMethodId",
});
MarketScopingObservation.belongsTo(MarketScopingSupplier, {
  as: "supplier",
  foreignKey: "marketScopingSupplierId",
  onDelete: "SET NULL",
});
MarketScopingSupplier.hasMany(MarketScopingObservation, {
  as: "priceObservations",
  foreignKey: "marketScopingSupplierId",
});
MarketScopingObservation.belongsTo(User, { as: "excludedBy", foreignKey: "excludedById" });

MarketScoping.hasOne(MarketScopingAssessment, {
  as: "assessment",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingAssessment.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });

MarketScoping.hasMany(MarketScopingRisk, {
  as: "risks",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingRisk.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });

MarketScoping.hasMany(MarketScopingReview, {
  as: "reviews",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingReview.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });
MarketScopingReview.belongsTo(User, { as: "reviewer", foreignKey: "reviewerId" });

MarketScoping.hasMany(MarketScopingEvidence, {
  as: "evidenceLinks",
  foreignKey: "marketScopingId",
  onDelete: "CASCADE",
});
MarketScopingEvidence.belongsTo(MarketScoping, { as: "study", foreignKey: "marketScopingId" });
MarketScopingEvidence.belongsTo(Document, { as: "document", foreignKey: "documentId" });
Document.hasMany(MarketScopingEvidence, {
  as: "marketScopingEvidenceLinks",
  foreignKey: "documentId",
});
MarketScopingEvidence.belongsTo(MarketScopingSupplier, {
  as: "relatedSupplier",
  foreignKey: "relatedSupplierId",
  onDelete: "SET NULL",
});
MarketScopingEvidence.belongsTo(MarketScopingMethod, {
  as: "relatedMethod",
  foreignKey: "relatedMethodId",
  onDelete: "SET NULL",
});

export { sequelize };
