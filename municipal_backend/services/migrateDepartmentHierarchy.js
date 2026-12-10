import { DataTypes } from "sequelize";
import { sequelize } from "../models/db.js";
import { Department, DEPARTMENT_UNIT_TYPES } from "../models/departmentModel.js";
import { BudgetProposalLine } from "../models/budgetPreparationModel.js";
import { DivisionAllocation } from "../models/divisionAllocationModel.js";
import { Permission, RolePermission } from "../models/permissionModel.js";
import { Role } from "../models/roleModel.js";
import { SystemSetting } from "../models/systemSettingModel.js";
import { withAuditTransaction } from "./auditLog.js";

const hasIndexOnColumn = (indexes = [], columnName) =>
  indexes.some((idx) =>
    (idx.fields ?? []).some(
      (f) => String(f.attribute ?? f.name ?? "").toLowerCase() === columnName.toLowerCase()
    )
  );

/**
 * Adds new hierarchy columns on pre-existing `departments` and `budgetproposallines`
 * tables before `sequelize.sync()` creates new indexes or child tables.
 */
export const ensureDepartmentHierarchyColumns = async () => {
  const qi = sequelize.getQueryInterface();
  const added = [];
  const tables = new Set(
    (await qi.showAllTables()).map((t) =>
      String(typeof t === "string" ? t : t.tableName).toLowerCase()
    )
  );

  const deptTable = String(Department.getTableName());
  if (tables.has(deptTable.toLowerCase())) {
    const deptDesc = await qi.describeTable(deptTable);
    const enumSql = DEPARTMENT_UNIT_TYPES.map((v) => `'${v}'`).join(", ");

    if (!deptDesc.unitType) {
      await qi.addColumn(deptTable, "unitType", {
        type: DataTypes.ENUM(...DEPARTMENT_UNIT_TYPES),
        allowNull: false,
        defaultValue: "department",
      });
      added.push(`${deptTable}.unitType`);
    } else if (!String(deptDesc.unitType.type).toLowerCase().includes("division")) {
      await sequelize.query(
        `ALTER TABLE \`${deptTable}\` MODIFY COLUMN \`unitType\` ENUM(${enumSql}) NOT NULL DEFAULT 'department'`
      );
    }

    if (!deptDesc.parentDepartmentId) {
      await qi.addColumn(deptTable, "parentDepartmentId", {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: null,
        references: { model: deptTable, key: "id" },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      });
      added.push(`${deptTable}.parentDepartmentId`);
    }

    const deptIndexes = await qi.showIndex(deptTable);
    if (!hasIndexOnColumn(deptIndexes, "parentDepartmentId")) {
      await qi.addIndex(deptTable, ["parentDepartmentId"], { name: "idx_departments_parent" });
    }
    if (!hasIndexOnColumn(deptIndexes, "unitType")) {
      await qi.addIndex(deptTable, ["unitType", "status"], { name: "idx_departments_unit_status" });
    }
  }

  const propLineTable = String(BudgetProposalLine.getTableName());
  if (tables.has(propLineTable.toLowerCase())) {
    const propLineDesc = await qi.describeTable(propLineTable);
    if (!propLineDesc.divisionId) {
      await qi.addColumn(propLineTable, "divisionId", {
        type: DataTypes.INTEGER,
        allowNull: true,
        defaultValue: null,
        references: { model: deptTable, key: "id" },
        onUpdate: "CASCADE",
        onDelete: "RESTRICT",
      });
      added.push(`${propLineTable}.divisionId`);
    }
    const propIndexes = await qi.showIndex(propLineTable);
    if (!hasIndexOnColumn(propIndexes, "divisionId")) {
      await qi.addIndex(propLineTable, ["divisionId"], { name: "idx_budgetproposallines_division" });
    }
  }

  return added;
};

/**
 * Idempotent, additive migration for Function 2 (Department & Division Hierarchy + Budget Allocation).
 */
export const migrateDepartmentHierarchy = async () => {
  const added = await ensureDepartmentHierarchyColumns();
  await DivisionAllocation.sync();

  const permissionsGranted = await withAuditTransaction(async (transaction, audit) => {
    const [marker] = await SystemSetting.findOrCreate({
      where: { key: "migration.departmentHierarchy.v1" },
      defaults: {
        value: "pending",
        description: "Department & Division Budget Allocation permission migration",
      },
      transaction,
    });
    await marker.reload({ transaction, lock: transaction.LOCK.UPDATE });
    if (marker.value === "complete") return 0;

    const [permission] = await Permission.findOrCreate({
      where: { key: "budget.allocateDivisions" },
      defaults: {
        module: "budget",
        description: "Allocate enacted department appropriations across child divisions",
      },
      transaction,
    });

    let granted = 0;
    for (const roleKey of ["headOfOffice", "budgetOfficer"]) {
      const role = await Role.findOne({ where: { key: roleKey }, transaction });
      if (!role) continue;
      const [, created] = await RolePermission.findOrCreate({
        where: { roleId: role.id, permissionId: permission.id },
        transaction,
      });
      if (created) {
        granted += 1;
        await audit({
          actionType: "role.permission.granted",
          entityRef: "role",
          entityId: role.id,
          summary: "budget.allocateDivisions granted by department hierarchy migration.",
          beforeState: { granted: false },
          afterState: { granted: true, permission: "budget.allocateDivisions", source: "departmentHierarchy.v1" },
        });
      }
    }

    await marker.update({ value: "complete" }, { transaction });
    return granted;
  });

  return { added, permissionsGranted };
};
