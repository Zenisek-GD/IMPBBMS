import { useCallback, useEffect, useState } from 'react'
import { apiClient } from '../../api/client'
import { usePermissions } from '../../context/usePermissions'
import Button from '../../components/ui/Button'

const base = '/market-scoping/prices'
const input = 'block w-full rounded border border-border-muted bg-surface p-2 text-sm text-navy'
const labels = {
  code: 'Item code',
  name: 'Item name',
  category: 'Category',
  subcategory: 'Subcategory (optional)',
  specifications: 'Technical specifications',
  unit: 'Unit',
  unitPrice: 'VAT-inclusive unit price (PHP)',
  source: 'Price source',
  effective: 'Effective',
  validUntil: 'Valid through',
  evidence: 'Supporting file reference',
}
const fields = Object.keys(labels)
const clean = (value) =>
  String(value ?? '')
    .replace(/[\t\r\n]/g, ' ')
    .replace(/^(\s*[=+@-])/, "'$1")

export default function PriceIndex({ items, onUse }) {
  const permissions = usePermissions()
  const manage = !onUse && permissions.has('priceIndex.manage')
  const verify = !onUse && permissions.has('priceIndex.verify')
  const [rows, setRows] = useState([])
  const [query, setQuery] = useState('')
  const [status, setStatus] = useState('')
  const [message, setMessage] = useState('')
  const [editing, setEditing] = useState(null)
  const [item, setItem] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const history = manage || verify
  const reload = useCallback(async () => {
    const response = await apiClient.get(base, { params: { history: history ? 1 : 0 } })
    setRows(response.data)
  }, [history])
  useEffect(() => {
    if (open)
      apiClient
        .get(base, { params: { history: history ? 1 : 0 } })
        .then((res) => setRows(res.data))
        .catch(() => setMessage('Unable to load reference prices.'))
  }, [history, open])
  const run = async (action) => {
    setBusy(true)
    setMessage('')
    try {
      await action()
      await reload()
      setEditing(null)
      setMessage(onUse ? 'Reference added to the study.' : 'Index updated.')
    } catch (err) {
      setMessage(err.response?.data?.message ?? err.message)
    } finally {
      setBusy(false)
    }
  }
  const filtered = rows.filter(
    (r) =>
      (!status || r.status === status) &&
      fields.some((key) => String(r[key]).toLowerCase().includes(query.toLowerCase()))
  )
  const download = () => {
    const data = [
      fields.join('\t'),
      ...filtered.map((row) => fields.map((key) => clean(row[key])).join('\t')),
    ].join('\r\n')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob(['\uFEFF', data], { type: 'text/tab-separated-values;charset=utf-8' })
    )
    link.download = 'BAC-price-index.tsv'
    link.click()
    URL.revokeObjectURL(link.href)
  }
  return (
    <details
      className="my-4 rounded border border-border-muted p-3 text-sm text-navy"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary className="cursor-pointer font-semibold">
        {onUse ? 'Use a verified BAC price' : 'BAC Price Index'}
      </summary>
      <p className="my-2 text-text-secondary">
        Compare unit, specifications, tax and delivery terms. A reference price supports the checklist and does
        not replace it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          aria-label="Search prices"
          placeholder="Search item, category or source"
          className={input + ' sm:max-w-xs'}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {history && (
          <select
            aria-label="Filter by review"
            className={input + ' sm:max-w-40'}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">All revisions</option>
            {['pending', 'verified', 'rejected'].map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {onUse && (
          <select
            aria-label="Saved requirement"
            className={input + ' sm:max-w-xs'}
            value={item}
            onChange={(e) => setItem(e.target.value)}
          >
            <option value="">Select a saved requirement</option>
            {items
              .filter((i) => i.id)
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.itemName} ? {i.unit}
                </option>
              ))}
          </select>
        )}
        {!onUse && (
          <Button type="button" variant="secondary" onClick={download}>
            Export Excel TSV
          </Button>
        )}
        {manage && (
          <Button type="button" onClick={() => setEditing({})}>
            Add price
          </Button>
        )}
        {manage && (
          <label>
            Import Excel TSV (up to 100 rows)
            <input
              type="file"
              accept=".tsv,.txt"
              className={input}
              onChange={(e) => {
                const file = e.target.files[0]
                e.target.value = ''
                if (file)
                  run(async () => {
                    const [head, ...lines] = (await file.text()).trim().split(/\r?\n/)
                    if (head !== fields.join('\t'))
                      throw Error('Use the exported tab-separated column headers and YYYY-MM-DD dates.')
                    const batch = lines.map((line) => {
                      const values = line.split('\t')
                      if (values.length !== fields.length) throw Error('Check the number of columns.')
                      return Object.fromEntries(fields.map((key, i) => [key, values[i]]))
                    })
                    await apiClient.post(base, { rows: batch })
                  })
              }}
            />
          </label>
        )}
      </div>
      {editing && (
        <form
          key={editing.id ?? 'new'}
          className="my-3 grid gap-2 sm:grid-cols-3"
          onSubmit={(e) => {
            e.preventDefault()
            const data = Object.fromEntries(new FormData(e.currentTarget))
            run(() => apiClient.post(base, data))
          }}
        >
          {fields.map((key) => (
            <label key={key}>
              {labels[key]}
              <input
                className={input}
                type={['effective', 'validUntil'].includes(key) ? 'date' : 'text'}
                name={key}
                required={key !== 'subcategory'}
                defaultValue={editing[key] ?? ''}
              />
            </label>
          ))}
          <Button type="submit" disabled={busy}>
            Submit for verification
          </Button>
          <button type="button" onClick={() => setEditing(null)}>
            Cancel
          </button>
        </form>
      )}
      {message && (
        <p role="status" className="my-2 font-medium">
          {message}
        </p>
      )}
      <div className="mt-3 max-h-96 overflow-auto">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              {['Item and revision', 'PHP per unit', 'Source and validity', 'Review', 'Action'].map((x) => (
                <th className="p-2" key={x}>
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((r) => (
              <tr className="border-t border-border-muted" key={r.id}>
                <td className="p-2">
                  <strong>
                    {r.code} ? r{r.revision} ? {r.name}
                  </strong>
                  <br />
                  {r.category} {r.subcategory}
                  <br />
                  {r.specifications}
                </td>
                <td className="p-2">
                  {r.unitPrice} / {r.unit}
                </td>
                <td className="p-2">
                  {r.source} ? {r.evidence}
                  <br />
                  {r.effective} ? {r.validUntil}
                </td>
                <td className="p-2">
                  {r.status}
                  {history && (
                    <>
                      {' '}
                      ? maker #{r.createdById}
                      {r.reviewedById && (
                        <>
                          {' '}
                          ? reviewer #{r.reviewedById} ? {r.remarks}
                        </>
                      )}
                    </>
                  )}
                </td>
                <td className="p-2">
                  {onUse && (
                    <Button type="button" disabled={!item || busy} onClick={() => run(() => onUse(r.id, item))}>
                      Use price
                    </Button>
                  )}
                  {manage && (
                    <button type="button" className="text-accent" onClick={() => setEditing(r)}>
                      Revise
                    </button>
                  )}
                  {verify && r.status === 'pending' && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        const remarks = e.currentTarget.elements.remarks.value
                        const decision = e.nativeEvent.submitter.value
                        run(() => apiClient.post(`${base}/${r.id}/review`, { status: decision, remarks }))
                      }}
                    >
                      <input
                        required
                        name="remarks"
                        aria-label="Review notes"
                        placeholder="Review notes"
                        className={input}
                      />
                      <button disabled={busy} value="verified" className="mr-3 text-accent">
                        Verify
                      </button>
                      <button disabled={busy} value="rejected">
                        Reject
                      </button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!filtered.length && <p>No matching prices. Use other documented market sources.</p>}
      </div>
    </details>
  )
}
