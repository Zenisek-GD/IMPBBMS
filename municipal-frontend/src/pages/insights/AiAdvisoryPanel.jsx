import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import {
  Sparkles,
  BookOpen,
  RefreshCw,
  Send,
  ShieldCheck,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Lock,
  CheckCircle2,
  Copy,
  Check,
  Trash2,
  Info,
} from 'lucide-react'
import * as insightsApi from '../../api/insights'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'

const SEVERITY_TONES = {
  high: 'danger',
  medium: 'warning',
  low: 'info',
}

const RETRIEVAL_LABELS = {
  hybrid: 'Hybrid RAG',
  'hybrid+live-dss': 'Hybrid RAG + Live Data',
  lexical: 'Lexical RAG',
  'lexical+live-dss': 'Lexical RAG + Live Data',
  'policy-gate': 'Compliance Safeguard',
  'deterministic-fallback': 'Deterministic Fallback',
}

const formatRetrievalMode = (mode) => RETRIEVAL_LABELS[mode] ?? mode ?? 'RAG'

function CitationList({ citations }) {
  const [expandedKey, setExpandedKey] = useState(null)

  if (!Array.isArray(citations) || citations.length === 0) return null

  return (
    <div className="mt-3 space-y-2">
      <p className="text-[11px] font-semibold tracking-wide text-text-faint uppercase">
        Verified Statutory Citations ({citations.length})
      </p>
      <div className="flex flex-wrap gap-1.5">
        {citations.map((cite) => {
          const key = cite.chunkKey ?? cite.sectionRef
          const isOpen = expandedKey === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => setExpandedKey(isOpen ? null : key)}
              aria-expanded={isOpen}
              className="inline-flex items-center gap-1 rounded-full border border-info/30 bg-info/10 px-2.5 py-1 text-xs font-medium text-info transition-colors hover:bg-info/15"
            >
              <span>{cite.sectionRef}</span>
              {isOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            </button>
          )
        })}
      </div>

      {expandedKey && (() => {
        const selected = citations.find((c) => (c.chunkKey ?? c.sectionRef) === expandedKey)
        if (!selected) return null
        return (
          <div className="rounded-md border border-border-muted bg-sidebar/70 p-3 text-xs">
            <p className="font-semibold text-navy">
              {selected.law} — {selected.sectionRef}: {selected.title}
            </p>
            <p className="mt-1 leading-relaxed text-text-secondary">{selected.excerpt}</p>
          </div>
        )
      })()}
    </div>
  )
}

const formatBriefForCopy = (brief) => {
  const lines = [
    `PROCURENANCE AI EXECUTIVE & AUDIT BRIEF — FY ${brief.fiscalYear}`,
    `Role: ${brief.roleLabel}`,
    `Generated: ${brief.generatedAt ? new Date(brief.generatedAt).toLocaleString('en-PH') : ''}`,
    '',
    'EXECUTIVE SUMMARY',
    brief.executiveSummary,
    '',
    'RANKED REVIEW PRIORITIES',
    ...(brief.priorities ?? []).map(
      (p, i) =>
        `${i + 1}. [${String(p.severity || '').toUpperCase()}] ${p.title}\n   ${p.explanation}\n   Suggested review: ${p.recommendedAction}${p.citations?.length ? `\n   Citations: ${p.citations.join(', ')}` : ''}`
    ),
    '',
    `VERIFIED STATUTORY CITATIONS: ${(brief.citations ?? []).map((c) => c.sectionRef).join(', ') || 'None'}`,
    '',
    brief.advisoryDisclaimer,
  ]
  return lines.join('\n')
}

const AiAdvisoryPanel = forwardRef(function AiAdvisoryPanel(
  {
    fiscalYear,
    aiStatus,
    riskSignals,
    isAdmin = false,
  },
  ref
) {
  const [brief, setBrief] = useState(null)
  const [briefLoading, setBriefLoading] = useState(false)
  const [briefError, setBriefError] = useState('')
  const [copiedBrief, setCopiedBrief] = useState(false)

  const [question, setQuestion] = useState('')
  const [thread, setThread] = useState([])
  const [askLoading, setAskLoading] = useState(false)
  const [askError, setAskError] = useState('')

  const advisorCardRef = useRef(null)
  const briefAbortRef = useRef(null)
  const askAbortRef = useRef(null)
  const threadRef = useRef([])

  useEffect(() => {
    threadRef.current = thread
  }, [thread])

  const configured = Boolean(aiStatus?.configured)

  const starterQuestions = useMemo(() => {
    const dynamic = []
    if ((riskSignals?.reversionRisks?.length ?? 0) > 0) {
      dynamic.push(
        `Which departments have the largest FY ${fiscalYear} year-end reversion exposure right now and what LGC Sec. 322 actions apply?`
      )
    } else {
      dynamic.push(
        'What happens to unobligated MOOE vs. Capital Outlay funds at year-end under LGC Sec. 322?'
      )
    }
    dynamic.push(
      'When is a pre-bid conference mandatory under RA 12009?',
      'Can we award an Early Procurement Activity before the Appropriation Ordinance is enacted?',
      'What is the Small Value Procurement ceiling for our municipality and what counts as splitting?'
    )
    return dynamic
  }, [fiscalYear, riskSignals?.reversionRisks?.length])

  // Load recent persisted Q&A history for this officer and fiscal year
  useEffect(() => {
    let cancelled = false
    insightsApi
      .fetchDssAiHistory({ fiscalYear })
      .then((rows) => {
        if (!cancelled && Array.isArray(rows) && rows.length > 0) {
          setThread(rows.slice(-6))
        }
      })
      .catch(() => {
        /* non-blocking history load */
      })
    return () => {
      cancelled = true
      briefAbortRef.current?.abort()
      askAbortRef.current?.abort()
    }
  }, [fiscalYear])

  const handleGenerateBrief = async (forceRefresh = false) => {
    briefAbortRef.current?.abort()
    const controller = new AbortController()
    briefAbortRef.current = controller

    setBriefLoading(true)
    setBriefError('')
    try {
      const result = await insightsApi.generateDssAiBrief(
        { fiscalYear, forceRefresh },
        { signal: controller.signal }
      )
      if (!controller.signal.aborted) {
        setBrief(result)
      }
    } catch (err) {
      if (err?.code === 'ERR_CANCELED' || controller.signal.aborted) return
      setBriefError(
        err?.response?.data?.message || 'Unable to generate the AI advisory brief right now.'
      )
    } finally {
      if (!controller.signal.aborted) setBriefLoading(false)
    }
  }

  const handleCopyBrief = async () => {
    if (!brief) return
    try {
      await navigator.clipboard.writeText(formatBriefForCopy(brief))
      setCopiedBrief(true)
      setTimeout(() => setCopiedBrief(false), 2000)
    } catch {
      /* clipboard permission denied */
    }
  }

  const submitQuestion = useCallback(
    async (rawText) => {
      const trimmed = String(rawText ?? '').trim()
      if (trimmed.length < 5) {
        setAskError('Enter a compliance question of at least 5 characters.')
        return
      }

      askAbortRef.current?.abort()
      const controller = new AbortController()
      askAbortRef.current = controller

      setQuestion(trimmed)
      setAskLoading(true)
      setAskError('')

      const historyPayload = threadRef.current
        .filter((turn) => !turn.refused && turn.question && turn.answer)
        .slice(-4)
        .map((turn) => ({ question: turn.question, answer: turn.answer }))

      try {
        const result = await insightsApi.askDssPolicyAdvisor(
          { question: trimmed, fiscalYear, history: historyPayload },
          { signal: controller.signal }
        )
        if (!controller.signal.aborted) {
          setThread((prev) => [...prev.slice(-7), result])
          setQuestion('')
        }
      } catch (err) {
        if (err?.code === 'ERR_CANCELED' || controller.signal.aborted) return
        setAskError(
          err?.response?.data?.message || 'Unable to reach the RA 12009 Compliance Advisor right now.'
        )
      } finally {
        if (!controller.signal.aborted) setAskLoading(false)
      }
    },
    [fiscalYear]
  )

  // Expose imperative ask() for "Ask AI" clicks from RiskSignalsCard without effect cascading
  useImperativeHandle(
    ref,
    () => ({
      ask(promptText) {
        if (!promptText) return
        advisorCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        submitQuestion(promptText)
      },
    }),
    [submitQuestion]
  )

  const handleAskSubmit = (event) => {
    event.preventDefault()
    submitQuestion(question)
  }

  const latestReply = thread.at(-1) ?? null
  const earlierReplies = thread.length > 1 ? thread.slice(0, -1).reverse() : []

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {/* ── 1. On-Demand AI Executive & Audit Brief ───────────────────────── */}
      <Card
        title="AI Executive & Audit Brief"
        icon={Sparkles}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={configured ? (aiStatus?.primaryDegraded ? 'warning' : 'info') : 'warning'} dot>
              {configured
                ? `${formatRetrievalMode(aiStatus?.retrievalMode)}${aiStatus?.primaryDegraded ? ' · Failover' : ''}`
                : 'Not configured'}
            </Badge>
            {brief && (
              <Button
                size="sm"
                variant="secondary"
                icon={copiedBrief ? Check : Copy}
                onClick={handleCopyBrief}
              >
                {copiedBrief ? 'Copied' : 'Copy'}
              </Button>
            )}
            <Button
              size="sm"
              variant="primary"
              icon={brief ? RefreshCw : Sparkles}
              disabled={briefLoading || !configured}
              onClick={() => handleGenerateBrief(Boolean(brief))}
            >
              {briefLoading ? 'Generating…' : brief ? 'Refresh Brief' : 'Generate AI Brief'}
            </Button>
          </div>
        }
      >
        <div className="mb-3 flex items-start gap-2 rounded-md border border-border-muted bg-sidebar/60 px-3 py-2 text-xs text-text-secondary">
          <Lock size={13} className="mt-0.5 shrink-0 text-navy" />
          <span>
            Privacy-safe advisory: only anonymized totals and public RA 12009 / LGC provisions are sent to Gemini. Vendor names, PII, and sealed bids never leave the server.
          </span>
        </div>

        {!configured && (
          <div className="rounded-lg border border-warning/30 bg-warning/10 p-3.5 text-xs text-text-secondary">
            <p className="font-semibold text-navy">
              {isAdmin ? 'Gemini API key required' : 'AI advisory is currently unavailable'}
            </p>
            <p className="mt-1 leading-relaxed">
              {isAdmin ? (
                <>
                  Add <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-navy">GEMINI_API_KEY</code> (Paid Tier) to{' '}
                  <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-navy">municipal_backend/.env</code> and run{' '}
                  <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-navy">npm run seed:policy-rag</code>. All deterministic risk signals above remain active offline.
                </>
              ) : (
                'Contact your System Administrator to enable Gemini AI advisory support. All deterministic risk signals and compliance tables above remain fully active.'
              )}
            </p>
          </div>
        )}

        {briefError && (
          <p role="alert" className="mb-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {briefError}
          </p>
        )}

        {briefLoading && !brief && (
          <div className="space-y-2.5 rounded-lg border border-border-muted bg-sidebar/40 p-4 text-xs text-text-faint">
            <p className="font-medium text-navy">Synthesizing FY {fiscalYear} risk signals and statutory provisions…</p>
            <div className="h-3 w-11/12 animate-pulse rounded bg-border-muted" />
            <div className="h-3 w-4/5 animate-pulse rounded bg-border-muted" />
            <div className="h-3 w-3/5 animate-pulse rounded bg-border-muted" />
          </div>
        )}

        {!brief && configured && !briefLoading && (
          <p className="text-[13px] leading-relaxed text-text-faint">
            Click <strong>Generate AI Brief</strong> to synthesize current FY {fiscalYear} budget flags, unprogrammed-budget reversion risks, operational bottlenecks, and competition indicators into a role-tailored brief with verified RA 12009 IRR and LGC citations.
          </p>
        )}

        {brief && (
          <div className="space-y-4">
            {brief.degradedFallback && (
              <div className="flex items-start gap-2 rounded-md border border-warning/35 bg-warning/10 px-3 py-2 text-xs text-text-secondary">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
                <span>
                  Gemini was temporarily unreachable, so ProcureNance generated a deterministic rule-based brief from live records. Click <strong>Refresh Brief</strong> to retry AI synthesis.
                </span>
              </div>
            )}

            <div className="rounded-lg border border-info/25 bg-info/5 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-faint">
                <span>Tailored for {brief.roleLabel}</span>
                <div className="flex flex-wrap items-center gap-2">
                  {brief.verification?.numericCheck && (
                    <span
                      className={
                        brief.verification.numericCheck.passed ? 'text-success font-medium' : 'text-warning font-medium'
                      }
                    >
                      {brief.verification.numericCheck.passed
                        ? 'Figures verified'
                        : `${brief.verification.numericCheck.unverifiedAmounts.length} figure(s) need check`}
                    </span>
                  )}
                  <span>
                    {brief.cached ? 'Cached' : `${brief.latencyMs} ms`} · {formatRetrievalMode(brief.retrievalMode)}
                    {brief.fallbackUsed && !brief.degradedFallback ? ' · Failover' : ''}
                  </span>
                </div>
              </div>
              <p className="mt-2 text-[13px] leading-relaxed text-navy">{brief.executiveSummary}</p>
            </div>

            {brief.priorities?.length > 0 && (
              <div className="space-y-2.5">
                <p className="text-[11px] font-semibold tracking-wide text-text-faint uppercase">
                  Ranked Review Priorities
                </p>
                {brief.priorities.map((item, idx) => (
                  <div
                    key={`${item.title}-${idx}`}
                    className="rounded-lg border border-border-muted bg-surface p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-navy">{item.title}</span>
                      <Badge tone={SEVERITY_TONES[item.severity] ?? 'neutral'} dot>
                        {item.severity}
                      </Badge>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-text-secondary">
                      {item.explanation}
                    </p>
                    <p className="mt-1.5 text-xs font-medium text-navy">
                      Suggested review: <span className="font-normal text-text-secondary">{item.recommendedAction}</span>
                    </p>
                    {item.citations?.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {item.citations.map((ref) => (
                          <span
                            key={ref}
                            className="rounded bg-sidebar px-1.5 py-0.5 font-mono text-[11px] text-text-secondary"
                          >
                            {ref}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <CitationList citations={brief.citations} />

            <p className="border-t border-border-muted pt-2.5 text-[11px] leading-relaxed text-text-faint">
              {brief.advisoryDisclaimer}
            </p>
          </div>
        )}
      </Card>

      {/* ── 2. Context-Aware RA 12009 Compliance Advisor (Hybrid RAG + Live DSS) ─ */}
      <div ref={advisorCardRef}>
        <Card
          title="Ask RA 12009 Compliance Advisor"
          icon={BookOpen}
          action={
            <div className="flex items-center gap-2">
              {thread.length > 0 && (
                <button
                  type="button"
                  onClick={() => setThread([])}
                  title="Clear Q&A thread"
                  className="inline-flex items-center gap-1 rounded-md border border-border-muted px-2 py-1 text-[11px] text-text-faint transition-colors hover:border-navy/30 hover:text-navy"
                >
                  <Trash2 size={12} />
                  <span>Clear</span>
                </button>
              )}
              <Badge tone="neutral">
                {aiStatus?.indexedChunks ?? 0} statutory sections
              </Badge>
            </div>
          }
        >
          <p className="text-xs leading-relaxed text-text-secondary">
            Ask RA 12009, LGC Sec. 305–344, COA, or live FY {fiscalYear} municipal budget/risk questions (English or Taglish). Supports follow-ups. Requests to pick a winning bidder, access sealed bids, or bypass statutory gates are automatically refused.
          </p>

          <form onSubmit={handleAskSubmit} className="mt-3 space-y-2.5">
            <label htmlFor="dss-policy-question" className="sr-only">
              Ask a Philippine municipal procurement or budget policy question
            </label>
            <textarea
              id="dss-policy-question"
              rows={2}
              maxLength={600}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g., Which departments face year-end reversion right now, or is pre-bid mandatory for a ₱4.2M project?"
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-[13px] text-navy placeholder:text-text-faint focus:border-navy focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-text-faint">
                {question.length}/600 characters
                {thread.length > 0 ? ` · ${thread.length} turn${thread.length === 1 ? '' : 's'} in context` : ''}
              </span>
              <Button
                type="submit"
                size="sm"
                variant="info"
                icon={Send}
                disabled={askLoading || question.trim().length < 5}
              >
                {askLoading ? 'Checking IRR…' : 'Ask Advisor'}
              </Button>
            </div>
          </form>

          <div className="mt-3 flex flex-wrap gap-1.5">
            {starterQuestions.map((sample) => (
              <button
                key={sample}
                type="button"
                disabled={askLoading}
                onClick={() => submitQuestion(sample)}
                className="rounded-md border border-border-muted bg-sidebar/70 px-2.5 py-1 text-left text-[11.5px] text-text-secondary transition-colors hover:border-navy/40 hover:text-navy disabled:opacity-50"
              >
                {sample}
              </button>
            ))}
          </div>

          {askError && (
            <p role="alert" className="mt-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {askError}
            </p>
          )}

          {latestReply && (
            <div
              aria-live="polite"
              className={`mt-4 rounded-lg border p-3.5 ${
                latestReply.refused
                  ? 'border-warning/35 bg-warning/10'
                  : latestReply.grounded
                    ? 'border-success/30 bg-success/5'
                    : 'border-warning/30 bg-warning/5'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                  {latestReply.refused ? (
                    <>
                      <AlertTriangle size={14} className="text-warning" />
                      Safeguard Refusal
                    </>
                  ) : latestReply.grounded ? (
                    <>
                      <ShieldCheck size={14} className="text-success" />
                      {latestReply.dataAware ? 'Grounded Policy & Live DSS Guidance' : 'Grounded Policy Guidance'}
                    </>
                  ) : (
                    <>
                      <Info size={14} className="text-warning" />
                      Limited Grounding — Verify Official IRR
                    </>
                  )}
                </span>
                <span className="text-[11px] text-text-faint">
                  {formatRetrievalMode(latestReply.retrievalMode)} · {latestReply.cached ? 'Cached' : `${latestReply.latencyMs} ms`}
                </span>
              </div>

              {latestReply.question && (
                <p className="mt-1.5 text-[11.5px] font-medium text-text-faint">
                  Q: {latestReply.question}
                </p>
              )}

              <p className="mt-2 text-[13px] leading-relaxed text-navy">{latestReply.answer}</p>

              {latestReply.practicalChecklist?.length > 0 && (
                <ul className="mt-3 space-y-1.5 border-t border-border-muted pt-2.5">
                  {latestReply.practicalChecklist.map((step, i) => (
                    <li key={i} className="flex items-start gap-2 text-xs text-text-secondary">
                      <CheckCircle2 size={13} className="mt-0.5 shrink-0 text-success" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              )}

              <CitationList citations={latestReply.citations} />

              <p className="mt-3 border-t border-border-muted pt-2 text-[11px] text-text-faint">
                {latestReply.advisoryDisclaimer}
              </p>
            </div>
          )}

          {earlierReplies.length > 0 && (
            <details className="mt-3 rounded-md border border-border-muted bg-sidebar/40 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-text-secondary hover:text-navy">
                Previous questions in this session ({earlierReplies.length})
              </summary>
              <div className="mt-2.5 space-y-2.5 border-t border-border-muted pt-2.5">
                {earlierReplies.map((item, idx) => (
                  <div key={`${item.answeredAt ?? idx}-${idx}`} className="rounded border border-border-muted bg-surface p-2.5">
                    <p className="font-semibold text-navy">Q: {item.question}</p>
                    <p className="mt-1 text-text-secondary">{item.answer}</p>
                    {item.citations?.length > 0 && (
                      <p className="mt-1 font-mono text-[10.5px] text-text-faint">
                        {item.citations.map((c) => c.sectionRef).join(' · ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}
        </Card>
      </div>
    </div>
  )
})

export default AiAdvisoryPanel
