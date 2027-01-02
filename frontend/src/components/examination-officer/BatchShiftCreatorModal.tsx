import { ShiftKioskPolicyFields } from './ShiftKioskPolicyFields'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Building2, LoaderCircle, Plus, Wand2 } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type {
  BusyScheduleShift,
  CheckInPhotoPolicy,
  ExamShift,
} from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { RECOMMENDED_MAX_ROOMS_PER_SHIFT } from './eoFormatters'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import {
  collectBusyScheduleForWindow,
  DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES,
  getBlueprintDurationError,
  isShiftWindowInsideSemester,
  mergeBusyScheduleSources,
  normalizeRoomKey,
  pickRoundRobinExaminer,
  suggestNextShiftWindowFromExisting,
  toDateTimeLocalValue,
} from './shiftStaffHelpers'
import { ExamRoomSelect } from './ExamRoomSelect'
import { ShiftTimeRangePicker } from './ShiftTimeRangePicker'
import { getNextShiftGroupName, getShiftGroupKey, groupExamShifts } from './shiftGroups'

interface RoomDraftRow {
  roomLab: string
  maxSeats: string
  proctorUserId: string
  examinerUserId: string
}

interface BatchShiftCreatorModalProps {
  open: boolean
  sessionId: string
  contextLabel?: string
  defaultExamDate?: string
  recommendedRooms: number
  blueprintDurationMinutes?: number | null
  requiredBlueprintDurationMinutes?: number | null
  unallocatedStudentCount?: number
  handedOverExamSetCount?: number
  semesterBounds?: {
    startDate?: string
    endDate?: string
    code?: string
  }
  presetShiftGroup?: {
    shiftGroupName: string
    startTime: string
    endTime: string
  } | null
  proctors: ShiftStaffCandidate[]
  examiners: ShiftStaffCandidate[]
  existingShifts?: ExamShift[]
  busySchedules?: BusyScheduleShift[]
  selectedGroup?: { key?: string; name: string; startTime: string; endTime: string }
  onClose: () => void
  onCreated: (groupName: string, createdShifts: ExamShift[]) => Promise<void> | void
}

function suggestBatchRoomLab(
  usedRoomKeys: Set<string>,
  busyRoomKeys: ReadonlySet<string>,
  startIndex: number,
): string {
  let roomNumber = 101 + startIndex
  while (
    usedRoomKeys.has(normalizeRoomKey(`Phòng ${roomNumber}`)) ||
    busyRoomKeys.has(normalizeRoomKey(`Phòng ${roomNumber}`))
  ) {
    roomNumber += 1
  }
  const chosen = `Phòng ${roomNumber}`
  usedRoomKeys.add(normalizeRoomKey(chosen))
  return chosen
}

function pickBatchStaff(
  options: readonly ShiftStaffCandidate[],
  usedStaff: ReadonlySet<string>,
  busyStaffIds: ReadonlySet<string>,
  forbiddenId: string,
): ShiftStaffCandidate | undefined {
  return options.find(
    (candidate) =>
      !usedStaff.has(candidate.userId) &&
      candidate.userId !== forbiddenId &&
      !busyStaffIds.has(candidate.userId),
  )
}

function buildInitialRooms(
  count: number,
  proctors: readonly ShiftStaffCandidate[],
  examiners: readonly ShiftStaffCandidate[],
  busyRoomKeys: ReadonlySet<string>,
  busyProctorIds: ReadonlySet<string>,
  initialExaminerLoads: ReadonlyMap<string, number>,
): RoomDraftRow[] {
  const safeCount = Math.max(1, Math.min(50, count))
  const usedRoomKeys = new Set<string>()
  const usedProctors = new Set<string>()
  const examinerLoads = new Map(initialExaminerLoads)
  return Array.from({ length: safeCount }, (_, index) => {
    const roomLab = suggestBatchRoomLab(usedRoomKeys, busyRoomKeys, index)
    const pickedProctor = pickBatchStaff(proctors, usedProctors, busyProctorIds, '')
    if (pickedProctor) usedProctors.add(pickedProctor.userId)
    const pickedExaminer = pickRoundRobinExaminer(
      examiners,
      examinerLoads,
      pickedProctor?.userId ?? '',
    )
    if (pickedExaminer) {
      examinerLoads.set(pickedExaminer.userId, (examinerLoads.get(pickedExaminer.userId) ?? 0) + 1)
    }
    return {
      roomLab,
      maxSeats: String(DEFAULT_SHIFT_CAPACITY),
      proctorUserId: pickedProctor?.userId ?? '',
      examinerUserId: pickedExaminer?.userId ?? '',
    }
  })
}

export function BatchShiftCreatorModal(props: BatchShiftCreatorModalProps) {
  if (!props.open) return null
  return <BatchShiftCreatorModalContent {...props} />
}

const EMPTY_EXISTING_SHIFTS: ExamShift[] = []
const EMPTY_BUSY_SCHEDULES: BusyScheduleShift[] = []

function BatchShiftCreatorModalContent({
  open,
  sessionId,
  contextLabel,
  defaultExamDate,
  recommendedRooms,
  blueprintDurationMinutes = null,
  requiredBlueprintDurationMinutes = null,
  unallocatedStudentCount = 0,
  handedOverExamSetCount = 0,
  semesterBounds,
  presetShiftGroup: preset,
  proctors,
  examiners,
  existingShifts = EMPTY_EXISTING_SHIFTS,
  busySchedules = EMPTY_BUSY_SCHEDULES,
  selectedGroup: selected,
  onClose,
  onCreated,
}: BatchShiftCreatorModalProps) {
  const selectedGroup = selected ?? (preset ? { ...preset, name: preset.shiftGroupName } : undefined)
  const selectedGroupKey = selectedGroup
    ? (selectedGroup.key ??
      getShiftGroupKey(selectedGroup.startTime, selectedGroup.endTime))
    : undefined
  const effectiveDurationMinutes = Math.max(
    45,
    blueprintDurationMinutes && blueprintDurationMinutes > 0 ? blueprintDurationMinutes : 60,
  )
  const mergedBusyShifts = useMemo(
    () => mergeBusyScheduleSources(existingShifts, busySchedules),
    [busySchedules, existingShifts],
  )
  const initialWindow = selectedGroup
    ? {
        startTime: toDateTimeLocalValue(selectedGroup.startTime),
        endTime: toDateTimeLocalValue(selectedGroup.endTime),
      }
    : suggestNextShiftWindowFromExisting(
        existingShifts.filter((shift) => shift.sessionId === sessionId),
        effectiveDurationMinutes,
        semesterBounds,
        defaultExamDate,
      )
  const [shiftGroupName, setShiftGroupName] = useState(() =>
    selectedGroup?.name?.trim()
      ? selectedGroup.name.trim()
      : getNextShiftGroupName(existingShifts.filter((shift) => shift.sessionId === sessionId)),
  )
  const [startTime, setStartTime] = useState(initialWindow.startTime)
  const [endTime, setEndTime] = useState(initialWindow.endTime)
  const [autoAllocateUnallocated, setAutoAllocateUnallocated] = useState(
    () => unallocatedStudentCount > 0,
  )
  const [assignHandedOverExamSets, setAssignHandedOverExamSets] = useState(
    () => handedOverExamSetCount > 0,
  )
  const [checkInPhotoPolicy, setCheckInPhotoPolicy] = useState<CheckInPhotoPolicy>('REQUIRED_WITH_PROCTOR_FALLBACK')
  const [allowMultipleDisplays, setAllowMultipleDisplays] = useState(false)
  const [enforceUniqueDevice, setEnforceUniqueDevice] = useState(true)
  const [enableKeyboardLockdown, setEnableKeyboardLockdown] = useState(true)
  const [enableFocusMonitoring, setEnableFocusMonitoring] = useState(true)
  const initialRoomCount = Math.max(1, Math.min(50, selectedGroup ? 1 : recommendedRooms || 1))
  const [rooms, setRooms] = useState<RoomDraftRow[]>(() => {
    const initialBusy = collectBusyScheduleForWindow(
      mergedBusyShifts,
      initialWindow.startTime,
      initialWindow.endTime,
    )
    return buildInitialRooms(
      initialRoomCount,
      proctors,
      examiners,
      initialBusy.busyRoomKeys,
      initialBusy.busyProctorIds,
      initialBusy.examinerLoadByUserId,
    )
  })
  const [roomCountInput, setRoomCountInput] = useState(() => String(initialRoomCount))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [showRoomErrors, setShowRoomErrors] = useState(false)
  const [autoFillNotice, setAutoFillNotice] = useState('')
  const submitPendingRef = useRef(false)
  const manuallyEditedStaffRef = useRef<Set<string>>(new Set())

  const existingRoomNames = useMemo(
    () =>
      mergedBusyShifts
        .map((shift) => shift.roomLab)
        .filter((room): room is string => Boolean(room && room.trim())),
    [mergedBusyShifts],
  )

  const busySchedule = useMemo(
    () => collectBusyScheduleForWindow(mergedBusyShifts, startTime, endTime),
    [endTime, mergedBusyShifts, startTime],
  )

  useEffect(() => {
    if (!open || (proctors.length === 0 && examiners.length === 0)) return
    setRooms((current) => {
      const usedProctors = new Set<string>()
      const examinerLoads = new Map(busySchedule.examinerLoadByUserId)
      current.forEach((room) => {
        if (room.proctorUserId) usedProctors.add(room.proctorUserId)
        if (room.examinerUserId) {
          examinerLoads.set(
            room.examinerUserId,
            (examinerLoads.get(room.examinerUserId) ?? 0) + 1,
          )
        }
      })
      let changed = false
      const next = current.map((room, index) => {
        let nextProctor = room.proctorUserId
        let nextExaminer = room.examinerUserId
        if (!nextProctor && !manuallyEditedStaffRef.current.has(`${index}:proctor`)) {
          const picked = pickBatchStaff(
            proctors,
            usedProctors,
            busySchedule.busyProctorIds,
            nextExaminer,
          )
          if (picked) {
            nextProctor = picked.userId
            usedProctors.add(picked.userId)
            changed = true
          }
        }
        if (!nextExaminer && !manuallyEditedStaffRef.current.has(`${index}:examiner`)) {
          const picked = pickRoundRobinExaminer(examiners, examinerLoads, nextProctor)
          if (picked) {
            nextExaminer = picked.userId
            examinerLoads.set(picked.userId, (examinerLoads.get(picked.userId) ?? 0) + 1)
            changed = true
          }
        }
        return nextProctor === room.proctorUserId && nextExaminer === room.examinerUserId
          ? room
          : { ...room, proctorUserId: nextProctor, examinerUserId: nextExaminer }
      })
      return changed ? next : current
    })
  }, [busySchedule.busyProctorIds, busySchedule.examinerLoadByUserId, examiners, open, proctors])

  const applyRoomCount = (nextCount: number, syncInput = true) => {
    const safeCount = Math.max(1, Math.min(50, nextCount))
    setRooms((current) => {
      if (safeCount === current.length) return current
      if (safeCount < current.length) return current.slice(0, safeCount)
      const usedRoomKeys = new Set(
        current.map((room) => normalizeRoomKey(room.roomLab)).filter(Boolean),
      )
      const usedProctors = new Set<string>()
      const examinerLoads = new Map(busySchedule.examinerLoadByUserId)
      current.forEach((room) => {
        if (room.proctorUserId) usedProctors.add(room.proctorUserId)
        if (room.examinerUserId) {
          examinerLoads.set(
            room.examinerUserId,
            (examinerLoads.get(room.examinerUserId) ?? 0) + 1,
          )
        }
      })
      const added = Array.from({ length: safeCount - current.length }, (_, offset) => {
        const roomLab = suggestBatchRoomLab(
          usedRoomKeys,
          busySchedule.busyRoomKeys,
          current.length + offset,
        )
        const pickedProctor = pickBatchStaff(
          proctors,
          usedProctors,
          busySchedule.busyProctorIds,
          '',
        )
        if (pickedProctor) usedProctors.add(pickedProctor.userId)
        const pickedExaminer = pickRoundRobinExaminer(
          examiners,
          examinerLoads,
          pickedProctor?.userId ?? '',
        )
        if (pickedExaminer) {
          examinerLoads.set(
            pickedExaminer.userId,
            (examinerLoads.get(pickedExaminer.userId) ?? 0) + 1,
          )
        }
        return {
          roomLab,
          maxSeats: String(DEFAULT_SHIFT_CAPACITY),
          proctorUserId: pickedProctor?.userId ?? '',
          examinerUserId: pickedExaminer?.userId ?? '',
        }
      })
      return [...current, ...added]
    })
    if (syncInput) {
      setRoomCountInput(String(safeCount))
    }
    if (autoFillNotice) setAutoFillNotice('')
  }

  const autoFillStaff = () => {
    const usedProctors = new Set<string>()
    const examinerLoads = new Map(busySchedule.examinerLoadByUserId)
    rooms.forEach((room) => {
      if (room.proctorUserId) usedProctors.add(room.proctorUserId)
      if (room.examinerUserId) {
        examinerLoads.set(
          room.examinerUserId,
          (examinerLoads.get(room.examinerUserId) ?? 0) + 1,
        )
      }
    })
    const usedRoomKeys = new Set(
      rooms.map((room) => normalizeRoomKey(room.roomLab)).filter(Boolean),
    )

    let filledSlots = 0
    let remainingEmptySlots = 0

    const nextRooms = rooms.map((room, idx) => {
      let nextProctor = room.proctorUserId
      let nextExaminer = room.examinerUserId
      if (!nextProctor) {
        const picked = pickBatchStaff(
          proctors,
          usedProctors,
          busySchedule.busyProctorIds,
          nextExaminer,
        )
        if (picked) {
          nextProctor = picked.userId
          usedProctors.add(picked.userId)
          filledSlots += 1
        } else {
          remainingEmptySlots += 1
        }
      }
      if (!nextExaminer) {
        const picked = pickRoundRobinExaminer(examiners, examinerLoads, nextProctor)
        if (picked) {
          nextExaminer = picked.userId
          examinerLoads.set(picked.userId, (examinerLoads.get(picked.userId) ?? 0) + 1)
          filledSlots += 1
        } else {
          remainingEmptySlots += 1
        }
      }
      return {
        ...room,
        roomLab:
          room.roomLab.trim() || suggestBatchRoomLab(usedRoomKeys, busySchedule.busyRoomKeys, idx),
        proctorUserId: nextProctor,
        examinerUserId: nextExaminer,
      }
    })

    setRooms(nextRooms)
    if (error) setError('')

    if (remainingEmptySlots > 0) {
      setAutoFillNotice(
        filledSlots > 0
          ? `Đã tự điền ${filledSlots} vị trí. Còn ${remainingEmptySlots} vị trí chưa đủ Giám thị/Giám khảo khả dụng không trùng nhau — bạn có thể chọn thủ công.`
          : `Còn ${remainingEmptySlots} vị trí chưa đủ Giám thị/Giám khảo khả dụng không trùng nhau — bạn có thể chọn thủ công.`,
      )
    } else if (filledSlots > 0) {
      setAutoFillNotice('')
      toast.success(
        'Đã tự điền đầy đủ Giám thị không trùng nhau và chia đều Giám khảo cho tất cả các phòng.',
      )
    } else {
      setAutoFillNotice('')
      toast.info('Tất cả các phòng đã có đủ Giám thị và Giám khảo.')
    }
  }

  const updateRoom = <K extends keyof RoomDraftRow>(
    index: number,
    key: K,
    value: RoomDraftRow[K],
  ) => {
    if (key === 'proctorUserId') {
      manuallyEditedStaffRef.current.add(`${index}:proctor`)
    } else if (key === 'examinerUserId') {
      manuallyEditedStaffRef.current.add(`${index}:examiner`)
    }
    setRooms((current) =>
      current.map((room, idx) => (idx === index ? { ...room, [key]: value } : room)),
    )
    if (error) setError('')
    if (autoFillNotice) setAutoFillNotice('')
  }

  const startMs = Date.parse(startTime)
  const endMs = Date.parse(endTime)
  const invalidTimeOrder = endMs <= startMs

  const roomErrors = rooms.map((room) => ({
    roomLab: !room.roomLab.trim() && 'Vui lòng chọn hoặc nhập tên phòng thi.',
    maxSeats: validateShiftCapacityInput(room.maxSeats).error &&
      `Nhập số ghế nguyên từ ${MIN_SHIFT_CAPACITY} đến ${MAX_SHIFT_CAPACITY}.`,
    proctor: !room.proctorUserId && 'Vui lòng chọn giám thị.',
    examiner: !room.examinerUserId && 'Vui lòng chọn giám khảo.',
  }))

  const validateRooms = (): string | null => {
    if (!shiftGroupName.trim()) return 'Vui lòng nhập tên nhóm ca thi.'
    if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
      return 'Vui lòng nhập đầy đủ giờ bắt đầu và giờ kết thúc.'
    }
    const shiftDurationMinutes = (endMs - startMs) / 60_000
    if (shiftDurationMinutes < 45) {
      return `Độ dài ca thi (${Math.floor(shiftDurationMinutes)} phút) phải tối thiểu 45 phút.`
    }
    const blueprintDurationError = getBlueprintDurationError(
      startTime,
      endTime,
      requiredBlueprintDurationMinutes,
    )
    if (blueprintDurationError) return blueprintDurationError
    const semesterCheck = isShiftWindowInsideSemester(startTime, endTime, semesterBounds)
    if (!semesterCheck.valid) {
      return semesterCheck.reason === 'end'
        ? 'Ngày kết thúc ca phải nằm trong thời gian của học kỳ đã chọn.'
        : 'Ngày bắt đầu ca phải nằm trong thời gian của học kỳ đã chọn.'
    }
    const seenRooms = new Set<string>()
    const seenProctors = new Set<string>()
    for (let i = 0; i < rooms.length; i += 1) {
      const room = rooms[i]
      const lab = room.roomLab.trim()
      if (Object.values(roomErrors[i]).some(Boolean)) return null
      const normalizedLab = lab.toLowerCase()
      if (seenRooms.has(normalizedLab)) return `Phòng "${lab}" bị trùng trong cùng khung giờ.`
      seenRooms.add(normalizedLab)
      const busyRoomLabel = busySchedule.busyRoomLabels.get(normalizeRoomKey(lab))
      if (busyRoomLabel) {
        return `Phòng "${lab}" đang trùng hoặc chưa đủ 15 phút chuyển ca với ${busyRoomLabel}.`
      }

      if (room.proctorUserId === room.examinerUserId) {
        return `Phòng "${lab}": Giám thị và Giám khảo không được là cùng một người.`
      }
      if (seenProctors.has(room.proctorUserId)) {
        return `Phòng "${lab}": Giám thị đã được phân công ở phòng khác trong cùng khung giờ.`
      }
      const busyProctorLabel = busySchedule.busyProctorLabels.get(room.proctorUserId)
      if (busyProctorLabel) {
        return `Phòng "${lab}": Giám thị đang bận hoặc chưa đủ 15 phút chuyển ca (${busyProctorLabel}).`
      }
      seenProctors.add(room.proctorUserId)
    }
    return ''
  }

  const totalPlannedSeats = useMemo(
    () =>
      rooms.reduce(
        (sum, room) =>
          sum + (validateShiftCapacityInput(room.maxSeats).value ?? DEFAULT_SHIFT_CAPACITY),
        0,
      ),
    [rooms],
  )
  const canAutoAllocateAllUnallocated =
    unallocatedStudentCount > 0 &&
    totalPlannedSeats >= unallocatedStudentCount &&
    typeof officialExamService.autoAllocateStudents === 'function'

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitPendingRef.current || busy || invalidTimeOrder) return
    const countInput = event.currentTarget.elements.namedItem('roomCount')
    if (countInput instanceof HTMLInputElement && !countInput.validity.valid) {
      countInput.focus()
      setError(`Số phòng phải là số nguyên từ ${countInput.min} đến ${countInput.max}.`)
      return
    }
    const validationError = validateRooms()
    if (validationError === null) {
      setError('')
      setShowRoomErrors(true)
      const firstInvalidField = event.currentTarget.querySelector<HTMLElement>(
        '[data-room-invalid="true"] :is(input:not([type="hidden"]), button, select):enabled',
      )
      firstInvalidField?.focus()
      firstInvalidField?.scrollIntoView?.({ block: 'center' })
      return
    }
    if (validationError) {
      setError(validationError)
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      let latestShifts: ExamShift[]
      try {
        latestShifts = await officialExamService.getShifts({ sessionId })
      } catch (refreshError) {
        setError(userMessage(refreshError, 'Không thể kiểm tra danh sách ca mới nhất. Vui lòng thử lại.'))
        return
      }
      if (selectedGroup) {
        const activeLatestShifts = latestShifts.filter(
          (shift) => shift.status.trim().toLowerCase() !== 'cancelled',
        )
        const latestGroup = groupExamShifts(activeLatestShifts).find(
          (group) => group.key === selectedGroupKey,
        )
        if (
          !latestGroup ||
          latestGroup.hasMixedSchedule ||
          latestGroup.startTime !== selectedGroup.startTime ||
          latestGroup.endTime !== selectedGroup.endTime
        ) {
          setError('Lịch ca đã thay đổi. Vui lòng đóng và mở lại để thêm phòng theo lịch mới nhất.')
          return
        }
      } else {
        const latestName = getNextShiftGroupName(latestShifts)
        if (latestName !== shiftGroupName) {
          setShiftGroupName(latestName)
          setError(`Danh sách ca đã thay đổi. Tên ca mới là ${latestName}; vui lòng kiểm tra rồi lưu lại.`)
          return
        }
      }

      const response = await officialExamService.batchOpenShifts(sessionId, {
        shiftGroupName: shiftGroupName.trim(),
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
        checkInPhotoPolicy,
        allowMultipleDisplays,
        enforceUniqueDevice,
        enableKeyboardLockdown,
        enableFocusMonitoring,
        rooms: rooms.map((room) => ({
          roomLab: room.roomLab.trim(),
          maxSeats:
            validateShiftCapacityInput(room.maxSeats).value ?? DEFAULT_SHIFT_CAPACITY,
          proctorUserId: room.proctorUserId,
          examinerUserId: room.examinerUserId,
        })),
      })
      const createdShiftIds = (response.shifts ?? [])
        .map((shift) => shift.id)
        .filter((id): id is string => Boolean(id))

      if (
        autoAllocateUnallocated &&
        canAutoAllocateAllUnallocated &&
        createdShiftIds.length > 0 &&
        typeof officialExamService.autoAllocateStudents === 'function'
      ) {
        try {
          const alloc = await officialExamService.autoAllocateStudents(sessionId, {
            shiftIds: createdShiftIds,
            assignHandedOverExamSets: handedOverExamSetCount > 0 && assignHandedOverExamSets,
            dryRun: false,
          })
          toast.success(
            `Đã tạo ${response.createdRoomCount} phòng thi (${response.totalCapacityCreated} ghế) và xếp ngẫu nhiên ${alloc.newlyAllocatedCount} thí sinh vào phòng.`,
          )
        } catch (allocError) {
          toast.warning(
            `Đã tạo ${response.createdRoomCount} phòng thi (${response.totalCapacityCreated} ghế), nhưng chưa thể tự xếp thí sinh: ${userMessage(allocError, 'Vui lòng bấm "+ Thêm SV" trên thẻ phòng.')}`,
          )
        }
      } else {
        toast.success(
          `Đã tạo ${response.createdRoomCount} phòng thi (${response.totalCapacityCreated} ghế).`,
        )
      }
      await Promise.resolve(onCreated(shiftGroupName, response.shifts ?? []))
      onClose()
    } catch (submitError) {
      const message = userMessage(submitError, 'Không thể tạo thêm phòng thi.')
      setError(message)
    } finally {
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={open}
      align="center"
      size="2xl"
      variant="calm"
      icon={Building2}
      contextName={contextLabel || (selectedGroup ? 'THÊM PHÒNG' : 'THÊM CA')}
      eyebrow={
        contextLabel
          ? `${contextLabel} · ${selectedGroup ? 'THÊM PHÒNG' : 'THÊM CA'}`
          : selectedGroup
            ? 'THÊM PHÒNG'
            : 'THÊM CA'
      }
      title={selectedGroup ? `Thêm phòng vào ${selectedGroup.name}` : 'Thêm ca thi mới'}
      busy={busy}
      onClose={() => !busy && onClose()}
      footer={
        <DialogFooter variant="calm">
          <button
            type="button"
            className={eoUi.btnOutline}
            disabled={busy}
            onClick={onClose}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="eo-batch-shift-form"
            disabled={busy || invalidTimeOrder}
            className={eoUi.btnPrimary}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
            {busy
              ? 'Đang lưu…'
              : selectedGroup
                ? `Thêm ${rooms.length} phòng vào ${selectedGroup.name}`
                : `Tạo ${shiftGroupName} và ${rooms.length} phòng`}
          </button>
        </DialogFooter>
      }
    >
      <form id="eo-batch-shift-form" noValidate onSubmit={handleSubmit} className="space-y-4">
        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        <div className="space-y-3">
          <label className="grid gap-1.5 text-xs font-semibold text-[#334155]">
            Tên ca thi (tự động)
            <input
              aria-label="Tên ca thi"
              className={eoUi.inputField}
              value={shiftGroupName}
              readOnly
            />
          </label>
          <ShiftTimeRangePicker
            startLabel="Giờ bắt đầu *"
            endLabel="Giờ kết thúc *"
            startAriaLabel="Giờ bắt đầu nhóm ca"
            endAriaLabel="Giờ kết thúc nhóm ca"
            startTime={startTime}
            endTime={endTime}
            mode="create"
            disabled={busy || Boolean(selectedGroup)}
            minDurationMinutes={45}
            recommendedDurationMinutes={blueprintDurationMinutes}
            requiredDurationMinutes={requiredBlueprintDurationMinutes}
            semesterBounds={semesterBounds}
            onChange={(nextStart, nextEnd) => {
              setStartTime(nextStart)
              setEndTime(nextEnd)
              if (error) setError('')
            }}
          />
          <div className="grid min-w-0 gap-1.5 text-xs font-bold text-[#1E3A5F]">
            <span>Xác minh ảnh điểm danh</span>
            <FilterDropMenu
              label="Xác minh ảnh điểm danh"
              value={checkInPhotoPolicy}
              disabled={busy}
              options={[
                {
                  value: 'REQUIRED_WITH_PROCTOR_FALLBACK',
                  label: 'Bắt buộc ảnh, cho phép Giám thị đối chiếu khi camera lỗi',
                },
                {
                  value: 'REQUIRED_PHOTO_ONLY',
                  label: 'Bắt buộc ảnh, không cho phép đối chiếu thay thế',
                },
                { value: 'DISABLED', label: 'Không yêu cầu ảnh điểm danh' },
              ]}
              onChange={(nextPolicy) => setCheckInPhotoPolicy(nextPolicy as CheckInPhotoPolicy)}
              buttonClassName="h-10"
              wrapOptions
            />
            <span className="font-normal text-[#58708D]">
              Chính sách được chụp tại thời điểm mở ca và áp dụng cho mọi phòng trong nhóm ca này.
            </span>
          </div>
          <ShiftKioskPolicyFields
                value={{ allowMultipleDisplays: allowMultipleDisplays, enforceUniqueDevice: enforceUniqueDevice, enableKeyboardLockdown: enableKeyboardLockdown, enableFocusMonitoring: enableFocusMonitoring }}
                disabled={busy}
                onChange={(key, value) => {
                  if (key === 'allowMultipleDisplays') setAllowMultipleDisplays(value as boolean)
                  if (key === 'enforceUniqueDevice') setEnforceUniqueDevice(value as boolean)
                  if (key === 'enableKeyboardLockdown') setEnableKeyboardLockdown(value as boolean)
                  if (key === 'enableFocusMonitoring') setEnableFocusMonitoring(value as boolean)
                }}
              />
        </div>

        <div className={cn(eoUi.insetBox, 'flex flex-wrap items-center justify-between gap-2.5 px-4 py-3')}>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#0F2854]">
              Số phòng (đề xuất {Math.max(1, recommendedRooms)} phòng):
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[1, 2, 3, 4, 5, 6].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyRoomCount(preset)}
                  className={cn(
                    'h-8 min-w-9 rounded-lg border-[1.5px] px-2.5 text-xs font-semibold transition-all duration-150 active:scale-[0.97]',
                    rooms.length === preset
                      ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                      : 'border-[#7AA5D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:bg-[#E4F2FC]',
                  )}
                >
                  {preset}
                </button>
              ))}
              <input
                type="number"
                name="roomCount"
                min={1}
                max={50}
                step={1}
                aria-label="Số lượng phòng"
                className={cn(eoUi.inputField, 'h-8 min-h-8 w-20 text-center text-xs font-semibold')}
                value={roomCountInput}
                onChange={(event) => {
                  const raw = event.target.value
                  setRoomCountInput(raw)
                  const trimmed = raw.trim()
                  if (!trimmed) return
                  const parsed = Number(trimmed)
                  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
                    applyRoomCount(parsed, false)
                  }
                }}
                onBlur={() => {
                  const trimmed = roomCountInput.trim()
                  if (!trimmed) {
                    setRoomCountInput(String(rooms.length))
                    return
                  }
                  const parsed = Number(trimmed)
                  if (!Number.isFinite(parsed)) {
                    setRoomCountInput(String(rooms.length))
                    return
                  }
                  applyRoomCount(Math.trunc(parsed))
                }}
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busy || (proctors.length === 0 && examiners.length === 0)}
            onClick={autoFillStaff}
            className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
          >
            <Wand2 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
            Tự điền nhanh Giám thị &amp; Giám khảo
          </button>
        </div>

        {rooms.length > RECOMMENDED_MAX_ROOMS_PER_SHIFT ? (
          <div
            role="status"
            className={cn(
              eoUi.focusWarn,
              'flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
            )}
          >
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
              <span>
                Ca này đang có <strong>{rooms.length} phòng</strong> (khuyến nghị tối đa{' '}
                {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng/ca). Bạn vẫn có thể giữ nguyên nếu đủ phòng
                máy và Giám thị.
              </span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                const overflowCount = rooms.length - RECOMMENDED_MAX_ROOMS_PER_SHIFT
                applyRoomCount(RECOMMENDED_MAX_ROOMS_PER_SHIFT)
                setAutoFillNotice(
                  `Đã giữ ${RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng cho ca này. Sau khi tạo xong, mở lại "+ Tạo Ca / Phòng" để tạo ${overflowCount} phòng còn lại cho ca kế tiếp (tự nối giờ +${DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES} phút).`,
                )
              }}
              className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
            >
              Giữ {RECOMMENDED_MAX_ROOMS_PER_SHIFT} phòng ở ca này (tách phần dư sang Ca sau)
            </button>
          </div>
        ) : null}

        {autoFillNotice ? (
          <p
            role="status"
            className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-800"
          >
            {autoFillNotice}
          </p>
        ) : null}

        {unallocatedStudentCount > 0 ? (
          <div className={cn(eoUi.insetBox, 'space-y-2 px-4 py-3 text-xs')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#0F2854]">
                Phân bổ thí sinh ngay khi tạo phòng
              </span>
              <span className={eoUi.pillBrand}>
                Còn {unallocatedStudentCount} SV chưa xếp · Đang tạo {totalPlannedSeats} ghế
              </span>
            </div>
            <label
              className={cn(
                'flex items-start gap-2 font-medium text-[#1E3A5F]',
                canAutoAllocateAllUnallocated ? 'cursor-pointer' : 'cursor-not-allowed opacity-70',
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[#1C4D8D]"
                disabled={busy || !canAutoAllocateAllUnallocated}
                checked={autoAllocateUnallocated && canAutoAllocateAllUnallocated}
                onChange={(event) => setAutoAllocateUnallocated(event.target.checked)}
              />
              <span>
                Tự động xếp ngẫu nhiên toàn bộ <strong>{unallocatedStudentCount} thí sinh</strong>{' '}
                chưa có phòng vào các phòng vừa tạo (cân bằng đều).
              </span>
            </label>
            <label
              className={cn(
                'flex items-start gap-2 font-medium text-[#1E3A5F]',
                autoAllocateUnallocated && canAutoAllocateAllUnallocated && handedOverExamSetCount > 0
                  ? 'cursor-pointer'
                  : 'cursor-not-allowed opacity-65',
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-[#1C4D8D]"
                disabled={
                  busy ||
                  !autoAllocateUnallocated ||
                  !canAutoAllocateAllUnallocated ||
                  handedOverExamSetCount <= 0
                }
                checked={
                  handedOverExamSetCount > 0 &&
                  autoAllocateUnallocated &&
                  canAutoAllocateAllUnallocated &&
                  assignHandedOverExamSets
                }
                onChange={(event) => setAssignHandedOverExamSets(event.target.checked)}
              />
              <span>
                Phát bộ đề đã bàn giao ngay khi chia phòng
                {handedOverExamSetCount > 0
                  ? ` (${handedOverExamSetCount} bộ đề đã bàn giao)`
                  : ' (chưa có bộ đề bàn giao ở Bước 3)'}
              </span>
            </label>
            {!canAutoAllocateAllUnallocated ? (
              <p className="text-[11px] font-medium text-amber-800">
                Tổng sức chứa đang tạo ({totalPlannedSeats} ghế) nhỏ hơn {unallocatedStudentCount}{' '}
                thí sinh chưa xếp phòng. Hãy tăng số ghế/thêm phòng để tự động chia hết, hoặc tạo
                phòng trước rồi bấm &ldquo;+ Thêm SV&rdquo; ngay trên thẻ phòng ở Bước 2 để xếp tay.
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="space-y-3">
          {rooms.map((room, index) => {
            const errors = roomErrors[index]
            const seatError = (showRoomErrors || room.maxSeats.trim()) && errors.maxSeats
            const sameShiftRooms = rooms
              .filter((_, otherIdx) => otherIdx !== index)
              .map((other) => other.roomLab)
            const proctorBusyLabel = room.proctorUserId
              ? busySchedule.busyProctorLabels.get(room.proctorUserId)
              : undefined
            const hasFreeProctorForRoom = proctors.some((candidate) => {
              if (candidate.userId === room.examinerUserId) return false
              if (busySchedule.busyProctorIds.has(candidate.userId)) return false
              return !rooms.some(
                (other, otherIdx) =>
                  otherIdx !== index && other.proctorUserId === candidate.userId,
              )
            })
            const hasFreeExaminerForRoom = examiners.some(
              (candidate) => candidate.userId !== room.proctorUserId,
            )

            return (
              <div
                key={index}
                className={cn(eoUi.modalSection, 'space-y-3 p-3.5')}
              >
                <div className="grid items-start gap-3 sm:grid-cols-[minmax(0,1fr)_130px]">
                  <div data-room-invalid={!!errors.roomLab} className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#334155]">
                    <span>Phòng #{index + 1} *</span>
                    <ExamRoomSelect
                      required
                      disabled={busy}
                      ariaLabel={`Tên phòng ${index + 1}`}
                      value={room.roomLab}
                      onChange={(nextRoom) => updateRoom(index, 'roomLab', nextRoom)}
                      existingRooms={existingRoomNames}
                      sameShiftRooms={sameShiftRooms}
                      busyRoomKeys={busySchedule.busyRoomKeys}
                      busyRoomLabels={busySchedule.busyRoomLabels}
                      placeholder={`VD: Phòng ${101 + index}`}
                    />
                    {showRoomErrors && errors.roomLab && <span role="alert" className="text-red-700">{errors.roomLab}</span>}
                  </div>

                  <label data-room-invalid={!!errors.maxSeats} className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#334155]">
                    Ghế ({MIN_SHIFT_CAPACITY}–{MAX_SHIFT_CAPACITY})
                    <input
                      required
                      type="number"
                      min={MIN_SHIFT_CAPACITY}
                      max={MAX_SHIFT_CAPACITY}
                      step={1}
                      aria-label={`Sức chứa phòng ${index + 1}`}
                      aria-invalid={!!seatError}
                      aria-describedby={seatError ? `seat-error-${index}` : undefined}
                      className={eoUi.inputField}
                      value={room.maxSeats}
                      onChange={(event) => updateRoom(index, 'maxSeats', event.target.value)}
                    />
                    {seatError && <span id={`seat-error-${index}`} role="alert" className="text-red-700">{seatError}</span>}
                  </label>
                </div>

                <div className="grid items-start gap-3 sm:grid-cols-2">
                  <div data-room-invalid={!!errors.proctor} className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#334155]">
                    <span>Giám thị phòng {index + 1} *</span>
                    <FilterDropMenu
                      label={`Giám thị phòng ${index + 1}`}
                      value={room.proctorUserId}
                      options={[
                        { value: '', label: 'Chọn Giám thị' },
                        ...proctors.map((candidate) => {
                          const takenIdx = rooms.findIndex(
                            (other, otherIdx) =>
                              otherIdx !== index && other.proctorUserId === candidate.userId,
                          )
                          const isDirectBusy = busySchedule.busyStaffIds.has(candidate.userId)
                          const isTurnaroundBusy =
                            !isDirectBusy && busySchedule.busyProctorIds.has(candidate.userId)
                          const details = [
                            candidate.detail,
                            takenIdx !== -1 ? `Đã coi Phòng #${takenIdx + 1}` : undefined,
                            isDirectBusy
                              ? 'Bận ca khác cùng giờ'
                              : isTurnaroundBusy
                                ? 'Cách ca khác dưới 15 phút'
                                : undefined,
                          ].filter(Boolean)
                          return {
                            value: candidate.userId,
                            label: candidate.fullName,
                            description: details.join(' · ') || undefined,
                            disabled:
                              candidate.userId === room.examinerUserId || takenIdx !== -1,
                          }
                        }),
                      ]}
                      onChange={(nextUserId) => updateRoom(index, 'proctorUserId', nextUserId)}
                      buttonClassName="h-10"
                      wrapOptions
                    />
                    {showRoomErrors && errors.proctor && <span role="alert" className="text-red-700">{errors.proctor}</span>}
                    {proctorBusyLabel ? (
                      <span className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        {busySchedule.busyStaffIds.has(room.proctorUserId)
                          ? `Đang bận ca khác cùng giờ (${proctorBusyLabel})`
                          : `Chưa đủ 15 phút chuyển ca (${proctorBusyLabel})`}
                      </span>
                    ) : !room.proctorUserId && proctors.length > 0 && !hasFreeProctorForRoom ? (
                      <span className="flex items-center gap-1 text-[11px] font-medium text-amber-800">
                        <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                        Không còn Giám thị rảnh trong khung giờ này — hãy đổi giờ ca hoặc chọn thủ công.
                      </span>
                    ) : null}
                  </div>

                  <div data-room-invalid={!!errors.examiner} className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#334155]">
                    <span>Giám khảo phòng {index + 1} *</span>
                    <FilterDropMenu
                      label={`Giám khảo phòng ${index + 1}`}
                      value={room.examinerUserId}
                      options={[
                        { value: '', label: 'Chọn Giám khảo' },
                        ...examiners.map((candidate) => {
                          const otherExaminerRoomCount = rooms.filter(
                            (other, otherIdx) =>
                              otherIdx !== index && other.examinerUserId === candidate.userId,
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
                      onChange={(nextUserId) => updateRoom(index, 'examinerUserId', nextUserId)}
                      buttonClassName="h-10"
                      wrapOptions
                    />
                    {showRoomErrors && errors.examiner && <span role="alert" className="text-red-700">{errors.examiner}</span>}
                    {!room.examinerUserId && examiners.length > 0 && !hasFreeExaminerForRoom ? (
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
      </form>
    </FormDialog>
  )
}
