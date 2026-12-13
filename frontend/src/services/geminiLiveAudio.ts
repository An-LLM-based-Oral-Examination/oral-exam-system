import {
  GoogleGenAI,
  Modality,
  type LiveConnectParameters,
  type LiveServerMessage,
  type Session,
} from '@google/genai'
import type {
  LivePracticePersona,
  LivePracticeTurn,
} from '@/types/practice.types'
export {
  getDefaultPersonaForCourse,
  getLivePersonaLabel,
  getLiveTerminationReasonLabel,
} from '@/utils/livePracticeStorage'

export const LIVE_INPUT_SAMPLE_RATE = 16000
export const LIVE_OUTPUT_SAMPLE_RATE = 24000
export const DEFAULT_WORKLET_MODULE_URL = '/worklets/pcm-capture-processor.js'
export const GUARD_TOOL_NAME = 'report_interview_guard_event'
export const NUDGE_RATE_LIMIT_MS = 10_000
export const LANGUAGE_DRIFT_CORRECTION_COOLDOWN_MS = 8_000

const UNEXPECTED_FOREIGN_SCRIPT_REGEX =
  /\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Han}|\p{Script=Hangul}|\p{Script=Cyrillic}|\p{Script=Arabic}|\p{Script=Thai}|\p{Script=Devanagari}/gu

/**
 * Phát hiện ký tự chữ viết ngoại ngữ ngoài phạm vi Tiếng Việt / Tiếng Anh (Nhật, Trung, Hàn, Nga, Ả Rập, Thái, Ấn Độ)
 * để chặn ngay trường hợp mô hình native-audio vô tình trượt ngôn ngữ khi gặp nhiễu micro.
 */
export function containsUnexpectedForeignScript(text: string): boolean {
  if (!text) return false
  const matches = text.match(UNEXPECTED_FOREIGN_SCRIPT_REGEX)
  return Boolean(matches && matches.length >= 2)
}

export type GuardEventType = 'OFF_TOPIC_WARNING' | 'PROMPT_INJECTION' | 'INTERVIEW_COMPLETE'

export interface GuardToolEvent {
  callId: string
  eventType: GuardEventType
  strikeCount: number
  reason: string
}

export interface AudioWorkletSupportResult {
  supported: boolean
  reason?: string
}

export interface LiveSessionLike {
  sendClientContent: Session['sendClientContent']
  sendRealtimeInput: Session['sendRealtimeInput']
  sendToolResponse: Session['sendToolResponse']
  close: Session['close']
}

export interface LiveClientLike {
  live: {
    connect: (params: LiveConnectParameters) => Promise<LiveSessionLike>
  }
}

export type LiveClientFactory = (ephemeralToken: string) => LiveClientLike

export interface PreflightMicHandle {
  audioContext: AudioContext
  stream: MediaStream
  workletNode: AudioWorkletNode
  sourceNode: MediaStreamAudioSourceNode
  silentGainNode: GainNode
  deviceLabel: string
  setOnLevel: (handler: ((rms: number) => void) | null) => void
  setOnPcmChunk: (handler: ((buffer: ArrayBuffer, rms: number) => void) | null) => void
  setOnTrackEnded: (handler: (() => void) | null) => void
  setMuted: (muted: boolean) => void
  dispose: () => void
}

export interface GeminiLiveCallbacks {
  onOpen?: () => void
  onStudentPartialTranscript?: (text: string) => void
  onExaminerPartialTranscript?: (text: string) => void
  onTurnCommitted?: (turn: LivePracticeTurn) => void
  onTurnComplete?: () => void
  onInterrupted?: () => void
  onPlaybackStateChange?: (isPlaying: boolean) => void
  onGuardEvent?: (event: GuardToolEvent) => void
  onGoAway?: (timeLeft?: string) => void
  onError?: (message: string) => void
  onClose?: (event: { code?: number; reason?: string; wasIntentional: boolean }) => void
}

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext
}

export function getAudioContextConstructor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null
  return window.AudioContext ?? (window as WindowWithWebkitAudio).webkitAudioContext ?? null
}

export function validateAudioWorkletSupport(): AudioWorkletSupportResult {
  if (typeof window === 'undefined') {
    return { supported: false, reason: 'Môi trường không hỗ trợ API âm thanh trình duyệt.' }
  }
  if (window.isSecureContext === false) {
    return {
      supported: false,
      reason: 'Trợ giảng AI Live yêu cầu kết nối HTTPS hoặc localhost để mở micro và AudioWorklet.',
    }
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      supported: false,
      reason: 'Trình duyệt không hỗ trợ truy cập micro (MediaDevices API).',
    }
  }
  const AudioCtx = getAudioContextConstructor()
  if (!AudioCtx) {
    return { supported: false, reason: 'Trình duyệt không hỗ trợ Web Audio API.' }
  }
  if (typeof AudioWorkletNode === 'undefined') {
    return {
      supported: false,
      reason: 'Trình duyệt hiện tại không hỗ trợ AudioWorklet để thu âm thời gian thực.',
    }
  }
  return { supported: true }
}

export function float32ToInt16Pcm(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i += 1) {
    const sample = samples[i]
    const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff)
  }
  return out
}

export function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length))
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}

export function base64ToFloat32Pcm24k(base64: string): Float32Array {
  if (!base64) return new Float32Array(0)
  const binary = atob(base64)
  const byteLength = binary.length - (binary.length % 2)
  const bytes = new Uint8Array(byteLength)
  for (let i = 0; i < byteLength; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  const view = new DataView(bytes.buffer)
  const sampleCount = byteLength / 2
  const samples = new Float32Array(sampleCount)
  for (let i = 0; i < sampleCount; i += 1) {
    const int16 = view.getInt16(i * 2, true)
    samples[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff
  }
  return samples
}

/**
 * Gom mảnh phụ đề input/output transcription từ Gemini Live.
 * Xử lý cả trường hợp mảnh tăng dần (incremental delta) lẫn trường hợp gửi đè tiền tố tích lũy.
 */
export function mergeTranscriptFragment(existing: string, fragment: string): string {
  if (!fragment) return existing
  if (!existing) return fragment.trimStart()

  const trimmedExisting = existing.trimEnd()
  const trimmedFragment = fragment.trim()
  if (!trimmedFragment) return existing

  if (trimmedFragment.startsWith(trimmedExisting)) {
    return trimmedFragment
  }

  const startsWithSpaceOrPunctuation = /^[\s.,!?;:)\]}]/.test(fragment)
  const endsWithSpaceOrOpenBracket = /[\s([{]$/.test(existing)
  if (startsWithSpaceOrPunctuation || endsWithSpaceOrOpenBracket) {
    return `${existing}${fragment}`
  }

  return `${trimmedExisting} ${trimmedFragment}`
}

/**
 * Hợp nhất các lượt nói liền kề cùng vai trò, loại bỏ lượt rỗng và khóa cứng trần 200 lượt / 40.000 ký tự
 * trước khi gửi lên POST /api/v1/practice/live-sessions/{sessionId}/complete.
 */
export function coalesceTurns(
  turns: LivePracticeTurn[],
  maxTurns = 200,
  maxTotalChars = 40_000,
): LivePracticeTurn[] {
  const merged: LivePracticeTurn[] = []

  for (const turn of turns) {
    const cleanText = turn.text.replace(/\s+/g, ' ').trim()
    if (!cleanText) continue
    const timestampMs =
      typeof turn.timestampMs === 'number' && Number.isFinite(turn.timestampMs)
        ? Math.max(0, Math.round(turn.timestampMs))
        : 0

    const prev = merged[merged.length - 1]
    if (prev && prev.role === turn.role) {
      prev.text = mergeTranscriptFragment(prev.text, cleanText).replace(/\s+/g, ' ').trim()
    } else {
      merged.push({
        role: turn.role,
        text: cleanText,
        timestampMs,
      })
    }
  }

  let bounded = merged
  if (bounded.length > maxTurns) {
    // Giữ câu mở đầu đầu tiên + (maxTurns - 1) lượt mới nhất
    bounded = [bounded[0], ...bounded.slice(bounded.length - (maxTurns - 1))]
  }

  let totalChars = bounded.reduce((sum, item) => sum + item.text.length, 0)
  while (totalChars > maxTotalChars && bounded.length > 1) {
    // Ưu tiên bỏ lượt cũ thứ 2 (giữ câu mở đầu ở index 0 và phần hội thoại gần nhất)
    const removeIdx = bounded.length > 2 ? 1 : 0
    totalChars -= bounded[removeIdx].text.length
    bounded.splice(removeIdx, 1)
  }

  if (bounded.length === 1 && bounded[0].text.length > maxTotalChars) {
    bounded[0] = {
      ...bounded[0],
      text: bounded[0].text.slice(0, maxTotalChars),
    }
  }

  return bounded
}

export function parseGuardToolCall(call: {
  id?: string
  name?: string
  args?: Record<string, unknown>
}): GuardToolEvent | null {
  if (!call || call.name !== GUARD_TOOL_NAME) return null
  const args = call.args ?? {}
  const rawEventType = typeof args.eventType === 'string' ? args.eventType.trim().toUpperCase() : ''
  if (
    rawEventType !== 'OFF_TOPIC_WARNING' &&
    rawEventType !== 'PROMPT_INJECTION' &&
    rawEventType !== 'INTERVIEW_COMPLETE'
  ) {
    return null
  }
  const rawStrike = args.strikeCount
  const strikeCount =
    typeof rawStrike === 'number' && Number.isFinite(rawStrike)
      ? Math.max(0, Math.min(10, Math.round(rawStrike)))
      : 1
  const reason =
    typeof args.reason === 'string' && args.reason.trim()
      ? args.reason.trim()
      : rawEventType === 'PROMPT_INJECTION'
        ? 'Phát hiện yêu cầu không hợp lệ trong buổi trò chuyện.'
        : rawEventType === 'OFF_TOPIC_WARNING'
          ? 'Nội dung trao đổi đang lệch khỏi phạm vi môn học.'
          : 'Trợ giảng AI đã hoàn tất buổi trao đổi.'

  return {
    callId: typeof call.id === 'string' && call.id.trim() ? call.id : `${GUARD_TOOL_NAME}-${Date.now()}`,
    eventType: rawEventType,
    strikeCount,
    reason,
  }
}

/**
 * Bộ phát PCM 24kHz liên tục không ngắt quãng (gapless) kèm clearQueue tức thì khi barge-in.
 */
export class PcmAudioPlayer {
  private readonly audioContext: AudioContext
  private readonly activeSources = new Set<AudioBufferSourceNode>()
  private readonly onPlaybackStateChange?: (isPlaying: boolean) => void
  private nextStartTime = 0
  private playing = false

  constructor(audioContext: AudioContext, onPlaybackStateChange?: (isPlaying: boolean) => void) {
    this.audioContext = audioContext
    this.onPlaybackStateChange = onPlaybackStateChange
  }

  get isPlaying(): boolean {
    return this.playing
  }

  private setPlaying(next: boolean): void {
    if (this.playing === next) return
    this.playing = next
    this.onPlaybackStateChange?.(next)
  }

  enqueuePcm24k(samples: Float32Array): void {
    if (samples.length === 0) return
    if (this.audioContext.state === 'suspended') {
      void this.audioContext.resume().catch(() => undefined)
    }

    const buffer = this.audioContext.createBuffer(1, samples.length, LIVE_OUTPUT_SAMPLE_RATE)
    buffer.copyToChannel(new Float32Array(samples), 0)

    const source = this.audioContext.createBufferSource()
    source.buffer = buffer
    source.connect(this.audioContext.destination)

    const now = this.audioContext.currentTime
    const startAt = Math.max(now + 0.015, this.nextStartTime)
    this.nextStartTime = startAt + buffer.duration

    this.activeSources.add(source)
    this.setPlaying(true)

    source.onended = () => {
      source.disconnect()
      this.activeSources.delete(source)
      if (this.activeSources.size === 0) {
        this.nextStartTime = 0
        this.setPlaying(false)
      }
    }

    source.start(startAt)
  }

  clearQueue(): void {
    for (const source of this.activeSources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // Source có thể đã dừng trước đó.
      }
      try {
        source.disconnect()
      } catch {
        // Bỏ qua lỗi disconnect node đã ngắt.
      }
    }
    this.activeSources.clear()
    this.nextStartTime = 0
    this.setPlaying(false)
  }

  dispose(): void {
    this.clearQueue()
  }
}

function defaultLiveClientFactory(ephemeralToken: string): LiveClientLike {
  // Chuẩn Gemini 3.8 Live 2026: Ephemeral token kết nối qua v1beta, không gửi systemInstruction/tools từ client.
  const ai = new GoogleGenAI({
    httpOptions: { apiVersion: 'v1beta' },
    apiKey: ephemeralToken,
  })
  return {
    live: {
      connect: (params: LiveConnectParameters) => ai.live.connect(params),
    },
  }
}

export class GeminiLiveSessionController {
  private readonly createClient: LiveClientFactory
  private readonly now: () => number
  private readonly workletModuleUrl: string

  private preflight: PreflightMicHandle | null = null
  private player: PcmAudioPlayer | null = null
  private session: LiveSessionLike | null = null
  private callbacks: GeminiLiveCallbacks = {}
  private pushToTalkMode = false
  private pushToTalkTalking = false
  private intentionalClose = false
  private disposed = false
  private sessionStartMs = 0
  private lastNudgeMs = 0
  private isEnglishSession = false
  private lastLanguageDriftCorrectionMs = -Infinity
  private suppressCurrentDriftedTurn = false
  private currentStudentDraft = ''
  private currentExaminerDraft = ''

  constructor(options?: {
    createClient?: LiveClientFactory
    now?: () => number
    workletModuleUrl?: string
  }) {
    this.createClient = options?.createClient ?? defaultLiveClientFactory
    this.now = options?.now ?? (() => Date.now())
    this.workletModuleUrl = options?.workletModuleUrl ?? DEFAULT_WORKLET_MODULE_URL
  }

  async runPreflightMic(existingContext?: AudioContext): Promise<PreflightMicHandle> {
    const support = validateAudioWorkletSupport()
    if (!support.supported) {
      throw new Error(support.reason ?? 'Trình duyệt không hỗ trợ thu âm thời gian thực.')
    }

    const AudioCtx = getAudioContextConstructor()
    if (!AudioCtx) {
      throw new Error('Trình duyệt không hỗ trợ Web Audio API.')
    }

    const audioContext = existingContext ?? new AudioCtx()
    let stream: MediaStream | null = null
    let sourceNode: MediaStreamAudioSourceNode | null = null
    let workletNode: AudioWorkletNode | null = null
    let silentGainNode: GainNode | null = null

    try {
      if (audioContext.state === 'suspended') {
        await audioContext.resume()
      }

      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      })

      if (this.disposed) {
        throw new Error('Phiên đã bị hủy trong lúc kiểm tra micro.')
      }

      try {
        await audioContext.audioWorklet.addModule(this.workletModuleUrl)
      } catch {
        throw new Error(
          'Không tải được bộ xử lý âm thanh AudioWorklet. Vui lòng tải lại trang hoặc chuyển về luyện tập từng câu.',
        )
      }

      sourceNode = audioContext.createMediaStreamSource(stream)
      workletNode = new AudioWorkletNode(audioContext, 'pcm-capture-processor')
      silentGainNode = audioContext.createGain()
      silentGainNode.gain.value = 0

      sourceNode.connect(workletNode)
      workletNode.connect(silentGainNode)
      silentGainNode.connect(audioContext.destination)
    } catch (error) {
      for (const node of [sourceNode, workletNode, silentGainNode]) {
        try {
          node?.disconnect()
        } catch {
          // Bỏ qua lỗi disconnect khi node chưa kịp kết nối.
        }
      }
      if (stream) {
        for (const track of stream.getTracks()) {
          track.onended = null
          track.stop()
        }
      }
      if (audioContext.state !== 'closed') {
        void audioContext.close().catch(() => undefined)
      }
      throw error
    }

    const activeStream = stream
    const activeSourceNode = sourceNode
    const activeWorkletNode = workletNode
    const activeSilentGainNode = silentGainNode

    let levelHandler: ((rms: number) => void) | null = null
    let pcmChunkHandler: ((buffer: ArrayBuffer, rms: number) => void) | null = null
    let trackEndedHandler: (() => void) | null = null
    let handleDisposed = false

    activeWorkletNode.port.onmessage = (event: MessageEvent) => {
      const payload = event.data as
        | { type: 'pcm-chunk'; buffer: ArrayBuffer; rms: number }
        | { type: 'level'; rms: number }
        | null
      if (!payload) return
      if (payload.type === 'level') {
        levelHandler?.(payload.rms)
        return
      }
      if (payload.type === 'pcm-chunk') {
        levelHandler?.(payload.rms)
        pcmChunkHandler?.(payload.buffer, payload.rms)
      }
    }

    const tracks = activeStream.getAudioTracks()
    for (const track of tracks) {
      track.onended = () => {
        if (!handleDisposed) {
          trackEndedHandler?.()
        }
      }
    }

    const handle: PreflightMicHandle = {
      audioContext,
      stream: activeStream,
      workletNode: activeWorkletNode,
      sourceNode: activeSourceNode,
      silentGainNode: activeSilentGainNode,
      deviceLabel: tracks[0]?.label || 'Microphone mặc định',
      setOnLevel: (handler) => {
        levelHandler = handler
      },
      setOnPcmChunk: (handler) => {
        pcmChunkHandler = handler
      },
      setOnTrackEnded: (handler) => {
        trackEndedHandler = handler
      },
      setMuted: (muted) => {
        if (!handleDisposed) {
          activeWorkletNode.port.postMessage({ type: 'set-muted', muted })
        }
      },
      dispose: () => {
        if (handleDisposed) return
        handleDisposed = true
        levelHandler = null
        pcmChunkHandler = null
        trackEndedHandler = null
        activeWorkletNode.port.onmessage = null
        for (const track of activeStream.getTracks()) {
          track.onended = null
          track.stop()
        }
        try {
          activeSourceNode.disconnect()
          activeWorkletNode.disconnect()
          activeSilentGainNode.disconnect()
        } catch {
          // Bỏ qua lỗi disconnect khi node đã ngắt.
        }
        if (audioContext.state !== 'closed') {
          void audioContext.close().catch(() => undefined)
        }
      },
    }

    return handle
  }

  async connect(params: {
    ephemeralToken: string
    model: string
    preflight: PreflightMicHandle
    openingPrompt: string
    isEnglishCourse?: boolean
    persona?: LivePracticePersona | null
    callbacks: GeminiLiveCallbacks
  }): Promise<void> {
    if (this.disposed) {
      throw new Error('Controller đã đóng, không thể kết nối.')
    }

    this.preflight = params.preflight
    this.callbacks = params.callbacks
    this.intentionalClose = false
    this.isEnglishSession = Boolean(params.isEnglishCourse ?? params.persona === 'ent_examiner')
    this.lastLanguageDriftCorrectionMs = -Infinity
    this.suppressCurrentDriftedTurn = false
    this.currentStudentDraft = ''
    this.currentExaminerDraft = ''
    this.sessionStartMs = this.now()
    this.player = new PcmAudioPlayer(params.preflight.audioContext, (playing) => {
      this.callbacks.onPlaybackStateChange?.(playing)
    })

    const client = this.createClient(params.ephemeralToken)
    const modelName = params.model?.trim() || 'gemini-3.8-live'

    let openedNotified = false

    const handleOpen = () => {
      if (this.disposed || openedNotified) return
      openedNotified = true
      this.callbacks.onOpen?.()
    }

    const liveSession = await client.live.connect({
      model: modelName,
      // Chỉ gửi responseModalities AUDIO — systemInstruction, tools và transcription đã được BE khóa cứng trong Ephemeral Token.
      config: {
        responseModalities: [Modality.AUDIO],
      },
      callbacks: {
        onopen: () => {
          handleOpen()
        },
        onmessage: (message: LiveServerMessage) => {
          this.handleServerMessage(message)
        },
        onerror: (errorEvent: ErrorEvent) => {
          if (this.disposed || this.intentionalClose) return
          const msg = errorEvent?.message || 'Kết nối WebSocket tới Gemini Live gặp lỗi.'
          this.callbacks.onError?.(msg)
        },
        onclose: (closeEvent: CloseEvent) => {
          this.flushPendingTranscripts()
          this.player?.clearQueue()
          const wasIntentional = this.intentionalClose || this.disposed
          this.session = null
          this.callbacks.onClose?.({
            code: closeEvent?.code,
            reason: closeEvent?.reason,
            wasIntentional,
          })
        },
      },
    })

    if (this.disposed) {
      this.intentionalClose = true
      liveSession.close()
      return
    }

    this.session = liveSession
    handleOpen()

    // Gắn luồng PCM 16kHz từ AudioWorklet -> sendRealtimeInput({ audio })
    this.preflight.setMuted(this.pushToTalkMode && !this.pushToTalkTalking)
    this.preflight.setOnPcmChunk((buffer) => {
      if (this.disposed || !this.session) return
      if (this.pushToTalkMode && !this.pushToTalkTalking) return
      const pcm = new Int16Array(buffer)
      if (pcm.length === 0) return
      try {
        this.session.sendRealtimeInput({
          audio: {
            data: int16ToBase64(pcm),
            mimeType: 'audio/pcm;rate=16000',
          },
        })
      } catch {
        // Socket có thể đang đóng; onclose sẽ xử lý trạng thái.
      }
    })

    // Kích hoạt Trợ giảng AI chào mở đầu và hỏi chủ đề ôn tập theo môn học
    liveSession.sendClientContent({
      turns: [{ role: 'user', parts: [{ text: params.openingPrompt }] }],
      turnComplete: true,
    })
  }

  private elapsedMs(): number {
    return Math.max(0, this.now() - this.sessionStartMs)
  }

  private commitStudentDraft(): void {
    const clean = this.currentStudentDraft.trim()
    this.currentStudentDraft = ''
    this.callbacks.onStudentPartialTranscript?.('')
    if (!clean) return
    this.callbacks.onTurnCommitted?.({
      role: 'student',
      text: clean,
      timestampMs: this.elapsedMs(),
    })
  }

  private commitExaminerDraft(): void {
    const clean = this.currentExaminerDraft.trim()
    this.currentExaminerDraft = ''
    this.callbacks.onExaminerPartialTranscript?.('')
    if (!clean) return
    this.callbacks.onTurnCommitted?.({
      role: 'examiner',
      text: clean,
      timestampMs: this.elapsedMs(),
    })
  }

  flushPendingTranscripts(): void {
    this.commitStudentDraft()
    this.commitExaminerDraft()
  }

  private handleServerMessage(message: LiveServerMessage): void {
    if (this.disposed) return

    const content = message.serverContent
    if (content) {
      // 1. Barge-in: xóa hàng đợi phát âm ngay lập tức khi có tín hiệu interrupted
      const wasInterrupted = Boolean(content.interrupted)
      if (wasInterrupted) {
        this.suppressCurrentDriftedTurn = false
        this.player?.clearQueue()
        this.commitExaminerDraft()
        this.callbacks.onInterrupted?.()
      }

      // 2. Duyệt toàn bộ parts[] trong modelTurn để không bỏ sót bất kỳ chunk âm thanh nào
      const parts = content.modelTurn?.parts
      if (!wasInterrupted && Array.isArray(parts) && !this.suppressCurrentDriftedTurn) {
        for (const part of parts) {
          const inlineData = part.inlineData
          if (
            inlineData?.data &&
            typeof inlineData.mimeType === 'string' &&
            inlineData.mimeType.toLowerCase().startsWith('audio/pcm')
          ) {
            const samples = base64ToFloat32Pcm24k(inlineData.data)
            this.player?.enqueuePcm24k(samples)
          }
        }
      }

      // 3. Phụ đề giọng sinh viên (inputTranscription + interimInputTranscription)
      const inputText = content.inputTranscription?.text
      if (typeof inputText === 'string' && inputText.trim()) {
        this.suppressCurrentDriftedTurn = false
        if (this.currentExaminerDraft.trim()) {
          this.commitExaminerDraft()
        }
        this.currentStudentDraft = mergeTranscriptFragment(this.currentStudentDraft, inputText)
        this.callbacks.onStudentPartialTranscript?.(this.currentStudentDraft)
      } else if (
        typeof content.interimInputTranscription?.text === 'string' &&
        content.interimInputTranscription.text.trim()
      ) {
        const preview = mergeTranscriptFragment(
          this.currentStudentDraft,
          content.interimInputTranscription.text,
        )
        this.callbacks.onStudentPartialTranscript?.(preview)
      }

      // 4. Phụ đề giọng trợ giảng (outputTranscription) + chốt chặn trượt ngôn ngữ ngoài Việt/Anh
      const outputText = content.outputTranscription?.text
      if (!wasInterrupted && typeof outputText === 'string' && outputText.trim()) {
        if (this.currentStudentDraft.trim()) {
          this.commitStudentDraft()
        }
        const candidateDraft = this.suppressCurrentDriftedTurn
          ? outputText
          : mergeTranscriptFragment(this.currentExaminerDraft, outputText)
        if (this.suppressCurrentDriftedTurn || containsUnexpectedForeignScript(candidateDraft)) {
          this.suppressCurrentDriftedTurn = true
          this.player?.clearQueue()
          this.currentExaminerDraft = ''
          this.callbacks.onExaminerPartialTranscript?.('')
          const nowMs = this.now()
          if (
            this.session &&
            nowMs - this.lastLanguageDriftCorrectionMs >= LANGUAGE_DRIFT_CORRECTION_COOLDOWN_MS
          ) {
            this.lastLanguageDriftCorrectionMs = nowMs
            const correctionPrompt = this.isEnglishSession
              ? 'Sorry, the audio sounded like another language just now — could you repeat that last point in English?'
              : 'Vừa rồi mình nghe hơi bị lẫn sang tiếng nước ngoài, bạn nói lại ý vừa rồi hoàn toàn bằng tiếng Việt giúp mình nhé.'
            try {
              this.session.sendRealtimeInput({ text: correctionPrompt })
            } catch {
              // Bỏ qua nếu socket đang đóng.
            }
          }
        } else {
          this.currentExaminerDraft = candidateDraft
          this.callbacks.onExaminerPartialTranscript?.(this.currentExaminerDraft)
        }
      }

      // 5. Hoàn tất sinh nội dung / hoàn tất lượt phát biểu
      if (content.generationComplete) {
        this.suppressCurrentDriftedTurn = false
      }
      if (content.turnComplete) {
        this.suppressCurrentDriftedTurn = false
        this.commitStudentDraft()
        this.commitExaminerDraft()
        this.callbacks.onTurnComplete?.()
      }
    }

    // 6. Xử lý NON_BLOCKING toolCall độc lập trong cùng callback
    const functionCalls = message.toolCall?.functionCalls
    if (Array.isArray(functionCalls) && functionCalls.length > 0) {
      for (const call of functionCalls) {
        const parsed = parseGuardToolCall({
          id: call.id,
          name: call.name,
          args: call.args,
        })
        if (call.id && call.name && this.session) {
          try {
            this.session.sendToolResponse({
              functionResponses: [
                {
                  id: call.id,
                  name: call.name,
                  response: {
                    ok: true,
                    acknowledged: true,
                    action: parsed?.eventType ?? 'ACKNOWLEDGED',
                  },
                },
              ],
            })
          } catch {
            // Bỏ qua nếu socket đã đóng ngay lúc gửi phản hồi tool.
          }
        }
        if (parsed) {
          this.callbacks.onGuardEvent?.(parsed)
        }
      }
    }

    // 7. Xử lý GoAway độc lập trong cùng callback
    if (message.goAway) {
      this.callbacks.onGoAway?.(message.goAway.timeLeft)
    }
  }

  setPushToTalkMode(enabled: boolean): void {
    this.pushToTalkMode = enabled
    this.pushToTalkTalking = false
    this.preflight?.setMuted(enabled)
  }

  setPushToTalkTalking(talking: boolean): void {
    if (!this.pushToTalkMode) return
    const wasTalking = this.pushToTalkTalking
    this.pushToTalkTalking = talking
    this.preflight?.setMuted(!talking)

    if (wasTalking && !talking && this.session) {
      try {
        this.session.sendRealtimeInput({ audioStreamEnd: true })
      } catch {
        // Socket có thể đã đóng.
      }
    }
  }

  nudgeExaminer(isEnglishOrPersona?: boolean | LivePracticePersona | null): boolean {
    if (!this.session || this.disposed) return false
    const nowMs = this.now()
    if (nowMs - this.lastNudgeMs < NUDGE_RATE_LIMIT_MS) {
      return false
    }
    this.lastNudgeMs = nowMs
    const isEnglish =
      typeof isEnglishOrPersona === 'boolean'
        ? isEnglishOrPersona
        : isEnglishOrPersona === 'ent_examiner'
    const prompt = isEnglish
      ? 'Please continue sharing or unpacking that last point a bit more.'
      : 'Bạn tiếp tục chia sẻ hoặc phân tích thêm ý vừa rồi giúp mình nhé.'
    try {
      this.session.sendRealtimeInput({ text: prompt })
      return true
    } catch {
      return false
    }
  }

  replacePreflightMic(nextPreflight: PreflightMicHandle): void {
    const previous = this.preflight
    this.preflight = nextPreflight
    if (previous && previous !== nextPreflight) {
      previous.setOnPcmChunk(null)
      previous.setOnTrackEnded(null)
      previous.dispose()
    }
    this.player?.dispose()
    this.player = new PcmAudioPlayer(nextPreflight.audioContext, (playing) => {
      this.callbacks.onPlaybackStateChange?.(playing)
    })
    nextPreflight.setMuted(this.pushToTalkMode && !this.pushToTalkTalking)
    nextPreflight.setOnPcmChunk((buffer) => {
      if (this.disposed || !this.session) return
      if (this.pushToTalkMode && !this.pushToTalkTalking) return
      const pcm = new Int16Array(buffer)
      if (pcm.length === 0) return
      try {
        this.session.sendRealtimeInput({
          audio: {
            data: int16ToBase64(pcm),
            mimeType: 'audio/pcm;rate=16000',
          },
        })
      } catch {
        // Socket có thể đang đóng.
      }
    })
  }

  closeWebSocket(): void {
    this.intentionalClose = true
    this.flushPendingTranscripts()
    this.player?.clearQueue()
    if (this.session) {
      const current = this.session
      this.session = null
      try {
        current.close()
      } catch {
        // Socket có thể đã đóng trước đó.
      }
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.closeWebSocket()
    this.player?.dispose()
    this.player = null
    this.preflight?.dispose()
    this.preflight = null
  }
}
