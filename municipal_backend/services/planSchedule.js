import { cents } from "./financialCalculations.js";

const months = { monthly: 1, quarterly: 3, semestral: 6, annual: 12, custom: 0 };

export function scheduleError(plan, previous) {
  const calendar = plan.procurementSchedule;
  if (!calendar && !previous?.periods?.length) return null;
  if (
    !Object.hasOwn(months, calendar?.frequency) ||
    !Array.isArray(calendar.periods) ||
    !calendar.periods.length ||
    calendar.periods.length > 366
  )
    return "Choose a schedule and add at least one procurement period.";
  const changed =
    previous?.periods?.length &&
    (previous.frequency !== calendar.frequency ||
      JSON.stringify(previous.periods) !== JSON.stringify(calendar.periods));
  if (changed && (typeof calendar.reason !== "string" || !calendar.reason.trim()))
    return "Document the reason for rescheduling.";
  const seen = new Set();
  let amount = 0,
    quantity = 0;
  for (const row of calendar.periods) {
    const date = new Date(row?.deadline);
    if (
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== row.deadline ||
      date.getUTCFullYear() !== Number(plan.fiscalYear)
    )
      return "Enter a valid deadline in the plan fiscal year.";
    const quarter = "Q" + (1 + Math.floor(date.getUTCMonth() / 3));
    if (quarter < plan.targetStartQuarter || quarter > plan.targetCompletionQuarter)
      return "A procurement deadline is outside the target quarters.";
    const interval = months[calendar.frequency];
    const key = interval ? Math.floor(date.getUTCMonth() / interval) : row.deadline;
    if (seen.has(key)) return "Combine duplicate periods or choose a custom schedule.";
    seen.add(key);
    if (
      !Number.isSafeInteger(Number(row.quantity)) ||
      Number(row.quantity) <= 0 ||
      !/^\d+(\.\d{1,2})?$/.test(String(row.amount)) ||
      Number(row.amount) <= 0
    )
      return "Each period needs a positive whole quantity and a positive amount in pesos and centavos.";
    quantity += Number(row.quantity);
    amount += cents(row.amount);
  }
  if (amount !== cents(plan.abc) || (plan.quantity && quantity !== Number(plan.quantity)))
    return "Period totals must match the full ABC and planned quantity. Thresholds apply to the whole package.";
  return null;
}

export const supplyTypes = [
  "Office supplies",
  "Other supplies",
  "Construction materials",
  "Medicine",
  "Food supplies",
  "Vehicle repair and maintenance",
  "ICT repair and maintenance",
  "Fuel",
  "Venue rental",
  "Meals and snacks",
  "Other",
];
export const manilaDate = (now = new Date()) => new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10);
export const daysBefore = (date, days) => new Date(Date.parse(date) - days * 86400000).toISOString().slice(0, 10);
export const prDeadline = (row) => row.prDue || daysBefore(row.deadline, 14);

export function officeScheduleError(plan, departmentCode, allowed = process.env.FOOD_SUPPLY_DEPARTMENTS) {
  if (plan.planCycle === "indicative") return null;
  const calendar = plan.procurementSchedule;
  if (!calendar?.periods?.length) return "Specify a dated procurement period and PR deadline for the final PPMP.";
  if (!supplyTypes.includes(calendar.supplyType)) return "Choose a supply or service group for this PPMP.";
  const codes = allowed
    ?.split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  if (calendar.supplyType === "Food supplies" && codes?.length && !codes.includes(departmentCode?.toUpperCase()))
    return "This office is outside the configured food supplies list.";
  if (
    calendar.attachments != null &&
    (typeof calendar.attachments !== "string" || calendar.attachments.length > 1500)
  )
    return "List any additional documents in up to 1,500 characters.";
  for (const row of calendar.periods) {
    const due = prDeadline(row);
    if (
      typeof due !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(due) ||
      !Number.isFinite(Date.parse(due)) ||
      daysBefore(due, 0) !== due ||
      due < daysBefore(row.deadline, 21) ||
      due > daysBefore(row.deadline, 14)
    )
      return "Each PR cutoff must be 14 to 21 calendar days before procurement.";
  }
  return null;
}

export function periodIssue(row, date, amount, reservations) {
  if (!row) return "Select an approved procurement date from the PPMP.";
  if (date > prDeadline(row))
    return "The PR deadline has passed. Refer the plan to the BAC for a documented amendment.";
  const used = reservations
    .filter((r) => r.plannedDate === row.deadline)
    .reduce((sum, r) => sum + cents(r.totalAmount), 0);
  if (used + cents(amount) > cents(row.amount)) return "This PR exceeds the balance of its approved PPMP period.";
  return null;
}
export function brandDeclaration(raw) {
  if (!raw) return null;
  const { basis, reason, unit } = raw;
  if (
    !["compatibility", "interoperability", "servicing", "maintenance", "warranty"].includes(basis) ||
    typeof reason !== "string" ||
    reason.trim().length < 15 ||
    reason.length > 1000 ||
    typeof unit !== "string" ||
    !unit.trim() ||
    unit.length > 200
  )
    return false;
  return { basis, reason: reason.trim(), unit: unit.trim() };
}
export function brandIssue(item) {
  const text = [item.description, item.technicalSpecifications].join(" ");
  const flagged =
    /\bbrand\s*[:=]|\b(branded only|epson|canon|hewlett.packard|hp|brother|lexmark|xerox|samsung|asus|dell|acer|lenovo|iphone|macbook)\b/i.test(
      text,
    );
  if ((flagged || item.brandException) && !brandDeclaration(item.brandException))
    return "Use generic specifications or document the existing equipment, permitted technical basis and justification for this brand reference.";
  return null;
}
