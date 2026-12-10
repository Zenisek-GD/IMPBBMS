import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from './useAuth'
import { ActionQueueContext } from './action-queue-context'
import { apiClient } from '../api/client'
import * as notificationsApi from '../api/notifications'

const currentYear = () => Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: 'Asia/Manila' }).format(new Date()))
const initialYear = (userId) => {
  try {
    const saved = sessionStorage.getItem(`workspace.fiscalYear.${userId}`)
    if (saved === 'all') return saved
    if (/^\d{4}$/.test(saved ?? '') && Number(saved) >= 1900) return Number(saved)
  } catch { /* Browser storage is optional. */ }
  return currentYear()
}
const EMPTY = { items: [], total: 0, counts: {}, queues: {}, overdue: 0, urgent: 0 }

export function ActionQueueProvider({ children }) {
  const { user } = useAuth()
  const userId = user?.id
  const isSupplier = user?.role === 'vendor'
  const permissionKey = `${user?.role ?? ''}:${(user?.permissions ?? []).join(',')}`
  const location = useLocation()
  const [selection, setSelection] = useState(() => ({ userId: userId, year: initialYear(userId) }))
  const fiscalYear = selection.userId === userId ? selection.year : initialYear(userId)
  const [snapshot, setSnapshot] = useState(null)
  const [inbox, setInbox] = useState(null)
  const [attempt, setAttempt] = useState(0)
  const refreshInbox = useRef(null)
  const refresh = useCallback(() => setAttempt((value) => value + 1), [])
  const refreshNotifications = useCallback(() => { refreshInbox.current?.() }, [])
  const setFiscalYear = useCallback((value) => {
    const year = value === 'all' ? 'all' : Number(value)
    if (year !== 'all' && (!Number.isInteger(year) || year < 1900 || year > 9999)) return
    try { sessionStorage.setItem(`workspace.fiscalYear.${userId}`, String(year)) } catch { /* optional */ }
    setSelection({ userId: userId, year })
  }, [userId])

  useEffect(() => {
    if (!userId) return undefined
    const controller = new AbortController()
    // All three surfaces receive this single snapshot. Reading an update does
    // not remove an outstanding approval or other unfinished workflow task.
    apiClient.get('/my-work', { params: { fiscalYear, limit: 1000 }, signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return
        if (!Array.isArray(data?.items) || !data?.counts || !Number.isFinite(data?.total)) throw new Error('Invalid action queue response')
        setSnapshot({ userId, permissionKey, fiscalYear, data, error: '' })
      })
      .catch((error) => {
        if (!controller.signal.aborted) setSnapshot({ userId, permissionKey, fiscalYear, data: EMPTY, error: error.response?.data?.message || 'Your action list could not be refreshed.' })
      })
    return () => controller.abort()
  }, [userId, permissionKey, fiscalYear, attempt, location.pathname])

  useEffect(() => {
    if (!userId) return undefined
    const controller = new AbortController()
    const stream = isSupplier ? notificationsApi.connectNotificationStream() : null
    let lastRefresh = Date.now()
    let refreshing = false
    let refreshQueued = false
    const syncInbox = async () => {
      if (controller.signal.aborted) return
      if (refreshing) {
        refreshQueued = true
        return
      }
      refreshing = true
      lastRefresh = Date.now()
      try {
        const data = await notificationsApi.fetchNotifications({ limit: 30 }, controller.signal)
        if (!controller.signal.aborted) setInbox({ userId, ...data, error: '' })
      } catch {
        if (!controller.signal.aborted) {
          setInbox((previous) => ({
            ...(previous?.userId === userId ? previous : {}),
            userId,
            error: 'Notifications could not be refreshed.',
          }))
        }
      } finally {
        refreshing = false
        if (refreshQueued) {
          refreshQueued = false
          syncInbox()
        }
      }
    }
    refreshInbox.current = syncInbox
    stream?.addEventListener('open', syncInbox)
    stream?.addEventListener('inbox-changed', syncInbox)
    const timer = isSupplier ? setInterval(() => {
      const streamOpen = stream && stream.readyState === EventSource.OPEN
      if (!refreshing && !document.hidden && (!streamOpen || Date.now() - lastRefresh >= 30_000)) syncInbox()
    }, 5_000) : undefined
    return () => {
      refreshInbox.current = null
      controller.abort()
      stream?.close()
      clearInterval(timer)
    }
  }, [userId, isSupplier])

  useEffect(() => {
    refreshNotifications()
  }, [userId, isSupplier, attempt, location.pathname, refreshNotifications])

  useEffect(() => {
    let debounce
    const schedule = () => { clearTimeout(debounce); debounce = setTimeout(refresh, 200) }
    const wake = () => { if (document.visibilityState !== 'hidden') schedule() }
    const timer = setInterval(wake, 30_000)
    window.addEventListener('procurement:changed', schedule)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearTimeout(debounce)
      clearInterval(timer)
      window.removeEventListener('procurement:changed', schedule)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [refresh])

  const active = snapshot?.userId === userId && snapshot?.fiscalYear === fiscalYear && snapshot?.permissionKey === permissionKey
  const data = active ? snapshot.data : EMPTY
  const markRead = async (id) => { await notificationsApi.markRead(id); refreshNotifications() }
  const markAllRead = async () => { await notificationsApi.markAllRead(); refreshNotifications() }
  return <ActionQueueContext.Provider value={{
    ...data, fiscalYear, setFiscalYear, refresh, loading: !active, error: active ? snapshot.error : '',
    notifications: inbox?.userId === userId ? inbox.notifications ?? [] : [],
    unreadCount: inbox?.userId === userId ? inbox.unreadCount ?? 0 : 0,
    notificationsLoading: inbox?.userId !== userId,
    notificationsError: inbox?.userId === userId ? inbox.error : '',
    refreshNotifications, markRead, markAllRead,
  }}>{children}</ActionQueueContext.Provider>
}
