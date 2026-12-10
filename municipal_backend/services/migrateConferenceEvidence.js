import { LiveConferenceSession } from "../models/liveConferenceModel.js";
import { sequelize } from "../models/db.js";

export async function migrateConferenceEvidence(database = sequelize) {
  const query = database.getQueryInterface();
  const table = LiveConferenceSession.getTableName();
  if (!await query.tableExists(table)) return;
  const columns = await query.describeTable(table);
  if (!Object.hasOwn(columns, "recordingEvidence")) {
    await query.addColumn(table, "recordingEvidence", LiveConferenceSession.getAttributes().recordingEvidence);
  }
}
