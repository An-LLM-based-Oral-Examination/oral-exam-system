import { ErrorState } from '@/components/common/ErrorState'
import { DialogScope } from '@/design/DialogContext'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  BookOpenCheck,
  Check,
  Clock3,
  FilePenLine,
  Layers,
  Plus,
  Send,
  Settings2,
  Trash2,
  X,
} from 'lucide-react'
import { useParams } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { SectionHeader } from '@/design/ui'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/common/BackLink'
import { StatusTabs } from '@/components/common/StatusTabs'
import { RowListPagination } from '@/components/common/ListPagination'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { ProgressBar } from '@/components/common/ProgressBar'
import { toast } from '@/components/common/toastStore'
import { ExamLoadError, ExamRefreshButton } from '@/components/official-exams/ExamPreparationShared'
import { ExamPaperRows } from '@/components/official-exams/ExamPreparationLists'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import { ExamPaperAuthoringDialog } from '@/components/official-exams/ExamPaperAuthoringDialog'
import { ExamBlueprintDialog } from '@/components/official-exams/ExamPreparationDialogs'
import {
  DIFFICULTY_LABELS,
  getHandedOverSetIds,
  isPaperHandedOver,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import {
  formatSectionHeading,
  paperReady,
  resolveBlueprintActiveClos,
} from '@/lib/examPaperAuthoring'
import {
  getArchetypeMeta,
  getGradingModeMeta,
  isEnglishCourseCode,
  normalizeQuestionArchetype,
} from '@/lib/mf04V4Archetypes'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { AvailablePaperQuestion, ExamPaper } from '@/types/examPreparation.types'
import type { CourseQuestionTypeDto, OfficialBlueprintDto } from '@/types/mf04V3.types'
export function ExamAuthoringDetailPage() {
  const { sessionId = '', assignmentId = '' } = useParams()
  const { user } = useAuth()
  const allowed = user?.role === 'Instructor'
  const { data, loading, error, refresh } = useExamPreparationDetail(sessionId, allowed, 'lecturer')
  const [status, setStatus] = useState('')
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<string>()
  const [editing, setEditing] = useState<string | null>()
  const [showBlueprint, setShowBlueprint] = useState(false)
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [submitIds, setSubmitIds] = useState<string[]>()
  const [submitError, setSubmitError] = useState('')
  const [deletingPaper, setDeletingPaper] = useState<ExamPaper>()
  const [deleteError, setDeleteError] = useState('')
  const [busy, setBusy] = useState(false)
  const [availableUsageState, setAvailableUsageState] = useState<{
    scopeKey: string
    rows: AvailablePaperQuestion[]
  }>({ scopeKey: '', rows: [] })
  const [metaState, setMetaState] = useState<{
    scopeKey: string
    officialBlueprint: OfficialBlueprintDto | null
    questionTypes: CourseQuestionTypeDto[]
    blueprintError: string
  }>({ scopeKey: '', officialBlueprint: null, questionTypes: [], blueprintError: '' })
  const pending = useRef(false)
  const loadedCourseId = data?.preparation?.courseId
  const loadedAssignment = data?.preparation
    ? data.preparation.assignments.find((a) => a.id === assignmentId && a.lecturerId === user?.id)
    : undefined
  const loadedStructureId = loadedAssignment?.structureId
  const [metaRevision, setMetaRevision] = useState(0)
  const retryBlueprint = () => setMetaRevision((value) => value + 1)
  const metaScopeKey =
    loadedCourseId && loadedStructureId ? `${loadedCourseId}:${loadedStructureId}:${metaRevision}` : ''
  const metaLoading = Boolean(metaScopeKey) && metaState.scopeKey !== metaScopeKey
  const officialBlueprint =
    metaScopeKey && metaState.scopeKey === metaScopeKey ? metaState.officialBlueprint : null
  const blueprintFetchError =
    metaScopeKey && metaState.scopeKey === metaScopeKey ? metaState.blueprintError : ''
  const questionTypes =
    metaScopeKey && metaState.scopeKey === metaScopeKey ? metaState.questionTypes : []
  useEffect(() => {
    if (!loadedCourseId || !loadedStructureId || !metaScopeKey) return
    const controller = new AbortController()
    let blueprintError = ''
    void Promise.all([
      typeof officialBlueprintService.getVersion === 'function'
        ? officialBlueprintService
            .getVersion(loadedCourseId, loadedStructureId, controller.signal)
            .catch((err: unknown) => {
              if (!controller.signal.aborted) {
                blueprintError = preparationError(err)
              }
              return null
            })
        : Promise.resolve(null),
      typeof courseQuestionTypeService.list === 'function'
        ? courseQuestionTypeService.list(loadedCourseId, false, controller.signal).catch(() => [])
        : Promise.resolve([]),
    ]).then(([bp, qts]) => {
      if (!controller.signal.aborted) {
        setMetaState({
          scopeKey: metaScopeKey,
          officialBlueprint: bp,
          questionTypes: qts.filter((qt) => qt.isActive),
          blueprintError,
        })
      }
    })
    return () => controller.abort()
  }, [loadedCourseId, loadedStructureId, metaScopeKey])
  const deadline = Date.parse(loadedAssignment?.deadline ?? '')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!Number.isFinite(deadline) || deadline <= now) return
    const timer = window.setTimeout(() => setNow(Date.now()), Math.min(2_147_483_647, Math.max(0, deadline - Date.now())))
    return () => window.clearTimeout(timer)
  }, [deadline, now])
  const firstDraftId = loadedAssignment
    ? data?.papers.find(
        (p) =>
          !p.isSampleSet &&
          p.assignmentId === loadedAssignment.id &&
          p.isActive &&
          ['DRAFT', 'NEEDS_REVISION'].includes(p.status),
      )?.id
    : undefined
  const usageScopeKey =
    sessionId && loadedStructureId && firstDraftId
      ? `${sessionId}:${loadedStructureId}:${firstDraftId}`
      : ''
  useEffect(() => {
    if (
      !sessionId ||
      !loadedStructureId ||
      !firstDraftId ||
      !usageScopeKey ||
      typeof service.availableQuestions !== 'function'
    ) {
      return
    }
    let active = true
    void service
      .availableQuestions(loadedStructureId, sessionId, undefined, firstDraftId)
      .then((rows) => {
        if (active && Array.isArray(rows)) {
          setAvailableUsageState({ scopeKey: usageScopeKey, rows })
        }
      })
      .catch(() => {
        // Không chặn trang danh sách nếu kiểm tra câu vàng tạm thời thất bại
      })
    return () => {
      active = false
    }
  }, [firstDraftId, loadedStructureId, sessionId, usageScopeKey])
  const yellowUsageMap = useMemo(() => {
    const map = new Map<string, AvailablePaperQuestion>()
    const rows =
      usageScopeKey && availableUsageState.scopeKey === usageScopeKey
        ? availableUsageState.rows
        : []
    for (const row of rows) {
      map.set(row.questionId, row)
      if (row.sourceQuestionId) map.set(row.sourceQuestionId, row)
    }
    return map
  }, [availableUsageState, usageScopeKey])
  const back = (
    <BackLink to="/lecturer/exam-authoring" className="mb-3">
      Về danh sách
    </BackLink>
  )
  if (!allowed) return <ExamLoadError message="Bạn không có quyền soạn đề thi." />
  if (!data)
    return (
      <div>
        {back}
        <section className={ds.section}>
          <SectionHeader icon={FilePenLine} title="Chi tiết phân công" />
          {loading ? (
            <SectionListLoading label="Đang tải phân công…" />
          ) : (
            <SectionListError title="Không tải được chi tiết phân công" onRetry={refresh} />
          )}
        </section>
      </div>
    )
  const prep = data.preparation
  const assignment = prep?.assignments.find(
    (a) => a.id === assignmentId && a.lecturerId === user?.id,
  )
  if (!prep || !assignment)
    return (
      <div>
        {back}
        <EmptyState
          icon={FilePenLine}
          title="Không tìm thấy phân công"
          description="Phân công không tồn tại hoặc không thuộc tài khoản của bạn."
        />
      </div>
    )
  const blueprint = { ...assignment.blueprint, id: assignment.structureId }
  const clos = resolveBlueprintActiveClos(data.clos, blueprint, officialBlueprint)
  const hasOpenCloSlot =
    (officialBlueprint?.sections?.some((sec) => sec.slots.some((sl) => !sl.cloId)) ?? false) ||
    blueprint.cloIds.length === 0
  const handedOverSetIds = getHandedOverSetIds(prep)
  const papers = data.papers.filter(
    (p) => !p.isSampleSet && p.assignmentId === assignment.id && p.isActive,
  )
  const approved = papers.filter(
    (p) => p.status === 'OFFICIAL' || isPaperHandedOver(p, handedOverSetIds),
  ).length
  const locked =
    data.session?.status !== 'scheduled' ||
    (prep.status === 'HANDED_OVER' && approved >= assignment.setCount)
  const committed = papers.filter(
    (p) =>
      ['OFFICIAL', 'SUBMITTED_FOR_REVIEW'].includes(p.status) ||
      isPaperHandedOver(p, handedOverSetIds),
  ).length
  const isEnglishCourse = isEnglishCourseCode(
    officialBlueprint?.courseCode ?? prep.courseCode,
    officialBlueprint?.academicProgramCode ?? prep.academicProgramCode,
  )
  const ready = papers.filter(
    (p) => p.status === 'DRAFT' && paperReady(p, blueprint, clos, officialBlueprint, prep.courseCode),
  )
  const expectedTotalQuestions =
    officialBlueprint?.sections && officialBlueprint.sections.length > 0
      ? officialBlueprint.sections.reduce((sum, sec) => sum + sec.slots.length, 0)
      : blueprint.totalQuestions
  const readyIdSet = new Set(ready.map((p) => p.id))
  const neededCount = Math.max(0, assignment.setCount - committed)
  const expired = !(deadline > now)
  const submissionOpen = !locked && !expired && neededCount > 0
  const hasExtraReadyDrafts = ready.length > neededCount
  const checkedReady = ready.filter((p) => checkedIds.includes(p.id))
  const defaultSubmitBatch =
    status === 'DRAFT'
      ? checkedReady
      : hasExtraReadyDrafts
        ? ready.slice(0, neededCount)
        : ready
  const sendable = defaultSubmitBatch
  const validSelection = (ids: string[]) => submissionOpen && ids.length === neededCount &&
    new Set(ids).size === neededCount && ids.every(id => readyIdSet.has(id))
  const canSubmit =
    submissionOpen &&
    !loading &&
    !metaLoading &&
    sendable.length > 0 &&
    sendable.length === neededCount
  function getDraftIncompleteLabel(paper: ExamPaper): string | null {
    if (paper.status !== 'DRAFT' || readyIdSet.has(paper.id)) return null
    if (expectedTotalQuestions > 0 && paper.questions.length < expectedTotalQuestions) {
      return `Thiếu ${expectedTotalQuestions - paper.questions.length}/${expectedTotalQuestions} câu`
    }
    return 'Chưa đủ điều kiện gửi'
  }
  const matchesStatusTab = (p: ExamPaper, tabValue: string) =>
    !tabValue
      ? true
      : tabValue === 'HANDED_OVER'
        ? isPaperHandedOver(p, handedOverSetIds)
        : p.status === tabValue
  const filtered = papers.filter((p) => matchesStatusTab(p, status))
  const pageCount = Math.max(1, Math.ceil(filtered.length / SECTION_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const selected = papers.find((p) => p.id === selectedId)
  const selectedIndex = filtered.findIndex((p) => p.id === selectedId)
  function paperYellowSummary(p: ExamPaper) {
    const total = blueprint.totalQuestions || p.questions.length
    const matchedYellowCount = p.questions.filter((q) => {
      const originKey = q.sourceQuestionId ?? q.questionId
      return Boolean(
        yellowUsageMap.get(originKey)?.isYellowPendingByOtherLecturer ||
          yellowUsageMap.get(q.questionId)?.isYellowPendingByOtherLecturer,
      )
    }).length
    const yellowCount =
      yellowUsageMap.size > 0
        ? matchedYellowCount
        : (p.yellowOverlapQuestionCount ??
          (typeof p.yellowOverlapRatio === 'number'
            ? Math.round(p.yellowOverlapRatio * total)
            : 0))
    const ratio = total > 0 ? yellowCount / total : 0
    return {
      setCode: p.setCode,
      yellowCount,
      total,
      ratio,
      percent: Math.round(ratio * 100),
    }
  }
  const exceedingDraftPapers = papers
    .filter((p) => ['DRAFT', 'NEEDS_REVISION'].includes(p.status))
    .map(paperYellowSummary)
    .filter((summary) => summary.ratio > 0.7)
  const selectedSubmitYellowWarnings = (submitIds ?? [])
    .map((id) => papers.find((p) => p.id === id))
    .filter((p): p is ExamPaper => Boolean(p))
    .map(paperYellowSummary)
    .filter((summary) => summary.yellowCount > 0 && (summary.ratio > 0.7 || summary.ratio >= 0.5))
  async function submit() {
    if (pending.current || !submitIds?.length) return
    if (!(deadline > Date.now())) {
      setSubmitError('Đã quá hạn gửi duyệt.')
      return
    }
    if (!validSelection(submitIds)) {
      setSubmitError(`Hãy chọn đúng ${neededCount} bộ đề hợp lệ.`)
      return
    }
    pending.current = true
    setBusy(true)
    setSubmitError('')
    try {
      const result = await service.submitAssignment(assignmentId, submitIds)
      toast.success(`Đã gửi ${result.submittedCount} bộ đề duyệt.`)
      setSubmitIds(undefined)
      setCheckedIds([])
      refresh()
    } catch (failure) {
      setSubmitError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  async function archiveDraft() {
    if (pending.current || !deletingPaper) return
    pending.current = true
    setBusy(true)
    setDeleteError('')
    try {
      await service.archiveDraftPaper(deletingPaper.id)
      toast.success(`Đã xóa bản nháp ${deletingPaper.setCode}.`)
      setDeletingPaper(undefined)
      refresh()
    } catch (failure) {
      setDeleteError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <DialogScope name={prep.title}>
      <div className="min-w-0 space-y-5">
      <div>
        {back}
        <section className={cn(ds.section, ds.sectionHeader, 'rounded-b-2xl')}>
          <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={ds.sectionIconWrap}>
                  <FilePenLine className="size-4" />
                </span>
                <h1 className={cn(ds.sectionTitle, 'wrap-anywhere')}>{prep.title}</h1>
                {assignment.structureId !== prep.examStructureId && (
                  <span className={ds.dangerChip}>Cấu trúc cũ</span>
                )}
              </div>
              <p className="mt-2 text-sm wrap-anywhere text-[#1E3A5F]">
                {data.course?.name ?? prep.courseCode} · <strong>{prep.courseCode}</strong> ·{' '}
                {prep.semesterCode}
              </p>
              <p className="mt-2 text-sm leading-relaxed font-semibold text-[#1C4D8D]">
                {blueprint.totalQuestions} câu · {blueprint.durationMinutes} phút
                {!isEnglishCourse && (
                  <>
                    {' · '}Dễ {blueprint.easyCount} / TB {blueprint.mediumCount} / Khó{' '}
                    {blueprint.hardCount} ·{' '}
                    {hasOpenCloSlot ? 'Tất cả CLO hoạt động' : `${blueprint.cloIds.length} CLO`}
                  </>
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className={ds.infoChip}>Được giao {assignment.setCount} bộ đề</span>
                <span className={ds.infoChip}>
                  <Clock3 className="size-3.5" />
                  Hạn nộp: {preparationDate(assignment.deadline)}
                </span>
                {locked && <span className={ds.successChip}>Chỉ xem</span>}
              </div>
            </div>
            <div className="flex w-full max-w-xs flex-col gap-3 lg:w-56">
              <div className="flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => setShowBlueprint(true)}
                >
                  <Settings2 className="size-4" />
                  Xem cấu trúc
                </button>
              </div>
              <div>
                <ProgressBar
                  value={approved}
                  max={assignment.setCount}
                  aria-label="Tiến độ phân công"
                />
                <p className="mt-2 text-sm font-semibold text-[#1C4D8D]">
                  {approved}/{assignment.setCount} bộ đề đã duyệt
                </p>
              </div>
            </div>
          </div>
          {assignment.notes && (
            <p className="mt-3 text-sm wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
              <strong>Ghi chú trưởng bộ môn:</strong> {assignment.notes}
            </p>
          )}
        </section>
      </div>
      <section className={ds.section}>
        <SectionHeader
          icon={BookOpenCheck}
          title="Bộ đề của tôi"
          badge={`${papers.length} bộ đề`}
          hint="Lưu nháp, rà soát và gửi trưởng bộ môn duyệt"
          action={
            <div className="flex min-w-0 flex-wrap justify-end gap-2">
              <ExamRefreshButton busy={loading} onClick={refresh} />
              {!locked && (
                <>
                  <button
                    type="button"
                    className={ds.outlineButton}
                    disabled={!canSubmit}
                    aria-describedby="authoring-submit-progress-note"
                    title={
                      !canSubmit
                        ? expired ? 'Đã quá hạn gửi duyệt' : neededCount === 0 ? 'Đã gửi đủ bộ đề' : status === 'DRAFT' &&
                          checkedReady.length === 0 &&
                          committed + ready.length >= assignment.setCount
                          ? 'Tích chọn các bản nháp hoàn chỉnh trước khi gửi duyệt'
                          : `Cần ít nhất ${assignment.setCount} bộ đề hợp lệ; hiện có ${committed + ready.length}`
                        : undefined
                    }
                    onClick={() => {
                      setSubmitIds(defaultSubmitBatch.map((p) => p.id))
                      setSubmitError('')
                    }}
                  >
                    <Send className="size-4" />
                    Gửi duyệt ({defaultSubmitBatch.length})
                  </button>
                  <button
                    type="button"
                    className={ds.primaryButton}
                    disabled={loading}
                    onClick={() => setEditing(null)}
                  >
                    <Plus className="size-4" />
                    Tạo bộ đề
                  </button>
                </>
              )}
            </div>
          }
        />
        {!locked && (
          <p id="authoring-submit-progress-note" className="px-5 pt-5 text-xs text-[#1E3A5F]">
            {expired && neededCount > 0 && 'Đã quá hạn gửi duyệt. '}
            Đã có {Math.min(committed + ready.length, assignment.setCount)}/{assignment.setCount} bộ đề hợp lệ
            {hasExtraReadyDrafts && <span className={ds.infoChip}>+{ready.length - neededCount} dự phòng</span>}
            {submissionOpen && ' Chỉ gửi các bản nháp hoàn chỉnh.'}
          </p>
        )}
        <div className={ds.listFilters}>
          <StatusTabs
            label="Trạng thái bộ đề của tôi"
            value={status}
            onChange={(v) => {
              setStatus(v)
              setCheckedIds([])
              setPage(1)
            }}
            options={[
              '',
              'DRAFT',
              'NEEDS_REVISION',
              'SUBMITTED_FOR_REVIEW',
              'OFFICIAL',
              'REJECTED',
              'HANDED_OVER',
            ].map((value) => ({
              value,
              label: value ? PAPER_LABELS[value] : 'Tất cả',
              count: papers.filter((p) => matchesStatusTab(p, value)).length,
              dotClass: !value ? 'bg-[#4988C4]' : ['OFFICIAL', 'HANDED_OVER'].includes(value)
                ? 'bg-[#16836a]'
                : ['NEEDS_REVISION', 'REJECTED'].includes(value)
                  ? 'bg-[#c2415b]'
                  : 'bg-[#d99a10]',
            }))}
          />
        </div>
        {submissionOpen && status === 'DRAFT' && ready.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#9EB7D2] bg-[#F4FBFD] px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {hasExtraReadyDrafts && (
                <button
                  type="button"
                  disabled={loading}
                  title={`Chọn đúng ${neededCount} bản nháp hoàn chỉnh theo chỉ tiêu còn thiếu`}
                  onClick={() => setCheckedIds(ready.slice(0, neededCount).map((p) => p.id))}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#E7F3FB] disabled:opacity-45 motion-reduce:transform-none"
                >
                  <Check className="size-3.5" aria-hidden="true" />
                  Chọn đủ {neededCount} đề
                </button>
              )}
              {!hasExtraReadyDrafts && checkedReady.length < ready.length && (
                <button
                  type="button"
                  disabled={loading}
                  title="Chọn tất cả bản nháp hoàn chỉnh sẵn sàng gửi duyệt"
                  onClick={() => setCheckedIds(ready.map((p) => p.id))}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1E3A5F] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-white disabled:opacity-45 motion-reduce:transform-none"
                >
                  <Check className="size-3.5" aria-hidden="true" />
                  Chọn tất cả
                </button>
              )}
              {checkedReady.length > 0 && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setCheckedIds([])}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#9EB7D2] bg-white px-3 text-xs font-bold text-[#1E3A5F] transition duration-200 enabled:hover:border-[#4988C4] disabled:opacity-45"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  Bỏ chọn
                </button>
              )}
              <span className="text-xs font-semibold text-[#1E3A5F]">
                Đã chọn{' '}
                <strong className="text-[#0F2854] tabular-nums">
                  {checkedReady.length}/{ready.length}
                </strong>{' '}
                bản nháp hoàn chỉnh
                {filtered.length > ready.length
                  ? ` (${filtered.length - ready.length} bản chưa đủ điều kiện)`
                  : ''}
              </span>
            </div>
            {canSubmit && checkedReady.length > 0 && (
              <button
                type="button"
                className={cn(ds.primaryButton, 'min-h-9 px-3 text-xs')}
                onClick={() => {
                  setSubmitIds(sendable.map((p) => p.id))
                  setSubmitError('')
                }}
              >
                <Send className="size-3.5" aria-hidden="true" />
                Gửi duyệt các bản đã chọn
              </button>
            )}
          </div>
        )}
        {!locked && exceedingDraftPapers.length > 0 && (
          <div
            role="alert"
            className="mx-5 mt-3 flex items-start gap-2.5 rounded-xl border border-[#e7b45c] bg-[#fff4df] px-4 py-3 text-xs leading-relaxed font-semibold text-[#8c5206]"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div>
              <strong>Cảnh báo vượt ngưỡng 70% câu hỏi trùng chờ duyệt:</strong>{' '}
              {exceedingDraftPapers
                .map((item) => `${item.setCode} (${item.yellowCount}/${item.total} câu · ${item.percent}%)`)
                .join(', ')}
              . Vui lòng thay thế bớt câu hỏi trùng chờ duyệt trước khi gửi Trưởng bộ môn.
            </div>
          </div>
        )}
        {!loading && error && <SectionListError title="Không tải được danh sách bộ đề" onRetry={refresh} />}

        {!loading && !metaLoading && blueprintFetchError && (
          <ErrorState className="mx-5 mt-3" title="Không tải được chi tiết khung đề" onRetry={retryBlueprint} />
        )}
        {loading ? (
          <SectionListLoading label="Đang tải bộ đề…" />
        ) : !filtered.length ? (
          !error && <div className={ds.listState}>
            <EmptyState
              icon={BookOpenCheck}
              title={papers.length ? 'Chưa có bộ đề phù hợp' : 'Chưa có bộ đề'}
              description={
                papers.length
                  ? 'Chọn trạng thái khác để xem bộ đề.'
                  : 'Tạo bộ đề theo cấu trúc được phân công.'
              }
              action={
                !locked && !papers.length ? (
                  <button
                    type="button"
                    className={ds.primaryButton}
                    disabled={loading}
                    onClick={() => setEditing(null)}
                  >
                    <Plus className="size-4" />
                    Tạo bộ đề
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <ExamPaperRows
              fullWidth
              papers={filtered.slice((currentPage - 1) * SECTION_LIST_PAGE_SIZE, currentPage * SECTION_LIST_PAGE_SIZE).map((paper) => ({
                ...paper,
                status: isPaperHandedOver(paper, handedOverSetIds) ? 'HANDED_OVER' : paper.status,
              }))}
              structureId={assignment.structureId}
              authorName={() => user?.fullName ?? 'Bạn'}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onEdit={locked ? undefined : setEditing}
              incompleteReason={locked ? undefined : getDraftIncompleteLabel}
              onDelete={
                locked
                  ? undefined
                  : (paper) => {
                      setDeletingPaper(paper)
                      setDeleteError('')
                    }
              }
              selection={
                submissionOpen && status === 'DRAFT'
                  ? {
                      ids: checkedReady.map((p) => p.id),
                      eligibleIds: (checkedReady.length >= neededCount ? checkedReady : ready).map((p) => p.id),
                      onToggle: (id) =>
                        setCheckedIds((ids) =>
                          ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id],
                        ),
                    }
                  : undefined
              }
            />
            {pageCount > 1 && (
              <RowListPagination
                label="Phân trang bộ đề"
                page={currentPage}
                pageCount={pageCount}
                onPageChange={setPage}
              />
            )}
          </>
        )}
      </section>
      {showBlueprint &&
        (metaLoading ? (
          <FormDialog
            title={`Khung đề: ${blueprint.name}`}
            eyebrow={prep.courseCode}
            icon={Layers}
            size="lg"
            onClose={() => setShowBlueprint(false)}
          >
            <LoadingState label="Đang tải chi tiết Khung đề thi thật…" />
          </FormDialog>
        ) : officialBlueprint ? (
          <FormDialog
            title={`Khung đề v${officialBlueprint.version}: ${officialBlueprint.name}`}
            eyebrow={prep.courseCode}
            icon={Layers}
            size="3xl"
            maxHeight="max-h-[min(92dvh,840px)]"
            onClose={() => setShowBlueprint(false)}
          >
            <div className="space-y-3.5">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2 text-xs font-semibold text-[#1E3A5F]">
                <span className={ds.infoChip}>Phiên bản v{officialBlueprint.version}</span>
                <span className="inline-flex items-center gap-1 font-bold text-[#0F2854]">
                  <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                  {officialBlueprint.durationMinutes} phút
                </span>
                <span className="text-[#9EB7D2]">·</span>
                <span className="font-bold text-[#0F2854]">
                  {officialBlueprint.sections.length} Phần · {officialBlueprint.totalQuestions} câu
                  hỏi
                </span>
                {!isEnglishCourse && (
                  <>
                    <span className="text-[#9EB7D2]">·</span>
                    <span>
                      Dễ {officialBlueprint.easyCount} / TB {officialBlueprint.mediumCount} / Khó{' '}
                      {officialBlueprint.hardCount}
                    </span>
                  </>
                )}
                <span className="text-[#9EB7D2]">·</span>
                <span>Khảo thí yêu cầu {prep.requiredSetCount} bộ đề</span>
              </div>
              <div
                className={cn(
                  'grid gap-3.5',
                  officialBlueprint.sections.length >= 2 && 'lg:grid-cols-2',
                )}
              >
                {officialBlueprint.sections.map((sec) => (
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
                    <div className={cn(ds.dividedRows, 'mt-2')}>
                      {sec.slots.map((slot) => {
                        const slotArchetype = normalizeQuestionArchetype(slot.archetypeCode)
                        const slotMeta = getArchetypeMeta(slotArchetype)
                        return (
                          <div
                            key={slot.id}
                            className="space-y-1.5 py-2 text-xs text-[#1E3A5F]"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <strong className="text-[#0F2854]">
                                  Câu {slot.globalOrderIndex}:
                                </strong>{' '}
                                {slot.questionTypeName}
                                {!isEnglishCourse && (
                                  <>
                                    {' · '}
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
                              {!slotMeta.isSimpleStandard && (
                                <span className={ds.infoChip}>{slotMeta.shortLabel}</span>
                              )}
                              {slot.gradingMode &&
                                (!slotMeta.isSimpleStandard ||
                                  slot.gradingMode !== 'TRANSCRIPT_RUBRIC') && (
                                  <span className={ds.mutedChip}>
                                    {getGradingModeMeta(slot.gradingMode).shortLabel}
                                  </span>
                                )}
                              {(slot.maxSubItems ?? 0) > 0 && (
                                <span className={ds.infoChip}>
                                  {slot.minSubItems ?? 0}–{slot.maxSubItems} câu con
                                </span>
                              )}
                              {typeof slot.maxAudioPlays === 'number' && slot.maxAudioPlays > 0 && (
                                <span className={ds.infoChip}>
                                  Audio tối đa {slot.maxAudioPlays} lượt
                                </span>
                              )}
                              {slot.allowNotepad && <span className={ds.mutedChip}>Bảng nháp</span>}
                              {slot.contextSourceGlobalOrderIndex != null && (
                                <span className={ds.infoChip}>
                                  Đối chiếu Câu {slot.contextSourceGlobalOrderIndex}
                                </span>
                              )}
                              {slotArchetype !== 'TEXT_WRITING' && (
                                <span className={ds.mutedChip}>
                                  {slot.inputMode === 'VoiceOnly'
                                    ? 'Chỉ ghi âm'
                                    : `Sửa nhận diện ${slot.transcriptBufferSeconds ?? 60}s`}
                                </span>
                              )}
                              {slotArchetype !== 'TEXT_WRITING' && slot.hasFollowUp && (
                                <span className={ds.infoChip}>
                                  Hỏi phụ tối đa {slot.maxFollowUpQuestions} câu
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
            </div>
          </FormDialog>
        ) : blueprintFetchError ? (
          <FormDialog
            title={`Khung đề: ${blueprint.name}`}
            eyebrow={prep.courseCode}
            icon={Layers}
            size="lg"
            onClose={() => setShowBlueprint(false)}
          >
            <ErrorState title="Không tải được chi tiết khung đề" onRetry={retryBlueprint} />
          </FormDialog>
        ) : (
          <ExamBlueprintDialog
            sessionId={sessionId}
            session={data.session}
            current={blueprint}
            clos={data.clos}
            locked
            onClose={() => setShowBlueprint(false)}
            onSaved={() => {}}
          />
        ))}
      {editing !== undefined && !locked && (
        metaLoading ? (
          <FormDialog
            title={editing ? 'Chỉnh sửa bộ đề' : 'Tạo bộ đề mới'}
            eyebrow={prep.courseCode}
            icon={FilePenLine}
            size="md"
            onClose={() => setEditing(undefined)}
          >
            <LoadingState label="Đang tải Khung đề thi và danh sách loại câu hỏi…" />
          </FormDialog>
        ) : blueprintFetchError ? (
          <FormDialog
            title={editing ? 'Chỉnh sửa bộ đề' : 'Tạo bộ đề mới'}
            eyebrow={prep.courseCode}
            icon={FilePenLine}
            size="md"
            onClose={() => setEditing(undefined)}
          >
            <ErrorState title="Không tải được chi tiết khung đề" onRetry={retryBlueprint} />
          </FormDialog>
        ) : (
          <ExamPaperAuthoringDialog
            key={`${editing ?? 'new'}-${officialBlueprint?.id ?? 'legacy'}`}
            preparation={prep}
            assignment={assignment}
            blueprint={blueprint}
            officialBlueprint={officialBlueprint}
            questionTypes={questionTypes}
            clos={data.clos}
            paper={editing ? papers.find((p) => p.id === editing) : undefined}
            onClose={() => setEditing(undefined)}
            onSaved={refresh}
          />
        )
      )}
      {selected && (
        <ExamPaperReviewDrawer
          key={selected.id}
          paper={selected}
          position={selectedIndex >= 0 ? (selectedIndex + 1) + "/" + filtered.length : undefined}
          sidePanel
          courseCode={prep.courseCode}
          academicProgramCode={officialBlueprint?.academicProgramCode ?? prep.academicProgramCode}
          author={user?.fullName ?? 'Bạn'}
          clos={data.clos}
          readOnly
          reviewer={false}
          onClose={() => setSelectedId(undefined)}
          onReviewed={() => {}}
          onPrevious={
            selectedIndex > 0 ? () => setSelectedId(filtered[selectedIndex - 1].id) : undefined
          }
          onNext={
            selectedIndex >= 0 && selectedIndex < filtered.length - 1
              ? () => setSelectedId(filtered[selectedIndex + 1].id)
              : undefined
          }
        />
      )}
      {submitIds && (
        <FormDialog
          title="Gửi bộ đề duyệt"
          eyebrow={prep.courseCode}
          icon={Send}
          size="md"
          busy={busy}
          onClose={() => setSubmitIds(undefined)}
          footer={
            <DialogFooter>
              <button
                type="button"
                className={ds.outlineButton}
                disabled={busy}
                onClick={() => setSubmitIds(undefined)}
              >
                Hủy
              </button>
              <button
                type="button"
                className={ds.primaryButton}
                disabled={
                  busy || !validSelection(submitIds)
                }
                onClick={() => void submit()}
              >
                <Send className="size-4" />
                {busy ? 'Đang gửi…' : 'Xác nhận gửi'}
              </button>
            </DialogFooter>
          }
        >
          <div className="mb-3 grid grid-cols-3 gap-2">
            {[
              {
                label: 'Được giao',
                count: assignment.setCount,
                tone: 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]',
              },
              {
                label: 'Đã gửi / duyệt',
                count: committed,
                tone: 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]',
              },
              {
                label: 'Đang chọn',
                count: submitIds.length,
                tone: 'border-[#cfc0ef] bg-[#f2edfc] text-[#7046ba]',
              },
            ].map((item) => (
              <div key={item.label} className={cn('rounded-xl border p-3 shadow-sm', item.tone)}>
                <p className="text-xs font-semibold">{item.label}</p>
                <p className="mt-1 text-xl font-bold tabular-nums">
                  {item.count} <span className="text-xs font-medium">bộ đề</span>
                </p>
              </div>
            ))}
          </div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#0F2854]">Bản nháp hoàn chỉnh</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              {hasExtraReadyDrafts && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSubmitIds(ready.slice(0, neededCount).map((p) => p.id))}
                  className="inline-flex h-7 items-center rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] transition-colors enabled:hover:bg-[#E7F3FB] disabled:opacity-45"
                >
                  Chọn đúng {neededCount} đề
                </button>
              )}
              {!hasExtraReadyDrafts && ready.length > 1 && submitIds.length < ready.length && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSubmitIds(ready.map((p) => p.id))}
                  className="inline-flex h-7 items-center rounded-lg border border-[#9EB7D2] bg-white px-2.5 text-xs font-semibold text-[#1E3A5F] transition-colors enabled:hover:border-[#4988C4] disabled:opacity-45"
                >
                  Chọn tất cả
                </button>
              )}
              {submitIds.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setSubmitIds([])}
                  className="inline-flex h-7 items-center rounded-lg border border-[#9EB7D2] bg-white px-2.5 text-xs font-semibold text-[#1E3A5F] transition-colors enabled:hover:border-[#4988C4] disabled:opacity-45"
                >
                  Bỏ chọn
                </button>
              )}
              <span className={ds.infoChip}>{ready.length} bộ đề</span>
            </div>
          </div>
          <p className="mb-3 text-sm text-[#1E3A5F]">
            {hasExtraReadyDrafts
              ? `Bạn có ${ready.length} bản nháp hoàn chỉnh (chỉ tiêu còn thiếu ${neededCount} bộ đề). Chọn đúng các bộ đề muốn gửi; các bản nháp còn lại vẫn được giữ ở trạng thái nháp.`
              : 'Chọn bộ đề để gửi trưởng bộ môn duyệt.'}
          </p>
          <div className={cn(ds.dividedRows, 'overflow-hidden rounded-xl border border-[#9EB7D2] bg-white')}>
            {ready.map((p) => (
              <label
                key={p.id}
                className={cn(
                  'flex cursor-pointer items-center gap-3 p-3 transition-colors',
                  submitIds.includes(p.id) ? 'bg-[#E7F3FB]' : cn('bg-white', ds.listRowHover),
                  busy && 'cursor-wait',
                )}
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-[#1C4D8D]"
                  checked={submitIds.includes(p.id)}
                  disabled={busy || !submissionOpen || (!submitIds.includes(p.id) && submitIds.length >= neededCount)}
                  onChange={(e) =>
                    setSubmitIds((ids) =>
                      e.target.checked ? [...(ids ?? []), p.id] : ids?.filter((id) => id !== p.id),
                    )
                  }
                />
                <span className="min-w-0 text-sm font-bold wrap-anywhere text-[#0F2854]">
                  {p.setCode}
                </span>
                <span className={cn(ds.successChip, 'ml-auto shrink-0')}>
                  {p.questions.length} câu
                </span>
              </label>
            ))}
          </div>
          <div
            className="mt-3 space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3"
            aria-live="polite"
          >
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="font-semibold text-[#1E3A5F]">Sau khi gửi</span>
              <strong className="text-[#1C4D8D]">
                {committed + submitIds.length}/{assignment.setCount} bộ đề
              </strong>
            </div>
            <ProgressBar
              max={100}
              aria-label="Tiến độ gửi bộ đề theo phân công"
              value={Math.min(
                100,
                ((committed + submitIds.length) / Math.max(1, assignment.setCount)) * 100,
              )}
            />
            <p
              className={cn(
                'text-xs',
                validSelection(submitIds)
                  ? 'text-[#0f765b]'
                  : 'text-[#945808]',
              )}
            >
              {validSelection(submitIds)
                ? 'Đã đủ số lượng theo phân công.'
                : expired ? 'Đã quá hạn gửi duyệt.' : `Chọn thêm ${assignment.setCount - committed - submitIds.length} bộ đề để đủ số lượng phân công.`}
            </p>
          </div>
          {selectedSubmitYellowWarnings.length > 0 && (
            <div
              role={selectedSubmitYellowWarnings.some((w) => w.ratio > 0.7) ? 'alert' : 'status'}
              className="mt-3 flex items-start gap-2.5 rounded-xl border border-[#e7b45c] bg-[#fff4df] px-4 py-3 text-xs leading-relaxed text-[#8c5206]"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-bold">
                  {selectedSubmitYellowWarnings.some((w) => w.ratio > 0.7)
                    ? 'Cảnh báo vượt ngưỡng trùng chờ duyệt (> 70%)'
                    : 'Lưu ý tỷ lệ câu hỏi trùng chờ duyệt'}
                </p>
                {selectedSubmitYellowWarnings.map((item) => (
                  <p key={item.setCode}>
                    Bộ đề <strong>{item.setCode}</strong>: {item.yellowCount}/{item.total} câu (
                    {item.percent}%) đang được giảng viên khác chọn chờ duyệt
                    {item.ratio > 0.7
                      ? ' — vượt ngưỡng 70%, hệ thống sẽ từ chối khi gửi duyệt. Hãy thay thế câu hỏi trước.'
                      : '.'}
                  </p>
                ))}
              </div>
            </div>
          )}
          {submitError && (
            <div className="mt-3">
              <ExamLoadError message={submitError} />
            </div>
          )}
        </FormDialog>
      )}
      {deletingPaper && (
        <FormDialog
          title="Xóa bản nháp bộ đề"
          eyebrow={deletingPaper.setCode}
          icon={Trash2}
          size="sm"
          busy={busy}
          onClose={() => {
            if (!pending.current) setDeletingPaper(undefined)
          }}
          footer={
            <DialogFooter>
              <button
                type="button"
                className={ds.outlineButton}
                disabled={busy}
                onClick={() => setDeletingPaper(undefined)}
              >
                Hủy
              </button>
              <button
                type="button"
                className={ds.dangerButton}
                disabled={busy}
                onClick={() => void archiveDraft()}
              >
                <Trash2 className="size-4" />
                {busy ? 'Đang xóa…' : 'Xác nhận xóa nháp'}
              </button>
            </DialogFooter>
          }
        >
          <div className="space-y-3">
            <p className="text-sm leading-relaxed text-[#1E3A5F]">
              Bản nháp <strong>{deletingPaper.setCode}</strong> sẽ được hủy kích hoạt và giải phóng
              lượt sử dụng câu hỏi đã chọn. Lịch sử phiên bản vẫn được lưu giữ để đối soát.
            </p>
            {deleteError && <ExamLoadError message={deleteError} />}
          </div>
        </FormDialog>
      )}
    </div>
    </DialogScope>
  )
}
