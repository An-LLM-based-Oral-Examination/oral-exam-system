import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AdminResetExamDataCard } from '../AdminResetExamDataCard'
import { adminService } from '@/services/admin.service'

vi.mock('@/services/admin.service', () => ({
  adminService: {
    getOfficialExamDataResetStatus: vi.fn(),
    resetOfficialExamData: vi.fn(),
  },
}))

describe('AdminResetExamDataCard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('không hiển thị khi BE tắt tính năng (Production)', async () => {
    vi.mocked(adminService.getOfficialExamDataResetStatus).mockResolvedValue({
      enabled: false,
      confirmationPhrase: 'XOA DU LIEU THI',
    })
    render(<AdminResetExamDataCard />)
    await waitFor(() => expect(adminService.getOfficialExamDataResetStatus).toHaveBeenCalled())
    expect(screen.queryByRole('button', { name: /Dọn dữ liệu thi thật/ })).not.toBeInTheDocument()
  })

  it('chỉ cho xóa khi gõ đúng cụm xác nhận, hỗ trợ Enter, khóa input khi gửi, hiện nhãn tiếng Việt và gọi onResetSuccess', async () => {
    const user = userEvent.setup()
    const onResetSuccess = vi.fn()
    let resolveReset!: (value: { totalDeletedRows: number; deletedRows: Record<string, number> }) => void
    vi.mocked(adminService.getOfficialExamDataResetStatus).mockResolvedValue({
      enabled: true,
      confirmationPhrase: 'XOA DU LIEU THI',
    })
    vi.mocked(adminService.resetOfficialExamData).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReset = resolve
        }),
    )

    render(<AdminResetExamDataCard onResetSuccess={onResetSuccess} />)

    const openBtn = await screen.findByRole('button', { name: /Dọn dữ liệu thi thật/ })
    expect(openBtn).toHaveClass('whitespace-nowrap')
    await user.click(openBtn)

    const confirmInput = screen.getByLabelText(/Gõ/)
    const confirmButton = screen.getByRole('button', { name: 'Xác nhận xóa' })
    expect(confirmButton).toBeDisabled()

    await user.type(confirmInput, 'sai')
    expect(confirmButton).toBeDisabled()

    await user.clear(confirmInput)
    await user.type(confirmInput, 'XOA DU LIEU THI{Enter}')

    expect(confirmInput).toBeDisabled()
    expect(adminService.resetOfficialExamData).toHaveBeenCalledWith('XOA DU LIEU THI')

    resolveReset({
      totalDeletedRows: 15,
      deletedRows: {
        student_exam_tickets: 4,
        official_exam_sessions: 1,
        ticket_section_states: 2,
        exam_recovery_incidents: 1,
        pronunciation_assessments: 1,
        recording_takes: 1,
        'ai_evaluations(OFFICIAL_EXAM)': 2,
        'exam_sets(non-sample-non-official)': 1,
        'exam_questions(paper copies & pending/excluded inline)': 2,
        appeal_requests: 0,
      },
    })

    expect(await screen.findByText(/Đã dọn 15 dòng/)).toBeInTheDocument()
    expect(screen.getByText('Vé thi chính thức')).toBeInTheDocument()
    expect(screen.getByText('Kỳ thi chính thức')).toBeInTheDocument()
    expect(screen.getByText('Trạng thái phần thi')).toBeInTheDocument()
    expect(screen.getByText('Biên bản sự cố & khôi phục phòng thi')).toBeInTheDocument()
    expect(screen.getByText('Đánh giá phát âm chi tiết')).toBeInTheDocument()
    expect(screen.getByText('Lượt ghi âm bài thi')).toBeInTheDocument()
    expect(screen.getByText('Bản ghi chấm điểm AI (thi thật)')).toBeInTheDocument()
    expect(screen.getByText('Bộ đề thi chính thức (trừ bộ đề đã duyệt trong ngân hàng)')).toBeInTheDocument()
    expect(screen.getByText('Bản sao câu hỏi & câu tạo tay chờ/không nhập kho')).toBeInTheDocument()
    expect(screen.getByText('bộ đề đã duyệt trong ngân hàng')).toBeInTheDocument()
    expect(screen.queryByText(/OFFICIAL|Đề mẫu/i)).not.toBeInTheDocument()
    expect(screen.queryByText('student_exam_tickets')).not.toBeInTheDocument()
    expect(screen.queryByText('ai_evaluations(OFFICIAL_EXAM)')).not.toBeInTheDocument()
    expect(screen.queryByText('Yêu cầu phúc khảo')).not.toBeInTheDocument()
    expect(onResetSuccess).toHaveBeenCalledTimes(1)
  })
})
