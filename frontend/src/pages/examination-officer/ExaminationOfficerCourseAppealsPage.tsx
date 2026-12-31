import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ClipboardCheck, FileText, LoaderCircle, RefreshCw, Search, Sparkles, Users, X } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { StatusTabs } from '@/components/common/StatusTabs'
import { toast } from '@/components/common/toastStore'
import { eoUi } from '@/components/examination-officer/eoUi'
import { OverdueSlaBadge } from '@/components/examination-officer/OverdueSlaBadge'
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

type AppealFilter = 'ALL' | 'UNASSIGNED' | 'ASSIGNED' | 'LEGACY' | 'DONE' | 'CANCELLED'

const APPEAL_TABLE_COLUMNS =
  'text-left xl:gap-x-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1.15fr)_minmax(0,0.55fr)_minmax(0,0.9fr)_minmax(0,1.5fr)]'
const APPEAL_STATUS_TAB_DOT_CLASSES = {
  ALL: 'bg-[#1C4D8D]',
  UNASSIGNED: 'bg-amber-500',
  ASSIGNED: 'bg-violet-600',
  LEGACY: 'bg-orange-500',
  DONE: 'bg-emerald-600',
  CANCELLED: 'bg-rose-600',
} as const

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
  if (status === 'ASSIGNED_TO_LECTURER') return { text: 'Đang chấm lại', className: eoUi.pillBrand }
  if (status === 'REGRADED_BY_LECTURER') return { text: 'Đơn cũ chờ cập nhật', className: eoUi.pillBrand }
  if (status === 'APPROVED') return { text: 'Đã chốt điểm', className: eoUi.pillSuccess }
  if (status === 'REJECTED') return { text: 'Đã từ chối', className: eoUi.pillDanger }
  if (status === 'CANCELLED') return { text: 'Đã hủy', className: eoUi.pillDanger }
  return { text: 'Trạng thái chưa xác định', className: eoUi.pillNeutral }
}

function matchesFilter(appeal: Appeal, filter: AppealFilter): boolean {
  const status = normalizeAppealStatus(appeal.status)
  if (filter === 'UNASSIGNED') return status === 'SUBMITTED_TO_EXAM_OFFICE'
  if (filter === 'ASSIGNED') return status === 'ASSIGNED_TO_LECTURER'
  if (filter === 'LEGACY') return status === 'REGRADED_BY_LECTURER'
  if (filter === 'DONE') return ['APPROVED', 'REJECTED'].includes(status)
  if (filter === 'CANCELLED') return status === 'CANCELLED'
  return true
}

function getAppealPriority(status: string): number {
  if (status === 'SUBMITTED_TO_EXAM_OFFICE') return 0
  if (status === 'REGRADED_BY_LECTURER') return 1
  if (status === 'ASSIGNED_TO_LECTURER') return 2
  if (status === 'APPROVED' || status === 'REJECTED') return 3
  if (status === 'CANCELLED') return 4
  return 5
}

function compareAppealsByWorkflowPriority(left: Appeal, right: Appeal): number {
  const leftStatus = normalizeAppealStatus(left.status)
  const rightStatus = normalizeAppealStatus(right.status)
  const priorityDifference = getAppealPriority(leftStatus) - getAppealPriority(rightStatus)
  if (priorityDifference !== 0) return priorityDifference

  const leftTime = Date.parse(left.createdAt)
  const rightTime = Date.parse(right.createdAt)
  const validLeftTime = Number.isFinite(leftTime)
  const validRightTime = Number.isFinite(rightTime)
  if (validLeftTime && validRightTime && leftTime !== rightTime) {
    return getAppealPriority(leftStatus) <= 2 ? leftTime - rightTime : rightTime - leftTime
  }
  if (validLeftTime !== validRightTime) return validLeftTime ? -1 : 1
  return left.id.localeCompare(right.id)
}

function formatAppealDateTime(value: string): string {
  if (!value) return 'Chưa có thông tin'
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleString('vi-VN')
}

function formatAppealDateTimeParts(value: string): { date: string; time: string | null } {
  if (!value) return { date: 'Chưa có thông tin', time: null }
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return { date: value, time: null }

  return {
    date: parsed.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    time: parsed.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  }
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

interface AppealDetailsDrawerProps {
  appeal: Appeal
  appealNumber?: { number: number; total: number }
  sessionTitle: string
  assignedLecturerName: string
  onClose: () => void
}

function AppealDetailsDrawer({
  appeal,
  appealNumber,
  sessionTitle,
  assignedLecturerName,
  onClose,
}: AppealDetailsDrawerProps) {
  const dialogRef = useRef<HTMLElement | null>(null)
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const status = appealStatusLabel(appeal)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return

    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const previousBodyOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    closeButtonRef.current?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }
      if (event.key !== 'Tab') return

      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
        ),
      )
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.body.style.overflow = previousBodyOverflow
      previousFocus?.focus()
    }
  }, [onClose])

  const formattedOriginalScore =
    typeof appeal.originalScore === 'number' && Number.isFinite(appeal.originalScore)
      ? appeal.originalScore.toFixed(2)
      : 'Chưa có dữ liệu'

  return (
    <div
      className="fixed inset-0 z-[100] flex justify-end bg-[#102B4F]/40 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="appeal-details-title"
        tabIndex={-1}
        className="flex h-full w-full max-w-2xl flex-col border-l border-[#B7CCE2] bg-white shadow-[-18px_0_48px_-22px_rgba(15,40,84,0.5)] outline-none"
      >
        <header className="flex shrink-0 items-start justify-between gap-4 border-b border-[#D6E4F2] bg-[#F4F9FD] px-5 py-4 sm:px-7">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#526D8F]">Chi tiết phúc khảo</p>
            <h2 id="appeal-details-title" className="mt-1 text-lg font-bold text-[#0F2854]">
              {appealNumber ? `Đơn #${appealNumber.number} / ${appealNumber.total}` : 'Đơn phúc khảo'}
            </h2>
            <p className="mt-1 truncate text-sm text-[#526D8F]">{sessionTitle || appeal.sessionTitle || 'Chưa rõ đợt thi'}</p>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            aria-label="Đóng chi tiết đơn"
            onClick={onClose}
            className={cn(eoUi.btnOutline, 'size-10 shrink-0 px-0')}
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-7">
          <span className={status.className}>{status.text}</span>

          <section aria-labelledby="appeal-student-info-title" className="rounded-2xl border border-[#D6E4F2] bg-white p-4">
            <h3 id="appeal-student-info-title" className="text-sm font-bold text-[#0F2854]">Thông tin sinh viên</h3>
            <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-[#526D8F]">Họ tên</dt>
                <dd className="mt-0.5 text-sm font-semibold text-[#0F2854]">{appeal.studentName || 'Chưa có thông tin'}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#526D8F]">MSSV</dt>
                <dd className="mt-0.5 font-mono text-sm font-semibold text-[#0F2854]">{appeal.studentCode || 'Chưa có thông tin'}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#526D8F]">Ngày gửi đơn</dt>
                <dd className="mt-0.5 text-sm font-medium text-[#0F2854]">{formatAppealDateTime(appeal.createdAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-[#526D8F]">Đợt thi</dt>
                <dd className="mt-0.5 text-sm font-medium text-[#0F2854]">{sessionTitle || appeal.sessionTitle || 'Chưa có thông tin'}</dd>
              </div>
            </dl>
          </section>

          <section aria-labelledby="appeal-score-title" className="rounded-2xl border border-[#D6E4F2] bg-white p-4">
            <h3 id="appeal-score-title" className="text-sm font-bold text-[#0F2854]">Thông tin điểm</h3>
            <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-[#526D8F]">Điểm gốc</dt>
                <dd className="mt-0.5 text-lg font-bold tabular-nums text-[#0F2854]">{formattedOriginalScore}</dd>
              </div>
              {appeal.proposedScore !== null ? (
                <div>
                  <dt className="text-xs text-[#526D8F]">Điểm đề xuất</dt>
                  <dd className="mt-0.5 text-lg font-bold tabular-nums text-[#0F2854]">{appeal.proposedScore.toFixed(2)}</dd>
                </div>
              ) : null}
              {assignedLecturerName ? (
                <div className="sm:col-span-2">
                  <dt className="text-xs text-[#526D8F]">Giảng viên chấm lại</dt>
                  <dd className="mt-0.5 text-sm font-semibold text-[#0F2854]">{assignedLecturerName}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section aria-labelledby="appeal-reason-title" className="rounded-2xl border border-[#D6E4F2] bg-white p-4">
            <h3 id="appeal-reason-title" className="text-sm font-bold text-[#0F2854]">Lý do phúc khảo</h3>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#314D70]">{appeal.reason || 'Sinh viên chưa cung cấp lý do.'}</p>
          </section>

          {appeal.reviewNotes || appeal.decisionNotes ? (
            <section aria-labelledby="appeal-review-title" className="rounded-2xl border border-[#D6E4F2] bg-[#F8FBFE] p-4">
              <h3 id="appeal-review-title" className="text-sm font-bold text-[#0F2854]">Nhận xét và quyết định</h3>
              {appeal.reviewNotes ? (
                <div className="mt-2">
                  <p className="text-xs font-semibold text-[#526D8F]">Nhận xét</p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-[#314D70]">{appeal.reviewNotes}</p>
                </div>
              ) : null}
              {appeal.decisionNotes ? (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-[#526D8F]">Ghi chú quyết định</p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-6 text-[#314D70]">{appeal.decisionNotes}</p>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>

        <footer className="flex shrink-0 justify-end border-t border-[#D6E4F2] bg-[#F8FBFE] px-5 py-3 sm:px-7">
          <button type="button" className={eoUi.btnOutline} onClick={onClose}>Đóng</button>
        </footer>
      </section>
    </div>
  )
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
  const [selectedAppealId, setSelectedAppealId] = useState('')
  const [draftAssignments, setDraftAssignments] = useState<Record<string, string>>({})
  const [reassigningAppealId, setReassigningAppealId] = useState('')
  const [reassignLecturerId, setReassignLecturerId] = useState('')
  const [busyAppealId, setBusyAppealId] = useState('')
  const [savingBatch, setSavingBatch] = useState(false)
  const closeAppealDetails = useCallback(() => setSelectedAppealId(''), [])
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
        setSelectedAppealId('')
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
      .sort(compareAppealsByWorkflowPriority)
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
  const completedCount = data.appeals.filter((appeal) => ['APPROVED', 'REJECTED'].includes(normalizeAppealStatus(appeal.status))).length
  const cancelledCount = data.appeals.filter((appeal) => normalizeAppealStatus(appeal.status) === 'CANCELLED').length
  const isAnySingleActionBusy = Boolean(busyAppealId)
  const pendingIds = new Set(data.appeals
    .filter((appeal) => normalizeAppealStatus(appeal.status) === 'SUBMITTED_TO_EXAM_OFFICE')
    .map((appeal) => appeal.id))
  const validDraftEntries = Object.entries(draftAssignments)
    .filter(([appealId, lecturerId]) => pendingIds.has(appealId) && Boolean(lecturerId))
  const draftCount = validDraftEntries.length
  const selectedAppeal = data.appeals.find((appeal) => appeal.id === selectedAppealId)
  const selectedAppealSession = selectedAppeal
    ? data.sessions.find((session) => session.id === selectedAppeal.sessionId)
    : undefined
  const selectedAppealLecturer = selectedAppeal
    ? data.lecturers.find((lecturer) => lecturer.lecturerId === selectedAppeal.assignedTo)
    : undefined

  const displaySession = data.sessions.find((session) => session.semesterId === semesterId) ?? data.sessions[0]
  const appealStatusTabs = ([
    ['ALL', 'Tất cả', data.appeals.length],
    ['UNASSIGNED', 'Chờ phân công', waitingAssignmentCount],
    ['ASSIGNED', 'Đang chấm lại', assignedCount],
    ...(waitingUpdateCount > 0 || filter === 'LEGACY'
      ? ([['LEGACY', 'Đơn cũ chờ cập nhật', waitingUpdateCount]] as const)
      : []),
    ['DONE', 'Đã hoàn tất', completedCount],
    ...(cancelledCount > 0 || filter === 'CANCELLED'
      ? ([['CANCELLED', 'Đã hủy', cancelledCount]] as const)
      : []),
  ] as const).map(([value, label, count]) => ({
    value,
    label,
    count,
    dotClass: APPEAL_STATUS_TAB_DOT_CLASSES[value],
  }))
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
      <header className={eoUi.contentPageHeader}>
        <div className="min-w-0">
          <Link
            to="/examination-officer/appeals"
            className={cn(eoUi.contentPageActionOutline, 'mb-1.5 h-7 rounded-full px-2.5 text-xs')}
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" /> Danh sách môn
          </Link>
          <div className="min-w-0 space-y-1">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className={eoUi.contentPageIconWrap}>
                <ClipboardCheck className={eoUi.contentPageIcon} aria-hidden="true" />
              </span>
              <h2 className={eoUi.contentPageTitle}>{pageTitle}</h2>
            </div>
            {semesterId ? <p className={eoUi.contentPageSubtitle}>Học kỳ {courseGroup?.semesterCode || getReadableSemester(semesterId, data.semesters)}</p> : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <span className={eoUi.contentPagePill}>Chờ phân công: {waitingAssignmentCount}</span>
          <span className={eoUi.contentPagePill}>Đang chấm lại: {assignedCount}</span>
          {waitingUpdateCount > 0 ? <span className={eoUi.contentPagePill}>Đơn cũ chờ cập nhật: {waitingUpdateCount}</span> : null}
          {waitingAssignmentCount > 0 ? (
            <button type="button" className={eoUi.contentPageActionPrimary} onClick={suggestAssignments} disabled={loading || refreshing || savingBatch || isAnySingleActionBusy || data.loadErrors.length > 0 || data.lecturers.length === 0}>
              <Sparkles className="size-3.5" aria-hidden="true" />
              <span>Gợi ý phân đều</span>
            </button>
          ) : null}
          <button type="button" className={eoUi.contentPageActionOutline} onClick={() => void load()} disabled={loading || refreshing}>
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
          <FilterDropMenu
            label="Chọn học kỳ"
            value=""
            options={semesterIds.map((id) => ({
              value: id,
              label: getReadableSemester(id, data.semesters),
            }))}
            onChange={setSemester}
            className="mt-3 w-full max-w-sm"
            matchTriggerWidth
            followTrigger
            wrapOptions
            buttonClassName={eoUi.filterButton}
          />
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

          <section aria-label="Tìm và lọc đơn phúc khảo" className={cn(eoUi.card, 'flex flex-col gap-3 p-3.5 lg:flex-row lg:items-center lg:justify-between sm:p-4')}>
            <label className="relative min-w-0 flex-1 lg:max-w-sm">
              <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#314D70]" aria-hidden="true" />
              <span className="sr-only">Tìm tên sinh viên hoặc mã sinh viên</span>
              <input className={cn(eoUi.inputField, 'pl-9')} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo tên sinh viên hoặc MSSV..." />
            </label>
            <StatusTabs
              label="Lọc trạng thái đơn"
              value={filter}
              options={appealStatusTabs}
              onChange={setFilter}
              variant="tabs"
            />
          </section>

          {refreshing ? <p role="status" className="sr-only">Đang làm mới dữ liệu…</p> : null}
          {visibleAppeals.length === 0 && draftCount === 0 ? (
            <EmptyState icon={Users} title={data.appeals.length === 0 ? 'Chưa có đơn trong học kỳ này' : 'Không tìm thấy đơn phù hợp'} description={data.appeals.length === 0 ? 'Đơn của sinh viên sẽ xuất hiện tại đây khi được gửi.' : 'Thử đổi từ khóa hoặc bộ lọc trạng thái.'} compact />
          ) : (
            <section aria-label="Danh sách sinh viên phúc khảo" className={eoUi.card}>
              <div role="table" aria-label="Danh sách đơn phúc khảo">
                <div role="rowgroup" className="hidden bg-[#E3F0FC] xl:block">
                  <div role="row" className={cn('grid border-b-[1.5px] border-[#78A5D4] px-5 py-3 text-xs font-semibold uppercase tracking-wide text-[#153661]', APPEAL_TABLE_COLUMNS)}>
                    <div role="columnheader">Sinh viên</div>
                    <div role="columnheader">Đơn phúc khảo</div>
                    <div role="columnheader">Điểm gốc</div>
                    <div role="columnheader">Trạng thái</div>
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
                const appealDateTime = formatAppealDateTimeParts(appeal.createdAt)
                return (
                  <div
                    role="row"
                    key={appeal.id}
                    id={`appeal-${appeal.id}`}
                    data-appeal-id={appeal.id}
                    className={cn(eoUi.subCard, 'grid grid-cols-1 items-center gap-3 bg-white p-3.5 transition-[border-color,background-color,box-shadow] xl:rounded-none xl:border-0 xl:border-b xl:border-[#D6E4F2] xl:px-5 xl:py-3.5 xl:shadow-none xl:last:border-b-0', APPEAL_TABLE_COLUMNS)}
                  >
                    <div role="cell" className="min-w-0">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#526D8F] xl:hidden">Sinh viên</p>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-[#0F2854]">{appeal.studentName}</p>
                      </div>
                      <p className="mt-0.5 font-mono text-xs font-medium text-[#314D70]">{appeal.studentCode || 'Chưa có MSSV'}</p>
                    </div>
                    <div role="cell" className="min-w-0">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#526D8F] xl:hidden">Đơn phúc khảo</p>
                      <div className="grid min-w-0 grid-cols-[minmax(0,10ch)_max-content] items-center justify-start gap-3 text-xs">
                        <div className="min-w-0 [overflow-wrap:anywhere]">
                          <time dateTime={appeal.createdAt} className="block text-xs font-semibold text-[#1E3A5F] tabular-nums">
                            {appealDateTime.date}
                          </time>
                          {appealDateTime.time ? (
                            <span className="mt-0.5 block text-xs font-medium text-[#526D8F] tabular-nums">
                              {appealDateTime.time}
                            </span>
                          ) : null}
                          {appealNumber ? <span className="mt-1 block text-[11px] font-medium text-[#526D8F]">Đơn #{appealNumber.number}/{appealNumber.total}</span> : null}
                        </div>
                        <button
                          type="button"
                          className={cn(eoUi.btnOutline, 'h-9 whitespace-nowrap border-[#B8D2EA] bg-[#F4F9FE] px-2.5 text-xs text-[#1C4D8D] enabled:hover:translate-y-0 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#1C4D8D] enabled:hover:text-white')}
                          aria-label={`Xem chi tiết đơn phúc khảo của ${appeal.studentName}`}
                          onClick={() => setSelectedAppealId(appeal.id)}
                        >
                          <FileText className="size-3.5" aria-hidden="true" /> Chi tiết
                        </button>
                      </div>
                    </div>
                    <div role="cell" className="min-w-0">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#526D8F] xl:hidden">Điểm gốc</p>
                      <p className="text-sm font-semibold tabular-nums text-[#0F2854]">
                        {typeof appeal.originalScore === 'number' && Number.isFinite(appeal.originalScore)
                          ? appeal.originalScore.toFixed(2)
                          : 'Chưa có dữ liệu'}
                      </p>
                    </div>
                    <div role="cell" className="min-w-0">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#526D8F] xl:hidden">Trạng thái</p>
                      <span className={appealStatusLabel(appeal).className}>{appealStatusLabel(appeal).text}</span>
                      <OverdueSlaBadge isOverdue={appeal.isOverdueSla} pendingHours={appeal.pendingHours} className="mt-1.5" />
                    </div>
                    <div role="cell" className="flex min-w-0 flex-col gap-2">
                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#526D8F] xl:hidden">Giảng viên chấm lại</p>
                      {isPending ? (
                        <>
                          <FilterDropMenu
                            label={`Chọn giảng viên chấm lại cho ${appeal.studentName}`}
                            value={effectiveLecturerId}
                            className="min-w-0 flex-1"
                            buttonClassName="h-9"
                            matchTriggerWidth
                            followTrigger
                            wrapOptions
                            disabled={assignmentUnavailable || isAnySingleActionBusy || savingBatch || refreshing}
                            options={[
                              { value: '', label: 'Chọn giảng viên chấm lại...' },
                              ...data.lecturers.map((lecturer) => {
                                const allowed = isLecturerEligibleForAppeal(appeal, lecturer.lecturerId, data.proposalsByAppeal)
                                const currentStudentSet = loads.get(lecturer.lecturerId) ?? new Set<string>()
                                const courseFull = !currentStudentSet.has(appeal.studentId) && currentStudentSet.size >= MAX_STUDENTS_PER_COURSE
                                const selectedDraftCount = draftCounts.get(lecturer.lecturerId) ?? 0
                                const otherDraftCount = selectedDraftCount - (effectiveLecturerId === lecturer.lecturerId ? 1 : 0)
                                const globalFull = remainingGlobalQuota(lecturer) <= otherDraftCount
                                const disabled = !allowed || courseFull || globalFull
                                const description = !allowed
                                  ? 'Không đủ điều kiện chấm lại đơn này'
                                  : courseFull
                                    ? 'Đã đủ số sinh viên tối đa của môn'
                                    : globalFull
                                      ? 'Đã đủ tải chấm lại hiện tại'
                                      : undefined
                                return {
                                  value: lecturer.lecturerId,
                                  label: `${lecturer.lecturerName} · ${currentStudentSet.size}/${MAX_STUDENTS_PER_COURSE} SV`,
                                  disabled,
                                  description,
                                }
                              }),
                            ]}
                            onChange={(selectedLecturerId) => {
                              setDraftAssignments((current) => {
                                const next = { ...current }
                                if (selectedLecturerId) next[appeal.id] = selectedLecturerId
                                else delete next[appeal.id]
                                return next
                              })
                            }}
                          />
                          <button type="button" className={cn(eoUi.btnPrimary, 'w-full shrink-0 sm:w-auto')} disabled={!effectiveLecturerId || assignmentUnavailable || isAnySingleActionBusy || savingBatch || refreshing} onClick={() => void submitAssignment(appeal, effectiveLecturerId)}>
                            {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Check className="size-4" aria-hidden="true" />}
                            Phân công
                          </button>
                        </>
                      ) : isReassigning ? (
                        <>
                          <FilterDropMenu
                            label={`Đổi giảng viên chấm lại cho ${appeal.studentName}`}
                            value={reassignLecturerId}
                            className="min-w-0 flex-1"
                            buttonClassName="h-9"
                            matchTriggerWidth
                            followTrigger
                            wrapOptions
                            disabled={isAnySingleActionBusy || savingBatch || refreshing}
                            options={[
                              { value: '', label: 'Chọn giảng viên thay thế...' },
                              ...data.lecturers.map((lecturer) => {
                                const isCurrent = lecturer.lecturerId === appeal.assignedTo
                                const isInitialGrader =
                                  (Boolean(appeal.initialExaminerUserId) && lecturer.lecturerId === appeal.initialExaminerUserId)
                                  || (Boolean(appeal.initialAuditorUserId) && lecturer.lecturerId === appeal.initialAuditorUserId)
                                const currentStudentSet = loads.get(lecturer.lecturerId) ?? new Set<string>()
                                const courseFull = !isCurrent && !currentStudentSet.has(appeal.studentId) && currentStudentSet.size >= MAX_STUDENTS_PER_COURSE
                                const selectedDraftCount = draftCounts.get(lecturer.lecturerId) ?? 0
                                const globalFull = !isCurrent && remainingGlobalQuota(lecturer) <= selectedDraftCount
                                const disabled = isCurrent || isInitialGrader || courseFull || globalFull
                                const description = isCurrent
                                  ? 'Đang phụ trách đơn này'
                                  : isInitialGrader
                                    ? 'Là giám khảo của bài thi gốc'
                                    : courseFull
                                      ? 'Đã đủ số sinh viên tối đa của môn'
                                      : globalFull
                                        ? 'Đã đủ tải chấm lại hiện tại'
                                        : undefined
                                return {
                                  value: lecturer.lecturerId,
                                  label: `${lecturer.lecturerName} · ${currentStudentSet.size}/${MAX_STUDENTS_PER_COURSE} SV`,
                                  disabled,
                                  description,
                                }
                              }),
                            ]}
                            onChange={setReassignLecturerId}
                          />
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
                        <div className={cn('min-w-0 items-center gap-2', isAssigned ? 'grid grid-cols-[minmax(0,1fr)_auto]' : 'flex flex-wrap')}>
                          <span className="min-w-0 text-sm font-semibold text-[#244B76] [overflow-wrap:anywhere]">{appeal.assignedToName || assignedLecturer?.lecturerName || 'Chưa rõ giảng viên'}</span>
                          {isAssigned && data.lecturers.length > 1 && data.loadErrors.length === 0 ? (
                            <button
                              type="button"
                              className={cn(eoUi.btnOutline, 'h-9 whitespace-nowrap text-xs')}
                              disabled={isAnySingleActionBusy || savingBatch || refreshing}
                              onClick={() => {
                                setReassigningAppealId(appeal.id)
                                setReassignLecturerId('')
                              }}
                            >
                              Đổi giảng viên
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
                    <div role="row" className={cn('grid grid-cols-1 border-b border-[#D6E4F2] px-3.5 py-3.5 text-sm text-[#526D8F] sm:px-5', APPEAL_TABLE_COLUMNS)}>
                      <div role="cell" aria-colspan={5} className="xl:col-span-5">Không tìm thấy đơn phù hợp với bộ lọc hiện tại.</div>
                    </div>
                  ) : null}
                  {draftCount > 0 ? (
                    <div role="row" className={cn(eoUi.subCard, 'grid grid-cols-1 gap-3 border-[#9BC2E6] bg-[#E6F3FE] p-3.5 xl:-mt-px xl:rounded-none xl:border-0 xl:border-t xl:px-5 xl:py-3.5 xl:shadow-none', APPEAL_TABLE_COLUMNS)}>
                      <div role="cell" className="min-w-0">
                        <p className="text-sm font-semibold text-[#0F172A]">Đã chọn giảng viên cho {draftCount} đơn</p>
                      </div>
                      <div role="cell" className="flex min-w-0 flex-wrap items-center gap-2 xl:col-span-4 xl:justify-end">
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
      {selectedAppeal ? (
        <AppealDetailsDrawer
          appeal={selectedAppeal}
          appealNumber={appealNumbers.get(selectedAppeal.id)}
          sessionTitle={selectedAppealSession?.title || selectedAppeal.sessionTitle || ''}
          assignedLecturerName={selectedAppeal.assignedToName || selectedAppealLecturer?.lecturerName || ''}
          onClose={closeAppealDetails}
        />
      ) : null}
    </div>
  )
}
