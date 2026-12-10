import { apiClient } from './client'

export const fetchAuditLog = (params = {}) =>
  apiClient.get('/audit', { params }).then((res) => res.data)

export const verifyAuditChain = () => apiClient.get('/audit/verify').then((res) => res.data)

export const fetchAuditFacets = (params = {}) =>
  apiClient.get('/audit/facets', { params }).then((res) => res.data)

export const fetchEntityTimeline = (entityRef, entityId) =>
  apiClient.get(`/audit/timeline/${entityRef}/${entityId}`).then((res) => res.data)

// The export is a CSV download, so it bypasses the JSON client.
export const auditExportUrl = `${apiClient.defaults.baseURL}/audit/export`

export const fetchDss = (params = {}, { signal } = {}) => apiClient.get('/dss', { params, signal }).then((res) => res.data)

export const generateDssAiBrief = ({ fiscalYear, forceRefresh = false } = {}, { signal } = {}) =>
  apiClient.post('/dss/ai/brief', { fiscalYear, forceRefresh }, { timeout: 60000, signal }).then((res) => res.data)

export const askDssPolicyAdvisor = ({ question, fiscalYear, history = [] } = {}, { signal } = {}) =>
  apiClient.post('/dss/ai/ask', { question, fiscalYear, history }, { timeout: 60000, signal }).then((res) => res.data)

export const fetchDssAiHistory = (params = {}) =>
  apiClient.get('/dss/ai/history', { params }).then((res) => res.data)

export const fetchDssMethodology = () =>
  apiClient.get('/dss/methodology').then((res) => res.data)

export const simulateBudgetShift = (payload = {}) =>
  apiClient.post('/dss/simulate-budget-shift', payload).then((res) => res.data)

export const submitDssAiMessageFeedback = (messageId, payload = {}) =>
  apiClient.post(`/dss/ai/messages/${messageId}/feedback`, payload).then((res) => res.data)

export const fetchDssAiQualityMetrics = () =>
  apiClient.get('/dss/ai/quality-metrics').then((res) => res.data)

export const fetchDssAiThreads = (params = {}) =>
  apiClient.get('/dss/ai/threads', { params }).then((res) => res.data)

export const createDssAiThread = (payload = {}) =>
  apiClient.post('/dss/ai/threads', payload).then((res) => res.data)

export const fetchDssAiThread = (threadId) =>
  apiClient.get(`/dss/ai/threads/${threadId}`).then((res) => res.data)

export const deleteDssAiThread = (threadId) =>
  apiClient.delete(`/dss/ai/threads/${threadId}`).then((res) => res.data)

export const postDssAiThreadMessage = (threadId, payload = {}, { signal } = {}) =>
  apiClient
    .post(`/dss/ai/threads/${threadId}/messages`, payload, { timeout: 60000, signal })
    .then((res) => res.data)

export const postDssAiCopilot = (payload = {}, { signal } = {}) =>
  apiClient.post('/dss/ai/copilot', payload, { timeout: 60000, signal }).then((res) => res.data)

/**
 * Streams a POST Server-Sent Events endpoint (`event: <name>\ndata: <json>\n\n`).
 * Preserves first-party httpOnly session cookies and X-Requested-With CSRF protection.
 */
export const streamDssSse = async (path, payload = {}, { signal, onEvent } = {}) => {
  const base = String(apiClient.defaults.baseURL ?? '/api').replace(/\/$/, '')
  const url = `${base}${path.startsWith('/') ? path : `/${path}`}`
  const response = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: JSON.stringify(payload),
    signal,
  })

  if (!response.ok) {
    let message = `Request failed (${response.status}).`
    let code = null
    try {
      const errJson = await response.json()
      if (errJson?.message) message = errJson.message
      if (errJson?.code) code = errJson.code
    } catch {
      /* non-JSON error body */
    }
    const err = new Error(message)
    err.status = response.status
    err.code = code
    throw err
  }

  if (!response.body) {
    throw new Error('Streaming response body is unavailable in this browser.')
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let completedPayload = null
  let streamError = null

  const processBlock = (rawBlock) => {
    const lines = rawBlock.split(/\r?\n/)
    let eventName = 'message'
    const dataLines = []
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim()
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim())
      }
    }
    if (dataLines.length === 0) return
    const rawData = dataLines.join('\n')
    let parsed = rawData
    try {
      parsed = JSON.parse(rawData)
    } catch {
      /* keep raw text */
    }
    if (eventName === 'complete') {
      completedPayload = parsed
    } else if (eventName === 'error') {
      streamError = parsed
    }
    if (typeof onEvent === 'function') {
      onEvent({ type: eventName, data: parsed })
    }
  }

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const blocks = buffer.split(/\r?\n\r?\n/)
      buffer = blocks.pop() ?? ''
      for (const block of blocks) {
        if (block.trim()) processBlock(block)
      }
    }
    if (buffer.trim()) processBlock(buffer)
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* already released */
    }
  }

  if (streamError) {
    const err = new Error(streamError.message || 'AI advisory stream failed.')
    err.status = streamError.statusCode ?? 500
    err.code = streamError.code ?? 'AI_STREAM_ERROR'
    throw err
  }

  return completedPayload
}

export const streamDssAiThreadMessage = (threadId, payload = {}, opts = {}) =>
  streamDssSse(`/dss/ai/threads/${threadId}/stream`, payload, opts)

export const streamDssAiCopilot = (payload = {}, opts = {}) =>
  streamDssSse('/dss/ai/copilot/stream', payload, opts)

// The server, rather than browser-side role heuristics, decides what may move
// next in a workflow.  The dashboard only renders these safe display fields.
export const fetchMyWork = (params = {}) => apiClient.get('/my-work', { params }).then((res) => res.data)

// Transparency reads live in api/transparency.js — they are public and need no
// session, unlike everything in this module.

export const OUTCOME_TONES = { success: 'success', denied: 'danger', failed: 'warning' }

// ── READABLE ACTION NAMES ────────────────────────────────────────────────────
// The audit table used to print the raw action key — "auth.login.success",
// "budget.executive.transition" — which is the right shape for grepping a log
// file and the wrong shape for a screen an auditor or a COA reviewer reads.
// The key is still there, in the detail dialog and in the CSV export, so
// nothing that scripts against it breaks.
//
// Every key mirrors AUDIT_ACTIONS in municipal_backend/services/auditLog.js.
// A key with no entry here falls through to `actionLabel`, which prettifies it
// rather than showing nothing — a new action added on the server appears as
// readable text on the day it ships, not as a blank cell.
export const ACTION_LABELS = {
  'auth.login.success': 'Signed in',
  'auth.login.failed': 'Sign-in failed',
  'auth.session.expired': 'Session expired',
  'role.permission.granted': 'Role permission granted',
  'auth.logout.automatic': 'Automatic logout',
  'auth.login.newDevice': 'Login from new browser/device',
  'auth.mfa.challenge.success': '2FA verification successful',
  'auth.mfa.trust.created': 'Trusted 2FA created',
  'auth.mfa.trust.used': 'Trusted 2FA used',
  'auth.mfa.trust.expired': 'Trusted 2FA expired',
  'auth.mfa.role.enabled': 'Role 2FA Enabled',
  'auth.mfa.role.disabled': 'Role 2FA Disabled',
  'auth.mfa.policy.enabled': 'Administrator enabled 2FA',
  'auth.mfa.policy.disabled': 'Administrator disabled 2FA',
  'auth.logout': 'Signed out',

  'bidder.requirements.submitted': 'Bidder requirements received',
  'bidder.requirements.reviewed': 'Bidder registration reviewed',
  'bidder.requirements.late': 'Bidder submission refused as late',
  'bidder.document.reviewed': 'Accreditation document reviewed',
  'bidder.account.created': 'Bidder account created',
  'bidder.invitation.sent': 'Bidder invitation sent',
  'bidder.invitation.failed': 'Bidder invitation failed',
  'bidder.activation.accessed': 'Activation link opened',
  'bidder.activation.rejected': 'Activation rejected',
  'bidder.activation.setup': 'Activation started',
  'bidder.account.activated': 'Bidder account activated',

  'otp.issued': 'Verification code issued',
  'otp.verified': 'Verification code accepted',
  'otp.failed': 'Verification code rejected',

  'auth.password.reset.requested': 'Password reset requested',
  'auth.password.reset': 'Password reset',
  'auth.password.change.requested': 'Password change requested',
  'auth.password.changed': 'Password changed',

  'user.profile.updated': 'Profile updated',
  'user.created': 'User account created',
  'user.updated': 'User account updated',
  'user.password.reset': 'User password reset by administrator',
  'settings.changed': 'System settings changed',

  'announcement.published': 'Announcement published',
  'announcement.updated': 'Announcement updated',
  'announcement.withdrawn': 'Announcement withdrawn',

  'template.imported': 'Document template imported',

  'planning.cdp.recorded': 'Development plan recorded',
  'planning.cdp.adopted': 'Development plan adopted',
  'planning.priorities.set': "Mayor's priorities set",
  'planning.aip.transition': 'Investment program advanced',

  'budget.proposal.submitted': 'Budget proposal submitted',
  'budget.proposal.reviewed': 'Budget proposal reviewed',
  'budget.executive.transition': 'Executive budget advanced',
  'budget.proceeding.recorded': 'Budget proceeding recorded',
  'budget.appropriations.released': 'Appropriations released',

  'app.transition': 'APP entry advanced',
  'pr.transition': 'Requisition advanced',
  'pr.mode.determined': 'Mode of procurement determined',

  'rfq.published': 'Invitation to bid published',
  'bid.submitted': 'Bid submitted',
  'bids.opened': 'Bids opened',
  'evaluation.submitted': 'Bid evaluation submitted',
  'evaluation.closed': 'Evaluation closed',
  'award.recommended': 'Award recommended',
  'award.approved': 'Award approved',
  'bidding.failed': 'Failure of bidding declared',

  'observers.invited': 'Observers invited',
  'observers.report.filed': 'Observation report filed',

  'protest.filed': 'Protest filed',
  'protest.resolved': 'Protest resolved',

  'vendor.blacklisted': 'Supplier blacklisted',
  'vendor.blacklist.lifted': 'Blacklisting lifted',

  'contract.variation.approved': 'Variation order approved',
  'contract.terminated': 'Contract terminated',
  'contract.signed': 'Contract signed',
  'contract.ntp.issued': 'Notice to Proceed issued',

  'security.posted': 'Security posted',
  'delivery.inspected': 'Delivery inspected',
  'invoice.certified': 'Invoice certified',
  'payment.released': 'Payment released',
  'dss.ai.brief.generated': 'AI decision support brief generated',
  'dss.ai.policy.queried': 'RA 12009 policy advisor queried',
  'dss.ai.thread.created': 'AI advisory thread created',
  'dss.ai.copilot.queried': 'Inline AI co-pilot queried',
  'dss.ai.feedback.recorded': 'AI advisory feedback recorded',

  'access.denied': 'Access denied',
}

// "budget.executive.transition" → "Budget executive transition". Not elegant,
// but it is readable, and it means an unmapped action never renders as a dotted
// identifier in front of an auditor.
export const actionLabel = (actionType) => {
  if (!actionType) return '—'
  if (ACTION_LABELS[actionType]) return ACTION_LABELS[actionType]
  const words = String(actionType).split('.').join(' ').replace(/([a-z])([A-Z])/g, '$1 $2')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// The record an entry is about, e.g. "Contract #41". Folded into the Action
// cell rather than given a column of its own: an auditor needs to know which
// record was touched, but the reference is short and repeating a column header
// for it cost more width than it was worth.
export const entityLabel = (entry) => {
  if (!entry?.entityRef) return null
  const name = String(entry.entityRef).replace(/([a-z])([A-Z])/g, '$1 $2')
  const titled = name.charAt(0).toUpperCase() + name.slice(1)
  return entry.entityId ? `${titled} #${entry.entityId}` : titled
}

export const FLAG_TONES = {
  onTrack: 'success',
  underUtilised: 'warning',
  overCommitted: 'danger',
}

export const FLAG_LABELS = {
  onTrack: 'On track',
  underUtilised: 'Under-utilised',
  overCommitted: 'Over-committed',
}
