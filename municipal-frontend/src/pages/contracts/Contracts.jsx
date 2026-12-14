import OrderPacket from './OrderPacket'
import OptionalWorkflowInput from '../../components/ui/OptionalWorkflowInput'
import { useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { FileSignature, Plus, Truck, PenLine, Send, GitBranch, ShieldCheck, TriangleAlert } from 'lucide-react'
import * as contractsApi from '../../api/contracts'
import { CONTRACT_STATUS_LABELS, CONTRACT_STATUS_TONES } from '../../api/contracts'
import { fetchAwards } from '../../api/bidding'
import { useActionQueue } from '../../context/useActionQueue'
import WorkspaceFiscalYear from '../../components/ui/WorkspaceFiscalYear'
import { usePermissions } from '../../context/usePermissions'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import InlineAiCopilot from '../../components/ai/InlineAiCopilot'
import Modal from '../../components/ui/Modal'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import ReasonModal from '../../components/ui/ReasonModal'
import { NextInline } from '../../components/ui/NextStep'
import { contractNext } from '../../config/nextSteps'
import { useServerTable } from '../../components/ui/useServerTable'
import { describeContractsLoadFailure } from './contractsLoadFailure'

const peso = (value) => `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`

function DraftModal({ contract, onClose, onCreated }) {
  const [awards, setAwards] = useState([])
  const [form, setForm] = useState({
    awardId: '',
    deliveryDeadline: contract?.deliveryDeadline ?? '',
    contractDays: contract?.contractDays ?? '',
    terms: contract?.terms ?? '',
    poRef: contract?.poRef ?? '',
  })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (contract) return
    let cancelled = false
    fetchAwards()
      .then((data) => {
        if (!cancelled) setAwards(data.filter((award) => award.status === 'issued' && !award.historical))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [contract])

  return (
    <Modal title={contract ? `Edit ${contract.contractNo}` : 'Draft contract'} onClose={onClose}>
      <div className="flex flex-col gap-4">
        {!contract && <div>
          <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
            Issued award
          </label>
          <select
            value={form.awardId}
            onChange={(event) => setForm({ ...form, awardId: event.target.value })}
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          >
            <option value="">Select an issued award...</option>
            {awards.map((award) => (
              <option key={award.id} value={award.id}>
                {award.noaNumber} — {award.vendorName} — {peso(award.amount)}
              </option>
            ))}
          </select>
        </div>}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              PO reference
            </label>
            <OptionalWorkflowInput
              type="text"
              value={form.poRef}
              onChange={(event) => setForm({ ...form, poRef: event.target.value })}
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              Delivery deadline
            </label>
            <OptionalWorkflowInput
              type="date"
              value={form.deliveryDeadline}
              onChange={(event) => setForm({ ...form, deliveryDeadline: event.target.value })}
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
            />
          </div>
        </div>

        <label className="block text-xs font-medium text-text-secondary">
          Contract period in calendar days
          <OptionalWorkflowInput type="number" min={1} step={1} value={form.contractDays} onChange={(event) => setForm({ ...form, contractDays: event.target.value })} className="mt-1 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy" />
          <span className="mt-1 block text-text-faint">Required before the contract can be issued for signature.</span>
        </label>

        <div>
          <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">Terms</label>
          <OptionalWorkflowInput as="textarea"
            rows={3}
            value={form.terms}
            onChange={(event) => setForm({ ...form, terms: event.target.value })}
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          />
        </div>

        {error && (
          <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-3 py-2 text-sm text-danger">
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            CANCEL
          </Button>
          <button
            type="button"
            disabled={saving || (!contract && !form.awardId)}
            onClick={async () => {
              setError('')
              setSaving(true)
              try {
                const { awardId, ...fields } = form
                if (contract) await contractsApi.updateContractDraft(contract.id, fields)
                else await contractsApi.createContract({ ...fields, awardId: Number(awardId) })
                onCreated()
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not draft the contract.')
              } finally {
                setSaving(false)
              }
            }}
            className="rounded-sm bg-accent px-4 py-2 text-[11px] font-medium tracking-[0.03em] text-accent-fg disabled:opacity-60"
          >
            {saving ? 'SAVING…' : 'SAVE DRAFT'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

const securityForms = [
  ['cash', 'Cash'],
  ['managersCheck', 'Manager’s check'],
  ['bankDraftGuarantee', 'Bank draft or guarantee'],
  ['suretyBond', 'Surety bond'],
  ['securingDeclaration', 'Performance Securing Declaration'],
]

function PerformanceSecurityModal({ contract, onClose, onPosted }) {
  const [form, setForm] = useState({ form: 'cash', amount: '', referenceNo: '', issuer: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const field = 'mt-1 w-full rounded border border-border-muted px-3 py-2 text-sm text-navy'
  const declaration = form.form === 'securingDeclaration'
  const save = async (event) => {
    event.preventDefault()
    setError('')
    setSaving(true)
    try {
      await contractsApi.postPerformanceSecurity(contract.id, { ...form, amount: declaration ? 0 : Number(form.amount) })
      onPosted()
      onClose()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not record performance security.')
    } finally {
      setSaving(false)
    }
  }
  return <Modal title={`Performance security for ${contract.contractNo}`} onClose={onClose}>
    <form onSubmit={save} className="space-y-4">
      <label className="block text-sm">Form of security
        <select className={field} value={form.form} onChange={(event) => setForm({ ...form, form: event.target.value })}>
          {securityForms.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      {!declaration && <label className="block text-sm">Amount actually posted
        <input type="number" min="0.01" step="0.01" required className={field} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} />
      </label>}
      {['referenceNo', 'issuer'].map((key) => <label className="block text-sm" key={key}>{key === 'referenceNo' ? 'Reference number' : 'Issuer'}
        <input className={field} maxLength={255} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
      </label>)}
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <Button type="submit" disabled={saving}>{saving ? 'Recording…' : 'Record security'}</Button>
    </form>
  </Modal>
}

function DeliveryModal({ contract, onClose, onReported }) {
  const navigate = useNavigate()
  const [description, setDescription] = useState('')
  const [deliveredAt, setDeliveredAt] = useState('')
  const [deliveryReference, setDeliveryReference] = useState('')
  const [classification, setClassification] = useState('goods')
  const [isPartial, setIsPartial] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const fulfillmentType = contract.category === 'consulting' ? 'services' : contract.category === 'infrastructure' ? 'works' : classification
  const services = fulfillmentType === 'services'

  return (
    <Modal title={`Report ${services ? 'service completion' : 'delivery'} — ${contract.contractNo}`} onClose={() => !saving && onClose()}>
      <p className="mb-3 text-[13px] text-text-secondary">
        The Supply Office reviews this report before the supplier can submit an invoice. Attach supporting documents on the tracking page.
      </p>
      {contract.category !== 'infrastructure' && contract.category !== 'consulting' && (
        <label className="mb-3 block text-sm">Transaction type
          <select value={classification} onChange={(event) => setClassification(event.target.value)} className="mt-1 w-full rounded border border-border-muted bg-surface p-2">
            <option value="goods">Goods delivery</option>
            <option value="services">Service completion</option>
          </select>
        </label>
      )}
      <label className="mb-3 block text-sm">{services ? 'Completion reference' : 'Delivery receipt reference'} (if available)
        <input value={deliveryReference} onChange={(event) => setDeliveryReference(event.target.value)} maxLength={120} className="mt-1 w-full rounded border border-border-muted bg-surface p-2" />
      </label>
      <label className="mb-3 block text-sm">{services ? 'Completion date' : 'Delivery date'} (if known)<OptionalWorkflowInput type="date" value={deliveredAt} onChange={event => setDeliveredAt(event.target.value)} className="mt-1 w-full rounded border border-border-muted bg-surface p-2" /></label>
      <label className="mb-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={isPartial} onChange={(event) => setIsPartial(event.target.checked)} />
        {services ? 'Partial completion or service milestone' : 'Partial delivery'}
      </label>
      <OptionalWorkflowInput as="textarea"
        rows={3}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder={services ? 'Describe the services or milestone completed' : 'Describe the items and quantities actually delivered'}
        className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button className="w-full sm:w-auto" variant="secondary" onClick={onClose} disabled={saving}>
          CANCEL
        </Button>
        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            setError('')
            try {
              const result = await contractsApi.reportDelivery(contract.id, {
                description, deliveredAt: deliveredAt || null, fulfillmentType, deliveryReference, isPartial,
              })
              onReported()
              onClose()
              if (result.id) navigate(`/deliveries?delivery=${result.id}`)
            } catch (err) {
              setError(err.response?.data?.message ?? 'Could not report the delivery.')
            } finally {
              setSaving(false)
            }
          }}
          className="min-h-11 w-full rounded-sm bg-accent px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-accent-fg sm:w-auto"
        >
          {saving ? 'Recording…' : services ? 'Report completion' : 'Report delivery'}
        </button>
      </div>
    </Modal>
  )
}

// ── VARIATION ORDER (RA 12009 Sec. 71) ───────────────────────────────────────
// The ceiling is ten percent of the ORIGINAL contract price, cumulative across
// every variation — not ten percent of the current amount, which a previous
// variation has already moved. The remaining headroom is shown before anything
// is typed, because an officer who only learns the limit from a rejection has
// already written the justification.
//
// Everything here is a courtesy: the server enforces the ceiling, the minimum
// justification and the performance-security top-up regardless of what this
// form allows through.
const VARIATION_CEILING_RATE = 0.1

function VariationOrderModal({ contract, onClose, onIssued }) {
  const [amount, setAmount] = useState('')
  const [justification, setJustification] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const original = Number(contract.originalAmount ?? contract.amount)
  const issued = Number(contract.variationTotal ?? 0)
  const ceiling = original * VARIATION_CEILING_RATE
  const headroom = ceiling - Math.abs(issued)

  const delta = Number(amount)
  const wouldTotal = issued + (Number.isFinite(delta) ? delta : 0)
  const overCeiling = Math.abs(wouldTotal) > ceiling
  const tooShort = justification.trim().length > 0 && justification.trim().length < 30

  return (
    <Modal title={`Variation order — ${contract.contractNo}`} onClose={onClose}>
      <dl className="mb-4 grid grid-cols-1 gap-x-4 gap-y-2 rounded border border-border-muted bg-sidebar px-4 py-3 text-[12.5px] sm:grid-cols-2">
        <dt className="text-text-secondary">Original contract price</dt>
        <dd className="break-all font-medium text-navy sm:text-right">{peso(original)}</dd>
        <dt className="text-text-secondary">Variations issued so far</dt>
        <dd className="break-all font-medium text-navy sm:text-right">{peso(issued)}</dd>
        <dt className="text-text-secondary">Ceiling (10% of original)</dt>
        <dd className="break-all font-medium text-navy sm:text-right">{peso(ceiling)}</dd>
        <dt className="font-medium text-navy">Remaining headroom</dt>
        <dd className="break-all font-semibold text-accent sm:text-right">{peso(headroom)}</dd>
      </dl>

      <label className="mb-1.5 block text-[12.5px] font-medium text-text-secondary">
        Value of the variation
      </label>
      <input
        type="number"
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        placeholder="Negative for a decrease"
        className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />
      <p className="mt-1.5 text-[11.5px] text-text-faint">
        A decrease is entered as a negative figure. An increase requires the performance security to
        be topped up to cover the enlarged contract first (Sec. 68.1).
      </p>

      <label className="mt-4 mb-1.5 block text-[12.5px] font-medium text-text-secondary">
        Written justification
      </label>
      <textarea
        rows={4}
        value={justification}
        onChange={(event) => setJustification(event.target.value)}
        placeholder="The condition, event or necessity requiring this variation."
        className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />
      <p className={`mt-1.5 text-[11.5px] ${tooShort ? 'text-warning' : 'text-text-faint'}`}>
        {justification.trim().length} / 30 characters minimum — Sec. 71 requires the reason in
        writing.
      </p>

      {overCeiling && Number.isFinite(delta) && delta !== 0 && (
        <p className="mt-3 rounded border border-warning/30 bg-warning/10 px-3 py-2 text-[12px] text-warning">
          This would bring variations to {peso(Math.abs(wouldTotal))}, above the {peso(ceiling)}{' '}
          ceiling. A change beyond ten percent is a new procurement, not a variation.
        </p>
      )}
      {error && <p className="mt-3 text-xs text-danger">{error}</p>}

      <div className="mt-4 flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          CANCEL
        </Button>
        <button
          type="button"
          disabled={saving || !amount || justification.trim().length < 30 || overCeiling}
          onClick={async () => {
            setSaving(true)
            setError('')
            try {
              await contractsApi.issueVariationOrder(contract.id, {
                amount: delta,
                justification: justification.trim(),
              })
              onIssued()
              onClose()
            } catch (err) {
              setError(err.response?.data?.message ?? 'Could not issue the variation order.')
              setSaving(false)
            }
          }}
          className="min-h-11 w-full rounded-sm bg-accent px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-accent-fg disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
        >
          {saving ? 'ISSUING…' : 'ISSUE VARIATION ORDER'}
        </button>
      </div>
    </Modal>
  )
}

// ── WARRANTY SECURITY (RA 12009 Sec. 62) ─────────────────────────────────────
// Posted on final acceptance, covering defects that surface after the work is
// taken over. The amount is not the officer's to choose — it is a fixed
// percentage of the contract price, so it is computed and shown rather than
// asked for. The server computes it again and ignores anything sent.
const WARRANTY_RATE = 0.01

function WarrantySecurityModal({ contract, onClose, onPosted }) {
  const [form, setForm] = useState('suretyBond')
  const [referenceNo, setReferenceNo] = useState('')
  const [issuer, setIssuer] = useState('')
  const [warrantyMonths, setWarrantyMonths] = useState(12)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const required = Math.round(Number(contract.amount) * WARRANTY_RATE * 100) / 100

  return (
    <Modal title={`Warranty security — ${contract.contractNo}`} onClose={onClose}>
      <div className="mb-4 flex flex-col gap-1 rounded border border-border-muted bg-sidebar px-4 py-3 sm:flex-row sm:items-baseline sm:justify-between">
        <span className="break-words text-[12.5px] text-text-secondary">
          Required — 1% of {peso(contract.amount)}
        </span>
        <span className="break-all text-[15px] font-semibold text-navy sm:text-right">{peso(required)}</span>
      </div>

      <label className="mb-1.5 block text-[12.5px] font-medium text-text-secondary">
        Form of security
      </label>
      <select
        value={form}
        onChange={(event) => setForm(event.target.value)}
        className="min-h-11 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      >
        {Object.entries(contractsApi.SECURITY_FORM_LABELS).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-text-secondary">
            Reference number
          </label>
          <input
            value={referenceNo}
            onChange={(event) => setReferenceNo(event.target.value)}
            placeholder="Bond or receipt number"
            className="min-h-11 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[12.5px] font-medium text-text-secondary">
            Issuer
          </label>
          <input
            value={issuer}
            onChange={(event) => setIssuer(event.target.value)}
            placeholder="Bank or surety company"
            className="min-h-11 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          />
        </div>
      </div>

      <label className="mt-4 mb-1.5 block text-[12.5px] font-medium text-text-secondary">
        Warranty period (months)
      </label>
      <input
        type="number"
        min={1}
        value={warrantyMonths}
        onChange={(event) => setWarrantyMonths(event.target.value)}
        className="min-h-11 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />

      {error && <p className="mt-3 text-xs text-danger">{error}</p>}

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button className="w-full sm:w-auto" variant="secondary" onClick={onClose}>
          CANCEL
        </Button>
        <button
          type="button"
          disabled={saving}
          onClick={async () => {
            setSaving(true)
            setError('')
            try {
              await contractsApi.postWarrantySecurity(contract.id, {
                form,
                referenceNo: referenceNo.trim() || undefined,
                issuer: issuer.trim() || undefined,
                warrantyMonths: Number(warrantyMonths),
              })
              onPosted()
              onClose()
            } catch (err) {
              setError(err.response?.data?.message ?? 'Could not post the warranty security.')
              setSaving(false)
            }
          }}
          className="min-h-11 w-full rounded-sm bg-accent px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-accent-fg disabled:opacity-50 sm:w-auto"
        >
          {saving ? 'POSTING…' : 'POST WARRANTY SECURITY'}
        </button>
      </div>
    </Modal>
  )
}

export default function Contracts() {
  const { fiscalYear } = useActionQueue()
  const [params] = useSearchParams()
  const linkedContract = /^[1-9]\d*$/.test(params.get('contract') || '') ? params.get('contract') : null
  const permissions = usePermissions()
  const [drafting, setDrafting] = useState(false)
  const [editingDraft, setEditingDraft] = useState(null)
  const [delivering, setDelivering] = useState(null)
  const [varying, setVarying] = useState(null)
  const [warranting, setWarranting] = useState(null)
  const [signing, setSigning] = useState(null)
  const [postingSecurity, setPostingSecurity] = useState(null)
  const [issuingNotice, setIssuingNotice] = useState(null)
  const [actionError, setActionError] = useState('')

  const run = async (fn) => {
    setActionError('')
    try {
      await fn()
      refresh()
    } catch (err) {
      setActionError(err.response?.data?.message ?? 'That action could not be completed.')
    }
  }

  const [packet,setPacket]=useState(null)
  const canDraft = permissions.has('contract.draft')
  const canSign = permissions.hasAny('contract.sign', 'delivery.submitInvoice')
  const isSupplier = permissions.has('delivery.submitInvoice')

  // "Awaiting a signature" is the question this page exists to answer, so it is
  // a filter of its own rather than something a reader has to spot by scanning
  // two badges down a column.
  const table = useServerTable(contractsApi.fetchContracts, {
    baseParams: linkedContract ? { contractId: linkedContract } : { fiscalYear },
    urlKey: 'contracts',
    filters: [
      {
        key: 'status',
        label: 'All statuses',
        options: Object.entries(CONTRACT_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'signatures',
        label: 'Signatures',
        options: [
          { value: 'both', label: 'Fully signed' },
          { value: 'lgu', label: 'Awaiting supplier' },
          { value: 'vendor', label: 'Awaiting the LGU' },
          { value: 'none', label: 'Unsigned' },
        ],
      },
    ],
  })
  const { pageRows, paginationProps, refresh } = table
  const loadFailure = table.failed ? describeContractsLoadFailure(table.error) : null

  return (
    <DashboardPage>
      {packet && <Modal title={'Handover / '+packet.contractNo} onClose={()=>setPacket(null)}><OrderPacket contractId={packet.id}/></Modal>}
      {!linkedContract && <WorkspaceFiscalYear />}
      <PageHeader
        title="Contracts"
        subtitle="Drafted from an issued award; active once both parties have signed."
        actions={
          canDraft && (
            <Button icon={Plus} onClick={() => setDrafting(true)}>
              DRAFT CONTRACT
            </Button>
          )
        }
      />

      {actionError && (
        <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {actionError}
        </p>
      )}

      <Card title="Contracts" icon={FileSignature} bodyClassName="">
        {linkedContract ? <div className="border-b border-border-muted p-4">
          <Link to="/contracts" className="text-sm font-medium text-accent hover:underline">View all contracts</Link>
        </div> : <div className="border-b border-border-muted p-4">
          <TableToolbar
            {...table.toolbarProps}
            searchPlaceholder="Search contract, award (NOA), project or supplier…"
          />
        </div>}
        {table.loading ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">Loading contracts…</p>
        ) : table.failed ? (
          <div role="alert" aria-live="assertive" className="px-4 py-8 text-center">
            <TriangleAlert aria-hidden="true" className="mx-auto text-warning" size={22} />
            <p className="mt-2 text-[13px] font-medium text-navy">{loadFailure.title}</p>
            <p className="mx-auto mt-1 max-w-md text-[13px] text-text-secondary">{loadFailure.message}</p>
            {loadFailure.retryable && (
              <Button variant="secondary" size="sm" className="mt-3" onClick={refresh}>
                Retry loading contracts
              </Button>
            )}
          </div>
        ) : table.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">
            {linkedContract ? 'This contract is unavailable to your account.' : table.totalBeforeFilters === 0
              ? 'No contracts yet.'
              : 'No contracts match your search or filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('contractNo')}>Contract</SortableTh>
                  <Th>Project</Th>
                  <Th>Supplier</Th>
                  <SortableTh {...table.sortProps('amount')}>Amount</SortableTh>
                  <Th>Signatures</Th>
                  <SortableTh {...table.sortProps('status')}>Status</SortableTh>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((contract) => (
                  <tr key={contract.id} className="border-t border-border-muted">
                    <td className="px-4 py-3 font-mono text-xs text-navy">
                      {contract.contractNo}
                      {contract.noaNumber && (
                        <p className="mt-0.5 text-[11px] text-text-faint">{contract.noaNumber}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[13px] text-navy">{contract.projectTitle ?? '—'}</td>
                    <td className="px-4 py-3 text-[13px] text-text-secondary">{contract.vendorName ?? (contract.supplierMismatch ? 'Supplier discrepancy' : 'Unavailable')}
                      {contract.historicalDemonstration && <p className="text-xs text-text-faint">Historical demonstration</p>}
                    </td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap text-navy">
                      {peso(contract.amount)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex gap-1">
                        <Badge tone={contract.signedByLguAt ? 'success' : 'neutral'}>
                          LGU {contract.signedByLguAt ? '✓' : '—'}
                        </Badge>
                        <Badge tone={contract.signedByVendorAt ? 'success' : 'neutral'}>
                          Supplier {contract.signedByVendorAt ? '✓' : '—'}
                        </Badge>
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={CONTRACT_STATUS_TONES[contract.status]}>
                        {CONTRACT_STATUS_LABELS[contract.status]}
                      </Badge>
                      <NextInline next={contractNext(contract)} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex w-max items-center gap-2">
                        {!isSupplier && (
                          <InlineAiCopilot
                            scopeContext="contract"
                            entityId={contract.id}
                            entityLabel={contract.contractNo}
                            buttonLabel="AI Check"
                            size="table"
                          />
                        )}
                        {canDraft && contract.status === 'active' && <Button size="table" variant="secondary" onClick={()=>setPacket(contract)}>GSO handover</Button>}
                        {canDraft && contract.status === 'draft'  && <Button size="table" variant="secondary" onClick={() => setEditingDraft(contract)}>Edit draft</Button>}
                        {(canDraft || isSupplier) && ['draft', 'pendingSignatures'].includes(contract.status) && (
                          <Button size="table" variant="secondary" onClick={() => setPostingSecurity(contract)}>Performance security</Button>
                        )}
                        {canDraft && contract.status === 'draft' && (
                          <Button
                            size="table"
                            icon={Send}
                            onClick={() => run(() => contractsApi.issueForSignature(contract.id))}
                          >
                            Issue
                          </Button>
                        )}
                        {canSign &&
                          contract.status === 'pendingSignatures' &&
                          !(isSupplier ? contract.signedByVendorAt : contract.signedByLguAt) && (
                            <Button
                              size="table"
                              variant="success"
                              icon={PenLine}
                              onClick={() => setSigning(contract)}
                            >
                              Sign
                            </Button>
                          )}
                        {permissions.has('contract.sign') && contract.status === 'active' && !contract.noticeToProceedAt && (
                          <Button size="table" icon={Send} onClick={() => setIssuingNotice(contract)}>Issue notice to proceed</Button>
                        )}
                        {(isSupplier || permissions.has('delivery.report')) && contract.status === 'active' && contract.noticeToProceedAt && (
                          <Button
                            size="table"
                            icon={Truck}
                            onClick={() => setDelivering(contract)}
                          >
                            {contract.category === 'consulting' ? 'Report completion' : 'Report delivery'}
                          </Button>
                        )}
                        {contract.deliveries?.length > 0 && permissions.hasAny('delivery.report', 'contract.view', 'audit.viewAll', 'delivery.submitInvoice') && (
                          <details className="rounded-md border border-border-muted px-2.5 py-1.5 text-xs text-navy">
                            <summary className="cursor-pointer">Track deliveries ({contract.deliveries.length})</summary>
                            <ul className="mt-1.5 flex flex-col gap-1">
                              {contract.deliveries.map((delivery) => (
                                <li key={delivery.id}><Link className="text-accent hover:underline" to={`/deliveries?delivery=${delivery.id}`}>
                                  {delivery.deliveryReference || `Record #${delivery.id}`} · {delivery.status}
                                </Link></li>
                              ))}
                            </ul>
                          </details>
                        )}

                        {/* Sec. 71 — only against a contract in force, and only
                            for the office that signs contracts. */}
                        {canSign && !isSupplier && contract.status === 'active' && (
                          <Button
                            size="table"
                            variant="secondary"
                            icon={GitBranch}
                            onClick={() => setVarying(contract)}
                          >
                            Variation order
                          </Button>
                        )}

                        {/* Sec. 62 — posted on final acceptance, so it appears
                            once the contract has run to completion. */}
                        {canSign && !isSupplier && !contract.historicalDemonstration && contract.status === 'completed' && (
                          <Button
                            size="table"
                            variant="success"
                            icon={ShieldCheck}
                            onClick={() => setWarranting(contract)}
                          >
                            Warranty security
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!table.loading && !table.failed && table.rows.length > 0 && <Pagination {...paginationProps} label="contracts" />}
      </Card>

      {drafting && <DraftModal onClose={() => setDrafting(false)} onCreated={refresh} />}
      {editingDraft && <DraftModal contract={editingDraft} onClose={() => setEditingDraft(null)} onCreated={refresh} />}
      {postingSecurity && <PerformanceSecurityModal contract={postingSecurity} onClose={() => setPostingSecurity(null)} onPosted={refresh} />}
      {issuingNotice && <ReasonModal
        title={`Issue notice to proceed for ${issuingNotice.contractNo}?`}
        consequence="Contract time starts when you issue this notice."
        confirmLabel="Issue notice"
        requireReason={false}
        onClose={() => setIssuingNotice(null)}
        onConfirm={() => {
          const contract = issuingNotice
          setIssuingNotice(null)
          run(() => contractsApi.issueNoticeToProceed(contract.id))
        }}
      />}
      {delivering && (
        <DeliveryModal contract={delivering} onClose={() => setDelivering(null)} onReported={refresh} />
      )}
      {varying && (
        <VariationOrderModal
          contract={varying}
          onClose={() => setVarying(null)}
          onIssued={refresh}
        />
      )}
      {warranting && (
        <WarrantySecurityModal
          contract={warranting}
          onClose={() => setWarranting(null)}
          onPosted={refresh}
        />
      )}
      {signing && (
        <ReasonModal
          title={`Sign ${signing.contractNo}?`}
          consequence={
            isSupplier
              ? 'Your signature commits your company to deliver as agreed. It cannot be withdrawn unilaterally afterwards.'
              : 'Your signature binds the municipality to this contract. It takes effect once both parties have signed.'
          }
          confirmLabel="Sign contract"
          requireReason={false}
          onClose={() => setSigning(null)}
          onConfirm={() => {
            const contract = signing
            setSigning(null)
            run(() => contractsApi.signContract(contract.id))
          }}
        />
      )}
    </DashboardPage>
  )
}
