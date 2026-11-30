import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import { PageBanner } from '@/design/ui'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  formatDlqStatusLabel,
  formatDlqTaskTypeLabel,
} from '@/components/examination-officer/eoFormatters'

function formatDate(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('vi-VN')
}

export function ExaminationOfficerDlqPage() {
  const [tasks, setTasks] = useState<DeadLetterQueueTask[]>([])
  const [status, setStatus] = useState('pending')
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [error, setError] = useState('')
  const [resolvingTask, setResolvingTask] = useState<DeadLetterQueueTask | null>(null)
  const [resolveNotes, setResolveNotes] = useState('')
  const [resolveNotesError, setResolveNotesError] = useState('')
  const [resolveApiError, setResolveApiError] = useState('')
  const loadEpochRef = useRef(0)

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
    } catch (requestError) {
      if (epoch !== loadEpochRef.current) return
      const message = userMessage(requestError, 'Không thể tải danh sách bài chấm cần xử lý.')
      setError(message)
      toast.error(message)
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

  const replay = async (task: DeadLetterQueueTask) => {
    setBusyId(task.id)
    setError('')
    try {
      const result = await deadLetterQueueService.replayForExaminationOfficer(task.id)
      toast.success(userMessage(result.message, 'Đã gửi yêu cầu chấm lại bài thi.'))
      await load()
    } catch (requestError) {
      const message = userMessage(requestError, 'Không thể gửi yêu cầu chấm lại bài thi.')
      setError(message)
      toast.error(message)
    } finally {
      setBusyId('')
    }
  }

  const openResolveDialog = (task: DeadLetterQueueTask) => {
    setResolvingTask(task)
    setResolveNotes('')
    setResolveNotesError('')
    setResolveApiError('')
  }

  const closeResolveDialog = () => {
    if (busyId) return
    setResolvingTask(null)
    setResolveNotes('')
    setResolveNotesError('')
    setResolveApiError('')
  }

  const submitResolve = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!resolvingTask || busyId) return
    const trimmedNotes = resolveNotes.trim()
    if (trimmedNotes.length < 5) {
      setResolveNotesError('Ghi chú xử lý cần ít nhất 5 ký tự.')
      return
    }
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
      toast.error(message)
    } finally {
      setBusyId('')
    }
  }

  return (
    <div className={ds.page}>
      <PageBanner
        icon={AlertTriangle}
        eyebrow="CỔNG KHẢO THÍ"
        title="Bài chấm cần xử lý"
        description="Theo dõi, gửi chấm lại và xác nhận xử lý các bài thi chính thức gặp gián đoạn trong quá trình chấm tự động."
        extras={
          <span className={ds.bannerChip}>
            <ShieldCheck className="size-4" /> Bảo toàn dữ liệu bài thi
          </span>
        }
      />

      {error ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
        >
          <span>{error}</span>
          <button type="button" className={ds.outlineButton} onClick={() => void load()}>
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : null}

      <section className={ds.section}>
        <div
          className={cn(
            ds.sectionHeader,
            'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between',
          )}
        >
          <div>
            <h2 className={ds.sectionTitle}>Danh sách bài chấm cần xử lý</h2>
            <p className={ds.sectionHint}>
              Chỉ hiển thị các bài thuộc kỳ thi chính thức do Khảo thí phụ trách.
            </p>
          </div>
          <div className="flex gap-2">
            <select
              aria-label="Lọc trạng thái bài chấm"
              className={cn(ds.field, ds.filterStatus)}
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="pending">Chờ xử lý</option>
              <option value="resolved">Đã xử lý</option>
              <option value="abandoned">Đã đóng</option>
              <option value="all">Tất cả trạng thái</option>
            </select>
            <button
              type="button"
              className={ds.outlineButton}
              onClick={() => void load()}
              disabled={loading}
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} /> Làm mới
            </button>
          </div>
        </div>
        {loading ? (
          <div className="p-8 text-center text-sm font-semibold text-[#1E3A5F]">
            Đang tải danh sách bài chấm…
          </div>
        ) : tasks.length === 0 ? (
          <div className="p-6">
            <EmptyState
              compact
              icon={CheckCircle2}
              title="Không có bài chấm cần xử lý"
              description="Không có bài thi nào phù hợp với bộ lọc hiện tại."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-[#F4FBFD] text-xs font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">
                <tr>
                  <th className="px-5 py-3">Loại bài chấm</th>
                  <th className="px-5 py-3">Nội dung sự cố</th>
                  <th className="px-5 py-3">Số lần thử</th>
                  <th className="px-5 py-3">Thời điểm</th>
                  <th className="px-5 py-3">Trạng thái</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD8E6]">
                {tasks.map((task) => (
                  <tr key={task.id} className="hover:bg-[#F8FBFD]">
                    <td
                      className="max-w-[210px] truncate px-5 py-3 font-semibold text-[#0F2854]"
                      title={task.id}
                    >
                      {formatDlqTaskTypeLabel(task.taskType)}
                    </td>
                    <td
                      className="max-w-[320px] truncate px-5 py-3 font-medium text-[#1E3A5F]"
                      title={task.errorMessage}
                    >
                      {task.errorMessage}
                    </td>
                    <td className="px-5 py-3 font-semibold text-[#0F2854]">{task.retryCount}</td>
                    <td className="px-5 py-3 whitespace-nowrap font-medium text-[#1E3A5F]">
                      {formatDate(task.createdAt)}
                    </td>
                    <td className="px-5 py-3">
                      <span
                        className={
                          task.status.toLowerCase() === 'resolved'
                            ? ds.successChip
                            : task.status.toLowerCase() === 'abandoned'
                              ? ds.infoChip
                              : ds.dangerChip
                        }
                      >
                        {formatDlqStatusLabel(task.status)}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          className={ds.outlineButton}
                          onClick={() => void replay(task)}
                          disabled={busyId === task.id || task.status.toLowerCase() === 'resolved'}
                        >
                          <RotateCcw className="size-4" /> Chấm lại
                        </button>
                        <button
                          type="button"
                          className={ds.primaryButton}
                          onClick={() => openResolveDialog(task)}
                          disabled={busyId === task.id || task.status.toLowerCase() === 'resolved'}
                        >
                          <CheckCircle2 className="size-4" /> Xử lý
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
        busy={Boolean(busyId)}
        onClose={closeResolveDialog}
        footer={
          <DialogFooter variant="calm">
            <button
              type="button"
              className={ds.outlineButton}
              onClick={closeResolveDialog}
              disabled={Boolean(busyId)}
            >
              Hủy
            </button>
            <button
              type="submit"
              form="eo-dlq-resolve-form"
              className={ds.primaryButton}
              disabled={Boolean(busyId)}
            >
              {busyId ? <LoaderCircle className="size-4 animate-spin" /> : null}
              {busyId ? 'Đang lưu…' : 'Xác nhận đã xử lý'}
            </button>
          </DialogFooter>
        }
      >
        {resolvingTask ? (
          <form id="eo-dlq-resolve-form" noValidate onSubmit={submitResolve} className="grid gap-3">
            {resolveApiError ? (
              <div
                role="alert"
                className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
              >
                {resolveApiError}
              </div>
            ) : null}
            <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3 text-xs text-[#1E3A5F]">
              <p className="font-bold text-[#0F2854]">
                {formatDlqTaskTypeLabel(resolvingTask.taskType)} · Đã thử {resolvingTask.retryCount}{' '}
                lần
              </p>
              <p className="mt-1 break-words [overflow-wrap:anywhere]">
                {resolvingTask.errorMessage}
              </p>
            </div>
            <label htmlFor="eo-dlq-resolve-notes" className={fieldLabelClass(Boolean(resolveNotesError))}>
              Ghi chú xử lý *
              <textarea
                id="eo-dlq-resolve-notes"
                className={cn(ds.field, 'mt-1.5 min-h-24 py-2', resolveNotesError && fieldInvalidClass)}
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
