import { decideIncident } from '@/services/examRecovery.service'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftOverviewStudent } from '@/types/officialExam.types'
import { OfficerReconciliation } from './OfficerReconciliation'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: { resolveOfficerReconciliation: vi.fn() },
}))

vi.mock('@/services/examRecovery.service', () => ({ decideIncident: vi.fn() }))

function openReview(
  decision: 'CONFIRM_NO_DATA' | 'GRADE_AS_IS' | null,
  deliveryStatus?: 'PENDING' | 'APPROVED',
  deliveryIncidentId: string | null = deliveryStatus ? 'incident' : null,
) {
  const reload = vi.fn().mockResolvedValue(undefined)
  vi.clearAllMocks()
  const student = {
    fullName: 'Thanh An',
    ticketId: 'ticket',
    seatNumber: 4,
    studentCode: 'SV01',
    aiScore: 9.75,
    reconciliation: {
      decision,
      deliveryStatus,
      deliveryIncidentId,
      reportedAt: [],
      cause: 'Sự cố',
    },
  } as unknown as ShiftOverviewStudent
  render(<OfficerReconciliation students={[student]} room="LAB" reload={reload} />)
  fireEvent.click(screen.getByText(/Cần đối soát/))
  fireEvent.click(screen.getByText(/Thanh An/))
  expect(screen.queryByText(/9.75/)).toBeNull()
  return reload
}

it('requires recovery confirmation and a meaningful reason', async () => {
  openReview('CONFIRM_NO_DATA')
  const submit = screen.getByText('Xác nhận 0 điểm toàn bài')
  expect(submit).toBeDisabled()
  fireEvent.click(screen.getByRole('checkbox'))
  expect(submit).toBeDisabled()
  const reason = 'Máy hỏng, đã kiểm tra bản lưu'
  fireEvent.change(screen.getByRole('textbox'), { target: { value: reason } })
  fireEvent.click(submit)
  await waitFor(() =>
    expect(officialExamService.resolveOfficerReconciliation).toHaveBeenCalledWith(
      'ticket',
      'CONFIRM_NO_DATA',
      reason,
      true,
    ),
  )
})

it('accepts existing data without a note', async () => {
  openReview('GRADE_AS_IS')
  fireEvent.click(screen.getByText('Chấm theo dữ liệu hiện có'))
  await waitFor(() =>
    expect(officialExamService.resolveOfficerReconciliation).toHaveBeenCalledWith(
      'ticket',
      'GRADE_AS_IS',
      '',
      false,
    ),
  )
})

it('withholds both actions when evidence is unresolved', () => {
  openReview(null)
  expect(screen.queryByText(/0 điểm toàn bài|Chấm theo dữ liệu/)).toBeNull()
})

const allow = 'Cho phép gửi bản đã khóa'
const end = 'Kết thúc yêu cầu'
it.each([
  ['PENDING', allow, 'ALLOW_LATE'],
  ['PENDING', end, 'REJECT'],
  ['APPROVED', end, 'REJECT'],
] as const)('confirms %s - %s and refreshes', async (status, label, action) => {
  const reload = openReview(null, status)
  if (status === 'APPROVED') {
    expect(screen.queryByText(allow)).toBeNull()
    expect(screen.getByText(/Đang chờ đồng bộ/)).toBeVisible()
  }
  fireEvent.click(screen.getByText(label))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } })
  expect(screen.getByText('Xác nhận')).toBeDisabled()
  const reason = 'Đã kiểm tra với giám thị'
  fireEvent.change(screen.getByRole('textbox'), { target: { value: reason } })
  fireEvent.click(screen.getByText('Xác nhận'))
  await waitFor(() => expect(reload).toHaveBeenCalledOnce())
  expect(decideIncident).toHaveBeenCalledWith('incident', action, reason)
  expect(officialExamService.resolveOfficerReconciliation).not.toHaveBeenCalled()
})

it('withholds actions for incomplete delivery evidence', () => {
  openReview('CONFIRM_NO_DATA', 'PENDING', null)
  expect(screen.queryByText(allow)).toBeNull()
  expect(screen.queryByText(end)).toBeNull()
  expect(screen.queryByText(/0 điểm toàn bài/)).toBeNull()
})

it('lets the officer reconsider delivery without submitting or reusing the previous reason', () => {
  openReview(null, 'PENDING')
  fireEvent.click(screen.getByText(allow))
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Xác nhận cho gửi lại' } })
  fireEvent.click(screen.getByRole('button', { name: 'Quay lại' }))
  expect(decideIncident).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText(end))
  expect(screen.getByRole('textbox')).toHaveValue('')
  expect(screen.getByText('Xác nhận')).toBeDisabled()
})
