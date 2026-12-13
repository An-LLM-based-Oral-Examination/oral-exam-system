import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  BadgeCheck,
  Ban,
  BookOpen,
  Bot,
  Camera,
  CheckCheck,
  FileSearch,
  FileText,
  Filter,
  Fingerprint,
  Gauge,
  LoaderCircle,
  LockKeyhole,
  MessageSquareMore,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  UserRoundCheck,
  UsersRound,
  UserX,
  Download,
} from 'lucide-react'
import { WaveformPlayer, type WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { HighlightedTranscript } from '@/components/audio/HighlightedTranscript'
import {
  buildRubricMarkerLookup,
  formatTimelineTime,
  normalizeCriterionId,
  resolveTranscriptHighlightTone,
  scrollElementIntoViewNearest,
} from '@/lib/evidenceTimeline'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { StatusToast } from '@/components/common/toast'
import { QuestionImage } from '@/components/question/QuestionImage'
import { ScoreOverrideForm } from '@/components/rubric/ScoreOverrideForm'
import { officialExamService } from '@/services/officialExam.service'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import type {
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
  ExamShift,
  ExamTicketStatus,
} from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { formatSectionHeading } from '@/lib/examPaperAuthoring'
import {
  countWords,
  getArchetypeMeta,
  getGradingModeMeta,
  resolveSubItemMaxPointsFromGroup,
} from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { EmptyState } from '@/components/common/EmptyState'
import {
  TicketCheckInPhotoDialog,
  type TicketCheckInPhotoTarget,
} from '@/components/official-exams/TicketCheckInPhotoDialog'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import {
  formatAbsentReason,
  formatSuspensionReason,
  isAbsentOverrideReason,
  isSuspendedOverrideReason,
} from '@/components/examination-officer/eoFormatters'

type AuditFilter = 'attention' | 'ai-graded' | 'suspended' | 'absent' | 'all'

const UNGRADED_LOCK_BLOCK_STATUSES = new Set(['SCHEDULED', 'IN_PROGRESS', 'SUBMITTED'])

const STATUS_META: Record<ExamTicketStatus, { label: string; className: string }> = {
  SCHEDULED: { label: 'Đã xếp lịch', className: 'bg-[#f0f3f7] text-[#1E3A5F]' },
  IN_PROGRESS: { label: 'Đang thi', className: 'bg-[#4988C4]/16 text-[#1C4D8D]' },
  SUBMITTED: { label: 'Đã nộp', className: 'bg-[#4988C4]/16 text-[#1C4D8D]' },
  AI_GRADED: { label: 'AI đã chấm', className: 'bg-[#4988C4]/16 text-[#6256c6]' },
  AUDITED: { label: 'Đã hậu kiểm', className: 'bg-[#eaf9f4] text-[#17745b]' },
  PUBLISHED: { label: 'Đã công bố', className: 'bg-[#eaf9f4] text-[#17745b]' },
  LOCKED: { label: 'Đã khóa điểm', className: 'bg-[#fff0f1] text-[#a93d48]' },
}

function isKioskAutoLocked(candidate: Pick<AuditEvidenceItem, 'status' | 'isLocked' | 'overrideReason'>) {
  return (
    candidate.status.toUpperCase() === 'LOCKED' &&
    !candidate.isLocked &&
    !isSuspendedOverrideReason(candidate.overrideReason)
  )
}

function isShiftEndedForAudit(shift: ExamShift | null): boolean {
  if (!shift) return false
  const normalized = shift.status.trim().toLowerCase()
  if (normalized === 'scheduled' || normalized === 'cancelled') {
    return false
  }
  if (
    normalized === 'completed' ||
    normalized === 'closed' ||
    normalized === 'published' ||
    normalized === 'finalized'
  ) {
    return true
  }
  const endMs = Date.parse(shift.endTime)
  return Number.isFinite(endMs) && endMs <= Date.now()
}

function isSuspendedCandidate(candidate: Pick<AuditEvidenceItem, 'overrideReason'>): boolean {
  return isSuspendedOverrideReason(candidate.overrideReason)
}

function isAbsentCandidate(
  candidate: Pick<AuditEvidenceItem, 'status' | 'overrideReason'>,
  shiftEnded: boolean,
): boolean {
  if (isSuspendedCandidate(candidate)) return false
  if (isAbsentOverrideReason(candidate.overrideReason)) return true
  return shiftEnded && candidate.status.toUpperCase() === 'SCHEDULED'
}

function getShiftAuditPriority(shift: ExamShift): number {
  const normalized = shift.status.toLowerCase()
  if ((normalized === 'completed' || normalized === 'closed') && !shift.isGradesPublished) {
    return 0
  }
  if (normalized === 'in_progress' || normalized === 'active') {
    return 1
  }
  if (
    ((normalized === 'completed' || normalized === 'closed') && Boolean(shift.isGradesPublished)) ||
    normalized === 'published' ||
    normalized === 'finalized'
  ) {
    return 2
  }
  if (normalized === 'scheduled') {
    return 3
  }
  return 4
}

function getShiftStatusBadgeMeta(shift: ExamShift): { label: string; className: string } {
  const priority = getShiftAuditPriority(shift)
  if (priority === 0) {
    return {
      label: 'Chờ hậu kiểm',
      className: 'border-[#efdbaf] bg-[#fff8e8] text-[#925812]',
    }
  }
  if (priority === 1) {
    return {
      label: 'Đang diễn ra',
      className: 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]',
    }
  }
  if (priority === 2) {
    return {
      label: 'Đã công bố',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (priority === 3) {
    return {
      label: 'Đã lên lịch',
      className: 'border-[#CBD8E6] bg-[#F4F7FA] text-[#1E3A5F]',
    }
  }
  return {
    label: getShiftStatusLabel(shift.status),
    className: 'border-[#CBD8E6] bg-[#F4F7FA] text-[#1E3A5F]',
  }
}

function getShiftStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'scheduled':
      return 'Đã lên lịch'
    case 'in_progress':
    case 'active':
      return 'Đang diễn ra'
    case 'completed':
    case 'closed':
      return 'Đã kết thúc'
    case 'published':
    case 'finalized':
      return 'Đã công bố'
    default:
      return status
  }
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không hoàn tất được yêu cầu hậu kiểm. Vui lòng thử lại.')
}

function getTicketDisplayedScore(candidate: AuditEvidenceItem) {
  return (
    candidate.ticketTotalFinalScore ??
    candidate.ticketTotalAiScore ??
    candidate.finalScore ??
    candidate.aiScore
  )
}

function getSubDisplayedScore(sub: AuditMainSubmissionItem) {
  return sub.finalScore ?? sub.aiScore
}

function submissionNeedsAttention(sub: AuditMainSubmissionItem) {
  const score = getSubDisplayedScore(sub)
  return (
    sub.isSuspicious ||
    (sub.confidenceScore !== null && sub.confidenceScore < 0.7) ||
    (score !== null && score < 5.0)
  )
}

function needsLecturerAttention(candidate: AuditEvidenceItem) {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) {
    return false
  }
  const effectiveScore = getTicketDisplayedScore(candidate)
  const anySubAttention = candidate.mainSubmissions?.some(submissionNeedsAttention) ?? false
  return (
    candidate.isSuspicious ||
    anySubAttention ||
    (candidate.confidenceScore !== null && candidate.confidenceScore < 0.7) ||
    (effectiveScore !== null && effectiveScore < 5.0)
  )
}

function hasCompleteScore(candidate: AuditEvidenceItem) {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) {
    return true
  }
  if (candidate.mainSubmissions && candidate.mainSubmissions.length > 0) {
    return candidate.mainSubmissions.every(
      (sub) => sub.finalScore !== null || sub.aiScore !== null,
    )
  }
  return candidate.finalScore !== null || candidate.aiScore !== null
}

function isPendingEvaluation(candidate: AuditEvidenceItem) {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) {
    return false
  }
  const isReviewed =
    candidate.isLocked ||
    candidate.status === 'AUDITED' ||
    candidate.status === 'PUBLISHED'
  if (candidate.mainSubmissions && candidate.mainSubmissions.length > 0) {
    return (
      !hasCompleteScore(candidate) ||
      (!isReviewed && candidate.mainSubmissions.every((sub) => sub.confidenceScore === null))
    )
  }
  return !hasCompleteScore(candidate) || (candidate.confidenceScore === null && !isReviewed)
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

function formatConfidence(value: number | null) {
  if (value === null) return 'Chưa có'
  return `${Math.round(value * 100)}%`
}

function getEvidenceItemKey(candidate: AuditEvidenceItem): string {
  if (candidate.mainSubmissions && candidate.mainSubmissions.length > 0) {
    return candidate.ticketId
  }
  return `${candidate.ticketId}:${candidate.submissionId ?? ''}`
}

function filterFollowUpsForSubmission(
  allFollowUps: AuditFollowUpEvidenceItem[],
  activeSub: AuditMainSubmissionItem | null,
  mainCount: number,
): AuditFollowUpEvidenceItem[] {
  if (allFollowUps.length === 0) return []
  if (!activeSub || mainCount <= 1) return allFollowUps
  const hasAnyLinkage = allFollowUps.some((fu) => Boolean(fu.parentSubmissionId || fu.examQuestionId))
  if (!hasAnyLinkage) return allFollowUps
  return allFollowUps.filter(
    (fu) =>
      (fu.parentSubmissionId && fu.parentSubmissionId === activeSub.submissionId) ||
      (!fu.parentSubmissionId && fu.examQuestionId && fu.examQuestionId === activeSub.examQuestionId),
  )
}

function formatSubmissionTabLabel(sub: AuditMainSubmissionItem, fallbackIndex = 0): string {
  const base = `Câu ${sub.orderIndex || fallbackIndex + 1}`
  return sub.questionItemOrderIndex != null ? `${base} · Ý ${sub.questionItemOrderIndex}` : base
}

function isTextWritingSubmission(
  sub: AuditMainSubmissionItem | null,
  fallbackAudioUrl?: string | null,
): boolean {
  if (!sub) return false
  return (
    sub.archetypeCode === 'TEXT_WRITING' ||
    sub.gradingMode === 'TEXT_RUBRIC' ||
    (Boolean(sub.writtenAnswerText?.trim()) && !sub.audioR2Url && !fallbackAudioUrl)
  )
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

export function AuditEvidencePage() {
  const { user } = useAuth()
  const normalizedRole = canonicalRole(user?.role)
  // Instructor / DepartmentHead evidence audit & ticket lock; EO publishes via /examination-officer/grades.
  const canAudit = normalizedRole === 'Instructor' || normalizedRole === 'DepartmentHead'
  const [searchParams, setSearchParams] = useSearchParams()
  const routeShiftId = searchParams.get('shiftId') ?? ''
  const [availableShifts, setAvailableShifts] = useState<ExamShift[]>([])
  const [isLoadingShifts, setIsLoadingShifts] = useState(false)
  const [draftShiftState, setDraftShiftState] = useState<{
    baseRouteShiftId: string
    value: string
  }>({ baseRouteShiftId: routeShiftId, value: routeShiftId })
  const effectiveShiftInput =
    draftShiftState.baseRouteShiftId === routeShiftId ? draftShiftState.value : routeShiftId
  const [evidence, setEvidence] = useState<AuditEvidenceItem[]>([])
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
  const [timelineSelection, setTimelineSelection] = useState<{
    scopeKey: string
    markerIndex: number | null
    nonce?: number
  }>({ scopeKey: '', markerIndex: null })
  const [waveformSeekState, setWaveformSeekState] = useState<
    (WaveformSeekRequest & { scopeKey: string }) | null
  >(null)
  const waveformContainerRef = useRef<HTMLDivElement>(null)
  const rubricTableRef = useRef<HTMLDivElement>(null)
  const pendingScrollTargetRef = useRef<'waveform' | 'criterion' | null>(null)
  const seekNonceRef = useRef(0)
  const overridePendingRef = useRef(false)
  const lockPendingRef = useRef(false)
  const finalizePendingRef = useRef(false)
  const markAbsentPendingRef = useRef(false)
  const [isExporting, setIsExporting] = useState<'excel' | 'pdf' | null>(null)
  const [shiftInputError, setShiftInputError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const lastLoadedShiftIdRef = useRef('')
  const availableShiftsRef = useRef<ExamShift[]>([])

  useEffect(() => {
    availableShiftsRef.current = availableShifts
  }, [availableShifts])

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
  }, [normalizedRole, user?.id])

  useEffect(() => {
    if (routeShiftId || isLoadingShifts || sortedShifts.length === 0) return
    const firstShift = sortedShifts[0]
    const timer = window.setTimeout(() => {
      setDraftShiftState({ baseRouteShiftId: firstShift.id, value: firstShift.id })
      setSearchParams({ shiftId: firstShift.id }, { replace: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [isLoadingShifts, routeShiftId, setSearchParams, sortedShifts])

  useEffect(() => {
    if (!routeShiftId) return

    let isActive = true
    const loadEvidence = async () => {
      setIsLoading(true)
      setError('')
      setNotice('')
      try {
        const result = await officialExamService.getAuditEvidence(routeShiftId)
        if (!isActive) return
        const sorted = [...result].sort((left, right) => {
          const getPriority = (candidate: AuditEvidenceItem) =>
            needsLecturerAttention(candidate) ? 0 : isPendingEvaluation(candidate) ? 1 : 2
          return getPriority(left) - getPriority(right) || left.seatNumber - right.seatNumber
        })
        setEvidence(sorted)
        const isShiftChanged = lastLoadedShiftIdRef.current !== routeShiftId
        lastLoadedShiftIdRef.current = routeShiftId
        if (sorted.length > 0) {
          const matchedShift =
            availableShiftsRef.current.find((item) => item.id === routeShiftId) ?? null
          const loadedShiftEnded = isShiftEndedForAudit(matchedShift)
          const nextAttentionCount = sorted.filter((c) =>
            isAttentionGroupCandidate(c, loadedShiftEnded),
          ).length
          const nextAiGradedCount = sorted.filter((c) =>
            isAiGradedGroupCandidate(c, loadedShiftEnded),
          ).length
          const fallbackTab: AuditFilter = nextAiGradedCount > 0 ? 'ai-graded' : 'all'
          if (isShiftChanged) {
            setFilter(nextAttentionCount > 0 ? 'attention' : fallbackTab)
          } else {
            setFilter((current) =>
              current === 'attention' && nextAttentionCount === 0 ? fallbackTab : current,
            )
          }
        }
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
  }, [routeShiftId, reloadKey])

  const activeShift = useMemo(
    () => sortedShifts.find((shift) => shift.id === routeShiftId) ?? null,
    [routeShiftId, sortedShifts],
  )
  const shiftEnded = useMemo(() => isShiftEndedForAudit(activeShift), [activeShift])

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
  const alreadyPublished =
    evidence.length > 0 &&
    evidence.some((candidate) => candidate.status.toUpperCase() === 'PUBLISHED')

  const finalizeStats = useMemo(() => {
    let aiKeptCount = 0
    let manualAuditedCount = 0
    let markedAbsentCount = 0
    let suspendedTicketCount = 0
    let pendingAiCount = 0
    let kioskAutoLockedCount = 0

    for (const candidate of evidence) {
      const statusUpper = candidate.status.toUpperCase()
      if (isSuspendedCandidate(candidate)) {
        suspendedTicketCount += 1
        continue
      }
      if (isAbsentOverrideReason(candidate.overrideReason)) {
        markedAbsentCount += 1
        continue
      }
      if (isKioskAutoLocked(candidate)) {
        kioskAutoLockedCount += 1
        continue
      }
      if (UNGRADED_LOCK_BLOCK_STATUSES.has(statusUpper) || !hasCompleteScore(candidate)) {
        pendingAiCount += 1
        continue
      }
      if (statusUpper === 'AUDITED' || statusUpper === 'PUBLISHED') {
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
    }
  }, [evidence])

  const finalizeBlockedReason = useMemo(() => {
    if (alreadyPublished) return 'Ca thi đã được Phòng Khảo thí công bố điểm.'
    if (activeShift && !shiftEnded) return 'Ca thi chưa kết thúc nên chưa thể chốt điểm toàn ca.'
    if (unlockedCount === 0) return 'Toàn bộ thí sinh trong ca đã được chốt điểm.'
    if (unmarkedScheduledCount > 0) {
      return `Còn ${unmarkedScheduledCount} thí sinh vắng thi chưa chốt 0đ — bấm "Chốt vắng thi (0đ)" trước khi chốt toàn ca.`
    }
    if (finalizeStats.kioskAutoLockedCount > 0) {
      return `Còn ${finalizeStats.kioskAutoLockedCount} vé bị Kiosk tự khóa chờ Phòng Khảo thí xử lý.`
    }
    if (finalizeStats.pendingAiCount > 0) {
      return `Còn ${finalizeStats.pendingAiCount} bài thi đang chờ hoàn tất chấm AI.`
    }
    return ''
  }, [
    activeShift,
    alreadyPublished,
    finalizeStats.kioskAutoLockedCount,
    finalizeStats.pendingAiCount,
    shiftEnded,
    unlockedCount,
    unmarkedScheduledCount,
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
    canAudit &&
      routeShiftId &&
      !alreadyPublished &&
      unmarkedScheduledCount > 0 &&
      typeof officialExamService.markAbsentTickets === 'function',
  )

  const filteredEvidence = useMemo(() => {
    if (filter === 'attention') {
      return evidence.filter((candidate) => isAttentionGroupCandidate(candidate, shiftEnded))
    }
    if (filter === 'ai-graded') {
      return evidence.filter((candidate) => isAiGradedGroupCandidate(candidate, shiftEnded))
    }
    if (filter === 'suspended') {
      return evidence.filter(isSuspendedCandidate)
    }
    if (filter === 'absent') {
      return evidence.filter((candidate) => isAbsentCandidate(candidate, shiftEnded))
    }
    return evidence
  }, [evidence, filter, shiftEnded])

  const visibleSelectedTicketId = filteredEvidence.some(
    (candidate) => getEvidenceItemKey(candidate) === selectedTicketId,
  )
    ? selectedTicketId
    : filteredEvidence[0]
      ? getEvidenceItemKey(filteredEvidence[0])
      : ''
  const activeCandidate =
    evidence.find((candidate) => getEvidenceItemKey(candidate) === visibleSelectedTicketId) ?? null

  const mainSubmissions = activeCandidate?.mainSubmissions ?? []
  const activeSub: AuditMainSubmissionItem | null =
    mainSubmissions.length > 0
      ? (mainSubmissions.find((sub) => sub.submissionId === selectedSubmissionId) ??
        mainSubmissions[0])
      : null

  const activeSubmissionId = activeSub
    ? activeSub.submissionId
    : (activeCandidate?.submissionId ?? null)
  const activeAiScore = activeSub ? activeSub.aiScore : (activeCandidate?.aiScore ?? null)
  const activeFinalScore = activeSub ? activeSub.finalScore : (activeCandidate?.finalScore ?? null)
  const activeDisplayedScore = activeFinalScore ?? activeAiScore
  const activeConfidence = activeSub
    ? activeSub.confidenceScore
    : (activeCandidate?.confidenceScore ?? null)
  const activeSuspiciousReason = activeSub
    ? (activeSub.suspiciousReason ?? activeCandidate?.suspiciousReason ?? null)
    : (activeCandidate?.suspiciousReason ?? null)
  const activeAudioUrl = activeSub ? activeSub.audioR2Url : (activeCandidate?.audioR2Url ?? null)
  const activeAudioHash = activeSub
    ? activeSub.audioHashSha256
    : (activeCandidate?.audioHashSha256 ?? null)
  const activeTranscript = activeSub
    ? activeSub.transcriptWhisper
    : (activeCandidate?.transcriptWhisper ?? null)
  const activeCotTrace = activeSub ? activeSub.cotTrace : (activeCandidate?.cotTrace ?? null)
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
  const activeWrittenAnswerText = activeSub?.writtenAnswerText ?? null
  const activeIsTextWriting = isTextWritingSubmission(activeSub, activeAudioUrl)
  const activeSubLabel = activeSub
    ? formatSubmissionTabLabel(activeSub, Math.max(0, mainSubmissions.indexOf(activeSub)))
    : null
  const activeMaxPoints = activeSub
    ? resolveSubItemMaxPointsFromGroup(activeSub, mainSubmissions)
    : (activeCandidate?.maxPoints ?? null)
  const activeWeightedAi = activeSub
    ? activeSub.weightedAiScore
    : (activeCandidate?.weightedAiScore ?? null)
  const activeWeightedFinal = activeSub
    ? activeSub.weightedFinalScore
    : (activeCandidate?.weightedFinalScore ?? null)
  const activeQuestionTitle = activeSub
    ? activeSub.questionTitle
    : (activeCandidate?.questionTitle ?? null)
  const activeQuestionContent = activeSub
    ? activeSub.questionContent
    : (activeCandidate?.questionContent ?? null)
  const activeQuestionImageUrl = activeSub
    ? activeSub.questionImageUrl
    : (activeCandidate?.questionImageUrl ?? null)
  const activeQuestionImageDescription = activeSub
    ? activeSub.questionImageDescription
    : (activeCandidate?.questionImageDescription ?? null)
  const activeCriterionDetails = activeSub
    ? (activeSub.criterionDetails ?? [])
    : (activeCandidate?.criterionDetails ?? [])
  const activeTimelineMarkers = activeSub
    ? (activeSub.timelineMarkers ?? [])
    : (activeCandidate?.timelineMarkers ?? [])
  const activeTimelineScopeKey = `${activeCandidate?.ticketId ?? ''}:${activeSubmissionId ?? ''}:${activeSub?.questionItemId ?? ''}`
  const selectedMarkerIndex =
    timelineSelection.scopeKey === activeTimelineScopeKey ? timelineSelection.markerIndex : null
  const selectedTimelineMarker =
    selectedMarkerIndex !== null ? (activeTimelineMarkers[selectedMarkerIndex] ?? null) : null
  const activeWaveformSeekRequest: WaveformSeekRequest | null =
    waveformSeekState?.scopeKey === activeTimelineScopeKey
      ? {
          timeSec: waveformSeekState.timeSec,
          nonce: waveformSeekState.nonce,
          autoPlay: waveformSeekState.autoPlay,
        }
      : null
  const activeTranscriptHighlightTone = resolveTranscriptHighlightTone(selectedTimelineMarker)
  const rubricMarkerIndexByCriterion = buildRubricMarkerLookup(activeTimelineMarkers)

  const jumpToTimelineMarker = (markerIndex: number) => {
    const marker = activeTimelineMarkers[markerIndex]
    if (!marker) return
    pendingScrollTargetRef.current = 'waveform'
    setTimelineSelection((prev) => ({
      scopeKey: activeTimelineScopeKey,
      markerIndex,
      nonce: (prev.nonce ?? 0) + 1,
    }))
    setWaveformSeekState({
      scopeKey: activeTimelineScopeKey,
      timeSec: marker.startSec,
      nonce: ++seekNonceRef.current,
      autoPlay: true,
    })
  }

  useEffect(() => {
    const target = pendingScrollTargetRef.current
    if (!target) return
    pendingScrollTargetRef.current = null
    if (target === 'waveform') {
      scrollElementIntoViewNearest(waveformContainerRef.current)
      return
    }
    if (target === 'criterion') {
      const activeRow = rubricTableRef.current?.querySelector('tr[data-active-criterion="true"]')
      scrollElementIntoViewNearest(activeRow)
    }
  }, [activeTimelineScopeKey, selectedMarkerIndex, timelineSelection.nonce, waveformSeekState?.nonce])

  const handleWaveformSeekHandled = (handledNonce: number) => {
    setWaveformSeekState((prev) => (prev?.nonce === handledNonce ? null : prev))
  }

  const activeFollowUps = activeCandidate
    ? filterFollowUpsForSubmission(
        activeCandidate.followUpItems ?? [],
        activeSub,
        mainSubmissions.length,
      )
    : []

  const ticketTotalFinal = activeCandidate
    ? (activeCandidate.ticketTotalFinalScore ??
      (mainSubmissions.length > 0 ? activeCandidate.finalScore : null))
    : null
  const ticketTotalAi = activeCandidate
    ? (activeCandidate.ticketTotalAiScore ??
      (mainSubmissions.length > 0 ? activeCandidate.aiScore : null))
    : null
  const ticketTotalDisplayed = ticketTotalFinal ?? ticketTotalAi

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
  const canLockActiveTicket = Boolean(
    activeCandidate &&
      !activeCandidate.isLocked &&
      !activeIsKioskAutoLocked &&
      !activeIncompleteForLock,
  )
  const lockBlockedReason = !activeCandidate
    ? ''
    : activeCandidate.isLocked
      ? 'Vé thi đã được khóa điểm một chiều.'
      : activeIsKioskAutoLocked
        ? 'Vé đang bị Kiosk tự khóa (chờ xử lý vi phạm), chưa thể khóa điểm một chiều.'
        : activeIncompleteForLock
          ? 'Vé thi chưa hoàn tất chấm điểm cho toàn bộ câu hỏi, chưa thể khóa điểm.'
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
    if (!activeCandidate || !canAudit || overridePendingRef.current) return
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
      setNotice('Đã lưu điểm hậu kiểm và lý do giải trình.')
      setReloadKey((key) => key + 1)
    } catch (overrideError) {
      setError(getErrorMessage(overrideError))
    } finally {
      overridePendingRef.current = false
      setIsSavingOverride(false)
    }
  }

  const lockTicket = async () => {
    if (!activeCandidate || !canLockActiveTicket || !canAudit || lockPendingRef.current) return
    lockPendingRef.current = true
    setIsLocking(true)
    setError('')
    setNotice('')
    try {
      await officialExamService.lockTicket(activeCandidate.ticketId)
      setConfirmLockOpen(false)
      setNotice('Đã khóa điểm chính thức của thí sinh.')
      setReloadKey((key) => key + 1)
    } catch (lockError) {
      setConfirmLockOpen(false)
      setError(getErrorMessage(lockError))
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
      setConfirmFinalizeOpen(false)
      setNotice(
        result.message || 'Đã chốt điểm toàn ca — Phòng Khảo thí có thể công bố điểm.',
      )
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

  const exportShift = async (kind: 'excel' | 'pdf') => {
    if (!routeShiftId) return
    setIsExporting(kind)
    setError('')
    try {
      const file =
        kind === 'excel'
          ? await officialExamService.exportShiftExcel(routeShiftId)
          : await officialExamService.exportShiftPdf(routeShiftId)
      const blob = file instanceof Blob ? file : file.blob
      const downloadName =
        !(file instanceof Blob) && file.fileName?.trim()
          ? file.fileName.trim()
          : `official-exam-${routeShiftId}.${kind === 'excel' ? 'xlsx' : 'pdf'}`
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = downloadName
      anchor.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (exportError) {
      setError(getErrorMessage(exportError))
    } finally {
      setIsExporting(null)
    }
  }

  const progress =
    evidence.length === 0 ? 0 : Math.round((completedScoreCount / evidence.length) * 100)

  return (
    <div className={ds.page}>
      <section className={ds.section}>
        <SectionHeader
          icon={Fingerprint}
          title="Chọn ca thi hậu kiểm"
          hint="Chọn ca thi được phân công làm Giám khảo để đối chiếu bằng chứng và chấm hậu kiểm."
        />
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
                        setWaveformSeekState(null)
                        setTimelineSelection({ scopeKey: '', markerIndex: null })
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
                      setWaveformSeekState(null)
                      setTimelineSelection({ scopeKey: '', markerIndex: null })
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
            {routeShiftId && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  className={ds.outlineButton}
                  disabled={Boolean(isExporting) || !alreadyPublished}
                  title={
                    !alreadyPublished
                      ? 'Chỉ xuất bảng điểm sau khi Khảo thí công bố điểm ca thi.'
                      : undefined
                  }
                  onClick={() => void exportShift('excel')}
                >
                  <Download className="size-3.5" />
                  {isExporting === 'excel' ? 'Đang xuất...' : 'Xuất Excel'}
                </button>
                <button
                  type="button"
                  className={ds.outlineButton}
                  disabled={Boolean(isExporting) || !alreadyPublished}
                  title={
                    !alreadyPublished
                      ? 'Chỉ xuất bảng điểm sau khi Khảo thí công bố điểm ca thi.'
                      : undefined
                  }
                  onClick={() => void exportShift('pdf')}
                >
                  <Download className="size-3.5" />
                  {isExporting === 'pdf' ? 'Đang xuất...' : 'Xuất PDF'}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      <StatusToast
        notice={notice}
        error={error}
        onDismiss={() => {
          setError('')
          setNotice('')
        }}
      />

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
      ) : isLoading ? (
        <section className="flex min-h-[430px] flex-col items-center justify-center rounded-2xl border border-[#9EB7D2] bg-[#F8FBFD]">
          <LoaderCircle className="size-8 animate-spin text-[#1C4D8D] motion-reduce:animate-none" />
          <p className="mt-3 text-sm font-semibold text-[#1E3A5F]">
            Đang tải bằng chứng hậu kiểm của ca thi...
          </p>
        </section>
      ) : evidence.length === 0 && error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm font-semibold text-[#a43c47]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className={ds.outlineButton}
          >
            <RefreshCw className="size-4" /> Thử lại
          </button>
        </div>
      ) : evidence.length === 0 ? (
        <EmptyState
          className="min-h-[430px] justify-center"
          icon={UsersRound}
          title="Ca thi chưa có bài nộp"
          description="Chưa có dữ liệu thí sinh để giảng viên hậu kiểm."
        />
      ) : evidence.length > 0 ? (
        <>
          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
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
          </section>

          <section className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_9px_30px_rgba(31,61,105,0.05)]">
            <div className="flex flex-col gap-4 border-b border-[#9EB7D2] p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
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
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#4988C4]/16">
                  <div
                    className="h-full rounded-full bg-[linear-gradient(90deg,#4988C4,#49c9db)] transition-[width] duration-500"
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
                      {unlockedCount > 0 ? (
                        <button
                          type="button"
                          disabled={Boolean(finalizeBlockedReason) || isFinalizingShift}
                          title={finalizeBlockedReason || undefined}
                          onClick={() => setConfirmFinalizeOpen(true)}
                          className={cn(ds.primaryButton, 'h-9 px-3.5 text-xs')}
                        >
                          <CheckCheck className="size-4" />
                          {isFinalizingShift ? 'Đang chốt điểm...' : 'Chốt điểm toàn ca'}
                        </button>
                      ) : (
                        <span className={ds.successChip}>
                          <CheckCheck className="size-3.5" /> Đã chốt điểm toàn ca
                        </span>
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => setReloadKey((key) => key + 1)}
                  className="flex size-10 items-center justify-center rounded-xl border border-[#7290B0] text-[#1E3A5F] transition hover:border-[#1C4D8D] hover:bg-[#4988C4]/18 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
                  aria-label="Tải lại bằng chứng"
                >
                  <RefreshCw className="size-4" />
                </button>
              </div>
            </div>

            <div className="grid min-h-[680px] lg:grid-cols-[330px_minmax(0,1fr)]">
              <aside className="border-b border-[#9EB7D2] bg-white lg:border-r lg:border-b-0">
                <div className="border-b border-[#9EB7D2] p-3">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#1E3A5F]">
                    <Filter className="size-3.5" />
                    Phân nhóm hậu kiểm
                  </div>
                  <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-[#4988C4]/16 p-1 lg:grid-cols-1">
                    {[
                      {
                        value: 'attention' as const,
                        label: 'Cần chấm / Nghi ngờ',
                        count: attentionCount,
                      },
                      {
                        value: 'ai-graded' as const,
                        label: 'AI đã chấm',
                        count: aiGradedCount,
                      },
                      {
                        value: 'suspended' as const,
                        label: 'Bị đình chỉ',
                        count: suspendedCount,
                      },
                      {
                        value: 'absent' as const,
                        label: 'Vắng thi',
                        count: absentCount,
                      },
                      { value: 'all' as const, label: 'Tất cả', count: evidence.length },
                    ].map((item) => (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          setFilter(item.value)
                          setWaveformSeekState(null)
                          setTimelineSelection({ scopeKey: '', markerIndex: null })
                        }}
                        className={cn(
                          'flex min-h-9 items-center justify-between gap-2 rounded-lg px-2.5 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-[#1C4D8D]',
                          filter === item.value
                            ? 'bg-white text-[#0F2854] shadow-sm'
                            : 'text-[#1E3A5F] hover:text-[#0F2854]',
                        )}
                      >
                        <span className="truncate">{item.label}</span>
                        <span className="rounded-full bg-[#f1f4f8] px-1.5 py-0.5 font-mono text-xs">
                          {item.count}
                        </span>
                      </button>
                    ))}
                  </div>
                  {filter === 'ai-graded' && aiGradedCount > 0 ? (
                    <div className="mt-2.5 rounded-xl border border-[#b7e4cf] bg-[#effaf6] p-2.5 text-[11px] leading-relaxed font-semibold text-[#146c54]">
                      AI đã chấm ổn định — Giám khảo có thể rà nhanh hoặc giữ nguyên điểm AI và bấm
                      Chốt điểm toàn ca.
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

                <div className="max-h-[560px] space-y-1.5 overflow-y-auto p-2 lg:max-h-[620px]">
                  {filteredEvidence.length === 0 ? (
                    <EmptyState
                      compact
                      icon={BadgeCheck}
                      title="Không có bài trong nhóm này"
                      description="Chọn nhóm khác để xem bài làm."
                    />
                  ) : (
                    filteredEvidence.map((candidate) => {
                      const itemKey = getEvidenceItemKey(candidate)
                      const active = itemKey === visibleSelectedTicketId
                      const suspended = isSuspendedCandidate(candidate)
                      const absent = isAbsentCandidate(candidate, shiftEnded)
                      const attention = !suspended && !absent && needsLecturerAttention(candidate)
                      const pending = !suspended && !absent && isPendingEvaluation(candidate)
                      const score = getTicketDisplayedScore(candidate)
                      const subCount = candidate.mainSubmissions?.length ?? 0
                      return (
                        <button
                          key={itemKey}
                          type="button"
                          onClick={() => {
                            setSelectedTicketId(itemKey)
                            setSelectedSubmissionId(candidate.mainSubmissions?.[0]?.submissionId ?? '')
                            setWaveformSeekState(null)
                            setTimelineSelection({ scopeKey: '', markerIndex: null })
                          }}
                          className={cn(
                            'w-full rounded-xl border p-3 text-left transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D]',
                            active
                              ? 'border-[#7290B0] bg-white shadow-[0_7px_20px_rgba(69,75,155,0.09)]'
                              : 'border-transparent hover:border-[#7290B0] hover:bg-white',
                          )}
                        >
                          <div className="flex items-start gap-3">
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
                                    Vắng thi · 0.00đ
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
                                {attention && (
                                  <span className="rounded-full border border-[#f3c2c8] bg-[#fff0f1] px-2 py-1 text-xs font-bold text-[#a93d48]">
                                    Cần xem kỹ
                                  </span>
                                )}
                                {pending && (
                                  <span className="rounded-full border border-[#f3ddb0] bg-[#fff6e5] px-2 py-1 text-xs font-bold text-[#8d6118]">
                                    Chờ phân loại
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-right">
                              <span className="block font-mono text-sm font-black text-[#1C4D8D]">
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
              </aside>

              <div className="min-w-0 bg-[#4988C4]/16 p-3 sm:p-4 lg:p-5">
                {activeCandidate ? (
                  <div className="space-y-4">
                    <section className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_8px_26px_rgba(31,61,105,0.045)]">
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
                          <StatusBadge
                            status={activeCandidate.status}
                            isLocked={activeCandidate.isLocked}
                          />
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
                                  className={cn(ds.outlineButton, 'h-8 px-2.5 text-xs')}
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
                                Thí sinh đã vào phòng thi nhưng không ghi nhận câu trả lời nào trong
                                suốt ca thi (khác với Vắng thi).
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
                                Sinh viên vắng thi (0.00đ) — không cần chấm
                              </p>
                              <p className="mt-0.5 font-medium">
                                {isAbsentOverrideReason(activeCandidate.overrideReason)
                                  ? formatAbsentReason(activeCandidate.overrideReason)
                                  : 'Vé thi chưa vào phòng sau khi ca thi kết thúc. Hãy bấm Chốt vắng thi (0đ) trước khi chốt điểm toàn ca.'}
                              </p>
                            </div>
                          </div>
                        </div>
                      )}

                      {mainSubmissions.length > 1 && (
                        <div className="mt-3 border-t border-[#E2ECF5] pt-3">
                          <p className="mb-2 text-xs font-bold text-[#1E3A5F]">
                            Chọn câu hỏi trong vé thi ({mainSubmissions.length} câu)
                          </p>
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
                                    setWaveformSeekState(null)
                                    setTimelineSelection({ scopeKey: '', markerIndex: null })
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
                              activeConfidence !== null && activeConfidence < 0.7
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

                      {(activeSubNeedsAttention || ticketNeedsAttention) && (
                        <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#efc8cc] bg-[#fff5f6] p-3 text-xs leading-relaxed text-[#953943]">
                          <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                          {activeSubNeedsAttention
                            ? activeSuspiciousReason ||
                              (activeDisplayedScore !== null && activeDisplayedScore < 5.0
                                ? 'Bài thi có điểm dưới mức đạt (< 5.0); giảng viên bắt buộc hậu kiểm bằng chứng trước khi công bố.'
                                : 'Bài nộp bị đánh dấu cần can thiệp; giảng viên phải đối chiếu toàn bộ bằng chứng.')
                            : 'Vé thi có câu hỏi khác bị đánh dấu cần can thiệp; hãy rà soát các câu có chấm đỏ phía trên trước khi khóa điểm.'}
                        </div>
                      )}
                      {isPendingEvaluation(activeCandidate) && !ticketNeedsAttention && (
                        <div className="mt-3 flex items-start gap-2 rounded-xl border border-[#ead9ae] bg-[#fff9ec] p-3 text-xs leading-relaxed text-[#805a20]">
                          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                          Bài nộp chưa có đủ điểm hoặc thông tin phân loại độ tin cậy. Vui lòng chờ
                          tiến trình AI hoàn tất trước khi hậu kiểm.
                        </div>
                      )}
                    </section>

                    {(activeQuestionTitle ||
                      activeQuestionContent ||
                      activeQuestionImageUrl ||
                      activeSub?.questionItemPrompt) && (
                      <section className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_8px_26px_rgba(31,61,105,0.045)] sm:p-5">
                        <div className="flex items-center gap-2">
                          <BookOpen className="size-4 text-[#1C4D8D]" />
                          <h3 className="text-sm font-bold text-[#0F2854]">
                            {activeSubLabel
                              ? `Nội dung ${activeSubLabel}`
                              : 'Nội dung câu hỏi'}
                          </h3>
                        </div>
                        {activeQuestionTitle && (
                          <p className="mt-2 text-sm font-bold text-[#0F2854]">
                            {activeQuestionTitle}
                          </p>
                        )}
                        {activeQuestionContent && (
                          <p className="mt-1.5 text-xs leading-[1.7] whitespace-pre-wrap text-[#1E3A5F]">
                            {activeQuestionContent}
                          </p>
                        )}
                        {activeQuestionImageUrl && (
                          <QuestionImage
                            imageUrl={activeQuestionImageUrl}
                            imageAlt={activeQuestionImageDescription}
                            className="mt-3"
                          />
                        )}
                        {(activeSub?.questionItemId || activeSub?.questionItemPrompt) && (
                          <div className="mt-3 space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3 text-xs text-[#1E3A5F]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <strong className="text-[#0F2854]">
                                Câu hỏi con #{activeSub.questionItemOrderIndex ?? 1}
                              </strong>
                              {typeof activeSub.questionItemWeight === 'number' && (
                                <span className={ds.infoChip}>
                                  Điểm nội bộ: {activeSub.questionItemWeight}
                                </span>
                              )}
                            </div>
                            {activeSub.questionItemPrompt && (
                              <p className="whitespace-pre-wrap leading-relaxed font-semibold text-[#0F2854]">
                                {activeSub.questionItemPrompt}
                              </p>
                            )}
                            {activeSub.questionItemExpectedAnswer && (
                              <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                                <p className="text-[11px] font-bold text-[#14765e] uppercase">
                                  Đáp án chuẩn
                                </p>
                                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#0F2854]">
                                  {activeSub.questionItemExpectedAnswer}
                                </p>
                              </div>
                            )}
                            {activeSub.questionItemScoringNotes && (
                              <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                                <p className="text-[11px] font-bold text-[#1C4D8D] uppercase">
                                  Tiêu chí / điểm bán phần
                                </p>
                                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#1E3A5F]">
                                  {activeSub.questionItemScoringNotes}
                                </p>
                              </div>
                            )}
                          </div>
                        )}
                      </section>
                    )}

                    {!activeIsTextWriting && (
                      <div ref={waveformContainerRef}>
                        <WaveformPlayer
                          key={`waveform-${activeCandidate.ticketId}:${activeSubmissionId ?? ''}:${activeSub?.questionItemId ?? ''}`}
                          audioUrl={activeAudioUrl}
                          hashSha256={activeAudioHash}
                          studentCode={activeCandidate.studentCode}
                          seatNumber={activeCandidate.seatNumber}
                          ticketId={activeCandidate.ticketId}
                          submissionId={activeSubmissionId}
                          timelineMarkers={activeTimelineMarkers}
                          selectedMarkerIndex={selectedMarkerIndex}
                          seekRequest={activeWaveformSeekRequest}
                          enableKeyboardShortcuts={
                            !confirmLockOpen &&
                            !confirmFinalizeOpen &&
                            !confirmMarkAbsentOpen &&
                            !photoTarget
                          }
                          onMarkerSelect={(_, idx) => {
                            pendingScrollTargetRef.current = 'criterion'
                            setTimelineSelection((prev) => ({
                              scopeKey: activeTimelineScopeKey,
                              markerIndex: idx,
                              nonce: (prev.nonce ?? 0) + 1,
                            }))
                          }}
                          onSeekHandled={handleWaveformSeekHandled}
                        />
                      </div>
                    )}

                    <div className="grid gap-4 xl:grid-cols-2">
                      {activeIsTextWriting ? (
                        <section className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_8px_26px_rgba(31,61,105,0.045)] sm:p-5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <FileText className="size-4 text-[#14765e]" />
                              <h3 className="text-sm font-bold text-[#0F2854]">
                                Bài viết của thí sinh
                              </h3>
                            </div>
                            <span className={ds.successChip}>
                              {countWords(activeWrittenAnswerText ?? '')} từ
                            </span>
                          </div>
                          <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-[#9EB7D2] bg-[#F8FBFD] p-3">
                            <p className="text-xs leading-[1.7] whitespace-pre-wrap text-[#0F2854]">
                              {activeWrittenAnswerText?.trim() ||
                                'Thí sinh chưa nhập nội dung bài viết.'}
                            </p>
                          </div>
                        </section>
                      ) : (
                        <section className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_8px_26px_rgba(31,61,105,0.045)] sm:p-5">
                          <div className="flex items-center gap-2">
                            <FileSearch className="size-4 text-[#1C4D8D]" />
                            <h3 className="text-sm font-bold text-[#0F2854]">
                              Nội dung chuyển từ giọng nói
                            </h3>
                          </div>
                          <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-[#9EB7D2] bg-white p-3">
                            <HighlightedTranscript
                              transcript={activeTranscript}
                              emptyMessage="Chưa có nội dung chuyển từ giọng nói để giảng viên đối chiếu."
                              highlightQuote={selectedTimelineMarker?.quote ?? null}
                              highlightLabel={selectedTimelineMarker?.label ?? null}
                              highlightTone={activeTranscriptHighlightTone}
                              onHighlightClick={
                                selectedMarkerIndex !== null
                                  ? () => jumpToTimelineMarker(selectedMarkerIndex)
                                  : undefined
                              }
                            />
                          </div>
                        </section>
                      )}

                      <section className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_8px_26px_rgba(31,61,105,0.045)] sm:p-5">
                        <div className="flex items-center gap-2">
                          <Sparkles className="size-4 text-[#1C4D8D]" />
                          <h3 className="text-sm font-bold text-[#0F2854]">
                            Phân tích AI theo tiêu chí
                          </h3>
                        </div>
                        <div className="mt-3 max-h-72 overflow-y-auto rounded-xl border border-[#9EB7D2] bg-white p-3">
                          <p className="text-xs leading-[1.7] whitespace-pre-wrap text-[#1E3A5F]">
                            {activeCotTrace || 'Chưa có phân tích chấm điểm của AI để hiển thị.'}
                          </p>
                        </div>
                        {activeCriterionDetails.length > 0 && (
                          <div
                            ref={rubricTableRef}
                            className="mt-3 overflow-x-auto rounded-xl border border-[#CBD8E6]"
                          >
                            <table className="w-full text-left text-xs">
                              <thead className="bg-[#F4FBFD] text-[#1E3A5F]">
                                <tr>
                                  <th className="px-3 py-2 font-bold">Tiêu chí</th>
                                  <th className="px-2 py-2 text-right font-bold">AI</th>
                                  <th className="px-2 py-2 text-right font-bold">Tối đa</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#E2ECF5]">
                                {activeCriterionDetails.map((criterion) => {
                                  const matchedIdx =
                                    rubricMarkerIndexByCriterion.byId.get(
                                      normalizeCriterionId(criterion.criterionId),
                                    ) ??
                                    rubricMarkerIndexByCriterion.byName.get(
                                      criterion.criterionName.trim().toLowerCase(),
                                    )
                                  const matchedMarker =
                                    matchedIdx !== undefined
                                      ? activeTimelineMarkers[matchedIdx]
                                      : undefined
                                  const isSelectedCriterion =
                                    matchedIdx !== undefined && selectedMarkerIndex === matchedIdx
                                  return (
                                    <tr
                                      key={criterion.criterionId}
                                      data-active-criterion={isSelectedCriterion ? 'true' : undefined}
                                      className={cn(
                                        'transition-colors motion-reduce:transition-none',
                                        isSelectedCriterion ? 'bg-[#eefaf5]' : 'bg-white',
                                      )}
                                    >
                                      <td className="px-3 py-2 text-[#0F2854]">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="font-semibold">
                                            {criterion.criterionName}
                                          </span>
                                          {matchedMarker && matchedIdx !== undefined && !activeIsTextWriting ? (
                                            <button
                                              type="button"
                                              onClick={() => jumpToTimelineMarker(matchedIdx)}
                                              aria-pressed={isSelectedCriterion}
                                              className={cn(
                                                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold transition focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#14765e] motion-reduce:transition-none',
                                                isSelectedCriterion
                                                  ? 'border-[#14765e] bg-[#14765e] text-white'
                                                  : 'border-[#a9dfc7] bg-[#eefaf5] text-[#11644e] hover:border-[#14765e]',
                                              )}
                                            >
                                              <Play className="size-2.5 fill-current" aria-hidden="true" />
                                              <span className="font-mono tabular-nums">
                                                {formatTimelineTime(matchedMarker.startSec)}
                                              </span>
                                            </button>
                                          ) : null}
                                        </div>
                                        {criterion.comment && (
                                          <p className="mt-0.5 text-[11px] text-[#1E3A5F]">
                                            {criterion.comment}
                                          </p>
                                        )}
                                      </td>
                                      <td className="px-2 py-2 text-right font-mono font-bold text-[#1C4D8D] tabular-nums">
                                        {criterion.auditedScore !== null
                                          ? criterion.auditedScore.toFixed(2)
                                          : criterion.aiScore !== null
                                            ? criterion.aiScore.toFixed(2)
                                            : '—'}
                                      </td>
                                      <td className="px-2 py-2 text-right font-mono text-[#1E3A5F] tabular-nums">
                                        {criterion.maxScore.toFixed(2)}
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

                    {activeFollowUps.length > 0 && (
                      <section className="rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_8px_26px_rgba(31,61,105,0.045)] sm:p-5">
                        <div className="flex items-center gap-2">
                          <MessageSquareMore className="size-4 text-[#1C4D8D]" />
                          <h3 className="text-sm font-bold text-[#0F2854]">
                            Câu hỏi phụ & câu trả lời ({activeFollowUps.length})
                          </h3>
                        </div>
                        <div className="mt-3 space-y-3">
                          {activeFollowUps.map((fu) => {
                            const fuScore = fu.finalScore ?? fu.aiScore
                            return (
                              <article
                                key={fu.submissionId}
                                className="space-y-2.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-[#0F2854]">
                                    Câu hỏi phụ #{fu.followUpIndex}
                                  </span>
                                  <span className="rounded-full bg-[#E7F3FB] px-2 py-0.5 font-mono text-xs font-bold text-[#1C4D8D]">
                                    {fuScore === null ? 'Chưa chấm' : `${fuScore.toFixed(1)} / 10`}
                                  </span>
                                </div>
                                {fu.followUpPrompt && (
                                  <p className="text-xs font-semibold text-[#0F2854]">
                                    {fu.followUpPrompt}
                                  </p>
                                )}
                                <div className="grid gap-2.5 lg:grid-cols-2">
                                  <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                                    <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                                      Nội dung trả lời
                                    </p>
                                    <p className="mt-1 text-xs leading-relaxed whitespace-pre-wrap text-[#1E3A5F]">
                                      {fu.transcriptWhisper || 'Chưa có nội dung trả lời.'}
                                    </p>
                                  </div>
                                  <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                                    <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                                      Nhận xét AI
                                    </p>
                                    <p className="mt-1 text-xs leading-relaxed whitespace-pre-wrap text-[#1E3A5F]">
                                      {fu.cotTrace || 'Chưa có phân tích AI.'}
                                    </p>
                                  </div>
                                </div>
                                {fu.audioR2Url && (
                                  <WaveformPlayer
                                    key={`waveform-followup-${fu.submissionId}`}
                                    audioUrl={fu.audioR2Url}
                                    hashSha256={fu.audioHashSha256}
                                    studentCode={activeCandidate.studentCode}
                                    seatNumber={activeCandidate.seatNumber}
                                    ticketId={activeCandidate.ticketId}
                                    submissionId={fu.submissionId}
                                    timelineMarkers={fu.timelineMarkers}
                                  />
                                )}
                              </article>
                            )
                          })}
                        </div>
                      </section>
                    )}

                    {canAudit && (activeCandidate.overrideReason || activeCandidate.auditedByName) && (
                      <div className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-3 text-xs text-[#1E3A5F]">
                        <span className="font-bold text-[#0F2854]">
                          Hậu kiểm gần nhất
                          {activeCandidate.auditedByName
                            ? ` (${activeCandidate.auditedByName})`
                            : ''}
                          :
                        </span>{' '}
                        {activeCandidate.overrideReason || 'Đã xác nhận điểm hậu kiểm.'}
                      </div>
                    )}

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
                      ) : (
                        <ScoreOverrideForm
                          key={`override-${activeCandidate.ticketId}:${activeSubmissionId ?? ''}:${activeDisplayedScore ?? 'none'}:${reloadKey}`}
                          initialScore={activeDisplayedScore}
                          maxPoints={activeMaxPoints}
                          sectionLabel={
                            activeSectionTitle
                              ? formatSectionHeading(activeSectionOrderIndex, activeSectionTitle)
                              : null
                          }
                          questionTypeName={activeQuestionTypeName}
                          isLocked={activeCandidate.isLocked}
                          persistenceAvailable
                          isSaving={isSavingOverride}
                          onSaveOverride={saveOverride}
                        />
                      ))}
                    {canAudit && (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#9EB7D2] bg-white p-4">
                        <p className="text-xs font-medium text-[#1E3A5F]">
                          {lockBlockedReason ||
                            'Khóa điểm một chiều sau khi đã đối chiếu đầy đủ bằng chứng cho thí sinh này.'}
                        </p>
                        <button
                          type="button"
                          disabled={!canLockActiveTicket || isLocking}
                          title={lockBlockedReason || undefined}
                          onClick={() => setConfirmLockOpen(true)}
                          className={cn(ds.primaryButton, 'bg-[#b8404b] hover:bg-[#953943]')}
                        >
                          <LockKeyhole className="size-4" />
                          {isLocking ? 'Đang khóa...' : 'Khóa điểm vé thi'}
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
            </div>
          </section>
        </>
      ) : null}

      {confirmLockOpen && activeCandidate && (
        <ConfirmDialog
          variant="calm"
          tone="danger"
          icon={LockKeyhole}
          eyebrow="KHÓA ĐIỂM MỘT CHIỀU (ONE-WAY LOCK)"
          title="Xác nhận khóa điểm vé thi?"
          message={`Khóa điểm chính thức cho thí sinh ${activeCandidate.studentCode}${activeCandidate.fullName ? ` (${activeCandidate.fullName})` : ''}. Sau khi khóa, điểm không thể sửa trực tiếp mà chỉ mở ngoại lệ qua quy trình Phúc khảo 5 bước.`}
          confirmLabel="Xác nhận khóa điểm"
          cancelLabel="Kiểm tra lại"
          pending={isLocking}
          onConfirm={() => void lockTicket()}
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
          eyebrow="CHỐT ĐIỂM TOÀN CA · BÀN GIAO KHẢO THÍ"
          title="Xác nhận chốt điểm toàn bộ ca thi?"
          message={`Tổng ${evidence.length} thí sinh gồm: ${finalizeStats.aiKeptCount} bài giữ điểm AI, ${finalizeStats.manualAuditedCount} bài đã hậu kiểm/chỉnh tay, ${finalizeStats.markedAbsentCount} bài Vắng thi (0đ), ${finalizeStats.suspendedTicketCount} bài Đình chỉ (0đ). Sau khi chốt điểm toàn ca, các bài chưa khóa sẽ được khóa điểm để Phòng Khảo thí công bố điểm chính thức.`}
          confirmLabel="Xác nhận chốt điểm toàn ca"
          cancelLabel="Kiểm tra lại"
          pending={isFinalizingShift}
          onConfirm={() => void executeFinalizeShiftGrading()}
          onCancel={() => {
            if (!isFinalizingShift) setConfirmFinalizeOpen(false)
          }}
        />
      )}

      {confirmMarkAbsentOpen && (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          icon={UserX}
          eyebrow="CHỐT VẮNG THI (0.00Đ)"
          title={`Chốt vắng thi (0đ) cho ${unmarkedScheduledCount} thí sinh?`}
          message={`Hệ thống sẽ ghi nhận 0.00 điểm vắng thi cho ${unmarkedScheduledCount} thí sinh chưa vào phòng sau khi ca thi kết thúc để bạn có thể chốt điểm toàn ca.`}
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
