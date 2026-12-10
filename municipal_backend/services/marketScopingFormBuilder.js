import { amountInWords, formatPeso, formatDate } from "./amountInWords.js";
import { computeStudyPriceAnalysis } from "./marketScopingCalculator.js";
import {
  computeSupplierFunnel,
  NON_ELIGIBILITY_DISCLAIMER,
  structureAssessment,
} from "./marketScopingService.js";

export const escapeHtml = (value) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const STATUS_LABELS = {
  draft: "Draft",
  inProgress: "In Progress",
  submittedForVerification: "Submitted for BAC Verification",
  returnedForRevision: "Returned for Revision",
  verified: "BAC Verified",
  completed: "Completed",
  archived: "Archived",
};

const CATEGORY_LABELS = {
  goods: "Goods",
  infrastructure: "Infrastructure",
  consulting: "Consulting Services",
};

const MATRIX_STATUS_LABELS = {
  yes: "Yes",
  no: "No",
  na: "Not Applicable",
};

const STAGE_LABELS = {
  identified: "Identified",
  contacted: "Contacted",
  responded: "Responded",
  preliminarilyCapable: "Preliminarily Capable",
};

const GEO_LABELS = {
  local: "Local",
  regional: "Regional",
  national: "National",
  international: "International",
};

const EVIDENCE_CATEGORY_LABELS = {
  quotation: "Quotation / Canvass",
  rfiResponse: "RFI Response",
  brochure: "Product Brochure",
  catalog: "Published Catalog",
  screenshot: "Website Screenshot",
  historicalRecord: "Historical Award Record",
  marketReport: "Market / Technical Report",
  technicalSpec: "Technical Specification",
  other: "Other Document",
};

const GPPB_ACTIVITY_ROWS = [
  {
    methodTypes: ["supplierConsultation"],
    activity:
      "Consultations with suppliers / contractors / consultants / professional associations or industry groups",
    documentation:
      "Highlights of consultations or meetings / Proof of attendance / Reports / Summaries / Screenshots / Brochures / Publications / Price quotations / Canvass sheets / Market Analysis Report or similar document/s",
  },
  {
    methodTypes: ["summitConference"],
    activity: "Participation in summits, fora, or conferences",
    documentation: "Highlights of consultations or meetings / Proof of Attendance / Reports",
  },
  {
    methodTypes: ["historicalPrice"],
    activity: "Review of technical, financial, or market/scientific reports",
    documentation:
      "Reports / Summaries / Screenshots / Brochures / Publications / Market Analysis Report or similar document/s / Historical Contract Reviews",
  },
  {
    methodTypes: ["catalogBenchmark"],
    activity:
      "Review of product or service brochures, marketing materials, industry journals and publications or related materials",
    documentation:
      "Reports / Summaries / Screenshots / Brochures / Publications / Online Product Reviews",
  },
  {
    methodTypes: ["rfi", "canvassing"],
    activity:
      "Price sourcing for quotations or cost estimates from suppliers, contractors, or consultants",
    documentation: "Price quotations / Canvass sheets / RFI Responses / Online Product Reviews",
  },
  {
    methodTypes: ["philgepsData"],
    activity: "Use of data from PhilGEPS or agency websites",
    documentation:
      "Reports / Summaries / Screenshots / Price quotations / Canvass sheets / PhilGEPS Postings / Online Product Reviews",
  },
  {
    methodTypes: ["other"],
    activity: "Other analogous market scoping activity/ies undertaken:",
    documentation: "Supporting documentation pertinent to the activity/ies conducted",
    isOther: true,
  },
];

const GPPB_RESULTS_ROWS = [
  {
    statusField: "costEstimateStatus",
    remarksField: "costEstimateRemarks",
    parameter: "Project Cost Estimate",
    prompt: "[Does the cost estimate align with current market prices?]",
  },
  {
    statusField: "designSpecStatus",
    remarksField: "designSpecRemarks",
    parameter: "Project Design and Specification",
    prompt: "[Does available supplier/s meet technical and financial requirements?]",
  },
  {
    statusField: "technicalCriteriaStatus",
    remarksField: "technicalCriteriaRemarks",
    parameter: "Technical Criteria",
    prompt: "[Does the market support the proposed technical requirements?]",
  },
  {
    statusField: "deliveryLeadTimeStatus",
    remarksField: "deliveryLeadTimeRemarks",
    parameter: "Delivery Lead Time",
    prompt: "[Are the timelines for delivery feasible?]",
  },
  {
    statusField: "storageWarehousingStatus",
    remarksField: "storageWarehousingRemarks",
    parameter: "Storage and Warehousing Requirements",
    prompt:
      "[Can the storage/warehousing needs be met considering specific conditions like temperature, humidity, and handling?]",
  },
  {
    statusField: "identifiedRisksStatus",
    remarksField: "identifiedRisksRemarks",
    parameter: "Identified Risk/s",
    prompt: "[Were there any market risks identified? (e.g., limited suppliers, price volatility)]",
  },
];

const formatMonthYear = (value) => {
  if (!value) return null;
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return null;
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = dt.getUTCFullYear();
  return `${mm}/${yyyy}`;
};

const deriveScopingPeriod = (study, methods = [], observations = []) => {
  const dates = [];
  for (const m of methods) {
    if (m.isConducted && m.activityDate) dates.push(String(m.activityDate).slice(0, 10));
  }
  for (const o of observations) {
    if (o.observedDate) dates.push(String(o.observedDate).slice(0, 10));
  }
  if (study?.createdAt) {
    const dt = new Date(study.createdAt);
    if (!Number.isNaN(dt.getTime())) dates.push(dt.toISOString().slice(0, 10));
  }
  if (study?.submittedAt) {
    const dt = new Date(study.submittedAt);
    if (!Number.isNaN(dt.getTime())) dates.push(dt.toISOString().slice(0, 10));
  }
  dates.sort();
  if (!dates.length) return `FY ${study?.fiscalYear ?? ""}`.trim();
  const from = formatMonthYear(dates[0]);
  const to = formatMonthYear(dates[dates.length - 1]);
  if (from && to && from !== to) return `${from} to ${to}`;
  return from ?? to ?? `FY ${study?.fiscalYear ?? ""}`.trim();
};

const formatDateTimeManila = (value) => {
  if (!value) return "";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  return new Intl.DateTimeFormat("en-PH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Manila",
  }).format(dt);
};

const boolText = (val) => (val === true ? "Yes" : val === false ? "No" : "Not specified");

const buildActivitiesTable = (methods = [], evidenceLinks = []) => {
  const evidenceByMethodId = new Map();
  for (const ev of evidenceLinks ?? []) {
    if (!ev.relatedMethodId) continue;
    const key = Number(ev.relatedMethodId);
    if (!evidenceByMethodId.has(key)) evidenceByMethodId.set(key, []);
    evidenceByMethodId.get(key).push(ev.document?.filename || ev.sourceName || `Evidence #${ev.id}`);
  }

  const rowsHtml = GPPB_ACTIVITY_ROWS.map((row) => {
    const matched = (methods ?? []).filter(
      (m) => row.methodTypes.includes(m.methodType) && Boolean(m.isConducted)
    );
    const checked = matched.length > 0;
    const otherLabels = row.isOther
      ? matched
          .map((m) => m.metadata?.otherMethodTitle || m.summary)
          .filter(Boolean)
          .join("; ")
      : "";

    const detailLines = matched.map((m) => {
      const parts = [];
      if (m.activityDate) parts.push(`Date: ${formatDate(m.activityDate)}`);
      if (m.summary) parts.push(m.summary);
      if (m.limitationsNote) parts.push(`Limitations: ${m.limitationsNote}`);
      const files = evidenceByMethodId.get(Number(m.id)) ?? [];
      if (files.length) parts.push(`Attached: ${files.join(", ")}`);
      return parts.join(" — ");
    }).filter(Boolean);

    const activityCell = row.isOther
      ? `${escapeHtml(row.activity)}<br><span>${otherLabels ? escapeHtml(otherLabels) : "_________________________"}</span>`
      : escapeHtml(row.activity);

    const docCell = detailLines.length
      ? `<div>${escapeHtml(row.documentation)}</div><div style="margin-top:4pt; padding-top:3pt; border-top:1px dotted #888; font-size:9pt"><strong>Recorded:</strong> ${detailLines.map(escapeHtml).join("<br>")}</div>`
      : escapeHtml(row.documentation);

    return `<tr>
      <td style="text-align:center; font-size:13pt; width:10%">${checked ? "&#9745;" : "&#9744;"}</td>
      <td style="width:45%">${activityCell}</td>
      <td style="width:45%">${docCell}</td>
    </tr>`;
  }).join("");

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:10%; background:#f2f2f2">Check (&#10003;)</th>
        <th style="width:45%; background:#f2f2f2">Activity/ies Conducted</th>
        <th style="width:45%; background:#f2f2f2">Documentation<br><span style="font-weight:normal; font-size:8.5pt">(as may be applicable)</span></th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

const buildResultsMatrixTable = (assessment) => {
  const rowsHtml = GPPB_RESULTS_ROWS.map((row) => {
    const rawStatus = assessment?.[row.statusField] ?? null;
    const statusLabel = MATRIX_STATUS_LABELS[rawStatus] ?? "Pending";
    const remarks = assessment?.[row.remarksField] ?? "";
    return `<tr>
      <td style="width:36%"><strong>${escapeHtml(row.parameter)}</strong><br><span style="font-size:8.5pt; color:#333">${escapeHtml(row.prompt)}</span></td>
      <td style="width:18%; text-align:center; font-weight:bold">${escapeHtml(statusLabel)}</td>
      <td style="width:46%">${remarks ? escapeHtml(remarks) : '<span style="color:#666">None recorded</span>'}</td>
    </tr>`;
  }).join("");

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:36%; background:#f2f2f2">Parameters</th>
        <th style="width:18%; background:#f2f2f2">Considered?<br><span style="font-weight:normal; font-size:8.5pt">(Yes / No / Not Applicable)</span></th>
        <th style="width:46%; background:#f2f2f2">Recommendations based on the Market Scoping<br><span style="font-weight:normal; font-size:8.5pt">(Attach additional documents if necessary)</span></th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

const buildLineItemsTable = (items = []) => {
  if (!items.length) {
    return `<p style="font-size:9.5pt; color:#555">No individual line items recorded; study scoped at project level.</p>`;
  }
  const sorted = [...items].sort((a, b) => Number(a.itemNo ?? 0) - Number(b.itemNo ?? 0));
  const rowsHtml = sorted
    .map(
      (item, idx) => `<tr>
      <td style="text-align:center">${escapeHtml(item.itemNo ?? idx + 1)}</td>
      <td><strong>${escapeHtml(item.itemName)}</strong>${item.description ? `<br>${escapeHtml(item.description)}` : ""}${item.technicalSpecifications ? `<br><span style="font-size:8.5pt; color:#333">Specs: ${escapeHtml(item.technicalSpecifications)}</span>` : ""}</td>
      <td style="text-align:center">${escapeHtml(item.unit ?? "—")}</td>
      <td style="text-align:right">${item.quantity == null ? "—" : Number(item.quantity).toLocaleString("en-PH")}</td>
      <td style="text-align:right">${item.estimatedUnitCost == null ? "—" : formatPeso(item.estimatedUnitCost)}</td>
      <td style="text-align:right">${item.estimatedTotalCost == null ? "—" : formatPeso(item.estimatedTotalCost)}</td>
      <td style="text-align:center">${item.expectedLeadTimeDays == null ? "—" : `${escapeHtml(item.expectedLeadTimeDays)} d`}</td>
    </tr>`
    )
    .join("");

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:6%">#</th>
        <th style="width:38%">Item &amp; Specifications</th>
        <th style="width:10%">Unit</th>
        <th style="width:10%">Qty</th>
        <th style="width:13%">Est. Unit Cost</th>
        <th style="width:13%">Est. Total</th>
        <th style="width:10%">Lead Time</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

const buildSupplierFunnelTable = (study, suppliers = []) => {
  const funnel = computeSupplierFunnel(suppliers);
  const summaryHtml = `<table class="doc-table" style="margin-bottom:8pt">
    <thead>
      <tr>
        <th>Identified</th>
        <th>Contacted</th>
        <th>Responded</th>
        <th>Preliminarily Capable</th>
        <th>Local / Regional / National</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="text-align:center; font-weight:bold">${funnel.suppliersIdentifiedCount}</td>
        <td style="text-align:center; font-weight:bold">${funnel.suppliersContactedCount}</td>
        <td style="text-align:center; font-weight:bold">${funnel.suppliersRespondedCount}</td>
        <td style="text-align:center; font-weight:bold">${funnel.suppliersCapableCount}</td>
        <td style="text-align:center">${escapeHtml(boolText(study?.localAvailability))} / ${escapeHtml(boolText(study?.regionalAvailability))} / ${escapeHtml(boolText(study?.nationalAvailability))}</td>
      </tr>
    </tbody>
  </table>`;

  const disclaimerHtml = `<p style="font-size:8.5pt; font-style:italic; margin:4pt 0 8pt; color:#333">${escapeHtml(NON_ELIGIBILITY_DISCLAIMER)}</p>`;

  if (!suppliers.length) {
    return `${summaryHtml}${disclaimerHtml}<p style="font-size:9.5pt; color:#555">No individual preliminary market participants listed.${study?.supplyLimitations ? ` Supply limitations: ${escapeHtml(study.supplyLimitations)}` : ""}</p>`;
  }

  const rowsHtml = suppliers
    .map(
      (s, i) => `<tr>
      <td style="text-align:center">${i + 1}</td>
      <td><strong>${escapeHtml(s.supplierName)}</strong>${s.address ? `<br><span style="font-size:8.5pt; color:#444">${escapeHtml(s.address)}</span>` : ""}</td>
      <td style="text-align:center">${escapeHtml(GEO_LABELS[s.geographicScope] ?? s.geographicScope ?? "—")}</td>
      <td style="text-align:center">${escapeHtml(STAGE_LABELS[s.researchStage] ?? s.researchStage ?? "—")}</td>
      <td>${escapeHtml([s.deliveryCapabilityNotes, s.capacityNotes, s.observations].filter(Boolean).join(" · ") || "—")}</td>
    </tr>`
    )
    .join("");

  return `${summaryHtml}${disclaimerHtml}<table class="doc-table">
    <thead>
      <tr>
        <th style="width:6%">#</th>
        <th style="width:30%">Preliminary Market Participant</th>
        <th style="width:14%">Scope</th>
        <th style="width:18%">Research Stage</th>
        <th style="width:32%">Capability &amp; Market Notes</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

const buildPriceAnalysisTable = (study, observations = [], items = []) => {
  const analysis = computeStudyPriceAnalysis(study, observations, items);
  const comparable = [];
  const excludedOrNonComparable = [];

  for (const row of analysis.normalizedRows) {
    const obs = row.observation;
    if (obs.excludedFromAnalysis || obs.isComparable === false) {
      excludedOrNonComparable.push(row);
    } else {
      comparable.push(row);
    }
  }

  const statsHtml = `<table class="doc-table" style="margin-bottom:8pt">
    <thead>
      <tr>
        <th>Basis</th>
        <th>Comparable Obs.</th>
        <th>Minimum</th>
        <th>Median</th>
        <th>Average</th>
        <th>Maximum</th>
        <th>Variation %</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td><strong>Normalized Total Cost</strong></td>
        <td style="text-align:center">${analysis.comparableObservationCount}</td>
        <td style="text-align:right">${analysis.minTotalPrice == null ? "—" : formatPeso(analysis.minTotalPrice)}</td>
        <td style="text-align:right"><strong>${analysis.medianTotalPrice == null ? "—" : formatPeso(analysis.medianTotalPrice)}</strong></td>
        <td style="text-align:right">${analysis.averageTotalPrice == null ? "—" : formatPeso(analysis.averageTotalPrice)}</td>
        <td style="text-align:right">${analysis.maxTotalPrice == null ? "—" : formatPeso(analysis.maxTotalPrice)}</td>
        <td style="text-align:right">${analysis.priceVariationPct == null ? "—" : `${analysis.priceVariationPct}%`}</td>
      </tr>
      <tr>
        <td><strong>Normalized Per-Unit Cost</strong></td>
        <td style="text-align:center">${analysis.comparableObservationCount}</td>
        <td style="text-align:right">${analysis.minUnitPrice == null ? "—" : formatPeso(analysis.minUnitPrice)}</td>
        <td style="text-align:right"><strong>${analysis.medianUnitPrice == null ? "—" : formatPeso(analysis.medianUnitPrice)}</strong></td>
        <td style="text-align:right">${analysis.averageUnitPrice == null ? "—" : formatPeso(analysis.averageUnitPrice)}</td>
        <td style="text-align:right">${analysis.maxUnitPrice == null ? "—" : formatPeso(analysis.maxUnitPrice)}</td>
        <td style="text-align:right">${analysis.unitPriceVariationPct == null ? "—" : `${analysis.unitPriceVariationPct}%`}</td>
      </tr>
      <tr>
        <td colspan="7" style="font-size:9.5pt">
          <strong>Proposed ABC vs. Market Median:</strong>
          Proposed ABC ${study?.proposedAbc == null ? "Not set" : formatPeso(study.proposedAbc)}
          ${analysis.abcMedianDiff != null ? ` | Difference: ${formatPeso(analysis.abcMedianDiff)} (${analysis.abcMedianDiffPct != null ? `${analysis.abcMedianDiffPct >= 0 ? "+" : ""}${analysis.abcMedianDiffPct}%` : "N/A"})` : " | Insufficient comparable data for variance calculation."}
        </td>
      </tr>
    </tbody>
  </table>`;

  const renderObsRows = (list, includeReason = false) =>
    list
      .map(({ observation: o, normalized: n }, idx) => {
        const adj = Number(n.shippingCost ?? 0) + Number(n.installationCost ?? 0) + Number(n.otherCosts ?? 0);
        const vatNote = n.vatIncluded ? "Incl." : `Excl. (+${formatPeso(n.vatAdjustmentApplied)})`;
        const reasonCell = includeReason
          ? `<td>${escapeHtml(o.excludedFromAnalysis ? `Excluded: ${o.exclusionReason ?? ""}` : `Non-comparable: ${o.nonComparableReason ?? ""}`)}</td>`
          : "";
        return `<tr>
          <td style="text-align:center">${idx + 1}</td>
          <td><strong>${escapeHtml(o.sourceName || o.supplier?.supplierName || o.sourceType)}</strong>${o.brandModel ? `<br><span style="font-size:8.5pt">${escapeHtml(o.brandModel)}</span>` : ""}${o.observedDate ? `<br><span style="font-size:8pt; color:#555">${escapeHtml(formatDate(o.observedDate))}</span>` : ""}</td>
          <td style="text-align:right">${Number(n.originalQuantity).toLocaleString("en-PH")} ${escapeHtml(o.unit ?? "")}</td>
          <td style="text-align:right">${formatPeso(n.originalUnitPrice)}</td>
          <td style="text-align:center; font-size:8.5pt">${escapeHtml(vatNote)}${adj > 0 ? `<br>+${formatPeso(adj)} add-ons` : ""}</td>
          <td style="text-align:right"><strong>${formatPeso(n.totalNormalizedPrice)}</strong><br><span style="font-size:8pt">${formatPeso(n.normalizedUnitPrice)}/u</span></td>
          ${reasonCell}
        </tr>`;
      })
      .join("");

  const compTable = comparable.length
    ? `<table class="doc-table" style="margin-bottom:8pt">
        <thead>
          <tr>
            <th style="width:5%">#</th>
            <th style="width:27%">Source / Brand / Date</th>
            <th style="width:13%">Qty &amp; Unit</th>
            <th style="width:15%">Quoted Unit</th>
            <th style="width:18%">VAT &amp; Add-ons</th>
            <th style="width:22%">Normalized Total / Unit</th>
          </tr>
        </thead>
        <tbody>${renderObsRows(comparable, false)}</tbody>
      </table>`
    : `<p style="font-size:9.5pt; color:#555">No comparable price observations recorded.</p>`;

  const excludedTable = excludedOrNonComparable.length
    ? `<h4 style="font-size:10pt; margin:8pt 0 4pt">Excluded or Non-Comparable Observations (${excludedOrNonComparable.length})</h4>
      <table class="doc-table" style="margin-bottom:8pt">
        <thead>
          <tr>
            <th style="width:5%">#</th>
            <th style="width:22%">Source</th>
            <th style="width:11%">Qty</th>
            <th style="width:13%">Quoted Unit</th>
            <th style="width:14%">VAT &amp; Add-ons</th>
            <th style="width:15%">Normalized</th>
            <th style="width:20%">Documented Reason</th>
          </tr>
        </thead>
        <tbody>${renderObsRows(excludedOrNonComparable, true)}</tbody>
      </table>`
    : "";

  const warningsHtml = analysis.warnings.length
    ? `<div style="margin-top:4pt; padding:6pt; border:1px solid #bbb; background:#fafafa; font-size:9pt">
        <strong>Automated Price Analysis Notes:</strong>
        <ul style="margin:3pt 0 0 14pt; padding:0">
          ${analysis.warnings.map((w) => `<li>${escapeHtml(w.message)}</li>`).join("")}
        </ul>
      </div>`
    : "";

  return `${statsHtml}${compTable}${excludedTable}${warningsHtml}`;
};

const buildTechnicalFeasibilityTable = (assessment) => {
  if (!assessment) {
    return `<p style="font-size:9.5pt; color:#555">Technical feasibility assessment has not yet been recorded.</p>`;
  }
  const structured = structureAssessment(assessment);
  const flags = structured.observedFacts.problemFlags;
  const activeFlags = [
    flags.tooRestrictive && "Overly restrictive specifications",
    flags.unavailableLocally && "Unavailable locally",
    flags.requiresSpecializedInstallation && "Requires specialized installation",
    flags.incompatibleEquipment && "Compatibility concerns with existing equipment",
    flags.limitedSpareParts && "Limited replacement / spare parts",
    flags.excessiveDeliveryPeriod && "Excessive delivery lead time",
  ].filter(Boolean);

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:28%">Assessment Dimension</th>
        <th style="width:72%">Recorded Findings</th>
      </tr>
    </thead>
    <tbody>
      <tr><td><strong>Observed Market Facts</strong></td><td>${escapeHtml(structured.observedFacts.observedFactsSummary || "—")}</td></tr>
      <tr><td><strong>Proposed vs. Market-Available Specs</strong></td><td><strong>Proposed:</strong> ${escapeHtml(structured.observedFacts.proposedSpecs || "—")}<br><strong>Market Available:</strong> ${escapeHtml(structured.observedFacts.marketAvailableSpecs || "—")}${structured.observedFacts.alternativeSpecs ? `<br><strong>Alternatives:</strong> ${escapeHtml(structured.observedFacts.alternativeSpecs)}` : ""}</td></tr>
      <tr><td><strong>Technical Problem Flags</strong></td><td>${activeFlags.length ? activeFlags.map(escapeHtml).join("; ") : "No adverse technical problem flags checked."}</td></tr>
      <tr><td><strong>Compatibility, Maintenance &amp; Warranty</strong></td><td>${escapeHtml([structured.observedFacts.compatibilityConcerns && `Compatibility: ${structured.observedFacts.compatibilityConcerns}`, structured.observedFacts.maintenanceRequirements && `Maintenance: ${structured.observedFacts.maintenanceRequirements}`, structured.observedFacts.warrantyConsiderations && `Warranty: ${structured.observedFacts.warrantyConsiderations}`, structured.observedFacts.technicalLimitations && `Limitations: ${structured.observedFacts.technicalLimitations}`].filter(Boolean).join(" | ") || "—")}</td></tr>
      <tr><td><strong>Officer Conclusions</strong></td><td>Market available: <strong>${escapeHtml(boolText(structured.officerConclusions.isMarketAvailable))}</strong> · Sufficient suppliers: <strong>${escapeHtml(boolText(structured.officerConclusions.sufficientSuppliers))}</strong> · Specs feasible: <strong>${escapeHtml(boolText(structured.officerConclusions.specsFeasible))}</strong> · ABC supported: <strong>${escapeHtml(boolText(structured.officerConclusions.abcSupportedByEvidence))}</strong> · Spec adjustments recommended: <strong>${escapeHtml(boolText(structured.officerConclusions.specAdjustmentsRecommended))}</strong>${structured.officerConclusions.conclusionExplanation ? `<br>${escapeHtml(structured.officerConclusions.conclusionExplanation)}` : ""}</td></tr>
      <tr><td><strong>Recommendations for PPMP</strong></td><td>${escapeHtml([structured.officerConclusions.recommendations, structured.officerConclusions.specAdjustmentRecommendations].filter(Boolean).join(" | ") || "—")}</td></tr>
    </tbody>
  </table>`;
};

const buildRiskIndicatorsTable = (risks = []) => {
  if (!risks.length) {
    return `<p style="font-size:9.5pt; color:#555">No system or manual risk indicators recorded for this study.</p>`;
  }
  const rowsHtml = risks
    .map(
      (r, idx) => `<tr>
      <td style="text-align:center">${idx + 1}</td>
      <td style="text-align:center; text-transform:uppercase; font-weight:bold">${escapeHtml(r.severity ?? "medium")}</td>
      <td style="text-align:center">${escapeHtml(r.source === "system" ? "System" : "Manual")}</td>
      <td><strong>${escapeHtml(r.title)}</strong>${r.explanation ? `<br><span style="font-size:8.5pt">${escapeHtml(r.explanation)}</span>` : ""}</td>
      <td>${escapeHtml(r.suggestedAction || "—")}${r.mitigationNotes ? `<br><strong>Mitigation:</strong> ${escapeHtml(r.mitigationNotes)}` : ""}</td>
    </tr>`
    )
    .join("");

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:6%">#</th>
        <th style="width:11%">Severity</th>
        <th style="width:10%">Source</th>
        <th style="width:38%">Risk Indicator &amp; Explanation</th>
        <th style="width:35%">Suggested Action / Mitigation</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

const buildEvidenceIndexTable = (evidenceLinks = []) => {
  if (!evidenceLinks.length) {
    return `<p style="font-size:9.5pt; color:#555">No supporting evidence attachments indexed.</p>`;
  }
  const rowsHtml = evidenceLinks
    .map(
      (ev, idx) => `<tr>
      <td style="text-align:center">${idx + 1}</td>
      <td><strong>${escapeHtml(ev.document?.filename || `Document #${ev.documentId}`)}</strong>${ev.description ? `<br><span style="font-size:8.5pt">${escapeHtml(ev.description)}</span>` : ""}</td>
      <td>${escapeHtml(EVIDENCE_CATEGORY_LABELS[ev.evidenceCategory] ?? ev.evidenceCategory ?? "Other")}</td>
      <td>${escapeHtml(ev.sourceName || ev.relatedSupplier?.supplierName || "—")}${ev.obtainedDate ? `<br><span style="font-size:8pt">${escapeHtml(formatDate(ev.obtainedDate))}</span>` : ""}</td>
      <td style="font-size:8pt">${ev.document?.checksum ? escapeHtml(`${String(ev.document.checksum).slice(0, 16)}…`) : "—"}${ev.preservedOnRevision ? `<br>Preserved (v${escapeHtml(ev.studyVersion)})` : ` (v${escapeHtml(ev.studyVersion ?? 1)})`}</td>
    </tr>`
    )
    .join("");

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:6%">#</th>
        <th style="width:32%">File &amp; Description</th>
        <th style="width:18%">Category</th>
        <th style="width:22%">Source &amp; Date</th>
        <th style="width:22%">SHA-256 / Version</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

const buildReviewHistoryTable = (reviews = []) => {
  if (!reviews.length) {
    return `<p style="font-size:9.5pt; color:#555">No submission or BAC review actions recorded yet.</p>`;
  }
  const ordered = [...reviews].sort(
    (a, b) => new Date(a.reviewedAt ?? 0) - new Date(b.reviewedAt ?? 0) || Number(a.id ?? 0) - Number(b.id ?? 0)
  );
  const rowsHtml = ordered
    .map(
      (rev) => `<tr>
      <td style="text-align:center">v${escapeHtml(rev.studyVersion ?? 1)}</td>
      <td style="text-transform:capitalize"><strong>${escapeHtml(rev.action)}</strong></td>
      <td>${escapeHtml(rev.reviewer?.name || `User #${rev.reviewerId}`)}</td>
      <td>${escapeHtml(STATUS_LABELS[rev.previousStatus] ?? rev.previousStatus ?? "—")} &#8594; ${escapeHtml(STATUS_LABELS[rev.newStatus] ?? rev.newStatus ?? "—")}</td>
      <td>${escapeHtml(formatDateTimeManila(rev.reviewedAt))}</td>
      <td>${escapeHtml(rev.remarks || "—")}</td>
    </tr>`
    )
    .join("");

  return `<table class="doc-table">
    <thead>
      <tr>
        <th style="width:7%">Ver.</th>
        <th style="width:12%">Action</th>
        <th style="width:19%">Officer</th>
        <th style="width:22%">Status Transition</th>
        <th style="width:17%">Timestamp (Manila)</th>
        <th style="width:23%">Remarks</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>`;
};

/**
 * Pure builder producing all official GPPB Res. 03-2025 placeholders and
 * supplementary HTML schedules for `documentType: "marketScopingForm"`.
 */
export function buildMarketScopingContext(
  study,
  { lgu = {}, currentUser = null, departmentHead = null, manualValues = {}, documentNo = "", now = new Date() } = {}
) {
  const plain = typeof study?.toJSON === "function" ? study.toJSON() : { ...(study ?? {}) };
  const items = plain.items ?? [];
  const methods = plain.methods ?? [];
  const suppliers = plain.suppliers ?? [];
  const observations = plain.observations ?? [];
  const assessment = plain.assessment ?? null;
  const risks = plain.risks ?? [];
  const reviews = plain.reviews ?? [];
  const evidenceLinks = plain.evidenceLinks ?? [];

  const representative = plain.conductedBy ?? plain.createdBy ?? currentUser;
  const representativeName = representative?.name ?? "";
  const representativePosition =
    String(manualValues?.representative_designation ?? "").trim() ||
    representative?.Role?.name ||
    "End-User Representative";

  const deptHead = departmentHead ?? plain.department?.head ?? null;
  const approvingOfficerName =
    String(manualValues?.approving_officer_name ?? "").trim() ||
    deptHead?.name ||
    plain.completedBy?.name ||
    "______________________________";
  const approvingOfficerDesignation =
    String(manualValues?.approving_officer_designation ?? "").trim() ||
    (deptHead ? `Head, ${plain.department?.name ?? "End-User Unit"}` : "Head, End-User or Implementing Unit");

  const projectTitle = plain.projectName || plain.title || "";
  const estimatedBudget = plain.proposedAbc != null ? formatPeso(plain.proposedAbc) : "To be determined";
  const estimatedBudgetWords = plain.proposedAbc != null ? amountInWords(plain.proposedAbc) : "";

  const expectedDelivery = [plain.expectedDeliveryTimeframe, plain.targetProcurementPeriod]
    .filter(Boolean)
    .join(" — ") || "To be finalized in PPMP";

  const linkedPpmp = plain.appEntry
    ? `${plain.appEntry.projectTitle} (APP #${plain.appEntry.id}, ${plain.appEntry.planCycle ?? "final"})`
    : "Standalone (Pre-PPMP Planning)";

  return {
    lgu_name: lgu.name ?? "Municipality",
    lgu_address: lgu.address ?? "",
    office_name: plain.department?.name ?? "",
    implementing_office: plain.department?.name ?? "",
    project_title: projectTitle,
    abc: estimatedBudget,
    abc_in_words: estimatedBudgetWords,
    procurement_category: CATEGORY_LABELS[plain.category] ?? plain.category ?? "",
    document_no: documentNo || plain.referenceNo || "",
    current_date: formatDate(now),

    ms_reference_no: plain.referenceNo ?? "",
    ms_version: `v${plain.version ?? 1}`,
    ms_status: STATUS_LABELS[plain.status] ?? plain.status ?? "",
    ms_fiscal_year: plain.fiscalYear != null ? String(plain.fiscalYear) : "",
    ms_representative_name: representativeName,
    representative_designation: representativePosition,
    ms_estimated_budget: estimatedBudget,
    ms_estimated_budget_words: estimatedBudgetWords,
    ms_scoping_period: deriveScopingPeriod(plain, methods, observations),
    ms_expected_delivery: expectedDelivery,
    ms_delivery_location: plain.deliveryLocation ?? "Municipal Hall / Project Site",
    ms_linked_ppmp: linkedPpmp,
    ms_valid_until: plain.validUntil ? formatDate(plain.validUntil) : "Not set",

    ms_prepared_by_name: representativeName || "______________________________",
    ms_prepared_by_position: representativePosition,
    ms_prepared_date: formatDate(plain.submittedAt ?? plain.updatedAt ?? plain.createdAt ?? now),

    ms_verified_by_name: plain.verifiedBy?.name ?? "Pending BAC Verification",
    ms_verified_by_position: plain.verifiedBy?.Role?.name ?? "BAC Secretariat / Authorized Reviewer",
    ms_verified_date: plain.verifiedAt ? formatDate(plain.verifiedAt) : "Pending",
    ms_verification_remarks: plain.verificationRemarks ?? "None",

    approving_officer_name: approvingOfficerName,
    approving_officer_designation: approvingOfficerDesignation,
    ms_approved_date: plain.completedAt ? formatDate(plain.completedAt) : formatDate(now),

    ms_recommendations:
      [assessment?.recommendations, assessment?.specAdjustmentRecommendations, assessment?.conclusionExplanation]
        .filter(Boolean)
        .join(" ") || "See Market Scoping Results matrix above.",
    ms_disclaimer: NON_ELIGIBILITY_DISCLAIMER,

    ms_activities_table: buildActivitiesTable(methods, evidenceLinks),
    ms_results_matrix_table: buildResultsMatrixTable(assessment),
    ms_line_items_table: buildLineItemsTable(items),
    ms_supplier_funnel_table: buildSupplierFunnelTable(plain, suppliers),
    ms_price_analysis_table: buildPriceAnalysisTable(plain, observations, items),
    ms_technical_feasibility_table: buildTechnicalFeasibilityTable(assessment),
    ms_risk_indicators_table: buildRiskIndicatorsTable(risks),
    ms_evidence_index_table: buildEvidenceIndexTable(evidenceLinks),
    ms_review_history_table: buildReviewHistoryTable(reviews),
  };
}
