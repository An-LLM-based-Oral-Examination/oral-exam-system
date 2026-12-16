import { ArrowLeft, ArrowRight } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import type { ComponentProps } from 'react'
import { SideDrawer } from '@/design/overlays'

export function ExamReviewDetailSurface({ embedded, children, bodyClassName, ...drawer }: ComponentProps<typeof SideDrawer> & { embedded: boolean }) {
  if (!embedded) return <>{children}</>
  return <SideDrawer {...drawer} size="2xl" nonModal bodyClassName={cn("review-scroll-area bg-[#F4FBFD]", bodyClassName)}>{children}</SideDrawer>
}

export function ReviewNavigation({ index, total, onSelect }: {
  index: number
  total: number
  onSelect: (index: number) => void
}) {
  if (index < 0) return null
  const button = cn(ds.outlineButton, 'size-9 min-h-0 rounded-xl p-0 disabled:opacity-35')
  return <>
    <button type="button" className={button} aria-label="Mục trước" disabled={index === 0}
      onClick={() => onSelect(index - 1)}><ArrowLeft className="size-4" /></button>
    <button type="button" className={button} aria-label="Mục tiếp theo" disabled={index >= total - 1}
      onClick={() => onSelect(index + 1)}><ArrowRight className="size-4" /></button>
  </>
}
