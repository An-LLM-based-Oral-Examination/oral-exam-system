import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { StimulusMultiOralCard, type StimulusTurnRuntimeState } from '@/components/kiosk/StimulusMultiOralCard'
import { normalizeWorkstationTicket } from '@/services/officialExam.service'
import type { WorkstationExamQuestion } from '@/types/kiosk.types'

const BASE_NOW = '2026-12-10T08:00:00.000Z'
const EXAM_DEADLINE = '2026-12-10T08:15:00.000Z'
describe('Web kiosk contracts', () => {
  describe('Fix #1: normalizeWorkstationTicket accepts empty string content for Lobby & AUDIO_PROMPT_ORAL', () => {
    const rawTicketBase = {
      id: 'ticket-lobby-1',
      shiftId: 'shift-1',
      sessionTitle: 'ENT403 Final Exam',
      shiftName: 'Ca 1',
      roomLab: 'Lab 201',
      startTime: BASE_NOW,
      endTime: EXAM_DEADLINE,
      studentId: 'student-fix-1',
      seatNumber: 1,
      status: 'IN_PROGRESS',
      shiftStatus: 'in_progress',
      isExamPublished: true,
      isKioskLocked: false,
      serverNowUtc: BASE_NOW,
    }

    it('accepts content: "" in Lobby after check-in (!hasStartedExam) without 502 error', () => {
      const normalized = normalizeWorkstationTicket({
        ...rawTicketBase,
        questions: [
          {
            questionId: 'q-lobby-1',
            orderIndex: 1,
            title: 'Nội dung đang chờ bắt đầu',
            content: '',
            bloomLevel: 'Understand',
            difficulty: 'medium',
            archetypeCode: 'ORAL_STANDARD',
          },
        ],
      })

      expect(normalized.questions).toHaveLength(1)
      expect(normalized.questions[0]?.title).toBe('Nội dung đang chờ bắt đầu')
      expect(normalized.questions[0]?.content).toBe('')
    })

    it('accepts content: "" for AUDIO_PROMPT_ORAL (ENT Part 4C) without 502 error', () => {
      const normalized = normalizeWorkstationTicket({
        ...rawTicketBase,
        questions: [
          {
            questionId: 'q-4c-1',
            orderIndex: 1,
            title: 'Nghe và trả lời',
            content: '',
            bloomLevel: 'Apply',
            difficulty: 'medium',
            archetypeCode: 'AUDIO_PROMPT_ORAL',
            gradingMode: 'TRANSCRIPT_RUBRIC',
            keepStimulusVisible: false,
            items: [
              {
                id: 'item-4c-1',
                orderIndex: 1,
                promptText: '',
                internalWeight: 1,
                promptTtsAudioKey: 'exam-audio/ent403/4c-1.mp3',
                promptTtsPresignedUrl: 'https://r2.example.test/4c-1.mp3',
              },
            ],
          },
        ],
      })

      expect(normalized.questions).toHaveLength(1)
      expect(normalized.questions[0]?.archetypeCode).toBe('AUDIO_PROMPT_ORAL')
      expect(normalized.questions[0]?.content).toBe('')
    })

    it('still throws 502 when content is null, missing, or non-string', () => {
      for (const badContent of [null, undefined, 123, {}]) {
        try {
          normalizeWorkstationTicket({
            ...rawTicketBase,
            questions: [
              {
                questionId: 'q-bad',
                orderIndex: 1,
                title: 'Bad Question',
                ...(badContent !== undefined ? { content: badContent } : {}),
                bloomLevel: 'Understand',
                difficulty: 'easy',
              },
            ],
          })
          expect.unreachable('Expected 502 invalidResponse error')
        } catch (err) {
          expect(err).toMatchObject({ status: 502, detail: 'Câu hỏi thi thật thiếu nội dung.' })
        }
      }
    })
  })

  describe('Fix #2: Disables other record buttons while recording a turn and never cancels active recording', () => {
    it('disables other sub-item record buttons inside StimulusMultiOralCard when recording one sub-item', () => {
      const question: WorkstationExamQuestion = {
        questionId: 'q-stim',
        orderIndex: 1,
        title: 'Listening Passage',
        content: 'Listen to the conversation.',
        bloomLevel: 'Understand',
        difficulty: 'medium',
        imageUrl: null,
        imageDescription: null,
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        keepStimulusVisible: false,
        items: [
          {
            id: 'item-1',
            orderIndex: 1,
            promptText: 'First question?',
            internalWeight: 1,
            promptTtsAudioKey: null,
            promptTtsPresignedUrl: null,
            promptTtsPresignedExpiresAt: null,
          },
          {
            id: 'item-2',
            orderIndex: 2,
            promptText: 'Second question?',
            internalWeight: 1,
            promptTtsAudioKey: null,
            promptTtsPresignedUrl: null,
            promptTtsPresignedExpiresAt: null,
          },
        ],
      }
      const getTurnState = (itemId: string | null): StimulusTurnRuntimeState => {
        const key = itemId ? `q-stim::${itemId}::0` : 'q-stim::0'
        return {
          turnKey: key,
          storageKey: key,
          isSaved: false,
          isRecording: itemId === 'item-1',
          isTranscribing: false,
          isSubmitting: false,
          hasLocalAudio: false,
          isSttFailed: false,
          isDraftMissingAudio: false,
          baselineTranscript: '',
          answerText: '',
          bufferRemainingSeconds: 60,
          revisionError: null,
          editPercent: 0,
        }
      }

      render(
        <StimulusMultiOralCard
          question={question}
          displayNumber={1}
          difficultyLabel="Trung bình"
          imageUrl={null}
          slotState={null}
          cachedAudioUrl={null}
          isVoiceOnly
          transcriptBufferSeconds={60}
          isExamSessionActive
          isSubmitted={false}
          isTurnLocked={false}
          isInGraceWindow={false}
          busy={false}
          completingScope={false}
          isAnyTurnBusy={false}
          submittingTurnKey={null}
          transcribingTurnKey={null}
          retryingFollowUpKey={null}
          recordingTurnKey="q-stim::item-1::0"
          isConsumingAudioPlay={false}
          isRefreshingMedia={false}
          notepadValue=""
          onChangeNotepad={vi.fn()}
          onConsumeAndAuthorizeAudioPlay={vi.fn(async () => true)}
          onRefreshMediaUrls={vi.fn(async () => undefined)}
          getTurnState={getTurnState}
          onToggleTurnVoice={vi.fn()}
          onRetrySttTurn={vi.fn()}
          onSubmitTurnAnswer={vi.fn()}
          onChangeTranscript={vi.fn()}
          formatDuration={() => '00:00'}
        />,
      )

      expect(screen.getByRole('button', { name: 'Dừng & Bóc băng Ý 1' })).toBeEnabled()
      const item2Btn = screen.getByRole('button', { name: 'Thu âm trả lời Ý 2' })
      expect(item2Btn).toBeDisabled()
      expect(item2Btn).toHaveAttribute(
        'title',
        'Đang ghi âm ở câu khác — vui lòng dừng và lưu câu hiện tại trước',
      )
      // Fix #11 prep-timer cleanup: no leftover "sau giai đoạn đọc chuẩn bị"
      expect(
        screen.getByText('Ngữ liệu bài đọc đã được ẩn khi bắt đầu trả lời theo cấu hình đề thi.'),
      ).toBeInTheDocument()
      expect(screen.queryByText(/đọc chuẩn bị/i)).not.toBeInTheDocument()
    })
  })
})
