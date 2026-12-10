import { publicProjectStatus } from '../../utils/publicProjectStatus'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import {
  ArrowLeft,
  CheckCircle2,
  Loader2,
  CalendarClock,
  Download,
  FileText,
  History,
  LayoutList,
  Paperclip,
  FileWarning,
  Check,
} from 'lucide-react'
import * as publicApi from '../../api/publicProjects'
import { fetchPublicBranding } from '../../api/settings'
import PublicHeader from '../../components/public/PublicHeader'
import PublicAmbientCanvas from '../../components/public/PublicAmbientCanvas'
import ReportIssueButton from '../../components/public/ReportIssueButton'
import PublicFooter from '../../components/public/PublicFooter'
import ProjectTimeline from '../../components/public/ProjectTimeline'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import Button from '../../components/ui/Button'
import { SYSTEM_NAME, SYSTEM_TITLE } from '../../config/branding'

const peso = (value) =>
  value === null || value === undefined
    ? '—'
    : `₱${Number(value).toLocaleString('en-PH', { minimumFractionDigits: 2 })}`

const shortDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric' }) : '—'

const CATEGORY_STYLES = {
  completed: { label: 'Completed', className: 'border-success/25 bg-success/10 text-success', icon: CheckCircle2 },
  awarded: { label: 'Awarded', className: 'border-border-muted bg-chip text-navy', icon: CheckCircle2 },
  ongoing: { label: 'Ongoing', className: 'border-warning/25 bg-warning/10 text-warning', icon: Loader2 },
  upcoming: { label: 'Upcoming', className: 'border-navy/15 bg-chip text-navy', icon: CalendarClock },
}

const TABS = [
  { key: 'overview', label: 'Overview', icon: LayoutList },
  { key: 'timeline', label: 'Transparency Timeline', icon: History },
  { key: 'documents', label: 'Documents', icon: Paperclip },
]

const readable = (value) =>
  typeof value === 'string'
    ? value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (char) => char.toUpperCase())
    : '—'

function Section({ title, icon: Icon, children, action }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border-muted bg-surface shadow-xs">
      <header className="flex items-center justify-between gap-3 border-b border-border-muted px-5 py-3.5">
        <h2 className="flex items-center gap-2 text-[13.5px] font-semibold text-navy">
          {Icon && <Icon size={16} className="text-accent" />}
          {title}
        </h2>
        {action}
      </header>
      {children}
    </section>
  )
}

function Field({ label, value, mono }) {
  return (
    <div>
      <p className="text-[11px] font-medium tracking-[0.04em] text-text-secondary uppercase">{label}</p>
      <p className={`mt-1 break-words text-[13.5px] font-medium text-navy ${mono ? 'font-mono text-xs break-all' : ''}`}>{value ?? '—'}</p>
    </div>
  )
}

// Compact table shared by the record sections. `columns` is
// [label, accessor, sortValue?] — the accessor returns what is drawn (often a
// styled node), so a column that should be sortable supplies a third function
// returning the plain value to compare.
//
// ── WHY THIS ONE HAS NO SEARCH OR FILTER ─────────────────────────────────────
// Every other table in the system got all three controls. These blocks are the
// records of *one* project — its requisition, its solicitation, its award, its
// deliveries — so they hold one to five rows each. A search field and two
// dropdowns above three rows is more chrome than data, and filtering a single
// project's own award list answers no question a reader has. Sorting is kept
// because a delivery or payment list can genuinely run long on a big project.
function RecordTable({ columns, rows, empty }) {
  const [sort, setSort] = useState(null)

  if (!rows?.length) {
    return <p className="px-4 py-8 text-center text-[13px] text-navy">{empty}</p>
  }

  const sortColumn = sort && columns.find(([label]) => label === sort.label)
  const sortValue = sortColumn?.[2]

  const visible = sortValue
    ? [...rows].sort((left, right) => {
        const direction = sort.direction === 'desc' ? -1 : 1
        const a = sortValue(left)
        const b = sortValue(right)
        if (a == null || a === '') return b == null || b === '' ? 0 : 1
        if (b == null || b === '') return -1
        if (typeof a === 'number' && typeof b === 'number') return direction * (a - b)
        return direction * String(a).localeCompare(String(b), undefined, { numeric: true })
      })
    : rows

  const toggle = (label) =>
    setSort((current) => {
      if (current?.label !== label) return { label, direction: 'asc' }
      if (current.direction === 'asc') return { label, direction: 'desc' }
      return null
    })

  return (
    <>
      {/* Mobile native stacked record cards — eliminates awkward horizontal table panning on phones */}
      <ul className="divide-y divide-border-muted md:hidden">
        {visible.map((row, index) => {
          const [firstLabel, firstAccessor] = columns[0]
          const lastCol = columns.length > 1 ? columns[columns.length - 1] : null
          const middleCols = columns.slice(1, lastCol ? -1 : undefined)
          return (
            <li key={index} className="space-y-3 px-4 py-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[10.5px] font-semibold tracking-[0.04em] text-text-faint uppercase">
                    {firstLabel}
                  </p>
                  <div className="mt-0.5 break-words text-[13.5px] font-semibold text-navy">
                    {firstAccessor(row)}
                  </div>
                </div>
                {lastCol && (
                  <span className="shrink-0 rounded-full border border-border-muted bg-sidebar px-2.5 py-0.5 text-[11px] font-semibold text-navy">
                    {lastCol[1](row)}
                  </span>
                )}
              </div>
              {middleCols.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-border-muted/60 pt-2.5">
                  {middleCols.map(([label, accessor]) => (
                    <div key={label} className="min-w-0">
                      <dt className="text-[10.5px] font-medium tracking-[0.04em] text-text-secondary uppercase">
                        {label}
                      </dt>
                      <dd className="tabular-nums mt-0.5 break-words text-[13px] font-medium text-navy">
                        {accessor(row)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
            </li>
          )
        })}
      </ul>

      {/* Desktop & tablet sortable table */}
      <div
        className="hidden overflow-x-auto overscroll-x-contain md:block"
        role="region"
        aria-label="Project records table. Scroll horizontally to view all columns."
        tabIndex={0}
      >
        <table className="w-full min-w-[44rem] text-left">
          <thead className="bg-sidebar">
            <tr>
              {columns.map(([label, , sortable]) =>
                sortable ? (
                  <SortableTh
                    key={label}
                    sortKey={label}
                    activeKey={sort?.label ?? null}
                    direction={sort?.direction ?? null}
                    onSort={toggle}
                  >
                    {label}
                  </SortableTh>
                ) : (
                  <Th key={label}>{label}</Th>
                )
              )}
            </tr>
          </thead>
          <tbody>
            {visible.map((row, index) => (
              <tr key={index} className="border-t border-border-muted">
                {columns.map(([label, accessor]) => (
                  <td key={label} className="px-4 py-2.5 text-[13px] whitespace-nowrap text-navy">
                    {accessor(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

export default function PublicProjectDetail() {
  const { id } = useParams()
  const [tab, setTab] = useState('overview')

  // The loaded record carries the id it belongs to, so "still loading" is
  // derived from a mismatch rather than from a flag reset synchronously inside
  // the effect. Without that, navigating between projects renders twice before
  // the request is even issued.
  const [loaded, setLoaded] = useState({ id: null, status: 'loading', project: null })
  const [extras, setExtras] = useState({ id: null, timeline: null, documents: [] })
  const [extrasAttempt, setExtrasAttempt] = useState(0)
  const [branding, setBranding] = useState(null)

  useEffect(() => {
    let cancelled = false
    fetchPublicBranding()
      .then((result) => {
        if (!cancelled) setBranding(result)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false

    publicApi
      .fetchPublicProject(id)
      .then((data) => {
        if (cancelled) return
        setLoaded({ id, status: 'ready', project: data })
      })
      .catch((err) => {
        if (cancelled) return
        setLoaded({ id, status: err?.response?.status === 404 ? 'notFound' : 'failed', project: null })
      })

    return () => { cancelled = true }
  }, [id])

  useEffect(() => {
    let cancelled = false
    // The timeline and documents are fetched alongside rather than on tab
    // switch, so moving between tabs is instant and a citizen who lands here
    // from a link is not made to wait twice.
    Promise.allSettled([
      publicApi.fetchProjectTimeline(id, { fresh: extrasAttempt > 0 }),
      publicApi.fetchProjectDocuments(id, { fresh: extrasAttempt > 0 }),
    ]).then(([timeline, documents]) => {
      if (!cancelled) setExtras({
        id,
        attempt: extrasAttempt,
        timeline: timeline.status === 'fulfilled' ? timeline.value : null,
        timelineFailed: timeline.status === 'rejected',
        documents: documents.status === 'fulfilled' ? documents.value : [],
        documentsFailed: documents.status === 'rejected',
      })
    })

    return () => {
      cancelled = true
    }
  }, [id, extrasAttempt])

  const status = loaded.id === id ? loaded.status : 'loading'
  const project = loaded.id === id ? loaded.project : null

  useEffect(() => {
    document.title = project?.projectTitle ? `${project.projectTitle} · ${SYSTEM_NAME}` : SYSTEM_TITLE
    return () => { document.title = SYSTEM_TITLE }
  }, [project?.projectTitle])
  const timeline = extras.id === id ? extras.timeline : null
  const documents = extras.id === id ? extras.documents : []
  const extrasLoading = extras.id !== id || extras.attempt !== extrasAttempt
  const retryExtras = () => setExtrasAttempt((attempt) => attempt + 1)

  if (status === 'loading') {
    return (
      <div className="public-portal relative flex min-h-[100svh] min-h-[100dvh] flex-col bg-[#061812]">
        <PublicHeader systemName={branding?.systemName} overHero />
        <main id="main-content" className="relative z-20 min-h-[85svh] flex-1 overflow-x-clip bg-canvas pb-16 md:rounded-b-[32px] md:shadow-[0_32px_90px_-12px_rgba(0,0,0,0.45)]">
          <div className="bg-[#082019] pt-28 pb-12 text-center text-white">
            <p className="text-[13px] text-white/80">Loading published project record…</p>
          </div>
        </main>
        <PublicFooter transparencyFooter={branding?.transparencyFooter} systemName={branding?.systemName} />
      </div>
    )
  }

  if (status !== 'ready') {
    return (
      <div className="public-portal relative flex min-h-[100svh] min-h-[100dvh] flex-col bg-[#061812]">
        <PublicHeader systemName={branding?.systemName} overHero />
        <main id="main-content" className="relative z-20 min-h-[85svh] flex-1 overflow-x-clip bg-canvas pb-16 md:rounded-b-[32px] md:shadow-[0_32px_90px_-12px_rgba(0,0,0,0.45)]">
          <div className="bg-[#082019] pt-28 pb-10" />
          <div className="mx-auto w-full max-w-3xl px-6 py-16 text-center">
            <FileWarning size={26} className="mx-auto text-navy" />
            <h1 className="mt-3 text-lg font-semibold text-navy">
              {status === 'notFound' ? 'This project is not published' : 'Records could not be loaded'}
            </h1>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] text-text-secondary">
              {status === 'notFound'
                ? 'It may still be in preparation, or the link may be incorrect. Only projects the LGU has approved appear here.'
                : 'The transparency service is not responding. Please try again shortly.'}
            </p>
            <Link
              to="/?view=projects#records"
              className="mt-5 inline-flex items-center gap-1.5 rounded-full border border-border-strong px-5 py-2.5 text-[12.5px] font-semibold text-navy hover:bg-sidebar"
            >
              <ArrowLeft size={14} /> Back to procurement records
            </Link>
          </div>
        </main>
        <PublicFooter transparencyFooter={branding?.transparencyFooter} systemName={branding?.systemName} />
      </div>
    )
  }

  const style = CATEGORY_STYLES[project.category] ?? CATEGORY_STYLES.upcoming
  const { financials, records } = project

  return (
    <div className="public-portal relative flex min-h-[100svh] min-h-[100dvh] flex-col bg-[#061812]">
      <PublicHeader systemName={branding?.systemName} overHero />

      <main
        id="main-content"
        className="relative z-20 min-h-[78svh] flex-1 overflow-x-clip rounded-b-[24px] bg-canvas pb-16 shadow-[0_24px_70px_-12px_rgba(0,0,0,0.45)] sm:pb-20 md:rounded-b-[32px] md:shadow-[0_32px_90px_-12px_rgba(0,0,0,0.45)]"
      >
        <PublicAmbientCanvas />

        {/* Full-bleed dark civic header band consistent with every public page */}
        <header className="relative z-10 overflow-hidden bg-[#082019] pt-[calc(4.75rem+env(safe-area-inset-top))] pb-8 text-white sm:pt-28 sm:pb-12">
          <img
            src="/images/roxas-municipal-hall.webp"
            alt=""
            aria-hidden="true"
            decoding="async"
            fetchPriority="high"
            className="pointer-events-none absolute inset-0 h-full w-full object-cover object-[center_36%] opacity-42"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#061813]/84 via-[#08211a]/72 to-[#061914]/94"
          />

          <div className="relative z-10 mx-auto max-w-7xl px-4 sm:px-8">
            <Link
              to="/?view=projects#records"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3.5 py-1 text-[12px] font-medium text-white/90 backdrop-blur-md transition-colors hover:bg-white/20 hover:text-white"
            >
              <ArrowLeft size={14} /> Back to procurement records
            </Link>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-300/35 bg-emerald-500/20 px-3 py-0.5 text-[11.5px] font-semibold text-emerald-100 backdrop-blur-md">
                  <style.icon size={12} /> {publicProjectStatus(project, style.label)}
                </span>
                <span className="rounded-full border border-white/22 bg-white/10 px-2.5 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-white/90 backdrop-blur-md">
                  FY {project.fiscalYear}
                </span>
                {project.referenceNo && (
                  <span className="max-w-full break-all rounded-full border border-white/22 bg-white/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-white/85 backdrop-blur-md">
                    {project.referenceNo}
                  </span>
                )}
              </div>
              <ReportIssueButton project={project} tone="hero" />
            </div>

            <h1 className="mt-4 max-w-4xl break-words text-[clamp(1.45rem,3.4vw,2.25rem)]! leading-[1.15]! font-bold tracking-[-0.025em] text-white!">
              {project.projectTitle}
            </h1>
            <p className="mt-2 break-words text-[13.5px] font-medium text-emerald-100/90">
              {project.implementingUnit}
              {project.procurementMode && ` · ${project.procurementMode}`}
            </p>
            {project.description && (
              <p className="mt-3 max-w-3xl text-[13.5px] leading-relaxed text-white/80">
                {project.description}
              </p>
            )}
          </div>
        </header>

        <div className="relative z-10 mx-auto w-full max-w-7xl px-4 pt-7 sm:px-8">
          {project.ongoingDemonstration && (
            <p className="mb-4 rounded-xl border border-border-muted bg-surface/90 px-4 py-3 text-sm text-navy">
              Local demonstration for October 15–November 6, 2026. Bid opening is complete and technical review is in progress.
            </p>
          )}
          {project.historicalDemonstration && (
            <p className="mb-4 rounded-xl border border-border-muted bg-surface/90 px-4 py-3 text-sm text-navy">
              Implementation, acceptance and payment figures are historical demonstration records.
            </p>
          )}
          {project.clientReportedStatus && (
            <div className="mb-4 rounded-xl border border-border-muted bg-surface/90 px-4 py-3 text-sm text-navy">
              <p><strong>Client-reported status</strong> · {project.clientReportedStatus}</p>
              {project.clientReportedStatus === 'Awarded / For implementation' && project.documentedThrough && (
                <p className="mt-1">The local workflow remains at the recovered requisition draft. The client reports later procurement milestones.</p>
              )}
            </div>
          )}
          {project.historicalAward && (
            <section className="mb-4 rounded-2xl border border-border-muted bg-surface/92 p-4 shadow-xs" aria-label="Award record">
              <p className="text-sm text-navy">The client form documents this procurement through receipt of the Notice of Award.</p>
              {project.clientReportedStatus && !project.contractNo && <p className="mt-2 text-sm text-navy">Contract, delivery, acceptance and payment records are unavailable.</p>}
              <p className="mt-2 text-sm text-navy">{project.historicalAward.resolutionNumber} · Supplier receipt {project.historicalAward.supplierReceivedAt}</p>
              {project.historicalAward.supplierMismatch && (
                <p className="mt-2 text-sm text-navy">Supplier names differ in the source. Registered supplier: {project.historicalAward.registeredSupplier}. Recommended supplier: {project.historicalAward.recommendedSupplier}.</p>
              )}
            </section>
          )}
          {project.reportedAward && (
            <section className="mb-4 rounded-2xl border border-border-muted bg-surface/92 p-4 text-sm text-navy shadow-xs" aria-label="Client-reported award">
              <p className="font-semibold">Client-reported Notice of Award</p>
              <p className="mt-1">{project.reportedAward.noaNumber} · {shortDate(project.reportedAward.noaDate)} · {peso(project.reportedAward.amount)}</p>
              <p className="mt-1">{project.reportedAward.recommendedSupplier} · {project.reportedAward.resolutionNumber}</p>
              <p className="mt-1">Receipt reported on {shortDate(project.reportedAward.supplierReceivedAt)}. Signed supporting records are unavailable for verification.</p>
            </section>
          )}
          {project.demonstration && (
            <section className="mb-4 rounded-2xl border border-border-muted bg-surface/92 p-4 shadow-xs" aria-label="Completed demonstration scenario">
              <h2 className="font-bold text-navy">Completed demonstration</h2>
              <p className="mt-2 text-sm text-navy">{project.demonstration.notice}</p>
              <p className="mt-2 text-sm text-navy">Source: {project.demonstration.source}</p>
              <ol className="mt-3 space-y-2 text-sm text-navy">
                {project.demonstration.milestones.map((milestone) => <li key={milestone.stage}><strong>{milestone.stage} — {milestone.status}:</strong> {milestone.detail}</li>)}
              </ol>
            </section>
          )}

          {/* At-a-glance Financial Summary Strip */}
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border-muted bg-border-muted shadow-xs lg:grid-cols-4">
            <div className="min-w-0 bg-surface px-3.5 py-3.5 sm:px-5 sm:py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.05em] text-text-secondary uppercase sm:text-[11px]">Approved Budget</p>
              <p className="tabular-nums mt-1 break-words text-[16.5px] font-bold tracking-[-0.02em] text-navy sm:mt-1.5 sm:text-[21px]">
                {peso(financials.budget)}
              </p>
            </div>
            <div className="min-w-0 bg-surface px-3.5 py-3.5 sm:px-5 sm:py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.05em] text-text-secondary uppercase sm:text-[11px]">
                {financials.contractAmount != null ? 'Contract Amount' : 'Awarded Amount'}
              </p>
              <p className="tabular-nums mt-1 break-words text-[16.5px] font-bold tracking-[-0.02em] text-navy sm:mt-1.5 sm:text-[21px]">
                {peso(financials.contractAmount ?? financials.awardedAmount)}
              </p>
            </div>
            <div className="min-w-0 bg-surface px-3.5 py-3.5 sm:px-5 sm:py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.05em] text-text-secondary uppercase sm:text-[11px]">Gross Expenses</p>
              <p className="tabular-nums mt-1 break-words text-[16.5px] font-bold tracking-[-0.02em] text-navy sm:mt-1.5 sm:text-[21px]">
                {project.clientReportedStatus && !records.payments.length ? 'Not available' : peso(financials.grossExpenses)}
              </p>
            </div>
            <div className="min-w-0 bg-surface px-3.5 py-3.5 sm:px-5 sm:py-4">
              <p className="text-[10.5px] font-semibold tracking-[0.05em] text-text-secondary uppercase sm:text-[11px]">Public Savings</p>
              <p className={`tabular-nums mt-1 break-words text-[16.5px] font-bold tracking-[-0.02em] sm:mt-1.5 sm:text-[21px] ${financials.savings > 0 ? 'text-success' : 'text-navy'}`}>
                {financials.savings !== null ? peso(financials.savings) : '—'}
              </p>
            </div>
          </div>

        {/* Lifecycle stepper — the whole journey at a glance, from request to
            completion, with the stage actually reached marked. */}
        <section className="mt-5 overflow-hidden rounded-2xl border border-border-muted bg-surface shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-muted px-5 py-3.5">
            <h2 className="text-[13.5px] font-semibold text-navy">Project Lifecycle</h2>
            <span className="rounded-full bg-sidebar px-3 py-0.5 text-[11px] font-semibold tracking-[0.03em] text-text-secondary uppercase">
              {project.reportedAward ? `Local record · ${project.phaseLabel}` : project.documentedThrough ? `Client reports through ${project.documentedThrough.toLowerCase()}` : `${project.phaseLabel} · ${project.progressPercent}%`}
            </span>
          </div>
          <ol className="grid gap-x-5 gap-y-5 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
            {project.demonstration && <p className="mb-3 text-sm text-navy">Official record progress below is separate from the completed demonstration milestones above.</p>}
            {project.phases.map((phase) => (
              <li key={phase.key} className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${
                    phase.current
                      ? 'border-navy bg-accent text-accent-fg'
                      : phase.reached
                        ? 'border-success/30 bg-success/10 text-success'
                        : 'border-border-muted bg-surface text-navy'
                  }`}
                >
                  {phase.reached && !phase.current ? <Check size={13} /> : null}
                </span>
                <div className="min-w-0">
                  <p
                    className={`text-[13px] font-semibold ${
                      phase.reached ? 'text-navy' : 'text-navy'
                    }`}
                  >
                    {phase.label}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-snug text-navy">{phase.detail}</p>
                  {phase.evidence === 'clientReported' && <p className="mt-0.5 text-[11px] text-text-secondary">Client-reported</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>

        <nav className="mt-6 grid w-full grid-cols-3 gap-1 rounded-2xl border border-border-muted bg-surface p-1 shadow-xs sm:inline-flex sm:w-auto sm:gap-0.5 sm:rounded-full" aria-label="Project sections">
          {TABS.map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setTab(item.key)}
              aria-pressed={tab === item.key}
              className={`flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl px-2 py-2 text-center text-[12px] font-medium whitespace-nowrap transition-colors active:scale-[0.98] sm:min-h-0 sm:gap-2 sm:rounded-full sm:px-4 sm:py-1.5 sm:text-[13px] ${
                tab === item.key
                  ? 'bg-accent text-accent-fg shadow-xs'
                  : 'text-navy hover:bg-navy-tint hover:text-navy'
              }`}
            >
              <item.icon size={14} className="shrink-0" aria-hidden="true" />
              {item.key === 'timeline' ? (
                <span>
                  <span className="sr-only sm:not-sr-only">Transparency </span>Timeline
                </span>
              ) : (
                <span>{item.label}</span>
              )}
              {item.key === 'documents' && documents.length > 0 && (
                <span className={tab === item.key ? 'text-white/80' : 'text-text-secondary'}>{documents.length}</span>
              )}
            </button>
          ))}
        </nav>

        {tab === 'overview' && (
          <div className="mt-4 flex flex-col gap-4">
            <Section title="Budget and Financial Information" icon={FileText}>
              <div className="grid gap-5 px-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Planned procurement (ABC)" value={peso(financials.budget)} />
                <Field label="Awarded Amount" value={peso(financials.awardedAmount)} />
                <Field label="Contract Amount" value={peso(financials.contractAmount)} />
                <Field label="Gross expenses" value={project.clientReportedStatus && !records.payments.length ? 'Not available' : peso(financials.grossExpenses)} />
              </div>

              {(!project.clientReportedStatus || financials.allocated > 0 || records.payments.length > 0) && <div className="grid gap-5 border-t border-border-muted px-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Approved allocation" value={peso(financials.allocated)} />
                <Field label="Obligations" value={peso(financials.obligated)} />
                <Field label="Supplier net paid" value={peso(financials.supplierPaid)} />
                <Field label="Taxes withheld" value={peso(financials.taxesWithheld)} />
                <Field label="Outstanding retention" value={peso(financials.outstandingRetention)} />
                <Field label="Unpaid obligations" value={peso(financials.unpaid)} />
                <Field label="Remaining project funds" value={peso(financials.remainingFunds)} />
                <Field label="Available within allocation" value={peso(financials.available)} />
              </div>}
              {project.clientReportedStatus && <p className="px-4 pb-4 text-xs text-text-secondary">Fund source as reported by the client · {project.fundSource ?? 'Not available'}</p>}
              {project.reportedExpenseClass && <p className="px-4 pb-4 text-xs text-text-secondary">Expense class as reported by the client · {project.reportedExpenseClass}</p>}
              {!project.clientReportedStatus && <p className="px-4 pb-4 text-xs text-text-secondary">Remaining funds are allocation less gross expenses. Withheld taxes and retention remain liabilities; unused balances require approved financial closeout before reuse.</p>}
              {financials.savings !== null && (
                <div className="grid gap-5 border-t border-border-muted px-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Field
                    label="Approved contract savings"
                    value={`${peso(financials.savings)}${
                      financials.savingsPercent !== null ? ` (${financials.savingsPercent}%)` : ''
                    }`}
                  />
                  <Field label="Fund source" value={project.fundSource} />
                  <Field
                    label="Allocation utilisation"
                    value={`${financials.utilisationPercent}% of allocation spent`}
                  />
                  <Field label="Awarded to" value={project.awardedTo} />
                </div>
              )}

              <div className="grid gap-5 border-t border-border-muted px-4 py-4 sm:grid-cols-2 lg:grid-cols-4">
                <Field label="Notice of Award" value={project.noaNumber} mono />
                <Field label="Date of award" value={shortDate(project.noaDate)} />
                <Field label="Contract number" value={project.contractNo} mono />
                <Field
                  label="Target schedule"
                  value={`${project.targetStartQuarter} → ${project.targetCompletionQuarter} ${project.fiscalYear}`}
                />
              </div>
            </Section>

            <Section title="Purchase Requisitions" icon={LayoutList}>
              <RecordTable
                empty="No requisition has been raised for this project yet."
                rows={records.requisitions}
                columns={[
                  [
                    'PR Number',
                    (row) => <span className="font-mono text-xs text-navy">{row.prNumber}</span>,
                    (row) => row.prNumber,
                  ],
                  ['Amount', (row) => peso(row.totalAmount), (row) => Number(row.totalAmount ?? 0)],
                  ['Date required', (row) => shortDate(row.dateRequired), (row) => row.dateRequired],
                  ['Status', (row) => readable(row.status), (row) => row.status],
                ]}
              />
            </Section>

            <Section title="Solicitations" icon={LayoutList}>
              <RecordTable
                empty="This project has not been advertised for bidding yet."
                rows={records.solicitations}
                columns={[
                  [
                    'Reference',
                    (row) => <span className="font-mono text-xs text-navy">{row.referenceNo}</span>,
                    (row) => row.referenceNo,
                  ],
                  ['Mode', (row) => row.mode ?? '—', (row) => row.mode],
                  ['ABC', (row) => peso(row.abc), (row) => Number(row.abc ?? 0)],
                  ['Published', (row) => shortDate(row.publishDate), (row) => row.publishDate],
                  ['Closing', (row) => shortDate(row.closingDate), (row) => row.closingDate],
                  ['Bids', (row) => row.bidsReceived, (row) => Number(row.bidsReceived ?? 0)],
                  ['Status', (row) => readable(row.status), (row) => row.status],
                ]}
              />
            </Section>

            <Section title="Awards and Contracts" icon={LayoutList}>
              <RecordTable
                empty="No award has been issued for this project yet."
                rows={records.awards}
                columns={[
                  [
                    'NOA',
                    (row) => <span className="font-mono text-xs text-navy">{row.noaNumber}</span>,
                    (row) => row.noaNumber,
                  ],
                  ['Date', (row) => shortDate(row.noaDate), (row) => row.noaDate],
                  ['Amount', (row) => peso(row.amount), (row) => Number(row.amount ?? 0)],
                  ['Awarded to', (row) => row.awardedTo ?? '—', (row) => row.awardedTo],
                  ['Status', (row) => readable(row.status), (row) => row.status],
                ]}
              />
              {records.contracts.length > 0 && (
                <RecordTable
                  empty=""
                  rows={records.contracts}
                  columns={[
                    [
                      'Contract',
                      (row) => <span className="font-mono text-xs text-navy">{row.contractNo}</span>,
                      (row) => row.contractNo,
                    ],
                    ['Amount', (row) => peso(row.amount), (row) => Number(row.amount ?? 0)],
                    ['Start', (row) => shortDate(row.startDate), (row) => row.startDate],
                    ['Delivery due', (row) => shortDate(row.deliveryDeadline), (row) => row.deliveryDeadline],
                    ['Status', (row) => readable(row.status), (row) => row.status],
                  ]}
                />
              )}
            </Section>

            <Section title="Delivery and Payment" icon={LayoutList}>
              <RecordTable
                empty="No delivery has been reported for this project yet."
                rows={records.deliveries}
                columns={[
                  ['Description', (row) => row.description ?? '—', (row) => row.description],
                  ['Delivered', (row) => shortDate(row.deliveredAt), (row) => row.deliveredAt],
                  ['Inspected', (row) => shortDate(row.inspectedAt), (row) => row.inspectedAt],
                  ['Status', (row) => readable(row.status), (row) => row.status],
                ]}
              />
              {records.payments.length > 0 && (
                <RecordTable
                  empty=""
                  rows={records.payments}
                  columns={[
                    [
                      'Disbursement',
                      (row) => <span className="font-mono text-xs text-navy">{row.disbursementNo}</span>,
                      (row) => row.disbursementNo,
                    ],
                    ['Amount', (row) => peso(row.amount), (row) => Number(row.amount ?? 0)],
                    ['Released', (row) => shortDate(row.releasedAt), (row) => row.releasedAt],
                    ['Status', (row) => readable(row.status), (row) => row.status],
                  ]}
                />
              )}
            </Section>
          </div>
        )}

        {tab === 'timeline' && (
          <div className="mt-4">
            <Section title="Complete Project Timeline" icon={History}>
              {extrasLoading ? (
                <p role="status" className="px-4 py-10 text-center text-[13px] text-navy">Loading timeline…</p>
              ) : extras.timelineFailed ? (
                <div role="alert" className="px-4 py-10 text-center text-sm text-danger">
                  <p>The timeline could not be loaded. Please try again.</p>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={retryExtras}>Retry</Button>
                </div>
              ) : timeline ? (
                <ProjectTimeline
                  events={timeline.events}
                  disclosure={timeline.disclosure}
                  phases={timeline.phases}
                />
              ) : (
                <p className="px-4 py-10 text-center text-[13px] text-navy">Loading timeline…</p>
              )}
            </Section>
          </div>
        )}

        {tab === 'documents' && (
          <div className="mt-4">
            <Section title="Supporting Documents" icon={Paperclip}>
              {extrasLoading ? (
                <p role="status" className="px-4 py-10 text-center text-[13px] text-navy">Loading documents…</p>
              ) : extras.documentsFailed ? (
                <div role="alert" className="px-4 py-10 text-center text-sm text-danger">
                  <p>Documents could not be loaded. Please try again.</p>
                  <Button variant="secondary" size="sm" className="mt-3" onClick={retryExtras}>Retry</Button>
                </div>
              ) : documents.length === 0 ? (
                <div className="px-4 py-10 text-center">
                  <p className="text-[13px] text-navy">
                    No public documents are attached to this project.
                  </p>
                  <p className="mx-auto mt-1.5 max-w-lg text-[12px] text-navy">
                    Only solicitation documents and signed contracts are published. Supplier eligibility files
                    and bid submissions are not public records.
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-border-muted">
                  {documents.map((document) => (
                    <li
                      key={document.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="flex min-w-0 items-start gap-2 text-[13px] font-medium text-navy">
                          <FileText size={14} className="shrink-0 text-navy" />
                          <span className="min-w-0 break-words">{document.label ?? document.filename}</span>
                        </p>
                        <p className="mt-0.5 break-words text-[11px] text-navy">
                          {document.filename} · {Math.max(1, Math.round(document.sizeBytes / 1024))} KB ·
                          attached to {document.attachedTo} · {shortDate(document.uploadedAt)}
                        </p>
                        <p
                          className="mt-0.5 font-mono text-[10px] break-all text-navy"
                          title="SHA-256 checksum — verify your download matches the published file"
                        >
                          {document.checksum.slice(0, 32)}…
                        </p>
                      </div>
                      <a
                        href={publicApi.projectDocumentUrl(project.id, document.id)}
                        className="flex min-h-11 w-full shrink-0 items-center justify-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-4 py-2 text-[12.5px] font-semibold text-accent transition-colors active:scale-[0.98] hover:bg-accent hover:text-accent-fg sm:min-h-10 sm:w-auto sm:py-1.5 sm:text-[12px]"
                      >
                        <Download size={13} /> Download PDF
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </Section>
          </div>
        )}
        </div>
      </main>

      <PublicFooter transparencyFooter={branding?.transparencyFooter} systemName={branding?.systemName} />
    </div>
  )
}
