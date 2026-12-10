import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  X,
  GitCommitHorizontal,
  CheckCircle2,
  Clock,
  CircleDashed,
  ShieldAlert,
  AlertTriangle,
  ExternalLink,
  ArrowRight,
} from 'lucide-react'
import * as appApi from '../../api/appEntries'
import * as budgetApi from '../../api/budgetPreparation'
import * as financeApi from '../../api/finance'
import { usePermissions } from '../../context/usePermissions'
import { canReadRecordPage } from '../../config/recordAccess'
import Badge from '../ui/Badge'
import Button from '../ui/Button'

const peso = (value) =>
  value == null
    ? '—'
    : `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const STAGE_STYLE = {
  completed: { tone: 'success', label: 'Completed', icon: CheckCircle2 },
  inProgress: { tone: 'info', label: 'In progress', icon: Clock },
  restricted: { tone: 'warning', label: 'Restricted', icon: ShieldAlert },
  notStarted: { tone: 'neutral', label: 'Pending', icon: CircleDashed },
}

function StageDetails({ stage }) {
  const { key, record } = stage
  if (stage.status === 'restricted') {
    return (
      <p className="text-xs text-text-faint">
        Restricted under public disclosure / role visibility rules.
      </p>
    )
  }
  if (!record) {
    return (
      <p className="text-xs text-text-faint">
        No linked record recorded at this stage yet.
      </p>
    )
  }

  switch (key) {
    case 'developmentPlan':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p className="font-medium text-navy">{record.title}</p>
          <p>
            Horizon: {record.horizon} · Status: {record.status}
            {record.resolutionNo ? ` · Res. ${record.resolutionNo}` : ''}
          </p>
        </div>
      )
    case 'developmentGoal':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p className="font-medium text-navy">{record.title}</p>
          <p>
            Sector: {record.sector}
            {record.subsector ? ` (${record.subsector})` : ''}
            {record.isMayorPriority ? ` · Mayor Priority #${record.priorityRank ?? '—'}` : ''}
          </p>
        </div>
      )
    case 'aipEntry':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p className="font-medium text-navy">
            {record.reference ? `${record.reference} — ` : ''}
            {record.title}
          </p>
          <p>
            Est. Cost: <strong className="text-navy">{peso(record.estimatedCost)}</strong> · Fund: {record.fund} · Class: {record.expenseClass}
            {record.papCode ? ` · PAP ${record.papCode}` : ''}
          </p>
        </div>
      )
    case 'budgetProposal':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p className="font-medium text-navy">
            {record.title}
            {record.divisionName ? ` · Division: ${record.divisionName}` : ''}
          </p>
          <p>
            Proposed: <strong className="text-navy">{peso(record.proposedAmount)}</strong>
            {record.recommendedAmount != null ? ` · Recommended: ${peso(record.recommendedAmount)}` : ''}
            {record.finalAmount != null ? ` · Final: ${peso(record.finalAmount)}` : ''}
          </p>
          <p className="text-[11px] text-text-faint">
            Proposal status: {record.proposalStatus ?? '—'} · Budget cycle: {record.executiveBudgetStatus ?? '—'}
          </p>
        </div>
      )
    case 'appropriation':
      return (
        <div className="space-y-1.5 text-xs text-text-secondary">
          <p className="font-medium text-navy">
            {record.ordinanceNo} — {record.title}
          </p>
          <p>
            Appropriated: <strong className="text-navy">{peso(record.amount)}</strong> · Status: {record.status}
          </p>
          {record.divisionAllocations?.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {record.divisionAllocations.map((div) => (
                <span
                  key={div.id}
                  className="rounded border border-border-muted bg-sidebar px-2 py-0.5 text-[11px] text-navy"
                >
                  {div.divisionName}: {peso(div.allocatedAmount)} ({div.status})
                </span>
              ))}
            </div>
          )}
        </div>
      )
    case 'indicativePpmp':
    case 'finalApp':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p className="font-medium text-navy">
            #{record.id} — {record.projectTitle}
          </p>
          <p>
            ABC: <strong className="text-navy">{peso(record.abc)}</strong> · Stage: {record.planStage} · Status: {record.status}
            {record.earlyProcurement ? ' · Early Procurement (EPA)' : ''}
          </p>
          {(record.postedAt || record.gppbSubmittedAt) && (
            <p className="text-[11px] text-text-faint">
              {record.postedAt ? `Posted: ${new Date(record.postedAt).toLocaleDateString('en-PH')}` : ''}
              {record.postedAt && record.gppbSubmittedAt ? ' · ' : ''}
              {record.gppbSubmittedAt ? `GPPB Submitted: ${new Date(record.gppbSubmittedAt).toLocaleDateString('en-PH')}` : ''}
            </p>
          )}
        </div>
      )
    case 'marketScoping':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p className="font-medium text-navy">
            {record.referenceNo}{record.version ? ` v${record.version}` : ''} — {record.title ?? 'Linked study'}
          </p>
          {record.restrictedPricing ? (
            <p className="text-[11px] text-text-faint">Market pricing details require marketScoping.view permission.</p>
          ) : (
            <p>
              Status: {record.status} · Comparable obs: {record.comparableObservationCount ?? 0} · Median:{' '}
              <strong className="text-navy">{peso(record.medianTotalPrice)}</strong> · Capable suppliers:{' '}
              {record.suppliersCapableCount ?? 0}
            </p>
          )}
        </div>
      )
    case 'purchaseRequisition':
      return (
        <div className="space-y-1.5 text-xs text-text-secondary">
          <p>
            {record.count} requisition(s) · Active total: <strong className="text-navy">{peso(record.totalAmount)}</strong>
          </p>
          <div className="space-y-1">
            {record.items.map((pr) => (
              <div key={pr.id} className="rounded border border-border-muted/70 bg-sidebar/40 px-2.5 py-1.5">
                <span className="font-mono text-[11px] font-semibold text-navy">{pr.prNumber}</span>
                <span className="ml-2 text-navy">{peso(pr.totalAmount)}</span>
                <span className="ml-2 text-[11px] text-text-faint">({pr.status}{pr.mode ? ` · ${pr.mode}` : ''})</span>
              </div>
            ))}
          </div>
        </div>
      )
    case 'obligation':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          <p>
            {record.count} ORS record(s) · Active obligated: <strong className="text-navy">{peso(record.activeTotal)}</strong>
          </p>
          {record.items.map((ors) => (
            <p key={ors.id} className="font-mono text-[11px] text-navy">
              {ors.obligationNo}: {peso(ors.amount)} ({ors.status})
              {ors.certifiedByName ? ` — ${ors.certifiedByName}` : ''}
            </p>
          ))}
        </div>
      )
    case 'biddingAndAward':
      return (
        <div className="space-y-1.5 text-xs text-text-secondary">
          {record.solicitations.map((rfq) => (
            <div key={rfq.id} className="rounded border border-border-muted/70 bg-sidebar/40 px-2.5 py-1.5">
              <p className="font-mono text-[11px] font-semibold text-navy">
                {rfq.referenceNo} · {rfq.status} {rfq.mode ? `(${rfq.mode})` : ''}
              </p>
              <p className="text-[11px] text-text-faint">
                Bids: {rfq.bidCount}
                {rfq.isEarlyProcurement ? ' · EPA' : ''}
                {rfq.philgepsReference ? ` · PhilGEPS ${rfq.philgepsReference}` : ''}
              </p>
              {rfq.bids.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1.5">
                  {rfq.bids.map((b, idx) => (
                    <span key={idx} className="rounded bg-surface px-1.5 py-0.5 text-[10px] text-navy">
                      {b.bidder}: {b.amount == null ? 'Sealed' : peso(b.amount)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
          {record.awards.map((award) => (
            <p key={award.id} className="text-xs text-navy">
              <strong>NOA {award.noaNumber}</strong> ({award.awardBasis ?? award.status}) — {award.vendorName ?? 'Vendor'}:{' '}
              <strong>{peso(award.amount)}</strong>
            </p>
          ))}
        </div>
      )
    case 'contractAndPayment':
      return (
        <div className="space-y-1 text-xs text-text-secondary">
          {record.contracts.map((c) => (
            <p key={c.id} className="text-navy">
              <strong>{c.contractNo}</strong> ({c.instrumentType}) — {c.vendorName ?? 'Supplier'}:{' '}
              <strong>{peso(c.amount)}</strong> · Paid {peso(c.amountPaid)} ({c.status})
            </p>
          ))}
          <p className="text-[11px] text-text-faint">
            Deliveries: {record.acceptedDeliveryCount}/{record.deliveryCount} accepted · Invoices: {record.invoiceCount} · Gross disbursed:{' '}
            {peso(record.grossDisbursedTotal)} · Net released: {peso(record.netPaidTotal)}
          </p>
        </div>
      )
    default:
      return null
  }
}

export default function TraceabilityDrawer({ anchor, onClose }) {
  const navigate = useNavigate()
  const permissions = usePermissions()
  const panelRef = useRef(null)
  const [payload, setPayload] = useState(null)
  const [errorState, setErrorState] = useState({ key: null, message: '' })

  const requestKey = anchor?.id ? `${anchor.type}:${anchor.id}` : null

  useEffect(() => {
    if (!anchor?.id) return undefined
    let cancelled = false
    const loader =
      anchor.type === 'budgetProposalLine'
        ? budgetApi.fetchProposalLineTraceability(anchor.id)
        : anchor.type === 'appropriation'
          ? financeApi.fetchAppropriationTraceability(anchor.id)
          : appApi.fetchAppEntryTraceability(anchor.id)

    loader
      .then((res) => {
        if (cancelled) return
        setErrorState({ key: null, message: '' })
        setPayload({ key: `${anchor.type}:${anchor.id}`, data: res })
      })
      .catch((err) => {
        if (cancelled) return
        setErrorState({
          key: `${anchor.type}:${anchor.id}`,
          message: err.response?.data?.message ?? 'Could not load procurement traceability chain.',
        })
      })

    return () => {
      cancelled = true
    }
  }, [anchor])

  useEffect(() => {
    if (!requestKey) return undefined
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const previousFocus = document.activeElement
    panelRef.current?.focus()

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [requestKey, onClose])

  const permList = useMemo(() => [...(permissions?.all ?? [])], [permissions])

  if (!requestKey) return null

  const currentError = errorState.key === requestKey ? errorState.message : ''
  const data = payload?.key === requestKey ? payload.data : null
  const loading = !data && !currentError

  const waterfallItems = data
    ? [
        { label: 'AIP Est.', value: data.waterfall.aipEstimatedCost },
        { label: 'Proposed', value: data.waterfall.proposedAmount },
        { label: 'Final Prop.', value: data.waterfall.finalProposalAmount },
        { label: 'Appropriated', value: data.waterfall.appropriatedAmount },
        { label: 'Indicative PPMP', value: data.waterfall.indicativeAbc },
        { label: 'Final APP', value: data.waterfall.finalAbc },
        ...(data.waterfall.marketScopingMedian != null
          ? [{ label: 'Market Median', value: data.waterfall.marketScopingMedian }]
          : []),
        { label: 'Obligated (ORS)', value: data.waterfall.obligatedTotal },
        { label: 'Awarded', value: data.waterfall.awardedTotal },
        { label: 'Net Paid', value: data.waterfall.netPaidTotal },
      ]
    : []

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Proposals to procurement traceability"
        className="flex h-full w-full max-w-2xl flex-col border-l border-border-muted bg-surface shadow-2xl focus:outline-none"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-border-muted px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-[11px] font-medium tracking-[0.04em] text-text-secondary uppercase">
              <GitCommitHorizontal size={14} className="text-accent" />
              Proposals-to-Procurement Traceability
            </div>
            <h2 className="mt-1 truncate text-base font-bold text-navy">
              {data?.anchor?.title ?? anchor.label ?? 'Loading traceability…'}
            </h2>
            {data?.anchor && (
              <p className="mt-0.5 text-xs text-text-faint">
                {data.anchor.fiscalYear ? `FY ${data.anchor.fiscalYear}` : ''}
                {data.anchor.departmentName ? ` · ${data.anchor.departmentCode ?? ''} ${data.anchor.departmentName}` : ''}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close traceability drawer"
            className="rounded-md p-1.5 text-text-secondary hover:bg-sidebar hover:text-navy"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {loading && (
            <p className="py-12 text-center text-sm text-text-faint">
              Resolving statutory planning, budget, procurement, and disbursement links…
            </p>
          )}

          {currentError && (
            <div role="alert" className="rounded-lg border border-danger/25 bg-danger/10 p-4 text-sm text-danger">
              {currentError}
            </div>
          )}

          {data && (
            <>
              {data.warnings?.length > 0 && (
                <div className="space-y-2">
                  {data.warnings.map((w, index) => (
                    <div
                      key={`${w.code}-${index}`}
                      className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-navy"
                    >
                      <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" />
                      <span>{w.message}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Budget Waterfall */}
              <div className="rounded-lg border border-border-muted bg-sidebar/40 p-3.5">
                <p className="mb-2.5 text-[11px] font-semibold tracking-[0.04em] text-text-secondary uppercase">
                  Financial Progression Waterfall
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {waterfallItems.map((item) => (
                    <div key={item.label} className="rounded border border-border-muted bg-surface px-2.5 py-2">
                      <p className="text-[10px] font-medium tracking-[0.02em] text-text-faint uppercase">
                        {item.label}
                      </p>
                      <p className="mt-0.5 text-xs font-semibold tabular-nums text-navy">
                        {peso(item.value)}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 12-stage chronological lineage */}
              <div>
                <p className="mb-3 text-[11px] font-semibold tracking-[0.04em] text-text-secondary uppercase">
                  End-to-End Statutory Lineage ({data.stages.filter((s) => s.status !== 'notStarted').length} of {data.stages.length} stages active)
                </p>
                <ol className="space-y-2.5">
                  {data.stages.map((stage) => {
                    const style = STAGE_STYLE[stage.status] ?? STAGE_STYLE.notStarted
                    const Icon = style.icon
                    const baseRoute = stage.route?.split('?')[0]
                    const canNavigate = baseRoute && canReadRecordPage(baseRoute, permList)
                    return (
                      <li
                        key={stage.key}
                        className="rounded-lg border border-border-muted bg-surface p-3.5 transition-colors hover:border-navy/30"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-sidebar text-[11px] font-bold text-navy">
                              {stage.order}
                            </span>
                            <Icon size={15} className="text-navy" />
                            <h3 className="text-[13px] font-semibold text-navy">{stage.title}</h3>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge tone={style.tone}>{style.label}</Badge>
                            {canNavigate && stage.status !== 'restricted' && (
                              <button
                                type="button"
                                onClick={() => {
                                  onClose()
                                  navigate(stage.route)
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:underline"
                              >
                                Open
                                <ExternalLink size={11} />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="mt-2 pl-7">
                          <StageDetails stage={stage} />
                        </div>
                      </li>
                    )
                  })}
                </ol>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-border-muted bg-sidebar/40 px-5 py-3 text-xs text-text-faint">
          <span className="inline-flex items-center gap-1">
            CDP <ArrowRight size={11} /> Budget Proposal <ArrowRight size={11} /> PPMP/APP <ArrowRight size={11} /> PR/ORS <ArrowRight size={11} /> Payment
          </span>
          <Button size="sm" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </div>
      </div>
    </div>
  )
}
