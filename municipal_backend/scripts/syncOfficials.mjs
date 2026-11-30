import "../config/env.js";
import { pathToFileURL } from "node:url";
import { Op } from "sequelize";
import { sequelize, User, Role, Department } from "../models/index.js";
import { SystemSetting, SETTING_KEYS } from "../models/systemSettingModel.js";
import { withAuditTransaction, AUDIT_ACTIONS } from "../services/auditLog.js";
import { attachIntegrityHooks, recordFingerprint } from "../services/integrityMonitor.js";

// Official municipal roster. Existing accounts keep their current email and
// password; only their display name is updated. Missing accounts are created
// with the default local password (override via NEW_OFFICIAL_PASSWORD).
export const OFFICIAL_ROSTER = [
  { roleKey: "hope", departmentCode: "OMAYOR", email: "hope@procurenance.com", name: "Engr. Erwin S. Dimapilis" },
  { roleKey: "bacChairperson", departmentCode: "BAC", email: "bacchairperson@procurenance.com", name: "Aurora C. Siñel, MBO" },
  { roleKey: "bacViceChairperson", departmentCode: "BAC", email: "bacvicechairperson@procurenance.com", name: "Engr. Froiland R. Arimado" },
  { roleKey: "bacMember", departmentCode: "BAC", email: "bacmember@procurenance.com", name: "Nerissa R. Quintinio" },
  { roleKey: "bacMember", departmentCode: "BAC", email: "bacmember2@procurenance.com", name: "Nerissa C. Gutierrez" },
  { roleKey: "bacMember", departmentCode: "BAC", email: "bacmember3@procurenance.com", name: "Benito Q. Ballesteros" },
  { roleKey: "bacSecretariat", departmentCode: "BACSEC", email: "bacsecretariat@procurenance.com", name: "Peter Francis Alanes" },
  { roleKey: "bacSecretariat", departmentCode: "BACSEC", email: "bacsecretariat2@procurenance.com", name: "Lucia A. Coching" },
  { roleKey: "bacSecretariat", departmentCode: "BACSEC", email: "bacsecretariat3@procurenance.com", name: "Maribel C. Fabello" },
  { roleKey: "bacSecretariat", departmentCode: "BACSEC", email: "bacsecretariat4@procurenance.com", name: "Maricar M. Garcia" },
  { roleKey: "bacSecretariat", departmentCode: "BACSEC", email: "bacsecretariat5@procurenance.com", name: "Gisselle Merez" },
  { roleKey: "budgetOfficer", departmentCode: "BUDGET", email: "budgetofficer@procurenance.com", name: "Aurora Cajilig Siñel" },
  { roleKey: "budgetOfficer", departmentCode: "BUDGET", email: "budgetofficer2@procurenance.com", name: "Agnes Balaibo Antaran" },
  { roleKey: "municipalAccountant", departmentCode: "ACCTG", email: "municipalaccountant@procurenance.com", name: "Suzainne Sioco Tesorero" },
];

const DEFAULT_NEW_ACCOUNT_PASSWORD = process.env.NEW_OFFICIAL_PASSWORD || "Passw0rd!";

export async function syncOfficials({ apply = false } = {}) {
  await sequelize.authenticate();
  await attachIntegrityHooks();

  const roles = await Role.findAll();
  const roleByKey = new Map(roles.map((r) => [r.key, r]));
  const departments = await Department.findAll();
  const deptByCode = new Map(departments.map((d) => [d.code, d]));

  const summary = { applied: apply, updated: [], created: [], unchanged: [], bacPolicyUpdated: false };

  const run = async (transaction, audit) => {
    const claimedIds = new Set();
    // Match the existing deployment's email domain (e.g. procurenance.online on EC2) when creating new accounts.
    const existingSample = await User.findOne({ order: [["id", "ASC"]], transaction });
    const detectedDomain = existingSample?.email?.includes("@")
      ? existingSample.email.split("@")[1]
      : "procurenance.com";

    for (const entry of OFFICIAL_ROSTER) {
      const role = roleByKey.get(entry.roleKey);
      if (!role) throw new Error(`Missing role: ${entry.roleKey}`);
      const dept = deptByCode.get(entry.departmentCode);
      if (!dept) throw new Error(`Missing department: ${entry.departmentCode}`);
      const localPart = entry.email.split("@")[0];
      const targetEmail = `${localPart}@${detectedDomain}`;

      // Prefer exact email match first so existing accounts keep their email and password.
      let user =
        (await User.findOne({ where: { email: targetEmail }, transaction })) ??
        (targetEmail !== entry.email
          ? await User.findOne({ where: { email: entry.email }, transaction })
          : null);
      if (!user) {
        // Fallback: match the first unclaimed active user in this role (for deployments with custom emails).
        const candidates = await User.findAll({
          where: {
            roleId: role.id,
            status: "active",
            ...(claimedIds.size ? { id: { [Op.notIn]: [...claimedIds] } } : {}),
          },
          order: [["id", "ASC"]],
          transaction,
        });
        user = candidates[0] ?? null;
      }

      if (user) {
        claimedIds.add(user.id);
        if (user.name === entry.name) {
          summary.unchanged.push({ id: user.id, email: user.email, name: user.name, role: entry.roleKey });
          continue;
        }
        const beforeName = user.name;
        if (apply) {
          // Only update `name`; never alter email or password hash.
          await user.update({ name: entry.name }, { transaction });
          await recordFingerprint("user", user, { transaction });
          await audit({
            actionType: AUDIT_ACTIONS.USER_UPDATED,
            entityRef: "user",
            entityId: user.id,
            actorName: "Official directory sync",
            actorRole: "system",
            summary: `Updated official name for ${user.email}: "${beforeName}" → "${entry.name}"`,
            beforeState: { name: beforeName },
            afterState: { name: entry.name },
          });
        }
        summary.updated.push({ id: user.id, email: user.email, from: beforeName, to: entry.name, role: entry.roleKey });
      } else {
        if (apply) {
          const created = await User.create(
            {
              name: entry.name,
              email: targetEmail,
              password: DEFAULT_NEW_ACCOUNT_PASSWORD,
              status: "active",
              roleId: role.id,
              departmentId: dept.id,
              passwordChangedAt: new Date(),
            },
            { transaction }
          );
          await recordFingerprint("user", created, { transaction });
          claimedIds.add(created.id);
          await audit({
            actionType: AUDIT_ACTIONS.USER_CREATED,
            entityRef: "user",
            entityId: created.id,
            actorName: "Official directory sync",
            actorRole: "system",
            summary: `Account created for ${created.email} (${created.name}) as ${role.name}`,
            afterState: {
              accountEmail: created.email,
              displayName: created.name,
              role: role.key,
              departmentId: dept.id,
              status: "active",
            },
          });
          summary.created.push({ id: created.id, email: created.email, name: created.name, role: entry.roleKey });
        } else {
          summary.created.push({ id: null, email: targetEmail, name: entry.name, role: entry.roleKey });
        }
      }
    }

    // If procurement.policy explicitly pins BAC memberIds, sync it to the 5 designated BAC signatories.
    const policyRow = await SystemSetting.findOne({ where: { key: SETTING_KEYS.PROCUREMENT_POLICY }, transaction });
    if (policyRow && apply) {
      const policy = JSON.parse(policyRow.value);
      const bacRoleIds = ["bacChairperson", "bacViceChairperson", "bacMember"].map((k) => roleByKey.get(k)?.id).filter(Boolean);
      const bacUsers = await User.findAll({
        where: { roleId: { [Op.in]: bacRoleIds }, status: "active" },
        order: [["id", "ASC"]],
        transaction,
      });
      if (Array.isArray(policy.memberIds) && policy.memberIds.length > 0 && bacUsers.length === (policy.membershipCount ?? 5)) {
        const nextIds = bacUsers.map((u) => u.id);
        if (JSON.stringify(policy.memberIds) !== JSON.stringify(nextIds)) {
          await policyRow.update({ value: JSON.stringify({ ...policy, memberIds: nextIds }) }, { transaction });
          summary.bacPolicyUpdated = true;
        }
      }
    }
  };

  if (apply) {
    await withAuditTransaction(run);
  } else {
    await run(undefined, async () => {});
  }

  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const apply = process.argv.includes("--apply");
  try {
    const result = await syncOfficials({ apply });
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await sequelize.close();
  }
}
