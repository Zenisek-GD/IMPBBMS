import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";

// One official annual review per appropriation and closing year. In-year
// savings reversions also enter this register, with a unique posting request.
export const BudgetYearClosing = sequelize.define("BudgetYearClosing", {
  annualKey: { type: DataTypes.STRING(32), allowNull: true, unique: true },
  requestId: { type: DataTypes.INTEGER, allowNull: false, unique: true },
  appropriationId: { type: DataTypes.INTEGER, allowNull: false },
  fiscalYear: { type: DataTypes.INTEGER, allowNull: false },
  effectiveDate: { type: DataTypes.DATEONLY, allowNull: false },
  treatment: { type: DataTypes.STRING(32), allowNull: false },
  fund: { type: DataTypes.STRING(32), allowNull: false },
  revertedAmount: { type: DataTypes.DECIMAL(15, 2), allowNull: false, defaultValue: 0 },
  snapshot: { type: DataTypes.JSON, allowNull: false },
}, { indexes: [{ fields: ["fiscalYear", "fund"] }, { fields: ["appropriationId"] }] });
