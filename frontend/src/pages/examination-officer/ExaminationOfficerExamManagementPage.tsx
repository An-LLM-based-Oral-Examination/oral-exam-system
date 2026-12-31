import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  CalendarDays,
  Plus,
  RefreshCw,
  Send,
} from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { apiClient } from '@/services/api.client'
import { authService } from '@/services/auth.service'
import { classService } from '@/services/class.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import type { SemesterCourseOffering, SemesterOption } from '@/types/class.types'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type {
  BusyScheduleShift,
  CandidateImportPreviewResponse,
  CreateOfficialExamSessionRequest,
  ExamAttemptType,
  ExamShift,
  OfficialExamSession,
  OfficialExamStudentLookup,
  SemesterEligibleExamCourse,
} from '@/types/officialExam.types'
import { eoUi } from '@/components/examination-officer/eoUi'
import {
  ExamCardsSkeleton,
  SessionFiveStepProgress,
} from '@/components/examination-officer/PortalVipPrimitives'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { StatusTabs } from '@/components/common/StatusTabs'
import { SearchField } from '@/components/common/SearchField'
import { toast } from '@/components/common/toastStore'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { userMessage } from '@/lib/userMessage'
import {
  getAcademicProgramFilterOptions,
  matchesAcademicProgram,
} from '@/components/examination-officer/academicProgramFilters'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import {
  CreateSingleShiftDialog,
  CreatedShiftSuccessDialog,
} from '@/components/examination-officer/SingleShiftDialog'
import { RequestSemesterPreparationDialog } from '@/components/examination-officer/RequestSemesterPreparationDialog'
import {
  computeDefaultRequiredExamSets,
  formatAttemptTypeLabel,
  formatEoDate,
  getOperationalStageMeta,
  getSessionStatusMeta,
  isSemesterOpenForSetup,
  MAX_MANUAL_CANDIDATES,
  parseManualStudentCodes,
  resolveDefaultExamDate,
} from '@/components/examination-officer/eoFormatters'
import {
  collectBusyScheduleForWindow,
  createInitialShiftForm,
  getDefaultShiftWindow,
  getLocalTodayDate,
  INITIAL_CREATE_SHIFT_FORM,
  isShiftWindowInsideSemester,
  mergeBusyScheduleSources,
  normalizeRoomKey,
  resolveShiftStaffPools,
  suggestNextShiftGroupName,
  suggestNextShiftWindowFromExisting,
  toUtcIso,
  toVietnamDateYmd,
  type BusyScheduleSourceShift,
  type CreateShiftFormState,
  type CreatedShiftNotice,
} from '@/components/examination-officer/shiftStaffHelpers'

function withDefaultRoomNames(form: CreateShiftFormState): CreateShiftFormState {
  return {
    ...form,
    shifts: form.shifts.map((shift) => ({
      ...shift,
      rooms: shift.rooms.map((room, idx) => ({
        ...room,
        roomLab: room.roomLab.trim() ? room.roomLab : `Phòng ${101 + idx}`,
      })),
    })),
  }
}

function normalizeExamSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLocaleLowerCase('vi-VN')
    .trim()
    .replace(/\s+/g, ' ')
}

function isDateInsideSemester(date: string, semester: SemesterOption | undefined) {
  if (!semester || !date || !semester.startDate || !semester.endDate) return true
  const normalizedDate = toVietnamDateYmd(date)
  if (!normalizedDate) return true
  return (
    normalizedDate >= semester.startDate.slice(0, 10) &&
    normalizedDate <= semester.endDate.slice(0, 10)
  )
}

const PROVISIONAL_SESSION_STORAGE_KEY = 'eo_provisional_exam_session_ids'

function readStoredProvisionalSessionIds(): string[] {
  try {
    const raw = window.localStorage.getItem(PROVISIONAL_SESSION_STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  } catch {
    return []
  }
}

function writeStoredProvisionalSessionIds(ids: string[]): void {
  try {
    const unique = Array.from(new Set(ids.filter((id) => id.trim().length > 0)))
    if (unique.length === 0) {
      window.localStorage.removeItem(PROVISIONAL_SESSION_STORAGE_KEY)
    } else {
      window.localStorage.setItem(PROVISIONAL_SESSION_STORAGE_KEY, JSON.stringify(unique))
    }
  } catch {
    // Ignore storage access errors (private mode / quota).
  }
}

function addStoredProvisionalSessionId(sessionId: string): void {
  const existing = readStoredProvisionalSessionIds()
  if (!existing.includes(sessionId)) {
    writeStoredProvisionalSessionIds([...existing, sessionId])
  }
}

function removeStoredProvisionalSessionId(sessionId: string): void {
  const existing = readStoredProvisionalSessionIds()
  if (existing.includes(sessionId)) {
    writeStoredProvisionalSessionIds(existing.filter((id) => id !== sessionId))
  }
}

function isUncommittedEmptySession(session: OfficialExamSession, allShifts: ExamShift[]): boolean {
  return (
    session.status.toLowerCase() === 'scheduled' &&
    (session.candidateCount ?? 0) === 0 &&
    (session.allocatedCandidateCount ?? 0) === 0 &&
    (session.activeShiftCount ?? 0) === 0 &&
    !allShifts.some((shift) => shift.sessionId === session.id)
  )
}

function readErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined
  if ('status' in error && typeof (error as { status?: unknown }).status === 'number') {
    return (error as { status: number }).status
  }
  if ('response' in error) {
    const resp = (error as { response?: { status?: unknown } }).response
    if (typeof resp?.status === 'number') return resp.status
  }
  return undefined
}

function sendKeepaliveDeleteSession(sessionId: string): void {
  try {
    if (typeof fetch !== 'function') return
    const baseUrl = (apiClient.defaults.baseURL || '').replace(/\/+$/, '')
    if (!baseUrl) return
    const token = authService.getToken()
    const headers: Record<string, string> = {}
    if (token) {
      headers.Authorization = `Bearer ${token}`
    }
    void fetch(`${baseUrl}/official-exams/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      headers,
      credentials: 'include',
      keepalive: true,
    }).catch(() => {})
  } catch {
    // Best-effort during page unload; remaining IDs are cleaned on next page load.
  }
}

interface CourseWorkspaceSummary {
  courseId: string
  courseCode: string
  courseName: string
  semesterId: string | null
  academicProgramId: string | null
  sessions: OfficialExamSession[]
  feSessions: OfficialExamSession[]
  reSessions: OfficialExamSession[]
}

type SessionStatusFilter = 'ALL' | 'SCHEDULED' | 'IN_PROGRESS' | 'AWAITING_AUDIT' | 'AWAITING_PUBLISH' | 'COMPLETED' | 'OVERDUE' | 'CANCELLED'

const SESSION_STATUS_TABS: ReadonlyArray<{
  value: SessionStatusFilter
  label: string
  dotClass: string
}> = [
  { value: 'ALL', label: 'Tất cả', dotClass: 'bg-[#1C4D8D]' },
  { value: 'SCHEDULED', label: 'Đã lên lịch', dotClass: 'bg-sky-600' },
  { value: 'IN_PROGRESS', label: 'Đang diễn ra', dotClass: 'bg-emerald-600' },
  { value: 'AWAITING_AUDIT', label: 'Chờ hậu kiểm', dotClass: 'bg-amber-600' },
  { value: 'AWAITING_PUBLISH', label: 'Chờ công bố', dotClass: 'bg-orange-600' },
  { value: 'COMPLETED', label: 'Đã kết thúc', dotClass: 'bg-slate-500' },
  { value: 'OVERDUE', label: 'Quá lịch', dotClass: 'bg-amber-500' },
  { value: 'CANCELLED', label: 'Đã hủy', dotClass: 'bg-rose-600' },
]

function getSessionStatusFilter(status: string): Exclude<SessionStatusFilter, 'ALL'> | null {
  switch (status.trim().toLowerCase()) {
    case 'scheduled':
      return 'SCHEDULED'
    case 'in_progress':
    case 'grading':
    case 'auditing':
      return 'IN_PROGRESS'
    case 'awaiting_audit':
      return 'AWAITING_AUDIT'
    case 'awaiting_publish':
      return 'AWAITING_PUBLISH'
    case 'completed':
    case 'concluded':
      return 'COMPLETED'
    case 'overdue':
      return 'OVERDUE'
    case 'cancelled':
      return 'CANCELLED'
    default:
      return null
  }
}

function getEffectiveSessionStatus(
  session: OfficialExamSession,
  sessionShifts: ExamShift[],
  now: number,
): string {
  const sessionStatus = session.status.trim().toLowerCase()
  // Giai đoạn do máy chủ tính, dùng chung với trang chi tiết đợt thi.
  const stage = session.operationalStage?.trim().toLowerCase()
  if (stage && !['preparing', 'ready'].includes(stage)) return stage
  if (sessionStatus !== 'scheduled' || sessionShifts.length === 0) return sessionStatus

  if (sessionShifts.some((shift) => shift.status.trim().toLowerCase() === 'in_progress')) {
    return 'in_progress'
  }
  if (sessionShifts.every((shift) => shift.status.trim().toLowerCase() === 'completed')) {
    return 'completed'
  }

  const scheduledShifts = sessionShifts.filter(
    (shift) => shift.status.trim().toLowerCase() === 'scheduled',
  )
  const containsOtherShiftStates = sessionShifts.some((shift) => {
    const shiftStatus = shift.status.trim().toLowerCase()
    return shiftStatus !== 'scheduled' && shiftStatus !== 'completed'
  })
  const scheduledShiftsArePastDue =
    scheduledShifts.length > 0 &&
    !containsOtherShiftStates &&
    scheduledShifts.every((shift) => {
      const endTimestamp = Date.parse(shift.extendedEndTime || shift.endTime)
      return Number.isFinite(endTimestamp) && endTimestamp < now
    })
  return scheduledShiftsArePastDue ? 'overdue' : sessionStatus
}

function getSessionChipMeta(session: OfficialExamSession, effectiveStatus: string) {
  return session.operationalStage && effectiveStatus !== 'overdue'
    ? getOperationalStageMeta(session.operationalStage)
    : getSessionStatusMeta(effectiveStatus)
}

function deriveCourseCodeFromTitle(title: string | null | undefined, fallbackId: string): string {
  const trimmed = (title ?? '').trim()
  if (!trimmed) return fallbackId
  const firstSegment = trimmed.split(/[·\-|]/)[0]?.trim()
  return firstSegment && firstSegment.length <= 24 ? firstSegment : trimmed
}

export function ExaminationOfficerExamManagementPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [semesterFilter, setSemesterFilter] = useState<string>('ALL')
  const [offerings, setOfferings] = useState<SemesterCourseOffering[]>([])
  const [eligibleCourses, setEligibleCourses] = useState<SemesterEligibleExamCourse[]>([])
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [preparations, setPreparations] = useState<ExamPreparation[]>([])
  const [proctorOptions, setProctorOptions] = useState<ShiftStaffCandidate[]>([])
  const [examinerOptions, setExaminerOptions] = useState<ShiftStaffCandidate[]>([])
  const [shiftForm, setShiftForm] = useState<CreateShiftFormState>(() =>
    withDefaultRoomNames(INITIAL_CREATE_SHIFT_FORM),
  )
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingOfferings, setIsLoadingOfferings] = useState(false)
  const [isLoadingLecturers, setIsLoadingLecturers] = useState(false)
  const [busy, setBusy] = useState(false)
  const [isCreateShiftOpen, setIsCreateShiftOpen] = useState(false)
  const [isSemesterPrepOpen, setIsSemesterPrepOpen] = useState(false)
  const sessionSearch = searchParams.get('q') ?? ''
  const requestedView = searchParams.get('view')
  const viewMode = requestedView === 'course' ? 'course' : 'session'
  const academicProgramFilter = searchParams.get('program')?.trim() || 'ALL'
  const requestedAttempt = searchParams.get('attempt')
  const attemptFilter = requestedAttempt === 'FE' || requestedAttempt === 'RE' ? requestedAttempt : 'ALL'
  const sessionStatusFilter = SESSION_STATUS_TABS.find(
    (item) => item.value === searchParams.get('status'),
  )?.value ?? 'ALL'
  const selectedCourseWorkspaceId = searchParams.get('course')?.trim() ?? ''
  const [referenceTimestamp, setReferenceTimestamp] = useState(() => Date.now())
  const [createdShiftNotice, setCreatedShiftNotice] = useState<CreatedShiftNotice | null>(null)
  const [error, setError] = useState('')
  const [preparationsLoadError, setPreparationsLoadError] = useState('')
  const [offeringsError, setOfferingsError] = useState('')
  const [isLoadingModalOfferings, setIsLoadingModalOfferings] = useState(false)
  const [modalOfferingsError, setModalOfferingsError] = useState('')
  const [lecturersError, setLecturersError] = useState('')
  const [candidateFile, setCandidateFile] = useState<File | null>(null)
  const [candidatePreview, setCandidatePreview] = useState<CandidateImportPreviewResponse | null>(
    null,
  )
  const [candidateImportBusy, setCandidateImportBusy] = useState(false)
  const [candidateImportError, setCandidateImportError] = useState('')
  const [candidateSessionId, setCandidateSessionId] = useState<string | null>(null)
  const [manualSelectedStudents, setManualSelectedStudents] = useState<OfficialExamStudentLookup[]>([])
  const [manualCodesInput, setManualCodesInput] = useState('')
  const [modalOfferingsState, setModalOfferingsState] = useState<{
    semesterId: string
    offerings: SemesterCourseOffering[]
    eligibleCourses: SemesterEligibleExamCourse[]
  } | null>(null)
  const [busySchedulesState, setBusySchedulesState] = useState<{
    semesterId: string
    items: BusyScheduleShift[]
  } | null>(null)
  const busySchedulesEpochRef = useRef(0)
  const lecturerRequestVersion = useRef(0)
  const offeringsEpochRef = useRef(0)
  const modalOfferingsEpochRef = useRef(0)
  const loadingOfferingsSemesterIdRef = useRef<string | null>(null)
  const pageEpochRef = useRef(0)
  const initialSemesterParamRef = useRef(searchParams.get('semester')?.trim() ?? '')
  const hasInitializedSemesterFilterRef = useRef(false)
  const candidatePreviewEpochRef = useRef(0)
  const createShiftButtonRef = useRef<HTMLButtonElement>(null)
  const createdShiftIdByRoomIdRef = useRef<Map<string, string>>(new Map())
  const sessionCreatedInFlowRef = useRef(false)
  const committedCandidateKeyRef = useRef<string | null>(null)
  const committedManualCandidateKeyRef = useRef<string | null>(null)
  const provisionalSessionRef = useRef<OfficialExamSession | null>(null)
  const resolveSessionInFlightRef = useRef<Map<string, Promise<OfficialExamSession>>>(new Map())
  const submitShiftPendingRef = useRef(false)
  const createdInlineSessionIdsRef = useRef<Set<string>>(new Set())
  const committedInlinePrepSessionIdsRef = useRef<Set<string>>(new Set())
  const isCreateShiftOpenRef = useRef(false)

  useEffect(() => {
    isCreateShiftOpenRef.current = isCreateShiftOpen
  }, [isCreateShiftOpen])

  const activeModalOfferings = useMemo(() => {
    if (modalOfferingsState && modalOfferingsState.semesterId === shiftForm.semesterId) {
      return modalOfferingsState.offerings
    }
    if (shiftForm.semesterId && shiftForm.semesterId === semesterFilter) {
      return offerings
    }
    return []
  }, [modalOfferingsState, offerings, semesterFilter, shiftForm.semesterId])

  const activeModalEligibleCourses = useMemo(() => {
    if (modalOfferingsState && modalOfferingsState.semesterId === shiftForm.semesterId) {
      return modalOfferingsState.eligibleCourses
    }
    if (shiftForm.semesterId && shiftForm.semesterId === semesterFilter) {
      return eligibleCourses
    }
    return []
  }, [eligibleCourses, modalOfferingsState, semesterFilter, shiftForm.semesterId])

  const selectedSemester = useMemo(
    () => semesters.find((semester) => semester.id === shiftForm.semesterId),
    [semesters, shiftForm.semesterId],
  )
  const selectedCourse = useMemo(
    () => activeModalOfferings.find((offering) => offering.courseId === shiftForm.courseId),
    [activeModalOfferings, shiftForm.courseId],
  )
  const selectedEligibleCourse = useMemo(
    () => activeModalEligibleCourses.find((course) => course.courseId === shiftForm.courseId),
    [activeModalEligibleCourses, shiftForm.courseId],
  )
  const selectedCourseSessions = useMemo(
    () =>
      sessions.filter(
        (session) =>
          session.courseId === shiftForm.courseId &&
          (!shiftForm.semesterId || !session.semesterId || session.semesterId === shiftForm.semesterId),
      ),
    [sessions, shiftForm.courseId, shiftForm.semesterId],
  )

  const activeShifts = useMemo(
    () => shifts.filter((shift) => shift.status.trim().toLowerCase() !== 'cancelled'),
    [shifts],
  )

  const shiftsBySessionId = useMemo(() => {
    const map = new Map<string, ExamShift[]>()
    for (const shift of shifts) {
      const list = map.get(shift.sessionId)
      if (list) list.push(shift)
      else map.set(shift.sessionId, [shift])
    }
    return map
  }, [shifts])

  const activeShiftsBySessionId = useMemo(() => {
    const map = new Map<string, ExamShift[]>()
    for (const shift of activeShifts) {
      const list = map.get(shift.sessionId)
      if (list) list.push(shift)
      else map.set(shift.sessionId, [shift])
    }
    return map
  }, [activeShifts])

  const activeShiftCountBySessionId = useMemo(() => {
    const record: Record<string, number> = {}
    for (const [sessionId, list] of activeShiftsBySessionId.entries()) {
      record[sessionId] = list.length
    }
    return record
  }, [activeShiftsBySessionId])

  const preparationBySessionId = useMemo(() => {
    const map = new Map<string, ExamPreparation>()
    for (const item of preparations) {
      map.set(item.sessionId, item)
    }
    return map
  }, [preparations])

  const selectedAttemptSession = useMemo(
    () =>
      selectedCourseSessions.find(
        (session) =>
          session.status.trim().toLowerCase() === 'scheduled' &&
          (session.examAttemptType ?? 'FE') === shiftForm.examAttemptType,
      ) ?? null,
    [selectedCourseSessions, shiftForm.examAttemptType],
  )

  const selectedAttemptActiveShiftCount = useMemo(() => {
    if (!selectedAttemptSession) return 0
    const loadedActiveCount = (activeShiftsBySessionId.get(selectedAttemptSession.id) ?? []).length
    if (loadedActiveCount > 0) return loadedActiveCount
    return typeof selectedAttemptSession.activeShiftCount === 'number'
      ? selectedAttemptSession.activeShiftCount
      : 0
  }, [activeShiftsBySessionId, selectedAttemptSession])

  const effectiveBusySchedules = useMemo(
    () =>
      isCreateShiftOpen &&
      shiftForm.semesterId &&
      busySchedulesState?.semesterId === shiftForm.semesterId
        ? busySchedulesState.items
        : [],
    [busySchedulesState, isCreateShiftOpen, shiftForm.semesterId],
  )

  useEffect(() => {
    if (
      !isCreateShiftOpen ||
      !shiftForm.semesterId ||
      typeof officialExamService.getBusySchedules !== 'function'
    ) {
      return
    }
    const targetSemesterId = shiftForm.semesterId
    const epoch = ++busySchedulesEpochRef.current
    const controller = new AbortController()
    void Promise.resolve(
      officialExamService.getBusySchedules({ semesterId: targetSemesterId }, controller.signal),
    )
      .then((items) => {
        if (epoch !== busySchedulesEpochRef.current || controller.signal.aborted) return
        setBusySchedulesState({
          semesterId: targetSemesterId,
          items: Array.isArray(items) ? items : [],
        })
      })
      .catch(() => {
        if (epoch !== busySchedulesEpochRef.current || controller.signal.aborted) return
        setBusySchedulesState({ semesterId: targetSemesterId, items: [] })
      })
    return () => {
      controller.abort()
    }
  }, [isCreateShiftOpen, shiftForm.semesterId])

  const buildInitialFormForAttempt = useCallback(
    (
      semester: SemesterOption | undefined,
      courseId: string,
      attemptType: ExamAttemptType,
      preferredDurationMinutes?: number | null,
    ): CreateShiftFormState => {
      const baseForm = withDefaultRoomNames(createInitialShiftForm(semester))
      const matchingSession =
        courseId
          ? sessions.find(
              (session) =>
                session.courseId === courseId &&
                (!semester?.id || !session.semesterId || session.semesterId === semester.id) &&
                (session.examAttemptType ?? 'FE') === attemptType &&
                session.status.trim().toLowerCase() === 'scheduled',
            ) ?? null
          : null
      const existingSessionShifts = matchingSession
        ? activeShiftsBySessionId.get(matchingSession.id) ?? []
        : []
      if (existingSessionShifts.length === 0) {
        return {
          ...baseForm,
          semesterId: semester?.id ?? '',
          courseId,
          examAttemptType: attemptType,
          sessionId: matchingSession?.id ?? '',
        }
      }
      const nextShiftName = suggestNextShiftGroupName(existingSessionShifts)
      const durationMinutes =
        preferredDurationMinutes ?? matchingSession?.blueprintDurationMinutes ?? 60
      const nextWindow = suggestNextShiftWindowFromExisting(
        existingSessionShifts,
        durationMinutes,
        semester,
      )
      return {
        ...baseForm,
        semesterId: semester?.id ?? '',
        courseId,
        examAttemptType: attemptType,
        sessionId: matchingSession?.id ?? '',
        shifts: baseForm.shifts.map((shift, idx) =>
          idx === 0
            ? {
                ...shift,
                shiftName: nextShiftName,
                startTime: nextWindow.startTime,
                endTime: nextWindow.endTime,
              }
            : shift,
        ),
      }
    },
    [activeShiftsBySessionId, sessions],
  )

  const selectedAttemptPreparation = useMemo(() => {
    const matching = selectedCourseSessions.filter(
      (session) => (session.examAttemptType ?? 'FE') === shiftForm.examAttemptType,
    )
    for (const session of matching) {
      const prep = preparationBySessionId.get(session.id)
      if (prep) return prep
    }
    return null
  }, [preparationBySessionId, selectedCourseSessions, shiftForm.examAttemptType])

  const activeFilterSemester = useMemo(
    () =>
      semesterFilter === 'ALL'
        ? undefined
        : semesters.find((semester) => semester.id === semesterFilter),
    [semesterFilter, semesters],
  )

  const semesterFilterOptions = useMemo<FilterDropMenuOption[]>(
    () => [
      { value: 'ALL', label: 'Tất cả học kỳ' },
      ...semesters.map((semester) => ({
        value: semester.id,
        label: `${semester.code} · ${semester.name}${isSemesterOpenForSetup(semester) ? '' : ' (Đã đóng)'}`,
      })),
    ],
    [semesters],
  )

  const semesterSessions = useMemo(() => {
    if (semesterFilter === 'ALL' || !activeFilterSemester) return sessions
    return sessions.filter((session) => {
      if (session.semesterId) return session.semesterId === activeFilterSemester.id
      return isDateInsideSemester(session.examDate, activeFilterSemester)
    })
  }, [activeFilterSemester, semesterFilter, sessions])

  const courseWorkspaces = useMemo<CourseWorkspaceSummary[]>(() => {
    const map = new Map<string, CourseWorkspaceSummary>()

    if (semesterFilter !== 'ALL') {
      for (const offering of offerings) {
        map.set(offering.courseId, {
          courseId: offering.courseId,
          courseCode: offering.courseCode,
          courseName: offering.courseName,
          semesterId: semesterFilter,
          academicProgramId: offering.academicProgramId ?? null,
          sessions: [],
          feSessions: [],
          reSessions: [],
        })
      }
    }

    for (const session of semesterSessions) {
      const attemptType = session.examAttemptType === 'RE' ? 'RE' : 'FE'
      let course = map.get(session.courseId)
      if (!course) {
        const offeringMatch = offerings.find((item) => item.courseId === session.courseId)
        const courseCode =
          session.courseCode ||
          offeringMatch?.courseCode ||
          deriveCourseCodeFromTitle(session.title, session.courseId)
        const courseName =
          session.courseName ||
          offeringMatch?.courseName ||
          session.title ||
          courseCode
        course = {
          courseId: session.courseId,
          courseCode,
          courseName,
          semesterId: session.semesterId ?? (semesterFilter !== 'ALL' ? semesterFilter : null),
          academicProgramId: offeringMatch?.academicProgramId ?? null,
          sessions: [session],
          feSessions: attemptType === 'FE' ? [session] : [],
          reSessions: attemptType === 'RE' ? [session] : [],
        }
        map.set(session.courseId, course)
        continue
      }

      course.sessions.push(session)
      if (attemptType === 'RE') course.reSessions.push(session)
      else course.feSessions.push(session)
    }

    return Array.from(map.values())
  }, [offerings, semesterFilter, semesterSessions])

  const selectedCourseWorkspace = useMemo(
    () =>
      selectedCourseWorkspaceId
        ? courseWorkspaces.find((item) => item.courseId === selectedCourseWorkspaceId) ?? null
        : null,
    [courseWorkspaces, selectedCourseWorkspaceId],
  )

  const courseById = useMemo(
    () => new Map(courseWorkspaces.map((course) => [course.courseId, course])),
    [courseWorkspaces],
  )

  const scopedCourseSessions = useMemo(
    () =>
      selectedCourseWorkspaceId
        ? semesterSessions.filter((session) => session.courseId === selectedCourseWorkspaceId)
        : semesterSessions,
    [selectedCourseWorkspaceId, semesterSessions],
  )

  const academicProgramFilterOptions = useMemo(
    () => getAcademicProgramFilterOptions([...semesterSessions, ...offerings]),
    [offerings, semesterSessions],
  )

  const programScopedSessions = useMemo(
    () =>
      scopedCourseSessions.filter((session) => {
        if (academicProgramFilter === 'ALL') return true
        const offering = offerings.find((item) => item.courseId === session.courseId)
        return matchesAcademicProgram(
          {
            academicProgramId: session.academicProgramId ?? offering?.academicProgramId,
          },
          academicProgramFilter,
        )
      }),
    [academicProgramFilter, offerings, scopedCourseSessions],
  )

  const visibleSessions = useMemo(() => {
    const normalizedSearch = normalizeExamSearchText(sessionSearch)
    const filteredSessions = programScopedSessions.filter((session) => {
      const attemptType = session.examAttemptType === 'RE' ? 'RE' : 'FE'
      if (attemptFilter !== 'ALL' && attemptType !== attemptFilter) return false
      const effectiveStatus = getEffectiveSessionStatus(
        session,
        activeShiftsBySessionId.get(session.id) ?? [],
        referenceTimestamp,
      )
      if (sessionStatusFilter !== 'ALL' && getSessionStatusFilter(effectiveStatus) !== sessionStatusFilter) {
        return false
      }
      return true
    })
    let searchFilteredSessions = filteredSessions
    if (normalizedSearch) {
      const compactSearch = normalizedSearch.replace(/\s/g, '')
      const courseCodeMatches = filteredSessions.filter((session) => {
        const course = courseById.get(session.courseId)
        return [session.courseCode, course?.courseCode]
          .filter((courseCode): courseCode is string => Boolean(courseCode))
          .some((courseCode) =>
            normalizeExamSearchText(courseCode).replace(/\s/g, '').startsWith(compactSearch),
          )
      })

      searchFilteredSessions =
        courseCodeMatches.length > 0
          ? courseCodeMatches
          : filteredSessions.filter((session) => {
              const course = courseById.get(session.courseId)
              const sessionShifts = shiftsBySessionId.get(session.id) ?? []
              const searchableValues = [
                session.courseCode,
                course?.courseCode,
                session.courseName,
                course?.courseName,
                session.title,
                ...sessionShifts.map((shift) => shift.roomLab),
              ]

              return searchableValues.some(
                (value) =>
                  typeof value === 'string' &&
                  normalizeExamSearchText(value).includes(normalizedSearch),
              )
            })
    }
    const getSortRank = (session: OfficialExamSession) => {
      const effectiveStatus = getEffectiveSessionStatus(
        session,
        activeShiftsBySessionId.get(session.id) ?? [],
        referenceTimestamp,
      )
      const statusGroup = getSessionStatusFilter(effectiveStatus)
      if (statusGroup === 'IN_PROGRESS') return 0
      if (statusGroup === 'AWAITING_AUDIT' || statusGroup === 'AWAITING_PUBLISH') return 1
      if (statusGroup === 'OVERDUE') return 2
      if (statusGroup === 'SCHEDULED') return 3
      if (statusGroup === 'COMPLETED') return 4
      if (statusGroup === 'CANCELLED') return 5
      return 6
    }

    return [...searchFilteredSessions].sort((first, second) => {
      const rankDifference = getSortRank(first) - getSortRank(second)
      if (rankDifference !== 0) return rankDifference
      const firstExamTime = Date.parse(first.examDate)
      const secondExamTime = Date.parse(second.examDate)
      if (Number.isFinite(firstExamTime) && Number.isFinite(secondExamTime)) {
        const examTimeDifference = firstExamTime - secondExamTime
        if (examTimeDifference !== 0) {
          return getSortRank(first) >= 4 ? -examTimeDifference : examTimeDifference
        }
      }
      return first.title.localeCompare(second.title, 'vi', { sensitivity: 'base' })
    })
  }, [
    activeShiftsBySessionId,
    attemptFilter,
    courseById,
    referenceTimestamp,
    programScopedSessions,
    sessionSearch,
    sessionStatusFilter,
    shiftsBySessionId,
  ])

  const sessionStatusCounts = useMemo(() => {
    const counts: Record<SessionStatusFilter, number> = {
      ALL: programScopedSessions.length,
      SCHEDULED: 0,
      IN_PROGRESS: 0,
      AWAITING_AUDIT: 0,
      AWAITING_PUBLISH: 0,
      COMPLETED: 0,
      OVERDUE: 0,
      CANCELLED: 0,
    }
    for (const session of programScopedSessions) {
      const effectiveStatus = getEffectiveSessionStatus(
        session,
        activeShiftsBySessionId.get(session.id) ?? [],
        referenceTimestamp,
      )
      const statusGroup = getSessionStatusFilter(effectiveStatus)
      if (statusGroup) counts[statusGroup] += 1
    }
    return counts
  }, [activeShiftsBySessionId, programScopedSessions, referenceTimestamp])

  const visibleCourseGroups = useMemo(() => {
    const grouped = new Map<string, { course: CourseWorkspaceSummary | null; sessions: OfficialExamSession[] }>()
    for (const session of visibleSessions) {
      const group = grouped.get(session.courseId) ?? {
        course: courseById.get(session.courseId) ?? null,
        sessions: [],
      }
      group.sessions.push(session)
      grouped.set(session.courseId, group)
    }
    return [...grouped.entries()]
      .map(([courseId, group]) => ({
        courseId,
        course: group.course,
        sessions: [...group.sessions].sort((first, second) => {
          const firstAttempt = first.examAttemptType === 'RE' ? 1 : 0
          const secondAttempt = second.examAttemptType === 'RE' ? 1 : 0
          return firstAttempt - secondAttempt || first.title.localeCompare(second.title, 'vi')
        }),
      }))
      .sort((first, second) =>
        (first.course?.courseCode ?? first.sessions[0]?.courseCode ?? '').localeCompare(
          second.course?.courseCode ?? second.sessions[0]?.courseCode ?? '',
          'vi',
          { sensitivity: 'base' },
        ),
      )
  }, [courseById, visibleSessions])

  const loadOfferings = useCallback(async (semesterId: string) => {
    const epoch = ++offeringsEpochRef.current
    if (!semesterId) {
      loadingOfferingsSemesterIdRef.current = null
      setOfferings([])
      setEligibleCourses([])
      setIsLoadingOfferings(false)
      return
    }
    loadingOfferingsSemesterIdRef.current = semesterId
    setIsLoadingOfferings(true)
    setOfferingsError('')
    try {
      let result: SemesterCourseOffering[] = []
      if (typeof officialExamService.getEligibleCourses === 'function') {
        try {
          const eligible = await officialExamService.getEligibleCourses(semesterId)
          if (epoch !== offeringsEpochRef.current) return
          setEligibleCourses(eligible)
          result = eligible.map((course) => ({
            courseOfferingId: `${course.semesterId}-${course.courseId}`,
            courseId: course.courseId,
            courseCode: course.courseCode,
            courseName: course.courseName,
            description: null,
            credits: 3,
            academicProgramId: null,
            academicProgramCode: null,
            isCourseActive: true,
            isSelected: true,
          }))
        } catch {
          if (epoch !== offeringsEpochRef.current) return
          setEligibleCourses([])
          result = await classService.listSemesterCourseOfferings(semesterId)
        }
      } else {
        setEligibleCourses([])
        result = await classService.listSemesterCourseOfferings(semesterId)
      }
      if (epoch !== offeringsEpochRef.current) return
      setOfferings(result)
    } catch (loadError) {
      if (epoch !== offeringsEpochRef.current) return
      setOfferings([])
      setEligibleCourses([])
      setOfferingsError(
        userMessage(loadError, 'Không tải được danh sách môn đã được cấu hình trong học kỳ này.'),
      )
    } finally {
      if (epoch === offeringsEpochRef.current) {
        loadingOfferingsSemesterIdRef.current = null
        setIsLoadingOfferings(false)
      }
    }
  }, [])

  const loadModalOfferings = useCallback(
    async (semesterId: string): Promise<SemesterCourseOffering[] | null> => {
      const epoch = ++modalOfferingsEpochRef.current
      if (!semesterId) {
        setModalOfferingsState(null)
        setModalOfferingsError('')
        setIsLoadingModalOfferings(false)
        return []
      }
      setIsLoadingModalOfferings(true)
      setModalOfferingsError('')
      try {
        let result: SemesterCourseOffering[] = []
        let eligibleList: SemesterEligibleExamCourse[] = []
        if (typeof officialExamService.getEligibleCourses === 'function') {
          try {
            eligibleList = await officialExamService.getEligibleCourses(semesterId)
            if (epoch !== modalOfferingsEpochRef.current) return null
            result = eligibleList.map((course) => ({
              courseOfferingId: `${course.semesterId}-${course.courseId}`,
              courseId: course.courseId,
              courseCode: course.courseCode,
              courseName: course.courseName,
              description: null,
              credits: 3,
              academicProgramId: null,
              academicProgramCode: null,
              isCourseActive: true,
              isSelected: true,
            }))
          } catch {
            if (epoch !== modalOfferingsEpochRef.current) return null
            eligibleList = []
            result = await classService.listSemesterCourseOfferings(semesterId)
          }
        } else {
          result = await classService.listSemesterCourseOfferings(semesterId)
        }
        if (epoch !== modalOfferingsEpochRef.current) return null
        setModalOfferingsState({ semesterId, offerings: result, eligibleCourses: eligibleList })
        return result
      } catch (loadError) {
        if (epoch !== modalOfferingsEpochRef.current) return null
        setModalOfferingsState({ semesterId, offerings: [], eligibleCourses: [] })
        setModalOfferingsError(
          userMessage(loadError, 'Không tải được danh sách môn đã được cấu hình trong học kỳ này.'),
        )
        return []
      } finally {
        if (epoch === modalOfferingsEpochRef.current) {
          setIsLoadingModalOfferings(false)
        }
      }
    },
    [],
  )

  const loadCourseLecturers = useCallback(
    async (courseId: string, semesterId: string, academicProgramId?: string | null) => {
      const requestVersion = lecturerRequestVersion.current + 1
      lecturerRequestVersion.current = requestVersion
      setProctorOptions([])
      setExaminerOptions([])
      setLecturersError('')

      if (!courseId || !semesterId) {
        setIsLoadingLecturers(false)
        return
      }

      setIsLoadingLecturers(true)
      try {
        const pools = await resolveShiftStaffPools(courseId, semesterId, shifts, academicProgramId)
        if (requestVersion !== lecturerRequestVersion.current) return

        setProctorOptions(pools.proctors)
        setExaminerOptions(pools.examiners)
        if (pools.proctors.length === 0) {
          setLecturersError(
            'Chưa có tài khoản Giám thị đang hoạt động. Vui lòng liên hệ Quản trị viên để kích hoạt tài khoản Giám thị.',
          )
        } else if (pools.examiners.length === 0) {
          setLecturersError('Chưa có Giảng viên chấm thi khả dụng cho môn học này.')
        } else {
          const hasDistinctPair =
            pools.proctors.length > 1 ||
            pools.examiners.length > 1 ||
            pools.proctors[0]?.userId !== pools.examiners[0]?.userId
          if (!hasDistinctPair) {
            setLecturersError(
              'Chưa có đủ nhân sự Giám thị và Giám khảo độc lập khả dụng cho môn học này.',
            )
          }
        }
      } catch (staffError) {
        if (requestVersion !== lecturerRequestVersion.current) return
        setLecturersError(
          userMessage(
            staffError,
            'Không tải được danh sách Giám thị và Giám khảo cho môn học này.',
          ),
        )
      } finally {
        if (requestVersion === lecturerRequestVersion.current) setIsLoadingLecturers(false)
      }
    },
    [shifts],
  )

  const loadPage = useCallback(async () => {
    const epoch = ++pageEpochRef.current
    setIsLoading(true)
    setError('')
    setPreparationsLoadError('')
    try {
      const prepPromise: Promise<{ ok: boolean; items: ExamPreparation[]; message: string }> =
        typeof examPreparationService.list === 'function'
          ? Promise.resolve(examPreparationService.list())
              .then((items) => ({ ok: true, items, message: '' }))
              .catch((prepErr) => ({
                ok: false,
                items: [] as ExamPreparation[],
                message: userMessage(
                  prepErr,
                  'Không tải được trạng thái yêu cầu đề thi. Bấm Làm mới để đồng bộ lại.',
                ),
              }))
          : Promise.resolve({ ok: true, items: [] as ExamPreparation[], message: '' })

      const [semesterResult, sessionResult, shiftResult, prepOutcome] = await Promise.all([
        classService.listSemesters(),
        officialExamService.getSessions(),
        officialExamService.getShifts(),
        prepPromise,
      ])
      if (epoch !== pageEpochRef.current) return
      const sortedSemesters = sortSemestersNewestFirst(semesterResult)
      const storedProvisionalIds = readStoredProvisionalSessionIds()
      const activeProvisionalId = provisionalSessionRef.current?.id ?? null
      const staleIdsToHide = new Set<string>()
      if (storedProvisionalIds.length > 0) {
        const sessionById = new Map(sessionResult.map((item) => [item.id, item]))
        for (const staleId of storedProvisionalIds) {
          if (staleId === activeProvisionalId) continue
          const matched = sessionById.get(staleId)
          if (!matched) {
            removeStoredProvisionalSessionId(staleId)
            continue
          }
          if (isUncommittedEmptySession(matched, shiftResult)) {
            staleIdsToHide.add(staleId)
            if (typeof officialExamService.deleteSession === 'function') {
              void officialExamService
                .deleteSession(staleId)
                .then(() => {
                  removeStoredProvisionalSessionId(staleId)
                })
                .catch((deleteErr: unknown) => {
                  if (readErrorStatus(deleteErr) === 404) {
                    removeStoredProvisionalSessionId(staleId)
                  }
                })
            } else {
              removeStoredProvisionalSessionId(staleId)
            }
          } else {
            removeStoredProvisionalSessionId(staleId)
          }
        }
      }
      if (activeProvisionalId) {
        const activeMatched = sessionResult.find((item) => item.id === activeProvisionalId)
        if (activeMatched && isUncommittedEmptySession(activeMatched, shiftResult)) {
          staleIdsToHide.add(activeProvisionalId)
        }
      }
      const visibleSessions =
        staleIdsToHide.size > 0
          ? sessionResult.filter((item) => !staleIdsToHide.has(item.id))
          : sessionResult

      setSemesters(sortedSemesters)
      setSessions(visibleSessions)
      setShifts(shiftResult)
      if (prepOutcome.ok) {
        setPreparations(prepOutcome.items)
      } else {
        setPreparations([])
        setPreparationsLoadError(prepOutcome.message)
      }
      setReferenceTimestamp(Date.now())

      const currentSemester = pickCurrentSemester(sortedSemesters)
      const isInitialLoad = !hasInitializedSemesterFilterRef.current
      let preferredSemester = currentSemester
      if (isInitialLoad) {
        hasInitializedSemesterFilterRef.current = true
        const requestedParam = initialSemesterParamRef.current
        if (requestedParam.toUpperCase() === 'ALL') {
          setSemesterFilter('ALL')
        } else if (requestedParam) {
          const matched = sortedSemesters.find(
            (semester) =>
              semester.id === requestedParam ||
              semester.code.toLowerCase() === requestedParam.toLowerCase(),
          )
          if (matched) {
            setSemesterFilter(matched.id)
            preferredSemester = matched
          } else {
            setSemesterFilter(currentSemester?.id ?? 'ALL')
          }
        } else {
          setSemesterFilter(currentSemester?.id ?? 'ALL')
        }
      }

      if (isInitialLoad && preferredSemester) {
        await loadOfferings(preferredSemester.id)
        if (epoch !== pageEpochRef.current) return
        const defaultWindow = getDefaultShiftWindow(preferredSemester)
        setShiftForm((current) => ({
          ...current,
          semesterId: preferredSemester.id,
          shifts: current.shifts.map((item, idx) =>
            idx === 0 &&
            (!item.startTime ||
              !item.endTime ||
              !isDateInsideSemester(item.startTime, preferredSemester))
              ? {
                  ...item,
                  shiftName: item.shiftName || 'Ca 1',
                  startTime: defaultWindow.startTime,
                  endTime: defaultWindow.endTime,
                }
              : item,
          ),
        }))
      }
    } catch (loadError) {
      if (epoch !== pageEpochRef.current) return
      const message = userMessage(loadError, 'Không tải được dữ liệu học kỳ và ca thi.')
      setError(message)
    } finally {
      if (epoch === pageEpochRef.current) {
        setIsLoading(false)
      }
    }
  }, [loadOfferings])

  const discardProvisionalSession = useCallback(() => {
    const provisional = provisionalSessionRef.current
    provisionalSessionRef.current = null
    if (!provisional) return
    setSessions((current) => current.filter((item) => item.id !== provisional.id))
    if (typeof officialExamService.deleteSession === 'function') {
      void officialExamService
        .deleteSession(provisional.id)
        .then(() => {
          removeStoredProvisionalSessionId(provisional.id)
        })
        .catch((deleteErr: unknown) => {
          if (readErrorStatus(deleteErr) === 404) {
            removeStoredProvisionalSessionId(provisional.id)
          }
        })
    } else {
      removeStoredProvisionalSessionId(provisional.id)
    }
  }, [])

  const promoteProvisionalSession = useCallback((session: OfficialExamSession) => {
    if (provisionalSessionRef.current?.id === session.id) {
      provisionalSessionRef.current = null
    }
    removeStoredProvisionalSessionId(session.id)
    setSessions((current) =>
      current.some((item) => item.id === session.id) ? current : [...current, session],
    )
  }, [])

  useEffect(() => {
    const handlePageHide = () => {
      const provisional = provisionalSessionRef.current
      if (!provisional) return
      sendKeepaliveDeleteSession(provisional.id)
    }
    window.addEventListener('pagehide', handlePageHide)
    return () => {
      window.removeEventListener('pagehide', handlePageHide)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPage()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      pageEpochRef.current += 1
      offeringsEpochRef.current += 1
      modalOfferingsEpochRef.current += 1
      loadingOfferingsSemesterIdRef.current = null
      candidatePreviewEpochRef.current += 1
      discardProvisionalSession()
    }
  }, [discardProvisionalSession, loadPage])

  const resetCandidateImport = useCallback(() => {
    candidatePreviewEpochRef.current += 1
    discardProvisionalSession()
    setCandidateImportBusy(false)
    setCandidateFile(null)
    setCandidatePreview(null)
    setCandidateImportError('')
    setCandidateSessionId(null)
    setManualSelectedStudents([])
    setManualCodesInput('')
    committedCandidateKeyRef.current = null
    committedManualCandidateKeyRef.current = null
  }, [discardProvisionalSession])

  const resetCreationProgress = useCallback(() => {
    createdShiftIdByRoomIdRef.current.clear()
    sessionCreatedInFlowRef.current = false
    committedCandidateKeyRef.current = null
    committedManualCandidateKeyRef.current = null
  }, [])

  const cleanupOrphanInlineSession = useCallback(
    async (targetSessionId?: string | null) => {
      const idsToCheck = targetSessionId
        ? [targetSessionId]
        : Array.from(createdInlineSessionIdsRef.current)
      if (idsToCheck.length === 0) return

      for (const id of idsToCheck) {
        if (!createdInlineSessionIdsRef.current.has(id)) continue
        const hasPrep =
          committedInlinePrepSessionIdsRef.current.has(id) ||
          preparations.some((item) => item.sessionId === id)
        const hasActiveShift =
          createdShiftIdByRoomIdRef.current.size > 0 ||
          shifts.some(
            (item) =>
              item.sessionId === id && item.status.trim().toLowerCase() !== 'cancelled',
          )
        createdInlineSessionIdsRef.current.delete(id)
        if (hasPrep || hasActiveShift) continue
        if (typeof officialExamService.deleteSession !== 'function') continue
        try {
          await officialExamService.deleteSession(id, { clearUnallocatedCandidates: true })
          setSessions((current) => current.filter((item) => item.id !== id))
          setCandidateSessionId((current) => (current === id ? null : current))
        } catch {
          // Bỏ qua nếu đợt thi đã có ràng buộc hoặc đã được xóa trước đó.
        }
      }
    },
    [preparations, shifts],
  )

  const handleSemesterChange = async (semesterId: string) => {
    void cleanupOrphanInlineSession()
    const nextSemester = semesters.find((item) => item.id === semesterId)
    const lockedId = selectedCourseWorkspaceId || ''
    setShiftForm(buildInitialFormForAttempt(nextSemester, lockedId, shiftForm.examAttemptType))
    setModalOfferingsError('')
    setError('')
    resetCandidateImport()
    resetCreationProgress()

    if (!semesterId) {
      modalOfferingsEpochRef.current += 1
      setIsLoadingModalOfferings(false)
      setModalOfferingsState(null)
      await loadCourseLecturers('', '')
      return
    }

    if (semesterId === semesterFilter) {
      modalOfferingsEpochRef.current += 1
      setIsLoadingModalOfferings(false)
      setModalOfferingsState(null)
      const matched = lockedId ? offerings.find((item) => item.courseId === lockedId) : undefined
      if (lockedId && matched) {
        await loadCourseLecturers(lockedId, semesterId, matched.academicProgramId)
      } else {
        await loadCourseLecturers('', semesterId)
      }
      return
    }

    setModalOfferingsState({ semesterId, offerings: [], eligibleCourses: [] })
    const loadedOfferings = await loadModalOfferings(semesterId)
    if (loadedOfferings === null) return
    const matched = lockedId ? loadedOfferings.find((item) => item.courseId === lockedId) : undefined
    if (lockedId && matched) {
      await loadCourseLecturers(lockedId, semesterId, matched.academicProgramId)
    } else {
      await loadCourseLecturers('', semesterId)
    }
  }

  const handleCourseChange = useCallback(
    (courseId: string) => {
      const chosenOffering = activeModalOfferings.find((item) => item.courseId === courseId)
      const chosenEligible = activeModalEligibleCourses.find((item) => item.courseId === courseId)
      const activeSem = semesters.find((item) => item.id === shiftForm.semesterId)
      void cleanupOrphanInlineSession()
      resetCandidateImport()
      resetCreationProgress()
      setShiftForm((current) => {
        const nextForm = buildInitialFormForAttempt(
          activeSem,
          courseId,
          current.examAttemptType,
          chosenEligible?.activeExamStructureDurationMinutes,
        )
        return {
          ...nextForm,
          semesterId: current.semesterId,
          examBlock: current.examBlock,
        }
      })
      void loadCourseLecturers(courseId, shiftForm.semesterId, chosenOffering?.academicProgramId)
    },
    [
      activeModalEligibleCourses,
      activeModalOfferings,
      buildInitialFormForAttempt,
      cleanupOrphanInlineSession,
      loadCourseLecturers,
      resetCandidateImport,
      resetCreationProgress,
      semesters,
      shiftForm.semesterId,
    ],
  )

  const handleShiftFormFieldChange = useCallback(
    <K extends keyof CreateShiftFormState>(key: K, value: CreateShiftFormState[K]) => {
      if (key === 'examAttemptType' && value !== shiftForm.examAttemptType) {
        const nextAttempt = value as ExamAttemptType
        void cleanupOrphanInlineSession()
        resetCandidateImport()
        resetCreationProgress()
        setShiftForm((current) => {
          const activeSem = semesters.find((item) => item.id === current.semesterId)
          const rebuilt = buildInitialFormForAttempt(
            activeSem,
            current.courseId,
            nextAttempt,
            selectedEligibleCourse?.activeExamStructureDurationMinutes,
          )
          return {
            ...current,
            examAttemptType: nextAttempt,
            sessionId: rebuilt.sessionId,
            activeShiftId: rebuilt.activeShiftId,
            shifts: rebuilt.shifts,
          }
        })
        return
      }
      setShiftForm((current) => ({ ...current, [key]: value }))
    },
    [
      buildInitialFormForAttempt,
      cleanupOrphanInlineSession,
      resetCandidateImport,
      resetCreationProgress,
      selectedEligibleCourse?.activeExamStructureDurationMinutes,
      semesters,
      shiftForm.examAttemptType,
    ],
  )

  const handleSemesterFilterChange = (nextSemesterId: string) => {
    setSemesterFilter(nextSemesterId)
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.set('semester', nextSemesterId)
        next.delete('course')
        return next
      },
      { replace: true },
    )
    if (nextSemesterId !== 'ALL') {
      void loadOfferings(nextSemesterId)
    }
  }

  const updateListQueryParam = (key: string, value: string, defaultValue: string) => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (!value || value === defaultValue) next.delete(key)
        else next.set(key, value)
        return next
      },
      { replace: true },
    )
  }

  const handleSessionSearchChange = (nextSearch: string) => {
    updateListQueryParam('q', nextSearch, '')
  }

  const handleAttemptFilterChange = (nextAttempt: string) => {
    const normalizedAttempt = nextAttempt === 'FE' || nextAttempt === 'RE' ? nextAttempt : 'ALL'
    updateListQueryParam('attempt', normalizedAttempt, 'ALL')
  }

  const handleSessionStatusFilterChange = (nextStatus: SessionStatusFilter) => {
    updateListQueryParam('status', nextStatus, 'ALL')
  }

  const handleAcademicProgramChange = (nextProgramId: string) => {
    updateListQueryParam('program', nextProgramId, 'ALL')
  }

  const handleViewModeChange = (nextView: 'course' | 'session') => {
    updateListQueryParam('view', nextView, 'session')
  }

  const handleClearSessionFilters = () => {
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.delete('course')
        next.delete('q')
        next.delete('attempt')
        next.delete('status')
        next.delete('program')
        return next
      },
      { replace: true },
    )
  }

  const getSessionDetailUrl = (targetSessionId: string, step?: number) => {
    const detailSearchParams = new URLSearchParams(searchParams)
    if (step) detailSearchParams.set('step', String(step))
    else detailSearchParams.delete('step')
    const query = detailSearchParams.toString()
    return `/examination-officer/exams/${encodeURIComponent(targetSessionId)}${query ? `?${query}` : ''}`
  }

  const openCreateShift = (targetCourseId?: string, targetAttemptType?: ExamAttemptType) => {
    setError('')
    resetCreationProgress()
    const lockedId = targetCourseId || selectedCourseWorkspaceId || ''
    const workspaceCourse = lockedId
      ? courseWorkspaces.find((item) => item.courseId === lockedId)
      : undefined
    const latestCourseSessionSemesterId = lockedId
      ? sessions
          .filter((item) => item.courseId === lockedId && item.semesterId)
          .sort((a, b) => Date.parse(b.examDate) - Date.parse(a.examDate))[0]?.semesterId ?? ''
      : ''
    const preferredSemesterId =
      (semesterFilter !== 'ALL' ? semesterFilter : '') ||
      latestCourseSessionSemesterId ||
      workspaceCourse?.semesterId ||
      pickCurrentSemester(semesters)?.id ||
      semesters[0]?.id ||
      ''

    const needsModalOfferingsFetch = Boolean(
      preferredSemesterId &&
        preferredSemesterId !== semesterFilter &&
        modalOfferingsState?.semesterId !== preferredSemesterId,
    )

    const nextSemester = semesters.find((item) => item.id === preferredSemesterId)
    const nextAttempt: ExamAttemptType = targetAttemptType ?? 'FE'
    const eligibleMatch = (
      preferredSemesterId === semesterFilter ? eligibleCourses : activeModalEligibleCourses
    ).find((item) => item.courseId === lockedId)
    const nextForm = buildInitialFormForAttempt(
      nextSemester,
      lockedId,
      nextAttempt,
      eligibleMatch?.activeExamStructureDurationMinutes,
    )
    setShiftForm({
      ...nextForm,
      semesterId: preferredSemesterId,
    })
    resetCandidateImport()

    if (needsModalOfferingsFetch && preferredSemesterId) {
      void loadModalOfferings(preferredSemesterId).then((loadedOfferings) => {
        if (loadedOfferings === null) return
        if (lockedId) {
          const matched = loadedOfferings.find((item) => item.courseId === lockedId)
          void loadCourseLecturers(
            lockedId,
            preferredSemesterId,
            matched?.academicProgramId ?? workspaceCourse?.academicProgramId,
          )
        }
      })
    } else {
      if (preferredSemesterId === semesterFilter) {
        modalOfferingsEpochRef.current += 1
        setIsLoadingModalOfferings(false)
        setModalOfferingsError('')
        setModalOfferingsState(null)
      }
      if (lockedId && preferredSemesterId) {
        const matched =
          (preferredSemesterId === semesterFilter ? offerings : activeModalOfferings).find(
            (item) => item.courseId === lockedId,
          )
        void loadCourseLecturers(
          lockedId,
          preferredSemesterId,
          matched?.academicProgramId ?? workspaceCourse?.academicProgramId,
        )
      }
    }
    setIsCreateShiftOpen(true)
  }

  const closeCreateShift = () => {
    if (busy) return
    modalOfferingsEpochRef.current += 1
    setIsLoadingModalOfferings(false)
    setModalOfferingsError('')
    setIsCreateShiftOpen(false)
    setModalOfferingsState(null)
    setError('')
    void cleanupOrphanInlineSession()
    resetCandidateImport()
    resetCreationProgress()
    const resetSemester =
      semesters.find((item) => item.id === (semesterFilter !== 'ALL' ? semesterFilter : '')) ??
      pickCurrentSemester(semesters) ??
      semesters[0]
    const freshForm = withDefaultRoomNames(createInitialShiftForm(resetSemester))
    setShiftForm({
      ...freshForm,
      semesterId: resetSemester?.id ?? '',
      courseId: selectedCourseWorkspaceId || '',
      sessionId: '',
    })
    createShiftButtonRef.current?.focus()
  }

  const resolveSession = async (
    referenceStartTime: string,
    options?: { provisional?: boolean },
  ): Promise<OfficialExamSession> => {
    if (!selectedCourse || !selectedSemester || !referenceStartTime) {
      throw new Error('Vui lòng chọn học kỳ, môn thi và thời gian bắt đầu.')
    }
    const examDate = referenceStartTime.slice(0, 10)
    const isProvisional = Boolean(options?.provisional)
    const inflightKey = `${selectedSemester.id}|${selectedCourse.courseId}|${shiftForm.examAttemptType}|${examDate}`
    const inflight = resolveSessionInFlightRef.current.get(inflightKey)
    if (inflight) {
      const resolved = await inflight
      if (!isProvisional && provisionalSessionRef.current?.id === resolved.id) {
        promoteProvisionalSession(resolved)
      }
      return resolved
    }

    const task = (async () => {
      const provisional = provisionalSessionRef.current
      if (
        provisional &&
        provisional.semesterId === selectedSemester.id &&
        provisional.courseId === selectedCourse.courseId &&
        (provisional.examAttemptType ?? 'FE') === shiftForm.examAttemptType
      ) {
        if (!isProvisional) {
          promoteProvisionalSession(provisional)
        }
        return provisional
      }

      const existingScheduledSession = sessions.find(
        (session) =>
          session.courseId === selectedCourse.courseId &&
          (!session.semesterId || session.semesterId === selectedSemester.id) &&
          (session.examAttemptType ?? 'FE') === shiftForm.examAttemptType &&
          session.status.trim().toLowerCase() === 'scheduled',
      )
      if (existingScheduledSession) {
        sessionCreatedInFlowRef.current = false
        return existingScheduledSession
      }

      const structures = await officialExamService.getExamStructures({
        courseId: selectedCourse.courseId,
        isActive: true,
        mockOnly: false,
      })
      const payload: CreateOfficialExamSessionRequest = {
        courseId: selectedCourse.courseId,
        semesterId: selectedSemester.id,
        examAttemptType: shiftForm.examAttemptType,
        examStructureId: structures[0]?.id ?? null,
        title: `${selectedCourse.courseCode} · ${selectedSemester.code} · Thi thật ${examDate}`,
        examDate,
      }
      const createdSession = await officialExamService.createSession(payload)
      sessionCreatedInFlowRef.current = true
      if (isProvisional) {
        if (provisionalSessionRef.current && provisionalSessionRef.current.id !== createdSession.id) {
          discardProvisionalSession()
        }
        provisionalSessionRef.current = createdSession
        addStoredProvisionalSessionId(createdSession.id)
      } else {
        createdInlineSessionIdsRef.current.add(createdSession.id)
        promoteProvisionalSession(createdSession)
      }
      return createdSession
    })()

    resolveSessionInFlightRef.current.set(inflightKey, task)
    try {
      return await task
    } finally {
      if (resolveSessionInFlightRef.current.get(inflightKey) === task) {
        resolveSessionInFlightRef.current.delete(inflightKey)
      }
    }
  }

  const resolveCandidateImportMode = useCallback(
    (targetSessionId: string): 'REPLACE' | 'APPEND' => {
      const hasAllocatedTickets = shifts.some(
        (item) => item.sessionId === targetSessionId && (item.assignedTicketsCount ?? 0) > 0,
      )
      return hasAllocatedTickets ? 'APPEND' : 'REPLACE'
    },
    [shifts],
  )

  const handleSelectCandidateFile = async (file: File | null) => {
    const epoch = ++candidatePreviewEpochRef.current
    setCandidateImportError('')
    setCandidatePreview(null)
    setCandidateFile(file)
    setCandidateSessionId(null)

    if (file) {
      setManualSelectedStudents([])
      setManualCodesInput('')
      committedManualCandidateKeyRef.current = null
    }

    if (!file) {
      discardProvisionalSession()
      setCandidateImportBusy(false)
      if (manualSelectedStudents.length === 0 && !manualCodesInput.trim()) {
        void cleanupOrphanInlineSession()
      }
      return
    }
    if (!selectedSemester || !selectedCourse) {
      setCandidateImportBusy(false)
      setCandidateImportError('Vui lòng chọn học kỳ và môn thi trước khi tải danh sách thí sinh.')
      return
    }

    setCandidateImportBusy(true)
    try {
      const refStart =
        shiftForm.shifts[0]?.startTime ||
        selectedSemester.startDate.slice(0, 10) ||
        getLocalTodayDate()
      const session = await resolveSession(refStart, { provisional: true })
      if (epoch !== candidatePreviewEpochRef.current || !isCreateShiftOpenRef.current) {
        if (provisionalSessionRef.current?.id === session.id) {
          discardProvisionalSession()
        } else {
          void cleanupOrphanInlineSession(session.id)
        }
        return
      }
      setCandidateSessionId(session.id)
      const importMode = resolveCandidateImportMode(session.id)
      const preview = await officialExamService.previewCandidateImport(
        session.id,
        file,
        importMode,
      )
      if (epoch !== candidatePreviewEpochRef.current || !isCreateShiftOpenRef.current) {
        void cleanupOrphanInlineSession(session.id)
        return
      }
      setCandidatePreview(preview)
    } catch (previewError) {
      if (epoch !== candidatePreviewEpochRef.current) return
      const message = userMessage(
        previewError,
        'Không đọc được tệp danh sách thí sinh. Vui lòng kiểm tra định dạng .xlsx / .csv.',
      )
      setCandidateImportError(message)
    } finally {
      if (epoch === candidatePreviewEpochRef.current) {
        setCandidateImportBusy(false)
      }
    }
  }

  const clearFileCandidateOnly = useCallback(() => {
    candidatePreviewEpochRef.current += 1
    discardProvisionalSession()
    setCandidateImportBusy(false)
    setCandidateFile(null)
    setCandidatePreview(null)
    setCandidateImportError('')
    setCandidateSessionId(null)
    committedCandidateKeyRef.current = null
  }, [discardProvisionalSession])

  const handleToggleManualStudent = useCallback(
    (student: OfficialExamStudentLookup) => {
      clearFileCandidateOnly()
      committedManualCandidateKeyRef.current = null
      setManualSelectedStudents((current) =>
        current.some((item) => item.studentId === student.studentId)
          ? current.filter((item) => item.studentId !== student.studentId)
          : [...current, student],
      )
    },
    [clearFileCandidateOnly],
  )

  const handleChangeManualCodesInput = useCallback(
    (value: string) => {
      if (value.trim().length > 0) {
        clearFileCandidateOnly()
      }
      committedManualCandidateKeyRef.current = null
      setManualCodesInput(value)
    },
    [clearFileCandidateOnly],
  )

  const handleClearManualCandidates = useCallback(() => {
    setManualSelectedStudents([])
    setManualCodesInput('')
    committedManualCandidateKeyRef.current = null
  }, [])

  const handleInlineRequestPreparation = async (input: {
    requiredSetCount: number
    deadline: string
    notes: string | null
  }) => {
    if (!selectedSemester || !selectedCourse) {
      throw new Error('Vui lòng chọn học kỳ và môn thi trước khi gửi yêu cầu chuẩn bị đề.')
    }
    const refStart =
      shiftForm.shifts[0]?.startTime ||
      resolveDefaultExamDate(input.deadline, selectedSemester, 2)
    const session = selectedAttemptSession ?? (await resolveSession(refStart))
    let created: Awaited<ReturnType<typeof examPreparationService.request>>
    try {
      created = await examPreparationService.request(session.id, input)
      committedInlinePrepSessionIdsRef.current.add(session.id)
      createdInlineSessionIdsRef.current.delete(session.id)
    } catch (requestFailure) {
      if (!candidateFile && manualSelectedStudents.length === 0 && !manualCodesInput.trim()) {
        void cleanupOrphanInlineSession(session.id)
      }
      throw requestFailure
    }
    let refreshedFromServer = false
    if (typeof examPreparationService.list === 'function') {
      try {
        const refreshed = await examPreparationService.list()
        setPreparations(refreshed)
        refreshedFromServer = true
      } catch {
        refreshedFromServer = false
      }
    }
    if (!refreshedFromServer) {
      setPreparations((current) => [
        ...current.filter((item) => item.sessionId !== session.id),
        {
          id: created.id,
          sessionId: created.sessionId,
          title: session.title,
          courseId: selectedCourse.courseId,
          courseCode: selectedCourse.courseCode,
          semesterId: selectedSemester.id,
          semesterCode: selectedSemester.code,
          examStructureId: session.examStructureId || null,
          status: 'REQUESTED',
          requiredSetCount: created.requiredSetCount,
          suggestedRequiredSetCount: created.suggestedRequiredSetCount,
          activeShiftCount: selectedAttemptActiveShiftCount,
          approvedSetCount: 0,
          handedOverSetCount: 0,
          deadline: created.deadline,
          notes: input.notes,
          requestedAt: new Date().toISOString(),
          handedOverAt: null,
          assignments: [],
        },
      ])
    }
    toast.success('Đã gửi yêu cầu chuẩn bị đề cho Trưởng Bộ môn.')
  }

  const submitShift = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (busy || submitShiftPendingRef.current) return
    if (!selectedSemester || !selectedCourse) {
      const selectionError = 'Vui lòng chọn học kỳ và môn thi trước khi tạo ca.'
      setError(selectionError)
      return
    }

    const shiftGroups = shiftForm.shifts
    if (shiftGroups.length === 0) {
      const emptyShiftError = 'Cần ít nhất 1 ca thi.'
      setError(emptyShiftError)
      return
    }

    const validatedShifts: Array<{
      groupId: string
      shiftName: string
      startTimeLocal: string
      endTimeLocal: string
      startIso: string
      endIso: string
      rooms: Array<{
        rowId: string
        roomLab: string
        maxSeats: number
        proctorUserId: string
        examinerUserId: string
      }>
    }> = []

    const failAtShift = (shiftId: string, message: string) => {
      setShiftForm((current) => ({ ...current, activeShiftId: shiftId }))
      setError(message)
    }

    const baseBusySources = mergeBusyScheduleSources(shifts, effectiveBusySchedules)
    const priorDraftBusySources: BusyScheduleSourceShift[] = []

    for (let sIdx = 0; sIdx < shiftGroups.length; sIdx += 1) {
      const group = shiftGroups[sIdx]
      const groupLabel = group.shiftName.trim() || `Ca ${sIdx + 1}`
      const prefix = shiftGroups.length > 1 ? `${groupLabel}: ` : ''

      if (!group.shiftName.trim()) {
        failAtShift(group.id, `${prefix}Vui lòng nhập tên ca thi.`)
        return
      }
      const startMs = group.startTime ? new Date(group.startTime).getTime() : Number.NaN
      const endMs = group.endTime ? new Date(group.endTime).getTime() : Number.NaN
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        failAtShift(group.id, `${prefix}Giờ kết thúc phải sau giờ bắt đầu.`)
        return
      }
      const semesterCheck = isShiftWindowInsideSemester(
        group.startTime,
        group.endTime,
        selectedSemester,
      )
      if (!semesterCheck.valid) {
        failAtShift(
          group.id,
          semesterCheck.reason === 'end'
            ? `${prefix}Ngày kết thúc ca phải nằm trong thời gian của học kỳ đã chọn.`
            : `${prefix}Ngày bắt đầu ca phải nằm trong thời gian của học kỳ đã chọn.`,
        )
        return
      }
      if (group.rooms.length === 0) {
        failAtShift(group.id, `${prefix}Cần ít nhất 1 phòng thi trong ca.`)
        return
      }

      const groupBusy = collectBusyScheduleForWindow(
        [...baseBusySources, ...priorDraftBusySources],
        group.startTime,
        group.endTime,
      )

      const validatedRooms: Array<{
        rowId: string
        roomLab: string
        maxSeats: number
        proctorUserId: string
        examinerUserId: string
      }> = []
      const seenLabs = new Set<string>()
      const seenProctors = new Set<string>()

      for (let rIdx = 0; rIdx < group.rooms.length; rIdx += 1) {
        const room = group.rooms[rIdx]
        const roomLabel = `${prefix}Phòng ${rIdx + 1}`
        const trimmedLab = room.roomLab.trim()
        if (!trimmedLab) {
          failAtShift(group.id, `${roomLabel}: vui lòng nhập tên phòng thi.`)
          return
        }
        const labKey = trimmedLab.toLowerCase()
        if (seenLabs.has(labKey)) {
          failAtShift(group.id, `${prefix}Phòng "${trimmedLab}" bị trùng trong cùng ca thi.`)
          return
        }
        seenLabs.add(labKey)

        const busyRoomLabel = groupBusy.busyRoomLabels.get(normalizeRoomKey(trimmedLab))
        if (busyRoomLabel) {
          failAtShift(
            group.id,
            `${roomLabel}: Phòng "${trimmedLab}" đang trùng hoặc chưa đủ 15 phút chuyển ca với ${busyRoomLabel}.`,
          )
          return
        }

        const capacityCheck = validateShiftCapacityInput(room.maxSeats, {
          defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
        })
        if (capacityCheck.error || capacityCheck.value === null) {
          failAtShift(group.id, capacityCheck.error)
          return
        }

        if (!room.proctorUserId || !room.examinerUserId) {
          failAtShift(group.id, `${roomLabel}: vui lòng chọn đủ Giám thị và Giám khảo.`)
          return
        }
        if (room.proctorUserId === room.examinerUserId) {
          failAtShift(
            group.id,
            `${roomLabel}: Giám thị và Giám khảo phải là hai người khác nhau.`,
          )
          return
        }
        if (seenProctors.has(room.proctorUserId)) {
          failAtShift(
            group.id,
            `${roomLabel}: Giám thị này đã được phân công coi phòng khác trong cùng ca.`,
          )
          return
        }
        const busyProctorLabel = groupBusy.busyProctorLabels.get(room.proctorUserId)
        if (busyProctorLabel) {
          failAtShift(
            group.id,
            `${roomLabel}: Giám thị đang bận hoặc chưa đủ 15 phút chuyển ca (${busyProctorLabel}).`,
          )
          return
        }
        seenProctors.add(room.proctorUserId)

        validatedRooms.push({
          rowId: room.id,
          roomLab: trimmedLab,
          maxSeats: capacityCheck.value,
          proctorUserId: room.proctorUserId,
          examinerUserId: room.examinerUserId,
        })
        priorDraftBusySources.push({
          id: `draft-${group.id}-${room.id}`,
          status: 'scheduled',
          shiftName: groupLabel,
          roomLab: trimmedLab,
          startTime: group.startTime,
          endTime: group.endTime,
          proctorUserId: room.proctorUserId,
          examinerUserId: room.examinerUserId,
        })
      }

      validatedShifts.push({
        groupId: group.id,
        shiftName: group.shiftName.trim(),
        startTimeLocal: group.startTime,
        endTimeLocal: group.endTime,
        startIso: toUtcIso(group.startTime),
        endIso: toUtcIso(group.endTime),
        rooms: validatedRooms,
      })
    }

    if (candidateFile) {
      if (candidateImportBusy) {
        const waitMessage = 'Đang kiểm tra tệp danh sách thí sinh, vui lòng đợi trong giây lát.'
        setError(waitMessage)
        return
      }
      if (!candidatePreview || !candidatePreview.canCommit || candidatePreview.validCount <= 0) {
        const fileError =
          candidateImportError ||
          'Tệp danh sách thí sinh có dòng lỗi hoặc chưa hợp lệ. Hãy kiểm tra lại hoặc gỡ tệp trước khi tạo ca.'
        setError(fileError)
        return
      }
      const totalEffectiveSeats = validatedShifts.reduce(
        (sum, item) =>
          sum +
          item.rooms.reduce(
            (rSum, r) => rSum + r.maxSeats,
            0,
          ),
        0,
      )
      if (totalEffectiveSeats < candidatePreview.validCount) {
        const seatError = `Tổng sức chứa (${totalEffectiveSeats} ghế) chưa đủ để chia ngẫu nhiên ${candidatePreview.validCount} thí sinh trong tệp Excel. Hãy bấm "Theo đề xuất" ở Bước 2 hoặc thêm phòng (tối đa 40 ghế/phòng).`
        setError(seatError)
        return
      }
    }

    const selectedManualCodeSet = new Set(
      manualSelectedStudents.map((item) => (item.studentCode ?? '').trim().toUpperCase()),
    )
    const manualStudentIds = manualSelectedStudents.map((item) => item.studentId)
    const manualExtraCodes = parseManualStudentCodes(manualCodesInput).filter(
      (code) => !selectedManualCodeSet.has(code),
    )
    const manualCandidateCount = !candidateFile
      ? manualStudentIds.length + manualExtraCodes.length
      : 0

    if (manualCandidateCount > MAX_MANUAL_CANDIDATES) {
      setError(
        `Mỗi lần thêm thủ công tối đa ${MAX_MANUAL_CANDIDATES} thí sinh. Với danh sách lớn hơn, hãy dùng tệp Excel/CSV.`,
      )
      return
    }
    if (manualCandidateCount > 0) {
      const totalEffectiveSeats = validatedShifts.reduce(
        (sum, item) => sum + item.rooms.reduce((rSum, r) => rSum + r.maxSeats, 0),
        0,
      )
      if (totalEffectiveSeats < manualCandidateCount) {
        setError(
          `Tổng sức chứa (${totalEffectiveSeats} ghế) chưa đủ để chia ngẫu nhiên ${manualCandidateCount} thí sinh đã chọn thủ công. Hãy thêm phòng hoặc tăng sức chứa (tối đa 40 ghế/phòng).`,
        )
        return
      }
    }

    submitShiftPendingRef.current = true
    setBusy(true)
    setError('')
    let currentProcessingGroupId: string | null = null
    let currentProcessingGroupLabel = ''
    const succeededShiftLabels: string[] = []
    let resolvedSessionId: string | null = null
    let createdAnyRoomInThisAttempt = false
    try {
      const session = candidateSessionId
        ? sessions.find((item) => item.id === candidateSessionId) ??
          (provisionalSessionRef.current?.id === candidateSessionId
            ? provisionalSessionRef.current
            : null) ??
          (await resolveSession(validatedShifts[0].startTimeLocal))
        : await resolveSession(validatedShifts[0].startTimeLocal)
      resolvedSessionId = session.id
      promoteProvisionalSession(session)

      let shouldAutoAllocateManualCandidates = false
      let plannedCandidateCount = 0
      if (candidateFile && candidatePreview?.canCommit) {
        plannedCandidateCount = candidatePreview.validCount
        const importMode: 'REPLACE' | 'APPEND' =
          candidatePreview.mode === 'APPEND'
            ? 'APPEND'
            : resolveCandidateImportMode(session.id)
        const candidateKey = `${session.id}:${importMode}:${candidateFile.name}:${candidateFile.size}:${candidateFile.lastModified}`
        if (committedCandidateKeyRef.current !== candidateKey) {
          await officialExamService.commitCandidateImport(session.id, candidateFile, importMode)
          committedCandidateKeyRef.current = candidateKey
          createdInlineSessionIdsRef.current.delete(session.id)
        }
      } else if (
        manualCandidateCount > 0 &&
        typeof officialExamService.addSessionCandidates === 'function'
      ) {
        const manualKey = `${session.id}|${[...manualStudentIds].sort().join(',')}|${[...manualExtraCodes].sort().join(',')}`
        if (committedManualCandidateKeyRef.current === manualKey) {
          shouldAutoAllocateManualCandidates = true
          plannedCandidateCount = manualCandidateCount
        } else {
          const manualResponse = await officialExamService.addSessionCandidates(session.id, {
            ...(manualStudentIds.length > 0 ? { studentIds: manualStudentIds } : {}),
            ...(manualExtraCodes.length > 0 ? { studentCodes: manualExtraCodes } : {}),
          })
          const resolvedManualCount =
            manualResponse.addedCount + manualResponse.alreadyExistsStudentCodes.length
          if (resolvedManualCount === 0) {
            const missingHint =
              manualResponse.notFoundStudentCodes.length > 0
                ? ` (${manualResponse.notFoundStudentCodes.slice(0, 5).join(', ')})`
                : ''
            setError(
              `Không tìm thấy sinh viên hợp lệ trong danh sách MSSV đã nhập${missingHint}. Vui lòng kiểm tra lại hoặc xóa danh sách thủ công.`,
            )
            return
          }
          if (manualResponse.notFoundStudentCodes.length > 0) {
            toast.warning(
              `Không tìm thấy ${manualResponse.notFoundStudentCodes.length} MSSV: ${manualResponse.notFoundStudentCodes.slice(0, 5).join(', ')}. Các thí sinh hợp lệ đã được thêm.`,
            )
          }
          committedManualCandidateKeyRef.current = manualKey
          createdInlineSessionIdsRef.current.delete(session.id)
          shouldAutoAllocateManualCandidates = resolvedManualCount > 0
          plannedCandidateCount = resolvedManualCount
        }
      }

      const createdShiftIds: string[] = []

      for (const shiftItem of validatedShifts) {
        currentProcessingGroupId = shiftItem.groupId
        currentProcessingGroupLabel = shiftItem.shiftName

        // Bỏ qua các phòng đã tạo thành công ở lần bấm trước để tuyệt đối không tạo lặp khi retry
        const pendingRooms = shiftItem.rooms.filter((room) => {
          const alreadyCreatedId = createdShiftIdByRoomIdRef.current.get(room.rowId)
          if (alreadyCreatedId) {
            createdShiftIds.push(alreadyCreatedId)
            return false
          }
          return true
        })

        if (pendingRooms.length === 0) {
          succeededShiftLabels.push(shiftItem.shiftName)
          continue
        }

        const allBatchProctorsUnique = (() => {
          const proctorSet = new Set<string>()
          for (const room of pendingRooms) {
            if (room.proctorUserId === room.examinerUserId) return false
            if (proctorSet.has(room.proctorUserId)) return false
            proctorSet.add(room.proctorUserId)
          }
          return true
        })()
        const canUseBatchOpen =
          pendingRooms.length > 1 &&
          allBatchProctorsUnique &&
          pendingRooms.every((room) => room.maxSeats <= MAX_SHIFT_CAPACITY) &&
          typeof officialExamService.batchOpenShifts === 'function'

        if (shiftItem.rooms.length === 1 && pendingRooms.length === 1) {
          const onlyRoom = pendingRooms[0]
          const created = await officialExamService.createShift({
            sessionId: session.id,
            shiftName: shiftItem.shiftName,
            roomLab: onlyRoom.roomLab,
            startTime: shiftItem.startIso,
            endTime: shiftItem.endIso,
            proctorUserId: onlyRoom.proctorUserId,
            examinerUserId: onlyRoom.examinerUserId,
            maxSeats: onlyRoom.maxSeats,
            checkInPhotoPolicy: shiftForm.checkInPhotoPolicy ?? 'REQUIRED_WITH_PROCTOR_FALLBACK',
            allowMultipleDisplays: shiftForm.allowMultipleDisplays ?? false,
            enforceUniqueDevice: shiftForm.enforceUniqueDevice ?? true,
            enableKeyboardLockdown: shiftForm.enableKeyboardLockdown ?? true,
            enableFocusMonitoring: shiftForm.enableFocusMonitoring ?? true,
          })
          createdAnyRoomInThisAttempt = true
          if (created?.id) {
            createdInlineSessionIdsRef.current.delete(session.id)
            createdShiftIdByRoomIdRef.current.set(onlyRoom.rowId, created.id)
            createdShiftIds.push(created.id)
          }
        } else if (canUseBatchOpen) {
          const batchResult = await officialExamService.batchOpenShifts(session.id, {
            shiftGroupName: shiftItem.shiftName,
            checkInPhotoPolicy: shiftForm.checkInPhotoPolicy ?? 'REQUIRED_WITH_PROCTOR_FALLBACK',
            allowMultipleDisplays: shiftForm.allowMultipleDisplays ?? false,
            enforceUniqueDevice: shiftForm.enforceUniqueDevice ?? true,
            enableKeyboardLockdown: shiftForm.enableKeyboardLockdown ?? true,
            enableFocusMonitoring: shiftForm.enableFocusMonitoring ?? true,
            startTime: shiftItem.startIso,
            endTime: shiftItem.endIso,
            ...(shiftForm.checkInPhotoPolicy
              ? { checkInPhotoPolicy: shiftForm.checkInPhotoPolicy }
              : {}),
            rooms: pendingRooms.map((room) => ({
              roomLab: room.roomLab,
              maxSeats: room.maxSeats,
              proctorUserId: room.proctorUserId,
              examinerUserId: room.examinerUserId,
            })),
          })
          createdAnyRoomInThisAttempt = true
          createdInlineSessionIdsRef.current.delete(session.id)
          const returnedShifts = batchResult.shifts ?? []
          pendingRooms.forEach((room, idx) => {
            const matched =
              returnedShifts.find(
                (item) => item.roomLab?.trim().toLowerCase() === room.roomLab.toLowerCase(),
              ) ?? returnedShifts[idx]
            if (matched?.id) {
              createdShiftIdByRoomIdRef.current.set(room.rowId, matched.id)
              createdShiftIds.push(matched.id)
            }
          })
        } else {
          for (const room of pendingRooms) {
            const created = await officialExamService.createShift({
              sessionId: session.id,
              shiftName: `${shiftItem.shiftName} - ${room.roomLab}`,
              roomLab: room.roomLab,
              startTime: shiftItem.startIso,
              endTime: shiftItem.endIso,
              proctorUserId: room.proctorUserId,
              examinerUserId: room.examinerUserId,
              maxSeats: room.maxSeats,
              checkInPhotoPolicy: shiftForm.checkInPhotoPolicy ?? 'REQUIRED_WITH_PROCTOR_FALLBACK',
              allowMultipleDisplays: shiftForm.allowMultipleDisplays ?? false,
              enforceUniqueDevice: shiftForm.enforceUniqueDevice ?? true,
              enableKeyboardLockdown: shiftForm.enableKeyboardLockdown ?? true,
              enableFocusMonitoring: shiftForm.enableFocusMonitoring ?? true,
            })
            createdAnyRoomInThisAttempt = true
            if (created?.id) {
              createdInlineSessionIdsRef.current.delete(session.id)
              createdShiftIdByRoomIdRef.current.set(room.rowId, created.id)
              createdShiftIds.push(created.id)
            }
          }
        }
        succeededShiftLabels.push(shiftItem.shiftName)
      }

      let allocatedCount = 0
      let allocatedRooms: Array<{ roomLab: string; assignedNow: number; maxSeats: number }> = []
      if (
        ((candidateFile && candidatePreview?.canCommit) || shouldAutoAllocateManualCandidates) &&
        typeof officialExamService.autoAllocateStudents === 'function'
      ) {
        const maxPlannedRoomSeats = validatedShifts.reduce(
          (maxVal, shiftItem) =>
            shiftItem.rooms.reduce((roomMax, room) => Math.max(roomMax, room.maxSeats), maxVal),
          0,
        )
        const seatUpperBound = maxPlannedRoomSeats || DEFAULT_SHIFT_CAPACITY
        const resolvedMode =
          session.examDistributionMode ?? selectedEligibleCourse?.examDistributionMode
        const plannedRooms = validatedShifts.flatMap((shiftItem) =>
          shiftItem.rooms.map((room) => ({
            startTime: shiftItem.startIso,
            endTime: shiftItem.endIso,
            maxSeats: room.maxSeats,
          })),
        )
        const requiredSetsForAutoAllocate =
          plannedRooms.length > 0
            ? Math.max(
                1,
                computeDefaultRequiredExamSets({
                  mode: resolvedMode,
                  shifts: plannedRooms,
                  eligibleStudentCount: plannedCandidateCount,
                  maxStudentsPerRoom: seatUpperBound,
                }),
              )
            : 1
        const availableHandedOverSets =
          session.handedOverSetCount ?? selectedEligibleCourse?.handedOverExamSetCount
        const effectiveAssignSets =
          shiftForm.assignHandedOverExamSets &&
          (availableHandedOverSets === undefined ||
            availableHandedOverSets >= requiredSetsForAutoAllocate)
        try {
          const allocation = await officialExamService.autoAllocateStudents(session.id, {
            shiftIds: createdShiftIds.length > 0 ? createdShiftIds : null,
            assignHandedOverExamSets: effectiveAssignSets,
            dryRun: false,
          })
          allocatedCount = allocation.newlyAllocatedCount
          allocatedRooms = allocation.shiftGroups.flatMap((group) =>
            group.rooms.map((room) => ({
              roomLab: room.roomLab,
              assignedNow: room.assignedNow,
              maxSeats: room.maxSeats,
            })),
          )
        } catch (allocError) {
          const allocMsg = userMessage(allocError, '')
          if (/đã được phân bổ phòng thi/i.test(allocMsg)) {
            toast.info(
              'Đã tạo phòng thi mới. Toàn bộ thí sinh trong danh sách hiện đã được xếp phòng từ trước — bạn có thể chuyển hoặc thêm thí sinh ở Bước 2.',
            )
          } else {
            throw allocError
          }
        }
      }

      const totalRooms = validatedShifts.reduce((sum, item) => sum + item.rooms.length, 0)
      const totalSeats = validatedShifts.reduce(
        (sum, item) => sum + item.rooms.reduce((rSum, r) => rSum + r.maxSeats, 0),
        0,
      )
      const allLabNames = Array.from(
        new Set(validatedShifts.flatMap((item) => item.rooms.map((r) => r.roomLab))),
      )

      setCreatedShiftNotice({
        sessionId: session.id,
        courseCode: selectedCourse.courseCode,
        attemptType: shiftForm.examAttemptType,
        sessionCreated: sessionCreatedInFlowRef.current,
        shiftName: validatedShifts.map((item) => item.shiftName).join(', '),
        roomLab: allLabNames.join(', '),
        shiftCount: validatedShifts.length,
        roomCount: totalRooms,
        startTime: validatedShifts[0].startTimeLocal,
        endTime: validatedShifts[validatedShifts.length - 1].endTimeLocal,
        maxSeats: totalSeats,
        allocatedCount: allocatedCount > 0 ? allocatedCount : undefined,
        allocatedRooms: allocatedRooms.length > 0 ? allocatedRooms : undefined,
      })
      resetCandidateImport()
      resetCreationProgress()
      const freshForm = withDefaultRoomNames(createInitialShiftForm(selectedSemester))
      setShiftForm({
        ...freshForm,
        semesterId: shiftForm.semesterId,
        examAttemptType: shiftForm.examAttemptType,
        examBlock: shiftForm.examBlock,
        courseId: shiftForm.courseId,
        sessionId: session.id,
      })
      modalOfferingsEpochRef.current += 1
      setIsLoadingModalOfferings(false)
      setModalOfferingsError('')
      setModalOfferingsState(null)
      setIsCreateShiftOpen(false)
      const [sessionResult, shiftResult] = await Promise.all([
        officialExamService.getSessions(),
        officialExamService.getShifts(),
      ])
      setSessions(sessionResult)
      setShifts(shiftResult)
    } catch (submitError) {
      if (currentProcessingGroupId) {
        setShiftForm((current) => ({ ...current, activeShiftId: currentProcessingGroupId! }))
      }
      if (resolvedSessionId && createdAnyRoomInThisAttempt) {
        setCandidateSessionId(resolvedSessionId)
      }
      if (createdAnyRoomInThisAttempt) {
        void Promise.all([officialExamService.getSessions(), officialExamService.getShifts()])
          .then(([sessionResult, shiftResult]) => {
            setSessions(sessionResult)
            setShifts(shiftResult)
          })
          .catch(() => {
            // Bỏ qua lỗi refresh phụ sau lỗi chính.
          })
      }
      const baseMessage = userMessage(submitError, 'Không tạo được ca thi.')
      if (validatedShifts.length > 1 && succeededShiftLabels.length > 0) {
        setError(
          `Đã tạo thành công ${succeededShiftLabels.join(', ')}. Lỗi tại ${currentProcessingGroupLabel || 'ca tiếp theo'}: ${baseMessage} (Các phòng đã tạo được giữ nguyên — bạn có thể chỉnh lại và bấm thử lại mà không bị tạo trùng).`,
        )
      } else if (validatedShifts.length > 1 && currentProcessingGroupLabel) {
        setError(`Lỗi tại ${currentProcessingGroupLabel}: ${baseMessage}`)
      } else {
        setError(baseMessage)
      }
    } finally {
      submitShiftPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <div className={eoUi.page}>
      {error && !isCreateShiftOpen ? (
        <div
          role="alert"
          className={cn(
            eoUi.focusDanger,
            'flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-sm font-medium text-[#B8344B]',
          )}
        >
          <span>{error}</span>
          <button type="button" onClick={() => void loadPage()} className={eoUi.btnOutline}>
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      {preparationsLoadError && !isCreateShiftOpen ? (
        <div
          role="status"
          className={cn(
            eoUi.focusWarn,
            'flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
          )}
        >
          <span>{preparationsLoadError}</span>
          <button type="button" onClick={() => void loadPage()} className={eoUi.btnOutline}>
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      <section className={eoUi.card}>
        <div className={cn(eoUi.cardHeader, 'space-y-3')}>
          <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className={eoUi.contentPageIconWrap}>
                <CalendarDays className={eoUi.contentPageIcon} aria-hidden="true" />
              </span>
              <h3 className={eoUi.contentPageTitle}>Danh sách đợt thi</h3>
              <span className={eoUi.contentPagePill}>
                {isLoading ? '…' : `${visibleSessions.length} đợt thi`}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                ref={selectedCourseWorkspace ? createShiftButtonRef : undefined}
                type="button"
                onClick={() => {
                  const targetAttemptType = selectedCourseWorkspace
                    ? selectedCourseWorkspace.feSessions.length === 0
                      ? 'FE'
                      : selectedCourseWorkspace.reSessions.length === 0
                        ? 'RE'
                        : 'FE'
                    : undefined
                  openCreateShift(selectedCourseWorkspaceId || undefined, targetAttemptType)
                }}
                disabled={isLoading || semesters.length === 0}
                className={eoUi.btnPrimary}
              >
                <Plus className="size-4" />{' '}
                {selectedCourseWorkspace?.sessions.length === 0
                  ? 'Thiết lập đợt thi đầu tiên'
                  : 'Tạo đợt thi'}
              </button>
              <button
                type="button"
                onClick={() => setIsSemesterPrepOpen(true)}
                disabled={isLoading || semesters.length === 0}
                className={eoUi.btnOutline}
              >
                <Send className="size-4" /> Yêu cầu đề theo kỳ
              </button>
            </div>
          </div>
          <div className="grid grid-cols-1 items-center gap-3 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] 2xl:grid-cols-[minmax(0,1fr)_auto]">
            <label className="relative min-w-0 flex-1" htmlFor="session-search">
              <span className="sr-only">Tìm đợt thi</span>
              <SearchField
                id="session-search"
                className={cn(eoUi.inputField, 'pl-9')}
                value={sessionSearch}
                placeholder={
                  selectedCourseWorkspace
                    ? 'Tìm đợt thi hoặc phòng thi của ' + selectedCourseWorkspace.courseCode
                    : 'Tìm mã môn, tên môn, đợt thi hoặc phòng thi'
                }
                onChange={(event) => handleSessionSearchChange(event.target.value)}
              />
            </label>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5 xl:flex-nowrap">
              {semesters.length > 0 ? (
                <FilterDropMenu
                  label="Lọc theo học kỳ"
                  value={semesterFilter}
                  options={semesterFilterOptions}
                  onChange={handleSemesterFilterChange}
                  className="w-full shrink-0 sm:w-56 xl:min-w-0 xl:shrink"
                  matchTriggerWidth
                  followTrigger
                  wrapOptions
                  buttonClassName={eoUi.filterButton}
                />
              ) : null}
              {academicProgramFilterOptions.length > 1 ? (
                <FilterDropMenu
                  label="Lọc theo ngành"
                  value={academicProgramFilter}
                  options={academicProgramFilterOptions}
                  onChange={handleAcademicProgramChange}
                  className="w-full shrink-0 sm:w-60 xl:min-w-0 xl:shrink"
                  matchTriggerWidth
                  followTrigger
                  wrapOptions
                  buttonClassName={eoUi.filterButton}
                />
              ) : null}
              <FilterDropMenu
                label="Lọc theo loại thi"
                value={attemptFilter}
                options={[
                  { value: 'ALL', label: 'Tất cả loại thi' },
                  { value: 'FE', label: 'Thi lần 1' },
                  { value: 'RE', label: 'Thi lại' },
                ]}
                onChange={handleAttemptFilterChange}
                className="w-full shrink-0 sm:w-44"
                matchTriggerWidth
                followTrigger
                wrapOptions
                buttonClassName={eoUi.filterButton}
              />
              <RefreshButton onClick={() => void loadPage()} busy={isLoading} />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-b border-[#CBD8E6] bg-white px-4 py-2.5 sm:px-5">
          <div role="group" aria-label="Chế độ xem kỳ thi" className="flex rounded-xl border border-[#A8C5E3] bg-[#F4F9FD] p-1">
            <button
              type="button"
              aria-pressed={viewMode === 'course'}
              onClick={() => handleViewModeChange('course')}
              className={cn(
                'rounded-lg px-3 py-2 text-xs font-semibold transition-colors motion-reduce:transition-none',
                viewMode === 'course' ? eoUi.btnPrimary : 'text-[#314D70] hover:bg-white',
              )}
            >
              Theo môn học
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'session'}
              onClick={() => handleViewModeChange('session')}
              className={cn(
                'rounded-lg px-3 py-2 text-xs font-semibold transition-colors motion-reduce:transition-none',
                viewMode === 'session' ? eoUi.btnPrimary : 'text-[#314D70] hover:bg-white',
              )}
            >
              Theo đợt thi
            </button>
          </div>
        </div>

        <div className="border-b border-[#CBD8E6] bg-white px-4 py-3 sm:px-5">
          <StatusTabs
            label="Lọc theo trạng thái đợt thi"
            value={sessionStatusFilter}
            options={SESSION_STATUS_TABS.map(({ value, label, dotClass }) => ({
              value,
              label,
              count: sessionStatusCounts[value],
              dotClass,
            }))}
            onChange={handleSessionStatusFilterChange}
            variant="tabs"
          />
        </div>

        <div className={eoUi.cardGridWell}>
          {isLoading && visibleSessions.length === 0 ? (
            <ExamCardsSkeleton count={3} label="Đang tải các đợt thi…" />
          ) : visibleSessions.length === 0 ? (
            <EmptyState
              compact
              icon={CalendarDays}
              title={
                selectedCourseWorkspace && scopedCourseSessions.length === 0
                  ? 'Môn ' + selectedCourseWorkspace.courseCode + ' chưa có đợt thi FE/RE'
                  : semesterSessions.length === 0
                    ? semesterFilter === 'ALL'
                      ? 'Chưa có đợt thi nào'
                      : 'Chưa có đợt thi trong kỳ ' + (activeFilterSemester?.code ?? 'đã chọn')
                    : 'Không tìm thấy đợt thi phù hợp'
              }
              description={
                selectedCourseWorkspace && scopedCourseSessions.length === 0
                  ? 'Thiết lập FE hoặc RE và các ca/phòng trong một bước. Bạn có thể kiểm tra lại trước khi lưu.'
                  : semesterSessions.length === 0
                    ? sessions.length > 0
                      ? 'Hiện có ' + sessions.length + ' đợt thi ở các học kỳ khác.'
                      : 'Tạo đợt thi để bắt đầu sắp xếp thí sinh, ca thi và phòng thi.'
                    : 'Thử đổi trạng thái, loại thi, môn học hoặc từ khóa tìm kiếm.'
              }
              action={
                selectedCourseWorkspace && scopedCourseSessions.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => openCreateShift(selectedCourseWorkspace.courseId, 'FE')}
                    className={eoUi.btnPrimary}
                  >
                    <Plus className="size-4" /> Thiết lập đợt thi đầu tiên
                  </button>
                ) : semesterSessions.length === 0 ? (
                  <div className="flex flex-wrap justify-center gap-2">
                    {sessions.length > 0 && semesterFilter !== 'ALL' ? (
                      <button
                        type="button"
                        onClick={() => handleSemesterFilterChange('ALL')}
                        className={eoUi.btnOutline}
                      >
                        Xem tất cả học kỳ
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => openCreateShift()}
                      className={eoUi.btnPrimary}
                    >
                      <Plus className="size-4" /> Tạo đợt thi
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleClearSessionFilters}
                    className={eoUi.btnOutline}
                  >
                    Xóa bộ lọc
                  </button>
                )
              }
            />
          ) : (
            <div
              key={selectedCourseWorkspaceId + '-' + semesterFilter + '-' + academicProgramFilter + '-' + attemptFilter + '-' + sessionStatusFilter + '-' + viewMode}
              className="grid gap-3.5 md:grid-cols-2"
            >
              {viewMode === 'course'
                ? visibleCourseGroups.map(({ course, courseId, sessions: groupedSessions }) => {
                    const courseCode = course?.courseCode || groupedSessions[0]?.courseCode || 'Môn học'
                    const courseName = course?.courseName || groupedSessions[0]?.courseName || courseCode
                    return (
                      <article key={courseId} className={cn(eoUi.softCard, eoUi.softCardShadow)}>
                        <div className={eoUi.softCardAccentWrap} aria-hidden="true">
                          <div className={eoUi.softCardAccentGlow} />
                          <div className={eoUi.softCardAccentLine} />
                        </div>
                        <div className="relative z-10 flex flex-1 flex-col p-4">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-2">
                              <span className={cn('inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold', courseCodeTone(courseCode))}>
                                {courseCode}
                              </span>
                              <span className={eoUi.pillNeutral}>{groupedSessions.length} đợt thi</span>
                            </div>
                          </div>
                          <h3 className="mt-2 line-clamp-2 text-[15px] leading-snug font-bold text-[#0F2854]">{courseName}</h3>
                          <div className="mt-3 space-y-2">
                            {(['FE', 'RE'] as const).map((attemptType) => {
                              const attemptSessions = groupedSessions.filter(
                                (session) => (session.examAttemptType === 'RE' ? 'RE' : 'FE') === attemptType,
                              )
                              if (attemptSessions.length === 0) return null
                              return (
                                <section key={attemptType} aria-label={attemptType === 'FE' ? 'Thi lần 1' : 'Thi lại'} className="rounded-xl border border-[#D5E4F2] bg-[#F7FAFD] p-2.5">
                                  <p className={cn('mb-1.5 text-xs font-bold', attemptType === 'RE' ? 'text-[#8A5307]' : 'text-[#1C4D8D]')}>
                                    {attemptType === 'FE' ? 'Thi lần 1' : 'Thi lại'}
                                  </p>
                                  <ul className="space-y-1.5">
                                    {attemptSessions.map((session) => {
                                      const status = getEffectiveSessionStatus(
                                        session,
                                        activeShiftsBySessionId.get(session.id) ?? [],
                                        referenceTimestamp,
                                      )
                                      const statusMeta = getSessionChipMeta(session, status)
                                      return (
                                        <li key={session.id} className="flex min-w-0 items-center gap-2">
                                          <Link to={getSessionDetailUrl(session.id)} className="min-w-0 flex-1 truncate text-xs font-semibold text-[#0F2854] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]">
                                            {session.title || session.id}
                                          </Link>
                                          <span className="shrink-0 text-[11px] text-[#526D8F] tabular-nums">{formatEoDate(session.examDate)}</span>
                                          <span className={cn(statusMeta.chipClass, 'shrink-0 text-[10px]')}>{statusMeta.label}</span>
                                        </li>
                                      )
                                    })}
                                  </ul>
                                </section>
                              )
                            })}
                          </div>
                        </div>
                      </article>
                    )
                  })
                : visibleSessions.map((session) => {
                const attemptType = session.examAttemptType === 'RE' ? 'RE' : 'FE'
                const attemptLabel = formatAttemptTypeLabel(attemptType)
                const sessionShifts = activeShiftsBySessionId.get(session.id) ?? []
                const prep = preparationBySessionId.get(session.id)
                const effectiveStatus = getEffectiveSessionStatus(
                  session,
                  sessionShifts,
                  referenceTimestamp,
                )
                const statusMeta = getSessionChipMeta(session, effectiveStatus)
                const courseCode = session.courseCode?.trim()
                return (
                  <article
                    key={session.id}
                    onClick={(event) => {
                      if (shouldIgnoreRowClick(event)) return
                      navigate(getSessionDetailUrl(session.id))
                    }}
                    className={cn(
                      eoUi.softCard,
                      eoUi.softCardShadow,
                      eoUi.softCardHover,
                      'group cursor-pointer',
                    )}
                  >
                    <div className={eoUi.softCardAccentWrap} aria-hidden="true">
                      <div className={eoUi.softCardAccentGlow} />
                      <div className={eoUi.softCardAccentLine} />
                    </div>
                    <div className="relative z-10 flex flex-1 flex-col p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {courseCode ? (
                            <span
                              className={cn(
                                'inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-bold',
                                courseCodeTone(courseCode),
                              )}
                            >
                              {courseCode}
                            </span>
                          ) : null}
                          <span className={attemptType === 'RE' ? eoUi.pillWarning : eoUi.pillBrand}>
                            {attemptLabel}
                          </span>
                          <span className="text-xs font-medium text-[#416084] tabular-nums">
                            {formatEoDate(session.examDate)}
                          </span>
                        </div>
                        <span className={cn(statusMeta.chipClass, 'shrink-0')}>
                          {statusMeta.label}
                        </span>
                      </div>
                      <Link
                        to={getSessionDetailUrl(session.id)}
                        data-row-click-ignore="true"
                        className="mt-2 block truncate text-[15px] font-bold text-[#0F2854] hover:text-[#1C4D8D] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
                      >
                        {session.title || session.id}
                      </Link>

                      <SessionFiveStepProgress
                        hasCandidates={(session.candidateCount ?? 0) > 0}
                        hasShifts={sessionShifts.length > 0}
                        isPrepHandedOver={prep?.status === 'HANDED_OVER'}
                        hasAllocatedTickets={
                          (session.candidateCount ?? 0) > 0 &&
                          (session.allocatedCandidateCount ??
                            sessionShifts.reduce(
                              (total, item) => total + (item.assignedTicketsCount ?? 0),
                              0,
                            )) >=
                            (session.candidateCount ?? 0)
                        }
                        isGradesPublished={
                          sessionShifts.length > 0 &&
                          sessionShifts.every((item) => Boolean(item.isGradesPublished))
                        }
                      />
                      <div className="mt-auto flex justify-end gap-1.5 pt-4">
                        {effectiveStatus.trim().toLowerCase() === 'scheduled' ? (
                          <Link
                            to={getSessionDetailUrl(session.id, 2)}
                            data-row-click-ignore="true"
                            className={cn(
                              eoUi.btnOutline,
                              'h-8 shrink-0 px-3 text-xs',
                            )}
                          >
                            Thêm ca/phòng
                          </Link>
                        ) : null}
                        <Link
                          to={getSessionDetailUrl(session.id)}
                          data-row-click-ignore="true"
                          className={cn(
                            eoUi.btnPrimary,
                            'h-8 shrink-0 px-3 text-xs',
                          )}
                        >
                          Chi tiết <ArrowRight className={cn('size-3.5', eoUi.arrowGlide)} />
                        </Link>
                      </div>
                    </div>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </section>

      <RequestSemesterPreparationDialog
        open={isSemesterPrepOpen}
        semesters={semesters}
        defaultSemesterId={
          (semesterFilter !== 'ALL' ? semesterFilter : '') ||
          shiftForm.semesterId ||
          pickCurrentSemester(semesters)?.id ||
          semesters[0]?.id
        }
        sessions={sessions}
        shifts={shifts}
        activeShiftCountBySessionId={activeShiftCountBySessionId}
        preparations={preparations}
        onClose={() => setIsSemesterPrepOpen(false)}
        onCompleted={loadPage}
      />

      <CreateSingleShiftDialog
        open={isCreateShiftOpen}
        busy={busy}
        isLoading={isLoading}
        isLoadingOfferings={
          shiftForm.semesterId && shiftForm.semesterId !== semesterFilter
            ? isLoadingModalOfferings
            : isLoadingOfferings
        }
        isLoadingLecturers={isLoadingLecturers}
        semesters={semesters}
        offerings={activeModalOfferings}
        selectedSemester={selectedSemester}
        selectedCourse={selectedCourse}
        selectedEligibleCourse={selectedEligibleCourse}
        selectedCourseSessions={selectedCourseSessions}
        selectedAttemptSessionId={selectedAttemptSession?.id ?? null}
        lockedCourseId={selectedCourseWorkspaceId || undefined}
        lockedCourseLabel={
          selectedCourseWorkspace
            ? `${selectedCourseWorkspace.courseCode} — ${selectedCourseWorkspace.courseName}`
            : undefined
        }
        existingAttemptActiveShiftCount={selectedAttemptActiveShiftCount}
        existingPreparation={selectedAttemptPreparation}
        existingShifts={shifts}
        busySchedules={effectiveBusySchedules}
        proctorOptions={proctorOptions}
        examinerOptions={examinerOptions}
        shiftForm={shiftForm}
        error={error}
        offeringsError={
          shiftForm.semesterId && shiftForm.semesterId !== semesterFilter
            ? modalOfferingsError
            : offeringsError
        }
        lecturersError={lecturersError}
        candidateFile={candidateFile}
        candidatePreview={candidatePreview}
        candidateImportBusy={candidateImportBusy}
        candidateImportError={candidateImportError}
        onSelectCandidateFile={(file) => void handleSelectCandidateFile(file)}
        manualSelectedStudents={manualSelectedStudents}
        manualCodesInput={manualCodesInput}
        onToggleManualStudent={
          typeof officialExamService.addSessionCandidates === 'function'
            ? handleToggleManualStudent
            : undefined
        }
        onChangeManualCodesInput={
          typeof officialExamService.addSessionCandidates === 'function'
            ? handleChangeManualCodesInput
            : undefined
        }
        onClearManualCandidates={
          typeof officialExamService.addSessionCandidates === 'function'
            ? handleClearManualCandidates
            : undefined
        }
        onRequestPreparation={handleInlineRequestPreparation}
        onOpenExistingSession={(targetSessionId) => {
          closeCreateShift()
          navigate(getSessionDetailUrl(targetSessionId, 2))
        }}
        onClose={closeCreateShift}
        onSubmit={submitShift}
        onSemesterChange={(semesterId) => void handleSemesterChange(semesterId)}
        onCourseChange={handleCourseChange}
        onChangeField={handleShiftFormFieldChange}
      />

      <CreatedShiftSuccessDialog
        notice={createdShiftNotice}
        onOpenSession={(targetSessionId) =>
          navigate(getSessionDetailUrl(targetSessionId, 2))
        }
        onClose={() => setCreatedShiftNotice(null)}
      />
    </div>
  )
}
