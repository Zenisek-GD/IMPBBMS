import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ShieldAlert, CalendarClock, Layers, Gavel, CheckCircle2, Info, AlertCircle, Sparkles, Scale, ExternalLink } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import { resolveSafeDssRoute, labelForDssRoute } from '../../config/dssRoutes'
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
    title: 'Year-End Reversion & Unprogrammed Budget',
    shortLabel: 'Year-end reversion',
    icon: CalendarClock,
  },
  {
    key: 'splittingRisks',
    title: 'Potential Procurement Splitting',
    shortLabel: 'Procurement splitting',
    icon: Layers,
  },
  {
    key: 'biddingRisks',
    title: 'Post-Opening Bid & Competition Signals',
    shortLabel: 'Post-opening bidding',
    icon: Gavel,
  },
  {
    key: 'operationalRisks',
    title: 'Operational & Statutory Bottlenecks',
    shortLabel: 'Operational bottlenecks',
    icon: AlertCircle,
  },
  {
    key: 'marketScopingRisks',
    title: 'Market Scoping & Pre-Planning Readiness',
    shortLabel: 'Market scoping',
    icon: Scale,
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
  if (item.type === 'missingMarketScoping') {
    return `Under RA 12009 Sec. 10 and GPPB Res. 03-2025, what market scoping documentation should ${item.departmentCode || 'the procuring unit'} complete before advancing "${item.projectTitle || 'this APP item'}"?`
  }
  if (item.type === 'abcAboveMarketMedian') {
    return `Why does proposed ABC (${peso(item.abc)}) for ${item.referenceNo} exceed the comparable market median (${peso(item.medianTotalPrice)}), and what justification or adjustment is required under RA 12009 IRR Sec. 10.4?`
  }
  if (item.type === 'singleSourceMarketRisk') {
    return `Market scoping ${item.referenceNo} found limited capable suppliers (${item.suppliersCapableCount ?? 1}). Does this automatically make Direct Contracting valid under RA 12009, or what further market validation is required?`
  }
  if (String(item.type || '').startsWith('marketScoping') || item.marketScopingId) {
    return `Under RA 12009 Sec. 10 and IRR Sec. 10.4, how should we address "${item.title || item.type}" for ${item.referenceNo || item.projectTitle || 'this market scoping study'}?`
  }
  return `What RA 12009 or LGC compliance actions apply to this indicator (${item.ruleRef})?`
}

const routeForRiskItem = (item) => {
  if (!item) return null
  if (item.marketScopingId) return `/market-scoping/${item.marketScopingId}`
  switch (item.type) {
    case 'unprogrammedReversion':
      return '/budget/appropriations'
    case 'reversionFeasibility':
      return '/budget/unexpended'
    case 'potentialSplitting':
    case 'stalledRequisition':
      return '/purchase-requisitions'
    case 'pendingProtest':
      return '/protests'
    case 'failedBidding':
    case 'singleBidderTender':
    case 'tightAbcClustering':
    case 'awardConcentration':
    case 'epaAwardHold':
      return '/secretariat/rfq'
    case 'contractDelay':
      return '/contracts'
    case 'missingMarketScoping':
      return '/app-entries'
    default:
      if (String(item.type || '').startsWith('marketScoping')) return '/market-scoping'
      return null
  }
}

export default function RiskSignalsCard({ riskSignals, onAskAboutRisk }) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const roleKey = user?.role ?? user?.Role?.key ?? ''
  const permissionsKey = (user?.permissions ?? []).join(',')
  const userPermissions = useMemo(
    () => (permissionsKey ? permissionsKey.split(',') : []),
    [permissionsKey]
  )

  if (!riskSignals) return null

  const {
    summary = {},
    sampleAdequacy = {},
    daysToYearEnd,
    svpCeiling,
  } = riskSignals
  const total = Number(summary.total ?? 0)
  const high = Number(summary.high ?? 0)
  const medium = Number(summary.medium ?? 0)
  const low = Number(summary.low ?? 0)

  const activeGroups = GROUP_META.filter(({ key }) => (riskSignals[key]?.length ?? 0) > 0)
  const clearGroups = GROUP_META.filter(({ key }) => (riskSignals[key]?.length ?? 0) === 0)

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
          All clear
        </Badge>
      )}
    </div>
  )

  return (
    <Card
      title="Detected Risk Signals"
      icon={ShieldAlert}
      action={headerAction}
    >
      <p className="text-xs text-text-secondary">
        Checked deterministically against live municipal records using RA 12009 thresholds and LGC Sec. 322 rules. Sealed bids are never read.
        {svpCeiling ? ` SVP ceiling: ${peso(svpCeiling)}.` : ''}
      </p>

      {sampleAdequacy?.note && (
        <div className="mt-3 flex items-start gap-2 rounded-md border border-info/25 bg-info/10 px-3 py-2 text-xs text-text-secondary">
          <Info size={14} className="mt-0.5 shrink-0 text-info" />
          <span>{sampleAdequacy.note}</span>
        </div>
      )}

      {total === 0 ? (
        <div className="mt-4 flex items-start gap-2.5 rounded-md border border-success/25 bg-success/10 p-4">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" />
          <p className="text-[13px] text-text-secondary">
            No reversion feasibility, contract-splitting, post-opening bidding, operational, or market scoping compliance flags for this view.
            {daysToYearEnd === null && ' Select a specific fiscal year to run year-end reversion checks.'}
          </p>
        </div>
      ) : (
        <div className="mt-4 space-y-6">
          {activeGroups.map(({ key, title, icon: Icon }) => {
            const items = riskSignals[key] ?? []
            return (
              <div key={key}>
                <div className="flex items-center justify-between gap-2 border-b border-border-muted pb-2">
                  <h3 className="flex items-center gap-2 text-[13px] font-semibold text-navy">
                    <Icon size={14} className="text-text-faint" />
                    {title}
                  </h3>
                  <span className="tabular-nums text-xs text-text-faint">
                    {items.length} flag{items.length === 1 ? '' : 's'}
                  </span>
                </div>

                <ul className="divide-y divide-border-muted">
                  {items.map((item) => (
                    <li key={item.id} className="py-3.5 last:pb-1">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={SEVERITY_TONES[item.severity] ?? 'neutral'} dot>
                              {item.severity}
                            </Badge>
                            {item.departmentCode && (
                              <span className="text-xs font-semibold text-navy">{item.departmentCode}</span>
                            )}
                            {item.referenceNo && (
                              <span className="text-xs font-semibold text-navy">{item.referenceNo}</span>
                            )}
                            {item.ordinanceNo && (
                              <span className="text-xs text-text-faint">{item.ordinanceNo}</span>
                            )}
                            {item.revertsAtYearEnd === true &&
                              ['reversionFeasibility', 'unprogrammedReversion'].includes(item.type) && (
                                <Badge tone="danger">Reverts Dec 31</Badge>
                              )}
                            {item.revertsAtYearEnd === false &&
                              ['reversionFeasibility', 'unprogrammedReversion'].includes(item.type) && (
                                <Badge tone="info">Continuing CO</Badge>
                              )}
                            {item.type === 'potentialSplitting' && item.similarityConfidence === 'high' && (
                              <Badge tone="danger">Similar items</Badge>
                            )}
                          </div>
                          <p className="mt-1.5 max-w-[72ch] text-[13px] leading-relaxed text-navy">
                            {item.summary}
                          </p>
                          {item.suggestedAction && (
                            <p className="mt-1 max-w-[72ch] text-xs text-text-secondary">
                              Suggested action: {item.suggestedAction}
                            </p>
                          )}
                          <p className="mt-1 text-[11.5px] text-text-faint">{item.ruleRef}</p>
                        </div>

                        <div className="flex shrink-0 items-center justify-between gap-3 sm:flex-col sm:items-end sm:justify-start sm:text-right">
                          {item.abc > 0 && (
                            <p className="tabular-nums text-[13px] font-semibold text-navy">
                              {peso(item.abc)}
                            </p>
                          )}
                          {item.combinedAmount > 0 && (
                            <p className="tabular-nums text-[13px] font-semibold text-navy">
                              {peso(item.combinedAmount)}
                            </p>
                          )}
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {(() => {
                              const target = routeForRiskItem(item)
                              const safeRoute = resolveSafeDssRoute(target, roleKey, userPermissions)
                              if (!safeRoute || safeRoute === '/dss') return null
                              return (
                                <button
                                  type="button"
                                  onClick={() => navigate(safeRoute)}
                                  className="inline-flex items-center gap-1 rounded-md border border-border-muted bg-surface px-2.5 py-1 text-xs font-medium text-navy transition-colors hover:border-accent hover:text-accent"
                                >
                                  <span>Open {labelForDssRoute(safeRoute)}</span>
                                  <ExternalLink size={11} />
                                </button>
                              )
                            })()}
                            {onAskAboutRisk && (
                              <button
                                type="button"
                                onClick={() => onAskAboutRisk(buildRiskQuestion(item))}
                                className="inline-flex items-center gap-1 rounded-md border border-info/30 bg-info/10 px-2.5 py-1 text-xs font-medium text-info transition-colors hover:bg-info/15"
                              >
                                <Sparkles size={12} />
                                <span>Ask AI</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )
          })}

          {clearGroups.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 border-t border-border-muted pt-3 text-xs text-text-faint">
              <CheckCircle2 size={13} className="shrink-0 text-success" />
              <span>
                Clear checks: {clearGroups.map((g) => g.shortLabel).join(' · ')}
              </span>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
