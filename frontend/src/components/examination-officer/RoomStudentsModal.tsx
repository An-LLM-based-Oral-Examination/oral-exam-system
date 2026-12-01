import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Check, LoaderCircle, Pencil, Trash2, UserPlus, UsersRound, X } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type { ExamShift, SessionCandidateItem } from '@/types/officialExam.types'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { DEFAULT_SHIFT_CAPACITY } from '@/lib/shiftCapacity'
import { getTicketStatusMeta } from './eoFormatters'

interface RoomStudentsModalProps {
  open: boolean
  sessionId: string
  shift: ExamShift | null
  shifts?: ExamShift[]
  onClose: () => void
  onChanged: () => Promise<void> | void
}

function findNextAvailableSeat(occupiedSeats: ProctorSeatItem[], maxSeats: number): number {
  const occupied = new Set(occupiedSeats.map((seat) => seat.seatNumber))
  for (let seat = 1; seat <= maxSeats; seat += 1) {
    if (!occupied.has(seat)) return seat
  }
  return maxSeats
}

function isShiftBeforeStart(shift: ExamShift): boolean {
  const startMs = Date.parse(shift.startTime)
  return Number.isFinite(startMs) && startMs > Date.now()
}

function isPreOpenShift(shift: ExamShift): boolean {
  return (
    !shift.isExamPublished &&
    shift.status.trim().toLowerCase() === 'scheduled' &&
    isShiftBeforeStart(shift)
  )
}

export function RoomStudentsModal(props: RoomStudentsModalProps) {
  if (!props.open || !props.shift) return null
  return (
    <RoomStudentsModalContent
      key={props.shift.id}
      sessionId={props.sessionId}
      shift={props.shift}
      shifts={props.shifts ?? []}
      onClose={props.onClose}
      onChanged={props.onChanged}
    />
  )
}

function RoomStudentsModalContent({
  sessionId,
  shift,
  shifts,
  onClose,
  onChanged,
}: {
  sessionId: string
  shift: ExamShift
  shifts: ExamShift[]
  onClose: () => void
  onChanged: () => Promise<void> | void
}) {
  const [seats, setSeats] = useState<ProctorSeatItem[]>([])
  const [unallocatedCandidates, setUnallocatedCandidates] = useState<SessionCandidateItem[]>([])
  const [loading, setLoading] = useState(true)
  const [studentCode, setStudentCode] = useState('')
  const [seatNumber, setSeatNumber] = useState('1')
  const [adding, setAdding] = useState(false)
  const [removingTicketId, setRemovingTicketId] = useState<string | null>(null)
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null)
  const [editTargetShiftId, setEditTargetShiftId] = useState(shift.id)
  const [editSeatNumber, setEditSeatNumber] = useState('')
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const loadEpochRef = useRef(0)

  const maxSeats = shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY
  const isShiftAssignable = useMemo(() => {
    const status = shift.status.trim().toLowerCase()
    return status !== 'cancelled' && status !== 'completed'
  }, [shift.status])

  const isPreOpenEditableShift = isPreOpenShift(shift)

  const transferableShifts = useMemo(() => {
    const map = new Map<string, ExamShift>()
    for (const candidate of shifts) {
      if (candidate.sessionId === shift.sessionId && isPreOpenShift(candidate)) {
        map.set(candidate.id, candidate)
      }
    }
    if (isPreOpenEditableShift) {
      map.set(shift.id, shift)
    }
    return Array.from(map.values())
  }, [isPreOpenEditableShift, shift, shifts])

  const loadRoomData = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    try {
      const [attendanceResult, candidatesResult] = await Promise.all([
        typeof proctorService.getShiftAttendance === 'function'
          ? proctorService.getShiftAttendance(shift.id)
          : Promise.resolve(null),
        typeof officialExamService.getSessionCandidates === 'function'
          ? officialExamService
              .getSessionCandidates(sessionId, { allocatedOnly: false, pageNumber: 1, pageSize: 100 })
              .catch(() => null)
          : Promise.resolve(null),
      ])
      if (epoch !== loadEpochRef.current) return
      const occupiedSeats = (attendanceResult?.seats ?? [])
        .filter((seat) => seat.isOccupied && Boolean(seat.ticketId))
        .sort((a, b) => a.seatNumber - b.seatNumber)
      setSeats(occupiedSeats)
      setSeatNumber(String(findNextAvailableSeat(occupiedSeats, maxSeats)))
      setEditingTicketId((current) => {
        if (!current) return null
        const match = occupiedSeats.find((item) => item.ticketId === current)
        const stillEditable =
          Boolean(match) &&
          (match?.status ?? '').toUpperCase() === 'SCHEDULED' &&
          !match?.deviceId
        return stillEditable ? current : null
      })
      const waiting = (candidatesResult?.items ?? []).filter((item) => !item.isAllocated)
      setUnallocatedCandidates(waiting)
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      setError(userMessage(loadError, 'Không tải được danh sách thí sinh trong phòng.'))
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [maxSeats, sessionId, shift.id])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRoomData()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [loadRoomData])

  const remainingSeats = Math.max(0, maxSeats - seats.length)
  const canEditTickets =
    typeof officialExamService.updateTicket === 'function' && isPreOpenEditableShift
  const canDeleteTickets =
    typeof officialExamService.deleteTicket === 'function' && isPreOpenEditableShift
  const isBusy = adding || Boolean(removingTicketId) || Boolean(savingTicketId)

  const syncAfterMutation = async () => {
    try {
      await loadRoomData()
      await Promise.resolve(onChanged())
    } catch (refreshError) {
      const refreshMsg = userMessage(
        refreshError,
        'Thao tác đã lưu thành công nhưng không thể tự làm mới danh sách. Vui lòng bấm Làm mới.',
      )
      setError(refreshMsg)
    }
  }

  const handleAddStudent = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (isBusy) return
    const normalizedCode = studentCode.trim().toUpperCase()
    const parsedSeat = Number(seatNumber)
    if (!normalizedCode) {
      setError('Vui lòng chọn hoặc nhập mã sinh viên cần thêm vào phòng.')
      return
    }
    if (!Number.isInteger(parsedSeat) || parsedSeat < 1 || parsedSeat > maxSeats) {
      setError(`Số ghế phải từ 1 đến ${maxSeats}.`)
      return
    }
    if (remainingSeats <= 0) {
      setError('Phòng thi đã đủ số ghế tối đa.')
      return
    }
    setAdding(true)
    setError('')
    let added = false
    try {
      await officialExamService.assignTicket({
        shiftId: shift.id,
        studentCode: normalizedCode,
        seatNumber: parsedSeat,
        ipAddress: null,
        allowWithoutExamSet: true,
      })
      added = true
      toast.success(`Đã xếp sinh viên ${normalizedCode} vào ghế #${parsedSeat} (${shift.roomLab}).`)
      setStudentCode('')
    } catch (assignError) {
      const message = userMessage(assignError, 'Không thể thêm sinh viên vào phòng thi.')
      setError(message)
      toast.error(message)
    } finally {
      setAdding(false)
    }
    if (added) {
      await syncAfterMutation()
    }
  }

  const startEditTicket = (seat: ProctorSeatItem) => {
    if (!seat.ticketId || isBusy) return
    setEditingTicketId(seat.ticketId)
    setEditTargetShiftId(shift.id)
    setEditSeatNumber(String(seat.seatNumber))
    setError('')
  }

  const cancelEditTicket = () => {
    if (savingTicketId) return
    setEditingTicketId(null)
    setEditTargetShiftId(shift.id)
    setEditSeatNumber('')
    setError('')
  }

  const handleSaveTicketEdit = async (seat: ProctorSeatItem, event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    if (!seat.ticketId || isBusy || typeof officialExamService.updateTicket !== 'function') {
      return
    }
    const targetShift = transferableShifts.find((candidate) => candidate.id === editTargetShiftId)
    if (!targetShift) {
      setError(
        'Phòng thi đích vừa thay đổi trạng thái hoặc không còn khả dụng. Vui lòng chọn lại phòng khác.',
      )
      return
    }

    const isRoomChange = targetShift.id !== shift.id
    const targetMaxSeats = targetShift.maxSeats ?? DEFAULT_SHIFT_CAPACITY
    const trimmedSeat = editSeatNumber.trim()

    let parsedSeat: number | null = null
    if (trimmedSeat !== '') {
      const candidateSeat = Number(trimmedSeat)
      if (!Number.isInteger(candidateSeat) || candidateSeat < 1 || candidateSeat > targetMaxSeats) {
        setError(`Số ghế phải từ 1 đến ${targetMaxSeats} của phòng ${targetShift.roomLab}.`)
        return
      }
      parsedSeat = candidateSeat
    } else if (!isRoomChange) {
      setError(`Vui lòng nhập số ghế từ 1 đến ${targetMaxSeats}.`)
      return
    }

    if (!isRoomChange && parsedSeat === seat.seatNumber) {
      cancelEditTicket()
      return
    }

    setSavingTicketId(seat.ticketId)
    setError('')
    let updatedSucceeded = false
    try {
      const updated = await officialExamService.updateTicket(seat.ticketId, {
        targetShiftId: targetShift.id,
        seatNumber: parsedSeat,
      })
      updatedSucceeded = true
      const studentLabel = seat.studentCode || 'thí sinh'
      if (isRoomChange) {
        if (seat.examSetId && !updated.examSetId) {
          toast.info(
            `Đã chuyển ${studentLabel} sang phòng ${targetShift.roomLab} · ghế #${updated.seatNumber}. Bộ đề cũ bị trùng ở phòng mới nên đã tạm gỡ — hãy bấm "Phát bộ đề" tại phòng đích.`,
          )
        } else if (seat.examSetId && updated.examSetId && updated.examSetId !== seat.examSetId) {
          toast.success(
            `Đã chuyển ${studentLabel} sang phòng ${targetShift.roomLab} · ghế #${updated.seatNumber} (tự đổi sang bộ đề ${updated.setCode || 'mới'}).`,
          )
        } else {
          toast.success(
            `Đã chuyển ${studentLabel} sang phòng ${targetShift.roomLab} · ghế #${updated.seatNumber}.`,
          )
        }
      } else {
        toast.success(
          `Đã đổi ${studentLabel} sang ghế #${updated.seatNumber} (${shift.roomLab}).`,
        )
      }
      setEditingTicketId(null)
      setEditTargetShiftId(shift.id)
      setEditSeatNumber('')
    } catch (updateError) {
      const message = userMessage(updateError, 'Không thể cập nhật vị trí sinh viên.')
      setError(message)
      toast.error(message)
    } finally {
      setSavingTicketId(null)
    }
    if (updatedSucceeded) {
      await syncAfterMutation()
    }
  }

  const handleRemoveTicket = async (seat: ProctorSeatItem) => {
    if (!seat.ticketId || isBusy || typeof officialExamService.deleteTicket !== 'function') {
      return
    }
    setRemovingTicketId(seat.ticketId)
    setError('')
    let removed = false
    try {
      await officialExamService.deleteTicket(seat.ticketId)
      removed = true
      toast.success(`Đã gỡ sinh viên ${seat.studentCode ?? ''} khỏi phòng ${shift.roomLab}.`)
      if (editingTicketId === seat.ticketId) {
        setEditingTicketId(null)
      }
    } catch (removeError) {
      const message = userMessage(removeError, 'Không thể gỡ sinh viên khỏi phòng thi.')
      setError(message)
      toast.error(message)
    } finally {
      setRemovingTicketId(null)
    }
    if (removed) {
      await syncAfterMutation()
    }
  }

  return (
    <FormDialog
      open
      align="center"
      size="lg"
      variant="calm"
      icon={UsersRound}
      eyebrow={`PHÒNG ${shift.roomLab.toUpperCase()} · ${seats.length}/${maxSeats} GHẾ`}
      title={`Thí sinh trong phòng · ${shift.shiftName || shift.roomLab}`}
      busy={isBusy}
      onClose={() => !isBusy && onClose()}
      footer={
        <DialogFooter variant="calm" className="justify-end">
          <button
            type="button"
            className={ds.outlineButton}
            onClick={onClose}
            disabled={isBusy}
          >
            Đóng
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-4">
        {isShiftAssignable ? (
          <form
            onSubmit={(event) => void handleAddStudent(event)}
            className="rounded-xl border border-[#bcd6ef] bg-[#F4FBFD] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#0F2854]">Thêm tay sinh viên vào phòng</p>
              <span className="text-xs font-semibold text-[#1C4D8D]">
                Còn trống {remainingSeats}/{maxSeats} ghế
              </span>
            </div>

            {unallocatedCandidates.length > 0 ? (
              <div className="mt-3">
                <label
                  htmlFor="manual-room-candidate-select"
                  className="block text-xs font-bold text-[#0F2854]"
                >
                  Chọn nhanh từ thí sinh chưa xếp phòng ({unallocatedCandidates.length} SV)
                </label>
                <select
                  id="manual-room-candidate-select"
                  value={
                    unallocatedCandidates.some(
                      (candidate) =>
                        candidate.studentCode.toUpperCase() === studentCode.trim().toUpperCase(),
                    )
                      ? studentCode.trim().toUpperCase()
                      : ''
                  }
                  disabled={loading || isBusy || remainingSeats <= 0}
                  onChange={(event) => {
                    setStudentCode(event.target.value)
                    if (error) setError('')
                  }}
                  className={`${ds.field} mt-1.5`}
                >
                  <option value="">-- Chọn thí sinh chưa có phòng hoặc nhập MSSV bên dưới --</option>
                  {unallocatedCandidates.map((candidate) => (
                    <option key={candidate.studentId} value={candidate.studentCode}>
                      {candidate.studentCode} · {candidate.fullName}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px_auto] sm:items-end">
              <label htmlFor="manual-room-student-code" className="grid gap-1 text-xs font-bold text-[#0F2854]">
                Mã sinh viên (MSSV) *
                <input
                  id="manual-room-student-code"
                  type="text"
                  maxLength={20}
                  disabled={loading || isBusy || remainingSeats <= 0}
                  placeholder="Ví dụ: SE180123"
                  value={studentCode}
                  onChange={(event) => {
                    setStudentCode(event.target.value)
                    if (error) setError('')
                  }}
                  className={ds.field}
                />
              </label>

              <label htmlFor="manual-room-seat-number" className="grid gap-1 text-xs font-bold text-[#0F2854]">
                Số ghế *
                <input
                  id="manual-room-seat-number"
                  type="number"
                  min={1}
                  max={maxSeats}
                  disabled={loading || isBusy || remainingSeats <= 0}
                  value={seatNumber}
                  onChange={(event) => {
                    setSeatNumber(event.target.value)
                    if (error) setError('')
                  }}
                  className={ds.field}
                />
              </label>

              <button
                type="submit"
                disabled={loading || isBusy || remainingSeats <= 0}
                className={ds.primaryButton}
              >
                {adding ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <UserPlus className="size-4" />
                )}
                Xếp vào phòng
              </button>
            </div>
            <p className="mt-2 text-xs font-medium text-[#1E3A5F]">
              Có thể xếp sinh viên vào phòng ngay cả khi chưa bàn giao bộ đề; sau khi Trưởng Bộ môn
              bàn giao đề, nhấn &ldquo;Phát bộ đề&rdquo; để gán đề cho cả phòng.
            </p>
          </form>
        ) : (
          <p className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-2.5 text-xs font-semibold text-[#1E3A5F]">
            Ca thi đã kết thúc hoặc đã hủy, không thể thêm thí sinh mới.
          </p>
        )}

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
          >
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#1E3A5F]">
            <LoaderCircle className="size-4 animate-spin" /> Đang tải danh sách thí sinh trong phòng…
          </div>
        ) : seats.length === 0 ? (
          <EmptyState
            compact
            icon={UsersRound}
            title="Phòng chưa có thí sinh"
            description="Nhập MSSV hoặc chọn sinh viên ở khung trên để xếp tay vào phòng thi này."
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-[#CBD8E6]">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
                <tr>
                  <th className="px-3.5 py-2.5">Ghế</th>
                  <th className="px-3.5 py-2.5">MSSV</th>
                  <th className="px-3.5 py-2.5">Họ tên</th>
                  <th className="px-3.5 py-2.5">Trạng thái</th>
                  <th className="px-3.5 py-2.5 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#CBD8E6] bg-white">
                {seats.map((seat) => {
                  const ticketStatus = getTicketStatusMeta(seat.status ?? 'SCHEDULED')
                  const isScheduledUntouched =
                    Boolean(seat.ticketId) &&
                    (seat.status ?? '').toUpperCase() === 'SCHEDULED' &&
                    !seat.deviceId
                  const editable = canEditTickets && isScheduledUntouched
                  const removable = canDeleteTickets && isScheduledUntouched
                  const isEditingThisRow =
                    editable && Boolean(seat.ticketId && editingTicketId === seat.ticketId)
                  const selectedTargetShift = transferableShifts.find(
                    (candidate) => candidate.id === editTargetShiftId,
                  )
                  const selectedTargetMaxSeats =
                    selectedTargetShift?.maxSeats ?? DEFAULT_SHIFT_CAPACITY
                  const isChangingRoom = Boolean(
                    selectedTargetShift && selectedTargetShift.id !== shift.id,
                  )

                  return (
                    <Fragment key={seat.ticketId ?? seat.seatNumber}>
                      <tr
                        onClick={(event) => {
                          if (!editable || isBusy || isEditingThisRow || shouldIgnoreRowClick(event)) {
                            return
                          }
                          startEditTicket(seat)
                        }}
                        className={cn(
                          'transition-colors',
                          editable && !isBusy && !isEditingThisRow && 'cursor-pointer hover:bg-[#EEF6FD]',
                        )}
                      >
                        <td className="px-3.5 py-2.5 font-bold text-[#0F2854]">#{seat.seatNumber}</td>
                        <td className="px-3.5 py-2.5 font-mono text-xs font-bold text-[#1C4D8D]">
                          {seat.studentCode || '—'}
                        </td>
                        <td className="px-3.5 py-2.5 font-medium text-[#0F2854]">
                          {seat.fullName || 'Chưa cập nhật'}
                        </td>
                        <td className="px-3.5 py-2.5">
                          <span className={ticketStatus.chipClass}>{ticketStatus.label}</span>
                        </td>
                        <td className="px-3.5 py-2.5 text-right">
                          {editable || removable ? (
                            <div
                              data-row-click-ignore="true"
                              className="inline-flex items-center justify-end gap-1.5"
                            >
                              {editable ? (
                                <button
                                  type="button"
                                  aria-expanded={isEditingThisRow}
                                  disabled={isBusy}
                                  onClick={() =>
                                    isEditingThisRow ? cancelEditTicket() : startEditTicket(seat)
                                  }
                                  className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#1C4D8D] hover:bg-[#F4FBFD] disabled:opacity-50"
                                >
                                  <Pencil className="size-3.5" />
                                  {isEditingThisRow ? 'Đang sửa' : 'Sửa'}
                                </button>
                              ) : null}
                              {removable ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleRemoveTicket(seat)}
                                  className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-500 bg-white px-2.5 text-xs font-bold text-[#a43d4b] hover:bg-[#fdecec] disabled:opacity-50"
                                >
                                  {removingTicketId === seat.ticketId ? (
                                    <LoaderCircle className="size-3.5 animate-spin" />
                                  ) : (
                                    <Trash2 className="size-3.5" />
                                  )}
                                  Gỡ
                                </button>
                              ) : null}
                            </div>
                          ) : (
                            <span className="text-xs font-medium text-[#1E3A5F]">—</span>
                          )}
                        </td>
                      </tr>

                      {isEditingThisRow ? (
                        <tr className="bg-[#F4FBFD]">
                          <td colSpan={5} className="px-3.5 py-3">
                            <form
                              noValidate
                              onSubmit={(event) => void handleSaveTicketEdit(seat, event)}
                            >
                              <div className="flex flex-wrap items-end gap-3">
                                {transferableShifts.length > 1 ? (
                                  <label
                                    htmlFor={`edit-ticket-shift-${seat.ticketId}`}
                                    className="grid min-w-[200px] flex-1 gap-1 text-xs font-bold text-[#0F2854]"
                                  >
                                    Chuyển phòng
                                    <select
                                      id={`edit-ticket-shift-${seat.ticketId}`}
                                      disabled={isBusy}
                                      value={editTargetShiftId}
                                      onChange={(event) => {
                                        const nextShiftId = event.target.value
                                        setEditTargetShiftId(nextShiftId)
                                        setEditSeatNumber(
                                          nextShiftId === shift.id ? String(seat.seatNumber) : '',
                                        )
                                        if (error) setError('')
                                      }}
                                      className={ds.field}
                                    >
                                      {transferableShifts.map((candidate) => {
                                        const capacity =
                                          candidate.maxSeats ?? DEFAULT_SHIFT_CAPACITY
                                        const isCurrent = candidate.id === shift.id
                                        const occupied = isCurrent
                                          ? seats.length
                                          : (candidate.assignedTicketsCount ?? 0)
                                        const isFull = !isCurrent && occupied >= capacity
                                        return (
                                          <option
                                            key={candidate.id}
                                            value={candidate.id}
                                            disabled={isFull}
                                          >
                                            {candidate.roomLab} · {candidate.shiftName} ({occupied}/
                                            {capacity} ghế)
                                            {isCurrent ? ' · Phòng hiện tại' : ''}
                                            {isFull ? ' · Đã đầy' : ''}
                                          </option>
                                        )
                                      })}
                                    </select>
                                  </label>
                                ) : (
                                  <div className="min-w-[160px] text-xs font-semibold text-[#1E3A5F]">
                                    Phòng hiện tại:{' '}
                                    <strong className="text-[#0F2854]">{shift.roomLab}</strong>
                                  </div>
                                )}

                                <label
                                  htmlFor={`edit-ticket-seat-${seat.ticketId}`}
                                  className="grid w-36 gap-1 text-xs font-bold text-[#0F2854]"
                                >
                                  {isChangingRoom ? 'Số ghế (tùy chọn)' : 'Số ghế mới *'}
                                  <input
                                    id={`edit-ticket-seat-${seat.ticketId}`}
                                    type="number"
                                    min={1}
                                    max={selectedTargetMaxSeats}
                                    disabled={isBusy}
                                    placeholder={
                                      isChangingRoom ? 'Tự chọn ghế' : String(seat.seatNumber)
                                    }
                                    value={editSeatNumber}
                                    onChange={(event) => {
                                      setEditSeatNumber(event.target.value)
                                      if (error) setError('')
                                    }}
                                    className={ds.field}
                                  />
                                </label>

                                <div className="flex items-center gap-2">
                                  <button
                                    type="submit"
                                    disabled={isBusy}
                                    className={ds.primaryButton}
                                  >
                                    {savingTicketId === seat.ticketId ? (
                                      <LoaderCircle className="size-3.5 animate-spin" />
                                    ) : (
                                      <Check className="size-3.5" />
                                    )}
                                    Lưu thay đổi
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={cancelEditTicket}
                                    className={ds.outlineButton}
                                  >
                                    <X className="size-3.5" />
                                    Hủy
                                  </button>
                                </div>
                              </div>
                              {isChangingRoom && selectedTargetShift ? (
                                <p className="mt-2 text-xs font-medium text-[#1E3A5F]">
                                  Để trống ô số ghế nếu muốn hệ thống tự xếp ghế trống đầu tiên tại
                                  phòng {selectedTargetShift.roomLab}.
                                </p>
                              ) : null}
                            </form>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </FormDialog>
  )
}
