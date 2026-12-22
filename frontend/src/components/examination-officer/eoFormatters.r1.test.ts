import { describe, expect, it } from 'vitest'
import { computeDefaultRequiredExamSets, computeMaxAllowedExamSets } from './eoFormatters'

describe('eoFormatters R1 #1/#2/#7 (SHARED_PER_SHIFT vs UNIQUE_PER_STUDENT)', () => {
  const shiftSlot1Room1 = {
    status: 'scheduled',
    maxSeats: 24,
    assignedTicketsCount: 0,
    startTime: '2026-12-21T08:00:00Z',
    endTime: '2026-12-21T09:00:00Z',
  }
  const shiftSlot1Room2 = {
    ...shiftSlot1Room1,
  }
  const shiftSlot2Room1 = {
    status: 'scheduled',
    maxSeats: 24,
    assignedTicketsCount: 0,
    startTime: '2026-12-21T10:00:00Z',
    endTime: '2026-12-21T11:00:00Z',
  }
  const cancelledSlot = {
    status: 'cancelled',
    maxSeats: 24,
    assignedTicketsCount: 0,
    startTime: '2026-12-21T13:00:00Z',
    endTime: '2026-12-21T14:00:00Z',
  }

  it('suggests 1 exam set for SHARED_PER_SHIFT regardless of room or shift count', () => {
    const shifts = [shiftSlot1Room1, shiftSlot1Room2, shiftSlot2Room1, cancelledSlot]
    expect(
      computeDefaultRequiredExamSets({
        mode: 'SHARED_PER_SHIFT',
        shifts,
        eligibleStudentCount: 45,
      }),
    ).toBe(1)

    expect(
      computeMaxAllowedExamSets({
        mode: 'SHARED_PER_SHIFT',
        shifts,
        eligibleStudentCount: 45,
      }),
    ).toBe(2)
  })

  it('suggests the largest room student count for UNIQUE_PER_STUDENT', () => {
    const shifts = [shiftSlot1Room1, shiftSlot1Room2, shiftSlot2Room1]
    // Phòng 1 có 24 SV và Phòng 2 có 10 SV -> gợi ý 24 bộ đề (phòng đông nhất)
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [
          { ...shiftSlot1Room1, assignedTicketsCount: 24 },
          { ...shiftSlot1Room2, assignedTicketsCount: 10 },
        ],
        eligibleStudentCount: 34,
      }),
    ).toBe(24)

    // 60 SV trên 3 phòng (24 + 24 + 12) -> phòng đông nhất là 24 SV -> gợi ý 24
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts,
        eligibleStudentCount: 60,
      }),
    ).toBe(24)

    // Max allowed helper remains intact for reference
    expect(
      computeMaxAllowedExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts,
        eligibleStudentCount: 40,
      }),
    ).toBe(48)
  })
})
