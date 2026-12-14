import ProcurementFiles from '../../components/ui/ProcurementFiles'
import OptionalWorkflowInput from '../../components/ui/OptionalWorkflowInput'
import { useEffect, useState } from 'react'
import { Receipt, Banknote, Plus, ShieldAlert } from 'lucide-react'
import * as financeApi from '../../api/finance'
import { INVOICE_STATUS_TONES } from '../../api/finance'
import { fetchContracts } from '../../api/contracts'
import useDraftRecovery from '../../hooks/useDraftRecovery'
import DraftRecoveryNotice from '../../components/ui/DraftRecoveryNotice'
import { useActionQueue } from '../../context/useActionQueue'
import WorkspaceFiscalYear from '../../components/ui/WorkspaceFiscalYear'
import { usePermissions } from '../../context/usePermissions'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import { NextInline } from '../../components/ui/NextStep'
import { invoiceNext } from '../../config/nextSteps'
import { useServerTable } from '../../components/ui/useServerTable'

const peso = (value) => `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`

function SubmitInvoiceModal({ invoice, onClose, onSubmitted }) {
  const { fiscalYear } = useActionQueue()
  const [contracts, setContracts] = useState([])
  const [form, setForm] = useState({ contractId: invoice?.contractId ?? '', deliveryId: invoice?.deliveryId ?? '', amount: invoice?.amount ?? '', supplierInvoiceRef: invoice?.supplierInvoiceRef ?? '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const draft = useDraftRecovery({ key: `invoice-${invoice?.id ?? 'new'}`, value: form, onRestore: (saved) => setForm({ ...saved, ...(invoice ? { contractId: invoice.contractId, deliveryId: invoice.deliveryId } : {}) }), dirty: Boolean(form.amount || form.supplierInvoiceRef || form.contractId) })

  useEffect(() => {
    if (invoice) return
    let cancelled = false
    fetchContracts({ fiscalYear })
      .then((data) => {
        if (!cancelled) setContracts(data.filter((contract) => contract.status === 'active'))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [invoice, fiscalYear])

  const selected = contracts.find((contract) => String(contract.id) === String(form.contractId))
  // Only an accepted delivery can be invoiced (Section 6).
  const acceptedDeliveries = (selected?.deliveries ?? []).filter((d) => d.status === 'accepted')

  return (
    <Modal title={invoice ? `Correct ${invoice.invoiceNo}` : "Submit invoice"} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <DraftRecoveryNotice draft={draft} />
        {invoice && <div className="rounded border border-warning/30 p-3 text-sm"><p>{invoice.contractNo}</p><p className="mt-1 text-text-secondary">Returned: {invoice.remarks}</p></div>}
        {!invoice && <>
        <div>
          <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
            Contract
          </label>
          <select
            value={form.contractId}
            onChange={(event) => setForm({ ...form, contractId: event.target.value, deliveryId: '' })}
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          >
            <option value="">Select an active contract...</option>
            {contracts.map((contract) => (
              <option key={contract.id} value={contract.id}>
                {contract.contractNo} — {peso(contract.amount)}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
            Accepted delivery
          </label>
          <select
            value={form.deliveryId}
            disabled={!form.contractId}
            onChange={(event) => setForm({ ...form, deliveryId: event.target.value })}
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy disabled:bg-sidebar focus:border-navy focus:outline-none"
          >
            <option value="">Select a delivery...</option>
            {acceptedDeliveries.map((delivery) => (
              <option key={delivery.id} value={delivery.id}>
                {delivery.description?.slice(0, 60) ?? `Delivery #${delivery.id}`}
              </option>
            ))}
          </select>
          {form.contractId && acceptedDeliveries.length === 0 && (
            <p className="mt-1 text-xs text-warning">
              No accepted deliveries on this contract yet — acceptance is what unlocks invoicing.
            </p>
          )}
        </div>

        </>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              Amount (₱)
            </label>
            <input
              type="number"
              step="0.01"
              value={form.amount}
              onChange={(event) => setForm({ ...form, amount: event.target.value })}
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
              Your invoice ref.
            </label>
            <OptionalWorkflowInput
              type="text"
              value={form.supplierInvoiceRef}
              onChange={(event) => setForm({ ...form, supplierInvoiceRef: event.target.value })}
              className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
            />
          </div>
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
            disabled={saving || !form.contractId || !form.deliveryId || !form.amount}
            onClick={async () => {
              if (saving) return
              setError('')
              setSaving(true)
              try {
                const payload = {
                  contractId: Number(form.contractId),
                  deliveryId: Number(form.deliveryId),
                  amount: Number(form.amount),
                  supplierInvoiceRef: form.supplierInvoiceRef,
                }
                if (invoice) await financeApi.resubmitInvoice(invoice.id, payload)
                else await financeApi.submitInvoice(payload)
                draft.clearDraft()
                onSubmitted()
                onClose()
              } catch (err) {
                setError(err.response?.data?.message ?? 'Could not submit the invoice.')
              } finally {
                setSaving(false)
              }
            }}
            className="rounded-sm bg-accent px-4 py-2 text-[11px] font-medium tracking-[0.03em] text-accent-fg disabled:opacity-60"
          >
            {saving ? 'SUBMITTING...' : invoice ? 'RESUBMIT INVOICE' : 'SUBMIT INVOICE'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

function ReleasePaymentForm({ invoice, onClose, onReleased }) {
  const [method, setMethod] = useState('LDDAP-ADA')
  const [reference, setReference] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  return <Modal title={`Release payment - ${invoice.invoiceNo}`} onClose={onClose}>
    <form className="space-y-4" onSubmit={async event => {
      event.preventDefault()
      if (saving) return
      setSaving(true); setError('')
      try { await financeApi.releasePayment(invoice.payment.id, { method, reference }); onReleased(); onClose() }
      catch (err) { setError(err.response?.data?.message ?? 'Could not release the payment.') }
      finally { setSaving(false) }
    }}>
      <label className="block text-sm">Payment method<OptionalWorkflowInput value={method} maxLength={255} onChange={event => setMethod(event.target.value)} className="mt-1 w-full rounded border border-border-muted bg-surface p-2" /></label>
      <label className="block text-sm">Payment reference<OptionalWorkflowInput value={reference} maxLength={255} onChange={event => setReference(event.target.value)} className="mt-1 w-full rounded border border-border-muted bg-surface p-2" /></label>
      {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      <div className="flex justify-end gap-2"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving}>{saving ? 'Releasing...' : 'Release payment'}</Button></div>
    </form>
  </Modal>
}

export default function Invoices() {
  const { fiscalYear } = useActionQueue()
  const permissions = usePermissions()
  const [submitting, setSubmitting] = useState(false)
  const [returning, setReturning] = useState(null)
  const [correcting, setCorrecting] = useState(null)
  const [releasing, setReleasing] = useState(null)
  const [busy, setBusy] = useState(false)
  const [remarks, setRemarks] = useState('')
  const [actionError, setActionError] = useState('')

  const run = async (fn) => {
    if (busy) return false
    setBusy(true)
    setActionError('')
    try {
      await fn()
      refresh()
      return true
    } catch (err) {
      setActionError(err.response?.data?.message ?? 'That action could not be completed.')
      return false
    } finally { setBusy(false) }
  }

  // Certification and release are separate permissions held by separate
  // officers, so the two actions are gated separately. An Accountant sees
  // "Certify" and no release button; a Treasurer sees the reverse.
  const canCertify = permissions.has('payment.certify')
  const [claim,setClaim]=useState(null)
  const [voucher, setVoucher] = useState(null)
  const canRelease = permissions.has('payment.release')
  const canProcess = canCertify || canRelease
  const isSupplier = permissions.has('delivery.submitInvoice')

  const table = useServerTable(financeApi.fetchInvoices, {
    urlKey: 'invoices',
    baseParams: { fiscalYear },
    filters: [
      {
        key: 'status',
        label: 'All statuses',
        options: ['submitted', 'certified', 'returned', 'paid', 'cancelled'],
      },
      {
        key: 'paymentStatus',
        label: 'Disbursement',
        options: [
          { value: 'released', label: 'Released' },
          { value: 'prepared', label: 'Voucher prepared' },
          { value: 'none', label: 'No voucher yet' },
        ],
      },
    ],
  })
  const { pageRows, paginationProps, refresh } = table

  return (
    <DashboardPage>
      <PageHeader
        title={canProcess ? 'Invoice & Payment Processing' : 'My Invoices'}
        subtitle="Accounting certifies and prepares the voucher; Treasury releases the payment."
        actions={
          isSupplier && (
            <Button icon={Plus} onClick={() => setSubmitting(true)}>
              SUBMIT INVOICE
            </Button>
          )
        }
      />

      <WorkspaceFiscalYear />
      {canProcess && (
        <div className="flex items-start gap-3 rounded-lg border border-border-muted bg-chip/40 p-4">
          <ShieldAlert size={16} className="mt-0.5 shrink-0 text-navy" />
          <p className="text-[13px] text-text-secondary">
            {canCertify
              ? 'You may certify claims and prepare disbursement vouchers. Releasing the funds is the Treasurer’s act — a voucher you prepared cannot be released by you.'
              : 'You may release funds against vouchers the Accountant has certified. A voucher you prepared yourself cannot be released by you.'}
          </p>
        </div>
      )}

      {actionError && (
        <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {actionError}
        </p>
      )}

      <Card title="Invoices" icon={Receipt} bodyClassName="">
        <div className="border-b border-border-muted p-4">
          <TableToolbar
            {...table.toolbarProps}
            searchPlaceholder="Search invoice, contract, supplier or voucher…"
          />
        </div>
        {table.loading ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">Loading invoices…</p>
        ) : table.failed ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] text-danger">Could not load invoices.</p>
            <Button className="mt-3" size="sm" variant="secondary" onClick={refresh}>Try again</Button>
          </div>
        ) : table.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">
            {table.isDirty ? 'No invoices match your search or filters.' : 'No invoices yet.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('invoiceNo')}>Invoice</SortableTh>
                  <Th>Contract</Th>
                  <Th>Supplier</Th>
                  <SortableTh {...table.sortProps('amount')}>Amount</SortableTh>
                  <Th>Disbursement</Th>
                  <SortableTh {...table.sortProps('status')}>Status</SortableTh>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((invoice) => (
                  <tr key={invoice.id} className="border-t border-border-muted">
                    <td className="px-4 py-3 font-mono text-xs text-navy">
                      {invoice.invoiceNo}
                      {invoice.remarks && <p className="mt-1 text-xs text-danger">{invoice.remarks}</p>}
                    </td>
                    <td className="px-4 py-3 text-[13px] text-text-secondary">{invoice.contractNo}</td>
                    <td className="px-4 py-3 text-[13px] text-text-secondary">{invoice.vendorName ?? (invoice.supplierMismatch ? 'Supplier discrepancy' : 'Unavailable')}
                      {invoice.historicalDemonstration && <p className="text-xs text-text-faint">Historical demonstration</p>}
                    </td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap text-navy">
                      {peso(invoice.amount)}
                    </td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap">
                      {invoice.payment ? (
                        <>
                          <span className="font-mono text-xs text-navy">{invoice.payment.disbursementNo}</span>
                          <p className="mt-0.5 text-[11px] text-text-faint">
                            {invoice.payment.status === 'released'
                              ? `released by ${invoice.payment.releasedByName}`
                              : `prepared by ${invoice.payment.preparedByName}`}
                          </p>
                        </>
                      ) : (
                        <span className="text-text-faint">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={INVOICE_STATUS_TONES[invoice.status]}>{invoice.status}</Badge>
                      <NextInline next={invoiceNext(invoice)} />
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex w-max items-center gap-2">
                        {isSupplier && invoice.status === 'returned' && (
                          <button type="button" onClick={() => setCorrecting(invoice)} className="text-[11px] font-medium text-accent hover:underline">CORRECT AND RESUBMIT</button>
                        )}
                        {canCertify && invoice.status === 'submitted' && (
                          <>
                            <Button
                              size="table"
                              variant="success"
                              disabled={busy}
                              onClick={() => invoice.directPrId?setClaim(invoice):run(() => financeApi.certifyInvoice(invoice.id, 'certify'))}
                            >
                              Certify
                            </Button>
                            <Button
                              size="table"
                              variant="warning"
                              disabled={busy}
                              onClick={() => setReturning(invoice)}
                            >
                              Return
                            </Button>
                          </>
                        )}
                        {invoice.payment?.status === 'prepared' && !invoice.payment.voucherApprovedAt && (
                          permissions.has('payment.approveVoucher') ? <Button size="table" onClick={() => setVoucher(invoice.payment)}>Review voucher</Button> : <span>Awaiting voucher approval</span>
                        )}
                        {canRelease && invoice.payment?.voucherApprovedAt && invoice.payment?.status === 'prepared' && (
                          <Button
                            size="table"
                            variant="success"
                            icon={Banknote}
                            disabled={busy}
                            onClick={() => setReleasing(invoice)}
                          >
                            Release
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
        <Pagination {...paginationProps} label="invoices" />
      </Card>

      {correcting && <SubmitInvoiceModal invoice={correcting} onClose={() => setCorrecting(null)} onSubmitted={refresh} />}
      {voucher && <VoucherReview voucher={voucher} onClose={() => setVoucher(null)} refresh={refresh} />}
      {releasing && <ReleasePaymentForm invoice={releasing} onClose={() => setReleasing(null)} onReleased={refresh} />}
      {submitting && <SubmitInvoiceModal onClose={() => setSubmitting(false)} onSubmitted={refresh} />}

      {returning && (
        <Modal title={`Return ${returning.invoiceNo}`} onClose={() => setReturning(null)}>
          <p className="mb-3 text-sm text-text-secondary">Remarks are required and go back to the supplier.</p>
          <textarea
            rows={3}
            value={remarks}
            onChange={(event) => setRemarks(event.target.value)}
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
          />
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button className="w-full sm:w-auto" variant="secondary" onClick={() => setReturning(null)}>
              CANCEL
            </Button>
            <button
              type="button"
              disabled={busy || !remarks.trim()}
              onClick={async () => {
                if (await run(() => financeApi.certifyInvoice(returning.id, 'return', remarks))) {
                  setReturning(null)
                  setRemarks('')
                }
              }}
              className="min-h-11 w-full rounded-sm bg-danger px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-white sm:w-auto"
            >
              {busy ? 'RETURNING?' : 'RETURN INVOICE'}
            </button>
          </div>
        </Modal>
      )}
      {claim && <Modal title={'Direct Acquisition / '+claim.contractNo} onClose={()=>setClaim(null)}>
        <form className="space-y-3 text-sm" onSubmit={async e=>{
          e.preventDefault()
          const details=Object.fromEntries(new FormData(e.currentTarget))
          if(await run(()=>financeApi.certifyInvoice(claim.id,'certify',null,details))) setClaim(null)
        }}>
          <p>{claim.directClaim.supplier} / {claim.directClaim.receiptNo} / PHP {claim.amount}</p>
          <p>Payee: {claim.directClaim.payee} / {claim.directClaim.method}</p>
          <p>Authority: {claim.directClaim.reference} / Acceptance: {claim.directClaim.acceptance}</p>
          <ProcurementFiles entityRef="prPacket" entityId={claim.directPrId} slots={{directReceipt:'Proof of purchase'}} />
          <p>Record the accounting assessment. Enter zero where a deduction does not apply.</p>
          {Object.entries({ewtAmount:'Expanded withholding tax',vatWithheldAmount:'VAT withheld',otherDeductions:'Other deductions',basis:'Assessment reference'}).map(([key,label])=>
            <label key={key} className="block text-xs">{label}<input className="mt-1 block w-full rounded border bg-surface p-2" required type={key==='basis'?'text':'number'} name={key} min="0" step="0.01"/></label>)}
          {actionError && <p role="alert" className="text-danger">{actionError}</p>}
          <Button disabled={busy} type="submit">Certify and prepare voucher</Button>
        </form>
      </Modal>}
    </DashboardPage>
  )
}

function VoucherReview({ voucher, onClose, refresh }) {
  const [basis,setBasis] = useState('approved')
  const [error,setError] = useState('')
  const [saving,setSaving] = useState(false)
  const submit = async e => {
    e.preventDefault()
    setSaving(true)
    try {
      await financeApi.approveVoucher(voucher.id, Object.fromEntries(new FormData(e.currentTarget)))
      refresh()
      onClose()
    } catch (err) { setError(err.response?.data?.message ?? 'Unable to record approval.'); setSaving(false) }
  }
  return <Modal title={voucher.disbursementNo} onClose={onClose}>
    <form className="space-y-3 text-sm text-navy" onSubmit={submit}>
      <p>Check the signed records for this voucher. Enter filing references only. Gross PHP {voucher.grossAmount} ? Net PHP {voucher.amount}</p>
      <select aria-label="Approval basis" name="basis" className="w-full rounded border bg-surface p-2" value={basis} onChange={e => setBasis(e.target.value)}>
        <option value="approved">Local chief executive approval</option>
        <option value="recurring">Section 344 ? recurring administrative expense</option>
      </select>
      {Object.entries({departmentCertification:'Department head certification and approval',appropriation:'Budget certification',obligation:'Accounting obligation',funds:'Treasury funds certification',authority:'Signed approval or exception authority',...(basis === 'recurring' ? {exceptionReason:'Expense and grounds for the recurring exception'} : {})}).map(([key,label]) =>
        <label key={key} className="block">{label}<input name={key} required maxLength={255} className="block w-full rounded border bg-surface p-2" /></label>)}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={saving}>Confirm documented {basis === 'approved' ? 'approval' : 'exception'}</Button>
    </form>
  </Modal>
}
