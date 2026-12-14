import OrderPacket from './OrderPacket'
import OptionalWorkflowInput from '../../components/ui/OptionalWorkflowInput'
import { useEffect, useState, useCallback } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Truck, CheckCircle2, XCircle } from 'lucide-react'
import * as contractsApi from '../../api/contracts'
import { DELIVERY_STATUS_TONES, FULFILLMENT_LABELS } from '../../api/contracts'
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
import { useTableControls } from '../../components/ui/useTableControls'
import DeliveryTracking from './DeliveryTracking'

function InspectModal({ delivery, onClose, onDecided }) {
  const [remarks, setRemarks] = useState('')
  const [received,setReceived]=useState({})
  const [stock,setStock] = useState({})
  const [note, setNote] = useState('')
  const [acceptedValue, setAcceptedValue] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const decide = async (result) => {
    setError('')
    setBusy(true)
    try {
      await contractsApi.inspectDelivery(delivery.id, {
        result,
        remarks,
        ...stock,receivedItems:received,
        acceptedQuantityNote: note,
        // Only meaningful on acceptance; caps what the supplier may invoice
        // against this delivery. Sent as null when left blank.
        acceptedValue: result === 'accepted' && acceptedValue !== '' ? Number(acceptedValue) : null,
      })
      onDecided()
      onClose()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not record the inspection.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`${delivery.fulfillmentType === 'services' ? 'Review service completion' : 'Inspect delivery'} — ${delivery.contractNo}`} onClose={onClose}>
      <OrderPacket delivery={delivery} received={received} setReceived={setReceived}/>
      <p className="mb-3 text-[13px] text-text-secondary">{delivery.description || 'No description given.'}</p>

      {delivery.fulfillmentType !== 'services' && <><label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
        Quantity accepted (note)
      </label>
      <OptionalWorkflowInput
        type="text"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="e.g. 40 of 40 units accepted"
        className="mb-3 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />
      {delivery.fulfillmentType === 'goods' && <fieldset className="mb-3 grid gap-2 sm:grid-cols-3">
        <legend className="mb-1 text-sm">GSO stock receipt ? where applicable</legend>
        {Object.entries({stockReference:'Stock card reference',stockUnit:'Unit',stockQuantity:'Received quantity'}).map(([key,label]) =>
          <input key={key} className="min-w-0 rounded border bg-surface p-2 text-sm" aria-label={label} placeholder={label}
            value={stock[key] ?? ''} onChange={e=>setStock({...stock,[key]:e.target.value})} />)}
      </fieldset>}</>}

      <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
        Accepted value (₱) — caps what may be invoiced for this delivery
      </label>
      <input
        type="number"
        min="0"
        step="0.01"
        value={acceptedValue}
        onChange={(event) => setAcceptedValue(event.target.value)}
        placeholder={delivery.isPartial ? 'Required for this partial report' : 'Leave blank to fall back to the contract ceiling'}
        className="mb-3 w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />

      <label className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary">
        Remarks (required to reject)
      </label>
      <textarea
        rows={3}
        value={remarks}
        onChange={(event) => setRemarks(event.target.value)}
        className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
      />

      {error && (
        <p role="alert" className="mt-3 rounded border border-danger/20 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error}
        </p>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          CANCEL
        </Button>
        <button
          type="button"
          disabled={busy}
          onClick={() => decide('rejected')}
          className="flex items-center gap-1 rounded-sm border border-danger/30 px-4 py-2 text-[11px] font-medium tracking-[0.03em] text-danger"
        >
          <XCircle size={12} /> REJECT
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => decide('accepted')}
          className="flex items-center gap-1 rounded-sm bg-accent px-4 py-2 text-[11px] font-medium tracking-[0.03em] text-accent-fg disabled:opacity-60"
        >
          <CheckCircle2 size={12} /> ACCEPT
        </button>
      </div>
    </Modal>
  )
}

export default function Deliveries() {
  const [params] = useSearchParams()
  const detailId = /^[1-9]\d*$/.test(params.get('delivery') || '') ? params.get('delivery') : null
  const permissions = usePermissions()
  const hasQueue = permissions.hasAny('delivery.report', 'contract.view', 'audit.viewAll')
  const canInspect = permissions.has('delivery.report')
  const [deliveries, setDeliveries] = useState([])
  const [inspecting, setInspecting] = useState(null)
  const [refreshToken, setRefreshToken] = useState(0)
  const [queueVersion, setQueueVersion] = useState(null)
  const [loadError, setLoadError] = useState('')

  const refresh = useCallback(() => setRefreshToken((token) => token + 1), [])

  useEffect(() => {
    if (!hasQueue || detailId) return undefined
    let cancelled = false
    contractsApi
      .fetchDeliveries()
      .then((data) => {
        if (!cancelled) { setDeliveries(data); setLoadError(''); setQueueVersion(refreshToken) }
      })
      .catch((issue) => {
        if (!cancelled) { setLoadError(issue.response?.data?.message || 'The Supply Office queue could not be loaded.'); setQueueVersion(refreshToken) }
      })
    return () => {
      cancelled = true
    }
  }, [detailId, hasQueue, refreshToken])

  const awaiting = deliveries.filter((delivery) => ['reported', 'underInspection'].includes(delivery.status)).length

  const table = useTableControls(deliveries, {
    searchKeys: ['contractNo', 'deliveryReference', 'vendorName', 'description', 'remarks'],
    filters: [
      { key: 'status', label: 'All statuses' },
      { key: 'fulfillmentType', label: 'All transaction types',
        options: Object.entries(FULFILLMENT_LABELS).map(([value, label]) => ({ value, label })) },
    ],
    accessors: { deliveredAt: (delivery) => delivery.deliveredAt ?? null },
  })
  const { pageRows, paginationProps } = table
  const inspection = inspecting && <InspectModal delivery={inspecting} onClose={() => setInspecting(null)} onDecided={refresh} />
  if (detailId) return (
    <>
      <DeliveryTracking key={detailId} id={detailId} revision={refreshToken} canInspect={canInspect} hasQueue={hasQueue} onInspect={setInspecting} />
      {inspection}
    </>
  )

  return (
    <DashboardPage>
      <PageHeader
        title="Supply Office"
        subtitle="Track reported deliveries and completed services through inspection, acceptance, and payment."
        actions={awaiting > 0 && <Badge tone="warning">{awaiting} awaiting inspection</Badge>}
      />

      <Card title="Transaction queue" icon={Truck} bodyClassName="">
        {!hasQueue ? <p className="p-4 text-sm text-text-secondary">Open a transaction from your contracts or notification to track it.</p>
          : queueVersion !== refreshToken ? <p role="status" className="p-4 text-sm text-text-secondary">Loading the Supply Office queue…</p>
          : loadError ? <div role="alert" className="p-4"><p className="mb-2 text-sm text-danger">{loadError}</p><Button variant="secondary" onClick={refresh}>Retry</Button></div>
          : <>
        {deliveries.length > 0 && (
          <div className="border-b border-border-muted p-4">
            <TableToolbar
              {...table.toolbarProps}
              searchPlaceholder="Search contract, supplier or description…"
            />
          </div>
        )}
        {table.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">
            {table.totalBeforeFilters === 0
              ? 'No delivery or service completion has been reported.'
              : 'No transactions match your search or filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('contractNo')}>Contract</SortableTh>
                  <SortableTh {...table.sortProps('vendorName')}>Supplier</SortableTh>
                  <SortableTh {...table.sortProps('description')}>Transaction</SortableTh>
                  <SortableTh {...table.sortProps('deliveredAt')}>Delivered or completed</SortableTh>
                  <Th>Stage and responsibility</Th>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((delivery) => (
                  <tr key={delivery.id} className="border-t border-border-muted">
                    <td className="px-4 py-3 font-mono text-xs text-navy">{delivery.contractNo}</td>
                    <td className="px-4 py-3 text-[13px] text-text-secondary">{delivery.vendorName}</td>
                    <td className="px-4 py-3 text-[13px] text-navy">
                      <p className="font-semibold">{delivery.deliveryReference || `Record #${delivery.id}`}</p>
                      <p className="text-xs text-text-secondary">{FULFILLMENT_LABELS[delivery.fulfillmentType] || 'Goods or services (unclassified)'}{delivery.isPartial ? ' · Partial' : ''}</p>
                      {delivery.description && <p className="mt-1">{delivery.description}</p>}
                      {delivery.remarks && (
                        <p className="mt-1 text-xs text-danger">Remarks: {delivery.remarks}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-[13px] whitespace-nowrap text-text-secondary">
                      {delivery.deliveredAt ? new Date(delivery.deliveredAt).toLocaleDateString() : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={delivery.stage?.overdue ? 'danger' : DELIVERY_STATUS_TONES[delivery.status]}>{delivery.stage?.label || delivery.status}</Badge>
                      {delivery.stage?.office && <p className="mt-1 text-xs text-text-secondary">{delivery.stage.office}</p>}
                      {delivery.stage?.assignedCount != null && <p className="mt-0.5 text-xs text-text-secondary">
                        {delivery.stage.assignedUser || (delivery.stage.assignedCount ? `${delivery.stage.assignedCount} eligible officers` : 'No eligible officer')}
                      </p>}
                      {delivery.stage?.hoursPending != null && <p className="mt-0.5 text-xs text-text-secondary">{delivery.stage.hoursPending} h pending</p>}
                      {delivery.stage?.overdue && <p className="mt-0.5 text-xs font-medium text-danger">{delivery.stage.hoursOverdue < 1 ? 'Under 1 hour' : `${delivery.stage.hoursOverdue} h`} overdue</p>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-2">
                      <Link className="text-sm font-medium text-accent hover:underline" to={`/deliveries?delivery=${delivery.id}`}>Track transaction</Link>
                      {canInspect && delivery.stage?.key === 'inspection' && (
                        <Button
                          size="table"
                          variant="info"
                          onClick={() => setInspecting(delivery)}
                        >
                          Inspect
                        </Button>
                      )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}</>}
        {hasQueue && queueVersion === refreshToken && !loadError && deliveries.length > 0 && <Pagination {...paginationProps} label="deliveries" />}
      </Card>

      {inspection}
    </DashboardPage>
  )
}
