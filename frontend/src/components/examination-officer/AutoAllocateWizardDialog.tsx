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
import { ds } from '@/design/system'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { DEFAULT_SHIFT_CAPACITY } from '@/lib/shiftCapacity'

interface AutoAllocateWizardDialogProps {
  open: boolean
  sessionId: string
  shifts: ExamShift[]
  estimate: OfficialExamEnrollmentEstimate | null
  onClose: () => void
  onAllocated: () => Promise<void> | void
}

export function AutoAllocateWizardDialog({
  open,
  sessionId,
  shifts,
  estimate,
  onClose,
  onAllocated,
}: AutoAllocateWizardDialogProps) {
  const scheduledShifts = useMemo(
    () =>
      shifts.filter(
        (shift) => shift.status.toLowerCase() === 'scheduled' && !shift.isExamPublished,
      ),
    [shifts],
  )
  const [selectedShiftIds, setSelectedShiftIds] = useState<string[]>(() =>
    scheduledShifts.map((shift) => shift.id),
  )
  const [assignHandedOverExamSets, setAssignHandedOverExamSets] = useState(true)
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
      void executeDryRun(effectiveShiftIds, assignHandedOverExamSets)
    }, 150)

    return () => {
      clearAutoDryRunTimer()
      dryRunEpochRef.current += 1
    }
  }, [
    assignHandedOverExamSets,
    clearAutoDryRunTimer,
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
    void executeDryRun(effectiveShiftIds, assignHandedOverExamSets)
  }

  const executeCommit = async () => {
    if (commitPendingRef.current || committing || effectiveShiftIds.length === 0) return
    commitPendingRef.current = true
    setCommitting(true)
    setError('')
    try {
      const result = await officialExamService.autoAllocateStudents(sessionId, {
        shiftIds: effectiveShiftIds,
        assignHandedOverExamSets,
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
      toast.error(message)
    } finally {
      commitPendingRef.current = false
      setCommitting(false)
    }
  }

  const requiredSetsPerRoomEstimate = useMemo(() => {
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
  }, [dryRunResult, estimate, selectedShifts])

  const insufficientSetsWarning =
    assignHandedOverExamSets &&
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
              className={ds.outlineButton}
              disabled={committing}
              onClick={onClose}
            >
              Đóng
            </button>
            <button
              type="button"
              className={ds.outlineButton}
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
              className={ds.primaryButton}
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
        <div className="space-y-3">
          {error ? (
            <div
              role="alert"
              className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
            >
              {error}
            </div>
          ) : null}

          {insufficientSetsWarning ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#f3c2c8] bg-[#fff5f6] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Số bộ đề đã bàn giao ({estimate?.handedOverExamSetCount}) nhỏ hơn sĩ số phòng cần
                phát đề không trùng. Tắt tùy chọn phát đề đồng thời hoặc bổ sung thêm bộ đề đã bàn
                giao.
              </span>
            </div>
          ) : null}

          <div className="space-y-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4">
            <p className="text-xs font-bold text-[#0F2854] uppercase">
              Phòng đích tham gia phân bổ ({effectiveShiftIds.length}/{scheduledShifts.length})
            </p>
            {scheduledShifts.length === 0 ? (
              <p className="text-xs font-medium text-[#1E3A5F]">
                Chưa có phòng thi nào ở trạng thái đã lên lịch và chưa mở đề. Hãy tạo thêm phòng
                trước khi chia phòng.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {scheduledShifts.map((shift) => {
                  const checked = effectiveShiftIds.includes(shift.id)
                  return (
                    <label
                      key={shift.id}
                      className="flex cursor-pointer items-center gap-2 rounded-lg border border-[#7290B0] bg-white px-3 py-2 text-xs font-semibold text-[#0F2854]"
                    >
                      <input
                        type="checkbox"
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
              <p className="text-xs font-semibold text-[#8a5511]">
                Vui lòng chọn ít nhất một phòng thi để xem trước phân bổ.
              </p>
            ) : null}

            <label className="mt-2 inline-flex items-center gap-2 pt-2 text-xs font-semibold text-[#1C4D8D]">
              <input
                type="checkbox"
                checked={assignHandedOverExamSets}
                onChange={(event) => {
                  setAssignHandedOverExamSets(event.target.checked)
                  setDryRunResult(null)
                }}
              />
              Đồng thời phát bộ đề đã bàn giao không trùng trong từng phòng
            </label>
          </div>

          {runningDryRun && !dryRunResult ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[#CBD8E6] bg-[#F8FBFD] px-4 py-6 text-xs font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
              Đang tính toán dự kiến chia phòng thi…
            </div>
          ) : dryRunResult ? (
            <div className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#0F2854]">
                <span>
                  Tổng thí sinh hợp lệ: <strong>{dryRunResult.totalEligibleStudents}</strong> · Đã
                  xếp trước đó: <strong>{dryRunResult.previouslyAllocatedCount}</strong> · Dự kiến
                  xếp mới:{' '}
                  <strong className="text-[#1C4D8D]">{dryRunResult.newlyAllocatedCount}</strong>
                </span>
                <span className={ds.infoChip}>Bản xem trước</span>
              </div>

              <div className="space-y-3">
                {dryRunResult.shiftGroups.map((group, idx) => (
                  <div
                    key={`${group.startTime}-${idx}`}
                    className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#0F2854]">
                        Khung ca #{idx + 1} · {group.totalAssignedInGroup} thí sinh
                      </span>
                      {group.isFinalBalancedShift ? (
                        <span className={ds.successChip}>
                          Cân bằng đều ca cuối (chênh &le; 1 SV)
                        </span>
                      ) : null}
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {group.rooms.map((room) => (
                        <div
                          key={room.shiftId}
                          className="rounded-lg border border-[#d6e4f2] bg-white p-2.5 text-xs"
                        >
                          <div className="flex items-center justify-between font-bold text-[#0F2854]">
                            <span>{room.roomLab}</span>
                            <span className="font-mono text-[#1C4D8D]">
                              {room.totalAfter}/{room.maxSeats}
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] font-medium text-[#1E3A5F]">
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
