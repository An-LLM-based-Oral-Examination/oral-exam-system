import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, ChevronDown, LoaderCircle, UserCog } from 'lucide-react'
import './reassignStaff.css'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type { ExamShift, ReassignExamShiftStaffResponse } from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { formatEoTimeRange, formatRoomLabLabel } from './eoFormatters'
import {
  collectBusyScheduleForWindow,
  mergeBusyScheduleSources,
  resolveShiftStaffPools,
  type BusyScheduleSourceShift,
} from './shiftStaffHelpers'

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
  existingShifts?: readonly BusyScheduleSourceShift[]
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

function StaffField({
  id,
  label,
  currentName,
  candidates,
  value,
  excludedId,
  disabled,
  locked,
  conflicts,
  onChange,
}: {
  id: string
  label: string
  currentName?: string | null
  candidates: ShiftStaffCandidate[]
  value: string
  excludedId: string
  disabled: boolean
  locked?: boolean
  conflicts: Map<string, string>
  onChange: (value: string) => void
}) {
  const selected = candidates.find((item) => item.userId === value)
  const conflict = conflicts.get(value)
  const role = id === 'reassign-shift-proctor' ? 'Giám thị' : 'Giám khảo'
  const statusId = id + '-status'
  return (
    <div className="grid min-w-0 items-start gap-x-4 gap-y-1 text-sm text-[#0F2854] sm:grid-cols-[11rem_minmax(0,1fr)]">
      <label htmlFor={id} className="min-w-0 font-semibold sm:pt-1">
        {label} *
        <span
          className="mt-1 block truncate text-xs font-normal text-slate-600"
          title={currentName ?? undefined}
        >
          Hiện tại · {currentName || 'Chưa phân công'}
        </span>
      </label>
      <div className="min-w-0">
        <div className="relative">
          <select
            id={id}
            title={[selected?.fullName, selected?.detail].filter(Boolean).join(' · ')}
            value={value}
            disabled={disabled}
            onKeyDown={(event) => {
              if (
                event.key === 'Escape' &&
                globalThis.CSS?.supports?.('selector(select:open)') &&
                event.currentTarget.matches(':open')
              )
                event.stopPropagation()
            }}
            onChange={(event) => onChange(event.target.value)}
            aria-describedby={statusId}
            className="eo-staff-select h-14 w-full cursor-pointer appearance-none rounded-xl border border-blue-300 bg-white px-3 text-transparent focus-visible:outline-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:bg-slate-100"
          >
            <option value="">Chọn {role}</option>
            {[false, true].map((isBusy) => {
              const group = candidates.filter((item) => conflicts.has(item.userId) === isBusy)
              return group.length ? (
                <optgroup
                  key={String(isBusy)}
                  label={isBusy ? 'Trùng lịch' : 'Chưa ghi nhận trùng lịch'}
                >
                  {group.map((candidate) => (
                    <option
                      key={candidate.userId}
                      value={candidate.userId}
                      disabled={candidate.userId === excludedId}
                    >
                      {candidate.fullName}
                      {candidate.detail ? ' · ' + candidate.detail : ''}
                    </option>
                  ))}
                </optgroup>
              ) : null
            })}
          </select>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center justify-between gap-2 px-3"
          >
            <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
              <div className="truncate font-semibold">{selected?.fullName || 'Chọn ' + role}</div>
              {selected?.detail && (
                <div className="min-w-0 truncate text-right text-xs text-slate-600">
                  {selected.detail}
                </div>
              )}
            </div>
            {!disabled && <ChevronDown className="size-4 shrink-0 text-blue-800" />}
          </div>
        </div>
        <div
          id={statusId}
          aria-live="polite"
          className="mt-1 flex h-9 min-w-0 items-center text-xs"
        >
          {locked ? (
            <span className="text-slate-600">
              Ca thi đã kết thúc: Giám thị coi thi được giữ cố định.
            </span>
          ) : conflict ? (
            <span
              title={conflict}
              className="flex w-full items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1.5 text-amber-900"
            >
              <AlertTriangle className="size-3.5 shrink-0" />
              <span className="truncate">
                {conflict.includes('cách <')
                  ? `Chưa đủ 15 phút chuyển ca · ${conflict}`
                  : `Đang bận ca khác cùng giờ · ${conflict}`}
              </span>
            </span>
          ) : null}
        </div>
      </div>
    </div>
  )
}

const EMPTY_STAFF_CONFLICTS = new Map<string, string>()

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
  const [loadedShifts, setLoadedShifts] = useState<readonly BusyScheduleSourceShift[]>(
    existingShifts ?? [],
  )
  const [loadingPools, setLoadingPools] = useState(true)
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
        const shiftsPromise: Promise<BusyScheduleSourceShift[]> =
          existingShifts && existingShifts.length > 0
            ? Promise.resolve([...existingShifts])
            : typeof officialExamService.getShifts === 'function'
              ? officialExamService
                  .getShifts()
                  .then((rows) => mergeBusyScheduleSources(rows, []))
                  .catch(() => [] as BusyScheduleSourceShift[])
              : Promise.resolve([] as BusyScheduleSourceShift[])

        const shiftsList = await shiftsPromise
        if (!active) return
        if (!existingShifts || existingShifts.length === 0) {
          setLoadedShifts(shiftsList)
        }

        const pools = await resolveShiftStaffPools(
          target.courseId ?? '',
          target.semesterId ?? '',
          shiftsList as ExamShift[],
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
      const successMessage = isCompletedShift
        ? `Đã đổi giám khảo hậu kiểm: ${result.examinerName || 'mới'}.`
        : `Đã cập nhật nhân sự ca thi: Giám thị ${result.proctorName || 'mới'} · Giám khảo ${result.examinerName || 'mới'}.`
      toast.success(successMessage)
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
      size="xl"
      variant="calm"
      icon={UserCog}
      contextName={target.shiftName || undefined}
      title={isCompletedShift ? 'Đổi giám khảo hậu kiểm' : 'Đổi Giám thị / Giám khảo'}
      nested
      busy={busy}
      onClose={handleClose}
      footer={
        <DialogFooter variant="calm">
          <div
            className="flex h-10 min-w-0 items-center overflow-y-auto text-xs sm:flex-1"
            aria-live="polite"
          >
            {error ? (
              <div role="alert" className="max-h-full font-medium text-rose-700">
                {error}
              </div>
            ) : loadingPools ? (
              <div className="flex items-center gap-2 text-slate-600">
                <LoaderCircle className="size-3.5 animate-spin" />
                Đang tải danh sách nhân sự…
              </div>
            ) : null}
          </div>
          <button
            type="button"
            className={cn(eoUi.btnOutline, 'enabled:hover:translate-y-0')}
            onClick={handleClose}
            disabled={busy}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="eo-reassign-shift-staff-form"
            disabled={busy || loadingPools}
            className={cn(eoUi.btnPrimary, 'min-w-48 enabled:hover:translate-y-0')}
          >
            {busy ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : (
              <UserCog className="size-4" />
            )}
            {busy ? 'Đang lưu…' : 'Lưu thay đổi nhân sự'}
          </button>
        </DialogFooter>
      }
    >
      <form
        id="eo-reassign-shift-staff-form"
        noValidate
        onSubmit={handleSubmit}
        className="space-y-3"
      >
        <div className="flex flex-wrap justify-between gap-2 rounded-xl bg-sky-50 px-4 py-3 text-sm font-medium text-[#1E3A5F]">
          <strong>{formatRoomLabLabel(target.roomLab)}</strong>
          <span className="tabular-nums">
            {formatEoTimeRange(target.startTime, target.endTime)}
          </span>
        </div>

        <StaffField
          id="reassign-shift-proctor"
          label="Giám thị coi thi"
          currentName={target.proctorName}
          candidates={proctorOptions}
          value={proctorUserId}
          excludedId={examinerUserId}
          disabled={busy || isCompletedShift}
          locked={isCompletedShift}
          conflicts={busySchedule.busyProctorLabels}
          onChange={(value) => {
            setProctorUserId(value)
            setError('')
          }}
        />
        <StaffField
          id="reassign-shift-examiner"
          label="Giám khảo hậu kiểm"
          currentName={target.examinerName}
          candidates={examinerOptions}
          value={examinerUserId}
          excludedId={proctorUserId}
          disabled={busy}
          conflicts={EMPTY_STAFF_CONFLICTS}
          onChange={(value) => {
            setExaminerUserId(value)
            setError('')
          }}
        />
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
            rows={2}
            maxLength={550}
            disabled={busy}
            className={cn(eoUi.textareaField, 'h-20 resize-none py-2')}
            placeholder="Nhập lý do thay đổi nếu cần"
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
