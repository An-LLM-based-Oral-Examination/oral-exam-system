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
import { parseSuspiciousReasons } from './auditStatus'

const QUICK_SCORE_REASONS = [
  'Đọc đúng rõ ràng',
  'Phát âm sai / không nhận diện được',
  'Không ghi nhận giọng nói',
] as const

const MISSING_ENDING_REASON_PREFIX = 'Thiếu âm cuối -s/-es/-ed'

function buildMissingEndingQuickReason(
  word: AuditMainSubmissionItem,
  partialPercent: number,
): string {
  const paMissingWords = (word.pronunciationAssessment?.words ?? []).filter(
    (item) => item.suspectedMissingEnding,
  )
  const weakPhonemes = paMissingWords
    .flatMap((item) => item.phonemeIssues ?? [])
    .map((issue) => `/${issue.phoneme}/ (${Math.round(issue.accuracyScore)}/100)`)
  const targetHint = word.questionItemPrompt?.trim()
  const transcriptHint = word.transcriptWhisper?.trim()

  const details: string[] = []
  if (weakPhonemes.length > 0) {
    details.push(`âm vị yếu ${weakPhonemes.join(', ')}`)
  } else if (
    targetHint &&
    transcriptHint &&
    targetHint.toLowerCase() !== transcriptHint.toLowerCase()
  ) {
    details.push(`đọc "${transcriptHint}" thay vì "${targetHint}"`)
  } else if (word.suspiciousReason?.trim()) {
    const cleaned = parseSuspiciousReasons(word.suspiciousReason).join('; ')
    if (cleaned) details.push(cleaned)
  }

  return details.length > 0
    ? `${MISSING_ENDING_REASON_PREFIX} (${details.join('; ')}) — áp dụng mức ${partialPercent}%`
    : `${MISSING_ENDING_REASON_PREFIX} — áp dụng mức ${partialPercent}%`
}

interface WordReviewProps {
  candidate: AuditEvidenceItem
  words: AuditMainSubmissionItem[]
  selected: AuditMainSubmissionItem
  onSelect: (id: string) => void
  onEdit?: (id: string) => void
  onQuickScore?: (submissionId: string, rawScoreOutOf10: number, reason: string) => Promise<void> | void
  isSavingQuickScore?: boolean
  enableKeyboardShortcuts: boolean
  parentQuestion?: AuditMainSubmissionItem | null
}

export function WordReadingReview({
  candidate,
  words,
  selected,
  onSelect,
  onEdit,
  onQuickScore,
  isSavingQuickScore = false,
  enableKeyboardShortcuts,
  parentQuestion,
}: WordReviewProps) {
  const [seekState, setSeekState] = useState<(WaveformSeekRequest & { submissionId: string }) | null>(null)
  const [quickPresets, setQuickPresets] = useState<Record<string, { rawScore: number; reason: string }>>({})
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
      <section aria-label="Chấm từng từ" className={cn(ds.dividedRows, 'overflow-hidden rounded-xl border border-[#C6DCF6]')}>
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
          const quickDraft = quickPresets[word.submissionId]
          const partialPercent =
            typeof word.clozeMissingEndingScorePercent === 'number' &&
            [0, 25, 50, 75].includes(word.clozeMissingEndingScorePercent)
              ? word.clozeMissingEndingScorePercent
              : 50
          const partialRawScore = partialPercent / 10
          const missingEndingReason = buildMissingEndingQuickReason(word, partialPercent)
          const reasonPresets = [
            { label: QUICK_SCORE_REASONS[0], reason: QUICK_SCORE_REASONS[0], kind: 'full' as const },
            ...(partialPercent > 0
              ? [
                  {
                    label: `${MISSING_ENDING_REASON_PREFIX} (${partialPercent}%)`,
                    reason: missingEndingReason,
                    kind: 'partial' as const,
                  },
                ]
              : []),
            { label: QUICK_SCORE_REASONS[1], reason: QUICK_SCORE_REASONS[1], kind: 'wrong' as const },
            { label: QUICK_SCORE_REASONS[2], reason: QUICK_SCORE_REASONS[2], kind: 'silence' as const },
          ]
          const quickOptions = [
            { label: '0đ', rawScore: 0 },
            ...(partialPercent > 0
              ? [
                  {
                    label:
                      max != null
                        ? `${partialPercent}% (${((max * partialPercent) / 100).toFixed(2)}đ)`
                        : `${partialPercent}%`,
                    rawScore: partialRawScore,
                  },
                ]
              : []),
            {
              label: max != null ? `100% (${max.toFixed(2)}đ)` : '100%',
              rawScore: 10,
            },
          ]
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
                      <span>{parseSuspiciousReasons(word.suspiciousReason).join('\n')}</span>
                    </p>
                  )}
                  <WaveformPlayer compact audioUrl={word.audioR2Url ?? null} hashSha256={word.audioHashSha256 ?? null}
                    studentCode={candidate.studentCode} seatNumber={candidate.seatNumber} ticketId={candidate.ticketId}
                    submissionId={word.submissionId} enableKeyboardShortcuts={enableKeyboardShortcuts}
                    seekRequest={activeSeek}
                    onSeekHandled={handledNonce => setSeekState(prev => (prev?.nonce === handledNonce ? null : prev))} />
                  {canEdit && onQuickScore && (
                    <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-white p-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[#0F2854]">Chấm nhanh:</span>
                        {quickOptions.map((option) => {
                          const isSelectedScore = quickDraft?.rawScore === option.rawScore
                          return (
                            <button
                              key={option.label}
                              type="button"
                              disabled={isSavingQuickScore}
                              aria-pressed={isSelectedScore}
                              onClick={() => {
                                const isPartialOption =
                                  partialPercent > 0 && option.rawScore === partialRawScore
                                const defaultReason =
                                  option.rawScore === 10
                                    ? QUICK_SCORE_REASONS[0]
                                    : isPartialOption
                                      ? missingEndingReason
                                      : QUICK_SCORE_REASONS[1]
                                setQuickPresets((prev) => {
                                  const prevReason = prev[word.submissionId]?.reason
                                  const isContradictoryReason =
                                    (option.rawScore === 10 &&
                                      (prevReason === QUICK_SCORE_REASONS[1] ||
                                        prevReason === QUICK_SCORE_REASONS[2] ||
                                        prevReason === missingEndingReason)) ||
                                    (isPartialOption &&
                                      (prevReason === QUICK_SCORE_REASONS[0] ||
                                        prevReason === QUICK_SCORE_REASONS[1] ||
                                        prevReason === QUICK_SCORE_REASONS[2])) ||
                                    (option.rawScore === 0 &&
                                      (prevReason === QUICK_SCORE_REASONS[0] ||
                                        prevReason === missingEndingReason))
                                  return {
                                    ...prev,
                                    [word.submissionId]: {
                                      rawScore: option.rawScore,
                                      reason:
                                        !prevReason || isContradictoryReason
                                          ? defaultReason
                                          : prevReason,
                                    },
                                  }
                                })
                              }}
                              className={cn(
                                'inline-flex min-h-7 items-center rounded-lg border px-2.5 text-xs font-bold transition tabular-nums disabled:opacity-50',
                                isSelectedScore
                                  ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                                  : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#0F2854] hover:border-[#1C4D8D]',
                              )}
                            >
                              {option.label}
                            </button>
                          )
                        })}
                        <button
                          type="button"
                          disabled={
                            isSavingQuickScore ||
                            quickDraft == null ||
                            !quickDraft.reason.trim()
                          }
                          onClick={() => {
                            if (!quickDraft) return
                            void onQuickScore(
                              word.submissionId,
                              quickDraft.rawScore,
                              quickDraft.reason,
                            )
                          }}
                          className={cn(ds.primaryButton, 'ml-auto h-7 min-h-7 px-3 text-xs')}
                        >
                          <Check className="size-3.5" aria-hidden="true" />
                          {isSavingQuickScore ? 'Đang lưu…' : 'Lưu nhanh'}
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-[#526D8F]">Lý do mẫu:</span>
                        {reasonPresets.map((preset) => {
                          const isSelectedReason = quickDraft?.reason === preset.reason
                          return (
                            <button
                              key={preset.label}
                              type="button"
                              disabled={isSavingQuickScore}
                              aria-pressed={isSelectedReason}
                              title={preset.reason}
                              onClick={() => {
                                setQuickPresets((prev) => {
                                  const prevScore = prev[word.submissionId]?.rawScore
                                  let nextScore: number
                                  if (preset.kind === 'full') {
                                    nextScore = prevScore != null && prevScore > 0 ? prevScore : 10
                                  } else if (preset.kind === 'partial') {
                                    nextScore = partialRawScore
                                  } else if (preset.kind === 'silence') {
                                    nextScore = 0
                                  } else {
                                    nextScore =
                                      partialPercent > 0 && prevScore === partialRawScore
                                        ? partialRawScore
                                        : 0
                                  }
                                  return {
                                    ...prev,
                                    [word.submissionId]: {
                                      rawScore: nextScore,
                                      reason: preset.reason,
                                    },
                                  }
                                })
                              }}
                              className={cn(
                                'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition disabled:opacity-50',
                                isSelectedReason
                                  ? 'border-[#1C4D8D] bg-[#E7F3FB] text-[#0F2854]'
                                  : 'border-[#CBD8E6] bg-[#F8FBFD] text-[#1E3A5F] hover:border-[#4988C4]',
                              )}
                            >
                              {preset.label}
                            </button>
                          )
                        })}
                      </div>
                      {quickDraft?.reason && (
                        <p className="text-[11px] leading-relaxed text-[#435F80]">
                          Lý do áp dụng:{' '}
                          <strong className="font-semibold text-[#0F2854]">{quickDraft.reason}</strong>
                        </p>
                      )}
                    </div>
                  )}
                  {!processing && (
                    <PronunciationAssessmentPanel compact singleWordMode assessment={word.pronunciationAssessment}
                      status={word.pronunciationAssessmentStatus === 'NOT_ENABLED' ? null : word.pronunciationAssessmentStatus}
                      maxWordPoints={max}
                      missingEndingScorePercent={word.clozeMissingEndingScorePercent}
                      fullCreditAccuracyThreshold={word.clozeFullCreditAccuracyThreshold}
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
