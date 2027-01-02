import { computeDefaultRequiredExamSets } from './eoFormatters'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, LoaderCircle, Shuffle } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type {
  AutoAllocateStudentsResponse,
  ExamShift,
  OfficialExamEnrollmentEstimate,
} from '@/types/officialExam.types'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { eoUi } from './eoUi'
import { toast } from '@/components/common/toastStore'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { DEFAULT_SHIFT_CAPACITY } from '@/lib/shiftCapacity'

interface AutoAllocateWizardDialogProps {
  open: boolean
  sessionId: string
  mode?: import('@/types/officialExam.types').ExamDistributionMode
  shifts: ExamShift[]
  estimate: OfficialExamEnrollmentEstimate | null
  onClose: () => void
  checkSetupAccess?: () => Promise<boolean>
  onAllocated: () => Promise<void> | void
}

export function AutoAllocateWizardDialog({
  open,
  sessionId,
  mode,
  shifts,
  estimate,
  onClose,
  checkSetupAccess,
  onAllocated,
}: AutoAllocateWizardDialogProps) {
  const [referenceNowMs] = useState(() => Date.now())
  const scheduledShifts = useMemo(
    () =>
      shifts.filter((shift) => {
        if (shift.status.trim().toLowerCase() !== 'scheduled' || shift.isExamPublished) return false
        const endMs = Date.parse(shift.endTime)
        return !Number.isFinite(endMs) || endMs > referenceNowMs
      }),
    [referenceNowMs, shifts],
  )
  const expiredUnopenedShiftCount = useMemo(
    () =>
      shifts.filter((shift) => {
        if (shift.status.trim().toLowerCase() !== 'scheduled' || shift.isExamPublished) return false
        const endMs = Date.parse(shift.endTime)
        return Number.isFinite(endMs) && endMs <= referenceNowMs
      }).length,
    [referenceNowMs, shifts],
  )
  const hasHandedOverSets = (estimate?.handedOverExamSetCount ?? 0) > 0
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>(() =>
    scheduledShifts.map((shift) => shift.id),
  )
  const [assignHandedOverExamSets, setAssignHandedOverExamSets] = useState(() =>
    (estimate?.handedOverExamSetCount ?? 0) > 0,
  )
  const [dryRunResult, setDryRunResult] = useState<AutoAllocateStudentsResponse | null>(null)
  const [runningDryRun, setRunningDryRun] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [showCommitConfirm, setShowCommitConfirm] = useState(false)
  const [error, setError] = useState('')
  const dryRunEpochRef = useRef(0)
  const autoDryRunTimerRef = useRef<number | null>(null)
  const commitPendingRef = useRef(false)

  const effectiveShiftIds = useMemo(() => {
    const validIds = new Set(scheduledShifts.map((shift) => shift.id))
    return selectedShiftIds.filter((id) => validIds.has(id))
  }, [scheduledShifts, selectedShiftIds])
  const selectedShifts = useMemo(
    () => scheduledShifts.filter((shift) => effectiveShiftIds.includes(shift.id)),
    [effectiveShiftIds, scheduledShifts],
  )

  const clearAutoDryRunTimer = useCallback(() => {
    if (autoDryRunTimerRef.current !== null) {
      window.clearTimeout(autoDryRunTimerRef.current)
      autoDryRunTimerRef.current = null
    }
  }, [])

  const executeDryRun = useCallback(
    async (shiftIds: readonly string[], assignSets: boolean) => {
      if (commitPendingRef.current || shiftIds.length === 0) {
        return
      }
      const epoch = ++dryRunEpochRef.current
      setRunningDryRun(true)
      setError('')
      try {
        const result = await officialExamService.autoAllocateStudents(sessionId, {
          shiftIds: [...shiftIds],
          assignHandedOverExamSets: assignSets,
          dryRun: true,
        })
        if (epoch !== dryRunEpochRef.current) return
        setDryRunResult(result)
      } catch (dryRunError) {
        if (epoch !== dryRunEpochRef.current) return
        setDryRunResult(null)
        setError(userMessage(dryRunError, 'Không thể chạy thử phân bổ phòng thi.'))
      } finally {
        if (epoch === dryRunEpochRef.current) {
          setRunningDryRun(false)
        }
      }
    },
    [sessionId],
  )

  const effectiveAssignHandedOverExamSets = hasHandedOverSets && assignHandedOverExamSets

  useEffect(() => {
    clearAutoDryRunTimer()
    if (!open || effectiveShiftIds.length === 0) {
      dryRunEpochRef.current += 1
      return () => {
        clearAutoDryRunTimer()
        dryRunEpochRef.current += 1
      }
    }
    autoDryRunTimerRef.current = window.setTimeout(() => {
      autoDryRunTimerRef.current = null
      void executeDryRun(effectiveShiftIds, effectiveAssignHandedOverExamSets)
    }, 150)

    return () => {
      clearAutoDryRunTimer()
      dryRunEpochRef.current += 1
    }
  }, [
    clearAutoDryRunTimer,
    effectiveAssignHandedOverExamSets,
    effectiveShiftIds,
    executeDryRun,
    open,
  ])

  const toggleShift = (shiftId: string) => {
    clearAutoDryRunTimer()
    dryRunEpochRef.current += 1
    setRunningDryRun(false)
    setSelectedShiftIds((current) =>
      current.includes(shiftId) ? current.filter((id) => id !== shiftId) : [...current, shiftId],
    )
    setDryRunResult(null)
  }

  const runDryRun = () => {
    clearAutoDryRunTimer()
    void executeDryRun(effectiveShiftIds, effectiveAssignHandedOverExamSets)
  }

  const executeCommit = async () => {
    if (commitPendingRef.current || committing || effectiveShiftIds.length === 0) return
    commitPendingRef.current = true
    setCommitting(true)
    setError('')
    try {
      if (checkSetupAccess && !(await checkSetupAccess())) return
      const result = await officialExamService.autoAllocateStudents(sessionId, {
        shiftIds: effectiveShiftIds,
        assignHandedOverExamSets: effectiveAssignHandedOverExamSets,
        dryRun: false,
      })
      setShowCommitConfirm(false)
      toast.success(
        `Đã phân bổ ngẫu nhiên ${result.newlyAllocatedCount} thí sinh vào các phòng thi.`,
      )
      await Promise.resolve(onAllocated())
      onClose()
    } catch (commitError) {
      setShowCommitConfirm(false)
      const message = userMessage(commitError, 'Không thể xác nhận chia phòng ngẫu nhiên.')
      setError(message)
    } finally {
      commitPendingRef.current = false
      setCommitting(false)
    }
  }

  const requiredSetsPerRoomEstimate = useMemo(() => {
    if (mode && mode !== 'LEGACY') {
      const after = new Map(dryRunResult?.shiftGroups.flatMap(group =>
        group.rooms.map(room => [room.shiftId, room.totalAfter] as const),
      ))
      const rooms = shifts.map(shift => ({
        ...shift,
        maxSeats: after.get(shift.id) ?? (!dryRunResult && selectedShifts.includes(shift)
          ? shift.maxSeats : shift.assignedTicketsCount),
      }))
      return rooms.some(room => (room.maxSeats ?? 0) > 0)
        ? computeDefaultRequiredExamSets({ shifts: rooms, mode })
        : 0
    }
    if (dryRunResult) {
      const peakRoomAfter = dryRunResult.shiftGroups.reduce((maxVal, group) => {
        for (const room of group.rooms) {
          if (room.totalAfter > maxVal) maxVal = room.totalAfter
        }
        return maxVal
      }, 0)
      if (peakRoomAfter > 0) return peakRoomAfter
    }
    if (!estimate || estimate.unallocatedStudentCount <= 0) return 0
    if (selectedShifts.length === 0) {
      return Math.min(estimate.maxStudentsPerRoom || DEFAULT_SHIFT_CAPACITY, estimate.unallocatedStudentCount)
    }
    const maxSelectedRoomSeats = Math.max(
      ...selectedShifts.map((shift) => shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY),
    )
    const distinctStartSlots = new Set(selectedShifts.map((shift) => shift.startTime)).size
    const existingMaxOccupancy = Math.max(
      ...selectedShifts.map((shift) => shift.assignedTicketsCount ?? 0),
    )
    if (distinctStartSlots <= 1) {
      const projectedPerRoom = Math.ceil(
        (selectedShifts.reduce((sum, shift) => sum + (shift.assignedTicketsCount ?? 0), 0) +
          estimate.unallocatedStudentCount) /
          selectedShifts.length,
      )
      return Math.min(maxSelectedRoomSeats, Math.max(existingMaxOccupancy, projectedPerRoom))
    }
    return Math.min(
      maxSelectedRoomSeats,
      existingMaxOccupancy + estimate.unallocatedStudentCount,
    )
  }, [dryRunResult, estimate, selectedShifts, shifts, mode])

  const insufficientSetsWarning =
    effectiveAssignHandedOverExamSets &&
    estimate !== null &&
    requiredSetsPerRoomEstimate > 0 &&
    estimate.handedOverExamSetCount < requiredSetsPerRoomEstimate

  const confirmSeatRangeText = useMemo(() => {
    const capacities = (
      dryRunResult
        ? dryRunResult.shiftGroups.flatMap((group) => group.rooms.map((room) => room.maxSeats))
        : selectedShifts.map((shift) => shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY)
    ).filter((seats) => Number.isFinite(seats) && seats > 0)
    if (capacities.length === 0) return 'theo sức chứa từng phòng'
    const minCap = Math.min(...capacities)
    const maxCap = Math.max(...capacities)
    return minCap === maxCap
      ? `từ 1 đến ${maxCap}`
      : `từ 1 đến tối đa ${maxCap} theo sức chứa từng phòng`
  }, [dryRunResult, selectedShifts])

  return (
    <>
      <FormDialog
        open={open}
        align="center"
        size="xl"
        variant="calm"
        icon={Shuffle}
        eyebrow="CHIA PHÒNG NGẪU NHIÊN"
        title="Chia phòng ngẫu nhiên & Cân bằng ca cuối"
        busy={committing}
        onClose={() => !committing && onClose()}
        footer={
          <DialogFooter variant="calm">
            <button
              type="button"
              className={eoUi.btnOutline}
              disabled={
                runningDryRun ||
                committing ||
                scheduledShifts.length === 0 ||
                effectiveShiftIds.length === 0
              }
              onClick={runDryRun}
            >
              {runningDryRun ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Shuffle className="size-4" />
              )}
              {dryRunResult ? 'Chạy thử lại' : 'Xem trước phân bổ'}
            </button>
            <button
              type="button"
              className={eoUi.btnPrimary}
              disabled={
                runningDryRun ||
                committing ||
                !dryRunResult ||
                dryRunResult.newlyAllocatedCount === 0
              }
              onClick={() => setShowCommitConfirm(true)}
            >
              <CheckCircle2 className="size-4" /> Xác nhận phân bổ chính thức
            </button>
          </DialogFooter>
        }
      >
        <div className="space-y-3.5">
          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
            >
              {error}
            </div>
          ) : null}

          {insufficientSetsWarning ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Đã bàn giao {estimate?.handedOverExamSetCount} bộ đề. Dự kiến cần {requiredSetsPerRoomEstimate} bộ cho các ca thi.
              </span>
            </div>
          ) : null}

          <div className={cn(eoUi.insetBox, 'space-y-2.5 p-4')}>
            <p className="text-xs font-semibold text-[#0F2854]">
              Phòng đích tham gia phân bổ ({effectiveShiftIds.length}/{scheduledShifts.length})
            </p>
            {scheduledShifts.length === 0 ? (
              <p className="text-xs text-[#64748B]">
                {expiredUnopenedShiftCount > 0
                  ? `Hiện có ${expiredUnopenedShiftCount} phòng đã quá giờ kết thúc dự kiến nên không thể phân bổ tự động. Hãy cập nhật khung giờ ở Bước 2 hoặc tạo phòng mới.`
                  : 'Chưa có phòng thi nào ở trạng thái đã lên lịch và chưa mở đề. Hãy tạo thêm phòng trước khi chia phòng.'}
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {scheduledShifts.map((shift) => {
                  const checked = effectiveShiftIds.includes(shift.id)
                  return (
                    <label
                      key={shift.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border-[1.5px] border-[#6C99C9] bg-white px-3 py-2 text-xs font-medium text-[#0F2854] shadow-2xs transition-colors hover:border-[#1C4D8D] hover:bg-[#F5FAFE]"
                    >
                      <input
                        type="checkbox"
                        className="accent-[#1C4D8D]"
                        checked={checked}
                        onChange={() => toggleShift(shift.id)}
                      />
                      <span className="truncate">
                        {shift.shiftName} · {shift.roomLab} ({shift.assignedTicketsCount ?? 0}/
                        {shift.maxSeats ?? 24})
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
            {scheduledShifts.length > 0 && effectiveShiftIds.length === 0 ? (
              <p className="text-xs font-medium text-amber-800">
                Vui lòng chọn ít nhất một phòng thi để xem trước phân bổ.
              </p>
            ) : null}

            {expiredUnopenedShiftCount > 0 && scheduledShifts.length > 0 ? (
              <p className="text-xs text-[#526D8F]">
                Đã loại trừ {expiredUnopenedShiftCount} phòng đã quá giờ kết thúc khỏi danh sách mặc định.
              </p>
            ) : null}

            <div className="space-y-1 pt-2">
              <label
                className={cn(
                  'inline-flex items-center gap-2 text-xs font-medium',
                  hasHandedOverSets
                    ? 'cursor-pointer text-[#1C4D8D]'
                    : 'cursor-not-allowed text-[#64748B]',
                )}
              >
                <input
                  type="checkbox"
                  className="accent-[#1C4D8D]"
                  disabled={!hasHandedOverSets || committing}
                  checked={effectiveAssignHandedOverExamSets}
                  onChange={(event) => {
                    setAssignHandedOverExamSets(event.target.checked)
                    setDryRunResult(null)
                  }}
                />
                Đồng thời phát bộ đề đã bàn giao cho các phòng
              </label>
              {!hasHandedOverSets ? (
                <p className="text-[11px] font-medium text-amber-800">
                  Chưa có bộ đề nào được Trưởng Bộ môn bàn giao (0 bộ đề) — cần nhận bàn giao ở Bước 3 trước khi phát bộ đề.
                </p>
              ) : null}
            </div>
          </div>

          {runningDryRun && !dryRunResult ? (
            <div className={cn(eoUi.insetBox, 'flex items-center justify-center gap-2 px-4 py-6 text-xs font-medium text-[#3A5A80]')}>
              <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
              Đang tính toán dự kiến chia phòng thi…
            </div>
          ) : dryRunResult ? (
            <div className={cn(eoUi.modalSection, 'eo-step-enter space-y-3 p-4')}>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-[#475569]">
                <span>
                  Tổng thí sinh hợp lệ: <strong className="font-semibold text-[#0F2854]">{dryRunResult.totalEligibleStudents}</strong> · Đã
                  xếp trước đó: <strong className="font-semibold text-[#0F2854]">{dryRunResult.previouslyAllocatedCount}</strong> · Dự kiến
                  xếp mới:{' '}
                  <strong className="font-semibold text-[#1C4D8D]">{dryRunResult.newlyAllocatedCount}</strong>
                </span>
                <span className={eoUi.pillBrand}>Bản xem trước</span>
              </div>

              <div className="space-y-3">
                {dryRunResult.shiftGroups.map((group, idx) => (
                  <div
                    key={`${group.startTime}-${idx}`}
                    className={cn(eoUi.insetBox, 'p-3')}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#0F2854]">
                        Khung ca #{idx + 1} · {group.totalAssignedInGroup} thí sinh
                      </span>
                      {group.isFinalBalancedShift ? (
                        <span className={eoUi.pillSuccess}>
                          Cân bằng đều ca cuối (chênh &le; 1 SV)
                        </span>
                      ) : null}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {group.rooms.map((room) => (
                        <div
                          key={room.shiftId}
                          className={cn(eoUi.innerCard, 'p-2.5 text-xs')}
                        >
                          <div className="flex items-center justify-between font-semibold text-[#0F2854]">
                            <span>{room.roomLab}</span>
                            <span className="font-mono text-[#1C4D8D] tabular-nums">
                              {room.totalAfter}/{room.maxSeats}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] text-[#64748B]">
                            Trước: {room.assignedBefore} · Xếp mới: +{room.assignedNow}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </FormDialog>

      {showCommitConfirm && dryRunResult ? (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          eyebrow="XÁC NHẬN CHIA PHÒNG NGẪU NHIÊN"
          title={`Phân bổ ${dryRunResult.newlyAllocatedCount} thí sinh vào phòng thi?`}
          message={`Hệ thống sẽ xếp thí sinh ngẫu nhiên vào các phòng, tự đánh số ghế ${confirmSeatRangeText} và giữ nguyên toàn bộ vé đã xếp trước đó.`}
          confirmLabel="Xác nhận chia phòng"
          cancelLabel="Quay lại"
          pending={committing}
          onConfirm={() => void executeCommit()}
          onCancel={() => !committing && setShowCommitConfirm(false)}
        />
      ) : null}
    </>
  )
}
