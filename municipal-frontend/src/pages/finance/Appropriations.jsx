import { Fragment, useEffect, useState, useCallback } from 'react'
import { Link } from 'react-router-dom'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import { useActionQueue } from '../../context/useActionQueue'
import { currentFiscalYear } from '../../utils/fiscalYear'
import { useForm } from 'react-hook-form'
import { Landmark, Plus, ScrollText, Scale, GitBranch, ChevronDown, ChevronRight, GitCommitHorizontal } from 'lucide-react'
import TraceabilityDrawer from '../../components/procurement/TraceabilityDrawer'
import * as financeApi from '../../api/finance'
import { APPROPRIATION_STATUS_TONES, OBLIGATION_STATUS_TONES } from '../../api/finance'
import { fetchOfficeDirectory, formatOfficeHierarchyLabel } from '../../api/departments'
import { useAuth } from '../../context/useAuth'
import { usePermissions } from '../../context/usePermissions'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import LargeFormPage from '../../components/ui/LargeFormPage'
import FormField from '../../components/ui/FormField'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import Term from '../../components/ui/Term'
import { useTableControls } from '../../components/ui/useTableControls'
import InlineAiCopilot from '../../components/ai/InlineAiCopilot'

// The appropriation register — the Appropriation Ordinance as the system holds
// it. Everything else in the budget module is measured against these rows, so
// this page is effectively the source of truth for how much money exists.
//
// The Budget Officer records what the Sanggunian enacted. The system does not
// create budget and cannot: a line starts as a draft and only authorises
// spending once marked enacted.

const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const TABS = [
  { key: 'appropriations', label: 'Appropriation Lines', icon: ScrollText },
  { key: 'obligations', label: 'Obligation Register', icon: Scale },
]

function AppropriationForm({ options, departments, onSubmit, onClose }) {
  const [serverError, setServerError] = useState('')
  const {
    register,
    handleSubmit,
    formState: { isSubmitting },
  } = useForm({
    defaultValues: {
      fiscalYear: currentFiscalYear(),
      type: 'annual',
      fund: 'generalFund',
      expenseClass: 'mooe',
      status: 'draft',
    },
  })

  const submit = async (values) => {
    setServerError('')
    try {
      await onSubmit(values)
      onClose()
    } catch (err) {
      setServerError(err.response?.data?.message ?? 'That line could not be recorded.')
    }
  }

  const selectClass =
    'w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none'

  return (
    // Item 12: eleven fields across ordinance, budget and coding dimensions —
    // a financial form on a full page, not a scroll-heavy modal.
    <LargeFormPage
      title="Record a draft appropriation line"
      purpose="Draft lines do not authorize spending. Enacted annual appropriations come from Budget Preparation. Corrections and migrations require a documented Budget Control approval."
      onBack={onClose}
      backLabel="Back to appropriations"
      error={serverError}
      actions={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting} onClick={handleSubmit(submit)}>
            {isSubmitting ? 'Recording…' : 'Record line'}
          </Button>
        </>
      }
    >
      <LargeFormPage.Section
        title="Ordinance"
        description="Proposed ordinance reference and purpose. Enactment follows the annual budget process."
      >
        <div className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Ordinance number" registration={register('ordinanceNo')} placeholder="Ord. No. 2026-01" />
            <FormField allowUnavailable label="Ordinance date" type="date" registration={register('ordinanceDate')} />
          </div>

          <FormField label="Title" registration={register('title')} placeholder="e.g. Local Roads Outlay" />

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label="Fiscal year" type="number" registration={register('fiscalYear')} />
            <div>
              <label htmlFor="appr-type" className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
                Type
              </label>
              <select id="appr-type" {...register('type')} className={selectClass}>
                {(options?.types ?? []).filter((type) => type !== 'reenacted').map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="appr-status" className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
              Status
            </label>
            <select id="appr-status" {...register('status')} className={selectClass}>
              <option value="draft">Draft — not yet chargeable</option>
            </select>
          </div>
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Budget classification"
        description="How much, from which fund and class, for which top-level department."
      >
        <div className="flex flex-col gap-4">
          <FormField label="Appropriated amount (₱)" type="number" step="0.01" registration={register('amount')} />

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="appr-fund" className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
                Fund
              </label>
              <select id="appr-fund" {...register('fund')} className={selectClass}>
                {(options?.funds ?? []).map((fund) => (
                  <option key={fund.key} value={fund.key}>
                    {fund.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="appr-class" className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
                Expense class
              </label>
              <select id="appr-class" {...register('expenseClass')} className={selectClass}>
                {(options?.expenseClasses ?? []).map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="appr-dept" className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
              Implementing office (Parent Department)
            </label>
            <select id="appr-dept" {...register('departmentId')} className={selectClass}>
              <option value="">— none —</option>
              {departments
                .filter((department) => department.unitType !== 'division')
                .map((department) => (
                  <option key={department.id} value={department.id}>
                    {formatOfficeHierarchyLabel(department)}
                  </option>
                ))}
            </select>
            <p className="mt-1 text-xs text-text-faint">
              Enacted appropriations belong to top-level parent departments; child division slices are allocated below after enactment.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <FormField allowUnavailable label="PAP code" registration={register('papCode')} />
            <FormField allowUnavailable label="UACS code" registration={register('uacsCode')} />
          </div>
        </div>
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

function DivisionAllocationsForm({ appropriation, onClose, onSaved }) {
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [poolData, setPoolData] = useState(null)
  const [rows, setRows] = useState([])
  const [serverError, setServerError] = useState('')

  useEffect(() => {
    let cancelled = false
    financeApi
      .fetchAppropriationDivisions(appropriation.id)
      .then((data) => {
        if (cancelled) return
        setPoolData(data)
        const existingByDiv = new Map((data.divisions ?? []).map((d) => [Number(d.divisionId), d]))
        const allDivIds = new Map()
        for (const avail of data.availableDivisions ?? []) {
          allDivIds.set(Number(avail.id), avail)
        }
        for (const existing of data.divisions ?? []) {
          if (!allDivIds.has(Number(existing.divisionId))) {
            allDivIds.set(Number(existing.divisionId), {
              id: existing.divisionId,
              code: existing.divisionCode,
              name: existing.divisionName,
              status: existing.divisionStatus ?? 'active',
            })
          }
        }
        const merged = [...allDivIds.values()].map((div) => {
          const existing = existingByDiv.get(Number(div.id))
          return {
            divisionId: Number(div.id),
            divisionCode: div.code,
            divisionName: div.name,
            divisionStatus: div.status ?? 'active',
            amount: existing ? String(existing.amount ?? 0) : '',
            status: existing?.status ?? 'active',
            remarks: existing?.remarks ?? '',
            committed: Number(existing?.committed ?? 0),
            programmed: Number(existing?.programmed ?? 0),
            obligated: Number(existing?.obligated ?? 0),
            hasPersistedRow: Boolean(existing),
          }
        })
        setRows(merged)
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setServerError(err.response?.data?.message ?? 'Could not load division allocations for this appropriation.')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [appropriation.id])

  const updateRow = (divisionId, field, value) => {
    setRows((prev) =>
      prev.map((row) => (Number(row.divisionId) === Number(divisionId) ? { ...row, [field]: value } : row))
    )
  }

  const totalCents = Math.round(Number(poolData?.amount ?? appropriation.amount ?? 0) * 100)
  const parentCommittedCents = Math.round(Number(poolData?.parentDirectCommitted ?? 0) * 100)
  const allocatedCents = rows.reduce(
    (sum, row) => sum + (row.status === 'active' ? Math.round((Number(row.amount) || 0) * 100) : 0),
    0
  )
  const remainingParentPoolCents = totalCents - allocatedCents
  const remainingDirectAvailableCents = remainingParentPoolCents - parentCommittedCents
  const exceedsCeiling = allocatedCents + parentCommittedCents > totalCents

  const handleSave = async () => {
    setServerError('')
    if (exceedsCeiling) {
      setServerError('Total division slices plus direct parent commitments exceed the enacted appropriation.')
      return
    }
    setSaving(true)
    try {
      const payloadRows = rows
        .filter((r) => r.hasPersistedRow || r.status === 'closed' || Number(r.amount) > 0)
        .map((r) => ({
          divisionId: r.divisionId,
          amount: r.status === 'closed' ? 0 : Math.max(0, Number(r.amount) || 0),
          status: r.status,
          remarks: r.remarks?.trim() || null,
        }))
      await financeApi.saveAppropriationDivisions(appropriation.id, { allocations: payloadRows })
      onSaved()
      onClose()
    } catch (err) {
      setServerError(err.response?.data?.message ?? 'Could not save division allocations.')
    } finally {
      setSaving(false)
    }
  }

  const moneyFmt = (c) =>
    `₱${(c / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

  return (
    <LargeFormPage
      title={`Division Budget Sub-Allocations — ${appropriation.ordinanceNo}`}
      purpose={`${appropriation.title} (${appropriation.departmentName ?? 'Office'}). Sub-allocating divides the enacted appropriation without inflating municipal totals.`}
      onBack={onClose}
      backLabel="Back to appropriations"
      error={serverError}
      actions={
        <>
          <InlineAiCopilot
            scopeContext="appropriation"
            entityId={appropriation.id}
            entityLabel={appropriation.ordinanceNo}
            fiscalYear={appropriation.fiscalYear}
            buttonLabel="AI What-If Simulator"
          />
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={loading || saving || exceedsCeiling || rows.length === 0}
            onClick={handleSave}
          >
            {saving ? 'Saving…' : 'Save division allocations'}
          </Button>
        </>
      }
    >
      <LargeFormPage.Section
        title="Appropriation Pool Summary"
        description="Parent central pool and direct parent commitments limit what can be carved out to child divisions."
      >
        <div className="grid gap-4 sm:grid-cols-4">
          <div className="rounded border border-border-muted bg-surface p-3">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Enacted Authority</p>
            <p className="mt-1 text-base font-bold text-navy">{moneyFmt(totalCents)}</p>
          </div>
          <div className="rounded border border-border-muted bg-surface p-3">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Divided to Divisions</p>
            <p className={`mt-1 text-base font-bold ${exceedsCeiling ? 'text-danger' : 'text-navy'}`}>
              {moneyFmt(allocatedCents)}
            </p>
          </div>
          <div className="rounded border border-border-muted bg-surface p-3">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Direct Parent Committed</p>
            <p className="mt-1 text-base font-semibold text-text-secondary">{moneyFmt(parentCommittedCents)}</p>
          </div>
          <div className="rounded border border-border-muted bg-surface p-3">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Remaining Parent Pool</p>
            <p className={`mt-1 text-base font-bold ${remainingDirectAvailableCents < 0 ? 'text-danger' : 'text-success'}`}>
              {moneyFmt(remainingParentPoolCents)}
            </p>
          </div>
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Child Division Slices"
        description="Assign amounts to active divisions under this parent department. Closed divisions return zero uncommitted funds to the central pool."
      >
        {loading ? (
          <p className="text-[13px] text-text-faint">Loading child divisions…</p>
        ) : rows.length === 0 ? (
          <p className="rounded border border-border-muted bg-sidebar/40 px-4 py-6 text-center text-[13px] text-text-faint">
            No active child divisions exist under {appropriation.departmentName}. Administrators can add divisions in Departments &amp; Units.
          </p>
        ) : (
          <div className="space-y-3">
            {rows.map((row) => {
              const cannotClose = row.committed > 0
              const belowFloor = row.status === 'active' && (Number(row.amount) || 0) < row.committed
              const rowAmount = row.status === 'closed' ? 0 : (Number(row.amount) || 0)
              const remSlice = Math.max(0, rowAmount - row.committed)
              return (
                <div
                  key={row.divisionId}
                  className="grid gap-3 rounded-lg border border-border-muted bg-surface p-4 lg:grid-cols-12 lg:items-start"
                >
                  <div className="lg:col-span-4">
                    <p className="font-mono text-xs text-navy">{row.divisionCode}</p>
                    <p className="text-sm font-medium text-navy">{row.divisionName}</p>
                    <p className="mt-1 text-[11px] text-text-faint">
                      Programmed: {peso(row.programmed)} · Obligated: {peso(row.obligated)} ·{' '}
                      Available: {peso(remSlice)}
                    </p>
                  </div>

                  <div className="lg:col-span-3">
                    <label
                      htmlFor={`div-amt-${row.divisionId}`}
                      className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase"
                    >
                      Allocation Amount (₱)
                    </label>
                    <input
                      id={`div-amt-${row.divisionId}`}
                      type="number"
                      step="0.01"
                      min={row.committed}
                      disabled={row.status === 'closed'}
                      value={row.status === 'closed' ? '0' : row.amount}
                      onChange={(e) => updateRow(row.divisionId, 'amount', e.target.value)}
                      className={`w-full rounded border px-3 py-2 text-[13px] text-navy focus:outline-none disabled:bg-sidebar ${
                        belowFloor ? 'border-danger' : 'border-border-muted focus:border-navy'
                      }`}
                    />
                    {row.committed > 0 && (
                      <p className={`mt-1 text-[11px] ${belowFloor ? 'text-danger' : 'text-text-faint'}`}>
                        Min floor: {peso(row.committed)} committed
                      </p>
                    )}
                  </div>

                  <div className="lg:col-span-2">
                    <label
                      htmlFor={`div-status-${row.divisionId}`}
                      className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase"
                    >
                      Status
                    </label>
                    <select
                      id={`div-status-${row.divisionId}`}
                      value={row.status}
                      onChange={(e) => {
                        const nextStatus = e.target.value
                        updateRow(row.divisionId, 'status', nextStatus)
                      }}
                      className="w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
                    >
                      <option value="active">Active</option>
                      <option value="closed" disabled={cannotClose}>
                        Closed{cannotClose ? ' (in use)' : ''}
                      </option>
                    </select>
                  </div>

                  <div className="lg:col-span-3">
                    <label
                      htmlFor={`div-rem-${row.divisionId}`}
                      className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase"
                    >
                      Remarks (optional)
                    </label>
                    <input
                      id={`div-rem-${row.divisionId}`}
                      type="text"
                      value={row.remarks}
                      onChange={(e) => updateRow(row.divisionId, 'remarks', e.target.value)}
                      placeholder="Purpose or quarter notes…"
                      className="w-full rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
                    />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

export default function Appropriations() {
  const { user } = useAuth()
  const permissions = usePermissions()
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const [error, setError] = useState('')
  const [tab, setTab] = useState('appropriations')
  const [loadedYear, setLoadedYear] = useState(null)
  const [lineSnapshot, setRows] = useState([])
  const rows = String(loadedYear) === String(fiscalYear) ? lineSnapshot : []
  const [obligationSnapshot, setObligations] = useState([])
  const obligations = String(loadedYear) === String(fiscalYear) ? obligationSnapshot : []
  const [options, setOptions] = useState(null)
  const [departments, setDepartments] = useState([])
  const [creating, setCreating] = useState(false)
  const [allocating, setAllocating] = useState(null)
  const [traceAnchor, setTraceAnchor] = useState(null)
  const [expandedApprIds, setExpandedApprIds] = useState(() => new Set())
  const [refreshToken, setRefreshToken] = useState(0)

  const refresh = useCallback(() => setRefreshToken((token) => token + 1), [])
  const canManage = permissions.has('budget.manageAppropriations')
  const canAllocateDivisions = permissions.has('budget.allocateDivisions')
  const canManageLineDivisions = (line) => {
    if (!canAllocateDivisions || line.status !== 'enacted' || !line.departmentId) return false
    if (canManage || permissions.has('budget.prepareExecutive')) return true
    return (
      Number(user?.departmentId) === Number(line.departmentId) ||
      (line.departmentHeadUserId != null && Number(user?.id) === Number(line.departmentHeadUserId))
    )
  }
  const toggleApprExpand = (id) => {
    setExpandedApprIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  useEffect(() => {
    let cancelled = false
    Promise.all([
      financeApi.fetchAppropriations({ fiscalYear }),
      financeApi.fetchObligations({ fiscalYear }),
      financeApi.fetchAppropriationOptions(),
      fetchOfficeDirectory().catch(() => []),
    ])
      .then(([lines, obligationRows, optionSet, directoryRows]) => {
        if (cancelled) return
        setError('')
        setLoadedYear(fiscalYear)
        setRows(lines)
        setObligations(obligationRows)
        setOptions(optionSet)
        if (Array.isArray(directoryRows) && directoryRows.length > 0) {
          setDepartments(directoryRows)
        } else {
          const seen = new Map()
          for (const line of lines) {
            if (line.departmentId && !seen.has(line.departmentId)) {
              seen.set(line.departmentId, { id: line.departmentId, name: line.departmentName, unitType: 'department' })
            }
          }
          setDepartments([...seen.values()])
        }
      })
      .catch((issue) => { if (!cancelled) setError(issue.response?.data?.message || 'The appropriation register could not be loaded.') })
    return () => {
      cancelled = true
    }
  }, [refreshToken, fiscalYear])

  const totals = rows.filter((row) => row.status === 'enacted').reduce(
    (sum, row) => ({
      amount: sum.amount + Number(row.amount ?? 0),
      allocated: sum.allocated + Number(row.allocated ?? 0),
      unallocated: sum.unallocated + Number(row.unallocatedAvailable ?? 0),
      programmed: sum.programmed + Number(row.programmed ?? 0),
      obligated: sum.obligated + Number(row.obligated ?? 0),
      available: sum.available + Number(row.available ?? 0),
    }),
    { amount: 0, allocated: 0, unallocated: 0, programmed: 0, obligated: 0, available: 0 }
  )

  // Two independent tables on one page, so each keeps its own controls and its
  // own page position — searching the ordinance lines must not disturb the
  // obligation register, and paging one must not scroll the other. Every money
  // column sorts on the raw number rather than the formatted peso string.
  const lineTable = useTableControls(rows, {
    searchKeys: ['ordinanceNo', 'title', 'papCode', 'departmentName', 'fundLabel', 'expenseClassLabel'],
    filters: [
      { key: 'fundLabel', label: 'All funds' },
      { key: 'expenseClassLabel', label: 'All expense classes' },
      { key: 'departmentName', label: 'All offices' },
      { key: 'status', label: 'All statuses' },
    ],
    accessors: {
      amount: (row) => Number(row.amount ?? 0),
      programmed: (row) => Number(row.programmed ?? 0),
      obligated: (row) => Number(row.obligated ?? 0),
      available: (row) => Number(row.available ?? 0),
    },
  })

  const obligationTable = useTableControls(obligations, {
    searchKeys: ['obligationNo', 'prNumber', 'appropriationTitle', 'ordinanceNo', 'certifiedByName'],
    filters: [
      { key: 'status', label: 'All statuses' },
      { key: 'certifiedByName', label: 'All certifying officers' },
    ],
    accessors: { amount: (row) => Number(row.amount ?? 0) },
  })

  const { pageRows: linePage, paginationProps: lineProps } = lineTable
  const { pageRows: obligationPage, paginationProps: obligationProps } = obligationTable

  if (allocating) {
    return (
      <DashboardPage>
        <DivisionAllocationsForm
          appropriation={allocating}
          onClose={() => setAllocating(null)}
          onSaved={() => {
            setExpandedApprIds((prev) => new Set([...prev, allocating.id]))
            refresh()
          }}
        />
      </DashboardPage>
    )
  }

  // Item 12: the appropriation form renders as a full page, not as a modal
  // over the register.
  if (creating) {
    return (
      <DashboardPage>
        <AppropriationForm
          options={options}
          departments={departments}
          onClose={() => setCreating(false)}
          onSubmit={async (values) => {
            await financeApi.createAppropriation(values)
            refresh()
          }}
        />
      </DashboardPage>
    )
  }

  return (
    <DashboardPage>
      <PageHeader
        title="Appropriation Register"
        subtitle="Ordinance lines the LGU may spend against, and the obligations raised on them."
        actions={
          canManage && (
            <Button icon={Plus} onClick={() => setCreating(true)}>
              RECORD LINE
            </Button>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-4"><FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} /><Link className="text-sm text-navy underline" to="/budget/controls">Allocations and closeouts</Link><Link className="text-sm text-navy underline" to="/budget/year-end">Savings and year-end closing</Link></div>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <p className="text-xs text-text-secondary">Totals below include enacted lines only. Draft amounts are proposals. Closed lines retain their historical records.</p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {[
          ['Total appropriated', totals.amount, 'Authorised by ordinance'],
          ['Programmed in the APP', totals.programmed, 'Planned, not committed'],
          ['Obligated', totals.obligated, 'Committed by ORS'],
          ['Unobligated', totals.available, 'Appropriation less live obligations'],
          ['Approved allocations', totals.allocated, 'Reserved for projects'],
          ['Available for allocation', totals.unallocated, 'After project reservations'],
        ].map(([label, value, hint]) => (
          <div key={label} className="rounded-lg border border-border-muted bg-surface p-4">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">{label}</p>
            <p className="mt-1 text-lg font-bold text-navy">{peso(value)}</p>
            <p className="mt-1 text-xs text-text-faint">{hint}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            aria-pressed={tab === item.key}
            className={`flex items-center gap-2 rounded border px-4 py-2 text-[11px] font-medium tracking-[0.03em] uppercase ${
              tab === item.key
                ? 'border-navy bg-accent text-accent-fg'
                : 'border-border-muted bg-surface text-text-secondary'
            }`}
          >
            <item.icon size={13} />
            {item.label}
          </button>
        ))}
      </div>

      {tab === 'appropriations' ? (
        <Card title="Appropriation Lines" icon={Landmark} bodyClassName="">
          <div className="border-b border-border-muted p-4">
            <TableToolbar
              {...lineTable.toolbarProps}
              searchPlaceholder="Search ordinance, title, PAP code or office…"
            />
          </div>
          {lineTable.rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-text-faint">
              {lineTable.totalBeforeFilters === 0
                ? 'No appropriation lines recorded yet.'
                : 'No appropriation lines match your search or filters.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-sidebar">
                  <tr>
                    <SortableTh {...lineTable.sortProps('ordinanceNo')}>Line</SortableTh>
                    <SortableTh {...lineTable.sortProps('fundLabel')}>Fund / Class</SortableTh>
                    <SortableTh {...lineTable.sortProps('departmentName')}>Office &amp; Division Pool</SortableTh>
                    <SortableTh {...lineTable.sortProps('amount')}>Appropriated</SortableTh>
                    <SortableTh {...lineTable.sortProps('programmed')}>Programmed</SortableTh>
                    <SortableTh {...lineTable.sortProps('obligated')}>Obligated</SortableTh>
                    <SortableTh {...lineTable.sortProps('available')}>Unobligated</SortableTh>
                    <SortableTh {...lineTable.sortProps('status')}>Status</SortableTh>
                    <Th>Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {linePage.map((row) => {
                    const divList = row.divisionAllocations ?? []
                    const hasDivisions = divList.length > 0
                    const isExpanded = expandedApprIds.has(row.id)
                    return (
                      <Fragment key={row.id}>
                        <tr className="border-t border-border-muted">
                          <td className="px-4 py-3">
                            <div className="flex items-start gap-2">
                              {hasDivisions && (
                                <button
                                  type="button"
                                  onClick={() => toggleApprExpand(row.id)}
                                  aria-expanded={isExpanded}
                                  aria-label={isExpanded ? `Collapse divisions for ${row.title}` : `Expand divisions for ${row.title}`}
                                  className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border-muted bg-surface text-navy hover:bg-sidebar"
                                >
                                  {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                </button>
                              )}
                              <div>
                                <span className="font-mono text-xs text-navy">{row.ordinanceNo}</span>
                                <p className="text-[11px] text-text-faint">FY {row.fiscalYear}</p>
                                <p className="mt-0.5 max-w-xs text-[13px] text-navy">{row.title}</p>
                                {row.papCode && <p className="mt-0.5 text-[11px] text-text-faint">{row.papCode}</p>}
                              </div>
                            </div>
                          </td>
                          <td className="px-4 py-3 text-[13px] text-text-secondary">
                            {row.fundLabel}
                            <p className="mt-0.5 text-[11px] text-text-faint">{row.expenseClassLabel}</p>
                          </td>
                          <td className="px-4 py-3 text-[13px] text-text-secondary">
                            <p className="text-navy">{row.departmentName ?? '—'}</p>
                            {Number(row.divisionAllocatedTotal ?? 0) > 0 && (
                              <p className="mt-0.5 text-[11px] text-text-faint">
                                Divided: <strong className="text-text-secondary">{peso(row.divisionAllocatedTotal)}</strong>
                                {' · '}Central Pool: <strong className="text-text-secondary">{peso(row.unallocatedParentPool)}</strong>
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3 text-[13px] font-semibold whitespace-nowrap text-navy">
                            {peso(row.amount)}
                          </td>
                          <td className="px-4 py-3 text-[13px] whitespace-nowrap text-text-secondary">
                            {peso(row.programmed)}
                          </td>
                          <td className="px-4 py-3 text-[13px] whitespace-nowrap">{peso(row.obligated)}</td>
                          <td className="px-4 py-3 text-[13px] font-semibold whitespace-nowrap text-success">
                            {peso(row.available)}
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={APPROPRIATION_STATUS_TONES[row.status]}>{row.status}</Badge>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex w-max items-center gap-2">
                              <Button
                                size="table"
                                variant="ghost"
                                icon={GitCommitHorizontal}
                                onClick={() => setTraceAnchor({ type: 'appropriation', id: row.id, label: row.title })}
                              >
                                Trace Flow
                              </Button>
                              {canManageLineDivisions(row) && (
                                <Button
                                  size="table"
                                  variant="secondary"
                                  icon={GitBranch}
                                  onClick={() => setAllocating(row)}
                                >
                                  Divisions
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {hasDivisions && isExpanded && divList.map((div) => (
                          <tr key={`${row.id}-div-${div.divisionId}`} className="border-t border-border-muted/60 bg-sidebar/35">
                            <td className="py-2 pl-10 pr-4 text-xs text-navy" colSpan={2}>
                              <span className="inline-flex items-center gap-1.5 font-mono text-text-secondary">
                                <GitBranch size={11} className="text-text-faint" />
                                {div.divisionCode} — {div.divisionName}
                              </span>
                            </td>
                            <td className="px-4 py-2 text-[11px] text-text-faint">
                              Division slice {div.remarks ? `· ${div.remarks}` : ''}
                            </td>
                            <td className="px-4 py-2 text-xs font-medium whitespace-nowrap text-navy">
                              {peso(div.amount)}
                            </td>
                            <td className="px-4 py-2 text-xs whitespace-nowrap text-text-secondary">
                              {peso(div.programmed)}
                            </td>
                            <td className="px-4 py-2 text-xs whitespace-nowrap">{peso(div.obligated)}</td>
                            <td className="px-4 py-2 text-xs whitespace-nowrap text-text-secondary">
                              {peso(div.availableToObligate)}
                            </td>
                            <td className="px-4 py-2">
                              <Badge tone={div.status === 'active' ? 'info' : 'neutral'}>{div.status}</Badge>
                            </td>
                            <td className="px-4 py-2" />
                          </tr>
                        ))}
                      </Fragment>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        <Pagination {...lineProps} label="appropriation lines" />
        </Card>
      ) : (
        <Card title="Obligation Register — confirmed budget obligations" icon={Scale} bodyClassName="">
          <div className="border-b border-border-muted p-4">
            <p className="mb-3 text-[12.5px] leading-relaxed text-text-secondary">
              Each entry confirms a sum set aside against an appropriation, so it cannot be spent
              twice. <Term term="Obligation" short help />
            </p>
            <TableToolbar
              {...obligationTable.toolbarProps}
              searchPlaceholder="Search ORS, requisition or appropriation…"
            />
          </div>
          {obligationTable.rows.length === 0 ? (
            <p className="px-4 py-8 text-center text-[13px] text-text-faint">
              {obligationTable.totalBeforeFilters === 0
                ? 'No obligations raised yet. An Obligation Request is created when the Budget Officer certifies a requisition.'
                : 'No obligations match your search or filters.'}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-sidebar">
                  <tr>
                    <SortableTh {...obligationTable.sortProps('obligationNo')}>ORS No.</SortableTh>
                    <SortableTh {...obligationTable.sortProps('prNumber')}>Requisition</SortableTh>
                    <SortableTh {...obligationTable.sortProps('appropriationTitle')}>Charged to</SortableTh>
                    <SortableTh {...obligationTable.sortProps('amount')}>Amount</SortableTh>
                    <SortableTh {...obligationTable.sortProps('certifiedByName')}>Certified by</SortableTh>
                    <SortableTh {...obligationTable.sortProps('certifiedAt')}>Date</SortableTh>
                    <SortableTh {...obligationTable.sortProps('status')}>Status</SortableTh>
                  </tr>
                </thead>
                <tbody>
                  {obligationPage.map((row) => (
                    <tr key={row.id} className="border-t border-border-muted">
                      <td className="px-4 py-3 font-mono text-xs text-navy">{row.obligationNo}</td>
                      <td className="px-4 py-3 font-mono text-xs text-text-secondary">{row.prNumber ?? '—'}</td>
                      <td className="px-4 py-3 text-[13px] text-text-secondary">
                        {row.appropriationTitle}
                        <p className="mt-0.5 text-[11px] text-text-faint">{row.ordinanceNo}</p>
                      </td>
                      <td className="px-4 py-3 text-[13px] font-semibold whitespace-nowrap text-navy">
                        {peso(row.amount)}
                      </td>
                      <td className="px-4 py-3 text-[13px] text-text-secondary">{row.certifiedByName ?? '—'}</td>
                      <td className="px-4 py-3 text-[13px] whitespace-nowrap text-text-secondary">
                        {row.certifiedAt ? new Date(row.certifiedAt).toLocaleDateString() : '—'}
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={OBLIGATION_STATUS_TONES[row.status]}>{row.status}</Badge>
                        {row.cancellationReason && (
                          <p className="mt-1 max-w-xs text-[11px] text-text-faint">{row.cancellationReason}</p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        <Pagination {...obligationProps} label="obligations" />
        </Card>
      )}
      <TraceabilityDrawer anchor={traceAnchor} onClose={() => setTraceAnchor(null)} />
    </DashboardPage>
  )
}
