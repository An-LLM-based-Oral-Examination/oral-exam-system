import { deliveryLabels } from '@/lib/examRecoveryRules'
import type { RoomReview } from '@/services/incidentCenter.service'
const decisions: Record<string, string> = {
  LATE_ALLOWED: 'Đã cho phép gửi bài, đang chờ máy thi',
  RESOLVED: 'Đã xử lý',
  REJECTED: 'Đã từ chối',
  UPLOAD_REJECTED: 'Chờ Khảo thí xem xét lại',
  GRANTED: 'Đã đình chỉ',
  DISMISSED: 'Không đình chỉ',
  EXPIRED: 'Đã hết hạn xem xét đình chỉ',
  APPROVED: 'Đã cho thi tiếp',
  DENIED: 'Đã từ chối',
  RESUMED: 'Đã vào lại',
}
export function RoomReviews({ items }: { items: RoomReview[] }) {
  if (!items.length) return null
  return (
    <section className="space-y-2" aria-label="Yêu cầu đã chuyển">
      <h3 className="text-sm font-bold text-blue-950">Yêu cầu đã chuyển</h3>
      {items.map((item) => (
        <div key={item.id} className="exam-enter rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5 text-blue-950">
          <div className="flex flex-wrap justify-between gap-1">
            <strong>
              {item.kind === 'DISCIPLINE'
                ? 'Đề nghị đình chỉ'
                : (deliveryLabels[item.kind] ?? 'Gián đoạn thi')}
            </strong>
            <time className="text-slate-600 tabular-nums" dateTime={item.queuedAt}>
              {new Date(item.queuedAt).toLocaleTimeString('vi-VN')}
            </time>
          </div>
          <p
            className={
              item.status === 'FORWARDED'
                ? 'font-medium text-amber-800'
                : 'font-medium text-blue-800'
            }
          >
            {item.status === 'FORWARDED'
              ? item.seenAt
                ? 'Khảo thí đã xem'
                : 'Đã chuyển Khảo thí'
              : (decisions[item.status] ?? 'Đang cập nhật')}
          </p>
          {item.decisionReason && (
            <p className="mt-1 break-words text-slate-700">{item.decisionReason}</p>
          )}
        </div>
      ))}
    </section>
  )
}
