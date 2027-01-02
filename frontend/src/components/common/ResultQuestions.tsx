import { Fragment, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { StatusTabs } from '@/components/common/StatusTabs'
import type { ResultSection } from '@/lib/resultSection'

interface ResultPoints {
  earnedPoints: number
  maxPoints: number
}

interface ResultQuestionsProps<T> {
  items: readonly T[]
  getKey: (item: T) => string
  getSection: (item: T) => ResultSection
  sectionTabsClassName?: string
  questionCount?: number
  // Blueprint scores already include the assigned weights and rounding.
  getPoints?: (item: T) => { question: ResultPoints; section?: ResultPoints } | null
  getScore?: (item: T) => number | null | undefined
  children: (item: T, index: number, first: boolean, points: ReactNode) => ReactNode
}

export function ResultQuestions<T>({ items, getKey, getSection, getScore, getPoints, questionCount, sectionTabsClassName, children }: ResultQuestionsProps<T>) {
  const [selected, setSelected] = useState<string>()
  const start = useRef<HTMLDivElement>(null)
  const count = Math.max(questionCount ?? 0, items.length, 1)
  const groups = new Map<string, {
    key: string
    order: number | null
    title: string
    rows: { item: T; index: number; points: ResultPoints | null; sectionPoints?: ResultPoints }[]
  }>()
  items.forEach((item, index) => {
    const section = getSection(item)
    const title = section.sectionTitle?.trim() ?? ''
    const order = section.sectionOrderIndex ?? null
    const key = section.sectionId?.trim() || (order !== null ? 'order:' + order : title || 'unassigned')
    if (!groups.has(key)) groups.set(key, { key, order, title, rows: [] })
    const weighted = getPoints?.(item)
    const score = getScore?.(item)
    const points = weighted?.question ?? (score == null ? null : { earnedPoints: score / count, maxPoints: 10 / count })
    groups.get(key)?.rows.push({ item, index, points, sectionPoints: weighted?.section })
  })
  const sections = Array.from(groups.values()).sort(
    (a, b) => (a.order ?? Infinity) - (b.order ?? Infinity),
  )
  function sectionPoints({ rows }: typeof sections[number], compact: boolean) {
    if (rows.some(row => row.points == null)) return null
    const section = rows[0]?.sectionPoints
    const earned = section?.earnedPoints ?? rows.reduce((sum, row) => sum + (row.points?.earnedPoints ?? 0), 0)
    const max = section?.maxPoints ?? rows.reduce((sum, row) => sum + (row.points?.maxPoints ?? 0), 0)
    const format = (value: number) => compact
      ? value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })
      : value.toFixed(2)
    return `${format(earned)}/${format(max)} đ`
  }
  const active = sections.find((section) => section.key === selected) ?? sections[0]
  if (!active) return null
  const description = active.title.replace(/^(?:phần|part)\s+\d+\s*(?:[:.·\-–—]\s*|$)/i, '').trim()
  const singlePoints = sections.length === 1 ? sectionPoints(active, false) : null

  return (
    <div className="min-w-0 space-y-2">
      {sections.length > 1 && (
        <>
          <div ref={start} />
          <div className={sectionTabsClassName ?? 'sticky top-0 z-20 bg-white py-2'}>
            <StatusTabs
              label="Các phần của bài thi"
              className="flex flex-nowrap gap-1 overflow-x-auto overflow-y-hidden border-b-0 shadow-[inset_0_-2px_0_#1C4D8D] [&>button]:shrink-0 [&>button]:whitespace-nowrap [&>button[aria-selected=true]]:mb-0 [&>button[aria-selected=true]]:border-b-white"
              value={active.key}
              options={sections.map((section, index) => {
                const { key, order } = section
                if (key === 'unassigned') return { value: key, label: 'Chưa phân phần' }
                const label = `Phần ${order ?? index + 1}`
                const points = sectionPoints(section, true)
                return {
                  value: key,
                  label: points ? (
                    <>
                      {label}
                      <span aria-hidden="true">·</span>
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-[#E2F3E8] px-1.5 py-0.5 font-bold tabular-nums text-[#17613A]">
                        {points}
                      </span>
                    </>
                  ) : label,
                }
              })}
              onChange={(key) => {
                if (key === active.key) return
                start.current?.scrollIntoView?.({ block: 'nearest' })
                setSelected(key)
              }}
            />
          </div>
          {description && (
            <h4 className="break-words px-1 pt-1 text-base font-bold text-[#0F2854]">
              {description}
            </h4>
          )}
        </>
      )}
      {singlePoints && (
        <div className="flex justify-end">
          <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#1C4D8D] tabular-nums">
            Phần: {singlePoints}
          </span>
        </div>
      )}
      <Fragment key={active.key}>
        {active.rows.map(({ item, index, points }, position) => (
          <Fragment key={getKey(item)}>
            {children(item, index, position === 0, points == null ? null : (
              <span className="shrink-0 rounded-full border border-[#80C9AF] bg-[#E1F8EE] px-2.5 py-1 text-sm font-extrabold tabular-nums text-[#086047]">
                {points.earnedPoints.toFixed(2)}/{points.maxPoints.toFixed(2)} đ
              </span>
            ))}
          </Fragment>
        ))}
      </Fragment>
    </div>
  )
}

export function ResultQuestion({ first, summary, children }: {
  first: boolean
  summary: ReactNode
  children: ReactNode
}) {
  return (
    <details open={first} className="group/question overflow-hidden rounded-2xl border border-[#91B5D9] bg-white shadow-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 bg-[#DCEFFB] px-4 py-3 transition-colors hover:bg-[#CDE6F8] [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown className="size-4 shrink-0 text-[#1C4D8D] group-open/question:rotate-180" aria-hidden />
      </summary>
      {children}
    </details>
  )
}
