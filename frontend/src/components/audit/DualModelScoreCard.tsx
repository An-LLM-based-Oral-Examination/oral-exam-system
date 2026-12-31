import { useLayoutEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Scale } from 'lucide-react'
import type { DualModelGradingSummary } from '@/types/officialExam.types'
import {
  getDualModelStatusMeta,
  resolveDualModelGrading,
} from '@/lib/dualModelGrading'
import { cn } from '@/lib/utils'

interface DualModelScoreCardProps {
  summary?: DualModelGradingSummary | null
  cotTrace?: string | null
  maxPoints?: number | null
  compact?: boolean
  className?: string
}

function formatScore(value: number | null): string {
  return value == null ? '—' : value.toFixed(2)
}

function formatWeightPercent(weight: number | null): string | null {
  if (weight == null) return null
  return `${Math.round(weight * 100)}%`
}

function formatSignedDelta(shift: number | null): string {
  if (shift == null || Math.abs(shift) < 0.005) return '0.00'
  return `${shift > 0 ? '+' : ''}${shift.toFixed(2)}`
}

function formatWeightedPoints(score: number | null, maxPoints?: number | null): string | null {
  if (score == null || maxPoints == null || maxPoints <= 0) return null
  const converted = (score * maxPoints) / 10
  return `${converted.toFixed(2)} / ${maxPoints.toFixed(2)} đ`
}

function PreviousModels({ summary }: { summary: DualModelGradingSummary }) {
  const { judgeARound1Model: a, judgeBRound1Model: b } = summary
  if (!summary.hasRound2 || (!a && !b) || (a === summary.judgeAModel && b === summary.judgeBModel)) return null
  return (
    <p className="mt-1 text-xs wrap-anywhere text-[#345675]">
      Vòng 1 · Gemini ({a ?? '—'}) · OpenAI ({b ?? '—'})
    </p>
  )
}

function isGeminiPass(summary: DualModelGradingSummary) {
  return ['GEMINI_PASS', 'DUAL_PASS', 'DUAL_PASS_SKIPPED'].includes(summary.statusCode)
}

function GeminiPassSummary({ summary, hideVersion }: { summary: DualModelGradingSummary; hideVersion?: boolean }) {
  const verified = summary.statusCode === 'DUAL_PASS'
  const row = (label: string, model: string | null, score: number | null) => (
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <span className="min-w-0 wrap-anywhere">
        <strong>{label}</strong>{!hideVersion && ' · ' + (model || 'Chưa lưu phiên bản mô hình')}
      </span>
      {score != null && <strong className="ml-auto whitespace-nowrap">{score.toFixed(2)} / 10</strong>}
    </div>
  )
  return (
    <div className="mt-2 space-y-1.5 rounded-xl border border-[#BFD4E8] bg-[#F5FAFF] px-3 py-2 text-sm text-[#183556] tabular-nums">
      {row(verified ? 'Gemini · Lượt 1' : 'Gemini', summary.judgeAModel, summary.judgeAFinalScore)}
      {verified && row('Gemini · Lượt kiểm chứng', summary.judgeBModel, summary.judgeBFinalScore)}
      {verified && summary.round1Delta != null && (
        <p className="border-t border-[#C6D9ED] pt-1 text-xs">
          Chênh lệch {summary.round1Delta.toFixed(2)} đ · Dùng điểm lượt 1
        </p>
      )}
      {summary.statusCode === 'DUAL_PASS_SKIPPED' && (
        <p className="text-xs text-amber-800">Không thể kiểm chứng. Giữ điểm lượt 1 và giới hạn độ tin cậy ở 68%.</p>
      )}
    </div>
  )
}

export function JudgeScoreSummary({ summary, maxPoints }: {
  summary: DualModelGradingSummary
  maxPoints: number | null
}) {
  const [expanded, setExpanded] = useState(false)
  const detailsRef = useRef<HTMLDivElement>(null)
  const origin = useRef<number | null>(null)

  useLayoutEffect(() => {
    const panel = detailsRef.current
    const area = panel?.closest<HTMLElement>('.review-scroll-area')
    if (!panel || !area || (!expanded && origin.current == null)) return

    const start = area.scrollTop
    if (expanded) origin.current ??= start
    const initialHeight = panel.offsetHeight
    const initialTop = panel.getBoundingClientRect().top - area.getBoundingClientRect().top
    const headerHeight = panel.previousElementSibling?.getBoundingClientRect().height ?? 0
    const navHeight = parseFloat(getComputedStyle(area).getPropertyValue('--review-navigation-height')) || 0
    const limit = Math.max(0, initialTop - headerHeight - navHeight - 12)
    const saved = origin.current ?? start

    // Match the actual expanding grid, including interrupted or reduced-motion transitions.
    function follow(height: number) {
      if (!area) return
      const overflow = Math.max(0, initialTop + height + 12 - area.clientHeight)
      area.scrollTop = expanded
        ? start + Math.min(limit, overflow)
        : saved + (start - saved) * Math.min(1, height / Math.max(1, initialHeight))
    }

    if (!panel.getAnimations?.().length || typeof ResizeObserver === 'undefined') {
      follow(expanded ? panel.scrollHeight : 0)
      if (!expanded) origin.current = null
      return
    }
    const observer = new ResizeObserver(() => follow(panel.offsetHeight))
    observer.observe(panel)
    function finish(event: TransitionEvent) {
      if (!panel || event.target !== panel || event.propertyName !== 'grid-template-rows') return
      observer.disconnect()
      follow(panel.offsetHeight)
      if (!expanded) origin.current = null
    }
    panel.addEventListener('transitionend', finish)
    return () => {
      observer.disconnect()
      panel.removeEventListener('transitionend', finish)
    }
  }, [expanded])

  if (isGeminiPass(summary)) return <GeminiPassSummary summary={summary} hideVersion />
  const points = (score: number | null) =>
    formatWeightedPoints(score, maxPoints) ?? (score == null ? '—' : formatScore(score) + ' / 10')

  const { judgeAFinalScore: a, judgeBFinalScore: b, judgeAWeight, judgeBWeight } = summary
  let explanation = ''
  if (a != null && b != null && judgeAWeight != null && judgeBWeight != null) {
    explanation = judgeAWeight === 0.5 && judgeBWeight === 0.5
      ? 'Lấy trung bình điểm của hai AI.'
      : `Gemini đóng góp ${formatWeightPercent(judgeAWeight)}, OpenAI đóng góp ${formatWeightPercent(judgeBWeight)}.`
  } else if ((a == null) !== (b == null)) {
    explanation = a == null ? 'Chỉ có điểm của OpenAI.' : 'Chỉ có điểm của Gemini.'
  }

  return (
    <div className="mt-2">
      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold tabular-nums">
        <span className="rounded-full bg-[#E7F3FB] px-2.5 py-1 text-[#174785]">
          Gemini · {points(summary.judgeAFinalScore)}
        </span>
        <span className="rounded-full bg-[#DDF5EE] px-2.5 py-1 text-[#106348]">
          OpenAI · {points(summary.judgeBFinalScore)}
        </span>
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}
          className="inline-flex items-center gap-1 rounded-md px-1 py-1 text-[#1C4D8D] hover:underline">
          Chi tiết <ChevronDown aria-hidden="true" className={cn('size-3.5 motion-safe:transition-transform', expanded && 'rotate-180')} />
        </button>
      </div>
      <div ref={detailsRef} inert={!expanded} className={cn('grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-300',
        expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')}>
        <div className="min-h-0 overflow-hidden">
          <div className="mt-2 space-y-1.5 rounded-xl bg-[#F4F8FC] px-3 py-2 text-sm leading-relaxed wrap-anywhere text-[#183556]">
            <p>
              <strong>Điểm AI tổng hợp · {points(summary.finalScore)}</strong>{' '}
              {explanation}
            </p>
            {(summary.round2Delta ?? summary.round1Delta) != null && (
              <p>Chênh lệch {(summary.round2Delta ?? summary.round1Delta)?.toFixed(2)} đ trên thang 10</p>
            )}

            {summary.judgeAReasoning && (
              <p><strong className="text-[#174785]">Gemini</strong> · {summary.judgeAReasoning}</p>
            )}
            {summary.judgeBReasoning && (
              <p><strong className="text-[#106348]">OpenAI</strong> · {summary.judgeBReasoning}</p>
            )}
            {!summary.judgeAReasoning && !summary.judgeBReasoning && (
              <p>Chưa có nhận xét riêng của từng AI.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function DualModelScoreCard({
  summary,
  cotTrace,
  maxPoints,
  compact = false,
  className,
}: DualModelScoreCardProps) {
  const [showReasonings, setShowReasonings] = useState(false)
  const resolved = resolveDualModelGrading(summary, cotTrace)

  if (!resolved) {
    return null
  }

  if (isGeminiPass(resolved)) return <GeminiPassSummary summary={resolved} />
  const statusMeta = getDualModelStatusMeta(resolved.statusCode)
  const activeDelta = resolved.hasRound2 ? resolved.round2Delta : resolved.round1Delta
  const hasReasonings = Boolean(resolved.judgeAReasoning || resolved.judgeBReasoning)

  if (compact) {
    return (
      <div
        data-testid="dual-model-score-card-compact"
        className={cn(
          'rounded-xl border border-[#BFD4E8] bg-[#F5FAFF] px-3 py-2 text-xs text-[#1E3A5F]',
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-bold text-[#0F2854]">
              <Scale className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
              Đối chiếu 2 mô hình
            </span>
            <span
              className={cn(
                'inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold',
                statusMeta.className,
              )}
            >
              {statusMeta.label}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] font-bold tabular-nums">
            <span className="rounded-md bg-white px-2 py-0.5 text-[#174785] ring-1 ring-[#C6DAEE]">
              Gemini ({resolved.judgeAModel ?? 'N/A'}):{' '}
              {resolved.judgeAFinalScore == null ? 'Không khả dụng' : `${formatScore(resolved.judgeAFinalScore)}/10`}
            </span>
            <span className="rounded-md bg-white px-2 py-0.5 text-[#0F684F] ring-1 ring-[#BEE3D6]">
              OpenAI ({resolved.judgeBModel ?? 'N/A'}):{' '}
              {resolved.judgeBFinalScore == null ? 'Không khả dụng' : `${formatScore(resolved.judgeBFinalScore)}/10`}
            </span>
            {activeDelta != null && (
              <span className="rounded-md bg-[#EEF4FA] px-2 py-0.5 text-[#1E3A5F]">
                Δ = {activeDelta.toFixed(2)}
              </span>
            )}
          </div>
        </div>
        <PreviousModels summary={resolved} />
        {hasReasonings && (
          <div className="mt-2">
            <button
              type="button"
              onClick={() => setShowReasonings((prev) => !prev)}
              aria-expanded={showReasonings}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-[#1C4D8D] hover:underline"
            >
              {showReasonings ? (
                <>
                  <ChevronUp className="size-3.5" aria-hidden="true" /> Ẩn lập luận 2 mô hình
                </>
              ) : (
                <>
                  <ChevronDown className="size-3.5" aria-hidden="true" /> Xem lập luận 2 mô hình
                </>
              )}
            </button>
            {showReasonings && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {resolved.judgeAReasoning && (
                  <div className="rounded-lg border border-[#C6DAEE] bg-white p-2">
                    <p className="text-[11px] font-bold text-[#174785]">
                      Lập luận Gemini ({resolved.judgeAModel ?? 'Judge A'})
                    </p>
                    <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#243044]">
                      {resolved.judgeAReasoning}
                    </p>
                  </div>
                )}
                {resolved.judgeBReasoning && (
                  <div className="rounded-lg border border-[#BEE3D6] bg-white p-2">
                    <p className="text-[11px] font-bold text-[#0F684F]">
                      Lập luận OpenAI ({resolved.judgeBModel ?? 'Judge B'})
                    </p>
                    <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#243044]">
                      {resolved.judgeBReasoning}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    )
  }

  const judgeAWeighted = formatWeightedPoints(resolved.judgeAFinalScore, maxPoints)
  const judgeBWeighted = formatWeightedPoints(resolved.judgeBFinalScore, maxPoints)
  const finalWeighted = formatWeightedPoints(resolved.finalScore, maxPoints)
  const judgeAWeightLabel = formatWeightPercent(resolved.judgeAWeight)
  const judgeBWeightLabel = formatWeightPercent(resolved.judgeBWeight)

  return (
    <div
      data-testid="dual-model-score-card"
      className={cn(
        'rounded-xl border border-[#BFD4E8] bg-[#F5FAFF] p-3.5 text-xs text-[#1E3A5F]',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-bold text-[#0F2854]">
            <Scale className="size-4 text-[#1C4D8D]" aria-hidden="true" />
            Đối chiếu 2 mô hình chấm (Hội đồng AI)
          </span>
          <span
            className={cn(
              'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-bold',
              statusMeta.className,
            )}
          >
            {statusMeta.label}
          </span>
        </div>

        {activeDelta != null && (
          <span
            title={
              resolved.hasRound2 && resolved.round1Delta != null
                ? `Chênh lệch Vòng 1: ${resolved.round1Delta.toFixed(2)} đ → Vòng 2: ${activeDelta.toFixed(2)} đ`
                : `Chênh lệch giữa 2 mô hình: ${activeDelta.toFixed(2)} đ`
            }
            className={cn(
              'inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-bold tabular-nums',
              activeDelta >= 1.5
                ? 'border-[#f0a7ae] bg-[#fff0f2] text-[#9f2335]'
                : activeDelta > 0.5
                  ? 'border-[#e8c67e] bg-[#fff8e6] text-[#855209]'
                  : 'border-[#a6dccd] bg-[#eaf9f4] text-[#0f684f]',
            )}
          >
            Lệch Δ = {activeDelta.toFixed(2)} đ
            {resolved.hasRound2 && resolved.round1Delta != null
              ? ` (V1: ${resolved.round1Delta.toFixed(2)})`
              : ''}
          </span>
        )}
      </div>

      <PreviousModels summary={resolved} />
      <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {/* Judge A — Gemini */}
        <div className="rounded-xl border border-[#C6DAEE] bg-white p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#174785] uppercase">
                Mô hình 1 · Gemini
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] font-semibold text-[#526D8F]">
                {resolved.judgeAModel ?? 'Không khả dụng'}
              </p>
            </div>
            {judgeAWeightLabel && (
              <span className="shrink-0 rounded-full bg-[#EDF5FD] px-2 py-0.5 font-mono text-[11px] font-bold text-[#174785] tabular-nums">
                Trọng số {judgeAWeightLabel}
              </span>
            )}
          </div>

          {resolved.judgeAFinalScore != null ? (
            <div className="mt-2">
              <p className="font-mono text-xl font-black text-[#0F2854] tabular-nums">
                {formatScore(resolved.judgeAFinalScore)}
                <span className="ml-1 text-xs font-semibold text-[#526D8F]">/ 10</span>
              </p>
              {judgeAWeighted && (
                <p className="mt-0.5 text-[11px] font-semibold text-[#1C4D8D] tabular-nums">
                  Quy đổi: {judgeAWeighted}
                </p>
              )}
              {resolved.hasRound2 &&
                resolved.judgeARound1Score != null &&
                resolved.judgeARound2Score != null && (
                  <p className="mt-1 font-mono text-[11px] text-[#526D8F] tabular-nums">
                    Vòng 1: {formatScore(resolved.judgeARound1Score)} → Vòng 2:{' '}
                    {formatScore(resolved.judgeARound2Score)}
                    {resolved.judgeAShift != null
                      ? ` (${formatSignedDelta(resolved.judgeAShift)})`
                      : ''}
                  </p>
                )}
            </div>
          ) : (
            <p className="mt-2 inline-flex rounded-full border border-[#CBD8E6] bg-[#F4F7FA] px-2.5 py-1 text-[11px] font-semibold text-[#526D8F]">
              Không khả dụng ở lượt chấm này
            </p>
          )}
        </div>

        {/* Judge B — OpenAI */}
        <div className="rounded-xl border border-[#BEE3D6] bg-white p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#0F684F] uppercase">
                Mô hình 2 · OpenAI
              </p>
              <p className="mt-0.5 truncate font-mono text-[11px] font-semibold text-[#526D8F]">
                {resolved.judgeBModel ?? 'Không khả dụng'}
              </p>
            </div>
            {judgeBWeightLabel && (
              <span className="shrink-0 rounded-full bg-[#EAF9F4] px-2 py-0.5 font-mono text-[11px] font-bold text-[#0F684F] tabular-nums">
                Trọng số {judgeBWeightLabel}
              </span>
            )}
          </div>

          {resolved.judgeBFinalScore != null ? (
            <div className="mt-2">
              <p className="font-mono text-xl font-black text-[#0F2854] tabular-nums">
                {formatScore(resolved.judgeBFinalScore)}
                <span className="ml-1 text-xs font-semibold text-[#526D8F]">/ 10</span>
              </p>
              {judgeBWeighted && (
                <p className="mt-0.5 text-[11px] font-semibold text-[#0F684F] tabular-nums">
                  Quy đổi: {judgeBWeighted}
                </p>
              )}
              {resolved.hasRound2 &&
                resolved.judgeBRound1Score != null &&
                resolved.judgeBRound2Score != null && (
                  <p className="mt-1 font-mono text-[11px] text-[#526D8F] tabular-nums">
                    Vòng 1: {formatScore(resolved.judgeBRound1Score)} → Vòng 2:{' '}
                    {formatScore(resolved.judgeBRound2Score)}
                    {resolved.judgeBShift != null
                      ? ` (${formatSignedDelta(resolved.judgeBShift)})`
                      : ''}
                  </p>
                )}
            </div>
          ) : (
            <p className="mt-2 inline-flex rounded-full border border-[#CBD8E6] bg-[#F4F7FA] px-2.5 py-1 text-[11px] font-semibold text-[#526D8F]">
              Không khả dụng ở lượt chấm này
            </p>
          )}
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#D6E4F0] pt-2.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-[#1E3A5F] tabular-nums">
          {resolved.finalScore != null && (
            <span>
              Điểm tổng hợp AI:{' '}
              <strong className="font-mono text-[#0F2854]">
                {formatScore(resolved.finalScore)} / 10
              </strong>
              {finalWeighted ? ` (${finalWeighted})` : ''}
            </span>
          )}
          {resolved.confidenceScore != null && (
            <span>
              Độ tin cậy:{' '}
              <strong className="font-mono text-[#0F2854]">
                {Math.round(resolved.confidenceScore * 100)}%
              </strong>
            </span>
          )}
        </div>

        {hasReasonings && (
          <button
            type="button"
            onClick={() => setShowReasonings((prev) => !prev)}
            aria-expanded={showReasonings}
            className="inline-flex items-center gap-1 rounded-lg border border-[#9EB7D2] bg-white px-2.5 py-1 text-[11px] font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#EDF5FD]"
          >
            {showReasonings ? (
              <>
                <ChevronUp className="size-3.5" aria-hidden="true" /> Ẩn lập luận 2 mô hình
              </>
            ) : (
              <>
                <ChevronDown className="size-3.5" aria-hidden="true" /> Xem lập luận 2 mô hình
              </>
            )}
          </button>
        )}
      </div>

      {showReasonings && hasReasonings && (
        <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
          <div className="rounded-lg border border-[#C6DAEE] bg-white p-2.5">
            <p className="text-[11px] font-bold text-[#174785]">
              Lập luận Gemini{resolved.judgeAModel ? ` (${resolved.judgeAModel})` : ''}
            </p>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#243044]">
              {resolved.judgeAReasoning || 'Không có lập luận riêng từ Gemini.'}
            </p>
          </div>
          <div className="rounded-lg border border-[#BEE3D6] bg-white p-2.5">
            <p className="text-[11px] font-bold text-[#0F684F]">
              Lập luận OpenAI{resolved.judgeBModel ? ` (${resolved.judgeBModel})` : ''}
            </p>
            <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#243044]">
              {resolved.judgeBReasoning || 'Không có lập luận riêng từ OpenAI.'}
            </p>
          </div>
        </div>
      )}
    </div>
  )
}
