import { Op } from "sequelize";
import { Appropriation, FUNDS } from "../models/appropriationModel.js";
import { BudgetControlRequest, YEAR_END_CONTROL_KINDS } from "../models/budgetControlModel.js";
import { User } from "../models/userModel.js";
import { fiscalYearFilter, sumMoney } from "../services/financialCalculations.js";
import { readBudgetYearEnd } from "../services/budgetYearEndBalances.js";
import { workflowError } from "../services/workflowSupport.js";
import { computeAppropriationUnitPool } from "../services/divisionAllocations.js";

function summarize(positions) {
  const groups = new Map();
  const groupFor = (fiscalYear, fund) => {
    const key = `${fiscalYear}:${fund}`;
    if (!groups.has(key)) groups.set(key, { fiscalYear, fund, lines: [], closings: [] });
    return groups.get(key);
  };
  for (const row of positions) {
    if (row.status !== "draft" && !row.replaced) groupFor(row.fiscalYear, row.fund).lines.push(row);
    for (const close of row.history) groupFor(close.fiscalYear, close.fund).closings.push(close);
  }
  return [...groups.values()].map(({ fiscalYear, fund, lines, closings }) => ({
    fiscalYear, fund, lineCount: lines.length,
    ...Object.fromEntries(["originalAppropriation", "currentAuthorizedAppropriation", "netObligations", "appliedSettlements",
      "unpaidObligations", "unobligatedBalance", "augmentationOut", "augmentationIn", "reappropriationIn"].map((key) => [key, sumMoney(lines, (row) => row[key])])),
    reverted: sumMoney(closings, (row) => row.revertedAmount),
    reappropriated: sumMoney(closings, (row) => row.reappropriated),
    remainingSurplus: sumMoney(closings, (row) => row.remainingSurplus),
    unpaidAtClosing: sumMoney(closings.filter((row) => row.annualKey), (row) => row.unpaidAtClosing),
    continuingCarry: sumMoney(closings.filter((row) => row.treatment === "continuingCarry"), (row) => row.unobligatedAtClosing),
    restrictedRetained: sumMoney(closings.filter((row) => ["restrictedHold", "restrictedCarry"].includes(row.treatment)), (row) => row.unobligatedAtClosing),
  })).sort((a, b) => b.fiscalYear - a.fiscalYear || a.fund.localeCompare(b.fund));
}

export async function getBudgetYearEnd(req, res) {
  const fiscalYear = fiscalYearFilter(req.query.fiscalYear);
  const fund = req.query.fund;
  if (fund && !FUNDS.includes(fund)) throw workflowError("Select a valid funding source.", 400);
  const appropriationId = Number(req.query.appropriationId ?? 0);
  if (req.query.appropriationId != null && (!Number.isSafeInteger(appropriationId) || appropriationId <= 0)) throw workflowError("Select a valid appropriation.", 400);
  const lineWhere = { ...(fund ? { fund } : {}), ...(appropriationId ? { id: appropriationId } : {}),
    ...(!appropriationId && fiscalYear != null ? { fiscalYear: { [Op.lte]: fiscalYear } } : {}) };
  const [lines, requests] = await Promise.all([
    Appropriation.findAll({ where: lineWhere, order: [["fiscalYear", "DESC"], ["title", "ASC"]] }),
    BudgetControlRequest.findAll({ where: { kind: YEAR_END_CONTROL_KINDS, ...(fiscalYear != null ? { fiscalYear } : {}),
      ...(appropriationId ? { [Op.or]: [{ sourceAppropriationId: appropriationId }, { destinationAppropriationId: appropriationId }] } : {}) },
    order: [["id", "DESC"]] }),
  ]);
  const positions = await readBudgetYearEnd(lines);
  const pools = await Promise.all(positions.map((line) => line.status !== "draft" && !line.replaced &&
    (appropriationId || fiscalYear == null || line.fiscalYear === fiscalYear || line.continuing)
    ? computeAppropriationUnitPool(line.id) : null));
  positions.forEach((line, index) => { line.divisionAllocations = pools[index]?.divisions ?? []; });
  const authors = [...new Set(requests.flatMap((row) => [row.requesterId, row.approverId]).filter(Boolean))];
  const users = authors.length ? await User.findAll({ where: { id: authors }, attributes: ["id", "name"] }) : [];
  const people = new Map(users.map((person) => [person.id, person.name]));
  return res.json({ fiscalYear: fiscalYear ?? "all", summary: summarize(positions), lines: positions,
    requests: requests.map((row) => ({ ...row.get({ plain: true }), requesterName: people.get(row.requesterId), approverName: people.get(row.approverId) })) });
}
