import type { ReactNode } from 'react'
import { examResultStyles } from './examResultStyles'

export function ExamResultOverview({ title, tags, children, score }: {
  title: ReactNode
  tags: ReactNode
  children: ReactNode
  score: ReactNode
}) {
  return (
    <section aria-label="Tổng quan kết quả" className={examResultStyles.overview}>
      <div className="min-w-0 self-center space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">{tags}</div>
        <h3 className="break-words text-lg font-bold text-[#0F2854] sm:text-xl">{title}</h3>
        {children}
      </div>
      {score}
    </section>
  )
}
