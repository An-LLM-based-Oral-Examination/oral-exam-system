import { describe, expect, it } from 'vitest'
import { clarifyToastText, userMessage } from './userMessage'

describe('user-facing API errors', () => {
  it.each([
    'NOT_FOUND: Môn học không tồn tại.',
    'NOT FOUND: Môn học không tồn tại.',
    'not_found — Môn học không tồn tại.',
    'BAD_REQUEST: Môn học không tồn tại.',
    'INTERNAL_SERVER_ERROR: Môn học không tồn tại.',
  ])('removes only the leading status prefix: %s', (detail) => {
    expect(userMessage({ detail }, 'Không tải được dữ liệu.')).toBe('Môn học không tồn tại.')
    expect(clarifyToastText(detail)).toBe('Môn học không tồn tại.')
  })

  it('preserves the meaning when a status code is part of the message', () => {
    expect(userMessage({ detail: 'Mã NOT_FOUND đang được tra cứu.' }, 'Lỗi.'))
      .toBe('Mã NOT_FOUND đang được tra cứu.')
  })

  it.each([
    'NOT_FOUND: Npgsql.PostgresException: 42P01',
    'INTERNAL_SERVER_ERROR: at Handler.cs:line 12',
  ])('uses a safe fallback for internal details: %s', (detail) => {
    expect(userMessage({ detail }, 'Không tải được dữ liệu.')).toBe('Không tải được dữ liệu.')
    expect(clarifyToastText(detail)).toBe('Không thực hiện được thao tác. Vui lòng thử lại.')
  })

  it.each([
    ['REASON_REQUIRED', 'lý do'],
    ['INVALID_DECISION', 'Quyết định'],
    ['INVALID_REQUEST', 'yêu cầu'],
    ['INCIDENT_CONFLICT', 'xung đột'],
    ['TICKET_NOT_IN_PROGRESS', 'đang làm bài'],
    ['EXAM_NOT_STARTED', 'chưa bắt đầu'],
    ['SESSION_NOT_HELD', 'tạm giữ'],
    ['INVALID_INCIDENT', 'sự cố'],
    ['INVALID_HASH', 'SHA-256'],
    ['INVALID_QUESTION', 'bộ đề'],
    ['INVALID_ITEM', 'Ý câu hỏi'],
    ['INVALID_COUNT', 'đồng bộ'],
    ['DELIVERY_LOCKED', 'khóa đồng bộ'],
    ['RETRY_WINDOW_ACTIVE', 'còn hiệu lực'],
    ['KIOSK_VERSION_UNAVAILABLE', 'phiên bản ứng dụng Kiosk'],
    ['FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.'],
    ['NOT_FOUND', 'Không tìm thấy vé thi hoặc dữ liệu yêu cầu.'],
  ])('maps raw BE recovery error code %s to Vietnamese', (code, expectedSnippet) => {
    expect(userMessage({ detail: code }, 'Lỗi mặc định.')).toContain(expectedSnippet)
    expect(userMessage({ code }, 'Lỗi mặc định.')).toContain(expectedSnippet)
    expect(clarifyToastText(code)).toContain(expectedSnippet)
  })

  it.each([
    [
      'CONFLICT: Không thể vô hiệu hóa học kỳ khi vẫn còn ca thi thật đang lên lịch hoặc đang diễn ra (scheduled/in_progress).',
      'Không thể vô hiệu hóa học kỳ khi vẫn còn ca thi thật đang lên lịch hoặc đang diễn ra.',
    ],
    [
      'CONFLICT: Không thể vô hiệu hóa học kỳ khi vẫn còn ca kiểm tra trên lớp chưa chốt điểm (SCHEDULED/IN_PROGRESS/CLOSED).',
      'Không thể vô hiệu hóa học kỳ khi vẫn còn ca kiểm tra trên lớp chưa chốt điểm.',
    ],
    [
      'CONFLICT: Không thể thu hẹp thời gian học kỳ vì đang có kỳ thi thật (OfficialExamSession) nằm ngoài khoảng ngày mới.',
      'Không thể thu hẹp thời gian học kỳ vì đang có kỳ thi thật nằm ngoài khoảng ngày mới.',
    ],
    [
      'CONFLICT: Không thể khóa hoặc đổi vai trò Giảng viên đang được phân công chấm lại đơn phúc khảo (ASSIGNED_TO_LECTURER).',
      'Không thể khóa hoặc đổi vai trò Giảng viên đang được phân công chấm lại đơn phúc khảo.',
    ],
    [
      'CONFLICT: Không thể vô hiệu hóa môn học khi đang có ca thi thật ở trạng thái scheduled hoặc in_progress.',
      'Không thể vô hiệu hóa môn học khi đang có ca thi thật đang lên lịch hoặc đang diễn ra.',
    ],
    [
      'CONFLICT: Không thể tắt mở môn trong học kỳ khi đang có ca kiểm tra trên lớp (MF-05) đang mở hoặc đã đóng chưa chốt sổ.',
      'Không thể tắt mở môn trong học kỳ khi đang có ca kiểm tra trên lớp đang mở hoặc đã đóng chưa chốt sổ.',
    ],
    [
      'VALIDATION: Phạm vi gửi thông báo chỉ chấp nhận USER, ROLE hoặc ALL_ACTIVE.',
      'Phạm vi gửi thông báo chỉ hỗ trợ gửi theo tài khoản cụ thể, theo vai trò hoặc toàn bộ tài khoản đang hoạt động.',
    ],
    [
      'VALIDATION: Mã sinh viên (StudentCode) là bắt buộc đối với vai trò student.',
      'Mã sinh viên là bắt buộc đối với vai trò Sinh viên.',
    ],
    [
      'FORBIDDEN: Bạn không có quyền xử lý tác vụ DLQ này.',
      'Bạn không có quyền xử lý bài chấm lỗi này.',
    ],
    [
      'CONFLICT: Tác vụ DLQ đã được xử lý trước đó.',
      'Bài chấm lỗi đã được xử lý trước đó.',
    ],
    [
      'VALIDATION: Giờ kết thúc (EndTime) phải sau giờ bắt đầu (StartTime).',
      'Giờ kết thúc phải sau giờ bắt đầu.',
    ],
    [
      'VALIDATION: Người dùng không có vai trò Trưởng bộ môn (department_head).',
      'Người dùng không có vai trò Trưởng bộ môn.',
    ],
    [
      'CONFLICT: OFFICIAL_EXAM_RESET_ACTIVE_SHIFT — Không thể dọn dữ liệu thi thật khi vẫn còn 1 ca thi đang diễn ra hoặc đã mở đề.',
      'Không thể dọn dữ liệu thi thật khi vẫn còn 1 ca thi đang diễn ra hoặc đã mở đề.',
    ],
    [
      'CONFLICT: OFFICIAL_EXAM_RESET_ACTIVE_GRADING_JOBS: Không thể dọn dữ liệu thi thật khi vẫn còn 2 bài thi đang chờ chấm.',
      'Không thể dọn dữ liệu thi thật khi vẫn còn 2 bài thi đang chờ chấm.',
    ],
  ])('humanizes admin technical terms cleanly: %s', (raw, expected) => {
    expect(userMessage({ detail: raw }, 'Lỗi mặc định.')).toBe(expected)
    expect(clarifyToastText(raw)).toBe(expected)
  })

  it('falls back safely when stripping technical tokens leaves an empty string', () => {
    expect(userMessage({ detail: '(CourseId)' }, 'Lỗi mặc định.')).toBe('Lỗi mặc định.')
    expect(clarifyToastText('(EndTime)')).toBe('Không thực hiện được thao tác. Vui lòng thử lại.')
  })
})
