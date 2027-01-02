import { describe, expect, it, vi } from 'vitest'
import { LiveServerMessage, Modality, type LiveConnectParameters } from '@google/genai'
import {
  GeminiLiveSessionController,
  PcmAudioPlayer,
  base64ToFloat32Pcm24k,
  coalesceTurns,
  containsUnexpectedForeignScript,
  float32ToInt16Pcm,
  getDefaultPersonaForCourse,
  int16ToBase64,
  mergeTranscriptFragment,
  parseGuardToolCall,
  type LiveSessionLike,
  type PreflightMicHandle,
} from '@/services/geminiLiveAudio'

function createMockAudioContext() {
  const createdSources: Array<{
    buffer: unknown
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
    start: ReturnType<typeof vi.fn>
    stop: ReturnType<typeof vi.fn>
    onended: (() => void) | null
  }> = []

  const audioContext = {
    state: 'running' as AudioContextState,
    currentTime: 0,
    destination: {} as AudioDestinationNode,
    resume: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    createBuffer: vi.fn((_channels: number, length: number, sampleRate: number) => ({
      duration: length / sampleRate,
      copyToChannel: vi.fn(),
    })),
    createBufferSource: vi.fn(() => {
      const source = {
        buffer: null as unknown,
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      }
      createdSources.push(source)
      return source
    }),
  }

  return {
    audioContext: audioContext as unknown as AudioContext,
    createdSources,
  }
}

function createFakePreflight(audioContext: AudioContext) {
  let pcmHandler: ((buffer: ArrayBuffer, rms: number) => void) | null = null
  const setMuted = vi.fn()
  const dispose = vi.fn()

  const handle: PreflightMicHandle = {
    audioContext,
    stream: {} as MediaStream,
    workletNode: {} as AudioWorkletNode,
    sourceNode: {} as MediaStreamAudioSourceNode,
    silentGainNode: {} as GainNode,
    deviceLabel: 'USB Headset Mic',
    setOnLevel: vi.fn(),
    setOnPcmChunk: vi.fn((handler) => {
      pcmHandler = handler
    }),
    setOnTrackEnded: vi.fn(),
    setMuted,
    dispose,
  }

  return {
    handle,
    emitPcm: (pcm: Int16Array, rms = 0.2) => {
      const copy = new Int16Array(pcm)
      pcmHandler?.(copy.buffer, rms)
    },
    setMuted,
    dispose,
  }
}

describe('geminiLiveAudio — Pure helpers & PCM conversion', () => {
  it('converts Float32 -> Int16 -> Base64 -> Float32 24kHz accurately and clamps out-of-range samples', () => {
    const input = new Float32Array([-1.5, -0.5, 0, 0.5, 1.5])
    const int16 = float32ToInt16Pcm(input)
    expect(int16[0]).toBe(-32768)
    expect(int16[2]).toBe(0)
    expect(int16[4]).toBe(32767)

    const b64 = int16ToBase64(int16)
    const decoded = base64ToFloat32Pcm24k(b64)
    expect(decoded.length).toBe(5)
    expect(decoded[0]).toBeCloseTo(-1, 3)
    expect(decoded[1]).toBeCloseTo(-0.5, 3)
    expect(decoded[2]).toBeCloseTo(0, 3)
    expect(decoded[3]).toBeCloseTo(0.5, 3)
    expect(decoded[4]).toBeCloseTo(1, 3)
  })

  it('merges both incremental and cumulative transcript fragments cleanly', () => {
    expect(mergeTranscriptFragment('', 'Dependency')).toBe('Dependency')
    expect(mergeTranscriptFragment('Dependency', 'Injection')).toBe('Dependency Injection')
    expect(mergeTranscriptFragment('Dependency Injection', ', đúng không?')).toBe(
      'Dependency Injection, đúng không?',
    )
    expect(mergeTranscriptFragment('Dependency', 'Dependency Injection giúp tách phụ thuộc')).toBe(
      'Dependency Injection giúp tách phụ thuộc',
    )
  })

  it('coalesces consecutive turns and enforces maxTurns <= 200 and maxTotalChars <= 40,000', () => {
    const merged = coalesceTurns([
      { role: 'student', text: 'Chào thầy', timestampMs: 100 },
      { role: 'student', text: 'em trả lời câu 1', timestampMs: 200 },
      { role: 'examiner', text: '   ', timestampMs: 250 },
      { role: 'examiner', text: 'Em giải thích rõ hơn về DI', timestampMs: 300 },
    ])
    expect(merged).toEqual([
      { role: 'student', text: 'Chào thầy em trả lời câu 1', timestampMs: 100 },
      { role: 'examiner', text: 'Em giải thích rõ hơn về DI', timestampMs: 300 },
    ])

    const manyTurns = Array.from({ length: 240 }, (_, index) => ({
      role: (index % 2 === 0 ? 'examiner' : 'student') as 'examiner' | 'student',
      text: `Lượt thứ ${index} ${'a'.repeat(250)}`,
      timestampMs: index * 1000,
    }))
    const bounded = coalesceTurns(manyTurns)
    expect(bounded.length).toBeLessThanOrEqual(200)
    const totalChars = bounded.reduce((sum, item) => sum + item.text.length, 0)
    expect(totalChars).toBeLessThanOrEqual(40_000)
    expect(bounded[0].text).toContain('Lượt thứ 0')
  })

  it('parses guard tool calls and maps default personas by course prefix', () => {
    expect(
      parseGuardToolCall({
        id: 'call-1',
        name: 'report_interview_guard_event',
        args: { eventType: 'OFF_TOPIC_WARNING', strikeCount: 1, reason: 'Hỏi về thời tiết' },
      }),
    ).toEqual({
      callId: 'call-1',
      eventType: 'OFF_TOPIC_WARNING',
      strikeCount: 1,
      reason: 'Hỏi về thời tiết',
    })

    expect(
      parseGuardToolCall({
        id: 'call-2',
        name: 'unrelated_tool',
        args: { eventType: 'OFF_TOPIC_WARNING' },
      }),
    ).toBeNull()

    expect(getDefaultPersonaForCourse('PEN401')).toBe('ent_examiner')
    expect(getDefaultPersonaForCourse('COM101', undefined, 'ENT27')).toBe('ent_examiner')
    expect(getDefaultPersonaForCourse('ENTERPRISE101')).toBe('se_tech_lead')
    expect(getDefaultPersonaForCourse('ENT104', 'English Preparation')).toBe('ent_examiner')
    expect(getDefaultPersonaForCourse('SWR302', 'Software Requirement')).toBe('se_client')
    expect(getDefaultPersonaForCourse('PRN231', 'Cross-Platform .NET')).toBe('se_tech_lead')
  })

  it('detects unexpected non-Latin foreign scripts while allowing Vietnamese diacritics and English technical terms', () => {
    expect(containsUnexpectedForeignScript('')).toBe(false)
    expect(
      containsUnexpectedForeignScript(
        'Middleware trong ASP.NET Core xử lý HTTP request tuần tự theo pipeline và hỗ trợ Dependency Injection.',
      ),
    ).toBe(false)
    expect(containsUnexpectedForeignScript('どういたしまして! Middleware について')).toBe(true)
    expect(containsUnexpectedForeignScript('哦。胡同里TV是啥？')).toBe(true)
    expect(containsUnexpectedForeignScript('안녕하세요 반갑습니다')).toBe(true)
    expect(containsUnexpectedForeignScript('สวัสดีครับ')).toBe(true)
    expect(containsUnexpectedForeignScript('Привет мир')).toBe(true)
  })
})

describe('PcmAudioPlayer — Barge-in queue clear', () => {
  it('stops and disconnects all scheduled AudioBufferSourceNodes immediately on clearQueue()', () => {
    const { audioContext, createdSources } = createMockAudioContext()
    const onPlayingChange = vi.fn()
    const player = new PcmAudioPlayer(audioContext, onPlayingChange)

    player.enqueuePcm24k(new Float32Array(2400))
    player.enqueuePcm24k(new Float32Array(2400))

    expect(createdSources).toHaveLength(2)
    expect(player.isPlaying).toBe(true)
    expect(onPlayingChange).toHaveBeenLastCalledWith(true)

    player.clearQueue()

    for (const source of createdSources) {
      expect(source.stop).toHaveBeenCalledTimes(1)
      expect(source.disconnect).toHaveBeenCalledTimes(1)
    }
    expect(player.isPlaying).toBe(false)
    expect(onPlayingChange).toHaveBeenLastCalledWith(false)
  })
})

describe('GeminiLiveSessionController — Protocol & Lifecycle', () => {
  it('connects with ephemeral token, forbids client systemInstruction/tools, processes multi-part onmessage, and acknowledges guard toolCall immediately', async () => {
    const { audioContext, createdSources } = createMockAudioContext()
    const preflight = createFakePreflight(audioContext)

    let capturedConnectParams: LiveConnectParameters | null = null
    const mockSession: LiveSessionLike = {
      sendClientContent: vi.fn(),
      sendRealtimeInput: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    }

    let currentMs = 1_000
    const controller = new GeminiLiveSessionController({
      now: () => currentMs,
      createClient: () => ({
        live: {
          connect: vi.fn(async (params: LiveConnectParameters) => {
            capturedConnectParams = params
            return mockSession
          }),
        },
      }),
    })

    const onGuardEvent = vi.fn()
    const onGoAway = vi.fn()
    const onInterrupted = vi.fn()
    const onTurnCommitted = vi.fn()

    await controller.connect({
      ephemeralToken: 'auth_tokens/ephemeral-test-token',
      model: 'gemini-3.8-live',
      preflight: preflight.handle,
      openingPrompt: 'Bắt đầu phỏng vấn',
      persona: 'se_tech_lead',
      callbacks: {
        onGuardEvent,
        onGoAway,
        onInterrupted,
        onTurnCommitted,
      },
    })

    // Verify connect config strictly sends ONLY responseModalities AUDIO (no forbidden fields)
    expect(capturedConnectParams).not.toBeNull()
    expect(capturedConnectParams!.model).toBe('gemini-3.8-live')
    expect(capturedConnectParams!.config).toEqual({ responseModalities: [Modality.AUDIO] })
    const cfg = capturedConnectParams!.config as Record<string, unknown>
    expect(cfg.systemInstruction).toBeUndefined()
    expect(cfg.tools).toBeUndefined()
    expect(cfg.thinkingConfig).toBeUndefined()
    expect(cfg.proactiveAudio).toBeUndefined()
    expect(cfg.enableAffectiveDialog).toBeUndefined()

    // Opening prompt sent via sendClientContent
    expect(mockSession.sendClientContent).toHaveBeenCalledWith({
      turns: [{ role: 'user', parts: [{ text: 'Bắt đầu phỏng vấn' }] }],
      turnComplete: true,
    })

    // Stream 16kHz PCM chunk via sendRealtimeInput({ audio }) — NOT deprecated `media`
    preflight.emitPcm(new Int16Array([100, -100, 200, -200]))
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledWith(
      expect.objectContaining({
        audio: expect.objectContaining({
          mimeType: 'audio/pcm;rate=16000',
          data: expect.any(String),
        }),
      }),
    )

    // Multi-part server frame: 2 audio parts + outputTranscription + toolCall + goAway in same callback
    const sampleAudioB64 = int16ToBase64(new Int16Array([1000, -1000, 500, -500]))
    const multiPartMsg = Object.assign(new LiveServerMessage(), {
      serverContent: {
        modelTurn: {
          parts: [
            { inlineData: { mimeType: 'audio/pcm;rate=24000', data: sampleAudioB64 } },
            { inlineData: { mimeType: 'audio/pcm;rate=24000', data: sampleAudioB64 } },
          ],
        },
        outputTranscription: { text: 'Hãy trình bày về Dependency Injection.' },
        turnComplete: true,
      },
      toolCall: {
        functionCalls: [
          {
            id: 'fn-guard-1',
            name: 'report_interview_guard_event',
            args: { eventType: 'OFF_TOPIC_WARNING', strikeCount: 1, reason: 'Ngoài môn học' },
          },
        ],
      },
      goAway: { timeLeft: '30s' },
    })
    capturedConnectParams!.callbacks.onmessage(multiPartMsg)

    expect(createdSources).toHaveLength(2)
    expect(onTurnCommitted).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'examiner',
        text: 'Hãy trình bày về Dependency Injection.',
      }),
    )
    expect(mockSession.sendToolResponse).toHaveBeenCalledWith({
      functionResponses: [
        {
          id: 'fn-guard-1',
          name: 'report_interview_guard_event',
          response: { ok: true, acknowledged: true, action: 'OFF_TOPIC_WARNING' },
        },
      ],
    })
    expect(onGuardEvent).toHaveBeenCalledWith({
      callId: 'fn-guard-1',
      eventType: 'OFF_TOPIC_WARNING',
      strikeCount: 1,
      reason: 'Ngoài môn học',
    })
    expect(onGoAway).toHaveBeenCalledWith('30s')

    // Interrupted clears queued audio immediately
    capturedConnectParams!.callbacks.onmessage(
      Object.assign(new LiveServerMessage(), { serverContent: { interrupted: true } }),
    )
    expect(onInterrupted).toHaveBeenCalledTimes(1)
    for (const source of createdSources) {
      expect(source.stop).toHaveBeenCalled()
    }

    // Push-to-Talk mode sends audioStreamEnd: true on release
    controller.setPushToTalkMode(true)
    expect(preflight.setMuted).toHaveBeenLastCalledWith(true)
    controller.setPushToTalkTalking(true)
    expect(preflight.setMuted).toHaveBeenLastCalledWith(false)
    controller.setPushToTalkTalking(false)
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledWith({ audioStreamEnd: true })

    // Nudge examiner rate limit (10s)
    currentMs = 20_000
    expect(controller.nudgeExaminer('se_tech_lead')).toBe(true)
    currentMs = 25_000
    expect(controller.nudgeExaminer('se_tech_lead')).toBe(false)
    currentMs = 31_000
    expect(controller.nudgeExaminer('se_tech_lead')).toBe(true)

    // Dispose cleans up WS + mic handle
    controller.dispose()
    expect(mockSession.close).toHaveBeenCalledTimes(1)
    expect(preflight.dispose).toHaveBeenCalledTimes(1)
  })

  it('cuts off audio, drops drifted transcript, handles interrupted trailing foreign frames, enforces 8s cooldown, and uses sendRealtimeInput for VI & EN courses', async () => {
    const { audioContext, createdSources } = createMockAudioContext()
    const preflight = createFakePreflight(audioContext)

    let capturedConnectParams: LiveConnectParameters | null = null
    const mockSession: LiveSessionLike = {
      sendClientContent: vi.fn(),
      sendRealtimeInput: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    }

    let currentMs = 10_000
    const controller = new GeminiLiveSessionController({
      now: () => currentMs,
      createClient: () => ({
        live: {
          connect: vi.fn(async (params: LiveConnectParameters) => {
            capturedConnectParams = params
            return mockSession
          }),
        },
      }),
    })

    const onTurnCommitted = vi.fn()
    await controller.connect({
      ephemeralToken: 'auth_tokens/ephemeral-lang-guard',
      model: 'gemini-3.8-live',
      preflight: preflight.handle,
      openingPrompt: 'Chào bằng tiếng Việt',
      isEnglishCourse: false,
      callbacks: { onTurnCommitted },
    })

    vi.mocked(mockSession.sendRealtimeInput).mockClear()
    const sampleAudioB64 = int16ToBase64(new Int16Array([900, -900, 400, -400]))

    // Frame 1: Model drifts into Japanese -> audio cleared immediately, natural Vietnamese prompt sent via sendRealtimeInput
    capturedConnectParams!.callbacks.onmessage(
      Object.assign(new LiveServerMessage(), {
        serverContent: {
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: sampleAudioB64 } }],
          },
          outputTranscription: { text: 'どういたしまして! Middleware について' },
        },
      }),
    )

    expect(createdSources).toHaveLength(1)
    expect(createdSources[0].stop).toHaveBeenCalledTimes(1)
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledTimes(1)
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledWith({
      text: expect.stringContaining('tiếng Việt'),
    })

    // Frame 2 (50ms later): interrupted=true WITH trailing Japanese outputTranscription in the SAME frame
    // Must reset suppression and NOT re-arm suppression for the upcoming Vietnamese recovery turn
    currentMs += 50
    capturedConnectParams!.callbacks.onmessage(
      Object.assign(new LiveServerMessage(), {
        serverContent: {
          interrupted: true,
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: sampleAudioB64 } }],
          },
          outputTranscription: { text: 'ご質問はありますか?' },
        },
      }),
    )

    expect(createdSources).toHaveLength(1)
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledTimes(1)
    expect(onTurnCommitted).not.toHaveBeenCalled()

    // Frame 3: Recovered Vietnamese turn plays and commits cleanly even without an intervening turnComplete
    currentMs += 1_000
    capturedConnectParams!.callbacks.onmessage(
      Object.assign(new LiveServerMessage(), {
        serverContent: {
          modelTurn: {
            parts: [{ inlineData: { mimeType: 'audio/pcm;rate=24000', data: sampleAudioB64 } }],
          },
          outputTranscription: { text: 'Mình quay lại giải thích Middleware bằng tiếng Việt nhé.' },
          turnComplete: true,
        },
      }),
    )

    expect(createdSources).toHaveLength(2)
    expect(onTurnCommitted).toHaveBeenCalledWith(
      expect.objectContaining({
        role: 'examiner',
        text: 'Mình quay lại giải thích Middleware bằng tiếng Việt nhé.',
      }),
    )

    // Frame 4 (after >= 8s cooldown, sendRealtimeInput throws): re-arms cooldown and swallows send error safely
    currentMs += 9_000
    vi.mocked(mockSession.sendRealtimeInput).mockImplementationOnce(() => {
      throw new Error('socket closing')
    })
    expect(() =>
      capturedConnectParams!.callbacks.onmessage(
        Object.assign(new LiveServerMessage(), {
          serverContent: {
            outputTranscription: { text: 'ありがとうございます' },
            generationComplete: true,
          },
        }),
      ),
    ).not.toThrow()
    expect(mockSession.sendRealtimeInput).toHaveBeenCalledTimes(2)
    controller.dispose()

    // English course uses natural English correction prompt
    const { audioContext: enCtx } = createMockAudioContext()
    const enPreflight = createFakePreflight(enCtx)
    let enConnectParams: LiveConnectParameters | null = null
    const enSession: LiveSessionLike = {
      sendClientContent: vi.fn(),
      sendRealtimeInput: vi.fn(),
      sendToolResponse: vi.fn(),
      close: vi.fn(),
    }
    const enController = new GeminiLiveSessionController({
      now: () => 50_000,
      createClient: () => ({
        live: {
          connect: vi.fn(async (params: LiveConnectParameters) => {
            enConnectParams = params
            return enSession
          }),
        },
      }),
    })
    await enController.connect({
      ephemeralToken: 'auth_tokens/ephemeral-en-guard',
      model: 'gemini-3.8-live',
      preflight: enPreflight.handle,
      openingPrompt: 'Start in English',
      isEnglishCourse: true,
      callbacks: {},
    })
    enConnectParams!.callbacks.onmessage(
      Object.assign(new LiveServerMessage(), {
        serverContent: {
          outputTranscription: { text: 'どういたしまして' },
        },
      }),
    )
    expect(enSession.sendRealtimeInput).toHaveBeenCalledWith({
      text: expect.stringContaining('in English'),
    })
    enController.dispose()
  })

  it('closes AudioContext and stops MediaStream tracks when runPreflightMic fails at getUserMedia or AudioWorkletNode', async () => {
    const origMediaDevices = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    const origSecure = Object.getOwnPropertyDescriptor(window, 'isSecureContext')

    try {
      Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })

      // Case 1: getUserMedia rejects -> existing AudioContext is closed immediately
      const closeCtx1 = vi.fn().mockResolvedValue(undefined)
      const ctx1 = {
        state: 'running',
        resume: vi.fn().mockResolvedValue(undefined),
        close: closeCtx1,
      } as unknown as AudioContext
      vi.stubGlobal('AudioContext', vi.fn())
      vi.stubGlobal('AudioWorkletNode', class MockWorkletNode {})
      Object.defineProperty(navigator, 'mediaDevices', {
        value: {
          getUserMedia: vi.fn().mockRejectedValue(Object.assign(new Error('Denied'), { name: 'NotAllowedError' })),
        },
        configurable: true,
      })

      const controller1 = new GeminiLiveSessionController()
      await expect(controller1.runPreflightMic(ctx1)).rejects.toThrow('Denied')
      expect(closeCtx1).toHaveBeenCalledTimes(1)

      // Case 2: AudioWorkletNode constructor throws -> both MediaStream track.stop() and audioContext.close() are called
      const trackStop = vi.fn()
      const closeCtx2 = vi.fn().mockResolvedValue(undefined)
      const sourceDisconnect = vi.fn()
      const ctx2 = {
        state: 'running',
        resume: vi.fn().mockResolvedValue(undefined),
        close: closeCtx2,
        audioWorklet: { addModule: vi.fn().mockResolvedValue(undefined) },
        createMediaStreamSource: vi.fn().mockReturnValue({
          connect: vi.fn(),
          disconnect: sourceDisconnect,
        }),
      } as unknown as AudioContext

      Object.defineProperty(navigator, 'mediaDevices', {
        value: {
          getUserMedia: vi.fn().mockResolvedValue({
            getTracks: () => [{ stop: trackStop, onended: null }],
            getAudioTracks: () => [{ label: 'Mic', stop: trackStop, onended: null }],
          }),
        },
        configurable: true,
      })
      vi.stubGlobal(
        'AudioWorkletNode',
        class FailingWorkletNode {
          constructor() {
            throw new Error('Worklet processor failed to instantiate')
          }
        },
      )

      const controller2 = new GeminiLiveSessionController()
      await expect(controller2.runPreflightMic(ctx2)).rejects.toThrow(
        'Worklet processor failed to instantiate',
      )
      expect(trackStop).toHaveBeenCalledTimes(1)
      expect(sourceDisconnect).toHaveBeenCalledTimes(1)
      expect(closeCtx2).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      if (origMediaDevices) {
        Object.defineProperty(navigator, 'mediaDevices', origMediaDevices)
      }
      if (origSecure) {
        Object.defineProperty(window, 'isSecureContext', origSecure)
      }
    }
  })
})
