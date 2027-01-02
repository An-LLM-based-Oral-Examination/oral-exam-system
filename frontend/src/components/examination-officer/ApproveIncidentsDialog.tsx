import { useState } from 'react'
import { Users } from 'lucide-react'
import { FormDialog } from '@/design/overlays'
import { Button } from '@/components/common/Button'
import { TextareaField } from '@/components/common/TextareaField'
import { approveGroup, type BatchResult, type IncidentRow } from '@/services/incidentCenter.service'
import { userMessage } from '@/lib/userMessage'
import { toast } from '@/components/common/toastStore'

export function ApproveIncidentsDialog({
  selected,
  rows,
  close,
  complete,
}: {
  selected: IncidentRow[]
  rows: IncidentRow[]
  close: () => void
  complete: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<BatchResult[]>()
  const current = new Map(rows.map((row) => [row.id, row]))
  const canApprove = (row: IncidentRow) => {
    const latest = current.get(row.id)
    return row.batchEligible && !row.pendingDisciplineId && latest?.batchEligible && !latest.pendingDisciplineId
  }
  const eligible = selected.filter(canApprove)
  const excluded = selected.filter((row) => !canApprove(row))
  const rooms = new Map<string, IncidentRow[]>()
  for (const row of selected) {
    const list = rooms.get(row.shiftId) ?? []
    list.push(row)
    rooms.set(row.shiftId, list)
  }
  const invalid = !eligible.length || eligible.length > 500 || !reason.trim()
  async function save() {
    if (invalid || busy || result) return
    setBusy(true)
    try {
      const data = await approveGroup(
        eligible.map((row) => row.id),
        reason.trim(),
      )
      if (data.length === eligible.length && data.every((r) => r.ok)) {
        toast.success('Đã cho phép ' + eligible.length + ' sinh viên thi tiếp.')
        complete()
      } else {
        setResult(data)
        window.dispatchEvent(new Event('oes:refresh-incidents'))
      }
    } catch (e) {
      setError(userMessage(e, 'Chưa xác nhận được kết quả. Hãy làm mới trước khi thử lại.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormDialog
      title="Duyệt hàng loạt"
      icon={Users}
      variant="calm"
      size="xl"
      onClose={result ? complete : close}
      busy={busy}
      footer={
        <div className="flex justify-end gap-2 border-t border-slate-200 bg-white p-3">
          {result ? (
            <Button onClick={complete}>Đóng</Button>
          ) : (
            <>
              <Button variant="outline" disabled={busy} onClick={close}>
                Hủy
              </Button>
              <Button disabled={busy || invalid} onClick={() => void save()}>
                Duyệt {eligible.length} yêu cầu
              </Button>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-4 text-sm text-blue-950">
        {result ? (
          <>
            <h2 className="font-bold">
              Đã duyệt {result.filter((r) => r.ok).length}/{result.length} yêu cầu
            </h2>
            {result
              .filter((r) => !r.ok)
              .map((r) => {
                const row = selected.find((x) => x.id === r.id)
                return (
                  <p key={r.id}>
                    {row?.roomLab} · Ghế {row?.seatNumber} · {row?.fullName} —{' '}
                    {r.error === 'REVIEW_REQUIRED'
                      ? 'Có cảnh báo hoặc đề nghị đình chỉ mới. Cần xem xét riêng.'
                      : r.error === 'INCIDENT_NOT_OPEN'
                        ? 'Yêu cầu không còn chờ duyệt.'
                        : r.error === 'EXAM_ENDED'
                          ? 'Đã hết thời gian thi.'
                          : 'Chưa duyệt được. Vui lòng kiểm tra riêng yêu cầu này.'}
                  </p>
                )
              })}
          </>
        ) : (
          <>
            <div className="rounded-xl bg-sky-50 p-3 font-semibold">
              {rooms.size} phòng · {selected.length} đã chọn · {eligible.length} đủ điều kiện
            </div>
            <div className="exam-scroll max-h-52 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200">
              {Array.from(rooms, ([id, group]) => (
                <details key={id} className="bg-white px-3 open:bg-slate-50 open:pb-2">
                  <summary className="cursor-pointer py-2 font-semibold">
                    {group[0].courseCode} · {group[0].roomLab} · {group.length} yêu cầu
                  </summary>
                  {group.map((r) => (
                    <p key={r.id} className="mt-1">
                      #{r.seatNumber} {r.fullName} · {r.reason}
                    </p>
                  ))}
                </details>
              ))}
            </div>
            {excluded.length > 0 && (
              <div className="rounded-lg bg-amber-50 p-3 text-amber-900">
                <h3 className="font-semibold">Cần xem xét riêng ({excluded.length})</h3>
                {excluded.map((r) => (
                  <p key={r.id}>
                    {r.roomLab} · #{r.seatNumber} {r.fullName} ·{' '}
                    {current.get(r.id)?.exclusion || r.exclusion || 'Trạng thái đã thay đổi'}
                  </p>
                ))}
              </div>
            )}
            {eligible.length > 500 && <p role="alert">Chọn tối đa 500 yêu cầu mỗi lần.</p>}
            <TextareaField
              label="Lý do duyệt hàng loạt"
              required
              rows={3}
              maxLength={500}
              value={reason}
              disabled={busy}
              onChange={(e) => setReason(e.target.value)}
            />
            {error && (
              <p role="alert" className="text-rose-800">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </FormDialog>
  )
}
