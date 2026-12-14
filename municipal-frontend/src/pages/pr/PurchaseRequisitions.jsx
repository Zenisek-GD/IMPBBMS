import { IntakePanel, PeriodSelect, BrandField } from './OfficeProcurement'
import OptionalWorkflowInput from '../../components/ui/OptionalWorkflowInput'
import { useActionQueue } from '../../context/useActionQueue'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import BacAttendance from '../bidding/BacAttendance'
import { useEffect, useState } from 'react'
import PrPrintPreview from './PrPrintPreview'
import { Printer, Plus, FileText, Trash2, AlertTriangle, Wallet, Gavel, Info, Eye, Check } from 'lucide-react'
import * as prApi from '../../api/purchaseRequisitions'
import {
  PR_STATUS_LABELS,
  PR_STATUS_TONES,
  PR_STAGE_SEQUENCE,
  PR_TRANSITION_FOR_STATUS,
  PR_RETURN_PERMISSION_FOR_STATUS,
  ASSET_CLASS_LABELS,
  ASSET_CLASS_TONES,
} from '../../api/purchaseRequisitions'
import { fetchAppEntries } from '../../api/appEntries'
import { fetchSettings } from '../../api/settings'
import { usePermissions } from '../../context/usePermissions'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import RecoveryProvenance from '../../components/ui/RecoveryProvenance'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import LargeFormPage from '../../components/ui/LargeFormPage'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import NextStep, { NextInline } from '../../components/ui/NextStep'
import { prNext } from '../../config/nextSteps'
import { useServerTable } from '../../components/ui/useServerTable'
import useDraftRecovery from '../../hooks/useDraftRecovery'
import YesNoSelect from '../../components/ui/YesNoSelect'
import InlineAiCopilot from '../../components/ai/InlineAiCopilot'

const peso = (value) =>
  `₱${Number(value || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

const emptyLine = () => ({
  description: '',
  technicalSpecifications: '',
  unit: '',
  quantity: '',
  unitCost: '',
  hasUsefulLifeOverOneYear: null,
})

// Mirrors classifyLineItem() on the server so the requester sees the
// consequence of ticking the box before saving. The server's answer is the one
// that is stored — this is a preview, not a second source of truth.
const previewAssetClass = (line, threshold) => {
  if (line.hasUsefulLifeOverOneYear == null || !line.unitCost) return null
  if (!line.hasUsefulLifeOverOneYear) return 'expense'
  return Number(line.unitCost || 0) >= threshold ? 'capitalOutlay' : 'semiExpendable'
}

function PrFormModal({ existing, onClose, onSaved }) {
  const { fiscalYear } = useActionQueue()
  const [formYear, setFormYear] = useState(String(existing?.fiscalYear ?? fiscalYear))
  const [appEntries, setAppEntries] = useState([])
  const [appEntryId, setAppEntryId] = useState(existing?.appEntryId ?? '')
  const [plannedDate,setPlannedDate]=useState(existing?.plannedDate ?? '')
  const calendar=appEntries.find(a=>String(a.id)===String(appEntryId))?.procurementSchedule ?? existing?.procurementSchedule
  const [purpose, setPurpose] = useState(existing?.purpose ?? '')
  const [dateRequired, setDateRequired] = useState(existing?.dateRequired ?? '')
  const [isEmergency, setIsEmergency] = useState(existing?.isEmergency ?? null)
  const [justification, setJustification] = useState(existing?.justification ?? '')
  const [justificationStatus, setJustificationStatus] = useState(existing?.justificationStatus ?? (existing?.justification ? 'provided' : ''))
  const [lines, setLines] = useState(
    existing?.lineItems?.length ? existing.lineItems.map((l) => ({ ...l })) : [emptyLine()]
  )
  const [balance, setBalance] = useState(null)
  const [threshold, setThreshold] = useState(50000)
  const [serverError, setServerError] = useState('')
  const [saving, setSaving] = useState(false)
  const draft = useDraftRecovery({
    key: existing ? `purchase-requisition-${existing.id}` : 'purchase-requisition-new',
    value: { appEntryId, plannedDate, purpose, dateRequired, isEmergency, justification, justificationStatus, lines, formYear },
    onRestore: (saved) => {
      setFormYear(String(existing?.fiscalYear ?? saved.formYear ?? appEntries.find((entry) => String(entry.id) === String(saved.appEntryId))?.fiscalYear ?? fiscalYear))
      setAppEntryId(saved.appEntryId ?? '')
      setPlannedDate(saved.plannedDate ?? '')
      setPurpose(saved.purpose ?? '')
      setDateRequired(saved.dateRequired ?? '')
      setIsEmergency(saved.isEmergency ?? null)
      setJustification(saved.justification ?? '')
      setJustificationStatus(saved.justificationStatus ?? '')
      setLines(Array.isArray(saved.lines) && saved.lines.length ? saved.lines : [emptyLine()])
    },
  })

  // The capitalisation threshold is configuration, not a constant — read it
  // rather than hardcoding ₱50,000 here, or the preview would go stale the day
  // COA moves it and the admin updates the setting.
  useEffect(() => {
    let cancelled = false
    fetchSettings()
      .then((data) => {
        if (!cancelled && data?.lgu?.capitalizationThreshold) {
          setThreshold(Number(data.lgu.capitalizationThreshold))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // A requisition draws only against an approved final APP and its ordinance
  // line. An approved indicative APP remains a planning document.
  useEffect(() => {
    let cancelled = false
    fetchAppEntries({ fiscalYear: 'all' })
      .then((entries) => {
        if (!cancelled) {
          setAppEntries(entries.filter((e) =>
            ['approved', 'locked'].includes(e.status) && e.planCycle === 'final' && e.appropriationId
          ))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  // Section 5.3: remaining APP balance is shown in real time as PRs are drafted.
  useEffect(() => {
    if (!appEntryId) return
    let cancelled = false
    prApi
      .fetchAppBalance(appEntryId, existing?.id)
      .then((result) => {
        if (!cancelled) setBalance(result)
      })
      .catch(() => {
        if (!cancelled) setBalance(null)
      })
    return () => {
      cancelled = true
    }
  }, [appEntryId, existing?.id])

  const total = lines.reduce(
    (sum, line) => sum + (Number(line.quantity) || 0) * (Number(line.unitCost) || 0),
    0
  )
  const totalPending = !lines.length || lines.some((line) => !line.quantity || !line.unitCost)
  const overBudget = balance !== null && total > balance.remaining

  const updateLine = (index, field, value) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, [field]: value } : line)))

  const save = async () => {
    setServerError('')
    setSaving(true)
    try {
      const payload = {
        appEntryId: Number(appEntryId),plannedDate:calendar?.supplyType?plannedDate:null,
        purpose,
        dateRequired,
        isEmergency,
        justification,
        justificationStatus: justificationStatus || null,
        lineItems: lines.filter((line) => line.description.trim() || line.technicalSpecifications?.trim() || line.unit || line.quantity || line.unitCost || line.hasUsefulLifeOverOneYear != null).map((line) => ({
          brandException:line.brandException ?? null,
          description: line.description,
          technicalSpecifications: line.technicalSpecifications ?? '',
          unit: line.unit,
          quantity: line.quantity === '' || line.quantity == null ? null : Number(line.quantity),
          unitCost: line.unitCost === '' || line.unitCost == null ? null : Number(line.unitCost),
          // The classification itself is derived server-side; what the form
          // sends is the only part it can know — whether the item lasts.
          hasUsefulLifeOverOneYear: line.hasUsefulLifeOverOneYear,
        })),
      }
      if (existing) await prApi.updatePr(existing.id, payload)
      else await prApi.createPr(payload)
      draft.clearDraft()
      onSaved()
      onClose()
    } catch (err) {
      setServerError(err.response?.data?.message ?? 'Something went wrong.')
    } finally {
      setSaving(false)
    }
  }

  return (
    // Item 12: a requisition with dynamic line items is a long workflow form —
    // a full page with logical sections, not a scroll-heavy modal.
    <LargeFormPage
      title={existing ? `Edit ${existing.prNumber}` : 'New purchase requisition'}
      purpose="Each requisition draws against an approved Annual Procurement Plan (APP) entry's remaining balance."
      onBack={onClose}
      backLabel="Back to requisitions"
      error={serverError}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving || !appEntryId}>
            {saving ? 'Saving…' : 'Save draft'}
          </Button>
        </>
      }
    >
      {draft.pendingDraft && (
        <div role="status" className="mb-4 rounded-lg border border-info/30 bg-info-soft p-3 text-sm text-text-secondary">
          <p>A locally saved requisition draft from {new Date(draft.pendingDraft.savedAt).toLocaleString('en-PH')} is available on this browser.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={draft.restoreDraft}>Restore draft</Button>
            <Button size="sm" variant="secondary" onClick={draft.discardDraft}>Discard it</Button>
          </div>
        </div>
      )}
      {!draft.pendingDraft && draft.lastSavedAt && (
        <p className="mb-3 text-xs text-text-faint">Draft recovery saved locally. Save the form to create or update the official requisition.</p>
      )}
      <LargeFormPage.Section
        title="Linked procurement plan"
        description="Which approved Annual Procurement Plan (APP) entry this requisition draws against."
      >
        <div>
          <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary" title="Annual Procurement Plan (APP): the year's list of what the municipality will procure">
            Linked final Annual Procurement Plan (APP) entry (approved only)
          </label>
          {!existing && <div className="mb-3"><FiscalYearFilter value={formYear} onChange={(year) => { setFormYear(year); setAppEntryId(''); setBalance(null) }} /></div>}
          <select
            value={appEntryId}
            onChange={(event) => { setAppEntryId(event.target.value); setPlannedDate('') }}
            disabled={Boolean(existing)}
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy disabled:bg-sidebar focus:border-navy focus:outline-none"
          >
            <option value="">Select an approved final Annual Procurement Plan (APP) entry...</option>
            {appEntries.filter((entry) => formYear === 'all' || String(entry.fiscalYear) === formYear).map((entry) => (
              <option key={entry.id} value={entry.id}>
                FY {entry.fiscalYear} · {entry.projectTitle} — Approved Budget for the Contract (ABC) {peso(entry.abc)}
              </option>
            ))}
          </select>
        </div>

        {calendar?.supplyType && <PeriodSelect {...{calendar,plannedDate,setPlannedDate}} />}
        {balance && (
          <div
            className={`mt-3 flex items-start gap-2 rounded border p-3 ${
              overBudget ? 'border-danger/30 bg-danger/10' : 'border-navy/10 bg-chip/40'
            }`}
          >
            <Wallet size={14} className={`mt-0.5 shrink-0 ${overBudget ? 'text-danger' : 'text-navy'}`} />
            <div className="text-xs">
              <p className="text-text-secondary" title="Annual Procurement Plan (APP) balance">
                APP balance: <strong className="text-navy">{peso(balance.remaining)}</strong> remaining of{' '}
                {peso(balance.abc)} ? Reserved {peso(balance.committed)} ({peso(balance.pending)} pending, {peso(balance.approved)} approved)
                {balance.financial && <span className="block">
                  Awards {peso(balance.financial.awarded)} ? Obligations {peso(balance.financial.obligated)} ? Gross paid {peso(balance.financial.grossPayments)}
                  <br/>Bidding difference {peso(balance.financial.biddingDifference)} ? Savings under review {peso(balance.financial.underReview)} ? Validated and unused {peso(balance.financial.validated)}
                  <br/>These figures overlap. A bidding difference does not restore APP capacity.
                </span>}
                {balance.reservations?.map(r => <span key={r.id} className="block">{r.prNumber} ? {r.status} ? {peso(r.totalAmount)}</span>)}
              </p>
              <p className={`mt-0.5 font-medium ${overBudget ? 'text-danger' : 'text-success'}`}>
                This requisition: {totalPending ? 'Pending' : peso(total)}
                {overBudget ? ' — exceeds the remaining balance' : ' — within balance'}
              </p>
            </div>
          </div>
        )}
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Request details"
        description="Why this is needed and when it is required."
      >
        <div className="flex flex-col gap-4">
          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">Purpose</label>
            <OptionalWorkflowInput as="textarea"
              rows={2}
              value={purpose}
              onChange={(event) => setPurpose(event.target.value)}
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end">
            <div>
              <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                Date required
              </label>
              <OptionalWorkflowInput
                type="date"
                value={dateRequired}
                onChange={(event) => setDateRequired(event.target.value)}
                className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
              />
            </div>
            <YesNoSelect allowUnavailable label="Emergency purchase" value={isEmergency} onChange={(value) => { setIsEmergency(value); setJustificationStatus(value === true ? 'provided' : ''); setJustification('') }} />
          </div>

          {isEmergency === false && (
            <p className="flex items-start gap-2 text-xs text-text-faint">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              Non-emergency requisitions must be dated at least 15 days out. Checked at submission, not while drafting.
            </p>
          )}
          {isEmergency === false && <label className="block text-xs font-medium text-text-secondary">Emergency justification response<select aria-label="Emergency justification response" value={justificationStatus} onChange={(event) => { setJustificationStatus(event.target.value); if (event.target.value === 'notApplicable') setJustification('') }} className="mt-1 min-h-11 w-full rounded border border-border-muted bg-surface px-3 py-2 text-sm text-navy"><option value="">Select a response (optional)</option><option value="notApplicable">Not Applicable</option><option value="provided">Provide optional notes</option></select></label>}

          {(isEmergency === true || justificationStatus === 'provided') && (
            <div>
              <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                {isEmergency === true ? 'Emergency justification (minimum 30 characters)' : 'Optional emergency notes'}
              </label>
              <textarea
                rows={2}
                value={justification}
                onChange={(event) => setJustification(event.target.value)}
                className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
              />
              {isEmergency === true && <p className="mt-1 text-xs text-text-faint">{justification.trim().length} / 30 characters</p>}
            </div>
          )}
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Line items"
        description="What is being bought. Answer Yes or No for each item's useful life before submitting the requisition."
      >
        <div>
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium tracking-[0.02em] text-text-secondary">Items</span>
            <Button
              size="sm"
              onClick={() => setLines((current) => [...current, emptyLine()])}
            >
              Add line
            </Button>
          </div>

          <div className="flex flex-col gap-3">
            {lines.map((line, index) => {
              const assetClass = previewAssetClass(line, threshold)
              return (
                <div key={index} className="rounded border border-border-muted/70 p-2">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12 sm:items-center">
                    <input
                      placeholder="Description"
                      value={line.description}
                      onChange={(event) => updateLine(index, 'description', event.target.value)}
                      className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-5"
                    />
                    <OptionalWorkflowInput
                      placeholder="Unit"
                      value={line.unit ?? ''}
                      onChange={(event) => updateLine(index, 'unit', event.target.value)}
                      className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-2"
                    />
                    <OptionalWorkflowInput
                      type="number"
                      placeholder="Qty"
                      value={line.quantity}
                      onChange={(event) => updateLine(index, 'quantity', event.target.value)}
                      className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-2"
                    />
                    <OptionalWorkflowInput
                      type="number"
                      placeholder="Unit cost"
                      value={line.unitCost}
                      onChange={(event) => updateLine(index, 'unitCost', event.target.value)}
                      className="min-h-11 rounded border border-border-muted px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none sm:col-span-2"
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

                  {/* Useful life is the question only the requester can answer,
                      and it is what decides whether the item is capitalised.
                      The badge shows the consequence as soon as the box is
                      ticked, so nobody discovers the classification at
                      certification. */}
                  <div className="mt-2 flex flex-wrap items-center gap-3 pl-1">
                    <YesNoSelect allowUnavailable label="Useful life exceeds one year" value={line.hasUsefulLifeOverOneYear} onChange={(value) => updateLine(index, 'hasUsefulLifeOverOneYear', value)} />
                    {assetClass == null ? <span className="text-xs text-text-faint">{line.hasUsefulLifeOverOneYear == null ? 'Useful life not answered' : 'Unit cost pending'}</span> : <Badge tone={ASSET_CLASS_TONES[assetClass]}>{ASSET_CLASS_LABELS[assetClass]}</Badge>}
                    {assetClass === 'capitalOutlay' && (
                      <span className="text-[11px] text-text-faint">
                        At or above {peso(threshold)} per item — must be charged to a Capital Outlay
                        appropriation.
                      </span>
                    )}
                  </div>
                  <BrandField value={line.brandException} set={v=>updateLine(index,'brandException',v)} />
                  <label className="mt-3 block text-xs font-medium text-text-secondary">Technical specifications (optional)<OptionalWorkflowInput as="textarea" rows={3} maxLength={8000} value={line.technicalSpecifications ?? ''} onChange={(event) => updateLine(index, 'technicalSpecifications', event.target.value)} className="mt-1 w-full rounded border border-border-muted bg-surface px-3 py-2 text-sm text-navy" /></label>
                </div>
              )
            })}
          </div>

          <p className="mt-3 text-right text-sm font-bold text-navy">Total: {totalPending ? 'Pending' : peso(total)}</p>
        </div>
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

// ── Step 19: the BAC determines the mode of procurement ──────────────────────
// The committee sees what the IRR ceilings indicate for this ABC *before* it
// chooses, with the citation behind the figure. Departing from the indicated
// mode is allowed — the committee may always fall back to competitive bidding,
// and an alternative mode may rest on grounds the amount alone cannot express —
// but the form makes the departure explicit and demands the reason, which is
// the same rule the server enforces.
function ModeDeterminationModal({ pr, onClose, onConfirm }) {
  const [attendance, setAttendance] = useState({ attendingMemberIds: [], presidingMemberId: '' })
  const [suggestion, setSuggestion] = useState(null)
  const [modeKey, setModeKey] = useState('')
  const [justification, setJustification] = useState('')
  const [justificationStatus, setJustificationStatus] = useState('')
  const [hopeApprovalReference, setHopeApprovalReference] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    let cancelled = false
    prApi
      .fetchModeSuggestion(pr.id)
      .then((data) => {
        if (cancelled) return
        setSuggestion(data)
        setModeKey(data.plannedMode ?? data.suggested)
        setJustification(data.plannedJustification ?? '')
      })
      .catch((err) => {
        if (!cancelled) setError(err.response?.data?.message ?? 'Could not load the thresholds.')
      })
    return () => {
      cancelled = true
    }
  }, [pr.id])

  const chosen = suggestion?.modes?.find((mode) => mode.key === modeKey)
  const departing = Boolean(chosen?.requiresJustification || (suggestion && modeKey && ((modeKey !== 'competitiveBidding' && modeKey !== suggestion.suggested) || (suggestion.plannedMode && modeKey !== suggestion.plannedMode))))

  // Item 12: mode determination is a complex approval screen (threshold
  // guidance + committee decision + attendance) — a full page, not a modal.
  return (
    <LargeFormPage
      title={`Determine the mode — ${pr.prNumber}`}
      purpose="The committee sees what the thresholds indicate for this amount before it chooses, and records its determination with attendance."
      onBack={onClose}
      backLabel="Back to requisitions"
      error={error}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={submitting || !modeKey}
            onClick={async () => {
              setError('')
              setSubmitting(true)
              try {
                await onConfirm({
                  ...attendance,
                  procurementModeKey: modeKey,
                  justification: justification.trim() || undefined,
                  justificationStatus: departing ? 'provided' : justificationStatus || undefined,
                  hopeApprovalReference: hopeApprovalReference.trim() || undefined,
                })
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not record the determination.')
              } finally {
                setSubmitting(false)
              }
            }}
          >
            {submitting ? 'Recording…' : 'Record determination'}
          </Button>
        </>
      }
    >
      <LargeFormPage.Section
        title="Threshold guidance"
        description="What the amount indicates before the committee chooses."
      >
        {!suggestion ? (
          <p className="text-[13px] text-text-faint">Loading the applicable thresholds...</p>
        ) : (
          <div className="flex items-start gap-2 rounded border border-navy/10 bg-chip/40 p-3">
            <Info size={14} className="mt-0.5 shrink-0 text-navy" />
            <div className="text-xs text-text-secondary">
              <p>
                ABC <strong className="text-navy">{peso(suggestion.abc)}</strong> — for a{' '}
                {suggestion.lgu.incomeClass} class {suggestion.lgu.type}, the thresholds indicate{' '}
                <strong className="text-navy">
                  {suggestion.modes.find((m) => m.key === suggestion.suggested)?.name ?? suggestion.suggested}
                </strong>
                .
              </p>
              <p className="mt-1">{suggestion.rationale}</p>
              <p className="mt-1 text-text-faint">{suggestion.citation}</p>
            </div>
          </div>
        )}
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Committee decision"
        description="The mode the committee resolves to adopt, with reasons where required."
      >
        <div className="flex flex-col gap-4">
          {suggestion && (
            <>
              <div>
                <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                  Mode of procurement resolved by the committee
                </label>
                <select
                  value={modeKey}
                  onChange={(event) => { setModeKey(event.target.value); setJustificationStatus(''); setJustification('') }}
                  className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
                >
                  {suggestion.modes.map((mode) => (
                    <option key={mode.key} value={mode.key} disabled={Boolean(mode.unavailableReason)} title={mode.unavailableReason ?? undefined}>
                      {mode.name} — {mode.citation}
                      {mode.isSuggested ? ' (indicated)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {departing && (
                <div>
                  <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                    Why the committee departed from the indicated mode (required)
                  </label>
                  <textarea
                    rows={3}
                    value={justification}
                    onChange={(event) => setJustification(event.target.value)}
                    className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
                  />
                </div>
              )}
              {!departing && <label className="block text-xs font-medium text-text-secondary">Alternative mode justification response<select value={justificationStatus} onChange={(event) => { setJustificationStatus(event.target.value); if (event.target.value === 'notApplicable') setJustification('') }} className="mt-1 min-h-11 w-full rounded border border-border-muted bg-surface px-3 py-2 text-sm text-navy"><option value="">No additional explanation</option><option value="notApplicable">Not Applicable — no alternative-mode justification needed</option></select></label>}

              {chosen?.requiresHopeApproval && (
                <div>
                  <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                    Prior approval of the Head of the Procuring Entity — reference (required)
                  </label>
                  <input
                    value={hopeApprovalReference}
                    onChange={(event) => setHopeApprovalReference(event.target.value)}
                    placeholder="e.g. Office Order No. 2027-114"
                    className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
                  />
                  <p className="mt-1 text-xs text-text-faint">
                    {chosen.name} cannot be adopted on the committee&apos;s own authority ({chosen.citation}).
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Attendance"
        description="Which members were present for this determination."
      >
        <BacAttendance value={attendance} onChange={setAttendance} />
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

function ReturnModal({ pr, onClose, onConfirm }) {
  const [remarks, setRemarks] = useState('')
  const [error, setError] = useState('')

  return (
    <Modal title={`Return ${pr.prNumber}`} onClose={onClose}>
      <p className="mb-3 text-sm text-text-secondary">Remarks are required and go back to the requester.</p>
      <textarea
        rows={3}
        value={remarks}
        onChange={(event) => setRemarks(event.target.value)}
        className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button className="w-full sm:w-auto" variant="secondary" onClick={onClose}>
          CANCEL
        </Button>
        <button
          type="button"
          onClick={async () => {
            try {
              await onConfirm(remarks)
              onClose()
            } catch (err) {
              setError(err.response?.data?.message ?? 'Could not return it.')
            }
          }}
          className="min-h-11 w-full rounded-sm bg-danger px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-white sm:w-auto"
        >
          RETURN
        </button>
      </div>
    </Modal>
  )
}

// ── THE REQUISITION, IN FULL ─────────────────────────────────────────────────
// There was no way to open a requisition. The table showed a reference, a total
// and a stage, and every other fact the form carries — what is actually being
// bought, who has signed, which fund it draws on, why the committee chose the
// mode it did — was in the API response and rendered nowhere.
//
// Read-only on purpose. Acting on a requisition happens from the row, where the
// controller has already decided which single transition this officer may make;
// duplicating those buttons here would mean maintaining that decision twice.

// Module scope, not inside the dialog: a component declared during render is a
// new type on every pass, so React unmounts and remounts the whole subtree
// instead of updating it.
const Fact = ({ label, value, mono }) => (
  <div>
    <p className="text-[11.5px] tracking-[0.04em] text-text-faint uppercase">{label}</p>
    <p className={`mt-0.5 text-[13.5px] text-navy ${mono ? 'font-mono text-[12.5px]' : ''}`}>
      {value ?? '—'}
    </p>
  </div>
)

function RequisitionDetail({ pr, onClose,refresh }) {
  const permissions = usePermissions()
  const [printing, setPrinting] = useState(false)
  if (printing) return <PrPrintPreview pr={pr} onClose={() => setPrinting(false)} />
  const stageIndex = PR_STAGE_SEQUENCE.indexOf(pr.status)
  const historical = pr.fiscalYear === 2025 && Boolean(pr.recoveryImport?.historicalAward)

  // The four stamps LGC Sec. 344 and the municipal process collect, in the order
  // they are collected. An empty one is as informative as a filled one — it is
  // how a reader sees where the requisition actually is.
  const signatures = [
    ['Treasurer — funds available', pr.cashCertifiedByName, pr.cashCertifiedAt],
    ["Mayor's approval", pr.mayorApprovedByName, pr.mayorApprovedAt],
    ['Budget Office — appropriation', pr.appropriationCertifiedByName, pr.appropriationCertifiedAt],
    ['Accountant — obligation (ORS)', pr.obligatedByName, pr.fundsReservedAt],
  ]

  return (
    <Modal
      title={pr.prNumber}
      subtitle={pr.appEntryTitle ?? 'Purchase requisition'}
      size="xl"
      onClose={onClose}
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={PR_STATUS_TONES[pr.status]} dot>
              {historical ? 'Historical requisition' : pr.reviewPacket && !pr.reviewPacket.checked?'Awaiting BAC check':PR_STATUS_LABELS[pr.status] ?? pr.status}
            </Badge>
            {pr.isEmergency && <Badge tone="danger">Emergency</Badge>}
            {pr.modeDepartedFromSuggestion && <Badge tone="warning">Departs from threshold</Badge>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" icon={Printer} onClick={() => setPrinting(true)}>Print PR</Button>
            {!historical && (
              <InlineAiCopilot
                scopeContext="pr"
                entityId={pr.id}
                entityLabel={pr.prNumber}
                fiscalYear={pr.fiscalYear ?? 'all'}
                buttonLabel="AI Splitting & Route Check"
              />
            )}
          </div>
        </div>
        <IntakePanel pr={pr} permissions={permissions} done={()=>{refresh();onClose()}} />

        {pr.returnRemarks && (
          <p className="rounded-md border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-[13px] leading-relaxed text-danger">
            <strong>Returned:</strong> {pr.returnRemarks}
          </p>
        )}

        {historical ? <p className="text-sm text-text-secondary">The client form identifies this requisition. Original endorsement, approval and funding signatures are unavailable.</p> : <NextStep next={prNext(pr)} tone={PR_STATUS_TONES[pr.status]} />}
        {pr.recoveryImport && <RecoveryProvenance recovery={pr.recoveryImport} showFields={false} />}

        {/* ── Where it is in the chain ──────────────────────────────────── */}
        {!historical && <section>
          <p className="mb-3 text-[11.5px] tracking-[0.04em] text-text-faint uppercase">Progress</p>
          <ol className="flex flex-col gap-0">
            {PR_STAGE_SEQUENCE.map((stage, index) => {
              const done = stageIndex > index || pr.status === 'approved'
              const current = stage === pr.status
              return (
                <li key={stage} className="flex gap-3">
                  <div className="flex flex-col items-center">
                    <span
                      className={`flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                        done
                          ? 'bg-success text-white'
                          : current
                            ? 'bg-warning/15 text-warning ring-2 ring-warning/40'
                            : 'bg-track text-text-faint'
                      }`}
                    >
                      {done ? <Check size={11} /> : index + 1}
                    </span>
                    {index < PR_STAGE_SEQUENCE.length - 1 && (
                      <span
                        className={`w-px flex-1 ${done ? 'bg-success/40' : 'bg-border-muted'}`}
                        style={{ minHeight: 18 }}
                      />
                    )}
                  </div>
                  <p
                    className={`pb-3 text-[13px] ${
                      current ? 'font-medium text-navy' : done ? 'text-text-secondary' : 'text-text-faint'
                    }`}
                  >
                    {PR_STATUS_LABELS[stage] ?? stage}
                  </p>
                </li>
              )
            })}
          </ol>
        </section>}

        <section className="grid gap-5 border-t border-border-muted pt-5 sm:grid-cols-3">
          <Fact label="Requested by" value={pr.requesterName} />
          <Fact label="Office" value={pr.departmentName ?? pr.departmentCode} />
          <Fact label="Emergency purchase" value={pr.isEmergency == null ? 'Not answered' : pr.isEmergency ? 'Yes' : 'No'} />
          <Fact label="Emergency justification" value={pr.justificationStatus === 'notApplicable' ? 'Not Applicable' : pr.justification || 'Not answered'} />
          <Fact label="Date required" value={pr.dateRequired} />
          <Fact label="Total" value={pr.totalAmount == null ? 'Pending item costing' : peso(pr.totalAmount)} />
          <Fact label="Fund source" value={pr.fundSourceLabel} />
          <Fact label="Planned fund source" value={pr.plannedFundSource} />
          <Fact label="Annual Procurement Plan (APP) entry budget (ABC)" value={pr.appEntryAbc == null ? null : peso(pr.appEntryAbc)} />
        </section>

        {/* ── The committee's determination ─────────────────────────────── */}
        {pr.procurementModeName && (
          <section className="rounded-md border border-border-muted bg-sidebar p-4">
            <p className="mb-2 text-[11.5px] tracking-[0.04em] text-text-faint uppercase">
              Mode of procurement
            </p>
            <p className="text-[13.5px] font-medium text-navy">{pr.procurementModeName}</p>
            {pr.procurementModeCitation && (
              <p className="mt-0.5 font-mono text-[11.5px] text-text-faint">
                {pr.procurementModeCitation}
              </p>
            )}
            {pr.modeJustification && (
              <p className="mt-2 text-[12.5px] leading-relaxed text-text-secondary">
                {pr.modeJustification}
              </p>
            )}
            {pr.modeJustificationStatus === 'notApplicable' && <p className="mt-2 text-xs text-text-secondary">Alternative mode justification: Not Applicable</p>}
            {pr.modeDeterminedByName && (
              <p className="mt-2 text-[11.5px] text-text-faint">
                Determined by {pr.modeDeterminedByName}
                {pr.modeDeterminedAt && ` · ${new Date(pr.modeDeterminedAt).toLocaleDateString()}`}
              </p>
            )}
          </section>
        )}

        {/* ── What is being bought ──────────────────────────────────────── */}
        <section>
          <p className="mb-3 text-[11.5px] tracking-[0.04em] text-text-faint uppercase">
            Items ({pr.lineItems?.length ?? 0})
          </p>
          {!pr.lineItems?.length ? (
            <p className="text-[13px] text-text-faint">No line items recorded.</p>
          ) : (
            <div className="overflow-x-auto rounded-md border border-border-muted">
              <table className="w-full text-left">
                <thead className="bg-sidebar">
                  <tr>
                    {['Description', 'Qty', 'Unit cost', 'Total', 'Class'].map((head) => (
                      <th
                        key={head}
                        className="px-4 py-2.5 text-[11px] font-medium tracking-[0.04em] whitespace-nowrap text-text-faint uppercase"
                      >
                        {head}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pr.lineItems.map((item) => (
                    <tr key={item.id} className="border-t border-border-muted">
                      <td className="px-4 py-2.5 text-[13px] text-navy">
                        {item.description}
                        {item.brandException && <p>Technical basis: {item.brandException.basis} / {item.brandException.unit} / {item.brandException.reason}</p>}
                        {item.technicalSpecifications && <p className="mt-1 whitespace-pre-wrap text-xs text-text-secondary">{item.technicalSpecifications}</p>}
                        <p className="mt-1 text-xs text-text-faint">Useful life over one year: {item.hasUsefulLifeOverOneYear == null ? 'Not answered' : item.hasUsefulLifeOverOneYear ? 'Yes' : 'No'}</p>
                        {item.unit && (
                          <span className="ml-1.5 text-[11.5px] text-text-faint">({item.unit})</span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-[13px] text-text-secondary tabular-nums">
                        {item.quantity ?? '—'}
                      </td>
                      <td className="px-4 py-2.5 text-[13px] whitespace-nowrap text-text-secondary tabular-nums">
                        {item.unitCost == null ? '—' : peso(item.unitCost)}
                      </td>
                      <td className="px-4 py-2.5 text-[13px] whitespace-nowrap text-navy tabular-nums">
                        {item.lineTotal == null ? '—' : peso(item.lineTotal)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={ASSET_CLASS_TONES[item.assetClass]}>
                          {item.assetClass == null ? 'Unanswered' : ASSET_CLASS_LABELS[item.assetClass]}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Which pot the money must come from. An officer certifying an
              appropriation needs this before anything else on the form. */}
          {pr.assetSummary && (
            <div className="mt-3 flex flex-wrap gap-2">
              {Object.entries(pr.assetSummary)
                .filter(([, amount]) => amount > 0)
                .map(([assetClass, amount]) => (
                  <span
                    key={assetClass}
                    className="rounded-md border border-border-muted bg-surface px-3 py-1.5 text-[12px] text-text-secondary"
                  >
                    {ASSET_CLASS_LABELS[assetClass]}{' '}
                    <strong className="text-navy tabular-nums">{peso(amount)}</strong>
                  </span>
                ))}
            </div>
          )}
        </section>

        {/* ── Who has signed ────────────────────────────────────────────── */}
        <section className="border-t border-border-muted pt-5">
          <p className="mb-3 text-[11.5px] tracking-[0.04em] text-text-faint uppercase">Signatures</p>
          <div className="grid gap-px overflow-hidden rounded-md border border-border-muted bg-border-muted sm:grid-cols-2">
            {signatures.map(([label, name, at]) => (
              <div key={label} className="bg-surface px-4 py-3">
                <p className="text-[12px] text-text-secondary">{label}</p>
                {name ? (
                  <>
                    <p className="mt-0.5 text-[13px] font-medium text-navy">{name}</p>
                    <p className="text-[11.5px] text-text-faint">
                      {at ? new Date(at).toLocaleString() : ''}
                    </p>
                  </>
                ) : (
                  <p className="mt-0.5 text-[13px] text-text-faint">Not yet signed</p>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-6 flex justify-end">
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
    </Modal>
  )
}

export default function PurchaseRequisitions() {
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const permissions = usePermissions()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const [returning, setReturning] = useState(null)
  const [determiningMode, setDeterminingMode] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [actionError, setActionError] = useState('')

  const runTransition = async (pr, action, payload) => {
    setActionError('')
    try {
      await prApi.transitionPr(pr.id, action, payload)
      refresh()
    } catch (err) {
      setActionError(err.response?.data?.message ?? 'Could not update that requisition.')
      throw err
    }
  }

  const canCreate = permissions.has('pr.create')

  // Total sorts on the raw number, not the formatted peso string — "₱90,000"
  // and "₱900" compare the wrong way round as text. Emergency is a filter of
  // its own because "show me only the emergencies" is the question this queue
  // gets asked when something is on fire.
  const table = useServerTable(prApi.fetchPrs, {
    urlKey: 'purchaseRequisitions',
    baseParams: { fiscalYear },
    filters: [
      {
        key: 'status',
        label: 'All statuses',
        options: Object.entries(PR_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'isEmergency',
        label: 'Emergency & routine',
        options: [
          { value: 'true', label: 'Emergency only' },
          { value: 'false', label: 'Routine only' },
        ],
      },
    ],
    accessors: {
      totalAmount: (pr) => Number(pr.totalAmount ?? 0),
      status: (pr) => PR_STATUS_LABELS[pr.status] ?? pr.status,
    },
  })
  const { pageRows, paginationProps, refresh, loading } = table

  // Item 12: long workflow forms render as full pages, not as modals over the
  // list. The short reason modal (return) and the read-only detail stay as
  // modals — the detail's story-view rework belongs to Item 22.
  if (creating) {
    return (
      <DashboardPage>
        <PrFormModal onClose={() => setCreating(false)} onSaved={refresh} />
      </DashboardPage>
    )
  }

  if (editing) {
    return (
      <DashboardPage>
        <PrFormModal existing={editing} onClose={() => setEditing(null)} onSaved={refresh} />
      </DashboardPage>
    )
  }

  if (determiningMode) {
    return (
      <DashboardPage>
        <ModeDeterminationModal
          pr={determiningMode}
          onClose={() => setDeterminingMode(null)}
          onConfirm={(payload) => runTransition(determiningMode, 'determineMode', payload)}
        />
      </DashboardPage>
    )
  }

  return (
    <DashboardPage>
      <PageHeader
        title="Purchase Requisitions"
        subtitle="Each requisition draws against an approved APP entry's remaining balance."
        actions={
          canCreate && (
            <Button icon={Plus} onClick={() => setCreating(true)}>
              NEW REQUISITION
            </Button>
          )
        }
      />
      <FiscalYearFilter value={fiscalYear} onChange={(year) => { paginationProps.onPageChange(1); setFiscalYear(year) }} />

      <Card bodyClassName="p-4">
        <TableToolbar {...table.toolbarProps} searchPlaceholder="Search PR number or purpose…" />
      </Card>

      {actionError && (
        <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {actionError}
        </p>
      )}

      <Card title="Requisitions" icon={FileText} bodyClassName="">
        {loading ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">Loading requisitions...</p>
        ) : table.failed ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] text-danger">Could not load requisitions.</p>
            <Button className="mt-3" size="sm" variant="secondary" onClick={refresh}>Try again</Button>
          </div>
        ) : table.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">
            {table.isDirty ? 'No requisitions match your search or filters.' : 'No requisitions yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('prNumber')}>PR Number</SortableTh>
                  <Th><span title="Annual Procurement Plan (APP) entry">APP Entry</span></Th>
                  <SortableTh {...table.sortProps('totalAmount')}>Total</SortableTh>
                  <SortableTh {...table.sortProps('dateRequired')}>Required</SortableTh>
                  <SortableTh {...table.sortProps('status')}>Status</SortableTh>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((pr) => {
                  const next = PR_TRANSITION_FOR_STATUS[pr.status]
                  // A null permission means the server decides (endorsement).
                  const needsCheck=pr.reviewPacket && !pr.reviewPacket.checked && pr.status==='pendingDepartmentHeadEndorsement'
                  const canAdvance = !needsCheck && !pr.recoveryImport?.hold && next && (next.permission === null || permissions.has(next.permission))
                  const returnPermission = PR_RETURN_PERMISSION_FOR_STATUS[pr.status]
                  const canReturn = returnPermission && permissions.has(returnPermission)

                  return (
                    <tr key={pr.id} className="border-t border-border-muted">
                      <td className="px-4 py-3 font-mono text-xs text-navy">
                        {needsCheck && <button type="button" className="block font-semibold text-accent underline" onClick={()=>setViewing(pr)}>BAC pre-check</button>}
                        {pr.reviewPacket && pr.procurementModeKey==='directAcquisition' && <button type="button" className="block font-semibold text-accent underline" onClick={()=>setViewing(pr)}>Direct Acquisition</button>}
                        {pr.prNumber}<span className="ml-2 text-[11px] text-text-faint">FY {pr.fiscalYear ?? 'Unassigned'}</span>
                        {pr.isEmergency && (
                          <span className="ml-2">
                            <Badge tone="danger">EMERGENCY</Badge>
                          </span>
                        )}
                        {pr.returnRemarks && <p className="mt-1 text-xs text-danger">Returned: {pr.returnRemarks}</p>}
                      </td>
                      <td className="px-4 py-3 text-[13px] text-text-secondary">
                        {pr.appEntryTitle ?? '—'}
                        {/* The two things the later stages stamp on the
                            requisition: which fund pays, and how it will be
                            procured. Both are decisions of record, so they
                            belong in the list rather than behind a click. */}
                        {(pr.fundSourceLabel || pr.procurementModeName) && (
                          <p className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-text-faint">
                            {pr.fundSourceLabel && <span>{pr.fundSourceLabel}</span>}
                            {pr.procurementModeName && (
                              <span className="inline-flex items-center gap-1">
                                <Gavel size={11} />
                                {pr.procurementModeName}
                                {pr.modeDepartedFromSuggestion && (
                                  <Badge tone="warning">DEPARTS FROM THRESHOLD</Badge>
                                )}
                              </span>
                            )}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[13px] whitespace-nowrap text-navy">
                        {pr.totalAmount == null ? 'Pending item costing' : peso(pr.totalAmount)}
                        {pr.assetSummary?.capitalOutlay > 0 && (
                          <p className="mt-1 text-[11px] font-normal text-text-faint">
                            incl. {peso(pr.assetSummary.capitalOutlay)} capital outlay
                          </p>
                        )}
                        {pr.assetSummary?.semiExpendable > 0 && (
                          <p className="text-[11px] font-normal text-text-faint">
                            {peso(pr.assetSummary.semiExpendable)} semi-expendable
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-[13px] whitespace-nowrap text-text-secondary">{pr.dateRequired}</td>
                      <td className="px-4 py-3">
                        <Badge tone={PR_STATUS_TONES[pr.status]}>{needsCheck?'Awaiting BAC check':pr.fiscalYear === 2025 && pr.recoveryImport?.historicalAward ? 'Historical requisition' : PR_STATUS_LABELS[pr.status]}</Badge>
                        {!(pr.fiscalYear === 2025 && pr.recoveryImport?.historicalAward) && <NextInline next={prNext(pr)} />}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex w-max items-center gap-2">
                          {/* First, and available to everyone who can see the
                              row: reading a requisition is not an action on it. */}
                          <Button
                            size="table"
                            variant="info"
                            icon={Eye}
                            onClick={() => setViewing(pr)}
                          >
                            View
                          </Button>
                          {pr.editable && canCreate && (
                            <Button
                              size="table"
                              variant="secondary"
                              onClick={() => setEditing(pr)}
                            >
                              Edit
                            </Button>
                          )}
                          {canAdvance && (
                            <Button
                              size="table"
                              onClick={() =>
                                next.opensForm
                                  ? setDeterminingMode(pr)
                                  : runTransition(pr, next.action).catch(() => {})
                              }
                            >
                              {next.label}
                            </Button>
                          )}
                          {canReturn && (
                            <Button
                              size="table"
                              variant="warning"
                              onClick={() => setReturning(pr)}
                            >
                              Return
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination {...paginationProps} label="requisitions" />
      </Card>

      {viewing && <RequisitionDetail refresh={refresh} pr={viewing} onClose={() => setViewing(null)} />}

      {returning && (
        <ReturnModal
          pr={returning}
          onClose={() => setReturning(null)}
          onConfirm={(remarks) => runTransition(returning, 'return', { remarks })}
        />
      )}
    </DashboardPage>
  )
}
