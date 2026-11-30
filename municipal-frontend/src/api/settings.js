import { apiClient } from './client'

export const fetchSettings = () => apiClient.get('/settings').then((res) => res.data)
export const fetchProcurementSettings = () => apiClient.get('/settings/procurement').then((res) => res.data)
export const updateProcurementSettings = (policy) => apiClient.patch('/settings/procurement', { policy }).then((res) => res.data)
export const fetchProcurementLimits = () => apiClient.get('/settings/thresholds').then((res) => res.data)
export const createProcurementLimit = (values) => apiClient.post('/settings/thresholds', values).then((res) => res.data)
export const updateProcurementLimit = (id, values) => apiClient.patch(`/settings/thresholds/${id}`, values).then((res) => res.data)

export const updateSettings = (payload) =>
  apiClient.patch('/settings', payload).then((res) => res.data)

// ── Navigation shortcuts ────────────────────────────────────────────────────
export const fetchNavShortcuts = () =>
  apiClient.get('/settings/shortcuts').then((res) => res.data)

export const updateNavShortcuts = (shortcuts) =>
  apiClient.patch('/settings/shortcuts', { shortcuts }).then((res) => res.data)

// Landing-page FAQs are an admin-only content setting. The public read helper
// lives in api/publicProjects.js to keep anonymous requests clearly separated.
export const fetchLandingFaqs = () =>
  apiClient.get('/settings/landing-faqs').then((res) => res.data)

export const updateLandingFaqs = (faqs) =>
  apiClient.patch('/settings/landing-faqs', { faqs }).then((res) => res.data)

// ── Public branding (no auth) ───────────────────────────────────────────────
let publicBrandingCache = null
let publicBrandingPending = null

export const fetchPublicBranding = () => {
  if (publicBrandingCache && publicBrandingCache.expiresAt > Date.now()) {
    return Promise.resolve(publicBrandingCache.data)
  }
  if (publicBrandingPending) return publicBrandingPending
  publicBrandingPending = apiClient
    .get('/public/branding')
    .then((res) => {
      publicBrandingCache = { data: res.data, expiresAt: Date.now() + 5 * 60_000 }
      return res.data
    })
    .finally(() => {
      publicBrandingPending = null
    })
  return publicBrandingPending
}

export const LGU_TYPE_LABELS = {
  province: 'Province',
  city: 'City',
  municipality: 'Municipality',
  barangay: 'Barangay',
}

export const INCOME_CLASS_LABELS = {
  '1st': '1st class',
  '2nd': '2nd class',
  '3rd': '3rd class',
  '4th': '4th class',
  '5th': '5th class',
}
