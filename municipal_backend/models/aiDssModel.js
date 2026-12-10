import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";
import { User } from "./userModel.js";

// ── AI DECISION SUPPORT PERSISTENCE ──────────────────────────────────────────
// Two dedicated tables that stay strictly isolated from transactional bidding
// and budget authority tables:
//
//   PolicyKnowledgeChunk — curated statutory chunks (RA 12009 IRR, RA 7160 LGC,
//                          RA 10173, COA circulars) plus optional cached Gemini
//                          embedding vectors for hybrid semantic + lexical RAG.
//   AiAdvisoryLog        — short-lived cache for executive briefs (conserving
//                          Gemini Paid Tier quota) and redacted accountability
//                          log of advisory outputs. Never stores API keys, PII,
//                          or sealed bid payloads.

export const PolicyKnowledgeChunk = sequelize.define(
  "PolicyKnowledgeChunk",
  {
    chunkKey: { type: DataTypes.STRING(120), allowNull: false, unique: true },
    law: { type: DataTypes.STRING(120), allowNull: false },
    sectionRef: { type: DataTypes.STRING(120), allowNull: false },
    title: { type: DataTypes.STRING(255), allowNull: false },
    topicTags: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    content: { type: DataTypes.TEXT, allowNull: false },
    contentHash: { type: DataTypes.STRING(64), allowNull: false },
    embeddingModel: { type: DataTypes.STRING(100), allowNull: true },
    embeddingVector: { type: DataTypes.JSON, allowNull: true },
    sourceReference: { type: DataTypes.STRING(255), allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
  },
  {
    indexes: [
      { fields: ["law"] },
      { fields: ["sectionRef"] },
      { fields: ["isActive"] },
    ],
  }
);

export const AI_ADVISORY_KINDS = ["brief", "policyQuery", "copilot"];
export const AI_ADVISORY_SCOPE_CONTEXTS = [
  "dss",
  "marketScoping",
  "appEntry",
  "pr",
  "appropriation",
  "budgetPrep",
  "rfq",
  "contract",
];
export const AI_ADVISORY_THREAD_STATUSES = ["active", "archived"];
export const AI_ADVISORY_MESSAGE_ROLES = ["user", "advisor", "system"];
export const AI_MODEL_TIERS = ["fast", "deep"];
export const AI_FEEDBACK_RATINGS = ["helpful", "inaccurate"];

export const AiAdvisoryLog = sequelize.define(
  "AiAdvisoryLog",
  {
    kind: { type: DataTypes.ENUM(...AI_ADVISORY_KINDS), allowNull: false },
    fiscalYear: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "all" },
    roleKey: { type: DataTypes.STRING(80), allowNull: false },
    cacheKey: { type: DataTypes.STRING(64), allowNull: true },
    requestSummary: { type: DataTypes.TEXT, allowNull: false },
    responsePayload: { type: DataTypes.JSON, allowNull: false },
    citationsUsed: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    grounded: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    refused: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    modelUsed: { type: DataTypes.STRING(100), allowNull: true },
    latencyMs: { type: DataTypes.INTEGER, allowNull: true },
    expiresAt: { type: DataTypes.DATE, allowNull: true },
    feedbackRating: {
      type: DataTypes.ENUM(...AI_FEEDBACK_RATINGS),
      allowNull: true,
    },
    feedbackNote: { type: DataTypes.STRING(300), allowNull: true },
    feedbackById: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: User, key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    feedbackAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    indexes: [
      { fields: ["kind", "cacheKey", "expiresAt"] },
      { fields: ["fiscalYear", "roleKey"] },
      { fields: ["actorId"] },
    ],
  }
);

AiAdvisoryLog.belongsTo(User, { as: "actor", foreignKey: "actorId" });

export const AiAdvisoryThread = sequelize.define(
  "AiAdvisoryThread",
  {
    actorId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: User, key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    roleKey: { type: DataTypes.STRING(80), allowNull: false },
    scopeContext: {
      type: DataTypes.ENUM(...AI_ADVISORY_SCOPE_CONTEXTS),
      allowNull: false,
      defaultValue: "dss",
    },
    entityRef: { type: DataTypes.STRING(64), allowNull: true },
    entityId: { type: DataTypes.INTEGER, allowNull: true },
    fiscalYear: { type: DataTypes.STRING(16), allowNull: false, defaultValue: "all" },
    title: { type: DataTypes.STRING(200), allowNull: false },
    status: {
      type: DataTypes.ENUM(...AI_ADVISORY_THREAD_STATUSES),
      allowNull: false,
      defaultValue: "active",
    },
    lastMessageAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    indexes: [
      { fields: ["actorId", "status", "lastMessageAt"] },
      { fields: ["scopeContext", "entityRef", "entityId"] },
      { fields: ["fiscalYear"] },
    ],
  }
);

export const AiAdvisoryMessage = sequelize.define(
  "AiAdvisoryMessage",
  {
    threadId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: AiAdvisoryThread, key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    turnIndex: { type: DataTypes.INTEGER, allowNull: false },
    senderRole: {
      type: DataTypes.ENUM(...AI_ADVISORY_MESSAGE_ROLES),
      allowNull: false,
    },
    contentText: { type: DataTypes.TEXT, allowNull: false },
    structuredPayload: { type: DataTypes.JSON, allowNull: true },
    toolCallsTrace: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    ragChunksUsed: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    citationsUsed: { type: DataTypes.JSON, allowNull: false, defaultValue: [] },
    modelUsed: { type: DataTypes.STRING(100), allowNull: true },
    modelTier: { type: DataTypes.ENUM(...AI_MODEL_TIERS), allowNull: true },
    latencyMs: { type: DataTypes.INTEGER, allowNull: true },
    grounded: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    refused: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    feedbackRating: {
      type: DataTypes.ENUM(...AI_FEEDBACK_RATINGS),
      allowNull: true,
    },
    feedbackNote: { type: DataTypes.STRING(300), allowNull: true },
    feedbackById: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: User, key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    feedbackAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    indexes: [
      { unique: true, fields: ["threadId", "turnIndex"] },
      { fields: ["senderRole"] },
    ],
  }
);

AiAdvisoryThread.belongsTo(User, { as: "actor", foreignKey: "actorId", onDelete: "SET NULL" });
AiAdvisoryThread.hasMany(AiAdvisoryMessage, {
  as: "messages",
  foreignKey: "threadId",
  onDelete: "CASCADE",
});
AiAdvisoryMessage.belongsTo(AiAdvisoryThread, {
  as: "thread",
  foreignKey: "threadId",
  onDelete: "CASCADE",
});
