import { Op } from "sequelize";
import { Obligation } from "../models/appropriationModel.js";
import { AppEntry } from "../models/appEntryModel.js";
import { PrHeader } from "../models/prModel.js";
import { Rfq, Award } from "../models/biddingModel.js";
import { Contract } from "../models/contractModel.js";
import { Invoice, Payment } from "../models/paymentModel.js";
import { BudgetControlRequest, ProjectAllocation, YEAR_END_CONTROL_KINDS } from "../models/budgetControlModel.js";
import { BudgetYearClosing } from "../models/budgetYearClosingModel.js";
import { SystemSetting } from "../models/systemSettingModel.js";
import { describeBudgetBalance, difference, money, paymentGross, sumMoney } from "./financialCalculations.js";
import { isFy2025HistoricalAward } from "./historicalAwards.js";

export const manilaDate = (date = new Date()) => new Date(new Date(date).getTime() + 8 * 3600000).toISOString().slice(0, 10);
export const isContinuing = (line) => line.expenseClass === "capitalOutlay" || line.type === "continuing";
const finalAward = (award) => ["issued", "accepted"].includes(award.status);
const endedContract = (contract) => ["completed", "cancelled", "rescinded"].includes(contract.status);
const idsOf = (rows) => rows.map((row) => row.id);
const byId = (rows) => new Map(rows.map((row) => [row.id, row]));
const keepPositive = (value) => Math.max(0, value);

function reviewAmounts(requests, projectId, balance) {
  const rows = requests.filter((row) => row.sourceProjectId === projectId);
  const total = (kinds, status = "approved") => sumMoney(rows.filter((row) => kinds.includes(row.kind) && row.status === status), (row) => row.amount);
  const reviewed = total(["savingsReview"]);
  const spent = total(["augmentation", "savingsReversion"]);
  return {
    savingsUnderReview: total(["savingsReview"], "submitted"),
    validatedSavings: reviewed,
    remainingValidatedSavings: keepPositive(Math.min(balance ?? 0, difference(reviewed, spent))),
  };
}

export async function readBudgetYearEnd(lines, { transaction } = {}) {
  if (!lines.length) return [];
  const lineIds = idsOf(lines);
  const find = (model, key, values) => values.length ? model.findAll({ where: { [key]: values }, transaction }) : [];
  const [entries, obligations, allocations, closings, requests, replacements] = await Promise.all([
    find(AppEntry, "appropriationId", lineIds), find(Obligation, "appropriationId", lineIds),
    find(ProjectAllocation, "appropriationId", lineIds), find(BudgetYearClosing, "appropriationId", lineIds),
    BudgetControlRequest.findAll({ where: { [Op.or]: [{ sourceAppropriationId: lineIds }, { destinationAppropriationId: lineIds }],
      kind: [...YEAR_END_CONTROL_KINDS, "transfer"], status: ["submitted", "approved"] }, transaction }),
    SystemSetting.findAll({ where: { key: { [Op.in]: lineIds.map((id) => `budget.reenactedReplacement.${id}`) } }, attributes: ["key"], transaction }),
  ]);
  const appIds = idsOf(entries);
  const prIdsFromOrs = obligations.map((row) => row.prHeaderId).filter(Boolean);
  const prs = await PrHeader.findAll({ where: { [Op.or]: [{ appEntryId: appIds }, { id: prIdsFromOrs }] }, transaction });
  const prIds = idsOf(prs);
  const rfqs = await Rfq.findAll({ where: { [Op.or]: [{ appEntryId: appIds }, { prHeaderId: prIds }] }, transaction });
  const [awards, allPrObligations, reuse] = await Promise.all([
    find(Award, "rfqId", idsOf(rfqs)), find(Obligation, "prHeaderId", prIds),
    find(BudgetControlRequest, "reversionId", idsOf(closings)),
  ]);
  const contracts = await find(Contract, "awardId", idsOf(awards));
  const invoices = await find(Invoice, "contractId", idsOf(contracts));
  invoices.push(...await find(Invoice,"directPrId",idsOf(prs)));
  const payments = (await find(Payment, "invoiceId", idsOf(invoices))).filter((row) => row.status === "released");
  const prMap = byId(prs), entryMap = byId(entries), rfqMap = byId(rfqs), awardMap = byId(awards), contractMap = byId(contracts), invoiceMap = byId(invoices);
  const rfqForContract = (contract) => rfqMap.get(awardMap.get(contract?.awardId)?.rfqId);
  const rfqForPayment = (payment) => invoiceMap.get(payment.invoiceId)?.directPrId ? {prHeaderId:invoiceMap.get(payment.invoiceId).directPrId} : rfqForContract(contractMap.get(invoiceMap.get(payment.invoiceId)?.contractId));
  const appIdFor = (rfq) => prMap.get(rfq.prHeaderId)?.appEntryId ?? rfq.appEntryId;
  const linkedLines = (prId) => [...new Set(allPrObligations.filter((row) => row.prHeaderId === prId && row.status === "obligated").map((row) => row.appropriationId))];
  const relevantForLine = (rfq, id) => linkedLines(rfq.prHeaderId).includes(id) || entryMap.get(appIdFor(rfq))?.appropriationId === id;
  const synthetic = (rfq, contractId) => {
    const app = entryMap.get(appIdFor(rfq));
    const archived = app?.recoveryImport?.demonstrationCompletion;
    return archived && (isFy2025HistoricalAward(app) ? archived.contractId === contractId : true);
  };
  return lines.map((line) => {
    const replaced = replacements.some((row) => row.key === `budget.reenactedReplacement.${line.id}`);
    const lineObligations = obligations.filter((row) => row.appropriationId === line.id);
    const lineRfqs = rfqs.filter((row) => relevantForLine(row, line.id));
    const lineRfqIds = new Set(idsOf(lineRfqs));
    const conflicts = [];
    const relevantVouchers = payments.filter((payment) => {
      const contract = contractMap.get(invoiceMap.get(payment.invoiceId)?.contractId);
      const rfq = rfqForPayment(payment);
      if (!rfq || (!invoiceMap.get(payment.invoiceId)?.directPrId && (!lineRfqIds.has(rfq.id) || synthetic(rfq, contract.id)))) return false;
      if (!relevantForLine(rfq,line.id)) return false;
      const funding = linkedLines(rfq.prHeaderId);
      if (funding.length !== 1) {
        conflicts.push(`Voucher ${payment.disbursementNo} needs an unambiguous ORS funding link.`);
        return false;
      }
      return funding[0] === line.id;
    });
    const onLine = requests.filter((row) => row.sourceAppropriationId === line.id);
    const settlements = onLine.filter((row) => row.kind === "obligationSettlement" && row.status === "approved");
    const appliedVouchers = (vouchers, orsRows) => sumMoney([...new Set(vouchers.map((row) => rfqForPayment(row).prHeaderId))], (prId) => {
      const gross = sumMoney(vouchers.filter((row) => rfqForPayment(row).prHeaderId === prId), paymentGross);
      const principal = sumMoney(orsRows.filter((row) => row.prHeaderId === prId && row.status === "obligated"), (row) => row.amount);
      if (gross > principal) conflicts.push(`Released vouchers exceed the valid ORS amount for requisition ${prMap.get(prId)?.prNumber ?? prId}.`);
      return Math.min(gross, principal);
    });
    const balance = describeBudgetBalance({ original: line.status === "draft" ? null : line.originalAmount ?? line.amount,
      authorized: line.status === "draft" ? null : replaced ? 0 : line.amount, obligations: lineObligations,
      released: relevantVouchers, settlements, appliedVoucherAmount: appliedVouchers(relevantVouchers, lineObligations) });
    const packages = lineRfqs.map((rfq) => {
      const activeAwards = awards.filter((row) => row.rfqId === rfq.id && finalAward(row));
      const linked = contracts.filter((contract) => rfqForContract(contract)?.id === rfq.id && !synthetic(rfq, contract.id));
      const awardAmount = sumMoney(activeAwards, (row) => row.amount);
      return { id: rfq.id, reference: rfq.referenceNo, title: rfq.title, projectId: appIdFor(rfq), prHeaderId: rfq.prHeaderId,
        abc: money(rfq.abc), awarded: activeAwards.length ? awardAmount : null,
        biddingDifference: activeAwards.length ? difference(rfq.abc, awardAmount) : null,
        status: rfq.status, hasAward: activeAwards.length > 0, hasContract: linked.length > 0,
        liveContract: linked.some((contract) => !endedContract(contract)),
        currentContractCommitment: sumMoney(linked.filter((row) => !["cancelled", "rescinded"].includes(row.status)), (row) => row.amount),
      };
    });
    for (const prId of new Set(packages.map((row) => row.prHeaderId))) {
      const rows = packages.filter((row) => row.prHeaderId === prId);
      const commitment = sumMoney(rows, (row) => row.hasContract ? row.currentContractCommitment : row.awarded);
      const held = sumMoney(allPrObligations.filter((row) => row.prHeaderId === prId && row.status === "obligated"), (row) => row.amount);
      if (commitment > held) conflicts.push(`Procurement ${rows[0].reference} has an award or contract amount not covered by its recorded ORS.`);
    }
    if (balance.appliedSettlements > balance.netObligations) conflicts.push("Recorded settlements exceed valid obligations. Reconcile the ORS and vouchers.");
    const component = (voucher, key) => key === "retention" ? voucher.retentionAmount
      : sumMoney([voucher.ewtAmount, voucher.vatWithheldAmount], (value) => value);
    const heldBalance = (key) => difference(sumMoney(relevantVouchers, (voucher) => component(voucher, key)),
      sumMoney(settlements.filter((row) => row.payload.component === key), (row) => row.amount));
    const taxBalance = heldBalance("withholding"), retentionBalance = heldBalance("retention");
    const projects = entries.filter((entry) => entry.appropriationId === line.id).map((entry) => {
      const allocation = allocations.find((row) => row.appEntryId === entry.id);
      const ors = lineObligations.filter((row) => prMap.get(row.prHeaderId)?.appEntryId === entry.id);
      const projectPayments = relevantVouchers.filter((row) => appIdFor(rfqForPayment(row)) === entry.id);
      const projectSettlements = settlements.filter((row) => ors.some((obligation) => obligation.id === row.payload.obligationId));
      const position = describeBudgetBalance({ original: allocation?.originalAmount ?? allocation?.amount,
        authorized: allocation?.amount, obligations: ors, released: projectPayments, settlements: projectSettlements,
        appliedVoucherAmount: appliedVouchers(projectPayments, ors) });
      return { id: entry.id, title: entry.projectTitle, status: entry.status, allocationId: allocation?.id ?? null, allocationStatus: allocation?.status ?? null,
        ...position, ...reviewAmounts(onLine, entry.id, line.status === "enacted" ? position.unobligatedBalance : 0),
        packages: packages.filter((row) => row.projectId === entry.id) };
    });
    const history = closings.filter((row) => row.appropriationId === line.id).map((row) => {
      const uses = reuse.filter((request) => request.reversionId === row.id && request.status === "approved");
      const reappropriated = sumMoney(uses, (request) => request.amount);
      const { snapshot, ...record } = row.get({ plain: true });
      return { ...record, legalBasis: snapshot.legalBasis, unpaidAtClosing: snapshot.unpaidAtClosing ?? null,
        unobligatedAtClosing: snapshot.unobligatedBalance ?? null,
        reappropriated, remainingSurplus: difference(row.revertedAmount, reappropriated),
        uses: uses.map((request) => ({ id: request.id, destinationAppropriationId: request.destinationAppropriationId, amount: request.amount, authorityReference: request.authorityReference })) };
    });
    return { id: line.id, title: line.title, fiscalYear: line.fiscalYear, status: line.status, type: line.type, fund: line.fund,
      expenseClass: line.expenseClass, departmentId: line.departmentId, ordinanceNo: line.ordinanceNo,
      draftAmount: line.status === "draft" ? money(line.amount) : null, continuing: isContinuing(line),
      ...balance, replaced, taxBalance, retentionBalance, conflicts: [...new Set(conflicts)], projects, packages, history,
      reverted: sumMoney(history, (row) => row.revertedAmount),
      reappropriated: sumMoney(history, (row) => row.reappropriated),
      augmentationOut: sumMoney(onLine.filter((row) => row.status === "approved" && row.kind === "augmentation"), (row) => row.amount),
      augmentationIn: sumMoney(requests.filter((row) => row.destinationAppropriationId === line.id && row.status === "approved" && row.kind === "augmentation"), (row) => row.amount),
      reappropriationIn: sumMoney(requests.filter((row) => row.destinationAppropriationId === line.id && row.status === "approved" && row.kind === "reappropriation"), (row) => row.amount),
      obligations: lineObligations.map((row) => ({ id: row.id, prHeaderId: row.prHeaderId, obligationNo: row.obligationNo, amount: row.amount,
        status: row.status, certifiedAt: row.certifiedAt, cancelledAt: row.cancelledAt, createdAt: row.createdAt, updatedAt: row.updatedAt })),
      vouchers: relevantVouchers.map((row) => ({ id: row.id, prHeaderId: rfqForPayment(row).prHeaderId,
        number: row.disbursementNo, amount: paymentGross(row), releasedAt: row.releasedAt,
        retention: money(component(row, "retention")), withholding: money(component(row, "withholding")) })),
      settlements: settlements.map((row) => ({ id: row.id, amount: row.amount, payload: row.payload, authorityReference: row.authorityReference })),
    };
  });
}
