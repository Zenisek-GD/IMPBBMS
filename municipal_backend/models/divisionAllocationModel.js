import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";
import { Appropriation } from "./appropriationModel.js";
import { Department } from "./departmentModel.js";
import { User } from "./userModel.js";

export const DIVISION_ALLOCATION_STATUSES = ["active", "closed"];

// Enacted budget slices allocated from a Parent Department's Appropriation
// ordinance line down to one of its active child Divisions.
// Municipal ordinance totals remain exclusively on `Appropriation`.
export const DivisionAllocation = sequelize.define(
  "DivisionAllocation",
  {
    appropriationId: { type: DataTypes.INTEGER, allowNull: false },
    divisionId: { type: DataTypes.INTEGER, allowNull: false },
    fiscalYear: { type: DataTypes.INTEGER, allowNull: false },
    amount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: "0.00" },
    status: {
      type: DataTypes.ENUM(...DIVISION_ALLOCATION_STATUSES),
      allowNull: false,
      defaultValue: "active",
    },
    remarks: { type: DataTypes.TEXT, allowNull: true },
    allocatedById: { type: DataTypes.INTEGER, allowNull: false },
    updatedById: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    indexes: [
      { unique: true, fields: ["appropriationId", "divisionId"], name: "uq_div_alloc_appr_div" },
      { fields: ["divisionId", "fiscalYear", "status"], name: "idx_div_alloc_lookup" },
    ],
  }
);

DivisionAllocation.belongsTo(Appropriation, { as: "appropriation", foreignKey: "appropriationId" });
Appropriation.hasMany(DivisionAllocation, {
  as: "divisionAllocations",
  foreignKey: "appropriationId",
});

DivisionAllocation.belongsTo(Department, { as: "division", foreignKey: "divisionId" });
Department.hasMany(DivisionAllocation, { as: "divisionAllocations", foreignKey: "divisionId" });

DivisionAllocation.belongsTo(User, { as: "allocatedBy", foreignKey: "allocatedById" });
DivisionAllocation.belongsTo(User, { as: "updatedBy", foreignKey: "updatedById" });

export { sequelize };
