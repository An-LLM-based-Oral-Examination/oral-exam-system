import { distributionDescription } from '@/lib/examDistribution'
import { DialogScope } from '@/design/DialogContext'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { FormDialog } from '@/design/overlays'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpenCheck,
  CalendarDays,
  Clock3,
  ExternalLink,
  Eye,
  FileCheck2,
  Layers,
  Library,
  Plus,
  Send,
  Settings2,
  Undo2,
  UsersRound,
} from 'lucide-react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/common/BackLink'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ProgressBar } from '@/components/common/ProgressBar'
import { ListPagination } from '@/components/common/ListPagination'
import { toast } from '@/components/common/toastStore'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import {
  ExamBankDeliverySelector,
  RevokeHandedOverSetDialog,
} from '@/components/official-exams/ExamBankDeliverySelector'
import {
  ExamAssignmentDialog,
  ExamAssignmentEditDialog,
  ExamDeliveryDialog,
} from '@/components/official-exams/ExamPreparationDialogs'
import {
  SamplePaperCreateDialog,
  SamplePaperViewerDialog,
} from '@/components/official-exams/SamplePaperDialogs'
import { ExamPaperRows, ExamAssignmentRows } from '@/components/official-exams/ExamPreparationLists'
import {
  ExamLoadError,
  ExamRefreshButton,
  ExamStatusBadge,
} from '@/components/official-exams/ExamPreparationShared'
import { examPreparationService } from '@/services/examPreparation.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import {
  DIFFICULTY_LABELS,
  EXAM_PREPARATION_PATH,
  formatSectionHeading,
  getHandedOverSetIds,
  isDeliverable,
  isPaperHandedOver,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import {
  ARCHETYPE_BADGE_CLASSES,
  getArchetypeMeta,
  getGradingModeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
  requiresMandatoryVoiceOnly,
} from '@/lib/mf04V4Archetypes'
import { ROUTE_PATHS } from '@/routes/routePaths'
import type {
  ExamAuthoringAssignment,
  ExamPaper,
  PaperStatus,
} from '@/types/examPreparation.types'
import type {
  OfficialBlueprintDto,
  OfficialBlueprintSlotDto,
  OfficialBlueprintVersionSummaryDto,
} from '@/types/mf04V3.types'

function resolveBlueprintContextSource(
  blueprint: OfficialBlueprintDto,
  slot: OfficialBlueprintSlotDto,
): string | null {
  if (slot.contextSourceGlobalOrderIndex == null && !slot.contextSourceSlotId) return null
  for (const sec of blueprint.sections) {
    for (const candidate of sec.slots) {
      if (
        (slot.contextSourceSlotId && candidate.id === slot.contextSourceSlotId) ||
        (slot.contextSourceGlobalOrderIndex != null &&
          candidate.globalOrderIndex === slot.contextSourceGlobalOrderIndex)
      ) {
        return `Phần ${sec.orderIndex} · Vị trí ${candidate.slotOrderInSection}`
      }
    }
  }
  return slot.contextSourceGlobalOrderIndex != null
    ? `Câu ${slot.contextSourceGlobalOrderIndex}`
    : null
}

const statuses = [
  '',
  'SUBMITTED_FOR_REVIEW',
  'NEEDS_REVISION',
  'OFFICIAL',
  'REJECTED',
  'HANDED_OVER',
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
  const requestedFilter = params.get('paperStatus') ?? ''
  const filter = statuses.some((status) => status === requestedFilter) ? requestedFilter : ''
  const authorFilter = params.get('author') ?? ''
  const [dialog, setDialog] = useState<
    | 'blueprint'
    | 'assignment'
    | 'delivery'
    | 'bank-delivery'
    | 'sample-create'
    | 'sample-edit'
    | 'sample-view'
  >()
  const [revokeTarget, setRevokeTarget] = useState<{ examSetId: string; setCode: string } | null>(
    null,
  )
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
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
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
    if (!allowed || !blueprintCourseId || dialog !== 'blueprint') return
    const controller = new AbortController()
    void Promise.resolve(
      officialBlueprintService.listVersions?.(blueprintCourseId, controller.signal),
    )
      .then((list) => {
        if (!controller.signal.aborted) {
          setBlueprintVersions(Array.isArray(list) ? list : [])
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
  }, [allowed, blueprintCourseId, dialog, blueprintRetry])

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
    if (!preparation || !targetStructureId || switchBlueprintPendingRef.current) return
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
  const samplePaper = allPapers.find(
    (p) =>
      Boolean(p.isSampleSet) &&
      p.structureId === preparation?.examStructureId &&
      p.isActive &&
      p.status !== 'REJECTED',
  )
  const excludedSampleQuestionIds = allPapers
    .filter((p) => !p.isSampleSet && p.status !== 'REJECTED')
    .flatMap((p) =>
      p.questions.flatMap((q) =>
        [q.questionId, q.sourceQuestionId].filter((id): id is string => Boolean(id)),
      ),
    )
  const authors = preparation?.assignments ?? []
  const papers = allPapers.filter((p) => !p.isSampleSet && p.status !== 'DRAFT')
  const handedOverIds = useMemo(() => getHandedOverSetIds(preparation), [preparation])
  const isSessionScheduled = (data?.session?.status ?? '').trim().toLowerCase() === 'scheduled'
  const sessionLocked = !isSessionScheduled
  const locked = preparation?.status === 'HANDED_OVER' || sessionLocked
  const hasActiveHandover = preparation
    ? preparation.handedOverSets
      ? preparation.handedOverSets.length > 0
      : preparation.status === 'HANDED_OVER' || preparation.handedOverSetCount > 0
    : false
  const assignmentLocked = locked || hasActiveHandover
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
    ? Math.max(1, preparation.requiredSetCount - alreadyHandedOverCount)
    : 1
  const readyViaBank = Boolean(
    preparation &&
      isSessionScheduled &&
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

  const done = preparation.status === 'HANDED_OVER'
  const progress = done ? preparation.handedOverSetCount : preparation.approvedSetCount
  const outdatedApprovedCount = papers.filter(
    (p) =>
      p.status === 'OFFICIAL' &&
      !isPaperHandedOver(p, handedOverIds) &&
      p.structureId !== preparation.examStructureId,
  ).length
  const selectedClos = blueprint
    ? blueprint.cloIds.length > 0
      ? data.clos.filter((c) => blueprint.cloIds.includes(c.id))
      : data.clos.filter((c) => c.isActive)
    : []
  const courseBlueprintPath = `${ROUTE_PATHS.departmentHead.courses}/${encodeURIComponent(preparation.courseId)}?tab=blueprint&sessionId=${encodeURIComponent(sessionId)}`
  const suggestedMeta = [
    preparation.activeShiftCount != null ? `${preparation.activeShiftCount} ca` : null,
    preparation.maxShiftSeats != null ? `tối đa ${preparation.maxShiftSeats} ghế` : null,
  ].filter((part): part is string => Boolean(part))

  return (
    <DialogScope name={preparation.title ?? data.session?.title}>
      <div className="min-w-0 space-y-5">
        <div>
          <BackLink to={backTo} className="mb-3">
            Về danh sách
          </BackLink>
          <section className={cn(ds.section, 'overflow-hidden')}>
            <div className={cn(ds.sectionHeader, 'space-y-4 py-4')}>
              <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className={ds.sectionIconWrap}>
                      <FileCheck2 className="size-4" aria-hidden="true" />
                    </span>
                    <h1 className={cn(ds.sectionTitle, 'wrap-anywhere')}>{preparation.title}</h1>
                    <ExamStatusBadge preparation status={preparation.status} />
                  </div>
                  <p className="mt-1.5 text-sm wrap-anywhere text-[#1E3A5F]">
                    {data.course?.name ?? preparation.courseCode} ·{' '}
                    <strong className="text-[#0F2854]">{preparation.courseCode}</strong> ·{' '}
                    {preparation.semesterCode} ·{' '}
                    {data.session?.examAttemptType === 'RE' ? 'Thi lại' : 'Thi cuối kỳ'}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {samplePaper ? (
                    <button
                      type="button"
                      className={ds.outlineButton}
                      disabled={loading}
                      onClick={() => setDialog('sample-view')}
                    >
                      <Eye className="size-4" aria-hidden="true" />
                      Xem đề mẫu
                    </button>
                  ) : hasBlueprint && !locked ? (
                    <button
                      type="button"
                      className={ds.outlineButton}
                      disabled={loading}
                      onClick={() => setDialog('sample-create')}
                    >
                      <FileCheck2 className="size-4" aria-hidden="true" />
                      Tạo đề mẫu
                    </button>
                  ) : null}
                  {preparation.examStructureId || blueprint ? (
                    <button
                      type="button"
                      className={ds.outlineButton}
                      disabled={loading}
                      onClick={() => setDialog('blueprint')}
                    >
                      <Settings2 className="size-4" aria-hidden="true" />
                      Xem khung đề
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

              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-[#7FA7D1] bg-white px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.06)]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E3A5F]">
                      Tiến độ
                    </span>
                    <span className="text-xs font-bold text-[#1C4D8D] tabular-nums">
                      {progress}/{preparation.requiredSetCount} đề{' '}
                      {done ? 'đã bàn giao' : 'đã duyệt'}
                    </span>
                  </div>
                  <div className="mt-2">
                    <ProgressBar
                      aria-label="Tiến độ chuẩn bị đề"
                      value={progress}
                      max={Math.max(1, preparation.requiredSetCount)}
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-[#7FA7D1] bg-white px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.06)]">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E3A5F]">
                    Yêu cầu bộ đề
                  </span>
                  <p className="mt-1 text-sm font-bold text-[#0F2854]">
                    {preparation.requiredSetCount} bộ đề
                    {preparation.suggestedRequiredSetCount != null &&
                      preparation.suggestedRequiredSetCount > 0 && (
                        <span className="ml-1.5 text-xs font-medium text-[#1E3A5F]">
                          ({preparation.isSetCountEstimate ? 'Dự kiến' : 'Gợi ý'}: {preparation.suggestedRequiredSetCount}
                          {suggestedMeta.length > 0 ? ` · ${suggestedMeta.join(' · ')}` : ''})
                        </span>
                      )}
                  </p>
                  <p className="text-xs">{distributionDescription(preparation.examDistributionMode)}</p>
                  {samplePaper && (
                    <p className="mt-0.5 truncate text-xs font-semibold text-[#1C4D8D]">
                      Đề mẫu: {samplePaper.setCode} ({samplePaper.questions.length} câu)
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-[#7FA7D1] bg-white px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.06)]">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E3A5F]">
                    Khung đề
                  </span>
                  {v3Blueprint ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-[#0F2854]">
                        v{v3Blueprint.version} · {v3Blueprint.sections.length} Phần ·{' '}
                        {v3Blueprint.totalQuestions} câu · {v3Blueprint.durationMinutes}p
                      </p>
                      {!isEnglishCourseCode(v3Blueprint.courseCode || preparation.courseCode) && (
                        <p className="mt-0.5 text-xs text-[#1E3A5F]">
                          Dễ {v3Blueprint.easyCount} / TB {v3Blueprint.mediumCount} / Khó{' '}
                          {v3Blueprint.hardCount}
                        </p>
                      )}
                    </>
                  ) : hasBlueprint && blueprint ? (
                    <>
                      <p className="mt-1 text-sm font-bold text-[#0F2854]">
                        {blueprint.totalQuestions} câu · {blueprint.durationMinutes}p
                      </p>
                      {!isEnglishCourseCode(preparation.courseCode) && (
                        <p className="mt-0.5 text-xs text-[#1E3A5F]">
                          Dễ {blueprint.easyCount} / TB {blueprint.mediumCount} / Khó{' '}
                          {blueprint.hardCount}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                      Chưa thiết lập Khung đề
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-[#7FA7D1] bg-white px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.06)]">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E3A5F]">
                    Thời hạn
                  </span>
                  <p className="mt-1 flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                    <Clock3 className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    Hạn: {preparationDate(preparation.deadline)}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#1E3A5F]">
                    {data.session && (
                      <span className="inline-flex items-center gap-1">
                        <CalendarDays className="size-3 shrink-0 text-[#49698C]" aria-hidden="true" />
                        Thi:{' '}
                        {Number.isFinite(Date.parse(data.session.examDate))
                          ? new Date(data.session.examDate).toLocaleDateString('vi-VN', {
                              timeZone: 'Asia/Ho_Chi_Minh',
                            })
                          : '—'}
                      </span>
                    )}
                    {preparation.handedOverAt && hasActiveHandover && (
                      <span className="font-semibold text-[#14765e]">
                        Đã bàn giao {preparationDate(preparation.handedOverAt)}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {(preparation.notes ||
                preparation.hasShiftDurationMismatch ||
                (preparation.isUsingOutdatedBlueprint && preparation.activeCourseBlueprintId)) && (
                <div className="space-y-2">
                  {preparation.isUsingOutdatedBlueprint && preparation.activeCourseBlueprintId && (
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
                          {hasActiveHandover
                            ? 'Rút các bộ đề đã bàn giao để đổi phiên bản Khung đề.'
                            : 'Đợt thi đã khóa, không thể đổi phiên bản Khung đề.'}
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
                className="grid grid-cols-2 gap-1 rounded-[16px] border border-[#82aedb]/55 bg-white/85 p-1 shadow-[0_4px_10px_rgba(15,40,84,0.08)]"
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
                      'flex min-h-9 items-center justify-center gap-2 rounded-[12px] px-3 py-1.5 text-sm font-bold transition',
                      tab === t.id
                        ? 'bg-[#1C4D8D] text-white shadow-[0_6px_14px_rgba(28,77,141,0.24)]'
                        : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
                    )}
                  >
                    <t.icon className="size-4" aria-hidden="true" />
                    {t.label}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>

        {error && <ExamLoadError message={error} onRetry={refresh} />}

        <div id="preparation-panel" role="tabpanel" aria-labelledby={`preparation-tab-${tab}`}>
          {tab === 'papers' ? (
            <section className={ds.section}>
              <SectionHeader
                icon={BookOpenCheck}
                title="Danh sách bộ đề"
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
                    {isSessionScheduled && (
                      <button
                        type="button"
                        className={ds.outlineButton}
                        disabled={loading}
                        onClick={() => setDialog('bank-delivery')}
                      >
                        <Library className="size-4" aria-hidden="true" />
                        {done ? 'Bàn giao bổ sung từ kho' : 'Chọn từ kho đề'}
                      </button>
                    )}
                    {!locked && (
                      <button
                        type="button"
                        className={ds.primaryButton}
                        disabled={loading || (!readyViaBank && eligible.length < remainingNeeded)}
                        title={
                          readyViaBank
                            ? 'Đã có bộ đề chính thức hợp lệ trong Ngân hàng môn — mở chọn từ kho để bàn giao'
                            : eligible.length < remainingNeeded
                              ? `Cần ${remainingNeeded} đề đã duyệt theo cấu trúc hiện tại`
                              : undefined
                        }
                        onClick={() => setDialog(readyViaBank ? 'bank-delivery' : 'delivery')}
                      >
                        <Send className="size-4" aria-hidden="true" />
                        Bàn giao ({deliveryReadyCount}/{remainingNeeded})
                      </button>
                    )}
                  </div>
                }
              />
              <div className="px-4 pt-3 sm:px-5">
                <StatusTabs
                  label="Trạng thái bộ đề"
                  value={filter}
                  options={statuses.map((status) => ({
                    value: status,
                    label: status ? PAPER_LABELS[status] : 'Tất cả',
                    count: matching.filter(
                      (p) => !status || effectivePaperStatus(p) === status,
                    ).length,
                    dotClass: ['OFFICIAL', 'HANDED_OVER'].includes(status)
                      ? 'bg-[#16836a]'
                      : ['REJECTED', 'NEEDS_REVISION'].includes(status)
                        ? 'bg-[#c2415b]'
                        : 'bg-[#d99a10]',
                  }))}
                  onChange={(v) => change('paperStatus', v)}
                />
              </div>
              {preparation.handedOverSets && preparation.handedOverSets.length > 0 && (
                <div className="px-4 pt-3 sm:px-5">
                  <div className="rounded-xl border border-[#b8e3d5] bg-[#f4fbf8] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-[#0F2854]">
                        Bộ đề đã bàn giao ({preparation.handedOverSets.length})
                      </h3>
                    </div>
                    <div className="mt-2 divide-y divide-[#d4ece3]">
                      {preparation.handedOverSets.map((setItem) => (
                        <div
                          key={setItem.sessionSetId}
                          className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-[#0F2854]">{setItem.setCode}</strong>
                            <span className={ds.infoChip}>v{setItem.structureVersion}</span>
                            <span className={ds.mutedChip}>
                              {setItem.sourceType === 'FROM_BANK' ? 'Từ kho đề' : 'Soạn theo kỳ'}
                            </span>
                            <span className="text-xs text-[#1E3A5F]">
                              {setItem.ticketCount} vé · {preparationDate(setItem.handedOverAt)}
                            </span>
                          </div>
                          {isSessionScheduled && (
                            <button
                              type="button"
                              disabled={!setItem.canRevoke}
                              title={
                                setItem.canRevoke
                                  ? `Rút bộ đề ${setItem.setCode} khỏi kỳ thi`
                                  : 'Không thể rút vì đã có vé thi sử dụng bộ đề này'
                              }
                              className={cn(
                                ds.outlineButton,
                                'h-8 border-[#c2415b] px-2.5 text-xs text-[#9f1239] disabled:border-[#CBD8E6] disabled:text-[#1E3A5F] disabled:opacity-45',
                              )}
                              onClick={() =>
                                setRevokeTarget({
                                  examSetId: setItem.examSetId,
                                  setCode: setItem.setCode,
                                })
                              }
                            >
                              <Undo2 className="size-3.5" aria-hidden="true" />
                              Rút đề
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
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
                          ? 'Thiết lập khung đề trước khi phân công.'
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
                    structureId={preparation.examStructureId}
                    selectedId={selectedId}
                    authorName={authorName}
                    onSelect={setSelectedId}
                  />
                  <ListPagination
                    label="Phân trang bộ đề"
                    page={page}
                    pageCount={pageCount}
                    onPageChange={(n) => {
                      const next = new URLSearchParams(params)
                      next.set('page', String(n))
                      setParams(next, { replace: true })
                    }}
                  />
                </>
              )}
            </section>
          ) : (
            <section className={ds.section}>
              <SectionHeader
                icon={UsersRound}
                title="Phân công soạn đề"
                badge={`${authors.length} phân công`}
                action={
                  <div className="flex items-center gap-2">
                    <ExamRefreshButton onClick={refreshAll} busy={loading} />
                    {isSessionScheduled && (authors.length > 0 || done) && (
                      <button
                        type="button"
                        className={ds.primaryButton}
                        disabled={!hasBlueprint || loading}
                        onClick={() => setDialog('assignment')}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        {done ? 'Giao thêm giảng viên' : 'Phân công soạn đề'}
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
                  locked={assignmentLocked}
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
            title={
              displayedModalBlueprint
                ? `Khung đề v${displayedModalBlueprint.version}: ${displayedModalBlueprint.name}`
                : blueprint
                  ? `Khung đề: ${blueprint.name}`
                  : 'Khung đề thi thật'
            }
            eyebrow={preparation.courseCode}
            icon={Layers}
            size="3xl"
            maxHeight="max-h-[min(92dvh,840px)]"
            onClose={() => {
              setDialog(undefined)
              setInspectedVersionId('')
              setInspectedBlueprintState(undefined)
              setSwitchBlueprintError('')
            }}
            footer={
              <div className="flex flex-wrap items-center justify-end gap-2">
                {isSessionScheduled &&
                  !hasActiveHandover &&
                  displayedModalBlueprint &&
                  displayedModalBlueprint.id !== preparation.examStructureId && (
                    <button
                      type="button"
                      disabled={switchingBlueprint}
                      className={ds.primaryButton}
                      onClick={() =>
                        void handleSwitchBlueprintVersion(displayedModalBlueprint.id)
                      }
                    >
                      <Layers className="size-4" aria-hidden="true" />
                      {switchingBlueprint
                        ? 'Đang áp dụng…'
                        : `Áp dụng v${displayedModalBlueprint.version} cho đợt thi`}
                    </button>
                  )}
                <Link
                  to={courseBlueprintPath}
                  className={
                    displayedModalBlueprint &&
                    displayedModalBlueprint.id !== preparation.examStructureId &&
                    isSessionScheduled &&
                    !hasActiveHandover
                      ? ds.outlineButton
                      : ds.primaryButton
                  }
                >
                  <ExternalLink className="size-4" aria-hidden="true" />
                  Chỉnh sửa tại Khung đề thi thật
                </Link>
              </div>
            }
          >
            <div className="space-y-3.5">
              {blueprintVersions.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F4F9FD] px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor="prep-blueprint-version-select"
                      className="text-xs font-bold text-[#0F2854]"
                    >
                      Phiên bản Khung đề:
                    </label>
                    <select
                      id="prep-blueprint-version-select"
                      value={effectiveInspectedVersionId}
                      onChange={(e) => {
                        setSwitchBlueprintError('')
                        setInspectedVersionId(e.target.value)
                      }}
                      className={cn(ds.field, 'h-8 min-w-[240px] text-xs')}
                    >
                      {blueprintVersions.map((ver) => (
                        <option key={ver.id} value={ver.id}>
                          v{ver.version} · {ver.name}
                          {ver.id === preparation.examStructureId ? ' (Đang áp dụng cho đợt thi)' : ''}
                          {ver.isActive ? ' [Bản hoạt động]' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  {hasActiveHandover && (
                    <span className="text-[11px] font-medium text-[#855209]">
                      Đã bàn giao đề — rút đề trước khi chuyển phiên bản.
                    </span>
                  )}
                </div>
              )}
              {switchBlueprintError && <ExamLoadError message={switchBlueprintError} />}
              {!preparation.examStructureId && !displayedModalBlueprint ? (
                <EmptyState
                  compact
                  icon={Layers}
                  title="Chưa gắn Khung đề thi thật"
                  description="Hãy thiết lập Khung đề trong trang chi tiết môn học."
                />
              ) : v3BlueprintLoading || inspectedLoading ? (
                <LoadingState label="Đang tải Khung đề…" />
              ) : displayedModalBlueprint ? (
                <div className="space-y-3.5">
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E3A5F]">
                    <span className={ds.infoChip}>v{displayedModalBlueprint.version}</span>
                    <span className="inline-flex items-center gap-1 font-bold text-[#0F2854]">
                      <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                      {displayedModalBlueprint.durationMinutes} phút
                    </span>
                    <span className="text-[#9EB7D2]">·</span>
                    <span className="font-bold text-[#0F2854]">
                      {displayedModalBlueprint.sections.length} Phần ·{' '}
                      {displayedModalBlueprint.totalQuestions} câu hỏi
                    </span>
                    {!isEnglishCourseCode(
                      displayedModalBlueprint.courseCode || preparation.courseCode,
                    ) && (
                      <>
                        <span className="text-[#9EB7D2]">·</span>
                        <span>
                          Dễ {displayedModalBlueprint.easyCount} / TB{' '}
                          {displayedModalBlueprint.mediumCount} / Khó{' '}
                          {displayedModalBlueprint.hardCount}
                        </span>
                      </>
                    )}
                    <span className="text-[#9EB7D2]">·</span>
                    <span>Khảo thí yêu cầu {preparation.requiredSetCount} bộ đề</span>
                  </div>
                  {displayedModalBlueprint.sections.length === 0 ? (
                    <p className="rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-3 text-xs text-[#1E3A5F]">
                      Khung đề chưa có Phần thi hoặc Vị trí chi tiết.
                    </p>
                  ) : (
                    <div
                      className={cn(
                        'grid gap-3.5',
                        displayedModalBlueprint.sections.length >= 2 && 'lg:grid-cols-2',
                      )}
                    >
                      {displayedModalBlueprint.sections.map((sec) => (
                        <div
                          key={sec.id}
                          className="flex flex-col rounded-xl border border-[#CBD8E6] bg-white p-3.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2ECF5] pb-2">
                            <h4 className="text-sm font-bold text-[#0F2854]">
                              {formatSectionHeading(sec.orderIndex, sec.title)}
                            </h4>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={ds.infoChip}>{sec.durationMinutes} phút</span>
                            </div>
                          </div>
                          {sec.description && (
                            <p className="mt-1.5 text-xs text-[#1E3A5F]">{sec.description}</p>
                          )}
                          {sec.scoringRuleNotes?.trim() && (
                            <p className="mt-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                              <strong className="text-[#0F2854]">Quy chế chấm: </strong>
                              {sec.scoringRuleNotes}
                            </p>
                          )}
                          {sec.authoringGuidelineNotes?.trim() && (
                            <p className="mt-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                              <strong className="text-[#0F2854]">Quy chuẩn soạn đề: </strong>
                              {sec.authoringGuidelineNotes}
                            </p>
                          )}
                          <div className="mt-2 divide-y divide-[#EEF3F8]">
                            {sec.slots.map((slot) => {
                              const slotArch = normalizeQuestionArchetype(slot.archetypeCode)
                              const slotMeta = getArchetypeMeta(slotArch)
                              const sourceRef = resolveBlueprintContextSource(
                                displayedModalBlueprint,
                                slot,
                              )
                              const minSub = slot.minSubItems ?? 0
                              const maxSub = slot.maxSubItems ?? 0
                              return (
                                <div key={slot.id} className="space-y-1.5 py-2 text-xs text-[#1E3A5F]">
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                      {isEnglishCourseCode(
                                        displayedModalBlueprint.courseCode ||
                                          preparation.courseCode,
                                      ) ? (
                                        <strong className="text-[#0F2854]">
                                          Câu {slot.globalOrderIndex}: {slot.questionTypeName}
                                        </strong>
                                      ) : (
                                        <>
                                          <strong className="text-[#0F2854]">
                                            Câu {slot.globalOrderIndex}:
                                          </strong>{' '}
                                          {slot.questionTypeName} ·{' '}
                                          {DIFFICULTY_LABELS[slot.difficulty] ?? slot.difficulty} ·{' '}
                                          {slot.bloomLevel ?? 'Mức Bloom linh hoạt'} ·{' '}
                                          {slot.cloCode ?? 'Bất kỳ CLO'}
                                        </>
                                      )}
                                    </div>
                                    <span className={cn(ds.successChip, 'shrink-0 tabular-nums')}>
                                      {slot.maxPoints.toFixed(2)} đ
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1">
                                    <span className={ARCHETYPE_BADGE_CLASSES[slotMeta.badgeTone]}>
                                      {slotMeta.shortLabel}
                                    </span>
                                    {slot.itemGroups?.map((group) => (
                                      <span key={group.code} className={ds.infoChip}>
                                        {group.passageCount != null
                                          ? `${group.label} · ${group.passageCount} đoạn · ${group.count} từ`
                                          : `${group.label} · ${group.count} câu × ${group.weight}`}
                                      </span>
                                    ))}
                                    {slot.roleplayRules && (
                                      <span className={ds.infoChip}>
                                        Hai vai · {slot.roleplayRules.minCues}–
                                        {slot.roleplayRules.maxCues} gợi ý
                                      </span>
                                    )}
                                    {maxSub > 0 && (
                                      <span className={ds.infoChip}>
                                        {minSub === maxSub
                                          ? `${minSub} câu con`
                                          : `${minSub}–${maxSub} câu con`}
                                      </span>
                                    )}
                                    {slotArch !== 'TEXT_WRITING' && (
                                      <span className={ds.mutedChip}>
                                        Ghi lại {slot.maxReRecordings ?? 1} lần ·{' '}
                                        {slot.allowRecordingPlayback === false
                                          ? 'Không nghe lại'
                                          : 'Được nghe lại'}
                                      </span>
                                    )}
                                    {slot.maxAudioPlays != null && (
                                      <span className={ds.infoChip}>
                                        Audio tối đa {slot.maxAudioPlays} lần
                                      </span>
                                    )}
                                    {slot.allowNotepad && <span className={ds.mutedChip}>Bảng nháp</span>}
                                    {!slotMeta.isSimpleStandard &&
                                      slot.keepStimulusVisible === false && (
                                        <span className={ds.mutedChip}>Ẩn ngữ liệu khi trả lời</span>
                                      )}
                                    {sourceRef && (
                                      <span className={ds.infoChip}>Đối chiếu từ {sourceRef}</span>
                                    )}
                                    {slot.gradingMode &&
                                      (!slotMeta.isSimpleStandard ||
                                        slot.gradingMode !== 'TRANSCRIPT_RUBRIC') && (
                                        <span className={ds.mutedChip}>
                                          {getGradingModeMeta(slot.gradingMode).shortLabel}
                                        </span>
                                      )}
                                    {slotArch === 'TEXT_WRITING' ? (
                                      <span className={ds.successChip}>Không ghi âm</span>
                                    ) : (
                                      <span className={ds.mutedChip}>
                                        {requiresMandatoryVoiceOnly(
                                          slotArch,
                                          slot.gradingMode ?? slotMeta.defaultGradingMode,
                                        )
                                          ? 'Bắt buộc ghi âm'
                                          : slot.inputMode === 'VoiceOnly'
                                            ? 'Chỉ ghi âm'
                                            : `Sửa nhận diện ${slot.transcriptBufferSeconds ?? 60}s`}
                                      </span>
                                    )}
                                    {slotArch !== 'TEXT_WRITING' && slot.hasFollowUp && (
                                      <span className={ds.infoChip}>
                                        Câu hỏi phụ tối đa {slot.maxFollowUpQuestions}
                                      </span>
                                    )}
                                  </div>
                                  {slot.scoringRuleNotes?.trim() && (
                                    <p className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                                      <strong className="text-[#0F2854]">Quy chế chấm riêng: </strong>
                                      {slot.scoringRuleNotes}
                                    </p>
                                  )}
                                  {slot.authoringGuidelineNotes?.trim() && (
                                    <p className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-[11px] whitespace-pre-wrap text-[#1E3A5F]">
                                      <strong className="text-[#0F2854]">
                                        Quy chuẩn soạn đề riêng:{' '}
                                      </strong>
                                      {slot.authoringGuidelineNotes}
                                    </p>
                                  )}
                                </div>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {v3BlueprintError && (
                    <ExamLoadError
                      message={v3BlueprintError}
                      onRetry={() => setBlueprintRetry((current) => current + 1)}
                    />
                  )}
                  {blueprint && (
                    <div className="flex flex-wrap gap-2 rounded-xl border border-[#CBD8E6] bg-white p-3.5">
                      <span className={ds.infoChip}>{blueprint.totalQuestions} câu hỏi</span>
                      <span className={ds.infoChip}>{blueprint.durationMinutes} phút</span>
                      {!isEnglishCourseCode(preparation.courseCode) && (
                        <>
                          <span className={ds.infoChip}>
                            Dễ {blueprint.easyCount} / TB {blueprint.mediumCount} / Khó{' '}
                            {blueprint.hardCount}
                          </span>
                          <span className={ds.infoChip}>
                            {blueprint.cloIds.length > 0
                              ? `${blueprint.cloIds.length} CLO`
                              : 'Bất kỳ CLO hoạt động'}
                          </span>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </FormDialog>
        )}

        {dialog === 'assignment' && (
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

        {editingAssignment && !assignmentLocked && (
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

        {deletingAssignment && !assignmentLocked && (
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

        {dialog === 'delivery' && (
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

        {dialog === 'bank-delivery' && (
          <ExamBankDeliverySelector
            preparation={preparation}
            onClose={() => setDialog(undefined)}
            onDelivered={() => {
              setSelectedId(undefined)
              refreshAll()
            }}
          />
        )}

        {revokeTarget && (
          <RevokeHandedOverSetDialog
            sessionId={preparation.sessionId}
            examSetId={revokeTarget.examSetId}
            setCode={revokeTarget.setCode}
            onClose={() => setRevokeTarget(null)}
            onRevoked={() => {
              setRevokeTarget(null)
              refreshAll()
            }}
          />
        )}

        {(dialog === 'sample-create' || (dialog === 'sample-edit' && samplePaper)) &&
          preparation.examStructureId && (
            <SamplePaperCreateDialog
              key={dialog === 'sample-edit' ? `edit-${samplePaper?.id}` : 'sample-create'}
              courseId={preparation.courseId}
              courseCode={preparation.courseCode}
              structureId={preparation.examStructureId}
              sessionId={preparation.sessionId}
              blueprint={v3Blueprint}
              clos={selectedClos.length > 0 ? selectedClos : data.clos}
              excludedQuestionIds={excludedSampleQuestionIds}
              initialPaper={dialog === 'sample-edit' ? samplePaper : undefined}
              onClose={() => setDialog(undefined)}
              onSaved={refresh}
            />
          )}

        {dialog === 'sample-view' && samplePaper && (
          <SamplePaperViewerDialog
            paper={samplePaper}
            blueprint={v3Blueprint}
            clos={data.clos}
            canEdit={!locked}
            canDelete={!locked}
            onEdit={() => setDialog('sample-edit')}
            onClose={() => setDialog(undefined)}
            onDeleted={refresh}
          />
        )}

        {selected && (
          <ExamPaperReviewDrawer
            key={selected.id}
            paper={selected}
            courseCode={preparation.courseCode}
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
