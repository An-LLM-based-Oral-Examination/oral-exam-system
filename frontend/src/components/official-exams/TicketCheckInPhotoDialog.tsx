import { RefreshButton } from '@/components/common/RefreshButton'
import { useEffect, useState } from 'react'
import { AlertTriangle, Camera, Clock3, LoaderCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { officialExamService } from '@/services/officialExam.service'
import type { CheckInPhotoUrlResponse } from '@/types/officialExam.types'
import { formatCheckInPhotoTime, formatShortSha256 } from '@/lib/checkInPhotoCapture'
import { userMessage } from '@/lib/userMessage'

export interface TicketCheckInPhotoTarget {
  ticketId: string
  studentCode?: string | null
  fullName?: string | null
  seatNumber?: number | null
  capturedAtUtc?: string | null
}

interface TicketCheckInPhotoDialogProps {
  showTechnicalDetails?: boolean
  open: boolean
  target: TicketCheckInPhotoTarget | null
  onClose: () => void
  fetchPhotoUrl?: (ticketId: string, signal?: AbortSignal) => Promise<CheckInPhotoUrlResponse>
}

function resolvePhotoFetchError(error: unknown): string {
  const status =
    typeof error === 'object' && error !== null
      ? ((error as { status?: unknown; response?: { status?: unknown } }).response?.status ??
        (error as { status?: unknown }).status)
      : undefined

  if (status === 404) {
    return 'Vé thi này chưa có ảnh xác thực khuôn mặt.'
  }
  if (status === 403) {
    return 'Bạn không có quyền xem ảnh xác thực của thí sinh này.'
  }
  if (status === 503) {
    return 'Dịch vụ lưu trữ ảnh tạm thời gián đoạn. Vui lòng thử lại sau giây lát.'
  }
  return userMessage(error, 'Không thể tải ảnh xác thực của thí sinh. Vui lòng thử lại.')
}

export function TicketCheckInPhotoDialog({
  showTechnicalDetails = true,
  open,
  target,
  onClose,
  fetchPhotoUrl,
}: TicketCheckInPhotoDialogProps) {
  const [photo, setPhoto] = useState<CheckInPhotoUrlResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [errorState, setErrorState] = useState<{ ticketId: string; message: string } | null>(null)
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const ticketId = target?.ticketId ?? ''

  useEffect(() => {
    if (!open || !ticketId) return

    const controller = new AbortController()
    let active = true
    const loader =
      fetchPhotoUrl ??
      ((id: string, signal?: AbortSignal) => officialExamService.getCheckInPhotoUrl(id, signal))

    const loadPhoto = async () => {
      setLoading(true)
      setErrorState(null)
      setFailedPhotoUrl(null)
      setPhoto(null)
      try {
        const result = await loader(ticketId, controller.signal)
        if (!active || controller.signal.aborted) return
        setPhoto(result)
      } catch (fetchError) {
        if (!active || controller.signal.aborted) return
        setErrorState({ ticketId, message: resolvePhotoFetchError(fetchError) })
      } finally {
        if (active && !controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    const timer = window.setTimeout(() => {
      void loadPhoto()
    }, 0)

    return () => {
      active = false
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [fetchPhotoUrl, open, reloadNonce, ticketId])

  if (!open || !target) return null

  const activePhoto = photo && photo.ticketId === ticketId ? photo : null
  const error = errorState && errorState.ticketId === ticketId ? errorState.message : ''
  const imageLoadFailed = Boolean(
    activePhoto?.previewUrl && failedPhotoUrl === activePhoto.previewUrl,
  )
  const isWaitingForPhoto = loading || (!activePhoto && !error)

  const seatLabel =
    typeof target.seatNumber === 'number' && target.seatNumber > 0
      ? `Ghế #${String(target.seatNumber).padStart(2, '0')}`
      : null
  const displayName = target.fullName?.trim() || target.studentCode?.trim() || 'Thí sinh'
  const capturedAt = activePhoto?.capturedAtUtc || target.capturedAtUtc || null

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      variant="calm"
      align="center"
      size="md"
      icon={Camera}
      eyebrow="ẢNH XÁC THỰC KHUÔN MẶT"
      title={displayName}
      headerExtra={seatLabel ? <span className={ds.infoChip}>{seatLabel}</span> : undefined}
      footer={
        <DialogFooter variant="calm">
          <RefreshButton
            label="Làm mới ảnh"
            onClick={() => setReloadNonce((n) => n + 1)}
            busy={loading}
          />
          <button type="button" onClick={onClose} className={ds.primaryButton}>
            Đóng
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-2.5 text-xs text-[#1E3A5F]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <strong className="text-[#0F2854]">MSSV:</strong>{' '}
              <span className="font-mono font-semibold">{target.studentCode || '—'}</span>
            </span>
            {seatLabel ? (
              <span>
                <strong className="text-[#0F2854]">Vị trí:</strong> {seatLabel}
              </span>
            ) : null}
          </div>
          {capturedAt ? (
            <span className="inline-flex items-center gap-1 font-medium">
              <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
              {formatCheckInPhotoTime(capturedAt)}
            </span>
          ) : null}
        </div>

        {isWaitingForPhoto ? (
          <div className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-6 text-center">
            <LoaderCircle className="size-7 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
            <p className="text-xs font-semibold text-[#1E3A5F]">
              Đang tải ảnh xác thực từ máy chủ lưu trữ…
            </p>
          </div>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] p-6 text-center"
          >
            <AlertTriangle className="size-7 text-[#a43c47]" aria-hidden="true" />
            <p className="max-w-sm text-sm font-semibold text-[#a43c47]">{error}</p>
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className={ds.outlineButton}
            >
              <RefreshCw className="size-4" /> Thử lại
            </button>
          </div>
        ) : activePhoto?.previewUrl ? (
          <div className="space-y-2.5">
            {imageLoadFailed ? (
              <div
                role="alert"
                className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] p-6 text-center"
              >
                <AlertTriangle className="size-7 text-[#a43c47]" aria-hidden="true" />
                <p className="max-w-sm text-sm font-semibold text-[#a43c47]">
                  Không hiển thị được tệp ảnh. Liên kết tạm có thể đã hết hạn — vui lòng bấm Thử
                  lại.
                </p>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className={ds.outlineButton}
                >
                  <RefreshCw className="size-4" /> Thử lại
                </button>
              </div>
            ) : (
              <div className="overflow-hidden rounded-xl border border-[#9EB7D2] bg-[#0F2854]/5">
                <img
                  src={activePhoto.previewUrl}
                  alt={`Ảnh xác thực khuôn mặt của ${displayName}`}
                  onError={() => setFailedPhotoUrl(activePhoto.previewUrl)}
                  className="aspect-[4/3] max-h-[380px] w-full object-contain"
                />
              </div>
            )}

            {showTechnicalDetails && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3.5 py-2 text-[11px] text-[#1E3A5F]">
                <span
                  className="inline-flex items-center gap-1.5 font-mono"
                  title={activePhoto.sha256 || undefined}
                >
                  <ShieldCheck className="size-3.5 text-[#14765e]" aria-hidden="true" />
                  SHA-256: {formatShortSha256(activePhoto.sha256)}
                </span>
                <span>Liên kết bảo mật tạm thời (hết hạn sau 5 phút)</span>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </FormDialog>
  )
}
