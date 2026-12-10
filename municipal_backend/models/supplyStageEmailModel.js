import { DataTypes } from "sequelize";
import { sequelize } from "./db.js";
import { Delivery } from "./contractModel.js";

// The source workflow remains on the delivery, invoice and voucher. This table
// records delivery of an alert to one recipient for one stage interval.
export const SupplyStageEmail = sequelize.define("SupplyStageEmail", {
  id: { type: DataTypes.STRING(64), primaryKey: true },
  recipientId: { type: DataTypes.INTEGER, allowNull: false },
  stageKey: { type: DataTypes.STRING(100), allowNull: false },
  intervalNumber: { type: DataTypes.INTEGER, allowNull: false },
  state: {
    type: DataTypes.ENUM("queued", "sending", "retry", "sent", "failed", "uncertain", "cancelled"),
    allowNull: false,
    defaultValue: "queued",
  },
  attempts: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  nextAttemptAt: { type: DataTypes.DATE, allowNull: false },
  claimedAt: { type: DataTypes.DATE, allowNull: true },
  sentAt: { type: DataTypes.DATE, allowNull: true },
  resolvedAt: { type: DataTypes.DATE, allowNull: true },
  failureCode: { type: DataTypes.STRING(64), allowNull: true },
}, { indexes: [{ fields: ["state", "nextAttemptAt"] }, { fields: ["deliveryId", "resolvedAt"] }] });

SupplyStageEmail.belongsTo(Delivery, { foreignKey: { name: "deliveryId", allowNull: false }, onDelete: "CASCADE" });
