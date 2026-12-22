import { formatViDateTime } from '@/lib/formatViDateTime'
export const CHECK_IN_PHOTO_MAX_WIDTH = 640
export const CHECK_IN_PHOTO_MAX_HEIGHT = 480
export const CHECK_IN_PHOTO_MAX_BYTES = 1_048_576
export const CHECK_IN_PHOTO_DEFAULT_QUALITY = 0.82
export const CHECK_IN_PHOTO_FALLBACK_QUALITY = 0.65
export const VIDEO_HAVE_CURRENT_DATA = 2

export function isVideoFrameReady(
  video: Pick<HTMLVideoElement, 'readyState' | 'videoWidth' | 'videoHeight'> | null | undefined,
): boolean {
  if (!video) return false
  return (
    Number.isFinite(video.readyState) &&
    video.readyState >= VIDEO_HAVE_CURRENT_DATA &&
    Number.isFinite(video.videoWidth) &&
    video.videoWidth > 0 &&
    Number.isFinite(video.videoHeight) &&
    video.videoHeight > 0
  )
}

export interface CapturedCheckInPhoto {
  blob: Blob
  width: number
  height: number
  qualityUsed: number
}

export interface MappedCameraError {
  code: string
  message: string
  isUnavailable: boolean
}

export function isCameraApiAvailable(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function'
  )
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream || typeof stream.getTracks !== 'function') return
  for (const track of stream.getTracks()) {
    try {
      track.stop()
    } catch {
      // Bỏ qua lỗi khi track đã dừng trước đó.
    }
  }
}

export function mapCameraErrorMessage(error: unknown): MappedCameraError {
  const errName =
    typeof error === 'object' && error !== null && 'name' in error && typeof error.name === 'string'
      ? error.name.trim()
      : ''

  switch (errName) {
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return {
        code: errName,
        message: 'Không tìm thấy camera (webcam) trên thiết bị này.',
        isUnavailable: true,
      }
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return {
        code: errName,
        message: 'Trình duyệt đã bị từ chối quyền truy cập camera. Hãy cấp quyền camera rồi thử lại.',
        isUnavailable: true,
      }
    case 'NotReadableError':
    case 'TrackStartError':
      return {
        code: errName,
        message:
          'Camera đang được sử dụng bởi ứng dụng khác hoặc bị khóa phần cứng. Hãy đóng ứng dụng khác rồi thử lại.',
        isUnavailable: true,
      }
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return {
        code: errName,
        message: 'Camera không đáp ứng cấu hình hình ảnh yêu cầu. Vui lòng thử lại hoặc báo Giám thị.',
        isUnavailable: true,
      }
    case 'SecurityError':
      return {
        code: errName,
        message: 'Trình duyệt chặn camera do kết nối chưa an toàn (cần HTTPS hoặc localhost).',
        isUnavailable: true,
      }
    case 'AbortError':
      return {
        code: errName,
        message: 'Quá trình khởi động camera đã bị gián đoạn. Vui lòng thử mở lại.',
        isUnavailable: true,
      }
    default: {
      const fallbackMessage =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : 'Không thể khởi động camera trên thiết bị này.'
      return {
        code: errName || 'CAMERA_ERROR',
        message: fallbackMessage,
        isUnavailable: true,
      }
    }
  }
}

function computeBoundedDimensions(
  sourceWidth: number,
  sourceHeight: number,
  maxWidth: number,
  maxHeight: number,
): { width: number; height: number } {
  const safeWidth = Number.isFinite(sourceWidth) && sourceWidth > 0 ? sourceWidth : maxWidth
  const safeHeight = Number.isFinite(sourceHeight) && sourceHeight > 0 ? sourceHeight : maxHeight
  const scale = Math.min(1, maxWidth / safeWidth, maxHeight / safeHeight)
  return {
    width: Math.max(1, Math.round(safeWidth * scale)),
    height: Math.max(1, Math.round(safeHeight * scale)),
  }
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    if (typeof canvas.toBlob !== 'function') {
      reject(new Error('Trình duyệt không hỗ trợ xuất ảnh JPEG từ khung hình camera.'))
      return
    }
    canvas.toBlob(
      (blob) => {
        if (!blob || blob.size === 0) {
          reject(new Error('Không thể chụp ảnh từ khung hình camera. Vui lòng thử lại.'))
          return
        }
        resolve(blob)
      },
      'image/jpeg',
      quality,
    )
  })
}

export async function captureVideoFrameAsJpeg(
  video: HTMLVideoElement,
  options?: {
    maxWidth?: number
    maxHeight?: number
    quality?: number
    fallbackQuality?: number
    maxBytes?: number
  },
): Promise<CapturedCheckInPhoto> {
  const maxWidth = options?.maxWidth ?? CHECK_IN_PHOTO_MAX_WIDTH
  const maxHeight = options?.maxHeight ?? CHECK_IN_PHOTO_MAX_HEIGHT
  const primaryQuality = options?.quality ?? CHECK_IN_PHOTO_DEFAULT_QUALITY
  const fallbackQuality = options?.fallbackQuality ?? CHECK_IN_PHOTO_FALLBACK_QUALITY
  const maxBytes = options?.maxBytes ?? CHECK_IN_PHOTO_MAX_BYTES

  if (!isVideoFrameReady(video)) {
    throw new Error('Camera chưa sẵn sàng khung hình thật. Vui lòng đợi hình hiển thị rõ rồi chụp lại.')
  }

  const { width, height } = computeBoundedDimensions(
    video.videoWidth,
    video.videoHeight,
    maxWidth,
    maxHeight,
  )

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    throw new Error('Không thể khởi tạo khung xử lý ảnh từ trình duyệt.')
  }
  context.drawImage(video, 0, 0, width, height)

  let qualityUsed = primaryQuality
  let blob = await canvasToJpegBlob(canvas, primaryQuality)

  if (blob.size > maxBytes) {
    qualityUsed = fallbackQuality
    blob = await canvasToJpegBlob(canvas, fallbackQuality)
  }

  if (blob.size > maxBytes) {
    throw new Error('Ảnh chụp vượt quá dung lượng tối đa 1 MB. Vui lòng thử chụp lại.')
  }

  return {
    blob,
    width,
    height,
    qualityUsed,
  }
}

export function formatCheckInPhotoTime(isoUtc?: string | null): string {
  if (!isoUtc) return 'Chưa rõ thời điểm'
  const parsed = new Date(isoUtc)
  if (Number.isNaN(parsed.getTime())) return isoUtc
  return formatViDateTime(parsed, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
}

export function formatShortSha256(sha256?: string | null): string {
  const trimmed = sha256?.trim()
  if (!trimmed) return '—'
  return trimmed.length > 16 ? `${trimmed.slice(0, 12)}…${trimmed.slice(-4)}` : trimmed
}
