import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GradingIssueDetails } from '../GradingIssueDetails'

const task = { id: 'incident-1', retryCount: 5, errorMessage: 'HTTP 429' }

describe('GradingIssueDetails', () => {
  it.each([
    ['HTTP 500', 'Dịch vụ chấm tự động gặp sự cố'],
    ['HTTP 502', 'Dịch vụ chấm tự động gặp sự cố'],
    ['HTTP 503', 'Dịch vụ chấm tự động gặp sự cố'],
    ['Request timed out', 'Quá thời gian xử lý bài thi'],
    ['Network error', 'Không thể kết nối dịch vụ chấm bài'],
    ['Audio file not found', 'Không tìm thấy bản ghi âm'],
    ['Transcription failed', 'Không thể chuyển giọng nói thành văn bản'],
    ['Network error HTTP 403', 'Chưa xác định được nguyên nhân lỗi chấm bài'],
    ['', 'Chưa xác định được nguyên nhân lỗi chấm bài'],
  ])('explains %s', (errorMessage, title) => {
    render(<GradingIssueDetails task={{ ...task, errorMessage }} status="pending" recordedAt="10:00" />)
    expect(screen.getByRole('heading', { name: title })).toBeVisible()
  })

  it('prioritizes HTTP 429, hides diagnostics, masks credentials and copies only the incident ID', async () => {
    const user = userEvent.setup()
    const errorMessage = 'Network error (https://example.org/?key=privateKey): HTTP 429 Authorization: Bearer privateToken'
    render(<GradingIssueDetails task={{ ...task, errorMessage }} status="abandoned" recordedAt="10:00" confirming />)
    expect(screen.getByText(/giới hạn số yêu cầu/)).toBeVisible()
    expect(screen.getByText(/Chờ một lúc/)).toBeVisible()
    expect(screen.getByText(/Chỉ xác nhận khi/)).toBeVisible()
    expect(screen.getByText('Mã lỗi: HTTP 429')).not.toBeVisible()
    await user.click(screen.getByText('Thông tin kỹ thuật'))
    expect(screen.getByText('Mã lỗi: HTTP 429')).toBeVisible()
    expect(document.body).not.toHaveTextContent(/example.org|privateKey|privateToken/)
    await user.click(screen.getByRole('button', { name: 'Sao chép mã DLQ' }))
    expect(await navigator.clipboard.readText()).toBe(task.id)
  })

  it('does not suggest replay for resolved items', () => {
    render(<GradingIssueDetails task={task} status="resolved" recordedAt="10:00" />)
    expect(screen.getByText('Sự cố đã được xử lý')).toBeVisible()
    expect(screen.queryByText(/Chấm lại/)).not.toBeInTheDocument()
  })
})
