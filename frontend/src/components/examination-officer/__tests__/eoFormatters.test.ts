import { describe, expect, it } from 'vitest'
import { eoUi } from '../eoUi'
import {
  buildShiftRoomRecommendation,
  formatAntiCheatEventLabel,
  formatAttemptTypeLabel,
  formatDlqStatusLabel,
  formatDlqTaskTypeLabel,
  formatExamWaveBlockLabel,
  formatPreparationStatusLabel,
  formatRoomLabLabel,
  formatSeverityLabel,
  formatShiftAuditActionLabel,
  formatSuspensionReason,
  getSessionStatusMeta,
  getShiftStatusMeta,
  getTicketStatusMeta,
} from '../eoFormatters'

describe('buildShiftRoomRecommendation', () => {
  it('handles 0 students cleanly with default 24 seats', () => {
    const rec = buildShiftRoomRecommendation(0)
    expect(rec.totalStudents).toBe(0)
    expect(rec.recommendedShifts).toBe(0)
    expect(rec.totalRooms).toBe(0)
    expect(rec.suggestedMaxSeats).toBe(24)
    expect(rec.shifts).toEqual([])
  })

  it('splits 100 students with hard cap 24/room into 5 rooms across 2 shifts: Ca 1 (72: 3x24) & Ca 2 (28: 2x14)', () => {
    const rec = buildShiftRoomRecommendation(100)
    expect(rec.recommendedShifts).toBe(2)
    expect(rec.totalRooms).toBe(5)
    expect(rec.roomsPerShiftText).toBe('2–3 phòng/ca')
    expect(rec.suggestedMaxSeats).toBe(24)
    expect(rec.shifts).toHaveLength(2)
    expect(rec.shifts[0]).toMatchObject({
      label: 'Ca 1',
      studentsPerShift: 72,
      roomsCount: 3,
      roomCapacities: [24, 24, 24],
      roomDistributionText: '3 phòng × 24 SV',
    })
    expect(rec.shifts[1]).toMatchObject({
      label: 'Ca 2 (ca cuối)',
      studentsPerShift: 28,
      roomsCount: 2,
      roomCapacities: [14, 14],
      roomDistributionText: '2 phòng × 14 SV',
    })
  })

  it('splits 132 students into 2 shifts of 3 rooms each: Ca 1 (72 SV: 3x24) and Ca 2 (60 SV: 3x20)', () => {
    const rec = buildShiftRoomRecommendation(132)
    expect(rec.recommendedShifts).toBe(2)
    expect(rec.totalRooms).toBe(6)
    expect(rec.roomsPerShiftText).toBe('3 phòng/ca')
    expect(rec.suggestedMaxSeats).toBe(24)
    expect(rec.shifts[0]).toMatchObject({
      label: 'Ca 1',
      studentsPerShift: 72,
      roomsCount: 3,
      roomDistributionText: '3 phòng × 24 SV',
    })
    expect(rec.shifts[1]).toMatchObject({
      label: 'Ca 2 (ca cuối)',
      studentsPerShift: 60,
      roomsCount: 3,
      roomDistributionText: '3 phòng × 20 SV',
    })
  })

  it('splits 120 students into 2 shifts (3 rooms + 2 rooms, 24 SV/room)', () => {
    const rec = buildShiftRoomRecommendation(120)
    expect(rec.recommendedShifts).toBe(2)
    expect(rec.totalRooms).toBe(5)
    expect(rec.roomsPerShiftText).toBe('2–3 phòng/ca')
    expect(rec.shifts[0]).toMatchObject({
      label: 'Ca 1',
      studentsPerShift: 72,
      roomsCount: 3,
      roomDistributionText: '3 phòng × 24 SV',
    })
    expect(rec.shifts[1]).toMatchObject({
      label: 'Ca 2 (ca cuối)',
      studentsPerShift: 48,
      roomsCount: 2,
      roomDistributionText: '2 phòng × 24 SV',
    })
  })

  it('groups identical full shifts cleanly for 200 students (9 rooms across 3 shifts: 3x24, 3x24, 56 SV)', () => {
    const rec = buildShiftRoomRecommendation(200)
    expect(rec.recommendedShifts).toBe(3)
    expect(rec.totalRooms).toBe(9)
    expect(rec.shifts[0]).toMatchObject({
      label: 'Ca 1 – Ca 2',
      shiftCount: 2,
      studentsPerShift: 72,
      roomDistributionText: '3 phòng × 24 SV',
    })
    expect(rec.shifts[1]).toMatchObject({
      label: 'Ca 3 (ca cuối)',
      studentsPerShift: 56,
      roomDistributionText: '2 phòng × 19 SV & 1 phòng × 18 SV',
    })
  })
})

describe('EO Vietnamese display formatters', () => {
  it('formats attempt types, waves, preparation statuses, grading tasks, and anti-cheat events in plain Vietnamese', () => {
    expect(formatAttemptTypeLabel('FE')).toBe('Thi lần 1')
    expect(formatAttemptTypeLabel('RE')).toBe('Thi lại')
    expect(formatExamWaveBlockLabel('B10W')).toBe('Học kỳ chính (10 tuần)')
    expect(formatExamWaveBlockLabel('B3W')).toBe('Học kỳ rút gọn (3 tuần)')
    expect(formatPreparationStatusLabel('HANDED_OVER')).toBe('Đã bàn giao đề')
    expect(formatPreparationStatusLabel('IN_PROGRESS')).toBe('Đang chuẩn bị đề')
    expect(formatDlqStatusLabel('pending')).toBe('Chờ xử lý')
    expect(formatDlqStatusLabel('resolved')).toBe('Đã xử lý')
    expect(formatDlqStatusLabel('abandoned')).toBe('Đã đóng')
    expect(formatDlqTaskTypeLabel('OFFICIAL_GRADING')).toBe('Chấm bài thi chính thức')
    expect(formatDlqTaskTypeLabel('OfficialExamGrading')).toBe('Chấm bài thi chính thức')
    expect(formatAntiCheatEventLabel('WINDOW_BLUR')).toBe('Rời cửa sổ thi')
    expect(formatAntiCheatEventLabel('REMOTE_CONTROL')).toBe('Phát hiện điều khiển từ xa')
    expect(formatAntiCheatEventLabel('REMOTE_TOOL_BACKGROUND')).toBe('Công cụ điều khiển từ xa chạy nền')
    expect(formatAntiCheatEventLabel('PROCTOR_REPORTED_VIOLATION')).toBe(
      'Giám thị lập biên bản vi phạm',
    )
    expect(formatAntiCheatEventLabel('TAB_SWITCH_OR_BLUR')).toBe('Chuyển cửa sổ / rời màn hình')
    expect(formatAntiCheatEventLabel('UNAUTHORIZED_DEVICE')).toBe('Sử dụng thiết bị / tài liệu cấm')
    expect(formatAntiCheatEventLabel('IDENTITY_MISMATCH')).toBe('Sai lệch thẻ SV / CCCD')
    expect(formatShiftAuditActionLabel('KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED')).toBe(
      'Cấp mã thoát khẩn cấp',
    )
    expect(formatShiftAuditActionLabel('KIOSK_EMERGENCY_EXIT_CHALLENGE_CONSUMED')).toBe(
      'Đã dùng mã thoát khẩn cấp',
    )
    expect(formatAntiCheatEventLabel('UNKNOWN_FUTURE_CODE')).toBe('Cảnh báo quy chế')
    expect(formatSeverityLabel('CRITICAL')).toBe('Nghiêm trọng')
    expect(getSessionStatusMeta('concluded').label).toBe('Đã kết thúc')
    expect(getSessionStatusMeta('grading').label).toBe('Đang chấm bài')
    expect(getSessionStatusMeta('auditing').label).toBe('Đang hậu kiểm')
    expect(formatSuspensionReason('[SUSPENDED - Blur=4] Rời cửa sổ nhiều lần')).toBe(
      'Đình chỉ (4 lần rời màn hình): Rời cửa sổ nhiều lần',
    )
  })

  it('never duplicates Phòng prefix in formatRoomLabLabel and returns eoUi pill tokens', () => {
    expect(formatRoomLabLabel('Phòng 101')).toBe('Phòng 101')
    expect(formatRoomLabLabel('phòng 202')).toBe('phòng 202')
    expect(formatRoomLabLabel('Lab 401')).toBe('Phòng Lab 401')
    expect(formatRoomLabLabel('305')).toBe('Phòng 305')
    expect(formatRoomLabLabel('')).toBe('—')
    expect(formatRoomLabLabel(null)).toBe('—')
    expect(getShiftStatusMeta('in_progress').chipClass).toBe(eoUi.pillSuccess)
    expect(getTicketStatusMeta('PUBLISHED').chipClass).toBe(eoUi.pillSuccess)
  })
})
