import { Op } from "sequelize";
import { Department, DEPARTMENT_UNIT_TYPES } from "../models/departmentModel.js";
import { User } from "../models/userModel.js";
import { Role } from "../models/roleModel.js";
import { Appropriation } from "../models/appropriationModel.js";
import { BudgetProposal } from "../models/budgetPreparationModel.js";

const serialize = (department) => ({
  id: department.id,
  name: department.name,
  code: department.code,
  type: department.type,
  unitType: department.unitType ?? "department",
  parentDepartmentId: department.parentDepartmentId ?? null,
  parentDepartment: department.parentDepartment
    ? {
        id: department.parentDepartment.id,
        code: department.parentDepartment.code,
        name: department.parentDepartment.name,
      }
    : null,
  divisionsCount: (department.divisions ?? []).length,
  status: department.status,
  headUserId: department.headUserId ?? null,
  userCount: Number(department.get?.("userCount") ?? (department.Users ?? []).length),
  // The office's own staff, so the administrator can designate a head from a
  // list rather than knowing a user id. Only returned on the admin listing.
  members: (department.Users ?? []).map((user) => ({
    id: user.id,
    name: user.name,
    roleName: user.Role?.name ?? null,
  })),
});

const validateHierarchyInput = async ({
  unitType,
  parentDepartmentId,
  existing = null,
}) => {
  if (!DEPARTMENT_UNIT_TYPES.includes(unitType)) {
    return { error: `unitType must be one of: ${DEPARTMENT_UNIT_TYPES.join(", ")}.`, status: 400 };
  }

  if (unitType === "department") {
    if (parentDepartmentId != null && parentDepartmentId !== "") {
      return { error: "Top-level departments cannot specify a parentDepartmentId.", status: 400 };
    }
    if (existing && existing.unitType === "department") {
      return { parentDepartmentId: null };
    }
    return { parentDepartmentId: null };
  }

  // unitType === "division"
  const pid = Number(parentDepartmentId);
  if (!Number.isSafeInteger(pid) || pid <= 0) {
    return { error: "A division must belong to a valid active parent department.", status: 400 };
  }
  if (existing && Number(existing.id) === pid) {
    return { error: "A department cannot be its own parent.", status: 400 };
  }

  const parent = await Department.findByPk(pid);
  if (!parent || parent.status !== "active") {
    return { error: "Parent department not found or inactive.", status: 400 };
  }
  if (parent.unitType !== "department") {
    return {
      error: "Only top-level departments can own divisions (2-level hierarchy maximum).",
      status: 400,
    };
  }

  if (existing && existing.unitType === "department") {
    const [childCount, apprCount, propCount] = await Promise.all([
      Department.count({ where: { parentDepartmentId: existing.id } }),
      Appropriation.count({ where: { departmentId: existing.id } }),
      BudgetProposal.count({ where: { departmentId: existing.id } }),
    ]);
    if (childCount > 0) {
      return {
        error: "Reassign or remove child divisions before converting this department into a division.",
        status: 409,
      };
    }
    if (apprCount > 0 || propCount > 0) {
      return {
        error:
          "Cannot convert a department that owns Appropriations or Budget Proposals into a division.",
        status: 409,
      };
    }
  }

  return { parentDepartmentId: parent.id };
};

// ── The office directory ─────────────────────────────────────────────────────
export const listOfficeDirectory = async (req, res) => {
  const departments = await Department.findAll({
    where: { status: "active" },
    attributes: ["id", "code", "name", "type", "unitType", "parentDepartmentId"],
    include: [{ model: Department, as: "parentDepartment", attributes: ["id", "code", "name"] }],
    order: [["unitType", "ASC"], ["name", "ASC"]],
  });

  res.json(
    departments.map((department) => ({
      id: department.id,
      code: department.code,
      name: department.name,
      type: department.type,
      unitType: department.unitType ?? "department",
      parentDepartmentId: department.parentDepartmentId ?? null,
      parentCode: department.parentDepartment?.code ?? null,
      parentName: department.parentDepartment?.name ?? null,
      status: "active",
    }))
  );
};

export const listDepartments = async (req, res) => {
  const { search, type, status, unitType } = req.query;

  const where = {};
  if (search) {
    where[Op.or] = [
      { name: { [Op.like]: `%${search}%` } },
      { code: { [Op.like]: `%${search}%` } },
    ];
  }
  if (type) where.type = type;
  if (status) where.status = status;
  if (unitType) where.unitType = unitType;

  const departments = await Department.findAll({
    where,
    include: [
      {
        model: User,
        attributes: ["id", "name"],
        include: [{ model: Role, attributes: ["name"] }],
      },
      { model: Department, as: "parentDepartment", attributes: ["id", "code", "name"] },
      { model: Department, as: "divisions", attributes: ["id"] },
    ],
    order: [["unitType", "ASC"], ["name", "ASC"]],
  });

  res.json(
    departments.map((department) =>
      serialize(
        Object.assign(department, {
          dataValues: {
            ...department.dataValues,
            userCount: (department.Users ?? []).length,
          },
        })
      )
    )
  );
};

export const createDepartment = async (req, res) => {
  const { name, code, type, unitType = "department", parentDepartmentId = null } = req.body;
  if (!name || !code) {
    return res.status(400).json({ message: "Name and code are required." });
  }

  const normalizedCode = code.trim().toUpperCase();
  if (await Department.findOne({ where: { code: normalizedCode } })) {
    return res.status(409).json({ message: "A department with that code already exists." });
  }

  const checked = await validateHierarchyInput({ unitType, parentDepartmentId });
  if (checked.error) {
    return res.status(checked.status ?? 400).json({ message: checked.error });
  }

  const department = await Department.create({
    name: name.trim(),
    code: normalizedCode,
    type: type || "endUser",
    unitType,
    parentDepartmentId: checked.parentDepartmentId,
    status: "active",
  });

  const full = await Department.findByPk(department.id, {
    include: [
      { model: Department, as: "parentDepartment", attributes: ["id", "code", "name"] },
      { model: Department, as: "divisions", attributes: ["id"] },
    ],
  });
  res.status(201).json(serialize(full ?? department));
};

export const updateDepartment = async (req, res) => {
  const { name, code, type, status, headUserId, unitType, parentDepartmentId } = req.body;
  const department = await Department.findByPk(req.params.id);
  if (!department) return res.status(404).json({ message: "Department not found." });

  if (code) {
    const normalizedCode = code.trim().toUpperCase();
    const taken = await Department.findOne({
      where: { code: normalizedCode, id: { [Op.ne]: department.id } },
    });
    if (taken) return res.status(409).json({ message: "A department with that code already exists." });
    department.code = normalizedCode;
  }

  if (unitType !== undefined || parentDepartmentId !== undefined) {
    const nextUnitType = unitType ?? department.unitType ?? "department";
    const nextParentId =
      nextUnitType === "department"
        ? null
        : parentDepartmentId !== undefined
          ? parentDepartmentId
          : department.parentDepartmentId;
    const checked = await validateHierarchyInput({
      unitType: nextUnitType,
      parentDepartmentId: nextParentId,
      existing: department,
    });
    if (checked.error) {
      return res.status(checked.status ?? 400).json({ message: checked.error });
    }
    department.unitType = nextUnitType;
    department.parentDepartmentId = checked.parentDepartmentId;
  }

  if (status === "inactive" && department.status === "active") {
    const [assignedUsers, activeDivisions] = await Promise.all([
      User.count({ where: { departmentId: department.id, status: "active" } }),
      Department.count({ where: { parentDepartmentId: department.id, status: "active" } }),
    ]);
    if (assignedUsers > 0) {
      return res.status(409).json({
        message: `Reassign the ${assignedUsers} active user(s) in this department before deactivating it.`,
      });
    }
    if (activeDivisions > 0) {
      return res.status(409).json({
        message: `Deactivate or reassign the ${activeDivisions} active division(s) under this department first.`,
      });
    }
  }

  if (status === "active" && department.unitType === "division" && department.parentDepartmentId) {
    const parent = await Department.findByPk(department.parentDepartmentId);
    if (!parent || parent.status !== "active") {
      return res.status(409).json({ message: "Reactivate the parent department before reactivating this division." });
    }
  }

  // The head must actually belong to the department they head.
  if (headUserId !== undefined) {
    if (headUserId === null) {
      department.headUserId = null;
    } else {
      const head = await User.findByPk(headUserId);
      if (!head || head.departmentId !== department.id) {
        return res.status(400).json({ message: "The department head must be a member of that department." });
      }
      department.headUserId = head.id;
    }
  }

  if (name) department.name = name.trim();
  if (type) department.type = type;
  if (status) department.status = status;
  await department.save();

  const full = await Department.findByPk(department.id, {
    include: [
      {
        model: User,
        attributes: ["id", "name"],
        include: [{ model: Role, attributes: ["name"] }],
      },
      { model: Department, as: "parentDepartment", attributes: ["id", "code", "name"] },
      { model: Department, as: "divisions", attributes: ["id"] },
    ],
  });
  res.json(serialize(full ?? department));
};
