import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { questionService } from '@/services/question.service'
import { QuestionDetailContent } from './QuestionDetailContent'

const question = {
  content: 'Đọc sơ đồ',
  imageUrl: 'https://example.org/question.png',
  imageDescription: 'Sơ đồ minh họa',
  rubric: { totalMaxScore: 10, criteria: [] },
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('QuestionDetailContent', () => {
  it('opens the image on demand and keeps the question visible after dismissing the popup', () => {
    render(<QuestionDetailContent question={question} imageInPopup />)
    expect(screen.queryByRole('img')).toBeNull()
    const trigger = screen.getByRole('button', { name: 'Xem ảnh' })
    trigger.focus()
    fireEvent.click(trigger)
    expect(screen.getByRole('img')).toHaveAttribute('src', question.imageUrl)
    expect(screen.getByText(question.imageDescription)).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(trigger).toHaveFocus()
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Đóng hình phóng to' }))
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.getByText(question.content)).toBeInTheDocument()
  })

  it('omits the trigger when the question has no image', () => {
    render(<QuestionDetailContent question={{ ...question, imageUrl: null }} imageInPopup />)
    expect(screen.queryByRole('button', { name: 'Xem ảnh' })).toBeNull()
  })

  it('fetches, renders, and refreshes R2 private stimulus audio preview when questionId and audioObjectKey exist', async () => {
    const previewSpy = vi
      .spyOn(questionService, 'getQuestionAudioPreviewUrl')
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/clip-1.mp3',
        downloadUrl: 'https://r2.example.test/signed/clip-1.mp3?sig=v1',
        expiresAt: '2026-12-15T10:05:00Z',
      })
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/clip-1.mp3',
        downloadUrl: 'https://r2.example.test/signed/clip-1.mp3?sig=v2',
        expiresAt: '2026-12-15T10:10:00Z',
      })

    render(
      <QuestionDetailContent
        questionId="q-audio-1"
        audioObjectKey="exam-audio/ent101/clip-1.mp3"
        question={question}
      />,
    )

    expect(screen.getByText('Âm thanh ngữ liệu (R2 Private)')).toBeInTheDocument()
    expect(screen.getByText(/Đang tải liên kết nghe trước âm thanh/i)).toBeInTheDocument()

    const audio = await screen.findByLabelText('Âm thanh ngữ liệu (R2 Private)')
    expect(audio).toHaveAttribute('src', 'https://r2.example.test/signed/clip-1.mp3?sig=v1')
    expect(previewSpy).toHaveBeenCalledWith('q-audio-1', null, expect.any(AbortSignal))

    fireEvent.click(screen.getByRole('button', { name: /Làm mới liên kết \(5 phút\)/i }))

    await waitFor(() => {
      expect(screen.getByLabelText('Âm thanh ngữ liệu (R2 Private)')).toHaveAttribute(
        'src',
        'https://r2.example.test/signed/clip-1.mp3?sig=v2',
      )
    })
    expect(previewSpy).toHaveBeenCalledTimes(2)
  })

  it('shows error alert when stimulus audio preview fails or returns an unsafe URL', async () => {
    vi.spyOn(questionService, 'getQuestionAudioPreviewUrl')
      .mockRejectedValueOnce({ status: 500, detail: 'R2 tạm gián đoạn' })
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/clip-bad.mp3',
        downloadUrl: 'javascript:alert(1)',
        expiresAt: '2026-12-15T10:05:00Z',
      })

    render(
      <QuestionDetailContent
        questionId="q-audio-err"
        audioObjectKey="exam-audio/ent101/clip-bad.mp3"
        question={question}
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('R2 tạm gián đoạn')

    fireEvent.click(screen.getByRole('button', { name: /Làm mới liên kết \(5 phút\)/i }))

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/không hợp lệ hoặc không an toàn/i)
    })
    expect(screen.queryByLabelText('Âm thanh ngữ liệu (R2 Private)')).toBeNull()
  })

  it('loads sub-item audio preview on demand only for sub-items with id and promptTtsAudioKey', async () => {
    const previewSpy = vi
      .spyOn(questionService, 'getQuestionAudioPreviewUrl')
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/sub-1.mp3',
        downloadUrl: 'https://r2.example.test/signed/sub-1.mp3',
        expiresAt: '2026-12-15T10:05:00Z',
      })

    render(
      <QuestionDetailContent
        questionId="q-items-1"
        question={{
          ...question,
          items: [
            {
              id: 'sub-1',
              orderIndex: 1,
              promptText: 'What is your favorite book?',
              expectedAnswer: 'Describe title and reason',
              promptTtsAudioKey: 'exam-audio/ent101/sub-1.mp3',
            },
            {
              id: 'sub-2',
              orderIndex: 2,
              promptText: 'Why do you recommend it?',
              expectedAnswer: 'Explain key takeaways',
              promptTtsAudioKey: null,
            },
          ],
        }}
      />,
    )

    const buttons = screen.getAllByRole('button', { name: /Nghe âm thanh câu con/i })
    expect(buttons).toHaveLength(1)
    expect(previewSpy).not.toHaveBeenCalled()

    fireEvent.click(buttons[0])

    const subAudio = await screen.findByLabelText('Âm thanh câu con 1')
    expect(subAudio).toHaveAttribute('src', 'https://r2.example.test/signed/sub-1.mp3')
    expect(previewSpy).toHaveBeenCalledWith('q-items-1', 'sub-1', expect.any(AbortSignal))
  })
})
