import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

export const portalContentGutters = 'px-4 sm:px-6 xl:px-8'
export const portalContentWidth = 'mx-auto w-full max-w-[1380px]'

export function PortalHeader({
  children,
  overlays,
  alignWithContent = false,
  headerClassName,
}: {
  children: ReactNode
  overlays?: ReactNode
  alignWithContent?: boolean
  headerClassName?: string
}) {
  return (
    <header
      className={cn(
        'sticky top-0 z-30 flex h-[68px] items-stretch py-2 sm:h-[77px]',
        headerClassName ?? 'bg-[#EFF4F9]',
        alignWithContent ? portalContentGutters : 'px-3 sm:px-6 xl:px-8',
      )}
    >
      <div
        className={cn(
          'flex min-h-0 w-full flex-1 items-center justify-between gap-2 rounded-2xl border border-[#4988C4] bg-white px-2.5 sm:gap-3 sm:px-4',
          alignWithContent && portalContentWidth,
        )}
      >
        {children}
      </div>
      {overlays}
    </header>
  )
}

export function PortalSidebar({ className, ...props }: ComponentProps<'aside'>) {
  return (
    <aside
      {...props}
      className={cn(
        'fixed inset-y-0 left-0 z-50 flex w-[240px] flex-col overflow-hidden border-r border-[#4988C4] bg-[#D7F1F8] text-[#0F2854] shadow-[4px_0_16px_rgba(15,40,84,0.08)] motion-reduce:transition-none md:translate-x-0 md:transition-[width] md:duration-300 md:ease-out',
        className,
      )}
    />
  )
}

export function PortalSidebarBrand({ children }: { children: ReactNode }) {
  return <div className="flex h-[77px] shrink-0 items-center gap-3 border-b border-[#4988C4] px-4">{children}</div>
}

export function PortalSidebarFooter({ children }: { children: ReactNode }) {
  return <div className="shrink-0 border-t border-[#4988C4] p-3">{children}</div>
}
