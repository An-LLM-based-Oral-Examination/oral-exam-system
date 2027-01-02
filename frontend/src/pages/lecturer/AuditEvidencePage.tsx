import { useEffectEvent } from 'react'
import { drawerButtons } from '@/design/drawerButtons'
import {
  type ReviewGroup,
  isKioskAutoLocked,
  isShiftEndedForAudit,
  getEffectiveShiftEndMs,
  SUBMISSION_GRACE_PERIOD_MS,
  parseSuspiciousReasons,
  isSuspendedCandidate,
  isAbsentCandidate,
  formatAuditShiftWindow,
  getShiftAuditPriority,
  getShiftStatusBadgeMeta,
  needsLecturerAttention,
  hasCompleteScore,
  hasCandidateSubmissions,
  isRealMainSubmission,
  isPendingEvaluation,
  isPublishedShift,
  isReviewedCandidate,
  reviewGroup,
  countPendingAuditTickets,
  pendingPronunciationCount,
} from './auditStatus'
import { submissionNeedsAttention } from './reviewSections'
import { questionParts, formatConfidence, formatSubmissionTabLabel } from './reviewAnswerUtils'
import { findReviewSubmission, reviewWeights } from './reviewWeights'
import { ViewSubmissionButton } from './ViewSubmissionButton'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { BackLink } from '@/components/common/BackLink'
import { ROUTE_PATHS } from '@/routes/routePaths'
import {
  AlertCircle,
  Pencil,
  X,
  BadgeCheck,
  Ban,
  Bot,
  Camera,
  CalendarClock,
  ClipboardList,
  MapPin,
  CheckCheck,
  FileSearch,
  Filter,
  Fingerprint,
  Gauge,
  LockKeyhole,
  ShieldAlert,
  Sparkles,
  UserRoundCheck,
  UsersRound,
  UserX,
} from 'lucide-react'
import { ReviewAnswer, ReviewTabs, ReviewPoints, CONFIDENCE_THRESHOLD } from './ReviewAnswer'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { StatusToast } from '@/components/common/toast'
import { ScoreOverrideForm } from '@/components/rubric/ScoreOverrideForm'
import { officialExamService } from '@/services/officialExam.service'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import type {
  AuditEvidenceItem,
  AuditMainSubmissionItem,
  ExamShift,
  ExamTicketStatus,
  ShiftOverview,
} from '@/types/officialExam.types'
import { DepartmentHeadReconciliationPanel } from './DepartmentHeadReconciliationPanel'
import { cn } from '@/lib/utils'
import { formatSectionHeading } from '@/lib/examPaperAuthoring'
import {
  getArchetypeMeta,
  getGradingModeMeta,
  resolveSubItemMaxPointsFromGroup,
} from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { EmptyState } from '@/components/common/EmptyState'
import { RowListPagination } from '@/components/common/ListPagination'
import { ReviewHeaderSearch } from './ReviewListFilters'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ExamReviewDetailSurface, ReviewNavigation } from './ExamReviewDetailSurface'
import {
  TicketCheckInPhotoDialog,
  type TicketCheckInPhotoTarget,
} from '@/components/official-exams/TicketCheckInPhotoDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { SectionHeader } from '@/design/ui'
import { ds, overlay, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import {
  formatAbsentReason,
  formatSuspensionReason,
  isAbsentOverrideReason,
} from '@/components/examination-officer/eoFormatters'


function getLowestConfidence(candidate: AuditEvidenceItem): number | null {
  const scores = [candidate.confidenceScore, ...(candidate.mainSubmissions ?? []).map((sub) => sub.confidenceScore)]
    .filter((score): score is number => score != null && Number.isFinite(score))
  return scores.length ? Math.min(...scores) : null
}

type AuditFilter = ReviewGroup | 'suspended' | 'absent' | 'all'

const WHOLE_TICKET_OVERRIDE_TARGET = '__whole__'

const UNGRADED_LOCK_BLOCK_STATUSES = new Set(['SCHEDULED', 'IN_PROGRESS', 'SUBMITTED'])

const STATUS_META: Record<ExamTicketStatus, { label: string; className: string }> = {
  SCHEDULED: { label: 'Đã xếp lịch', className: 'bg-[#f0f3f7] text-[#1E3A5F]' },
  IN_PROGRESS: { label: 'Đang thi', className: 'bg-[#4988C4]/16 text-[#1C4D8D]' },
  SUBMITTED: { label: 'Đã nộp', className: 'bg-[#4988C4]/16 text-[#1C4D8D]' },
  AI_GRADED: { label: 'AI đã chấm', className: 'bg-[#4988C4]/16 text-[#6256c6]' },
  AUDITED: { label: 'Đã hậu kiểm', className: 'bg-[#eaf9f4] text-[#17745b]' },
  PUBLISHED: { label: 'Đã công bố điểm', className: 'bg-[#eaf9f4] text-[#17745b]' },
  LOCKED: { label: 'Đã khóa điểm', className: 'bg-[#fff0f1] text-[#a93d48]' },
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không hoàn tất được yêu cầu hậu kiểm. Vui lòng thử lại.')
}

function hasReviewResult(candidate: AuditEvidenceItem, published: boolean) {
  return published || candidate.isLocked || candidate.isManuallyReviewed ||
    !!candidate.auditedByName || ['AUDITED', 'PUBLISHED'].includes(candidate.status.toUpperCase())
}

function getTicketDisplayedScore(candidate: AuditEvidenceItem) {
  return (
    candidate.ticketTotalFinalScore ??
    candidate.ticketTotalAiScore ??
    candidate.finalScore ??
    candidate.aiScore
  )
}

function isScoreAdjusted(candidate: AuditEvidenceItem) {
  const ticketFinal = candidate.ticketTotalFinalScore ?? null
  const ticketAi = candidate.ticketTotalAiScore ?? null
  if (ticketFinal !== null && ticketAi !== null && ticketFinal !== ticketAi) return true
  const parts = candidate.mainSubmissions?.length ? candidate.mainSubmissions : [candidate]
  return parts.some(
    (part) => part.finalScore != null && part.aiScore != null && part.finalScore !== part.aiScore,
  )
}

function getSubDisplayedScore(sub: AuditMainSubmissionItem) {
  return sub.finalScore ?? sub.aiScore
}


function auditReasonChip(reason: string) {
  if (reason.endsWith('từ cần kiểm tra')) return ds.warningChip
  switch (reason) {
    case 'Chấm dự phòng':
    case 'Lỗi chấm phát âm Azure':
    case 'Audio quá dung lượng Azure':
    case 'Azure không nghe thấy giọng nói':
    case 'Lệch điểm phát âm Azure':
    case 'Chấm dự phòng từ âm thanh/STT':
    case 'Bản ghi có tiếng ồn':
    case 'Trả lời lạc đề':
    case 'Từ chối trả lời':
      return ds.warningChip
    default:
      return ds.dangerChip
  }
}

const warningLabels: [RegExp, string][] = [
  [/SYSTEM_FALLBACK|chấm.*dự phòng/i, 'Chấm dự phòng'],
  [/AZURE_PA_SERVICE_ERROR/i, 'Lỗi chấm phát âm Azure'],
  [/AZURE_PA_AUDIO_OVERSIZED/i, 'Audio quá dung lượng Azure'],
  [/AZURE_PA_NO_SPEECH/i, 'Azure không nghe thấy giọng nói'],
  [/AZURE_PRONUNCIATION_DELTA/i, 'Lệch điểm phát âm Azure'],
  [/WHISPER_EMPTY_AUDIO_NATIVE_FALLBACK|AUDIO_NATIVE_FALLBACK_TO_STT/i, 'Chấm dự phòng từ âm thanh/STT'],
  [/COUNCIL_ESCALATED|COUNCIL_R2_DIVERGED|Chênh lệch điểm Round 1|khác ngưỡng đạt\/rớt|chưa hội tụ/i, '2 mô hình lệch điểm'],
  [/ROUND2_PARTIAL_FAILURE/i, 'Vòng 2 gián đoạn'],
  [/DUAL_MODEL_DEGRADED/i, 'Chấm dự phòng 1 mô hình'],
  [/QA_RANDOM_SAMPLE/i, 'Mẫu hậu kiểm QA'],
  [/AI confidence|độ tin cậy AI thấp/i, 'Độ tin cậy thấp'],
  [/tiếng ồn|tạp âm|nhiễu âm/i, 'Bản ghi có tiếng ồn'],
  [/SHA-256|mã băm/i, 'Sai lệch tệp âm thanh'],
  [/transcript.*chỉnh sửa|chênh lệch.*transcript/i, 'Sai lệch bản ghi'],
  [/EvidenceQuote|trích dẫn.*không khớp/i, 'Trích dẫn không khớp'],
  [/dao động điểm|lệch lớn so với AI/i, 'Chênh lệch điểm'],
  [/dữ liệu bài nộp không hợp lệ/i, 'Dữ liệu không hợp lệ'],
  [/lạc đề|off.topic/i, 'Trả lời lạc đề'],
  [/từ chối trả lời|refusal/i, 'Từ chối trả lời'],
]

function auditReasons(candidate: AuditEvidenceItem, lowConfidence: boolean) {
  const reasons = new Set<string>()
  if (isKioskAutoLocked(candidate)) reasons.add('Khóa tự động')
  const pendingWordCount = pendingPronunciationCount(candidate)
  if (pendingWordCount > 0) reasons.add(`${pendingWordCount} từ cần kiểm tra`)
  if (lowConfidence) reasons.add('Độ tin cậy thấp')
  for (const item of [candidate, ...(candidate.mainSubmissions ?? [])]) {
    if (!item.isSuspicious) continue
    if (item.cotTrace?.startsWith('[SYSTEM_FALLBACK]')) reasons.add('Chấm dự phòng')
    const rawSegments = (item.suspiciousReason ?? '')
      .split(/\r?\n|\s+\|\s+/)
      .map((line) => line.trim())
      .filter(Boolean)
    for (const line of rawSegments) {
      const matches = warningLabels.filter(([pattern]) => pattern.test(line))
      if (!matches.length) reasons.add('Có bất thường')
      for (const [, label] of matches) reasons.add(label)
    }
  }
  if (!reasons.size && !pendingPronunciationCount(candidate) && needsLecturerAttention(candidate)) reasons.add('Có bất thường')
  return Array.from(reasons)
}

function isAttentionGroupCandidate(candidate: AuditEvidenceItem, shiftEnded: boolean): boolean {
  if (isSuspendedCandidate(candidate) || isAbsentCandidate(candidate, shiftEnded)) {
    return false
  }
  return (
    isKioskAutoLocked(candidate) ||
    isPendingEvaluation(candidate) ||
    needsLecturerAttention(candidate)
  )
}

function isAiGradedGroupCandidate(candidate: AuditEvidenceItem, shiftEnded: boolean): boolean {
  if (isSuspendedCandidate(candidate) || isAbsentCandidate(candidate, shiftEnded)) {
    return false
  }
  return !isAttentionGroupCandidate(candidate, shiftEnded)
}

function getEvidenceItemKey(candidate: AuditEvidenceItem): string {
  if (candidate.mainSubmissions && candidate.mainSubmissions.length > 0) {
    return candidate.ticketId
  }
  return `${candidate.ticketId}:${candidate.submissionId ?? ''}`
}

function ReviewStatusBadge({ candidate, published }: { candidate: AuditEvidenceItem; published: boolean }) {
  if (published || candidate.status.toUpperCase() === 'PUBLISHED') {
    return <span className={ds.successChip}>Đã công bố điểm</span>
  }
  if (isReviewedCandidate(candidate)) {
    return <span className={ds.successChip}>Đã hậu kiểm</span>
  }
  if (candidate.isLocked) return <span className={ds.infoChip}>Chờ công bố điểm</span>
  if (isKioskAutoLocked(candidate) || needsLecturerAttention(candidate)) {
    return <span className={ds.dangerChip}>Cần hậu kiểm</span>
  }
  if (isPendingEvaluation(candidate)) return <span className={ds.pendingChip}>Chờ AI chấm</span>
  return <span className={ds.infoChip}>AI đã chấm</span>
}

function StatusBadge({
  status,
  isLocked = false,
}: {
  status: ExamTicketStatus | string
  isLocked?: boolean
}) {
  const normalized = String(status || '').toUpperCase()
  const meta =
    normalized === 'LOCKED' && !isLocked
      ? {
          label: 'Kiosk tự khóa (chờ xử lý)',
          className: 'border border-[#f3c2c8] bg-[#fff5f6] text-[#a43c47]',
        }
      : (STATUS_META[normalized as ExamTicketStatus] ?? {
          label: status || 'Không rõ',
          className: 'bg-[#f0f3f7] text-[#1E3A5F]',
        })
  return (
    <span className={cn('rounded-full border border-current/25 px-2 py-1 text-xs font-bold', meta.className)}>
      {meta.label}
    </span>
  )
}

export function AuditEvidencePage({ detailShiftId }: { detailShiftId?: string } = {}) {
  const embedded = detailShiftId !== undefined
  const { user } = useAuth()
  const normalizedRole = canonicalRole(user?.role)
  // Instructor / DepartmentHead evidence audit & ticket lock; EO publishes via /examination-officer/grades.
  const canAudit = normalizedRole === 'Instructor' || normalizedRole === 'DepartmentHead'
  const [searchParams, setSearchParams] = useSearchParams()
  const routeShiftId = detailShiftId ?? searchParams.get('shiftId') ?? ''
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [candidateSearch, setCandidateSearch] = useState('')
  const [candidatePage, setCandidatePage] = useState(1)
  const [availableShifts, setAvailableShifts] = useState<ExamShift[]>([])
  const [isLoadingShifts, setIsLoadingShifts] = useState(false)
  const [draftShiftState, setDraftShiftState] = useState<{
    baseRouteShiftId: string
    value: string
  }>({ baseRouteShiftId: routeShiftId, value: routeShiftId })
  const effectiveShiftInput =
    draftShiftState.baseRouteShiftId === routeShiftId ? draftShiftState.value : routeShiftId
  const [evidence, setEvidence] = useState<AuditEvidenceItem[]>([])
  const [shiftOverview, setShiftOverview] = useState<ShiftOverview | null>(null)
  const [overviewFailedShiftId, setOverviewFailedShiftId] = useState('')
  const [selectedTicketId, setSelectedTicketId] = useState('')
  const [selectedSubmissionId, setSelectedSubmissionId] = useState('')
  const [filter, setFilter] = useState<AuditFilter>('attention')
  const [isLoading, setIsLoading] = useState(false)
  const [isSavingOverride, setIsSavingOverride] = useState(false)
  const [isLocking, setIsLocking] = useState(false)
  const [confirmLockOpen, setConfirmLockOpen] = useState(false)
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false)
  const [isFinalizingShift, setIsFinalizingShift] = useState(false)
  const [confirmMarkAbsentOpen, setConfirmMarkAbsentOpen] = useState(false)
  const [isMarkingAbsent, setIsMarkingAbsent] = useState(false)
  const [photoTarget, setPhotoTarget] = useState<TicketCheckInPhotoTarget | null>(null)
  const reviewBodyRef = useRef<HTMLDivElement>(null)
  const [overrideTarget, setOverrideTarget] = useState<string | null>(null)
  const overridePendingRef = useRef(false)
  const lockPendingRef = useRef(false)
  const finalizePendingRef = useRef(false)
  const markAbsentPendingRef = useRef(false)
  const [shiftInputError, setShiftInputError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [shiftRefreshKey, setShiftRefreshKey] = useState(0)
  const refreshShift = () => {
    setShiftRefreshKey(key => key + 1)
    setReloadKey(key => key + 1)
  }
  const lastLoadedShiftIdRef = useRef('')

  const sortedShifts = useMemo(() => {
    return [...availableShifts].sort((left, right) => {
      const priorityDiff = getShiftAuditPriority(left) - getShiftAuditPriority(right)
      if (priorityDiff !== 0) return priorityDiff
      const leftTime = Date.parse(left.startTime) || 0
      const rightTime = Date.parse(right.startTime) || 0
      if (rightTime !== leftTime) return rightTime - leftTime
      return left.shiftName.localeCompare(right.shiftName, 'vi')
    })
  }, [availableShifts])

  useEffect(() => {
    if (typeof officialExamService.getShifts !== 'function') return
    let active = true
    const timer = window.setTimeout(() => {
      setIsLoadingShifts(true)
      const params =
        normalizedRole === 'Instructor' && user?.id ? { examinerUserId: user.id } : undefined
      void officialExamService
        .getShifts(params)
        .then((list) => {
          if (!active) return
          setAvailableShifts(Array.isArray(list) ? list : [])
        })
        .catch(() => {
          if (active) setAvailableShifts([])
        })
        .finally(() => {
          if (active) setIsLoadingShifts(false)
        })
    }, 0)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [normalizedRole, user?.id, shiftRefreshKey])

  useEffect(() => {
    if (routeShiftId || isLoadingShifts || sortedShifts.length === 0) return
    const firstShift = sortedShifts[0]
    const timer = window.setTimeout(() => {
      setDraftShiftState({ baseRouteShiftId: firstShift.id, value: firstShift.id })
      setSearchParams({ shiftId: firstShift.id }, { replace: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [isLoadingShifts, routeShiftId, setSearchParams, sortedShifts])

  const activeShift = useMemo(
    () => sortedShifts.find((shift) => shift.id === routeShiftId) ?? null,
    [routeShiftId, sortedShifts],
  )
  const activeShiftOverview = useMemo(
    () => (shiftOverview && shiftOverview.shiftId === routeShiftId ? shiftOverview : null),
    [routeShiftId, shiftOverview],
  )
  const overviewLoadFailed = Boolean(routeShiftId) && overviewFailedShiftId === routeShiftId
  const effectiveShiftForAudit = useMemo<ExamShift | null>(() => {
    if (activeShift) return activeShift
    if (!activeShiftOverview) return null
    return {
      id: activeShiftOverview.shiftId,
      sessionId: activeShiftOverview.sessionId,
      shiftName: activeShiftOverview.shiftName,
      roomLab: activeShiftOverview.roomLab,
      startTime: activeShiftOverview.startTime,
      endTime: activeShiftOverview.endTime,
      proctorUserId: activeShiftOverview.proctorUserId,
      examinerUserId: activeShiftOverview.examinerUserId,
      proctorName: activeShiftOverview.proctorName,
      examinerName: activeShiftOverview.examinerName,
      status: activeShiftOverview.status,
      gradingFinalizedAt: activeShiftOverview.gradingFinalizedAt ?? null,
      gradesPublishedAt: activeShiftOverview.gradesPublishedAt ?? null,
    }
  }, [activeShift, activeShiftOverview])
  const shiftEnded = isShiftEndedForAudit(effectiveShiftForAudit)

  const selectInitialFilter = useEffectEvent((items: AuditEvidenceItem[]) => {
    if (embedded || !items.length || items.some(item => isAttentionGroupCandidate(item, shiftEnded))) {
      setFilter('attention')
    } else {
      setFilter(items.some(item => isAiGradedGroupCandidate(item, shiftEnded)) ? 'ai-graded' : 'all')
    }
  })

  useEffect(() => {
    if (!routeShiftId) return

    let isActive = true
    const loadEvidence = async () => {
      setIsLoading(true)
      setError('')
      if (lastLoadedShiftIdRef.current !== routeShiftId) {
        setNotice('')
      }
      try {
        const [evidenceOutcome, overviewOutcome] = await Promise.allSettled([
          officialExamService.getAuditEvidence(routeShiftId),
          canAudit && typeof officialExamService.getShiftOverview === 'function'
            ? officialExamService.getShiftOverview(routeShiftId)
            : Promise.resolve(null),
        ])
        if (!isActive) return
        if (evidenceOutcome.status === 'rejected') {
          throw evidenceOutcome.reason
        }
        const result = evidenceOutcome.value
        if (overviewOutcome.status === 'fulfilled') {
          setShiftOverview(overviewOutcome.value ?? null)
          setOverviewFailedShiftId('')
        } else {
          setShiftOverview(null)
          setOverviewFailedShiftId(routeShiftId)
        }
        const sorted = [...result].sort((left, right) => {
          const getPriority = (candidate: AuditEvidenceItem) =>
            needsLecturerAttention(candidate) ? 0 : isPendingEvaluation(candidate) ? 1 : 2
          return getPriority(left) - getPriority(right) || left.seatNumber - right.seatNumber
        })
        setEvidence(sorted)
        const isShiftChanged = lastLoadedShiftIdRef.current !== routeShiftId
        lastLoadedShiftIdRef.current = routeShiftId
        if (isShiftChanged) selectInitialFilter(sorted)
        setSelectedTicketId((current) =>
          sorted.some((candidate) => getEvidenceItemKey(candidate) === current)
            ? current
            : sorted[0]
              ? getEvidenceItemKey(sorted[0])
              : '',
        )
      } catch (loadError) {
        if (isActive) {
          setEvidence([])
          setShiftOverview(null)
          setOverviewFailedShiftId('')
          setSelectedTicketId('')
          setSelectedSubmissionId('')
          setError(getErrorMessage(loadError))
        }
      } finally {
        if (isActive) setIsLoading(false)
      }
    }

    const timer = window.setTimeout(() => {
      void loadEvidence()
    }, 0)
    return () => {
      isActive = false
      window.clearTimeout(timer)
    }
  }, [routeShiftId, reloadKey, canAudit])

  const shiftBlocksAudit = Boolean(effectiveShiftForAudit) && !shiftEnded
  useEffect(() => {
    if (!activeShift || shiftEnded || activeShift.status.toLowerCase() !== 'in_progress') return
    const remaining = getEffectiveShiftEndMs(activeShift) + SUBMISSION_GRACE_PERIOD_MS - Date.now()
    if (!Number.isFinite(remaining) || remaining > 2_147_483_647) return
    const timer = window.setTimeout(() => {
      setShiftRefreshKey(key => key + 1)
      setReloadKey(key => key + 1)
    }, Math.max(0, remaining) + 100)
    return () => window.clearTimeout(timer)
  }, [activeShift, shiftEnded])
  const pendingWords = evidence.reduce((sum, candidate) => sum + pendingPronunciationCount(candidate), 0)
  const pendingAuditCount = countPendingAuditTickets(evidence, activeShift)

  const uniqueTicketCount = useMemo(
    () => new Set(evidence.map((candidate) => candidate.ticketId)).size,
    [evidence],
  )
  const attentionCount = useMemo(
    () => evidence.filter((candidate) => isAttentionGroupCandidate(candidate, shiftEnded)).length,
    [evidence, shiftEnded],
  )
  const reviewedAttentionCount = useMemo(
    () =>
      evidence.filter(
        (candidate) =>
          isAttentionGroupCandidate(candidate, shiftEnded) &&
          (candidate.isLocked ||
            candidate.status === 'AUDITED' ||
            candidate.status === 'PUBLISHED'),
      ).length,
    [evidence, shiftEnded],
  )
  const aiGradedCount = useMemo(
    () => evidence.filter((candidate) => isAiGradedGroupCandidate(candidate, shiftEnded)).length,
    [evidence, shiftEnded],
  )
  const suspendedCount = useMemo(
    () => evidence.filter(isSuspendedCandidate).length,
    [evidence],
  )
  const absentCount = useMemo(
    () => evidence.filter((candidate) => isAbsentCandidate(candidate, shiftEnded)).length,
    [evidence, shiftEnded],
  )
  const unmarkedScheduledCount = useMemo(
    () =>
      shiftEnded
        ? evidence.filter(
            (candidate) =>
              candidate.status.toUpperCase() === 'SCHEDULED' &&
              !isAbsentOverrideReason(candidate.overrideReason) &&
              !isSuspendedCandidate(candidate),
          ).length
        : 0,
    [evidence, shiftEnded],
  )
  const completedScoreCount = evidence.filter(hasCompleteScore).length
  const lockedCount = evidence.filter((candidate) => candidate.isLocked).length
  const unlockedCount = evidence.length - lockedCount
  const alreadyPublished = Boolean(
    isPublishedShift(effectiveShiftForAudit, evidence) || activeShiftOverview?.isGradesPublished,
  )
  const gradingFinalized = Boolean(
    effectiveShiftForAudit?.gradingFinalizedAt || activeShiftOverview?.gradingFinalizedAt,
  )

  const finalizeStats = useMemo(() => {
    let aiKeptCount = 0
    let manualAuditedCount = 0
    let markedAbsentCount = 0
    let suspendedTicketCount = 0
    let pendingAiCount = 0
    let kioskAutoLockedCount = 0
    let kioskAutoLockedWithSubmissionsCount = 0
    let zeroScoreCount = 0
    let adjustedScoreCount = 0
    const gradedScores: number[] = []

    for (const candidate of evidence) {
      const score = getTicketDisplayedScore(candidate)
      const isZeroByRule =
        isSuspendedCandidate(candidate) ||
        isAbsentOverrideReason(candidate.overrideReason) ||
        (shiftEnded && candidate.status.toUpperCase() === 'SCHEDULED')
      if (isZeroByRule || score === 0) zeroScoreCount += 1
      if (!isZeroByRule && score != null) {
        gradedScores.push(score)
        if (isScoreAdjusted(candidate)) adjustedScoreCount += 1
      }
      const statusUpper = candidate.status.toUpperCase()
      if (isSuspendedCandidate(candidate)) {
        suspendedTicketCount += 1
        continue
      }
      if (isAbsentOverrideReason(candidate.overrideReason)) {
        markedAbsentCount += 1
        continue
      }
      if (shiftEnded && statusUpper === 'SCHEDULED') {
        markedAbsentCount += 1
        continue
      }
      if (isKioskAutoLocked(candidate)) {
        kioskAutoLockedCount += 1
        const hasSubmissions =
          hasCandidateSubmissions(candidate) || Boolean(candidate.audioR2Url?.trim())
        if (hasSubmissions) {
          kioskAutoLockedWithSubmissionsCount += 1
        }
        continue
      }
      if (UNGRADED_LOCK_BLOCK_STATUSES.has(statusUpper) || !hasCompleteScore(candidate)) {
        pendingAiCount += 1
        continue
      }
      if (candidate.isManuallyReviewed || statusUpper === 'AUDITED' || candidate.auditedByName) {
        manualAuditedCount += 1
      } else {
        aiKeptCount += 1
      }
    }

    return {
      aiKeptCount,
      manualAuditedCount,
      markedAbsentCount,
      suspendedTicketCount,
      pendingAiCount,
      kioskAutoLockedCount,
      kioskAutoLockedWithSubmissionsCount,
      zeroScoreCount,
      adjustedScoreCount,
      highestScore: gradedScores.length > 0 ? Math.max(...gradedScores) : null,
      lowestScore: gradedScores.length > 0 ? Math.min(...gradedScores) : null,
    }
  }, [evidence, shiftEnded])

  const pending05ACount = useMemo(() => {
    if (!canAudit || !activeShiftOverview) return 0
    const pendingFromStudents = activeShiftOverview.students.filter(
      (student) =>
        Boolean(student.hasPending05AReconciliation || student.reconciliation) &&
        !student.isLocked &&
        !student.gradesPublishedAt,
    ).length
    return Math.max(activeShiftOverview.summary.pending05AReconciliationCount ?? 0, pendingFromStudents)
  }, [canAudit, activeShiftOverview])

  const finalizeBlockedReason = useMemo(() => {
    if (alreadyPublished) return 'Ca thi đã được Phòng Khảo thí công bố điểm.'
    if (activeShift && !shiftEnded) return 'Ca thi chưa kết thúc nên chưa thể chốt điểm toàn ca.'
    if (gradingFinalized) return 'Ca thi đã hoàn tất hậu kiểm.'
    if (canAudit && overviewLoadFailed) {
      return 'Chưa tải được trạng thái đối soát 05-A của ca thi. Hãy tải lại bằng chứng trước khi khóa sổ.'
    }
    if (pending05ACount > 0) {
      return `Còn ${pending05ACount} vé cần đối soát hồ sơ bất thường 05-A trước khi hoàn tất hậu kiểm.`
    }
    if (!shiftEnded && finalizeStats.kioskAutoLockedCount > 0) {
      return `Còn ${finalizeStats.kioskAutoLockedCount} vé bị Kiosk tự khóa chờ Phòng Khảo thí xử lý.`
    }
    if (shiftEnded && finalizeStats.kioskAutoLockedWithSubmissionsCount > 0) {
      return `Còn ${finalizeStats.kioskAutoLockedWithSubmissionsCount} vé bị Kiosk tự khóa có bài nộp chưa hậu kiểm hoặc chờ Khảo thí đình chỉ/gỡ khóa.`
    }
    if (!embedded && unmarkedScheduledCount > 0) return 'Hãy chốt vắng thi trước khi hoàn tất hậu kiểm.'
    if (pendingWords) return `Còn ${pendingWords} từ cần kiểm tra. Hãy xác nhận các bài liên quan trước khi hoàn tất ca.`
    if (embedded && pendingAuditCount > 0) {
      return `Còn ${pendingAuditCount} bài cần hậu kiểm trước khi hoàn tất hậu kiểm.`
    }
    if (finalizeStats.pendingAiCount > 0) {
      return `Còn ${finalizeStats.pendingAiCount} bài thi đang chờ hoàn tất chấm AI.`
    }
    return ''
  }, [
    activeShift,
    alreadyPublished,
    canAudit,
    embedded,
    overviewLoadFailed,
    pending05ACount,
    pendingAuditCount,
    pendingWords,
    finalizeStats.kioskAutoLockedCount,
    finalizeStats.kioskAutoLockedWithSubmissionsCount,
    finalizeStats.pendingAiCount,
    shiftEnded,
    unmarkedScheduledCount,
    gradingFinalized,
  ])

  const showFinalizeControl = Boolean(
    canAudit &&
      routeShiftId &&
      evidence.length > 0 &&
      !alreadyPublished &&
      typeof officialExamService.finalizeShiftGrading === 'function' &&
      (shiftEnded || !activeShift),
  )

  const canMarkAbsent = Boolean(
    canAudit && !embedded &&
      routeShiftId &&
      !alreadyPublished &&
      unmarkedScheduledCount > 0 &&
      typeof officialExamService.markAbsentTickets === 'function',
  )

  const confidenceByCandidate = useMemo(() => new Map(
    evidence.map((candidate) => [candidate, getLowestConfidence(candidate)]),
  ), [evidence])

  const reviewGroups = useMemo(() => {
    const groups: Record<ReviewGroup | 'all', AuditEvidenceItem[]> = {
      attention: [], 'ai-graded': [], waiting: [], reviewed: [], all: [],
    }
    for (const candidate of evidence) {
      const group = reviewGroup(candidate, shiftEnded, alreadyPublished)
      if (!group) {
        if (isAbsentCandidate(candidate, shiftEnded)) groups.all.push(candidate)
        continue
      }
      if (group !== 'finalized') groups[group].push(candidate)
      groups.all.push(candidate)
    }
    return groups
  }, [alreadyPublished, evidence, shiftEnded])

  const filteredEvidence = useMemo(() => {
    const query = candidateSearch.trim().toLocaleLowerCase('vi-VN')
    const source = embedded && filter !== 'suspended' && filter !== 'absent' ? reviewGroups[filter] : evidence
    const candidates = query ? source.filter((candidate) =>
      `${candidate.studentCode} ${candidate.fullName ?? ''}`.toLocaleLowerCase('vi-VN').includes(query)) : source
    if (filter === 'absent') return candidates.filter((candidate) => isAbsentCandidate(candidate, shiftEnded))
    if (embedded) return candidates
    if (filter === 'attention') {
      return candidates.filter((candidate) => isAttentionGroupCandidate(candidate, shiftEnded))
    }
    if (filter === 'ai-graded') {
      return candidates.filter((candidate) => isAiGradedGroupCandidate(candidate, shiftEnded))
    }
    if (filter === 'suspended') {
      return candidates.filter(isSuspendedCandidate)
    }
    return candidates
  }, [candidateSearch, embedded, evidence, filter, reviewGroups, shiftEnded])
  const candidatePageCount = Math.max(1, Math.ceil(filteredEvidence.length / SECTION_LIST_PAGE_SIZE))
  const currentCandidatePage = Math.min(candidatePage, candidatePageCount)
  const visibleEvidence = embedded ? filteredEvidence.slice((currentCandidatePage - 1) * SECTION_LIST_PAGE_SIZE,
    currentCandidatePage * SECTION_LIST_PAGE_SIZE) : filteredEvidence

  const visibleSelectedTicketId = filteredEvidence.some(
    (candidate) => getEvidenceItemKey(candidate) === selectedTicketId,
  )
    ? selectedTicketId
    : filteredEvidence[0]
      ? getEvidenceItemKey(filteredEvidence[0])
      : ''
  const activeCandidate =
    evidence.find((candidate) => getEvidenceItemKey(candidate) === visibleSelectedTicketId) ?? null

  const reviewableEvidence = filteredEvidence.filter((candidate) => !isAbsentCandidate(candidate, shiftEnded))
  const candidateIndex = reviewableEvidence.findIndex((candidate) => getEvidenceItemKey(candidate) === visibleSelectedTicketId)
  const openCandidate = (candidate: (typeof evidence)[number]) => {
    if (isAbsentCandidate(candidate, shiftEnded)) return
    const key = getEvidenceItemKey(candidate)
    const index = filteredEvidence.findIndex((item) => getEvidenceItemKey(item) === key)
    if (embedded && index >= 0) setCandidatePage(Math.floor(index / SECTION_LIST_PAGE_SIZE) + 1)
    setSelectedTicketId(key)
    setSelectedSubmissionId('')
    setDrawerOpen(true)
  }

  const mainSubmissions = useMemo(() => reviewWeights([...(activeCandidate?.mainSubmissions ?? []), ...(activeCandidate?.missingQuestions ?? [])])
    .sort((a, b) => a.orderIndex - b.orderIndex ||
      (a.questionItemOrderIndex ?? 0) - (b.questionItemOrderIndex ?? 0)), [activeCandidate])
  const activeSub: AuditMainSubmissionItem | null =
    mainSubmissions.length > 0
      ? (findReviewSubmission(mainSubmissions, selectedSubmissionId) ??
        (embedded && (mainSubmissions.find(sub => sub.requiresPronunciationReview) ?? mainSubmissions.find(submissionNeedsAttention)) || mainSubmissions[0]))
      : null

  const groupedQuestion = embedded && questionParts(activeSub, mainSubmissions).length > 0
  const scrollKey = groupedQuestion ? activeSub?.examQuestionId : activeSub?.submissionId
  const activeSubmissionId = activeSub
    ? activeSub.answerStatus === 'MISSING' ? null : activeSub.submissionId
    : (activeCandidate?.submissionId ?? null)
  const activeAiScore = activeSub ? activeSub.aiScore : (activeCandidate?.aiScore ?? null)
  const activeFinalScore = activeSub ? activeSub.finalScore : (activeCandidate?.finalScore ?? null)
  const activeDisplayedScore = activeFinalScore ?? activeAiScore
  const activeConfidence = activeSub
    ? activeSub.confidenceScore
    : (activeCandidate?.confidenceScore ?? null)
  const questionWarning = activeSub ? activeSub.suspiciousReason : activeCandidate?.suspiciousReason
  const ticketWarning = activeSub && activeCandidate?.isSuspicious && activeCandidate.suspiciousReason?.trim()
  const ticketWarningParts = ticketWarning && !mainSubmissions.some(sub =>
    sub.suspiciousReason?.trim() === ticketWarning)
    ? parseSuspiciousReasons(ticketWarning).filter((line) => !/^(AI confidence|Độ tin cậy AI thấp)/i.test(line))
    : []
  const unassignedWarning = ticketWarningParts.length > 0 ? ticketWarningParts.join(' · ') : null
  const warningDetails = new Set(
    parseSuspiciousReasons(questionWarning)
      .filter((line) => !/^(AI confidence|Độ tin cậy AI thấp)/i.test(line)),
  )
  const lowConfidence = activeConfidence != null && activeConfidence < CONFIDENCE_THRESHOLD
    ? activeConfidence.toLocaleString('vi-VN', { style: 'percent', maximumFractionDigits: 2 })
    : null
  const activeSectionTitle = activeSub
    ? activeSub.sectionTitle
    : (activeCandidate?.sectionTitle ?? null)
  const activeSectionOrderIndex = activeSub
    ? activeSub.sectionOrderIndex
    : (activeCandidate?.sectionOrderIndex ?? null)
  const activeQuestionTypeName = activeSub
    ? activeSub.questionTypeName
    : (activeCandidate?.questionTypeName ?? null)
  const activeArchetype = activeSub?.archetypeCode ?? null
  const activeGradingMode = activeSub?.gradingMode ?? null
  const activeSubLabel = activeSub
    ? formatSubmissionTabLabel(activeSub, Math.max(0, mainSubmissions.indexOf(activeSub)))
    : null
  const activeMaxPoints = activeSub
    ? resolveSubItemMaxPointsFromGroup(activeSub, mainSubmissions)
    : (activeCandidate?.effectiveMaxPoints ?? activeCandidate?.maxPoints ?? null)
  const activeWeightedAi = activeSub
    ? activeSub.weightedAiScore
    : (activeCandidate?.weightedAiScore ?? null)
  const activeWeightedFinal = activeSub
    ? activeSub.weightedFinalScore
    : (activeCandidate?.weightedFinalScore ?? null)
  const ticketTotalFinal = activeCandidate
    ? (activeCandidate.ticketTotalFinalScore ??
      (mainSubmissions.length > 0 ? activeCandidate.finalScore : null))
    : null
  const ticketTotalAi = activeCandidate
    ? (activeCandidate.ticketTotalAiScore ??
      (mainSubmissions.length > 0 ? activeCandidate.aiScore : null))
    : null
  const ticketTotalDisplayed = ticketTotalFinal ?? ticketTotalAi

  useEffect(() => {
    if (embedded && drawerOpen && reviewBodyRef.current?.parentElement) {
      reviewBodyRef.current.parentElement.scrollTop = 0
    }
  }, [embedded, drawerOpen, scrollKey, visibleSelectedTicketId])

  const studentLabel = [activeCandidate?.studentCode, activeCandidate?.fullName].filter(Boolean).join(' - ') || 'Chi tiết hậu kiểm'
  const overallAi = activeCandidate?.ticketTotalAiScore ?? (mainSubmissions.length <= 1 ? activeCandidate?.aiScore : null)
  const overallFinal = activeCandidate?.ticketTotalFinalScore ?? (mainSubmissions.length <= 1 ? activeCandidate?.finalScore : null)
  const activeSubNeedsAttention = activeSub
    ? submissionNeedsAttention(activeSub)
    : activeCandidate
      ? needsLecturerAttention(activeCandidate)
      : false
  const ticketNeedsAttention = activeCandidate ? needsLecturerAttention(activeCandidate) : false
  const activeIsKioskAutoLocked = activeCandidate ? isKioskAutoLocked(activeCandidate) : false
  const activeIncompleteForLock = activeCandidate
    ? UNGRADED_LOCK_BLOCK_STATUSES.has(activeCandidate.status.toUpperCase()) ||
      !hasCompleteScore(activeCandidate)
    : false
  const activePendingWords = activeCandidate ? pendingPronunciationCount(activeCandidate) : 0
  const pendingWordIds = (activeCandidate?.mainSubmissions ?? [])
    .filter(sub => sub.requiresPronunciationReview)
    .map(sub => sub.submissionId)
  const flaggedQuestions = new Set((activeCandidate?.mainSubmissions ?? [])
    .filter(sub => !sub.requiresPronunciationReview && submissionNeedsAttention(sub) && (sub.finalScore == null || sub.finalScore === sub.aiScore))
    .map(sub => sub.examQuestionId || sub.submissionId))
  const pendingSummary = [
    activePendingWords ? activePendingWords + ' từ' : '',
    flaggedQuestions.size ? flaggedQuestions.size + ' câu' : '',
  ].filter(Boolean).join(' và ')
  const activeHasRealSubmissions = Boolean(
    activeCandidate &&
      (Boolean(activeCandidate.submissionId) ||
        Boolean(activeCandidate.mainSubmissions?.some((sub) => isRealMainSubmission(sub)))),
  )
  const canEditActiveCandidate = Boolean(
    canAudit &&
      activeCandidate &&
      !activeCandidate.isLocked &&
      !alreadyPublished &&
      !shiftBlocksAudit &&
      !isSuspendedCandidate(activeCandidate) &&
      !isAbsentOverrideReason(activeCandidate.overrideReason),
  )
  const canWholeTicketOverride = Boolean(
    canEditActiveCandidate && !activeSubmissionId && !activeHasRealSubmissions,
  )
  const canLockActiveTicket = Boolean(
    activeCandidate &&
      !shiftBlocksAudit &&
      !alreadyPublished &&
      !activeCandidate.isLocked &&
      !activeIsKioskAutoLocked &&
      !activeIncompleteForLock,
  )
  const lockBlockedReason = !activeCandidate
    ? ''
    : shiftBlocksAudit
      ? 'Chỉ có thể chấm và chốt điểm sau khi ca thi kết thúc và hết hạn nộp bài.'
    : activeCandidate.isLocked
      ? 'Vé thi đã được khóa điểm một chiều.'
      : activeIsKioskAutoLocked
        ? shiftEnded
          ? 'Cần chỉnh điểm hậu kiểm hoặc để Phòng Khảo thí đình chỉ trước khi xác nhận.'
          : 'Cần Phòng Khảo thí xử lý khóa tự động trước khi xác nhận hậu kiểm.'
        : activeIncompleteForLock
            ? 'Cần có đủ điểm các câu trước khi xác nhận hậu kiểm.'
            : ''

  const openShift = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const value = effectiveShiftInput.trim()
    if (!value) {
      setShiftInputError('Vui lòng chọn ca thi cần hậu kiểm.')
      return
    }
    setShiftInputError('')
    setError('')
    setSearchParams({ shiftId: value })
  }

  const saveOverride = async (newScore: number, reason: string) => {
    if (!activeCandidate || !canAudit || shiftBlocksAudit || overridePendingRef.current) return
    if (activePendingWords && !activeSubmissionId) return
    if (!activeSubmissionId && activeHasRealSubmissions) return
    overridePendingRef.current = true
    setIsSavingOverride(true)
    setError('')
    setNotice('')
    try {
      await officialExamService.overrideScore(activeCandidate.ticketId, {
        ...(activeSubmissionId ? { submissionId: activeSubmissionId } : {}),
        auditedScore: newScore,
        overrideReason: reason,
      })
      if (embedded && activeSubmissionId) {
        // Keep the drawer usable while the server recalculates the weighted totals.
        const finalScore = Math.round(newScore * 100) / 100
        const weightedFinalScore = activeMaxPoints == null ? null : Math.round(finalScore * activeMaxPoints * 10) / 100
        setEvidence(current => current.map(candidate => candidate.ticketId !== activeCandidate.ticketId ? candidate : {
          ...candidate,
          mainSubmissions: candidate.mainSubmissions?.map(sub => sub.submissionId === activeSubmissionId
            ? { ...sub, finalScore, weightedFinalScore, requiresPronunciationReview: false }
            : sub),
        }))
      }
      setOverrideTarget(null)
      setNotice('Đã lưu điểm hậu kiểm và lý do giải trình.')
      setReloadKey((key) => key + 1)
    } catch (overrideError) {
      setError(getErrorMessage(overrideError))
    } finally {
      overridePendingRef.current = false
      setIsSavingOverride(false)
    }
  }

  const confirmTicketAudit = async () => {
    if (!activeCandidate || !canLockActiveTicket || !canAudit || lockPendingRef.current) return
    lockPendingRef.current = true
    setIsLocking(true)
    setError('')
    setNotice('')
    try {
      await officialExamService.confirmTicketAudit(activeCandidate.ticketId, {
        ...(activePendingWords > 0 ? { acceptedPronunciationIds: pendingWordIds } : {}),
      })
      setConfirmLockOpen(false)
      setNotice('Đã lưu xác nhận hậu kiểm. Điểm vẫn có thể điều chỉnh trước khi khóa sổ toàn ca.')
      if (embedded && filter === 'attention') {
        const remaining = reviewableEvidence.filter((item) => item.ticketId !== activeCandidate.ticketId)
        const nextIndex = Math.min(candidateIndex, remaining.length - 1)
        if (nextIndex >= 0) {
          openCandidate(remaining[nextIndex])
          setCandidatePage(Math.floor(nextIndex / SECTION_LIST_PAGE_SIZE) + 1)
        } else {
          setDrawerOpen(false)
        }
      }
      setReloadKey((key) => key + 1)
    } catch (confirmError) {
      setConfirmLockOpen(false)
      setError(getErrorMessage(confirmError))
    } finally {
      lockPendingRef.current = false
      setIsLocking(false)
    }
  }

  const executeFinalizeShiftGrading = async () => {
    if (
      !routeShiftId ||
      !canAudit ||
      Boolean(finalizeBlockedReason) ||
      finalizePendingRef.current ||
      typeof officialExamService.finalizeShiftGrading !== 'function'
    ) {
      return
    }
    finalizePendingRef.current = true
    setIsFinalizingShift(true)
    setError('')
    setNotice('')
    try {
      const result = await officialExamService.finalizeShiftGrading(routeShiftId)
      setAvailableShifts(current => current.map(shift => shift.id === routeShiftId
        ? { ...shift, gradingFinalizedAt: result.finalizedAt }
        : shift))
      setConfirmFinalizeOpen(false)
      setNotice('Đã hoàn tất hậu kiểm toàn ca. Phòng Khảo thí có thể công bố điểm.')
      setReloadKey((key) => key + 1)
    } catch (finalizeError) {
      setConfirmFinalizeOpen(false)
      setError(getErrorMessage(finalizeError))
    } finally {
      finalizePendingRef.current = false
      setIsFinalizingShift(false)
    }
  }

  const executeMarkAbsentTickets = async () => {
    if (
      !routeShiftId ||
      !canMarkAbsent ||
      markAbsentPendingRef.current ||
      typeof officialExamService.markAbsentTickets !== 'function'
    ) {
      return
    }
    markAbsentPendingRef.current = true
    setIsMarkingAbsent(true)
    setError('')
    setNotice('')
    try {
      const result = await officialExamService.markAbsentTickets(routeShiftId)
      setConfirmMarkAbsentOpen(false)
      setNotice(
        result.message || `Đã chốt vắng thi (0đ) cho ${result.markedCount} thí sinh.`,
      )
      setReloadKey((key) => key + 1)
    } catch (absentError) {
      setConfirmMarkAbsentOpen(false)
      setError(getErrorMessage(absentError))
    } finally {
      markAbsentPendingRef.current = false
      setIsMarkingAbsent(false)
    }
  }

  const progress =
    evidence.length === 0 ? 0 : Math.round((completedScoreCount / evidence.length) * 100)

  const reviewed = reviewGroups.reviewed.length
  const totalPapers = reviewGroups.all.filter(candidate => !isAbsentCandidate(candidate, shiftEnded)).length
  const reviewPercent = totalPapers ? Math.round(reviewed / totalPapers * 100) : 0
  const shiftBadge = activeShift ? getShiftStatusBadgeMeta(
    activeShift, evidence.length > 0 && unlockedCount === 0,
  ) : null
  const shiftWindow = activeShift ? formatAuditShiftWindow(activeShift) : ''
  const reviewNote = canAudit && activeCandidate && (activeCandidate.overrideReason || activeCandidate.auditedByName) && (
    <p className={embedded
      ? 'min-w-0 flex-1 basis-52 max-h-15 overflow-y-auto text-sm leading-5 wrap-anywhere text-[#1E3A5F]'
      : 'rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-3 text-xs text-[#1E3A5F]'}>
      <strong className="text-[#0F2854]">
        Ghi chú gần nhất của cả bài{activeCandidate.auditedByName && ` (${activeCandidate.auditedByName})`}
      </strong>
      {' · '}{activeCandidate.overrideReason?.replace(/^\s*\[CONFIRMED\]\s*/i, '') || 'Đã xác nhận điểm hậu kiểm.'}
    </p>
  )
  const isWholeTicketOverride = !activeSubmissionId && !activeHasRealSubmissions
  const overrideInitialScore = isWholeTicketOverride ? ticketTotalDisplayed : activeDisplayedScore
  const overrideWeightedScore = embedded
    ? isWholeTicketOverride
      ? (ticketTotalFinal ?? ticketTotalAi)
      : (activeFinalScore != null ? activeWeightedFinal : activeWeightedAi)
    : null
  const overrideMaxPoints = isWholeTicketOverride ? 10 : activeMaxPoints
  const overrideForm = activeCandidate && (activeSub?.answerStatus !== 'MISSING' || overrideTarget === WHOLE_TICKET_OVERRIDE_TARGET || (!activeSubmissionId && !activeHasRealSubmissions)) && (
    <ScoreOverrideForm
      key={`override-${activeCandidate.ticketId}:${activeSubmissionId ?? WHOLE_TICKET_OVERRIDE_TARGET}:${overrideInitialScore ?? 'none'}:${reloadKey}`}
      dialogFormId={embedded ? "audit-score-adjustment" : undefined}
      initialScore={overrideInitialScore}
      weightedScore={overrideWeightedScore}
      maxPoints={overrideMaxPoints}
      sectionLabel={
        !isWholeTicketOverride && activeSectionTitle
          ? formatSectionHeading(activeSectionOrderIndex, activeSectionTitle)
          : null
      }
      questionTypeName={!isWholeTicketOverride ? activeQuestionTypeName : null}
      isLocked={activeCandidate.isLocked}
      persistenceAvailable
      isSaving={isSavingOverride}
      onSaveOverride={saveOverride}
    />
  )

  const shiftHeader = embedded && (
    <div className={cn(ds.sectionHeader, 'flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between')}>
      <div className={cn(ds.sectionHeading, 'flex-1')}>
        <div className="flex items-start gap-2.5">
          <span className={cn(ds.sectionIconWrap, 'shrink-0')}>
            <ClipboardList className={ds.sectionIcon} aria-hidden="true" />
          </span>
          <div className={cn(ds.sectionTitleRow, 'min-w-0')}>
            <h1 id="audit-shift-title" className={cn(ds.sectionTitle, 'wrap-anywhere')}>
              {activeShift?.shiftName ?? 'Chi tiết ca hậu kiểm'}
            </h1>
            {shiftBadge && (
              <span className={cn('rounded-full border px-2.5 py-1 text-xs font-bold', shiftBadge.className)}>
                {shiftBadge.label}
              </span>
            )}
          </div>
        </div>
        {activeShift && (
          <ul className="mt-2 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-[#1E3A5F] tabular-nums">
            {activeShift.roomLab && (
              <li className="inline-flex items-center gap-1.5 font-semibold">
                <MapPin className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                {activeShift.roomLab}
              </li>
            )}
            {shiftWindow && (
              <li className="inline-flex items-center gap-1.5">
                <CalendarClock className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                {shiftWindow}
              </li>
            )}
            {!isLoading && evidence.length > 0 && (
              <li className="inline-flex items-center gap-1.5">
                <UsersRound className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                {totalPapers} bài làm
                {absentCount > 0 && ` · ${absentCount} không có bài`}
                {suspendedCount > 0 && ` · ${suspendedCount} đình chỉ`}
              </li>
            )}
          </ul>
        )}
      </div>
      <div className="flex max-w-full flex-wrap items-center gap-2 xl:max-w-[55%] xl:justify-end">
        <ReviewHeaderSearch label="Tìm thí sinh hậu kiểm" placeholder="MSSV hoặc họ tên…" search={candidateSearch}
          onSearch={(value) => { setCandidateSearch(value); setCandidatePage(1); setDrawerOpen(false) }} />
        {canMarkAbsent && <button type="button" className={ds.dangerOutlineButton} disabled={isMarkingAbsent}
          onClick={() => setConfirmMarkAbsentOpen(true)}>
          <UserX className="size-4" aria-hidden="true" /> Chốt vắng thi ({unmarkedScheduledCount})
        </button>}
        {showFinalizeControl && !gradingFinalized && <button type="button" className={ds.primaryButton}
          title={finalizeBlockedReason || undefined} disabled={Boolean(finalizeBlockedReason) || isFinalizingShift} onClick={() => setConfirmFinalizeOpen(true)}>
          <CheckCheck className="size-4" aria-hidden="true" /> {isFinalizingShift ? 'Đang hoàn tất…' : 'Hoàn tất & Khóa sổ toàn ca'}
        </button>}
        <RefreshButton label="Tải lại bằng chứng" busy={isLoading} onClick={refreshShift} />
      </div>
    </div>
  )

  return (
    <div className={cn(ds.page, embedded && 'space-y-3')}>
      {embedded ? (
        <BackLink to={normalizedRole === 'DepartmentHead' ? ROUTE_PATHS.departmentHead.audit : ROUTE_PATHS.lecturer.audit}>Về danh sách ca thi</BackLink>
      ) : (
      <section className={ds.section}>
        <SectionHeader icon={Fingerprint} title="Chọn ca thi hậu kiểm"
          hint="Chọn ca thi được phân công làm Giám khảo để đối chiếu bằng chứng và chấm hậu kiểm." />
        <div className="space-y-3 p-4">
          {sortedShifts.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-bold text-[#1E3A5F]">
                Ca thi được phân công ({sortedShifts.length}) — bấm để chuyển nhanh:
              </p>
              <div
                role="group"
                aria-label="Chọn nhanh ca thi hậu kiểm"
                className="flex min-w-0 flex-wrap gap-2"
              >
                {sortedShifts.map((shift) => {
                  const isActiveShift = shift.id === routeShiftId
                  const badge = getShiftStatusBadgeMeta(shift)
                  return (
                    <button
                      key={shift.id}
                      type="button"
                      aria-pressed={isActiveShift}
                      onClick={() => {
                        setDraftShiftState({ baseRouteShiftId: shift.id, value: shift.id })
                        setShiftInputError('')
                        setError('')
                        setSearchParams({ shiftId: shift.id })
                      }}
                      className={cn(
                        'inline-flex max-w-full min-w-0 items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                        isActiveShift
                          ? 'border-[#1C4D8D] bg-[#E7F3FB] text-[#0F2854] shadow-xs ring-1 ring-[#1C4D8D]/25'
                          : 'border-[#9EB7D2] bg-white text-[#1E3A5F] hover:border-[#1C4D8D] hover:bg-[#F8FBFD]',
                      )}
                    >
                      <span className="truncate font-bold text-[#0F2854]">{shift.shiftName}</span>
                      <span className="shrink-0 text-[#1E3A5F]">· {shift.roomLab}</span>
                      <span
                        className={cn(
                          'shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold',
                          badge.className,
                        )}
                      >
                        {badge.label}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <form onSubmit={openShift} className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-start">
              <label className="block min-w-0 flex-1">
                <span className="sr-only">Chọn ca thi hậu kiểm</span>
                <select
                  aria-label="Chọn ca thi hậu kiểm"
                  value={effectiveShiftInput}
                  disabled={isLoadingShifts}
                  onChange={(event) => {
                    const nextId = event.target.value
                    setDraftShiftState({ baseRouteShiftId: routeShiftId, value: nextId })
                    if (shiftInputError) setShiftInputError('')
                    if (nextId) {
                      setError('')
                      setSearchParams({ shiftId: nextId })
                    }
                  }}
                  aria-invalid={Boolean(shiftInputError)}
                  className={cn(ds.field, shiftInputError && fieldInvalidClass)}
                >
                  <option value="">
                    {isLoadingShifts
                      ? 'Đang tải danh sách ca thi được phân công…'
                      : 'Chọn ca thi phòng Lab cần hậu kiểm'}
                  </option>
                  {routeShiftId && !sortedShifts.some((item) => item.id === routeShiftId) ? (
                    <option value={routeShiftId}>Ca thi hiện tại ({routeShiftId})</option>
                  ) : null}
                  {sortedShifts.map((shift) => (
                    <option key={shift.id} value={shift.id}>
                      {shift.shiftName} · {shift.roomLab} · {getShiftStatusBadgeMeta(shift).label}
                    </option>
                  ))}
                </select>
                <FieldError message={shiftInputError} />
              </label>
              <button type="submit" className={ds.primaryButton}>
                <FileSearch className="size-3.5" />
                Mở ca thi
              </button>
            </form>
          </div>
        </div>
      </section>
      )}

      <StatusToast
        notice={notice}
        noticeScope={routeShiftId}
        error={error}
        onDismiss={() => {
          setError('')
          setNotice('')
        }}
      />

      {routeShiftId && canAudit && overviewLoadFailed && !alreadyPublished ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-950"
        >
          <span>
            Chưa tải được trạng thái đối soát hồ sơ 05-A của ca thi. Vui lòng tải lại trước khi khóa sổ toàn ca.
          </span>
          <button
            type="button"
            className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
            onClick={refreshShift}
            disabled={isLoading}
          >
            Tải lại đối soát 05-A
          </button>
        </div>
      ) : null}

      {routeShiftId && canAudit && activeShiftOverview ? (
        <DepartmentHeadReconciliationPanel
          students={activeShiftOverview.students}
          alreadyPublished={alreadyPublished}
          gradingFinalized={gradingFinalized}
          shiftBlocksAudit={shiftBlocksAudit}
          canInspectTicket={(ticketId) => {
            const allSource = embedded ? reviewGroups.all : evidence
            const matched = allSource.find((item) => item.ticketId === ticketId)
            return Boolean(matched && !isAbsentCandidate(matched, shiftEnded))
          }}
          onInspectTicket={(ticketId) => {
            const allSource = embedded ? reviewGroups.all : evidence
            const matched = allSource.find((item) => item.ticketId === ticketId)
            if (!matched || isAbsentCandidate(matched, shiftEnded)) return
            const targetKey = getEvidenceItemKey(matched)
            setCandidateSearch('')
            setFilter('all')
            const allIndex = allSource.findIndex((item) => getEvidenceItemKey(item) === targetKey)
            if (embedded && allIndex >= 0) {
              setCandidatePage(Math.floor(allIndex / SECTION_LIST_PAGE_SIZE) + 1)
            }
            setSelectedTicketId(targetKey)
            setSelectedSubmissionId('')
            setDrawerOpen(true)
          }}
          onResolved={(noticeMessage) => {
            setNotice(noticeMessage)
            refreshShift()
          }}
        />
      ) : null}

      {!routeShiftId ? (
        <EmptyState
          className="min-h-[430px] justify-center"
          icon={FileSearch}
          title="Chọn ca thi cần hậu kiểm"
          description="Chọn ca thi từ danh sách ca được phân công ở phía trên để nghe bản ghi âm, xem nội dung lời nói và phân tích chấm điểm AI."
          action={
            <div className="grid max-w-2xl gap-3 sm:grid-cols-3">
              {[
                { icon: ShieldAlert, label: 'Ưu tiên bài nghi ngờ' },
                { icon: Sparkles, label: 'Đối chiếu bằng chứng AI' },
                { icon: LockKeyhole, label: 'Khóa điểm vé đã hậu kiểm' },
              ].map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="flex items-center gap-2 rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5 text-left text-xs font-semibold text-[#1E3A5F]"
                >
                  <Icon className="size-3.5 shrink-0 text-[#1C4D8D]" />
                  {label}
                </div>
              ))}
            </div>
          }
        />
      ) : isLoading && !(embedded && drawerOpen && evidence.length > 0) ? (
        <section className={ds.section}>{shiftHeader}<SectionListLoading label="Đang tải bài làm…" /></section>
      ) : evidence.length === 0 && error ? (
        <section className={ds.section}>{shiftHeader}<SectionListError title="Không tải được bài làm của ca thi" onRetry={refreshShift} /></section>
      ) : evidence.length === 0 ? (
        <section className={ds.section}>
          {shiftHeader}
          <div className={ds.listState}>
            <EmptyState icon={UsersRound} title="Ca thi chưa có bài nộp"
              description="Chưa có dữ liệu thí sinh để giảng viên hậu kiểm." />
          </div>
        </section>
      ) : evidence.length > 0 ? (
        <>
          {!embedded && <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: 'Tổng thí sinh',
                value: uniqueTicketCount,
                helper:
                  uniqueTicketCount !== evidence.length
                    ? `${evidence.length} bài nộp trong ca`
                    : 'Thí sinh trong ca',
                icon: UsersRound,
                tone: 'bg-[#4988C4]/16 text-[#1C4D8D]',
              },
              {
                label: 'Cần can thiệp',
                value: attentionCount,
                helper: `${reviewedAttentionCount}/${attentionCount} đã hậu kiểm`,
                icon: ShieldAlert,
                tone: 'bg-[#fff0f1] text-[#b8404b]',
              },
              {
                label: 'Đã có điểm',
                value: completedScoreCount,
                helper: `${progress}% hoàn tất ca thi`,
                icon: UserRoundCheck,
                tone: 'bg-[#ecfaf5] text-[#14765e]',
              },
              {
                label: 'Đã khóa',
                value: lockedCount,
                helper: alreadyPublished ? 'Điểm đã công bố' : 'Chờ công bố toàn ca',
                icon: LockKeyhole,
                tone: 'bg-[#4988C4]/16 text-[#1C4D8D]',
              },
            ].map(({ label, value, helper, icon: Icon, tone }) => (
              <article
                key={label}
                className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_7px_26px_rgba(31,61,105,0.045)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-[#1E3A5F]">{label}</p>
                    <strong className="mt-2 block text-2xl font-black tracking-[-0.04em] text-[#0F2854]">
                      {String(value).padStart(2, '0')}
                    </strong>
                  </div>
                  <span className={cn('flex size-9 items-center justify-center rounded-xl', tone)}>
                    <Icon className="size-4" />
                  </span>
                </div>
                <p className="mt-1 text-xs text-[#1E3A5F]">{helper}</p>
              </article>
            ))}
          </section>}

          <section className={ds.section}>
            {embedded ? (
              <>
                {shiftHeader}
                <div className="space-y-2.5 border-b border-[#D6E4F0] bg-[#F8FBFD] px-4 py-3 sm:px-5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm font-semibold text-[#1E3A5F]">
                    <span>Đã hậu kiểm <strong className="text-[#1C4D8D] tabular-nums">{reviewed}/{totalPapers}</strong> bài</span>
                    <div role="progressbar" aria-label="Tiến độ hậu kiểm" aria-valuenow={reviewPercent}
                      aria-valuetext={`Đã hậu kiểm ${reviewed} trên ${totalPapers} bài`}
                      className="min-w-28 flex-1 overflow-hidden rounded-full progress-track">
                      <div className="h-full rounded-full progress-fill" style={{ width: `${reviewPercent}%` }} />
                    </div>
                  </div>
                  {showFinalizeControl && !gradingFinalized && finalizeBlockedReason && (
                    <p className="text-xs font-medium text-[#795014]">{finalizeBlockedReason}</p>
                  )}
                </div>
              </>
            ) : <div className="flex flex-col gap-4 border-b border-[#9EB7D2] p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-bold tracking-[0.08em] text-[#1E3A5F] uppercase">
                      Tiến độ ca thi
                    </p>
                    <h2 className="mt-1 text-base font-bold text-[#0F2854] sm:text-lg">
                      {completedScoreCount}/{evidence.length}{' '}
                      {uniqueTicketCount !== evidence.length ? 'bài nộp' : 'thí sinh'} có điểm hoàn chỉnh
                    </h2>
                  </div>
                  <span className="font-mono text-sm font-black text-[#1C4D8D]">{progress}%</span>
                </div>
                <div className="mt-3 overflow-hidden rounded-full progress-track">
                  <div
                    className="h-full rounded-full progress-fill transition-[width] duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                {showFinalizeControl ? (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-bold text-[#0F2854]">
                        Đã chốt {lockedCount}/{evidence.length} bài
                      </p>
                      <p className="font-medium text-[#1E3A5F]">
                        {finalizeBlockedReason ||
                          'Tất cả bài thi đã đủ điều kiện chốt điểm để bàn giao cho Phòng Khảo thí công bố.'}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {canMarkAbsent ? (
                        <button
                          type="button"
                          disabled={isMarkingAbsent}
                          onClick={() => setConfirmMarkAbsentOpen(true)}
                          className={cn(ds.outlineButton, 'h-9 px-3 text-xs')}
                        >
                          <UserX className="size-3.5" />
                          Chốt vắng thi (0đ) cho {unmarkedScheduledCount} thí sinh
                        </button>
                      ) : null}
                      {!gradingFinalized ? (
                        <button
                          type="button"
                          disabled={Boolean(finalizeBlockedReason) || isFinalizingShift}
                          title={finalizeBlockedReason || undefined}
                          onClick={() => setConfirmFinalizeOpen(true)}
                          className={cn(ds.primaryButton, 'h-9 px-3.5 text-xs')}
                        >
                          <CheckCheck className="size-4" />
                          {isFinalizingShift ? 'Đang hoàn tất…' : 'Hoàn tất & Khóa sổ toàn ca'}
                        </button>
                      ) : (
                        <span className={ds.successChip}>
                          <CheckCheck className="size-3.5" /> Đã hoàn tất hậu kiểm
                        </span>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 gap-2">
                <RefreshButton label="Tải lại bằng chứng" onClick={refreshShift} />
              </div>
            </div>}

            <div className={embedded ? undefined : 'grid min-h-[680px] lg:grid-cols-[330px_minmax(0,1fr)]'}>
              <aside className={embedded ? 'bg-white' : 'border-b border-[#9EB7D2] bg-white lg:border-r lg:border-b-0'}>
                {embedded && (
                  <div className={ds.listFilters}>
                      <StatusTabs<AuditFilter> label="Trạng thái hậu kiểm" value={filter}
                        onChange={(value) => {
                          setFilter(value)
                          setCandidatePage(1)
                          setDrawerOpen(false)
                        }}
                        options={[
                          { value: 'attention', label: 'Cần hậu kiểm', dotClass: 'bg-[#d99a10]', count: reviewGroups.attention.length },
                          { value: 'ai-graded', label: 'Không bắt buộc', dotClass: 'bg-[#4988C4]', count: reviewGroups['ai-graded'].length },
                          { value: 'waiting', label: 'Chờ AI chấm', dotClass: 'bg-[#d99a10]', count: reviewGroups.waiting.length },
                          { value: 'reviewed', label: 'Đã hậu kiểm', dotClass: 'bg-[#16836a]', count: reviewGroups.reviewed.length },
                          { value: 'absent', label: 'Không có bài', dotClass: 'bg-[#7a8aa0]', count: absentCount },
                          { value: 'all', label: 'Tất cả', dotClass: 'bg-[#4988C4]', count: reviewGroups.all.length },
                        ]} />
                  </div>
                )}
                <div className={embedded ? 'hidden' : 'border-b border-[#9EB7D2] p-3'}>
                  <div className="flex items-center gap-2 text-xs font-bold text-[#1E3A5F]">
                    <Filter className="size-3.5" />
                    Phân nhóm hậu kiểm
                  </div>
                  {!embedded && (
                    <StatusTabs<AuditFilter>
                      className="mt-2"
                      label="Phân nhóm hậu kiểm"
                      value={filter}
                      onChange={setFilter}
                      options={[
                        { value: 'attention', label: 'Cần chấm / Nghi ngờ', dotClass: 'bg-[#d99a10]', count: attentionCount },
                        { value: 'ai-graded', label: 'AI đã chấm', dotClass: 'bg-[#4988C4]', count: aiGradedCount },
                        { value: 'suspended', label: 'Bị đình chỉ', dotClass: 'bg-[#c2415b]', count: suspendedCount },
                        { value: 'absent', label: 'Vắng thi', dotClass: 'bg-[#7a8aa0]', count: absentCount },
                        { value: 'all', label: 'Tất cả', dotClass: 'bg-[#4988C4]', count: evidence.length },
                      ]}
                    />
                  )}
                  {filter === 'ai-graded' && aiGradedCount > 0 ? (
                    <div className="mt-2.5 rounded-xl border border-[#b7e4cf] bg-[#effaf6] p-2.5 text-[11px] leading-relaxed font-semibold text-[#146c54]">
                      AI đã chấm ổn định — Giám khảo có thể rà nhanh hoặc giữ nguyên điểm AI và bấm
                      Hoàn tất & Khóa sổ toàn ca.
                    </div>
                  ) : null}
                  {filter === 'absent' && canMarkAbsent ? (
                    <button
                      type="button"
                      disabled={isMarkingAbsent}
                      onClick={() => setConfirmMarkAbsentOpen(true)}
                      className={cn(ds.outlineButton, 'mt-2.5 h-9 w-full px-3 text-xs')}
                    >
                      <UserX className="size-3.5" />
                      Chốt vắng thi (0đ) cho {unmarkedScheduledCount} thí sinh
                    </button>
                  ) : null}
                </div>

                <div className={embedded ? (filteredEvidence.length ? ds.rowList : ds.listState) : 'max-h-[560px] space-y-1.5 overflow-y-auto p-2 lg:max-h-[620px]'}>
                  {filteredEvidence.length === 0 ? (
                    <EmptyState
                      compact={!embedded}
                      icon={BadgeCheck}
                      title="Không có bài trong nhóm này"
                      description="Thay đổi bộ lọc hoặc từ khóa tìm sinh viên."
                    />
                  ) : (
                    visibleEvidence.map((candidate) => {
                      const itemKey = getEvidenceItemKey(candidate)
                      const active = itemKey === visibleSelectedTicketId
                      const suspended = isSuspendedCandidate(candidate)
                      const absent = isAbsentCandidate(candidate, shiftEnded)
                      const group = embedded ? reviewGroup(candidate, shiftEnded, alreadyPublished) : null
                      const attention = embedded ? group === 'attention' : !suspended && !absent && needsLecturerAttention(candidate)
                      const pending = embedded ? group === 'waiting' : !suspended && !absent && isPendingEvaluation(candidate)
                      const score = getTicketDisplayedScore(candidate)
                      const lowestConfidence = confidenceByCandidate.get(candidate) ?? null
                      const reasons = embedded || attention
                        ? auditReasons(candidate, lowestConfidence != null && lowestConfidence < CONFIDENCE_THRESHOLD)
                        : []
                      const subCount = new Set([...(candidate.mainSubmissions ?? []), ...(candidate.missingQuestions ?? [])]
                        .map(sub => sub.examQuestionId || sub.orderIndex)).size
                      if (embedded) {
                        if (absent) return (
                          <article key={itemKey} className={cn(ds.dividedListRow, 'flex min-w-0 items-center gap-3')}>
                            {candidate.seatNumber > 0 && (
                              <span className={cn(ds.listRowIcon, 'font-mono text-sm font-bold')}>
                                <span className="sr-only">Ghế </span>{String(candidate.seatNumber).padStart(2, '0')}
                              </span>
                            )}
                            <div className="min-w-0">
                              <h3 className="text-base leading-snug font-bold wrap-anywhere text-[#0F2854]">
                                {[candidate.studentCode, candidate.fullName || 'Chưa có họ tên'].filter(Boolean).join(' - ')}
                              </h3>
                              <div className="mt-1.5 flex flex-wrap gap-1.5">
                                <span className={ds.warningChip}>Không có bài</span>
                                <span className={ds.mutedChip}>{isAbsentOverrideReason(candidate.overrideReason)
                                  ? 'Đã ghi nhận vắng thi' : 'Chưa vào phòng khi ca kết thúc'}</span>
                              </div>
                            </div>
                          </article>
                        )
                        const viewing = active && drawerOpen
                        const showFinalScore = hasReviewResult(candidate, alreadyPublished)
                        const finalScore = candidate.ticketTotalFinalScore ?? candidate.finalScore
                        const aiTotal = candidate.ticketTotalAiScore ?? (subCount <= 1 ? candidate.aiScore : null)
                        const followUpCount = candidate.followUpItems?.length ?? 0
                        return (
                          <article key={itemKey} onClick={() => openCandidate(candidate)}
                            className={cn(ds.dividedListRow, 'grid items-center gap-3 transition-colors lg:grid-cols-[minmax(0,1.5fr)_minmax(0,2fr)] lg:gap-6',
                              viewing ? ds.listRowViewing : cn('cursor-pointer', ds.listRowHover))}>
                            <div className="flex min-w-0 items-center gap-3">
                              {candidate.seatNumber > 0 && (
                                <span className={cn(ds.listRowIcon, 'font-mono text-sm font-bold')}>
                                  <span className="sr-only">Ghế </span>
                                  {String(candidate.seatNumber).padStart(2, '0')}
                                </span>
                              )}
                              <div className="min-w-0">
                                <h3 className="text-base leading-snug font-bold wrap-anywhere text-[#0F2854]">
                                  {[candidate.studentCode, candidate.fullName || 'Chưa có họ tên'].filter(Boolean).join(' - ')}
                                </h3>
                                {(candidate.hasNoAnswers || reasons.length > 0 || filter === 'all' || filter === 'ai-graded' || alreadyPublished) && (
                                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                                    {reasons.map((reason) => <span key={reason} className={auditReasonChip(reason)}>{reason}</span>)}
                                    {candidate.hasNoAnswers ? (
                                      <span className={ds.warningChip}>Không làm câu nào · 0.00đ</span>
                                    ) : filter === 'ai-graded' ? (
                                      <span className={lowestConfidence == null ? ds.mutedChip : lowestConfidence < CONFIDENCE_THRESHOLD ? ds.dangerChip : ds.successChip}>
                                        Độ tin cậy thấp nhất · {formatConfidence(lowestConfidence)}
                                      </span>
                                    ) : group !== 'attention' && (
                                      <ReviewStatusBadge candidate={candidate} published={alreadyPublished} />
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className={cn(
                              'grid items-center gap-x-3 gap-y-2 tabular-nums',
                              showFinalScore
                                ? 'grid-cols-3 sm:grid-cols-[1.3fr_1fr_1fr_auto]'
                                : 'grid-cols-2 sm:grid-cols-[1.3fr_2fr_auto]',
                            )}>
                              <div>
                                <span className="block text-xs font-medium text-[#526D8F]">Số câu</span>
                                <span className="mt-0.5 block text-sm font-semibold text-[#1E3A5F]">
                                  {subCount || (candidate.submissionId ? 1 : 0)} chính{followUpCount > 0 && ` · ${followUpCount} phụ`}
                                </span>
                              </div>
                              <div>
                                <span className="block text-xs font-medium text-[#526D8F]">Điểm đề xuất</span>
                                <span className="mt-0.5 block text-sm font-semibold text-[#1E3A5F]">
                                  {aiTotal == null ? '—' : aiTotal.toFixed(2)}
                                </span>
                              </div>
                              {showFinalScore && (
                                <div>
                                  <span className="block text-xs font-medium text-[#526D8F]">Điểm sau hậu kiểm</span>
                                  <strong className="text-base font-bold text-[#0F2854]">{finalScore == null ? '—' : finalScore.toFixed(2)}</strong>
                                  {finalScore != null && <span className="text-xs font-medium text-[#526D8F]"> / 10</span>}
                                </div>
                              )}
                              <div className="col-span-full justify-self-end sm:col-span-1">
                                <ViewSubmissionButton viewing={viewing} onOpen={() => openCandidate(candidate)} />
                              </div>
                            </div>
                          </article>
                        )
                      }
                      return (
                        <button key={itemKey} type="button" disabled={absent} onClick={() => openCandidate(candidate)}
                          className={cn(
                            'w-full rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D]',
                            active
                              ? 'border-[#7290B0] bg-white shadow-[0_7px_20px_rgba(69,75,155,0.09)]'
                              : 'border-transparent hover:border-[#7290B0] hover:bg-white',
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <span
                              className={cn(
                                'flex size-9 shrink-0 items-center justify-center rounded-xl font-mono text-xs font-black',
                                suspended || attention
                                  ? 'bg-[#fff0f1] text-[#b8404b]'
                                  : absent
                                    ? 'bg-[#EFF4F9] text-[#1E3A5F]'
                                    : pending
                                      ? 'bg-[#fff6e5] text-[#855209]'
                                      : 'bg-[#eaf9f4] text-[#14765e]',
                              )}
                            >
                              {String(candidate.seatNumber).padStart(2, '0')}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-[#0F2854]">
                                {candidate.fullName || 'Chưa có họ tên'}
                              </p>
                              <p className="mt-0.5 font-mono text-xs font-semibold text-[#1E3A5F]">
                                {candidate.studentCode}
                              </p>
                              {subCount === 0 && candidate.sectionTitle ? (
                                <p className="mt-0.5 truncate text-[11px] font-medium text-[#1C4D8D]">
                                  {formatSectionHeading(
                                    candidate.sectionOrderIndex,
                                    candidate.sectionTitle,
                                  )}
                                </p>
                              ) : null}
                              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                {suspended ? (
                                  <span className="rounded-full border border-[#f3c2c8] bg-[#fff0f1] px-2 py-0.5 text-[11px] font-bold text-[#a93d48]">
                                    Đình chỉ · 0.00đ
                                  </span>
                                ) : absent ? (
                                  <span className="rounded-full border border-[#CBD8E6] bg-[#EFF4F9] px-2 py-0.5 text-[11px] font-bold text-[#1E3A5F]">
                                    Không có bài · 0.00đ
                                  </span>
                                ) : candidate.hasNoAnswers ? (
                                  <span className="rounded-full border border-[#f3ddb0] bg-[#fff6e5] px-2 py-0.5 text-[11px] font-bold text-[#8d6118]">
                                    Không làm câu nào · 0.00đ
                                  </span>
                                ) : (
                                  <StatusBadge
                                    status={candidate.status}
                                    isLocked={candidate.isLocked}
                                  />
                                )}
                                {subCount > 1 && (
                                  <span className="rounded-full bg-[#E7F3FB] px-2 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
                                    {subCount} câu hỏi
                                  </span>
                                )}
                                {reasons.map((reason) => (
                                  <span key={reason} className={auditReasonChip(reason)}>{reason}</span>
                                ))}
                                {pending && (
                                  <span className="rounded-full border border-[#f3ddb0] bg-[#fff6e5] px-2 py-1 text-xs font-bold text-[#8d6118]">
                                    Chờ phân loại
                                  </span>
                                )}
                              </div>
                              {absent && <span className={cn(ds.mutedChip, 'mt-1')}>
                                {isAbsentOverrideReason(candidate.overrideReason) ? 'Đã ghi nhận vắng thi' : 'Chưa vào phòng thi khi ca kết thúc'}
                              </span>}
                            </div>
                            <div className="text-right">
                              <span className="font-mono text-base font-black text-[#1C4D8D]">
                                {suspended || absent
                                  ? '0.0'
                                  : score === null
                                    ? '—'
                                    : score.toFixed(1)}
                              </span>
                              <span className="text-xs text-[#1E3A5F]">/10</span>
                            </div>
                          </div>
                        </button>
                      )
                    })
                  )}
                </div>
                {embedded && candidatePageCount > 1 && <RowListPagination label="Phân trang thí sinh hậu kiểm"
                  page={currentCandidatePage} pageCount={candidatePageCount} onPageChange={setCandidatePage} />}
              </aside>

              <ExamReviewDetailSurface embedded={embedded} open={drawerOpen && Boolean(activeCandidate && !isAbsentCandidate(activeCandidate, shiftEnded))}
                bodyClassName="bg-white p-0"
                label={studentLabel} onClose={() => setDrawerOpen(false)}
                header={activeCandidate && <>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className={overlay.eyebrow}>Hậu kiểm · {candidateIndex + 1}/{reviewableEvidence.length} · Ghế {activeCandidate.seatNumber}</p>
                        <ReviewStatusBadge candidate={activeCandidate} published={alreadyPublished} />
                      </div>
                      <h2 className={cn(overlay.title, 'wrap-anywhere')}>{studentLabel}</h2>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {activeCandidate.hasCheckInPhoto && normalizedRole !== 'DepartmentHead' && (
                        <button type="button" aria-label="Xem ảnh xác thực" title="Xem ảnh xác thực"
                          className={drawerButtons.icon}
                          onClick={() => setPhotoTarget({
                            ticketId: activeCandidate.ticketId, studentCode: activeCandidate.studentCode,
                            fullName: activeCandidate.fullName, seatNumber: activeCandidate.seatNumber,
                            capturedAtUtc: activeCandidate.checkInPhotoCapturedAtUtc ?? null,
                          })}>
                          <Camera className="size-4" />
                        </button>
                      )}
                      <ReviewNavigation index={candidateIndex} total={reviewableEvidence.length}
                        onSelect={(index) => openCandidate(reviewableEvidence[index])} />
                      <button type="button" aria-label="Đóng" className={drawerButtons.icon}
                        onClick={() => setDrawerOpen(false)}><X className="size-4" /></button>
                    </div>
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#ADCDEE] bg-[#EFF7FF] px-3 py-1.5">
                      <p className="text-xs font-bold text-[#1E3A5F]">Điểm đề xuất</p>
                      <p className="text-lg font-black whitespace-nowrap text-[#174785] tabular-nums sm:text-xl">
                        {overallAi == null ? '—' : <ReviewPoints points={overallAi} maximum={'10'} />}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#A6DCCD] bg-[#EFFBF6] px-3 py-1.5">
                      <p className="text-xs font-bold text-[#155F51]">Sau hậu kiểm</p>
                      <p className="text-lg font-black whitespace-nowrap text-[#076552] tabular-nums sm:text-xl">
                        {hasReviewResult(activeCandidate, alreadyPublished) && overallFinal != null
                          ? <ReviewPoints points={overallFinal} maximum={'10'} /> : '—'}
                      </p>
                    </div>
                  </div>
                </>}
                footer={embedded && canAudit && activeCandidate && (reviewNote || (!activeCandidate.isLocked && !alreadyPublished)) && (
                  <footer className={drawerButtons.footer}>
                    {reviewNote}
                    {!activeCandidate.isLocked && !alreadyPublished && <>
                    {lockBlockedReason && <p className="min-w-0 flex-1 text-xs text-[#1E3A5F]">{lockBlockedReason}</p>}
                    {canWholeTicketOverride && (
                      <button type="button" className={drawerButtons.secondary} disabled={isLocking || isSavingOverride}
                        onClick={() => setOverrideTarget(WHOLE_TICKET_OVERRIDE_TARGET)}>
                        <Pencil className="size-4" aria-hidden="true" /> Chấm điểm toàn vé
                      </button>
                    )}
                    <button type="button" className={drawerButtons.primary} disabled={!canLockActiveTicket || isLocking}
                      title={lockBlockedReason || undefined} onClick={() => setConfirmLockOpen(true)}>
                      <BadgeCheck className="size-4" aria-hidden="true" /> {isLocking ? 'Đang lưu…' : 'Lưu xác nhận hậu kiểm'}
                    </button>
                    </>}
                  </footer>
                )}>
              <div ref={reviewBodyRef} className={cn('min-w-0', embedded ? 'bg-white' : 'bg-[#F4FBFD]')}>
                {embedded && mainSubmissions.length > 1 && (
                  <ReviewTabs mainSubmissions={mainSubmissions} activeSub={activeSub} onChange={setSelectedSubmissionId} />
                )}
                {activeCandidate ? (
                  <div className={embedded ? 'space-y-4 p-4 sm:px-5' : 'space-y-3 p-4'}>
                    <div className={embedded ? 'space-y-2 empty:hidden [&>*]:mt-0' : cn('rounded-2xl border border-[#9EB7D2] bg-white p-3.5', ds.panelShadow)}>
                      {!embedded && (
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                        <div className="flex items-center gap-3">
                          <span className="flex size-11 items-center justify-center rounded-2xl bg-[#4988C4]/16 font-mono text-xs font-black text-[#1C4D8D]">
                            {String(activeCandidate.seatNumber).padStart(2, '0')}
                          </span>
                          <div>
                            <h2 className="text-base font-bold text-[#0F2854] sm:text-lg">
                              {activeCandidate.fullName || 'Chưa có họ tên'}
                            </h2>
                            <p className="mt-0.5 font-mono text-xs font-semibold text-[#1E3A5F]">
                              {activeCandidate.studentCode}
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={activeCandidate.status} isLocked={activeCandidate.isLocked} />
                          {activeCandidate.hasCheckInPhoto ? (
                            <>
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2.5 py-1 text-xs font-bold text-[#14765e]">
                                <Camera className="size-3" aria-hidden="true" />
                                Đã chụp ảnh
                              </span>
                              {normalizedRole !== 'DepartmentHead' ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPhotoTarget({
                                      ticketId: activeCandidate.ticketId,
                                      studentCode: activeCandidate.studentCode,
                                      fullName: activeCandidate.fullName,
                                      seatNumber: activeCandidate.seatNumber,
                                      capturedAtUtc: activeCandidate.checkInPhotoCapturedAtUtc ?? null,
                                    })
                                  }
                                  className={drawerButtons.secondary}
                                >
                                  <Camera className="size-3.5" aria-hidden="true" />
                                  Xem ảnh xác thực
                                </button>
                              ) : null}
                            </>
                          ) : (
                            <span className={ds.mutedChip}>Chưa có ảnh xác thực</span>
                          )}
                          {activeCandidate.isLocked && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#f3c2c8] bg-[#fff0f1] px-2 py-1 text-xs font-bold text-[#a93d48]">
                              <LockKeyhole className="size-3" />
                              Khóa điểm chính thức
                            </span>
                          )}
                        </div>
                      </div>

                      )}
                      {activeIsKioskAutoLocked && (
                        <div
                          role="alert"
                          className="mt-3 flex items-start gap-2 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] p-3 text-xs leading-relaxed font-semibold text-[#a43c47]"
                        >
                          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                          Vé thi này đang ở trạng thái Kiosk tự khóa do vi phạm (chưa khóa điểm một
                          chiều). Giảng viên có thể hậu kiểm bằng chứng nhưng không thể bấm Khóa
                          điểm vé thi cho đến khi Khảo thí/Giám khảo hoàn tất xử lý vi phạm.
                        </div>
                      )}

                      {isSuspendedCandidate(activeCandidate) && (
                        <div
                          role="status"
                          className="mt-3 flex items-start gap-2 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] p-3 text-xs leading-relaxed text-[#a43c47]"
                        >
                          <Ban className="mt-0.5 size-4 shrink-0" />
                          <div>
                            <p className="font-bold">Đình chỉ · 0.00đ (Quyết định từ Khảo thí)</p>
                            <p className="mt-0.5 font-medium">
                              {formatSuspensionReason(activeCandidate.overrideReason) ||
                                'Thí sinh đã bị đình chỉ thi do vi phạm quy chế.'}
                            </p>
                          </div>
                        </div>
                      )}

                      {activeCandidate.hasNoAnswers &&
                        !isSuspendedCandidate(activeCandidate) &&
                        !isAbsentCandidate(activeCandidate, shiftEnded) && (
                          <div
                            role="status"
                            className="mt-3 flex items-start gap-2 rounded-xl border border-[#f3ddb0] bg-[#fff6e5] p-3 text-xs leading-relaxed text-[#855209]"
                          >
                            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                            <div>
                              <p className="font-bold">Không làm câu nào · 0.00đ</p>
                              <p className="mt-0.5 font-medium">
                                Hệ thống chưa ghi nhận câu trả lời nào trong bài đã nộp.
                              </p>
                            </div>
                          </div>
                        )}

                      {isAbsentCandidate(activeCandidate, shiftEnded) && (
                        <div
                          role="status"
                          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#EFF4F9] p-3 text-xs leading-relaxed text-[#1E3A5F]"
                        >
                          <div className="flex items-start gap-2">
                            <UserX className="mt-0.5 size-4 shrink-0 text-[#1E3A5F]" />
                            <div>
                              <p className="font-bold text-[#0F2854]">
                                Không có bài · 0.00đ
                              </p>
                              <p className="mt-0.5 font-medium">
                                {isAbsentOverrideReason(activeCandidate.overrideReason)
                                  ? formatAbsentReason(activeCandidate.overrideReason)
                                  : 'Thí sinh chưa vào phòng khi ca kết thúc. Hệ thống sẽ ghi nhận 0 điểm khi hoàn tất hậu kiểm.'}
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      {embedded ? !groupedQuestion && (
                        <>
                          {mainSubmissions.length <= 1 && activeConfidence != null && activeConfidence >= CONFIDENCE_THRESHOLD && (
                            <p className="text-xs font-semibold text-[#526D8F]">Độ tin cậy AI · {formatConfidence(activeConfidence)}</p>
                          )}
                        </>
                      ) : <>
                      {mainSubmissions.length > 1 && (
                        <div className="mt-3 border-t border-[#E2ECF5] pt-3">
                          {!embedded && <p className="mb-2 text-xs font-bold text-[#1E3A5F]">
                            Chọn câu hỏi trong vé thi ({mainSubmissions.length} câu)
                          </p>}
                          <div
                            role="tablist"
                            aria-label="Danh sách câu hỏi của thí sinh"
                            className="flex flex-wrap gap-2"
                          >
                            {mainSubmissions.map((sub, idx) => {
                              const isSelected = activeSub?.submissionId === sub.submissionId
                              const subScore = getSubDisplayedScore(sub)
                              const subAttention = submissionNeedsAttention(sub)
                              const subMaxPts = resolveSubItemMaxPointsFromGroup(
                                sub,
                                mainSubmissions,
                              )
                              return (
                                <button
                                  key={sub.submissionId}
                                  type="button"
                                  role="tab"
                                  aria-selected={isSelected}
                                  onClick={() => {
                                    setSelectedSubmissionId(sub.submissionId)
                                  }}
                                  className={cn(
                                    'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                                    isSelected
                                      ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white shadow-sm'
                                      : 'border-[#9EB7D2] bg-[#F8FBFD] text-[#0F2854] hover:border-[#1C4D8D] hover:bg-white',
                                  )}
                                >
                                  <span>{formatSubmissionTabLabel(sub, idx)}</span>
                                  {typeof subMaxPts === 'number' && (
                                    <span
                                      className={cn(
                                        'font-mono text-[11px] font-semibold',
                                        isSelected ? 'text-[#BDE8F5]' : 'text-[#1E3A5F]',
                                      )}
                                    >
                                      ({subMaxPts.toFixed(2)}đ)
                                    </span>
                                  )}
                                  <span
                                    className={cn(
                                      'rounded-full px-1.5 py-0.5 font-mono text-[11px]',
                                      isSelected
                                        ? 'bg-white/20 text-white'
                                        : 'bg-[#E7F3FB] text-[#1C4D8D]',
                                    )}
                                  >
                                    {subScore === null ? '—' : subScore.toFixed(1)}
                                  </span>
                                  {subAttention && (
                                    <span
                                      className={cn(
                                        'size-2 rounded-full',
                                        isSelected ? 'bg-[#ffd1d6]' : 'bg-[#b8404b]',
                                      )}
                                      title="Câu cần xem kỹ"
                                      aria-label="Câu cần xem kỹ"
                                    />
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {(activeSectionTitle ||
                        activeQuestionTypeName ||
                        activeMaxPoints != null ||
                        ticketTotalDisplayed != null) && (
                        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#E2ECF5] pt-3">
                          {activeSectionTitle && (
                            <span className={ds.infoChip}>
                              {formatSectionHeading(activeSectionOrderIndex, activeSectionTitle)}
                            </span>
                          )}
                          {activeQuestionTypeName && (
                            <span className={ds.infoChip}>
                              Loại câu: {activeQuestionTypeName}
                            </span>
                          )}
                          {activeArchetype && activeArchetype !== 'ORAL_STANDARD' && (
                            <span className={ds.infoChip}>
                              {getArchetypeMeta(activeArchetype).shortLabel}
                            </span>
                          )}
                          {activeGradingMode && activeGradingMode !== 'TRANSCRIPT_RUBRIC' && (
                            <span className={ds.mutedChip}>
                              {getGradingModeMeta(activeGradingMode).shortLabel}
                            </span>
                          )}
                          {typeof activeMaxPoints === 'number' && (
                            <span className={ds.successChip}>
                              Trọng số {activeSub?.questionItemId ? 'câu con' : 'câu'}:{' '}
                              {activeMaxPoints.toFixed(2)} đ
                            </span>
                          )}
                          {ticketTotalDisplayed != null && (
                            <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D] tabular-nums">
                              Tổng quy đổi vé: {ticketTotalDisplayed.toFixed(2)} / 10.00 đ
                              {ticketTotalAi != null &&
                              ticketTotalFinal != null &&
                              Math.abs(ticketTotalAi - ticketTotalFinal) > 0.001
                                ? ` (AI: ${ticketTotalAi.toFixed(2)})`
                                : ''}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-4 grid gap-3 sm:grid-cols-3">
                        <div className="rounded-xl border border-[#9EB7D2] bg-white p-3">
                          <p className="flex items-center gap-1.5 text-xs font-bold text-[#1E3A5F] uppercase">
                            <Bot className="size-3.5 text-[#1C4D8D]" />
                            {activeSubLabel ? `Điểm AI (${activeSubLabel})` : 'Điểm AI'}
                          </p>
                          <p className="mt-2 font-mono text-lg font-black text-[#0F2854]">
                            {activeAiScore === null ? '—' : activeAiScore.toFixed(1)}
                            <span className="ml-1 text-xs text-[#1E3A5F]">/10</span>
                          </p>
                          {typeof activeMaxPoints === 'number' &&
                            (activeWeightedAi != null || activeAiScore !== null) && (
                              <p className="mt-1 text-xs font-semibold text-[#1C4D8D] tabular-nums">
                                Quy đổi:{' '}
                                {(
                                  activeWeightedAi ??
                                  ((activeAiScore ?? 0) * activeMaxPoints) / 10
                                ).toFixed(2)}{' '}
                                / {activeMaxPoints.toFixed(2)} đ
                              </p>
                            )}
                        </div>
                        <div className="rounded-xl border border-[#9EB7D2] bg-white p-3">
                          <p className="flex items-center gap-1.5 text-xs font-bold text-[#1E3A5F] uppercase">
                            <Gauge className="size-3.5 text-[#1C4D8D]" />
                            Độ tin cậy AI
                          </p>
                          <p
                            className={cn(
                              'mt-2 font-mono text-lg font-black',
                              activeConfidence !== null && activeConfidence < CONFIDENCE_THRESHOLD
                                ? 'text-[#b8404b]'
                                : 'text-[#0f765b]',
                            )}
                          >
                            {formatConfidence(activeConfidence)}
                          </p>
                        </div>
                        <div className="rounded-xl border border-[#9EB7D2] bg-white p-3">
                          <p className="flex items-center gap-1.5 text-xs font-bold text-[#1E3A5F] uppercase">
                            <UserRoundCheck className="size-3.5 text-[#0f765b]" />
                            {activeSubLabel
                              ? `Điểm hiện tại (${activeSubLabel})`
                              : 'Điểm hiện tại'}
                          </p>
                          <p className="mt-2 font-mono text-lg font-black text-[#0F2854]">
                            {activeDisplayedScore === null ? '—' : activeDisplayedScore.toFixed(1)}
                            <span className="ml-1 text-xs text-[#1E3A5F]">/10</span>
                          </p>
                          {typeof activeMaxPoints === 'number' &&
                            (activeWeightedFinal != null || activeDisplayedScore !== null) && (
                              <p className="mt-1 text-xs font-semibold text-[#0f765b] tabular-nums">
                                Quy đổi:{' '}
                                {(
                                  activeWeightedFinal ??
                                  ((activeDisplayedScore ?? 0) * activeMaxPoints) / 10
                                ).toFixed(2)}{' '}
                                / {activeMaxPoints.toFixed(2)} đ
                              </p>
                            )}
                        </div>
                      </div>

                      </>}
                      {(unassignedWarning || (!groupedQuestion && (activeSubNeedsAttention || warningDetails.size > 0 || (!embedded && ticketNeedsAttention)))) && (
                        <div className="flex items-start gap-2 rounded-lg border border-[#F0A7AE] bg-[#FFEEF0] px-3 py-2 text-xs font-medium leading-4 text-[#8C2836]">
                          <ShieldAlert className="size-4 shrink-0 text-[#BB3044]" />
                          <ul className="min-w-0 space-y-1 wrap-anywhere [&:has(li+li)]:list-disc [&:has(li+li)]:pl-4">
                            {!groupedQuestion && lowConfidence && (
                              <li>
                                <strong>Độ tin cậy AI thấp ({lowConfidence}).</strong>{' '}
                                {activeArchetype === 'AI_ROLEPLAY'
                                  ? 'Đối chiếu nhận xét với bản ghi hội thoại.'
                                  : 'Kiểm tra phát âm hoặc chất lượng ghi âm.'}
                              </li>
                            )}
                            {!groupedQuestion && Array.from(warningDetails, (line) => <li key={line}><strong>{activeSubLabel || 'Bài làm'} · </strong>{line}</li>)}
                            {unassignedWarning && <li><strong>Cảnh báo toàn bài · </strong>{unassignedWarning}</li>}
                            {!lowConfidence && !warningDetails.size && !unassignedWarning && <li>Bài làm được đánh dấu bất thường nhưng chưa có lý do cụ thể.</li>}
                          </ul>
                        </div>
                      )}
                      {!groupedQuestion && activeSub?.answerStatus !== 'MISSING' && activeSub?.answerStatus !== 'UNRECORDED' && activeSub?.answerStatus !== 'PROCESSING' && !activeCandidate.hasNoAnswers && (embedded ? activeDisplayedScore == null && !activeSubNeedsAttention : isPendingEvaluation(activeCandidate) && !ticketNeedsAttention) && (
                        <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#ead9ae] bg-[#fff9ec] p-3 text-xs leading-relaxed text-[#805a20]">
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          Bài nộp chưa có đủ điểm hoặc thông tin phân loại độ tin cậy. Vui lòng chờ
                          tiến trình AI hoàn tất trước khi hậu kiểm.
                        </div>
                      )}
                    </div>

                    <ReviewAnswer onReloadEvidence={() => setReloadKey(key => key + 1)}
                      onPartChange={setSelectedSubmissionId} key={activeCandidate.ticketId + ':' + scrollKey} activeCandidate={activeCandidate}
                      activeSub={activeSub} activeMaxPoints={activeMaxPoints} mainSubmissions={mainSubmissions} embedded={embedded}
                      showFinal={hasReviewResult(activeCandidate, alreadyPublished)}
                      onEditPart={canEditActiveCandidate
                        ? id => { setSelectedSubmissionId(id); setOverrideTarget(id) } : undefined}
                      onEditWholeTicket={canWholeTicketOverride
                        ? () => setOverrideTarget(WHOLE_TICKET_OVERRIDE_TARGET) : undefined}
                      enableKeyboardShortcuts={!overrideTarget && !confirmLockOpen && !confirmFinalizeOpen && !confirmMarkAbsentOpen && !photoTarget} />

                    {!embedded && reviewNote}

                    {canAudit &&
                      (isSuspendedCandidate(activeCandidate) ? (
                        <div
                          role="status"
                          className="rounded-xl border border-[#f3c2c8] bg-[#fff4f5] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
                        >
                          Vé thi này đang bị Cán bộ Khảo thí đình chỉ (0.00đ). Giảng viên không thể ghi đè điểm trực tiếp — nếu cần chấm lại, Cán bộ Khảo thí phải thực hiện Gỡ đình chỉ trước.
                        </div>
                      ) : isAbsentOverrideReason(activeCandidate.overrideReason) ? (
                        <div
                          role="status"
                          className="rounded-xl border border-[#CBD8E6] bg-[#F4F7FA] px-4 py-3 text-xs font-semibold text-[#1E3A5F]"
                        >
                          Vé thi này đã được chốt vắng thi (0.00đ). Không thể ghi đè điểm trực tiếp trên phiếu vắng.
                        </div>
                      ) : activeCandidate.status.trim().toUpperCase() === 'LOCKED' &&
                        !activeCandidate.isLocked &&
                        Boolean(activeShift) &&
                        !shiftEnded ? (
                        <div
                          role="status"
                          className="rounded-xl border border-[#f3d19a] bg-[#fff8ed] px-4 py-3 text-xs font-semibold text-[#8a5511]"
                        >
                          Ca thi đang diễn ra và vé đang bị Kiosk tự khóa do vi phạm. Vui lòng để Cán bộ Khảo thí mở khóa thiết bị hoặc đình chỉ thi trước khi hậu kiểm.
                        </div>
                      ) : shiftBlocksAudit ? null : (
                        embedded ? (
                          canEditActiveCandidate && (activeSubmissionId || overrideTarget === WHOLE_TICKET_OVERRIDE_TARGET) && (
                            drawerOpen && overrideTarget === (activeSubmissionId ?? WHOLE_TICKET_OVERRIDE_TARGET) && (
                              <FormDialog title={isWholeTicketOverride ? 'Chấm điểm toàn vé' : activeSub?.requiresPronunciationReview ? `Xác nhận điểm phát âm · ${activeSub.questionItemPrompt ?? "Từ đang chọn"}` : "Điều chỉnh điểm"} eyebrow="Hậu kiểm bài thi"
                                icon={Pencil} size="sm" nested busy={isSavingOverride}
                                onClose={() => setOverrideTarget(null)}
                                headerClassName="py-3" bodyClassName="bg-white p-4" spacing="custom"
                                footer={<DialogFooter className="px-4 py-3">
                                  <button type="button" className={ds.outlineButton} disabled={isSavingOverride}
                                    onClick={() => setOverrideTarget(null)}>Quay lại bài làm</button>
                                  <button type="submit" form="audit-score-adjustment" className={ds.primaryButton} disabled={isSavingOverride}>
                                    <BadgeCheck className="size-4" aria-hidden="true" />
                                    {isSavingOverride ? 'Đang lưu…' : 'Lưu điểm'}
                                  </button>
                                </DialogFooter>}>
                                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                  <h3 className="text-sm font-bold wrap-anywhere text-[#0F2854]">
                                    {[activeCandidate.studentCode, activeCandidate.fullName || 'Sinh viên'].filter(Boolean).join(' - ')}
                                  </h3>
                                  {(isWholeTicketOverride ? 'Toàn bài' : activeSubLabel) && <span className={ds.infoChip}>{isWholeTicketOverride ? 'Toàn bài' : activeSubLabel}</span>}
                                </div>
                                {overrideForm}
                                {error && <p role="alert" className="mt-2 text-sm font-medium text-[#A32232]">{error}</p>}
                              </FormDialog>
                            )
                          )
                        ) : overrideForm
                      ))}
                    {!embedded && canAudit && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
                        <p className="text-xs font-medium text-[#1E3A5F]">
                          {lockBlockedReason ||
                            'Lưu kết luận hậu kiểm cho vé này. Điểm chỉ bị khóa khi hoàn tất hậu kiểm toàn ca.'}
                        </p>
                        <button
                          type="button"
                          disabled={!canLockActiveTicket || isLocking}
                          title={lockBlockedReason || undefined}
                          onClick={() => setConfirmLockOpen(true)}
                          className={ds.dangerButton}
                        >
                          <LockKeyhole className="size-4" />
                          {isLocking ? 'Đang lưu…' : 'Lưu xác nhận hậu kiểm'}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex min-h-[560px] flex-col items-center justify-center text-center">
                    <FileSearch className="size-7 text-[#1E3A5F]" />
                    <p className="mt-3 text-xs font-semibold text-[#1E3A5F]">
                      Chọn một thí sinh để xem bằng chứng hậu kiểm.
                    </p>
                  </div>
                )}
              </div>
              </ExamReviewDetailSurface>
            </div>
          </section>
        </>
      ) : null}

      {confirmLockOpen && activeCandidate && (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          icon={BadgeCheck}
          eyebrow="HẬU KIỂM BÀI THI"
          title={pendingSummary ? 'Vẫn còn ' + pendingSummary + ' cần xác nhận' : 'Lưu xác nhận hậu kiểm?'}
          message={pendingSummary
            ? `Bài của ${activeCandidate.studentCode} còn ${pendingSummary} cần xác nhận. Kết quả hậu kiểm sẽ được lưu ở trạng thái có thể chỉnh sửa; điểm chưa bị khóa cho đến khi hoàn tất hậu kiểm toàn ca.`
            : `Kết luận hậu kiểm của ${[activeCandidate.studentCode, activeCandidate.fullName].filter(Boolean).join(' - ')} sẽ được lưu ở trạng thái có thể chỉnh sửa. Điểm chỉ bị khóa khi Giám khảo hoàn tất hậu kiểm toàn ca.`}
          confirmLabel="Lưu xác nhận hậu kiểm"
          cancelLabel="Kiểm tra lại"
          pending={isLocking}
          onConfirm={() => void confirmTicketAudit()}
          onCancel={() => {
            if (!isLocking) setConfirmLockOpen(false)
          }}
        />
      )}

      {confirmFinalizeOpen && (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          icon={CheckCheck}
          eyebrow="HẬU KIỂM TOÀN CA"
          title="Hoàn tất hậu kiểm & Khóa sổ toàn ca?"
          message={embedded
            ? `Đã hậu kiểm ${reviewed}/${totalPapers} bài. ${unmarkedScheduledCount > 0 ? `${unmarkedScheduledCount} thí sinh chưa vào phòng sẽ được ghi nhận không có bài (0 điểm). ` : ''}Hệ thống sẽ khóa các bài còn mở và cho phép Phòng Khảo thí công bố điểm.`
            : `Tổng ${evidence.length} thí sinh gồm: ${finalizeStats.aiKeptCount} bài giữ điểm AI, ${finalizeStats.manualAuditedCount} bài đã hậu kiểm/chỉnh tay, ${finalizeStats.markedAbsentCount} bài Vắng thi (0đ), ${finalizeStats.suspendedTicketCount} bài Đình chỉ (0đ). Sau khi chốt điểm toàn ca, các bài chưa khóa sẽ được khóa điểm để Phòng Khảo thí công bố điểm chính thức.`}
          confirmLabel="Hoàn tất & Khóa sổ toàn ca"
          cancelLabel="Kiểm tra lại"
          pending={isFinalizingShift}
          onConfirm={() => void executeFinalizeShiftGrading()}
          onCancel={() => {
            if (!isFinalizingShift) setConfirmFinalizeOpen(false)
          }}
        >
          <dl aria-label="Đối chiếu điểm cả phòng" className="grid grid-cols-2 gap-2 text-sm">
            {[
              ['Điểm cao nhất', finalizeStats.highestScore?.toFixed(2) ?? '—'],
              ['Điểm thấp nhất', finalizeStats.lowestScore?.toFixed(2) ?? '—'],
              ['Số bài 0đ (gồm vắng, đình chỉ)', finalizeStats.zeroScoreCount],
              ['Số bài chỉnh điểm', finalizeStats.adjustedScoreCount],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border border-[#CBD8E6] bg-[#F8FBFF] px-3 py-2">
                <dt className="text-xs font-medium text-[#526D8F]">{label}</dt>
                <dd className="mt-0.5 font-bold text-[#0F2854] tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
        </ConfirmDialog>
      )}

      {confirmMarkAbsentOpen && (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          icon={UserX}
          eyebrow="CHỐT VẮNG THI (0.00Đ)"
          title={`Chốt vắng thi (0đ) cho ${unmarkedScheduledCount} thí sinh?`}
          message={`Hệ thống sẽ ghi nhận 0.00 điểm vắng thi cho ${unmarkedScheduledCount} thí sinh chưa vào phòng sau khi ca thi kết thúc để bạn có thể hoàn tất hậu kiểm.`}
          confirmLabel="Xác nhận chốt vắng thi"
          cancelLabel="Hủy"
          pending={isMarkingAbsent}
          onConfirm={() => void executeMarkAbsentTickets()}
          onCancel={() => {
            if (!isMarkingAbsent) setConfirmMarkAbsentOpen(false)
          }}
        />
      )}
      <TicketCheckInPhotoDialog
        key={photoTarget?.ticketId ?? 'audit-photo-closed'}
        open={Boolean(photoTarget)}
        target={photoTarget}
        onClose={() => setPhotoTarget(null)}
      />
    </div>
  )
}

export { AuditEvidencePage as AuditPortalPage }
