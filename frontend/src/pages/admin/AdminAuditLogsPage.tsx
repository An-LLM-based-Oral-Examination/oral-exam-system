import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, Eye, FileText, SlidersHorizontal, UserRound } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { RoleAvatar } from '@/components/examination-officer/PortalVipPrimitives'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { ListPagination } from '@/components/common/ListPagination'
import { LoadingState } from '@/components/common/LoadingState'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { useUrlQueryState } from '@/hooks/useUrlQueryState'
import { extractProblemDetails, type NormalizedProblem } from '@/lib/problemDetails'
import { scheduleUi } from '@/lib/scheduleUi'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import {
  adminService,
  DEFAULT_ADMIN_PAGE_SIZE,
  type AdminUserItem,
  type AuditLogItem,
} from '@/services/admin.service'
import {
  AUDIT_ACTION_PRESETS,
  AUDIT_ENTITY_PRESETS,
  getAuditActionLabel,
  getAuditEntityLabel,
} from '@/pages/admin/adminConstants'
import {
  buildAuditDiffSummary,
  summarizeAuditDiff,
  type AuditDiffChangeKind,
} from '@/pages/admin/auditLogDiff'
import { AdminPageHeader } from '@/pages/admin/components/AdminPageHeader'
import { AdminStateBanner } from '@/pages/admin/components/AdminStateBanner'
import { adminUi } from '@/pages/admin/components/adminUi'

function formatDateTime(raw: string): string {
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleString('vi-VN')
}

function getActionBadgeClass(action: string): string {
  const upper = action.toUpperCase()
  if (
    upper.includes('CREATED') ||
    upper.includes('CREATE') ||
    upper.includes('IMPORTED') ||
    upper.includes('DISPATCHED')
  ) {
    return adminUi.badgeSuccess
  }
  if (upper.includes('DELETED') || upper.includes('DELETE') || upper.includes('RESET')) {
    return adminUi.badgeDanger
  }
  if (upper === 'USER_ROLE_CHANGED') {
    return 'inline-flex items-center gap-1 rounded-full border border-purple-300 bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-800'
  }
  if (upper === 'USER_STATUS_CHANGED' || upper === 'SYSTEM_CONFIG_UPDATED') {
    return adminUi.badgeWarning
  }
  return adminUi.badgeInfo
}

const CHANGE_BADGE_META: Record<AuditDiffChangeKind, { label: string; className: string }> = {
  added: {
    label: 'Thêm mới',
    className: adminUi.badgeSuccess,
  },
  changed: {
    label: 'Thay đổi',
    className: adminUi.badgeWarning,
  },
  removed: {
    label: 'Đã xóa',
    className: adminUi.badgeDanger,
  },
  unchanged: {
    label: 'Không đổi',
    className: adminUi.badgeNeutral,
  },
}

export function AdminAuditLogsPage() {
  const { getString, getPage, setParams, resetParams } = useUrlQueryState({
    entity: '',
    action: '',
    userId: '',
    page: 1,
  })

  const entityFilter = getString('entity')
  const actionFilter = getString('action')
  const userIdFilter = getString('userId')
  const page = getPage('page', 1)

  const [logs, setLogs] = useState<AuditLogItem[]>([])
  const [totalCount, setTotalCount] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [loading, setLoading] = useState(true)
  const [problem, setProblem] = useState<NormalizedProblem | null>(null)
  const requestIdRef = useRef(0)

  // Custom exact inputs synced with URL filters
  const [customEntity, setCustomEntity] = useState(entityFilter)
  const [customAction, setCustomAction] = useState(actionFilter)
  const [showAdvancedCodes, setShowAdvancedCodes] = useState(() =>
    Boolean(
      (entityFilter && !AUDIT_ENTITY_PRESETS.some((item) => item.value === entityFilter)) ||
        (actionFilter && !AUDIT_ACTION_PRESETS.some((item) => item.value === actionFilter)),
    ),
  )

  useEffect(() => {
    return scheduleUi(() => {
      setCustomEntity(entityFilter)
    })
  }, [entityFilter])

  useEffect(() => {
    return scheduleUi(() => {
      setCustomAction(actionFilter)
    })
  }, [actionFilter])

  // Actor options for userId FilterDropMenu
  const [actors, setActors] = useState<AdminUserItem[]>([])
  const [actorsLoading, setActorsLoading] = useState(false)
  const [actorsError, setActorsError] = useState(false)
  const [actorsTruncated, setActorsTruncated] = useState(false)
  const actorsRequestRef = useRef(0)

  // Diff modal
  const [selectedLog, setSelectedLog] = useState<AuditLogItem | null>(null)
  const [showRawPayload, setShowRawPayload] = useState(false)

  const loadActors = useCallback(async () => {
    const MAX_ACTOR_PAGES = 10
    const requestId = ++actorsRequestRef.current
    setActorsLoading(true)
    setActorsError(false)
    setActorsTruncated(false)
    try {
      const firstPage = await adminService.getUsers({ page: 1, pageSize: 100 })
      if (requestId !== actorsRequestRef.current) return

      const totalPages = Math.max(1, firstPage.totalPages ?? 1)
      const pagesToFetch = Math.min(totalPages, MAX_ACTOR_PAGES)
      const extraPages =
        pagesToFetch > 1
          ? await Promise.all(
              Array.from({ length: pagesToFetch - 1 }, (_, index) =>
                adminService.getUsers({ page: index + 2, pageSize: 100 }),
              ),
            )
          : []
      if (requestId !== actorsRequestRef.current) return

      const dedupedById = new Map<string, AdminUserItem>()
      for (const pageData of [firstPage, ...extraPages]) {
        for (const actor of pageData.items ?? []) {
          if (!dedupedById.has(actor.id)) {
            dedupedById.set(actor.id, actor)
          }
        }
      }
      setActors(Array.from(dedupedById.values()))
      setActorsTruncated(totalPages > MAX_ACTOR_PAGES)
    } catch {
      if (requestId !== actorsRequestRef.current) return
      setActors([])
      setActorsError(true)
    } finally {
      if (requestId === actorsRequestRef.current) {
        setActorsLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadActors()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      actorsRequestRef.current += 1
    }
  }, [loadActors])

  const loadLogs = useCallback(async () => {
    const requestId = ++requestIdRef.current
    setLoading(true)
    setProblem(null)
    try {
      const result = await adminService.getAuditLogs({
        entityName: entityFilter || undefined,
        action: actionFilter || undefined,
        userId: userIdFilter || undefined,
        page,
        pageSize: DEFAULT_ADMIN_PAGE_SIZE,
      })
      if (requestId !== requestIdRef.current) return
      setLogs(result.items ?? [])
      setTotalCount(result.totalCount ?? 0)
      setTotalPages(result.totalPages ?? 0)
    } catch (err: unknown) {
      if (requestId !== requestIdRef.current) return
      setProblem(extractProblemDetails(err, 'Không thể tải nhật ký kiểm toán.'))
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [actionFilter, entityFilter, page, userIdFilter])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadLogs()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      requestIdRef.current += 1
    }
  }, [loadLogs])

  const actorOptions: FilterDropMenuOption[] = useMemo(() => {
    const hasCustomActor =
      Boolean(userIdFilter) && !actors.some((actor) => actor.id === userIdFilter)
    return [
      {
        value: '',
        label: actorsLoading
          ? 'Đang tải danh sách…'
          : actorsError
            ? 'Tất cả người thực hiện (không tải được danh bạ)'
            : actorsTruncated
              ? 'Tất cả người thực hiện (tối đa 1.000 người)'
              : 'Tất cả người thực hiện',
      },
      ...actors.map((actor) => ({
        value: actor.id,
        label: `${actor.fullName} (${actor.email})`,
      })),
      ...(hasCustomActor
        ? [{ value: userIdFilter, label: `ID: ${userIdFilter} (tùy chỉnh)` }]
        : []),
    ]
  }, [actors, actorsError, actorsLoading, actorsTruncated, userIdFilter])

  const entityMenuOptions: FilterDropMenuOption[] = useMemo(() => {
    const hasCustom =
      Boolean(entityFilter) && !AUDIT_ENTITY_PRESETS.some((item) => item.value === entityFilter)
    return [
      ...AUDIT_ENTITY_PRESETS,
      ...(hasCustom ? [{ value: entityFilter, label: `${entityFilter} (tùy chỉnh)` }] : []),
    ]
  }, [entityFilter])

  const actionMenuOptions: FilterDropMenuOption[] = useMemo(() => {
    const hasCustom =
      Boolean(actionFilter) && !AUDIT_ACTION_PRESETS.some((item) => item.value === actionFilter)
    return [
      ...AUDIT_ACTION_PRESETS,
      ...(hasCustom ? [{ value: actionFilter, label: `${actionFilter} (tùy chỉnh)` }] : []),
    ]
  }, [actionFilter])

  const hasActiveFilters = Boolean(entityFilter || actionFilter || userIdFilter)

  const activeDiff = useMemo(
    () =>
      selectedLog
        ? buildAuditDiffSummary(selectedLog.oldValues, selectedLog.newValues)
        : null,
    [selectedLog],
  )

  return (
    <div className={ds.page}>
      <AdminPageHeader
        icon={FileText}
        title="Nhật ký kiểm toán hệ thống"
        count={totalCount}
        description="Tra cứu lịch sử thay đổi dữ liệu và đối chiếu Trước / Sau."
        actions={
          <RefreshButton
            onClick={() => {
              void loadLogs()
              if (actorsError) {
                void loadActors()
              }
            }}
            busy={loading}
          />
        }
      />

      <AdminStateBanner
        problem={problem}
        onRetry={problem ? () => void loadLogs() : undefined}
        onDismiss={() => setProblem(null)}
      />

      <section className={adminUi.card}>
        {/* Filter Bar */}
        <div className="space-y-3 border-b-[1.5px] border-[#649ACE] bg-[#EDF6FC] p-4 sm:p-5">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
            <div className="grid flex-1 gap-2.5 sm:grid-cols-3">
              <FilterDropMenu
                label="Thực thể"
                value={entityFilter}
                options={entityMenuOptions}
                onChange={(nextEntity) => {
                  setCustomEntity(nextEntity)
                  setParams({ entity: nextEntity })
                }}
                wrapOptions
                buttonClassName={adminUi.filterButton}
              />

              <FilterDropMenu
                label="Hành động"
                value={actionFilter}
                options={actionMenuOptions}
                onChange={(nextAction) => {
                  setCustomAction(nextAction)
                  setParams({ action: nextAction })
                }}
                wrapOptions
                buttonClassName={adminUi.filterButton}
              />

              <FilterDropMenu
                label="Người thực hiện"
                value={userIdFilter}
                options={actorOptions}
                onChange={(nextUserId) => setParams({ userId: nextUserId })}
                wrapOptions
                buttonClassName={adminUi.filterButton}
              />
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                aria-expanded={showAdvancedCodes}
                aria-controls="audit-advanced-code-filters"
                onClick={() => setShowAdvancedCodes((prev) => !prev)}
                className={cn(
                  adminUi.btnSubtle,
                  'shrink-0',
                  showAdvancedCodes && 'border-[#1C4D8D] bg-[#E4F3FC] text-[#0F2854]',
                )}
              >
                <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                <span>Lọc mã</span>
                <ChevronDown
                  className={cn(
                    'size-3.5 transition-transform duration-200 motion-reduce:transition-none',
                    showAdvancedCodes && 'rotate-180',
                  )}
                  aria-hidden="true"
                />
              </button>
              {hasActiveFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    setCustomEntity('')
                    setCustomAction('')
                    resetParams(['entity', 'action', 'userId', 'page'])
                  }}
                  className={cn(adminUi.btnSubtle, 'shrink-0')}
                >
                  Xóa bộ lọc
                </button>
              ) : null}
            </div>
          </div>

          {actorsError ? (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400 bg-amber-50 px-3.5 py-2.5 text-xs font-medium text-amber-900"
            >
              <span>Không tải được danh sách người thực hiện để lọc nhanh; nhật ký kiểm toán vẫn hiển thị bình thường.</span>
              <button
                type="button"
                onClick={() => void loadActors()}
                disabled={actorsLoading}
                className="inline-flex min-h-11 items-center rounded-lg px-2 font-semibold text-[#1C4D8D] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50"
              >
                Tải lại danh bạ
              </button>
            </div>
          ) : null}

          {showAdvancedCodes ? (
            <form
              id="audit-advanced-code-filters"
              onSubmit={(event) => {
                event.preventDefault()
                setParams({
                  entity: customEntity.trim(),
                  action: customAction.trim().toUpperCase(),
                })
              }}
              className="flex flex-col gap-2 border-t border-[#A8CBE8] pt-3 sm:flex-row sm:items-center"
            >
              <input
                aria-label="Nhập chính xác mã thực thể"
                type="text"
                value={customEntity}
                onChange={(event) => setCustomEntity(event.target.value)}
                placeholder="Mã thực thể (vd: users)"
                className={cn(adminUi.input, 'flex-1 font-mono placeholder:font-sans')}
              />
              <input
                aria-label="Nhập chính xác mã hành động"
                type="text"
                value={customAction}
                onChange={(event) => setCustomAction(event.target.value)}
                placeholder="Mã hành động (vd: USER_CREATED)"
                className={cn(
                  adminUi.input,
                  'flex-1 font-mono uppercase placeholder:font-sans placeholder:normal-case',
                )}
              />
              <button type="submit" className={cn(adminUi.btnPrimary, 'shrink-0')}>
                Áp dụng
              </button>
            </form>
          ) : null}
        </div>

        {loading ? (
          <LoadingState label="Đang tải nhật ký kiểm toán…" className="min-h-56" />
        ) : problem && logs.length === 0 ? null : logs.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={FileText}
              title={
                hasActiveFilters
                  ? 'Không tìm thấy bản ghi kiểm toán phù hợp'
                  : 'Chưa có nhật ký kiểm toán'
              }
              description={
                hasActiveFilters
                  ? 'Bộ lọc đối tượng và hành động so khớp chính xác theo mã.'
                  : 'Mọi thay đổi tài khoản, học kỳ, cấu hình và thông báo sẽ được ghi nhận tại đây.'
              }
              action={
                hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomEntity('')
                      setCustomAction('')
                      resetParams(['entity', 'action', 'userId', 'page'])
                    }}
                    className={adminUi.btnSecondary}
                  >
                    Xóa bộ lọc
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div
            key={`${entityFilter}-${actionFilter}-${userIdFilter}-${page}`}
          >
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className={cn(adminUi.table, 'min-w-[840px]')}>
                <thead className={adminUi.thead}>
                  <tr>
                    <th className="px-3 py-3 whitespace-nowrap">Thời điểm</th>
                    <th className="px-2.5 py-3">Người thực hiện</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">Hành động</th>
                    <th className="px-2.5 py-3 whitespace-nowrap">Thực thể</th>
                    <th className="px-2.5 py-3">Tóm tắt thay đổi</th>
                    <th className="px-3 py-3 text-right whitespace-nowrap">Chi tiết</th>
                  </tr>
                </thead>
                <tbody className={adminUi.tbody}>
                  {logs.map((log) => (
                    <tr
                      key={log.id}
                      onClick={(event) => {
                        if (shouldIgnoreRowClick(event)) return
                        setSelectedLog(log)
                        setShowRawPayload(false)
                      }}
                      className={cn(adminUi.tr, 'cursor-pointer')}
                    >
                      <td className="px-3 py-3 text-xs font-medium whitespace-nowrap text-[#1E3A5F] tabular-nums">
                        {formatDateTime(log.createdAt)}
                      </td>
                      <td className="max-w-[205px] px-2.5 py-3">
                        <div className="flex items-center gap-2">
                          <RoleAvatar fullName={log.userFullName || 'Hệ thống'} size="sm" />
                          <div className="min-w-0">
                            <p className="text-sm leading-snug font-semibold text-[#0F2854]">
                              {log.userFullName || 'Hệ thống'}
                            </p>
                            <p className="mt-0.5 break-all text-xs text-[#1E3A5F]">
                              {log.userEmail || log.ipAddress || '—'}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-2.5 py-3">
                        <span
                          className={cn(getActionBadgeClass(log.action), 'whitespace-nowrap')}
                          title={log.action}
                        >
                          {getAuditActionLabel(log.action)}
                        </span>
                      </td>
                      <td className="max-w-[160px] px-2.5 py-3">
                        <p
                          className="truncate text-xs font-semibold text-[#0F2854]"
                          title={log.entityName}
                        >
                          {getAuditEntityLabel(log.entityName)}
                        </p>
                        {log.entityId ? (
                          <p className="mt-0.5 truncate font-mono text-[11px] text-[#1E3A5F]">
                            {log.entityId}
                          </p>
                        ) : null}
                      </td>
                      <td className="max-w-[175px] px-2.5 py-3 text-xs text-[#1E3A5F]">
                        <p className="truncate" title={summarizeAuditDiff(log.oldValues, log.newValues)}>
                          {summarizeAuditDiff(log.oldValues, log.newValues)}
                        </p>
                      </td>
                      <td className="px-3 py-3 text-right whitespace-nowrap">
                        <button
                          type="button"
                          aria-label={`Xem chi tiết ${log.action} ${log.entityName}`}
                          onClick={() => {
                            setSelectedLog(log)
                            setShowRawPayload(false)
                          }}
                          className={cn(adminUi.btnRowPrimary, 'min-h-8 px-2.5 text-xs whitespace-nowrap')}
                        >
                          <Eye className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                          Xem chi tiết
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className={cn(adminUi.cardWell, 'space-y-3 lg:hidden')}>
              {logs.map((log) => (
                <article
                  key={log.id}
                  onClick={(event) => {
                    if (shouldIgnoreRowClick(event)) return
                    setSelectedLog(log)
                    setShowRawPayload(false)
                  }}
                  className={cn(
                    adminUi.mobileCard,
                    'cursor-pointer transition-colors duration-150 hover:border-[#4988C4] hover:bg-[#f2f8fe]',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className={getActionBadgeClass(log.action)} title={log.action}>
                      {getAuditActionLabel(log.action)}
                    </span>
                    <span className="text-xs font-medium text-[#1E3A5F] tabular-nums">
                      {formatDateTime(log.createdAt)}
                    </span>
                  </div>
                  <p className="mt-2 break-all [overflow-wrap:anywhere] text-sm font-semibold text-[#0F2854]">
                    {getAuditEntityLabel(log.entityName)}
                    {log.entityId ? (
                      <span className="font-mono text-xs font-normal text-[#1E3A5F]">
                        {' '}
                        · {log.entityId}
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-1 flex items-start gap-1.5 text-[13px] text-[#1E3A5F]">
                    <UserRound className="mt-0.5 size-4 shrink-0" strokeWidth={1.9} aria-hidden="true" />
                    <span className="min-w-0 break-all [overflow-wrap:anywhere]">
                      {log.userFullName || 'Hệ thống'} ({log.userEmail || '—'})
                    </span>
                  </p>
                  <p className="mt-2 text-[13px] text-[#1E3A5F]">
                    {summarizeAuditDiff(log.oldValues, log.newValues)}
                  </p>
                  <button
                    type="button"
                    aria-label={`Xem chi tiết ${log.action} ${log.entityName}`}
                    onClick={() => {
                      setSelectedLog(log)
                      setShowRawPayload(false)
                    }}
                    className={cn(adminUi.btnMobilePrimary, 'mt-3 w-full')}
                  >
                    <Eye className="size-4" strokeWidth={1.9} aria-hidden="true" />
                    Xem chi tiết
                  </button>
                </article>
              ))}
            </div>

            {totalPages > 1 ? (
              <ListPagination
                label="Phân trang nhật ký kiểm toán"
                page={page}
                pageCount={Math.max(1, totalPages)}
                onPageChange={(nextPage) => setParams({ page: nextPage })}
              />
            ) : null}
          </div>
        )}
      </section>

      {/* Diff Viewer FormDialog */}
      <FormDialog
        open={Boolean(selectedLog)}
        onClose={() => setSelectedLog(null)}
        variant="calm"
        icon={FileText}
        eyebrow="Chi tiết thay đổi"
        title={
          selectedLog
            ? `${getAuditActionLabel(selectedLog.action)} · ${getAuditEntityLabel(selectedLog.entityName)}`
            : 'Chi tiết thay đổi'
        }
        size="lg"
      >
        {selectedLog && activeDiff ? (
          <div className="space-y-3">
            <dl className={cn(adminUi.insetBox, 'grid grid-cols-1 gap-3 p-4 text-[13px] sm:grid-cols-2')}>
              <div>
                <dt className="text-xs font-semibold text-[#1E3A5F]">Thời điểm</dt>
                <dd className="mt-0.5 font-semibold text-[#0F2854] tabular-nums">
                  {formatDateTime(selectedLog.createdAt)}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-[#1E3A5F]">Người thực hiện</dt>
                <dd className="mt-0.5 break-all [overflow-wrap:anywhere] font-semibold text-[#0F2854]">
                  {selectedLog.userFullName || 'Hệ thống'}{' '}
                  {selectedLog.userEmail ? `(${selectedLog.userEmail})` : ''}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-[#1E3A5F]">Đối tượng / Mã bản ghi</dt>
                <dd className="mt-0.5 break-all [overflow-wrap:anywhere] font-semibold text-[#0F2854]">
                  {getAuditEntityLabel(selectedLog.entityName)}
                  {selectedLog.entityId ? (
                    <span className="font-mono text-xs font-normal text-[#1E3A5F]">
                      {' '}
                      · {selectedLog.entityId}
                    </span>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-[#1E3A5F]">Địa chỉ IP</dt>
                <dd className="mt-0.5 font-mono font-medium text-[#0F2854] tabular-nums">
                  {selectedLog.ipAddress || '—'}
                </dd>
              </div>
            </dl>

            {activeDiff.oldNote || activeDiff.newNote ? (
              <div className="space-y-1 rounded-xl border-[1.5px] border-[#729FCD] bg-[#E6F1FC] p-3.5 text-[13px] text-[#0F2854]">
                {activeDiff.oldNote &&
                activeDiff.newNote &&
                activeDiff.oldNote !== activeDiff.newNote ? (
                  <>
                    <p>
                      <span className="font-semibold text-[#1C4D8D]">Ghi chú trước: </span>
                      {activeDiff.oldNote}
                    </p>
                    <p>
                      <span className="font-semibold text-[#1C4D8D]">Ghi chú sau: </span>
                      {activeDiff.newNote}
                    </p>
                  </>
                ) : (
                  <p>
                    <span className="font-semibold text-[#1C4D8D]">Ghi chú kèm theo: </span>
                    {activeDiff.newNote || activeDiff.oldNote}
                  </p>
                )}
              </div>
            ) : null}

            {activeDiff.rows.length > 0 ? (
              <div className={cn(adminUi.innerCard, 'overflow-x-auto')}>
                <table className="w-full text-left text-[13px]">
                  <thead className={adminUi.thead}>
                    <tr>
                      <th className="px-3.5 py-2.5">Trường dữ liệu</th>
                      <th className="px-3.5 py-2.5">Trạng thái</th>
                      <th className="px-3.5 py-2.5">Trước</th>
                      <th className="px-3.5 py-2.5">Sau</th>
                    </tr>
                  </thead>
                  <tbody className={adminUi.tbody}>
                    {activeDiff.rows.map((row) => {
                      const meta = CHANGE_BADGE_META[row.change]
                      const beforeCellClass =
                        row.change === 'changed' || row.change === 'removed'
                          ? 'bg-rose-50 text-rose-800'
                          : 'text-[#1E3A5F]'
                      const afterCellClass =
                        row.change === 'changed' || row.change === 'added'
                          ? 'bg-emerald-50 font-semibold text-emerald-900'
                          : 'text-[#1E3A5F]'
                      return (
                        <tr key={row.field}>
                          <td className="px-3.5 py-2.5 font-mono font-semibold text-[#0F2854]">
                            {row.field}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span className={meta.className}>{meta.label}</span>
                          </td>
                          <td
                            className={cn(
                              'max-w-[200px] px-3.5 py-2.5 font-mono break-all',
                              beforeCellClass,
                            )}
                          >
                            {row.before ?? '—'}
                          </td>
                          <td
                            className={cn(
                              'max-w-[200px] px-3.5 py-2.5 font-mono break-all',
                              afterCellClass,
                            )}
                          >
                            {row.after ?? '—'}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className={adminUi.infoBox}>
                Bản ghi không chứa dữ liệu Trước / Sau chi tiết.
              </p>
            )}

            {activeDiff.hasRaw ? (
              <div>
                <button
                  type="button"
                  onClick={() => setShowRawPayload((prev) => !prev)}
                  className={adminUi.btnSecondary}
                >
                  {showRawPayload ? 'Ẩn dữ liệu gốc' : 'Xem dữ liệu gốc'}
                </button>
                {showRawPayload ? (
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0 rounded-xl border-[1.5px] border-[#78A5D4] bg-[#EDF5FD] p-3">
                      <p className="text-xs font-semibold text-[#1E3A5F]">Dữ liệu trước</p>
                      <pre className="mt-1.5 overflow-x-auto break-words [overflow-wrap:anywhere] font-mono text-xs whitespace-pre-wrap text-[#0F2854]">
                        {selectedLog.oldValues || 'null'}
                      </pre>
                    </div>
                    <div className="min-w-0 rounded-xl border-[1.5px] border-[#78A5D4] bg-[#EDF5FD] p-3">
                      <p className="text-xs font-semibold text-[#1E3A5F]">Dữ liệu sau</p>
                      <pre className="mt-1.5 overflow-x-auto break-words [overflow-wrap:anywhere] font-mono text-xs whitespace-pre-wrap text-[#0F2854]">
                        {selectedLog.newValues || 'null'}
                      </pre>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </FormDialog>
    </div>
  )
}
