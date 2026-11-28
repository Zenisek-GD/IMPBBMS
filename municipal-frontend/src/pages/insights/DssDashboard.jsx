import { useCallback, useEffect, useRef, useState } from 'react'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import { useActionQueue } from '../../context/useActionQueue'
import { useAuth } from '../../context/useAuth'
import { BarChart3, TrendingUp, Users, Gavel, AlertTriangle, Info } from 'lucide-react'
import * as insightsApi from '../../api/insights'
import { FLAG_TONES, FLAG_LABELS } from '../../api/insights'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import StatCard from '../../components/ui/StatCard'
import Badge from '../../components/ui/Badge'
import ProgressRow from '../../components/ui/ProgressRow'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh from '../../components/ui/SortableTh'
import { useTableControls } from '../../components/ui/useTableControls'
import RiskSignalsCard from './RiskSignalsCard'
import AiAdvisoryPanel from './AiAdvisoryPanel'

const peso = (value) => `₱${Number(value).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

export default function DssDashboard() {
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const advisorRef = useRef(null)
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const { user } = useAuth()
  const isAdmin =
    user?.role?.key === 'systemAdministrator' || user?.Role?.key === 'systemAdministrator'

  const handleAskAboutRisk = useCallback((promptText) => {
    advisorRef.current?.ask(promptText)
  }, [])

  useEffect(() => {
    let cancelled = false
    insightsApi
      .fetchDss({ fiscalYear })
      .then((result) => {
        if (!cancelled) { setData(result); setError('') }
      })
      .catch((issue) => { if (!cancelled) setError(issue.response?.data?.message || 'Decision support could not be loaded.') })
    return () => {
      cancelled = true
    }
  }, [fiscalYear])

  // Called before the loading return below, because hooks cannot sit after an
  // early exit. `data?.departmentFlags` is undefined until the fetch lands,
  // which the hook treats as an empty set.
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
        <FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} /><p role={error ? 'alert' : 'status'} className="text-[13px] text-text-faint">{error || 'Loading insights...'}</p>
      </DashboardPage>
    )
  }

  const maxItemValue = Math.max(...data.topItems.map((item) => item.value), 1)

  return (
    <DashboardPage>
      <PageHeader
        title="Decision Support"
        subtitle={`Fiscal year ${data.fiscalYear} — spending patterns, department flags, risk signals, and RA 12009 AI advisory.`}
      />

      <FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} />
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      {/* Say plainly when there is too little history to read much into. */}
      {data.thin && (
        <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/10 p-4">
          <AlertTriangle size={16} className="mt-0.5 shrink-0 text-warning" />
          <p className="text-[13px] text-text-secondary">
            Only {data.sampleSize.requisitions} requisition(s) recorded so far. Trends and averages below are
            based on very little history and should not be read as patterns yet.
          </p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Allocated" value={peso(data.headline.totalAllocated)} icon={TrendingUp} />
        <StatCard
          label="Gross expenses"
          value={peso(data.headline.totalGrossExpenses)}
          hint={`${(data.headline.utilisationRatio * 100).toFixed(1)}% of appropriation spent`}
          icon={TrendingUp}
          tone="success"
        />
        <StatCard label="Enacted appropriation" value={peso(data.headline.totalAppropriated)} icon={TrendingUp} />
        <StatCard label="APP planned" value={peso(data.headline.totalPlanned)} icon={TrendingUp} />
        <StatCard label="Net supplier payments" value={peso(data.headline.totalSupplierPaid)} icon={TrendingUp} />
        <StatCard label="Unpaid obligations" value={peso(data.headline.totalUnpaid)} icon={TrendingUp} />
        <StatCard label="Taxes withheld" value={peso(data.headline.totalTaxesWithheld)} icon={TrendingUp} />
        <StatCard label="Outstanding retention" value={peso(data.headline.totalRetention)} icon={TrendingUp} />
        <StatCard label="Active Procurements" value={data.headline.activeProcurements} icon={Gavel} />
        <StatCard label="Awards Issued" value={data.headline.awardsIssued} icon={BarChart3} tone="success" />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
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
          <div className="flex flex-col">
            {[
              ['Requisition preparation', data.cycleTimes.requisitionPreparationDays],
              ['Procurement to contract', data.cycleTimes.procurementToContractDays],
              ['Delivery inspection', data.cycleTimes.deliveryInspectionDays],
            ].map(([label, days]) => (
              <div
                key={label}
                className="flex items-center justify-between border-b border-border-muted py-3 last:border-0"
              >
                <span className="text-[13px] text-text-secondary">{label}</span>
                <span className="text-sm font-bold text-navy">
                  {days === null ? 'No data' : `${days} days`}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-text-faint">
            Averages across completed stages. &ldquo;No data&rdquo; means nothing has reached that stage yet.
          </p>
        </Card>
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
                      <span className="font-mono text-xs text-navy">{row.code}</span>
                      <p className="text-xs text-text-secondary">{row.name}</p>
                    </td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.appropriated)}</td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.allocated)}</td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.committed)}</td>
                    <td className="px-4 py-3 text-[13px]">{(row.utilisationRatio * 100).toFixed(1)}%</td>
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

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Top Suppliers by Award Value" icon={Users}>
          {data.suppliers.length === 0 ? (
            <p className="text-[13px] text-text-faint">Nothing awarded yet.</p>
          ) : (
            <div className="flex flex-col">
              {data.suppliers.map((supplier) => (
                <div
                  key={supplier.name}
                  className="flex items-center justify-between border-b border-border-muted py-3 last:border-0"
                >
                  <div>
                    <p className="text-[13px] text-navy">{supplier.name}</p>
                    <p className="text-xs text-text-faint">{supplier.awards} award(s)</p>
                  </div>
                  <span className="text-sm font-bold text-navy">{peso(supplier.value)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title="Competition Health" icon={Gavel}>
          <div className="flex flex-col">
            <div className="flex items-center justify-between border-b border-border-muted py-3">
              <span className="text-[13px] text-text-secondary">Average bidders per procurement</span>
              <span className="text-sm font-bold text-navy">
                {data.competition.averageBiddersPerProcurement ?? 'No data'}
              </span>
            </div>
            <div className="flex items-center justify-between py-3">
              <span className="text-[13px] text-text-secondary">Single-bidder procurements</span>
              <span
                className={`text-sm font-bold ${
                  data.competition.singleBidderProcurements > 0 ? 'text-warning' : 'text-success'
                }`}
              >
                {data.competition.singleBidderProcurements}
              </span>
            </div>
          </div>

          {/* A run of single-bidder procurements is the classic favouritism
              signal, so it is surfaced rather than left for someone to notice. */}
          {data.competition.note && (
            <div className="mt-3 flex items-start gap-2 rounded border border-warning/20 bg-warning/10 p-3">
              <Info size={14} className="mt-0.5 shrink-0 text-warning" />
              <p className="text-xs text-text-secondary">{data.competition.note}</p>
            </div>
          )}
        </Card>
      </div>

      <RiskSignalsCard riskSignals={data.riskSignals} onAskAboutRisk={handleAskAboutRisk} />

      <AiAdvisoryPanel
        ref={advisorRef}
        key={String(data.fiscalYear)}
        fiscalYear={data.fiscalYear}
        aiStatus={data.aiStatus}
        riskSignals={data.riskSignals}
        isAdmin={isAdmin}
      />
    </DashboardPage>
  )
}
