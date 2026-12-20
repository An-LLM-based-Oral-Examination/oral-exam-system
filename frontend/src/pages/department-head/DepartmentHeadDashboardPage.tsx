import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  ClipboardList,
  Clock3,
  Compass,
  Database,
  Library,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import {
  EXAM_PREPARATION_PATH,
  PREPARATION_LABELS,
  preparationDate,
} from '@/lib/examPreparation'
import { cn } from '@/lib/utils'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { courseCloService } from '@/services/courseClo.service'
import { examPreparationService } from '@/services/examPreparation.service'
import {
  questionReviewRequestService,
  type ReviewRequest,
} from '@/services/questionReviewRequest.service'
import type { ExamPreparation } from '@/types/examPreparation.types'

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
  iconClass: string
}

const WORKSPACE_ACTIONS: readonly WorkspaceActionItem[] = [
  {
    title: 'Duyệt câu hỏi và đề',
    description: 'Xem xét và phê duyệt câu hỏi giảng viên gửi lên.',
    to: ROUTE_PATHS.departmentHead.questionReview,
    icon: BookOpenCheck,
    iconClass:
      'bg-[linear-gradient(135deg,#059669_0%,#10B981_100%)] text-white shadow-[0_4px_10px_-3px_rgba(5,150,105,0.36)]',
  },
  {
    title: 'Chuẩn bị đề thi',
    description: 'Phân công soạn và bàn giao bộ đề thi thật cho Khảo thí.',
    to: EXAM_PREPARATION_PATH,
    icon: ClipboardList,
    iconClass:
      'bg-[linear-gradient(135deg,#6D28D9_0%,#8B5CF6_100%)] text-white shadow-[0_4px_10px_-3px_rgba(109,40,217,0.36)]',
  },
  {
    title: 'Quản lý môn học & Phân công giảng viên',
    description: 'Cấu hình CLO, loại câu hỏi, khung đề 2 tầng và bộ đề.',
    to: ROUTE_PATHS.departmentHead.courses,
    icon: BookOpen,
    iconClass: 'bg-[#E7F3FB] text-[#1C4D8D]',
  },
  {
    title: 'Phân công giảng viên theo học kỳ',
    description: 'Gán giảng viên phụ trách dạy và soạn đề theo từng kỳ.',
    to: '/department-head/lecturer-assignments',
    icon: UsersRound,
    iconClass: 'bg-[#E7F3FB] text-[#1C4D8D]',
  },
  {
    title: 'Lọc kho kỳ sau',
    description: 'Tuyển chọn câu hỏi tạo tay đạt chuẩn để bổ sung vào kho.',
    to: `${EXAM_PREPARATION_PATH}?view=curation`,
    icon: Database,
    iconClass:
      'bg-[linear-gradient(135deg,#D97706_0%,#F59E0B_100%)] text-white shadow-[0_4px_10px_-3px_rgba(217,119,6,0.36)]',
  },
  {
    title: 'Ngân hàng câu hỏi',
    description: 'Tra cứu và lọc toàn bộ câu hỏi của bộ môn theo CLO.',
    to: ROUTE_PATHS.departmentHead.questionBank,
    icon: Library,
    iconClass:
      'bg-[linear-gradient(135deg,#4338CA_0%,#6366F1_100%)] text-white shadow-[0_4px_10px_-3px_rgba(67,56,202,0.36)]',
  },
]

function parseDeadlineTime(value?: string | null): number {
  if (!value) return Number.POSITIVE_INFINITY
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : Number.POSITIVE_INFINITY
}

export function DepartmentHeadDashboardPage() {
  const [kpis, setKpis] = useState<DepartmentHeadKpis>({
    managedCoursesCount: null,
    pendingReviewRequestsCount: null,
    pendingQuestionsCount: null,
    activePreparationsCount: null,
    totalPreparationsCount: null,
  })
  const [pendingReviews, setPendingReviews] = useState<ReviewRequest[]>([])
  const [activePreparations, setActivePreparations] = useState<ExamPreparation[]>([])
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
    const pendingItems =
      pendingReviewsRes.status === 'fulfilled' && Array.isArray(pendingReviewsRes.value.items)
        ? pendingReviewsRes.value.items
        : []
    const pendingReviewRequestsCount =
      pendingReviewsRes.status === 'fulfilled'
        ? (pendingReviewsRes.value.totalCount ?? pendingItems.length)
        : null
    const pendingQuestionsCount =
      pendingReviewsRes.status === 'fulfilled'
        ? pendingItems.reduce((sum, item) => sum + (item.pending ?? 0), 0)
        : null
    const allPreparations =
      preparationsRes.status === 'fulfilled' && Array.isArray(preparationsRes.value)
        ? preparationsRes.value
        : []
    const openPreparations = allPreparations
      .filter((item) => item.status !== 'HANDED_OVER')
      .sort((left, right) => parseDeadlineTime(left.deadline) - parseDeadlineTime(right.deadline))
    const activePreparationsCount =
      preparationsRes.status === 'fulfilled' && Array.isArray(preparationsRes.value)
        ? openPreparations.length
        : null
    const totalPreparationsCount =
      preparationsRes.status === 'fulfilled' && Array.isArray(preparationsRes.value)
        ? allPreparations.length
        : null

    setKpis({
      managedCoursesCount,
      pendingReviewRequestsCount,
      pendingQuestionsCount,
      activePreparationsCount,
      totalPreparationsCount,
    })
    setPendingReviews(pendingItems.slice(0, 5))
    setActivePreparations(openPreparations.slice(0, 5))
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
      cardClassName: 'border-[#9EB7D2] bg-white hover:border-[#4988C4]',
      iconClassName: 'bg-[#E7F3FB] text-[#1C4D8D]',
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
      cardClassName:
        'border-[#158A67] bg-[linear-gradient(180deg,#D9F7EA_0%,#FFFFFF_52%,#FFFFFF_100%)] hover:border-[#065F46]',
      iconClassName:
        'bg-[linear-gradient(135deg,#047857_0%,#10B981_100%)] text-white shadow-[0_6px_14px_-4px_rgba(5,150,105,0.45)]',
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
      cardClassName:
        'border-[#7C55D3] bg-[linear-gradient(180deg,#EDE6FD_0%,#FFFFFF_52%,#FFFFFF_100%)] hover:border-[#5B21B6]',
      iconClassName:
        'bg-[linear-gradient(135deg,#5B21B6_0%,#7C3AED_100%)] text-white shadow-[0_6px_14px_-4px_rgba(109,40,217,0.45)]',
    },
  ]

  return (
    <div className={ds.page}>
      <PageBanner
        compact
        eyebrow="TRƯỞNG BỘ MÔN"
        title="Điều hành học thuật"
        description="Quản lý môn học, duyệt câu hỏi và chuẩn bị đề thi."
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
                'flex flex-col justify-between gap-3 rounded-2xl border p-4 shadow-[0_1px_0_rgba(255,255,255,0.96)_inset,0_4px_12px_-6px_rgba(15,40,84,0.11),0_1px_2px_rgba(15,40,84,0.05)] transition-[border-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[0_14px_26px_-12px_rgba(15,40,84,0.18)] motion-reduce:transform-none motion-reduce:transition-none',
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
                    <strong className="text-2xl leading-none font-bold tracking-[-0.03em] text-[#0F2854] tabular-nums">
                      {loading ? '…' : value}
                    </strong>
                    <span className="text-xs font-bold text-[#1C4D8D]">{suffix}</span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed font-medium text-[#1E3A5F]">
                    {helper}
                  </p>
                </div>
              </div>
              <div className="flex justify-end border-t border-[#CEDDED] pt-2.5">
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

      <section className={ds.section} aria-labelledby="department-head-urgent-title">
        <SectionHeader
          icon={Clock3}
          title={<span id="department-head-urgent-title">Cần xử lý ngay</span>}
          badge={`${(kpis.pendingReviewRequestsCount ?? pendingReviews.length) + (kpis.activePreparationsCount ?? activePreparations.length)} mục ưu tiên`}
          hint="Phiếu duyệt câu hỏi đang chờ và đợt chuẩn bị đề sắp tới hạn bàn giao"
          action={
            <RefreshButton label="Làm mới số liệu" onClick={() => void loadKpis()} busy={loading} />
          }
        />
        <div className="grid gap-4 bg-[linear-gradient(180deg,#D2E5F6_0%,#E3F0FB_100%)] p-4 shadow-[inset_0_1px_3px_rgba(15,40,84,0.06)] sm:p-5 lg:grid-cols-2">
          <div className="min-w-0 rounded-2xl border border-[#6E9AC8] bg-white p-4 shadow-[0_5px_14px_-6px_rgba(15,40,84,0.14),0_1px_3px_rgba(15,40,84,0.07)]">
            <div className="flex items-center justify-between gap-2 border-b border-[#9BBBE0] pb-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <BookOpenCheck className="size-4 shrink-0 text-[#14765e]" aria-hidden="true" />
                <h3 className="truncate text-sm font-bold text-[#0F2854]">
                  Phiếu chờ duyệt câu hỏi
                </h3>
                <span className={ds.infoChip}>{pendingReviews.length}</span>
              </div>
              <Link
                to={ROUTE_PATHS.departmentHead.questionReview}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-[#1C4D8D] hover:underline"
              >
                Xem tất cả
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
            {loading ? (
              <div role="status" className="mt-3 space-y-2">
                <span className="sr-only">Đang tải phiếu chờ duyệt…</span>
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    aria-hidden="true"
                    className="h-12 rounded-xl border border-[#CBD8E6] bg-[#EFF6FC]"
                  />
                ))}
              </div>
            ) : pendingReviews.length === 0 ? (
              <p className="py-4 text-xs font-medium text-[#1E3A5F]">
                Hiện không có phiếu đề xuất câu hỏi nào đang chờ duyệt.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {pendingReviews.map((review) => (
                  <li key={review.id}>
                    <Link
                      to={`${ROUTE_PATHS.departmentHead.questionReview}/${review.id}`}
                      className="group flex items-start justify-between gap-3 rounded-xl border border-[#7FA7D1] bg-[#EDF5FE] px-3.5 py-2.5 transition-colors hover:border-[#1C4D8D] hover:bg-[#E1EFFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {review.courseCode ? (
                            <span className="font-mono text-xs font-bold text-[#1C4D8D]">
                              {review.courseCode}
                            </span>
                          ) : null}
                          <span className="truncate text-sm font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                            {review.lecturerName || 'Phiếu duyệt câu hỏi'}
                          </span>
                        </div>
                        {review.courseName || review.notes ? (
                          <p className="mt-0.5 truncate text-xs text-[#2B476B]">
                            {review.courseName || review.notes}
                          </p>
                        ) : null}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E3A93E] bg-[#FDEEC9] px-2.5 py-0.5 text-xs font-bold text-[#8B4B03] tabular-nums">
                        {review.pending ?? 0} câu chờ
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="min-w-0 rounded-2xl border border-[#6E9AC8] bg-white p-4 shadow-[0_5px_14px_-6px_rgba(15,40,84,0.14),0_1px_3px_rgba(15,40,84,0.07)]">
            <div className="flex items-center justify-between gap-2 border-b border-[#9BBBE0] pb-2.5">
              <div className="flex min-w-0 items-center gap-2">
                <ClipboardList className="size-4 shrink-0 text-[#6d4cc4]" aria-hidden="true" />
                <h3 className="truncate text-sm font-bold text-[#0F2854]">
                  Đợt chuẩn bị đề sắp tới hạn
                </h3>
                <span className={ds.infoChip}>{activePreparations.length}</span>
              </div>
              <Link
                to={EXAM_PREPARATION_PATH}
                className="inline-flex shrink-0 items-center gap-1 text-xs font-bold text-[#1C4D8D] hover:underline"
              >
                Xem tất cả
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
            {loading ? (
              <div role="status" className="mt-3 space-y-2">
                <span className="sr-only">Đang tải tiến độ chuẩn bị đề…</span>
                {[0, 1, 2].map((idx) => (
                  <div
                    key={idx}
                    aria-hidden="true"
                    className="h-12 rounded-xl border border-[#CBD8E6] bg-[#EFF6FC]"
                  />
                ))}
              </div>
            ) : activePreparations.length === 0 ? (
              <p className="py-4 text-xs font-medium text-[#1E3A5F]">
                Tất cả đợt chuẩn bị đề thi đã hoàn tất bàn giao cho Khảo thí.
              </p>
            ) : (
              <ul className="mt-3 space-y-2">
                {activePreparations.map((prep) => (
                  <li key={prep.id}>
                    <Link
                      to={`${EXAM_PREPARATION_PATH}/${prep.sessionId || prep.id}`}
                      className="group flex items-start justify-between gap-3 rounded-xl border border-[#7FA7D1] bg-[#EDF5FE] px-3.5 py-2.5 transition-colors hover:border-[#1C4D8D] hover:bg-[#E1EFFC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {prep.courseCode ? (
                            <span className="font-mono text-xs font-bold text-[#1C4D8D]">
                              {prep.courseCode}
                            </span>
                          ) : null}
                          <span className="truncate text-sm font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                            {prep.title || 'Đợt chuẩn bị đề thi'}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-[#2B476B] tabular-nums">
                          Hạn: {preparationDate(prep.deadline)}
                          {typeof prep.requiredSetCount === 'number'
                            ? ` · Đã duyệt ${prep.approvedSetCount ?? 0}/${prep.requiredSetCount} bộ`
                            : ''}
                        </p>
                      </div>
                      <span className={cn(ds.infoChip, 'shrink-0')}>
                        {PREPARATION_LABELS[prep.status] ?? prep.status}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <section className={ds.section} aria-labelledby="department-head-workspace-title">
        <SectionHeader
          icon={Compass}
          title={<span id="department-head-workspace-title">Không gian nghiệp vụ</span>}
        />
        <div className="grid gap-3 bg-[linear-gradient(180deg,#D2E5F6_0%,#E3F0FB_100%)] p-4 shadow-[inset_0_1px_3px_rgba(15,40,84,0.06)] sm:grid-cols-2 sm:p-5 lg:grid-cols-3">
          {WORKSPACE_ACTIONS.map(({ title, description, to, icon: Icon, iconClass }) => (
            <Link
              key={to}
              to={to}
              className="group flex items-center justify-between gap-3 rounded-xl border border-[#6E9AC8] bg-white px-3.5 py-3 shadow-[0_5px_14px_-6px_rgba(15,40,84,0.14),0_1px_3px_rgba(15,40,84,0.07)] transition-[border-color,background-color,box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[#F3F9FE] hover:shadow-[0_14px_28px_-12px_rgba(15,40,84,0.22)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none"
            >
              <div className="flex min-w-0 items-start gap-3">
                <span className={cn('mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl', iconClass)}>
                  <Icon className="size-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-[13.5px] leading-snug font-bold text-[#0F2854] group-hover:text-[#1C4D8D]">
                    {title}
                  </h3>
                  <p className="mt-0.5 line-clamp-2 text-xs leading-snug text-[#2B476B]">{description}</p>
                </div>
              </div>
              <ArrowRight
                className="size-4 shrink-0 text-[#1C4D8D] transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transform-none motion-reduce:transition-none"
                aria-hidden="true"
              />
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
