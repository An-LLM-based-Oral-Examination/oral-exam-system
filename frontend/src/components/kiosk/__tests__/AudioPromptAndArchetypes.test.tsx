import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ArchetypeBadge,
  ArchetypePrepCountdown,
  ArchetypePromptBlock,
  RoleplayDialogueTracker,
} from '@/components/kiosk/ArchetypeExamGuidance'
import {
  parseRoleplayCueCard,
  renderClozeFormattedContent,
} from '@/lib/archetypeExamFormatting'
import {
  StimulusMultiOralCard,
  type StimulusTurnRuntimeState,
} from '@/components/kiosk/StimulusMultiOralCard'
import { speechService } from '@/services/speech.service'
import type { KioskSlotStateDto, WorkstationExamQuestion } from '@/types/kiosk.types'

function makeTurnState(itemId: string | null): StimulusTurnRuntimeState {
  const key = itemId ? `q-4c::${itemId}::0` : 'q-4c::0'
  return {
    turnKey: key,
    storageKey: key,
    isSaved: false,
    isRecording: false,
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

function makeAudioPromptQuestion(
  overrides: Partial<WorkstationExamQuestion> = {},
): WorkstationExamQuestion {
  return {
    questionId: 'q-4c',
    orderIndex: 1,
    title: 'Part 4C — Audio Prompt Questions',
    content: 'Listen carefully to each spoken question and answer clearly.',
    bloomLevel: 'Apply',
    difficulty: 'medium',
    imageUrl: null,
    imageDescription: null,
    structureSlotId: 'slot-4c',
    questionTypeName: 'Part 4C — Audio Q&A',
    maxPoints: 2.5,
    archetypeCode: 'AUDIO_PROMPT_ORAL',
    gradingMode: 'TRANSCRIPT_RUBRIC',
    keepStimulusVisible: false,
    englishStt: true,
    items: [
      {
        id: 'item-4c-1',
        orderIndex: 1,
        promptText: 'What challenges do remote engineering teams face?',
        internalWeight: 1,
        promptTtsAudioKey: 'exam-audio/ent101/4c-item-1.mp3',
        promptTtsPresignedUrl: 'https://r2.example.test/signed/4c-item-1.mp3',
        promptTtsPresignedExpiresAt: '2026-12-15T10:05:00Z',
      },
      {
        id: 'item-4c-2',
        orderIndex: 2,
        promptText: 'How would you onboard a junior developer?',
        internalWeight: 1,
        promptTtsAudioKey: null,
        promptTtsPresignedUrl: null,
        promptTtsPresignedExpiresAt: null,
      },
    ],
    ...overrides,
  }
}

function renderAudioPromptCard(
  question: WorkstationExamQuestion,
  itemAudioUrls?: Record<string, string>,
  overrides?: {
    slotState?: KioskSlotStateDto | null
    slotStartedAt?: string | null
    sectionStartedAt?: string | null
    serverNowMs?: number
    cachedAudioUrl?: string | null
    archetype?: 'AUDIO_PROMPT_ORAL' | 'STIMULUS_MULTI_ORAL'
    onConsumeAndAuthorizeAudioPlay?: (slotId: string) => Promise<boolean>
  },
) {
  return render(
    <StimulusMultiOralCard
      question={question}
      displayNumber={1}
      difficultyLabel="Trung bình"
      imageUrl={null}
      slotState={overrides?.slotState ?? null}
      slotStartedAt={overrides?.slotStartedAt}
      sectionStartedAt={overrides?.sectionStartedAt}
      serverNowMs={overrides?.serverNowMs}
      cachedAudioUrl={overrides?.cachedAudioUrl ?? null}
      itemAudioUrls={itemAudioUrls}
      archetype={overrides?.archetype ?? 'AUDIO_PROMPT_ORAL'}
      isVoiceOnly={false}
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
      recordingTurnKey={null}
      isConsumingAudioPlay={false}
      isRefreshingMedia={false}
      notepadValue=""
      onChangeNotepad={vi.fn()}
      onConsumeAndAuthorizeAudioPlay={
        overrides?.onConsumeAndAuthorizeAudioPlay ?? vi.fn(async () => true)
      }
      onRefreshMediaUrls={vi.fn(async () => undefined)}
      getTurnState={makeTurnState}
      onToggleTurnVoice={vi.fn()}
      onRetrySttTurn={vi.fn()}
      onSubmitTurnAnswer={vi.fn()}
      onChangeTranscript={vi.fn()}
      formatDuration={(sec) =>
        `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`
      }
    />,
  )
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function makeSlotState(overrides: Partial<KioskSlotStateDto> = {}): KioskSlotStateDto {
  return {
    slotStateId: 'ss-4c',
    sectionStateId: 'sec-1',
    slotId: 'slot-4c',
    sectionId: 'section-1',
    slotOrderInSection: 1,
    status: 'IN_PROGRESS',
    allocatedSeconds: 180,
    carryOverSeconds: 0,
    startedAt: '2026-12-15T10:00:00Z',
    deadlineUtc: '2026-12-15T10:03:00Z',
    completedAt: null,
    completionReason: null,
    unusedSecondsCarriedOut: 0,
    remainingSeconds: 180,
    audioPlayCount: 0,
    maxAudioPlays: 2,
    remainingAudioPlays: 2,
    lastAudioPlayedAt: null,
    ...overrides,
  }
}

describe('StimulusMultiOralCard Part 4C (AUDIO_PROMPT_ORAL)', () => {
  it('hides promptText strictly when keepStimulusVisible is false and plays pre-cached R2 blob audio cleanly', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    let resolveConsume: ((authorized: boolean) => void) | null = null
    const onConsumeAndAuthorizeAudioPlay = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveConsume = resolve
        }),
    )

    const blobUrl = `blob:${window.location.origin}/cached-4c-item-1`
    const question = makeAudioPromptQuestion({ maxAudioPlays: 2 })
    const initialSlotState = makeSlotState()
    const { container, rerender } = renderAudioPromptCard(
      question,
      { 'exam-audio/ent101/4c-item-1.mp3': blobUrl },
      { slotState: initialSlotState, onConsumeAndAuthorizeAudioPlay },
    )

    // Raw sub-item prompt text MUST stay hidden when keepStimulusVisible === false
    expect(
      screen.queryByText(/What challenges do remote engineering teams face/i),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/How would you onboard a junior developer/i),
    ).not.toBeInTheDocument()
    expect(
      screen.getAllByText(/Câu hỏi âm thanh — Bấm để nghe câu hỏi/i),
    ).toHaveLength(2)

    const audioEl = container.querySelector(`audio[src="${blobUrl}"]`) as HTMLAudioElement | null
    expect(audioEl).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Nghe câu hỏi ý 1' }))
    await waitFor(() => {
      expect(onConsumeAndAuthorizeAudioPlay).toHaveBeenCalledWith('slot-4c')
    })
    expect(playSpy).not.toHaveBeenCalled()

    await act(async () => {
      resolveConsume?.(true)
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1)
    })
    expect(screen.getByText('Đang phát câu hỏi âm thanh...')).toBeInTheDocument()
    rerender(
      <StimulusMultiOralCard
        question={question}
        displayNumber={1}
        difficultyLabel="Trung bình"
        imageUrl={null}
        slotState={makeSlotState({ audioPlayCount: 1, remainingAudioPlays: 1 })}
        cachedAudioUrl={null}
        itemAudioUrls={{ 'exam-audio/ent101/4c-item-1.mp3': blobUrl }}
        archetype="AUDIO_PROMPT_ORAL"
        isVoiceOnly={false}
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
        recordingTurnKey={null}
        isConsumingAudioPlay={false}
        isRefreshingMedia={false}
        notepadValue=""
        onChangeNotepad={vi.fn()}
        onConsumeAndAuthorizeAudioPlay={onConsumeAndAuthorizeAudioPlay}
        onRefreshMediaUrls={vi.fn(async () => undefined)}
        getTurnState={makeTurnState}
        onToggleTurnVoice={vi.fn()}
        onRetrySttTurn={vi.fn()}
        onSubmitTurnAnswer={vi.fn()}
        onChangeTranscript={vi.fn()}
        formatDuration={(sec) =>
          `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`
        }
      />,
    )

    fireEvent.ended(audioEl!)
    expect(await screen.findAllByText('Đã nghe 1/2 lượt')).toHaveLength(2)
    const replayButtons = screen.getAllByRole('button', { name: 'Nghe câu hỏi ý 1' })
    expect(replayButtons[0]).toHaveTextContent('Nghe lại (còn 1 lượt)')
    expect(
      screen.queryByText(/What challenges do remote engineering teams face/i),
    ).not.toBeInTheDocument()
  })

  it('falls back to speechService.speak when R2 audio is absent and keeps promptText hidden on success', async () => {
    const speakSpy = vi.spyOn(speechService, 'speak').mockResolvedValueOnce(undefined)
    vi.spyOn(speechService, 'stopSpeechPlayback').mockImplementation(() => undefined)
    const onConsumeAndAuthorizeAudioPlay = vi.fn(async () => true)
    const question = makeAudioPromptQuestion({ maxAudioPlays: 2 })

    const { rerender } = renderAudioPromptCard(question, undefined, {
      slotState: makeSlotState(),
      onConsumeAndAuthorizeAudioPlay,
    })

    fireEvent.click(screen.getByRole('button', { name: 'Nghe câu hỏi ý 2' }))

    await waitFor(() => {
      expect(speakSpy).toHaveBeenCalledWith('How would you onboard a junior developer?', {
        preferExpressive: true,
        stylePrompt: 'ent_natural_stress',
      })
      expect(onConsumeAndAuthorizeAudioPlay).toHaveBeenCalledWith('slot-4c')
    })

    rerender(
      <StimulusMultiOralCard
        question={question}
        displayNumber={1}
        difficultyLabel="Trung bình"
        imageUrl={null}
        slotState={makeSlotState({ audioPlayCount: 1, remainingAudioPlays: 1 })}
        cachedAudioUrl={null}
        archetype="AUDIO_PROMPT_ORAL"
        isVoiceOnly={false}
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
        recordingTurnKey={null}
        isConsumingAudioPlay={false}
        isRefreshingMedia={false}
        notepadValue=""
        onChangeNotepad={vi.fn()}
        onConsumeAndAuthorizeAudioPlay={onConsumeAndAuthorizeAudioPlay}
        onRefreshMediaUrls={vi.fn(async () => undefined)}
        getTurnState={makeTurnState}
        onToggleTurnVoice={vi.fn()}
        onRetrySttTurn={vi.fn()}
        onSubmitTurnAnswer={vi.fn()}
        onChangeTranscript={vi.fn()}
        formatDuration={(sec) =>
          `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`
        }
      />,
    )

    expect(await screen.findAllByText('Đã nghe 1/2 lượt')).toHaveLength(2)
    expect(
      screen.queryByText(/How would you onboard a junior developer/i),
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Không phát được âm thanh — hiện văn bản dự phòng/i }),
    ).not.toBeInTheDocument()
  })

  it('reveals emergency text fallback ONLY after both R2 audio and TTS fail', async () => {
    vi.spyOn(speechService, 'speak').mockRejectedValueOnce(new Error('TTS unavailable'))
    vi.spyOn(speechService, 'stopSpeechPlayback').mockImplementation(() => undefined)

    renderAudioPromptCard(makeAudioPromptQuestion())

    expect(
      screen.queryByRole('button', { name: /Không phát được âm thanh — hiện văn bản dự phòng/i }),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Nghe câu hỏi ý 2' }))

    const recoveryButton = await screen.findByRole('button', {
      name: /Không phát được âm thanh — hiện văn bản dự phòng/i,
    })
    expect(screen.getByRole('alert')).toBeInTheDocument()
    // Still hidden until the student explicitly clicks the emergency fallback button
    expect(
      screen.queryByText(/How would you onboard a junior developer/i),
    ).not.toBeInTheDocument()

    fireEvent.click(recoveryButton)
    expect(
      screen.getByText(/How would you onboard a junior developer/i),
    ).toBeInTheDocument()
  })

  it('prevents same-frame double-click on stimulus audio from calling onConsumeAndAuthorizeAudioPlay twice', async () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    let resolveAuth: ((authorized: boolean) => void) | null = null
    const onConsumeAndAuthorizeAudioPlay = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          resolveAuth = resolve
        }),
    )

    const slotState: KioskSlotStateDto = {
      slotStateId: 'ss-1',
      sectionStateId: 'sec-1',
      slotId: 'slot-listen',
      sectionId: 'section-1',
      slotOrderInSection: 1,
      status: 'IN_PROGRESS',
      allocatedSeconds: 180,
      carryOverSeconds: 0,
      startedAt: '2026-12-15T10:00:00Z',
      deadlineUtc: '2026-12-15T10:03:00Z',
      completedAt: null,
      completionReason: null,
      unusedSecondsCarriedOut: 0,
      remainingSeconds: 180,
      audioPlayCount: 0,
      maxAudioPlays: 2,
      remainingAudioPlays: 2,
      lastAudioPlayedAt: null,
    }

    renderAudioPromptCard(
      makeAudioPromptQuestion({
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioObjectKey: 'exam-audio/ent101/stimulus.mp3',
        audioPresignedUrl: 'https://r2.example.test/signed/stimulus.mp3',
        maxAudioPlays: 2,
      }),
      undefined,
      {
        archetype: 'STIMULUS_MULTI_ORAL',
        slotState,
        onConsumeAndAuthorizeAudioPlay,
      },
    )

    const playButton = screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i })
    // Same-frame rapid double-click before React re-renders isConsumingAudioPlay=true
    fireEvent.click(playButton)
    fireEvent.click(playButton)

    await waitFor(() => {
      expect(playSpy).toHaveBeenCalledTimes(1)
      expect(onConsumeAndAuthorizeAudioPlay).toHaveBeenCalledTimes(1)
    })
    expect(onConsumeAndAuthorizeAudioPlay).toHaveBeenCalledWith('slot-listen')

    await act(async () => {
      resolveAuth?.(true)
      await Promise.resolve()
    })
  })

  it('does not call onConsumeAndAuthorizeAudioPlay when HTMLAudioElement.play() rejects (NotAllowedError)', async () => {
    const playError = new DOMException('Autoplay blocked', 'NotAllowedError')
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(playError)
    const onConsumeAndAuthorizeAudioPlay = vi.fn(async () => true)

    renderAudioPromptCard(
      makeAudioPromptQuestion({
        archetypeCode: 'STIMULUS_MULTI_ORAL',
        audioObjectKey: 'exam-audio/ent101/stimulus.mp3',
        audioPresignedUrl: 'https://r2.example.test/signed/stimulus.mp3',
        maxAudioPlays: 2,
      }),
      undefined,
      {
        archetype: 'STIMULUS_MULTI_ORAL',
        slotState: makeSlotState({ slotId: 'slot-listen' }),
        onConsumeAndAuthorizeAudioPlay,
      },
    )

    fireEvent.click(screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }))

    expect(await screen.findByText(/NotAllowedError/i)).toBeInTheDocument()
    expect(onConsumeAndAuthorizeAudioPlay).not.toHaveBeenCalled()
  })

  it('triggers speechService.speak and consumes play count only once when audio.play() rejects and onError also fires', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      fireEvent.error(this)
      return Promise.reject(new Error('Media decode failed'))
    })
    const speakSpy = vi.spyOn(speechService, 'speak').mockResolvedValue(undefined)
    vi.spyOn(speechService, 'stopSpeechPlayback').mockImplementation(() => undefined)
    const onConsumeAndAuthorizeAudioPlay = vi.fn(async () => true)

    const blobUrl = `blob:${window.location.origin}/broken-4c-item-1`
    renderAudioPromptCard(
      makeAudioPromptQuestion({ maxAudioPlays: 2 }),
      { 'exam-audio/ent101/4c-item-1.mp3': blobUrl },
      {
        slotState: makeSlotState(),
        onConsumeAndAuthorizeAudioPlay,
      },
    )

    fireEvent.click(screen.getByRole('button', { name: 'Nghe câu hỏi ý 1' }))

    await waitFor(() => {
      expect(speakSpy).toHaveBeenCalledTimes(1)
      expect(onConsumeAndAuthorizeAudioPlay).toHaveBeenCalledTimes(1)
    })
    expect(speakSpy).toHaveBeenCalledWith('What challenges do remote engineering teams face?', {
      preferExpressive: true,
      stylePrompt: 'ent_natural_stress',
    })
  })

  it('disables Mic, Stimulus Play, and Item Play during server-anchored prep phase with NO skip button', () => {
    const playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const onConsumeAndAuthorizeAudioPlay = vi.fn(async () => true)
    const slotStartedAt = '2026-12-15T10:00:00Z'

    renderAudioPromptCard(
      makeAudioPromptQuestion({
        archetypeCode: 'AUDIO_PROMPT_ORAL',
        prepSeconds: 20,
        maxAudioPlays: 2,
        audioObjectKey: 'exam-audio/ent101/stimulus.mp3',
        audioPresignedUrl: 'https://r2.example.test/signed/stimulus.mp3',
      }),
      {
        'exam-audio/ent101/4c-item-1.mp3': `blob:${window.location.origin}/prep-4c-item-1`,
      },
      {
        slotState: makeSlotState({ startedAt: slotStartedAt }),
        slotStartedAt,
        serverNowMs: Date.parse('2026-12-15T10:00:05Z'),
        cachedAudioUrl: `blob:${window.location.origin}/prep-stimulus`,
        onConsumeAndAuthorizeAudioPlay,
      },
    )

    expect(screen.getByText(/Thời gian chuẩn bị đọc ngữ liệu: 00:15/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Bắt đầu trả lời ngay/i }),
    ).not.toBeInTheDocument()

    const stimulusPlayBtn = screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i })
    const itemPlayBtn = screen.getByRole('button', { name: 'Nghe câu hỏi ý 1' })
    const micBtn = screen.getByRole('button', { name: /Thu âm trả lời ý 1/i })

    expect(stimulusPlayBtn).toBeDisabled()
    expect(itemPlayBtn).toBeDisabled()
    expect(micBtn).toBeDisabled()

    fireEvent.click(stimulusPlayBtn)
    fireEvent.click(itemPlayBtn)
    expect(playSpy).not.toHaveBeenCalled()
    expect(onConsumeAndAuthorizeAudioPlay).not.toHaveBeenCalled()
  })

  it('applies "Thiếu mốc thì không khóa" when server startedAt is absent even if prepSeconds > 0', () => {
    renderAudioPromptCard(
      makeAudioPromptQuestion({
        archetypeCode: 'AUDIO_PROMPT_ORAL',
        prepSeconds: 20,
        maxAudioPlays: 2,
        audioObjectKey: 'exam-audio/ent101/stimulus.mp3',
        audioPresignedUrl: 'https://r2.example.test/signed/stimulus.mp3',
      }),
      {
        'exam-audio/ent101/4c-item-1.mp3': `blob:${window.location.origin}/no-clock-item-1`,
      },
      {
        slotState: null,
        slotStartedAt: null,
        sectionStartedAt: null,
        serverNowMs: Date.parse('2026-12-15T10:00:05Z'),
        cachedAudioUrl: `blob:${window.location.origin}/no-clock-stimulus`,
      },
    )

    expect(screen.queryByText(/Thời gian chuẩn bị đọc ngữ liệu/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Phát âm thanh \(còn 2 lượt\)/i }),
    ).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Nghe câu hỏi ý 1' })).toBeEnabled()
    expect(screen.getByRole('button', { name: /Thu âm trả lời ý 1/i })).toBeEnabled()
  })
})

describe('ArchetypeExamGuidance (Part 1 Cloze, Part 4A Reproduction, Part 4B AI Roleplay)', () => {
  it('formats Cloze Read-Aloud blanks into monospace chips without touching snake_case identifiers', () => {
    const { container } = render(
      <div>
        {renderClozeFormattedContent(
          'Our (1) cus _ _ _ _ support uses snake_case logs and (2) _____ metrics.',
        )}
      </div>,
    )
    const chips = container.querySelectorAll('[data-cloze-blank="true"]')
    expect(chips).toHaveLength(2)
    expect(chips[0].textContent).toBe('(1) cus _ _ _ _')
    expect(chips[1].textContent).toBe('(2) _____')
    expect(container.textContent).toContain('snake_case')
  })

  it('renders Cloze, Oral Reproduction, and AI Roleplay guidance + server-anchored prep countdown without skip', async () => {
    vi.useFakeTimers()

    const formatDuration = (sec: number) =>
      `${Math.floor(sec / 60).toString().padStart(2, '0')}:${(sec % 60).toString().padStart(2, '0')}`
    const slotStartedAt = '2026-12-15T10:00:00Z'
    const serverNowMs = Date.parse(slotStartedAt)

    const { rerender } = render(
      <div>
        <ArchetypeBadge archetype="ORAL_CLOZE_READ_ALOUD" />
        <ArchetypePrepCountdown
          archetype="ORAL_CLOZE_READ_ALOUD"
          prepSeconds={30}
          slotStartedAt={slotStartedAt}
          serverNowMs={serverNowMs}
          isExamSessionActive
          isSubmitted={false}
          formatDuration={formatDuration}
        />
        <ArchetypePromptBlock
          archetype="ORAL_CLOZE_READ_ALOUD"
          content="Please read (1) cus _ _ _ _ carefully."
        />
      </div>,
    )

    expect(screen.getByText('Đọc to điền khuyết')).toBeInTheDocument()
    expect(
      screen.getByText(/Đọc thầm hoàn thành từ khuyết, sau đó đọc to toàn bộ đoạn văn/i),
    ).toBeInTheDocument()
    expect(screen.getByText(/Thời gian đọc thầm chuẩn bị: 00:30/i)).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /Bỏ qua chuẩn bị/i }),
    ).not.toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_000)
    })
    expect(screen.getByText(/Thời gian đọc thầm chuẩn bị: 00:25/i)).toBeInTheDocument()

    // Auto-unlocks when server-anchored prep window finishes without any client skip button
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25_000)
    })
    expect(screen.queryByText(/Thời gian đọc thầm chuẩn bị/i)).not.toBeInTheDocument()

    // Missing server startedAt applies "Thiếu mốc thì không khóa"
    rerender(
      <div>
        <ArchetypePrepCountdown
          archetype="ORAL_CLOZE_READ_ALOUD"
          prepSeconds={30}
          slotStartedAt={null}
          sectionStartedAt={null}
          serverNowMs={serverNowMs}
          isExamSessionActive
          isSubmitted={false}
          formatDuration={formatDuration}
        />
      </div>,
    )
    expect(screen.queryByText(/Thời gian đọc thầm chuẩn bị/i)).not.toBeInTheDocument()

    rerender(
      <div>
        <ArchetypeBadge archetype="ORAL_REPRODUCTION" />
        <ArchetypePromptBlock
          archetype="ORAL_REPRODUCTION"
          content="Summarize your main arguments from Part 3."
        />
      </div>,
    )
    expect(screen.getByText('Trình bày lại · Đối chiếu chéo')).toBeInTheDocument()
    expect(
      screen.getByText(
        /Bài viết Phần 3 đã được ẩn theo quy chế — hãy trình bày lại ý chính từ trí nhớ/i,
      ),
    ).toBeInTheDocument()

    const parsedCue = parseRoleplayCueCard(
      'Customer Escalation Role-Play\nRole: Senior Support Engineer\n- Acknowledge the outage\n- Propose a mitigation timeline',
    )
    expect(parsedCue.heading).toBe('Customer Escalation Role-Play')
    expect(parsedCue.entries).toHaveLength(3)
    expect(parsedCue.entries[0]).toEqual({
      label: 'Role',
      text: 'Senior Support Engineer',
      isBullet: false,
    })

    rerender(
      <div>
        <ArchetypeBadge archetype="AI_ROLEPLAY" />
        <ArchetypePromptBlock
          archetype="AI_ROLEPLAY"
          content={'Customer Escalation Role-Play\nRole: Senior Support Engineer\n- Propose a timeline'}
        />
        <RoleplayDialogueTracker
          mainRecorded
          followUps={[
            { followUpIndex: 1, prompt: 'How will you prevent regression?', recorded: false },
          ]}
          maxFollowUpQuestions={2}
        />
      </div>,
    )
    expect(screen.getByText('Nhập vai đối thoại AI (Cue Card)')).toBeInTheDocument()
    expect(screen.getByText('Thẻ tình huống nhập vai (Cue Card)')).toBeInTheDocument()
    expect(screen.getByText('Hoàn thành 1/3 lượt')).toBeInTheDocument()
    expect(screen.getByText('Lượt 1 · Mở đầu')).toBeInTheDocument()
    expect(screen.getByText('Lượt 2 · Giám khảo AI')).toBeInTheDocument()
  })
})
