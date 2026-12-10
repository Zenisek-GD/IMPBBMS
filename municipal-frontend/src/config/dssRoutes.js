import { canReadRecordPage } from './recordAccess.js'

// Mirrors actual routes & RoleRoute allow-lists in App.jsx so DSS priority deep
// links NEVER point to non-existent paths (/bidding, /app) or pages the signed-in
// officer lacks permission to view.
export const DSS_ROUTE_CATALOG = {
  '/dss': {
    label: 'DSS Overview',
    allow: ['hope', 'budgetOfficer', 'internalAuditor'],
  },
  '/budget/appropriations': {
    label: 'Appropriations',
    allow: [
      'budgetOfficer',
      'headOfOffice',
      'hope',
      'municipalAccountant',
      'municipalTreasurer',
      'internalAuditor',
      'planningOfficer',
      'sanggunianSecretary',
    ],
  },
  '/budget/unexpended': {
    label: 'Unexpended Balances',
    allow: [
      'budgetOfficer',
      'headOfOffice',
      'hope',
      'municipalAccountant',
      'municipalTreasurer',
      'internalAuditor',
      'planningOfficer',
      'sanggunianSecretary',
    ],
  },
  '/budget/preparation': {
    label: 'Budget Preparation',
    allow: [
      'budgetOfficer',
      'planningOfficer',
      'municipalTreasurer',
      'sanggunianSecretary',
      'hope',
      'departmentRequester',
      'headOfOffice',
      'municipalAccountant',
      'internalAuditor',
    ],
  },
  '/budget/controls': {
    label: 'Budget Controls',
    permission: 'budget.view',
    allow: [],
  },
  '/app-entries': {
    label: 'PPMP / APP',
    allow: [
      'departmentRequester',
      'headOfOffice',
      'bacSecretariat',
      'budgetOfficer',
      'municipalTreasurer',
      'municipalAccountant',
      'hope',
      'bacChairperson',
      'bacViceChairperson',
      'bacMember',
      'twgMember',
      'internalAuditor',
      'observer',
      'planningOfficer',
    ],
  },
  '/market-scoping': {
    label: 'Market Scoping',
    allow: [
      'departmentRequester',
      'headOfOffice',
      'bacSecretariat',
      'budgetOfficer',
      'hope',
      'bacChairperson',
      'bacViceChairperson',
      'bacMember',
      'twgMember',
      'internalAuditor',
      'planningOfficer',
    ],
  },
  '/purchase-requisitions': {
    label: 'Purchase Requisitions',
    allow: [
      'departmentRequester',
      'headOfOffice',
      'bacSecretariat',
      'budgetOfficer',
      'municipalTreasurer',
      'municipalAccountant',
      'hope',
      'bacChairperson',
      'bacViceChairperson',
      'bacMember',
      'twgMember',
      'internalAuditor',
    ],
  },
  '/secretariat/rfq': {
    label: 'RFQs & Solicitations',
    allow: ['hope', 'bacSecretariat', 'bacChairperson', 'bacViceChairperson', 'bacMember', 'internalAuditor'],
  },
  '/evaluation': {
    label: 'Bid Evaluation',
    allow: ['bacChairperson', 'bacViceChairperson', 'bacMember', 'twgMember', 'hope'],
  },
  '/contracts': {
    label: 'Contracts',
    allow: [
      'bacSecretariat',
      'bacChairperson',
      'bacViceChairperson',
      'hope',
      'departmentRequester',
      'headOfOffice',
      'vendor',
      'municipalAccountant',
      'municipalTreasurer',
      'observer',
      'internalAuditor',
    ],
  },
  '/deliveries': {
    label: 'Supply Office transaction',
    allow: [],
  },
  '/protests': {
    label: 'Protests',
    allow: ['vendor', 'bacChairperson', 'bacViceChairperson', 'bacMember', 'hope', 'bacSecretariat', 'internalAuditor'],
  },
  '/audit-log': {
    label: 'Audit Trail',
    allow: [
      'internalAuditor',
      'systemAdministrator',
      'hope',
      'budgetOfficer',
      'municipalAccountant',
      'municipalTreasurer',
      'planningOfficer',
      'sanggunianSecretary',
      'bacChairperson',
      'bacViceChairperson',
    ],
  },
}

const LEGACY_ROUTE_REMAPS = {
  '/bidding': '/secretariat/rfq',
  '/app': '/app-entries',
  '/audit': '/audit-log',
}

const normalizeCatalogLookup = (rawPath) => {
  const path = String(rawPath ?? '').trim()
  const basePath = path.split('?')[0]
  if (/^\/deliveries\?delivery=[1-9]\d*$/.test(path)) return { catalogKey: '/deliveries', resolvedPath: path }
  if (DSS_ROUTE_CATALOG[basePath]) return { catalogKey: basePath, resolvedPath: basePath }
  if (/^\/market-scoping\/\d+$/.test(basePath)) {
    return { catalogKey: '/market-scoping', resolvedPath: basePath }
  }
  return { catalogKey: LEGACY_ROUTE_REMAPS[basePath] ?? basePath, resolvedPath: LEGACY_ROUTE_REMAPS[basePath] ?? basePath }
}

export function canRoleAccessDssRoute(rawPath, roleKey, permissionList = []) {
  if (!rawPath || typeof rawPath !== 'string') return false
  const { catalogKey } = normalizeCatalogLookup(rawPath)
  const meta = DSS_ROUTE_CATALOG[catalogKey]
  if (!meta) return false
  const permsArray = Array.isArray(permissionList) ? permissionList : [...(permissionList ?? [])]
  const recordAccess = canReadRecordPage(catalogKey, permsArray)
  if (recordAccess !== undefined) return recordAccess
  return meta.allow.includes(roleKey) || Boolean(meta.permission && permsArray.includes(meta.permission))
}

export function resolveSafeDssRoute(rawPath, roleKey, permissionList = []) {
  if (!rawPath || typeof rawPath !== 'string') return null
  const { catalogKey, resolvedPath } = normalizeCatalogLookup(rawPath)
  if (canRoleAccessDssRoute(catalogKey, roleKey, permissionList)) {
    return resolvedPath
  }
  return null
}

export function labelForDssRoute(path) {
  const { catalogKey, resolvedPath } = normalizeCatalogLookup(path)
  if (/^\/market-scoping\/\d+$/.test(resolvedPath)) return 'Market Scoping Study'
  return DSS_ROUTE_CATALOG[catalogKey]?.label ?? 'Workspace'
}
