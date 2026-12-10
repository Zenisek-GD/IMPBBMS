import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, ArrowRight, Flag, Info, MessageSquare, Plus, Send, ShieldCheck, SlidersHorizontal, Sparkles, Square, ThumbsUp, Trash2, Wrench } from 'lucide-react'
import * as insightsApi from '../../api/insights'
import AiMarkdown from '../../components/ai/AiMarkdown'
import TechnicalTraceAccordion from '../../components/ai/TechnicalTraceAccordion'
import Button from '../../components/ui/Button'
import CitationList from './DssCitationList'
import { findingQuestion, fiscalLabel } from '../../components/ai/dssWorkspace'

export default function AiAdvisoryPanel({ fiscalYear, page, request, onRequestHandled, priority, onOpenSandbox }) {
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

  const inputRef = useRef(null)
  const transcript = useRef(null)
  const handledRequest = useRef(null)
  const [loadingThreads, setLoadingThreads] = useState(true)
  const [announcement, setAnnouncement] = useState('')
  const askAbortRef = useRef(null)
  const activeThread = threads.find((item) => item.id === activeThreadId)
  const findingThread = Boolean(activeThread?.title?.startsWith('Finding: '))

  // Load persisted threads for this officer and fiscal year
  useEffect(() => {
    let cancelled = false
    insightsApi
      .fetchDssAiThreads({ fiscalYear, scopeContext: 'dss' })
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
      .catch(() => { if (!cancelled) setAskError('Could not load saved conversations.') })
      .finally(() => { if (!cancelled) setLoadingThreads(false) })
    return () => {
      cancelled = true
      askAbortRef.current?.abort()
    }
  }, [fiscalYear])

  const handleSelectThread = async (threadIdRaw) => {
    const id = Number(threadIdRaw)
    if (!id) return
    setLoadingThreads(true)
    setAskError('')
    setStreamedDraft('')
    try {
      const full = await insightsApi.fetchDssAiThread(id)
      setActiveThreadId(id)
      setMessages(Array.isArray(full?.messages) ? full.messages : [])
    } catch {
      setAskError('Could not load messages for that thread.')
    } finally {
      setLoadingThreads(false)
    }
  }

  const handleNewThread = async () => {
    setLoadingThreads(true)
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
    } finally {
      setLoadingThreads(false)
    }
  }

  const handleDeleteThread = async () => {
    if (!activeThreadId) return
    setLoadingThreads(true)
    const idToDelete = activeThreadId
    try {
      await insightsApi.deleteDssAiThread(idToDelete)
      const remaining = threads.filter((t) => t.id !== idToDelete)
      setThreads(remaining)
      setActiveThreadId(null)
      setMessages([])
    } catch (err) {
      setAskError(err?.response?.data?.message || 'Could not delete advisory thread.')
    } finally {
      setLoadingThreads(false)
    }
  }

  const submitQuestion = useCallback(
    async (rawText, context = null, fromComposer = false) => {
      const trimmed = String(rawText ?? '').trim()
      if (trimmed.length < 5) {
        setAskError('Enter a question of at least 5 characters.')
        return
      }

      if (askAbortRef.current) return
      const controller = new AbortController()
      askAbortRef.current = controller

      if (fromComposer) setQuestion('')
      setAnnouncement('')
      setStreaming(true)
      setAskError('')
      setStreamedDraft('')
      setActiveTools([])
      setStreamStatus('Preparing statutory search & live tools…')

      const tempId = 'pending-question'
      let targetThreadId = context ? null : activeThreadId
      let completedTurn = false
      try {
        if (!targetThreadId) {
          const created = await insightsApi.createDssAiThread({
            fiscalYear,
            scopeContext: 'dss',
            title: context ? ('Finding: ' + context.record + ' · ' + context.label).slice(0, 140) : 'New Advisory Thread',
          })
          if (controller.signal.aborted) return
          targetThreadId = created.id
          setActiveThreadId(created.id)
          setThreads((prev) => [created, ...prev])
          setMessages([])
        }

        // Optimistic user bubble
        setMessages((prev) => [
          ...prev,
          { id: tempId, role: 'user', content: trimmed, createdAt: new Date().toISOString() },
        ])

        const completed = await insightsApi.streamDssAiThreadMessage(
          targetThreadId,
          {
            question: page.entityId && !context && !findingThread
              ? `${trimmed.slice(0, 700)}\nCurrent workspace record: ${page.label}`
              : trimmed,
            fiscalYear,
          },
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

        if (!controller.signal.aborted && !completed?.assistantMessage) throw new Error('The assistant did not return a response. Try again.')
        if (!controller.signal.aborted && completed) {
          completedTurn = true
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
          setAnnouncement('New response from BudgetPro.')
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setAskError(err?.message || 'Unable to reach the RA 12009 Compliance Advisor right now.')
      } finally {
        if (askAbortRef.current === controller) {
          askAbortRef.current = null
          setStreaming(false)
          setStreamStatus('')
          setStreamedDraft('')
          setMessages((list) => list.filter((message) => message.id !== tempId))
          if (fromComposer && !completedTurn) setQuestion((draft) => draft || trimmed)
        }
      }
    },
    [activeThreadId, findingThread, fiscalYear, page.entityId, page.label]
  )

  useEffect(() => {
    if (!request || loadingThreads || streaming || handledRequest.current === request.id) return
    handledRequest.current = request.id
    onRequestHandled(request.id)
    submitQuestion(request.context ? findingQuestion(request.context) : request.question, request.context)
  }, [request, loadingThreads, streaming, onRequestHandled, submitQuestion])

  useEffect(() => {
    const node = transcript.current
    if (node) node.scrollTop = node.scrollHeight
  }, [messages, streaming, streamedDraft])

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
    if (!loadingThreads && !streaming) submitQuestion(question, null, true)
  }

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (!streaming && !loadingThreads && question.trim().length >= 5) {
        submitQuestion(question, null, true)
      }
    }
  }


  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-muted px-4 py-2.5">
        <MessageSquare size={16} className="shrink-0 text-accent" aria-hidden />
        <select aria-label="Conversation" value={activeThreadId ?? ''} onChange={(event) => handleSelectThread(event.target.value)}
          disabled={loadingThreads || streaming} className="min-h-10 min-w-0 flex-1 rounded-md border border-border-muted bg-surface px-2 text-sm text-navy">
          <option value="" disabled>New conversation</option>
          {threads.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
        <Button variant="ghost" size="sm" icon={Plus} onClick={handleNewThread} disabled={loadingThreads || streaming}>New</Button>
        {activeThreadId && <Button variant="ghost" size="sm" icon={Trash2} aria-label="Delete conversation" onClick={handleDeleteThread} disabled={loadingThreads || streaming} />}
        {findingThread && (
          <span className="w-full break-words rounded-md bg-accent/10 px-2.5 py-1.5 text-xs text-navy">
            {activeThread.title} · {fiscalLabel(activeThread.fiscalYear ?? fiscalYear)}
          </span>
        )}
      </div>
      <div ref={transcript} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain bg-canvas px-4 py-3">
        {loadingThreads && <p role="status" className="py-3 text-sm text-text-secondary">Loading conversations…</p>}
        {!loadingThreads && !messages.length && !streaming && (
          <div className="space-y-5 py-5">
            <div>
              <span className="inline-grid size-10 place-items-center rounded-xl bg-accent/10 text-accent"><Sparkles size={20} aria-hidden /></span>
              <h3 className="mt-3 text-lg font-semibold text-navy">How can I help?</h3>
              <p className="mt-1 text-sm text-text-secondary">Explore budget figures, procurement rules, and municipal findings.</p>
            </div>
            <div className="grid gap-2">
              {priority && <Button className="justify-between" variant="secondary" onClick={() => submitQuestion(findingQuestion(priority), priority)}>Explain my priority finding <ArrowRight size={14} aria-hidden /></Button>}
              <Button className="justify-between" variant="secondary" onClick={() => submitQuestion('Summarize our municipal budget utilisation. Distinguish appropriations, obligations, gross expenses, and available balances.')}>Summarize budget utilisation <ArrowRight size={14} aria-hidden /></Button>
              {onOpenSandbox && <Button className="justify-between" variant="secondary" onClick={() => onOpenSandbox()}>Explore a what-if scenario <SlidersHorizontal size={14} aria-hidden /></Button>}
            </div>
          </div>
        )}
              {messages.map((msg, idx) => {
                const isUser = msg.role === 'user'
                if (isUser) {
                  return (
                    <div key={msg.id ?? `u-${idx}`} className="flex justify-end">
                      <div className="max-w-[90%] wrap-break-word whitespace-pre-wrap rounded-lg bg-accent/10 px-3 py-2 text-sm leading-relaxed text-navy">
                        {msg.content?.startsWith('Explain this BUDGETPRO finding and recommend a compliant next action')
                          ? 'Explain this finding and recommend a compliant next action.'
                          : msg.content}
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
                            className={t.phase === 'running' ? 'motion-safe:animate-spin text-accent' : 'text-success'}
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
                      <div className="h-3 w-11/12 motion-safe:animate-pulse rounded bg-border-muted" />
                      <div className="h-3 w-3/4 motion-safe:animate-pulse rounded bg-border-muted" />
                    </div>
                  )}
                </div>
              )}

        {askError && <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{askError}</p>}
      </div>
      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>
      <form onSubmit={handleAskSubmit} className="shrink-0 space-y-2 border-t border-border-muted bg-surface px-4 py-3">
        <label htmlFor="dss-policy-question" className="sr-only">Message BudgetPro</label>
        <textarea ref={inputRef} id="dss-policy-question" rows={2} maxLength={800} value={question}
          onChange={(event) => setQuestion(event.target.value)} onKeyDown={handleKeyDown} placeholder="Message BudgetPro"
          className="w-full resize-none rounded-md border border-border-strong bg-surface px-3 py-2 text-base text-navy placeholder:text-text-secondary md:text-sm" />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-text-secondary">Advisory only</span>
          <div className="flex items-center gap-2">
            {onOpenSandbox && messages.length > 0 && <Button variant="ghost" size="sm" icon={SlidersHorizontal} onClick={() => onOpenSandbox()}>What-if</Button>}
            {streaming ? <Button variant="secondary" size="sm" icon={Square} onClick={() => askAbortRef.current?.abort()}>Stop</Button>
              : <Button type="submit" size="sm" icon={Send} disabled={loadingThreads || question.trim().length < 5}>Send</Button>}
          </div>
        </div>
      </form>
    </div>
  )
}
