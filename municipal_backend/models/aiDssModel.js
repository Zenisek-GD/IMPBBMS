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

export const AI_ADVISORY_KINDS = ["brief", "policyQuery"];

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
