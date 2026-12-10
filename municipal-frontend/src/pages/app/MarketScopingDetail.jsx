import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  Pencil,
  Send,
  RotateCcw,
  ShieldCheck,
  CheckCircle2,
  Archive,
  GitBranch,
  Printer,
  Download,
  FileText,
  Scale,
  Users,
  ShieldAlert,
  History,
  AlertTriangle,
  Info,
  ClipboardCheck,
  Lock,
} from 'lucide-react'
import {
  fetchMarketScoping,
  fetchRevisions,
  fetchAuditTrail,
  fetchPrintableForm,
  downloadPrintableFormPdf,
  submitMarketScoping,
  returnMarketScoping,
  verifyMarketScoping,
  completeMarketScoping,
  archiveMarketScoping,
  reviseMarketScoping,
  evaluateSystemRisks,
  MS_STATUS_LABELS,
  MS_STATUS_TONES,
  PROBLEM_FLAG_FIELDS,
  peso,
} from '../../api/marketScoping'
import { downloadDocument, formatBytes } from '../../api/documents'
import { usePermissions } from '../../context/usePermissions'
import { useAuth } from '../../context/useAuth'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import ReasonModal from '../../components/ui/ReasonModal'
import InlineAiCopilot from '../../components/ai/InlineAiCopilot'

const TABS = [
  { key: 'overview', label: 'Overview & Pricing', icon: Scale },
  { key: 'methods', label: 'Methods & Suppliers', icon: Users },
  { key: 'feasibility', label: 'Feasibility & Matrix', icon: ClipboardCheck },
  { key: 'evidence', label: 'Evidence & Risks', icon: ShieldAlert },
  { key: 'audit', label: 'Reviews & Audit Trail', icon: History },
]

function VerifyStudyModal({ study, busy, onClose, onConfirm }) {
  const [remarks, setRemarks] = useState('')
  const [validUntil, setValidUntil] = useState('')

  return (
    <Modal
      title="Verify Market Scoping Study"
      subtitle={`${study.referenceNo} v${study.version ?? 1} — BAC Verification`}
      onClose={onClose}
      size="sm"
    >
      <div className="flex flex-col gap-4">
        <p className="text-xs leading-relaxed text-text-secondary">
          BAC verification confirms that documented research methods, price normalization, technical feasibility
          findings, and evidence meet RA 12009 Sec. 10 and GPPB Res. No. 03-2025 documentation standards. Verified
          revisions lock against silent editing.
        </p>
        <label className="block text-xs font-medium text-text-secondary">
          Validity Expiration Date (optional — defaults to municipal policy)
          <input
            type="date"
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            className="mt-1.5 w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy focus:border-navy focus:outline-none"
          />
        </label>
        <label className="block text-xs font-medium text-text-secondary">
          BAC Verification Remarks
          <textarea
            rows={3}
            value={remarks}
            onChange={(e) => setRemarks(e.target.value)}
            placeholder="Record verification notes or conditions..."
            className="mt-1.5 w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy placeholder:text-text-faint focus:border-navy focus:outline-none"
          />
        </label>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="success"
            disabled={busy}
            onClick={() => onConfirm({ remarks: remarks.trim(), validUntil })}
          >
            {busy ? 'Verifying...' : 'Confirm BAC Verification'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}

function PrintableFormModal({ study, onClose, onError }) {
  const iframeRef = useRef(null)
  const [loading, setLoading] = useState(true)
  const [formDoc, setFormDoc] = useState(null)
  const [downloading, setDownloading] = useState(false)

  useEffect(() => {
    let cancelled = false
    fetchPrintableForm(study.id)
      .then((res) => {
        if (!cancelled) setFormDoc(res)
      })
      .catch((err) => {
        if (!cancelled) onError(err.response?.data?.message ?? 'Could not generate GPPB Market Scoping Form.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [study.id, onError])

  return (
    <Modal
      title="Official GPPB Market Scoping Form"
      subtitle={`${formDoc?.documentNo ?? study.referenceNo} · GPPB Resolution No. 03-2025 + Annexes A–G`}
      onClose={onClose}
      size="2xl"
      floatingControls={
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={Printer}
            disabled={!formDoc}
            onClick={() => iframeRef.current?.contentWindow?.print()}
          >
            Print
          </Button>
          <Button
            size="sm"
            icon={Download}
            disabled={downloading}
            onClick={async () => {
              setDownloading(true)
              try {
                await downloadPrintableFormPdf(
                  study.id,
                  `${formDoc?.documentNo ?? `MSF-${study.referenceNo}`}.pdf`
                )
              } catch (err) {
                onError(err.response?.data?.message ?? 'Could not download PDF.')
              } finally {
                setDownloading(false)
              }
            }}
          >
            {downloading ? 'Rendering PDF...' : 'Download PDF'}
          </Button>
        </div>
      }
    >
      {loading ? (
        <p className="py-12 text-center text-sm text-text-faint">Rendering GPPB Market Scoping Checklist...</p>
      ) : formDoc?.html ? (
        <iframe
          ref={iframeRef}
          title="Official GPPB Market Scoping Form Preview"
          srcDoc={formDoc.html}
          className="h-[68vh] w-full rounded border border-border-muted bg-white"
        />
      ) : (
        <p className="py-8 text-center text-sm text-danger">Printable form content unavailable.</p>
      )}
    </Modal>
  )
}

export default function MarketScopingDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const permissions = usePermissions()
  const { user } = useAuth()

  const [study, setStudy] = useState(null)
  const [revisions, setRevisions] = useState([])
  const [auditLogs, setAuditLogs] = useState([])
  const [activeTab, setActiveTab] = useState('overview')
  const [loadedId, setLoadedId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [modalAction, setModalAction] = useState(null) // 'submit' | 'return' | 'verify' | 'complete' | 'archive' | 'revise' | 'print'

  const canEdit = permissions.has('marketScoping.edit')
  const canSubmit = permissions.has('marketScoping.submit')
  const canReturn = permissions.has('marketScoping.return')
  const canVerify = permissions.has('marketScoping.verify')
  const canComplete = permissions.has('marketScoping.complete')
  const canArchive = permissions.has('marketScoping.archive')
  const canViewAudit = permissions.has('marketScoping.viewAudit')

  const fetchBundle = useCallback(async () => {
    const data = await fetchMarketScoping(id)
    const [revs, audit] = await Promise.all([
      fetchRevisions(id).catch(() => []),
      canViewAudit ? fetchAuditTrail(id).catch(() => []) : Promise.resolve([]),
    ])
    return {
      data,
      revs: Array.isArray(revs) ? revs : revs?.revisions ?? [],
      audit: Array.isArray(audit) ? audit : audit?.logs ?? audit?.auditTrail ?? [],
    }
  }, [id, canViewAudit])

  const loadAll = useCallback(async () => {
    setError('')
    const bundle = await fetchBundle()
    setStudy(bundle.data)
    setRevisions(bundle.revs)
    setAuditLogs(bundle.audit)
    setLoadedId(id)
  }, [fetchBundle, id])

  useEffect(() => {
    let cancelled = false
    fetchBundle()
      .then((bundle) => {
        if (cancelled) return
        setError('')
        setStudy(bundle.data)
        setRevisions(bundle.revs)
        setAuditLogs(bundle.audit)
        setLoadedId(id)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.response?.data?.message ?? 'Could not load market scoping study.')
          setLoadedId(id)
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, fetchBundle])

  const loading = loadedId !== id

  const runAction = async (fn, successMsg) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await fn()
      setModalAction(null)
      setNotice(successMsg)
      if (result?.id && Number(result.id) !== Number(id)) {
        navigate(`/market-scoping/${result.id}/edit`)
        return
      }
      await loadAll()
    } catch (err) {
      setError(err.response?.data?.message ?? 'Workflow action failed.')
      setModalAction(null)
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <DashboardPage>
        <p className="py-12 text-center text-sm text-text-faint">Loading market scoping study...</p>
      </DashboardPage>
    )
  }

  if (!study) {
    return (
      <DashboardPage>
        <Card bodyClassName="p-6 text-center">
          <p className="text-sm text-danger">{error || 'Market scoping study not found.'}</p>
          <Button className="mt-4" variant="secondary" icon={ArrowLeft} onClick={() => navigate('/market-scoping')}>
            Back to Market Scoping
          </Button>
        </Card>
      </DashboardPage>
    )
  }

  const isSelfPrepared =
    user?.id != null &&
    (Number(user.id) === Number(study.createdById) || Number(user.id) === Number(study.conductedById))

  const assessment = study.assessment ?? {}
  const gppbMatrix = study.structuredAssessment?.gppbMatrix ?? []
  const conductedMethods = (study.methods ?? []).filter((m) => m.isConducted)

  return (
    <DashboardPage>
      <PageHeader
        title={`${study.referenceNo} — ${study.title}`}
        subtitle={`${study.projectName || 'Preliminary Market Scoping Study'} · FY ${study.fiscalYear} · Revision v${study.version ?? 1}`}
        meta={[
          { label: 'Department', value: study.departmentName || study.departmentCode || '—' },
          { label: 'Category', value: study.category },
          { label: 'Prepared by', value: study.conductedByName || study.createdByName || '—' },
          {
            label: 'Status',
            value: (
              <Badge tone={MS_STATUS_TONES[study.status] ?? 'neutral'} dot>
                {MS_STATUS_LABELS[study.status] ?? study.status}
              </Badge>
            ),
          },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" icon={ArrowLeft} onClick={() => navigate('/market-scoping')}>
              Back
            </Button>
            <InlineAiCopilot
              scopeContext="marketScoping"
              entityId={study.id}
              entityLabel={study.referenceNo}
              fiscalYear={study.fiscalYear}
              buttonLabel="AI Audit Study"
            />
            <Button size="sm" variant="secondary" icon={Printer} onClick={() => setModalAction('print')}>
              Official GPPB Form
            </Button>
            {study.editable && canEdit && (
              <Button size="sm" icon={Pencil} onClick={() => navigate(`/market-scoping/${study.id}/edit`)}>
                Edit Study
              </Button>
            )}
          </div>
        }
      />

      {!study.isLatestRevision && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-warning/30 bg-warning/10 px-4 py-2.5 text-xs text-warning">
          <span className="flex items-center gap-2">
            <Lock size={14} />
            This is a historical superseded revision (v{study.version}). Preserved strictly for audit reference.
          </span>
          {revisions.find((r) => r.isLatestRevision) && (
            <Button
              size="table"
              variant="secondary"
              onClick={() => navigate(`/market-scoping/${revisions.find((r) => r.isLatestRevision).id}`)}
            >
              Jump to Latest Revision
            </Button>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="rounded border border-danger/25 bg-danger/10 px-4 py-2.5 text-xs text-danger">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded border border-success/25 bg-success/10 px-4 py-2.5 text-xs text-success">
          {notice}
        </p>
      )}

      {/* Workflow Actions Bar */}
      <Card bodyClassName="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-text-secondary">
            {study.status === 'submittedForVerification' && canVerify && isSelfPrepared ? (
              <span className="flex items-center gap-1.5 font-medium text-warning">
                <AlertTriangle size={14} />
                Separation of duties: You created or prepared this study and cannot verify it yourself.
              </span>
            ) : (
              <span>
                {study.verifiedAt
                  ? `Verified by ${study.verifiedByName || 'BAC Reviewer'} on ${new Date(study.verifiedAt).toLocaleDateString('en-PH')}${study.validUntil ? ` · Valid until ${study.validUntil}` : ''}`
                  : 'Follow the controlled Department → BAC Verification → Completion workflow.'}
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {study.editable && canSubmit && (
              <Button size="sm" icon={Send} disabled={busy} onClick={() => setModalAction('submit')}>
                Submit for BAC Verification
              </Button>
            )}
            {study.status === 'submittedForVerification' && study.isLatestRevision && canReturn && (
              <Button size="sm" variant="warning" icon={RotateCcw} disabled={busy} onClick={() => setModalAction('return')}>
                Return for Revision
              </Button>
            )}
            {study.status === 'submittedForVerification' && study.isLatestRevision && canVerify && !isSelfPrepared && (
              <Button size="sm" variant="success" icon={ShieldCheck} disabled={busy} onClick={() => setModalAction('verify')}>
                Verify Study
              </Button>
            )}
            {study.status === 'verified' && study.isLatestRevision && canComplete && (
              <Button size="sm" variant="success" icon={CheckCircle2} disabled={busy} onClick={() => setModalAction('complete')}>
                Mark Completed
              </Button>
            )}
            {['verified', 'completed'].includes(study.status) && study.isLatestRevision && canEdit && (
              <Button size="sm" variant="secondary" icon={GitBranch} disabled={busy} onClick={() => setModalAction('revise')}>
                Create New Revision
              </Button>
            )}
            {study.status === 'completed' && study.isLatestRevision && canArchive && (
              <Button size="sm" variant="ghost" icon={Archive} disabled={busy} onClick={() => setModalAction('archive')}>
                Archive
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Section Navigation */}
      <div className="flex flex-wrap gap-2 border-b border-border-muted pb-3">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveTab(key)}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              activeTab === key
                ? 'border-navy bg-navy text-white'
                : 'border-border-muted bg-surface text-text-secondary hover:bg-sidebar'
            }`}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>

      {activeTab === 'overview' && (
        <div className="space-y-4">
          <Card title="Study Summary & Scope" icon={FileText}>
            <dl className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
              <div>
                <dt className="text-text-faint">Proposed ABC</dt>
                <dd className="mt-1 text-sm font-semibold text-navy tabular-nums">{peso(study.proposedAbc)}</dd>
              </div>
              <div>
                <dt className="text-text-faint">Quantity & Unit</dt>
                <dd className="mt-1 font-medium text-navy">
                  {study.intendedQuantity != null ? `${study.intendedQuantity} ${study.unitOfMeasurement || ''}` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-text-faint">Linked PPMP / APP Entry</dt>
                <dd className="mt-1 font-medium text-navy">
                  {study.appEntryId ? `#${study.appEntryId} · ${study.appEntryTitle || ''}` : 'Standalone study'}
                </dd>
              </div>
              <div>
                <dt className="text-text-faint">Target Procurement Period</dt>
                <dd className="mt-1 text-navy">{study.targetProcurementPeriod || '—'}</dd>
              </div>
              <div>
                <dt className="text-text-faint">Delivery Location</dt>
                <dd className="mt-1 text-navy">{study.deliveryLocation || '—'}</dd>
              </div>
              <div>
                <dt className="text-text-faint">Expected Delivery Timeframe</dt>
                <dd className="mt-1 text-navy">{study.expectedDeliveryTimeframe || '—'}</dd>
              </div>
            </dl>
            {study.description && (
              <p className="mt-4 border-t border-border-muted pt-3 text-xs leading-relaxed text-text-secondary">
                <strong className="text-navy">Description:</strong> {study.description}
              </p>
            )}
            {study.initialSpecifications && (
              <p className="mt-2 text-xs leading-relaxed text-text-secondary">
                <strong className="text-navy">Initial Specifications:</strong> {study.initialSpecifications}
              </p>
            )}
          </Card>

          <Card title="Normalized Price Analysis & Observations" icon={Scale}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                <p className="text-[11px] text-text-faint uppercase">Comparable Obs.</p>
                <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                  {study.comparableObservationCount ?? 0}
                </p>
              </div>
              <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                <p className="text-[11px] text-text-faint uppercase">Minimum Total</p>
                <p className="mt-1 text-base font-semibold text-navy tabular-nums">{peso(study.minTotalPrice)}</p>
                <p className="text-[11px] text-text-faint">{peso(study.minUnitPrice)}/unit</p>
              </div>
              <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                <p className="text-[11px] text-text-faint uppercase">Median Total</p>
                <p className="mt-1 text-base font-semibold text-navy tabular-nums">{peso(study.medianTotalPrice)}</p>
                <p className="text-[11px] text-text-faint">{peso(study.medianUnitPrice)}/unit</p>
              </div>
              <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                <p className="text-[11px] text-text-faint uppercase">Average Total</p>
                <p className="mt-1 text-base font-semibold text-navy tabular-nums">{peso(study.averageTotalPrice)}</p>
                <p className="text-[11px] text-text-faint">{peso(study.averageUnitPrice)}/unit</p>
              </div>
              <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                <p className="text-[11px] text-text-faint uppercase">ABC vs Median</p>
                <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                  {study.abcMedianDiffPct != null ? `${study.abcMedianDiffPct}%` : '—'}
                </p>
                <p className="text-[11px] text-text-faint">{peso(study.abcMedianDiff)}</p>
              </div>
            </div>

            {(study.observations ?? []).length > 0 ? (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-sidebar">
                    <tr>
                      <th className="px-3 py-2 font-medium text-text-secondary">Source</th>
                      <th className="px-3 py-2 font-medium text-text-secondary">Original Quote</th>
                      <th className="px-3 py-2 font-medium text-text-secondary">Adjustments</th>
                      <th className="px-3 py-2 font-medium text-text-secondary">Normalized Total</th>
                      <th className="px-3 py-2 font-medium text-text-secondary">Treatment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {study.observations.map((obs) => (
                      <tr key={obs.id} className="border-t border-border-muted">
                        <td className="px-3 py-2.5 text-navy">
                          <span className="font-medium">{obs.sourceName || obs.sourceType}</span>
                          {obs.brandModel && <p className="text-[11px] text-text-faint">{obs.brandModel}</p>}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums">
                          {peso(obs.unitPrice)} × {obs.quantity}
                        </td>
                        <td className="px-3 py-2.5 text-text-secondary tabular-nums">
                          VAT: {peso(obs.vatAmount)} · Ship: {peso(obs.shippingCost)} · Inst: {peso(obs.installationCost)}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-navy tabular-nums">
                          {peso(obs.totalNormalizedPrice)}
                          <span className="block text-[11px] font-normal text-text-faint">
                            {peso(obs.normalizedUnitPrice)}/unit
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          {obs.excludedFromAnalysis ? (
                            <div>
                              <Badge tone="danger">Excluded</Badge>
                              {obs.exclusionReason && <p className="mt-1 text-[11px] text-danger">{obs.exclusionReason}</p>}
                            </div>
                          ) : !obs.isComparable ? (
                            <div>
                              <Badge tone="warning">Non-comparable</Badge>
                              {obs.nonComparableReason && (
                                <p className="mt-1 text-[11px] text-warning">{obs.nonComparableReason}</p>
                              )}
                            </div>
                          ) : (
                            <Badge tone="success">Comparable</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-4 text-xs text-text-faint">No price observations recorded yet.</p>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'methods' && (
        <div className="space-y-4">
          <Card title={`Conducted Research Methodologies (${conductedMethods.length})`} icon={FileText}>
            {conductedMethods.length === 0 ? (
              <p className="text-xs text-text-faint">No research methodologies marked as conducted yet.</p>
            ) : (
              <div className="space-y-3">
                {conductedMethods.map((m) => (
                  <div key={m.id} className="rounded border border-border-muted bg-sidebar/30 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-navy">{m.label || m.methodType}</span>
                      {m.activityDate && <span className="text-text-faint">{m.activityDate}</span>}
                    </div>
                    {m.summary && <p className="mt-1 text-text-secondary">{m.summary}</p>}
                    {m.limitationsNote && <p className="mt-1 text-warning">Limitations: {m.limitationsNote}</p>}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Suppliers & Market Availability" icon={Users}>
            <div className="mb-3 flex items-start gap-2 rounded border border-info/25 bg-info/10 px-3 py-2 text-xs text-text-secondary">
              <Info size={14} className="mt-0.5 shrink-0 text-info" />
              <span>
                Supplier funnel counts reflect preliminary market capacity only and never confer procurement eligibility.
              </span>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded border border-border-muted p-2.5">
                <span className="text-text-faint">Identified</span>
                <p className="mt-0.5 font-semibold text-navy">{study.suppliersIdentifiedCount ?? 0}</p>
              </div>
              <div className="rounded border border-border-muted p-2.5">
                <span className="text-text-faint">Contacted</span>
                <p className="mt-0.5 font-semibold text-navy">{study.suppliersContactedCount ?? 0}</p>
              </div>
              <div className="rounded border border-border-muted p-2.5">
                <span className="text-text-faint">Responded</span>
                <p className="mt-0.5 font-semibold text-navy">{study.suppliersRespondedCount ?? 0}</p>
              </div>
              <div className="rounded border border-border-muted p-2.5">
                <span className="text-text-faint">Preliminarily Capable</span>
                <p className="mt-0.5 font-semibold text-navy">{study.suppliersCapableCount ?? 0}</p>
              </div>
            </div>
            {(study.suppliers ?? []).length > 0 && (
              <div className="mt-4 space-y-2">
                {study.suppliers.map((sup) => (
                  <div key={sup.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-muted p-3 text-xs">
                    <div>
                      <p className="font-semibold text-navy">{sup.supplierName}</p>
                      <p className="text-text-secondary">
                        {sup.geographicScope}
                        {sup.contactPerson ? ` · ${sup.contactPerson}` : ''}
                      </p>
                    </div>
                    <Badge tone="neutral">{sup.researchStage}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'feasibility' && (
        <div className="space-y-4">
          <Card title="GPPB Res. No. 03-2025 / IRR Sec. 10.4 Results Matrix" icon={ClipboardCheck}>
            {gppbMatrix.length === 0 ? (
              <p className="text-xs text-text-faint">Assessment matrix has not been saved yet.</p>
            ) : (
              <div className="space-y-2">
                {gppbMatrix.map((row) => (
                  <div key={row.key} className="flex flex-wrap items-start justify-between gap-3 rounded border border-border-muted p-3 text-xs">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-navy">{row.label}</p>
                      <p className="text-text-secondary">{row.remarks || 'No remarks recorded.'}</p>
                    </div>
                    <Badge
                      tone={
                        row.status === 'yes'
                          ? 'success'
                          : row.status === 'no'
                            ? 'danger'
                            : 'neutral'
                      }
                    >
                      {row.status === 'yes'
                        ? 'Yes'
                        : row.status === 'no'
                          ? 'No'
                          : row.status === 'na'
                            ? 'N/A'
                            : 'Pending'}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Technical Feasibility: Observed Facts vs Conclusions" icon={FileText}>
            <div className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-2">
              <div className="space-y-2 rounded border border-border-muted p-3">
                <p className="font-semibold text-navy uppercase">Observed Technical Facts</p>
                <p className="text-text-secondary">
                  <strong>Proposed Specs:</strong> {assessment.proposedSpecs || '—'}
                </p>
                <p className="text-text-secondary">
                  <strong>Market Specs:</strong> {assessment.marketAvailableSpecs || '—'}
                </p>
                <p className="text-text-secondary">
                  <strong>Limitations:</strong> {assessment.technicalLimitations || '—'}
                </p>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {PROBLEM_FLAG_FIELDS.filter((f) => assessment[f.key]).map((f) => (
                    <Badge key={f.key} tone="warning">
                      {f.label}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="space-y-2 rounded border border-border-muted p-3">
                <p className="font-semibold text-navy uppercase">Officer Conclusions</p>
                <p className="text-text-secondary">
                  <strong>Explanation:</strong> {assessment.conclusionExplanation || '—'}
                </p>
                <p className="text-text-secondary">
                  <strong>Recommendations:</strong> {assessment.recommendations || '—'}
                </p>
                <p className="text-text-secondary">
                  <strong>ABC Supported:</strong>{' '}
                  {assessment.abcSupportedByEvidence === true
                    ? 'Yes'
                    : assessment.abcSupportedByEvidence === false
                      ? 'No'
                      : 'Not assessed'}
                </p>
              </div>
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'evidence' && (
        <div className="space-y-4">
          <Card title={`Supporting Evidence (${(study.evidenceLinks ?? []).length})`} icon={FileText}>
            {(study.evidenceLinks ?? []).length === 0 ? (
              <p className="text-xs text-text-faint">No supporting documents attached.</p>
            ) : (
              <div className="space-y-2">
                {study.evidenceLinks.map((ev) => (
                  <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-muted p-3 text-xs">
                    <div>
                      <p className="font-semibold text-navy">
                        {ev.document?.filename || ev.document?.label || ev.sourceName || `Document #${ev.documentId}`}
                      </p>
                      <p className="text-text-secondary">
                        {ev.evidenceCategory}
                        {ev.sourceName ? ` · ${ev.sourceName}` : ''}
                        {ev.document?.sizeBytes ? ` · ${formatBytes(ev.document.sizeBytes)}` : ''}
                        {ev.preservedOnRevision ? ' · Preserved from prior revision' : ''}
                      </p>
                    </div>
                    {ev.documentId && (
                      <Button
                        size="table"
                        variant="secondary"
                        icon={Download}
                        onClick={() => downloadDocument(ev.documentId, ev.document?.filename || `evidence-${ev.id}.pdf`)}
                      >
                        Download
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card
            title={`Risk Indicators (${(study.risks ?? []).length})`}
            icon={ShieldAlert}
            action={
              study.isLatestRevision && study.status !== 'archived' && canEdit ? (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() =>
                    runAction(() => evaluateSystemRisks(study.id), 'Deterministic risk indicators evaluated.')
                  }
                >
                  Re-Evaluate System Risks
                </Button>
              ) : null
            }
          >
            {(study.risks ?? []).length === 0 ? (
              <p className="text-xs text-text-faint">No market scoping risk indicators recorded.</p>
            ) : (
              <div className="space-y-2">
                {study.risks.map((r) => (
                  <div key={r.id} className="rounded border border-border-muted p-3 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={r.severity === 'high' ? 'danger' : r.severity === 'medium' ? 'warning' : 'info'} dot>
                        {r.severity}
                      </Badge>
                      <span className="font-semibold text-navy">{r.title}</span>
                      <Badge tone="neutral">{r.source}</Badge>
                      {r.acknowledgedByUser && <Badge tone="success">Acknowledged</Badge>}
                    </div>
                    {r.explanation && <p className="mt-1 text-text-secondary">{r.explanation}</p>}
                    {r.suggestedAction && <p className="mt-1 text-text-faint">Suggested action: {r.suggestedAction}</p>}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'audit' && (
        <div className="space-y-4">
          <Card title={`Revision Lineage (${revisions.length})`} icon={GitBranch}>
            {revisions.length === 0 ? (
              <p className="text-xs text-text-faint">Single revision v1.</p>
            ) : (
              <div className="space-y-2">
                {revisions.map((rev) => (
                  <div
                    key={rev.id}
                    className={`flex flex-wrap items-center justify-between gap-2 rounded border p-3 text-xs ${
                      Number(rev.id) === Number(study.id) ? 'border-navy bg-sidebar/50' : 'border-border-muted'
                    }`}
                  >
                    <div>
                      <span className="font-mono font-semibold text-navy">
                        {rev.referenceNo} v{rev.version}
                      </span>{' '}
                      <Badge tone={MS_STATUS_TONES[rev.status] ?? 'neutral'}>{MS_STATUS_LABELS[rev.status] ?? rev.status}</Badge>
                      {rev.isLatestRevision && <Badge tone="info">Latest</Badge>}
                    </div>
                    {Number(rev.id) !== Number(study.id) && (
                      <Button size="table" variant="secondary" onClick={() => navigate(`/market-scoping/${rev.id}`)}>
                        Inspect v{rev.version}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title={`BAC Reviews (${(study.reviews ?? []).length})`} icon={ShieldCheck}>
            {(study.reviews ?? []).length === 0 ? (
              <p className="text-xs text-text-faint">No BAC verification or return actions recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {study.reviews.map((rev) => (
                  <div key={rev.id} className="rounded border border-border-muted p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-navy">
                        {rev.decision} · Version {rev.studyVersion}
                      </span>
                      <span className="text-text-faint">
                        {rev.reviewedAt ? new Date(rev.reviewedAt).toLocaleString('en-PH') : ''}
                      </span>
                    </div>
                    {rev.remarks && <p className="mt-1 text-text-secondary">{rev.remarks}</p>}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {canViewAudit && (
            <Card title={`System Audit Trail (${auditLogs.length})`} icon={History}>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-text-faint">No audit events recorded.</p>
              ) : (
                <div className="space-y-2">
                  {auditLogs.map((log) => (
                    <div key={log.id} className="border-b border-border-muted pb-2 text-xs last:border-b-0">
                      <p className="font-medium text-navy">{log.summary}</p>
                      <p className="text-[11px] text-text-faint">
                        {log.actorName || 'System'} · {log.actionType} ·{' '}
                        {log.createdAt ? new Date(log.createdAt).toLocaleString('en-PH') : ''}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {modalAction === 'submit' && (
        <ReasonModal
          title="Submit Market Scoping Study"
          consequence={`Submitting ${study.referenceNo} locks it for BAC verification.`}
          reasonLabel="Submission Remarks"
          confirmLabel="Submit for Verification"
          requireReason={false}
          busy={busy}
          onClose={() => setModalAction(null)}
          onConfirm={(remarks) =>
            runAction(() => submitMarketScoping(study.id, remarks ?? ''), 'Study submitted for BAC verification.')
          }
        />
      )}

      {modalAction === 'return' && (
        <ReasonModal
          title="Return Market Scoping for Revision"
          consequence={`Returning ${study.referenceNo} unlocks it so the department can revise observations, assessments, or evidence and resubmit.`}
          reasonLabel="Revision Remarks"
          reasonPlaceholder="Specify what missing market evidence, price comparisons, or technical specifications need revision..."
          confirmLabel="Return for Revision"
          danger
          requireReason
          busy={busy}
          onClose={() => setModalAction(null)}
          onConfirm={(remarks) =>
            runAction(() => returnMarketScoping(study.id, remarks), 'Study returned to department for revision.')
          }
        />
      )}

      {modalAction === 'verify' && (
        <VerifyStudyModal
          study={study}
          busy={busy}
          onClose={() => setModalAction(null)}
          onConfirm={(payload) =>
            runAction(() => verifyMarketScoping(study.id, payload), 'Market scoping study verified by BAC.')
          }
        />
      )}

      {modalAction === 'complete' && (
        <ReasonModal
          title="Mark Market Scoping Completed"
          consequence={`Marking ${study.referenceNo} as Completed finalizes this verified study as read-only for procurement planning.`}
          reasonLabel="Completion Remarks"
          confirmLabel="Mark Completed"
          requireReason={false}
          busy={busy}
          onClose={() => setModalAction(null)}
          onConfirm={(remarks) =>
            runAction(() => completeMarketScoping(study.id, remarks ?? ''), 'Study marked completed.')
          }
        />
      )}

      {modalAction === 'archive' && (
        <ReasonModal
          title="Archive Completed Market Scoping Study"
          consequence={`Archiving ${study.referenceNo} retains it in historical audit records.`}
          reasonLabel="Archive Remarks"
          confirmLabel="Archive Study"
          requireReason={false}
          busy={busy}
          onClose={() => setModalAction(null)}
          onConfirm={(remarks) =>
            runAction(() => archiveMarketScoping(study.id, remarks ?? ''), 'Study archived.')
          }
        />
      )}

      {modalAction === 'revise' && (
        <ReasonModal
          title="Create New Market Scoping Revision"
          consequence={`Creates an editable v${(study.version ?? 1) + 1} snapshot cloning all items, methodologies, suppliers, observations, assessments, and evidence links while preserving v${study.version ?? 1} untouched for audit. Re-verification by BAC will be required.`}
          reasonLabel="Reason for New Revision"
          reasonPlaceholder="Explain the material change (e.g., updated specifications, new vendor quotes, revised ABC)..."
          confirmLabel="Create New Revision"
          requireReason
          busy={busy}
          onClose={() => setModalAction(null)}
          onConfirm={(reason) =>
            runAction(() => reviseMarketScoping(study.id, reason), 'Created new editable revision.')
          }
        />
      )}

      {modalAction === 'print' && (
        <PrintableFormModal
          study={study}
          onClose={() => setModalAction(null)}
          onError={(msg) => setError(msg)}
        />
      )}
    </DashboardPage>
  )
}
