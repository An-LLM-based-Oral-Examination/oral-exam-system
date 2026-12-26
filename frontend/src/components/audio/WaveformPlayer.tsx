import { useCallback, useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react'
import {
  AlertTriangle,
  FileAudio2,
  LoaderCircle,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { RefreshButton } from '@/components/common/RefreshButton'
import { officialExamService } from '@/services/officialExam.service'
import type { EvidenceTimelineMarker, EvidenceTimelineMarkerKind } from '@/types/officialExam.types'
import { formatTimelineTime, isEditableKeyboardTarget } from '@/lib/evidenceTimeline'
import { userMessage } from '@/lib/userMessage'
import { resolvePublicAssetUrl } from '@/utils/mediaUrl'
import { cn } from '@/lib/utils'

export interface WaveformSeekRequest {
  timeSec: number
  nonce: number
  autoPlay?: boolean
}

interface WaveformPlayerProps {
  compact?: boolean
  inlinePlayback?: boolean
  audioUrl?: string | null
  hashSha256?: string | null
  studentCode: string
  seatNumber: number
  ticketId?: string | null
  submissionId?: string | null
  onRefreshAudioUrl?: () => Promise<string | null>
  onRetryMissing?: () => void
  timelineMarkers?: EvidenceTimelineMarker[]
  selectedMarkerIndex?: number | null
  seekRequest?: WaveformSeekRequest | null
  enableKeyboardShortcuts?: boolean
  onMarkerSelect?: (marker: EvidenceTimelineMarker, index: number) => void
  onSeekHandled?: (nonce: number) => void
}

type WaveformState = 'idle' | 'loading' | 'ready' | 'unavailable'

const BAR_COUNT = 96
function AudioStatusNotice({
  message,
  busy,
  onRetry,
}: {
  message: string
  busy: boolean
  onRetry?: () => void
}) {
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#526D8F]">
      <span className="inline-flex items-center gap-1.5">
        <VolumeX className="size-4" aria-hidden="true" /> {message}
      </span>
      {onRetry && (
        <button
          type="button"
          disabled={busy}
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 font-bold text-[#1C4D8D] transition-colors enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
        >
          <RefreshCw
            aria-hidden="true"
            className={cn('size-3.5', busy && 'animate-spin motion-reduce:animate-none')}
          />
          {busy ? 'Đang tải…' : 'Tải lại'}
        </button>
      )}
    </div>
  )
}
const SEEK_STEP_SECONDS = 5
const speedOptions = [0.5, 0.75, 1, 1.25, 1.5, 2].map(rate => ({
  value: String(rate), label: `${rate}×`,
}))
const WAVEFORM_PLAY_EVENT = 'oralexam:waveform-play'
const FAILED_AUDIO_URL_TTL_MS = 30_000
const MAX_FAILED_AUDIO_URL_ENTRIES = 200
const failedAudioUrls = new Map<string, number>()

interface MarkerStyleMeta {
  shortLabel: string
  fill: string
  activeFill: string
  stroke: string
  dotClass: string
  chipClass: string
  activeChipClass: string
  detailClass: string
}

const MARKER_STYLES: Record<EvidenceTimelineMarkerKind, MarkerStyleMeta> = {
  RUBRIC_MATCH: {
    shortLabel: 'Khớp Rubric',
    fill: 'rgba(20, 118, 94, 0.20)',
    activeFill: 'rgba(20, 118, 94, 0.36)',
    stroke: '#14765e',
    dotClass: 'bg-[#14765e]',
    chipClass: 'border-[#a9dfc7] bg-[#eefaf5] text-[#11644e] hover:border-[#14765e]',
    activeChipClass: 'border-[#14765e] bg-[#14765e] text-white shadow-xs',
    detailClass: 'border-[#a9dfc7] bg-[#eefaf5] text-[#0e5744]',
  },
  SILENCE_GAP: {
    shortLabel: 'Khoảng lặng',
    fill: 'rgba(212, 160, 23, 0.24)',
    activeFill: 'rgba(212, 160, 23, 0.42)',
    stroke: '#b47812',
    dotClass: 'bg-[#d4a017]',
    chipClass: 'border-[#edd398] bg-[#fff9ea] text-[#845610] hover:border-[#b47812]',
    activeChipClass: 'border-[#b47812] bg-[#b47812] text-white shadow-xs',
    detailClass: 'border-[#edd398] bg-[#fff9ea] text-[#7d500d]',
  },
  SUSPICIOUS: {
    shortLabel: 'AI nghi ngờ',
    fill: 'rgba(212, 160, 23, 0.28)',
    activeFill: 'rgba(212, 160, 23, 0.46)',
    stroke: '#b47812',
    dotClass: 'bg-[#c98412]',
    chipClass: 'border-[#edd398] bg-[#fff7e0] text-[#845610] hover:border-[#b47812]',
    activeChipClass: 'border-[#b47812] bg-[#b47812] text-white shadow-xs',
    detailClass: 'border-[#edd398] bg-[#fff7e0] text-[#7d500d]',
  },
  ANTI_CHEAT: {
    shortLabel: 'Chống gian lận',
    fill: 'rgba(184, 64, 75, 0.26)',
    activeFill: 'rgba(184, 64, 75, 0.44)',
    stroke: '#b8404b',
    dotClass: 'bg-[#b8404b]',
    chipClass: 'border-[#f3c2c8] bg-[#fff3f4] text-[#a43c47] hover:border-[#b8404b]',
    activeChipClass: 'border-[#b8404b] bg-[#b8404b] text-white shadow-xs',
    detailClass: 'border-[#f3c2c8] bg-[#fff3f4] text-[#962d39]',
  },
}

const ANOMALY_PRIORITY: Record<EvidenceTimelineMarkerKind, number> = {
  ANTI_CHEAT: 0,
  SUSPICIOUS: 1,
  SILENCE_GAP: 2,
  RUBRIC_MATCH: 99,
}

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
  // The local Docker demo and Vite serve the same bundled MP3 on different ports.
  if (import.meta.env.DEV && trimmed === 'http://localhost/demo-audit-901.mp3') {
    return '/demo-audit-901.mp3'
  }
  if (/^blob:/i.test(trimmed)) return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  if (!trimmed.startsWith('/')) return null
  const resolved = resolvePublicAssetUrl(trimmed)
  if (!resolved || resolved.startsWith('//')) return null
  if (/^(javascript|data|vbscript|file|ftp):/i.test(resolved)) return null
  return resolved
}

function isR2Download(url: string) {
  if (!url.startsWith('https://')) return false
  try {
    const { hostname } = new URL(url)
    return hostname.endsWith('.r2.cloudflarestorage.com') || hostname.endsWith('.r2.dev')
  } catch {
    return false
  }
}

function getAudioFileName(seatNumber: number, studentCode: string) {
  return `${String(seatNumber).padStart(2, '0')}_${studentCode}.webm`
}

function extractAmplitudes(audioBuffer: AudioBuffer, compact: boolean) {
  const channel = audioBuffer.getChannelData(0)
  if (compact) {
    const count = Math.min(512, channel.length)
    const levels = Array.from({ length: count }, (_, i) => {
      const start = Math.floor(i * channel.length / count)
      const end = Math.floor((i + 1) * channel.length / count)
      let energy = 0
      for (let j = start; j < end; j++) energy += channel[j] ** 2
      return Math.sqrt(energy / (end - start))
    })
    const peak = Math.max(0.001, ...levels)
    return levels.map(level => (level / peak) ** 0.7)
  }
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
  markers: EvidenceTimelineMarker[],
  timelineDuration: number,
  selectedMarkerIndex: number | null,
  compact: boolean,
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
  if (compact) {
    if (!amplitudes?.length) return
    const count = Math.min(amplitudes.length, Math.max(1, Math.floor(bounds.width / 3)))
    const step = width / count
    const barWidth = step * 0.64
    for (let i = 0; i < count; i++) {
      const start = Math.floor(i * amplitudes.length / count)
      const end = Math.floor((i + 1) * amplitudes.length / count)
      let level = 0
      for (let j = start; j < end; j++) level = Math.max(level, amplitudes[j])
      const h = Math.max(3 * pixelRatio, level * height * 0.94)
      context.fillStyle = (i + 0.5) / count <= progress ? '#008477' : '#91A1B4'
      context.fillRect(i * step + (step - barWidth) / 2, (height - h) / 2, barWidth, h)
    }
    return
  }

  // 1. Vẽ vùng phủ màu cho các mốc sự kiện trước khi vẽ cột sóng âm
  if (timelineDuration > 0 && markers.length > 0) {
    markers.forEach((marker, idx) => {
      const style = MARKER_STYLES[marker.kind]
      const startRatio = Math.max(0, Math.min(1, marker.startSec / timelineDuration))
      const endRatio = Math.max(startRatio, Math.min(1, marker.endSec / timelineDuration))
      const x = startRatio * width
      const minMarkerWidth = Math.max(4 * pixelRatio, width * 0.012)
      const markerWidth = Math.max(minMarkerWidth, (endRatio - startRatio) * width)
      const isSelected = selectedMarkerIndex === idx

      context.fillStyle = isSelected ? style.activeFill : style.fill
      context.fillRect(x, 0, markerWidth, height)

      // Thanh viền màu sắc nét trên cùng để phân biệt nhanh loại mốc
      context.fillStyle = style.stroke
      context.fillRect(x, 0, markerWidth, (isSelected ? 4 : 3) * pixelRatio)
    })
  }

  // 2. Vẽ các thanh sóng âm (hoặc đường cơ sở khi đang tải)
  if (!amplitudes) {
    context.strokeStyle = '#b9cbe8'
    context.lineWidth = Math.max(1, pixelRatio)
    context.setLineDash([pixelRatio * 4, pixelRatio * 4])
    context.beginPath()
    context.moveTo(0, height / 2)
    context.lineTo(width, height / 2)
    context.stroke()
    context.setLineDash([])
  } else {
    const bars = amplitudes
    const gap = Math.min(pixelRatio * 2, width / (2 * bars.length))
    const barWidth = Math.max(1, (width - gap * (bars.length - 1)) / bars.length)
    const center = height / 2
    const playedBars = Math.floor(progress * bars.length)

    bars.forEach((amplitude, index) => {
      const barHeight = Math.max(pixelRatio * 3, amplitude * height * 0.78)
      const x = index * (barWidth + gap)
      const y = center - barHeight / 2
      context.fillStyle = index <= playedBars ? '#4988C4' : '#b9cbe8'
      context.beginPath()
      context.roundRect(x, y, barWidth, barHeight, barWidth / 2)
      context.fill()
    })
  }

  // 3. Vẽ đường con trỏ phát hiện tại (playhead)
  if (progress > 0 && progress <= 1) {
    const playheadX = Math.max(pixelRatio, Math.min(width - pixelRatio, progress * width))
    context.strokeStyle = '#0F2854'
    context.lineWidth = Math.max(1.5, pixelRatio * 1.5)
    context.beginPath()
    context.moveTo(playheadX, 0)
    context.lineTo(playheadX, height)
    context.stroke()
  }
}

export function WaveformPlayer({
  compact = false,
  inlinePlayback = false,
  audioUrl,
  hashSha256,
  studentCode,
  seatNumber,
  ticketId,
  submissionId,
  onRefreshAudioUrl,
  onRetryMissing,
  timelineMarkers = [],
  selectedMarkerIndex,
  seekRequest = null,
  enableKeyboardShortcuts = false,
  onMarkerSelect,
  onSeekHandled,
}: WaveformPlayerProps) {
  const titleId = useId()
  const playerId = useId()
  const playerRootRef = useRef<HTMLElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const mountedRef = useRef(true)
  const autoRefreshAttemptedKeyRef = useRef<string | null>(null)
  const streamFallbackAttemptedKeyRef = useRef<string | null>(null)
  const streamDecodedKeyRef = useRef<string | null>(null)
  const streamBytesRef = useRef<{ sourceKey: string; bytes: ArrayBuffer } | null>(null)
  const sourceKeyRef = useRef<string>('')
  const refreshInFlightRef = useRef<Promise<string | null> | null>(null)
  const streamFallbackInFlightRef = useRef<{
    runId: symbol
    sourceKey: string
    promise: Promise<ArrayBuffer | null>
  } | null>(null)
  const pendingResumeTimeRef = useRef<number | null>(null)
  const pendingAutoPlayRef = useRef(false)
  const lastHandledSeekNonceRef = useRef<number | null>(null)
  const anomalyCursorRef = useRef(-1)
  const [waveform, setWaveform] = useState<number[] | null>(null)
  const [waveformState, setWaveformState] = useState<WaveformState>('idle')
  const [progress, setProgress] = useState(0)
  const [currentTimeSec, setCurrentTimeSec] = useState(0)
  const [duration, setDuration] = useState(0)
  const [decodedDuration, setDecodedDuration] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [internalSelectedMarkerState, setInternalSelectedMarkerState] = useState<{
    sourceKey: string
    index: number | null
  }>({ sourceKey: '', index: null })
  const [refreshed, setRefreshed] = useState<{
    sourceKey: string
    url: string
    hashSha256?: string | null
  } | null>(null)
  const [streamBlob, setStreamBlob] = useState<{
    sourceKey: string
    url: string
  } | null>(null)
  const [refreshingUrl, setRefreshingUrl] = useState(false)
  const [refreshError, setRefreshError] = useState('')
  const [playbackErrorKey, setPlaybackErrorKey] = useState<string | null>(null)

  const fileName = getAudioFileName(seatNumber, studentCode)
  const sourceKey = `${ticketId ?? ''}|${submissionId ?? ''}|${audioUrl ?? ''}`
  useEffect(() => {
    sourceKeyRef.current = sourceKey
  }, [sourceKey])
  const [audioUnreachableKey, setAudioUnreachableKey] = useState<string | null>(() => {
    const safeInitial = resolveSafeAudioUrl(audioUrl)
    return safeInitial && isRecentlyFailedAudioUrl(safeInitial) ? sourceKey : null
  })
  const [retryNonce, setRetryNonce] = useState(0)
  const rawActiveAudioUrl =
    streamBlob?.sourceKey === sourceKey
      ? streamBlob.url
      : refreshed?.sourceKey === sourceKey
        ? refreshed.url
        : (audioUrl ?? null)
  const activeAudioUrl = resolveSafeAudioUrl(rawActiveAudioUrl)
  const isUsingStreamBlob = streamBlob?.sourceKey === sourceKey && Boolean(streamBlob.url)
  const effectiveHash =
    refreshed?.sourceKey === sourceKey && refreshed.hashSha256
      ? refreshed.hashSha256
      : hashSha256
  const hasPlaybackError = playbackErrorKey === sourceKey
  const isAudioUnreachable = audioUnreachableKey === sourceKey
  const effectiveDuration = duration > 0 ? duration : decodedDuration

  const maxMarkerEnd = useMemo(
    () =>
      timelineMarkers.reduce(
        (maxVal, marker) => Math.max(maxVal, marker.endSec, marker.startSec),
        0,
      ),
    [timelineMarkers],
  )
  const timelineDuration = compact ? effectiveDuration : Math.max(effectiveDuration, maxMarkerEnd)

  const resolvedSelectedMarkerIndex =
    selectedMarkerIndex !== undefined
      ? selectedMarkerIndex
      : internalSelectedMarkerState.sourceKey === sourceKey
        ? internalSelectedMarkerState.index
        : null
  const activeMarker =
    resolvedSelectedMarkerIndex !== null &&
    resolvedSelectedMarkerIndex >= 0 &&
    resolvedSelectedMarkerIndex < timelineMarkers.length
      ? timelineMarkers[resolvedSelectedMarkerIndex]
      : null

  const anomalyIndices = useMemo(() => {
    return timelineMarkers
      .map((marker, index) => ({ marker, index }))
      .filter(({ marker }) => marker.kind !== 'RUBRIC_MATCH')
      .sort(
        (left, right) =>
          ANOMALY_PRIORITY[left.marker.kind] - ANOMALY_PRIORITY[right.marker.kind] ||
          left.marker.startSec - right.marker.startSec ||
          left.index - right.index,
      )
      .map(({ index }) => index)
  }, [timelineMarkers])

  const markerCounts = useMemo(() => {
    let rubric = 0
    let warning = 0
    let antiCheat = 0
    for (const marker of timelineMarkers) {
      if (marker.kind === 'RUBRIC_MATCH') rubric += 1
      else if (marker.kind === 'ANTI_CHEAT') antiCheat += 1
      else warning += 1
    }
    return { rubric, warning, antiCheat }
  }, [timelineMarkers])

  const canRefresh = Boolean(
    onRefreshAudioUrl ||
      (ticketId && typeof officialExamService.getAudioPlaybackUrl === 'function'),
  )
  const canStreamFallback = Boolean(
    ticketId &&
      typeof officialExamService.getAudioStreamBlob === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function',
  )

  useEffect(() => {
    const objectUrl = streamBlob?.url
    if (!objectUrl || !objectUrl.startsWith('blob:')) return
    return () => {
      if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [streamBlob?.url])

  const seekTo = useCallback(
    (rawTargetSec: number, autoPlay = false) => {
      const safeTarget = Number.isFinite(rawTargetSec) ? Math.max(0, rawTargetSec) : 0
      const clamped = timelineDuration > 0 ? Math.min(safeTarget, timelineDuration) : safeTarget
      const audio = audioRef.current

      if (audio && !isAudioUnreachable && !hasPlaybackError) {
        const audioDur =
          Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
        if (audioDur > 0) {
          audio.currentTime = Math.min(clamped, audioDur)
          pendingResumeTimeRef.current = null
          pendingAutoPlayRef.current = false
          if (autoPlay) {
            void Promise.resolve(audio.play()).catch(() => undefined)
          }
        } else {
          pendingResumeTimeRef.current = clamped
          pendingAutoPlayRef.current = autoPlay
          try {
            audio.currentTime = clamped
            if (audio.readyState >= 1) {
              pendingResumeTimeRef.current = null
            }
          } catch {
            // Trình duyệt có thể chưa tải metadata, sẽ tự seek trong onLoadedMetadata
          }
          if (autoPlay) {
            void Promise.resolve(audio.play())
              .then(() => {
                if (audio.readyState >= 1) {
                  pendingAutoPlayRef.current = false
                }
              })
              .catch(() => {
                // Giữ pendingAutoPlayRef = true để handleLoadedMetadata phát lại sau khi nạp metadata
              })
          }
        }
      } else {
        pendingResumeTimeRef.current = clamped
        pendingAutoPlayRef.current = autoPlay
      }

      setCurrentTimeSec(clamped)
      setProgress(timelineDuration > 0 ? Math.min(1, clamped / timelineDuration) : 0)
    },
    [hasPlaybackError, isAudioUnreachable, timelineDuration],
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

  const seekNonce = seekRequest?.nonce ?? null
  const seekTimeSec = seekRequest?.timeSec ?? 0
  const seekAutoPlay = Boolean(seekRequest?.autoPlay)

  useEffect(() => {
    if (seekNonce === null) {
      lastHandledSeekNonceRef.current = null
      return
    }
    if (lastHandledSeekNonceRef.current === seekNonce) return
    const timer = window.setTimeout(() => {
      if (lastHandledSeekNonceRef.current === seekNonce) return
      lastHandledSeekNonceRef.current = seekNonce
      seekTo(seekTimeSec, seekAutoPlay)
      onSeekHandled?.(seekNonce)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [onSeekHandled, seekAutoPlay, seekNonce, seekTimeSec, seekTo])

  useEffect(() => {
    if (!enableKeyboardShortcuts || !activeAudioUrl || isAudioUnreachable || hasPlaybackError) {
      return
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229
      ) {
        return
      }
      const isSpace = event.code === 'Space' || event.key === ' '
      const isLeft = event.key === 'ArrowLeft'
      const isRight = event.key === 'ArrowRight'
      if (!isSpace && !isLeft && !isRight) return
      if (isSpace && event.repeat) return

      if (
        isEditableKeyboardTarget(event.target, isSpace) ||
        isEditableKeyboardTarget(document.activeElement, isSpace)
      ) {
        return
      }

      const openDialogs = Array.from(
        document.querySelectorAll('[aria-modal="true"], [role="dialog"]'),
      )
      if (
        openDialogs.some((dialog) => !playerRootRef.current || !dialog.contains(playerRootRef.current))
      ) {
        return
      }

      const audio = audioRef.current
      if (!audio) return

      if (isSpace) {
        event.preventDefault()
        if (audio.paused) {
          void Promise.resolve(audio.play()).catch(() => undefined)
        } else {
          audio.pause()
        }
        return
      }

      event.preventDefault()
      const baseTime =
        Number.isFinite(audio.currentTime) && audio.currentTime >= 0
          ? audio.currentTime
          : currentTimeSec
      const delta = isRight ? SEEK_STEP_SECONDS : -SEEK_STEP_SECONDS
      seekTo(baseTime + delta, false)
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    activeAudioUrl,
    currentTimeSec,
    enableKeyboardShortcuts,
    hasPlaybackError,
    isAudioUnreachable,
    seekTo,
  ])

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

          if (options?.manual) {
            streamFallbackAttemptedKeyRef.current = null
            streamDecodedKeyRef.current = null
            setStreamBlob(null)
          }
          clearFailedAudioUrl(safeNextUrl)
          pendingResumeTimeRef.current =
            savedTime > 0 ? savedTime : pendingResumeTimeRef.current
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

  const loadViaAuthenticatedStream = useCallback(
    async (signal?: AbortSignal): Promise<ArrayBuffer | null> => {
      if (!canStreamFallback || !ticketId) return null
      const capturedSourceKey = sourceKey
      if (
        streamFallbackInFlightRef.current &&
        streamFallbackInFlightRef.current.sourceKey === capturedSourceKey
      ) {
        return streamFallbackInFlightRef.current.promise
      }

      const runId = Symbol('stream-fallback')
      const task = (async (): Promise<ArrayBuffer | null> => {
        try {
          const blob = await officialExamService.getAudioStreamBlob(ticketId, submissionId, signal)
          if (!mountedRef.current || signal?.aborted || sourceKeyRef.current !== capturedSourceKey) {
            return null
          }
          const bytes = typeof blob.arrayBuffer === 'function' ? await blob.arrayBuffer() : null
          if (!mountedRef.current || signal?.aborted || sourceKeyRef.current !== capturedSourceKey) {
            return null
          }
          const blobUrl = URL.createObjectURL(blob)
          streamBytesRef.current = bytes ? { sourceKey: capturedSourceKey, bytes } : null
          setStreamBlob({ sourceKey: capturedSourceKey, url: blobUrl })
          setPlaybackErrorKey(null)
          setAudioUnreachableKey(null)
          setRefreshError('')
          return bytes
        } catch {
          return null
        } finally {
          if (streamFallbackInFlightRef.current?.runId === runId) {
            streamFallbackInFlightRef.current = null
          }
        }
      })()

      streamFallbackInFlightRef.current = { runId, sourceKey: capturedSourceKey, promise: task }
      return task
    },
    [canStreamFallback, sourceKey, submissionId, ticketId],
  )

  useEffect(() => {
    if (!activeAudioUrl) return
    if (isUsingStreamBlob && streamDecodedKeyRef.current === sourceKey) return

    let cancelled = false
    const controller = new AbortController()
    let audioContext: AudioContext | null = null

    const decodeBytesToWaveform = async (bytes: ArrayBuffer) => {
      if (cancelled || controller.signal.aborted) return
      const AudioContextConstructor =
        window.AudioContext ??
        (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!AudioContextConstructor) throw new Error('AudioContext is unavailable')

      audioContext = new AudioContextConstructor()
      const decoded = await audioContext.decodeAudioData(bytes)
      if (cancelled || controller.signal.aborted) return

      const finiteDecodedDuration =
        Number.isFinite(decoded.duration) && decoded.duration > 0 ? decoded.duration : 0
      setDecodedDuration(finiteDecodedDuration)
      setWaveform(extractAmplitudes(decoded, compact))
      setWaveformState('ready')
    }

    const tryAuthenticatedStreamFallback = async (): Promise<boolean> => {
      if (!canStreamFallback || isUsingStreamBlob || streamFallbackAttemptedKeyRef.current === sourceKey) {
        return false
      }
      streamFallbackAttemptedKeyRef.current = sourceKey
      const streamBytes = await loadViaAuthenticatedStream(controller.signal)
      return Boolean(streamBytes)
    }

    const loadWaveform = async () => {
      if (isUsingStreamBlob) {
        const cachedBytes =
          streamBytesRef.current?.sourceKey === sourceKey ? streamBytesRef.current.bytes : null
        streamBytesRef.current = null
        streamDecodedKeyRef.current = sourceKey
        if (cachedBytes) {
          setWaveformState('loading')
          try {
            await decodeBytesToWaveform(cachedBytes)
          } catch {
            if (!cancelled && mountedRef.current) {
              setWaveform(null)
              setWaveformState('unavailable')
            }
          }
        } else if (!cancelled && mountedRef.current) {
          setWaveform(null)
          setWaveformState('unavailable')
        }
        return
      }

      if (isRecentlyFailedAudioUrl(activeAudioUrl)) {
        if (await tryAuthenticatedStreamFallback()) return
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
        // Native playback can still work while CORS prevents Web Audio from reading the bytes.
        // Retry only the failed R2 download via the authenticated API, never a decode error.
        const signal = controller.signal
        const useProxy = Boolean(
          ticketId &&
            isR2Download(activeAudioUrl) &&
            typeof officialExamService.getAudioStream === 'function',
        )
        let bytes: ArrayBuffer | undefined
        try {
          const response = await fetch(activeAudioUrl, {
            credentials: 'omit',
            signal,
          })
          fetchCompleted = true
          if (response.ok) {
            responseOk = true
            bytes = await response.arrayBuffer()
          }
        } catch (error) {
          if (cancelled || signal.aborted) return
          if (!useProxy) throw error
        }
        if (cancelled || signal.aborted) return
        if (!bytes && useProxy && ticketId) {
          bytes = await officialExamService.getAudioStream(ticketId, submissionId, signal)
          if (cancelled || signal.aborted) return
          responseOk = true
        }
        if (!bytes) {
          if (compact) throw new Error('Waveform unavailable')
          if (canRefresh && autoRefreshAttemptedKeyRef.current !== sourceKey) {
            autoRefreshAttemptedKeyRef.current = sourceKey
            const renewedUrl = await refreshAudioUrl()
            if (renewedUrl && renewedUrl !== activeAudioUrl) {
              markAudioUrlFailed(activeAudioUrl)
              return
            }
          }
          if (await tryAuthenticatedStreamFallback()) {
            markAudioUrlFailed(activeAudioUrl)
            return
          }
          markAudioUrlFailed(activeAudioUrl)
          if (!cancelled && mountedRef.current) {
            setAudioUnreachableKey(sourceKey)
          }
          throw new Error('Audio request failed')
        }
        clearFailedAudioUrl(activeAudioUrl)
        if (!cancelled && mountedRef.current) {
          setAudioUnreachableKey(null)
        }

        await decodeBytesToWaveform(bytes)
      } catch (loadError) {
        if (cancelled || controller.signal.aborted) return
        // R2 presigned 403 without CORS headers surfaces as TypeError on fetch -> retry refresh once, then stream proxy
        if (
          !fetchCompleted &&
          loadError instanceof TypeError &&
          !compact &&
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
        if (!compact && !responseOk && (await tryAuthenticatedStreamFallback())) {
          markAudioUrlFailed(activeAudioUrl)
          return
        }
        // Native playback may still work when the waveform fetch is blocked by CORS.
        if (compact) {
          setWaveform(null)
          setWaveformState('unavailable')
          return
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
  }, [
    activeAudioUrl,
    canRefresh,
    canStreamFallback,
    compact,
    isUsingStreamBlob,
    loadViaAuthenticatedStream,
    refreshAudioUrl,
    retryNonce,
    sourceKey,
    submissionId,
    ticketId,
  ])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const render = () =>
      drawWaveform(
        canvas,
        waveform,
        progress,
        compact ? [] : timelineMarkers,
        timelineDuration,
        resolvedSelectedMarkerIndex,
        compact,
      )
    render()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(render)
    observer.observe(canvas)
    return () => observer.disconnect()
  }, [compact, progress, resolvedSelectedMarkerIndex, timelineDuration, timelineMarkers, waveform])

  useEffect(() => {
    anomalyCursorRef.current = -1
  }, [sourceKey, timelineMarkers])

  useEffect(() => {
    pendingResumeTimeRef.current = null
    pendingAutoPlayRef.current = false
  }, [sourceKey])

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
    const denom = compact ? finiteAudioDuration || decodedDuration : Math.max(finiteAudioDuration, decodedDuration, maxMarkerEnd)
    if (pendingResumeTimeRef.current !== null) {
      const targetTime = pendingResumeTimeRef.current
      pendingResumeTimeRef.current = null
      audio.currentTime = finiteAudioDuration > 0 ? Math.min(targetTime, finiteAudioDuration) : targetTime
    }
    const shouldAutoPlay = pendingAutoPlayRef.current
    pendingAutoPlayRef.current = false
    setDuration(finiteAudioDuration)
    setCurrentTimeSec(audio.currentTime)
    setProgress(denom > 0 ? Math.min(1, audio.currentTime / denom) : 0)
    if (shouldAutoPlay && audio.paused) {
      void Promise.resolve(audio.play()).catch(() => undefined)
    }
  }

  const updateProgress = () => {
    const audio = audioRef.current
    if (!audio) return
    const finiteAudioDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0
    if (finiteAudioDuration > 0) setDuration(finiteAudioDuration)
    const denom = compact
      ? finiteAudioDuration || decodedDuration
      : Math.max(finiteAudioDuration, decodedDuration, maxMarkerEnd)
    setCurrentTimeSec(audio.currentTime)
    setProgress(denom > 0 ? Math.min(1, audio.currentTime / denom) : 0)
  }

  const handleAudioPlay = () => {
    pendingAutoPlayRef.current = false
    setPlaying(true)
    window.dispatchEvent(new CustomEvent(WAVEFORM_PLAY_EVENT, { detail: { playerId } }))
  }

  const handleAudioError = () => {
    if (canRefresh && autoRefreshAttemptedKeyRef.current !== sourceKey) {
      autoRefreshAttemptedKeyRef.current = sourceKey
      void refreshAudioUrl({ preservePlaybackTime: true }).then((renewedUrl) => {
        if (renewedUrl && !(compact && renewedUrl === activeAudioUrl)) return
        if (canStreamFallback && !isUsingStreamBlob && streamFallbackAttemptedKeyRef.current !== sourceKey) {
          streamFallbackAttemptedKeyRef.current = sourceKey
          void loadViaAuthenticatedStream().then((streamBytes) => {
            if (!streamBytes && mountedRef.current) setPlaybackErrorKey(sourceKey)
          })
          return
        }
        if (mountedRef.current) setPlaybackErrorKey(sourceKey)
      })
      return
    }
    if (canStreamFallback && !isUsingStreamBlob && streamFallbackAttemptedKeyRef.current !== sourceKey) {
      streamFallbackAttemptedKeyRef.current = sourceKey
      void loadViaAuthenticatedStream().then((streamBytes) => {
        if (!streamBytes && mountedRef.current) setPlaybackErrorKey(sourceKey)
      })
      return
    }
    setPlaybackErrorKey(sourceKey)
  }

  const retryRecording = async () => {
    if (!activeAudioUrl && onRetryMissing) {
      onRetryMissing()
      return
    }
    if (canRefresh) {
      const renewed = await refreshAudioUrl({ preservePlaybackTime: true, manual: true })
      if (renewed || !mountedRef.current) return
    }
    if (!activeAudioUrl) return
    clearFailedAudioUrl(activeAudioUrl)
    setAudioUnreachableKey(null)
    setPlaybackErrorKey(null)
    setRetryNonce((n) => n + 1)
  }

  const handleSelectMarker = (marker: EvidenceTimelineMarker, index: number, autoPlay = true) => {
    if (selectedMarkerIndex === undefined) {
      setInternalSelectedMarkerState({ sourceKey, index })
    }
    seekTo(marker.startSec, autoPlay)
    onMarkerSelect?.(marker, index)
  }

  const handleJumpNextAnomaly = () => {
    if (anomalyIndices.length === 0) return
    const currentPos =
      resolvedSelectedMarkerIndex !== null
        ? anomalyIndices.indexOf(resolvedSelectedMarkerIndex)
        : anomalyCursorRef.current
    const nextPos = currentPos >= 0 ? (currentPos + 1) % anomalyIndices.length : 0
    anomalyCursorRef.current = nextPos
    const targetIdx = anomalyIndices[nextPos]
    const marker = timelineMarkers[targetIdx]
    if (!marker) return
    handleSelectMarker(marker, targetIdx, true)
  }

  const handleCanvasClick = (event: MouseEvent<HTMLCanvasElement>) => {
    if (timelineDuration <= 0 || isAudioUnreachable || hasPlaybackError) return
    const bounds = event.currentTarget.getBoundingClientRect()
    if (bounds.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))
    const clickSec = ratio * timelineDuration

    const hitCandidates = timelineMarkers
      .map((marker, index) => ({ marker, index }))
      .filter(({ marker }) => {
        const effectiveEndSec = Math.max(
          marker.endSec,
          marker.startSec + timelineDuration * 0.012,
        )
        return clickSec >= marker.startSec && clickSec <= effectiveEndSec
      })
      .sort((left, right) => {
        const priorityDiff =
          ANOMALY_PRIORITY[left.marker.kind] - ANOMALY_PRIORITY[right.marker.kind]
        if (priorityDiff !== 0) return priorityDiff
        const leftSpan = Math.max(0, left.marker.endSec - left.marker.startSec)
        const rightSpan = Math.max(0, right.marker.endSec - right.marker.startSec)
        if (leftSpan !== rightSpan) return leftSpan - rightSpan
        if (left.marker.startSec !== right.marker.startSec) {
          return left.marker.startSec - right.marker.startSec
        }
        return left.index - right.index
      })

    const hit = hitCandidates[0]
    if (hit && !compact) {
      handleSelectMarker(hit.marker, hit.index, false)
      return
    }
    seekTo(clickSec, false)
  }

  return (
    <section
      ref={playerRootRef}
      aria-labelledby={titleId}
      className={inlinePlayback ? 'mt-1.5' : compact ? 'mt-4 border-t border-[#9EB7D2] pt-4' : 'overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_8px_22px_rgba(31,61,105,0.06)]'}
    >
      <div className={compact ? 'sr-only' : 'flex flex-col gap-3 border-b border-[#CBD8E6] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5'}>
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
            Có mã đối chiếu bản ghi âm
          </span>
        ) : (
          <span className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[#f1dec0] bg-[#fff9ed] px-2.5 py-1 text-xs font-bold text-[#956319]">
            Chưa có mã đối chiếu bản ghi âm
          </span>
        )}
      </div>

      <div className={compact ? '' : 'space-y-4 p-4 sm:p-5'}>
        {compact && (!activeAudioUrl || isAudioUnreachable || hasPlaybackError) ? (
          <AudioStatusNotice
            message={activeAudioUrl ? 'Không tải được bản ghi âm.' : 'Chưa có bản ghi âm.'}
            busy={refreshingUrl}
            onRetry={activeAudioUrl || canRefresh || onRetryMissing ? retryRecording : undefined}
          />
        ) : activeAudioUrl ? (
          <div className={inlinePlayback ? 'flex flex-wrap items-center gap-2' : compact ? '' : 'rounded-2xl border border-[#9EB7D2] bg-[linear-gradient(135deg,#BDE8F5,#edf5ff)] p-4'}>
            <div className={cn('flex flex-wrap items-center justify-between gap-2 text-sm font-semibold text-[#1E3A5F]', inlinePlayback ? 'order-2' : compact ? 'mb-1.5' : 'mb-3')}>
              {inlinePlayback ? null : compact && enableKeyboardShortcuts && !hasPlaybackError && !isAudioUnreachable ? (
                <span className="whitespace-nowrap text-[13px] font-normal text-[#1E3A5F]">
                  <strong className="text-xs font-bold text-[#365679]">Space</strong> phát/dừng · <strong className="inline-block align-middle text-lg leading-none font-black text-[#174785]">← →</strong> tua {SEEK_STEP_SECONDS}s
                </span>
              ) : <span className="flex items-center gap-2">
                <Volume2 className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                Nghe lại bản ghi âm
              </span>}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {!compact && anomalyIndices.length > 0 ? (
                  <button
                    type="button"
                    onClick={handleJumpNextAnomaly}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#b8404b]/40 bg-white px-2.5 py-1 text-xs font-bold text-[#a43c47] transition hover:border-[#b8404b] hover:bg-[#fff3f4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
                  >
                    <SkipForward className="size-3.5" aria-hidden="true" />
                    Mốc bất thường tiếp theo ({anomalyIndices.length})
                  </button>
                ) : null}
                {!compact &&
                canRefresh &&
                (waveformState === 'unavailable' ||
                  isAudioUnreachable ||
                  hasPlaybackError ||
                  Boolean(refreshError)) ? (
                  <RefreshButton
                    label="Làm mới liên kết âm thanh"
                    busy={refreshingUrl}
                    className="size-8"
                    onClick={() => void refreshAudioUrl({ preservePlaybackTime: true, manual: true })}
                  />
                ) : !compact && !canRefresh && (isAudioUnreachable || hasPlaybackError) ? (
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
                {compact ? (
                  <>
                    {!inlinePlayback && <span className="hidden text-xs font-normal text-[#365679] sm:inline">Tốc độ</span>}
                    <FilterDropMenu
                      label="Tốc độ phát bản ghi âm"
                      compact
                      className="w-16 shrink-0"
                      buttonClassName="h-7 rounded-lg pl-1.5 pr-5 text-xs font-bold tabular-nums [&>svg]:right-1 [&>svg]:size-3.5"
                      menuMinWidth={72}
                      value={String(playbackRate)}
                      options={speedOptions}
                      onChange={value => setPlaybackRate(Number(value))}
                    />
                  </>
                ) : <label className="inline-flex items-center gap-2 text-xs font-bold text-[#1C4D8D]">
                  Tốc độ
                  <select
                    value={playbackRate}
                    onChange={(event) => setPlaybackRate(Number(event.target.value))}
                    className="rounded-lg border border-[#4988C4] bg-white px-2 py-1 text-xs font-bold text-[#0F2854] outline-none focus:border-[#4988C4] focus:ring-2 focus:ring-[#4988C4]/30"
                    aria-label="Tốc độ phát bản ghi âm"
                  >
                    <option value={0.5}>0.5x</option>
                    <option value={0.75}>0.75x</option>
                    <option value={1}>1.0x</option>
                    <option value={1.25}>1.25x</option>
                    <option value={1.5}>1.5x</option>
                    <option value={2}>2.0x</option>
                  </select>
                </label>}
              </div>
            </div>

            {compact && !isAudioUnreachable && !hasPlaybackError && (
              <div className={cn("flex items-center gap-2", inlinePlayback && "min-w-0 flex-[1_1_14rem]")}>
                <button type="button" aria-label={playing ? 'Tạm dừng' : 'Phát bản ghi âm'}
                  className="grid size-9 shrink-0 place-items-center rounded-full bg-[#1C4D8D] text-white transition hover:bg-[#12396E]"
                  onClick={() => {
                    const audio = audioRef.current
                    if (!audio) return
                    if (audio.paused) void audio.play().catch(() => setPlaying(false))
                    else audio.pause()
                  }}>
                  {playing ? <Pause className="size-4 fill-current" /> : <Play className="size-4 fill-current" />}
                </button>
                <div className="relative min-w-0 flex-1 rounded-lg has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-[#4988C4]">
                  <canvas ref={canvasRef} aria-hidden="true"
                    className={waveformState === 'ready' ? cn('block w-full', inlinePlayback ? 'h-8' : 'h-11') : 'hidden'} />
                  {waveformState === 'ready' || waveformState === 'unavailable' || timelineDuration > 0 ? (
                    <input type="range" min={0} max={timelineDuration} step={0.1}
                      value={Math.min(currentTimeSec, timelineDuration)}
                      disabled={timelineDuration <= 0}
                      aria-label={waveformState === 'ready' ? 'Tua trên sóng âm' : 'Tua bản ghi âm'}
                      aria-valuetext={formatTimelineTime(currentTimeSec)}
                      className={waveformState === 'ready'
                        ? 'absolute inset-0 size-full cursor-pointer opacity-0'
                        : 'block h-9 w-full cursor-pointer accent-[#1C4D8D] disabled:cursor-default'}
                      onChange={event => seekTo(event.currentTarget.valueAsNumber, false)}
                      onKeyDown={event => {
                        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
                        event.preventDefault()
                        seekTo(currentTimeSec + (event.key === 'ArrowLeft' ? -SEEK_STEP_SECONDS : SEEK_STEP_SECONDS))
                      }} />
                  ) : (
                    <div className="flex h-9 items-center justify-center gap-2 text-[#1C4D8D]">
                      {waveformState === 'loading' && <LoaderCircle className="size-4 animate-spin" />}
                    </div>
                  )}
                </div>
                <span className="text-xs font-semibold whitespace-nowrap text-[#1E3A5F] tabular-nums">
                  {formatTimelineTime(currentTimeSec)} / {timelineDuration ? formatTimelineTime(timelineDuration) : '--:--'}
                </span>
              </div>
            )}
            {!isAudioUnreachable && !hasPlaybackError && (
              <audio
                ref={audioRef}
                key={compact ? retryNonce : undefined}
                aria-label="Nghe lại câu trả lời của sinh viên"
                className={compact ? 'hidden' : 'mb-3 h-10 w-full'}
                controls={!compact}
                preload="metadata"
                src={activeAudioUrl}
                onLoadedMetadata={handleLoadedMetadata}
                onPlay={handleAudioPlay}
                onPause={() => setPlaying(false)}
                onEmptied={() => setPlaying(false)}
                onRateChange={(event) => setPlaybackRate(event.currentTarget.playbackRate)}
                onTimeUpdate={updateProgress}
                onSeeked={updateProgress}
                onEnded={() => setProgress(1)}
                onError={handleAudioError}
              >
                Tệp ghi âm hiện không khả dụng trên trình duyệt này.
              </audio>
            )}

            {!compact && <div className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2">
              <canvas
                ref={canvasRef}
                onClick={handleCanvasClick}
                className={cn(
                  waveformState === 'unavailable' && timelineMarkers.length === 0
                    ? 'hidden'
                    : 'h-16 w-full',
                  timelineDuration > 0 && !isAudioUnreachable && !hasPlaybackError
                    ? 'cursor-pointer'
                    : '',
                )}
                aria-label="Dạng sóng của bản ghi âm"
                role="img"
              />

              {timelineMarkers.length > 0 && timelineDuration > 0 ? (
                <div
                  className="relative mt-1.5 h-5 w-full rounded-md bg-[#F2F6FA]"
                  role="group"
                  aria-label="Thanh mốc bằng chứng trên sóng âm"
                >
                  {timelineMarkers.map((marker, idx) => {
                    const style = MARKER_STYLES[marker.kind]
                    const leftPct = Math.max(0, Math.min(98, (marker.startSec / timelineDuration) * 100))
                    const spanPct = Math.max(
                      1.8,
                      Math.min(
                        100 - leftPct,
                        ((Math.max(marker.endSec, marker.startSec) - marker.startSec) /
                          timelineDuration) *
                          100,
                      ),
                    )
                    const isSelected = resolvedSelectedMarkerIndex === idx
                    return (
                      <button
                        key={`pin-${marker.kind}-${marker.startSec}-${idx}`}
                        type="button"
                        onClick={() => handleSelectMarker(marker, idx, true)}
                        style={{ left: `${leftPct}%`, width: `${spanPct}%` }}
                        title={`${style.shortLabel} (${formatTimelineTime(marker.startSec)} – ${formatTimelineTime(marker.endSec)}): ${marker.label}`}
                        aria-label={`${style.shortLabel} tại ${formatTimelineTime(marker.startSec)}: ${marker.label}`}
                        aria-pressed={isSelected}
                        className={cn(
                          'absolute top-0.5 bottom-0.5 min-w-[10px] rounded-sm border transition focus-visible:z-20 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#0F2854] motion-reduce:transition-none',
                          marker.kind === 'RUBRIC_MATCH'
                            ? isSelected
                              ? 'z-10 border-[#0e5744] bg-[#14765e]'
                              : 'border-[#14765e]/50 bg-[#14765e]/45 hover:bg-[#14765e]/75'
                            : marker.kind === 'ANTI_CHEAT'
                              ? isSelected
                                ? 'z-10 border-[#7d1f29] bg-[#b8404b]'
                                : 'border-[#b8404b]/60 bg-[#b8404b]/55 hover:bg-[#b8404b]/85'
                              : isSelected
                                ? 'z-10 border-[#7d500d] bg-[#c98412]'
                                : 'border-[#b47812]/60 bg-[#d4a017]/55 hover:bg-[#c98412]/85',
                        )}
                      />
                    )
                  })}
                </div>
              ) : null}

              <div
                className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#1E3A5F]"
                aria-live="polite"
              >
                <div className="flex items-center gap-2">
                  {(waveformState === 'loading' || refreshingUrl) && (
                    <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" />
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
                {enableKeyboardShortcuts && !isAudioUnreachable && !hasPlaybackError ? (
                  <span className="text-[11px] font-medium text-[#4a6688]">
                    Phím tắt: Space phát/dừng · ←/→ tua 5s
                  </span>
                ) : null}
              </div>

              {timelineMarkers.length > 0 ? (
                <div className="mt-3 space-y-2.5 border-t border-[#E2ECF5] pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#1E3A5F]">
                    <div className="flex flex-wrap items-center gap-3">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2.5 rounded-full bg-[#14765e]" aria-hidden="true" />
                        Khớp Rubric ({markerCounts.rubric})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2.5 rounded-full bg-[#d4a017]" aria-hidden="true" />
                        Khoảng lặng / AI nghi ngờ ({markerCounts.warning})
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="size-2.5 rounded-full bg-[#b8404b]" aria-hidden="true" />
                        Chống gian lận ({markerCounts.antiCheat})
                      </span>
                    </div>
                  </div>

                  <ul
                    aria-label="Danh sách mốc bằng chứng thông minh"
                    className="flex flex-wrap gap-1.5"
                  >
                    {timelineMarkers.map((marker, idx) => {
                      const style = MARKER_STYLES[marker.kind]
                      const isSelected = resolvedSelectedMarkerIndex === idx
                      return (
                        <li key={`chip-${marker.kind}-${marker.startSec}-${idx}`} className="max-w-full">
                          <button
                            type="button"
                            onClick={() => handleSelectMarker(marker, idx, true)}
                            aria-pressed={isSelected}
                            className={cn(
                              'inline-flex max-w-full items-center gap-1.5 rounded-lg border px-2 py-1 text-left text-[11px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                              isSelected ? style.activeChipClass : style.chipClass,
                            )}
                          >
                            <span
                              className={cn(
                                'size-2 shrink-0 rounded-full',
                                isSelected ? 'bg-white' : style.dotClass,
                              )}
                              aria-hidden="true"
                            />
                            <span className="shrink-0 font-mono tabular-nums">
                              {formatTimelineTime(marker.startSec)}
                            </span>
                            <span className="truncate">{marker.label}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>

                  {activeMarker ? (
                    <div
                      data-testid="active-timeline-marker-detail"
                      className={cn(
                        'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs leading-relaxed',
                        MARKER_STYLES[activeMarker.kind].detailClass,
                      )}
                    >
                      {activeMarker.kind === 'ANTI_CHEAT' ? (
                        <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      ) : activeMarker.kind === 'RUBRIC_MATCH' ? (
                        <Sparkles className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <p className="font-bold">
                          {MARKER_STYLES[activeMarker.kind].shortLabel} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatTimelineTime(activeMarker.startSec)}
                            {activeMarker.endSec > activeMarker.startSec
                              ? ` – ${formatTimelineTime(activeMarker.endSec)}`
                              : ''}
                          </span>
                        </p>
                        <p className="mt-0.5 font-semibold">{activeMarker.label}</p>
                        {activeMarker.quote ? (
                          <p className="mt-1 italic opacity-90">“{activeMarker.quote}”</p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>}

            {!compact && (isAudioUnreachable || hasPlaybackError || refreshError) ? (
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 py-1.5 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#eef7fd] disabled:opacity-50"
                >
                  <RefreshCw
                    className={
                      refreshingUrl ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'
                    }
                  />
                  {refreshingUrl ? 'Đang lấy liên kết…' : 'Tải liên kết âm thanh'}
                </button>
              ) : undefined
            }
          />
        )}

        {!compact && <details className="rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
          <summary className="cursor-pointer text-xs font-bold tracking-[0.08em] text-[#1E3A5F] uppercase">
            Mã đối chiếu bản ghi âm
          </summary>
          <p className="mt-1 text-xs text-[#1E3A5F]">
            Mã này giúp kiểm tra xem tệp ghi âm có bị thay đổi hay không.
          </p>
          <p className="mt-1 font-mono text-xs leading-relaxed break-all text-[#1E3A5F]">
            {effectiveHash ?? 'Chưa có mã đối chiếu.'}
          </p>
        </details>}
      </div>
    </section>
  )
}

export { WaveformPlayer as AudioPlayer }
