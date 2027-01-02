import { recoveryCauseLabel, signals } from './recoveryCauseLabels'

export function RecoveryCause({
  cause,
  evidenceCode,
  compact,
  remaining,
}: {
  cause?: string | null
  evidenceCode?: string | null
  remaining?: number | null
  compact?: boolean
}) {
  const label = recoveryCauseLabel(cause)
  if (compact) return <span className="block text-xs font-normal text-slate-600">{label}</span>
  return (
    <div className="rounded-lg bg-sky-50 px-3 py-2">
      <strong>{label}</strong>
      {remaining != null && (
        <p>
          Còn lại khi gián đoạn · {Math.floor(remaining / 60)} phút {remaining % 60} giây
        </p>
      )}
      <p>Giữ thời gian còn lại khi gián đoạn, tối đa đến giờ kết thúc ca.</p>
      {evidenceCode && signals[evidenceCode] && (
        <p className="text-xs text-slate-600">Máy thi báo · {signals[evidenceCode]}</p>
      )}
    </div>
  )
}
