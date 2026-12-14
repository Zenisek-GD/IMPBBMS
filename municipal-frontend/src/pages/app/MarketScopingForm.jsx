import PriceIndex from './PriceIndex'
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Plus,
  Trash2,
  Save,
  Send,
  ShieldAlert,
  AlertTriangle,
  Info,
  Download,
  Upload,
  Lock,
  Calculator,
  Ban,
  RotateCcw,
} from 'lucide-react'
import {
  fetchMarketScoping,
  createMarketScoping,
  updateMarketScoping,
  syncMarketScopingMethods,
  createMarketScopingSupplier,
  updateMarketScopingSupplier,
  deleteMarketScopingSupplier,
  updateMarketAvailability,
  previewPriceCalculation,
  fetchPriceAnalysis,
  createObservation,
  updateObservation,
  excludeObservation,
  deleteObservation,
  uploadMarketScopingEvidence,
  deleteMarketScopingEvidence,
  saveAssessment,
  createManualRisk,
  updateRisk,
  deleteRisk,
  evaluateSystemRisks,
  submitMarketScoping,
  MS_STATUS_LABELS,
  MS_STATUS_TONES,
  MS_CATEGORY_OPTIONS,
  MS_METHOD_CATALOG,
  MS_GEO_SCOPES,
  MS_SUPPLIER_STAGES,
  MS_SOURCE_TYPES,
  MS_EVIDENCE_CATEGORIES,
  GPPB_MATRIX_FIELDS,
  PROBLEM_FLAG_FIELDS,
  peso,
} from '../../api/marketScoping'
import { fetchAppEntries } from '../../api/appEntries'
import { downloadDocument, ACCEPTED_EXTENSIONS, MAX_UPLOAD_MB, formatBytes } from '../../api/documents'
import { currentFiscalYear } from '../../utils/fiscalYear'
import { usePermissions } from '../../context/usePermissions'
import DashboardPage from '../../components/ui/DashboardPage'
import LargeFormPage from '../../components/ui/LargeFormPage'
import Card from '../../components/ui/Card'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import ReasonModal from '../../components/ui/ReasonModal'

const STEPS = [
  'General & Items',
  'Methodologies',
  'Suppliers & Market',
  'Price Analysis',
  'Feasibility & Matrix',
  'Evidence Uploads',
  'Risks & Submit',
]

const MATRIX_STATUS_OPTIONS = [
  { value: '', label: '— Not evaluated —' },
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
  { value: 'na', label: 'N/A (Not Applicable)' },
]

const emptyToNull = (val) => (val === '' || val === undefined ? null : val)

const triBoolValue = (val) => (val === true ? 'true' : val === false ? 'false' : '')
const parseTriBool = (val) => (val === 'true' ? true : val === 'false' ? false : null)

const blankItem = () => ({
  itemName: '',
  unit: '',
  quantity: '',
  estimatedUnitCost: '',
  technicalSpecifications: '',
  deliveryLocation: '',
  expectedLeadTimeDays: '',
})

const blankSupplier = () => ({
  supplierName: '',
  geographicScope: 'local',
  researchStage: 'identified',
  contactPerson: '',
  contactEmail: '',
  contactPhone: '',
  address: '',
  deliveryCapabilityNotes: '',
  capacityNotes: '',
})

const blankObservation = () => ({
  sourceType: 'canvass',
  marketScopingItemId: '',
  marketScopingMethodId: '',
  marketScopingSupplierId: '',
  sourceName: '',
  sourceReference: '',
  sourceUrl: '',
  brandModel: '',
  specifications: '',
  unit: '',
  quantity: '1',
  unitPrice: '',
  vatIncluded: true,
  applyStandardVat: false,
  vatAdjustment: '0',
  shippingCost: '0',
  installationCost: '0',
  otherCosts: '0',
  observedDate: '',
  validityDate: '',
  warrantyTerms: '',
  deliveryLeadDays: '',
  isComparable: true,
  nonComparableReason: '',
  remarks: '',
})

const defaultAssessmentState = () => ({
  proposedSpecs: '',
  marketAvailableSpecs: '',
  requiredFeaturesAvailable: '',
  alternativeSpecs: '',
  compatibilityConcerns: '',
  maintenanceRequirements: '',
  warrantyConsiderations: '',
  technicalLimitations: '',
  observedFactsSummary: '',
  tooRestrictive: false,
  unavailableLocally: false,
  requiresSpecializedInstallation: false,
  incompatibleEquipment: false,
  limitedSpareParts: false,
  excessiveDeliveryPeriod: false,
  isMarketAvailable: '',
  sufficientSuppliers: '',
  specsFeasible: '',
  abcSupportedByEvidence: '',
  deliveryOrSupplyRisksExist: '',
  specAdjustmentsRecommended: '',
  specAdjustmentRecommendations: '',
  conclusionExplanation: '',
  recommendations: '',
  ...Object.fromEntries(GPPB_MATRIX_FIELDS.flatMap((f) => [[f.statusField, ''], [f.remarksField, '']])),
})

const inputCls =
  'w-full rounded border border-border-muted bg-surface px-3 py-2 text-[13px] text-navy placeholder:text-text-faint focus:border-navy focus:outline-none'
const labelCls = 'mb-1 block text-xs font-medium text-text-secondary'

export default function MarketScopingForm() {
  const { id } = useParams()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const permissions = usePermissions()
  const isNew = !id

  const initialStepParam = Number(searchParams.get('step') ?? 1)
  const [step, setStep] = useState(
    Number.isInteger(initialStepParam) && initialStepParam >= 1 && initialStepParam <= STEPS.length
      ? initialStepParam
      : 1
  )

  const [study, setStudy] = useState(null)
  const [appEntries, setAppEntries] = useState([])
  const [loadedId, setLoadedId] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Step 1 — General & Items
  const [general, setGeneral] = useState(() => ({
    fiscalYear: Number(searchParams.get('fiscalYear')) || currentFiscalYear(),
    title: searchParams.get('title') ?? '',
    projectName: searchParams.get('title') ?? '',
    description: searchParams.get('description') ?? '',
    category: searchParams.get('category') || 'goods',
    intendedQuantity: searchParams.get('intendedQuantity') ?? '',
    unitOfMeasurement: searchParams.get('unitOfMeasurement') ?? '',
    proposedAbc: searchParams.get('proposedAbc') ?? '',
    targetProcurementPeriod: '',
    deliveryLocation: '',
    expectedDeliveryTimeframe: '',
    initialSpecifications: '',
    notes: '',
    appEntryId: searchParams.get('appEntryId') ?? '',
    status: 'draft',
  }))
  const [items, setItems] = useState([])

  // Step 2 — Methods
  const [methods, setMethods] = useState(() =>
    MS_METHOD_CATALOG.map((m) => ({
      methodType: m.methodType,
      isConducted: false,
      activityDate: '',
      summary: '',
      limitationsNote: '',
      metadata: {},
    }))
  )

  // Step 3 — Suppliers & Availability
  const [availability, setAvailability] = useState({
    localAvailability: '',
    regionalAvailability: '',
    nationalAvailability: '',
    alternativeProductsAvailable: '',
    supplyLimitations: '',
    marketObservations: '',
  })
  const [newSupplier, setNewSupplier] = useState(blankSupplier)

  // Step 4 — Price Observations & Analysis
  const [newObs, setNewObs] = useState(blankObservation)
  const [previewResult, setPreviewResult] = useState(null)
  const [priceAnalysis, setPriceAnalysis] = useState(null)
  const [excludingObs, setExcludingObs] = useState(null)

  // Step 5 — Feasibility & Matrix
  const [assessment, setAssessment] = useState(defaultAssessmentState)

  // Step 6 — Evidence
  const [evidenceFile, setEvidenceFile] = useState(null)
  const [evidenceMeta, setEvidenceMeta] = useState({
    evidenceCategory: 'quotation',
    sourceName: '',
    obtainedDate: '',
    relatedSupplierId: '',
    relatedMethodId: '',
    description: '',
  })
  const [uploadProgress, setUploadProgress] = useState(0)

  // Step 7 — Risks & Submit
  const [newRisk, setNewRisk] = useState({
    title: '',
    severity: 'medium',
    triggeringCondition: '',
    evidenceSummary: '',
    explanation: '',
    suggestedAction: '',
  })
  const [submitModalOpen, setSubmitModalOpen] = useState(false)

  const hydrateStudy = useCallback((data) => {
    setStudy(data)
    setGeneral({
      fiscalYear: data.fiscalYear ?? currentFiscalYear(),
      title: data.title ?? '',
      projectName: data.projectName ?? '',
      description: data.description ?? '',
      category: data.category ?? 'goods',
      intendedQuantity: data.intendedQuantity ?? '',
      unitOfMeasurement: data.unitOfMeasurement ?? '',
      proposedAbc: data.proposedAbc ?? '',
      targetProcurementPeriod: data.targetProcurementPeriod ?? '',
      deliveryLocation: data.deliveryLocation ?? '',
      expectedDeliveryTimeframe: data.expectedDeliveryTimeframe ?? '',
      initialSpecifications: data.initialSpecifications ?? '',
      notes: data.notes ?? '',
      appEntryId: data.appEntryId ? String(data.appEntryId) : '',
      status: ['draft', 'inProgress'].includes(data.status) ? data.status : 'inProgress',
    })
    setItems(
      (data.items ?? []).map((it) => ({
        id: it.id,
        itemName: it.itemName ?? '',
        unit: it.unit ?? '',
        quantity: it.quantity ?? '',
        estimatedUnitCost: it.estimatedUnitCost ?? '',
        technicalSpecifications: it.technicalSpecifications ?? '',
        deliveryLocation: it.deliveryLocation ?? '',
        expectedLeadTimeDays: it.expectedLeadTimeDays ?? '',
      }))
    )

    const existingByType = new Map((data.methods ?? []).map((m) => [m.methodType, m]))
    setMethods(
      MS_METHOD_CATALOG.map((catalog) => {
        const existing = existingByType.get(catalog.methodType)
        return {
          id: existing?.id ?? undefined,
          methodType: catalog.methodType,
          isConducted: Boolean(existing?.isConducted),
          activityDate: existing?.activityDate ?? '',
          summary: existing?.summary ?? '',
          limitationsNote: existing?.limitationsNote ?? '',
          metadata: existing?.metadata ?? {},
        }
      })
    )

    setAvailability({
      localAvailability: triBoolValue(data.localAvailability),
      regionalAvailability: triBoolValue(data.regionalAvailability),
      nationalAvailability: triBoolValue(data.nationalAvailability),
      alternativeProductsAvailable: triBoolValue(data.alternativeProductsAvailable),
      supplyLimitations: data.supplyLimitations ?? '',
      marketObservations: data.marketObservations ?? '',
    })

    if (data.assessment) {
      const a = data.assessment
      const nextAssess = {
        ...defaultAssessmentState(),
        proposedSpecs: a.proposedSpecs ?? '',
        marketAvailableSpecs: a.marketAvailableSpecs ?? '',
        requiredFeaturesAvailable: triBoolValue(a.requiredFeaturesAvailable),
        alternativeSpecs: a.alternativeSpecs ?? '',
        compatibilityConcerns: a.compatibilityConcerns ?? '',
        maintenanceRequirements: a.maintenanceRequirements ?? '',
        warrantyConsiderations: a.warrantyConsiderations ?? '',
        technicalLimitations: a.technicalLimitations ?? '',
        observedFactsSummary: a.observedFactsSummary ?? '',
        tooRestrictive: Boolean(a.tooRestrictive),
        unavailableLocally: Boolean(a.unavailableLocally),
        requiresSpecializedInstallation: Boolean(a.requiresSpecializedInstallation),
        incompatibleEquipment: Boolean(a.incompatibleEquipment),
        limitedSpareParts: Boolean(a.limitedSpareParts),
        excessiveDeliveryPeriod: Boolean(a.excessiveDeliveryPeriod),
        isMarketAvailable: triBoolValue(a.isMarketAvailable),
        sufficientSuppliers: triBoolValue(a.sufficientSuppliers),
        specsFeasible: triBoolValue(a.specsFeasible),
        abcSupportedByEvidence: triBoolValue(a.abcSupportedByEvidence),
        deliveryOrSupplyRisksExist: triBoolValue(a.deliveryOrSupplyRisksExist),
        specAdjustmentsRecommended: triBoolValue(a.specAdjustmentsRecommended),
        specAdjustmentRecommendations: a.specAdjustmentRecommendations ?? '',
        conclusionExplanation: a.conclusionExplanation ?? '',
        recommendations: a.recommendations ?? '',
      }
      for (const f of GPPB_MATRIX_FIELDS) {
        nextAssess[f.statusField] = a[f.statusField] ?? ''
        nextAssess[f.remarksField] = a[f.remarksField] ?? ''
      }
      setAssessment(nextAssess)
    }
  }, [])

  const reloadStudy = useCallback(async (targetId) => {
    const [full, analysis] = await Promise.all([
      fetchMarketScoping(targetId),
      fetchPriceAnalysis(targetId).catch(() => null),
    ])
    hydrateStudy(full)
    if (analysis) setPriceAnalysis(analysis)
    return full
  }, [hydrateStudy])

  useEffect(() => {
    let cancelled = false
    fetchAppEntries({ fiscalYear: general.fiscalYear || 'all' })
      .then((res) => {
        if (cancelled) return
        const rows = Array.isArray(res) ? res : res?.rows ?? []
        setAppEntries(rows.filter((r) => r.status !== 'cancelled'))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [general.fiscalYear])

  useEffect(() => {
    if (isNew) return
    let cancelled = false
    Promise.all([
      fetchMarketScoping(id),
      fetchPriceAnalysis(id).catch(() => null),
    ])
      .then(([full, analysis]) => {
        if (cancelled) return
        hydrateStudy(full)
        if (analysis) setPriceAnalysis(analysis)
        setLoadedId(id)
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.response?.data?.message ?? 'Could not load market scoping study.')
          setLoadedId(id)
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, isNew, hydrateStudy])

  const loading = !isNew && loadedId !== id

  const changeStep = (nextStep) => {
    setError('')
    setNotice('')
    setStep(nextStep)
    if (!isNew) {
      setSearchParams({ step: String(nextStep) }, { replace: true })
    }
  }

  const buildGeneralPayload = () => ({
    fiscalYear: Number(general.fiscalYear),
    title: general.title.trim(),
    projectName: emptyToNull(general.projectName.trim()),
    description: emptyToNull(general.description.trim()),
    category: general.category,
    intendedQuantity: emptyToNull(general.intendedQuantity),
    unitOfMeasurement: emptyToNull(general.unitOfMeasurement.trim()),
    proposedAbc: emptyToNull(general.proposedAbc),
    targetProcurementPeriod: emptyToNull(general.targetProcurementPeriod.trim()),
    deliveryLocation: emptyToNull(general.deliveryLocation.trim()),
    expectedDeliveryTimeframe: emptyToNull(general.expectedDeliveryTimeframe.trim()),
    initialSpecifications: emptyToNull(general.initialSpecifications.trim()),
    notes: emptyToNull(general.notes.trim()),
    appEntryId: emptyToNull(general.appEntryId),
    ...(study ? {} : { status: general.status }),
    ...(study && ['draft', 'inProgress'].includes(study.status) ? { status: general.status } : {}),
    items: items
      .filter((it) => it.itemName.trim() !== '')
      .map((it) => ({
        ...(it.id ? { id: it.id } : {}),
        itemName: it.itemName.trim(),
        unit: emptyToNull(it.unit.trim()),
        quantity: emptyToNull(it.quantity),
        estimatedUnitCost: emptyToNull(it.estimatedUnitCost),
        technicalSpecifications: emptyToNull(it.technicalSpecifications.trim()),
        deliveryLocation: emptyToNull(it.deliveryLocation.trim()),
        expectedLeadTimeDays: emptyToNull(it.expectedLeadTimeDays),
      })),
  })

  const saveGeneral = async (nextStepOnSave = null) => {
    setError('')
    setNotice('')
    if (!general.title.trim()) {
      setError('Study title is required before saving.')
      return
    }
    setSaving(true)
    try {
      const payload = buildGeneralPayload()
      if (isNew) {
        const created = await createMarketScoping(payload)
        setNotice(`Study ${created.referenceNo} saved as draft.`)
        navigate(`/market-scoping/${created.id}/edit?step=${nextStepOnSave ?? 2}`, { replace: true })
        return
      }
      const updated = await updateMarketScoping(id, payload)
      hydrateStudy(updated)
      setNotice('General details and requirement items saved.')
      if (nextStepOnSave) changeStep(nextStepOnSave)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not save study details.')
    } finally {
      setSaving(false)
    }
  }

  const saveMethodsStep = async (nextStepOnSave = null) => {
    setError('')
    setNotice('')
    setSaving(true)
    try {
      const payload = methods.map((m) => ({
        ...(m.id ? { id: m.id } : {}),
        methodType: m.methodType,
        isConducted: Boolean(m.isConducted),
        activityDate: emptyToNull(m.activityDate),
        summary: emptyToNull(m.summary?.trim()),
        limitationsNote: emptyToNull(m.limitationsNote?.trim()),
        metadata: m.metadata && Object.keys(m.metadata).length ? m.metadata : null,
      }))
      await syncMarketScopingMethods(id, payload)
      await reloadStudy(id)
      setNotice('Research methodologies saved.')
      if (nextStepOnSave) changeStep(nextStepOnSave)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not save research methodologies.')
    } finally {
      setSaving(false)
    }
  }

  const saveAvailabilityStep = async (nextStepOnSave = null) => {
    setError('')
    setNotice('')
    setSaving(true)
    try {
      await updateMarketAvailability(id, {
        localAvailability: parseTriBool(availability.localAvailability),
        regionalAvailability: parseTriBool(availability.regionalAvailability),
        nationalAvailability: parseTriBool(availability.nationalAvailability),
        alternativeProductsAvailable: parseTriBool(availability.alternativeProductsAvailable),
        supplyLimitations: emptyToNull(availability.supplyLimitations.trim()),
        marketObservations: emptyToNull(availability.marketObservations.trim()),
      })
      await reloadStudy(id)
      setNotice('Market availability findings saved.')
      if (nextStepOnSave) changeStep(nextStepOnSave)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not update market availability.')
    } finally {
      setSaving(false)
    }
  }

  const handleAddSupplier = async () => {
    setError('')
    if (!newSupplier.supplierName.trim()) {
      setError('Supplier or participant name is required.')
      return
    }
    setSaving(true)
    try {
      await createMarketScopingSupplier(id, {
        supplierName: newSupplier.supplierName.trim(),
        geographicScope: newSupplier.geographicScope,
        researchStage: newSupplier.researchStage,
        contactPerson: emptyToNull(newSupplier.contactPerson.trim()),
        contactEmail: emptyToNull(newSupplier.contactEmail.trim()),
        contactPhone: emptyToNull(newSupplier.contactPhone.trim()),
        address: emptyToNull(newSupplier.address.trim()),
        deliveryCapabilityNotes: emptyToNull(newSupplier.deliveryCapabilityNotes.trim()),
        capacityNotes: emptyToNull(newSupplier.capacityNotes.trim()),
      })
      setNewSupplier(blankSupplier())
      await reloadStudy(id)
      setNotice('Supplier added to preliminary market scoping log.')
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not add supplier.')
    } finally {
      setSaving(false)
    }
  }

  const handleStageChange = async (supplierId, researchStage) => {
    setError('')
    try {
      await updateMarketScopingSupplier(id, supplierId, { researchStage })
      await reloadStudy(id)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not update supplier stage.')
    }
  }

  const handleDeleteSupplier = async (supplierId) => {
    setError('')
    try {
      await deleteMarketScopingSupplier(id, supplierId)
      await reloadStudy(id)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not remove supplier.')
    }
  }

  const handlePreviewPrice = async () => {
    setError('')
    if (!newObs.unitPrice || !newObs.quantity) {
      setError('Enter both quantity and unit price to preview normalization.')
      return
    }
    try {
      const res = await previewPriceCalculation({
        unitPrice: newObs.unitPrice,
        quantity: newObs.quantity,
        vatIncluded: newObs.vatIncluded,
        applyStandardVat: newObs.applyStandardVat,
        vatAdjustment: newObs.vatAdjustment || 0,
        shippingCost: newObs.shippingCost || 0,
        installationCost: newObs.installationCost || 0,
        otherCosts: newObs.otherCosts || 0,
      })
      setPreviewResult(res)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Invalid numeric values for price normalization preview.')
    }
  }

  const handleAddObservation = async () => {
    setError('')
    if (!newObs.unitPrice || !newObs.quantity) {
      setError('Quantity and unit price are required for a price observation.')
      return
    }
    if (!newObs.isComparable && !newObs.nonComparableReason.trim()) {
      setError('Provide a reason explaining why this observation is flagged non-comparable.')
      return
    }
    setSaving(true)
    try {
      await createObservation(id, {
        sourceType: newObs.sourceType,
        marketScopingItemId: emptyToNull(newObs.marketScopingItemId),
        marketScopingMethodId: emptyToNull(newObs.marketScopingMethodId),
        marketScopingSupplierId: emptyToNull(newObs.marketScopingSupplierId),
        sourceName: emptyToNull(newObs.sourceName.trim()),
        sourceReference: emptyToNull(newObs.sourceReference.trim()),
        sourceUrl: emptyToNull(newObs.sourceUrl.trim()),
        brandModel: emptyToNull(newObs.brandModel.trim()),
        specifications: emptyToNull(newObs.specifications.trim()),
        unit: emptyToNull(newObs.unit.trim()),
        quantity: newObs.quantity,
        unitPrice: newObs.unitPrice,
        vatIncluded: newObs.vatIncluded,
        applyStandardVat: newObs.applyStandardVat,
        vatAdjustment: newObs.vatIncluded || newObs.applyStandardVat ? 0 : newObs.vatAdjustment || 0,
        shippingCost: newObs.shippingCost || 0,
        installationCost: newObs.installationCost || 0,
        otherCosts: newObs.otherCosts || 0,
        observedDate: emptyToNull(newObs.observedDate),
        validityDate: emptyToNull(newObs.validityDate),
        warrantyTerms: emptyToNull(newObs.warrantyTerms.trim()),
        deliveryLeadDays: emptyToNull(newObs.deliveryLeadDays),
        isComparable: newObs.isComparable,
        nonComparableReason: newObs.isComparable ? null : newObs.nonComparableReason.trim(),
        remarks: emptyToNull(newObs.remarks.trim()),
      })
      setNewObs(blankObservation())
      setPreviewResult(null)
      await reloadStudy(id)
      setNotice('Price observation recorded and normalized.')
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not save price observation.')
    } finally {
      setSaving(false)
    }
  }

  const handleRestoreObservation = async (observationId) => {
    setError('')
    try {
      await updateObservation(id, observationId, { excludedFromAnalysis: false })
      await reloadStudy(id)
      setNotice('Observation restored to price analysis.')
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not restore price observation.')
    }
  }

  const handleDeleteObservation = async (observationId) => {
    setError('')
    try {
      await deleteObservation(id, observationId)
      await reloadStudy(id)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not delete price observation.')
    }
  }

  const saveAssessmentStep = async (nextStepOnSave = null) => {
    setError('')
    setNotice('')
    setSaving(true)
    try {
      const matrixFields = {}
      for (const f of GPPB_MATRIX_FIELDS) {
        matrixFields[f.statusField] = assessment[f.statusField] || null
        matrixFields[f.remarksField] = emptyToNull(assessment[f.remarksField]?.trim())
      }
      await saveAssessment(id, {
        proposedSpecs: emptyToNull(assessment.proposedSpecs.trim()),
        marketAvailableSpecs: emptyToNull(assessment.marketAvailableSpecs.trim()),
        requiredFeaturesAvailable: parseTriBool(assessment.requiredFeaturesAvailable),
        alternativeSpecs: emptyToNull(assessment.alternativeSpecs.trim()),
        compatibilityConcerns: emptyToNull(assessment.compatibilityConcerns.trim()),
        maintenanceRequirements: emptyToNull(assessment.maintenanceRequirements.trim()),
        warrantyConsiderations: emptyToNull(assessment.warrantyConsiderations.trim()),
        technicalLimitations: emptyToNull(assessment.technicalLimitations.trim()),
        observedFactsSummary: emptyToNull(assessment.observedFactsSummary.trim()),
        tooRestrictive: Boolean(assessment.tooRestrictive),
        unavailableLocally: Boolean(assessment.unavailableLocally),
        requiresSpecializedInstallation: Boolean(assessment.requiresSpecializedInstallation),
        incompatibleEquipment: Boolean(assessment.incompatibleEquipment),
        limitedSpareParts: Boolean(assessment.limitedSpareParts),
        excessiveDeliveryPeriod: Boolean(assessment.excessiveDeliveryPeriod),
        isMarketAvailable: parseTriBool(assessment.isMarketAvailable),
        sufficientSuppliers: parseTriBool(assessment.sufficientSuppliers),
        specsFeasible: parseTriBool(assessment.specsFeasible),
        abcSupportedByEvidence: parseTriBool(assessment.abcSupportedByEvidence),
        deliveryOrSupplyRisksExist: parseTriBool(assessment.deliveryOrSupplyRisksExist),
        specAdjustmentsRecommended: parseTriBool(assessment.specAdjustmentsRecommended),
        specAdjustmentRecommendations: emptyToNull(assessment.specAdjustmentRecommendations.trim()),
        conclusionExplanation: emptyToNull(assessment.conclusionExplanation.trim()),
        recommendations: emptyToNull(assessment.recommendations.trim()),
        ...matrixFields,
      })
      await reloadStudy(id)
      setNotice('Technical feasibility & GPPB Sec. 10.4 matrix saved.')
      if (nextStepOnSave) changeStep(nextStepOnSave)
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not save assessment.')
    } finally {
      setSaving(false)
    }
  }

  const handleUploadEvidence = async () => {
    setError('')
    if (!evidenceFile) {
      setError('Select a PDF, PNG, or JPEG file to upload.')
      return
    }
    if (evidenceFile.size > MAX_UPLOAD_MB * 1024 * 1024) {
      setError(`File exceeds the ${MAX_UPLOAD_MB} MB upload limit.`)
      return
    }
    setSaving(true)
    setUploadProgress(0)
    try {
      await uploadMarketScopingEvidence({
        file: evidenceFile,
        studyId: id,
        ...evidenceMeta,
        onProgress: setUploadProgress,
      })
      setEvidenceFile(null)
      setEvidenceMeta({
        evidenceCategory: 'quotation',
        sourceName: '',
        obtainedDate: '',
        relatedSupplierId: '',
        relatedMethodId: '',
        description: '',
      })
      await reloadStudy(id)
      setNotice('Supporting evidence uploaded and linked to this study version.')
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not upload supporting document.')
    } finally {
      setSaving(false)
      setUploadProgress(0)
    }
  }

  const handleEvaluateRisks = async () => {
    setError('')
    setSaving(true)
    try {
      await evaluateSystemRisks(id)
      await reloadStudy(id)
      setNotice('Deterministic market scoping risk checks refreshed.')
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not evaluate system risks.')
    } finally {
      setSaving(false)
    }
  }

  const handleAddManualRisk = async () => {
    setError('')
    if (!newRisk.title.trim()) {
      setError('Risk title is required.')
      return
    }
    setSaving(true)
    try {
      await createManualRisk(id, {
        title: newRisk.title.trim(),
        severity: newRisk.severity,
        triggeringCondition: emptyToNull(newRisk.triggeringCondition.trim()),
        evidenceSummary: emptyToNull(newRisk.evidenceSummary.trim()),
        explanation: emptyToNull(newRisk.explanation.trim()),
        suggestedAction: emptyToNull(newRisk.suggestedAction.trim()),
      })
      setNewRisk({
        title: '',
        severity: 'medium',
        triggeringCondition: '',
        evidenceSummary: '',
        explanation: '',
        suggestedAction: '',
      })
      await reloadStudy(id)
      setNotice('Manual market risk added.')
    } catch (err) {
      setError(err.response?.data?.message ?? 'Could not add risk.')
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <DashboardPage>
        <p className="py-12 text-center text-sm text-text-faint">Loading market scoping workspace...</p>
      </DashboardPage>
    )
  }

  if (!isNew && study && !study.editable) {
    return (
      <DashboardPage>
        <LargeFormPage
          title={`${study.referenceNo} — Locked`}
          purpose="This revision is no longer in an editable status. Return to Study Details to inspect evidence or create a new BAC-reviewable revision if material changes are required."
          onBack={() => navigate(`/market-scoping/${study.id}`)}
          backLabel="Back to study details"
        >
          <Card bodyClassName="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-sm text-navy">
                <Lock size={16} className="text-text-faint" />
                <span>
                  Current status:{' '}
                  <Badge tone={MS_STATUS_TONES[study.status] ?? 'neutral'} dot>
                    {MS_STATUS_LABELS[study.status] ?? study.status}
                  </Badge>
                </span>
              </div>
              <Button onClick={() => navigate(`/market-scoping/${study.id}`)}>View Study Details</Button>
            </div>
          </Card>
        </LargeFormPage>
      </DashboardPage>
    )
  }

  const formSteps = STEPS.map((label, idx) => {
    const num = idx + 1
    return {
      label,
      state: num === step ? 'active' : !isNew && num < step ? 'done' : 'upcoming',
    }
  })

  const canSubmitStudy = !isNew && permissions.has('marketScoping.submit')
  const conductedCount = methods.filter((m) => m.isConducted).length
  const summaryAnalysis = priceAnalysis?.analysis ?? study ?? {}

  return (
    <DashboardPage>
      <LargeFormPage
        title={isNew ? 'New Market Scoping Study' : `Edit ${study?.referenceNo ?? ''} — ${general.title || 'Study'}`}
        purpose="Document market research methodologies, preliminary supplier availability, normalized price benchmarks, technical feasibility, and GPPB Res. No. 03-2025 findings prior to PPMP/APP preparation."
        steps={formSteps}
        onBack={() => navigate(isNew ? '/market-scoping' : `/market-scoping/${id}`)}
        backLabel={isNew ? 'Back to Market Scoping' : 'Back to Study Details'}
        error={error}
        actions={
          !isNew && (
            <div className="flex flex-wrap items-center gap-2">
              {STEPS.map((label, idx) => {
                const num = idx + 1
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => changeStep(num)}
                    className={`rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                      step === num
                        ? 'bg-navy text-white'
                        : 'border border-border-muted bg-surface text-text-secondary hover:bg-sidebar'
                    }`}
                  >
                    {num}. {label}
                  </button>
                )
              })}
            </div>
          )
        }
      >
        {notice && (
          <div role="status" className="rounded-md border border-success/25 bg-success/10 px-4 py-2.5 text-xs text-success">
            {notice}
          </div>
        )}

        {study?.status === 'returnedForRevision' && study.returnRemarks && (
          <div className="rounded-md border border-danger/25 bg-danger/10 px-4 py-3 text-xs text-danger">
            <strong>BAC Revision Remarks:</strong> {study.returnRemarks}
          </div>
        )}

        {step === 1 && (
          <>
            <LargeFormPage.Section
              title="1. Study Profile & Procurement Requirement"
              description="Capture core project information. Incomplete studies can be saved as Draft anytime."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Fiscal Year *</label>
                  <input
                    type="number"
                    min={2000}
                    max={2100}
                    className={inputCls}
                    value={general.fiscalYear}
                    onChange={(e) => setGeneral((g) => ({ ...g, fiscalYear: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Procurement Category *</label>
                  <select
                    className={inputCls}
                    value={general.category}
                    onChange={(e) => setGeneral((g) => ({ ...g, category: e.target.value }))}
                  >
                    {MS_CATEGORY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Working Status</label>
                  <select
                    className={inputCls}
                    value={general.status}
                    onChange={(e) => setGeneral((g) => ({ ...g, status: e.target.value }))}
                  >
                    <option value="draft">Draft</option>
                    <option value="inProgress">In Progress</option>
                  </select>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Study Title *</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. Market Scoping for Municipal ICT Workstations"
                    value={general.title}
                    onChange={(e) => setGeneral((g) => ({ ...g, title: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Procurement Project Name</label>
                  <input
                    className={inputCls}
                    placeholder="Matching PPMP/APP project title"
                    value={general.projectName}
                    onChange={(e) => setGeneral((g) => ({ ...g, projectName: e.target.value }))}
                  />
                </div>
              </div>

              <div className="mt-4">
                <label className={labelCls}>Link to PPMP / APP Entry (optional)</label>
                <select
                  className={inputCls}
                  value={general.appEntryId}
                  onChange={(e) => setGeneral((g) => ({ ...g, appEntryId: e.target.value }))}
                >
                  <option value="">— Standalone preliminary scoping (link later) —</option>
                  {appEntries.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      #{entry.id} · FY {entry.fiscalYear} · {entry.projectTitle} ({peso(entry.abc)})
                    </option>
                  ))}
                </select>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Proposed Total ABC (₱)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className={inputCls}
                    value={general.proposedAbc}
                    onChange={(e) => setGeneral((g) => ({ ...g, proposedAbc: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Intended Quantity</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    className={inputCls}
                    value={general.intendedQuantity}
                    onChange={(e) => setGeneral((g) => ({ ...g, intendedQuantity: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Unit of Measurement</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. units, lot, sets"
                    value={general.unitOfMeasurement}
                    onChange={(e) => setGeneral((g) => ({ ...g, unitOfMeasurement: e.target.value }))}
                  />
                </div>
              </div>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className={labelCls}>Target Procurement Period</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. Q2 2026"
                    value={general.targetProcurementPeriod}
                    onChange={(e) => setGeneral((g) => ({ ...g, targetProcurementPeriod: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Delivery Location</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. Roxas Municipal Hall"
                    value={general.deliveryLocation}
                    onChange={(e) => setGeneral((g) => ({ ...g, deliveryLocation: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Expected Delivery Timeframe</label>
                  <input
                    className={inputCls}
                    placeholder="e.g. 30 calendar days from NTP"
                    value={general.expectedDeliveryTimeframe}
                    onChange={(e) => setGeneral((g) => ({ ...g, expectedDeliveryTimeframe: e.target.value }))}
                  />
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className={labelCls}>Project Description</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={general.description}
                    onChange={(e) => setGeneral((g) => ({ ...g, description: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Initial Technical Specifications / Scope</label>
                  <textarea
                    rows={3}
                    className={inputCls}
                    value={general.initialSpecifications}
                    onChange={(e) => setGeneral((g) => ({ ...g, initialSpecifications: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Planning Notes</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={general.notes}
                    onChange={(e) => setGeneral((g) => ({ ...g, notes: e.target.value }))}
                  />
                </div>
              </div>
            </LargeFormPage.Section>

            <LargeFormPage.Section
              title="Requirement Line Items (optional multi-item breakdown)"
              description="For each item, give specifications or attach a photo with the item name in its description. Link a BAC price or a market observation to each item."
            >
              <div className="space-y-3">
                {items.map((item, idx) => (
                  <div key={idx} className="rounded border border-border-muted bg-sidebar/40 p-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-navy">Item #{idx + 1}</span>
                      <Button
                        size="table"
                        variant="ghost"
                        icon={Trash2}
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        Remove
                      </Button>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                      <div className="sm:col-span-2">
                        <label className={labelCls}>Item Name *</label>
                        <input
                          className={inputCls}
                          value={item.itemName}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, itemName: e.target.value } : row))
                            )
                          }
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Unit</label>
                        <input
                          className={inputCls}
                          value={item.unit}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, unit: e.target.value } : row))
                            )
                          }
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Quantity</label>
                        <input
                          type="number"
                          step="0.01"
                          className={inputCls}
                          value={item.quantity}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, quantity: e.target.value } : row))
                            )
                          }
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className={labelCls}>Est. Unit Cost (₱)</label>
                        <input
                          type="number"
                          step="0.01"
                          className={inputCls}
                          value={item.estimatedUnitCost}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, estimatedUnitCost: e.target.value } : row
                              )
                            )
                          }
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Delivery Location</label>
                        <input
                          className={inputCls}
                          value={item.deliveryLocation}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) => (i === idx ? { ...row, deliveryLocation: e.target.value } : row))
                            )
                          }
                        />
                      </div>
                      <div>
                        <label className={labelCls}>Lead Time (days)</label>
                        <input
                          type="number"
                          className={inputCls}
                          value={item.expectedLeadTimeDays}
                          onChange={(e) =>
                            setItems((prev) =>
                              prev.map((row, i) =>
                                i === idx ? { ...row, expectedLeadTimeDays: e.target.value } : row
                              )
                            )
                          }
                        />
                      </div>
                    </div>
                    <div>
                      <label className={labelCls}>Technical Specifications</label>
                      <input
                        className={inputCls}
                        value={item.technicalSpecifications}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, technicalSpecifications: e.target.value } : row
                            )
                          )
                        }
                      />
                    </div>
                  </div>
                ))}
                <Button
                  size="sm"
                  variant="secondary"
                  icon={Plus}
                  onClick={() => setItems((prev) => [...prev, blankItem()])}
                >
                  Add Requirement Item
                </Button>
              </div>
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" icon={Save} disabled={saving} onClick={() => saveGeneral(null)}>
                {saving ? 'Saving...' : 'Save Draft'}
              </Button>
              <Button disabled={saving} onClick={() => saveGeneral(2)}>
                {isNew ? 'Create & Continue to Methodologies' : 'Save & Next: Methodologies'}
              </Button>
            </div>
          </>
        )}

        {!isNew && step === 2 && (
          <>
            <LargeFormPage.Section
              title="2. Market Scoping Methodologies (GPPB Res. No. 03-2025)"
              description={`Select all market research activities conducted (${conductedCount} selected). Multiple methods are encouraged; explain any limitations rather than inventing quotations.`}
            >
              <div className="space-y-4">
                {MS_METHOD_CATALOG.map((catalog) => {
                  const row = methods.find((m) => m.methodType === catalog.methodType) ?? {
                    methodType: catalog.methodType,
                    isConducted: false,
                    activityDate: '',
                    summary: '',
                    limitationsNote: '',
                    metadata: {},
                  }
                  const updateMethod = (patch) =>
                    setMethods((prev) =>
                      prev.map((m) => (m.methodType === catalog.methodType ? { ...m, ...patch } : m))
                    )
                  const updateMeta = (key, val) =>
                    updateMethod({ metadata: { ...(row.metadata ?? {}), [key]: val } })

                  return (
                    <div
                      key={catalog.methodType}
                      className={`rounded-md border p-4 ${
                        row.isConducted ? 'border-navy/30 bg-surface' : 'border-border-muted bg-sidebar/30'
                      }`}
                    >
                      <label className="flex cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          className="mt-1 size-4 accent-navy"
                          checked={row.isConducted}
                          onChange={(e) => updateMethod({ isConducted: e.target.checked })}
                        />
                        <div className="flex-1">
                          <span className="text-sm font-semibold text-navy">
                            [{catalog.gppbRow}] {catalog.label}
                          </span>
                          <p className="mt-0.5 text-xs text-text-secondary">{catalog.gppbLabel}</p>
                        </div>
                      </label>

                      {row.isConducted && (
                        <div className="mt-4 space-y-3 border-t border-border-muted pt-3">
                          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                            <div>
                              <label className={labelCls}>Activity Date</label>
                              <input
                                type="date"
                                className={inputCls}
                                value={row.activityDate ?? ''}
                                onChange={(e) => updateMethod({ activityDate: e.target.value })}
                              />
                            </div>

                            {catalog.methodType === 'rfi' && (
                              <>
                                <div>
                                  <label className={labelCls}>Recipients Sent To</label>
                                  <input
                                    type="number"
                                    min="0"
                                    className={inputCls}
                                    value={row.metadata?.recipientCount ?? ''}
                                    onChange={(e) => updateMeta('recipientCount', e.target.value)}
                                  />
                                </div>
                                <div>
                                  <label className={labelCls}>Response Deadline</label>
                                  <input
                                    type="date"
                                    className={inputCls}
                                    value={row.metadata?.responseDeadline ?? ''}
                                    onChange={(e) => updateMeta('responseDeadline', e.target.value)}
                                  />
                                </div>
                              </>
                            )}

                            {catalog.methodType === 'canvassing' && (
                              <>
                                <div>
                                  <label className={labelCls}>Quotations Requested</label>
                                  <input
                                    type="number"
                                    min="0"
                                    className={inputCls}
                                    value={row.metadata?.quotationsRequested ?? ''}
                                    onChange={(e) => updateMeta('quotationsRequested', e.target.value)}
                                  />
                                </div>
                                <div>
                                  <label className={labelCls}>Quotations Received</label>
                                  <input
                                    type="number"
                                    min="0"
                                    className={inputCls}
                                    value={row.metadata?.quotationsReceived ?? ''}
                                    onChange={(e) => updateMeta('quotationsReceived', e.target.value)}
                                  />
                                </div>
                              </>
                            )}

                            {catalog.methodType === 'historicalPrice' && (
                              <>
                                <div>
                                  <label className={labelCls}>Prior Contract Year</label>
                                  <input
                                    type="number"
                                    min="1990"
                                    max="2100"
                                    className={inputCls}
                                    value={row.metadata?.priorContractYear ?? ''}
                                    onChange={(e) => updateMeta('priorContractYear', e.target.value)}
                                  />
                                </div>
                                <div>
                                  <label className={labelCls}>Prior Unit Price (₱)</label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    className={inputCls}
                                    value={row.metadata?.priorUnitPrice ?? ''}
                                    onChange={(e) => updateMeta('priorUnitPrice', e.target.value)}
                                  />
                                </div>
                              </>
                            )}

                            {(catalog.methodType === 'catalogBenchmark' ||
                              catalog.methodType === 'philgepsData' ||
                              catalog.methodType === 'other') && (
                              <>
                                <div>
                                  <label className={labelCls}>Reference URL (https://...)</label>
                                  <input
                                    type="url"
                                    placeholder="https://..."
                                    className={inputCls}
                                    value={row.metadata?.catalogUrl ?? row.metadata?.referenceUrl ?? ''}
                                    onChange={(e) =>
                                      updateMeta(
                                        catalog.methodType === 'catalogBenchmark' ? 'catalogUrl' : 'referenceUrl',
                                        e.target.value
                                      )
                                    }
                                  />
                                </div>
                                <div>
                                  <label className={labelCls}>Date Accessed</label>
                                  <input
                                    type="date"
                                    className={inputCls}
                                    value={row.metadata?.accessedDate ?? ''}
                                    onChange={(e) => updateMeta('accessedDate', e.target.value)}
                                  />
                                </div>
                              </>
                            )}
                          </div>

                          <div>
                            <label className={labelCls}>Summary of Findings</label>
                            <textarea
                              rows={2}
                              className={inputCls}
                              value={row.summary ?? ''}
                              onChange={(e) => updateMethod({ summary: e.target.value })}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>Market Information Limitations (if any)</label>
                            <input
                              className={inputCls}
                              placeholder="Document non-responses, thin market coverage, or spec differences..."
                              value={row.limitationsNote ?? ''}
                              onChange={(e) => updateMethod({ limitationsNote: e.target.value })}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => changeStep(1)}>
                Previous
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" icon={Save} disabled={saving} onClick={() => saveMethodsStep(null)}>
                  Save Methodologies
                </Button>
                <Button disabled={saving} onClick={() => saveMethodsStep(3)}>
                  Save & Next: Suppliers
                </Button>
              </div>
            </div>
          </>
        )}

        {!isNew && step === 3 && (
          <>
            <div className="flex items-start gap-2.5 rounded-md border border-info/30 bg-info/10 px-4 py-3 text-xs text-text-secondary">
              <Info size={16} className="mt-0.5 shrink-0 text-info" />
              <span>
                <strong className="text-navy">Non-Eligibility Notice:</strong> Market scoping records market capacity
                only. Marking a supplier as <em>Preliminarily Capable</em> does NOT grant statutory eligibility or
                vendor accreditation for bidding or award.
              </span>
            </div>

            <LargeFormPage.Section
              title="3A. Preliminary Market Participants"
              description={`Funnel summary: ${study?.suppliersIdentifiedCount ?? 0} identified · ${study?.suppliersContactedCount ?? 0} contacted · ${study?.suppliersRespondedCount ?? 0} responded · ${study?.suppliersCapableCount ?? 0} preliminarily capable.`}
            >
              {(study?.suppliers ?? []).length > 0 && (
                <div className="mb-4 space-y-2">
                  {study.suppliers.map((sup) => (
                    <div
                      key={sup.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded border border-border-muted bg-sidebar/30 p-3 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-navy">{sup.supplierName}</p>
                        <p className="mt-0.5 text-text-secondary">
                          {sup.geographicScope}
                          {sup.contactPerson ? ` · ${sup.contactPerson}` : ''}
                          {sup.contactPhone ? ` (${sup.contactPhone})` : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          aria-label={`Stage for ${sup.supplierName}`}
                          className="rounded border border-border-muted bg-surface px-2.5 py-1.5 text-xs text-navy"
                          value={sup.researchStage}
                          onChange={(e) => handleStageChange(sup.id, e.target.value)}
                        >
                          {MS_SUPPLIER_STAGES.map((st) => (
                            <option key={st.value} value={st.value}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                        <Button
                          size="table"
                          variant="danger"
                          icon={Trash2}
                          onClick={() => handleDeleteSupplier(sup.id)}
                        >
                          Remove
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="rounded border border-border-muted bg-surface p-4 space-y-3">
                <h3 className="text-xs font-semibold tracking-[0.03em] text-navy uppercase">Add Market Participant</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={labelCls}>Supplier / Entity Name *</label>
                    <input
                      className={inputCls}
                      value={newSupplier.supplierName}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, supplierName: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Geographic Scope</label>
                    <select
                      className={inputCls}
                      value={newSupplier.geographicScope}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, geographicScope: e.target.value }))}
                    >
                      {MS_GEO_SCOPES.map((g) => (
                        <option key={g.value} value={g.value}>
                          {g.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Research Funnel Stage</label>
                    <select
                      className={inputCls}
                      value={newSupplier.researchStage}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, researchStage: e.target.value }))}
                    >
                      {MS_SUPPLIER_STAGES.map((st) => (
                        <option key={st.value} value={st.value}>
                          {st.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={labelCls}>Contact Person</label>
                    <input
                      className={inputCls}
                      value={newSupplier.contactPerson}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, contactPerson: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Email</label>
                    <input
                      type="email"
                      className={inputCls}
                      value={newSupplier.contactEmail}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, contactEmail: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Phone</label>
                    <input
                      className={inputCls}
                      value={newSupplier.contactPhone}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, contactPhone: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Delivery Capability Notes</label>
                    <input
                      className={inputCls}
                      value={newSupplier.deliveryCapabilityNotes}
                      onChange={(e) =>
                        setNewSupplier((s) => ({ ...s, deliveryCapabilityNotes: e.target.value }))
                      }
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Capacity Notes</label>
                    <input
                      className={inputCls}
                      value={newSupplier.capacityNotes}
                      onChange={(e) => setNewSupplier((s) => ({ ...s, capacityNotes: e.target.value }))}
                    />
                  </div>
                </div>
                <Button size="sm" icon={Plus} disabled={saving} onClick={handleAddSupplier}>
                  Add Supplier Record
                </Button>
              </div>
            </LargeFormPage.Section>

            <LargeFormPage.Section title="3B. Market & Geographic Availability Assessment">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                {[
                  ['localAvailability', 'Local Availability'],
                  ['regionalAvailability', 'Regional Availability'],
                  ['nationalAvailability', 'National Availability'],
                  ['alternativeProductsAvailable', 'Alternative Products'],
                ].map(([key, label]) => (
                  <div key={key}>
                    <label className={labelCls}>{label}</label>
                    <select
                      className={inputCls}
                      value={availability[key]}
                      onChange={(e) => setAvailability((a) => ({ ...a, [key]: e.target.value }))}
                    >
                      <option value="">Not specified</option>
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </select>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-3">
                <div>
                  <label className={labelCls}>Supply Limitations / Bottlenecks</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={availability.supplyLimitations}
                    onChange={(e) => setAvailability((a) => ({ ...a, supplyLimitations: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>General Market Observations</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={availability.marketObservations}
                    onChange={(e) => setAvailability((a) => ({ ...a, marketObservations: e.target.value }))}
                  />
                </div>
              </div>
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => changeStep(2)}>
                Previous
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" icon={Save} disabled={saving} onClick={() => saveAvailabilityStep(null)}>
                  Save Market Availability
                </Button>
                <Button disabled={saving} onClick={() => saveAvailabilityStep(4)}>
                  Save & Next: Price Analysis
                </Button>
              </div>
            </div>
          </>
        )}

        {!isNew && step === 4 && (
          <>
            <LargeFormPage.Section
              title="4A. Normalized Market Price Analysis (Centavo-Safe Benchmark)"
              description="Decision-support calculator comparing comparable normalized market totals (unitPrice × qty + VAT adjustment + shipping + installation + other) against the proposed ABC."
            >
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                  <p className="text-[11px] text-text-faint uppercase">Comparable Obs.</p>
                  <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                    {summaryAnalysis.comparableObservationCount ?? 0}
                  </p>
                </div>
                <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                  <p className="text-[11px] text-text-faint uppercase">Minimum Total</p>
                  <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                    {peso(summaryAnalysis.minTotalPrice)}
                  </p>
                  <p className="text-[11px] text-text-faint">{peso(summaryAnalysis.minUnitPrice)}/unit</p>
                </div>
                <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                  <p className="text-[11px] text-text-faint uppercase">Median Total</p>
                  <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                    {peso(summaryAnalysis.medianTotalPrice)}
                  </p>
                  <p className="text-[11px] text-text-faint">{peso(summaryAnalysis.medianUnitPrice)}/unit</p>
                </div>
                <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                  <p className="text-[11px] text-text-faint uppercase">Maximum Total</p>
                  <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                    {peso(summaryAnalysis.maxTotalPrice)}
                  </p>
                  <p className="text-[11px] text-text-faint">{peso(summaryAnalysis.maxUnitPrice)}/unit</p>
                </div>
                <div className="rounded border border-border-muted bg-sidebar/40 p-3">
                  <p className="text-[11px] text-text-faint uppercase">ABC vs Median</p>
                  <p className="mt-1 text-base font-semibold text-navy tabular-nums">
                    {summaryAnalysis.abcMedianDiffPct != null ? `${summaryAnalysis.abcMedianDiffPct}%` : '—'}
                  </p>
                  <p className="text-[11px] text-text-faint">{peso(summaryAnalysis.abcMedianDiff)}</p>
                </div>
              </div>

              {(summaryAnalysis.warnings ?? []).length > 0 && (
                <div className="mt-3 space-y-1.5">
                  {summaryAnalysis.warnings.map((w, idx) => (
                    <div
                      key={idx}
                      className="flex items-start gap-2 rounded border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning"
                    >
                      <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                      <span>{typeof w === 'string' ? w : w.message}</span>
                    </div>
                  ))}
                </div>
              )}
            </LargeFormPage.Section>

            <LargeFormPage.Section title="4B. Record Price Observation">
              <div className="space-y-3">
                <PriceIndex items={items} onUse={async (priceIndexId, marketScopingItemId) => {
                  await createObservation(id, { priceIndexId, marketScopingItemId })
                  await reloadStudy(id)
                }} />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    {items.length>0 && <label className={labelCls}>Scoping item
                      <select className="mb-3 block w-full rounded border bg-surface p-2" value={newObs.marketScopingItemId ?? ''} onChange={e=>setNewObs({...newObs,marketScopingItemId:e.target.value})}>
                        <option value="">Whole project</option>
                        {items.map(i=><option key={i.id} value={i.id}>{i.itemName}</option>)}
                      </select>
                    </label>}
                    <label className={labelCls}>Source Type</label>
                    <select
                      className={inputCls}
                      value={newObs.sourceType}
                      onChange={(e) => setNewObs((o) => ({ ...o, sourceType: e.target.value }))}
                    >
                      {MS_SOURCE_TYPES.map((t) => (
                        <option key={t.value} value={t.value}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Related Supplier</label>
                    <select
                      className={inputCls}
                      value={newObs.marketScopingSupplierId}
                      onChange={(e) => setNewObs((o) => ({ ...o, marketScopingSupplierId: e.target.value }))}
                    >
                      <option value="">— Select or enter source name —</option>
                      {(study?.suppliers ?? []).map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.supplierName}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Source Name / Vendor Quoted</label>
                    <input
                      className={inputCls}
                      placeholder="e.g. Acme Tech Corp"
                      value={newObs.sourceName}
                      onChange={(e) => setNewObs((o) => ({ ...o, sourceName: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div>
                    <label className={labelCls}>Quantity *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      className={inputCls}
                      value={newObs.quantity}
                      onChange={(e) => setNewObs((o) => ({ ...o, quantity: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Quoted Unit Price (₱) *</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className={inputCls}
                      value={newObs.unitPrice}
                      onChange={(e) => setNewObs((o) => ({ ...o, unitPrice: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Shipping Cost (₱)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className={inputCls}
                      value={newObs.shippingCost}
                      onChange={(e) => setNewObs((o) => ({ ...o, shippingCost: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Installation / Other (₱)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className={inputCls}
                      value={newObs.installationCost}
                      onChange={(e) => setNewObs((o) => ({ ...o, installationCost: e.target.value }))}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-navy">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-navy"
                      checked={newObs.vatIncluded}
                      onChange={(e) =>
                        setNewObs((o) => ({
                          ...o,
                          vatIncluded: e.target.checked,
                          applyStandardVat: e.target.checked ? false : o.applyStandardVat,
                        }))
                      }
                    />
                    Quote is already VAT-inclusive (prevents double-counting)
                  </label>
                  {!newObs.vatIncluded && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        className="size-4 accent-navy"
                        checked={newObs.applyStandardVat}
                        onChange={(e) => setNewObs((o) => ({ ...o, applyStandardVat: e.target.checked }))}
                      />
                      Apply 12% Philippine VAT adjustment automatically
                    </label>
                  )}
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      className="size-4 accent-navy"
                      checked={newObs.isComparable}
                      onChange={(e) => setNewObs((o) => ({ ...o, isComparable: e.target.checked }))}
                    />
                    Comparable specifications
                  </label>
                </div>

                {!newObs.vatIncluded && !newObs.applyStandardVat && (
                  <div className="max-w-xs">
                    <label className={labelCls}>Explicit VAT Adjustment (₱)</label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      className={inputCls}
                      value={newObs.vatAdjustment}
                      onChange={(e) => setNewObs((o) => ({ ...o, vatAdjustment: e.target.value }))}
                    />
                  </div>
                )}

                {!newObs.isComparable && (
                  <div>
                    <label className={labelCls}>Non-Comparable Explanation *</label>
                    <input
                      className={inputCls}
                      placeholder="Explain specification, capacity, or scope difference..."
                      value={newObs.nonComparableReason}
                      onChange={(e) => setNewObs((o) => ({ ...o, nonComparableReason: e.target.value }))}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={labelCls}>Brand / Model</label>
                    <input
                      className={inputCls}
                      value={newObs.brandModel}
                      onChange={(e) => setNewObs((o) => ({ ...o, brandModel: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Observed / Quote Date</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={newObs.observedDate}
                      onChange={(e) => setNewObs((o) => ({ ...o, observedDate: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Lead Time (days)</label>
                    <input
                      type="number"
                      min="0"
                      className={inputCls}
                      value={newObs.deliveryLeadDays}
                      onChange={(e) => setNewObs((o) => ({ ...o, deliveryLeadDays: e.target.value }))}
                    />
                  </div>
                </div>

                {previewResult && (
                  <div className="rounded border border-info/30 bg-info/10 p-3 text-xs text-navy">
                    <strong>Normalized Preview:</strong> Total{' '}
                    <span className="font-semibold tabular-nums">{peso(previewResult.totalNormalizedPrice)}</span> · Unit{' '}
                    <span className="font-semibold tabular-nums">{peso(previewResult.normalizedUnitPrice)}</span> (VAT
                    applied: {peso(previewResult.vatAdjustmentApplied)})
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="secondary" icon={Calculator} onClick={handlePreviewPrice}>
                    Preview Normalization
                  </Button>
                  <Button size="sm" icon={Plus} disabled={saving} onClick={handleAddObservation}>
                    Add Observation
                  </Button>
                </div>
              </div>
            </LargeFormPage.Section>

            <LargeFormPage.Section title={`4C. Recorded Observations (${(study?.observations ?? []).length})`}>
              {(study?.observations ?? []).length === 0 ? (
                <p className="text-xs text-text-faint">No price observations recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {study.observations.map((obs) => (
                    <div
                      key={obs.id}
                      className={`rounded border p-3 text-xs ${
                        obs.excludedFromAnalysis || !obs.isComparable
                          ? 'border-warning/30 bg-warning/5'
                          : 'border-border-muted bg-surface'
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-navy">{obs.sourceName || obs.sourceType}</span>
                            <Badge tone="neutral">{obs.sourceType}</Badge>
                            {!obs.isComparable && <Badge tone="warning">Non-comparable</Badge>}
                            {obs.excludedFromAnalysis && <Badge tone="danger">Excluded</Badge>}
                          </div>
                          <p className="mt-1 text-text-secondary">
                            Original: {peso(obs.unitPrice)} × {obs.quantity} | VAT adj: {peso(obs.vatAmount)} | Ship:{' '}
                            {peso(obs.shippingCost)} | Install: {peso(obs.installationCost)}
                          </p>
                          <p className="mt-0.5 font-semibold text-navy tabular-nums">
                            Normalized Total: {peso(obs.totalNormalizedPrice)} ({peso(obs.normalizedUnitPrice)}/unit)
                          </p>
                          {obs.exclusionReason && (
                            <p className="mt-1 text-danger">Exclusion reason: {obs.exclusionReason}</p>
                          )}
                          {obs.nonComparableReason && (
                            <p className="mt-1 text-warning">Non-comparable: {obs.nonComparableReason}</p>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {!obs.excludedFromAnalysis ? (
                            <Button
                              size="table"
                              variant="warning"
                              icon={Ban}
                              onClick={() => setExcludingObs(obs)}
                            >
                              Exclude
                            </Button>
                          ) : (
                            <Button
                              size="table"
                              variant="secondary"
                              icon={RotateCcw}
                              onClick={() => handleRestoreObservation(obs.id)}
                            >
                              Restore
                            </Button>
                          )}
                          <Button
                            size="table"
                            variant="danger"
                            icon={Trash2}
                            onClick={() => handleDeleteObservation(obs.id)}
                          >
                            Delete
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => changeStep(3)}>
                Previous
              </Button>
              <Button onClick={() => changeStep(5)}>Next: Technical Feasibility & Matrix</Button>
            </div>
          </>
        )}

        {!isNew && step === 5 && (
          <>
            <LargeFormPage.Section
              title="5A. Technical Feasibility — Observed Market Facts"
              description="Separate objective market evidence from officer conclusions. Do not silently dilute specifications; document factual limitations clearly."
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Proposed Technical Specifications</label>
                  <textarea
                    rows={3}
                    className={inputCls}
                    value={assessment.proposedSpecs}
                    onChange={(e) => setAssessment((a) => ({ ...a, proposedSpecs: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Available Market Specifications</label>
                  <textarea
                    rows={3}
                    className={inputCls}
                    value={assessment.marketAvailableSpecs}
                    onChange={(e) => setAssessment((a) => ({ ...a, marketAvailableSpecs: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Possible Alternative Specifications</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={assessment.alternativeSpecs}
                    onChange={(e) => setAssessment((a) => ({ ...a, alternativeSpecs: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Technical Limitations & Compatibility Concerns</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={assessment.technicalLimitations}
                    onChange={(e) => setAssessment((a) => ({ ...a, technicalLimitations: e.target.value }))}
                  />
                </div>
              </div>

              <div className="mt-4">
                <p className={labelCls}>Observed Technical Risk Flags</p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {PROBLEM_FLAG_FIELDS.map((flag) => (
                    <label
                      key={flag.key}
                      className="flex cursor-pointer items-center gap-2 rounded border border-border-muted bg-sidebar/30 px-3 py-2 text-xs text-navy"
                    >
                      <input
                        type="checkbox"
                        className="size-4 accent-navy"
                        checked={Boolean(assessment[flag.key])}
                        onChange={(e) => setAssessment((a) => ({ ...a, [flag.key]: e.target.checked }))}
                      />
                      <span>{flag.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </LargeFormPage.Section>

            <LargeFormPage.Section
              title="5B. Official GPPB Res. No. 03-2025 / IRR Sec. 10.4 Results Matrix"
              description="Evaluate the 6 mandatory GPPB market scoping parameters."
            >
              <div className="space-y-3">
                {GPPB_MATRIX_FIELDS.map((field) => (
                  <div
                    key={field.key}
                    className="grid grid-cols-1 gap-3 rounded border border-border-muted bg-sidebar/30 p-3 sm:grid-cols-12"
                  >
                    <div className="sm:col-span-5">
                      <p className="text-xs font-semibold text-navy">{field.label}</p>
                      <p className="mt-0.5 text-[11px] text-text-secondary">{field.prompt}</p>
                    </div>
                    <div className="sm:col-span-3">
                      <select
                        aria-label={`${field.label} status`}
                        className={inputCls}
                        value={assessment[field.statusField]}
                        onChange={(e) => setAssessment((a) => ({ ...a, [field.statusField]: e.target.value }))}
                      >
                        {MATRIX_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-4">
                      <input
                        aria-label={`${field.label} remarks`}
                        className={inputCls}
                        placeholder="Basis / remarks..."
                        value={assessment[field.remarksField]}
                        onChange={(e) => setAssessment((a) => ({ ...a, [field.remarksField]: e.target.value }))}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </LargeFormPage.Section>

            <LargeFormPage.Section title="5C. Responsible Officer Conclusions & Recommendations">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {[
                  ['isMarketAvailable', 'Requirement available in market?'],
                  ['sufficientSuppliers', 'Sufficient potential suppliers?'],
                  ['specsFeasible', 'Proposed specifications feasible?'],
                  ['abcSupportedByEvidence', 'Proposed ABC supported by evidence?'],
                  ['deliveryOrSupplyRisksExist', 'Delivery or supply risks exist?'],
                  ['specAdjustmentsRecommended', 'Spec adjustments recommended?'],
                ].map(([key, label]) => (
                  <div key={key}>
                    <label className={labelCls}>{label}</label>
                    <select
                      className={inputCls}
                      value={assessment[key]}
                      onChange={(e) => setAssessment((a) => ({ ...a, [key]: e.target.value }))}
                    >
                      <option value="">Not yet assessed</option>
                      <option value="true">Yes</option>
                      <option value="false">No</option>
                    </select>
                  </div>
                ))}
              </div>
              <div className="mt-4 space-y-3">
                <div>
                  <label className={labelCls}>Assessment Explanation</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={assessment.conclusionExplanation}
                    onChange={(e) => setAssessment((a) => ({ ...a, conclusionExplanation: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls}>Recommended Actions / Specification Adjustments</label>
                  <textarea
                    rows={2}
                    className={inputCls}
                    value={assessment.recommendations}
                    onChange={(e) => setAssessment((a) => ({ ...a, recommendations: e.target.value }))}
                  />
                </div>
              </div>
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => changeStep(4)}>
                Previous
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" icon={Save} disabled={saving} onClick={() => saveAssessmentStep(null)}>
                  Save Assessment
                </Button>
                <Button disabled={saving} onClick={() => saveAssessmentStep(6)}>
                  Save & Next: Evidence
                </Button>
              </div>
            </div>
          </>
        )}

        {!isNew && step === 6 && (
          <>
            <LargeFormPage.Section
              title="6. Supporting Evidence & Attachments"
              description={`Accepted formats: PDF, PNG, JPEG only (max ${MAX_UPLOAD_MB} MB per file). Evidence preserved on prior BAC-reviewed revisions cannot be deleted or overwritten.`}
            >
              <div className="space-y-3 rounded border border-border-muted bg-sidebar/30 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className={labelCls}>Document Category</label>
                    <select
                      className={inputCls}
                      value={evidenceMeta.evidenceCategory}
                      onChange={(e) => setEvidenceMeta((m) => ({ ...m, evidenceCategory: e.target.value }))}
                    >
                      {MS_EVIDENCE_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Source / Issuer Name</label>
                    <input
                      className={inputCls}
                      value={evidenceMeta.sourceName}
                      onChange={(e) => setEvidenceMeta((m) => ({ ...m, sourceName: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Date Obtained</label>
                    <input
                      type="date"
                      className={inputCls}
                      value={evidenceMeta.obtainedDate}
                      onChange={(e) => setEvidenceMeta((m) => ({ ...m, obtainedDate: e.target.value }))}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Description / Notes</label>
                    <input
                      className={inputCls}
                      value={evidenceMeta.description}
                      onChange={(e) => setEvidenceMeta((m) => ({ ...m, description: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>File (PDF, PNG, JPEG — max {MAX_UPLOAD_MB} MB)</label>
                    <input
                      type="file"
                      accept={ACCEPTED_EXTENSIONS}
                      className="block w-full text-xs text-text-secondary file:mr-3 file:rounded file:border file:border-border-strong file:bg-surface file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-navy"
                      onChange={(e) => setEvidenceFile(e.target.files?.[0] ?? null)}
                    />
                  </div>
                </div>
                {uploadProgress > 0 && uploadProgress < 100 && (
                  <p className="text-xs text-info">Uploading: {uploadProgress}%</p>
                )}
                <Button size="sm" icon={Upload} disabled={saving || !evidenceFile} onClick={handleUploadEvidence}>
                  Upload Supporting Document
                </Button>
              </div>

              <div className="mt-4 space-y-2">
                {(study?.evidenceLinks ?? []).length === 0 ? (
                  <p className="text-xs text-text-faint">No supporting documents attached to this revision yet.</p>
                ) : (
                  study.evidenceLinks.map((ev) => (
                    <div
                      key={ev.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border border-border-muted bg-surface p-3 text-xs"
                    >
                      <div>
                        <p className="font-semibold text-navy">
                          {ev.document?.filename || ev.document?.label || ev.sourceName || `Evidence #${ev.id}`}
                        </p>
                        <p className="mt-0.5 text-text-secondary">
                          {ev.evidenceCategory}
                          {ev.sourceName ? ` · ${ev.sourceName}` : ''}
                          {ev.document?.sizeBytes ? ` · ${formatBytes(ev.document.sizeBytes)}` : ''}
                          {ev.preservedOnRevision ? ' · Preserved from prior revision' : ''}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        {ev.documentId && (
                          <Button
                            size="table"
                            variant="secondary"
                            icon={Download}
                            onClick={() =>
                              downloadDocument(ev.documentId, ev.document?.filename || `evidence-${ev.id}.pdf`)
                            }
                          >
                            Download
                          </Button>
                        )}
                        {!ev.preservedOnRevision && (
                          <Button
                            size="table"
                            variant="danger"
                            icon={Trash2}
                            onClick={async () => {
                              try {
                                await deleteMarketScopingEvidence(id, ev.id)
                                await reloadStudy(id)
                              } catch (err) {
                                setError(err.response?.data?.message ?? 'Could not remove evidence.')
                              }
                            }}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => changeStep(5)}>
                Previous
              </Button>
              <Button onClick={() => changeStep(7)}>Next: Risk Review & Submission</Button>
            </div>
          </>
        )}

        {!isNew && step === 7 && (
          <>
            <LargeFormPage.Section
              title="7. Risk Indicators & Submission for BAC Verification"
              description="Run deterministic rule checks and address open risk indicators before submitting to the BAC for verification."
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button size="sm" variant="secondary" icon={ShieldAlert} disabled={saving} onClick={handleEvaluateRisks}>
                  Run Deterministic Risk Check
                </Button>
                <span className="text-xs text-text-faint">
                  {(study?.risks ?? []).length} risk indicator{(study?.risks ?? []).length === 1 ? '' : 's'} recorded
                </span>
              </div>

              {(study?.risks ?? []).length > 0 && (
                <div className="mt-4 space-y-2">
                  {study.risks.map((risk) => (
                    <div key={risk.id} className="rounded border border-border-muted bg-sidebar/30 p-3 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge tone={risk.severity === 'high' ? 'danger' : risk.severity === 'medium' ? 'warning' : 'info'} dot>
                            {risk.severity}
                          </Badge>
                          <span className="font-semibold text-navy">{risk.title}</span>
                          <Badge tone="neutral">{risk.source}</Badge>
                        </div>
                        <div className="flex items-center gap-2">
                          <label className="flex items-center gap-1.5 text-navy">
                            <input
                              type="checkbox"
                              checked={Boolean(risk.acknowledgedByUser)}
                              onChange={async (e) => {
                                await updateRisk(id, risk.id, { acknowledgedByUser: e.target.checked })
                                await reloadStudy(id)
                              }}
                            />
                            Acknowledged
                          </label>
                          {risk.source === 'manual' && (
                            <Button
                              size="table"
                              variant="danger"
                              icon={Trash2}
                              onClick={async () => {
                                await deleteRisk(id, risk.id)
                                await reloadStudy(id)
                              }}
                            >
                              Delete
                            </Button>
                          )}
                        </div>
                      </div>
                      {risk.explanation && <p className="mt-1.5 text-text-secondary">{risk.explanation}</p>}
                      {risk.suggestedAction && <p className="mt-1 text-text-faint">Action: {risk.suggestedAction}</p>}
                    </div>
                  ))}
                </div>
              )}

              <div className="mt-4 rounded border border-border-muted bg-surface p-4 space-y-3">
                <h3 className="text-xs font-semibold text-navy uppercase">Add Manual Procurement Risk</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Risk Title *</label>
                    <input
                      className={inputCls}
                      value={newRisk.title}
                      onChange={(e) => setNewRisk((r) => ({ ...r, title: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Severity</label>
                    <select
                      className={inputCls}
                      value={newRisk.severity}
                      onChange={(e) => setNewRisk((r) => ({ ...r, severity: e.target.value }))}
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Explanation</label>
                    <input
                      className={inputCls}
                      value={newRisk.explanation}
                      onChange={(e) => setNewRisk((r) => ({ ...r, explanation: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Suggested Mitigation Action</label>
                    <input
                      className={inputCls}
                      value={newRisk.suggestedAction}
                      onChange={(e) => setNewRisk((r) => ({ ...r, suggestedAction: e.target.value }))}
                    />
                  </div>
                </div>
                <Button size="sm" variant="secondary" icon={Plus} disabled={saving} onClick={handleAddManualRisk}>
                  Add Manual Risk
                </Button>
              </div>
            </LargeFormPage.Section>

            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="secondary" onClick={() => changeStep(6)}>
                Previous
              </Button>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => navigate(`/market-scoping/${id}`)}>
                  View Study Details
                </Button>
                {canSubmitStudy && (
                  <Button icon={Send} disabled={saving} onClick={() => setSubmitModalOpen(true)}>
                    Submit for BAC Verification
                  </Button>
                )}
              </div>
            </div>
          </>
        )}
      </LargeFormPage>

      {excludingObs && (
        <ReasonModal
          title="Exclude Price Observation"
          consequence={`Excluding "${excludingObs.sourceName || excludingObs.sourceType}" preserves it in the audit trail while removing it from normalized min/median/max/average statistics.`}
          reasonLabel="Exclusion Reason"
          reasonPlaceholder="Explain why this quotation or benchmark should be excluded (e.g., wrong capacity, expired quote)..."
          confirmLabel="Exclude Observation"
          danger
          busy={saving}
          onClose={() => setExcludingObs(null)}
          onConfirm={async (reason) => {
            setSaving(true)
            try {
              await excludeObservation(id, excludingObs.id, reason)
              setExcludingObs(null)
              await reloadStudy(id)
              setNotice('Price observation excluded with audit reason.')
            } catch (err) {
              setError(err.response?.data?.message ?? 'Could not exclude observation.')
            } finally {
              setSaving(false)
            }
          }}
        />
      )}

      {submitModalOpen && (
        <ReasonModal
          title="Submit Market Scoping for BAC Verification"
          consequence={`Once submitted, ${study?.referenceNo} locks against ordinary editing until the BAC Secretariat or Chairperson either verifies it or returns it for revision.`}
          reasonLabel="Submission Remarks"
          reasonPlaceholder="Summarize key market research findings or note any market limitations..."
          confirmLabel="Submit for Verification"
          requireReason={false}
          busy={saving}
          onClose={() => setSubmitModalOpen(false)}
          onConfirm={async (remarks) => {
            setSaving(true)
            try {
              await submitMarketScoping(id, remarks ?? '')
              setSubmitModalOpen(false)
              navigate(`/market-scoping/${id}`)
            } catch (err) {
              setError(err.response?.data?.message ?? 'Could not submit study for BAC verification.')
              setSubmitModalOpen(false)
            } finally {
              setSaving(false)
            }
          }}
        />
      )}
    </DashboardPage>
  )
}
