import { AudioWaveform, Gauge, PauseCircle, AlertTriangle } from 'lucide-react'
import type {
  PronunciationAssessmentEvidence,
  PronunciationWordEvidence,
} from '@/types/officialExam.types'
import { cn } from '@/lib/utils'

interface PronunciationAssessmentCardProps {
  assessment: PronunciationAssessmentEvidence
  onSeekToMs?: (offsetMs: number) => void
  compact?: boolean
  className?: string
  /** Trọng số điểm thực tế của 1 từ mục tiêu (vd: 0.40 khi Part 1 có 5 từ / 2.0đ). Bỏ trống mặc định 1.0đ. */
  maxWordPoints?: number | null
  missingEndingScorePercent?: number | null
  fullCreditAccuracyThreshold?: number | null
  /** Chế độ đọc từ đơn (Part 1): ẩn các chỉ số câu dài như Fluency, WPM và số khoảng lặng. */
  singleWordMode?: boolean
}

function formatScaledPointBadge(points: number, useTwoDecimals: boolean): string {
  if (points <= 0) return '0đ'
  return `${points.toFixed(useTwoDecimals ? 2 : 1)}đ`
}

function resolveWordPointScale(
  maxWordPoints?: number | null,
  missingEndingScorePercent?: number | null,
): {
  fullLabel: string
  halfLabel: string
  partialPercent: number
} {
  const partialPercent =
    typeof missingEndingScorePercent === 'number' &&
    [0, 25, 50, 75].includes(missingEndingScorePercent)
      ? missingEndingScorePercent
      : 50
  if (typeof maxWordPoints !== 'number' || !Number.isFinite(maxWordPoints) || maxWordPoints <= 0) {
    const partial = partialPercent / 100
    return {
      fullLabel: '1.0đ',
      halfLabel: formatScaledPointBadge(partial, partialPercent === 25 || partialPercent === 75),
      partialPercent,
    }
  }
  const useTwoDecimals = Math.abs(maxWordPoints - 1) >= 0.005 || partialPercent === 25 || partialPercent === 75
  return {
    fullLabel: formatScaledPointBadge(maxWordPoints, useTwoDecimals),
    halfLabel: formatScaledPointBadge((maxWordPoints * partialPercent) / 100, useTwoDecimals),
    partialPercent,
  }
}

function formatScore(score: number | null, digits?: number): string {
  if (score == null) return 'Chưa có điểm'
  return `${digits == null ? score : score.toFixed(digits)}/100`
}

function getScoreBarTone(score: number | null): { bar: string; text: string } {
  if (score == null) return { bar: 'bg-[#94A3B8]', text: 'text-[#475569]' }
  if (score >= 80) return { bar: 'bg-[#168A6C]', text: 'text-[#11644E]' }
  if (score >= 60) return { bar: 'bg-[#C98512]', text: 'text-[#855209]' }
  return { bar: 'bg-[#C93B3B]', text: 'text-[#9F2424]' }
}

function getWordChipTone(
  word: PronunciationWordEvidence,
  isScripted: boolean,
  fullThreshold = 70,
): string {
  const err = (word.errorType || 'None').toLowerCase()
  if (err === 'omission') {
    return 'border-[#E6B8B8] bg-[#FDF2F2] text-[#9F2424] line-through'
  }
  if (word.suspectedMissingEnding) {
    return 'border-[#E8CA8C] bg-[#FFF8E6] text-[#855209] hover:bg-[#FCEEC9]'
  }
  if (word.accuracyScore == null) {
    return 'border-[#CBD8E6] bg-[#F1F5F9] text-[#475569] hover:bg-[#E5EBF2]'
  }
  if (isScripted) {
    if (word.accuracyScore < 45 || (err === 'mispronunciation' && word.accuracyScore < 55)) {
      return 'border-[#E5A3A3] bg-[#FDECEC] text-[#9F2424] hover:bg-[#FADADA]'
    }
    if (word.accuracyScore < fullThreshold || err === 'mispronunciation') {
      return 'border-[#E8CA8C] bg-[#FFF8E6] text-[#855209] hover:bg-[#FCEEC9]'
    }
    return 'border-[#B4E0D2] bg-[#EDF9F5] text-[#11644E] hover:bg-[#DCF3EB]'
  }
  if (err === 'mispronunciation' || word.accuracyScore < 60) {
    return 'border-[#E5A3A3] bg-[#FDECEC] text-[#9F2424] hover:bg-[#FADADA]'
  }
  if (word.accuracyScore < 80) {
    return 'border-[#E8CA8C] bg-[#FFF8E6] text-[#855209] hover:bg-[#FCEEC9]'
  }
  return 'border-[#B4E0D2] bg-[#EDF9F5] text-[#11644E] hover:bg-[#DCF3EB]'
}

function getScriptedWordScoreHint(
  word: PronunciationWordEvidence,
  fullLabel: string,
  halfLabel: string,
  fullThreshold = 70,
): {
  label: string
  badgeClass: string
} {
  const err = (word.errorType || 'None').toLowerCase()
  if (err === 'omission') {
    return { label: '0đ', badgeClass: 'bg-[#F8D0D0] text-[#8B1A1A]' }
  }
  if (word.suspectedMissingEnding) {
    return { label: halfLabel, badgeClass: 'bg-[#F5D68B] text-[#6E4200]' }
  }
  if (word.accuracyScore == null) {
    return { label: '—', badgeClass: 'bg-[#E2E8F0] text-[#475569]' }
  }
  if (word.accuracyScore < 45 || (err === 'mispronunciation' && word.accuracyScore < 55)) {
    return { label: '0đ', badgeClass: 'bg-[#F8D0D0] text-[#8B1A1A]' }
  }
  if (word.accuracyScore < fullThreshold || err === 'mispronunciation') {
    return { label: halfLabel, badgeClass: 'bg-[#F5D68B] text-[#6E4200]' }
  }
  return { label: fullLabel, badgeClass: 'bg-[#C7ECDF] text-[#0D5944]' }
}

function formatOffsetLabel(offsetMs: number): string {
  const totalSec = Math.max(0, offsetMs / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = (totalSec % 60).toFixed(1).padStart(4, '0')
  return `${mins}:${secs}`
}

function formatWeakPhonemes(word: PronunciationWordEvidence): string {
  if (!word.phonemeIssues || word.phonemeIssues.length === 0) return ''
  return word.phonemeIssues
    .map((p) => `/${p.phoneme}/ ${p.accuracyScore == null ? '—' : Math.round(p.accuracyScore)}`)
    .join(', ')
}

function buildWordTooltip(word: PronunciationWordEvidence, canSeek: boolean, halfLabel: string): string {
  const err = (word.errorType || 'None').toLowerCase()
  if (err === 'omission') {
    return `${word.word}: Bỏ sót từ mục tiêu (Omission)`
  }
  const parts = [`${word.word} · ${formatScore(word.accuracyScore, 0)}`]
  if (word.suspectedMissingEnding) {
    parts.push(`Nghi thiếu âm cuối (-s/-es/-ed) · gợi ý ${halfLabel}`)
  }
  const phText = formatWeakPhonemes(word)
  if (phText) {
    parts.push(`Âm vị yếu: ${phText}`)
  }
  if (canSeek && word.offsetMs >= 0) {
    parts.push(`Bấm để tua tới ${formatOffsetLabel(word.offsetMs)}`)
  }
  return parts.join(' — ')
}

export function PronunciationAssessmentCard({
  assessment,
  onSeekToMs,
  compact = false,
  className,
  maxWordPoints,
  missingEndingScorePercent,
  fullCreditAccuracyThreshold,
  singleWordMode = false,
}: PronunciationAssessmentCardProps) {
  const isScripted = assessment.assessmentMode?.toUpperCase() === 'SCRIPTED'
  const fullThreshold =
    typeof fullCreditAccuracyThreshold === 'number' && [60, 70, 80].includes(fullCreditAccuracyThreshold)
      ? fullCreditAccuracyThreshold
      : 70
  const { fullLabel, halfLabel } = resolveWordPointScale(maxWordPoints, missingEndingScorePercent)
  const canSeek = typeof onSeekToMs === 'function'
  const metrics: Array<{ key: string; label: string; value: number | null }> = [
    { key: 'accuracy', label: 'Độ chính xác (Accuracy)', value: assessment.accuracyScore },
  ]
  if (!singleWordMode) {
    metrics.push({ key: 'fluency', label: 'Độ trôi chảy (Fluency)', value: assessment.fluencyScore })
  }
  if (typeof assessment.prosodyScore === 'number' && Number.isFinite(assessment.prosodyScore)) {
    metrics.push({ key: 'prosody', label: 'Ngữ điệu (Prosody)', value: assessment.prosodyScore })
  }
  if (
    isScripted &&
    typeof assessment.completenessScore === 'number' &&
    Number.isFinite(assessment.completenessScore)
  ) {
    metrics.push({
      key: 'completeness',
      label: 'Độ đầy đủ (Completeness)',
      value: assessment.completenessScore,
    })
  }

  const overallTone = getScoreBarTone(assessment.pronunciationScore)
  const words = Array.isArray(assessment.words) ? assessment.words : []
  if (singleWordMode) {
    return (
      <section aria-label="Phân tích phát âm" className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFF] px-3 py-2 text-sm text-[#142B48]">
        <div className="flex flex-wrap items-center gap-2">
          <AudioWaveform className="size-4 text-[#1C4D8D]" />
          <h4 className="font-bold">Phân tích phát âm</h4>
          <span className="ml-auto">Độ chính xác <strong>{formatScore(assessment.accuracyScore)}</strong></span>
        </div>
        {words.map((word, index) => {
          const error = word.errorType?.toLowerCase()
          const hint = word.suspectedMissingEnding
            ? 'Có thể thiếu âm cuối (-s, -es, -ed).'
            : error === 'omission' ? 'Hệ thống chưa nghe thấy từ này.'
            : error === 'mispronunciation' ? 'Cách đọc có thể khác với từ mẫu.'
            : word.accuracyScore == null ? 'Chưa có điểm phát âm cho từ này.'
            : word.accuracyScore < fullThreshold
              ? 'Độ chính xác ' + word.accuracyScore + '/100, thấp hơn mức ' + fullThreshold + '/100 trong khung đề.'
              : null
          const issues = word.phonemeIssues ?? []
          const playable = canSeek && word.offsetMs >= 0 && error !== 'omission'
          return (
            <div key={index} className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 wrap-anywhere">
              {playable ? (
                <button type="button" className="font-semibold text-[#1C4D8D] hover:underline"
                  onClick={() => onSeekToMs?.(word.offsetMs)}>Nghe lại “{word.word}”</button>
              ) : <strong>{word.word}</strong>}
              {hint && <span className="font-medium text-[#924800]">{hint}</span>}
              {issues.length > 0 && <span>Âm cần nghe lại · {issues.map(i => '/' + i.phoneme + '/ (' + formatScore(i.accuracyScore, 0) + ')').join(', ')}</span>}
            </div>
          )
        })}
      </section>
    )
  }
  const missingEndingWords = words.filter((word) => word.suspectedMissingEnding)

  return (
    <section
      aria-label="Phân tích phát âm (Azure Speech)"
      className={cn(
        'rounded-xl border border-[#CBD8E6] bg-[#F8FBFF]',
        compact ? 'mt-2.5 p-3' : 'mt-3 p-4',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-[#E3EEFA] text-[#1C4D8D]">
            <AudioWaveform className="size-4" />
          </span>
          <div>
            <h4 className="text-sm font-bold text-[#0F2854]">
              Phân tích phát âm (Azure Speech)
            </h4>
            <p className="text-[11px] text-[#526D8F]">
              {isScripted
                ? 'Chế độ đối chiếu từ mục tiêu (Scripted)'
                : 'Chế độ nói tự do (Unscripted)'}{' '}
              · {assessment.locale || 'en-US'}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span
            className={cn(
              'rounded-full border border-[#CBD8E6] bg-white px-2.5 py-0.5 font-bold',
              overallTone.text,
            )}
          >
            Tổng phát âm: {formatScore(assessment.pronunciationScore, 1)}
          </span>
          {!singleWordMode && typeof assessment.speechRateWpm === 'number' && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-white px-2 py-0.5 font-medium text-[#1E3A5F]">
              <Gauge className="size-3 text-[#4988C4]" />
              {Math.round(assessment.speechRateWpm)} WPM
            </span>
          )}
          {!singleWordMode && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#CBD8E6] bg-white px-2 py-0.5 font-medium text-[#1E3A5F]">
              <PauseCircle className="size-3 text-[#4988C4]" />
              {assessment.pauseCount} khoảng lặng
            </span>
          )}
          {(assessment.mispronouncedWordCount > 0 || assessment.omissionCount > 0) && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E5A3A3] bg-[#FDECEC] px-2 py-0.5 font-semibold text-[#9F2424]">
              <AlertTriangle className="size-3" />
              {assessment.mispronouncedWordCount} từ yếu
              {assessment.omissionCount > 0 ? ` · ${assessment.omissionCount} bỏ sót` : ''}
            </span>
          )}
        </div>
      </div>

      <div
        className={cn(
          'mt-3 grid gap-2.5',
          metrics.length >= 4
            ? 'sm:grid-cols-2 lg:grid-cols-4'
            : metrics.length === 2
              ? 'sm:grid-cols-2'
              : metrics.length === 1
                ? 'sm:grid-cols-1'
                : 'sm:grid-cols-3',
        )}
      >
        {metrics.map((metric) => {
          const clamped = Math.max(0, Math.min(100, metric.value ?? 0))
          const tone = getScoreBarTone(metric.value)
          return (
            <div
              key={metric.key}
              className="rounded-lg border border-[#DCE6F2] bg-white px-2.5 py-2"
            >
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium text-[#526D8F]">{metric.label}</span>
                <span className={cn('font-bold', tone.text)}>{metric.value == null ? '—' : clamped.toFixed(1)}</span>
              </div>
              <div className="mt-1.5 progress-height w-full overflow-hidden rounded-full bg-[#E8EFF7]">
                <div
                  className={cn('h-full rounded-full transition-all', tone.bar)}
                  style={{ width: `${clamped}%` }}
                />
              </div>
            </div>
          )
        })}
      </div>

      {words.length > 0 && (
        <div className="mt-3 rounded-lg border border-[#DCE6F2] bg-white p-2.5">
          {missingEndingWords.length > 0 && (
            <div
              role="status"
              className="mb-2.5 rounded-lg border border-[#E8CA8C] bg-[#FFF8E6] px-3 py-2 text-xs text-[#6E4200]"
            >
              <div className="flex flex-wrap items-center gap-1.5 font-bold">
                <AlertTriangle className="size-3.5 shrink-0 text-[#B47812]" aria-hidden="true" />
                <span>
                  Cảnh báo nghi thiếu âm cuối -s/-es/-ed ({missingEndingWords.length} từ)
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-[#7A4B06]">
                Quy chế chấm: từ thiếu hậu tố <strong>-s/-es/-ed</strong> gợi ý mức{' '}
                <strong>{halfLabel}</strong>
                {canSeek
                  ? ' — bấm trực tiếp vào từ bên dưới để nghe kiểm tra lại trên sóng âm.'
                  : ' — vui lòng kiểm tra lại phát âm hậu tố khi chấm.'}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {missingEndingWords.map((word, idx) => {
                  const phText = formatWeakPhonemes(word)
                  return (
                    <span
                      key={`missing-ending-${word.word}-${word.offsetMs}-${idx}`}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E8CA8C] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#6E4200]"
                    >
                      <span>{word.word}</span>
                      {phText && (
                        <span className="font-mono text-[10px] font-normal text-[#855209]">
                          ({phText})
                        </span>
                      )}
                    </span>
                  )
                })}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526D8F]">
            <span className="font-semibold text-[#0F2854]">
              {canSeek
                ? 'Chi tiết từng từ (bấm vào từ để tua sóng âm tới đúng vị trí)'
                : 'Chi tiết từng từ'}
            </span>
            <span className="flex flex-wrap items-center gap-2">
              {isScripted ? (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-[#168A6C]" /> ≥{fullThreshold} ({fullLabel})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-[#C98512]" /> 45–{fullThreshold - 1} / -s,-ed ({halfLabel})
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-[#C93B3B]" /> &lt;45 / Lỗi nặng (0đ)
                  </span>
                </>
              ) : (
                <>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-[#168A6C]" /> ≥80
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-[#C98512]" /> 60–79 / -s,-ed
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="size-2 rounded-full bg-[#C93B3B]" /> &lt;60 / Lỗi
                  </span>
                </>
              )}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {words.map((word, index) => {
              const isOmission = (word.errorType || '').toLowerCase() === 'omission'
              const clickable = !isOmission && canSeek && word.offsetMs >= 0
              const chipTone = getWordChipTone(word, isScripted, fullThreshold)
              const tooltip = buildWordTooltip(word, canSeek, halfLabel)
              const scoreHint = isScripted
                ? getScriptedWordScoreHint(word, fullLabel, halfLabel, fullThreshold)
                : null
              const content = (
                <>
                  <span>{word.word}</span>
                  {!isOmission && (
                    <span className="ml-1 text-[10px] opacity-80">
                      {word.accuracyScore == null ? '—' : Math.round(word.accuracyScore)}
                    </span>
                  )}
                  {word.suspectedMissingEnding && (
                    <span className="ml-1 rounded bg-[#F5D68B] px-1 text-[9px] font-bold text-[#6E4200]">
                      -s/-ed?
                    </span>
                  )}
                  {scoreHint && (
                    <span
                      className={cn(
                        'ml-1 rounded px-1 text-[9px] font-bold tabular-nums no-underline',
                        scoreHint.badgeClass,
                      )}
                    >
                      {scoreHint.label}
                    </span>
                  )}
                </>
              )

              if (clickable) {
                return (
                  <button
                    key={`${word.word}-${word.offsetMs}-${index}`}
                    type="button"
                    title={tooltip}
                    onClick={() => onSeekToMs(word.offsetMs)}
                    className={cn(
                      'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1C4D8D]',
                      chipTone,
                    )}
                  >
                    {content}
                  </button>
                )
              }

              return (
                <span
                  key={`${word.word}-${word.offsetMs}-${index}`}
                  title={tooltip}
                  className={cn(
                    'inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium',
                    chipTone,
                  )}
                >
                  {content}
                </span>
              )
            })}
          </div>
        </div>
      )}
    </section>
  )
}
