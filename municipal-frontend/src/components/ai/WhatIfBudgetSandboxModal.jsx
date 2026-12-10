import { useMemo, useState } from 'react'
import {
  SlidersHorizontal,
  ArrowRightLeft,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Lock,
  Play,
} from 'lucide-react'
import * as insightsApi from '../../api/insights'
import Modal from '../ui/Modal'
import Button from '../ui/Button'
import Badge from '../ui/Badge'

const peso = (value) =>
  `₱${Number(value ?? 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`

const pesoShort = (value) =>
  `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

function UnitComparisonCard({ heading, before, after, feasible }) {
  const pct = (committed, allocated) => {
    const a = Number(allocated ?? 0)
    const c = Number(committed ?? 0)
    if (a <= 0) return c > 0 ? 100 : 0
    return Math.min(100, Math.round((c / a) * 100))
  }
  const beforePct = pct(before?.committedFloor, before?.allocated)
  const afterPct = pct(after?.committedFloor, after?.allocated)
  const breach = Number(after?.allocated ?? 0) < Number(after?.committedFloor ?? 0)

  return (
    <div className="rounded-lg border border-border-muted bg-sidebar/40 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold tracking-wide text-text-faint uppercase">
          {heading}
        </span>
        {breach && <Badge tone="danger">Below Committed Floor</Badge>}
      </div>
      <p className="mt-1 text-[13px] font-semibold text-navy">{before?.label}</p>

      <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
        <div className="rounded-md border border-border-muted bg-surface p-2.5">
          <p className="text-[11px] text-text-faint">Before Shift</p>
          <p className="tabular-nums mt-0.5 text-[13.5px] font-semibold text-navy">
            {peso(before?.allocated)}
          </p>
          <p className="tabular-nums mt-1 text-[11px] text-text-secondary">
            Committed: {pesoShort(before?.committedFloor)}
          </p>
          <p className="tabular-nums text-[11px] text-text-faint">
            Surplus: {pesoShort(before?.availableSurplus)}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border-muted">
            <div
              className="h-full rounded-full bg-navy/70"
              style={{ width: `${beforePct}%` }}
            />
          </div>
          <p className="tabular-nums mt-1 text-[10.5px] text-text-faint">{beforePct}% committed</p>
        </div>

        <div
          className={`rounded-md border p-2.5 ${
            breach || !feasible
              ? 'border-danger/35 bg-danger/5'
              : 'border-success/35 bg-success/5'
          }`}
        >
          <p className="text-[11px] text-text-faint">After Simulated Shift</p>
          <p
            className={`tabular-nums mt-0.5 text-[13.5px] font-semibold ${
              breach ? 'text-danger' : 'text-navy'
            }`}
          >
            {peso(after?.allocated)}
          </p>
          <p className="tabular-nums mt-1 text-[11px] text-text-secondary">
            Committed: {pesoShort(after?.committedFloor)}
          </p>
          <p className="tabular-nums text-[11px] text-text-faint">
            Surplus: {pesoShort(after?.availableSurplus)}
          </p>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-border-muted">
            <div
              className={`h-full rounded-full ${breach ? 'bg-danger' : 'bg-success'}`}
              style={{ width: `${afterPct}%` }}
            />
          </div>
          <p className="tabular-nums mt-1 text-[10.5px] text-text-faint">{afterPct}% committed</p>
        </div>
      </div>
    </div>
  )
}

export default function WhatIfBudgetSandboxModal({
  divisionPools = [],
  initialSelection = null,
  onClose,
  onAskAdvisor,
}) {
  const defaultPool = useMemo(() => {
    if (initialSelection?.appropriationId) {
      const match = divisionPools.find(
        (p) => Number(p.appropriationId) === Number(initialSelection.appropriationId)
      )
      if (match) return match
    }
    return divisionPools[0] ?? null
  }, [divisionPools, initialSelection])

  const [appropriationId, setAppropriationId] = useState(
    () => (defaultPool ? String(defaultPool.appropriationId) : '')
  )

  const selectedPool = useMemo(
    () => divisionPools.find((p) => String(p.appropriationId) === String(appropriationId)) ?? null,
    [divisionPools, appropriationId]
  )

  const [fromUnitId, setFromUnitId] = useState(() => {
    if (initialSelection?.fromUnitId != null) return String(initialSelection.fromUnitId)
    if (!defaultPool) return 'parent'
    const firstWithSurplus = defaultPool.divisions?.find((d) => Number(d.availableSurplus) > 0)
    if (firstWithSurplus) return String(firstWithSurplus.divisionId)
    return 'parent'
  })

  const [toUnitId, setToUnitId] = useState(() => {
    if (initialSelection?.toUnitId != null) return String(initialSelection.toUnitId)
    if (!defaultPool) return ''
    const initFrom =
      initialSelection?.fromUnitId != null
        ? String(initialSelection.fromUnitId)
        : defaultPool.divisions?.find((d) => Number(d.availableSurplus) > 0)
          ? String(defaultPool.divisions.find((d) => Number(d.availableSurplus) > 0).divisionId)
          : 'parent'
    const otherDiv = defaultPool.divisions?.find((d) => String(d.divisionId) !== initFrom)
    if (otherDiv) return String(otherDiv.divisionId)
    return initFrom === 'parent' ? String(defaultPool.divisions?.[0]?.divisionId ?? '') : 'parent'
  })

  const [amountInput, setAmountInput] = useState(() =>
    initialSelection?.amount ? String(Math.round(Number(initialSelection.amount))) : ''
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState(null)

  const unitOptions = useMemo(() => {
    if (!selectedPool) return []
    const parentOpt = {
      value: 'parent',
      label: `Parent Unallocated Pool (${selectedPool.departmentCode})`,
      allocated: Number(selectedPool.unallocatedParentPool ?? 0),
      committed: Number(selectedPool.parentDirectCommitted ?? 0),
      surplus: Number(selectedPool.parentAvailableSurplus ?? 0),
    }
    const divOpts = (selectedPool.divisions ?? []).map((d) => ({
      value: String(d.divisionId),
      label: `${d.divisionCode} — ${d.divisionName}${d.hasExistingAllocation ? '' : ' (Unallocated)'}`,
      allocated: Number(d.allocatedAmount ?? 0),
      committed: Number(d.committed ?? 0),
      surplus: Number(d.availableSurplus ?? 0),
    }))
    return [parentOpt, ...divOpts]
  }, [selectedPool])

  const selectedSourceUnit = useMemo(
    () => unitOptions.find((u) => u.value === fromUnitId) ?? null,
    [unitOptions, fromUnitId]
  )

  const handleAppropriationChange = (nextId) => {
    setAppropriationId(nextId)
    setResult(null)
    setError('')
    const nextPool = divisionPools.find((p) => String(p.appropriationId) === String(nextId))
    if (!nextPool) return
    const firstWithSurplus = nextPool.divisions?.find((d) => Number(d.availableSurplus) > 0)
    const nextFrom = firstWithSurplus ? String(firstWithSurplus.divisionId) : 'parent'
    const otherDiv = nextPool.divisions?.find((d) => String(d.divisionId) !== nextFrom)
    const nextTo = otherDiv
      ? String(otherDiv.divisionId)
      : nextFrom === 'parent'
        ? String(nextPool.divisions?.[0]?.divisionId ?? '')
        : 'parent'
    setFromUnitId(nextFrom)
    setToUnitId(nextTo)
    setAmountInput('')
  }

  const handleSwapUnits = () => {
    setFromUnitId(toUnitId)
    setToUnitId(fromUnitId)
    setResult(null)
    setError('')
  }

  const applySurplusPreset = (ratio) => {
    const surplus = Number(selectedSourceUnit?.surplus ?? 0)
    if (surplus <= 0) return
    const val = ratio === 1 ? surplus : Math.round(surplus * ratio * 100) / 100
    setAmountInput(String(val))
    setResult(null)
    setError('')
  }

  const handleRunSimulation = async (e) => {
    e?.preventDefault?.()
    if (!selectedPool) return
    const numericAmount = Number(String(amountInput).replace(/,/g, '').trim())
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Enter a valid shift amount greater than ₱0.00.')
      return
    }
    if (!fromUnitId || !toUnitId || fromUnitId === toUnitId) {
      setError('Choose two different units within the selected appropriation.')
      return
    }
    setLoading(true)
    setError('')
    try {
      const data = await insightsApi.simulateBudgetShift({
        appropriationId: selectedPool.appropriationId,
        fromUnitId,
        toUnitId,
        amount: numericAmount,
      })
      setResult(data)
    } catch (err) {
      setResult(null)
      setError(err?.response?.data?.message || 'Budget shift simulation could not be completed.')
    } finally {
      setLoading(false)
    }
  }

  const handleAskAdvisorAboutResult = () => {
    if (!selectedPool || !result || typeof onAskAdvisor !== 'function') return
    const prompt = `We ran a read-only What-If budget shift simulation under Appropriation #${selectedPool.appropriationId} (${selectedPool.ordinanceNo}, ${selectedPool.departmentCode}): shifting ${peso(result.shiftAmount)} from "${result.before?.fromUnit?.label}" to "${result.before?.toUnit?.label}". The deterministic result is ${result.feasible ? 'FEASIBLE' : 'INFEASIBLE'}. Explain the exact LGC Sec. 305 / Sec. 336 governance steps and approvals required to formalize or adjust this allocation.`
    onAskAdvisor(prompt)
    onClose()
  }

  return (
    <Modal
      title="Interactive Budget What-If Sandbox"
      subtitle="Test centavo-exact division ceiling shifts inside one enacted Appropriation Ordinance with zero database changes."
      onClose={onClose}
      size="xl"
    >
      {divisionPools.length === 0 ? (
        <div className="rounded-lg border border-border-muted bg-sidebar/50 p-5 text-sm text-text-secondary">
          <p className="font-semibold text-navy">No division-enabled appropriations found for this fiscal year.</p>
          <p className="mt-1.5 text-xs leading-relaxed">
            Intra-appropriation ceiling simulations apply to enacted appropriations whose parent department has active child divisions.
            Configure child divisions in <strong>Admin → Departments &amp; Divisions</strong> or select a fiscal year with enacted division pools.
          </p>
          <div className="mt-4 flex justify-end">
            <Button variant="secondary" size="sm" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-info/25 bg-info/5 px-3 py-2 text-xs text-text-secondary">
            <span className="flex items-center gap-1.5">
              <Lock size={13} className="shrink-0 text-info" />
              <span>
                <strong>Read-Only Preview:</strong> Runs centavo-exact floor validation on the server and writes nothing to municipal ledgers.
              </span>
            </span>
            <Badge tone="info">LGC Sec. 305 &amp; 336</Badge>
          </div>

          <form onSubmit={handleRunSimulation} className="space-y-4">
            {/* Appropriation Selector */}
            <div>
              <label
                htmlFor="whatif-appropriation"
                className="block text-xs font-semibold text-navy"
              >
                Enacted Appropriation Ordinance
              </label>
              <select
                id="whatif-appropriation"
                value={appropriationId}
                onChange={(e) => handleAppropriationChange(e.target.value)}
                className="mt-1 w-full rounded-md border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-accent focus:outline-none"
              >
                {divisionPools.map((pool) => (
                  <option key={pool.appropriationId} value={String(pool.appropriationId)}>
                    {pool.ordinanceNo} · {pool.departmentCode} — {pool.title} (Enacted {pesoShort(pool.amount)})
                  </option>
                ))}
              </select>
              {selectedPool && (
                <p className="tabular-nums mt-1.5 text-[11.5px] text-text-faint">
                  Enacted ceiling: <strong className="text-navy">{peso(selectedPool.amount)}</strong> ·
                  Allocated to divisions: <strong className="text-navy">{peso(selectedPool.divisionAllocatedTotal)}</strong> ·
                  Unallocated parent pool: <strong className="text-navy">{peso(selectedPool.unallocatedParentPool)}</strong>
                </p>
              )}
            </div>

            {/* Source & Destination Unit Selectors */}
            <div className="grid items-end gap-3 sm:grid-cols-11">
              <div className="sm:col-span-5">
                <label htmlFor="whatif-from" className="block text-xs font-semibold text-navy">
                  Source Unit (Shift From)
                </label>
                <select
                  id="whatif-from"
                  value={fromUnitId}
                  onChange={(e) => {
                    setFromUnitId(e.target.value)
                    setResult(null)
                    setError('')
                  }}
                  className="mt-1 w-full rounded-md border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-accent focus:outline-none"
                >
                  {unitOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — Surplus {pesoShort(opt.surplus)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-center sm:col-span-1">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={ArrowRightLeft}
                  onClick={handleSwapUnits}
                  title="Swap source and destination units"
                  aria-label="Swap source and destination units"
                />
              </div>

              <div className="sm:col-span-5">
                <label htmlFor="whatif-to" className="block text-xs font-semibold text-navy">
                  Destination Unit (Shift To)
                </label>
                <select
                  id="whatif-to"
                  value={toUnitId}
                  onChange={(e) => {
                    setToUnitId(e.target.value)
                    setResult(null)
                    setError('')
                  }}
                  className="mt-1 w-full rounded-md border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-accent focus:outline-none"
                >
                  {unitOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — Alloc {pesoShort(opt.allocated)}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Shift Amount & Quick Surplus Presets */}
            <div className="grid items-end gap-3 sm:grid-cols-12">
              <div className="sm:col-span-6">
                <label htmlFor="whatif-amount" className="block text-xs font-semibold text-navy">
                  Simulated Shift Amount (₱)
                </label>
                <input
                  id="whatif-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="e.g. 150000"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value)
                    setError('')
                  }}
                  className="tabular-nums mt-1 w-full rounded-md border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-accent focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1.5 sm:col-span-6">
                <span className="w-full text-[11px] font-medium text-text-faint">
                  Source shiftable surplus: <strong className="tabular-nums text-navy">{peso(selectedSourceUnit?.surplus ?? 0)}</strong>
                </span>
                {[
                  { label: '25%', ratio: 0.25 },
                  { label: '50%', ratio: 0.5 },
                  { label: 'Max Surplus', ratio: 1 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    disabled={!selectedSourceUnit || selectedSourceUnit.surplus <= 0}
                    onClick={() => applySurplusPreset(preset.ratio)}
                    className="rounded-md border border-border-muted bg-sidebar px-2.5 py-1.5 text-[11.5px] font-medium text-navy transition-colors hover:border-accent hover:text-accent disabled:opacity-45"
                  >
                    {preset.label}
                  </button>
                ))}
                <Button
                  type="submit"
                  size="sm"
                  icon={Play}
                  disabled={loading}
                  className="ml-auto"
                >
                  {loading ? 'Simulating…' : 'Simulate Shift'}
                </Button>
              </div>
            </div>
          </form>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger"
            >
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <div className="space-y-3 border-t border-border-muted pt-4">
              <div
                className={`flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-xs ${
                  result.feasible
                    ? 'border-success/35 bg-success/10 text-navy'
                    : 'border-danger/35 bg-danger/10 text-danger'
                }`}
              >
                {result.feasible ? (
                  <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-success" />
                ) : (
                  <AlertTriangle size={16} className="mt-0.5 shrink-0 text-danger" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">
                      {result.feasible ? 'Feasible Intra-Appropriation Shift' : 'Shift Blocked by Committed Floor or Ceiling'}
                    </span>
                    <Badge tone={result.feasible ? 'success' : 'danger'}>
                      {result.feasible ? 'Feasible' : 'Infeasible'}
                    </Badge>
                    <Badge tone="neutral">Simulated Only</Badge>
                  </div>
                  <p className="mt-1 leading-relaxed text-text-secondary">{result.reason}</p>
                  <p className="mt-1 text-[11px] text-text-faint">{result.statutoryBasis}</p>
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-2">
                <UnitComparisonCard
                  heading="Source Unit"
                  before={result.before?.fromUnit}
                  after={result.after?.fromUnit}
                  feasible={result.feasible}
                />
                <UnitComparisonCard
                  heading="Destination Unit"
                  before={result.before?.toUnit}
                  after={result.after?.toUnit}
                  feasible={result.feasible}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-muted bg-sidebar/50 px-3.5 py-2.5 text-[11.5px] text-text-secondary">
                <span className="tabular-nums">
                  Enacted Ordinance Ceiling: <strong className="text-navy">{peso(result.appropriation?.enactedCeiling)}</strong> ·
                  Parent Unallocated After: <strong className="text-navy">{peso(result.appropriation?.unallocatedParentPoolAfter)}</strong>
                </span>
                <div className="flex items-center gap-2">
                  {typeof onAskAdvisor === 'function' && (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      icon={Sparkles}
                      onClick={handleAskAdvisorAboutResult}
                    >
                      Ask AI Advisor about this shift
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="secondary" onClick={onClose}>
                    Close
                  </Button>
                </div>
              </div>
            </div>
          )}

          {!result && (
            <div className="flex items-center justify-between border-t border-border-muted pt-3 text-[11.5px] text-text-faint">
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal size={12} />
                <span>Select units and enter a peso figure to preview centavo-exact impacts.</span>
              </span>
              <Button type="button" size="sm" variant="secondary" onClick={onClose}>
                Close
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
