import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  FileBarChart2,
  FileCheck2,
  KeyRound,
  Laptop,
  LoaderCircle,
  Radio,
  RefreshCw,
  ScanSearch,
  Send,
  Shuffle,
  TicketCheck,
  Trash2,
} from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import { proctorService } from '@/services/proctor.service'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type { ProctorSeatItem } from '@/types/proctor.types'
import type {
  ExamAttemptType,
  ExamSet,
  ExamShift,
  OfficialExamEnrollmentEstimate,
  OfficialExamSession,
  OfficialShiftStatusValue,
} from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { userMessage } from '@/lib/userMessage'
import { toast } from '@/components/common/toastStore'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  getShiftCapacityMetrics,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import { CourseAttemptTabs } from '@/components/examination-officer/CourseAttemptTabs'
import { CandidateRosterImportPanel } from '@/components/examination-officer/CandidateRosterImportPanel'
import { RequestExamPreparationDialog } from '@/components/examination-officer/RequestExamPreparationDialog'
import { RoomEstimateBanner } from '@/components/examination-officer/RoomEstimateBanner'
import { BatchShiftCreatorModal } from '@/components/examination-officer/BatchShiftCreatorModal'
import { AutoAllocateWizardDialog } from '@/components/examination-officer/AutoAllocateWizardDialog'
import {
  UnlockDeviceDialog,
  type UnlockDeviceTarget,
} from '@/components/examination-officer/UnlockDeviceDialog'
import {
  resolveShiftStaffPools,
  toDateTimeLocalValue,
} from '@/components/examination-officer/shiftStaffHelpers'
import { ShiftTimeRangePicker } from '@/components/examination-officer/ShiftTimeRangePicker'
import {
  formatAttemptTypeLabel,
  formatEoDate,
  formatEoDateTime,
  formatEoTimeRange,
  formatPreparationStatusLabel,
  getExamSetStatusLabel,
  getShiftStatusMeta,
  getTicketStatusMeta,
} from '@/components/examination-officer/eoFormatters'

const NON_UNLOCKABLE_STATUSES = new Set([
  'SUBMITTED',
  'AI_GRADED',
  'AUDITED',
  'PUBLISHED',
])

const SHIFT_STATUS_OPTIONS: Array<{ value: OfficialShiftStatusValue; label: string }> = [
  { value: 'scheduled', label: 'Đã lên lịch' },
  { value: 'in_progress', label: 'Đang diễn ra' },
  { value: 'completed', label: 'Đã kết thúc' },
  { value: 'cancelled', label: 'Đã hủy' },
]

type DetailStepId = 1 | 2 | 3 | 4

function parseDetailStepParam(raw: string | null): DetailStepId {
  if (raw === '2') return 2
  if (raw === '3') return 3
  if (raw === '4') return 4
  return 1
}

export function ExaminationOfficerExamDetailPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  return <ExaminationOfficerExamDetailContent key={sessionId} sessionId={sessionId} />
}

function ExaminationOfficerExamDetailContent({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const activeStep: DetailStepId = parseDetailStepParam(searchParams.get('step'))
  const setActiveStep = useCallback(
    (next: DetailStepId | ((prev: DetailStepId) => DetailStepId)) => {
      setSearchParams(
        (prevParams) => {
          const current = parseDetailStepParam(prevParams.get('step'))
          const resolved = typeof next === 'function' ? next(current) : next
          const nextParams = new URLSearchParams(prevParams)
          if (resolved === 1) {
            nextParams.delete('step')
          } else {
            nextParams.set('step', String(resolved))
          }
          return nextParams
        },
        { replace: true },
      )
    },
    [setSearchParams],
  )
  const [allSessions, setAllSessions] = useState<OfficialExamSession[]>([])
  const [session, setSession] = useState<OfficialExamSession | null>(null)
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [examSets, setExamSets] = useState<ExamSet[]>([])
  const [estimate, setEstimate] = useState<OfficialExamEnrollmentEstimate | null>(null)
  const [preparation, setPreparation] = useState<ExamPreparation | null>(null)
  const [showRequestPrepModal, setShowRequestPrepModal] = useState(false)
  const [proctors, setProctors] = useState<ShiftStaffCandidate[]>([])
  const [examiners, setExaminers] = useState<ShiftStaffCandidate[]>([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [creatingAttempt, setCreatingAttempt] = useState(false)

  const [showBatchShiftModal, setShowBatchShiftModal] = useState(false)
  const [showAutoAllocateModal, setShowAutoAllocateModal] = useState(false)

  const [editingShift, setEditingShift] = useState<ExamShift | null>(null)
  const [editMaxSeats, setEditMaxSeats] = useState(String(DEFAULT_SHIFT_CAPACITY))
  const [editShiftName, setEditShiftName] = useState('')
  const [editRoomLab, setEditRoomLab] = useState('')
  const [editStartTime, setEditStartTime] = useState('')
  const [editEndTime, setEditEndTime] = useState('')
  const [editProctorUserId, setEditProctorUserId] = useState('')
  const [editExaminerUserId, setEditExaminerUserId] = useState('')
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState('')

  const [confirmPublishShift, setConfirmPublishShift] = useState<ExamShift | null>(null)
  const [publishBusy, setPublishBusy] = useState(false)
  const [confirmDeleteShift, setConfirmDeleteShift] = useState<ExamShift | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [distributingShiftId, setDistributingShiftId] = useState<string | null>(null)
  const [statusShift, setStatusShift] = useState<ExamShift | null>(null)
  const [nextShiftStatus, setNextShiftStatus] = useState<OfficialShiftStatusValue>('in_progress')
  const [statusBusy, setStatusBusy] = useState(false)
  const [devicesShift, setDevicesShift] = useState<ExamShift | null>(null)
  const [deviceSeats, setDeviceSeats] = useState<ProctorSeatItem[]>([])
  const [loadingDevices, setLoadingDevices] = useState(false)
  const [unlockTarget, setUnlockTarget] = useState<UnlockDeviceTarget | null>(null)
  const [rosterRefreshKey, setRosterRefreshKey] = useState(0)

  const loadEpochRef = useRef(0)
  const devicesEpochRef = useRef(0)

  const closeDevicesDialog = () => {
    devicesEpochRef.current += 1
    setDevicesShift(null)
    setDeviceSeats([])
    setLoadingDevices(false)
  }

  const openDevicesDialog = async (shift: ExamShift) => {
    const epoch = ++devicesEpochRef.current
    setDevicesShift(shift)
    setDeviceSeats([])
    if (typeof proctorService.getShiftAttendance !== 'function') return
    setLoadingDevices(true)
    try {
      const monitor = await proctorService.getShiftAttendance(shift.id)
      if (epoch !== devicesEpochRef.current) return
      setDeviceSeats(monitor.seats.filter((seat) => seat.isOccupied && Boolean(seat.ticketId)))
    } catch (loadError) {
      if (epoch !== devicesEpochRef.current) return
      toast.error(userMessage(loadError, 'Không tải được danh sách thiết bị dự thi của ca thi.'))
    } finally {
      if (epoch === devicesEpochRef.current) {
        setLoadingDevices(false)
      }
    }
  }

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    try {
      const estimatePromise =
        typeof officialExamService.getEnrollmentEstimate === 'function'
          ? Promise.resolve(officialExamService.getEnrollmentEstimate(sessionId)).catch(() => null)
          : Promise.resolve(null)
      const preparationPromise =
        typeof examPreparationService.list === 'function'
          ? Promise.resolve(examPreparationService.list(sessionId)).catch(
              () => [] as ExamPreparation[],
            )
          : Promise.resolve([] as ExamPreparation[])

      const [sessions, shiftResult, estimateResult, preparationsResult] = await Promise.all([
        officialExamService.getSessions(),
        officialExamService.getShifts({ sessionId }),
        estimatePromise,
        preparationPromise,
      ])
      if (epoch !== loadEpochRef.current) return
      const currentSession = sessions.find((item) => item.id === sessionId) ?? null
      setAllSessions(sessions)
      setSession(currentSession)
      setShifts(shiftResult)
      setEstimate(estimateResult)
      setPreparation(preparationsResult.find((item) => item.sessionId === sessionId) ?? null)
      const setsResult = currentSession
        ? await officialExamService.getExamSets({
            courseId: currentSession.courseId,
            sessionId,
            status: 'HANDED_OVER',
          })
        : []
      if (epoch !== loadEpochRef.current) return
      setExamSets(setsResult)
      if (currentSession?.courseId) {
        const pools = await resolveShiftStaffPools(
          currentSession.courseId,
          currentSession.semesterId ?? '',
          shiftResult,
        )
        if (epoch !== loadEpochRef.current) return
        setProctors(pools.proctors)
        setExaminers(pools.examiners)
      }
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      setError(userMessage(loadError, 'Không tải được chi tiết đợt thi.'))
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [sessionId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
      devicesEpochRef.current += 1
    }
  }, [load])

  const siblingAttempts = useMemo(() => {
    if (!session) return { fe: null, re: null }
    const sameCourse = allSessions.filter(
      (item) =>
        item.courseId === session.courseId &&
        (!session.semesterId || !item.semesterId || item.semesterId === session.semesterId),
    )
    const fe =
      sameCourse.find((item) => (item.examAttemptType ?? 'FE') === 'FE') ??
      ((session.examAttemptType ?? 'FE') === 'FE' ? session : null)
    const re =
      sameCourse.find((item) => item.examAttemptType === 'RE') ??
      (session.examAttemptType === 'RE' ? session : null)
    return { fe, re }
  }, [allSessions, session])

  const handleCreateSiblingAttempt = async (attemptType: ExamAttemptType) => {
    if (!session || creatingAttempt) return
    setCreatingAttempt(true)
    setError('')
    try {
      let createdId = ''
      const attemptName = formatAttemptTypeLabel(attemptType)
      if (
        session.semesterId &&
        typeof officialExamService.batchCreateSessions === 'function'
      ) {
        const batchResult = await officialExamService.batchCreateSessions(session.semesterId, {
          examDate: session.examDate.slice(0, 10),
          examAttemptType: attemptType,
          examInputMode: session.examInputMode,
          transcriptBufferSeconds: session.transcriptBufferSeconds,
          skipExisting: false,
          courses: [{ courseId: session.courseId, examAttemptType: attemptType }],
        })
        createdId = batchResult.sessions[0]?.id ?? ''
      } else {
        const created = await officialExamService.createSession({
          courseId: session.courseId,
          semesterId: session.semesterId ?? null,
          examAttemptType: attemptType,
          examStructureId: session.examStructureId || null,
          title: `${session.title.replace(/\s*\((FE|RE)\)\s*$/i, '')} · ${attemptName}`,
          examDate: session.examDate.slice(0, 10),
          hasFollowUp: false,
          maxFollowUpQuestions: 2,
          examInputMode: session.examInputMode,
          transcriptBufferSeconds: session.transcriptBufferSeconds,
        })
        createdId = created.id
      }
      toast.success(`Đã mở đợt ${attemptName} độc lập cho môn học.`)
      if (createdId) {
        navigate(`/examination-officer/exams/${createdId}`)
      } else {
        await load()
      }
    } catch (createError) {
      const message = userMessage(
        createError,
        `Không thể mở đợt ${formatAttemptTypeLabel(attemptType)}.`,
      )
      setError(message)
      toast.error(message)
    } finally {
      setCreatingAttempt(false)
    }
  }

  const executePublishShift = async () => {
    if (!confirmPublishShift || publishBusy) return
    const shiftId = confirmPublishShift.id
    setPublishBusy(true)
    setError('')
    try {
      const result = await officialExamService.publishShift(shiftId)
      setConfirmPublishShift(null)
      toast.success(result.message || 'Đã mở đề cho ca thi.')
      await load()
    } catch (publishError) {
      const message = userMessage(publishError, 'Không thể mở đề cho ca thi.')
      setError(message)
      toast.error(message)
      setConfirmPublishShift(null)
    } finally {
      setPublishBusy(false)
    }
  }

  const executeDistributeTickets = async (shift: ExamShift) => {
    if (distributingShiftId || typeof officialExamService.distributeShiftTickets !== 'function') {
      return
    }
    setDistributingShiftId(shift.id)
    setError('')
    try {
      const result = await officialExamService.distributeShiftTickets(shift.id)
      toast.success(
        result.message || `Đã phát bộ đề không trùng cho ${result.totalDistributed} thí sinh.`,
      )
      await load()
    } catch (distributeError) {
      const message = userMessage(distributeError, 'Không thể phát bộ đề cho ca thi.')
      setError(message)
      toast.error(message)
    } finally {
      setDistributingShiftId(null)
    }
  }

  const executeUpdateShiftStatus = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      !statusShift ||
      statusBusy ||
      typeof officialExamService.updateShiftStatus !== 'function'
    ) {
      return
    }
    setStatusBusy(true)
    setError('')
    try {
      const updated = await officialExamService.updateShiftStatus(statusShift.id, nextShiftStatus)
      setStatusShift(null)
      toast.success(`Đã chuyển trạng thái ca thi sang "${getShiftStatusMeta(updated.status).label}".`)
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (statusError) {
      const message = userMessage(statusError, 'Không thể cập nhật trạng thái ca thi.')
      setError(message)
      toast.error(message)
    } finally {
      setStatusBusy(false)
    }
  }

  const executeDeleteShift = async () => {
    if (
      !confirmDeleteShift ||
      deleteBusy ||
      typeof officialExamService.deleteShift !== 'function'
    ) {
      return
    }
    setDeleteBusy(true)
    setError('')
    try {
      await officialExamService.deleteShift(confirmDeleteShift.id)
      setConfirmDeleteShift(null)
      toast.success('Đã xóa ca thi chưa phân bổ vé.')
      await load()
    } catch (deleteError) {
      const message = userMessage(deleteError, 'Không thể xóa ca thi.')
      setError(message)
      toast.error(message)
      setConfirmDeleteShift(null)
    } finally {
      setDeleteBusy(false)
    }
  }

  const openEditShift = (shift: ExamShift) => {
    setEditingShift(shift)
    setEditShiftName(shift.shiftName || '')
    setEditRoomLab(shift.roomLab || '')
    setEditStartTime(toDateTimeLocalValue(shift.startTime))
    setEditEndTime(toDateTimeLocalValue(shift.endTime))
    setEditProctorUserId(shift.proctorUserId ?? '')
    setEditExaminerUserId(shift.examinerUserId ?? '')
    setEditMaxSeats(String(shift.maxSeats ?? DEFAULT_SHIFT_CAPACITY))
    setEditError('')
  }

  const editProctorOptions = useMemo(() => {
    if (
      editingShift?.proctorUserId &&
      !proctors.some((candidate) => candidate.userId === editingShift.proctorUserId)
    ) {
      return [
        {
          userId: editingShift.proctorUserId,
          fullName: editingShift.proctorName || 'Giám thị hiện tại',
          detail: 'Giám thị hiện tại',
        },
        ...proctors,
      ]
    }
    return proctors
  }, [editingShift, proctors])

  const editExaminerOptions = useMemo(() => {
    if (
      editingShift?.examinerUserId &&
      !examiners.some((candidate) => candidate.userId === editingShift.examinerUserId)
    ) {
      return [
        {
          userId: editingShift.examinerUserId,
          fullName: editingShift.examinerName || 'Giám khảo hiện tại',
          detail: 'Giám khảo hiện tại',
        },
        ...examiners,
      ]
    }
    return examiners
  }, [editingShift, examiners])

  const submitEditShift = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingShift) return
    const trimmedShiftName = editShiftName.trim()
    if (!trimmedShiftName) {
      const message = 'Vui lòng nhập tên ca thi.'
      setEditError(message)
      toast.error(message)
      return
    }
    const trimmedRoomLab = editRoomLab.trim()
    if (!trimmedRoomLab) {
      const message = 'Vui lòng nhập tên phòng thi.'
      setEditError(message)
      toast.error(message)
      return
    }
    const capacityCheck = validateShiftCapacityInput(editMaxSeats, {
      defaultWhenEmpty: editingShift.maxSeats ?? DEFAULT_SHIFT_CAPACITY,
    })
    if (capacityCheck.error || capacityCheck.value === null) {
      setEditError(capacityCheck.error)
      toast.error(capacityCheck.error)
      return
    }
    const proctorId = editProctorUserId.trim()
    if (!proctorId) {
      const message = 'Vui lòng chọn Giám thị cho ca thi trước khi lưu.'
      setEditError(message)
      toast.error(message)
      return
    }
    const examinerId = editExaminerUserId.trim()
    if (!examinerId) {
      const message = 'Vui lòng chọn Giám khảo cho ca thi trước khi lưu.'
      setEditError(message)
      toast.error(message)
      return
    }
    if (proctorId === examinerId) {
      const message = 'Giám thị và Giám khảo trong cùng một phòng thi phải là hai người khác nhau.'
      setEditError(message)
      toast.error(message)
      return
    }
    const startDate = new Date(editStartTime || editingShift.startTime)
    const endDate = new Date(editEndTime || editingShift.endTime)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      const message = 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu ca thi.'
      setEditError(message)
      toast.error(message)
      return
    }
    setEditBusy(true)
    setEditError('')
    try {
      await officialExamService.updateShift(editingShift.id, {
        shiftName: trimmedShiftName,
        roomLab: trimmedRoomLab,
        startTime: startDate.toISOString(),
        endTime: endDate.toISOString(),
        proctorUserId: proctorId,
        examinerUserId: examinerId,
        maxSeats: capacityCheck.value,
      })
      toast.success('Đã cập nhật ca thi thành công.')
      setEditingShift(null)
      await load()
    } catch (updateError) {
      const message = userMessage(updateError, 'Không cập nhật được ca thi.')
      setEditError(message)
      toast.error(message)
    } finally {
      setEditBusy(false)
    }
  }

  const editCapacityValidation = validateShiftCapacityInput(editMaxSeats, {
    defaultWhenEmpty: editingShift?.maxSeats ?? DEFAULT_SHIFT_CAPACITY,
  })

  const sessionTitle = useMemo(
    () => session?.title || sessionId || 'Kỳ thi chính thức',
    [session, sessionId],
  )
  const activeAttemptType: ExamAttemptType = session?.examAttemptType === 'RE' ? 'RE' : 'FE'
  const activeAttemptLabel = formatAttemptTypeLabel(activeAttemptType)

  const stepStats = useMemo(() => {
    const candidateCount = estimate?.eligibleStudentCount ?? session?.candidateCount ?? 0
    const allocatedCount =
      estimate?.allocatedStudentCount ??
      shifts.reduce((sum, item) => sum + (item.assignedTicketsCount ?? 0), 0)
    const publishedCount = shifts.filter((item) => Boolean(item.isExamPublished)).length
    const gradesPublishedCount = shifts.filter((item) => Boolean(item.isGradesPublished)).length
    return { candidateCount, allocatedCount, publishedCount, gradesPublishedCount }
  }, [estimate, session?.candidateCount, shifts])

  const detailSteps: Array<{
    id: DetailStepId
    title: string
    summary: string
    done: boolean
  }> = [
    {
      id: 1,
      title: 'Chuẩn bị đề & Thí sinh',
      summary: `${examSets.length} đề · ${stepStats.candidateCount} SV`,
      done: examSets.length > 0 && stepStats.candidateCount > 0,
    },
    {
      id: 2,
      title: 'Ca thi & Chia phòng',
      summary: `${shifts.length} phòng · ${stepStats.allocatedCount} đã xếp`,
      done: shifts.length > 0 && stepStats.allocatedCount > 0,
    },
    {
      id: 3,
      title: 'Mở ca & Giám sát',
      summary: `${stepStats.publishedCount}/${shifts.length} đã mở đề`,
      done: shifts.length > 0 && stepStats.publishedCount === shifts.length,
    },
    {
      id: 4,
      title: 'Điểm & Công bố',
      summary: `${stepStats.gradesPublishedCount}/${shifts.length} đã công bố`,
      done: shifts.length > 0 && stepStats.gradesPublishedCount === shifts.length,
    },
  ]

  const sessionStatusHint = session
    ? `${formatEoDate(session.examDate)} · ${getShiftStatusMeta(session.status).label} · Câu hỏi phụ: ${session.hasFollowUp ? `Bật (${session.maxFollowUpQuestions} câu)` : 'Tắt'}`
    : 'Đang tải thông tin đợt thi'

  return (
    <DialogScope name={sessionTitle}>
      <div className={ds.page}>
        <PageBanner
          icon={CalendarDays}
          eyebrow={`CHI TIẾT ĐỢT THI · ${activeAttemptLabel.toUpperCase()}`}
          title={sessionTitle}
          description="Thực hiện lần lượt 4 bước để chuẩn bị đề, sắp phòng thi, giám sát phòng thi và công bố điểm."
          extras={
            <div className="flex flex-wrap gap-2">
              <Link
                to="/examination-officer/exams"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-white/30 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/20"
              >
                <ArrowLeft className="size-3.5" /> Danh sách kỳ thi
              </Link>
              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-white/30 bg-white/10 px-3 text-xs font-bold text-white transition hover:bg-white/20 disabled:opacity-60"
              >
                <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} /> Làm mới
              </button>
            </div>
          }
        />

        {session ? (
          <CourseAttemptTabs
            activeSession={session}
            feSession={siblingAttempts.fe}
            reSession={siblingAttempts.re}
            creatingAttempt={creatingAttempt}
            onCreateAttempt={(attempt) => void handleCreateSiblingAttempt(attempt)}
          />
        ) : null}

        {error ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
          >
            {error}
          </div>
        ) : null}

        <nav
          role="tablist"
          aria-label="Các bước vận hành đợt thi"
          className="grid gap-2 rounded-2xl border border-[#9EB7D2] bg-[#F4F9FD] p-2 sm:grid-cols-2 xl:grid-cols-4"
        >
          {detailSteps.map((stepItem) => {
            const isSelected = activeStep === stepItem.id
            return (
              <button
                key={stepItem.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveStep(stepItem.id)}
                className={cn(
                  'flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition',
                  isSelected
                    ? 'border-[#1C4D8D] bg-white shadow-xs'
                    : stepItem.done
                      ? 'border-[#b7e4cf] bg-[#effaf6]/80 hover:bg-[#effaf6]'
                      : 'border-transparent bg-white/55 hover:border-[#9EB7D2] hover:bg-white',
                )}
              >
                {stepItem.done ? (
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-[#146c54] text-white">
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                  </span>
                ) : (
                  <span
                    className={cn(
                      'grid size-7 shrink-0 place-items-center rounded-full text-xs font-black',
                      isSelected
                        ? 'bg-[#1C4D8D] text-white'
                        : 'bg-[#dbe7f2] text-[#0F2854]',
                    )}
                  >
                    {stepItem.id}
                  </span>
                )}
                <div className="min-w-0">
                  <span className="block truncate text-xs font-black text-[#0F2854]">
                    Bước {stepItem.id} · {stepItem.title}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] font-semibold text-[#1E3A5F]">
                    {stepItem.summary}
                  </span>
                </div>
              </button>
            )
          })}
        </nav>

        {activeStep === 1 ? (
          <div className="space-y-4">
            <RoomEstimateBanner estimate={estimate} loading={loading} />

            <section className={ds.section}>
              <SectionHeader
                icon={TicketCheck}
                title="Bộ đề đã bàn giao"
                badge={examSets.length}
                hint="Gửi yêu cầu chuẩn bị đề tới Trưởng Bộ môn và theo dõi các bộ đề đã bàn giao sẵn sàng sử dụng."
                action={
                  session && session.status.toLowerCase() === 'scheduled' && !preparation ? (
                    <button
                      type="button"
                      onClick={() => setShowRequestPrepModal(true)}
                      className={ds.primaryButton}
                    >
                      <Send className="size-4" /> Yêu cầu chuẩn bị đề
                    </button>
                  ) : null
                }
              />
              {preparation ? (
                <div className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#bcd6ef] bg-[#F4FBFD] px-4 py-3 text-xs text-[#0F2854]">
                  <div className="flex flex-wrap items-center gap-2">
                    <FileCheck2 className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <strong className="text-[#0F2854]">Đã gửi yêu cầu chuẩn bị đề cho Trưởng BM</strong>
                    <span className={ds.infoChip}>
                      {formatPreparationStatusLabel(preparation.status)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-semibold text-[#1E3A5F]">
                    <span>
                      Yêu cầu:{' '}
                      <strong className="text-[#0F2854]">{preparation.requiredSetCount} bộ đề</strong>
                    </span>
                    <span>
                      Đã duyệt / bàn giao:{' '}
                      <strong className="text-[#146c54]">
                        {preparation.status === 'HANDED_OVER'
                          ? preparation.handedOverSetCount
                          : preparation.approvedSetCount}
                        /{preparation.requiredSetCount}
                      </strong>
                    </span>
                    <span>Hạn: {formatEoDateTime(preparation.deadline)}</span>
                  </div>
                </div>
              ) : null}
              <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">
                {examSets.map((examSet) => (
                  <article
                    key={examSet.id}
                    className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <strong className="text-[#0F2854]">{examSet.setCode}</strong>
                      <span className={ds.successChip}>{getExamSetStatusLabel(examSet.status)}</span>
                    </div>
                    <p className="mt-1.5 text-xs font-medium text-[#1E3A5F]">
                      {examSet.questions.length} câu ·{' '}
                      {examSet.handedOverAt
                        ? `Bàn giao ${formatEoDateTime(examSet.handedOverAt)}`
                        : 'Đã bàn giao'}
                    </p>
                  </article>
                ))}
                {!loading && examSets.length === 0 ? (
                  <div className="col-span-full">
                    <EmptyState
                      compact
                      icon={TicketCheck}
                      title="Chưa có bộ đề bàn giao"
                      description="Hiện chưa có bộ đề nào được Trưởng Bộ môn bàn giao cho đợt thi này."
                    />
                  </div>
                ) : null}
              </div>
            </section>

            <CandidateRosterImportPanel
              key={sessionId}
              sessionId={sessionId}
              examAttemptType={activeAttemptType}
              onRosterChanged={load}
              refreshTrigger={rosterRefreshKey}
            />
          </div>
        ) : null}

        {activeStep === 2 ? (
          <section className={ds.section}>
            <SectionHeader
              icon={CalendarDays}
              title="Ca thi & Chia phòng"
              badge={`${shifts.length} phòng`}
              hint={sessionStatusHint}
              action={
                <div className="flex flex-wrap gap-2">
                  {typeof officialExamService.batchOpenShifts === 'function' ? (
                    <button
                      type="button"
                      onClick={() => setShowBatchShiftModal(true)}
                      className={ds.outlineButton}
                    >
                      <Building2 className="size-4" /> + Tạo thêm phòng
                    </button>
                  ) : null}
                  {typeof officialExamService.autoAllocateStudents === 'function' ? (
                    <button
                      type="button"
                      onClick={() => setShowAutoAllocateModal(true)}
                      disabled={shifts.length === 0}
                      className={ds.primaryButton}
                    >
                      <Shuffle className="size-4" /> Chia phòng ngẫu nhiên
                    </button>
                  ) : null}
                </div>
              }
            />
            <div className="grid gap-3 p-5 md:grid-cols-2">
              {shifts.map((shift) => {
                const capacity = getShiftCapacityMetrics(shift)
                const isPublished = Boolean(shift.isExamPublished)
                const statusMeta = getShiftStatusMeta(shift.status)
                const canDeleteShift =
                  typeof officialExamService.deleteShift === 'function' &&
                  capacity.assignedTicketsCount === 0 &&
                  !isPublished
                return (
                  <article
                    key={shift.id}
                    className="flex flex-col justify-between rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate font-bold text-[#0F2854]">
                          {shift.shiftName || shift.id}
                        </h3>
                        <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                          Phòng <strong className="text-[#0F2854]">{shift.roomLab}</strong> ·{' '}
                          {formatEoTimeRange(shift.startTime, shift.endTime)}
                        </p>
                        <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                          Giám thị:{' '}
                          {shift.proctorName ||
                            (shift.proctorUserId ? 'Nhân sự chưa cập nhật tên' : 'Chưa phân công')}{' '}
                          · Giám khảo:{' '}
                          {shift.examinerName ||
                            (shift.examinerUserId ? 'Nhân sự chưa cập nhật tên' : 'Chưa phân công')}
                        </p>
                        <p className="mt-1.5 text-xs font-semibold text-[#1C4D8D]">
                          Sức chứa: {capacity.maxSeats ?? '—'} · Đã xếp:{' '}
                          {capacity.assignedTicketsCount} · Còn trống:{' '}
                          {capacity.remainingSeats ?? '—'}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                        {isPublished ? <span className={ds.successChip}>Đề đã mở</span> : null}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 border-t border-[#e2edf5] pt-3">
                      {typeof officialExamService.distributeShiftTickets === 'function' ? (
                        <button
                          type="button"
                          disabled={
                            distributingShiftId === shift.id || capacity.assignedTicketsCount === 0
                          }
                          onClick={() => void executeDistributeTickets(shift)}
                          className={ds.primaryButton}
                        >
                          {distributingShiftId === shift.id ? (
                            <LoaderCircle className="size-4 animate-spin" />
                          ) : (
                            <Shuffle className="size-4" />
                          )}
                          Phát bộ đề
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => openEditShift(shift)}
                        className={ds.outlineButton}
                      >
                        Cập nhật ca
                      </button>
                      {canDeleteShift ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteShift(shift)}
                          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-rose-500 bg-white px-3 text-xs font-bold text-[#a43d4b] hover:bg-[#fdecec]"
                        >
                          <Trash2 className="size-3.5" /> Xóa ca
                        </button>
                      ) : null}
                    </div>
                  </article>
                )
              })}
              {!loading && shifts.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={CalendarDays}
                    title="Chưa có ca thi"
                    description="Nhấn “+ Tạo thêm phòng” ở góc trên để mở phòng thi cho đợt này."
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 3 ? (
          <section className={ds.section}>
            <SectionHeader
              icon={Radio}
              title="Mở ca & Giám sát phòng thi"
              badge={`${stepStats.publishedCount}/${shifts.length} đã mở đề`}
              hint="Mở đề thi cho từng phòng, chuyển trạng thái ca thi, quản lý thiết bị dự thi và theo dõi phòng thi trực tiếp."
            />
            <div className="grid gap-3 p-5 md:grid-cols-2">
              {shifts.map((shift) => {
                const capacity = getShiftCapacityMetrics(shift)
                const isPublished = Boolean(shift.isExamPublished)
                const statusMeta = getShiftStatusMeta(shift.status)
                return (
                  <article
                    key={shift.id}
                    className="flex flex-col justify-between rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="truncate font-bold text-[#0F2854]">
                          {shift.shiftName || shift.id}
                        </h3>
                        <p className="mt-1 text-xs font-medium text-[#1E3A5F]">
                          Phòng <strong className="text-[#0F2854]">{shift.roomLab}</strong> ·{' '}
                          {formatEoTimeRange(shift.startTime, shift.endTime)}
                        </p>
                        <p className="mt-1 text-xs font-semibold text-[#1C4D8D]">
                          {capacity.assignedTicketsCount}/{capacity.maxSeats ?? 24} thí sinh đã xếp
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                        {isPublished ? <span className={ds.successChip}>Đề đã mở</span> : null}
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 border-t border-[#e2edf5] pt-3">
                      <button
                        type="button"
                        onClick={() => setConfirmPublishShift(shift)}
                        disabled={isPublished || publishBusy}
                        className={ds.primaryButton}
                      >
                        <CheckCircle2 className="size-4" />{' '}
                        {isPublished ? 'Đã mở đề' : 'Mở đề thi'}
                      </button>
                      {typeof officialExamService.updateShiftStatus === 'function' ? (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusShift(shift)
                            setNextShiftStatus(
                              shift.status.toLowerCase() === 'scheduled' ? 'in_progress' : 'completed',
                            )
                          }}
                          className={ds.outlineButton}
                        >
                          Đổi trạng thái
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void openDevicesDialog(shift)}
                        className={ds.outlineButton}
                      >
                        <Laptop className="size-4" /> Thiết bị dự thi
                      </button>
                      <Link
                        to={`/examination-officer/monitor/${shift.id}`}
                        className={ds.outlineButton}
                      >
                        <ScanSearch className="size-4" /> Giám sát trực tiếp
                      </Link>
                    </div>
                  </article>
                )
              })}
              {!loading && shifts.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={ScanSearch}
                    title="Chưa có phòng thi để mở ca"
                    description="Hãy tạo ca thi và chia phòng ở Bước 2 trước khi mở đề và giám sát."
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 4 ? (
          <section className={ds.section}>
            <SectionHeader
              icon={FileBarChart2}
              title="Điểm & Công bố kết quả"
              badge={`${stepStats.gradesPublishedCount}/${shifts.length} đã công bố`}
              hint="Theo dõi tiến độ từng ca thi và mở màn hình hậu kiểm để công bố điểm chính thức."
            />
            {shifts.length === 0 && !loading ? (
              <div className="p-5">
                <EmptyState
                  compact
                  icon={FileBarChart2}
                  title="Chưa có ca thi nào"
                  description="Tạo ca thi ở Bước 2 và hoàn thành ca thi trước khi công bố điểm."
                />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
                    <tr>
                      <th className="px-5 py-3">Ca thi &amp; Phòng</th>
                      <th className="px-5 py-3">Thời gian</th>
                      <th className="px-5 py-3">Sĩ số</th>
                      <th className="px-5 py-3">Trạng thái ca</th>
                      <th className="px-5 py-3">Công bố điểm</th>
                      <th className="px-5 py-3 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#CBD8E6]">
                    {shifts.map((shift) => {
                      const statusMeta = getShiftStatusMeta(shift.status)
                      const isGradesPublished = Boolean(shift.isGradesPublished)
                      return (
                        <tr key={shift.id} className="hover:bg-[#F8FBFD]">
                          <td className="px-5 py-3">
                            <strong className="block text-[#0F2854]">
                              {shift.shiftName || shift.id}
                            </strong>
                            <span className="text-xs font-medium text-[#1E3A5F]">
                              Phòng {shift.roomLab}
                            </span>
                          </td>
                          <td className="px-5 py-3 whitespace-nowrap text-xs font-medium text-[#1E3A5F]">
                            {formatEoTimeRange(shift.startTime, shift.endTime)}
                          </td>
                          <td className="px-5 py-3 font-semibold text-[#0F2854]">
                            {shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} SV
                          </td>
                          <td className="px-5 py-3">
                            <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          </td>
                          <td className="px-5 py-3">
                            {isGradesPublished ? (
                              <div>
                                <span className={ds.successChip}>Đã công bố</span>
                                {shift.gradesPublishedAt ? (
                                  <span className="mt-1 block text-[11px] font-medium text-[#1E3A5F]">
                                    {formatEoDateTime(shift.gradesPublishedAt)}
                                  </span>
                                ) : null}
                              </div>
                            ) : (
                              <span className={ds.infoChip}>Chưa công bố</span>
                            )}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <Link
                              to={`/examination-officer/grades/${shift.id}`}
                              className={isGradesPublished ? ds.outlineButton : ds.primaryButton}
                            >
                              <FileBarChart2 className="size-4" />
                              {isGradesPublished ? 'Xem bảng điểm' : 'Công bố điểm'}
                            </Link>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#CBD8E6] bg-white px-4 py-3">
          <button
            type="button"
            disabled={activeStep === 1}
            onClick={() => setActiveStep((prev) => Math.max(1, prev - 1) as DetailStepId)}
            className={ds.outlineButton}
          >
            <ArrowLeft className="size-4" /> Bước trước
          </button>
          <span className="text-xs font-bold text-[#1E3A5F]">
            Đang ở Bước {activeStep} / 4 · {detailSteps[activeStep - 1].title}
          </span>
          <button
            type="button"
            disabled={activeStep === 4}
            onClick={() => setActiveStep((prev) => Math.min(4, prev + 1) as DetailStepId)}
            className={ds.primaryButton}
          >
            Bước tiếp theo <ArrowRight className="size-4" />
          </button>
        </div>

        {showBatchShiftModal ? (
          <BatchShiftCreatorModal
            open
            sessionId={sessionId}
            defaultExamDate={session?.examDate}
            recommendedRooms={
              estimate?.recommendedAdditionalRooms || estimate?.recommendedTotalRooms || 1
            }
            proctors={proctors}
            examiners={examiners}
            onClose={() => setShowBatchShiftModal(false)}
            onCreated={load}
          />
        ) : null}

        {showAutoAllocateModal ? (
          <AutoAllocateWizardDialog
            open
            sessionId={sessionId}
            shifts={shifts}
            estimate={estimate}
            onClose={() => setShowAutoAllocateModal(false)}
            onAllocated={load}
          />
        ) : null}

        {confirmPublishShift ? (
          <ConfirmDialog
            variant="calm"
            tone="warning"
            eyebrow="MỞ ĐỀ THI CHO PHÒNG"
            title="Mở đề thi cho ca thi này?"
            message={`Sau khi mở đề cho ${confirmPublishShift.shiftName || confirmPublishShift.id} (${confirmPublishShift.roomLab}), thí sinh sẽ tải được đề thi khi ca thi chuyển sang trạng thái đang diễn ra.`}
            confirmLabel="Xác nhận mở đề"
            cancelLabel="Hủy"
            pending={publishBusy}
            onConfirm={() => void executePublishShift()}
            onCancel={() => !publishBusy && setConfirmPublishShift(null)}
          />
        ) : null}

        {confirmDeleteShift ? (
          <ConfirmDialog
            variant="calm"
            tone="danger"
            eyebrow="XÓA CA THI TRỐNG"
            title="Xóa ca thi chưa phân bổ vé?"
            message={`Bạn chắc chắn muốn xóa ${confirmDeleteShift.shiftName || confirmDeleteShift.id} (${confirmDeleteShift.roomLab})? Thao tác không thể hoàn tác.`}
            confirmLabel="Xác nhận xóa ca"
            cancelLabel="Hủy"
            pending={deleteBusy}
            onConfirm={() => void executeDeleteShift()}
            onCancel={() => !deleteBusy && setConfirmDeleteShift(null)}
          />
        ) : null}

        {statusShift ? (
          <FormDialog
            open
            align="center"
            size="sm"
            variant="calm"
            icon={CalendarDays}
            eyebrow="TRẠNG THÁI CA THI"
            title="Chuyển trạng thái ca thi"
            busy={statusBusy}
            onClose={() => !statusBusy && setStatusShift(null)}
            footer={
              <DialogFooter className="justify-end bg-white">
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => setStatusShift(null)}
                  disabled={statusBusy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="detail-shift-status-form"
                  disabled={statusBusy}
                  className={ds.primaryButton}
                >
                  {statusBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  Cập nhật trạng thái
                </button>
              </DialogFooter>
            }
          >
            <form
              id="detail-shift-status-form"
              onSubmit={executeUpdateShiftStatus}
              className="grid gap-3"
            >
              <p className="text-xs font-medium text-[#1E3A5F]">
                Ca thi: <strong className="text-[#0F2854]">{statusShift.shiftName}</strong> (
                {statusShift.roomLab}) · Hiện tại:{' '}
                <strong className="text-[#0F2854]">
                  {getShiftStatusMeta(statusShift.status).label}
                </strong>
              </p>
              <label
                className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="next-shift-status"
              >
                Trạng thái mới *
                <select
                  id="next-shift-status"
                  className={ds.field}
                  value={nextShiftStatus}
                  onChange={(event) =>
                    setNextShiftStatus(event.target.value as OfficialShiftStatusValue)
                  }
                >
                  {SHIFT_STATUS_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </form>
          </FormDialog>
        ) : null}

        {editingShift ? (
          <FormDialog
            open
            align="center"
            size="md"
            eyebrow="CẬP NHẬT CA THI"
            title="Cập nhật ca thi"
            icon={CalendarDays}
            busy={editBusy}
            onClose={() => !editBusy && setEditingShift(null)}
            footer={
              <DialogFooter className="justify-end bg-white">
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => setEditingShift(null)}
                  disabled={editBusy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="detail-update-shift-form"
                  disabled={editBusy}
                  className={ds.primaryButton}
                >
                  {editBusy ? <LoaderCircle className="size-4 animate-spin" /> : null}
                  {editBusy ? 'Đang lưu…' : 'Lưu cập nhật ca thi'}
                </button>
              </DialogFooter>
            }
          >
            <form
              id="detail-update-shift-form"
              noValidate
              onSubmit={submitEditShift}
              className="grid gap-3"
            >
              {editError ? (
                <div
                  role="alert"
                  className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
                >
                  {editError}
                </div>
              ) : null}
              <label
                className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="detail-edit-shift-name"
              >
                Tên ca *
                <input
                  id="detail-edit-shift-name"
                  required
                  className={ds.field}
                  value={editShiftName}
                  onChange={(event) => {
                    setEditShiftName(event.target.value)
                    if (editError) setEditError('')
                  }}
                />
              </label>
              <label
                className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="detail-edit-shift-room"
              >
                Tên phòng *
                <input
                  id="detail-edit-shift-room"
                  required
                  className={ds.field}
                  value={editRoomLab}
                  onChange={(event) => {
                    setEditRoomLab(event.target.value)
                    if (editError) setEditError('')
                  }}
                />
              </label>
              <ShiftTimeRangePicker
                startId="detail-edit-start"
                endId="detail-edit-end"
                startLabel="Bắt đầu *"
                endLabel="Kết thúc *"
                startTime={editStartTime}
                endTime={editEndTime}
                mode="edit"
                disabled={editBusy}
                onChange={(nextStart, nextEnd) => {
                  setEditStartTime(nextStart)
                  setEditEndTime(nextEnd)
                  if (editError) setEditError('')
                }}
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <label
                  className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]"
                  htmlFor="detail-edit-proctor"
                >
                  Giám thị *
                  <select
                    id="detail-edit-proctor"
                    required
                    className={ds.field}
                    value={editProctorUserId}
                    onChange={(event) => {
                      setEditProctorUserId(event.target.value)
                      if (editError) setEditError('')
                    }}
                  >
                    <option value="">Chọn Giám thị</option>
                    {editProctorOptions.map((candidate) => (
                      <option
                        key={candidate.userId}
                        value={candidate.userId}
                        disabled={candidate.userId === editExaminerUserId}
                      >
                        {candidate.fullName}
                        {candidate.detail ? ` · ${candidate.detail}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]"
                  htmlFor="detail-edit-examiner"
                >
                  Giám khảo *
                  <select
                    id="detail-edit-examiner"
                    required
                    className={ds.field}
                    value={editExaminerUserId}
                    onChange={(event) => {
                      setEditExaminerUserId(event.target.value)
                      if (editError) setEditError('')
                    }}
                  >
                    <option value="">Chọn Giám khảo</option>
                    {editExaminerOptions.map((candidate) => (
                      <option
                        key={candidate.userId}
                        value={candidate.userId}
                        disabled={candidate.userId === editProctorUserId}
                      >
                        {candidate.fullName}
                        {candidate.detail ? ` · ${candidate.detail}` : ''}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <label
                className="grid gap-1.5 text-xs font-bold text-[#1E3A5F]"
                htmlFor="detail-edit-max-seats"
              >
                Sức chứa tối đa *
                <input
                  id="detail-edit-max-seats"
                  type="number"
                  min={MIN_SHIFT_CAPACITY}
                  max={MAX_SHIFT_CAPACITY}
                  step={1}
                  className={ds.field}
                  value={editMaxSeats}
                  onChange={(event) => {
                    setEditMaxSeats(event.target.value)
                    if (editError) setEditError('')
                  }}
                />
                {editMaxSeats.trim() !== '' && editCapacityValidation.error ? (
                  <span role="alert" className="text-[11px] font-semibold text-[#a43d4b]">
                    {editCapacityValidation.error}
                  </span>
                ) : null}
              </label>
            </form>
          </FormDialog>
        ) : null}

        {devicesShift ? (
          <FormDialog
            open
            align="center"
            size="lg"
            variant="calm"
            icon={Laptop}
            eyebrow="QUẢN LÝ THIẾT BỊ DỰ THI"
            title={`Thiết bị dự thi · ${devicesShift.shiftName} (${devicesShift.roomLab})`}
            onClose={closeDevicesDialog}
            footer={
              <DialogFooter variant="calm">
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => void openDevicesDialog(devicesShift)}
                  disabled={loadingDevices}
                >
                  <RefreshCw className={loadingDevices ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
                </button>
                <button
                  type="button"
                  className={ds.primaryButton}
                  onClick={closeDevicesDialog}
                >
                  Đóng
                </button>
              </DialogFooter>
            }
          >
            {loadingDevices ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold text-[#1E3A5F]">
                <LoaderCircle className="size-5 animate-spin text-[#1C4D8D]" />
                Đang tải danh sách thiết bị đang gắn trong ca…
              </div>
            ) : deviceSeats.length === 0 ? (
              <EmptyState
                compact
                icon={Laptop}
                title="Chưa có thí sinh gắn thiết bị"
                description="Ca thi hiện chưa có vé thi được cấp hoặc chưa có thí sinh điểm danh thiết bị."
              />
            ) : (
              <div className="max-h-96 space-y-2 overflow-y-auto">
                {deviceSeats.map((seat) => {
                  const canUnlock =
                    Boolean(seat.ticketId && seat.deviceId) &&
                    !seat.isSuspended &&
                    !NON_UNLOCKABLE_STATUSES.has((seat.status || '').toUpperCase())
                  return (
                    <div
                      key={seat.ticketId ?? seat.seatNumber}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <strong className="text-[#0F2854]">
                          Ghế #{String(seat.seatNumber).padStart(2, '0')} · {seat.studentCode}
                          {seat.fullName ? ` — ${seat.fullName}` : ''}
                        </strong>
                        <p className="mt-0.5 font-mono text-[11px] font-medium text-[#1E3A5F]">
                          Thiết bị: {seat.deviceId || 'Chưa điểm danh'} · Trạng thái:{' '}
                          {getTicketStatusMeta(seat.status).label} · Mở khóa:{' '}
                          {seat.deviceUnlockCount ?? 0} lần
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={!canUnlock}
                        onClick={() => {
                          if (!seat.ticketId) return
                          setUnlockTarget({
                            ticketId: seat.ticketId,
                            studentCode: seat.studentCode || seat.studentId || 'Thí sinh',
                            fullName: seat.fullName,
                            seatNumber: seat.seatNumber,
                            deviceId: seat.deviceId,
                            deviceUnlockCount: seat.deviceUnlockCount,
                          })
                        }}
                        className={ds.outlineButton}
                      >
                        <KeyRound className="size-3.5" /> Mở khóa máy
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </FormDialog>
        ) : null}

        {showRequestPrepModal ? (
          <RequestExamPreparationDialog
            open
            sessionId={sessionId}
            sessionTitle={sessionTitle}
            examDate={session?.examDate}
            defaultRequiredSetCount={
              estimate?.recommendedTotalRooms
                ? Math.max(2, Math.min(50, estimate.recommendedTotalRooms))
                : 2
            }
            onClose={() => setShowRequestPrepModal(false)}
            onRequested={load}
          />
        ) : null}

        <UnlockDeviceDialog
          open={Boolean(unlockTarget)}
          target={unlockTarget}
          onClose={() => setUnlockTarget(null)}
          onUnlocked={async () => {
            if (devicesShift) await openDevicesDialog(devicesShift)
            await load()
          }}
        />
      </div>
    </DialogScope>
  )
}
