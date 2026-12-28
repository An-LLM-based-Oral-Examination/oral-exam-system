import { hasClozeBlank } from '@/lib/archetypeExamFormatting'
import { ReviewContext } from '@/components/question/ReviewContext'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { useRef, useState } from 'react'
import { AlertTriangle, Pencil, Check, Headphones, Hourglass } from 'lucide-react'
import { WaveformPlayer, type WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { PronunciationAssessmentPanel } from '@/components/audio/PronunciationAssessmentPanel'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ds } from '@/design/system'
import { resolveSubItemMaxPointsFromGroup } from '@/lib/mf04V4Archetypes'
import { ConfidenceBadge } from './ConfidenceBadge'
import { cn } from '@/lib/utils'
import type { AuditEvidenceItem, AuditMainSubmissionItem } from '@/types/officialExam.types'
import { answerScore } from './reviewWeights'
import { parseSuspiciousReasons } from './auditStatus'

interface WordReviewProps {
  candidate: AuditEvidenceItem
  words: AuditMainSubmissionItem[]
  scoreGroup?: AuditMainSubmissionItem[]
  selected: AuditMainSubmissionItem
  onSelect: (id: string) => void
  allowMissingEdit?: boolean
  onEdit?: (id: string) => void
  enableKeyboardShortcuts: boolean
  parentQuestion?: AuditMainSubmissionItem | null
}

export function WordReadingReview({
  candidate,
  words,
  scoreGroup = words,
  selected,
  onSelect,
  allowMissingEdit,
  onEdit,
  enableKeyboardShortcuts,
  parentQuestion,
}: WordReviewProps) {
  const [seekState, setSeekState] = useState<
    (WaveformSeekRequest & { submissionId: string }) | null
  >(null)
  const seekNonceRef = useRef(0)
  const image = parentQuestion?.questionImageUrl
    ? parentQuestion
    : words.find((word) => word.questionImageUrl)
  const passage =
    parentQuestion?.questionContent?.trim() ||
    words.find((word) => word.questionContent?.trim())?.questionContent
  const pendingCount = words.filter((word) => word.requiresPronunciationReview).length

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-base font-bold text-[#0F2854]">Câu hỏi đọc từng từ</h3>
        {pendingCount > 0 && <span className={ds.warningChip}>{pendingCount} từ cần kiểm tra</span>}
        {image?.questionImageUrl && (
          <QuestionImage
            imageUrl={image.questionImageUrl}
            imageAlt={image.questionImageDescription}
            triggerLabel="Xem ảnh"
            className="ml-auto"
          />
        )}
      </div>
      {hasClozeBlank(passage) && (
        <p className="text-[15px] leading-7 font-medium wrap-anywhere whitespace-pre-wrap text-[#111827]">
          <ExamPrompt type="ORAL_CLOZE_READ_ALOUD" text={passage} />
        </p>
      )}
      <ReviewContext key={selected.submissionId} row={selected} />

      <section
        aria-label="Chấm từng từ"
        className={cn(ds.dividedRows, 'overflow-hidden rounded-xl border border-[#C6DCF6]')}
      >
        {words.map((word, index) => {
          const active = word.submissionId === selected.submissionId
          const blank = word.answerStatus === 'UNRECORDED' || word.answerStatus === 'MISSING'
          const processing = word.answerStatus === 'PROCESSING'
          const label = word.questionItemPrompt || `Từ ${word.questionItemOrderIndex ?? index + 1}`
          const max = resolveSubItemMaxPointsFromGroup(word, scoreGroup)
          const final = !word.requiresPronunciationReview && word.finalScore != null
          const { points } = answerScore(word, max, final)
          const graded = !processing && (points ?? word.aiScore ?? word.finalScore) != null
          const score = points == null ? '—' : points.toFixed(2)
          const activeSeek =
            seekState?.submissionId === word.submissionId
              ? { timeSec: seekState.timeSec, nonce: seekState.nonce, autoPlay: seekState.autoPlay }
              : null
          const warnings =
            word.isSuspicious && word.suspiciousReason
              ? parseSuspiciousReasons(word.suspiciousReason)
              : []
          if (
            word.requiresPronunciationReview &&
            !warnings.length &&
            !word.pronunciationAssessment?.words?.some(
              (w) =>
                w.suspectedMissingEnding ||
                w.accuracyScore < (word.clozeFullCreditAccuracyThreshold ?? 70) ||
                ['omission', 'mispronunciation'].includes(w.errorType?.toLowerCase() ?? ''),
            )
          ) {
            warnings.push('Cần nghe lại bản ghi để xác nhận cách đọc từ này.')
          }
          const showEndingRule =
            word.pronunciationAssessment?.words?.some((w) => w.suspectedMissingEnding) ||
            (!word.pronunciationAssessment && word.clozeMissingEndingScorePercent != null)
          const endingPercent = word.clozeMissingEndingScorePercent ?? 50
          const canEdit = Boolean(onEdit) && (allowMissingEdit || !blank) && !processing

          return (
            <div key={word.submissionId} className={cn(active && !blank && 'bg-[#F2F7FF]')}>
              <div className="flex flex-wrap items-center gap-2 px-3 py-3">
                <button
                  type="button"
                  disabled={blank}
                  aria-pressed={active && !blank}
                  onClick={() => onSelect(word.submissionId)}
                  className="flex min-w-36 flex-1 items-center gap-3 rounded-lg text-left enabled:hover:text-[#215BC4]"
                >
                  <span className="text-xs font-bold text-[#526D8F] tabular-nums">{index + 1}</span>
                  <span className="min-w-0 wrap-anywhere">
                    <span className="flex flex-wrap items-center gap-2">
                      <strong className="text-base text-[#0F2854]">{label}</strong>
                      <ConfidenceBadge score={blank ? null : word.confidenceScore} />
                    </span>
                    <span className="text-sm text-[#435F80]">
                      {blank
                        ? 'Bỏ trống'
                        : processing
                          ? 'AI đang xử lý bản ghi'
                          : 'Nhận dạng: ' + (word.transcriptWhisper || '—')}
                    </span>
                  </span>
                  {!blank && !processing && word.requiresPronunciationReview && (
                    <span className={cn(ds.warningChip, 'shrink-0')}>Cần kiểm tra</span>
                  )}
                  {processing && (
                    <Hourglass aria-hidden="true" className="ml-auto size-4 text-[#526D8F]" />
                  )}
                  {!blank && !processing && (
                    <Headphones aria-hidden="true" className="ml-auto size-4 text-[#215BC4]" />
                  )}
                </button>
                <div className="min-w-24 text-right text-sm tabular-nums">
                  {!blank && (
                    <span className="block text-xs text-[#526D8F]">
                      {graded ? 'Đã chấm' : 'Đối chiếu từ'}
                    </span>
                  )}
                  <strong className="text-[#0F2854]">
                    {score}
                    {max != null && ' / ' + max.toFixed(2)}
                  </strong>
                </div>
                {canEdit && onEdit && (
                  <button
                    type="button"
                    className={cn(ds.outlineButton, ds.listRowAction, 'min-w-24')}
                    aria-label={(graded ? 'Sửa điểm ' : 'Chấm điểm ') + label}
                    onClick={() => onEdit(word.submissionId)}
                  >
                    {graded ? <Check className="size-4" /> : <Pencil className="size-4" />}
                    {graded ? 'Sửa điểm' : 'Chấm điểm'}
                  </button>
                )}
              </div>
              {active && !blank && (
                <div className="space-y-2 px-3 pb-3">
                  {warnings.length > 0 && !processing && (
                    <p
                      role="status"
                      className="flex items-start gap-2 rounded-lg border border-[#E8CA8C] bg-[#FFF8E6] px-3 py-2 text-sm font-medium wrap-anywhere whitespace-pre-wrap text-[#6E4200]"
                    >
                      <AlertTriangle
                        aria-hidden="true"
                        className="mt-0.5 size-4 shrink-0 text-[#B47812]"
                      />
                      <span>{warnings.join('\n')}</span>
                    </p>
                  )}
                  {showEndingRule &&
                    word.requiresPronunciationReview &&
                    !processing &&
                    max != null && (
                      <p className="text-xs font-medium text-[#435F80]">
                        Nếu thiếu âm cuối, tính {endingPercent}% (
                        {((max * endingPercent) / 100).toFixed(2)} đ).
                      </p>
                    )}
                  <WaveformPlayer
                    compact
                    audioUrl={word.audioR2Url ?? null}
                    hashSha256={word.audioHashSha256 ?? null}
                    studentCode={candidate.studentCode}
                    seatNumber={candidate.seatNumber}
                    ticketId={candidate.ticketId}
                    submissionId={word.submissionId}
                    enableKeyboardShortcuts={enableKeyboardShortcuts}
                    seekRequest={activeSeek}
                    onSeekHandled={(handledNonce) =>
                      setSeekState((prev) => (prev?.nonce === handledNonce ? null : prev))
                    }
                  />
                  {!processing && (
                    <PronunciationAssessmentPanel
                      compact
                      singleWordMode
                      assessment={word.pronunciationAssessment}
                      status={
                        word.pronunciationAssessmentStatus === 'NOT_ENABLED'
                          ? null
                          : word.pronunciationAssessmentStatus
                      }
                      maxWordPoints={max}
                      missingEndingScorePercent={word.clozeMissingEndingScorePercent}
                      fullCreditAccuracyThreshold={word.clozeFullCreditAccuracyThreshold}
                      onSeekToMs={
                        word.audioR2Url
                          ? (offsetMs) => {
                              seekNonceRef.current += 1
                              setSeekState({
                                submissionId: word.submissionId,
                                timeSec: Math.max(0, offsetMs / 1000),
                                nonce: seekNonceRef.current,
                                autoPlay: true,
                              })
                            }
                          : undefined
                      }
                    />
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
