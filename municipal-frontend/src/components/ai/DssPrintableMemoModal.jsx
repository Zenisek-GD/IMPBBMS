import { useMemo, useRef } from 'react'
import { Printer, FileText } from 'lucide-react'
import { SYSTEM_NAME, SYSTEM_TITLE } from '../../config/branding'
import Modal from '../ui/Modal'
import Button from '../ui/Button'

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')

const peso = (value) =>
  `₱${Number(value ?? 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`

const pct = (ratio) => `${(Number(ratio ?? 0) * 100).toFixed(1)}%`

const flattenTopRisks = (riskSignals) => {
  if (!riskSignals) return []
  const groups = [
    ['Reversion', riskSignals.reversionRisks ?? []],
    ['Splitting', riskSignals.splittingRisks ?? []],
    ['Bidding', riskSignals.biddingRisks ?? []],
    ['Operational', riskSignals.operationalRisks ?? []],
    ['Market Scoping', riskSignals.marketScopingRisks ?? []],
  ]
  const rows = []
  for (const [category, list] of groups) {
    for (const item of list) {
      rows.push({
        category,
        severity: String(item.severity ?? 'low').toUpperCase(),
        ref: item.referenceNo || item.departmentCode || item.ordinanceNo || '—',
        summary: item.summary || item.title || '',
        amount: item.abc || item.combinedAmount || null,
        ruleRef: item.ruleRef || '',
      })
    }
  }
  const order = { HIGH: 0, MEDIUM: 1, LOW: 2 }
  return rows.sort((a, b) => (order[a.severity] ?? 3) - (order[b.severity] ?? 3)).slice(0, 15)
}

function buildMemoHtml({
  fiscalYear,
  headline,
  brief,
  riskSignals,
  expenseClassBreakdown,
  yoyComparison,
  lguThresholds,
  user,
}) {
  const fyLabel = String(fiscalYear) === 'all' ? 'All Fiscal Years (Combined)' : `Fiscal Year ${fiscalYear}`
  const generatedLabel = new Date().toLocaleString('en-PH', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
  const officerName = user?.name || 'Authorized Municipal Officer'
  const roleLabel = brief?.roleLabel || user?.roleName || user?.role || 'Municipal Officer'
  const totalAppropriated = Number(headline?.totalAppropriated ?? 0)
  const totalObligated = Number(headline?.totalObligated ?? 0)
  const totalGrossExpenses = Number(headline?.totalGrossExpenses ?? 0)
  const obligationRate =
    headline?.obligationRate != null
      ? Number(headline.obligationRate)
      : totalAppropriated > 0
        ? totalObligated / totalAppropriated
        : 0
  const utilisationRatio = Number(headline?.utilisationRatio ?? 0)
  const unobligated = Math.max(0, totalAppropriated - totalObligated)

  const summary = riskSignals?.summary ?? {}
  const topRisks = flattenTopRisks(riskSignals)
  const priorities = Array.isArray(brief?.priorities) ? brief.priorities : []
  const citations = Array.isArray(brief?.citations) ? brief.citations : []
  const classes = Array.isArray(expenseClassBreakdown) ? expenseClassBreakdown : []

  const priorityRowsHtml = priorities.length
    ? priorities
        .map(
          (p, i) => `
      <tr>
        <td class="num">${i + 1}</td>
        <td><span class="pill pill-${escapeHtml(String(p.severity || 'low').toLowerCase())}">${escapeHtml(String(p.severity || 'low').toUpperCase())}</span></td>
        <td>
          <strong>${escapeHtml(p.title)}</strong>
          <div class="muted">${escapeHtml(p.explanation)}</div>
          <div class="next-step"><strong>Recommended Action:</strong> ${escapeHtml(p.recommendedAction)}</div>
          ${Array.isArray(p.citations) && p.citations.length ? `<div class="cite-tags">${p.citations.map((c) => `<span>${escapeHtml(c)}</span>`).join(' ')}</div>` : ''}
        </td>
      </tr>`
        )
        .join('')
    : `<tr><td colspan="3" class="muted">No urgent priority actions recorded for this period.</td></tr>`

  const classRowsHtml = classes.length
    ? classes
        .map(
          (c) => `
      <tr>
        <td><strong>${escapeHtml(c.label)}</strong><div class="tiny">${c.revertsAtYearEnd ? 'Reverts Dec 31 (LGC Sec. 322)' : 'Continuing (LGC Sec. 322)'}</div></td>
        <td class="num">${escapeHtml(peso(c.appropriated))}</td>
        <td class="num">${escapeHtml(peso(c.obligated))} (${escapeHtml(pct(c.obligationRate))})</td>
        <td class="num">${escapeHtml(peso(c.grossExpenses))}</td>
        <td class="num">${escapeHtml(peso(c.unobligated))}</td>
      </tr>`
        )
        .join('')
    : ''

  const riskRowsHtml = topRisks.length
    ? topRisks
        .map(
          (r) => `
      <tr>
        <td><span class="pill pill-${escapeHtml(r.severity.toLowerCase())}">${escapeHtml(r.severity)}</span></td>
        <td>${escapeHtml(r.category)}</td>
        <td>${escapeHtml(r.ref)}</td>
        <td>${escapeHtml(r.summary)}<div class="tiny">${escapeHtml(r.ruleRef)}</div></td>
        <td class="num">${r.amount ? escapeHtml(peso(r.amount)) : '—'}</td>
      </tr>`
        )
        .join('')
    : `<tr><td colspan="5" class="muted">All deterministic RA 12009 / LGC Sec. 322 risk checks are clear.</td></tr>`

  const citationItemsHtml = citations.length
    ? citations
        .map(
          (c) => `<li><strong>${escapeHtml(c.law)} — ${escapeHtml(c.sectionRef)}</strong>: ${escapeHtml(c.title)}</li>`
        )
        .join('')
    : `<li class="muted">Deterministic live rule snapshot — statutory sections are referenced inline above.</li>`

  const yoyNote = yoyComparison?.available
    ? `FY ${yoyComparison.currentFiscalYear} obligation rate is ${pct(yoyComparison.current?.obligationRate)} vs. ${pct(yoyComparison.previous?.obligationRate)} in FY ${yoyComparison.previousFiscalYear} (${yoyComparison.obligationRateDeltaPctPts >= 0 ? '+' : ''}${yoyComparison.obligationRateDeltaPctPts} percentage points).`
    : yoyComparison?.reason || ''

  const disclaimer =
    brief?.advisoryDisclaimer ||
    `Advisory Decision Support only. Figures are computed deterministically by ${SYSTEM_NAME} and interpretations are grounded in indexed RA 12009 IRR and LGC provisions. Final approvals, evaluations, and awards remain strictly with authorized municipal officers.`

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Executive Compliance Memorandum — ${escapeHtml(fyLabel)}</title>
<style>
  @page { size: A4; margin: 16mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #0F2942; font-size: 11px; line-height: 1.45; margin: 0; padding: 18px; background: #fff; }
  .header { border-bottom: 2px solid #0F2942; padding-bottom: 10px; margin-bottom: 14px; text-align: center; }
  .header .rep { font-size: 10px; letter-spacing: 0.08em; text-transform: uppercase; color: #475569; }
  .header .lgu { font-size: 14px; font-weight: 700; margin-top: 2px; }
  .header .doc { font-size: 12px; font-weight: 700; margin-top: 6px; letter-spacing: 0.04em; color: #1D4ED8; }
  .meta { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 10.5px; }
  .meta td { padding: 4px 8px; border: 1px solid #CBD5E1; }
  .meta td.label { width: 18%; background: #F8FAFC; font-weight: 600; color: #334155; }
  h2 { font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.04em; color: #0F2942; border-bottom: 1px solid #CBD5E1; padding-bottom: 3px; margin: 16px 0 8px; }
  .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 10px; }
  .kpi { border: 1px solid #CBD5E1; border-radius: 4px; padding: 8px; background: #F8FAFC; }
  .kpi .k-label { font-size: 9.5px; color: #64748B; text-transform: uppercase; }
  .kpi .k-val { font-size: 13px; font-weight: 700; margin-top: 2px; font-variant-numeric: tabular-nums; }
  .kpi .k-sub { font-size: 9.5px; color: #475569; margin-top: 2px; }
  .summary-box { border-left: 3px solid #1D4ED8; background: #F8FAFC; padding: 8px 10px; margin-bottom: 10px; font-size: 11px; }
  table.data { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 10px; }
  table.data th { background: #0F2942; color: #fff; text-align: left; padding: 5px 7px; font-weight: 600; }
  table.data td { border: 1px solid #CBD5E1; padding: 5px 7px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .muted { color: #475569; margin-top: 3px; }
  .tiny { font-size: 9px; color: #64748B; margin-top: 2px; }
  .next-step { margin-top: 4px; color: #0F2942; }
  .cite-tags { margin-top: 4px; }
  .cite-tags span { display: inline-block; background: #EFF6FF; border: 1px solid #BFDBFE; color: #1D4ED8; padding: 1px 5px; border-radius: 3px; font-size: 9px; margin-right: 4px; }
  .pill { display: inline-block; padding: 1px 6px; border-radius: 999px; font-size: 9px; font-weight: 700; }
  .pill-high { background: #FEE2E2; color: #B91C1C; }
  .pill-medium { background: #FEF3C7; color: #B45309; }
  .pill-low { background: #E0F2FE; color: #0369A1; }
  ul.cites { margin: 4px 0 0 18px; padding: 0; font-size: 10px; }
  ul.cites li { margin-bottom: 3px; }
  .disclaimer { margin-top: 16px; border: 1px solid #CBD5E1; background: #FFFBEB; padding: 8px 10px; font-size: 9.5px; color: #78350F; }
  .sig-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 28px; margin-top: 24px; page-break-inside: avoid; }
  .sig-box { border-top: 1px solid #334155; padding-top: 4px; font-size: 10px; }
  @media print { body { padding: 0; } }
</style>
</head>
<body>
  <div class="header">
    <div class="rep">Republic of the Philippines · Province of Oriental Mindoro</div>
    <div class="lgu">Municipality of Roxas — ${escapeHtml(SYSTEM_TITLE)}</div>
    <div class="doc">EXECUTIVE COMPLIANCE &amp; DECISION SUPPORT MEMORANDUM</div>
  </div>

  <table class="meta">
    <tr>
      <td class="label">Prepared For</td>
      <td>${escapeHtml(officerName)} (${escapeHtml(roleLabel)})</td>
      <td class="label">Fiscal Period</td>
      <td>${escapeHtml(fyLabel)}</td>
    </tr>
    <tr>
      <td class="label">Generated On</td>
      <td>${escapeHtml(generatedLabel)}</td>
      <td class="label">LGU Profile</td>
      <td>${escapeHtml(lguThresholds?.incomeClass || '2nd')} Class ${escapeHtml(lguThresholds?.lguType || 'Municipality')} · SVP Ceiling ${escapeHtml(peso(lguThresholds?.svpCeiling ?? 400000))}</td>
    </tr>
    <tr>
      <td class="label">Governance Basis</td>
      <td>RA 12009 (NGPA) &amp; IRR · RA 7160 (LGC) · RA 10173</td>
      <td class="label">Risk Signal Count</td>
      <td>${Number(summary.total ?? 0)} total (${Number(summary.high ?? 0)} High · ${Number(summary.medium ?? 0)} Medium · ${Number(summary.low ?? 0)} Low)</td>
    </tr>
  </table>

  <h2>1. Fiscal Execution Snapshot</h2>
  <div class="kpi-grid">
    <div class="kpi">
      <div class="k-label">Enacted Appropriations</div>
      <div class="k-val">${escapeHtml(peso(totalAppropriated))}</div>
      <div class="k-sub">Unobligated: ${escapeHtml(peso(unobligated))}</div>
    </div>
    <div class="kpi">
      <div class="k-label">Obligated (ORS)</div>
      <div class="k-val">${escapeHtml(peso(totalObligated))}</div>
      <div class="k-sub">Obligation Rate: ${escapeHtml(pct(obligationRate))}</div>
    </div>
    <div class="kpi">
      <div class="k-label">Gross Expenses</div>
      <div class="k-val">${escapeHtml(peso(totalGrossExpenses))}</div>
      <div class="k-sub">Utilisation Rate: ${escapeHtml(pct(utilisationRatio))}</div>
    </div>
    <div class="kpi">
      <div class="k-label">Procurement Pipeline</div>
      <div class="k-val">${Number(headline?.activeProcurements ?? 0)} Open · ${Number(headline?.awardsIssued ?? 0)} Awarded</div>
      <div class="k-sub">${riskSignals?.daysToYearEnd != null ? `${riskSignals.daysToYearEnd} days remaining to Dec 31` : 'Multi-year view'}</div>
    </div>
  </div>

  ${classes.length ? `
  <table class="data">
    <thead>
      <tr>
        <th>Expense Class (LGC Sec. 322)</th>
        <th class="num">Appropriated</th>
        <th class="num">Obligated (ORS)</th>
        <th class="num">Gross Expenses</th>
        <th class="num">Unobligated</th>
      </tr>
    </thead>
    <tbody>${classRowsHtml}</tbody>
  </table>` : ''}

  ${yoyNote ? `<p class="muted" style="margin-top:6px;"><strong>Year-over-Year Pacing:</strong> ${escapeHtml(yoyNote)}</p>` : ''}

  <h2>2. Priority Compliance Brief</h2>
  <div class="summary-box">${escapeHtml(brief?.executiveSummary || '')}</div>
  <table class="data">
    <thead>
      <tr>
        <th style="width:28px;">#</th>
        <th style="width:70px;">Severity</th>
        <th>Priority Issue, Statutory Basis &amp; Recommended Action</th>
      </tr>
    </thead>
    <tbody>${priorityRowsHtml}</tbody>
  </table>

  <h2>3. Active Deterministic Risk Signals (Anonymized)</h2>
  <table class="data">
    <thead>
      <tr>
        <th style="width:65px;">Severity</th>
        <th style="width:92px;">Category</th>
        <th style="width:88px;">Reference</th>
        <th>Finding &amp; Legal Rule</th>
        <th class="num" style="width:92px;">Amount</th>
      </tr>
    </thead>
    <tbody>${riskRowsHtml}</tbody>
  </table>

  <h2>4. Verified Statutory Citations</h2>
  <ul class="cites">${citationItemsHtml}</ul>

  <div class="disclaimer">
    <strong>ADVISORY DISCLAIMER &amp; PRIVACY NOTICE:</strong> ${escapeHtml(disclaimer)}
    Zero personal contact details, vendor identities, or sealed financial bids are included in this memorandum.
  </div>

  <div class="sig-grid">
    <div class="sig-box">
      <strong>Reviewed By:</strong> ${escapeHtml(officerName)}<br />
      <span class="tiny">${escapeHtml(roleLabel)} · Date: ____________________</span>
    </div>
    <div class="sig-box">
      <strong>Noted For LFC / BAC Action:</strong><br />
      <span class="tiny">Local Finance Committee / Bids and Awards Committee · Date: ____________________</span>
    </div>
  </div>
</body>
</html>`
}

export default function DssPrintableMemoModal({
  fiscalYear,
  headline,
  brief,
  riskSignals,
  expenseClassBreakdown = [],
  yoyComparison = null,
  lguThresholds = null,
  user = null,
  onClose,
}) {
  const iframeRef = useRef(null)

  const memoHtml = useMemo(
    () =>
      buildMemoHtml({
        fiscalYear,
        headline,
        brief,
        riskSignals,
        expenseClassBreakdown,
        yoyComparison,
        lguThresholds,
        user,
      }),
    [fiscalYear, headline, brief, riskSignals, expenseClassBreakdown, yoyComparison, lguThresholds, user]
  )

  const handlePrint = () => {
    try {
      iframeRef.current?.contentWindow?.focus()
      iframeRef.current?.contentWindow?.print()
    } catch {
      window.print()
    }
  }

  return (
    <Modal
      title="Printable Executive Compliance Memorandum"
      subtitle="Formatted for Local Finance Committee (LFC) and BAC review. Contains sanitized deterministic figures and verified citations only."
      onClose={onClose}
      size="2xl"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-muted bg-sidebar/50 px-3 py-2 text-xs text-text-secondary">
          <span className="flex items-center gap-1.5">
            <FileText size={14} className="text-accent" />
            <span>Use Print → Save as PDF for official briefing attachments.</span>
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" icon={Printer} onClick={handlePrint}>
              Print / Save PDF
            </Button>
            <Button size="sm" variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>

        <div className="overflow-hidden rounded-lg border border-border-muted bg-white">
          <iframe
            ref={iframeRef}
            title="Executive Compliance Memorandum Preview"
            srcDoc={memoHtml}
            className="h-[68vh] w-full bg-white"
          />
        </div>
      </div>
    </Modal>
  )
}
