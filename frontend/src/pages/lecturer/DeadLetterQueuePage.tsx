import { formatViDateTime } from '@/lib/formatViDateTime'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  LoaderCircle,
  RotateCcw,
} from 'lucide-react'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { BannerFact, PageBanner, SectionHeader } from '@/design/ui'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { userMessage } from '@/lib/userMessage'
import { extractProblemDetails, type NormalizedProblem } from '@/lib/problemDetails'
import { useAuth } from '@/hooks/useAuth'
import { dlqFlowsFor } from '@/lib/task09Permissions'
import { canonicalRole } from '@/routes/routeAccess'
import { useUrlQueryState } from '@/hooks/useUrlQueryState'
import { AdminPageHeader } from '@/pages/admin/components/AdminPageHeader'
import { AdminStateBanner } from '@/pages/admin/components/AdminStateBanner'
import { adminUi } from '@/pages/admin/components/adminUi'

const STATUS_OPTIONS: FilterDropMenuOption[] = [
  { value: 'pending', label: 'Chờ xử lý' },
  { value: 'resolved', label: 'Đã xử lý' },
  { value: 'abandoned', label: 'Đã hủy' },
  { value: 'all', label: 'Tất cả trạng thái' },
]

const STATUS_DISPLAY_LABELS: Record<string, string> = {
  pending: 'Chờ xử lý',
  resolved: 'Đã xử lý',
  abandoned: 'Đã hủy',
}

const ADMIN_ALLOWED_TASK_FLOWS = new Set(['PRACTICE', 'MOCK_EXAM', 'IN_CLASS_EXAM'])

const FLOW_LABELS: Record<string, string> = {
  ALL: 'Tất cả luồng được phép',
  PRACTICE: 'Luyện tập',
  MOCK_EXAM: 'Thi thử',
  IN_CLASS_EXAM: 'Kiểm tra trên lớp',
  OFFICIAL_EXAM: 'Thi chính thức',
}

const OFFICIAL_EXAM_TASK_TYPE_KEYS = new Set([
  'OFFICIALEXAMGRADING',
  'OFFICIALGRADING',
])

const TASK_TYPE_LABELS: Record<string, string> = {
  PRACTICEGRADING: 'Chấm bài luyện tập',
  MOCKEXAMGRADING: 'Chấm bài thi thử',
  MOCKGRADING: 'Chấm bài thi thử',
  INCLASSGRADING: 'Chấm kiểm tra trên lớp',
  INCLASSEXAMGRADING: 'Chấm kiểm tra trên lớp',
  OFFICIALEXAMGRADING: 'Chấm bài thi chính thức',
  OFFICIALGRADING: 'Chấm bài thi chính thức',
  STTTRANSCRIPTION: 'Chuyển giọng nói thành văn bản',
  WHISPERSTT: 'Chuyển giọng nói thành văn bản',
  AUDIOTRANSCRIPTION: 'Chuyển giọng nói thành văn bản',
  STT: 'Chuyển giọng nói thành văn bản',
  GRADING: 'Chấm bài tự động',
  AIGRADING: 'Chấm bài tự động',
}

function normalizeTaskTypeKey(taskType?: string | null): string {
  return (taskType ?? '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '')
}

function isOfficialExamTaskType(taskType?: string | null): boolean {
  return OFFICIAL_EXAM_TASK_TYPE_KEYS.has(normalizeTaskTypeKey(taskType))
}

function getStatusLabel(status: string): string {
  return STATUS_DISPLAY_LABELS[status.trim().toLowerCase()] ?? status
}

function getFlowLabel(flowType?: string | null): string {
  if (!flowType) return 'Chưa phân luồng'
  return FLOW_LABELS[flowType.trim().toUpperCase()] ?? 'Chưa phân luồng'
}

function getTaskTypeLabel(taskType?: string | null): string {
  const normalized = normalizeTaskTypeKey(taskType)
  if (!normalized) return 'Tác vụ xử lý tự động'
  return TASK_TYPE_LABELS[normalized] ?? 'Tác vụ xử lý tự động'
}

function formatDate(value: string): string {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : formatViDateTime(parsed)
}

export function DeadLetterQueuePage() {
  const { user } = useAuth()
  const role = user?.role
  const normalizedRole = canonicalRole(role)
  const allowedFlows = useMemo(() => dlqFlowsFor(role), [role])
  const canView = allowedFlows.length > 0
  const isAdmin = normalizedRole === 'Admin'
  const isExaminationOfficer = normalizedRole === 'ExaminationOfficer'

  const defaultFlow = allowedFlows[0] ?? ''
  const { searchParams, setParams } = useUrlQueryState({
    status: 'pending',
    flow: defaultFlow,
  })

  const rawStatus = searchParams.get('status')
  const status =
    rawStatus === null
      ? 'pending'
      : rawStatus === ''
        ? 'all'
        : STATUS_OPTIONS.some((item) => item.value === rawStatus)
          ? rawStatus
          : 'pending'

  const rawFlow = searchParams.get('flow') ?? ''
  const flowType = allowedFlows.includes(rawFlow) ? rawFlow : defaultFlow

  const [tasks, setTasks] = useState<DeadLetterQueueTask[]>([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState('')
  const [problem, setProblem] = useState<NormalizedProblem | null>(null)
  const [notice, setNotice] = useState('')
  const [resolvingTask, setResolvingTask] = useState<DeadLetterQueueTask | null>(null)
  const [resolutionNotes, setResolutionNotes] = useState('')
  const [resolveNotesError, setResolveNotesError] = useState('')
  const [resolveProblem, setResolveProblem] = useState<NormalizedProblem | null>(null)
  const requestIdRef = useRef(0)
  const actionPendingRef = useRef(false)

  const flowOptions: FilterDropMenuOption[] = useMemo(
    () =>
      allowedFlows
        .filter((flow) => Object.prototype.hasOwnProperty.call(FLOW_LABELS, flow))
        .map((flow) => ({
          value: flow,
          label: FLOW_LABELS[flow],
        })),
    [allowedFlows],
  )

  const load = useCallback(async () => {
    if (allowedFlows.length === 0) {
      setLoading(false)
      return
    }
    const requestId = ++requestIdRef.current
    setLoading(true)
    setProblem(null)
    const effectiveStatus = status === 'all' ? undefined : status
    try {
      const result = isAdmin
        ? await deadLetterQueueService.listForAdmin(effectiveStatus, flowType)
        : isExaminationOfficer
          ? await deadLetterQueueService.listForExaminationOfficer(effectiveStatus)
          : await deadLetterQueueService.list(effectiveStatus, flowType)
      if (requestId !== requestIdRef.current) return
      const scopedResult = isAdmin
        ? result.filter(
            (task) =>
              !isOfficialExamTaskType(task.taskType) &&
              (!task.flowType || ADMIN_ALLOWED_TASK_FLOWS.has(task.flowType.trim().toUpperCase())),
          )
        : result
      setTasks(scopedResult)
    } catch (requestError) {
      if (requestId !== requestIdRef.current) return
      const parsed = extractProblemDetails(
        requestError,
        'Không thể tải danh sách bài chấm cần xử lý. Vui lòng thử lại.',
      )
      setProblem(parsed)
    } finally {
      if (requestId === requestIdRef.current) {
        setLoading(false)
      }
    }
  }, [allowedFlows.length, flowType, isAdmin, isExaminationOfficer, status])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      requestIdRef.current += 1
    }
  }, [load])

  const canActOnTask = (task: DeadLetterQueueTask) =>
    canView &&
    (!isAdmin || !isOfficialExamTaskType(task.taskType)) &&
    (!task.flowType || allowedFlows.includes(task.flowType.trim().toUpperCase()))

  const replay = async (task: DeadLetterQueueTask) => {
    if (busyId || actionPendingRef.current || !canActOnTask(task)) return
    actionPendingRef.current = true
    setBusyId(task.id)
    setProblem(null)
    setNotice('')
    try {
      const result = isAdmin
        ? await deadLetterQueueService.replayForAdmin(task.id)
        : isExaminationOfficer
          ? await deadLetterQueueService.replayForExaminationOfficer(task.id)
          : await deadLetterQueueService.replay(task.id)
      const msg = userMessage(result.message, 'Đã gửi yêu cầu chấm lại bài nộp.')
      setNotice(msg)
      await load()
    } catch (requestError) {
      const parsed = extractProblemDetails(
        requestError,
        'Không thể gửi yêu cầu chấm lại bài nộp. Vui lòng thử lại.',
      )
      setProblem(parsed)
    } finally {
      actionPendingRef.current = false
      setBusyId('')
    }
  }

  const handleConfirmResolve = async (event: FormEvent) => {
    event.preventDefault()
    if (busyId || actionPendingRef.current || !resolvingTask || !canActOnTask(resolvingTask)) {
      return
    }
    const trimmedNotes = resolutionNotes.trim()
    if (trimmedNotes.length < 5) {
      setResolveNotesError('Ghi chú xử lý sự cố là bắt buộc và phải có tối thiểu 5 ký tự.')
      return
    }
    actionPendingRef.current = true
    setBusyId(resolvingTask.id)
    setResolveNotesError('')
    setResolveProblem(null)
    setNotice('')
    try {
      const result = isAdmin
        ? await deadLetterQueueService.resolveForAdmin(resolvingTask.id, trimmedNotes)
        : isExaminationOfficer
          ? await deadLetterQueueService.resolveForExaminationOfficer(resolvingTask.id, trimmedNotes)
          : await deadLetterQueueService.resolve(resolvingTask.id, trimmedNotes)
      const msg = userMessage(result.message, 'Đã đánh dấu hoàn tất xử lý bài chấm.')
      setNotice(msg)
      setResolvingTask(null)
      setResolutionNotes('')
      setResolveNotesError('')
      setResolveProblem(null)
      await load()
    } catch (requestError) {
      const parsed = extractProblemDetails(
        requestError,
        'Không thể xác nhận xử lý bài chấm. Vui lòng thử lại.',
      )
      setResolveProblem(parsed)
    } finally {
      actionPendingRef.current = false
      setBusyId('')
    }
  }

  if (!canView) {
    return (
      <div className={ds.page}>
        <AdminStateBanner errorMessage="Vai trò hiện tại không có quyền truy cập mục bài chấm cần xử lý." />
      </div>
    )
  }

  return (
    <div className={ds.page}>
      {isAdmin ? (
        <AdminPageHeader
          icon={ClipboardList}
          title="Bài chấm cần xử lý lại"
          count={tasks.length}
          description="Chấm lại hoặc đóng các bài nộp lỗi ở Luyện tập, Thi thử và Kiểm tra trên lớp."
          actions={<RefreshButton onClick={() => void load()} busy={loading} />}
        />
      ) : (
        <PageBanner
          compact
          variant="default"
          icon={ClipboardList}
          eyebrow="Cổng Khảo thí · Thi chính thức"
          title="Bài chấm cần xử lý lại"
          description="Chấm lại hoặc xác nhận xử lý các bài thi chính thức gặp sự cố chấm điểm."
          extras={
            <>
              <BannerFact icon={RotateCcw} tone="green" surface="banner">
                Hỗ trợ chấm lại
              </BannerFact>
              <BannerFact icon={CheckCircle2} tone="violet" surface="banner">
                Bảo toàn dữ liệu bài thi
              </BannerFact>
            </>
          }
        />
      )}

      <AdminStateBanner
        problem={problem}
        statusMessage={notice}
        onRetry={problem ? () => void load() : undefined}
        onDismiss={() => {
          setProblem(null)
          setNotice('')
        }}
      />

      <section
        className={
          isAdmin
            ? adminUi.card
            : 'overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_1px_3px_rgba(15,40,84,0.06)]'
        }
      >
        {isAdmin ? (
          <div className={cn(adminUi.toolbar, 'sm:justify-between')}>
            <div className="flex flex-wrap items-center gap-2">
              <FilterDropMenu
                label="Luồng nghiệp vụ"
                value={flowType}
                options={flowOptions}
                onChange={(nextFlow) => setParams({ flow: nextFlow })}
                className="w-60 max-w-full shrink-0"
                menuMinWidth={240}
                wrapOptions
                buttonClassName={adminUi.filterButton}
              />
              <FilterDropMenu
                label="Trạng thái"
                value={status}
                options={STATUS_OPTIONS}
                onChange={(nextStatus) => {
                  setParams({ status: nextStatus || 'all' })
                }}
                className={ds.filterStatus}
                menuMinWidth={200}
                wrapOptions
                buttonClassName={adminUi.filterButton}
              />
            </div>
            <span className="text-xs font-semibold text-[#1E3A5F] tabular-nums">
              {loading ? 'Đang tải…' : `${tasks.length} bài`}
            </span>
          </div>
        ) : (
          <SectionHeader
            variant="default"
            icon={AlertTriangle}
            title="Danh sách bài chấm cần xử lý"
            hint="Phạm vi quản lý: Kỳ thi chính thức"
            action={
              <div className="flex flex-wrap items-center gap-2">
                <FilterDropMenu
                  label="Luồng nghiệp vụ"
                  value={flowType}
                  options={flowOptions}
                  onChange={(nextFlow) => setParams({ flow: nextFlow })}
                  className="w-60 max-w-full shrink-0"
                  buttonClassName="min-h-11 rounded-xl border-[#4988C4] font-medium text-[#0F2854]"
                />
                <FilterDropMenu
                  label="Trạng thái"
                  value={status}
                  options={STATUS_OPTIONS}
                  onChange={(nextStatus) => {
                    setParams({ status: nextStatus || 'all' })
                  }}
                  className={ds.filterStatus}
                  buttonClassName="min-h-11 rounded-xl border-[#4988C4] font-medium text-[#0F2854]"
                />
                <RefreshButton onClick={() => void load()} busy={loading} />
              </div>
            }
          />
        )}

        {loading ? (
          <LoadingState label="Đang tải danh sách bài chấm cần xử lý…" className="min-h-48" />
        ) : problem && tasks.length === 0 ? null : tasks.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={CheckCircle2}
              title="Không có bài chấm nào cần xử lý"
              description="Hiện không tìm thấy bài chấm gặp sự cố theo bộ lọc luồng và trạng thái đang chọn."
              action={
                status !== 'pending' || flowType !== defaultFlow ? (
                  <button
                    type="button"
                    onClick={() => setParams({ status: 'pending', flow: defaultFlow })}
                    className={adminUi.btnSecondary}
                  >
                    Đặt lại bộ lọc mặc định
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <div
            key={isAdmin ? `${status}-${flowType}` : undefined}
            className={isAdmin ? 'divide-y divide-[#B5D0EA]' : ds.rowList}
          >
            {tasks.map((task) => {
              const normalizedStatus = task.status.trim().toLowerCase()
              const isActionAllowed =
                !busyId &&
                (normalizedStatus === 'pending' || normalizedStatus === 'abandoned') &&
                canActOnTask(task)
              const isTaskBusy = busyId === task.id
              return (
                <article
                  key={task.id}
                  className={cn(
                    'grid gap-4 p-4 transition-colors duration-150 hover:bg-[#EDF5FD]/70 sm:p-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center',
                    isAdmin &&
                      (normalizedStatus === 'abandoned'
                        ? 'bg-rose-50/35'
                        : normalizedStatus === 'pending'
                          ? 'bg-amber-50/25'
                          : ''),
                  )}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          normalizedStatus === 'resolved'
                            ? adminUi.badgeSuccess
                            : normalizedStatus === 'abandoned'
                              ? adminUi.badgeDanger
                              : adminUi.badgeWarning
                        }
                      >
                        {getStatusLabel(task.status)}
                      </span>
                      {task.flowType ? (
                        <span className={adminUi.badgeInfo}>{getFlowLabel(task.flowType)}</span>
                      ) : null}
                      <span className="text-xs font-bold text-[#0F2854]">
                        {getTaskTypeLabel(task.taskType)}
                      </span>
                      <span className="text-xs font-semibold text-[#2B476B] tabular-nums">
                        Thử lại: {task.retryCount} lần
                      </span>
                    </div>
                    <p className="mt-2 text-sm font-semibold break-words text-[#0F2854]">
                      {userMessage(
                        task.errorMessage,
                        'Quá trình chấm tự động gặp sự cố kỹ thuật. Vui lòng thử chấm lại hoặc xử lý thủ công.',
                      )}
                    </p>
                    <p className="mt-1 text-xs font-medium text-[#2B476B] tabular-nums">
                      Ghi nhận: {formatDate(task.createdAt)}
                      {task.resolvedAt ? ` · Xử lý: ${formatDate(task.resolvedAt)}` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!isActionAllowed}
                      onClick={() => void replay(task)}
                      className={cn(adminUi.btnPrimary, 'disabled:cursor-not-allowed')}
                    >
                      {isTaskBusy ? (
                        <LoaderCircle
                          className="size-4 animate-spin motion-reduce:animate-none"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      ) : (
                        <RotateCcw className="size-4" strokeWidth={2} aria-hidden="true" />
                      )}
                      {isTaskBusy ? 'Đang chấm lại…' : 'Chấm lại'}
                    </button>
                    <button
                      type="button"
                      disabled={!isActionAllowed}
                      onClick={() => {
                        if (busyId || actionPendingRef.current) return
                        setResolvingTask(task)
                        setResolutionNotes('')
                        setResolveNotesError('')
                        setResolveProblem(null)
                      }}
                      className={cn(adminUi.btnMobileSuccess, 'disabled:cursor-not-allowed')}
                    >
                      <CheckCircle2 className="size-4" strokeWidth={1.85} aria-hidden="true" />
                      Đánh dấu đã xử lý
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <FormDialog
        open={Boolean(resolvingTask)}
        onClose={() => {
          if (!busyId && !actionPendingRef.current) {
            setResolvingTask(null)
            setResolveProblem(null)
          }
        }}
        busy={Boolean(busyId)}
        variant={isAdmin ? 'calm' : 'default'}
        icon={CheckCircle2}
        eyebrow="Xác nhận xử lý sự cố"
        title="Đánh dấu đã xử lý bài chấm"
        size="sm"
        footer={
          <SubmitDialogFooter
            form="dlq-resolve-form"
            onCancel={() => {
              if (busyId || actionPendingRef.current) return
              setResolvingTask(null)
              setResolveProblem(null)
            }}
            label="Xác nhận đã xử lý"
            busyLabel="Đang lưu…"
            busy={Boolean(busyId)}
            icon={CheckCircle2}
            variant={isAdmin ? 'calm' : 'default'}
          />
        }
      >
        {resolvingTask ? (
          <form
            id="dlq-resolve-form"
            noValidate
            onSubmit={handleConfirmResolve}
            className="space-y-3"
          >
            {resolveProblem ? (
              <AdminStateBanner
                problem={resolveProblem}
                onDismiss={() => setResolveProblem(null)}
              />
            ) : null}

            <div className={cn(adminUi.subCard, 'text-xs text-[#1E3A5F]')}>
              <p>
                Luồng:{' '}
                <strong className="font-semibold text-[#0F2854]">
                  {getFlowLabel(resolvingTask.flowType)}
                </strong>{' '}
                · Loại:{' '}
                <strong className="font-semibold text-[#1C4D8D]">
                  {getTaskTypeLabel(resolvingTask.taskType)}
                </strong>
              </p>
              <p className="mt-1.5 break-words [overflow-wrap:anywhere] text-[#0F2854]">
                {userMessage(
                  resolvingTask.errorMessage,
                  'Quá trình chấm tự động gặp sự cố kỹ thuật. Vui lòng thử chấm lại hoặc xử lý thủ công.',
                )}
              </p>
            </div>

            <div>
              <label htmlFor="dlqResolutionNotes" className={adminUi.label}>
                Ghi chú xử lý sự cố <span className="text-[#b33d52]">*</span>
              </label>
              <textarea
                id="dlqResolutionNotes"
                value={resolutionNotes}
                aria-invalid={Boolean(resolveNotesError)}
                onChange={(event) => {
                  setResolutionNotes(event.target.value)
                  if (resolveNotesError && event.target.value.trim().length >= 5) {
                    setResolveNotesError('')
                  }
                }}
                placeholder="Nhập nguyên nhân hoặc hướng xử lý thủ công (tối thiểu 5 ký tự)…"
                className={cn(adminUi.textarea, 'min-h-24')}
              />
              {resolveNotesError ? (
                <p role="alert" className="mt-1.5 text-xs font-medium text-[#b33d52]">
                  {resolveNotesError}
                </p>
              ) : null}
            </div>
          </form>
        ) : null}
      </FormDialog>
    </div>
  )
}
