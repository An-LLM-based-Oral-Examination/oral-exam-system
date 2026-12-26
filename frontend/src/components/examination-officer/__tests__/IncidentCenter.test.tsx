import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { IncidentCenter } from '../IncidentCenter'
import {
  listIncidents,
  approveGroup,
  reviewDiscipline,
  markViewed,
  type IncidentRow,
} from '@/services/incidentCenter.service'
vi.mock('@/services/incidentCenter.service', () => ({
  listIncidents: vi.fn(),
  approveGroup: vi.fn(),
  reviewDiscipline: vi.fn(),
  markViewed: vi.fn(),
}))
vi.mock('@/services/proctor.service', () => ({
  proctorService: { getShiftAttendance: async () => ({ seats: [{ ticketId: 'ticket' }] }) },
}))
vi.mock('@/services/officialExam.service', () => ({
  officialExamService: { getAntiCheatLogs: async () => [] },
}))
const row: IncidentRow = {
  id: 'one',
  shiftId: 'A',
  shiftName: 'Sáng',
  roomLab: 'LAB A',
  sessionId: 's',
  sessionTitle: 'Kỳ thi',
  shiftStatus: 'IN_PROGRESS',
  status: 'FORWARDED',
  studentCode: 'SV1',
  fullName: 'Phạm Anh',
  courseCode: 'PEN401',
  seatNumber: 1,
  kind: 'SESSION_INTERRUPTED',
  groupId: 'g1',
  startTime: '2026-12-21T09:00:00Z',
  endTime: '2026-12-21T10:00:00Z',
  queuedAt: '2026-12-21T09:00:00Z',
  ticketId: 'ticket',
  seenAt: null,
  reason: 'Mất mạng',
  decisionReason: null,
  bucket: 'pending',
  batchEligible: true,
  exclusion: null,
  proctorId: null,
  proctorName: null,
}
const blocked = {
  ...row,
  shiftId: 'B',
  roomLab: 'LAB B',
  id: 'two',
  studentCode: 'SV2',
  batchEligible: false,
  exclusion: 'Cảnh báo nghiêm trọng',
  queuedAt: '2026-12-21T09:01:00Z',
}
const report = {
  ...blocked,
  id: 'three',
  studentCode: 'SV3',
  kind: 'DISCIPLINE',
  groupId: null,
  reason: 'Phát hiện điện thoại',
}
const open = () =>
  render(
    <MemoryRouter initialEntries={['/monitor?tab=incidents']}>
      <IncidentCenter />
    </MemoryRouter>,
  )
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(markViewed).mockResolvedValue(undefined)
  vi.mocked(listIncidents).mockResolvedValue([blocked, row, report])
})
afterEach(cleanup)
it('shows archived recording cases as read-only history and excludes them from filters', async () => {
  vi.mocked(listIncidents).mockResolvedValue([
    { ...blocked, kind: 'RECORDING_REFUND', status: 'RECORDING_GRANTED', bucket: 'done' },
  ])
  open()
  await screen.findByText('Không có sự cố chờ xử lý')
  fireEvent.click(screen.getByRole('tab', { name: /Lịch sử/ }))
  await screen.findByText('SV2')
  fireEvent.click(screen.getByText('Tất cả loại'))
  expect(screen.queryByText('Hoàn lượt ghi âm')).toBeNull()
  expect(screen.queryByText('RECORDING_REFUND')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Xem sự cố SV2' }))
  await screen.findByText('Đã cấp lượt ghi âm')
  expect(markViewed).not.toHaveBeenCalled()
  expect(screen.queryByText('Cấp một lượt ghi âm')).toBeNull()
})
it('orders by wait, excludes individual reviews and safety holds from bulk approval', async () => {
  open()
  const table = await screen.findByRole('table')
  expect(within(table).getAllByRole('row')[1]).toHaveTextContent('SV1')
  expect(within(table).getAllByRole('checkbox')).toHaveLength(2)
  fireEvent.click(screen.getByLabelText(/Chọn tất cả/))
  fireEvent.click(screen.getByRole('button', { name: /Duyệt hàng loạt/ }))
  const dialog = within(screen.getByRole('dialog'))
  expect(dialog.getByText(/Cần xem xét riêng/)).toBeInTheDocument()
  const accept = dialog.getByRole('button', { name: 'Duyệt 1 yêu cầu' })
  expect(accept).toBeDisabled()
  vi.mocked(approveGroup).mockResolvedValue([{ id: 'one', ok: true, error: null }])
  fireEvent.change(dialog.getByRole('textbox'), { target: { value: 'Sự cố mạng diện rộng' } })
  fireEvent.click(accept)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(approveGroup).toHaveBeenCalledWith(['one'], 'Sự cố mạng diện rộng')
})
it('keeps search on a failed and successful discipline review, preserving the report', async () => {
  open()
  await screen.findByRole('table')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sv3' } })
  fireEvent.click(screen.getByRole('button', { name: 'Xem sự cố SV3' }))
  await screen.findByText('Phát hiện điện thoại')
  expect(markViewed).toHaveBeenCalledWith('three')
  fireEvent.click(screen.getByText('Đình chỉ thi'))
  expect(screen.getByText('Xác nhận đình chỉ')).toBeDisabled()
  fireEvent.click(screen.getByText('Hủy'))
  fireEvent.click(screen.getByText('Không đình chỉ'))
  vi.mocked(reviewDiscipline)
    .mockRejectedValueOnce(new Error('failure'))
    .mockResolvedValue(undefined)
  fireEvent.click(screen.getByText('Xác nhận không đình chỉ'))
  await screen.findByRole('alert')
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  fireEvent.click(screen.getByText('Xác nhận không đình chỉ'))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(reviewDiscipline).toHaveBeenCalledWith('three', false, '')
  expect(screen.getByRole('searchbox')).toHaveValue('sv3')
})
it('retains live search when events arrive and opens history including closed shifts', async () => {
  open()
  await screen.findByRole('table')
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'sv2' } })
  vi.mocked(listIncidents).mockResolvedValue([{ ...blocked, bucket: 'done', status: 'RESUMED' }])
  window.dispatchEvent(new Event('oes:incidents'))
  await screen.findByText('Không tìm thấy yêu cầu phù hợp')
  fireEvent.click(screen.getByRole('tab', { name: /Lịch sử/ }))
  await screen.findByText('SV2')
  expect(listIncidents).toHaveBeenLastCalledWith(true)
})
