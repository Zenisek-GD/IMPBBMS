import { apiClient } from './client'

// The citizen-facing API. Nothing here sends or needs a session — these are the
// only calls in the app a visitor with no account will ever make, and they are
// kept in their own module so that stays obvious.
const PUBLIC = '/public'

// Short-lived in-memory cache + in-flight promise deduplication so switching
// between Home, Projects, Announcements, Officials, About, and Project Detail
// feels instant without hitting the server redundantly.
const CACHE_TTL_MS = 45_000
const responseCache = new Map()
const inFlight = new Map()

function cachedGet(url, params, { fresh = false } = {}) {
  const key = params ? `${url}?${JSON.stringify(params)}` : url
  const now = Date.now()
  if (!fresh) {
    const hit = responseCache.get(key)
    if (hit && hit.expiresAt > now) {
      return Promise.resolve(hit.data)
    }
    const pending = inFlight.get(key)
    if (pending) return pending
  }

  const request = apiClient
    .get(url, params ? { params } : undefined)
    .then((res) => {
      responseCache.set(key, { data: res.data, expiresAt: Date.now() + CACHE_TTL_MS })
      return res.data
    })
    .finally(() => {
      inFlight.delete(key)
    })

  inFlight.set(key, request)
  return request
}

export const fetchPublicOverview = (params = {}, options) =>
  cachedGet(`${PUBLIC}/projects/overview`, params, options)

export const fetchPublicFilters = (options) =>
  cachedGet(`${PUBLIC}/projects/filters`, null, options)

export const fetchPublicProjects = (params = {}, options) =>
  cachedGet(`${PUBLIC}/projects`, params, options)

export const fetchPublicProject = (id, options) =>
  cachedGet(`${PUBLIC}/projects/${id}`, null, options)

export const fetchProjectTimeline = (id, options) =>
  cachedGet(`${PUBLIC}/projects/${id}/timeline`, null, options)

export const fetchProjectDocuments = (id, options) =>
  cachedGet(`${PUBLIC}/projects/${id}/documents`, null, options)

// Names and offices of the officials accountable for these records. Carries no
// contact details by design — see listPublicOfficials in the backend.
export const fetchPublicOfficials = (options) =>
  cachedGet(`${PUBLIC}/officials`, null, options)

// Curated public help content. The endpoint returns published entries only.
export const fetchPublicLandingFaqs = (options) =>
  cachedGet(`${PUBLIC}/faqs`, null, options)

// Written notices and currently-open solicitations, merged. Each entry carries
// a `source` of 'announcement' or 'solicitation'.
export const fetchAnnouncements = (options) =>
  cachedGet(`${PUBLIC}/announcements`, null, options)

// Built rather than fetched: the browser follows this as a normal download, so
// the file never passes through axios.
export const projectDocumentUrl = (projectId, documentId) =>
  `${apiClient.defaults.baseURL}${PUBLIC}/projects/${projectId}/documents/${documentId}/download`
