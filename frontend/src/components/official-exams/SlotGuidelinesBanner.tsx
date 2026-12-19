import { BookOpenCheck, ListChecks } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SlotGuidelinesBannerProps {
  sectionTitle?: string | null
  sectionScoringRuleNotes?: string | null
  sectionAuthoringGuidelineNotes?: string | null
  slotScoringRuleNotes?: string | null
  slotAuthoringGuidelineNotes?: string | null
  className?: string
}

export function SlotGuidelinesBanner({
  sectionTitle,
  sectionScoringRuleNotes,
  sectionAuthoringGuidelineNotes,
  slotScoringRuleNotes,
  slotAuthoringGuidelineNotes,
  className,
}: SlotGuidelinesBannerProps) {
  const secScore = sectionScoringRuleNotes?.trim() || ''
  const slScore = slotScoringRuleNotes?.trim() || ''
  const secGuide = sectionAuthoringGuidelineNotes?.trim() || ''
  const slGuide = slotAuthoringGuidelineNotes?.trim() || ''

  const hasScoring = Boolean(secScore || slScore)
  const hasGuide = Boolean(secGuide || slGuide)
  if (!hasScoring && !hasGuide) return null

  return (
    <div
      className={cn(
        'rounded-xl border border-[#C6DAEE] bg-[#F5F9FE] p-3 text-xs text-[#1E3A5F]',
        className,
      )}
    >
      <p className="text-[11px] font-bold tracking-wide text-[#0F2854] uppercase">
        Quy chuẩn Khung đề (Trưởng Bộ Môn cấu hình — chỉ đọc)
        {sectionTitle?.trim() ? ` · ${sectionTitle.trim()}` : ''}
      </p>
      <div className="mt-2 space-y-2">
        {hasScoring && (
          <div className="flex items-start gap-2">
            <BookOpenCheck className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-[#0F2854]">Quy chế chấm điểm</p>
              {secScore && (
                <p className="whitespace-pre-wrap leading-relaxed text-[#2C4A6E]">{secScore}</p>
              )}
              {slScore && (
                <p className="whitespace-pre-wrap leading-relaxed text-[#1C4D8D]">
                  <span className="font-semibold">Lưu ý riêng vị trí: </span>
                  {slScore}
                </p>
              )}
            </div>
          </div>
        )}
        {hasGuide && (
          <div className="flex items-start gap-2">
            <ListChecks className="mt-0.5 size-3.5 shrink-0 text-[#11644E]" />
            <div className="min-w-0 space-y-1">
              <p className="font-semibold text-[#0F2854]">
                Quy chuẩn soạn đề &amp; phân bổ độ khó
              </p>
              {secGuide && (
                <p className="whitespace-pre-wrap leading-relaxed text-[#2C4A6E]">{secGuide}</p>
              )}
              {slGuide && (
                <p className="whitespace-pre-wrap leading-relaxed text-[#11644E]">
                  <span className="font-semibold">Yêu cầu riêng vị trí: </span>
                  {slGuide}
                </p>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
