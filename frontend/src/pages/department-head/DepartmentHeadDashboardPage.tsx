import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  History,
  CircleCheck,
  CircleX,
  FilePenLine,
  Library,
  Send,
  BookOpen,
  BookOpenCheck,
  CalendarClock,
  ClipboardList,
  Clock3,
  GraduationCap,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { ErrorState } from '@/components/common/ErrorState'
import { RefreshButton } from '@/components/common/RefreshButton'
import { CompactPagination } from '@/components/common/CompactPagination'
import { BannerFact, PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import { useAuth } from '@/hooks/useAuth'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { EXAM_PREPARATION_PATH, preparationDate } from '@/lib/examPreparation'
import { cn } from '@/lib/utils'
import { ROUTE_PATHS } from '@/routes/routePaths'
import {
  timestamp,
  useDepartmentOverview,
  type DepartmentActivity,
  type Task,
} from './departmentOverview'
import { HandoverChart } from './HandoverChart'
import { DepartmentOverviewScene } from './DepartmentOverviewScene'

const tasksPerPage = 3
const activitiesPerPage = 3
const routes = ROUTE_PATHS.departmentHead
const bank = EXAM_PREPARATION_PATH + '?view=bank&queue=pending'
const review = routes.questionReview + '?status='
const plan = EXAM_PREPARATION_PATH + '?status='
const codeTag = (code: string) =>
  code && (
    <span
      className={cn(
        'inline-flex h-6 items-center rounded-md px-2 text-xs font-bold',
        courseCodeTone(code),
      )}
    >
      {code}
    </span>
  )
function taskTotal(rows: Task[] | undefined, unit: string) {
  return rows ? rows.reduce((n, r) => n + r.pending, 0) + ' ' + unit + ' chờ duyệt' : '—'
}
const dashboardRow =
  'group relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 bg-white px-1.5 py-2.5 text-[#0F2854] transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-2'
function RowAction({ label = 'Chi tiết' }: { label?: string }) {
  return (
    <span
      className={cn(
        ds.outlineButton,
        'col-start-2 h-8 min-h-8 w-28 px-2.5 text-xs group-hover:border-[#1C4D8D] group-hover:bg-[#E7F3FB] group-focus-visible:bg-[#E7F3FB] hover:-translate-y-0.5 hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] sm:col-start-3',
      )}
    >
      {label}
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </span>
  )
}
const activityTypes = {
  APPROVED: [CircleCheck, 'bg-emerald-50 text-emerald-700', 'Đã duyệt'],
  NEEDS_REVISION: [FilePenLine, 'bg-amber-50 text-amber-800', 'Yêu cầu chỉnh sửa'],
  REJECTED: [CircleX, 'bg-rose-50 text-rose-700', 'Đã từ chối'],
  BANK: [Library, 'bg-violet-50 text-violet-800', 'Đã bổ sung bộ đề vào kho'],
  HANDOVER: [Send, 'bg-[#E7F3FB] text-[#1C4D8D]', 'Đã bàn giao'],
} as const
function RecentActivity({ items, failed }: { items?: DepartmentActivity[]; failed: boolean }) {
  const [page, setPage] = useState(1)
  const pages = Math.ceil((items?.length ?? 0) / activitiesPerPage)
  const current = Math.min(page, pages || 1)
  return (
    <section className={ds.section}>
      <SectionHeader
        title="Hoạt động gần đây"
        icon={History}
        hint="Các quyết định duyệt câu hỏi, bổ sung kho đề và bàn giao đề thi mới nhất của bộ môn."
      />
      <div className={cn(ds.sectionBody, 'pt-1 pb-3 sm:pb-3')}>
        {!items ? (
          <p role="status" className="py-4 text-sm">
            {failed ? 'Không tải được hoạt động gần đây.' : 'Đang tải hoạt động…'}
          </p>
        ) : !items.length ? (
          <EmptyState compact icon={History} title="Chưa có hoạt động" className="mt-3" />
        ) : (
          <>
            <ul>
              {items
                .slice((current - 1) * activitiesPerPage, current * activitiesPerPage)
                .map((item) => {
                  const [Icon, tone, label] = activityTypes[item.kind]
                  const handover = item.kind === 'HANDOVER'
                  const paper = item.kind === 'BANK'
                  const url = handover
                    ? EXAM_PREPARATION_PATH + '/' + item.id
                    : paper
                      ? EXAM_PREPARATION_PATH +
                        '?view=bank&bankCourse=' +
                        encodeURIComponent(item.courseId)
                      : routes.questionReview + '/' + item.id
                  return (
                    <li
                      key={[item.id, item.kind, item.at].join(':')}
                      className={cn(
                        'border-[#9EB7D2]',
                        pages > 1 ? 'border-b' : 'border-b last:border-0',
                      )}
                    >
                      <Link to={url} className={dashboardRow}>
                        <span className={cn('grid size-10 place-items-center rounded-lg', tone)}>
                          <Icon className="size-5" aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-base leading-snug break-words">
                              {item.subject ||
                                (paper ? 'Bộ đề' : handover ? 'Đợt thi' : 'Giảng viên')}
                            </strong>
                            {codeTag(item.code)}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span
                              className={cn(
                                'rounded-full border border-current/20 px-2.5 py-0.5 text-xs font-bold',
                                tone,
                              )}
                            >
                              {label}
                              {!paper && ' ' + item.count + (handover ? ' bộ đề' : ' câu hỏi')}
                            </span>
                            <time
                              dateTime={item.at}
                              className="inline-flex items-center gap-1 text-sm font-medium text-[#1E3A5F]"
                            >
                              <Clock3 className="size-3.5" aria-hidden="true" />
                              {preparationDate(item.at)}
                            </time>
                          </div>
                        </div>
                        <RowAction label={paper ? 'Xem kho đề' : 'Chi tiết'} />
                      </Link>
                    </li>
                  )
                })}
            </ul>
            {pages > 1 && (
              <div className="mt-3">
                <CompactPagination
                  label="Phân trang hoạt động"
                  page={current}
                  pageCount={pages}
                  onPageChange={setPage}
                />
              </div>
            )}
          </>
        )}
      </div>
    </section>
  )
}

export function DepartmentHeadDashboardPage() {
  const { user } = useAuth()
  const { data, errors, reload, busy } = useDepartmentOverview()
  const [page, setPage] = useState(1)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const hour = new Date(now).getHours()
  const greeting =
    hour >= 5 && hour < 12
      ? 'Chào buổi sáng'
      : hour >= 12 && hour < 18
        ? 'Chào buổi chiều'
        : 'Chào buổi tối'
  const rows = [
    ...(data.questions ?? []).map((r) => ({ ...r, isBank: false })),
    ...(data.papers ?? []).map((r) => ({ ...r, isBank: true })),
  ].sort((a, b) => timestamp(a.submittedAt) - timestamp(b.submittedAt))
  const pageCount = Math.ceil(rows.length / tasksPerPage)
  const currentPage = Math.min(page, pageCount || 1)
  const failed = errors.includes('questions') || errors.includes('papers')
  const active = data.preparations?.filter((r) => r.status !== 'HANDED_OVER')
  const overdue = active?.filter((r) => timestamp(r.deadline) < now).length ?? 0
  const soon = (deadline: string) =>
    timestamp(deadline) >= now && timestamp(deadline) <= now + 72 * 3600000
  const near = active?.filter((r) => soon(r.deadline)).length ?? 0
  const pending =
    data.questions && data.papers ? data.questions.length + data.papers.length : undefined
  const notices = [
    pending && pending + ' yêu cầu chờ duyệt',
    overdue && overdue + ' đợt thi quá hạn',
    near && near + ' đợt thi sắp đến hạn',
  ].filter(Boolean)
  const description = notices.length
    ? 'Bạn có ' + notices.join(', ') + '.'
    : active?.length
      ? 'Hạn bàn giao gần nhất · ' + preparationDate(active[0].deadline)
      : active && pending === 0
        ? 'Bạn đã xử lý hết các yêu cầu và không còn đợt thi cần bàn giao.'
        : 'Theo dõi yêu cầu duyệt và tiến độ bàn giao đề thi.'
  const count = (value: number | undefined, failed: boolean) =>
    value == null ? (failed ? '—' : '…') : String(value).padStart(2, '0')
  const cards = [
    {
      title: 'Môn phụ trách',
      value: count(data.courses, errors.includes('courses')),
      help: data.lecturers == null ? 'Giảng viên · —' : data.lecturers + ' giảng viên trong kỳ',
      to: routes.courses,
      icon: BookOpen,
      tone: 'bg-[#1C4D8D]',
      card: 'border-[#7AA9D8] bg-linear-to-br from-[#e9f5fc] to-[#cae3f5] shadow-[0_14px_28px_rgba(28,77,141,0.18)]',
    },
    {
      title: 'Duyệt câu hỏi',
      value: count(data.questions?.length, errors.includes('questions')),
      help: taskTotal(data.questions, 'câu hỏi'),
      to: review,
      icon: BookOpenCheck,
      tone: 'bg-[#c26a12]',
      card: 'border-[#D9AF5B] bg-linear-to-br from-[#fff4e2] to-[#f9dcac] shadow-[0_14px_28px_rgba(194,106,18,0.16)]',
    },
    {
      title: 'Duyệt bộ đề',
      value: count(data.papers?.length, errors.includes('papers')),
      help: taskTotal(data.papers, 'bộ đề'),
      to: bank,
      icon: ClipboardList,
      tone: 'bg-[#6d4cc4]',
      card: 'border-[#A990DC] bg-linear-to-br from-[#f2eafc] to-[#ddcef7] shadow-[0_14px_28px_rgba(109,76,196,0.16)]',
    },
    {
      title: 'Chưa bàn giao',
      value: count(active?.length, errors.includes('preparations')),
      help: !active
        ? '—'
        : overdue || near
          ? [overdue && overdue + ' quá hạn', near && near + ' sắp đến hạn']
              .filter(Boolean)
              .join(' · ')
          : 'Không có đợt gần hạn',
      to: plan,
      icon: CalendarClock,
      tone: 'bg-[#16836a]',
      card: 'border-[#6BBF9B] bg-linear-to-br from-[#e8f7f1] to-[#c6ebd9] shadow-[0_14px_28px_rgba(22,131,106,0.16)]',
    },
  ]
  return (
    <div className={ds.page}>
      <PageBanner
        icon={GraduationCap}
        eyebrow={data.semester ? 'Học kỳ ' + data.semester : 'Trưởng bộ môn'}
        title={
          <>
            {greeting}, <span className="text-[#BDE8F5]">{user?.fullName || 'Trưởng bộ môn'}</span>
          </>
        }
        description={description}
        extras={
          <>
            <Link to={routes.courses}>
              <BannerFact icon={BookOpen}>Quản lý môn học</BannerFact>
            </Link>
            <Link to={review}>
              <BannerFact icon={BookOpenCheck} tone="green">
                Duyệt câu hỏi
              </BannerFact>
            </Link>
            <Link to={plan}>
              <BannerFact icon={ClipboardList} tone="violet">
                Chuẩn bị đề thi
              </BannerFact>
            </Link>
          </>
        }
        scene={<DepartmentOverviewScene />}
      />
      {errors.length > 0 && (
        <ErrorState
          compact
          title="Không tải được một số dữ liệu"
          description="Các mục đã tải vẫn có thể sử dụng."
          onRetry={reload}
        />
      )}
      <section aria-label="Tóm tắt bộ môn" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(({ title, value, help, to, icon: Icon, tone, card }) => (
          <Link
            key={title}
            to={to}
            className={cn(
              'flex min-w-0 items-center gap-4 rounded-2xl border p-4 transition-transform hover:-translate-y-0.5 motion-reduce:transform-none',
              card,
            )}
          >
            <span
              className={cn(
                'grid size-12 shrink-0 place-items-center rounded-2xl text-white',
                tone,
              )}
            >
              <Icon className="size-5" />
            </span>
            <div>
              <p className="text-[11px] font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
                {title}
              </p>
              <strong className="mt-0.5 block text-[1.65rem] leading-none font-black tracking-tight text-[#0F2854]">
                {value}
              </strong>
              <p className="mt-1 text-xs font-semibold text-[#1E3A5F]">{help}</p>
            </div>
          </Link>
        ))}
      </section>
      <div className="grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className={cn(ds.section, 'flex min-w-0 flex-col')}>
          <SectionHeader
            icon={BookOpenCheck}
            title="Công việc cần xử lý"
            badge={pending}
            hint="Yêu cầu duyệt câu hỏi và bộ đề, ưu tiên yêu cầu gửi trước."
            action={<RefreshButton label="Làm mới số liệu" onClick={reload} busy={busy} />}
          />
          {failed && (
            <p className="p-4 text-sm text-rose-700" role="status">
              Không tải được danh sách.
            </p>
          )}
          {rows.length ? (
            <div className={cn(ds.sectionBody, 'flex flex-1 flex-col gap-3 pt-1 pb-3 sm:pb-3')}>
              <ul className={cn('flex-1', pageCount > 1 && 'sm:min-h-[210px]')}>
                {rows
                  .slice((currentPage - 1) * tasksPerPage, currentPage * tasksPerPage)
                  .map((r) => {
                    const Icon = r.isBank ? ClipboardList : BookOpenCheck
                    return (
                      <li key={(r.isBank ? 'paper:' : 'question:') + r.id}>
                        <Link
                          to={
                            r.isBank
                              ? bank +
                                '&bankCourse=' +
                                encodeURIComponent(r.courseId) +
                                '&request=' +
                                encodeURIComponent(r.id)
                              : routes.questionReview + '/' + r.id
                          }
                          className={cn(dashboardRow, 'border-b border-[#9EB7D2]')}
                        >
                          <span
                            className={cn(
                              'grid size-10 place-items-center rounded-lg',
                              r.isBank
                                ? 'bg-violet-50 text-violet-800'
                                : 'bg-amber-50 text-amber-800',
                            )}
                          >
                            <Icon className="size-5" aria-hidden="true" />
                          </span>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <strong className="text-base leading-snug break-words">
                                {r.author || 'Giảng viên'}
                              </strong>
                              {codeTag(r.code)}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span
                                className={cn(
                                  'rounded-full border px-2.5 py-0.5 text-xs font-bold',
                                  r.isBank
                                    ? 'border-violet-200 bg-violet-50 text-violet-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-800',
                                )}
                              >
                                {r.pending} {r.isBank ? 'bộ đề' : 'câu hỏi'}
                              </span>
                              {r.submittedAt && (
                                <span className="inline-flex items-center gap-1 text-sm font-medium text-[#1E3A5F]">
                                  <Clock3 className="size-3.5" aria-hidden="true" />
                                  Gửi {preparationDate(r.submittedAt)}
                                </span>
                              )}
                            </div>
                          </div>
                          <RowAction />
                        </Link>
                      </li>
                    )
                  })}
              </ul>
              <CompactPagination
                label="Phân trang công việc"
                page={currentPage}
                pageCount={pageCount}
                onPageChange={setPage}
              />
            </div>
          ) : failed ? null : pending === undefined ? (
            <p className="p-5 text-sm" role="status">
              Đang tải yêu cầu…
            </p>
          ) : (
            <EmptyState
              compact
              className="m-4 flex-1 justify-center"
              icon={BookOpenCheck}
              title="Không có yêu cầu chờ duyệt"
            />
          )}
        </section>
        <HandoverChart rows={data.preparations} failed={errors.includes('preparations')} />
      </div>
      <RecentActivity items={data.activity} failed={errors.includes('activity')} />
    </div>
  )
}
