import { publicProjectStatus } from '../../utils/publicProjectStatus'
import { currentFiscalYear } from '../../utils/fiscalYear'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  Search,
  ArrowRight,
  ArrowDownRight,
  FileWarning,
  Building2,
  CheckCircle2,
  Loader2,
  CalendarClock,
  Scale,
  Lock,
  FileCheck2,
  SlidersHorizontal,
  ChevronDown,
  Plus,
  ShieldCheck,
  LayoutGrid,
  Table as TableIcon,
  FileText,
  Megaphone,
  Users,
} from 'lucide-react'
import * as publicApi from '../../api/publicProjects'
import { fetchPublicBranding } from '../../api/settings'
import PublicHeader from '../../components/public/PublicHeader'
import PublicFooter from '../../components/public/PublicFooter'
import PublicAmbientCanvas from '../../components/public/PublicAmbientCanvas'
import Pagination from '../../components/ui/Pagination'
import ResponsiveSelect from '../../components/ui/ResponsiveSelect'
import { usePagination } from '../../components/ui/usePagination'

const AnnouncementFeed = lazy(() => import('../../components/public/AnnouncementFeed'))
const ContactPanel = lazy(() => import('../../components/public/ContactPanel'))

const peso = (value) =>
  value === null || value === undefined
    ? '—'
    : `₱${Number(value).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const compactPeso = (value) => {
  if (value === null || value === undefined) return '—'
  const n = Number(value)
  if (n >= 1_000_000_000) return `₱${(n / 1_000_000_000).toFixed(2)}B`
  if (n >= 1_000_000) return `₱${(n / 1_000_000).toFixed(2)}M`
  return peso(n)
}

const formatPublicUpdate = (value) => {
  if (!value || Number.isNaN(new Date(value).getTime())) return null
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(value))
}

const CATEGORY_STYLES = {
  completed: {
    label: 'Completed',
    chip: 'bg-success/12 text-success border border-success/20',
    text: 'text-success',
    icon: CheckCircle2,
  },
  awarded: {
    label: 'Awarded',
    chip: 'bg-info-soft text-info border border-info/20',
    text: 'text-info',
    icon: FileCheck2,
  },
  ongoing: {
    label: 'Ongoing',
    chip: 'bg-warning/12 text-warning border border-warning/25',
    text: 'text-warning',
    icon: Loader2,
  },
  upcoming: {
    label: 'Upcoming',
    chip: 'bg-sidebar text-navy border border-border-muted',
    text: 'text-navy',
    icon: CalendarClock,
  },
}

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'completed', label: 'Completed' },
  { key: 'ongoing', label: 'Ongoing' },
  { key: 'awarded', label: 'Awarded' },
  { key: 'upcoming', label: 'Upcoming' },
]

const CATEGORY_ORDER = { completed: 0, ongoing: 1, awarded: 2, upcoming: 3 }

const SORT_OPTIONS = [
  { key: 'newest', label: 'Newest first' },
  { key: 'budget', label: 'Largest budget' },
  { key: 'title', label: 'Title A–Z' },
]

const LIFECYCLE_STAGE_COUNT = 8

// Home spotlight: surfaces one open bidding call and one recent award right
// beneath the hero so visitors immediately see current activity.
function HomeSpotlight({ projects, announcements }) {
  const openCall =
    (announcements ?? []).find(
      (entry) => entry?.source === 'solicitation' && entry?.closingInDays !== null && entry.closingInDays >= 0
    ) ??
    (announcements ?? []).find((entry) => entry?.source === 'solicitation') ??
    null
  const recentAward =
    (projects ?? []).find((project) => project?.awardedTo && project.recordSource !== 'academic') ?? null

  if (!openCall && !recentAward) return null

  const hasBoth = Boolean(openCall && recentAward)

  return (
    <section
      aria-label="Highlights"
      className={`mt-6 grid gap-4 ${hasBoth ? 'md:grid-cols-2' : 'grid-cols-1'}`}
    >
      {openCall && (
        <Link
          to={openCall.projectId ? `/projects/${openCall.projectId}` : '/?view=announcements'}
          className="group flex flex-col justify-between rounded-2xl border border-border-muted bg-surface p-5 shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-success/12 px-2.5 py-0.5 text-[11px] font-semibold text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" aria-hidden="true" />
                Open bidding now
              </span>
              {openCall.referenceNo && (
                <span className="font-mono text-[11px] text-text-faint">{openCall.referenceNo}</span>
              )}
            </div>
            <h3 className="mt-3 line-clamp-2 text-[15.5px] font-semibold text-navy group-hover:text-accent">
              {openCall.title}
            </h3>
            {openCall.implementingUnit && (
              <p className="mt-1 text-[12.5px] text-text-secondary">{openCall.implementingUnit}</p>
            )}
          </div>
          <p className="tabular-nums mt-4 flex items-center justify-between border-t border-border-muted/70 pt-3 text-[12.5px] font-medium text-navy">
            <span>
              {openCall.closingInDays !== null && openCall.closingInDays >= 0
                ? `Closes in ${openCall.closingInDays}d • ${openCall.closingDate ? new Date(openCall.closingDate).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''}`
                : 'See announcement for deadline'}
            </span>
            <ArrowRight size={14} className="text-text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
          </p>
        </Link>
      )}
      {recentAward && (
        <Link
          to={`/projects/${recentAward.id}`}
          className="group flex flex-col justify-between rounded-2xl border border-border-muted bg-surface p-5 shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md"
        >
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-info-soft px-2.5 py-0.5 text-[11px] font-semibold text-info">
                {recentAward.clientReportedStatus ? 'Notice of Award' : 'Recently awarded'}
              </span>
              {recentAward.referenceNo && (
                <span className="font-mono text-[11px] text-text-faint">{recentAward.referenceNo}</span>
              )}
            </div>
            <h3 className="mt-3 line-clamp-2 text-[15.5px] font-semibold text-navy group-hover:text-accent">
              {recentAward.projectTitle}
            </h3>
            {recentAward.awardedTo && (
              <p className="mt-1 text-[12.5px] text-text-secondary">{recentAward.awardedTo}</p>
            )}
          </div>
          <p className="tabular-nums mt-4 flex items-center justify-between border-t border-border-muted/70 pt-3 text-[13px] font-semibold text-navy">
            <span>
              {compactPeso(
                (recentAward.clientReportedStatus
                  ? recentAward.financials?.awardedAmount
                  : recentAward.financials?.contractAmount) ?? recentAward.financials?.budget
              )}
            </span>
            <ArrowRight size={14} className="text-text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent" aria-hidden="true" />
          </p>
        </Link>
      )}
    </section>
  )
}

function SearchField({
  value,
  onChange,
  className = '',
  bare = false,
  heroPill = false,
  id = 'portal-search',
}) {
  return (
    <div className={`relative ${className}`} role="search">
      <label htmlFor={id} className="sr-only">
        Search procurement records by reference, title, office, or barangay
      </label>
      <Search
        size={17}
        className={`pointer-events-none absolute top-1/2 left-4 -translate-y-1/2 ${
          heroPill ? 'text-white/75' : 'text-text-secondary'
        }`}
        aria-hidden="true"
      />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Search projects, reference numbers, or offices..."
        aria-label="Search procurement records by reference, title, office, or barangay"
        className={`min-h-11 w-full py-2.5 pr-4 pl-11 text-[16px] transition-colors focus:outline-none sm:text-[14px] ${
          heroPill
            ? 'rounded-full bg-transparent text-white caret-white [color-scheme:dark] placeholder:text-white/70'
            : bare
              ? 'rounded-md bg-transparent text-navy placeholder:text-text-secondary focus:ring-2 focus:ring-accent/15'
              : 'rounded-full border border-border-strong bg-surface text-navy placeholder:text-text-secondary shadow-xs focus:border-accent focus:ring-2 focus:ring-accent/15'
        }`}
      />
    </div>
  )
}

function Highlighted({ text, query }) {
  if (!text || !query) return <>{text}</>
  const needle = query.trim().toLowerCase()
  if (!needle) return <>{text}</>
  const haystack = String(text)
  const index = haystack.toLowerCase().indexOf(needle)
  if (index === -1) return <>{text}</>
  return (
    <>
      {haystack.slice(0, index)}
      <mark className="rounded-sm bg-warning/20 px-0.5 text-inherit">
        {haystack.slice(index, index + needle.length)}
      </mark>
      {haystack.slice(index + needle.length)}
    </>
  )
}

// ── HERO FROSTED GLASS KPI CARDS (Concept A) ────────────────────────────────
function HeroGlassMetrics({ overview, savings, releaseRate }) {
  const total = overview?.totalProjects ?? 0
  const segments = [
    { key: 'completed', value: overview?.completed ?? 0, className: 'bg-emerald-400' },
    { key: 'ongoing', value: overview?.ongoing ?? 0, className: 'bg-amber-300' },
    { key: 'awarded', value: overview?.awarded ?? 0, className: 'bg-sky-300' },
    { key: 'upcoming', value: overview?.upcoming ?? 0, className: 'bg-white/40' },
  ]

  const contractedDetail = overview?.contractedProjects
    ? overview?.awardedOnlyCount > 0
      ? `${overview.signedContractCount ?? 0} signed contract${overview.signedContractCount === 1 ? '' : 's'} · ${overview.awardedOnlyCount} Notice${overview.awardedOnlyCount === 1 ? '' : 's'} of Award`
      : `Across ${overview.contractedProjects} awarded ${overview.contractedProjects === 1 ? 'project' : 'projects'}`
    : 'No awards published yet'

  const expenseDetail = savings
    ? `${compactPeso(savings)} recognized public savings`
    : releaseRate !== null
      ? `${releaseRate}% of contracted · ${compactPeso(overview?.totalSupplierPaid ?? 0)} net paid`
      : 'Includes supplier payments & deductions'

  const cardClass =
    'flex min-w-0 flex-col rounded-2xl border border-white/24 bg-[#07211b]/62 px-3.5 py-3 text-left shadow-[0_14px_38px_rgba(0,0,0,0.24)] backdrop-blur-md transition-colors hover:bg-[#07211b]/72 sm:bg-[#07211b]/56 sm:px-5 sm:py-4 sm:backdrop-blur-xl'

  return (
    <section
      aria-label="Key figures"
      className="mx-auto mt-6 grid max-w-5xl grid-cols-2 gap-2.5 sm:mt-9 sm:grid-cols-3 sm:gap-3.5"
    >
      <div className={cardClass}>
        <p className="text-[11px] font-medium text-white/80 sm:text-[12px]">Total Budget</p>
        <p className="tabular-nums mt-1 text-[22px] leading-none font-bold tracking-[-0.03em] text-white sm:mt-1.5 sm:text-[32px]">
          {overview ? compactPeso(overview.totalBudget) : '—'}
        </p>
        <p className="mt-1.5 text-[11px] leading-snug text-white/75 sm:mt-2 sm:text-[12px]">
          {overview
            ? `${total} published ${total === 1 ? 'project' : 'projects'}`
            : 'Loading records…'}
        </p>
        {total > 0 && (
          <div
            className="mt-2 flex h-1 overflow-hidden rounded-full bg-white/15 sm:mt-2.5"
            role="img"
            aria-label={`${overview?.completed ?? 0} completed, ${overview?.ongoing ?? 0} ongoing, ${overview?.awarded ?? 0} awarded, ${overview?.upcoming ?? 0} upcoming`}
          >
            {segments.map((s) => (
              <span key={s.key} className={s.className} style={{ width: `${(s.value / total) * 100}%` }} />
            ))}
          </div>
        )}
      </div>

      <div className={cardClass}>
        <p className="text-[11px] font-medium text-white/80 sm:text-[12px]">Total Contracted</p>
        <p className="tabular-nums mt-1 text-[22px] leading-none font-bold tracking-[-0.03em] text-white sm:mt-1.5 sm:text-[32px]">
          {overview ? compactPeso(overview.totalContracted) : '—'}
        </p>
        <p className="mt-1.5 text-[11px] leading-snug text-white/75 sm:mt-2 sm:text-[12px]">{contractedDetail}</p>
      </div>

      <div className={`${cardClass} col-span-2 sm:col-span-1`}>
        <p className="text-[11px] font-medium text-white/80 sm:text-[12px]">Gross Expenses</p>
        <p className="tabular-nums mt-1 text-[22px] leading-none font-bold tracking-[-0.03em] text-white sm:mt-1.5 sm:text-[32px]">
          {overview ? compactPeso(overview.totalGrossExpenses) : '—'}
        </p>
        <p className="mt-1.5 flex items-center gap-1 text-[11.5px] leading-snug text-emerald-200/95 sm:mt-2 sm:text-[12px]">
          {savings && <ArrowDownRight size={13} className="shrink-0" aria-hidden="true" />}
          <span>{expenseDetail}</span>
        </p>
      </div>
    </section>
  )
}

// Quick Citizen Orientation Strip: tells first-time visitors immediately what
// lives where without adding bloat or burying the records.
function QuickOrientationRail({ totalProjects }) {
  const paths = [
    {
      icon: FileText,
      kicker: 'Step 01 · Public Ledger',
      title: `Explore ${totalProjects || 'all'} Published Projects`,
      desc: 'Inspect approved budgets, Notices of Award, signed contracts, and disbursements.',
      to: '#records',
      anchor: true,
    },
    {
      icon: Megaphone,
      kicker: 'Step 02 · Open Bidding',
      title: 'Announcements & Notices',
      desc: 'Check active invitations to bid, registration cutoffs, and BAC public bulletins.',
      to: '/?view=announcements',
    },
    {
      icon: Users,
      kicker: 'Step 03 · Accountability',
      title: 'Meet Accountable Officials',
      desc: 'See the Mayor, 5/5 BAC committee, Secretariat, Budget & Accounting officers.',
      to: '/?view=officials',
    },
  ]

  const cardClass =
    'group flex items-start gap-3.5 rounded-2xl border border-border-muted bg-surface p-4 shadow-xs transition-[transform,border-color,box-shadow] duration-200 active:scale-[0.99] hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md'

  return (
    <section aria-label="Quick portal guide" className="mt-5 grid gap-3 md:grid-cols-3">
      {paths.map((item) => {
        const Icon = item.icon
        const inner = (
          <>
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent/18 bg-accent/10 text-accent transition-colors group-hover:bg-accent group-hover:text-accent-fg">
              <Icon size={17} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[10.5px] font-semibold tracking-[0.06em] text-text-faint uppercase">
                {item.kicker}
              </p>
              <p className="mt-0.5 flex items-center justify-between gap-2 text-[14px] font-semibold text-navy group-hover:text-accent">
                <span className="truncate">{item.title}</span>
                <ArrowRight
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 text-text-faint transition-transform group-hover:translate-x-0.5 group-hover:text-accent"
                />
              </p>
              <p className="mt-1 text-[12px] leading-relaxed text-text-secondary">{item.desc}</p>
            </div>
          </>
        )
        return item.anchor ? (
          <a key={item.title} href={item.to} className={cardClass}>
            {inner}
          </a>
        ) : (
          <Link key={item.title} to={item.to} className={cardClass}>
            {inner}
          </Link>
        )
      })}
    </section>
  )
}

// ── UNIFIED FULL-BLEED TOP HERO BANNER FOR ALL CONNECTED PUBLIC VIEWS ────────
// Keeps the transparent floating glass header 100% consistent across Home,
// Projects, Announcements, Officials, and About.
function SectionBanner({ view, lguName, totalProjects, officialCount, overview }) {
  const municipality = lguName || 'Municipality of Roxas, Oriental Mindoro'

  const meta = {
    projects: {
      image: '/images/roxas-municipal-hall.webp',
      objectPos: 'object-[center_36%]',
      eyebrow: `Full Public Ledger · ${municipality}`,
      title: 'Published Procurement Records',
      sub: `${totalProjects} published procurement ${totalProjects === 1 ? 'record' : 'records'} — inspect budgets, awards, signed contracts, and supplier payments.`,
      pill: null,
    },
    announcements: {
      image: '/images/roxas-coast-hero.jpg',
      objectPos: 'object-[center_45%]',
      eyebrow: `Official Notices · ${municipality}`,
      title: 'Announcements & Open Bidding',
      sub: 'Live procurement invitations, registration deadlines, and official notices published by the Bids and Awards Committee.',
      pill: 'RA 12009 · Open Bidding Board',
    },
    officials: {
      image: '/images/roxas-municipal-hall.webp',
      objectPos: 'object-[center_34%]',
      eyebrow: municipality,
      title: 'Accountable Municipal Officials',
      sub: 'Signatories and committee officers responsible for planning, bidding, award, accounting, and payment oversight under RA 12009.',
      pill:
        typeof officialCount === 'number'
          ? `${officialCount} Published Signatories · 5/5 BAC Quorum`
          : 'Official Signatory Directory',
    },
    about: {
      image: '/images/roxas-coast-hero.jpg',
      objectPos: 'object-[center_42%]',
      eyebrow: `RA 12009 Public Disclosure · ${municipality}`,
      title: 'About This Transparency Portal',
      sub: 'What is published, what is legally withheld during evaluation, how suppliers accredit at the BAC Secretariat, and how citizens report concerns.',
      pill: 'Open Access · No Account Required',
    },
  }[view]

  if (!meta) return null

  return (
    <section className="relative overflow-hidden bg-[#082019] pt-[calc(4.75rem+env(safe-area-inset-top))] pb-8 text-white sm:pt-28 sm:pb-12">
      <img
        src={meta.image}
        alt=""
        aria-hidden="true"
        decoding="async"
        fetchPriority="high"
        className={`pointer-events-none absolute inset-0 h-full w-full object-cover ${meta.objectPos} opacity-50`}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#061813]/82 via-[#08211a]/68 to-[#061914]/92"
      />

      <div className="relative z-10 mx-auto flex max-w-7xl flex-col gap-5 px-4 sm:gap-6 sm:px-8 lg:flex-row lg:items-end lg:justify-between">
        <div className="max-w-2xl">
          <p className="text-[11px] font-semibold tracking-[0.08em] text-emerald-200 uppercase">
            {meta.eyebrow}
          </p>
          <h1 className="mt-2 text-[clamp(1.65rem,3.8vw,2.6rem)]! leading-[1.1]! font-bold tracking-[-0.03em] text-white!">
            {meta.title}
          </h1>
          <p className="mt-2 text-[13.5px] leading-relaxed text-white/86 sm:mt-2.5 sm:text-[14px]">{meta.sub}</p>
        </div>

        {view === 'projects' && overview ? (
          <div className="grid shrink-0 grid-cols-3 gap-2 sm:gap-3">
            <div className="min-w-0 rounded-2xl border border-white/20 bg-[#07211b]/60 px-2.5 py-2 backdrop-blur-md sm:px-3.5 sm:py-2.5 sm:backdrop-blur-xl">
              <p className="truncate text-[9.5px] font-semibold tracking-[0.04em] text-white/75 uppercase sm:text-[10px] sm:tracking-[0.06em]">
                <span className="sm:hidden">Budget</span>
                <span className="hidden sm:inline">Total Budget</span>
              </p>
              <p className="tabular-nums mt-0.5 truncate text-[15px] font-bold text-white sm:text-[18px]">
                {compactPeso(overview.totalBudget)}
              </p>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/20 bg-[#07211b]/60 px-2.5 py-2 backdrop-blur-md sm:px-3.5 sm:py-2.5 sm:backdrop-blur-xl">
              <p className="truncate text-[9.5px] font-semibold tracking-[0.04em] text-white/75 uppercase sm:text-[10px] sm:tracking-[0.06em]">
                Contracted
              </p>
              <p className="tabular-nums mt-0.5 truncate text-[15px] font-bold text-white sm:text-[18px]">
                {compactPeso(overview.totalContracted)}
              </p>
            </div>
            <div className="min-w-0 rounded-2xl border border-white/20 bg-[#07211b]/60 px-2.5 py-2 backdrop-blur-md sm:px-3.5 sm:py-2.5 sm:backdrop-blur-xl">
              <p className="truncate text-[9.5px] font-semibold tracking-[0.04em] text-white/75 uppercase sm:text-[10px] sm:tracking-[0.06em]">
                Gross Paid
              </p>
              <p className="tabular-nums mt-0.5 truncate text-[15px] font-bold text-emerald-200 sm:text-[18px]">
                {compactPeso(overview.totalGrossExpenses)}
              </p>
            </div>
          </div>
        ) : meta.pill ? (
          <div className="inline-flex w-fit items-center gap-2 rounded-full border border-white/22 bg-[#07211b]/60 px-3.5 py-1.5 text-[11.5px] font-medium text-emerald-100 backdrop-blur-md sm:px-4 sm:py-2 sm:text-[12px] sm:backdrop-blur-xl">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            {meta.pill}
          </div>
        ) : null}
      </div>
    </section>
  )
}

function AboutPanel({ overview }) {
  const items = [
    {
      icon: Scale,
      title: 'What the law requires',
      body: 'RA 12009, the New Government Procurement Act, and its Implementing Rules require procurement information to be publicly accessible. This portal is how this municipality meets that — it is not a summary written after the fact, it is the record itself.',
    },
    {
      icon: Building2,
      title: 'What is published',
      body: 'Approved procurement plans, advertised biddings, awarded contracts, deliveries and payments. Each record carries the office that raised it and the officials who signed it, so a project can be traced from the plan it came from to the peso that paid for it.',
    },
    {
      icon: Lock,
      title: 'What is not published — and why',
      body: 'Drafts, internal remarks, evaluator scores and anything before an award are withheld. Publishing a bid under evaluation would let a competitor read it; publishing a draft would present a proposal as a decision. Records appear here once they are approved.',
    },
    {
      icon: FileCheck2,
      title: 'Becoming a bidder',
      body: 'Eligibility requirements are submitted in person at the BAC Secretariat office. The Secretariat checks each requirement, the Bids and Awards Committee determines eligibility, and Admin/IT issues the account. There is no online sign-up.',
    },
  ]

  const steps = [
    {
      n: '1',
      title: 'Visit the BAC Secretariat',
      body: 'Bring eligibility and accreditation documents in person during office hours.',
    },
    {
      n: '2',
      title: 'BAC verifies eligibility',
      body: 'The Secretariat checks each requirement; the BAC determines eligibility.',
    },
    {
      n: '3',
      title: 'Receive your bidder account',
      body: 'Admin/IT issues the account. Watch Announcements for open opportunities.',
    },
  ]

  return (
    <div className="mt-7 flex flex-col gap-5">
      <div className="grid gap-4 md:grid-cols-2">
        {items.map((item) => (
          <section
            key={item.title}
            className="rounded-2xl border border-border-muted bg-surface p-6 shadow-xs"
          >
            <span className="flex size-10 items-center justify-center rounded-xl bg-accent/10 text-accent">
              <item.icon size={18} />
            </span>
            <h2 className="mt-4 text-[16px] font-semibold text-navy">{item.title}</h2>
            <p className="mt-1.5 text-[13.5px] leading-relaxed text-text-secondary">{item.body}</p>
          </section>
        ))}
      </div>

      <section
        id="bidder"
        aria-label="How to become a bidder in three steps"
        className="scroll-mt-24 rounded-2xl border border-border-muted bg-surface p-6 shadow-xs"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold tracking-[0.07em] text-accent uppercase">
              Supplier Accreditation
            </p>
            <h2 className="mt-1 text-[18px] font-semibold text-navy">
              How to become a bidder in 3 steps
            </h2>
          </div>
          <p className="text-[12.5px] text-text-secondary">
            There is no online sign-up — accreditation happens at the counter.
          </p>
        </div>

        <ol className="mt-5 grid gap-3.5 sm:grid-cols-3">
          {steps.map((step) => (
            <li
              key={step.n}
              className="rounded-xl border border-border-muted/80 bg-sidebar/70 p-4"
            >
              <span className="flex size-7 items-center justify-center rounded-full bg-accent text-[12.5px] font-bold text-accent-fg">
                {step.n}
              </span>
              <p className="mt-3 text-[14px] font-semibold text-navy">{step.title}</p>
              <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">{step.body}</p>
            </li>
          ))}
        </ol>

        <p className="mt-4 text-[13px] text-text-secondary">
          Bring questions to the BAC Secretariat office in person. Check{' '}
          <Link
            to="/?view=announcements"
            className="font-semibold text-accent underline underline-offset-4 hover:opacity-80"
          >
            Announcements
          </Link>{' '}
          for calls that are open now.
        </p>
      </section>

      <section
        id="contact"
        className="scroll-mt-24 rounded-2xl border border-border-muted bg-surface p-6 shadow-xs"
      >
        <p className="text-[11px] font-semibold tracking-[0.07em] text-accent uppercase">
          Public Correspondence
        </p>
        <h2 className="mt-1 text-[18px] font-semibold text-navy">Found something wrong?</h2>
        <p className="mt-1.5 max-w-2xl text-[13.5px] leading-relaxed text-text-secondary">
          If a figure here does not match a document you hold, or a project is missing, tell the
          municipality. Reports are routed to the office responsible for the record concerned.
        </p>
        <div className="mt-5 border-t border-border-muted pt-5">
          <Suspense fallback={<div className="h-64 animate-pulse rounded-2xl bg-sidebar" />}>
            <ContactPanel />
          </Suspense>
        </div>
      </section>

      {overview?.lgu?.name && (
        <p className="text-[12.5px] text-text-secondary">
          Published by {overview.lgu.name} under RA 12009 and its Implementing Rules and Regulations.
        </p>
      )}
    </div>
  )
}

function RecordViewSwitch({ view, onChange }) {
  const optionClass = (key) =>
    `inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 ${
      view === key
        ? 'bg-surface text-navy shadow-xs'
        : 'text-text-secondary hover:text-navy'
    }`

  return (
    <div
      className="hidden items-center rounded-full border border-border-muted bg-sidebar p-0.5 md:inline-flex"
      role="group"
      aria-label="Choose record layout"
    >
      <button
        type="button"
        aria-pressed={view === 'grid'}
        onClick={() => onChange('grid')}
        className={optionClass('grid')}
      >
        <LayoutGrid size={13} aria-hidden="true" />
        Cards
      </button>
      <button
        type="button"
        aria-pressed={view === 'table'}
        onClick={() => onChange('table')}
        className={optionClass('table')}
      >
        <TableIcon size={13} aria-hidden="true" />
        Table
      </button>
    </div>
  )
}

// ── EDITORIAL STICKY-GUIDE + SMOOTH NUMBERED ACCORDION FAQ ──────────────────
function LandingFaq({ managedItems }) {
  const [openQuestion, setOpenQuestion] = useState(0)
  const defaultItems = [
    {
      question: 'What records can I find here?',
      answer:
        'Search approved procurement plans, advertised opportunities, awarded contracts, deliveries and payments. Use Projects for the full public record and Announcements for current notices.',
    },
    {
      question: 'Why can’t I see every bid or draft?',
      answer:
        'Drafts, internal remarks and bids under evaluation are withheld. Publishing them early could expose a competitor’s submission or present a proposal as an official decision.',
    },
    {
      question: 'How does a supplier become a bidder?',
      answer:
        'Bring eligibility and accreditation requirements to the BAC Secretariat in person. The BAC verifies eligibility, then Admin/IT issues an account. There is no online sign-up.',
    },
    {
      question: 'What if a published record looks wrong or incomplete?',
      answer:
        'Use the report form in About this portal. Your message is routed to the office responsible for the record so it can be reviewed through the official process.',
    },
  ]
  const items = Array.isArray(managedItems) ? managedItems : defaultItems

  return (
    <section
      id="landing-faq"
      aria-labelledby="landing-faq-title"
      className="mt-16 scroll-mt-24 border-t border-border-muted/85 pt-12"
    >
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(18rem,0.82fr)_minmax(0,1.35fr)] lg:gap-12">
        {/* Left Sticky Citizen Guide Column */}
        <div className="lg:sticky lg:top-24">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent/10 px-3 py-1 text-[11px] font-semibold tracking-[0.06em] text-accent uppercase">
            Citizen &amp; Bidder Guide
          </span>
          <h2
            id="landing-faq-title"
            className="mt-3 text-[clamp(1.65rem,3vw,2.15rem)]! leading-[1.12]! font-bold tracking-[-0.03em] text-navy"
          >
            Frequently Asked Questions
          </h2>
          <p className="mt-2.5 text-[14px] leading-relaxed text-text-secondary">
            Straightforward answers on how municipal spending is published under RA 12009, how
            suppliers get accredited, and how to flag a record discrepancy.
          </p>

          <div className="mt-6 rounded-2xl border border-border-muted bg-surface p-5 shadow-xs">
            <p className="text-[14px] font-semibold text-navy">
              Need a document or spotted a mismatch?
            </p>
            <p className="mt-1 text-[12.5px] leading-relaxed text-text-secondary">
              Messages are routed directly to the accountable municipal office or BAC Secretariat.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <Link
                to="/?view=about#contact"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-accent px-4 py-2 text-[13px] font-semibold text-accent-fg transition-opacity active:scale-[0.98] hover:opacity-90"
              >
                Write to BAC Secretariat
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <Link
                to="/?view=about#bidder"
                className="inline-flex min-h-11 items-center rounded-full border border-border-strong bg-surface px-4 py-2 text-[12.5px] font-medium text-navy transition-colors active:scale-[0.98] hover:bg-sidebar"
              >
                Bidder guide
              </Link>
            </div>
          </div>
        </div>

        {/* Right Numbered Smooth Accordions */}
        <div>
          {items.length === 0 ? (
            <p className="rounded-2xl border border-border-muted bg-surface px-5 py-4 text-[13px] text-text-secondary">
              No frequently asked questions have been published yet. You can still contact the BAC
              Secretariat using the card beside this notice.
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              {items.map((item, index) => {
                const open = openQuestion === index
                return (
                  <div
                    key={item.question}
                    className={`overflow-hidden rounded-2xl border bg-surface transition-[border-color,box-shadow] duration-200 ${
                      open
                        ? 'border-accent/40 shadow-[0_12px_32px_-20px_rgba(20,83,45,0.28)]'
                        : 'border-border-muted hover:border-border-strong'
                    }`}
                  >
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={`landing-faq-answer-${index}`}
                      onClick={() => setOpenQuestion((current) => (current === index ? null : index))}
                      className="flex min-h-16 w-full items-center gap-3.5 px-4 py-4 text-left focus-visible:rounded-2xl focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none sm:gap-4 sm:px-6"
                    >
                      <span
                        className={`tabular-nums font-mono text-[12px] font-semibold transition-colors ${
                          open ? 'text-accent' : 'text-text-faint'
                        }`}
                      >
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="flex-1 text-[14.5px] leading-snug font-semibold text-navy sm:text-[15px]">
                        {item.question}
                      </span>
                      <span
                        className={`flex size-8 shrink-0 items-center justify-center rounded-full transition-transform duration-200 ${
                          open
                            ? 'rotate-45 bg-accent text-accent-fg'
                            : 'bg-sidebar text-navy'
                        }`}
                      >
                        <Plus size={16} aria-hidden="true" />
                      </span>
                    </button>

                    <div
                      id={`landing-faq-answer-${index}`}
                      className={`grid transition-[grid-template-rows,opacity] duration-300 ease-out ${
                        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                      }`}
                    >
                      <div className="overflow-hidden">
                        <p className="border-t border-border-muted/70 px-4 pt-3.5 pb-5 text-[13.5px] leading-relaxed text-text-secondary sm:px-6 sm:pl-[3.6rem]">
                          {item.answer}
                        </p>
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}

const OFFICIAL_GROUPS = [
  {
    key: 'hope',
    heading: 'Head of the Procuring Entity',
    blurb: 'Approves awards and holds final accountability for each procurement.',
    roles: ['hope'],
  },
  {
    key: 'bac',
    heading: 'Bids and Awards Committee',
    blurb:
      'Advertises, receives and evaluates bids, and recommends the award. Quorum and composition follow RA 12009 and its IRR.',
    roles: ['bacChairperson', 'bacViceChairperson', 'bacMember', 'bacSecretariat', 'twgMember'],
  },
  {
    key: 'finance',
    heading: 'Budget, accounting and treasury',
    blurb: 'Certify that funds exist, obligate them against an appropriation, and release payment.',
    roles: ['budgetOfficer', 'municipalAccountant', 'municipalTreasurer'],
  },
  {
    key: 'oversight',
    heading: 'Planning and oversight',
    blurb: 'Prepare the procurement plan and audit how it was carried out.',
    roles: ['planningOfficer', 'internalAuditor'],
  },
]

function OfficialsPanel({ officials, failed }) {
  if (failed) {
    return (
      <div className="mt-7 flex flex-col items-center gap-2 rounded-2xl border border-border-muted bg-surface px-4 py-16 text-center">
        <FileWarning size={22} className="text-navy" />
        <p className="text-[15px] font-medium text-navy">The directory could not be loaded</p>
        <p className="max-w-md text-[13.5px] text-text-secondary">
          The transparency service is not responding. Please try again shortly.
        </p>
      </div>
    )
  }

  if (officials === null) {
    return (
      <div className="mt-7 grid gap-4 md:grid-cols-2">
        {[0, 1, 2, 3].map((key) => (
          <div
            key={key}
            className="h-44 animate-pulse rounded-2xl border border-border-muted bg-sidebar"
          />
        ))}
      </div>
    )
  }

  const groups = OFFICIAL_GROUPS.map((group) => ({
    ...group,
    members: officials.filter((official) => group.roles.includes(official.roleKey)),
  })).filter((group) => group.members.length > 0)

  const initials = (name) =>
    String(name ?? '')
      .replace(/^(Engr\.|Hon\.|Atty\.|Dr\.)\s+/i, '')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('') || '•'

  const scrollToContact = (event) => {
    event.preventDefault()
    window.location.hash = ''
    const target = document.getElementById('contact')
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' })
    } else {
      window.location.href = '/?view=about#contact'
    }
  }

  const hopeGroup = groups.find((g) => g.key === 'hope')
  const bacGroup = groups.find((g) => g.key === 'bac')
  const otherGroups = groups.filter((g) => g.key !== 'hope' && g.key !== 'bac')

  const renderGroupCard = (group) => (
    <section
      key={group.key}
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border-muted bg-surface p-4 shadow-xs sm:p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 text-[15.5px]! font-semibold text-navy sm:text-[16px]!">{group.heading}</h2>
        <span className="tabular-nums shrink-0 rounded-full bg-sidebar px-2.5 py-0.5 text-[11px] font-semibold text-text-secondary">
          {group.members.length}
        </span>
      </div>
      <p className="mt-1 text-[12.5px] leading-relaxed break-words text-text-secondary">{group.blurb}</p>

      <ul className="mt-4 flex min-w-0 flex-col divide-y divide-border-muted/70 border-t border-border-muted/80">
        {group.members.map((official) => (
          <li key={official.id} className="flex min-w-0 items-center gap-3 py-3">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent/18 bg-accent/10 text-[12px] font-bold text-accent"
            >
              {initials(official.name)}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-semibold text-navy">{official.name}</p>
              <p className="truncate text-[12px] text-text-secondary">{official.roleName}</p>
            </div>
            {official.officeCode && (
              <span className="max-w-[5.5rem] shrink-0 truncate rounded-full border border-border-muted bg-sidebar px-2 py-0.5 font-mono text-[10.5px] font-medium text-text-secondary sm:max-w-none sm:px-2.5">
                {official.officeCode}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  )

  return (
    <div className="mt-7 flex min-w-0 flex-col gap-5">
      {hopeGroup && renderGroupCard(hopeGroup)}

      <div className="grid min-w-0 items-start gap-4 md:grid-cols-2">
        {bacGroup && renderGroupCard(bacGroup)}
        <div className="flex min-w-0 flex-col gap-4">
          {otherGroups.map((group) => renderGroupCard(group))}
        </div>
      </div>

      <p className="text-[12.5px] leading-relaxed text-text-secondary">
        Positions currently filled, as recorded in this system. Contact details are not published —
        to write to the municipality, use the form under{' '}
        <a
          href="/?view=about#contact"
          onClick={scrollToContact}
          className="font-semibold text-accent underline underline-offset-4"
        >
          About
        </a>
        .
      </p>
    </div>
  )
}

// ── OPTION 3: TWO-ZONE TACTILE FINANCIAL CARD + SEGMENTED PROGRESS + REVEAL ─
function ProjectCard({ project, query = '', index = 0 }) {
  const cardRef = useRef(null)
  const [visible, setVisible] = useState(
    () =>
      typeof window === 'undefined' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      typeof IntersectionObserver === 'undefined'
  )

  useEffect(() => {
    if (visible) return
    const el = cardRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible])

  const style = CATEGORY_STYLES[project.category] ?? CATEGORY_STYLES.upcoming
  const { financials } = project
  const isCompleted = project.category === 'completed'
  const computedStage = Math.min(
    LIFECYCLE_STAGE_COUNT,
    Math.max(1, Math.round((project.progressPercent / 100) * LIFECYCLE_STAGE_COUNT))
  )
  const filledSteps = isCompleted
    ? LIFECYCLE_STAGE_COUNT
    : project.clientReportedStatus
      ? Math.max(5, computedStage)
      : computedStage

  const awardAmount = project.clientReportedStatus
    ? (financials.awardedAmount ?? project.reportedAward?.amount ?? null)
    : financials.contractAmount
  const isAwarded = awardAmount != null
  const primaryAmount = awardAmount ?? financials.budget
  const savedAmount =
    isAwarded && financials.budget > awardAmount ? financials.budget - awardAmount : 0
  const savedPercent =
    savedAmount > 0 && financials.budget > 0
      ? ((savedAmount / financials.budget) * 100).toFixed(1)
      : null

  const statusLabel = publicProjectStatus(project, style.label)
  const badgeStyle =
    project.clientReportedStatus && !isCompleted
      ? 'bg-info-soft text-info border border-info/20'
      : style.chip

  const stepSummary = isCompleted
    ? `${LIFECYCLE_STAGE_COUNT}/${LIFECYCLE_STAGE_COUNT} Completed & Paid`
    : project.documentedThrough
      ? `${filledSteps}/${LIFECYCLE_STAGE_COUNT} ${project.documentedThrough}`
      : `${filledSteps}/${LIFECYCLE_STAGE_COUNT} ${statusLabel}`

  const savingsChipText =
    savedAmount > 0
      ? isCompleted && savedPercent
        ? `${savedPercent}% saved`
        : `${compactPeso(savedAmount)} saved`
      : !isAwarded
        ? `${project.bidsReceived} bid${project.bidsReceived === 1 ? '' : 's'}`
        : null

  const handlePointerMove = (event) => {
    if (event.pointerType !== 'mouse') return
    const rect = event.currentTarget.getBoundingClientRect()
    event.currentTarget.style.setProperty('--mx', `${event.clientX - rect.left}px`)
    event.currentTarget.style.setProperty('--my', `${event.clientY - rect.top}px`)
  }

  return (
    <Link
      ref={cardRef}
      to={`/projects/${project.id}`}
      onPointerMove={handlePointerMove}
      aria-label={`${project.projectTitle} — view project record`}
      style={{
        transitionDelay: visible ? `${Math.min(index, 8) * 45}ms` : '0ms',
      }}
      className={`group relative flex flex-col overflow-hidden rounded-[22px] border border-border-muted bg-surface shadow-[0_10px_28px_-20px_rgba(15,23,42,0.16)] transition-[transform,opacity,box-shadow,border-color] duration-300 ease-out active:scale-[0.99] hover:-translate-y-1 hover:border-accent/45 hover:shadow-[0_22px_44px_-22px_rgba(15,23,42,0.24)] focus:border-accent focus:ring-2 focus:ring-accent/20 focus:outline-none dark:shadow-[0_14px_34px_-18px_rgba(0,0,0,0.5)] ${
        visible ? 'translate-y-0 opacity-100' : 'translate-y-4 opacity-0'
      }`}
    >
      {/* Interactive pointer-reactive subtle emerald sheen */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{
          background:
            'radial-gradient(320px circle at var(--mx, 50%) var(--my, 35%), rgba(22, 101, 52, 0.085), transparent 68%)',
        }}
      />

      {/* Zone 1: Crisp upper record card + 8-segment progress bar */}
      <div className="relative z-10 flex flex-1 flex-col p-5 pb-4 sm:p-6 sm:pb-5">
        <div className="flex items-center justify-between gap-2">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badgeStyle}`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                isCompleted
                  ? 'bg-success'
                  : project.clientReportedStatus
                    ? 'bg-info'
                    : 'bg-current'
              }`}
              aria-hidden="true"
            />
            {statusLabel}
          </span>
          {project.referenceNo ? (
            <span className="truncate font-mono text-[11px] font-medium text-text-faint">
              <Highlighted text={project.referenceNo} query={query} />
            </span>
          ) : (
            <span className="font-mono text-[11px] font-medium text-text-faint">
              FY {project.fiscalYear}
            </span>
          )}
        </div>

        <h3 className="mt-3 line-clamp-2 text-[16px] leading-[1.32] font-semibold tracking-[-0.02em] break-words text-navy transition-colors group-hover:text-accent">
          <Highlighted text={project.projectTitle} query={query} />
        </h3>

        <p className="mt-1.5 line-clamp-1 text-[12.5px] text-text-secondary">
          {project.implementingUnit} · {project.procurementMode} · FY {project.fiscalYear}
        </p>

        {(project.demonstration || project.ongoingDemonstration || project.historicalDemonstration) && (
          <p className="mt-2 rounded-lg bg-sidebar px-2.5 py-1 text-[11px] text-text-secondary">
            {project.demonstration
              ? `Demonstration scenario · Actual status: ${project.demonstration.actualClientStatus}`
              : project.ongoingDemonstration
                ? 'Local demonstration'
                : 'Historical demonstration'}
          </p>
        )}

        {/* Segmented 8-step visual progress bar */}
        <div className="mt-auto pt-5">
          <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[11.5px]">
            <span className="text-text-secondary">Procurement progress</span>
            <span className="truncate font-semibold text-navy">{stepSummary}</span>
          </div>
          <div
            className="grid grid-cols-8 gap-1"
            role="img"
            aria-label={`${filledSteps} of ${LIFECYCLE_STAGE_COUNT} procurement steps completed`}
          >
            {Array.from({ length: LIFECYCLE_STAGE_COUNT }, (_, segIdx) => {
              const filled = segIdx < filledSteps
              return (
                <span
                  key={segIdx}
                  className={`h-1.5 origin-left rounded-full transition-transform duration-500 ease-out ${
                    filled
                      ? isCompleted
                        ? 'bg-success'
                        : 'bg-navy/85 dark:bg-emerald-400/85'
                      : 'bg-track'
                  }`}
                  style={{
                    transform: visible ? 'scaleX(1)' : 'scaleX(0)',
                    transitionDelay: visible ? `${120 + segIdx * 40}ms` : '0ms',
                  }}
                />
              )
            })}
          </div>
        </div>
      </div>

      {/* Zone 2: Tinted tactile financial footer tray */}
      <div className="relative z-10 border-t border-border-muted/85 bg-sidebar/85 px-5 py-4 transition-colors duration-200 group-hover:bg-sidebar sm:px-6 dark:bg-surface-raised/75">
        <div className="flex items-baseline justify-between gap-3">
          <p className="tabular-nums text-[22px] leading-none font-bold tracking-[-0.03em] text-navy">
            {peso(primaryAmount)}
          </p>
          {savingsChipText && (
            <span className="tabular-nums shrink-0 rounded-full bg-success/14 px-2.5 py-0.5 text-[11px] font-semibold text-success">
              {savingsChipText}
            </span>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-[12px]">
          <span className="tabular-nums shrink-0 text-text-secondary">
            {isAwarded ? `ABC ${peso(financials.budget)}` : 'Approved budget'}
          </span>
          <span className="flex min-w-0 items-center gap-1 font-semibold text-navy">
            <span className="truncate">
              {project.awardedTo || (isAwarded ? 'Awarded · View record' : 'View record')}
            </span>
            <ArrowRight
              size={13}
              className="shrink-0 text-text-secondary transition-transform duration-200 group-hover:translate-x-1 group-hover:text-accent"
              aria-hidden="true"
            />
          </span>
        </div>
      </div>
    </Link>
  )
}

function ProjectRecordsTable({ projects, query }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border-muted bg-surface shadow-xs">
      <table className="w-full min-w-[860px] text-left">
        <thead className="bg-sidebar">
          <tr>
            <th scope="col" className="sticky left-0 z-10 bg-sidebar px-4 py-3 text-[11.5px] font-semibold tracking-[0.04em] text-text-secondary uppercase">Record</th>
            <th scope="col" className="px-4 py-3 text-[11.5px] font-semibold tracking-[0.04em] text-text-secondary uppercase">Office</th>
            <th scope="col" className="px-4 py-3 text-[11.5px] font-semibold tracking-[0.04em] text-text-secondary uppercase">Method / FY</th>
            <th scope="col" className="px-4 py-3 text-[11.5px] font-semibold tracking-[0.04em] text-text-secondary uppercase">Public status</th>
            <th scope="col" className="px-4 py-3 text-[11.5px] font-semibold tracking-[0.04em] text-text-secondary uppercase">Updated</th>
            <th scope="col" className="px-4 py-3 text-right text-[11.5px] font-semibold tracking-[0.04em] text-text-secondary uppercase">Amount</th>
            <th scope="col" aria-label="Open record" className="px-4 py-3" />
          </tr>
        </thead>
        <tbody>
          {projects.map((project) => {
            const style = CATEGORY_STYLES[project.category] ?? CATEGORY_STYLES.upcoming
            const stage = Math.min(
              LIFECYCLE_STAGE_COUNT,
              Math.max(1, Math.round((project.progressPercent / 100) * LIFECYCLE_STAGE_COUNT))
            )
            const awardAmount = project.clientReportedStatus
              ? (project.financials?.awardedAmount ?? project.reportedAward?.amount ?? null)
              : project.financials?.contractAmount
            const amount = awardAmount ?? project.financials?.budget

            return (
              <tr key={project.id} className="group border-t border-border-muted align-top hover:bg-sidebar/60">
                <td className="sticky left-0 z-[1] bg-surface px-4 py-3.5 group-hover:bg-sidebar">
                  <Link
                    to={`/projects/${project.id}`}
                    className="block min-w-[18rem] focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                  >
                    {project.referenceNo && (
                      <p className="font-mono text-[11.5px] font-medium text-accent">
                        <Highlighted text={project.referenceNo} query={query} />
                      </p>
                    )}
                    <p className="mt-1 line-clamp-2 text-[14px] leading-snug font-semibold text-navy hover:underline">
                      <Highlighted text={project.projectTitle} query={query} />
                    </p>
                  </Link>
                </td>
                <td className="px-4 py-3.5 text-[13px] leading-relaxed text-text-secondary">
                  {project.implementingUnit || 'Not specified'}
                </td>
                <td className="px-4 py-3.5 text-[13px] text-text-secondary">
                  <p>{project.procurementMode || 'Not specified'}</p>
                  <p className="mt-1 text-[12px] text-text-faint">FY {project.fiscalYear || '—'}</p>
                </td>
                <td className="px-4 py-3.5 text-[13px]">
                  <p className={`flex items-center gap-1.5 font-medium ${style.text}`}>
                    <style.icon size={13} aria-hidden="true" /> {publicProjectStatus(project, style.label)}
                  </p>
                  <p className="mt-1 text-[12px] text-text-secondary">
                    {project.documentedThrough
                      ? `Records through ${project.documentedThrough.toLowerCase()}`
                      : `${stage} of ${LIFECYCLE_STAGE_COUNT} steps`}
                  </p>
                </td>
                <td className="px-4 py-3.5 text-[13px] whitespace-nowrap text-text-secondary">
                  {project.lastUpdatedAt
                    ? new Date(project.lastUpdatedAt).toLocaleDateString('en-PH', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })
                    : 'Not available'}
                </td>
                <td className="tabular-nums px-4 py-3.5 text-right text-[14px] font-semibold whitespace-nowrap text-navy">
                  {peso(amount)}
                  <p className="mt-1 text-[11.5px] font-normal text-text-faint">
                    {awardAmount != null
                      ? project.clientReportedStatus
                        ? 'Award amount'
                        : 'Contract amount'
                      : 'Approved budget'}
                  </p>
                </td>
                <td className="px-4 py-3.5 text-right">
                  <Link
                    to={`/projects/${project.id}`}
                    className="inline-flex min-h-10 items-center text-[13px] font-medium text-accent hover:underline"
                  >
                    View →
                  </Link>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

export default function PublicTransparency() {
  const [overviewSnapshot, setOverview] = useState(null)
  const [filters, setFilters] = useState(null)
  const [branding, setBranding] = useState(null)
  const [officials, setOfficials] = useState(null)
  const [officialsFailed, setOfficialsFailed] = useState(false)
  const [faqs, setFaqs] = useState(null)
  const [result, setResult] = useState({ key: null, projects: [], failed: false })

  const [searchParams] = useSearchParams()
  const location = useLocation()
  const requested = searchParams.get('view')
  const normalised = requested === 'contact' ? 'about' : requested
  const view = ['announcements', 'about', 'officials', 'projects'].includes(normalised)
    ? normalised
    : 'home'
  const showsIntro = view === 'home'

  const [tab, setTab] = useState('all')
  const [refineOpen, setRefineOpen] = useState(false)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [fiscalYear, setFiscalYear] = useState('all')
  const [department, setDepartment] = useState('')
  const overview =
    overviewSnapshot &&
    String(overviewSnapshot.fiscalYear) === String(fiscalYear) &&
    overviewSnapshot.selectedDepartment === department
      ? overviewSnapshot
      : null
  const [procMode, setProcMode] = useState('')
  const [sort, setSort] = useState('newest')
  const [recordView, setRecordView] = useState('grid')
  const [isNarrow, setIsNarrow] = useState(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches
  )
  const [requestVersion, setRequestVersion] = useState(0)
  const [spotlight, setSpotlight] = useState([])

  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const update = (event) => setIsNarrow(event.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const effectiveRecordView = isNarrow ? 'grid' : recordView

  useEffect(() => {
    const lguName = overview?.lgu?.name
    const base = branding?.systemName ?? 'ProcureNance'
    document.title = lguName
      ? `${lguName} Procurement Record — ${base}`
      : `${base} — Procurement Transparency Portal`
    const meta = document.querySelector('meta[name="description"]')
    if (meta && lguName) {
      meta.setAttribute(
        'content',
        `Procurement plans, biddings, awards, contracts and payments published by ${lguName} under RA 12009. No account required.`
      )
    }
  }, [branding, overview])

  useEffect(() => {
    const hash = location.hash
    if (!hash) return
    const id = hash.slice(1)
    const timer = setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 100)
    return () => clearTimeout(timer)
  }, [view, location.hash])

  useEffect(() => {
    let cancelled = false
    fetchPublicBranding()
      .then((res) => {
        if (!cancelled) setBranding(res)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    publicApi
      .fetchPublicFilters()
      .then((filtersResult) => {
        if (!cancelled) setFilters(filtersResult)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    publicApi
      .fetchPublicOverview({ fiscalYear, department })
      .then((overviewResult) => {
        if (cancelled) return
        setOverview({ ...overviewResult, selectedDepartment: department })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [fiscalYear, department])

  useEffect(() => {
    if (view !== 'officials' || officials !== null) return
    let cancelled = false
    publicApi
      .fetchPublicOfficials()
      .then((data) => {
        if (!cancelled) setOfficials(data)
      })
      .catch(() => {
        if (!cancelled) setOfficialsFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [view, officials])

  useEffect(() => {
    if (view !== 'home' || faqs !== null) return
    let cancelled = false
    publicApi
      .fetchPublicLandingFaqs()
      .then((data) => {
        if (!cancelled) setFaqs(Array.isArray(data?.faqs) ? data.faqs : [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [view, faqs])

  useEffect(() => {
    if (view !== 'home' || spotlight.length > 0) return
    let cancelled = false
    publicApi
      .fetchAnnouncements()
      .then((data) => {
        if (!cancelled) setSpotlight(Array.isArray(data) ? data : [])
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [view, spotlight.length])

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), 300)
    return () => clearTimeout(timer)
  }, [searchInput])

  const queryKey = JSON.stringify({
    ...(search ? { search } : {}),
    ...(tab !== 'all' ? { category: tab } : {}),
    ...(fiscalYear ? { fiscalYear } : {}),
    ...(department ? { department } : {}),
  })
  const requestKey = `${queryKey}:${requestVersion}`

  useEffect(() => {
    let cancelled = false
    publicApi
      .fetchPublicProjects(JSON.parse(queryKey), { fresh: requestVersion > 0 })
      .then((data) => {
        if (!cancelled) setResult({ key: requestKey, projects: data, failed: false })
      })
      .catch(() => {
        if (!cancelled) setResult({ key: requestKey, projects: [], failed: true })
      })
    return () => {
      cancelled = true
    }
  }, [queryKey, requestKey, requestVersion])

  const { projects, failed } = result
  const isLoading = result.key !== requestKey

  const modeOptions = useMemo(() => {
    const modes = new Map()
    for (const project of projects) {
      if (project?.procurementMode) modes.set(project.procurementMode, true)
    }
    return [...modes.keys()].sort((a, b) => String(a).localeCompare(String(b)))
  }, [projects])

  const visibleProjects = useMemo(() => {
    const rows = procMode ? projects.filter((p) => p?.procurementMode === procMode) : [...projects]
    if (sort === 'budget') {
      rows.sort((a, b) => Number(b?.financials?.budget ?? 0) - Number(a?.financials?.budget ?? 0))
    } else if (sort === 'title') {
      rows.sort((a, b) => String(a?.projectTitle ?? '').localeCompare(String(b?.projectTitle ?? '')))
    } else {
      rows.sort((a, b) => {
        const da = a?.lastUpdatedAt ? new Date(a.lastUpdatedAt).getTime() : 0
        const db = b?.lastUpdatedAt ? new Date(b.lastUpdatedAt).getTime() : 0
        if (db !== da) return db - da
        return (
          Number(b?.fiscalYear ?? 0) - Number(a?.fiscalYear ?? 0) ||
          String(a?.projectTitle ?? '').localeCompare(String(b?.projectTitle ?? ''))
        )
      })
    }
    return rows.sort((a, b) => (CATEGORY_ORDER[a.category] ?? 4) - (CATEGORY_ORDER[b.category] ?? 4))
  }, [projects, procMode, sort])

  const { pageRows: pageProjects, paginationProps } = usePagination(visibleProjects, 9)

  const tabCounts = useMemo(
    () => ({
      all: overview?.totalProjects ?? 0,
      completed: overview?.completed ?? 0,
      awarded: overview?.awarded ?? 0,
      ongoing: overview?.ongoing ?? 0,
      upcoming: overview?.upcoming ?? 0,
    }),
    [overview]
  )

  const savings = overview?.recognizedSavings || null
  const releaseRate =
    overview?.totalContracted > 0
      ? Math.round((overview.totalGrossExpenses / overview.totalContracted) * 100)
      : null
  const lastUpdatedLabel = formatPublicUpdate(overview?.lastUpdatedAt)

  const heroTitleTop = overview?.lgu?.name
    ? overview.lgu.name.replace(/,\s*Oriental Mindoro$/i, '')
    : 'Municipality of Roxas'

  const quickFilterTabs = TABS.filter(
    (item) => item.key === 'all' || (tabCounts[item.key] ?? 0) > 0 || tab === item.key
  )

  const heroBgRef = useRef(null)

  useEffect(() => {
    if (!showsIntro) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    // Touch devices scroll natively on the compositor; JS scroll parallax on
    // mobile triggers unnecessary transform updates and rubber-band jitter.
    if (window.matchMedia('(pointer: coarse)').matches) return
    let rafId = 0
    const update = () => {
      rafId = 0
      if (!heroBgRef.current) return
      const sy = window.scrollY || 0
      if (sy > window.innerHeight * 1.25) return
      const offset = Math.min(180, sy * 0.22)
      heroBgRef.current.style.transform = `translate3d(0, ${offset.toFixed(1)}px, 0) scale(1.06)`
    }
    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      if (rafId) window.cancelAnimationFrame(rafId)
    }
  }, [showsIntro])

  return (
    <div className="public-portal relative flex min-h-[100svh] min-h-[100dvh] flex-col bg-[#061812]">
      <PublicHeader
        lguName={overview?.lgu?.name}
        systemName={branding?.systemName}
        overHero
      />

      {/* Lifting architectural content sheet — rises smoothly to reveal the sticky full-viewport footer */}
      <main
        id="main-content"
        className="relative z-20 min-h-[78svh] flex-1 overflow-x-clip rounded-b-[24px] bg-canvas pb-16 shadow-[0_24px_70px_-12px_rgba(0,0,0,0.45)] sm:pb-20 md:rounded-b-[32px] md:shadow-[0_32px_90px_-12px_rgba(0,0,0,0.45)]"
      >
        <PublicAmbientCanvas />

        {/* ── CONCEPT A: FULL-BLEED COASTAL CIVIC HORIZON HERO (Home) ───────── */}
        {showsIntro ? (
          <section className="relative z-10 flex min-h-[100dvh] flex-col justify-center overflow-hidden bg-[#0a231e] pt-[calc(4.75rem+env(safe-area-inset-top))] pb-10 text-white sm:pt-24 sm:pb-10">
            <img
              ref={heroBgRef}
              src="/images/roxas-coast-hero.jpg"
              alt=""
              aria-hidden="true"
              fetchPriority="high"
              decoding="async"
              className="pointer-events-none absolute inset-0 h-full w-full scale-105 object-cover object-[center_45%] md:will-change-transform"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#071e1b]/76 via-[#082522]/52 to-[#061c18]/84"
            />

            <div className="relative z-10 mx-auto w-full max-w-7xl px-4 text-center sm:px-8">
              {/* Official Record Eyebrow */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Link
                  to="/?view=about"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/28 bg-[#07211b]/45 px-3.5 py-1 text-[12px] font-medium text-white backdrop-blur-md transition-colors hover:bg-[#07211b]/65"
                >
                  <ShieldCheck size={14} className="shrink-0 text-emerald-300" aria-hidden="true" />
                  <span>Official Public Record · RA 12009</span>
                </Link>
                {lastUpdatedLabel && (
                  <span className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 py-1 text-[11.5px] text-white/90 backdrop-blur-md">
                    <CalendarClock size={12} className="shrink-0 text-emerald-300" aria-hidden="true" />
                    <time dateTime={overview.lastUpdatedAt}>Updated {lastUpdatedLabel}</time>
                  </span>
                )}
              </div>

              {/* Headline */}
              <h1 className="mx-auto mt-5 max-w-4xl text-[clamp(2.1rem,5.4vw,3.75rem)]! leading-[1.06]! font-bold tracking-[-0.035em] text-balance text-white! drop-shadow-[0_2px_20px_rgba(0,0,0,0.28)]">
                {heroTitleTop}
                <span className="block">Procurement Record</span>
              </h1>

              <p className="mx-auto mt-4 max-w-2xl text-[14.5px] leading-relaxed text-white/92 sm:text-[16px]">
                Public plans, bidding, awards, contracts, and payments — open to every citizen. No
                account required.
              </p>

              {/* Floating Frosted-Glass Pill Search Bar */}
              <div className="mx-auto mt-7 flex max-w-3xl flex-col gap-2 rounded-2xl border border-white/24 bg-[#07211b]/52 p-2 text-left shadow-[0_22px_54px_-12px_rgba(0,0,0,0.4)] backdrop-blur-xl transition-colors focus-within:border-white/40 focus-within:bg-[#07211b]/66 sm:flex-row sm:items-center sm:rounded-full sm:p-1.5">
                <SearchField
                  value={searchInput}
                  onChange={setSearchInput}
                  className="flex-1"
                  heroPill
                  id="masthead-search"
                />
                <div className="hidden h-6 w-px shrink-0 bg-white/20 sm:block" />
                <label htmlFor="masthead-status" className="sr-only">
                  Filter projects by status
                </label>
                <ResponsiveSelect
                  id="masthead-status"
                  title="Filter projects by status"
                  value={tab}
                  onChange={setTab}
                  options={TABS.map((item) => ({
                    value: item.key,
                    label:
                      item.key === 'all'
                        ? `All projects (${tabCounts.all})`
                        : `${item.label} (${tabCounts[item.key] ?? 0})`,
                  }))}
                  mobileClassName="rounded-xl border border-white/20 bg-white/10 px-3.5 py-2 text-white! hover:bg-white/15 focus:ring-white/30"
                  desktopClassName="shrink-0 cursor-pointer rounded-full bg-transparent px-3.5 py-2 text-[13.5px] font-medium whitespace-nowrap text-white/90 [color-scheme:dark] transition-colors hover:bg-white/12 hover:text-white focus:ring-2 focus:ring-white/30 focus:outline-none md:inline-flex md:items-center md:gap-1.5"
                />
                <a
                  href="#records"
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-emerald-300/25 bg-[#15803d] px-5 py-2.5 text-[13.5px] font-semibold text-white shadow-sm transition-colors hover:bg-[#16a34a] sm:rounded-full"
                >
                  Find Projects
                  <ArrowRight size={15} aria-hidden="true" />
                </a>
              </div>

              <div className="mt-3.5 flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[12.5px] text-white/85">
                <Link
                  to="/?view=about#bidder"
                  className="underline decoration-white/45 underline-offset-4 transition-colors hover:text-white"
                >
                  How to become an accredited bidder →
                </Link>
                <Link
                  to="/?view=officials"
                  className="underline decoration-white/45 underline-offset-4 transition-colors hover:text-white"
                >
                  View accountable officials →
                </Link>
              </div>

              {/* 3 Frosted-Glass Live KPI Cards */}
              <HeroGlassMetrics overview={overview} savings={savings} releaseRate={releaseRate} />
            </div>
          </section>
        ) : (
          <div className="relative z-10">
            <SectionBanner
              view={view}
              lguName={overview?.lgu?.name}
              totalProjects={visibleProjects.length}
              officialCount={officials?.length}
              overview={overview}
            />
          </div>
        )}

        {/* ── MAIN CONTENT CONTAINER ────────────────────────────────────────── */}
        <div className="relative z-10 mx-auto w-full max-w-7xl px-4 sm:px-8">
          {/* Compact Figures Disclosure + Quick Citizen Orientation + Highlights (Home only) */}
          {showsIntro && (
            <>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-border-muted/80 pb-3 text-[12px] text-text-secondary">
                <p>
                  {fiscalYear === 'all' ? 'All fiscal years combined' : `Fiscal year ${fiscalYear}`} · Live from published plans, awards and payments
                </p>
                <details className="text-[12px] text-text-secondary">
                  <summary className="cursor-pointer font-medium text-navy underline-offset-4 hover:underline">
                    How figures are computed
                  </summary>
                  <p className="mt-1.5 max-w-xl leading-relaxed text-text-secondary">
                    Total contracted reflects signed contract amounts and Notices of Award on file.
                    Savings reflect approved contract closeouts only. Expense rate is gross spending
                    over contracted and awarded value. Net supplier payments and withheld amounts
                    are recorded separately.
                  </p>
                </details>
              </div>
              <QuickOrientationRail totalProjects={overview?.totalProjects ?? projects.length} />
              <HomeSpotlight projects={projects} announcements={spotlight} />
            </>
          )}

          {/* ── ACTIVE SECTION BODY ─────────────────────────────────────────── */}
          <div id="records" className={`scroll-mt-24 ${showsIntro ? 'pt-9 pb-6' : 'pt-2 pb-10'}`}>
            {view === 'officials' ? (
              <OfficialsPanel officials={officials} failed={officialsFailed} />
            ) : view === 'about' ? (
              <AboutPanel overview={overview} />
            ) : view === 'announcements' ? (
              <div className="mt-7">
                <Suspense
                  fallback={
                    <div className="flex flex-col gap-5">
                      <div className="h-44 animate-pulse rounded-2xl bg-sidebar" />
                      <div className="grid gap-4 lg:grid-cols-2">
                        <div className="h-44 animate-pulse rounded-2xl bg-sidebar" />
                        <div className="h-44 animate-pulse rounded-2xl bg-sidebar" />
                      </div>
                    </div>
                  }
                >
                  <AnnouncementFeed />
                </Suspense>
              </div>
            ) : (
              <>
                {/* Concept D Section Header + Filter Pills + View Switch */}
                <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    {showsIntro && (
                      <h2 className="text-[22px] leading-tight font-bold tracking-[-0.025em] text-navy sm:text-[28px]">
                        Published Procurement Records
                      </h2>
                    )}
                    <p className={`text-[13px] text-text-secondary ${showsIntro ? 'mt-1' : 'mt-5'}`}>
                      {visibleProjects.length} published {visibleProjects.length === 1 ? 'record' : 'records'} · page{' '}
                      {paginationProps.page} of{' '}
                      {Math.max(1, Math.ceil(visibleProjects.length / paginationProps.pageSize))}
                    </p>
                  </div>

                  <div className="flex flex-col items-stretch gap-2.5 sm:items-end">
                    <div className="flex flex-wrap items-center gap-2">
                      {!showsIntro && (
                        <SearchField
                          value={searchInput}
                          onChange={setSearchInput}
                          className="w-full sm:w-72"
                          id="projects-search"
                        />
                      )}
                      <RecordViewSwitch view={recordView} onChange={setRecordView} />
                    </div>

                    <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-1.5">
                      {/* Quick Status Pills — horizontal swipe rail on mobile */}
                      <div
                        className="-mx-4 flex items-center gap-1.5 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0"
                        role="group"
                        aria-label="Filter by status"
                      >
                        {quickFilterTabs.map((item) => {
                          const active = tab === item.key
                          return (
                            <button
                              key={item.key}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setTab(item.key)}
                              className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-colors active:scale-[0.97] sm:min-h-9 sm:py-1 ${
                                active
                                  ? 'border-navy bg-navy text-surface'
                                  : 'border-border-muted bg-surface text-navy hover:border-border-strong hover:bg-sidebar'
                              }`}
                            >
                              <span>{item.label}</span>
                              <span
                                className={`tabular-nums rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold ${
                                  active ? 'bg-surface/20 text-surface' : 'bg-sidebar text-text-secondary'
                                }`}
                              >
                                {tabCounts[item.key] ?? 0}
                              </span>
                            </button>
                          )
                        })}
                      </div>

                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 sm:flex sm:items-center sm:gap-1.5">
                        <label htmlFor="sort-order" className="sr-only">
                          Sort projects
                        </label>
                        <ResponsiveSelect
                          id="sort-order"
                          title="Sort projects"
                          value={sort}
                          onChange={setSort}
                          options={SORT_OPTIONS.map((option) => ({
                            value: option.key,
                            label: option.label,
                          }))}
                          mobileClassName="rounded-full border border-border-muted bg-surface px-3.5 py-2 text-navy"
                          desktopClassName="h-9 rounded-full border border-border-muted bg-surface px-3.5 text-[12.5px] font-medium text-navy transition-colors hover:border-border-strong focus:border-accent focus:outline-none"
                        />

                        <button
                          type="button"
                          onClick={() => setRefineOpen((open) => !open)}
                          aria-expanded={refineOpen}
                          className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border px-4 text-[12.5px] font-medium transition-colors active:scale-[0.97] focus:ring-2 focus:ring-accent/20 focus:outline-none sm:min-h-9 sm:px-3.5 ${
                            refineOpen || fiscalYear !== 'all' || department || procMode
                              ? 'border-accent/45 bg-accent/10 text-accent'
                              : 'border-border-muted bg-surface text-navy hover:border-border-strong'
                          }`}
                        >
                          <SlidersHorizontal size={13} className="shrink-0" />
                          Refine
                          {(fiscalYear !== 'all' || department || procMode) && (
                            <span className="tabular-nums rounded-full bg-accent px-1.5 text-[10.5px] text-accent-fg">
                              {[fiscalYear === 'all' ? '' : fiscalYear, department, procMode].filter(Boolean).length}
                            </span>
                          )}
                          <ChevronDown
                            size={13}
                            className={`shrink-0 transition-transform ${refineOpen ? 'rotate-180' : ''}`}
                          />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {refineOpen && (
                  <div className="mt-4 grid gap-2.5 rounded-2xl border border-border-muted bg-surface p-3.5 shadow-xs sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                    <label htmlFor="filter-fy" className="sr-only">
                      Filter by fiscal year
                    </label>
                    <ResponsiveSelect
                      id="filter-fy"
                      title="Filter by fiscal year"
                      value={fiscalYear}
                      onChange={setFiscalYear}
                      options={[
                        { value: 'all', label: 'All fiscal years (combined)' },
                        { value: String(currentFiscalYear()), label: `FY ${currentFiscalYear()} (current)` },
                        ...(filters?.fiscalYears ?? [])
                          .filter((year) => Number(year) !== currentFiscalYear())
                          .map((year) => ({ value: String(year), label: `FY ${year}` })),
                      ]}
                      mobileClassName="rounded-lg border border-border-strong bg-canvas px-3.5 py-1.5"
                      desktopClassName="rounded-lg border border-border-strong bg-canvas px-3.5 py-1.5 text-[12.5px] text-navy transition-colors focus:border-accent focus:outline-none"
                    />

                    <label htmlFor="filter-office" className="sr-only">
                      Filter by implementing office
                    </label>
                    <ResponsiveSelect
                      id="filter-office"
                      title="Filter by implementing office"
                      value={department}
                      onChange={setDepartment}
                      options={[
                        { value: '', label: 'All offices' },
                        ...(filters?.departments ?? []).map((item) => ({
                          value: String(item.id),
                          label: item.name,
                        })),
                      ]}
                      mobileClassName="rounded-lg border border-border-strong bg-canvas px-3.5 py-1.5"
                      desktopClassName="max-w-[16rem] rounded-lg border border-border-strong bg-canvas px-3.5 py-1.5 text-[12.5px] text-navy transition-colors focus:border-accent focus:outline-none"
                    />

                    <label htmlFor="filter-mode" className="sr-only">
                      Filter by procurement mode
                    </label>
                    <ResponsiveSelect
                      id="filter-mode"
                      title="Filter by procurement mode"
                      value={procMode}
                      onChange={setProcMode}
                      options={[
                        { value: '', label: 'All procurement modes' },
                        ...modeOptions.map((mode) => ({ value: mode, label: mode })),
                      ]}
                      mobileClassName="rounded-lg border border-border-strong bg-canvas px-3.5 py-1.5"
                      desktopClassName="max-w-[16rem] rounded-lg border border-border-strong bg-canvas px-3.5 py-1.5 text-[12.5px] text-navy transition-colors focus:border-accent focus:outline-none"
                    />

                    {(fiscalYear !== 'all' || department || procMode) && (
                      <button
                        type="button"
                        onClick={() => {
                          setFiscalYear('all')
                          setDepartment('')
                          setProcMode('')
                        }}
                        className="rounded-lg px-3 py-1.5 text-[12.5px] font-medium text-accent hover:bg-sidebar"
                      >
                        Clear filters
                      </button>
                    )}
                  </div>
                )}

                <section className="mt-6" aria-live="polite">
                  {failed ? (
                    <div
                      className="flex flex-col items-center gap-2 rounded-2xl border border-border-muted bg-surface px-4 py-16 text-center"
                      role="status"
                    >
                      <FileWarning size={22} className="text-navy" />
                      <p className="text-[15px] font-medium text-navy">Records could not be loaded</p>
                      <p className="max-w-md text-[13.5px] leading-relaxed text-text-secondary">
                        The transparency service is temporarily unavailable. Your search and filters
                        have not changed; please try again shortly.
                      </p>
                      <button
                        type="button"
                        onClick={() => setRequestVersion((current) => current + 1)}
                        className="mt-3 inline-flex min-h-11 items-center rounded-full bg-accent px-5 text-[13px] font-medium text-accent-fg transition-opacity hover:opacity-90"
                      >
                        Try again
                      </button>
                    </div>
                  ) : isLoading && projects.length === 0 ? (
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                      {[0, 1, 2, 3, 4, 5].map((key) => (
                        <div
                          key={key}
                          className="h-60 animate-pulse rounded-2xl border border-border-muted bg-sidebar"
                        />
                      ))}
                    </div>
                  ) : visibleProjects.length === 0 ? (
                    <div
                      className="flex flex-col items-center gap-2 rounded-2xl border border-border-muted bg-surface px-4 py-16 text-center"
                      role="status"
                    >
                      <Building2 size={22} className="text-navy" />
                      <p className="text-[15px] font-medium text-navy">No projects match your search</p>
                      <p className="max-w-md text-[13.5px] leading-relaxed text-text-secondary">
                        Try another keyword, remove one filter, or clear all filters to see every
                        published project.
                      </p>
                      <div className="mt-4 flex flex-wrap justify-center gap-2">
                        {(filters?.fiscalYears ?? []).slice(0, 3).map((year) => (
                          <button
                            key={year}
                            type="button"
                            onClick={() => {
                              setFiscalYear(String(year))
                              setSearchInput('')
                              setDepartment('')
                              setProcMode('')
                            }}
                            className="rounded-full border border-border-strong px-4 py-1.5 text-[12.5px] font-medium text-navy hover:bg-sidebar"
                          >
                            Browse FY {year}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => {
                            setSearchInput('')
                            setFiscalYear('all')
                            setDepartment('')
                            setProcMode('')
                            setTab('all')
                          }}
                          className="rounded-full bg-accent px-4 py-1.5 text-[12.5px] font-medium text-accent-fg transition-opacity hover:opacity-90"
                        >
                          Clear all filters
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {search && (
                        <p className="mb-4 text-[13px] text-text-secondary">
                          {visibleProjects.length}{' '}
                          {visibleProjects.length === 1 ? 'result' : 'results'} for “{search}”
                        </p>
                      )}

                      {effectiveRecordView === 'grid' ? (
                        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
                          {pageProjects.map((project, index) => (
                            <ProjectCard
                              key={project.id}
                              project={project}
                              query={search}
                              index={index}
                            />
                          ))}
                        </div>
                      ) : (
                        <ProjectRecordsTable projects={pageProjects} query={search} />
                      )}

                      <div className="mt-6">
                        <Pagination
                          {...paginationProps}
                          label="projects"
                          pageSizeOptions={[9, 18, 36]}
                        />
                      </div>
                    </>
                  )}
                </section>
              </>
            )}
          </div>

          {showsIntro && (
            <div className="pb-6">
              <LandingFaq managedItems={faqs} />
            </div>
          )}
        </div>
      </main>

      <PublicFooter
        transparencyFooter={branding?.transparencyFooter}
        lguName={overview?.lgu?.name}
        lguAddress={overview?.lgu?.address}
        systemName={branding?.systemName}
      />
    </div>
  )
}
