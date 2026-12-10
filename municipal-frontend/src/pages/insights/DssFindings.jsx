import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, CircleCheck, ClipboardList, Clock3, MessageCircle, ShieldAlert } from 'lucide-react'
import { labelForDssRoute, resolveSafeDssRoute } from '../../config/dssRoutes'
import { useAuth } from '../../context/useAuth'
import { findingAction, findingAmount, findingContext, findingRecord, findingSource, findingTitle, peso, SEVERITY_TONES } from '../../components/ai/dssWorkspace'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'

export function FindingRow({ item, fiscalYear, onAsk, primary = false }) {
  const { user } = useAuth()
  const [showDetails, setShowDetails] = useState(false)
  const via = resolveSafeDssRoute(findingSource(item), user?.role ?? user?.Role?.key, user?.permissions)
  const amount = findingAmount(item)
  const record = findingRecord(item)
  return (
    <article className={primary ? 'rounded-xl border border-border-muted bg-surface p-4 sm:p-5' : 'px-4 py-4 sm:px-5'}>
      <div className="flex flex-col gap-3 xl:flex-row xl:items-start xl:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={SEVERITY_TONES[item.severity] ?? 'neutral'} dot>{item.severity ?? 'Advisory'} priority</Badge>
            <span className="text-xs text-text-secondary">{record}</span>
          </div>
          <h3 className={`mt-2 font-semibold wrap-break-word text-navy ${primary ? 'text-lg leading-tight' : 'text-sm'}`}>{findingTitle(item)}</h3>
          {item.stageLabel && (
            <p className="mt-1 text-xs text-text-secondary">{item.stageLabel} · {item.responsibleOffice} · {item.hoursOverdue < 1 ? 'Under 1 hour' : `${item.hoursOverdue} h`} overdue</p>
          )}
        </div>
        {amount != null && <span className="shrink-0 text-sm font-semibold text-navy tabular-nums">{peso(amount)}</span>}
      </div>
      <p className="mt-2 text-sm/relaxed text-text-secondary"><strong className="font-semibold text-navy">Next step</strong> {findingAction(item)}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant={primary ? 'primary' : 'secondary'} size="sm" icon={ChevronDown} aria-expanded={showDetails} onClick={() => setShowDetails(!showDetails)}>
          {showDetails ? 'Hide finding details' : 'Review finding'}
        </Button>
        {onAsk && <Button variant="secondary" size="sm" icon={MessageCircle} onClick={() => onAsk(null, findingContext(item, fiscalYear, via))}>Ask assistant</Button>}
      </div>
      {showDetails && (
        <div className="mt-3 space-y-2 border-t border-border-muted pt-3 text-sm/relaxed text-text-secondary">
          <p>{item.summary || 'No additional evidence was included with this finding.'}</p>
          {item.ruleRef && <p><strong className="font-semibold text-navy">Reference</strong> {item.ruleRef}</p>}
          {via && via !== '/dss' && (
            <Link to={via} className="inline-flex min-h-10 items-center gap-1 font-medium text-accent hover:underline">
              Open {labelForDssRoute(via)} <ArrowUpRight size={15} aria-hidden />
            </Link>
          )}
        </div>
      )}
    </article>
  )
}

export function PriorityFindings({ findings, total, waiting, fiscalYear, onAsk, onViewAll }) {
  const [primary, ...others] = findings
  return (
    <section className="rounded-2xl border border-border-muted bg-surface p-4 shadow-sm sm:p-5" aria-labelledby="dss-priority-title">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 id="dss-priority-title" className="flex items-center gap-2 text-lg font-semibold text-navy"><ShieldAlert size={19} className="text-accent" aria-hidden /> Needs your attention</h2>
          <p className="mt-1 text-sm text-text-secondary">Findings from municipal records, ordered by severity.</p>
        </div>
        {total > 0 && <Badge tone="warning">{total} {total === 1 ? 'finding' : 'findings'}</Badge>}
      </div>
      {primary ? (
        <div className="space-y-3">
          <FindingRow key={primary.id} item={primary} fiscalYear={fiscalYear} onAsk={onAsk} primary />
          {others.length > 0 && (
            <button type="button" onClick={onViewAll} className="flex min-h-10 items-center gap-2 rounded-md px-1 text-sm font-semibold text-accent hover:underline">
              <ClipboardList size={16} aria-hidden /> View all {total} findings
            </button>
          )}
        </div>
      ) : (
        <div className="flex items-start gap-3 rounded-xl border border-border-muted bg-sidebar/50 p-4">
          {waiting ? <Clock3 size={18} className="mt-0.5 shrink-0 text-warning" aria-hidden /> : <CircleCheck size={18} className="mt-0.5 shrink-0 text-success" aria-hidden />}
          <div>
            <p className="text-sm font-semibold text-navy">{waiting ? 'Waiting for data' : 'No active findings'}</p>
            <p className="mt-1 text-sm text-text-secondary">
              {waiting ? 'There are no municipal records to assess in this view.' : 'No findings were flagged in the checks that could run.'}
            </p>
          </div>
        </div>
      )}
    </section>
  )
}
