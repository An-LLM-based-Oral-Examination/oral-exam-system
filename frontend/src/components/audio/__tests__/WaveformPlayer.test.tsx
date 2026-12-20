import { StrictMode } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WaveformPlayer } from '../WaveformPlayer'
import { officialExamService } from '@/services/officialExam.service'

vi.mock('@/services/officialExam.service', () => ({
  officialExamService: {
    getAudioPlaybackUrl: vi.fn(),
    getAudioStream: vi.fn(),
  },
}))

describe('WaveformPlayer presigned R2 audio URL refresh', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
  })

  it('auto-refreshes an expired R2 presigned URL once when waveform fetch returns 403', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(new Response(new ArrayBuffer(8), { status: 200 }))
    globalThis.fetch = fetchMock

    vi.mocked(officialExamService.getAudioPlaybackUrl).mockResolvedValue({
      ticketId: 'ticket-1',
      submissionId: 'sub-1',
      downloadUrl: 'https://r2.example.com/fresh-audio.webm?sig=fresh',
      audioHashSha256: 'abc123sha256',
      expiresAt: '2099-01-01T00:15:00Z',
    })

    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/expired-audio.webm?sig=expired"
        hashSha256="abc123sha256"
        studentCode="SE170001"
        seatNumber={3}
        ticketId="ticket-1"
        submissionId="sub-1"
      />,
    )

    await waitFor(() =>
      expect(officialExamService.getAudioPlaybackUrl).toHaveBeenCalledWith('ticket-1', 'sub-1'),
    )
    expect(officialExamService.getAudioPlaybackUrl).toHaveBeenCalledTimes(1)

    await waitFor(() =>
      expect(container.querySelector('audio')).toHaveAttribute(
        'src',
        'https://r2.example.com/fresh-audio.webm?sig=fresh',
      ),
    )
  })

  it('refreshes the R2 presigned URL on <audio> playback error and exposes manual retry when refresh fails', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    vi.mocked(officialExamService.getAudioPlaybackUrl)
      .mockRejectedValueOnce(new Error('Mất kết nối máy chủ'))
      .mockResolvedValueOnce({
        ticketId: 'ticket-2',
        submissionId: null,
        downloadUrl: 'https://r2.example.com/recovered-audio.webm',
        audioHashSha256: null,
        expiresAt: '2099-01-01T00:15:00Z',
      })

    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/initial-audio.webm"
        hashSha256="hash-2"
        studentCode="SE170002"
        seatNumber={5}
        ticketId="ticket-2"
      />,
    )

    const audio = container.querySelector('audio')
    expect(audio).not.toBeNull()
    fireEvent.error(audio!)

    expect(await screen.findByRole('alert')).toHaveTextContent('Mất kết nối máy chủ')
    const retryButton = screen.getByRole('button', { name: 'Làm mới liên kết âm thanh' })
    fireEvent.click(retryButton)

    await waitFor(() =>
      expect(container.querySelector('audio')).toHaveAttribute(
        'src',
        'https://r2.example.com/recovered-audio.webm',
      ),
    )
    expect(officialExamService.getAudioPlaybackUrl).toHaveBeenCalledTimes(2)
  })

  it('Wave 2C: avoids duplicate fetches for broken R2 audio URL across remounts, renders Vietnamese fallback, and retries on manual click', async () => {
    const brokenUrl = 'https://r2.example.com/missing-r2-wave2c.webm'
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response(new ArrayBuffer(8), { status: 200 }))
    globalThis.fetch = fetchMock

    const firstRender = render(
      <WaveformPlayer
        audioUrl={brokenUrl}
        hashSha256="hash-missing"
        studentCode="SE170099"
        seatNumber={9}
      />,
    )

    expect(await screen.findByRole('alert')).toHaveTextContent(
      /Không thể truy cập bản ghi âm từ kho lưu trữ R2/i,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(firstRender.container.querySelector('audio')).toBeNull()

    // Unmount and remount with the exact same broken URL -> must NOT re-fetch!
    firstRender.unmount()
    const secondRender = render(
      <WaveformPlayer
        audioUrl={brokenUrl}
        hashSha256="hash-missing"
        studentCode="SE170099"
        seatNumber={9}
      />,
    )

    expect(await secondRender.findByRole('alert')).toHaveTextContent(
      /Không thể truy cập bản ghi âm từ kho lưu trữ R2/i,
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(secondRender.container.querySelector('audio')).toBeNull()

    // Manual retry clears the failed-URL cache and re-fetches cleanly
    fireEvent.click(secondRender.getByRole('button', { name: 'Thử tải lại bản ghi âm' }))
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(secondRender.container.querySelector('audio')).toHaveAttribute('src', brokenUrl),
    )
  })

  it('keeps native playback available when waveform fetch is blocked by CORS', async () => {
    const audioUrl = 'https://r2.example.com/cors-blocked.webm'
    globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'))

    const view = render(
      <WaveformPlayer audioUrl={audioUrl} studentCode="SE170099" seatNumber={9} />,
    )

    expect(await screen.findByText(/Không thể hiển thị dạng sóng lúc này/i)).toBeInTheDocument()
    expect(view.container.querySelector('audio')).toHaveAttribute('src', audioUrl)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})

describe('WaveformPlayer Smart Evidence Timeline (Phase 2)', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))
  })

  afterEach(() => {
    cleanup()
    globalThis.fetch = originalFetch
  })

  it.each([true, false])('proxies a blocked R2 waveform by ticket and exact answer (compact=%s)', async compact => {
    globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('CORS'))
    const bytes = new ArrayBuffer(40)
    vi.mocked(officialExamService.getAudioStream).mockResolvedValueOnce(bytes)
    const decode = vi.fn().mockResolvedValue({ duration: 18, getChannelData: () => new Float32Array(960) })
    vi.stubGlobal('AudioContext', class { decodeAudioData = decode; async close() {} })
    try {
      const { unmount } = render(<WaveformPlayer compact={compact} ticketId="ticket" submissionId="item"
        studentCode="TEST" seatNumber={1} audioUrl="https://bucket.r2.cloudflarestorage.com/recording.webm" />)
      await waitFor(() => expect(decode).toHaveBeenCalledWith(bytes))
      expect(officialExamService.getAudioStream).toHaveBeenCalledExactlyOnceWith('ticket', 'item', expect.any(AbortSignal))
      expect(officialExamService.getAudioPlaybackUrl).not.toHaveBeenCalled()
      const signal = vi.mocked(officialExamService.getAudioStream).mock.calls[0][2]
      unmount()
      expect(signal?.aborted).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not proxy a successful R2 download even if decoding is unavailable', async () => {
    render(<WaveformPlayer compact ticketId="ticket" studentCode="TEST" seatNumber={1}
      audioUrl="https://bucket.r2.cloudflarestorage.com/direct.webm" />)
    await screen.findByRole('slider', { name: 'Tua bản ghi âm' })
    expect(officialExamService.getAudioStream).not.toHaveBeenCalled()
  })

  it('keeps native playback if the audio proxy also fails', async () => {
    globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('CORS'))
    vi.mocked(officialExamService.getAudioStream).mockRejectedValueOnce(new Error('Unavailable'))
    render(<WaveformPlayer compact ticketId="ticket" studentCode="TEST" seatNumber={1}
      audioUrl="https://bucket.r2.cloudflarestorage.com/unavailable.webm" />)
    await screen.findByRole('slider', { name: 'Tua bản ghi âm' })
    expect(screen.getByRole('button', { name: 'Phát bản ghi âm' })).toBeEnabled()
    expect(officialExamService.getAudioStream).toHaveBeenCalledTimes(1)
  })

  it('keeps native audio playable and seekable if only waveform loading is blocked', async () => {
    globalThis.fetch = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'))
    const { container } = render(
      <WaveformPlayer compact enableKeyboardShortcuts studentCode="SE01" seatNumber={1}
        audioUrl="https://media.example.com/recording.webm" ticketId="t" />,
    )
    const audio = container.querySelector('audio')!
    Object.defineProperty(audio, 'duration', { value: 40 })
    const play = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    const slider = await screen.findByRole('slider', { name: 'Tua bản ghi âm' })
    fireEvent.loadedMetadata(audio)
    fireEvent.click(screen.getByRole('button', { name: 'Phát bản ghi âm' }))
    fireEvent.change(slider, { target: { value: '12' } })
    expect(audio.currentTime).toBe(12)
    expect(play).toHaveBeenCalledOnce()
    expect(screen.queryByText(/Không tải được/)).toBeNull()
    expect(officialExamService.getAudioPlaybackUrl).not.toHaveBeenCalled()
  })

  it('shows a single retry row only on actual playback failure and retries the same URL', async () => {
    const url = 'https://example.com/retry.webm'
    const refresh = vi.fn().mockResolvedValue(url)
    const { container } = render(
      <WaveformPlayer compact enableKeyboardShortcuts studentCode="SE02" seatNumber={2}
        audioUrl={url} onRefreshAudioUrl={refresh} />,
    )
    fireEvent.error(container.querySelector('audio')!)
    expect(await screen.findByText('Không tải được bản ghi âm.')).toBeInTheDocument()
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.queryByText('Tốc độ')).toBeNull()
    expect(screen.queryByText('Space')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Phát bản ghi âm' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    expect(await screen.findByRole('button', { name: 'Phát bản ghi âm' })).toBeInTheDocument()
    expect(container.querySelector('audio')).toHaveAttribute('src', url)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('refreshes a missing recording and loads the bundled demo from the Vite origin', async () => {
    const refresh = vi.fn().mockResolvedValue('http://localhost/demo-audit-901.mp3')
    const { container } = render(
      <WaveformPlayer compact studentCode="SE03" seatNumber={3} audioUrl={null} onRefreshAudioUrl={refresh} />,
    )
    expect(screen.getByText('Chưa có bản ghi âm.')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
    await waitFor(() => expect(container.querySelector('audio')).toHaveAttribute('src', '/demo-audit-901.mp3'))
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledWith('/demo-audit-901.mp3', expect.any(Object)))
  })

  it('uses the compact waveform instead of native controls and supports playback and seeking', async () => {
    const context = { clearRect: vi.fn(), fillRect: vi.fn(), stroke: vi.fn() }
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(context as unknown as CanvasRenderingContext2D)
    vi.stubGlobal('AudioContext', class {
      async decodeAudioData() {
        return { duration: 60, getChannelData: () => new Float32Array(960) }
      }
      async close() {}
    })
    try {
      const { container } = render(
        <WaveformPlayer compact enableKeyboardShortcuts studentCode="SE180001" seatNumber={1}
          audioUrl="https://example.com/review.webm" />,
      )
      const audio = container.querySelector('audio')!
      expect(audio.controls).toBe(false)
      const play = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
      const slider = await screen.findByRole('slider', { name: 'Tua trên sóng âm' })
      expect(context.fillRect).toHaveBeenCalled()
      expect(context.stroke).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'Phát bản ghi âm' }))
      expect(play).toHaveBeenCalled()
      fireEvent.change(slider, { target: { value: '15' } })
      expect(audio.currentTime).toBe(15)
      fireEvent.keyDown(window, { key: 'ArrowRight' })
      expect(audio.currentTime).toBe(20)
      fireEvent.click(screen.getByLabelText('Tốc độ phát bản ghi âm'))
      fireEvent.click(await screen.findByText('1.25×'))
      expect(audio.playbackRate).toBe(1.25)
    } finally {
      canvas.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  const sampleMarkers = [
    {
      startSec: 5,
      endSec: 15,
      kind: 'RUBRIC_MATCH' as const,
      label: 'Khớp tiêu chí: Clean Architecture',
      criterionId: 'crit-1',
      criterionName: 'Clean Architecture',
      severity: 'info',
      quote: 'Tầng Domain không phụ thuộc EF Core.',
    },
    {
      startSec: 16,
      endSec: 26,
      kind: 'SILENCE_GAP' as const,
      label: 'Khoảng lặng kéo dài (10s)',
      severity: 'medium',
    },
    {
      startSec: 30,
      endSec: 32,
      kind: 'ANTI_CHEAT' as const,
      label: 'Rời khỏi cửa sổ thi',
      severity: 'high',
      eventType: 'WINDOW_BLUR',
    },
    {
      startSec: 35,
      endSec: 42,
      kind: 'SUSPICIOUS' as const,
      label: 'Độ tin cậy nhận dạng thấp (55%)',
      severity: 'medium',
      quote: 'Đoạn nói nhỏ không rõ.',
    },
  ]

  it('renders markers, supports 2.0x speed, and prioritizes ANTI_CHEAT then SUSPICIOUS/SILENCE on next-anomaly jump', () => {
    const onMarkerSelect = vi.fn()
    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/timeline-audio.webm"
        studentCode="SE180001"
        seatNumber={1}
        timelineMarkers={sampleMarkers}
        onMarkerSelect={onMarkerSelect}
      />,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    expect(audio).not.toBeNull()
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    // 2.0x speed option
    const speedSelect = screen.getByLabelText('Tốc độ phát bản ghi âm') as HTMLSelectElement
    fireEvent.change(speedSelect, { target: { value: '2' } })
    expect(audio.playbackRate).toBe(2)

    // Legend counters
    expect(screen.getByText('Khớp Rubric (1)')).toBeInTheDocument()
    expect(screen.getByText('Khoảng lặng / AI nghi ngờ (2)')).toBeInTheDocument()
    expect(screen.getByText('Chống gian lận (1)')).toBeInTheDocument()

    // Jump anomaly #1 -> ANTI_CHEAT (30s)
    const nextAnomalyBtn = screen.getByRole('button', { name: /Mốc bất thường tiếp theo \(3\)/i })
    fireEvent.click(nextAnomalyBtn)
    expect(onMarkerSelect).toHaveBeenLastCalledWith(sampleMarkers[2], 2)
    expect(audio.currentTime).toBe(30)
    expect(playSpy).toHaveBeenCalled()
    expect(screen.getByTestId('active-timeline-marker-detail')).toHaveTextContent(
      'Rời khỏi cửa sổ thi',
    )

    // Jump anomaly #2 -> SUSPICIOUS (35s)
    fireEvent.click(nextAnomalyBtn)
    expect(onMarkerSelect).toHaveBeenLastCalledWith(sampleMarkers[3], 3)
    expect(audio.currentTime).toBe(35)

    // Jump anomaly #3 -> SILENCE_GAP (16s)
    fireEvent.click(nextAnomalyBtn)
    expect(onMarkerSelect).toHaveBeenLastCalledWith(sampleMarkers[1], 1)
    expect(audio.currentTime).toBe(16)
  })

  it('handles Space and Left/Right shortcuts while strictly ignoring focused inputs, textareas, selects, and contentEditable', () => {
    const { container } = render(
      <div>
        <input aria-label="Ô điểm" />
        <textarea aria-label="Ô lý do" />
        <select aria-label="Ô chọn ngoài">
          <option value="a">A</option>
        </select>
        <div role="textbox" contentEditable suppressContentEditableWarning aria-label="Vùng soạn thảo">
          Editable
        </div>
        <WaveformPlayer
          audioUrl="https://r2.example.com/shortcuts-audio.webm"
          studentCode="SE180002"
          seatNumber={2}
          timelineMarkers={sampleMarkers}
          enableKeyboardShortcuts
        />
      </div>,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    let paused = true
    Object.defineProperty(audio, 'paused', {
      configurable: true,
      get: () => paused,
    })
    const playSpy = vi.spyOn(audio, 'play').mockImplementation(async () => {
      paused = false
    })
    const pauseSpy = vi.spyOn(audio, 'pause').mockImplementation(() => {
      paused = true
    })
    fireEvent.loadedMetadata(audio)

    // Outside editable controls -> Space plays, Space pauses, ArrowRight +5s, ArrowLeft -5s
    fireEvent.keyDown(window, { key: ' ', code: 'Space' })
    expect(playSpy).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(window, { key: ' ', code: 'Space' })
    expect(pauseSpy).toHaveBeenCalledTimes(1)

    audio.currentTime = 12
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(audio.currentTime).toBe(17)
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(audio.currentTime).toBe(12)

    // Inside editable targets -> shortcuts must NOT hijack
    for (const el of [
      screen.getByLabelText('Ô điểm'),
      screen.getByLabelText('Ô lý do'),
      screen.getByLabelText('Ô chọn ngoài'),
      screen.getByLabelText('Vùng soạn thảo'),
    ]) {
      el.focus()
      fireEvent.keyDown(el, { key: ' ', code: 'Space' })
      fireEvent.keyDown(el, { key: 'ArrowRight' })
      fireEvent.keyDown(el, { key: 'ArrowLeft' })
    }

    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(pauseSpy).toHaveBeenCalledTimes(1)
    expect(audio.currentTime).toBe(12)

    // Native <audio> focus & nested child inside <button> / bare contentEditable must also be guarded
    audio.focus()
    fireEvent.keyDown(audio, { key: ' ', code: 'Space' })
    fireEvent.keyDown(audio, { key: 'ArrowRight' })
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(audio.currentTime).toBe(12)
  })

  it('guards Space/Arrow shortcuts on SVGElement targets inside buttons/contenteditable and ARIA interactive roles', () => {
    const { container } = render(
      <div>
        <button type="button" aria-label="Nút chứa SVG">
          <svg data-testid="btn-svg" viewBox="0 0 10 10" />
        </button>
        <div contentEditable suppressContentEditableWarning>
          <svg data-testid="ce-svg" viewBox="0 0 10 10" />
        </div>
        <div role="checkbox" aria-checked="false" tabIndex={0}>
          Checkbox
        </div>
        <div role="radio" aria-checked="false" tabIndex={0}>
          Radio
        </div>
        <div role="switch" aria-checked="false" tabIndex={0}>
          Switch
        </div>
        <div role="menuitem" tabIndex={0}>
          MenuItem
        </div>
        <div role="option" aria-selected="false" tabIndex={0}>
          Option
        </div>
        <WaveformPlayer
          audioUrl="https://r2.example.com/svg-aria-guard.webm"
          studentCode="SE180010"
          seatNumber={10}
          timelineMarkers={sampleMarkers}
          enableKeyboardShortcuts
        />
      </div>,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    fireEvent.keyDown(screen.getByTestId('btn-svg'), { key: ' ', code: 'Space' })
    fireEvent.keyDown(screen.getByTestId('ce-svg'), { key: ' ', code: 'Space' })
    fireEvent.keyDown(screen.getByTestId('ce-svg'), { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('checkbox'), { key: ' ', code: 'Space' })
    fireEvent.keyDown(screen.getByRole('radio'), { key: ' ', code: 'Space' })
    fireEvent.keyDown(screen.getByRole('switch'), { key: ' ', code: 'Space' })
    fireEvent.keyDown(screen.getByRole('menuitem'), { key: ' ', code: 'Space' })
    fireEvent.keyDown(screen.getByRole('option', { name: 'Option' }), { key: ' ', code: 'Space' })

    expect(playSpy).not.toHaveBeenCalled()
    expect(audio.currentTime).toBe(0)
  })

  it('clears pendingResumeTimeRef when WebM duration is Infinity and readyState >= 1, and resets anomaly cursor on marker/source change', () => {
    const onMarkerSelect = vi.fn()
    const markersV1 = [sampleMarkers[2], sampleMarkers[3]]
    const markersV2 = [sampleMarkers[1], sampleMarkers[2]]

    const { container, rerender } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/webm-infinity.webm"
        studentCode="SE180011"
        seatNumber={11}
        timelineMarkers={markersV1}
        onMarkerSelect={onMarkerSelect}
      />,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: Number.POSITIVE_INFINITY })
    Object.defineProperty(audio, 'readyState', { configurable: true, value: 1 })
    vi.spyOn(audio, 'play').mockResolvedValue(undefined)

    // Jump to anomaly #1 -> sets currentTime = 30; since readyState >= 1, pendingResumeTimeRef must be cleared
    const nextBtn = screen.getByRole('button', { name: /Mốc bất thường tiếp theo \(2\)/i })
    fireEvent.click(nextBtn)
    expect(audio.currentTime).toBe(30)

    // User seeks manually to 12s, then a late loadedmetadata fires -> must NOT reset currentTime back to 30
    audio.currentTime = 12
    fireEvent.loadedMetadata(audio)
    expect(audio.currentTime).toBe(12)

    // Changing timelineMarkers resets anomalyCursorRef to -1 so next click restarts at highest-priority anomaly (index 1 -> ANTI_CHEAT at 30s)
    rerender(
      <WaveformPlayer
        audioUrl="https://r2.example.com/webm-infinity.webm"
        studentCode="SE180011"
        seatNumber={11}
        timelineMarkers={markersV2}
        selectedMarkerIndex={null}
        onMarkerSelect={onMarkerSelect}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Mốc bất thường tiếp theo \(2\)/i }))
    expect(onMarkerSelect).toHaveBeenLastCalledWith(markersV2[1], 1)
  })

  it('hits timeline markers on canvas click with visual minimum width and deterministic priority/span tie-breaking', () => {
    const overlapMarkers = [
      {
        startSec: 10,
        endSec: 30,
        kind: 'RUBRIC_MATCH' as const,
        label: 'Tiêu chí rộng',
        criterionId: 'c-wide',
        criterionName: 'Rộng',
        severity: 'info',
      },
      {
        startSec: 14,
        endSec: 20,
        kind: 'SILENCE_GAP' as const,
        label: 'Khoảng lặng hẹp',
        severity: 'medium',
      },
      {
        startSec: 15,
        endSec: 15,
        kind: 'ANTI_CHEAT' as const,
        label: 'Chuyển tab tức thời',
        severity: 'high',
        eventType: 'TAB_SWITCH',
      },
    ]

    const onMarkerSelect = vi.fn()
    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/canvas-hit.webm"
        studentCode="SE180012"
        seatNumber={12}
        timelineMarkers={overlapMarkers}
        onMarkerSelect={onMarkerSelect}
      />,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 100 })
    const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    const canvas = screen.getByRole('img', { name: 'Dạng sóng của bản ghi âm' })
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 1000,
      bottom: 64,
      width: 1000,
      height: 64,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })

    // Click at 15.5% (15.5s): within zero-span ANTI_CHEAT expanded by 1.2% (15..16.2) -> selects ANTI_CHEAT without autoplay
    fireEvent.click(canvas, { clientX: 155, clientY: 20 })
    expect(onMarkerSelect).toHaveBeenLastCalledWith(overlapMarkers[2], 2)
    expect(audio.currentTime).toBe(15)
    expect(playSpy).not.toHaveBeenCalled()

    // Click at 18% (18s): overlaps RUBRIC_MATCH (10..30) and SILENCE_GAP (14..20) -> SILENCE_GAP wins by priority
    fireEvent.click(canvas, { clientX: 180, clientY: 20 })
    expect(onMarkerSelect).toHaveBeenLastCalledWith(overlapMarkers[1], 1)
    expect(audio.currentTime).toBe(14)

    // Click at 50% (50s): outside all markers -> normal seek without calling onMarkerSelect
    onMarkerSelect.mockClear()
    fireEvent.click(canvas, { clientX: 500, clientY: 20 })
    expect(onMarkerSelect).not.toHaveBeenCalled()
    expect(audio.currentTime).toBe(50)
  })

  it('executes seekRequest reliably under React 19 StrictMode without dropping the seek nonce', async () => {
    const onSeekHandled = vi.fn()
    const { container, rerender } = render(
      <StrictMode>
        <WaveformPlayer
          audioUrl="https://r2.example.com/strict-seek.webm"
          studentCode="SE180003"
          seatNumber={3}
          timelineMarkers={sampleMarkers}
          seekRequest={null}
          onSeekHandled={onSeekHandled}
        />
      </StrictMode>,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    rerender(
      <StrictMode>
        <WaveformPlayer
          audioUrl="https://r2.example.com/strict-seek.webm"
          studentCode="SE180003"
          seatNumber={3}
          timelineMarkers={sampleMarkers}
          seekRequest={{ timeSec: 22, nonce: 1, autoPlay: true }}
          onSeekHandled={onSeekHandled}
        />
      </StrictMode>,
    )

    await waitFor(() => expect(audio.currentTime).toBe(22))
    expect(playSpy).toHaveBeenCalledTimes(1)
    expect(onSeekHandled).toHaveBeenCalledWith(1)
  })

  it('ignores Shift+Space, IME composition (isComposing / keyCode 229), and repeated Space keydown', () => {
    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/ime-shift-repeat.webm"
        studentCode="SE180013"
        seatNumber={13}
        timelineMarkers={sampleMarkers}
        enableKeyboardShortcuts
      />,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    const paused = true
    Object.defineProperty(audio, 'paused', {
      configurable: true,
      get: () => paused,
    })
    const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    fireEvent.keyDown(window, { key: ' ', code: 'Space', shiftKey: true })
    fireEvent.keyDown(window, { key: ' ', code: 'Space', isComposing: true })
    fireEvent.keyDown(window, { key: 'ArrowRight', isComposing: true })
    fireEvent.keyDown(window, { key: ' ', code: 'Space', keyCode: 229 })
    fireEvent.keyDown(window, { key: 'ArrowLeft', keyCode: 229 })
    fireEvent.keyDown(window, { key: ' ', code: 'Space', repeat: true })

    expect(playSpy).not.toHaveBeenCalled()
    expect(audio.currentTime).toBe(0)
  })

  it('blocks Space and Arrow shortcuts when an external modal dialog or FilterDropMenu listbox option is open', () => {
    const { container } = render(
      <div>
        <div role="dialog" aria-modal="true">
          <button type="button">Thông báo mới</button>
        </div>
        <WaveformPlayer
          audioUrl="https://r2.example.com/modal-block.webm"
          studentCode="SE180014"
          seatNumber={14}
          timelineMarkers={sampleMarkers}
          enableKeyboardShortcuts
        />
      </div>,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    const paused = true
    Object.defineProperty(audio, 'paused', {
      configurable: true,
      get: () => paused,
    })
    const playSpy = vi.spyOn(audio, 'play').mockResolvedValue(undefined)
    fireEvent.loadedMetadata(audio)

    fireEvent.keyDown(window, { key: ' ', code: 'Space' })
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    fireEvent.keyDown(window, { key: 'ArrowLeft' })

    expect(playSpy).not.toHaveBeenCalled()
    expect(audio.currentTime).toBe(0)
  })

  it('blocks ArrowLeft/ArrowRight shortcuts when focus is inside a listbox option', () => {
    const { container } = render(
      <div>
        <ul role="listbox" aria-label="Bộ lọc">
          <li>
            <button type="button" role="option" aria-selected="false">
              Môn PRN231
            </button>
          </li>
        </ul>
        <WaveformPlayer
          audioUrl="https://r2.example.com/listbox-block.webm"
          studentCode="SE180015"
          seatNumber={15}
          timelineMarkers={sampleMarkers}
          enableKeyboardShortcuts
        />
      </div>,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    Object.defineProperty(audio, 'duration', { configurable: true, value: 60 })
    fireEvent.loadedMetadata(audio)

    const optionBtn = screen.getByRole('option', { name: 'Môn PRN231' })
    optionBtn.focus()
    fireEvent.keyDown(optionBtn, { key: 'ArrowRight' })
    fireEvent.keyDown(optionBtn, { key: 'ArrowLeft' })

    expect(audio.currentTime).toBe(0)
  })

  it('falls back to authenticated /audio-stream blob when R2 presigned fetch hits CORS TypeError or 403 and revokes object URL on unmount', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
    globalThis.fetch = fetchMock

    vi.mocked(officialExamService.getAudioPlaybackUrl).mockResolvedValue({
      ticketId: 'ticket-stream-1',
      submissionId: 'sub-stream-1',
      downloadUrl: 'https://r2.example.com/still-cors-blocked.webm',
      audioHashSha256: 'sha-stream',
      expiresAt: '2099-01-01T00:15:00Z',
    })

    const mockBlob = new Blob([new Uint8Array([82, 73, 70, 70])], { type: 'audio/wav' })
    const getAudioStreamBlobMock = vi.fn().mockResolvedValue(mockBlob)
    const serviceObj = officialExamService as Record<string, unknown>
    const previousStreamFn = serviceObj.getAudioStreamBlob
    serviceObj.getAudioStreamBlob = getAudioStreamBlobMock

    const createObjectUrlSpy = vi
      .spyOn(URL, 'createObjectURL')
      .mockReturnValue('blob:http://127.0.0.1:5173/mock-audio-stream-1')
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)

    try {
      const { container, unmount } = render(
        <WaveformPlayer
          audioUrl="https://r2.example.com/initial-cors-blocked.webm"
          hashSha256="sha-stream"
          studentCode="SE180001"
          seatNumber={1}
          ticketId="ticket-stream-1"
          submissionId="sub-stream-1"
        />,
      )

      await waitFor(() =>
        expect(getAudioStreamBlobMock).toHaveBeenCalledWith(
          'ticket-stream-1',
          'sub-stream-1',
          expect.any(AbortSignal),
        ),
      )

      await waitFor(() =>
        expect(container.querySelector('audio')).toHaveAttribute(
          'src',
          'blob:http://127.0.0.1:5173/mock-audio-stream-1',
        ),
      )
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()

      unmount()
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith(
        'blob:http://127.0.0.1:5173/mock-audio-stream-1',
      )
    } finally {
      if (previousStreamFn === undefined) {
        Reflect.deleteProperty(serviceObj, 'getAudioStreamBlob')
      } else {
        serviceObj.getAudioStreamBlob = previousStreamFn
      }
      createObjectUrlSpy.mockRestore()
      revokeObjectUrlSpy.mockRestore()
    }
  })

  it('retries autoPlay and restores currentTime on loadedmetadata when seekRequest arrives before metadata loads', async () => {
    globalThis.fetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(new ArrayBuffer(8), { status: 200 }))

    const playMock = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error('Not ready yet'))
      .mockResolvedValueOnce(undefined)

    const { container } = render(
      <WaveformPlayer
        audioUrl="https://r2.example.com/pre-metadata-seek.webm"
        studentCode="SE180010"
        seatNumber={2}
        seekRequest={{ timeSec: 4.5, nonce: 1, autoPlay: true }}
      />,
    )

    const audio = container.querySelector('audio') as HTMLAudioElement
    expect(audio).not.toBeNull()
    Object.defineProperty(audio, 'play', { configurable: true, value: playMock })
    Object.defineProperty(audio, 'duration', { configurable: true, value: Number.NaN })
    Object.defineProperty(audio, 'readyState', { configurable: true, value: 0 })
    Object.defineProperty(audio, 'paused', { configurable: true, value: true })

    await waitFor(() => expect(playMock).toHaveBeenCalledTimes(1))

    Object.defineProperty(audio, 'duration', { configurable: true, value: 30 })
    Object.defineProperty(audio, 'readyState', { configurable: true, value: 4 })
    fireEvent.loadedMetadata(audio)

    expect(audio.currentTime).toBeCloseTo(4.5, 2)
    await waitFor(() => expect(playMock).toHaveBeenCalledTimes(2))
  })
})
