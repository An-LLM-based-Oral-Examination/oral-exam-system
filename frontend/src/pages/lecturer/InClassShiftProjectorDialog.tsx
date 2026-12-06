import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  Clock3,
  KeyRound,
  LoaderCircle,
  Presentation,
  RefreshCw,
  Shield,
  UsersRound,
  X,
} from 'lucide-react'
import { scheduleUi } from '@/lib/scheduleUi'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { overlay } from '@/design/system'
import { inClassShiftService } from '@/services/inClassShift.service'
import type { ActiveTotpPassword, InClassShift } from '@/types/inClassShift.types'
import { formatDifficultyListLabel, formatPoolModeLabel } from '@/utils/inClassShiftPool'

type OtpDisplayState = ActiveTotpPassword & { fetchedAtMs: number }

function toOtpDisplayState(password: ActiveTotpPassword, fetchedAtMs = Date.now()): OtpDisplayState {
  const initialRemaining =
    Number.isFinite(password.remainingSeconds) && password.remainingSeconds >= 0
      ? password.remainingSeconds
      : Math.max(0, Math.ceil((new Date(password.expiresAt).getTime() - fetchedAtMs) / 1000))
  return {
    ...password,
    remainingSeconds: initialRemaining,
    fetchedAtMs,
  }
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không tải được mã vào phòng. Vui lòng thử lại.')
}

/** Popup chiếu mã vào phòng cho sinh viên vào ca. */
export function InClassShiftProjectorDialog({
  open,
  shiftId,
  onClose,
}: {
  open: boolean
  shiftId: string | null
  onClose: () => void
}) {
  const [shift, setShift] = useState<InClassShift | null>(null)
  const [otp, setOtp] = useState<OtpDisplayState | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [nowMs, setNowMs] = useState(0)
  const mountedRef = useRef(true)
  const sessionEpochRef = useRef(0)
  const activeShiftIdRef = useRef<string | null>(null)
  const isOpenRef = useRef(open)
  const isRefreshingRef = useRef(false)
  const lastRefreshedFetchedAtRef = useRef(0)
  const lastRefreshAttemptAtRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      sessionEpochRef.current += 1
    }
  }, [])

  useEffect(() => {
    isOpenRef.current = open
    activeShiftIdRef.current = open ? shiftId : null
    sessionEpochRef.current += 1
    isRefreshingRef.current = false
  }, [open, shiftId])

  const refreshPassword = useCallback(
    async (manual = false) => {
      if (!shiftId || !isOpenRef.current || isRefreshingRef.current) return
      const targetShiftId = shiftId
      const epoch = sessionEpochRef.current
      isRefreshingRef.current = true
      if (manual) {
        lastRefreshedFetchedAtRef.current = 0
      }
      try {
        const password = await inClassShiftService.getActivePassword(targetShiftId)
        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionEpochRef.current !== epoch ||
          activeShiftIdRef.current !== targetShiftId
        ) {
          return
        }
        setOtp(toOtpDisplayState(password))
        setError('')
      } catch (loadError) {
        if (
          !mountedRef.current ||
          !isOpenRef.current ||
          sessionEpochRef.current !== epoch ||
          activeShiftIdRef.current !== targetShiftId
        ) {
          return
        }
        setOtp(null)
        setError(getErrorMessage(loadError))
      } finally {
        if (sessionEpochRef.current === epoch) {
          isRefreshingRef.current = false
        }
      }
    },
    [shiftId],
  )

  useEffect(() => {
    if (!open || !shiftId) return
    let cancelled = false
    const cancelBoot = scheduleUi(() => {
      setLoading(true)
      setError('')
      setOtp(null)
      setShift(null)
      lastRefreshedFetchedAtRef.current = 0
      lastRefreshAttemptAtRef.current = 0
      void (async () => {
        try {
          const [shiftResult, password] = await Promise.all([
            inClassShiftService.getShift(shiftId),
            inClassShiftService.getActivePassword(shiftId),
          ])
          if (cancelled) return
          setShift(shiftResult)
          setOtp(toOtpDisplayState(password))
        } catch (bootError) {
          if (!cancelled) setError(getErrorMessage(bootError))
        } finally {
          if (!cancelled) setLoading(false)
        }
      })()
    })
    return () => {
      cancelled = true
      cancelBoot()
    }
  }, [open, shiftId])

  useEffect(() => {
    if (!open) return
    const unlock = lockBodyScroll()
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      unlock()
      window.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  const otpFetchedAtMs = otp?.fetchedAtMs ?? 0
  useEffect(() => {
    if (!open) return
    const syncNow = () => setNowMs(Date.now())
    const initTimer = window.setTimeout(syncNow, 0)
    const timer = window.setInterval(syncNow, 1000)
    return () => {
      window.clearTimeout(initTimer)
      window.clearInterval(timer)
    }
  }, [open, otpFetchedAtMs])

  useEffect(() => {
    if (!open || !otp || nowMs <= 0) return
    const elapsed = Math.max(0, Math.floor((nowMs - otp.fetchedAtMs) / 1000))
    const remaining = Math.max(0, otp.remainingSeconds - elapsed)
    if (remaining > 0) return
    if (isRefreshingRef.current) return
    if (lastRefreshedFetchedAtRef.current === otp.fetchedAtMs) return
    if (nowMs - lastRefreshAttemptAtRef.current < 3000) return

    lastRefreshedFetchedAtRef.current = otp.fetchedAtMs
    lastRefreshAttemptAtRef.current = nowMs
    return scheduleUi(() => {
      void refreshPassword()
    })
  }, [nowMs, otp, open, refreshPassword])

  if (!open) return null

  const elapsedSeconds =
    otp && nowMs > 0 ? Math.max(0, Math.floor((nowMs - otp.fetchedAtMs) / 1000)) : 0
  const remainingSeconds = otp ? Math.max(0, otp.remainingSeconds - elapsedSeconds) : 0
  const rotationTotal = shift?.passwordRotationSeconds || 300
  const progress = Math.min(100, Math.max(0, (remainingSeconds / rotationTotal) * 100))

  return (
    <div
      className={cn(overlay.scrim, overlay.z.modal, 'bg-[#0F2854]/55')}
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Chiếu mã vào phòng ca thi"
        className="flex max-h-[min(92dvh,720px)] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-[#7290B0] bg-[linear-gradient(160deg,#0F2854_0%,#163E74_58%,#1C4D8D_100%)] text-white shadow-[0_28px_80px_rgba(15,40,84,0.35)] sm:rounded-3xl"
      >
        <header className="shrink-0 border-b border-white/15 px-5 py-4 sm:px-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-white/15 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]">
                <Presentation className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-bold tracking-[0.1em] text-[#BDE8F5] uppercase">
                  Chiếu mã vào lớp
                </p>
                <h2 className="mt-0.5 truncate text-xl font-bold tracking-[-0.03em]">
                  {shift?.title ?? 'Ca thi trên lớp'}
                </h2>
              </div>
            </div>
            <button
              type="button"
              aria-label="Đóng"
              onClick={onClose}
              className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-white/60 bg-white/10 text-white transition hover:bg-white/20"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/60 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white">
              <UsersRound className="size-3.5 shrink-0 text-[#BDE8F5]" aria-hidden="true" />
              <span className="truncate">
                {shift ? `${shift.className}${shift.courseCode ? ` · ${shift.courseCode}` : ''}` : 'Đang tải lớp...'}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/60 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white">
              <Clock3 className="size-3.5 shrink-0 text-[#BDE8F5]" aria-hidden="true" />
              Xoay mỗi {Math.round(rotationTotal / 60)} phút
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/60 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white">
              <KeyRound className="size-3.5 shrink-0 text-[#BDE8F5]" aria-hidden="true" />
              6 ký tự
            </span>
            {shift && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/60 bg-white/10 px-2.5 py-1 text-xs font-semibold text-white tabular-nums">
                {shift.questionCount} câu/SV ·{' '}
                {formatPoolModeLabel(
                  shift.questionPoolMode,
                  shift.selectedCloCodes,
                  shift.selectedCloIds.length,
                )}{' '}
                · {formatDifficultyListLabel(shift.selectedDifficulties)}
              </span>
            )}
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col items-center justify-center px-5 py-8 sm:px-8 sm:py-10">
          <div className="pointer-events-none absolute inset-0 [background-image:radial-gradient(rgba(189,232,245,0.16)_1px,transparent_1px)] [background-size:22px_22px]" />

          {loading ? (
            <div className="relative z-10 flex flex-col items-center gap-3">
              <LoaderCircle className="size-8 animate-spin motion-reduce:animate-none" />
              <p className="text-sm font-semibold text-[#E2F1FA]">Đang lấy mã vào phòng...</p>
            </div>
          ) : error && !otp ? (
            <div className="relative z-10 max-w-sm text-center">
              <AlertCircle className="mx-auto size-8 text-[#BDE8F5]" />
              <p className="mt-3 text-sm font-semibold text-[#E2F1FA]">{error}</p>
              <button
                type="button"
                onClick={() => void refreshPassword(true)}
                className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#0F2854]"
              >
                <RefreshCw className="size-3.5" />
                Thử lại
              </button>
            </div>
          ) : (
            <div className="relative z-10 flex w-full flex-col items-center">
              <p className="text-xs font-bold tracking-[0.18em] text-[#BDE8F5] uppercase">
                Mã vào phòng · 6 ký tự
              </p>
              <p
                className="mt-5 font-mono text-[clamp(2.75rem,10vw,4.75rem)] leading-none font-black tracking-[0.22em] text-white drop-shadow-[0_10px_28px_rgba(0,0,0,0.28)]"
                aria-live="polite"
              >
                {otp?.currentOtpCode ?? '------'}
              </p>

              <div className="mt-8 w-full max-w-sm">
                <div className="mb-2 flex items-center justify-between text-sm font-semibold text-[#E2F1FA]">
                  <span>Còn hiệu lực</span>
                  <span className="font-mono text-base text-white tabular-nums">
                    {String(Math.floor(remainingSeconds / 60)).padStart(2, '0')}:
                    {String(remainingSeconds % 60).padStart(2, '0')}
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-white/20">
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-1000 ease-linear motion-reduce:transition-none',
                      remainingSeconds <= 30 ? 'bg-[#ffb4bf]' : 'bg-[#BDE8F5]',
                    )}
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-[11px] font-semibold text-[#E2F1FA]">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-white/60 bg-white/10 px-2.5 py-1">
                  <Shield className="size-3" />
                  Gia hạn {otp?.gracePeriodSeconds || 45}s
                </span>
                {otp?.expiresAt && (
                  <span className="rounded-full border border-white/60 bg-white/10 px-2.5 py-1">
                    Hết hạn{' '}
                    {new Date(otp.expiresAt).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                )}
              </div>

              {error && (
                <p className="mt-4 flex items-center gap-2 text-xs text-[#ffd0d6]" role="alert">
                  <AlertCircle className="size-3.5" />
                  {error}
                </p>
              )}
            </div>
          )}
        </div>

        <footer className="flex justify-end border-t border-white/15 bg-black/15 px-5 py-3 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-white px-4 text-sm font-bold text-[#0F2854] transition duration-200 hover:-translate-y-0.5 hover:bg-[#BDE8F5] motion-reduce:transform-none"
          >
            Đóng
          </button>
        </footer>
      </div>
    </div>
  )
}
