import { useRef, useState } from 'react'
import { AlertTriangle, Check, Headphones, Hourglass, Pencil } from 'lucide-react'
import { WaveformPlayer, type WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { PronunciationAssessmentPanel } from '@/components/audio/PronunciationAssessmentPanel'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ds } from '@/design/system'
import { resolveSubItemMaxPointsFromGroup } from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'
import { answerScore } from './reviewWeights'

interface WordReviewProps {
  candidate: AuditEvidenceItem
  words: AuditMainSubmissionItem[]
  selected: AuditMainSubmissionItem
  onSelect: (id: string) => void
  onEdit?: (id: string) => void
  enableKeyboardShortcuts: boolean
  parentQuestion?: AuditMainSubmissionItem | null
}

export function WordReadingReview({
  candidate, words, selected, onSelect, onEdit, enableKeyboardShortcuts, parentQuestion,
}: WordReviewProps) {
  const [seekState, setSeekState] = useState<(WaveformSeekRequest & { submissionId: string }) | null>(null)
  const seekNonceRef = useRef(0)
  const image = parentQuestion?.questionImageUrl ? parentQuestion : words.find(word => word.questionImageUrl)
  const pendingCount = words.filter(word => word.requiresPronunciationReview).length

  return (
    <div className="space-y-3">
      {(image?.questionImageUrl || pendingCount > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-base font-bold text-[#0F2854]">Câu hỏi đọc từng từ</h3>
          {pendingCount > 0 && (
            <span className={ds.warningChip}>{pendingCount} từ chờ duyệt phát âm</span>
          )}
          {image?.questionImageUrl && (
            <QuestionImage imageUrl={image.questionImageUrl} imageAlt={image.questionImageDescription}
              triggerLabel="Xem ảnh" className="ml-auto" />
          )}
        </div>
      )}
      <section aria-label="Chấm từng từ" className="divide-y divide-[#D7E4F4] overflow-hidden rounded-xl border border-[#C6DCF6]">
        {words.map((word, index) => {
          const active = word.submissionId === selected.submissionId
          const blank = word.answerStatus === 'UNRECORDED' || word.answerStatus === 'MISSING'
          const processing = word.answerStatus === 'PROCESSING'
          const label = word.questionItemPrompt || `Từ ${index + 1}`
          const max = resolveSubItemMaxPointsFromGroup(word, words)
          const final = !word.requiresPronunciationReview && word.finalScore != null
          const { points } = answerScore(word, max, final)
          const score = points == null ? '—' : points.toFixed(2)
          const activeSeek = seekState?.submissionId === word.submissionId
            ? { timeSec: seekState.timeSec, nonce: seekState.nonce, autoPlay: seekState.autoPlay }
            : null
          const canEdit = Boolean(onEdit) && !blank && !processing
          return (
            <div key={word.submissionId} className={cn(active && !blank && 'bg-[#F2F7FF]')}>
              <div className="flex flex-wrap items-center gap-2 px-3 py-3">
                <button type="button" disabled={blank} aria-pressed={active && !blank}
                  onClick={() => onSelect(word.submissionId)}
                  className="flex min-w-36 flex-1 items-center gap-3 rounded-lg text-left enabled:hover:text-[#215BC4]">
                  <span className="text-xs font-bold tabular-nums text-[#526D8F]">{index + 1}</span>
                  <span className="min-w-0 wrap-anywhere">
                    <strong className="block text-base text-[#0F2854]">{label}</strong>
                    <span className="text-sm text-[#435F80]">
                      {blank ? 'Bỏ trống' : processing ? 'AI đang xử lý bản ghi' : 'Nhận dạng: ' + (word.transcriptWhisper || '—')}
                    </span>
                  </span>
                  {!blank && !processing && word.requiresPronunciationReview && (
                    <span className={cn(ds.warningChip, 'shrink-0')}>Chờ duyệt</span>
                  )}
                  {processing && <Hourglass aria-hidden="true" className="ml-auto size-4 text-[#526D8F]" />}
                  {!blank && !processing && <Headphones aria-hidden="true" className="ml-auto size-4 text-[#215BC4]" />}
                </button>
                <div className="min-w-24 text-right text-sm tabular-nums">
                  {!blank && <span className="block text-xs text-[#526D8F]">{final ? 'Đã chấm' : 'Đối chiếu từ'}</span>}
                  <strong className="text-[#0F2854]">{score}{max != null && ' / ' + max.toFixed(2)}</strong>
                </div>
                {canEdit && onEdit && (
                  <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'min-w-24')}
                    aria-label={(final ? 'Sửa điểm ' : 'Chấm điểm ') + label} onClick={() => onEdit(word.submissionId)}>
                    {final ? <Check className="size-4" /> : <Pencil className="size-4" />}
                    {final ? 'Sửa điểm' : 'Chấm điểm'}
                  </button>
                )}
              </div>
              {active && !blank && (
                <div className="space-y-2 px-3 pb-3">
                  {word.isSuspicious && word.suspiciousReason && (
                    <p role="status" className="flex items-start gap-2 rounded-lg border border-[#E8CA8C] bg-[#FFF8E6] px-3 py-2 text-sm font-medium whitespace-pre-wrap wrap-anywhere text-[#6E4200]">
                      <AlertTriangle aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-[#B47812]" />
                      <span>{word.suspiciousReason}</span>
                    </p>
                  )}
                  <WaveformPlayer compact audioUrl={word.audioR2Url ?? null} hashSha256={word.audioHashSha256 ?? null}
                    studentCode={candidate.studentCode} seatNumber={candidate.seatNumber} ticketId={candidate.ticketId}
                    submissionId={word.submissionId} enableKeyboardShortcuts={enableKeyboardShortcuts}
                    seekRequest={activeSeek}
                    onSeekHandled={handledNonce => setSeekState(prev => (prev?.nonce === handledNonce ? null : prev))} />
                  {!processing && (
                    <PronunciationAssessmentPanel compact assessment={word.pronunciationAssessment}
                      status={word.pronunciationAssessmentStatus === 'NOT_ENABLED' ? null : word.pronunciationAssessmentStatus}
                      maxWordPoints={max}
                      onSeekToMs={word.audioR2Url ? offsetMs => {
                        seekNonceRef.current += 1
                        setSeekState({
                          submissionId: word.submissionId,
                          timeSec: Math.max(0, offsetMs / 1000),
                          nonce: seekNonceRef.current,
                          autoPlay: true,
                        })
                      } : undefined} />
                  )}
                </div>
              )}
            </div>
          )
        })}
      </section>
    </div>
  )
}
