import { DataTypes } from "sequelize";
import { sequelize } from "../models/db.js";
import { AppEntry } from "../models/appEntryModel.js";
import { BudgetProposalLine } from "../models/budgetPreparationModel.js";
import { SystemSetting } from "../models/systemSettingModel.js";
import { withAuditTransaction } from "./auditLog.js";

export const PROPOSALS_TO_PROCUREMENT_MIGRATION_KEY = "migration.proposalsToProcurement.v1";

/**
 * Idempotently adds `AppEntries.budgetProposalLineId` (and its FK/index) before
 * or after `sequelize.sync()` so existing databases gain Budget Proposal -> PPMP
 * traceability without dropping or recreating tables.
 */
export const ensureProposalsToProcurementColumns = async ({
  queryInterface = sequelize.getQueryInterface(),
} = {}) => {
  const tables = new Set(
    (await queryInterface.showAllTables()).map((entry) =>
      String(typeof entry === "string" ? entry : entry.tableName).toLowerCase()
    )
  );

  const appTable = String(AppEntry.getTableName());
  const propLineTable = String(BudgetProposalLine.getTableName());
  if (!tables.has(appTable.toLowerCase()) || !tables.has(propLineTable.toLowerCase())) {
    return { added: [], reason: "tableMissing" };
  }

  const added = [];
  const appCols = await queryInterface.describeTable(appTable);
  const existingColKey = Object.keys(appCols).find(
    (key) => key.toLowerCase() === "budgetproposallineid"
  );

  if (!existingColKey) {
    await queryInterface.addColumn(appTable, "budgetProposalLineId", {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: propLineTable, key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    });
    added.push(`${appTable}.budgetProposalLineId`);
  }

  try {
    const indexes = await queryInterface.showIndex(appTable);
    const hasPropLineIdx = indexes.some(
      (idx) =>
        idx.name === "idx_appentries_budget_proposal_line" ||
        (idx.fields ?? []).some(
          (f) => String(f.attribute ?? f.columnName ?? "").toLowerCase() === "budgetproposallineid"
        )
    );
    if (!hasPropLineIdx) {
      await queryInterface.addIndex(appTable, ["budgetProposalLineId"], {
        name: "idx_appentries_budget_proposal_line",
      });
    }
  } catch {
    // Some SQLite/test queryInterfaces omit showIndex or already created the index above.
  }

  return { added, reason: added.length ? "added" : "alreadyPresent" };
};

/**
 * Full Function 3 additive migration: ensures proposal-line FK columns exist
 * on AppEntries and records the one-time migration marker safely.
 */
export const migrateProposalsToProcurement = async () => {
  const { added } = await ensureProposalsToProcurementColumns();

  await withAuditTransaction(async (transaction, audit) => {
    const [marker] = await SystemSetting.findOrCreate({
      where: { key: PROPOSALS_TO_PROCUREMENT_MIGRATION_KEY },
      defaults: {
        value: "pending",
        description: "Function 3 Proposals-to-Procurement & PPMP/APP link migration",
      },
      transaction,
    });
    await marker.reload({ transaction, lock: transaction.LOCK.UPDATE });
    if (marker.value === "complete") return;

    await marker.update({ value: "complete" }, { transaction });
    await audit({
      actionType: "system.migration.applied",
      entityRef: "systemSetting",
      entityId: marker.id,
      summary: "Proposals-to-Procurement schema link migration completed.",
      beforeState: null,
      afterState: { key: PROPOSALS_TO_PROCUREMENT_MIGRATION_KEY, added },
    });
  });

  return { added };
};
