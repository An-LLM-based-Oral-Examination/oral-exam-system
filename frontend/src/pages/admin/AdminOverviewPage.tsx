import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  GraduationCap,
  LayoutDashboard,
  RefreshCw,
  SlidersHorizontal,
  UsersRound,
} from 'lucide-react'
import { ds } from '@/design/system'
import { extractProblemDetails, type NormalizedProblem } from '@/lib/problemDetails'
import { pickCurrentSemester } from '@/lib/semester'
import { cn } from '@/lib/utils'
import { ROUTE_PATHS } from '@/routes/routePaths'
import {
  adminService,
  type AdminCourseItem,
  type DlqByFlowTypeStats,
  type SemesterItem,
} from '@/services/admin.service'
import { AdminPageHeader } from '@/pages/admin/components/AdminPageHeader'
import { AdminResetExamDataCard } from '@/pages/admin/AdminResetExamDataCard'
import { AdminStatCard } from '@/pages/admin/components/AdminStatCard'
import { AdminStateBanner } from '@/pages/admin/components/AdminStateBanner'
import { adminUi } from '@/pages/admin/components/adminUi'

interface OverviewCounts {
  usersTotal: number | null
  semestersTotal: number | null
  activeSemesters: number | null
  coursesTotal: number | null
  activeCourses: number | null
}

const QUICK_NAV_ITEMS = [
  { title: 'Người dùng', to: ROUTE_PATHS.admin.users, icon: UsersRound },
  { title: 'Học kỳ', to: ROUTE_PATHS.admin.semesters, icon: CalendarDays },
  { title: 'Môn học & CLO', to: ROUTE_PATHS.admin.courses, icon: BookOpen },
  { title: 'Cấu hình luyện tập', to: ROUTE_PATHS.admin.configs, icon: SlidersHorizontal },
  { title: 'Thông báo', to: ROUTE_PATHS.admin.notifications, icon: Bell },
  { title: 'Nhật ký kiểm toán', to: ROUTE_PATHS.admin.auditLogs, icon: FileText },
] as const

function formatDateVi(raw?: string | null): string {
  if (!raw) return '—'
  const parsed = new Date(raw)
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toLocaleDateString('vi-VN')
}

export function AdminOverviewPage() {
  const [counts, setCounts] = useState<OverviewCounts>({
    usersTotal: null,
    semestersTotal: null,
    activeSemesters: null,
    coursesTotal: null,
    activeCourses: null,
  })
  const [semesters, setSemesters] = useState<SemesterItem[] | null>(null)
  const [courses, setCourses] = useState<AdminCourseItem[] | null>(null)
  const [dlqFlows, setDlqFlows] = useState<DlqByFlowTypeStats | null>(null)
  const [dlqError, setDlqError] = useState<NormalizedProblem | null>(null)
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [overviewError, setOverviewError] = useState<NormalizedProblem | null>(null)
  const overviewRequestRef = useRef(0)

  const loadAllOverview = useCallback(async () => {
    const overviewId = ++overviewRequestRef.current
    setOverviewLoading(true)
    setOverviewError(null)
    setDlqError(null)

    const [usersRes, semestersRes, coursesRes, runtimeRes] = await Promise.allSettled([
      adminService.getUsers({ page: 1, pageSize: 1 }),
      adminService.getSemesters(),
      adminService.getCourses(true),
      adminService.getRuntimeDiagnostics(),
    ])

    if (overviewId !== overviewRequestRef.current) return

    let firstOverviewError: NormalizedProblem | null = null

    const loadedSemesters = semestersRes.status === 'fulfilled' ? semestersRes.value : null
    const loadedCourses = coursesRes.status === 'fulfilled' ? coursesRes.value : null

    setSemesters(loadedSemesters)
    setCourses(loadedCourses)
    setCounts({
      usersTotal: usersRes.status === 'fulfilled' ? usersRes.value.totalCount : null,
      semestersTotal: loadedSemesters ? loadedSemesters.length : null,
      activeSemesters: loadedSemesters
        ? loadedSemesters.filter((item) => item.isActive).length
        : null,
      coursesTotal: loadedCourses ? loadedCourses.length : null,
      activeCourses: loadedCourses ? loadedCourses.filter((item) => item.isActive).length : null,
    })

    if (usersRes.status === 'rejected') {
      firstOverviewError = extractProblemDetails(
        usersRes.reason,
        'Không thể tải đầy đủ số liệu tổng quan người dùng.',
      )
    } else if (semestersRes.status === 'rejected') {
      firstOverviewError = extractProblemDetails(
        semestersRes.reason,
        'Không thể tải danh sách học kỳ.',
      )
    } else if (coursesRes.status === 'rejected') {
      firstOverviewError = extractProblemDetails(
        coursesRes.reason,
        'Không thể tải danh sách môn học.',
      )
    }
    setOverviewError(firstOverviewError)

    if (runtimeRes.status === 'fulfilled') {
      setDlqFlows(runtimeRes.value.deadLetterQueue.byFlowType)
      setDlqError(null)
    } else {
      setDlqFlows(null)
      setDlqError(
        extractProblemDetails(
          runtimeRes.reason,
          'Không thể tải số liệu bài chấm cần xử lý lại. Vui lòng thử lại.',
        ),
      )
    }

    setOverviewLoading(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAllOverview()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      overviewRequestRef.current += 1
    }
  }, [loadAllOverview])

  const adminDlqPending =
    dlqFlows !== null ? dlqFlows.practice + dlqFlows.mockExam + dlqFlows.inClassExam : null

  const dlqCardTone =
    adminDlqPending !== null && adminDlqPending >= 5
      ? 'danger'
      : adminDlqPending !== null && adminDlqPending > 0
        ? 'warning'
        : 'default'

  const activeSemesterList = semesters ? semesters.filter((item) => item.isActive) : []
  const currentSemester = pickCurrentSemester(activeSemesterList, true) ?? null

  const unassignedActiveCourses = courses
    ? courses.filter(
        (course) =>
          course.isActive && !course.departmentHeadUserId && !course.departmentHeadName,
      )
    : null

  const unassignedCount = unassignedActiveCourses?.length ?? 0
  const unassignedPreviewCodes = unassignedActiveCourses
    ? unassignedActiveCourses.slice(0, 3).map((course) => course.code)
    : []

  return (
    <div className={ds.page}>
      <AdminPageHeader
        icon={LayoutDashboard}
        title="Tổng quan quản trị đào tạo"
        description="Theo dõi tài khoản, học kỳ, danh mục môn học và các bài chấm cần xử lý lại."
        actions={
          <button
            type="button"
            onClick={() => void loadAllOverview()}
            disabled={overviewLoading}
            className={adminUi.btnSecondary}
          >
            <RefreshCw
              className={cn('size-4 motion-reduce:animate-none', overviewLoading && 'animate-spin')}
              strokeWidth={1.85}
              aria-hidden="true"
            />
            Làm mới tổng quan
          </button>
        }
      />

      {overviewError ? (
        <AdminStateBanner problem={overviewError} onRetry={() => void loadAllOverview()} />
      ) : null}

      {/* KPI Strip */}
      <section aria-label="Chỉ số tổng quan quản trị" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <AdminStatCard
          label="Tài khoản hệ thống"
          value={counts.usersTotal !== null ? counts.usersTotal.toLocaleString('vi-VN') : '—'}
          icon={UsersRound}
          to={ROUTE_PATHS.admin.users}
          linkLabel="Quản lý người dùng"
        />
        <AdminStatCard
          label="Học kỳ đang hoạt động"
          value={
            counts.activeSemesters !== null && counts.semestersTotal !== null
              ? `${counts.activeSemesters}/${counts.semestersTotal}`
              : '—'
          }
          icon={CalendarDays}
          to={ROUTE_PATHS.admin.semesters}
          linkLabel="Quản lý học kỳ"
        />
        <AdminStatCard
          label="Môn học đang mở"
          value={
            counts.activeCourses !== null && counts.coursesTotal !== null
              ? `${counts.activeCourses}/${counts.coursesTotal}`
              : '—'
          }
          icon={BookOpen}
          to={ROUTE_PATHS.admin.courses}
          linkLabel="Quản lý môn học"
        />
        <AdminStatCard
          label="Bài chấm cần xử lý lại"
          value={adminDlqPending !== null ? adminDlqPending.toLocaleString('vi-VN') : '—'}
          meta={
            dlqFlows
              ? `Luyện tập: ${dlqFlows.practice} · Thi thử: ${dlqFlows.mockExam} · Kiểm tra lớp: ${dlqFlows.inClassExam}`
              : undefined
          }
          icon={AlertTriangle}
          tone={dlqCardTone}
          to={ROUTE_PATHS.admin.dlq}
          linkLabel="Xem bài chấm lỗi"
        />
      </section>

      {/* Academic Attention + Quick Shortcuts side-by-side */}
      <section className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start">
        {/* Academic Status Panel */}
        <article
          aria-label="Tình trạng học thuật cần lưu ý"
          className={cn(adminUi.cardPadded, 'space-y-3.5')}
        >
          <div className="flex items-center justify-between gap-3 border-b border-[#CBD8E6] pb-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#1C4D8D] text-white shadow-xs">
                <ClipboardCheck className="size-4" strokeWidth={2} aria-hidden="true" />
              </span>
              <h2 className="text-base font-bold tracking-[-0.01em] text-[#0F2854]">
                Tình trạng học thuật cần lưu ý
              </h2>
            </div>
          </div>

          <div className="space-y-3">
            {/* 1. Active Semester */}
            <div className="flex flex-col gap-2.5 rounded-xl border border-[#CBD8E6] bg-[#f7fafd] p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#0F2854]">
                    <CalendarDays
                      className="size-4 text-[#1C4D8D]"
                      strokeWidth={1.9}
                      aria-hidden="true"
                    />
                    Học kỳ đang mở
                  </span>
                  {semesters === null ? null : currentSemester ? (
                    <span className={adminUi.badgeSuccess}>Đang mở</span>
                  ) : (
                    <span className={adminUi.badgeWarning}>Chưa mở học kỳ</span>
                  )}
                </div>

                {semesters === null ? (
                  <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                    {overviewLoading
                      ? 'Đang tải thông tin học kỳ…'
                      : 'Chưa tải được dữ liệu học kỳ.'}
                  </p>
                ) : currentSemester ? (
                  <div className="mt-1 space-y-0.5">
                    <p className="text-sm font-bold text-[#0F2854]">
                      <span className="font-mono text-[#1C4D8D]">{currentSemester.code}</span> ·{' '}
                      {currentSemester.name}
                      {activeSemesterList.length > 1 ? (
                        <span className="ml-1.5 text-xs font-semibold text-[#1E3A5F]">
                          (+{activeSemesterList.length - 1} học kỳ khác)
                        </span>
                      ) : null}
                    </p>
                    <p className="text-xs font-medium text-[#1E3A5F] tabular-nums">
                      Thời gian: {formatDateVi(currentSemester.startDate)} –{' '}
                      {formatDateVi(currentSemester.endDate)}
                    </p>
                  </div>
                ) : (
                  <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                    Chưa có học kỳ nào đang hoạt động. Mở học kỳ để giảng viên tạo lớp và tổ chức
                    thi.
                  </p>
                )}
              </div>

              <Link
                to={ROUTE_PATHS.admin.semesters}
                className={cn(adminUi.btnRowNeutral, 'min-h-11 shrink-0 sm:min-h-9')}
              >
                Quản lý học kỳ
                <ArrowRight className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </Link>
            </div>

            {/* 2. Active Courses Missing Department Head */}
            <div
              data-testid="unassigned-courses-alert"
              className={cn(
                'flex flex-col gap-2.5 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between',
                unassignedCount >= 5
                  ? 'border-rose-400 bg-rose-50'
                  : unassignedCount > 0
                    ? 'border-amber-400 bg-[#fff8eb]'
                    : 'border-[#CBD8E6] bg-[#f7fafd]',
              )}
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#0F2854]">
                    <GraduationCap
                      className={cn(
                        'size-4',
                        unassignedCount >= 5
                          ? 'text-rose-700'
                          : unassignedCount > 0
                            ? 'text-amber-700'
                            : 'text-[#1C4D8D]',
                      )}
                      strokeWidth={1.9}
                      aria-hidden="true"
                    />
                    Phân công Trưởng bộ môn
                  </span>
                  {unassignedActiveCourses === null ? null : unassignedCount > 0 ? (
                    <span
                      className={
                        unassignedCount >= 5 ? adminUi.badgeDanger : adminUi.badgeWarning
                      }
                    >
                      {unassignedCount} môn chưa phân công
                    </span>
                  ) : (
                    <span className={adminUi.badgeSuccess}>
                      <CheckCircle2 className="size-3.5" strokeWidth={2} aria-hidden="true" />
                      Đã phân công đủ
                    </span>
                  )}
                </div>

                {unassignedActiveCourses === null ? (
                  <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                    {overviewLoading
                      ? 'Đang kiểm tra phân công môn học…'
                      : 'Chưa tải được danh sách môn học.'}
                  </p>
                ) : unassignedCount > 0 ? (
                  <p className="mt-1 text-xs font-medium text-[#0F2854]">
                    Môn đang mở chưa có Trưởng bộ môn phụ trách:{' '}
                    <span className="font-mono font-bold text-[#1C4D8D]">
                      {unassignedPreviewCodes.join(', ')}
                    </span>
                    {unassignedCount > unassignedPreviewCodes.length
                      ? ` và ${unassignedCount - unassignedPreviewCodes.length} môn khác`
                      : ''}
                    .
                  </p>
                ) : (
                  <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                    Tất cả môn học đang mở đều đã được phân công Trưởng bộ môn phụ trách.
                  </p>
                )}
              </div>

              <Link
                to={ROUTE_PATHS.admin.courses}
                className={cn(
                  unassignedCount > 0 ? adminUi.btnRowPrimary : adminUi.btnRowNeutral,
                  'min-h-11 shrink-0 sm:min-h-9',
                )}
              >
                {unassignedCount > 0 ? 'Phân công ngay' : 'Xem môn học'}
                <ArrowRight className="size-3.5" strokeWidth={2} aria-hidden="true" />
              </Link>
            </div>

            {/* 3. Grading Tasks Needing Reprocessing */}
            <div
              data-testid="overview-grading-issues-card"
              className={cn(
                'flex flex-col gap-3 rounded-xl border p-3.5 sm:flex-row sm:items-center sm:justify-between',
                adminDlqPending !== null && adminDlqPending >= 5
                  ? 'border-rose-400 bg-rose-50'
                  : adminDlqPending !== null && adminDlqPending > 0
                    ? 'border-amber-400 bg-[#fff8eb]'
                    : 'border-[#CBD8E6] bg-[#f7fafd]',
              )}
            >
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#0F2854]">
                    <AlertTriangle
                      className={cn(
                        'size-4',
                        adminDlqPending !== null && adminDlqPending >= 5
                          ? 'text-rose-700'
                          : adminDlqPending !== null && adminDlqPending > 0
                            ? 'text-amber-700'
                            : 'text-[#1C4D8D]',
                      )}
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                    Bài chấm cần xử lý lại
                  </span>
                  {adminDlqPending !== null ? (
                    <span
                      className={
                        adminDlqPending >= 5
                          ? adminUi.badgeDanger
                          : adminDlqPending > 0
                            ? adminUi.badgeWarning
                            : adminUi.badgeSuccess
                      }
                    >
                      {adminDlqPending > 0
                        ? `${adminDlqPending.toLocaleString('vi-VN')} bài chờ xử lý`
                        : 'Ổn định'}
                    </span>
                  ) : null}
                </div>

                {dlqError ? (
                  <p className="text-xs font-medium text-rose-800">{dlqError.detail}</p>
                ) : dlqFlows ? (
                  <div className="flex flex-wrap gap-2 text-xs font-semibold text-[#1E3A5F] tabular-nums">
                    <span className="rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1">
                      Luyện tập: <strong className="text-[#0F2854]">{dlqFlows.practice}</strong>
                    </span>
                    <span className="rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1">
                      Thi thử: <strong className="text-[#0F2854]">{dlqFlows.mockExam}</strong>
                    </span>
                    <span className="rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1">
                      Kiểm tra trên lớp:{' '}
                      <strong className="text-[#0F2854]">{dlqFlows.inClassExam}</strong>
                    </span>
                  </div>
                ) : (
                  <p className="text-xs font-medium text-[#1E3A5F]">
                    Đang tải thống kê bài chấm lỗi…
                  </p>
                )}
              </div>

              {dlqError ? (
                <button
                  type="button"
                  onClick={() => void loadAllOverview()}
                  className={cn(adminUi.btnSecondary, 'shrink-0')}
                >
                  Thử lại
                </button>
              ) : (
                <Link
                  to={ROUTE_PATHS.admin.dlq}
                  className={cn(
                    adminDlqPending !== null && adminDlqPending > 0
                      ? adminUi.btnPrimary
                      : adminUi.btnSecondary,
                    'shrink-0',
                  )}
                >
                  {adminDlqPending !== null && adminDlqPending > 0
                    ? 'Xử lý bài chấm lỗi'
                    : 'Xem bài chấm lỗi'}
                  <ArrowRight className="size-4" strokeWidth={2} aria-hidden="true" />
                </Link>
              )}
            </div>
          </div>
        </article>

        {/* Compact Quick Shortcuts strictly within /admin/* */}
        <article
          aria-label="Điều hướng nhanh phân hệ quản trị"
          className={cn(adminUi.cardPadded, 'space-y-3.5')}
        >
          <div className="flex items-center justify-between gap-2 border-b border-[#CBD8E6] pb-3">
            <h2 className="text-base font-bold tracking-[-0.01em] text-[#0F2854]">
              Truy cập nhanh
            </h2>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
            {QUICK_NAV_ITEMS.map(({ title, to, icon: Icon }) => (
              <Link
                key={to}
                to={to}
                className="group flex min-h-12 items-center justify-between gap-2 rounded-xl border border-[#7290B0] bg-[#f8fbfe] px-3 py-2.5 text-sm font-semibold text-[#0F2854] transition-colors duration-150 hover:border-[#1C4D8D] hover:bg-[#edf5fd] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-[#9EB7D2] bg-white text-[#1C4D8D]">
                    <Icon className="size-4" strokeWidth={1.85} aria-hidden="true" />
                  </span>
                  <span className="leading-snug">{title}</span>
                </span>
                <ArrowRight
                  className="size-4 shrink-0 text-[#1C4D8D] transition-colors duration-150 group-hover:text-[#0F2854] motion-reduce:transition-none"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </Link>
            ))}
          </div>
        </article>
      </section>

      {/* Khu vực Bảo trì ở cuối trang */}
      <AdminResetExamDataCard onResetSuccess={() => void loadAllOverview()} />
    </div>
  )
}
