import "./config/env.js";
import { sequelize } from "./models/db.js";
import { PolicyKnowledgeChunk, AiAdvisoryLog } from "./models/aiDssModel.js";

// Additive, idempotent migration for AI Decision Support tables.
// Safe to run repeatedly on an existing MySQL database without touching or
// dropping any procurement, budget, or audit tables.

export const migrateAiDecisionSupport = async () => {
  await PolicyKnowledgeChunk.sync();
  await AiAdvisoryLog.sync();
  return { tables: [PolicyKnowledgeChunk.getTableName(), AiAdvisoryLog.getTableName()] };
};

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("migrateAiDecisionSupport.js")) {
  sequelize
    .authenticate()
    .then(() => migrateAiDecisionSupport())
    .then((result) => {
      console.log(`✅ AI Decision Support tables ready: ${result.tables.join(", ")}`);
      return sequelize.close();
    })
    .then(() => process.exit(0))
    .catch(async (error) => {
      console.error("✖ AI Decision Support migration failed:", error.message);
      try {
        await sequelize.close();
      } catch {
        /* ignore close errors */
      }
      process.exit(1);
    });
}
