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
    ['FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.'],
    ['NOT_FOUND', 'Không tìm thấy vé thi hoặc dữ liệu yêu cầu.'],
  ])('maps raw BE recovery error code %s to Vietnamese', (code, expectedSnippet) => {
    expect(userMessage({ detail: code }, 'Lỗi mặc định.')).toContain(expectedSnippet)
    expect(userMessage({ code }, 'Lỗi mặc định.')).toContain(expectedSnippet)
    expect(clarifyToastText(code)).toContain(expectedSnippet)
  })
})
