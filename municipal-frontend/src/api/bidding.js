import { apiClient } from './client'
export const recordAttemptEvidence = (id, payload) => apiClient.post(`/bidding/rfqs/${id}/attempt-evidence`, payload).then((res) => res.data)

export const fetchRfqs = (params = {}) =>
  apiClient.get('/bidding/rfqs', { params }).then((res) => res.data)

export const createRfq = (payload) =>
  apiClient.post('/bidding/rfqs', payload).then((res) => res.data)

export const updateRfqSchedule = (rfqId, payload) =>
  apiClient.patch(`/bidding/rfqs/${rfqId}/schedule`, payload).then((res) => res.data)
export const updateRfqInformation = (rfqId, payload) => apiClient.patch(`/bidding/rfqs/${rfqId}/information`, payload).then((res) => res.data)

export const updateSvpTerms = (rfqId, payload) =>
  apiClient.patch(`/bidding/rfqs/${rfqId}/svp-terms`, payload).then((res) => res.data)

export const publishRfq = (id) => apiClient.post(`/bidding/rfqs/${id}/publish`).then((res) => res.data)
export const closeRfq = (id) => apiClient.post(`/bidding/rfqs/${id}/close`).then((res) => res.data)
export const cancelRfq = (id, payload) =>
  apiClient.post(`/bidding/rfqs/${id}/cancel`, typeof payload === 'string' ? { reason: payload } : payload).then((res) => res.data)

export const openBids = (id, payload) =>
  apiClient.post(`/bidding/rfqs/${id}/open`, payload).then((res) => res.data)

// A bid is confirmed by a code emailed to the bidder before it is accepted — it is
// an irrevocable financial commitment, so a session left open is not enough to
// make one. Request → verify → submit, all scoped to this RFQ.
export const requestBidCode = (id) =>
  apiClient.post(`/bidding/rfqs/${id}/bids/request-code`).then((res) => res.data)

export const verifyBidCode = (id, reference, code) =>
  apiClient.post(`/bidding/rfqs/${id}/bids/verify-code`, { reference, code }).then((res) => res.data)

export const submitBid = (id, payload) => {
  if (payload.technicalOffer || payload.signedBidDocument || payload.beneficialOwnershipDeclaration || payload.technicalEnvelope || payload.financialEnvelope) {
    const form = new FormData()
    for (const [key, value] of Object.entries(payload)) if (value != null) form.append(key, value)
    return apiClient.post(`/bidding/rfqs/${id}/bids`, form).then((res) => res.data)
  }
  return apiClient.post(`/bidding/rfqs/${id}/bids`, payload).then((res) => res.data)
}

export const fetchMyQuotations = () => apiClient.get('/bidding/my-quotations').then((res) => res.data)
export const fetchMyBidEnvelopes = () => apiClient.get('/bidding/my-bid-envelopes').then((res) => res.data)
export const uploadEligibilityEvidence = (bidId, file) => {
  const form = new FormData()
  form.append('file', file)
  return apiClient.post(`/bidding/bids/${bidId}/eligibility-evidence`, form).then((res) => res.data)
}

export const fetchBids = (rfqId) =>
  apiClient.get(`/bidding/rfqs/${rfqId}/bids`).then((res) => res.data)

export const submitEvaluation = (bidId, payload) =>
  apiClient.post(`/bidding/bids/${bidId}/evaluations`, payload).then((res) => res.data)

export const closeEvaluation = (rfqId, payload) =>
  apiClient.post(`/bidding/rfqs/${rfqId}/close-evaluation`, payload).then((res) => res.data)

export const submitPostQualification = (bidId, payload) =>
  apiClient.post(`/bidding/bids/${bidId}/post-qualification`, payload).then((res) => res.data)

export const recommendAward = (bidId, payload) =>
  apiClient.post(`/bidding/bids/${bidId}/recommend-award`, payload).then((res) => res.data)

export const approveAward = (id, payload = {}) => apiClient.post(`/bidding/awards/${id}/approve`, payload).then((res) => res.data)
export const recordAwardReceipt = (id, supplierReceivedAt) => apiClient.post(`/bidding/awards/${id}/receipt`, { supplierReceivedAt }).then((res) => res.data)
export const fetchAwards = (params = {}) => apiClient.get('/bidding/awards', { params }).then((res) => res.data)

// Vendor registration
export const fetchMyVendorProfile = () => apiClient.get('/vendors/me').then((res) => res.data)
// No saveMyVendorProfile / submitMyVendorProfile. A bidder cannot file or amend
// accreditation requirements online — the papers go to the BAC office and an
// officer records them with recordCounterSubmission below.

// Records an accreditation submission the BAC Secretariat received in person.
export const recordCounterSubmission = (payload) =>
  apiClient.post('/vendors', payload).then((res) => res.data)
export const fetchVendors = (params = {}) => apiClient.get('/vendors', { params }).then((res) => res.data)
export const updatePhilgepsMembership = (id, values) => apiClient.patch(`/vendors/${id}/philgeps-membership`, values).then((res) => res.data)
export const reviewVendor = (id, decision, remarks, attendance = {}) =>
  apiClient.post(`/vendors/${id}/review`, { decision, remarks, ...attendance }).then((res) => res.data)

// Records the finding on one submitted requirement. Returns the whole vendor,
// so the review console can re-render its progress from the server's own count
// rather than tracking it locally and risking drift.
export const reviewVendorDocument = (vendorId, documentId, status, remarks) =>
  apiClient
    .patch(`/vendors/${vendorId}/documents/${documentId}/review`, { status, remarks })
    .then((res) => res.data)

// Creates the bidder's account against the email address on their approved
// registration and emails the activation invitation. There is deliberately no
// email parameter — the address comes from the accreditation, not from the form.
export const createBidderAccount = (id, displayName) =>
  apiClient.post(`/vendors/${id}/account`, { displayName }).then((res) => res.data)

export const resendBidderInvitation = (id) =>
  apiClient.post(`/vendors/${id}/account/resend-invitation`).then((res) => res.data)

export const RFQ_STATUS_LABELS = {
  draft: 'Draft',
  published: 'Published',
  closed: 'Closed for Submission',
  opened: 'Bids Opened — Under Evaluation',
  evaluated: 'Evaluated',
  awarded: 'Awarded',
  cancelled: 'Cancelled',
  failed: 'Failed Bidding',
}

export const RFQ_STATUS_TONES = {
  draft: 'neutral',
  published: 'success',
  closed: 'warning',
  opened: 'info',
  evaluated: 'info',
  awarded: 'success',
  cancelled: 'neutral',
  failed: 'danger',
}

// Standard rubric. Section 7.9 requires it to be system-enforced, so the
// criteria are fixed here rather than typed in per evaluation.
export const EVALUATION_RUBRIC = [
  { key: 'technicalCompliance', label: 'Technical compliance with specifications' },
  { key: 'deliveryCapability', label: 'Delivery capability and schedule' },
  { key: 'trackRecord', label: 'Track record and completed contracts' },
]

// ── Abstract of Bids / Quotations (Sec. 34.3(f), 43.5) ───────────────────────
// The tabulation of who responded and at what. One of the five documents
// observers are entitled to demand, and the one they sign as witnesses.
export const fetchAbstractOfBids = (rfqId) =>
  apiClient.get(`/bidding/rfqs/${rfqId}/abstract`).then((res) => res.data)

// Sec. 66 — the HoPE may disapprove the committee's recommendation, but only on
// valid, reasonable and justifiable grounds expressed in writing.
export const disapproveAward = (awardId, grounds) =>
  apiClient.post(`/bidding/awards/${awardId}/disapprove`, { grounds }).then((res) => res.data)

// Sec. 64 — a failed bidding is a recorded act. Two on one project is what opens
// Negotiated Procurement under Sec. 35.1.
export const declareFailureOfBidding = (rfqId, payload) =>
  apiClient.post(`/bidding/rfqs/${rfqId}/declare-failure`, typeof payload === 'string' ? { reason: payload } : payload).then((res) => res.data)

export const fetchTwg = (rfqId) => apiClient.get(`/bidding/rfqs/${rfqId}/twg`).then((res) => res.data)
export const declareNoConflict = (rfqId) => apiClient.post(`/bidding/rfqs/${rfqId}/twg/declaration`, { declared: true }).then((res) => res.data)
export const saveTwgAssessment = (bidId, payload) => apiClient.post(`/bidding/bids/${bidId}/twg`, payload).then((res) => res.data)
export const fetchBacCommittee = () => apiClient.get('/bidding/bac-committee').then((res) => res.data)
export const fetchAttempts = (rfqId) => apiClient.get(`/bidding/rfqs/${rfqId}/attempts`).then((res) => res.data)
export const createRebid = (rfqId, payload) => apiClient.post(`/bidding/rfqs/${rfqId}/rebid`, payload).then((res) => res.data)
export const submitNegotiatedReview = (rfqId, payload) => apiClient.post(`/bidding/rfqs/${rfqId}/negotiated-review`, payload).then((res) => res.data)
export const decideNegotiatedReview = (rfqId, payload) => apiClient.post(`/bidding/rfqs/${rfqId}/negotiated-review/decision`, payload).then((res) => res.data)
export const startNegotiatedProcurement = (rfqId, payload) => apiClient.post(`/bidding/rfqs/${rfqId}/negotiated-start`, payload).then((res) => res.data)

// Goods and Infrastructure are rated pass/fail on the technical requirements and
// awarded to the lowest calculated responsive bid. Only Consulting Services is
// scored on a rubric.
export const usesRatedEvaluation = (category) => category === 'consulting'
export const fetchEvaluationPlan = (id) => apiClient.get(`/bidding/rfqs/${id}/evaluation-plan`).then((res) => res.data)
export const saveEvaluationPlan = (id, payload) => apiClient.put(`/bidding/rfqs/${id}/evaluation-plan`, payload).then((res) => res.data)
export const approveEvaluationPlan = (id, payload) => apiClient.post(`/bidding/rfqs/${id}/evaluation-plan/approve`, payload).then((res) => res.data)
export const declareEvaluatorConflict = (id, declared, reason) => apiClient.post(`/bidding/rfqs/${id}/evaluator-declaration`, { declared, reason }).then((res) => res.data)
export const fetchEvaluationAdministration = (id) => apiClient.get(`/bidding/rfqs/${id}/evaluation-administration`).then((res) => res.data)
export const returnEvaluation = (kind, id, payload) => apiClient.post(`/bidding/evaluations/${kind}/${id}/return`, payload).then((res) => res.data)
export const requestCriteriaAmendment = (id, payload) => apiClient.post(`/bidding/rfqs/${id}/evaluation-plan/amendments`, payload).then((res) => res.data)
export const approveCriteriaAmendment = (id, payload) => apiClient.post(`/bidding/evaluation-plan/amendments/${id}/approve`, payload).then((res) => res.data)
