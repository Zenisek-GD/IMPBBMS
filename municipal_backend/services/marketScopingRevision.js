import {
  sequelize,
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingReview,
  MarketScopingEvidence,
} from "../models/marketScopingModel.js";
import { workflowError } from "./workflowSupport.js";

const REVISION_ELIGIBLE_STATUSES = new Set(["verified", "completed"]);

function stripAutoFields(row, extraOmit = []) {
  const plain = typeof row?.toJSON === "function" ? row.toJSON() : { ...row };
  delete plain.id;
  delete plain.createdAt;
  delete plain.updatedAt;
  for (const key of extraOmit) {
    delete plain[key];
  }
  return plain;
}

/**
 * Pure snapshot builder for full study revision preservation.
 * Clones the study header and every child collection (items, methods, suppliers,
 * observations including exclusions, assessment, risks, evidence links, and review history)
 * with remapped child IDs.
 */
export function buildClonedStudySnapshot(sourceSnapshot, actorId) {
  if (!sourceSnapshot || !sourceSnapshot.study) {
    throw workflowError("Source market scoping study snapshot is required.", 400);
  }
  if (!actorId) {
    throw workflowError("An actor user ID is required to create a study revision.", 400);
  }

  const sourceStudy = sourceSnapshot.study;
  if (sourceStudy.isLatestRevision === false) {
    throw workflowError("Only the latest revision of a market scoping study can be cloned.", 409);
  }
  if (!REVISION_ELIGIBLE_STATUSES.has(sourceStudy.status)) {
    throw workflowError(
      `Only verified or completed studies require a full revision clone (current status: ${sourceStudy.status}).`,
      409
    );
  }

  const nextVersion = Number(sourceStudy.version ?? 1) + 1;
  const originStudyId = sourceStudy.originStudyId ?? sourceStudy.id ?? null;

  const clonedStudy = {
    ...stripAutoFields(sourceStudy),
    version: nextVersion,
    originStudyId,
    previousRevisionId: sourceStudy.id ?? null,
    isLatestRevision: true,
    status: "inProgress",
    updatedById: actorId,
    submittedById: null,
    submittedAt: null,
    verifiedById: null,
    verifiedAt: null,
    completedById: null,
    completedAt: null,
    archivedById: null,
    archivedAt: null,
    validUntil: null,
    returnRemarks: null,
    verificationRemarks: null,
  };

  const items = (sourceSnapshot.items ?? []).map((item) => ({
    sourceId: item.id,
    data: stripAutoFields(item, ["marketScopingId"]),
  }));

  const methods = (sourceSnapshot.methods ?? []).map((method) => ({
    sourceId: method.id,
    data: stripAutoFields(method, ["marketScopingId"]),
  }));

  const suppliers = (sourceSnapshot.suppliers ?? []).map((supplier) => ({
    sourceId: supplier.id,
    data: stripAutoFields(supplier, ["marketScopingId"]),
  }));

  const observations = (sourceSnapshot.observations ?? []).map((obs) => ({
    sourceItemId: obs.marketScopingItemId ?? null,
    sourceMethodId: obs.marketScopingMethodId ?? null,
    sourceSupplierId: obs.marketScopingSupplierId ?? null,
    data: stripAutoFields(obs, [
      "marketScopingId",
      "marketScopingItemId",
      "marketScopingMethodId",
      "marketScopingSupplierId",
    ]),
  }));

  const assessment = sourceSnapshot.assessment
    ? stripAutoFields(sourceSnapshot.assessment, ["marketScopingId"])
    : null;

  const risks = (sourceSnapshot.risks ?? []).map((risk) =>
    stripAutoFields(risk, ["marketScopingId"])
  );

  const evidenceLinks = (sourceSnapshot.evidenceLinks ?? []).map((ev) => ({
    sourceSupplierId: ev.relatedSupplierId ?? null,
    sourceMethodId: ev.relatedMethodId ?? null,
    data: {
      ...stripAutoFields(ev, ["marketScopingId", "relatedSupplierId", "relatedMethodId"]),
      studyVersion: ev.studyVersion ?? sourceStudy.version ?? 1,
      preservedOnRevision: true,
    },
  }));

  const reviews = (sourceSnapshot.reviews ?? []).map((rev) => ({
    ...stripAutoFields(rev, ["marketScopingId"]),
    studyVersion: rev.studyVersion ?? sourceStudy.version ?? 1,
  }));

  return {
    study: clonedStudy,
    items,
    methods,
    suppliers,
    observations,
    assessment,
    risks,
    evidenceLinks,
    reviews,
  };
}

/**
 * Transactional DB clone of a verified/completed MarketScoping study and all its child tables.
 * Preserves the original study row and all its child records untouched (marking only
 * `isLatestRevision: false` on the prior revision) and creates a complete new revision.
 */
export async function cloneMarketScopingRevision(studyId, actorId, { transaction } = {}) {
  const runInTx = async (tx) => {
    const sourceStudy = await MarketScoping.findByPk(studyId, {
      transaction: tx,
      lock: tx.LOCK.UPDATE,
    });
    if (!sourceStudy) {
      throw workflowError("Market scoping study not found.", 404);
    }

    const [items, methods, suppliers, observations, assessment, risks, evidenceLinks, reviews] =
      await Promise.all([
        MarketScopingItem.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingMethod.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingSupplier.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingObservation.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingAssessment.findOne({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingRisk.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingEvidence.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
        MarketScopingReview.findAll({ where: { marketScopingId: studyId }, transaction: tx }),
      ]);

    const snapshot = buildClonedStudySnapshot(
      {
        study: sourceStudy.toJSON(),
        items: items.map((r) => r.toJSON()),
        methods: methods.map((r) => r.toJSON()),
        suppliers: suppliers.map((r) => r.toJSON()),
        observations: observations.map((r) => r.toJSON()),
        assessment: assessment ? assessment.toJSON() : null,
        risks: risks.map((r) => r.toJSON()),
        evidenceLinks: evidenceLinks.map((r) => r.toJSON()),
        reviews: reviews.map((r) => r.toJSON()),
      },
      actorId
    );

    await sourceStudy.update({ isLatestRevision: false }, { transaction: tx });

    const newStudy = await MarketScoping.create(snapshot.study, { transaction: tx });

    const itemMap = new Map();
    for (const item of snapshot.items) {
      const created = await MarketScopingItem.create(
        { ...item.data, marketScopingId: newStudy.id },
        { transaction: tx }
      );
      if (item.sourceId != null) itemMap.set(item.sourceId, created.id);
    }

    const methodMap = new Map();
    for (const method of snapshot.methods) {
      const created = await MarketScopingMethod.create(
        { ...method.data, marketScopingId: newStudy.id },
        { transaction: tx }
      );
      if (method.sourceId != null) methodMap.set(method.sourceId, created.id);
    }

    const supplierMap = new Map();
    for (const supplier of snapshot.suppliers) {
      const created = await MarketScopingSupplier.create(
        { ...supplier.data, marketScopingId: newStudy.id },
        { transaction: tx }
      );
      if (supplier.sourceId != null) supplierMap.set(supplier.sourceId, created.id);
    }

    for (const obs of snapshot.observations) {
      await MarketScopingObservation.create(
        {
          ...obs.data,
          marketScopingId: newStudy.id,
          marketScopingItemId: obs.sourceItemId ? (itemMap.get(obs.sourceItemId) ?? null) : null,
          marketScopingMethodId: obs.sourceMethodId
            ? (methodMap.get(obs.sourceMethodId) ?? null)
            : null,
          marketScopingSupplierId: obs.sourceSupplierId
            ? (supplierMap.get(obs.sourceSupplierId) ?? null)
            : null,
        },
        { transaction: tx }
      );
    }

    if (snapshot.assessment) {
      await MarketScopingAssessment.create(
        { ...snapshot.assessment, marketScopingId: newStudy.id },
        { transaction: tx }
      );
    }

    for (const risk of snapshot.risks) {
      await MarketScopingRisk.create(
        { ...risk, marketScopingId: newStudy.id },
        { transaction: tx }
      );
    }

    for (const ev of snapshot.evidenceLinks) {
      await MarketScopingEvidence.create(
        {
          ...ev.data,
          marketScopingId: newStudy.id,
          relatedSupplierId: ev.sourceSupplierId
            ? (supplierMap.get(ev.sourceSupplierId) ?? null)
            : null,
          relatedMethodId: ev.sourceMethodId ? (methodMap.get(ev.sourceMethodId) ?? null) : null,
        },
        { transaction: tx }
      );
    }

    for (const rev of snapshot.reviews) {
      await MarketScopingReview.create(
        { ...rev, marketScopingId: newStudy.id },
        { transaction: tx }
      );
    }

    return newStudy;
  };

  if (transaction) {
    return runInTx(transaction);
  }
  return sequelize.transaction(runInTx);
}
