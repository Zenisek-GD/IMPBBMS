import { labelForDssRoute } from '../../config/dssRoutes.js'

export const RISK_GROUPS = [
  ['reversionRisks', 'Year-end budget'],
  ['splittingRisks', 'Procurement splitting'],
  ['biddingRisks', 'Post-opening competition'],
  ['operationalRisks', 'Operational compliance'],
  ['marketScopingRisks', 'Market scoping'],
]

const SEVERITY_RANK = { high: 0, medium: 1, low: 2 }
export const SEVERITY_TONES = { high: 'danger', medium: 'warning', low: 'info' }

const FINDING_META = {
  reversionFeasibility: ['Year-end procurement exposure', 'Verify the remaining schedule against the fiscal deadline.'],
  unprogrammedReversion: ['Unprogrammed appropriation', 'Review the balance and confirm how it should be treated at year-end.'],
  potentialSplitting: ['Potential contract splitting', 'Ask BAC or Internal Audit to compare scope, timing, and documented need.'],
  singleBidderTender: ['Single-bidder tender', 'Verify responsiveness and review the specifications for unnecessary restrictions.'],
  tightAbcClustering: ['Bid prices clustered near the ABC', 'Review the market benchmark and specifications with BAC or Internal Audit.'],
  awardConcentration: ['Award concentration', 'Review the award history and market participation with Internal Audit.'],
  pendingProtest: ['Pending protest or reconsideration', 'Confirm the pending challenge and its resolution before award.'],
  failedBidding: ['Failed bidding', 'Review the failed attempt, specifications, terms, and approved budget.'],
  contractDelay: ['Contract delivery delay', 'Check the delivery schedule, approved extensions, and contract terms.'],
  stalledRequisition: ['Stalled requisition', 'Check the pending workflow step and follow up with the responsible office.'],
  supplyStageOverdue: ['Overdue goods or services transaction'],
  epaAwardHold: ['Early procurement award prerequisites', 'Verify effective funding and approval of the Final APP before award.'],
  missingMarketScoping: ['Market scoping required'],
}

export const peso = (value) => `₱${Number(value ?? 0).toLocaleString('en-PH', { maximumFractionDigits: 2 })}`

export function rankedFindings(riskSignals) {
  return RISK_GROUPS.flatMap(([key]) => riskSignals?.[key] ?? [])
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3))
}

export function findingTitle(item) {
  return FINDING_META[item.type]?.[0] ?? String(item.type ?? 'Review finding')
    .replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase())
}

export const findingAction = (item) => item.suggestedAction || FINDING_META[item.type]?.[1] ||
  'Review the source record and verify the supporting evidence.'

export const findingRecord = (item) => item.referenceNo || item.ordinanceNo ||
  item.projectTitle || item.title || item.departmentCode || 'Municipal portfolio'

export const findingAmount = (item) => item.combinedAmount ?? item.abc ?? item.amount ?? null

export function findingSource(item) {
  if (item.marketScopingId) return `/market-scoping/${item.marketScopingId}`
  switch (item.type) {
    case 'supplyStageOverdue': return Number(item.deliveryId) > 0 ? `/deliveries?delivery=${Number(item.deliveryId)}` : '/deliveries'
    case 'unprogrammedReversion': return '/budget/appropriations'
    case 'reversionFeasibility': return '/budget/unexpended'
    case 'potentialSplitting':
    case 'stalledRequisition': return '/purchase-requisitions'
    case 'pendingProtest': return '/protests'
    case 'failedBidding':
    case 'singleBidderTender':
    case 'tightAbcClustering':
    case 'awardConcentration':
    case 'epaAwardHold': return '/secretariat/rfq'
    case 'contractDelay': return '/contracts'
    case 'missingMarketScoping': return '/app-entries'
    default: return String(item.type).startsWith('marketScoping') ? '/market-scoping' : null
  }
}

const safeText = (value, limit) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, limit)
export const fiscalLabel = (year) => String(year) === 'all' ? 'All fiscal years' : `FY ${year}`

export function findingContext(item, fiscalYear, sourceRoute) {
  const recordId = item.deliveryId ?? item.marketScopingId ?? item.rfqId ?? item.appEntryId ?? item.prId ?? item.appropriationId ?? item.contractId
  return {
    id: safeText(item.id, 80),
    type: safeText(item.type, 50),
    severity: safeText(item.severity, 12),
    label: safeText(findingTitle(item), 65),
    record: safeText(findingRecord(item), 90),
    recordId: Number.isSafeInteger(Number(recordId)) && Number(recordId) > 0 ? Number(recordId) : null,
    fiscalYear,
    amount: findingAmount(item),
    sourceRoute,
    reference: safeText(item.ruleRef, 75),
    summary: safeText([
      item.summary,
      item.stageLabel && item.responsibleOffice ? `Current stage: ${item.stageLabel}. Responsible: ${item.responsibleOffice}.` : '',
      item.hoursOverdue != null ? `Overdue by ${item.hoursOverdue} hour(s).` : '',
    ].filter(Boolean).join(' '), 230),
  }
}

export function findingQuestion(context) {
  const { id, type, label, severity, record, recordId, amount, sourceRoute, fiscalYear, reference, summary } = context
  return [
    `Explain this BUDGETPRO finding and recommend a compliant next action based on the available evidence: ${label}.`,
    `Finding ${id} (${type}, ${severity}, ${fiscalLabel(fiscalYear)}). Record: ${record}${recordId ? ` (#${recordId})` : ''}.`,
    amount != null ? `Recorded amount: ${peso(amount)}.` : '',
    reference ? `Rule reference: ${reference}.` : '',
    sourceRoute ? `Source: ${sourceRoute}.` : '',
    summary ? `Finding summary: ${summary}` : '',
  ].filter(Boolean).join(' ').slice(0, 800)
}

export function assistantPage(path, sections = []) {
  if (path === '/dss') return { label: 'Decision Support' }
  if (path === '/budget/unexpended') return { label: 'Utilisation Monitor' }
  if (path === '/app-entries') return { label: 'APP Funding' }
  const study = /^\/market-scoping\/(\d+)(?:\/edit)?$/.exec(path)
  if (study) return { label: `Market Scoping Study #${study[1]}`, entityId: Number(study[1]) }
  const item = sections.flatMap((section) => section.items ?? [])
    .filter(({ href }) => href && href !== '/' && (path === href || path.startsWith(`${href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]
  return { label: item?.label ?? labelForDssRoute(path) }
}
