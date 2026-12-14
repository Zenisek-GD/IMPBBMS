import { DocumentTemplate, DocumentTemplateVersion } from "../models/documentTemplateModel.js";
import { DEFAULT_TEMPLATES, PR_REVIEW_ROWS } from "../config/defaultTemplates.js";
import { SystemSetting } from "../models/systemSettingModel.js";
import { sequelize } from "../models/db.js";
import { ReferencePrice, ProcurementEvidence } from "../models/procurementEvidenceModel.js";
import { PrHeader, PrLineItem } from "../models/prModel.js";
import { Delivery } from "../models/contractModel.js";
import { Payment, Invoice } from "../models/paymentModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { MarketScopingObservation } from "../models/marketScopingModel.js";
import { Permission, RolePermission } from "../models/permissionModel.js";
import { Role } from "../models/roleModel.js";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../config/permissionMatrix.js";

export async function migrateClientValidation() {
  await ReferencePrice.sync();
  await ProcurementEvidence.sync();
  const qi = sequelize.getQueryInterface();
  for (const [model, columns] of [
    [PrHeader, ["routing", "plannedDate", "reviewPacket", "directPurchase"]],
    [PrLineItem, ["brandException"]],
    [Delivery, ["stockReceipt"]],
    [Invoice, ["directPrId","directFiscalYear","directClaim"]],
    [Payment, ["voucherApproval"]],
    [AppEntry, ["sourcingProfile", "procurementSchedule", "scopingCopy", "prReminders"]],
    [MarketScopingObservation, ["priceIndexSnapshot"]],
  ]) {
    const table = model.getTableName();
    const fields = await qi.describeTable(table);
    for (const key of columns)
      if (!fields[key]) await qi.addColumn(table, key, { type: model.rawAttributes[key].type, allowNull: true });
  }
  const keys = ["priceIndex.manage", "priceIndex.verify", "payment.approveVoucher", "bidding.verifyPosting"];
  await sequelize.transaction(async (transaction) => {
    const template = await DocumentTemplate.findOne({
      where: { key: "purchase-request-form", isSystemTemplate: true },
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (template?.activeVersionId) {
      const active = await DocumentTemplateVersion.findByPk(template.activeVersionId, { transaction });
      const updated = DEFAULT_TEMPLATES.find((row) => row.key === template.key).bodyHtml;
      // Only the exact previous stock signature block is eligible. Preserve
      // local edits and all versions already used by printed documents.
      const signedLayout = updated.replace(PR_REVIEW_ROWS, "");
      const prior = signedLayout.replace(
        /(<div>Requesting Officer<\/div>)[\s\S]*?(<\/td>\s*<td [^>]+>\s*Approved by:)/,
        "$1\n    $2",
      );
      if (active && !active.createdById && [prior, signedLayout].includes(active.bodyHtml) && active.bodyHtml !== updated) {
        const versionNo =
          1 +
          (await DocumentTemplateVersion.max("versionNo", {
            where: { documentTemplateId: template.id },
            transaction,
          }));
        const copy = await DocumentTemplateVersion.create(
          {
            documentTemplateId: template.id,
            versionNo,
            bodyHtml: updated,
            headerHtml: active.headerHtml,
            footerHtml: active.footerHtml,
            css: active.css,
            pageSize: active.pageSize,
            landscape: active.landscape,
            margins: active.margins,
            changeNote: "PR status, BAC verification and signature spaces",
          },
          { transaction },
        );
        await template.update({ activeVersionId: copy.id }, { transaction });
      }
    }
    const marker = "migration.clientValidation.roles.v1";
    if (await SystemSetting.findOne({ where: { key: marker }, transaction })) return;
    for (const def of PERMISSIONS.filter((p) => keys.includes(p.key) || p.key === "payment.view")) {
      const [permission] = await Permission.findOrCreate({ where: { key: def.key }, defaults: def, transaction });
      for (const [key, grants] of Object.entries(ROLE_PERMISSIONS)) {
        if (!grants.includes(def.key) || (def.key === "payment.view" && key !== "hope")) continue;
        const role = await Role.findOne({ where: { key }, transaction });
        if (role)
          await RolePermission.findOrCreate({
            where: { roleId: role.id, permissionId: permission.id },
            transaction,
          });
      }
    }
    await SystemSetting.create({ key: marker, value: "1" }, { transaction });
  });
}
