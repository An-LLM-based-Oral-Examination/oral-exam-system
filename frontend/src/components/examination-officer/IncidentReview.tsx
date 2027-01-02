import { useEffect, useState } from 'react'
import { ArrowLeft, ShieldAlert } from 'lucide-react'
import { formatViClock } from '@/lib/formatViDateTime'
import { FormDialog } from '@/design/overlays'
import { Button } from '@/components/common/Button'
import { TextareaField } from '@/components/common/TextareaField'
import { ExamRecoveryPanel } from '@/components/official-exams/ExamRecoveryPanel'
import { MonitoringEventList } from '@/components/official-exams/room/StudentInspector'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type { ExamAntiCheatLog } from '@/types/officialExam.types'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import { markViewed, reviewDiscipline, type IncidentRow } from '@/services/incidentCenter.service'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { canSuspendTicket, useDisciplineWindow } from '@/hooks/useDisciplineWindow'

type ReviewProps = {
  row: IncidentRow
  close: () => void
  complete: () => void
  backToInterruption?: () => void
}
export function IncidentReview({ row, close, complete, backToInterruption }: ReviewProps) {
  const [details, setDetails] = useState<{
    attendance: ShiftAttendanceMonitor
    logs: ExamAntiCheatLog[]
  }>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const { id, shiftId, ticketId } = row
  const inShift = useDisciplineWindow(row.shiftStatus, row.startTime, row.endTime)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    Promise.all([
      proctorService.getShiftAttendance(shiftId),
      officialExamService.getAntiCheatLogs(shiftId, undefined, signal),
    ])
      .then(([attendance, logs]) => {
        if (signal.aborted) return
        if (!attendance.seats.some((s) => s.ticketId === ticketId))
          throw new Error('Vé không còn trong phòng này.')
        setDetails({ attendance, logs: logs.filter((log) => log.ticketId === ticketId) })
      })
      .catch((e) => {
        if (!signal.aborted) setError(userMessage(e, 'Chưa tải được thông tin phòng và cảnh báo.'))
      })
    return () => controller.abort()
  }, [shiftId, ticketId, revision])
  useEffect(() => {
    if (!details || row.kind !== 'DISCIPLINE' || !row.canSuspend || !inShift || row.seenAt || row.bucket !== 'pending') return
    void markViewed(id).catch(() => toast.error('Chưa cập nhật được trạng thái đã xem.'))
  }, [id, details, row.seenAt, row.bucket, row.kind, row.canSuspend, inShift])
  const caption = [row.courseCode, row.shiftName, row.roomLab].filter(Boolean).join(' · ')
  if (!details)
    return (
      <FormDialog title="Xử lý sự cố thi" variant="calm" onClose={close} contextName={caption}>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button
              size="sm"
              onClick={() => {
                setError('')
                retry((n) => n + 1)
              }}
            >
              Thử lại
            </Button>
          </>
        ) : (
          <p role="status">Đang tải hồ sơ sự cố…</p>
        )}
      </FormDialog>
    )
  if (row.kind === 'DISCIPLINE')
    return (
      <DisciplineReview
        row={row}
        backToInterruption={backToInterruption}
        logs={details.logs.filter((log) => log.id !== row.id)}
        actionable={
          inShift &&
          row.canSuspend === true &&
          details.attendance.shiftStatus.toUpperCase() === 'IN_PROGRESS' &&
          canSuspendTicket(details.attendance.seats.find((seat) => seat.ticketId === ticketId))
        }
        caption={caption}
        close={close}
        complete={complete}
      />
    )
  return (
    <ExamRecoveryPanel
      shiftId={shiftId}
      seats={details.attendance.seats}
      officer
      issueMode
      logs={details.logs}
      proctor={{ id: row.proctorId, name: row.proctorName }}
      focusTicket={ticketId}
      focusIncident={id}
      pendingDisciplineId={row.pendingDisciplineId}
      roomCaption={caption}
      onCloseIssue={close}
      live={
        row.shiftStatus.toLowerCase() === 'in_progress' &&
        details.attendance.shiftStatus.toLowerCase() === 'in_progress' &&
        (row.kind !== 'SESSION_INTERRUPTED' || inShift)
      }
      onMutated={complete}
    />
  )
}

function DisciplineReview({
  row,
  actionable,
  backToInterruption,
  logs,
  caption,
  close,
  complete,
}: ReviewProps & { actionable: boolean; logs: ExamAntiCheatLog[]; caption: string }) {
  const [decision, choose] = useState<boolean>()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = row.status === 'FORWARDED' && actionable
  const length = note.trim().length
  const invalid = length > 500 || (decision === false && length < 10)
  async function save() {
    if (!pending || busy || decision === undefined || invalid) return
    setBusy(true)
    try {
      await reviewDiscipline(row.id, decision, note.trim())
      toast.success('Đã lưu quyết định xử lý vi phạm.')
      complete()
    } catch (e) {
      setError(userMessage(e, 'Chưa thể lưu quyết định. Vui lòng kiểm tra lại trạng thái vé.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormDialog
      title="Xem xét đình chỉ thi"
      icon={ShieldAlert}
      contextName={caption}
      variant="calm"
      size="xl"
      align="center"
      bodyClassName="[scrollbar-gutter:stable]"
      busy={busy}
      onClose={close}
      footer={
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 bg-white p-3">
          {pending && decision !== undefined ? (
            <>
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  choose(undefined)
                  setError('')
                  setNote('')
                }}
              >
                Hủy
              </Button>
              <Button
                variant={decision ? 'danger' : 'primary'}
                onClick={() => void save()}
                disabled={invalid || busy}
              >
                {decision ? 'Xác nhận đình chỉ' : 'Xác nhận không đình chỉ'}
              </Button>
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                className={backToInterruption ? 'mr-auto max-sm:basis-full max-sm:justify-start' : undefined}
                onClick={backToInterruption ?? close}
              >
                {backToInterruption ? (
                  <>
                    <ArrowLeft className="size-4" /> Quay lại
                  </>
                ) : 'Đóng'}
              </Button>
              {pending && (
                <div className="flex flex-wrap justify-end gap-2">
                  <Button variant="outline" onClick={() => choose(false)}>
                    Không đình chỉ
                  </Button>
                  <Button variant="danger" onClick={() => choose(true)}>
                    Đình chỉ thi
                  </Button>
                </div>
              )}
            </>
          )}
        </div>
      }
    >
      <div className="exam-enter space-y-3 text-sm text-blue-950">
        <header className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
          <h2 className="text-base font-bold">{row.fullName}</h2>
          <p className="text-xs text-slate-600">{row.studentCode} · Ghế {row.seatNumber}</p>
        </header>
        <section className="space-y-2 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <h3 className="font-semibold">Biên bản của Giám thị</h3>
          <p className="text-xs text-slate-600">
            {[row.proctorName, formatViClock(row.queuedAt)].filter(Boolean).join(' · ')}
          </p>
          <p className="border-l-2 border-blue-200 pl-3 break-words whitespace-pre-line">{row.reason}</p>
        </section>
        {logs.length > 0 && <MonitoringEventList logs={logs} />}
        {!pending ? (
          <p className="rounded-lg bg-slate-100 p-3">
            <strong>{row.status === 'GRANTED' ? 'Đã đình chỉ' : row.status === 'DISMISSED' ? 'Không đình chỉ' : 'Đã hết hạn xem xét đình chỉ'}</strong>{' '}
            {row.decisionReason?.trim() !== row.reason?.trim() && row.decisionReason}
          </p>
        ) : (
          decision !== undefined && (
            <div className="exam-enter space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className={decision ? 'font-semibold text-rose-800' : 'text-blue-950'}>
                {decision
                  ? 'Sinh viên sẽ bị đình chỉ thi và nhận điểm 0.'
                  : 'Biên bản vẫn được lưu và quyền thi hiện tại được giữ nguyên.'}
              </p>
              <TextareaField
                label={decision ? 'Ghi chú bổ sung (tùy chọn)' : 'Lý do không đình chỉ (10–500 ký tự)'}
                required={!decision}
                minLength={decision ? undefined : 10}
                value={note}
                disabled={busy}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={500}
              />
            </div>
          )
        )}
        {error && (
          <p role="alert" className="text-rose-800">
            {error}
          </p>
        )}
      </div>
    </FormDialog>
  )
}
