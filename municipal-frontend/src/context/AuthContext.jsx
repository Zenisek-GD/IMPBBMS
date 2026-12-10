import { useEffect, useState, useCallback, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { advanceAuthEpoch } from '../api/client'
import * as authApi from '../api/auth'
import { AuthContext } from './auth-context'

const EXPIRY_WARNING_MS = 2 * 60 * 1000
const ACTIVITY_INTERVAL_MS = 15_000
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchmove', 'input']
const expiryMessage = (minutes) =>
  `Your session expired after ${[15, 30, 45, 60, 120].includes(minutes) ? minutes : 30} minutes of inactivity. Please log in again.`
const reachedDeadline = (user) => user &&
  (Date.now() >= user.sessionDeadline || performance.now() >= user.sessionMonotonicDeadline)

export function AuthProvider({ children }) {
  const [user, setUserState] = useState(null)
  const [isLoading, setIsLoading] = useState(true)
  const [authNotice, setAuthNotice] = useState('')
  const [sessionWarning, setSessionWarning] = useState(false)
  const current = useRef(null)
  const generation = useRef(0)
  const logoutPending = useRef(null)
  const activityPending = useRef(null)
  const warningAcknowledgedFor = useRef(null)
  const userId = user?.id
  const navigate = useNavigate()

  const setUser = useCallback((value) => {
    const previous = current.current
    let next = typeof value === 'function' ? value(previous) : value
    // A slower status check may have read the session just before a renewal.
    if (next && previous && next.id === previous.id && next.sessionStartedAt === previous.sessionStartedAt &&
      next.loginSessionExpiresAt < previous.loginSessionExpiresAt) {
      const { loginSessionExpiresAt, sessionDeadline, sessionMonotonicDeadline } = previous
      next = { ...next, loginSessionExpiresAt, sessionDeadline, sessionMonotonicDeadline }
    }
    if (next?.sessionDeadline) {
      try { sessionStorage.setItem('auth.lastDeadline', String(next.sessionDeadline)) } catch { /* storage unavailable */ }
      try { sessionStorage.setItem('auth.lastSessionDurationMinutes', String(next.sessionDurationMinutes ?? 30)) } catch { /* storage unavailable */ }
    }
    current.current = next
    setUserState(next)
  }, [])

  const clearSession = useCallback((message = '', broadcast = false) => {
    // Flush the latest form fields synchronously before protected views unmount.
    window.dispatchEvent(new Event('auth:before-clear'))
    generation.current += 1
    advanceAuthEpoch()
    setUser(null)
    setSessionWarning(false)
    setAuthNotice(message)
    if (broadcast) {
      try { localStorage.setItem('auth.signedOut', JSON.stringify({ at: Date.now(), message })) } catch { /* storage unavailable */ }
    }
    navigate('/login', { replace: true })
  }, [navigate, setUser])

  const expireSession = useCallback(() => {
    if (!current.current) return
    clearSession(expiryMessage(current.current.sessionDurationMinutes))
  }, [clearSession])

  const renewSession = useCallback(() => {
    const version = generation.current
    if (!current.current) return Promise.resolve(false)
    if (activityPending.current?.version === version) return activityPending.current.request
    const request = authApi.recordSessionActivity()
      .then((result) => {
        const active = current.current
        if (version !== generation.current || !active || !Number.isFinite(result?.loginSessionExpiresAt) ||
          result.sessionStartedAt !== active.sessionStartedAt) return false
        setUser({ ...active, ...result })
        setSessionWarning(false)
        return true
      })
      .catch(() => false)
      .finally(() => {
        if (activityPending.current?.request === request) activityPending.current = null
      })
    activityPending.current = { version, request }
    return request
  }, [setUser])

  useEffect(() => {
    let cancelled = false
    const version = generation.current
    authApi.fetchCurrentUser()
      .then((result) => {
        if (!cancelled && version === generation.current) setUser(result)
      })
      .catch((error) => {
        if (cancelled || version !== generation.current || error.response?.status !== 401) return
        let lastDeadline = 0
        try { lastDeadline = Number(sessionStorage.getItem('auth.lastDeadline')) } catch { /* storage unavailable */ }
        let lastDuration = 30
        try { lastDuration = Number(sessionStorage.getItem('auth.lastSessionDurationMinutes')) || 30 } catch { /* storage unavailable */ }
        if (lastDeadline && Date.now() >= lastDeadline) setAuthNotice(expiryMessage(lastDuration))
      })
      .finally(() => { if (!cancelled) setIsLoading(false) })
    return () => { cancelled = true }
  }, [setUser])

  useEffect(() => {
    const unauthorized = (event) => {
      if (!current.current && event.detail?.code !== 'SESSION_EXPIRED') return
      const expired = event.detail?.code === 'SESSION_EXPIRED' ||
        reachedDeadline(current.current)
      const message = event.detail?.code === 'SESSION_EXPIRED' ? event.detail.message : ''
      clearSession(expired ? (message || expiryMessage(current.current?.sessionDurationMinutes)) : (event.detail?.message || 'Please log in again.'))
    }
    const enrollmentRequired = () => {
      if (current.current) setUser((previous) => ({ ...previous, mfaEnrollmentRequired: true }))
      navigate('/account/two-factor', { replace: true })
    }
    const signedOut = (event) => {
      if (event.key !== 'auth.signedOut' || !current.current) return
      let message = ''
      try { message = JSON.parse(event.newValue)?.message || '' } catch { /* malformed local notice */ }
      clearSession(message)
    }
    window.addEventListener('auth:unauthorized', unauthorized)
    window.addEventListener('auth:enrollment-required', enrollmentRequired)
    window.addEventListener('storage', signedOut)
    return () => {
      window.removeEventListener('auth:unauthorized', unauthorized)
      window.removeEventListener('auth:enrollment-required', enrollmentRequired)
      window.removeEventListener('storage', signedOut)
    }
  }, [clearSession, navigate, setUser])

  useEffect(() => {
    if (!userId) return
    let checking = false
    let cancelled = false
    const version = generation.current
    const revalidate = async () => {
      if (!current.current || checking) return
      checking = true
      try {
        const result = await authApi.fetchCurrentUser()
        if (!cancelled && version === generation.current && current.current) setUser(result)
      } catch {
        if (!cancelled && version === generation.current && reachedDeadline(current.current)) expireSession()
      } finally { checking = false }
    }
    const checkDeadline = () => {
      const active = current.current
      if (reachedDeadline(active)) {
        // Another tab can renew the same session while this tab is suspended.
        // Verify the stored deadline before signing out on a local estimate.
        revalidate()
        return
      }
      if (active) {
        const deadlineKey = active.loginSessionExpiresAt
        setSessionWarning(
          active.sessionDeadline - Date.now() <= EXPIRY_WARNING_MS &&
          warningAcknowledgedFor.current !== deadlineKey
        )
      }
    }
    const wake = () => { if (document.visibilityState !== 'hidden') revalidate() }
    // Fast local redirect plus independent server checks, also on resume.
    const timer = setInterval(checkDeadline, 250)
    const heartbeat = setInterval(revalidate, 5_000)
    window.addEventListener('focus', wake)
    window.addEventListener('pageshow', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      cancelled = true
      clearInterval(timer)
      clearInterval(heartbeat)
      window.removeEventListener('focus', wake)
      window.removeEventListener('pageshow', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [userId, expireSession, setUser])

  useEffect(() => {
    if (!userId) return
    let timer
    let nextReport = 0
    let lastInteraction = 0
    const report = () => {
      timer = undefined
      const now = performance.now()
      // Skip queued input if the tab was suspended before sending it.
      if (now - lastInteraction > 2 * ACTIVITY_INTERVAL_MS) return
      nextReport = now + ACTIVITY_INTERVAL_MS
      renewSession()
    }
    const onActivity = (event) => {
      if (!event.isTrusted || document.hidden || event.target?.closest?.('#session-warning')) return
      lastInteraction = performance.now()
      if (timer !== undefined) return
      if (lastInteraction >= nextReport) report()
      else timer = setTimeout(report, nextReport - lastInteraction)
    }
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, onActivity, { capture: true, passive: true })
    return () => {
      clearTimeout(timer)
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, onActivity, true)
    }
  }, [userId, renewSession])

  useEffect(() => {
    // Hide protected DOM before a back/forward-cache snapshot, then revalidate
    // before displaying it again after restoration.
    const hide = () => { if (current.current) document.documentElement.style.visibility = 'hidden' }
    const restore = async (event) => {
      if (event.persisted) {
        const version = generation.current
        try {
          const result = await authApi.fetchCurrentUser()
          if (version === generation.current) setUser(result)
        } catch { setUser(null) }
      }
      document.documentElement.style.visibility = ''
    }
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', restore)
    return () => {
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', restore)
      document.documentElement.style.visibility = ''
    }
  }, [setUser])

  const login = useCallback(async (email, password) => {
    await logoutPending.current?.catch(() => {})
    generation.current += 1
    advanceAuthEpoch()
    setAuthNotice('')
    setUser(null)
    const result = await authApi.login(email, password)
    if (!result?.mfaRequired) setUser(result)
    return result
  }, [setUser])

  const logout = useCallback(async () => {
    // Clear protected views immediately; server-side revocation is still required.
    try { sessionStorage.removeItem('auth.lastDeadline') } catch { /* storage unavailable */ }
    try { sessionStorage.removeItem('auth.lastSessionDurationMinutes') } catch { /* storage unavailable */ }
    clearSession('', true)
    const request = authApi.logout()
    logoutPending.current = request
    try { await request; return true }
    catch {
      setAuthNotice('You were signed out of this browser, but the server could not be reached to end the session.')
      return false
    } finally { logoutPending.current = null }
  }, [clearSession])

  const continueSession = useCallback(async () => {
    const renewed = await renewSession()
    if (renewed) warningAcknowledgedFor.current = null
    return renewed
  }, [renewSession])

  const dismissSessionWarning = useCallback(() => {
    warningAcknowledgedFor.current = current.current?.loginSessionExpiresAt ?? null
    setSessionWarning(false)
  }, [])

  return (
    <AuthContext.Provider value={{ user, setUser, isLoading, authNotice, sessionWarning, continueSession, dismissSessionWarning, login, logout }}>
      {children}
    </AuthContext.Provider>
  )
}
