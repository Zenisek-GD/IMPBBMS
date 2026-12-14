import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { apiClient } from '../../api/client'
import Button from '../../components/ui/Button'
import ProcurementFiles from '../../components/ui/ProcurementFiles'

const field =
  'mt-1 block min-h-10 w-full rounded border border-border-muted bg-surface px-3 py-2 text-sm text-navy'
const section = 'space-y-3 rounded-md border border-border-muted p-4 text-sm text-navy'
const due = (r) => r.prDue || new Date(Date.parse(r.deadline) - 14 * 86400000).toISOString().slice(0, 10)

export function PeriodSelect({ calendar, plannedDate, setPlannedDate }) {
  const [today] = useState(() => new Date(Date.now() + 28800000).toISOString().slice(0, 10))
  return (
    <div className="my-3 space-y-2 text-sm">
      <label>
        PPMP period / {calendar.supplyType}
        <select
          className={field}
          aria-label="PPMP procurement date"
          value={plannedDate}
          onChange={(e) => setPlannedDate(e.target.value)}
        >
          <option value="">Select procurement date</option>
          {calendar.periods.map((r) => (
            <option key={r.deadline} value={r.deadline} disabled={today > due(r)}>
              {r.deadline} / PHP {Number(r.amount).toLocaleString()} / PR due {due(r)}{' '}
              {today > due(r) ? '(closed)' : ''}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-text-secondary">
        The PR goes to BAC first. Its verified Market Scoping copy follows automatically.
      </p>
      {calendar.attachments && <p>Save a draft, then open its details to attach {calendar.attachments}.</p>}
    </div>
  )
}

export function BrandField({ value, set }) {
  return (
    <div className="mt-3 space-y-2 text-xs">
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!!value}
          onChange={(e) => set(e.target.checked ? { unit: '', basis: 'compatibility', reason: '' } : null)}
        />
        Technical exception for a brand reference
      </label>
      {value ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            Existing unit or model
            <input
              className={field}
              value={value.unit}
              onChange={(e) => set({ ...value, unit: e.target.value })}
            />
          </label>
          <label>
            Basis
            <select
              className={field}
              value={value.basis}
              onChange={(e) => set({ ...value, basis: e.target.value })}
            >
              {['compatibility', 'interoperability', 'servicing', 'maintenance', 'warranty'].map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
          <label className="sm:col-span-2">
            Technical justification
            <textarea
              className={field}
              maxLength={1000}
              value={value.reason}
              onChange={(e) => set({ ...value, reason: e.target.value })}
            />
          </label>
        </div>
      ) : (
        <p className="text-text-secondary">
          Use generic specifications. Document any necessary compatibility reference, including ink or cartridges.
        </p>
      )}
    </div>
  )
}

export function IntakePanel({ pr, permissions, done }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [data, setData] = useState({})
  const packet = pr.reviewPacket,
    calendar = pr.procurementSchedule,
    direct = pr.directPurchase
  const draft = ['draft', 'returned'].includes(pr.status)
  const check = packet && !packet.checked && pr.status === 'pendingDepartmentHeadEndorsement'
  const [officers, setOfficers] = useState([])
  const assign = Boolean(check && permissions.has('pr.review'))
  useEffect(() => {
    if (!assign) return
    let live = true
    apiClient
      .get('/purchase-requisitions/canvassers')
      .then(({ data }) => {
        if (live) setOfficers(data)
      })
      .catch(() => {
        if (live) setError('Could not load eligible canvassers.')
      })
    return () => {
      live = false
    }
  }, [assign])
  const canFile = direct?.stage === 'authorized' && permissions.has('pr.endorse')
  const additional = packet?.attachments || calendar?.attachments
  if (!packet && !calendar?.supplyType) return null
  const run = async (route, action) => {
    setBusy(true)
    setError('')
    try {
      await apiClient.post('/purchase-requisitions/' + pr.id + '/' + route, { ...data, ...action })
      done()
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to record this action.')
      setBusy(false)
    }
  }
  const input = (k, label, type = 'text') => (
    <label className="block text-xs">
      {label}
      <input
        type={type}
        className={field}
        maxLength={240}
        value={data[k] ?? ''}
        step={type === 'number' ? '0.01' : undefined}
        onChange={(e) => setData({ ...data, [k]: e.target.value })}
      />
    </label>
  )
  const select = (k, label, items) => (
    <label className="block text-xs">
      {label}
      <select className={field} value={data[k] ?? ''} onChange={(e) => setData({ ...data, [k]: e.target.value })}>
        <option value="">Select</option>
        {Object.entries(items).map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  )
  return (
    <section className={section}>
      <h3 className="font-semibold">PR documents and BAC review</h3>
      <p>
        Procurement {pr.plannedDate || 'date pending'} {packet && ' / PR cutoff ' + packet.prDue}
      </p>
      {packet?.scopingCopy && (
        <p>
          Market Scoping:{' '}
          {permissions.has('marketScoping.view') ? (
            <Link
              className="font-medium text-accent underline"
              to={'/market-scoping/' + packet.scopingCopy.studyId}
            >
              {packet.scopingCopy.referenceNo}
            </Link>
          ) : (
            packet.scopingCopy.referenceNo
          )}{' '}
          / version {packet.scopingCopy.version}
        </p>
      )}
      {additional && (
        <ProcurementFiles
          entityRef="prPacket"
          entityId={pr.id}
          writable={draft && permissions.has('pr.create')}
          slots={{ requirements: additional }}
        />
      )}
      {check && <p>Awaiting BAC pre-check before department endorsement.</p>}
      {check && permissions.has('pr.review') && (
        <>
          <p>Check the planned items, generic descriptions, any brand justification and all supporting files.</p>
          <label className="block text-xs">
            Designated canvasser if SVP applies
            <select
              className={field}
              value={data.canvasserId ?? ''}
              onChange={(e) => setData({ ...data, canvasserId: e.target.value })}
            >
              <option value="">Checking officer (if authorized)</option>
              {officers.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          {input('reference', 'Signed BAC check reference or reason for return')}
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => run('intake', { decision: 'check' })}>
              Confirm BAC check
            </Button>
            <Button disabled={busy} variant="secondary" onClick={() => run('intake', { decision: 'return' })}>
              Return to end user
            </Button>
          </div>
        </>
      )}
      {packet?.checked && (
        <p>
          BAC checked by {packet.checked.by} on {new Date(packet.checked.at).toLocaleDateString()} /{' '}
          {packet.checked.reference}
          {packet.checked.canvasser && ' / SVP canvasser: ' + packet.checked.canvasser}
        </p>
      )}
      {pr.status === 'approved' && pr.procurementModeKey === 'directAcquisition' && (
        <>
          <h3 className="border-t border-border-muted pt-3 font-semibold">Direct Acquisition</h3>
          {!direct && <p>Awaiting prior HoPE authorization. File the receipt here after purchase.</p>}
          {!direct && permissions.has('pr.approve') && (
            <>
              {input('supplier', 'Known and qualified supplier')}
              {select('channel', 'Source verification', {
                philgeps: 'PhilGEPS verification',
                ecommerce: 'E-commerce platform',
                offShelf: 'Off the shelf / immediately available',
              })}
              {input('verification', 'Eligibility, capability and price verification reference')}
              {select('method', 'Settlement route', {
                reimbursement: 'Reimbursement',
                pettyCash: 'Petty cash replenishment',
              })}
              {input('reference', 'HoPE authority reference')}
              <Button disabled={busy} onClick={() => run('direct', { action: 'authorize' })}>
                Record prior authorization
              </Button>
            </>
          )}
          {direct && (
            <>
              <p>
                {direct.supplier} / {direct.method === 'pettyCash' ? 'Petty cash' : 'Reimbursement'} /{' '}
                {direct.reference} / {direct.stage}
              </p>
              <p>{direct.verification}</p>
              {direct.invoiceNo && (
                <p>
                  {direct.invoiceNo} / PHP {direct.amount} / {direct.payee} {direct.voucher}
                </p>
              )}
              {direct.stage === 'authorized' && direct.returnReason && <p>Returned: {direct.returnReason}</p>}
              <ProcurementFiles
                entityRef="prPacket"
                entityId={pr.id}
                writable={canFile}
                slots={{ directReceipt: 'Invoice or acceptable proof of purchase' }}
              />
            </>
          )}
          {canFile && (
            <>
              {input('purchasedOn', 'Date purchased', 'date')}
              {input('receiptNo', 'Receipt or invoice number')}
              {input('amount', 'Gross amount (PHP)', 'number')}
              {input('payee', 'Claimant or petty cash custodian')}
              {input('acceptance', 'Receipt and acceptance certification reference')}
              <Button disabled={busy} onClick={() => run('direct', { action: 'claim' })}>
                Send claim to Accounting
              </Button>
            </>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </section>
  )
}
