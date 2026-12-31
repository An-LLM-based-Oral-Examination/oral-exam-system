import { courseService, type ShiftStaffCandidate } from '@/services/course.service'
import { officialExamService } from '@/services/officialExam.service'
import type { BusyScheduleShift, ExamAttemptType, ExamShift } from '@/types/officialExam.types'
import { DEFAULT_SHIFT_KIOSK_POLICY, type ShiftKioskPolicy } from './shiftKioskPolicy'
import { DEFAULT_SHIFT_CAPACITY } from '@/lib/shiftCapacity'
import { getShiftNumber } from './shiftGroups'

export interface CreateShiftRoomRow {
  id: string
  roomLab: string
  maxSeats: string
  proctorUserId: string
  examinerUserId: string
}

export interface CreateShiftGroupRow {
  id: string
  shiftName: string
  startTime: string
  endTime: string
  rooms: CreateShiftRoomRow[]
}

export interface SemesterDateBounds {
  startDate?: string
  endDate?: string
}

let roomRowCounter = 1
let shiftGroupCounter = 1

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function getLocalTodayDate(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

export function formatLocalDateTimeInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function addMinutesToLocalDateTime(localDateTime: string, minutes: number): string {
  if (!localDateTime) return ''
  const parsed = new Date(localDateTime)
  if (Number.isNaN(parsed.getTime())) return ''
  return formatLocalDateTimeInput(new Date(parsed.getTime() + minutes * 60_000))
}

export function computeDurationMinutes(startTime: string, endTime: string): number | null {
  if (!startTime || !endTime) return null
  const start = new Date(startTime)
  const end = new Date(endTime)
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
  const diffMinutes = Math.round((end.getTime() - start.getTime()) / 60_000)
  return diffMinutes > 0 ? diffMinutes : null
}

export function getBlueprintDurationError(
  startTime: string,
  endTime: string,
  requiredDurationMinutes?: number | null,
): string | null {
  if (
    typeof requiredDurationMinutes !== 'number' ||
    !Number.isFinite(requiredDurationMinutes) ||
    requiredDurationMinutes <= 0
  ) {
    return null
  }
  const startMs = new Date(startTime).getTime()
  const endMs = new Date(endTime).getTime()
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) return null
  const actualDurationMinutes = Math.floor((endMs - startMs) / 60_000)
  const requiredDuration = Math.ceil(requiredDurationMinutes)
  if (actualDurationMinutes >= requiredDuration) return null
  return `Thời lượng ca thi (${actualDurationMinutes} phút) ngắn hơn Khung đề đã gắn (${requiredDuration} phút). Hãy tăng thời lượng trước khi lưu.`
}

export function shiftEndPreservingDuration(
  prevStartTime: string,
  prevEndTime: string,
  nextStartTime: string,
  fallbackDurationMinutes = 60,
): string {
  if (!nextStartTime) return ''
  const prevDuration = computeDurationMinutes(prevStartTime, prevEndTime)
  const durationMinutes =
    prevDuration && prevDuration >= 5 && prevDuration <= 720 ? prevDuration : fallbackDurationMinutes
  return addMinutesToLocalDateTime(nextStartTime, durationMinutes)
}

export function getDefaultShiftWindow(
  semester?: SemesterDateBounds,
  durationMinutes = 60,
  now: Date = new Date(),
): { startTime: string; endTime: string } {
  const todayLocal = getLocalTodayDate(now)
  const semStart = semester?.startDate?.slice(0, 10)
  const semEnd = semester?.endDate?.slice(0, 10)

  if (semStart && todayLocal < semStart) {
    const startTime = `${semStart}T08:00`
    return { startTime, endTime: addMinutesToLocalDateTime(startTime, durationMinutes) }
  }
  if (semEnd && todayLocal > semEnd) {
    const startTime = `${semEnd}T08:00`
    return { startTime, endTime: addMinutesToLocalDateTime(startTime, durationMinutes) }
  }

  // Làm tròn lên mốc 15 phút gần nhất theo giờ địa phương (GMT+7 trên máy VN)
  const rounded = new Date(now.getTime())
  rounded.setSeconds(0, 0)
  const remainder = rounded.getMinutes() % 15
  if (remainder > 0) {
    rounded.setMinutes(rounded.getMinutes() + (15 - remainder))
  } else {
    rounded.setMinutes(rounded.getMinutes() + 15)
  }

  const roundedYmd = getLocalTodayDate(rounded)
  if (semEnd && roundedYmd > semEnd) {
    const startTime = `${semEnd}T08:00`
    return { startTime, endTime: addMinutesToLocalDateTime(startTime, durationMinutes) }
  }

  const startTime = formatLocalDateTimeInput(rounded)
  return {
    startTime,
    endTime: addMinutesToLocalDateTime(startTime, durationMinutes),
  }
}

export function formatShiftTimeSummaryVi(startTime: string, endTime: string): string {
  if (!startTime) return ''
  const start = new Date(startTime)
  if (Number.isNaN(start.getTime())) return ''

  const weekdayFormatter = new Intl.DateTimeFormat('vi-VN', { weekday: 'short' })
  const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  })
  const clockFormatter = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })

  const startLabel = `${weekdayFormatter.format(start)}, ${dateFormatter.format(start)} · ${clockFormatter.format(start)}`
  if (!endTime) return startLabel

  const end = new Date(endTime)
  if (Number.isNaN(end.getTime())) return startLabel

  const sameDay =
    start.getFullYear() === end.getFullYear() &&
    start.getMonth() === end.getMonth() &&
    start.getDate() === end.getDate()
  const endLabel = sameDay
    ? clockFormatter.format(end)
    : `${dateFormatter.format(end)} · ${clockFormatter.format(end)}`

  const duration = computeDurationMinutes(startTime, endTime)
  return duration ? `${startLabel} → ${endLabel} (${duration} phút)` : `${startLabel} → ${endLabel}`
}

export function createShiftRoomRow(
  overrides: Partial<Omit<CreateShiftRoomRow, 'id'>> = {},
): CreateShiftRoomRow {
  roomRowCounter += 1
  return {
    id: `room-row-${roomRowCounter}`,
    roomLab: overrides.roomLab ?? '',
    maxSeats: overrides.maxSeats ?? String(DEFAULT_SHIFT_CAPACITY),
    proctorUserId: overrides.proctorUserId ?? '',
    examinerUserId: overrides.examinerUserId ?? '',
  }
}

export function createShiftGroupRow(
  overrides: Partial<Omit<CreateShiftGroupRow, 'id'>> = {},
): CreateShiftGroupRow {
  shiftGroupCounter += 1
  return {
    id: `shift-group-${shiftGroupCounter}`,
    shiftName: overrides.shiftName ?? '',
    startTime: overrides.startTime ?? '',
    endTime: overrides.endTime ?? '',
    rooms: overrides.rooms && overrides.rooms.length > 0 ? overrides.rooms : [createShiftRoomRow()],
  }
}

export const MIN_SHIFT_GAP_MINUTES = 15
export const DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES = 30

export interface ShiftGapConflict {
  shiftAId: string
  shiftAIndex: number
  shiftALabel: string
  shiftBId: string
  shiftBIndex: number
  shiftBLabel: string
  actualGapMinutes: number
  isOverlapping: boolean
}

export function findShiftGapConflicts(
  shifts: ReadonlyArray<Pick<CreateShiftGroupRow, 'id' | 'shiftName' | 'startTime' | 'endTime'>>,
  minGapMinutes = MIN_SHIFT_GAP_MINUTES,
): ShiftGapConflict[] {
  const minGapMs = Math.max(0, minGapMinutes) * 60_000
  const parsed = shifts.map((shift, index) => {
    const startMs = shift.startTime ? new Date(shift.startTime).getTime() : Number.NaN
    const endMs = shift.endTime ? new Date(shift.endTime).getTime() : Number.NaN
    const valid = !Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs
    return {
      id: shift.id,
      index,
      label: shift.shiftName.trim() || `Ca ${index + 1}`,
      startMs,
      endMs,
      valid,
    }
  })

  const conflicts: ShiftGapConflict[] = []
  for (let i = 0; i < parsed.length; i += 1) {
    const a = parsed[i]
    if (!a.valid) continue
    for (let j = i + 1; j < parsed.length; j += 1) {
      const b = parsed[j]
      if (!b.valid) continue
      const isOverlapping = a.startMs < b.endMs && b.startMs < a.endMs
      const gapMs = isOverlapping ? 0 : Math.max(a.startMs - b.endMs, b.startMs - a.endMs)
      if (gapMs < minGapMs) {
        conflicts.push({
          shiftAId: a.id,
          shiftAIndex: a.index,
          shiftALabel: a.label,
          shiftBId: b.id,
          shiftBIndex: b.index,
          shiftBLabel: b.label,
          actualGapMinutes: Math.max(0, Math.floor(gapMs / 60_000)),
          isOverlapping,
        })
      }
    }
  }
  return conflicts
}

export function suggestNextShiftTimes(
  prevStartTime: string,
  prevEndTime: string,
  gapMinutes = DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES,
): { startTime: string; endTime: string } {
  if (!prevStartTime || !prevEndTime) return { startTime: '', endTime: '' }
  const prevStart = new Date(prevStartTime)
  const prevEnd = new Date(prevEndTime)
  if (Number.isNaN(prevStart.getTime()) || Number.isNaN(prevEnd.getTime()) || prevEnd <= prevStart) {
    return { startTime: '', endTime: '' }
  }
  const durationMs = prevEnd.getTime() - prevStart.getTime()
  const nextStart = new Date(prevEnd.getTime() + gapMinutes * 60_000)
  const nextEnd = new Date(nextStart.getTime() + durationMs)
  return {
    startTime: toDateTimeLocalValue(nextStart.toISOString()),
    endTime: toDateTimeLocalValue(nextEnd.toISOString()),
  }
}

export type ExamBlockType = 'B10W' | 'B3W'
export type ExamWaveKey = 'FE_B10W' | 'RE_B10W' | 'FE_B3W' | 'RE_B3W'

export function formatExamBlockLabel(block: ExamBlockType): string {
  return block === 'B3W' ? 'Block 3 tuần' : 'Block 10 tuần'
}

export function parseExamWaveKey(value: string): {
  examAttemptType: ExamAttemptType
  examBlock: ExamBlockType
} {
  switch (value) {
    case 'RE_B10W':
      return { examAttemptType: 'RE', examBlock: 'B10W' }
    case 'FE_B3W':
      return { examAttemptType: 'FE', examBlock: 'B3W' }
    case 'RE_B3W':
      return { examAttemptType: 'RE', examBlock: 'B3W' }
    case 'FE_B10W':
    default:
      return { examAttemptType: 'FE', examBlock: 'B10W' }
  }
}

export function toExamWaveKey(attempt: ExamAttemptType, block: ExamBlockType): ExamWaveKey {
  return `${attempt}_${block}` as ExamWaveKey
}

export function extractShiftBlockTag(shiftName?: string | null): ExamBlockType | null {
  if (!shiftName) return null
  if (/\[B3W\]|\bB3W\b|Block\s*3/i.test(shiftName)) return 'B3W'
  if (/\[B10W\]|\bB10W\b|Block\s*10/i.test(shiftName)) return 'B10W'
  return null
}

export interface CreateShiftFormState extends ShiftKioskPolicy {
  semesterId: string
  examAttemptType: ExamAttemptType
  examBlock: ExamBlockType
  courseId: string
  sessionId: string
  activeShiftId: string
  assignHandedOverExamSets: boolean
  shifts: CreateShiftGroupRow[]
}

export interface EditShiftFormState {
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  proctorUserId: string
  examinerUserId: string
  maxSeats: string
}

export interface AllocatedRoomSummary {
  roomLab: string
  assignedNow: number
  maxSeats: number
}

export interface CreatedShiftNotice {
  sessionId?: string
  courseCode: string
  attemptType?: 'FE' | 'RE'
  sessionCreated?: boolean
  shiftName: string
  roomLab: string
  shiftCount?: number
  roomCount?: number
  startTime: string
  endTime: string
  maxSeats: number
  allocatedCount?: number
  allocatedRooms?: AllocatedRoomSummary[]
}

export function createInitialShiftForm(semester?: SemesterDateBounds): CreateShiftFormState {
  const defaultWindow = getDefaultShiftWindow(semester)
  const firstShift = createShiftGroupRow({
    shiftName: 'Ca 1',
    startTime: defaultWindow.startTime,
    endTime: defaultWindow.endTime,
  })
  return {
    ...DEFAULT_SHIFT_KIOSK_POLICY,
    semesterId: '',
    examAttemptType: 'FE',
    examBlock: 'B10W',
    courseId: '',
    sessionId: '',
    activeShiftId: firstShift.id,
    assignHandedOverExamSets: true,
    shifts: [firstShift],
  }
}

export const INITIAL_CREATE_SHIFT_FORM: CreateShiftFormState = createInitialShiftForm()

export function toUtcIso(localDateTime: string) {
  const parsedDate = new Date(localDateTime)
  if (Number.isNaN(parsedDate.getTime())) {
    throw new Error('Thời gian ca thi không hợp lệ.')
  }
  return parsedDate.toISOString()
}

export function toDateTimeLocalValue(value: string) {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return value.slice(0, 16)
  return formatLocalDateTimeInput(parsed)
}

export function normalizeRoomKey(roomLab?: string | null): string {
  return (roomLab ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi-VN')
}

export function doTimeRangesOverlap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
): boolean {
  if (!startA || !endA || !startB || !endB) return false
  const a0 = new Date(startA).getTime()
  const a1 = new Date(endA).getTime()
  const b0 = new Date(startB).getTime()
  const b1 = new Date(endB).getTime()
  if (
    Number.isNaN(a0) ||
    Number.isNaN(a1) ||
    Number.isNaN(b0) ||
    Number.isNaN(b1) ||
    a1 <= a0 ||
    b1 <= b0
  ) {
    return false
  }
  return a0 < b1 && b0 < a1
}

export function isWithinTurnaroundGap(
  startA: string,
  endA: string,
  startB: string,
  endB: string,
  minGapMinutes = MIN_SHIFT_GAP_MINUTES,
): boolean {
  if (!startA || !endA || !startB || !endB || minGapMinutes <= 0) return false
  const a0 = new Date(startA).getTime()
  const a1 = new Date(endA).getTime()
  const b0 = new Date(startB).getTime()
  const b1 = new Date(endB).getTime()
  if (
    Number.isNaN(a0) ||
    Number.isNaN(a1) ||
    Number.isNaN(b0) ||
    Number.isNaN(b1) ||
    a1 <= a0 ||
    b1 <= b0
  ) {
    return false
  }
  if (a0 < b1 && b0 < a1) return false
  const gapMs = minGapMinutes * 60_000
  return a0 < b1 + gapMs && b0 < a1 + gapMs
}

export interface BusyScheduleSourceShift {
  id: string
  status?: string | null
  shiftName?: string | null
  roomLab?: string | null
  startTime: string
  endTime: string
  proctorUserId?: string | null
  examinerUserId?: string | null
  courseCode?: string | null
}

const SUBMISSION_GRACE_MS = 2 * 60_000

function resolveShiftOccupiedEndIso(
  shift: Pick<ExamShift, 'endTime' | 'extendedEndTime' | 'status'>,
  existingEndTime?: string,
): string {
  const baseEndMs = Date.parse(shift.endTime)
  let maxMs = Number.isFinite(baseEndMs) ? baseEndMs : Number.NaN
  let maxIso = shift.endTime

  const normalizedStatus = (shift.status ?? '').trim().toLowerCase()
  if (
    normalizedStatus !== 'completed' &&
    normalizedStatus !== 'cancelled' &&
    shift.extendedEndTime
  ) {
    const extendedMs = Date.parse(shift.extendedEndTime)
    if (Number.isFinite(extendedMs) && (!Number.isFinite(baseEndMs) || extendedMs > baseEndMs)) {
      const occupiedMs = extendedMs + SUBMISSION_GRACE_MS
      if (!Number.isFinite(maxMs) || occupiedMs > maxMs) {
        maxMs = occupiedMs
        maxIso = new Date(occupiedMs).toISOString()
      }
    }
  }

  if (existingEndTime) {
    const existingMs = Date.parse(existingEndTime)
    if (Number.isFinite(existingMs) && (!Number.isFinite(maxMs) || existingMs > maxMs)) {
      maxIso = existingEndTime
    }
  }

  return maxIso
}

export function mergeBusyScheduleSources(
  localShifts: readonly (ExamShift & { courseCode?: string | null })[] = [],
  crossCourseBusySchedules: readonly BusyScheduleShift[] = [],
): BusyScheduleSourceShift[] {
  const byId = new Map<string, BusyScheduleSourceShift>()
  for (const shift of crossCourseBusySchedules) {
    if (!shift.shiftId) continue
    byId.set(shift.shiftId, {
      id: shift.shiftId,
      status: 'scheduled',
      shiftName: shift.shiftName,
      roomLab: shift.roomLab,
      startTime: shift.startTime,
      endTime: shift.endTime,
      proctorUserId: shift.proctorUserId,
      examinerUserId: shift.examinerUserId,
      courseCode: shift.courseCode || null,
    })
  }
  for (const shift of localShifts) {
    if (!shift.id) continue
    const existing = byId.get(shift.id)
    byId.set(shift.id, {
      id: shift.id,
      status: shift.status,
      shiftName: shift.shiftName,
      roomLab: shift.roomLab,
      startTime: shift.startTime,
      endTime: resolveShiftOccupiedEndIso(shift, existing?.endTime),
      proctorUserId: shift.proctorUserId,
      examinerUserId: shift.examinerUserId,
      courseCode: shift.courseCode ?? existing?.courseCode ?? null,
    })
  }
  return Array.from(byId.values())
}

export function toVietnamDateYmd(dateTimeInput: string): string {
  const trimmed = (dateTimeInput ?? '').trim()
  if (!trimmed) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed
  const parsed = new Date(trimmed)
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 10)
  const vn = new Date(parsed.getTime() + 7 * 3600_000)
  return `${vn.getUTCFullYear()}-${pad2(vn.getUTCMonth() + 1)}-${pad2(vn.getUTCDate())}`
}

export function isShiftWindowInsideSemester(
  startTime: string,
  endTime: string,
  semester?: SemesterDateBounds | null,
): { valid: boolean; reason: 'start' | 'end' | null } {
  if (!semester || !semester.startDate || !semester.endDate) {
    return { valid: true, reason: null }
  }
  const semStart = semester.startDate.slice(0, 10)
  const semEnd = semester.endDate.slice(0, 10)
  if (startTime) {
    const startYmd = toVietnamDateYmd(startTime)
    if (startYmd < semStart || startYmd > semEnd) {
      return { valid: false, reason: 'start' }
    }
  }
  if (endTime) {
    const endYmd = toVietnamDateYmd(endTime)
    if (endYmd < semStart || endYmd > semEnd) {
      return { valid: false, reason: 'end' }
    }
  }
  return { valid: true, reason: null }
}

export function extractShiftGroupBaseName(shiftName?: string | null, roomLab?: string | null): string {
  const trimmed = (shiftName ?? '').trim()
  if (!trimmed) return ''
  const lab = (roomLab ?? '').trim()
  if (lab) {
    const escapedLab = lab.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const stripped = trimmed.replace(new RegExp(`\\s*[-–—·]\\s*${escapedLab}$`, 'i'), '').trim()
    if (stripped) return stripped
  }
  return trimmed
}

export function suggestNextShiftGroupName(
  existingShifts: readonly Pick<
    ExamShift,
    'shiftName' | 'status' | 'startTime' | 'endTime' | 'originalStartTime' | 'originalEndTime'
  >[],
  extraNames: readonly string[] = [],
): string {
  const activeShifts = existingShifts.filter(
    (item) => (item.status ?? '').trim().toLowerCase() !== 'cancelled',
  )
  let maxNumber = 0
  const inspectName = (name?: string | null) => {
    maxNumber = Math.max(maxNumber, getShiftNumber(name) ?? 0)
  }
  for (const shift of activeShifts) {
    inspectName(shift.shiftName)
  }
  for (const name of extraNames) {
    inspectName(name)
  }
  const distinctWindows = new Set<string>()
  for (const shift of activeShifts) {
    const start = shift.originalStartTime ?? shift.startTime
    const end = shift.originalEndTime ?? shift.endTime
    if (start && end) {
      distinctWindows.add(`${Date.parse(start) || start}/${Date.parse(end) || end}`)
    }
  }
  const nextNumber = Math.max(maxNumber, distinctWindows.size, extraNames.filter((n) => n.trim().length > 0).length) + 1
  return `Ca ${nextNumber}`
}

export function suggestNextShiftWindowFromExisting(
  existingShifts: readonly Pick<ExamShift, 'status' | 'startTime' | 'endTime'>[],
  durationMinutes = 60,
  semester?: SemesterDateBounds | null,
  fallbackExamDate?: string | null,
  now: Date = new Date(),
): { startTime: string; endTime: string } {
  const safeDuration = Math.max(45, Math.round(durationMinutes || 60))
  let latestEndMs = Number.NEGATIVE_INFINITY
  for (const shift of existingShifts) {
    if ((shift.status ?? '').trim().toLowerCase() === 'cancelled') continue
    const endMs = Date.parse(shift.endTime)
    if (Number.isFinite(endMs) && endMs > latestEndMs) {
      latestEndMs = endMs
    }
  }
  if (Number.isFinite(latestEndMs)) {
    const nextStart = new Date(latestEndMs + DEFAULT_SUGGESTED_SHIFT_GAP_MINUTES * 60_000)
    const nextEnd = new Date(nextStart.getTime() + safeDuration * 60_000)
    return {
      startTime: formatLocalDateTimeInput(nextStart),
      endTime: formatLocalDateTimeInput(nextEnd),
    }
  }

  const todayLocal = getLocalTodayDate(now)
  const rawDate = fallbackExamDate?.slice(0, 10)
  if (rawDate && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && rawDate !== todayLocal) {
    const semStart = semester?.startDate?.slice(0, 10)
    const semEnd = semester?.endDate?.slice(0, 10)
    let clampedDate = rawDate
    if (semStart && clampedDate < semStart) clampedDate = semStart
    if (semEnd && clampedDate > semEnd) clampedDate = semEnd
    const startTime = `${clampedDate}T08:00`
    return {
      startTime,
      endTime: addMinutesToLocalDateTime(startTime, safeDuration),
    }
  }

  return getDefaultShiftWindow(semester ?? undefined, safeDuration, now)
}

export interface ShiftGroupContainer {
  key: string
  groupName: string
  startTime: string
  endTime: string
  startSort: number
  endSort: number
  rooms: ExamShift[]
  totalSeats: number
  assignedStudents: number
  hasPreOpenRoom: boolean
  preOpenRoomIds: string[]
}

/** Phòng còn sửa được danh sách: chưa mở đề và chưa tới giờ bắt đầu (cùng luật khóa với máy chủ). */
export function isPreOpenShift(shift: ExamShift, nowMs: number): boolean {
  return (
    (shift.status ?? '').trim().toLowerCase() === 'scheduled' &&
    !shift.isExamPublished &&
    Date.parse(shift.startTime) > nowMs
  )
}

export function groupShiftsIntoShiftGroups(shifts: readonly ExamShift[]): ShiftGroupContainer[] {
  const groups = new Map<string, ShiftGroupContainer>()
  for (const shift of shifts) {
    if ((shift.status ?? '').trim().toLowerCase() === 'cancelled') continue
    const start = shift.originalStartTime ?? shift.startTime
    const end = shift.originalEndTime ?? shift.endTime
    const startMs = Date.parse(start)
    const endMs = Date.parse(end)
    const key =
      Number.isFinite(startMs) && Number.isFinite(endMs)
        ? `${startMs}/${endMs}`
        : `${start}/${end}`
    const baseName = extractShiftGroupBaseName(shift.shiftName, shift.roomLab)
    const isPreOpen =
      (shift.status ?? '').trim().toLowerCase() === 'scheduled' && !shift.isExamPublished
    const seats = shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY
    const assigned = shift.assignedTicketsCount ?? 0

    const existing = groups.get(key)
    if (existing) {
      existing.rooms.push(shift)
      existing.totalSeats += seats
      existing.assignedStudents += assigned
      if (isPreOpen) {
        existing.hasPreOpenRoom = true
        existing.preOpenRoomIds.push(shift.id)
      }
    } else {
      groups.set(key, {
        key,
        groupName: baseName || shift.shiftName || 'Ca thi',
        startTime: start,
        endTime: end,
        startSort: Number.isFinite(startMs) ? startMs : Number.MAX_SAFE_INTEGER,
        endSort: Number.isFinite(endMs) ? endMs : Number.MAX_SAFE_INTEGER,
        rooms: [shift],
        totalSeats: seats,
        assignedStudents: assigned,
        hasPreOpenRoom: isPreOpen,
        preOpenRoomIds: isPreOpen ? [shift.id] : [],
      })
    }
  }

  return Array.from(groups.values())
    .sort((a, b) => a.startSort - b.startSort || a.endSort - b.endSort)
    .map((group, idx) => ({
      ...group,
      groupName: group.groupName || `Ca ${idx + 1}`,
      rooms: [...group.rooms].sort((a, b) =>
        (a.roomLab || '').localeCompare(b.roomLab || '', 'vi', { numeric: true }),
      ),
    }))
}

export interface BusyScheduleSnapshot {
  /** Key phòng đã chuẩn hóa (lowercase) đang bận trong khung giờ hoặc cách < 15 phút */
  busyRoomKeys: Set<string>
  /** Map roomKey -> mô tả ngắn ca đang dùng phòng */
  busyRoomLabels: Map<string, string>
  /** UserId Giám thị đang coi ca khác trùng khung giờ trực tiếp */
  busyStaffIds: Set<string>
  /** Map staffUserId -> tên ca đang bận trùng khung giờ trực tiếp */
  busyStaffLabels: Map<string, string>
  /** UserId Giám thị đang bận (đè giờ trực tiếp HOẶC coi thi cách < 15 phút) */
  busyProctorIds: Set<string>
  /** Map proctorUserId -> tên ca đang bận hoặc cách < 15 phút */
  busyProctorLabels: Map<string, string>
  /** Số phòng đang phụ trách chấm hậu kiểm ở các ca trùng khung giờ (dùng để chia đều round-robin, không chặn) */
  examinerLoadByUserId: Map<string, number>
}

export function pickRoundRobinExaminer(
  examiners: readonly ShiftStaffCandidate[],
  assignedCounts: ReadonlyMap<string, number>,
  forbiddenProctorId?: string,
): ShiftStaffCandidate | undefined {
  let chosen: ShiftStaffCandidate | undefined
  let bestCount = Number.POSITIVE_INFINITY
  for (const candidate of examiners) {
    if (forbiddenProctorId && candidate.userId === forbiddenProctorId) continue
    const load = assignedCounts.get(candidate.userId) ?? 0
    if (load < bestCount) {
      bestCount = load
      chosen = candidate
    }
  }
  return chosen
}

export function collectBusyScheduleForWindow(
  existingShifts: readonly BusyScheduleSourceShift[],
  startTime: string,
  endTime: string,
  excludeShiftId?: string,
): BusyScheduleSnapshot {
  const busyRoomKeys = new Set<string>()
  const busyRoomLabels = new Map<string, string>()
  const busyStaffIds = new Set<string>()
  const busyStaffLabels = new Map<string, string>()
  const busyProctorIds = new Set<string>()
  const busyProctorLabels = new Map<string, string>()
  const examinerLoadByUserId = new Map<string, number>()

  if (!startTime || !endTime || existingShifts.length === 0) {
    return {
      busyRoomKeys,
      busyRoomLabels,
      busyStaffIds,
      busyStaffLabels,
      busyProctorIds,
      busyProctorLabels,
      examinerLoadByUserId,
    }
  }

  for (const shift of existingShifts) {
    if (excludeShiftId && shift.id === excludeShiftId) continue
    const statusLower = (shift.status ?? '').toLowerCase()
    if (statusLower === 'cancelled') continue
    if (!doTimeRangesOverlap(startTime, endTime, shift.startTime, shift.endTime)) continue

    const label = shift.courseCode
      ? `${shift.courseCode} · ${shift.shiftName}`
      : shift.shiftName || 'Ca thi khác'

    const roomKey = normalizeRoomKey(shift.roomLab)
    if (roomKey) {
      busyRoomKeys.add(roomKey)
      if (!busyRoomLabels.has(roomKey)) {
        busyRoomLabels.set(roomKey, label)
      }
    }
    if (shift.proctorUserId) {
      busyStaffIds.add(shift.proctorUserId)
      busyProctorIds.add(shift.proctorUserId)
      if (!busyStaffLabels.has(shift.proctorUserId)) {
        busyStaffLabels.set(shift.proctorUserId, `${label} (${shift.roomLab})`)
      }
      if (!busyProctorLabels.has(shift.proctorUserId)) {
        busyProctorLabels.set(shift.proctorUserId, `${label} (${shift.roomLab})`)
      }
    }
    if (shift.examinerUserId) {
      examinerLoadByUserId.set(
        shift.examinerUserId,
        (examinerLoadByUserId.get(shift.examinerUserId) ?? 0) + 1,
      )
    }
  }

  for (const shift of existingShifts) {
    if (excludeShiftId && shift.id === excludeShiftId) continue
    const statusLower = (shift.status ?? '').toLowerCase()
    if (statusLower === 'cancelled') continue
    if (!isWithinTurnaroundGap(startTime, endTime, shift.startTime, shift.endTime, MIN_SHIFT_GAP_MINUTES)) {
      continue
    }

    const label = shift.courseCode
      ? `${shift.courseCode} · ${shift.shiftName}`
      : shift.shiftName || 'Ca thi khác'
    const turnaroundNote = `${label} · cách < ${MIN_SHIFT_GAP_MINUTES}p`

    const roomKey = normalizeRoomKey(shift.roomLab)
    if (roomKey) {
      busyRoomKeys.add(roomKey)
      if (!busyRoomLabels.has(roomKey)) {
        busyRoomLabels.set(roomKey, turnaroundNote)
      }
    }
    if (shift.proctorUserId) {
      busyProctorIds.add(shift.proctorUserId)
      if (!busyProctorLabels.has(shift.proctorUserId)) {
        busyProctorLabels.set(
          shift.proctorUserId,
          `${label} (${shift.roomLab}) · cách < ${MIN_SHIFT_GAP_MINUTES}p`,
        )
      }
    }
  }

  return {
    busyRoomKeys,
    busyRoomLabels,
    busyStaffIds,
    busyStaffLabels,
    busyProctorIds,
    busyProctorLabels,
    examinerLoadByUserId,
  }
}

export async function resolveShiftStaffPools(
  courseId: string,
  semesterId: string,
  existingShifts: ExamShift[],
  academicProgramId?: string | null,
): Promise<{ proctors: ShiftStaffCandidate[]; examiners: ShiftStaffCandidate[] }> {
  // Nguồn sự thật từ Backend: GET /api/v1/official-exams/shift-staff
  // - Proctors (Giám thị): mọi Giảng viên (lecturer) ở bất kỳ ngành/môn nào và tài khoản Giám thị (proctor) đang hoạt động
  // - Examiners (Giám khảo): chỉ Giảng viên (lecturer) thuộc đúng bộ môn của môn thi, không gồm Trưởng BM
  if (typeof officialExamService.getShiftStaff === 'function') {
    const staffResponse = await officialExamService.getShiftStaff({
      courseId: courseId || undefined,
      semesterId: semesterId || undefined,
    })

    const examiners: ShiftStaffCandidate[] = staffResponse.examiners
      .filter((member) => (member.role ?? '').trim().toLowerCase() === 'lecturer')
      .map((member) => ({
        userId: member.userId,
        fullName: member.fullName,
        detail: member.detail || member.email || undefined,
        teachingClassOverlapCount: member.teachingClassOverlapCount ?? 0,
        hasTeachingClassOverlap: member.hasTeachingClassOverlap ?? false,
      }))

    const proctorById = new Map<string, ShiftStaffCandidate>()
    for (const member of staffResponse.proctors) {
      const normalizedRole = (member.role ?? '').trim().toLowerCase()
      if (normalizedRole !== 'proctor' && normalizedRole !== 'lecturer') continue
      proctorById.set(member.userId, {
        userId: member.userId,
        fullName: member.fullName,
        detail: member.detail || member.email || undefined,
        teachingClassOverlapCount: member.teachingClassOverlapCount ?? 0,
        hasTeachingClassOverlap: member.hasTeachingClassOverlap ?? false,
      })
    }
    for (const examiner of examiners) {
      if (!proctorById.has(examiner.userId)) {
        proctorById.set(examiner.userId, examiner)
      }
    }

    return {
      proctors: Array.from(proctorById.values()),
      examiners,
    }
  }

  // Fallback tối giản cho các test harness cũ chưa mock officialExamService.getShiftStaff
  const proctorMap = new Map<string, ShiftStaffCandidate>()
  const examinerMap = new Map<string, ShiftStaffCandidate>()
  const departmentHeadIds = new Set<string>()
  let directCourseError = false

  if (typeof courseService.getCourseLecturers === 'function') {
    try {
      const assignedLecturers = await courseService.getCourseLecturers(courseId)
      const matching = assignedLecturers.filter(
        (lecturer) => !semesterId || !lecturer.semesterId || lecturer.semesterId === semesterId,
      )
      for (const lecturer of matching) {
        const item: ShiftStaffCandidate = {
          userId: lecturer.lecturerId,
          fullName: lecturer.fullName,
          detail: lecturer.email || undefined,
        }
        proctorMap.set(item.userId, item)
        examinerMap.set(item.userId, item)
      }
    } catch {
      directCourseError = true
    }
  } else {
    directCourseError = true
  }

  if (
    (proctorMap.size < 1 || examinerMap.size < 2 || directCourseError) &&
    typeof courseService.getShiftStaffCandidates === 'function'
  ) {
    try {
      const fallbackPool = await courseService.getShiftStaffCandidates({
        courseId,
        semesterId,
        academicProgramId,
      })
      for (const headId of fallbackPool.departmentHeadIds) {
        departmentHeadIds.add(headId)
      }
      for (const candidate of fallbackPool.proctors) {
        if (!proctorMap.has(candidate.userId)) {
          proctorMap.set(candidate.userId, candidate)
        }
      }
      for (const candidate of fallbackPool.examiners) {
        if (!examinerMap.has(candidate.userId)) {
          examinerMap.set(candidate.userId, candidate)
        }
      }
    } catch {
      // Giữ danh sách nhân sự đã phân giải được trước đó.
    }
  }

  for (const shift of existingShifts) {
    if (
      shift.proctorUserId &&
      shift.proctorName &&
      !departmentHeadIds.has(shift.proctorUserId) &&
      !proctorMap.has(shift.proctorUserId)
    ) {
      proctorMap.set(shift.proctorUserId, {
        userId: shift.proctorUserId,
        fullName: shift.proctorName,
        detail: 'Giám thị ca thi',
      })
    }
    if (
      shift.examinerUserId &&
      shift.examinerName &&
      !departmentHeadIds.has(shift.examinerUserId) &&
      !examinerMap.has(shift.examinerUserId)
    ) {
      examinerMap.set(shift.examinerUserId, {
        userId: shift.examinerUserId,
        fullName: shift.examinerName,
        detail: 'Giám khảo chấm thi',
      })
    }
  }

  for (const headId of departmentHeadIds) {
    proctorMap.delete(headId)
    examinerMap.delete(headId)
  }

  return {
    proctors: Array.from(proctorMap.values()),
    examiners: Array.from(examinerMap.values()),
  }
}
