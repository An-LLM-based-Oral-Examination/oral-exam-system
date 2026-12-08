import { type FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  DoorOpen,
  FileCheck2,
  FileSpreadsheet,
  GraduationCap,
  LoaderCircle,
  Plus,
  Send,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react'
import { type ShiftStaffCandidate } from '@/services/course.service'
import type { SemesterCourseOffering, SemesterOption } from '@/types/class.types'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type {
  CandidateImportPreviewResponse,
  ExamShift,
  OfficialExamSession,
  SemesterEligibleExamCourse,
} from '@/types/officialExam.types'
import { sortSemestersNewestFirst } from '@/lib/semester'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { preparationError } from '@/lib/examPreparation'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import {
  buildShiftRoomRecommendation,
  formatAttemptTypeLabel,
  formatExamWaveBlockLabel,
  formatPreparationStatusLabel,
  type ShiftPlanItem,
  type ShiftRoomRecommendation,
} from './eoFormatters'
import {
  collectBusyScheduleForWindow,
  createShiftGroupRow,
  createShiftRoomRow,
  formatShiftTimeSummaryVi,
  getDefaultShiftWindow,
  normalizeRoomKey,
  parseExamWaveKey,
  suggestNextShiftTimes,
  toExamWaveKey,
  type CreateShiftFormState,
  type CreateShiftGroupRow,
  type CreateShiftRoomRow,
  type CreatedShiftNotice,
} from './shiftStaffHelpers'
import { ExamRoomSelect } from './ExamRoomSelect'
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
  return (
    options.find(
      (candidate) =>
        !usedStaffIds.has(candidate.userId) &&
        candidate.userId !== forbiddenId &&
        !busyStaffIds.has(candidate.userId),
    ) ??
    options.find(
      (candidate) => !usedStaffIds.has(candidate.userId) && candidate.userId !== forbiddenId,
    )
  )
}

function fillShiftRoomsWithAvailableStaff(
  targetRooms: readonly CreateShiftRoomRow[],
  proctorOptions: readonly ShiftStaffCandidate[],
  examinerOptions: readonly ShiftStaffCandidate[],
  busyStaffIds: ReadonlySet<string>,
  manuallyEditedKeys?: ReadonlySet<string>,
): {
  rooms: CreateShiftRoomRow[]
  changed: boolean
  filledSlots: number
  remainingEmptySlots: number
} {
  const usedStaffIds = new Set<string>()
  targetRooms.forEach((room) => {
    if (room.proctorUserId) usedStaffIds.add(room.proctorUserId)
    if (room.examinerUserId) usedStaffIds.add(room.examinerUserId)
  })

  let changed = false
  let filledSlots = 0
  let remainingEmptySlots = 0

  const nextRooms = targetRooms.map((room) => {
    let nextProctor = room.proctorUserId
    if (!nextProctor && !manuallyEditedKeys?.has(`${room.id}:proctor`)) {
      const picked = pickAvailableStaff(
        proctorOptions,
        usedStaffIds,
        busyStaffIds,
        room.examinerUserId,
      )
      if (picked) {
        nextProctor = picked.userId
        usedStaffIds.add(picked.userId)
        filledSlots += 1
        changed = true
      } else {
        remainingEmptySlots += 1
      }
    }

    let nextExaminer = room.examinerUserId
    if (!nextExaminer && !manuallyEditedKeys?.has(`${room.id}:examiner`)) {
      const picked = pickAvailableStaff(examinerOptions, usedStaffIds, busyStaffIds, nextProctor)
      if (picked) {
        nextExaminer = picked.userId
        usedStaffIds.add(picked.userId)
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
  existingShifts?: ExamShift[]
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
  onRequestPreparation?: (input: {
    requiredSetCount: number
    deadline: string
    notes: string | null
  }) => Promise<void>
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
  existingShifts = [],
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
  onRequestPreparation,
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
  const inlinePrepPendingRef = useRef(false)
  const manuallyEditedRoomStaffRef = useRef<Set<string>>(new Set())
  const autoSelectedSemesterRef = useRef<string>(shiftForm.courseId ? shiftForm.semesterId : '')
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

  const sortedSemesters = useMemo(() => sortSemestersNewestFirst(semesters), [semesters])
  const existingRoomNames = useMemo(
    () =>
      existingShifts
        .map((shift) => shift.roomLab)
        .filter((room): room is string => Boolean(room && room.trim())),
    [existingShifts],
  )

  useEffect(() => {
    if (!open || !shiftForm.semesterId || isLoadingOfferings) return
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
    existingShifts,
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
        existingShifts,
        shift.startTime,
        shift.endTime,
      )
      const filled = fillShiftRoomsWithAvailableStaff(
        shift.rooms,
        proctorOptions,
        examinerOptions,
        shiftBusy.busyStaffIds,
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
    existingShifts,
    isLoadingLecturers,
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
    const seenExaminers = new Set<string>()
    const dupExaminers = new Set<string>()
    const crossRoleStaff = new Set<string>()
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
        if (seenExaminers.has(room.proctorUserId)) crossRoleStaff.add(room.proctorUserId)
      }
      if (room.examinerUserId) {
        if (seenExaminers.has(room.examinerUserId)) dupExaminers.add(room.examinerUserId)
        else seenExaminers.add(room.examinerUserId)
        if (seenProcs.has(room.examinerUserId)) crossRoleStaff.add(room.examinerUserId)
      }
      if (roomValidations[idx]?.error) missingItems.push(`sức chứa hợp lệ ở ${roomTag}`)
    })

    const hasConflict =
      dupLabs.size > 0 ||
      dupProcs.size > 0 ||
      dupExaminers.size > 0 ||
      crossRoleStaff.size > 0
    return {
      roomValidations,
      seatsTotal,
      duplicateRoomLabs: dupLabs,
      duplicateProctors: dupProcs,
      duplicateExaminers: dupExaminers,
      crossRoleStaff,
      missingItems,
      hasConflict,
      isComplete: missingItems.length === 0 && !hasConflict,
    }
  }

  const shiftAnalyses = shifts.map((item, idx) => analyzeShift(item, idx))
  const activeAnalysis = shiftAnalyses[activeShiftIndex]
  const roomValidations = activeAnalysis.roomValidations
  const totalSeatsInShift = activeAnalysis.seatsTotal
  const duplicateRoomLabs = activeAnalysis.duplicateRoomLabs
  const duplicateProctors = activeAnalysis.duplicateProctors
  const duplicateExaminers = activeAnalysis.duplicateExaminers
  const crossRoleStaff = activeAnalysis.crossRoleStaff
  const anyShiftHasConflict = shiftAnalyses.some((item) => item.hasConflict)
  const allMissingItems = shiftAnalyses.flatMap((item) => item.missingItems)

  const overlappingShiftLabels = shifts.reduce<string[]>((acc, other, idx) => {
    if (other.id === activeShift.id) return acc
    if (!activeShift.startTime || !activeShift.endTime || !other.startTime || !other.endTime) {
      return acc
    }
    const aStart = new Date(activeShift.startTime).getTime()
    const aEnd = new Date(activeShift.endTime).getTime()
    const oStart = new Date(other.startTime).getTime()
    const oEnd = new Date(other.endTime).getTime()
    if (
      Number.isNaN(aStart) ||
      Number.isNaN(aEnd) ||
      Number.isNaN(oStart) ||
      Number.isNaN(oEnd) ||
      aEnd <= aStart ||
      oEnd <= oStart
    ) {
      return acc
    }
    if (aStart < oEnd && oStart < aEnd) {
      acc.push(other.shiftName.trim() || `Ca ${idx + 1}`)
    }
    return acc
  }, [])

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
      existingShifts,
      targetShift.startTime,
      targetShift.endTime,
    )
    const fallbackSeats = targetRooms[targetRooms.length - 1]?.maxSeats || String(DEFAULT_SHIFT_CAPACITY)
    const suggestedName = suggestRoomName(
      targetRooms.map((item) => item.roomLab),
      targetRooms.length,
      targetBusy.busyRoomKeys,
    )
    const usedStaffIds = new Set<string>()
    targetRooms.forEach((room) => {
      if (room.proctorUserId) usedStaffIds.add(room.proctorUserId)
      if (room.examinerUserId) usedStaffIds.add(room.examinerUserId)
    })
    const pickedProctor = pickAvailableStaff(
      proctorOptions,
      usedStaffIds,
      targetBusy.busyStaffIds,
      '',
    )
    if (pickedProctor) usedStaffIds.add(pickedProctor.userId)
    const pickedExaminer = pickAvailableStaff(
      examinerOptions,
      usedStaffIds,
      targetBusy.busyStaffIds,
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
      existingShifts,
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
        targetBusy.busyStaffIds,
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
      setAutoFillNotice('Đã tự điền đầy đủ Giám thị và Giám khảo không trùng nhau cho ca hiện tại.')
    } else {
      setAutoFillNotice('Tất cả các phòng trong ca hiện tại đã có Giám thị và Giám khảo.')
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
      existingShifts,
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
      tabBusy.busyStaffIds,
    )
    const newShift = createShiftGroupRow({
      shiftName: `Ca ${currentShifts.length + 1}`,
      startTime: suggestedTimes.startTime,
      endTime: suggestedTimes.endTime,
      rooms: filled.rooms,
    })
    const nextShifts = [...currentShifts, newShift]
    shiftsRef.current = nextShifts
    onChangeField('shifts', nextShifts)
    onChangeField('activeShiftId', newShift.id)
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

  const applyShiftPlan = (plan: ShiftPlanItem, options: { goToStep2?: boolean } = {}) => {
    if (isCandidateFileBlocking) {
      setStepError(
        candidateImportBusy
          ? 'Đang đọc tệp danh sách thí sinh, vui lòng đợi trong giây lát.'
          : candidateImportError ||
              'Tệp danh sách thí sinh có dòng lỗi hoặc chưa hợp lệ. Hãy kiểm tra lại hoặc gỡ tệp trước khi áp dụng.',
      )
      return
    }
    const usedNames: string[] = []
    const draftRooms = plan.roomCapacities.map((capacity, index) => {
      const existing = rooms[index]
      const roomLab = existing?.roomLab.trim()
        ? existing.roomLab
        : suggestRoomName(usedNames, index, busySchedule.busyRoomKeys)
      usedNames.push(roomLab)
      return existing
        ? { ...existing, roomLab, maxSeats: String(capacity) }
        : createShiftRoomRow({ roomLab, maxSeats: String(capacity) })
    })
    const { rooms: nextRooms } = fillShiftRoomsWithAvailableStaff(
      draftRooms,
      proctorOptions,
      examinerOptions,
      busySchedule.busyStaffIds,
      manuallyEditedRoomStaffRef.current,
    )
    const baseName = plan.label.replace(/\s*\([^)]*\)\s*/g, '').trim()
    updateShifts((current) =>
      current.map((item) =>
        item.id === activeShift.id
          ? {
              ...item,
              shiftName:
                !item.shiftName.trim() || /^Ca \d+/i.test(item.shiftName.trim())
                  ? baseName
                  : item.shiftName,
              rooms: nextRooms,
            }
          : item,
      ),
    )
    if (options.goToStep2) {
      setStep(2)
    }
  }

  const applyAllRecommendedShifts = (
    rec: ShiftRoomRecommendation,
    options: { goToStep2?: boolean } = {},
  ) => {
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
    const defaultWindow = getDefaultShiftWindow(selectedSemester)
    const baseStart = shifts[0]?.startTime || defaultWindow.startTime
    const baseEnd = shifts[0]?.endTime || defaultWindow.endTime
    let prevStart = baseStart
    let prevEnd = baseEnd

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

      const shiftBusy = collectBusyScheduleForWindow(existingShifts, startTime, endTime)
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
        shiftBusy.busyStaffIds,
        manuallyEditedRoomStaffRef.current,
      )
      return createShiftGroupRow({
        shiftName: `Ca ${idx + 1}`,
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
    if (shiftForm.examAttemptType === 'RE') {
      return selectedEligibleCourse?.reSession?.candidateCount ?? 0
    }
    return selectedEligibleCourse?.eligibleStudentCount ?? 0
  })()

  const effectiveStudentSourceLabel = (() => {
    if (candidatePreview && candidatePreview.validCount > 0) {
      return 'từ tệp vừa tải lên'
    }
    if (shiftForm.examAttemptType === 'RE') {
      return selectedEligibleCourse?.reSession?.candidateCount
        ? 'từ danh sách Thi lại đã nhập'
        : ''
    }
    return selectedEligibleCourse
      ? `${selectedEligibleCourse.activeClassCount} lớp trong học kỳ`
      : ''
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

  const plannedRoomMaxSeats = shifts.reduce((maxVal, shift) => {
    for (const room of shift.rooms) {
      const parsed = validateShiftCapacityInput(room.maxSeats, {
        defaultWhenEmpty: DEFAULT_SHIFT_CAPACITY,
      })
      if (parsed.value && parsed.value > maxVal) {
        maxVal = parsed.value
      }
    }
    return maxVal
  }, 0)

  const recommendedRoomMaxSeats =
    recommendation.shifts.length > 0
      ? Math.max(...recommendation.shifts.map((item) => item.maxStudentsPerRoom))
      : DEFAULT_SHIFT_CAPACITY

  const requiredSetsNeeded = Math.max(
    1,
    Math.min(
      50,
      step === 1 && !hasUserCustomizedShifts
        ? recommendedRoomMaxSeats
        : plannedRoomMaxSeats || recommendedRoomMaxSeats,
    ),
  )
  const handedOverSetCount = selectedEligibleCourse?.handedOverExamSetCount ?? 0
  const hasInsufficientExamSets =
    Boolean(selectedCourse && selectedEligibleCourse) && handedOverSetCount < requiredSetsNeeded

  const sameAttemptSessions = selectedCourseSessions.filter(
    (session) => (session.examAttemptType ?? 'FE') === shiftForm.examAttemptType,
  )
  const matchingAttemptSession =
    sameAttemptSessions.find((session) => (session.status ?? '').trim().toLowerCase() === 'scheduled') ??
    sameAttemptSessions[0]
  const isMatchingAttemptNonScheduled = Boolean(
    matchingAttemptSession &&
      (matchingAttemptSession.status ?? '').trim().toLowerCase() !== 'scheduled',
  )
  const canRequestInlinePreparation = Boolean(
    selectedSemester && selectedCourse && !isMatchingAttemptNonScheduled,
  )
  const q7GateGuidance =
    isMatchingAttemptNonScheduled
      ? 'Đợt thi hiện tại không còn ở trạng thái đã lên lịch để gửi yêu cầu chuẩn bị đề.'
      : 'Vui lòng chọn học kỳ và môn thi trước khi gửi yêu cầu chuẩn bị đề.'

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

    if (!Number.isInteger(parsedCount) || parsedCount < 1 || parsedCount > 50) {
      setInlinePrepError('Số bộ đề cần chuẩn bị phải là số nguyên từ 1 đến 50.')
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
  const waveBlockLabel = formatExamWaveBlockLabel(shiftForm.examBlock)

  const goFromStep1ToStep2 = () => {
    setStepError('')
    if (!selectedSemester || !selectedCourse) {
      setStepError('Vui lòng chọn học kỳ và môn thi trước khi tiếp tục.')
      return
    }
    if (candidateFile) {
      if (candidateImportBusy) {
        setStepError('Đang đọc tệp danh sách thí sinh, vui lòng đợi trong giây lát.')
        return
      }
      if (!candidatePreview || !candidatePreview.canCommit || candidatePreview.validCount <= 0) {
        setStepError(
          candidateImportError ||
            'Tệp danh sách thí sinh có dòng lỗi hoặc chưa hợp lệ. Hãy kiểm tra lại hoặc gỡ tệp.',
        )
        return
      }
    }
    if (!hasUserCustomizedShifts && recommendation.recommendedShifts > 0) {
      applyAllRecommendedShifts(recommendation, { goToStep2: true })
      return
    }
    setStep(2)
  }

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
      if (selectedSemester) {
        const startDate = group.startTime.slice(0, 10)
        const semStart = selectedSemester.startDate.slice(0, 10)
        const semEnd = selectedSemester.endDate.slice(0, 10)
        if (startDate < semStart || startDate > semEnd) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${prefix}Ngày bắt đầu ca phải nằm trong thời gian của học kỳ đã chọn.`)
          return
        }
      }

      if (group.rooms.length === 0) {
        onChangeField('activeShiftId', group.id)
        setStepError(`${prefix}Cần ít nhất 1 phòng thi trong ca.`)
        return
      }

      const seenLabs = new Set<string>()
      const seenProctors = new Set<string>()
      const seenExaminers = new Set<string>()
      const seenStaff = new Set<string>()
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
        if (seenStaff.has(room.proctorUserId)) {
          onChangeField('activeShiftId', group.id)
          setStepError(
            `${roomLabel}: Cán bộ này đã được phân công làm Giám khảo ở phòng khác trong cùng ca.`,
          )
          return
        }
        seenProctors.add(room.proctorUserId)
        seenStaff.add(room.proctorUserId)

        if (seenExaminers.has(room.examinerUserId)) {
          onChangeField('activeShiftId', group.id)
          setStepError(`${roomLabel}: Giám khảo này đã được phân công chấm phòng khác trong cùng ca.`)
          return
        }
        if (seenStaff.has(room.examinerUserId)) {
          onChangeField('activeShiftId', group.id)
          setStepError(
            `${roomLabel}: Cán bộ này đã được phân công làm Giám thị ở phòng khác trong cùng ca.`,
          )
          return
        }
        seenExaminers.add(room.examinerUserId)
        seenStaff.add(room.examinerUserId)
      }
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
    onSubmit(event)
  }

  const submitLabel = busy
    ? 'Đang tạo ca…'
    : !selectedCourse
      ? 'Chọn môn để tạo ca'
      : 'Tạo ca thi'

  const combinedError = stepError || error

  const wizardSteps: Array<{ id: 1 | 2 | 3; label: string }> = [
    { id: 1, label: 'Chọn môn & Thí sinh' },
    { id: 2, label: 'Lịch ca & Phòng thi' },
    { id: 3, label: 'Xác nhận & Tạo' },
  ]

  const step1Missing: string[] = []
  if (!selectedSemester) step1Missing.push('Học kỳ')
  if (!selectedCourse) step1Missing.push('Môn thi')
  if (candidateFile && !candidateImportBusy && !candidatePreview?.canCommit) {
    step1Missing.push('tệp danh sách thí sinh hợp lệ')
  }

  const seatShortfallForFile = Boolean(
    candidateFile &&
      candidatePreview?.canCommit &&
      effectiveSeatsForAutoAllocate < candidatePreview.validCount,
  )

  const readinessBanner = (() => {
    if (step === 1) {
      if (step1Missing.length > 0) {
        return {
          tone: 'amber' as const,
          text: `Bước 1/3 · Còn thiếu: ${step1Missing.join(', ')}.`,
        }
      }
      return {
        tone: 'green' as const,
        text: `Bước 1/3 · Đã chọn ${selectedCourse?.courseCode} (${attemptLabel} · ${waveBlockLabel}) — sẵn sàng sang Bước 2.`,
      }
    }
    if (step === 2) {
      if (anyShiftHasConflict) {
        return {
          tone: 'amber' as const,
          text: 'Bước 2/3 · Có phòng thi hoặc nhân sự bị trùng trong cùng ca — hãy điều chỉnh trước khi tiếp tục.',
        }
      }
      if (seatShortfallForFile && candidatePreview) {
        return {
          tone: 'amber' as const,
          text: `Bước 2/3 · Chưa đủ ghế: đang có ${totalSeatsAllShifts}/${candidatePreview.validCount} ghế cho danh sách thí sinh đã tải.`,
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
      text: `Bước 3/3 · Tất cả thông tin đã đầy đủ (${totalShiftsCount} ca · ${totalRoomsAllShifts} phòng · ${totalSeatsAllShifts} ghế). Nhấn “Tạo ca thi” để hoàn tất.`,
    }
  })()

  return (
    <>
    <FormDialog
      open={open}
      align="center"
      size="xl"
      maxHeight="max-h-[min(92dvh,860px)]"
      eyebrow="TẠO CA THI CHÍNH THỨC"
      title="Tạo ca thi"
      icon={CalendarDays}
      busy={busy || inlinePrepBusy}
      onClose={() => !busy && !inlinePrepBusy && onClose()}
      footer={
        <DialogFooter className="flex-wrap items-center justify-between gap-3 bg-white">
          <div className="text-xs font-semibold text-[#1E3A5F]">
            {step > 1 || totalShiftsCount > 1 || totalRoomsAllShifts > 1 || candidatePreview ? (
              <span>
                Tổng:{' '}
                <strong className="text-[#0F2854]">
                  {totalShiftsCount} ca · {totalRoomsAllShifts} phòng · {totalSeatsAllShifts} ghế
                </strong>
                {effectiveStudentCount > 0 ? (
                  <span
                    className={
                      candidateFile && effectiveSeatsForAutoAllocate < effectiveStudentCount
                        ? 'ml-1 font-bold text-[#a43d4b]'
                        : 'ml-1 font-bold text-[#1C4D8D]'
                    }
                  >
                    / {effectiveStudentCount} SV
                  </span>
                ) : null}
              </span>
            ) : (
              <span>Bước 1 / 3 · Chọn học kỳ, đợt thi và môn thi</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {step === 1 ? (
              <>
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={onClose}
                  disabled={busy}
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={goFromStep1ToStep2}
                  disabled={
                    busy ||
                    candidateImportBusy ||
                    !selectedSemester ||
                    !selectedCourse ||
                    Boolean(candidateFile && !candidatePreview?.canCommit)
                  }
                  className={ds.primaryButton}
                >
                  Tiếp tục: Cấu hình ca &amp; phòng <ArrowRight className="size-4" />
                </button>
              </>
            ) : step === 2 ? (
              <>
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => {
                    setStepError('')
                    setStep(1)
                  }}
                  disabled={busy}
                >
                  <ArrowLeft className="size-4" /> Quay lại
                </button>
                <button
                  type="button"
                  onClick={goFromStep2ToStep3}
                  disabled={busy || anyShiftHasConflict}
                  className={ds.primaryButton}
                >
                  Tiếp tục: Xem lại <ArrowRight className="size-4" />
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => {
                    setStepError('')
                    setStep(2)
                  }}
                  disabled={busy}
                >
                  <ArrowLeft className="size-4" /> Quay lại chỉnh sửa
                </button>
                <button
                  type="submit"
                  form="create-official-shift-form"
                  disabled={
                    busy ||
                    candidateImportBusy ||
                    !selectedSemester ||
                    !selectedCourse ||
                    anyShiftHasConflict
                  }
                  className={ds.primaryButton}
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
    >
      <form id="create-official-shift-form" onSubmit={handleWizardSubmit} className="grid gap-3.5">
        <nav
          aria-label="Các bước tạo ca thi"
          className="grid grid-cols-3 gap-2 rounded-2xl border border-[#9EB7D2] bg-[#F4F9FD] p-1.5"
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
                className={
                  isCurrent
                    ? 'flex items-center justify-center gap-2 rounded-xl border border-[#1C4D8D] bg-white px-3 py-2 text-xs font-bold text-[#0F2854] shadow-xs'
                    : isCompleted
                      ? 'flex items-center justify-center gap-2 rounded-xl border border-emerald-600 bg-[#effbf5] px-3 py-2 text-xs font-bold text-[#146c54] transition hover:bg-[#e1f6ec]'
                      : 'flex items-center justify-center gap-2 rounded-xl border border-transparent px-3 py-2 text-xs font-semibold text-[#1E3A5F]'
                }
              >
                {isCompleted ? (
                  <CheckCircle2 className="size-4 shrink-0 text-[#146c54]" aria-hidden="true" />
                ) : (
                  <span
                    className={
                      isCurrent
                        ? 'grid size-5 shrink-0 place-items-center rounded-full bg-[#1C4D8D] text-[11px] font-black text-white'
                        : 'grid size-5 shrink-0 place-items-center rounded-full bg-[#dbe7f2] text-[11px] font-bold text-[#0F2854]'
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

        {readinessBanner.tone === 'amber' ? (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center gap-2 rounded-xl border border-[#f2d091] bg-[#fff9eb] px-3.5 py-2 text-xs font-semibold text-[#8c5a00]"
          >
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            <span>{readinessBanner.text}</span>
          </div>
        ) : null}

        {combinedError ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-2.5 text-sm font-semibold text-[#a43d4b]"
          >
            {combinedError}
          </div>
        ) : null}

        {step === 1 ? (
          <section className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-[#F8FBFD] p-4">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#dbeefa] text-[#1C4D8D]">
                <GraduationCap className="size-4" aria-hidden="true" />
              </span>
              <h3 className="text-sm font-black text-[#0F2854]">Chọn môn thi &amp; Đợt thi</h3>
            </div>

            <div className="grid items-start gap-3 lg:grid-cols-3">
              <label
                className="flex min-w-0 flex-col gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="exam-semester"
              >
                Học kỳ *
                <select
                  id="exam-semester"
                  required
                  className={ds.field}
                  value={shiftForm.semesterId}
                  disabled={isLoading}
                  onChange={(event) => onSemesterChange(event.target.value)}
                >
                  <option value="">Chọn học kỳ đang học</option>
                  {sortedSemesters.map((semester) => (
                    <option key={semester.id} value={semester.id}>
                      {semester.name || semester.code} · {semester.code}
                    </option>
                  ))}
                </select>
                {selectedSemester ? (
                  <span className="text-[11px] font-medium text-[#1E3A5F]">
                    {selectedSemester.startDate.slice(0, 10)} – {selectedSemester.endDate.slice(0, 10)}
                  </span>
                ) : null}
              </label>

              <label
                className="flex min-w-0 flex-col gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="exam-attempt-type"
              >
                Đợt thi *
                <select
                  id="exam-attempt-type"
                  required
                  className={ds.field}
                  value={toExamWaveKey(shiftForm.examAttemptType, shiftForm.examBlock)}
                  disabled={isLoading}
                  onChange={(event) => {
                    const parsed = parseExamWaveKey(event.target.value)
                    onChangeField('examAttemptType', parsed.examAttemptType)
                    onChangeField('examBlock', parsed.examBlock)
                  }}
                >
                  <optgroup label="Học kỳ chính (10 tuần)">
                    <option value="FE_B10W">Thi lần 1 · Học kỳ chính</option>
                    <option value="RE_B10W">Thi lại · Học kỳ chính</option>
                  </optgroup>
                  <optgroup label="Học kỳ rút gọn (3 tuần)">
                    <option value="FE_B3W">Thi lần 1 · Học kỳ rút gọn</option>
                    <option value="RE_B3W">Thi lại · Học kỳ rút gọn</option>
                  </optgroup>
                </select>
              </label>

              <label
                className="flex min-w-0 flex-col gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="exam-course"
              >
                Môn thi trong học kỳ *
                <select
                  id="exam-course"
                  required
                  className={ds.field}
                  value={shiftForm.courseId}
                  disabled={!shiftForm.semesterId || isLoadingOfferings}
                  onChange={(event) => {
                    autoSelectedSemesterRef.current = shiftForm.semesterId
                    if (event.target.value === shiftForm.courseId) return
                    onCourseChange(event.target.value)
                  }}
                >
                  <option value="">
                    {isLoadingOfferings
                      ? 'Đang tải danh sách môn…'
                      : 'Chọn môn đã được đưa vào học kỳ'}
                  </option>
                  {offerings.map((offering) => (
                    <option key={offering.courseId} value={offering.courseId}>
                      {offering.courseCode} — {offering.courseName}
                    </option>
                  ))}
                </select>
                {offeringsError ? (
                  <span className="text-[11px] font-semibold text-[#a43d4b]">{offeringsError}</span>
                ) : null}
                {!offeringsError &&
                shiftForm.semesterId &&
                !isLoadingOfferings &&
                offerings.length === 0 ? (
                  <span className="text-[11px] font-medium text-[#1E3A5F]">
                    Học kỳ này chưa có môn được mở.
                  </span>
                ) : null}
              </label>
            </div>

            {selectedCourse ? (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#bcd6ef] bg-white p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <CheckCircle2 className="size-4 shrink-0 text-[#146c54]" aria-hidden="true" />
                      <strong className="text-sm text-[#0F2854]">
                        {selectedCourse.courseCode} · {selectedCourse.courseName}
                      </strong>
                      {selectedCourseSessions.length > 0 ? (
                        <span className="rounded-full border border-[#9EB7D2] bg-[#eef7fd] px-2.5 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
                          {selectedCourseSessions.length} đợt thi đã mở
                        </span>
                      ) : null}
                    </div>
                    {recommendation.recommendedShifts > 0 ? (
                      <button
                        type="button"
                        disabled={busy || isCandidateFileBlocking}
                        onClick={() => applyAllRecommendedShifts(recommendation, { goToStep2: true })}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1C4D8D] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#163f75] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Áp dụng đề xuất &amp; sang Bước 2 <ArrowRight className="size-3.5" />
                      </button>
                    ) : null}
                  </div>

                  <div className="mt-2.5 grid gap-2 sm:grid-cols-3">
                    <div className="rounded-lg border border-[#dbe8f5] bg-[#F8FBFD] px-3 py-2">
                      <span className="block text-[11px] font-bold text-[#1E3A5F]">
                        Sinh viên dự kiến
                      </span>
                      <strong className="mt-0.5 block text-sm font-black text-[#0F2854]">
                        {effectiveStudentCount} SV
                        {effectiveStudentSourceLabel ? (
                          <span className="ml-1 text-[11px] font-semibold text-[#1E3A5F]">
                            ({effectiveStudentSourceLabel})
                          </span>
                        ) : null}
                      </strong>
                    </div>
                    <div
                      className={
                        hasInsufficientExamSets && !existingPreparation
                          ? 'rounded-lg border border-[#edd08b] bg-[#fffaf0] px-3 py-2'
                          : 'rounded-lg border border-[#dbe8f5] bg-[#F8FBFD] px-3 py-2'
                      }
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="block text-[11px] font-bold text-[#1E3A5F]">
                            Bộ đề đã bàn giao
                          </span>
                          <strong
                            className={
                              hasInsufficientExamSets && !existingPreparation
                                ? 'mt-0.5 block text-sm font-black text-[#8c5a00]'
                                : 'mt-0.5 block text-sm font-black text-[#0F2854]'
                            }
                          >
                            {selectedEligibleCourse
                              ? `${handedOverSetCount} / ${requiredSetsNeeded} bộ đề`
                              : `${handedOverSetCount} bộ đề`}
                          </strong>
                        </div>
                        {hasInsufficientExamSets && !existingPreparation && onRequestPreparation ? (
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
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <Send className="size-3" aria-hidden="true" />
                            Yêu cầu TBM
                          </button>
                        ) : null}
                      </div>
                      {hasInsufficientExamSets &&
                      !existingPreparation &&
                      onRequestPreparation &&
                      !canRequestInlinePreparation ? (
                        <span className="mt-1 block text-[11px] font-medium text-[#8c5a00]">
                          {q7GateGuidance}
                        </span>
                      ) : null}
                      {existingPreparation ? (
                        <span className="mt-1 block text-[11px] font-semibold text-[#146c54]">
                          Đã yêu cầu {existingPreparation.requiredSetCount} đề ·{' '}
                          {formatPreparationStatusLabel(existingPreparation.status)}
                        </span>
                      ) : null}
                    </div>
                    <div className="rounded-lg border border-[#dbe8f5] bg-[#F8FBFD] px-3 py-2">
                      <span className="block text-[11px] font-bold text-[#1E3A5F]">
                        Đề xuất chia phòng
                      </span>
                      <strong className="mt-0.5 block text-sm font-black text-[#1C4D8D]">
                        {recommendation.recommendedShifts > 0
                          ? `${recommendation.recommendedShifts} ca · ${recommendation.totalRooms} phòng`
                          : 'Mở phòng thủ công (24 SV/phòng)'}
                      </strong>
                    </div>
                  </div>

                  {recommendation.shifts.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {recommendation.shifts.map((shiftPlan) => (
                        <span
                          key={shiftPlan.label}
                          className="inline-flex items-center gap-2 rounded-lg border border-[#cfe2f3] bg-[#F4F9FD] px-2.5 py-1 text-[11px] font-semibold text-[#0F2854]"
                        >
                          <span>
                            <strong>{shiftPlan.label}</strong>: {shiftPlan.roomDistributionText} (
                            {shiftPlan.studentsPerShift} SV{shiftPlan.shiftCount > 1 ? '/ca' : ''})
                          </span>
                          <button
                            type="button"
                            disabled={busy || isCandidateFileBlocking}
                            onClick={() => applyShiftPlan(shiftPlan, { goToStep2: true })}
                            className="font-bold text-[#1C4D8D] hover:underline disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Áp dụng
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {onSelectCandidateFile ? (
                  <div className="rounded-xl border border-[#cfe2f3] bg-white px-4 py-3 text-xs text-[#0F2854]">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[#eef7fd] text-[#1C4D8D]">
                          <FileSpreadsheet className="size-4" aria-hidden="true" />
                        </span>
                        <p className="font-bold text-[#0F2854]">
                          Danh sách thí sinh dự thi{' '}
                          <span className="font-medium text-[#1E3A5F]">(tùy chọn)</span>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={candidateFileInputRef}
                          type="file"
                          accept=".xlsx,.xls,.csv"
                          className="sr-only"
                          aria-label="Chọn tệp Excel danh sách thí sinh"
                          onChange={(event) => {
                            const picked = event.target.files?.[0] ?? null
                            onSelectCandidateFile(picked)
                            event.target.value = ''
                          }}
                        />
                        <button
                          type="button"
                          disabled={busy || candidateImportBusy}
                          onClick={() => candidateFileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#4988C4] bg-[#eef7fd] px-3 py-1.5 text-[11px] font-bold text-[#1C4D8D] transition hover:bg-[#dfeffb] disabled:opacity-50"
                        >
                          {candidateImportBusy ? (
                            <LoaderCircle className="size-3.5 animate-spin" />
                          ) : (
                            <Upload className="size-3.5" />
                          )}
                          {candidateFile ? 'Đổi tệp Excel / CSV' : 'Tải lên Excel / CSV'}
                        </button>
                        {candidateFile ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onSelectCandidateFile(null)}
                            className="rounded-lg border border-rose-500 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#a43d4b] transition hover:bg-[#fdecec] disabled:opacity-50"
                          >
                            Gỡ tệp
                          </button>
                        ) : null}
                      </div>
                    </div>

                    {candidateFile ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#1E3A5F]">
                        <span className="rounded-md bg-[#f3f8fd] px-2 py-0.5 font-semibold text-[#0F2854]">
                          {candidateFile.name}
                        </span>
                        {candidateImportBusy ? (
                          <span className="font-semibold text-[#1C4D8D]">
                            Đang đọc và kiểm tra danh sách thí sinh…
                          </span>
                        ) : null}
                      </div>
                    ) : null}

                    {candidateImportError ? (
                      <div
                        role="alert"
                        className="mt-2 rounded-lg border border-[#f3c2c8] bg-[#fdecec] px-3 py-2 text-[11px] font-semibold text-[#a43d4b]"
                      >
                        {candidateImportError}
                      </div>
                    ) : null}

                    {candidatePreview && !candidateImportBusy ? (
                      <div
                        className={
                          candidatePreview.canCommit
                            ? 'mt-2 rounded-lg border border-[#b9e7d5] bg-[#effbf5] px-3 py-2 text-[11px] font-semibold text-[#146c54]'
                            : 'mt-2 rounded-lg border border-[#f2d091] bg-[#fff9eb] px-3 py-2 text-[11px] font-semibold text-[#8c5a00]'
                        }
                      >
                        <p className="font-bold">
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
                  </div>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {step === 2 ? (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#9EB7D2] bg-[#F4F9FD] px-2.5 py-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {shifts.map((shift, idx) => {
                  const analysis = shiftAnalyses[idx]
                  const isActive = shift.id === activeShift.id
                  const tabTitle = shift.shiftName.trim() || `Ca ${idx + 1}`
                  return (
                    <div
                      key={shift.id}
                      className={
                        isActive
                          ? 'inline-flex items-center gap-1.5 rounded-lg border border-[#1C4D8D] bg-white px-2.5 py-1 text-xs font-bold text-[#0F2854] shadow-xs'
                          : 'inline-flex items-center gap-1.5 rounded-lg border border-transparent bg-transparent px-2.5 py-1 text-xs font-semibold text-[#1E3A5F] hover:bg-white'
                      }
                    >
                      <button
                        type="button"
                        onClick={() => onChangeField('activeShiftId', shift.id)}
                        className="inline-flex items-center gap-1.5"
                      >
                        {analysis.isComplete ? (
                          <CheckCircle2 className="size-3.5 text-[#146c54]" aria-hidden="true" />
                        ) : (
                          <AlertCircle className="size-3.5 text-[#855209]" aria-hidden="true" />
                        )}
                        <span>{tabTitle}</span>
                        <span className="rounded-full bg-[#eef6fd] px-1.5 py-0.5 text-[10px] font-bold text-[#1C4D8D]">
                          {shift.rooms.length} phòng · {analysis.seatsTotal} ghế
                        </span>
                      </button>
                      {shifts.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => removeShiftTab(shift.id)}
                          disabled={busy}
                          aria-label={`Xóa ${tabTitle}`}
                          className="ml-0.5 rounded-md p-0.5 text-[#1E3A5F] transition hover:bg-[#fdecec] hover:text-[#a43d4b]"
                        >
                          <X className="size-3.5" />
                        </button>
                      ) : null}
                    </div>
                  )
                })}
                <button
                  type="button"
                  onClick={addShiftTab}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-[#4988C4] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#e6f3fc] disabled:opacity-50"
                >
                  <Plus className="size-3.5" /> Thêm ca
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-[#1E3A5F]">
                <span>
                  <strong className="text-[#0F2854]">{selectedCourse?.courseCode}</strong> ·{' '}
                  {attemptLabel}
                  {effectiveStudentCount > 0 ? ` · ${effectiveStudentCount} SV` : ''}
                </span>
                {recommendation.recommendedShifts > 0 ? (
                  <button
                    type="button"
                    onClick={() => applyAllRecommendedShifts(recommendation)}
                    className="rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:bg-[#eef7fd]"
                  >
                    Theo đề xuất
                  </button>
                ) : null}
              </div>
            </div>

            <section className="space-y-2.5 rounded-2xl border border-[#9EB7D2] bg-white p-3">
              {overlappingShiftLabels.length > 0 ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-[#f2d091] bg-[#fff9eb] px-3 py-2 text-xs font-semibold text-[#8c5a00]"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <p>
                    Trùng khung giờ với <strong>{overlappingShiftLabels.join(', ')}</strong> — không
                    dùng trùng phòng hoặc Giám thị.
                  </p>
                </div>
              ) : null}

              <label
                className="grid max-w-xs gap-1 text-xs font-bold text-[#1E3A5F]"
                htmlFor="shift-name"
              >
                Tên ca *
                <input
                  id="shift-name"
                  required
                  placeholder={`VD: Ca ${activeShiftIndex + 1}`}
                  className={ds.field}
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

            <section className="rounded-2xl border border-[#9EB7D2] bg-white p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#dbeefa] text-[#1C4D8D]">
                    <DoorOpen className="size-4" aria-hidden="true" />
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-black text-[#0F2854]">
                      Phòng thi ({roomCount} phòng · {totalSeatsInShift} ghế)
                    </h3>
                  </div>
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
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#14765e] bg-[#effbf5] px-2.5 py-1.5 text-xs font-bold text-[#146c54] transition hover:bg-[#dff6ec] disabled:opacity-50"
                  >
                    <Wand2 className="size-3.5" aria-hidden="true" /> Tự điền nhanh Giám thị &amp;
                    Giám khảo
                  </button>
                  {activeShiftIndex > 0 ? (
                    <button
                      type="button"
                      onClick={copyFromFirstShift}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 py-1.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#eef7fd] disabled:opacity-50"
                    >
                      <Copy className="size-3.5" /> Dùng lại từ Ca 1
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={addRoomRow}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#4988C4] bg-[#eef7fd] px-2.5 py-1.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#dfeffb] disabled:opacity-50"
                  >
                    <Plus className="size-3.5" /> Thêm phòng
                  </button>
                </div>
              </div>

              {autoFillNotice ? (
                <p className="mb-2.5 rounded-lg border border-[#b7e4cf] bg-[#effaf6] px-3 py-1.5 text-xs font-semibold text-[#146c54]">
                  {autoFillNotice}
                </p>
              ) : null}

              {duplicateRoomLabs.size > 0 ||
              duplicateProctors.size > 0 ||
              duplicateExaminers.size > 0 ||
              crossRoleStaff.size > 0 ? (
                <div
                  role="alert"
                  className="mb-2.5 flex items-start gap-2 rounded-xl border border-[#f2d091] bg-[#fff9eb] px-3 py-2 text-xs font-semibold text-[#8c5a00]"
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
                    {duplicateExaminers.size > 0 ? (
                      <p>
                        Một Giám khảo không thể chấm đồng thời 2 phòng trong cùng khung giờ. Hãy chọn
                        Giám khảo khác cho từng phòng.
                      </p>
                    ) : null}
                    {crossRoleStaff.size > 0 ? (
                      <p>
                        Một cán bộ không thể vừa làm Giám thị vừa làm Giám khảo ở hai phòng cùng ca.
                      </p>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <div className="space-y-2">
                {rooms.map((room, index) => {
                  const capacityCheck = roomValidations[index]
                  const isProctorDuplicate =
                    room.proctorUserId !== '' &&
                    (duplicateProctors.has(room.proctorUserId) ||
                      crossRoleStaff.has(room.proctorUserId))
                  const isExaminerDuplicate =
                    room.examinerUserId !== '' &&
                    (duplicateExaminers.has(room.examinerUserId) ||
                      crossRoleStaff.has(room.examinerUserId))
                  const proctorBusyLabel = room.proctorUserId
                    ? busySchedule.busyStaffLabels.get(room.proctorUserId)
                    : undefined
                  const examinerBusyLabel = room.examinerUserId
                    ? busySchedule.busyStaffLabels.get(room.examinerUserId)
                    : undefined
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
                      className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-2.5"
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black tracking-[0.04em] text-[#1C4D8D] uppercase">
                          Phòng {index + 1}
                        </span>
                        {roomCount > 1 ? (
                          <button
                            type="button"
                            onClick={() => removeRoomRow(room.id)}
                            disabled={busy}
                            aria-label={`Xóa phòng ${index + 1}`}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-bold text-[#a43d4b] transition hover:bg-[#fdecec] disabled:opacity-50"
                          >
                            <Trash2 className="size-3.5" /> Xóa
                          </button>
                        ) : null}
                      </div>

                      <div className="grid items-start gap-2.5 md:grid-cols-[minmax(0,1fr)_minmax(0,0.65fr)_minmax(0,1.25fr)_minmax(0,1.25fr)]">
                        <label
                          className="flex min-w-0 flex-col gap-1 text-xs font-bold text-[#1E3A5F]"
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
                          className="flex min-w-0 flex-col gap-1 text-xs font-bold text-[#1E3A5F]"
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
                            className={ds.field}
                            value={room.maxSeats}
                            onChange={(event) =>
                              updateRoomField(room.id, 'maxSeats', event.target.value)
                            }
                          />
                          {room.maxSeats.trim() !== '' && capacityCheck.error ? (
                            <span role="alert" className="text-[11px] font-semibold text-[#a43d4b]">
                              {capacityCheck.error}
                            </span>
                          ) : null}
                        </label>

                        <label
                          className="flex min-w-0 flex-col gap-1 text-xs font-bold text-[#1E3A5F]"
                          htmlFor={proctorSelectId}
                        >
                          <span className="whitespace-nowrap">Giám thị *</span>
                          <select
                            id={proctorSelectId}
                            required
                            className={ds.field}
                            value={room.proctorUserId}
                            onChange={(event) =>
                              updateRoomField(room.id, 'proctorUserId', event.target.value)
                            }
                            disabled={
                              !selectedCourse || isLoadingLecturers || proctorOptions.length === 0
                            }
                          >
                            <option value="">
                              {isLoadingLecturers
                                ? 'Đang tải…'
                                : selectedCourse
                                  ? 'Chọn Giám thị'
                                  : 'Chọn môn thi trước'}
                            </option>
                            {proctorOptions.map((candidate) => {
                              const assignedRoomIndex = rooms.findIndex(
                                (other) =>
                                  other.id !== room.id &&
                                  (other.proctorUserId === candidate.userId ||
                                    other.examinerUserId === candidate.userId),
                              )
                              const isTakenInOtherRoom = assignedRoomIndex !== -1
                              const isBusyInOtherShift = busySchedule.busyStaffIds.has(
                                candidate.userId,
                              )
                              return (
                                <option
                                  key={`proctor-${room.id}-${candidate.userId}`}
                                  value={candidate.userId}
                                  disabled={
                                    candidate.userId === room.examinerUserId || isTakenInOtherRoom
                                  }
                                >
                                  {candidate.fullName}
                                  {candidate.detail ? ` · ${candidate.detail}` : ''}
                                  {isTakenInOtherRoom
                                    ? ` (Đã coi Phòng ${assignedRoomIndex + 1})`
                                    : ''}
                                  {isBusyInOtherShift ? ' — Bận ca khác cùng giờ' : ''}
                                </option>
                              )
                            })}
                          </select>
                          {isProctorDuplicate ? (
                            <span className="text-[11px] font-semibold text-[#a43d4b]">
                              Giám thị trùng phòng khác
                            </span>
                          ) : proctorBusyLabel ? (
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-[#9a630a]">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              Đang bận ca khác cùng giờ ({proctorBusyLabel})
                            </span>
                          ) : null}
                        </label>

                        <label
                          className="flex min-w-0 flex-col gap-1 text-xs font-bold text-[#1E3A5F]"
                          htmlFor={examinerSelectId}
                        >
                          <span className="whitespace-nowrap">Giám khảo *</span>
                          <select
                            id={examinerSelectId}
                            required
                            className={ds.field}
                            value={room.examinerUserId}
                            onChange={(event) =>
                              updateRoomField(room.id, 'examinerUserId', event.target.value)
                            }
                            disabled={
                              !selectedCourse || isLoadingLecturers || examinerOptions.length === 0
                            }
                          >
                            <option value="">
                              {isLoadingLecturers
                                ? 'Đang tải…'
                                : selectedCourse
                                  ? 'Chọn Giám khảo'
                                  : 'Chọn môn thi trước'}
                            </option>
                            {examinerOptions.map((candidate) => {
                              const assignedRoomIndex = rooms.findIndex(
                                (other) =>
                                  other.id !== room.id &&
                                  (other.examinerUserId === candidate.userId ||
                                    other.proctorUserId === candidate.userId),
                              )
                              const isTakenInOtherRoom = assignedRoomIndex !== -1
                              const isBusyInOtherShift = busySchedule.busyStaffIds.has(
                                candidate.userId,
                              )
                              return (
                                <option
                                  key={`examiner-${room.id}-${candidate.userId}`}
                                  value={candidate.userId}
                                  disabled={
                                    candidate.userId === room.proctorUserId || isTakenInOtherRoom
                                  }
                                >
                                  {candidate.fullName}
                                  {candidate.detail ? ` · ${candidate.detail}` : ''}
                                  {isTakenInOtherRoom
                                    ? ` (Đã chấm Phòng ${assignedRoomIndex + 1})`
                                    : ''}
                                  {isBusyInOtherShift ? ' — Bận ca khác cùng giờ' : ''}
                                </option>
                              )
                            })}
                          </select>
                          {isExaminerDuplicate ? (
                            <span className="text-[11px] font-semibold text-[#a43d4b]">
                              Giám khảo trùng phòng khác
                            </span>
                          ) : examinerBusyLabel ? (
                            <span className="flex items-center gap-1 text-[11px] font-semibold text-[#9a630a]">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              Đang bận ca khác cùng giờ ({examinerBusyLabel})
                            </span>
                          ) : null}
                        </label>
                      </div>
                    </div>
                  )
                })}
              </div>

              {selectedCourse ? (
                <div className="mt-2 flex justify-end text-[11px] font-semibold text-[#1E3A5F]">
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
        ) : null}

        {step === 3 ? (
          <div className="space-y-3">
            <section className="rounded-2xl border border-[#9EB7D2] bg-[#F8FBFD] p-4">
              <div className="mb-3 flex items-center gap-2.5">
                <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#dbeefa] text-[#1C4D8D]">
                  <ClipboardCheck className="size-4" aria-hidden="true" />
                </span>
                <h3 className="text-sm font-black text-[#0F2854]">
                  Xác nhận thông tin trước khi tạo
                </h3>
              </div>

              <dl className="grid gap-3 rounded-xl border border-[#CBD8E6] bg-white p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <dt className="font-bold text-[#1E3A5F]">Học kỳ</dt>
                  <dd className="mt-0.5 font-bold text-[#0F2854]">
                    {selectedSemester?.name || selectedSemester?.code} ({selectedSemester?.code})
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-[#1E3A5F]">Đợt thi</dt>
                  <dd className="mt-0.5 font-bold text-[#0F2854]">
                    {attemptLabel} · {waveBlockLabel}
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-[#1E3A5F]">Môn thi</dt>
                  <dd className="mt-0.5 font-bold text-[#0F2854]">
                    {selectedCourse?.courseCode} · {selectedCourse?.courseName}
                  </dd>
                </div>
                <div>
                  <dt className="font-bold text-[#1E3A5F]">Danh sách thí sinh</dt>
                  <dd className="mt-0.5 font-bold text-[#146c54]">
                    {candidateFile && candidatePreview?.canCommit
                      ? `${candidatePreview.validCount} SV (${candidateFile.name}) · Tự chia phòng ngẫu nhiên${
                          hasInsufficientExamSets
                            ? ' (phát đề sau khi TBM bàn giao)'
                            : shiftForm.assignHandedOverExamSets
                              ? ' & phát bộ đề đã bàn giao'
                              : ''
                        }`
                      : 'Không đính kèm tệp (mở phòng trống)'}
                  </dd>
                </div>
              </dl>

              {hasInsufficientExamSets && onRequestPreparation ? (
                existingPreparation ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#b9e7d5] bg-[#effbf5] px-3.5 py-2.5 text-xs font-semibold text-[#146c54]">
                    <span>
                      Đã gửi yêu cầu TBM chuẩn bị {existingPreparation.requiredSetCount} bộ đề (
                      {formatPreparationStatusLabel(existingPreparation.status)}).
                    </span>
                  </div>
                ) : (
                  <div className="mt-3 space-y-1.5 rounded-xl border border-[#edd08b] bg-[#fffaf0] px-3.5 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#8c5a00]">
                        Hiện có {handedOverSetCount}/{requiredSetsNeeded} bộ đề đã bàn giao (tối đa{' '}
                        {requiredSetsNeeded} SV/phòng).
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
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#1C4D8D] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#163f75] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Send className="size-3.5" aria-hidden="true" />
                        Yêu cầu TBM làm đề
                      </button>
                    </div>
                    {!canRequestInlinePreparation ? (
                      <p className="text-[11px] font-medium text-[#8c5a00]">{q7GateGuidance}</p>
                    ) : null}
                  </div>
                )
              ) : null}

              {candidateFile && candidatePreview?.canCommit && !hasInsufficientExamSets ? (
                <label className="mt-3 flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#7290B0] bg-white px-3.5 py-2.5 text-xs font-bold text-[#0F2854]">
                  <input
                    type="checkbox"
                    checked={shiftForm.assignHandedOverExamSets}
                    disabled={busy}
                    onChange={(event) =>
                      onChangeField('assignHandedOverExamSets', event.target.checked)
                    }
                    className="size-4 shrink-0 accent-[#1C4D8D]"
                  />
                  <span>Phát bộ đề đã bàn giao không trùng ngay khi chia phòng</span>
                </label>
              ) : null}
            </section>

            <section className="space-y-2.5 rounded-2xl border border-[#9EB7D2] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-black text-[#0F2854]">
                  Danh sách ca &amp; phòng sẽ tạo ({totalShiftsCount} ca · {totalRoomsAllShifts}{' '}
                  phòng · {totalSeatsAllShifts} ghế)
                </h3>
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  disabled={busy}
                  className="text-xs font-bold text-[#1C4D8D] hover:underline"
                >
                  Chỉnh sửa ca / phòng
                </button>
              </div>

              <div className="space-y-2.5">
                {shifts.map((shift, sIdx) => (
                  <div
                    key={shift.id}
                    className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3 text-xs"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="font-black text-[#0F2854]">
                        {shift.shiftName.trim() || `Ca ${sIdx + 1}`}
                      </span>
                      <span className="font-semibold text-[#1E3A5F]">
                        {formatShiftTimeSummaryVi(shift.startTime, shift.endTime) ||
                          `${shift.startTime.replace('T', ' ')} → ${shift.endTime.replace('T', ' ')}`}
                      </span>
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-[#e2edf5] bg-white">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#F4F9FD] text-[11px] font-bold text-[#1E3A5F]">
                          <tr>
                            <th className="px-3 py-2">Tên phòng</th>
                            <th className="px-3 py-2">Sức chứa</th>
                            <th className="px-3 py-2">Giám thị</th>
                            <th className="px-3 py-2">Giám khảo</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#CBD8E6]">
                          {shift.rooms.map((room) => (
                            <tr key={room.id}>
                              <td className="px-3 py-2 font-bold text-[#0F2854]">{room.roomLab}</td>
                              <td className="px-3 py-2 font-semibold text-[#1C4D8D]">
                                {room.maxSeats} ghế
                              </td>
                              <td className="px-3 py-2 font-medium text-[#1E3A5F]">
                                {resolveStaffName(room.proctorUserId, proctorOptions)}
                              </td>
                              <td className="px-3 py-2 font-medium text-[#1E3A5F]">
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
              className={ds.outlineButton}
              disabled={inlinePrepBusy}
              onClick={() => setInlinePrepOpen(false)}
            >
              Hủy
            </button>
            <button
              type="submit"
              form="inline-request-prep-form"
              className={ds.primaryButton}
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
              className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3.5 py-2.5 text-xs font-semibold text-[#a43d4b]"
            >
              {inlinePrepError}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <label
              htmlFor="inline-prep-sets"
              className="grid gap-1.5 text-xs font-bold text-[#0F2854]"
            >
              Số bộ đề cần chuẩn bị *
              <input
                id="inline-prep-sets"
                type="number"
                min={1}
                max={50}
                step={1}
                disabled={inlinePrepBusy}
                className={ds.field}
                value={inlinePrepSets}
                onChange={(event) => {
                  setInlinePrepSets(event.target.value)
                  if (inlinePrepError) setInlinePrepError('')
                }}
              />
            </label>
            <label
              htmlFor="inline-prep-deadline"
              className="grid gap-1.5 text-xs font-bold text-[#0F2854]"
            >
              Hạn bàn giao bộ đề *
              <input
                id="inline-prep-deadline"
                type="datetime-local"
                disabled={inlinePrepBusy}
                className={ds.field}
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
            className="grid gap-1.5 text-xs font-bold text-[#0F2854]"
          >
            Ghi chú cho Trưởng Bộ môn (tùy chọn)
            <textarea
              id="inline-prep-notes"
              rows={3}
              maxLength={2000}
              disabled={inlinePrepBusy}
              className={`${ds.field} min-h-20 py-2`}
              placeholder={`Cần ${requiredSetsNeeded} bộ đề không trùng cho mỗi phòng thi...`}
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
  onClose: () => void
}

export function CreatedShiftSuccessDialog({ notice, onClose }: CreatedShiftSuccessDialogProps) {
  if (!notice) return null
  return (
    <FormDialog
      open
      align="center"
      size="md"
      titleId="created-shift-success-title"
      eyebrow="CẬP NHẬT LỊCH THI"
      title="Tạo ca thi thành công"
      icon={CheckCircle2}
      onClose={onClose}
      footer={
        <DialogFooter className="justify-end bg-white">
          <button type="button" className={ds.primaryButton} onClick={onClose}>
            Đã hiểu
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-3">
        <div className="rounded-xl border border-[#b9e7d5] bg-[#effbf5] px-4 py-3 text-sm font-semibold text-[#146c54]">
          {notice.allocatedCount && notice.allocatedCount > 0
            ? `Đã tạo ca thi và chia ngẫu nhiên ${notice.allocatedCount} thí sinh vào các phòng.`
            : 'Ca thi đã được lưu và sẵn sàng để tiếp tục phân bổ vé thi.'}
        </div>
        {notice.allocatedRooms && notice.allocatedRooms.length > 0 ? (
          <div className="rounded-xl border border-[#CBD8E6] bg-white p-3.5 text-xs">
            <p className="mb-2 font-bold text-[#1C4D8D]">Kết quả chia phòng ngẫu nhiên</p>
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {notice.allocatedRooms.map((room, idx) => (
                <li
                  key={`${room.roomLab}-${idx}`}
                  className="flex items-center justify-between rounded-lg border border-[#e3eef7] bg-[#F8FBFD] px-3 py-1.5"
                >
                  <span className="font-bold text-[#0F2854]">{room.roomLab}</span>
                  <span className="font-semibold text-[#146c54]">
                    {room.assignedNow}/{room.maxSeats} SV
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <dl className="grid gap-3 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-bold text-[#1E3A5F]">Môn thi</dt>
            <dd className="mt-1 font-bold text-[#0F2854]">{notice.courseCode}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold text-[#1E3A5F]">
              {notice.shiftCount && notice.shiftCount > 1
                ? `Các ca thi (${notice.shiftCount} ca)`
                : 'Tên ca'}
            </dt>
            <dd className="mt-1 font-bold text-[#0F2854]">{notice.shiftName}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold text-[#1E3A5F]">
              {notice.roomCount && notice.roomCount > 1
                ? `Phòng thi (${notice.roomCount} phòng)`
                : 'Tên phòng'}
            </dt>
            <dd className="mt-1 font-bold text-[#0F2854]">{notice.roomLab}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold text-[#1E3A5F]">Thời gian</dt>
            <dd className="mt-1 font-bold text-[#0F2854]">
              {formatShiftTimeSummaryVi(notice.startTime, notice.endTime) ||
                `${notice.startTime} – ${notice.endTime}`}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-bold text-[#1E3A5F]">
              {notice.roomCount && notice.roomCount > 1 ? 'Tổng sức chứa' : 'Sức chứa tối đa'}
            </dt>
            <dd className="mt-1 font-bold text-[#0F2854]">{notice.maxSeats} ghế</dd>
          </div>
        </dl>
      </div>
    </FormDialog>
  )
}
