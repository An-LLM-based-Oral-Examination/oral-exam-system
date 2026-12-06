import { useRef, useState, type FormEvent } from 'react'
import { Building2, LoaderCircle, Plus, Wand2 } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import { getDefaultShiftWindow, getLocalTodayDate } from './shiftStaffHelpers'
import { ShiftTimeRangePicker } from './ShiftTimeRangePicker'

interface RoomDraftRow {
  roomLab: string
  maxSeats: string
  proctorUserId: string
  examinerUserId: string
}

interface BatchShiftCreatorModalProps {
  open: boolean
  sessionId: string
  defaultExamDate?: string
  recommendedRooms: number
  proctors: ShiftStaffCandidate[]
  examiners: ShiftStaffCandidate[]
  onClose: () => void
  onCreated: () => Promise<void> | void
}

function buildInitialRooms(count: number): RoomDraftRow[] {
  const safeCount = Math.max(1, Math.min(50, count))
  return Array.from({ length: safeCount }, (_, index) => ({
    roomLab: `Phòng ${101 + index}`,
    maxSeats: String(DEFAULT_SHIFT_CAPACITY),
    proctorUserId: '',
    examinerUserId: '',
  }))
}

export function BatchShiftCreatorModal({
  open,
  sessionId,
  defaultExamDate,
  recommendedRooms,
  proctors,
  examiners,
  onClose,
  onCreated,
}: BatchShiftCreatorModalProps) {
  const todayLocal = getLocalTodayDate()
  const baseDate = defaultExamDate?.slice(0, 10) || todayLocal
  const initialWindow =
    baseDate === todayLocal
      ? getDefaultShiftWindow(undefined, 90)
      : { startTime: `${baseDate}T08:00`, endTime: `${baseDate}T09:30` }
  const [shiftGroupName, setShiftGroupName] = useState('Ca 1 - Sáng')
  const [startTime, setStartTime] = useState(initialWindow.startTime)
  const [endTime, setEndTime] = useState(initialWindow.endTime)
  const initialRoomCount = Math.max(1, Math.min(50, recommendedRooms || 1))
  const [rooms, setRooms] = useState<RoomDraftRow[]>(() => buildInitialRooms(initialRoomCount))
  const [roomCountInput, setRoomCountInput] = useState(() => String(initialRoomCount))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [autoFillNotice, setAutoFillNotice] = useState('')
  const submitPendingRef = useRef(false)

  const applyRoomCount = (nextCount: number, syncInput = true) => {
    const safeCount = Math.max(1, Math.min(50, nextCount))
    setRooms((current) => {
      if (safeCount === current.length) return current
      if (safeCount < current.length) return current.slice(0, safeCount)
      const added = Array.from({ length: safeCount - current.length }, (_, offset) => ({
        roomLab: `Phòng ${101 + current.length + offset}`,
        maxSeats: String(DEFAULT_SHIFT_CAPACITY),
        proctorUserId: '',
        examinerUserId: '',
      }))
      return [...current, ...added]
    })
    if (syncInput) {
      setRoomCountInput(String(safeCount))
    }
    if (autoFillNotice) setAutoFillNotice('')
  }

  const autoFillStaff = () => {
    const usedStaff = new Set<string>()
    rooms.forEach((room) => {
      if (room.proctorUserId) usedStaff.add(room.proctorUserId)
      if (room.examinerUserId) usedStaff.add(room.examinerUserId)
    })

    let filledSlots = 0
    let remainingEmptySlots = 0

    const nextRooms = rooms.map((room, idx) => {
      let nextProctor = room.proctorUserId
      let nextExaminer = room.examinerUserId
      if (!nextProctor) {
        const picked = proctors.find(
          (candidate) => !usedStaff.has(candidate.userId) && candidate.userId !== nextExaminer,
        )
        if (picked) {
          nextProctor = picked.userId
          usedStaff.add(picked.userId)
          filledSlots += 1
        } else {
          remainingEmptySlots += 1
        }
      }
      if (!nextExaminer) {
        const picked = examiners.find(
          (candidate) => !usedStaff.has(candidate.userId) && candidate.userId !== nextProctor,
        )
        if (picked) {
          nextExaminer = picked.userId
          usedStaff.add(picked.userId)
          filledSlots += 1
        } else {
          remainingEmptySlots += 1
        }
      }
      return {
        ...room,
        roomLab: room.roomLab.trim() || `Phòng ${101 + idx}`,
        proctorUserId: nextProctor,
        examinerUserId: nextExaminer,
      }
    })

    setRooms(nextRooms)
    if (error) setError('')

    if (remainingEmptySlots > 0) {
      setAutoFillNotice(
        `Đã tự điền ${filledSlots} vị trí. Còn ${remainingEmptySlots} vị trí chưa đủ Giám thị/Giám khảo khả dụng không trùng nhau — bạn có thể chọn thủ công.`,
      )
    } else if (filledSlots > 0) {
      setAutoFillNotice('Đã tự điền đầy đủ Giám thị và Giám khảo không trùng nhau cho tất cả các phòng.')
    } else {
      setAutoFillNotice('Tất cả các phòng đã có đủ Giám thị và Giám khảo.')
    }
  }

  const updateRoom = <K extends keyof RoomDraftRow>(
    index: number,
    key: K,
    value: RoomDraftRow[K],
  ) => {
    setRooms((current) =>
      current.map((room, idx) => (idx === index ? { ...room, [key]: value } : room)),
    )
    if (error) setError('')
    if (autoFillNotice) setAutoFillNotice('')
  }

  const validateRooms = (): string => {
    if (!shiftGroupName.trim()) return 'Vui lòng nhập tên nhóm ca thi.'
    const startMs = startTime ? new Date(startTime).getTime() : Number.NaN
    const endMs = endTime ? new Date(endTime).getTime() : Number.NaN
    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      return 'Thời gian kết thúc phải sau thời gian bắt đầu.'
    }
    const seenRooms = new Set<string>()
    const seenStaff = new Set<string>()
    for (let i = 0; i < rooms.length; i += 1) {
      const room = rooms[i]
      const lab = room.roomLab.trim()
      if (!lab) return `Phòng #${i + 1}: vui lòng nhập tên phòng thi.`
      const normalizedLab = lab.toLowerCase()
      if (seenRooms.has(normalizedLab)) return `Phòng "${lab}" bị trùng trong cùng khung giờ.`
      seenRooms.add(normalizedLab)

      const seatCheck = validateShiftCapacityInput(room.maxSeats)
      if (seatCheck.error || seatCheck.value === null) {
        return `Phòng "${lab}": sức chứa mỗi phòng phải từ ${MIN_SHIFT_CAPACITY} đến ${MAX_SHIFT_CAPACITY} ghế.`
      }
      if (!room.proctorUserId || !room.examinerUserId) {
        return `Phòng "${lab}": bắt buộc chọn cả Giám thị và Giám khảo từ danh sách.`
      }
      if (room.proctorUserId === room.examinerUserId) {
        return `Phòng "${lab}": Giám thị và Giám khảo không được là cùng một người.`
      }
      if (seenStaff.has(room.proctorUserId)) {
        return `Phòng "${lab}": Giám thị đã được phân công ở phòng khác trong cùng khung giờ.`
      }
      seenStaff.add(room.proctorUserId)
      if (seenStaff.has(room.examinerUserId)) {
        return `Phòng "${lab}": Giám khảo đã được phân công ở phòng khác trong cùng khung giờ.`
      }
      seenStaff.add(room.examinerUserId)
    }
    return ''
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (submitPendingRef.current || busy) return
    const validationError = validateRooms()
    if (validationError) {
      setError(validationError)
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const response = await officialExamService.batchOpenShifts(sessionId, {
        shiftGroupName: shiftGroupName.trim(),
        startTime: new Date(startTime).toISOString(),
        endTime: new Date(endTime).toISOString(),
        rooms: rooms.map((room) => ({
          roomLab: room.roomLab.trim(),
          maxSeats:
            validateShiftCapacityInput(room.maxSeats).value ?? DEFAULT_SHIFT_CAPACITY,
          proctorUserId: room.proctorUserId,
          examinerUserId: room.examinerUserId,
        })),
      })
      toast.success(
        `Đã tạo ${response.createdRoomCount} phòng thi (${response.totalCapacityCreated} ghế).`,
      )
      await Promise.resolve(onCreated())
      onClose()
    } catch (submitError) {
      const message = userMessage(submitError, 'Không thể tạo thêm phòng thi.')
      setError(message)
      toast.error(message)
    } finally {
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={open}
      align="center"
      size="xl"
      variant="calm"
      icon={Building2}
      eyebrow="TẠO THÊM PHÒNG THI"
      title="Tạo ca với nhiều phòng thi"
      busy={busy}
      onClose={() => !busy && onClose()}
      footer={
        <DialogFooter variant="calm">
          <button
            type="button"
            className={ds.outlineButton}
            disabled={busy}
            onClick={onClose}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="eo-batch-shift-form"
            disabled={busy}
            className={ds.primaryButton}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}
            {busy ? 'Đang mở phòng…' : `Mở ${rooms.length} phòng thi`}
          </button>
        </DialogFooter>
      }
    >
      <form id="eo-batch-shift-form" onSubmit={handleSubmit} className="space-y-3">
        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
          >
            {error}
          </div>
        ) : null}

        <div className="space-y-3">
          <label className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]">
            Tên ca thi *
            <input
              required
              aria-label="Tên ca thi"
              className={ds.field}
              value={shiftGroupName}
              onChange={(event) => setShiftGroupName(event.target.value)}
              placeholder="Ví dụ: Ca 1 - Sáng"
            />
          </label>
          <ShiftTimeRangePicker
            startLabel="Giờ bắt đầu *"
            endLabel="Giờ kết thúc *"
            startAriaLabel="Giờ bắt đầu nhóm ca"
            endAriaLabel="Giờ kết thúc nhóm ca"
            startTime={startTime}
            endTime={endTime}
            mode="create"
            disabled={busy}
            onChange={(nextStart, nextEnd) => {
              setStartTime(nextStart)
              setEndTime(nextEnd)
              if (error) setError('')
            }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-[#0F2854]">
              Số phòng (đề xuất {Math.max(1, recommendedRooms)} phòng):
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {[1, 2, 3, 4, 5, 6].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyRoomCount(preset)}
                  className={cn(
                    'h-8 min-w-9 rounded-lg border px-2.5 text-xs font-bold transition',
                    rooms.length === preset
                      ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                      : 'border-[#7290B0] bg-white text-[#1C4D8D] hover:border-[#1C4D8D] hover:bg-[#eaf4fc]',
                  )}
                >
                  {preset}
                </button>
              ))}
              <input
                type="number"
                min={1}
                max={50}
                step={1}
                aria-label="Số lượng phòng"
                className={cn(ds.field, 'h-8 w-20 text-center text-xs font-bold')}
                value={roomCountInput}
                onChange={(event) => {
                  const raw = event.target.value
                  setRoomCountInput(raw)
                  const trimmed = raw.trim()
                  if (!trimmed) return
                  const parsed = Number(trimmed)
                  if (Number.isInteger(parsed) && parsed >= 1 && parsed <= 50) {
                    applyRoomCount(parsed, false)
                  }
                }}
                onBlur={() => {
                  const trimmed = roomCountInput.trim()
                  if (!trimmed) {
                    setRoomCountInput(String(rooms.length))
                    return
                  }
                  const parsed = Number(trimmed)
                  if (!Number.isFinite(parsed)) {
                    setRoomCountInput(String(rooms.length))
                    return
                  }
                  applyRoomCount(Math.trunc(parsed))
                }}
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busy || (proctors.length === 0 && examiners.length === 0)}
            onClick={autoFillStaff}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#eef7fd] disabled:opacity-50"
          >
            <Wand2 className="size-3.5" aria-hidden="true" />
            Tự điền nhanh Giám thị &amp; Giám khảo
          </button>
        </div>

        {autoFillNotice ? (
          <p
            role="status"
            className="rounded-xl border border-[#b7e4cf] bg-[#effaf6] px-3.5 py-2 text-xs font-semibold text-[#146c54]"
          >
            {autoFillNotice}
          </p>
        ) : null}

        <div className="space-y-2">
          {rooms.map((room, index) => (
            <div
              key={index}
              className="grid gap-2.5 rounded-xl border border-[#9EB7D2] bg-white p-2.5 sm:grid-cols-[1.1fr_90px_1.3fr_1.3fr]"
            >
              <label className="grid gap-1 text-[11px] font-bold text-[#1E3A5F]">
                Phòng #{index + 1} *
                <input
                  required
                  aria-label={`Tên phòng ${index + 1}`}
                  className={cn(ds.field, 'h-9 text-xs')}
                  value={room.roomLab}
                  onChange={(event) => updateRoom(index, 'roomLab', event.target.value)}
                />
              </label>

              <label className="grid gap-1 text-[11px] font-bold text-[#1E3A5F]">
                Ghế ({MIN_SHIFT_CAPACITY}–{MAX_SHIFT_CAPACITY})
                <input
                  required
                  type="number"
                  min={MIN_SHIFT_CAPACITY}
                  max={MAX_SHIFT_CAPACITY}
                  step={1}
                  aria-label={`Sức chứa phòng ${index + 1}`}
                  className={cn(ds.field, 'h-9 text-xs')}
                  value={room.maxSeats}
                  onChange={(event) => updateRoom(index, 'maxSeats', event.target.value)}
                  onBlur={() => {
                    if (!room.maxSeats.trim()) {
                      updateRoom(index, 'maxSeats', String(DEFAULT_SHIFT_CAPACITY))
                    }
                  }}
                />
              </label>

              <label className="grid gap-1 text-[11px] font-bold text-[#1E3A5F]">
                Giám thị phòng {index + 1} *
                <select
                  required
                  aria-label={`Giám thị phòng ${index + 1}`}
                  className={cn(ds.field, 'h-9 text-xs')}
                  value={room.proctorUserId}
                  onChange={(event) => updateRoom(index, 'proctorUserId', event.target.value)}
                >
                  <option value="">Chọn Giám thị</option>
                  {proctors.map((candidate) => {
                    const takenIdx = rooms.findIndex(
                      (other, otherIdx) =>
                        otherIdx !== index &&
                        (other.proctorUserId === candidate.userId ||
                          other.examinerUserId === candidate.userId),
                    )
                    return (
                      <option
                        key={candidate.userId}
                        value={candidate.userId}
                        disabled={candidate.userId === room.examinerUserId || takenIdx !== -1}
                      >
                        {candidate.fullName}
                        {candidate.detail ? ` · ${candidate.detail}` : ''}
                        {takenIdx !== -1 ? ` (Đã coi Phòng #${takenIdx + 1})` : ''}
                      </option>
                    )
                  })}
                </select>
              </label>

              <label className="grid gap-1 text-[11px] font-bold text-[#1E3A5F]">
                Giám khảo phòng {index + 1} *
                <select
                  required
                  aria-label={`Giám khảo phòng ${index + 1}`}
                  className={cn(ds.field, 'h-9 text-xs')}
                  value={room.examinerUserId}
                  onChange={(event) => updateRoom(index, 'examinerUserId', event.target.value)}
                >
                  <option value="">Chọn Giám khảo</option>
                  {examiners.map((candidate) => {
                    const takenIdx = rooms.findIndex(
                      (other, otherIdx) =>
                        otherIdx !== index &&
                        (other.examinerUserId === candidate.userId ||
                          other.proctorUserId === candidate.userId),
                    )
                    return (
                      <option
                        key={candidate.userId}
                        value={candidate.userId}
                        disabled={candidate.userId === room.proctorUserId || takenIdx !== -1}
                      >
                        {candidate.fullName}
                        {candidate.detail ? ` · ${candidate.detail}` : ''}
                        {takenIdx !== -1 ? ` (Đã chấm Phòng #${takenIdx + 1})` : ''}
                      </option>
                    )
                  })}
                </select>
              </label>
            </div>
          ))}
        </div>
      </form>
    </FormDialog>
  )
}
