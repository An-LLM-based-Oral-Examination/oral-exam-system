import { describe, expect, it } from 'vitest'
import type { ExamShift } from '@/types/officialExam.types'
import {
  getNextShiftGroupName,
  getShiftGroupKey,
  getShiftGroupLabels,
  getShiftGroupName,
  groupExamShifts,
} from '../shiftGroups'
import { suggestNextShiftGroupName } from '../shiftStaffHelpers'

function createShift(
  id: string,
  shiftName: string,
  roomLab: string,
  startTime = '2026-12-21T11:30:00Z',
  endTime = '2026-12-21T12:30:00Z',
): ExamShift {
  return {
    id,
    sessionId: 'session-1',
    shiftName,
    roomLab,
    startTime,
    endTime,
    proctorUserId: null,
    examinerUserId: null,
    examinerName: null,
    proctorName: null,
    status: 'scheduled',
  }
}

describe('official exam shift groups', () => {
  it('groups room records by their generated shift name and sorts numbered shifts', () => {
    const groups = groupExamShifts([
      createShift(
        '3',
        'Ca 2',
        'Phòng 103',
        '2026-12-21T13:30:00Z',
        '2026-12-21T14:30:00Z',
      ),
      createShift('1', 'Ca 1 - P101', 'Phòng 101'),
      createShift('2', 'Ca 1 - P102', 'Phòng 102'),
    ])

    expect(groups.map((group) => [group.name, group.shifts.length])).toEqual([
      ['Ca 1', 2],
      ['Ca 2', 1],
    ])
    expect(getShiftGroupName(createShift('4', 'Ca 3 - Phòng 104', 'Phòng 104'))).toBe('Ca 3')
  })

  it('marks a group whose room records have different schedules', () => {
    const groups = groupExamShifts([
      createShift('1', 'Ca 1 - Phòng 101', 'Phòng 101'),
      createShift(
        '2',
        'Ca 1 - Phòng 102',
        'Phòng 102',
        '2026-12-21T12:30:00Z',
        '2026-12-21T13:30:00Z',
      ),
    ].map((shift) => ({
      ...shift,
      originalStartTime: '2026-12-21T11:30:00Z',
      originalEndTime: '2026-12-21T12:30:00Z',
    })))

    expect(groups).toHaveLength(1)
    expect(groups[0].hasMixedSchedule).toBe(true)
  })

  it('keeps same-named groups separate when their original schedules differ', () => {
    const groups = groupExamShifts([
      {
        ...createShift('1', 'Ca 1 - Phòng 101', 'Phòng 101'),
        originalStartTime: '2026-12-21T11:30:00Z',
        originalEndTime: '2026-12-21T12:30:00Z',
      },
      {
        ...createShift('2', 'Ca 1 - Phòng 102', 'Phòng 102'),
        originalStartTime: '2026-12-21T12:30:00Z',
        originalEndTime: '2026-12-21T13:30:00Z',
      },
    ])

    expect(groups).toHaveLength(2)
    expect(groups.map((group) => group.name)).toEqual(['Ca 1', 'Ca 1'])
    expect(groups[0].key).not.toBe(groups[1].key)
    expect(groups[0].key).toBe(
      getShiftGroupKey('2026-12-21T11:30:00Z', '2026-12-21T12:30:00Z'),
    )
    expect(groups.map((group) => group.shifts.map((shift) => shift.id))).toEqual([['1'], ['2']])
  })

  it('groups different room labels by the same original schedule pair', () => {
    const startTime = '2026-12-21T11:30:00Z'
    const endTime = '2026-12-21T12:30:00Z'
    const groups = groupExamShifts([
      {
        ...createShift('1', 'Ca 1 - Phòng 101', 'Phòng 101'),
        originalStartTime: startTime,
        originalEndTime: endTime,
      },
      {
        ...createShift('2', 'Ca 2 - Phòng 102', 'Phòng 102'),
        originalStartTime: startTime,
        originalEndTime: endTime,
      },
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0].shifts.map((shift) => shift.id)).toEqual(['1', '2'])
    expect(groups[0].key).toBe(getShiftGroupKey(startTime, endTime))
  })

  it('does not treat a cancelled room schedule as a mismatch for an active ca', () => {
    const groups = groupExamShifts([
      createShift('1', 'Ca 1 - P101', 'Phòng 101'),
      {
        ...createShift(
          '2',
          'Ca 1 - P102',
          'Phòng 102',
          '2026-12-21T12:30:00Z',
          '2026-12-21T13:30:00Z',
        ),
        originalStartTime: '2026-12-21T11:30:00Z',
        originalEndTime: '2026-12-21T12:30:00Z',
        status: 'cancelled',
      },
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0].hasMixedSchedule).toBe(false)
  })

  it('chooses the next number from the largest existing ca number', () => {
    expect(
      getNextShiftGroupName([
        createShift('1', 'Ca 1 - Phòng 101', 'Phòng 101'),
        createShift('2', 'Ca 4', 'Phòng 102'),
      ]),
    ).toBe('Ca 5')
  })

  const legacyShifts = [
    createShift('1', 'SWD392 · Ca Hậu Kiểm 3 (13h30 - 15h00)', 'Lab 411', '2026-12-10T01:11:00Z', '2026-12-10T02:41:00Z'),
    createShift('2', 'SWD392 RE · Ca 1 (Chờ bàn giao đề)', 'Lab 407', '2026-12-31T11:30:00Z', '2026-12-31T12:30:00Z'),
  ]

  it('numbers each new ca after the previous one, one at a time', () => {
    const created: ExamShift[] = []
    for (let hour = 1; hour <= 3; hour += 1) {
      const name = getNextShiftGroupName(created)
      expect(name).toBe(`Ca ${hour}`)
      created.push(createShift(name, name, 'Phòng 101', `2026-12-21T0${hour}:00:00Z`, `2026-12-21T0${hour}:45:00Z`))
    }
  })

  it('reads the ca number inside long names and counts unnumbered ca', () => {
    expect(getNextShiftGroupName([legacyShifts[1]])).toBe('Ca 2')
    expect(getNextShiftGroupName(legacyShifts)).toBe('Ca 3')
    expect(suggestNextShiftGroupName(legacyShifts)).toBe('Ca 3')
    expect(suggestNextShiftGroupName(legacyShifts, ['Ca 3'])).toBe('Ca 4')
  })

  it('never shows the same label twice when names are missing or repeat a number', () => {
    const groups = groupExamShifts([
      ...legacyShifts,
      createShift('3', 'Ca 1', 'Phòng 101', '2026-12-31T13:00:00Z', '2026-12-31T13:45:00Z'),
    ])
    expect(getShiftGroupLabels(groups)).toEqual(['Ca 1', 'Ca 2', 'Ca 3'])
  })

  it('keeps stored numbers and marks cancelled ca', () => {
    const groups = groupExamShifts([
      { ...createShift('1', 'Ca 1', 'Phòng 101', '2026-12-21T01:00:00Z', '2026-12-21T02:00:00Z'), status: 'cancelled' },
      createShift('2', 'Ca 3', 'Phòng 101', '2026-12-21T03:00:00Z', '2026-12-21T04:00:00Z'),
      createShift('3', 'Ca 4', 'Phòng 101', '2026-12-21T05:00:00Z', '2026-12-21T06:00:00Z'),
    ])
    expect(getShiftGroupLabels(groups)).toEqual(['Ca 1 (đã hủy)', 'Ca 3', 'Ca 4'])
  })
})
