import { DataTypes as T } from "sequelize";
import { sequelize } from "./db.js";

const required = (type) => ({ type, allowNull: false });
export const ReferencePrice = sequelize.define(
  "ReferencePrice",
  {
    code: required(T.STRING(50)),
    revision: required(T.INTEGER),
    name: required(T.STRING),
    category: required(T.STRING),
    subcategory: T.STRING,
    specifications: required(T.TEXT),
    unit: required(T.STRING(64)),
    unitPrice: required(T.DECIMAL(15, 2)),
    source: required(T.STRING),
    effective: required(T.DATEONLY),
    validUntil: required(T.DATEONLY),
    evidence: required(T.STRING),
    createdById: required(T.INTEGER),
    status: { type: T.STRING(16), defaultValue: "pending", allowNull: false },
    reviewedById: T.INTEGER,
    reviewedAt: T.DATE,
    remarks: T.STRING,
  },
  { indexes: [{ unique: true, fields: ["code", "revision"] }] },
);

export const ProcurementEvidence = sequelize.define(
  "ProcurementEvidence",
  {
    rfqId: required(T.INTEGER),
    channel: required(T.STRING(24)),
    vendorId: T.INTEGER,
    recipient: T.STRING,
    method: T.STRING,
    eventAt: required(T.DATE),
    reference: required(T.STRING),
    proof: required(T.STRING),
    recordedById: required(T.INTEGER),
    verifiedById: T.INTEGER,
    verifiedAt: T.DATE,
    status: required(T.STRING(16)),
    remarks: T.STRING,
  },
  { indexes: [{ fields: ["rfqId", "channel"] }] },
);
