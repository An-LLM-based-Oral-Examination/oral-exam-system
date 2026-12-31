import { describe, expect, it } from 'vitest'
import {
  extractProblemDetails,
  mapProblemFieldErrors,
  omitRedundantFieldProblem,
} from './problemDetails'

describe('problemDetails helpers', () => {
  it('extracts flattened apiClient ProblemDetails with status flags and traceId', () => {
    const parsed = extractProblemDetails(
      {
        status: 409,
        title: 'Conflict',
        detail: 'CONFLICT: Email đã tồn tại trong hệ thống.',
        errorCode: 'DUPLICATE_EMAIL',
        traceId: 'trace-123',
      },
      'Thao tác thất bại.',
    )

    expect(parsed.status).toBe(409)
    expect(parsed.isConflict).toBe(true)
    expect(parsed.isAuthError).toBe(false)
    expect(parsed.detail).toBe('Email đã tồn tại trong hệ thống.')
    expect(parsed.errorCode).toBe('DUPLICATE_EMAIL')
    expect(parsed.traceId).toBe('trace-123')
  })

  it('unwraps Axios-wrapped response.data ProblemDetails and maps PascalCase field errors', () => {
    const axiosErr = {
      response: {
        status: 400,
        data: {
          title: 'Validation Failed',
          detail: 'Dữ liệu đầu vào không hợp lệ.',
          errors: {
            Email: ['Email không đúng định dạng.'],
            'request.TemporaryPassword': ['Mật khẩu tạm thời phải từ 8 ký tự.'],
            StudentCode: ['Mã sinh viên bắt buộc khi vai trò là student.'],
          },
        },
      },
    }

    const parsed = extractProblemDetails(axiosErr, 'Lỗi mặc định.')
    expect(parsed.status).toBe(400)
    expect(parsed.detail).toBe('Dữ liệu đầu vào không hợp lệ.')
    expect(parsed.fieldErrors).toEqual({
      email: 'Email không đúng định dạng.',
      temporaryPassword: 'Mật khẩu tạm thời phải từ 8 ký tự.',
      studentCode: 'Mã sinh viên bắt buộc khi vai trò là student.',
    })

    const mapped = mapProblemFieldErrors(axiosErr, ['email', 'temporaryPassword', 'studentCode'])
    expect(mapped).toEqual({
      email: 'Email không đúng định dạng.',
      temporaryPassword: 'Mật khẩu tạm thời phải từ 8 ký tự.',
      studentCode: 'Mã sinh viên bắt buộc khi vai trò là student.',
    })
  })

  it.each([
    [401, 'isAuthError'],
    [403, 'isAuthError'],
    [410, 'isGone'],
    [429, 'isRateLimited'],
  ] as const)('classifies HTTP %i status flag %s and provides Vietnamese fallback', (status, flag) => {
    const parsed = extractProblemDetails({ status }, 'Lỗi mặc định.')
    expect(parsed[flag]).toBe(true)
    expect(parsed.detail.length).toBeGreaterThan(10)
  })

  it('handles array errors payloads without generating numeric fieldErrors keys', () => {
    const parsed = extractProblemDetails(
      {
        status: 400,
        detail: 'Dữ liệu không hợp lệ.',
        errors: ['Top-level array error'],
      },
      'Lỗi mặc định.',
    )

    expect(parsed.fieldErrors).toEqual({})
    expect(parsed.fieldMessages).toEqual([])
    expect(parsed.detail).toBe('Dữ liệu không hợp lệ.')
  })

  it('suppresses SQL/Postgres detail and does not leak raw Axios 500 transport message', () => {
    const axiosErr = Object.assign(new Error('Request failed with status code 500'), {
      response: {
        status: 500,
        data: {
          status: 500,
          detail: 'PostgresException: 42703: column "bad_col" does not exist',
        },
      },
    })

    const parsed = extractProblemDetails(axiosErr, 'Lỗi hệ thống an toàn.')
    expect(parsed.status).toBe(500)
    expect(parsed.detail).toBe('Lỗi hệ thống an toàn.')
    expect(parsed.detail).not.toMatch(/PostgresException|42703|Request failed with status code/i)

    const rawAxiosWithoutDetail = new Error('Request failed with status code 500')
    const parsedTransportOnly = extractProblemDetails(rawAxiosWithoutDetail, 'Không kết nối được máy chủ.')
    expect(parsedTransportOnly.detail).toBe('Không kết nối được máy chủ.')
  })

  it('uses role-neutral 403 fallback and handles 426 KIOSK_UPGRADE_REQUIRED', () => {
    const forbidden = extractProblemDetails({ status: 403 }, 'Fallback')
    expect(forbidden.isAuthError).toBe(true)
    expect(forbidden.detail).toBe('Bạn không có quyền thực hiện thao tác này.')
    expect(forbidden.detail).not.toMatch(/quản trị/i)

    const upgrade = extractProblemDetails(
      { status: 426, errorCode: 'KIOSK_UPGRADE_REQUIRED' },
      'Fallback',
    )
    expect(upgrade.status).toBe(426)
    expect(upgrade.detail).toMatch(/cập nhật ứng dụng Desktop Kiosk/i)
  })

  it('suppresses standard English HTTP titles when detail is missing or suppressed by TECHNICAL_PATTERNS', () => {
    const unavailable = extractProblemDetails(
      { status: 503, title: 'Service Unavailable' },
      'Dịch vụ tạm thời gián đoạn, vui lòng thử lại.',
    )
    expect(unavailable.detail).toBe('Dịch vụ tạm thời gián đoạn, vui lòng thử lại.')

    const unauthorized = extractProblemDetails(
      { status: 401, title: 'Unauthorized' },
      'Fallback',
    )
    expect(unauthorized.detail).toBe(
      'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.',
    )

    const rateLimited = extractProblemDetails(
      { status: 429, title: 'Too Many Requests' },
      'Fallback',
    )
    expect(rateLimited.detail).toBe(
      'Hệ thống đang giới hạn tần suất truy cập. Vui lòng thử lại sau ít phút.',
    )

    const sqlWithEnglishTitle = extractProblemDetails(
      {
        status: 500,
        title: 'Internal Server Error',
        detail: 'Npgsql.PostgresException: 23505: duplicate key value',
      },
      'Không thể xử lý yêu cầu lúc này. Vui lòng thử lại.',
    )
    expect(sqlWithEnglishTitle.detail).toBe('Không thể xử lý yêu cầu lúc này. Vui lòng thử lại.')
    expect(sqlWithEnglishTitle.detail).not.toMatch(/Internal Server Error|PostgresException/i)
  })

  it('omits top dialog banner problem only when its detail duplicates an already-mapped inline field error', () => {
    const fieldOnlyPayload = {
      status: 400,
      title: 'One or more validation errors occurred.',
      errors: { Email: ['Email không đúng định dạng.'] },
    }
    const parsedDup = extractProblemDetails(fieldOnlyPayload, 'Không thể lưu.')
    const mappedDup = mapProblemFieldErrors(fieldOnlyPayload, ['email'] as const)
    expect(parsedDup.detail).toBe('Email không đúng định dạng.')
    expect(omitRedundantFieldProblem(parsedDup, mappedDup)).toBeNull()

    const distinctSummaryPayload = {
      status: 422,
      detail: 'Dữ liệu cấu hình vi phạm quy tắc học thuật.',
      errors: { Email: ['Email không đúng định dạng.'] },
    }
    const parsedDistinct = extractProblemDetails(distinctSummaryPayload, 'Không thể lưu.')
    const mappedDistinct = mapProblemFieldErrors(distinctSummaryPayload, ['email'] as const)
    expect(omitRedundantFieldProblem(parsedDistinct, mappedDistinct)).toEqual(parsedDistinct)

    const unmappedFieldPayload = {
      status: 400,
      errors: { OtherField: ['Thiếu thông tin bắt buộc.'] },
    }
    const parsedUnmapped = extractProblemDetails(unmappedFieldPayload, 'Không thể lưu.')
    const mappedUnmapped = mapProblemFieldErrors(unmappedFieldPayload, ['email'] as const)
    expect(omitRedundantFieldProblem(parsedUnmapped, mappedUnmapped)).toEqual(parsedUnmapped)
  })
})
