import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ChartPie } from 'lucide-react'
import { SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { EXAM_PREPARATION_PATH, preparationMatches } from '@/lib/examPreparation'
import type { ExamPreparation } from '@/types/examPreparation.types'

const stages = [
  { id: 'HANDED_OVER', label: 'Đã bàn giao', color: '#16836a' },
  { id: 'READY_FOR_HANDOVER', label: 'Đủ đề bàn giao', color: '#387BC2' },
  { id: 'PREPARING', label: 'Đang chuẩn bị', color: '#E79B32' },
  { id: 'REQUESTED', label: 'Chưa cấu hình', color: '#879DB8' },
]

export function HandoverChart({ rows, failed }: { rows?: ExamPreparation[]; failed: boolean }) {
  const [active, setActive] = useState('')
  const total = rows?.length ?? 0
  const groups = stages.map((s) => ({
    ...s,
    count: rows?.filter((p) => preparationMatches(p, s.id)).length ?? 0,
  }))
  const selected = groups.find((g) => g.id === active) || groups[0]
  const percent = total ? Math.round((selected.count * 100) / total) : 0
  return (
    <section className={ds.section + ' flex flex-col'}>
      <SectionHeader
        hint="Tỷ lệ các đợt thi theo trạng thái trong học kỳ."
        icon={ChartPie}
        title="Tiến độ bàn giao"
        badge={rows && total + ' đợt'}
      />
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-5 sm:flex-row sm:p-6">
        <div className="relative aspect-square w-44 shrink-0 sm:w-1/2 sm:max-w-56">
          <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
            <circle cx="60" cy="60" r="49" fill="none" stroke="#DFEAF5" strokeWidth="14" />
            {groups.map(({ id, color, count, label }, index) => {
              if (!count) return null
              const offset = (groups.slice(0, index).reduce((n, g) => n + g.count, 0) * 100) / total
              const length = (count * 100) / total
              return (
                <Link
                  key={id}
                  to={EXAM_PREPARATION_PATH + '?status=' + id}
                  tabIndex={-1}
                  onMouseEnter={() => setActive(id)}
                  onMouseLeave={() => setActive('')}
                >
                  <circle
                    cx="60"
                    cy="60"
                    r="49"
                    fill="none"
                    pathLength="100"
                    stroke={color}
                    strokeWidth={active === id ? 17 : 14}
                    strokeDasharray={
                      String(length === 100 ? 100 : length - Math.min(0.55, length / 5)) + ' 100'
                    }
                    strokeDashoffset={-offset}
                  >
                    <title>
                      {label} · {count}/{total} đợt
                    </title>
                  </circle>
                </Link>
              )
            })}
          </svg>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
            <strong className="text-3xl font-black text-[#0F2854]">
              {total ? percent + '%' : '—'}
            </strong>
            {total > 0 && (
              <span className="max-w-24 text-xs font-semibold text-[#375778]">
                {selected.label}
              </span>
            )}
          </div>
        </div>
        {total ? (
          <div className="w-full max-w-72 divide-y divide-[#D5E4F1]">
            {groups.map((g) => (
              <Link
                key={g.id}
                to={EXAM_PREPARATION_PATH + '?status=' + g.id}
                onMouseEnter={() => setActive(g.id)}
                onMouseLeave={() => setActive('')}
                onFocus={() => setActive(g.id)}
                onBlur={() => setActive('')}
                className="flex min-h-12 items-center gap-2 px-2 py-2 text-sm font-medium text-[#1E3A5F] hover:bg-[#E7F3FB]"
              >
                <span
                  className="size-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: g.color }}
                />
                {g.label}
                <strong className="ml-auto text-base text-[#0F2854] tabular-nums">{g.count}</strong>
              </Link>
            ))}
          </div>
        ) : (
          <p className="text-sm text-[#375778]">
            {failed
              ? 'Không tải được tiến độ.'
              : rows
                ? 'Chưa có đợt thi trong học kỳ này.'
                : 'Đang tải tiến độ…'}
          </p>
        )}
      </div>
    </section>
  )
}
