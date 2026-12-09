import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  FileBarChart2,
  FileCheck2,
  LoaderCircle,
  Play,
  Radio,
  RefreshCw,
  ScanSearch,
  Send,
  Shuffle,
  TicketCheck,
  Trash2,
  UserCog,
  UserPlus,
  UsersRound,
} from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import { examPreparationService } from '@/services/examPreparation.service'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type { ShiftStaffCandidate } from '@/services/course.service'
import type {
  ExamAttemptType,
  ExamSet,
  ExamShift,
  OfficialExamEnrollmentEstimate,
  OfficialExamSession,
  OfficialShiftStatusValue,
} from '@/types/officialExam.types'
import { SectionHeader } from '@/design/ui'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { eoUi } from '@/components/examination-officer/eoUi'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { extractMf04ErrorCode } from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'
import { toast } from '@/components/common/toastStore'
import {
  DEFAULT_SHIFT_CAPACITY,
  MAX_SHIFT_CAPACITY,
  MIN_SHIFT_CAPACITY,
  getShiftCapacityMetrics,
  validateShiftCapacityInput,
} from '@/lib/shiftCapacity'
import { CandidateRosterImportPanel } from '@/components/examination-officer/CandidateRosterImportPanel'
import { RequestExamPreparationDialog } from '@/components/examination-officer/RequestExamPreparationDialog'
import { BatchShiftCreatorModal } from '@/components/examination-officer/BatchShiftCreatorModal'
import { AutoAllocateWizardDialog } from '@/components/examination-officer/AutoAllocateWizardDialog'
import { RoomStudentsModal } from '@/components/examination-officer/RoomStudentsModal'
import {
  ReassignShiftStaffDialog,
  type ReassignShiftStaffTarget,
} from '@/components/examination-officer/ReassignShiftStaffDialog'
import {
  collectBusyScheduleForWindow,
  resolveShiftStaffPools,
  toDateTimeLocalValue,
} from '@/components/examination-officer/shiftStaffHelpers'
import { ExamRoomSelect } from '@/components/examination-officer/ExamRoomSelect'
import { ShiftTimeRangePicker } from '@/components/examination-officer/ShiftTimeRangePicker'
import {
  computeDefaultRequiredExamSets,
  formatAttemptTypeLabel,
  formatEoDate,
  formatEoDateTime,
  formatEoTimeRange,
  formatPreparationStatusLabel,
  formatRoomLabLabel,
  getExamSetStatusLabel,
  getSessionStatusMeta,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'

const SHIFT_STATUS_OPTIONS_BY_CURRENT: Record<
  string,
  Array<{ value: OfficialShiftStatusValue; label: string }>
> = {
  scheduled: [
    { value: 'in_progress', label: 'Đang diễn ra' },
    { value: 'cancelled', label: 'Đã hủy' },
  ],
  in_progress: [
    { value: 'completed', label: 'Đã kết thúc' },
    { value: 'cancelled', label: 'Đã hủy' },
  ],
}

function getAllowedNextShiftStatuses(
  shift?: Pick<ExamShift, 'status' | 'isExamPublished' | 'assignedTicketsCount'> | null,
): Array<{ value: OfficialShiftStatusValue; label: string }> {
  const normalized = (shift?.status ?? '').trim().toLowerCase()
  const baseOptions = SHIFT_STATUS_OPTIONS_BY_CURRENT[normalized] ?? []
  if (normalized === 'scheduled') {
    const canStartFromScheduled =
      Boolean(shift?.isExamPublished) || (shift?.assignedTicketsCount ?? 0) > 0
    if (!canStartFromScheduled) {
      return baseOptions.filter((option) => option.value !== 'in_progress')
    }
  }
  return baseOptions
}

type DetailStepId = 1 | 2 | 3 | 4 | 5

function parseDetailStepParam(raw: string | null): DetailStepId {
  if (raw === '2') return 2
  if (raw === '3') return 3
  if (raw === '4') return 4
  if (raw === '5') return 5
  return 1
}

function getShiftDurationMinutes(shift: ExamShift): number | null {
  const startMs = Date.parse(shift.startTime)
  const endMs = Date.parse(shift.endTime)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) return null
  return Math.floor((endMs - startMs) / 60000)
}

function isShiftDurationShorterError(error: unknown): boolean {
  if (extractMf04ErrorCode(error) === 'SHIFT_DURATION_SHORTER_THAN_BLUEPRINT') {
    return true
  }
  if (typeof error === 'object' && error !== null) {
    const rec = error as Record<string, unknown>
    const response =
      typeof rec.response === 'object' && rec.response !== null
        ? (rec.response as Record<string, unknown>)
        : undefined
    const data =
      response && typeof response.data === 'object' && response.data !== null
        ? (response.data as Record<string, unknown>)
        : rec
    const extensions =
      typeof data.extensions === 'object' && data.extensions !== null
        ? (data.extensions as Record<string, unknown>)
        : undefined
    const status =
      typeof response?.status === 'number'
        ? response.status
        : typeof rec.status === 'number'
          ? rec.status
          : undefined
    const haystack = [
      data.detail,
      data.type,
      data.errorCode,
      data.code,
      extensions?.errorCode,
      extensions?.code,
    ]
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .join(' ')
    return (
      status === 422 &&
      /SHIFT_DURATION_SHORTER_THAN_BLUEPRINT|shift-duration-shorter-than-blueprint|ngắn hơn thời lượng khung đề/i.test(
        haystack,
      )
    )
  }
  return false
}

function resolveEffectiveSessionStatus(
  sessionStatus: string | null | undefined,
  activeShifts: ReadonlyArray<Pick<ExamShift, 'status'>>,
): string {
  const normalized = (sessionStatus ?? '').trim().toLowerCase()
  if (normalized === 'scheduled' && activeShifts.length > 0) {
    if (activeShifts.some((shift) => (shift.status ?? '').trim().toLowerCase() === 'in_progress')) {
      return 'in_progress'
    }
    if (activeShifts.every((shift) => (shift.status ?? '').trim().toLowerCase() === 'completed')) {
      return 'completed'
    }
  }
  return sessionStatus || 'scheduled'
}

function resolveInitialWorkflowStep(params: {
  candidateCount: number
  allocatedCount: number
  activeShifts: ReadonlyArray<Pick<ExamShift, 'status' | 'isExamPublished'>>
  handedOverCount: number
  requiredSetCount?: number | null
  effectiveSessionStatus?: string | null
}): DetailStepId {
  const {
    candidateCount,
    allocatedCount,
    activeShifts,
    handedOverCount,
    requiredSetCount,
    effectiveSessionStatus,
  } = params

  const normalizedSession = (effectiveSessionStatus ?? '').trim().toLowerCase()
  const hasActiveOrFinishedShift = activeShifts.some((shift) => {
    const status = (shift.status ?? '').trim().toLowerCase()
    return status === 'in_progress' || status === 'completed'
  })
  const publishedCount = activeShifts.filter((shift) => Boolean(shift.isExamPublished)).length

  if (
    normalizedSession === 'in_progress' ||
    normalizedSession === 'completed' ||
    hasActiveOrFinishedShift ||
    (activeShifts.length > 0 && allocatedCount > 0 && publishedCount === activeShifts.length)
  ) {
    return 5
  }

  if (candidateCount <= 0 && allocatedCount <= 0) {
    return 1
  }
  if (activeShifts.length === 0) {
    return 2
  }
  const minSetsNeeded = requiredSetCount && requiredSetCount > 0 ? requiredSetCount : 1
  if (handedOverCount < minSetsNeeded) {
    return 3
  }
  return 4
}

export function ExaminationOfficerExamDetailPage() {
  const { sessionId = '' } = useParams<{ sessionId: string }>()
  return <ExaminationOfficerExamDetailContent key={sessionId} sessionId={sessionId} />
}

function ExaminationOfficerExamDetailContent({ sessionId }: { sessionId: string }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const hasExplicitStepParamOnMountRef = useRef(searchParams.has('step'))
  const userChangedStepRef = useRef(false)
  const hasAutoSelectedStepRef = useRef(false)
  const activeStep: DetailStepId = parseDetailStepParam(searchParams.get('step'))
  const setActiveStep = useCallback(
    (next: DetailStepId | ((prev: DetailStepId) => DetailStepId)) => {
      userChangedStepRef.current = true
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
  const [roomStudentsShiftId, setRoomStudentsShiftId] = useState<string | null>(null)
  const [reassignStaffTarget, setReassignStaffTarget] = useState<ReassignShiftStaffTarget | null>(
    null,
  )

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
  const [statusModalError, setStatusModalError] = useState('')
  const [quickStatusTarget, setQuickStatusTarget] = useState<{
    shift: ExamShift
    nextStatus: 'in_progress' | 'completed'
  } | null>(null)
  const [statusBusy, setStatusBusy] = useState(false)
  const [preparationLoadError, setPreparationLoadError] = useState('')
  const [rosterRefreshKey, setRosterRefreshKey] = useState(0)

  const loadEpochRef = useRef(0)
  const editSubmitPendingRef = useRef(false)
  const publishPendingRef = useRef(false)
  const distributePendingRef = useRef(false)
  const statusPendingRef = useRef(false)
  const deletePendingRef = useRef(false)
  const siblingAttemptPendingRef = useRef(false)

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    setPreparationLoadError('')
    try {
      const estimatePromise =
        typeof officialExamService.getEnrollmentEstimate === 'function'
          ? Promise.resolve(officialExamService.getEnrollmentEstimate(sessionId)).catch(() => null)
          : Promise.resolve(null)
      const preparationPromise: Promise<{ ok: boolean; items: ExamPreparation[]; message: string }> =
        typeof examPreparationService.list === 'function'
          ? Promise.resolve(examPreparationService.list(sessionId))
              .then((items) => ({ ok: true, items, message: '' }))
              .catch((prepErr) => ({
                ok: false,
                items: [] as ExamPreparation[],
                message: userMessage(
                  prepErr,
                  'Không tải được trạng thái yêu cầu chuẩn bị đề. Vui lòng thử làm mới.',
                ),
              }))
          : Promise.resolve({ ok: true, items: [] as ExamPreparation[], message: '' })

      const [sessions, shiftResult, estimateResult, prepOutcome] = await Promise.all([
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
      if (prepOutcome.ok) {
        setPreparation(prepOutcome.items.find((item) => item.sessionId === sessionId) ?? null)
      } else {
        setPreparation(null)
        setPreparationLoadError(prepOutcome.message)
      }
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
    if (!session || siblingAttemptPendingRef.current || creatingAttempt) return
    siblingAttemptPendingRef.current = true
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
    } finally {
      siblingAttemptPendingRef.current = false
      setCreatingAttempt(false)
    }
  }

  const executePublishShift = async () => {
    if (!confirmPublishShift || publishPendingRef.current || publishBusy) return
    const shiftId = confirmPublishShift.id
    publishPendingRef.current = true
    setPublishBusy(true)
    setError('')
    try {
      const result = await officialExamService.publishShift(shiftId)
      setConfirmPublishShift(null)
      toast.success(result.message || 'Đã mở đề cho ca thi.')
      await load()
    } catch (publishError) {
      const message = isShiftDurationShorterError(publishError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca để tăng khung giờ ca thi trước khi mở đề.'
        : userMessage(publishError, 'Không thể mở đề cho ca thi.')
      setError(message)
      setConfirmPublishShift(null)
    } finally {
      publishPendingRef.current = false
      setPublishBusy(false)
    }
  }

  const executeDistributeTickets = async (shift: ExamShift) => {
    if (
      distributePendingRef.current ||
      distributingShiftId ||
      typeof officialExamService.distributeShiftTickets !== 'function'
    ) {
      return
    }
    distributePendingRef.current = true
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
    } finally {
      distributePendingRef.current = false
      setDistributingShiftId(null)
    }
  }

  const executeUpdateShiftStatus = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (
      !statusShift ||
      statusPendingRef.current ||
      statusBusy ||
      typeof officialExamService.updateShiftStatus !== 'function'
    ) {
      return
    }
    const allowedOptions = getAllowedNextShiftStatuses(statusShift)
    if (!allowedOptions.some((option) => option.value === nextShiftStatus)) {
      setStatusModalError(
        'Trạng thái chuyển đổi không hợp lệ theo quy trình ca thi. Vui lòng chọn trạng thái hợp lệ.',
      )
      return
    }
    statusPendingRef.current = true
    setStatusBusy(true)
    setStatusModalError('')
    setError('')
    try {
      const updated = await officialExamService.updateShiftStatus(statusShift.id, nextShiftStatus)
      setStatusShift(null)
      setStatusModalError('')
      toast.success(`Đã chuyển trạng thái ca thi sang "${getShiftStatusMeta(updated.status).label}".`)
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (statusError) {
      const message = isShiftDurationShorterError(statusError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca để tăng khung giờ ca thi trước khi bắt đầu ca.'
        : userMessage(statusError, 'Không thể cập nhật trạng thái ca thi.')
      setStatusModalError(message)
    } finally {
      statusPendingRef.current = false
      setStatusBusy(false)
    }
  }

  const executeQuickShiftStatus = async () => {
    if (
      !quickStatusTarget ||
      statusPendingRef.current ||
      statusBusy ||
      typeof officialExamService.updateShiftStatus !== 'function'
    ) {
      return
    }
    const { shift, nextStatus } = quickStatusTarget
    statusPendingRef.current = true
    setStatusBusy(true)
    setError('')
    try {
      const updated = await officialExamService.updateShiftStatus(shift.id, nextStatus)
      setQuickStatusTarget(null)
      toast.success(
        nextStatus === 'in_progress'
          ? `Đã bắt đầu ca thi "${shift.shiftName || shift.id}".`
          : `Đã chuyển trạng thái ca thi sang "${getShiftStatusMeta(updated.status).label}".`,
      )
      setRosterRefreshKey((current) => current + 1)
      await load()
    } catch (statusError) {
      const message = isShiftDurationShorterError(statusError)
        ? 'Thời lượng ca thi đang ngắn hơn thời lượng tối thiểu của Khung đề thi thật. Vui lòng quay lại Bước 2 · Tạo Ca để tăng khung giờ ca thi trước khi bắt đầu ca.'
        : userMessage(statusError, 'Không thể cập nhật trạng thái ca thi.')
      setError(message)
      setQuickStatusTarget(null)
    } finally {
      statusPendingRef.current = false
      setStatusBusy(false)
    }
  }

  const executeDeleteShift = async () => {
    if (
      !confirmDeleteShift ||
      deletePendingRef.current ||
      deleteBusy ||
      typeof officialExamService.deleteShift !== 'function'
    ) {
      return
    }
    deletePendingRef.current = true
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
      setConfirmDeleteShift(null)
    } finally {
      deletePendingRef.current = false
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

  const existingRoomNames = useMemo(
    () =>
      shifts
        .map((item) => item.roomLab)
        .filter((room): room is string => Boolean(room && room.trim())),
    [shifts],
  )

  const editBusySchedule = useMemo(
    () =>
      editingShift
        ? collectBusyScheduleForWindow(shifts, editStartTime, editEndTime, editingShift.id)
        : null,
    [editEndTime, editStartTime, editingShift, shifts],
  )

  const submitEditShift = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!editingShift || editBusy || editSubmitPendingRef.current) return
    const trimmedShiftName = editShiftName.trim()
    if (!trimmedShiftName) {
      const message = 'Vui lòng nhập tên ca thi.'
      setEditError(message)
      return
    }
    const trimmedRoomLab = editRoomLab.trim()
    if (!trimmedRoomLab) {
      const message = 'Vui lòng nhập tên phòng thi.'
      setEditError(message)
      return
    }
    const capacityCheck = validateShiftCapacityInput(editMaxSeats, {
      defaultWhenEmpty: editingShift.maxSeats ?? DEFAULT_SHIFT_CAPACITY,
    })
    if (capacityCheck.error || capacityCheck.value === null) {
      setEditError(capacityCheck.error)
      return
    }
    const proctorId = editProctorUserId.trim()
    if (!proctorId) {
      const message = 'Vui lòng chọn Giám thị cho ca thi trước khi lưu.'
      setEditError(message)
      return
    }
    const examinerId = editExaminerUserId.trim()
    if (!examinerId) {
      const message = 'Vui lòng chọn Giám khảo cho ca thi trước khi lưu.'
      setEditError(message)
      return
    }
    if (proctorId === examinerId) {
      const message = 'Giám thị và Giám khảo trong cùng một phòng thi phải là hai người khác nhau.'
      setEditError(message)
      return
    }
    if (!editStartTime.trim() || !editEndTime.trim()) {
      const message = 'Vui lòng nhập đầy đủ thời gian bắt đầu và kết thúc ca thi.'
      setEditError(message)
      return
    }
    const startDate = new Date(editStartTime)
    const endDate = new Date(editEndTime)
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
      const message = 'Thời gian kết thúc phải lớn hơn thời gian bắt đầu ca thi.'
      setEditError(message)
      return
    }
    editSubmitPendingRef.current = true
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
    } finally {
      editSubmitPendingRef.current = false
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

  const activeShifts = useMemo(
    () => shifts.filter((shift) => shift.status.trim().toLowerCase() !== 'cancelled'),
    [shifts],
  )

  const stepStats = useMemo(() => {
    const candidateCount = estimate?.eligibleStudentCount ?? session?.candidateCount ?? 0
    const allocatedCount =
      estimate?.allocatedStudentCount ??
      activeShifts.reduce((sum, item) => sum + (item.assignedTicketsCount ?? 0), 0)
    const totalCapacity = activeShifts.reduce(
      (sum, item) => sum + (item.maxSeats ?? DEFAULT_SHIFT_CAPACITY),
      0,
    )
    const publishedCount = activeShifts.filter((item) => Boolean(item.isExamPublished)).length
    const gradesPublishedCount = activeShifts.filter((item) => Boolean(item.isGradesPublished)).length
    return { candidateCount, allocatedCount, totalCapacity, publishedCount, gradesPublishedCount }
  }, [activeShifts, estimate, session?.candidateCount])

  const blueprintDurationMinutes =
    session?.blueprintDurationMinutes ?? preparation?.blueprintDurationMinutes ?? null

  const shortShifts = useMemo(() => {
    if (!blueprintDurationMinutes || blueprintDurationMinutes <= 0) return []
    return activeShifts.filter((shift) => {
      const dur = getShiftDurationMinutes(shift)
      return dur !== null && dur < blueprintDurationMinutes
    })
  }, [activeShifts, blueprintDurationMinutes])

  const hasShiftDurationMismatch = Boolean(
    session?.hasShiftDurationMismatch ||
      preparation?.hasShiftDurationMismatch ||
      shortShifts.length > 0,
  )

  const suggestedRequiredSetCount = useMemo(() => {
    if (
      typeof preparation?.suggestedRequiredSetCount === 'number' &&
      preparation.suggestedRequiredSetCount > 0
    ) {
      return preparation.suggestedRequiredSetCount
    }
    return computeDefaultRequiredExamSets({
      shifts: activeShifts,
      eligibleStudentCount: estimate?.eligibleStudentCount,
      maxStudentsPerRoom: estimate?.maxStudentsPerRoom,
      recommendedRoomCount: estimate?.recommendedTotalRooms,
    })
  }, [activeShifts, estimate, preparation?.suggestedRequiredSetCount])

  const handedOverCount = Math.max(
    examSets.length,
    preparation?.handedOverSets?.length ?? 0,
    preparation?.handedOverSetCount ?? 0,
    session?.handedOverSetCount ?? 0,
  )

  const detailSteps: Array<{
    id: DetailStepId
    title: string
    badge: string
    done: boolean
  }> = [
    {
      id: 1,
      title: 'DSSV dự thi',
      badge: `${stepStats.candidateCount} SV`,
      done: stepStats.candidateCount > 0,
    },
    {
      id: 2,
      title: 'Tạo Ca & Phòng',
      badge: `${activeShifts.length} phòng`,
      done: activeShifts.length > 0,
    },
    {
      id: 3,
      title: 'Yêu cầu & Nhận đề',
      badge: `${handedOverCount} đề`,
      done: handedOverCount > 0,
    },
    {
      id: 4,
      title: 'Phân bổ & Phát đề',
      badge: `${stepStats.allocatedCount} SV · ${stepStats.publishedCount}/${activeShifts.length} mở`,
      done:
        activeShifts.length > 0 &&
        stepStats.allocatedCount > 0 &&
        stepStats.publishedCount === activeShifts.length,
    },
    {
      id: 5,
      title: 'Giám sát & Công bố',
      badge: `${stepStats.gradesPublishedCount}/${activeShifts.length} công bố`,
      done: activeShifts.length > 0 && stepStats.gradesPublishedCount === activeShifts.length,
    },
  ]

  const effectiveSessionStatus = useMemo(
    () => (session ? resolveEffectiveSessionStatus(session.status, activeShifts) : null),
    [activeShifts, session],
  )

  useEffect(() => {
    if (
      loading ||
      !session ||
      hasExplicitStepParamOnMountRef.current ||
      userChangedStepRef.current ||
      hasAutoSelectedStepRef.current
    ) {
      return
    }
    hasAutoSelectedStepRef.current = true
    const recommendedStep = resolveInitialWorkflowStep({
      candidateCount: stepStats.candidateCount,
      allocatedCount: stepStats.allocatedCount,
      activeShifts,
      handedOverCount,
      requiredSetCount: preparation?.requiredSetCount,
      effectiveSessionStatus,
    })
    if (recommendedStep !== activeStep) {
      setSearchParams(
        (prevParams) => {
          const nextParams = new URLSearchParams(prevParams)
          if (recommendedStep === 1) {
            nextParams.delete('step')
          } else {
            nextParams.set('step', String(recommendedStep))
          }
          return nextParams
        },
        { replace: true },
      )
    }
  }, [
    activeShifts,
    activeStep,
    effectiveSessionStatus,
    handedOverCount,
    loading,
    preparation?.requiredSetCount,
    session,
    setSearchParams,
    stepStats.allocatedCount,
    stepStats.candidateCount,
  ])

  const sessionStatusHint = session
    ? [
        formatEoDate(session.examDate),
        getSessionStatusMeta(effectiveSessionStatus).label,
        blueprintDurationMinutes ? `Khung đề ${blueprintDurationMinutes} phút` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : 'Đang tải thông tin đợt thi'

  return (
    <DialogScope name={sessionTitle}>
      <div className="space-y-4">
        <header className={cn(eoUi.card, 'px-5 py-4')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              <Link
                to="/examination-officer/exams"
                className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl border border-[#4988C4]/35 bg-[#F6FAFE] text-[#0F2854] transition duration-180 hover:border-[#1C4D8D] hover:bg-white hover:text-[#1C4D8D]"
                aria-label="Quay lại danh sách kỳ thi"
              >
                <ArrowLeft className="size-4" />
              </Link>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={activeAttemptType === 'RE' ? eoUi.pillWarning : eoUi.pillBrand}>
                    {activeAttemptLabel}
                  </span>
                  <h1 className="truncate text-base font-semibold tracking-[-0.015em] text-[#0F2854] sm:text-lg">
                    {sessionTitle}
                  </h1>
                </div>
                <p className="mt-0.5 truncate text-xs text-[#526D8F]">{sessionStatusHint}</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {session ? (
                <div
                  className="inline-flex items-center gap-1 rounded-2xl border border-[#4988C4]/25 bg-[#E9F2FA] p-1 text-xs font-medium"
                  aria-label="Chuyển đợt thi"
                >
                  {siblingAttempts.fe ? (
                    <Link
                      to={`/examination-officer/exams/${siblingAttempts.fe.id}`}
                      className={cn(
                        'rounded-xl px-3 py-1.5 transition',
                        activeAttemptType === 'FE'
                          ? 'bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] font-semibold text-white shadow-xs'
                          : 'text-[#223E66] hover:bg-white/70',
                      )}
                    >
                      Thi lần 1
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={creatingAttempt}
                      onClick={() => void handleCreateSiblingAttempt('FE')}
                      className="rounded-xl px-3 py-1.5 text-[#1C4D8D] hover:bg-white/70 disabled:opacity-50"
                    >
                      + Mở Thi lần 1
                    </button>
                  )}
                  {siblingAttempts.re ? (
                    <Link
                      to={`/examination-officer/exams/${siblingAttempts.re.id}`}
                      className={cn(
                        'rounded-xl px-3 py-1.5 transition',
                        activeAttemptType === 'RE'
                          ? 'bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] font-semibold text-white shadow-xs'
                          : 'text-[#223E66] hover:bg-white/70',
                      )}
                    >
                      Thi lại
                    </Link>
                  ) : (
                    <button
                      type="button"
                      disabled={creatingAttempt}
                      onClick={() => void handleCreateSiblingAttempt('RE')}
                      className="rounded-xl px-3 py-1.5 text-[#1C4D8D] hover:bg-white/70 disabled:opacity-50"
                    >
                      + Mở Thi lại
                    </button>
                  )}
                </div>
              ) : null}

              <button
                type="button"
                onClick={() => void load()}
                disabled={loading}
                className={eoUi.btnOutline}
              >
                <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
              </button>
            </div>
          </div>

          <nav
            role="tablist"
            aria-label="Thanh tác vụ đợt thi"
            className="mt-4 flex gap-2.5 overflow-x-auto border-t border-[#4988C4]/16 pt-3.5 pb-1 [scrollbar-width:thin] lg:grid lg:grid-cols-5 lg:overflow-visible lg:pb-0"
          >
            {detailSteps.map((stepItem, stepIndex) => {
              const isSelected = activeStep === stepItem.id
              return (
                <button
                  key={stepItem.id}
                  type="button"
                  role="tab"
                  tabIndex={isSelected ? 0 : -1}
                  aria-selected={isSelected}
                  onClick={() => setActiveStep(stepItem.id)}
                  onKeyDown={(event) => {
                    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                    event.preventDefault()
                    const nextIdx =
                      event.key === 'Home'
                        ? 0
                        : event.key === 'End'
                          ? detailSteps.length - 1
                          : event.key === 'ArrowRight'
                            ? (stepIndex + 1) % detailSteps.length
                            : (stepIndex - 1 + detailSteps.length) % detailSteps.length
                    const targetStep = detailSteps[nextIdx]
                    if (targetStep) {
                      setActiveStep(targetStep.id)
                      const tablist = event.currentTarget.closest('[role="tablist"]')
                      const tabs = tablist?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                      tabs?.[nextIdx]?.focus()
                    }
                  }}
                  className={cn(
                    'flex min-w-[168px] shrink-0 flex-col justify-between gap-1.5 rounded-xl border px-3.5 py-2.5 text-left text-xs font-semibold transition duration-180 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] lg:min-w-0 lg:shrink',
                    isSelected
                      ? 'border-[#1C4D8D] bg-[linear-gradient(180deg,#F2F8FF_0%,#E6F2FC_100%)] text-[#0F2854] ring-3 ring-[#1C4D8D]/12 shadow-[0_6px_16px_-6px_rgba(28,77,141,0.20)]'
                      : stepItem.done
                        ? 'border-emerald-600/28 bg-[#F4FCF8] text-[#0F2854] hover:border-emerald-600/45 hover:bg-[#EAF8F1]'
                        : 'border-[#4988C4]/28 bg-white text-[#0F2854] hover:border-[#1C4D8D]/45 hover:bg-[#F7FBFF]',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {stepItem.done ? (
                      <CheckCircle2
                        className={cn('size-4 shrink-0', isSelected ? 'text-[#1C4D8D]' : 'text-[#126E57]')}
                        aria-hidden="true"
                      />
                    ) : (
                      <span
                        className={cn(
                          'grid size-6 shrink-0 place-items-center rounded-lg text-[11px] font-semibold',
                          isSelected
                            ? 'bg-[linear-gradient(180deg,#235BA3_0%,#1C4D8D_100%)] text-white shadow-xs'
                            : 'bg-[#EAF2FA] text-[#223E66]',
                        )}
                      >
                        {stepItem.id}
                      </span>
                    )}
                    <span className="min-w-0 leading-snug">{stepItem.title}</span>
                  </span>
                  <span
                    className={cn(
                      'w-fit rounded-full px-2.5 py-0.5 text-[11px] font-medium tabular-nums',
                      isSelected
                        ? 'border border-[#1C4D8D]/20 bg-white/90 text-[#1C4D8D]'
                        : 'bg-[#F1F6FB] text-[#526D8F]',
                    )}
                  >
                    {stepItem.badge}
                  </span>
                </button>
              )
            })}
          </nav>
        </header>

        {error ? (
          <div
            role="alert"
            className="rounded-2xl border border-rose-500/30 bg-[#FDF0F2] px-4 py-3 text-sm font-medium text-[#B8344B]"
          >
            {error}
          </div>
        ) : null}

        {hasShiftDurationMismatch ? (
          <div
            role="alert"
            className={cn(
              eoUi.focusWarn,
              'flex flex-wrap items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-sm text-[#8A5307]',
            )}
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <div>
                <strong>Cảnh báo lệch thời lượng ca thi:</strong> Có ca thi ngắn hơn thời lượng
                Khung đề thi thật
                {blueprintDurationMinutes ? ` (${blueprintDurationMinutes} phút)` : ''}
                {shortShifts.length > 0
                  ? `: ${shortShifts.map((s) => `${s.shiftName} (${getShiftDurationMinutes(s)} phút)`).join(', ')}`
                  : ''}
                . Hệ thống sẽ chặn mở đề cho đến khi điều chỉnh giờ ca thi đủ thời lượng tối thiểu
                theo Khung đề thi thật.
              </div>
            </div>
            {activeStep !== 2 && (
              <button
                type="button"
                className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                onClick={() => setActiveStep(2)}
              >
                Chỉnh giờ ở Bước 2
              </button>
            )}
          </div>
        ) : null}

        {activeStep === 1 ? (
          <CandidateRosterImportPanel
            key={sessionId}
            sessionId={sessionId}
            examAttemptType={activeAttemptType}
            onRosterChanged={load}
            refreshTrigger={rosterRefreshKey}
          />
        ) : null}

        {activeStep === 2 ? (
          <section className={eoUi.card}>
            <SectionHeader
              variant="calm"
              className={eoUi.cardHeader}
              icon={CalendarDays}
              title="Bước 2 · Tạo Ca & Phòng thi"
              badge={
                <span className={eoUi.pillBrand}>
                  {activeShifts.length} phòng · {stepStats.totalCapacity} ghế
                </span>
              }
              hint="Tạo các ca và phòng thi dựa trên DSSV đã import ở Bước 1 trước khi gửi yêu cầu chuẩn bị đề cho Trưởng Bộ Môn."
              action={
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {typeof officialExamService.batchOpenShifts === 'function' ? (
                    <button
                      type="button"
                      onClick={() => setShowBatchShiftModal(true)}
                      className={cn(eoUi.btnPrimary, 'whitespace-nowrap')}
                    >
                      <Building2 className="size-4 shrink-0" /> + Tạo Ca / Phòng
                    </button>
                  ) : null}
                  {activeShifts.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setActiveStep(3)}
                      className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                    >
                      Sang Bước 3 · Yêu cầu đề
                    </button>
                  ) : null}
                </div>
              }
            />

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-[#4988C4]/16 bg-[#F6FAFE] px-5 py-2.5 text-xs font-medium text-[#526D8F]">
              <span>
                Thí sinh đã import:{' '}
                <strong className="font-semibold text-[#0F2854]">{stepStats.candidateCount} SV</strong>
              </span>
              <span>
                Tổng sức chứa:{' '}
                <strong className="font-semibold text-[#0F2854]">{stepStats.totalCapacity} ghế</strong>
              </span>
              {estimate?.recommendedTotalRooms ? (
                <span>
                  Đề xuất:{' '}
                  <strong className="font-semibold text-[#1C4D8D]">
                    {estimate.recommendedTotalRooms} phòng (24 SV/phòng)
                  </strong>
                </span>
              ) : null}
              {blueprintDurationMinutes ? (
                <span>
                  Thời lượng Khung đề:{' '}
                  <strong className="font-semibold text-[#1C4D8D]">{blueprintDurationMinutes} phút</strong>
                </span>
              ) : null}
            </div>

            <div className="grid gap-3 p-5 md:grid-cols-2">
              {shifts.map((shift) => {
                const capacity = getShiftCapacityMetrics(shift)
                const isPublished = Boolean(shift.isExamPublished)
                const statusMeta = getShiftStatusMeta(shift.status)
                const maxSeats = capacity.maxSeats ?? DEFAULT_SHIFT_CAPACITY
                const fillRatio = Math.min(
                  100,
                  Math.round((capacity.assignedTicketsCount / Math.max(1, maxSeats)) * 100),
                )
                const isCancelled = shift.status.trim().toLowerCase() === 'cancelled'
                const shiftDur = getShiftDurationMinutes(shift)
                const isTooShort = Boolean(
                  !isCancelled &&
                    blueprintDurationMinutes &&
                    shiftDur !== null &&
                    shiftDur < blueprintDurationMinutes,
                )
                const canDeleteShift =
                  typeof officialExamService.deleteShift === 'function' &&
                  capacity.assignedTicketsCount === 0 &&
                  !isPublished
                return (
                  <article
                    key={shift.id}
                    className={cn(
                      eoUi.subCard,
                      'flex flex-col justify-between p-4',
                      isTooShort && eoUi.focusWarn,
                    )}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-[#0F2854]">
                            {formatRoomLabLabel(shift.roomLab)} · {shift.shiftName || shift.id}
                          </h3>
                          <p className="mt-1 text-xs text-[#526D8F] tabular-nums">
                            {formatEoTimeRange(shift.startTime, shift.endTime)}
                            {shiftDur !== null ? ` (${shiftDur} phút)` : ''}
                          </p>
                          <p className="mt-1 text-xs text-[#526D8F]">
                            Giám thị:{' '}
                            <strong className="font-semibold text-[#0F2854]">
                              {shift.proctorName ||
                                (shift.proctorUserId ? 'Chưa cập nhật' : 'Chưa gán')}
                            </strong>{' '}
                            · Giám khảo:{' '}
                            <strong className="font-semibold text-[#0F2854]">
                              {shift.examinerName ||
                                (shift.examinerUserId ? 'Chưa cập nhật' : 'Chưa gán')}
                            </strong>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          {isTooShort && (
                            <span className={eoUi.pillDanger}>
                              Ngắn hơn Khung ({blueprintDurationMinutes}p)
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center justify-between text-xs font-medium text-[#223E66] tabular-nums">
                          <span>
                            Sức chứa: {capacity.assignedTicketsCount}/{maxSeats} ghế
                          </span>
                          <span className="text-[#526D8F]">
                            Còn trống {capacity.remainingSeats ?? 0}
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#E6EFF8]">
                          <div
                            className="h-full rounded-full bg-[linear-gradient(90deg,#1C4D8D_0%,#3A7CC9_100%)] transition-all"
                            style={{ width: `${fillRatio}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap gap-2 border-t border-[#4988C4]/15 pt-3">
                      {(() => {
                        const normalizedShiftStatus = (shift.status ?? '').trim().toLowerCase()
                        const isPreOpenEditable =
                          normalizedShiftStatus === 'scheduled' && !shift.isExamPublished
                        const canReassignStaffAfterLock =
                          !isPreOpenEditable &&
                          normalizedShiftStatus !== 'cancelled' &&
                          !shift.isGradesPublished &&
                          typeof officialExamService.reassignShiftStaff === 'function'
                        const editBlockedTitle = shift.isExamPublished
                          ? 'Ca thi đã mở đề, không thể chỉnh sửa thông tin ca.'
                          : normalizedShiftStatus !== 'scheduled'
                            ? 'Chỉ có thể cập nhật ca thi đang ở trạng thái Đã lên lịch trước khi mở đề.'
                            : undefined
                        return (
                          <>
                            <button
                              type="button"
                              disabled={!isPreOpenEditable}
                              title={editBlockedTitle}
                              onClick={() => openEditShift(shift)}
                              className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                            >
                              Cập nhật ca
                            </button>
                            {canReassignStaffAfterLock ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setReassignStaffTarget({
                                    shiftId: shift.id,
                                    shiftName: shift.shiftName,
                                    roomLab: shift.roomLab,
                                    courseId: session?.courseId,
                                    semesterId: session?.semesterId,
                                    startTime: shift.startTime,
                                    endTime: shift.endTime,
                                    proctorUserId: shift.proctorUserId,
                                    proctorName: shift.proctorName,
                                    examinerUserId: shift.examinerUserId,
                                    examinerName: shift.examinerName,
                                  })
                                }
                                className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                              >
                                <UserCog className="size-4" /> Đổi Giám thị / Giám khảo
                              </button>
                            ) : null}
                          </>
                        )
                      })()}
                      {canDeleteShift ? (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteShift(shift)}
                          className={cn(eoUi.btnDangerSoft, 'h-9 px-3 text-xs')}
                        >
                          <Trash2 className="size-3.5" /> Xóa ca
                        </button>
                      ) : null}
                    </div>
                  </article>
                )
              })}
              {loading && shifts.length === 0 ? (
                <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải danh sách ca thi &amp; phòng thi…
                </div>
              ) : !loading && shifts.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={CalendarDays}
                    title="Chưa có ca thi / phòng thi nào"
                    description="Nhấn “+ Tạo Ca / Phòng” để xếp lịch phòng thi. Bạn cũng có thể sang Bước 3 đặt đề sớm cho Trưởng Bộ môn trước khi xếp ca."
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 3 ? (
          <section className={eoUi.card}>
            <SectionHeader
              variant="calm"
              className={eoUi.cardHeader}
              icon={TicketCheck}
              title="Bước 3 · Yêu cầu & Nhận bàn giao Bộ đề"
              badge={
                <span className={eoUi.pillBrand}>
                  {handedOverCount} bộ đề bàn giao · Gợi ý {suggestedRequiredSetCount} bộ
                </span>
              }
              hint="Gửi yêu cầu chuẩn bị đề đến Trưởng Bộ môn (có thể đặt sớm trước khi xếp ca thi) và theo dõi bộ đề được bàn giao."
              action={
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {session &&
                  session.status.toLowerCase() === 'scheduled' &&
                  !preparation &&
                  !preparationLoadError ? (
                    <button
                      type="button"
                      onClick={() => setShowRequestPrepModal(true)}
                      className={cn(eoUi.btnPrimary, 'whitespace-nowrap')}
                    >
                      <Send className="size-4 shrink-0" /> Yêu cầu chuẩn bị đề
                    </button>
                  ) : null}
                  {handedOverCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setActiveStep(4)}
                      className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                    >
                      Sang Bước 4 · Phân bổ &amp; Phát đề
                    </button>
                  ) : null}
                </div>
              }
            />
            {preparationLoadError ? (
              <div
                role="alert"
                className={cn(
                  eoUi.focusDanger,
                  'mx-5 mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-4 py-3 text-xs font-medium text-[#B8344B]',
                )}
              >
                <span>{preparationLoadError}</span>
                <button
                  type="button"
                  onClick={() => void load()}
                  className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                >
                  Thử lại
                </button>
              </div>
            ) : null}
            {activeShifts.length === 0 ? (
              <div
                role="status"
                className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#4988C4]/32 bg-[#F1F8FE] px-4 py-3 text-xs font-medium text-[#223E66]"
              >
                <span className="inline-flex items-center gap-2">
                  <AlertTriangle className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  Đợt thi chưa có ca thi hoạt động nào. Bạn vẫn có thể gửi yêu cầu chuẩn bị đề sớm
                  cho Trưởng Bộ môn và tạo ca thi sau ở Bước 2 trước khi phân bổ thí sinh.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStep(2)}
                  className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                >
                  Sang Bước 2 · Tạo Ca
                </button>
              </div>
            ) : (
              <div className="mx-5 mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-[#4988C4]/25 bg-[#F6FAFE] px-4 py-2.5 text-xs text-[#526D8F]">
                <span>
                  Số ca đang mở:{' '}
                  <strong className="font-semibold text-[#0F2854]">{activeShifts.length} ca</strong>
                </span>
                <span>
                  Gợi ý số bộ đề cần chuẩn bị:{' '}
                  <strong className="font-semibold text-[#1C4D8D]">
                    {suggestedRequiredSetCount} bộ đề
                  </strong>
                </span>
              </div>
            )}
            {preparation ? (
              <div
                className={cn(
                  eoUi.subCard,
                  'mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs text-[#0F2854]',
                )}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <FileCheck2 className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  <strong className="font-semibold text-[#0F2854]">
                    Đã gửi yêu cầu chuẩn bị đề cho Trưởng BM
                  </strong>
                  <span className={eoUi.pillBrand}>
                    {formatPreparationStatusLabel(preparation.status)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-medium text-[#526D8F]">
                  <span>
                    Yêu cầu:{' '}
                    <strong className="font-semibold text-[#0F2854]">
                      {preparation.requiredSetCount} bộ đề
                    </strong>
                  </span>
                  <span>
                    Đã bàn giao:{' '}
                    <strong className="font-semibold text-[#126E57]">
                      {Math.max(
                        examSets.length,
                        preparation.handedOverSets?.length ?? 0,
                        preparation.handedOverSetCount,
                      )}
                      /{preparation.requiredSetCount}
                    </strong>
                  </span>
                  <span>Hạn: {formatEoDateTime(preparation.deadline)}</span>
                </div>
              </div>
            ) : null}
            <div className="grid gap-3 p-5 md:grid-cols-2 xl:grid-cols-3">
              {examSets.map((examSet) => (
                <article key={examSet.id} className={cn(eoUi.subCard, 'min-w-0 p-3.5')}>
                  <div className="flex items-center justify-between gap-2.5">
                    <strong
                      className="min-w-0 truncate font-mono text-xs font-bold text-[#0F2854]"
                      title={examSet.setCode}
                    >
                      {examSet.setCode}
                    </strong>
                    <span className={cn(eoUi.pillSuccess, 'shrink-0 whitespace-nowrap')}>
                      {getExamSetStatusLabel(examSet.status)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs text-[#526D8F]">
                    {examSet.questions.length} câu ·{' '}
                    {examSet.handedOverAt
                      ? `Bàn giao ${formatEoDateTime(examSet.handedOverAt)}`
                      : 'Đã bàn giao'}
                  </p>
                </article>
              ))}
              {loading && examSets.length === 0 ? (
                <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải bộ đề đã bàn giao…
                </div>
              ) : !loading && examSets.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={TicketCheck}
                    title="Chưa có bộ đề bàn giao"
                    description={
                      preparation
                        ? 'Yêu cầu đã được gửi và thông báo cho Trưởng Bộ môn. Bộ đề sẽ xuất hiện ngay sau khi Trưởng Bộ môn chọn bàn giao từ kho.'
                        : 'Nhấn “Yêu cầu chuẩn bị đề” để gửi yêu cầu tới Trưởng Bộ môn.'
                    }
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 4 ? (
          <section className={eoUi.card}>
            <SectionHeader
              variant="calm"
              className={eoUi.cardHeader}
              icon={Shuffle}
              title="Bước 4 · Phân bổ thí sinh & Phát đề"
              badge={
                <span className={eoUi.pillBrand}>
                  {stepStats.allocatedCount}/{Math.max(stepStats.candidateCount, stepStats.allocatedCount)} SV · {stepStats.publishedCount}/{activeShifts.length} đã mở đề
                </span>
              }
              hint="Chia thí sinh vào các phòng thi, phân bổ bộ đề không trùng và mở đề thi trước khi vào ca."
              action={
                <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                  {typeof officialExamService.autoAllocateStudents === 'function' ? (
                    <button
                      type="button"
                      onClick={() => setShowAutoAllocateModal(true)}
                      disabled={activeShifts.length === 0}
                      className={cn(eoUi.btnPrimary, 'whitespace-nowrap')}
                    >
                      <Shuffle className="size-4 shrink-0" /> Chia phòng ngẫu nhiên
                    </button>
                  ) : null}
                  {activeShifts.length > 0 && stepStats.allocatedCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setActiveStep(5)}
                      className={cn(eoUi.btnOutline, 'whitespace-nowrap')}
                    >
                      Sang Bước 5 · Giám sát &amp; Công bố
                    </button>
                  ) : null}
                </div>
              }
            />

            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-[#4988C4]/16 bg-[#F6FAFE] px-5 py-2.5 text-xs font-medium text-[#526D8F]">
              <span>
                Đã xếp:{' '}
                <strong className="font-semibold text-[#0F2854]">
                  {stepStats.allocatedCount}/
                  {Math.max(stepStats.candidateCount, stepStats.allocatedCount)} SV
                </strong>
              </span>
              <span>
                Tổng sức chứa:{' '}
                <strong className="font-semibold text-[#0F2854]">{stepStats.totalCapacity} ghế</strong>
              </span>
              <span>
                Bộ đề bàn giao:{' '}
                <strong className={handedOverCount > 0 ? 'font-semibold text-[#126E57]' : 'font-semibold text-[#B8344B]'}>
                  {handedOverCount} bộ đề
                </strong>
              </span>
            </div>

            {!loading && handedOverCount === 0 ? (
              <div
                role="alert"
                className={cn(
                  eoUi.focusWarn,
                  'mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
                )}
              >
                <span className="inline-flex items-center gap-2">
                  <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
                  Đang chờ Trưởng Bộ môn bàn giao bộ đề cho đợt thi này. Bạn vẫn có thể xếp thí sinh
                  vào phòng trước, nhưng cần đủ bộ đề bàn giao mới có thể phát bộ đề và mở đề thi.
                </span>
                <button
                  type="button"
                  onClick={() => setActiveStep(3)}
                  className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
                >
                  Về Bước 3 · Nhận đề
                </button>
              </div>
            ) : null}

            <div className="grid gap-3 p-5 md:grid-cols-2">
              {shifts.map((shift) => {
                const capacity = getShiftCapacityMetrics(shift)
                const isPublished = Boolean(shift.isExamPublished)
                const statusMeta = getShiftStatusMeta(shift.status)
                const maxSeats = capacity.maxSeats ?? DEFAULT_SHIFT_CAPACITY
                const fillRatio = Math.min(
                  100,
                  Math.round((capacity.assignedTicketsCount / Math.max(1, maxSeats)) * 100),
                )
                const normalizedStatus = (shift.status || 'scheduled').trim().toLowerCase()
                const shiftDur = getShiftDurationMinutes(shift)
                const isTooShort = Boolean(
                  normalizedStatus !== 'cancelled' &&
                    blueprintDurationMinutes &&
                    shiftDur !== null &&
                    shiftDur < blueprintDurationMinutes,
                )
                const isRoomAssignable =
                  normalizedStatus !== 'cancelled' && normalizedStatus !== 'completed'
                const canAddMoreStudents =
                  normalizedStatus === 'scheduled' && (capacity.remainingSeats ?? 0) > 0
                const canDistribute =
                  typeof officialExamService.distributeShiftTickets === 'function' &&
                  !isPublished &&
                  isRoomAssignable
                const distributeDisabledReason =
                  capacity.assignedTicketsCount === 0
                    ? 'Phòng thi chưa có thí sinh nào được xếp ghế.'
                    : handedOverCount === 0
                      ? 'Đang chờ Trưởng Bộ môn bàn giao bộ đề (xem Bước 3).'
                      : handedOverCount < capacity.assignedTicketsCount
                        ? `Chưa đủ bộ đề bàn giao (${handedOverCount}/${capacity.assignedTicketsCount} bộ) để phát không trùng trong phòng.`
                        : undefined
                const canPublish = !isPublished && normalizedStatus === 'scheduled'
                const publishDisabledReason =
                  capacity.assignedTicketsCount === 0
                    ? 'Cần phân bổ ít nhất 1 thí sinh vào phòng trước khi mở đề.'
                    : handedOverCount === 0
                      ? 'Đang chờ Trưởng Bộ môn bàn giao bộ đề (xem Bước 3).'
                      : isTooShort
                        ? `Thời lượng ca thi (${shiftDur} phút) ngắn hơn Khung đề (${blueprintDurationMinutes} phút). Hãy chỉnh giờ ở Bước 2.`
                        : undefined
                const cardBlockerNote = canPublish
                  ? (publishDisabledReason ?? distributeDisabledReason)
                  : canDistribute
                    ? distributeDisabledReason
                    : undefined
                return (
                  <article
                    key={shift.id}
                    onClick={(event) => {
                      if (shouldIgnoreRowClick(event)) return
                      setRoomStudentsShiftId(shift.id)
                    }}
                    className={cn(
                      eoUi.subCardInteractive,
                      'flex cursor-pointer flex-col justify-between p-4',
                      isTooShort
                        ? eoUi.focusDanger
                        : canPublish && !publishDisabledReason
                          ? eoUi.focusReady
                          : undefined,
                    )}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-[#0F2854]">
                            {formatRoomLabLabel(shift.roomLab)} · {shift.shiftName || shift.id}
                          </h3>
                          <p className="mt-1 text-xs text-[#526D8F] tabular-nums">
                            {formatEoTimeRange(shift.startTime, shift.endTime)}
                            {shiftDur !== null ? ` (${shiftDur} phút)` : ''}
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          {isPublished ? <span className={eoUi.pillSuccess}>Đề đã mở</span> : null}
                          {isTooShort ? (
                            <span className={eoUi.pillDanger}>
                              Ngắn hơn Khung ({blueprintDurationMinutes}p)
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <div className="mt-3">
                        <div className="flex items-center justify-between text-xs font-medium text-[#223E66] tabular-nums">
                          <span>
                            Sĩ số: {capacity.assignedTicketsCount}/{maxSeats} ghế
                          </span>
                          <span className="text-[#526D8F]">Còn trống {capacity.remainingSeats ?? 0}</span>
                        </div>
                        <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#E6EFF8]">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all',
                              isPublished
                                ? 'bg-[linear-gradient(90deg,#14765E_0%,#20A080_100%)]'
                                : 'bg-[linear-gradient(90deg,#1C4D8D_0%,#3A7CC9_100%)]',
                            )}
                            style={{ width: `${fillRatio}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    <div
                      data-row-click-ignore="true"
                      className="mt-4 space-y-2 border-t border-[#4988C4]/15 pt-3"
                    >
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => setRoomStudentsShiftId(shift.id)}
                          className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                        >
                          {canAddMoreStudents ? (
                            <UserPlus className="size-3.5" />
                          ) : (
                            <UsersRound className="size-3.5" />
                          )}
                          {canAddMoreStudents
                            ? `+ Thêm SV (${capacity.assignedTicketsCount})`
                            : `Danh sách SV (${capacity.assignedTicketsCount})`}
                        </button>
                        {canDistribute ? (
                          <button
                            type="button"
                            disabled={
                              distributingShiftId === shift.id || Boolean(distributeDisabledReason)
                            }
                            title={distributeDisabledReason}
                            onClick={() => void executeDistributeTickets(shift)}
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            {distributingShiftId === shift.id ? (
                              <LoaderCircle className="size-3.5 animate-spin" />
                            ) : (
                              <Shuffle className="size-3.5" />
                            )}
                            Phát bộ đề
                          </button>
                        ) : null}
                        {canPublish ? (
                          <button
                            type="button"
                            onClick={() => setConfirmPublishShift(shift)}
                            disabled={
                              publishBusy ||
                              distributingShiftId === shift.id ||
                              Boolean(publishDisabledReason)
                            }
                            title={publishDisabledReason}
                            className={cn(eoUi.btnPrimary, 'h-9 px-3 text-xs')}
                          >
                            <CheckCircle2 className="size-3.5" /> Mở đề thi
                          </button>
                        ) : null}
                      </div>
                      {cardBlockerNote ? (
                        <p className="rounded-xl border border-amber-500/30 bg-[#FFF7E6] px-3 py-1.5 text-[11px] font-medium text-[#8A5307]">
                          {cardBlockerNote}
                        </p>
                      ) : null}
                    </div>
                  </article>
                )
              })}
              {loading && shifts.length === 0 ? (
                <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải danh sách phòng thi…
                </div>
              ) : !loading && shifts.length === 0 ? (
                <div className="col-span-full">
                  <EmptyState
                    compact
                    icon={Shuffle}
                    title="Chưa có phòng thi để phân bổ"
                    description="Hãy tạo ca và phòng thi ở Bước 2 trước khi phân bổ sinh viên và phát đề."
                  />
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {activeStep === 5 ? (
          <div className="space-y-4">
            <section className={eoUi.card}>
              <SectionHeader
                variant="calm"
                className={eoUi.cardHeader}
                icon={Radio}
                title="Bước 5 · Điều khiển & Giám sát trực tiếp"
                badge={
                  <span className={eoUi.pillBrand}>
                    {stepStats.publishedCount}/{activeShifts.length} đã mở đề
                  </span>
                }
                hint="Bắt đầu/kết thúc ca thi và mở bảng giám sát trực tiếp phòng thi."
              />
              <div className="grid gap-3 p-5 md:grid-cols-2">
                {shifts.map((shift) => {
                  const capacity = getShiftCapacityMetrics(shift)
                  const isPublished = Boolean(shift.isExamPublished)
                  const statusMeta = getShiftStatusMeta(shift.status)
                  const normalizedStatus = (shift.status || 'scheduled').trim().toLowerCase()
                  const canQuickStart =
                    typeof officialExamService.updateShiftStatus === 'function' &&
                    isPublished &&
                    normalizedStatus === 'scheduled'
                  const canQuickComplete =
                    typeof officialExamService.updateShiftStatus === 'function' &&
                    normalizedStatus === 'in_progress'
                  const canChangeStatus =
                    typeof officialExamService.updateShiftStatus === 'function' &&
                    normalizedStatus === 'scheduled'
                  return (
                    <article
                      key={shift.id}
                      onClick={(event) => {
                        if (shouldIgnoreRowClick(event)) return
                        navigate(`/examination-officer/monitor/${shift.id}`)
                      }}
                      className={cn(
                        eoUi.subCardInteractive,
                        'flex cursor-pointer flex-col justify-between p-4',
                        normalizedStatus === 'in_progress' && eoUi.focusReady,
                      )}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="truncate font-semibold text-[#0F2854]">
                            {shift.shiftName || shift.id}
                          </h3>
                          <p className="mt-1 text-xs text-[#526D8F]">
                            <strong className="font-semibold text-[#0F2854]">
                              {formatRoomLabLabel(shift.roomLab)}
                            </strong>{' '}
                            · {formatEoTimeRange(shift.startTime, shift.endTime)}
                          </p>
                          <p className="mt-1 text-xs font-medium text-[#1C4D8D] tabular-nums">
                            {capacity.assignedTicketsCount}/{capacity.maxSeats ?? 24} thí sinh đã xếp
                          </p>
                          <p className="mt-1 text-xs text-[#526D8F]">
                            Giám thị:{' '}
                            <strong className="font-semibold text-[#0F2854]">
                              {shift.proctorName || 'Chưa gán'}
                            </strong>{' '}
                            · Giám khảo:{' '}
                            <strong className="font-semibold text-[#0F2854]">
                              {shift.examinerName || 'Chưa gán'}
                            </strong>
                          </p>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                          {isPublished ? <span className={eoUi.pillSuccess}>Đề đã mở</span> : null}
                        </div>
                      </div>

                      <div
                        data-row-click-ignore="true"
                        className="mt-4 flex flex-wrap gap-2 border-t border-[#4988C4]/15 pt-3"
                      >
                        {canQuickStart ? (
                          <button
                            type="button"
                            onClick={() =>
                              setQuickStatusTarget({ shift, nextStatus: 'in_progress' })
                            }
                            disabled={statusBusy}
                            className={cn(eoUi.btnPrimary, 'h-9 px-3 text-xs')}
                          >
                            <Play className="size-4" /> Bắt đầu ca
                          </button>
                        ) : null}
                        {canQuickComplete ? (
                          <button
                            type="button"
                            onClick={() =>
                              setQuickStatusTarget({ shift, nextStatus: 'completed' })
                            }
                            disabled={statusBusy}
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            <CheckCircle2 className="size-4" /> Kết thúc ca
                          </button>
                        ) : null}
                        {canChangeStatus ? (
                          <button
                            type="button"
                            onClick={() => {
                              const allowed = getAllowedNextShiftStatuses(shift)
                              const preferred: OfficialShiftStatusValue = isPublished
                                ? 'cancelled'
                                : 'in_progress'
                              setStatusShift(shift)
                              setStatusModalError('')
                              setNextShiftStatus(
                                allowed.some((opt) => opt.value === preferred)
                                  ? preferred
                                  : (allowed[0]?.value ?? 'cancelled'),
                              )
                            }}
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            Đổi trạng thái
                          </button>
                        ) : null}
                        {normalizedStatus !== 'cancelled' &&
                        !shift.isGradesPublished &&
                        typeof officialExamService.reassignShiftStaff === 'function' ? (
                          <button
                            type="button"
                            onClick={() =>
                              setReassignStaffTarget({
                                shiftId: shift.id,
                                shiftName: shift.shiftName,
                                roomLab: shift.roomLab,
                                courseId: session?.courseId,
                                semesterId: session?.semesterId,
                                startTime: shift.startTime,
                                endTime: shift.endTime,
                                proctorUserId: shift.proctorUserId,
                                proctorName: shift.proctorName,
                                examinerUserId: shift.examinerUserId,
                                examinerName: shift.examinerName,
                              })
                            }
                            className={cn(eoUi.btnOutline, 'h-9 px-3 text-xs')}
                          >
                            <UserCog className="size-4" /> Đổi Giám thị / Giám khảo
                          </button>
                        ) : null}
                        <Link
                          to={`/examination-officer/monitor/${shift.id}`}
                          className={cn(
                            normalizedStatus === 'in_progress' ? eoUi.btnPrimary : eoUi.btnOutline,
                            'h-9 px-3 text-xs',
                          )}
                        >
                          <ScanSearch className="size-4" /> Giám sát trực tiếp
                        </Link>
                      </div>
                    </article>
                  )
                })}
                {loading && shifts.length === 0 ? (
                  <div className="col-span-full flex items-center justify-center gap-2 py-8 text-sm font-medium text-[#314C70]">
                    <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                    Đang tải danh sách ca thi…
                  </div>
                ) : !loading && shifts.length === 0 ? (
                  <div className="col-span-full">
                    <EmptyState
                      compact
                      icon={ScanSearch}
                      title="Chưa có ca thi nào để giám sát"
                      description="Hoàn thành Bước 2 → Bước 4 để bắt đầu và giám sát ca thi."
                    />
                  </div>
                ) : null}
              </div>
            </section>

            <section className={eoUi.card}>
              <SectionHeader
                variant="calm"
                className={eoUi.cardHeader}
                icon={FileBarChart2}
                title="Công bố điểm & Xuất biên bản"
                badge={
                  <span className={eoUi.pillBrand}>
                    {stepStats.gradesPublishedCount}/{activeShifts.length} đã công bố
                  </span>
                }
                hint="Theo dõi tiến độ từng ca thi và mở màn hình công bố điểm chính thức (khóa điểm một chiều)."
              />
              {loading && shifts.length === 0 ? (
                <div className="flex items-center justify-center gap-2 p-6 text-sm font-medium text-[#314C70]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" aria-hidden="true" />
                  Đang tải trạng thái công bố điểm…
                </div>
              ) : shifts.length === 0 && !loading ? (
                <div className="p-5">
                  <EmptyState
                    compact
                    icon={FileBarChart2}
                    title="Chưa có ca thi nào"
                    description="Tạo phòng thi và hoàn thành ca thi trước khi công bố điểm."
                  />
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[740px] text-left text-sm">
                    <thead className={eoUi.tableHead}>
                      <tr>
                        <th className="px-4 py-3">Ca thi &amp; Phòng</th>
                        <th className="px-4 py-3 whitespace-nowrap">Thời gian</th>
                        <th className="px-4 py-3 whitespace-nowrap">Sĩ số</th>
                        <th className="px-4 py-3 whitespace-nowrap">Trạng thái ca</th>
                        <th className="px-4 py-3 whitespace-nowrap">Công bố điểm</th>
                        <th className="px-4 py-3 text-right whitespace-nowrap">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className={eoUi.tableBody}>
                      {shifts.map((shift) => {
                        const statusMeta = getShiftStatusMeta(shift.status)
                        const normalizedStatus = (shift.status || 'scheduled').trim().toLowerCase()
                        const isGradesPublished = Boolean(shift.isGradesPublished)
                        const canOpenGradePublication =
                          isGradesPublished || normalizedStatus === 'completed'
                        const gradeActionDisabledReason =
                          normalizedStatus === 'cancelled'
                            ? 'Ca thi đã hủy, không thể công bố điểm.'
                            : normalizedStatus === 'in_progress'
                              ? 'Cần kết thúc ca thi trước khi công bố điểm.'
                              : 'Ca thi chưa bắt đầu hoặc chưa kết thúc.'
                        return (
                          <tr
                            key={shift.id}
                            onClick={(event) => {
                              if (!canOpenGradePublication || shouldIgnoreRowClick(event)) return
                              navigate(`/examination-officer/grades/${shift.id}`)
                            }}
                            className={cn(
                              eoUi.tableRow,
                              canOpenGradePublication && 'cursor-pointer',
                            )}
                          >
                            <td className="px-4 py-3">
                              <strong className="block font-semibold text-[#0F2854]">
                                {shift.shiftName || shift.id}
                              </strong>
                              <span className="text-xs text-[#526D8F]">
                                {formatRoomLabLabel(shift.roomLab)}
                              </span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-xs text-[#314C70] tabular-nums">
                              {formatEoTimeRange(shift.startTime, shift.endTime)}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap font-semibold text-[#0F2854] tabular-nums">
                              {shift.assignedTicketsCount ?? 0}/{shift.maxSeats ?? 24} SV
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <span className={statusMeta.chipClass}>{statusMeta.label}</span>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {isGradesPublished ? (
                                <div>
                                  <span className={eoUi.pillSuccess}>Đã công bố</span>
                                  {shift.gradesPublishedAt ? (
                                    <span className="mt-1 block text-[11px] text-[#526D8F] tabular-nums">
                                      {formatEoDateTime(shift.gradesPublishedAt)}
                                    </span>
                                  ) : null}
                                </div>
                              ) : (
                                <span className={eoUi.pillNeutral}>Chưa công bố</span>
                              )}
                            </td>
                            <td data-row-click-ignore="true" className="px-4 py-3 text-right whitespace-nowrap">
                              {canOpenGradePublication ? (
                                <Link
                                  to={`/examination-officer/grades/${shift.id}`}
                                  className={cn(
                                    isGradesPublished ? eoUi.btnOutline : eoUi.btnPrimary,
                                    'h-9 shrink-0 px-3 text-xs whitespace-nowrap',
                                  )}
                                >
                                  <FileBarChart2 className="size-4 shrink-0" />
                                  {isGradesPublished ? 'Xem bảng điểm' : 'Công bố điểm'}
                                </Link>
                              ) : (
                                <button
                                  type="button"
                                  disabled
                                  title={gradeActionDisabledReason}
                                  className={cn(eoUi.btnOutline, 'h-9 shrink-0 px-3 text-xs whitespace-nowrap')}
                                >
                                  <FileBarChart2 className="size-4 shrink-0" />
                                  Công bố điểm
                                </button>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        ) : null}

        <RoomStudentsModal
          open={Boolean(roomStudentsShiftId && shifts.some((s) => s.id === roomStudentsShiftId))}
          sessionId={sessionId}
          shift={shifts.find((s) => s.id === roomStudentsShiftId) ?? null}
          shifts={shifts}
          onClose={() => setRoomStudentsShiftId(null)}
          onChanged={async () => {
            setRosterRefreshKey((current) => current + 1)
            await load()
          }}
        />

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
            existingShifts={shifts}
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
            message={`Sau khi mở đề cho ${confirmPublishShift.shiftName || confirmPublishShift.id} (${formatRoomLabLabel(confirmPublishShift.roomLab)}), thí sinh sẽ tải được đề thi khi ca thi chuyển sang trạng thái đang diễn ra.`}
            confirmLabel="Xác nhận mở đề"
            cancelLabel="Hủy"
            pending={publishBusy}
            onConfirm={() => void executePublishShift()}
            onCancel={() => !publishBusy && setConfirmPublishShift(null)}
          />
        ) : null}

        {quickStatusTarget ? (
          <ConfirmDialog
            variant="calm"
            tone={quickStatusTarget.nextStatus === 'in_progress' ? 'info' : 'warning'}
            eyebrow={
              quickStatusTarget.nextStatus === 'in_progress' ? 'BẮT ĐẦU CA THI' : 'KẾT THÚC CA THI'
            }
            title={
              quickStatusTarget.nextStatus === 'in_progress'
                ? 'Bắt đầu ca thi ngay bây giờ?'
                : 'Kết thúc ca thi này?'
            }
            message={
              quickStatusTarget.nextStatus === 'in_progress'
                ? `Chuyển ${quickStatusTarget.shift.shiftName || quickStatusTarget.shift.id} (${formatRoomLabLabel(quickStatusTarget.shift.roomLab)}) sang trạng thái Đang diễn ra để thí sinh có thể bắt đầu làm bài.`
                : `Chuyển ${quickStatusTarget.shift.shiftName || quickStatusTarget.shift.id} (${formatRoomLabLabel(quickStatusTarget.shift.roomLab)}) sang trạng thái Đã kết thúc. Sau khi kết thúc sẽ không thể mở lại ca thi.`
            }
            confirmLabel={
              quickStatusTarget.nextStatus === 'in_progress'
                ? 'Xác nhận bắt đầu ca'
                : 'Xác nhận kết thúc ca'
            }
            cancelLabel="Hủy"
            pending={statusBusy}
            onConfirm={() => void executeQuickShiftStatus()}
            onCancel={() => !statusBusy && setQuickStatusTarget(null)}
          />
        ) : null}

        {confirmDeleteShift ? (
          <ConfirmDialog
            variant="calm"
            tone="danger"
            eyebrow="XÓA CA THI TRỐNG"
            title="Xóa ca thi chưa phân bổ vé?"
            message={`Bạn chắc chắn muốn xóa ${confirmDeleteShift.shiftName || confirmDeleteShift.id} (${formatRoomLabLabel(confirmDeleteShift.roomLab)})? Thao tác không thể hoàn tác.`}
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
            onClose={() => {
              if (!statusBusy) {
                setStatusShift(null)
                setStatusModalError('')
              }
            }}
            footer={
              <DialogFooter variant="calm" className="justify-end bg-white">
                <button
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={() => {
                    setStatusShift(null)
                    setStatusModalError('')
                  }}
                  disabled={statusBusy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="detail-shift-status-form"
                  disabled={statusBusy || getAllowedNextShiftStatuses(statusShift).length === 0}
                  className={eoUi.btnPrimary}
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
              {statusModalError ? (
                <div
                  role="alert"
                  className={cn(
                    eoUi.focusDanger,
                    'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#B8344B]',
                  )}
                >
                  {statusModalError}
                </div>
              ) : null}
              <p className="text-xs font-medium text-[#314C70]">
                Ca thi: <strong className="font-semibold text-[#0F2854]">{statusShift.shiftName}</strong> (
                {statusShift.roomLab}) · Hiện tại:{' '}
                <strong className="font-semibold text-[#0F2854]">
                  {getShiftStatusMeta(statusShift.status).label}
                </strong>
              </p>
              {(statusShift.status ?? '').trim().toLowerCase() === 'scheduled' &&
              !statusShift.isExamPublished ? (
                <div
                  role="status"
                  className={cn(
                    eoUi.focusWarn,
                    'rounded-xl border px-3.5 py-2.5 text-xs font-medium text-[#8A5307]',
                  )}
                >
                  {(statusShift.assignedTicketsCount ?? 0) === 0
                    ? 'Ca thi chưa có thí sinh và chưa mở đề — chỉ có thể hủy ca hoặc quay lại Bước 4 để phân bổ thí sinh và mở đề trước khi bắt đầu ca.'
                    : 'Ca thi chưa bấm “Mở đề thi” ở Bước 4. Chuyển sang Đang diễn ra sẽ tự mở đề nếu toàn bộ thí sinh đã được gán bộ đề hợp lệ.'}
                </div>
              ) : null}
              <label
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                htmlFor="next-shift-status"
              >
                Trạng thái mới *
                <div className="relative">
                  <select
                    id="next-shift-status"
                    className={eoUi.selectField}
                    value={nextShiftStatus}
                    disabled={statusBusy}
                    onChange={(event) => {
                      setNextShiftStatus(event.target.value as OfficialShiftStatusValue)
                      if (statusModalError) setStatusModalError('')
                    }}
                  >
                    {getAllowedNextShiftStatuses(statusShift).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#526D8F]"
                    aria-hidden="true"
                  />
                </div>
              </label>
            </form>
          </FormDialog>
        ) : null}

        {editingShift ? (
          <FormDialog
            open
            align="center"
            size="md"
            variant="calm"
            eyebrow="CẬP NHẬT CA THI"
            title="Cập nhật ca thi"
            icon={CalendarDays}
            busy={editBusy}
            onClose={() => !editBusy && setEditingShift(null)}
            footer={
              <DialogFooter variant="calm" className="justify-end bg-white">
                <button
                  type="button"
                  className={eoUi.btnOutline}
                  onClick={() => setEditingShift(null)}
                  disabled={editBusy}
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  form="detail-update-shift-form"
                  disabled={editBusy}
                  className={eoUi.btnPrimary}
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
                  className={cn(
                    eoUi.focusDanger,
                    'rounded-xl border px-4 py-3 text-sm font-medium text-[#B8344B]',
                  )}
                >
                  {editError}
                </div>
              ) : null}
              <label
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                htmlFor="detail-edit-shift-name"
              >
                Tên ca *
                <input
                  id="detail-edit-shift-name"
                  required
                  className={eoUi.inputField}
                  value={editShiftName}
                  onChange={(event) => {
                    setEditShiftName(event.target.value)
                    if (editError) setEditError('')
                  }}
                />
              </label>
              <label
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                htmlFor="detail-edit-shift-room"
              >
                Tên phòng *
                <ExamRoomSelect
                  id="detail-edit-shift-room"
                  required
                  disabled={editBusy}
                  value={editRoomLab}
                  onChange={(nextRoom) => {
                    setEditRoomLab(nextRoom)
                    if (editError) setEditError('')
                  }}
                  existingRooms={existingRoomNames}
                  busyRoomKeys={editBusySchedule?.busyRoomKeys}
                  busyRoomLabels={editBusySchedule?.busyRoomLabels}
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
                  className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#223E66]"
                  htmlFor="detail-edit-proctor"
                >
                  Giám thị *
                  <div className="relative">
                    <select
                      id="detail-edit-proctor"
                      required
                      className={eoUi.selectField}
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
                          {editBusySchedule?.busyStaffIds.has(candidate.userId)
                            ? ' — Bận ca khác cùng giờ'
                            : ''}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#526D8F]"
                      aria-hidden="true"
                    />
                  </div>
                  {editProctorUserId && editBusySchedule?.busyStaffLabels.get(editProctorUserId) ? (
                    <span className="flex items-center gap-1 text-[11px] font-semibold text-[#8A5307]">
                      <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                      Đang bận ca khác cùng giờ (
                      {editBusySchedule.busyStaffLabels.get(editProctorUserId)})
                    </span>
                  ) : null}
                </label>
                <label
                  className="grid min-w-0 gap-1.5 text-xs font-semibold text-[#223E66]"
                  htmlFor="detail-edit-examiner"
                >
                  Giám khảo *
                  <div className="relative">
                    <select
                      id="detail-edit-examiner"
                      required
                      className={eoUi.selectField}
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
                          {editBusySchedule?.busyStaffIds.has(candidate.userId)
                            ? ' — Bận ca khác cùng giờ'
                            : ''}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-[#526D8F]"
                      aria-hidden="true"
                    />
                  </div>
                  {editExaminerUserId &&
                  editBusySchedule?.busyStaffLabels.get(editExaminerUserId) ? (
                    <span className="flex items-center gap-1 text-[11px] font-semibold text-[#8A5307]">
                      <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                      Đang bận ca khác cùng giờ (
                      {editBusySchedule.busyStaffLabels.get(editExaminerUserId)})
                    </span>
                  ) : null}
                </label>
              </div>
              <label
                className="grid gap-1.5 text-xs font-semibold text-[#223E66]"
                htmlFor="detail-edit-max-seats"
              >
                Sức chứa tối đa *
                <input
                  id="detail-edit-max-seats"
                  type="number"
                  min={MIN_SHIFT_CAPACITY}
                  max={MAX_SHIFT_CAPACITY}
                  step={1}
                  className={eoUi.inputField}
                  value={editMaxSeats}
                  onChange={(event) => {
                    setEditMaxSeats(event.target.value)
                    if (editError) setEditError('')
                  }}
                />
                {editMaxSeats.trim() !== '' && editCapacityValidation.error ? (
                  <span role="alert" className="text-[11px] font-semibold text-[#B8344B]">
                    {editCapacityValidation.error}
                  </span>
                ) : null}
              </label>
            </form>
          </FormDialog>
        ) : null}

        <ReassignShiftStaffDialog
          open={Boolean(reassignStaffTarget)}
          target={reassignStaffTarget}
          existingShifts={shifts}
          initialProctors={proctors}
          initialExaminers={examiners}
          onClose={() => setReassignStaffTarget(null)}
          onReassigned={load}
        />

        {showRequestPrepModal ? (
          <RequestExamPreparationDialog
            open
            sessionId={sessionId}
            sessionTitle={sessionTitle}
            examDate={session?.examDate}
            defaultRequiredSetCount={suggestedRequiredSetCount}
            suggestedRequiredSetCount={suggestedRequiredSetCount}
            activeShiftCount={activeShifts.length}
            onGoToCreateShifts={() => setActiveStep(2)}
            onClose={() => setShowRequestPrepModal(false)}
            onRequested={load}
          />
        ) : null}
      </div>
    </DialogScope>
  )
}
