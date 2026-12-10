import OptionalWorkflowInput from '../../components/ui/OptionalWorkflowInput'
import { Fragment, useEffect, useState, useCallback, useRef } from 'react'
import { Plus, Landmark, Users, Trash2, AlertTriangle, Gavel, CalendarClock, ChevronDown, ChevronRight, GitCommitHorizontal } from 'lucide-react'
import TraceabilityDrawer from '../../components/procurement/TraceabilityDrawer'
import * as budgetApi from '../../api/budgetPreparation'
import {
  BUDGET_STAGES,
  BUDGET_STATUS_TONES,
  PROPOSAL_STATUS_LABELS,
  PROPOSAL_STATUS_TONES,
} from '../../api/budgetPreparation'
import { fetchAipEntries } from '../../api/planning'
import { usePermissions } from '../../context/usePermissions'
import { useAuth } from '../../context/useAuth'
import { fetchOfficeDirectory } from '../../api/departments'
import DashboardPage from '../../components/ui/DashboardPage'
import WorkHoursDateTimeInput from '../../components/ui/WorkHoursDateTimeInput'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import LargeFormPage from '../../components/ui/LargeFormPage'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import NextStep from '../../components/ui/NextStep'
import { budgetNext } from '../../config/nextSteps'
import { useTableControls } from '../../components/ui/useTableControls'
import useFormRecovery from '../../hooks/useFormRecovery'
import DraftRecoveryNotice from '../../components/ui/DraftRecoveryNotice'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import { useActionQueue } from '../../context/useActionQueue'

// Steps 6 to 14: from an office asking for money to the Sanggunian granting it.
//
// The stepper is the point of this page. Every stage is a different body — the
// offices, the Budget Council, the Planning Office, the Local Finance
// Committee, the Mayor, the Sanggunian, the province — and the single most
// useful thing the screen can say is which of them is holding the budget right
// now, because that is the question everyone in the building is asking.

const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const inputClass =
  'w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none'

const emptyLine = () => ({
  title: '',
  aipEntryId: '',
  divisionId: '',
  expenseClass: 'mooe',
  fund: 'generalFund',
  proposedAmount: '',
})

function Stepper({ budget }) {
  const currentIndex = BUDGET_STAGES.findIndex((stage) => stage.key === budget.status)

  return (
    <div className="flex flex-wrap gap-1">
      {BUDGET_STAGES.map((stage, index) => {
        const done = currentIndex > index || budget.status === 'enacted'
        const current = currentIndex === index && budget.status !== 'enacted'
        return (
          <div
            key={stage.key}
            className={`flex-1 rounded border px-2 py-1.5 text-[10px] leading-tight ${
              current
                ? 'border-accent bg-accent/10 text-navy'
                : done
                  ? 'border-success/30 bg-success/10 text-text-secondary'
                  : 'border-border-muted text-text-faint'
            }`}
            style={{ minWidth: '92px' }}
          >
            <p className="font-medium">{stage.label}</p>
            <p className="mt-0.5">{stage.body}</p>
          </div>
        )
      })}
    </div>
  )
}

function ProposalForm({ budget, existing, onClose, onSaved }) {
  const { user } = useAuth()
  const permissions = usePermissions()
  const canChooseOffice = permissions.has('budget.prepareExecutive') && !existing
  const [departments, setDepartments] = useState([])
  const [allOffices, setAllOffices] = useState([])
  const [departmentId, setDepartmentId] = useState(existing?.departmentId ?? user?.departmentId ?? '')
  const [aipEntries, setAipEntries] = useState([])
  const [lines, setLines] = useState(
    existing?.lines?.length
      ? existing.lines.map((l) => ({ ...l, aipEntryId: l.aipEntryId ?? '', divisionId: l.divisionId ?? '' }))
      : [emptyLine()]
  )
  const [justification, setJustification] = useState(existing?.justification ?? '')
  const recovery = useFormRecovery(`budget-proposal-${budget.id}-${existing?.id ?? 'new'}`, { departmentId, lines, justification }, draft => {
    setDepartmentId(draft.departmentId); setLines(draft.lines); setJustification(draft.justification)
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchOfficeDirectory().then((rows) => {
      if (cancelled) return
      setAllOffices(rows)
      if (canChooseOffice) {
        setDepartments(
          rows.filter(
            (office) =>
              office.unitType !== 'division' &&
              !budget.proposals.some((proposal) => proposal.departmentId === office.id)
          )
        )
      }
    }).catch(() => { if (!cancelled && canChooseOffice) setError('Could not load the office directory.') })
    return () => { cancelled = true }
  }, [canChooseOffice, budget.proposals])

  const childDivisions = allOffices.filter(
    (office) =>
      office.unitType === 'division' &&
      Number(office.parentDepartmentId) === Number(departmentId) &&
      office.status === 'active'
  )

  useEffect(() => {
    let cancelled = false
    fetchAipEntries({ fiscalYear: budget.fiscalYear })
      .then((rows) => {
        if (!cancelled) setAipEntries(rows)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [budget.fiscalYear])

  const total = lines.reduce((sum, line) => sum + (Number(line.proposedAmount) || 0), 0)
  const ceiling = existing?.growthCeiling ?? null
  const overCeiling = ceiling !== null && total > ceiling

  const updateLine = (index, field, value) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, [field]: value } : line)))

  // Item 12: a proposal with dynamic lines is a financial form — a full page
  // with sections, not a scroll-heavy modal.
  return (
    <LargeFormPage
      title={existing ? `Edit proposal — ${existing.departmentName}` : 'New budget proposal'}
      purpose={`Office request for FY ${budget.fiscalYear}. Link capital lines to the investment program so the consolidation check passes.`}
      onBack={onClose}
      backLabel="Back to budget"
      error={error}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={saving || !departmentId || (canChooseOffice && !departments.some((office) => office.id === Number(departmentId)))}
            onClick={async () => {
              if (saving) return
              setError('')
              setSaving(true)
              try {
                const payload = {
                  executiveBudgetId: budget.id,
                  departmentId: Number(departmentId),
                  justification,
                  lines: lines.map((line) => ({
                    title: line.title,
                    expenseClass: line.expenseClass,
                    fund: line.fund ?? 'generalFund',
                    proposedAmount: Number(line.proposedAmount),
                    aipEntryId: line.aipEntryId ? Number(line.aipEntryId) : null,
                    divisionId: line.divisionId ? Number(line.divisionId) : null,
                    papCode: line.papCode ?? '',
                    uacsCode: line.uacsCode ?? '',
                    remarks: line.remarks ?? '',
                    isDevelopmentFund: Boolean(line.isDevelopmentFund),
                    isLdrrmf: Boolean(line.isLdrrmf),
                  })),
                }
                if (existing) await budgetApi.updateProposal(existing.id, payload)
                else await budgetApi.createProposal(payload)
                recovery.clearDraft()
                onSaved()
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not save the proposal.')
              } finally {
                setSaving(false)
              }
            }}
          >
            {saving ? 'Saving…' : 'Save draft'}
          </Button>
        </>
      }
    >
      {canChooseOffice && <LargeFormPage.Section title="Requesting office"><label className="text-xs text-text-secondary">Office<select value={departmentId} onChange={(event) => setDepartmentId(event.target.value)} className={`mt-1 ${inputClass}`}><option value="">Select an office without a proposal</option>{departments.map((office) => <option key={office.id} value={office.id}>{office.name}</option>)}</select></label></LargeFormPage.Section>}
      {overCeiling && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 p-4">
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
          <p className="text-xs text-text-secondary">
            {peso(total)} exceeds the {existing.ceilingGrowthPct}% growth ceiling of {peso(ceiling)} over last
            year&apos;s {peso(existing.previousYearAppropriation)}. This is allowed, but a justification is required
            before it can be submitted — the hearing will ask.
          </p>
        </div>
      )}
      <DraftRecoveryNotice draft={recovery} />

      <LargeFormPage.Section
        title="Proposal lines"
        description="What the office is asking for. Capital lines should cite the investment programme project behind them."
      >
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium tracking-[0.02em] text-text-secondary">Lines</span>
            <Button
              size="sm"
              onClick={() => setLines((current) => [...current, emptyLine()])}
            >
              Add line
            </Button>
          </div>

          <div className="flex flex-col gap-2">
            {lines.map((line, index) => (
              <div key={index} className="rounded border border-border-muted/70 p-2">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                  <input
                    placeholder="What the office is asking for"
                    value={line.title}
                    onChange={(event) => updateLine(index, 'title', event.target.value)}
                    className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-6"
                  />
                  <select
                    value={line.expenseClass}
                    onChange={(event) => updateLine(index, 'expenseClass', event.target.value)}
                    className="min-h-11 rounded border border-border-muted px-2 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-2"
                  >
                    <option value="mooe">MOOE</option>
                    <option value="capitalOutlay">Capital Outlay</option>
                    <option value="personalServices">Personal Services</option>
                  </select>
                  <input
                    type="number"
                    placeholder="Amount"
                    value={line.proposedAmount}
                    onChange={(event) => updateLine(index, 'proposedAmount', event.target.value)}
                    className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-3"
                  />
                  <Button
                    size="sm"
                    variant="danger"
                    icon={Trash2}
                    onClick={() => setLines((current) => current.filter((_, i) => i !== index))}
                    disabled={lines.length === 1}
                    aria-label="Remove line"
                    className="w-full sm:col-span-1 sm:w-auto"
                  >
                    <span className="sm:hidden">Remove line</span>
                  </Button>
                </div>

                {/* The link back to the investment program. Capital lines that
                    cite nothing are what the Planning Office's consolidation
                    check catches, so the form offers the list up front. */}
                <select
                  value={line.aipEntryId ?? ''}
                  onChange={(event) => updateLine(index, 'aipEntryId', event.target.value)}
                  className="mt-2 min-h-11 w-full rounded border border-border-muted px-3 py-1.5 text-xs text-navy focus:border-navy focus:outline-none"
                >
                  <option value="">No investment programme project (standing cost)</option>
                  {aipEntries.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title} — {peso(entry.estimatedCost)}
                    </option>
                  ))}
                </select>
                {childDivisions.length > 0 && (
                  <select
                    aria-label="Target unit or division"
                    value={line.divisionId ?? ''}
                    onChange={(event) => updateLine(index, 'divisionId', event.target.value)}
                    className="mt-2 min-h-11 w-full rounded border border-border-muted px-3 py-1.5 text-xs text-navy focus:border-navy focus:outline-none"
                  >
                    <option value="">Parent Department Central Pool</option>
                    {childDivisions.map((div) => (
                      <option key={div.id} value={div.id}>
                        Division: {div.code} — {div.name}
                      </option>
                    ))}
                  </select>
                )}
                {line.expenseClass === 'capitalOutlay' && !line.aipEntryId && (
                  <p className="mt-1 text-[11px] text-warning">
                    A capital outlay request with no investment programme project behind it funds something the LGU
                    never programmed.
                  </p>
                )}
              </div>
            ))}
          </div>

          <p className="mt-3 text-right text-sm font-bold text-navy">Total: {peso(total)}</p>
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Justification"
        description="Why the office needs this. Required when the request exceeds its growth ceiling."
      >
        <label className="text-xs text-text-secondary">
          Justification
          <OptionalWorkflowInput as="textarea"
            rows={3}
            value={justification}
            onChange={(event) => setJustification(event.target.value)}
            className={`mt-1 ${inputClass}`}
          />
        </label>
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

// One form for both the Budget Council's recommendation and the deliberation's
// final figures. They are the same act on different columns: read every line,
// write a number against it, and never above what was asked.
function AmountsForm({ proposal, field, title, onClose, onConfirm }) {
  const [amounts, setAmounts] = useState(
    Object.fromEntries(proposal.lines.map((line) => [line.id, line[field] ?? line.proposedAmount]))
  )
  const [notes, setNotes] = useState('')
  const recovery = useFormRecovery(`budget-amounts-${proposal.id}-${field}`, { amounts, notes }, draft => {
    setAmounts(draft.amounts); setNotes(draft.notes)
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const total = Object.values(amounts).reduce((sum, value) => sum + (Number(value) || 0), 0)

  // Item 12: reviewing every line's figure is a complex review screen — a full
  // page, not a modal.
  return (
    <LargeFormPage
      title={`${title} — ${proposal.departmentName}`}
      purpose="Enter a figure against every line. Zero is how a line is refused — it stays on the proposal as the record of what was asked."
      onBack={onClose}
      backLabel="Back to budget"
      error={error}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={saving}
            onClick={async () => {
              if (saving) return
              setSaving(true)
              setError('')
              try {
                await onConfirm({
                  amounts: proposal.lines.map((line) => ({
                    lineId: line.id,
                    amount: Number(amounts[line.id]),
                  })),
                  notes: notes.trim() || undefined,
                })
                recovery.clearDraft()
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not record those figures.')
              } finally {
                setSaving(false)
              }
            }}
          >
            {saving ? 'Saving…' : 'Record'}
          </Button>
        </>
      }
    >
      <LargeFormPage.Section title="Figures">
        <DraftRecoveryNotice draft={recovery} />
        <div className="flex flex-col gap-3">
          {proposal.lines.map((line) => (
            <div key={line.id} className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
              <span className="min-w-0 break-words text-[13px] text-navy sm:col-span-6">
                {line.title}
                {line.divisionCode && (
                  <span className="ml-2 inline-block rounded bg-info-soft px-1.5 py-0.5 text-[10px] font-medium text-navy">
                    Div: {line.divisionCode}
                  </span>
                )}
              </span>
              <span className="text-left text-xs text-text-faint sm:col-span-3 sm:text-right">
                asked {peso(line.proposedAmount)}
              </span>
              <input
                type="number"
                value={amounts[line.id]}
                onChange={(event) =>
                  setAmounts((current) => ({ ...current, [line.id]: event.target.value }))
                }
                className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-3"
              />
            </div>
          ))}

          <p className="text-right text-sm font-bold text-navy">
            {peso(total)} of {peso(proposal.proposedTotal)} requested
          </p>
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section title="Notes" description="Optional remarks recorded with these figures.">
        <label className="text-xs text-text-secondary">
          Notes
          <OptionalWorkflowInput as="textarea" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

// The forms the three form-bearing stages need: the forum's income and ceiling,
// the ordinance number, and the provincial review's outcome.
function StageForm({ budget, stage, options, onClose, onConfirm }) {
  const [values, setValues] = useState({
    estimatedIncome: budget.estimatedIncome ?? '',
    expenditureCeiling: budget.expenditureCeiling ?? '',
    ceilingGrowthPct: budget.ceilingGrowthPct ?? 5,
    ordinanceNo: '',
    ordinanceDate: '',
    provincialReviewOutcome: 'approved',
    provincialRemarks: '',
    remarks: '',
  })
  const recovery = useFormRecovery(`budget-stage-${budget.id}-${stage.action}`, values, setValues)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (field, value) => setValues((current) => ({ ...current, [field]: value }))

  return (
    <Modal title={stage.actionLabel} onClose={onClose}>
      <DraftRecoveryNotice draft={recovery} />
      <div className="flex flex-col gap-3">
        {stage.action === 'return' && (
          <label className="text-xs text-text-secondary">
            Reason for returning the budget and reopening its proposals
            <textarea rows={4} value={values.remarks} onChange={e => set('remarks', e.target.value)} className={`mt-1 ${inputClass}`} />
          </label>
        )}
        {stage.action === 'holdForum' && (
          <>
            <p className="text-xs text-text-faint">
              The Local Finance Committee records what the LGU expects to collect and the ceiling it will spend
              against. A ceiling above the estimated income would not balance (LGC Sec. 324) and is refused.
            </p>
            <label className="text-xs text-text-secondary">
              Estimated income
              <input
                type="number"
                value={values.estimatedIncome}
                onChange={(e) => set('estimatedIncome', e.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className="text-xs text-text-secondary">
              Expenditure ceiling
              <input
                type="number"
                value={values.expenditureCeiling}
                onChange={(e) => set('expenditureCeiling', e.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className="text-xs text-text-secondary">
              Growth ceiling over last year (%)
              <input
                type="number"
                value={values.ceilingGrowthPct}
                onChange={(e) => set('ceilingGrowthPct', e.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
          </>
        )}

        {stage.action === 'enactOrdinance' && (
          <>
            <label className="text-xs text-text-secondary">
              Appropriation Ordinance number
              <input
                value={values.ordinanceNo}
                onChange={(e) => set('ordinanceNo', e.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
            <label className="text-xs text-text-secondary">
              Date enacted
              <input
                type="date"
                value={values.ordinanceDate}
                onChange={(e) => set('ordinanceDate', e.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
          </>
        )}

        {stage.action === 'recordProvincialReview' && (
          <>
            <p className="text-xs text-text-faint">
              Recording the review is what releases the appropriations. An ordinance the province declared inoperative
              in full releases nothing and must be revised and re-enacted instead.
            </p>
            <label className="text-xs text-text-secondary">
              Outcome
              <select
                value={values.provincialReviewOutcome}
                onChange={(e) => set('provincialReviewOutcome', e.target.value)}
                className={`mt-1 ${inputClass}`}
              >
                {(options.provincialOutcomes ?? []).map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs text-text-secondary">
              Remarks
              <OptionalWorkflowInput as="textarea"
                rows={3}
                value={values.provincialRemarks}
                onChange={(e) => set('provincialRemarks', e.target.value)}
                className={`mt-1 ${inputClass}`}
              />
            </label>
          </>
        )}

        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button className="w-full sm:w-auto" variant="secondary" onClick={onClose}>
            CANCEL
          </Button>
          <button
            type="button"
            disabled={saving || (stage.action === 'return' && !values.remarks.trim())}
            onClick={async () => {
              if (saving) return
              setSaving(true)
              setError('')
              try {
                await onConfirm(values)
                recovery.clearDraft()
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not complete that stage.')
              } finally {
                setSaving(false)
              }
            }}
            className="min-h-11 w-full rounded-sm bg-accent px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-accent-fg sm:w-auto"
          >
            {saving ? 'Saving…' : stage.actionLabel}
          </button>
        </div>
      </div>
    </Modal>
  )
}

const proceedingTypesFor = permissions => [
  ...(permissions.has('budget.conductForum') ? ['forum'] : []),
  ...(permissions.has('budget.conductHearing') ? ['hearing'] : []),
  ...(permissions.has('budget.finaliseExecutive') || permissions.has('budget.conductHearing') ? ['deliberation'] : []),
]
const proceedingsEditable = status => ['draft', 'returned', 'pendingMbcReview', 'pendingPlanningConsolidation', 'pendingBudgetForum', 'pendingBudgetHearing', 'pendingFinalisation'].includes(status)
const localDateTime = value => {
  if (!value) return ''
  const date = new Date(value)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}
function ProceedingForm({ budget, proceeding, permissions, onClose, onSaved }) {
  const [values, setValues] = useState({
    type: proceeding?.type ?? proceedingTypesFor(permissions)[0],
    scheduledAt: localDateTime(proceeding?.scheduledAt),
    heldAt: localDateTime(proceeding?.heldAt),
    venue: proceeding?.venue ?? '',
    agenda: proceeding?.agenda ?? '',
    minutes: proceeding?.minutes ?? '',
  })
  const recovery = useFormRecovery(`budget-proceeding-${budget.id}-${proceeding?.id ?? 'new'}`, values, setValues)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const set = (field, value) => setValues((current) => ({ ...current, [field]: value }))

  return (
    <Modal title={proceeding ? 'Amend proceeding record' : 'Record a proceeding'} onClose={onClose}>
      <DraftRecoveryNotice draft={recovery} />
      <div className="flex flex-col gap-3">
        <label className="text-xs text-text-secondary">
          Type
          <select disabled={Boolean(proceeding)} value={values.type} onChange={(e) => set('type', e.target.value)} className={`mt-1 ${inputClass}`}>
            {proceedingTypesFor(permissions).map(type => <option key={type} value={type}>{({ forum: 'Budget forum', hearing: 'Budget hearing', deliberation: 'Deliberation' })[type]}</option>)}
          </select>
        </label>
        <label className="text-xs text-text-secondary">
          Scheduled for
          <WorkHoursDateTimeInput
            value={values.scheduledAt}
            onChange={(e) => set('scheduledAt', e.target.value)}
            className={`mt-1 ${inputClass}`}
          />
        </label>
        <label className="text-xs text-text-secondary">
          Actually held on (leave blank until completed)
          <OptionalWorkflowInput type="datetime-local" value={values.heldAt} max={localDateTime(new Date())} onChange={(e) => set('heldAt', e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="text-xs text-text-secondary">
          Venue
          <OptionalWorkflowInput value={values.venue} onChange={(e) => set('venue', e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="text-xs text-text-secondary">
          Agenda
          <OptionalWorkflowInput as="textarea" rows={2} value={values.agenda} onChange={(e) => set('agenda', e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        <label className="text-xs text-text-secondary">
          Minutes
          <OptionalWorkflowInput as="textarea" rows={4} value={values.minutes} onChange={(e) => set('minutes', e.target.value)} className={`mt-1 ${inputClass}`} />
        </label>
        {error && <p className="text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            CANCEL
          </Button>
          <button
            type="button"
            disabled={saving || !values.scheduledAt || (values.heldAt && new Date(values.heldAt) > new Date())}
            onClick={async () => {
              if (saving) return
              setSaving(true)
              setError('')
              try {
                const payload = {
                  ...values,
                  scheduledAt: new Date(values.scheduledAt).toISOString(),
                  heldAt: values.heldAt ? new Date(values.heldAt).toISOString() : null,
                }
                if (proceeding) await budgetApi.updateProceeding(proceeding.id, payload)
                else await budgetApi.recordProceeding(budget.id, payload)
                recovery.clearDraft()
                onSaved()
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not record it.')
              } finally { setSaving(false) }
            }}
            className="rounded-sm bg-accent px-4 py-2 text-[11px] font-medium tracking-[0.03em] text-accent-fg"
          >
            {saving ? 'SAVING…' : proceeding ? 'SAVE AMENDMENT' : 'RECORD'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

// ── The office-by-office proposal register ───────────────────────────────────
// Lifted out of the budget card so it can hold its own search, filters, sort
// and paging: hooks cannot be called inside the `budgets.map()` that renders one
// card per fiscal year, and each year's register needs controls of its own
// anyway — filtering one year's proposals must not touch another's.
//
// A municipality has one row here per office, so this list is as long as the
// LGU's organisational chart. It was previously unsorted, unfiltered and
// unpaged, which is workable at ten offices and not at forty.
function ProposalsTable({ budget, permissions, canPropose, departmentId, working, run, setEditingProposal, setAmountsFor, onTraceLine }) {
  const [expandedIds, setExpandedIds] = useState(() => new Set())
  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const table = useTableControls(budget.proposals, {
    searchKeys: ['departmentName', 'justification'],
    filters: [
      {
        key: 'status',
        label: 'All statuses',
        options: Object.entries(PROPOSAL_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'exceedsCeiling',
        label: 'Ceiling',
        options: [
          { value: 'true', label: 'Over ceiling only' },
          { value: 'false', label: 'Within ceiling' },
        ],
        accessor: (proposal) => String(Boolean(proposal.exceedsCeiling)),
      },
    ],
    accessors: {
      proposedTotal: (proposal) => Number(proposal.proposedTotal ?? 0),
      recommendedTotal: (proposal) => Number(proposal.recommendedTotal ?? 0),
      finalTotal: (proposal) => Number(proposal.finalTotal ?? 0),
      status: (proposal) => PROPOSAL_STATUS_LABELS[proposal.status] ?? proposal.status,
    },
    pageSize: 10,
  })

  return (
    <div>
      {budget.proposals.length > 0 && (
        <div className="mb-3">
          <TableToolbar {...table.toolbarProps} searchPlaceholder="Search office…" />
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-sidebar">
            <tr>
              <SortableTh {...table.sortProps('departmentName')}>Office</SortableTh>
              <SortableTh {...table.sortProps('proposedTotal')}>Proposed</SortableTh>
              <SortableTh {...table.sortProps('recommendedTotal')}>Recommended</SortableTh>
              <SortableTh {...table.sortProps('finalTotal')}>Final</SortableTh>
              <SortableTh {...table.sortProps('status')}>Status</SortableTh>
              <Th>Actions</Th>
            </tr>
          </thead>
          <tbody>
            {table.rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-[13px] text-text-faint">
                  {table.totalBeforeFilters === 0
                    ? 'No proposals submitted yet.'
                    : 'No proposals match your search or filters.'}
                </td>
              </tr>
            ) : (
              table.pageRows.map((proposal) => {
                const lines = proposal.lines ?? []
                const hasLines = lines.length > 0
                const isExpanded = expandedIds.has(proposal.id)
                return (
                <Fragment key={proposal.id}>
                <tr className="border-t border-border-muted">
                  <td className="px-3 py-2 text-[13px] text-navy">
                    <div className="flex items-center gap-2">
                      {hasLines && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(proposal.id)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Collapse lines for ${proposal.departmentName}` : `Expand lines for ${proposal.departmentName}`}
                          className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border-muted bg-surface text-navy hover:bg-sidebar"
                        >
                          {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                        </button>
                      )}
                      <span>
                        {proposal.departmentName}
                        {proposal.exceedsCeiling && (
                          <span className="ml-2">
                            <Badge tone="warning">OVER CEILING</Badge>
                          </span>
                        )}
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-[13px] whitespace-nowrap text-navy">
                    {peso(proposal.proposedTotal)}
                  </td>
                  <td className="px-3 py-2 text-[13px] whitespace-nowrap text-text-secondary">
                    {proposal.recommendedTotal ? peso(proposal.recommendedTotal) : '—'}
                  </td>
                  <td className="px-3 py-2 text-[13px] whitespace-nowrap text-text-secondary">
                    {proposal.finalTotal ? peso(proposal.finalTotal) : '—'}
                  </td>
                  <td className="px-3 py-2">
                    <Badge tone={PROPOSAL_STATUS_TONES[proposal.status]}>
                      {PROPOSAL_STATUS_LABELS[proposal.status]}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex w-max flex-wrap gap-2">
                      {proposal.status === 'draft' && budget.proposalsOpen && canPropose && (permissions.has('budget.prepareExecutive') || proposal.departmentId === departmentId) && (
                        <>
                          <Button
                            size="table"
                            variant="secondary"
                            onClick={() => setEditingProposal({ budget, proposal })}
                          >
                            Edit
                          </Button>
                          <Button
                            size="table"
                            disabled={working}
                            onClick={() => run(() => budgetApi.submitProposal(proposal.id)).catch(() => {})}
                          >
                            Submit proposal
                          </Button>
                        </>
                      )}
                      {budget.status === 'pendingMbcReview' &&
                        permissions.has('budget.reviewProposal') &&
                        proposal.status === 'submitted' && (
                          <Button
                            size="table"
                            onClick={() =>
                              setAmountsFor({
                                proposal,
                                field: 'recommendedAmount',
                                title: 'Budget Council recommendation',
                                submit: (payload) => budgetApi.reviewProposal(proposal.id, payload),
                              })
                            }
                          >
                            Recommend
                          </Button>
                        )}
                      {budget.status === 'pendingFinalisation' &&
                        permissions.has('budget.finaliseExecutive') &&
                        proposal.status === 'heard' && (
                          <Button
                            size="table"
                            variant="success"
                            onClick={() =>
                              setAmountsFor({
                                proposal,
                                field: 'finalAmount',
                                title: 'Final appropriation figures',
                                submit: (payload) => budgetApi.finaliseProposal(proposal.id, payload),
                              })
                            }
                          >
                            Strike final figures
                          </Button>
                        )}
                    </div>
                  </td>
                </tr>
                {hasLines && isExpanded && lines.map((line) => (
                  <tr key={`${proposal.id}-line-${line.id}`} className="border-t border-border-muted/60 bg-sidebar/35">
                    <td className="py-2 pl-10 pr-3 text-xs text-navy">
                      <span className="font-medium">{line.title}</span>
                      {line.divisionName && (
                        <span className="ml-2 text-[11px] text-text-faint">· {line.divisionName}</span>
                      )}
                      {line.papCode && (
                        <span className="ml-2 font-mono text-[10px] text-text-faint">{line.papCode}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap text-navy">{peso(line.proposedAmount)}</td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap text-text-secondary">
                      {line.recommendedAmount != null ? peso(line.recommendedAmount) : '—'}
                    </td>
                    <td className="px-3 py-2 text-xs whitespace-nowrap text-text-secondary">
                      {line.finalAmount != null ? peso(line.finalAmount) : '—'}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-text-faint">
                      {line.expenseClass} · {line.fund}
                    </td>
                    <td className="px-3 py-2">
                      <Button
                        size="table"
                        variant="ghost"
                        icon={GitCommitHorizontal}
                        onClick={() => onTraceLine(line)}
                      >
                        Trace Flow
                      </Button>
                    </td>
                  </tr>
                ))}
                </Fragment>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      {table.rows.length > 0 && <Pagination {...table.paginationProps} label="proposals" />}
    </div>
  )
}

export default function BudgetPreparation() {
  const permissions = usePermissions()
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const { user } = useAuth()
  const [working, setWorking] = useState(false)
  const running = useRef(false)
  const [budgets, setBudgets] = useState([])
  const [loadedYear, setLoadedYear] = useState(null)
  const [traceAnchor, setTraceAnchor] = useState(null)
  const [options, setOptions] = useState({})
  const [loading, setLoading] = useState(true)
  const [refreshToken, setRefreshToken] = useState(0)
  const [error, setError] = useState('')

  const [proposing, setProposing] = useState(null)
  const [editingProposal, setEditingProposal] = useState(null)
  const [amountsFor, setAmountsFor] = useState(null)
  const [stageFormFor, setStageFormFor] = useState(null)
  const [recordingProceeding, setRecordingProceeding] = useState(null)

  const refresh = useCallback(() => setRefreshToken((token) => token + 1), [])

  useEffect(() => {
    let cancelled = false
    Promise.all([budgetApi.fetchBudgets({ fiscalYear }), budgetApi.fetchBudgetOptions()])
      .then(([budgetRows, optionRows]) => {
        if (cancelled) return
        setBudgets(budgetRows)
        setLoadedYear(fiscalYear)
        setError('')
        setOptions(optionRows)
        setLoading(false)
      })
      .catch(() => {
        if (!cancelled) { setLoading(false); setBudgets([]); setLoadedYear(fiscalYear); setError('Could not load budgets for the selected fiscal year.') }
      })
    return () => {
      cancelled = true
    }
  }, [refreshToken, fiscalYear])

  const run = async (fn) => {
    if (running.current) return
    running.current = true
    setWorking(true)
    setError('')
    try {
      await fn()
      refresh()
    } catch (err) {
      setError(err.response?.data?.message ?? 'That action could not be completed.')
      throw err
    } finally {
      running.current = false
      setWorking(false)
    }
  }

  const canOpen = permissions.has('budget.prepareExecutive')
  const canPropose = permissions.has('budget.proposeBudget') || canOpen

  // Item 12: proposal and figure-review forms render as full pages, not as
  // modals over the budget. Short stage and proceeding forms stay modals.
  if (proposing) {
    return (
      <DashboardPage>
        <ProposalForm budget={proposing} onClose={() => setProposing(null)} onSaved={refresh} />
      </DashboardPage>
    )
  }

  if (editingProposal) {
    return (
      <DashboardPage>
        <ProposalForm
          budget={editingProposal.budget}
          existing={editingProposal.proposal}
          onClose={() => setEditingProposal(null)}
          onSaved={refresh}
        />
      </DashboardPage>
    )
  }

  if (amountsFor) {
    return (
      <DashboardPage>
        <AmountsForm
          proposal={amountsFor.proposal}
          field={amountsFor.field}
          title={amountsFor.title}
          onClose={() => setAmountsFor(null)}
          onConfirm={(payload) => run(() => amountsFor.submit(payload))}
        />
      </DashboardPage>
    )
  }

  return (
    <DashboardPage>
      <PageHeader
        title="Budget Preparation"
        subtitle="From an office's request to the Appropriation Ordinance. Each stage is a different body, and the budget only becomes spendable authority after the provincial review is recorded."
        actions={
          canOpen && (
            <Button
              icon={Plus}
              disabled={working || fiscalYear === 'all'}
              onClick={() =>
                run(() =>
                  budgetApi.createBudget({
                    fiscalYear: Number(fiscalYear),
                    ceilingGrowthPct: 5,
                  }).then(result => { setFiscalYear(result.fiscalYear ?? Number(fiscalYear)); return result })
                ).catch(() => {})
              }
            >
              {fiscalYear === 'all' ? 'SELECT A FISCAL YEAR' : `OPEN FY ${fiscalYear}`}
            </Button>
          )
        }
      />
      <FiscalYearFilter value={fiscalYear} onChange={setFiscalYear} />

      {error && (
        <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {error}
        </p>
      )}

      {loading || loadedYear !== fiscalYear ? (
        <Card bodyClassName="p-8">
          <p className="text-center text-[13px] text-text-faint">Loading budgets...</p>
        </Card>
      ) : budgets.length === 0 ? (
        <Card title="Budget preparation" icon={Landmark} bodyClassName="p-8">
          <p className="text-center text-[13px] text-text-faint">
            No budget opened yet. A budget can only be opened once an Annual Investment Program has been adopted for
            the year — the projects it appropriates for have to exist first.
          </p>
        </Card>
      ) : (
        budgets.map((budget) => {
          const stage = BUDGET_STAGES.find((s) => s.key === (budget.status === 'returned' ? 'draft' : budget.status))
          const canAct = stage?.action && permissions.has(stage.permission)
          const myProposal = budget.proposals.find(
            (p) => p.departmentId === user?.departmentId
          )

          return (
            <Card
              key={budget.id}
              title={budget.title}
              icon={Landmark}
              bodyClassName="p-4"
              action={
                <div className="flex flex-wrap items-center gap-3">
                  <Badge tone={BUDGET_STATUS_TONES[budget.status]}>{budget.statusLabel}</Badge>
                  {budget.proposalsOpen && canPropose && (canOpen || !myProposal) && (
                    <Button
                      size="sm"
                      onClick={() => setProposing(budget)}
                    >
                      New proposal
                    </Button>
                  )}
                  {proceedingsEditable(budget.status) && proceedingTypesFor(permissions).length > 0 && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setRecordingProceeding({ budget })}
                    >
                      Record proceeding
                    </Button>
                  )}
                  {canAct && !['draft', 'returned', 'enacted'].includes(budget.status) && (
                    <button type="button" className="text-[11px] font-medium text-danger hover:underline" onClick={() => setStageFormFor({ budget, stage: { action: 'return', actionLabel: 'RETURN FOR REVISION' } })}>
                      RETURN FOR REVISION
                    </button>
                  )}
                  {canAct && (
                    <Button
                      size="sm"
                      disabled={working}
                      onClick={() =>
                        stage.opensForm
                          ? setStageFormFor({ budget, stage })
                          : run(() => budgetApi.transitionBudget(budget.id, stage.action)).catch(() => {})
                      }
                    >
                      {stage.actionLabel}
                    </Button>
                  )}
                </div>
              }
            >
              <div className="mb-4">
                <Stepper budget={budget} />
              </div>

              {budget.returnRemarks && (
                <p className="mb-3 rounded border border-danger/20 bg-danger/10 px-3 py-2 text-xs text-danger">
                  Returned: {budget.returnRemarks}
                </p>
              )}

              <div className="mb-3">
                <NextStep next={budgetNext(budget)} tone={BUDGET_STATUS_TONES[budget.status]} />
              </div>

              <div className="mb-4 grid grid-cols-1 gap-3 text-xs min-[400px]:grid-cols-2 sm:grid-cols-4">
                <div>
                  <p className="text-text-faint">Estimated income</p>
                  <p className="break-all text-sm font-medium text-navy">
                    {budget.estimatedIncome === null ? '—' : peso(budget.estimatedIncome)}
                  </p>
                </div>
                <div>
                  <p className="text-text-faint">Expenditure ceiling</p>
                  <p className="break-all text-sm font-medium text-navy">
                    {budget.expenditureCeiling === null ? '—' : peso(budget.expenditureCeiling)}
                  </p>
                </div>
                <div>
                  <p className="text-text-faint">Proposed</p>
                  <p className="break-all text-sm font-medium text-navy">{peso(budget.totals.proposed)}</p>
                </div>
                <div>
                  <p className="text-text-faint">Final</p>
                  <p className="break-all text-sm font-medium text-navy">{peso(budget.totals.final)}</p>
                </div>
              </div>

              {budget.ordinanceNo && (
                <p className="mb-3 flex items-center gap-2 text-xs text-text-secondary">
                  <Gavel size={12} />
                  {budget.ordinanceNo}
                  {budget.ordinanceDate ? ` · ${budget.ordinanceDate}` : ''}
                  {budget.provincialReviewLabel ? ` · ${budget.provincialReviewLabel}` : ''}
                </p>
              )}

              {/* ── Proposals ── */}
              <ProposalsTable
                budget={budget}
                permissions={permissions}
                canPropose={canPropose}
                departmentId={user?.departmentId}
                working={working}
                run={run}
                setEditingProposal={setEditingProposal}
                setAmountsFor={setAmountsFor}
                onTraceLine={(line) => setTraceAnchor({ type: 'budgetProposalLine', id: line.id, label: line.title })}
              />

              {/* ── Proceedings ── */}
              {budget.proceedings.length > 0 && (
                <div className="mt-4 border-t border-border-muted pt-3">
                  <p className="mb-2 flex items-center gap-2 text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
                    <CalendarClock size={12} />
                    Proceedings
                  </p>
                  {budget.proceedings.map((proceeding) => (
                    <div key={proceeding.id} className="border-t border-border-muted py-2 text-xs first:border-t-0">
                      <p className="text-navy">
                        {proceeding.typeLabel}
                        {proceeding.departmentName ? ` — ${proceeding.departmentName}` : ''}
                      </p>
                      {proceedingsEditable(budget.status) && proceedingTypesFor(permissions).includes(proceeding.type) && (
                        <button type="button" className="mt-1 text-accent hover:underline" onClick={() => setRecordingProceeding({ budget, proceeding })}>Amend record</button>
                      )}
                      {proceeding.minutes && <p className="mt-0.5 text-text-secondary">{proceeding.minutes}</p>}
                      <p className="mt-0.5 text-text-faint">
                        <Users size={10} className="mr-1 inline" />
                        {proceeding.attendees.length} recorded · {proceeding.recordedByName ?? '—'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )
        })
      )}

      {stageFormFor && (
        <StageForm
          budget={stageFormFor.budget}
          stage={stageFormFor.stage}
          options={options}
          onClose={() => setStageFormFor(null)}
          onConfirm={(values) =>
            run(() =>
              budgetApi.transitionBudget(stageFormFor.budget.id, stageFormFor.stage.action, values)
            )
          }
        />
      )}
      {recordingProceeding && (
        <ProceedingForm
          budget={recordingProceeding.budget}
          proceeding={recordingProceeding.proceeding}
          permissions={permissions}
          onClose={() => setRecordingProceeding(null)}
          onSaved={refresh}
        />
      )}
      <TraceabilityDrawer anchor={traceAnchor} onClose={() => setTraceAnchor(null)} />
    </DashboardPage>
  )
}
