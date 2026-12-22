import { formatViDateTime } from '@/lib/formatViDateTime'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { ListPagination } from '@/components/common/ListPagination'
import { StatusTabs } from '@/components/common/StatusTabs'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  formatDlqStatusLabel,
  formatDlqTaskTypeLabel,
} from '@/components/examination-officer/eoFormatters'
import { eoUi } from '@/components/examination-officer/eoUi'
import { TableRowsSkeleton } from '@/components/examination-officer/PortalVipPrimitives'

const DLQ_PAGE_SIZE = 20

interface DlqPayloadContext {
  studentCode: string | null
  ticketId: string | null
  submissionId: string | null
  jobId: string | null
  shiftName: string | null
  roomLab: string | null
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
    studentCode: task.studentCode?.trim() || null,
    ticketId: task.ticketId?.trim() || null,
    submissionId: task.submissionId?.trim() || null,
    jobId: null,
    shiftName: task.shiftName?.trim() || null,
    roomLab: task.roomLab?.trim() || null,
  }
  if (!task.payloadJson || !task.payloadJson.trim()) return empty
  try {
    const parsed: unknown = JSON.parse(task.payloadJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty
    const record = parsed as Record<string, unknown>
    return {
      studentCode: empty.studentCode ?? readSafeStringField(record, 'studentCode', 'StudentCode'),
      ticketId: empty.ticketId ?? readSafeStringField(record, 'ticketId', 'TicketId'),
      submissionId: empty.submissionId ?? readSafeStringField(record, 'submissionId', 'SubmissionId'),
      jobId: readSafeStringField(record, 'jobId', 'JobId'),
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

export function ExaminationOfficerDlqPage() {
  const [tasks, setTasks] = useState<DeadLetterQueueTask[]>([])
  const [status, setStatus] = useState<DlqStatusTab>('pending')
  const [loadedStatus, setLoadedStatus] = useState<DlqStatusTab | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [pageNumber, setPageNumber] = useState(1)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [resolvingTask, setResolvingTask] = useState<DeadLetterQueueTask | null>(null)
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
      const nextTasks = await deadLetterQueueService.listForExaminationOfficer(
        status === 'all' ? undefined : status,
      )
      if (epoch !== loadEpochRef.current) return
      setTasks(nextTasks)
      setLoadedStatus(status)
    } catch (requestError) {
      if (epoch !== loadEpochRef.current) return
      setTasks([])
      setLoadedStatus(null)
      const message = userMessage(requestError, 'Không thể tải danh sách bài chấm cần xử lý.')
      setError(message)
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [status])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [load])

  const tasksWithContext = useMemo(
    () =>
      tasks.map((task) => ({
        task,
        context: extractDlqContext(task),
      })),
    [tasks],
  )

  const filteredTasks = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase()
    if (!normalizedQuery) return tasksWithContext
    return tasksWithContext.filter(({ task, context }) => {
      const haystack = [
        task.id,
        task.taskType,
        formatDlqTaskTypeLabel(task.taskType),
        task.errorMessage,
        context.studentCode ?? '',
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
  }, [searchQuery, tasksWithContext])

  const totalFilteredCount = filteredTasks.length
  const pageCount = Math.max(1, Math.ceil(totalFilteredCount / DLQ_PAGE_SIZE))
  const safePageNumber = Math.min(pageNumber, pageCount)
  const pagedTasks = useMemo(
    () =>
      filteredTasks.slice(
        (safePageNumber - 1) * DLQ_PAGE_SIZE,
        safePageNumber * DLQ_PAGE_SIZE,
      ),
    [filteredTasks, safePageNumber],
  )

  const resolvingContext = useMemo(
    () => (resolvingTask ? extractDlqContext(resolvingTask) : null),
    [resolvingTask],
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
  const pendingCountInAll = useMemo(
    () => tasks.filter((item) => item.status.trim().toLowerCase() === 'pending').length,
    [tasks],
  )
  const resolvedCountInAll = useMemo(
    () => tasks.filter((item) => item.status.trim().toLowerCase() === 'resolved').length,
    [tasks],
  )
  const abandonedCountInAll = useMemo(
    () => tasks.filter((item) => item.status.trim().toLowerCase() === 'abandoned').length,
    [tasks],
  )

  return (
    <div className={eoUi.page}>
      <header className={eoUi.pageHeader}>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className={eoUi.pageTitle}>Bài chấm cần xử lý</h2>
            <span className={eoUi.bannerPill}>
              {totalFilteredCount}/{tasks.length} mục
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
          <StatusTabs
            variant="pills"
            label="Lọc trạng thái bài chấm"
            value={status}
            onChange={(nextStatus) => {
              if (isAnyTaskBusy) return
              if (nextStatus !== status) {
                setTasks([])
                setLoadedStatus(null)
              }
              setStatus(nextStatus)
              setPageNumber(1)
            }}
            options={[
              {
                value: 'pending',
                label: 'Chờ xử lý',
                count:
                  loadedStatus === 'pending'
                    ? tasks.length
                    : loadedStatus === 'all'
                      ? pendingCountInAll
                      : undefined,
                dotClass: 'bg-rose-500',
              },
              {
                value: 'resolved',
                label: 'Đã xử lý',
                count:
                  loadedStatus === 'resolved'
                    ? tasks.length
                    : loadedStatus === 'all'
                      ? resolvedCountInAll
                      : undefined,
                dotClass: 'bg-emerald-600',
              },
              {
                value: 'abandoned',
                label: 'Đã bỏ qua',
                count:
                  loadedStatus === 'abandoned'
                    ? tasks.length
                    : loadedStatus === 'all'
                      ? abandonedCountInAll
                      : undefined,
                dotClass: 'bg-[#8DA6C2]',
              },
              {
                value: 'all',
                label: 'Tất cả',
                count: loadedStatus === 'all' ? tasks.length : undefined,
              },
            ]}
          />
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
                      : 'Không có bài chấm cần xử lý'
                  }
                  description={
                    searchQuery.trim()
                      ? 'Thử xóa bộ lọc tìm kiếm hoặc kiểm tra lại mã vé / MSSV.'
                      : 'Không có bài thi nào phù hợp với bộ lọc hiện tại.'
                  }
                />
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-left text-sm">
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
                  {pagedTasks.map(({ task, context }) => {
                    const hasContext = Boolean(
                      context.studentCode ||
                        context.shiftName ||
                        context.roomLab ||
                        context.ticketId ||
                        context.submissionId ||
                        context.jobId,
                    )
                    const isResolved = task.status.toLowerCase() === 'resolved'
                    return (
                      <tr key={task.id} className={eoUi.tableRow}>
                        <td className="max-w-[260px] px-5 py-3.5 align-middle" title={task.id}>
                          <p className="truncate font-semibold text-[#0F2854]">
                            {formatDlqTaskTypeLabel(task.taskType)}
                          </p>
                          {hasContext ? (
                            <div className="mt-1.5 flex flex-wrap gap-1 text-[11px] font-medium">
                              {context.studentCode ? (
                                <span className="rounded-full border border-[#4988C4]/30 bg-[#EEF6FD] px-2 py-0.5 font-mono font-semibold text-[#0F2854]">
                                  MSSV: {context.studentCode}
                                </span>
                              ) : null}
                              {context.shiftName || context.roomLab ? (
                                <span className="rounded-full border border-[#4988C4]/25 bg-[#F4F9FD] px-2 py-0.5 text-[#1E3A5F]">
                                  {[context.shiftName, context.roomLab].filter(Boolean).join(' · ')}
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
                          ) : null}
                        </td>
                        <td
                          className="max-w-[320px] truncate px-5 py-3.5 align-middle text-[#314C70] xl:max-w-[420px]"
                          title={userMessage(
                            task.errorMessage,
                            'Quá trình chấm tự động gặp sự cố kỹ thuật. Vui lòng thử chấm lại hoặc xử lý thủ công.',
                          )}
                        >
                          {userMessage(
                            task.errorMessage,
                            'Quá trình chấm tự động gặp sự cố kỹ thuật. Vui lòng thử chấm lại hoặc xử lý thủ công.',
                          )}
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap text-xs text-[#526D8F] tabular-nums">
                          {formatDate(task.createdAt)}
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <div className="flex flex-col items-start gap-1">
                            <span
                              className={
                                isResolved
                                  ? eoUi.pillSuccess
                                  : task.status.toLowerCase() === 'abandoned'
                                    ? eoUi.pillNeutral
                                    : eoUi.pillDanger
                              }
                            >
                              {formatDlqStatusLabel(task.status)}
                            </span>
                            <span className="text-[11px] font-medium text-[#526D8F] tabular-nums">
                              Đã thử {task.retryCount} lần
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 align-middle whitespace-nowrap">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs whitespace-nowrap')}
                              onClick={() => void replay(task)}
                              disabled={isAnyTaskBusy || isResolved}
                            >
                              <RotateCcw className="size-3.5" /> Chấm lại
                            </button>
                            <button
                              type="button"
                              className={cn(eoUi.btnPrimary, 'h-9 px-3 text-xs whitespace-nowrap')}
                              onClick={() => openResolveDialog(task)}
                              disabled={isAnyTaskBusy || isResolved}
                            >
                              <CheckCircle2 className="size-3.5" /> Xử lý
                            </button>
                          </div>
                        </td>
                      </tr>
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
            <label htmlFor="eo-dlq-resolve-notes" className={fieldLabelClass(Boolean(resolveNotesError))}>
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
    </div>
  )
}
