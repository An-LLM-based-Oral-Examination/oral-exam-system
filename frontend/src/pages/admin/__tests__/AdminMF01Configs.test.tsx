import { MemoryRouter } from 'react-router-dom'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminConfigsPage } from '../AdminConfigsPage'
import { LIVE_PRACTICE_CONFIG_RULES, MF01_CONFIG_RULES } from '../mf01ConfigRules'
import { adminService, type SystemConfigItem } from '@/services/admin.service'
import { toast } from '@/components/common/toastStore'

vi.mock('@/services/admin.service', () => ({
  adminService: {
    getSystemConfigs: vi.fn(),
    updateSystemConfig: vi.fn(),
  },
}))

vi.mock('@/components/common/toastStore', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
}))

const mockGetSystemConfigs = vi.mocked(adminService.getSystemConfigs)
const mockUpdateSystemConfig = vi.mocked(adminService.updateSystemConfig)
const mockToastError = vi.mocked(toast.error)
const mockToastSuccess = vi.mocked(toast.success)

const initialMF01Configs: SystemConfigItem[] = [
  {
    id: 'cfg-1',
    key: 'MaxPracticeFollowUpQuestions',
    value: '2',
    description: 'Số câu hỏi phụ tối đa khi điểm câu gốc trong [4.0, 8.0].',
    updatedAt: '2026-11-15T00:00:00Z',
  },
  {
    id: 'cfg-2',
    key: 'MinMixedPracticeQuestions',
    value: '3',
    description: 'Số câu hỏi tối thiểu trong phiên Progressive/Mixed.',
    updatedAt: '2026-11-15T00:00:00Z',
  },
  {
    id: 'cfg-3',
    key: 'MaxMixedPracticeQuestions',
    value: '10',
    description: 'Số câu hỏi tối đa trong phiên Progressive/Mixed.',
    updatedAt: '2026-11-15T00:00:00Z',
  },
  {
    id: 'cfg-4',
    key: 'TranscriptBufferSeconds',
    value: '60',
    description: 'Thời gian đệm nghe audio/sửa transcript.',
    updatedAt: '2026-11-15T00:00:00Z',
  },
  {
    id: 'cfg-5',
    key: 'SessionInactivityTimeoutMinutes',
    value: '5',
    description: 'Thời gian không tương tác trước khi tự động đóng phiên.',
    updatedAt: '2026-11-15T00:00:00Z',
  },
  {
    id: 'cfg-6',
    key: 'MaxPracticeQuestionsPerSession',
    value: '10',
    description: 'Số lượng câu hỏi luyện tập tối đa trong một phiên đơn mức độ (1 đến 50 câu, mặc định 10).',
    updatedAt: '2026-11-15T00:00:00Z',
  },
]

describe('AdminConfigsPage — MF-01 Configs Validation & Management (M3)', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mockGetSystemConfigs.mockResolvedValue(initialMF01Configs)
  })

  it('1. Đọc đúng định nghĩa allowlist và rules cấu hình MF-01', () => {
    expect(MF01_CONFIG_RULES.MaxPracticeFollowUpQuestions.min).toBe(1)
    expect(MF01_CONFIG_RULES.MaxPracticeFollowUpQuestions.max).toBe(5)
    expect(MF01_CONFIG_RULES.MinMixedPracticeQuestions.min).toBe(3)
    expect(MF01_CONFIG_RULES.MinMixedPracticeQuestions.max).toBe(50)
    expect(MF01_CONFIG_RULES.MaxMixedPracticeQuestions.min).toBe(3)
    expect(MF01_CONFIG_RULES.MaxMixedPracticeQuestions.max).toBe(50)
    expect(MF01_CONFIG_RULES.MaxPracticeQuestionsPerSession.min).toBe(1)
    expect(MF01_CONFIG_RULES.MaxPracticeQuestionsPerSession.max).toBe(50)
    expect(MF01_CONFIG_RULES.MaxPracticeQuestionsPerSession.defaultValue).toBe('10')
    expect(MF01_CONFIG_RULES.TranscriptBufferSeconds.min).toBe(10)
    expect(MF01_CONFIG_RULES.TranscriptBufferSeconds.max).toBe(300)
    expect(MF01_CONFIG_RULES.SessionInactivityTimeoutMinutes.min).toBe(1)
    expect(MF01_CONFIG_RULES.SessionInactivityTimeoutMinutes.max).toBe(60)
  })

  it('2. Hiển thị danh sách cấu hình MF-01 và khôi phục bộ lọc ?q= từ URL', async () => {
    render(
      <MemoryRouter initialEntries={['/admin/configs?q=Transcript']}>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(mockGetSystemConfigs).toHaveBeenCalled()
      expect(screen.getByRole('heading', { name: 'Cấu hình luyện tập' })).toBeInTheDocument()
      expect(screen.queryByText(/MF-01/i)).toBeNull()
      expect(screen.getAllByText('TranscriptBufferSeconds').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('MaxPracticeFollowUpQuestions')).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText(/Tìm khóa tham số/i)).toHaveValue('Transcript')
  })

  it('3. Từ chối giá trị ngoài khoảng hợp lệ hoặc không phải số nguyên và hiện FieldError', async () => {
    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MaxPracticeFollowUpQuestions').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxPracticeFollowUpQuestions' })[0],
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()

    const input = screen.getByLabelText(/Giá trị cấu hình/i)

    // Decimal string '2.5'
    fireEvent.change(input, { target: { value: '2.5' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(mockToastError).not.toHaveBeenCalled()
    expect(
      screen.getByText('Giá trị cấu hình phải là một số nguyên hợp lệ.'),
    ).toBeInTheDocument()

    // Non-numeric 'abc' (coerced to empty by number input) and explicit empty ''
    fireEvent.change(input, { target: { value: '3' } })
    fireEvent.change(input, { target: { value: 'abc' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(
      screen.getByText('Giá trị cấu hình phải là một số nguyên hợp lệ.'),
    ).toBeInTheDocument()

    fireEvent.change(input, { target: { value: '3' } })
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(
      screen.getByText('Giá trị cấu hình phải là một số nguyên hợp lệ.'),
    ).toBeInTheDocument()

    // Out-of-range '6'
    fireEvent.change(input, { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))

    expect(mockToastError).not.toHaveBeenCalled()
    expect(screen.getByText(/phải nằm trong khoảng từ 1 đến 5/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()

    // Escape closes dialog cleanly
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
  })

  it('4. T8A-F011: Validate hai chiều quan hệ Min/Max giữa MinMixedPracticeQuestions và MaxMixedPracticeQuestions', async () => {
    const customConfigs: SystemConfigItem[] = [
      ...initialMF01Configs.filter(
        (c) => c.key !== 'MinMixedPracticeQuestions' && c.key !== 'MaxMixedPracticeQuestions',
      ),
      {
        id: 'cfg-2',
        key: 'MinMixedPracticeQuestions',
        value: '7',
        description: 'Số câu tối thiểu',
        updatedAt: '2026-11-15T00:00:00Z',
      },
      {
        id: 'cfg-3',
        key: 'MaxMixedPracticeQuestions',
        value: '10',
        description: 'Số câu tối đa',
        updatedAt: '2026-11-15T00:00:00Z',
      },
    ]
    mockGetSystemConfigs.mockResolvedValue(customConfigs)

    const { unmount } = render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MaxMixedPracticeQuestions').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxMixedPracticeQuestions' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))

    expect(mockToastError).not.toHaveBeenCalled()
    expect(
      screen.getByText('Số câu tối đa (6) không được nhỏ hơn số câu tối thiểu (7).'),
    ).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()
    unmount()

    const customConfigs2: SystemConfigItem[] = [
      ...initialMF01Configs.filter(
        (c) => c.key !== 'MinMixedPracticeQuestions' && c.key !== 'MaxMixedPracticeQuestions',
      ),
      {
        id: 'cfg-2',
        key: 'MinMixedPracticeQuestions',
        value: '3',
        description: 'Số câu tối thiểu',
        updatedAt: '2026-11-15T00:00:00Z',
      },
      {
        id: 'cfg-3',
        key: 'MaxMixedPracticeQuestions',
        value: '5',
        description: 'Số câu tối đa',
        updatedAt: '2026-11-15T00:00:00Z',
      },
    ]
    mockGetSystemConfigs.mockResolvedValue(customConfigs2)

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MinMixedPracticeQuestions').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MinMixedPracticeQuestions' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))

    expect(mockToastError).not.toHaveBeenCalled()
    expect(
      screen.getByText('Số câu tối thiểu (6) không được lớn hơn số câu tối đa (5).'),
    ).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()
  })

  it('5. Cập nhật thành công giá trị biên và hiện inline banner + toast', async () => {
    mockUpdateSystemConfig.mockResolvedValue({
      id: 'cfg-1',
      key: 'MaxPracticeFollowUpQuestions',
      value: '1',
      description: 'Số câu hỏi phụ tối đa',
      updatedAt: '2026-11-15T00:00:00Z',
    })

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MaxPracticeFollowUpQuestions').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxPracticeFollowUpQuestions' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))

    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenCalledWith('MaxPracticeFollowUpQuestions', {
        value: '1',
        description: 'Số câu hỏi phụ tối đa khi điểm câu gốc trong [4.0, 8.0].',
      })
      expect(mockToastSuccess).not.toHaveBeenCalled()
      expect(screen.getByRole('status')).toHaveTextContent(
        'Đã cập nhật cấu hình [MaxPracticeFollowUpQuestions].',
      )
    })
  })

  it('6. Ánh xạ lỗi RFC 7807 cả dạng Axios response lẫn flattened 400/422 vào dialog alert & FieldError', async () => {
    mockUpdateSystemConfig
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: {
            detail: 'Giá trị cấu hình không nằm trong giới hạn cho phép của hệ thống.',
            status: 400,
            title: 'Bad Request',
            errors: { Value: ['Giá trị vượt ngưỡng cho phép.'] },
          },
        },
      })
      .mockRejectedValueOnce({
        status: 422,
        detail: 'Vi phạm ràng buộc nghiệp vụ cấu hình.',
        errors: { Value: ['Không hợp lệ ở mức 422.'] },
      })

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('SessionInactivityTimeoutMinutes').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa SessionInactivityTimeoutMinutes' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))

    await waitFor(() => {
      expect(mockToastError).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Giá trị cấu hình không nằm trong giới hạn cho phép của hệ thống.',
      )
      expect(screen.getByText('Giá trị vượt ngưỡng cho phép.')).toBeInTheDocument()
    })

    // Flattened 422 ProblemDetails
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Vi phạm ràng buộc nghiệp vụ cấu hình.',
      )
      expect(screen.getByText('Không hợp lệ ở mức 422.')).toBeInTheDocument()
    })
  })

  it('7. Khởi tạo các tham số mặc định còn thiếu khi system_configs chưa đủ 6 khóa MF-01', async () => {
    mockGetSystemConfigs
      .mockResolvedValueOnce([initialMF01Configs[0]])
      .mockResolvedValueOnce(initialMF01Configs)
    mockUpdateSystemConfig.mockResolvedValue(initialMF01Configs[1])

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    const initBtn = await screen.findByRole('button', {
      name: /Khởi tạo 5 tham số mặc định còn thiếu/i,
    })
    fireEvent.click(initBtn)

    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenCalledTimes(5)
      expect(screen.getByRole('status')).toHaveTextContent(
        /Đã khởi tạo 5 tham số mặc định/i,
      )
    })
  })

  it('8. Hiển thị Loading State, Empty State và ẩn EmptyState khi có lỗi 401/403/429/500 kèm Retry', async () => {
    let resolveConfigs: (data: SystemConfigItem[]) => void
    mockGetSystemConfigs
      .mockReturnValueOnce(
        new Promise((res) => {
          resolveConfigs = res
        }),
      )
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce({ status: 401, detail: 'Phiên đăng nhập hết hạn.' })
      .mockRejectedValueOnce({ status: 403, detail: 'Không có quyền xem cấu hình.' })
      .mockRejectedValueOnce({ status: 429, detail: 'Quá giới hạn yêu cầu.' })
      .mockRejectedValueOnce({
        status: 500,
        detail: 'Npgsql.PostgresException: 42703: column "secret_col" does not exist',
      })
      .mockResolvedValueOnce(initialMF01Configs)

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getByText('Đang tải danh sách tham số...')).toBeInTheDocument()
    })

    resolveConfigs!(initialMF01Configs)
    await waitFor(() => {
      expect(screen.getAllByText('MaxPracticeFollowUpQuestions').length).toBeGreaterThan(0)
    })

    // Empty state
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }))
    await waitFor(() => {
      expect(
        screen.getByText('Chưa có tham số cấu hình luyện tập nào.'),
      ).toBeInTheDocument()
    })

    // 401 Error suppresses EmptyState and shows re-login link
    fireEvent.click(screen.getByRole('button', { name: 'Làm mới' }))
    await waitFor(() => {
      expect(screen.getByRole('link', { name: 'Đăng nhập lại' })).toHaveAttribute('href', '/login')
      expect(
        screen.queryByText('Chưa có tham số cấu hình luyện tập nào.'),
      ).toBeNull()
    })

    // Retry -> 403 -> Retry -> 429 -> Retry -> 500 (Postgres sanitized) -> Retry -> success
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Không có quyền xem cấu hình.')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Quá giới hạn yêu cầu.')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => {
      const alert = screen.getByRole('alert')
      expect(alert).toHaveTextContent('Không thể tải danh sách cấu hình hệ thống.')
      expect(alert).not.toHaveTextContent(/Npgsql|42703|secret_col/i)
      expect(
        screen.queryByText('Chưa có tham số cấu hình luyện tập nào.'),
      ).toBeNull()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }))
    await waitFor(() => {
      expect(screen.getAllByText('MaxPracticeFollowUpQuestions').length).toBeGreaterThan(0)
    })
  })

  it('9. Làm mới danh sách sau khởi tạo mặc định lỗi một phần và ẩn EmptyState khi có listProblem dù filter 0 kết quả', async () => {
    mockGetSystemConfigs
      .mockResolvedValueOnce([initialMF01Configs[0]])
      .mockResolvedValueOnce([initialMF01Configs[0], initialMF01Configs[1]])
    mockUpdateSystemConfig
      .mockResolvedValueOnce(initialMF01Configs[1])
      .mockRejectedValueOnce({ status: 429, detail: 'Vượt giới hạn tốc độ.' })

    render(
      <MemoryRouter initialEntries={['/admin/configs?q=NonExistentKey']}>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    const initBtn = await screen.findByRole('button', {
      name: /Khởi tạo 5 tham số mặc định còn thiếu/i,
    })
    fireEvent.click(initBtn)

    await waitFor(() => {
      expect(mockGetSystemConfigs).toHaveBeenCalledTimes(2)
      expect(mockToastError).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent('Vượt giới hạn tốc độ.')
    })

    // EmptyState for search must stay suppressed while listProblem is active
    expect(screen.queryByText('Không tìm thấy tham số phù hợp')).toBeNull()
  })

  it('10. Kiểm tra biên MaxPracticeQuestionsPerSession: từ chối 0 và 51, chấp nhận 1 và 50', async () => {
    mockUpdateSystemConfig
      .mockResolvedValueOnce({
        id: 'cfg-6',
        key: 'MaxPracticeQuestionsPerSession',
        value: '1',
        description:
          'Số lượng câu hỏi luyện tập tối đa trong một phiên đơn mức độ (1 đến 50 câu, mặc định 10).',
        updatedAt: '2026-11-19T00:00:00Z',
      })
      .mockResolvedValueOnce({
        id: 'cfg-6',
        key: 'MaxPracticeQuestionsPerSession',
        value: '50',
        description:
          'Số lượng câu hỏi luyện tập tối đa trong một phiên đơn mức độ (1 đến 50 câu, mặc định 10).',
        updatedAt: '2026-11-19T00:00:00Z',
      })

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MaxPracticeQuestionsPerSession').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxPracticeQuestionsPerSession' })[0],
    )
    const input = screen.getByLabelText(/Giá trị cấu hình/i)

    fireEvent.change(input, { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(screen.getByText(/phải nằm trong khoảng từ 1 đến 50/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '51' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(screen.getByText(/phải nằm trong khoảng từ 1 đến 50/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenCalledWith('MaxPracticeQuestionsPerSession', {
        value: '1',
        description:
          'Số lượng câu hỏi luyện tập tối đa trong một phiên đơn mức độ (1 đến 50 câu, mặc định 10).',
      })
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxPracticeQuestionsPerSession' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenLastCalledWith('MaxPracticeQuestionsPerSession', {
        value: '50',
        description:
          'Số lượng câu hỏi luyện tập tối đa trong một phiên đơn mức độ (1 đến 50 câu, mặc định 10).',
      })
    })
  })

  it('11. M1-3: MaxMixedPracticeQuestions & MinMixedPracticeQuestions chấp nhận tới 50 và từ chối 51', async () => {
    mockUpdateSystemConfig.mockResolvedValueOnce({
      id: 'cfg-3',
      key: 'MaxMixedPracticeQuestions',
      value: '50',
      description: 'Số câu hỏi tối đa trong phiên Progressive/Mixed (1 đến 50 câu, >= Min).',
      updatedAt: '2026-11-29T00:00:00Z',
    })

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MaxMixedPracticeQuestions').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxMixedPracticeQuestions' })[0],
    )
    const input = screen.getByLabelText(/Giá trị cấu hình/i)

    fireEvent.change(input, { target: { value: '51' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(screen.getByText(/phải nằm trong khoảng từ 3 đến 50/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: '50' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenCalledWith(
        'MaxMixedPracticeQuestions',
        expect.objectContaining({
          value: '50',
        }),
      )
    })
  })

  it('12. M1-3: Chặn cận dưới 2 cho MinMixedPracticeQuestions và MaxMixedPracticeQuestions (3..50)', async () => {
    expect(MF01_CONFIG_RULES.MinMixedPracticeQuestions.validate?.(2, initialMF01Configs)).toBe(
      'Giá trị phải nằm trong khoảng từ 3 đến 50.',
    )
    expect(MF01_CONFIG_RULES.MaxMixedPracticeQuestions.validate?.(2, initialMF01Configs)).toBe(
      'Giá trị phải nằm trong khoảng từ 3 đến 50.',
    )

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    await waitFor(() => {
      expect(screen.getAllByText('MinMixedPracticeQuestions').length).toBeGreaterThan(0)
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MinMixedPracticeQuestions' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(screen.getByText(/phải nằm trong khoảng từ 3 đến 50/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa MaxMixedPracticeQuestions' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(screen.getByText(/phải nằm trong khoảng từ 3 đến 50/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()
  })

  it('13. Phase 3: Quản trị 5 khóa Gemini Live (khởi tạo mặc định, toggle boolean Practice:LiveEnabled và kiểm tra miền 60..600)', async () => {
    expect(Object.keys(LIVE_PRACTICE_CONFIG_RULES)).toEqual([
      'Practice:LiveEnabled',
      'Practice:LiveMaxSessionsPerCoursePerDay',
      'Practice:LiveMaxDurationSeconds',
      'Practice:LiveIdleTimeoutSeconds',
      'Practice:LiveMaxOffTopicStrikes',
    ])

    const liveConfigs: SystemConfigItem[] = [
      ...initialMF01Configs,
      {
        id: 'cfg-live-1',
        key: 'Practice:LiveEnabled',
        value: 'true',
        description: 'Bật/tắt phỏng vấn trực tiếp',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'cfg-live-2',
        key: 'Practice:LiveMaxSessionsPerCoursePerDay',
        value: '3',
        description: 'Hạn ngạch mỗi môn mỗi ngày',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'cfg-live-3',
        key: 'Practice:LiveMaxDurationSeconds',
        value: '300',
        description: 'Thời lượng tối đa',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'cfg-live-4',
        key: 'Practice:LiveIdleTimeoutSeconds',
        value: '45',
        description: 'Thời gian im lặng',
        updatedAt: '2026-12-10T00:00:00Z',
      },
      {
        id: 'cfg-live-5',
        key: 'Practice:LiveMaxOffTopicStrikes',
        value: '2',
        description: 'Số lần cảnh báo lạc đề',
        updatedAt: '2026-12-10T00:00:00Z',
      },
    ]

    mockGetSystemConfigs
      .mockResolvedValueOnce(initialMF01Configs)
      .mockResolvedValueOnce(liveConfigs)
    mockUpdateSystemConfig.mockResolvedValue(liveConfigs[6])

    render(
      <MemoryRouter>
        <AdminConfigsPage />
      </MemoryRouter>,
    )

    // Khởi tạo 5 tham số phỏng vấn trực tiếp còn thiếu
    const initLiveBtn = await screen.findByRole('button', {
      name: /Khởi tạo 5 tham số phỏng vấn trực tiếp/i,
    })
    fireEvent.click(initLiveBtn)

    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenCalledTimes(5)
      expect(screen.getAllByText('Practice:LiveEnabled').length).toBeGreaterThan(0)
    })

    // Toggle boolean Practice:LiveEnabled -> false
    mockUpdateSystemConfig.mockClear()
    mockUpdateSystemConfig.mockResolvedValueOnce({
      ...liveConfigs[6],
      value: 'false',
    })
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa Practice:LiveEnabled' })[0],
    )
    const boolSelect = screen.getByLabelText(/Giá trị cấu hình/i) as HTMLSelectElement
    expect(boolSelect.tagName).toBe('SELECT')
    fireEvent.change(boolSelect, { target: { value: 'false' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))

    await waitFor(() => {
      expect(mockUpdateSystemConfig).toHaveBeenCalledWith(
        'Practice:LiveEnabled',
        expect.objectContaining({ value: 'false' }),
      )
    })

    // Validate Practice:LiveMaxDurationSeconds bounds (60..600)
    mockUpdateSystemConfig.mockClear()
    fireEvent.click(
      screen.getAllByRole('button', { name: 'Chỉnh sửa Practice:LiveMaxDurationSeconds' })[0],
    )
    fireEvent.change(screen.getByLabelText(/Giá trị cấu hình/i), { target: { value: '59' } })
    fireEvent.click(screen.getByRole('button', { name: /lưu cấu hình/i }))
    expect(screen.getByText(/phải nằm trong khoảng từ 60 đến 600/i)).toBeInTheDocument()
    expect(mockUpdateSystemConfig).not.toHaveBeenCalled()
  })
})
