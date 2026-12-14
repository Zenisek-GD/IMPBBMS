import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Download, Printer } from 'lucide-react'
import Modal from '../../components/ui/Modal'
import Button from '../../components/ui/Button'
import { fetchPrPrint, downloadPrPdf } from '../../api/purchaseRequisitions'

function previewHtml(preview) {
  const page = ['A4', 'Letter', 'Legal', 'A3', 'A5'].includes(preview.pageSize) ? preview.pageSize : 'A4'
  const layout = preview.landscape ? 'landscape' : 'portrait'
  const printStyle = `<style>
    @page { size: ${page} ${layout}; margin: 16mm 16mm 20mm; }
    @media screen {
      html { background: #e7ebef; color-scheme: light; padding: 12px; }
      body { max-width: ${preview.landscape ? '297mm' : '210mm'}; min-width: 640px; padding: 16mm; margin: 0 auto; box-shadow: 0 1px 6px #0002; }
    }
  </style>`
  return preview.html.replace('</head>', printStyle + '</head>')
}

export default function PrPrintPreview({ pr, onClose }) {
  const frame = useRef(null)
  const [preview, setPreview] = useState(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const abort = new AbortController()
    fetchPrPrint(pr.id, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted) setPreview(result)
      })
      .catch((err) => {
        if (!abort.signal.aborted)
          setError(
            err.response?.data?.message || 'Unable to load the saved requisition. Reopen Print PR to try again.'
          )
      })
    return () => abort.abort()
  }, [pr.id])

  async function download() {
    setBusy(true)
    setError('')
    try {
      await downloadPrPdf(pr.id, preview)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }
  function print() {
    try {
      const page = frame.current.contentWindow
      page.focus()
      page.print()
    } catch {
      setError('Printing is unavailable in this browser. Download the PDF to print the form.')
    }
  }
  return (
    <Modal size="xl" title="Print preview" subtitle={pr.prNumber} onClose={onClose}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={onClose}>
          Back to PR
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={Download} disabled={!preview || busy} onClick={download}>
            {busy ? 'Preparing PDF...' : 'Download PDF'}
          </Button>
          <Button size="sm" icon={Printer} disabled={!ready} onClick={print}>
            Print
          </Button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      {!preview && !error && (
        <p role="status" className="py-12 text-center text-sm text-text-secondary">
          Preparing purchase request...
        </p>
      )}
      {preview && (
        <>
          <p className="my-3 text-xs text-text-secondary">
            <strong>{preview.status}.</strong> This copy uses the saved request. Printing does not sign or approve
            it.
          </p>
          <iframe
            ref={frame}
            title="Purchase request print preview"
            sandbox="allow-same-origin allow-modals"
            className="block h-[62dvh] w-full rounded border border-border-muted bg-white"
            srcDoc={previewHtml(preview)}
            onLoad={() => setReady(true)}
          />
        </>
      )}
    </Modal>
  )
}
