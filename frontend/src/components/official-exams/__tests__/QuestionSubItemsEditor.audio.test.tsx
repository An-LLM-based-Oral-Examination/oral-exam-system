import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  QuestionSubItemsEditor,
  type ExamQuestionItemDraft,
} from '@/components/official-exams/QuestionSubItemsEditor'
import { questionService } from '@/services/question.service'
import { speechService } from '@/services/speech.service'
import type { UploadQuestionAudioResponse } from '@/types/mf04V3.types'

const COURSE_ID = '11111111-1111-4111-8111-111111111111'
const QUESTION_ID = '22222222-2222-4222-8222-222222222222'

function makeItem(overrides: Partial<ExamQuestionItemDraft> = {}): ExamQuestionItemDraft {
  return {
    id: 'item-1',
    localId: 'item-1',
    orderIndex: 1,
    promptText: 'Tell me about a time you resolved a team conflict.',
    expectedAnswer: 'Clear situation, action, and outcome.',
    scoringNotes: 'Full credit with concrete example.',
    internalWeight: 1,
    internalWeightInput: '1',
    promptTtsAudioKey: null,
    ...overrides,
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('QuestionSubItemsEditor per-item audio authoring (Part 4C)', () => {
  it('hides the per-item audio strip completely when supportsItemAudio is false', () => {
    render(
      <QuestionSubItemsEditor
        items={[makeItem()]}
        minItems={1}
        maxItems={5}
        supportsItemAudio={false}
        courseId={COURSE_ID}
        onChange={vi.fn()}
      />,
    )

    expect(screen.queryByText(/Âm thanh câu con/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Tải audio R2/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Nghe thử TTS/i })).not.toBeInTheDocument()
  })

  it('uploads audio for a sub-item, stores promptTtsAudioKey, displays preview, and supports removing audio', async () => {
    const uploadSpy = vi.spyOn(questionService, 'uploadQuestionAudio').mockResolvedValueOnce({
      audioObjectKey: 'exam-audio/ent101/item-1.mp3',
      previewUrl: 'https://r2.example.test/signed/item-1.mp3',
      expiresAt: '2026-12-15T10:05:00Z',
      contentType: 'audio/mpeg',
      sizeBytes: 120_000,
    })
    const onUploading = vi.fn()
    const onChange = vi.fn()

    const { rerender } = render(
      <QuestionSubItemsEditor
        items={[makeItem()]}
        minItems={1}
        maxItems={5}
        supportsItemAudio
        courseId={COURSE_ID}
        questionId={QUESTION_ID}
        onUploading={onUploading}
        onChange={onChange}
      />,
    )

    const fileInput = screen.getByLabelText('Tải âm thanh câu con #1') as HTMLInputElement
    const file = new File(['mp3-bytes'], 'prompt-1.mp3', { type: 'audio/mpeg' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledWith(file, COURSE_ID)
    })
    expect(onUploading).toHaveBeenCalledWith(true)
    expect(onUploading).toHaveBeenCalledWith(false)
    expect(onChange).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'item-1',
        promptTtsAudioKey: 'exam-audio/ent101/item-1.mp3',
      }),
    ])

    const updatedItems = onChange.mock.calls[0][0] as ExamQuestionItemDraft[]
    rerender(
      <QuestionSubItemsEditor
        items={updatedItems}
        minItems={1}
        maxItems={5}
        supportsItemAudio
        courseId={COURSE_ID}
        questionId={QUESTION_ID}
        onUploading={onUploading}
        onChange={onChange}
      />,
    )

    const audio = screen.getByLabelText('Trình phát âm thanh câu con #1')
    expect(audio).toHaveAttribute('src', 'https://r2.example.test/signed/item-1.mp3')

    fireEvent.click(screen.getByRole('button', { name: 'Xóa âm thanh câu con #1' }))
    expect(onChange).toHaveBeenLastCalledWith([
      expect.objectContaining({
        id: 'item-1',
        promptTtsAudioKey: null,
      }),
    ])
  })

  it('fetches R2 preview for existing promptTtsAudioKey in edit mode and supports live browser TTS preview', async () => {
    const previewSpy = vi
      .spyOn(questionService, 'getQuestionAudioPreviewUrl')
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/existing-sub.mp3',
        downloadUrl: 'https://r2.example.test/signed/existing-sub.mp3',
        expiresAt: '2026-12-15T10:05:00Z',
      })
    const speakSpy = vi.spyOn(speechService, 'speak').mockResolvedValueOnce(undefined)

    render(
      <QuestionSubItemsEditor
        items={[makeItem({ promptTtsAudioKey: 'exam-audio/ent101/existing-sub.mp3' })]}
        minItems={1}
        maxItems={5}
        supportsItemAudio
        courseId={COURSE_ID}
        questionId={QUESTION_ID}
        onChange={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Nghe trước \(R2\)/i }))
    const audio = await screen.findByLabelText('Trình phát âm thanh câu con #1')
    expect(audio).toHaveAttribute('src', 'https://r2.example.test/signed/existing-sub.mp3')
    expect(previewSpy).toHaveBeenCalledWith(QUESTION_ID, 'item-1', expect.any(AbortSignal))

    expect(screen.getByText(/không lưu R2/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Nghe thử TTS/i }))
    await waitFor(() => {
      expect(speakSpy).toHaveBeenCalledWith(
        'Tell me about a time you resolved a team conflict.',
      )
    })
  })

  it('does not overwrite a surviving sub-item when the uploading row is deleted mid-upload', async () => {
    let resolveUpload: ((result: UploadQuestionAudioResponse) => void) | null = null
    vi.spyOn(questionService, 'uploadQuestionAudio').mockImplementationOnce(
      () =>
        new Promise<UploadQuestionAudioResponse>((resolve) => {
          resolveUpload = resolve
        }),
    )

    const item1 = makeItem({
      id: 'item-1',
      localId: 'item-1',
      orderIndex: 1,
      promptTtsAudioKey: null,
    })
    const item2 = makeItem({
      id: 'item-2',
      localId: 'item-2',
      orderIndex: 2,
      promptText: 'Describe a production incident you debugged.',
      promptTtsAudioKey: 'exam-audio/ent101/keep-item-2.mp3',
    })

    const onUploading = vi.fn()
    const onChange = vi.fn()

    const { rerender } = render(
      <QuestionSubItemsEditor
        items={[item1, item2]}
        minItems={1}
        maxItems={5}
        supportsItemAudio
        courseId={COURSE_ID}
        questionId={QUESTION_ID}
        onUploading={onUploading}
        onChange={onChange}
      />,
    )

    const fileInput = screen.getByLabelText('Tải âm thanh câu con #1') as HTMLInputElement
    const file = new File(['mp3-bytes'], 'prompt-1.mp3', { type: 'audio/mpeg' })
    fireEvent.change(fileInput, { target: { files: [file] } })

    expect(onUploading).toHaveBeenCalledWith(true)

    // Delete row #1 while its upload is still in flight
    fireEvent.click(screen.getByRole('button', { name: 'Xóa câu con 1' }))
    expect(onChange).toHaveBeenCalledTimes(1)
    const remainingItems = onChange.mock.calls[0][0] as ExamQuestionItemDraft[]
    expect(remainingItems).toHaveLength(1)
    expect(remainingItems[0].id).toBe('item-2')
    expect(remainingItems[0].promptTtsAudioKey).toBe('exam-audio/ent101/keep-item-2.mp3')

    rerender(
      <QuestionSubItemsEditor
        items={remainingItems}
        minItems={1}
        maxItems={5}
        supportsItemAudio
        courseId={COURSE_ID}
        questionId={QUESTION_ID}
        onUploading={onUploading}
        onChange={onChange}
      />,
    )

    // Now the stale upload for deleted item-1 resolves
    await act(async () => {
      resolveUpload?.({
        audioObjectKey: 'exam-audio/ent101/stale-deleted-item-1.mp3',
        previewUrl: 'https://r2.example.test/signed/stale-deleted-item-1.mp3',
        expiresAt: '2026-12-15T10:05:00Z',
        contentType: 'audio/mpeg',
        sizeBytes: 98_000,
      })
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(onUploading).toHaveBeenLastCalledWith(false)
    })
    // Must NOT call onChange again to overwrite surviving item-2
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(remainingItems[0].promptTtsAudioKey).toBe('exam-audio/ent101/keep-item-2.mp3')
  })

  it('avoids false invalid-URL alert when upload returns null previewUrl, but flags unsafe non-empty previewUrl', async () => {
    vi.spyOn(questionService, 'uploadQuestionAudio')
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/null-preview.mp3',
        previewUrl: null as unknown as string,
        expiresAt: '2026-12-15T10:05:00Z',
        contentType: 'audio/mpeg',
        sizeBytes: 64_000,
      })
      .mockResolvedValueOnce({
        audioObjectKey: 'exam-audio/ent101/unsafe-preview.mp3',
        previewUrl: 'javascript:alert(1)',
        expiresAt: '2026-12-15T10:05:00Z',
        contentType: 'audio/mpeg',
        sizeBytes: 64_000,
      })

    const onChange = vi.fn()
    render(
      <QuestionSubItemsEditor
        items={[makeItem()]}
        minItems={1}
        maxItems={5}
        supportsItemAudio
        courseId={COURSE_ID}
        questionId={QUESTION_ID}
        onChange={onChange}
      />,
    )

    const fileInput = screen.getByLabelText('Tải âm thanh câu con #1') as HTMLInputElement
    const file1 = new File(['bytes'], 'a.mp3', { type: 'audio/mpeg' })
    fireEvent.change(fileInput, { target: { files: [file1] } })

    await waitFor(() => {
      expect(onChange).toHaveBeenCalledWith([
        expect.objectContaining({
          id: 'item-1',
          promptTtsAudioKey: 'exam-audio/ent101/null-preview.mp3',
        }),
      ])
    })
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()

    const file2 = new File(['bytes'], 'b.mp3', { type: 'audio/mpeg' })
    fireEvent.change(fileInput, { target: { files: [file2] } })

    expect(await screen.findByRole('alert')).toHaveTextContent(/không hợp lệ hoặc không an toàn/i)
  })
})
