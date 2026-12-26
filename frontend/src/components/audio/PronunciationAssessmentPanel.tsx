import { AlertTriangle, Hourglass, MicOff, ShieldOff } from 'lucide-react'
import type { ReactNode } from 'react'
import { PronunciationAssessmentCard } from '@/components/audio/PronunciationAssessmentCard'
import { cn } from '@/lib/utils'
import type {
  PronunciationAssessmentEvidence,
  PronunciationAssessmentStatus,
} from '@/types/officialExam.types'

interface PronunciationAssessmentPanelProps {
  assessment?: PronunciationAssessmentEvidence | null
  status?: PronunciationAssessmentStatus | null
  onSeekToMs?: (offsetMs: number) => void
  compact?: boolean
  className?: string
  maxWordPoints?: number | null
  missingEndingScorePercent?: number | null
  fullCreditAccuracyThreshold?: number | null
  singleWordMode?: boolean
}

interface StatusNotice {
  tone: 'info' | 'warning' | 'muted'
  title: string
  detail: string
  icon: ReactNode
}

const NOTICE_BY_STATUS: Record<Exclude<PronunciationAssessmentStatus, 'AVAILABLE'>, StatusNotice> = {
  PENDING: {
    tone: 'info',
    title: 'Azure đang chấm phát âm',
    detail: 'Kết quả phát âm chưa sẵn sàng. Tải lại sau ít phút trước khi chốt điểm từ này.',
    icon: <Hourglass className="size-4" aria-hidden="true" />,
  },
  SERVICE_ERROR: {
    tone: 'warning',
    title: 'Chưa có kết quả chấm phát âm',
    detail: 'Hãy nghe bản ghi và chấm thủ công. Hệ thống không quy đổi kết quả thiếu thành điểm 0.',
    icon: <AlertTriangle className="size-4" aria-hidden="true" />,
  },
  NO_SPEECH: {
    tone: 'muted',
    title: 'Không nhận được giọng nói',
    detail: 'Bản ghi trống hoặc không có giọng nói nên không có dữ liệu phát âm.',
    icon: <MicOff className="size-4" aria-hidden="true" />,
  },
  NOT_ENABLED: {
    tone: 'muted',
    title: 'Chưa bật chấm phát âm tự động',
    detail: 'Môn hoặc phần thi này không chạy Azure Speech; giảng viên chấm bằng cách nghe bản ghi.',
    icon: <ShieldOff className="size-4" aria-hidden="true" />,
  },
}

const TONE_CLASS: Record<StatusNotice['tone'], string> = {
  info: 'border-[#ADCDEE] bg-[#EFF7FF] text-[#174785]',
  warning: 'border-[#E8CA8C] bg-[#FFF8E6] text-[#6E4200]',
  muted: 'border-[#CBD8E6] bg-[#F4F7FA] text-[#33506F]',
}

/** Trả về trạng thái cần hiển thị; `null` khi đã có kết quả Azure hoặc BE cũ chưa gửi trạng thái. */
function resolvePronunciationNoticeStatus(
  assessment: PronunciationAssessmentEvidence | null | undefined,
  status: PronunciationAssessmentStatus | null | undefined,
): Exclude<PronunciationAssessmentStatus, 'AVAILABLE'> | null {
  if (assessment) return null
  if (!status || status === 'AVAILABLE') return null
  return status in NOTICE_BY_STATUS ? status : null
}

export function PronunciationAssessmentPanel({
  assessment,
  status,
  onSeekToMs,
  compact = false,
  className,
  maxWordPoints,
  missingEndingScorePercent,
  fullCreditAccuracyThreshold,
  singleWordMode = false,
}: PronunciationAssessmentPanelProps) {
  if (assessment) {
    return (
      <PronunciationAssessmentCard
        assessment={assessment}
        onSeekToMs={onSeekToMs}
        compact={compact}
        className={className}
        maxWordPoints={maxWordPoints}
        missingEndingScorePercent={missingEndingScorePercent}
        fullCreditAccuracyThreshold={fullCreditAccuracyThreshold}
        singleWordMode={singleWordMode}
      />
    )
  }
  const noticeStatus = resolvePronunciationNoticeStatus(assessment, status)
  if (!noticeStatus) return null
  const notice = NOTICE_BY_STATUS[noticeStatus]
  return (
    <div
      role={notice.tone === 'warning' ? 'alert' : 'status'}
      data-pronunciation-status={noticeStatus}
      className={cn(
        'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs',
        compact ? 'mt-2.5' : 'mt-3',
        TONE_CLASS[notice.tone],
        className,
      )}
    >
      <span className="mt-0.5 shrink-0">{notice.icon}</span>
      <p className="min-w-0 leading-relaxed">
        <strong className="font-bold">{notice.title}.</strong> {notice.detail}
      </p>
    </div>
  )
}
