import { sequelize } from "../models/db.js";
import { Vendor } from "../models/vendorModel.js";

export async function migrateVendorPhilgepsMembership(database = sequelize) {
  const query = database.getQueryInterface();
  const table = Vendor.getTableName();
  if (!await query.tableExists(table)) return;
  const columns = await query.describeTable(table);
  if (!Object.hasOwn(columns, "philgepsMembership")) {
    await query.addColumn(table, "philgepsMembership", Vendor.getAttributes().philgepsMembership);
  }
}
