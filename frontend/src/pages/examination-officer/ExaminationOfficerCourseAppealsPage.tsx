import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, LoaderCircle, RefreshCw, Search, Sparkles, UserRound, Users } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { eoUi } from '@/components/examination-officer/eoUi'
import { appealsService } from '@/services/appeals.service'
import { classService } from '@/services/class.service'
import { officialExamService } from '@/services/officialExam.service'
import type { Appeal, AppealAssignmentProposalItem, BatchAssignAppealsRequest, LecturerAllocationSummary } from '@/types/appeal.types'
import type { SemesterOption } from '@/types/class.types'
import type { OfficialExamSession } from '@/types/officialExam.types'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { stripVietnameseDiacritics } from '@/components/examination-officer/eoMotion'
import {
  computeBalancedCourseDraft,
  computeCourseLecturerLoads,
  groupAppealsByCourse,
  normalizeAppealStatus,
} from './eoAppealHelpers'

const MAX_STUDENTS_PER_COURSE = 12
const MAX_ACTIVE_APPEALS_PER_LECTURER = 24
const DEFAULT_SYSTEM_REVIEW_NOTE = 'Đồng ý cập nhật điểm theo kết quả giảng viên chấm lại.'

type AppealFilter = 'ALL' | 'UNASSIGNED' | 'ASSIGNED' | 'LEGACY' | 'DONE'

interface CourseAppealData {
  appeals: Appeal[]
  sessions: OfficialExamSession[]
  semesters: SemesterOption[]
  lecturers: LecturerAllocationSummary[]
  proposalsByAppeal: Map<string, AppealAssignmentProposalItem>
  loadErrors: string[]
  proposalError: string
}

function getReadableSemester(semesterId: string, semesters: SemesterOption[]): string {
  return semesters.find((semester) => semester.id === semesterId)?.code || `Kỳ ${semesterId.slice(0, 8)}`
}

function appealStatusLabel(appeal: Appeal): { text: string; className: string } {
  const status = normalizeAppealStatus(appeal.status)
  if (status === 'SUBMITTED_TO_EXAM_OFFICE') return { text: 'Chờ phân công', className: eoUi.pillWarning }
  if (status === 'ASSIGNED_TO_LECTURER') return { text: 'Đã giao chấm lại', className: eoUi.pillBrand }
  if (status === 'REGRADED_BY_LECTURER') return { text: 'Đơn cũ chờ cập nhật', className: eoUi.pillBrand }
  if (status === 'APPROVED') return { text: 'Đã chốt điểm', className: eoUi.pillSuccess }
  if (status === 'REJECTED') return { text: 'Đã từ chối', className: eoUi.pillDanger }
  if (status === 'CANCELLED') return { text: 'Đã hủy', className: eoUi.pillDanger }
  return { text: 'Đã hoàn tất', className: eoUi.pillSuccess }
}

function matchesFilter(appeal: Appeal, filter: AppealFilter): boolean {
  const status = normalizeAppealStatus(appeal.status)
  if (filter === 'UNASSIGNED') return status === 'SUBMITTED_TO_EXAM_OFFICE'
  if (filter === 'ASSIGNED') return status === 'ASSIGNED_TO_LECTURER'
  if (filter === 'LEGACY') return status === 'REGRADED_BY_LECTURER'
  if (filter === 'DONE') return ['APPROVED', 'REJECTED', 'CANCELLED'].includes(status)
  return true
}

function pendingDraftCounts(drafts: Readonly<Record<string, string>>): Map<string, number> {
  const counts = new Map<string, number>()
  for (const lecturerId of Object.values(drafts)) {
    if (!lecturerId) continue
    counts.set(lecturerId, (counts.get(lecturerId) ?? 0) + 1)
  }
  return counts
}

function remainingGlobalQuota(lecturer: LecturerAllocationSummary): number {
  if (typeof lecturer.remainingQuota === 'number') {
    return Math.max(0, Math.min(MAX_ACTIVE_APPEALS_PER_LECTURER, lecturer.remainingQuota))
  }
  if (typeof lecturer.existingActiveCount === 'number') {
    return Math.max(0, MAX_ACTIVE_APPEALS_PER_LECTURER - lecturer.existingActiveCount)
  }
  return MAX_ACTIVE_APPEALS_PER_LECTURER
}

function notifyActionFailure(actionError: string, refreshError: string | null): void {
  toast.error(refreshError
    ? `${actionError} Không tải lại được dữ liệu: ${refreshError}`
    : `${actionError} Dữ liệu đã được làm mới.`)
}

function isLecturerEligibleForAppeal(
  appeal: Appeal,
  lecturerId: string,
  proposalsByAppeal: ReadonlyMap<string, AppealAssignmentProposalItem>,
): boolean {
  const eligible = proposalsByAppeal.get(appeal.id)?.eligibleLecturerIds
  return Boolean(eligible?.includes(lecturerId))
}

export function ExaminationOfficerCourseAppealsPage() {
  const { courseId = '' } = useParams<{ courseId: string }>()
  const [searchParams, setSearchParams] = useSearchParams()
  const navigate = useNavigate()
  const semesterId = searchParams.get('semesterId')?.trim() ?? ''
  const highlightId = searchParams.get('highlight')?.trim() ?? ''
  const [data, setData] = useState<CourseAppealData>({
    appeals: [], sessions: [], semesters: [], lecturers: [], proposalsByAppeal: new Map(), loadErrors: [], proposalError: '',
  })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [pageError, setPageError] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<AppealFilter>('ALL')
  const [draftAssignments, setDraftAssignments] = useState<Record<string, string>>({})
  const [reassigningAppealId, setReassigningAppealId] = useState('')
  const [reassignLecturerId, setReassignLecturerId] = useState('')
  const [busyAppealId, setBusyAppealId] = useState('')
  const [savingBatch, setSavingBatch] = useState(false)
  const loadVersion = useRef(0)
  const lastHighlightedId = useRef('')
  const hasLoaded = useRef(false)
  const assignmentScope = useRef(`${courseId}\u0000${semesterId}`)

  const load = useCallback(async (suppressInlineError = false): Promise<string | null> => {
    if (!courseId) {
      const message = 'Thiếu mã môn học trong đường dẫn.'
      if (!suppressInlineError) setPageError(message)
      hasLoaded.current = true
      setLoading(false)
      setRefreshing(false)
      return message
    }
    const version = ++loadVersion.current
    const isRefresh = hasLoaded.current
    setLoading(!isRefresh)
    setRefreshing(isRefresh)
    setPageError('')
    const [appealsResult, sessionsResult, semestersResult] = await Promise.allSettled([
      appealsService.list(),
      officialExamService.getSessions(),
      classService.listSemesters(),
    ])
    if (version !== loadVersion.current) return null
    if (appealsResult.status === 'rejected' || sessionsResult.status === 'rejected') {
      const message = userMessage(
        appealsResult.status === 'rejected' ? appealsResult.reason : sessionsResult.status === 'rejected' ? sessionsResult.reason : null,
        'Không tải được dữ liệu phúc khảo. Vui lòng thử lại.',
      )
      if (!suppressInlineError) setPageError(message)
      hasLoaded.current = true
      setLoading(false)
      setRefreshing(false)
      return message
    }

    const appeals = appealsResult.value
    const sessions = sessionsResult.value
    const semesters = semestersResult.status === 'fulfilled' ? semestersResult.value : []
    const sessionsById = new Map(sessions.map((session) => [session.id, session]))
    const courseSessions = sessions.filter((session) => session.courseId === courseId && session.semesterId)
    const allCourseSessionIds = new Set(courseSessions.map((session) => session.id))
    const courseAppeals = appeals.filter((appeal) => {
      const resolvedCourseId = appeal.courseId?.trim() || sessionsById.get(appeal.sessionId)?.courseId?.trim() || ''
      return resolvedCourseId === courseId || allCourseSessionIds.has(appeal.sessionId)
    })
    const availableSemesterIds = [...new Set(courseAppeals
      .map((appeal) => appeal.semesterId?.trim() || sessionsById.get(appeal.sessionId)?.semesterId?.trim() || '')
      .filter((id): id is string => Boolean(id)))]

    if (!semesterId && availableSemesterIds.length === 1) {
      setSearchParams((current) => {
        const next = new URLSearchParams(current)
        next.set('semesterId', availableSemesterIds[0])
        return next
      }, { replace: true })
      setRefreshing(false)
      return null
    }

    if (!semesterId && availableSemesterIds.length > 1) {
      setData({ appeals: courseAppeals, sessions: courseSessions, semesters, lecturers: [], proposalsByAppeal: new Map(), loadErrors: [], proposalError: '' })
      hasLoaded.current = true
      setLoading(false)
      setRefreshing(false)
      return null
    }

    if (!semesterId && availableSemesterIds.length === 0) {
      setData({ appeals: [], sessions: courseSessions, semesters, lecturers: [], proposalsByAppeal: new Map(), loadErrors: [], proposalError: '' })
      hasLoaded.current = true
      setLoading(false)
      setRefreshing(false)
      return null
    }

    const courseSemesterIds = [...new Set([
      ...courseSessions.map((session) => session.semesterId as string),
      ...availableSemesterIds,
    ])]
    if (semesterId && !courseSemesterIds.includes(semesterId)) {
      setData({ appeals: courseAppeals, sessions: courseSessions, semesters, lecturers: [], proposalsByAppeal: new Map(), loadErrors: [], proposalError: '' })
      const message = 'Không tìm thấy kỳ thi của môn này. Hãy chọn lại học kỳ từ danh sách môn.'
      if (!suppressInlineError) setPageError(message)
      hasLoaded.current = true
      setLoading(false)
      setRefreshing(false)
      return message
    }

    const scopeSessions = courseSessions.filter((session) => session.semesterId === semesterId)
    const sessionIds = new Set(scopeSessions.map((session) => session.id))
    const scopedAppeals = courseAppeals.filter((appeal) => {
      const resolvedSemesterId = appeal.semesterId?.trim() || sessionsById.get(appeal.sessionId)?.semesterId?.trim() || ''
      return resolvedSemesterId === semesterId || sessionIds.has(appeal.sessionId)
    })
    const [proposalResult] = await Promise.allSettled([
      appealsService.getAllocationProposal({ courseId, semesterId }),
    ])
    if (version !== loadVersion.current) return null

    const lecturersById = new Map<string, LecturerAllocationSummary>()
    const proposalsByAppeal = new Map<string, AppealAssignmentProposalItem>()
    const loadErrors: string[] = []
    let proposalError = ''
    if (proposalResult.status === 'rejected') {
      loadErrors.push(...(scopeSessions.length > 0 ? scopeSessions.map((session) => session.id) : [`${courseId}:${semesterId}`]))
      proposalError = userMessage(
        proposalResult.reason,
        'Không tải được danh sách giảng viên đủ điều kiện cho môn và học kỳ này. Vui lòng thử làm mới.',
      )
    } else {
      for (const lecturer of proposalResult.value.lecturerSummaries) {
        lecturersById.set(lecturer.lecturerId, lecturer)
      }
      for (const item of proposalResult.value.items) {
        proposalsByAppeal.set(item.appealId, item)
      }
    }

    setData({
      appeals: scopedAppeals,
      sessions: scopeSessions,
      semesters,
      lecturers: [...lecturersById.values()].sort((left, right) => left.lecturerName.localeCompare(right.lecturerName)),
      proposalsByAppeal,
      loadErrors,
      proposalError,
    })
    const pendingIds = new Set(scopedAppeals
      .filter((appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE')
      .map((appeal) => appeal.id))
    setDraftAssignments((current) => Object.fromEntries(
      Object.entries(current).filter(([appealId, lecturerId]) => pendingIds.has(appealId) && Boolean(lecturerId)),
    ))
    hasLoaded.current = true
    setLoading(false)
    setRefreshing(false)
    return null
  }, [courseId, semesterId, setSearchParams])

  useEffect(() => {
    const nextScope = `${courseId}\u0000${semesterId}`
    const scopeChanged = assignmentScope.current !== nextScope
    if (scopeChanged) {
      assignmentScope.current = nextScope
      hasLoaded.current = false
      lastHighlightedId.current = ''
    }
    let isActive = true
    void Promise.resolve().then(() => {
      if (!isActive) return
      if (scopeChanged) {
        setDraftAssignments({})
        setReassigningAppealId('')
        setReassignLecturerId('')
        setSearch('')
        setFilter('ALL')
        setData({ appeals: [], sessions: [], semesters: [], lecturers: [], proposalsByAppeal: new Map(), loadErrors: [], proposalError: '' })
        setLoading(true)
        setRefreshing(false)
      }
      void load()
    })
    return () => {
      isActive = false
      loadVersion.current += 1
    }
  }, [courseId, semesterId, load])

  const semesterIds = useMemo(
    () => {
      const sessionsById = new Map(data.sessions.map((session) => [session.id, session]))
      return [...new Set(data.appeals
        .map((appeal) => appeal.semesterId?.trim() || sessionsById.get(appeal.sessionId)?.semesterId?.trim() || '')
        .filter((id): id is string => Boolean(id)))]
    },
    [data.appeals, data.sessions],
  )
  const courseGroup = useMemo(() => {
    const groups = groupAppealsByCourse(data.appeals, data.sessions, data.semesters).groups
    return groups.find((group) => group.courseId === courseId && group.semesterId === semesterId)
  }, [courseId, data.appeals, data.semesters, data.sessions, semesterId])

  const loads = useMemo(() => computeCourseLecturerLoads(data.appeals, draftAssignments), [data.appeals, draftAssignments])
  const draftCounts = useMemo(() => pendingDraftCounts(draftAssignments), [draftAssignments])
  const visibleAppeals = useMemo(() => {
    const term = stripVietnameseDiacritics(search)
    return [...data.appeals]
      .filter((appeal) => matchesFilter(appeal, filter))
      .filter((appeal) => !term || stripVietnameseDiacritics(`${appeal.studentName} ${appeal.studentCode}`).includes(term))
      .sort((left, right) => left.studentName.localeCompare(right.studentName) || left.studentCode.localeCompare(right.studentCode))
  }, [data.appeals, filter, search])
  const appealNumbers = useMemo(() => {
    const appealsByStudent = new Map<string, Appeal[]>()
    for (const appeal of data.appeals) {
      const studentAppeals = appealsByStudent.get(appeal.studentId) ?? []
      studentAppeals.push(appeal)
      appealsByStudent.set(appeal.studentId, studentAppeals)
    }
    const numbers = new Map<string, { number: number; total: number }>()
    for (const studentAppeals of appealsByStudent.values()) {
      if (studentAppeals.length < 2) continue
      studentAppeals.sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      studentAppeals.forEach((appeal, index) => numbers.set(appeal.id, { number: index + 1, total: studentAppeals.length }))
    }
    return numbers
  }, [data.appeals])

  const submitAssignment = useCallback(async (appeal: Appeal, lecturerId: string, isReassign = false) => {
    setBusyAppealId(appeal.id)
    try {
      await appealsService.assignLecturer(appeal.id, { lecturerId })
      if (isReassign) {
        setReassigningAppealId('')
        setReassignLecturerId('')
      } else {
        setDraftAssignments((current) => {
          const next = { ...current }
          delete next[appeal.id]
          return next
        })
      }
      const refreshError = await load(true)
      if (refreshError) {
        toast.warning(isReassign
          ? `Đã đổi giảng viên nhưng chưa tải lại được dữ liệu: ${refreshError}`
          : `Đã phân công nhưng chưa tải lại được dữ liệu: ${refreshError}`)
        return
      }
      toast.success(isReassign
        ? `Đã đổi giảng viên chấm lại cho ${appeal.studentName}.`
        : `Đã phân công chấm lại cho ${appeal.studentName}.`)
    } catch (error) {
      const refreshError = await load(true)
      notifyActionFailure(
        userMessage(error, isReassign ? 'Không đổi được giảng viên chấm lại.' : 'Không phân công được giảng viên.'),
        refreshError,
      )
    } finally {
      setBusyAppealId('')
    }
  }, [load])

  const submitBatch = useCallback(async () => {
    const assignments: BatchAssignAppealsRequest['assignments'] = data.appeals
      .filter((appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE')
      .flatMap((appeal) => draftAssignments[appeal.id] ? [{ appealId: appeal.id, lecturerId: draftAssignments[appeal.id] }] : [])
    if (assignments.length === 0) return
    setSavingBatch(true)
    try {
      const result = await appealsService.batchAssign({ assignments })
      setDraftAssignments({})
      const refreshError = await load(true)
      if (result.failedCount > 0) {
        toast.warning(`Đã phân công ${result.assignedCount}/${assignments.length} đơn; ${result.failedCount} đơn chưa lưu.${refreshError ? ` ${refreshError}` : ' Danh sách đã được cập nhật.'}`)
      } else if (refreshError) {
        toast.warning(`Đã phân công ${result.assignedCount} đơn nhưng chưa tải lại được dữ liệu: ${refreshError}`)
      } else {
        toast.success(`Đã phân công ${result.assignedCount} đơn.`)
      }
    } catch (error) {
      const refreshError = await load(true)
      notifyActionFailure(userMessage(error, 'Không lưu được các phân công.'), refreshError)
    } finally {
      setSavingBatch(false)
    }
  }, [data.appeals, draftAssignments, load])

  const updateLegacyScore = useCallback(async (appeal: Appeal) => {
    if (appeal.proposedScore === null || !Number.isFinite(appeal.proposedScore)) {
      toast.error('Đơn cũ chưa có điểm đề xuất hợp lệ nên chưa thể cập nhật.')
      return
    }
    setBusyAppealId(appeal.id)
    try {
      await appealsService.review(appeal.id, {
        decision: 'APPROVED',
        proposedScore: appeal.proposedScore,
        reviewNotes: DEFAULT_SYSTEM_REVIEW_NOTE,
      })
      const refreshError = await load(true)
      if (refreshError) {
        toast.warning(`Đã cập nhật điểm cho ${appeal.studentName} nhưng chưa tải lại được dữ liệu: ${refreshError}`)
        return
      }
      toast.success(`Đã cập nhật điểm ${appeal.proposedScore.toFixed(2)} cho ${appeal.studentName}.`)
    } catch (error) {
      const refreshError = await load(true)
      notifyActionFailure(userMessage(error, 'Không cập nhật được điểm phúc khảo.'), refreshError)
    } finally {
      setBusyAppealId('')
    }
  }, [load])

  const suggestAssignments = useCallback(() => {
    const pending = data.appeals.filter(
      (appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE' && !data.loadErrors.includes(appeal.sessionId),
    )
    const eligibleMap = new Map<string, readonly string[]>(
      pending.map((appeal) => [appeal.id, data.proposalsByAppeal.get(appeal.id)?.eligibleLecturerIds ?? []]),
    )
    const globalRemaining = new Map(data.lecturers.map((lecturer) => [lecturer.lecturerId, remainingGlobalQuota(lecturer)]))
    const suggested = computeBalancedCourseDraft(
      pending,
      eligibleMap,
      computeCourseLecturerLoads(data.appeals),
      globalRemaining,
      MAX_STUDENTS_PER_COURSE,
    )
    setDraftAssignments(suggested)
    const count = Object.keys(suggested).length
    if (count === 0) toast.info('Chưa có phân công gợi ý phù hợp với tải và giảng viên đủ điều kiện.')
    else toast.success(`Đã gợi ý phân công cho ${count} đơn. Kiểm tra danh sách trước khi lưu.`)
  }, [data.appeals, data.loadErrors, data.lecturers, data.proposalsByAppeal])

  const waitingAssignmentCount = data.appeals.filter((appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE').length
  const waitingUpdateCount = data.appeals.filter((appeal) => normalizeAppealStatus(appeal.status) === 'REGRADED_BY_LECTURER').length
  const assignedCount = data.appeals.filter((appeal) => normalizeAppealStatus(appeal.status) === 'ASSIGNED_TO_LECTURER').length
  const isAnySingleActionBusy = Boolean(busyAppealId)
  const pendingIds = new Set(data.appeals
    .filter((appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE')
    .map((appeal) => appeal.id))
  const validDraftEntries = Object.entries(draftAssignments)
    .filter(([appealId, lecturerId]) => pendingIds.has(appealId) && Boolean(lecturerId))
  const draftCount = validDraftEntries.length
  const lecturerChips = data.lecturers.map((lecturer) => ({
    ...lecturer,
    courseStudentCount: loads.get(lecturer.lecturerId)?.size ?? 0,
    globalDraftCount: draftCounts.get(lecturer.lecturerId) ?? 0,
  }))

  const displaySession = data.sessions.find((session) => session.semesterId === semesterId) ?? data.sessions[0]
  const pageTitle = courseGroup
    ? `${courseGroup.courseCode} · ${courseGroup.courseName}`
    : displaySession
      ? `${displaySession.courseCode?.trim() || displaySession.courseId} · ${displaySession.courseName?.trim() || 'Môn học'}`
      : 'Danh sách phúc khảo'

  useEffect(() => {
    if (!highlightId) {
      lastHighlightedId.current = ''
      return
    }
    if (loading || lastHighlightedId.current === highlightId) return
    const target = document.getElementById(`appeal-${highlightId}`)
    if (!target) return
    lastHighlightedId.current = highlightId
    const highlightClasses = [
      'border-[#2463C9]',
      'bg-[#EEF6FE]',
      'ring-2',
      'ring-[#2463C9]/25',
    ]
    target.classList.add(...highlightClasses)
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    target.scrollIntoView?.({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
    const timeout = window.setTimeout(() => target.classList.remove(...highlightClasses), 2000)
    return () => {
      window.clearTimeout(timeout)
      target.classList.remove(...highlightClasses)
    }
  }, [data.appeals, highlightId, loading])

  const setSemester = (nextSemesterId: string) => {
    const next = new URLSearchParams(searchParams)
    if (nextSemesterId) next.set('semesterId', nextSemesterId)
    else next.delete('semesterId')
    next.delete('highlight')
    setSearchParams(next)
  }

  return (
      <div className={eoUi.page}>
      <header className={eoUi.pageHeader}>
        <div className="min-w-0">
          <Link
            to="/examination-officer/appeals"
            className="mb-1.5 inline-flex items-center gap-1 rounded-full border border-white/30 bg-white/12 px-2.5 py-0.5 text-xs font-semibold text-[#EAF4FF] transition-colors hover:bg-white/22 hover:text-white"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" /> Danh sách môn
          </Link>
          <h2 className={eoUi.pageTitle}>{pageTitle}</h2>
          {semesterId ? <p className={eoUi.pageSubtitle}>Học kỳ {courseGroup?.semesterCode || getReadableSemester(semesterId, data.semesters)}</p> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <span className={eoUi.bannerPill}>Chờ phân: {waitingAssignmentCount}</span>
          <span className={eoUi.bannerPill}>Đã giao: {assignedCount}</span>
          {waitingAssignmentCount > 0 ? (
            <button type="button" className={eoUi.bannerBtnPrimary} onClick={suggestAssignments} disabled={loading || refreshing || savingBatch || isAnySingleActionBusy || data.loadErrors.length > 0 || data.lecturers.length === 0}>
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>Gợi ý phân đều</span>
            </button>
          ) : null}
          <button type="button" className={eoUi.bannerBtnOutline} onClick={() => void load()} disabled={loading || refreshing}>
            <RefreshCw className={cn('size-3.5', (loading || refreshing) && 'animate-spin')} aria-hidden="true" />
            <span className="hidden sm:inline">Làm mới</span>
            <span className="sr-only sm:hidden">Làm mới danh sách</span>
          </button>
        </div>
      </header>

      {pageError ? (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-900 sm:flex-row sm:items-center sm:justify-between">
          <span>{pageError}</span>
          <div className="flex gap-2">
            <button type="button" className={eoUi.btnOutline} onClick={() => navigate('/examination-officer/appeals')}>Về danh sách môn</button>
            <button type="button" className={eoUi.btnOutline} onClick={() => void load()}>Thử lại</button>
          </div>
        </div>
      ) : null}

      {!pageError && !semesterId && semesterIds.length > 1 ? (
        <section className={eoUi.cardPadded} aria-labelledby="semester-picker-title">
          <h3 id="semester-picker-title" className={eoUi.cardTitle}>Chọn học kỳ</h3>
          <p className={eoUi.cardHint}>Môn này có đơn ở nhiều học kỳ. Chọn đúng kỳ trước khi xem và phân công.</p>
          <label className="mt-3 block max-w-sm">
            <span className="sr-only">Học kỳ</span>
            <select className={eoUi.selectField} value="" onChange={(event) => setSemester(event.target.value)}>
              <option value="" disabled>Chọn học kỳ...</option>
              {semesterIds.map((id) => <option key={id} value={id}>{getReadableSemester(id, data.semesters)}</option>)}
            </select>
          </label>
        </section>
      ) : null}

      {!loading && !pageError && !semesterId && semesterIds.length === 0 ? (
        <EmptyState icon={Users} title="Chưa có đơn phúc khảo" description="Các đơn của môn học sẽ xuất hiện tại đây khi sinh viên gửi." compact />
      ) : null}

      {!loading && !pageError && semesterId ? (
        <>
          {data.loadErrors.length > 0 ? (
            <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              {data.proposalError || `Không tải được danh sách giảng viên cho ${data.loadErrors.length} kỳ thi. Các đơn thuộc những kỳ này tạm thời không thể phân công; hãy thử làm mới.`}
            </div>
          ) : null}

          <section aria-label="Tải giảng viên trong môn" className={cn(eoUi.card, 'p-4')}>
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#0F2854]">
              <Users className="size-4 text-[#1C4D8D]" aria-hidden="true" />
              Tải giảng viên · {courseGroup?.semesterCode || getReadableSemester(semesterId, data.semesters)} · tối đa 12 SV/môn/kỳ &amp; 24 đơn toàn hệ thống
            </div>
            {lecturerChips.length > 0 ? (
              <div className="flex flex-wrap gap-2">
              {lecturerChips.map((lecturer) => {
                  const tone = lecturer.courseStudentCount >= 12 ? 'border-rose-300 bg-rose-50 text-rose-800' : lecturer.courseStudentCount >= 10 ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-[#7EAAD6] bg-[#EEF6FD] text-[#153A6B]'
                  const globalActiveCount = (lecturer.existingActiveCount
                    ?? MAX_ACTIVE_APPEALS_PER_LECTURER - remainingGlobalQuota(lecturer)) + lecturer.globalDraftCount
                  return (
                    <span key={lecturer.lecturerId} className={cn('inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tabular-nums', tone)}>
                      <UserRound className="size-3.5" aria-hidden="true" />
                      {lecturer.lecturerName} · {lecturer.courseStudentCount}/12 SV
                      {globalActiveCount >= 18 ? <span className="font-normal">· toàn hệ thống {globalActiveCount}/24</span> : null}
                    </span>
                  )
                })}
              </div>
            ) : (
              <p className="text-sm text-[#314D70]">Chưa có giảng viên trong danh sách môn học.</p>
            )}
          </section>

          <section aria-label="Tìm và lọc đơn phúc khảo" className={cn(eoUi.card, 'flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center lg:justify-between sm:p-4')}>
            <label className="relative min-w-0 flex-1 lg:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#314D70]" aria-hidden="true" />
              <span className="sr-only">Tìm tên sinh viên hoặc mã sinh viên</span>
              <input className={cn(eoUi.inputField, 'pl-9')} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm tên sinh viên..." />
            </label>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Lọc trạng thái đơn">
              {([
                ['ALL', 'Tất cả', data.appeals.length],
                ['UNASSIGNED', 'Chờ phân', waitingAssignmentCount],
                ['ASSIGNED', 'Đã giao', assignedCount],
                ...(waitingUpdateCount > 0 || filter === 'LEGACY'
                  ? ([['LEGACY', 'Đơn cũ chờ cập nhật', waitingUpdateCount]] as const)
                  : []),
                ['DONE', 'Hoàn tất', data.appeals.filter((appeal) => ['APPROVED', 'REJECTED', 'CANCELLED'].includes(normalizeAppealStatus(appeal.status))).length],
              ] as const).map(([value, label, count]) => (
                <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={cn('min-h-9 rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]', filter === value ? 'border-[#1C4D8D] bg-[#E4F2FC] text-[#0F2854]' : 'border-[#7EAAD6] bg-white text-[#2B476B] hover:border-[#1C4D8D] hover:bg-[#F3F8FD]')}>
                  {label} <span className="ml-1 tabular-nums">{count}</span>
                </button>
              ))}
            </div>
          </section>

          {refreshing ? <p role="status" className="sr-only">Đang làm mới dữ liệu…</p> : null}
          {visibleAppeals.length === 0 && draftCount === 0 ? (
            <EmptyState icon={Users} title={data.appeals.length === 0 ? 'Chưa có đơn trong học kỳ này' : 'Không tìm thấy đơn phù hợp'} description={data.appeals.length === 0 ? 'Đơn của sinh viên sẽ xuất hiện tại đây khi được gửi.' : 'Thử đổi từ khóa hoặc bộ lọc trạng thái.'} compact />
          ) : (
            <section aria-label="Danh sách sinh viên phúc khảo" className={eoUi.card}>
              <div role="table" aria-label="Sinh viên và giảng viên chấm lại">
                <div role="rowgroup" className="hidden bg-[#E3F0FC] sm:block">
                  <div role="row" className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] border-b-[1.5px] border-[#78A5D4] px-5 py-3 text-xs font-semibold uppercase tracking-wide text-[#153661]">
                    <div role="columnheader">Sinh viên</div>
                    <div role="columnheader">Giảng viên chấm lại</div>
                  </div>
                </div>
                <div role="rowgroup" className="space-y-2.5 p-2.5 sm:space-y-0 sm:p-0">
              {visibleAppeals.map((appeal) => {
                const status = normalizeAppealStatus(appeal.status)
                const isPending = status === 'SUBMITTED_TO_EXAM_OFFICE'
                const isAssigned = status === 'ASSIGNED_TO_LECTURER'
                const isLegacy = status === 'REGRADED_BY_LECTURER'
                const isReassigning = isAssigned && reassigningAppealId === appeal.id
                const assignedLecturer = data.lecturers.find((lecturer) => lecturer.lecturerId === appeal.assignedTo)
                const effectiveLecturerId = draftAssignments[appeal.id] ?? ''
                const proposalsAvailable = data.proposalsByAppeal.has(appeal.id)
                const assignmentUnavailable = data.loadErrors.length > 0 || !proposalsAvailable
                const busy = busyAppealId === appeal.id
                const appealNumber = appealNumbers.get(appeal.id)
                return (
                  <div
                    role="row"
                    key={appeal.id}
                    id={`appeal-${appeal.id}`}
                    data-appeal-id={appeal.id}
                    className={cn(
                      eoUi.subCard,
                      'grid grid-cols-1 gap-3 bg-white p-3.5 transition-[border-color,background-color,box-shadow] sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] sm:items-center sm:rounded-none sm:border-0 sm:border-b sm:border-[#D6E4F2] sm:px-5 sm:py-3.5 sm:shadow-none sm:last:border-b-0',
                    )}
                  >
                    <div role="cell" className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-[#0F2854]">{appeal.studentName}</p>
                        {appealNumber ? <span className="rounded-full border border-[#9BBCE0] bg-[#E2EEF9] px-2 py-0.5 text-[11px] font-semibold text-[#153A6B]">Đơn #{appealNumber.number}</span> : null}
                      </div>
                      <p className="mt-0.5 font-mono text-xs font-medium text-[#314D70]">{appeal.studentCode || 'Chưa có MSSV'}</p>
                    </div>
                    <div role="cell" className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
                      {isPending ? (
                        <>
                          <label className="min-w-0 flex-1">
                            <span className="sr-only">Chọn giảng viên chấm lại cho {appeal.studentName}</span>
                            <select
                              className={eoUi.selectField}
                              value={effectiveLecturerId}
                              disabled={assignmentUnavailable || isAnySingleActionBusy || savingBatch || refreshing}
                              onChange={(event) => {
                                const selectedLecturerId = event.currentTarget.value
                                setDraftAssignments((current) => {
                                const next = { ...current }
                                if (selectedLecturerId) next[appeal.id] = selectedLecturerId
                                else delete next[appeal.id]
                                return next
                                })
                              }}
                            >
                              <option value="">Chọn giảng viên chấm lại...</option>
                              {data.lecturers.map((lecturer) => {
                                const allowed = isLecturerEligibleForAppeal(appeal, lecturer.lecturerId, data.proposalsByAppeal)
                                const currentStudentSet = loads.get(lecturer.lecturerId) ?? new Set<string>()
                                const courseFull = !currentStudentSet.has(appeal.studentId) && currentStudentSet.size >= MAX_STUDENTS_PER_COURSE
                                const selectedDraftCount = draftCounts.get(lecturer.lecturerId) ?? 0
                                const otherDraftCount = selectedDraftCount - (effectiveLecturerId === lecturer.lecturerId ? 1 : 0)
                                const globalFull = remainingGlobalQuota(lecturer) <= otherDraftCount
                                const disabled = !allowed || courseFull || globalFull
                                const reason = !allowed ? ' · Giám khảo đầu/không đủ điều kiện' : courseFull ? ' · Đủ 12/12 SV' : globalFull ? ' · Đủ tải hệ thống 24 đơn' : ''
                                return <option key={lecturer.lecturerId} value={lecturer.lecturerId} disabled={disabled}>{lecturer.lecturerName} ({currentStudentSet.size}/12 SV){reason}</option>
                              })}
                            </select>
                          </label>
                          <button type="button" className={cn(eoUi.btnPrimary, 'w-full shrink-0 sm:w-auto')} disabled={!effectiveLecturerId || assignmentUnavailable || isAnySingleActionBusy || savingBatch || refreshing} onClick={() => void submitAssignment(appeal, effectiveLecturerId)}>
                            {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
                            Phân công
                          </button>
                        </>
                      ) : isReassigning ? (
                        <>
                          <label className="min-w-0 flex-1">
                            <span className="sr-only">Đổi giảng viên chấm lại cho {appeal.studentName}</span>
                            <select
                              className={eoUi.selectField}
                              value={reassignLecturerId}
                              disabled={isAnySingleActionBusy || savingBatch || refreshing}
                              onChange={(event) => setReassignLecturerId(event.currentTarget.value)}
                            >
                              <option value="">Chọn giảng viên thay thế...</option>
                              {data.lecturers.map((lecturer) => {
                                const isCurrent = lecturer.lecturerId === appeal.assignedTo
                                const isInitialGrader =
                                  (Boolean(appeal.initialExaminerUserId) && lecturer.lecturerId === appeal.initialExaminerUserId)
                                  || (Boolean(appeal.initialAuditorUserId) && lecturer.lecturerId === appeal.initialAuditorUserId)
                                const currentStudentSet = loads.get(lecturer.lecturerId) ?? new Set<string>()
                                const courseFull = !isCurrent && !currentStudentSet.has(appeal.studentId) && currentStudentSet.size >= MAX_STUDENTS_PER_COURSE
                                const selectedDraftCount = draftCounts.get(lecturer.lecturerId) ?? 0
                                const globalFull = !isCurrent && remainingGlobalQuota(lecturer) <= selectedDraftCount
                                const disabled = isCurrent || isInitialGrader || courseFull || globalFull
                                const reason = isCurrent
                                  ? ' · Đang phụ trách'
                                  : isInitialGrader
                                    ? ' · Giám khảo đầu/hậu kiểm'
                                    : courseFull
                                      ? ' · Đủ 12/12 SV'
                                      : globalFull
                                        ? ' · Đủ tải hệ thống 24 đơn'
                                        : ''
                                return (
                                  <option key={lecturer.lecturerId} value={lecturer.lecturerId} disabled={disabled}>
                                    {lecturer.lecturerName} ({currentStudentSet.size}/12 SV){reason}
                                  </option>
                                )
                              })}
                            </select>
                          </label>
                          <div className="flex shrink-0 items-center gap-2">
                            <button
                              type="button"
                              className={cn(eoUi.btnPrimary, 'h-9 text-xs')}
                              disabled={!reassignLecturerId || isAnySingleActionBusy || savingBatch || refreshing}
                              onClick={() => void submitAssignment(appeal, reassignLecturerId, true)}
                            >
                              {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Check className="size-3.5" aria-hidden="true" />}
                              Lưu đổi GV
                            </button>
                            <button
                              type="button"
                              className={cn(eoUi.btnOutline, 'h-9 text-xs')}
                              disabled={busy}
                              onClick={() => {
                                setReassigningAppealId('')
                                setReassignLecturerId('')
                              }}
                            >
                              Hủy
                            </button>
                          </div>
                        </>
                      ) : (
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-[#244B76]">{appeal.assignedToName || assignedLecturer?.lecturerName || 'Chưa rõ giảng viên'}</span>
                          <span className={appealStatusLabel(appeal).className}>{appealStatusLabel(appeal).text}</span>
                          {isAssigned && data.lecturers.length > 1 && data.loadErrors.length === 0 ? (
                            <button
                              type="button"
                              className={cn(eoUi.btnOutline, 'h-9 text-xs')}
                              disabled={isAnySingleActionBusy || savingBatch || refreshing}
                              onClick={() => {
                                setReassigningAppealId(appeal.id)
                                setReassignLecturerId('')
                              }}
                            >
                              Đổi GV
                            </button>
                          ) : null}
                          {isLegacy ? (
                            <button
                              type="button"
                              className={cn(eoUi.btnOutline, 'h-9 text-xs')}
                              disabled={isAnySingleActionBusy || savingBatch || refreshing || appeal.proposedScore === null}
                              title={appeal.proposedScore === null ? 'Đơn chưa có điểm đề xuất.' : `Cập nhật điểm ${appeal.proposedScore.toFixed(2)}`}
                              onClick={() => void updateLegacyScore(appeal)}
                            >
                              {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
                              Cập nhật điểm{appeal.proposedScore !== null ? ` (${appeal.proposedScore.toFixed(2)})` : ''}
                            </button>
                          ) : null}
                        </div>
                      )}
                    </div>
                  </div>
                )
              })}
                  {visibleAppeals.length === 0 ? (
                    <div role="row" className="grid grid-cols-1 border-b border-[#D6E4F2] px-3.5 py-3.5 text-sm text-[#526D8F] sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] sm:px-5">
                      <div role="cell" aria-colspan={2} className="sm:col-span-2">Không tìm thấy đơn phù hợp với bộ lọc hiện tại.</div>
                    </div>
                  ) : null}
                  {draftCount > 0 ? (
                    <div role="row" className={cn(eoUi.subCard, 'grid grid-cols-1 gap-3 border-[#9BC2E6] bg-[#E6F3FE] p-3.5 sm:-mt-px sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] sm:items-center sm:rounded-none sm:border-0 sm:border-t sm:border-[#9BC2E6] sm:px-5 sm:py-3.5 sm:shadow-none')}>
                      <div role="cell" className="min-w-0">
                        <p className="text-sm font-semibold text-[#0F172A]">Đã chọn giảng viên cho {draftCount} đơn</p>
                      </div>
                      <div role="cell" className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                        <button type="button" className={eoUi.btnOutline} onClick={() => setDraftAssignments({})} disabled={savingBatch || isAnySingleActionBusy || refreshing}>Hủy chọn</button>
                        <button type="button" className={eoUi.btnPrimary} onClick={() => void submitBatch()} disabled={savingBatch || isAnySingleActionBusy || refreshing}>
                          {savingBatch ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
                          Lưu phân công ({draftCount})
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          )}

        </>
      ) : null}

      {loading && data.appeals.length === 0 ? <div role="status" className="rounded-xl border border-[#B4C9DF] bg-white px-4 py-6 text-center text-sm text-[#526D8F]">Đang tải đơn phúc khảo…</div> : null}
    </div>
  )
}
