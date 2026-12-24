import { describe, expect, it } from 'vitest'
import type { ExamShift } from '@/types/officialExam.types'
import { getNextShiftGroupName, getShiftGroupName, groupExamShifts } from '../shiftGroups'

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
      createShift('3', 'Ca 2', 'Phòng 103'),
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
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0].hasMixedSchedule).toBe(true)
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
})
