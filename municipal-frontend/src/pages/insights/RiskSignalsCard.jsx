import { ShieldAlert, CalendarClock, Layers, Gavel, CheckCircle2, Info, AlertCircle, Sparkles } from 'lucide-react'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'

const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const SEVERITY_TONES = {
  high: 'danger',
  medium: 'warning',
  low: 'info',
}

const GROUP_META = [
  {
    key: 'reversionRisks',
    title: 'Year-End Reversion & Unprogrammed Budget Feasibility',
    icon: CalendarClock,
    emptyText: 'No unfinished APP lines or unprogrammed enacted appropriations exceed remaining fiscal-year statutory timelines.',
  },
  {
    key: 'splittingRisks',
    title: 'Potential Procurement Splitting',
    icon: Layers,
    emptyText: 'No sub-ceiling requisition clusters exceeded the municipal SVP threshold within 30 days.',
  },
  {
    key: 'biddingRisks',
    title: 'Post-Opening Bid & Competition Signals',
    icon: Gavel,
    emptyText: 'No post-opening ABC clustering, single-bidder, or award concentration flags detected.',
  },
  {
    key: 'operationalRisks',
    title: 'Operational & Statutory Bottlenecks',
    icon: AlertCircle,
    emptyText: 'No pending protests, failed biddings, delayed contracts, stalled requisitions, or EPA award holds detected.',
  },
]

const buildRiskQuestion = (item) => {
  if (item.type === 'unprogrammedReversion') {
    return `Under LGC Sec. 322 and RA 12009, what lawful steps should ${item.departmentCode || 'this office'} take for the unprogrammed ${item.expenseClass === 'capitalOutlay' ? 'Capital Outlay' : 'MOOE/PS'} balance (${peso(item.abc)}) with ${item.daysToYearEnd} days left in the fiscal year?`
  }
  if (item.type === 'reversionFeasibility') {
    return `For "${item.title}" (${item.stageLabel}), what are our compliant RA 12009 and LGC Sec. 322 options given ${item.daysToYearEnd} days remaining vs ~${item.estimatedRemainingDays} statutory days required?`
  }
  if (item.type === 'potentialSplitting') {
    return `Under RA 12009 IRR Sec. 22 and Sec. 34.2, how should BAC and Internal Audit review ${item.departmentCode}'s ${item.prCount} sub-ceiling PRs totaling ${peso(item.combinedAmount)} against our ${peso(item.svpCeiling)} SVP ceiling?`
  }
  if (item.type === 'singleBidderTender') {
    return `Can the municipality lawfully award ${item.referenceNo} as a Single Calculated/Rated Responsive Bid under RA 12009, and what verification steps are mandatory?`
  }
  if (item.type === 'tightAbcClustering' || item.type === 'awardConcentration') {
    return `What fair administrative review steps should BAC and Internal Audit take for this competition health indicator (${item.ruleRef})?`
  }
  if (item.type === 'pendingProtest') {
    return `What are the RA 12009 IRR Sec. 83–85 rules and award restrictions while a protest or reconsideration is pending on ${item.referenceNo}?`
  }
  if (item.type === 'failedBidding') {
    return `What is required after ${item.failedCount} failed bidding attempt(s) on ${item.referenceNo} under RA 12009 IRR Sec. 64 and Sec. 35.1?`
  }
  if (item.type === 'contractDelay') {
    return `How are liquidated damages and the 10% rescission threshold applied to delayed contract ${item.referenceNo} under RA 12009 IRR Sec. 71?`
  }
  if (item.type === 'epaAwardHold') {
    return `What activities are allowed and prohibited for Early Procurement Activity ${item.referenceNo} before the Appropriation Ordinance is enacted under IRR Sec. 7.6?`
  }
  return `What RA 12009 or LGC compliance actions apply to this indicator (${item.ruleRef})?`
}

export default function RiskSignalsCard({ riskSignals, onAskAboutRisk }) {
  if (!riskSignals) return null

  const {
    summary = {},
    sampleAdequacy = {},
    daysToYearEnd,
    fiscalYearProgressPct,
    fiscalYearStatus,
    svpCeiling,
  } = riskSignals
  const total = Number(summary.total ?? 0)
  const high = Number(summary.high ?? 0)
  const medium = Number(summary.medium ?? 0)
  const low = Number(summary.low ?? 0)

  const headerAction = (
    <div className="flex flex-wrap items-center gap-2">
      {high > 0 && (
        <Badge tone="danger" dot>
          {high} high
        </Badge>
      )}
      {medium > 0 && (
        <Badge tone="warning" dot>
          {medium} medium
        </Badge>
      )}
      {low > 0 && (
        <Badge tone="info" dot>
          {low} advisory
        </Badge>
      )}
      {total === 0 && (
        <Badge tone="success" dot>
          No active flags
        </Badge>
      )}
    </div>
  )

  return (
    <Card
      title="Procurement & Year-End Reversion Risk Signals"
      icon={ShieldAlert}
      action={headerAction}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-muted bg-sidebar/60 px-3.5 py-2.5 text-xs text-text-secondary">
        <span>
          Computed deterministically from live MySQL records using RA 12009 thresholds and LGC Sec. 322 rules. Sealed financial bids are strictly excluded.
        </span>
        <div className="flex flex-wrap items-center gap-3 font-medium text-navy">
          {daysToYearEnd !== null && daysToYearEnd !== undefined && (
            <span>
              {fiscalYearStatus === 'past'
                ? 'Fiscal year closed'
                : `${daysToYearEnd} day${daysToYearEnd === 1 ? '' : 's'} left in FY`}
              {fiscalYearStatus === 'active' && fiscalYearProgressPct !== null && fiscalYearProgressPct !== undefined
                ? ` (${fiscalYearProgressPct}% elapsed)`
                : ''}
            </span>
          )}
          {svpCeiling && <span>SVP ceiling: {peso(svpCeiling)}</span>}
        </div>
      </div>

      {sampleAdequacy?.note && (
        <div className="mb-4 flex items-start gap-2 rounded-md border border-info/25 bg-info/10 px-3.5 py-2.5 text-xs text-text-secondary">
          <Info size={14} className="mt-0.5 shrink-0 text-info" />
          <span>{sampleAdequacy.note}</span>
        </div>
      )}

      {total === 0 ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-success/25 bg-success/10 p-4">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" />
          <p className="text-[13px] text-text-secondary">
            No deterministic reversion feasibility, contract-splitting, post-opening pricing, or operational compliance flags were raised for this fiscal year view.
            {daysToYearEnd === null && ' Select a specific fiscal year to run year-end reversion feasibility checks.'}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {GROUP_META.map(({ key, title, icon: Icon, emptyText }) => {
            const items = riskSignals[key] ?? []
            if (items.length === 0 && total > 0) {
              return (
                <div key={key} className="rounded-md border border-border-muted bg-surface px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2 text-xs font-semibold text-navy">
                      <Icon size={14} className="text-text-faint" />
                      {title}
                    </span>
                    <Badge tone="success">Clear</Badge>
                  </div>
                  <p className="mt-1 text-xs text-text-faint">{emptyText}</p>
                </div>
              )
            }

            return (
              <div key={key} className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wide text-navy uppercase">
                    <Icon size={14} className="text-text-faint" />
                    {title}
                  </h3>
                  <span className="text-xs text-text-faint">
                    {items.length} indicator{items.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-lg border border-border-muted bg-surface p-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={SEVERITY_TONES[item.severity] ?? 'neutral'} dot>
                              {item.severity}
                            </Badge>
                            {item.departmentCode && (
                              <span className="font-mono text-xs font-semibold text-navy">
                                {item.departmentCode}
                              </span>
                            )}
                            {item.referenceNo && (
                              <span className="font-mono text-xs font-semibold text-navy">
                                {item.referenceNo}
                              </span>
                            )}
                            {item.ordinanceNo && (
                              <span className="font-mono text-[11px] text-text-faint">
                                {item.ordinanceNo}
                              </span>
                            )}
                            {item.type === 'unprogrammedReversion' && (
                              <Badge tone="warning">Unprogrammed</Badge>
                            )}
                            {item.alreadyObligated === true && (
                              <Badge tone="info">ORS Obligated</Badge>
                            )}
                            {item.revertsAtYearEnd === false &&
                              ['reversionFeasibility', 'unprogrammedReversion'].includes(item.type) && (
                                <Badge tone="info">Continuing CO</Badge>
                              )}
                            {item.revertsAtYearEnd === true &&
                              ['reversionFeasibility', 'unprogrammedReversion'].includes(item.type) && (
                                <Badge tone="danger">Reverts Dec 31</Badge>
                              )}
                            {item.type === 'potentialSplitting' && item.similarityConfidence === 'high' && (
                              <Badge tone="danger">Similar items</Badge>
                            )}
                            {item.type === 'potentialSplitting' && item.similarityConfidence === 'advisory' && (
                              <Badge tone="neutral">Cross-category advisory</Badge>
                            )}
                          </div>
                          <p className="mt-2 text-[13px] leading-relaxed text-navy">{item.summary}</p>
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1.5 text-right">
                          {item.abc > 0 && (
                            <p className="text-xs font-semibold text-navy">
                              {item.type === 'unprogrammedReversion' ? 'Balance ' : 'ABC '}
                              {peso(item.abc)}
                            </p>
                          )}
                          {item.combinedAmount > 0 && (
                            <p className="text-xs font-semibold text-navy">{peso(item.combinedAmount)}</p>
                          )}
                          <p className="text-[11px] text-text-faint">{item.ruleRef}</p>
                          {onAskAboutRisk && (
                            <button
                              type="button"
                              onClick={() => onAskAboutRisk(buildRiskQuestion(item))}
                              className="mt-1 inline-flex items-center gap-1 rounded-md border border-info/30 bg-info/10 px-2 py-0.5 text-[11px] font-medium text-info transition-colors hover:bg-info/15"
                            >
                              <Sparkles size={11} />
                              <span>Ask AI</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </Card>
  )
}
