import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Eye,
  LoaderCircle,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react'
import { kioskExamService } from '@/services/kioskExam.service'
import type {
  CheckInPhotoPolicy,
  DirectCheckInVerificationStatus,
  KioskRequestHeaders,
  TicketCheckInPhotoResponse,
} from '@/types/kiosk.types'
import {
  captureVideoFrameAsJpeg,
  formatCheckInPhotoTime,
  isCameraApiAvailable,
  isVideoFrameReady,
  mapCameraErrorMessage,
  stopMediaStream,
  type MappedCameraError,
} from '@/lib/checkInPhotoCapture'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'

export type CheckInPhotoCameraPhase =
  | 'confirmed'
  | 'idle'
  | 'starting'
  | 'streaming'
  | 'uploading'
  | 'unavailable'

export interface CheckInPhotoPreCheckCardProps {
  ticketId: string
  hasCheckInPhoto: boolean
  capturedAtUtc?: string | null
  requireCheckInPhoto: boolean
  checkInPhotoPolicy?: CheckInPhotoPolicy
  directCheckInVerificationStatus?: DirectCheckInVerificationStatus
  autoStartCamera: boolean
  disabled?: boolean
  fallbackConfirmed: boolean
  headers?: KioskRequestHeaders
  onPhotoUploaded: (response: TicketCheckInPhotoResponse) => void
  onConfirmCameraUnavailable: (details: string) => Promise<void>
  onRequestDirectCheckInVerification?: (reason: string) => Promise<void>
  onRefreshDirectVerification?: () => Promise<void>
  onOpenSavedPhoto?: () => void
  onPhaseChange?: (phase: CheckInPhotoCameraPhase) => void
}

function mapUploadErrorMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null
      ? String(
          (error as { errorCode?: unknown; code?: unknown; response?: { data?: { errorCode?: unknown; code?: unknown } } }).response?.data?.errorCode ??
            (error as { errorCode?: unknown; code?: unknown; response?: { data?: { errorCode?: unknown; code?: unknown } } }).response?.data?.code ??
            (error as { errorCode?: unknown; code?: unknown }).errorCode ??
            (error as { errorCode?: unknown; code?: unknown }).code ??
            '',
        )
          .trim()
          .toUpperCase()
      : ''

  if (code === 'CHECK_IN_PHOTO_REQUIRED') {
    return 'Ảnh chụp không hợp lệ hoặc bị trống. Vui lòng chụp lại.'
  }
  if (code === 'TICKET_CHECK_IN_PHOTO_LOCKED') {
    return 'Vé thi đã nộp bài hoặc bị khóa nên không thể cập nhật ảnh xác thực.'
  }
  if (code === 'PAYLOAD_TOO_LARGE') {
    return 'Ảnh chụp vượt quá dung lượng tối đa 1 MB. Vui lòng chụp lại.'
  }
  if (code === 'UNSUPPORTED_IMAGE_MEDIA_TYPE') {
    return 'Định dạng ảnh không được hỗ trợ (chỉ chấp nhận JPEG/WebP). Vui lòng chụp lại.'
  }
  if (code === 'KIOSK_UPGRADE_REQUIRED') {
    return 'Phiên bản Kiosk đã cũ. Vui lòng tải lại hoặc cập nhật phiên bản mới nhất.'
  }
  return userMessage(error, 'Không thể tải ảnh xác thực lên máy chủ. Vui lòng thử chụp lại.')
}

export function CheckInPhotoPreCheckCard({
  ticketId,
  hasCheckInPhoto,
  capturedAtUtc,
  requireCheckInPhoto,
  checkInPhotoPolicy,
  directCheckInVerificationStatus = 'NONE',
  autoStartCamera,
  disabled = false,
  fallbackConfirmed,
  headers,
  onPhotoUploaded,
  onConfirmCameraUnavailable,
  onRequestDirectCheckInVerification,
  onRefreshDirectVerification,
  onOpenSavedPhoto,
  onPhaseChange,
}: CheckInPhotoPreCheckCardProps) {
  const effectivePolicy: CheckInPhotoPolicy =
    checkInPhotoPolicy ?? (requireCheckInPhoto ? 'REQUIRED_PHOTO_ONLY' : 'DISABLED')
  const allowProctorFallback = effectivePolicy === 'REQUIRED_WITH_PROCTOR_FALLBACK'
  const isDirectConfirmed = directCheckInVerificationStatus === 'CONFIRMED'
  const isDirectPending = directCheckInVerificationStatus === 'PENDING'
  const cameraSupported = isCameraApiAvailable()
  const [retaking, setRetaking] = useState(false)
  const [phase, setPhase] = useState<CheckInPhotoCameraPhase>(() =>
    hasCheckInPhoto ? 'confirmed' : cameraSupported ? 'idle' : 'unavailable',
  )
  const [cameraError, setCameraError] = useState<MappedCameraError | null>(() =>
    !hasCheckInPhoto && !cameraSupported
      ? {
          code: 'MEDIA_DEVICES_UNAVAILABLE',
          message: 'Trình duyệt hiện tại chưa hỗ trợ hoặc không tìm thấy camera (webcam).',
          isUnavailable: true,
        }
      : null,
  )
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null)
  const [fallbackBlobPreviewUrl, setFallbackBlobPreviewUrl] = useState<string | null>(null)
  const [localCapturedAt, setLocalCapturedAt] = useState<string | null>(null)
  const [confirmingFallback, setConfirmingFallback] = useState(false)
  const [videoFrameReady, setVideoFrameReady] = useState(false)

  const effectivePhase: CheckInPhotoCameraPhase =
    hasCheckInPhoto && !retaking ? 'confirmed' : phase
  const effectiveCapturedAt = localCapturedAt ?? capturedAtUtc ?? null
  const activePreviewUrl = localPreviewUrl ?? fallbackBlobPreviewUrl

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const mountedRef = useRef(true)
  const requestSeqRef = useRef(0)
  const autoStartAttemptedTicketRef = useRef<string | null>(null)
  const captureInFlightRef = useRef(false)
  const blobObjectUrlRef = useRef<string | null>(null)
  const retakingRef = useRef(false)

  const revokeFallbackBlobPreview = useCallback(() => {
    if (blobObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(blobObjectUrlRef.current)
      } catch {
        // Bỏ qua nếu môi trường không hỗ trợ revokeObjectURL.
      }
      blobObjectUrlRef.current = null
    }
  }, [])

  const syncVideoFrameReady = useCallback(() => {
    if (isVideoFrameReady(videoRef.current)) {
      setVideoFrameReady(true)
    }
  }, [])

  const stopCamera = useCallback(() => {
    requestSeqRef.current += 1
    if (streamRef.current) {
      stopMediaStream(streamRef.current)
      streamRef.current = null
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null
      } catch {
        // Bỏ qua trong môi trường test không hỗ trợ srcObject setter.
      }
    }
  }, [])

  const startCamera = useCallback(async () => {
    if (disabled) return
    setUploadError(null)
    if (!isCameraApiAvailable()) {
      stopCamera()
      const mapped: MappedCameraError = {
        code: 'MEDIA_DEVICES_UNAVAILABLE',
        message: 'Trình duyệt hiện tại chưa hỗ trợ hoặc không tìm thấy camera (webcam).',
        isUnavailable: true,
      }
      setCameraError(mapped)
      setPhase('unavailable')
      return
    }

    stopCamera()
    const seq = ++requestSeqRef.current
    setVideoFrameReady(false)
    setCameraError(null)
    setPhase('starting')

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          facingMode: 'user',
        },
      })
      if (!mountedRef.current || seq !== requestSeqRef.current) {
        stopMediaStream(stream)
        return
      }
      streamRef.current = stream
      setPhase('streaming')
    } catch (err) {
      if (!mountedRef.current || seq !== requestSeqRef.current) return
      stopCamera()
      setCameraError(mapCameraErrorMessage(err))
      setPhase('unavailable')
    }
  }, [disabled, stopCamera])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopCamera()
      revokeFallbackBlobPreview()
    }
  }, [revokeFallbackBlobPreview, stopCamera])

  useEffect(() => {
    if (effectivePhase !== 'streaming' || !videoRef.current || !streamRef.current) return
    const videoEl = videoRef.current
    try {
      videoEl.srcObject = streamRef.current
    } catch {
      // Bỏ qua trong môi trường jsdom không hỗ trợ srcObject.
    }
    if (typeof videoEl.play === 'function') {
      const playResult = videoEl.play()
      if (playResult && typeof playResult.then === 'function') {
        void playResult
          .then(() => {
            if (mountedRef.current && isVideoFrameReady(videoRef.current)) {
              setVideoFrameReady(true)
            }
          })
          .catch(() => undefined)
      }
    }
    const readyCheckTimer = window.setTimeout(() => {
      if (mountedRef.current && isVideoFrameReady(videoRef.current)) {
        setVideoFrameReady(true)
      }
    }, 0)
    return () => {
      window.clearTimeout(readyCheckTimer)
    }
  }, [effectivePhase])

  useEffect(() => {
    if (effectivePhase !== 'streaming' || videoFrameReady) return
    const pollId = window.setInterval(() => {
      if (mountedRef.current && isVideoFrameReady(videoRef.current)) {
        setVideoFrameReady(true)
      }
    }, 200)
    return () => {
      window.clearInterval(pollId)
    }
  }, [effectivePhase, videoFrameReady])

  useEffect(() => {
    if (hasCheckInPhoto && !retaking && !retakingRef.current) {
      stopCamera()
    }
  }, [hasCheckInPhoto, retaking, stopCamera])

  useEffect(() => {
    if (
      autoStartCamera &&
      !disabled &&
      !hasCheckInPhoto &&
      !fallbackConfirmed &&
      cameraSupported &&
      autoStartAttemptedTicketRef.current !== ticketId
    ) {
      autoStartAttemptedTicketRef.current = ticketId
      void startCamera()
    }
  }, [
    autoStartCamera,
    cameraSupported,
    disabled,
    fallbackConfirmed,
    hasCheckInPhoto,
    startCamera,
    ticketId,
  ])

  useEffect(() => {
    if (disabled && streamRef.current) {
      stopCamera()
    }
  }, [disabled, stopCamera])

  useEffect(() => {
    onPhaseChange?.(effectivePhase)
  }, [effectivePhase, onPhaseChange])

  const handleCapture = async () => {
    if (
      !videoRef.current ||
      disabled ||
      effectivePhase !== 'streaming' ||
      !videoFrameReady ||
      captureInFlightRef.current
    ) {
      return
    }
    captureInFlightRef.current = true
    setUploadError(null)
    try {
      const captured = await captureVideoFrameAsJpeg(videoRef.current)
      // CRITICAL: Tắt đèn webcam ngay lập tức sau khi chụp khung hình.
      stopCamera()
      setVideoFrameReady(false)
      if (!mountedRef.current) return
      setPhase('uploading')

      const response = await kioskExamService.uploadCheckInPhoto(ticketId, captured.blob, headers)
      if (!mountedRef.current) return

      revokeFallbackBlobPreview()
      let nextBlobPreviewUrl: string | null = null
      if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          nextBlobPreviewUrl = URL.createObjectURL(captured.blob)
          blobObjectUrlRef.current = nextBlobPreviewUrl
        } catch {
          nextBlobPreviewUrl = null
        }
      }

      setFallbackBlobPreviewUrl(nextBlobPreviewUrl)
      setLocalPreviewUrl(response.previewUrl || null)
      setLocalCapturedAt(response.capturedAtUtc || new Date().toISOString())
      retakingRef.current = false
      setRetaking(false)
      setCameraError(null)
      setUploadError(null)
      setPhase('confirmed')
      onPhotoUploaded(response)
    } catch (captureOrUploadError) {
      stopCamera()
      setVideoFrameReady(false)
      if (!mountedRef.current) return
      setUploadError(mapUploadErrorMessage(captureOrUploadError))
      setPhase(hasCheckInPhoto ? 'confirmed' : 'idle')
      retakingRef.current = false
      setRetaking(false)
    } finally {
      captureInFlightRef.current = false
    }
  }

  const handleStartRetake = () => {
    if (disabled) return
    retakingRef.current = true
    setRetaking(true)
    setUploadError(null)
    void startCamera()
  }

  const handleCancelRetake = () => {
    retakingRef.current = false
    stopCamera()
    setVideoFrameReady(false)
    setRetaking(false)
    setUploadError(null)
    setCameraError(null)
    setPhase(hasCheckInPhoto ? 'confirmed' : cameraSupported ? 'idle' : 'unavailable')
  }

  const handleContinueWithoutCamera = async () => {
    if (disabled || confirmingFallback) return
    stopCamera()
    setVideoFrameReady(false)
    setConfirmingFallback(true)
    try {
      const reason = cameraError
        ? `${cameraError.code}: ${cameraError.message}`
        : 'CameraUnavailable: Thiết bị không phát hiện hoặc lỗi camera tại bước Pre-Check.'
      if (requireCheckInPhoto && allowProctorFallback && onRequestDirectCheckInVerification) {
        await onRequestDirectCheckInVerification(reason)
      } else if (!requireCheckInPhoto) {
        await onConfirmCameraUnavailable(reason)
      }
    } finally {
      if (mountedRef.current) {
        setConfirmingFallback(false)
      }
    }
  }

  const isConfirmedView = effectivePhase === 'confirmed' && hasCheckInPhoto && !retaking

  return (
    <div
      className="mx-auto mt-5 max-w-xl rounded-2xl border border-[#9EB7D2] bg-white p-4 text-left shadow-xs"
      aria-label="Chụp ảnh xác thực khuôn mặt"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#E7F3FB] text-[#1C4D8D]">
            <Camera className="size-4" aria-hidden="true" />
          </span>
          <div>
            <h4 className="text-sm font-bold text-[#0F2854]">Chụp ảnh xác thực khuôn mặt</h4>
            <p className="text-[11px] font-medium text-[#1E3A5F]">
              Đối chiếu danh tính thí sinh với Giám thị &amp; Phòng Khảo thí (tắt camera ngay sau
              khi chụp).
            </p>
          </div>
        </div>

        {isConfirmedView ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2.5 py-1 text-xs font-bold text-[#14765e]">
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            Đã chụp ảnh xác thực
          </span>
        ) : isDirectConfirmed ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2.5 py-1 text-xs font-bold text-[#14765e]">
            <CheckCircle2 className="size-3.5" aria-hidden="true" />
            Giám thị đã xác minh trực tiếp
          </span>
        ) : isDirectPending ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]">
            <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
            Chờ Giám thị xác minh
          </span>
        ) : fallbackConfirmed && !requireCheckInPhoto ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#ead9ae] bg-[#fff9ec] px-2.5 py-1 text-xs font-bold text-[#8a5d17]">
            <AlertTriangle className="size-3.5" aria-hidden="true" />
            Đã ghi nhận thiếu camera
          </span>
        ) : requireCheckInPhoto ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#f3c2c8] bg-[#fff5f6] px-2.5 py-1 text-xs font-bold text-[#a43c47]">
            Bắt buộc
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-[#F4FBFD] px-2.5 py-1 text-xs font-bold text-[#1C4D8D]">
            Bước Pre-Check
          </span>
        )}
      </div>

      {uploadError ? (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-3 py-2 text-xs font-semibold text-[#a43c47]"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{uploadError}</span>
        </div>
      ) : null}

      {!isConfirmedView && (isDirectConfirmed || isDirectPending) ? (
        <div
          className={cn(
            'mt-3 space-y-2.5 rounded-xl border px-3.5 py-3 text-xs',
            isDirectConfirmed
              ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
              : 'border-[#ead9ae] bg-[#fff9ec] text-[#855209]',
          )}
        >
          <p className="font-bold">
            {isDirectConfirmed
              ? 'Giám thị đã xác nhận đối chiếu thẻ SV/CCCD trực tiếp. Bạn có thể tiếp tục bắt đầu làm bài.'
              : 'Đã gửi yêu cầu Giám thị xác minh trực tiếp do không chụp được ảnh webcam. Vui lòng xuất trình thẻ SV/CCCD cho Giám thị phòng thi.'}
          </p>
          {isDirectPending ? (
            <div className="flex flex-wrap items-center gap-2">
              {onRefreshDirectVerification ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void onRefreshDirectVerification()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F4FBFD] disabled:opacity-50"
                >
                  <RefreshCw className="size-3.5" aria-hidden="true" />
                  Kiểm tra lại xác nhận của Giám thị
                </button>
              ) : null}
              {cameraSupported ? (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => void startCamera()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1E3A5F] transition enabled:hover:bg-[#F4FBFD] disabled:opacity-50"
                >
                  <Camera className="size-3.5" aria-hidden="true" />
                  Thử mở lại camera
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : isConfirmedView ? (
        <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3.5">
            {activePreviewUrl ? (
              <img
                src={activePreviewUrl}
                alt="Ảnh xác thực khuôn mặt vừa chụp"
                onError={() => {
                  if (localPreviewUrl) {
                    setLocalPreviewUrl(null)
                  } else {
                    setFallbackBlobPreviewUrl(null)
                  }
                }}
                className="aspect-[4/3] w-32 shrink-0 rounded-xl border-2 border-[#9EB7D2] bg-[#F4FBFD] object-cover shadow-xs sm:w-36"
              />
            ) : null}
            <div className="text-xs text-[#1E3A5F]">
              <p className="font-bold text-[#14765e]">Đã lưu ảnh xác thực an toàn.</p>
              {effectiveCapturedAt ? (
                <p className="mt-0.5 text-[11px]">
                  Thời điểm chụp: {formatCheckInPhotoTime(effectiveCapturedAt)}
                </p>
              ) : null}
              <p className="mt-1 text-[11px] font-medium text-[#1E3A5F]">
                Kiểm tra ảnh xem trước rõ mặt; nếu chưa ưng bạn có thể bấm Chụp lại trước khi vào
                thi.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onOpenSavedPhoto ? (
              <button
                type="button"
                disabled={disabled}
                onClick={onOpenSavedPhoto}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F4FBFD] disabled:opacity-50"
              >
                <Eye className="size-3.5" aria-hidden="true" />
                Xem ảnh đã chụp
              </button>
            ) : null}
            <button
              type="button"
              disabled={disabled}
              onClick={handleStartRetake}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#1C4D8D] bg-[#E7F3FB] px-3.5 text-xs font-bold text-[#0F2854] shadow-2xs transition enabled:hover:bg-[#D7F1F8] disabled:opacity-50"
            >
              <RefreshCw className="size-3.5" aria-hidden="true" />
              Chụp lại
            </button>
          </div>
        </div>
      ) : effectivePhase === 'starting' ? (
        <div className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] py-6 text-xs font-semibold text-[#1E3A5F]">
          <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
          Đang khởi động camera (640×480)…
        </div>
      ) : effectivePhase === 'uploading' ? (
        <div className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] py-6 text-xs font-semibold text-[#1E3A5F]">
          <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
          Đang tải ảnh xác thực lên máy chủ…
        </div>
      ) : effectivePhase === 'streaming' ? (
        <div className="mt-3 space-y-3">
          <div className="mx-auto max-w-[320px] overflow-hidden rounded-xl border border-[#9EB7D2] bg-[#0F2854]">
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={syncVideoFrameReady}
              onLoadedData={syncVideoFrameReady}
              onCanPlay={syncVideoFrameReady}
              onPlaying={syncVideoFrameReady}
              onResize={syncVideoFrameReady}
              aria-label="Khung xem trước camera xác thực"
              className="aspect-[4/3] w-full object-cover"
            />
          </div>
          {!videoFrameReady ? (
            <p
              role="status"
              className="flex items-center justify-center gap-1.5 text-center text-xs font-medium text-[#1E3A5F]"
            >
              <LoaderCircle className="size-3.5 animate-spin text-[#1C4D8D]" aria-hidden="true" />
              Đang chờ camera hiển thị khung hình rõ nét…
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              disabled={disabled || !videoFrameReady}
              onClick={() => void handleCapture()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#1C4D8D] px-4 text-xs font-bold text-white transition enabled:hover:bg-[#0F2854] disabled:opacity-50"
            >
              <Camera className="size-3.5" aria-hidden="true" />
              Chụp ảnh
            </button>
            {!videoFrameReady ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void startCamera()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F4FBFD] disabled:opacity-50"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Thử mở lại camera
              </button>
            ) : null}
            {!videoFrameReady && !requireCheckInPhoto && !fallbackConfirmed && !hasCheckInPhoto ? (
              <button
                type="button"
                disabled={disabled || confirmingFallback}
                onClick={() => void handleContinueWithoutCamera()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#d69e2e] bg-[#fff8e7] px-3 text-xs font-bold text-[#8a5d17] transition enabled:hover:bg-[#feefc7] disabled:opacity-50"
              >
                {confirmingFallback ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                )}
                Bỏ qua (máy lỗi / không có camera)
              </button>
            ) : null}
            {retaking && hasCheckInPhoto ? (
              <button
                type="button"
                disabled={disabled}
                onClick={handleCancelRetake}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1E3A5F] transition enabled:hover:bg-[#F4FBFD] disabled:opacity-50"
              >
                Hủy chụp lại
              </button>
            ) : null}
          </div>
        </div>
      ) : effectivePhase === 'unavailable' ? (
        <div className="mt-3 space-y-3">
          <div
            role="alert"
            className={cn(
              'flex items-start gap-2 rounded-xl border p-3 text-xs leading-relaxed',
              requireCheckInPhoto
                ? 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]'
                : 'border-[#ead9ae] bg-[#fff9ec] text-[#855209]',
            )}
          >
            {requireCheckInPhoto ? (
              <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            )}
            <div className="space-y-1">
              <p className="font-bold">
                {cameraError?.message || 'Không thể truy cập camera trên thiết bị này.'}
              </p>
              <p className="font-medium">
                {requireCheckInPhoto
                  ? allowProctorFallback
                    ? 'Nếu không có webcam hoặc không cấp quyền được camera, bạn có thể gửi yêu cầu Giám thị đối chiếu thẻ SV/CCCD trực tiếp.'
                    : 'Kỳ thi này bắt buộc chụp ảnh xác thực khuôn mặt trước khi vào làm bài. Vui lòng cấp quyền camera hoặc báo Giám thị đổi máy có webcam.'
                  : fallbackConfirmed
                    ? 'Hệ thống đã ghi nhận cảnh báo thiếu camera cho Giám thị đối chiếu thẻ SV trực tiếp. Bạn có thể tiếp tục bắt đầu làm bài.'
                    : 'Nếu thiết bị không có webcam hoặc không thể cấp quyền, bạn có thể xác nhận tiếp tục để Giám thị kiểm tra thẻ SV/CCCD trực tiếp.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {cameraSupported ? (
              <button
                type="button"
                disabled={disabled}
                onClick={() => void startCamera()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F4FBFD] disabled:opacity-50"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Thử mở lại camera
              </button>
            ) : null}

            {requireCheckInPhoto && allowProctorFallback && onRequestDirectCheckInVerification ? (
              <button
                type="button"
                disabled={disabled || confirmingFallback}
                onClick={() => void handleContinueWithoutCamera()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#d69e2e] bg-[#fff8e7] px-3 text-xs font-bold text-[#8a5d17] transition enabled:hover:bg-[#feefc7] disabled:opacity-50"
              >
                {confirmingFallback ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                )}
                Yêu cầu Giám thị xác minh trực tiếp
              </button>
            ) : null}

            {!requireCheckInPhoto && !fallbackConfirmed ? (
              <button
                type="button"
                disabled={disabled || confirmingFallback}
                onClick={() => void handleContinueWithoutCamera()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#d69e2e] bg-[#fff8e7] px-3 text-xs font-bold text-[#8a5d17] transition enabled:hover:bg-[#feefc7] disabled:opacity-50"
              >
                {confirmingFallback ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                )}
                Tiếp tục (Ghi nhận thiếu camera để Giám thị kiểm tra trực tiếp)
              </button>
            ) : null}

            {retaking && hasCheckInPhoto ? (
              <button
                type="button"
                disabled={disabled}
                onClick={handleCancelRetake}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#7290B0] bg-white px-3 text-xs font-bold text-[#1E3A5F] transition enabled:hover:bg-[#F4FBFD]"
              >
                Dùng lại ảnh đã chụp
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-3">
          <p className="text-xs font-medium text-[#1E3A5F]">
            Mở webcam để chụp một ảnh chân dung rõ mặt trước khi vào bài thi.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={disabled}
              onClick={() => void startCamera()}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#1C4D8D] px-3.5 text-xs font-bold text-white transition enabled:hover:bg-[#0F2854] disabled:opacity-50"
            >
              <Camera className="size-3.5" aria-hidden="true" />
              Mở camera chụp ảnh
            </button>
            {!requireCheckInPhoto && !fallbackConfirmed && !hasCheckInPhoto ? (
              <button
                type="button"
                disabled={disabled || confirmingFallback}
                onClick={() => void handleContinueWithoutCamera()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-[#d69e2e] bg-[#fff8e7] px-3 text-xs font-bold text-[#8a5d17] transition enabled:hover:bg-[#feefc7] disabled:opacity-50"
              >
                {confirmingFallback ? (
                  <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-3.5" aria-hidden="true" />
                )}
                Bỏ qua (máy lỗi / không có camera)
              </button>
            ) : null}
          </div>
        </div>
      )}
    </div>
  )
}
