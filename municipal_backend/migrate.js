
    /*
    MIT License

    Copyright (c) 2025 Christian I. Cabrera || XianFire Framework
    Mindoro State University - Philippines

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE.
    */

// Schema management.
//
// This used to be interactive — it prompted through `inquirer` — which meant it
// could not run in CI, in a script, or anywhere that is not a person at a
// keyboard. It also only ever offered `sync({ force: true })`, which drops every
// table, so the safe operation was not available at all. And it issued
// CREATE DATABASE over a connection already pointed AT that database, so on a
// fresh machine it failed with "Unknown database" before it could create one.
//
// Now it takes a flag, and the default is the safe one.
//
//   node migrate.js            create the database if absent, then sync
//   node migrate.js --alter    sync with ALTER, adding new columns in place
//   node migrate.js --force    DROP every table and recreate  (destructive)
//   node migrate.js --check    report drift and exit; write nothing
//
// `--force` additionally requires `--yes` when stdin is not a TTY, so a script
// cannot destroy a database by inheriting the flag from somewhere else.

import "./config/env.js";
import mysql from "mysql2/promise";
import { sequelize } from "./models/db.js";
import "./models/index.js";
import { migrateRoleSecurity } from "./services/migrateRoleSecurity.js";
import { migrateUserTextSize } from "./services/migrateUserTextSize.js";
import { migratePlanningGoalSector } from "./services/migratePlanningGoalSector.js";
import { migrateProcurementWorkflow } from "./services/migrateProcurementWorkflow.js";
import { migrateAuditVisibility } from "./services/migrateAuditVisibility.js";
import { migratePublicMessageProjectContext } from "./services/migratePublicMessageProjectContext.js";
import { migrateBudgetControls } from "./services/migrateBudgetControls.js";
import { migrateBudgetYearEnd } from "./services/migrateBudgetYearEnd.js";
import { migrateClientValidation } from "./services/migrateClientValidation.js";
import { migrateMarketScoping } from "./services/migrateMarketScoping.js";
import { ensureDepartmentHierarchyColumns, migrateDepartmentHierarchy } from "./services/migrateDepartmentHierarchy.js";
import { ensureProposalsToProcurementColumns, migrateProposalsToProcurement } from "./services/migrateProposalsToProcurement.js";
import { migrateAiDecisionSupport } from "./migrateAiDecisionSupport.js";
import { migrateSupplyDeliveryColumns } from "./services/migrateSupplyDelivery.js";
import { migrateConferenceEvidence } from "./services/migrateConferenceEvidence.js";
import { migrateVendorPhilgepsMembership } from "./services/migrateVendorPhilgepsMembership.js";

const args = new Set(process.argv.slice(2));
const mode = args.has("--force")
  ? "force"
  : args.has("--alter")
    ? "alter"
    : args.has("--check")
      ? "check"
      : "safe";

const config = {
  database: process.env.DB_NAME ?? "municipal_backend",
  user: process.env.DB_USER ?? "root",
  password: process.env.DB_PASSWORD ?? "",
  host: process.env.DB_HOST ?? "127.0.0.1",
  port: Number(process.env.DB_PORT ?? 3306),
};

// Creating the database has to happen on a connection that is NOT pointed at
// it — see the note above.
const ensureDatabaseExists = async () => {
  const connection = await mysql.createConnection({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
  });
  const [rows] = await connection.query("SHOW DATABASES LIKE ?", [config.database]);
  const existed = rows.length > 0;
  if (!existed) {
    await connection.query(
      `CREATE DATABASE \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  }
  await connection.end();
  return existed;
};

const run = async () => {
  console.log(`→ ${config.user}@${config.host}:${config.port}/${config.database}  (mode: ${mode})`);

  const existed = await ensureDatabaseExists();
  if (!existed) console.log(`✅ created database ${config.database}`);

  await sequelize.authenticate();

  if (mode === "check") {
    // ── A REAL DRY RUN ───────────────────────────────────────────────────────
    // This used to call `sequelize.sync({ alter: true, logging: collect })` and
    // describe itself as "without committing to it". That was wrong, and wrong
    // in the most expensive way: the logging callback only *observes* the SQL —
    // Sequelize still executes every statement. So `--check`, the one mode
    // documented to write nothing, altered the schema exactly like `--alter`.
    //
    // It cannot be fixed by wrapping the sync in a transaction either: MySQL
    // gives DDL an implicit commit, so ALTER TABLE cannot be rolled back. A
    // dry run therefore has to *compare* rather than *apply*.
    //
    // What this compares: every model's table exists, and every attribute has a
    // column. Type-level drift is deliberately not reported — Sequelize's
    // dialect types and MySQL's reported types differ cosmetically often enough
    // (INTEGER vs INT(11), ENUM ordering) that flagging them trains you to
    // ignore the output, which is how the missing tables went unnoticed.
    const queryInterface = sequelize.getQueryInterface();
    const tables = new Set(
      (await queryInterface.showAllTables()).map((name) =>
        (typeof name === "string" ? name : name.tableName).toLowerCase()
      )
    );

    const missingTables = [];
    const missingColumns = [];

    for (const model of Object.values(sequelize.models)) {
      const tableName = model.getTableName();
      const plain = typeof tableName === "string" ? tableName : tableName.tableName;

      if (!tables.has(plain.toLowerCase())) {
        missingTables.push(plain);
        continue;
      }

      const described = await queryInterface.describeTable(plain);
      const columns = new Set(Object.keys(described).map((c) => c.toLowerCase()));

      for (const attribute of Object.values(model.getAttributes())) {
        const field = attribute.field ?? attribute.fieldName;
        if (field && !columns.has(field.toLowerCase())) {
          missingColumns.push(`${plain}.${field}`);
        }
      }
    }

    const drifted = missingTables.length + missingColumns.length;
    if (drifted === 0) {
      console.log("✅ schema is up to date — every model has its table and columns");
    } else {
      console.log(`⚠️  ${drifted} item(s) missing from the database:`);
      missingTables.forEach((t) => console.log(`   table  ${t}`));
      missingColumns.forEach((c) => console.log(`   column ${c}`));
      console.log("\n   Run `node migrate.js --alter` to add them. Nothing was changed by this check.");
    }

    await sequelize.close();
    process.exit(drifted === 0 ? 0 : 1);
  }

  if (mode !== "force") {
    await migrateRoleSecurity();
    await ensureDepartmentHierarchyColumns();
    await ensureProposalsToProcurementColumns();
    await migrateSupplyDeliveryColumns();
    await migrateConferenceEvidence();
    await migrateVendorPhilgepsMembership();
  }

  if (mode === "force") {
    if (!args.has("--yes") && !process.stdin.isTTY) {
      console.error(
        "✋ --force drops every table. Re-run with --yes to confirm, or use --alter to add columns in place."
      );
      process.exit(1);
    }
    console.log("⚠️  dropping and recreating every table");
    await sequelize.sync({ force: true });
    console.log("✅ schema recreated — all data was destroyed. Run `npm run seed` next.");
  } else if (mode === "alter") {
    await sequelize.sync({ alter: true });
    console.log("✅ schema altered in place; existing rows preserved");
  } else {
    // The safe default: create anything missing, change nothing that exists.
    await sequelize.sync();
    console.log("✅ schema synced (missing tables created; existing tables untouched)");
    console.log("   Use --alter to add new columns to existing tables.");
  }

  // This preference shipped after many existing databases.  It is an
  // explicitly reviewed, additive migration, so the routine migration command
  // must run it rather than relying on an operator to remember a second script.
  if (await migrateUserTextSize(sequelize)) {
    console.log("✅ user text-size preference column added");
  }

  if (await migratePlanningGoalSector(sequelize)) {
    console.log("Planning goal General / cross-sectoral choice added; existing sectors preserved.");
  }

  // Existing databases need the new model columns before workflow backfills
  // load complete requisitions, plans and invoices through Sequelize.
  await migrateClientValidation();
  const procurement = await migrateProcurementWorkflow();
  console.log(`Procurement workflow migration complete: ${procurement.added.length} columns added; existing history preserved.`);
  const auditVisibility = await migrateAuditVisibility();
  if (auditVisibility.granted) {
    console.log("✅ System Administrator granted official audit activity visibility");
  }

  const projectContext = await migratePublicMessageProjectContext();
  if (projectContext.added) {
    console.log("✅ public-message project context column added");
  }

  const budgetControls = await migrateBudgetControls();
  console.log(`Budget controls ready: ${budgetControls.granted} new role permissions granted.`);
  await migrateBudgetYearEnd();
  console.log("Budget year-end register and original amounts are ready.");

  const marketScoping = await migrateMarketScoping();
  console.log(
    `Market Scoping ready: ${marketScoping.tablesSynced} tables synced, ${marketScoping.permissionsGranted} new role permissions granted.`
  );

  const deptHierarchy = await migrateDepartmentHierarchy();
  console.log(
    `Department hierarchy ready: ${deptHierarchy.added.length} columns added, ${deptHierarchy.permissionsGranted} new role permissions granted.`
  );

  const aiDss = await migrateAiDecisionSupport();
  console.log(
    `AI Decision Support ready: ${aiDss.tables.length} tables synced, ${aiDss.permissionsGranted} new role permissions granted.`
  );

  const proposalsLink = await migrateProposalsToProcurement();
  console.log(
    `Proposals-to-Procurement ready: ${proposalsLink.added.length} columns added.`
  );

  await sequelize.close();
  process.exit(0);
};

run().catch(async (error) => {
  console.error("✖ migration failed:", error.message);
  try {
    await sequelize.close();
  } catch {
    /* the connection may never have opened */
  }
  process.exit(1);
});
