import { formatViDateTime } from '@/lib/formatViDateTime'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { CheckCircle2, CircleHelp, LoaderCircle, RefreshCw, RotateCcw, Search } from 'lucide-react'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { ListPagination } from '@/components/common/ListPagination'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { formatDlqTaskTypeLabel } from '@/components/examination-officer/eoFormatters'
import { eoUi } from '@/components/examination-officer/eoUi'
import { TableRowsSkeleton } from '@/components/examination-officer/PortalVipPrimitives'

const DLQ_PAGE_SIZE = 20

interface DlqPayloadContext {
  studentName: string | null
  studentCode: string | null
  courseCode: string | null
  courseName: string | null
  ticketId: string | null
  submissionId: string | null
  jobId: string | null
  shiftName: string | null
  roomLab: string | null
}

interface DlqTaskWithContext {
  task: DeadLetterQueueTask
  context: DlqPayloadContext
}

interface DlqRetryGroup {
  key: string
  task: DeadLetterQueueTask
  context: DlqPayloadContext
  history: DlqTaskWithContext[]
  retryCount: number
}

function readSafeStringField(record: Record<string, unknown>, ...keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return null
}

function extractDlqContext(task: DeadLetterQueueTask): DlqPayloadContext {
  const empty: DlqPayloadContext = {
    studentName: task.studentName?.trim() || null,
    studentCode: task.studentCode?.trim() || null,
    courseCode: task.courseCode?.trim() || null,
    courseName: task.courseName?.trim() || null,
    ticketId: task.ticketId?.trim() || null,
    submissionId: task.submissionId?.trim() || null,
    jobId: task.jobId?.trim() || null,
    shiftName: task.shiftName?.trim() || null,
    roomLab: task.roomLab?.trim() || null,
  }
  if (!task.payloadJson || !task.payloadJson.trim()) return empty
  try {
    const parsed: unknown = JSON.parse(task.payloadJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty
    const record = parsed as Record<string, unknown>
    return {
      studentName: empty.studentName ?? readSafeStringField(record, 'studentName', 'StudentName'),
      studentCode: empty.studentCode ?? readSafeStringField(record, 'studentCode', 'StudentCode'),
      courseCode: empty.courseCode ?? readSafeStringField(record, 'courseCode', 'CourseCode'),
      courseName: empty.courseName ?? readSafeStringField(record, 'courseName', 'CourseName'),
      ticketId: empty.ticketId ?? readSafeStringField(record, 'ticketId', 'TicketId'),
      submissionId:
        empty.submissionId ?? readSafeStringField(record, 'submissionId', 'SubmissionId'),
      jobId: empty.jobId ?? readSafeStringField(record, 'jobId', 'JobId'),
      shiftName: empty.shiftName ?? readSafeStringField(record, 'shiftName', 'ShiftName'),
      roomLab: empty.roomLab ?? readSafeStringField(record, 'roomLab', 'RoomLab'),
    }
  } catch {
    return empty
  }
}

function formatShortId(value: string): string {
  return value.length > 14 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value
}

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : formatViDateTime(date)
}

type DlqStatusTab = 'pending' | 'resolved' | 'abandoned' | 'all'

function getTaskStatus(status: string): Exclude<DlqStatusTab, 'all'> | 'unknown' {
  const normalizedStatus = status.trim().toLowerCase()
  if (normalizedStatus === 'pending') return 'pending'
  if (normalizedStatus === 'resolved') return 'resolved'
  if (normalizedStatus === 'abandoned') return 'abandoned'
  return 'unknown'
}

function getStatusLabel(status: string): string {
  switch (getTaskStatus(status)) {
    case 'pending':
      return 'Chờ xử lý'
    case 'resolved':
      return 'Đã xử lý'
    case 'abandoned':
      return 'Cần can thiệp'
    default:
      return 'Chưa xác định'
  }
}

function getStatusClassName(status: string): string {
  switch (getTaskStatus(status)) {
    case 'pending':
      return eoUi.pillDanger
    case 'resolved':
      return eoUi.pillSuccess
    case 'abandoned':
      return 'inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800'
    default:
      return eoUi.pillNeutral
  }
}

function getRetryGroupKey({ task, context }: DlqTaskWithContext): string {
  if (context.submissionId && context.jobId) {
    return JSON.stringify([
      task.taskType.trim().toLowerCase(),
      context.submissionId.trim().toLowerCase(),
      context.jobId.trim().toLowerCase(),
    ])
  }
  return `task:${task.id}`
}

function getStatusPriority(status: string): number {
  switch (getTaskStatus(status)) {
    case 'pending':
      return 0
    case 'abandoned':
      return 1
    case 'resolved':
      return 2
    default:
      return 3
  }
}

function groupRetryTasks(items: DlqTaskWithContext[]): DlqRetryGroup[] {
  const groupsByKey = new Map<string, DlqTaskWithContext[]>()
  for (const item of items) {
    const groupKey = getRetryGroupKey(item)
    const existingItems = groupsByKey.get(groupKey)
    if (existingItems) existingItems.push(item)
    else groupsByKey.set(groupKey, [item])
  }

  return Array.from(groupsByKey, ([key, groupItems]) => {
    const history = [...groupItems].sort(
      (left, right) =>
        right.task.retryCount - left.task.retryCount ||
        right.task.createdAt.localeCompare(left.task.createdAt),
    )
    const [representative] = [...groupItems].sort(
      (left, right) =>
        getStatusPriority(left.task.status) - getStatusPriority(right.task.status) ||
        right.task.retryCount - left.task.retryCount ||
        right.task.createdAt.localeCompare(left.task.createdAt),
    )

    return {
      key,
      task: representative.task,
      context: representative.context,
      history,
      retryCount: Math.max(...groupItems.map(({ task: retryTask }) => retryTask.retryCount)),
    }
  }).sort(
    (left, right) =>
      getStatusPriority(left.task.status) - getStatusPriority(right.task.status) ||
      right.task.createdAt.localeCompare(left.task.createdAt),
  )
}

export function ExaminationOfficerDlqPage() {
  const [tasks, setTasks] = useState<DeadLetterQueueTask[]>([])
  const [status, setStatus] = useState<DlqStatusTab>('pending')
  const [searchQuery, setSearchQuery] = useState('')
  const [pageNumber, setPageNumber] = useState(1)
  const [expandedGroupKey, setExpandedGroupKey] = useState('')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [resolvingTask, setResolvingTask] = useState<DeadLetterQueueTask | null>(null)
  const [viewingTask, setViewingTask] = useState<DeadLetterQueueTask | null>(null)
  const [resolveNotes, setResolveNotes] = useState('')
  const [resolveNotesError, setResolveNotesError] = useState('')
  const [resolveApiError, setResolveApiError] = useState('')
  const loadEpochRef = useRef(0)
  const actionPendingRef = useRef(false)

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    try {
      const nextTasks = await deadLetterQueueService.listForExaminationOfficer()
      if (epoch !== loadEpochRef.current) return
      setTasks(nextTasks)
    } catch (requestError) {
      if (epoch !== loadEpochRef.current) return
      const message = userMessage(requestError, 'Không thể tải danh sách bài chấm cần xử lý.')
      setError(message)
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [load])

  const tasksWithContext = useMemo<DlqTaskWithContext[]>(
    () =>
      tasks.map((task) => ({
        task,
        context: extractDlqContext(task),
      })),
    [tasks],
  )

  const retryGroups = useMemo(() => groupRetryTasks(tasksWithContext), [tasksWithContext])

  const filteredTasks = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    return retryGroups.filter(({ task, context }) => {
      const taskStatus = getTaskStatus(task.status)
      const matchesStatus = status === 'all' || taskStatus === status
      if (!matchesStatus) return false
      if (!normalizedQuery) return true

      const haystack = [
        task.id,
        task.taskType,
        formatDlqTaskTypeLabel(task.taskType),
        task.errorMessage,
        context.studentName ?? '',
        context.studentCode ?? '',
        context.courseCode ?? '',
        context.courseName ?? '',
        context.shiftName ?? '',
        context.roomLab ?? '',
        context.ticketId ?? '',
        context.submissionId ?? '',
        context.jobId ?? '',
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [retryGroups, searchQuery, status])

  const totalFilteredCount = filteredTasks.length
  const pageCount = Math.max(1, Math.ceil(totalFilteredCount / DLQ_PAGE_SIZE))
  const safePageNumber = Math.min(pageNumber, pageCount)
  const pagedTasks = useMemo(
    () => filteredTasks.slice((safePageNumber - 1) * DLQ_PAGE_SIZE, safePageNumber * DLQ_PAGE_SIZE),
    [filteredTasks, safePageNumber],
  )

  const resolvingContext = useMemo(
    () => (resolvingTask ? extractDlqContext(resolvingTask) : null),
    [resolvingTask],
  )
  const viewingContext = useMemo(
    () => (viewingTask ? extractDlqContext(viewingTask) : null),
    [viewingTask],
  )

  const replay = async (task: DeadLetterQueueTask) => {
    if (actionPendingRef.current || busyId) return
    actionPendingRef.current = true
    setBusyId(task.id)
    setError('')
    try {
      const result = await deadLetterQueueService.replayForExaminationOfficer(task.id)
      toast.success(userMessage(result.message, 'Đã gửi yêu cầu chấm lại bài thi.'))
      await load()
    } catch (requestError) {
      const message = userMessage(requestError, 'Không thể gửi yêu cầu chấm lại bài thi.')
      setError(message)
    } finally {
      actionPendingRef.current = false
      setBusyId('')
    }
  }

  const openResolveDialog = (task: DeadLetterQueueTask) => {
    if (actionPendingRef.current || busyId) return
    setResolvingTask(task)
    setResolveNotes('')
    setResolveNotesError('')
    setResolveApiError('')
  }

  const closeResolveDialog = () => {
    if (actionPendingRef.current || busyId) return
    setResolvingTask(null)
    setResolveNotes('')
    setResolveNotesError('')
    setResolveApiError('')
  }

  const submitResolve = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!resolvingTask || actionPendingRef.current || busyId) return
    const trimmedNotes = resolveNotes.trim()
    if (trimmedNotes.length < 5) {
      setResolveNotesError('Ghi chú xử lý cần ít nhất 5 ký tự.')
      return
    }
    actionPendingRef.current = true
    setResolveNotesError('')
    setResolveApiError('')
    setBusyId(resolvingTask.id)
    try {
      const result = await deadLetterQueueService.resolveForExaminationOfficer(
        resolvingTask.id,
        trimmedNotes,
      )
      toast.success(userMessage(result.message, 'Đã xác nhận xử lý bài chấm.'))
      setResolvingTask(null)
      setResolveNotes('')
      await load()
    } catch (requestError) {
      const message = userMessage(requestError, 'Không thể xác nhận xử lý bài chấm.')
      setResolveApiError(message)
    } finally {
      actionPendingRef.current = false
      setBusyId('')
    }
  }

  const isAnyTaskBusy = Boolean(busyId)
  const statusCounts = useMemo(
    () => ({
      pending: retryGroups.filter(({ task }) => getTaskStatus(task.status) === 'pending').length,
      resolved: retryGroups.filter(({ task }) => getTaskStatus(task.status) === 'resolved').length,
      abandoned: retryGroups.filter(({ task }) => getTaskStatus(task.status) === 'abandoned')
        .length,
      all: retryGroups.length,
      needsIntervention: retryGroups.filter(
        ({ task }) =>
          getTaskStatus(task.status) === 'pending' || getTaskStatus(task.status) === 'abandoned',
      ).length,
    }),
    [retryGroups],
  )

  return (
    <div className={eoUi.page}>
      <header className={eoUi.pageHeader}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className={eoUi.pageTitle}>Bài chấm cần xử lý</h2>
            <span className={eoUi.bannerPill}>
              {loading
                ? 'Đang tải dữ liệu…'
                : `${statusCounts.all} bài chấm · ${statusCounts.needsIntervention} cần xử lý`}
            </span>
          </div>
          <p className={eoUi.pageSubtitle}>
            Chấm lại hoặc xác nhận các bài thi chính thức gặp lỗi chấm tự động.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading || isAnyTaskBusy}
          className={cn(eoUi.bannerBtnOutline, 'shrink-0')}
        >
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} /> Làm mới
        </button>
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
        >
          <span>{error}</span>
          <button
            type="button"
            className={eoUi.btnOutline}
            onClick={() => void load()}
            disabled={loading || isAnyTaskBusy}
          >
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      <section className={eoUi.card}>
        <div className="space-y-3 border-b-[1.5px] border-[#7EAAD6] bg-[#F4F9FD] px-4 py-3.5 sm:px-5">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <label className="relative block min-w-0 flex-1 sm:max-w-md">
              <span className="sr-only">Tìm kiếm theo MSSV, mã vé, mã bài nộp hoặc lỗi</span>
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#314D70]"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Tìm bài chấm cần xử lý"
                className={cn(eoUi.inputField, 'h-10 pl-10 text-xs')}
                placeholder="Tìm MSSV, mã vé, bài nộp, lỗi…"
                value={searchQuery}
                onChange={(event) => {
                  setSearchQuery(event.target.value)
                  setPageNumber(1)
                }}
              />
            </label>
          </div>
          <div
            role="group"
            aria-label="Lọc trạng thái bài chấm"
            className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#B8D0E8] bg-[#EAF3FB] p-1"
          >
            {(
              [
                {
                  value: 'pending',
                  label: 'Chờ xử lý',
                  count: statusCounts.pending,
                },
                {
                  value: 'resolved',
                  label: 'Đã xử lý',
                  count: statusCounts.resolved,
                },
                {
                  value: 'abandoned',
                  label: 'Cần can thiệp',
                  count: statusCounts.abandoned,
                },
                { value: 'all', label: 'Tất cả', count: statusCounts.all },
              ] as const
            ).map((option) => {
              const isSelected = status === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (isAnyTaskBusy || option.value === status) return
                    setStatus(option.value)
                    setPageNumber(1)
                  }}
                  className={cn(
                    'inline-flex min-h-9 items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                    isSelected
                      ? 'border-[#1E4F8A] bg-[#1E4F8A] text-white shadow-sm'
                      : 'border-transparent bg-transparent text-[#314D70] hover:border-[#C7D9EA] hover:bg-[#F8FBFE]',
                  )}
                >
                  <span>{option.label}</span>
                  <span
                    className={cn(
                      'min-w-5 rounded-full px-1.5 py-0.5 text-center text-[11px] tabular-nums',
                      isSelected ? 'bg-white/20 text-white' : 'bg-white text-[#365678]',
                    )}
                  >
                    {option.count}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        {loading ? (
          <TableRowsSkeleton rows={5} label="Đang tải danh sách bài chấm…" />
        ) : error ? null : (
          <div key={`${status}-${safePageNumber}`} className="eo-panel-swap">
            {totalFilteredCount === 0 ? (
              <div className="bg-[#DFECF9]/60 p-6">
                <EmptyState
                  compact
                  icon={CheckCircle2}
                  title={
                    searchQuery.trim()
                      ? 'Không tìm thấy bài chấm phù hợp'
                      : status === 'all'
                        ? 'Chưa có bài chấm trong hàng đợi'
                        : status === 'pending'
                          ? 'Không có bài chấm chờ xử lý'
                          : status === 'abandoned'
                            ? 'Không có bài chấm cần can thiệp'
                            : 'Chưa có bài chấm đã xử lý'
                  }
                  description={
                    searchQuery.trim()
                      ? 'Thử xóa bộ lọc tìm kiếm hoặc kiểm tra lại mã vé / MSSV.'
                      : status === 'pending'
                        ? 'Khi có bài chấm tự động gặp lỗi, bài sẽ xuất hiện tại đây.'
                        : 'Không có mục nào trong trạng thái đang chọn.'
                  }
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[880px] text-left text-sm">
                    <thead className={eoUi.tableHead}>
                      <tr>
                        <th className="px-5 py-3">Bài chấm &amp; Ngữ cảnh</th>
                        <th className="px-5 py-3">Nội dung sự cố</th>
                        <th className="px-5 py-3 whitespace-nowrap">Thời điểm</th>
                        <th className="px-5 py-3 whitespace-nowrap">Trạng thái</th>
                        <th className="px-5 py-3 text-right whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className={eoUi.tableBody}>
                      {pagedTasks.map((group) => {
                        const { task, context } = group
                        const taskStatus = getTaskStatus(task.status)
                        const hasContext = Boolean(
                          context.studentName ||
                          context.studentCode ||
                          context.courseCode ||
                          context.courseName ||
                          context.shiftName ||
                          context.roomLab ||
                          context.ticketId ||
                          context.submissionId ||
                          context.jobId,
                        )
                        const canTakeAction = taskStatus === 'pending' || taskStatus === 'abandoned'
                        const isHistoryExpanded = expandedGroupKey === group.key
                        const historyPanelId = `dlq-history-${task.id}`
                        return (
                          <Fragment key={group.key}>
                            <tr className={eoUi.tableRow}>
                              <td
                                className="max-w-[260px] px-5 py-3.5 align-middle"
                                title={task.id}
                              >
                                <p className="truncate font-semibold text-[#0F2854]">
                                  {formatDlqTaskTypeLabel(task.taskType)}
                                </p>
                                {hasContext ? (
                                  <div className="mt-1.5 grid gap-1 text-[11px] font-medium">
                                    {context.studentName || context.studentCode ? (
                                      <p className="truncate font-semibold text-[#193B64]">
                                        {context.studentName ?? 'Sinh viên'}
                                        {context.studentCode ? ` · ${context.studentCode}` : ''}
                                      </p>
                                    ) : null}
                                    {context.courseCode || context.courseName ? (
                                      <p className="truncate text-[#365678]">
                                        {[context.courseCode, context.courseName]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </p>
                                    ) : null}
                                    {context.shiftName || context.roomLab ? (
                                      <p className="truncate text-[#365678]">
                                        {[context.shiftName, context.roomLab]
                                          .filter(Boolean)
                                          .join(' · ')}
                                      </p>
                                    ) : null}
                                    <div className="flex flex-wrap gap-1">
                                      {context.studentCode && !context.studentName ? (
                                        <span className="rounded-full border border-[#4988C4]/30 bg-[#EEF6FD] px-2 py-0.5 font-mono font-semibold text-[#0F2854]">
                                          MSSV: {context.studentCode}
                                        </span>
                                      ) : null}
                                      {context.ticketId ? (
                                        <span
                                          className="rounded-full border border-[#4988C4]/22 bg-white px-2 py-0.5 font-mono text-[#314C70]"
                                          title={context.ticketId}
                                        >
                                          Vé: {formatShortId(context.ticketId)}
                                        </span>
                                      ) : null}
                                      {context.submissionId ? (
                                        <span
                                          className="rounded-full border border-[#4988C4]/22 bg-white px-2 py-0.5 font-mono text-[#314C70]"
                                          title={context.submissionId}
                                        >
                                          Bài nộp: {formatShortId(context.submissionId)}
                                        </span>
                                      ) : null}
                                      {context.jobId ? (
                                        <span
                                          className="rounded-full border border-[#4988C4]/22 bg-white px-2 py-0.5 font-mono text-[#314C70]"
                                          title={context.jobId}
                                        >
                                          Job: {formatShortId(context.jobId)}
                                        </span>
                                      ) : null}
                                    </div>
                                  </div>
                                ) : null}
                              </td>
                              <td className="max-w-[320px] px-5 py-3.5 align-middle text-[#314C70] xl:max-w-[420px]">
                                <p className="text-sm font-medium text-[#314C70]">
                                  Hệ thống chấm tự động gặp sự cố.
                                </p>
                                <button
                                  type="button"
                                  className="mt-1.5 text-xs font-semibold text-[#1E4F8A] underline decoration-[#8AB4DC] underline-offset-2 hover:text-[#0F2854]"
                                  onClick={() => setViewingTask(task)}
                                >
                                  Xem chi tiết lỗi
                                </button>
                              </td>
                              <td className="px-5 py-3.5 align-middle whitespace-nowrap text-xs text-[#526D8F] tabular-nums">
                                {formatDate(task.createdAt)}
                              </td>
                              <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                                <div className="flex flex-col items-start gap-1">
                                  <span className={getStatusClassName(task.status)}>
                                    {getStatusLabel(task.status)}
                                  </span>
                                  <span className="text-[11px] font-medium text-[#526D8F] tabular-nums">
                                    Đã thử tối đa {group.retryCount} lần
                                  </span>
                                  {group.history.length > 1 ? (
                                    <button
                                      type="button"
                                      aria-expanded={isHistoryExpanded}
                                      aria-controls={historyPanelId}
                                      className="mt-0.5 text-left text-[11px] font-semibold text-[#1E4F8A] hover:underline"
                                      onClick={() =>
                                        setExpandedGroupKey(isHistoryExpanded ? '' : group.key)
                                      }
                                    >
                                      {isHistoryExpanded
                                        ? 'Ẩn lịch sử thử lại'
                                        : `Xem ${group.history.length} lần thử`}
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                                {canTakeAction ? (
                                  <div className="flex justify-end gap-1.5">
                                    <button
                                      type="button"
                                      className={cn(
                                        eoUi.btnOutline,
                                        'h-9 px-3 text-xs whitespace-nowrap',
                                      )}
                                      onClick={() => void replay(task)}
                                      disabled={isAnyTaskBusy}
                                    >
                                      <RotateCcw className="size-3.5" /> Chấm lại
                                    </button>
                                    <button
                                      type="button"
                                      className={cn(
                                        eoUi.btnPrimary,
                                        'h-9 px-3 text-xs whitespace-nowrap',
                                      )}
                                      onClick={() => openResolveDialog(task)}
                                      disabled={isAnyTaskBusy}
                                    >
                                      <CheckCircle2 className="size-3.5" /> Xử lý
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center justify-end gap-2">
                                    <span className="text-xs font-medium text-[#526D8F]">
                                      {taskStatus === 'resolved' ? 'Đã hoàn tất' : 'Không khả dụng'}
                                    </span>
                                    <button
                                      type="button"
                                      className="text-xs font-semibold text-[#1E4F8A] hover:underline"
                                      onClick={() => setViewingTask(task)}
                                    >
                                      Chi tiết
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                            {isHistoryExpanded ? (
                              <tr className="border-b border-[#B8D0E8] bg-[#F4F9FD]">
                                <td id={historyPanelId} colSpan={5} className="px-5 py-3.5">
                                  <div className="grid gap-2">
                                    <p className="text-xs font-semibold uppercase tracking-wide text-[#416084]">
                                      Lịch sử thử lại · {group.history.length} mục
                                    </p>
                                    <div className="grid gap-2 md:grid-cols-2">
                                      {group.history.map(({ task: historyTask }) => (
                                        <div
                                          key={historyTask.id}
                                          className="flex min-w-0 items-center justify-between gap-3 rounded-lg border border-[#C7D9EA] bg-white px-3 py-2"
                                        >
                                          <div className="min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span className="text-xs font-semibold text-[#193B64]">
                                                Lần thử {historyTask.retryCount}
                                              </span>
                                              <span
                                                className={getStatusClassName(historyTask.status)}
                                              >
                                                {getStatusLabel(historyTask.status)}
                                              </span>
                                            </div>
                                            <p className="mt-1 text-[11px] text-[#526D8F]">
                                              {formatDate(historyTask.createdAt)}
                                            </p>
                                          </div>
                                          <button
                                            type="button"
                                            className="shrink-0 text-xs font-semibold text-[#1E4F8A] hover:underline"
                                            onClick={() => setViewingTask(historyTask)}
                                          >
                                            Xem lỗi
                                          </button>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
                {pageCount > 1 ? (
                  <div className="flex flex-col gap-2 border-t-[1.5px] border-[#8AB4DC] bg-[#F4F9FD] sm:flex-row sm:items-center sm:justify-between">
                    <p className="px-5 pt-3 text-xs font-medium text-[#416084] sm:py-3">
                      Hiển thị {pagedTasks.length}/{totalFilteredCount} bài chấm · Trang{' '}
                      {safePageNumber}/{pageCount}
                    </p>
                    <ListPagination
                      label="Phân trang bài chấm cần xử lý"
                      page={safePageNumber}
                      pageCount={pageCount}
                      onPageChange={setPageNumber}
                    />
                  </div>
                ) : null}
              </>
            )}
          </div>
        )}
      </section>

      <FormDialog
        open={Boolean(resolvingTask)}
        align="center"
        size="sm"
        variant="calm"
        icon={CheckCircle2}
        eyebrow="XÁC NHẬN XỬ LÝ BÀI CHẤM"
        title="Xác nhận đã xử lý bài chấm"
        busy={isAnyTaskBusy}
        onClose={closeResolveDialog}
        footer={
          <DialogFooter variant="calm">
            <button
              type="button"
              className={eoUi.btnOutline}
              onClick={closeResolveDialog}
              disabled={isAnyTaskBusy}
            >
              Hủy
            </button>
            <button
              type="submit"
              form="eo-dlq-resolve-form"
              className={eoUi.btnPrimary}
              disabled={isAnyTaskBusy}
            >
              {isAnyTaskBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
              {isAnyTaskBusy ? 'Đang lưu…' : 'Xác nhận đã xử lý'}
            </button>
          </DialogFooter>
        }
      >
        {resolvingTask ? (
          <form id="eo-dlq-resolve-form" noValidate onSubmit={submitResolve} className="grid gap-3">
            {resolveApiError ? (
              <div
                role="alert"
                className="rounded-xl border border-rose-500/30 bg-[#FDF0F2] px-4 py-3 text-sm font-medium text-[#B8344B]"
              >
                {resolveApiError}
              </div>
            ) : null}
            <div className={cn(eoUi.subCard, 'p-3.5 text-xs text-[#314C70]')}>
              <p className="font-semibold text-[#0F2854]">
                {formatDlqTaskTypeLabel(resolvingTask.taskType)} · Đã thử {resolvingTask.retryCount}{' '}
                lần
              </p>
              {resolvingContext &&
              (resolvingContext.studentCode ||
                resolvingContext.ticketId ||
                resolvingContext.submissionId ||
                resolvingContext.jobId) ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5 font-mono text-[11px] font-semibold text-[#0F2854]">
                  {resolvingContext.studentCode ? (
                    <span>MSSV: {resolvingContext.studentCode}</span>
                  ) : null}
                  {resolvingContext.ticketId ? (
                    <span>Vé: {formatShortId(resolvingContext.ticketId)}</span>
                  ) : null}
                  {resolvingContext.submissionId ? (
                    <span>Bài nộp: {formatShortId(resolvingContext.submissionId)}</span>
                  ) : null}
                  {resolvingContext.jobId ? (
                    <span>Job: {formatShortId(resolvingContext.jobId)}</span>
                  ) : null}
                </div>
              ) : null}
              <p className="mt-1 break-words [overflow-wrap:anywhere]">
                {userMessage(
                  resolvingTask.errorMessage,
                  'Quá trình chấm tự động gặp sự cố kỹ thuật. Vui lòng thử chấm lại hoặc xử lý thủ công.',
                )}
              </p>
            </div>
            <label
              htmlFor="eo-dlq-resolve-notes"
              className={fieldLabelClass(Boolean(resolveNotesError))}
            >
              Ghi chú xử lý *
              <textarea
                id="eo-dlq-resolve-notes"
                className={cn(
                  eoUi.textareaField,
                  'mt-1.5 min-h-24',
                  resolveNotesError && fieldInvalidClass,
                )}
                placeholder="Nhập nguyên nhân hoặc biện pháp khắc phục đã thực hiện (tối thiểu 5 ký tự)…"
                value={resolveNotes}
                onChange={(event) => {
                  setResolveNotes(event.target.value)
                  if (resolveNotesError) setResolveNotesError('')
                }}
                aria-invalid={Boolean(resolveNotesError)}
              />
              <FieldError message={resolveNotesError} />
            </label>
          </form>
        ) : null}
      </FormDialog>

      <FormDialog
        open={Boolean(viewingTask)}
        align="center"
        size="md"
        variant="calm"
        icon={CircleHelp}
        eyebrow="CHI TIẾT BÀI CHẤM"
        title="Thông tin sự cố chấm tự động"
        onClose={() => setViewingTask(null)}
        footer={
          <DialogFooter variant="calm">
            <button type="button" className={eoUi.btnOutline} onClick={() => setViewingTask(null)}>
              Đóng
            </button>
          </DialogFooter>
        }
      >
        {viewingTask ? (
          <div className="grid gap-4">
            <section className={cn(eoUi.subCard, 'grid gap-2 p-4 text-sm')}>
              <h3 className="font-semibold text-[#0F2854]">
                {formatDlqTaskTypeLabel(viewingTask.taskType)}
              </h3>
              {viewingContext ? (
                <dl className="grid gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                  {viewingContext.studentName || viewingContext.studentCode ? (
                    <div>
                      <dt className="font-semibold text-[#526D8F]">Sinh viên</dt>
                      <dd className="mt-0.5 break-words font-medium text-[#193B64]">
                        {[viewingContext.studentName, viewingContext.studentCode]
                          .filter(Boolean)
                          .join(' · ')}
                      </dd>
                    </div>
                  ) : null}
                  {viewingContext.courseCode || viewingContext.courseName ? (
                    <div>
                      <dt className="font-semibold text-[#526D8F]">Môn học</dt>
                      <dd className="mt-0.5 break-words font-medium text-[#193B64]">
                        {[viewingContext.courseCode, viewingContext.courseName]
                          .filter(Boolean)
                          .join(' · ')}
                      </dd>
                    </div>
                  ) : null}
                  {viewingContext.shiftName || viewingContext.roomLab ? (
                    <div>
                      <dt className="font-semibold text-[#526D8F]">Ca thi / phòng</dt>
                      <dd className="mt-0.5 break-words font-medium text-[#193B64]">
                        {[viewingContext.shiftName, viewingContext.roomLab]
                          .filter(Boolean)
                          .join(' · ')}
                      </dd>
                    </div>
                  ) : null}
                  {viewingContext.ticketId ? (
                    <div>
                      <dt className="font-semibold text-[#526D8F]">Mã vé</dt>
                      <dd className="mt-0.5 break-all font-mono text-[#193B64]">
                        {viewingContext.ticketId}
                      </dd>
                    </div>
                  ) : null}
                  {viewingContext.submissionId ? (
                    <div>
                      <dt className="font-semibold text-[#526D8F]">Mã bài nộp</dt>
                      <dd className="mt-0.5 break-all font-mono text-[#193B64]">
                        {viewingContext.submissionId}
                      </dd>
                    </div>
                  ) : null}
                  {viewingContext.jobId ? (
                    <div>
                      <dt className="font-semibold text-[#526D8F]">Mã Job</dt>
                      <dd className="mt-0.5 break-all font-mono text-[#193B64]">
                        {viewingContext.jobId}
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
            </section>
            <section className="grid gap-2">
              <h3 className="text-sm font-semibold text-[#0F2854]">Nội dung kỹ thuật</h3>
              <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-[#B8D0E8] bg-[#F4F9FD] p-3.5 font-mono text-xs leading-relaxed text-[#314C70] [overflow-wrap:anywhere]">
                {viewingTask.errorMessage || 'Không có nội dung lỗi được lưu.'}
              </pre>
            </section>
            <p className="text-xs text-[#526D8F]">
              Mã DLQ: <span className="break-all font-mono">{viewingTask.id}</span> · Lần thử{' '}
              {viewingTask.retryCount} · {formatDate(viewingTask.createdAt)}
            </p>
          </div>
        ) : null}
      </FormDialog>
    </div>
  )
}
