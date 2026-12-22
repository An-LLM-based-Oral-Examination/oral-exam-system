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

  it('counts distinct non-cancelled time slots for SHARED_PER_SHIFT regardless of room count', () => {
    const shifts = [shiftSlot1Room1, shiftSlot1Room2, shiftSlot2Room1, cancelledSlot]
    expect(
      computeDefaultRequiredExamSets({
        mode: 'SHARED_PER_SHIFT',
        shifts,
        eligibleStudentCount: 45,
      }),
    ).toBe(2)

    expect(
      computeMaxAllowedExamSets({
        mode: 'SHARED_PER_SHIFT',
        shifts,
        eligibleStudentCount: 45,
      }),
    ).toBe(2)
  })

  it('computes balanced per-room peak across distinct time slots for UNIQUE_PER_STUDENT', () => {
    const shifts = [shiftSlot1Room1, shiftSlot1Room2, shiftSlot2Room1]
    // 40 SV trên slot 1 (2 phòng × 24 = 48 chỗ) -> 20 bộ đề/phòng (chia đều 20 SV/phòng)
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts: [shiftSlot1Room1, shiftSlot1Room2],
        eligibleStudentCount: 40,
      }),
    ).toBe(20)

    // 60 SV trên 2 khung giờ (slot 1: 48 chỗ -> đỉnh 24; slot 2: 12 SV -> 12) => 36
    expect(
      computeDefaultRequiredExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts,
        eligibleStudentCount: 60,
      }),
    ).toBe(36)

    // Max allowed = sum of per-slot peak seats (24 + 24 = 48)
    expect(
      computeMaxAllowedExamSets({
        mode: 'UNIQUE_PER_STUDENT',
        shifts,
        eligibleStudentCount: 40,
      }),
    ).toBe(48)
  })
})
