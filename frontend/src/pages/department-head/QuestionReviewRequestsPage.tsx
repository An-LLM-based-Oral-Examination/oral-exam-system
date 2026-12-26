import { ErrorState } from '@/components/common/ErrorState'
import { drawerButtons } from '@/design/drawerButtons'
import { RefreshButton } from '@/components/common/RefreshButton'
import { DialogScope } from '@/design/DialogContext'
import { LoadingState } from '@/components/common/LoadingState'
import { SearchField } from '@/components/common/SearchField'
import { useSearchInput } from '@/hooks/useSearchInput'
import { StatusTabs } from '@/components/common/StatusTabs'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { TextareaField } from '@/components/common/TextareaField'
import { QuestionRowMetrics } from '@/components/question/QuestionRowMetrics'
import { QuestionDrawer } from '@/components/question/QuestionDrawer'
import { DividedList } from '@/components/common/DividedList'
import { ProgressBar } from '@/components/common/ProgressBar'
import { BackLink } from '@/components/common/BackLink'
import { useWorkspaceNavigation } from '@/components/layout/WorkspaceNavigation'
import { useEffect, useRef, useState } from 'react'
import {
  BookOpenCheck,
  Clock3,
  Mail,
  MessageSquareText,
  Check,
  CheckCheck,
  Eye,
  FilePenLine,
  Send,
  X,
} from 'lucide-react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { RowListPagination } from '@/components/common/ListPagination'
import { toast } from '@/components/common/toastStore'
import { QuestionDetailContent } from '@/components/question/QuestionDetailContent'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { scheduleUi } from '@/lib/scheduleUi'
import { courseCloService } from '@/services/courseClo.service'
import {
  questionReviewRequestService as service,
  type ReviewRequestPage,
  type ReviewRequestDetail,
  type ReviewRequestItem,
  type ReviewDecision,
} from '@/services/questionReviewRequest.service'
import { ROUTE_PATHS } from '@/routes/routePaths'

const statuses = [
  { value: 'PENDING', label: 'Chưa xử lý', dotClass: 'bg-[#d99a10]' },
  { value: 'IN_PROGRESS', label: 'Đang xử lý', dotClass: 'bg-[#4988C4]' },
  { value: 'COMPLETED', label: 'Đã xử lý', dotClass: 'bg-[#16836a]' },
  { value: '', label: 'Tất cả', dotClass: 'bg-[#4988C4]' },
]
const decisionLabels = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  NEEDS_REVISION: 'Cần chỉnh sửa',
  REJECTED: 'Từ chối',
}
const difficultyLabels: Record<string, string> = {
  easy: 'Dễ',
  medium: 'Trung bình',
  hard: 'Khó',
  progressive: 'Tăng dần',
}
const dateFormatter = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric',

  timeZone: 'Asia/Ho_Chi_Minh',
})
const timeFormatter = new Intl.DateTimeFormat('vi-VN', {
  hour: '2-digit', minute: '2-digit',
  timeZone: 'Asia/Ho_Chi_Minh',
})
function dateLabel(value: string | null) {
  if (!value) return 'Dữ liệu chờ duyệt trước đây'
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? `${timeFormatter.format(date)} · ${dateFormatter.format(date)}`
    : '—'
}
function DecisionChip({ value }: { value: keyof typeof decisionLabels }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-bold whitespace-nowrap normal-case',
        value === 'APPROVED'
          ? 'border-[#52BD95] bg-[#eaf9f4] text-[#0E5E46]'
          : value === 'REJECTED'
            ? 'border-[#E68A9C] bg-[#fff0f1] text-[#A61C34]'
            : value === 'NEEDS_REVISION'
              ? 'border-[#E3A93E] bg-[#fff4e8] text-[#8B4B03]'
              : 'border-[#E3A93E] bg-[#fff8e9] text-[#8B4B03]',
      )}
    >
      {decisionLabels[value]}
    </span>
  )
}

export default function QuestionReviewRequestsPage() {
  const navigate = useNavigate()
  const { requestId } = useParams()
  const { state, search: routeSearch } = useLocation()
  const navigation = useWorkspaceNavigation()
  const saveSearch = navigation?.setReviewSearch
  const refreshBadge = navigation?.setRevision
  useEffect(() => {
    if (!requestId) saveSearch?.(routeSearch)
  }, [requestId, routeSearch, saveSearch])
  const [params, setParams] = useSearchParams()
  const status = statuses.find((item) => item.value === params.get('status'))?.value ?? statuses[0].value
  const courseId = params.get('course') ?? ''
  const page = Math.max(1, Math.trunc(Number(params.get('page')) || 1))
  const changeFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params)
    next.set(key, value)
    next.set('page', '1')
    setParams(next, { replace: true, state })
  }

  const search = useSearchInput(
    (value) => changeFilter('keyword', value),
    params.get('keyword') ?? '',
  )
  const [courses, setCourses] = useState<Array<{ value: string; label: string }>>([])
  const [statusCounts, setStatusCounts] = useState<Record<string, number>>({})
  const [data, setData] = useState<ReviewRequestPage>()
  const [detail, setDetail] = useState<ReviewRequestDetail>()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [endpointUnavailable, setEndpointUnavailable] = useState(false)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (revision) refreshBadge?.((value) => value + 1)
  }, [revision, refreshBadge])
  const [selected, setSelected] = useState<string[]>([])
  const [questionFilter, setQuestionFilter] = useState<ReviewRequestItem['decision'] | 'ALL'>('PENDING')
  const [viewing, setViewing] = useState<ReviewRequestItem>()
  const [action, setAction] = useState<{ ids: string[]; decision: ReviewDecision }>()
  const [notes, setNotes] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const [noteError, setNoteError] = useState('')
  const [saving, setSaving] = useState(false)
  const decidePendingRef = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    void courseCloService
      .getManagedCourses()
      .then((rows) => {
        if (!controller.signal.aborted)
          setCourses(
            rows.map((course) => ({ value: course.id, label: `${course.code} – ${course.name}` })),
          )
      })
      .catch(() => {})
    return () => {
      controller.abort()
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const load = async () => {
      setLoading(true)
      setError('')
      setEndpointUnavailable(false)
      setSelected([])
      setViewing(undefined)
      let redirected = false
      try {
        if (requestId) {
          const result = await service.detail(requestId, controller.signal)
          if (!controller.signal.aborted) setDetail(result)
        } else {
          const result = await service.list(
            { courseId: courseId || undefined, status, keyword: search.query || undefined, page },
            controller.signal,
          )
          if (controller.signal.aborted) return
          const maxPage = Math.max(
            1,
            Math.ceil(result.totalCount / Math.max(1, result.pageSize || 10)),
          )
          if (result.items.length === 0 && page > maxPage) {
            redirected = true
            setParams(
              (current) => {
                const next = new URLSearchParams(current)
                next.set('page', String(maxPage))
                return next
              },
              { replace: true, state },
            )
            return
          }
          setData(result)
          setStatusCounts({ [status]: result.totalCount })
          for (const { value } of statuses) {
            if (value === status) continue
            void service
              .list(
                { courseId: courseId || undefined, status: value, keyword: search.query || undefined, page: 1 },
                controller.signal,
              )
              .then(({ totalCount }) => {
                if (!controller.signal.aborted) {
                  setStatusCounts((counts) => ({ ...counts, [value]: totalCount }))
                }
              })
              .catch(() => {
                // Keep the list usable and leave unavailable counts as a dash.
              })
          }
        }
      } catch (failure) {
        if (!controller.signal.aborted) {
          setEndpointUnavailable(
            !requestId &&
              typeof failure === 'object' &&
              failure !== null &&
              'status' in failure &&
              failure.status === 404,
          )
          setError(userMessage(failure, 'Không tải được yêu cầu gửi duyệt.'))
        }
      } finally {
        if (!controller.signal.aborted && !redirected) setLoading(false)
      }
    }
    const cancel = scheduleUi(() => {
      void load()
    })
    return () => {
      cancel()
      controller.abort()
    }
  }, [requestId, courseId, status, search.query, page, revision, setParams, state])

  const beginDecision = (ids: string[], decision: ReviewDecision) => {
    setNotes('')
    setNoteError('')
    setSaveFailed(false)
    setAction({ ids, decision })
  }
  const confirmDecision = async () => {
    if (!action || !detail || saving || decidePendingRef.current) return
    if (action.decision !== 'APPROVED' && notes.trim().length < 10) {
      setNoteError('Nhập nhận xét từ 10 ký tự để hướng dẫn giảng viên.')
      return
    }
    decidePendingRef.current = true
    setSaveFailed(false)
    setSaving(true)
    setNoteError('')
    try {
      await service.decide(detail.summary.id, {
        itemIds: action.ids,
        decision: action.decision,
        notes: notes.trim() || undefined,
        version: detail.summary.version,
      })
      toast.success('Đã lưu quyết định thẩm định.')
      setAction(undefined)
      setViewing(undefined)
      setRevision((value) => value + 1)
    } catch (failure) {
      setSaveFailed(true)
      setNoteError(userMessage(failure, 'Không lưu được quyết định.'))
    } finally {
      decidePendingRef.current = false
      setSaving(false)
    }
  }
  const questions = detail?.items ?? []
  const visibleQuestions = questions.filter(
    (item) => questionFilter === 'ALL' || item.decision === questionFilter,
  )
  const questionTabs = [
    { value: 'PENDING', label: 'Chờ duyệt', dot: 'bg-[#d99a10]' },
    { value: 'NEEDS_REVISION', label: 'Cần chỉnh sửa', dot: 'bg-[#c2415b]' },
    { value: 'APPROVED', label: 'Đã duyệt', dot: 'bg-[#16836a]' },
    { value: 'REJECTED', label: 'Từ chối', dot: 'bg-[#a84070]' },
    { value: 'ALL', label: 'Tất cả', dot: 'bg-[#1C4D8D]' },
  ] as const
  const pending = visibleQuestions.filter((item) => item.decision === 'PENDING' && item.question)
  const showSelection = questionFilter === 'PENDING' && pending.length > 0
  const allSelected = pending.length > 0 && pending.every((item) => selected.includes(item.id))
  const viewableItems = visibleQuestions.filter((item) => item.question)
  const viewingIndex = viewableItems.findIndex((item) => item.id === viewing?.id)
  const summary = !loading && !error ? detail?.summary : undefined
  const filterQuery = params.size ? `?${params.toString()}` : ''

  return (
    <DialogScope
      name={requestId && detail ? `Yêu cầu của ${detail.summary.lecturerName}` : 'Yêu cầu duyệt'}
    >
      <div lang="vi" className={requestId ? 'space-y-2' : 'space-y-4'}>
        {requestId && (
          <BackLink to={`${ROUTE_PATHS.departmentHead.questionReview}${filterQuery}`}>
            Về danh sách
          </BackLink>
        )}

        <section className={ds.section}>
          <div className={ds.sectionHeader}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="max-w-full min-w-0">
                <div className={ds.sectionTitleRow}>
                  <span className={ds.sectionIconWrap}>
                    <BookOpenCheck className={ds.sectionIcon} aria-hidden />
                  </span>
                  <h1 className={cn(ds.sectionTitle, 'min-w-0 wrap-anywhere')}>
                    {requestId && summary ? (
                      <>Yêu cầu của {summary.lecturerName}</>
                    ) : (
                      'Yêu cầu duyệt câu hỏi'
                    )}
                  </h1>
                  {requestId && summary && (
                    <span
                      className={cn(
                        ds.sectionBadge,
                        summary.status === 'COMPLETED'
                          ? 'border-[#a9dfc7] bg-[#eaf8f1] text-[#14765e]'
                          : summary.status === 'PENDING'
                            ? 'border-[#efdbaf] bg-[#fff8e8] text-[#925812]'
                            : '',
                      )}
                    >
                      {statuses.find((s) => s.value === summary.status)?.label}
                    </span>
                  )}
                  {!requestId && data && (
                    <span className={ds.sectionBadge}>{data.totalCount} yêu cầu</span>
                  )}
                </div>
                {requestId ? (
                  summary && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-[#1E3A5F]">
                      <span className="min-w-0 font-semibold wrap-anywhere">
                        <span className="font-bold text-[#1C4D8D]">{summary.courseCode}</span> ·{' '}
                        {summary.courseName}
                      </span>
                      <span className="inline-flex min-w-0 items-center gap-1.5 wrap-anywhere">
                        <Mail className="size-4 shrink-0" aria-hidden />
                        {summary.lecturerEmail}
                      </span>
                      <span className="inline-flex items-center gap-1.5 tabular-nums">
                        <Clock3 className="size-4 shrink-0" aria-hidden />
                        {summary.submittedAt && 'Gửi '}
                        {dateLabel(summary.submittedAt)}
                      </span>
                    </div>
                  )
                ) : (
                  <p className={ds.sectionHint}>
                    Theo dõi tiến độ và duyệt câu hỏi do giảng viên gửi theo môn học.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!requestId && (
                  <>
                    <FilterDropMenu
                      label="Môn học"
                      value={courseId}
                      options={[{ value: '', label: 'Tất cả môn' }, ...courses]}
                      onChange={(value) => changeFilter('course', value)}
                      className={ds.filterCourse}
                      menuMinWidth={ds.filterMenuMinWidth}
                      wrapOptions
                    />
                    <div className={cn('relative', ds.searchControl)}>
                      <SearchField
                        type="search"
                        aria-label="Tìm yêu cầu"
                        placeholder="Tên hoặc email giảng viên"
                        value={search.draft}
                        onChange={(event) => search.change(event.target.value)}
                        onKeyDown={search.onKeyDown}
                        className={cn(
                          ds.field,
                          'h-10 min-h-10 rounded-full pl-9 shadow-[0_2px_8px_rgba(23,48,96,0.04)]',
                        )}
                      />
                    </div>
                  </>
                )}
                <RefreshButton
                  onClick={() => setRevision((value) => value + 1)}
                  busy={loading}
                  disabled={loading || saving}
                />
              </div>
            </div>
          </div>
          {requestId && summary && (
            <div className="space-y-2 border-b border-[#B7CBE0] bg-[#F4F8FC] px-4 py-3 sm:px-5">
              {summary.notes?.trim() && (
                <div className="flex items-start gap-2 text-sm leading-relaxed text-[#1E3A5F]">
                  <MessageSquareText aria-hidden className="mt-1 size-4 shrink-0 text-[#1C4D8D]" />
                  <div className="min-w-0">
                    <span className="font-bold">Ghi chú của giảng viên · </span>
                    <span className="wrap-anywhere whitespace-pre-wrap">{summary.notes}</span>
                  </div>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <p className="text-sm font-semibold text-[#0F2854]">
                  Đã xử lý{' '}
                  <strong className="tabular-nums">
                    {summary.total - summary.pending}/{summary.total}
                  </strong>{' '}
                  câu
                </p>
                <ProgressBar
                  aria-label="Tiến độ duyệt yêu cầu"
                  value={summary.total - summary.pending}
                  max={Math.max(1, summary.total)}
                  className="min-w-32 flex-1"
                />
              </div>
            </div>
          )}
          {!requestId && (
            <div className="bg-white px-4 pt-2 sm:px-5">
              <StatusTabs
                label="Tiến độ xử lý"
                value={status}
                options={statuses.map((tab) => ({
                  ...tab,
                  count: statusCounts[tab.value] ?? '—',
                }))}
                onChange={(value) => changeFilter('status', value)}
              />
            </div>
          )}
          <div
            className={cn(
              ds.sectionBody,
              !loading &&
                !error &&
                Boolean(requestId ? detail?.items.length : data?.items.length) &&
                'p-0',
            )}
          >
            {error ? (
              <ErrorState
                title="Không tải được yêu cầu duyệt"
                description={endpointUnavailable ? 'Dịch vụ yêu cầu duyệt chưa sẵn sàng. Vui lòng thử lại sau ít phút.' : error}
                onRetry={() => setRevision((value) => value + 1)}
              />
            ) : loading ? (
              <LoadingState label="Đang tải yêu cầu…" className="min-h-40" />
            ) : !requestId ? (
              !data?.items.length ? (
                <EmptyState
                  icon={Send}
                  title={
                    courseId || search.query || status
                      ? 'Chưa có yêu cầu phù hợp'
                      : 'Chưa có yêu cầu duyệt'
                  }
                  description={
                    courseId || search.query
                      ? 'Thử đổi môn học hoặc tìm theo tên, email giảng viên khác.'
                      : status === 'COMPLETED'
                        ? 'Các yêu cầu đã xử lý xong sẽ xuất hiện tại đây.'
                        : status === 'IN_PROGRESS'
                          ? 'Các yêu cầu đang được duyệt sẽ xuất hiện tại đây.'
                          : 'Yêu cầu giảng viên gửi duyệt sẽ xuất hiện tại đây.'
                  }
                />
              ) : (
                <>
                  <DividedList className={ds.rowList}>
                    {data.items.map((item) => (
                      <li
                        key={item.id}
                        onClick={(event) => {
                          if (shouldIgnoreRowClick(event)) return
                          navigate(
                            `${ROUTE_PATHS.departmentHead.questionReview}/${item.id}${filterQuery}`,
                          )
                        }}
                        className={cn(
                          ds.dividedListRow,
                          '@container cursor-pointer',
                          ds.listRowHover,
                        )}
                      >
                        <div className="grid items-center gap-3 @lg:grid-cols-2 @lg:gap-x-5 @min-[58rem]:grid-cols-[minmax(0,1.8fr)_minmax(0,1fr)_9rem_clamp(12rem,18cqw,13rem)_max-content] @min-[72rem]:gap-x-7">
                          <div className="min-w-0 @lg:col-span-2 @min-[58rem]:col-span-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-bold text-[#1C4D8D]">
                                {item.courseCode}
                              </span>
                              <span
                                className={cn(
                                  ds.infoChip,
                                  item.status === 'COMPLETED'
                                    ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                                    : item.status === 'PENDING' &&
                                        'border-[#efdbaf] bg-[#fff8e8] text-[#925812]',
                                )}
                              >
                                {statuses.find((s) => s.value === item.status)?.label}
                              </span>
                            </div>
                            <h2 className="mt-1 text-base font-bold wrap-anywhere text-[#0F2854]">
                              {item.lecturerName}
                            </h2>
                            <div className="mt-1 space-y-0.5 leading-snug">
                              <p className="text-xs wrap-anywhere text-[#1E3A5F]">
                                {item.lecturerEmail}
                              </p>
                              <p className="text-sm font-semibold wrap-anywhere text-[#1C4D8D]">
                                {item.courseName}
                              </p>
                            </div>
                          </div>
                          <div className="min-w-0 @lg:col-span-2 @min-[58rem]:col-span-1">
                            <p className="text-xs text-[#1E3A5F]">Ghi chú</p>
                            <p
                              className="mt-1 line-clamp-3 text-sm wrap-anywhere text-[#0F2854]"
                              title={item.notes?.trim() || undefined}
                            >
                              {item.notes?.trim() || '—'}
                            </p>
                          </div>
                          <div className="text-sm text-[#0F2854]">
                            <p className="text-xs text-[#1E3A5F]">Thời gian gửi</p>
                            <p className="mt-1 font-semibold tabular-nums">
                              {dateLabel(item.submittedAt)}
                            </p>
                          </div>
                          <div className="min-w-0 space-y-1.5 text-sm">
                            <p className="font-semibold text-[#0F2854]">
                              <span className="tabular-nums">
                                {item.total - item.pending}/{item.total}
                              </span>{' '}
                              câu đã xử lý
                            </p>
                            <ProgressBar
                              aria-label="Tiến độ duyệt"
                              value={item.total - item.pending}
                              max={Math.max(1, item.total)}
                              className="w-full max-w-56"
                            />
                            <p className="text-xs text-[#1E3A5F]">
                              {item.approved} đã duyệt · {item.needsRevision} cần sửa ·{' '}
                              {item.rejected} từ chối
                            </p>
                          </div>
                          <Link
                            to={`${ROUTE_PATHS.departmentHead.questionReview}/${item.id}${filterQuery}`}
                            className={cn(
                              ds.outlineButton,
                              ds.listRowAction,
                              'justify-self-start whitespace-nowrap @lg:col-span-2 @lg:justify-self-end @min-[58rem]:col-span-1',
                            )}
                          >
                            <Eye className="size-3.5 shrink-0" aria-hidden="true" /> Xem chi tiết
                          </Link>
                        </div>
                      </li>
                    ))}
                  </DividedList>
                  {data.totalCount > Math.max(1, data.pageSize) && (
                    <RowListPagination
                      label="Phân trang yêu cầu"
                      page={data.page}
                      pageCount={Math.max(
                        1,
                        Math.ceil(data.totalCount / Math.max(1, data.pageSize)),
                      )}
                      onPageChange={(value) => {
                        const next = new URLSearchParams(params)
                        next.set('page', String(value))
                        setParams(next, { state })
                      }}
                    />
                  )}
                </>
              )
            ) : (
              detail &&
              summary && (
                <>
                  <div className="px-4 pt-2 sm:px-5">
                    <StatusTabs
                      label="Trạng thái câu hỏi"
                      value={questionFilter}
                      options={questionTabs.map((tab) => ({
                        ...tab,
                        dotClass: tab.dot,
                        count:
                          tab.value === 'ALL'
                            ? questions.length
                            : questions.filter((item) => item.decision === tab.value).length,
                      }))}
                      onChange={(value) => {
                        setQuestionFilter(value)
                        setSelected([])
                        setViewing(undefined)
                      }}
                    />
                  </div>
                  {showSelection && (
                    <div className="flex flex-wrap items-center gap-2 border-b border-[#9EB7D2] bg-[#F4FBFD] px-4 py-2 sm:px-5">
                      <button
                        type="button"
                        className={cn(ds.outlineButton, ds.listRowAction)}
                        onClick={() =>
                          setSelected(allSelected ? [] : pending.map((item) => item.id))
                        }
                      >
                        {allSelected ? <X className="size-4" /> : <Check className="size-4" />}
                        {allSelected ? 'Bỏ chọn' : 'Chọn tất cả'}
                      </button>
                      {selected.length > 0 && (
                        <button
                          type="button"
                          className={cn(ds.primaryButton, ds.listRowAction, 'whitespace-nowrap')}
                          onClick={() => beginDecision(selected, 'APPROVED')}
                        >
                          <CheckCheck className="size-4" /> Phê duyệt {selected.length} câu
                        </button>
                      )}
                    </div>
                  )}
                  {visibleQuestions.length === 0 ? (
                    <EmptyState
                      className="m-4 sm:m-5"
                      icon={BookOpenCheck}
                      title={
                        questions.length
                          ? 'Không có câu hỏi ở trạng thái này'
                          : 'Yêu cầu chưa có câu hỏi'
                      }
                    />
                  ) : (
                    <DividedList className={ds.rowList}>
                      {visibleQuestions.map((item) => (
                        <li
                          key={item.id}
                          onClick={(event) => {
                            if (item.question && !shouldIgnoreRowClick(event)) {
                              setViewing(item)
                            }
                          }}
                          className={cn(
                            ds.dividedListRow,
                            'grid min-w-0 items-center gap-3 transition-colors lg:gap-6',
                            showSelection
                              ? 'grid-cols-[auto_minmax(0,1fr)] lg:grid-cols-[auto_minmax(0,1fr)_100px_100px_8rem]'
                              : 'grid-cols-1 lg:grid-cols-[minmax(0,1fr)_100px_100px_8rem]',
                            item.question && 'cursor-pointer',
                            viewing?.id === item.id
                              ? ds.listRowViewing
                              : selected.includes(item.id)
                                ? ds.listRowSelected
                                : item.question && ds.listRowHover,
                          )}
                        >
                          {showSelection && (
                            <div className="flex w-4 items-center">
                              {questionFilter === 'PENDING' &&
                                item.decision === 'PENDING' &&
                                item.question && (
                                  <input
                                    type="checkbox"
                                    aria-label={`Chọn ${item.question.title}`}
                                    checked={selected.includes(item.id)}
                                    onChange={(event) =>
                                      setSelected(
                                        event.target.checked
                                          ? [...selected, item.id]
                                          : selected.filter((id) => id !== item.id),
                                      )
                                    }
                                    className="size-4 rounded border-[#4988C4] text-[#1C4D8D] accent-[#4988C4] focus:ring-[#1C4D8D]"
                                  />
                                )}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              {item.question?.cloCode && (
                                <span className={ds.infoChip}>{item.question.cloCode}</span>
                              )}
                              {item.question?.difficulty && (
                                <span className={ds.mutedChip}>
                                  {difficultyLabels[item.question.difficulty] ??
                                    item.question.difficulty}
                                </span>
                              )}
                              <DecisionChip value={item.decision} />
                            </div>
                            <p className="mt-1.5 line-clamp-2 text-base leading-snug font-bold wrap-anywhere text-[#0F2854]">
                              {item.question?.title ?? 'Câu hỏi không còn dữ liệu'}
                            </p>
                            {item.question && (
                              <p className="mt-1 text-xs text-[#1E3A5F]">
                                {item.question.createdAt && (
                                  <>
                                    Tạo ngày{' '}
                                    {new Date(item.question.createdAt).toLocaleDateString('vi-VN', {
                                      timeZone: 'Asia/Ho_Chi_Minh',
                                    })}{' '}
                                    ·{' '}
                                  </>
                                )}
                                Nguồn{' '}
                                {item.question.source
                                  ? item.question.source === 'flm_api'
                                    ? 'AI'
                                    : 'Thủ công'
                                  : '—'}
                              </p>
                            )}
                            {item.reviewNotes && (
                              <p className="mt-2 border-l-2 border-[#9EB7D2] pl-2 text-sm wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                                {item.reviewNotes}
                              </p>
                            )}
                            {item.reviewedAt && (
                              <p className="mt-1 text-xs text-[#1E3A5F]">
                                {item.reviewerName} · {dateLabel(item.reviewedAt)}
                              </p>
                            )}
                          </div>
                          <QuestionRowMetrics
                            className={showSelection ? 'col-start-2 lg:col-start-auto' : undefined}
                            bloom={item.question?.bloomLevel}
                            score={
                              item.question
                                ? (item.question.rubricTotalMaxScore ??
                                  item.question.criteria?.reduce(
                                    (sum, criterion) => sum + criterion.maxScore,
                                    0,
                                  ))
                                : undefined
                            }
                          />

                          <button
                            type="button"
                            className={cn(
                              viewing?.id === item.id
                                ? 'inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1C4D8D] bg-[#1C4D8D] font-bold text-white hover:shadow-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]'
                                : ds.outlineButton,
                              ds.listRowAction,
                              showSelection && 'col-start-2 lg:col-start-auto',
                              'justify-self-start whitespace-nowrap disabled:opacity-45 lg:justify-self-end',
                            )}
                            disabled={!item.question}
                            onClick={() => setViewing(item)}
                          >
                            <Eye className="size-3.5" aria-hidden="true" />{' '}
                            {viewing?.id === item.id ? 'Đang xem' : 'Xem chi tiết'}
                          </button>
                        </li>
                      ))}
                    </DividedList>
                  )}
                </>
              )
            )}
          </div>
        </section>
        {viewing?.question && (
          <QuestionDrawer
            onClose={() => {
              if (!action) setViewing(undefined)
            }}
            title={viewing.question.title}
            badges={
              <>
                <span className="font-mono text-xs font-bold text-[#1C4D8D]">
                  {summary?.courseCode}
                </span>
                <DecisionChip value={viewing.decision} />
                <span className="text-[11px] font-semibold text-[#1E3A5F]">
                  {viewingIndex + 1}/{viewableItems.length}
                </span>
              </>
            }
            meta={[
              difficultyLabels[viewing.question.difficulty] ?? viewing.question.difficulty,
              viewing.question.bloomLevel,
              viewing.question.source
                ? viewing.question.source === 'flm_api'
                  ? 'Nguồn AI'
                  : 'Soạn thủ công'
                : null,
              viewing.question.cloCode,
              summary && dateLabel(summary.submittedAt),
              summary?.lecturerName,
            ]
              .filter(Boolean)
              .join(' · ')}
            onPrevious={
              viewingIndex > 0 ? () => setViewing(viewableItems[viewingIndex - 1]) : undefined
            }
            onNext={
              viewingIndex >= 0 && viewingIndex < viewableItems.length - 1
                ? () => setViewing(viewableItems[viewingIndex + 1])
                : undefined
            }
            footer={
              viewing.decision === 'PENDING' && (
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    className={drawerButtons.danger}
                    onClick={() => beginDecision([viewing.id], 'REJECTED')}
                  >
                    <X className="size-4" aria-hidden /> Từ chối
                  </button>
                  <button
                    type="button"
                    className={drawerButtons.secondary}
                    onClick={() => beginDecision([viewing.id], 'NEEDS_REVISION')}
                  >
                    <FilePenLine className="size-4" aria-hidden /> Yêu cầu chỉnh sửa
                  </button>
                  <button
                    type="button"
                    className={drawerButtons.primary}
                    onClick={() => beginDecision([viewing.id], 'APPROVED')}
                  >
                    <Check className="size-4" aria-hidden /> Phê duyệt
                  </button>
                </div>
              )
            }
          >
            <div className="space-y-4 px-4 pt-4 pb-6 sm:px-5 sm:pt-5">
              {viewing.reviewNotes && (
                <div className="rounded-xl border border-[#B7CBE0] bg-[#F4FBFD] px-3 py-2 text-sm text-[#0F2854]">
                  <p className="font-bold">Nhận xét thẩm định</p>
                  <p className="mt-1 wrap-anywhere whitespace-pre-wrap">{viewing.reviewNotes}</p>
                </div>
              )}
              <QuestionDetailContent
                imageInPopup
                sampleAnswerBeforeRubric
                questionId={viewing.questionId}
                audioObjectKey={viewing.question.audioObjectKey}
                question={{
                  ...viewing.question,
                  id: viewing.questionId,
                  audioObjectKey: viewing.question.audioObjectKey,
                  items: viewing.question.items,
                  imageAlt: viewing.question.imageDescription,
                  rubric: {
                    name: viewing.question.rubricName?.trim() || 'Tiêu chí chấm điểm',
                    totalMaxScore:
                      viewing.question.rubricTotalMaxScore ??
                      (viewing.question.criteria ?? []).reduce(
                        (sum, criterion) => sum + criterion.maxScore,
                        0,
                      ),
                    criteria: (viewing.question.criteria ?? []).map((criterion, index) => ({
                      ...criterion,
                      id: criterion.id ?? String(index),
                      criterionName: criterion.name,
                    })),
                  },
                }}
              />
            </div>
          </QuestionDrawer>
        )}
        {action && (
          <FormDialog
            eyebrow="Chi tiết yêu cầu duyệt"
            title={
              action.decision === 'APPROVED'
                ? 'Xác nhận phê duyệt'
                : action.decision === 'NEEDS_REVISION'
                  ? 'Yêu cầu chỉnh sửa'
                  : 'Từ chối câu hỏi'
            }
            icon={
              action.decision === 'REJECTED'
                ? X
                : action.decision === 'NEEDS_REVISION'
                  ? FilePenLine
                  : BookOpenCheck
            }
            size="sm"
            nested={Boolean(viewing)}
            busy={saving}
            onClose={() => setAction(undefined)}
            footer={
              <SubmitDialogFooter
                form="review-decision"
                label="Xác nhận"
                busyLabel="Đang lưu…"
                busy={saving}
                danger={action.decision === 'REJECTED'}
                onCancel={() => setAction(undefined)}
              />
            }
          >
            <form
              id="review-decision"
              onSubmit={(event) => {
                event.preventDefault()
                void confirmDecision()
              }}
              className="space-y-3"
            >
              <div
                className={cn(
                  'rounded-xl border px-3.5 py-2.5 text-sm text-[#0F2854]',
                  action.decision === 'REJECTED'
                    ? 'border-[#eab7c2] bg-[#fff5f6]'
                    : 'border-[#9EB7D2] bg-[#F4FBFD]',
                )}
              >
                <p className="font-semibold wrap-anywhere">
                  {viewing?.question?.title ?? `${action.ids.length} câu hỏi được chọn`}
                </p>
                {action.decision !== 'APPROVED' && (
                  <p className="mt-1 text-xs text-[#1E3A5F]">
                    {action.decision === 'REJECTED'
                      ? 'Giảng viên sẽ thấy lý do từ chối.'
                      : 'Giảng viên sẽ thấy những điểm cần chỉnh sửa.'}
                  </p>
                )}
              </div>
              <TextareaField
                label={
                  action.decision === 'APPROVED'
                    ? 'Nhận xét (không bắt buộc)'
                    : 'Nhận xét (bắt buộc)'
                }
                rows={3}
                className="min-h-0 resize-none overflow-y-auto"
                error={noteError}
                value={notes}
                disabled={saving}
                maxLength={2000}

                onChange={(event) => {
                  setNotes(event.target.value)
                  setNoteError('')
                }}
                placeholder={
                  action.decision === 'REJECTED'
                    ? 'Nêu lý do từ chối câu hỏi'
                    : action.decision === 'NEEDS_REVISION'
                      ? 'Nêu rõ những điểm giảng viên cần chỉnh sửa'
                      : 'Nhập nhận xét thẩm định'
                }
              />
              {saveFailed && noteError && (
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => {
                    setAction(undefined)
                    setViewing(undefined)
                    setRevision((value) => value + 1)
                  }}
                >
                  Tải lại yêu cầu
                </button>
              )}
            </form>
          </FormDialog>
        )}
      </div>
    </DialogScope>
  )
}
