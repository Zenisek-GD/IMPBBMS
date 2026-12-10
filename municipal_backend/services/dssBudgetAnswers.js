import { cents, difference } from "./financialCalculations.js";

const pesos = (amount) => `PHP ${amount.toLocaleString("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})}`;
const hasTotals = (headline, ...keys) => keys.every((key) =>
  headline[key] != null && headline[key] !== "" && Number.isFinite(Number(headline[key]))
);

const normalizeScope = (text) => String(text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const containsPhrase = (text, phrase) => Boolean(phrase) && ` ${text} `.includes(` ${phrase} `);
const municipalScope = /\b(?:municipality|municipal (?:wide|budget|totals?|ledger)|lgu|all (?:departments|offices)|overall budget)\b/;
const availability = /\b(?:unobligated|unpaid obligations?|unpaid ors|committed (?:but|and) unpaid|unexpended|unallocated balance|remaining (?:budget|balance|funds)|budget (?:left|remaining)|available (?:balance|budget|funds|to (?:spend|reuse|transfer))|(?:budget|funds) available|still (?:spend|reuse|transfer)|left to spend)\b/i;
const amountRequest = /\b(?:how much|what (?:is|are|remains)|amount|balance|totals?|show|give|calculate|pila|magkano)\b/i;

function answerLedgerBalance(question, overview) {
  if (!availability.test(question) || !amountRequest.test(question) ||
    /\b(?:what[ -]if|if we|assuming|forecast|simulat\w*|projected)\b/i.test(question) ||
    /^(?:what (?:is|are) an?\b|(?:define|explain)\b|.*\b(?:meaning of|definition of)\b)/i.test(question)) return null;

  const request = question.split(/[?.!]\s+/, 1)[0];
  const primary = availability.test(request) ? request : question;
  const years = [...new Set([...primary.matchAll(/(?:^\s*|\b(?:FY\s*|fiscal year\s+|for\s+|in\s+))(20\d{2}|2100)\b/gi)]
    .map((match) => match[1]))];
  const fiscalYear = String(overview.fiscalYear ?? "all");
  if (years.length > 1) return "Choose one fiscal year to read its budget balances from the ledger.";
  if (years[0] && years[0] !== fiscalYear) {
    return `Select FY ${years[0]} in Decision Support to look up its budget balances. The current view is ${fiscalYear === "all" ? "set to all years" : `set to FY ${fiscalYear}`}.`;
  }
  if (/\b(?:last|next|prior|previous) (?:fiscal year|year)\b/i.test(primary)) {
    return "Select the fiscal year you want to review in Decision Support before looking up its balances.";
  }

  const scopeText = normalizeScope(primary.replace(/\b(?:for|in|of|on)\s+(?:another|a different|other)\s+projects?\b/gi, ""));
  const offices = (overview.departmentFlags ?? []).filter(({ name, code }) => {
    const fullName = normalizeScope(name);
    const shortName = fullName.replace(/^(?:office of (?:the )?)?(?:municipal )?/, "")
      .replace(/\s+(?:office|department)$/, "");
    return [fullName, shortName, normalizeScope(code)].some((phrase) => containsPhrase(scopeText, phrase));
  });
  const isMunicipal = municipalScope.test(scopeText);
  const outOfScope = /\b(?:divisions?|projects?|programs?|fund type|general fund|trust funds?|special education fund|supplemental|compar\w+|as of)\b/.test(scopeText);
  const withoutYear = scopeText.replace(/\b(?:fy\s*|fiscal year\s+)?(?:20\d{2}|2100)\s*/g, "");
  const unknownScope = /\b(?:for|in|of|within|across)\s+(?!(?:how|what|show|give|calculate|this year|the fiscal year|php|pesos|the selected (?:year|period|view))\b)\w+/.test(withoutYear);
  const unnamedOffice = /\b(?:department|office)\b/.test(scopeText.replace(/\ball (?:departments|offices)\b/g, ""));
  if (outOfScope || offices.length > 1 || (offices.length && isMunicipal) ||
    (!offices.length && (unnamedOffice || (!isMunicipal && unknownScope)))) {
    return "I need one office name or the municipality-wide scope for this balance lookup. For a specific project, division, or fund, use its budget ledger view.";
  }

  const { headline } = overview;
  const office = offices[0];
  const values = office ?? {
    unallocated: headline.totalAvailable,
    unobligated: headline.totalUnobligated,
    unexpended: headline.totalRemaining,
    unpaidObligations: headline.totalUnpaid,
  };
  const scope = `${fiscalYear === "all" ? "the selected all-years view" : `FY ${fiscalYear}`}, ${office?.name ?? "municipality-wide"}`;
  const unallocatedOnly = /\bunallocated\b/i.test(primary) && !/\b(?:unobligated|unpaid|unexpended)\b/i.test(primary);
  if (unallocatedOnly && hasTotals(values, "unallocated")) {
    return `For ${scope}, the unallocated balance is ${pesos(Number(values.unallocated))}. This is the appropriation still outside approved allocations. Any reuse requires a separate review and authorization.`;
  }
  if (!hasTotals(values, "unobligated", "unpaidObligations", "unexpended")) {
    return `The ledger view for ${scope} does not contain the balances needed to verify this amount.`;
  }

  const biddingDifference = /\b(?:bidding difference|abc.{0,60}(?:award|contract)|(?:award|contract).{0,60}\babc)\b/i.test(question)
    ? " The bidding difference is the package ABC minus the award. Before reuse, review the project’s valid obligations, outstanding costs, funding restrictions, savings eligibility, and required approvals."
    : " Reassigning funds requires a savings and authorization review.";
  return [
    `For ${scope}, the unobligated balance is ${pesos(Number(values.unobligated))} after deducting valid obligations from current authorized appropriations.`,
    `Unpaid obligations total ${pesos(Number(values.unpaidObligations))} and are already committed.`,
    `The unexpended balance is ${pesos(Number(values.unexpended))} after recorded payments and settlements. It can include unpaid commitments.`,
  ].join(" ") + biddingDifference;
}

export function answerBudgetTotalsQuestion(question, overview) {
  if (!overview?.headline) return null;
  const ledgerAnswer = answerLedgerBalance(question, overview);
  if (ledgerAnswer) return ledgerAnswer;
  if (!/\b(?:municipal|municipality|municipality's|lgu|municipal-wide)\b/i.test(question) ||
    /\b(?:department|division|project|program|compare|forecast|fund type|supplemental|what.if|assuming|if we|previous|prior|next)\b/i.test(question)) return null;
  const requestedYears = [...question.matchAll(/\b(?:FY\s*|fiscal year\s+)(20\d{2})\b/gi)];
  const fiscalYear = String(overview.fiscalYear ?? "all");
  if (requestedYears.some((match) => match[1] !== fiscalYear)) return null;

  const { headline } = overview;
  const scope = fiscalYear === "all" ? "the selected all-years municipal budget" : `the FY ${fiscalYear} municipal budget`;
  const amountQuestion = /\b(?:amount|subtract|difference|deduct|pesos|centavos)\b/i.test(question);
  const appropriationQuestion = /\bappropriat\w*\b/i.test(question);
  const obligationQuestion = /\bobligat\w*\b/i.test(question);
  const grossExpenseQuestion = /\bgross expenses?\b/i.test(question);
  if (amountQuestion && appropriationQuestion && /\ballocation\w*\b/i.test(question) &&
    /\b(?:subtract|difference|deduct|unallocated)\b/i.test(question) &&
    hasTotals(headline, "totalAppropriated", "totalAllocated")) {
    const { totalAppropriated, totalAllocated } = headline;
    return `For ${scope}, subtracting ${pesos(totalAllocated)} in approved allocations from ${pesos(totalAppropriated)} in appropriations gives ${pesos(difference(totalAppropriated, totalAllocated))}.`;
  }
  if (amountQuestion && obligationQuestion && grossExpenseQuestion &&
    /\b(?:subtract|difference|deduct)\b/i.test(question) &&
    hasTotals(headline, "totalObligated", "totalGrossExpenses")) {
    const { totalObligated, totalGrossExpenses } = headline;
    if (/\b(?:subtract|deduct).*\b(?:obligations?|obligated)\b.*\bfrom\b.*\bgross expenses?\b/i.test(question)) {
      return `For ${scope}, gross expenses of ${pesos(totalGrossExpenses)} minus obligations of ${pesos(totalObligated)} equal ${pesos(difference(totalGrossExpenses, totalObligated))}.`;
    }
    return `For ${scope}, obligations of ${pesos(totalObligated)} minus gross expenses of ${pesos(totalGrossExpenses)} equal ${pesos(difference(totalObligated, totalGrossExpenses))}.`;
  }
  if (/\b(?:payments? to suppliers|supplier payments?|paid to suppliers)\b/i.test(question) &&
    /\boutstanding retention\b/i.test(question) &&
    hasTotals(headline, "totalSupplierPaid", "totalOutstandingRetention")) {
    return `For ${scope}, payments released to suppliers total ${pesos(headline.totalSupplierPaid)}. Outstanding retention totals ${pesos(headline.totalOutstandingRetention)}.`;
  }
  if (appropriationQuestion && obligationQuestion && /\b(?:percentage|percent|rate|proportion|share)\b/i.test(question) &&
    hasTotals(headline, "totalAppropriated", "totalObligated") && cents(headline.totalAppropriated) > 0) {
    const { totalObligated, totalAppropriated, totalGrossExpenses } = headline;
    const rate = (amount) => (cents(amount) / cents(totalAppropriated) * 100).toFixed(2) + "%";
    const grossRate = grossExpenseQuestion && hasTotals(headline, "totalGrossExpenses")
      ? ` The gross expense rate is ${rate(totalGrossExpenses)}. It uses the gross value of released payments before deductions such as taxes and retention.`
      : "";
    return `For ${scope}, ${rate(totalObligated)} of appropriations were obligated (${pesos(totalObligated)} divided by ${pesos(totalAppropriated)}).${grossRate}`;
  }
  return null;
}
