import { CircleCheck, Clock3, ShieldAlert } from 'lucide-react'
import { rankedFindings, RISK_GROUPS } from '../../components/ai/dssWorkspace'
import Badge from '../../components/ui/Badge'
import { FindingRow } from './DssFindings'

export default function RiskSignalsCard({ riskSignals, fiscalYear, waiting, onAskAboutRisk }) {
  const samples = riskSignals?.sampleAdequacy
  const readiness = {
    reversionRisks: !waiting && samples?.reversionReady,
    splittingRisks: samples?.splittingPrSample > 0,
    biddingRisks: samples?.postOpeningRfqSample > 0 || samples?.awardConcentrationReady,
    operationalRisks: !waiting,
    marketScopingRisks: samples?.marketScopingSample > 0,
  }

  return (
    <section className="divide-y divide-border-muted overflow-hidden rounded-xl border border-border-muted bg-surface" aria-label="Risk checks">
      {RISK_GROUPS.map(([key, label]) => {
        const items = rankedFindings({ [key]: riskSignals?.[key] })
        const status = items.length ? 'Flagged' : readiness[key] && riskSignals ? 'Clear' : 'Waiting for data'
        const tone = items.length ? 'warning' : status === 'Clear' ? 'success' : 'neutral'
        const StatusIcon = items.length ? ShieldAlert : status === 'Clear' ? CircleCheck : Clock3
        return (
          <div key={key}>
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-navy">
                <StatusIcon size={16} className="text-text-secondary" aria-hidden /> {label}
              </h3>
              <Badge tone={tone}>{items.length ? `${items.length} flagged` : status}</Badge>
            </div>
            {items.length > 0 && (
              <ul className="divide-y divide-border-muted border-t border-border-muted">
                {items.map((item) => <li key={item.id}><FindingRow item={item} fiscalYear={fiscalYear} onAsk={onAskAboutRisk} /></li>)}
              </ul>
            )}
          </div>
        )
      })}
      {samples?.note && <p className="px-4 py-3 text-sm text-text-secondary sm:px-5">{samples.note}</p>}
    </section>
  )
}
