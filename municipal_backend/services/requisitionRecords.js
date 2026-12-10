import { Op } from "sequelize";
import { Department } from "../models/departmentModel.js";
import { SystemSetting } from "../models/systemSettingModel.js";
import { workflowError } from "./workflowSupport.js";

export const APP_CENTRAL_PERMISSIONS = ["app.consolidate", "app.certify", "app.approve"];
export const PR_CENTRAL_PERMISSIONS = [
  "pr.certifyCash",
  "pr.certify",
  "pr.obligate",
  "pr.review",
  "pr.determineMode",
  "pr.approve",
];
const HIERARCHY_EXPAND_PERMISSIONS = [
  "budget.allocateDivisions",
  "pr.endorse",
  "marketScoping.complete",
];

export const hasCentralAccess = (req, permissions) =>
  permissions.some((permission) => req.permissions?.has(permission));

const userCanExpandHierarchy = (req) =>
  req?.currentUser?.Role?.key === "headOfOffice" ||
  HIERARCHY_EXPAND_PERMISSIONS.some((perm) => req?.permissions?.has(perm));

export const departmentFilterValue = (ids = []) => {
  const unique = [...new Set(ids.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!unique.length) return -1;
  return unique.length === 1 ? unique[0] : { [Op.in]: unique };
};

export const intersectDepartmentFilter = (requestedDeptId, accessibleIds = []) => {
  const unique = [...new Set(accessibleIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  const reqId = Number(requestedDeptId);
  if (requestedDeptId != null && requestedDeptId !== "" && Number.isSafeInteger(reqId) && unique.includes(reqId)) {
    return reqId;
  }
  return departmentFilterValue(unique);
};

export const getAccessibleDepartmentIds = async (req, { transaction } = {}) => {
  if (req?._accessibleDepartmentIds && !transaction) return req._accessibleDepartmentIds;
  const userId = req?.currentUser?.id;
  if (!userId) return [];

  const baseId =
    req.currentUser?.departmentId != null ? Number(req.currentUser.departmentId) : null;
  if (!userCanExpandHierarchy(req)) {
    const out = baseId && Number.isSafeInteger(baseId) ? [baseId] : [];
    if (req && !transaction) req._accessibleDepartmentIds = out;
    return out;
  }

  const orConds = [{ headUserId: Number(userId) }];
  if (baseId && Number.isSafeInteger(baseId)) {
    orConds.unshift({ id: baseId }, { parentDepartmentId: baseId });
  }

  const rows = await Department.findAll({
    where: { status: "active", [Op.or]: orConds },
    attributes: ["id", "status", "headUserId", "parentDepartmentId"],
    include: [
      {
        model: Department,
        as: "divisions",
        attributes: ["id", "status"],
        where: { status: "active" },
        required: false,
      },
    ],
    transaction,
  });

  const ids = new Set();
  if (baseId && Number.isSafeInteger(baseId)) ids.add(baseId);
  for (const row of rows ?? []) {
    if (row?.status && row.status !== "active") continue;
    const isBase = baseId != null && Number(row?.id) === baseId;
    const isChild =
      baseId != null && row?.parentDepartmentId != null && Number(row.parentDepartmentId) === baseId;
    const isHeaded = row?.headUserId != null && Number(row.headUserId) === Number(userId);
    if (isBase || isChild || isHeaded) {
      if (row?.id) ids.add(Number(row.id));
    }
    if (isBase || isHeaded) {
      for (const child of row?.divisions ?? []) {
        if ((!child?.status || child.status === "active") && child?.id) ids.add(Number(child.id));
      }
    }
  }
  const out = [...ids];
  if (req && !transaction) req._accessibleDepartmentIds = out;
  return out;
};

export const expandDepartmentIdsWithChildren = async (rawIds = [], { transaction } = {}) => {
  const seeds = [...new Set(rawIds.map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))];
  if (!seeds.length) return [];
  const children = await Department.findAll({
    where: { parentDepartmentId: { [Op.in]: seeds }, status: "active" },
    attributes: ["id"],
    transaction,
  });
  return [...new Set([...seeds, ...(children ?? []).map((c) => Number(c.id))])];
};

export const isDepartmentHeadFor = async (user, departmentId, { transaction } = {}) => {
  if (!user?.id || !departmentId) return false;
  const dept = await Department.findByPk(Number(departmentId), {
    attributes: ["id", "headUserId", "parentDepartmentId"],
    include: [{ model: Department, as: "parentDepartment", attributes: ["id", "headUserId"] }],
    transaction,
  });
  if (!dept) return false;
  if (dept.headUserId != null && Number(dept.headUserId) === Number(user.id)) return true;
  if (
    dept.parentDepartment?.headUserId != null &&
    Number(dept.parentDepartment.headUserId) === Number(user.id)
  ) {
    return true;
  }
  return false;
};

export const resolveDepartmentAndParent = async (departmentId, { transaction } = {}) => {
  const dept = await activeDepartment(departmentId, { transaction });
  const isDivision = dept.unitType === "division";
  const parentId = isDivision && dept.parentDepartmentId ? Number(dept.parentDepartmentId) : Number(dept.id);
  return { department: dept, parentId, isDivision };
};

export const assertDepartmentScope = async (
  req,
  departmentId,
  permissions,
  label = "record",
  { transaction } = {}
) => {
  if (hasCentralAccess(req, permissions)) return;
  if (
    req.currentUser?.departmentId != null &&
    Number(departmentId) === Number(req.currentUser.departmentId)
  ) {
    return;
  }
  const accessible = await getAccessibleDepartmentIds(req, { transaction });
  if (!accessible.includes(Number(departmentId))) {
    throw workflowError(`You may only manage ${label} for your own department.`, 403);
  }
};

export const activeDepartment = async (id, { transaction } = {}) => {
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) {
    throw workflowError("An implementing department is required.", 400);
  }
  const department = await Department.findByPk(Number(id), { transaction });
  if (!department || department.status !== "active") {
    throw workflowError("That implementing department is not available.", 400);
  }
  return department;
};

export const recordState = (row) =>
  row
    ? Object.fromEntries(
        Object.keys(row.constructor.getAttributes()).map((key) => [key, row.get(key)])
      )
    : null;

// A fiscal year may have no appropriation row yet; this unique settings row
// supplies a stable transaction mutex for enactment and reenactment.
export const lockAppropriationYear = async (fiscalYear, transaction) => {
  const key = `recordLock.appropriationYear.${Number(fiscalYear)}`;
  const [row] = await SystemSetting.findOrCreate({
    where: { key },
    defaults: {
      key,
      value: "transaction mutex",
      description: "Serializes appropriation enactment and reenactment for a fiscal year.",
    },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  await row.reload({ transaction, lock: transaction.LOCK.UPDATE });
};
