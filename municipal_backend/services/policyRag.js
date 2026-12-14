import crypto from "node:crypto";
import fs from "node:fs";
import { Op } from "sequelize";
import { GoogleGenAI } from "@google/genai";
import { PolicyKnowledgeChunk } from "../models/aiDssModel.js";
import {
  svpCeilingFor,
  DIRECT_ACQUISITION_CEILING,
  MANDATORY_PREBID_CONFERENCE_FLOOR,
} from "./procurementThresholds.js";

// ── HYBRID STATUTORY RAG ENGINE (RA 12009 IRR + RA 7160 LGC + RA 10173) ──────
// Stores verified statutory chunks and optional Gemini embeddings inside MySQL
// (zero external vector DB required on AWS). Combines normalized lexical TF-IDF
// + Taglish/Filipino domain synonyms + exact section-number boosting with
// floor-shifted cosine vector similarity when embeddings are available, and
// degrades cleanly to pure lexical retrieval offline or if embeddings time out.

export const MIN_GROUNDING_SCORE = 0.22;
const DEFAULT_EMBEDDING_MODEL = "gemini-embedding-2";
const DEFAULT_EMBEDDING_TIMEOUT_MS = 8_000;

const CORPUS_URL = new URL("../data/ra12009PolicyCorpus.json", import.meta.url);

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "before", "by", "can", "could",
  "do", "does", "for", "from", "has", "have", "how", "if", "in", "into", "is",
  "it", "its", "may", "must", "no", "not", "of", "on", "or", "our", "should",
  "shall", "that", "the", "their", "them", "there", "these", "this", "to",
  "under", "was", "we", "what", "when", "where", "which", "who", "why", "will",
  "with", "would", "you", "your", "about", "after", "all", "any", "only",
  // Common Filipino function words so Taglish queries focus on domain terms
  "ang", "mga", "ng", "nang", "sa", "ba", "po", "na", "at", "ay", "kung",
  "para", "paano", "ano", "sino", "kailan", "saan", "bakit", "pwede", "puede",
  "maaari", "namin", "natin", "kami", "tayo", "ito", "iyan", "iyon", "yung",
]);

// Lightweight Filipino / Taglish procurement & LGU fiscal term normalization so
// Taglish queries retrieve accurately even when falling back to lexical mode.
const FILIPINO_SYNONYM_MAP = {
  hati: ["splitting", "split"],
  hatiin: ["splitting", "split"],
  paghahati: ["splitting"],
  pondo: ["fund", "appropriation", "budget"],
  pundo: ["fund", "appropriation", "budget"],
  badyet: ["budget", "appropriation"],
  babalik: ["reversion", "unexpended"],
  rebersyon: ["reversion"],
  alkalde: ["mayor", "hope"],
  punong: ["mayor", "hope"],
  konseho: ["sanggunian", "ordinance"],
  ordinansa: ["ordinance", "appropriation"],
  resolusyon: ["resolution", "sanggunian"],
  kontrata: ["contract"],
  kasunduan: ["contract"],
  bayad: ["payment", "disbursement"],
  pagbabayad: ["payment", "disbursement"],
  buwis: ["tax", "withholding", "ewt", "vat"],
  multa: ["liquidated", "damage", "penalty"],
  naantala: ["delay", "liquidated", "damage"],
  antala: ["delay", "liquidated"],
  protesta: ["protest", "reconsideration"],
  reklamo: ["protest", "reconsideration"],
  subasta: ["bidding", "competitive"],
  suplayer: ["supplier", "vendor", "bidder"],
  kontratista: ["contractor", "vendor", "bidder"],
  kailangan: ["mandatory", "required"],
  kinakailangan: ["mandatory", "required"],
  kalamidad: ["calamity", "emergency"],
  emerhensiya: ["emergency"],
  selyado: ["sealed", "envelope"],
  sobre: ["envelope", "sealed"],
  bigo: ["failed", "failure"],
  nabigo: ["failed", "failure"],
  munisipyo: ["municipality", "lgu"],
  munisipalidad: ["municipality", "lgu"],
  barangay: ["barangay", "lgu"],
  lalawigan: ["province", "lgu"],
  lungsod: ["city", "lgu"],
  tesorero: ["treasurer"],
  akawntant: ["accountant"],
  tagasuri: ["auditor", "coa"],
  publikasyon: ["posting", "philgeps"],
  karagdagan: ["supplemental", "variation"],
};

let cachedCorpus = null;

export const computeChunkHash = (chunk) =>
  crypto
    .createHash("sha256")
    .update(
      JSON.stringify([
        chunk.law ?? "",
        chunk.sectionRef ?? "",
        chunk.title ?? "",
        chunk.topicTags ?? [],
        chunk.content ?? "",
      ])
    )
    .digest("hex");

export const loadStatutoryCorpus = () => {
  if (!cachedCorpus) {
    const raw = JSON.parse(fs.readFileSync(CORPUS_URL, "utf8"));
    cachedCorpus = raw.map((item) => ({
      ...item,
      topicTags: Array.isArray(item.topicTags) ? item.topicTags : [],
      contentHash: computeChunkHash(item),
    }));
  }
  return cachedCorpus;
};

export const getCorpusFingerprint = (chunks = []) => {
  const list = Array.isArray(chunks) && chunks.length > 0 ? chunks : loadStatutoryCorpus();
  const keys = list
    .map((c) => `${c.chunkKey}:${c.contentHash ?? computeChunkHash(c)}`)
    .sort();
  return crypto.createHash("sha256").update(keys.join("|")).digest("hex").slice(0, 16);
};

const normalizeToken = (word) => {
  let token = word.toLowerCase();
  if (token.length > 5 && token.endsWith("ing")) token = token.slice(0, -3);
  else if (token.length > 4 && token.endsWith("ies")) token = `${token.slice(0, -3)}y`;
  else if (token.length > 4 && token.endsWith("ed")) token = token.slice(0, -2);
  else if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) token = token.slice(0, -1);
  return token;
};

export const tokenize = (text, { expandFilipino = false } = {}) => {
  const cleaned = String(text ?? "")
    .toLowerCase()
    .replace(/₱/g, " php ")
    .replace(/(\d),(\d{3})/g, "$1$2")
    .replace(/[^a-z0-9.]+/g, " ");

  const tokens = [];
  for (const raw of cleaned.split(/\s+/)) {
    const trimmed = raw.replace(/^\.+|\.+$/g, "");
    if (!trimmed || trimmed.length < 2 || STOP_WORDS.has(trimmed)) continue;
    const expanded = expandFilipino ? FILIPINO_SYNONYM_MAP[trimmed] : null;
    if (expanded) {
      for (const syn of expanded) tokens.push(normalizeToken(syn));
    } else {
      tokens.push(normalizeToken(trimmed));
    }
  }
  return tokens;
};

const extractSectionNumbers = (text) => {
  const matches = String(text ?? "").match(/\b\d{1,5}(?:\.\d+)*(?:\([a-z0-9]+\))?\b/gi) ?? [];
  return new Set(matches.map((m) => m.toLowerCase()));
};

export const cosineSimilarity = (vecA, vecB) => {
  if (!Array.isArray(vecA) || !Array.isArray(vecB) || vecA.length === 0 || vecA.length !== vecB.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < vecA.length; i += 1) {
    const a = Number(vecA[i]);
    const b = Number(vecB[i]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
};

const scoreChunkLexically = (queryTokens, querySections, queryLower, chunk, idf, unknownTermIdf) => {
  if (queryTokens.length === 0 && querySections.size === 0) return 0;

  const titleTokens = new Set(tokenize(`${chunk.title} ${chunk.sectionRef} ${chunk.law}`));
  const tagText = (chunk.topicTags ?? []).join(" ").toLowerCase();
  const tagTokens = new Set(tokenize(tagText));
  const bodyTokens = new Set(tokenize(chunk.content));
  const chunkSections = extractSectionNumbers(`${chunk.sectionRef} ${chunk.law} ${chunk.content}`);

  // Ignore bare calendar years (e.g. "2024") as standalone topical matches so
  // unrelated trivia mentioning a year cannot spuriously match RA 12009 text.
  const substantiveTokens = [...new Set(queryTokens)].filter((t) => !/^20[12]\d$/.test(t));
  let matchedWeight = 0;
  let totalWeight = 0;
  let matchedTerms = 0;

  for (const token of substantiveTokens) {
    const weight = idf.get(token) ?? unknownTermIdf;
    totalWeight += weight;
    if (titleTokens.has(token) || tagTokens.has(token)) {
      matchedWeight += weight * 1.15;
      matchedTerms += 1;
    } else if (bodyTokens.has(token)) {
      matchedWeight += weight * 0.85;
      matchedTerms += 1;
    }
  }

  let score = totalWeight > 0 ? Math.min(1, matchedWeight / totalWeight) : 0;

  // Exact topic tag phrase boost (e.g., "pre-bid", "early procurement", "small value procurement")
  let phraseHits = 0;
  for (const tag of chunk.topicTags ?? []) {
    const normalizedTag = String(tag).toLowerCase().trim();
    if (normalizedTag.length >= 3 && queryLower.includes(normalizedTag)) {
      phraseHits += 1;
    }
  }
  if (phraseHits > 0) {
    score = Math.min(1, score + Math.min(0.28, phraseHits * 0.14));
  }

  // Exact statutory section number boost (e.g., "51.1", "34.2", "344", "322")
  let sectionHits = 0;
  for (const sec of querySections) {
    if (sec.length >= 2 && chunkSections.has(sec)) {
      if (!/^20[12]\d$/.test(sec)) sectionHits += 1;
    }
  }
  if (sectionHits > 0) {
    score = Math.min(1, score + Math.min(0.35, sectionHits * 0.25));
  }

  // Single accidental English word overlap (e.g., "finals" -> "final") with no
  // domain phrase or section match must not cross the grounding threshold.
  if (substantiveTokens.length >= 3 && matchedTerms <= 1 && phraseHits === 0 && sectionHits === 0) {
    score = Math.min(score, 0.15);
  }

  return Number(score.toFixed(4));
};

export const rankPolicyChunks = (
  query,
  chunks,
  { queryEmbedding = null, topK = 5, minChunkScore = 0 } = {}
) => {
  const list = (chunks ?? []).map((c) => (typeof c.get === "function" ? c.get({ plain: true }) : c));
  if (list.length === 0) return { chunks: [], topScore: 0, retrievalMode: "lexical" };

  const queryLower = String(query ?? "").toLowerCase();
  const queryTokens = tokenize(query, { expandFilipino: true });
  const querySections = extractSectionNumbers(query);

  // Compute corpus IDF so rare domain terms carry higher weight, and unseen
  // out-of-domain terms receive max IDF so off-topic queries score low.
  const docFreq = new Map();
  for (const chunk of list) {
    const terms = new Set(
      tokenize(`${chunk.title} ${chunk.sectionRef} ${(chunk.topicTags ?? []).join(" ")} ${chunk.content}`)
    );
    for (const term of terms) {
      docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
  }
  const idf = new Map();
  for (const [term, df] of docFreq) {
    idf.set(term, Math.log((list.length + 1) / (df + 0.5)) + 1);
  }
  const unknownTermIdf = Math.log(list.length + 1) + 1;

  let usedVector = false;
  const preliminary = list.map((chunk) => {
    const lexicalScore = scoreChunkLexically(queryTokens, querySections, queryLower, chunk, idf, unknownTermIdf);
    let vectorScore = null;

    if (
      Array.isArray(queryEmbedding) &&
      Array.isArray(chunk.embeddingVector) &&
      chunk.embeddingVector.length === queryEmbedding.length
    ) {
      usedVector = true;
      const rawCosine = Math.max(0, cosineSimilarity(queryEmbedding, chunk.embeddingVector));
      // Modern text embeddings exhibit a ~0.40-0.52 baseline cosine even for
      // completely unrelated sentences. Floor-shifting at 0.52 prevents off-topic
      // trivia from crossing MIN_GROUNDING_SCORE while preserving strong semantic
      // matches (0.70-0.95) for paraphrased & Taglish procurement questions.
      vectorScore = Number(Math.max(0, (rawCosine - 0.52) / 0.48).toFixed(4));
    }

    return { chunk, lexicalScore, vectorScore };
  });

  // Compute Reciprocal Rank Fusion (RRF, k=60) ranks across lexical and semantic lists
  const RRF_K = 60;
  const lexSorted = [...preliminary].sort((a, b) => b.lexicalScore - a.lexicalScore);
  const lexRankByKey = new Map(lexSorted.map((item, idx) => [item.chunk.chunkKey, idx + 1]));
  const vecRankByKey = new Map();
  if (usedVector) {
    const vecSorted = [...preliminary].sort((a, b) => (b.vectorScore ?? 0) - (a.vectorScore ?? 0));
    vecSorted.forEach((item, idx) => vecRankByKey.set(item.chunk.chunkKey, idx + 1));
  }
  const maxRrf = usedVector ? 2 / (RRF_K + 1) : 1 / (RRF_K + 1);

  const scored = preliminary.map(({ chunk, lexicalScore, vectorScore }) => {
    const lexRank = lexRankByKey.get(chunk.chunkKey) ?? list.length;
    const vecRank = usedVector ? (vecRankByKey.get(chunk.chunkKey) ?? list.length) : null;
    const rrfRaw =
      (lexicalScore > 0 ? 1 / (RRF_K + lexRank) : 0) +
      (usedVector && (vectorScore ?? 0) > 0 ? 1 / (RRF_K + vecRank) : 0);
    const rrfScore = Number(Math.min(1, rrfRaw / maxRrf).toFixed(4));

    let finalScore = lexicalScore;
    if (usedVector && vectorScore !== null) {
      const baseScore = Math.max(lexicalScore, 0.62 * vectorScore + 0.38 * lexicalScore);
      // Apply bounded RRF agreement boost only when both lexical and vector match meaningfully
      finalScore =
        lexicalScore >= 0.12 && vectorScore >= 0.12
          ? Number(Math.min(1, baseScore * 0.86 + rrfScore * 0.22).toFixed(4))
          : Number(baseScore.toFixed(4));
    }

    return {
      chunkKey: chunk.chunkKey,
      law: chunk.law,
      sectionRef: chunk.sectionRef,
      title: chunk.title,
      topicTags: chunk.topicTags ?? [],
      content: chunk.content,
      contentHash: chunk.contentHash ?? null,
      sourceReference: chunk.sourceReference ?? null,
      lexicalScore,
      vectorScore,
      lexRank,
      vecRank,
      rrfScore,
      score: finalScore,
    };
  });

  scored.sort((a, b) => b.score - a.score || b.rrfScore - a.rrfScore || b.lexicalScore - a.lexicalScore);
  const sliced = scored.slice(0, topK);
  const filtered =
    minChunkScore > 0
      ? sliced.filter((item, idx) => idx === 0 || item.score >= minChunkScore)
      : sliced;

  return {
    chunks: filtered,
    topScore: sliced[0]?.score ?? 0,
    retrievalMode: usedVector ? "hybrid" : "lexical",
    fusionMethod: usedVector ? "rrf+weighted" : "lexical-tfidf",
  };
};

/**
 * Dynamically builds non-sensitive runtime policy chunks reflecting this LGU's
 * current income class thresholds and active Market Scoping gate configuration.
 */
export const buildDynamicPolicyContextChunks = ({ lgu = null, marketScopingPolicy = null } = {}) => {
  const safeLgu = lgu && typeof lgu === "object" ? lgu : {};
  const lguType = safeLgu.lguType ?? "municipality";
  const incomeClass = safeLgu.incomeClass ?? "1st";
  const svpCeiling = svpCeilingFor({ lguType, incomeClass, applicableLimits: safeLgu.applicableLimits });
  const chunks = [
    {
      chunkKey: "dynamic.lgu.thresholds",
      law: "RA 12009 IRR (LGU Active Configuration)",
      sectionRef: "IRR Sec. 34.2 / Sec. 32.1 / Sec. 51.1",
      title: `Active LGU Procurement Thresholds (${incomeClass} Class ${lguType})`,
      topicTags: ["svp", "ceiling", "threshold", "direct acquisition", "pre-bid", "lgu", "mode"],
      content: `This municipality is configured as a ${incomeClass} class ${lguType}. Active statutory thresholds: Direct Acquisition ceiling is ₱${DIRECT_ACQUISITION_CEILING.toLocaleString("en-PH")} (IRR Sec. 32.1), for non-CSE, unavailable CSE or qualifying general services from reputable sources, never infrastructure or consulting. SVP requires three distinct qualifying invitations, one quotation permits evaluation, and posting above PHP 200,000 requires external evidence (Sec. 34.3). Small Value Procurement (SVP) ceiling is ₱${svpCeiling.toLocaleString("en-PH")} (IRR Sec. 34.2); Mandatory Pre-Bid Conference floor for competitive selection is ₱${MANDATORY_PREBID_CONFERENCE_FLOOR.toLocaleString("en-PH")} (IRR Sec. 51.1).`,
      sourceReference: "ProcureNance Active LGU Profile",
    },
  ];
  if (marketScopingPolicy && typeof marketScopingPolicy === "object") {
    chunks.push({
      chunkKey: "dynamic.marketScoping.gate",
      law: "RA 12009 Sec. 10 / GPPB Res. No. 03-2025",
      sectionRef: "IRR Sec. 10.4 (LGU Gate Policy)",
      title: "Active Municipal Market Scoping Gate Policy",
      topicTags: ["market scoping", "gate", "ppmp", "app", "threshold", "canvass", "rfi", "abc"],
      content: `PPMP submission requires a current verified or completed checklist even when a BAC price is used. Market Scoping is a preliminary planning control (IRR Sec. 10.4); there is no hardcoded 3-quotation universal block where market limitations are documented.`,
      sourceReference: "ProcureNance Market Scoping Policy",
    });
  }
  return chunks;
};

export const embedTextWithGemini = async (
  text,
  { aiClient = null, env = process.env, timeoutMs = null } = {}
) => {
  const apiKey = (env.GEMINI_API_KEY ?? "").trim();
  const enabled = String(env.GEMINI_ENABLED ?? "true").toLowerCase() !== "false";
  if (!aiClient && (!enabled || !apiKey)) return null;

  const client = aiClient ?? new GoogleGenAI({ apiKey });
  const model = (env.GEMINI_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL).trim();
  const effectiveTimeout = Math.max(
    1500,
    Number(timeoutMs ?? env.GEMINI_EMBEDDING_TIMEOUT_MS ?? DEFAULT_EMBEDDING_TIMEOUT_MS)
  );

  const controller = new AbortController();
  let timer;
  try {
    const response = await Promise.race([
      client.models.embedContent({
        model,
        contents: String(text ?? "").slice(0, 4000),
        config: { abortSignal: controller.signal },
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error(`Embedding request timed out after ${effectiveTimeout}ms`));
        }, effectiveTimeout);
      }),
    ]);

    const vector =
      response?.embeddings?.[0]?.values ??
      response?.embedding?.values ??
      null;

    return Array.isArray(vector) && vector.length > 0 ? vector : null;
  } finally {
    clearTimeout(timer);
  }
};

export const upsertStatutoryCorpus = async ({
  generateEmbeddings = false,
  aiClient = null,
  env = process.env,
} = {}) => {
  const corpus = loadStatutoryCorpus();
  const embeddingModel = (env.GEMINI_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL).trim();
  const canEmbed = Boolean(
    generateEmbeddings &&
      (aiClient || (String(env.GEMINI_ENABLED ?? "true").toLowerCase() !== "false" && (env.GEMINI_API_KEY ?? "").trim()))
  );

  let created = 0;
  let updated = 0;
  let embedded = 0;
  let skippedEmbedding = 0;
  const activeKeys = [];

  for (const item of corpus) {
    activeKeys.push(item.chunkKey);
    const existing = await PolicyKnowledgeChunk.findOne({ where: { chunkKey: item.chunkKey } });
    const needsEmbedding =
      canEmbed &&
      (!existing ||
        existing.contentHash !== item.contentHash ||
        existing.embeddingModel !== embeddingModel ||
        !Array.isArray(existing.embeddingVector) ||
        existing.embeddingVector.length === 0);

    const matchingEmbedding = existing?.contentHash === item.contentHash && existing.embeddingModel === embeddingModel;
    let embeddingVector = matchingEmbedding ? existing.embeddingVector : null;
    let storedModel = matchingEmbedding ? existing.embeddingModel : null;

    if (needsEmbedding) {
      const embedInput = `${item.law} | ${item.sectionRef} | ${item.title}\n${item.content}\nTopics: ${item.topicTags.join(", ")}`;
      const vector = await embedTextWithGemini(embedInput, { aiClient, env, timeoutMs: 15_000 });
      if (vector) {
        embeddingVector = vector;
        storedModel = embeddingModel;
        embedded += 1;
      }
    } else if (!canEmbed && (!embeddingVector || embeddingVector.length === 0)) {
      skippedEmbedding += 1;
    }

    if (!existing) {
      await PolicyKnowledgeChunk.create({
        chunkKey: item.chunkKey,
        law: item.law,
        sectionRef: item.sectionRef,
        title: item.title,
        topicTags: item.topicTags,
        content: item.content,
        contentHash: item.contentHash,
        embeddingModel: storedModel,
        embeddingVector,
        sourceReference: item.sourceReference ?? null,
        isActive: true,
      });
      created += 1;
    } else if (existing.contentHash !== item.contentHash || !existing.isActive || needsEmbedding) {
      await existing.update({
        law: item.law,
        sectionRef: item.sectionRef,
        title: item.title,
        topicTags: item.topicTags,
        content: item.content,
        contentHash: item.contentHash,
        embeddingModel: storedModel,
        embeddingVector,
        sourceReference: item.sourceReference ?? null,
        isActive: true,
      });
      updated += 1;
    }
  }

  // Deactivate any previously indexed chunks no longer present in the verified corpus
  let deactivated = 0;
  if (activeKeys.length > 0) {
    const [affected] = await PolicyKnowledgeChunk.update(
      { isActive: false },
      { where: { isActive: true, chunkKey: { [Op.notIn]: activeKeys } } }
    );
    deactivated = Number(affected ?? 0);
  }

  return {
    total: corpus.length,
    created,
    updated,
    deactivated,
    embedded,
    skippedEmbedding,
    embeddingModel: canEmbed ? embeddingModel : null,
  };
};

export const loadActivePolicyChunks = async () => {
  const corpus = loadStatutoryCorpus();
  try {
    const rows = await PolicyKnowledgeChunk.findAll({
      where: { isActive: true },
      attributes: ["chunkKey", "contentHash", "embeddingModel", "embeddingVector"],
    });
    const model = (process.env.GEMINI_EMBEDDING_MODEL || DEFAULT_EMBEDDING_MODEL).trim();
    const index = new Map(rows.map((row) => [row.chunkKey, row]));
    return corpus.map((chunk) => {
      const row = index.get(chunk.chunkKey);
      if (row?.contentHash !== chunk.contentHash || row.embeddingModel !== model) return chunk;
      return { ...chunk, embeddingVector: row.embeddingVector, embeddingModel: row.embeddingModel };
    });
  } catch {
    // Graceful fallback if migration/seed hasn't run yet
    return corpus;
  }
};

const countChunksByLaw = (list = []) => {
  const counts = new Map();
  for (const row of list) {
    const law = String(row?.law || "Other").trim();
    counts.set(law, (counts.get(law) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([law, count]) => ({ law, count }))
    .sort((a, b) => b.count - a.count || a.law.localeCompare(b.law));
};

export const getPolicyIndexStats = async () => {
  const chunks = await loadActivePolicyChunks();
  const embeddedChunks = chunks.filter(
    (row) => Array.isArray(row.embeddingVector) && row.embeddingVector.length > 0
  ).length;
  return {
    indexedChunks: chunks.length,
    embeddedChunks,
    byLaw: countChunksByLaw(chunks),
    fromDatabase: embeddedChunks > 0,
  };
};
