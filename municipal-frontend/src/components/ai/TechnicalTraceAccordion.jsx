import { useState } from 'react'
import { ChevronDown, ChevronUp, Cpu, Wrench, Database, CheckCircle2, AlertTriangle } from 'lucide-react'
import Badge from '../ui/Badge'

const formatMetricsSummary = (metrics) => {
  if (!metrics || typeof metrics !== 'object') return null
  const parts = Object.entries(metrics)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .slice(0, 4)
    .map(([k, v]) => {
      const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
      if (typeof v === 'boolean') return `${label}: ${v ? 'Yes' : 'No'}`
      if (typeof v === 'number' && Math.abs(v) >= 1000 && /abc|price|amount|appropriated|obligated|total/i.test(k)) {
        return `${label}: ₱${v.toLocaleString('en-PH', { maximumFractionDigits: 2 })}`
      }
      return `${label}: ${v}`
    })
  return parts.length > 0 ? parts.join(' · ') : null
}

export default function TechnicalTraceAccordion({ trace, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen)
  if (!trace) return null

  const tools = Array.isArray(trace.toolsInvoked) ? trace.toolsInvoked : []
  const chunks = Array.isArray(trace.ragChunksUsed) ? trace.ragChunksUsed : []
  const ver = trace.verification ?? {}
  const numCheck = ver.numericCheck ?? null

  return (
    <div className="mt-3 rounded-md border border-border-muted bg-sidebar/50 text-xs">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-sidebar"
      >
        <span className="flex flex-wrap items-center gap-2 font-medium text-text-secondary">
          <Cpu size={13} className="text-text-faint" />
          <span>Technical Trace</span>
          <span className="rounded bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-navy">
            {trace.model ?? 'policy-gate'}
          </span>
          {trace.modelTier && (
            <Badge tone={trace.modelTier === 'deep' ? 'info' : 'neutral'}>
              {trace.modelTier === 'deep' ? 'Deep Tier' : 'Fast Tier'}
            </Badge>
          )}
          {tools.length > 0 && (
            <span className="text-[11px] text-text-faint">
              {tools.length} read-only tool{tools.length === 1 ? '' : 's'}
            </span>
          )}
          {trace.latencyMs != null && (
            <span className="tabular-nums text-[11px] text-text-faint">{trace.latencyMs} ms</span>
          )}
        </span>
        {open ? <ChevronUp size={14} className="text-text-faint" /> : <ChevronDown size={14} className="text-text-faint" />}
      </button>

      {open && (
        <div className="space-y-3 border-t border-border-muted px-3 py-3">
          {/* Verification Summary */}
          <div className="flex flex-wrap items-center gap-3 text-[11.5px]">
            <span className="inline-flex items-center gap-1 text-text-secondary">
              <CheckCircle2 size={12} className="text-success" />
              Citations verified: <strong className="text-navy">{ver.citationsVerified ?? 0}</strong>
              {(ver.citationsDropped ?? 0) > 0 && (
                <span className="text-warning"> ({ver.citationsDropped} dropped)</span>
              )}
            </span>
            {numCheck && numCheck.checkedCount > 0 && (
              <span className="inline-flex items-center gap-1 text-text-secondary">
                {numCheck.passed ? (
                  <CheckCircle2 size={12} className="text-success" />
                ) : (
                  <AlertTriangle size={12} className="text-warning" />
                )}
                Peso figures checked:{' '}
                <strong className="text-navy">
                  {numCheck.verifiedCount}/{numCheck.checkedCount}
                </strong>
                {!numCheck.passed && numCheck.unverifiedAmounts?.length > 0 && (
                  <span className="text-warning">
                    {' '}
                    (review: {numCheck.unverifiedAmounts.join(', ')})
                  </span>
                )}
              </span>
            )}
            <span className="text-text-faint">
              RAG Fusion: <strong className="uppercase text-navy">{trace.ragFusionMethod ?? 'lexical'}</strong>
              {trace.ragTopScore ? ` (top ${trace.ragTopScore})` : ''}
            </span>
          </div>

          {Array.isArray(ver.inlineWarnings) && ver.inlineWarnings.length > 0 && (
            <div className="rounded border border-warning/35 bg-warning/10 px-2.5 py-2 text-[11px] text-navy">
              <p className="flex items-center gap-1 font-semibold text-warning">
                <AlertTriangle size={12} />
                Inline Citation Verification Notice
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-text-secondary">
                {ver.inlineWarnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {Array.isArray(ver.normalizationsApplied) && ver.normalizationsApplied.length > 0 && (
            <p className="text-[11px] text-text-faint">
              Terminology guardrails applied: {ver.normalizationsApplied.join(' · ')}
            </p>
          )}

          {/* Read-Only Tools Invoked */}
          {tools.length > 0 && (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.02em] text-text-secondary uppercase">
                <Wrench size={11} />
                Read-Only Tools Executed ({tools.length})
              </p>
              <ul className="divide-y divide-border-muted rounded border border-border-muted bg-surface">
                {tools.map((t, idx) => {
                  const summary = formatMetricsSummary(t.metrics)
                  return (
                    <li key={`${t.tool}-${idx}`} className="px-2.5 py-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-navy">{t.label || t.tool}</span>
                        <span className="flex items-center gap-1.5 text-[11px] text-text-faint">
                          <code className="rounded bg-sidebar px-1 py-0.5 text-[10px]">{t.tool}</code>
                          <Badge tone={t.ok ? 'success' : 'warning'}>{t.ok ? 'OK' : 'Blocked'}</Badge>
                          {t.durationMs != null && <span className="tabular-nums">{t.durationMs} ms</span>}
                        </span>
                      </div>
                      {summary && <p className="mt-1 text-[11px] text-text-secondary">{summary}</p>}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* Grounding Chunks Used */}
          {chunks.length > 0 && (
            <div>
              <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold tracking-[0.02em] text-text-secondary uppercase">
                <Database size={11} />
                Top Grounding Chunks ({chunks.length})
              </p>
              <ul className="space-y-1">
                {chunks.slice(0, 5).map((c) => (
                  <li
                    key={c.chunkKey ?? c.sectionRef}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-muted bg-surface px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="min-w-0 flex-1 truncate text-navy">
                      <strong>{c.sectionRef}</strong> — {c.title}
                    </span>
                    <span className="tabular-nums shrink-0 text-[10.5px] text-text-faint">
                      score {c.score ?? '—'}
                      {c.rrfScore != null ? ` · RRF ${c.rrfScore}` : ''}
                      {c.lexRank != null ? ` · lex #${c.lexRank}` : ''}
                      {c.vecRank != null ? ` · vec #${c.vecRank}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
