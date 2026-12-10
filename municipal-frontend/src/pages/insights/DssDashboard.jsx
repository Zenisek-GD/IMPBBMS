import { useRef, useState } from 'react'
import { AlertTriangle, BarChart3, CalendarDays, CircleHelp, ClipboardList, Copy, Gavel, Info, MoreHorizontal, Printer, RefreshCw, ShieldAlert, SlidersHorizontal, TrendingUp, Users, Wallet } from 'lucide-react'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import { useActionQueue } from '../../context/useActionQueue'
import { useAuth } from '../../context/useAuth'
import { usePermissions } from '../../context/usePermissions'
import { FLAG_TONES, FLAG_LABELS } from '../../api/insights'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import ProgressRow from '../../components/ui/ProgressRow'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh from '../../components/ui/SortableTh'
import { useTableControls } from '../../components/ui/useTableControls'
import { useBudgetProAssistant } from '../../components/ai/useBudgetProAssistant'
import { fiscalLabel, rankedFindings, peso } from '../../components/ai/dssWorkspace'
import RiskSignalsCard from './RiskSignalsCard'
import { PriorityFindings } from './DssFindings'
import ExecutionRunwayCard from './ExecutionRunwayCard'
import DssExecutiveBrief from './DssExecutiveBrief'
import MethodologyModal from '../../components/ai/MethodologyModal'

const compactPeso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { notation: 'compact', maximumFractionDigits: 2 })}`
const percent = (ratio) => `${(Number(ratio ?? 0) * 100).toFixed(1)}%`

function SummaryCard({ icon: Icon, label, value, detail, tone = 'text-navy' }) {
  return (
    <div className="min-w-0 rounded-xl border border-border-muted bg-surface p-3.5 shadow-sm sm:p-4">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-accent/10 text-accent"><Icon size={16} aria-hidden /></span>
        <h2 className="text-xs font-semibold text-text-secondary sm:text-sm">{label}</h2>
      </div>
      <p className={`mt-2.5 text-xl leading-tight font-semibold tabular-nums sm:text-2xl ${tone}`}>{value}</p>
      <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">{detail}</p>
    </div>
  )
}

function BudgetChart({ headline }) {
  const entries = [
    ['Gross expenses', headline.totalGrossExpenses, headline.utilisationRatio, 'success'],
    ['Obligations', headline.totalObligated, headline.obligationRate, 'navy'],
    ['Unallocated balance', headline.totalAvailable, headline.totalAvailable / headline.totalAppropriated, 'warning'],
  ]
  return (
    <section className="rounded-2xl border border-border-muted bg-surface p-4 shadow-sm sm:p-5" aria-labelledby="budget-utilisation-chart">
      <h2 id="budget-utilisation-chart" className="flex items-center gap-2 text-lg font-semibold text-navy"><BarChart3 size={19} className="text-accent" aria-hidden /> Budget utilisation</h2>
      {Number(headline.totalAppropriated) > 0 ? (
        <>
          <p className="mt-1 text-sm text-text-secondary">Share of {peso(headline.totalAppropriated)} appropriated</p>
          <ul className="mt-4 space-y-3">
            {entries.map(([label, value, ratio, tone]) => (
              <li key={label}>
                <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
                  <span className="font-medium text-navy">{label}</span>
                  <span className="text-text-secondary tabular-nums">{peso(value)} · {percent(ratio)}</span>
                </div>
                <ProgressRow percent={ratio * 100} tone={tone} />
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs leading-relaxed text-text-secondary">Each bar is measured independently against appropriations.</p>
        </>
      ) : <p className="mt-4 rounded-lg bg-sidebar/50 p-3 text-sm text-text-secondary">Waiting for enacted appropriations in this view.</p>}
    </section>
  )
}

export default function DssDashboard() {
  const [detailTab, setDetailTab] = useState('risks')
  const [showMethodology, setShowMethodology] = useState(false)
  const detailsRef = useRef(null)
  const briefRef = useRef(null)
  const actionsRef = useRef(null)
  const toolbarRef = useRef(null)
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const { user } = useAuth()
  const permissions = usePermissions()
  const canViewMethodology = permissions.has('dss.viewMethodology')
  const isAdmin = (user?.role ?? user?.Role?.key) === 'systemAdministrator'
  const { data, error, loading, allowed, canSimulate, openAssistant, openSandbox, refresh } = useBudgetProAssistant()
  const handleAskAboutRisk = allowed ? openAssistant : null

  const flagTable = useTableControls(data?.departmentFlags, {
    searchKeys: ['code', 'name'],
    filters: [{
      key: 'flag', label: 'All flags',
      options: Object.entries(FLAG_LABELS).map(([value, label]) => ({ value, label })),
    }],
    accessors: {
      appropriated: (row) => Number(row.appropriated ?? 0),
      allocated: (row) => Number(row.allocated ?? 0),
      committed: (row) => Number(row.committed ?? 0),
      utilisationRatio: (row) => Number(row.utilisationRatio ?? 0),
      flag: (row) => FLAG_LABELS[row.flag] ?? row.flag,
    },
  })

  const openRiskTab = () => {
    setDetailTab('risks')
    detailsRef.current?.focus({ preventScroll: true })
    detailsRef.current?.scrollIntoView({ block: 'start' })
  }

  const briefAction = (action) => {
    if (actionsRef.current) actionsRef.current.open = false
    if (briefRef.current) briefRef.current.open = true
    toolbarRef.current?.[action]?.()
    if (action !== 'print') briefRef.current?.scrollIntoView({ block: 'nearest' })
  }

  const headline = data?.headline
  const riskSummary = data?.riskSignals?.summary
  const findings = rankedFindings(data?.riskSignals)
  const riskTotal = Number(riskSummary?.total ?? findings.length)
  const waiting = !data?.riskSignals || (!riskTotal && !headline?.totalAppropriated &&
    !Object.values(data?.sampleSize ?? {}).some((value) => Number(value) > 0))
  const daysLeft = data?.riskSignals?.daysToYearEnd
  const fyStatus = data?.riskSignals?.fiscalYearStatus
  const fyPct = data?.riskSignals?.fiscalYearProgressPct
  const maxItemValue = Math.max(...(data?.topItems ?? []).map((item) => item.value), 1)

  const toolbar = (
    <>
      <FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} />
      {canSimulate && <Button size="sm" variant="primary" icon={SlidersHorizontal} onClick={() => openSandbox()}>What-if analysis</Button>}
      <details className="relative" ref={actionsRef}>
        <summary aria-label="More actions" className="grid min-h-10 min-w-10 cursor-pointer list-none place-items-center rounded-md border border-border-muted bg-surface text-navy hover:bg-sidebar [&::-webkit-details-marker]:hidden">
          <MoreHorizontal size={19} aria-hidden />
        </summary>
        <div className="absolute right-0 z-20 mt-2 grid w-48 gap-1 rounded-xl border border-border-muted bg-surface p-1.5 shadow-lg">
          {allowed && <Button variant="ghost" className="justify-start" icon={RefreshCw} onClick={() => { actionsRef.current.open = false; refresh() }}>Refresh data</Button>}
          {data && <Button variant="ghost" className="justify-start" icon={Copy} onClick={() => briefAction('copy')}>Copy brief</Button>}
          {data && <Button variant="ghost" className="justify-start" icon={Printer} onClick={() => briefAction('print')}>Print brief</Button>}
          {canViewMethodology && <Button variant="ghost" className="justify-start" icon={CircleHelp} onClick={() => { actionsRef.current.open = false; setShowMethodology(true) }}>Help &amp; methodology</Button>}
        </div>
      </details>
    </>
  )

  return (
    <DashboardPage className="mx-auto max-w-[96rem]">
      <PageHeader title="Decision Support" subtitle="Review municipal budget performance, procurement, and compliance findings." actions={toolbar} />
      {showMethodology && <MethodologyModal onClose={() => setShowMethodology(false)} />}
      {!data ? loading ? (
        <div role="status" className="space-y-4">
          <span className="sr-only">Loading decision support</span>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-hidden="true">
            {[1, 2, 3, 4].map((index) => <div key={index} className="h-28 motion-safe:animate-pulse rounded-xl border border-border-muted bg-surface" />)}
          </div>
          <div aria-hidden="true" className="h-52 motion-safe:animate-pulse rounded-2xl border border-border-muted bg-surface" />
        </div>
      ) : (
        <div role="alert" className="rounded-xl border border-danger/30 bg-surface p-5">
          <p className="font-semibold text-navy">Decision support unavailable</p>
          <p className="mt-1 text-sm text-text-secondary">{error || 'Your role does not have access to decision support data.'}</p>
          {allowed && <Button className="mt-3" variant="secondary" icon={RefreshCw} onClick={refresh}>Retry</Button>}
        </div>
      ) : <>
      <section aria-label="Municipal summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard icon={ShieldAlert} label="Findings" value={waiting ? 'Waiting for data' : riskTotal || 'No active findings'}
          detail={riskTotal ? `${riskSummary?.high ?? 0} high · ${riskSummary?.medium ?? 0} medium` : waiting ? 'No records to review' : 'Checks completed for this view'}
          tone={riskSummary?.high ? 'text-danger' : riskTotal ? 'text-warning' : 'text-navy'} />
        <SummaryCard icon={Wallet} label="Budget spent" value={compactPeso(headline.totalGrossExpenses)}
          detail={headline.totalAppropriated > 0 ? `${percent(headline.utilisationRatio)} of appropriations` : 'No enacted appropriations'} />
        <SummaryCard icon={CalendarDays} label="Fiscal timeline"
          value={fyStatus === 'future' ? 'Upcoming' : fyStatus === 'past' ? 'Closed' : daysLeft == null ? 'Combined' : `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`}
          detail={fyStatus === 'active' && fyPct != null ? `${fyPct}% of ${fiscalLabel(fiscalYear)} elapsed` : fiscalLabel(fiscalYear)} />
        <SummaryCard icon={Gavel} label="Procurement" value={`${headline.activeProcurements} open`} detail={`${headline.awardsIssued} awarded`} />
      </section>
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]">
        <PriorityFindings findings={findings} total={riskTotal} waiting={waiting} fiscalYear={fiscalYear} onAsk={handleAskAboutRisk} onViewAll={openRiskTab} />
        <BudgetChart headline={headline} />
      </div>

      <section ref={detailsRef} tabIndex={-1} aria-label="Decision support details" className="space-y-4">
        <div role="group" aria-label="Show detailed information" className="inline-flex gap-1 rounded-lg border border-border-muted bg-surface p-1">
          {[['risks', 'Risk Signals', ShieldAlert], ['analytics', 'Supporting Data', BarChart3]].map(([id, label, Icon]) => (
            <Button key={id} size="sm" icon={Icon} variant={detailTab === id ? 'primary' : 'ghost'} aria-pressed={detailTab === id} onClick={() => setDetailTab(id)}>{label}</Button>
          ))}
        </div>
        {detailTab === 'risks' ? (
          <RiskSignalsCard riskSignals={data.riskSignals} waiting={waiting} fiscalYear={fiscalYear} onAskAboutRisk={handleAskAboutRisk} />
        ) : (
          <div className="space-y-5">
            {data.thin && (
              <div className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/10 px-4 py-3 text-xs text-text-secondary">
                <AlertTriangle size={15} className="mt-0.5 shrink-0 text-warning" />
                <span>
                  Only {data.sampleSize.requisitions} requisition(s) recorded so far. Averages and spending patterns below are based on limited history.
                </span>
              </div>
            )}

            {/* Detailed accounting breakdown (preserved cleanly off the top fold) */}
            <ExecutionRunwayCard
              expenseClassBreakdown={data.expenseClassBreakdown ?? []}
              yoyComparison={data.yoyComparison ?? null}
              daysToYearEnd={daysLeft}
              fiscalYear={data.fiscalYear}
              onAskAdvisor={handleAskAboutRisk}
            />

            <div className="overflow-hidden rounded-lg border border-border-muted bg-border-muted shadow-sm">
              <div className="grid grid-cols-2 gap-px sm:grid-cols-3 lg:grid-cols-6">
                {[
                  ['Allocated', peso(data.headline.totalAllocated)],
                  ['APP planned', peso(data.headline.totalPlanned)],
                  ['Net supplier paid', peso(data.headline.totalSupplierPaid)],
                  ['Unpaid obligations', peso(data.headline.totalUnpaid)],
                  ['Taxes withheld', peso(data.headline.totalTaxesWithheld)],
                  ['Retention', peso(data.headline.totalRetention)],
                ].map(([label, value]) => (
                  <div key={label} className="bg-surface px-4 py-3.5">
                    <p className="text-[11.5px] text-text-faint">{label}</p>
                    <p className="tabular-nums mt-1 text-[15px] font-semibold text-navy">{value}</p>
                  </div>
                ))}
              </div>
            </div>

            <Card title="Department Allocation Flags" icon={AlertTriangle} bodyClassName="">
              {data.departmentFlags.length > 0 && (
                <div className="border-b border-border-muted p-4">
                  <TableToolbar {...flagTable.toolbarProps} searchPlaceholder="Search department…" />
                </div>
              )}
              {flagTable.rows.length === 0 ? (
                <p className="px-4 py-8 text-center text-[13px] text-text-faint">
                  {flagTable.totalBeforeFilters === 0
                    ? 'No enacted appropriations recorded for this fiscal year.'
                    : 'No departments match your search or filters.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead className="bg-sidebar">
                      <tr>
                        <SortableTh {...flagTable.sortProps('code')}>Department</SortableTh>
                        <SortableTh {...flagTable.sortProps('appropriated')}>Appropriated</SortableTh>
                        <SortableTh {...flagTable.sortProps('allocated')}>Allocated</SortableTh>
                        <SortableTh {...flagTable.sortProps('committed')}>Committed</SortableTh>
                        <SortableTh {...flagTable.sortProps('utilisationRatio')}>Obligation rate</SortableTh>
                        <SortableTh {...flagTable.sortProps('flag')}>Flag</SortableTh>
                      </tr>
                    </thead>
                    <tbody>
                      {flagTable.pageRows.map((row) => (
                        <tr key={row.departmentId} className="border-t border-border-muted">
                          <td className="px-4 py-3 text-[13px]">
                            <span className="text-xs font-semibold text-navy">{row.code}</span>
                            <p className="text-xs text-text-secondary">{row.name}</p>
                          </td>
                          <td className="tabular-nums px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.appropriated)}</td>
                          <td className="tabular-nums px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.allocated)}</td>
                          <td className="tabular-nums px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.committed)}</td>
                          <td className="tabular-nums px-4 py-3 text-[13px]">{(row.utilisationRatio * 100).toFixed(1)}%</td>
                          <td className="px-4 py-3">
                            <Badge tone={FLAG_TONES[row.flag]}>{FLAG_LABELS[row.flag]}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {flagTable.rows.length > 0 && (
                <Pagination {...flagTable.paginationProps} label="departments" />
              )}
            </Card>

            <div className="grid gap-5 lg:grid-cols-2">
              <Card title="Most Procured (by value)" icon={BarChart3}>
                {data.topItems.length === 0 ? (
                  <p className="text-[13px] text-text-faint">No requisition lines recorded yet.</p>
                ) : (
                  <div className="flex flex-col gap-3">
                    {data.topItems.map((item) => (
                      <ProgressRow
                        key={item.label}
                        label={item.label}
                        value={peso(item.value)}
                        percent={Math.round((item.value / maxItemValue) * 100)}
                        tone="navy"
                      />
                    ))}
                  </div>
                )}
              </Card>

              <Card title="Cycle Times" icon={TrendingUp}>
                <div className="divide-y divide-border-muted">
                  {[
                    ['Requisition preparation', data.cycleTimes.requisitionPreparationDays],
                    ['Procurement to contract', data.cycleTimes.procurementToContractDays],
                    ['Delivery inspection', data.cycleTimes.deliveryInspectionDays],
                  ].map(([label, days]) => (
                    <div key={label} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                      <span className="text-[13px] text-text-secondary">{label}</span>
                      <span className="tabular-nums text-sm font-semibold text-navy">
                        {days === null ? 'No data' : `${days} days`}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="mt-3 text-xs text-text-faint">
                  Averages across completed stages.
                </p>
              </Card>

              <Card title="Top Suppliers by Award Value" icon={Users}>
                {data.suppliers.length === 0 ? (
                  <p className="text-[13px] text-text-faint">Nothing awarded yet.</p>
                ) : (
                  <div className="divide-y divide-border-muted">
                    {data.suppliers.map((supplier) => (
                      <div key={supplier.name} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                        <div>
                          <p className="text-[13px] text-navy">{supplier.name}</p>
                          <p className="text-xs text-text-faint">{supplier.awards} award(s)</p>
                        </div>
                        <span className="tabular-nums text-sm font-semibold text-navy">{peso(supplier.value)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card title="Competition Health" icon={Gavel}>
                <div className="divide-y divide-border-muted">
                  <div className="flex items-center justify-between pb-3">
                    <span className="text-[13px] text-text-secondary">Average bidders per procurement</span>
                    <span className="tabular-nums text-sm font-semibold text-navy">
                      {data.competition.averageBiddersPerProcurement ?? 'No data'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-3">
                    <span className="text-[13px] text-text-secondary">Single-bidder procurements</span>
                    <span
                      className={`tabular-nums text-sm font-semibold ${
                        data.competition.singleBidderProcurements > 0 ? 'text-warning' : 'text-success'
                      }`}
                    >
                      {data.competition.singleBidderProcurements}
                    </span>
                  </div>
                </div>
                {data.competition.note && (
                  <div className="mt-3 flex items-start gap-2 rounded border border-warning/20 bg-warning/10 p-3">
                    <Info size={14} className="mt-0.5 shrink-0 text-warning" />
                    <p className="text-xs text-text-secondary">{data.competition.note}</p>
                  </div>
                )}
              </Card>
            </div>
          </div>
        )}
      </section>

      <details ref={briefRef} className="rounded-xl border border-border-muted bg-surface">
        <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 px-4 py-3 text-sm font-semibold text-navy [&::-webkit-details-marker]:hidden">
          <ClipboardList size={17} className="text-accent" aria-hidden /> Executive brief
        </summary>
        <div className="p-3 pt-0 sm:p-4 sm:pt-0">
          <DssExecutiveBrief key={String(fiscalYear)} {...data} isAdmin={isAdmin} toolbarRef={toolbarRef}
            onAsk={handleAskAboutRisk} onOpenSandbox={canSimulate ? openSandbox : null} />
        </div>
      </details>
      </>}
    </DashboardPage>
  )
}
