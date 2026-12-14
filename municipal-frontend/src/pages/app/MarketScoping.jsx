import PriceIndex from './PriceIndex'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Scale,
  Plus,
  FileEdit,
  Clock,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  Info,
  Eye,
  Pencil,
} from 'lucide-react'
import {
  fetchMarketScopings,
  fetchMarketScopingSummary,
  fetchMarketScopingPolicy,
  MS_STATUS_LABELS,
  MS_STATUS_TONES,
  MS_CATEGORY_OPTIONS,
  peso,
} from '../../api/marketScoping'
import { useActionQueue } from '../../context/useActionQueue'
import { usePermissions } from '../../context/usePermissions'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import StatCard from '../../components/ui/StatCard'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import FiscalYearFilter from '../../components/ui/FiscalYearFilter'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import Pagination from '../../components/ui/Pagination'
import { useServerTable } from '../../components/ui/useServerTable'

const GATE_LABELS = {
  mandatory: 'Verified checklist required for submission',
  advisory: 'Advisory planning mode (no hard block)',
  mandatoryAboveThreshold: 'Verified study required above threshold ABC',
  mandatoryCompetitive: 'Verified study required for competitive bidding',
}

export default function MarketScoping() {
  const navigate = useNavigate()
  const { fiscalYear, setFiscalYear } = useActionQueue()
  const permissions = usePermissions()
  const canCreate = permissions.has('marketScoping.create')
  const canEdit = permissions.has('marketScoping.edit')

  const [summary, setSummary] = useState({
    total: 0,
    draft: 0,
    inProgress: 0,
    submittedForVerification: 0,
    returnedForRevision: 0,
    verified: 0,
    completed: 0,
    archived: 0,
  })
  const [policy, setPolicy] = useState(null)

  const table = useServerTable(fetchMarketScopings, {
    urlKey: 'marketScoping',
    baseParams: { fiscalYear },
    searchKeys: ['referenceNo', 'title', 'projectName', 'departmentCode', 'departmentName'],
    filters: [
      {
        key: 'status',
        label: 'All statuses',
        options: Object.entries(MS_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      },
      {
        key: 'category',
        label: 'All categories',
        options: MS_CATEGORY_OPTIONS,
      },
    ],
    accessors: {
      proposedAbc: (s) => Number(s.proposedAbc ?? 0),
      status: (s) => MS_STATUS_LABELS[s.status] ?? s.status,
      updatedAt: (s) => s.updatedAt ?? '',
    },
  })

  useEffect(() => {
    let cancelled = false
    Promise.all([
      fetchMarketScopingSummary({ fiscalYear }).catch(() => null),
      fetchMarketScopingPolicy().catch(() => null),
    ]).then(([sumData, policyData]) => {
      if (cancelled) return
      if (sumData) setSummary(sumData)
      if (policyData) setPolicy(policyData)
    })
    return () => {
      cancelled = true
    }
  }, [fiscalYear, table.rows.length])

  const { pageRows, paginationProps, refresh, loading } = table

  return (
    <DashboardPage>
      <PageHeader
        title="Market Scoping"
        subtitle="Preliminary market research, supplier availability, technical feasibility, and price benchmarking aligned with RA 12009 Sec. 10 & GPPB Res. No. 03-2025."
        actions={
          canCreate ? (
            <Button icon={Plus} onClick={() => navigate('/market-scoping/new')}>
              New Scoping Study
            </Button>
          ) : null
        }
      />

      <PriceIndex />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <FiscalYearFilter
          value={fiscalYear}
          onChange={(year) => {
            paginationProps.onPageChange(1)
            setFiscalYear(year)
          }}
        />
        {policy && (
          <div className="flex items-center gap-2 rounded-md border border-info/25 bg-info/10 px-3 py-2 text-xs text-text-secondary">
            <Info size={14} className="shrink-0 text-info" />
            <span>
              Policy: <strong className="text-navy">{GATE_LABELS[policy.gateMode] ?? policy.gateMode}</strong>
              {policy.abcVarianceWarningPct ? ` · ABC variance alert >${policy.abcVarianceWarningPct}%` : ''}
              {' · No hardcoded 3-quote mandate'}
            </span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Total studies" value={summary.total ?? 0} icon={Scale} />
        <StatCard
          label="Draft & in progress"
          value={(summary.draft ?? 0) + (summary.inProgress ?? 0)}
          icon={FileEdit}
        />
        <StatCard
          label="Awaiting BAC verification"
          value={summary.submittedForVerification ?? 0}
          icon={Clock}
          tone={summary.submittedForVerification > 0 ? 'warning' : 'navy'}
        />
        <StatCard
          label="Returned for revision"
          value={summary.returnedForRevision ?? 0}
          icon={RotateCcw}
          tone={summary.returnedForRevision > 0 ? 'warning' : 'navy'}
        />
        <StatCard
          label="Verified & completed"
          value={(summary.verified ?? 0) + (summary.completed ?? 0)}
          icon={ShieldCheck}
          tone="success"
        />
      </div>

      <Card bodyClassName="p-4">
        <TableToolbar
          {...table.toolbarProps}
          searchPlaceholder="Search reference no., study title, project, or office…"
        />
      </Card>

      <Card title="Market Scoping Studies" icon={Scale} bodyClassName="">
        {loading ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">Loading market scoping studies...</p>
        ) : table.failed ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] text-danger">Could not load market scoping studies.</p>
            <Button className="mt-3" size="sm" variant="secondary" onClick={refresh}>
              Try again
            </Button>
          </div>
        ) : table.rows.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-[13px] text-text-faint">
              {table.isDirty
                ? 'No market scoping studies match your search or filters.'
                : 'No market scoping studies recorded yet.'}
            </p>
            {canCreate && !table.isDirty && (
              <Button className="mt-3" size="sm" icon={Plus} onClick={() => navigate('/market-scoping/new')}>
                Create First Study
              </Button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('referenceNo')}>Reference</SortableTh>
                  <SortableTh {...table.sortProps('title')}>Study & Project</SortableTh>
                  <Th>Department</Th>
                  <SortableTh {...table.sortProps('proposedAbc')}>Proposed ABC / Benchmark</SortableTh>
                  <Th>Research & Suppliers</Th>
                  <SortableTh {...table.sortProps('status')}>Status</SortableTh>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((study) => (
                  <tr key={study.id} className="border-t border-border-muted hover:bg-sidebar/30">
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      <p className="font-mono font-semibold text-navy">{study.referenceNo}</p>
                      <p className="mt-0.5 text-[11px] text-text-faint">
                        FY {study.fiscalYear} · v{study.version ?? 1}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-[13px] text-navy">
                      <button
                        type="button"
                        onClick={() => navigate(`/market-scoping/${study.id}`)}
                        className="text-left font-medium text-navy hover:underline"
                      >
                        {study.title}
                      </button>
                      <p className="mt-0.5 text-xs text-text-secondary">
                        {study.projectName || study.appEntryTitle || 'Standalone preliminary study'}
                        {study.category ? ` · ${study.category}` : ''}
                      </p>
                      {study.returnRemarks && study.status === 'returnedForRevision' && (
                        <p className="mt-1 text-xs text-danger">Returned: {study.returnRemarks}</p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-text-secondary">
                      <span className="font-mono text-navy">{study.departmentCode ?? '—'}</span>
                      {study.departmentName && (
                        <p className="mt-0.5 max-w-[14rem] truncate text-[11px] text-text-faint">
                          {study.departmentName}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs whitespace-nowrap">
                      <p className="font-semibold text-navy tabular-nums">
                        {study.proposedAbc != null ? peso(study.proposedAbc) : 'Unset'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-text-faint tabular-nums">
                        {study.medianTotalPrice != null
                          ? `Median: ${peso(study.medianTotalPrice)} (${study.comparableObservationCount ?? 0} obs)`
                          : `${study.comparableObservationCount ?? 0} comparable obs`}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-xs text-text-secondary tabular-nums">
                      <p>
                        {study.suppliersCapableCount ?? 0} capable / {study.suppliersIdentifiedCount ?? 0} identified
                      </p>
                      <p className="mt-0.5 text-[11px] text-text-faint">
                        {study.appEntryId ? `Linked APP #${study.appEntryId}` : 'Not linked to APP'}
                      </p>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge tone={MS_STATUS_TONES[study.status] ?? 'neutral'} dot>
                        {MS_STATUS_LABELS[study.status] ?? study.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex w-max items-center gap-2">
                        <Button
                          size="table"
                          variant="secondary"
                          icon={Eye}
                          onClick={() => navigate(`/market-scoping/${study.id}`)}
                        >
                          View
                        </Button>
                        {study.editable && canEdit && (
                          <Button
                            size="table"
                            variant="secondary"
                            icon={Pencil}
                            onClick={() => navigate(`/market-scoping/${study.id}/edit`)}
                          >
                            Edit
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination {...paginationProps} label="studies" />
      </Card>

      {summary.verified > 0 && (
        <div className="flex items-center gap-2 text-xs text-text-faint">
          <CheckCircle2 size={14} className="text-success" />
          <span>
            Verified studies remain locked against silent edits; material changes create a new BAC-reviewable revision.
          </span>
        </div>
      )}
    </DashboardPage>
  )
}
