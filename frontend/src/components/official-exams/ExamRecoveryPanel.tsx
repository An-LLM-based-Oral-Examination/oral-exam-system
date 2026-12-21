import { createPortal } from 'react-dom'
import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/common/Button'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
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
  RECORDING_REFUND: 'Xin hoàn lượt sau khi đã ghi thay thế',
  RECORDING_INTERRUPTED: 'Ghi âm gián đoạn',
  SYNC_TIMEOUT: 'Quá hạn đồng bộ',
  STORAGE_ERROR: 'Lỗi lưu trên máy thi',
  VERSION_CONFLICT: 'Xung đột bản nháp',
}
const statuses = {
  FORWARDED: 'Chờ Khảo thí duyệt',
  APPROVED: 'Đã duyệt, chờ sinh viên vào lại',
  DENIED: 'Từ chối, giữ khóa bài',
  RESUMED: 'Đã vào lại',
  OPEN: 'Chờ xử lý',
  RECORDING_GRANTED: 'Đã cấp lượt ghi âm',
  LATE_ALLOWED: 'Đã cho phép gửi trễ',
  RESOLVED: 'Đã xử lý',
}
const actions = {
  FORWARD: 'Chuyển Khảo thí',
  APPROVE_RESUME: 'Cho thi tiếp',
  DENY_RESUME: 'Từ chối và giữ khóa',
  GRANT_RECORDING: 'Cấp một lượt ghi âm',
  ALLOW_LATE: 'Cho phép gửi trễ',
  RESOLVE: 'Đánh dấu đã xử lý',
}
const formatTime = (value: string) => new Date(value).toLocaleString('vi-VN')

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
          <span aria-hidden="true">{open ? '▾' : '▸'} </span>Lịch sử ghi âm
        </button>
        {open && (failed || history) && (
          <button type="button" className="cursor-pointer text-blue-800 underline" onClick={load}>
            {failed ? 'Thử lại' : 'Cập nhật lịch sử'}
          </button>
        )}
      </div>
      {open && (
        <div className="mt-1 rounded-md bg-slate-50 px-2 py-1">
          {failed ? (
            <p role="alert">Không tải được lịch sử ghi âm.</p>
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
    case 'ALLOW_LATE':
    case 'RESOLVE':
      return 'Cán bộ Khảo thí'
    case 'GRANT_RECORDING':
      return 'Cán bộ Khảo thí'
    default:
      return 'Hệ thống'
  }
}
function syncOnly(row: RecoveryTicket) {
  return row.resumeState === 'SYNC_ONLY' || row.resumeState === 'SEALED_SYNC'
}
function outstanding(row: RecoveryTicket) {
  return (
    Boolean(
      row.resumeState &&
      row.resumeState !== 'ACTIVE' &&
      !syncOnly(row) &&
      row.resumeState !== 'BLOCKED',
    ) ||
    row.incidents.some((i) => ['OPEN', 'LATE_ALLOWED', 'FORWARDED', 'APPROVED'].includes(i.status))
  )
}
function blocked(row: RecoveryTicket) {
  return (
    (syncOnly(row) && row.status === 'IN_PROGRESS') ||
    (row.pendingCount > 0 && row.status === 'IN_PROGRESS' && row.resumeState !== 'BLOCKED') ||
    outstanding(row) ||
    (row.lastSyncAt !== null && row.status === 'IN_PROGRESS')
  )
}
function received(row: RecoveryTicket) {
  return (
    !blocked(row) &&
    row.pendingCount === 0 &&
    ['SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED'].includes(row.status)
  )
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
  if (row.resumeState === 'BLOCKED') return 'Đã từ chối vào lại'
  if (row.resumeState === 'RESUME_READY') return 'Chờ sinh viên vào lại'
  if (row.resumeState === 'HOLD')
    return row.incidents.some((i) => i.status === 'FORWARDED')
      ? 'Chờ Khảo thí duyệt'
      : 'Chờ Giám thị xác minh'
  if (received(row)) return 'Đã nhận bài'
  if (stale(row)) return 'Mất cập nhật'
  if (row.pendingCount) return 'Chờ đồng bộ ' + row.pendingCount + ' mục'
  if (outstanding(row)) return 'Chờ đối soát'
  if (syncOnly(row)) return 'Chỉ đồng bộ bài đã khóa'
  if (row.status === 'LOCKED') return 'Đã khóa'
  if (row.status === 'IN_PROGRESS') return 'Chưa nộp xong'
  return 'Chưa nhận bài'
}

function Incident({
  compact = false,
  decisionTarget,
  item,
  officer,
  canGrantRecording,
  canDenyApproved,
  usedRecordingGrants,
  disabled,
  refresh,
}: {
  item: RecoveryIncident
  compact?: boolean
  decisionTarget?: HTMLElement | null
  officer: boolean
  canGrantRecording: boolean
  canDenyApproved: boolean
  usedRecordingGrants: number
  disabled: boolean
  refresh: () => void
}) {
  const options: Decision[] = []
  const interrupted = item.kind === 'SESSION_INTERRUPTED'
  if (interrupted) {
    if (officer && item.status === 'FORWARDED') options.push('APPROVE_RESUME', 'DENY_RESUME')
    else if (officer && item.status === 'APPROVED' && canDenyApproved) {
      options.push('DENY_RESUME')
    }
  } else if (item.status === 'OPEN') {
    if (
      (item.kind === 'RECORDING_INTERRUPTED' || item.kind === 'RECORDING_REFUND') &&
      officer &&
      canGrantRecording
    ) {
      options.push('GRANT_RECORDING')
    }
    if (officer) {
      if (item.kind === 'SYNC_TIMEOUT') options.push('ALLOW_LATE')
      options.push('RESOLVE')
    }
  } else if (officer && item.status === 'LATE_ALLOWED') {
    options.push('RESOLVE')
  }
  const form =
    options.length > 0 ? (
      <DecisionForm
        key={item.status}
        options={options}
        disabled={disabled}
        refresh={refresh}
        submit={(action, reason) => decideIncident(item.id, action, reason)}
      />
    ) : null
  const report = item.history.find((e) => e.action === 'FORWARD')
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
      <p className="font-semibold">
        {kinds[item.kind] ?? item.kind}
        {(!compact || !interrupted) && ' · ' + statuses[item.status]}
      </p>
      <p className="text-xs text-slate-700">
        {compact ? (
          report ? (
            'Giám thị chuyển lúc ' + formatTime(report.at)
          ) : (
            'Ghi nhận lúc ' + formatTime(item.reportedAt)
          )
        ) : (
          <>
            Phát hiện {formatTime(item.detectedAt)} · Máy chủ ghi nhận {formatTime(item.reportedAt)}
          </>
        )}
      </p>
      {interrupted && report && (
        <p className="rounded-md bg-white p-2 break-words">Giám thị ghi nhận · {report.reason}</p>
      )}
      {interrupted && item.status === 'APPROVED' && (
        <p>Thời gian bù sẽ được tính khi sinh viên vào lại.</p>
      )}
      {interrupted && item.status === 'RESUMED' && item.compensationSeconds != null && (
        <p>
          Đã bù {Math.floor(item.compensationSeconds / 60)} phút {item.compensationSeconds % 60}{' '}
          giây
        </p>
      )}
      {!compact && (
        <details className="text-xs break-words">
          <summary className="cursor-pointer font-medium">Chi tiết và lịch sử xử lý</summary>
          {item.questionId ? (
            <p className="mt-2 text-slate-700">
              {item.questionItemId
                ? 'Liên quan đến câu hỏi và ý phụ trong bài thi.'
                : 'Liên quan đến câu hỏi trong bài thi.'}
            </p>
          ) : null}
          {item.history.length === 0 ? (
            <p className="mt-2 text-slate-600">Chưa có lịch sử xử lý.</p>
          ) : (
            item.history.map((event, index) => (
              <p key={index} className="mt-2">
                {formatTime(event.at)} · {formatHistoryActor(event.action)} ·{' '}
                {event.action === 'RESUME'
                  ? 'Sinh viên vào lại'
                  : Object.hasOwn(actions, event.action)
                    ? actions[event.action as Decision]
                    : event.action}
                {event.reason && ' · ' + event.reason}
              </p>
            ))
          )}
        </details>
      )}
      {options.includes('GRANT_RECORDING') && (
        <p className="text-xs text-slate-700">
          Đã cấp {usedRecordingGrants} lượt ghi âm cho thí sinh trong ca này.
        </p>
      )}
      {decisionTarget && interrupted && item.status === 'FORWARDED' && form
        ? createPortal(form, decisionTarget)
        : form}
    </div>
  )
}

function DecisionForm({
  options,
  disabled,
  refresh,
  submit,
}: {
  options: Decision[]
  disabled: boolean
  refresh: () => void
  submit: (action: Decision, reason: string) => Promise<void>
}) {
  const [choice, setChoice] = useState<Decision>()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const optionalNote = choice === 'APPROVE_RESUME' || choice === 'DENY_RESUME'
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
    <div className="space-y-2">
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
          size="sm"
          type="button"
          disabled={busy || disabled || missingReason}
          onClick={() => void save()}
        >
          Xác nhận
        </Button>
      </div>
    </div>
  ) : (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => (
        <Button
          size="sm"
          variant="outline"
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
  seats: ProctorSeatItem[]
  focus?: {
    ticketId?: string | null
    target: HTMLElement | null
    mode?: 'seat' | 'history' | 'alerts'
    decisionTarget?: HTMLElement | null
  }
  officer: boolean
  live: boolean
  onBlock?: (value: RecoveryBlock) => void
  onMutated?: () => Promise<void> | void
}
export function ExamRecoveryPanel({
  shiftId,
  seats,
  officer,
  live,
  onBlock,
  onMutated,
  focus,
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
        setRows(data)
        setUpdated(new Date().toLocaleTimeString('vi-VN'))
        setError('')
        const urgentIds = data.flatMap((row) =>
          row.incidents
            .filter((inc) => inc.status === 'OPEN' || inc.status === 'FORWARDED')
            .map((inc) => inc.id),
        )
        const hasNewUrgent = urgentIds.some((id) => !seenUrgentIncidentIdsRef.current.has(id))
        urgentIds.forEach((id) => seenUrgentIncidentIdsRef.current.add(id))
        if (hasNewUrgent) {
          setOpen(true)
        }
        const requests = data.flatMap((row) =>
          row.incidents
            .filter((i) => i.status === 'FORWARDED')
            .map((i) => ({
              ticketId: row.ticketId,
              id: i.id,
              time: Date.parse(i.history.find((e) => e.action === 'FORWARD')?.at ?? i.reportedAt),
            })),
        )
        const seen = notified.current
        if (officer && seen && requests.some((i) => !seen.has(i.id)))
          toast.info('Có yêu cầu mới từ Giám thị.')
        notified.current = new Set(requests.map((i) => i.id))
        const count = data.filter(blocked).length
        onBlock?.({
          shiftId,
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
            data
              .filter(
                (row) =>
                  row.pendingCount > 0 ||
                  outstanding(row) ||
                  row.resumeState === 'BLOCKED' ||
                  row.incidents.some(
                    (i) =>
                      i.status === 'DENIED' || (i.status === 'RECORDING_GRANTED' && !i.consumedAt),
                  ),
              )
              .map((row) => row.ticketId),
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
  }, [shiftId, live, revision, onBlock, officer])
  const byTicket = new Map(seats.map((s) => [s.ticketId, s]))
  const usedRecordingGrantsByStudent = new Map<string, number>()
  for (const row of rows) {
    for (const inc of row.incidents) {
      if (inc.status === 'RECORDING_GRANTED') {
        usedRecordingGrantsByStudent.set(
          row.studentId,
          (usedRecordingGrantsByStudent.get(row.studentId) ?? 0) + 1,
        )
      }
    }
  }
  const pending = rows.filter((r) => r.pendingCount > 0).length
  const unresolved = rows.filter(outstanding).length
  const delayed = rows.filter(stale).length
  const needsAttention = (row: RecoveryTicket) => outstanding(row) || stale(row)
  const priority = (row: RecoveryTicket) =>
    outstanding(row) ? 0 : stale(row) ? 1 : row.pendingCount ? 2 : received(row) ? 4 : 3
  const matches = rows
    .filter((row) => {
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
  const active = focus
    ? rows.find((row) => row.ticketId === focus.ticketId)
    : (matches.find((row) => row.ticketId === selected) ?? matches[0])
  const detail = (active ? [active] : []).map((row) => {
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
    const compact = officer && !!focus?.mode
    if (compact && focus?.mode === 'history') {
      const events = row.incidents
        .flatMap((i) => i.history.map((e) => ({ ...e, kind: i.kind })))
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      return (
        <div key={row.ticketId} className="space-y-4 p-3">
          <h3 className="font-semibold">Lịch sử xử lý</h3>
          {!events.length && <p>Chưa có thao tác xử lý sự cố.</p>}
          {events.map((e, i) => (
            <div key={i} className="border-l-2 border-blue-300 pl-3">
              <p className="text-xs text-slate-600">
                {formatTime(e.at)} · {formatHistoryActor(e.action)}
              </p>
              <p className="mt-1 font-medium">
                {kinds[e.kind] ?? e.kind} ·{' '}
                {e.action === 'RESUME'
                  ? 'Sinh viên vào lại'
                  : (actions[e.action as Decision] ?? e.action)}
              </p>
              {e.reason && <p className="break-words text-slate-600">{e.reason}</p>}
            </div>
          ))}
          <RecordingHistory
            key={shiftId + row.ticketId}
            shiftId={shiftId}
            ticketId={row.ticketId}
          />
        </div>
      )
    }

    return (
      <article
        key={row.ticketId}
        className={
          focus
            ? 'min-w-0 space-y-2 p-2 break-words'
            : 'max-h-80 min-w-0 space-y-2 overflow-y-auto p-2 break-words'
        }
      >
        {!compact && (
          <>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {!focus && (
                <span className="font-semibold">
                  Ghế {row.seatNumber ?? '—'} ·{' '}
                  {formatStudentIdentifier(seat?.studentCode, row.studentId)} {seat?.fullName}
                </span>
              )}
              <span
                className={done && !error ? 'font-semibold text-emerald-800' : 'text-slate-700'}
              >
                {error ? 'Chưa xác minh' : delivery(row)}
              </span>
              {stale(row) && !error && (
                <span className="text-xs text-amber-800">Quá 45 giây chưa có báo cáo mới</span>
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
                {row.examDeadlineUtc && <span>Hạn làm bài {formatTime(row.examDeadlineUtc)}</span>}
              </div>
            )}
            {officer && !error && (
              <RecordingHistory
                key={shiftId + row.ticketId}
                shiftId={shiftId}
                ticketId={row.ticketId}
              />
            )}
          </>
        )}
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
        {[...row.incidents]
          .filter(
            (i) => !compact || ['OPEN', 'FORWARDED', 'APPROVED', 'LATE_ALLOWED'].includes(i.status),
          )
          .sort((a, b) => Date.parse(b.reportedAt) - Date.parse(a.reportedAt))
          .map((item) => (
            <Incident
              compact={compact}
              decisionTarget={focus?.decisionTarget}
              key={item.id}
              item={item}
              officer={officer}
              canGrantRecording={!row.resumeState || row.resumeState === 'ACTIVE'}
              canDenyApproved={row.resumeState === 'RESUME_READY'}
              usedRecordingGrants={usedRecordingGrantsByStudent.get(row.studentId) ?? 0}
              disabled={Boolean(error) || !live}
              refresh={() => refresh(true)}
            />
          ))}
        {compact && (
          <section className="space-y-3 p-1">
            <h3 className="font-semibold">Tình trạng làm bài</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 text-slate-600 [&>dd]:text-right [&>dd]:font-medium [&>dd]:text-slate-900">
              {seat?.examStartedAt && (
                <>
                  <dt>Bắt đầu</dt>
                  <dd>{formatTime(seat.examStartedAt)}</dd>
                </>
              )}
              {row.examDeadlineUtc && (
                <>
                  <dt>Hạn làm bài</dt>
                  <dd>{formatTime(row.examDeadlineUtc)}</dd>
                </>
              )}
              <dt>Máy thi cập nhật</dt>
              <dd>{row.lastSyncAt ? formatTime(row.lastSyncAt) : 'Chưa có báo cáo'}</dd>
              <dt>Chờ đồng bộ</dt>
              <dd>{row.lastSyncAt ? row.pendingCount + ' mục' : '—'}</dd>
              <dt>Nhận bài</dt>
              <dd>{done ? 'Đã nhận bài' : 'Chưa nhận bài'}</dd>
              {row.incidents.some((i) => i.compensationSeconds) && (
                <>
                  <dt>Đã bù</dt>
                  <dd>
                    {row.incidents.reduce((n, i) => n + (i.compensationSeconds ?? 0), 0)} giây
                  </dd>
                </>
              )}
            </dl>
          </section>
        )}
      </article>
    )
  })
  if (focus)
    return (
      <>
        {error && (
          <p role="alert" className="text-sm text-rose-800">
            {error}{' '}
            <button type="button" className="underline" onClick={() => refresh()}>
              Thử lại
            </button>
          </p>
        )}
        {focus.target &&
          active &&
          createPortal(
            <section
              className="rounded-xl border border-blue-100 bg-slate-50 p-1 text-sm text-slate-800"
              aria-label="Nhận bài và sự cố"
            >
              {detail}
            </section>,
            focus.target,
          )}
      </>
    )
  return (
    <section
      aria-label="Đối soát bài nộp"
      className="rounded-xl border border-slate-200 bg-white p-3 text-sm text-slate-900"
    >
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex flex-1 cursor-pointer flex-wrap items-center gap-3 text-left"
        >
          <span className="font-bold text-blue-900">{open ? '▾' : '▸'} Nhận bài và sự cố</span>
          {updated && !error && (
            <>
              <span className="font-medium text-emerald-800">
                Đã nhận {rows.filter(received).length}/{rows.length}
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
      {open && (
        <div className="mt-2">
          {rows.length > 1 && (
            <div className="mb-2 flex flex-wrap gap-2">
              <input
                type="search"
                aria-label="Tìm ghế hoặc sinh viên"
                placeholder="Ghế, mã hoặc tên sinh viên"
                className="min-w-0 rounded-lg border border-slate-300 px-3 py-2"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select
                aria-label="Lọc tình trạng nhận bài"
                value={filter}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="all">Tất cả ({rows.length})</option>
                <option value="attention">Cần chú ý ({rows.filter(needsAttention).length})</option>
                <option value="pending">Đang đồng bộ ({pending})</option>
                <option value="received">Đã nhận ({rows.filter(received).length})</option>
              </select>
            </div>
          )}
          <div className={rows.length > 1 ? 'grid gap-3 lg:grid-cols-[minmax(16rem,35%)_1fr]' : ''}>
            {rows.length > 1 && (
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
            {detail}
          </div>
          {!rows.length && !refreshing && !error && <p>Chưa có vé.</p>}
        </div>
      )}
    </section>
  )
}
