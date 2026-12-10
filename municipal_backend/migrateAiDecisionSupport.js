import "./config/env.js";
import { sequelize } from "./models/db.js";
import {
  PolicyKnowledgeChunk,
  AiAdvisoryLog,
  AiAdvisoryThread,
  AiAdvisoryMessage,
  AI_ADVISORY_KINDS,
  AI_ADVISORY_SCOPE_CONTEXTS,
  AI_FEEDBACK_RATINGS,
} from "./models/aiDssModel.js";
import { User } from "./models/userModel.js";
import { Permission, RolePermission } from "./models/permissionModel.js";
import { Role } from "./models/roleModel.js";
import { SystemSetting } from "./models/systemSettingModel.js";
import { withAuditTransaction } from "./services/auditLog.js";

// Additive, idempotent migration for AI Decision Support tables & permissions.
// Safe to run repeatedly on an existing MySQL database without touching or
// dropping any procurement, budget, or audit tables.

const AI_COPILOT_ROLES = [
  "hope",
  "planningOfficer",
  "bacChairperson",
  "bacViceChairperson",
  "bacMember",
  "bacSecretariat",
  "twgMember",
  "headOfOffice",
  "departmentRequester",
  "budgetOfficer",
  "municipalAccountant",
  "municipalTreasurer",
  "internalAuditor",
];

const AI_METHODOLOGY_ROLES = [...AI_COPILOT_ROLES, "sanggunianSecretary"];

const ensureFeedbackColumns = async (qi, tableName, usersTableName) => {
  const desc = await qi.describeTable(tableName);
  const ratingEnumSql = AI_FEEDBACK_RATINGS.map((v) => `'${v}'`).join(", ");
  if (!desc.feedbackRating) {
    await sequelize.query(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`feedbackRating\` ENUM(${ratingEnumSql}) NULL`
    );
  }
  if (!desc.feedbackNote) {
    await sequelize.query(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`feedbackNote\` VARCHAR(300) NULL`
    );
  }
  if (!desc.feedbackById) {
    await sequelize.query(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`feedbackById\` INTEGER NULL, ADD CONSTRAINT \`fk_${tableName}_feedbackById\` FOREIGN KEY (\`feedbackById\`) REFERENCES \`${usersTableName}\` (\`id\`) ON DELETE SET NULL ON UPDATE CASCADE`
    );
  }
  if (!desc.feedbackAt) {
    await sequelize.query(
      `ALTER TABLE \`${tableName}\` ADD COLUMN \`feedbackAt\` DATETIME NULL`
    );
  }
};

export const ensureAiAdvisorySchemaUpdates = async () => {
  const qi = sequelize.getQueryInterface();
  const tables = new Set(
    (await qi.showAllTables()).map((t) =>
      String(typeof t === "string" ? t : t.tableName).toLowerCase()
    )
  );
  const usersTable = String(User.getTableName());
  const logTable = String(AiAdvisoryLog.getTableName());
  if (tables.has(logTable.toLowerCase())) {
    const desc = await qi.describeTable(logTable);
    if (desc.kind && !String(desc.kind.type).toLowerCase().includes("copilot")) {
      const enumSql = AI_ADVISORY_KINDS.map((v) => `'${v}'`).join(", ");
      await sequelize.query(
        `ALTER TABLE \`${logTable}\` MODIFY COLUMN \`kind\` ENUM(${enumSql}) NOT NULL`
      );
    }
    if (tables.has(usersTable.toLowerCase())) {
      await ensureFeedbackColumns(qi, logTable, usersTable);
    }
  }

  const threadTable = String(AiAdvisoryThread.getTableName());
  if (tables.has(threadTable.toLowerCase())) {
    const desc = await qi.describeTable(threadTable);
    const scopeType = String(desc.scopeContext?.type ?? "").toLowerCase();
    if (desc.scopeContext && (!scopeType.includes("'rfq'") || !scopeType.includes("'contract'"))) {
      const scopeEnumSql = AI_ADVISORY_SCOPE_CONTEXTS.map((v) => `'${v}'`).join(", ");
      await sequelize.query(
        `ALTER TABLE \`${threadTable}\` MODIFY COLUMN \`scopeContext\` ENUM(${scopeEnumSql}) NOT NULL DEFAULT 'dss'`
      );
    }
  }

  const messageTable = String(AiAdvisoryMessage.getTableName());
  if (tables.has(messageTable.toLowerCase()) && tables.has(usersTable.toLowerCase())) {
    await ensureFeedbackColumns(qi, messageTable, usersTable);
  }
};

export const migrateAiDecisionSupport = async ({ skipPermissions = false } = {}) => {
  await ensureAiAdvisorySchemaUpdates();
  await PolicyKnowledgeChunk.sync();
  await AiAdvisoryLog.sync();
  await AiAdvisoryThread.sync();
  await AiAdvisoryMessage.sync();

  let permissionsGranted = 0;
  if (!skipPermissions) {
    const qi = sequelize.getQueryInterface();
    const tables = new Set(
      (await qi.showAllTables()).map((t) =>
        String(typeof t === "string" ? t : t.tableName).toLowerCase()
      )
    );
    const hasRbacTables =
      tables.has(String(Role.getTableName()).toLowerCase()) &&
      tables.has(String(Permission.getTableName()).toLowerCase()) &&
      tables.has(String(RolePermission.getTableName()).toLowerCase()) &&
      tables.has(String(SystemSetting.getTableName()).toLowerCase());

    if (hasRbacTables) {
      permissionsGranted = await withAuditTransaction(async (transaction, audit) => {
        const [marker] = await SystemSetting.findOrCreate({
          where: { key: "migration.aiDssAdvanced.v1" },
          defaults: {
            value: "pending",
            description: "Advanced AI Decision Support co-pilot & methodology permissions migration",
          },
          transaction,
        });
        await marker.reload({ transaction, lock: transaction.LOCK.UPDATE });
        if (marker.value === "complete") return 0;

        const grants = [
          {
            key: "dss.aiCopilot",
            module: "dss",
            description: "Use contextual AI compliance co-pilot inside procurement and budget workflows",
            roles: AI_COPILOT_ROLES,
          },
          {
            key: "dss.viewMethodology",
            module: "dss",
            description: "Inspect AI Decision Support methodology, guardrails, and technical traces",
            roles: AI_METHODOLOGY_ROLES,
          },
        ];

        let granted = 0;
        for (const def of grants) {
          const [permission] = await Permission.findOrCreate({
            where: { key: def.key },
            defaults: { module: def.module, description: def.description },
            transaction,
          });
          for (const roleKey of def.roles) {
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
                summary: `${def.key} granted by Advanced AI DSS migration.`,
                beforeState: { granted: false },
                afterState: { granted: true, permission: def.key, source: "aiDssAdvanced.v1" },
              });
            }
          }
        }

        await marker.update({ value: "complete" }, { transaction });
        return granted;
      });
    }
  }

  return {
    tables: [
      PolicyKnowledgeChunk.getTableName(),
      AiAdvisoryLog.getTableName(),
      AiAdvisoryThread.getTableName(),
      AiAdvisoryMessage.getTableName(),
    ],
    permissionsGranted,
  };
};

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` || process.argv[1]?.endsWith("migrateAiDecisionSupport.js")) {
  sequelize
    .authenticate()
    .then(() => migrateAiDecisionSupport())
    .then((result) => {
      console.log(
        `✅ AI Decision Support ready: ${result.tables.join(", ")} (${result.permissionsGranted} new role permissions granted)`
      );
      return sequelize.close();
    })
    .then(() => process.exit(0))
    .catch(async (error) => {
      console.error("✖ AI Decision Support migration failed:", error.message);
      try {
        await sequelize.close();
      } catch {
        /* ignore close errors */
      }
      process.exit(1);
    });
}
