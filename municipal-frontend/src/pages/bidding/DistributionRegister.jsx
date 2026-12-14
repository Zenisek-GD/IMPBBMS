import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '../../api/client'
import Modal from '../../components/ui/Modal'
import Button from '../../components/ui/Button'
import { usePermissions } from '../../context/usePermissions'

const field = 'block w-full rounded border border-border-muted bg-surface p-2'
const when = (value) =>
  value ? new Date(value).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : 'No record'
export default function DistributionRegister({ rfq, onClose }) {
  const permissions = usePermissions()
  const svp = rfq.modeKey === 'smallValueProcurement'
  const [channel, setChannel] = useState(svp ? 'invitation' : 'philgeps')
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const base = `/bidding/rfqs/${rfq.id}/evidence`
  const reload = useCallback(async () => setData((await apiClient.get(base)).data), [base])
  useEffect(() => {
    apiClient
      .get(base)
      .then((res) => setData(res.data))
      .catch(() => setError('Could not load posting records.'))
  }, [base])
  const save = async (event, row) => {
    event.preventDefault()
    const form = event.currentTarget
    const body = Object.fromEntries(new FormData(form))
    const path = row ? `${base}/${row.id}/review` : base
    if (row) body.status = event.nativeEvent.submitter.value
    else {
      body.channel = channel
      body.eventAt += '+08:00'
    }
    setError('')
    setSaving(true)
    try {
      await apiClient.post(path, body)
      form.reset()
      await reload()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not record evidence.')
    } finally {
      setSaving(false)
    }
  }
  return (
    <Modal title={`Posting and distribution ? ${rfq.referenceNo}`} onClose={onClose}>
      <div className="space-y-3 text-sm text-navy">
        <p>
          Internal publication ? {when(data?.internalAt)}
          <br />
          Linked public announcement ? {when(data?.portalAt)}
        </p>
        <p>
          Record completed actions in Manila time. This register does not send invitations or publish to PhilGEPS.
        </p>
        {data?.deadline && <p>Latest posting date ? {data.deadline}</p>}
        {data?.issues.map((issue) => (
          <p key={issue} className="font-semibold">
            {issue}
          </p>
        ))}
        {svp && <p>One quotation permits evaluation. Technical review and award approval still apply.</p>}
        {error && <p role="alert">{error}</p>}
        {data && permissions.has('bidding.publish') && ['published', 'closed'].includes(rfq.status) && (
          <form onSubmit={(e) => save(e)} className="grid gap-2 sm:grid-cols-2">
            <label>
              Channel
              <select className={field} value={channel} onChange={(e) => setChannel(e.target.value)}>
                {svp && <option value="invitation">RFQ invitation</option>}
                <option value="philgeps">PhilGEPS</option>
                <option value="premises">Physical posting</option>
              </select>
            </label>
            <label>
              Actual time
              <input className={field} type="datetime-local" name="eventAt" step="1" required />
            </label>
            {channel === 'invitation' && (
              <>
                <label>
                  Qualified supplier
                  <select className={field} name="vendorId" required>
                    <option value="">Select supplier</option>
                    {data.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.businessName}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Sending method
                  <input className={field} name="method" required />
                </label>
              </>
            )}
            <label>
              Reference number
              <input className={field} name="reference" required />
            </label>
            <label>
              Proof ? filed copy or URL
              <input className={field} name="proof" required />
            </label>
            <Button type="submit" disabled={saving}>
              Record evidence
            </Button>
          </form>
        )}
        {data?.records.map((row) => (
          <div key={row.id} className="border-t pt-2">
            <strong>
              {row.channel} ? {row.recipient} {row.method} ? {row.status}
            </strong>
            <p>
              {when(row.eventAt)} ? {row.reference} ? {row.proof}
            </p>
            <p>
              Recorded by #{row.recordedById}{' '}
              {row.verifiedById && (
                <>
                  ? reviewed by #{row.verifiedById} ? {row.remarks}
                </>
              )}
            </p>
            {permissions.has('bidding.verifyPosting') && row.status === 'pending' && (
              <form className="flex gap-2" onSubmit={(e) => save(e, row)}>
                <input
                  required
                  name="remarks"
                  className={field}
                  aria-label="Review notes"
                  placeholder="Review notes"
                />
                <button disabled={saving} value="verified">
                  Verify
                </button>
                <button disabled={saving} value="rejected">
                  Reject
                </button>
              </form>
            )}
          </div>
        ))}
      </div>
    </Modal>
  )
}
