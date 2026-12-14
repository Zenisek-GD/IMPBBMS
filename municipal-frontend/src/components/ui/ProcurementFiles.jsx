import { useEffect, useState } from 'react'
import DocumentSlot from './DocumentSlot'
import { fetchDocuments } from '../../api/documents'

export default function ProcurementFiles({ entityRef, entityId, slots, writable = false }) {
  const [state, set] = useState({})
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    fetchDocuments(entityRef, entityId)
      .then((files) => {
        if (live) set({ files })
      })
      .catch(() => {
        if (live) set({ error: true })
      })
    return () => {
      live = false
    }
  }, [entityId, entityRef, revision])
  if (state.error)
    return (
      <p role="alert" className="text-danger">
        Could not load the filed documents.
      </p>
    )
  if (!state.files) return <p>Checking attachments...</p>
  return (
    <div className="space-y-3">
      {Object.entries(slots).map(([docType, label]) => {
        const rows = state.files.filter((f) => f.docType === docType)
        return (
          <div key={docType} className="space-y-1 border-b border-border-muted pb-2 text-xs">
            <p className="font-medium text-navy">
              {label} {rows.length ? '(' + rows.length + ')' : ' / pending'}
            </p>
            {rows.map((existing) => (
              <DocumentSlot key={existing.id} {...{ existing, docType, label, entityRef, entityId }} disabled />
            ))}
            {writable && (
              <DocumentSlot
                {...{ entityRef, entityId, docType, label }}
                onChanged={() => refresh((n) => n + 1)}
              />
            )}
          </div>
        )
      })}
      {writable && (
        <p className="text-xs text-text-secondary">
          Filed copies are retained for audit. Add a corrected copy if needed.
        </p>
      )}
    </div>
  )
}
