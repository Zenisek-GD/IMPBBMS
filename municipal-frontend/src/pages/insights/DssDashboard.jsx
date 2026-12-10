import { useCallback, useEffect, useRef, useState } from 'react'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import { useActionQueue } from '../../context/useActionQueue'
import { useAuth } from '../../context/useAuth'
import { usePermissions } from '../../context/usePermissions'
import { BarChart3, TrendingUp, Users, Gavel, AlertTriangle, Info, ShieldAlert, HelpCircle, SlidersHorizontal } from 'lucide-react'
import * as insightsApi from '../../api/insights'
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
import RiskSignalsCard from './RiskSignalsCard'
import ExecutionRunwayCard from './ExecutionRunwayCard'
import AiAdvisoryPanel from './AiAdvisoryPanel'
import MethodologyModal from '../../components/ai/MethodologyModal'
import WhatIfBudgetSandboxModal from '../../components/ai/WhatIfBudgetSandboxModal'

const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const compactPeso = (value) => {
  const n = Number(value ?? 0)
  if (n >= 1_000_000_000) return `₱${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `₱${(n / 1_000_000).toFixed(2)}M`
  return peso(n)
}

export default function DssDashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [detailTab, setDetailTab] = useState('risks')
  const [showMethodology, setShowMethodology] = useState(false)
  const [sandboxModal, setSandboxModal] = useState({ open: false, initialSelection: null })
  const advisorRef = useRef(null)
  const detailsRef = useRef(null)
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const { user } = useAuth()
  const permissions = usePermissions()
  const canViewMethodology = permissions.has('dss.viewMethodology')
  const canSimulateBudget = permissions.hasAny(
    'budget.allocateDivisions',
    'budget.manageAppropriations',
    'audit.viewAll'
  )
  const isAdmin =
    user?.role === 'systemAdministrator' ||
    user?.role?.key === 'systemAdministrator' ||
    user?.Role?.key === 'systemAdministrator'

  const handleAskAboutRisk = useCallback((promptText) => {
    advisorRef.current?.ask(promptText)
  }, [])

  const handleOpenSandbox = useCallback((initialSelection = null) => {
    setSandboxModal({ open: true, initialSelection })
  }, [])

  const openRiskTab = useCallback(() => {
    setDetailTab('risks')
    detailsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [])

  useEffect(() => {
    let cancelled = false
    insightsApi
      .fetchDss({ fiscalYear })
      .then((result) => {
        if (!cancelled) {
          setData(result)
          setError('')
        }
      })
      .catch((issue) => {
        if (!cancelled) {
          setError(issue.response?.data?.message || 'Decision support could not be loaded.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [fiscalYear])

  // Hooks stay above the loading return; `data?.departmentFlags` defaults safely.
  const flagTable = useTableControls(data?.departmentFlags, {
    searchKeys: ['code', 'name'],
    filters: [
      {
        key: 'flag',
        label: 'All flags',
        options: Object.entries(FLAG_LABELS).map(([value, label]) => ({ value, label })),
      },
    ],
    accessors: {
      appropriated: (row) => Number(row.appropriated ?? 0),
      allocated: (row) => Number(row.allocated ?? 0),
      committed: (row) => Number(row.committed ?? 0),
      utilisationRatio: (row) => Number(row.utilisationRatio ?? 0),
      flag: (row) => FLAG_LABELS[row.flag] ?? row.flag,
    },
  })

  if (!data || String(data.fiscalYear) !== String(fiscalYear)) {
    return (
      <DashboardPage>
        <PageHeader
          title="AI Decision Support"
          subtitle="Loading live municipal priorities and RA 12009 compliance context…"
          actions={<FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} />}
        />
        {error ? (
          <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
            {error}
          </p>
        ) : (
          <div className="space-y-4">
            <div className="h-24 animate-pulse rounded-lg border border-border-muted bg-surface" />
            <div className="grid gap-5 lg:grid-cols-12">
              <div className="h-72 animate-pulse rounded-lg border border-border-muted bg-surface lg:col-span-7" />
              <div className="h-72 animate-pulse rounded-lg border border-border-muted bg-surface lg:col-span-5" />
            </div>
          </div>
        )}
      </DashboardPage>
    )
  }

  const maxItemValue = Math.max(...data.topItems.map((item) => item.value), 1)
  const riskSummary = data.riskSignals?.summary ?? {}
  const riskTotal = Number(riskSummary.total ?? 0)
  const riskHigh = Number(riskSummary.high ?? 0)
  const riskMedium = Number(riskSummary.medium ?? 0)
  const daysLeft = data.riskSignals?.daysToYearEnd
  const fyStatus = data.riskSignals?.fiscalYearStatus
  const fyPct = data.riskSignals?.fiscalYearProgressPct
  const svpCeiling = data.riskSignals?.svpCeiling ?? data.lguThresholds?.svpCeiling
  const fyTitle = String(data.fiscalYear) === 'all' ? 'All fiscal years' : `FY ${data.fiscalYear}`

  return (
    <DashboardPage>
      <PageHeader
        title="AI Decision Support"
        subtitle={`${fyTitle} — immediate priority brief, RA 12009 compliance advisor, and live fiscal risk breakdown.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canSimulateBudget && (
              <Button
                size="sm"
                variant="secondary"
                icon={SlidersHorizontal}
                onClick={() => handleOpenSandbox(null)}
                title="Test centavo-exact intra-appropriation division ceiling shifts (read-only)"
              >
                What-If Simulator
              </Button>
            )}
            {canViewMethodology && (
              <Button
                size="sm"
                variant="secondary"
                icon={HelpCircle}
                onClick={() => setShowMethodology(true)}
              >
                How AI DSS Works
              </Button>
            )}
            <FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} />
          </div>
        }
      />

      {error && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {/* ── 1. Compact 4-Figure Pulse Rail (replaces the old 10-card wall) ───── */}
      <section
        aria-label="Key indicators"
        className="overflow-hidden rounded-lg border border-border-muted bg-border-muted shadow-sm"
      >
        <div className="grid grid-cols-2 gap-px lg:grid-cols-4">
          <button
            type="button"
            onClick={openRiskTab}
            className="flex flex-col bg-surface p-4 text-left transition-colors hover:bg-sidebar/70"
          >
            <span className="text-xs font-medium text-text-secondary">Active risks</span>
            <span
              className={`tabular-nums mt-1.5 text-xl leading-none font-semibold sm:text-2xl ${
                riskHigh > 0 ? 'text-danger' : riskTotal > 0 ? 'text-warning' : 'text-success'
              }`}
            >
              {riskTotal === 0 ? 'All clear' : `${riskTotal} flag${riskTotal === 1 ? '' : 's'}`}
            </span>
            <span className="mt-2 text-xs text-text-faint">
              {riskTotal > 0
                ? `${riskHigh} high · ${riskMedium} medium — inspect below`
                : 'No compliance or reversion flags'}
            </span>
          </button>

          <div className="flex flex-col bg-surface p-4">
            <span className="text-xs font-medium text-text-secondary">Budget spent</span>
            <span className="tabular-nums mt-1.5 text-xl leading-none font-semibold text-navy sm:text-2xl">
              {compactPeso(data.headline.totalGrossExpenses)}
            </span>
            <span className="tabular-nums mt-2 text-xs text-text-faint">
              {(data.headline.utilisationRatio * 100).toFixed(1)}% spent · {(Number(data.headline.obligationRate ?? 0) * 100).toFixed(1)}% obligated of {compactPeso(data.headline.totalAppropriated)}
            </span>
          </div>

          <div className="flex flex-col bg-surface p-4">
            <span className="text-xs font-medium text-text-secondary">Fiscal timeline</span>
            <span className="tabular-nums mt-1.5 text-xl leading-none font-semibold text-navy sm:text-2xl">
              {daysLeft === null || daysLeft === undefined
                ? 'Combined'
                : fyStatus === 'past'
                  ? 'Closed'
                  : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`}
            </span>
            <span className="tabular-nums mt-2 text-xs text-text-faint">
              {fyStatus === 'active' && fyPct !== null && fyPct !== undefined
                ? `${fyPct}% of FY ${data.fiscalYear} elapsed`
                : daysLeft === null || daysLeft === undefined
                  ? 'Select one fiscal year for Dec 31 checks'
                  : `FY ${data.fiscalYear} period`}
            </span>
          </div>

          <div className="flex flex-col bg-surface p-4">
            <span className="text-xs font-medium text-text-secondary">Procurement pipeline</span>
            <span className="tabular-nums mt-1.5 text-xl leading-none font-semibold text-navy sm:text-2xl">
              {data.headline.activeProcurements} open · {data.headline.awardsIssued} awarded
            </span>
            <span className="tabular-nums mt-2 text-xs text-text-faint">
              {svpCeiling ? `SVP ceiling ${peso(svpCeiling)}` : `${compactPeso(data.headline.totalAllocated)} allocated`}
            </span>
          </div>
        </div>
      </section>

      {/* ── 2. Primary AI Workspace (Brief + Advisor, immediately above the fold) */}
      <AiAdvisoryPanel
        ref={advisorRef}
        key={`${String(data.fiscalYear)}:${riskTotal}:${data.headline.totalGrossExpenses}`}
        fiscalYear={data.fiscalYear}
        headline={data.headline}
        aiStatus={data.aiStatus}
        riskSignals={data.riskSignals}
        reallocationOpportunities={data.reallocationOpportunities ?? []}
        expenseClassBreakdown={data.expenseClassBreakdown ?? []}
        yoyComparison={data.yoyComparison ?? null}
        lguThresholds={data.lguThresholds ?? null}
        cachedBrief={data.cachedBrief ?? null}
        isAdmin={isAdmin}
        onOpenSandbox={canSimulateBudget ? handleOpenSandbox : null}
      />
      {showMethodology && <MethodologyModal onClose={() => setShowMethodology(false)} />}
      {sandboxModal.open && (
        <WhatIfBudgetSandboxModal
          divisionPools={data.divisionPools ?? []}
          initialSelection={sandboxModal.initialSelection}
          onClose={() => setSandboxModal({ open: false, initialSelection: null })}
          onAskAdvisor={handleAskAboutRisk}
        />
      )}

      {/* ── 3. Progressive Disclosure: Risk Signals & Supporting Analytics ───── */}
      <section ref={detailsRef} className="space-y-4 pt-2">
        <div
          role="tablist"
          aria-label="Decision support details"
          className="inline-flex rounded-lg border border-border-muted bg-surface p-1 shadow-sm"
        >
          <button
            type="button"
            role="tab"
            aria-selected={detailTab === 'risks'}
            onClick={() => setDetailTab('risks')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-[13px] font-medium transition-colors ${
              detailTab === 'risks'
                ? 'bg-accent text-accent-fg shadow-sm'
                : 'text-text-secondary hover:text-navy'
            }`}
          >
            <ShieldAlert size={14} />
            <span>Risk Signals</span>
            <span
              className={`tabular-nums rounded-full px-1.5 py-0.5 text-[11px] ${
                detailTab === 'risks' ? 'bg-white/20 text-accent-fg' : 'bg-sidebar text-navy'
              }`}
            >
              {riskTotal}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={detailTab === 'analytics'}
            onClick={() => setDetailTab('analytics')}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-[13px] font-medium transition-colors ${
              detailTab === 'analytics'
                ? 'bg-accent text-accent-fg shadow-sm'
                : 'text-text-secondary hover:text-navy'
            }`}
          >
            <BarChart3 size={14} />
            <span>Supporting Data</span>
          </button>
        </div>

        {detailTab === 'risks' ? (
          <RiskSignalsCard riskSignals={data.riskSignals} onAskAboutRisk={handleAskAboutRisk} />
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
    </DashboardPage>
  )
}
