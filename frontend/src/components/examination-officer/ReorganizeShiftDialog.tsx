import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  GitFork,
  LoaderCircle,
  Merge,
  RefreshCw,
  Trash2,
  Wand2,
} from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type {
  BusyScheduleShift,
  DissolveStudentMode,
  ExamShift,
  ReorganizeRoomOverride,
  ReorganizeRoomPreview,
  ReorganizeSessionShiftsRequest,
  ReorganizeSessionShiftsResponse,
  ReorganizeShiftOperation,
} from '@/types/officialExam.types'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { ExamRoomSelect } from './ExamRoomSelect'
import { cn } from '@/lib/utils'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { DEFAULT_SHIFT_CAPACITY, MAX_SHIFT_CAPACITY } from '@/lib/shiftCapacity'
import { eoUi } from './eoUi'
import { formatEoTimeRange, formatRoomLabLabel } from './eoFormatters'
import { ShiftTimeRangePicker } from './ShiftTimeRangePicker'
import {
  groupShiftsIntoShiftGroups,
  addMinutesToLocalDateTime,
  doTimeRangesOverlap,
  formatLocalDateTimeInput,
  getDefaultShiftWindow,
  isWithinTurnaroundGap,
  MIN_SHIFT_GAP_MINUTES,
  normalizeRoomKey,
  getBlueprintDurationError,
  isPreOpenShift,
  isShiftWindowInsideSemester,
  suggestNextShiftGroupName,
  suggestNextShiftWindowFromExisting,
  toUtcIso,
  type SemesterDateBounds,
} from './shiftStaffHelpers'

const CANCEL_CUTOFF_MS = 15 * 60_000
const PREVIEW_DEBOUNCE_MS = 220

type DissolveChoice = 'SINGLE_GROUP' | 'SPREAD_ALL' | 'RETURN_WAITING'

export interface ReorganizeShiftDialogProps {
  open: boolean
  sessionId: string
  shifts: ExamShift[]
  initialOperation: ReorganizeShiftOperation
  initialSourceShiftIds: string[]
  blueprintDurationMinutes?: number | null
  requiredBlueprintDurationMinutes?: number | null
  semesterBounds?: SemesterDateBounds & { code?: string }
  proctors?: ShiftStaffCandidate[]
  examiners?: ShiftStaffCandidate[]
  busySchedules?: BusyScheduleShift[]
  onClose: () => void
  onCompleted: (result: ReorganizeSessionShiftsResponse, movedRoomId?: string) => Promise<void> | void
}

function getPreviewActionMeta(action: string): { label: string; chipClass: string } {
  switch (action.trim().toUpperCase()) {
    case 'MOVED':
      return { label: 'Chuyển ca', chipClass: eoUi.pillBrand }
    case 'RECIPIENT':
      return { label: 'Nhận thí sinh', chipClass: eoUi.pillSuccess }
    case 'DELETED':
      return { label: 'Xóa phòng', chipClass: eoUi.pillDanger }
    case 'CANCELLED':
      return { label: 'Hủy lưu vết', chipClass: eoUi.pillWarning }
    default:
      return { label: action || 'Cập nhật', chipClass: eoUi.pillNeutral }
  }
}

export function ReorganizeShiftDialog({
  open,
  sessionId,
  shifts,
  initialOperation,
  initialSourceShiftIds,
  blueprintDurationMinutes,
  requiredBlueprintDurationMinutes = null,
  semesterBounds,
  proctors = [],
  examiners = [],
  busySchedules,
  onClose,
  onCompleted,
}: ReorganizeShiftDialogProps) {
  const [referenceNowMs] = useState(() => Date.now())
  const preOpenShifts = useMemo(
    () => shifts.filter((shift) => isPreOpenShift(shift, referenceNowMs)),
    [referenceNowMs, shifts],
  )
  const preOpenGroups = useMemo(
    () => groupShiftsIntoShiftGroups(preOpenShifts),
    [preOpenShifts],
  )
  const effectiveDurationMinutes = Math.max(45, blueprintDurationMinutes || 60)

  const defaultSplitName = useMemo(() => suggestNextShiftGroupName(shifts), [shifts])

  const [operation, setOperation] = useState<ReorganizeShiftOperation>(initialOperation)
  const [sourceShiftIds, setSourceShiftIds] = useState<string[]>(() => {
    const validIds = new Set(preOpenShifts.map((item) => item.id))
    const initialValid = initialSourceShiftIds.filter((id) => validIds.has(id))
    if (initialValid.length > 0) return initialValid
    return preOpenShifts[0] ? [preOpenShifts[0].id] : []
  })
  const [targetShiftGroupName, setTargetShiftGroupName] = useState(defaultSplitName)
  const [manualWindow, setManualWindow] = useState<{ startTime: string; endTime: string } | null>(null)
  const suggestedWindow = useMemo(() => {
    const initial = suggestNextShiftWindowFromExisting(shifts, effectiveDurationMinutes, semesterBounds)
    const fallback = Date.parse(initial.startTime) > referenceNowMs
      ? initial
      : getDefaultShiftWindow(semesterBounds, effectiveDurationMinutes, new Date(referenceNowMs))
    const sources = preOpenShifts.filter(room => sourceShiftIds.includes(room.id))
    const conflicts = (busySchedules ?? []).filter(entry => sources.some(room =>
      normalizeRoomKey(room.roomLab) === normalizeRoomKey(entry.roomLab) ||
      (room.proctorUserId && room.proctorUserId === entry.proctorUserId),
    )).sort((left, right) => Date.parse(left.endTime) - Date.parse(right.endTime))
    let candidate = fallback
    for (const entry of conflicts) {
      const { startTime, endTime } = candidate
      if (!doTimeRangesOverlap(startTime, endTime, entry.startTime, entry.endTime) &&
          !isWithinTurnaroundGap(startTime, endTime, entry.startTime, entry.endTime)) continue
      const next = addMinutesToLocalDateTime(formatLocalDateTimeInput(new Date(entry.endTime)), MIN_SHIFT_GAP_MINUTES)
      candidate = { startTime: next, endTime: addMinutesToLocalDateTime(next, effectiveDurationMinutes) }
    }
    return isShiftWindowInsideSemester(candidate.startTime, candidate.endTime, semesterBounds).valid
      ? candidate : fallback
  }, [busySchedules, effectiveDurationMinutes, preOpenShifts, referenceNowMs, semesterBounds, shifts, sourceShiftIds])
  const { startTime: targetStartTime, endTime: targetEndTime } = manualWindow ?? suggestedWindow
  const [mergeTargetGroupKey, setMergeTargetGroupKey] = useState('')
  const [dissolveChoice, setDissolveChoice] = useState<DissolveChoice>('SPREAD_ALL')
  const [dissolveSingleGroupKey, setDissolveSingleGroupKey] = useState('')
  const [enableExpandSeats, setEnableExpandSeats] = useState(false)
  const [expandSeatsUpTo, setExpandSeatsUpTo] = useState(String(MAX_SHIFT_CAPACITY))
  const [cancelReason, setCancelReason] = useState('')
  const [renumberPreOpenShifts, setRenumberPreOpenShifts] = useState(true)
  const [roomOverrides, updateRoomOverrides] = useState<ReorganizeRoomOverride[]>([])

  const [preview, setPreview] = useState<ReorganizeSessionShiftsResponse | null>(null)
  const [previewBusy, setPreviewBusy] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [commitBusy, setCommitBusy] = useState(false)
  const [commitError, setCommitError] = useState('')

  const previewEpochRef = useRef(0)
  const commitPendingRef = useRef(false)

  function setRoomOverrides(next: ReorganizeRoomOverride[]) {
    // A previous preview must not authorize an edit during the debounce interval.
    previewEpochRef.current += 1
    setPreview(null)
    setCommitError('')
    updateRoomOverrides(next)
  }

  function editRoom(shiftId: string, change: Partial<Omit<ReorganizeRoomOverride, 'shiftId'>>) {
    const previous = roomOverrides.find(item => item.shiftId === shiftId)
    setRoomOverrides([
      ...roomOverrides.filter(item => item.shiftId !== shiftId),
      { shiftId, ...previous, ...change },
    ])
  }

  const staffNameById = useMemo(() => {
    const map = new Map<string, string>()
    for (const member of [...proctors, ...examiners]) {
      if (member.userId && member.fullName) {
        map.set(member.userId, member.fullName)
      }
    }
    for (const shift of shifts) {
      if (shift.proctorUserId && shift.proctorName && !map.has(shift.proctorUserId)) {
        map.set(shift.proctorUserId, shift.proctorName)
      }
      if (shift.examinerUserId && shift.examinerName && !map.has(shift.examinerUserId)) {
        map.set(shift.examinerUserId, shift.examinerName)
      }
    }
    return map
  }, [examiners, proctors, shifts])

  const shiftById = useMemo(() => new Map(preOpenShifts.map((item) => [item.id, item])), [preOpenShifts])
  const sourceShiftIdSet = useMemo(() => new Set(sourceShiftIds), [sourceShiftIds])
  const selectedSourceShifts = useMemo(
    () => sourceShiftIds.map((id) => shiftById.get(id)).filter((item): item is ExamShift => Boolean(item)),
    [shiftById, sourceShiftIds],
  )

  const remainingPreOpenShifts = useMemo(
    () => preOpenShifts.filter((shift) => !sourceShiftIdSet.has(shift.id)),
    [preOpenShifts, sourceShiftIdSet],
  )

  const targetCandidateGroups = useMemo(
    () =>
      preOpenGroups
        .map((group) => ({
          ...group,
          remainingRooms: group.rooms.filter((room) => !sourceShiftIdSet.has(room.id)),
        }))
        .filter((group) => group.remainingRooms.length > 0),
    [preOpenGroups, sourceShiftIdSet],
  )

  const effectiveMergeGroup = useMemo(
    () =>
      targetCandidateGroups.find((group) => group.key === mergeTargetGroupKey) ??
      targetCandidateGroups[0] ??
      null,
    [mergeTargetGroupKey, targetCandidateGroups],
  )

  const effectiveDissolveSingleGroup = useMemo(
    () =>
      targetCandidateGroups.find((group) => group.key === dissolveSingleGroupKey) ??
      targetCandidateGroups[0] ??
      null,
    [dissolveSingleGroupKey, targetCandidateGroups],
  )

  const effectiveDissolveChoice: DissolveChoice =
    remainingPreOpenShifts.length === 0 ? 'RETURN_WAITING' : dissolveChoice

  const selectedStudentCount = useMemo(
    () => selectedSourceShifts.reduce((sum, item) => sum + (item.assignedTicketsCount ?? 0), 0),
    [selectedSourceShifts],
  )

  const requiresCancelReason = useMemo(() => {
    if (operation !== 'DISSOLVE_SHIFTS') return false
    return selectedSourceShifts.some((shift) => {
      const startMs = Date.parse(shift.startTime)
      return Number.isFinite(startMs) && referenceNowMs >= startMs - CANCEL_CUTOFF_MS
    })
  }, [operation, referenceNowMs, selectedSourceShifts])

  const configValidationError = useMemo(() => {
    if (sourceShiftIds.length === 0) {
      return 'Vui lòng chọn ít nhất 1 phòng thi chưa mở đề để sắp xếp lại.'
    }
    if (operation === 'SPLIT_TO_NEW_SHIFT') {
      if (!targetShiftGroupName.trim()) {
        return 'Vui lòng nhập tên ca mới.'
      }
      const startMs = targetStartTime ? new Date(targetStartTime).getTime() : Number.NaN
      const endMs = targetEndTime ? new Date(targetEndTime).getTime() : Number.NaN
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
        return 'Giờ kết thúc ca mới phải sau giờ bắt đầu.'
      }
      const durationMinutes = Math.floor((endMs - startMs) / 60_000)
      if (durationMinutes < 45) {
        return `Thời lượng ca mới (${durationMinutes} phút) phải tối thiểu 45 phút.`
      }
      const blueprintDurationError = getBlueprintDurationError(
        targetStartTime,
        targetEndTime,
        requiredBlueprintDurationMinutes,
      )
      if (blueprintDurationError) return blueprintDurationError
      const semCheck = isShiftWindowInsideSemester(targetStartTime, targetEndTime, semesterBounds)
      if (!semCheck.valid) {
        return semCheck.reason === 'end'
          ? 'Ngày kết thúc ca mới phải nằm trong thời gian của học kỳ đã chọn.'
          : 'Ngày bắt đầu ca mới phải nằm trong thời gian của học kỳ đã chọn.'
      }
    }
    if (operation === 'MERGE_INTO_SHIFT') {
      if (!effectiveMergeGroup) {
        return 'Cần ít nhất 1 ca chưa mở đề khác để dồn phòng sang.'
      }
      if (roomOverrides.some(item => item.roomLab?.trim() === '')) {
        return 'Vui lòng chọn hoặc nhập tên phòng thi trước khi dồn ca.'
      }
    }
    if (operation === 'DISSOLVE_SHIFTS') {
      if (effectiveDissolveChoice === 'SINGLE_GROUP' && !effectiveDissolveSingleGroup) {
        return 'Không có ca đích còn lại để dồn thí sinh. Hãy chọn trả về danh sách chờ.'
      }
      if (enableExpandSeats && effectiveDissolveChoice !== 'RETURN_WAITING') {
        const parsedMax = Number(expandSeatsUpTo)
        if (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > MAX_SHIFT_CAPACITY) {
          return `Trần sức chứa mở rộng phải là số nguyên từ 1 đến ${MAX_SHIFT_CAPACITY}.`
        }
      }
    }
    return ''
  }, [
    effectiveDissolveChoice,
    effectiveDissolveSingleGroup,
    effectiveMergeGroup,
    enableExpandSeats,
    expandSeatsUpTo,
    operation,
    roomOverrides,
    requiredBlueprintDurationMinutes,
    semesterBounds,
    sourceShiftIds.length,
    targetEndTime,
    targetShiftGroupName,
    targetStartTime,
  ])

  const buildPayload = useCallback(
    (dryRun: boolean): ReorganizeSessionShiftsRequest | null => {
      if (configValidationError) return null
      const overridesPayload = roomOverrides.length > 0 ? roomOverrides : undefined

      if (operation === 'SPLIT_TO_NEW_SHIFT') {
        return {
          operation,
          dryRun,
          sourceShiftIds,
          targetShiftGroupName: targetShiftGroupName.trim(),
          targetStartTime: toUtcIso(targetStartTime),
          targetEndTime: toUtcIso(targetEndTime),
          roomOverrides: overridesPayload,
          renumberPreOpenShifts,
        }
      }

      if (operation === 'MERGE_INTO_SHIFT') {
        if (!effectiveMergeGroup) return null
        return {
          operation,
          dryRun,
          sourceShiftIds,
          targetShiftGroupName: effectiveMergeGroup.groupName,
          targetStartTime: effectiveMergeGroup.startTime,
          targetEndTime: effectiveMergeGroup.endTime,
          roomOverrides: overridesPayload,
          renumberPreOpenShifts,
        }
      }

      const dissolveStudentMode: DissolveStudentMode =
        effectiveDissolveChoice === 'RETURN_WAITING'
          ? 'RETURN_TO_WAITING_LIST'
          : 'REDISTRIBUTE_TO_SHIFTS'
      const recipientShiftIds =
        effectiveDissolveChoice === 'RETURN_WAITING'
          ? []
          : effectiveDissolveChoice === 'SINGLE_GROUP'
            ? (effectiveDissolveSingleGroup?.remainingRooms.map((room) => room.id) ?? [])
            : remainingPreOpenShifts.map((room) => room.id)
      const parsedExpand =
        dissolveStudentMode === 'REDISTRIBUTE_TO_SHIFTS' && enableExpandSeats
          ? Math.min(MAX_SHIFT_CAPACITY, Math.max(1, Number(expandSeatsUpTo) || MAX_SHIFT_CAPACITY))
          : null

      return {
        operation,
        dryRun,
        sourceShiftIds,
        dissolveStudentMode,
        recipientShiftIds,
        expandRecipientMaxSeatsUpTo: parsedExpand,
        cancelReason: cancelReason.trim() || null,
        renumberPreOpenShifts,
      }
    },
    [
      cancelReason,
      configValidationError,
      effectiveDissolveChoice,
      effectiveDissolveSingleGroup,
      effectiveMergeGroup,
      enableExpandSeats,
      expandSeatsUpTo,
      operation,
      remainingPreOpenShifts,
      renumberPreOpenShifts,
      roomOverrides,
      sourceShiftIds,
      targetEndTime,
      targetShiftGroupName,
      targetStartTime,
    ],
  )

  const runDryRunPreview = useCallback(async () => {
    const payload = buildPayload(true)
    if (!payload || typeof officialExamService.reorganizeSessionShifts !== 'function') {
      setPreview(null)
      setPreviewError('')
      setPreviewBusy(false)
      return
    }
    const epoch = ++previewEpochRef.current
    setPreviewBusy(true)
    setPreviewError('')
    try {
      const response = await officialExamService.reorganizeSessionShifts(sessionId, payload)
      if (epoch !== previewEpochRef.current) return
      setPreview(response)
    } catch (err) {
      if (epoch !== previewEpochRef.current) return
      setPreview(null)
      setPreviewError(userMessage(err, 'Không xem trước được phương án sắp xếp lại ca thi.'))
    } finally {
      if (epoch === previewEpochRef.current) {
        setPreviewBusy(false)
      }
    }
  }, [buildPayload, sessionId])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      void runDryRunPreview()
    }, PREVIEW_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      previewEpochRef.current += 1
    }
  }, [open, runDryRunPreview])

  const handleToggleSourceShift = (shiftId: string) => {
    setRoomOverrides([])
    setCommitError('')
    setSourceShiftIds((current) =>
      current.includes(shiftId) ? current.filter((id) => id !== shiftId) : [...current, shiftId],
    )
  }

  const handleSwitchOperation = (nextOp: ReorganizeShiftOperation) => {
    setOperation(nextOp)
    setRoomOverrides([])
    setCommitError('')
    setPreviewError('')
    setRenumberPreOpenShifts(true)
  }

  const canAutoResolveConflicts = Boolean(
    preview?.conflicts.some(
      (conflict) =>
        Boolean(conflict.suggestedRoomLab) ||
        Boolean(conflict.suggestedProctorUserId) ||
        Boolean(conflict.suggestedExaminerUserId),
    ),
  )

  const handleAutoResolveConflicts = () => {
    if (!preview || preview.conflicts.length === 0) return
    const byShiftId = new Map<string, ReorganizeRoomOverride>()
    for (const existing of roomOverrides) {
      byShiftId.set(existing.shiftId, { ...existing })
    }
    for (const conflict of preview.conflicts) {
      const current = byShiftId.get(conflict.shiftId) ?? { shiftId: conflict.shiftId }
      if (conflict.suggestedRoomLab) {
        current.roomLab = conflict.suggestedRoomLab
      }
      if (conflict.suggestedProctorUserId) {
        current.proctorUserId = conflict.suggestedProctorUserId
      }
      if (conflict.suggestedExaminerUserId) {
        current.examinerUserId = conflict.suggestedExaminerUserId
      }
      byShiftId.set(conflict.shiftId, current)
    }
    setRoomOverrides(Array.from(byShiftId.values()))
    setCommitError('')
  }

  const handleCommit = async () => {
    if (commitBusy || commitPendingRef.current || previewBusy || !preview) return
    if (configValidationError) {
      setCommitError(configValidationError)
      return
    }
    if (requiresCancelReason && !cancelReason.trim()) {
      setCommitError(
        'Vui lòng nhập lý do hủy phòng (bắt buộc khi phòng còn dưới 15 phút tới giờ thi hoặc đã đến giờ bắt đầu).',
      )
      return
    }
    if (preview && preview.conflicts.length > 0) {
      setCommitError(
        'Còn xung đột phòng thi hoặc nhân sự ở khung giờ đích. Hãy bấm "Tự đổi sang phòng & nhân sự rảnh" hoặc chọn khung giờ khác.',
      )
      return
    }
    const payload = buildPayload(false)
    if (!payload) return

    commitPendingRef.current = true
    setCommitBusy(true)
    setCommitError('')
    try {
      const result = await officialExamService.reorganizeSessionShifts(sessionId, payload)
      if (result.conflicts.length > 0) {
        setPreview(result)
        setCommitError(
          'Phát hiện xung đột mới tại khung giờ đích. Vui lòng xem lại danh sách xung đột bên dưới.',
        )
        return
      }
      toast.success(
        operation === 'SPLIT_TO_NEW_SHIFT'
          ? `Đã tách ${result.affectedShiftCount} phòng sang ca mới.`
          : operation === 'MERGE_INTO_SHIFT'
            ? `Đã dồn ${result.affectedShiftCount} phòng sang ca đích.`
            : result.movedStudentCount > 0
              ? `Đã giải tán phòng và chuyển ${result.movedStudentCount} thí sinh sang phòng nhận.`
              : result.returnedToWaitingCount > 0
                ? `Đã giải tán phòng và trả ${result.returnedToWaitingCount} thí sinh về danh sách chờ.`
                : `Đã cập nhật ${result.affectedShiftCount} phòng thi.`,
      )
      await onCompleted(result, operation === 'DISSOLVE_SHIFTS' ? undefined : sourceShiftIds[0])
      onClose()
    } catch (err) {
      setCommitError(userMessage(err, 'Không thực hiện được thao tác sắp xếp lại ca thi.'))
    } finally {
      commitPendingRef.current = false
      setCommitBusy(false)
    }
  }

  const canSubmit =
    !commitBusy &&
    !previewBusy &&
    !configValidationError &&
    !previewError &&
    Boolean(preview) &&
    (preview?.conflicts.length ?? 0) === 0 &&
    (!requiresCancelReason || cancelReason.trim().length > 0)

  return (
    <FormDialog
      open={open}
      align="center"
      size="xl"
      variant="calm"
      icon={ArrowRightLeft}
      eyebrow="SẮP XẾP LẠI CA & PHÒNG CHƯA MỞ ĐỀ"
      title="Sắp xếp lại ca thi (Tách · Dồn · Giải tán)"
      busy={commitBusy}
      onClose={() => !commitBusy && onClose()}
      footer={
        <DialogFooter variant="calm" className="justify-between bg-white">
          <button
            type="button"
            disabled={previewBusy || commitBusy || Boolean(configValidationError)}
            onClick={() => void runDryRunPreview()}
            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
          >
            <RefreshCw className={previewBusy ? 'size-3.5 animate-spin' : 'size-3.5'} />
            Xem trước lại
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={commitBusy}
              onClick={onClose}
              className={eoUi.btnOutline}
            >
              Đóng
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={() => void handleCommit()}
              className={operation === 'DISSOLVE_SHIFTS' ? eoUi.btnDanger : eoUi.btnPrimary}
            >
              {commitBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
              {operation === 'SPLIT_TO_NEW_SHIFT'
                ? 'Xác nhận tách sang ca mới'
                : operation === 'MERGE_INTO_SHIFT'
                  ? 'Xác nhận dồn sang ca đích'
                  : 'Xác nhận giải tán / xóa phòng'}
            </button>
          </div>
        </DialogFooter>
      }
    >
      <div className="grid gap-4">
        <div
          role="tablist"
          aria-label="Chọn thao tác sắp xếp ca thi"
          className="grid gap-2 sm:grid-cols-3"
        >
          {(
            [
              {
                id: 'SPLIT_TO_NEW_SHIFT' as const,
                label: 'Tách sang ca mới',
                hint: 'Chuyển phòng đã chọn sang khung giờ mới',
                icon: GitFork,
              },
              {
                id: 'MERGE_INTO_SHIFT' as const,
                label: 'Dồn về ca khác',
                hint: 'Chuyển phòng sang ca chưa mở đề có sẵn',
                icon: Merge,
              },
              {
                id: 'DISSOLVE_SHIFTS' as const,
                label: 'Giải tán / Xóa ca',
                hint: 'Dồn thí sinh hoặc trả về danh sách chờ',
                icon: Trash2,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon
            const active = operation === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                disabled={commitBusy}
                onClick={() => handleSwitchOperation(tab.id)}
                className={cn(
                  'flex flex-col items-start gap-1 rounded-xl border-[1.5px] px-3.5 py-2.5 text-left transition',
                  active
                    ? 'border-[#1C4D8D] bg-[#E3F1FD] text-[#0F2854] shadow-[0_2px_8px_rgba(15,40,84,0.08)]'
                    : 'border-[#9EB7D2] bg-white text-[#223E66] hover:border-[#4988C4] hover:bg-[#F4F9FD]',
                )}
              >
                <span className="inline-flex items-center gap-1.5 text-xs font-bold">
                  <Icon className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  {tab.label}
                </span>
                <span className="text-[11px] font-medium text-[#416084]">{tab.hint}</span>
              </button>
            )
          })}
        </div>

        {commitError ? (
          <div
            role="alert"
            className={cn(
              eoUi.focusDanger,
              'rounded-xl border px-3.5 py-2.5 text-xs font-semibold text-[#B8344B]',
            )}
          >
            {commitError}
          </div>
        ) : null}

        <section className={cn(eoUi.modalSection, 'p-3.5')}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-[#0F2854]">
              Phòng nguồn cần tác động ({sourceShiftIds.length}/{preOpenShifts.length} phòng chưa mở đề)
            </span>
            {selectedStudentCount > 0 ? (
              <span className={eoUi.pillBrand}>{selectedStudentCount} thí sinh đang xếp ghế</span>
            ) : (
              <span className={eoUi.pillNeutral}>0 thí sinh đang xếp ghế</span>
            )}
          </div>
          {preOpenShifts.length === 0 ? (
            <p className="text-xs font-medium text-[#526D8F]">
              Không có phòng thi nào ở trạng thái chưa mở đề để sắp xếp lại.
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              {preOpenShifts.map((shift) => {
                const checked = sourceShiftIdSet.has(shift.id)
                const assigned = shift.assignedTicketsCount ?? 0
                const maxSeats = shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY
                return (
                  <label
                    key={shift.id}
                    className={cn(
                      'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-xs transition',
                      checked
                        ? 'border-[#1C4D8D] bg-[#E8F3FE] text-[#0F2854]'
                        : 'border-[#CBD8E6] bg-white text-[#223E66] hover:border-[#4988C4]',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={commitBusy}
                      onChange={() => handleToggleSourceShift(shift.id)}
                      className="mt-0.5 size-4 rounded border-[#4988C4] text-[#1C4D8D]"
                    />
                    <span className="min-w-0 flex-1">
                      <strong className="block truncate font-semibold text-[#0F2854]">
                        {formatRoomLabLabel(shift.roomLab)} · {shift.shiftName}
                      </strong>
                      <span className="mt-0.5 block text-[11px] text-[#416084] tabular-nums">
                        {formatEoTimeRange(shift.startTime, shift.endTime)} · {assigned}/{maxSeats} ghế
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </section>

        {operation === 'SPLIT_TO_NEW_SHIFT' ? (
          <section className={cn(eoUi.modalSection, 'grid gap-3 p-3.5')}>
            <label
              htmlFor="reorganize-target-shift-name"
              className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
            >
              Tên ca mới *
              <input
                id="reorganize-target-shift-name"
                type="text"
                value={targetShiftGroupName}
                disabled={commitBusy}
                onChange={(event) => {
                  setTargetShiftGroupName(event.target.value)
                  // Tên tự nhập phải được giữ, không để việc đánh số lại ghi đè.
                  setRenumberPreOpenShifts(false)
                  setRoomOverrides([])
                  setCommitError('')
                }}
                placeholder="VD: Ca 2"
                className={eoUi.inputField}
              />
              {renumberPreOpenShifts ? (
                <span className="font-medium text-[#526D8F]">
                  Số ca sẽ được xếp lại theo giờ thi, ca thi trước là Ca 1.
                </span>
              ) : null}
            </label>
            <ShiftTimeRangePicker
              startId="reorganize-target-start"
              endId="reorganize-target-end"
              startLabel="Giờ bắt đầu ca mới *"
              endLabel="Giờ kết thúc ca mới *"
              startTime={targetStartTime}
              endTime={targetEndTime}
              semesterBounds={semesterBounds}
              minDurationMinutes={45}
              recommendedDurationMinutes={blueprintDurationMinutes}
              requiredDurationMinutes={requiredBlueprintDurationMinutes}
              disabled={commitBusy}
              onChange={(nextStart, nextEnd) => {
                setManualWindow({ startTime: nextStart, endTime: nextEnd })
                setRoomOverrides([])
                setCommitError('')
              }}
            />
          </section>
        ) : null}

        {operation === 'MERGE_INTO_SHIFT' ? (
          <section className={cn(eoUi.modalSection, 'grid gap-2.5 p-3.5')}>
            <div className="grid gap-1.5 text-xs font-semibold text-[#223E66]">
              <span>Ca đích muốn dồn phòng vào *</span>
              {targetCandidateGroups.length > 0 ? (
                <FilterDropMenu
                  id="reorganize-merge-target-group"
                  label="Ca đích muốn dồn phòng vào"
                  value={effectiveMergeGroup?.key ?? ''}
                  disabled={commitBusy}
                  options={targetCandidateGroups.map((group) => ({
                    value: group.key,
                    label: `${group.groupName} · ${formatEoTimeRange(group.startTime, group.endTime)}`,
                    description: `${group.remainingRooms.length} phòng hiện có`,
                  }))}
                  onChange={(nextGroupKey) => {
                    setMergeTargetGroupKey(nextGroupKey)
                    setRoomOverrides([])
                    setCommitError('')
                  }}
                  buttonClassName="h-10"
                  wrapOptions
                />
              ) : (
                <p className="rounded-xl border border-amber-300 bg-[#FFF7E6] px-3 py-2 text-xs font-medium text-[#8A5307]">
                  Cần ít nhất 1 ca chưa mở đề khác không nằm trong danh sách phòng nguồn để dồn vào.
                </p>
              )}
            </div>
            {effectiveMergeGroup && selectedSourceShifts.length > 0 && (
              <details
                open={
                  roomOverrides.length > 0 ||
                  Boolean(preview?.conflicts.some(conflict => sourceShiftIdSet.has(conflict.shiftId)))
                }
                className="border-t border-[#DCEBF7] pt-2.5"
              >
                <summary className="cursor-pointer text-sm font-semibold text-[#1C4D8D]">
                  Tự chọn phòng & nhân sự ({selectedSourceShifts.length} phòng)
                </summary>
                {selectedSourceShifts.map(source => {
                  const override = roomOverrides.find(item => item.shiftId === source.id)
                  return (
                    <fieldset key={source.id} className="mt-3 min-w-0">
                      <legend className="mb-2 text-xs font-semibold text-[#0F2854]">
                        {formatRoomLabLabel(source.roomLab)} · {source.shiftName}
                      </legend>
                      <div className="grid gap-3 text-xs font-medium text-[#223E66] sm:grid-cols-3">
                        <div className="grid min-w-0 content-start gap-1">
                          <span>Phòng thi</span>
                          <ExamRoomSelect
                            id={`merge-room-${source.id}`}
                            ariaLabel={`Phòng thi cho ${source.shiftName} · ${source.roomLab}`}
                            value={override?.roomLab ?? source.roomLab}
                            existingRooms={shifts.map(shift => shift.roomLab)}
                            sameShiftRooms={effectiveMergeGroup.remainingRooms.map(room => room.roomLab)}
                            disabled={commitBusy}
                            onChange={roomLab => editRoom(source.id, { roomLab })}
                          />
                        </div>
                        {(['proctorUserId', 'examinerUserId'] as const).map(field => {
                          const isProctor = field === 'proctorUserId'
                          const label = isProctor ? 'Giám thị' : 'Giám khảo'
                          const pool = isProctor ? proctors : examiners
                          const value = override?.[field] ?? source[field] ?? ''
                          const conflict = isProctor && Boolean(value) && (
                            effectiveMergeGroup.remainingRooms.some(room => room.proctorUserId === value) ||
                            selectedSourceShifts.some(room => room.id !== source.id &&
                              (roomOverrides.find(item => item.shiftId === room.id)?.proctorUserId ?? room.proctorUserId) === value)
                          )
                          const options = pool.map(member => ({
                            value: member.userId,
                            label: member.fullName,
                            description: member.detail,
                          }))
                          if (!options.some(option => option.value === value)) {
                            options.unshift({
                              value,
                              label: staffNameById.get(value) ?? (value ? 'Đã chọn theo gợi ý' : 'Chưa phân công'),
                              description: undefined,
                            })
                          }
                          return (
                            <div key={field} className="grid min-w-0 content-start gap-1">
                              <span>{label}</span>
                              <FilterDropMenu
                                id={`merge-${field}-${source.id}`}
                                label={`${label} cho ${source.shiftName} · ${source.roomLab}`}
                                value={value}
                                options={options}
                                disabled={commitBusy || !pool.length}
                                onChange={userId => editRoom(source.id, { [field]: userId })}
                                buttonClassName={cn(
                                  'h-10',
                                  conflict && '!border-rose-400 !bg-rose-50/50',
                                )}
                                wrapOptions
                              />
                              {conflict ? (
                                <p className="flex items-center gap-1 text-[11px] font-medium text-rose-700">
                                  <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                                  Trùng giám thị trong cùng ca thi.
                                </p>
                              ) : null}
                            </div>
                          )
                        })}
                      </div>
                    </fieldset>
                  )
                })}
              </details>
            )}
          </section>
        ) : null}

        {operation === 'DISSOLVE_SHIFTS' ? (
          <section className={cn(eoUi.modalSection, 'grid gap-3 p-3.5')}>
            <fieldset className="grid gap-2">
              <legend className="text-xs font-bold text-[#0F2854]">
                Xử lý thí sinh đang xếp trong phòng giải tán
              </legend>
              <label
                className={cn(
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-xs',
                  effectiveDissolveChoice === 'SINGLE_GROUP'
                    ? 'border-[#1C4D8D] bg-[#E8F3FE]'
                    : 'border-[#CBD8E6] bg-white',
                  targetCandidateGroups.length === 0 && 'cursor-not-allowed opacity-55',
                )}
              >
                <input
                  type="radio"
                  name="dissolve-student-choice"
                  checked={effectiveDissolveChoice === 'SINGLE_GROUP'}
                  disabled={commitBusy || targetCandidateGroups.length === 0}
                  onChange={() => {
                    setDissolveChoice('SINGLE_GROUP')
                    setCommitError('')
                  }}
                  className="mt-0.5"
                />
                <span className="min-w-0 flex-1">
                  <strong className="block font-semibold text-[#0F2854]">
                    Dồn vào ghế trống 1 ca chọn
                  </strong>
                  <span className="text-[11px] text-[#416084]">
                    Giữ nguyên số ghế của thí sinh đã xếp ở ca đích, chỉ điền vào ghế trống.
                  </span>
                </span>
              </label>

              {effectiveDissolveChoice === 'SINGLE_GROUP' && targetCandidateGroups.length > 0 ? (
                <div className="pl-6">
                  <div className="grid gap-1 text-xs font-semibold text-[#223E66]">
                    <span>Chọn ca đích nhận thí sinh</span>
                    <FilterDropMenu
                      id="reorganize-dissolve-single-group"
                      label="Chọn ca đích nhận thí sinh"
                      value={effectiveDissolveSingleGroup?.key ?? ''}
                      disabled={commitBusy}
                      options={targetCandidateGroups.map((group) => {
                        const groupAssigned = group.remainingRooms.reduce(
                          (sum, room) => sum + (room.assignedTicketsCount ?? 0),
                          0,
                        )
                        const groupSeats = group.remainingRooms.reduce(
                          (sum, room) => sum + (room.maxSeats ?? DEFAULT_SHIFT_CAPACITY),
                          0,
                        )
                        return {
                          value: group.key,
                          label: `${group.groupName} · ${formatEoTimeRange(group.startTime, group.endTime)}`,
                          description: `${groupAssigned}/${groupSeats} ghế`,
                        }
                      })}
                      onChange={(nextGroupKey) => {
                        setDissolveSingleGroupKey(nextGroupKey)
                        setCommitError('')
                      }}
                      buttonClassName="h-10"
                      wrapOptions
                    />
                  </div>
                </div>
              ) : null}

              <label
                className={cn(
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-xs',
                  effectiveDissolveChoice === 'SPREAD_ALL'
                    ? 'border-[#1C4D8D] bg-[#E8F3FE]'
                    : 'border-[#CBD8E6] bg-white',
                  remainingPreOpenShifts.length === 0 && 'cursor-not-allowed opacity-55',
                )}
              >
                <input
                  type="radio"
                  name="dissolve-student-choice"
                  checked={effectiveDissolveChoice === 'SPREAD_ALL'}
                  disabled={commitBusy || remainingPreOpenShifts.length === 0}
                  onChange={() => {
                    setDissolveChoice('SPREAD_ALL')
                    setCommitError('')
                  }}
                  className="mt-0.5"
                />
                <span className="min-w-0 flex-1">
                  <strong className="block font-semibold text-[#0F2854]">
                    Rải đều vào các ca còn lại ({remainingPreOpenShifts.length} phòng nhận)
                  </strong>
                  <span className="text-[11px] text-[#416084]">
                    Tự cân bằng sĩ số giữa các phòng chưa mở đề còn lại mà không làm xáo trộn ghế cũ.
                  </span>
                </span>
              </label>

              <label
                className={cn(
                  'flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2 text-xs',
                  effectiveDissolveChoice === 'RETURN_WAITING'
                    ? 'border-[#1C4D8D] bg-[#E8F3FE]'
                    : 'border-[#CBD8E6] bg-white',
                )}
              >
                <input
                  type="radio"
                  name="dissolve-student-choice"
                  checked={effectiveDissolveChoice === 'RETURN_WAITING'}
                  disabled={commitBusy}
                  onChange={() => {
                    setDissolveChoice('RETURN_WAITING')
                    setCommitError('')
                  }}
                  className="mt-0.5"
                />
                <span className="min-w-0 flex-1">
                  <strong className="block font-semibold text-[#0F2854]">
                    Trả về danh sách chờ
                  </strong>
                  <span className="text-[11px] text-[#416084]">
                    Thu hồi vé chưa sử dụng về danh sách chờ phân bổ lại ở Bước 4.
                  </span>
                </span>
              </label>
            </fieldset>

            {effectiveDissolveChoice !== 'RETURN_WAITING' ? (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#CBD8E6] bg-white px-3 py-2.5 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-[#0F2854]">
                  <input
                    type="checkbox"
                    checked={enableExpandSeats}
                    disabled={commitBusy}
                    onChange={(event) => {
                      setEnableExpandSeats(event.target.checked)
                      setCommitError('')
                    }}
                    className="size-4 rounded border-[#4988C4] text-[#1C4D8D]"
                  />
                  Tự nâng trần ghế phòng nhận khi thiếu chỗ (tối đa {MAX_SHIFT_CAPACITY} ghế/phòng)
                </label>
                {enableExpandSeats ? (
                  <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#223E66]">
                    Nâng tối đa tới:
                    <input
                      type="number"
                      aria-label="Trần ghế mở rộng tối đa"
                      min={1}
                      max={MAX_SHIFT_CAPACITY}
                      step={1}
                      value={expandSeatsUpTo}
                      disabled={commitBusy}
                      onChange={(event) => setExpandSeatsUpTo(event.target.value)}
                      className={cn(eoUi.inputField, 'h-8 w-20 text-center tabular-nums')}
                    />
                    ghế
                  </label>
                ) : null}
              </div>
            ) : null}

            {requiresCancelReason ? (
              <label
                htmlFor="reorganize-cancel-reason"
                className="grid gap-1.5 text-xs font-semibold text-[#8A5307]"
              >
                Lý do hủy phòng lưu vết * (bắt buộc vì phòng còn dưới 15 phút tới giờ thi)
                <textarea
                  id="reorganize-cancel-reason"
                  rows={2}
                  maxLength={500}
                  required
                  disabled={commitBusy}
                  value={cancelReason}
                  onChange={(event) => {
                    setCancelReason(event.target.value)
                    if (commitError) setCommitError('')
                  }}
                  placeholder="VD: Phòng máy 104 gặp sự cố mạng, dồn thí sinh sang phòng còn lại."
                  className={eoUi.textareaField}
                />
              </label>
            ) : null}
          </section>
        ) : null}

        <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#0F2854]">
          <input
            type="checkbox"
            checked={renumberPreOpenShifts}
            disabled={commitBusy}
            onChange={(event) => setRenumberPreOpenShifts(event.target.checked)}
            className="size-4 rounded border-[#4988C4] text-[#1C4D8D]"
          />
          Đánh lại tên các ca chưa mở đề (Ca 1, Ca 2…) theo thứ tự thời gian
        </label>

        {configValidationError ? (
          <div
            role="status"
            className={cn(
              eoUi.focusWarn,
              'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#8A5307]',
            )}
          >
            {configValidationError}
          </div>
        ) : previewBusy ? (
          <div className="flex items-center gap-2 rounded-xl border border-[#CBD8E6] bg-[#F4F8FC] px-4 py-3 text-xs font-medium text-[#314C70]">
            <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
            Đang tính toán xem trước thay đổi và kiểm tra trùng lịch…
          </div>
        ) : previewError ? (
          <div
            role="alert"
            className={cn(
              eoUi.focusDanger,
              'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#B8344B]',
            )}
          >
            {previewError}
          </div>
        ) : preview ? (
          <section className={cn(eoUi.modalSection, 'grid gap-3 p-3.5')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F2854]">
                <CheckCircle2 className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                Xem trước tác động
              </strong>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className={eoUi.pillBrand}>{preview.affectedShiftCount} phòng tác động</span>
                {preview.movedStudentCount > 0 ? (
                  <span className={eoUi.pillSuccess}>
                    Chuyển {preview.movedStudentCount} SV
                  </span>
                ) : null}
                {preview.returnedToWaitingCount > 0 ? (
                  <span className={eoUi.pillWarning}>
                    Về chờ {preview.returnedToWaitingCount} SV
                  </span>
                ) : null}
                {preview.deletedShiftCount > 0 ? (
                  <span className={eoUi.pillDanger}>Xóa {preview.deletedShiftCount} phòng</span>
                ) : null}
                {preview.cancelledInsteadOfDeletedCount > 0 ? (
                  <span className={eoUi.pillWarning}>
                    Hủy lưu vết {preview.cancelledInsteadOfDeletedCount} phòng
                  </span>
                ) : null}
              </div>
            </div>

            {preview.clearedDraftPaperTicketCount > 0 ? (
              <div
                role="status"
                className={cn(
                  eoUi.focusWarn,
                  'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium text-[#8A5307]',
                )}
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Sẽ gỡ mã đề nháp trên{' '}
                  <strong>{preview.clearedDraftPaperTicketCount} vé thi</strong> chưa mở đề để tránh
                  trùng đề sau khi chuyển ca — hãy bấm Phát bộ đề lại ở Bước 4.
                </span>
              </div>
            ) : null}

            {preview.requiresAdditionalExamSets ? (
              <div
                role="status"
                className={cn(
                  eoUi.focusWarn,
                  'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs font-medium text-[#8A5307]',
                )}
              >
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Số khung giờ thi tăng lên: đợt thi cần tối thiểu{' '}
                  <strong>{preview.minimumRequiredSetCount} bộ đề</strong> (hiện yêu cầu{' '}
                  <strong>{preview.currentRequiredSetCount ?? 0} bộ</strong>). Bạn vẫn có thể lưu
                  ngay và cập nhật số bộ đề ở Bước 3.
                </span>
              </div>
            ) : null}

            {roomOverrides.length > 0 && preview.conflicts.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs font-medium text-emerald-900">
                <span>
                  Đã điều chỉnh phòng hoặc nhân sự cho {roomOverrides.length} phòng.
                </span>
                <button
                  type="button"
                  disabled={commitBusy}
                  onClick={() => setRoomOverrides([])}
                  className={cn(eoUi.btnOutline, 'h-7 px-2.5 text-[11px]')}
                >
                  Hoàn tác thay đổi
                </button>
              </div>
            ) : null}

            {preview.conflicts.length > 0 ? (
              <div className="grid gap-2">
                <div
                  role="alert"
                  className={cn(
                    eoUi.focusDanger,
                    'flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs text-[#B8344B]',
                  )}
                >
                  <strong className="inline-flex min-w-0 items-center gap-1.5 font-bold">
                    <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                    Còn {preview.conflicts.length} xung đột cần xử lý.
                  </strong>
                  {canAutoResolveConflicts ? (
                    <button
                      type="button"
                      disabled={commitBusy || previewBusy}
                      onClick={handleAutoResolveConflicts}
                      className={cn(eoUi.btnPrimary, 'h-8 px-3 text-xs')}
                    >
                      <Wand2 className="size-3.5" aria-hidden="true" />
                      Tự đổi sang phòng &amp; nhân sự rảnh
                    </button>
                  ) : null}
                </div>
                <details className="rounded-lg border border-[#DCEBF7] bg-white px-3 py-1.5 text-xs text-[#416084]">
                  <summary className="cursor-pointer font-semibold text-[#223E66]">
                    Xem chi tiết xung đột
                  </summary>
                  <ul className="list-disc space-y-1 py-2 pl-4 font-medium">
                    {preview.conflicts.map((conflict, idx) => {
                    const suggestionParts: string[] = []
                    if (conflict.suggestedRoomLab) {
                      suggestionParts.push(`Phòng gợi ý: ${conflict.suggestedRoomLab}`)
                    }
                    if (conflict.suggestedProctorUserId) {
                      suggestionParts.push(
                        `Giám thị gợi ý: ${staffNameById.get(conflict.suggestedProctorUserId) || conflict.suggestedProctorUserId}`,
                      )
                    }
                    if (conflict.suggestedExaminerUserId) {
                      suggestionParts.push(
                        `Giám khảo gợi ý: ${staffNameById.get(conflict.suggestedExaminerUserId) || conflict.suggestedExaminerUserId}`,
                      )
                    }
                    return (
                      <li key={`${conflict.shiftId}-${conflict.field}-${idx}`}>
                        {conflict.message}
                        {suggestionParts.length > 0 ? (
                          <span className="ml-1 text-[#0F2854]">
                            ({suggestionParts.join(' · ')})
                          </span>
                        ) : null}
                      </li>
                    )
                    })}
                  </ul>
                </details>
              </div>
            ) : null}

            {preview.roomPreviews.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-[#CBD8E6] bg-white">
                <table className="w-full text-left text-xs [&_th]:whitespace-nowrap [&_td:nth-child(n+3)]:whitespace-nowrap">
                  <thead className={eoUi.tableHead}>
                    <tr>
                      <th className="px-3 py-2">Ca &amp; Phòng</th>
                      <th className="px-3 py-2">Khung giờ</th>
                      <th className="px-3 py-2 text-right">Thí sinh (Trước → Sau)</th>
                      <th className="px-3 py-2 text-right">Sức chứa (Trước → Sau)</th>
                      <th className="px-3 py-2 text-right">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className={eoUi.tableBody}>
                    {preview.roomPreviews.map((row: ReorganizeRoomPreview) => {
                      const actionMeta = getPreviewActionMeta(row.action)
                      return (
                        <tr key={`${row.shiftId}-${row.action}`} className={eoUi.tableRow}>
                          <td className="px-3 py-2 font-semibold text-[#0F2854]">
                            {formatRoomLabLabel(row.roomLab)} · {row.shiftName}
                          </td>
                          <td className="px-3 py-2 text-[#416084] tabular-nums">
                            {formatEoTimeRange(row.startTime, row.endTime)}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-[#0F2854] tabular-nums">
                            {row.assignedBefore} → {row.assignedAfter} SV
                          </td>
                          <td className="px-3 py-2 text-right text-[#314C70] tabular-nums">
                            {row.maxSeatsBefore} → {row.maxSeatsAfter} ghế
                          </td>
                          <td className="px-3 py-2 text-right">
                            <span className={`${actionMeta.chipClass} whitespace-nowrap`}>{actionMeta.label}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>
    </FormDialog>
  )
}
