import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { FileAudio2, LoaderCircle, RefreshCw, ShieldCheck, Volume2, VolumeX } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { officialExamService } from '@/services/officialExam.service'
import { userMessage } from '@/lib/userMessage'
import { resolvePublicAssetUrl } from '@/utils/mediaUrl'

interface WaveformPlayerProps {
  audioUrl?: string | null
  hashSha256?: string | null
  studentCode: string
  seatNumber: number
  ticketId?: string | null
  submissionId?: string | null
  onRefreshAudioUrl?: () => Promise<string | null>
}

type WaveformState = 'idle' | 'loading' | 'ready' | 'unavailable'

const BAR_COUNT = 96
const WAVEFORM_PLAY_EVENT = 'oralexam:waveform-play'
const FAILED_AUDIO_URL_TTL_MS = 30_000
const MAX_FAILED_AUDIO_URL_ENTRIES = 200
const failedAudioUrls = new Map<string, number>()

function isRecentlyFailedAudioUrl(url: string): boolean {
  const failedAt = failedAudioUrls.get(url)
  if (failedAt === undefined) return false
  if (Date.now() - failedAt >= FAILED_AUDIO_URL_TTL_MS) {
    failedAudioUrls.delete(url)
    return false
  }
  return true
}

function markAudioUrlFailed(url: string) {
  if (failedAudioUrls.size >= MAX_FAILED_AUDIO_URL_ENTRIES) {
    const oldestKey = failedAudioUrls.keys().next().value
    if (typeof oldestKey === 'string') failedAudioUrls.delete(oldestKey)
  }
  failedAudioUrls.set(url, Date.now())
}

function clearFailedAudioUrl(url?: string | null) {
  if (url) failedAudioUrls.delete(url)
}

function resolveSafeAudioUrl(raw?: string | null): string | null {
  const trimmed = raw?.trim()
  if (!trimmed || trimmed.startsWith('//')) return null
  if (/^(javascript|data|vbscript|file|ftp):/i.test(trimmed)) return null
  if (/^blob:/i.test(trimmed)) return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (!trimmed.startsWith('/')) return null
  const resolved = resolvePublicAssetUrl(trimmed)
  if (!resolved || resolved.startsWith('//')) return null
  if (/^(javascript|data|vbscript|file|ftp):/i.test(resolved)) return null
  return resolved
}

function getAudioFileName(seatNumber: number, studentCode: string) {
  return `${String(seatNumber).padStart(2, '0')}_${studentCode}.webm`
}

function extractAmplitudes(audioBuffer: AudioBuffer) {
  const channel = audioBuffer.getChannelData(0)
  const blockSize = Math.max(1, Math.floor(channel.length / BAR_COUNT))
  const amplitudes: number[] = []

  for (let index = 0; index < BAR_COUNT; index += 1) {
    const start = index * blockSize
    const end = Math.min(channel.length, start + blockSize)
    let peak = 0

    for (let sampleIndex = start; sampleIndex < end; sampleIndex += 1) {
      peak = Math.max(peak, Math.abs(channel[sampleIndex] ?? 0))
    }

    amplitudes.push(Math.max(0.06, Math.min(1, peak)))
  }

  return amplitudes
}

function drawWaveform(
  canvas: HTMLCanvasElement,
  amplitudes: number[] | null,
  progress: number,
) {
  const bounds = canvas.getBoundingClientRect()
  const pixelRatio = window.devicePixelRatio || 1
  const width = Math.max(1, Math.floor(bounds.width * pixelRatio))
  const height = Math.max(1, Math.floor(bounds.height * pixelRatio))

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width
    canvas.height = height
  }

  const context = canvas.getContext('2d')
  if (!context) return

  context.clearRect(0, 0, width, height)
  if (!amplitudes) {
    context.strokeStyle = '#b9cbe8'
    context.lineWidth = Math.max(1, pixelRatio)
    context.setLineDash([pixelRatio * 4, pixelRatio * 4])
    context.beginPath()
    context.moveTo(0, height / 2)
    context.lineTo(width, height / 2)
    context.stroke()
    context.setLineDash([])
    return
  }

  const bars = amplitudes
  const gap = Math.max(1, pixelRatio * 2)
  const barWidth = Math.max(1, (width - gap * (bars.length - 1)) / bars.length)
  const center = height / 2
  const playedBars = Math.floor(progress * bars.length)

  bars.forEach((amplitude, index) => {
    const barHeight = Math.max(pixelRatio * 3, amplitude * height * 0.82)
    const x = index * (barWidth + gap)
    const y = center - barHeight / 2
    context.fillStyle = index <= playedBars ? '#4988C4' : '#b9cbe8'
    context.beginPath()
    context.roundRect(x, y, barWidth, barHeight, barWidth / 2)
    context.fill()
  })
}

export function WaveformPlayer({
  audioUrl,
  hashSha256,
  studentCode,
  seatNumber,
  ticketId,
  submissionId,
  onRefreshAudioUrl,
}: WaveformPlayerProps) {
  const titleId = useId()
  const playerId = useId()
  const audioRef = useRef<HTMLAudioElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mountedRef = useRef(true)
  const autoRefreshAttemptedKeyRef = useRef<string | null>(null)
  const refreshInFlightRef = useRef<Promise<string | null> | null>(null)
  const pendingResumeTimeRef = useRef<number | null>(null)
  const [waveform, setWaveform] = useState<number[] | null>(null)
  const [waveformState, setWaveformState] = useState<WaveformState>('idle')
  const [progress, setProgress] = useState(0)
  const [duration, setDuration] = useState(0)
  const [decodedDuration, setDecodedDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [refreshed, setRefreshed] = useState<{
    sourceKey: string
    url: string
    hashSha256?: string | null
  } | null>(null)
  const [refreshingUrl, setRefreshingUrl] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [playbackErrorKey, setPlaybackErrorKey] = useState<string | null>(null)

  const fileName = getAudioFileName(seatNumber, studentCode)
  const sourceKey = `${ticketId ?? ''}|${submissionId ?? ''}|${audioUrl ?? ''}`
  const [audioUnreachableKey, setAudioUnreachableKey] = useState<string | null>(() => {
    const safeInitial = resolveSafeAudioUrl(audioUrl)
    return safeInitial && isRecentlyFailedAudioUrl(safeInitial) ? sourceKey : null
  })
  const [retryNonce, setRetryNonce] = useState(0)
  const rawActiveAudioUrl = refreshed?.sourceKey === sourceKey ? refreshed.url : (audioUrl ?? null)
  const activeAudioUrl = resolveSafeAudioUrl(rawActiveAudioUrl)
  const effectiveHash =
    refreshed?.sourceKey === sourceKey && refreshed.hashSha256
      ? refreshed.hashSha256
      : hashSha256
  const hasPlaybackError = playbackErrorKey === sourceKey
  const isAudioUnreachable = audioUnreachableKey === sourceKey
  const effectiveDuration = duration > 0 ? duration : decodedDuration
  const canRefresh = Boolean(
    onRefreshAudioUrl ||
      (ticketId && typeof officialExamService.getAudioPlaybackUrl === 'function'),
  )

  useEffect(() => {
    mountedRef.current = true
    const audioElement = audioRef.current
    return () => {
      mountedRef.current = false
      audioElement?.pause()
    }
  }, [])

  useEffect(() => {
    const handleOtherPlay = (event: Event) => {
      const detail = (event as CustomEvent<{ playerId?: string }>).detail
      if (detail?.playerId && detail.playerId !== playerId) {
        audioRef.current?.pause()
      }
    }
    window.addEventListener(WAVEFORM_PLAY_EVENT, handleOtherPlay)
    return () => {
      window.removeEventListener(WAVEFORM_PLAY_EVENT, handleOtherPlay)
    }
  }, [playerId])

  const refreshAudioUrl = useCallback(
    async (options?: {
      preservePlaybackTime?: boolean
      manual?: boolean
    }): Promise<string | null> => {
      if (!canRefresh || !mountedRef.current) return null
      if (refreshInFlightRef.current) return refreshInFlightRef.current

      const savedTime =
        options?.preservePlaybackTime && audioRef.current ? audioRef.current.currentTime : 0

      if (options?.manual) {
        clearFailedAudioUrl(activeAudioUrl)
        autoRefreshAttemptedKeyRef.current = null
      }

      setRefreshingUrl(true)
      setRefreshError('')
      const task = (async () => {
        try {
          let nextUrl: string | null = null
          let nextHash: string | null | undefined
          if (onRefreshAudioUrl) {
            nextUrl = await onRefreshAudioUrl()
          } else if (ticketId && typeof officialExamService.getAudioPlaybackUrl === 'function') {
            const response = await officialExamService.getAudioPlaybackUrl(ticketId, submissionId)
            nextUrl = response.downloadUrl
            nextHash = response.audioHashSha256
          }

          const safeNextUrl = resolveSafeAudioUrl(nextUrl)
          if (!mountedRef.current) return null
          if (!safeNextUrl) {
            if (options?.manual) {
              setRefreshError('Máy chủ không trả về liên kết âm thanh hợp lệ.')
            }
            return null
          }

          clearFailedAudioUrl(safeNextUrl)
          pendingResumeTimeRef.current = savedTime > 0 ? savedTime : null
          setRefreshed({ sourceKey, url: safeNextUrl, hashSha256: nextHash })
          setPlaybackErrorKey(null)
          setAudioUnreachableKey(null)
          if (options?.manual && safeNextUrl === activeAudioUrl) {
            setRetryNonce((n) => n + 1)
          }
          return safeNextUrl
        } catch (error) {
          if (mountedRef.current) {
            setRefreshError(userMessage(error, 'Không thể làm mới liên kết bản ghi âm.'))
          }
          return null
        } finally {
          refreshInFlightRef.current = null
          if (mountedRef.current) {
            setRefreshingUrl(false)
          }
        }
      })()

      refreshInFlightRef.current = task
      return task
    },
    [activeAudioUrl, canRefresh, onRefreshAudioUrl, sourceKey, submissionId, ticketId],
  )

  useEffect(() => {
    if (!activeAudioUrl) return

    let cancelled = false
    const controller = new AbortController()
    let audioContext: AudioContext | null = null

    const loadWaveform = async () => {
      if (isRecentlyFailedAudioUrl(activeAudioUrl)) {
        if (!cancelled && mountedRef.current) {
          setWaveform(null)
          setDecodedDuration(0)
          setWaveformState('unavailable')
          setAudioUnreachableKey(sourceKey)
        }
        return
      }
      setWaveform(null)
      setDecodedDuration(0)
      setWaveformState('loading')
      let fetchCompleted = false
      let responseOk = false
      try {
        const response = await fetch(activeAudioUrl, {
          credentials: 'omit',
          signal: controller.signal,
        })
        fetchCompleted = true
        if (cancelled || controller.signal.aborted) return
        if (!response.ok) {
          if (canRefresh && autoRefreshAttemptedKeyRef.current !== sourceKey) {
            autoRefreshAttemptedKeyRef.current = sourceKey
            const renewedUrl = await refreshAudioUrl()
            if (renewedUrl && renewedUrl !== activeAudioUrl) {
              markAudioUrlFailed(activeAudioUrl)
              return
            }
          }
          markAudioUrlFailed(activeAudioUrl)
          if (!cancelled && mountedRef.current) {
            setAudioUnreachableKey(sourceKey)
          }
          throw new Error('Audio request failed')
        }
        responseOk = true
        clearFailedAudioUrl(activeAudioUrl)
        if (!cancelled && mountedRef.current) {
          setAudioUnreachableKey(null)
        }

        const bytes = await response.arrayBuffer()
        if (cancelled || controller.signal.aborted) return

        const AudioContextConstructor =
          window.AudioContext ??
          (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
        if (!AudioContextConstructor) throw new Error('AudioContext is unavailable')

        audioContext = new AudioContextConstructor()
        const decoded = await audioContext.decodeAudioData(bytes.slice(0))
        if (cancelled || controller.signal.aborted) return

        const finiteDecodedDuration =
          Number.isFinite(decoded.duration) && decoded.duration > 0 ? decoded.duration : 0
        setDecodedDuration(finiteDecodedDuration)
        setWaveform(extractAmplitudes(decoded))
        setWaveformState('ready')
      } catch (loadError) {
        if (cancelled || controller.signal.aborted) return
        // R2 presigned 403 without CORS headers surfaces as TypeError on fetch -> retry refresh once
        if (
          !fetchCompleted &&
          loadError instanceof TypeError &&
          canRefresh &&
          autoRefreshAttemptedKeyRef.current !== sourceKey
        ) {
          autoRefreshAttemptedKeyRef.current = sourceKey
          const renewedUrl = await refreshAudioUrl()
          if (renewedUrl && renewedUrl !== activeAudioUrl) {
            markAudioUrlFailed(activeAudioUrl)
            return
          }
        }
        if (!responseOk) {
          markAudioUrlFailed(activeAudioUrl)
        }
        if (!cancelled && mountedRef.current) {
          setWaveform(null)
          setWaveformState('unavailable')
          if (!responseOk && !(loadError instanceof TypeError)) {
            setAudioUnreachableKey(sourceKey)
          }
        }
      } finally {
        await audioContext?.close().catch(() => undefined)
      }
    }

    void loadWaveform()
    return () => {
      cancelled = true
      controller.abort()
      void audioContext?.close().catch(() => undefined)
    }
  }, [activeAudioUrl, canRefresh, refreshAudioUrl, retryNonce, sourceKey])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const render = () => drawWaveform(canvas, waveform, progress)
    render()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(render)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [progress, waveform])

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = playbackRate
  }, [playbackRate])

  const handleLoadedMetadata = () => {
    const audio = audioRef.current
    if (!audio) return
    clearFailedAudioUrl(activeAudioUrl)
    setAudioUnreachableKey(null)
    audio.playbackRate = playbackRate
    const finiteAudioDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
    const denom = finiteAudioDuration > 0 ? finiteAudioDuration : decodedDuration
    if (pendingResumeTimeRef.current !== null) {
      const targetTime = pendingResumeTimeRef.current
      pendingResumeTimeRef.current = null
      audio.currentTime = denom > 0 ? Math.min(targetTime, denom) : targetTime
    }
    setDuration(finiteAudioDuration)
    setProgress(denom > 0 ? Math.min(1, audio.currentTime / denom) : 0)
  }

  const updateProgress = () => {
    const audio = audioRef.current
    if (!audio) return
    const finiteAudioDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
    if (finiteAudioDuration > 0) setDuration(finiteAudioDuration)
    const denom = finiteAudioDuration > 0 ? finiteAudioDuration : decodedDuration
    setProgress(denom > 0 ? Math.min(1, audio.currentTime / denom) : 0)
  }

  const handleAudioPlay = () => {
    window.dispatchEvent(new CustomEvent(WAVEFORM_PLAY_EVENT, { detail: { playerId } }))
  }

  const handleAudioError = () => {
    if (canRefresh && autoRefreshAttemptedKeyRef.current !== sourceKey) {
      autoRefreshAttemptedKeyRef.current = sourceKey
      void refreshAudioUrl({ preservePlaybackTime: true }).then((renewedUrl) => {
        if (!renewedUrl && mountedRef.current) setPlaybackErrorKey(sourceKey)
      })
      return
    }
    setPlaybackErrorKey(sourceKey)
  }

  return (
    <section
      aria-labelledby={titleId}
      className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_8px_22px_rgba(31,61,105,0.06)]"
    >
      <div className="flex flex-col gap-3 border-b border-[#CBD8E6] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#4988C4]/16 text-[#1C4D8D]">
            <FileAudio2 className="size-[18px]" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h3 id={titleId} className="text-sm font-bold text-[#0F2854]">
              Bằng chứng âm thanh gốc
            </h3>
            <p className="mt-0.5 truncate font-mono text-xs font-semibold text-[#1E3A5F]">
              {fileName}
            </p>
          </div>
        </div>

        {effectiveHash ? (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#bfe9dc] bg-[#effbf7] px-2.5 py-1 text-xs font-bold text-[#14745d]">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Mã xác thực toàn vẹn đã ghi nhận
          </span>
        ) : (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#f1dec0] bg-[#fff9ed] px-2.5 py-1 text-xs font-bold text-[#956319]">
            Chưa có mã niêm phong
          </span>
        )}
      </div>

      <div className="space-y-4 p-4 sm:p-5">
        {activeAudioUrl ? (
          <div className="rounded-2xl border border-[#9EB7D2] bg-[linear-gradient(135deg,#BDE8F5,#edf5ff)] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[#1E3A5F]">
              <span className="flex items-center gap-2">
                <Volume2 className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                Nghe lại bản ghi âm
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {canRefresh &&
                (waveformState === 'unavailable' ||
                  isAudioUnreachable ||
                  hasPlaybackError ||
                  Boolean(refreshError)) ? (
                  <button
                    type="button"
                    disabled={refreshingUrl}
                    onClick={() => void refreshAudioUrl({ preservePlaybackTime: true, manual: true })}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#eef7fd] disabled:opacity-50"
                  >
                    <RefreshCw className={refreshingUrl ? 'size-3.5 animate-spin' : 'size-3.5'} />
                    {refreshingUrl ? 'Đang làm mới…' : 'Làm mới liên kết âm thanh'}
                  </button>
                ) : !canRefresh && (isAudioUnreachable || hasPlaybackError) ? (
                  <button
                    type="button"
                    onClick={() => {
                      clearFailedAudioUrl(activeAudioUrl)
                      setAudioUnreachableKey(null)
                      setPlaybackErrorKey(null)
                      setRetryNonce((n) => n + 1)
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#eef7fd]"
                  >
                    <RefreshCw className="size-3.5" />
                    Thử tải lại bản ghi âm
                  </button>
                ) : null}
                <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1C4D8D]">
                  Tốc độ
                  <select
                    value={playbackRate}
                    onChange={(event) => setPlaybackRate(Number(event.target.value))}
                    className="rounded-lg border border-[#4988C4] bg-white px-2 py-1 text-xs font-bold text-[#0F2854] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                    aria-label="Tốc độ phát bản ghi âm"
                  >
                    <option value={1}>1.0x</option>
                    <option value={1.25}>1.25x</option>
                    <option value={1.5}>1.5x</option>
                  </select>
                </label>
              </div>
            </div>

            {!isAudioUnreachable && !hasPlaybackError && (
              <audio
                ref={audioRef}
                className="mb-3 h-10 w-full"
                controls
                preload="metadata"
                src={activeAudioUrl}
                onLoadedMetadata={handleLoadedMetadata}
                onPlay={handleAudioPlay}
                onTimeUpdate={updateProgress}
                onEnded={() => setProgress(1)}
                onError={handleAudioError}
              >
                Tệp ghi âm hiện không khả dụng trên trình duyệt này.
              </audio>
            )}

            <div className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2">
              <canvas
                ref={canvasRef}
                className={waveformState === 'unavailable' ? 'hidden' : 'h-16 w-full'}
                aria-label="Dạng sóng của bản ghi âm"
                role="img"
              />
              <div className="mt-1 flex items-center gap-2 text-xs text-[#1E3A5F]" aria-live="polite">
                {(waveformState === 'loading' || refreshingUrl) && (
                  <LoaderCircle className="size-3 animate-spin" />
                )}
                {refreshingUrl
                  ? 'Liên kết bản ghi âm hết hạn, đang tải lại…'
                  : waveformState === 'loading'
                    ? 'Đang phân tích dạng sóng…'
                    : isAudioUnreachable || hasPlaybackError
                      ? 'Tệp ghi âm hiện không khả dụng trên môi trường này — vẫn có thể xem bản gỡ băng và chấm hậu kiểm.'
                      : waveformState === 'unavailable'
                        ? 'Không thể hiển thị dạng sóng lúc này; bạn vẫn có thể nghe lại bản ghi âm hoặc làm mới liên kết.'
                        : waveformState === 'ready'
                          ? `${effectiveDuration > 0 ? `${effectiveDuration.toFixed(1)} giây` : 'Đã sẵn sàng'} · ${Math.round(progress * 100)}%`
                          : null}
              </div>
            </div>

            {isAudioUnreachable || hasPlaybackError || refreshError ? (
              <p
                role="alert"
                className="mt-2.5 rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2 text-xs font-semibold text-[#a43d4b]"
              >
                {refreshError ||
                  (isAudioUnreachable
                    ? canRefresh
                      ? 'Không thể truy cập bản ghi âm từ kho lưu trữ R2 trên môi trường này — bạn vẫn có thể xem bản gỡ băng (transcript) và chấm hậu kiểm. Nhấn “Làm mới liên kết âm thanh” để thử lại.'
                      : 'Không thể truy cập bản ghi âm từ kho lưu trữ R2 trên môi trường này — bạn vẫn có thể xem bản gỡ băng (transcript) và chấm hậu kiểm. Nhấn “Thử tải lại bản ghi âm” để thử lại.'
                    : 'Tệp ghi âm hiện không khả dụng hoặc liên kết nghe lại đã hết hạn — bạn vẫn có thể xem bản gỡ băng (transcript) và chấm hậu kiểm. Nhấn “Làm mới liên kết âm thanh” để thử lại.')}
              </p>
            ) : null}

          </div>
        ) : (
          <EmptyState
            compact
            icon={VolumeX}
            title="Chưa nhận được tệp âm thanh"
            description="Trình phát sẽ hiển thị khi có tệp âm thanh hợp lệ."
            action={
              canRefresh ? (
                <button
                  type="button"
                  disabled={refreshingUrl}
                  onClick={() => void refreshAudioUrl({ manual: true })}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 py-1.5 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#eef7fd] disabled:opacity-50"
                >
                  <RefreshCw className={refreshingUrl ? 'size-3.5 animate-spin' : 'size-3.5'} />
                  {refreshingUrl ? 'Đang lấy liên kết…' : 'Tải liên kết âm thanh'}
                </button>
              ) : undefined
            }
          />
        )}

        <details className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
          <summary className="cursor-pointer text-xs font-bold tracking-[0.08em] text-[#1E3A5F] uppercase">
            Mã xác thực toàn vẹn
          </summary>
          <p className="mt-1 font-mono text-xs leading-relaxed break-all text-[#1E3A5F]">
            {effectiveHash ?? 'Chưa có mã xác thực toàn vẹn để đối chiếu.'}
          </p>
        </details>
      </div>
    </section>
  )
}

export { WaveformPlayer as AudioPlayer }
