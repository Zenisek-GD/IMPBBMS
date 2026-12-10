import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Sparkles,
  Send,
  Square,
  ShieldCheck,
  AlertTriangle,
  Wrench,
  Lock,
  ExternalLink,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import * as insightsApi from '../../api/insights'
import { usePermissions } from '../../context/usePermissions'
import Button from '../ui/Button'
import Badge from '../ui/Badge'
import Modal from '../ui/Modal'
import AiMarkdown from './AiMarkdown'
import TechnicalTraceAccordion from './TechnicalTraceAccordion'

const SCOPE_CONFIG = {
  marketScoping: {
    title: 'Market Scoping AI Co-Pilot',
    subtitle: 'RA 12009 Sec. 10 & GPPB Res. No. 03-2025 compliance assistant (read-only)',
    quickPrompts: [
      {
        label: 'Audit ABC vs. market median',
        question: 'Audit this Market Scoping study: is the proposed ABC aligned with the normalized market median and are there pricing or variance flags?',
      },
      {
        label: 'Check GPPB Sec. 10.4 matrix',
        question: 'Check the completeness of the 6 GPPB Sec. 10.4 matrix parameters and list anything missing before BAC verification.',
      },
      {
        label: 'Review spec & supplier risks',
        question: 'Identify any restrictive specification flags, thin supplier funnel issues, or delivery risks in this Market Scoping study.',
      },
    ],
  },
  appEntry: {
    title: 'PPMP / APP AI Co-Pilot',
    subtitle: 'RA 12009 threshold, Market Scoping gate & division pool check (read-only)',
    quickPrompts: [
      {
        label: 'Check mode & RA 12009 ceiling',
        question: 'Verify if the selected procurement mode and ABC comply with our LGU RA 12009 ceilings, posting rules, and mandatory pre-bid conference floor.',
      },
      {
        label: 'Check Market Scoping readiness',
        question: 'Check whether this PPMP/APP line satisfies our RA 12009 Sec. 10 Market Scoping readiness policy and highlight any gaps.',
      },
      {
        label: 'Check division/parent pool',
        question: 'Check the parent appropriation and division planning pool headroom for this PPMP/APP entry.',
      },
    ],
  },
  pr: {
    title: 'Purchase Requisition AI Co-Pilot',
    subtitle: 'LGC Sec. 344 routing, bottleneck & contract splitting check (read-only)',
    quickPrompts: [
      {
        label: 'Scan splitting & bottlenecks',
        question: 'Check whether our department or divisions have any 30-day contract splitting risks above the SVP ceiling or stalled PR bottlenecks.',
      },
      {
        label: 'Check LGC Sec. 344 steps',
        question: 'Explain the required LGC Sec. 344 and RA 12009 signature and certification steps remaining before bidding can start.',
      },
    ],
  },
  appropriation: {
    title: 'Budget & Division Pool AI Co-Pilot',
    subtitle: 'Parent pool, division ceilings & centavo-exact What-If simulator (read-only)',
    quickPrompts: [
      {
        label: 'Summarize division pools',
        question: 'Summarize the enacted authority, parent unallocated pool, and per-division utilization for this appropriation.',
      },
      {
        label: 'Simulate a division shift',
        question: 'Identify any under-utilized division with shiftable surplus and run a read-only What-If budget shift simulation under LGC Sec. 305/336.',
      },
      {
        label: 'Check reversion exposure',
        question: 'Does this appropriation face Dec 31 reversion under LGC Sec. 322, and what obligation priorities apply?',
      },
    ],
  },
  rfq: {
    title: 'Solicitation & Evaluation AI Co-Pilot',
    subtitle: 'RA 12009 posting, pre-bid, observer, EPA & blind-evaluation checks (strictly zero sealed-bid access)',
    quickPrompts: [
      {
        label: 'Check posting & pre-bid rules',
        question: 'Audit this solicitation for PhilGEPS posting window compliance (IRR Sec. 50.3 / 34.3), mandatory pre-bid conference floor (IRR Sec. 51.1), and observer 5-day notice rules (IRR Sec. 43).',
      },
      {
        label: 'Check evaluation & protest holds',
        question: 'Check TWG/BAC blind evaluation readiness, active protests blocking award (IRR Sec. 86), EPA award prerequisites (IRR Sec. 12.4), and Two-Failed-Biddings review obligations (IRR Sec. 64).',
      },
      {
        label: 'Explain SCRB / post-qualification rules',
        question: 'Explain the mandatory post-qualification and compliance steps under RA 12009 IRR Sec. 58 and Sec. 65 without selecting or ranking any bidder.',
      },
    ],
  },
  contract: {
    title: 'Contract Delivery & LD AI Co-Pilot',
    subtitle: 'RA 12009 Sec. 67–71 contract clock, Liquidated Damages, securities & invoice compliance (read-only)',
    quickPrompts: [
      {
        label: 'Check delay & Liquidated Damages',
        question: 'Review this contract’s Notice to Proceed clock, days of delay, estimated Liquidated Damages (0.1%/day), and whether the 10% rescission threshold under IRR Sec. 71 is approached.',
      },
      {
        label: 'Check securities & variation ceiling',
        question: 'Verify whether performance/warranty securities (IRR Sec. 68) are posted and whether cumulative variation orders stay within the 10% statutory ceiling (IRR Sec. 71).',
      },
      {
        label: 'Check deliveries & unpaid invoices',
        question: 'Summarize delivery inspection status, certified unpaid invoices, retention held, and required accounting/treasury next steps.',
      },
    ],
  },
}

function CompactCitations({ citations }) {
  const [openKey, setOpenKey] = useState(null)
  if (!Array.isArray(citations) || citations.length === 0) return null
  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-[11px] font-medium text-text-faint">Verified sources:</span>
        {citations.map((c) => {
          const key = c.chunkKey ?? c.sectionRef
          const isOpen = openKey === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => setOpenKey(isOpen ? null : key)}
              className="inline-flex items-center gap-1 rounded-full border border-info/30 bg-info/10 px-2 py-0.5 text-[11px] font-medium text-info hover:bg-info/15"
            >
              <span>{c.sectionRef}</span>
              {isOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
            </button>
          )
        })}
      </div>
      {openKey && (() => {
        const sel = citations.find((c) => (c.chunkKey ?? c.sectionRef) === openKey)
        if (!sel) return null
        return (
          <div className="rounded border border-border-muted bg-sidebar/70 p-2.5 text-xs">
            <p className="font-semibold text-navy">
              {sel.law} — {sel.sectionRef}: {sel.title}
            </p>
            <p className="mt-1 leading-relaxed text-text-secondary">{sel.excerpt}</p>
          </div>
        )
      })()}
    </div>
  )
}

export default function InlineAiCopilot({
  scopeContext,
  entityId,
  entityLabel = '',
  fiscalYear = 'all',
  buttonLabel = 'AI Co-Pilot',
  size = 'sm',
}) {
  const permissions = usePermissions()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [question, setQuestion] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [activeTools, setActiveTools] = useState([])
  const [streamedText, setStreamedText] = useState('')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const abortRef = useRef(null)

  useEffect(() => () => abortRef.current?.abort(), [])

  const canUseCopilot = permissions.has('dss.aiCopilot')
  const canOpenFullDss = permissions.has('audit.viewAll') || permissions.has('budget.view')

  const runCheck = useCallback(
    async (rawQuestion) => {
      const trimmed = String(rawQuestion ?? '').trim()
      if (trimmed.length < 5) {
        setError('Enter a question of at least 5 characters or choose a quick check.')
        return
      }
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller

      setQuestion(trimmed)
      setStreaming(true)
      setError('')
      setResult(null)
      setStreamedText('')
      setActiveTools([])
      setStatusMessage('Validating scope & statutory rules…')

      try {
        const finalPayload = await insightsApi.streamDssAiCopilot(
          {
            scopeContext,
            entityId: Number(entityId),
            fiscalYear,
            question: trimmed,
          },
          {
            signal: controller.signal,
            onEvent: ({ type, data }) => {
              if (type === 'status') {
                setStatusMessage(data?.message || 'Analyzing…')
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
                setStreamedText((prev) => prev + data.text)
              }
            },
          }
        )

        if (!controller.signal.aborted && finalPayload) {
          setResult(finalPayload)
          setStreamedText(finalPayload.answer ?? '')
        }
      } catch (err) {
        if (err?.name === 'AbortError' || controller.signal.aborted) return
        setError(err?.message || 'Unable to reach AI Co-Pilot right now.')
      } finally {
        if (!controller.signal.aborted) {
          setStreaming(false)
          setStatusMessage('')
        }
      }
    },
    [scopeContext, entityId, fiscalYear]
  )

  if (!canUseCopilot || !entityId) return null
  const cfg = SCOPE_CONFIG[scopeContext] ?? SCOPE_CONFIG.appEntry

  const handleClose = () => {
    abortRef.current?.abort()
    setStreaming(false)
    setOpen(false)
  }

  return (
    <>
      <Button
        size={size}
        variant="secondary"
        icon={Sparkles}
        onClick={() => setOpen(true)}
        title={`Open read-only ${cfg.title}`}
      >
        {buttonLabel}
      </Button>

      {open && (
        <Modal
          title={cfg.title}
          subtitle={entityLabel ? `${entityLabel} · ${cfg.subtitle}` : cfg.subtitle}
          size="lg"
          onClose={handleClose}
          floatingControls={
            canOpenFullDss ? (
              <Button
                size="sm"
                variant="secondary"
                icon={ExternalLink}
                onClick={() => {
                  handleClose()
                  navigate('/dss')
                }}
              >
                Full AI DSS
              </Button>
            ) : null
          }
        >
          <div className="space-y-4">
            {/* One-click compliance checks */}
            <div>
              <p className="mb-2 text-[11.5px] font-medium text-text-secondary">Quick read-only checks</p>
              <div className="flex flex-wrap gap-1.5">
                {cfg.quickPrompts.map((chip) => (
                  <button
                    key={chip.label}
                    type="button"
                    disabled={streaming}
                    onClick={() => runCheck(chip.question)}
                    className="rounded-full border border-border-muted bg-sidebar px-3 py-1.5 text-xs font-medium text-navy transition-colors hover:border-accent hover:text-accent disabled:opacity-50"
                  >
                    {chip.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Free-text scoped prompt */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                runCheck(question)
              }}
              className="space-y-2"
            >
              <label htmlFor={`copilot-input-${scopeContext}-${entityId}`} className="sr-only">
                Ask AI Co-Pilot about this record
              </label>
              <textarea
                id={`copilot-input-${scopeContext}-${entityId}`}
                rows={2}
                maxLength={800}
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder="Ask a compliance, threshold, pricing, or What-If question about this record…"
                className="w-full rounded-md border border-border-strong bg-surface px-3 py-2 text-[13px] text-navy placeholder:text-text-faint focus:border-accent focus:ring-2 focus:ring-accent/15 focus:outline-none"
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-text-faint">
                  Scoped to this record · Read-only advisory · Zero PII
                </span>
                <div className="flex items-center gap-2">
                  {streaming ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Square}
                      onClick={() => {
                        abortRef.current?.abort()
                        setStreaming(false)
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
                      Run Check
                    </Button>
                  )}
                </div>
              </div>
            </form>

            {error && (
              <p role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}

            {/* Live tool progress pills */}
            {(streaming || activeTools.length > 0) && (
              <div className="space-y-2 rounded-md border border-border-muted bg-sidebar/50 px-3 py-2.5 text-xs">
                {streaming && statusMessage && (
                  <p className="font-medium text-navy">{statusMessage}</p>
                )}
                {activeTools.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {activeTools.map((t, idx) => (
                      <span
                        key={`${t.tool}-${idx}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-border-muted bg-surface px-2.5 py-0.5 text-[11px] text-navy"
                      >
                        <Wrench size={11} className={t.phase === 'running' ? 'animate-spin text-accent' : 'text-success'} />
                        <span>{t.label}</span>
                        {t.durationMs != null && (
                          <span className="tabular-nums text-text-faint">{t.durationMs}ms</span>
                        )}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Streamed / Final Response */}
            {(streamedText || result) && (
              <div aria-live="polite" className="rounded-md border border-border-muted bg-surface p-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-navy">
                    {result?.refused ? (
                      <>
                        <AlertTriangle size={14} className="text-warning" />
                        Compliance Safeguard
                      </>
                    ) : (
                      <>
                        <ShieldCheck size={14} className="text-success" />
                        Advisory Findings
                      </>
                    )}
                  </span>
                  {result?.modelTier && (
                    <Badge tone={result.modelTier === 'deep' ? 'info' : 'neutral'}>
                      {result.modelTier === 'deep' ? 'Deep Tier' : 'Fast Tier'}
                    </Badge>
                  )}
                </div>

                <AiMarkdown content={streamedText} streaming={streaming} />

                {result && (
                  <>
                    <CompactCitations citations={result.citations} />
                    <TechnicalTraceAccordion trace={result.technicalTrace} />
                  </>
                )}
              </div>
            )}

            <footer className="flex items-start gap-2 border-t border-border-muted pt-3 text-[11px] leading-relaxed text-text-faint">
              <Lock size={12} className="mt-0.5 shrink-0" />
              <span>
                Strictly advisory and read-only. This co-pilot cannot approve, verify, obligate, or modify any record.
              </span>
            </footer>
          </div>
        </Modal>
      )}
    </>
  )
}
