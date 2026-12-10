import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Sparkles,
  BookOpen,
  RefreshCw,
  Send,
  Square,
  ShieldCheck,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Lock,
  Copy,
  Check,
  Trash2,
  Info,
  ArrowRight,
  Plus,
  Wrench,
  ExternalLink,
  SlidersHorizontal,
  MessageSquare,
  Printer,
  ThumbsUp,
  Flag,
} from 'lucide-react'
import * as insightsApi from '../../api/insights'
import { useAuth } from '../../context/useAuth'
import { resolveSafeDssRoute, labelForDssRoute } from '../../config/dssRoutes'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import AiMarkdown from '../../components/ai/AiMarkdown'
import TechnicalTraceAccordion from '../../components/ai/TechnicalTraceAccordion'
import DssPrintableMemoModal from '../../components/ai/DssPrintableMemoModal'

const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 0 })}`

const SEVERITY_TONES = {
  high: 'danger',
  medium: 'warning',
  low: 'info',
}

const RETRIEVAL_LABELS = {
  hybrid: 'Hybrid RRF RAG',
  'hybrid+live-dss': 'Hybrid RRF + Live Data',
  lexical: 'Lexical RAG',
  'lexical+live-dss': 'Lexical RAG + Live Data',
  'policy-gate': 'Compliance Safeguard',
  'deterministic-fallback': 'Live Rules',
  'instant-live': 'Live Snapshot',
}

const formatRetrievalMode = (mode) => RETRIEVAL_LABELS[mode] ?? mode ?? 'RAG'

function buildInstantBrief({ fiscalYear, headline, riskSignals, reallocationOpportunities = [], roleKey, permissions }) {
  const rev = riskSignals?.reversionRisks ?? []
  const split = riskSignals?.splittingRisks ?? []
  const ops = riskSignals?.operationalRisks ?? []
  const bid = riskSignals?.biddingRisks ?? []
  const ms = riskSignals?.marketScopingRisks ?? []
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
      targetRoute: '/budget/unexpended',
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
      targetRoute: '/purchase-requisitions',
      citations: ['IRR Sec. 22', 'IRR Sec. 34.2'],
    })
  }

  if (ms.length > 0) {
    priorities.push({
      severity: ms[0].severity ?? 'medium',
      title: `Resolve ${ms.length} Market Scoping compliance finding${ms.length === 1 ? '' : 's'}`,
      explanation: ms[0].summary,
      recommendedAction: 'Verify normalized market pricing, supplier funnel, and GPPB Sec. 10.4 matrix before APP/PR progression.',
      targetRoute: '/market-scoping',
      citations: ['RA 12009 Sec. 10 & IRR Sec. 10.4'],
    })
  }

  if (ops.length > 0) {
    priorities.push({
      severity: ops[0].severity ?? 'high',
      title: `Resolve ${ops.length} operational compliance bottleneck${ops.length === 1 ? '' : 's'}`,
      explanation: ops[0].summary,
      recommendedAction: 'Review statutory holds, failed-bidding reviews, or contract delay remedies with the responsible office.',
      targetRoute: resolveSafeDssRoute('/secretariat/rfq', roleKey, permissions) ?? '/purchase-requisitions',
      citations: ['IRR Sec. 64', 'IRR Sec. 71'],
    })
  }

  if (bid.length > 0) {
    priorities.push({
      severity: bid[0].severity ?? 'medium',
      title: `Inspect ${bid.length} bidding & competition indicator${bid.length === 1 ? '' : 's'}`,
      explanation: bid[0].summary,
      recommendedAction: 'Verify market outreach and non-restrictive technical specifications before award.',
      targetRoute: resolveSafeDssRoute('/secretariat/rfq', roleKey, permissions),
      citations: ['IRR Sec. 65'],
    })
  }

  if (priorities.length === 0) {
    priorities.push({
      severity: 'low',
      title: 'No urgent compliance flags detected',
      explanation: `FY ${fiscalYear} shows ${peso(headline?.totalGrossExpenses)} spent out of ${peso(headline?.totalAppropriated)} enacted appropriation with zero active risk signals.`,
      recommendedAction: 'Use the streaming Compliance Advisor on the right for RA 12009 / LGC policy checks or What-If division budget simulations.',
      targetRoute: '/budget/appropriations',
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
    reallocationOpportunities,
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
    reallocationOpportunities = [],
    expenseClassBreakdown = [],
    yoyComparison = null,
    lguThresholds = null,
    cachedBrief = null,
    isAdmin = false,
    onOpenSandbox = null,
  },
  ref
) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const roleKey = user?.role ?? user?.Role?.key ?? ''
  const permissionsKey = (user?.permissions ?? []).join(',')
  const userPermissions = useMemo(
    () => (permissionsKey ? permissionsKey.split(',') : []),
    [permissionsKey]
  )
  const [aiBrief, setAiBrief] = useState(cachedBrief)
  const [briefLoading, setBriefLoading] = useState(false)
  const [briefError, setBriefError] = useState('')
  const [copiedBrief, setCopiedBrief] = useState(false)
  const [showPrintMemo, setShowPrintMemo] = useState(false)

  // Persistent multi-turn thread + SSE streaming state
  const [threads, setThreads] = useState([])
  const [activeThreadId, setActiveThreadId] = useState(null)
  const [messages, setMessages] = useState([])
  const [question, setQuestion] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [streamStatus, setStreamStatus] = useState('')
  const [activeTools, setActiveTools] = useState([])
  const [streamedDraft, setStreamedDraft] = useState('')
  const [askError, setAskError] = useState('')
  const [feedbackDraft, setFeedbackDraft] = useState({ messageId: null, note: '', submitting: false })

  const advisorCardRef = useRef(null)
  const inputRef = useRef(null)
  const briefAbortRef = useRef(null)
  const askAbortRef = useRef(null)
  const activeThreadIdRef = useRef(null)
  const autoTriggeredRef = useRef(false)

  useEffect(() => {
    activeThreadIdRef.current = activeThreadId
  }, [activeThreadId])

  const configured = Boolean(aiStatus?.configured)

  const instantBrief = useMemo(
    () =>
      buildInstantBrief({
        fiscalYear,
        headline,
        riskSignals,
        reallocationOpportunities,
        roleKey,
        permissions: userPermissions,
      }),
    [fiscalYear, headline, riskSignals, reallocationOpportunities, roleKey, userPermissions]
  )

  const activeBrief = aiBrief ?? instantBrief
  const briefOpportunities =
    activeBrief.reallocationOpportunities?.length > 0
      ? activeBrief.reallocationOpportunities
      : reallocationOpportunities

  const starterQuestions = useMemo(() => {
    const fyTag = String(fiscalYear) === 'all' ? 'this year' : `FY ${fiscalYear}`
    const prompts = []
    if ((riskSignals?.reversionRisks?.length ?? 0) > 0) {
      prompts.push({
        label: 'Dec 31 reversion exposure',
        query: `Which departments and divisions have the largest ${fyTag} year-end reversion exposure right now and what LGC Sec. 322 actions apply?`,
      })
    } else {
      prompts.push({
        label: 'MOOE vs. Capital Outlay at year-end',
        query: 'What happens to unobligated MOOE vs. Capital Outlay funds at year-end under LGC Sec. 322?',
      })
    }
    prompts.push(
      {
        label: 'What-If: Division budget pools',
        query: `Inspect our ${fyTag} department and division budget pools and identify where an intra-appropriation ceiling shift could relieve high-utilization divisions.`,
      },
      {
        label: 'Our SVP ceiling & splitting rules',
        query: 'What is the Small Value Procurement ceiling for our municipality and check if there are any unit or cross-division PR splitting risks?',
      },
      {
        label: 'When is pre-bid mandatory?',
        query: 'When is a pre-bid conference mandatory under RA 12009 IRR Sec. 51.1?',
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

  // Smart auto-synthesis once per panel mount if no cached brief hydrated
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

  // Load persisted threads for this officer and fiscal year
  useEffect(() => {
    let cancelled = false
    insightsApi
      .fetchDssAiThreads({ fiscalYear })
      .then(async (list) => {
        if (cancelled || !Array.isArray(list)) return
        setThreads(list)
        if (list.length > 0) {
          const latest = list[0]
          setActiveThreadId(latest.id)
          const full = await insightsApi.fetchDssAiThread(latest.id).catch(() => null)
          if (!cancelled && full?.messages) {
            setMessages(full.messages)
          }
        }
      })
      .catch(() => {
        /* non-blocking thread load */
      })
    return () => {
      cancelled = true
      briefAbortRef.current?.abort()
      askAbortRef.current?.abort()
    }
  }, [fiscalYear])

  const handleSelectThread = async (threadIdRaw) => {
    if (!threadIdRaw) {
      setActiveThreadId(null)
      setMessages([])
      setStreamedDraft('')
      setAskError('')
      return
    }
    const id = Number(threadIdRaw)
    setActiveThreadId(id)
    setAskError('')
    setStreamedDraft('')
    try {
      const full = await insightsApi.fetchDssAiThread(id)
      setMessages(Array.isArray(full?.messages) ? full.messages : [])
    } catch {
      setAskError('Could not load messages for that thread.')
    }
  }

  const handleNewThread = async () => {
    askAbortRef.current?.abort()
    setStreaming(false)
    setAskError('')
    setStreamedDraft('')
    setActiveTools([])
    try {
      const created = await insightsApi.createDssAiThread({
        fiscalYear,
        scopeContext: 'dss',
        title: 'New Advisory Thread',
      })
      setThreads((prev) => [created, ...prev])
      setActiveThreadId(created.id)
      setMessages([])
      inputRef.current?.focus()
    } catch (err) {
      setAskError(err?.response?.data?.message || 'Could not create a new advisory thread.')
    }
  }

  const handleDeleteThread = async () => {
    if (!activeThreadId) return
    askAbortRef.current?.abort()
    setStreaming(false)
    const idToDelete = activeThreadId
    try {
      await insightsApi.deleteDssAiThread(idToDelete)
      const remaining = threads.filter((t) => t.id !== idToDelete)
      setThreads(remaining)
      if (remaining.length > 0) {
        await handleSelectThread(remaining[0].id)
      } else {
        setActiveThreadId(null)
        setMessages([])
      }
    } catch (err) {
      setAskError(err?.response?.data?.message || 'Could not delete advisory thread.')
    }
  }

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

      setQuestion('')
      setStreaming(true)
      setAskError('')
      setStreamedDraft('')
      setActiveTools([])
      setStreamStatus('Preparing statutory search & live tools…')

      let targetThreadId = activeThreadIdRef.current
      try {
        if (!targetThreadId) {
          const created = await insightsApi.createDssAiThread({
            fiscalYear,
            scopeContext: 'dss',
            title: 'New Advisory Thread',
          })
          targetThreadId = created.id
          activeThreadIdRef.current = created.id
          setActiveThreadId(created.id)
          setThreads((prev) => [created, ...prev])
        }

        // Optimistic user bubble
        const tempId = `temp-user-${Date.now()}`
        setMessages((prev) => [
          ...prev,
          { id: tempId, role: 'user', content: trimmed, createdAt: new Date().toISOString() },
        ])

        const completed = await insightsApi.streamDssAiThreadMessage(
          targetThreadId,
          { question: trimmed, fiscalYear },
          {
            signal: controller.signal,
            onEvent: ({ type, data }) => {
              if (type === 'status') {
                setStreamStatus(data?.message || 'Analyzing…')
              } else if (type === 'tool') {
                setActiveTools((prev) => {
                  if (data.phase === 'start') {
                    return [...prev, { tool: data.tool, label: data.label, phase: 'running' }]
                  }
                  const idx = prev.findIndex((t) => t.tool === data.tool && t.phase === 'running')
                  if (idx >= 0) {
                    const next = [...prev]
                    next[idx] = { ...next[idx], phase: 'done', ok: data.ok, durationMs: data.durationMs }
                    return next
                  }
                  return prev
                })
              } else if (type === 'token' && data?.text) {
                setStreamedDraft((prev) => prev + data.text)
              }
            },
          }
        )

        if (!controller.signal.aborted && completed) {
          const savedUser = completed.userMessage
          const savedAssistant = completed.assistantMessage
          setMessages((prev) => [
            ...prev.filter((m) => m.id !== tempId),
            ...(savedUser ? [savedUser] : []),
            ...(savedAssistant ? [savedAssistant] : []),
          ])
          if (completed.thread) {
            setThreads((prev) => {
              const others = prev.filter((t) => t.id !== completed.thread.id)
              return [completed.thread, ...others]
            })
          }
          setStreamedDraft('')
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setAskError(err?.message || 'Unable to reach the RA 12009 Compliance Advisor right now.')
      } finally {
        if (!controller.signal.aborted) {
          setStreaming(false)
          setStreamStatus('')
        }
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

  const handleRateMessage = async (messageId, rating, note = null) => {
    if (!messageId) return
    setFeedbackDraft((prev) => ({ ...prev, submitting: true }))
    try {
      const res = await insightsApi.submitDssAiMessageFeedback(messageId, {
        rating,
        ...(note ? { note } : {}),
      })
      const updated = res?.message
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                feedbackRating: updated?.feedbackRating ?? rating,
                feedbackNote: updated?.feedbackNote ?? note ?? null,
              }
            : m
        )
      )
      setFeedbackDraft({ messageId: null, note: '', submitting: false })
    } catch (err) {
      setAskError(err?.response?.data?.message || 'Could not record feedback right now.')
      setFeedbackDraft((prev) => ({ ...prev, submitting: false }))
    }
  }

  const handleAskSubmit = (event) => {
    event.preventDefault()
    submitQuestion(question)
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      if (!streaming && question.trim().length >= 5) {
        submitQuestion(question)
      }
    }
  }

  const isLiveAi = Boolean(aiBrief && !aiBrief.degradedFallback)

  return (
    <div className="grid items-start gap-5 lg:grid-cols-12">
      {/* ── LEFT (7 cols): Role-Tailored AI Priority Brief ───────────────────── */}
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
              icon={Printer}
              onClick={() => setShowPrintMemo(true)}
              title="Preview and print formal LFC/BAC compliance memorandum"
            >
              Print Memo
            </Button>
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
                        <div className="mt-2 flex flex-wrap items-center gap-2.5">
                          {item.citations?.map((citeRef) => (
                            <span
                              key={citeRef}
                              className="rounded bg-sidebar px-1.5 py-0.5 text-[11px] font-medium text-text-secondary"
                            >
                              {citeRef}
                            </span>
                          ))}
                          {(() => {
                            const safeRoute = resolveSafeDssRoute(item.targetRoute, roleKey, userPermissions)
                            if (!safeRoute || safeRoute === '/dss') return null
                            return (
                              <button
                                type="button"
                                onClick={() => navigate(safeRoute)}
                                className="inline-flex items-center gap-1 rounded border border-border-muted bg-surface px-2 py-0.5 text-[11.5px] font-medium text-navy transition-colors hover:border-accent hover:text-accent"
                              >
                                <span>Open {labelForDssRoute(safeRoute)}</span>
                                <ExternalLink size={11} />
                              </button>
                            )
                          })()}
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

        {/* Deterministic Division Reallocation Opportunities */}
        {briefOpportunities.length > 0 && (
          <div className="mt-5 border-t border-border-muted pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-[12px] font-semibold text-navy">
                <SlidersHorizontal size={13} className="text-accent" />
                Intra-Appropriation Division Reallocation Opportunities
              </h3>
              <Badge tone="info">Advisory · LGC Sec. 305/336</Badge>
            </div>
            <ul className="mt-2 divide-y divide-border-muted rounded-md border border-border-muted bg-sidebar/40">
              {briefOpportunities.slice(0, 3).map((opp, idx) => (
                <li key={`${opp.appropriationId}-${opp.fromDivisionCode}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-navy">
                      {opp.departmentCode || opp.ordinanceNo}: {opp.fromDivisionCode} ({opp.fromUtilizationPct}% used) → {opp.toDivisionCode} ({opp.toUtilizationPct}% used)
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-text-secondary">
                      Shiftable surplus: <strong className="tabular-nums text-navy">{peso(opp.shiftableSurplus)}</strong> · {opp.toDivisionCode} remaining: <span className="tabular-nums">{peso(opp.toRemaining)}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {typeof onOpenSandbox === 'function' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon={SlidersHorizontal}
                        onClick={() => {
                          const suggestedAmt = Math.max(25_000, Math.round(opp.shiftableSurplus * 0.5))
                          onOpenSandbox({
                            appropriationId: opp.appropriationId,
                            fromUnitId: String(opp.fromDivisionId),
                            toUnitId: String(opp.toDivisionId),
                            amount: Math.min(suggestedAmt, opp.shiftableSurplus),
                          })
                        }}
                      >
                        Open Sandbox
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={streaming}
                      onClick={() => {
                        const suggestedAmt = Math.max(25_000, Math.round(opp.shiftableSurplus * 0.5))
                        submitQuestion(
                          `Simulate shifting ₱${suggestedAmt.toLocaleString('en-PH')} under Appropriation #${opp.appropriationId} from Division #${opp.fromDivisionId} (${opp.fromDivisionCode}) to Division #${opp.toDivisionId} (${opp.toDivisionCode}). Is it feasible without violating committed floors?`
                        )
                      }}
                    >
                      Ask AI
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <CitationList citations={activeBrief.citations} />

        <footer className="mt-4 flex items-start gap-2 border-t border-border-muted pt-3 text-[11px] leading-relaxed text-text-faint">
          <Lock size={12} className="mt-0.5 shrink-0 text-text-faint" />
          <span>
            Privacy-safe advisory: only anonymized totals, read-only tool outputs, and RA 12009 / LGC provisions are sent to Gemini — never vendor names, PII, or sealed bids. Final decisions remain with authorized officers.
          </span>
        </footer>
      </Card>
      {showPrintMemo && (
        <DssPrintableMemoModal
          fiscalYear={fiscalYear}
          headline={headline}
          brief={activeBrief}
          riskSignals={riskSignals}
          expenseClassBreakdown={expenseClassBreakdown}
          yoyComparison={yoyComparison}
          lguThresholds={lguThresholds}
          user={user}
          onClose={() => setShowPrintMemo(false)}
        />
      )}

      {/* ── RIGHT (5 cols): Persistent Multi-Turn Streaming Compliance Advisor ── */}
      <div ref={advisorCardRef} className="lg:col-span-5">
        <Card
          title="Compliance Advisor"
          icon={BookOpen}
          action={
            <div className="flex items-center gap-1.5">
              <Badge tone="neutral">{aiStatus?.indexedChunks ?? 0} IRR rules</Badge>
              <Button
                size="sm"
                variant="secondary"
                icon={Plus}
                onClick={handleNewThread}
                title="Start a fresh persistent conversation thread"
              >
                New
              </Button>
            </div>
          }
        >
          {/* Thread Selector Bar */}
          {threads.length > 0 && (
            <div className="mb-3 flex items-center gap-2 rounded-md border border-border-muted bg-sidebar/50 px-2.5 py-1.5">
              <MessageSquare size={13} className="shrink-0 text-text-faint" />
              <label htmlFor="dss-thread-select" className="sr-only">
                Select advisory conversation thread
              </label>
              <select
                id="dss-thread-select"
                value={activeThreadId ?? ''}
                onChange={(e) => handleSelectThread(e.target.value)}
                className="min-w-0 flex-1 truncate bg-transparent text-xs font-medium text-navy focus:outline-none"
              >
                {threads.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.fiscalYear === 'all' ? 'All FY' : `FY ${t.fiscalYear}`})
                  </option>
                ))}
              </select>
              {activeThreadId && (
                <button
                  type="button"
                  onClick={handleDeleteThread}
                  aria-label="Delete active thread"
                  title="Delete active thread"
                  className="rounded p-1 text-text-faint transition-colors hover:bg-surface hover:text-danger"
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          )}

          <p className="text-[12.5px] leading-relaxed text-text-secondary">
            Multi-turn advisor with live read-only tools &amp; What-If simulator. Ask in English or Taglish about RA 12009, LGC Sec. 305–344, Market Scoping, or division pools.
          </p>

          {/* Compact one-tap starter & What-If chips */}
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {starterQuestions.map((item) => (
              <button
                key={item.label}
                type="button"
                disabled={streaming}
                onClick={() => submitQuestion(item.query)}
                className="rounded-full border border-border-muted bg-sidebar px-2.5 py-1 text-[11.5px] text-text-secondary transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Conversation History */}
          {(messages.length > 0 || streaming) && (
            <div
              aria-live="polite"
              className="mt-4 max-h-[34rem] space-y-3 overflow-y-auto border-t border-border-muted pt-3 pr-1"
            >
              {messages.map((msg, idx) => {
                const isUser = msg.role === 'user'
                if (isUser) {
                  return (
                    <div key={msg.id ?? `u-${idx}`} className="flex justify-end">
                      <div className="max-w-[90%] rounded-lg bg-accent px-3 py-2 text-[12.5px] leading-relaxed text-accent-fg">
                        {msg.content}
                      </div>
                    </div>
                  )
                }
                return (
                  <div
                    key={msg.id ?? `a-${idx}`}
                    className="rounded-lg border border-border-muted bg-surface p-3.5"
                  >
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-navy">
                        {msg.refused ? (
                          <>
                            <AlertTriangle size={13} className="text-warning" />
                            Compliance Safeguard
                          </>
                        ) : msg.grounded ? (
                          <>
                            <ShieldCheck size={13} className="text-success" />
                            Grounded Advisory
                          </>
                        ) : (
                          <>
                            <Info size={13} className="text-warning" />
                            Verify Official IRR
                          </>
                        )}
                      </span>
                      <span className="tabular-nums text-[10.5px] text-text-faint">
                        {msg.modelTier ? `${msg.modelTier === 'deep' ? 'Deep' : 'Fast'} · ` : ''}
                        {msg.latencyMs != null ? `${msg.latencyMs} ms` : ''}
                      </span>
                    </div>

                    <AiMarkdown content={msg.content} />

                    <CitationList citations={msg.citations} />
                    <TechnicalTraceAccordion trace={msg.technicalTrace} />

                    {typeof msg.id === 'number' && !msg.refused && (
                      <div className="mt-2.5 border-t border-border-muted/70 pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <span className="text-text-faint">
                            {msg.feedbackRating === 'helpful'
                              ? 'Marked helpful — thank you for calibrating AI DSS.'
                              : msg.feedbackRating === 'inaccurate'
                                ? 'Flagged for compliance review.'
                                : 'Was this advisory accurate and useful?'}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={feedbackDraft.submitting}
                              onClick={() => handleRateMessage(msg.id, 'helpful')}
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 transition-colors ${
                                msg.feedbackRating === 'helpful'
                                  ? 'border-success/40 bg-success/10 font-medium text-success'
                                  : 'border-border-muted bg-sidebar text-text-secondary hover:border-success/40 hover:text-success'
                              }`}
                            >
                              <ThumbsUp size={11} />
                              <span>Helpful</span>
                            </button>
                            <button
                              type="button"
                              disabled={feedbackDraft.submitting}
                              onClick={() =>
                                setFeedbackDraft((prev) =>
                                  prev.messageId === msg.id
                                    ? { messageId: null, note: '', submitting: false }
                                    : { messageId: msg.id, note: msg.feedbackNote ?? '', submitting: false }
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 transition-colors ${
                                msg.feedbackRating === 'inaccurate'
                                  ? 'border-warning/40 bg-warning/10 font-medium text-warning'
                                  : 'border-border-muted bg-sidebar text-text-secondary hover:border-warning/40 hover:text-warning'
                              }`}
                            >
                              <Flag size={11} />
                              <span>Report issue</span>
                            </button>
                          </div>
                        </div>

                        {feedbackDraft.messageId === msg.id && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              maxLength={300}
                              value={feedbackDraft.note}
                              onChange={(e) =>
                                setFeedbackDraft((prev) => ({ ...prev, note: e.target.value }))
                              }
                              placeholder="Optional: what citation or number looked wrong? (max 300 chars)"
                              className="min-w-0 flex-1 rounded border border-border-muted bg-sidebar px-2.5 py-1 text-[11.5px] text-navy focus:border-accent focus:outline-none"
                            />
                            <Button
                              size="sm"
                              variant="warning"
                              disabled={feedbackDraft.submitting}
                              onClick={() =>
                                handleRateMessage(msg.id, 'inaccurate', feedbackDraft.note.trim() || null)
                              }
                            >
                              Submit flag
                            </Button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}

              {/* Live Streaming Turn */}
              {streaming && (
                <div className="rounded-lg border border-accent/30 bg-sidebar/40 p-3.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-navy">{streamStatus || 'Streaming advisory response…'}</span>
                  </div>
                  {activeTools.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {activeTools.map((t, i) => (
                        <span
                          key={`${t.tool}-${i}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border-muted bg-surface px-2.5 py-0.5 text-[11px] text-navy"
                        >
                          <Wrench
                            size={11}
                            className={t.phase === 'running' ? 'animate-spin text-accent' : 'text-success'}
                          />
                          <span>{t.label}</span>
                          {t.durationMs != null && (
                            <span className="tabular-nums text-text-faint">{t.durationMs}ms</span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}
                  {streamedDraft ? (
                    <div className="mt-2.5">
                      <AiMarkdown content={streamedDraft} streaming />
                    </div>
                  ) : (
                    <div className="mt-2.5 space-y-1.5">
                      <div className="h-3 w-11/12 animate-pulse rounded bg-border-muted" />
                      <div className="h-3 w-3/4 animate-pulse rounded bg-border-muted" />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {askError && (
            <p role="alert" className="mt-3 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
              {askError}
            </p>
          )}

          {/* Prompt Composer */}
          <form onSubmit={handleAskSubmit} className="mt-3.5 space-y-2 border-t border-border-muted pt-3">
            <label htmlFor="dss-policy-question" className="sr-only">
              Ask a municipal procurement or budget compliance question
            </label>
            <textarea
              ref={inputRef}
              id="dss-policy-question"
              rows={2}
              maxLength={800}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Ask a follow-up, policy check, or What-If division shift simulation…"
              className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-[13px] text-navy placeholder:text-text-faint focus:border-accent focus:ring-2 focus:ring-accent/15 focus:outline-none"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-text-faint">
                Enter to send · Shift+Enter for new line
              </span>
              {streaming ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  icon={Square}
                  onClick={() => {
                    askAbortRef.current?.abort()
                    setStreaming(false)
                    setStreamStatus('')
                  }}
                >
                  Stop
                </Button>
              ) : (
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  icon={Send}
                  disabled={question.trim().length < 5}
                >
                  Send
                </Button>
              )}
            </div>
          </form>
        </Card>
      </div>
    </div>
  )
})

export default AiAdvisoryPanel
