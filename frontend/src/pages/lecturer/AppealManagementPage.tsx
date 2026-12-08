import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInRouterContext, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  CheckCircle2,
  ClipboardCheck,
  FileAudio2,
  FileText,
  Gavel,
  LoaderCircle,
  MessageSquareQuote,
  RefreshCw,
  Search,
  Sparkles,
  UserRoundCog,
} from 'lucide-react'
import { appealsService } from '@/services/appeals.service'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import type {
  Appeal,
  AppealAllocationProposal,
  LecturerAllocationSummary,
} from '@/types/appeal.types'
import type {
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
} from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { StatusTabs } from '@/components/common/StatusTabs'
import { WaveformPlayer, type WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { HighlightedTranscript } from '@/components/audio/HighlightedTranscript'
import {
  resolveTranscriptHighlightTone,
  scrollElementIntoViewNearest,
} from '@/lib/evidenceTimeline'
import { QuestionImage } from '@/components/question/QuestionImage'
import { AppealRegradeEvidenceDrawer } from '@/components/appeals/AppealRegradeEvidenceDrawer'
import { toast } from '@/components/common/toastStore'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { ds } from '@/design/system'
import { appealManagementRoles } from '@/lib/task09Permissions'
import { formatSectionHeading } from '@/lib/examPaperAuthoring'
import {
  countWords,
  getArchetypeMeta,
  getGradingModeMeta,
  resolveSubItemMaxPointsFromGroup,
} from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'

const MAX_APPEALS_PER_LECTURER = 24

type AppealFilterValue =
  | 'ACTION_REQUIRED'
  | ''
  | 'SUBMITTED_TO_EXAM_OFFICE'
  | 'ASSIGNED_TO_LECTURER'
  | 'REGRADED_BY_LECTURER'
  | 'APPROVED'
  | 'REJECTED'

const APPEAL_STATUS_OPTIONS = [
  { value: '', label: 'Tất cả trạng thái' },
  { value: 'SUBMITTED_TO_EXAM_OFFICE', label: 'Chờ Khảo thí phân công' },
  { value: 'ASSIGNED_TO_LECTURER', label: 'Đã giao GV chấm lại' },
  { value: 'REGRADED_BY_LECTURER', label: 'GV đã chấm lại — chờ duyệt' },
  { value: 'APPROVED', label: 'Đã chấp thuận' },
  { value: 'REJECTED', label: 'Đã từ chối' },
] as const

function isAppealActionRequired(
  appeal: Appeal,
  canManageAppeals: boolean,
  isInstructor: boolean,
  currentUserId?: string,
): boolean {
  const normalized = appeal.status.toUpperCase()
  if (canManageAppeals) {
    return normalized === 'REGRADED_BY_LECTURER' || normalized === 'SUBMITTED_TO_EXAM_OFFICE'
  }
  if (isInstructor) {
    return (
      normalized === 'ASSIGNED_TO_LECTURER' &&
      (!currentUserId || !appeal.assignedTo || appeal.assignedTo === currentUserId)
    )
  }
  return false
}

function matchesAppealFilter(
  appeal: Appeal,
  filterValue: AppealFilterValue,
  canManageAppeals: boolean,
  isInstructor: boolean,
  currentUserId?: string,
): boolean {
  if (!filterValue) return true
  if (filterValue === 'ACTION_REQUIRED') {
    return isAppealActionRequired(appeal, canManageAppeals, isInstructor, currentUserId)
  }
  return appeal.status.toUpperCase() === filterValue
}

function sortActionableAppeals(items: Appeal[], canManageAppeals: boolean): Appeal[] {
  if (!canManageAppeals) return items
  return [...items].sort((left, right) => {
    const rank = (status: string) =>
      status.toUpperCase() === 'REGRADED_BY_LECTURER'
        ? 0
        : status.toUpperCase() === 'SUBMITTED_TO_EXAM_OFFICE'
          ? 1
          : 2
    return rank(left.status) - rank(right.status)
  })
}

function getAppealStatusLabel(status: string): string {
  switch (status.toUpperCase()) {
    case 'SUBMITTED_TO_EXAM_OFFICE':
      return 'Chờ Khảo thí phân công'
    case 'ASSIGNED_TO_LECTURER':
      return 'Đã giao GV chấm lại'
    case 'REGRADED_BY_LECTURER':
      return 'GV đã chấm lại — chờ duyệt'
    case 'APPROVED':
      return 'Đã chấp thuận'
    case 'REJECTED':
      return 'Đã từ chối'
    case 'CANCELLED':
      return 'Đã hủy'
    default:
      return status
  }
}

const APPEAL_STEPS = [
  { key: 'SUBMITTED_TO_EXAM_OFFICE', label: '1. SV nộp đơn' },
  { key: 'NOTIFIED', label: '2. Báo KT & TBM' },
  { key: 'ASSIGNED_TO_LECTURER', label: '3. Phân công GV' },
  { key: 'REGRADED_BY_LECTURER', label: '4. GV chấm lại' },
  { key: 'DECIDED', label: '5. Khảo thí chốt' },
] as const

function getAppealStepIndex(status: string): number {
  switch (status.toUpperCase()) {
    case 'SUBMITTED_TO_EXAM_OFFICE':
      return 1
    case 'ASSIGNED_TO_LECTURER':
      return 2
    case 'REGRADED_BY_LECTURER':
      return 3
    case 'APPROVED':
    case 'REJECTED':
      return 4
    default:
      return 0
  }
}

function getStatusChipClass(status: string): string {
  const normalized = status.toUpperCase()
  if (normalized === 'APPROVED') return ds.successChip
  if (normalized === 'REJECTED' || normalized === 'CANCELLED') return ds.dangerChip
  return ds.infoChip
}

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không thể hoàn tất yêu cầu phúc khảo. Vui lòng thử lại.')
}

function getLecturerQuotaInfo(summary: LecturerAllocationSummary, overrideDelta = 0) {
  const existingActive = Math.max(0, summary.existingActiveCount ?? 0)
  const proposedCount = Math.max(0, (summary.assignedCount ?? 0) + overrideDelta)
  const totalLoad = existingActive + proposedCount
  const remainingBeforeBatch =
    typeof summary.remainingQuota === 'number'
      ? Math.max(0, summary.remainingQuota)
      : Math.max(0, MAX_APPEALS_PER_LECTURER - existingActive)
  const remainingAfterBatch = Math.max(0, remainingBeforeBatch - proposedCount)
  const isAtExistingCap = remainingBeforeBatch <= 0 || existingActive >= MAX_APPEALS_PER_LECTURER
  const isFullWithBatch = totalLoad >= MAX_APPEALS_PER_LECTURER || remainingAfterBatch <= 0
  const exceedsQuota = totalLoad > MAX_APPEALS_PER_LECTURER
  return {
    existingActive,
    proposedCount,
    totalLoad,
    remainingBeforeBatch,
    remainingAfterBatch,
    isAtExistingCap,
    isFullWithBatch,
    exceedsQuota,
  }
}

function buildLecturerPoolFromProposal(
  sourceProposal: AppealAllocationProposal | null,
  eligibleLecturerIds?: string[],
): LecturerAllocationSummary[] {
  if (!sourceProposal) return []
  const map = new Map<string, LecturerAllocationSummary>()
  for (const summary of sourceProposal.lecturerSummaries ?? []) {
    map.set(summary.lecturerId, summary)
  }
  for (const item of sourceProposal.items ?? []) {
    if (item.proposedLecturerId && !map.has(item.proposedLecturerId)) {
      map.set(item.proposedLecturerId, {
        lecturerId: item.proposedLecturerId,
        lecturerName: item.proposedLecturerName || 'Giảng viên',
        email: '',
        assignedCount: 0,
      })
    }
  }
  const list = Array.from(map.values())
  if (Array.isArray(eligibleLecturerIds)) {
    const allowed = new Set(eligibleLecturerIds)
    return list.filter((item) => allowed.has(item.lecturerId))
  }
  return list
}

function filterFollowUpsForSubmission(
  allFollowUps: AuditFollowUpEvidenceItem[],
  activeSub: AuditMainSubmissionItem | null,
  mainCount: number,
): AuditFollowUpEvidenceItem[] {
  if (allFollowUps.length === 0) return []
  if (!activeSub || mainCount <= 1) return allFollowUps
  const hasLinkage = allFollowUps.some((fu) => Boolean(fu.parentSubmissionId || fu.examQuestionId))
  if (!hasLinkage) return allFollowUps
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

interface AppealManagementContentProps {
  routeAppealId?: string
  onNavigateToAppeal?: (appealId: string) => void
}

function AppealManagementPageContent({
  routeAppealId,
  onNavigateToAppeal,
}: AppealManagementContentProps) {
  const { user } = useAuth()
  const currentUserId = user?.id
  const normalizedRole = canonicalRole(user?.role)
  const canView = Boolean(normalizedRole && appealManagementRoles.includes(normalizedRole))
  const canManageAppeals = normalizedRole === 'ExaminationOfficer'
  const isInstructor = normalizedRole === 'Instructor'

  const [appeals, setAppeals] = useState<Appeal[]>([])
  const [selected, setSelected] = useState<Appeal | null>(null)
  const selectedRef = useRef<Appeal | null>(null)
  const [statusFilter, setStatusFilter] = useState<AppealFilterValue>('ACTION_REQUIRED')
  const statusFilterRef = useRef<AppealFilterValue>('ACTION_REQUIRED')
  const hasManualFilterRef = useRef(false)
  const [searchQuery, setSearchQuery] = useState('')

  const [lecturerId, setLecturerId] = useState('')
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED')
  const [score, setScore] = useState('')
  const [notes, setNotes] = useState('')

  const [proposal, setProposal] = useState<AppealAllocationProposal | null>(null)
  const [sessionProposal, setSessionProposal] = useState<{
    sessionId: string
    data: AppealAllocationProposal
  } | null>(null)
  const [proposalRefreshTick, setProposalRefreshTick] = useState(0)
  const [showProposalPanel, setShowProposalPanel] = useState(false)
  const [proposalOverrides, setProposalOverrides] = useState<Record<string, string>>({})

  const [evidence, setEvidence] = useState<AuditEvidenceItem | null>(null)
  const [selectedSubmissionId, setSelectedSubmissionId] = useState('')
  const [evidenceLoading, setEvidenceLoading] = useState(false)
  const [evidenceError, setEvidenceError] = useState('')
  const [timelineSelection, setTimelineSelection] = useState<{
    scopeKey: string
    markerIndex: number | null
    nonce?: number
  }>({ scopeKey: '', markerIndex: null })
  const [waveformSeekState, setWaveformSeekState] = useState<
    (WaveformSeekRequest & { scopeKey: string }) | null
  >(null)
  const inlineWaveformContainerRef = useRef<HTMLDivElement>(null)
  const pendingInlineScrollRef = useRef(false)
  const inlineSeekNonceRef = useRef(0)

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const actionPendingRef = useRef(false)
  const [scoreError, setScoreError] = useState('')
  const [notesError, setNotesError] = useState('')
  const [lecturerIdError, setLecturerIdError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [confirmDecisionOpen, setConfirmDecisionOpen] = useState(false)
  const [confirmBatchAssignOpen, setConfirmBatchAssignOpen] = useState(false)
  const [evidenceDrawerOpen, setEvidenceDrawerOpen] = useState(false)
  const loadEpochRef = useRef(0)

  const canAssignAppeal = canManageAppeals && selected?.status === 'SUBMITTED_TO_EXAM_OFFICE'
  const canDecideAppeal = canManageAppeals && selected?.status === 'REGRADED_BY_LECTURER'
  const canRegradeAppeal =
    isInstructor &&
    selected?.assignedTo === user?.id &&
    selected?.status === 'ASSIGNED_TO_LECTURER'

  const resetFieldErrors = useCallback(() => {
    setScoreError('')
    setNotesError('')
    setLecturerIdError('')
  }, [])

  const applySelectedAppeal = useCallback(
    (appeal: Appeal | null, syncUrl: boolean) => {
      selectedRef.current = appeal
      setSelected(appeal)
      setEvidence(null)
      setEvidenceError('')
      setSelectedSubmissionId(appeal?.submissionId ?? '')
      setWaveformSeekState(null)
      setTimelineSelection({ scopeKey: '', markerIndex: null })
      setLecturerId('')
      setScore(
        canManageAppeals
          ? (appeal?.proposedScore?.toString() ?? '')
          : (appeal?.proposedScore?.toString() ?? appeal?.originalScore?.toString() ?? ''),
      )
      const isDecisionStage = canManageAppeals && appeal?.status === 'REGRADED_BY_LECTURER'
      setNotes(isDecisionStage ? (appeal?.decisionNotes ?? '') : (appeal?.reviewNotes ?? ''))
      setDecision(appeal?.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED')
      resetFieldErrors()
      if (appeal && syncUrl) {
        onNavigateToAppeal?.(appeal.id)
      }
    },
    [canManageAppeals, onNavigateToAppeal, resetFieldErrors],
  )

  const validateReviewFields = (scoreRequired: boolean) => {
    let nextScoreError = ''
    const scoreText = score.trim()
    if (!scoreText) {
      if (scoreRequired) nextScoreError = 'Vui lòng nhập điểm.'
    } else {
      const value = Number(scoreText)
      if (!Number.isFinite(value) || value < 0 || value > 10) {
        nextScoreError = 'Điểm phải nằm trong khoảng 0 – 10.'
      }
    }
    const nextNotesError = notes.trim().length < 10 ? 'Ghi chú cần ít nhất 10 ký tự.' : ''
    setScoreError(nextScoreError)
    setNotesError(nextNotesError)
    return !nextScoreError && !nextNotesError
  }

  const loadProposalSilently = useCallback(async () => {
    if (!canManageAppeals || typeof appealsService.getAllocationProposal !== 'function') return
    try {
      const result = await appealsService.getAllocationProposal()
      setProposal(result)
    } catch {
      // Không chặn trang chính nếu danh mục phân bổ chưa sẵn sàng.
    }
  }, [canManageAppeals])

  const loadAppeals = useCallback(async () => {
    if (!canView) return
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    try {
      const result = await appealsService.list({})
      if (epoch !== loadEpochRef.current) return
      const list = Array.isArray(result) ? result : []

      let matchedRouteAppeal: Appeal | null = null
      if (routeAppealId) {
        matchedRouteAppeal = list.find((item) => item.id === routeAppealId) ?? null
        if (!matchedRouteAppeal && typeof appealsService.getById === 'function') {
          try {
            matchedRouteAppeal = await appealsService.getById(routeAppealId)
          } catch {
            matchedRouteAppeal = null
          }
          if (epoch !== loadEpochRef.current) return
        }
      }

      const mergedList =
        matchedRouteAppeal && !list.some((item) => item.id === matchedRouteAppeal.id)
          ? [matchedRouteAppeal, ...list]
          : list

      setAppeals(mergedList)

      const actionableCount = mergedList.filter((item) =>
        isAppealActionRequired(item, canManageAppeals, isInstructor, currentUserId),
      ).length
      let effectiveFilter = statusFilterRef.current
      if (
        matchedRouteAppeal &&
        effectiveFilter === 'ACTION_REQUIRED' &&
        !isAppealActionRequired(matchedRouteAppeal, canManageAppeals, isInstructor, currentUserId)
      ) {
        effectiveFilter = ''
        statusFilterRef.current = ''
        setStatusFilter('')
      } else if (
        !hasManualFilterRef.current &&
        effectiveFilter === 'ACTION_REQUIRED' &&
        actionableCount === 0 &&
        mergedList.length > 0
      ) {
        effectiveFilter = ''
        statusFilterRef.current = ''
        setStatusFilter('')
      }

      const visibleMatches = mergedList.filter((item) =>
        matchesAppealFilter(item, effectiveFilter, canManageAppeals, isInstructor, currentUserId),
      )
      const prioritizedVisible =
        effectiveFilter === 'ACTION_REQUIRED'
          ? sortActionableAppeals(visibleMatches, canManageAppeals)
          : visibleMatches

      const previousSelected = selectedRef.current
      const previousSelectedId = previousSelected?.id ?? null
      const nextSelected =
        matchedRouteAppeal ??
        (previousSelectedId
          ? (prioritizedVisible.find((item) => item.id === previousSelectedId) ??
            prioritizedVisible[0] ??
            null)
          : (prioritizedVisible[0] ?? null))

      if ((nextSelected?.id ?? null) !== previousSelectedId) {
        applySelectedAppeal(nextSelected, false)
      } else {
        selectedRef.current = nextSelected
        setSelected(nextSelected)
        if (nextSelected) {
          const statusChanged = nextSelected.status !== previousSelected?.status
          const proposedScoreChanged =
            (nextSelected.proposedScore ?? null) !== (previousSelected?.proposedScore ?? null)
          const isReadOnlyDecider = canManageAppeals && nextSelected.status === 'REGRADED_BY_LECTURER'
          if (statusChanged || proposedScoreChanged || isReadOnlyDecider) {
            setScore(
              canManageAppeals
                ? (nextSelected.proposedScore?.toString() ?? '')
                : (nextSelected.proposedScore?.toString() ??
                  nextSelected.originalScore?.toString() ??
                  ''),
            )
            setScoreError('')
          }
          if (statusChanged) {
            const isDecisionStage =
              canManageAppeals && nextSelected.status === 'REGRADED_BY_LECTURER'
            setNotes(
              isDecisionStage ? (nextSelected.decisionNotes ?? '') : (nextSelected.reviewNotes ?? ''),
            )
            setDecision(nextSelected.decision === 'REJECTED' ? 'REJECTED' : 'APPROVED')
            setNotesError('')
          }
        }
      }
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      setError(getErrorMessage(loadError))
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [applySelectedAppeal, canManageAppeals, canView, currentUserId, isInstructor, routeAppealId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAppeals()
      void loadProposalSilently()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [loadAppeals, loadProposalSilently])

  useEffect(() => {
    if (!selected || !canView || typeof appealsService.getEvidence !== 'function') {
      const resetTimer = window.setTimeout(() => {
        setEvidence(null)
        setEvidenceError('')
        setEvidenceLoading(false)
      }, 0)
      return () => window.clearTimeout(resetTimer)
    }

    let cancelled = false
    const timer = window.setTimeout(() => {
      setEvidence(null)
      setEvidenceLoading(true)
      setEvidenceError('')
      void appealsService
        .getEvidence(selected.id)
        .then((item) => {
          if (!cancelled) setEvidence(item)
        })
        .catch((fetchError: unknown) => {
          if (!cancelled) {
            setEvidence(null)
            setEvidenceError(userMessage(fetchError, 'Chưa thể tải bằng chứng âm thanh của đơn này.'))
          }
        })
        .finally(() => {
          if (!cancelled) setEvidenceLoading(false)
        })
    }, 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [canView, selected])

  const lecturerPool = useMemo<LecturerAllocationSummary[]>(
    () => buildLecturerPoolFromProposal(proposal),
    [proposal],
  )

  useEffect(() => {
    if (
      !canManageAppeals ||
      !selected?.sessionId ||
      selected.status !== 'SUBMITTED_TO_EXAM_OFFICE' ||
      typeof appealsService.getAllocationProposal !== 'function'
    ) {
      return
    }
    let cancelled = false
    const targetSessionId = selected.sessionId
    void appealsService
      .getAllocationProposal(targetSessionId)
      .then((result) => {
        if (!cancelled) {
          setSessionProposal({ sessionId: targetSessionId, data: result })
        }
      })
      .catch(() => {
        // Giữ fallback proposal tổng nếu đề xuất theo kỳ thi chưa sẵn sàng.
      })
    return () => {
      cancelled = true
    }
  }, [canManageAppeals, proposalRefreshTick, selected?.id, selected?.sessionId, selected?.status])

  const singleAssignProposal =
    selected?.sessionId && sessionProposal?.sessionId === selected.sessionId
      ? sessionProposal.data
      : proposal

  const selectedProposalItem = useMemo(() => {
    if (!selected || !singleAssignProposal) return null
    return singleAssignProposal.items.find((item) => item.appealId === selected.id) ?? null
  }, [selected, singleAssignProposal])

  const singleLecturerPool = useMemo<LecturerAllocationSummary[]>(
    () =>
      buildLecturerPoolFromProposal(
        singleAssignProposal,
        selectedProposalItem?.eligibleLecturerIds,
      ),
    [selectedProposalItem?.eligibleLecturerIds, singleAssignProposal],
  )

  useEffect(() => {
    if (!selected || selected.status !== 'SUBMITTED_TO_EXAM_OFFICE') return
    const suggested = selectedProposalItem?.proposedLecturerId ?? ''
    const initialExaminerId = selectedProposalItem?.initialExaminerUserId ?? null
    const timer = window.setTimeout(() => {
      setLecturerId((current) => {
        if (current && current !== initialExaminerId) return current
        return suggested
      })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [selected, selectedProposalItem])

  const handleFilterChange = useCallback(
    (nextFilter: AppealFilterValue) => {
      hasManualFilterRef.current = true
      statusFilterRef.current = nextFilter
      setStatusFilter(nextFilter)
      const visible = appeals.filter((item) =>
        matchesAppealFilter(item, nextFilter, canManageAppeals, isInstructor, currentUserId),
      )
      const ordered =
        nextFilter === 'ACTION_REQUIRED' ? sortActionableAppeals(visible, canManageAppeals) : visible
      const currentSelected = selectedRef.current
      if (!currentSelected || !ordered.some((item) => item.id === currentSelected.id)) {
        applySelectedAppeal(ordered[0] ?? null, false)
      }
    },
    [appeals, applySelectedAppeal, canManageAppeals, currentUserId, isInstructor],
  )

  const appealTabOptions = useMemo(() => {
    const countOf = (filterValue: AppealFilterValue) =>
      appeals.filter((item) =>
        matchesAppealFilter(item, filterValue, canManageAppeals, isInstructor, currentUserId),
      ).length

    if (canManageAppeals) {
      return [
        {
          value: 'ACTION_REQUIRED' as const,
          label: 'Cần xử lý',
          count: countOf('ACTION_REQUIRED'),
          dotClass: 'bg-[#d99a10]',
        },
        {
          value: 'REGRADED_BY_LECTURER' as const,
          label: 'Chờ duyệt',
          count: countOf('REGRADED_BY_LECTURER'),
          dotClass: 'bg-[#1C4D8D]',
        },
        {
          value: 'SUBMITTED_TO_EXAM_OFFICE' as const,
          label: 'Chờ phân công',
          count: countOf('SUBMITTED_TO_EXAM_OFFICE'),
          dotClass: 'bg-[#d99a10]',
        },
        {
          value: 'ASSIGNED_TO_LECTURER' as const,
          label: 'Đã giao GV',
          count: countOf('ASSIGNED_TO_LECTURER'),
          dotClass: 'bg-[#4988C4]',
        },
        {
          value: '' as const,
          label: 'Tất cả',
          count: appeals.length,
          dotClass: 'bg-[#1E3A5F]',
        },
      ]
    }
    return [
      {
        value: 'ACTION_REQUIRED' as const,
        label: 'Cần xử lý',
        count: countOf('ACTION_REQUIRED'),
        dotClass: 'bg-[#d99a10]',
      },
      {
        value: 'REGRADED_BY_LECTURER' as const,
        label: 'Đã chấm lại',
        count: countOf('REGRADED_BY_LECTURER'),
        dotClass: 'bg-[#16836a]',
      },
      {
        value: '' as const,
        label: 'Tất cả',
        count: appeals.length,
        dotClass: 'bg-[#1E3A5F]',
      },
    ]
  }, [appeals, canManageAppeals, currentUserId, isInstructor])

  const filteredAppeals = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase()
    const statusMatched = appeals.filter((appeal) =>
      matchesAppealFilter(appeal, statusFilter, canManageAppeals, isInstructor, currentUserId),
    )
    const ordered =
      statusFilter === 'ACTION_REQUIRED'
        ? sortActionableAppeals(statusMatched, canManageAppeals)
        : statusMatched
    return ordered.filter((appeal) => {
      if (!normalizedSearch) return true
      return [
        appeal.studentCode,
        appeal.studentName,
        appeal.sessionTitle,
        appeal.reason,
        appeal.status,
        getAppealStatusLabel(appeal.status),
      ]
        .join(' ')
        .toLowerCase()
        .includes(normalizedSearch)
    })
  }, [appeals, canManageAppeals, currentUserId, isInstructor, searchQuery, statusFilter])

  const resolvedProposalAssignments = useMemo(() => {
    if (!proposal) return []
    return proposal.items
      .map((item) => {
        const chosenLecturerId = (proposalOverrides[item.appealId] ?? item.proposedLecturerId ?? '').trim()
        return {
          ...item,
          chosenLecturerId,
        }
      })
      .filter((item) => Boolean(item.chosenLecturerId))
  }, [proposal, proposalOverrides])

  const baselineBatchCountsByLecturer = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of proposal?.items ?? []) {
      const lecturerKey = (item.proposedLecturerId ?? '').trim()
      if (lecturerKey) {
        counts.set(lecturerKey, (counts.get(lecturerKey) ?? 0) + 1)
      }
    }
    return counts
  }, [proposal])

  const dynamicBatchCountsByLecturer = useMemo(() => {
    const counts = new Map<string, number>()
    for (const entry of resolvedProposalAssignments) {
      counts.set(entry.chosenLecturerId, (counts.get(entry.chosenLecturerId) ?? 0) + 1)
    }
    return counts
  }, [resolvedProposalAssignments])

  const getLecturerOverrideDelta = useCallback(
    (lecturerIdKey: string) =>
      (dynamicBatchCountsByLecturer.get(lecturerIdKey) ?? 0) -
      (baselineBatchCountsByLecturer.get(lecturerIdKey) ?? 0),
    [baselineBatchCountsByLecturer, dynamicBatchCountsByLecturer],
  )

  const hasDynamicQuotaExceeded = useMemo(
    () =>
      lecturerPool.some(
        (summary) =>
          getLecturerQuotaInfo(summary, getLecturerOverrideDelta(summary.lecturerId)).exceedsQuota,
      ),
    [getLecturerOverrideDelta, lecturerPool],
  )

  const runAction = async (action: () => Promise<unknown>, successMessage: string) => {
    if (actionPendingRef.current) return
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(successMessage)
      toast.success(successMessage)
      await loadAppeals()
      if (canManageAppeals) {
        setProposalRefreshTick((current) => current + 1)
        await loadProposalSilently()
      }
    } catch (actionError) {
      const message = getErrorMessage(actionError)
      setError(message)
      toast.error(message)
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const requestDecision = () => {
    if (!selected || !canDecideAppeal) return
    setLecturerIdError('')
    if (!validateReviewFields(false)) return
    setConfirmDecisionOpen(true)
  }

  const executeDecision = () => {
    if (!selected || !canDecideAppeal) return
    setConfirmDecisionOpen(false)
    void runAction(
      () =>
        appealsService.review(selected.id, {
          decision,
          proposedScore: selected.proposedScore ?? undefined,
          reviewNotes: notes.trim(),
        }),
      'Đã ghi nhận quyết định phúc khảo cuối cùng.',
    )
  }

  const assignSingleLecturer = () => {
    if (!selected || !canAssignAppeal) return
    resetFieldErrors()
    if (!lecturerId.trim()) {
      setLecturerIdError('Vui lòng chọn giảng viên chấm lại độc lập từ danh sách.')
      return
    }
    void runAction(
      async () => {
        await appealsService.assignLecturer(selected.id, { lecturerId: lecturerId.trim() })
        setLecturerId('')
      },
      'Đã phân công giảng viên chấm lại độc lập.',
    )
  }

  const submitRegrade = () => {
    if (!selected || !canRegradeAppeal) return
    setLecturerIdError('')
    if (!validateReviewFields(true)) return
    void runAction(
      () =>
        appealsService.regrade(selected.id, {
          newScore: Number(score),
          reviewNotes: notes.trim(),
        }),
      'Đã lưu biên bản và điểm chấm lại phúc khảo.',
    )
  }

  const previewAutoAllocation = async () => {
    if (!canManageAppeals || actionPendingRef.current) return
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await appealsService.getAllocationProposal()
      setProposal(result)
      setProposalOverrides({})
      setShowProposalPanel(true)
      const assignableCount = (result.items ?? []).filter((item) =>
        Boolean(item.proposedLecturerId),
      ).length
      const summary = `Đã tính đề xuất phân bổ tự động: ${assignableCount}/${result.totalAppeals ?? 0} đơn đủ điều kiện (định mức ≤ ${MAX_APPEALS_PER_LECTURER} bài/GV).`
      setNotice(summary)
    } catch (actionError) {
      const message = getErrorMessage(actionError)
      setError(message)
      toast.error(message)
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const executeBatchAssign = () => {
    if (!canManageAppeals || resolvedProposalAssignments.length === 0) return
    setConfirmBatchAssignOpen(false)
    void runAction(
      async () => {
        await appealsService.batchAssign({
          assignments: resolvedProposalAssignments.map((item) => ({
            appealId: item.appealId,
            lecturerId: item.chosenLecturerId,
          })),
        })
        setShowProposalPanel(false)
        setProposalOverrides({})
      },
      `Đã phân công đồng loạt ${resolvedProposalAssignments.length} đơn phúc khảo.`,
    )
  }

  useEffect(() => {
    if (!pendingInlineScrollRef.current) return
    pendingInlineScrollRef.current = false
    scrollElementIntoViewNearest(inlineWaveformContainerRef.current)
  }, [timelineSelection.scopeKey, timelineSelection.markerIndex, timelineSelection.nonce, waveformSeekState?.nonce])

  if (!canView) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm font-semibold text-[#a43c47]"
      >
        Chỉ Cán bộ Khảo thí và Giảng viên được phân công chấm lại mới được truy cập phúc khảo.
      </div>
    )
  }

  const currentStepIndex = selected ? getAppealStepIndex(selected.status) : -1
  const evidenceMainSubs = evidence?.mainSubmissions ?? []
  const appealedMainSub =
    selected?.submissionId && evidenceMainSubs.length > 0
      ? (evidenceMainSubs.find((sub) => sub.submissionId === selected.submissionId) ?? null)
      : null
  const appealedOrderIndex = appealedMainSub
    ? appealedMainSub.orderIndex || evidenceMainSubs.indexOf(appealedMainSub) + 1
    : null
  const appealedItemLabel =
    appealedOrderIndex != null
      ? appealedMainSub?.questionItemOrderIndex != null
        ? `Câu ${appealedOrderIndex} · Ý ${appealedMainSub.questionItemOrderIndex}`
        : `Câu ${appealedOrderIndex}`
      : null
  const appealedEffectiveMaxPoints = appealedMainSub
    ? resolveSubItemMaxPointsFromGroup(appealedMainSub, evidenceMainSubs)
    : null
  const appealScopeBadgeLabel = selected?.submissionId
    ? appealedItemLabel != null
      ? `Phúc khảo riêng ${appealedItemLabel} — thang 10`
      : 'Phúc khảo riêng 1 câu — thang 10'
    : 'Phúc khảo toàn bài — tổng điểm quy đổi 10.00'

  return (
    <div className={ds.page}>
      <PageBanner
        compact
        icon={ClipboardCheck}
        eyebrow={canManageAppeals ? 'CỔNG KHẢO THÍ · PHÚC KHẢO 5 BƯỚC' : 'GIẢNG VIÊN · CHẤM PHÚC KHẢO'}
        title={canManageAppeals ? 'Điều phối & Phê duyệt Phúc khảo' : 'Chấm lại đơn Phúc khảo được phân công'}
        description={
          canManageAppeals
            ? 'Phân công giảng viên độc lập (≤ 24 bài/GV, loại trừ Giám khảo đầu) và phê duyệt bảng điểm.'
            : 'Đối chiếu bản ghi âm, nhận xét AI và gửi biên bản chấm lại phúc khảo.'
        }
      />

      {(error || notice) && (
        <div
          role={error ? 'alert' : 'status'}
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-semibold',
            error
              ? 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]'
              : 'border-[#b7e4cf] bg-[#effaf6] text-[#176f58]',
          )}
        >
          <span>{error || notice}</span>
          {error ? (
            <button type="button" className={ds.outlineButton} onClick={() => void loadAppeals()}>
              <RefreshCw className="size-4" /> Thử lại
            </button>
          ) : null}
        </div>
      )}

      {canManageAppeals && (
        <section className={cn(ds.section, 'p-4')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#0F2854]">
                Phân bổ tự động Giảng viên chấm phúc khảo
              </h2>
              <p className="mt-0.5 text-xs text-[#1E3A5F]">
                Hệ thống tự động cân bằng tải (tối đa {MAX_APPEALS_PER_LECTURER} bài/GV) và loại
                trừ 100% Giám khảo đã chấm ca thi ban đầu của sinh viên.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void previewAutoAllocation()}
                className={ds.outlineButton}
              >
                <Sparkles className="size-4" /> Đề xuất phân bổ tự động
              </button>
              {showProposalPanel && resolvedProposalAssignments.length > 0 && (
                <button
                  type="button"
                  disabled={busy || hasDynamicQuotaExceeded}
                  onClick={() => setConfirmBatchAssignOpen(true)}
                  className={ds.primaryButton}
                >
                  <UserRoundCog className="size-4" /> Xác nhận phân công (
                  {resolvedProposalAssignments.length} đơn)
                </button>
              )}
            </div>
          </div>

          {showProposalPanel && proposal && (
            <div className="mt-4 space-y-3 rounded-xl border border-[#9EB7D2] bg-[#f8fbfd] p-4 text-xs text-[#1E3A5F]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#0F2854]">
                  Tổng đơn chờ: {proposal.totalAppeals} · Giảng viên khả dụng:{' '}
                  {proposal.totalLecturers} · Đủ điều kiện phân bổ:{' '}
                  {resolvedProposalAssignments.length}
                </p>
                {(proposal.exceedsStandardQuota || hasDynamicQuotaExceeded) && (
                  <span className={ds.dangerChip}>
                    Cảnh báo: Số đơn vượt định mức {MAX_APPEALS_PER_LECTURER} bài/GV
                  </span>
                )}
              </div>

              {lecturerPool.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {lecturerPool.map((summary) => {
                    const quota = getLecturerQuotaInfo(
                      summary,
                      getLecturerOverrideDelta(summary.lecturerId),
                    )
                    const percent = Math.min(
                      100,
                      Math.round((quota.totalLoad / MAX_APPEALS_PER_LECTURER) * 100),
                    )
                    const isFull = quota.isFullWithBatch || quota.isAtExistingCap
                    return (
                      <div
                        key={summary.lecturerId}
                        className="rounded-lg border border-[#d6e4f2] bg-white p-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-bold text-[#0F2854]">
                            {summary.lecturerName}
                          </span>
                          <span
                            className={cn(
                              'font-mono font-bold',
                              isFull ? 'text-[#a43c47]' : 'text-[#1C4D8D]',
                            )}
                          >
                            {quota.totalLoad}/{MAX_APPEALS_PER_LECTURER}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[#1E3A5F]">
                          Đang giữ {quota.existingActive}/{MAX_APPEALS_PER_LECTURER} (còn{' '}
                          {quota.remainingBeforeBatch})
                          {quota.proposedCount > 0 ? ` · Đề xuất +${quota.proposedCount}` : ''}
                        </p>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#e6eff8]">
                          <div
                            className={cn(
                              'h-full rounded-full',
                              isFull ? 'bg-[#c2415b]' : 'bg-[#1C4D8D]',
                            )}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {proposal.items.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {proposal.items.map((item) => {
                    const chosenId =
                      proposalOverrides[item.appealId] ?? item.proposedLecturerId ?? ''
                    const itemLecturers = Array.isArray(item.eligibleLecturerIds)
                      ? buildLecturerPoolFromProposal(proposal, item.eligibleLecturerIds)
                      : lecturerPool
                    return (
                      <div
                        key={item.appealId}
                        className="rounded-lg border border-[#d6e4f2] bg-white p-3"
                      >
                        <p className="font-bold text-[#1C4D8D]">
                          {item.studentCode} · {item.studentName}
                        </p>
                        <p className="mt-0.5 truncate text-[#1E3A5F]">{item.sessionTitle}</p>
                        {item.initialExaminerName && (
                          <p className="mt-1 text-[11px] text-[#1E3A5F]">
                            Loại trừ GK đầu: <strong>{item.initialExaminerName}</strong>
                          </p>
                        )}
                        <label className="mt-2 block text-[11px] font-bold text-[#1E3A5F]">
                          GV chấm lại đề xuất
                          <select
                            aria-label={`Chọn giảng viên chấm lại cho ${item.studentCode}`}
                            className={cn(ds.field, 'mt-1 h-9 text-xs')}
                            value={chosenId}
                            onChange={(event) =>
                              setProposalOverrides((current) => ({
                                ...current,
                                [item.appealId]: event.target.value,
                              }))
                            }
                          >
                            <option value="">-- Chưa phân công --</option>
                            {itemLecturers.map((summary) => {
                              const quota = getLecturerQuotaInfo(
                                summary,
                                getLecturerOverrideDelta(summary.lecturerId),
                              )
                              const isInitialExaminer =
                                Boolean(item.initialExaminerUserId) &&
                                summary.lecturerId === item.initialExaminerUserId
                              const isAtQuota =
                                summary.lecturerId !== chosenId &&
                                (quota.isAtExistingCap || quota.isFullWithBatch)
                              return (
                                <option
                                  key={summary.lecturerId}
                                  value={summary.lecturerId}
                                  disabled={isInitialExaminer || isAtQuota}
                                >
                                  {summary.lecturerName} (Đang giữ {quota.existingActive}/
                                  {MAX_APPEALS_PER_LECTURER}, còn {quota.remainingBeforeBatch} ·{' '}
                                  {quota.totalLoad}/{MAX_APPEALS_PER_LECTURER})
                                  {isInitialExaminer
                                    ? ' · Giám khảo đầu'
                                    : isAtQuota
                                      ? ' · Đủ định mức'
                                      : ''}
                                </option>
                              )
                            })}
                          </select>
                        </label>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      <section className="grid gap-4 lg:grid-cols-[minmax(300px,0.85fr)_minmax(0,1.45fr)]">
        <div className={ds.section}>
          <SectionHeader
            icon={Gavel}
            title="Danh sách đơn"
            badge={`${filteredAppeals.length} đơn`}
            hint="Quy trình phúc khảo 5 bước"
            action={
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => void loadAppeals()}
                disabled={loading}
              >
                <RefreshCw className={cn('size-4', loading && 'animate-spin')} /> Làm mới
              </button>
            }
          />
          <div className="border-b border-[#CBD8E6] bg-white px-3 pt-2.5">
            <StatusTabs
              label="Nhóm trạng thái đơn phúc khảo"
              value={statusFilter}
              options={appealTabOptions}
              onChange={(nextValue) => handleFilterChange(nextValue)}
            />
          </div>
          <div className="grid gap-2 border-b border-[#CBD8E6] bg-[#F8FBFD] p-3">
            <label className="relative block">
              <span className="sr-only">Tìm kiếm đơn phúc khảo</span>
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#1E3A5F]"
                aria-hidden="true"
              />
              <input
                type="search"
                className={cn(ds.field, 'pl-9')}
                placeholder="Tìm MSSV, họ tên, kỳ thi hoặc lý do…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
            <label className="block">
              <span className="sr-only">Lọc trạng thái đơn phúc khảo</span>
              <select
                aria-label="Lọc trạng thái đơn phúc khảo"
                className={ds.field}
                value={statusFilter === 'ACTION_REQUIRED' ? '' : statusFilter}
                onChange={(event) => handleFilterChange(event.target.value as AppealFilterValue)}
              >
                {APPEAL_STATUS_OPTIONS.map((option) => (
                  <option key={option.value || 'ALL'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 p-10 text-xs font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-7 animate-spin text-[#1C4D8D]" />
              <span>Đang tải danh sách đơn phúc khảo…</span>
            </div>
          ) : (
            <div className="max-h-[640px] space-y-2 overflow-y-auto p-3">
              {filteredAppeals.map((appeal) => (
                <button
                  key={appeal.id}
                  type="button"
                  onClick={() => applySelectedAppeal(appeal, true)}
                  className={cn(
                    'w-full rounded-xl border p-3 text-left transition',
                    selected?.id === appeal.id
                      ? 'border-[#1C4D8D] bg-[#F4FBFD]'
                      : 'border-[#7290B0] bg-white hover:border-[#1C4D8D]',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs font-bold text-[#1C4D8D]">
                      {appeal.studentCode || '—'}
                    </span>
                    <span className={getStatusChipClass(appeal.status)}>
                      {getAppealStatusLabel(appeal.status)}
                    </span>
                  </div>
                  <p className="mt-2 text-sm font-bold text-[#0F2854]">
                    {appeal.studentName || 'Sinh viên'}
                  </p>
                  <p className="mt-1 truncate text-xs text-[#1E3A5F]">
                    {appeal.sessionTitle || appeal.reason}
                  </p>
                </button>
              ))}
              {filteredAppeals.length === 0 && (
                <EmptyState
                  compact
                  icon={Gavel}
                  title="Chưa có đơn phúc khảo"
                  description="Đơn mới hoặc đơn khớp bộ lọc sẽ xuất hiện tại đây."
                />
              )}
            </div>
          )}
        </div>

        {selected ? (
          <div className="space-y-4">
            <section className={ds.section}>
              <SectionHeader
                icon={Gavel}
                title={`Chi tiết đơn #${selected.id.slice(-8)}${selected.studentCode ? ` · ${selected.studentCode}` : ''}`}
                badge={getAppealStatusLabel(selected.status)}
                hint={`${selected.studentName} · ${selected.studentCode}`}
              />
              <div className="space-y-4 p-5">
                <ol
                  aria-label="Tiến trình phúc khảo 5 bước"
                  className="flex flex-wrap gap-2"
                >
                  {APPEAL_STEPS.map((step, index) => {
                    const completed = index <= currentStepIndex
                    return (
                      <li
                        key={step.key}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs leading-snug font-bold',
                          completed
                            ? 'border-[#1C4D8D]/35 bg-[#F4FBFD] text-[#0F2854]'
                            : 'border-[#CBD8E6] bg-white text-[#1E3A5F]',
                        )}
                      >
                        <CheckCircle2
                          className={cn(
                            'size-3.5 shrink-0',
                            completed ? 'text-[#1C4D8D]' : 'text-[#7290B0]',
                          )}
                          aria-hidden="true"
                        />
                        <span>{step.label}</span>
                      </li>
                    )
                  })}
                </ol>

                <div className="rounded-xl border border-[#9EB7D2] bg-[#f8fbfd] p-4 text-sm leading-relaxed text-[#1E3A5F]">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span
                      className={
                        selected.submissionId
                          ? cn(ds.infoChip, 'border-[#e6c47a] bg-[#fff8e6] text-[#8d6118]')
                          : ds.infoChip
                      }
                    >
                      {appealScopeBadgeLabel}
                    </span>
                    {selected.submissionId && typeof appealedEffectiveMaxPoints === 'number' ? (
                      <span className={ds.successChip}>
                        Trọng số câu: {appealedEffectiveMaxPoints.toFixed(2)} đ
                      </span>
                    ) : null}
                  </div>
                  <p>
                    <strong className="text-[#0F2854]">Kỳ thi:</strong> {selected.sessionTitle || '—'}
                  </p>
                  <p className="mt-1.5">
                    <strong className="text-[#0F2854]">Lý do khiếu nại:</strong> {selected.reason}
                  </p>
                  <p className="mt-2">
                    <strong className="text-[#0F2854]">
                      {selected.submissionId ? 'Điểm gốc (thang 10 câu):' : 'Điểm gốc (tổng bài):'}
                    </strong>{' '}
                    {selected.originalScore ?? '—'} ·{' '}
                    <strong className="text-[#0F2854]">Điểm đề xuất chấm lại:</strong>{' '}
                    {selected.proposedScore ?? '—'} ·{' '}
                    <strong className="text-[#0F2854]">Trạng thái:</strong>{' '}
                    {getAppealStatusLabel(selected.status)}
                  </p>
                  {selected.assignedTo && selected.assignedToName ? (
                    <p className="mt-2">
                      <strong className="text-[#0F2854]">Giảng viên chấm lại độc lập:</strong>{' '}
                      {selected.assignedToName}
                    </p>
                  ) : null}
                  {selected.reviewNotes ? (
                    <p className="mt-2 whitespace-pre-wrap">
                      <strong className="text-[#0F2854]">Biên bản chấm lại của Giảng viên:</strong>{' '}
                      {selected.reviewNotes}
                    </p>
                  ) : null}
                  {selected.decisionNotes ? (
                    <p className="mt-2 whitespace-pre-wrap">
                      <strong className="text-[#0F2854]">Quyết định của Khảo thí:</strong>{' '}
                      {selected.decisionNotes}
                    </p>
                  ) : null}
                </div>

                <div className="rounded-xl border border-[#CBD8E6] bg-white p-4">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                      <FileAudio2 className="size-4" aria-hidden="true" />
                      Bằng chứng bài thi
                      {evidence?.followUpItems && evidence.followUpItems.length > 0 ? (
                        <span className={ds.infoChip}>
                          {evidence.followUpItems.length} câu phụ
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => setEvidenceDrawerOpen(true)}
                      className={ds.outlineButton}
                    >
                      <FileAudio2 className="size-4" /> Mở ngăn bằng chứng đầy đủ
                    </button>
                  </div>
                  {evidenceLoading ? (
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1E3A5F]">
                      <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
                      Đang tải bản ghi âm, lời nói và phân tích AI…
                    </div>
                  ) : evidence ? (
                    (() => {
                      const mainSubs: AuditMainSubmissionItem[] = evidence.mainSubmissions ?? []
                      const targetSubId = selectedSubmissionId || selected.submissionId || ''
                      const activeSub =
                        mainSubs.length > 0
                          ? (mainSubs.find((sub) => sub.submissionId === targetSubId) ??
                            mainSubs[0])
                          : null
                      const activeSubId = activeSub
                        ? activeSub.submissionId
                        : (evidence.submissionId ?? null)
                      const activeFollowUps = filterFollowUpsForSubmission(
                        evidence.followUpItems ?? [],
                        activeSub,
                        mainSubs.length,
                      )
                      const activeAudioUrl = activeSub ? activeSub.audioR2Url : evidence.audioR2Url
                      const activeAudioHash = activeSub
                        ? activeSub.audioHashSha256
                        : evidence.audioHashSha256
                      const activeTranscript = activeSub
                        ? activeSub.transcriptWhisper
                        : evidence.transcriptWhisper
                      const activeCotTrace = activeSub ? activeSub.cotTrace : evidence.cotTrace
                      const activeAi = activeSub ? activeSub.aiScore : evidence.aiScore
                      const activeFinal = activeSub ? activeSub.finalScore : evidence.finalScore
                      const activeSectionTitle = activeSub
                        ? activeSub.sectionTitle
                        : (evidence.sectionTitle ?? null)
                      const activeSectionOrder = activeSub
                        ? activeSub.sectionOrderIndex
                        : (evidence.sectionOrderIndex ?? null)
                      const activeQuestionTypeName = activeSub
                        ? activeSub.questionTypeName
                        : (evidence.questionTypeName ?? null)
                      const activeArchetype = activeSub?.archetypeCode ?? null
                      const activeGradingMode = activeSub?.gradingMode ?? null
                      const activeWrittenAnswerText = activeSub?.writtenAnswerText ?? null
                      const activeIsTextWriting = isTextWritingSubmission(activeSub, activeAudioUrl)
                      const activeSubLabel = activeSub
                        ? formatSubmissionTabLabel(activeSub, Math.max(0, mainSubs.indexOf(activeSub)))
                        : null
                      const activeMaxPoints = activeSub
                        ? resolveSubItemMaxPointsFromGroup(activeSub, mainSubs)
                        : (evidence.maxPoints ?? null)
                      const activeWeightedFinal = activeSub
                        ? activeSub.weightedFinalScore
                        : (evidence.weightedFinalScore ?? null)
                      const activeWeightedAi = activeSub
                        ? activeSub.weightedAiScore
                        : (evidence.weightedAiScore ?? null)
                      const activeQuestionTitle = activeSub
                        ? activeSub.questionTitle
                        : (evidence.questionTitle ?? null)
                      const activeQuestionContent = activeSub
                        ? activeSub.questionContent
                        : (evidence.questionContent ?? null)
                      const activeQuestionImageUrl = activeSub
                        ? activeSub.questionImageUrl
                        : (evidence.questionImageUrl ?? null)
                      const activeQuestionImageDesc = activeSub
                        ? activeSub.questionImageDescription
                        : (evidence.questionImageDescription ?? null)
                      const activeTimelineMarkers = activeSub
                        ? (activeSub.timelineMarkers ?? [])
                        : (evidence.timelineMarkers ?? [])
                      const activeTimelineScopeKey = `${selected.id}:${activeSubId ?? ''}:${activeSub?.questionItemId ?? ''}`
                      const selectedMarkerIndex =
                        timelineSelection.scopeKey === activeTimelineScopeKey
                          ? timelineSelection.markerIndex
                          : null
                      const selectedTimelineMarker =
                        selectedMarkerIndex !== null
                          ? (activeTimelineMarkers[selectedMarkerIndex] ?? null)
                          : null
                      const activeWaveformSeekRequest: WaveformSeekRequest | null =
                        waveformSeekState?.scopeKey === activeTimelineScopeKey
                          ? {
                              timeSec: waveformSeekState.timeSec,
                              nonce: waveformSeekState.nonce,
                              autoPlay: waveformSeekState.autoPlay,
                            }
                          : null
                      const activeTranscriptHighlightTone =
                        resolveTranscriptHighlightTone(selectedTimelineMarker)
                      const jumpToInlineTimelineMarker = (markerIndex: number) => {
                        const marker = activeTimelineMarkers[markerIndex]
                        if (!marker) return
                        pendingInlineScrollRef.current = true
                        setTimelineSelection((prev) => ({
                          scopeKey: activeTimelineScopeKey,
                          markerIndex,
                          nonce: (prev.nonce ?? 0) + 1,
                        }))
                        setWaveformSeekState({
                          scopeKey: activeTimelineScopeKey,
                          timeSec: marker.startSec,
                          nonce: ++inlineSeekNonceRef.current,
                          autoPlay: true,
                        })
                      }
                      const handleInlineSeekHandled = (handledNonce: number) => {
                        setWaveformSeekState((prev) => (prev?.nonce === handledNonce ? null : prev))
                      }
                      return (
                        <div className="space-y-3">
                          {mainSubs.length > 1 ? (
                            <div
                              role="tablist"
                              aria-label="Chọn câu hỏi bằng chứng phúc khảo"
                              className="flex flex-wrap gap-1.5"
                            >
                              {mainSubs.map((sub, idx) => {
                                const isActiveTab = activeSub?.submissionId === sub.submissionId
                                const isAppealedTarget =
                                  Boolean(selected.submissionId) &&
                                  sub.submissionId === selected.submissionId
                                const subScore = sub.finalScore ?? sub.aiScore
                                const subMaxPts = resolveSubItemMaxPointsFromGroup(sub, mainSubs)
                                return (
                                  <button
                                    key={sub.submissionId}
                                    type="button"
                                    role="tab"
                                    aria-selected={isActiveTab}
                                    onClick={() => {
                                      setSelectedSubmissionId(sub.submissionId)
                                      setWaveformSeekState(null)
                                      setTimelineSelection({ scopeKey: '', markerIndex: null })
                                    }}
                                    className={cn(
                                      'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition',
                                      isActiveTab
                                        ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                                        : isAppealedTarget
                                          ? 'border-[#d4a017] bg-[#fff8e6] text-[#8d6118] hover:border-[#1C4D8D]'
                                          : 'border-[#9EB7D2] bg-[#F8FBFD] text-[#0F2854] hover:border-[#1C4D8D]',
                                    )}
                                  >
                                    <span>{formatSubmissionTabLabel(sub, idx)}</span>
                                    {isAppealedTarget ? (
                                      <span
                                        className={cn(
                                          'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold',
                                          isActiveTab
                                            ? 'bg-[#fff4df] text-[#8d6118]'
                                            : 'bg-[#fde9b8] text-[#7a500c]',
                                        )}
                                      >
                                        Phúc khảo
                                      </span>
                                    ) : null}
                                    {typeof subMaxPts === 'number' ? (
                                      <span className="font-mono text-[11px] opacity-85">
                                        ({subMaxPts.toFixed(2)}đ)
                                      </span>
                                    ) : null}
                                    <span className="font-mono text-[11px]">
                                      {subScore === null ? '—' : subScore.toFixed(1)}
                                    </span>
                                  </button>
                                )
                              })}
                            </div>
                          ) : null}

                          {(activeSectionTitle ||
                            activeQuestionTypeName ||
                            (activeArchetype && activeArchetype !== 'ORAL_STANDARD') ||
                            typeof activeMaxPoints === 'number') && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              {activeSectionTitle ? (
                                <span className={ds.infoChip}>
                                  {formatSectionHeading(activeSectionOrder, activeSectionTitle)}
                                </span>
                              ) : null}
                              {activeQuestionTypeName ? (
                                <span className={ds.infoChip}>{activeQuestionTypeName}</span>
                              ) : null}
                              {activeArchetype && activeArchetype !== 'ORAL_STANDARD' ? (
                                <span className={ds.infoChip}>
                                  {getArchetypeMeta(activeArchetype).shortLabel}
                                </span>
                              ) : null}
                              {activeGradingMode && activeGradingMode !== 'TRANSCRIPT_RUBRIC' ? (
                                <span className={ds.mutedChip}>
                                  {getGradingModeMeta(activeGradingMode).shortLabel}
                                </span>
                              ) : null}
                              {typeof activeMaxPoints === 'number' ? (
                                <span className={ds.successChip}>
                                  Trọng số: {activeMaxPoints.toFixed(2)} đ
                                  {activeWeightedFinal != null || activeWeightedAi != null
                                    ? ` · Quy đổi ${(activeWeightedFinal ?? activeWeightedAi ?? 0).toFixed(2)} đ`
                                    : ''}
                                </span>
                              ) : null}
                            </div>
                          )}

                          {activeQuestionTitle ||
                          activeQuestionContent ||
                          activeQuestionImageUrl ||
                          activeSub?.questionItemPrompt ? (
                            <div className="rounded-xl border border-[#CBD8E6] bg-[#f8fbfd] p-3 text-xs text-[#1E3A5F]">
                              <p className="font-bold text-[#0F2854]">
                                {activeSubLabel ?? 'Câu hỏi chính'}
                                {activeQuestionTitle ? `: ${activeQuestionTitle}` : ''}
                              </p>
                              {activeQuestionContent ? (
                                <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                                  {activeQuestionContent}
                                </p>
                              ) : null}
                              {activeQuestionImageUrl ? (
                                <QuestionImage
                                  imageUrl={activeQuestionImageUrl}
                                  imageAlt={activeQuestionImageDesc}
                                  className="mt-2"
                                />
                              ) : null}
                              {activeSub?.questionItemId || activeSub?.questionItemPrompt ? (
                                <div className="mt-2 space-y-1.5 rounded-lg border border-[#9EB7D2] bg-white p-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <strong className="text-[#0F2854]">
                                      Câu hỏi con #{activeSub.questionItemOrderIndex ?? 1}
                                    </strong>
                                    {typeof activeSub.questionItemWeight === 'number' ? (
                                      <span className={ds.infoChip}>
                                        Điểm nội bộ: {activeSub.questionItemWeight}
                                      </span>
                                    ) : null}
                                  </div>
                                  {activeSub.questionItemPrompt ? (
                                    <p className="whitespace-pre-wrap leading-relaxed font-semibold text-[#0F2854]">
                                      {activeSub.questionItemPrompt}
                                    </p>
                                  ) : null}
                                  {activeSub.questionItemExpectedAnswer ? (
                                    <p className="whitespace-pre-wrap leading-relaxed">
                                      <strong className="text-[#14765e]">Đáp án chuẩn:</strong>{' '}
                                      {activeSub.questionItemExpectedAnswer}
                                    </p>
                                  ) : null}
                                  {activeSub.questionItemScoringNotes ? (
                                    <p className="whitespace-pre-wrap leading-relaxed">
                                      <strong className="text-[#1C4D8D]">Tiêu chí / điểm bán phần:</strong>{' '}
                                      {activeSub.questionItemScoringNotes}
                                    </p>
                                  ) : null}
                                </div>
                              ) : null}
                            </div>
                          ) : null}

                          {!activeIsTextWriting && (
                            <div ref={inlineWaveformContainerRef}>
                              <WaveformPlayer
                                key={`appeal-waveform-${selected.id}:${activeSubId ?? ''}:${activeSub?.questionItemId ?? ''}`}
                                audioUrl={activeAudioUrl}
                                hashSha256={activeAudioHash}
                                studentCode={evidence.studentCode}
                                seatNumber={evidence.seatNumber}
                                ticketId={evidence.ticketId}
                                submissionId={activeSubId}
                                timelineMarkers={activeTimelineMarkers}
                                selectedMarkerIndex={selectedMarkerIndex}
                                seekRequest={activeWaveformSeekRequest}
                                enableKeyboardShortcuts={
                                  !evidenceDrawerOpen &&
                                  !confirmDecisionOpen &&
                                  !confirmBatchAssignOpen
                                }
                                onMarkerSelect={(_, idx) =>
                                  setTimelineSelection((prev) => ({
                                    scopeKey: activeTimelineScopeKey,
                                    markerIndex: idx,
                                    nonce: (prev.nonce ?? 0) + 1,
                                  }))
                                }
                                onSeekHandled={handleInlineSeekHandled}
                              />
                            </div>
                          )}
                          <div className="grid gap-3 text-xs text-[#1E3A5F] sm:grid-cols-2">
                            {activeIsTextWriting ? (
                              <div className="rounded-xl border border-[#CBD8E6] bg-[#f8fbfd] p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="flex items-center gap-1.5 font-bold text-[#0F2854]">
                                    <FileText className="size-3.5 text-[#14765e]" aria-hidden="true" />
                                    Bài viết của thí sinh
                                  </p>
                                  <span className={ds.successChip}>
                                    {countWords(activeWrittenAnswerText ?? '')} từ
                                  </span>
                                </div>
                                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#0F2854]">
                                  {activeWrittenAnswerText?.trim() ||
                                    'Thí sinh chưa nhập nội dung bài viết.'}
                                </p>
                              </div>
                            ) : (
                              <div className="rounded-xl border border-[#CBD8E6] bg-[#f8fbfd] p-3">
                                <p className="font-bold text-[#0F2854]">Nội dung chuyển từ giọng nói</p>
                                <div className="mt-1">
                                  <HighlightedTranscript
                                    transcript={activeTranscript}
                                    emptyMessage="Chưa có nội dung chuyển từ giọng nói."
                                    highlightQuote={selectedTimelineMarker?.quote ?? null}
                                    highlightLabel={selectedTimelineMarker?.label ?? null}
                                    highlightTone={activeTranscriptHighlightTone}
                                    onHighlightClick={
                                      selectedMarkerIndex !== null
                                        ? () => jumpToInlineTimelineMarker(selectedMarkerIndex)
                                        : undefined
                                    }
                                    className="leading-relaxed"
                                  />
                                </div>
                              </div>
                            )}
                            <div className="rounded-xl border border-[#CBD8E6] bg-[#f8fbfd] p-3">
                              <p className="font-bold text-[#0F2854]">
                                Điểm AI: {activeAi ?? '—'} · Điểm cuối: {activeFinal ?? '—'}
                              </p>
                              <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                                {activeCotTrace || 'Chưa có phân tích chấm điểm của AI.'}
                              </p>
                            </div>
                          </div>
                          {activeFollowUps.length > 0 ? (
                            <div className="space-y-2 rounded-xl border border-[#9EB7D2] bg-[#f8fbfd] p-3 text-xs text-[#1E3A5F]">
                              <p className="flex items-center gap-1.5 font-bold text-[#1C4D8D]">
                                <MessageSquareQuote className="size-3.5" aria-hidden="true" />
                                Câu hỏi phụ đi kèm ({activeFollowUps.length})
                              </p>
                              <div className="space-y-2">
                                {activeFollowUps.map((fu) => (
                                  <article
                                    key={fu.submissionId}
                                    className="space-y-1.5 rounded-lg border border-[#CBD8E6] bg-white p-2.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <strong className="text-[#0F2854]">
                                        Câu phụ #{fu.followUpIndex}
                                      </strong>
                                      <span className={ds.infoChip}>
                                        AI: {fu.aiScore === null ? '—' : fu.aiScore.toFixed(1)} · Chốt:{' '}
                                        {fu.finalScore === null ? '—' : fu.finalScore.toFixed(1)}
                                      </span>
                                    </div>
                                    {fu.followUpPrompt ? (
                                      <p className="font-semibold text-[#1C4D8D]">
                                        Câu hỏi phụ: {fu.followUpPrompt}
                                      </p>
                                    ) : null}
                                    <p className="whitespace-pre-wrap leading-relaxed">
                                      <strong className="text-[#0F2854]">Trả lời:</strong>{' '}
                                      {fu.transcriptWhisper || 'Chưa có nội dung chuyển giọng nói.'}
                                    </p>
                                    {fu.cotTrace ? (
                                      <p className="whitespace-pre-wrap leading-relaxed">
                                        <strong className="text-[#0F2854]">Phân tích AI:</strong>{' '}
                                        {fu.cotTrace}
                                      </p>
                                    ) : null}
                                    {fu.audioR2Url ? (
                                      <WaveformPlayer
                                        key={`appeal-inline-fu-${fu.submissionId}`}
                                        audioUrl={fu.audioR2Url}
                                        hashSha256={fu.audioHashSha256}
                                        studentCode={`${evidence.studentCode}-FU${fu.followUpIndex}`}
                                        seatNumber={evidence.seatNumber}
                                        ticketId={evidence.ticketId}
                                        submissionId={fu.submissionId}
                                        timelineMarkers={fu.timelineMarkers}
                                        enableKeyboardShortcuts={false}
                                      />
                                    ) : null}
                                  </article>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      )
                    })()
                  ) : (
                    <p className="text-xs text-[#1E3A5F]">
                      {evidenceError || 'Chưa có dữ liệu bằng chứng âm thanh cho đơn này.'}
                    </p>
                  )}
                </div>

                {canAssignAppeal || canDecideAppeal || canRegradeAppeal ? (
                  <>
                    {(canDecideAppeal || canRegradeAppeal) && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {canDecideAppeal && (
                          <label className="text-xs font-bold text-[#1E3A5F]">
                            Quyết định của Khảo thí
                            <select
                              className={cn(ds.field, 'mt-1')}
                              value={decision}
                              onChange={(event) =>
                                setDecision(
                                  event.target.value === 'REJECTED' ? 'REJECTED' : 'APPROVED',
                                )
                              }
                            >
                              <option value="APPROVED">Chấp thuận cập nhật điểm</option>
                              <option value="REJECTED">Từ chối — giữ nguyên điểm gốc</option>
                            </select>
                          </label>
                        )}
                        <label className={fieldLabelClass(Boolean(scoreError))}>
                          {selected.submissionId
                            ? appealedItemLabel != null
                              ? `Điểm đề xuất / chấm lại (${appealedItemLabel} — thang 10)`
                              : 'Điểm đề xuất / chấm lại (riêng câu phúc khảo — thang 10)'
                            : 'Điểm đề xuất / chấm lại (tổng điểm quy đổi 10.00)'}
                          <input
                            type="number"
                            min="0"
                            max="10"
                            step="0.1"
                            readOnly={canDecideAppeal && !canRegradeAppeal}
                            disabled={canDecideAppeal && !canRegradeAppeal}
                            className={cn(
                              ds.field,
                              'mt-1',
                              canDecideAppeal && !canRegradeAppeal && 'bg-[#F4FBFD] text-[#1E3A5F]',
                              scoreError && fieldInvalidClass,
                            )}
                            value={score}
                            onChange={(event) => {
                              if (canDecideAppeal && !canRegradeAppeal) return
                              setScore(event.target.value)
                              if (scoreError) setScoreError('')
                            }}
                            aria-invalid={Boolean(scoreError)}
                          />
                          {canDecideAppeal && !canRegradeAppeal ? (
                            <p className="mt-1 text-[11px] font-medium text-[#1E3A5F]">
                              Điểm đề xuất do giảng viên chấm lại khóa cố định (Khảo thí chỉ phê duyệt hoặc giữ điểm gốc).
                            </p>
                          ) : selected.submissionId ? (
                            <p className="mt-1 text-[11px] font-medium text-[#1E3A5F]">
                              Nhập điểm thang 10 cho riêng câu hỏi bị phúc khảo; khi Khảo thí chấp thuận, hệ thống tự tính lại tổng điểm quy đổi theo trọng số đề.
                            </p>
                          ) : null}
                          <FieldError message={scoreError} />
                        </label>
                      </div>
                    )}

                    {(canDecideAppeal || canRegradeAppeal) && (
                      <div>
                        <textarea
                          className={cn(ds.field, 'min-h-24 py-2', notesError && fieldInvalidClass)}
                          placeholder="Biên bản giải trình chấm lại / ghi chú phê duyệt (tối thiểu 10 ký tự)"
                          value={notes}
                          onChange={(event) => {
                            setNotes(event.target.value)
                            if (notesError) setNotesError('')
                          }}
                          aria-label="Ghi chú xử lý"
                          aria-invalid={Boolean(notesError)}
                        />
                        <FieldError message={notesError} />
                      </div>
                    )}

                    <div className="flex flex-wrap items-start gap-2">
                      {canManageAppeals && (
                        <>
                          <button
                            type="button"
                            disabled={busy || !canDecideAppeal}
                            onClick={requestDecision}
                            className={ds.primaryButton}
                          >
                            <Gavel className="size-4" /> Phê duyệt quyết định cuối
                          </button>
                          <div className="min-w-[240px] flex-1">
                            <select
                              aria-label="Chọn giảng viên chấm lại độc lập"
                              className={cn(ds.field, lecturerIdError && fieldInvalidClass)}
                              value={lecturerId}
                              disabled={busy || !canAssignAppeal}
                              onChange={(event) => {
                                setLecturerId(event.target.value)
                                if (lecturerIdError) setLecturerIdError('')
                              }}
                              aria-invalid={Boolean(lecturerIdError)}
                            >
                              <option value="">
                                {singleLecturerPool.length > 0
                                  ? '-- Chọn giảng viên chấm lại độc lập --'
                                  : '-- Nhấn Đề xuất phân bổ để nạp danh sách GV --'}
                              </option>
                              {singleLecturerPool.map((summary) => {
                                const quota = getLecturerQuotaInfo(summary)
                                const isInitialExaminer =
                                  Boolean(selectedProposalItem?.initialExaminerUserId) &&
                                  summary.lecturerId === selectedProposalItem?.initialExaminerUserId
                                const isAtQuota =
                                  quota.isAtExistingCap ||
                                  (summary.existingActiveCount == null &&
                                    summary.remainingQuota == null &&
                                    quota.totalLoad >= MAX_APPEALS_PER_LECTURER)
                                return (
                                  <option
                                    key={summary.lecturerId}
                                    value={summary.lecturerId}
                                    disabled={isInitialExaminer || isAtQuota}
                                  >
                                    {summary.lecturerName}
                                    {summary.email ? ` (${summary.email})` : ''} · Đang giữ{' '}
                                    {quota.existingActive}/{MAX_APPEALS_PER_LECTURER} (còn{' '}
                                    {quota.remainingBeforeBatch})
                                    {isInitialExaminer
                                      ? ' · Giám khảo đầu'
                                      : isAtQuota
                                        ? ' · Đủ định mức'
                                        : ''}
                                  </option>
                                )
                              })}
                            </select>
                            <FieldError message={lecturerIdError} />
                          </div>
                          <button
                            type="button"
                            disabled={busy || !canAssignAppeal}
                            onClick={assignSingleLecturer}
                            className={ds.outlineButton}
                          >
                            <UserRoundCog className="size-4" /> Phân công GV chấm lại
                          </button>
                        </>
                      )}
                      {canRegradeAppeal && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={submitRegrade}
                          className={ds.primaryButton}
                        >
                          <Gavel className="size-4" /> Gửi biên bản &amp; điểm chấm lại
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl border border-[#d6e4f2] bg-[#f4f8fc] p-3 text-xs font-semibold text-[#1C4D8D]">
                    {isInstructor
                      ? 'Đơn phúc khảo này không ở trạng thái chờ bạn chấm lại. Bạn có thể xem lại biên bản và bằng chứng ở chế độ chỉ đọc.'
                      : 'Đơn phúc khảo đang ở trạng thái chờ Giảng viên chấm lại hoặc đã hoàn tất quy trình 5 bước.'}
                  </div>
                )}
              </div>
            </section>
          </div>
        ) : (
          <EmptyState
            className="min-h-[320px] justify-center"
            icon={Gavel}
            title="Chưa chọn đơn"
            description="Chọn một đơn phúc khảo ở danh sách bên trái để xử lý."
          />
        )}
      </section>

      {confirmDecisionOpen && selected ? (
        <ConfirmDialog
          variant="calm"
          tone={decision === 'APPROVED' ? 'warning' : 'info'}
          eyebrow="BƯỚC 5 · QUYẾT ĐỊNH PHÚC KHẢO"
          title={
            decision === 'APPROVED'
              ? 'Xác nhận chấp thuận phúc khảo & cập nhật bảng điểm đã khóa?'
              : 'Xác nhận từ chối phúc khảo & giữ nguyên điểm gốc?'
          }
          message={`Sinh viên ${selected.studentCode} (${selected.studentName}) · Quyết định: ${
            decision === 'APPROVED' ? 'Chấp thuận' : 'Từ chối'
          }${
            decision === 'APPROVED' &&
            (canDecideAppeal && !canRegradeAppeal && selected?.proposedScore != null
              ? String(selected.proposedScore)
              : score.trim())
              ? ` · Điểm đề xuất: ${
                  canDecideAppeal && !canRegradeAppeal && selected?.proposedScore != null
                    ? String(selected.proposedScore)
                    : score.trim()
                }`
              : ''
          }.`}
          confirmLabel="Xác nhận quyết định"
          cancelLabel="Kiểm tra lại"
          pending={busy}
          onConfirm={executeDecision}
          onCancel={() => !busy && setConfirmDecisionOpen(false)}
        />
      ) : null}

      {confirmBatchAssignOpen ? (
        <ConfirmDialog
          variant="calm"
          tone="info"
          eyebrow="BƯỚC 3 · PHÂN CÔNG ĐỒNG LOẠT"
          title={`Phân công ${resolvedProposalAssignments.length} đơn phúc khảo cho giảng viên chấm lại?`}
          message={`Các giảng viên được chọn đều tuân thủ định mức tối đa ${MAX_APPEALS_PER_LECTURER} bài/GV và loại trừ Giám khảo chấm ca ban đầu.`}
          confirmLabel="Xác nhận phân công hàng loạt"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={executeBatchAssign}
          onCancel={() => !busy && setConfirmBatchAssignOpen(false)}
        />
      ) : null}

      {selected ? (
        <AppealRegradeEvidenceDrawer
          key={selected.id}
          appealId={selected.id}
          studentCode={selected.studentCode}
          studentName={selected.studentName}
          targetSubmissionId={selected.submissionId ?? null}
          initialEvidence={evidence}
          open={evidenceDrawerOpen}
          onClose={() => setEvidenceDrawerOpen(false)}
        />
      ) : null}
    </div>
  )
}

function RoutedAppealManagementPage() {
  const { appealId } = useParams<{ appealId?: string }>()
  const navigate = useNavigate()
  const location = useLocation()

  const handleNavigateToAppeal = useCallback(
    (nextAppealId: string) => {
      if (location.pathname.startsWith('/examination-officer/appeals')) {
        navigate(`/examination-officer/appeals/${nextAppealId}`, { replace: true })
      } else if (location.pathname.startsWith('/lecturer/appeals')) {
        navigate(`/lecturer/appeals/${nextAppealId}`, { replace: true })
      }
    },
    [location.pathname, navigate],
  )

  return (
    <AppealManagementPageContent
      routeAppealId={appealId}
      onNavigateToAppeal={handleNavigateToAppeal}
    />
  )
}

export function AppealManagementPage() {
  const inRouter = useInRouterContext()
  return inRouter ? <RoutedAppealManagementPage /> : <AppealManagementPageContent />
}
