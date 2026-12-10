import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, ArrowRight, Check, Copy, ExternalLink, Info, Lock, Printer, RefreshCw, SlidersHorizontal, Sparkles } from 'lucide-react'
import * as insightsApi from '../../api/insights'
import { useAuth } from '../../context/useAuth'
import { SYSTEM_NAME } from '../../config/branding'
import { resolveSafeDssRoute, labelForDssRoute } from '../../config/dssRoutes'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import DssPrintableMemoModal from '../../components/ai/DssPrintableMemoModal'
import CitationList from './DssCitationList'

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
      recommendedAction: 'Open the BudgetPro Assistant for procurement guidance or use What-if analysis to compare budget scenarios.',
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

const formatBriefForCopy = (brief) => {
  const lines = [
    `${SYSTEM_NAME} AI DECISION BRIEF — FY ${brief.fiscalYear}`,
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

export default function DssExecutiveBrief({
  fiscalYear, headline, aiStatus, riskSignals, reallocationOpportunities = [],
  expenseClassBreakdown = [], yoyComparison, lguThresholds, cachedBrief,
  isAdmin, onOpenSandbox, onAsk, toolbarRef,
}) {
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

  const briefAbortRef = useRef(null)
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

  useEffect(() => () => briefAbortRef.current?.abort(), [])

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

  useEffect(() => {
    if (!toolbarRef) return
    toolbarRef.current = {
      copy: handleCopyBrief,
      print: () => setShowPrintMemo(true),
      refresh: () => fetchBrief(true),
    }
    return () => { toolbarRef.current = null }
  })
  const isLiveAi = Boolean(aiBrief && !aiBrief.degradedFallback)

  return (
    <>
      <Card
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
              Gemini was temporarily unreachable, so {SYSTEM_NAME} synthesized this brief from live deterministic rules. Click <strong>Refresh</strong> to retry.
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
                              onAsk?.(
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
                      onClick={() => {
                        const suggestedAmt = Math.max(25_000, Math.round(opp.shiftableSurplus * 0.5))
                        onAsk?.(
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

    </>
  )
}
