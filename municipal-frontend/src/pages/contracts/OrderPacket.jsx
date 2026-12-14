import { useEffect, useState } from 'react'
import { apiClient } from '../../api/client'
import ProcurementFiles from '../../components/ui/ProcurementFiles'

const labels = {
  signedPr: 'Signed Purchase Request',
  canvass: 'Canvass forms and supplier distribution proofs',
  abstract: 'Certificate of Abstract / BAC Secretariat, department head and BAC Chair',
  awardAcceptance: 'Award acceptance certificate / Secretariat, department head, Chair and Mayor',
  award: 'Award documents',
  signedPo: 'Purchase order or contract / supplier and Mayor',
}

export default function OrderPacket({ contractId, delivery, packet: provided, received, setReceived }) {
  const [state, set] = useState({})
  useEffect(() => {
    if (provided !== undefined) return
    let live = true
    const route = delivery
      ? '/contracts/deliveries/' + delivery.id + '/tracking'
      : '/contracts/' + contractId + '/handover'
    apiClient
      .get(route)
      .then(({ data }) => {
        if (live) set({ packet: delivery ? data.handover : data })
      })
      .catch(() => {
        if (live) set({ error: true })
      })
    return () => {
      live = false
    }
  }, [contractId, delivery, provided])
  if (state.error) return <p role="alert">Unable to load BAC handover records.</p>
  const packet = provided === undefined ? state.packet : provided
  if (packet === undefined) return <p>Checking handover...</p>
  if (!packet) return delivery ? null : <p>This order predates the BAC intake checklist.</p>
  const showItems = delivery?.fulfillmentType === 'goods'
  return (
    <section className="my-4 space-y-3 rounded-md border border-border-muted p-3 text-sm text-navy">
      <h3 className="font-semibold">BAC handover to GSO / {packet.prNumber}</h3>
      <p className="text-xs">
        BAC check {packet.check}.{' '}
        {delivery
          ? 'Check signed copies before acceptance.'
          : 'Upload a signed copy for each entry. Combine the canvass forms into one file.'}
      </p>
      <ProcurementFiles
        entityRef="orderPacket"
        entityId={packet.contractId}
        writable={!delivery}
        slots={Object.fromEntries(packet.required.map((key) => [key, labels[key]]))}
      />
      {showItems && (
        <>
          <h4 className="font-medium">Delivery evidence by PR item</h4>
          {setReceived && (
            <p>Enter quantities in this batch only. Use a separate JPEG or PNG photo for each item received.</p>
          )}
          {packet.items.map((item) => (
            <div key={item.id}>
              {setReceived ? (
                <label className="text-xs">
                  Received in this batch / {item.description} / ordered {item.quantity} {item.unit}
                  <input
                    aria-label={'Received ' + item.description}
                    type="number"
                    step="0.01"
                    min="0"
                    max={item.quantity}
                    className="my-1 block w-full rounded border bg-surface p-2"
                    value={received[item.id] ?? ''}
                    onChange={(e) => setReceived({ ...received, [item.id]: e.target.value })}
                  />
                </label>
              ) : (
                <p>
                  Received:{' '}
                  {delivery.stockReceipt?.handover?.lines?.find((l) => l.itemId === item.id)?.quantity ?? 0}{' '}
                  {item.unit}
                </p>
              )}
            </div>
          ))}
          <ProcurementFiles
            entityRef="gsoPhoto"
            entityId={delivery.id}
            writable={Boolean(setReceived)}
            slots={Object.fromEntries(
              packet.items
                .filter(
                  (i) => setReceived || delivery.stockReceipt?.handover?.lines?.some((l) => l.itemId === i.id)
                )
                .map((i) => ['item-' + i.id, i.description])
            )}
          />
        </>
      )}
    </section>
  )
}
