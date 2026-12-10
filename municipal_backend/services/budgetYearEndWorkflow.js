import { Op } from "sequelize";
import { Appropriation } from "../models/appropriationModel.js";
import { BudgetControlRequest, ProjectAllocation } from "../models/budgetControlModel.js";
import { BudgetYearClosing } from "../models/budgetYearClosingModel.js";
import { DivisionAllocation } from "../models/divisionAllocationModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { computeAppropriationUnitPool, assertUnitCanChargeAppropriation } from "./divisionAllocations.js";
import { workflowError } from "./workflowSupport.js";
import { recordState } from "./requisitionRecords.js";
import { cents, difference, money, sumMoney } from "./financialCalculations.js";
import { isContinuing, manilaDate, readBudgetYearEnd } from "./budgetYearEndBalances.js";
import { allocationBalanceFor } from "./budgetLedger.js";

const ensure = (condition, message, status = 409) => { if (!condition) throw workflowError(message, status); };
const reference = (input) => typeof input === "string" && input.trim().length > 0 && input.length <= 240;
const yearOf = (date) => Number(date.slice(0, 4));
const currentYear = () => yearOf(manilaDate());
const activeProcurement = (packages) => packages.some((row) => row.liveContract ||
  !["cancelled", "failed", "awarded"].includes(row.status) || (row.hasAward && !row.hasContract));

function effectiveDate(request) {
  const date = request.kind === "yearEnd" ? `${request.fiscalYear}-12-31` : request.payload.effectiveDate;
  ensure(typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date && date <= manilaDate() && yearOf(date) === request.fiscalYear,
  "Enter a valid effective date in the selected fiscal year. It cannot be in the future.", 400);
  if (request.kind === "yearEnd") ensure(currentYear() > request.fiscalYear, "Year-end posting opens after December 31 in Philippine time.");
  return date;
}

const balanceFor = async (line, transaction) => (await readBudgetYearEnd([line], { transaction }))[0];
const projectFor = (position, id) => position.projects.find((project) => project.id === id && project.allocationId);
const reconciliation = (position) => ensure(!position.conflicts.length, position.conflicts.join(" "));

export async function assertAppropriationCanIncurObligations(line, transaction) {
  if (currentYear() <= line.fiscalYear || isContinuing(line)) return;
  const close = await BudgetYearClosing.findOne({ where: { annualKey: `${line.id}:${currentYear() - 1}`, treatment: "restrictedCarry" }, transaction });
  if (close) return;
  throw workflowError("This fiscal-year authority has lapsed for new commitments. Use an enacted current-year appropriation or a documented continuing authority.");
}

export async function validateYearEndIntent(request, transaction) {
  const date = effectiveDate(request);
  const source = await Appropriation.findByPk(request.sourceAppropriationId, { transaction });
  ensure(source && source.status !== "draft", "Select an enacted or historically closed source appropriation.", 400);
  if (request.status === "submitted") {
    ensure(request.fund === source.fund && request.expenseClass === source.expenseClass, "The source funding identity changed after submission. Prepare a new request.");
  }
  if (request.kind !== "reappropriation") ensure(request.fiscalYear >= source.fiscalYear, "The action cannot precede the source appropriation.");
  const projectAction = ["savingsReview", "augmentation", "savingsReversion"].includes(request.kind);
  if (projectAction) {
    const project = await ProjectAllocation.findOne({ where: { appEntryId: request.sourceProjectId, appropriationId: source.id }, transaction });
    ensure(project, "Select a funded source project on this appropriation.", 400);
  }
  if (request.kind === "augmentation" || request.kind === "reappropriation") {
    ensure(request.destinationAppropriationId && request.destinationAppropriationId !== source.id, "Select a different receiving appropriation.", 400);
  }
  if (request.kind === "reappropriation") ensure(request.reversionId, "Select a posted General Fund reversion.", 400);
  await request.update({ fund: source.fund, expenseClass: source.expenseClass }, { transaction });
  return { source, date };
}

function capitalReversion(position, payload) {
  reconciliation(position);
  ensure(["completed", "noLongerNeeded"].includes(payload.capitalDisposition) &&
    reference(payload.completionReference) && reference(payload.executiveRecommendation) && reference(payload.councilReference),
  "Record the project completion or discontinued need, the local chief executive’s recommendation, and the Sanggunian authority.", 400);
  ensure(!activeProcurement(position.packages), "Resolve active procurements and contracts before reverting continuing capital outlay.");
  ensure(position.unpaidObligations === 0 && position.retentionBalance === 0 && position.taxBalance === 0,
    "Fully pay or otherwise settle all ORS, retention and withholding liabilities before reverting continuing capital outlay.");
}

async function closeSource(source, position, amount, transaction, { retained = false } = {}) {
  const allocations = await ProjectAllocation.findAll({ where: { appropriationId: source.id }, transaction, lock: transaction.LOCK.UPDATE });
  const projectReversions = [];
  for (const allocation of allocations) {
    const project = projectFor(position, allocation.appEntryId);
    const next = retained ? money(allocation.amount) : Math.min(money(allocation.amount), project?.netObligations ?? money(allocation.amount));
    projectReversions.push({ projectId: allocation.appEntryId, allocationId: allocation.id, atClosing: money(allocation.amount), retained: next, reverted: difference(allocation.amount, next) });
    await allocation.update({ amount: next, status: "closed" }, { transaction });
  }
  const slices = await DivisionAllocation.findAll({ where: { appropriationId: source.id, status: "active" }, transaction, lock: transaction.LOCK.UPDATE });
  for (const slice of slices) await slice.update({ status: "closed" }, { transaction });
  await source.update({ amount: difference(source.amount, amount), status: "closed" }, { transaction });
  return projectReversions;
}

async function approveYearEnd(request, source, position, date, transaction) {
  const annualKey = `${source.id}:${request.fiscalYear}`;
  ensure(!(await BudgetYearClosing.findOne({ where: { annualKey }, transaction })), "This appropriation already has a posted closing for that year.");
  ensure(source.status === "enacted" && !position.replaced, "Only active authority can be closed or carried forward.");
  const payload = request.payload;
  const restricted = source.fund !== "generalFund" || payload.restrictedFunding === true ||
    position.history.some((row) => row.treatment.startsWith("restricted"));
  if (payload.restrictedFunding === true) ensure(reference(payload.restrictionReference), "Identify the funding restriction on this General Fund line.", 400);
  ensure(payload.accountsCertified === true && reference(payload.certificationReference), "Record the accounting reconciliation and closing certification.", 400);
  const treatment = payload.treatment;
  const allowed = restricted ? ["restrictedHold", "restrictedCarry"] :
    position.continuing ? ["continuingCarry", "continuingReversion"] : ["annualReversion"];
  ensure(allowed.includes(treatment), "Choose year-end treatment consistent with the appropriation type and funding restrictions.", 400);
  if (restricted) ensure(reference(payload.restrictionReference), "Record the governing law, issuance or funding agreement.", 400);
  if (treatment === "continuingCarry") ensure(reference(payload.completionReference), "Record the continuing project status and supporting reference.", 400);
  if (treatment === "continuingReversion") capitalReversion(position, payload);
  const reverting = ["annualReversion", "continuingReversion"].includes(treatment);
  if (treatment === "annualReversion") ensure(request.fiscalYear === source.fiscalYear, "Close ordinary appropriations in their original fiscal year.");
  if (reverting) {
    reconciliation(position);
    ensure(position.unobligatedBalance >= 0, "Reconcile over-obligation before posting a reversion.");
  }
  const changedAfterClosing = position.obligations.some((row) =>
    (row.certifiedAt && manilaDate(row.certifiedAt) > date) ||
    (row.cancelledAt && manilaDate(row.cancelledAt) > date) ||
    (row.updatedAt > row.createdAt && manilaDate(row.updatedAt) > date));
  ensure(!reverting || !changedAfterClosing, "The ORS register contains post-cutoff certifications or cancellations. Reconcile the fiscal-year closing before posting a reversion.");
  const amount = reverting ? position.unobligatedBalance : 0;
  ensure(cents(request.amount) === cents(amount), `The reviewed reversion must match the current unobligated balance of ₱${amount.toFixed(2)}. Submit a new request if the balance changed.`);
  if (reverting) ensure(payload.unrestrictedCertified === true, "Certify that the balance has no fund-specific restrictions before crediting General Fund surplus.", 400);
  const throughClosing = sumMoney([
    ...position.vouchers.filter((row) => row.releasedAt && manilaDate(row.releasedAt) <= date),
    ...position.settlements.filter((row) => row.payload.component === "obligation" && row.payload.effectiveDate <= date),
  ], (row) => row.amount);
  const snapshot = { ...position, effectiveDate: date, settlementsThroughClosing: throughClosing,
    unpaidAtClosing: Math.max(0, difference(position.netObligations, throughClosing)), legalBasis: restricted ? payload.restrictionReference : "RA 7160 sections 322 and 328",
    supportingReference: payload.completionReference ?? null };
  if (reverting || treatment === "restrictedHold") snapshot.projectTreatment = await closeSource(source, position, amount, transaction, { retained: !reverting });
  const posting = await BudgetYearClosing.create({ annualKey, requestId: request.id, appropriationId: source.id, fiscalYear: request.fiscalYear,
    fund: source.fund, effectiveDate: date, treatment, revertedAmount: amount, snapshot }, { transaction });
  return { before: { sourceAppropriation: position }, after: { sourceAppropriation: recordState(source), postingId: posting.id, reverted: amount, unpaidAtClosing: snapshot.unpaidAtClosing } };
}

async function approveReappropriation(request, source, date, transaction) {
  const { payload } = request;
  const reversion = await BudgetYearClosing.findByPk(request.reversionId, { transaction, lock: transaction.LOCK.UPDATE });
  ensure(reversion?.appropriationId === source.id && reversion.fund === "generalFund" && cents(reversion.revertedAmount) > 0,
    "Select a posted, unrestricted General Fund reversion from this appropriation.");
  ensure(date >= reversion.effectiveDate && request.fiscalYear >= reversion.fiscalYear && request.fiscalYear === currentYear(), "Post the supplemental appropriation in the current fiscal year and on or after the linked reversion.");
  ensure(["treasurerCertification", "accountantCertification", "executiveAttestation", "reviewReference"].every((key) => reference(payload[key])),
    "Record the sworn Treasurer and Accountant certifications, local chief executive attestation, and applicable ordinance review or operative status.", 400);
  const used = await BudgetControlRequest.sum("amount", { where: { reversionId: reversion.id, kind: "reappropriation", status: "approved" }, transaction });
  const available = difference(reversion.revertedAmount, used);
  ensure(cents(request.amount) <= cents(available), "The posted surplus has already been used or is insufficient.");
  const destination = await Appropriation.findByPk(request.destinationAppropriationId, { transaction, lock: transaction.LOCK.UPDATE });
  ensure(destination?.status === "draft" && destination.type === "supplemental" && destination.fiscalYear === request.fiscalYear &&
    destination.fund === reversion.fund && destination.ordinanceNo === request.authorityReference &&
    destination.ordinanceDate && destination.ordinanceDate <= date && cents(destination.amount) === cents(request.amount),
  "Select a matching draft supplemental ordinance line with the same fund, authorized amount and ordinance reference.");
  const identity = Object.fromEntries(["fiscalYear", "ordinanceNo", "fund", "expenseClass", "departmentId", "papCode", "uacsCode", "title"].map((key) => [key, destination[key]]));
  const duplicate = await Appropriation.findOne({ where: { ...identity, status: { [Op.in]: ["enacted", "closed"] } }, transaction });
  ensure(!duplicate, "This receiving ordinance item has already been posted.");
  const before = recordState(destination);
  await destination.update({ status: "enacted" }, { transaction });
  return { before: { destinationAppropriation: before, surplusAvailable: available },
    after: { destinationAppropriation: recordState(destination), reversionId: reversion.id, surplusAvailable: difference(available, request.amount) } };
}

async function approveSettlement(request, source, position, date, transaction) {
  const payload = request.payload;
  const { component } = payload;
  ensure(reference(payload.certificationReference) && ["obligation", "retention", "withholding"].includes(component),
    "Record the relevant accounting certification and the type of settlement.", 400);
  const scopeKey = component === "obligation" ? "obligationId" : "voucherId";
  const subjectId = Number(payload[scopeKey]);
  ensure(Number.isSafeInteger(subjectId) && subjectId > 0, "Select a valid settlement record.", 400);
  const previous = position.settlements.filter((row) => row.payload.component === component && Number(row.payload[scopeKey]) === subjectId);
  ensure(!previous.some((row) => row.authorityReference === request.authorityReference), "This settlement reference has already been applied.");
  let amount;
  if (component === "obligation") {
    const ors = position.obligations.find((row) => row.id === subjectId && row.status === "obligated");
    ensure(ors && manilaDate(ors.certifiedAt) <= date, "Select a valid ORS in this appropriation.");
    ensure(!ors.prHeaderId, "Record procurement settlements through the linked voucher so the same payment cannot be applied twice.");
    amount = ors.amount;
  } else {
    const voucher = position.vouchers.find((row) => row.id === subjectId);
    ensure(voucher && voucher.releasedAt && manilaDate(voucher.releasedAt) <= date, "Select the released voucher that holds the liability.");
    amount = voucher[component];
  }
  const outstanding = difference(amount, sumMoney(previous, (row) => row.amount));
  ensure(cents(request.amount) <= cents(outstanding), "The settlement exceeds the remaining liability.");
  await request.update({ payload: { ...payload, [scopeKey]: subjectId, effectiveDate: date } }, { transaction });
  return { before: { outstanding }, after: { outstanding: difference(outstanding, request.amount), sourceAppropriation: recordState(source) } };
}

async function reduceSource(source, project, position, amount, transaction) {
  const allocation = await ProjectAllocation.findByPk(project.allocationId, { transaction, lock: transaction.LOCK.UPDATE });
  const remaining = difference(source.amount, amount);
  const pool = await computeAppropriationUnitPool(source.id, { transaction });
  ensure(cents(project.unobligatedBalance) >= cents(amount) && cents(position.unobligatedBalance) >= cents(amount),
    "The proposed movement exceeds the uncommitted project or appropriation balance.");
  ensure(cents(remaining) >= cents(pool?.divisionAllocatedTotal ?? 0),
    "Release or amend division allotments in the appropriation register before moving these funds.");
  const projectEntry = await AppEntry.findByPk(allocation.appEntryId, { transaction });
  ensure(!pool?.divisions.some((slice) => slice.status === "active" && slice.divisionId === projectEntry?.implementingUnitId),
    "Release the source project's division slice before moving funds between ordinance items.");
  await allocation.update({ amount: difference(allocation.amount, amount) }, { transaction });
  const reservation = await allocationBalanceFor(source.id, { transaction });
  const updatedPool = await computeAppropriationUnitPool(source.id, { transaction });
  ensure(cents(reservation.reserved) <= cents(remaining) &&
    cents(updatedPool?.divisionAllocatedTotal ?? 0) + cents(updatedPool?.parentDirectReserved ?? 0) <= cents(remaining),
  "The reduction would leave other project allocations, division allotments or certified claims without funding.");
  await source.update({ amount: remaining }, { transaction });
  return recordState(allocation);
}

export async function executeYearEndControl(request, transaction) {
  const { source, date } = await validateYearEndIntent(request, transaction);
  if (request.kind === "reappropriation") return approveReappropriation(request, source, date, transaction);
  const position = await balanceFor(source, transaction);
  if (request.kind === "obligationSettlement") return approveSettlement(request, source, position, date, transaction);
  if (request.kind === "yearEnd") return approveYearEnd(request, source, position, date, transaction);
  ensure(source.status === "enacted" && request.fiscalYear === currentYear(), "Savings actions require active authority and the current fiscal year.");
  await assertAppropriationCanIncurObligations(source, transaction);
  const project = projectFor(position, request.sourceProjectId);
  reconciliation(position);
  const payload = request.payload;
  const amount = money(request.amount);
  if (request.kind === "savingsReview") {
    ensure(["completed", "discontinued"].includes(payload.savingsBasis) && reference(payload.certificationReference) &&
      payload.accountsCertified === true, "Document completion or unavoidable discontinuance, the reviewed accounts, and the budget certification.", 400);
    ensure(!activeProcurement(project.packages), "Resolve active project procurement before validating savings.");
    ensure(cents(amount) <= cents(difference(Math.min(project.unobligatedBalance, position.unobligatedBalance), project.remainingValidatedSavings)),
      "Savings classification would exceed the project's remaining unobligated balance.");
    return { before: { source: project }, after: { source: { ...project, validatedSavings: sumMoney([project.validatedSavings, amount], (value) => value), remainingValidatedSavings: sumMoney([project.remainingValidatedSavings, amount], (value) => value) }, effectiveDate: date } };
  }
  ensure(source.fund === "generalFund" && payload.unrestrictedCertified === true &&
    !position.history.some((row) => row.treatment.startsWith("restricted")),
  "Certify unrestricted General Fund authority before moving money.", 400);
  ensure(cents(amount) <= cents(project.remainingValidatedSavings), "The request exceeds the unused validated savings of this project.");
  if (request.kind === "savingsReversion") {
    ensure(reference(payload.treasurerCertification) && reference(payload.accountantCertification), "Record the Treasurer and Accountant certifications for the reversion.", 400);
    if (position.continuing) capitalReversion(position, payload);
    const allocation = await reduceSource(source, project, position, amount, transaction);
    const posting = await BudgetYearClosing.create({ requestId: request.id, appropriationId: source.id, fiscalYear: request.fiscalYear,
      fund: source.fund, effectiveDate: date, treatment: "savingsReversion", revertedAmount: amount,
      snapshot: { source: project, sourceProjectId: project.id, legalBasis: position.continuing ? "RA 7160 sections 321 and 322" : "RA 7160 section 321 and Article 417 of its IRR" } }, { transaction });
    return { before: { source: project, sourceAppropriation: position }, after: { sourceAppropriation: recordState(source), allocation, postingId: posting.id, reverted: amount } };
  }
  const destination = await Appropriation.findByPk(request.destinationAppropriationId, { transaction, lock: transaction.LOCK.UPDATE });
  ensure(source.type === "annual" && !position.continuing && source.fiscalYear === request.fiscalYear && source.departmentId &&
    destination?.status === "enacted" && destination.type === "annual" &&
    ["departmentId", "fiscalYear", "fund", "expenseClass"].every((key) => source[key] === destination[key]),
  "Augmentation requires two existing annual budget items in the same office, year, fund and non-capital expense class.");
  ensure(reference(payload.authorizingOfficial) && reference(payload.certificationReference) &&
    typeof payload.deficiencyAmount === "string" && /^\d{1,13}(?:\.\d{1,2})?$/.test(payload.deficiencyAmount) &&
    cents(amount) <= cents(payload.deficiencyAmount),
  "Record the authorized official and certify a receiving-item deficiency at least as large as the proposed augmentation.", 400);
  const beforeDestination = recordState(destination);
  const allocation = await reduceSource(source, project, position, amount, transaction);
  await destination.update({ amount: sumMoney([destination.amount, amount], (value) => value) }, { transaction });
  if (request.destinationProjectId) {
    const receiving = await ProjectAllocation.findOne({ where: { appEntryId: request.destinationProjectId, appropriationId: destination.id, status: "active" },
      transaction, lock: transaction.LOCK.UPDATE });
    ensure(receiving, "Select an active receiving project funded by the receiving budget item.");
    const entry = await AppEntry.findByPk(receiving.appEntryId, { transaction });
    const updatedAllocation = sumMoney([receiving.amount, amount], (value) => value);
    ensure(cents(updatedAllocation) <= cents(entry.abc), "Amend the receiving project's approved procurement plan before increasing its allocation.");
    await assertUnitCanChargeAppropriation({ appropriation: destination, unitId: entry.implementingUnitId,
      amount: updatedAllocation, track: "allocation", existingProjectReserved: receiving.amount, transaction });
    await receiving.update({ amount: updatedAllocation }, { transaction });
  }
  return { before: { source: project, sourceAppropriation: position, destinationAppropriation: beforeDestination },
    after: { sourceAppropriation: recordState(source), destinationAppropriation: recordState(destination), allocation, effectiveDate: date } };
}
