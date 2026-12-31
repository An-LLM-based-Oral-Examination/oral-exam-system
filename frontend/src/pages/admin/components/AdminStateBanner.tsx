import { ErrorState } from '@/components/common/ErrorState'
import { useContext } from 'react'
import { AlertTriangle, CheckCircle2, LockKeyhole, RefreshCw, Timer } from 'lucide-react'
import { Link } from 'react-router-dom'
import { AuthContext } from '@/context/auth-context'
import { cn } from '@/lib/utils'
import type { NormalizedProblem } from '@/lib/problemDetails'
import { clarifyToastText } from '@/lib/userMessage'
import { authService } from '@/services/auth.service'

interface AdminStateBannerProps {
  problem?: NormalizedProblem | null
  errorMessage?: string | null
  statusMessage?: string | null
  onRetry?: () => void
  onDismiss?: () => void
  className?: string
}

export function AdminStateBanner({
  problem,
  errorMessage,
  statusMessage,
  onRetry,
  onDismiss,
  className,
}: AdminStateBannerProps) {
  const auth = useContext(AuthContext)
  const rawError = problem?.detail?.trim() || errorMessage?.trim() || ''
  const effectiveError = rawError ? clarifyToastText(rawError) : ''

  const handleReLogin = () => {
    if (auth?.logout) {
      void Promise.resolve(auth.logout())
      return
    }
    authService.clearSession()
  }

  if (!effectiveError && !statusMessage?.trim()) return null

  const isServerError = typeof problem?.status === 'number' && problem.status >= 500
  const showSupportCode = isServerError && Boolean(problem?.traceId)
  if (effectiveError && onRetry && !problem?.isAuthError && !problem?.isRateLimited && !onDismiss && !showSupportCode) {
    return <ErrorState title={effectiveError} onRetry={onRetry} className={className} />
  }
  if (effectiveError) {
    const isAuth = problem?.isAuthError
    const isRateLimited = problem?.isRateLimited
    const Icon = isAuth ? LockKeyhole : isRateLimited ? Timer : AlertTriangle

    return (
      <div
        role="alert"
        className={cn(
          'flex flex-col gap-3 rounded-2xl border-[1.5px] p-4 shadow-[0_4px_14px_-6px_rgba(15,40,84,0.12)] sm:flex-row sm:items-center sm:justify-between',
          isRateLimited
            ? 'border-amber-400 bg-[#fff8eb] text-amber-900'
            : 'border-rose-300 bg-rose-50 text-rose-900',
          className,
        )}
      >
        <div className="flex items-start gap-3">
          <Icon className="mt-0.5 size-5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{effectiveError}</p>
            {showSupportCode && problem?.traceId ? (
              <p className="mt-1 text-xs opacity-80">
                Mã hỗ trợ: <span className="font-mono">{problem.traceId}</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {problem?.status === 401 ? (
            <Link
              to="/login"
              onClick={handleReLogin}
              className="inline-flex min-h-10 items-center justify-center rounded-xl border-[1.5px] border-rose-500 bg-white px-3.5 text-sm font-semibold text-rose-800 transition-colors duration-150 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 motion-reduce:transition-none"
            >
              Đăng nhập lại
            </Link>
          ) : null}
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-[#7290B0] bg-white px-3.5 text-sm font-semibold text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#E4F2FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
            >
              <RefreshCw className="size-4" strokeWidth={1.85} aria-hidden="true" />
              Thử lại
            </button>
          ) : null}
          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold text-current underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
            >
              Đóng
            </button>
          ) : null}
        </div>
      </div>
    )
  }

  return (
    <div
      role="status"
      className={cn(
        'flex flex-col gap-3 rounded-2xl border-[1.5px] border-emerald-400 bg-emerald-50 p-4 text-sm text-emerald-900 shadow-[0_4px_14px_-6px_rgba(5,150,105,0.16)] sm:flex-row sm:items-center sm:justify-between',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-700" strokeWidth={1.9} aria-hidden="true" />
        <p className="font-semibold">{statusMessage}</p>
      </div>
      {onDismiss ? (
        <button
          type="button"
          onClick={onDismiss}
          className="inline-flex min-h-11 items-center justify-center rounded-xl px-3 text-sm font-semibold text-emerald-800 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700"
        >
          Đóng
        </button>
      ) : null}
    </div>
  )
}
