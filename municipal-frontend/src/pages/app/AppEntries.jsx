import OptionalWorkflowInput from '../../components/ui/OptionalWorkflowInput'
import { useActionQueue } from '../../context/useActionQueue'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Plus, ClipboardList, Info, Lock, Scale, ExternalLink, Link2, AlertTriangle, GitCommitHorizontal, ArrowRightCircle, CheckCircle2 } from 'lucide-react'
import TraceabilityDrawer from '../../components/procurement/TraceabilityDrawer'
import * as appApi from '../../api/appEntries'
import * as financeApi from '../../api/finance'
import * as planningApi from '../../api/planning'
import * as marketScopingApi from '../../api/marketScoping'
import { MS_STATUS_LABELS } from '../../api/marketScoping'
import {
  APP_STATUS_LABELS,
  APP_STATUS_TONES,
  TRANSITION_FOR_STATUS,
  RETURN_PERMISSION_FOR_STATUS,
  PROCUREMENT_MODES,
  PLAN_CYCLE_LABELS,
  PLAN_STAGE_LABELS,
  modeLabel,
} from '../../api/appEntries'
import { usePermissions } from '../../context/usePermissions'
import { useAuth } from '../../context/useAuth'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import RecoveryProvenance from '../../components/ui/RecoveryProvenance'
import ProcurementEvidence from './ProcurementEvidence'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import LargeFormPage from '../../components/ui/LargeFormPage'
import FormField from '../../components/ui/FormField'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import { NextInline } from '../../components/ui/NextStep'
import { appNext } from '../../config/nextSteps'
import { useServerTable } from '../../components/ui/useServerTable'
import useDraftRecovery from '../../hooks/useDraftRecovery'
import { currentFiscalYear } from '../../utils/fiscalYear'
import { CommitteeActionModal } from '../bidding/EvaluationForms'
import InlineAiCopilot from '../../components/ai/InlineAiCopilot'

const QUARTERS = ['Q1', 'Q2', 'Q3', 'Q4']
const PROCUREMENT_CATEGORIES = [
  { value: 'goods', label: 'Goods' },
  { value: 'infrastructure', label: 'Infrastructure' },
  { value: 'consulting', label: 'Consulting services' },
]
const normalizeCategory = (value) => {
  const category = String(value ?? '').trim().toLowerCase()
  return PROCUREMENT_CATEGORIES.some((option) => option.value === category) ? category : ''
}

// Mirrors the Section 4.3 rules the server enforces.
const entrySchema = z
  .object({
    fiscalYear: z.coerce.number().int().min(2000, 'Enter a valid fiscal year.').max(2100, 'Enter a valid fiscal year.'),
    planCycle: z.enum(['indicative', 'final']),
    projectTitle: z.string().trim().min(1, 'Project title is required'),
    description: z.string().optional(),
    sourcingProfile: z.string().nullish(),
    procurementSchedule: z.object({
      supplyType:z.string().optional(), attachments:z.string().optional(),
      frequency: z.string(), reason: z.string().optional(),
      periods: z.array(z.object({ deadline: z.string(), prDue:z.string().optional(), quantity: z.coerce.number(), amount: z.union([z.string(), z.number()]) })),
    }).nullish(),
    categoryDetails: z.string().max(255, 'Category details must be at most 255 characters.').optional(),
    category: z.enum(['goods', 'infrastructure', 'consulting', '']),
    aipEntryId: z.union([z.coerce.number().positive(), z.literal('')]),
    budgetProposalLineId: z.union([z.coerce.number().positive(), z.literal('')]).optional(),
    appropriationId: z.union([
      z.coerce.number().positive('Select the appropriation line this plan is charged against.'),
      z.literal(''),
    ]),
    abc: z.union([z.coerce.number().positive('ABC must be greater than 0.'), z.literal('')]),
    unit: z.string().optional(),
    quantity: z.union([z.coerce.number().int().positive(), z.literal('')]).optional(),
    procurementMode: z.string(),
    targetStartQuarter: z.enum([...QUARTERS, '']),
    targetCompletionQuarter: z.enum([...QUARTERS, '']),
    fundSource: z.string().optional(),
    accountCode: z.string().optional(),
    mfoId: z.string().optional(),
    papCode: z.string().optional(),
    uacsCode: z.string().optional(),
    justification: z.string().optional(),
    justificationStatus: z.enum(['provided', 'notApplicable', '']).nullable().optional(),
  })
  .superRefine((values, ctx) => {
    if (values.targetStartQuarter && values.targetCompletionQuarter && QUARTERS.indexOf(values.targetStartQuarter) > QUARTERS.indexOf(values.targetCompletionQuarter)) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetCompletionQuarter'],
        message: 'Start quarter must not be after the completion quarter.',
      })
    }
    if (values.justificationStatus === 'notApplicable' && values.procurementMode !== 'competitiveBidding') ctx.addIssue({ code: 'custom', path: ['justificationStatus'], message: 'Select Competitive Bidding to record this response.' })
  })

const peso = (value) =>
  `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

function EntryFormModal({ title, defaultValues, onSubmit, onClose }) {
  const { user } = useAuth()
  const { fiscalYear } = useActionQueue()
  const [serverError, setServerError] = useState('')
  const [suggestion, setSuggestion] = useState(null)
  const [appropriations, setAppropriations] = useState([])
  const [aipEntries, setAipEntries] = useState([])
  const [proposalLines, setProposalLines] = useState([])
  const [linkedRecordsLoading, setLinkedRecordsLoading] = useState(true)
  const [linkedRecordsError, setLinkedRecordsError] = useState(false)
  const [linkedRecordsReload, setLinkedRecordsReload] = useState(0)
  const yearChosenByUser = useRef(Boolean(defaultValues?.id) || fiscalYear !== 'all')

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(entrySchema), defaultValues, mode: 'onBlur' })
  const currentValues = useWatch({ control })
  const watchedFiscalYear = useWatch({ control, name: 'fiscalYear' })
  const watchedPlanCycle = useWatch({ control, name: 'planCycle' })
  const isIndicative = watchedPlanCycle === 'indicative'
  const draft = useDraftRecovery({
    key: defaultValues?.id ? `app-entry-${defaultValues.id}` : 'app-entry-new',
    value: currentValues,
    onRestore: (saved) => {
      yearChosenByUser.current = true
      const category = saved.category == null ? (defaultValues?.category ?? 'goods') : normalizeCategory(saved.category)
      reset({ ...saved, planCycle: saved.planCycle ?? 'final', appropriationId: saved.appropriationId ?? '', category })
    },
  })

  const implementingUnitId = defaultValues?.implementingUnitId ?? null
  // Ask the server what mode the ABC implies, as it is typed. The thresholds
  // come from the RA 12009 IRR and depend on the LGU's classification, so this
  // is not something the frontend can work out on its own.
  // Load all eligible years. An indicative line needs an adopted AIP project;
  // a final line also needs an enacted appropriation for that fiscal year.
  useEffect(() => {
    let cancelled = false
    Promise.all([
      financeApi.fetchAppropriations({ chargeable: 'true', fiscalYear: 'all' }),
      planningApi.fetchAipEntries({ fiscalYear: 'all' }),
      appApi
        .fetchProposalLineOptions({
          fiscalYear: 'all',
          ...(implementingUnitId ? { implementingUnitId } : {}),
        })
        .catch(() => []),
    ])
      .then(([lines, projects, propLines]) => {
        if (cancelled) return
        setAppropriations(Array.isArray(lines) ? lines : [])
        setAipEntries(Array.isArray(projects) ? projects : [])
        setProposalLines(Array.isArray(propLines) ? propLines : [])
        setLinkedRecordsError(false)
        setLinkedRecordsLoading(false)

        // For a new entry, choose the latest year with the records required by
        // its cycle. Do not replace a year picked by the user or restored locally.
        if (!yearChosenByUser.current) {
          const projectYears = new Set(projects.map((entry) => Number(entry.fiscalYear)))
          const lineYears = new Set(lines.map((line) => Number(line.fiscalYear)))
          const sharedYears = [...projectYears].filter((year) => lineYears.has(year))
          const availableYears = getValues('planCycle') === 'indicative'
            ? [...projectYears]
            : sharedYears.length ? sharedYears : [...projectYears, ...lineYears]
          const preferredYear = availableYears.length ? Math.max(...availableYears) : currentFiscalYear()
          setValue('fiscalYear', preferredYear)
        }
      })
      .catch(() => {
        if (cancelled) return
        setLinkedRecordsError(true)
        setLinkedRecordsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [getValues, implementingUnitId, linkedRecordsReload, setValue])

  const watchedAbc = useWatch({ control, name: 'abc' })
  const watchedCategory = useWatch({ control, name: 'category' })
  const sourcingProfile = useWatch({ control, name: 'sourcingProfile' })
  const calendar = useWatch({ control, name: 'procurementSchedule' })
  const setCalendar = (value) => setValue('procurementSchedule', value, { shouldDirty: true })
  const watchedMode = useWatch({ control, name: 'procurementMode' })
  const justificationStatus = useWatch({ control, name: 'justificationStatus' })
  const watchedAipEntry = useWatch({ control, name: 'aipEntryId' })
  const watchedProposalLine = useWatch({ control, name: 'budgetProposalLineId' })
  const selectedProject = aipEntries.find((entry) => String(entry.id) === String(watchedAipEntry))
  const watchedAppropriation = useWatch({ control, name: 'appropriationId' })
  const year = Number(watchedFiscalYear)
  const fiscalYears = [...new Set([
    currentFiscalYear(),
    Number(defaultValues?.fiscalYear),
    Number(watchedFiscalYear),
    ...aipEntries.map((entry) => Number(entry.fiscalYear)),
    ...appropriations.map((line) => Number(line.fiscalYear)),
    ...proposalLines.map((line) => Number(line.fiscalYear)),
  ].filter((value) => Number.isInteger(value) && value >= 2000 && value <= 2100))].sort((a, b) => b - a)
  const yearAipEntries = aipEntries.filter((entry) => Number(entry.fiscalYear) === year)
  const yearAppropriations = appropriations.filter((line) => Number(line.fiscalYear) === year)
  const yearProposalLines = proposalLines.filter((line) => Number(line.fiscalYear) === year)
  const selectedProposalLine = yearProposalLines.find((line) => String(line.id) === String(watchedProposalLine))
  const selectedLine = yearAppropriations.find((row) => String(row.id) === String(watchedAppropriation))
  const fiscalYearRegistration = register('fiscalYear')
  const planCycleRegistration = register('planCycle')
  const changePlanCycle = (event) => {
    planCycleRegistration.onChange(event)
    setValue('appropriationId', '')
    if (!yearChosenByUser.current && aipEntries.length > 0) {
      const projectYears = new Set(aipEntries.map((entry) => Number(entry.fiscalYear)))
      const lineYears = new Set(appropriations.map((line) => Number(line.fiscalYear)))
      const sharedYears = [...projectYears].filter((value) => lineYears.has(value))
      const availableYears = event.target.value === 'indicative'
        ? [...projectYears]
        : sharedYears.length ? sharedYears : [...projectYears, ...lineYears]
      if (availableYears.length > 0) {
        const preferredYear = Math.max(...availableYears)
        if (preferredYear !== year) {
          setValue('fiscalYear', preferredYear)
          setValue('aipEntryId', '')
        }
      }
    }
  }
  useEffect(() => {
    const abc = Number(watchedAbc)
    if (!abc || Number.isNaN(abc) || abc <= 0) return

    let cancelled = false
    const timer = setTimeout(() => {
      appApi
        .fetchModeSuggestion(abc, watchedCategory, sourcingProfile)
        .then((result) => {
          if (!cancelled) setSuggestion(result)
        })
        .catch(() => {
          if (!cancelled) setSuggestion(null)
        })
    }, 400)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [watchedAbc, watchedCategory, sourcingProfile])

  const submit = async (values) => {
    setServerError('')
    try {
      const payload = { ...values }
      // An indicative line has no ordinance reference. Omit the field entirely
      // so an edited line cannot turn a blank select into a numeric zero.
      if (payload.planCycle === 'indicative') delete payload.appropriationId
      await onSubmit(payload)
      draft.clearDraft()
      onClose()
    } catch (err) {
      setServerError(err.response?.data?.message ?? 'Something went wrong.')
    }
  }

  return (
    // Item 12: fifteen fields across linked records, mode and schedule — a full
    // page with logical sections, not a scroll-heavy modal.
    <LargeFormPage
      title={title}
      purpose={isIndicative
        ? 'An indicative PPMP line plans a procurement for an adopted investment program project before the appropriation ordinance is enacted.'
        : 'A final APP line plans a procurement against an adopted investment program project and an enacted appropriation line.'}
      onBack={onClose}
      backLabel="Back to procurement plan"
      error={serverError}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={isSubmitting || linkedRecordsLoading} onClick={handleSubmit(submit)}>
            {isSubmitting ? 'Saving…' : 'Save draft'}
          </Button>
        </>
      }
    >
      {draft.pendingDraft && (
        <div role="status" className="mb-4 rounded-lg border border-info/30 bg-info-soft p-3 text-sm text-text-secondary">
          <p>An APP form recovery copy from {new Date(draft.pendingDraft.savedAt).toLocaleString('en-PH')} is available on this browser.</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" onClick={draft.restoreDraft}>Restore draft</Button>
            <Button size="sm" variant="secondary" onClick={draft.discardDraft}>Discard it</Button>
          </div>
        </div>
      )}
      {!draft.pendingDraft && draft.lastSavedAt && (
        <p className="mb-3 text-xs text-text-faint">Draft recovery saved locally. Save this form to update the official procurement plan.</p>
      )}
      <LargeFormPage.Section
        title="Linked records"
        description={isIndicative
          ? 'Choose the fiscal year and adopted investment program project for this indicative line.'
          : 'Choose the project this procures and the enacted ordinance line it is charged against.'}
      >
        <div className="flex flex-col gap-4">
          <div>
            <span className="mb-2 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Plan cycle</span>
            {defaultValues?.id ? (
              <>
                <input type="hidden" {...planCycleRegistration} />
                <p className="rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy">
                  {PLAN_CYCLE_LABELS[watchedPlanCycle] ?? watchedPlanCycle}
                </p>
              </>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                {[
                  { value: 'indicative', title: 'Indicative plan', detail: 'Prepared during budget planning; no ordinance line is needed yet.' },
                  { value: 'final', title: 'Final APP', detail: 'After enactment. Charged against an enacted appropriation line.' },
                ].map((option) => (
                  <label key={option.value} className={`flex cursor-pointer gap-3 rounded border p-3 ${watchedPlanCycle === option.value ? 'border-navy bg-chip/40' : 'border-border-muted bg-surface'}`}>
                    <input type="radio" value={option.value} {...planCycleRegistration} onChange={changePlanCycle} className="mt-0.5 accent-navy" />
                    <span>
                      <span className="block text-[13px] font-medium text-navy">{option.title}</span>
                      <span className="mt-1 block text-xs text-text-secondary">{option.detail}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
            {errors.planCycle && <p className="mt-1 text-xs text-danger">Select a plan cycle.</p>}
          </div>
          <div>
            <label htmlFor="app-fiscal-year" className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
              Fiscal year
            </label>
            <select
              id="app-fiscal-year"
              {...fiscalYearRegistration}
              onChange={(event) => {
                yearChosenByUser.current = true
                fiscalYearRegistration.onChange(event)
                setValue('aipEntryId', '')
                setValue('appropriationId', '')
                setValue('budgetProposalLineId', '')
              }}
              className="w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
            >
              {fiscalYears.map((fiscalYear) => (
                <option key={fiscalYear} value={fiscalYear}>FY {fiscalYear}</option>
              ))}
            </select>
            {errors.fiscalYear && <p className="mt-1 text-xs text-danger">{errors.fiscalYear.message}</p>}
            <p className="mt-1.5 text-xs text-text-faint">
              {isIndicative ? 'Choose the fiscal year of the adopted AIP project.' : 'Choose the year of the adopted AIP and enacted appropriation.'}
            </p>
          </div>

          {linkedRecordsLoading && <p className="text-xs text-text-faint">Loading linked records…</p>}
          {linkedRecordsError && (
            <p role="alert" className="text-xs text-danger">
              Linked records could not be loaded.{' '}
              <button type="button" className="underline underline-offset-2" onClick={() => {
                setLinkedRecordsLoading(true)
                setLinkedRecordsReload((value) => value + 1)
              }}>Try again</button>
            </p>
          )}
          <div>
            <label className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
              Investment program project
            </label>
            <select
              {...register('aipEntryId')}
              className="w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
            >
              <option value="">— select an adopted investment program project —</option>
              {yearAipEntries.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.title} ({entry.fiscalYear}) · {peso(entry.estimatedCost)} programmed
                </option>
              ))}
            </select>
            {errors.aipEntryId && <p className="mt-1 text-xs text-danger">{errors.aipEntryId.message}</p>}
            {selectedProject && <dl className="mt-3 space-y-1 text-xs text-text-secondary"><div><dt className="font-medium">Development goal / sector</dt><dd>{selectedProject.goalTitle ?? selectedProject.developmentGoalTitle ?? selectedProject.sectorLabel ?? 'See linked development goal in Planning'}</dd></div><div><dt className="font-medium">Expected output</dt><dd>{selectedProject.expectedOutput || 'Not recorded in the linked AIP project'}</dd></div></dl>}
            {!linkedRecordsLoading && !linkedRecordsError && yearAipEntries.length === 0 && (
              <p className="mt-1.5 text-xs text-warning">
                No adopted investment program projects are available for FY {year}. Create and adopt an AIP
                project before filing this APP line.
              </p>
            )}
          </div>

          {isIndicative && (
            <div>
              <label className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
                Supporting budget proposal line (Sec. 7.7.1–7.7.2)
              </label>
              <select
                {...register('budgetProposalLineId', {
                  onChange: (event) => {
                    const chosen = yearProposalLines.find((line) => String(line.id) === String(event.target.value))
                    if (chosen?.aipEntryId && !getValues('aipEntryId')) {
                      setValue('aipEntryId', String(chosen.aipEntryId))
                    }
                  },
                })}
                className="w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
              >
                <option value="">— optional or unlinked pre-budget indicative PPMP —</option>
                {yearProposalLines.map((line) => (
                  <option key={line.id} value={line.id}>
                    {line.title} · {peso(line.remainingIndicativeBalance)} remaining of {peso(line.activeCeiling)}
                    {line.divisionName ? ` (${line.divisionName})` : ''}
                  </option>
                ))}
              </select>
              {selectedProposalLine && (
                <div className="mt-1.5 rounded border border-info/25 bg-info-soft px-3 py-2 text-xs text-navy">
                  <p>
                    Proposal Ceiling: <strong>{peso(selectedProposalLine.activeCeiling)}</strong> · Planned in Indicative PPMPs:{' '}
                    <strong>{peso(selectedProposalLine.committedIndicativeAbc)}</strong> · Available:{' '}
                    <strong>{peso(selectedProposalLine.remainingIndicativeBalance)}</strong>
                  </p>
                  {selectedProposalLine.linkedAppropriationOrdinanceNo && (
                    <p className="mt-0.5 text-[11px] text-success">
                      Enacted appropriation ready: {selectedProposalLine.linkedAppropriationOrdinanceNo}
                    </p>
                  )}
                </div>
              )}
              {!linkedRecordsLoading && yearProposalLines.length === 0 && (
                <p className="mt-1.5 text-xs text-text-faint">
                  No department budget proposal lines found for FY {year} yet. You may still save this indicative PPMP draft or link a proposal line once Budget Preparation opens.
                </p>
              )}
            </div>
          )}

          {!isIndicative && <div>
            <label className="mb-1 block text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">
              Charged against (appropriation line)
            </label>
            <select
              {...register('appropriationId')}
              className="w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
            >
              <option value="">— select an enacted ordinance line —</option>
              {yearAppropriations.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.ordinanceNo} · {row.title} ({peso(row.unprogrammed)} unprogrammed)
                </option>
              ))}
            </select>
            {errors.appropriationId && (
              <p className="mt-1 text-xs text-danger">{errors.appropriationId.message}</p>
            )}
            {selectedLine && (() => {
              const targetUnitId = defaultValues?.implementingUnitId ?? user?.departmentId
              const mySlice = (selectedLine.divisionAllocations ?? []).find(
                (d) => Number(d.divisionId) === Number(targetUnitId) && d.status === 'active'
              )
              return (
                <div className="mt-1.5 space-y-1 text-xs text-text-faint">
                  <p>
                    {selectedLine.fundLabel} · {selectedLine.expenseClassLabel} — {peso(selectedLine.amount)}{' '}
                    appropriated, {peso(selectedLine.programmed)} already planned,{' '}
                    <strong className="text-text-secondary">{peso(selectedLine.unprogrammed)} still unprogrammed</strong>.
                  </p>
                  {mySlice ? (
                    <p className="rounded border border-info/25 bg-info-soft px-2.5 py-1.5 text-navy">
                      <strong>Your Division Slice ({mySlice.divisionCode}):</strong> {peso(mySlice.amount)}{' '}
                      sub-allocated · {peso(mySlice.programmed)} planned ·{' '}
                      <strong>{peso(mySlice.availableForPlanning)} available for planning</strong>.
                    </p>
                  ) : Number(selectedLine.divisionAllocatedTotal ?? 0) > 0 && (
                    <p className="text-text-secondary">
                      Parent Central Pool after division slices ({peso(selectedLine.divisionAllocatedTotal)}):{' '}
                      <strong>{peso(selectedLine.unallocatedParentPool)}</strong> total pool (
                      <strong>{peso(selectedLine.unallocatedParentProgramAvailable ?? selectedLine.unprogrammed)}</strong>{' '}
                      available for direct parent planning).
                    </p>
                  )}
                </div>
              )
            })()}
            {!linkedRecordsLoading && !linkedRecordsError && yearAppropriations.length === 0 && (
              <p className="mt-1.5 text-xs text-warning">
                No enacted appropriation lines are available for FY {year}. The Budget Officer must record the Appropriation
                Ordinance before procurement can be planned.
              </p>
            )}
          </div>}
          {isIndicative && (
            <p className="rounded border border-info/20 bg-info-soft p-3 text-xs text-text-secondary">
              An indicative plan is prepared before the appropriation ordinance. Add the enacted ordinance line when preparing the final APP.
            </p>
          )}
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Project"
        description="What will be procured and for how much."
      >
        <div className="flex flex-col gap-4">
          <FormField label="Project title" error={errors.projectTitle?.message} registration={register('projectTitle')} />

          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">Description</label>
            <OptionalWorkflowInput as="textarea"
              rows={2}
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
              {...register('description')}
            />
          </div>

          <div>
            <label htmlFor="app-procurement-category" className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              Procurement category
            </label>
            <select
              id="app-procurement-category"
              className="w-full rounded border border-border-muted bg-surface px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
              {...register('category')}
            >
              <option value="">None / N/A (draft)</option>
              {PROCUREMENT_CATEGORIES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.category && <p className="mt-1 text-xs text-danger">{errors.category.message}</p>}
            <p className="mt-1.5 text-xs text-text-faint">Used to calculate the suggested procurement mode.</p>
          </div>
          <FormField allowUnavailable label="Category details (optional)" maxLength={255} error={errors.categoryDetails?.message} registration={register('categoryDetails')} hint="Describe the type of goods, infrastructure or consulting service." />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField
              allowUnavailable label="ABC (₱)"
              type="number"
              step="0.01"
              error={errors.abc?.message}
              registration={register('abc')}
            />
            <FormField allowUnavailable label="Unit" registration={register('unit')} placeholder="e.g. units" />
            <FormField allowUnavailable label="Quantity" type="number" registration={register('quantity')} />
          </div>

          {watchedCategory === 'goods' && <label className="block text-sm text-navy">Goods classification and PS-DBM check
            <select {...register('sourcingProfile')} className="mt-1 min-h-11 w-full rounded border border-border-muted bg-surface px-3">
              <option value="">Pending verification</option>
              <option value="nonCse">Non-CSE ? unavailable from PS-DBM</option>
              <option value="unavailable">CSE ? unavailable from PS-DBM</option>
              <option value="available">CSE ? available from PS-DBM</option>
              <option value="generalService">General service (non-consulting)</option>
            </select>
            <span className="text-xs text-text-secondary">Record the source, stock check and market circumstances in the study and justification.</span>
          </label>}
          {suggestion && (
            <div className="flex items-start gap-2 rounded border border-navy/10 bg-chip/40 p-3">
              <Info size={14} className="mt-0.5 shrink-0 text-navy" />
              <div className="text-xs text-text-secondary">
                <p>
                  Suggested mode: <strong className="text-navy">{modeLabel(suggestion.suggested)}</strong>
                </p>
                <p className="mt-0.5">{suggestion.rationale}</p>
                <p className="mt-0.5 font-mono text-[11px] text-text-faint">
                  {suggestion.citation} · {suggestion.lgu.incomeClass}-class {suggestion.lgu.lguType}
                  {suggestion.requiresPosting ? ' · posting required' : ' · posting not required'}
                </p>
              </div>
            </div>
          )}
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Procurement mode"
        description="How this will be procured. Alternative modes need a written justification."
      >
        <div className="flex flex-col gap-4">
          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              Procurement mode
            </label>
            <select
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
              {...register('procurementMode', { onChange: (event) => { if (event.target.value !== 'competitiveBidding') setValue('justificationStatus', 'provided') } })}
            >
              <option value="">None / N/A (draft)</option>
              {PROCUREMENT_MODES.map((mode) => (
                <option key={mode.key} value={mode.key} disabled={Boolean(suggestion?.ineligible?.[mode.key])}>
                  {mode.label}{suggestion?.ineligible?.[mode.key] ? ' ? ineligible' : ''}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              Reason for alternative procurement mode
            </label>
            <select aria-label="Reason for alternative procurement mode response" value={watchedMode !== 'competitiveBidding' ? 'provided' : justificationStatus ?? ''} onChange={(event) => { setValue('justificationStatus', event.target.value); if (event.target.value === 'notApplicable') setValue('justification', '') }} className="min-h-11 w-full rounded border border-border-muted bg-surface px-4 py-2 text-sm text-navy">
              {watchedMode === 'competitiveBidding' && <><option value="">Select a response</option><option value="notApplicable">Not Applicable — regular public bidding</option></>}<option value="provided">Provide an explanation</option>
            </select>
            {errors.justificationStatus && <p className="mt-1 text-xs text-danger">{errors.justificationStatus.message}</p>}
            {justificationStatus !== 'notApplicable' && <textarea
              rows={2}
              className={`w-full rounded border px-4 py-2 text-sm text-navy focus:outline-none ${
                errors.justification ? 'border-danger' : 'border-border-muted focus:border-navy'
              }`}
              {...register('justification')}
            />}
            {justificationStatus === 'notApplicable' && <p className="mt-1 text-xs text-text-faint">Not Applicable will be saved explicitly. An alternative mode still requires an explanation.</p>}
            {errors.justification && <p className="mt-1 text-xs text-danger">{errors.justification.message}</p>}
          </div>
        </div>
      </LargeFormPage.Section>

      <LargeFormPage.Section
        title="Schedule and coding"
        description="Final PPMPs require a dated schedule. Thresholds use the whole package."
      >
        <fieldset className="mb-4 space-y-2 text-sm text-navy">
          <legend>Procurement periods</legend>
          <select className="min-h-11 rounded border bg-surface p-2" aria-label="Frequency" value={calendar?.frequency ?? ''}
            onChange={e => setCalendar(e.target.value ? { periods: [], ...calendar, frequency: e.target.value } : null)}>
            <option value="">Choose frequency (quarter range for indicative plans)</option>
            {['monthly','quarterly','semestral','annual','custom'].map(x => <option key={x}>{x}</option>)}
          </select>
          {calendar && <>
            <label className="block">Supply or service group
              <select className="block w-full rounded border bg-surface p-2" value={calendar.supplyType ?? ''} onChange={e=>setCalendar({...calendar,supplyType:e.target.value})}>
                <option value="">Choose a group</option>
                {['Office supplies','Other supplies','Construction materials','Medicine','Food supplies','Vehicle repair and maintenance','ICT repair and maintenance','Fuel','Venue rental','Meals and snacks','Other'].map(t=><option key={t}>{t}</option>)}
              </select>
            </label>
            <label className="block">Additional PR attachments
              <input className="block w-full rounded border bg-surface p-2" maxLength={1500} placeholder="Market Scoping is linked automatically" value={calendar.attachments ?? ''} onChange={e=>setCalendar({...calendar,attachments:e.target.value})}/>
            </label>
            <p className="text-xs text-text-secondary">Set the PR cutoff 14 to 21 days before procurement. Leave it blank for 14 days. Late submissions require a plan amendment.</p>
            {calendar.periods.map((row,i) => <div className="grid items-end gap-2 sm:grid-cols-2 lg:grid-cols-5" key={i}>
              {['deadline','prDue','quantity','amount'].map(key => <label key={key} className="min-w-0">{{deadline:'Procurement date',prDue:'PR cutoff',quantity:'Quantity',amount:'Budget (PHP)'}[key]}
                <input className="block min-h-11 w-full rounded border bg-surface p-2" type={['deadline','prDue'].includes(key) ? 'date' : 'number'} step={key === 'amount' ? '0.01' : '1'} value={row[key] ?? ''}
                  onChange={e => setCalendar({ ...calendar, periods: calendar.periods.map((period,j) => j === i ? { ...period, [key]: e.target.value } : period) })} />
              </label>)}
              <button type="button" onClick={() => setCalendar({ ...calendar, periods: calendar.periods.filter((_,j) => i !== j) })}>Remove</button>
            </div>)}
            <button type="button" className="font-medium text-accent" onClick={() => setCalendar({ ...calendar, periods: [...calendar.periods, { deadline:'', quantity:1, amount:'' }] })}>+ Add period</button>
            <input className="block w-full rounded border bg-surface p-2" aria-label="Rescheduling reason" placeholder="Reason for rescheduling or exception" value={calendar.reason ?? ''} onChange={e => setCalendar({ ...calendar, reason:e.target.value })} />
          </>}
        </fieldset>
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                Target start quarter
              </label>
              <select
                className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:outline-none"
                {...register('targetStartQuarter')}
              >
                <option value="">None / N/A (draft)</option>
                {QUARTERS.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
                Target completion quarter
              </label>
              <select
                className={`w-full rounded border px-4 py-2 text-sm text-navy focus:outline-none ${
                  errors.targetCompletionQuarter ? 'border-danger' : 'border-border-muted'
                }`}
                {...register('targetCompletionQuarter')}
              >
                <option value="">None / N/A (draft)</option>
                {QUARTERS.map((q) => (
                  <option key={q} value={q}>
                    {q}
                  </option>
                ))}
              </select>
              {errors.targetCompletionQuarter && (
                <p className="mt-1 text-xs text-danger">{errors.targetCompletionQuarter.message}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <FormField allowUnavailable label="Fund source" registration={register('fundSource')} />
            <FormField allowUnavailable label="Account code" registration={register('accountCode')} />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <FormField allowUnavailable label="MFO ID" registration={register('mfoId')} />
            <FormField allowUnavailable label="PAP code" registration={register('papCode')} />
            <FormField allowUnavailable label="UACS code" registration={register('uacsCode')} />
          </div>
        </div>
      </LargeFormPage.Section>
    </LargeFormPage>
  )
}

function ReturnModal({ entry, onClose, onConfirm }) {
  const [remarks, setRemarks] = useState('')
  const [error, setError] = useState('')

  return (
    <Modal title={`Return "${entry.projectTitle}"`} onClose={onClose}>
      <p className="mb-3 text-sm text-text-secondary">
        The entry goes back to the requester as editable. Remarks are required.
      </p>
      <textarea
        rows={3}
        value={remarks}
        onChange={(event) => setRemarks(event.target.value)}
        className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
        placeholder="What needs to change?"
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
              setError(err.response?.data?.message ?? 'Could not return the entry.')
            }
          }}
          className="min-h-11 w-full rounded-sm bg-danger px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-white sm:w-auto"
        >
          RETURN ENTRY
        </button>
      </div>
    </Modal>
  )
}

const READINESS_BADGE = {
  ready: { tone: 'success', label: 'Verified & Current' },
  inProgress: { tone: 'warning', label: 'In Progress' },
  expired: { tone: 'danger', label: 'Expired' },
  archived: { tone: 'neutral', label: 'Archived' },
  missing: { tone: 'neutral', label: 'Not Linked' },
}

const buildNewScopingUrl = (entry) => {
  const qs = new URLSearchParams()
  if (entry?.id) qs.set('appEntryId', String(entry.id))
  if (entry?.fiscalYear) qs.set('fiscalYear', String(entry.fiscalYear))
  if (entry?.projectTitle) qs.set('title', entry.projectTitle)
  if (entry?.description) qs.set('description', entry.description)
  if (entry?.category) qs.set('category', entry.category)
  if (entry?.quantity != null && entry.quantity !== '') qs.set('intendedQuantity', String(entry.quantity))
  if (entry?.unit) qs.set('unitOfMeasurement', entry.unit)
  if (entry?.abc != null && entry.abc !== '') qs.set('proposedAbc', String(entry.abc))
  return `/market-scoping/new?${qs.toString()}`
}

function LinkMarketScopingModal({ entry, onClose, onLinked }) {
  const [studies, setStudies] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    marketScopingApi
      .fetchMarketScopings({ fiscalYear: entry.fiscalYear })
      .then((rows) => {
        if (cancelled) return
        const list = Array.isArray(rows) ? rows : rows?.rows ?? []
        const eligible = list.filter(
          (s) =>
            s.status !== 'archived' &&
            s.isLatestRevision !== false &&
            (!entry.implementingUnitId || Number(s.departmentId) === Number(entry.implementingUnitId))
        )
        setStudies(eligible)
        if (eligible.length > 0) setSelectedId(String(eligible[0].id))
      })
      .catch((err) => {
        if (!cancelled) setError(err.response?.data?.message ?? 'Could not load market scoping studies.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [entry.fiscalYear, entry.implementingUnitId])

  const submit = async () => {
    if (!selectedId) return
    setSaving(true)
    setError('')
    try {
      await marketScopingApi.linkAppEntry(selectedId, entry.id)
      onLinked()
      onClose()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not link that market scoping study.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Link Market Scoping Study"
      subtitle={`FY ${entry.fiscalYear} · ${entry.projectTitle}`}
      onClose={onClose}
      size="md"
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs leading-relaxed text-text-secondary">
          Associate an existing FY {entry.fiscalYear} market scoping study with this PPMP/APP line. Verified
          findings and market median benchmarks will display directly in procurement planning.
        </p>

        {loading ? (
          <p className="text-xs text-text-faint">Loading available studies...</p>
        ) : studies.length === 0 ? (
          <p className="rounded border border-border-muted bg-sidebar p-3 text-xs text-text-secondary">
            No matching FY {entry.fiscalYear} market scoping studies found for this department yet. Create a new study
            directly from the APP list or Market Scoping workspace.
          </p>
        ) : (
          <label className="block text-xs font-medium text-text-secondary">
            Select Market Scoping Study
            <select
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="mt-1.5 w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
            >
              {studies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.referenceNo} (v{s.version ?? 1}) · {s.title} [{MS_STATUS_LABELS[s.status] ?? s.status}]
                </option>
              ))}
            </select>
          </label>
        )}

        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={loading || saving || !selectedId} onClick={submit}>
            {saving ? 'Linking...' : 'Link Study'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function CarryForwardModal({ entry, onClose, onCarried }) {
  const [appropriations, setAppropriations] = useState([])
  const [appropriationId, setAppropriationId] = useState('')
  const [abc, setAbc] = useState(entry?.abc != null ? String(entry.abc) : '')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    financeApi
      .fetchAppropriations({ chargeable: 'true', fiscalYear: entry.fiscalYear })
      .then((rows) => {
        if (cancelled) return
        const list = Array.isArray(rows) ? rows : rows?.rows ?? []
        const deptMatches = list.filter(
          (a) =>
            !entry.budgetProposalLineId ||
            a.budgetProposalLineId == null ||
            Number(a.budgetProposalLineId) === Number(entry.budgetProposalLineId) ||
            Number(a.departmentId) === Number(entry.implementingUnitId)
        )
        setAppropriations(list)
        const exactProposalMatch = list.find(
          (a) => entry.budgetProposalLineId && Number(a.budgetProposalLineId) === Number(entry.budgetProposalLineId)
        )
        const fallbackMatch = exactProposalMatch ?? deptMatches[0] ?? list[0]
        if (fallbackMatch) setAppropriationId(String(fallbackMatch.id))
      })
      .catch((err) => {
        if (!cancelled) setError(err.response?.data?.message ?? 'Could not load enacted appropriations.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [entry.fiscalYear, entry.budgetProposalLineId, entry.implementingUnitId])

  const selectedAppr = appropriations.find((a) => String(a.id) === String(appropriationId))
  const variance = abc !== '' && entry.abc != null ? Number(abc) - Number(entry.abc) : 0

  const submit = async () => {
    if (!appropriationId) return
    setSaving(true)
    setError('')
    try {
      const created = await appApi.carryForwardAppEntry(entry.id, {
        appropriationId: Number(appropriationId),
        abc: abc === '' ? undefined : Number(abc),
      })
      onCarried(created)
      onClose()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not carry forward indicative PPMP to Final APP.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title="Carry forward Indicative PPMP to Final APP"
      subtitle={`FY ${entry.fiscalYear} · ${entry.projectTitle}`}
      onClose={onClose}
      size="md"
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs leading-relaxed text-text-secondary">
          RA 12009 IRR Sec. 7.7.5: finalize this indicative PPMP against the enacted appropriation ordinance. The indicative origin reference and linked budget proposal line remain preserved for full auditability.
        </p>

        {loading ? (
          <p className="text-xs text-text-faint">Loading enacted appropriations…</p>
        ) : appropriations.length === 0 ? (
          <p role="alert" className="rounded border border-warning/30 bg-warning/10 p-3 text-xs text-navy">
            No enacted appropriations are available for FY {entry.fiscalYear} yet. Enact the ordinance in Budget Preparation or Appropriations first.
          </p>
        ) : (
          <>
            <label className="block text-xs font-medium text-text-secondary">
              Target Enacted Appropriation
              <select
                value={appropriationId}
                onChange={(e) => setAppropriationId(e.target.value)}
                className="mt-1.5 w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
              >
                {appropriations.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.ordinanceNo} · {row.title} ({peso(row.unprogrammed ?? row.amount)} unprogrammed)
                  </option>
                ))}
              </select>
            </label>

            {selectedAppr && (
              <p className="text-xs text-text-faint">
                {selectedAppr.fundLabel} · {selectedAppr.expenseClassLabel} — Appropriated {peso(selectedAppr.amount)}
                {selectedAppr.unprogrammed != null ? ` · ${peso(selectedAppr.unprogrammed)} unprogrammed` : ''}
              </p>
            )}

            <label className="block text-xs font-medium text-text-secondary">
              Final APP ABC (PHP)
              <input
                type="number"
                step="0.01"
                value={abc}
                onChange={(e) => setAbc(e.target.value)}
                className="mt-1.5 w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
              />
              <span className="mt-1 block text-[11px] text-text-faint">
                Indicative PPMP ABC: {peso(entry.abc ?? 0)}
                {variance !== 0 ? ` · Adjustment: ${variance > 0 ? '+' : ''}${peso(variance)}` : ' · No change'}
              </span>
            </label>
          </>
        )}

        {error && (
          <p role="alert" className="text-xs text-danger">
            {error}
          </p>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={loading || saving || !appropriationId} onClick={submit}>
            {saving ? 'Creating Final PPMP…' : 'Carry forward to Final APP'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function GppbSubmissionModal({ fiscalYear, onClose, onRecorded }) {
  const [reference, setReference] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const submit = async () => {
    setSaving(true)
    setError('')
    try {
      const res = await appApi.recordGppbSubmission({ fiscalYear, reference })
      onRecorded(res)
      onClose()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not record GPPB submission.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      title={`Record GPPB APP Submission — FY ${fiscalYear}`}
      subtitle="RA 12009 IRR Sec. 7.7.5 (due on or before end of January)"
      onClose={onClose}
      size="sm"
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs leading-relaxed text-text-secondary">
          Marks all currently approved FY {fiscalYear} Final APP lines that are awaiting GPPB submission as formally transmitted.
        </p>
        <label className="block text-xs font-medium text-text-secondary">
          Transmittal / Portal Reference (optional)
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g., GPPB-2026-ROXAS-01"
            className="mt-1.5 w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
          />
        </label>
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={saving} onClick={submit}>{saving ? 'Recording…' : 'Record GPPB submission'}</Button>
        </div>
      </div>
    </Modal>
  )
}

function MarketScopingAppCard({ entry, canViewMs, canCreateMs, onOpenStudy, onCreateStudy, onOpenLinkModal }) {
  const ms = entry?.marketScoping
  const badge = READINESS_BADGE[ms?.readiness ?? 'missing'] ?? READINESS_BADGE.missing

  return (
    <Card
      title="Market Scoping & Price Benchmark (RA 12009 Sec. 10)"
      icon={Scale}
      action={<Badge tone={badge.tone} dot>{badge.label}</Badge>}
    >
      {entry.procurementSchedule && <section className="mb-4 space-y-1 text-sm">
        <h3 className="font-semibold">PPMP schedule / {entry.procurementSchedule.supplyType ?? entry.procurementSchedule.frequency}</h3>
        {entry.procurementSchedule.periods.map(r=><p key={r.deadline}>
          {entry.procurementSchedule.supplyType && <>PR due <strong>{r.prDue || new Date(Date.parse(r.deadline)-14*86400000).toISOString().slice(0,10)}</strong> / </>}
          Procurement {r.deadline} / {r.quantity} units / PHP {Number(r.amount).toLocaleString()}
        </p>)}
        <p>PR documents: Market Scoping{entry.procurementSchedule.attachments && ', '+entry.procurementSchedule.attachments}</p>
      </section>}
      {ms?.linked ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="rounded border border-border-muted bg-sidebar/50 p-3">
              <p className="text-[11px] font-medium tracking-[0.03em] text-text-faint uppercase">Study Reference</p>
              <p className="mt-1 text-[13px] font-semibold text-navy">
                {ms.referenceNo} <span className="font-normal text-text-faint">v{ms.version ?? 1}</span>
              </p>
              <p className="mt-0.5 text-xs text-text-secondary">
                {MS_STATUS_LABELS[ms.status] ?? ms.status}
              </p>
            </div>
            <div className="rounded border border-border-muted bg-sidebar/50 p-3">
              <p className="text-[11px] font-medium tracking-[0.03em] text-text-faint uppercase">Market Median Total</p>
              <p className="mt-1 text-[13px] font-semibold text-navy tabular-nums">
                {ms.medianTotalPrice != null ? peso(ms.medianTotalPrice) : 'No observations'}
              </p>
              <p className="mt-0.5 text-xs text-text-faint">
                {ms.comparableObservationCount ?? 0} comparable observation{ms.comparableObservationCount === 1 ? '' : 's'}
              </p>
            </div>
            <div className="rounded border border-border-muted bg-sidebar/50 p-3">
              <p className="text-[11px] font-medium tracking-[0.03em] text-text-faint uppercase">Proposed ABC vs Median</p>
              <p className={`mt-1 text-[13px] font-semibold tabular-nums ${ms.abcAboveMedianWarning ? 'text-danger' : 'text-navy'}`}>
                {ms.abcVsMedianDiff != null
                  ? `${ms.abcVsMedianDiff >= 0 ? '+' : ''}${peso(ms.abcVsMedianDiff)} (${ms.abcVsMedianDiffPct ?? 0}%)`
                  : 'N/A'}
              </p>
              <p className="mt-0.5 text-xs text-text-faint">
                {ms.minTotalPrice != null && ms.maxTotalPrice != null
                  ? `Range: ${peso(ms.minTotalPrice)} – ${peso(ms.maxTotalPrice)}`
                  : 'Decision support benchmark'}
              </p>
            </div>
            <div className="rounded border border-border-muted bg-sidebar/50 p-3">
              <p className="text-[11px] font-medium tracking-[0.03em] text-text-faint uppercase">Market Suppliers</p>
              <p className="mt-1 text-[13px] font-semibold text-navy tabular-nums">
                {ms.suppliersCapableCount ?? 0} capable / {ms.suppliersIdentifiedCount ?? 0} identified
              </p>
              <p className="mt-0.5 text-xs text-text-faint">
                {ms.validUntil ? `Valid until ${ms.validUntil}` : 'Research indicator only'}
              </p>
            </div>
          </div>

          {ms.warnings?.length > 0 && (
            <div className="space-y-2">
              {ms.warnings.map((w, idx) => (
                <div
                  key={`${w.code}-${idx}`}
                  className={`flex items-start gap-2 rounded border px-3 py-2 text-xs ${
                    w.severity === 'high'
                      ? 'border-danger/25 bg-danger/10 text-danger'
                      : w.severity === 'medium'
                        ? 'border-warning/25 bg-warning/10 text-warning'
                        : 'border-info/25 bg-info/10 text-text-secondary'
                  }`}
                >
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                  <span>{w.message}</span>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {canViewMs && (
              <Button size="sm" variant="secondary" icon={ExternalLink} onClick={() => onOpenStudy(ms.studyId)}>
                Open Study ({ms.referenceNo})
              </Button>
            )}
            {canCreateMs && (
              <Button size="sm" variant="ghost" icon={Link2} onClick={onOpenLinkModal}>
                Change Linked Study
              </Button>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs leading-relaxed text-text-secondary">
            No Market Scoping Study is linked to this PPMP/APP entry yet. Preliminary market scoping supports
            realistic technical specifications, ABC validation, and supplier availability checks without imposing a
            rigid quotation count.
          </p>
          {canCreateMs && (
            <div className="flex shrink-0 flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon={Link2} onClick={onOpenLinkModal}>
                Link Existing Study
              </Button>
              <Button size="sm" icon={Plus} onClick={onCreateStudy}>
                Start Scoping Study
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

export default function AppEntries() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const { user } = useAuth()
  const permissions = usePermissions()
  const [creating, setCreating] = useState(null)
  const [editing, setEditing] = useState(null)
  const [recoveryDetail, setRecoveryDetail] = useState(null)
  const [returning, setReturning] = useState(null)
  const [committeeEntry, setCommitteeEntry] = useState(null)
  const [linkingEntry, setLinkingEntry] = useState(null)
  const [carryingForward, setCarryingForward] = useState(null)
  const [gppbOpen, setGppbOpen] = useState(false)
  const [traceAnchor, setTraceAnchor] = useState(null)
  const [consolidatedStageFilter, setConsolidatedStageFilter] = useState('')
  const [summary, setSummary] = useState(null)
  const [contingency, setContingency] = useState(null)
  const [summaryTick, setSummaryTick] = useState(0)
  const [message, setMessage] = useState('')
  const [actionError, setActionError] = useState('')

  const rawTab = searchParams.get('tab')
  const activeTab =
    rawTab === 'ppmp' || rawTab === 'consolidated-app' || rawTab === 'all' ? rawTab : 'all'
  const selectTab = (nextTab) => {
    const next = new URLSearchParams(searchParams)
    if (nextTab === 'all') next.delete('tab')
    else next.set('tab', nextTab)
    setConsolidatedStageFilter('')
    setSearchParams(next, { replace: true })
  }

  // State is only set from the promise callbacks, never synchronously in the
  // effect body — that would cascade renders.
  // Fetched once and filtered in the browser. The status filter used to be a
  // query parameter, which meant every change of the dropdown was a round trip
  // and search could not be combined with it. The endpoint returns the whole
  // set unpaged, so there is nothing to gain by asking the server again.
  const runTransition = async (entry, action, remarks, attendance) => {
    setActionError('')
    try {
      await appApi.transitionAppEntry(entry.id, action, remarks, attendance)
      const messages = { submit: 'Procurement plan submitted. The BAC Secretariat may now review and consolidate it.', consolidate: 'BAC recommendation recorded with committee attendance. The plan is ready for funding certification.', certify: 'Funding certified. The procurement plan is ready for approval.', approve: 'Procurement plan approved and locked. Procurement preparation may now proceed.', return: 'Procurement plan returned to the requesting office. Review the remarks and submit the corrected plan.' }
      setMessage(messages[action] ?? 'Procurement plan updated. Review its current status before continuing.')
      refresh()
    } catch (err) {
      setActionError(err.response?.data?.message ?? 'Could not update that entry.')
      throw err
    }
  }

  const canCreate = permissions.has('app.create')

  // Search, filter, sort and paging over the loaded set. Sorting the money and
  // the mode by their *displayed* value would sort "₱1,200,000" as text and put
  // it below "₱900" — so ABC sorts on the raw number and Mode on its label.
  const baseParams = {
    fiscalYear,
    ...(activeTab === 'ppmp' ? { view: 'ppmp' } : {}),
    ...(activeTab === 'consolidated-app'
      ? {
          view: 'consolidatedApp',
          ...(consolidatedStageFilter ? { planStage: consolidatedStageFilter } : {}),
        }
      : {}),
  }

  const table = useServerTable(appApi.fetchAppEntries, {
    urlKey: 'appEntries',
    baseParams,
    searchKeys: ['projectTitle', 'implementingUnitCode', 'description', 'fundSource', 'accountCode'],
    filters: [
      {
        key: 'status',
        label: 'All statuses',
        options: Object.entries(APP_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'procurementMode',
        label: 'All modes',
        options: PROCUREMENT_MODES.map((mode) => ({ value: mode.key, label: mode.label })),
      },
      { key: 'targetStartQuarter', label: 'All start quarters', options: QUARTERS },
    ],
    accessors: {
      abc: (entry) => Number(entry.abc ?? 0),
      procurementMode: (entry) => modeLabel(entry.procurementMode),
      status: (entry) => APP_STATUS_LABELS[entry.status] ?? entry.status,
    },
  })
  const { pageRows, paginationProps, refresh: refreshTable, loading } = table
  const refresh = () => {
    refreshTable()
    setSummaryTick((t) => t + 1)
  }

  useEffect(() => {
    let cancelled = false
    const summaryPromise = appApi.fetchAppSummary({ fiscalYear }).catch(() => null)
    const contingencyPromise =
      fiscalYear !== 'all' && (permissions.has('app.view') || permissions.has('app.consolidate'))
        ? appApi.fetchContingencyStatus(Number(fiscalYear)).catch(() => null)
        : Promise.resolve(null)

    Promise.all([summaryPromise, contingencyPromise]).then(([sumRes, contRes]) => {
      if (cancelled) return
      setSummary(sumRes && typeof sumRes.ppmpCount === 'number' ? sumRes : null)
      setContingency(contRes && typeof contRes.ceiling === 'number' ? contRes : null)
    })
    return () => {
      cancelled = true
    }
  }, [fiscalYear, permissions, summaryTick])

  if (recoveryDetail) {
    return (
      <DashboardPage>
        <PageHeader
          title={recoveryDetail.projectTitle}
          subtitle="Procurement plan details"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <InlineAiCopilot
                scopeContext="appEntry"
                entityId={recoveryDetail.id}
                entityLabel={recoveryDetail.projectTitle}
                fiscalYear={recoveryDetail.fiscalYear}
                buttonLabel="AI Compliance Check"
              />
              <Button variant="secondary" onClick={() => setRecoveryDetail(null)}>
                Back to procurement plans
              </Button>
            </div>
          }
        />
        {permissions.has('app.view') && (
          <MarketScopingAppCard
            entry={recoveryDetail}
            canViewMs={permissions.has('marketScoping.view')}
            canCreateMs={permissions.has('marketScoping.create')}
            onOpenStudy={(studyId) => navigate(`/market-scoping/${studyId}`)}
            onCreateStudy={() => navigate(buildNewScopingUrl(recoveryDetail))}
            onOpenLinkModal={() => setLinkingEntry(recoveryDetail)}
          />
        )}
        {permissions.has('app.view') && <ProcurementEvidence entryId={recoveryDetail.id} canEdit={canCreate} sourceFields={recoveryDetail.recoveryImport?.reviewedForm?.fields ?? recoveryDetail.recoveryImport?.sourceFields} />}
        {recoveryDetail.recoveryImport && <Card bodyClassName="p-5"><RecoveryProvenance recovery={recoveryDetail.recoveryImport} /></Card>}
        {linkingEntry && (
          <LinkMarketScopingModal
            entry={linkingEntry}
            onClose={() => setLinkingEntry(null)}
            onLinked={() => {
              setMessage('Market Scoping Study linked to this PPMP/APP line.')
              setRecoveryDetail(null)
              refresh()
            }}
          />
        )}
      </DashboardPage>
    )
  }

  // Item 12: the fifteen-field entry form renders as a full page, not as a
  // modal over the list. The short return-reason modal stays a modal.
  if (creating) {
    return (
      <DashboardPage>
        <EntryFormModal
          title={creating === 'indicative' ? 'New indicative PPMP line' : 'New procurement plan line'}
          defaultValues={{
            fiscalYear: fiscalYear === 'all' ? currentFiscalYear() : Number(fiscalYear),
            planCycle: creating === 'indicative' ? 'indicative' : 'final',
            projectTitle: '',
            description: '',
            categoryDetails: '',
            category: '',
            aipEntryId: '',
            budgetProposalLineId: '',
            appropriationId: '',
            abc: '',
            unit: '',
            quantity: '',
            procurementMode: '',
            targetStartQuarter: '',
            targetCompletionQuarter: '',
            fundSource: '',
            accountCode: '',
            mfoId: '',
            papCode: '',
            uacsCode: '',
            justification: '',
            justificationStatus: '',
          }}
          onClose={() => setCreating(null)}
          onSubmit={async (values) => {
            await appApi.createAppEntry(values)
            refresh()
          }}
        />
      </DashboardPage>
    )
  }

  if (editing) {
    return (
      <DashboardPage>
        <EntryFormModal
          title={`Edit ${editing.projectTitle}`}
          defaultValues={{
            ...editing,
            aipEntryId: editing.aipEntryId ?? '',
            budgetProposalLineId: editing.budgetProposalLineId ?? '',
            appropriationId: editing.appropriationId ?? '',
            description: editing.description ?? '',
            category: normalizeCategory(editing.category),
            abc: editing.abc ?? '',
            targetStartQuarter: editing.targetStartQuarter ?? '',
            targetCompletionQuarter: editing.targetCompletionQuarter ?? '',
            unit: editing.unit ?? '',
            quantity: editing.quantity ?? '',
            fundSource: editing.fundSource ?? '',
            accountCode: editing.accountCode ?? '',
            mfoId: editing.mfoId ?? '',
            papCode: editing.papCode ?? '',
            uacsCode: editing.uacsCode ?? '',
            justification: editing.justification ?? '',
            justificationStatus: editing.justificationStatus ?? (editing.justification ? 'provided' : ''),
            sourcingProfile: editing.sourcingProfile ?? '',
            procurementSchedule: editing.procurementSchedule ?? null,
            categoryDetails: editing.categoryDetails ?? '',
          }}
          onClose={() => setEditing(null)}
          onSubmit={async (values) => {
            const editableValues = { ...values }
            delete editableValues.planCycle
            await appApi.updateAppEntry(editing.id, editableValues)
            refresh()
          }}
        />
      </DashboardPage>
    )
  }

  return (
    <DashboardPage>
      <PageHeader
        title="Annual Procurement Plan"
        subtitle="Separate Office PPMP preparation (linked to Budget Proposals) from Consolidated Indicative and Final APP registers."
        actions={
          (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => navigate('/reports/office-ppmp-worksheet')}>PPMP working copy</Button>
              <Button variant="secondary" onClick={() => navigate('/reports/consolidated-app-worksheet')}>APP working copy</Button>
              {canCreate && <Button variant="secondary" onClick={() => setCreating('indicative')}>
                NEW INDICATIVE PPMP
              </Button>}
              {canCreate && <Button icon={Plus} onClick={() => setCreating('final')}>
                NEW PLAN LINE
              </Button>}
            </div>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="PPMP and APP views" className="inline-flex rounded-lg border border-border-muted bg-sidebar p-1">
          {[
            { key: 'all', label: 'All Plans', count: summary ? summary.ppmpCount + summary.consolidatedAppCount : null },
            { key: 'ppmp', label: 'Office PPMPs', count: summary?.ppmpCount ?? null },
            { key: 'consolidated-app', label: 'Consolidated APP', count: summary?.consolidatedAppCount ?? null },
          ].map((tabItem) => (
            <button
              key={tabItem.key}
              type="button"
              role="tab"
              aria-selected={activeTab === tabItem.key}
              onClick={() => {
                paginationProps.onPageChange(1)
                selectTab(tabItem.key)
              }}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeTab === tabItem.key
                  ? 'bg-surface text-navy shadow-sm'
                  : 'text-text-secondary hover:text-navy'
              }`}
            >
              {tabItem.label}
              {tabItem.count != null && (
                <span className="rounded-full bg-sidebar px-1.5 py-0.5 text-[10px] font-semibold text-navy">
                  {tabItem.count}
                </span>
              )}
            </button>
          ))}
        </div>

        <FiscalYearFilter value={fiscalYear} onChange={(year) => { paginationProps.onPageChange(1); setFiscalYear(year) }} />
      </div>

      {summary && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Card bodyClassName="p-3.5">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Office PPMPs</p>
            <p className="mt-1 text-lg font-bold text-navy">{summary.ppmpCount} line(s)</p>
            <p className="mt-0.5 text-xs text-text-faint">{peso(summary.ppmpTotalAbc)} total planned</p>
          </Card>
          <Card bodyClassName="p-3.5">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Indicative / Updated APP</p>
            <p className="mt-1 text-lg font-bold text-navy">
              {summary.indicativeAppCount + summary.updatedIndicativeAppCount} line(s)
            </p>
            <p className="mt-0.5 text-xs text-text-faint">
              {summary.updatedIndicativeAppCount} EPA-ready · {summary.readyForCarryForwardCount} pending carry-forward
            </p>
          </Card>
          <Card bodyClassName="p-3.5">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Final Consolidated APP</p>
            <p className="mt-1 text-lg font-bold text-navy">{summary.finalAppCount} line(s)</p>
            <p className="mt-0.5 text-xs text-text-faint">{peso(summary.consolidatedTotalAbc)} consolidated ABC</p>
          </Card>
          <Card bodyClassName="p-3.5">
            <p className="text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">GPPB &amp; Contingency</p>
            <p className="mt-1 text-lg font-bold text-navy">{summary.gppbSubmittedCount} submitted</p>
            <p className="mt-0.5 text-xs text-text-faint">
              {contingency
                ? `4% MOOE reserve: ${peso(contingency.programmed)} / ${peso(contingency.ceiling)}`
                : 'Select a single FY for 4% reserve'}
            </p>
          </Card>
        </div>
      )}

      {activeTab === 'consolidated-app' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-muted bg-sidebar/50 px-4 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium tracking-[0.03em] text-text-secondary uppercase">Document Stage:</span>
            {[
              { value: '', label: 'All APP Stages' },
              { value: 'indicativeApp', label: 'Indicative APP' },
              { value: 'updatedIndicativeApp', label: 'Updated Indicative APP (EPA)' },
              { value: 'finalApp', label: 'Final APP' },
            ].map((stageOpt) => (
              <button
                key={stageOpt.value || 'all-app'}
                type="button"
                onClick={() => {
                  paginationProps.onPageChange(1)
                  setConsolidatedStageFilter(stageOpt.value)
                }}
                className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                  consolidatedStageFilter === stageOpt.value
                    ? 'border-navy bg-accent text-accent-fg'
                    : 'border-border-muted bg-surface text-text-secondary hover:text-navy'
                }`}
              >
                {stageOpt.label}
              </button>
            ))}
          </div>

          {permissions.has('app.consolidate') && fiscalYear !== 'all' && (
            <Button size="sm" variant="secondary" icon={CheckCircle2} onClick={() => setGppbOpen(true)}>
              Record GPPB Submission
            </Button>
          )}
        </div>
      )}

      <Card bodyClassName="p-4">
        <TableToolbar {...table.toolbarProps} searchPlaceholder="Search project, description, fund or account…" />
      </Card>

      {actionError && (
        <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {actionError}
        </p>
      )}

      <Card
        title={
          activeTab === 'ppmp'
            ? 'Office Project Procurement Management Plans (PPMPs)'
            : activeTab === 'consolidated-app'
              ? 'Consolidated Annual Procurement Plan (APP)'
              : 'Procurement plan entries'
        }
        icon={ClipboardList}
        bodyClassName=""
      >
        {loading ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">Loading entries...</p>
        ) : table.failed ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] text-danger">Could not load APP entries.</p>
            <Button className="mt-3" size="sm" variant="secondary" onClick={refresh}>Try again</Button>
          </div>
        ) : table.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">
            {table.isDirty ? 'No entries match your search or filters.' : 'No APP entries yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('projectTitle')}>Project</SortableTh>
                  <Th>Cycle / stage</Th>
                  <Th>Unit</Th>
                  <SortableTh {...table.sortProps('abc')}>ABC</SortableTh>
                  <Th>Mode</Th>
                  <SortableTh {...table.sortProps('targetStartQuarter')}>Schedule</SortableTh>
                  <Th>Market scoping</Th>
                  <SortableTh {...table.sortProps('status')}>Status</SortableTh>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((entry) => {
                  const next = TRANSITION_FOR_STATUS[entry.status]
                  const canAdvance = !entry.recoveryImport?.hold && next && permissions.has(next.permission) && (!['consolidate', 'certify', 'approve'].includes(next.action) || entry.createdById !== user?.id)
                  const returnPermission = RETURN_PERMISSION_FOR_STATUS[entry.status]
                  const canReturn = returnPermission && permissions.has(returnPermission)

                  return (
                    <tr key={entry.id} className="border-t border-border-muted">
                      <td className="px-4 py-3 text-[13px] text-navy">
                        {entry.projectTitle}
                        {entry.budgetProposalLine && (
                          <p className="mt-0.5 text-[11px] text-text-faint">
                            Proposal line: {entry.budgetProposalLine.title}
                          </p>
                        )}
                        {entry.indicativeOrigin && (
                          <p className="mt-0.5 text-[11px] text-info">
                            From Indicative #{entry.indicativeOrigin.id}
                            {entry.indicativeOrigin.abcVariance != null && entry.indicativeOrigin.abcVariance !== 0
                              ? ` (${entry.indicativeOrigin.abcVariance > 0 ? '+' : ''}${peso(entry.indicativeOrigin.abcVariance)})`
                              : ''}
                          </p>
                        )}
                        {entry.returnRemarks && (
                          <p className="mt-1 text-xs text-danger">Returned: {entry.returnRemarks}</p>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-text-secondary">
                        <p className="font-medium text-navy">
                          FY {entry.fiscalYear} · {entry.planCycle === 'indicative' ? 'Indicative' : 'Final'}
                        </p>
                        <p className="mt-1">{PLAN_STAGE_LABELS[entry.planStage] ?? entry.planStage ?? 'PPMP'}</p>
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-navy">{entry.implementingUnitCode ?? '—'}</td>
                      <td className="px-4 py-3 text-[13px] whitespace-nowrap text-navy">{entry.abc == null ? 'Pending' : peso(entry.abc)}</td>
                      <td className="px-4 py-3 text-[13px] text-text-secondary">{modeLabel(entry.procurementMode) ?? 'Pending'}</td>
                      <td className="px-4 py-3 text-[13px] whitespace-nowrap text-text-secondary">
                        {entry.targetStartQuarter ?? 'Pending'} → {entry.targetCompletionQuarter ?? 'Pending'}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {entry.marketScoping?.linked ? (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge
                                tone={READINESS_BADGE[entry.marketScoping.readiness]?.tone ?? 'neutral'}
                                dot
                              >
                                {READINESS_BADGE[entry.marketScoping.readiness]?.label ?? entry.marketScoping.status}
                              </Badge>
                              {entry.marketScoping.warnings?.length > 0 && (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[11px] font-medium text-warning"
                                  title={entry.marketScoping.warnings.map((w) => w.message).join(' ')}
                                >
                                  <AlertTriangle size={11} />
                                  {entry.marketScoping.warnings.length}
                                </span>
                              )}
                            </div>
                            <p className="font-mono text-[11px] text-navy">
                              {entry.marketScoping.referenceNo} v{entry.marketScoping.version ?? 1}
                            </p>
                            {entry.marketScoping.medianTotalPrice != null && (
                              <p className="text-[11px] text-text-faint tabular-nums">
                                Median: {peso(entry.marketScoping.medianTotalPrice)}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-text-faint">Not scoped</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {entry.fiscalYear === 2025 && entry.recoveryImport?.historicalAward
                          ? <><Badge tone="info">Awarded</Badge><p className="mt-1 text-xs text-text-secondary">Client reported</p></>
                          : <><Badge tone={APP_STATUS_TONES[entry.status]}>{APP_STATUS_LABELS[entry.status]}</Badge>
                            {entry.recoveryImport?.sourceStatus && <p className="mt-1 text-xs text-text-secondary">Client reported: {entry.recoveryImport.sourceStatus}</p>}
                            <NextInline next={appNext(entry)} /></>}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex w-max items-center gap-2">
                          <Button
                            size="table"
                            variant="ghost"
                            icon={GitCommitHorizontal}
                            onClick={() => setTraceAnchor({ type: 'appEntry', id: entry.id, label: entry.projectTitle })}
                          >
                            Trace Flow
                          </Button>
                          {(permissions.has('app.view') || entry.recoveryImport) && <Button size="table" variant="secondary" onClick={() => setRecoveryDetail(entry)}>View details</Button>}
                          {canCreate &&
                            entry.planCycle === 'indicative' &&
                            ['pendingConsolidation', 'pendingBudgetCertification', 'pendingHopeApproval', 'approved', 'locked'].includes(entry.status) && (
                              <Button
                                size="table"
                                variant="info"
                                icon={ArrowRightCircle}
                                onClick={() => setCarryingForward(entry)}
                              >
                                Carry forward
                              </Button>
                            )}
                          {entry.marketScoping?.linked && permissions.has('marketScoping.view') && (
                            <Button
                              size="table"
                              variant="info"
                              onClick={() => navigate(`/market-scoping/${entry.marketScoping.studyId}`)}
                            >
                              Scoping
                            </Button>
                          )}
                          {!entry.marketScoping?.linked && permissions.has('marketScoping.create') && entry.status !== 'cancelled' && (
                            <Button
                              size="table"
                              variant="ghost"
                              onClick={() => setLinkingEntry(entry)}
                            >
                              Link Scoping
                            </Button>
                          )}
                          {entry.editable && canCreate && (
                            <Button
                              size="table"
                              variant="secondary"
                              onClick={() => setEditing(entry)}
                            >
                              Edit
                            </Button>
                          )}
                          {canAdvance && (
                            <Button
                              size="table"
                              onClick={() => next.action === 'consolidate' ? setCommitteeEntry(entry) : runTransition(entry, next.action).catch(() => {})}
                            >
                              {next.label}
                            </Button>
                          )}
                          {canReturn && (
                            <Button
                              size="table"
                              variant="warning"
                              onClick={() => setReturning(entry)}
                            >
                              Return
                            </Button>
                          )}
                          {entry.status === 'locked' && (
                            <span className="flex items-center gap-1 text-[11px] text-text-faint">
                              <Lock size={11} /> LOCKED
                            </span>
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
        <Pagination {...paginationProps} label="entries" />
      </Card>

      {message && <p role="status" className="rounded border border-success/20 bg-success/5 p-3 text-sm text-success">{message}</p>}
      {committeeEntry && <CommitteeActionModal title="Record BAC plan recommendation" description={`Confirm the participating BAC members for ${committeeEntry.projectTitle}. The plan will proceed to funding certification.`} onClose={() => setCommitteeEntry(null)} onSubmit={(attendance) => runTransition(committeeEntry, 'consolidate', undefined, attendance)} />}
      {returning && (
        <ReturnModal
          entry={returning}
          onClose={() => setReturning(null)}
          onConfirm={(remarks) => runTransition(returning, 'return', remarks)}
        />
      )}
      {linkingEntry && (
        <LinkMarketScopingModal
          entry={linkingEntry}
          onClose={() => setLinkingEntry(null)}
          onLinked={() => {
            setMessage('Market Scoping Study linked to PPMP/APP line.')
            refresh()
          }}
        />
      )}
      {carryingForward && (
        <CarryForwardModal
          entry={carryingForward}
          onClose={() => setCarryingForward(null)}
          onCarried={(createdFinal) => {
            setMessage(`Carried forward Indicative PPMP #${carryingForward.id} into Final PPMP #${createdFinal.id}. Review and submit it for consolidation.`)
            selectTab('ppmp')
            refresh()
          }}
        />
      )}
      {gppbOpen && fiscalYear !== 'all' && (
        <GppbSubmissionModal
          fiscalYear={Number(fiscalYear)}
          onClose={() => setGppbOpen(false)}
          onRecorded={(res) => {
            setMessage(`Recorded GPPB submission for ${res.lines} approved line(s). ${res.notice}`)
            refresh()
          }}
        />
      )}
      <TraceabilityDrawer anchor={traceAnchor} onClose={() => setTraceAnchor(null)} />
    </DashboardPage>
  )
}
