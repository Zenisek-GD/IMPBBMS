import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router-dom'
import { Maximize2, MessageCircle, Minimize2, Sparkles, X } from 'lucide-react'
import { useActionQueue } from '../../context/useActionQueue'
import { useAuth } from '../../context/useAuth'
import { usePermissions } from '../../context/usePermissions'
import { resolveSafeDssRoute } from '../../config/dssRoutes'
import { fetchDss } from '../../api/insights'
import Button from '../ui/Button'
import Modal from '../ui/Modal'
import { BudgetProAssistantContext } from './useBudgetProAssistant'
import { assistantPage, findingContext, findingSource, fiscalLabel, rankedFindings } from './dssWorkspace'

const Chat = lazy(() => import('../../pages/insights/AiAdvisoryPanel'))
const Sandbox = lazy(() => import('./WhatIfBudgetSandboxModal'))
const MOBILE = '(max-width: 767px)'
const subscribeMobile = (callback) => {
  const query = window.matchMedia(MOBILE)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}
const isMobile = () => window.matchMedia(MOBILE).matches
const toolsClass = 'size-11 shrink-0 place-items-center rounded-md text-text-secondary hover:bg-sidebar hover:text-navy focus-visible:outline-2 focus-visible:outline-accent md:size-10'

export default function BudgetProAssistant({ children, navigation, blocked = false }) {
  const { fiscalYear } = useActionQueue()
  const { user } = useAuth()
  const { pathname } = useLocation()
  const permission = usePermissions()
  const allowed = permission.hasAny('audit.viewAll', 'budget.view')
  const canSimulate = allowed && permission.hasAny('budget.allocateDivisions', 'budget.manageAppropriations', 'audit.viewAll')
  const page = assistantPage(pathname, navigation)
  const mobile = useSyncExternalStore(subscribeMobile, isMobile, () => false)
  const [open, setOpen] = useState(false)
  const [started, setStarted] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [request, setRequest] = useState(null)
  const [sandbox, setSandbox] = useState(null)
  const [snapshot, setSnapshot] = useState(null)
  const [refreshToken, setRefreshToken] = useState(0)
  const [viewport, setViewport] = useState(null)
  const dialogRef = useRef(null)
  const launcherRef = useRef(null)
  const returnFocusRef = useRef(null)
  const sandboxFocusRef = useRef(null)
  const closeRef = useRef(null)
  const sequence = useRef(0)
  const shown = open && allowed && sandbox?.year !== fiscalYear && !blocked
  const onDashboard = pathname === '/dss'
  const shouldFetch = allowed && (onDashboard || started || Boolean(sandbox))
  const current = snapshot?.year === fiscalYear && snapshot.version === refreshToken ? snapshot : null
  const data = current?.data ?? null
  const error = current?.error ?? ''
  const loading = shouldFetch && !current

  useEffect(() => {
    if (!shouldFetch) return
    const abort = new AbortController()
    fetchDss({ fiscalYear }, { signal: abort.signal })
      .then((data) => { if (!abort.signal.aborted) setSnapshot({ year: fiscalYear, version: refreshToken, data }) })
      .catch((issue) => {
        if (!abort.signal.aborted) setSnapshot({
          year: fiscalYear, version: refreshToken,
          error: issue.response?.data?.message || 'Decision support could not be loaded.',
        })
      })
    return () => abort.abort()
  }, [fiscalYear, onDashboard, refreshToken, shouldFetch])

  const restoreFocus = useCallback(() => {
    requestAnimationFrame(() => {
      const trigger = returnFocusRef.current
      if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus()
      else launcherRef.current?.focus()
    })
  }, [])

  const openAssistant = useCallback((text, context = null) => {
    if (!allowed) return
    if (text || context) setRequest({ id: ++sequence.current, year: fiscalYear, question: text, context })
    if (!dialogRef.current?.open) returnFocusRef.current = document.activeElement
    setStarted(true)
    setOpen(true)
  }, [allowed, fiscalYear])

  const closeAssistant = useCallback(() => {
    setOpen(false)
    restoreFocus()
  }, [restoreFocus])

  const onRequestHandled = useCallback((id) => {
    setRequest((value) => value?.id === id ? null : value)
  }, [])

  useLayoutEffect(() => {
    const panel = dialogRef.current
    if (!panel) return
    if (!shown) {
      if (panel.open) panel.close()
      return
    }
    if (panel.open) panel.close()
    if (mobile) panel.showModal()
    else panel.show()
    closeRef.current?.focus({ preventScroll: true })
  }, [shown, mobile])

  useEffect(() => {
    if (!shown || !mobile || !window.visualViewport) return
    const visualViewport = window.visualViewport
    const update = () => setViewport({ height: visualViewport.height, top: visualViewport.offsetTop })
    update()
    visualViewport.addEventListener('resize', update)
    visualViewport.addEventListener('scroll', update)
    return () => {
      visualViewport.removeEventListener('resize', update)
      visualViewport.removeEventListener('scroll', update)
    }
  }, [shown, mobile])

  const openSandbox = useCallback((selection = null) => {
    if (!canSimulate) return
    sandboxFocusRef.current = document.activeElement
    setSandbox({ selection, year: fiscalYear })
  }, [canSimulate, fiscalYear])

  const closeSandbox = () => {
    setSandbox(null)
    requestAnimationFrame(() => {
      if (sandboxFocusRef.current?.getClientRects().length) sandboxFocusRef.current.focus()
    })
  }

  const priority = rankedFindings(data?.riskSignals)[0]
  const prioritySource = priority && resolveSafeDssRoute(findingSource(priority), user?.role ?? user?.Role?.key, user?.permissions)
  const activeSandbox = canSimulate && sandbox?.year === fiscalYear ? sandbox : null
  const refresh = () => setRefreshToken((value) => value + 1)
  const assistant = { data, error, loading, allowed, canSimulate, openAssistant, openSandbox, refresh }

  return (
    <BudgetProAssistantContext.Provider value={assistant}>
      {children}
      {allowed && (
        <button
          ref={launcherRef}
          type="button"
          aria-expanded={shown}
          aria-controls="budgetpro-assistant"
          aria-haspopup="dialog"
          hidden={shown || blocked || Boolean(activeSandbox)}
          onClick={() => openAssistant()}
          className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-30 flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 py-2.5 text-sm font-semibold text-accent-fg shadow-lg hover:bg-accent/90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent md:right-6 md:bottom-6 [&[hidden]]:hidden"
        >
          <MessageCircle size={19} aria-hidden />
          Ask BudgetPro
        </button>
      )}
      {allowed && (
        <dialog
          id="budgetpro-assistant"
          ref={dialogRef}
          aria-labelledby="budgetpro-assistant-title"
          onCancel={(event) => { event.preventDefault(); closeAssistant() }}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            event.preventDefault()
            event.stopPropagation()
            closeAssistant()
          }}
          style={mobile && shown && viewport ? { height: viewport.height, top: viewport.top } : undefined}
          className={`fixed inset-0 z-40 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden bg-surface text-navy shadow-2xl open:flex open:flex-col backdrop:bg-transparent md:inset-auto md:right-6 md:bottom-6 md:m-0 md:max-h-[calc(100dvh-3rem)] md:rounded-2xl md:border md:border-border-muted ${expanded ? 'md:h-[calc(100dvh-3rem)] md:w-[min(44rem,calc(100vw-3rem))]' : 'md:h-[min(42rem,calc(100dvh-3rem))] md:w-[27rem]'}`}
        >
          <header className="flex shrink-0 items-center gap-3 border-b border-border-muted px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
            <span className="inline-grid size-10 shrink-0 place-items-center rounded-xl bg-accent/10 text-accent"><Sparkles size={20} aria-hidden /></span>
            <div className="min-w-0 flex-1">
              <h2 id="budgetpro-assistant-title" className="text-base font-semibold text-navy">BudgetPro Assistant</h2>
              <p className="wrap-break-word text-xs text-text-secondary">{fiscalLabel(fiscalYear)} · {page.label}</p>
            </div>
            <button type="button" className={`${toolsClass} hidden md:inline-grid`} aria-label={expanded ? 'Restore assistant size' : 'Expand assistant'} aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
              {expanded ? <Minimize2 size={17} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
            </button>
            <button ref={closeRef} type="button" className={`${toolsClass} inline-grid`} aria-label="Close BudgetPro Assistant" onClick={closeAssistant}><X size={20} aria-hidden /></button>
          </header>
          {started && (
            <Suspense fallback={<p className="p-4 text-sm text-text-secondary" role="status">Loading assistant…</p>}>
              <Chat
                key={String(fiscalYear)}
                fiscalYear={fiscalYear}
                page={page}
                request={request?.year === fiscalYear ? request : null}
                onRequestHandled={onRequestHandled}
                priority={priority ? findingContext(priority, fiscalYear, prioritySource) : null}
                onOpenSandbox={canSimulate ? openSandbox : null}
              />
            </Suspense>
          )}
          <div aria-hidden="true" className="shrink-0 bg-surface pb-[env(safe-area-inset-bottom)]" />
        </dialog>
      )}
      {activeSandbox && (
        <Suspense fallback={null}>
          {data ? (
            <Sandbox
              divisionPools={data.divisionPools ?? []}
              initialSelection={activeSandbox.selection}
              onClose={closeSandbox}
              onAskAdvisor={(text) => { setSandbox(null); openAssistant(text) }}
            />
          ) : <SandboxLoading loading={loading} error={error} onClose={closeSandbox} onRetry={refresh} />}
        </Suspense>
      )}
    </BudgetProAssistantContext.Provider>
  )
}

function SandboxLoading({ loading, error, onClose, onRetry }) {
  return (
    <Modal title="What-if analysis" onClose={onClose}>
      {loading ? <p role="status" className="text-sm text-text-secondary">Loading budget allocations…</p> : (
        <div className="space-y-3">
          <p role="alert" className="text-sm text-danger">{error || 'Budget allocations are unavailable.'}</p>
          <Button variant="secondary" onClick={onRetry}>Retry</Button>
        </div>
      )}
    </Modal>
  )
}
