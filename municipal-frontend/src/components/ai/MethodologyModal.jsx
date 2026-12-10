import { useEffect, useState } from 'react'
import { ShieldCheck, Database, Cpu, Wrench, Scale, Lock, AlertTriangle, Activity } from 'lucide-react'
import * as insightsApi from '../../api/insights'
import { SYSTEM_NAME } from '../../config/branding'
import Modal from '../ui/Modal'
import Badge from '../ui/Badge'

const peso = (v) => `₱${Number(v ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

export default function MethodologyModal({ onClose }) {
  const [data, setData] = useState(null)
  const [quality, setQuality] = useState(null)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    Promise.all([
      insightsApi.fetchDssMethodology(),
      insightsApi.fetchDssAiQualityMetrics().catch(() => null),
    ])
      .then(([res, metrics]) => {
        if (!cancelled) {
          setData(res)
          setQuality(metrics)
          setError('')
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err?.response?.data?.message || 'Unable to load AI DSS methodology details.')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <Modal
      title={`How ${SYSTEM_NAME} AI Decision Support Works`}
      subtitle="Transparent RA 12009 / LGC statutory RAG architecture, read-only tools, and privacy safeguards"
      size="xl"
      onClose={onClose}
    >
      {error && (
        <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
          {error}
        </p>
      )}

      {!data && !error && (
        <div className="space-y-3 py-4">
          <div className="h-16 animate-pulse rounded-md bg-sidebar" />
          <div className="h-28 animate-pulse rounded-md bg-sidebar" />
          <div className="h-28 animate-pulse rounded-md bg-sidebar" />
        </div>
      )}

      {data && (
        <div className="space-y-5 text-[13px]">
          {/* Advisory Notice */}
          <div className="flex items-start gap-2.5 rounded-md border border-info/30 bg-info/10 px-3.5 py-3 text-xs text-navy">
            <ShieldCheck size={16} className="mt-0.5 shrink-0 text-info" />
            <p className="leading-relaxed">{data.advisoryDisclaimer}</p>
          </div>

          {/* 1. RAG Corpus & Fusion */}
          <section className="space-y-2.5 border-t border-border-muted pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
                <Database size={14} className="text-accent" />
                Statutory Knowledge Base &amp; Hybrid RRF RAG
              </h3>
              <Badge tone={data.ragCorpus.embeddedChunks > 0 ? 'success' : 'warning'} dot>
                {data.ragCorpus.embeddedChunks}/{data.ragCorpus.totalChunks} chunks embedded (
                {data.ragCorpus.embeddingCoveragePct}%)
              </Badge>
            </div>
            <p className="text-xs leading-relaxed text-text-secondary">{data.ragCorpus.fusionFormula}</p>
            <div className="flex flex-wrap gap-1.5">
              {(data.ragCorpus.byLaw ?? []).map((item) => (
                <span
                  key={item.law}
                  className="rounded-full border border-border-muted bg-sidebar px-2.5 py-0.5 text-[11.5px] text-navy"
                >
                  {item.law}: <strong className="tabular-nums">{item.count}</strong>
                </span>
              ))}
              <span className="rounded-full border border-info/30 bg-info/10 px-2.5 py-0.5 text-[11.5px] text-info">
                + {data.ragCorpus.dynamicPolicyContextChunks} live LGU &amp; Market Scoping policy chunks
              </span>
            </div>
          </section>

          {/* 2. Model Routing & Active LGU Thresholds */}
          <section className="grid gap-4 border-t border-border-muted pt-4 md:grid-cols-2">
            <div className="space-y-2 rounded-md border border-border-muted bg-sidebar/50 p-3.5">
              <h3 className="flex items-center gap-2 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
                <Cpu size={14} className="text-accent" />
                Model Tier Routing &amp; Bounds
              </h3>
              <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
                <dt className="text-text-faint">Fast Tier Model</dt>
                <dd className="font-mono text-navy">{data.modelRouting.fastTierModel}</dd>
                <dt className="text-text-faint">Deep Tier Model</dt>
                <dd className="font-mono text-navy">{data.modelRouting.deepTierModel}</dd>
                <dt className="text-text-faint">Embedding Model</dt>
                <dd className="font-mono text-navy">{data.modelRouting.embeddingModel}</dd>
                <dt className="text-text-faint">Max Tool Hops / Stream Cap</dt>
                <dd className="tabular-nums text-navy">
                  {data.modelRouting.maxToolHops} hops · {Math.round(data.modelRouting.streamTimeoutMs / 1000)}s
                </dd>
                <dt className="text-text-faint">Log &amp; Thread Retention</dt>
                <dd className="tabular-nums text-navy">{data.modelRouting.retentionDays} days</dd>
              </dl>
              <p className="pt-1 text-[11.5px] leading-relaxed text-text-secondary">
                {data.modelRouting.routingPolicy}
              </p>
            </div>

            <div className="space-y-2 rounded-md border border-border-muted bg-sidebar/50 p-3.5">
              <h3 className="flex items-center gap-2 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
                <Scale size={14} className="text-accent" />
                Active LGU Thresholds
              </h3>
              <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
                <dt className="text-text-faint">LGU Profile</dt>
                <dd className="capitalize text-navy">
                  {data.activeLguParameters.incomeClass}-class {data.activeLguParameters.lguType}
                </dd>
                <dt className="text-text-faint">SVP Ceiling (IRR Sec. 34.2)</dt>
                <dd className="tabular-nums font-medium text-navy">{peso(data.activeLguParameters.svpCeiling)}</dd>
                <dt className="text-text-faint">Direct Acquisition (Sec. 32.1)</dt>
                <dd className="tabular-nums text-navy">{peso(data.activeLguParameters.directAcquisitionCeiling)}</dd>
                <dt className="text-text-faint">Mandatory Pre-Bid (Sec. 51.1)</dt>
                <dd className="tabular-nums text-navy">{peso(data.activeLguParameters.prebidFloor)}</dd>
                <dt className="text-text-faint">Market Scoping Policy</dt>
                <dd className="text-navy">
                  {data.activeLguParameters.marketScopingGateMode} (ABC variance alert &gt;
                  {data.activeLguParameters.marketScopingAbcVarianceWarningPct}%)
                </dd>
              </dl>
            </div>
          </section>

          {/* 3. Read-Only Tools */}
          <section className="space-y-2 border-t border-border-muted pt-4">
            <h3 className="flex items-center gap-2 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
              <Wrench size={14} className="text-accent" />
              Read-Only Function-Calling Tools ({(data.readOnlyTools ?? []).length})
            </h3>
            <div className="divide-y divide-border-muted rounded-md border border-border-muted">
              {(data.readOnlyTools ?? []).map((tool) => (
                <div key={tool.name} className="px-3.5 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-navy">{tool.name}</span>
                    <Badge tone="success">{tool.mode}</Badge>
                  </div>
                  <p className="mt-1 text-text-secondary">{tool.purpose}</p>
                  <p className="mt-0.5 text-[11px] text-text-faint">RBAC Scope: {tool.rbacScope}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 4. Deterministic Risk Rules */}
          <section className="space-y-2 border-t border-border-muted pt-4">
            <h3 className="text-xs font-semibold tracking-[0.03em] text-navy uppercase">
              Deterministic Server-Side Risk Engines (Zero LLM Arithmetic)
            </h3>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {(data.deterministicRiskRules ?? []).map((rule) => (
                <div key={rule.family} className="rounded-md border border-border-muted bg-surface p-3 text-xs">
                  <p className="font-semibold text-navy">{rule.family}</p>
                  <p className="mt-0.5 text-[11px] font-medium text-accent">{rule.legalBasis}</p>
                  <p className="mt-1 leading-relaxed text-text-secondary">{rule.summary}</p>
                </div>
              ))}
            </div>
          </section>

          {/* 5. Live Governance & Quality Telemetry (DE-05) */}
          {quality && (
            <section className="space-y-2.5 border-t border-border-muted pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
                  <Activity size={14} className="text-accent" />
                  Live AI Governance &amp; Quality Telemetry
                </h3>
                <Badge tone="neutral">
                  {quality.sampleWindow?.advisoryLogsSampled ?? 0} logged runs · {quality.feedback?.totalRated ?? 0} officer ratings
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-md border border-border-muted bg-sidebar/50 p-2.5">
                  <p className="text-[11px] text-text-faint">Grounded Rate</p>
                  <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                    {quality.grounding?.groundedRatePct != null ? `${quality.grounding.groundedRatePct}%` : '—'}
                  </p>
                  <p className="tabular-nums text-[10.5px] text-text-secondary">
                    {quality.grounding?.refusedCount ?? 0} safeguard refusals
                  </p>
                </div>
                <div className="rounded-md border border-border-muted bg-sidebar/50 p-2.5">
                  <p className="text-[11px] text-text-faint">Officer Helpful Rate</p>
                  <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                    {quality.feedback?.helpfulRatePct != null ? `${quality.feedback.helpfulRatePct}%` : 'No ratings yet'}
                  </p>
                  <p className="tabular-nums text-[10.5px] text-text-secondary">
                    {quality.feedback?.helpfulCount ?? 0} helpful · {quality.feedback?.inaccurateCount ?? 0} flagged
                  </p>
                </div>
                <div className="rounded-md border border-border-muted bg-sidebar/50 p-2.5">
                  <p className="text-[11px] text-text-faint">Response Latency</p>
                  <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                    {quality.latencyMs?.p50 != null ? `${quality.latencyMs.p50} ms` : '—'}
                  </p>
                  <p className="tabular-nums text-[10.5px] text-text-secondary">
                    p50 · p95: {quality.latencyMs?.p95 != null ? `${quality.latencyMs.p95} ms` : '—'}
                  </p>
                </div>
                <div className="rounded-md border border-border-muted bg-sidebar/50 p-2.5">
                  <p className="text-[11px] text-text-faint">Usage Breakdown</p>
                  <p className="tabular-nums mt-0.5 text-sm font-semibold text-navy">
                    {(quality.byKind?.brief ?? 0) + (quality.byKind?.policyQuery ?? 0) + (quality.byKind?.copilot ?? 0)}
                  </p>
                  <p className="tabular-nums text-[10.5px] text-text-secondary">
                    {quality.byKind?.brief ?? 0} brief · {quality.byKind?.policyQuery ?? 0} Q&amp;A · {quality.byKind?.copilot ?? 0} copilot
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* 6. Privacy & Statutory Hard Stops */}
          <section className="grid gap-4 border-t border-border-muted pt-4 md:grid-cols-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
                <Lock size={13} className="text-success" />
                Privacy &amp; Security Guardrails
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-text-secondary">
                {(data.privacyAndSecurityGuardrails ?? []).map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
            <div>
              <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-[0.03em] text-navy uppercase">
                <AlertTriangle size={13} className="text-warning" />
                Statutory Hard Stops
              </h3>
              <ul className="mt-2 list-disc space-y-1.5 pl-4 text-xs leading-relaxed text-text-secondary">
                {(data.statutoryHardStops ?? []).map((item, i) => (
                  <li key={i}>{item}</li>
                ))}
              </ul>
            </div>
          </section>
        </div>
      )}
    </Modal>
  )
}
