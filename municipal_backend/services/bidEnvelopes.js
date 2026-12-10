import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { workflowError } from "./workflowSupport.js";

export const BID_ENVELOPE_ENTITY = "bidEnvelope";
export const TECHNICAL_ENVELOPE = "technicalBidEnvelope";
export const FINANCIAL_ENVELOPE = "financialBidEnvelope";

export const usesDemoBidEnvelopes = (mode) => mode === "competitiveBidding" &&
  process.env.NODE_ENV !== "production" && process.env.BUDGETPRO_DEMO_BID_ENVELOPES === "true";

export const envelopeOpeningTypes = (bid, rfq, opened, permissions) => {
  const qualified = ["technicalPassed", "financialOpened", "postQualified", "postDisqualified", "awarded", "lost"];
  const reviewers = ["bidding.publish", "bidding.evaluate", "bidding.chairEvaluation", "bidding.technicalInput", "audit.viewAll"];
  if (!opened || !["opened", "evaluated", "awarded"].includes(rfq?.status) ||
      ["submitted", "withdrawn"].includes(bid?.status) || !reviewers.some((grant) => permissions.has(grant))) return [];
  const types = [TECHNICAL_ENVELOPE];
  if (["evaluated", "awarded"].includes(rfq.status) && !bid.financialSealed && qualified.includes(bid.status) &&
      reviewers.filter((grant) => grant !== "bidding.technicalInput").some((grant) => permissions.has(grant))) {
    types.push(FINANCIAL_ENVELOPE);
  }
  return types;
};

export function bidEnvelopeKey() {
  const hex = process.env.BUDGETPRO_DEMO_BID_KEY;
  if (typeof hex !== "string" || !/^[0-9a-f]{64}$/i.test(hex)) {
    throw workflowError("The local bid envelope encryption key is unavailable. Contact your system administrator.", 503);
  }
  return Buffer.from(hex, "hex");
}

const envelopeContext = ({ entityId, docType, checksum }) => Buffer.from(`${entityId}:${docType}:${checksum}`, "utf8");

export function sealBidEnvelope(content, evidence, key) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(envelopeContext(evidence));
  const payload = Buffer.concat([cipher.update(content), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), payload]);
}

export function openBidEnvelope(document) {
  const key = bidEnvelopeKey();
  try {
    const { content } = document;
    const decipher = createDecipheriv("aes-256-gcm", key, content.subarray(0, 12));
    decipher.setAAD(envelopeContext(document));
    decipher.setAuthTag(content.subarray(12, 28));
    return Buffer.concat([decipher.update(content.subarray(28)), decipher.final()]);
  } catch {
    throw workflowError("The stored bid envelope could not be verified.", 409);
  }
}
