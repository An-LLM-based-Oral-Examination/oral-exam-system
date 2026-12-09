import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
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

const DLQ_PAGE_SIZE = 20

interface DlqPayloadContext {
  studentCode: string | null
  ticketId: string | null
  submissionId: string | null
  jobId: string | null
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

function extractDlqContext(payloadJson: string): DlqPayloadContext {
  const empty: DlqPayloadContext = {
    studentCode: null,
    ticketId: null,
    submissionId: null,
    jobId: null,
  }
  if (!payloadJson || !payloadJson.trim()) return empty
  try {
    const parsed: unknown = JSON.parse(payloadJson)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty
    const record = parsed as Record<string, unknown>
    return {
      studentCode: readSafeStringField(record, 'studentCode', 'StudentCode'),
      ticketId: readSafeStringField(record, 'ticketId', 'TicketId'),
      submissionId: readSafeStringField(record, 'submissionId', 'SubmissionId'),
      jobId: readSafeStringField(record, 'jobId', 'JobId'),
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
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('vi-VN')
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
        context: extractDlqContext(task.payloadJson),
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
    () => (resolvingTask ? extractDlqContext(resolvingTask.payloadJson) : null),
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
      <header className={eoUi.cardPadded}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] text-white shadow-[0_6px_16px_-4px_rgba(28,77,141,0.42)]">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-semibold tracking-[0.12em] text-[#1C4D8D] uppercase">
                Cổng Khảo thí
              </p>
              <h2 className="mt-0.5 text-lg font-bold tracking-[-0.015em] text-[#0F2854]">
                Bài chấm cần xử lý
              </h2>
              <p className="mt-0.5 text-xs text-[#526D8F]">
                Chấm lại hoặc xác nhận các bài thi chính thức gặp lỗi chấm tự động.
              </p>
            </div>
          </div>
          <span className={cn(eoUi.pillSuccess, 'px-3 py-1.5')}>
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Bảo toàn dữ liệu bài thi
          </span>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-2xl border border-rose-500/30 bg-[#FDF0F2] px-4 py-3 text-sm font-medium text-[#B8344B]"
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
        <div
          className={cn(
            eoUi.cardHeader,
            'flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between',
          )}
        >
          <div>
            <h3 className={eoUi.cardTitle}>Danh sách bài chấm cần xử lý</h3>
            <p className={eoUi.cardHint}>
              Chỉ hiển thị các bài thuộc kỳ thi chính thức do Khảo thí phụ trách ({totalFilteredCount}
              /{tasks.length} mục).
            </p>
          </div>
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto">
            <label className="relative block min-w-0 flex-1 sm:w-64 sm:flex-initial">
              <span className="sr-only">Tìm kiếm theo MSSV, mã vé, mã bài nộp hoặc lỗi</span>
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#526D8F]"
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
            <button
              type="button"
              className={cn(eoUi.btnOutline, 'shrink-0')}
              onClick={() => void load()}
              disabled={loading || isAnyTaskBusy}
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} /> Làm mới
            </button>
          </div>
        </div>
        <div className="border-b border-[#4988C4]/18 bg-[#F7FBFF]/75 px-5 py-3">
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
                dotClass: 'bg-slate-400',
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
          <div className="p-8 text-center text-sm font-medium text-[#526D8F]">
            Đang tải danh sách bài chấm…
          </div>
        ) : error ? null : totalFilteredCount === 0 ? (
          <div className="p-6">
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
              <table className="w-full text-left text-sm">
                <thead className={eoUi.tableHead}>
                  <tr>
                    <th className="px-4 py-3">Bài chấm &amp; Ngữ cảnh</th>
                    <th className="px-4 py-3">Nội dung sự cố</th>
                    <th className="px-4 py-3 whitespace-nowrap">Thời điểm</th>
                    <th className="px-4 py-3 whitespace-nowrap">Trạng thái</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Thao tác</th>
                  </tr>
                </thead>
                <tbody className={eoUi.tableBody}>
                  {pagedTasks.map(({ task, context }) => {
                    const hasContext = Boolean(
                      context.studentCode ||
                        context.ticketId ||
                        context.submissionId ||
                        context.jobId,
                    )
                    const isResolved = task.status.toLowerCase() === 'resolved'
                    return (
                      <tr key={task.id} className={eoUi.tableRow}>
                        <td className="max-w-[230px] px-4 py-3.5 align-top" title={task.id}>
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
                          className="max-w-[230px] truncate px-4 py-3.5 text-[#314C70]"
                          title={task.errorMessage}
                        >
                          {task.errorMessage}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap text-xs text-[#526D8F] tabular-nums">
                          {formatDate(task.createdAt)}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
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
                        <td className="px-4 py-3.5 whitespace-nowrap">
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
              <div className="flex flex-col gap-2 border-t border-[#4988C4]/18 bg-[#F5F9FE] sm:flex-row sm:items-center sm:justify-between">
                <p className="px-5 pt-3 text-xs font-medium text-[#314C70] sm:py-3">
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
                {resolvingTask.errorMessage}
              </p>
            </div>
            <label htmlFor="eo-dlq-resolve-notes" className={fieldLabelClass(Boolean(resolveNotesError))}>
              Ghi chú xử lý *
              <textarea
                id="eo-dlq-resolve-notes"
                className={cn(
                  eoUi.inputField,
                  'mt-1.5 min-h-24 py-2.5',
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
