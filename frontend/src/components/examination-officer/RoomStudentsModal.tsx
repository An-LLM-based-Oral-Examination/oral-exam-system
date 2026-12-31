import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Check, ChevronLeft, ChevronRight, LoaderCircle, Pencil, RefreshCw, Search, Trash2, UserPlus, UsersRound, X } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type { ExamShift, SessionCandidateItem } from '@/types/officialExam.types'
import type { ProctorSeatItem } from '@/types/proctor.types'
import { FormDialog } from '@/design/overlays'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { DEFAULT_SHIFT_CAPACITY } from '@/lib/shiftCapacity'
import { formatRoomLabLabel, getTicketStatusMeta } from './eoFormatters'
import { eoUi } from './eoUi'
import { isPreOpenShift } from './shiftStaffHelpers'

const UNALLOCATED_PAGE_SIZE = 50
const CANDIDATE_SEARCH_DEBOUNCE_MS = 250

interface RoomStudentsModalProps {
  readOnly?: boolean
  checkSetupAccess?: () => Promise<boolean>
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

export function RoomStudentsModal(props: RoomStudentsModalProps) {
  if (!props.open || !props.shift) return null
  return (
    <RoomStudentsModalContent
      key={props.shift.id}
      sessionId={props.sessionId}
      readOnly={props.readOnly ?? false}
      checkSetupAccess={props.checkSetupAccess}
      shift={props.shift}
      shifts={props.shifts ?? []}
      onClose={props.onClose}
      onChanged={props.onChanged}
    />
  )
}

function RoomStudentsModalContent({
  sessionId,
  readOnly,
  checkSetupAccess,
  shift,
  shifts,
  onClose,
  onChanged,
}: {
  sessionId: string
  readOnly: boolean
  checkSetupAccess?: () => Promise<boolean>
  shift: ExamShift
  shifts: ExamShift[]
  onClose: () => void
  onChanged: () => Promise<void> | void
}) {
  const [seats, setSeats] = useState<ProctorSeatItem[]>([])
  const [unallocatedCandidates, setUnallocatedCandidates] = useState<SessionCandidateItem[]>([])
  const [candidateSearch, setCandidateSearch] = useState('')
  const [debouncedCandidateSearch, setDebouncedCandidateSearch] = useState('')
  const [candidatePage, setCandidatePage] = useState(1)
  const [candidateTotalCount, setCandidateTotalCount] = useState(0)
  const [candidatePageSize, setCandidatePageSize] = useState(UNALLOCATED_PAGE_SIZE)
  const [loadingCandidates, setLoadingCandidates] = useState(false)
  const [candidatesError, setCandidatesError] = useState('')
  const [loading, setLoading] = useState(true)
  const [studentCode, setStudentCode] = useState('')
  const [seatNumber, setSeatNumber] = useState('1')
  const [adding, setAdding] = useState(false)
  const [removingTicketId, setRemovingTicketId] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<
    | { action: 'add'; code: string; seatNumber: number }
    | { action: 'remove'; seat: ProctorSeatItem }
    | null
  >(null)
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null)
  const [editTargetShiftId, setEditTargetShiftId] = useState(shift.id)
  const [editSeatNumber, setEditSeatNumber] = useState('')
  const [savingTicketId, setSavingTicketId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const loadEpochRef = useRef(0)
  const candidatesEpochRef = useRef(0)
  const addPendingRef = useRef(false)

  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setReferenceNowMs(Date.now()), 15_000)
    return () => window.clearInterval(timer)
  }, [])
  const maxSeats = shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY
  const isPreOpenEditableShift = useMemo(
    () => !readOnly && isPreOpenShift(shift, referenceNowMs),
    [readOnly, referenceNowMs, shift],
  )

  const transferableShifts = useMemo(() => {
    const map = new Map<string, ExamShift>()
    for (const candidate of shifts) {
      if (candidate.sessionId === shift.sessionId && isPreOpenShift(candidate, referenceNowMs)) {
        map.set(candidate.id, candidate)
      }
    }
    if (isPreOpenEditableShift) {
      map.set(shift.id, shift)
    }
    return Array.from(map.values())
  }, [isPreOpenEditableShift, referenceNowMs, shift, shifts])

  useEffect(() => {
    const trimmed = candidateSearch.trim()
    if (trimmed === debouncedCandidateSearch) return
    const timer = window.setTimeout(
      () => {
        setDebouncedCandidateSearch(trimmed)
        setCandidatePage(1)
      },
      trimmed === '' ? 0 : CANDIDATE_SEARCH_DEBOUNCE_MS,
    )
    return () => window.clearTimeout(timer)
  }, [candidateSearch, debouncedCandidateSearch])

  const loadUnallocatedCandidates = useCallback(
    async (page: number, searchTerm: string) => {
      if (typeof officialExamService.getSessionCandidates !== 'function') {
        setUnallocatedCandidates([])
        setCandidateTotalCount(0)
        return
      }
      const epoch = ++candidatesEpochRef.current
      setLoadingCandidates(true)
      setCandidatesError('')
      try {
        const candidatesResult = await officialExamService.getSessionCandidates(sessionId, {
          allocatedOnly: false,
          search: searchTerm || undefined,
          pageNumber: page,
          pageSize: UNALLOCATED_PAGE_SIZE,
        })
        if (epoch !== candidatesEpochRef.current) return
        const waiting = (candidatesResult?.items ?? []).filter((item) => !item.isAllocated)
        const resolvedPageSize = candidatesResult?.pageSize || UNALLOCATED_PAGE_SIZE
        const resolvedTotal =
          candidatesResult && typeof candidatesResult.totalCount === 'number'
            ? waiting.length === 0 && candidatesResult.unallocatedCount === 0
              ? 0
              : Math.max(waiting.length, candidatesResult.totalCount)
            : waiting.length
        setUnallocatedCandidates(waiting)
        setCandidateTotalCount(resolvedTotal)
        setCandidatePageSize(resolvedPageSize)
        const maxPage = Math.max(1, Math.ceil(resolvedTotal / Math.max(1, resolvedPageSize)))
        if (page > maxPage) {
          setCandidatePage(maxPage)
        }
      } catch (loadCandErr) {
        if (epoch !== candidatesEpochRef.current) return
        setUnallocatedCandidates([])
        setCandidateTotalCount(0)
        setCandidatesError(
          userMessage(loadCandErr, 'Không tải được danh sách thí sinh chưa xếp phòng.'),
        )
      } finally {
        if (epoch === candidatesEpochRef.current) {
          setLoadingCandidates(false)
        }
      }
    },
    [sessionId],
  )

  const loadRoomSeats = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    try {
      const attendanceResult =
        typeof proctorService.getShiftAttendance === 'function'
          ? await proctorService.getShiftAttendance(shift.id)
          : null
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
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      setError(userMessage(loadError, 'Không tải được danh sách thí sinh trong phòng.'))
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [maxSeats, shift.id])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRoomSeats()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [loadRoomSeats])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadUnallocatedCandidates(candidatePage, debouncedCandidateSearch)
    }, 0)
    return () => {
      window.clearTimeout(timer)
      candidatesEpochRef.current += 1
    }
  }, [candidatePage, debouncedCandidateSearch, loadUnallocatedCandidates])

  const candidatePageCount = Math.max(1, Math.ceil(candidateTotalCount / Math.max(1, candidatePageSize)))
  const showCandidateLookup =
    Boolean(candidatesError) ||
    candidateTotalCount > 0 ||
    unallocatedCandidates.length > 0 ||
    candidateSearch.trim().length > 0

  const remainingSeats = Math.max(0, maxSeats - seats.length)
  const canEditTickets = !readOnly && typeof officialExamService.updateTicket === 'function'
  const canDeleteTickets =
    typeof officialExamService.deleteTicket === 'function' && isPreOpenEditableShift
  const isBusy = adding || Boolean(removingTicketId) || Boolean(savingTicketId)

  const syncAfterMutation = async () => {
    try {
      await Promise.all([
        loadRoomSeats(),
        loadUnallocatedCandidates(candidatePage, debouncedCandidateSearch),
      ])
      await Promise.resolve(onChanged())
    } catch (refreshError) {
      const refreshMsg = userMessage(
        refreshError,
        'Thao tác đã lưu thành công nhưng không thể tự làm mới danh sách. Vui lòng bấm Làm mới.',
      )
      setError(refreshMsg)
    }
  }

  const requestAddStudent = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isPreOpenEditableShift || addPendingRef.current || isBusy) return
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
    setConfirmation({ action: 'add', code: normalizedCode, seatNumber: parsedSeat })
  }

  const handleAddStudent = async (normalizedCode: string, parsedSeat: number) => {
    if (!isPreOpenEditableShift || addPendingRef.current || isBusy) return
    addPendingRef.current = true
    setAdding(true)
    setError('')
    let added = false
    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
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
    } finally {
      addPendingRef.current = false
      setAdding(false)
    }
    if (added) {
      await syncAfterMutation()
    }
  }

  const startEditTicket = (seat: ProctorSeatItem) => {
    if (!seat.ticketId || isBusy) return
    setEditingTicketId(seat.ticketId)
    const defaultTargetShift = transferableShifts.find((candidate) => candidate.id === shift.id)
      ?? transferableShifts.find((candidate) => candidate.id !== shift.id)
    setEditTargetShiftId(defaultTargetShift?.id ?? shift.id)
    setEditSeatNumber(defaultTargetShift?.id === shift.id ? String(seat.seatNumber) : '')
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
    if (!canEditTickets || !seat.ticketId || isBusy || typeof officialExamService.updateTicket !== 'function') {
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
    if (!isPreOpenEditableShift) {
      setError('Phòng thi đã mở đề hoặc đã tới giờ bắt đầu nên danh sách thí sinh đã khóa.')
      return
    }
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
      if (checkSetupAccess && !(await checkSetupAccess())) return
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
            `Đã chuyển ${studentLabel} sang phòng ${targetShift.roomLab} · ghế #${updated.seatNumber} (${
              updated.examCode ? `tự đổi sang mã đề ${updated.examCode}` : 'đã cấp mã đề mới'
            }).`,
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
    } finally {
      setSavingTicketId(null)
    }
    if (updatedSucceeded) {
      await syncAfterMutation()
    }
  }

  const handleRemoveTicket = async (seat: ProctorSeatItem) => {
    if (!canDeleteTickets || !seat.ticketId || isBusy || typeof officialExamService.deleteTicket !== 'function') {
      return
    }
    setRemovingTicketId(seat.ticketId)
    setError('')
    let removed = false
    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
      await officialExamService.deleteTicket(seat.ticketId)
      removed = true
      toast.success(`Đã gỡ sinh viên ${seat.studentCode ?? ''} khỏi phòng ${shift.roomLab}.`)
      if (editingTicketId === seat.ticketId) {
        setEditingTicketId(null)
      }
    } catch (removeError) {
      const message = userMessage(removeError, 'Không thể gỡ sinh viên khỏi phòng thi.')
      setError(message)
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
      size="3xl"
      variant="calm"
      icon={UsersRound}
      eyebrow={`${formatRoomLabLabel(shift.roomLab).toUpperCase()} · ${seats.length}/${maxSeats} GHẾ`}
      title={`Thí sinh trong phòng · ${shift.shiftName || formatRoomLabLabel(shift.roomLab)}`}
      busy={isBusy}
      onClose={() => !isBusy && onClose()}
    >
      <div className="space-y-4">
        {isPreOpenEditableShift ? (
          <form
            onSubmit={requestAddStudent}
            className={cn(eoUi.modalSection, 'p-4')}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-semibold text-[#0F2854]">Thêm tay sinh viên vào phòng</p>
              <span className="text-xs font-semibold text-[#1C4D8D] tabular-nums">
                Còn trống {remainingSeats}/{maxSeats} ghế
              </span>
            </div>

            {showCandidateLookup ? (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label
                    htmlFor="manual-room-candidate-select"
                    className="block text-xs font-semibold text-[#334155]"
                  >
                    Chọn nhanh từ thí sinh chưa xếp phòng ({candidateTotalCount} SV)
                  </label>
                  {candidatePageCount > 1 ? (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#475569]">
                      <button
                        type="button"
                        aria-label="Trang trước danh sách thí sinh chưa xếp phòng"
                        disabled={loadingCandidates || candidatePage <= 1 || isBusy}
                        onClick={() => setCandidatePage((current) => Math.max(1, current - 1))}
                        className={cn(eoUi.btnOutline, 'h-7 px-2 text-xs')}
                      >
                        <ChevronLeft className="size-3.5" aria-hidden="true" />
                        Trước
                      </button>
                      <span className="font-mono">
                        Trang {candidatePage}/{candidatePageCount}
                      </span>
                      <button
                        type="button"
                        aria-label="Trang sau danh sách thí sinh chưa xếp phòng"
                        disabled={loadingCandidates || candidatePage >= candidatePageCount || isBusy}
                        onClick={() =>
                          setCandidatePage((current) => Math.min(candidatePageCount, current + 1))
                        }
                        className={cn(eoUi.btnOutline, 'h-7 px-2 text-xs')}
                      >
                        Sau
                        <ChevronRight className="size-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                </div>

                <label className="relative block">
                  <span className="sr-only">Tìm thí sinh chưa xếp phòng theo MSSV hoặc họ tên</span>
                  <Search
                    className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-[#64748B]"
                    aria-hidden="true"
                  />
                  <input
                    id="manual-room-candidate-search"
                    type="search"
                    aria-label="Tìm thí sinh chưa xếp phòng"
                    placeholder="Tìm thí sinh chưa xếp phòng theo MSSV hoặc họ tên…"
                    value={candidateSearch}
                    disabled={isBusy || remainingSeats <= 0}
                    onChange={(event) => setCandidateSearch(event.target.value)}
                    className={cn(eoUi.inputField, 'h-9 min-h-9 pl-8 text-xs')}
                  />
                </label>

                {candidatesError ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                  >
                    <span>{candidatesError}</span>
                    <button
                      type="button"
                      disabled={loadingCandidates || isBusy}
                      onClick={() =>
                        void loadUnallocatedCandidates(candidatePage, debouncedCandidateSearch)
                      }
                      className={cn(eoUi.btnOutline, 'h-7 px-2.5 text-xs')}
                    >
                      <RefreshCw className={cn('size-3', loadingCandidates && 'animate-spin')} />
                      Thử lại
                    </button>
                  </div>
                ) : null}

                <FilterDropMenu
                  id="manual-room-candidate-select"
                  label="Chọn nhanh từ thí sinh chưa xếp phòng"
                  value={
                    unallocatedCandidates.some(
                      (candidate) =>
                        candidate.studentCode.toUpperCase() === studentCode.trim().toUpperCase(),
                    )
                      ? studentCode.trim().toUpperCase()
                      : ''
                  }
                  disabled={loading || loadingCandidates || isBusy || remainingSeats <= 0}
                  options={[
                    {
                      value: '',
                      label: loadingCandidates
                        ? 'Đang tìm thí sinh chưa xếp phòng…'
                        : candidatesError
                          ? 'Không tải được danh sách — vui lòng nhập MSSV bên dưới'
                          : unallocatedCandidates.length === 0
                            ? 'Không tìm thấy thí sinh chưa xếp phòng khớp từ khóa'
                            : '-- Chọn thí sinh chưa có phòng hoặc nhập MSSV bên dưới --',
                    },
                    ...unallocatedCandidates.map((candidate) => ({
                      value: candidate.studentCode,
                      label: `${candidate.studentCode} · ${candidate.fullName}`,
                    })),
                  ]}
                  onChange={(nextStudentCode) => {
                    setStudentCode(nextStudentCode)
                    if (error) setError('')
                  }}
                  buttonClassName="h-10"
                  wrapOptions
                />
              </div>
            ) : null}

            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,1fr)_120px_auto] sm:items-end">
              <label htmlFor="manual-room-student-code" className="grid gap-1.5 text-xs font-semibold text-[#334155]">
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
                  className={eoUi.inputField}
                />
              </label>

              <label htmlFor="manual-room-seat-number" className="grid gap-1.5 text-xs font-semibold text-[#334155]">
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
                  className={eoUi.inputField}
                />
              </label>

              <button
                type="submit"
                disabled={loading || isBusy || remainingSeats <= 0}
                className={eoUi.btnPrimary}
              >
                {adding ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <UserPlus className="size-4" />
                )}
                Xếp vào phòng
              </button>
            </div>
            <p className="mt-2.5 text-xs text-[#64748B]">
              Có thể xếp sinh viên vào phòng ngay cả khi chưa bàn giao bộ đề; sau khi Trưởng Bộ môn
              bàn giao đề, nhấn &ldquo;Phát bộ đề&rdquo; để gán đề cho cả phòng.
            </p>
          </form>
        ) : (
          <p className={cn(eoUi.insetBox, 'px-3.5 py-2.5 text-xs font-medium text-[#1E3A5F]')}>
            {readOnly ? 'Chỉ xem danh sách thí sinh trong phòng.' : shift.isExamPublished
              ? 'Ca thi đã mở đề cho thí sinh, không thể thêm thí sinh mới.'
              : 'Ca thi đã mở, đã kết thúc hoặc đã hủy, không thể thêm thí sinh mới.'}
          </p>
        )}

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#64748B]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" /> Đang tải danh sách thí sinh trong phòng…
          </div>
        ) : seats.length === 0 ? (
          <EmptyState
            compact
            icon={UsersRound}
            title="Phòng chưa có thí sinh"
            description={readOnly ? 'Chưa có thí sinh được xếp vào phòng này.' : 'Nhập MSSV hoặc chọn sinh viên ở khung trên để xếp tay vào phòng thi này.'}
          />
        ) : (
          <div className={cn(eoUi.innerCard, 'overflow-x-auto')}>
            <table className="w-full min-w-0 table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[8%]" />
                <col className="w-[14%]" />
                <col className="w-[23%]" />
                <col className="w-[11%]" />
                <col className="w-[19%]" />
                <col className="w-[25%]" />
              </colgroup>
              <thead className={eoUi.tableHead}>
                <tr>
                  <th className="whitespace-nowrap px-2.5 py-2.5 text-center">Ghế</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5">MSSV</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5">Họ tên</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 text-center">Mã đề</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 text-center">Trạng thái</th>
                  <th className="whitespace-nowrap px-2.5 py-2.5 text-center">Thao tác</th>
                </tr>
              </thead>
              <tbody className={eoUi.tableBody}>
                {seats.map((seat) => {
                  const ticketStatus = getTicketStatusMeta(seat.status ?? 'SCHEDULED')
                  const isScheduledUntouched =
                    Boolean(seat.ticketId) &&
                    (seat.status ?? '').toUpperCase() === 'SCHEDULED' &&
                    !seat.deviceId
                  const editable =
                    canEditTickets &&
                    isScheduledUntouched &&
                    isPreOpenEditableShift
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
                          eoUi.tableRow,
                          editable && !isBusy && !isEditingThisRow && 'cursor-pointer',
                        )}
                      >
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-center font-semibold text-[#0F2854] tabular-nums">
                          {seat.seatNumber}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 font-mono text-xs font-semibold text-[#1C4D8D]">
                          {seat.studentCode || '—'}
                        </td>
                        <td className="break-words px-2.5 py-2.5 font-medium text-[#0F2854]">
                          {seat.fullName || 'Chưa cập nhật'}
                        </td>
                        <td
                          className="break-all px-2.5 py-2.5 text-center font-mono text-xs font-medium text-[#1C4D8D]"
                          title={seat.examCode ?? undefined}
                        >
                          {seat.examCode || '—'}
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-center">
                          <span className={cn(ticketStatus.chipClass, 'whitespace-nowrap')}>
                            {ticketStatus.label}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2.5 py-2.5 text-center">
                          {editable || removable ? (
                            <div
                              data-row-click-ignore="true"
                              className="inline-flex flex-nowrap items-center justify-center gap-1.5"
                            >
                              {editable ? (
                                <button
                                  type="button"
                                  aria-expanded={isEditingThisRow}
                                  disabled={isBusy}
                                  onClick={() =>
                                    isEditingThisRow ? cancelEditTicket() : startEditTicket(seat)
                                  }
                                  className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-2.5 text-xs whitespace-nowrap')}
                                >
                                  <Pencil className="size-3.5" />
                                  {isEditingThisRow
                                    ? 'Đang sửa'
                                    : 'Sửa'}
                                </button>
                              ) : null}
                              {removable ? (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => setConfirmation({ action: 'remove', seat })}
                                  className={cn(eoUi.btnDangerOutline, 'h-8 shrink-0 px-2.5 text-xs whitespace-nowrap')}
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
                            <span className="text-xs font-medium text-[#64748B]">—</span>
                          )}
                        </td>
                      </tr>

                      {isEditingThisRow ? (
                        <tr className="bg-[#F4F9FD]">
                          <td colSpan={6} className="px-3.5 py-3">
                            <form
                              noValidate
                              onSubmit={(event) => void handleSaveTicketEdit(seat, event)}
                            >
                              <div className="flex flex-wrap items-end gap-3">
                                {transferableShifts.length > 1 ||
                                !transferableShifts.some((candidate) => candidate.id === shift.id) ? (
                                  <label
                                    htmlFor={`edit-ticket-shift-${seat.ticketId}`}
                                    className="grid min-w-[200px] flex-1 gap-1.5 text-xs font-semibold text-[#334155]"
                                  >
                                    Chuyển phòng
                                    <FilterDropMenu
                                      id={`edit-ticket-shift-${seat.ticketId}`}
                                      label={`Chuyển phòng cho sinh viên ${seat.studentCode}`}
                                      disabled={isBusy}
                                      value={editTargetShiftId}
                                      options={transferableShifts.map((candidate) => {
                                        const capacity =
                                          candidate.maxSeats ?? DEFAULT_SHIFT_CAPACITY
                                        const isCurrent = candidate.id === shift.id
                                        const occupied = isCurrent
                                          ? seats.length
                                          : (candidate.assignedTicketsCount ?? 0)
                                        const isFull = !isCurrent && occupied >= capacity
                                        return {
                                          value: candidate.id,
                                          label: `${candidate.roomLab} · ${candidate.shiftName}`,
                                          description: `${occupied}/${capacity} ghế${isCurrent ? ' · Phòng hiện tại' : ''}${isFull ? ' · Đã đầy' : ''}`,
                                          disabled: isFull,
                                        }
                                      })}
                                      onChange={(nextShiftId) => {
                                        setEditTargetShiftId(nextShiftId)
                                        setEditSeatNumber(
                                          nextShiftId === shift.id ? String(seat.seatNumber) : '',
                                        )
                                        if (error) setError('')
                                      }}
                                      className="min-w-[200px] flex-1"
                                      buttonClassName="h-10"
                                      wrapOptions
                                    />
                                  </label>
                                ) : (
                                  <div className="min-w-[160px] text-xs font-medium text-[#475569]">
                                    Phòng hiện tại:{' '}
                                    <strong className="font-semibold text-[#0F2854]">
                                      {formatRoomLabLabel(shift.roomLab)}
                                    </strong>
                                  </div>
                                )}

                                <label
                                  htmlFor={`edit-ticket-seat-${seat.ticketId}`}
                                  className="grid w-36 gap-1.5 text-xs font-semibold text-[#334155]"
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
                                    className={eoUi.inputField}
                                  />
                                </label>

                                <div className="flex items-center gap-2">
                                  <button
                                    type="submit"
                                    disabled={isBusy}
                                    className={eoUi.btnPrimary}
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
                                    className={eoUi.btnOutline}
                                  >
                                    <X className="size-3.5" />
                                    Hủy
                                  </button>
                                </div>
                              </div>
                              {isChangingRoom && selectedTargetShift ? (
                                <p className="mt-2 text-xs text-[#64748B]">
                                  Để trống ô số ghế nếu muốn hệ thống tự xếp ghế trống đầu tiên tại{' '}
                                  {formatRoomLabLabel(selectedTargetShift.roomLab)}.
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
      {confirmation && (
        <ConfirmDialog
          title={confirmation.action === 'add' ? 'Xếp thí sinh vào phòng?' : 'Gỡ thí sinh khỏi phòng?'}
          tone={confirmation.action === 'add' ? 'info' : 'danger'}
          message={confirmation.action === 'add'
            ? `Xếp thí sinh ${confirmation.code} vào ghế số ${confirmation.seatNumber}, ${formatRoomLabLabel(shift.roomLab)}?`
            : `Gỡ thí sinh ${confirmation.seat.studentCode || confirmation.seat.fullName || ''} khỏi ghế số ${confirmation.seat.seatNumber}, ${formatRoomLabLabel(shift.roomLab)}?`}
          cancelLabel="Hủy"
          confirmLabel={confirmation.action === 'add' ? 'Xác nhận xếp vào phòng' : 'Xác nhận gỡ'}
          onCancel={() => setConfirmation(null)}
          onConfirm={() => {
            setConfirmation(null)
            if (confirmation.action === 'add') {
              void handleAddStudent(confirmation.code, confirmation.seatNumber)
            } else {
              void handleRemoveTicket(confirmation.seat)
            }
          }}
        />
      )}
    </FormDialog>
  )
}
