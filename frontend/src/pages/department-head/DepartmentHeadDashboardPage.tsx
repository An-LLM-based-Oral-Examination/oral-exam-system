import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Bell,
  BookOpen,
  BookOpenCheck,
  ClipboardList,
  Compass,
  Database,
  Library,
  RefreshCw,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { coloredCardTones } from '@/design/coloredCardTones'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { EXAM_PREPARATION_PATH } from '@/lib/examPreparation'
import { cn } from '@/lib/utils'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { courseCloService } from '@/services/courseClo.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { questionReviewRequestService } from '@/services/questionReviewRequest.service'

interface DepartmentHeadKpis {
  managedCoursesCount: number | null
  pendingReviewRequestsCount: number | null
  pendingQuestionsCount: number | null
  activePreparationsCount: number | null
  totalPreparationsCount: number | null
}

interface WorkspaceActionItem {
  title: string
  description: string
  to: string
  icon: LucideIcon
}

const WORKSPACE_ACTIONS: readonly WorkspaceActionItem[] = [
  {
    title: 'Duyệt câu hỏi và đề',
    description: 'Xem xét các đề xuất câu hỏi mới từ giảng viên và phê duyệt vào ngân hàng.',
    to: ROUTE_PATHS.departmentHead.questionReview,
    icon: BookOpenCheck,
  },
  {
    title: 'Chuẩn bị đề thi',
    description: 'Tiếp nhận yêu cầu từ Khảo thí, phân công soạn đề và bàn giao bộ đề thi thật.',
    to: EXAM_PREPARATION_PATH,
    icon: ClipboardList,
  },
  {
    title: 'Quản lý môn học & Phân công giảng viên',
    description: 'Thiết lập chuẩn đầu ra (CLO), loại câu hỏi, khung đề và ngân hàng bộ đề theo môn.',
    to: ROUTE_PATHS.departmentHead.courses,
    icon: BookOpen,
  },
  {
    title: 'Phân công giảng viên theo học kỳ',
    description: 'Gán giảng viên phụ trách giảng dạy và soạn câu hỏi cho từng môn mở trong kỳ.',
    to: '/department-head/lecturer-assignments',
    icon: UsersRound,
  },
  {
    title: 'Lọc kho kỳ sau',
    description: 'Kiểm duyệt các câu hỏi tạo tay trong bộ đề thi để tuyển chọn bổ sung vào kho.',
    to: `${EXAM_PREPARATION_PATH}?view=curation`,
    icon: Database,
  },
  {
    title: 'Ngân hàng câu hỏi',
    description: 'Tra cứu, lọc theo chuẩn đầu ra và theo dõi toàn bộ câu hỏi thuộc bộ môn.',
    to: ROUTE_PATHS.departmentHead.questionBank,
    icon: Library,
  },
]

export function DepartmentHeadDashboardPage() {
  const [kpis, setKpis] = useState<DepartmentHeadKpis>({
    managedCoursesCount: null,
    pendingReviewRequestsCount: null,
    pendingQuestionsCount: null,
    activePreparationsCount: null,
    totalPreparationsCount: null,
  })
  const [loading, setLoading] = useState(true)
  const [partialError, setPartialError] = useState(false)
  const requestEpochRef = useRef(0)

  const loadKpis = useCallback(async (signal?: AbortSignal) => {
    const epoch = ++requestEpochRef.current
    setLoading(true)
    setPartialError(false)

    const [coursesRes, pendingReviewsRes, preparationsRes] = await Promise.allSettled([
      courseCloService.getManagedCourses(),
      questionReviewRequestService.list({ status: 'PENDING', page: 1 }, signal),
      examPreparationService.list(undefined, signal),
    ])

    if (signal?.aborted || requestEpochRef.current !== epoch) return

    const managedCoursesCount =
      coursesRes.status === 'fulfilled' && Array.isArray(coursesRes.value)
        ? coursesRes.value.length
        : null
    const pendingReviewRequestsCount =
      pendingReviewsRes.status === 'fulfilled'
        ? (pendingReviewsRes.value.totalCount ?? pendingReviewsRes.value.items.length)
        : null
    const pendingQuestionsCount =
      pendingReviewsRes.status === 'fulfilled'
        ? pendingReviewsRes.value.items.reduce((sum, item) => sum + (item.pending ?? 0), 0)
        : null
    const activePreparationsCount =
      preparationsRes.status === 'fulfilled' && Array.isArray(preparationsRes.value)
        ? preparationsRes.value.filter((item) => item.status !== 'HANDED_OVER').length
        : null
    const totalPreparationsCount =
      preparationsRes.status === 'fulfilled' && Array.isArray(preparationsRes.value)
        ? preparationsRes.value.length
        : null

    setKpis({
      managedCoursesCount,
      pendingReviewRequestsCount,
      pendingQuestionsCount,
      activePreparationsCount,
      totalPreparationsCount,
    })
    setPartialError(
      coursesRes.status === 'rejected' ||
        pendingReviewsRes.status === 'rejected' ||
        preparationsRes.status === 'rejected',
    )
    setLoading(false)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void loadKpis(controller.signal)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      requestEpochRef.current += 1
    }
  }, [loadKpis])

  const kpiCards = [
    {
      label: 'Môn phụ trách',
      value: kpis.managedCoursesCount !== null ? String(kpis.managedCoursesCount) : '—',
      suffix: 'môn',
      helper: 'Thiết lập CLO, khung đề và phân công giảng viên',
      to: ROUTE_PATHS.departmentHead.courses,
      linkLabel: 'Quản lý môn học',
      icon: BookOpen,
      cardClassName: coloredCardTones.blue,
      iconClassName: 'bg-[#1C4D8D] text-white',
    },
    {
      label: 'Câu hỏi chờ duyệt',
      value:
        kpis.pendingReviewRequestsCount !== null ? String(kpis.pendingReviewRequestsCount) : '—',
      suffix: 'phiếu',
      helper:
        kpis.pendingQuestionsCount !== null && kpis.pendingQuestionsCount > 0
          ? `${kpis.pendingQuestionsCount} câu hỏi đang chờ quyết định`
          : 'Các phiếu đề xuất mới từ giảng viên bộ môn',
      to: ROUTE_PATHS.departmentHead.questionReview,
      linkLabel: 'Mở danh sách duyệt',
      icon: BookOpenCheck,
      cardClassName: coloredCardTones.green,
      iconClassName: 'bg-[#14765e] text-white',
    },
    {
      label: 'Chuẩn bị đề đang xử lý',
      value: kpis.activePreparationsCount !== null ? String(kpis.activePreparationsCount) : '—',
      suffix: 'đợt',
      helper:
        kpis.totalPreparationsCount !== null
          ? `Tổng ${kpis.totalPreparationsCount} đợt chuẩn bị đề thi chính thức`
          : 'Theo dõi tiến độ soạn và bàn giao cho Khảo thí',
      to: EXAM_PREPARATION_PATH,
      linkLabel: 'Xem tiến độ đề thi',
      icon: ClipboardList,
      cardClassName: coloredCardTones.violet,
      iconClassName: 'bg-[#6d4cc4] text-white',
    },
  ]

  return (
    <div className={ds.page}>
      <PageBanner
        eyebrow="TRƯỞNG BỘ MÔN"
        title="Điều hành học thuật"
        description="Quản lý môn học, duyệt câu hỏi và chuẩn bị đề thi cho các môn phụ trách."
      />

      <section aria-label="Chỉ số điều hành bộ môn" className="grid gap-4 md:grid-cols-3">
        {kpiCards.map(
          ({
            label,
            value,
            suffix,
            helper,
            to,
            linkLabel,
            icon: Icon,
            cardClassName,
            iconClassName,
          }) => (
            <article
              key={label}
              className={cn(
                'flex flex-col justify-between gap-3 rounded-2xl border p-4 shadow-[0_7px_24px_rgba(15,40,84,0.04)]',
                cardClassName,
              )}
            >
              <div className="flex items-start gap-3.5">
                <span
                  className={cn(
                    'flex size-11 shrink-0 items-center justify-center rounded-xl shadow-xs',
                    iconClassName,
                  )}
                >
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
                    {label}
                  </p>
                  <div className="mt-1 flex items-baseline gap-1.5">
                    <strong className="text-2xl leading-none font-black tracking-[-0.03em] text-[#0F2854] tabular-nums">
                      {loading ? '…' : value}
                    </strong>
                    <span className="text-xs font-bold text-[#1C4D8D]">{suffix}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed font-medium text-[#1E3A5F]">
                    {helper}
                  </p>
                </div>
              </div>
              <div className="flex justify-end border-t border-[#9EB7D2]/40 pt-2.5">
                <Link
                  to={to}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#1C4D8D] transition hover:text-[#0F2854] hover:underline focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
                >
                  {linkLabel}
                  <ArrowRight className="size-3.5" aria-hidden="true" />
                </Link>
              </div>
            </article>
          ),
        )}
      </section>

      {partialError && !loading ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
        >
          <span>Một số chỉ số tổng quan chưa đồng bộ được. Các lối tắt nghiệp vụ bên dưới vẫn sẵn sàng.</span>
          <button
            type="button"
            onClick={() => void loadKpis()}
            className="font-bold text-[#1C4D8D] underline-offset-2 hover:underline"
          >
            Thử lại
          </button>
        </div>
      ) : null}

      <section className={ds.section} aria-labelledby="department-head-workspace-title">
        <SectionHeader
          icon={Compass}
          title={<span id="department-head-workspace-title">Không gian nghiệp vụ</span>}
          hint="Mỗi thao tác được giới hạn theo vai trò Trưởng bộ môn"
          action={
            <button
              type="button"
              onClick={() => void loadKpis()}
              disabled={loading}
              className={cn(ds.outlineButton, 'h-9 min-h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
            >
              <RefreshCw
                className={cn('size-3.5 motion-reduce:animate-none', loading && 'animate-spin')}
                aria-hidden="true"
              />
              Làm mới số liệu
            </button>
          }
        />
        <div className="grid gap-3.5 p-5 sm:grid-cols-2 lg:grid-cols-3">
          {WORKSPACE_ACTIONS.map(({ title, description, to, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              className="group flex flex-col justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-[#F8FBFD] p-4 transition duration-150 hover:border-[#1C4D8D] hover:bg-[#EDF5FD] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
            >
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#9EB7D2] bg-white text-[#1C4D8D] transition group-hover:border-[#1C4D8D] group-hover:bg-[#1C4D8D] group-hover:text-white">
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                    {title}
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-[#1E3A5F]">{description}</p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1 self-end text-xs font-bold text-[#1C4D8D]">
                Mở phân hệ
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </div>
        <div className="mx-5 mb-5 flex items-start gap-2.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-4 py-3 text-xs font-medium text-[#1E3A5F]">
          <Bell className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
          <p>
            Thông báo phát sinh đơn phúc khảo trong môn phụ trách được gửi tự động về hộp thư Thông
            báo trên thanh tiêu đề; quyền phân công và quyết định phúc khảo thuộc Cán bộ Khảo thí.
          </p>
        </div>
      </section>
    </div>
  )
}
