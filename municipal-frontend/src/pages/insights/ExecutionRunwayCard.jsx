import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts'
import { TrendingUp, TrendingDown, Minus, CalendarClock, Info, ArrowRight } from 'lucide-react'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'

const peso = (value) =>
  `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const compactPesoAxis = (value) => {
  const n = Number(value ?? 0)
  if (n >= 1_000_000_000) return `₱${(n / 1_000_000_000).toFixed(1)}B`
  if (n >= 1_000_000) return `₱${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `₱${Math.round(n / 1_000)}k`
  return `₱${n}`
}

function RunwayTooltip({ active, payload }) {
  if (!active || !Array.isArray(payload) || payload.length === 0) return null
  const row = payload[0]?.payload
  if (!row) return null
  return (
    <div className="rounded-lg border border-border-muted bg-surface p-3 text-xs shadow-md">
      <p className="font-semibold text-navy">
        {row.label} ({row.revertsAtYearEnd ? 'Reverts Dec 31' : 'Continuing · LGC Sec. 322'})
      </p>
      <div className="mt-2 space-y-1">
        <p className="tabular-nums flex justify-between gap-4">
          <span className="text-text-secondary">Appropriated:</span>
          <strong className="text-navy">{peso(row.appropriated)}</strong>
        </p>
        <p className="tabular-nums flex justify-between gap-4">
          <span className="text-text-secondary">Obligated (ORS):</span>
          <strong className="text-accent">{peso(row.obligated)}</strong>
        </p>
        <p className="tabular-nums flex justify-between gap-4">
          <span className="text-text-secondary">Gross Expenses:</span>
          <strong className="text-success">{peso(row.grossExpenses)}</strong>
        </p>
        <p className="tabular-nums flex justify-between gap-4 border-t border-border-muted pt-1">
          <span className="text-text-secondary">Unobligated:</span>
          <strong className={row.revertsAtYearEnd && row.unobligated > 0 ? 'text-warning' : 'text-navy'}>
            {peso(row.unobligated)}
          </strong>
        </p>
      </div>
      <p className="mt-1.5 max-w-[240px] text-[10.5px] leading-snug text-text-faint">
        {row.statutoryNote}
      </p>
    </div>
  )
}

function DeltaPill({ value, suffix = ' pts' }) {
  const n = Number(value ?? 0)
  if (!Number.isFinite(n) || n === 0) {
    return (
      <span className="tabular-nums inline-flex items-center gap-0.5 rounded-full bg-sidebar px-2 py-0.5 text-[11px] font-medium text-text-secondary">
        <Minus size={11} /> 0.0{suffix}
      </span>
    )
  }
  const positive = n > 0
  return (
    <span
      className={`tabular-nums inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
        positive ? 'bg-success/10 text-success' : 'bg-warning/15 text-warning'
      }`}
    >
      {positive ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
      {positive ? '+' : ''}
      {n.toFixed(1)}
      {suffix}
    </span>
  )
}

export default function ExecutionRunwayCard({
  expenseClassBreakdown = [],
  yoyComparison = null,
  daysToYearEnd = null,
  fiscalYear = 'all',
  onAskAdvisor = null,
}) {
  const chartData = (expenseClassBreakdown ?? []).map((row) => ({
    ...row,
    axisLabel: row.revertsAtYearEnd ? `${row.shortLabel} (Reverts)` : `${row.shortLabel} (Continuing)`,
  }))
  const hasAnyBudget = chartData.some((row) => Number(row.appropriated ?? 0) > 0)
  const revertingUnobligated = chartData
    .filter((r) => r.revertsAtYearEnd)
    .reduce((sum, r) => sum + Number(r.unobligated ?? 0), 0)

  return (
    <Card
      title="Execution Runway & Expense-Class Reversion Exposure"
      icon={CalendarClock}
      action={
        <div className="flex flex-wrap items-center gap-2">
          {daysToYearEnd !== null && daysToYearEnd !== undefined && (
            <Badge tone={daysToYearEnd <= 45 ? 'warning' : 'info'} dot>
              {daysToYearEnd} day{daysToYearEnd === 1 ? '' : 's'} to Dec 31
            </Badge>
          )}
          {typeof onAskAdvisor === 'function' && hasAnyBudget && (
            <button
              type="button"
              onClick={() =>
                onAskAdvisor(
                  `Compare our ${String(fiscalYear) === 'all' ? 'current' : `FY ${fiscalYear}`} MOOE & Personal Services reverting unobligated balances (${peso(revertingUnobligated)}) against Capital Outlay continuing funds under LGC Sec. 322, and advise what should be prioritized for ORS obligation.`
                )
              }
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
            >
              <span>Analyze with AI</span>
              <ArrowRight size={12} />
            </button>
          )}
        </div>
      }
    >
      {!hasAnyBudget ? (
        <p className="py-6 text-center text-xs text-text-faint">
          No enacted appropriations recorded for this fiscal year to chart by expense class.
        </p>
      ) : (
        <div className="space-y-4">
          {/* Recharts BarChart comparing Appropriated vs Obligated vs Gross Expenses */}
          <div className="h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                <XAxis
                  dataKey="axisLabel"
                  tick={{ fontSize: 11.5, fill: '#334155' }}
                  axisLine={{ stroke: '#CBD5E1' }}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={compactPesoAxis}
                  tick={{ fontSize: 11, fill: '#64748B' }}
                  axisLine={false}
                  tickLine={false}
                  width={68}
                />
                <Tooltip content={<RunwayTooltip />} />
                <Legend wrapperStyle={{ fontSize: 11.5, paddingTop: 6 }} />
                <Bar dataKey="appropriated" name="Appropriated" fill="#0F2942" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="obligated" name="Obligated (ORS)" fill="#1D4ED8" radius={[4, 4, 0, 0]} maxBarSize={36} />
                <Bar dataKey="grossExpenses" name="Gross Expenses" fill="#047857" radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* 3-Class Statutory Breakdown Strip */}
          <div className="grid gap-3 md:grid-cols-3">
            {chartData.map((row) => (
              <div
                key={row.expenseClass}
                className="rounded-lg border border-border-muted bg-sidebar/40 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-navy">{row.label}</span>
                  <Badge tone={row.revertsAtYearEnd ? 'warning' : 'info'}>
                    {row.revertsAtYearEnd ? 'Reverts Dec 31' : 'Continuing'}
                  </Badge>
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="text-[11px] text-text-faint">Unobligated</span>
                  <span
                    className={`tabular-nums text-[14px] font-semibold ${
                      row.revertsAtYearEnd && row.unobligated > 0 ? 'text-warning' : 'text-navy'
                    }`}
                  >
                    {peso(row.unobligated)}
                  </span>
                </div>
                <div className="mt-1 flex items-baseline justify-between gap-2 text-[11px] text-text-secondary">
                  <span>Obligation rate</span>
                  <span className="tabular-nums font-medium text-navy">
                    {(Number(row.obligationRate ?? 0) * 100).toFixed(1)}% ({row.lineCount} line{row.lineCount === 1 ? '' : 's'})
                  </span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border-muted">
                  <div
                    className={`h-full rounded-full ${row.revertsAtYearEnd ? 'bg-accent' : 'bg-success'}`}
                    style={{ width: `${Math.min(100, Math.round(Number(row.obligationRate ?? 0) * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          {/* Year-over-Year Pacing Comparison */}
          {yoyComparison && (
            <div className="rounded-lg border border-border-muted bg-surface p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-navy">
                  Year-over-Year Execution Pacing
                  {yoyComparison.available
                    ? ` (FY ${yoyComparison.previousFiscalYear} vs. FY ${yoyComparison.currentFiscalYear})`
                    : ''}
                </h4>
                <Badge tone="neutral">Deterministic Ledger</Badge>
              </div>

              {yoyComparison.available ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div className="rounded-md border border-border-muted bg-sidebar/40 px-3 py-2.5">
                    <p className="text-[11px] text-text-faint">Enacted Appropriation</p>
                    <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                      {peso(yoyComparison.current?.appropriated)}
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-text-secondary">
                      <span className="tabular-nums">FY {yoyComparison.previousFiscalYear}: {peso(yoyComparison.previous?.appropriated)}</span>
                      <DeltaPill value={yoyComparison.appropriatedDeltaPct} suffix="%" />
                    </div>
                  </div>

                  <div className="rounded-md border border-border-muted bg-sidebar/40 px-3 py-2.5">
                    <p className="text-[11px] text-text-faint">Obligation Rate (ORS)</p>
                    <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                      {(Number(yoyComparison.current?.obligationRate ?? 0) * 100).toFixed(1)}%
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-text-secondary">
                      <span className="tabular-nums">
                        FY {yoyComparison.previousFiscalYear}: {(Number(yoyComparison.previous?.obligationRate ?? 0) * 100).toFixed(1)}%
                      </span>
                      <DeltaPill value={yoyComparison.obligationRateDeltaPctPts} suffix=" pts" />
                    </div>
                  </div>

                  <div className="rounded-md border border-border-muted bg-sidebar/40 px-3 py-2.5">
                    <p className="text-[11px] text-text-faint">Gross Expense Utilisation</p>
                    <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                      {(Number(yoyComparison.current?.utilisationRatio ?? 0) * 100).toFixed(1)}%
                    </p>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-text-secondary">
                      <span className="tabular-nums">
                        FY {yoyComparison.previousFiscalYear}: {(Number(yoyComparison.previous?.utilisationRatio ?? 0) * 100).toFixed(1)}%
                      </span>
                      <DeltaPill value={yoyComparison.utilisationDeltaPctPts} suffix=" pts" />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-2 flex items-start gap-2 text-xs text-text-secondary">
                  <Info size={14} className="mt-0.5 shrink-0 text-info" />
                  <span>{yoyComparison.reason}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
