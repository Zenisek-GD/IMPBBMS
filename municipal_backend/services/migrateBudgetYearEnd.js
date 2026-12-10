import { DataTypes } from "sequelize";
import { Appropriation } from "../models/appropriationModel.js";
import { BudgetControlRequest, ProjectAllocation, BUDGET_CONTROL_KINDS } from "../models/budgetControlModel.js";
import { BudgetYearClosing } from "../models/budgetYearClosingModel.js";
import { sequelize } from "../models/db.js";

export async function migrateBudgetYearEnd() {
  const qi = sequelize.getQueryInterface();
  await BudgetYearClosing.sync();
  for (const [model, column, type] of [
    [Appropriation, "originalAmount", DataTypes.DECIMAL(15, 2)],
    [ProjectAllocation, "originalAmount", DataTypes.DECIMAL(15, 2)],
    [BudgetControlRequest, "reversionId", DataTypes.INTEGER],
  ]) {
    const table = model.getTableName();
    if (!(await qi.describeTable(table))[column]) await qi.addColumn(table, column, { type, allowNull: true });
  }
  const table = BudgetControlRequest.getTableName();
  const kind = (await qi.describeTable(table)).kind;
  if (BUDGET_CONTROL_KINDS.some((value) => !kind.type.toLowerCase().includes(`'${value.toLowerCase()}'`))) {
    await qi.changeColumn(table, "kind", { type: DataTypes.ENUM(...BUDGET_CONTROL_KINDS), allowNull: false });
  }

  return sequelize.transaction(async (transaction) => {
    const options = { transaction, lock: transaction.LOCK.UPDATE };
    const [lines, allocations] = await Promise.all([
      Appropriation.findAll({ where: { originalAmount: null }, ...options }),
      ProjectAllocation.findAll({ where: { originalAmount: null }, ...options }),
    ]);
    if (!lines.length && !allocations.length) return { appropriations: 0, allocations: 0 };
    const history = await BudgetControlRequest.findAll({ where: { status: "approved" }, order: [["approvedAt", "ASC"], ["id", "ASC"]], transaction });
    const originalLines = new Map();
    const originalAllocations = new Map();
    const remember = (map, id, value) => {
      if (id && value != null && !map.has(id)) map.set(id, value);
    };
    for (const row of history) {
      const before = row.beforeBalances;
      for (const line of [before?.appropriation, before?.sourceAppropriation, before?.destinationAppropriation]) {
        remember(originalLines, line?.id ?? line?.appropriationId, line?.amount);
      }
      if (row.kind === "allocation") remember(originalAllocations, row.sourceProjectId, row.afterBalances?.allocation?.amount ?? row.amount);
      if (row.kind === "transfer" || row.kind === "closeout") {
        remember(originalAllocations, row.sourceProjectId, (before?.source ?? before?.project)?.allocated);
        remember(originalAllocations, row.destinationProjectId, before?.destination?.allocated);
      }
    }
    const enacted = lines.filter((row) => row.status !== "draft");
    for (const row of enacted) await row.update({ originalAmount: originalLines.get(row.id) ?? row.amount }, { transaction, silent: true });
    for (const row of allocations) await row.update({ originalAmount: originalAllocations.get(row.appEntryId) ?? row.amount }, { transaction, silent: true });
    return { appropriations: enacted.length, allocations: allocations.length };
  });
}
