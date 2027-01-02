import { notifyLoadFailure } from '@/components/common/usePageRefresh'
import { BlueprintRequestSummary } from '@/components/official-exams/BlueprintRequestSummary'
import { BlueprintSections } from '@/components/official-exams/BlueprintSections'
import { BlueprintSlotMetadata } from './BlueprintSlotMetadata'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { DialogScope } from '@/design/DialogContext'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpen,
  BookOpenCheck,
  CalendarDays,
  CircleCheck,
  Clock3,
  ExternalLink,
  FileCheck2,
  Layers,
  Plus,
  Send,
  Settings2,
  Check,
  X,
  Undo2,
  UsersRound,
} from 'lucide-react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import { ds } from '@/design/system'
import { drawerButtons } from '@/design/drawerButtons'
import { SectionHeader } from '@/design/ui'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/common/BackLink'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ProgressBar } from '@/components/common/ProgressBar'
import { RowListPagination } from '@/components/common/ListPagination'
import { toast } from '@/components/common/toastStore'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import { RevokeHandedOverSetDialog } from '@/components/official-exams/ExamBankDeliverySelector'
import {
  ExamAssignmentDialog,
  ExamAssignmentEditDialog,
  ExamDeliveryDialog,
} from '@/components/official-exams/ExamPreparationDialogs'
import { ExamPaperRows, ExamAssignmentRows } from '@/components/official-exams/ExamPreparationLists'
import {
  ExamLoadError,
  ExamRefreshButton,
  ExamStatusBadge,
} from '@/components/official-exams/ExamPreparationShared'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import {
  EXAM_PREPARATION_PATH,
  departmentPreparationStatus,
  getHandedOverSetIds,
  isDeliverable,
  isPaperHandedOver,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import { isEnglishCourseCode } from '@/lib/mf04V4Archetypes'
import { ROUTE_PATHS } from '@/routes/routePaths'
import type {
  ExamAuthoringAssignment,
  ExamPaper,
  PaperStatus,
} from '@/types/examPreparation.types'
import type {
  OfficialBlueprintDto,
  OfficialBlueprintVersionSummaryDto,
} from '@/types/mf04V3.types'

const statuses = [
  'SUBMITTED_FOR_REVIEW',
  'NEEDS_REVISION',
  'OFFICIAL',
  'REJECTED',
  'HANDED_OVER',
  '',
] as const

export function ExamPreparationDetailPage() {
  const { sessionId = '' } = useParams()
  const { user } = useAuth()
  const allowed = user?.role === 'DepartmentHead'
  const { data, loading, error, refresh, updatePaper } = useExamPreparationDetail(
    sessionId,
    allowed,
  )
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const tab = params.get('tab') === 'assignments' ? 'assignments' : 'papers'
  const requestedFilter = params.get('paperStatus')
  const filter = statuses.find((status) => status === requestedFilter) ?? statuses[0]
  const authorFilter = params.get('author') ?? ''
  const [dialog, setDialog] = useState<
    | 'blueprint'
    | 'assignment'
    | 'delivery'
  >()
  const [revokeIds, setRevokeIds] = useState<string[]>([])
  const [revokeTargets, setRevokeTargets] = useState<{ examSetId: string; setCode: string }[]>([])
  const [capTarget, setCapTarget] = useState<{ assignment: ExamAuthoringAssignment; count: number }>()
  const [capError, setCapError] = useState('')
  const [capping, setCapping] = useState(false)
  const capPending = useRef(false)
  const [editingAssignment, setEditingAssignment] = useState<ExamAuthoringAssignment>()
  const [deletingAssignment, setDeletingAssignment] = useState<ExamAuthoringAssignment>()
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [deleteAssignmentError, setDeleteAssignmentError] = useState('')
  const deleteAssignmentPendingRef = useRef(false)
  const [selectedId, setSelectedId] = useState<string>()
  const [blueprintRetry, setBlueprintRetry] = useState(0)
  const [v3BlueprintState, setV3BlueprintState] = useState<{
    key: string
    blueprint?: OfficialBlueprintDto
    error?: string
  }>()
  const [blueprintVersions, setBlueprintVersions] = useState<OfficialBlueprintVersionSummaryDto[]>([])
  const [inspectedVersionId, setInspectedVersionId] = useState<string>('')
  const [inspectedBlueprintState, setInspectedBlueprintState] = useState<{
    key: string
    blueprint?: OfficialBlueprintDto
  }>()
  const [switchingBlueprint, setSwitchingBlueprint] = useState(false)
  const [switchBlueprintError, setSwitchBlueprintError] = useState('')
  const switchBlueprintPendingRef = useRef(false)
  const search = useSearchInput((query) => change('q', query), params.get('q') ?? '')

  function change(key: string, value: string) {
    setRevokeIds([])
    setSelectedId(undefined)
    const next = new URLSearchParams(params)
    if (value || key === 'paperStatus') next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next, { replace: true })
  }

  const preparation = data?.preparation
  const blueprint = data?.blueprint
  const blueprintCourseId = preparation?.courseId ?? ''
  const blueprintStructureId = preparation?.examStructureId ?? ''
  const v3BlueprintKey =
    blueprintCourseId && blueprintStructureId
      ? `${blueprintCourseId}:${blueprintStructureId}:${blueprintRetry}`
      : ''

  useEffect(() => {
    if (!allowed || !blueprintCourseId || !blueprintStructureId || !v3BlueprintKey) return
    const controller = new AbortController()
    void officialBlueprintService
      .getVersion(blueprintCourseId, blueprintStructureId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) {
          setV3BlueprintState({ key: v3BlueprintKey, blueprint: detail })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setV3BlueprintState({ key: v3BlueprintKey, error: preparationError(failure) })
        }
      })
    return () => {
      controller.abort()
    }
  }, [allowed, blueprintCourseId, blueprintStructureId, v3BlueprintKey])

  useEffect(() => {
    if (!allowed || !blueprintCourseId || (blueprintStructureId && dialog !== 'blueprint')) return
    const controller = new AbortController()
    void Promise.resolve(
      officialBlueprintService.listVersions?.(blueprintCourseId, controller.signal),
    )
      .then((list) => {
        if (!controller.signal.aborted) {
          setBlueprintVersions(
            Array.isArray(list)
              ? [...list].sort((a, b) => {
                  if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
                  return b.version - a.version
                })
              : [],
          )
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setBlueprintVersions([])
        }
      })
    return () => {
      controller.abort()
    }
  }, [allowed, blueprintCourseId, blueprintStructureId, dialog, blueprintRetry])

  const effectiveInspectedVersionId = inspectedVersionId || blueprintStructureId
  const inspectedKey =
    allowed &&
    blueprintCourseId &&
    dialog === 'blueprint' &&
    effectiveInspectedVersionId &&
    effectiveInspectedVersionId !== blueprintStructureId
      ? `${blueprintCourseId}:${effectiveInspectedVersionId}`
      : ''

  useEffect(() => {
    if (!inspectedKey || !blueprintCourseId || !effectiveInspectedVersionId) return
    const controller = new AbortController()
    void officialBlueprintService
      .getVersion(blueprintCourseId, effectiveInspectedVersionId, controller.signal)
      .then((detail) => {
        if (!controller.signal.aborted) {
          setInspectedBlueprintState({ key: inspectedKey, blueprint: detail })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setSwitchBlueprintError(preparationError(failure))
          setInspectedBlueprintState({ key: inspectedKey })
        }
      })
    return () => {
      controller.abort()
    }
  }, [blueprintCourseId, effectiveInspectedVersionId, inspectedKey])

  const inspectedBlueprint =
    inspectedKey && inspectedBlueprintState?.key === inspectedKey
      ? (inspectedBlueprintState.blueprint ?? null)
      : null
  const inspectedLoading = Boolean(inspectedKey && inspectedBlueprintState?.key !== inspectedKey)

  const v3Blueprint =
    v3BlueprintKey && v3BlueprintState?.key === v3BlueprintKey
      ? v3BlueprintState.blueprint
      : undefined
  const v3BlueprintLoading = Boolean(v3BlueprintKey && v3BlueprintState?.key !== v3BlueprintKey)
  const v3BlueprintError =
    v3BlueprintKey && v3BlueprintState?.key === v3BlueprintKey ? (v3BlueprintState.error ?? '') : ''

  const displayedModalBlueprint =
    effectiveInspectedVersionId && effectiveInspectedVersionId !== blueprintStructureId
      ? inspectedBlueprint
      : v3Blueprint

  async function handleSwitchBlueprintVersion(targetStructureId: string) {
    if (!preparation || hasActiveHandover || !targetStructureId || switchBlueprintPendingRef.current) return
    switchBlueprintPendingRef.current = true
    setSwitchingBlueprint(true)
    setSwitchBlueprintError('')
    try {
      const res = await examPreparationService.switchBlueprintVersion(
        preparation.sessionId,
        targetStructureId,
      )
      const migratedSuffix =
        res.migratedAssignmentCount > 0
          ? ` (${res.migratedAssignmentCount} phân công chưa soạn đã tự chuyển sang v${res.blueprintVersion})`
          : ''
      toast.success(
        `Đã áp dụng Khung đề v${res.blueprintVersion} cho đợt thi.${migratedSuffix}`,
      )
      setInspectedVersionId('')
      setInspectedBlueprintState(undefined)
      refreshAll()
    } catch (failure) {
      const msg = preparationError(failure)
      setSwitchBlueprintError(msg)
      toast.error(msg)
    } finally {
      switchBlueprintPendingRef.current = false
      setSwitchingBlueprint(false)
    }
  }

  function refreshAll() {
    refresh()
    setBlueprintRetry((current) => current + 1)
  }

  const allPapers = data?.papers ?? []
  const authors = preparation?.assignments ?? []
  const papers = allPapers.filter((p) => !p.isSampleSet && p.status !== 'DRAFT')
  const handedOverIds = useMemo(() => getHandedOverSetIds(preparation), [preparation])
  const isSessionScheduled = (data?.session?.status ?? '').trim().toLowerCase() === 'scheduled'
  const sessionLocked = !isSessionScheduled
  const canSelectBlueprint = !blueprintStructureId && blueprintVersions.length > 0
  const hasBlueprint = Boolean(
    (v3Blueprint && v3Blueprint.totalQuestions > 0) ||
      (blueprint &&
        blueprint.totalQuestions > 0 &&
        blueprint.easyCount + blueprint.mediumCount + blueprint.hardCount ===
          blueprint.totalQuestions),
  )
  const eligible = preparation
    ? papers.filter((p) => isDeliverable(p, preparation, handedOverIds))
    : []
  const alreadyHandedOverCount = preparation
    ? Math.max(preparation.handedOverSetCount, handedOverIds.size)
    : 0
  const remainingNeeded = preparation
    ? Math.max(0, preparation.requiredSetCount - alreadyHandedOverCount)
    : 0
  // Older responses may only record the final handover status and timestamp.
  const legacyHandover = preparation?.status === 'HANDED_OVER' &&
    !preparation.handedOverSets && alreadyHandedOverCount === 0
  const hasActiveHandover = alreadyHandedOverCount > 0 || legacyHandover
  const locked = sessionLocked || legacyHandover || remainingNeeded === 0
  const readyViaBank = Boolean(
    preparation &&
      !locked &&
      eligible.length < remainingNeeded &&
      (preparation.status === 'READY_FOR_HANDOVER' ||
        preparation.approvedSetCount >= preparation.requiredSetCount),
  )
  const deliveryReadyCount =
    preparation && readyViaBank
      ? Math.min(
          remainingNeeded,
          Math.max(eligible.length, preparation.approvedSetCount - alreadyHandedOverCount),
        )
      : eligible.length

  function effectivePaperStatus(p: ExamPaper): PaperStatus {
    return isPaperHandedOver(p, handedOverIds) ? 'HANDED_OVER' : p.status
  }

  function authorName(p: ExamPaper) {
    const realAssignmentId = p.assignmentId === '__BANK_SET__' ? null : p.assignmentId
    const matched =
      (realAssignmentId
        ? authors.find((a) => a.id === realAssignmentId)?.lecturerName
        : undefined) ?? authors.find((a) => a.lecturerId === p.createdBy)?.lecturerName
    if (matched) return matched
    if (!realAssignmentId) return 'Bộ đề từ Ngân hàng môn'
    return 'Chưa có thông tin người soạn'
  }

  const matching = papers.filter(
    (p) =>
      (!authorFilter || p.createdBy === authorFilter) &&
      `${p.setCode} ${authorName(p)}`
        .toLocaleLowerCase('vi-VN')
        .includes(search.query.toLocaleLowerCase('vi-VN')),
  )
  const filtered = matching.filter((p) => !filter || effectivePaperStatus(p) === filter)
  const selected = papers.find((p) => p.id === selectedId)
  const selectedIndex = filtered.findIndex((p) => p.id === selectedId)
  const pageCount = Math.max(1, Math.ceil(filtered.length / 8))
  const page = Math.min(Math.max(1, Math.trunc(Number(params.get('page')) || 1)), pageCount)
  const visiblePapers = filtered.slice((page - 1) * 8, page * 8).map((p) => {
    const handedOver = isPaperHandedOver(p, handedOverIds)
    const isBankSet = !p.assignmentId && (handedOver || p.status === 'OFFICIAL')
    if (!handedOver && !isBankSet) return p
    return {
      ...p,
      ...(handedOver ? { status: 'HANDED_OVER' as const } : {}),
      ...(isBankSet ? { assignmentId: '__BANK_SET__' } : {}),
    }
  })

  function reviewed(id: string, status: PaperStatus, notes: string) {
    const index = filtered.findIndex((p) => p.id === id)
    const next = [...filtered.slice(index + 1), ...filtered.slice(0, index)].find(
      (p) => p.id !== id && p.status === 'SUBMITTED_FOR_REVIEW',
    )
    updatePaper(id, status, notes)
    setSelectedId(next?.id)
    refresh()
  }

  async function confirmCapAssignment() {
    if (!capTarget || capPending.current || locked) return
    const { assignment, count } = capTarget
    capPending.current = true
    setCapping(true)
    setCapError('')
    try {
      await examPreparationService.updateAssignment(assignment.id, {
        setCount: count,
        deadline: assignment.deadline,
        notes: assignment.notes,
      })
      setCapTarget(undefined)
      toast.success(`Đã chốt ${count} đề của ${assignment.lecturerName}.`)
      refreshAll()
    } catch (failure) {
      setCapError(preparationError(failure))
    } finally {
      capPending.current = false
      setCapping(false)
    }
  }

  async function confirmDeleteAssignment() {
    if (!deletingAssignment || deleteAssignmentPendingRef.current) return
    deleteAssignmentPendingRef.current = true
    setDeletingBusy(true)
    setDeleteAssignmentError('')
    try {
      await examPreparationService.deleteAssignment(deletingAssignment.id)
      toast.success(`Đã gỡ phân công của ${deletingAssignment.lecturerName}.`)
      setDeletingAssignment(undefined)
      refresh()
    } catch (failure) {
      setDeleteAssignmentError(preparationError(failure))
    } finally {
      deleteAssignmentPendingRef.current = false
      setDeletingBusy(false)
    }
  }

  const state = location.state as { backTo?: string } | null
  const backTo = state?.backTo?.startsWith(EXAM_PREPARATION_PATH)
    ? state.backTo
    : EXAM_PREPARATION_PATH

  useEffect(() => {
    if (error && data && !loading) notifyLoadFailure()
  }, [error, data, loading])
  if (!allowed) return <ExamLoadError message="Bạn không có quyền quản lý chuẩn bị đề thi." />
  if (!data)
    return (
      <div>
        <BackLink to={backTo} className="mb-3">
          Về danh sách
        </BackLink>
        <section className={ds.section}>
          <SectionHeader icon={FileCheck2} title="Chi tiết yêu cầu" />
          {loading ? (
            <LoadingState />
          ) : (
            <div className="p-5">
              <ExamLoadError
                message={error ?? 'Không tìm thấy yêu cầu chuẩn bị đề.'}
                onRetry={refresh}
              />
            </div>
          )}
        </section>
      </div>
    )
  if (!preparation)
    return (
      <div>
        <BackLink to={backTo} className="mb-3">
          Về danh sách
        </BackLink>
        <EmptyState
          icon={FileCheck2}
          title="Chưa có yêu cầu chuẩn bị đề"
          description="Khảo thí chưa gửi yêu cầu cho kỳ thi này."
        />
      </div>
    )

  const done = legacyHandover || (hasActiveHandover && remainingNeeded === 0)
  function revokeDisabledReason(paper: ExamPaper) {
    const set = preparation?.handedOverSets?.find((item) => item.examSetId === paper.id)
    let reason = ''
    if (loading) reason = 'Đang cập nhật danh sách bộ đề.'
    else if (!isSessionScheduled) reason = 'Kỳ thi không còn ở trạng thái sắp thi.'
    else if (!set) reason = 'Chưa có thông tin thu hồi của bộ đề này.'
    else if (set.ticketCount > 0) reason = 'Bộ đề đã được gán cho phiếu thi của sinh viên.'
    else if (!set.canRevoke) reason = 'Đề thi đã được công bố cho ít nhất một ca thi.'

    return reason
  }
  const drawerRevokeReason = selected ? revokeDisabledReason(selected) : ''
  const showRevoke = filter === 'HANDED_OVER' && filtered.length > 0
  const revocable = showRevoke ? filtered.filter((paper) => !revokeDisabledReason(paper)) : []
  const checked = revocable.filter((paper) => revokeIds.includes(paper.id))
  const allChecked = checked.length > 0 && checked.length === revocable.length
  const handoverTime = hasActiveHandover ? preparation.handedOverAt : null
  const assignmentIds = new Set(authors.map((assignment) => assignment.id))
  const progress = done
    ? alreadyHandedOverCount
    : eligible.filter((paper) => paper.assignmentId && assignmentIds.has(paper.assignmentId)).length
  const outdatedApprovedCount = papers.filter(
    (p) =>
      p.status === 'OFFICIAL' &&
      !isPaperHandedOver(p, handedOverIds) &&
      p.structureId !== preparation.examStructureId,
  ).length
  const canApplyPreview = isSessionScheduled && !hasActiveHandover &&
    displayedModalBlueprint && displayedModalBlueprint.id !== preparation.examStructureId
  const courseBlueprintPath = `${ROUTE_PATHS.departmentHead.courses}/${encodeURIComponent(preparation.courseId)}?tab=blueprint&sessionId=${encodeURIComponent(sessionId)}`

  return (
    <DialogScope name={preparation.title ?? data.session?.title}>
      <div className="min-w-0 space-y-4">
        <div>
          <BackLink to={backTo} className="mb-3">
            Về danh sách
          </BackLink>
          <header className={cn(ds.section, ds.sectionHeader, '@container space-y-3 py-4')} aria-labelledby="preparation-title">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className={cn(ds.sectionHeading, 'flex-1 basis-80')}>
                <div className={ds.sectionTitleRow}>
                  <span className={ds.sectionIconWrap}>
                    <FileCheck2 className={ds.sectionIcon} aria-hidden="true" />
                  </span>
                  <h1 id="preparation-title" className={cn(ds.sectionTitle, 'min-w-0 wrap-anywhere')}>
                    {preparation.title}
                  </h1>
                  <ExamStatusBadge preparation status={departmentPreparationStatus(preparation)} />
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#1E3A5F]">
                  <span className={cn('rounded-lg px-2 py-0.5 text-xs font-black', courseCodeTone(preparation.courseCode))}>
                    {preparation.courseCode}
                  </span>
                  {data.course?.name && data.course.name !== preparation.courseCode && (
                    <span className="min-w-0 font-medium wrap-anywhere">{data.course.name}</span>
                  )}
                  <span className="text-xs font-semibold">
                    {preparation.semesterCode} · {data.session?.examAttemptType === 'RE' ? 'Thi lại' : 'Thi cuối kỳ'}
                  </span>
                </div>
              </div>
              <div className="grid shrink-0">
                {preparation.examStructureId || blueprint || blueprintVersions.length > 0 ? (
                  <button
                    type="button"
                    className={ds.outlineButton}
                    disabled={loading}
                    onClick={() => setDialog('blueprint')}
                  >
                    <BookOpen className="size-4" aria-hidden="true" />
                    {preparation.examStructureId ? 'Xem khung đề' : 'Chọn khung đề'}
                  </button>
                ) : !locked ? (
                  <Link to={courseBlueprintPath} className={ds.primaryButton}>
                    <Settings2 className="size-4" aria-hidden="true" />
                    Thiết lập Khung đề
                  </Link>
                ) : (
                  <button type="button" className={ds.outlineButton} disabled>
                    <Settings2 className="size-4" aria-hidden="true" />
                    Chưa có Khung đề
                  </button>
                )}
              </div>
            </div>

            <div className="grid items-center gap-x-5 gap-y-3 rounded-2xl border border-[#AACBE6] bg-white/65 px-4 py-3 text-sm text-[#1E3A5F] tabular-nums @min-[56rem]:grid-cols-[1fr_min(33%,23rem)]">
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.75rem),1fr))] gap-x-3 gap-y-3">
                <div className="relative flex flex-col gap-0.5 pl-10">
                  <span className="text-xs font-medium">
                    <Clock3 className="absolute top-1/2 left-0 size-8 -translate-y-1/2 rounded-xl bg-[#DFEEFB] text-[#1C4D8D] p-2" aria-hidden="true" />
                    Hạn bàn giao
                  </span>
                  <strong className="text-[#0F2854]">{preparationDate(preparation.deadline)}</strong>
                </div>
                {handoverTime && (
                  <div className="relative flex flex-col gap-0.5 pl-10 text-[#10674F]">
                    <span className="text-xs font-medium">
                      <CircleCheck className="absolute top-1/2 left-0 size-8 -translate-y-1/2 rounded-xl bg-[#D9F5EA] text-[#10775B] p-2" aria-hidden="true" />
                      Đã bàn giao
                    </span>
                    <strong>{preparationDate(handoverTime)}</strong>
                  </div>
                )}
                {data.session && Number.isFinite(Date.parse(data.session.examDate)) && (
                  <div className="relative flex flex-col gap-0.5 pl-10">
                    <span className="text-xs font-medium">
                      <CalendarDays className="absolute top-1/2 left-0 size-8 -translate-y-1/2 rounded-xl bg-[#DFEEFB] text-[#1C4D8D] p-2" aria-hidden="true" />
                      Ngày thi
                    </span>
                    <strong className="text-[#0F2854]">
                      {new Date(data.session.examDate).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })}
                    </strong>
                  </div>
                )}
              </div>
              <div className="min-w-0 border-t border-[#B6CDE5] pt-3 @min-[56rem]:border-t-0 @min-[56rem]:border-l @min-[56rem]:pt-0 @min-[56rem]:pl-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{done ? 'Đã bàn giao' : 'Đã duyệt'}</span>
                  <strong className="text-[#174785]">{progress}/{preparation.requiredSetCount} bộ đề</strong>
                </div>
                <ProgressBar
                  className="mt-2"
                  aria-label="Tiến độ chuẩn bị đề"
                  value={progress}
                  max={Math.max(1, preparation.requiredSetCount)}
                />
              </div>
            </div>

            {(preparation.notes ||
              preparation.hasShiftDurationMismatch ||
              (!hasActiveHandover && preparation.isUsingOutdatedBlueprint && preparation.activeCourseBlueprintId)) && (
              <div className="space-y-2">
                {!hasActiveHandover && preparation.isUsingOutdatedBlueprint && preparation.activeCourseBlueprintId && (
                  <div
                    role="status"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#9EB7D2] bg-[#EBF5FF] px-3.5 py-2.5 text-xs font-medium text-[#0F2854]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Layers className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                      <span>
                        Môn <strong>{preparation.courseCode}</strong> hiện có Khung đề đang hoạt
                        động là{' '}
                        <strong>
                          v{preparation.activeCourseBlueprintVersion ?? '?'}
                          {preparation.activeCourseBlueprintName
                            ? `: ${preparation.activeCourseBlueprintName}`
                            : ''}
                        </strong>
                        , trong khi đợt thi này đang áp dụng{' '}
                        <strong>v{preparation.blueprintVersion ?? '?'}</strong>.
                      </span>
                    </span>
                    {isSessionScheduled && !hasActiveHandover ? (
                      <button
                        type="button"
                        disabled={switchingBlueprint || loading}
                        className={cn(ds.primaryButton, 'h-8 px-3 text-xs')}
                        onClick={() =>
                          void handleSwitchBlueprintVersion(preparation.activeCourseBlueprintId!)
                        }
                      >
                        {switchingBlueprint
                          ? 'Đang áp dụng…'
                          : `Áp dụng Khung đề v${preparation.activeCourseBlueprintVersion ?? ''}`}
                      </button>
                    ) : (
                      <span className="text-[11px] font-semibold text-[#1E3A5F]">
                        Đợt thi đã khóa, không thể đổi phiên bản Khung đề.
                      </span>
                    )}
                  </div>
                )}
                {preparation.notes && (
                  <p className="rounded-xl border border-[#CBD8E6] bg-white/80 px-3.5 py-2 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                    <strong className="text-[#0F2854]">Ghi chú Khảo thí:</strong> {preparation.notes}
                  </p>
                )}
                {preparation.hasShiftDurationMismatch && (
                  <div
                    role="alert"
                    className="flex items-center gap-2 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3.5 py-2 text-xs font-medium text-[#855209]"
                  >
                    <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      Có ca thi ngắn hơn thời lượng Khung đề
                      {preparation.blueprintDurationMinutes != null
                        ? ` (${preparation.blueprintDurationMinutes} phút)`
                        : ''}
                      . Cần Khảo thí điều chỉnh trước khi phát đề.
                    </span>
                  </div>
                )}
              </div>
            )}

            <div
              role="tablist"
              aria-label="Nội dung yêu cầu chuẩn bị đề"
              className="grid w-full grid-cols-2 gap-1 rounded-2xl border border-[#9EB7D2] bg-white p-1 shadow-sm"
            >
              {(
                [
                  { id: 'papers', label: 'Bộ đề', icon: BookOpenCheck },
                  { id: 'assignments', label: 'Phân công', icon: UsersRound },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  id={`preparation-tab-${t.id}`}
                  role="tab"
                  aria-selected={tab === t.id}
                  aria-controls="preparation-panel"
                  onClick={() => change('tab', t.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault()
                      const next = t.id === 'papers' ? 'assignments' : 'papers'
                      change('tab', next)
                      document.getElementById(`preparation-tab-${next}`)?.focus()
                    }
                  }}
                  tabIndex={tab === t.id ? 0 : -1}
                  className={cn(
                    'inline-flex min-h-10 items-center justify-center gap-2 rounded-[14px] px-2 py-2 text-[15px] font-bold transition duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                    tab === t.id
                      ? 'bg-[#1C4D8D] text-white shadow-[0_8px_18px_rgba(28,77,141,0.28)]'
                      : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
                  )}
                >
                  <t.icon className={cn("size-4 shrink-0", tab === t.id ? 'text-white' : 'text-[#1C4D8D]')} aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>
          </header>
        </div>

        <div id="preparation-panel" role="tabpanel" aria-labelledby={`preparation-tab-${tab}`}>
          {tab === 'papers' ? (
            <section className={ds.section}>
              <SectionHeader
                icon={BookOpenCheck}
                title="Danh sách bộ đề"
                hint="Xem nội dung, duyệt và chọn bộ đề để bàn giao."
                badge={`${papers.length} bộ đề`}
                action={
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                    <FilterDropMenu
                      label="Tất cả giảng viên"
                      value={authorFilter}
                      options={[
                        { value: '', label: 'Tất cả giảng viên' },
                        ...[
                          ...new Map(
                            authors.map((a) => [
                              a.lecturerId,
                              { value: a.lecturerId, label: a.lecturerName },
                            ]),
                          ).values(),
                        ],
                      ]}
                      onChange={(v) => change('author', v)}
                      className={ds.filterRole}
                      wrapOptions
                      menuMinWidth={0}
                    />
                    <div className={cn('relative', ds.searchControl)}>
                      <SearchField
                        aria-label="Tìm bộ đề"
                        placeholder="Mã đề hoặc giảng viên"
                        value={search.draft}
                        onChange={(e) => search.change(e.target.value)}
                        onKeyDown={search.onKeyDown}
                      />
                    </div>
                    <ExamRefreshButton onClick={refreshAll} busy={loading} />
                    {!locked && (
                      <button
                        type="button"
                        className={ds.primaryButton}
                        disabled={loading}
                        title={
                          readyViaBank
                            ? 'Đã có bộ đề chính thức hợp lệ trong Ngân hàng môn — mở chọn từ kho để bàn giao'
                            : eligible.length < remainingNeeded
                              ? `Cần ${remainingNeeded} đề đã duyệt theo cấu trúc hiện tại`
                              : undefined
                        }
                        onClick={() => setDialog('delivery')}
                      >
                        <Send className="size-4" aria-hidden="true" />
                        Bàn giao ({deliveryReadyCount}/{remainingNeeded})
                      </button>
                    )}
                  </div>
                }
              />
              <div className="bg-white px-4 pt-2 sm:px-5">
                <StatusTabs
                  label="Trạng thái bộ đề"
                  value={filter}
                  options={statuses.map((status) => ({
                    value: status,
                    label: status ? PAPER_LABELS[status] : 'Tất cả',
                    count: matching.filter(
                      (p) => !status || effectivePaperStatus(p) === status,
                    ).length,
                    dotClass: !status
                      ? 'bg-[#4988C4]'
                      : ['OFFICIAL', 'HANDED_OVER'].includes(status)
                      ? 'bg-[#16836a]'
                      : ['REJECTED', 'NEEDS_REVISION'].includes(status)
                        ? 'bg-[#c2415b]'
                        : 'bg-[#d99a10]',
                  }))}
                  onChange={(v) => change('paperStatus', v)}
                />
              </div>
              {showRevoke && (
                <div className="flex flex-wrap items-center gap-2 border-b border-[#9EB7D2] bg-[#F4FBFD] px-4 py-2 sm:px-5">
                  <button
                    type="button"
                    className={cn(ds.outlineButton, ds.listRowAction)}
                    disabled={!revocable.length}
                    onClick={() => setRevokeIds(allChecked ? [] : revocable.map((paper) => paper.id))}
                  >
                    {allChecked ? <X className="size-4" /> : <Check className="size-4" />}
                    {allChecked ? 'Bỏ chọn' : 'Chọn tất cả'}
                  </button>
                  <span title={!revocable.length ? revokeDisabledReason(filtered[0]) : undefined}>
                    <button
                      type="button"
                      className={cn(ds.dangerOutlineButton, ds.listRowAction, 'whitespace-nowrap disabled:pointer-events-none disabled:opacity-50')}
                      disabled={!checked.length}
                      onClick={() => setRevokeTargets(checked.map(({ id, setCode }) => ({ examSetId: id, setCode })))}
                    >
                      <Undo2 className="size-4" aria-hidden="true" />
                      Thu hồi{checked.length > 0 && ` ${checked.length} bộ đề`}
                    </button>
                  </span>
                </div>
              )}
              {!done && outdatedApprovedCount > 0 && (
                <div className="px-4 pt-3 sm:px-5">
                  <p className="rounded-xl border border-[#f3d19a] bg-[#fff8eb] px-3.5 py-2 text-xs font-medium text-[#855209]">
                    {outdatedApprovedCount} bộ đề đã duyệt thuộc phiên bản khung đề khác với đợt thi
                    hiện tại (không tính vào danh sách bàn giao).
                  </p>
                </div>
              )}
              {loading ? (
                <LoadingState />
              ) : !filtered.length ? (
                <div className="p-5">
                  <EmptyState
                    icon={BookOpenCheck}
                    title={papers.length ? 'Chưa có bộ đề phù hợp' : 'Chưa có bộ đề'}
                    description={
                      papers.length
                        ? 'Thử đổi trạng thái hoặc nội dung tìm kiếm.'
                        : !hasBlueprint
                          ? (canSelectBlueprint ? 'Chọn khung đề trước khi phân công.' : 'Thiết lập khung đề trước khi phân công.')
                          : authors.length
                            ? 'Chờ giảng viên gửi duyệt bộ đề.'
                            : 'Phân công giảng viên để bắt đầu soạn đề.'
                    }
                    action={
                      !authors.length && !locked && hasBlueprint ? (
                        <button
                          type="button"
                          className={ds.primaryButton}
                          onClick={() => setDialog('assignment')}
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          Phân công soạn đề
                        </button>
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <>
                  <ExamPaperRows
                    papers={visiblePapers}
                    selection={showRevoke ? {
                      ids: checked.map((paper) => paper.id),
                      eligibleIds: revocable.map((paper) => paper.id),
                      disabledReason: revokeDisabledReason,
                      onToggle: (id) => setRevokeIds((ids) =>
                        ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]),
                    } : undefined}
                    structureId={preparation.examStructureId}
                    selectedId={selectedId}
                    authorName={authorName}
                    onSelect={setSelectedId}
                  />
                  {pageCount > 1 && (
                    <RowListPagination
                      label="Phân trang bộ đề"
                      page={page}
                      pageCount={pageCount}
                      onPageChange={(n) => {
                        const next = new URLSearchParams(params)
                        next.set('page', String(n))
                        setParams(next, { replace: true })
                      }}
                    />
                  )}
                </>
              )}
            </section>
          ) : (
            <section className={ds.section}>
              <SectionHeader
                icon={UsersRound}
                title="Phân công soạn đề"
                hint="Theo dõi số bộ đề và hạn nộp của từng giảng viên."
                badge={`${authors.length} phân công`}
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <ExamRefreshButton onClick={refreshAll} busy={loading} />
                    {!locked && (authors.length > 0 || hasActiveHandover) && (
                      <button
                        type="button"
                        className={ds.primaryButton}
                        disabled={!hasBlueprint || loading}
                        onClick={() => setDialog('assignment')}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        {hasActiveHandover ? 'Giao thêm giảng viên' : 'Phân công soạn đề'}
                      </button>
                    )}
                  </div>
                }
              />
              {loading ? (
                <LoadingState />
              ) : !authors.length ? (
                <div className="p-5">
                  <EmptyState
                    icon={UsersRound}
                    title="Chưa có phân công soạn đề"
                    description={
                      hasBlueprint
                        ? 'Chọn giảng viên được phân công môn học để giao soạn đề.'
                        : canSelectBlueprint ? 'Chọn khung đề cho đợt thi trước khi phân công.'
                          : 'Thiết lập Khung đề thi thật của môn học trước khi phân công.'
                    }
                    action={
                      !locked ? (
                        hasBlueprint ? (
                          <button
                            type="button"
                            className={ds.primaryButton}
                            onClick={() => setDialog('assignment')}
                          >
                            <Plus className="size-4" aria-hidden="true" />
                            Phân công soạn đề
                          </button>
                        ) : canSelectBlueprint ? (
                          <button type="button" className={ds.primaryButton} onClick={() => setDialog('blueprint')}>
                            <Layers className="size-4" /> Chọn khung đề cho đợt thi
                          </button>
                        ) : (
                          <Link to={courseBlueprintPath} className={ds.primaryButton}>
                            <ExternalLink className="size-4" aria-hidden="true" />
                            Thiết lập Khung đề thi thật
                          </Link>
                        )
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <ExamAssignmentRows
                  assignments={authors}
                  structureId={preparation.examStructureId}
                  locked={locked}
                  onCap={(assignment, count) => {
                    setCapError('')
                    setCapTarget({ assignment, count })
                  }}
                  onEdit={(assignment) => setEditingAssignment(assignment)}
                  onDelete={(assignment) => {
                    setDeleteAssignmentError('')
                    setDeletingAssignment(assignment)
                  }}
                />
              )}
            </section>
          )}
        </div>

        {dialog === 'blueprint' && (
          <FormDialog
            title="Xem khung đề"
            eyebrow="Yêu cầu chuẩn bị đề"
            icon={BookOpen}
            size="lg"
            align="center"
            onClose={() => {
              setDialog(undefined)
              setInspectedVersionId('')
              setInspectedBlueprintState(undefined)
              setSwitchBlueprintError('')
            }}
            footer={!hasActiveHandover && (
              <DialogFooter className="sm:flex-wrap">
                <Link
                  to={courseBlueprintPath}
                  className={cn(canApplyPreview ? ds.outlineButton : ds.primaryButton, 'h-auto min-h-10 py-2 text-center')}
                >
                  <ExternalLink className="size-4 shrink-0" aria-hidden="true" />
                  Chỉnh sửa tại Khung đề thi thật
                </Link>
                {canApplyPreview && (
                  <button
                    type="button"
                    disabled={switchingBlueprint}
                    className={cn(ds.primaryButton, 'h-auto min-h-10 py-2')}
                    onClick={() => void handleSwitchBlueprintVersion(displayedModalBlueprint.id)}
                  >
                    <Layers className="size-4 shrink-0" aria-hidden="true" />
                    {switchingBlueprint
                      ? 'Đang áp dụng…'
                      : `Áp dụng v${displayedModalBlueprint.version} cho đợt thi`}
                  </button>
                )}
              </DialogFooter>
            )}
          >
            <div className="space-y-3">
              {!hasActiveHandover && blueprintVersions.length > 0 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-[#0F2854]">
                    <span className="inline-flex items-center gap-2">
                      <Layers className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                      Phiên bản khung đề
                    </span>
                    {displayedModalBlueprint && (
                      displayedModalBlueprint.id === preparation.examStructureId
                        ? <span className={ds.successChip}>Đang áp dụng</span>
                        : <span className={ds.infoChip}>Xem trước</span>
                    )}
                  </div>
                  <FilterDropMenu
                    label="Chọn khung đề"
                    value={effectiveInspectedVersionId}
                    disabled={switchingBlueprint}
                    options={blueprintVersions.map((ver) => ({
                      value: ver.id,
                      label: ver.name + ' · v' + ver.version,
                      description: [
                        ver.id === preparation.examStructureId ? 'Đang áp dụng' : '',
                        ver.isActive ? 'Đang hoạt động' : 'Lịch sử',
                        ver.sectionCount + ' phần',
                        ver.totalQuestions + ' câu',
                        ver.durationMinutes + ' phút',
                      ].filter(Boolean).join(' · '),
                    }))}
                    onChange={(value) => {
                      setSwitchBlueprintError('')
                      setInspectedVersionId(value)
                    }}
                    wrapOptions
                    className="w-full min-w-0"
                  />
                </div>
              )}
              {switchBlueprintError && <ExamLoadError message={switchBlueprintError} />}
              {!preparation.examStructureId && !displayedModalBlueprint && !inspectedLoading ? (
                <EmptyState
                  compact
                  icon={Layers}
                  title="Chưa gắn Khung đề thi thật"
                  description={canSelectBlueprint ? 'Chọn một khung ở trên để xem cấu trúc và áp dụng cho đợt thi.' : 'Hãy thiết lập Khung đề trong trang chi tiết môn học.'}
                />
              ) : v3BlueprintLoading || inspectedLoading ? (
                <LoadingState label="Đang tải Khung đề…" />
              ) : displayedModalBlueprint ? (
                <>
                  <BlueprintRequestSummary
                    blueprint={displayedModalBlueprint}
                    courseCode={displayedModalBlueprint.courseCode || preparation.courseCode}
                    sessionTitle={preparation.title || data.session?.title || 'Theo kỳ thi'}
                    name={displayedModalBlueprint.name}
                    deadline={preparation.deadline}
                    setCount={preparation.requiredSetCount}
                    notes={preparation.notes}
                  >
                    <p className="text-xs text-[#1E3A5F]">
                      {displayedModalBlueprint.sections.length} phần
                      {!isEnglishCourseCode(
                        displayedModalBlueprint.courseCode || preparation.courseCode,
                        displayedModalBlueprint.academicProgramCode ?? preparation.academicProgramCode,
                      ) && (
                        <> · Dễ {displayedModalBlueprint.easyCount} · Trung bình {displayedModalBlueprint.mediumCount} · Khó {displayedModalBlueprint.hardCount}</>
                      )}
                    </p>
                  </BlueprintRequestSummary>
                  {displayedModalBlueprint.sections.length ? (
                    <BlueprintSections
                      key={displayedModalBlueprint.id}
                      numberSections
                      blueprint={displayedModalBlueprint}
                      courseCode={preparation.courseCode}
                      renderMetadata={(slot) => (
                        <BlueprintSlotMetadata blueprint={displayedModalBlueprint} slot={slot} courseCode={preparation.courseCode} />
                      )}
                    />
                  ) : (
                    <EmptyState compact icon={BookOpen} title="Khung đề chưa có phần thi hoặc vị trí chi tiết" />
                  )}
                </>
              ) : (
                <div className="space-y-3">
                  {v3BlueprintError && (
                    <ExamLoadError
                      message={v3BlueprintError}
                      onRetry={() => setBlueprintRetry((current) => current + 1)}
                    />
                  )}
                  {blueprint && !inspectedKey && (
                    <BlueprintRequestSummary
                      blueprint={blueprint}
                      courseCode={preparation.courseCode}
                      sessionTitle={preparation.title || data.session?.title || 'Theo kỳ thi'}
                      name={blueprint.name}
                      deadline={preparation.deadline}
                      setCount={preparation.requiredSetCount}
                      notes={preparation.notes}
                    >
                      {!isEnglishCourseCode(preparation.courseCode, preparation.academicProgramCode) && (
                        <p className="text-xs text-[#1E3A5F]">
                          Dễ {blueprint.easyCount} · Trung bình {blueprint.mediumCount} · Khó {blueprint.hardCount} ·{' '}
                          {blueprint.cloIds.length > 0 ? `${blueprint.cloIds.length} CLO` : 'Bất kỳ CLO hoạt động'}
                        </p>
                      )}
                    </BlueprintRequestSummary>
                  )}
                </div>
              )}
            </div>
          </FormDialog>
        )}

        {dialog === 'assignment' && !locked && (
          <ExamAssignmentDialog
            preparation={preparation}
            blueprint={blueprint}
            offeringId={data.offeringId}
            onClose={() => setDialog(undefined)}
            onSaved={() => {
              setDialog(undefined)
              refreshAll()
            }}
          />
        )}

        {capTarget && !locked && (
          <ConfirmDialog
            title="Chốt phân công khung đề cũ"
            message={`Giảm phân công của ${capTarget.assignment.lecturerName} từ ${capTarget.assignment.setCount} xuống ${capTarget.count} đề đã nộp? Hạn nộp và ghi chú được giữ nguyên.`}
            confirmLabel="Chốt phân công"
            cancelLabel="Hủy"
            pending={capping}
            onConfirm={() => void confirmCapAssignment()}
            onCancel={() => { if (!capping) setCapTarget(undefined) }}
          >
            {capError && <ExamLoadError message={capError} />}
          </ConfirmDialog>
        )}

        {editingAssignment && !locked && (
          <ExamAssignmentEditDialog
            assignment={editingAssignment}
            preparation={preparation}
            onClose={() => setEditingAssignment(undefined)}
            onSaved={() => {
              setEditingAssignment(undefined)
              refresh()
            }}
          />
        )}

        {deletingAssignment && !locked && (
          <ConfirmDialog
            title="Xác nhận gỡ phân công"
            tone="danger"
            message={`Gỡ phân công soạn ${deletingAssignment.setCount} bộ đề của giảng viên ${deletingAssignment.lecturerName}?`}
            confirmLabel="Gỡ phân công"
            cancelLabel="Hủy"
            pending={deletingBusy}
            onConfirm={() => void confirmDeleteAssignment()}
            onCancel={() => {
              if (!deletingBusy) {
                setDeletingAssignment(undefined)
                setDeleteAssignmentError('')
              }
            }}
          >
            {deleteAssignmentError && <ExamLoadError message={deleteAssignmentError} />}
          </ConfirmDialog>
        )}

        {dialog === 'delivery' && !locked && (
          <ExamDeliveryDialog
            preparation={preparation}
            papers={papers}
            onClose={() => setDialog(undefined)}
            onSaved={() => {
              setSelectedId(undefined)
              refreshAll()
            }}
          />
        )}

        {revokeTargets.length > 0 && (
          <RevokeHandedOverSetDialog
            sessionId={preparation.sessionId}
            targets={revokeTargets}
            nested={Boolean(selected)}
            onClose={() => setRevokeTargets([])}
            onRevoked={() => {
              setRevokeTargets([])
              setRevokeIds([])
              setSelectedId(undefined)
              refreshAll()
            }}
          />
        )}


        {tab === 'papers' && selected && (
          <ExamPaperReviewDrawer
            key={selected.id}
            paper={selected}
            position={selectedIndex >= 0 ? (selectedIndex + 1) + "/" + filtered.length : undefined}
            sidePanel
            sidePanelActions={effectivePaperStatus(selected) === 'HANDED_OVER' && (
              <span className="inline-flex" title={drawerRevokeReason || undefined}>
                <button
                  type="button"
                  className={cn(drawerButtons.danger, 'disabled:pointer-events-none disabled:opacity-50')}
                  disabled={Boolean(drawerRevokeReason)}
                  aria-description={drawerRevokeReason || undefined}
                  onClick={() => setRevokeTargets([{ examSetId: selected.id, setCode: selected.setCode }])}
                >
                  <Undo2 className="size-3.5" aria-hidden="true" />
                  Thu hồi đề
                </button>
              </span>
            )}
            courseCode={preparation.courseCode}
            academicProgramCode={v3Blueprint?.academicProgramCode ?? preparation.academicProgramCode}
            author={authorName(selected)}
            clos={data.clos}
            readOnly={sessionLocked}
            onClose={() => setSelectedId(undefined)}
            onPrevious={
              selectedIndex > 0 ? () => setSelectedId(filtered[selectedIndex - 1].id) : undefined
            }
            onNext={
              selectedIndex >= 0 && selectedIndex < filtered.length - 1
                ? () => setSelectedId(filtered[selectedIndex + 1].id)
                : undefined
            }
            onReviewed={reviewed}
          />
        )}
      </div>
    </DialogScope>
  )
}
