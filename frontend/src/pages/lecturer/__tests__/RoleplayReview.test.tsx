import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { officialExamService } from '@/services/officialExam.service'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'
import { ReviewAnswer } from '../ReviewAnswer'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: { getAudioStreamBlob: vi.fn(), getRoleplayReviewAudio: vi.fn() },
}))

const files: FakeAudio[] = []
class FakeAudio {
  constructor() { files.push(this) }
  play = vi.fn().mockResolvedValue(undefined)
  pause = vi.fn()
  removeAttribute = vi.fn()
  onended: (() => void) | null = null
  playbackRate = 1
}
const ai = vi.mocked(officialExamService.getRoleplayReviewAudio)
const student = vi.mocked(officialExamService.getAudioStreamBlob)
beforeEach(() => {
  sessionStorage.clear()
  files.length = 0
  vi.stubGlobal('Audio', FakeAudio)
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = vi.fn().mockReturnValue('blob:audio')
    static revokeObjectURL = vi.fn()
  })
  student.mockResolvedValue(new Blob(['student']))
  ai.mockResolvedValue(new Blob(['ai']))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

function review(original = false, aiComment = '') {
  const first = {
    criterionDetails: aiComment ? [{
      criterionId: 'r', criterionName: 'Range', maxScore: 10, aiScore: 7, auditedScore: 8,
      comment: 'Đã xem lại', aiComment,
    }] : [],
    submissionId: 's1', examQuestionId: 'q', archetypeCode: 'AI_ROLEPLAY',
    transcriptWhisper: 'Hello', roleplayReplyText: 'How can I help?',
    roleplayHasOriginalAudio: original, roleplayResponseMode: original ? 'AUDIO_ONLY' : 'TEXT_ONLY',
  } as AuditMainSubmissionItem
  const candidate = {
    ticketId: 'ticket',
    followUpItems: [
      { submissionId: 's3', parentSubmissionId: 's2', followUpIndex: 2, transcriptWhisper: 'Thanks', roleplayReplyText: 'Goodbye' },
      { submissionId: 'other', parentSubmissionId: 's0', followUpIndex: 1, transcriptWhisper: 'Wrong answer' },
      { submissionId: 's2', parentSubmissionId: 's1', followUpIndex: 1, transcriptWhisper: 'My laptop', roleplayReplyText: 'Sure' },
    ],
  } as AuditEvidenceItem
  return render(<ReviewAnswer activeCandidate={candidate} activeSub={first}
    mainSubmissions={[first, { ...first, submissionId: 's0', examQuestionId: 'other' }]}
    activeMaxPoints={2} embedded enableKeyboardShortcuts onPartChange={vi.fn()} />)
}

it('links all descendants and the final reply, with no eager TTS or unrelated answers', async () => {
  const view = review()
  expect(screen.getAllByRole('article').map(item => item.querySelector('p')?.textContent))
    .toEqual(['Hello', 'How can I help?', 'My laptop', 'Sure', 'Thanks', 'Goodbye'])
  expect(screen.getByRole('button', { name: 'Người nói' })).toHaveTextContent('Chỉ sinh viên')
  expect(ai).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Nghe liên tục'))
  await screen.findByText('Tạm dừng')
  expect(student.mock.calls.map(call => call[1])).toEqual(['s1', 's2'])
  expect(ai).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText('Nghe riêng AI lượt 3'))
  await waitFor(() => expect(files.length).toBe(2))
  expect(files[0].pause).toHaveBeenCalled()
  expect(ai).toHaveBeenCalledWith('ticket', 's3', expect.any(AbortSignal))
  fireEvent.click(screen.getByLabelText('Dừng AI lượt 3'))
  fireEvent.click(screen.getByLabelText('Nghe riêng AI lượt 3'))
  await waitFor(() => expect(files.length).toBe(3))
  expect(ai).toHaveBeenCalledTimes(1)
  view.unmount()
  expect(files[2].pause).toHaveBeenCalled()
})

it('plays the original AI after the student and reuses prefetched audio', async () => {
  const view = review(true)
  expect(screen.getByRole('button', { name: 'Người nói' })).toHaveTextContent('Cả hai phía')
  fireEvent.click(screen.getByRole('button', { name: 'Tốc độ phát' }))
  fireEvent.click(screen.getByRole('option', { name: '1.5×' }))
  fireEvent.click(screen.getByText('Nghe liên tục'))
  await screen.findByText('Tạm dừng')
  expect(ai).toHaveBeenCalledTimes(1)
  expect(ai.mock.calls[0][1]).toBe('s1')
  act(() => files[0].onended?.())
  await waitFor(() => expect(files.length).toBe(2), { timeout: 2500 })
  expect(files[1].playbackRate).toBe(1.5)
  expect(ai).toHaveBeenCalledTimes(1)
  expect(screen.getByText('How can I help?').closest('article')).toHaveAttribute('aria-current', 'true')
  view.unmount()
})

it('keeps the transcript and student audio available after failed review speech', async () => {
  ai.mockRejectedValueOnce(new Error('unavailable'))
  const view = review()
  fireEvent.click(screen.getByLabelText('Nghe riêng AI lượt 1'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không phát được giọng AI')
  expect(screen.getByText('How can I help?')).toBeVisible()
  fireEvent.click(screen.getByLabelText('Nghe riêng Sinh viên lượt 1'))
  await screen.findByText('Tạm dừng')
  expect(student).toHaveBeenCalledTimes(1)
  view.unmount()
})

it('shows rubric feedback without legacy per-turn notes and preserves lecturer comments', () => {
  review(true, 'Nhận xét AI\n[Lượt 2] Hỏi về máy\n[Lượt 8] Không có')
  expect(screen.getByText(/Đã xem lại/)).toBeVisible()
  expect(screen.getByText('Nhận xét AI')).toBeVisible()
  expect(screen.queryByText(/Hỏi về máy|Không có/)).toBeNull()
  expect(screen.queryByLabelText(/Nghe lượt/)).toBeNull()
})
