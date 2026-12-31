import { CheckCircle2, Copy, TriangleAlert } from 'lucide-react'
import { toast } from '@/components/common/toastStore'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'

function safeDiagnostic(message: string) {
  return (message || '').trim()
    .replace(/https?:\/\/[^\s)]+/gi, '[đã ẩn URL]')
    .replace(/\b(?:bearer|basic)\s+\S+/gi, '[đã ẩn thông tin xác thực]')
    .replace(/["']?\b(?:authorization|cookie|password|api[ _-]?key|token|access_token|refresh_token|secret|signature|x-api-key)["']?\s*[:=][^\r\n]*/gi, '[đã ẩn thông tin nhạy cảm]')
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g, '[đã ẩn email]')
}

const retryAdvice = 'Chờ một lúc rồi chọn “Chấm lại”. Nếu lỗi lặp lại, liên hệ quản trị viên và cung cấp mã DLQ.'
const unknownIssue = {
  title: 'Chưa xác định được nguyên nhân lỗi chấm bài',
  advice: 'Kiểm tra thông tin bài nộp. Nếu chưa rõ nguyên nhân, gửi mã DLQ cho quản trị viên.',
}

function describeIssue(message: string, httpCode?: string) {
  if (httpCode === '429' || (!httpCode && /too many requests|rate limit exceeded/i.test(message))) {
    return { title: 'Dịch vụ chấm tự động đang giới hạn số yêu cầu', advice: retryAdvice, temporary: true }
  }
  if (httpCode && ['500', '502', '503', '504'].includes(httpCode)) {
    return { title: 'Dịch vụ chấm tự động gặp sự cố', advice: retryAdvice, temporary: true }
  }
  if (/audio (?:file )?(?:not found|missing)|không tìm thấy (?:tệp |file )?(?:audio|bản ghi âm)/i.test(message)) {
    return { title: 'Không tìm thấy bản ghi âm', advice: 'Kiểm tra bản ghi âm của bài nộp trước khi chấm lại.' }
  }
  if (httpCode) return unknownIssue
  if (/timed? out|timeout|quá thời gian/i.test(message)) {
    return { title: 'Quá thời gian xử lý bài thi', advice: retryAdvice, temporary: true }
  }
  if (/network error|connection (?:refused|reset)|không thể kết nối/i.test(message)) {
    return { title: 'Không thể kết nối dịch vụ chấm bài', advice: 'Chờ kết nối được khôi phục rồi chọn “Chấm lại”.', temporary: true }
  }
  if (/transcription failed|failed to transcribe|speech recognition failed|không thể chuyển giọng nói/i.test(message)) {
    return { title: 'Không thể chuyển giọng nói thành văn bản', advice: 'Kiểm tra chất lượng bản ghi âm trước khi chấm lại.' }
  }
  return unknownIssue
}

interface GradingIssueProps {
  task: Pick<DeadLetterQueueTask, 'id' | 'errorMessage' | 'retryCount'>
  status: string
  recordedAt: string
  confirming?: boolean
}

export function GradingIssueDetails({ task, status, recordedAt, confirming }: GradingIssueProps) {
  const diagnostic = safeDiagnostic(task.errorMessage)
  const httpCode = diagnostic.match(/\bHTTP(?:\/[\d.]+)?\s*[:=]?\s*(\d{3})\b/i)?.[1]
  const issue = describeIssue(diagnostic, httpCode)
  const resolved = status === 'resolved'
  const actionable = status === 'pending' || status === 'abandoned'
  const tone = resolved
    ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
    : 'temporary' in issue && issue.temporary
      ? 'border-amber-200 bg-amber-50 text-amber-950'
      : 'border-rose-200 bg-rose-50 text-rose-900'
  const Icon = resolved ? CheckCircle2 : TriangleAlert

  async function copyId() {
    try {
      await navigator.clipboard.writeText(task.id)
      toast.success('Đã sao chép mã DLQ.')
    } catch {
      toast.warning('Vui lòng chọn mã DLQ và sao chép thủ công.')
    }
  }

  return (
    <section className="grid min-w-0 gap-2 text-sm">
      <div className={'rounded-xl border p-3 ' + tone}>
        <h3 className="flex items-start gap-2 font-semibold">
          <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {resolved ? 'Sự cố đã được xử lý' : issue.title}
        </h3>
        {resolved ? <p className="mt-1">{issue.title}</p> : null}
        {actionable && <p className="mt-1">{issue.advice}</p>}
        {confirming && <p className="mt-2 font-medium">Chỉ xác nhận khi đã khắc phục sự cố. Thao tác này không chấm lại bài.</p>}
      </div>
      <p className="flex flex-wrap justify-between gap-1 text-xs text-[#526D8F]">
        <span>Đã thử {task.retryCount} lần</span>
        <span>Ghi nhận lúc {recordedAt}</span>
      </p>
      <details className="min-w-0 border-t border-[#CBD8E6] pt-2 text-xs text-[#1C4D8D]">
        <summary className="cursor-pointer font-semibold">Thông tin kỹ thuật</summary>
        {httpCode && <p className="mt-2">Mã lỗi: HTTP {httpCode}</p>}
        <div className="my-1 flex items-center gap-2">
          <span className="shrink-0">Mã DLQ</span>
          <code className="select-all break-all">{task.id}</code>
          <button type="button" title="Sao chép mã DLQ" aria-label="Sao chép mã DLQ"
            className="shrink-0 rounded-lg p-2 hover:bg-blue-50" onClick={copyId}>
            <Copy className="size-4" aria-hidden="true" />
          </button>
        </div>
        <pre className="max-h-36 overflow-auto rounded-xl border border-[#B8D0E8] bg-[#F4F9FD] p-3 leading-relaxed whitespace-pre-wrap text-[#314C70] [overflow-wrap:anywhere]">
          {diagnostic || 'Không có nội dung lỗi được lưu.'}
        </pre>
      </details>
    </section>
  )
}
