import { useEffect, useState } from 'react'
import { ShieldAlert } from 'lucide-react'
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

type ReviewProps = { row: IncidentRow; close: () => void; complete: () => void }
export function IncidentReview({ row, close, complete }: ReviewProps) {
  const [details, setDetails] = useState<{
    attendance: ShiftAttendanceMonitor
    logs: ExamAntiCheatLog[]
  }>()
  const [error, setError] = useState('')
  const [revision, retry] = useState(0)
  const { id, shiftId, ticketId } = row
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
    if (!details || row.kind !== 'DISCIPLINE' || row.seenAt || row.bucket !== 'pending') return
    void markViewed(id).catch(() => toast.error('Chưa cập nhật được trạng thái đã xem.'))
  }, [id, details, row.seenAt, row.bucket, row.kind])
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
        logs={details.logs}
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
      roomCaption={caption}
      onCloseIssue={close}
      live={
        row.shiftStatus.toLowerCase() === 'in_progress' &&
        details.attendance.shiftStatus.toLowerCase() === 'in_progress'
      }
      onMutated={complete}
    />
  )
}

function DisciplineReview({
  row,
  logs,
  caption,
  close,
  complete,
}: ReviewProps & { logs: ExamAntiCheatLog[]; caption: string }) {
  const [decision, choose] = useState<boolean>()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = row.status === 'FORWARDED'
  const invalid = decision === true && note.trim().length < 10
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
              <Button variant="ghost" onClick={close}>
                Đóng
              </Button>
              {pending && (
                <>
                  <Button variant="outline" onClick={() => choose(false)}>
                    Không đình chỉ
                  </Button>
                  <Button variant="danger" onClick={() => choose(true)}>
                    Đình chỉ thi
                  </Button>
                </>
              )}
            </>
          )}
        </div>
      }
    >
      <div className="space-y-4 text-sm text-blue-950">
        <h2 className="font-bold">
          Ghế {row.seatNumber} · {row.fullName} · {row.studentCode}
        </h2>
        <section className="rounded-xl border border-blue-100 bg-sky-50 p-3">
          <h3 className="font-semibold">
            Biên bản của Giám thị · {new Date(row.queuedAt).toLocaleString('vi-VN')}
          </h3>
          <p className="mt-2 break-words whitespace-pre-line">{row.reason}</p>
        </section>
        <MonitoringEventList logs={logs} />
        {!pending ? (
          <p className="rounded-lg bg-slate-100 p-3">
            <strong>{row.status === 'GRANTED' ? 'Đã đình chỉ' : 'Không đình chỉ'}</strong>{' '}
            {row.decisionReason}
          </p>
        ) : (
          decision !== undefined && (
            <>
              <p className={decision ? 'font-semibold text-rose-800' : 'text-blue-950'}>
                {decision
                  ? 'Sinh viên sẽ bị đình chỉ thi và nhận điểm 0.'
                  : 'Biên bản vẫn được lưu và quyền thi hiện tại được giữ nguyên.'}
              </p>
              <TextareaField
                label={
                  decision ? 'Lý do đình chỉ (tối thiểu 10 ký tự)' : 'Ghi chú (không bắt buộc)'
                }
                value={note}
                disabled={busy}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={500}
              />
            </>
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
