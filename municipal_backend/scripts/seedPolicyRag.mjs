import "../config/env.js";
import { sequelize } from "../models/db.js";
import { migrateAiDecisionSupport } from "../migrateAiDecisionSupport.js";
import { upsertStatutoryCorpus } from "../services/policyRag.js";
import { getAiConfig } from "../services/geminiDssService.js";

// Idempotent seeding & embedding script for the RA 12009 / LGC statutory corpus.
// - Always upserts all verified statutory chunks into MySQL.
// - Automatically computes and caches Gemini vector embeddings when
//   GEMINI_API_KEY is present in municipal_backend/.env.

const run = async () => {
  await sequelize.authenticate();
  await migrateAiDecisionSupport();

  const config = getAiConfig();
  console.log(
    config.configured
      ? `→ Indexing RA 12009 / LGC statutory corpus with Gemini embeddings (${config.embeddingModel})...`
      : "→ GEMINI_API_KEY not set yet — seeding statutory text chunks (lexical RAG ready; re-run after pasting GEMINI_API_KEY to populate vector embeddings)..."
  );

  const summary = await upsertStatutoryCorpus({ generateEmbeddings: config.configured });
  console.log(
    `✅ Statutory RAG corpus ready: ${summary.total} chunks (${summary.created} created, ${summary.updated} updated, ${summary.embedded} newly embedded)`
  );
  if (!config.configured) {
    console.log("ℹ️  Add GEMINI_API_KEY to municipal_backend/.env and re-run `npm run seed:policy-rag` to activate hybrid semantic embeddings.");
  }

  await sequelize.close();
  process.exit(0);
};

run().catch(async (error) => {
  console.error("✖ Policy RAG seed failed:", error.message);
  try {
    await sequelize.close();
  } catch {
    /* ignore */
  }
  process.exit(1);
});
