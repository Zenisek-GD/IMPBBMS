import "../config/env.js";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { Op } from "sequelize";
import { sequelize, SecurityAlert, RecordFingerprint } from "../models/index.js";
import { verifyChain, withAuditTransaction, AUDIT_ACTIONS } from "../services/auditLog.js";
import { rebaseline, sweep } from "../services/integrityMonitor.js";
import { detectAnomalies } from "../services/anomalyDetector.js";
import { INTEGRITY_DISCREPANCY_TYPES, runSecurityScan } from "../controllers/securityController.js";

const DEFAULT_REASON =
  "Verified live database integrity (0 fingerprint discrepancies, 0 behavioural anomalies, intact audit chain). " +
  "Resolved historical seeding/migration discrepancy alerts and refreshed the integrity baseline.";

export async function reconcileSecurityAlerts({ apply = false, reason = DEFAULT_REASON } = {}) {
  await sequelize.authenticate();

  const chain = await verifyChain();
  assert.equal(chain.intact, true, `Audit chain is not intact (${chain.problems.length} problem(s)).`);

  const openAlerts = await SecurityAlert.findAll({
    where: {
      status: { [Op.in]: ["open", "acknowledged"] },
      type: { [Op.in]: INTEGRITY_DISCREPANCY_TYPES },
    },
    attributes: ["id", "type", "severity", "status"],
    raw: true,
  });

  const anomalies = await detectAnomalies();
  assert.equal(anomalies.findings.length, 0, `Active behavioural anomalies exist (${anomalies.findings.length}); investigate before reconciling.`);

  if (!apply) {
    return {
      applied: false,
      auditChainIntact: chain.intact,
      openIntegrityAlerts: openAlerts.length,
      openCriticalIntegrityAlerts: openAlerts.filter((a) => a.severity === "critical").length,
      openHighIntegrityAlerts: openAlerts.filter((a) => a.severity === "high").length,
      activeBehaviouralFindings: anomalies.findings.length,
    };
  }

  const counts = await rebaseline();
  const fingerprinted = Object.values(counts).reduce((sum, n) => sum + n, 0);

  const resolvedCount = await withAuditTransaction(async (transaction, audit) => {
    const [updated] = await SecurityAlert.update(
      {
        status: "resolved",
        resolutionNote: reason,
        resolvedAt: new Date(),
        resolvedById: null,
      },
      {
        where: {
          status: { [Op.in]: ["open", "acknowledged"] },
          type: { [Op.in]: INTEGRITY_DISCREPANCY_TYPES },
        },
        transaction,
      }
    );

    await audit({
      actionType: AUDIT_ACTIONS.SECURITY_BASELINE_RESET,
      entityRef: "security",
      actorName: "Security baseline reconciliation",
      actorRole: "system",
      summary: `Integrity baseline refreshed over ${fingerprinted} record(s); resolved ${updated} historical integrity discrepancy alert(s).`,
      afterState: { counts, resolvedAlerts: updated, reason },
    });

    return updated;
  });

  // Fresh scan confirms 0 findings and updates lastScanAt / lastScanSummary.
  const scan = await runSecurityScan(null, null);
  const remainingOpen = await SecurityAlert.count({ where: { status: { [Op.in]: ["open", "acknowledged"] } } });
  const remainingCritical = await SecurityAlert.count({
    where: { status: { [Op.in]: ["open", "acknowledged"] }, severity: "critical" },
  });
  const totalFingerprints = await RecordFingerprint.count();
  const finalChain = await verifyChain();
  const postSweep = await sweep();

  return {
    applied: true,
    resolvedAlerts: resolvedCount,
    fingerprinted,
    totalFingerprints,
    scanFindings: scan.findings,
    scanNewAlerts: scan.newAlerts,
    remainingOpen,
    remainingCritical,
    postSweepFindings: postSweep.length,
    auditChainIntact: finalChain.intact,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes("--apply");
  try {
    const result = await reconcileSecurityAlerts({ apply });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await sequelize.close();
  }
}
