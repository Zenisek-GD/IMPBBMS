import { apiClient } from './client'

export const MS_STATUS_LABELS = {
  draft: 'Draft',
  inProgress: 'In Progress',
  submittedForVerification: 'Awaiting BAC Verification',
  returnedForRevision: 'Returned for Revision',
  verified: 'BAC Verified',
  completed: 'Completed',
  archived: 'Archived',
}

export const MS_STATUS_TONES = {
  draft: 'neutral',
  inProgress: 'info',
  submittedForVerification: 'warning',
  returnedForRevision: 'danger',
  verified: 'success',
  completed: 'success',
  archived: 'neutral',
}

export const MS_CATEGORY_OPTIONS = [
  { value: 'goods', label: 'Goods' },
  { value: 'infrastructure', label: 'Infrastructure' },
  { value: 'consulting', label: 'Consulting Services' },
]

export const MS_METHOD_CATALOG = [
  {
    methodType: 'supplierConsultation',
    label: 'Supplier / Industry Consultations',
    gppbRow: 1,
    gppbLabel: 'Consultations with suppliers / contractors / consultants / professional associations or industry groups',
  },
  {
    methodType: 'summitConference',
    label: 'Summits, Fora, or Conferences',
    gppbRow: 2,
    gppbLabel: 'Participation in summits, fora, or conferences',
  },
  {
    methodType: 'historicalPrice',
    label: 'Historical Price / Technical Report Review',
    gppbRow: 3,
    gppbLabel: 'Review of technical, financial, or market/scientific reports (including prior awarded contracts)',
  },
  {
    methodType: 'catalogBenchmark',
    label: 'Product Brochures, Catalogs & Journals',
    gppbRow: 4,
    gppbLabel: 'Review of product or service brochures, marketing materials, industry journals and publications',
  },
  {
    methodType: 'rfi',
    label: 'Request for Information (RFI)',
    gppbRow: 5,
    gppbLabel: 'Price sourcing / technical information inquiry with suppliers (RFI)',
  },
  {
    methodType: 'canvassing',
    label: 'Price Canvassing / Quotations',
    gppbRow: 5,
    gppbLabel: 'Price sourcing for quotations or cost estimates from suppliers, contractors, or consultants',
  },
  {
    methodType: 'philgepsData',
    label: 'PhilGEPS & Agency Website Data',
    gppbRow: 6,
    gppbLabel: 'Use of data from PhilGEPS or agency websites',
  },
  {
    methodType: 'other',
    label: 'Other Analogous Activity',
    gppbRow: 7,
    gppbLabel: 'Other analogous market scoping activity/ies undertaken',
  },
]

export const MS_GEO_SCOPES = [
  { value: 'local', label: 'Local (Municipal / Provincial)' },
  { value: 'regional', label: 'Regional' },
  { value: 'national', label: 'National' },
  { value: 'international', label: 'International' },
]

export const MS_SUPPLIER_STAGES = [
  { value: 'identified', label: 'Identified' },
  { value: 'contacted', label: 'Contacted' },
  { value: 'responded', label: 'Responded' },
  { value: 'preliminarilyCapable', label: 'Preliminarily Capable' },
]

export const MS_SOURCE_TYPES = [
  { value: 'canvass', label: 'Written Canvass / Quotation' },
  { value: 'rfi', label: 'RFI Response' },
  { value: 'catalog', label: 'Published Catalog / Website' },
  { value: 'historical', label: 'Historical Awarded Contract' },
  { value: 'other', label: 'Other Market Reference' },
]

export const MS_EVIDENCE_CATEGORIES = [
  { value: 'quotation', label: 'Quotation / Canvass Sheet' },
  { value: 'rfiResponse', label: 'RFI Response' },
  { value: 'brochure', label: 'Product / Service Brochure' },
  { value: 'catalog', label: 'Published Catalog / Price List' },
  { value: 'screenshot', label: 'Website / PhilGEPS Screenshot' },
  { value: 'historicalRecord', label: 'Historical Contract / Award Record' },
  { value: 'marketReport', label: 'Market / Technical Report' },
  { value: 'technicalSpec', label: 'Technical Specifications Sheet' },
  { value: 'other', label: 'Other Supporting Document' },
]

export const GPPB_MATRIX_FIELDS = [
  {
    key: 'costEstimate',
    statusField: 'costEstimateStatus',
    remarksField: 'costEstimateRemarks',
    label: 'Project Cost Estimate',
    prompt: 'Does the cost estimate align with current market prices?',
  },
  {
    key: 'designSpec',
    statusField: 'designSpecStatus',
    remarksField: 'designSpecRemarks',
    label: 'Project Design and Specification',
    prompt: 'Do available supplier/s meet technical and financial requirements?',
  },
  {
    key: 'technicalCriteria',
    statusField: 'technicalCriteriaStatus',
    remarksField: 'technicalCriteriaRemarks',
    label: 'Technical Criteria',
    prompt: 'Does the market support the proposed technical requirements without undue restriction?',
  },
  {
    key: 'deliveryLeadTime',
    statusField: 'deliveryLeadTimeStatus',
    remarksField: 'deliveryLeadTimeRemarks',
    label: 'Delivery Lead Time',
    prompt: 'Are the timelines for delivery feasible?',
  },
  {
    key: 'storageWarehousing',
    statusField: 'storageWarehousingStatus',
    remarksField: 'storageWarehousingRemarks',
    label: 'Storage and Warehousing Requirements',
    prompt: 'Can storage/warehousing needs be met (temperature, humidity, handling)?',
  },
  {
    key: 'identifiedRisks',
    statusField: 'identifiedRisksStatus',
    remarksField: 'identifiedRisksRemarks',
    label: 'Identified Risk/s',
    prompt: 'Were market risks identified (e.g., limited suppliers, price volatility)?',
  },
]

export const PROBLEM_FLAG_FIELDS = [
  { key: 'tooRestrictive', label: 'Specifications appear overly restrictive or brand-locked' },
  { key: 'unavailableLocally', label: 'Item / service unavailable locally' },
  { key: 'requiresSpecializedInstallation', label: 'Requires specialized installation or commissioning' },
  { key: 'incompatibleEquipment', label: 'Potential compatibility concerns with existing LGU equipment' },
  { key: 'limitedSpareParts', label: 'Limited local replacement or spare parts availability' },
  { key: 'excessiveDeliveryPeriod', label: 'Excessive or uncertain delivery lead time' },
]

export const peso = (value) => {
  if (value === null || value === undefined || value === '') return '—'
  const n = Number(value)
  if (!Number.isFinite(n)) return '—'
  return `₱${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

// ── Studies & Summary ────────────────────────────────────────────────────────
export const fetchMarketScopingSummary = (params = {}) =>
  apiClient.get('/market-scoping/summary', { params }).then((r) => r.data)

export const fetchMarketScopingPolicy = () =>
  apiClient.get('/market-scoping/policy').then((r) => r.data)

export const fetchMarketScopings = (params = {}) =>
  apiClient.get('/market-scoping', { params }).then((r) => r.data)

export const fetchMarketScoping = (id) =>
  apiClient.get(`/market-scoping/${id}`).then((r) => r.data)

export const createMarketScoping = (payload) =>
  apiClient.post('/market-scoping', payload).then((r) => r.data)

export const updateMarketScoping = (id, payload) =>
  apiClient.patch(`/market-scoping/${id}`, payload).then((r) => r.data)

// ── Methodologies (MS-04) ────────────────────────────────────────────────────
export const syncMarketScopingMethods = (id, methods) =>
  apiClient.put(`/market-scoping/${id}/methods`, { methods }).then((r) => r.data)

// ── Suppliers & Availability (MS-05) ─────────────────────────────────────────
export const createMarketScopingSupplier = (id, payload) =>
  apiClient.post(`/market-scoping/${id}/suppliers`, payload).then((r) => r.data)

export const updateMarketScopingSupplier = (id, supplierId, payload) =>
  apiClient.patch(`/market-scoping/${id}/suppliers/${supplierId}`, payload).then((r) => r.data)

export const deleteMarketScopingSupplier = (id, supplierId) =>
  apiClient.delete(`/market-scoping/${id}/suppliers/${supplierId}`).then((r) => r.data)

export const updateMarketAvailability = (id, payload) =>
  apiClient.put(`/market-scoping/${id}/market-availability`, payload).then((r) => r.data)

// ── Price Observations & Calculator (MS-06) ──────────────────────────────────
export const previewPriceCalculation = (payload) =>
  apiClient.post('/market-scoping/calculate-preview', payload).then((r) => r.data)

export const fetchPriceAnalysis = (id) =>
  apiClient.get(`/market-scoping/${id}/price-analysis`).then((r) => r.data)

export const createObservation = (id, payload) =>
  apiClient.post(`/market-scoping/${id}/observations`, payload).then((r) => r.data)

export const updateObservation = (id, observationId, payload) =>
  apiClient.patch(`/market-scoping/${id}/observations/${observationId}`, payload).then((r) => r.data)

export const excludeObservation = (id, observationId, exclusionReason) =>
  apiClient
    .post(`/market-scoping/${id}/observations/${observationId}/exclude`, { exclusionReason })
    .then((r) => r.data)

export const deleteObservation = (id, observationId) =>
  apiClient.delete(`/market-scoping/${id}/observations/${observationId}`).then((r) => r.data)

// ── Evidence (MS-07) ─────────────────────────────────────────────────────────
export const uploadMarketScopingEvidence = ({
  file,
  studyId,
  evidenceCategory = 'quotation',
  sourceName = '',
  obtainedDate = '',
  relatedSupplierId = '',
  relatedMethodId = '',
  description = '',
  onProgress,
}) => {
  const form = new FormData()
  form.append('file', file)
  form.append('entityRef', 'marketScoping')
  form.append('entityId', String(studyId))
  form.append('docType', evidenceCategory)
  form.append('label', sourceName || file.name)
  form.append('evidenceCategory', evidenceCategory)
  if (sourceName) form.append('sourceName', sourceName)
  if (obtainedDate) form.append('obtainedDate', obtainedDate)
  if (relatedSupplierId) form.append('relatedSupplierId', String(relatedSupplierId))
  if (relatedMethodId) form.append('relatedMethodId', String(relatedMethodId))
  if (description) form.append('description', description)

  return apiClient
    .post('/documents', form, {
      onUploadProgress: (event) => {
        if (onProgress && event.total) {
          onProgress(Math.round((event.loaded / event.total) * 100))
        }
      },
    })
    .then((r) => r.data)
}

export const deleteMarketScopingEvidence = (studyId, evidenceId) =>
  apiClient.delete(`/market-scoping/${studyId}/evidence/${evidenceId}`).then((r) => r.data)

// ── Assessment & Risks (MS-08 / MS-12) ───────────────────────────────────────
export const saveAssessment = (id, payload) =>
  apiClient.put(`/market-scoping/${id}/assessment`, payload).then((r) => r.data)

export const createManualRisk = (id, payload) =>
  apiClient.post(`/market-scoping/${id}/risks`, payload).then((r) => r.data)

export const updateRisk = (id, riskId, payload) =>
  apiClient.patch(`/market-scoping/${id}/risks/${riskId}`, payload).then((r) => r.data)

export const deleteRisk = (id, riskId) =>
  apiClient.delete(`/market-scoping/${id}/risks/${riskId}`).then((r) => r.data)

export const evaluateSystemRisks = (id) =>
  apiClient.post(`/market-scoping/${id}/evaluate-risks`, {}).then((r) => r.data)

// ── Workflow, Revisions, Linkage & Printable Form (MS-09 / MS-10 / MS-11) ────
export const submitMarketScoping = (id, remarks) =>
  apiClient.post(`/market-scoping/${id}/submit`, { remarks }).then((r) => r.data)

export const returnMarketScoping = (id, remarks) =>
  apiClient.post(`/market-scoping/${id}/return`, { remarks }).then((r) => r.data)

export const verifyMarketScoping = (id, { remarks, validUntil }) =>
  apiClient
    .post(`/market-scoping/${id}/verify`, {
      remarks,
      ...(validUntil ? { validUntil } : {}),
    })
    .then((r) => r.data)

export const completeMarketScoping = (id, remarks) =>
  apiClient.post(`/market-scoping/${id}/complete`, { remarks }).then((r) => r.data)

export const archiveMarketScoping = (id, remarks) =>
  apiClient.post(`/market-scoping/${id}/archive`, { remarks }).then((r) => r.data)

export const reviseMarketScoping = (id, reason) =>
  apiClient.post(`/market-scoping/${id}/revise`, { reason }).then((r) => r.data)

export const fetchRevisions = (id) =>
  apiClient.get(`/market-scoping/${id}/revisions`).then((r) => r.data)

export const fetchAuditTrail = (id) =>
  apiClient.get(`/market-scoping/${id}/audit`).then((r) => r.data)

export const linkAppEntry = (id, appEntryId) =>
  apiClient.post(`/market-scoping/${id}/link-app-entry`, { appEntryId }).then((r) => r.data)

export const fetchPrintableForm = (id, params = {}) =>
  apiClient.get(`/market-scoping/${id}/printable-form`, { params }).then((r) => r.data)

export const downloadPrintableFormPdf = async (id, filename) => {
  const response = await apiClient.get(`/market-scoping/${id}/printable-form`, {
    params: { format: 'pdf' },
    responseType: 'blob',
  })
  const url = URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename ?? `MSF-${id}.pdf`
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
