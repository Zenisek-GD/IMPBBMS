import { Fragment, useEffect, useMemo, useState, useCallback } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { Plus, Building2, Users, ChevronDown, ChevronRight, GitBranch } from 'lucide-react'
import * as departmentsApi from '../../api/departments'
import { DEPARTMENT_TYPES, UNIT_TYPES, departmentTypeLabel } from '../../api/departments'
import DashboardPage from '../../components/ui/DashboardPage'
import PageHeader from '../../components/ui/PageHeader'
import Card from '../../components/ui/Card'
import StatCard from '../../components/ui/StatCard'
import Badge from '../../components/ui/Badge'
import Button from '../../components/ui/Button'
import Modal from '../../components/ui/Modal'
import FormField from '../../components/ui/FormField'
import Pagination from '../../components/ui/Pagination'
import TableToolbar from '../../components/ui/TableToolbar'
import SortableTh, { Th } from '../../components/ui/SortableTh'
import { useTableControls } from '../../components/ui/useTableControls'

const departmentSchema = z
  .object({
    name: z.string().trim().min(1, 'Department or division name is required'),
    code: z
      .string()
      .trim()
      .min(2, 'Code must be at least 2 characters')
      .max(12, 'Code must be 12 characters or fewer')
      .regex(/^[A-Za-z0-9-]+$/, 'Letters, numbers, and hyphens only'),
    type: z.enum(['endUser', 'committee', 'support', 'executive']),
    unitType: z.enum(['department', 'division']).default('department'),
    parentDepartmentId: z
      .union([z.string(), z.number()])
      .optional()
      .transform((value) => (value === '' || value === undefined || value === null ? null : Number(value))),
    // The select submits '' for "none designated". Normalised to null here rather
    // than at the API, so the server never has to guess what an empty string means
    // on a foreign key.
    headUserId: z
      .union([z.string(), z.number()])
      .optional()
      .transform((value) => (value === '' || value === undefined || value === null ? null : Number(value))),
  })
  .superRefine((values, ctx) => {
    if (values.unitType === 'division' && !values.parentDepartmentId) {
      ctx.addIssue({
        code: 'custom',
        path: ['parentDepartmentId'],
        message: 'Select the active top-level parent department for this division.',
      })
    }
  })

const TYPE_TONES = {
  endUser: 'info',
  committee: 'warning',
  support: 'neutral',
  executive: 'success',
}

function DepartmentFormModal({
  title,
  defaultValues,
  members = [],
  parentCandidates = [],
  lockUnitTypeReason = '',
  onSubmit,
  onClose,
}) {
  const [serverError, setServerError] = useState('')
  const {
    control,
    register,
    setValue,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(departmentSchema),
    defaultValues: {
      unitType: 'department',
      parentDepartmentId: '',
      headUserId: '',
      ...defaultValues,
    },
    mode: 'onBlur',
  })

  const watchedUnitType = useWatch({ control, name: 'unitType' })

  const submit = async (values) => {
    setServerError('')
    try {
      const normalized = {
        ...values,
        parentDepartmentId: values.unitType === 'division' ? values.parentDepartmentId : null,
      }
      await onSubmit(normalized)
      onClose()
    } catch (err) {
      setServerError(err.response?.data?.message ?? 'Something went wrong.')
    }
  }

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={handleSubmit(submit)} noValidate className="flex flex-col gap-4">
        <FormField
          label={watchedUnitType === 'division' ? 'Division name' : 'Department name'}
          error={errors.name?.message}
          registration={register('name')}
        />
        <FormField
          label="Code"
          error={errors.code?.message}
          registration={register('code')}
          placeholder={watchedUnitType === 'division' ? 'e.g. ENGR-RB' : 'e.g. ENGR'}
        />

        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label
              htmlFor="dept-unit-type"
              className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary"
            >
              Unit Level
            </label>
            <select
              id="dept-unit-type"
              disabled={Boolean(lockUnitTypeReason)}
              className="w-full rounded border border-border-muted px-3 py-2 text-sm text-navy focus:border-navy focus:outline-none disabled:bg-sidebar disabled:text-text-faint"
              {...register('unitType', {
                onChange: (event) => {
                  if (event.target.value !== 'division') {
                    setValue('parentDepartmentId', '', { shouldValidate: true })
                  }
                },
              })}
            >
              {UNIT_TYPES.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
            {lockUnitTypeReason && <p className="mt-1 text-xs text-text-faint">{lockUnitTypeReason}</p>}
          </div>

          <div>
            <label
              htmlFor="dept-type"
              className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary"
            >
              Classification
            </label>
            <select
              id="dept-type"
              className="w-full rounded border border-border-muted px-3 py-2 text-sm text-navy focus:border-navy focus:outline-none"
              {...register('type')}
            >
              {DEPARTMENT_TYPES.map((type) => (
                <option key={type.key} value={type.key}>
                  {type.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {watchedUnitType === 'division' && (
          <div>
            <label
              htmlFor="dept-parent"
              className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary"
            >
              Parent Department
            </label>
            <select
              id="dept-parent"
              className={`w-full rounded border px-4 py-2 text-sm text-navy focus:outline-none ${
                errors.parentDepartmentId ? 'border-danger' : 'border-border-muted focus:border-navy'
              }`}
              {...register('parentDepartmentId')}
            >
              <option value="">Select parent department…</option>
              {parentCandidates.map((parent) => (
                <option key={parent.id} value={parent.id}>
                  {parent.code} — {parent.name}
                </option>
              ))}
            </select>
            {errors.parentDepartmentId && (
              <p className="mt-1 text-xs text-danger">{errors.parentDepartmentId.message}</p>
            )}
            <p className="mt-1 text-xs text-text-faint">
              Enacted appropriations stay on the parent department; this division receives budget slices under it.
            </p>
          </div>
        )}

        {/* ── Head of Office ────────────────────────────────────────────────
            Step 15 of the municipal process: a requisition is prepared by staff
            and endorsed by the head of the office it comes from. The server
            decides endorsement from this designation, and refuses a requester
            who tries to endorse their own request — so an office with no head
            has requisitions that nobody can move on. */}
        <div>
          <label
            htmlFor="dept-head"
            className="mb-1 block text-xs font-medium tracking-[0.02em] text-text-secondary"
          >
            {watchedUnitType === 'division' ? 'Division Supervisor / OIC (optional)' : 'Head of Office'}
          </label>
          <select
            id="dept-head"
            className="w-full rounded border border-border-muted px-4 py-2 text-sm text-navy focus:border-navy focus:outline-none"
            {...register('headUserId')}
          >
            <option value="">— none designated —</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name} ({member.roleName ?? 'staff'})
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-text-faint">
            {watchedUnitType === 'division'
              ? 'If unset, the parent Department Head automatically endorses this division’s requisitions.'
              : 'Endorses the requisitions this office and its divisions raise. Must not be the requester.'}
          </p>
        </div>

        {serverError && (
          <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-3 py-2 text-sm text-danger">
            {serverError}
          </p>
        )}

        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button className="w-full sm:w-auto" variant="secondary" onClick={onClose}>
            CANCEL
          </Button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="min-h-11 w-full rounded-sm bg-accent px-4 py-2 text-center text-[11px] font-medium tracking-[0.03em] text-accent-fg disabled:opacity-60 sm:w-auto"
          >
            {isSubmitting ? 'SAVING...' : watchedUnitType === 'division' ? 'SAVE DIVISION' : 'SAVE DEPARTMENT'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export default function AdminDepartments() {
  const [departments, setDepartments] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const [expandedIds, setExpandedIds] = useState(() => new Set())
  const [actionError, setActionError] = useState('')

  const [refreshToken, setRefreshToken] = useState(0)
  const load = useCallback(() => setRefreshToken((token) => token + 1), [])

  // Fetched whole; search and filtering happen in the browser so they can be
  // combined with a column sort and cost no round trip. That also means this
  // runs on mount and after an edit, never on a keystroke — so the debounce
  // that used to guard it is gone.
  //
  // State is set only from the promise callbacks, never synchronously in the
  // effect body, which would cascade renders.
  useEffect(() => {
    let cancelled = false
    departmentsApi
      .fetchDepartments()
      .then((data) => {
        if (cancelled) return
        setDepartments(data)
        setLoading(false)
      })
      .catch(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [refreshToken])

  const toggleStatus = async (department) => {
    setActionError('')
    const next = department.status === 'active' ? 'inactive' : 'active'
    try {
      await departmentsApi.updateDepartment(department.id, { status: next })
      load()
    } catch (err) {
      // Most common case: the office still has active staff attached.
      setActionError(err.response?.data?.message ?? 'Could not update that department.')
    }
  }

  const activeCount = departments.filter((d) => d.status === 'active').length
  const staffed = departments.reduce((total, d) => total + d.userCount, 0)
  const topLevelDepartments = useMemo(() => departments.filter((d) => d.unitType !== 'division'), [departments])
  const divisionsByParentId = useMemo(() => {
    const map = new Map()
    for (const unit of departments) {
      if (unit.unitType === 'division' && unit.parentDepartmentId != null) {
        const pid = Number(unit.parentDepartmentId)
        if (!map.has(pid)) map.set(pid, [])
        map.get(pid).push(unit)
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => String(a.code).localeCompare(String(b.code)))
    }
    return map
  }, [departments])

  const parentRows = useMemo(
    () =>
      topLevelDepartments.map((parent) => {
        const children = divisionsByParentId.get(Number(parent.id)) ?? []
        return {
          ...parent,
          children,
          _childSearchBlob: children.map((c) => `${c.code} ${c.name}`).join(' '),
        }
      }),
    [topLevelDepartments, divisionsByParentId]
  )

  const toggleExpand = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const table = useTableControls(parentRows, {
    searchKeys: ['code', 'name', 'typeLabel', '_childSearchBlob'],
    filters: [
      {
        key: 'type',
        label: 'All classifications',
        options: DEPARTMENT_TYPES.map((type) => ({ value: type.key, label: type.label })),
      },
      { key: 'status', label: 'All statuses' },
    ],
    accessors: {
      userCount: (row) => Number(row.userCount ?? 0),
      type: (row) => departmentTypeLabel(row.type),
    },
    initialSort: { key: 'code', direction: 'asc' },
  })
  const { pageRows, paginationProps } = table
  const searchActive = Boolean(table.toolbarProps.search?.trim())

  return (
    <DashboardPage>
      <PageHeader
        title="Departments & Units"
        subtitle="Top-level municipal offices and sub-divisions that raise requisitions, certify funds, or sit on committees."
        actions={
          <Button icon={Plus} onClick={() => setCreating(true)}>
            NEW UNIT
          </Button>
        }
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="Departments & Divisions"
          value={`${topLevelDepartments.length} (${departments.length - topLevelDepartments.length} div.)`}
          icon={Building2}
        />
        <StatCard label="Active Units" value={activeCount} icon={Building2} tone="success" />
        <StatCard label="Assigned Users" value={staffed} icon={Users} />
      </div>

      <Card bodyClassName="p-4">
        <TableToolbar {...table.toolbarProps} searchPlaceholder="Search department or division name or code…" />
      </Card>

      {actionError && (
        <p role="alert" className="rounded border border-danger/20 bg-danger/10 px-4 py-3 text-sm text-danger">
          {actionError}
        </p>
      )}

      <Card bodyClassName="">
        {loading ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">Loading departments...</p>
        ) : table.rows.length === 0 ? (
          <p className="px-4 py-8 text-center text-[13px] text-text-faint">
            {table.totalBeforeFilters === 0
              ? 'No departments recorded yet.'
              : 'No departments or divisions match your search or filters.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-sidebar">
                <tr>
                  <SortableTh {...table.sortProps('code')}>Code</SortableTh>
                  <SortableTh {...table.sortProps('name')}>Department / Division</SortableTh>
                  <SortableTh {...table.sortProps('type')}>Classification</SortableTh>
                  <SortableTh {...table.sortProps('userCount')}>Users</SortableTh>
                  <SortableTh {...table.sortProps('status')}>Status</SortableTh>
                  <Th>Actions</Th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((row) => {
                  const children = row.children ?? []
                  const hasChildren = children.length > 0
                  const isExpanded = searchActive || expandedIds.has(row.id)
                  return (
                    <Fragment key={row.id}>
                      <tr className="border-t border-border-muted">
                        <td className="px-4 py-3 font-mono text-xs text-navy">
                          <div className="flex items-center gap-1.5">
                            {hasChildren ? (
                              <button
                                type="button"
                                onClick={() => toggleExpand(row.id)}
                                aria-expanded={isExpanded}
                                aria-label={isExpanded ? `Collapse divisions under ${row.name}` : `Expand divisions under ${row.name}`}
                                className="inline-flex h-6 w-6 items-center justify-center rounded border border-border-muted bg-surface text-navy hover:bg-sidebar"
                              >
                                {isExpanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                              </button>
                            ) : (
                              <span className="inline-block w-6" />
                            )}
                            <span>{row.code}</span>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-[13px] text-navy">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-medium">{row.name}</span>
                            {hasChildren && (
                              <Badge tone="neutral">
                                {children.length} {children.length === 1 ? 'division' : 'divisions'}
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <Badge tone={TYPE_TONES[row.type]}>{departmentTypeLabel(row.type)}</Badge>
                        </td>
                        <td className="px-4 py-3 text-[13px] text-text-secondary">{row.userCount}</td>
                        <td className="px-4 py-3">
                          <Badge tone={row.status === 'active' ? 'success' : 'neutral'}>{row.status}</Badge>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex w-max flex-wrap gap-2">
                            <Button
                              size="table"
                              variant="secondary"
                              onClick={() => setEditing(row)}
                            >
                              Edit
                            </Button>
                            <Button
                              size="table"
                              variant={row.status === 'active' ? 'danger' : 'success'}
                              onClick={() => toggleStatus(row)}
                            >
                              {row.status === 'active' ? 'Deactivate' : 'Reactivate'}
                            </Button>
                          </div>
                        </td>
                      </tr>

                      {hasChildren && isExpanded && children.map((child) => (
                        <tr key={child.id} className="border-t border-border-muted/60 bg-sidebar/35">
                          <td className="py-2.5 pl-12 pr-4 font-mono text-xs text-text-secondary">
                            <span className="inline-flex items-center gap-1.5">
                              <GitBranch size={12} className="text-text-faint" />
                              {child.code}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-[13px] text-navy">
                            <div className="flex flex-wrap items-center gap-2">
                              <span>{child.name}</span>
                              <Badge tone="info">Division</Badge>
                            </div>
                          </td>
                          <td className="px-4 py-2.5">
                            <Badge tone={TYPE_TONES[child.type]}>{departmentTypeLabel(child.type)}</Badge>
                          </td>
                          <td className="px-4 py-2.5 text-[13px] text-text-secondary">{child.userCount}</td>
                          <td className="px-4 py-2.5">
                            <Badge tone={child.status === 'active' ? 'success' : 'neutral'}>{child.status}</Badge>
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="flex w-max flex-wrap gap-2">
                              <Button
                                size="table"
                                variant="secondary"
                                onClick={() => setEditing(child)}
                              >
                                Edit
                              </Button>
                              <Button
                                size="table"
                                variant={child.status === 'active' ? 'danger' : 'success'}
                                onClick={() => toggleStatus(child)}
                              >
                                {child.status === 'active' ? 'Deactivate' : 'Reactivate'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination {...paginationProps} label="departments" />
      </Card>

      {creating && (
        <DepartmentFormModal
          title="New department or division"
          defaultValues={{ name: '', code: '', type: 'endUser', unitType: 'department', parentDepartmentId: '' }}
          parentCandidates={topLevelDepartments.filter((d) => d.status === 'active')}
          onClose={() => setCreating(false)}
          onSubmit={async (values) => {
            await departmentsApi.createDepartment(values)
            if (values.unitType === 'division' && values.parentDepartmentId) {
              setExpandedIds((prev) => new Set([...prev, Number(values.parentDepartmentId)]))
            }
            load()
          }}
        />
      )}

      {editing && (
        <DepartmentFormModal
          title={`Edit ${editing.name}`}
          defaultValues={{
            name: editing.name,
            code: editing.code,
            type: editing.type,
            unitType: editing.unitType ?? 'department',
            parentDepartmentId: editing.parentDepartmentId ?? '',
            headUserId: editing.headUserId ?? '',
          }}
          members={editing.members ?? []}
          parentCandidates={topLevelDepartments.filter(
            (d) => d.status === 'active' && Number(d.id) !== Number(editing.id)
          )}
          lockUnitTypeReason={
            Number(editing.divisionsCount ?? 0) > 0
              ? 'This department has active/linked divisions and cannot become a division.'
              : ''
          }
          onClose={() => setEditing(null)}
          onSubmit={async (values) => {
            await departmentsApi.updateDepartment(editing.id, values)
            if (values.unitType === 'division' && values.parentDepartmentId) {
              setExpandedIds((prev) => new Set([...prev, Number(values.parentDepartmentId)]))
            }
            load()
          }}
        />
      )}
    </DashboardPage>
  )
}
