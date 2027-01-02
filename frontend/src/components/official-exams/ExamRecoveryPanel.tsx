import { ErrorState } from '@/components/common/ErrorState'
import { RecoveryCause } from './RecoveryCause'
import { recoveryCauseLabel, signals } from './recoveryCauseLabels'
import { formatViClock, formatViDateTime } from '@/lib/formatViDateTime'
import { markViewed } from '@/services/incidentCenter.service'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { FormDialog } from '@/design/overlays'
import { RefreshCw, ChevronRight, Ellipsis, ShieldAlert } from 'lucide-react'
import { MonitoringEventList } from './room/StudentInspector'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import { Button } from '@/components/common/Button'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  deliveryLabels,
  isDeliveryIncident,
  requiresOfficerReview,
  hasOutstandingRecoveryIncident,
  isRecoveryDeviceTransferBlocked,
  isRecoveryTicketBlockingClose,
} from '@/lib/examRecoveryRules'
import {
  decideIncident,
  readRecovery,
  readRecordingHistory,
  reportInterruption,
  type Decision,
  type RecoveryTicket,
  type RecoveryIncident,
} from '@/services/examRecovery.service'
import type { ProctorSeatItem } from '@/types/proctor.types'

const kinds: Record<string, string> = {
  SESSION_INTERRUPTED: 'Phiên thi gián đoạn',
  ...deliveryLabels,
  STORAGE_ERROR: 'Lỗi lưu trên máy thi',
  VERSION_CONFLICT: 'Xung đột bản nháp',
}
const statuses = {
  FORWARDED: 'Chờ Khảo thí duyệt',
  APPROVED: 'Đã duyệt, chờ sinh viên vào lại',
  DENIED: 'Từ chối, giữ khóa bài',
  RESUMED: 'Đã vào lại',
  OPEN: 'Chờ xử lý',
  LATE_ALLOWED: 'Đã duyệt, chờ máy chủ nhận bài',
  REJECTED: 'Đã từ chối',
  UPLOAD_REJECTED: 'Gửi không thành công, cần duyệt lại',
  RESOLVED: 'Đã xử lý',
}
const actions = {
  FORWARD: 'Chuyển Khảo thí',
  APPROVE_RESUME: 'Cho thi tiếp',
  DENY_RESUME: 'Từ chối và giữ khóa',
  ALLOW_LATE: 'Cho phép gửi bản đã khóa',
  REJECT: 'Từ chối',
  RESOLVE: 'Đánh dấu đã xử lý',
}
const formatTime = (value: string) => formatViDateTime(new Date(value))

function RecordingHistory({ shiftId, ticketId }: { shiftId: string; ticketId: string }) {
  const [open, setOpen] = useState(false)
  const [history, setHistory] = useState<Awaited<ReturnType<typeof readRecordingHistory>>>()
  const [failed, setFailed] = useState(false)
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])

  async function load() {
    const controller = new AbortController()
    pending.current?.abort()
    pending.current = controller
    setOpen(true)
    setFailed(false)
    setHistory(undefined)
    try {
      const data = await readRecordingHistory(shiftId, ticketId, controller.signal)
      if (!controller.signal.aborted) setHistory(data)
    } catch {
      if (!controller.signal.aborted) setFailed(true)
    }
  }

  return (
    <div className="text-xs">
      <div className="flex items-center gap-3">
        <button
          type="button"
          className="cursor-pointer font-semibold text-blue-800"
          aria-expanded={open}
          onClick={() => {
            if (!open) return void load()
            pending.current?.abort()
            setOpen(false)
          }}
        >
          <ChevronRight aria-hidden="true" className={open ? 'mr-1 inline size-4 rotate-90' : 'mr-1 inline size-4'} />Lịch sử ghi âm
        </button>
        {open && !failed && history && (
          <button type="button" className="cursor-pointer text-blue-800 underline" onClick={load}>
            Cập nhật lịch sử
          </button>
        )}
      </div>
      {open && (
        <div className="exam-enter mt-1 rounded-md bg-slate-50 px-2 py-1">
          {failed ? (
            <ErrorState compact title="Không tải được lịch sử ghi âm." onRetry={load} />
          ) : !history ? (
            <p role="status">Đang tải lịch sử…</p>
          ) : !history.length ? (
            <p>Chưa có nhật ký ghi âm cho vé này.</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {history.map((entry) => (
                <li key={entry.submissionId + ':' + entry.acceptedAtUtc} className="space-y-1 py-2">
                  <strong>
                    Câu {entry.questionOrder}
                    {entry.itemOrder != null && ' · Ý ' + entry.itemOrder}
                    {entry.followUpIndex > 0 && ' · Câu phụ ' + entry.followUpIndex}
                  </strong>
                  {' · ' +
                    (entry.finalized ? 'Đã chốt' : 'Đang chọn') +
                    ' lượt ' +
                    entry.selectedTakeNumber +
                    '/' +
                    entry.recordingCount}
                  {entry.legacy && ' · Dữ liệu cũ'}
                  <p>Máy chủ nhận {formatTime(entry.acceptedAtUtc)}</p>
                  {entry.takes.length > 0 && (
                    <p className="text-slate-600">
                      Giờ do máy thi báo —{' '}
                      {entry.takes
                        .map(
                          (take) =>
                            'Lượt ' +
                            take.number +
                            ' (' +
                            (take.clientRecordedAtUtc
                              ? formatTime(take.clientRecordedAtUtc)
                              : 'không có giờ') +
                            ')',
                        )
                        .join(' · ')}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function formatStudentIdentifier(
  studentCode: string | null | undefined,
  studentId: string,
): string {
  if (studentCode && studentCode.trim()) return studentCode
  if (studentId && !UUID_PATTERN.test(studentId.trim())) return studentId
  return 'Thí sinh'
}
function formatHistoryActor(action: string): string {
  switch (action) {
    case 'RESUME':
      return 'Sinh viên'
    case 'FORWARD':
      return 'Giám thị'
    case 'APPROVE_RESUME':
    case 'DENY_RESUME':
    case 'REJECT':
    case 'ALLOW_LATE':
    case 'RESOLVE':
      return 'Cán bộ Khảo thí'
    default:
      return 'Hệ thống'
  }
}
function syncOnly(row: RecoveryTicket) {
  return row.resumeState === 'SYNC_ONLY' || row.resumeState === 'SEALED_SYNC'
}
const outstanding = hasOutstandingRecoveryIncident
const receiptStatuses = new Set(['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'])
function received(row: RecoveryTicket) {
  return !outstanding(row) && row.pendingCount === 0 && receiptStatuses.has(row.status)
}

// Kiosk normally reports every 15 seconds. Three missed reports need attention.
function stale(row: RecoveryTicket) {
  return (
    (!row.resumeState || row.resumeState === 'ACTIVE') &&
    row.status === 'IN_PROGRESS' &&
    row.lastSyncAt !== null &&
    Date.now() - Date.parse(row.lastSyncAt) > 45000
  )
}

function delivery(row: RecoveryTicket) {
  if (row.hasUnverifiedIncidents) return 'Chờ Giám thị xác minh'
  if (row.resumeState === 'BLOCKED') return 'Đã từ chối vào lại'
  if (row.resumeState === 'RESUME_READY') return 'Chờ sinh viên vào lại'
  if (row.resumeState === 'HOLD')
    return row.incidents.some((i) => i.status === 'FORWARDED')
      ? 'Chờ Khảo thí duyệt'
      : 'Chờ Giám thị xác minh'
  if (received(row)) return 'Đã nộp bài'
  if (stale(row)) return 'Mất cập nhật'
  if (row.pendingCount) return 'Chờ đồng bộ ' + row.pendingCount + ' mục'
  if (outstanding(row)) return 'Chờ đối soát'
  if (syncOnly(row)) return 'Chỉ đồng bộ bài đã khóa'
  if (row.status === 'LOCKED') return 'Đã khóa'
  if (row.status === 'IN_PROGRESS') return 'Chưa nộp xong'
  return 'Chưa nhận bài'
}

function IncidentHistory({
  item,
  officer,
  notifyViewed = false,
  displayedReport,
  displayedDecision,
  separateLog = false,
}: {
  item: RecoveryIncident
  officer: boolean
  notifyViewed?: boolean
  displayedReport?: RecoveryIncident['history'][number]
  displayedDecision?: RecoveryIncident['history'][number]
  separateLog?: boolean
}) {
  useEffect(() => {
    if (
      !notifyViewed ||
      !officer ||
      !['FORWARDED', 'OPEN', 'UPLOAD_REJECTED'].includes(item.status) ||
      ((item.kind === 'SESSION_INTERRUPTED' || isDeliveryIncident(item.kind)) &&
        item.status === 'OPEN')
    )
      return
    void markViewed(item.id).catch(() => toast.error('Chưa cập nhật được trạng thái đã xem.'))
  }, [notifyViewed, officer, item.id, item.kind, item.status])

  return (
    <details className="text-xs break-words">
      <summary className="cursor-pointer font-semibold text-blue-800">Lịch sử xử lý</summary>
      {item.history.length === 0 ? (
        <p className="mt-2 text-slate-600">Chưa có lịch sử xử lý.</p>
      ) : (
        <ol className="mt-2 divide-y divide-slate-100">
          {item.history.map((event, index) => (
            <li key={index} className="grid gap-x-4 gap-y-1 py-2 sm:grid-cols-[auto_1fr]">
              <time className="text-slate-600 tabular-nums" dateTime={event.at}>
                {separateLog || new Date(event.at).toDateString() === new Date(item.detectedAt).toDateString()
                  ? formatViClock(event.at)
                  : formatTime(event.at)}
              </time>
              <div>
                <p className="font-medium">{historyAction(item.history, index)}</p>
                {event !== displayedReport && event !== displayedDecision && event.reason && (
                  <p className="mt-1 whitespace-pre-line text-slate-600">{event.reason}</p>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </details>
  )
}

function historyAction(history: RecoveryIncident['history'], index: number) {
  const { action } = history[index]
  if (action === 'POST_SHIFT_AUTO_ALLOWED') return 'Đã áp dụng quyền gửi bổ sung cho bản đã khóa'
  if (action === 'POST_SHIFT_SEAL_VERIFIED') return 'Đã xác minh bài được khóa trước hạn'
  if (action === 'FORWARD') return 'Giám thị chuyển yêu cầu đến Khảo thí'
  if (action === 'RESUME') return 'Sinh viên vào lại'
  if (action === 'UPLOAD_REJECTED') return 'Máy chủ chưa nhận được bản đã khóa'
  if (action === 'ROOM_INFRASTRUCTURE_CONFIRMED') return 'Khảo thí xác nhận sự cố hạ tầng phòng thi'
  if (
    action === 'DENY_RESUME' &&
    history.slice(0, index).some((h) => h.action === 'APPROVE_RESUME')
  )
    return 'Khảo thí thu hồi quyền thi tiếp'
  if (!Object.hasOwn(actions, action)) return 'Hệ thống cập nhật sự cố'
  const label = actions[action as Decision]
  return formatHistoryActor(action) + ' · ' + label
}

function RecoveryTimes({ ticket, seconds }: { ticket: RecoveryTicket; seconds: number }) {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setTick(performance.now()), 1000)
    return () => window.clearInterval(timer)
  }, [ticket.serverNow])
  const elapsed = Math.max(0, tick - (ticket.receivedAt ?? tick))
  const untilEnd = Date.parse(ticket.shiftEndUtc ?? '') - Date.parse(ticket.serverNow ?? '')
  const available = Math.max(0, Math.floor((untilEnd - elapsed) / 1000))
  const format = (n: number) =>
    String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
  return (
    <dl className="flex divide-x divide-blue-100 rounded-xl bg-sky-50 py-3 text-center text-blue-950">
      <div className="flex-1">
        <dt className="text-xs font-medium">Còn lại khi gián đoạn</dt>
        <dd className="mt-1 text-2xl font-bold tabular-nums">{format(seconds)}</dd>
      </div>
      {available < seconds && (
        <div className="flex-1">
          <dt className="text-xs font-medium">Nếu tiếp tục ngay</dt>
          <dd className="mt-1 text-2xl font-bold tabular-nums">{format(available)}</dd>
        </div>
      )}
    </dl>
  )
}

function DisciplineHold({ requestId, interruptionId }: { requestId: string; interruptionId?: string }) {
  const current = new URLSearchParams(useLocation().search)
  const target = new URLSearchParams({ tab: 'incidents', incident: requestId })
  for (const key of ['shiftId', 'semester']) {
    const value = current.get(key)
    if (value) target.set(key, value)
  }
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 text-sm">
      <Link
        to={'/examination-officer/monitor?' + target.toString()}
        state={{ interruptionId }}
        onClick={() => window.dispatchEvent(new Event('oes:incidents'))}
        className="rounded-xl bg-blue-900 px-3 py-2 font-semibold text-white hover:bg-blue-800"
      >
        Xem đề nghị đình chỉ
      </Link>
    </div>
  )
}

function Incident({
  notifyViewed = false,
  proctor,
  item,
  officer,
  canDenyApproved,
  disabled,
  refresh,
}: {
  notifyViewed?: boolean
  proctor?: Props['proctor']
  item: RecoveryIncident
  officer: boolean
  canDenyApproved: boolean
  disabled: boolean
  refresh: () => void
}) {
  const options: Decision[] = []
  const interrupted = item.kind === 'SESSION_INTERRUPTED'
  const deliveryIssue = isDeliveryIncident(item.kind)
  if (deliveryIssue) {
    if (officer && requiresOfficerReview(item.status))
      options.push(item.kind === 'NO_VALID_RECORDING' ? 'RESOLVE' : 'ALLOW_LATE', 'REJECT')
  } else if (interrupted) {
    if (officer && item.status === 'FORWARDED') options.push('APPROVE_RESUME', 'DENY_RESUME')
    else if (officer && item.status === 'APPROVED' && canDenyApproved) {
      options.push('DENY_RESUME')
    }
  } else if (officer && item.status === 'OPEN') {
    options.push('RESOLVE')
  }
  const report = item.history.find((event) => event.action === 'FORWARD')
  const rejection = officer && deliveryIssue && item.status === 'REJECTED'
    ? [...item.history].reverse().find(e => e.action === 'REJECT')
    : undefined
  return (
    <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 text-sm text-blue-950">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-bold">{kinds[item.kind] ?? 'Sự cố thi'}</h3>
          {!item.history.some(e => e.action === 'POST_SHIFT_SEAL_VERIFIED' && formatTime(e.at) === formatTime(item.detectedAt)) && (
            <p className="mt-1 text-xs text-slate-600">{formatViClock(item.detectedAt)}</p>
          )}
        </div>
        <span
          className={
            'rounded-full px-2.5 py-1 text-xs font-semibold ' +
            (['DENIED', 'REJECTED', 'UPLOAD_REJECTED'].includes(item.status)
              ? 'bg-rose-50 text-rose-800'
              : ['OPEN', 'FORWARDED', 'LATE_ALLOWED'].includes(item.status)
                ? 'bg-amber-50 text-amber-900'
                : 'bg-emerald-50 text-emerald-800')
          }
        >
          {(deliveryIssue || interrupted) && item.status === 'OPEN'
            ? 'Chờ Giám thị xác minh'
            : statuses[item.status]}
        </span>
      </div>
      {deliveryIssue && officer && (
        <div className="space-y-1 text-slate-700">
          {(item.affectedCount ?? 0) > 1 && <p>Số bản bị ảnh hưởng · {item.affectedCount}</p>}
          {requiresOfficerReview(item.status) && (
            <p>
              {item.kind === 'NO_VALID_RECORDING'
                ? 'Không có bản ghi hoàn chỉnh để gửi. Ghi nhận kết quả kiểm tra trước khi đóng sự cố.'
                : 'Chỉ cho phép gửi lại dữ liệu đã khóa. Sinh viên không được sửa bài hoặc làm thêm.'}
            </p>
          )}
          {item.status === 'REJECTED' && (
            <p className="break-words">{rejection?.reason}</p>
          )}
        </div>
      )}
      {(interrupted || deliveryIssue) && report && (
        <div className="rounded-lg bg-sky-50 px-3 py-2.5">
          <p className="text-xs font-semibold text-blue-800">
            Xác minh của Giám thị
            {proctor?.id && report.actorId === proctor.id && proctor.name
              ? ' · ' + proctor.name
              : ''}
          </p>
          <p className="mt-1 break-words whitespace-pre-line">
            {report.reason || 'Không có ghi chú.'}
          </p>
        </div>
      )}
      {interrupted && officer && (item.status === 'FORWARDED' || item.status === 'APPROVED') && (
        <RecoveryCause
          remaining={item.remainingAtInterruptionSeconds}
          cause={item.cause}
          evidenceCode={item.evidenceCode}
        />
      )}
      {item.status === 'DENIED' && <p>Vé đã khóa. Sinh viên không thể vào lại.</p>}
      {interrupted && item.status === 'RESUMED' && item.recoveryMode === 'FREEZE' && (
        <p className="text-xs text-slate-600">Đã đóng băng giờ từ {formatTime(item.detectedAt)} trong giới hạn ca thi.</p>
      )}
      {interrupted && item.status === 'RESUMED' && !item.recoveryMode && item.compensationSeconds != null && (
        <p>
          Đã khôi phục {Math.floor(item.compensationSeconds / 60)} phút{' '}
          {item.compensationSeconds % 60} giây
        </p>
      )}
      <IncidentHistory
        item={item}
        officer={officer}
        notifyViewed={notifyViewed}
        displayedReport={interrupted || deliveryIssue ? report : undefined}
        displayedDecision={rejection}
      />
      {options.length > 0 && interrupted && item.pendingDisciplineId ? (
        <DisciplineHold requestId={item.pendingDisciplineId} interruptionId={item.id} />
      ) : options.length > 0 && (
        <DecisionForm
          key={item.status + ':' + item.affectedCount}
          revoke={interrupted && item.status === 'APPROVED'}
          options={options}
          disabled={disabled}
          refresh={refresh}
          submit={(action, reason) => decideIncident(item.id, action, reason)}
        />
      )}
    </section>
  )
}

export function DeliveryCheck({
  item,
  disabled,
  refresh,
}: {
  item: RecoveryIncident
  disabled: boolean
  refresh: () => void
}) {
  if (!isDeliveryIncident(item.kind) || item.status !== 'OPEN') return null
  return (
    <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
      <h3 className="font-semibold">{deliveryLabels[item.kind]}</h3>
      <p>Đối chiếu sinh viên và số ghế. Kiểm tra máy thi và kết nối mạng tại chỗ.</p>
      <DecisionForm
        options={['FORWARD']}
        disabled={disabled}
        refresh={refresh}
        submit={(_, reason) => decideIncident(item.id, 'FORWARD', reason)}
      />
    </section>
  )
}

function DecisionForm({
  revoke = false,
  options,
  disabled,
  refresh,
  submit,
}: {
  revoke?: boolean
  options: Decision[]
  disabled: boolean
  refresh: () => void
  submit: (action: Decision, reason: string) => Promise<void>
}) {
  const [choice, setChoice] = useState<Decision>()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const optionalNote = choice === 'APPROVE_RESUME'
  const missingReason = !optionalNote && !reason.trim()
  async function save() {
    if (!choice || busy || disabled || missingReason || !options.includes(choice)) return
    setBusy(true)
    setError('')
    try {
      await submit(choice, reason)
      setChoice(undefined)
      setReason('')
      toast.success(
        choice === 'FORWARD' ? 'Đã chuyển yêu cầu đến Khảo thí.' : 'Đã ghi nhận quyết định.',
      )
      refresh()
    } catch (e) {
      setError(
        userMessage(e, 'Không thể xử lý sự cố. Vui lòng kiểm tra quyền và trạng thái hiện tại.'),
      )
    } finally {
      setBusy(false)
    }
  }
  return choice && options.includes(choice) ? (
    <div className="exam-enter space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
      {revoke && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-rose-900"
        >
          <p className="font-semibold">Thu hồi quyền thi tiếp?</p>
          <p className="mt-1">
            Vé thi sẽ bị khóa. Sinh viên sẽ không thể vào lại để tiếp tục làm bài.
          </p>
        </div>
      )}
      {choice === 'REJECT' && (
        <p role="alert" className="font-semibold text-rose-800">
          Sau khi từ chối, sinh viên không thể gửi lại dữ liệu thuộc sự cố này.
        </p>
      )}
      <TextareaField
        label={
          choice === 'FORWARD'
            ? 'Giám thị ghi nhận tại phòng thi'
            : optionalNote
              ? 'Ghi chú (không bắt buộc)'
              : actions[choice] + ' · Lý do sau khi đối chiếu'
        }
        rows={2}
        maxLength={500}
        disabled={busy}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        error={error}
      />
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => {
            setChoice(undefined)
            setReason('')
            setError('')
          }}
        >
          Hủy
        </Button>
        <Button
          variant={choice === 'DENY_RESUME' || choice === 'REJECT' ? 'danger' : 'primary'}
          size="sm"
          type="button"
          disabled={busy || disabled || missingReason}
          onClick={() => void save()}
        >
          {revoke ? 'Xác nhận thu hồi' : 'Xác nhận'}
        </Button>
      </div>
    </div>
  ) : revoke ? (
    <details className="border-t border-slate-100 pt-2">
      <summary className="flex w-fit cursor-pointer items-center gap-2 rounded-lg px-2 py-1 font-semibold text-slate-700 hover:bg-slate-100">
        <Ellipsis className="size-4" />
        Thao tác khác
      </summary>
      <button
        type="button"
        disabled={disabled}
        onClick={() => setChoice('DENY_RESUME')}
        className="mt-1 rounded-lg px-2 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
      >
        Thu hồi quyền thi tiếp
      </button>
    </details>
  ) : (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => (
        <Button
          size="sm"
          variant={option === 'APPROVE_RESUME' || option === 'ALLOW_LATE' ? 'primary' : 'outline'}
          type="button"
          key={option}
          disabled={disabled}
          onClick={() => setChoice(option)}
        >
          {actions[option]}
        </Button>
      ))}
    </div>
  )
}

export type RecoveryBlock = {
  tickets?: Map<string, RecoveryTicket>
  confirmed?: Set<string>
  shiftId: string
  reason: string
  blockedDevices: Set<string> | null
  delivery?: Map<string, string>
  pending?: Set<string>
  attention?: Set<string>
  forwarded?: Map<string, number>
  receivedCount?: number
}

type Props = {
  shiftId: string
  shiftEndTimeUtc?: string | null
  seats: ProctorSeatItem[]
  officer: boolean
  live: boolean
  logs?: ExamAntiCheatLog[]
  proctor?: { id?: string | null; name?: string | null }
  focusIncident?: string
  pendingDisciplineId?: string | null
  roomCaption?: string
  focusTicket?: string
  onCloseIssue?: () => void
  issueMode?: boolean
  snapshotOnly?: boolean
  reloadKey?: number
  onBlock?: (value: RecoveryBlock) => void
  onMutated?: () => Promise<void> | void
}
export function ExamRecoveryPanel({
  shiftId,
  shiftEndTimeUtc,
  seats,
  officer,
  live,
  onBlock,
  onMutated,
  logs = [],
  proctor,
  focusIncident,
  pendingDisciplineId,
  roomCaption,
  focusTicket,
  onCloseIssue,
  issueMode = false,
  snapshotOnly,
  reloadKey,
}: Props) {
  const [selected, setSelected] = useState<string>()
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [rows, setRows] = useState<RecoveryTicket[]>([])
  const [updated, setUpdated] = useState('')
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const request = useRef<AbortController | null>(null)
  const notified = useRef<Set<string> | null>(null)
  const seenUrgentIncidentIdsRef = useRef<Set<string>>(new Set())
  const onMutatedRef = useRef(onMutated)
  // Recheck receipts when the attendance poll sees a submission. A new
  // array with unchanged tickets must not restart the recovery timer.
  const submittedTickets = seats
    .filter((seat) => seat.ticketId && receiptStatuses.has(seat.status?.toUpperCase() ?? ''))
    .map((seat) => seat.ticketId)
    .sort()
    .join(',')
  useEffect(() => {
    onMutatedRef.current = onMutated
  }, [onMutated])
  function refresh(mutated = false) {
    request.current?.abort()
    setRevision((n) => n + 1)
    if (mutated) {
      void onMutatedRef.current?.()
    }
  }
  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    let timer: number | undefined
    async function load(isBackground = false) {
      if (!isBackground) {
        setRefreshing(true)
      }
      try {
        const data = await readRecovery(shiftId, signal)
        if (signal.aborted) return
        if (
          new Set(data.map((row) => row.ticketId)).size !== data.length ||
          data.some(
            (row) => row.lastSyncAt !== null && !Number.isFinite(Date.parse(row.lastSyncAt)),
          )
        ) {
          throw new Error('Invalid recovery report')
        }
        setRows(data.map((row) => ({ ...row, receivedAt: performance.now() })))
        setUpdated(new Date().toLocaleTimeString('vi-VN'))
        setError('')
        const urgentIds = data.flatMap((row) =>
          row.incidents
            .filter((inc) => inc.status === 'OPEN' || requiresOfficerReview(inc.status))
            .map((inc) => inc.id),
        )
        const hasNewUrgent = urgentIds.some((id) => !seenUrgentIncidentIdsRef.current.has(id))
        urgentIds.forEach((id) => seenUrgentIncidentIdsRef.current.add(id))
        if (hasNewUrgent) {
          setOpen(true)
        }
        if (
          !officer &&
          !issueMode &&
          hasNewUrgent &&
          notified.current &&
          data.some((row) =>
            row.incidents.some(
              (i) =>
                isDeliveryIncident(i.kind) && i.status === 'OPEN' && !notified.current?.has(i.id),
            ),
          )
        )
          toast.info('Có sự cố mới cần xác minh tại ghế.')
        const requests = data.flatMap((row) =>
          row.incidents
            .filter((i) => requiresOfficerReview(i.status))
            .map((i) => ({
              ticketId: row.ticketId,
              id: i.id,
              time: Date.parse(i.history.find((e) => e.action === 'FORWARD')?.at ?? i.reportedAt),
            })),
        )
        const seen = notified.current
        if (officer && !issueMode && seen && requests.some((i) => !seen.has(i.id)))
          toast.info('Có yêu cầu mới từ Giám thị.')
        notified.current = new Set(officer ? requests.map((i) => i.id) : urgentIds)
        const count = data.filter((row) =>
          isRecoveryTicketBlockingClose(row, shiftEndTimeUtc),
        ).length
        onBlock?.({
          shiftId,
          ...((snapshotOnly || issueMode) && {
            tickets: new Map(data.map((row) => [row.ticketId, row])),
            confirmed: new Set(data.filter(received).map((row) => row.ticketId)),
          }),
          pending: new Set(data.filter((r) => r.pendingCount > 0).map((r) => r.ticketId)),
          attention: new Set(data.filter((r) => outstanding(r) || stale(r)).map((r) => r.ticketId)),
          forwarded: new Map(
            requests.sort((a, b) => a.time - b.time).map((i) => [i.ticketId, i.time]),
          ),
          receivedCount: data.filter(received).length,
          delivery: new Map(
            data
              .filter(
                (row) =>
                  syncOnly(row) ||
                  row.resumeState === 'BLOCKED' ||
                  received(row) ||
                  outstanding(row) ||
                  row.pendingCount ||
                  stale(row),
              )
              .map((row) => [row.ticketId, delivery(row)]),
          ),
          blockedDevices: new Set(
            data.filter((row) => isRecoveryDeviceTransferBlocked(row)).map((row) => row.ticketId),
          ),
          reason: count
            ? `Chưa thể kết thúc ca. Còn ${count} vé chưa nộp xong, đang đồng bộ hoặc có sự cố.`
            : '',
        })
      } catch {
        if (signal.aborted) return
        const message = 'Chưa xác minh được tình trạng nhận bài. Hãy tải lại trước khi kết thúc ca.'
        setError(message)
        onBlock?.({ shiftId, reason: message, blockedDevices: null })
      } finally {
        if (!signal.aborted) {
          if (!isBackground) {
            setRefreshing(false)
          }
          if (live) timer = window.setTimeout(() => void load(true), 10000)
        }
      }
    }
    void load(false)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [
    shiftId,
    shiftEndTimeUtc,
    live,
    revision,
    onBlock,
    officer,
    snapshotOnly,
    issueMode,
    reloadKey,
    submittedTickets,
  ])
  if (snapshotOnly || (issueMode && !focusTicket)) return null
  const byTicket = new Map(seats.map((s) => [s.ticketId, s]))
  const pending = rows.filter((r) => r.pendingCount > 0).length
  const unresolved = rows.filter(outstanding).length
  const delayed = rows.filter(stale).length
  const needsAttention = (row: RecoveryTicket) => outstanding(row) || stale(row)
  const priority = (row: RecoveryTicket) =>
    outstanding(row) ? 0 : stale(row) ? 1 : row.pendingCount ? 2 : received(row) ? 4 : 3
  const matches = rows
    .filter((row) => {
      if (issueMode) return row.ticketId === focusTicket
      if (rows.length === 1) return true
      if (filter === 'attention' && !needsAttention(row)) return false
      if (filter === 'pending' && !row.pendingCount) return false
      if (filter === 'received' && !received(row)) return false
      const seat = byTicket.get(row.ticketId)
      return [row.seatNumber, seat?.studentCode, seat?.fullName, row.studentId].some((value) =>
        String(value ?? '')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      )
    })
    .sort((a, b) => priority(a) - priority(b) || (a.seatNumber ?? 0) - (b.seatNumber ?? 0))
  const active = matches.find((row) => row.ticketId === selected) ?? matches[0]
  if (issueMode && onCloseIssue) {
    const seat = active ? byTicket.get(active.ticketId) : undefined
    const alerts = logs.filter((log) => log.ticketId === focusTicket)
    const count = Math.max(seat?.violationCount ?? 0, alerts.length)
    const incidents = (active?.incidents ?? [])
      .filter((item) => !focusIncident || item.id === focusIncident)
      .sort((a, b) => Date.parse(b.reportedAt) - Date.parse(a.reportedAt))
    const issue = focusIncident && officer ? incidents[0] : undefined
    if (active && issue?.kind === 'SESSION_INTERRUPTED') {
      const report = issue.history.find((e) => e.action === 'FORWARD')
      const pending = issue.status === 'FORWARDED'
      const revoke = issue.status === 'APPROVED' && active.resumeState === 'RESUME_READY'
      const hold = issue.pendingDisciplineId || pendingDisciplineId
      return (
        <FormDialog
          title="Phiên thi gián đoạn"
          contextName={roomCaption}
          icon={ShieldAlert}
          variant="calm"
          size="xl"
          align="center"
          onClose={onCloseIssue}
          bodyClassName="[scrollbar-gutter:stable]"
          footer={
            <div className="max-h-[45dvh] shrink-0 overflow-y-auto border-t border-slate-200 bg-white p-4">
              {(pending || revoke) && active.hasUnresolvedRisk && (
                <p
                  role="alert"
                  className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-sm font-semibold text-rose-800"
                >
                  Có cảnh báo vi phạm nghiêm trọng chưa xử lý
                </p>
              )}
              <div className="flex items-end justify-between gap-3">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label="Làm mới"
                  title="Làm mới"
                  disabled={refreshing}
                  onClick={() => refresh(false)}
                >
                  <RefreshCw className={refreshing ? 'size-4 animate-spin' : 'size-4'} />
                </Button>
                {(pending || revoke) && hold ? (
                  <DisciplineHold requestId={hold} interruptionId={issue.id} />
                ) : (pending || revoke) && (
                  <div className="min-w-0 flex-1 text-sm [&>div:last-child]:justify-end">
                    <DecisionForm
                      key={issue.id + issue.status}
                      revoke={revoke}
                      options={pending ? ['DENY_RESUME', 'APPROVE_RESUME'] : ['DENY_RESUME']}
                      disabled={Boolean(error) || !live || refreshing}
                      refresh={() => refresh(true)}
                      submit={(action, reason) => decideIncident(issue.id, action, reason)}
                    />
                  </div>
                )}
              </div>
            </div>
          }
        >
          <article key={issue.id} className="exam-enter space-y-3 text-sm break-words text-blue-950">
            {error && (
              <p role="alert" className="text-rose-800">
                {error}
              </p>
            )}
            <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
              <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
                <span className="rounded-xl bg-blue-50 px-3 py-2 text-sm font-bold text-blue-900">
                  Ghế {String(active.seatNumber ?? '—').padStart(2, '0')}
                </span>
                <div className="min-w-0 max-sm:order-last max-sm:basis-full sm:flex-1">
                  <h2 className="text-lg font-bold">{seat?.fullName || 'Thí sinh'}</h2>
                  <p className="text-sm text-slate-600">
                    {formatStudentIdentifier(seat?.studentCode, active.studentId)}
                  </p>
                </div>
                <span
                  className={
                    'shrink-0 rounded-full px-3 py-1 text-xs font-semibold ' +
                    (pending ? 'bg-amber-50 text-amber-900' : 'bg-slate-100 text-blue-950')
                  }
                >
                  {statuses[issue.status]}
                </span>
              </header>
              <dl className="grid gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-slate-600">Nguyên nhân</dt>
                  <dd className="mt-1 font-semibold">{recoveryCauseLabel(issue.cause)}</dd>
                </div>
                <div className="sm:border-l sm:border-slate-200 sm:pl-4">
                  <dt className="text-xs text-slate-600">Thời điểm gián đoạn</dt>
                  <dd className="mt-1 font-semibold tabular-nums">{formatViClock(issue.detectedAt)}</dd>
                </div>
              </dl>
            </section>
            {issue.status === 'RESUMED' && issue.compensationSeconds != null && (
              <p className="rounded-lg bg-sky-50 p-3 font-semibold">
                Đã khôi phục {Math.floor(issue.compensationSeconds / 60)} phút{' '}
                {issue.compensationSeconds % 60} giây
              </p>
            )}
            {report && (
              <section className="space-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-1">
                  <h3 className="font-semibold">Xác minh của Giám thị</h3>
                  {proctor && proctor.id === report.actorId && proctor.name && (
                    <span className="text-xs text-slate-600">{proctor.name}</span>
                  )}
                </div>
                {report.reason?.trim() &&
                  report.reason.trim() !== recoveryCauseLabel(issue.cause) && (
                    <p className="border-l-2 border-blue-200 pl-3 leading-relaxed whitespace-pre-line">
                      {report.reason}
                    </p>
                  )}
              </section>
            )}
            <div className="proctor-seat-detail divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white [&>details]:px-4 [&>details[open]]:pb-3 [&>details>summary]:py-3 [&>details>summary]:text-sm">
              <IncidentHistory
                item={issue}
                officer
                notifyViewed={!error}
                displayedReport={report}
                separateLog
              />
              <details className="text-xs">
                <summary className="cursor-pointer font-semibold text-blue-800">
                  Nhật ký hệ thống
                </summary>
                {issue.reportedAt !== issue.detectedAt && (
                  <p className="mb-2">Máy chủ ghi nhận · {formatViClock(issue.reportedAt)}</p>
                )}
                {!error && issue.remainingAtInterruptionSeconds != null && (
                  <RecoveryTimes ticket={active} seconds={issue.remainingAtInterruptionSeconds} />
                )}
                {issue.evidenceCode && signals[issue.evidenceCode] && (
                  <p className="mt-2 text-slate-600">{signals[issue.evidenceCode]}</p>
                )}
                {alerts.length > 0 && <MonitoringEventList logs={alerts} />}
              </details>
              {issue.captureId && !error && (
                <RecordingHistory shiftId={shiftId} ticketId={active.ticketId} />
              )}
            </div>
          </article>
        </FormDialog>
      )
    }
    return (
      <FormDialog
        contextName={roomCaption}
        title="Xử lý sự cố thi"
        icon={ShieldAlert}
        variant="calm"
        align="center"
        size="2xl"
        onClose={onCloseIssue}
        footer={
          <div className="flex items-center justify-between border-t border-slate-200 bg-white p-3">
            <Button size="sm" variant="ghost" disabled={refreshing} onClick={() => refresh(false)}>
              <RefreshCw className={refreshing ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
            </Button>
            <Button size="sm" onClick={onCloseIssue}>
              Đóng
            </Button>
          </div>
        }
      >
        {error && (
          <p role="alert" className="mb-2 text-sm text-rose-800">
            {error}
          </p>
        )}
        {active ? (
          <article key={active.ticketId} className="space-y-3 text-sm break-words text-blue-950">
            <header className="flex items-center gap-3">
              <span className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 font-mono font-bold">
                #{String(active.seatNumber ?? '—').padStart(2, '0')}
              </span>
              <div>
                <h2 className="text-base font-bold">{seat?.fullName || 'Thí sinh'}</h2>
                <p className="font-mono text-xs">
                  {formatStudentIdentifier(seat?.studentCode, active.studentId)}
                </p>
              </div>
            </header>
            {count > 0 && (
              <details className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                <summary className="cursor-pointer font-semibold text-amber-900">
                  Cảnh báo giám sát ({count})
                </summary>
                <div className="mt-2">
                  {alerts.length ? (
                    <MonitoringEventList logs={alerts} />
                  ) : (
                    <p>Chưa có chi tiết cảnh báo.</p>
                  )}
                </div>
              </details>
            )}
            {officer &&
              !error &&
              incidents.some((i) => i.captureId && !isDeliveryIncident(i.kind)) && (
                <RecordingHistory shiftId={shiftId} ticketId={active.ticketId} />
              )}
            {focusIncident && !incidents.length && (
              <p role="status">Không tìm thấy sự cố này. Hãy làm mới danh sách.</p>
            )}
            {!focusIncident && !incidents.length && (
              <p className="rounded-lg bg-slate-50 p-3">
                {error ? 'Chưa xác minh' : delivery(active)}
                {active.lastSyncAt && (
                  <span className="block text-xs">
                    Máy thi báo lần cuối {formatTime(active.lastSyncAt)}
                  </span>
                )}
              </p>
            )}
            {incidents.map((item) => (
              <Incident
                notifyViewed={!error}
                key={item.id}
                item={item}
                officer={officer}
                proctor={proctor}
                canDenyApproved={active.resumeState === 'RESUME_READY'}
                disabled={Boolean(error) || !live}
                refresh={() => refresh(true)}
              />
            ))}
          </article>
        ) : (
          !error && <p>{refreshing ? 'Đang tải sự cố…' : 'Chưa lấy được thông tin vé này.'}</p>
        )}
      </FormDialog>
    )
  }
  const panel = (
    <section
      aria-label="Đối soát bài nộp"
      className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900"
    >
      <div className="flex flex-wrap items-center gap-2">
        {!issueMode && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
            className="flex flex-1 cursor-pointer flex-wrap items-center gap-3 text-left"
          >
            <span className="inline-flex items-center gap-1 font-bold text-blue-900"><ChevronRight aria-hidden="true" className={open ? 'size-4 rotate-90' : 'size-4'} /> Nhận bài và sự cố</span>
            {updated && !error && (
              <>
                <span className="font-medium text-emerald-800">
                  Đã nộp bài {rows.filter(received).length}/{rows.length}
                </span>
                <span>Đang đồng bộ {pending}</span>
                {delayed > 0 && (
                  <span role="status" className="font-semibold text-amber-800">
                    Mất cập nhật {delayed} máy
                  </span>
                )}
                <span className={unresolved ? 'font-semibold text-amber-800' : ''}>
                  Vé có sự cố {unresolved}
                </span>
              </>
            )}
          </button>
        )}
        {updated && <span className="text-xs text-slate-600">Cập nhật {updated}</span>}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={refreshing}
          onClick={() => refresh(false)}
          aria-label="Tải lại tình trạng nhận bài"
        >
          <RefreshCw className={refreshing ? 'size-4 animate-spin' : 'size-4'} />
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-rose-800">
          {error}
        </p>
      )}
      {(issueMode || open) && (
        <div className="exam-enter mt-2">
          {!issueMode && rows.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-2">
              <input
                type="search"
                aria-label="Tìm ghế hoặc sinh viên"
                placeholder="Ghế, mã hoặc tên sinh viên"
                className="min-w-0 rounded-lg border border-slate-300 px-3 py-2"
                value={query}
                onChange={(event) => {
                  setSelected(undefined)
                  setQuery(event.target.value)
                }}
              />
              {officer ? (
                <FilterDropMenu
                  label="Lọc tình trạng nhận bài"
                  value={filter}
                  options={[
                    { value: 'all', label: `Tất cả (${rows.length})` },
                    {
                      value: 'attention',
                      label: `Cần chú ý (${rows.filter(needsAttention).length})`,
                    },
                    { value: 'pending', label: `Đang đồng bộ (${pending})` },
                    {
                      value: 'received',
                      label: `Đã nộp bài (${rows.filter(received).length})`,
                    },
                  ]}
                  className="min-w-[11rem]"
                  buttonClassName="h-10"
                  onChange={(nextFilter) => {
                    setSelected(undefined)
                    setFilter(nextFilter)
                  }}
                />
              ) : (
                <select
                  aria-label="Lọc tình trạng nhận bài"
                  value={filter}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                  onChange={(event) => {
                    setSelected(undefined)
                    setFilter(event.target.value)
                  }}
                >
                  <option value="all">Tất cả ({rows.length})</option>
                  <option value="attention">
                    Cần chú ý ({rows.filter(needsAttention).length})
                  </option>
                  <option value="pending">Đang đồng bộ ({pending})</option>
                  <option value="received">Đã nộp bài ({rows.filter(received).length})</option>
                </select>
              )}
            </div>
          )}
          <div
            className={
              !issueMode && rows.length > 1 ? 'grid gap-3 lg:grid-cols-[minmax(16rem,35%)_1fr]' : ''
            }
          >
            {!issueMode && rows.length > 1 && (
              <div
                className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 lg:max-h-72"
                aria-label="Danh sách ghế"
                role="group"
              >
                {matches.map((row) => (
                  <button
                    key={row.ticketId}
                    type="button"
                    aria-pressed={active === row}
                    onClick={() => setSelected(row.ticketId)}
                    className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left hover:bg-slate-50 aria-pressed:bg-blue-50 aria-pressed:ring-1 aria-pressed:ring-blue-500 aria-pressed:ring-inset"
                  >
                    <span className="truncate font-semibold">
                      Ghế {row.seatNumber ?? '—'} ·{' '}
                      {formatStudentIdentifier(
                        byTicket.get(row.ticketId)?.studentCode,
                        row.studentId,
                      )}
                    </span>
                    <span
                      className={
                        needsAttention(row)
                          ? 'text-xs font-semibold text-amber-800'
                          : 'text-xs text-slate-700'
                      }
                    >
                      {error
                        ? 'Chưa xác minh'
                        : syncOnly(row) && !received(row)
                          ? 'Chỉ đồng bộ'
                          : delivery(row)}
                    </span>
                  </button>
                ))}
                {!matches.length && <p className="p-3">Không tìm thấy ghế phù hợp.</p>}
              </div>
            )}
            {(active ? [active] : []).map((row) => {
              const seat = byTicket.get(row.ticketId)
              const done = received(row)
              const detected = row.incidents.find(
                (i) => i.kind === 'SESSION_INTERRUPTED' && i.status === 'OPEN',
              )
              const canReport =
                !officer &&
                row.status === 'IN_PROGRESS' &&
                !seat?.isSuspended &&
                !seat?.isLocked &&
                (detected || (row.resumeState === 'ACTIVE' && seat?.examStartedAt))
              return (
                <article
                  key={row.ticketId}
                  className={
                    issueMode
                      ? 'min-w-0 space-y-2 break-words'
                      : 'max-h-80 min-w-0 space-y-2 overflow-y-auto p-2 break-words'
                  }
                >
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                    <span className="font-semibold">
                      Ghế {row.seatNumber ?? '—'} ·{' '}
                      {formatStudentIdentifier(seat?.studentCode, row.studentId)} {seat?.fullName}
                    </span>
                    <span
                      className={
                        done && !error ? 'font-semibold text-emerald-800' : 'text-slate-700'
                      }
                    >
                      {error
                        ? 'Chưa xác minh'
                        : row.resumeState === 'HOLD' &&
                            row.incidents.some(
                              (i) =>
                                i.kind === 'SESSION_INTERRUPTED' &&
                                ['OPEN', 'FORWARDED'].includes(i.status),
                            )
                          ? null
                          : delivery(row)}
                    </span>
                    {stale(row) && !error && (
                      <span className="text-xs text-amber-800">
                        Quá 45 giây chưa có báo cáo mới
                      </span>
                    )}
                    <span className="text-xs text-slate-600">
                      {row.lastSyncAt
                        ? 'Máy thi báo lần cuối ' + formatTime(row.lastSyncAt)
                        : 'Chưa có báo cáo từ máy thi'}
                    </span>
                  </div>
                  {row.incidents.some((i) => i.kind === 'SESSION_INTERRUPTED') && (
                    <div className="flex flex-wrap gap-3 text-xs">
                      {seat?.deviceId && <span>Mã máy {seat.deviceId}</span>}
                      {seat?.violationCount != null && (
                        <span>Cảnh báo giám sát {seat.violationCount}</span>
                      )}
                      {row.examDeadlineUtc && (
                        <span>Hạn làm bài {formatTime(row.examDeadlineUtc)}</span>
                      )}
                    </div>
                  )}
                  {officer && !error && (
                    <RecordingHistory
                      key={shiftId + row.ticketId}
                      shiftId={shiftId}
                      ticketId={row.ticketId}
                    />
                  )}
                  {!officer &&
                    row.incidents.map((item) => (
                      <DeliveryCheck
                        key={item.id}
                        item={item}
                        disabled={!live || !!error || !!seat?.isLocked || !!seat?.isSuspended}
                        refresh={() => refresh(true)}
                      />
                    ))}
                  {canReport && (
                    <DecisionForm
                      options={['FORWARD']}
                      disabled={Boolean(error) || !live}
                      refresh={() => refresh(true)}
                      submit={(_, reason) =>
                        detected
                          ? decideIncident(detected.id, 'FORWARD', reason)
                          : reportInterruption(shiftId, row.ticketId, reason)
                      }
                    />
                  )}
                  {row.incidents
                    .filter((item) => officer || !isDeliveryIncident(item.kind))
                    .sort((a, b) => Date.parse(b.reportedAt) - Date.parse(a.reportedAt))
                    .map((item) => (
                      <Incident
                        key={item.id}
                        item={item}
                        officer={officer}
                        canDenyApproved={row.resumeState === 'RESUME_READY'}
                        disabled={Boolean(error) || !live}
                        refresh={() => refresh(true)}
                      />
                    ))}
                </article>
              )
            })}
          </div>
          {!active && !refreshing && !error && (issueMode || !rows.length) && (
            <p>{issueMode ? 'Chưa lấy được thông tin vé này.' : 'Chưa có vé.'}</p>
          )}
        </div>
      )}
    </section>
  )
  return panel
}
