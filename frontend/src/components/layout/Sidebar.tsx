import { useWorkspaceNavigation } from './WorkspaceNavigation'
import { useWorkBadges } from './useWorkBadges'
import { PortalSidebar, PortalSidebarBrand, PortalSidebarFooter } from '@/components/layout/PortalChrome'
import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  AudioLines,
  Bell,
  Mic2,
  TimerReset,
  BookOpenCheck,
  BookOpen,
  CalendarDays,
  ChevronLeft,
  ClipboardCheck,
  ClipboardList,
  FileBarChart2,
  FileCheck2,
  FilePenLine,
  PenLine,
  FileText,
  LayoutDashboard,
  PanelLeftClose,
  PanelLeftOpen,
  ScanSearch,
  SlidersHorizontal,
  UsersRound,
  X,
  type LucideIcon,
} from 'lucide-react'
import universityTechLogo from '@/assets/university-tech-logo.png'
import { lockBodyScroll } from '@/design/bodyScrollLock'
import { cn } from '@/lib/utils'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole, type CanonicalRole } from '@/routes/routeAccess'
import { ROUTE_PATHS } from '@/routes/routePaths'

interface SidebarProps {
  collapsed: boolean
  mobileOpen: boolean
  onCollapse: () => void
  onMobileClose: () => void
}

interface InstructorNavigationItem {
  label: string
  path: string
  icon: LucideIcon
  group?: string
  end?: boolean
}

const PORTAL_NAVIGATION: Record<CanonicalRole, InstructorNavigationItem[]> = {
  Student: [
    {
      label: 'Tổng quan',
      path: '/student/overview',
      icon: LayoutDashboard,
      end: true,
    },
    {
      label: 'Lớp học của tôi',
      path: '/classes',
      icon: UsersRound,
    },
    {
      group: 'Luyện tập',
      label: 'Luyện tập',
      path: '/practice',
      icon: Mic2,
      end: true,
    },
    {
      group: 'Luyện tập',
      label: 'Trợ giảng AI Live',
      path: '/practice/live',
      icon: AudioLines,
      end: true,
    },
    {
      group: 'Thi cử',
      label: 'Thi thử',
      path: '/mock-exam',
      icon: TimerReset,
    },
    {
      group: 'Thi cử',
      label: 'Thi chính thức',
      path: '/exam',
      icon: CalendarDays,
    },
  ],
  Instructor: [
    { label: 'Tổng quan', path: ROUTE_PATHS.lecturer.dashboard, icon: LayoutDashboard, end: true },
    { label: 'Quản lý lớp học', path: ROUTE_PATHS.lecturer.classes, icon: UsersRound },
    { group: 'Quản lý câu hỏi', label: 'Câu hỏi của tôi', path: ROUTE_PATHS.lecturer.questionBank, icon: PenLine },
    { group: 'Quản lý câu hỏi', label: 'Ngân hàng câu hỏi', path: ROUTE_PATHS.lecturer.questionBank + '?view=bank', icon: BookOpenCheck },
    { label: 'Soạn đề thi', path: '/lecturer/exam-authoring', icon: FilePenLine },
    { group: 'Coi thi và chấm thi', label: 'Ca coi thi', path: ROUTE_PATHS.proctor.shifts, icon: CalendarDays },
    { group: 'Coi thi và chấm thi', label: 'Hậu kiểm theo ca', path: ROUTE_PATHS.lecturer.audit, icon: FileCheck2 },
    { group: 'Coi thi và chấm thi', label: 'Chấm phúc khảo', path: ROUTE_PATHS.lecturer.appeals, icon: ClipboardCheck },
  ],
  DepartmentHead: [
    { label: 'Tổng quan', path: ROUTE_PATHS.departmentHead.dashboard, icon: LayoutDashboard, end: true },
    { label: 'Quản lý môn học', path: ROUTE_PATHS.departmentHead.courses, icon: BookOpen },
    { group: 'Quản lý câu hỏi', label: 'Yêu cầu duyệt', path: ROUTE_PATHS.departmentHead.questionReview, icon: FileCheck2 },
    { group: 'Quản lý câu hỏi', label: 'Ngân hàng câu hỏi', path: ROUTE_PATHS.departmentHead.questionBank, icon: BookOpenCheck },
    { group: 'Quản lý đề thi', label: 'Chuẩn bị đề', path: '/department-head/exam-structures', icon: ClipboardList },
    { group: 'Quản lý đề thi', label: 'Ngân hàng đề', path: '/department-head/exam-structures?view=bank', icon: BookOpen },
    // Tạm ẩn Hiệu chuẩn điểm AI trên sidebar trưởng bộ môn.
  ],
  ExaminationOfficer: [
    { label: 'Tổng quan', path: '/examination-officer/dashboard', icon: LayoutDashboard, end: true },
    { label: 'Kỳ thi chính thức', path: '/examination-officer/exams', icon: CalendarDays },
    { label: 'Giám sát phòng thi', path: '/examination-officer/monitor', icon: ScanSearch },
    { label: 'Công bố điểm', path: '/examination-officer/grades', icon: FileBarChart2 },
    { label: 'Phúc khảo', path: '/examination-officer/appeals', icon: ClipboardCheck },
    { label: 'Bài chấm cần xử lý', path: '/examination-officer/dlq', icon: AlertTriangle },
  ],
  Proctor: [
    { label: 'Tổng quan', path: ROUTE_PATHS.proctor.overview, icon: LayoutDashboard, end: true },
    {
      group: 'Coi thi',
      label: 'Lịch phân công',
      path: ROUTE_PATHS.proctor.shifts,
      icon: CalendarDays,
      end: true,
    },
    {
      group: 'Lịch sử',
      label: 'Lịch sử coi thi',
      path: ROUTE_PATHS.proctor.history,
      icon: ClipboardList,
      end: true,
    },
  ],
  Admin: [
    { label: 'Tổng quan', path: ROUTE_PATHS.admin.dashboard, icon: LayoutDashboard, end: true },
    { label: 'Hiệu chuẩn điểm AI', path: ROUTE_PATHS.admin.aiCalibration, icon: Activity },
    { label: 'Người dùng', path: ROUTE_PATHS.admin.users, icon: UsersRound },
    { label: 'Học kỳ', path: ROUTE_PATHS.admin.semesters, icon: CalendarDays },
    { label: 'Môn học & CLO', path: ROUTE_PATHS.admin.courses, icon: BookOpen },
    { label: 'Cấu hình luyện tập', path: ROUTE_PATHS.admin.configs, icon: SlidersHorizontal },
    { label: 'Thông báo hệ thống', path: ROUTE_PATHS.admin.notifications, icon: Bell },
    { label: 'Nhật ký kiểm toán', path: ROUTE_PATHS.admin.auditLogs, icon: FileText },
    { label: 'Bài chấm cần xử lý', path: ROUTE_PATHS.admin.dlq, icon: AlertTriangle },
  ],
}

interface AdminNavGroup {
  id: string
  label: string
  paths: readonly string[]
}

const ADMIN_NAV_GROUPS: readonly AdminNavGroup[] = [
  {
    id: 'monitoring-accounts',
    label: 'Giám sát & Tài khoản',
    paths: [ROUTE_PATHS.admin.dashboard, ROUTE_PATHS.admin.aiCalibration, ROUTE_PATHS.admin.users],
  },
  {
    id: 'academic',
    label: 'Học thuật',
    paths: [ROUTE_PATHS.admin.semesters, ROUTE_PATHS.admin.courses],
  },
  {
    id: 'system-incidents',
    label: 'Hệ thống & Sự cố',
    paths: [
      ROUTE_PATHS.admin.configs,
      ROUTE_PATHS.admin.notifications,
      ROUTE_PATHS.admin.auditLogs,
      ROUTE_PATHS.admin.dlq,
    ],
  },
]

export function Sidebar({ collapsed, mobileOpen, onCollapse, onMobileClose }: SidebarProps) {
  const location = useLocation()
  const { user } = useAuth()
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  )
  const portalRole = user ? canonicalRole(user.role) : null
  const navigation = useWorkspaceNavigation()
  const badges = useWorkBadges(portalRole, user?.id, location.pathname)
  const params = new URLSearchParams(location.search)
  const bank = ['curation', 'bank'].includes(params.get('view') ?? '')
  const visibleNavigation = portalRole ? PORTAL_NAVIGATION[portalRole] : []
  const portalTitle =
    portalRole === 'Student' ? 'Cổng sinh viên' : portalRole === 'DepartmentHead'
      ? 'Cổng Trưởng BM'
      : portalRole === 'Admin'
        ? 'Cổng quản trị'
        : portalRole === 'Proctor'
          ? 'Cổng Giám thị'
          : portalRole === 'ExaminationOfficer'
            ? 'Cổng Khảo thí'
            : 'Cổng giảng viên'

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mediaQuery =
      typeof window.matchMedia === 'function' ? window.matchMedia('(min-width: 768px)') : null
    const syncMatches = () => setIsDesktop(mediaQuery ? mediaQuery.matches : window.innerWidth >= 768)
    syncMatches()
    mediaQuery?.addEventListener('change', syncMatches)
    window.addEventListener('resize', syncMatches)
    return () => {
      mediaQuery?.removeEventListener('change', syncMatches)
      window.removeEventListener('resize', syncMatches)
    }
  }, [])

  useEffect(() => {
    if (!mobileOpen) return

    const unlock = lockBodyScroll()
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onMobileClose()
    }

    document.addEventListener('keydown', handleKeyDown)

    return () => {
      unlock()
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [mobileOpen, onMobileClose])

  const isSidebarHidden = !isDesktop && !mobileOpen

  return (
    <>
      <button
        type="button"
        aria-label="Đóng menu điều hướng"
        aria-hidden={!mobileOpen}
        tabIndex={mobileOpen ? 0 : -1}
        disabled={!mobileOpen}
        className={cn(
          'fixed inset-0 z-40 bg-[#0F2854]/55 backdrop-blur-[2px] transition-opacity motion-reduce:transition-none md:hidden',
          mobileOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
        )}
        onClick={onMobileClose}
      />

      <PortalSidebar
        aria-label="Điều hướng portal"
        aria-hidden={isSidebarHidden || undefined}
        inert={isSidebarHidden || undefined}
        className={cn(
          collapsed ? 'md:w-20' : 'md:w-[220px] xl:w-[240px]',
          mobileOpen ? 'translate-x-0 transition-transform duration-200 ease-out' : '-translate-x-full',
        )}
      >
        <PortalSidebarBrand>
          <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-[#4988C4] bg-white p-0.5">
            <img
              src={universityTechLogo}
              alt="University Tech"
              className="size-full object-contain"
              draggable={false}
            />
          </div>

          <div className={cn('min-w-0', collapsed && 'md:hidden')}>
            <p className="text-xs font-bold tracking-[0.14em] text-[#1C4D8D] uppercase">
              {portalTitle}
            </p>
            <p className="mt-0.5 truncate text-base font-bold tracking-[-0.02em] text-[#0F2854]">
              OralExam AI
            </p>
          </div>

          <button
            type="button"
            onClick={onMobileClose}
            className="ml-auto flex size-11 shrink-0 items-center justify-center rounded-lg text-[#1C4D8D] transition-colors duration-150 hover:bg-[#4988C4]/10 hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none md:hidden"
            aria-label="Đóng menu"
          >
            <X className="size-5" strokeWidth={2} aria-hidden="true" />
          </button>
        </PortalSidebarBrand>

        <div className="flex-1 overflow-y-auto overscroll-contain px-3 py-2">

          <nav
            className={portalRole === 'Admin' ? 'space-y-3' : 'space-y-1.5'}
            aria-label="Các phân hệ portal"
          >
            {portalRole === 'Admin'
              ? ADMIN_NAV_GROUPS.map((group, groupIndex) => {
                  const groupItems = visibleNavigation.filter((item) =>
                    group.paths.includes(item.path),
                  )
                  if (groupItems.length === 0) return null
                  return (
                    <div key={group.id} className="space-y-1.5">
                      {groupIndex > 0 ? (
                        <div
                          aria-hidden="true"
                          className={cn(
                            'hidden border-t border-[#4988C4]/45',
                            collapsed && 'md:my-1.5 md:block',
                          )}
                        />
                      ) : null}
                      <p
                        className={cn(
                          'px-3 pt-1 pb-0.5 text-[11px] font-bold tracking-[0.08em] text-[#1C4D8D] uppercase',
                          collapsed && 'md:hidden',
                        )}
                      >
                        {group.label}
                      </p>
                      {groupItems.map(({ label, path, icon: Icon, end }) => (
                        <NavLink
                          key={path}
                          to={path}
                          end={end}
                          onClick={onMobileClose}
                          title={collapsed ? label : undefined}
                          className={({ isActive }) =>
                            cn(
                              'group relative flex min-h-11 items-center gap-3 overflow-hidden rounded-xl px-3 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                              isActive
                                ? 'bg-[#1C4D8D] text-white'
                                : 'bg-[#D7F1F8] text-[#1C4D8D] hover:bg-[#c5e8f3] hover:text-[#0F2854]',
                              collapsed && 'md:justify-center md:px-0',
                            )
                          }
                        >
                          {({ isActive }) => (
                            <>
                              <Icon
                                className="size-[18px] shrink-0"
                                strokeWidth={isActive ? 2 : 1.85}
                                aria-hidden="true"
                              />
                              <span className={cn('min-w-0 flex-1 truncate', collapsed && 'md:hidden')}>
                                {label}
                              </span>
                            </>
                          )}
                        </NavLink>
                      ))}
                    </div>
                  )
                })
              : portalRole === 'Student' || portalRole === 'Instructor' || portalRole === 'DepartmentHead' || portalRole === 'Proctor'
              ? visibleNavigation.map(({ group, label, path, icon: Icon, end }, index) => {
                  const [base, query] = path.split('?')
                  const hasViews = base === ROUTE_PATHS.lecturer.questionBank || base === '/department-head/exam-structures'
                  const active = location.pathname === ROUTE_PATHS.lecturer.dashboard
                    ? path === location.pathname
                    : (base === '/practice' && location.pathname === '/practice/session') ||
                      (base === '/classes' && location.pathname === '/in-class-exam') ||
                      (location.pathname === base || (!end && location.pathname.startsWith(base + '/'))) &&
                    (!hasViews || Boolean(query) === bank)
                  let to = path
                  if (hasViews && location.pathname === base) {
                    const next = new URLSearchParams(params)
                    if (query) next.set('view', 'bank')
                    else next.delete('view')
                    to = base + (next.size ? '?' + next.toString() : '')
                  }
                  if (path === ROUTE_PATHS.departmentHead.questionReview && location.pathname === ROUTE_PATHS.departmentHead.questionBank)
                    to += navigation?.reviewSearch ?? ''
                  const count = badges[path] ?? 0
                  const startsSection = index > 0 && group !== visibleNavigation[index - 1].group
                  const needsReview = path === ROUTE_PATHS.lecturer.audit ||
                    path === ROUTE_PATHS.lecturer.appeals ||
                    path === ROUTE_PATHS.departmentHead.questionReview
                  return (
                    <div key={path}>
                      {startsSection && (
                        <div aria-hidden="true" className="pt-1.5 pb-3">
                          <div className="border-t border-[#4988C4]/35" />
                        </div>
                      )}
                      {group && (startsSection || index === 0) && (
                        <h2 className={cn(
                          'flex items-center gap-2 px-2.5 pt-1 pb-2 text-[11px] font-bold tracking-[0.06em] text-[#385878] uppercase',
                          collapsed && 'md:sr-only',
                        )}>
                          <span aria-hidden="true" className="h-3 w-1 rounded-full bg-[#4988C4]" />
                          {group}
                        </h2>
                      )}
                      <Link to={to} aria-current={active ? 'page' : undefined} onClick={onMobileClose}
                        title={count > 0 ? `${label} · ${count}` : collapsed ? label : undefined}
                        className={cn('relative flex min-h-11 items-center gap-2 rounded-xl px-2.5 text-[13.5px] font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-[#1C4D8D]',
                          active ? 'bg-[#1C4D8D] text-white shadow-[0_4px_10px_rgba(28,77,141,0.18)]' : 'text-[#133A6D] hover:bg-white/75 hover:text-[#0F2854]',
                          group && !(collapsed && isDesktop) && 'pl-4',
                          collapsed && 'md:justify-center md:px-0')}>
                        <Icon className="size-[17px] shrink-0" strokeWidth={active ? 2.1 : 1.85} aria-hidden="true" />
                        <span className={cn('min-w-0 flex-1 leading-snug', collapsed && 'md:sr-only')}>{label}</span>
                        {count > 0 && (
                          <span className={cn(
                            'inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border px-1.5 text-[11px] leading-none font-bold tabular-nums',
                            active ? 'border-white/30 bg-white/20 text-white'
                              : needsReview ? 'border-amber-300 bg-amber-50 text-amber-800'
                              : 'border-[#9EB7D2] bg-white/90 text-[#1C4D8D]',
                            collapsed && 'md:absolute md:top-0 md:right-0 md:h-4 md:min-w-4 md:px-1 md:text-[10px]',
                          )}>
                            {count > 99 ? '99+' : count}
                          </span>
                        )}
                      </Link>
                    </div>
                  )
                })
              : visibleNavigation.map(({ label, path, icon: Icon, end }) => (
                  <NavLink
                    key={path}
                    to={path}
                    end={end}
                    onClick={onMobileClose}
                    title={collapsed ? label : undefined}
                    className={({ isActive }) =>
                      cn(
                        'group relative flex min-h-11 items-center gap-3 overflow-hidden rounded-xl px-3 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                        isActive
                          ? 'bg-[#1C4D8D] text-white'
                          : 'bg-[#D7F1F8] text-[#1C4D8D] hover:bg-[#c5e8f3] hover:text-[#0F2854]',
                        collapsed && 'md:justify-center md:px-0',
                      )
                    }
                  >
                    <Icon className="size-[18px] shrink-0" strokeWidth={1.85} aria-hidden="true" />
                    <span className={cn('min-w-0 flex-1 truncate', collapsed && 'md:hidden')}>
                      {label}
                    </span>
                  </NavLink>
                ))}
          </nav>
        </div>

        <PortalSidebarFooter>
          <button
            type="button"
            onClick={onCollapse}
            className={cn(
              'hidden min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-[#4988C4] bg-[#D7F1F8] text-xs font-semibold text-[#0F2854] transition motion-reduce:transition-none hover:border-[#1C4D8D] hover:bg-[#c5e8f3] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] md:flex',
              !collapsed && 'justify-between px-3',
            )}
            aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            aria-expanded={!collapsed}
          >
            {collapsed ? (
              <PanelLeftOpen className="size-4" strokeWidth={1.85} aria-hidden="true" />
            ) : (
              <>
                <span className="flex items-center gap-2">
                  <PanelLeftClose className="size-4" strokeWidth={1.85} aria-hidden="true" />
                  Thu gọn
                </span>
                <ChevronLeft className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </>
            )}
          </button>
        </PortalSidebarFooter>
      </PortalSidebar>
    </>
  )
}
