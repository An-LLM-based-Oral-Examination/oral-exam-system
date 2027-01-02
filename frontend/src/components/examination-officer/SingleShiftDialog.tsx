import { toast } from '@/components/common/toastStore'
import {
  computeDefaultRequiredExamSets,
  buildShiftRoomRecommendation,
  formatAttemptTypeLabel,
  formatEoDate,
  formatPreparationStatusLabel,
  isSemesterOpenForSetup,
  MAX_MANUAL_CANDIDATES,
  MIN_REQUIRED_EXAM_SETS,
  parseManualStudentCodes,
  RECOMMENDED_MAX_ROOMS_PER_SHIFT,
  type ShiftRoomRecommendation,
} from './eoFormatters'
import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Copy,
  DoorOpen,
  FileCheck2,
  FileSpreadsheet,
  GraduationCap,
  LoaderCircle,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Wand2,
  X,
} from 'lucide-react'
import { type ShiftStaffCandidate } from '@/services/course.service'
import { officialExamService } from '@/services/officialExam.service'
import type { SemesterCourseOffering, SemesterOption } from '@/types/class.types'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type {
  BusyScheduleShift,
  CandidateImportPreviewResponse,
  ExamShift,
  OfficialExamSession,
  OfficialExamStudentLookup,
  SemesterEligibleExamCourse,
} from '@/types/officialExam.types'
import { sortSemestersNewestFirst } from '@/lib/semester'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { preparationError } from '@/lib/examPreparation'
import { eoUi } from './eoUi'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import {
  collectBusyScheduleForWindow,
  createShiftGroupRow,
  createShiftRoomRow,
  DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES,
  findShiftGapConflicts,
  formatShiftTimeSummaryVi,
  getBlueprintDurationError,
  getDefaultShiftWindow,
  isShiftWindowInsideSemester,
  mergeBusyScheduleSources,
  MIN_SHIFT_GAP_MINUTES,
  normalizeRoomKey,
  pickRoundRobinExaminer,
  suggestNextShiftGroupName,
  suggestNextShiftTimes,
  suggestNextShiftWindowFromExisting,
  type BusyScheduleSourceShift,
  type CreateShiftFormState,
  type CreateShiftGroupRow,
  type CreateShiftRoomRow,
  type CreatedShiftNotice,
} from './shiftStaffHelpers'
import { ExamRoomSelect } from './ExamRoomSelect'
import { ShiftKioskPolicyFields } from './ShiftKioskPolicyFields'
import { ShiftTimeRangePicker } from './ShiftTimeRangePicker'

const FALLBACK_EMPTY_ROOM: CreateShiftRoomRow = {
  id: 'fallback-room',
  roomLab: 'Phòng 101',
  maxSeats: String(DEFAULT_SHIFT_CAPACITY),
  proctorUserId: '',
  examinerUserId: '',
}

const FALLBACK_EMPTY_SHIFT: CreateShiftGroupRow = {
  id: 'fallback-shift',
  shiftName: 'Ca 1',
  startTime: '',
  endTime: '',
  rooms: [FALLBACK_EMPTY_ROOM],
}

const MANUAL_SEARCH_DEBOUNCE_MS = 250

function suggestRoomName(
  existingLabs: string[],
  startIndex: number,
  busyRoomKeys?: ReadonlySet<string>,
): string {
  const normalizedExisting = new Set(existingLabs.map((item) => normalizeRoomKey(item)))
  let roomNumber = 101 + startIndex
  while (
    normalizedExisting.has(normalizeRoomKey(`Phòng ${roomNumber}`)) ||
    busyRoomKeys?.has(normalizeRoomKey(`Phòng ${roomNumber}`))
  ) {
    roomNumber += 1
  }
  return `Phòng ${roomNumber}`
}

function pickAvailableStaff(
  options: readonly ShiftStaffCandidate[],
  usedStaffIds: ReadonlySet<string>,
  busyStaffIds: ReadonlySet<string>,
  forbiddenId: string,
): ShiftStaffCandidate | undefined {
  return options.find(
    (candidate) =>
      !usedStaffIds.has(candidate.userId) &&
      candidate.userId !== forbiddenId &&
      !busyStaffIds.has(candidate.userId),
  )
}

function fillShiftRoomsWithAvailableStaff(
  targetRooms: readonly CreateShiftRoomRow[],
  proctorOptions: readonly ShiftStaffCandidate[],
  examinerOptions: readonly ShiftStaffCandidate[],
  busyProctorIds: ReadonlySet<string>,
  initialExaminerLoads: ReadonlyMap<string, number>,
  manuallyEditedKeys?: ReadonlySet<string>,
): {
  rooms: CreateShiftRoomRow[]
  changed: boolean
  filledSlots: number
  remainingEmptySlots: number
} {
  const usedProctorIds = new Set<string>()
  const examinerLoads = new Map(initialExaminerLoads)
  targetRooms.forEach((room) => {
    if (room.proctorUserId) usedProctorIds.add(room.proctorUserId)
    if (room.examinerUserId) {
      examinerLoads.set(
        room.examinerUserId,
        (examinerLoads.get(room.examinerUserId) ?? 0) + 1,
      )
    }
  })

  let changed = false
  let filledSlots = 0
  let remainingEmptySlots = 0

  const nextRooms = targetRooms.map((room) => {
    let nextProctor = room.proctorUserId
    if (!nextProctor && !manuallyEditedKeys?.has(`${room.id}:proctor`)) {
      const picked = pickAvailableStaff(
        proctorOptions,
        usedProctorIds,
        busyProctorIds,
        room.examinerUserId,
      )
      if (picked) {
        nextProctor = picked.userId
        usedProctorIds.add(picked.userId)
        filledSlots += 1
        changed = true
      } else {
        remainingEmptySlots += 1
      }
    }

    let nextExaminer = room.examinerUserId
    if (!nextExaminer && !manuallyEditedKeys?.has(`${room.id}:examiner`)) {
      const picked = pickRoundRobinExaminer(examinerOptions, examinerLoads, nextProctor)
      if (picked) {
        nextExaminer = picked.userId
        examinerLoads.set(picked.userId, (examinerLoads.get(picked.userId) ?? 0) + 1)
        filledSlots += 1
        changed = true
      } else {
        remainingEmptySlots += 1
      }
    }

    if (nextProctor === room.proctorUserId && nextExaminer === room.examinerUserId) {
      return room
    }
    return {
      ...room,
      proctorUserId: nextProctor,
      examinerUserId: nextExaminer,
    }
  })

  return { rooms: nextRooms, changed, filledSlots, remainingEmptySlots }
}

function buildInlinePrepDeadlineLocal(referenceStart?: string): string {
  const now = new Date()
  let target = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  if (referenceStart) {
    const parsed = new Date(`${referenceStart.slice(0, 10)}T17:00:00`)
    if (!Number.isNaN(parsed.getTime())) {
      const oneDayBefore = new Date(parsed.getTime() - 24 * 60 * 60 * 1000)
      if (oneDayBefore.getTime() > now.getTime() + 60 * 60 * 1000) {
        target = oneDayBefore
      }
    }
  }
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`
}

interface CreateSingleShiftDialogProps {
  open: boolean
  busy: boolean
  isLoading: boolean
  isLoadingOfferings: boolean
  isLoadingLecturers: boolean
  semesters: SemesterOption[]
  offerings: SemesterCourseOffering[]
  selectedSemester: SemesterOption | undefined
  selectedCourse: SemesterCourseOffering | undefined
  selectedEligibleCourse?: SemesterEligibleExamCourse | undefined
  selectedCourseSessions: OfficialExamSession[]
  lockedCourseId?: string
  lockedCourseLabel?: string
  existingShifts?: ExamShift[]
  busySchedules?: BusyScheduleShift[]
  existingAttemptActiveShiftCount?: number
  existingPreparation?: ExamPreparation | null
  proctorOptions: ShiftStaffCandidate[]
  examinerOptions: ShiftStaffCandidate[]
  shiftForm: CreateShiftFormState
  error: string
  offeringsError: string
  lecturersError: string
  candidateFile?: File | null
  candidatePreview?: CandidateImportPreviewResponse | null
  candidateImportBusy?: boolean
  candidateImportError?: string
  onSelectCandidateFile?: (file: File | null) => void
  selectedAttemptSessionId?: string | null
  manualSelectedStudents?: OfficialExamStudentLookup[]
  manualCodesInput?: string
  onToggleManualStudent?: (student: OfficialExamStudentLookup) => void
  onChangeManualCodesInput?: (value: string) => void
  onClearManualCandidates?: () => void
  onRequestPreparation?: (input: {
    requiredSetCount: number
    deadline: string
    notes: string | null
  }) => Promise<void>
  onOpenExistingSession?: (sessionId: string) => void
  onClose: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onSemesterChange: (semesterId: string) => void
  onCourseChange: (courseId: string) => void
  onChangeField: <K extends keyof CreateShiftFormState>(
    key: K,
    value: CreateShiftFormState[K],
  ) => void
}

export function CreateSingleShiftDialog(props: CreateSingleShiftDialogProps) {
  if (!props.open) return null
  return <CreateShiftWizardContent {...props} />
}

const EMPTY_EXISTING_SHIFTS: ExamShift[] = []
const EMPTY_BUSY_SCHEDULES: BusyScheduleShift[] = []
const EMPTY_MANUAL_STUDENTS: OfficialExamStudentLookup[] = []

function CreateShiftWizardContent({
  open,
  busy,
  isLoading,
  isLoadingOfferings,
  isLoadingLecturers,
  semesters,
  offerings,
  selectedSemester,
  selectedCourse,
  selectedEligibleCourse,
  selectedCourseSessions,
  lockedCourseId,
  lockedCourseLabel,
  existingShifts = EMPTY_EXISTING_SHIFTS,
  busySchedules = EMPTY_BUSY_SCHEDULES,
  existingAttemptActiveShiftCount = 0,
  existingPreparation = null,
  proctorOptions,
  examinerOptions,
  shiftForm,
  error,
  offeringsError,
  lecturersError,
  candidateFile = null,
  candidatePreview = null,
  candidateImportBusy = false,
  candidateImportError = '',
  onSelectCandidateFile,
  selectedAttemptSessionId = null,
  manualSelectedStudents = EMPTY_MANUAL_STUDENTS,
  manualCodesInput = '',
  onToggleManualStudent,
  onChangeManualCodesInput,
  onClearManualCandidates,
  onRequestPreparation,
  onOpenExistingSession,
  onClose,
  onSubmit,
  onSemesterChange,
  onCourseChange,
  onChangeField,
}: CreateSingleShiftDialogProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [stepError, setStepError] = useState('')
  const [autoFillNotice, setAutoFillNotice] = useState('')
  const [hasUserCustomizedShifts, setHasUserCustomizedShifts] = useState(false)
  const [inlinePrepOpen, setInlinePrepOpen] = useState(false)
  const [inlinePrepSets, setInlinePrepSets] = useState('')
  const [inlinePrepDeadline, setInlinePrepDeadline] = useState('')
  const [inlinePrepNotes, setInlinePrepNotes] = useState('')
  const [inlinePrepError, setInlinePrepError] = useState('')
  const [inlinePrepBusy, setInlinePrepBusy] = useState(false)
  const [policyExpanded, setPolicyExpanded] = useState(false)
  const [candidateEntryMode, setCandidateEntryMode] = useState<'file' | 'manual'>('file')
  const [manualSearchText, setManualSearchText] = useState('')
  const [debouncedManualSearch, setDebouncedManualSearch] = useState('')
  const [manualLookupResults, setManualLookupResults] = useState<OfficialExamStudentLookup[]>([])
  const [manualLookupLoading, setManualLookupLoading] = useState(false)
  const [manualLookupError, setManualLookupError] = useState('')
  const manualLookupEpochRef = useRef(0)
  const inlinePrepPendingRef = useRef(false)
  const manuallyEditedRoomStaffRef = useRef<Set<string>>(new Set())
  const autoSelectedSemesterRef = useRef<string>(shiftForm.courseId ? shiftForm.semesterId : '')
  const canManualCandidates = Boolean(onToggleManualStudent || onChangeManualCodesInput)
  const canConfigureCandidates = Boolean(onSelectCandidateFile || canManualCandidates)
  const effectiveCandidateEntryMode: 'file' | 'manual' =
    candidateEntryMode === 'manual' && canManualCandidates
      ? 'manual'
      : onSelectCandidateFile
        ? 'file'
        : 'manual'
  const canSearchStudents = typeof officialExamService.searchStudents === 'function'
  const parsedManualCodes = useMemo(() => parseManualStudentCodes(manualCodesInput), [manualCodesInput])
  const selectedManualCodeSet = useMemo(
    () => new Set(manualSelectedStudents.map((s) => (s.studentCode ?? '').trim().toUpperCase())),
    [manualSelectedStudents],
  )
  const extraManualCodes = useMemo(
    () => parsedManualCodes.filter((code) => !selectedManualCodeSet.has(code)),
    [parsedManualCodes, selectedManualCodeSet],
  )
  const manualCandidateCount = manualSelectedStudents.length + extraManualCodes.length
  const hasManualCandidates = !candidateFile && manualCandidateCount > 0
  const isManualBatchTooLarge = manualCandidateCount > MAX_MANUAL_CANDIDATES
  const hasValidCandidateFile = Boolean(
    candidateFile &&
      !candidateImportBusy &&
      candidatePreview?.canCommit &&
      candidatePreview.validCount > 0,
  )
  const hasInvalidCandidateFile = Boolean(
    candidateFile &&
      !candidateImportBusy &&
      (!candidatePreview?.canCommit || candidatePreview.validCount <= 0),
  )
  const existingAttemptHasCandidates = Boolean(
    selectedAttemptSessionId &&
      selectedCourseSessions.some(
        (session) =>
          session.id === selectedAttemptSessionId && (session.candidateCount ?? 0) > 0,
      ),
  )
  const hasValidManualCandidates = manualCandidateCount > 0 && !isManualBatchTooLarge
  const requiresCandidatesInStep1 =
    canConfigureCandidates && (effectiveCandidateEntryMode === 'file' || !existingAttemptHasCandidates)
  const hasRequiredCandidatesForActiveMode =
    !requiresCandidatesInStep1 ||
    (effectiveCandidateEntryMode === 'file' ? hasValidCandidateFile : hasValidManualCandidates)

  useEffect(() => {
    const trimmed = manualSearchText.trim()
    if (trimmed === debouncedManualSearch) return
    const timer = window.setTimeout(
      () => setDebouncedManualSearch(trimmed),
      trimmed === '' ? 0 : MANUAL_SEARCH_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [debouncedManualSearch, manualSearchText])

  useEffect(() => {
    if (!open || step !== 1 || effectiveCandidateEntryMode !== 'manual' || !canManualCandidates || !canSearchStudents || !selectedCourse) {
      return
    }
    const controller = new AbortController()
    const epoch = ++manualLookupEpochRef.current
    const timer = window.setTimeout(() => {
      setManualLookupLoading(true)
      setManualLookupError('')
      void officialExamService
        .searchStudents(
          {
            q: debouncedManualSearch || undefined,
            sessionId: selectedAttemptSessionId || undefined,
            pageSize: 15,
          },
          controller.signal,
        )
        .then((rows) => {
          if (controller.signal.aborted || epoch !== manualLookupEpochRef.current) return
          setManualLookupResults(rows)
        })
        .catch((searchErr) => {
          if (controller.signal.aborted || epoch !== manualLookupEpochRef.current) return
          setManualLookupError(preparationError(searchErr))
        })
        .finally(() => {
          if (!controller.signal.aborted && epoch === manualLookupEpochRef.current) {
            setManualLookupLoading(false)
          }
        })
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      manualLookupEpochRef.current += 1
      setManualLookupLoading(false)
    }
  }, [
    canManualCandidates,
    canSearchStudents,
    debouncedManualSearch,
    effectiveCandidateEntryMode,
    open,
    selectedAttemptSessionId,
    selectedCourse,
    step,
  ])
  const candidateContextKey = `${shiftForm.semesterId}|${shiftForm.courseId}|${shiftForm.examAttemptType}|${candidateFile ? `${candidateFile.name}:${candidateFile.size}:${candidateFile.lastModified}` : ''}`
  const [prevCandidateContextKey, setPrevCandidateContextKey] = useState(candidateContextKey)
  if (prevCandidateContextKey !== candidateContextKey) {
    setPrevCandidateContextKey(candidateContextKey)
    setHasUserCustomizedShifts(false)
    setAutoFillNotice('')
    setInlinePrepOpen(false)
  }
  useEffect(() => {
    manuallyEditedRoomStaffRef.current.clear()
  }, [candidateContextKey])

  const openSemesters = useMemo(
    () => sortSemestersNewestFirst(semesters.filter((semester) => isSemesterOpenForSetup(semester))),
    [semesters],
  )
  const mergedBusyShifts = useMemo(
    () => mergeBusyScheduleSources(existingShifts, busySchedules),
    [busySchedules, existingShifts],
  )
  const existingAttemptShifts = useMemo(
    () =>
      selectedAttemptSessionId
        ? existingShifts.filter((shift) => shift.sessionId === selectedAttemptSessionId)
        : [],
    [existingShifts, selectedAttemptSessionId],
  )
  const existingRoomNames = useMemo(
    () =>
      mergedBusyShifts
        .map((shift) => shift.roomLab)
        .filter((room): room is string => Boolean(room && room.trim())),
    [mergedBusyShifts],
  )

  useEffect(() => {
    if (!open || !shiftForm.semesterId || isLoadingOfferings) return
    if (lockedCourseId) {
      autoSelectedSemesterRef.current = shiftForm.semesterId
      const hasLockedOffering = offerings.some((offering) => offering.courseId === lockedCourseId)
      if (hasLockedOffering && shiftForm.courseId !== lockedCourseId) {
        onCourseChange(lockedCourseId)
      }
      return
    }
    if (shiftForm.courseId) {
      autoSelectedSemesterRef.current = shiftForm.semesterId
      return
    }
    if (offerings.length === 0) return
    if (autoSelectedSemesterRef.current === shiftForm.semesterId) return
    autoSelectedSemesterRef.current = shiftForm.semesterId
    onCourseChange(offerings[0].courseId)
  }, [
    isLoadingOfferings,
    lockedCourseId,
    offerings,
    onCourseChange,
    open,
    shiftForm.courseId,
    shiftForm.semesterId,
  ])

  const candidateFileInputRef = useRef<HTMLInputElement | null>(null)
  const shifts = useMemo(
    () => (shiftForm.shifts.length > 0 ? shiftForm.shifts : [FALLBACK_EMPTY_SHIFT]),
    [shiftForm.shifts],
  )
  const shiftsRef = useRef(shifts)
  useLayoutEffect(() => {
    shiftsRef.current = shifts
  }, [shifts])
  const activeShiftIndex = Math.max(
    0,
    shifts.findIndex((item) => item.id === shiftForm.activeShiftId),
  )
  const activeShift = shifts[activeShiftIndex] ?? shifts[0]
  const rooms = activeShift.rooms.length > 0 ? activeShift.rooms : [FALLBACK_EMPTY_ROOM]
  const roomCount = rooms.length
  const busySchedule = collectBusyScheduleForWindow(
    mergedBusyShifts,
    activeShift.startTime,
    activeShift.endTime,
  )

  useEffect(() => {
    if (!open || isLoadingLecturers) return
    if (proctorOptions.length === 0 && examinerOptions.length === 0) return
    if (shiftForm.shifts.length === 0) return
    if (shiftsRef.current !== shiftForm.shifts) return

    let anyChanged = false
    const nextShifts = shiftForm.shifts.map((shift) => {
      const shiftBusy = collectBusyScheduleForWindow(
        mergedBusyShifts,
        shift.startTime,
        shift.endTime,
      )
      const filled = fillShiftRoomsWithAvailableStaff(
        shift.rooms,
        proctorOptions,
        examinerOptions,
        shiftBusy.busyProctorIds,
        shiftBusy.examinerLoadByUserId,
        manuallyEditedRoomStaffRef.current,
      )
      if (!filled.changed) return shift
      anyChanged = true
      return { ...shift, rooms: filled.rooms }
    })

    if (anyChanged) {
      shiftsRef.current = nextShifts
      onChangeField('shifts', nextShifts)
    }
  }, [
    examinerOptions,
    isLoadingLecturers,
    mergedBusyShifts,
    onChangeField,
    open,
    proctorOptions,
    shiftForm.shifts,
  ])

  const totalShiftsCount = shifts.length
  const totalRoomsAllShifts = shifts.reduce((sum, item) => sum + item.rooms.length, 0)
  const totalSeatsAllShifts = shifts.reduce(
    (sum, item) =>
      sum +
      item.rooms.reduce((roomSum, room) => {
        const parsed = validateShiftCapacityInput(room.maxSeats, {
          defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
        })
        return roomSum + (parsed.value ?? 0)
      }, 0),
    0,
  )

  const analyzeShift = (shift: CreateShiftGroupRow, shiftIndex: number) => {
    const roomValidations = shift.rooms.map((room) =>
      validateShiftCapacityInput(room.maxSeats, {
        defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
      }),
    )
    const seatsTotal = roomValidations.reduce((sum, item) => sum + (item.value ?? 0), 0)
    const seenLabs = new Set<string>()
    const dupLabs = new Set<string>()
    const seenProcs = new Set<string>()
    const dupProcs = new Set<string>()
    const missingItems: string[] = []
    const shiftPrefix = shifts.length > 1 ? `${shift.shiftName.trim() || `Ca ${shiftIndex + 1}`} · ` : ''

    if (!shift.shiftName.trim()) {
      missingItems.push(`${shiftPrefix}tên ca`)
    }
    if (!shift.startTime || !shift.endTime) {
      missingItems.push(`${shiftPrefix}khung giờ`)
    } else {
      const startMs = new Date(shift.startTime).getTime()
      const endMs = new Date(shift.endTime).getTime()
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        missingItems.push(`${shiftPrefix}giờ kết thúc hợp lệ`)
      }
    }

    if (shift.rooms.length === 0) {
      missingItems.push(`${shiftPrefix}ít nhất 1 phòng thi`)
    }

    shift.rooms.forEach((room, idx) => {
      const roomTag = `${shiftPrefix}Phòng ${idx + 1}`
      const normalizedLab = room.roomLab.trim().toLowerCase()
      if (!normalizedLab) missingItems.push(`tên phòng ở ${roomTag}`)
      else if (seenLabs.has(normalizedLab)) dupLabs.add(normalizedLab)
      else seenLabs.add(normalizedLab)

      if (!room.proctorUserId) missingItems.push(`Giám thị ở ${roomTag}`)
      if (!room.examinerUserId) missingItems.push(`Giám khảo ở ${roomTag}`)
      if (room.proctorUserId && room.proctorUserId === room.examinerUserId) {
        missingItems.push(`Giám thị và Giám khảo khác nhau ở ${roomTag}`)
      }
      if (room.proctorUserId) {
        if (seenProcs.has(room.proctorUserId)) dupProcs.add(room.proctorUserId)
        else seenProcs.add(room.proctorUserId)
      }
      if (roomValidations[idx]?.error) missingItems.push(`sức chứa hợp lệ ở ${roomTag}`)
    })

    const hasConflict = dupLabs.size > 0 || dupProcs.size > 0
    return {
      roomValidations,
      seatsTotal,
      duplicateRoomLabs: dupLabs,
      duplicateProctors: dupProcs,
      missingItems,
      hasConflict,
      isComplete: missingItems.length === 0 && !hasConflict,
    }
  }

  const shiftGapConflicts = useMemo(
    () => findShiftGapConflicts(shifts, MIN_SHIFT_GAP_MINUTES),
    [shifts],
  )
  const shiftIdsWithGapConflict = useMemo(() => {
    const ids = new Set<string>()
    shiftGapConflicts.forEach((conflict) => {
      ids.add(conflict.shiftAId)
      ids.add(conflict.shiftBId)
    })
    return ids
  }, [shiftGapConflicts])

  const shiftAnalyses = shifts.map((item, idx) => {
    const base = analyzeShift(item, idx)
    const hasGapConflict = shiftIdsWithGapConflict.has(item.id)
    return {
      ...base,
      hasGapConflict,
      hasConflict: base.hasConflict || hasGapConflict,
      isComplete: base.isComplete && !hasGapConflict,
    }
  })
  const activeAnalysis = shiftAnalyses[activeShiftIndex]
  const roomValidations = activeAnalysis.roomValidations
  const totalSeatsInShift = activeAnalysis.seatsTotal
  const duplicateRoomLabs = activeAnalysis.duplicateRoomLabs
  const duplicateProctors = activeAnalysis.duplicateProctors
  const anyShiftHasConflict = shiftAnalyses.some((item) => item.hasConflict)
  const allMissingItems = shiftAnalyses.flatMap((item) => item.missingItems)

  const activeShiftGapMessages = useMemo(() => {
    const messages = shiftGapConflicts
      .filter((c) => c.shiftAId === activeShift.id || c.shiftBId === activeShift.id)
      .map((c) => {
        const otherLabel = c.shiftAId === activeShift.id ? c.shiftBLabel : c.shiftALabel
        return c.isOverlapping
          ? `Khung giờ đang trùng với ${otherLabel}. Các ca thi phải cách nhau tối thiểu ${MIN_SHIFT_GAP_MINUTES} phút.`
          : `Các ca thi phải cách nhau tối thiểu ${MIN_SHIFT_GAP_MINUTES} phút.`
      })
    return Array.from(new Set(messages))
  }, [activeShift.id, shiftGapConflicts])

  const resolveLatestActiveShift = (currentShifts: CreateShiftGroupRow[]) => {
    const idx = Math.max(
      0,
      currentShifts.findIndex((item) => item.id === shiftForm.activeShiftId),
    )
    const targetShift = currentShifts[idx] ?? currentShifts[0]
    const targetRooms = targetShift.rooms.length > 0 ? targetShift.rooms : [FALLBACK_EMPTY_ROOM]
    return { targetShift, targetRooms }
  }

  const updateShifts = (updater: (current: CreateShiftGroupRow[]) => CreateShiftGroupRow[]) => {
    const nextShifts = updater(shiftsRef.current)
    shiftsRef.current = nextShifts
    setHasUserCustomizedShifts(true)
    setStepError('')
    setAutoFillNotice('')
    onChangeField('shifts', nextShifts)
  }

  const updateActiveShiftTimes = (nextStartTime: string, nextEndTime: string) => {
    updateShifts((current) => {
      const next = current.map((item) =>
        item.id === activeShift.id
          ? { ...item, startTime: nextStartTime, endTime: nextEndTime }
          : item,
      )
      for (let i = activeShiftIndex; i < next.length - 1; i += 1) {
        const prev = next[i]
        const following = next[i + 1]
        if (!following.startTime && !following.endTime && prev.startTime && prev.endTime) {
          const suggested = suggestNextShiftTimes(prev.startTime, prev.endTime)
          if (suggested.startTime && suggested.endTime) {
            next[i + 1] = {
              ...following,
              startTime: suggested.startTime,
              endTime: suggested.endTime,
            }
          }
        }
      }
      return next
    })
  }

  const updateActiveShiftField = <K extends 'shiftName' | 'startTime' | 'endTime'>(
    field: K,
    value: string,
  ) => {
    updateShifts((current) => {
      const next = current.map((item) =>
        item.id === activeShift.id ? { ...item, [field]: value } : item,
      )
      if (field === 'startTime' || field === 'endTime') {
        for (let i = activeShiftIndex; i < next.length - 1; i += 1) {
          const prev = next[i]
          const following = next[i + 1]
          if (!following.startTime && !following.endTime && prev.startTime && prev.endTime) {
            const suggested = suggestNextShiftTimes(prev.startTime, prev.endTime)
            if (suggested.startTime && suggested.endTime) {
              next[i + 1] = {
                ...following,
                startTime: suggested.startTime,
                endTime: suggested.endTime,
              }
            }
          }
        }
      }
      return next
    })
  }

  const updateRoomField = <K extends keyof Omit<CreateShiftRoomRow, 'id'>>(
    roomId: string,
    field: K,
    value: CreateShiftRoomRow[K],
  ) => {
    if (field === 'proctorUserId') {
      manuallyEditedRoomStaffRef.current.add(`${roomId}:proctor`)
    } else if (field === 'examinerUserId') {
      manuallyEditedRoomStaffRef.current.add(`${roomId}:examiner`)
    }
    updateShifts((current) =>
      current.map((item) =>
        item.id === activeShift.id
          ? {
              ...item,
              rooms: item.rooms.map((room) =>
                room.id === roomId ? { ...room, [field]: value } : room,
              ),
            }
          : item,
      ),
    )
  }

  const addRoomRow = () => {
    const currentShifts = shiftsRef.current
    const { targetShift, targetRooms } = resolveLatestActiveShift(currentShifts)
    const targetBusy = collectBusyScheduleForWindow(
      mergedBusyShifts,
      targetShift.startTime,
      targetShift.endTime,
    )
    const fallbackSeats = targetRooms[targetRooms.length - 1]?.maxSeats || String(DEFAULT_SHIFT_CAPACITY)
    const suggestedName = suggestRoomName(
      targetRooms.map((item) => item.roomLab),
      targetRooms.length,
      targetBusy.busyRoomKeys,
    )
    const usedProctorIds = new Set<string>()
    const examinerLoads = new Map(targetBusy.examinerLoadByUserId)
    targetRooms.forEach((room) => {
      if (room.proctorUserId) usedProctorIds.add(room.proctorUserId)
      if (room.examinerUserId) {
        examinerLoads.set(
          room.examinerUserId,
          (examinerLoads.get(room.examinerUserId) ?? 0) + 1,
        )
      }
    })
    const pickedProctor = pickAvailableStaff(
      proctorOptions,
      usedProctorIds,
      targetBusy.busyProctorIds,
      '',
    )
    const pickedExaminer = pickRoundRobinExaminer(
      examinerOptions,
      examinerLoads,
      pickedProctor?.userId ?? '',
    )
    updateShifts((current) =>
      current.map((item) =>
        item.id === targetShift.id
          ? {
              ...item,
              rooms: [
                ...item.rooms,
                createShiftRoomRow({
                  roomLab: suggestedName,
                  maxSeats: fallbackSeats,
                  proctorUserId: pickedProctor?.userId ?? '',
                  examinerUserId: pickedExaminer?.userId ?? '',
                }),
              ],
            }
          : item,
      ),
    )
  }

  const removeRoomRow = (roomId: string) => {
    const { targetShift, targetRooms } = resolveLatestActiveShift(shiftsRef.current)
    if (targetRooms.length <= 1) return
    updateShifts((current) =>
      current.map((item) =>
        item.id === targetShift.id
          ? { ...item, rooms: item.rooms.filter((room) => room.id !== roomId) }
          : item,
      ),
    )
  }

  const autoFillActiveShiftStaff = () => {
    const currentShifts = shiftsRef.current
    const { targetShift, targetRooms } = resolveLatestActiveShift(currentShifts)
    const targetBusy = collectBusyScheduleForWindow(
      mergedBusyShifts,
      targetShift.startTime,
      targetShift.endTime,
    )
    const usedRoomLabs = targetRooms
      .map((item) => item.roomLab.trim())
      .filter((name) => name.length > 0)

    const roomsWithLabs = targetRooms.map((room, idx) => {
      if (room.roomLab.trim()) return room
      const nextLab = suggestRoomName(usedRoomLabs, idx, targetBusy.busyRoomKeys)
      usedRoomLabs.push(nextLab)
      return { ...room, roomLab: nextLab }
    })

    const { rooms: nextRooms, filledSlots, remainingEmptySlots } =
      fillShiftRoomsWithAvailableStaff(
        roomsWithLabs,
        proctorOptions,
        examinerOptions,
        targetBusy.busyProctorIds,
        targetBusy.examinerLoadByUserId,
      )

    const nextShifts = currentShifts.map((item) =>
      item.id === targetShift.id ? { ...item, rooms: nextRooms } : item,
    )
    shiftsRef.current = nextShifts
    setHasUserCustomizedShifts(true)
    setStepError('')
    onChangeField('shifts', nextShifts)

    if (remainingEmptySlots > 0) {
      setAutoFillNotice(
        filledSlots > 0
          ? `Đã tự điền ${filledSlots} vị trí. Còn ${remainingEmptySlots} vị trí chưa đủ nhân sự khả dụng không trùng nhau — bạn có thể chọn thủ công.`
          : `Còn ${remainingEmptySlots} vị trí chưa đủ nhân sự khả dụng không trùng nhau — bạn có thể chọn thủ công.`,
      )
    } else if (filledSlots > 0) {
      setAutoFillNotice('')
      toast.success('Đã tự điền đầy đủ Giám thị và Giám khảo không trùng nhau cho ca hiện tại.')
    } else {
      setAutoFillNotice('')
      toast.info('Tất cả các phòng trong ca hiện tại đã có Giám thị và Giám khảo.')
    }
  }

  const addShiftTab = () => {
    const currentShifts = shiftsRef.current
    setHasUserCustomizedShifts(true)
    setStepError('')
    setAutoFillNotice('')
    const lastShift = currentShifts[currentShifts.length - 1]
    const suggestedTimes = lastShift
      ? suggestNextShiftTimes(lastShift.startTime, lastShift.endTime)
      : { startTime: '', endTime: '' }
    const tabBusy = collectBusyScheduleForWindow(
      mergedBusyShifts,
      suggestedTimes.startTime,
      suggestedTimes.endTime,
    )
    const initialRoom = createShiftRoomRow({
      roomLab: suggestRoomName([], 0, tabBusy.busyRoomKeys),
    })
    const filled = fillShiftRoomsWithAvailableStaff(
      [initialRoom],
      proctorOptions,
      examinerOptions,
      tabBusy.busyProctorIds,
      tabBusy.examinerLoadByUserId,
    )
    const nextShiftName = suggestNextShiftGroupName(
      existingAttemptShifts,
      currentShifts.map((item) => item.shiftName),
    )
    const newShift = createShiftGroupRow({
      shiftName: nextShiftName,
      startTime: suggestedTimes.startTime,
      endTime: suggestedTimes.endTime,
      rooms: filled.rooms,
    })
    const nextShifts = [...currentShifts, newShift]
    shiftsRef.current = nextShifts
    onChangeField('shifts', nextShifts)
    onChangeField('activeShiftId', newShift.id)
  }

  const splitOverflowRoomsToNextShift = () => {
    const currentShifts = shiftsRef.current
    const { targetShift, targetRooms } = resolveLatestActiveShift(currentShifts)
    if (targetRooms.length <= RECOMMENDED_MAX_ROOMS_PER_SHIFT) return
    const keptRooms = targetRooms.slice(0, RECOMMENDED_MAX_ROOMS_PER_SHIFT)
    const overflowRooms = targetRooms.slice(RECOMMENDED_MAX_ROOMS_PER_SHIFT)

    const updatedCurrent = currentShifts.map((item) =>
      item.id === targetShift.id ? { ...item, rooms: keptRooms } : item,
    )
    const existingNames = updatedCurrent.map((item) => item.shiftName)
    let anchorShift = updatedCurrent[updatedCurrent.length - 1] ?? targetShift
    const createdGroups: CreateShiftGroupRow[] = []

    for (let offset = 0; offset < overflowRooms.length; offset += RECOMMENDED_MAX_ROOMS_PER_SHIFT) {
      const chunk = overflowRooms.slice(offset, offset + RECOMMENDED_MAX_ROOMS_PER_SHIFT)
      const nextTimes = suggestNextShiftTimes(anchorShift.startTime, anchorShift.endTime)
      const nextName = suggestNextShiftGroupName(existingAttemptShifts, existingNames)
      existingNames.push(nextName)
      const nextGroup = createShiftGroupRow({
        shiftName: nextName,
        startTime: nextTimes.startTime,
        endTime: nextTimes.endTime,
        rooms: chunk,
      })
      createdGroups.push(nextGroup)
      anchorShift = nextGroup
    }

    const nextShifts = [...updatedCurrent, ...createdGroups]
    shiftsRef.current = nextShifts
    setHasUserCustomizedShifts(true)
    setStepError('')
    setAutoFillNotice(
      `Đã tách ${overflowRooms.length} phòng vượt ngưỡng sang ${createdGroups.map((g) => g.shiftName).join(', ')} (tự nối giờ +${DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES} phút).`,
    )
    onChangeField('shifts', nextShifts)
    if (createdGroups[0]) {
      onChangeField('activeShiftId', createdGroups[0].id)
    }
  }

  const removeShiftTab = (shiftId: string) => {
    const currentShifts = shiftsRef.current
    if (currentShifts.length <= 1) return
    setHasUserCustomizedShifts(true)
    setStepError('')
    setAutoFillNotice('')
    const nextShifts = currentShifts.filter((item) => item.id !== shiftId)
    shiftsRef.current = nextShifts
    onChangeField('shifts', nextShifts)
    if (activeShift.id === shiftId) {
      onChangeField('activeShiftId', nextShifts[0].id)
    }
  }

  const copyFromFirstShift = () => {
    const firstShift = shifts[0]
    if (!firstShift || firstShift.id === activeShift.id) return
    updateShifts((current) =>
      current.map((item) => {
        if (item.id !== activeShift.id) return item
        const nextRooms = item.rooms.map((room, idx) => {
          const source = firstShift.rooms[idx]
          if (!source) return room
          return {
            ...room,
            roomLab: source.roomLab,
            proctorUserId: source.proctorUserId,
            examinerUserId: source.examinerUserId,
          }
        })
        return { ...item, rooms: nextRooms }
      }),
    )
  }

  const isCandidateFileBlocking =
    candidateImportBusy ||
    (Boolean(candidateFile) && (!candidatePreview?.canCommit || candidatePreview.validCount <= 0))

  const applyAllRecommendedShifts = (
    rec: ShiftRoomRecommendation,
    options: { goToStep2?: boolean } = {},
  ) => {
    if (isExistingAttemptLockedOutside) return
    if (isCandidateFileBlocking) {
      setStepError(
        candidateImportBusy
          ? 'Đang đọc tệp danh sách thí sinh, vui lòng đợi trong giây lát.'
          : candidateImportError ||
              'Tệp danh sách thí sinh có dòng lỗi hoặc chưa hợp lệ. Hãy kiểm tra lại hoặc gỡ tệp trước khi áp dụng.',
      )
      return
    }
    if (rec.shifts.length === 0) return
    setHasUserCustomizedShifts(true)
    setStepError('')
    setAutoFillNotice('')
    const expandedCapacities: number[][] = []
    for (const item of rec.shifts) {
      for (let copy = 0; copy < item.shiftCount; copy += 1) {
        expandedCapacities.push([...item.roomCapacities])
      }
    }
    const defaultWindow =
      existingAttemptShifts.length > 0
        ? suggestNextShiftWindowFromExisting(existingAttemptShifts, 60, selectedSemester)
        : getDefaultShiftWindow(selectedSemester)
    const baseStart = shifts[0]?.startTime || defaultWindow.startTime
    const baseEnd = shifts[0]?.endTime || defaultWindow.endTime
    let prevStart = baseStart
    let prevEnd = baseEnd
    const plannedNames: string[] = []

    const nextShifts: CreateShiftGroupRow[] = expandedCapacities.map((capacities, idx) => {
      const existingShift = shifts[idx]
      let startTime = existingShift?.startTime || ''
      let endTime = existingShift?.endTime || ''
      if (idx === 0) {
        startTime = startTime || baseStart
        endTime = endTime || baseEnd
      } else if (!startTime && !endTime && prevStart && prevEnd) {
        const suggested = suggestNextShiftTimes(prevStart, prevEnd)
        startTime = suggested.startTime
        endTime = suggested.endTime
      }
      prevStart = startTime
      prevEnd = endTime

      const shiftBusy = collectBusyScheduleForWindow(mergedBusyShifts, startTime, endTime)
      const usedNames: string[] = []
      const draftRooms = capacities.map((cap, roomIdx) => {
        const existingRoom = existingShift?.rooms[roomIdx]
        const roomLab = existingRoom?.roomLab.trim()
          ? existingRoom.roomLab
          : suggestRoomName(usedNames, roomIdx, shiftBusy.busyRoomKeys)
        usedNames.push(roomLab)
        return existingRoom
          ? { ...existingRoom, roomLab, maxSeats: String(cap) }
          : createShiftRoomRow({ roomLab, maxSeats: String(cap) })
      })
      const { rooms: populatedRooms } = fillShiftRoomsWithAvailableStaff(
        draftRooms,
        proctorOptions,
        examinerOptions,
        shiftBusy.busyProctorIds,
        shiftBusy.examinerLoadByUserId,
        manuallyEditedRoomStaffRef.current,
      )
      const shiftName =
        existingAttemptShifts.length > 0
          ? suggestNextShiftGroupName(existingAttemptShifts, plannedNames)
          : `Ca ${idx + 1}`
      plannedNames.push(shiftName)
      return createShiftGroupRow({
        shiftName,
        startTime,
        endTime,
        rooms: populatedRooms,
      })
    })

    onChangeField('shifts', nextShifts)
    onChangeField('activeShiftId', nextShifts[0].id)
    if (options.goToStep2) {
      setStep(2)
    }
  }

  const effectiveStudentCount = (() => {
    if (candidatePreview && candidatePreview.validCount > 0) {
      return candidatePreview.validCount
    }
    if (hasManualCandidates) {
      return manualCandidateCount
    }
    if (shiftForm.examAttemptType === 'RE') {
      return selectedEligibleCourse?.reSession?.candidateCount ?? 0
    }
    return selectedEligibleCourse?.eligibleStudentCount ?? 0
  })()

  const effectiveSeatsForAutoAllocate = shifts.reduce(
    (sum, item) =>
      sum +
      item.rooms.reduce((roomSum, room) => {
        const parsed = validateShiftCapacityInput(room.maxSeats, {
          defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
        })
        return roomSum + (parsed.value ?? 0)
      }, 0),
    0,
  )

  const recommendation = buildShiftRoomRecommendation(effectiveStudentCount)
  const sameAttemptSessions = selectedCourseSessions.filter(
    (session) => (session.examAttemptType ?? 'FE') === shiftForm.examAttemptType,
  )
  const matchingAttemptSession =
    sameAttemptSessions.find((session) => (session.status ?? '').trim().toLowerCase() === 'scheduled') ??
    sameAttemptSessions[0]
  const mode = matchingAttemptSession?.examDistributionMode ?? selectedEligibleCourse?.examDistributionMode
  const plannedRoomsForSetCalc =
    step === 1 && !hasUserCustomizedShifts
      ? []
      : shifts.flatMap((shift) =>
          shift.rooms.map((room) => ({
            startTime: shift.startTime,
            endTime: shift.endTime,
            maxSeats: validateShiftCapacityInput(room.maxSeats, {
              defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
            }).value,
          })),
        )
  const requiredSetsNeeded = computeDefaultRequiredExamSets({
    mode,
    eligibleStudentCount: effectiveStudentCount,
    shifts: plannedRoomsForSetCalc,
  })
  const handedOverSetCount = matchingAttemptSession?.handedOverSetCount ?? selectedEligibleCourse?.handedOverExamSetCount ?? 0
  const hasInsufficientExamSets =
    Boolean(selectedCourse && selectedEligibleCourse) && handedOverSetCount < requiredSetsNeeded

  const canRequestInlinePreparation = Boolean(selectedSemester && selectedCourse)
  const q7GateGuidance = 'Vui lòng chọn học kỳ và môn thi trước khi gửi yêu cầu chuẩn bị đề.'

  const openInlinePrepDialog = () => {
    if (!canRequestInlinePreparation) return
    setInlinePrepSets(String(requiredSetsNeeded))
    setInlinePrepDeadline(
      buildInlinePrepDeadlineLocal(shifts[0]?.startTime || selectedSemester?.startDate),
    )
    setInlinePrepNotes('')
    setInlinePrepError('')
    setInlinePrepOpen(true)
  }

  const handleInlinePrepSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!onRequestPreparation || inlinePrepPendingRef.current) return
    if (!canRequestInlinePreparation) {
      setInlinePrepError(q7GateGuidance)
      return
    }
    const parsedCount = Number(inlinePrepSets)
    const parsedDeadline = new Date(inlinePrepDeadline)
    const trimmedNotes = inlinePrepNotes.trim()

    if (!Number.isInteger(parsedCount) || parsedCount < MIN_REQUIRED_EXAM_SETS) {
      setInlinePrepError('Số bộ đề cần chuẩn bị phải là số nguyên dương.')
      return
    }
    if (
      !inlinePrepDeadline ||
      Number.isNaN(parsedDeadline.getTime()) ||
      parsedDeadline.getTime() <= Date.now()
    ) {
      setInlinePrepError('Hạn bàn giao bộ đề phải nằm ở thời điểm tương lai.')
      return
    }
    if (trimmedNotes.length > 2000) {
      setInlinePrepError('Ghi chú không được vượt quá 2000 ký tự.')
      return
    }

    inlinePrepPendingRef.current = true
    setInlinePrepBusy(true)
    setInlinePrepError('')
    try {
      await onRequestPreparation({
        requiredSetCount: parsedCount,
        deadline: parsedDeadline.toISOString(),
        notes: trimmedNotes || null,
      })
      setInlinePrepOpen(false)
    } catch (requestFailure) {
      setInlinePrepError(preparationError(requestFailure))
    } finally {
      inlinePrepPendingRef.current = false
      setInlinePrepBusy(false)
    }
  }

  const resolveStaffName = (userId: string, pool: ShiftStaffCandidate[]) => {
    if (!userId) return 'Chưa chọn'
    const matched = pool.find((item) => item.userId === userId)
    return matched ? matched.fullName : 'Nhân sự đã chọn'
  }

  const attemptLabel = formatAttemptTypeLabel(shiftForm.examAttemptType)
  const matchingScheduledSession = sameAttemptSessions.find(
    (session) => (session.status ?? '').trim().toLowerCase() === 'scheduled',
  )
  const existingAttemptRoomCount = Math.max(
    existingAttemptActiveShiftCount,
    matchingAttemptSession?.activeShiftCount ?? 0,
  )
  const existingAttemptCandidateCount = matchingAttemptSession?.candidateCount ?? 0
  // Khảo thí được phép tạo nhiều đợt thi cho cùng 1 môn trong học kỳ, không khóa theo giới hạn 2 đợt FE/RE.
  const isExistingAttemptLockedOutside = false
  const alternateAttemptType: 'FE' | 'RE' = shiftForm.examAttemptType === 'RE' ? 'FE' : 'RE'
  const alternateAttemptAlreadyExists = selectedCourseSessions.some(
    (session) => (session.examAttemptType ?? 'FE') === alternateAttemptType,
  )
  const willMergeIntoExistingDateSession = false

  const goFromStep1ToStep2 = () => {
    setStepError('')
    if (isLoadingOfferings) {
      setStepError('Đang tải danh sách môn trong học kỳ, vui lòng đợi trong giây lát.')
      return
    }
    if (!selectedSemester || !selectedCourse) {
      setStepError('Vui lòng chọn học kỳ và môn thi trước khi tiếp tục.')
      return
    }
    if (isExistingAttemptLockedOutside && matchingAttemptSession) {
      setStepError(
        `Môn ${selectedCourse.courseCode} đã mở đợt ${attemptLabel} trong học kỳ này. Vui lòng vào chi tiết đợt ${attemptLabel} để thêm ca thi mới hoặc chuyển sang ${formatAttemptTypeLabel(alternateAttemptType)}.`,
      )
      return
    }
    if (canConfigureCandidates) {
      if (effectiveCandidateEntryMode === 'file') {
        if (!candidateFile) {
          if (requiresCandidatesInStep1) {
            setStepError(
              canManualCandidates
                ? 'Vui lòng tải lên tệp Excel/CSV danh sách thí sinh hợp lệ hoặc chuyển sang tab Thêm thủ công trước khi tiếp tục.'
                : 'Vui lòng tải lên tệp Excel/CSV danh sách thí sinh hợp lệ trước khi tiếp tục.',
            )
            return
          }
        } else if (candidateImportBusy) {
          setStepError('Đang đọc tệp danh sách thí sinh, vui lòng đợi trong giây lát.')
          return
        } else if (!candidatePreview || !candidatePreview.canCommit || candidatePreview.validCount <= 0) {
          setStepError(
            candidateImportError ||
              'Tệp danh sách thí sinh có dòng lỗi hoặc chưa hợp lệ. Hãy kiểm tra lại hoặc gỡ tệp.',
          )
          return
        }
      } else {
        if (manualCandidateCount <= 0 && requiresCandidatesInStep1) {
          setStepError(
            'Vui lòng thêm ít nhất 1 thí sinh (chọn từ danh sách hoặc nhập MSSV) trước khi tiếp tục.',
          )
          return
        }
        if (isManualBatchTooLarge) {
          setStepError(
            `Mỗi lần thêm thủ công tối đa ${MAX_MANUAL_CANDIDATES} thí sinh. Với danh sách lớn hơn, hãy chuyển sang tệp Excel/CSV.`,
          )
          return
        }
      }
    }
    if (!hasUserCustomizedShifts && recommendation.recommendedShifts > 0) {
      applyAllRecommendedShifts(recommendation, { goToStep2: true })
      return
    }
    setStep(2)
  }

  const activeBlueprintDurationMinutes = useMemo(() => {
    if (
      typeof existingPreparation?.blueprintDurationMinutes === 'number' &&
      existingPreparation.blueprintDurationMinutes > 0
    ) {
      return existingPreparation.blueprintDurationMinutes
    }
    const targetAttempt = (shiftForm.examAttemptType ?? 'FE').trim().toUpperCase()
    const matchedSession = selectedCourseSessions.find(
      (s) =>
        (selectedAttemptSessionId && s.id === selectedAttemptSessionId) ||
        (!selectedAttemptSessionId && (s.examAttemptType ?? 'FE').trim().toUpperCase() === targetAttempt),
    )
    if (
      typeof matchedSession?.blueprintDurationMinutes === 'number' &&
      matchedSession.blueprintDurationMinutes > 0
    ) {
      return matchedSession.blueprintDurationMinutes
    }
    if (
      typeof selectedEligibleCourse?.activeExamStructureDurationMinutes === 'number' &&
      selectedEligibleCourse.activeExamStructureDurationMinutes > 0
    ) {
      return selectedEligibleCourse.activeExamStructureDurationMinutes
    }
    return null
  }, [
    existingPreparation?.blueprintDurationMinutes,
    selectedAttemptSessionId,
    selectedCourseSessions,
    selectedEligibleCourse?.activeExamStructureDurationMinutes,
    shiftForm.examAttemptType,
  ])
  const requiredBlueprintDurationMinutes =
    existingPreparation?.examStructureId || matchingAttemptSession?.examStructureId || handedOverSetCount > 0
      ? activeBlueprintDurationMinutes
      : null

  const goFromStep2ToStep3 = () => {
    setStepError('')
    for (let sIdx = 0; sIdx < shifts.length; sIdx += 1) {
      const group = shifts[sIdx]
      const groupLabel = group.shiftName.trim() || `Ca ${sIdx + 1}`
      const prefix = shifts.length > 1 ? `${groupLabel}: ` : ''

      if (!group.shiftName.trim()) {
        onChangeField('activeShiftId', group.id)
        setStepError(`${prefix}Vui lòng nhập tên ca thi.`)
        return
      }
      const startMs = group.startTime ? new Date(group.startTime).getTime() : Number.NaN
      const endMs = group.endTime ? new Date(group.endTime).getTime() : Number.NaN
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        onChangeField('activeShiftId', group.id)
        setStepError(`${prefix}Giờ kết thúc phải sau giờ bắt đầu.`)
        return
      }
      const shiftDurationMinutes = Math.floor((endMs - startMs) / 60_000)
      if (shiftDurationMinutes < 45) {
        onChangeField('activeShiftId', group.id)
        setStepError(
          `${prefix}Độ dài ca thi (${shiftDurationMinutes} phút) phải tối thiểu 45 phút.`,
        )
        return
      }
      const blueprintDurationError = getBlueprintDurationError(
        group.startTime,
        group.endTime,
        requiredBlueprintDurationMinutes,
      )
      if (blueprintDurationError) {
        onChangeField('activeShiftId', group.id)
        setStepError(`${prefix}${blueprintDurationError}`)
        return
      }
      if (selectedSemester) {
        const semesterCheck = isShiftWindowInsideSemester(
          group.startTime,
          group.endTime,
          selectedSemester,
        )
        if (!semesterCheck.valid) {
          onChangeField('activeShiftId', group.id)
          setStepError(
            semesterCheck.reason === 'end'
              ? `${prefix}Ngày kết thúc ca phải nằm trong thời gian của học kỳ đã chọn.`
              : `${prefix}Ngày bắt đầu ca phải nằm trong thời gian của học kỳ đã chọn.`,
          )
          return
        }
      }

      if (group.rooms.length === 0) {
        onChangeField('activeShiftId', group.id)
        setStepError(`${prefix}Cần ít nhất 1 phòng thi trong ca.`)
        return
      }

      const priorDraftBusySources: BusyScheduleSourceShift[] = []
      for (let prevIdx = 0; prevIdx < sIdx; prevIdx += 1) {
        const prevGroup = shifts[prevIdx]
        const prevLabel = prevGroup.shiftName.trim() || `Ca ${prevIdx + 1}`
        prevGroup.rooms.forEach((prevRoom) => {
          priorDraftBusySources.push({
            id: `draft-${prevGroup.id}-${prevRoom.id}`,
            status: 'scheduled',
            shiftName: prevLabel,
            roomLab: prevRoom.roomLab.trim(),
            startTime: prevGroup.startTime,
            endTime: prevGroup.endTime,
            proctorUserId: prevRoom.proctorUserId || null,
            examinerUserId: prevRoom.examinerUserId || null,
          })
        })
      }
      const groupBusy = collectBusyScheduleForWindow(
        [...mergedBusyShifts, ...priorDraftBusySources],
        group.startTime,
        group.endTime,
      )

      const seenLabs = new Set<string>()
      const seenProctors = new Set<string>()
      for (let rIdx = 0; rIdx < group.rooms.length; rIdx += 1) {
        const room = group.rooms[rIdx]
        const roomLabel = `${prefix}Phòng ${rIdx + 1}`
        const trimmedLab = room.roomLab.trim()
        if (!trimmedLab) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${roomLabel}: vui lòng nhập tên phòng thi.`)
          return
        }
        const labKey = trimmedLab.toLowerCase()
        if (seenLabs.has(labKey)) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${prefix}Phòng "${trimmedLab}" bị trùng trong cùng ca thi.`)
          return
        }
        seenLabs.add(labKey)

        const busyRoomLabel = groupBusy.busyRoomLabels.get(normalizeRoomKey(trimmedLab))
        if (busyRoomLabel) {
          onChangeField('activeShiftId', group.id)
          setStepError(
            `${roomLabel}: Phòng "${trimmedLab}" đang trùng hoặc chưa đủ 15 phút chuyển ca với ${busyRoomLabel}.`,
          )
          return
        }

        const capCheck = validateShiftCapacityInput(room.maxSeats, {
          defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
        })
        if (capCheck.error || capCheck.value === null) {
          onChangeField('activeShiftId', group.id)
          setStepError(capCheck.error || `${roomLabel}: sức chứa không hợp lệ.`)
          return
        }

        if (!room.proctorUserId || !room.examinerUserId) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${roomLabel}: vui lòng chọn đủ Giám thị và Giám khảo.`)
          return
        }
        if (room.proctorUserId === room.examinerUserId) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${roomLabel}: Giám thị và Giám khảo phải là hai người khác nhau.`)
          return
        }
        if (seenProctors.has(room.proctorUserId)) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${roomLabel}: Giám thị này đã được phân công coi phòng khác trong cùng ca.`)
          return
        }
        const busyProctorLabel = groupBusy.busyProctorLabels.get(room.proctorUserId)
        if (busyProctorLabel) {
          onChangeField('activeShiftId', group.id)
          setStepError(
            `${roomLabel}: Giám thị đang bận hoặc chưa đủ 15 phút chuyển ca (${busyProctorLabel}).`,
          )
          return
        }
        seenProctors.add(room.proctorUserId)
      }
    }

    if (shiftGapConflicts.length > 0) {
      const firstConflict = shiftGapConflicts[0]
      onChangeField('activeShiftId', firstConflict.shiftBId)
      setStepError(
        firstConflict.isOverlapping
          ? `${firstConflict.shiftBLabel} đang trùng khung giờ với ${firstConflict.shiftALabel}. Các ca thi phải cách nhau tối thiểu ${MIN_SHIFT_GAP_MINUTES} phút.`
          : `Các ca thi phải cách nhau tối thiểu ${MIN_SHIFT_GAP_MINUTES} phút.`,
      )
      return
    }

    if (
      candidateFile &&
      candidatePreview?.canCommit &&
      effectiveSeatsForAutoAllocate < candidatePreview.validCount
    ) {
      setStepError(
        `Tổng sức chứa (${effectiveSeatsForAutoAllocate} ghế) chưa đủ cho ${candidatePreview.validCount} thí sinh trong tệp Excel. Hãy thêm phòng hoặc tăng sức chứa (tối đa 40 ghế/phòng).`,
      )
      return
    }
    if (hasManualCandidates && effectiveSeatsForAutoAllocate < manualCandidateCount) {
      setStepError(
        `Tổng sức chứa (${effectiveSeatsForAutoAllocate} ghế) chưa đủ cho ${manualCandidateCount} thí sinh đã chọn thủ công. Hãy thêm phòng hoặc tăng sức chứa (tối đa 40 ghế/phòng).`,
      )
      return
    }

    setStep(3)
  }

  const handleWizardSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (step === 1) {
      event.preventDefault()
      goFromStep1ToStep2()
      return
    }
    if (step === 2) {
      event.preventDefault()
      goFromStep2ToStep3()
      return
    }
    if (!hasRequiredCandidatesForActiveMode) {
      event.preventDefault()
      setStep(1)
      goFromStep1ToStep2()
      return
    }
    onSubmit(event)
  }

  const attemptCode = shiftForm.examAttemptType === 'RE' ? 'RE' : 'FE'
  const isCreatingNewAttempt = !selectedAttemptSessionId
  const plannedShiftCount = Math.max(1, totalShiftsCount)
  const submitLabel = busy
    ? isCreatingNewAttempt
      ? 'Đang mở đợt thi…'
      : 'Đang thêm ca…'
    : !selectedCourse
      ? 'Chọn môn để thiết lập ca/phòng'
      : isCreatingNewAttempt
        ? `Mở đợt thi ${attemptCode} và tạo ${plannedShiftCount} ca`
        : `Thêm ${plannedShiftCount} ca vào đợt thi`

  const combinedError = stepError || error

  const wizardSteps: Array<{ id: 1 | 2 | 3; label: string }> = [
    { id: 1, label: lockedCourseId ? 'Đợt thi & Thí sinh' : 'Chọn môn & Thí sinh' },
    { id: 2, label: 'Lịch ca & Phòng thi' },
    { id: 3, label: isCreatingNewAttempt ? 'Xác nhận & Mở đợt' : 'Xác nhận & Thêm ca' },
  ]

  const step1Missing: string[] = []
  if (!selectedSemester) step1Missing.push('Học kỳ')
  if (!selectedCourse && !lockedCourseId) step1Missing.push('Môn thi')
  if (requiresCandidatesInStep1) {
    if (effectiveCandidateEntryMode === 'file') {
      if (!candidateFile) {
        step1Missing.push('tệp Excel/CSV danh sách thí sinh')
      } else if (
        !candidateImportBusy &&
        (!candidatePreview?.canCommit || candidatePreview.validCount <= 0)
      ) {
        step1Missing.push('tệp danh sách thí sinh hợp lệ')
      }
    } else if (manualCandidateCount <= 0) {
      step1Missing.push('ít nhất 1 thí sinh thủ công')
    } else if (isManualBatchTooLarge) {
      step1Missing.push(`danh sách thí sinh thủ công tối đa ${MAX_MANUAL_CANDIDATES} SV`)
    }
  }

  const targetAutoAllocateCount =
    candidateFile && candidatePreview?.canCommit
      ? candidatePreview.validCount
      : hasManualCandidates
        ? manualCandidateCount
        : 0
  const seatShortfallForFile =
    targetAutoAllocateCount > 0 && effectiveSeatsForAutoAllocate < targetAutoAllocateCount
  const showRecommendation =
    step === 1 && !hasUserCustomizedShifts && !isCandidateFileBlocking && targetAutoAllocateCount > 0
  const summarySeats = showRecommendation
    ? recommendation.shifts.reduce(
        (total, shift) =>
          total + shift.shiftCount * shift.roomCapacities.reduce((sum, seats) => sum + seats, 0),
        0,
      )
    : totalSeatsAllShifts

  const readinessBanner = (() => {
    if (step === 1) {
      if (isExistingAttemptLockedOutside && selectedCourse) {
        return {
          tone: 'amber' as const,
          text: `Môn ${selectedCourse.courseCode} đã có đợt ${attemptLabel}. Vui lòng mở chi tiết đợt ${attemptLabel} để thêm ca thi mới hoặc chọn sang ${formatAttemptTypeLabel(alternateAttemptType)}.`,
        }
      }
      if (step1Missing.length > 0) {
        return {
          tone: 'amber' as const,
          text: `Bước 1/3 · Còn thiếu: ${step1Missing.join(', ')}.`,
        }
      }
      return {
        tone: 'green' as const,
        text: `Bước 1/3 · Đã chọn ${selectedCourse?.courseCode} (${attemptLabel}) — sẵn sàng sang Bước 2.`,
      }
    }
    if (step === 2) {
      if (anyShiftHasConflict) {
        return {
          tone: 'amber' as const,
          text: 'Bước 2/3 · Có phòng thi hoặc nhân sự bị trùng trong cùng ca — hãy điều chỉnh trước khi tiếp tục.',
        }
      }
      if (seatShortfallForFile && targetAutoAllocateCount > 0) {
        return {
          tone: 'amber' as const,
          text: `Bước 2/3 · Chưa đủ ghế: đang có ${totalSeatsAllShifts}/${targetAutoAllocateCount} ghế cho danh sách thí sinh đã chọn.`,
        }
      }
      if (allMissingItems.length > 0) {
        const previewMissing = allMissingItems.slice(0, 3).join(', ')
        const extra = allMissingItems.length > 3 ? ` và ${allMissingItems.length - 3} mục khác` : ''
        return {
          tone: 'amber' as const,
          text: `Bước 2/3 · Còn thiếu: ${previewMissing}${extra}.`,
        }
      }
      return {
        tone: 'green' as const,
        text: `Bước 2/3 · Đủ thông tin cho ${totalShiftsCount} ca (${totalRoomsAllShifts} phòng · ${totalSeatsAllShifts} ghế) — sẵn sàng xem lại.`,
      }
    }
    return {
      tone: 'green' as const,
      text: `Bước 3/3 · Tất cả thông tin đã đầy đủ (${totalShiftsCount} ca · ${totalRoomsAllShifts} phòng · ${totalSeatsAllShifts} ghế). Nhấn “${submitLabel}” để hoàn tất.`,
    }
  })()

  const dialogTitle = isCreatingNewAttempt
    ? 'Thiết lập đợt thi và ca/phòng'
    : 'Thêm ca/phòng vào đợt thi'
  const courseContext =
    lockedCourseLabel ||
    (selectedCourse ? `${selectedCourse.courseCode} — ${selectedCourse.courseName}` : '')
  const semesterContext = selectedSemester
    ? `${selectedSemester.name} (${selectedSemester.code})`
    : ''
  const dialogContext = [courseContext, semesterContext, `${attemptLabel} (${attemptCode})`]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
    <FormDialog
      open={open}
      align="center"
      size="2xl"
      variant="calm"
      maxHeight="max-h-[min(92dvh,860px)]"
      contextName={step === 1 ? undefined : dialogContext}
      title={dialogTitle}
      icon={CalendarDays}
      busy={busy || inlinePrepBusy}
      onClose={() => !busy && !inlinePrepBusy && onClose()}
      footer={
        <DialogFooter variant="calm" className="flex-wrap items-center justify-between gap-3 bg-white">
          <div className="text-xs font-medium text-[#475569]">
            {step > 1 || showRecommendation || hasUserCustomizedShifts ? (
              <span>
                {showRecommendation ? 'Đề xuất' : 'Sẽ tạo'}:{' '}
                <strong className="font-semibold text-[#0F2854] tabular-nums">
                  {showRecommendation ? recommendation.recommendedShifts : totalShiftsCount} ca ·{' '}
                  {showRecommendation ? recommendation.totalRooms : totalRoomsAllShifts} phòng ·{' '}
                  {summarySeats} ghế
                </strong>
                {effectiveStudentCount > 0 ? (
                  <span
                    className={
                      !showRecommendation && seatShortfallForFile
                        ? 'ml-1 font-semibold text-rose-700 tabular-nums'
                        : 'ml-1 font-semibold text-[#1C4D8D] tabular-nums'
                    }
                  >
                    / {effectiveStudentCount} SV
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {step === 1 ? (
              <>
                <button
                  key="wizard-step-1-cancel"
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={onClose}
                  disabled={busy}
                >
                  Hủy
                </button>
                {isExistingAttemptLockedOutside && matchingAttemptSession && onOpenExistingSession ? (
                  <button
                    key="wizard-step-1-open-existing"
                    type="button"
                    onClick={() => onOpenExistingSession(matchingAttemptSession.id)}
                    className={eoUi.btnPrimary}
                  >
                    Vào chi tiết {attemptLabel} để thêm ca <ArrowRight className="size-4" />
                  </button>
                ) : (
                  <button
                    key="wizard-step-1-next"
                    type="button"
                    onClick={goFromStep1ToStep2}
                    disabled={
                      busy ||
                      isLoadingOfferings ||
                      candidateImportBusy ||
                      !selectedSemester ||
                      !selectedCourse ||
                      isExistingAttemptLockedOutside ||
                      hasInvalidCandidateFile ||
                      isManualBatchTooLarge ||
                      !hasRequiredCandidatesForActiveMode
                    }
                    className={eoUi.btnPrimary}
                  >
                    Tiếp tục: Cấu hình ca &amp; phòng <ArrowRight className="size-4" />
                  </button>
                )}
              </>
            ) : step === 2 ? (
              <>
                <button
                  key="wizard-step-2-back"
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={() => {
                    setStepError('')
                    setStep(1)
                  }}
                  disabled={busy}
                >
                  <ArrowLeft className="size-4" /> Quay lại
                </button>
                <button
                  key="wizard-step-2-next"
                  type="button"
                  onClick={(event) => {
                    event.preventDefault()
                    goFromStep2ToStep3()
                  }}
                  disabled={busy || anyShiftHasConflict}
                  className={eoUi.btnPrimary}
                >
                  Tiếp tục: Xem lại <ArrowRight className="size-4" />
                </button>
              </>
            ) : (
              <>
                <button
                  key="wizard-step-3-back"
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={() => {
                    setStepError('')
                    setStep(2)
                  }}
                  disabled={busy}
                >
                  <ArrowLeft className="size-4" /> Quay lại chỉnh sửa
                </button>
                <button
                  key="wizard-step-3-submit"
                  type="submit"
                  form="create-official-shift-form"
                  disabled={
                    busy ||
                    candidateImportBusy ||
                    !selectedSemester ||
                    !selectedCourse ||
                    anyShiftHasConflict ||
                    hasInvalidCandidateFile ||
                    isManualBatchTooLarge ||
                    !hasRequiredCandidatesForActiveMode
                  }
                  className={eoUi.btnPrimary}
                >
                  {busy ? (
                    <LoaderCircle className="size-4 animate-spin" />
                  ) : (
                    <Plus className="size-4" />
                  )}
                  {submitLabel}
                </button>
              </>
            )}
          </div>
        </DialogFooter>
      }
      beforeBody={
        <div className="shrink-0 border-b border-[#DCE7F2] bg-white px-3.5 pb-3.5 pt-3.5">
          <nav
          aria-label="Các bước tạo ca thi"
          className="grid grid-cols-3 gap-1.5 rounded-xl border-[1.5px] border-[#78A5D4] bg-[#DFEEFC] p-1.5"
        >
          {wizardSteps.map((item) => {
            const isCompleted = step > item.id
            const isCurrent = step === item.id
            const canClick = isCompleted && !busy
            return (
              <button
                key={item.id}
                type="button"
                disabled={!canClick}
                onClick={() => {
                  if (canClick) {
                    setStepError('')
                    setStep(item.id)
                  }
                }}
                className={cn(
                  'flex items-center justify-center gap-2 rounded-lg border-[1.5px] px-3 py-2 text-xs font-semibold transition-all duration-150',
                  isCurrent
                    ? 'border-[#1C4D8D] bg-white text-[#0F2854] shadow-[0_2px_8px_rgba(15,40,84,0.12)]'
                    : isCompleted
                      ? 'border-emerald-400 bg-emerald-50 text-emerald-900 hover:bg-emerald-100/80'
                      : 'border-transparent text-[#3A5A80]',
                )}
              >
                {isCompleted ? (
                  <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden="true" />
                ) : (
                  <span
                    className={
                      isCurrent
                        ? 'grid size-5 shrink-0 place-items-center rounded-md bg-[#1C4D8D] text-[11px] font-semibold text-white'
                        : 'grid size-5 shrink-0 place-items-center rounded-md bg-[#D6E8F7] text-[11px] font-semibold text-[#314C70]'
                    }
                  >
                    {item.id}
                  </span>
                )}
                <span className="truncate">{item.label}</span>
              </button>
            )
          })}
          </nav>
        </div>
      }
    >
      <form id="create-official-shift-form" onSubmit={handleWizardSubmit} className="grid gap-4">
        {readinessBanner.tone === 'amber' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs font-medium text-amber-800"
          >
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{readinessBanner.text}</span>
          </div>
        ) : null}

        {combinedError ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm font-medium text-rose-700"
          >
            {combinedError}
          </div>
        ) : null}

        <div key={step} className="eo-step-enter">
        {step === 1 ? (
          <section className={cn(eoUi.modalSection, 'space-y-4 p-5')}>
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_4px_10px_-2px_rgba(37,99,235,0.42)]">
                <GraduationCap className="size-4" aria-hidden="true" />
              </span>
              <h3 className="text-sm font-bold text-[#0F2854]">
                {lockedCourseId ? 'Chọn học kỳ & Đợt thi' : 'Chọn môn thi & Đợt thi'}
              </h3>
            </div>
            {lockedCourseId && courseContext && (
              <p className="break-words text-sm font-semibold text-[#1C4D8D]">{courseContext}</p>
            )}

            <div
              className={cn(
                'grid items-start gap-3.5',
                lockedCourseId
                  ? 'sm:grid-cols-2'
                  : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)]',
              )}
            >
              <label
                className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]"
                htmlFor="exam-semester"
              >
                Học kỳ *
                <FilterDropMenu
                  id="exam-semester"
                  label="Học kỳ *"
                  value={shiftForm.semesterId}
                  options={[
                    {
                      value: '',
                      label: openSemesters.length > 0 ? 'Chọn học kỳ đang mở' : 'Không có học kỳ đang mở',
                    },
                    ...openSemesters.map((semester) => ({
                      value: semester.id,
                      label: `${semester.name || semester.code} · ${semester.code}`,
                    })),
                  ]}
                  onChange={onSemesterChange}
                  className="w-full"
                  buttonClassName={eoUi.filterButton}
                  matchTriggerWidth
                  followTrigger
                  wrapOptions
                  disabled={isLoading || openSemesters.length === 0}
                />
              </label>

              <label
                className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]"
                htmlFor="exam-attempt-type"
              >
                Đợt thi *
                <FilterDropMenu
                  id="exam-attempt-type"
                  label="Đợt thi *"
                  value={shiftForm.examAttemptType}
                  options={[
                    { value: 'FE', label: 'Thi lần 1 (FE)' },
                    { value: 'RE', label: 'Thi lại (RE)' },
                  ]}
                  onChange={(value) => {
                    onChangeField('examAttemptType', value === 'RE' ? 'RE' : 'FE')
                  }}
                  className="w-full"
                  buttonClassName={eoUi.filterButton}
                  matchTriggerWidth
                  followTrigger
                  disabled={isLoading}
                />
              </label>

              {!lockedCourseId ? (
                <label
                  className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]"
                  htmlFor="exam-course"
                >
                  <span>Môn thi trong học kỳ *</span>
                  <FilterDropMenu
                    id="exam-course"
                    label="Môn thi trong học kỳ *"
                    value={shiftForm.courseId}
                    options={[
                      {
                        value: '',
                        label: isLoadingOfferings
                          ? 'Đang tải danh sách môn…'
                          : 'Chọn môn đã được đưa vào học kỳ',
                      },
                      ...offerings.map((offering) => ({
                        value: offering.courseId,
                        label: `${offering.courseCode} — ${offering.courseName}`,
                      })),
                    ]}
                    onChange={(value) => {
                      autoSelectedSemesterRef.current = shiftForm.semesterId
                      if (value === shiftForm.courseId) return
                      onCourseChange(value)
                    }}
                    className="w-full"
                    buttonClassName={eoUi.filterButton}
                    matchTriggerWidth
                    followTrigger
                    wrapOptions
                    disabled={!shiftForm.semesterId || isLoadingOfferings}
                  />
                  {offeringsError ? (
                    <span className="text-[11px] font-medium text-rose-700">{offeringsError}</span>
                  ) : null}
                  {!offeringsError &&
                  shiftForm.semesterId &&
                  !isLoadingOfferings &&
                  offerings.length === 0 ? (
                    <span className="text-[11px] font-medium text-[#64748B]">
                      Học kỳ này chưa có môn được mở.
                    </span>
                  ) : null}
                </label>
              ) : null}
            </div>

            {lockedCourseId && shiftForm.semesterId && isLoadingOfferings ? (
              <div
                role="status"
                className="flex items-center gap-2 text-xs font-medium text-[#416084]"
              >
                <LoaderCircle className="size-3.5 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                <span>Đang tải danh sách môn trong học kỳ…</span>
              </div>
            ) : null}
            {lockedCourseId &&
            shiftForm.semesterId &&
            !isLoadingOfferings &&
            !offeringsError &&
            !selectedCourse ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs font-semibold text-amber-800"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                <span>
                  Môn học này chưa có lớp/đợt mở trong học kỳ đang chọn. Hãy đổi ô Học kỳ bên trên
                  sang học kỳ có mở môn này để tiếp tục.
                </span>
              </div>
            ) : null}
            {lockedCourseId && offeringsError ? (
              <p role="alert" className="text-xs font-medium text-rose-700">
                {offeringsError}
              </p>
            ) : null}

            {selectedCourse ? (
              <div className="space-y-3">
                {isExistingAttemptLockedOutside && matchingAttemptSession ? (
                  <div
                    role="status"
                    className="space-y-3 rounded-xl border border-amber-300 bg-amber-50/90 p-4 text-xs text-amber-950"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
                      <div className="space-y-1">
                        <p className="text-sm font-bold text-[#0F2854]">
                          Môn {selectedCourse.courseCode} đã có đợt {attemptLabel} đang mở
                        </p>
                        <p className="leading-relaxed text-amber-900">
                          Đợt <strong>{matchingAttemptSession.title || attemptLabel}</strong> hiện đã có{' '}
                          <strong>{existingAttemptRoomCount} phòng thi</strong>
                          {existingAttemptCandidateCount > 0
                            ? ` và ${existingAttemptCandidateCount} thí sinh`
                            : ''}
                          . Để thêm ca mới, cập nhật phòng hoặc bổ sung thí sinh mà không bị trùng ca,
                          vui lòng thao tác trực tiếp bên trong chi tiết đợt <strong>{attemptLabel}</strong>.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pl-6">
                      {onOpenExistingSession ? (
                        <button
                          type="button"
                          onClick={() => onOpenExistingSession(matchingAttemptSession.id)}
                          className={cn(eoUi.btnPrimary, 'h-8 px-3 text-xs')}
                        >
                          Vào chi tiết {attemptLabel} để thêm ca <ArrowRight className="size-3.5" />
                        </button>
                      ) : null}
                      {!alternateAttemptAlreadyExists ? (
                        <button
                          type="button"
                          onClick={() => {
                            setStepError('')
                            onChangeField('examAttemptType', alternateAttemptType)
                          }}
                          className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                        >
                          Mở đợt {formatAttemptTypeLabel(alternateAttemptType)}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                {canConfigureCandidates && !isExistingAttemptLockedOutside ? (
                  <div className={cn(eoUi.innerCard, 'space-y-3 px-4 py-3.5 text-xs text-[#0F2854]')}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#EAF4FC] text-[#1C4D8D]">
                          {effectiveCandidateEntryMode === 'manual' ? (
                            <UserPlus className="size-4" aria-hidden="true" />
                          ) : (
                            <FileSpreadsheet className="size-4" aria-hidden="true" />
                          )}
                        </span>
                        <p className="font-semibold text-[#0F2854]">
                          Danh sách thí sinh dự thi <span className="text-rose-600">*</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {onSelectCandidateFile && canManualCandidates ? (
                          <div
                            role="tablist"
                            aria-label="Cách thêm thí sinh khi tạo ca"
                            className="inline-flex rounded-lg border border-[#8AB4DC] bg-[#EDF5FD] p-0.5"
                          >
                            <button
                              type="button"
                              role="tab"
                              aria-selected={effectiveCandidateEntryMode === 'file'}
                              disabled={busy}
                              onClick={() => {
                                setStepError('')
                                setCandidateEntryMode('file')
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors',
                                effectiveCandidateEntryMode === 'file'
                                  ? 'bg-[#1C4D8D] text-white shadow-2xs'
                                  : 'text-[#1C4D8D] hover:bg-white/70',
                              )}
                            >
                              <Upload className="size-3" aria-hidden="true" /> Excel / CSV
                            </button>
                            <button
                              type="button"
                              role="tab"
                              aria-selected={effectiveCandidateEntryMode === 'manual'}
                              disabled={busy}
                              onClick={() => {
                                setStepError('')
                                setCandidateEntryMode('manual')
                              }}
                              className={cn(
                                'inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors',
                                effectiveCandidateEntryMode === 'manual'
                                  ? 'bg-[#1C4D8D] text-white shadow-2xs'
                                  : 'text-[#1C4D8D] hover:bg-white/70',
                              )}
                            >
                              <UserPlus className="size-3" aria-hidden="true" /> Thêm thủ công
                              {manualCandidateCount > 0 ? ` (${manualCandidateCount})` : ''}
                            </button>
                          </div>
                        ) : null}
                        {effectiveCandidateEntryMode === 'file' && onSelectCandidateFile ? (
                          <>
                            <input
                              ref={candidateFileInputRef}
                              type="file"
                              accept=".xlsx,.xls,.csv"
                              className="sr-only"
                              aria-label="Chọn tệp Excel danh sách thí sinh"
                              onChange={(event) => {
                                setStepError('')
                                const picked = event.target.files?.[0] ?? null
                                onSelectCandidateFile(picked)
                                event.target.value = ''
                              }}
                            />
                            <button
                              type="button"
                              disabled={busy || candidateImportBusy}
                              onClick={() => candidateFileInputRef.current?.click()}
                              className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                            >
                              {candidateImportBusy ? (
                                <LoaderCircle className="size-3.5 animate-spin" />
                              ) : (
                                <Upload className="size-3.5 text-[#1C4D8D]" />
                              )}
                              {candidateFile ? 'Đổi tệp Excel / CSV' : 'Tải lên Excel / CSV'}
                            </button>
                            {candidateFile ? (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => {
                                  setStepError('')
                                  onSelectCandidateFile(null)
                                }}
                                className={cn(eoUi.btnDangerOutline, 'h-8 px-2.5 text-xs')}
                              >
                                Gỡ tệp
                              </button>
                            ) : null}
                          </>
                        ) : null}
                        {effectiveCandidateEntryMode === 'manual' &&
                        manualCandidateCount > 0 &&
                        onClearManualCandidates ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setStepError('')
                              onClearManualCandidates()
                            }}
                            className={cn(eoUi.btnDangerOutline, 'h-8 px-2.5 text-xs')}
                          >
                            Xóa danh sách ({manualCandidateCount})
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {effectiveCandidateEntryMode === 'file' ? (
                      <>
                        {!candidateFile && !candidateImportError ? (
                          <p className="text-[11px] text-[#526D8F]">
                            Bắt buộc tải lên tệp Excel/CSV có ít nhất 1 thí sinh hợp lệ để tiếp tục sang bước cấu hình ca &amp; phòng.
                          </p>
                        ) : null}
                        {candidateFile ? (
                          <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#64748B]">
                            <span className="rounded-md bg-[#EAF4FC] px-2 py-0.5 font-semibold text-[#0F2854]">
                              {candidateFile.name}
                            </span>
                            {candidateImportBusy ? (
                              <span className="font-medium text-[#1C4D8D]">
                                Đang đọc và kiểm tra danh sách thí sinh…
                              </span>
                            ) : null}
                          </div>
                        ) : null}

                        {candidateImportError ? (
                          <div
                            role="alert"
                            className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-medium text-rose-700"
                          >
                            {candidateImportError}
                          </div>
                        ) : null}

                        {candidatePreview && !candidateImportBusy ? (
                          <div
                            className={
                              candidatePreview.canCommit
                                ? 'rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-800'
                                : 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-800'
                            }
                          >
                            <p className="font-semibold">
                              {candidatePreview.canCommit
                                ? `Hợp lệ: ${candidatePreview.validCount} thí sinh · Tự chia phòng sau khi tạo.`
                                : `Đọc được ${candidatePreview.totalRows} dòng: ${candidatePreview.validCount} hợp lệ · ${candidatePreview.invalidCount} dòng lỗi${candidatePreview.duplicateCount > 0 ? ` · ${candidatePreview.duplicateCount} trùng lặp` : ''}.`}
                            </p>
                            {candidatePreview.issues.length > 0 ? (
                              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                                {candidatePreview.issues.slice(0, 4).map((issue, idx) => (
                                  <li key={`${issue.sourceRow ?? 'row'}-${idx}`}>
                                    {issue.sourceRow ? `Dòng ${issue.sourceRow}: ` : ''}
                                    {issue.message}
                                  </li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        ) : null}
                      </>
                    ) : (
                      <div className="space-y-2.5">
                        {canSearchStudents && onToggleManualStudent ? (
                          <div className="space-y-2">
                            <div className="relative">
                              <Search
                                className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#64748B]"
                                aria-hidden="true"
                              />
                              <input
                                type="search"
                                aria-label="Tìm sinh viên để thêm vào ca thi"
                                value={manualSearchText}
                                disabled={busy}
                                onChange={(event) => setManualSearchText(event.target.value)}
                                placeholder="Tìm theo MSSV, họ tên hoặc email sinh viên…"
                                className={cn(eoUi.inputField, 'h-9 pl-8 text-xs')}
                              />
                            </div>
                            {manualLookupError ? (
                              <p role="alert" className="text-[11px] font-medium text-rose-700">
                                {manualLookupError}
                              </p>
                            ) : manualLookupLoading ? (
                              <p className="flex items-center gap-1.5 text-[11px] font-medium text-[#526D8F]">
                                <LoaderCircle className="size-3.5 animate-spin" /> Đang tìm sinh viên…
                              </p>
                            ) : manualLookupResults.length > 0 ? (
                              <div className="max-h-36 divide-y divide-[#DCE7F2] overflow-y-auto rounded-lg border border-[#BBD3EC] bg-white">
                                {manualLookupResults.map((student) => {
                                  const checked = manualSelectedStudents.some(
                                    (item) => item.studentId === student.studentId,
                                  )
                                  return (
                                    <label
                                      key={student.studentId}
                                      className={cn(
                                        'flex cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-[11px] transition-colors',
                                        checked ? 'bg-[#E7F3FB]' : 'hover:bg-[#F4F9FD]',
                                      )}
                                    >
                                      <span className="flex min-w-0 items-center gap-2">
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          disabled={busy}
                                          onChange={() => {
                                            setStepError('')
                                            onToggleManualStudent(student)
                                          }}
                                          className="size-3.5 shrink-0 accent-[#1C4D8D]"
                                        />
                                        <span className="font-mono font-semibold text-[#0F2854]">
                                          {student.studentCode}
                                        </span>
                                        <span className="truncate text-[#334155]">
                                          {student.fullName}
                                        </span>
                                      </span>
                                      <span className="flex shrink-0 items-center gap-1">
                                        {student.isAlreadyCandidate ? (
                                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                                            Đã trong đợt
                                          </span>
                                        ) : student.isEnrolledInCourse ? (
                                          <span className="rounded bg-[#E3F1FD] px-1.5 py-0.5 text-[10px] font-semibold text-[#1C4D8D]">
                                            Đang học môn
                                          </span>
                                        ) : null}
                                      </span>
                                    </label>
                                  )
                                })}
                              </div>
                            ) : (
                              <p className="text-[11px] text-[#64748B]">
                                Không tìm thấy sinh viên khớp từ khóa. Bạn có thể dán danh sách MSSV bên dưới.
                              </p>
                            )}
                          </div>
                        ) : null}

                        {manualSelectedStudents.length > 0 && onToggleManualStudent ? (
                          <div className="flex flex-wrap gap-1.5">
                            {manualSelectedStudents.map((student) => (
                              <span
                                key={student.studentId}
                                className="inline-flex items-center gap-1 rounded-full border border-[#8AB4DC] bg-[#EAF4FC] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F2854]"
                              >
                                <span className="font-mono">{student.studentCode}</span>
                                <span className="max-w-[120px] truncate font-normal text-[#334155]">
                                  {student.fullName}
                                </span>
                                <button
                                  type="button"
                                  disabled={busy}
                                  aria-label={`Bỏ chọn ${student.studentCode}`}
                                  onClick={() => onToggleManualStudent(student)}
                                  className="ml-0.5 rounded-full p-0.5 text-[#526D8F] hover:bg-white hover:text-rose-700"
                                >
                                  <X className="size-3" />
                                </button>
                              </span>
                            ))}
                          </div>
                        ) : null}

                        {onChangeManualCodesInput ? (
                          <label className="block space-y-1 text-[11px] font-semibold text-[#334155]">
                            <span>Nhập nhanh MSSV (cách nhau bởi dấu phẩy, khoảng trắng hoặc xuống dòng)</span>
                            <textarea
                              rows={2}
                              aria-label="Nhập nhanh MSSV khi tạo ca thi"
                              value={manualCodesInput}
                              disabled={busy}
                              onChange={(event) => {
                                setStepError('')
                                onChangeManualCodesInput(event.target.value)
                              }}
                              placeholder="VD: SE180001, SE180002, SE180003"
                              className={cn(eoUi.inputField, 'min-h-[56px] py-2 font-mono text-xs')}
                            />
                          </label>
                        ) : null}

                        {manualCandidateCount === 0 ? (
                          <p className="text-[11px] text-[#526D8F]">
                            Bắt buộc thêm ít nhất 1 thí sinh (chọn từ danh sách hoặc nhập MSSV) để tiếp tục sang bước cấu hình ca &amp; phòng.
                          </p>
                        ) : (
                          <div
                            className={
                              isManualBatchTooLarge
                                ? 'rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700'
                                : 'rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] font-semibold text-emerald-800'
                            }
                          >
                            {isManualBatchTooLarge
                              ? `Đã chọn ${manualCandidateCount} thí sinh (vượt tối đa ${MAX_MANUAL_CANDIDATES} SV/lần thêm thủ công). Vui lòng giảm bớt hoặc nhập bằng tệp Excel/CSV.`
                              : `Đã chọn thủ công ${manualCandidateCount} thí sinh · Tự thêm vào đợt thi và chia phòng sau khi tạo.`}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {step === 2 ? (
          <div className="space-y-3">
            <div className={cn(eoUi.insetBox, 'overflow-hidden')}>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
                <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F2854]">
                    <SlidersHorizontal className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                    Cấu hình chung
                  </span>
                </div>
                <button
                  type="button"
                  aria-expanded={policyExpanded}
                  onClick={() => setPolicyExpanded((prev) => !prev)}
                  className={cn(eoUi.btnOutline, 'h-7 shrink-0 gap-1 px-2.5 text-[11px]')}
                >
                  {policyExpanded ? 'Thu gọn' : 'Tùy chỉnh'}
                  <ChevronDown
                    className={cn(
                      'size-3.5 transition-transform duration-150',
                      policyExpanded && 'rotate-180',
                    )}
                    aria-hidden="true"
                  />
                </button>
              </div>
              {policyExpanded ? (
                <div className="space-y-2.5 border-t border-[#DCEBF7] bg-white p-3.5">
                  <ShiftKioskPolicyFields
                    value={shiftForm}
                    disabled={busy}
                    showCamera
                    onChange={(key, value) => onChangeField(key, value)}
                  />
                </div>
              ) : null}
            </div>

            <div className="grid gap-3.5 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-start">
              <aside
                aria-label="Danh sách ca thi"
                className={cn(
                  eoUi.modalSection,
                  'flex flex-col gap-2.5 p-3 lg:sticky lg:top-0',
                )}
              >
                <div className="space-y-1 border-b border-[#DCEBF7] pb-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="whitespace-nowrap text-xs font-bold uppercase tracking-wide text-[#0F2854]">
                      Danh sách ca
                    </h3>
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-[#E8F3FD] px-1.5 text-[11px] font-bold text-[#1C4D8D] tabular-nums">
                      {shifts.length}
                    </span>
                  </div>
                  <p className="flex flex-wrap items-center gap-x-1 text-[11px] leading-snug text-[#526D8F]">
                    <strong className="font-semibold text-[#0F2854]">
                      {selectedCourse?.courseCode}
                    </strong>
                    <span>· {attemptLabel}</span>
                    {effectiveStudentCount > 0 ? <span>· {effectiveStudentCount} SV</span> : null}
                  </p>
                </div>

                <div className="-m-1 flex gap-1.5 overflow-x-auto p-1 pb-1.5 lg:max-h-[420px] lg:flex-col lg:overflow-x-hidden lg:overflow-y-auto lg:p-1">
                  {shifts.map((shift, idx) => {
                    const analysis = shiftAnalyses[idx]
                    const isActive = shift.id === activeShift.id
                    const tabTitle = shift.shiftName.trim() || `Ca ${idx + 1}`
                    const hasGapError = analysis.hasGapConflict
                    const startClock = shift.startTime?.includes('T')
                      ? shift.startTime.slice(11, 16)
                      : ''
                    const endClock = shift.endTime?.includes('T')
                      ? shift.endTime.slice(11, 16)
                      : ''
                    const clockRange =
                      startClock && endClock ? `${startClock}–${endClock}` : ''
                    return (
                      <div
                        key={shift.id}
                        className={cn(
                          'group relative flex min-w-[168px] shrink-0 items-start justify-between gap-1.5 rounded-xl border-[1.5px] px-2.5 py-2 text-left transition-all duration-150 lg:min-w-0',
                          isActive
                            ? hasGapError || analysis.hasConflict
                              ? 'border-rose-400 bg-rose-50/70 text-[#0F2854] shadow-xs ring-1 ring-rose-300'
                              : 'border-[#1C4D8D] bg-[#E8F3FD] text-[#0F2854] shadow-xs ring-1 ring-[#1C4D8D]/20'
                            : hasGapError || analysis.hasConflict
                              ? 'border-rose-200 bg-rose-50/40 text-[#0F2854] hover:border-rose-300'
                              : 'border-[#DCEBF7] bg-white text-[#314D70] hover:border-[#7BA7D4] hover:bg-[#F4F9FD]',
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onChangeField('activeShiftId', shift.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <span className="flex items-center gap-1.5 text-xs font-semibold">
                            {hasGapError || analysis.hasConflict ? (
                              <AlertTriangle
                                className="size-3.5 shrink-0 text-rose-600"
                                aria-hidden="true"
                              />
                            ) : analysis.isComplete ? (
                              <CheckCircle2
                                className="size-3.5 shrink-0 text-emerald-600"
                                aria-hidden="true"
                              />
                            ) : (
                              <AlertCircle
                                className="size-3.5 shrink-0 text-amber-600"
                                aria-hidden="true"
                              />
                            )}
                            <span className="truncate">{tabTitle}</span>
                          </span>
                          <span className="mt-1 block truncate text-[11px] font-medium text-[#526D8F] tabular-nums">
                            {clockRange ? `${clockRange} · ` : ''}
                            {shift.rooms.length} phòng · {analysis.seatsTotal} ghế
                          </span>
                        </button>
                        {shifts.length > 1 ? (
                          <button
                            type="button"
                            onClick={() => removeShiftTab(shift.id)}
                            disabled={busy}
                            aria-label={`Xóa ${tabTitle}`}
                            className="mt-0.5 shrink-0 rounded-md p-0.5 text-[#64748B] transition-colors hover:bg-rose-100 hover:text-rose-700"
                          >
                            <X className="size-3.5" />
                          </button>
                        ) : null}
                      </div>
                    )
                  })}
                </div>

                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    onClick={addShiftTab}
                    disabled={busy}
                    className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#1C4D8D]/50 bg-white px-2.5 text-xs font-semibold text-[#1C4D8D] transition-colors hover:bg-[#EAF4FC] disabled:opacity-50"
                  >
                    <Plus className="size-3.5" /> Thêm ca
                  </button>
                  {recommendation.recommendedShifts > 0 ? (
                    <button
                      type="button"
                      onClick={() => applyAllRecommendedShifts(recommendation)}
                      disabled={busy}
                      className={cn(eoUi.btnOutline, 'h-8 w-full justify-center text-xs')}
                    >
                      Theo đề xuất
                    </button>
                  ) : null}
                </div>
              </aside>

              <div className="min-w-0 space-y-3">
            <section className={cn(eoUi.modalSection, 'space-y-3 p-4')}>
              {activeShiftGapMessages.length > 0 ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-rose-600" aria-hidden="true" />
                  <div className="space-y-0.5">
                    {activeShiftGapMessages.map((msg, idx) => (
                      <p key={idx}>{msg}</p>
                    ))}
                  </div>
                </div>
              ) : null}

              <label
                className="grid max-w-xs gap-1.5 text-xs font-semibold text-[#334155]"
                htmlFor="shift-name"
              >
                Tên ca *
                <input
                  id="shift-name"
                  required
                  placeholder={`VD: Ca ${activeShiftIndex + 1}`}
                  className={eoUi.inputField}
                  value={activeShift.shiftName}
                  onChange={(event) => updateActiveShiftField('shiftName', event.target.value)}
                />
              </label>

              <ShiftTimeRangePicker
                startId="shift-start"
                endId="shift-end"
                startLabel="Bắt đầu *"
                endLabel="Kết thúc *"
                startTime={activeShift.startTime}
                endTime={activeShift.endTime}
                mode="create"
                minDurationMinutes={45}
                recommendedDurationMinutes={activeBlueprintDurationMinutes}
                requiredDurationMinutes={requiredBlueprintDurationMinutes}
                semesterBounds={
                  selectedSemester
                    ? {
                        startDate: selectedSemester.startDate,
                        endDate: selectedSemester.endDate,
                        code: selectedSemester.code,
                      }
                    : undefined
                }
                disabled={busy}
                onChange={updateActiveShiftTimes}
              />

            </section>

            <section className={cn(eoUi.modalSection, 'p-4')}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[linear-gradient(135deg,#1C4D8D_0%,#0284C7_100%)] text-white shadow-[0_4px_10px_-2px_rgba(2,132,199,0.42)]">
                    <DoorOpen className="size-4" aria-hidden="true" />
                  </span>
                  <h3 className="text-sm font-bold text-[#0F2854]">
                    Phòng thi ({roomCount} phòng · {totalSeatsInShift} ghế)
                  </h3>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={autoFillActiveShiftStaff}
                    disabled={
                      busy ||
                      isLoadingLecturers ||
                      (proctorOptions.length === 0 && examinerOptions.length === 0)
                    }
                    className={cn(eoUi.btnOutline, 'h-8 border-emerald-200 bg-emerald-50/60 px-2.5 text-xs text-emerald-800 hover:bg-emerald-50')}
                  >
                    <Wand2 className="size-3.5" aria-hidden="true" /> Tự điền nhanh Giám thị &amp;
                    Giám khảo
                  </button>
                  {activeShiftIndex > 0 ? (
                    <button
                      type="button"
                      onClick={copyFromFirstShift}
                      disabled={busy}
                      className={cn(eoUi.btnOutline, 'h-8 px-2.5 text-xs')}
                    >
                      <Copy className="size-3.5" /> Dùng lại từ Ca 1
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={addRoomRow}
                    disabled={busy}
                    className={cn(eoUi.btnOutline, 'h-8 px-2.5 text-xs text-[#1C4D8D]')}
                  >
                    <Plus className="size-3.5" /> Thêm phòng
                  </button>
                </div>
              </div>

              {roomCount > RECOMMENDED_MAX_ROOMS_PER_SHIFT ? (
                <div
                  role="status"
                  className={cn(
                    eoUi.focusWarn,
                    'mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#8A5307]',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 size-4 shrink-0 text-amber-700"
                      aria-hidden="true"
                    />
                    <span>
                      Ca này đang có <strong>{roomCount} phòng</strong> (khuyến nghị tối đa{' '}
                      {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng/ca). Bạn vẫn có thể giữ nguyên nếu đủ
                      phòng máy và nhân sự.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={splitOverflowRoomsToNextShift}
                    className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
                  >
                    Tách phần vượt {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng sang Ca kế tiếp
                  </button>
                </div>
              ) : null}

              {autoFillNotice ? (
                <p className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
                  {autoFillNotice}
                </p>
              ) : null}

              {duplicateRoomLabs.size > 0 || duplicateProctors.size > 0 ? (
                <div
                  role="alert"
                  className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <div className="space-y-0.5">
                    {duplicateRoomLabs.size > 0 ? (
                      <p>Có tên phòng bị nhập trùng trong cùng ca thi. Hãy đặt tên khác nhau.</p>
                    ) : null}
                    {duplicateProctors.size > 0 ? (
                      <p>
                        Một Giám thị không thể coi 2 phòng cùng khung giờ. Hãy chọn Giám thị khác cho
                        từng phòng.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="space-y-3">
                {rooms.map((room, index) => {
                  const capacityCheck = roomValidations[index]
                  const isProctorDuplicate =
                    room.proctorUserId !== '' && duplicateProctors.has(room.proctorUserId)
                  const proctorBusyLabel = room.proctorUserId
                    ? busySchedule.busyProctorLabels.get(room.proctorUserId)
                    : undefined
                  const hasFreeProctorForRoom = proctorOptions.some((candidate) => {
                    if (candidate.userId === room.examinerUserId) return false
                    if (busySchedule.busyProctorIds.has(candidate.userId)) return false
                    return !rooms.some(
                      (other) => other.id !== room.id && other.proctorUserId === candidate.userId,
                    )
                  })
                  const hasFreeExaminerForRoom = examinerOptions.some(
                    (candidate) => candidate.userId !== room.proctorUserId,
                  )
                  const sameShiftRooms = rooms
                    .filter((other) => other.id !== room.id)
                    .map((other) => other.roomLab)
                  const labInputId = index === 0 ? 'shift-room' : `shift-room-${index}`
                  const seatsInputId = index === 0 ? 'shift-max-seats' : `shift-max-seats-${index}`
                  const proctorSelectId = index === 0 ? 'shift-proctor' : `shift-proctor-${index}`
                  const examinerSelectId = index === 0 ? 'shift-examiner' : `shift-examiner-${index}`

                  return (
                    <div
                      key={room.id}
                      className={cn(eoUi.innerCard, 'space-y-3 p-3.5')}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#1C4D8D]">
                          Phòng {index + 1}
                        </span>
                        {roomCount > 1 ? (
                          <button
                            type="button"
                            onClick={() => removeRoomRow(room.id)}
                            disabled={busy}
                            aria-label={`Xóa phòng ${index + 1}`}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50"
                          >
                            <Trash2 className="size-3.5" /> Xóa
                          </button>
                        ) : null}
                      </div>

                      <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
                        <label
                          className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]"
                          htmlFor={labInputId}
                        >
                          <span className="whitespace-nowrap">Tên phòng *</span>
                          <ExamRoomSelect
                            id={labInputId}
                            required
                            disabled={busy}
                            value={room.roomLab}
                            onChange={(nextRoom) => updateRoomField(room.id, 'roomLab', nextRoom)}
                            existingRooms={existingRoomNames}
                            sameShiftRooms={sameShiftRooms}
                            busyRoomKeys={busySchedule.busyRoomKeys}
                            busyRoomLabels={busySchedule.busyRoomLabels}
                            placeholder={`VD: Phòng ${101 + index}`}
                          />
                        </label>

                        <label
                          className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]"
                          htmlFor={seatsInputId}
                        >
                          <span className="whitespace-nowrap">
                            Sức chứa<span className="sr-only"> tối đa</span> *
                          </span>
                          <input
                            id={seatsInputId}
                            type="number"
                            min={MIN_SHIFT_CAPACITY}
                            max={MAX_SHIFT_CAPACITY}
                            step={1}
                            className={eoUi.inputField}
                            value={room.maxSeats}
                            onChange={(event) =>
                              updateRoomField(room.id, 'maxSeats', event.target.value)
                            }
                          />
                          {room.maxSeats.trim() !== '' && capacityCheck.error ? (
                            <span role="alert" className="text-[11px] font-medium text-rose-700">
                              {capacityCheck.error}
                            </span>
                          ) : null}
                        </label>
                      </div>

                      <div className="grid items-start gap-3 sm:grid-cols-2">
                        <div className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]">
                          <span className="whitespace-nowrap">Giám thị *</span>
                          <FilterDropMenu
                            id={proctorSelectId}
                            label={`Giám thị phòng ${index + 1}`}
                            value={room.proctorUserId}
                            options={[
                              {
                                value: '',
                                label: isLoadingLecturers
                                  ? 'Đang tải…'
                                  : selectedCourse
                                    ? 'Chọn Giám thị'
                                    : 'Chọn môn thi trước',
                              },
                              ...proctorOptions.map((candidate) => {
                                const assignedRoomIndex = rooms.findIndex(
                                  (other) =>
                                    other.id !== room.id && other.proctorUserId === candidate.userId,
                                )
                                const isTakenInOtherRoom = assignedRoomIndex !== -1
                                const isDirectBusy = busySchedule.busyStaffIds.has(candidate.userId)
                                const isTurnaroundBusy =
                                  !isDirectBusy && busySchedule.busyProctorIds.has(candidate.userId)
                                return {
                                  value: candidate.userId,
                                  label: candidate.fullName,
                                  description: [
                                    candidate.detail,
                                    isTakenInOtherRoom
                                      ? `Đã coi Phòng ${assignedRoomIndex + 1}`
                                      : undefined,
                                    isDirectBusy
                                      ? 'Bận ca khác cùng giờ'
                                      : isTurnaroundBusy
                                        ? 'Cách ca khác dưới 15 phút'
                                        : undefined,
                                  ].filter(Boolean).join(' · ') || undefined,
                                  disabled:
                                    candidate.userId === room.examinerUserId || isTakenInOtherRoom,
                                }
                              }),
                            ]}
                            onChange={(nextUserId) =>
                              updateRoomField(room.id, 'proctorUserId', nextUserId)
                            }
                            disabled={
                              !selectedCourse || isLoadingLecturers || proctorOptions.length === 0
                            }
                            buttonClassName="h-10"
                            wrapOptions
                          />
                          {isProctorDuplicate ? (
                            <span className="text-[11px] font-medium text-rose-700">
                              Giám thị trùng phòng khác
                            </span>
                          ) : proctorBusyLabel ? (
                            <span className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              {busySchedule.busyStaffIds.has(room.proctorUserId)
                                ? `Đang bận ca khác cùng giờ (${proctorBusyLabel})`
                                : `Chưa đủ 15 phút chuyển ca (${proctorBusyLabel})`}
                            </span>
                          ) : !room.proctorUserId &&
                            proctorOptions.length > 0 &&
                            !hasFreeProctorForRoom ? (
                            <span className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              Không còn Giám thị rảnh trong khung giờ này — hãy đổi giờ ca hoặc chọn thủ công.
                            </span>
                          ) : null}
                        </div>

                        <div className="flex min-w-0 flex-col gap-1.5 text-xs font-semibold text-[#334155]">
                          <span className="whitespace-nowrap">Giám khảo *</span>
                          <FilterDropMenu
                            id={examinerSelectId}
                            label={`Giám khảo phòng ${index + 1}`}
                            value={room.examinerUserId}
                            options={[
                              {
                                value: '',
                                label: isLoadingLecturers
                                  ? 'Đang tải…'
                                  : selectedCourse
                                    ? 'Chọn Giám khảo'
                                    : 'Chọn môn thi trước',
                              },
                              ...examinerOptions.map((candidate) => {
                                const otherExaminerRoomCount = rooms.filter(
                                  (other) =>
                                    other.id !== room.id && other.examinerUserId === candidate.userId,
                                ).length
                                return {
                                  value: candidate.userId,
                                  label: candidate.fullName,
                                  description: [
                                    candidate.detail,
                                    otherExaminerRoomCount > 0
                                      ? `Đang chấm ${otherExaminerRoomCount} phòng khác`
                                      : undefined,
                                  ].filter(Boolean).join(' · ') || undefined,
                                  disabled: candidate.userId === room.proctorUserId,
                                }
                              }),
                            ]}
                            onChange={(nextUserId) =>
                              updateRoomField(room.id, 'examinerUserId', nextUserId)
                            }
                            disabled={
                              !selectedCourse || isLoadingLecturers || examinerOptions.length === 0
                            }
                            buttonClassName="h-10"
                            wrapOptions
                          />
                          {!room.examinerUserId &&
                          examinerOptions.length > 0 &&
                          !hasFreeExaminerForRoom ? (
                            <span className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              Không còn Giám khảo khác với Giám thị phòng này — hãy đổi Giám thị hoặc bổ sung giảng viên bộ môn.
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>

              {selectedCourse ? (
                <div className="mt-2.5 flex justify-end text-[11px] font-medium text-[#64748B]">
                  <span role={lecturersError ? 'alert' : undefined}>
                    {isLoadingLecturers
                      ? 'Đang tải nhân sự…'
                      : lecturersError ||
                        `Khả dụng: ${proctorOptions.length} Giám thị · ${examinerOptions.length} Giám khảo`}
                  </span>
                </div>
              ) : null}
            </section>
              </div>
            </div>
          </div>
        ) : null}

        {step === 3 ? (
          <div className="space-y-3.5">
            <section className={cn(eoUi.modalSection, 'p-4')}>
              <div className="mb-3 flex items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_4px_10px_-2px_rgba(37,99,235,0.42)]">
                  <ClipboardCheck className="size-4" aria-hidden="true" />
                </span>
                <h3 className="text-sm font-bold text-[#0F2854]">
                  Xác nhận thông tin trước khi tạo
                </h3>
              </div>

              <dl
                className={cn(
                  eoUi.innerCard,
                  'grid grid-cols-1 overflow-hidden text-xs sm:grid-cols-2 lg:grid-cols-[0.9fr_0.8fr_1.45fr_1.35fr]',
                )}
              >
                <div className="min-w-0 border-b border-[#D5E3F2] px-3 py-3 sm:border-r sm:px-4 lg:border-b-0">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Học kỳ
                  </dt>
                  <dd className="mt-1 break-words font-semibold text-[#0F2854]">
                    {selectedSemester?.name || selectedSemester?.code}
                  </dd>
                  {selectedSemester?.name && selectedSemester.name !== selectedSemester.code ? (
                    <dd className="mt-0.5 font-medium text-[#526D8F]">{selectedSemester.code}</dd>
                  ) : null}
                </div>
                <div className="min-w-0 border-b border-[#D5E3F2] px-3 py-3 sm:border-r-0 sm:px-4 lg:border-r">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Đợt thi
                  </dt>
                  <dd className="mt-1 font-semibold text-[#0F2854]">{attemptLabel}</dd>
                  <dd className="mt-0.5 font-medium text-[#526D8F]">{shiftForm.examAttemptType}</dd>
                </div>
                <div className="min-w-0 border-b border-[#D5E3F2] px-3 py-3 sm:border-r sm:border-b-0 sm:px-4 lg:border-r">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Môn thi
                  </dt>
                  <dd className="mt-1 break-words font-semibold text-[#0F2854]">
                    {selectedCourse?.courseCode}
                  </dd>
                  <dd className="mt-0.5 break-words font-medium text-[#526D8F]">
                    {selectedCourse?.courseName}
                  </dd>
                </div>
                <div className="min-w-0 px-3 py-3 sm:px-4">
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Danh sách thí sinh
                  </dt>
                  {candidateFile && candidatePreview?.canCommit ? (
                    <dd className="mt-1 space-y-1">
                      <span className={eoUi.pillSuccess}>
                        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                        {candidatePreview.validCount} thí sinh hợp lệ
                      </span>
                      <span
                        className="block truncate font-medium text-[#526D8F]"
                        title={candidateFile.name}
                      >
                        {candidateFile.name}
                      </span>
                      <span className="block text-[11px] font-medium text-[#526D8F]">
                        {hasInsufficientExamSets
                          ? 'Tự chia phòng · Phát đề sau khi Trưởng Bộ môn bàn giao'
                          : shiftForm.assignHandedOverExamSets
                            ? 'Tự chia phòng · Phát bộ đề đã bàn giao'
                            : 'Tự chia phòng ngẫu nhiên'}
                      </span>
                    </dd>
                  ) : hasManualCandidates ? (
                    <dd className="mt-1 space-y-1">
                      <span className={eoUi.pillSuccess}>
                        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                        {manualCandidateCount} thí sinh đã chọn
                      </span>
                      <span className="block text-[11px] font-medium text-[#526D8F]">
                        Chọn thủ công · Tự chia phòng ngẫu nhiên
                      </span>
                    </dd>
                  ) : (
                    <dd className="mt-1 space-y-1">
                      <span className={eoUi.pillNeutral}>Chưa có danh sách</span>
                      <span className="block text-[11px] font-medium text-[#526D8F]">
                        Mở phòng trống
                      </span>
                    </dd>
                  )}
                </div>
              </dl>

              {willMergeIntoExistingDateSession && matchingScheduledSession ? (
                <div
                  role="status"
                  className="mt-3 flex items-start gap-2 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-medium text-[#1C4D8D]"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    Môn {selectedCourse?.courseCode} đã có đợt {attemptLabel} đang mở (ngày{' '}
                    <strong>{formatEoDate(matchingScheduledSession.examDate)}</strong>). Các ca thi mới sẽ được thêm trực tiếp vào đợt thi này.
                  </span>
                </div>
              ) : null}

              {hasInsufficientExamSets && onRequestPreparation ? (
                existingPreparation ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                    <span>
                      Đã gửi yêu cầu TBM chuẩn bị {existingPreparation.requiredSetCount} bộ đề (
                      {formatPreparationStatusLabel(existingPreparation.status)}).
                    </span>
                  </div>
                ) : (
                  <div className="mt-3 space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-amber-800">
                        Đã bàn giao {handedOverSetCount} bộ đề. Dự kiến cần {requiredSetsNeeded} bộ cho đợt thi.
                      </span>
                      <button
                        type="button"
                        disabled={
                          busy ||
                          inlinePrepBusy ||
                          candidateImportBusy ||
                          !canRequestInlinePreparation
                        }
                        title={!canRequestInlinePreparation ? q7GateGuidance : undefined}
                        onClick={openInlinePrepDialog}
                        className={cn(eoUi.btnPrimary, 'h-8 px-3 text-xs')}
                      >
                        <Send className="size-3.5" aria-hidden="true" />
                        Yêu cầu TBM làm đề
                      </button>
                    </div>
                    {!canRequestInlinePreparation ? (
                      <p className="text-[11px] font-medium text-amber-800">{q7GateGuidance}</p>
                    ) : null}
                  </div>
                )
              ) : null}

              {((candidateFile && candidatePreview?.canCommit) || hasManualCandidates) && !hasInsufficientExamSets ? (
                <label className={cn(eoUi.innerCard, 'mt-3 flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-xs font-semibold text-[#0F2854]')}>
                  <input
                    type="checkbox"
                    checked={shiftForm.assignHandedOverExamSets}
                    disabled={busy}
                    onChange={(event) =>
                      onChangeField('assignHandedOverExamSets', event.target.checked)
                    }
                    className="size-4 shrink-0 accent-[#1C4D8D]"
                  />
                  <span>Phát bộ đề đã bàn giao ngay khi chia phòng</span>
                </label>
              ) : null}
            </section>

            <section className={cn(eoUi.modalSection, 'space-y-3 p-4')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[#0F2854]">
                  Danh sách ca &amp; phòng sẽ tạo ({totalShiftsCount} ca · {totalRoomsAllShifts}{' '}
                  phòng · {totalSeatsAllShifts} ghế)
                </h3>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={busy}
                  className="text-xs font-semibold text-[#1C4D8D] hover:underline"
                >
                  Chỉnh sửa ca / phòng
                </button>
              </div>

              <div className="space-y-2.5">
                {shifts.map((shift, sIdx) => (
                  <div
                    key={shift.id}
                    className={cn(eoUi.insetBox, 'p-3 text-xs')}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F2854]">
                        {shift.shiftName.trim() || `Ca ${sIdx + 1}`}
                      </span>
                      <span className="font-medium text-[#3A5A80] tabular-nums">
                        {formatShiftTimeSummaryVi(shift.startTime, shift.endTime) ||
                          `${shift.startTime.replace('T', ' ')} → ${shift.endTime.replace('T', ' ')}`}
                      </span>
                    </div>
                    <div className={cn(eoUi.innerCard, 'overflow-x-auto')}>
                      <table className="min-w-[720px] w-full table-fixed text-left text-xs">
                        <colgroup>
                          <col className="w-[18%]" />
                          <col className="w-[18%]" />
                          <col className="w-[30%]" />
                          <col className="w-[34%]" />
                        </colgroup>
                        <thead className={eoUi.tableHead}>
                          <tr>
                            <th className="px-3 py-2">Tên phòng</th>
                            <th className="px-3 py-2">Sức chứa</th>
                            <th className="px-3 py-2">Giám thị</th>
                            <th className="px-3 py-2">Giám khảo</th>
                          </tr>
                        </thead>
                        <tbody className={eoUi.tableBody}>
                          {shift.rooms.map((room) => (
                            <tr key={room.id} className={eoUi.tableRow}>
                              <td className="px-3 py-2 font-semibold text-[#0F2854]">{room.roomLab}</td>
                              <td className="px-3 py-2 font-medium text-[#1C4D8D] tabular-nums">
                                {room.maxSeats} ghế
                              </td>
                              <td className="whitespace-normal break-words px-3 py-2 text-[#475569]">
                                {resolveStaffName(room.proctorUserId, proctorOptions)}
                              </td>
                              <td className="whitespace-normal break-words px-3 py-2 text-[#475569]">
                                {resolveStaffName(room.examinerUserId, examinerOptions)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : null}
        </div>
      </form>
    </FormDialog>
    {inlinePrepOpen && selectedCourse ? (
      <FormDialog
        open
        nested
        align="center"
        size="md"
        variant="calm"
        icon={FileCheck2}
        eyebrow={`${selectedCourse.courseCode} · ${attemptLabel}`}
        title="Yêu cầu Trưởng Bộ môn làm đề"
        busy={inlinePrepBusy}
        onClose={() => !inlinePrepBusy && setInlinePrepOpen(false)}
        footer={
          <DialogFooter variant="calm">
            <button
              type="button"
              className={eoUi.btnOutline}
              disabled={inlinePrepBusy}
              onClick={() => setInlinePrepOpen(false)}
            >
              Hủy
            </button>
            <button
              type="submit"
              form="inline-request-prep-form"
              className={eoUi.btnPrimary}
              disabled={inlinePrepBusy}
            >
              {inlinePrepBusy ? (
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="size-4" aria-hidden="true" />
              )}
              {inlinePrepBusy ? 'Đang gửi…' : 'Gửi yêu cầu cho Trưởng BM'}
            </button>
          </DialogFooter>
        }
      >
        <form
          id="inline-request-prep-form"
          noValidate
          onSubmit={(event) => void handleInlinePrepSubmit(event)}
          className="grid gap-3.5"
        >
          {inlinePrepError ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700"
            >
              {inlinePrepError}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label
              htmlFor="inline-prep-sets"
              className="grid gap-1.5 text-xs font-semibold text-[#334155]"
            >
              <span>
                Số bộ đề cần chuẩn bị <span className="text-red-600" aria-hidden="true">*</span>
              </span>
              <input
                id="inline-prep-sets"
                type="number"
                min={MIN_REQUIRED_EXAM_SETS}
                step={1}
                disabled={inlinePrepBusy}
                className={eoUi.inputField}
                value={inlinePrepSets}
                onChange={(event) => {
                  setInlinePrepSets(event.target.value)
                  if (inlinePrepError) setInlinePrepError('')
                }}
              />
            </label>
            <label
              htmlFor="inline-prep-deadline"
              className="grid gap-1.5 text-xs font-semibold text-[#334155]"
            >
              <span>
                Hạn bàn giao bộ đề <span className="text-red-600" aria-hidden="true">*</span>
              </span>
              <input
                id="inline-prep-deadline"
                type="datetime-local"
                disabled={inlinePrepBusy}
                className={eoUi.inputField}
                value={inlinePrepDeadline}
                onChange={(event) => {
                  setInlinePrepDeadline(event.target.value)
                  if (inlinePrepError) setInlinePrepError('')
                }}
              />
            </label>
          </div>
          <label
            htmlFor="inline-prep-notes"
            className="grid gap-1.5 text-xs font-semibold text-[#334155]"
          >
            Ghi chú cho Trưởng Bộ môn (tùy chọn)
            <textarea
              id="inline-prep-notes"
              rows={3}
              maxLength={2000}
              disabled={inlinePrepBusy}
              className={cn(eoUi.textareaField, 'min-h-20 resize-none py-2')}
              placeholder={`Cần ${requiredSetsNeeded} bộ đề cho đợt thi...`}
              value={inlinePrepNotes}
              onChange={(event) => {
                setInlinePrepNotes(event.target.value)
                if (inlinePrepError) setInlinePrepError('')
              }}
            />
          </label>
        </form>
      </FormDialog>
    ) : null}
    </>
  )
}

interface CreatedShiftSuccessDialogProps {
  notice: CreatedShiftNotice | null
  onOpenSession?: (sessionId: string) => void
  onClose: () => void
}

export function CreatedShiftSuccessDialog({
  notice,
  onOpenSession,
  onClose,
}: CreatedShiftSuccessDialogProps) {
  if (!notice) return null
  const attemptCode = notice.attemptType === 'RE' ? 'RE' : 'FE'
  const shiftCount = Math.max(1, notice.shiftCount ?? 1)
  const primaryMessage = notice.sessionCreated
    ? `Đã mở đợt thi ${attemptCode} và tạo ${shiftCount} ca`
    : `Đã thêm ${shiftCount} ca vào đợt thi ${attemptCode}`
  return (
    <FormDialog
      open
      align="center"
      size="md"
      variant="calm"
      titleId="created-shift-success-title"
      eyebrow="CẬP NHẬT LỊCH THI"
      title={notice.sessionCreated ? 'Đợt thi và ca/phòng đã tạo' : 'Ca/phòng đã thêm'}
      icon={CheckCircle2}
      onClose={onClose}
      footer={
        <DialogFooter variant="calm" className="justify-end bg-white">
          {notice.sessionId && onOpenSession ? (
            <button
              type="button"
              className={eoUi.btnOutline}
              onClick={() => {
                const targetId = notice.sessionId!
                onClose()
                onOpenSession(targetId)
              }}
            >
              Xem chi tiết đợt thi <ArrowRight className="size-4" />
            </button>
          ) : null}
          <button type="button" className={eoUi.btnPrimary} onClick={onClose}>
            Đã hiểu
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-3">
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          <p>{primaryMessage}</p>
          <p className="mt-1 text-xs font-normal text-emerald-700">
            {notice.allocatedCount && notice.allocatedCount > 0
              ? `Đã chia ngẫu nhiên ${notice.allocatedCount} thí sinh vào các phòng.`
              : 'Ca/phòng đã được lưu và sẵn sàng để tiếp tục phân bổ vé thi.'}
          </p>
        </div>
        {notice.allocatedRooms && notice.allocatedRooms.length > 0 ? (
          <div className={cn(eoUi.innerCard, 'p-3.5 text-xs')}>
            <p className="mb-2 font-semibold text-[#1C4D8D]">Kết quả chia phòng ngẫu nhiên</p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {notice.allocatedRooms.map((room, idx) => (
                <li
                  key={`${room.roomLab}-${idx}`}
                  className="flex items-center justify-between rounded-lg border-[1.5px] border-[#7AA5D2] bg-[#EBF4FD] px-3 py-1.5"
                >
                  <span className="font-semibold text-[#0F2854]">{room.roomLab}</span>
                  <span className="font-semibold text-emerald-700 tabular-nums">
                    {room.assignedNow}/{room.maxSeats} SV
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <dl className={cn(eoUi.insetBox, 'grid gap-3 p-4 text-sm sm:grid-cols-2')}>
          <div>
            <dt className="text-xs font-medium text-[#64748B]">Môn thi</dt>
            <dd className="mt-1 font-semibold text-[#0F2854]">{notice.courseCode}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[#64748B]">
              {notice.shiftCount && notice.shiftCount > 1
                ? `Các ca thi (${notice.shiftCount} ca)`
                : 'Tên ca'}
            </dt>
            <dd className="mt-1 font-semibold text-[#0F2854]">{notice.shiftName}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[#64748B]">
              {notice.roomCount && notice.roomCount > 1
                ? `Phòng thi (${notice.roomCount} phòng)`
                : 'Tên phòng'}
            </dt>
            <dd className="mt-1 font-semibold text-[#0F2854]">{notice.roomLab}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[#64748B]">Thời gian</dt>
            <dd className="mt-1 font-semibold text-[#0F2854]">
              {formatShiftTimeSummaryVi(notice.startTime, notice.endTime) ||
                `${notice.startTime} – ${notice.endTime}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[#64748B]">
              {notice.roomCount && notice.roomCount > 1 ? 'Tổng sức chứa' : 'Sức chứa tối đa'}
            </dt>
            <dd className="mt-1 font-semibold text-[#0F2854] tabular-nums">{notice.maxSeats} ghế</dd>
          </div>
        </dl>
      </div>
    </FormDialog>
  )
}
