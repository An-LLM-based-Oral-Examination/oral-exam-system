import { useState, useRef, type ReactNode } from 'react'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ChevronDown } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { DIFFICULTY_LABELS, formatSectionHeading } from '@/lib/examPreparation'
import { getGradingModeMeta, isEnglishCourseCode } from '@/lib/mf04V4Archetypes'
import type { OfficialBlueprintDto, OfficialBlueprintSlotDto } from '@/types/mf04V3.types'

function scoringText(source: Pick<OfficialBlueprintSlotDto, 'scoringRuleNotes' | 'rubric'>) {
  return source.scoringRuleNotes?.trim() || source.rubric?.criteria
    ?.map(criterion => criterion.criterionName + ' · ' + criterion.maxScore + ' đ')
    .join('\n')
}

function sectionScore(section: OfficialBlueprintDto['sections'][number]) {
  return section.slots.reduce((sum, slot) => sum + slot.maxPoints, 0).toFixed(2) + ' đ'
}

export function BlueprintSections({
  blueprint,
  courseCode,
  collapsible = true,
  showSectionPoints = false,
  numberSections = showSectionPoints,
  renderRules,
  renderMetadata,
  renderDrawerQuestion,
}: {
  blueprint: OfficialBlueprintDto
  courseCode?: string
  collapsible?: boolean
  showSectionPoints?: boolean
  numberSections?: boolean
  renderDrawerQuestion?: (slot: OfficialBlueprintSlotDto, metadata: string[]) => ReactNode
  renderMetadata?: (slot: OfficialBlueprintSlotDto) => ReactNode
  renderRules?: (slot: OfficialBlueprintSlotDto) => ReactNode
}) {
  const drawer = Boolean(renderDrawerQuestion)
  const sections = [...blueprint.sections].sort((a, b) => a.orderIndex - b.orderIndex)
  const tabbed = drawer && sections.length > 1
  const [selected, setSelected] = useState('')
  const current = sections.find((section) => section.id === selected) ?? sections[0]
  const tabs = useRef<HTMLDivElement>(null)
  const Section = collapsible ? 'details' : 'div'
  const Heading = collapsible ? 'summary' : 'div'
  const english = isEnglishCourseCode(blueprint.courseCode || courseCode, blueprint.academicProgramCode)
  return (
    <section aria-label="Cấu trúc khung đề" className={drawer ? undefined : 'space-y-2'}>
      {tabbed && (
        <div ref={tabs} className="sticky top-0 z-10 overflow-x-auto bg-white px-4 pt-2.5">
          <StatusTabs
            label="Các phần trong khung đề"
            value={current.id}
            className="w-max min-w-full flex-nowrap gap-1 [&>button]:gap-1 [&>button]:px-3"
            options={sections.map((part) => ({
              value: part.id,
              label: (
                <>
                  Phần {part.orderIndex}
                  <span aria-hidden="true">·</span>
                  <span className="rounded-full bg-[#DFF5EA] px-2 py-0.5 text-sm font-bold text-[#11664F] tabular-nums">
                    {sectionScore(part)}
                  </span>
                </>
              ),
            }))}
            onChange={(id) => {
              setSelected(id)
              const bar = tabs.current
              if (!bar) return
              const body = bar.closest<HTMLElement>('.overflow-y-auto')
              if (body) body.scrollTop = 0
              const button =
                bar.querySelectorAll<HTMLButtonElement>('[role="tab"]')[
                  sections.findIndex((part) => part.id === id)
                ]
              if (button)
                bar.scrollLeft = button.offsetLeft - (bar.clientWidth - button.offsetWidth) / 2
            }}
          />
        </div>
      )}
      {(tabbed ? [current] : sections).map((section, index) => {
        const common = scoringText(section)
        const showSharedGuideline = section.authoringGuidelineNotes?.trim() &&
          (section.slots.length === 0 || section.slots.some(slot => !slot.authoringGuidelineNotes?.trim()))
        const hasOverrides = section.slots.some(slot => slot.scoringRuleNotes?.trim() || slot.rubric?.criteria?.length)
        return (
        <Section
          key={section.id}
          open={collapsible ? index === 0 : undefined}
          className={
            drawer
              ? undefined
              : cn(
                  'overflow-hidden rounded-xl border bg-white',
                  collapsible ? 'group border-[#B7CCE1] open:border-[#90B1D3]' : 'border-[#90B1D3]',
                )
          }
        >
          <Heading
            className={cn(
              'flex min-h-11 flex-wrap items-center justify-between gap-3 px-4 py-2.5',
              drawer && 'grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 px-4 py-3',
              drawer && !tabbed && 'sticky top-0 z-10',
              collapsible
                ? 'cursor-pointer list-none bg-[#EDF4FB] transition-colors group-open:border-b group-open:border-[#B7CCE1] group-open:bg-[#DCEBF9] hover:bg-[#DCEAF8] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1C4D8D] [&::-webkit-details-marker]:hidden'
                : tabbed
                  ? 'border-b border-[#C6D9ED] bg-[#F4FBFD]'
                  : 'border-b border-[#B7CCE1] bg-[#DCEBF9]',
            )}
          >
            <h4
              className={cn(
                'min-w-0 flex-1 basis-44 text-sm font-bold wrap-anywhere text-[#0F2854]',
                drawer && 'text-base leading-snug',
                tabbed && 'col-span-2 sm:col-span-1',
              )}
            >
              {tabbed
                ? section.title?.replace(/^phần\s+\d+\s*[:.–—-]?\s*/i, '').trim() ||
                  'Phần ' + section.orderIndex
                : numberSections
                  ? formatSectionHeading(section.orderIndex, section.title)
                  : section.title}
            </h4>
            <span
              className={cn(
                'flex shrink-0 items-center gap-2 text-xs font-semibold text-[#1C4D8D]',
                drawer && !tabbed && 'col-start-1 row-start-2',
                tabbed && 'col-span-2 tabular-nums sm:col-span-1',
              )}
            >
              {section.slots.length} câu · {section.durationMinutes} phút
              {showSectionPoints && !drawer && (
                <span className={ds.successChip}>{sectionScore(section)}</span>
              )}
              {collapsible && (
                <ChevronDown
                  className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              )}
            </span>
            {drawer && !tabbed && (
              <span
                className={cn(
                  ds.successChip,
                  'col-start-2 row-span-2 row-start-1 text-sm font-bold tabular-nums',
                )}
              >
                {sectionScore(section)}
              </span>
            )}
          </Heading>
          {drawer ? (
            (section.description?.trim() ||
              showSharedGuideline ||
              section.scoringRuleNotes?.trim()) && (
              <div className="space-y-1.5 border-b border-[#C6D9ED] bg-[#F6FAFE] px-4 py-3 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                {section.description?.trim() && <p>{section.description}</p>}
                {showSharedGuideline && (
                  <p>
                    <strong>Hướng dẫn soạn đề: </strong>
                    {section.authoringGuidelineNotes}
                  </p>
                )}
                {section.scoringRuleNotes?.trim() && (
                  <p>
                    <strong>Hướng dẫn chấm: </strong>
                    {section.scoringRuleNotes}
                  </p>
                )}
              </div>
            )
          ) : (
            <>
              {section.description && (
                <p className="px-4 pt-2 text-xs leading-relaxed text-[#1E3A5F]">
                  {section.description}
                </p>
              )}
              {common && !hasOverrides && (
                <p className="mx-4 mt-2 rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-xs whitespace-pre-wrap text-[#1E3A5F]">
                  <strong className="text-[#0F2854]">Quy chế chấm: </strong>
                  {common}
                </p>
              )}
              {showSharedGuideline && (
                <p className="mx-4 mt-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-xs whitespace-pre-wrap text-[#1E3A5F]">
                  <strong className="text-[#0F2854]">Quy chuẩn soạn đề: </strong>
                  {section.authoringGuidelineNotes}
                </p>
              )}
            </>
          )}
          {drawer && !section.slots.length && (
            <p className="px-4 py-6 text-center text-sm text-[#486281]">
              Phần này chưa có câu hỏi.
            </p>
          )}
          <ul className={cn(ds.dividedRows, !drawer && 'px-4')}>
            {[...section.slots]
              .sort((a, b) => a.globalOrderIndex - b.globalOrderIndex)
              .map((slot) => {
                const own = scoringText(slot)
                const inheritedNotes = !own && hasOverrides ? common : undefined
                const slotMetaParts = [
                  !renderDrawerQuestion && !renderRules && slot.gradingMode
                    ? getGradingModeMeta(slot.gradingMode).shortLabel
                    : null,
                  ...(english
                    ? []
                    : [DIFFICULTY_LABELS[slot.difficulty], slot.bloomLevel, slot.cloCode]),
                  slot.maxAudioPlays ? 'Audio tối đa ' + slot.maxAudioPlays + ' lượt' : null,
                  slot.maxSubItems
                    ? (slot.minSubItems === slot.maxSubItems
                        ? slot.maxSubItems
                        : (slot.minSubItems ?? 0) + '–' + slot.maxSubItems) +
                      (drawer && slot.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
                        ? ' từ cần đọc'
                        : ' câu con')
                    : null,
                ].filter((value): value is string => Boolean(value))
                if (renderDrawerQuestion)
                  return (
                    <li key={slot.id} className="px-4 py-3">
                      {renderDrawerQuestion(slot, slotMetaParts)}
                    </li>
                  )
                return (
                  <li
                    key={slot.id}
                    className="flex items-start gap-2.5 py-2.5 text-xs text-[#1E3A5F]"
                  >
                    <span className="shrink-0 rounded-lg bg-[#DDEDFC] px-2 py-1 font-bold text-[#174379]">
                      Câu {slot.globalOrderIndex}
                    </span>
                    <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                      <p className="text-sm font-semibold wrap-anywhere text-[#0F2854]">
                        {slot.questionTypeName}
                      </p>
                      {renderMetadata
                        ? renderMetadata(slot)
                        : slotMetaParts.length > 0 && <p>{slotMetaParts.join(' · ')}</p>}
                      {(own || inheritedNotes) && (
                        <p className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-xs whitespace-pre-wrap text-[#1E3A5F]">
                          <strong className="text-[#0F2854]">{inheritedNotes ? 'Quy chế chấm: ' : 'Quy chế chấm riêng: '}</strong>
                          {own || inheritedNotes}
                        </p>
                      )}
                      {slot.authoringGuidelineNotes?.trim() && (
                        <p className="rounded-lg border border-[#DCE8F2] bg-[#F8FBFD] px-2.5 py-1.5 text-xs whitespace-pre-wrap text-[#1E3A5F]">
                          <strong className="text-[#0F2854]">Quy chuẩn soạn đề riêng: </strong>
                          {slot.authoringGuidelineNotes}
                        </p>
                      )}
                      {renderRules?.(slot)}
                    </div>
                    <span
                      className={cn(
                        ds.successChip,
                        'shrink-0 border-[#9ACBB7] bg-[#DFF3E9] text-[#155946]',
                      )}
                    >
                      {slot.maxPoints.toFixed(2)} đ
                    </span>
                  </li>
                )
              })}
          </ul>
        </Section>
        )
      })}
    </section>
  )
}
