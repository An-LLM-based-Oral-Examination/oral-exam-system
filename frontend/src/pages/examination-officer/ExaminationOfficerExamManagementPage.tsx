import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  DoorOpen,
  Plus,
  RefreshCw,
  Send,
  Users,
} from 'lucide-react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { classService } from '@/services/class.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import type { SemesterCourseOffering, SemesterOption } from '@/types/class.types'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type {
  CandidateImportPreviewResponse,
  CreateOfficialExamSessionRequest,
  ExamShift,
  OfficialExamSession,
  SemesterEligibleExamCourse,
} from '@/types/officialExam.types'
import { eoUi } from '@/components/examination-officer/eoUi'
import { eoSpotlightHandlers } from '@/components/examination-officer/eoMotion'
import {
  ExamCardsSkeleton,
  SessionFiveStepProgress,
} from '@/components/examination-officer/PortalVipPrimitives'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { toast } from '@/components/common/toastStore'
import { pickCurrentSemester, sortSemestersNewestFirst } from '@/lib/semester'
import { userMessage } from '@/lib/userMessage'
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
  formatAttemptTypeLabel,
  formatEoDate,
  formatPreparationStatusLabel,
  getSessionStatusMeta,
  resolveDefaultExamDate,
} from '@/components/examination-officer/eoFormatters'
import {
  createInitialShiftForm,
  getDefaultShiftWindow,
  getLocalTodayDate,
  INITIAL_CREATE_SHIFT_FORM,
  resolveShiftStaffPools,
  toUtcIso,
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

function isDateInsideSemester(date: string, semester: SemesterOption | undefined) {
  if (!semester || !date || !semester.startDate || !semester.endDate) return true
  const normalizedDate = date.slice(0, 10)
  return (
    normalizedDate >= semester.startDate.slice(0, 10) &&
    normalizedDate <= semester.endDate.slice(0, 10)
  )
}

function getSessionDate(session: OfficialExamSession) {
  return session.examDate.slice(0, 10)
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
  const [sessionSearch, setSessionSearch] = useState('')
  const [attemptFilter, setAttemptFilter] = useState<'ALL' | 'FE' | 'RE'>('ALL')
  const [referenceTimestamp, setReferenceTimestamp] = useState(() => Date.now())
  const [createdShiftNotice, setCreatedShiftNotice] = useState<CreatedShiftNotice | null>(null)
  const [error, setError] = useState('')
  const [preparationsLoadError, setPreparationsLoadError] = useState('')
  const [offeringsError, setOfferingsError] = useState('')
  const [lecturersError, setLecturersError] = useState('')
  const [candidateFile, setCandidateFile] = useState<File | null>(null)
  const [candidatePreview, setCandidatePreview] = useState<CandidateImportPreviewResponse | null>(
    null,
  )
  const [candidateImportBusy, setCandidateImportBusy] = useState(false)
  const [candidateImportError, setCandidateImportError] = useState('')
  const [candidateSessionId, setCandidateSessionId] = useState<string | null>(null)
  const lecturerRequestVersion = useRef(0)
  const offeringsEpochRef = useRef(0)
  const loadingOfferingsSemesterIdRef = useRef<string | null>(null)
  const pageEpochRef = useRef(0)
  const initialSemesterParamRef = useRef(searchParams.get('semester')?.trim() ?? '')
  const hasInitializedSemesterFilterRef = useRef(false)
  const candidatePreviewEpochRef = useRef(0)
  const createShiftButtonRef = useRef<HTMLButtonElement>(null)
  const createdShiftIdByRoomIdRef = useRef<Map<string, string>>(new Map())
  const committedCandidateKeyRef = useRef<string | null>(null)
  const resolveSessionInFlightRef = useRef<Map<string, Promise<OfficialExamSession>>>(new Map())
  const submitShiftPendingRef = useRef(false)

  const selectedSemester = useMemo(
    () => semesters.find((semester) => semester.id === shiftForm.semesterId),
    [semesters, shiftForm.semesterId],
  )
  const selectedCourse = useMemo(
    () => offerings.find((offering) => offering.courseId === shiftForm.courseId),
    [offerings, shiftForm.courseId],
  )
  const selectedEligibleCourse = useMemo(
    () => eligibleCourses.find((course) => course.courseId === shiftForm.courseId),
    [eligibleCourses, shiftForm.courseId],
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
        label: `${semester.code} · ${semester.name}`,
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

  const visibleSessions = useMemo(() => {
    const normalizedSearch = sessionSearch.trim().toLowerCase()
    return semesterSessions.filter((session) => {
      const attemptType = session.examAttemptType === 'RE' ? 'RE' : 'FE'
      if (attemptFilter !== 'ALL' && attemptType !== attemptFilter) return false
      if (!normalizedSearch) return true
      const sessionShifts = shiftsBySessionId.get(session.id) ?? []
      const searchable = [
        session.title,
        session.examDate,
        session.status,
        attemptType,
        formatAttemptTypeLabel(attemptType),
        ...sessionShifts.flatMap((s) => [s.shiftName, s.roomLab]),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return searchable.includes(normalizedSearch)
    })
  }, [attemptFilter, semesterSessions, sessionSearch, shiftsBySessionId])

  const examSummary = useMemo(() => {
    const scopedSessionIds = new Set(semesterSessions.map((session) => session.id))
    const scopedActiveShifts =
      semesterFilter === 'ALL' || !activeFilterSemester
        ? activeShifts
        : activeShifts.filter((shift) => scopedSessionIds.has(shift.sessionId))
    return {
      totalSessions: semesterSessions.length,
      totalRooms: scopedActiveShifts.length,
      upcoming: scopedActiveShifts.filter((shift) => {
        const timestamp = new Date(shift.startTime).getTime()
        return Number.isFinite(timestamp) && timestamp > referenceTimestamp
      }).length,
      published: scopedActiveShifts.filter(
        (shift) => shift.isExamPublished || shift.status.toUpperCase() === 'PUBLISHED',
      ).length,
    }
  }, [activeFilterSemester, activeShifts, referenceTimestamp, semesterFilter, semesterSessions])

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
      setSemesters(sortedSemesters)
      setSessions(sessionResult)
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

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPage()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      pageEpochRef.current += 1
      offeringsEpochRef.current += 1
      loadingOfferingsSemesterIdRef.current = null
      candidatePreviewEpochRef.current += 1
    }
  }, [loadPage])

  const resetCandidateImport = useCallback(() => {
    candidatePreviewEpochRef.current += 1
    setCandidateImportBusy(false)
    setCandidateFile(null)
    setCandidatePreview(null)
    setCandidateImportError('')
    setCandidateSessionId(null)
    committedCandidateKeyRef.current = null
  }, [])

  const resetCreationProgress = useCallback(() => {
    createdShiftIdByRoomIdRef.current.clear()
    committedCandidateKeyRef.current = null
  }, [])

  const handleSemesterChange = async (semesterId: string) => {
    const nextSemester = semesters.find((item) => item.id === semesterId)
    setShiftForm({ ...withDefaultRoomNames(createInitialShiftForm(nextSemester)), semesterId })
    setOfferings([])
    setOfferingsError('')
    setError('')
    resetCandidateImport()
    resetCreationProgress()
    await loadCourseLecturers('', semesterId)
    await loadOfferings(semesterId)
  }

  const handleCourseChange = useCallback(
    (courseId: string) => {
      const chosenOffering = offerings.find((item) => item.courseId === courseId)
      resetCandidateImport()
      resetCreationProgress()
      setShiftForm((current) => ({
        ...current,
        courseId,
        sessionId: '',
        shifts: current.shifts.map((shift) => ({
          ...shift,
          rooms: shift.rooms.map((room) => ({
            ...room,
            proctorUserId: '',
            examinerUserId: '',
          })),
        })),
      }))
      void loadCourseLecturers(courseId, shiftForm.semesterId, chosenOffering?.academicProgramId)
    },
    [loadCourseLecturers, offerings, resetCandidateImport, resetCreationProgress, shiftForm.semesterId],
  )

  const handleShiftFormFieldChange = useCallback(
    <K extends keyof CreateShiftFormState>(key: K, value: CreateShiftFormState[K]) => {
      setShiftForm((current) => {
        if (key === 'examAttemptType' && value !== current.examAttemptType) {
          resetCandidateImport()
          resetCreationProgress()
        }
        return { ...current, [key]: value }
      })
    },
    [resetCandidateImport, resetCreationProgress],
  )

  const handleSemesterFilterChange = (nextSemesterId: string) => {
    setSemesterFilter(nextSemesterId)
    setSearchParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.set('semester', nextSemesterId)
        return next
      },
      { replace: true },
    )
  }

  const openCreateShift = () => {
    setError('')
    resetCreationProgress()
    const preferredSemesterId =
      semesterFilter !== 'ALL'
        ? semesterFilter
        : (pickCurrentSemester(semesters)?.id ?? semesters[0]?.id ?? '')
    if (
      preferredSemesterId &&
      preferredSemesterId !== shiftForm.semesterId &&
      loadingOfferingsSemesterIdRef.current !== preferredSemesterId
    ) {
      void handleSemesterChange(preferredSemesterId)
    }
    setIsCreateShiftOpen(true)
  }

  const closeCreateShift = () => {
    if (busy) return
    setIsCreateShiftOpen(false)
    setError('')
    resetCreationProgress()
    createShiftButtonRef.current?.focus()
  }

  const resolveSession = async (referenceStartTime: string): Promise<OfficialExamSession> => {
    if (!selectedCourse || !selectedSemester || !referenceStartTime) {
      throw new Error('Vui lòng chọn học kỳ, môn thi và thời gian bắt đầu.')
    }
    const examDate = referenceStartTime.slice(0, 10)
    const inflightKey = `${selectedSemester.id}|${selectedCourse.courseId}|${shiftForm.examAttemptType}|${examDate}`
    const inflight = resolveSessionInFlightRef.current.get(inflightKey)
    if (inflight) return inflight

    const task = (async () => {
      const matchingAttemptSessions = selectedCourseSessions.filter(
        (session) =>
          session.status.toLowerCase() === 'scheduled' &&
          (session.examAttemptType ?? 'FE') === shiftForm.examAttemptType,
      )
      const exactDateMatches = matchingAttemptSessions.filter(
        (session) => getSessionDate(session) === examDate,
      )
      if (exactDateMatches.length === 1) return exactDateMatches[0]
      if (exactDateMatches.length > 1) {
        throw new Error(
          'Môn này đang có nhiều đợt tổ chức trùng ngày. Vui lòng liên hệ quản trị viên.',
        )
      }
      if (matchingAttemptSessions.length === 1) return matchingAttemptSessions[0]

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
      setSessions((current) =>
        current.some((item) => item.id === createdSession.id)
          ? current
          : [...current, createdSession],
      )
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

    if (!file) {
      setCandidateImportBusy(false)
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
      const session = await resolveSession(refStart)
      if (epoch !== candidatePreviewEpochRef.current) return
      setCandidateSessionId(session.id)
      const importMode = resolveCandidateImportMode(session.id)
      const preview = await officialExamService.previewCandidateImport(
        session.id,
        file,
        importMode,
      )
      if (epoch !== candidatePreviewEpochRef.current) return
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
    const created = await examPreparationService.request(session.id, input)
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
      if (!isDateInsideSemester(group.startTime, selectedSemester)) {
        failAtShift(
          group.id,
          `${prefix}Ngày bắt đầu ca phải nằm trong thời gian của học kỳ đã chọn.`,
        )
        return
      }
      if (group.rooms.length === 0) {
        failAtShift(group.id, `${prefix}Cần ít nhất 1 phòng thi trong ca.`)
        return
      }

      const validatedRooms: Array<{
        rowId: string
        roomLab: string
        maxSeats: number
        proctorUserId: string
        examinerUserId: string
      }> = []
      const seenLabs = new Set<string>()
      const seenProctors = new Set<string>()
      const seenExaminers = new Set<string>()
      const seenStaff = new Set<string>()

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
        if (seenStaff.has(room.proctorUserId)) {
          failAtShift(
            group.id,
            `${roomLabel}: Cán bộ này đã được phân công làm Giám khảo ở phòng khác trong cùng ca.`,
          )
          return
        }
        seenProctors.add(room.proctorUserId)
        seenStaff.add(room.proctorUserId)

        if (seenExaminers.has(room.examinerUserId)) {
          failAtShift(
            group.id,
            `${roomLabel}: Giám khảo này đã được phân công chấm phòng khác trong cùng ca.`,
          )
          return
        }
        if (seenStaff.has(room.examinerUserId)) {
          failAtShift(
            group.id,
            `${roomLabel}: Cán bộ này đã được phân công làm Giám thị ở phòng khác trong cùng ca.`,
          )
          return
        }
        seenExaminers.add(room.examinerUserId)
        seenStaff.add(room.examinerUserId)

        validatedRooms.push({
          rowId: room.id,
          roomLab: trimmedLab,
          maxSeats: capacityCheck.value,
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
        const seatError = `Tổng sức chứa (${totalEffectiveSeats} ghế) chưa đủ để chia ngẫu nhiên ${candidatePreview.validCount} thí sinh trong tệp Excel. Hãy bấm "Áp dụng đề xuất" hoặc thêm phòng (tối đa 40 ghế/phòng).`
        setError(seatError)
        return
      }
    }

    submitShiftPendingRef.current = true
    setBusy(true)
    setError('')
    let currentProcessingGroupId: string | null = null
    let createdAnyRoomInThisAttempt = false
    try {
      const session = candidateSessionId
        ? sessions.find((item) => item.id === candidateSessionId) ??
          (await resolveSession(validatedShifts[0].startTimeLocal))
        : await resolveSession(validatedShifts[0].startTimeLocal)

      if (candidateFile && candidatePreview?.canCommit) {
        const importMode: 'REPLACE' | 'APPEND' =
          candidatePreview.mode === 'APPEND'
            ? 'APPEND'
            : resolveCandidateImportMode(session.id)
        const candidateKey = `${session.id}:${importMode}:${candidateFile.name}:${candidateFile.size}:${candidateFile.lastModified}`
        if (committedCandidateKeyRef.current !== candidateKey) {
          await officialExamService.commitCandidateImport(session.id, candidateFile, importMode)
          committedCandidateKeyRef.current = candidateKey
        }
      }

      const createdShiftIds: string[] = []

      for (const shiftItem of validatedShifts) {
        currentProcessingGroupId = shiftItem.groupId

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
          continue
        }

        const allBatchStaffUnique = (() => {
          const staffSet = new Set<string>()
          for (const room of pendingRooms) {
            if (staffSet.has(room.proctorUserId)) return false
            staffSet.add(room.proctorUserId)
            if (staffSet.has(room.examinerUserId)) return false
            staffSet.add(room.examinerUserId)
          }
          return true
        })()
        const canUseBatchOpen =
          pendingRooms.length > 1 &&
          allBatchStaffUnique &&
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
            rooms: pendingRooms.map((room) => ({
              roomLab: room.roomLab,
              maxSeats: room.maxSeats,
              proctorUserId: room.proctorUserId,
              examinerUserId: room.examinerUserId,
            })),
          })
          createdAnyRoomInThisAttempt = true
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
              createdShiftIdByRoomIdRef.current.set(room.rowId, created.id)
              createdShiftIds.push(created.id)
            }
          }
        }
      }

      let allocatedCount = 0
      let allocatedRooms: Array<{ roomLab: string; assignedNow: number; maxSeats: number }> = []
      if (
        candidateFile &&
        candidatePreview?.canCommit &&
        typeof officialExamService.autoAllocateStudents === 'function'
      ) {
        const maxPlannedRoomSeats = validatedShifts.reduce(
          (maxVal, shiftItem) =>
            shiftItem.rooms.reduce((roomMax, room) => Math.max(roomMax, room.maxSeats), maxVal),
          0,
        )
        const requiredSetsForAutoAllocate = Math.max(
          1,
          Math.min(50, maxPlannedRoomSeats || DEFAULT_SHIFT_CAPACITY),
        )
        const effectiveAssignSets =
          shiftForm.assignHandedOverExamSets &&
          (!selectedEligibleCourse ||
            selectedEligibleCourse.handedOverExamSetCount >= requiredSetsForAutoAllocate)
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
        courseCode: selectedCourse.courseCode,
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
      const message = userMessage(submitError, 'Không tạo được ca thi.')
      setError(message)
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

      <header className={eoUi.pageHeader}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className={eoUi.pageTitle}>Đợt tổ chức kỳ thi</h2>
            <span className={eoUi.bannerPill}>
              {isLoading ? '…' : `${visibleSessions.length}/${sessions.length}`}
            </span>
          </div>
          <p className={eoUi.pageSubtitle}>
            Chọn một đợt thi để quản lý đề thi, thí sinh, phòng thi (tự động hoặc thêm tay), giám sát và công bố điểm.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsSemesterPrepOpen(true)}
            disabled={isLoading || semesters.length === 0}
            className={eoUi.bannerBtnOutline}
          >
            <Send className="size-4" /> Yêu cầu đề theo kỳ
          </button>
          <button
            ref={createShiftButtonRef}
            type="button"
            onClick={openCreateShift}
            className={eoUi.bannerBtnPrimary}
          >
            <Plus className="size-4" /> Tạo ca thi
          </button>
        </div>
      </header>

      <section className={eoUi.card}>
        <div className="eo-stagger grid gap-2.5 border-b-[1.5px] border-[#7EAAD6] bg-[linear-gradient(180deg,#DDEBF8_0%,#E8F2FC_100%)] p-3.5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            {
              label: 'Tổng đợt thi',
              value: examSummary.totalSessions,
              icon: ClipboardList,
              cardClass: 'border-[#5A8DC4] bg-[linear-gradient(135deg,#FFFFFF_0%,#E8F3FE_100%)]',
              iconClass:
                'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)]',
              valueClass: 'text-[#0F2854]',
            },
            {
              label: 'Phòng đã mở',
              value: examSummary.totalRooms,
              icon: CalendarDays,
              cardClass: 'border-[#42A0BA] bg-[linear-gradient(135deg,#FFFFFF_0%,#E4F7FC_100%)]',
              iconClass:
                'bg-[linear-gradient(135deg,#0E7490_0%,#06B6D4_100%)] text-white shadow-[0_6px_14px_-4px_rgba(14,116,144,0.42)]',
              valueClass: examSummary.totalRooms > 0 ? 'text-[#0B5A70]' : 'text-[#0F2854]',
            },
            {
              label: 'Sắp diễn ra',
              value: examSummary.upcoming,
              icon: CalendarClock,
              cardClass: 'border-[#D69628] bg-[linear-gradient(135deg,#FFFFFF_0%,#FEF5DF_100%)]',
              iconClass:
                'bg-[linear-gradient(135deg,#D97706_0%,#F59E0B_100%)] text-white shadow-[0_6px_14px_-4px_rgba(217,119,6,0.42)]',
              valueClass: examSummary.upcoming > 0 ? 'text-[#8B4B03]' : 'text-[#0F2854]',
            },
            {
              label: 'Đã mở đề',
              value: examSummary.published,
              icon: CheckCircle2,
              cardClass: 'border-[#42AA80] bg-[linear-gradient(135deg,#FFFFFF_0%,#E4F9F0_100%)]',
              iconClass:
                'bg-[linear-gradient(135deg,#059669_0%,#10B981_100%)] text-white shadow-[0_6px_14px_-4px_rgba(5,150,105,0.42)]',
              valueClass: examSummary.published > 0 ? 'text-[#0A5E44]' : 'text-[#0F2854]',
            },
          ].map(({ label, value, icon: Icon, cardClass, iconClass, valueClass }) => (
            <div
              key={label}
              className={cn(
                'group flex items-center justify-between gap-3 rounded-xl border-[1.5px] px-3.5 py-2.5 shadow-[0_3px_10px_-2px_rgba(15,40,84,0.09)] transition-[border-color,box-shadow,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] hover:-translate-y-0.5 hover:shadow-[0_10px_20px_-8px_rgba(15,40,84,0.18)] motion-reduce:transform-none motion-reduce:transition-none',
                cardClass,
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-[#33537A]">{label}</p>
                <p className={cn('mt-0.5 text-2xl leading-tight font-bold tabular-nums', valueClass)}>
                  {value}
                </p>
              </div>
              <span className={cn('eo-icon-spring grid size-9 shrink-0 place-items-center rounded-xl', iconClass)}>
                <Icon className="size-4" strokeWidth={2} aria-hidden="true" />
              </span>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-3 border-b-[1.5px] border-[#7EAAD6] bg-white px-4 py-3.5 sm:px-5 lg:flex-row lg:items-center">
          <label className="relative min-w-0 flex-1 lg:max-w-md" htmlFor="session-search">
            <span className="sr-only">Tìm đợt thi</span>
            <SearchField
              id="session-search"
              className={cn(eoUi.inputField, 'pl-9')}
              value={sessionSearch}
              placeholder="Tìm theo tên môn, mã môn hoặc phòng thi"
              onChange={(event) => setSessionSearch(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-2.5">
            {semesters.length > 0 ? (
              <FilterDropMenu
                label="Lọc theo học kỳ"
                value={semesterFilter}
                options={semesterFilterOptions}
                onChange={handleSemesterFilterChange}
                className="w-full shrink-0 sm:w-56"
                menuMinWidth={240}
                wrapOptions
                buttonClassName={eoUi.filterButton}
              />
            ) : null}
            <FilterDropMenu
              label="Lọc theo đợt thi"
              value={attemptFilter}
              options={[
                { value: 'ALL', label: 'Tất cả đợt thi' },
                { value: 'FE', label: 'Thi lần 1' },
                { value: 'RE', label: 'Thi lại' },
              ]}
              onChange={(nextValue) =>
                setAttemptFilter(nextValue === 'FE' || nextValue === 'RE' ? nextValue : 'ALL')
              }
              className="w-full shrink-0 sm:w-44"
              menuMinWidth={184}
              wrapOptions
              buttonClassName={eoUi.filterButton}
            />
            <button
              type="button"
              onClick={() => void loadPage()}
              disabled={isLoading}
              className={cn(eoUi.btnOutline, 'shrink-0')}
            >
              <RefreshCw className={cn('size-4', isLoading && 'animate-spin')} /> Làm mới
            </button>
          </div>
        </div>

        <div className={eoUi.cardGridWell}>
          {isLoading && visibleSessions.length === 0 ? (
            <ExamCardsSkeleton count={4} label="Đang tải danh sách đợt thi…" />
          ) : visibleSessions.length === 0 && !isLoading ? (
            <EmptyState
              compact
              icon={CalendarDays}
              title={
                sessions.length === 0
                  ? 'Chưa có đợt tổ chức'
                  : semesterFilter !== 'ALL' && semesterSessions.length === 0
                    ? `Chưa có đợt thi trong kỳ ${activeFilterSemester?.code ?? 'đã chọn'}`
                    : 'Không tìm thấy đợt thi phù hợp'
              }
              description={
                sessions.length === 0
                  ? 'Nhấn “Tạo ca thi” để mở đợt thi và phòng thi đầu tiên, sau đó gửi yêu cầu Trưởng BM chuẩn bị đề.'
                  : semesterFilter !== 'ALL' && semesterSessions.length === 0
                    ? `Hiện có ${sessions.length} đợt thi ở các học kỳ khác. Bạn có thể tạo ca thi mới hoặc xem tất cả học kỳ.`
                    : 'Thử thay đổi từ khóa hoặc bộ lọc đợt thi.'
              }
              action={
                semesterFilter !== 'ALL' && sessions.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => handleSemesterFilterChange('ALL')}
                    className={eoUi.btnOutline}
                  >
                    Xem tất cả học kỳ
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div
              key={`${semesterFilter}-${attemptFilter}`}
              className="eo-stagger grid gap-3.5 md:grid-cols-2"
            >
              {visibleSessions.map((session) => {
                const attemptType = session.examAttemptType === 'RE' ? 'RE' : 'FE'
                const attemptLabel = formatAttemptTypeLabel(attemptType)
                const sessionShifts = activeShiftsBySessionId.get(session.id) ?? []
                const prep = preparationBySessionId.get(session.id)
                const effectiveStatus =
                  session.status.trim().toLowerCase() === 'scheduled' && sessionShifts.length > 0
                    ? sessionShifts.some((item) => item.status.trim().toLowerCase() === 'in_progress')
                      ? 'in_progress'
                      : sessionShifts.every((item) => item.status.trim().toLowerCase() === 'completed')
                        ? 'completed'
                        : session.status
                    : session.status
                const statusMeta = getSessionStatusMeta(effectiveStatus)
                const labList = Array.from(
                  new Set(sessionShifts.map((item) => item.roomLab).filter(Boolean)),
                )
                return (
                  <article
                    key={session.id}
                    {...eoSpotlightHandlers}
                    onClick={(event) => {
                      if (shouldIgnoreRowClick(event)) return
                      navigate(`/examination-officer/exams/${session.id}`)
                    }}
                    className={cn(
                      eoUi.subCardInteractive,
                      'group flex cursor-pointer flex-col justify-between overflow-hidden',
                    )}
                  >
                    <div className="space-y-3 px-4 pt-3.5 pb-3">
                      <div className="flex items-start gap-3">
                        <span
                          className={cn(
                            'eo-icon-spring mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl text-white',
                            attemptType === 'RE'
                              ? 'bg-[linear-gradient(135deg,#D97706_0%,#F59E0B_100%)] shadow-[0_5px_12px_-3px_rgba(217,119,6,0.45)]'
                              : 'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] shadow-[0_5px_12px_-3px_rgba(37,99,235,0.45)]',
                          )}
                          aria-hidden="true"
                        >
                          <CalendarDays className="size-4" strokeWidth={2} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={attemptType === 'RE' ? eoUi.pillWarning : eoUi.pillBrand}>
                              {attemptLabel}
                            </span>
                            <span className="text-xs font-medium text-[#416084] tabular-nums">
                              {formatEoDate(session.examDate)}
                            </span>
                          </div>
                          <strong className="mt-1 block truncate text-[15px] font-bold text-[#0F2854]">
                            {session.title || session.id}
                          </strong>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                        {prep ? (
                          <span
                            className={
                              prep.status === 'HANDED_OVER' ? eoUi.pillSuccess : eoUi.pillBrand
                            }
                          >
                            Đề: {formatPreparationStatusLabel(prep.status)}
                          </span>
                        ) : preparationsLoadError ? (
                          <span className={eoUi.pillNeutral}>Chưa tải trạng thái đề</span>
                        ) : (
                          <span className={eoUi.pillWarning}>Chưa yêu cầu đề</span>
                        )}
                        <span className={eoUi.pillTeal}>
                          <DoorOpen className="size-3" aria-hidden="true" />
                          {sessionShifts.length} phòng
                        </span>
                        {typeof session.candidateCount === 'number' ? (
                          <span className={eoUi.pillNeutral}>
                            <Users className="size-3 text-[#1C4D8D]" aria-hidden="true" />
                            {session.candidateCount} thí sinh
                          </span>
                        ) : null}
                      </div>

                      <SessionFiveStepProgress
                        hasCandidates={(session.candidateCount ?? 0) > 0}
                        hasShifts={sessionShifts.length > 0}
                        isPrepHandedOver={prep?.status === 'HANDED_OVER'}
                        hasAllocatedTickets={sessionShifts.some(
                          (item) => (item.assignedTicketsCount ?? 0) > 0,
                        )}
                        isGradesPublished={
                          sessionShifts.length > 0 &&
                          sessionShifts.every((item) => Boolean(item.isGradesPublished))
                        }
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 border-t-[1.5px] border-[#8AB4DC] bg-[#ECF4FD] px-4 py-2.5">
                      <p className="min-w-0 truncate text-xs font-medium text-[#3B597C]">
                        {labList.length > 0
                          ? `Phòng thi: ${labList.slice(0, 6).join(', ')}${labList.length > 6 ? ` (+${labList.length - 6})` : ''}`
                          : 'Chưa gán phòng thi'}
                      </p>
                      <Link
                        to={`/examination-officer/exams/${session.id}`}
                        className={cn(
                          eoUi.btnOutline,
                          'h-8 shrink-0 px-3 text-xs group-hover:border-[#1C4D8D] group-hover:bg-[#1C4D8D] group-hover:text-white',
                        )}
                      >
                        Chi tiết <ArrowRight className={cn('size-3.5', eoUi.arrowGlide)} />
                      </Link>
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
        activeShiftCountBySessionId={activeShiftCountBySessionId}
        preparations={preparations}
        onClose={() => setIsSemesterPrepOpen(false)}
        onCompleted={loadPage}
      />

      <CreateSingleShiftDialog
        open={isCreateShiftOpen}
        busy={busy}
        isLoading={isLoading}
        isLoadingOfferings={isLoadingOfferings}
        isLoadingLecturers={isLoadingLecturers}
        semesters={semesters}
        offerings={offerings}
        selectedSemester={selectedSemester}
        selectedCourse={selectedCourse}
        selectedEligibleCourse={selectedEligibleCourse}
        selectedCourseSessions={selectedCourseSessions}
        existingAttemptActiveShiftCount={selectedAttemptActiveShiftCount}
        existingPreparation={selectedAttemptPreparation}
        existingShifts={shifts}
        proctorOptions={proctorOptions}
        examinerOptions={examinerOptions}
        shiftForm={shiftForm}
        error={error}
        offeringsError={offeringsError}
        lecturersError={lecturersError}
        candidateFile={candidateFile}
        candidatePreview={candidatePreview}
        candidateImportBusy={candidateImportBusy}
        candidateImportError={candidateImportError}
        onSelectCandidateFile={(file) => void handleSelectCandidateFile(file)}
        onRequestPreparation={handleInlineRequestPreparation}
        onClose={closeCreateShift}
        onSubmit={submitShift}
        onSemesterChange={(semesterId) => void handleSemesterChange(semesterId)}
        onCourseChange={handleCourseChange}
        onChangeField={handleShiftFormFieldChange}
      />

      <CreatedShiftSuccessDialog
        notice={createdShiftNotice}
        onClose={() => setCreatedShiftNotice(null)}
      />
    </div>
  )
}
