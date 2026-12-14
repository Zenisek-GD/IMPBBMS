import OrderPacket from './OrderPacket'
import { useEffect, useState } from 'react'
import { ArrowLeft, ClipboardList, FileText, Truck } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { fetchDeliveryTracking, FULFILLMENT_LABELS } from '../../api/contracts'
import { downloadDocument, fetchDocuments, formatBytes } from '../../api/documents'
import { usePermissions } from '../../context/usePermissions'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Card from '../../components/ui/Card'
import DashboardPage from '../../components/ui/DashboardPage'
import DocumentSlot from '../../components/ui/DocumentSlot'
import PageHeader from '../../components/ui/PageHeader'

const dateTime = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
const displayDate = (value) => value ? dateTime.format(new Date(value)) : 'Unavailable'
const amount = (value) => value == null ? 'Unavailable' : `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`
const hoursLabel = (hours) => hours < 1 ? 'Under 1 hour' : `${hours.toLocaleString()} ${hours === 1 ? 'hour' : 'hours'}`

function DeliveryDocuments({ record }) {
  const [documents, setDocuments] = useState([])
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchDocuments('delivery', record.id).then((list) => {
      if (!cancelled) { setDocuments(list); setError('') }
    }).catch((issue) => {
      if (!cancelled) setError(issue.response?.data?.message || 'Supporting documents could not be loaded.')
    })
    return () => { cancelled = true }
  }, [revision, record.id])

  const type = record.fulfillmentType === 'services' ? 'serviceCompletionEvidence' : 'deliveryEvidence'
  const main = documents.find((document) => document.docType === type)
  const others = documents.filter((document) => document.id !== main?.id)
  return (
    <Card title="Supporting documents" icon={FileText}>
      {error && <p role="alert" className="mb-2 text-sm text-danger">{error}</p>}
      <p className="mb-2 text-sm text-text-secondary">
        {record.fulfillmentType === 'services' ? 'Service completion report or supporting certification' : 'Delivery receipt or other delivery evidence'}
      </p>
      {(main || record.canUploadDocuments) && (
        <DocumentSlot entityRef="delivery" entityId={record.id} docType={type} existing={main}
          disabled={!record.canUploadDocuments} label="Delivery or completion evidence" onChanged={() => setRevision((value) => value + 1)} />
      )}
      {!main && !others.length && !record.canUploadDocuments && <p className="text-sm text-text-secondary">No supporting documents are attached.</p>}
      {others.length > 0 && (
        <ul className="mt-3 divide-y divide-border-muted">
          {others.map((document) => <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={document.id}>
            <span>{document.filename} · {formatBytes(document.sizeBytes)}</span>
            <Button variant="secondary" size="sm" onClick={() => downloadDocument(document.id, document.filename).catch(() => setError('Could not download the document.'))}>Download</Button>
          </li>)}
        </ul>
      )}
    </Card>
  )
}

export default function DeliveryTracking({ id, canInspect, onInspect, revision, hasQueue }) {
  const permissions = usePermissions()
  const navigate = useNavigate()
  const [record, setRecord] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    fetchDeliveryTracking(id, controller.signal).then((detail) => {
      if (!controller.signal.aborted) { setRecord(detail); setError('') }
    }).catch((issue) => {
      if (!controller.signal.aborted) setError(issue.response?.data?.message || 'The transaction could not be loaded.')
    })
    return () => controller.abort()
  }, [id, revision, attempt])

  const stage = record?.stage
  const backLink = hasQueue ? ['/deliveries', 'Supply Office queue']
    : permissions.has('payment.view') ? ['/invoices', 'Invoices'] : ['/contracts', 'Contracts']
  return (
    <DashboardPage>
      <PageHeader title={record?.deliveryReference || `Transaction #${id}`} subtitle="Supply Office transaction tracking"
        actions={<Button variant="secondary" icon={ArrowLeft} onClick={() => navigate(backLink[0])}>{backLink[1]}</Button>} />
      {error && (
        <div role="alert" className="rounded-lg border border-danger/30 bg-surface p-4">
          <p className="mb-2 text-sm text-danger">{error}</p>
          <Button variant="secondary" size="sm" onClick={() => { setError(''); setAttempt((value) => value + 1) }}>Retry</Button>
        </div>
      )}
      {!record && !error && <p role="status" className="text-sm text-text-secondary">Loading transaction…</p>}
      {record && (
        <>
          <Card title="Current stage" icon={Truck} action={stage.overdue ? <Badge tone="danger">Overdue</Badge> : <Badge tone="info">{stage.label}</Badge>}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold text-navy">{stage.label}</h2>
                {stage.nextAction && <p className="mt-1 text-sm text-text-secondary">{stage.nextAction}</p>}
              </div>
              {canInspect && stage.key === 'inspection' && <Button onClick={() => onInspect(record)}>Record inspection</Button>}
            </div>
            <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {[
                ['Responsible office', stage.office],
                ['Assigned officer', stage.assignedUser || (stage.assignedCount == null ? null : stage.assignedCount === 0 ? 'No eligible officer in the assigned office' : `${stage.assignedCount} eligible officers`)],
                ['Stage started', displayDate(stage.startedAt)],
                ['Internal due date (Philippine time)', stage.dueAt ? displayDate(stage.dueAt) : null],
                ['Internal time limit', stage.timeLimitHours != null ? hoursLabel(stage.timeLimitHours) : null],
                ['Time pending', stage.hoursPending != null ? hoursLabel(stage.hoursPending) : null],
                ['Time overdue', stage.overdue ? hoursLabel(stage.hoursOverdue) : null],
                ['Transaction type', FULFILLMENT_LABELS[record.fulfillmentType] || 'Goods or services (unclassified)'],
                ['Report coverage', record.isPartial == null ? 'Unavailable' : record.isPartial ? 'Partial' : 'Full'],
                ['Contract', record.contractNo],
                ['Procurement reference', record.procurementReference],
                ['Notice of Award', record.awardReference],
                ['Accepted value', record.acceptedValue == null ? null : amount(record.acceptedValue)],
              ].filter(([, value]) => value != null).map(([label, value]) => (
                <div key={label}><dt className="text-xs text-text-secondary">{label}</dt><dd className="mt-0.5 font-medium text-navy">{value}</dd></div>
              ))}
            </dl>
            {stage.missingStart && <p className="mt-3 text-sm text-warning">No reliable start time is recorded for this stage. An overdue status cannot be calculated.</p>}
            {record.description && <p className="mt-3 text-sm whitespace-pre-wrap text-text-secondary">{record.description}</p>}
            {record.stockReceipt?.reference && <p className="mt-2 text-sm text-text-secondary">Stock card {record.stockReceipt.reference} ? {record.stockReceipt.quantity} {record.stockReceipt.unit}</p>}
            {record.acceptedQuantityNote && <p className="mt-2 text-sm text-text-secondary">Accepted quantities: {record.acceptedQuantityNote}</p>}
            {record.remarks && <p className="mt-2 text-sm text-text-secondary">Inspection remarks: {record.remarks}</p>}
            {record.alertStates?.length > 0 && <p className="mt-3 text-xs text-text-secondary">Overdue email records: {record.alertStates.map(({ state, count }) => `${count} ${state}`).join(' · ')}</p>}
            <div className="mt-3 flex flex-wrap gap-4 text-sm">
              {permissions.hasAny('contract.view', 'contract.viewPublished', 'delivery.submitInvoice') && <Link to={`/contracts?contract=${record.contractId}`} className="font-medium text-accent hover:underline">Open source contract</Link>}
              {record.invoiceId && permissions.hasAny('payment.view', 'delivery.submitInvoice') && <Link to="/invoices" className="font-medium text-accent hover:underline">Open invoices</Link>}
            </div>
          </Card>
          <Card title="Workflow timeline" icon={ClipboardList}>
            {record.historyIncomplete && <p className="mb-3 rounded-md bg-sidebar p-3 text-sm text-text-secondary">Older history is incomplete. Only recorded events and dates are shown.</p>}
            {record.lastAction && <p className="mb-3 text-sm text-text-secondary">Last recorded action: {record.lastAction.label}</p>}
            <ol className="ml-1 border-l border-border-strong pl-4">
              {record.timeline.map((event) => (
                <li key={event.id} className="relative pb-4 last:pb-0 before:absolute before:top-1.5 before:-left-[1.28rem] before:size-2 before:rounded-full before:bg-accent">
                  <p className="text-sm font-semibold text-navy">{event.label}</p>
                  <p className="text-xs text-text-secondary">{displayDate(event.timestamp)} · {event.actorName || (event.actorId ? `Officer #${event.actorId}` : 'Actor unavailable')}</p>
                  {event.remarks && <p className="mt-1 text-sm text-text-secondary">{event.remarks}</p>}
                </li>
              ))}
            </ol>
          </Card>
          {record.handover && <OrderPacket delivery={record} packet={record.handover} />}
          {record.canReadDocuments && <DeliveryDocuments key={record.id} record={record} />}
        </>
      )}
    </DashboardPage>
  )
}
