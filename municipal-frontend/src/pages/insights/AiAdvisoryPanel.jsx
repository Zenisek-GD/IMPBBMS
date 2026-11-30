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
  ArrowRight,
} from 'lucide-react'
import * as insightsApi from '../../api/insights'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'

const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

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
  'deterministic-fallback': 'Live Rules',
  'instant-live': 'Live Snapshot',
}

const formatRetrievalMode = (mode) => RETRIEVAL_LABELS[mode] ?? mode ?? 'RAG'

// Builds an immediate, zero-wait priority brief from live deterministic records
// so officers know what to review at t=0ms while Gemini synthesizes (or offline).
function buildInstantBrief({ fiscalYear, headline, riskSignals }) {
  const rev = riskSignals?.reversionRisks ?? []
  const split = riskSignals?.splittingRisks ?? []
  const ops = riskSignals?.operationalRisks ?? []
  const bid = riskSignals?.biddingRisks ?? []
  const summary = riskSignals?.summary ?? {}
  const totalFlags = Number(summary.total ?? 0)
  const highFlags = Number(summary.high ?? 0)
  const daysLeft = riskSignals?.daysToYearEnd
  const priorities = []

  if (rev.length > 0) {
    const reverting = rev.filter((r) => r.revertsAtYearEnd)
    const revTotal = rev.reduce((s, r) => s + Number(r.abc ?? 0), 0)
    priorities.push({
      severity: reverting.length > 0 ? 'high' : 'medium',
      title: `Review ${rev.length} year-end budget reversion risk${rev.length === 1 ? '' : 's'} (${peso(revTotal)})`,
      explanation:
        reverting.length > 0
          ? `${reverting.length} unprogrammed or unfinished MOOE/PS item(s) risk reverting on Dec 31 with ${daysLeft ?? 0} day(s) left in FY ${fiscalYear}.`
          : `${rev.length} Capital Outlay or active item(s) exceed remaining FY ${fiscalYear} procurement timelines.`,
      recommendedAction:
        'Confirm obligation feasibility with Budget Office and BAC; prioritize MOOE/PS lines before Dec 31 under LGC Sec. 322.',
      citations: ['LGC Sec. 322', 'IRR Sec. 7.7.5'],
    })
  }

  if (split.length > 0) {
    const first = split[0]
    priorities.push({
      severity: first.severity ?? 'high',
      title: `Check ${split.length} potential procurement splitting cluster${split.length === 1 ? '' : 's'}`,
      explanation: `${first.departmentCode} has ${first.prCount} sub-ceiling PRs totaling ${peso(first.combinedAmount)} within 30 days.`,
      recommendedAction: 'Verify item consolidation and mode justification with BAC and Internal Audit under IRR Sec. 22.',
      citations: ['IRR Sec. 22', 'IRR Sec. 34.2'],
    })
  }

  if (ops.length > 0) {
    priorities.push({
      severity: ops[0].severity ?? 'high',
      title: `Resolve ${ops.length} operational compliance bottleneck${ops.length === 1 ? '' : 's'}`,
      explanation: ops[0].summary,
      recommendedAction: 'Review statutory holds, failed-bidding reviews, or contract delay remedies with the responsible office.',
      citations: ['IRR Sec. 64', 'IRR Sec. 71'],
    })
  }

  if (bid.length > 0) {
    priorities.push({
      severity: bid[0].severity ?? 'medium',
      title: `Inspect ${bid.length} bidding & competition indicator${bid.length === 1 ? '' : 's'}`,
      explanation: bid[0].summary,
      recommendedAction: 'Verify market outreach and non-restrictive technical specifications before award.',
      citations: ['IRR Sec. 65'],
    })
  }

  if (priorities.length === 0) {
    priorities.push({
      severity: 'low',
      title: 'No urgent compliance flags detected',
      explanation: `FY ${fiscalYear} shows ${peso(headline?.totalGrossExpenses)} spent out of ${peso(headline?.totalAppropriated)} enacted appropriation with zero active risk signals.`,
      recommendedAction: 'Use the Compliance Advisor on the right for RA 12009 / LGC policy checks or switch to Supporting Data to inspect department pacing.',
      citations: ['LGC Sec. 322', 'LGC Sec. 344'],
    })
  }

  const fyLabel = String(fiscalYear) === 'all' ? 'All fiscal years' : `FY ${fiscalYear}`
  const executiveSummary =
    totalFlags > 0
      ? `${fyLabel} has ${totalFlags} active compliance indicator${totalFlags === 1 ? '' : 's'} (${highFlags} high priority). Gross expenses stand at ${peso(headline?.totalGrossExpenses)} against ${peso(headline?.totalAppropriated)} enacted appropriation.`
      : `${fyLabel} currently has no active reversion, splitting, or operational risk flags. Gross expenses stand at ${peso(headline?.totalGrossExpenses)} against ${peso(headline?.totalAppropriated)} enacted appropriation.`

  return {
    fiscalYear,
    roleLabel: 'Live Rule Summary',
    executiveSummary,
    priorities: priorities.slice(0, 4),
    citations: [],
    retrievalMode: 'instant-live',
    instantSnapshot: true,
    advisoryDisclaimer:
      'Advisory Decision Support only. Figures are computed deterministically from live municipal records; final decisions remain with authorized officers.',
  }
}

function CitationList({ citations }) {
  const [expandedKey, setExpandedKey] = useState(null)

  if (!Array.isArray(citations) || citations.length === 0) return null

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-text-faint">Sources:</span>
        {citations.map((cite) => {
          const key = cite.chunkKey ?? cite.sectionRef
          const isOpen = expandedKey === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => setExpandedKey(isOpen ? null : key)}
              aria-expanded={isOpen}
              className="inline-flex items-center gap-1 rounded-full border border-info/30 bg-info/10 px-2.5 py-0.5 text-[11.5px] font-medium text-info transition-colors hover:bg-info/15"
            >
              <span>{cite.sectionRef}</span>
              {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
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
            <p className="mt-1 max-w-[70ch] leading-relaxed text-text-secondary">{selected.excerpt}</p>
          </div>
        )
      })()}
    </div>
  )
}

const formatBriefForCopy = (brief) => {
  const lines = [
    `PROCURENANCE AI DECISION BRIEF — FY ${brief.fiscalYear}`,
    `Role: ${brief.roleLabel}`,
    `Generated: ${brief.generatedAt ? new Date(brief.generatedAt).toLocaleString('en-PH') : ''}`,
    '',
    'EXECUTIVE SUMMARY',
    brief.executiveSummary,
    '',
    'PRIORITY ACTIONS',
    ...(brief.priorities ?? []).map(
      (p, i) =>
        `${i + 1}. [${String(p.severity || '').toUpperCase()}] ${p.title}\n   ${p.explanation}\n   Next step: ${p.recommendedAction}${p.citations?.length ? `\n   Citations: ${p.citations.join(', ')}` : ''}`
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
    headline,
    aiStatus,
    riskSignals,
    cachedBrief = null,
    isAdmin = false,
  },
  ref
) {
  const [aiBrief, setAiBrief] = useState(cachedBrief)
  const [briefLoading, setBriefLoading] = useState(false)
  const [briefError, setBriefError] = useState('')
  const [copiedBrief, setCopiedBrief] = useState(false)

  const [question, setQuestion] = useState('')
  const [thread, setThread] = useState([])
  const [askLoading, setAskLoading] = useState(false)
  const [askError, setAskError] = useState('')

  const advisorCardRef = useRef(null)
  const inputRef = useRef(null)
  const briefAbortRef = useRef(null)
  const askAbortRef = useRef(null)
  const threadRef = useRef([])
  const autoTriggeredRef = useRef(false)

  useEffect(() => {
    threadRef.current = thread
  }, [thread])

  const configured = Boolean(aiStatus?.configured)

  const instantBrief = useMemo(
    () => buildInstantBrief({ fiscalYear, headline, riskSignals }),
    [fiscalYear, headline, riskSignals]
  )

  const activeBrief = aiBrief ?? instantBrief

  const starterQuestions = useMemo(() => {
    const fyTag = String(fiscalYear) === 'all' ? 'this year' : `FY ${fiscalYear}`
    const prompts = []
    if ((riskSignals?.reversionRisks?.length ?? 0) > 0) {
      prompts.push({
        label: 'Which offices risk Dec 31 reversion?',
        query: `Which departments have the largest ${fyTag} year-end reversion exposure right now and what LGC Sec. 322 actions apply?`,
      })
    } else {
      prompts.push({
        label: 'MOOE vs. Capital Outlay at year-end',
        query: 'What happens to unobligated MOOE vs. Capital Outlay funds at year-end under LGC Sec. 322?',
      })
    }
    prompts.push(
      {
        label: 'When is a pre-bid conference mandatory?',
        query: 'When is a pre-bid conference mandatory under RA 12009?',
      },
      {
        label: 'Our SVP ceiling & splitting rules',
        query: 'What is the Small Value Procurement ceiling for our municipality and what counts as splitting?',
      }
    )
    return prompts
  }, [fiscalYear, riskSignals?.reversionRisks?.length])

  const fetchBrief = useCallback(
    async (forceRefresh = false) => {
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
          setAiBrief(result)
        }
      } catch (err) {
        if (err?.code === 'ERR_CANCELED' || controller.signal.aborted) return
        setBriefError(
          err?.response?.data?.message || 'AI synthesis is temporarily unavailable; showing live rule summary.'
        )
      } finally {
        if (!controller.signal.aborted) setBriefLoading(false)
      }
    },
    [fiscalYear]
  )

  // Smart auto-synthesis: if GET /api/dss already hydrated a valid cached AI brief,
  // do nothing (0ms, zero API cost). Otherwise auto-synthesize ONCE after a short
  // debounce so rapid fiscal-year switches never waste quota or rate limits.
  useEffect(() => {
    if (!configured || cachedBrief || autoTriggeredRef.current) return undefined
    autoTriggeredRef.current = true
    const timer = setTimeout(() => {
      fetchBrief(false)
    }, 300)
    return () => {
      clearTimeout(timer)
      briefAbortRef.current?.abort()
    }
  }, [configured, cachedBrief, fetchBrief])

  // Load persisted Q&A history for this officer and fiscal year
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

  const handleCopyBrief = async () => {
    if (!activeBrief) return
    try {
      await navigator.clipboard.writeText(formatBriefForCopy(activeBrief))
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
        setAskError('Enter a question of at least 5 characters.')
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

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (!askLoading && question.trim().length >= 5) {
        submitQuestion(question)
      }
    }
  }

  const latestReply = thread.at(-1) ?? null
  const earlierReplies = thread.length > 1 ? thread.slice(0, -1).reverse() : []

  const isLiveAi = Boolean(aiBrief && !aiBrief.degradedFallback)

  return (
    <div className="grid items-start gap-5 lg:grid-cols-12">
      {/* ── LEFT (7 cols): Immediate AI Executive Brief ──────────────────────── */}
      <Card
        className="lg:col-span-7"
        title="Priority Brief"
        icon={Sparkles}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {briefLoading ? (
              <Badge tone="info" dot>
                Updating with AI…
              </Badge>
            ) : isLiveAi ? (
              <Badge tone={aiBrief.verification?.numericCheck?.passed === false ? 'warning' : 'success'} dot>
                {aiBrief.cached ? 'AI Verified · Cached' : 'AI Verified'}
              </Badge>
            ) : (
              <Badge tone={configured ? 'info' : 'neutral'} dot>
                {configured ? 'Live Snapshot' : 'Rules Only'}
              </Badge>
            )}
            <Button
              size="sm"
              variant="secondary"
              icon={copiedBrief ? Check : Copy}
              onClick={handleCopyBrief}
            >
              {copiedBrief ? 'Copied' : 'Copy'}
            </Button>
            {configured && (
              <Button
                size="sm"
                variant="secondary"
                icon={RefreshCw}
                disabled={briefLoading}
                onClick={() => fetchBrief(true)}
                title="Run a fresh Gemini AI synthesis against current records"
              >
                {briefLoading ? 'Refreshing…' : 'Refresh'}
              </Button>
            )}
          </div>
        }
      >
        {/* Status notes only when actually needed */}
        {!configured && (
          <div className="mb-4 flex items-start gap-2.5 rounded-md border border-warning/30 bg-warning/10 px-3.5 py-2.5 text-xs text-text-secondary">
            <Info size={14} className="mt-0.5 shrink-0 text-warning" />
            <span>
              {isAdmin ? (
                <>
                  Showing deterministic priorities. Add <code className="rounded bg-surface px-1 py-0.5 text-[11px] text-navy">GEMINI_API_KEY</code> and run{' '}
                  <code className="rounded bg-surface px-1 py-0.5 text-[11px] text-navy">npm run seed:policy-rag</code> to enable Gemini synthesis.
                </>
              ) : (
                'Showing deterministic priorities from live municipal records. Ask your System Administrator to enable AI synthesis.'
              )}
            </span>
          </div>
        )}

        {briefError && (
          <div role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-xs text-text-secondary">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
            <span>{briefError}</span>
          </div>
        )}

        {aiBrief?.degradedFallback && (
          <div className="mb-4 flex items-start gap-2 rounded-md border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-xs text-text-secondary">
            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
            <span>
              Gemini was temporarily unreachable, so ProcureNance synthesized this brief from live deterministic rules. Click <strong>Refresh</strong> to retry.
            </span>
          </div>
        )}

        {/* Executive Takeaway */}
        <div>
          <p className="max-w-[68ch] text-[14px] leading-relaxed font-medium text-navy">
            {activeBrief.executiveSummary}
          </p>
          <p className="mt-1.5 text-[11.5px] text-text-faint">
            {activeBrief.roleLabel}
            {activeBrief.retrievalMode ? ` · ${formatRetrievalMode(activeBrief.retrievalMode)}` : ''}
            {activeBrief.generatedAt
              ? ` · ${new Date(activeBrief.generatedAt).toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' })}`
              : ''}
          </p>
        </div>

        {/* Flat hairline-separated Priority Actions (zero nested cards) */}
        {activeBrief.priorities?.length > 0 && (
          <div className="mt-5 border-t border-border-muted pt-4">
            <h3 className="text-[12px] font-semibold text-text-secondary">What to review first</h3>
            <ol className="mt-2 divide-y divide-border-muted">
              {activeBrief.priorities.map((item, idx) => (
                <li key={`${item.title}-${idx}`} className="py-3.5 first:pt-2 last:pb-1">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <span className="tabular-nums mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-sidebar text-[11px] font-semibold text-navy">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13.5px] font-semibold text-navy">{item.title}</span>
                          <Badge tone={SEVERITY_TONES[item.severity] ?? 'neutral'} dot>
                            {item.severity}
                          </Badge>
                        </div>
                        <p className="mt-1 max-w-[66ch] text-[13px] leading-relaxed text-text-secondary">
                          {item.explanation}
                        </p>
                        <p className="mt-1.5 max-w-[66ch] text-[12.5px] text-navy">
                          <span className="font-semibold">Next step:</span>{' '}
                          <span className="text-text-secondary">{item.recommendedAction}</span>
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          {item.citations?.map((citeRef) => (
                            <span
                              key={citeRef}
                              className="rounded bg-sidebar px-1.5 py-0.5 text-[11px] font-medium text-text-secondary"
                            >
                              {citeRef}
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() =>
                              submitQuestion(
                                `Explain the exact RA 12009 / LGC steps for: ${item.title}. ${item.recommendedAction}`
                              )
                            }
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-accent transition-colors hover:underline"
                          >
                            <span>Ask advisor</span>
                            <ArrowRight size={12} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        )}

        <CitationList citations={activeBrief.citations} />

        <footer className="mt-4 flex items-start gap-2 border-t border-border-muted pt-3 text-[11px] leading-relaxed text-text-faint">
          <Lock size={12} className="mt-0.5 shrink-0 text-text-faint" />
          <span>
            Privacy-safe advisory: only anonymized totals and RA 12009 / LGC provisions are sent to Gemini — never vendor names, PII, or sealed bids. Final decisions remain with authorized officers.
          </span>
        </footer>
      </Card>

      {/* ── RIGHT (5 cols): Ask RA 12009 Compliance Advisor ──────────────────── */}
      <div ref={advisorCardRef} className="lg:col-span-5">
        <Card
          title="Ask Compliance Advisor"
          icon={BookOpen}
          action={
            <div className="flex items-center gap-2">
              {thread.length > 0 && (
                <button
                  type="button"
                  onClick={() => setThread([])}
                  title="Clear Q&A thread"
                  className="inline-flex items-center gap-1 rounded-md border border-border-muted px-2 py-1 text-[11.5px] text-text-faint transition-colors hover:border-border-strong hover:text-navy"
                >
                  <Trash2 size={12} />
                  <span>Clear</span>
                </button>
              )}
              <Badge tone="neutral">{aiStatus?.indexedChunks ?? 0} IRR rules</Badge>
            </div>
          }
        >
          <p className="text-[13px] leading-relaxed text-text-secondary">
            Ask in English or Taglish about RA 12009, LGC Sec. 305–344, or live{' '}
            {String(fiscalYear) === 'all' ? 'municipal' : `FY ${fiscalYear}`} numbers.
          </p>

          <form onSubmit={handleAskSubmit} className="mt-3 space-y-2.5">
            <label htmlFor="dss-policy-question" className="sr-only">
              Ask a municipal procurement or budget compliance question
            </label>
            <textarea
              ref={inputRef}
              id="dss-policy-question"
              rows={3}
              maxLength={600}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="e.g., Which departments face Dec 31 reversion right now, or is pre-bid mandatory for ₱4.2M?"
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-[13px] text-navy placeholder:text-text-faint focus:border-accent focus:ring-2 focus:ring-accent/15 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-text-faint">
                Press Enter to ask · Shift+Enter for new line
              </span>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                icon={Send}
                disabled={askLoading || question.trim().length < 5}
              >
                {askLoading ? 'Checking IRR…' : 'Ask'}
              </Button>
            </div>
          </form>

          {/* Compact one-tap starter questions */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {starterQuestions.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={askLoading}
                onClick={() => submitQuestion(item.query)}
                className="rounded-full border border-border-muted bg-sidebar px-3 py-1 text-[12px] text-text-secondary transition-colors hover:border-border-strong hover:text-navy disabled:opacity-50"
              >
                {item.label}
              </button>
            ))}
          </div>

          {askError && (
            <p role="alert" className="mt-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {askError}
            </p>
          )}

          {askLoading && (
            <div className="mt-4 space-y-2 border-t border-border-muted pt-4 text-xs text-text-faint">
              <p className="font-medium text-navy">Checking RA 12009 provisions and live data…</p>
              <div className="h-3 w-11/12 animate-pulse rounded bg-border-muted" />
              <div className="h-3 w-4/5 animate-pulse rounded bg-border-muted" />
            </div>
          )}

          {latestReply && !askLoading && (
            <div aria-live="polite" className="mt-4 border-t border-border-muted pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                  {latestReply.refused ? (
                    <>
                      <AlertTriangle size={14} className="text-warning" />
                      Compliance Safeguard
                    </>
                  ) : latestReply.grounded ? (
                    <>
                      <ShieldCheck size={14} className="text-success" />
                      {latestReply.dataAware ? 'Grounded in IRR + Live Data' : 'Grounded in IRR'}
                    </>
                  ) : (
                    <>
                      <Info size={14} className="text-warning" />
                      Verify Official IRR
                    </>
                  )}
                </span>
                <span className="tabular-nums text-[11px] text-text-faint">
                  {latestReply.cached ? 'Cached' : `${latestReply.latencyMs} ms`}
                </span>
              </div>

              {latestReply.question && (
                <p className="mt-2 text-xs font-medium text-text-faint">Q: {latestReply.question}</p>
              )}

              <p className="mt-2 max-w-[65ch] text-[13.5px] leading-relaxed text-navy">
                {latestReply.answer}
              </p>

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
            </div>
          )}

          {earlierReplies.length > 0 && (
            <details className="mt-4 border-t border-border-muted pt-3 text-xs">
              <summary className="cursor-pointer font-medium text-text-secondary hover:text-navy">
                Earlier questions ({earlierReplies.length})
              </summary>
              <div className="mt-2.5 divide-y divide-border-muted">
                {earlierReplies.map((item, idx) => (
                  <div key={`${item.answeredAt ?? idx}-${idx}`} className="py-2.5 first:pt-1">
                    <p className="font-medium text-navy">Q: {item.question}</p>
                    <p className="mt-1 text-text-secondary">{item.answer}</p>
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
