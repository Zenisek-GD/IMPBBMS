import { Delivery } from "../models/contractModel.js";
import { sequelize } from "../models/db.js";

// Run before model sync, which creates the unique index on the new reference.
export async function migrateSupplyDeliveryColumns(database = sequelize) {
  const qi = database.getQueryInterface();
  const table = Delivery.getTableName();
  if (!await qi.tableExists(table)) return [];
  const columns = await qi.describeTable(table);
  const added = [];
  for (const field of ["fulfillmentType", "deliveryReference", "isPartial"]) {
    if (Object.hasOwn(columns, field)) continue;
    await qi.addColumn(table, field, Delivery.getAttributes()[field]);
    added.push(field);
  }
  return added;
}
