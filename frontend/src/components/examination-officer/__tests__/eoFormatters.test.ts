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
  formatShiftAuditDetail,
  formatShiftAuditActionLabel,
  formatSuspensionReason,
  getShiftAuditTone,
  getSessionStatusMeta,
  getOperationalStageMeta,
  getShiftStatusMeta,
  getTicketStatusMeta,
  isSemesterOpenForSetup,
  RECOMMENDED_MAX_ROOMS_PER_SHIFT,
} from '../eoFormatters'

describe('isSemesterOpenForSetup', () => {
  const semester = { isActive: true, endDate: '2026-12-27' }

  it('keeps an active semester open through its end date in Vietnam time', () => {
    expect(isSemesterOpenForSetup(semester, new Date('2026-12-27T16:59:00.000Z'))).toBe(true)
    expect(isSemesterOpenForSetup(semester, new Date('2026-12-27T17:00:00.000Z'))).toBe(false)
  })

  it('treats inactive or invalidly dated semesters as closed for setup', () => {
    expect(isSemesterOpenForSetup({ ...semester, isActive: false }, new Date('2026-12-20T00:00:00Z'))).toBe(false)
    expect(isSemesterOpenForSetup({ isActive: true, endDate: '' }, new Date('2026-12-20T00:00:00Z'))).toBe(false)
  })
})

describe('buildShiftRoomRecommendation', () => {
  it('handles 0 students cleanly with default 24 seats', () => {
    const rec = buildShiftRoomRecommendation(0)
    expect(rec.totalStudents).toBe(0)
    expect(rec.recommendedShifts).toBe(0)
    expect(rec.totalRooms).toBe(0)
    expect(rec.suggestedMaxSeats).toBe(24)
    expect(rec.shifts).toEqual([])
  })

  it('exposes RECOMMENDED_MAX_ROOMS_PER_SHIFT = 5 and keeps 1–5 rooms (up to 120 SV) in 1 shift', () => {
    expect(RECOMMENDED_MAX_ROOMS_PER_SHIFT).toBe(5)

    const rec100 = buildShiftRoomRecommendation(100)
    expect(rec100.recommendedShifts).toBe(1)
    expect(rec100.totalRooms).toBe(5)
    expect(rec100.roomsPerShiftText).toBe('5 phòng/ca')
    expect(rec100.suggestedMaxSeats).toBe(24)
    expect(rec100.shifts).toHaveLength(1)
    expect(rec100.shifts[0]).toMatchObject({
      label: 'Ca 1 (ca duy nhất)',
      studentsPerShift: 100,
      roomsCount: 5,
      roomCapacities: [20, 20, 20, 20, 20],
      roomDistributionText: '5 phòng × 20 SV',
    })

    const rec120 = buildShiftRoomRecommendation(120)
    expect(rec120.recommendedShifts).toBe(1)
    expect(rec120.totalRooms).toBe(5)
    expect(rec120.roomsPerShiftText).toBe('5 phòng/ca')
    expect(rec120.shifts[0]).toMatchObject({
      label: 'Ca 1 (ca duy nhất)',
      studentsPerShift: 120,
      roomsCount: 5,
      roomCapacities: [24, 24, 24, 24, 24],
      roomDistributionText: '5 phòng × 24 SV',
    })
  })

  it('suggests 2 shifts starting at 6 rooms (132 SV: balanced 3+3 rooms) and 200 SV (5x24 + 4x20)', () => {
    const rec132 = buildShiftRoomRecommendation(132)
    expect(rec132.recommendedShifts).toBe(2)
    expect(rec132.totalRooms).toBe(6)
    expect(rec132.roomsPerShiftText).toBe('3 phòng/ca')
    expect(rec132.suggestedMaxSeats).toBe(24)
    expect(rec132.shifts[0]).toMatchObject({
      label: 'Ca 1',
      studentsPerShift: 72,
      roomsCount: 3,
      roomDistributionText: '3 phòng × 24 SV',
    })
    expect(rec132.shifts[1]).toMatchObject({
      label: 'Ca 2 (ca cuối)',
      studentsPerShift: 60,
      roomsCount: 3,
      roomDistributionText: '3 phòng × 20 SV',
    })

    const rec200 = buildShiftRoomRecommendation(200)
    expect(rec200.recommendedShifts).toBe(2)
    expect(rec200.totalRooms).toBe(9)
    expect(rec200.roomsPerShiftText).toBe('4–5 phòng/ca')
    expect(rec200.shifts[0]).toMatchObject({
      label: 'Ca 1',
      studentsPerShift: 120,
      roomsCount: 5,
      roomDistributionText: '5 phòng × 24 SV',
    })
    expect(rec200.shifts[1]).toMatchObject({
      label: 'Ca 2 (ca cuối)',
      studentsPerShift: 80,
      roomsCount: 4,
      roomDistributionText: '4 phòng × 20 SV',
    })
  })

  it('groups identical full shifts cleanly for 260 students (11 rooms across 3 balanced shifts: 4x24, 4x24, 68 SV)', () => {
    const rec = buildShiftRoomRecommendation(260)
    expect(rec.recommendedShifts).toBe(3)
    expect(rec.totalRooms).toBe(11)
    expect(rec.roomsPerShiftText).toBe('3–4 phòng/ca')
    expect(rec.shifts[0]).toMatchObject({
      label: 'Ca 1 – Ca 2',
      shiftCount: 2,
      studentsPerShift: 96,
      roomDistributionText: '4 phòng × 24 SV',
    })
    expect(rec.shifts[1]).toMatchObject({
      label: 'Ca 3 (ca cuối)',
      studentsPerShift: 68,
      roomDistributionText: '2 phòng × 23 SV & 1 phòng × 22 SV',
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
    expect(getOperationalStageMeta('AWAITING_AUDIT').label).toBe('Chờ hậu kiểm')
    expect(getOperationalStageMeta('CONCLUDED').label).toBe('Đã hoàn tất')
    expect(formatSuspensionReason('[SUSPENDED - Blur=4] Rời cửa sổ nhiều lần')).toBe(
      'Đình chỉ (4 lần rời màn hình): Rời cửa sổ nhiều lần',
    )
  })

  it('formats shift audit details for people and omits technical payloads', () => {
    expect(formatShiftAuditActionLabel('KIOSK_RECORDING_ACCEPTED')).toBe(
      'Đã tiếp nhận bản ghi âm',
    )
    expect(formatShiftAuditActionLabel('KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED')).toBe(
      'Cấp quyền tải bản ghi âm',
    )
    expect(formatShiftAuditActionLabel('UNKNOWN_FUTURE_ACTION')).toBe('Hoạt động trong ca thi')

    expect(formatShiftAuditDetail('LOCK_TICKET_GRADE', 'is_locked=true')).toBe(
      'Điểm bài thi đã được khóa.',
    )
    expect(formatShiftAuditDetail('LOCK_TICKET_GRADE', 'is_locked=false')).toBe(
      'Điểm bài thi đã được mở khóa.',
    )
    expect(formatShiftAuditDetail('PROCTOR_ATTENDANCE_UPDATED', 'status=IN_PROGRESS;seat_number=2')).toBe(
      'Ghế số 2 · Đang làm bài thi',
    )
    expect(
      formatShiftAuditDetail(
        'KIOSK_RECORDING_ACCEPTED',
        '{"questionOrder":3,"selectedTakeNumber":1,"submissionId":"c957b6d1-38c7-4ae0-bddb-f5d8a7ef1342"}',
      ),
    ).toBe('Câu hỏi 3 · Lượt ghi thứ 1')
    expect(
      formatShiftAuditDetail(
        'KIOSK_QUESTION_AUDIO_UPLOAD_AUTHORIZED',
        '{"objectKey":"private/path/file.webm","questionId":"c957b6d1-38c7-4ae0-bddb-f5d8a7ef1342"}',
      ),
    ).toBe('Quyền tải bản ghi âm lên hệ thống đã được cấp.')
    expect(formatShiftAuditDetail('KIOSK_TICKET_SUSPENDED', '[SUSPENDED - Blur=5] Rời cửa sổ nhiều lần')).toBe(
      'Đình chỉ (5 lần rời màn hình): Rời cửa sổ nhiều lần',
    )
    expect(formatShiftAuditDetail('UNKNOWN_FUTURE_ACTION', 'internal_flag=true')).toBeNull()
    expect(formatShiftAuditDetail('REASSIGN_SHIFT_STAFF', 'Đổi Giám khảo từ GV cũ sang GV mới')).toBe(
      'Đổi Giám khảo từ GV cũ sang GV mới',
    )

    expect(getShiftAuditTone('KIOSK_TICKET_SUSPENDED')).toBe('danger')
    expect(getShiftAuditTone('KIOSK_TICKET_UNSUSPENDED')).toBe('success')
    expect(getShiftAuditTone('SHIFT_GRADING_FINALIZED')).toBe('success')
    expect(getShiftAuditTone('KIOSK_EMERGENCY_EXIT_CHALLENGE_ISSUED')).toBe('warning')
    expect(getShiftAuditTone('KIOSK_RECORDING_ACCEPTED')).toBe('neutral')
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
