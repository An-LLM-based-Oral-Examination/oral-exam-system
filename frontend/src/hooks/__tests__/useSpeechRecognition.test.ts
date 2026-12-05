import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatSpeechRecognitionError, useSpeechRecognition } from '../useSpeechRecognition'

interface MockSpeechInstance {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onspeechstart: (() => void) | null
  onspeechend: (() => void) | null
  onresult: ((event: unknown) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: ReturnType<typeof vi.fn>
  stop: ReturnType<typeof vi.fn>
}

describe('useSpeechRecognition double-start guard (M2 R2)', () => {
  const originalSpeech = (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition
  const originalWebkitSpeech = (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition

  let createdInstances: MockSpeechInstance[] = []

  beforeEach(() => {
    createdInstances = []
    class MockSpeechRecognition implements MockSpeechInstance {
      lang = ''
      continuous = false
      interimResults = false
      onstart: (() => void) | null = null
      onspeechstart: (() => void) | null = null
      onspeechend: (() => void) | null = null
      onresult: ((event: unknown) => void) | null = null
      onerror: ((event: { error: string }) => void) | null = null
      onend: (() => void) | null = null
      start = vi.fn()
      stop = vi.fn()

      constructor() {
        createdInstances.push(this)
      }
    }
    ;(window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = MockSpeechRecognition
    ;(window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = undefined
  })

  afterEach(() => {
    ;(window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition = originalSpeech
    ;(window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition = originalWebkitSpeech
    vi.restoreAllMocks()
  })

  it('tracks detected speech separately from listening and ignores speech events after stopping', () => {
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => result.current.startListening())
    const [recognition] = createdInstances
    const onSpeechStart = recognition.onspeechstart
    act(() => recognition.onstart?.())
    expect(result.current.isSpeechDetected).toBe(false)

    act(() => recognition.onspeechstart?.())
    expect(result.current.isSpeechDetected).toBe(true)
    act(() => recognition.onspeechend?.())
    expect(result.current.isSpeechDetected).toBe(false)

    act(() => result.current.stopListening())
    act(() => onSpeechStart?.())
    expect(result.current.isSpeechDetected).toBe(false)
    expect(recognition.onspeechstart).toBeNull()
  })

  it('stops and detaches handlers of a pending SpeechRecognition instance before starting a new one', () => {
    const { result, unmount } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening('vi-VN')
      // Double-start trước khi onstart của instance đầu kịp chạy
      result.current.startListening('en-US')
    })

    expect(createdInstances).toHaveLength(2)
    const [firstInstance, secondInstance] = createdInstances

    expect(firstInstance.stop).toHaveBeenCalledTimes(1)
    expect(firstInstance.onstart).toBeNull()
    expect(firstInstance.onresult).toBeNull()
    expect(firstInstance.onerror).toBeNull()
    expect(firstInstance.onend).toBeNull()

    expect(secondInstance.start).toHaveBeenCalledTimes(1)
    expect(secondInstance.lang).toBe('en-US')

    // Late error/end từ instance cũ không được làm hỏng state của instance mới
    act(() => {
      secondInstance.onstart?.()
    })
    expect(result.current.isListening).toBe(true)
    expect(result.current.error).toBeNull()

    unmount()
    expect(secondInstance.stop).toHaveBeenCalledTimes(1)
  })

  it('detaches handlers and ignores queued onstart/onresult when stopListening is called while onstart is pending', () => {
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening('vi-VN')
    })

    expect(createdInstances).toHaveLength(1)
    const [pendingInstance] = createdInstances
    const queuedOnStart = pendingInstance.onstart
    const queuedOnResult = pendingInstance.onresult
    const queuedOnError = pendingInstance.onerror
    const queuedOnEnd = pendingInstance.onend

    expect(result.current.isListening).toBe(false)

    act(() => {
      result.current.stopListening()
    })

    expect(pendingInstance.stop).toHaveBeenCalledTimes(1)
    expect(pendingInstance.onstart).toBeNull()
    expect(pendingInstance.onresult).toBeNull()
    expect(pendingInstance.onerror).toBeNull()
    expect(pendingInstance.onend).toBeNull()

    // Even if browser cached handler references before stopListening(), queued events must be ignored
    act(() => {
      queuedOnStart?.()
      queuedOnResult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { 0: { transcript: 'Nội dung Q1 bị rò sang Q2' } },
        },
      })
      queuedOnError?.({ error: 'aborted' })
      queuedOnEnd?.()
    })

    expect(result.current.isListening).toBe(false)
    expect(result.current.transcript).toBe('')
    expect(result.current.getCurrentTranscript()).toBe('')
    expect(result.current.error).toBeNull()
  })

  it('detaches handlers and ignores queued onstart/onresult on unmount while onstart is pending', () => {
    const { result, unmount } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening('vi-VN')
    })

    expect(createdInstances).toHaveLength(1)
    const [pendingInstance] = createdInstances
    const queuedOnStart = pendingInstance.onstart
    const queuedOnResult = pendingInstance.onresult

    unmount()

    expect(pendingInstance.stop).toHaveBeenCalledTimes(1)
    expect(pendingInstance.onstart).toBeNull()
    expect(pendingInstance.onresult).toBeNull()
    expect(pendingInstance.onerror).toBeNull()
    expect(pendingInstance.onend).toBeNull()

    expect(() => {
      queuedOnStart?.()
      queuedOnResult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { 0: { transcript: 'Late unmount transcript' } },
        },
      })
    }).not.toThrow()
  })

  it('joins multiple SpeechRecognition result segments with a single space without gluing words together', () => {
    const { result } = renderHook(() => useSpeechRecognition())

    act(() => {
      result.current.startListening('vi-VN')
    })

    const [instance] = createdInstances
    act(() => {
      instance.onstart?.()
      instance.onresult?.({
        resultIndex: 0,
        results: {
          length: 3,
          0: { 0: { transcript: 'Dependency Injection' } },
          1: { 0: { transcript: 'giúp giảm ghép nối' } },
          2: { 0: { transcript: '  giữa các module.  ' } },
        },
      })
    })

    expect(result.current.transcript).toBe('Dependency Injection giúp giảm ghép nối giữa các module.')
    expect(result.current.getCurrentTranscript()).toBe(
      'Dependency Injection giúp giảm ghép nối giữa các module.',
    )
  })

  it('translates raw Web Speech error codes into friendly Vietnamese messages', () => {
    const errorCases: Array<{ code: string; expectedPattern: RegExp; expectedConnection?: string }> = [
      { code: 'no-speech', expectedPattern: /không nghe thấy giọng nói/i },
      { code: 'network', expectedPattern: /lỗi kết nối mạng/i },
      { code: 'aborted', expectedPattern: /đã bị hủy/i },
      { code: 'audio-capture', expectedPattern: /không thu được tín hiệu từ micro/i, expectedConnection: 'disconnected' },
      { code: 'not-allowed', expectedPattern: /chưa được cấp quyền sử dụng micro/i },
      { code: 'service-not-allowed', expectedPattern: /chặn dịch vụ nhận diện giọng nói/i },
      { code: 'bad-grammar', expectedPattern: /cấu hình nhận diện giọng nói/i },
      { code: 'language-not-supported', expectedPattern: /chưa hỗ trợ ngôn ngữ/i },
      { code: 'unknown-browser-code', expectedPattern: /không thể nhận diện giọng nói lúc này/i },
    ]

    for (const testCase of errorCases) {
      const { result, unmount } = renderHook(() => useSpeechRecognition())
      act(() => {
        result.current.startListening('vi-VN')
      })
      const instance = createdInstances[createdInstances.length - 1]
      act(() => {
        instance.onstart?.()
        instance.onerror?.({ error: testCase.code })
      })

      expect(result.current.error).not.toBe(testCase.code)
      expect(result.current.error).toMatch(testCase.expectedPattern)
      expect(formatSpeechRecognitionError(testCase.code)).toBe(result.current.error)
      if (testCase.expectedConnection) {
        expect(result.current.connectionState).toBe(testCase.expectedConnection)
      }
      unmount()
    }
  })
})
