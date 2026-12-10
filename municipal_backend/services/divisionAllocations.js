import { Op } from "sequelize";
import { Appropriation, Obligation } from "../models/appropriationModel.js";
import { DivisionAllocation, DIVISION_ALLOCATION_STATUSES } from "../models/divisionAllocationModel.js";
import { Department } from "../models/departmentModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { ProjectAllocation } from "../models/budgetControlModel.js";
import { PrHeader } from "../models/prModel.js";
import { RELEASED_APP_STATUSES } from "./appWorkflow.js";
import { projectFinancialPositions } from "./projectFinancials.js";
import { cents, money, difference, sumMoney } from "./financialCalculations.js";
import { workflowError } from "./workflowSupport.js";
import { isDepartmentHeadFor, recordState, resolveDepartmentAndParent } from "./requisitionRecords.js";
import { recordFingerprint } from "./integrityMonitor.js";

const num = (v) => (v == null ? 0 : Number(v));

const unitKeyOf = (unitId, parentId) =>
  unitId != null && Number(unitId) !== Number(parentId) ? Number(unitId) : "parent";

/**
 * Computes centavo-exact division vs. parent-central utilization for one Appropriation.
 * Uses parallel tracks for planning (`programmed`) vs. financial commitment (`reserved`),
 * avoiding double-counting an obligation atop its ProjectAllocation.
 */
export async function computeAppropriationUnitPool(
  appropriationId,
  { excludeAppEntryId, excludeObligationId, transaction } = {}
) {
  const [appropriation, divAllocs, entries, projAllocs, obligations] = await Promise.all([
    Appropriation.findByPk(Number(appropriationId), {
      include: [{ model: Department, as: "office" }],
      transaction,
    }),
    DivisionAllocation.findAll({
      where: { appropriationId: Number(appropriationId) },
      include: [{ model: Department, as: "division", attributes: ["id", "code", "name", "status"] }],
      order: [["id", "ASC"]],
      transaction,
    }),
    AppEntry.findAll({
      where: { appropriationId: Number(appropriationId) },
      attributes: ["id", "abc", "status", "planCycle", "implementingUnitId"],
      transaction,
    }),
    ProjectAllocation.findAll({
      where: { appropriationId: Number(appropriationId), status: { [Op.in]: ["active", "closed"] } },
      transaction,
    }),
    Obligation.findAll({
      where: {
        appropriationId: Number(appropriationId),
        status: "obligated",
        ...(excludeObligationId ? { id: { [Op.ne]: Number(excludeObligationId) } } : {}),
      },
      transaction,
    }),
  ]);

  if (!appropriation) return null;

  const parentDeptId = appropriation.departmentId != null ? Number(appropriation.departmentId) : null;
  const prIds = obligations.map((o) => o.prHeaderId).filter(Boolean);
  const prs = prIds.length
    ? await PrHeader.findAll({
        where: { id: { [Op.in]: prIds } },
        attributes: ["id", "appEntryId", "departmentId"],
        transaction,
      })
    : [];
  const prMap = new Map(prs.map((p) => [Number(p.id), p]));
  const entryById = new Map(entries.map((e) => [Number(e.id), e]));
  const positions = await projectFinancialPositions(
    entries.map((e) => e.id),
    { transaction }
  );

  // Per-unit programmed cents (final live APP entries excluding optional excludeAppEntryId)
  const programmedCentsByUnit = new Map();
  for (const entry of entries) {
    if (excludeAppEntryId && Number(entry.id) === Number(excludeAppEntryId)) continue;
    if (RELEASED_APP_STATUSES.includes(entry.status)) continue;
    if (entry.planCycle && entry.planCycle !== "final") continue;
    const key = unitKeyOf(entry.implementingUnitId, parentDeptId);
    programmedCentsByUnit.set(key, (programmedCentsByUnit.get(key) ?? 0) + cents(entry.abc));
  }

  // Group project commitments and obligations by owning unit key
  const allocatedByProject = new Map(
    projAllocs.map((pa) => [Number(pa.appEntryId), cents(pa.amount)])
  );
  const obligatedByProject = new Map();
  const obligatedCentsByUnit = new Map();
  for (const ob of obligations) {
    const pr = ob.prHeaderId ? prMap.get(Number(ob.prHeaderId)) : null;
    const appEntry = pr?.appEntryId ? entryById.get(Number(pr.appEntryId)) : null;
    const key = pr?.appEntryId ? Number(pr.appEntryId) : `orphan-${ob.id}`;
    obligatedByProject.set(key, (obligatedByProject.get(key) ?? 0) + cents(ob.amount));

    const unitOwnerId = appEntry?.implementingUnitId ?? pr?.departmentId ?? parentDeptId;
    const unitKey = unitKeyOf(unitOwnerId, parentDeptId);
    obligatedCentsByUnit.set(unitKey, (obligatedCentsByUnit.get(unitKey) ?? 0) + cents(ob.amount));
  }

  const projectKeys = new Set([
    ...allocatedByProject.keys(),
    ...obligatedByProject.keys(),
    ...positions.keys(),
  ]);

  const reservedCentsByUnit = new Map();
  const disbursedCentsByUnit = new Map();
  for (const projKey of projectKeys) {
    const appEntry = typeof projKey === "number" ? entryById.get(projKey) : null;
    const unitKey = appEntry ? unitKeyOf(appEntry.implementingUnitId, parentDeptId) : "parent";
    const pos = typeof projKey === "number" ? positions.get(projKey) : null;
    const resCents = Math.max(
      allocatedByProject.get(projKey) ?? 0,
      obligatedByProject.get(projKey) ?? 0,
      cents(pos?.grossExpenses ?? 0),
      cents(pos?.certifiedGross ?? 0)
    );
    reservedCentsByUnit.set(unitKey, (reservedCentsByUnit.get(unitKey) ?? 0) + resCents);
    disbursedCentsByUnit.set(
      unitKey,
      (disbursedCentsByUnit.get(unitKey) ?? 0) + cents(pos?.supplierPaid ?? 0)
    );
  }

  const apprCents = cents(appropriation.amount);
  const divisionAllocatedCents = divAllocs
    .filter((d) => d.status === "active")
    .reduce((sum, d) => sum + cents(d.amount), 0);

  const parentDirectProgrammedCents = programmedCentsByUnit.get("parent") ?? 0;
  const parentDirectReservedCents = reservedCentsByUnit.get("parent") ?? 0;
  const parentDirectCommittedCents = Math.max(
    parentDirectProgrammedCents,
    parentDirectReservedCents
  );
  const unallocatedParentPoolCents = Math.max(0, apprCents - divisionAllocatedCents);
  const unallocatedParentProgramAvailableCents = Math.max(
    0,
    unallocatedParentPoolCents - parentDirectProgrammedCents
  );
  const unallocatedParentReserveAvailableCents = Math.max(
    0,
    unallocatedParentPoolCents - parentDirectReservedCents
  );

  const divisions = divAllocs.map((da) => {
    const divId = Number(da.divisionId);
    const sliceCents = da.status === "active" ? cents(da.amount) : 0;
    const progCents = programmedCentsByUnit.get(divId) ?? 0;
    const resCents = reservedCentsByUnit.get(divId) ?? 0;
    const oblCents = obligatedCentsByUnit.get(divId) ?? 0;
    const disbCents = disbursedCentsByUnit.get(divId) ?? 0;
    const committedCents = Math.max(progCents, resCents);
    return {
      id: da.id,
      divisionId: divId,
      divisionCode: da.division?.code ?? null,
      divisionName: da.division?.name ?? null,
      divisionStatus: da.division?.status ?? null,
      amount: num(da.amount),
      status: da.status,
      remarks: da.remarks ?? null,
      programmed: progCents / 100,
      reserved: resCents / 100,
      obligated: oblCents / 100,
      disbursed: disbCents / 100,
      committed: committedCents / 100,
      availableForPlanning: Math.max(0, sliceCents - progCents) / 100,
      availableForAllocation: Math.max(0, sliceCents - resCents) / 100,
      availableToObligate: Math.max(0, sliceCents - oblCents) / 100,
    };
  });

  return {
    appropriationId: Number(appropriation.id),
    fiscalYear: appropriation.fiscalYear,
    departmentId: parentDeptId,
    amount: apprCents / 100,
    divisionAllocatedTotal: divisionAllocatedCents / 100,
    unallocatedParentPool: unallocatedParentPoolCents / 100,
    parentDirectProgrammed: parentDirectProgrammedCents / 100,
    parentDirectReserved: parentDirectReservedCents / 100,
    parentDirectObligated: (obligatedCentsByUnit.get("parent") ?? 0) / 100,
    parentDirectDisbursed: (disbursedCentsByUnit.get("parent") ?? 0) / 100,
    parentDirectCommitted: parentDirectCommittedCents / 100,
    unallocatedParentProgramAvailable: unallocatedParentProgramAvailableCents / 100,
    unallocatedParentReserveAvailable: unallocatedParentReserveAvailableCents / 100,
    divisions,
    divisionsById: new Map(divisions.map((d) => [d.divisionId, d])),
  };
}

/**
 * Verifies department/division ownership AND enforces division vs. parent pool ceilings
 * across APP planning (`planning`), ProjectAllocation (`allocation`), and Obligation (`obligation`).
 */
export async function assertUnitCanChargeAppropriation({
  appropriation,
  unitId,
  amount = 0,
  track = "planning",
  excludeAppEntryId,
  excludeObligationId,
  existingProjectReserved = 0,
  transaction,
}) {
  if (!appropriation) throw workflowError("That appropriation line does not exist.", 400);
  if (!unitId) return null;

  const { department, parentId, isDivision } = await resolveDepartmentAndParent(unitId, {
    transaction,
  });

  if (appropriation.departmentId && Number(appropriation.departmentId) !== Number(parentId)) {
    throw workflowError("The appropriation is assigned to another department.", 400);
  }

  const pool = await computeAppropriationUnitPool(appropriation.id, {
    excludeAppEntryId,
    excludeObligationId,
    transaction,
  });
  const reqCents = cents(amount);

  if (isDivision) {
    const slice = pool.divisionsById.get(Number(department.id));
    if (!slice || slice.status !== "active") {
      throw workflowError(
        `Division ${department.code ?? department.name} has no active sub-allocation under ${appropriation.ordinanceNo}.`,
        409
      );
    }
    if (track === "planning" && reqCents > cents(slice.availableForPlanning)) {
      throw workflowError(
        `ABC exceeds division ${department.code}'s available sub-allocation of ₱${slice.availableForPlanning.toLocaleString()} under ${appropriation.ordinanceNo}.`,
        400,
        { divisionPool: slice }
      );
    }
    if (
      track === "allocation" &&
      reqCents > cents(slice.availableForAllocation) + cents(existingProjectReserved)
    ) {
      throw workflowError(
        `Allocation exceeds division ${department.code}'s remaining sub-allocation funds under ${appropriation.ordinanceNo}.`,
        409,
        { divisionPool: slice }
      );
    }
    if (track === "obligation" && reqCents > cents(slice.availableToObligate)) {
      throw workflowError(
        `Obligation exceeds division ${department.code}'s unobligated sub-allocation balance of ₱${slice.availableToObligate.toLocaleString()}.`,
        409,
        { divisionPool: slice }
      );
    }
    return { pool, slice, isDivision: true };
  }

  // Parent department direct charge: guarded against central unallocated pool when any divisions exist
  if (pool.divisions.some((d) => d.status === "active")) {
    if (track === "planning" && reqCents > cents(pool.unallocatedParentProgramAvailable)) {
      throw workflowError(
        `ABC exceeds the parent office's unallocated central pool of ₱${pool.unallocatedParentProgramAvailable.toLocaleString()} remaining after division sub-allocations under ${appropriation.ordinanceNo}.`,
        400,
        { pool }
      );
    }
    if (
      track === "allocation" &&
      reqCents > cents(pool.unallocatedParentReserveAvailable) + cents(existingProjectReserved)
    ) {
      throw workflowError(
        `Allocation exceeds the parent office's unallocated central pool after division sub-allocations.`,
        409,
        { pool }
      );
    }
  }

  return { pool, slice: null, isDivision: false };
}

export async function canManageAppropriationDivisions(req, appropriation, { transaction } = {}) {
  if (!req?.permissions?.has("budget.allocateDivisions")) return false;
  // Budget Officer (or Central Budget Manager) manages divisions municipality-wide;
  // Department Head manages only appropriations belonging to their headed parent office.
  if (
    req.permissions.has("budget.manageAppropriations") ||
    req.permissions.has("budget.prepareExecutive")
  ) {
    return true;
  }
  if (!appropriation?.departmentId) return false;
  if (await isDepartmentHeadFor(req.currentUser, appropriation.departmentId, { transaction })) {
    return true;
  }
  return (
    req.currentUser?.Role?.key === "headOfOffice" &&
    req.currentUser?.departmentId != null &&
    Number(req.currentUser.departmentId) === Number(appropriation.departmentId)
  );
}

/**
 * Replaces / upserts child division allocations on an enacted parent Appropriation.
 * Enforces centavo ceiling (`sum(active divisions) + parentDirectCommitted <= A.amount`),
 * per-division committed floor, and zero-commitment closure (O6).
 */
export async function upsertDivisionAllocations({
  appropriationId,
  items,
  req,
  transaction,
  audit,
}) {
  if (!Array.isArray(items)) {
    throw workflowError("allocations must be an array.", 400);
  }

  const appropriation = await Appropriation.findByPk(Number(appropriationId), {
    include: [{ model: Department, as: "office" }],
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!appropriation) throw workflowError("Appropriation not found.", 404);
  if (appropriation.status !== "enacted") {
    throw workflowError("Only enacted appropriations can be allocated to divisions.", 409);
  }
  if (!appropriation.departmentId) {
    throw workflowError("Assign this appropriation to a parent department first.", 400);
  }
  if (appropriation.office?.unitType === "division") {
    throw workflowError("Divisions cannot sub-allocate funds further.", 400);
  }

  const authorized = await canManageAppropriationDivisions(req, appropriation, { transaction });
  if (!authorized) {
    throw workflowError(
      "You do not have permission to allocate funds across this department's divisions.",
      403
    );
  }

  const childDivisions = await Department.findAll({
    where: { parentDepartmentId: Number(appropriation.departmentId) },
    transaction,
  });
  const childById = new Map(childDivisions.map((d) => [Number(d.id), d]));

  const seenIds = new Set();
  const normalized = [];
  for (const entry of items) {
    if (!entry || typeof entry !== "object") {
      throw workflowError("Each division allocation entry must be an object.", 400);
    }
    const divId = Number(entry.divisionId);
    if (!Number.isSafeInteger(divId) || divId <= 0 || seenIds.has(divId)) {
      throw workflowError("Each divisionId must be unique and valid.", 400);
    }
    seenIds.add(divId);

    const div = childById.get(divId);
    if (!div || div.unitType !== "division") {
      throw workflowError(
        `Division #${divId} does not belong to this appropriation's parent department.`,
        400
      );
    }

    const status = entry.status ?? "active";
    if (!DIVISION_ALLOCATION_STATUSES.includes(status)) {
      throw workflowError(`Invalid division allocation status "${status}".`, 400);
    }

    const rawAmt = Number(entry.amount ?? 0);
    if (!Number.isFinite(rawAmt) || rawAmt < 0) {
      throw workflowError(`Amount for division ${div.code} must be zero or positive.`, 400);
    }
    if (status === "active" && div.status !== "active" && rawAmt > 0) {
      throw workflowError(`Cannot allocate funds to inactive division ${div.code}.`, 409);
    }

    normalized.push({
      divisionId: divId,
      division: div,
      amount: status === "closed" ? 0 : money(rawAmt),
      status,
      remarks: typeof entry.remarks === "string" && entry.remarks.trim() ? entry.remarks.trim() : null,
    });
  }

  const pool = await computeAppropriationUnitPool(appropriation.id, { transaction });
  const existingRows = await DivisionAllocation.findAll({
    where: { appropriationId: appropriation.id },
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  const existingByDiv = new Map(existingRows.map((r) => [Number(r.divisionId), r]));

  // Omitted existing divisions retain their current active commitment unless explicitly updated;
  // verify per-division committed floors on updated rows.
  let nextActiveTotalCents = 0;
  for (const row of existingRows) {
    if (!seenIds.has(Number(row.divisionId)) && row.status === "active") {
      nextActiveTotalCents += cents(row.amount);
    }
  }

  for (const item of normalized) {
    const usage = pool.divisionsById.get(item.divisionId);
    const divCommittedCents = cents(usage?.committed ?? 0);
    if (item.status === "closed") {
      if (divCommittedCents > 0) {
        throw workflowError(
          `Cannot close ${item.division.code}'s allocation while ₱${(divCommittedCents / 100).toLocaleString()} is programmed or obligated.`,
          409
        );
      }
    } else {
      if (cents(item.amount) < divCommittedCents) {
        throw workflowError(
          `Cannot reduce ${item.division.code}'s allocation below ₱${(divCommittedCents / 100).toLocaleString()} already programmed or reserved.`,
          409
        );
      }
      nextActiveTotalCents += cents(item.amount);
    }
  }

  const parentCommittedCents = cents(pool.parentDirectCommitted);
  if (nextActiveTotalCents + parentCommittedCents > cents(appropriation.amount)) {
    throw workflowError(
      `Total division allocations (₱${(nextActiveTotalCents / 100).toLocaleString()}) plus parent direct commitments (₱${(parentCommittedCents / 100).toLocaleString()}) exceed the ₱${Number(appropriation.amount).toLocaleString()} enacted appropriation.`,
      409
    );
  }

  const beforeState = existingRows.map(recordState);
  for (const item of normalized) {
    const existing = existingByDiv.get(item.divisionId);
    if (existing) {
      await existing.update(
        {
          amount: item.amount,
          status: item.status,
          remarks: item.remarks,
          updatedById: req.currentUser.id,
        },
        { transaction }
      );
      await recordFingerprint("divisionAllocation", existing, { transaction });
    } else if (item.amount > 0 || item.status === "active") {
      const created = await DivisionAllocation.create(
        {
          appropriationId: appropriation.id,
          divisionId: item.divisionId,
          fiscalYear: appropriation.fiscalYear,
          amount: item.amount,
          status: item.status,
          remarks: item.remarks,
          allocatedById: req.currentUser.id,
          updatedById: req.currentUser.id,
        },
        { transaction }
      );
      await recordFingerprint("divisionAllocation", created, { transaction });
    }
  }

  const updatedPool = await computeAppropriationUnitPool(appropriation.id, { transaction });
  if (audit) {
    await audit({
      actionType: "budget.division.allocated",
      entityRef: "appropriation",
      entityId: appropriation.id,
      summary: `${appropriation.ordinanceNo}: updated division budget allocations (total ₱${updatedPool.divisionAllocatedTotal.toLocaleString()}).`,
      beforeState,
      afterState: updatedPool.divisions,
    });
  }

  return updatedPool;
}

export async function createProposalDivisionAllocation({
  appropriation,
  divisionId,
  amount,
  userId,
  transaction,
}) {
  if (!divisionId || !(Number(amount) > 0)) return null;
  const created = await DivisionAllocation.create(
    {
      appropriationId: appropriation.id,
      divisionId: Number(divisionId),
      fiscalYear: appropriation.fiscalYear,
      amount: money(amount),
      status: "active",
      remarks: "Auto-allocated from enacted Budget Proposal division line.",
      allocatedById: userId,
      updatedById: userId,
    },
    { transaction }
  );
  await recordFingerprint("divisionAllocation", created, { transaction });
  return created;
}

export { difference, sumMoney };
