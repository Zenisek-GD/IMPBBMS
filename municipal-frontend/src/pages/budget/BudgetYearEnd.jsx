import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Landmark, Plus } from 'lucide-react'
import { createBudgetControl, fetchBudgetYearEnd, updateBudgetControl } from '../../api/finance'
import { usePermissions } from '../../context/usePermissions'
import { useActionQueue } from '../../context/useActionQueue'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import LargeFormPage from '../../components/ui/LargeFormPage'
import Card from '../../components/ui/Card'
import Button from '../../components/ui/Button'
import { RequestDetail } from './BudgetControls'

const kinds = {
  savingsReview: 'Validate project savings', yearEnd: 'Post year-end treatment',
  savingsReversion: 'Revert validated savings', augmentation: 'Augment an existing item',
  reappropriation: 'Re-appropriate posted surplus', obligationSettlement: 'Record a settlement',
}
const treatments = {
  annualReversion: 'Revert ordinary annual balance', continuingCarry: 'Carry forward continuing capital outlay',
  continuingReversion: 'Revert continuing capital outlay', restrictedHold: 'Hold restricted balance',
  restrictedCarry: 'Carry forward under documented fund rules', savingsReversion: 'Revert validated savings',
}
const funds = { generalFund: 'General Fund', specialEducationFund: 'Special Education Fund', trustFund: 'Trust Fund' }
const financialLabels = {
  originalAppropriation: 'Original appropriation', currentAuthorizedAppropriation: 'Current authorized appropriation',
  netAuthorizedAdjustment: 'Net authorized adjustment', netObligations: 'Net valid obligations', recordedPayments: 'Recorded voucher payments (gross)',
  otherSettlements: 'Other recorded settlements', unpaidObligations: 'Unpaid obligations', unobligatedBalance: 'Unobligated balance',
  savingsUnderReview: 'Savings under review', validatedSavings: 'Validated savings', remainingValidatedSavings: 'Unused validated savings',
  taxBalance: 'Withholding liabilities', retentionBalance: 'Retention liabilities',
  augmentationOut: 'Used for augmentation', augmentationIn: 'Received by augmentation', reappropriationIn: 'Received by supplemental appropriation',
}
const pesos = new Intl.NumberFormat('en-PH', { style: 'currency', currency: 'PHP' })
const amount = (value) => value == null ? '—' : pesos.format(value)
const today = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10)
const yearNow = () => Number(today().slice(0, 4))
const inputClass = 'w-full rounded-md border border-border-muted bg-surface px-3 py-2 text-sm text-navy'
const errorMessage = (error) => error.response?.data?.message ?? 'Could not complete this budget action.'
const sourceLabel = (line) => `FY ${line.fiscalYear} · ${line.title} · ${line.ordinanceNo}`
const sameId = (left, right) => Number(left) === Number(right)

function Field({ label, children }) {
  return <label className="grid gap-1 text-sm font-medium text-text-secondary">{label}{children}</label>
}

function Metrics({ record, labels = financialLabels }) {
  return <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-4">
    {Object.entries(labels).filter(([key]) => key in record).map(([key, label]) => <div key={key}>
      <dt className="text-xs text-text-secondary">{label}</dt><dd className="mt-1 font-semibold text-navy">{amount(record[key])}</dd>
    </div>)}
  </dl>
}

function PackageList({ packages }) {
  if (!packages.length) return <p className="text-sm text-text-secondary">No linked procurement packages.</p>
  return <div className="overflow-x-auto"><table className="w-full text-left text-sm">
    <thead><tr className="text-text-secondary">{['Procurement package', 'Package ABC', 'Awarded amount', 'Bidding difference'].map((label) => <th key={label} scope="col" className="px-2 py-2">{label}</th>)}</tr></thead>
    <tbody>{packages.map((row) => <tr key={row.id} className="border-t border-border-muted">
      <td className="px-2 py-2 font-medium">{row.reference} · {row.title}</td><td className="px-2 py-2">{amount(row.abc)}</td>
      <td className="px-2 py-2">{amount(row.awarded)}</td><td className="px-2 py-2">{amount(row.biddingDifference)}</td>
    </tr>)}</tbody>
  </table></div>
}

function AppropriationPosition({ line, projectId, focused }) {
  return <details open={focused || undefined} className="rounded-md border border-border-muted">
    <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-navy">{line.title}<span className="ml-2 font-normal text-text-secondary">FY {line.fiscalYear} · {funds[line.fund]} · {line.status}</span></summary>
    <div className="space-y-4 border-t border-border-muted p-4">
      {line.continuing && <p className="text-sm text-text-secondary">Capital outlay or continuing appropriation. Review completion and settlement before reversion.</p>}
      {line.replaced && <p className="text-sm text-text-secondary">Superseded by the final annual appropriation.</p>}
      {line.status === 'closed' && !line.replaced && <p className="text-sm text-text-secondary">Closed to new obligations. Valid outstanding liabilities stay with this appropriation.</p>}
      <Metrics record={line} />
      {line.divisionAllocations?.length > 0 && <section className="space-y-2">
        <h3 className="text-sm font-semibold text-navy">Division allocations within this appropriation</h3>
        {line.divisionAllocations.map((division) => <div key={division.divisionId} className="rounded-md border border-border-muted p-3 text-sm">
          <strong>{division.divisionName}</strong> · {division.status} · Allocated {amount(division.amount)} · Obligated {amount(division.obligated)} · Unreserved allocation {amount(division.status === 'active' ? division.availableForAllocation : 0)}
        </div>)}
      </section>}
      {line.conflicts.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-danger">{line.conflicts.map((message) => <li key={message}>{message}</li>)}</ul>}
      <PackageList packages={line.packages.filter((row) => !line.projects.some((project) => project.id === row.projectId))} />
      {line.projects.map((project) => <details key={project.id} open={sameId(projectId, project.id) || undefined} className="rounded-md border border-border-muted p-3">
        <summary className="cursor-pointer text-sm font-semibold">{project.title}</summary>
        <div className="mt-4 space-y-3">
          {!project.allocationId && <p className="text-sm text-text-secondary">No approved project allocation is recorded.</p>}
          <Metrics record={project} labels={{ ...financialLabels, originalAppropriation: 'Original project allocation', currentAuthorizedAppropriation: 'Current project allocation' }} />
          <PackageList packages={project.packages} />
        </div>
      </details>)}
      {line.history.length > 0 && <section className="space-y-2">
        <h3 className="text-sm font-semibold text-navy">Closing and reversion history</h3>
        {line.history.map((row) => <div key={row.id} className="rounded-md bg-sidebar p-3 text-sm">
          <p className="font-semibold">FY {row.fiscalYear} · {treatments[row.treatment]} · {row.effectiveDate}</p>
          <p>{row.legalBasis} · Request #{row.requestId}</p>
          {row.unpaidAtClosing != null && <p>Unpaid obligations at closing {amount(row.unpaidAtClosing)}</p>}
          {Number(row.revertedAmount) > 0 && <p>Reverted {amount(row.revertedAmount)} · Re-appropriated {amount(row.reappropriated)} · Unappropriated surplus {amount(row.remainingSurplus)}</p>}
          {row.uses.map((use) => <p key={use.id}>Request #{use.id} · Receiving appropriation #{use.destinationAppropriationId} · {amount(use.amount)} · {use.authorityReference}</p>)}
        </div>)}
      </section>}
    </div>
  </details>
}

const projectKinds = ['savingsReview', 'augmentation', 'savingsReversion']
const capitalFields = {
  completionReference: 'Project completion or discontinued need reference',
  executiveRecommendation: 'Local chief executive recommendation',
  councilReference: 'Sanggunian authority reference',
}
const reappropriationFields = {
  treasurerCertification: 'Sworn Treasurer certification',
  accountantCertification: 'Sworn Accountant certification',
  executiveAttestation: 'Local chief executive attestation',
  reviewReference: 'Ordinance review or operative status reference',
}
const withholdingKinds = { obligation: 'Off-system settlement of a non-procurement ORS', retention: 'Voucher retention release', withholding: 'Voucher tax remittance' }

function YearEndForm({ existing, lines, selectedYear, preselectedLine, back, save }) {
  const [draft, setDraft] = useState(() => ({
    kind: 'yearEnd', fiscalYear: selectedYear, sourceAppropriationId: preselectedLine ?? '',
    destinationAppropriationId: '', sourceProjectId: '', destinationProjectId: '', reversionId: '',
    reason: '', authorityReference: '', amount: '', ...existing,
    payload: { effectiveDate: today(), ...existing?.payload },
  }))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const { payload, kind } = draft
  const set = (key, value) => setDraft((previous) => ({ ...previous, [key]: value }))
  const setPayload = (key, value) => setDraft((previous) => ({ ...previous, payload: { ...previous.payload, [key]: value } }))
  const source = lines.find((line) => sameId(line.id, draft.sourceAppropriationId))
  const selectedProject = source?.projects.find((project) => sameId(project.id, draft.sourceProjectId))
  const destination = lines.find((line) => sameId(line.id, draft.destinationAppropriationId))
  const reversions = lines.flatMap((line) => line.history.filter((row) => Number(row.remainingSurplus) > 0 || sameId(row.id, draft.reversionId)).map((row) => ({ ...row, line })))
  const restricted = source && (source.fund !== 'generalFund' || payload.restrictedFunding || source.history.some((row) => row.treatment.startsWith('restricted')))
  const treatmentOptions = restricted ? ['restrictedHold', 'restrictedCarry'] : source?.continuing ? ['continuingCarry', 'continuingReversion'] : ['annualReversion']
  const treatment = treatmentOptions.includes(payload.treatment) ? payload.treatment : treatmentOptions[0]
  const closeAmount = ['annualReversion', 'continuingReversion'].includes(treatment) ? source?.unobligatedBalance ?? 0 : 0
  const capitalReversion = kind === 'yearEnd' && treatment === 'continuingReversion' || kind === 'savingsReversion' && source?.continuing
  const settlesOrs = payload.component === 'obligation'
  const field = (key, label) => <Field key={key} label={label}><input required className={inputClass} maxLength={240} value={payload[key] ?? ''} onChange={(event) => setPayload(key, event.target.value)} /></Field>
  const confirm = (key, label) => <label className="flex items-start gap-2 text-sm text-text-secondary"><input type="checkbox" required className="mt-1" checked={payload[key] === true} onChange={(event) => setPayload(key, event.target.checked)} />{label}</label>
  const submit = async (event) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError('')
    try {
      const data = { ...draft, fiscalYear: Number(draft.fiscalYear), amount: kind === 'yearEnd' ? closeAmount.toFixed(2) : String(draft.amount), payload: { ...payload, treatment } }
      const row = existing ? await updateBudgetControl(existing.id, data) : await createBudgetControl(data)
      save(row)
    } catch (err) { setError(errorMessage(err)) }
    finally { setBusy(false) }
  }
  return <LargeFormPage title={existing ? `Edit budget request #${existing.id}` : 'New budget request'} onBack={back} backLabel="Savings and year-end closing" error={error}
    actions={<Button type="submit" form="year-end-request" disabled={busy}>{busy ? 'Saving…' : 'Save draft'}</Button>}>
    <form id="year-end-request" onSubmit={submit} className="space-y-4">
      <LargeFormPage.Section title="Financial action">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Action"><select className={inputClass} disabled={Boolean(existing)} value={kind} onChange={(event) => {
            const next = event.target.value
            setDraft((previous) => ({ ...previous, kind: next, amount: '', destinationAppropriationId: '', destinationProjectId: '', sourceProjectId: '', reversionId: '', payload: { effectiveDate: today(), component: 'obligation' } }))
          }}>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
          <Field label="Fiscal year"><input className={inputClass} readOnly type="number" value={draft.fiscalYear} /></Field>
          {kind === 'reappropriation' ? <Field label="Source reversion"><select required className={inputClass} value={draft.reversionId} onChange={(event) => {
            const reversion = reversions.find((row) => sameId(row.id, event.target.value))
            setDraft((previous) => ({ ...previous, reversionId: reversion?.id ?? '', sourceAppropriationId: reversion?.appropriationId ?? '' }))
          }}><option value="">Select a posted reversion</option>{reversions.map((row) => <option key={row.id} value={row.id}>{row.line.title} · FY {row.fiscalYear} · {amount(row.remainingSurplus)}</option>)}</select></Field>
            : <Field label="Source appropriation"><select required className={inputClass} value={draft.sourceAppropriationId} onChange={(event) => {
              const id = event.target.value
              setDraft((previous) => ({ ...previous, sourceAppropriationId: id, sourceProjectId: '', payload: { ...previous.payload, voucherId: '', obligationId: '', treatment: '', restrictedFunding: false } }))
            }}><option value="">Select an appropriation</option>{lines.filter((line) => line.status === 'enacted' || kind === 'obligationSettlement' && line.status === 'closed').map((line) => <option key={line.id} value={line.id}>{sourceLabel(line)}</option>)}</select></Field>}
          {projectKinds.includes(kind) && <Field label="Source project"><select required className={inputClass} value={draft.sourceProjectId} onChange={(event) => set('sourceProjectId', event.target.value)}><option value="">Select a funded project</option>{source?.projects.filter((project) => project.allocationId).map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select></Field>}
          {['augmentation', 'reappropriation'].includes(kind) && <Field label="Receiving budget item"><select required className={inputClass} value={draft.destinationAppropriationId} onChange={(event) => {
            const id = event.target.value
            setDraft((previous) => ({ ...previous, destinationAppropriationId: id, destinationProjectId: '' }))
          }}><option value="">Select a budget item</option>{lines.filter((line) => line.fiscalYear === Number(draft.fiscalYear) && line.id !== source?.id && (kind === 'augmentation' ? line.status === 'enacted' && line.type === 'annual' : line.status === 'draft' && line.type === 'supplemental'))
            .map((line) => <option key={line.id} value={line.id}>{sourceLabel(line)}</option>)}</select></Field>}
          {kind === 'augmentation' && <Field label="Receiving project (optional)"><select className={inputClass} value={draft.destinationProjectId} onChange={(event) => set('destinationProjectId', event.target.value)}><option value="">Budget item only</option>{destination?.projects.filter((project) => project.allocationStatus === 'active').map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</select></Field>}
          <Field label="Amount (PHP)"><input required className={inputClass} type="number" step="0.01" min={kind === 'yearEnd' ? '0' : '0.01'} readOnly={kind === 'yearEnd'}
            value={kind === 'yearEnd' ? closeAmount : draft.amount} onChange={(event) => set('amount', event.target.value)} /></Field>
          <Field label="Effective date"><input required className={inputClass} type="date" readOnly={kind === 'yearEnd'} max={today()}
            value={kind === 'yearEnd' ? `${draft.fiscalYear}-12-31` : payload.effectiveDate} onChange={(event) => setPayload('effectiveDate', event.target.value)} /></Field>
        </div>
        {source && <p className="mt-3 text-sm text-text-secondary">Unobligated {amount(selectedProject?.unobligatedBalance ?? source.unobligatedBalance)} · Unpaid obligations {amount(source.unpaidObligations)}{selectedProject && ` · Unused validated savings ${amount(selectedProject.remainingValidatedSavings)}`}</p>}
      </LargeFormPage.Section>
      <LargeFormPage.Section title="Authority and supporting references">
        <div className="grid gap-4 sm:grid-cols-2">
          {kind === 'yearEnd' && <>
            {source?.fund === 'generalFund' && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={payload.restrictedFunding === true} onChange={(event) => setPayload('restrictedFunding', event.target.checked)} />This General Fund line has funding restrictions</label>}
            <Field label="Treatment"><select className={inputClass} value={treatment} onChange={(event) => setPayload('treatment', event.target.value)}>{treatmentOptions.map((value) => <option key={value} value={value}>{treatments[value]}</option>)}</select></Field>
            {restricted && field('restrictionReference', 'Governing law, issuance or funding agreement')}
            {treatment === 'continuingCarry' && field('completionReference', 'Continuing project status reference')}
          </>}
          {kind === 'savingsReview' && <Field label="Basis for savings"><select required className={inputClass} value={payload.savingsBasis ?? ''} onChange={(event) => setPayload('savingsBasis', event.target.value)}><option value="">Select basis</option><option value="completed">Purpose satisfactorily completed</option><option value="discontinued">Purpose unavoidably discontinued</option></select></Field>}
          {capitalReversion && <>
            <Field label="Capital project disposition"><select required className={inputClass} value={payload.capitalDisposition ?? ''} onChange={(event) => setPayload('capitalDisposition', event.target.value)}><option value="">Select disposition</option><option value="completed">Project completed</option><option value="noLongerNeeded">Funds no longer needed</option></select></Field>
            {Object.entries(capitalFields).map(([key, label]) => field(key, label))}
          </>}
          {kind === 'augmentation' && <>{field('deficiencyAmount', 'Certified deficiency (PHP)')}{field('authorizingOfficial', 'Official authorized by the ordinance')}</>}
          {kind === 'obligationSettlement' && <>
            <Field label="Liability"><select required className={inputClass} value={payload.component ?? ''} onChange={(event) => setPayload('component', event.target.value)}><option value="">Select a liability</option>{Object.entries(withholdingKinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
            {payload.component && <Field label={settlesOrs ? 'Obligation (ORS)' : 'Released voucher'}><select required className={inputClass} value={payload[settlesOrs ? 'obligationId' : 'voucherId'] ?? ''} onChange={(event) => setPayload(settlesOrs ? 'obligationId' : 'voucherId', event.target.value)}><option value="">Select a record</option>
              {(settlesOrs ? source?.obligations.filter((row) => row.status === 'obligated' && !row.prHeaderId) : source?.vouchers.filter((row) => Number(row[payload.component]) > 0))?.map((row) => <option key={row.id} value={row.id}>{row.obligationNo ?? row.number} · {amount(settlesOrs ? row.amount : row[payload.component])}</option>)}
            </select></Field>}
          </>}
          {['yearEnd', 'savingsReview', 'augmentation', 'obligationSettlement'].includes(kind) && field('certificationReference', 'Certification or reconciliation reference')}
          {(kind === 'reappropriation' ? Object.entries(reappropriationFields) : kind === 'savingsReversion' ? Object.entries(reappropriationFields).slice(0, 2) : []).map(([key, label]) => field(key, label))}
          <Field label={kind === 'obligationSettlement' ? 'Settlement reference' : 'Authority or ordinance reference'}><input required className={inputClass} maxLength={240} value={draft.authorityReference} onChange={(event) => set('authorityReference', event.target.value)} /></Field>
          <Field label="Reason"><textarea required minLength={10} rows={3} className={inputClass} value={draft.reason} onChange={(event) => set('reason', event.target.value)} /></Field>
          {['yearEnd', 'savingsReview'].includes(kind) && confirm('accountsCertified', 'The obligations and accounts have been reconciled.')}
          {(['augmentation', 'savingsReversion'].includes(kind) || kind === 'yearEnd' && ['annualReversion', 'continuingReversion'].includes(treatment)) &&
            confirm('unrestrictedCertified', 'I certify this General Fund balance is free of fund-specific restrictions.')}
        </div>
        <p className="mt-3 text-sm text-text-secondary">Attach the signed authority and supporting records after saving the draft.</p>
      </LargeFormPage.Section>
    </form>
  </LargeFormPage>
}

export default function BudgetYearEnd() {
  const permissions = usePermissions()
  const { refresh } = useActionQueue()
  const [search, setSearch] = useSearchParams()
  const fiscalYear = Number(search.get('year')) || yearNow()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [version, setVersion] = useState(0)
  const [creating, setCreating] = useState(false)
  const editId = Number(search.get('draft'))
  const selectedId = Number(search.get('request'))
  const requestedLine = Number(search.get('line')) || null
  const requestedProject = Number(search.get('project')) || null
  useEffect(() => {
    let active = true
    fetchBudgetYearEnd({ fiscalYear }).then((result) => {
      if (active) { setData(result); setError('') }
    }).catch((err) => { if (active) setError(errorMessage(err)) })
    return () => { active = false }
  }, [fiscalYear, version])
  const reload = () => { setVersion((value) => value + 1); refresh() }
  const view = (id) => { setCreating(false); setSearch({ year: String(fiscalYear), ...(id ? { request: String(id) } : {}) }) }
  const editing = data?.requests.find((row) => row.id === editId && row.status === 'draft')
  const selected = data?.requests.find((row) => row.id === selectedId)
  const visibleLines = data?.lines.filter((line) => line.status !== 'draft' && (line.id === requestedLine ||
    line.fiscalYear === fiscalYear || line.history.some((row) => row.fiscalYear === fiscalYear) ||
    line.status === 'enacted' && (line.continuing || line.fund !== 'generalFund')))
  const validData = data?.fiscalYear === fiscalYear
  if (validData && permissions.has('budget.requestControl') && (creating || editing)) {
    return <DashboardPage><YearEndForm key={editing?.id ?? 'new'} existing={editing} selectedYear={fiscalYear} preselectedLine={requestedLine}
      lines={data.lines} back={() => view(editing?.id)} save={(row) => { view(row.id); reload() }} /></DashboardPage>
  }
  return <DashboardPage>
    <PageHeader title="Savings and year-end closing" subtitle="Review project balances, record year-end treatment, and trace legally authorized reuse."
      actions={permissions.has('budget.requestControl') && <Button icon={Plus} onClick={() => setCreating(true)}>New budget request</Button>} />
    <div className="flex flex-wrap items-end gap-4">
      <Field label="Fiscal year"><input key={fiscalYear} aria-label="Fiscal year" className={inputClass} type="number" min="2001" max="2100" defaultValue={fiscalYear}
        onBlur={(event) => {
          const year = Number(event.target.value)
          if (year >= 2001 && year <= 2100 && year !== fiscalYear) setSearch({ year: String(year) })
        }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur() }} /></Field>
      <Link className="pb-2 text-sm text-navy underline" to="/budget/appropriations">Appropriation register</Link>
      <Link className="pb-2 text-sm text-navy underline" to="/budget/controls">Allocations and closeouts</Link>
    </div>
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {!validData && !error && <p role="status">Loading financial records…</p>}
    {validData && <>
      <Card title={`FY ${fiscalYear} summary by fund`} icon={Landmark} bodyClassName="space-y-4 p-4">
        <p className="text-sm text-text-secondary">Unobligated balances exclude valid commitments, including unpaid obligations. Validated savings are part of the unobligated balance. Bidding differences show the gap between package ABC and award.</p>
        {data.summary.filter((row) => row.fiscalYear === fiscalYear).map((row) => <section key={row.fund} className="space-y-3 rounded-md border border-border-muted p-3">
          <h3 className="font-semibold">{funds[row.fund]}</h3>
          <Metrics record={row} labels={{ ...financialLabels, appliedSettlements: 'Payments and settlements', reverted: 'Reverted this fiscal year',
            reappropriated: 'Used from this year’s reversions', remainingSurplus: 'Surplus from this year’s reversions', reappropriationIn: 'Re-appropriated into this fiscal year',
            unpaidAtClosing: 'Unpaid obligations at posted closings', continuingCarry: 'Continuing balance at closing', restrictedRetained: 'Restricted balance retained at closing' }} />
        </section>)}
        {!data.summary.some((row) => row.fiscalYear === fiscalYear) && <p className="text-sm text-text-secondary">No enacted balances or closing records for this year.</p>}
      </Card>
      <Card title="Budget requests" bodyClassName="space-y-2 p-4">
        {data.requests.map((row) => <button type="button" key={row.id} onClick={() => view(row.id)} className="block w-full rounded-md border border-border-muted p-3 text-left text-sm hover:bg-sidebar">
          <strong>#{row.id} · {kinds[row.kind]}</strong><span className="ml-2 text-text-secondary">{amount(row.amount)} · {row.status}</span>
        </button>)}
        {!data.requests.length && <p className="text-sm text-text-secondary">No requests for this year.</p>}
      </Card>
      {selected && <RequestDetail key={selected.id} request={selected}
        data={{ projects: data.lines.flatMap((line) => line.projects.map((project) => ({ ...project, projectTitle: project.title, financials: project }))), appropriations: data.lines }}
        onEdit={(row) => setSearch({ year: String(fiscalYear), draft: String(row.id) })} onChanged={reload} />}
      <Card title="Appropriation and project balances" bodyClassName="space-y-3 p-4">
        {visibleLines.map((line) => <AppropriationPosition key={line.id} line={line} focused={line.id === requestedLine} projectId={line.id === requestedLine ? requestedProject : null} />)}
        {!visibleLines.length && <p className="text-sm text-text-secondary">No appropriation balances for this year.</p>}
      </Card>
    </>}
  </DashboardPage>
}
