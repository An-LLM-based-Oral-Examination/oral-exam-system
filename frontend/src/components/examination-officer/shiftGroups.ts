import type { ExamShift } from '@/types/officialExam.types'

export interface ShiftGroup {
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

export function groupExamShifts(shifts: readonly ExamShift[]): ShiftGroup[] {
  const groups = new Map<string, ShiftGroup>()
  for (const shift of shifts) {
    const name = getShiftGroupName(shift)
    const key = name.toLocaleLowerCase('vi-VN')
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

export function getNextShiftGroupName(shifts: readonly ExamShift[]): string {
  const usedNumbers = shifts.flatMap((shift) => {
    const match = /^Ca\s+(\d+)$/i.exec(getShiftGroupName(shift))
    return match ? [Number(match[1])] : []
  })
  return `Ca ${Math.max(0, ...usedNumbers) + 1}`
}
