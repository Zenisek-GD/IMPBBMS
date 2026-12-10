import { svpCeilingFor } from "./procurementThresholds.js";

const DAY_MS = 86_400_000;
const localDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Manila",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DATE_PATTERN = `\\b(?:\\d{4}-\\d{2}-\\d{2}|(?:${MONTHS.join("|")})\\s+\\d{1,2}(?:,?\\s+\\d{4})?|\\d{1,2}\\s+(?:${MONTHS.join("|")})(?:\\s+\\d{4})?)\\b`;

function dayNumber(year, month, day) {
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? timestamp / DAY_MS
    : null;
}

function calendarDay(value) {
  if (value == null || value === "") return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) return dayNumber(...dateOnly.slice(1).map(Number));
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = Object.fromEntries(localDate.formatToParts(date).map(({ type, value }) => [type, value]));
  return dayNumber(Number(parts.year), Number(parts.month), Number(parts.day));
}

export function checkPrebidTiming({ referenceAt, conferenceAt, deadlineAt }) {
  const reference = calendarDay(referenceAt);
  const conference = calendarDay(conferenceAt);
  const deadline = calendarDay(deadlineAt);
  const daysAfterReference = reference == null || conference == null ? null : conference - reference;
  const daysBeforeDeadline = deadline == null || conference == null ? null : deadline - conference;
  const tooEarly = daysAfterReference != null && daysAfterReference < 7;
  const tooLate = daysBeforeDeadline != null && daysBeforeDeadline < 12;
  const compliant = tooEarly || tooLate ? false : daysAfterReference != null && daysBeforeDeadline != null ? true : null;
  return { daysAfterReference, daysBeforeDeadline, tooEarly, tooLate, compliant };
}

function parseScheduleDate(text, defaultYear) {
  if (/^\d{4}-/.test(text)) return calendarDay(text) == null ? null : text;
  const parts = text.replace(",", "").split(/\s+/);
  const month = MONTHS.findIndex((name) => parts.some((part) => part.toLowerCase() === name.toLowerCase())) + 1;
  const day = Number(parts.find((part) => /^\d{1,2}$/.test(part)));
  const year = Number(parts.find((part) => /^\d{4}$/.test(part)) ?? defaultYear);
  if (dayNumber(year, month, day) == null) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function prebidAnswer(question) {
  const consulting = /\bconsulting\b/i.test(question);
  const reference = consulting ? "determination of the shortlist" : "PhilGEPS posting of the invitation";
  const rule = "IRR Sec. 51.2";
  const requirements = "Hold the pre-bid conference at least 7 calendar days after PhilGEPS posting of the invitation (or determination of the shortlist for consulting services) and at least 12 calendar days before the deadline for submission and receipt of bids.";
  const datePattern = new RegExp(DATE_PATTERN, "gi");
  const dates = [...question.matchAll(datePattern)];
  if (!dates.length) return { answer: `${requirements} (${rule}).`, refs: [rule] };

  const yearMatches = question.match(/\b20\d{2}\b/g) ?? [];
  const adjacent = (before, after) => dates.filter(({ 0: date, index }) =>
    before.test(question.slice(Math.max(0, index - 65), index)) ||
    after?.test(question.slice(index + date.length))
  );
  const references = consulting
    ? adjacent(/\bshortlist(?:\s+was)?\s+(?:determined|finali[sz]ed)(?:\s+on)?\s*$/i)
    : adjacent(/\b(?:posted|posting(?:\s+date)?)(?:\s+(?:was|is|on|of))*\s*:?\s*$/i);
  const conferences = adjacent(
    /\b(?:pre[- ]?bid(?:\s+conference)?|conference)(?:\s+(?:is|was|be|scheduled|held|on|for))*\s*:?\s*$/i,
    /^\s+pre[- ]?bid(?:\s+conference)?\b/i,
  );
  const deadlines = adjacent(
    /\b(?:bids?\s+(?:are\s+)?due|(?:submission\s+)?deadline|closes?)(?:\s+(?:is|was|on|for))*\s*:?\s*$/i,
  );
  if ([references, conferences, deadlines].some((matches) => matches.length !== 1)) return null;
  const defaultYear = new Set(yearMatches).size <= 1 ? (yearMatches[0] ?? 2000) : null;
  const [referenceAt, conferenceAt, deadlineAt] = [references, conferences, deadlines]
    .map(([match]) => parseScheduleDate(match[0], defaultYear));
  if (!referenceAt || !conferenceAt || !deadlineAt) return null;
  // With month/day alone, a year rollover or leap-day assumption needs clarification.
  if (!yearMatches.length && (deadlineAt < referenceAt || /-02-29$/.test(conferenceAt) ||
    (referenceAt < "2000-02-29" && deadlineAt >= "2000-02-29"))) return null;
  const timing = checkPrebidTiming({ referenceAt, conferenceAt, deadlineAt });
  const result = timing.compliant ? "Yes. Both timing requirements are met." : "No. The schedule fails at least one timing requirement.";
  return {
    answer: `${result} The conference is ${timing.daysAfterReference} calendar days after ${reference} (minimum 7) and ${timing.daysBeforeDeadline} calendar days before the deadline for submission and receipt of bids (minimum 12) under ${rule}.`,
    refs: [rule],
  };
}

export function answerSupportedStatutoryQuestion(question) {
  // Handle focused rule questions here. Let multi-topic or municipal-record requests
  // continue through retrieval and the authorized read-only diagnostics.
  const text = question.trim();
  const topics = [
    /\bpre[- ]?bid(?:\s+conference)?\b/i.test(text) && !/\b(?:minutes|venue|attend\w*|reschedule|amend\w*|clarifications?)\b/i.test(text) &&
      (/\b(?:timing|days?|gaps?|schedule|deadline|due)\b/i.test(text) ||
        (/\bwhen\b/i.test(text) && !/\b(?:mandatory|required|threshold|abc)\b/i.test(text))),
    /\b(?:epa|early procurement(?: activit\w+)?)\b/i.test(text) && /\b(?:award|noa)\b/i.test(text),
    /\bcompetitive bidding\b/i.test(text) && /\b(?:posting|advertis\w+)\b/i.test(text) && /\b(?:minimum|how long|how many days|continuously|at least)\b/i.test(text) && !/\bpre[- ]?bid\b/i.test(text),
    /\b(?:svp|small value procurement)\b/i.test(text) && /\b(?:posting|advertis\w+|philgeps)\b/i.test(text),
    /\b(?:svp|small value procurement)\b/i.test(text) && /\b(?:ceiling|threshold|eligible|qualif\w+|use|within|exceed|limit)\b/i.test(text) && !/\b(?:posting|advertis\w+|philgeps)\b/i.test(text),
  ];
  if (topics.filter(Boolean).length !== 1 || /\b(?:compare|also explain|also calculate|how do (?:I|we) (?:record|update|publish)|RFQ\s*#|ITB\s*#)\b/i.test(text)) return null;
  if (topics[0]) return prebidAnswer(text);
  if (topics[1]) {
    const pending = /\b(?:pending|unsigned|unapproved|awaiting|without (?:an? )?(?:approved|effective)|not yet (?:approved|effective)|not (?:approved|effective)|still needs (?:approval|to be approved))\b/i.test(text);
    if (/\b(?:protests?|right[- ]of[- ]way)\b/i.test(text)) return null;
    return {
      answer: `${pending ? "No. " : ""}Under IRR Sec. 12.4, award may proceed only after the funding has been approved and is effective (for an LGU, the relevant appropriation ordinance) and the Head of the Procuring Entity has approved the Final Annual Procurement Plan (APP). An approved Indicative APP supports Early Procurement Activities but does not authorize the award or issuance of a Notice of Award.`,
      refs: ["IRR Sec. 12.4"],
    };
  }
  if (topics[2]) {
    return {
      answer: "Under IRR Sec. 50.3.1, post the Competitive Bidding invitation continuously on PhilGEPS and on the procuring entity's website, if available, for at least 7 calendar days from the date of advertisement. Use any applicable site prescribed by a foreign funder as well. Post separately for seven calendar days at a conspicuous place on the entity's premises, certified by the head of the BAC Secretariat.",
      refs: ["IRR Sec. 50.3.1"],
    };
  }
  if (topics[3]) {
    if (/\b(?:our|this)\s+(?:lgu|municipality|city|province|barangay)\b/i.test(text)) return null;
    return {
      answer: "Under IRR Sec. 34.3(b), Small Value Procurement with an ABC of PHP 200,000 or below is exempt from posting. For an otherwise eligible SVP with an ABC above PHP 200,000, IRR Sec. 50.3.2 requires at least three calendar days of posting on PhilGEPS, on the procuring entity's website if available, and in a conspicuous place on its premises.",
      refs: ["IRR Sec. 34.3(b)", "IRR Sec. 50.3.2"],
    };
  }
  const classifications = { first: "1st", second: "2nd", third: "3rd", fourth: "4th", fifth: "5th" };
  const lgu = /\b(?:(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th)[ -]+class\s+)?(municipality|city|province|barangay)\b/i.exec(text);
  const amounts = [...text.matchAll(/(?:PHP\s*|₱\s*)(\d+(?:,\d{3})*(?:\.\d{1,2})?)(?![\d,.]\d|\d)/gi)];
  if (!lgu || amounts.length > 1 || /\b(?:our|this)\s+(?:lgu|municipality|city|province|barangay)\b/i.test(text)) return null;
  const lguType = lgu[2].toLowerCase();
  const classification = lgu[1]?.toLowerCase();
  const incomeClass = classifications[classification] ?? classification;
  if (lguType !== "barangay" && !incomeClass) return null;
  const ceiling = svpCeilingFor({ lguType, incomeClass });
  const amount = amounts.length ? Number(amounts[0][1].replaceAll(",", "")) : null;
  if (amount != null && (!Number.isFinite(amount) || amount <= 0)) return null;
  const pesos = (value) => `PHP ${value.toLocaleString("en-PH")}`;
  const ceilingStatement = `IRR Sec. 34.2 sets the SVP ceiling at ${pesos(ceiling)} for ${lguType === "barangay" ? "a barangay" : `a ${incomeClass}-class ${lguType}`}.`;
  const comparison = amount == null ? "" : amount > ceiling
    ? ` ${pesos(amount)} exceeds the ceiling and is ineligible for SVP on amount.`
    : ` ${pesos(amount)} is within the SVP monetary ceiling.`;
  return {
    answer: `${ceilingStatement}${comparison} The ceiling addresses monetary eligibility only. The applicable procurement mode must independently satisfy its requirements and applicable GPPB adjustments.`,
    refs: ["IRR Sec. 34.2"],
  };
}
