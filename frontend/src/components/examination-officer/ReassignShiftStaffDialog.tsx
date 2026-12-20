import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, LoaderCircle, UserCog } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type { ExamShift, ReassignExamShiftStaffResponse } from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { formatEoTimeRange, formatRoomLabLabel } from './eoFormatters'
import { collectBusyScheduleForWindow, resolveShiftStaffPools } from './shiftStaffHelpers'

const MAX_REASSIGN_REASON_LENGTH = 500

export interface ReassignShiftStaffTarget {
  shiftId: string
  shiftName: string
  roomLab: string
  shiftStatus?: string | null
  courseId?: string | null
  semesterId?: string | null
  startTime: string
  endTime: string
  proctorUserId?: string | null
  proctorName?: string | null
  examinerUserId?: string | null
  examinerName?: string | null
}

export interface ReassignShiftStaffDialogProps {
  open: boolean
  target: ReassignShiftStaffTarget | null
  existingShifts?: readonly (ExamShift & { courseCode?: string | null })[]
  initialProctors?: ShiftStaffCandidate[]
  initialExaminers?: ShiftStaffCandidate[]
  onClose: () => void
  onReassigned: (result: ReassignExamShiftStaffResponse) => Promise<void> | void
}

export function ReassignShiftStaffDialog(props: ReassignShiftStaffDialogProps) {
  if (!props.open || !props.target) return null
  return (
    <ReassignShiftStaffDialogContent
      key={props.target.shiftId}
      open={props.open}
      target={props.target}
      existingShifts={props.existingShifts}
      initialProctors={props.initialProctors}
      initialExaminers={props.initialExaminers}
      onClose={props.onClose}
      onReassigned={props.onReassigned}
    />
  )
}

function mergeWithCurrentCandidate(
  pool: ShiftStaffCandidate[],
  currentId?: string | null,
  currentName?: string | null,
  fallbackLabel?: string,
): ShiftStaffCandidate[] {
  if (!currentId || pool.some((item) => item.userId === currentId)) {
    return pool
  }
  return [
    {
      userId: currentId,
      fullName: currentName?.trim() || fallbackLabel || 'Nhân sự hiện tại',
      detail: 'Đang phụ trách ca này',
    },
    ...pool,
  ]
}

function ReassignShiftStaffDialogContent({
  open,
  target,
  existingShifts,
  initialProctors,
  initialExaminers,
  onClose,
  onReassigned,
}: Omit<ReassignShiftStaffDialogProps, 'target'> & { target: ReassignShiftStaffTarget }) {
  const [proctors, setProctors] = useState<ShiftStaffCandidate[]>(initialProctors ?? [])
  const [examiners, setExaminers] = useState<ShiftStaffCandidate[]>(initialExaminers ?? [])
  const [loadedShifts, setLoadedShifts] = useState<
    readonly (ExamShift & { courseCode?: string | null })[]
  >(existingShifts ?? [])
  const [loadingPools, setLoadingPools] = useState(false)
  const [proctorUserId, setProctorUserId] = useState(target.proctorUserId ?? '')
  const [examinerUserId, setExaminerUserId] = useState(target.examinerUserId ?? '')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pendingRef = useRef(false)

  useEffect(() => {
    let active = true
    const loadContext = async () => {
      setLoadingPools(true)
      try {
        const shiftsPromise: Promise<ExamShift[]> =
          existingShifts && existingShifts.length > 0
            ? Promise.resolve([...existingShifts])
            : typeof officialExamService.getShifts === 'function'
              ? officialExamService.getShifts().catch(() => [] as ExamShift[])
              : Promise.resolve([] as ExamShift[])

        const shiftsList = await shiftsPromise
        if (!active) return
        if (!existingShifts || existingShifts.length === 0) {
          setLoadedShifts(shiftsList)
        }

        const pools = await resolveShiftStaffPools(
          target.courseId ?? '',
          target.semesterId ?? '',
          shiftsList,
        )
        if (!active) return
        if (pools.proctors.length > 0 || !initialProctors?.length) {
          setProctors(pools.proctors)
        }
        if (pools.examiners.length > 0 || !initialExaminers?.length) {
          setExaminers(pools.examiners)
        }
      } catch {
        // Giữ danh sách hiện có nếu tải bổ sung thất bại.
      } finally {
        if (active) setLoadingPools(false)
      }
    }

    void loadContext()
    return () => {
      active = false
    }
  }, [existingShifts, initialExaminers, initialProctors, target.courseId, target.semesterId])

  const proctorOptions = useMemo(
    () =>
      mergeWithCurrentCandidate(
        proctors,
        target.proctorUserId,
        target.proctorName,
        'Giám thị hiện tại',
      ),
    [proctors, target.proctorName, target.proctorUserId],
  )

  const examinerOptions = useMemo(
    () =>
      mergeWithCurrentCandidate(
        examiners,
        target.examinerUserId,
        target.examinerName,
        'Giám khảo hiện tại',
      ),
    [examiners, target.examinerName, target.examinerUserId],
  )

  const busySchedule = useMemo(
    () =>
      collectBusyScheduleForWindow(
        existingShifts && existingShifts.length > 0 ? existingShifts : loadedShifts,
        target.startTime,
        target.endTime,
        target.shiftId,
      ),
    [existingShifts, loadedShifts, target.endTime, target.shiftId, target.startTime],
  )

  const handleClose = () => {
    if (pendingRef.current || busy) return
    onClose()
  }

  const isCompletedShift = (target.shiftStatus ?? '').trim().toLowerCase() === 'completed'

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (pendingRef.current || busy) return

    const nextProctor = isCompletedShift
      ? (target.proctorUserId ?? proctorUserId).trim()
      : proctorUserId.trim()
    const nextExaminer = examinerUserId.trim()
    const trimmedReason = reason.trim()

    if (!isCompletedShift && !nextProctor) {
      setError('Vui lòng chọn Giám thị cho ca thi.')
      return
    }
    if (!nextExaminer) {
      setError('Vui lòng chọn Giám khảo cho ca thi.')
      return
    }
    if (nextProctor && nextProctor === nextExaminer) {
      setError('Giám thị và Giám khảo trong cùng một phòng thi phải là hai người khác nhau.')
      return
    }
    if (trimmedReason.length > MAX_REASSIGN_REASON_LENGTH) {
      setError(`Lý do điều chỉnh nhân sự không được vượt quá ${MAX_REASSIGN_REASON_LENGTH} ký tự.`)
      return
    }

    pendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await officialExamService.reassignShiftStaff(target.shiftId, {
        proctorUserId: nextProctor,
        examinerUserId: nextExaminer,
        reason: trimmedReason || null,
      })
      toast.success(
        `Đã cập nhật nhân sự ca thi: Giám thị ${result.proctorName || 'mới'} · Giám khảo ${result.examinerName || 'mới'}.`,
      )
      await Promise.resolve(onReassigned(result))
      onClose()
    } catch (submitError) {
      const message = userMessage(submitError, 'Không thể điều chỉnh Giám thị / Giám khảo ca thi.')
      setError(message)
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      open={open}
      align="center"
      size="md"
      variant="calm"
      icon={UserCog}
      eyebrow="ĐIỀU CHỈNH NHÂN SỰ CA THI"
      title="Đổi Giám thị / Giám khảo"
      busy={busy}
      onClose={handleClose}
      footer={
        <DialogFooter variant="calm">
          <button
            type="button"
            className={eoUi.btnOutline}
            onClick={handleClose}
            disabled={busy}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="eo-reassign-shift-staff-form"
            disabled={busy || loadingPools}
            className={eoUi.btnPrimary}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <UserCog className="size-4" />}
            {busy ? 'Đang lưu…' : 'Lưu thay đổi nhân sự'}
          </button>
        </DialogFooter>
      }
    >
      <form
        id="eo-reassign-shift-staff-form"
        noValidate
        onSubmit={handleSubmit}
        className="space-y-4"
      >
        <div className={cn(eoUi.insetBox, 'p-3.5 text-xs text-[#1E3A5F]')}>
          <p className="font-semibold text-[#0F2854]">
            {target.shiftName || target.shiftId} · {formatRoomLabLabel(target.roomLab)}
          </p>
          <p className="mt-1 font-medium tabular-nums">{formatEoTimeRange(target.startTime, target.endTime)}</p>
          <p className="mt-1.5 text-[11px] font-medium">
            Hiện tại: Giám thị{' '}
            <strong className="font-semibold text-[#0F2854]">{target.proctorName || 'Chưa phân công'}</strong> ·
            Giám khảo{' '}
            <strong className="font-semibold text-[#0F2854]">{target.examinerName || 'Chưa phân công'}</strong>
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
          >
            {error}
          </div>
        ) : null}

        {loadingPools ? (
          <div className="flex items-center gap-2 text-xs font-medium text-[#64748B]">
            <LoaderCircle className="size-3.5 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            Đang tải danh sách Giám thị &amp; Giám khảo khả dụng…
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label
            className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#334155]"
            htmlFor="reassign-shift-proctor"
          >
            Giám thị coi thi *
            <select
              id="reassign-shift-proctor"
              className={cn(
                eoUi.selectField,
                isCompletedShift && 'cursor-not-allowed bg-[#F1F5F9] text-[#64748B]',
              )}
              value={proctorUserId}
              disabled={busy || isCompletedShift}
              onChange={(event) => {
                setProctorUserId(event.target.value)
                if (error) setError('')
              }}
            >
              <option value="">Chọn Giám thị</option>
              {proctorOptions.map((candidate) => (
                <option
                  key={candidate.userId}
                  value={candidate.userId}
                  disabled={candidate.userId === examinerUserId}
                >
                  {candidate.fullName}
                  {candidate.detail ? ` · ${candidate.detail}` : ''}
                  {busySchedule.busyStaffIds.has(candidate.userId)
                    ? ' — Bận ca khác cùng giờ'
                    : ''}
                </option>
              ))}
            </select>
            {isCompletedShift ? (
              <span className="text-[11px] font-medium text-[#64748B]">
                Ca thi đã kết thúc: Giám thị coi thi được giữ cố định, chỉ có thể thay đổi Giám khảo hậu kiểm.
              </span>
            ) : null}
            {proctorUserId && busySchedule.busyStaffLabels.get(proctorUserId) ? (
              <span className="flex items-start gap-1 text-[11px] font-medium text-amber-800">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                <span>
                  Đang bận ca khác cùng giờ ({busySchedule.busyStaffLabels.get(proctorUserId)})
                </span>
              </span>
            ) : null}
          </label>

          <label
            className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#334155]"
            htmlFor="reassign-shift-examiner"
          >
            Giám khảo hậu kiểm *
            <select
              id="reassign-shift-examiner"
              className={eoUi.selectField}
              value={examinerUserId}
              disabled={busy}
              onChange={(event) => {
                setExaminerUserId(event.target.value)
                if (error) setError('')
              }}
            >
              <option value="">Chọn Giám khảo</option>
              {examinerOptions.map((candidate) => (
                <option
                  key={candidate.userId}
                  value={candidate.userId}
                  disabled={candidate.userId === proctorUserId}
                >
                  {candidate.fullName}
                  {candidate.detail ? ` · ${candidate.detail}` : ''}
                  {busySchedule.busyStaffIds.has(candidate.userId)
                    ? ' — Bận ca khác cùng giờ'
                    : ''}
                </option>
              ))}
            </select>
            {examinerUserId && busySchedule.busyStaffLabels.get(examinerUserId) ? (
              <span className="flex items-start gap-1 text-[11px] font-medium text-amber-800">
                <AlertTriangle className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                <span>
                  Đang bận ca khác cùng giờ ({busySchedule.busyStaffLabels.get(examinerUserId)})
                </span>
              </span>
            ) : null}
          </label>
        </div>

        <label
          className="grid gap-1.5 text-xs font-semibold text-[#334155]"
          htmlFor="reassign-shift-reason"
        >
          <span className="flex items-center justify-between gap-2">
            <span>Lý do điều chỉnh nhân sự (tùy chọn)</span>
            <span className="font-mono text-[11px] text-[#64748B]">
              {reason.trim().length}/{MAX_REASSIGN_REASON_LENGTH}
            </span>
          </span>
          <textarea
            id="reassign-shift-reason"
            rows={3}
            maxLength={550}
            disabled={busy}
            className={cn(eoUi.textareaField, 'min-h-20 py-2')}
            placeholder="Ví dụ: Giảng viên phụ trách bận đột xuất, phân công giảng viên thay thế để tiếp tục hậu kiểm."
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              if (error) setError('')
            }}
          />
        </label>
      </form>
    </FormDialog>
  )
}
