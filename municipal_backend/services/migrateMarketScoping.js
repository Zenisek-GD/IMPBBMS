import {
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingReview,
  MarketScopingEvidence,
} from "../models/marketScopingModel.js";
import { Permission, RolePermission } from "../models/permissionModel.js";
import { Role } from "../models/roleModel.js";
import { SystemSetting } from "../models/systemSettingModel.js";
import {
  DocumentTemplate,
  DocumentTemplateVersion,
  DOCUMENT_TYPES,
  nextVersionNo,
} from "../models/documentTemplateModel.js";
import { DEFAULT_TEMPLATES } from "../config/defaultTemplates.js";
import { isPublishableType } from "./documentTypes.js";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../config/permissionMatrix.js";
import { withAuditTransaction } from "./auditLog.js";
import { sequelize } from "../models/db.js";

const MARKET_SCOPING_MODELS = [
  MarketScoping,
  MarketScopingItem,
  MarketScopingMethod,
  MarketScopingSupplier,
  MarketScopingObservation,
  MarketScopingAssessment,
  MarketScopingRisk,
  MarketScopingReview,
  MarketScopingEvidence,
];

/**
 * Idempotent, additive migration for Function 1 (Market Scoping).
 * - Creates any missing Market Scoping tables without altering unrelated modules.
 * - Grants initial marketScoping.* role permissions once (guarded by SystemSetting)
 *   so later administrator revocations are preserved on re-runs.
 */
export const migrateMarketScoping = async () => {
  for (const model of MARKET_SCOPING_MODELS) {
    await model.sync();
  }

  const permissionsGranted = await withAuditTransaction(async (transaction, audit) => {
    const [marker] = await SystemSetting.findOrCreate({
      where: { key: "migration.marketScoping.v1" },
      defaults: {
        value: "pending",
        description: "Market Scoping initial RBAC permission migration",
      },
      transaction,
    });
    await marker.reload({ transaction, lock: transaction.LOCK.UPDATE });
    if (marker.value === "complete") return 0;

    const msPermissions = PERMISSIONS.filter((p) => p.module === "marketScoping");
    const permissionByKey = new Map();
    for (const def of msPermissions) {
      const [permission] = await Permission.findOrCreate({
        where: { key: def.key },
        defaults: { description: def.description, module: def.module },
        transaction,
      });
      permissionByKey.set(def.key, permission);
    }

    let granted = 0;
    for (const [roleKey, permKeys] of Object.entries(ROLE_PERMISSIONS)) {
      const roleMsKeys = permKeys.filter((k) => k.startsWith("marketScoping."));
      if (!roleMsKeys.length) continue;

      const role = await Role.findOne({ where: { key: roleKey }, transaction });
      if (!role) continue;

      for (const permKey of roleMsKeys) {
        const permission = permissionByKey.get(permKey);
        if (!permission) continue;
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
            summary: `${permKey} granted by the Market Scoping migration.`,
            beforeState: { granted: false },
            afterState: { granted: true, permission: permKey, source: "marketScoping.v1" },
          });
        }
      }
    }

    await marker.update({ value: "complete" }, { transaction });
    return granted;
  });

  // Ensure DocumentTemplates & GeneratedDocuments ENUM columns include `marketScopingForm`
  // on pre-existing MySQL databases, and seed the default GPPB Market Scoping Checklist template.
  let templateSeeded = false;
  try {
    const enumSql = DOCUMENT_TYPES.map((t) => `'${t}'`).join(", ");
    const qi = sequelize.getQueryInterface();
    for (const tableName of ["DocumentTemplates", "GeneratedDocuments"]) {
      try {
        const desc = await qi.describeTable(tableName);
        if (desc?.documentType && !String(desc.documentType.type).includes("marketScopingForm")) {
          await sequelize.query(
            `ALTER TABLE \`${tableName}\` MODIFY COLUMN \`documentType\` ENUM(${enumSql}) NOT NULL`
          );
        }
      } catch {
        // Table may not exist yet in partial-sync setups
      }
    }

    const msfSpec = DEFAULT_TEMPLATES.find((t) => t.key === "market-scoping-form-gppb");
    if (msfSpec) {
      const [template, created] = await DocumentTemplate.findOrCreate({
        where: { key: msfSpec.key },
        defaults: {
          key: msfSpec.key,
          name: msfSpec.name,
          documentType: msfSpec.documentType,
          description: msfSpec.description,
          status: "active",
          publishable: isPublishableType(msfSpec.documentType),
          isSystemTemplate: true,
        },
      });
      const current = template.activeVersionId
        ? await DocumentTemplateVersion.findByPk(template.activeVersionId)
        : null;
      const unchanged =
        current &&
        current.bodyHtml === msfSpec.bodyHtml &&
        (current.footerHtml ?? null) === (msfSpec.footerHtml ?? null) &&
        (current.css ?? null) === (msfSpec.css ?? null);

      if (!unchanged) {
        const version = await DocumentTemplateVersion.create({
          documentTemplateId: template.id,
          versionNo: await nextVersionNo(template.id),
          bodyHtml: msfSpec.bodyHtml,
          headerHtml: msfSpec.headerHtml ?? null,
          footerHtml: msfSpec.footerHtml ?? null,
          css: msfSpec.css ?? null,
          pageSize: msfSpec.pageSize ?? "A4",
          landscape: Boolean(msfSpec.landscape),
          margins: msfSpec.margins ?? null,
          changeNote: created ? "Seeded by Market Scoping migration" : "Refreshed GPPB Market Scoping form default",
        });
        await template.update({ activeVersionId: version.id });
        templateSeeded = true;
      }
    }
  } catch {
    // Non-fatal if template tables have not yet been initialized
  }

  return {
    tablesSynced: MARKET_SCOPING_MODELS.length,
    permissionsGranted,
    templateSeeded,
  };
};
