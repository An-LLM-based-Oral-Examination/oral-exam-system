import type { ExamShift } from '@/types/officialExam.types'

export interface ShiftGroup {
  key: string
  name: string
  shifts: ExamShift[]
  startTime: string
  endTime: string
  hasMixedSchedule: boolean
}

export function getShiftGroupName(shift: Pick<ExamShift, 'shiftName' | 'roomLab'>): string {
  const name = shift.shiftName.trim()
  const room = shift.roomLab.trim()
  const numberedGroupName = /^(Ca\s*\d+)\s+-\s+.+$/i.exec(name)
  if (numberedGroupName) return numberedGroupName[1].replace(/\s+/g, ' ')
  const suffix = ` - ${room}`
  return room && name.toLocaleLowerCase('vi-VN').endsWith(suffix.toLocaleLowerCase('vi-VN'))
    ? name.slice(0, -suffix.length).trim()
    : name
}

/** Số ca nằm ở bất kỳ vị trí nào trong tên, ví dụ "SWD392 RE · Ca 1 (Chờ bàn giao đề)" → 1. */
export function getShiftNumber(name?: string | null): number | null {
  const match = /\b(?:Ca|Kíp)\s*(\d+)\b/i.exec(name ?? '')
  return match ? Number(match[1]) : null
}

function isCancelledShift(shift: Pick<ExamShift, 'status'>): boolean {
  return shift.status.trim().toLowerCase() === 'cancelled'
}

/**
 * Nhãn "Ca N" cho từng ca, theo đúng thứ tự của `groups`. Giữ số trong tên ca; nếu có ca
 * thiếu số hoặc trùng số thì đánh theo vị trí để không có hai ca cùng nhãn.
 */
export function getShiftGroupLabels(groups: readonly ShiftGroup[]): string[] {
  const isActive = (group: ShiftGroup) => group.shifts.some((shift) => !isCancelledShift(shift))
  const activeNumbers = groups.filter(isActive).map((group) => getShiftNumber(group.name))
  const keepNumbers =
    !activeNumbers.includes(null) && new Set(activeNumbers).size === activeNumbers.length
  let position = 0
  return groups.map((group, index) => {
    if (!isActive(group)) return `Ca ${getShiftNumber(group.name) ?? index + 1} (đã hủy)`
    position += 1
    return `Ca ${keepNumbers ? getShiftNumber(group.name) : position}`
  })
}

function normalizeScheduleTime(value: string): string {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : value.trim()
}

export function getShiftGroupKey(originalStartTime: string, originalEndTime: string): string {
  return JSON.stringify([
    normalizeScheduleTime(originalStartTime),
    normalizeScheduleTime(originalEndTime),
  ])
}

export function groupExamShifts(shifts: readonly ExamShift[]): ShiftGroup[] {
  const groups = new Map<string, ShiftGroup>()
  for (const shift of shifts) {
    const name = getShiftGroupName(shift)
    const originalStartTime = shift.originalStartTime ?? shift.startTime
    const originalEndTime = shift.originalEndTime ?? shift.endTime
    const key = getShiftGroupKey(originalStartTime, originalEndTime)
    const group = groups.get(key)
    if (group) {
      const hadActiveShift = group.shifts.some(
        (existing) => existing.status.trim().toLowerCase() !== 'cancelled',
      )
      const isActive = shift.status.trim().toLowerCase() !== 'cancelled'
      group.shifts.push(shift)
      if (isActive && !hadActiveShift) {
        group.startTime = shift.startTime
        group.endTime = shift.endTime
        group.hasMixedSchedule = false
      } else if (isActive) {
        group.hasMixedSchedule ||=
          group.startTime !== shift.startTime || group.endTime !== shift.endTime
      }
    } else {
      groups.set(key, {
        key,
        name,
        shifts: [shift],
        startTime: shift.startTime,
        endTime: shift.endTime,
        hasMixedSchedule: false,
      })
    }
  }
  return [...groups.values()].sort((left, right) => {
    const leftNumber = /^Ca\s+(\d+)$/i.exec(left.name)
    const rightNumber = /^Ca\s+(\d+)$/i.exec(right.name)
    if (leftNumber && rightNumber) return Number(leftNumber[1]) - Number(rightNumber[1])
    return left.startTime.localeCompare(right.startTime)
  })
}

/** Ca tạo sau luôn nhận số tiếp theo của ca trước. */
export function getNextShiftGroupName(shifts: readonly ExamShift[]): string {
  const usedNumbers = shifts.map((shift) => getShiftNumber(shift.shiftName) ?? 0)
  const activeGroupCount = groupExamShifts(shifts.filter((shift) => !isCancelledShift(shift))).length
  return `Ca ${Math.max(activeGroupCount, ...usedNumbers) + 1}`
}
