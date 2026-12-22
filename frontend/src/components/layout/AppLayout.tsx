import { WorkspaceNavigation } from './WorkspaceNavigation'
import { useEffect, useState } from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { DialogScope } from '@/design/DialogContext'
import { dialogPageName } from '@/routes/dialogPageNames'
import { resetBodyScrollLock } from '@/design/bodyScrollLock'
import { Navbar } from './Navbar'
import { Sidebar } from './Sidebar'
import { portalContentGutters, portalContentWidth } from './PortalChrome'
import { cn } from '@/lib/utils'

const SIDEBAR_COLLAPSED_STORAGE_KEY = 'oes:sidebar-collapsed'

function readSidebarCollapsedPreference(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

export function AppLayout({
  showSidebar = true,
  canvasClassName,
  headerClassName,
}: {
  showSidebar?: boolean
  canvasClassName?: string
  headerClassName?: string
}) {
  const location = useLocation()
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(readSidebarCollapsedPreference)
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false)
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : typeof window !== 'undefined'
        ? window.innerWidth >= 768
        : true,
  )

  useEffect(() => {
    resetBodyScrollLock()
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, isSidebarCollapsed ? '1' : '0')
    } catch {
      // Ignore storage quota/privacy mode errors
    }
  }, [isSidebarCollapsed])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mediaQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 768px)') : null
    const syncViewport = () => {
      const nextDesktop = mediaQuery ? mediaQuery.matches : window.innerWidth >= 768
      setIsDesktop(nextDesktop)
      if (nextDesktop) setIsMobileSidebarOpen(false)
    }
    syncViewport()
    mediaQuery?.addEventListener('change', syncViewport)
    window.addEventListener('resize', syncViewport)
    return () => {
      mediaQuery?.removeEventListener('change', syncViewport)
      window.removeEventListener('resize', syncViewport)
    }
  }, [])

  return (
    <WorkspaceNavigation>
    <div className={cn('min-h-dvh text-[#0F2854]', canvasClassName ?? 'bg-[#EFF4F9]')}>
      <a
        href="#portal-main-content"
        className="fixed top-3 left-3 z-[70] inline-flex min-h-11 -translate-y-20 items-center rounded-lg bg-[#1C4D8D] hover:bg-[#0F2854] px-4 py-2 text-sm font-bold text-white shadow-lg transition-transform focus:translate-y-0 focus:outline-none motion-reduce:transition-none"
      >
        Chuyển đến nội dung chính
      </a>

      {showSidebar && (
        <Sidebar
          collapsed={isSidebarCollapsed}
          mobileOpen={isMobileSidebarOpen}
          onCollapse={() => setIsSidebarCollapsed((isCollapsed) => !isCollapsed)}
          onMobileClose={() => setIsMobileSidebarOpen(false)}
        />
      )}

      <div
        data-layout-content
        className={cn(
          'min-h-dvh w-full min-w-0 motion-reduce:transition-none',
          showSidebar && isDesktop
            ? cn(
                'md:transition-[padding] md:duration-300 md:ease-out',
                isSidebarCollapsed ? 'md:pl-20' : 'md:pl-[220px] xl:pl-[240px]',
              )
            : 'pl-0',
        )}
      >
        <Navbar
          onOpenSidebar={showSidebar ? () => setIsMobileSidebarOpen(true) : undefined}
          headerClassName={headerClassName}
        />

        <main
          id="portal-main-content"
          tabIndex={-1}
          className={cn('pt-2 pb-5 focus:outline-none', portalContentGutters)}
        >
          <div className={portalContentWidth}>
            <DialogScope name={dialogPageName(location.pathname)}>
              <Outlet />
            </DialogScope>
          </div>
        </main>
      </div>
    </div>
    </WorkspaceNavigation>
  )
}
