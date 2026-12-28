import { ReviewContext } from '@/components/question/ReviewContext'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { drawerButtons } from '@/design/drawerButtons'
import { appealQuestionParts, questionParts, formatConfidence } from './reviewAnswerUtils'
import { findReviewSubmission, reviewWeights } from './reviewWeights'
import { ReviewScoreFields } from '@/components/rubric/ReviewScoreFields'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useInRouterContext, useLocation, useNavigate, useParams } from 'react-router-dom'
import {
  X,
  Eye,
  Clock3,
  UserRound,
  ShieldAlert,
  CheckCircle2,
  FileAudio2,
  FileText,
  Gavel,
  Pencil,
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
  OfficialExamSession,
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
} from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu, type FilterDropMenuOption } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { StatusTabs } from '@/components/common/StatusTabs'
import { RowListPagination } from '@/components/common/ListPagination'
import { reviewCourseFilter } from './reviewCourseFilter'
import { ReviewHeaderFilters } from './ReviewListFilters'
import { SectionHeader } from '@/design/ui'
import { StatusToast } from '@/components/common/toast'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { ds, overlay, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { ReviewTabs, ReviewAnswer, ReviewPoints, ReviewScopeHeader, CONFIDENCE_THRESHOLD } from './ReviewAnswer'
import { isAbsentOverrideReason } from '@/components/examination-officer/eoFormatters'
import { ExamReviewDetailSurface, ReviewNavigation } from './ExamReviewDetailSurface'
import { WaveformPlayer, type WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { PronunciationAssessmentPanel } from '@/components/audio/PronunciationAssessmentPanel'
import { HighlightedTranscript } from '@/components/audio/HighlightedTranscript'
import {
  resolveTranscriptHighlightTone,
  scrollElementIntoViewNearest,
} from '@/lib/evidenceTimeline'
import { QuestionImage } from '@/components/question/QuestionImage'
import { DualModelScoreCard } from '@/components/audit/DualModelScoreCard'
import {
  resolveDualModelGrading,
  stripDualModelHeaderFromCotTrace,
} from '@/lib/dualModelGrading'
import { AppealRegradeEvidenceDrawer } from '@/components/appeals/AppealRegradeEvidenceDrawer'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { eoUi } from '@/components/examination-officer/eoUi'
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
  | 'REGRADE_SENT'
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
  { value: 'APPROVED', label: 'Đã chốt điểm' },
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
  if (filterValue === 'REGRADE_SENT') {
    const status = appeal.status.toUpperCase()
    return isInstructor && appeal.assignedTo === currentUserId && (status === 'REGRADED_BY_LECTURER' ||
      ((status === 'APPROVED' || status === 'REJECTED') && appeal.proposedScore != null))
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
      return 'Đã chốt điểm'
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
  { key: 'ASSIGNED_TO_LECTURER', label: '2. Khảo thí phân công' },
  { key: 'DECIDED', label: '3. GV chấm & chốt điểm' },
] as const

function getAppealStepIndex(status: string): number {
  switch (status.toUpperCase()) {
    case 'SUBMITTED_TO_EXAM_OFFICE':
      return 0
    case 'ASSIGNED_TO_LECTURER':
    case 'REGRADED_BY_LECTURER':
      return 1
    case 'APPROVED':
    case 'REJECTED':
      return 2
    default:
      return 0
  }
}

function AppealPaperBadge({ appeal, evidence, detailed = false }: {
  appeal: Appeal
  evidence?: AuditEvidenceItem | null
  detailed?: boolean
}) {
  if (appeal.paperStatus === 'ABSENT' || (evidence && isAbsentOverrideReason(evidence.overrideReason))) {
    return <span className={ds.dangerChip}>{detailed ? 'Vắng thi · Không có bài' : 'Vắng thi'}</span>
  }
  if (appeal.paperStatus === 'NO_ANSWERS' || evidence?.hasNoAnswers) {
    return <span className={ds.warningChip}>{detailed ? 'Không làm câu nào · 0.00đ' : 'Không làm câu nào'}</span>
  }
  if (appeal.targetQuestionId) {
    return <span className={ds.pendingChip}>Chưa ghi nhận câu trả lời</span>
  }
  return null
}

function getLecturerAppealChip(status: string) {
  switch (status.toUpperCase()) {
    case 'ASSIGNED_TO_LECTURER':
    case 'PENDING':
      return ds.pendingChip
    case 'REGRADED_BY_LECTURER':
    case 'APPROVED':
      return ds.successChip
    case 'REJECTED':
    case 'CANCELLED':
      return ds.dangerChip
    default:
      return ds.infoChip
  }
}

function getStatusChipClass(status: string): string {
  const normalized = status.toUpperCase()
  if (normalized === 'APPROVED') return eoUi.pillSuccess
  if (normalized === 'REJECTED' || normalized === 'CANCELLED') return eoUi.pillDanger
  if (normalized === 'SUBMITTED_TO_EXAM_OFFICE') return eoUi.pillWarning
  return eoUi.pillBrand
}

function getAppealSessionKey(appeal: Appeal): string {
  return (appeal.sessionId || appeal.sessionTitle || '').trim()
}

function matchesSessionFilter(appeal: Appeal, sessionValue: string): boolean {
  if (!sessionValue || sessionValue === 'ALL') return true
  return getAppealSessionKey(appeal) === sessionValue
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
  return sub.questionItemOrderIndex != null ? `${base} · ${sub.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Ý'} ${sub.questionItemOrderIndex}` : base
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

interface AppealWorkspaceProps {
  sessions?: OfficialExamSession[]
  workspaceActive?: boolean
  onWorkCount?: (count: number) => void
}

interface AppealManagementContentProps extends AppealWorkspaceProps {
  routeAppealId?: string
  onNavigateToAppeal?: (appealId: string) => void
}

function AppealManagementPageContent({
  routeAppealId,
  onNavigateToAppeal,
  workspaceActive,
  sessions,
  onWorkCount,
}: AppealManagementContentProps) {
  const embedded = workspaceActive !== undefined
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
  const [sessionFilter, setSessionFilter] = useState<string>('ALL')
  const sessionFilterRef = useRef<string>('ALL')
  const hasManualFilterRef = useRef(false)
  const [searchQuery, setSearchQuery] = useState('')

  const [lecturerId, setLecturerId] = useState('')
  const [decision, setDecision] = useState<'APPROVED' | 'REJECTED'>('APPROVED')
  const [score, setScore] = useState('')
  const [editing, setEditing] = useState<{ id: string; value: string; error: string } | null>(null)
  const [answerDrafts, setAnswerDrafts] = useState<Record<string, string>>({})
  const [scoreDraft, setScoreDraft] = useState<string | null>(null)
  const [notes, setNotes] = useState('')

  const [proposal, setProposal] = useState<AppealAllocationProposal | null>(null)
  const [sessionProposal, setSessionProposal] = useState<{
    sessionId: string
    data: AppealAllocationProposal
  } | null>(null)
  const [proposalRefreshTick, setProposalRefreshTick] = useState(0)
  const [showProposalPanel, setShowProposalPanel] = useState(false)
  const [proposalOverrides, setProposalOverrides] = useState<Record<string, string>>({})

  const [selectedSubmissionId, setSelectedSubmissionId] = useState('')
  const [evidenceReload, setEvidenceReload] = useState(0)
  // The list preselects its first row. Only an open lecturer drawer should load its paper.
  const drawerOpen = Boolean(workspaceActive && routeAppealId && selected?.id === routeAppealId)
  const evidenceAppealId = canView && (!embedded || drawerOpen) ? selected?.id : undefined
  const evidenceRequest = useMemo(
    () => evidenceAppealId ? { appealId: evidenceAppealId, reload: evidenceReload } : null,
    [evidenceAppealId, evidenceReload],
  )
  const [evidenceResult, setEvidenceResult] = useState<{
    request: NonNullable<typeof evidenceRequest>
    item: AuditEvidenceItem | null
    error: string
  } | null>(null)
  const currentResult = evidenceResult?.request === evidenceRequest ? evidenceResult : null
  const evidence = currentResult?.item ?? null
  const evidenceError = currentResult?.error
  const evidenceLoading = Boolean(evidenceRequest && !currentResult)
  const [timelineSelection, setTimelineSelection] = useState<{
    scopeKey: string
    markerIndex: number | null
    nonce?: number
  }>({ scopeKey: '', markerIndex: null })
  const [waveformSeekState, setWaveformSeekState] = useState<
    (WaveformSeekRequest & { scopeKey: string }) | null
  >(null)
  const [followUpSeekState, setFollowUpSeekState] = useState<
    (WaveformSeekRequest & { submissionId: string }) | null
  >(null)
  const inlineWaveformContainerRef = useRef<HTMLDivElement>(null)
  const followUpWaveformRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const pendingInlineScrollRef = useRef(false)
  const inlineSeekNonceRef = useRef(0)

  const [listFailed, setListFailed] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const actionPendingRef = useRef(false)
  const [scoreError, setScoreError] = useState('')
  const [notesError, setNotesError] = useState('')
  const [regradeId, setRegradeId] = useState<string | null>(null)
  const regradeOpen = regradeId != null && regradeId === routeAppealId
  const [lecturerIdError, setLecturerIdError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const [confirmDecisionOpen, setConfirmDecisionOpen] = useState(false)
  const [confirmBatchAssignOpen, setConfirmBatchAssignOpen] = useState(false)
  const [evidenceDrawerOpen, setEvidenceDrawerOpen] = useState(false)
  const [appealPage, setAppealPage] = useState(1)
  const loadEpochRef = useRef(0)
  const lastHandledRouteAppealIdRef = useRef<string | undefined>(undefined)
  const routeAppealIdRef = useRef<string | undefined>(routeAppealId)
  const prevRouteAppealIdRef = useRef<string | undefined>(routeAppealId)
  useEffect(() => {
    routeAppealIdRef.current = routeAppealId
  }, [routeAppealId])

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

  const onNavigateToAppealRef = useRef(onNavigateToAppeal)
  useEffect(() => {
    onNavigateToAppealRef.current = onNavigateToAppeal
  }, [onNavigateToAppeal])

  const applySelectedAppeal = useCallback(
    (appeal: Appeal | null, syncUrl: boolean) => {
      selectedRef.current = appeal
      setRegradeId(null)
      setSelected(appeal)
      setSelectedSubmissionId(appeal?.submissionId ?? '')
      setWaveformSeekState(null)
      setFollowUpSeekState(null)
      setTimelineSelection({ scopeKey: '', markerIndex: null })
      setLecturerId('')
      setEditing(null)
      setAnswerDrafts({})
      setScoreDraft(null)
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
        lastHandledRouteAppealIdRef.current = appeal.id
        onNavigateToAppealRef.current?.(appeal.id)
      }
    },
    [canManageAppeals, resetFieldErrors],
  )

  const evidenceMainSubs = reviewWeights([...(evidence?.mainSubmissions ?? []), ...(evidence?.missingQuestions ?? [])])
    .sort((a, b) => a.orderIndex - b.orderIndex || (a.questionItemOrderIndex ?? 0) - (b.questionItemOrderIndex ?? 0))
  const scopedAppeal = Boolean(selected?.submissionId || selected?.targetQuestionId)
  const appealedMainSub = scopedAppeal ? evidenceMainSubs.find(sub => selected?.targetQuestionId
    ? sub.examQuestionId === selected.targetQuestionId && (sub.questionItemId ?? null) === (selected.targetItemId ?? null)
    : sub.submissionId === selected?.submissionId) ?? null : null
  const appealedOrderIndex = appealedMainSub
    ? appealedMainSub.orderIndex || evidenceMainSubs.indexOf(appealedMainSub) + 1
    : null
  const appealedItemLabel =
    appealedOrderIndex != null
      ? appealedMainSub?.questionItemOrderIndex != null
        ? `Câu ${appealedOrderIndex} · ${appealedMainSub.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Ý'} ${appealedMainSub.questionItemOrderIndex}`
        : `Câu ${appealedOrderIndex}`
      : null
  const appealedEffectiveMaxPoints = appealedMainSub
    ? resolveSubItemMaxPointsFromGroup(appealedMainSub, evidenceMainSubs)
    : null
  const scoreMaximum = embedded && scopedAppeal ? appealedEffectiveMaxPoints : 10
  const weightedPoints = (value: number | null) =>
    value == null || !scoreMaximum ? null : Math.round(value * scoreMaximum * 10 + 1e-9) / 100
  const initialPoints = weightedPoints(selected?.proposedScore ?? selected?.originalScore ?? null)
  const displayedScore = embedded ? (scoreDraft ?? initialPoints?.toString() ?? '') : score

  const wholeReview = canRegradeAppeal && !scopedAppeal
  const answerRows = wholeReview ? evidenceMainSubs.map((sub, index) => {
    const key = sub.examQuestionId + ':' + (sub.questionItemId ?? '')
    const maximum = resolveSubItemMaxPointsFromGroup(sub, evidenceMainSubs) ?? 0
    const original = sub.finalScore ?? sub.aiScore ?? 0
    const initial = Math.round(original * maximum * 10 + 1e-9) / 100
    const value = answerDrafts[key] ?? String(initial)
    const valid = !!sub.examQuestionId && maximum > 0 && value.trim() !== '' &&
      Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= maximum
    const normalized = Number(value) === initial ? original : Math.round(Number(value) * 1000 / maximum) / 100
    const label = formatSubmissionTabLabel(sub, index)
    return { key, label, maximum, initial, value, valid, normalized, sub }
  }) : []
  const answersValid = answerRows.length > 0 && answerRows.every(row => row.valid)
  const preview = answersValid
    ? Math.min(10, answerRows.reduce((sum, row) => sum + row.normalized * row.maximum / 10, 0))
    : null
  const scopedRow = canRegradeAppeal && scopedAppeal && appealedMainSub && scoreMaximum ? {
    sub: appealedMainSub, maximum: scoreMaximum, key: appealedMainSub.submissionId,
    label: appealedItemLabel ?? 'Câu phúc khảo', value: displayedScore, initial: initialPoints,
  } : null
  const editableRows = scopedRow ? [scopedRow] : answerRows
  const editRow = editing && editableRows.find(row => row.sub.submissionId === editing.id)
  const startEdit = (id: string) => {
    const row = editableRows.find(item => item.sub.submissionId === id)
    if (!row || busy || !canRegradeAppeal || !row.maximum) return
    setSelectedSubmissionId(id)
    setEditing({ id, value: row.value, error: '' })
  }
  const saveEdit = () => {
    if (!editing || !editRow) return
    const value = Number(editing.value)
    if (!editing.value.trim() || !Number.isFinite(value) || value < 0 || value > editRow.maximum) {
      setEditing({ ...editing, error: 'Điểm phải nằm trong khoảng 0 – ' + editRow.maximum + '.' })
      return
    }
    if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-8) {
      setEditing({ ...editing, error: 'Chỉ nhập tối đa hai chữ số thập phân.' })
      return
    }
    if (wholeReview) {
      setAnswerDrafts(previous => {
        const next = { ...previous }
        if (value === editRow.initial) delete next[editRow.key]
        else next[editRow.key] = String(value)
        return next
      })
    } else {
      setScoreDraft(value === editRow.initial ? null : String(value))
    }
    setScoreError('')
    setEditing(null)
  }
  const changedRows = editableRows.filter(row => row.value !== '' && Number(row.value) !== row.initial)
  const draftIds = new Set(changedRows.map(row => row.sub.submissionId))
  const reviewSubs = evidenceMainSubs.map(sub => {
    const draft = changedRows.find(row => row.sub === sub)
    return draft ? { ...sub, weightedFinalScore: Number(draft.value), finalScore: Number(draft.value) * 10 / draft.maximum } : sub
  })
  const reviewTarget = scopedRow ? findReviewSubmission(reviewSubs, scopedRow.sub.submissionId) : appealedMainSub
  const scoreSummary = (
    <div className="col-span-full space-y-2 rounded-xl border border-[#A6DCCD] bg-[#EFFBF6] p-3 text-sm text-[#155F51]">
      {changedRows.map(row => (
        <div key={row.key} className="flex justify-between gap-3 tabular-nums">
          <span>{row.label}</span><span>{row.initial?.toFixed(2) ?? '—'} → {Number(row.value).toFixed(2)} / {row.maximum}</span>
        </div>
      ))}
      {!changedRows.length && <p>Chưa điều chỉnh điểm.</p>}
      <p className="font-bold">{wholeReview ? 'Tổng điểm dự kiến ' : 'Điểm sau phúc khảo '}
        {wholeReview ? (preview?.toFixed(2) ?? '—') : displayedScore || '—'} / {scoreMaximum}
      </p>
    </div>
  )

  const validateReviewFields = (scoreRequired: boolean) => {
    let nextScoreError = ''
    const scoreText = displayedScore.trim()
    const maxAllowedScore = scoreMaximum ?? 10
    if (wholeReview) {
      if (!answersValid) nextScoreError = "Kiểm tra lại điểm từng câu hoặc ý."
    } else if (!scoreText) {
      if (scoreRequired) nextScoreError = 'Vui lòng nhập điểm.'
    } else {
      const value = Number(scoreText)
      if (!Number.isFinite(value) || value < 0 || value > maxAllowedScore) {
        nextScoreError = 'Điểm phải nằm trong khoảng 0 – ' + maxAllowedScore + '.'
      }
    }
    const nextNotesError = notes.trim().length < 10
      ? (embedded ? 'Biên bản cần ít nhất 10 ký tự.' : 'Ghi chú cần ít nhất 10 ký tự.') : ''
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
    setListFailed(false)
    setError('')
    try {
      const result = await appealsService.list({})
      if (epoch !== loadEpochRef.current) return
      const list = Array.isArray(result) ? result : []

      const activeRouteAppealId = routeAppealIdRef.current
      const isNewRouteAppeal = Boolean(
        activeRouteAppealId && activeRouteAppealId !== lastHandledRouteAppealIdRef.current,
      )
      let matchedRouteAppeal: Appeal | null = null
      if (isNewRouteAppeal && activeRouteAppealId) {
        matchedRouteAppeal = list.find((item) => item.id === activeRouteAppealId) ?? null
        if (!matchedRouteAppeal && typeof appealsService.getById === 'function') {
          try {
            matchedRouteAppeal = await appealsService.getById(activeRouteAppealId)
          } catch {
            matchedRouteAppeal = null
          }
          if (epoch !== loadEpochRef.current) return
        }
        lastHandledRouteAppealIdRef.current = activeRouteAppealId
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
        !isInstructor &&
        !hasManualFilterRef.current &&
        effectiveFilter === 'ACTION_REQUIRED' &&
        actionableCount === 0 &&
        mergedList.length > 0
      ) {
        effectiveFilter = ''
        statusFilterRef.current = ''
        setStatusFilter('')
      }

      let effectiveSessionFilter = sessionFilterRef.current
      if (
        effectiveSessionFilter !== 'ALL' &&
        (!mergedList.some((item) => matchesSessionFilter(item, effectiveSessionFilter)) ||
          (matchedRouteAppeal && !matchesSessionFilter(matchedRouteAppeal, effectiveSessionFilter)))
      ) {
        effectiveSessionFilter = 'ALL'
        sessionFilterRef.current = 'ALL'
        setSessionFilter('ALL')
      }

      const visibleMatches = mergedList.filter(
        (item) =>
          matchesSessionFilter(item, effectiveSessionFilter) &&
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
            setEditing(null)
            setAnswerDrafts({})
            setScoreDraft(null)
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
      setListFailed(true)
      setError(getErrorMessage(loadError))
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [applySelectedAppeal, canManageAppeals, canView, currentUserId, isInstructor])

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
    if (prevRouteAppealIdRef.current === routeAppealId) return
    prevRouteAppealIdRef.current = routeAppealId
    if (!routeAppealId || routeAppealId === lastHandledRouteAppealIdRef.current) return
    const timer = window.setTimeout(() => {
      void loadAppeals()
    }, 0)
    return () => {
      window.clearTimeout(timer)
    }
  }, [loadAppeals, routeAppealId])

  useEffect(() => {
    if (!evidenceRequest) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      try {
        const item = await appealsService.getEvidence(evidenceRequest.appealId)
        if (!cancelled) setEvidenceResult({ request: evidenceRequest, item, error: '' })
      } catch (fetchError) {
        if (!cancelled) {
          setEvidenceResult({
            request: evidenceRequest,
            item: null,
            error: userMessage(fetchError, 'Chưa thể tải dữ liệu bài thi của đơn này.'),
          })
        }
      }
    }, 0)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [evidenceRequest])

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
    const initialExaminerId = selectedProposalItem?.initialExaminerUserId ?? selected.initialExaminerUserId ?? null
    const initialAuditorId = selected.initialAuditorUserId ?? null
    const timer = window.setTimeout(() => {
      setLecturerId((current) => {
        if (current && current !== initialExaminerId && current !== initialAuditorId) return current
        return suggested
      })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [selected, selectedProposalItem])

  const courseSessionOptions = useMemo<FilterDropMenuOption[]>(() => {
    const grouped = new Map<string, { title: string; count: number }>()
    for (const appeal of appeals) {
      const key = getAppealSessionKey(appeal)
      if (!key) continue
      const existing = grouped.get(key)
      if (existing) {
        existing.count += 1
      } else {
        grouped.set(key, {
          title: appeal.sessionTitle?.trim() || key,
          count: 1,
        })
      }
    }
    const items = Array.from(grouped.entries())
      .sort((a, b) => a[1].title.localeCompare(b[1].title, 'vi'))
      .map(([value, info]) => ({
        value,
        label: `${info.title} (${info.count})`,
      }))
    return [{ value: 'ALL', label: 'Tất cả môn / kỳ thi' }, ...items]
  }, [appeals])

  const [course, setCourse] = useState('ALL')
  const available = useMemo(() => {
    const ids = new Set(appeals.map((appeal) => appeal.sessionId))
    return sessions?.filter((item) => ids.has(item.id)) ?? []
  }, [appeals, sessions])
  const { options: courseOptions, selectedCourse } = reviewCourseFilter(available, course)
  const sessionScopedAppeals = useMemo(() => {
    if (selectedCourse === 'ALL') return appeals.filter((appeal) => matchesSessionFilter(appeal, sessionFilter))
    const ids = new Set(available.filter((item) => item.courseId === selectedCourse).map((item) => item.id))
    return appeals.filter((appeal) => ids.has(appeal.sessionId))
  }, [appeals, sessionFilter, selectedCourse, available])



  const handleFilterChange = useCallback(
    (nextFilter: AppealFilterValue) => {
      hasManualFilterRef.current = true
      statusFilterRef.current = nextFilter
      setStatusFilter(nextFilter)
      if (embedded) onNavigateToAppealRef.current?.('')
      const visible = appeals.filter(
        (item) =>
          matchesSessionFilter(item, sessionFilterRef.current) &&
          matchesAppealFilter(item, nextFilter, canManageAppeals, isInstructor, currentUserId),
      )
      const ordered =
        nextFilter === 'ACTION_REQUIRED' ? sortActionableAppeals(visible, canManageAppeals) : visible
      const currentSelected = selectedRef.current
      if (!currentSelected || !ordered.some((item) => item.id === currentSelected.id)) {
        applySelectedAppeal(ordered[0] ?? null, !embedded && Boolean(ordered[0]))
      }
    },
    [appeals, applySelectedAppeal, canManageAppeals, currentUserId, embedded, isInstructor],
  )

  const handleSessionFilterChange = useCallback(
    (nextSession: string) => {
      sessionFilterRef.current = nextSession
      setSessionFilter(nextSession)
      if (embedded) onNavigateToAppealRef.current?.('')
      const activeStatus = statusFilterRef.current
      const visible = appeals.filter(
        (item) =>
          matchesSessionFilter(item, nextSession) &&
          matchesAppealFilter(item, activeStatus, canManageAppeals, isInstructor, currentUserId),
      )
      const ordered =
        activeStatus === 'ACTION_REQUIRED'
          ? sortActionableAppeals(visible, canManageAppeals)
          : visible
      const currentSelected = selectedRef.current
      if (!currentSelected || !ordered.some((item) => item.id === currentSelected.id)) {
        applySelectedAppeal(ordered[0] ?? null, !embedded && Boolean(ordered[0]))
      }
    },
    [appeals, applySelectedAppeal, canManageAppeals, currentUserId, embedded, isInstructor],
  )

  const appealTabOptions = useMemo(() => {
    const countOf = (filterValue: AppealFilterValue) =>
      sessionScopedAppeals.filter((item) =>
        matchesAppealFilter(item, filterValue, canManageAppeals, isInstructor, currentUserId),
      ).length

    if (canManageAppeals) {
      return [
        {
          value: 'ACTION_REQUIRED' as const,
          label: 'Cần xử lý',
          count: countOf('ACTION_REQUIRED'),
          dotClass: 'bg-amber-500',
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
          dotClass: 'bg-amber-500',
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
          count: sessionScopedAppeals.length,
          dotClass: 'bg-[#314C70]',
        },
      ]
    }
    return [
      {
        value: 'ACTION_REQUIRED' as const,
        label: embedded ? 'Chờ chấm lại' : 'Cần xử lý',
        count: countOf('ACTION_REQUIRED'),
        dotClass: isInstructor ? 'bg-[#d99a10]' : 'bg-amber-500',
      },
      {
        value: embedded ? ('REGRADE_SENT' as const) : ('APPROVED' as const),
        label: embedded ? 'Đã chấm lại' : 'Đã chốt điểm',
        count: countOf(embedded ? 'REGRADE_SENT' : 'APPROVED'),
        dotClass: isInstructor ? 'bg-[#16836a]' : 'bg-emerald-600',
      },
      ...(!embedded && countOf('REGRADED_BY_LECTURER') > 0
        ? [
            {
              value: 'REGRADED_BY_LECTURER' as const,
              label: 'Chờ duyệt cũ',
              count: countOf('REGRADED_BY_LECTURER'),
              dotClass: 'bg-[#4988C4]',
            },
          ]
        : []),
      {
        value: '' as const,
        label: 'Tất cả',
        count: sessionScopedAppeals.length,
        dotClass: isInstructor ? 'bg-[#4988C4]' : 'bg-[#314C70]',
      },
    ]
  }, [canManageAppeals, currentUserId, embedded, isInstructor, sessionScopedAppeals])

  const filteredAppeals = useMemo(() => {
    const normalizedSearch = searchQuery.trim().toLowerCase()
    const statusMatched = sessionScopedAppeals.filter((appeal) =>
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
  }, [canManageAppeals, currentUserId, isInstructor, searchQuery, sessionScopedAppeals, statusFilter])
  const [pendingChange, setPendingChange] = useState<(() => void) | null>(null)
  const appealIndex = filteredAppeals.findIndex((item) => item.id === routeAppealId)
  const requestChange = (change: () => void) => {
    if (embedded && busy) return
    if (embedded && routeAppealId && canRegradeAppeal &&
      (Object.keys(answerDrafts).length > 0 || displayedScore !== (initialPoints?.toString() ?? '') || notes !== (selected?.reviewNotes ?? ''))) {
      setPendingChange(() => change)
      return
    }
    change()
  }
  const openAppeal = (appeal: Appeal) => {
    if (embedded && routeAppealId === appeal.id) return
    requestChange(() => {
      const index = filteredAppeals.indexOf(appeal)
      if (embedded && index >= 0) setAppealPage(Math.floor(index / SECTION_LIST_PAGE_SIZE) + 1)
      applySelectedAppeal(appeal, true)
    })
  }
  const appealPageCount = Math.max(1, Math.ceil(filteredAppeals.length / SECTION_LIST_PAGE_SIZE))
  const currentAppealPage = Math.min(appealPage, appealPageCount)
  const visibleAppeals = embedded ? filteredAppeals.slice((currentAppealPage - 1) * SECTION_LIST_PAGE_SIZE,
    currentAppealPage * SECTION_LIST_PAGE_SIZE) : filteredAppeals
  useEffect(() => {
    if (!loading) onWorkCount?.(appeals.filter((appeal) =>
      isAppealActionRequired(appeal, canManageAppeals, isInstructor, currentUserId)).length)
  }, [appeals, canManageAppeals, currentUserId, isInstructor, loading, onWorkCount])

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
      await loadAppeals()
      if (canManageAppeals) {
        setProposalRefreshTick((current) => current + 1)
        await loadProposalSilently()
      }
    } catch (actionError) {
      const message = getErrorMessage(actionError)
      setError(message)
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
    if (!scoreMaximum || !validateReviewFields(true)) return
    // The API stores scores on a 10-point scale. Preserve the original precision for notes-only edits.
    const newScore = embedded && initialPoints != null && Number(displayedScore) === initialPoints
      ? (selected.proposedScore ?? selected.originalScore)!
      : Math.round(Number(displayedScore) * 1000 / scoreMaximum) / 100
    void runAction(
      async () => {
        await appealsService.regrade(selected.id, {
          ...(wholeReview ? { answerScores: answerRows.map(({ sub, normalized }) => ({
            examQuestionId: sub.examQuestionId!, questionItemId: sub.questionItemId ?? null, score: normalized,
          })) } : { newScore }),
          reviewNotes: notes.trim(),
        })
        setRegradeId(null)
      },
      'Đã lưu biên bản và chốt điểm phúc khảo.',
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
      const summary = `Đã tính đề xuất phân bổ tự động: ${assignableCount}/${result.totalAppeals ?? 0} đơn đủ điều kiện (định mức ≤ 12 SV/môn/kỳ & ≤ ${MAX_APPEALS_PER_LECTURER} đơn đang xử lý).`
      setNotice(summary)
    } catch (actionError) {
      const message = getErrorMessage(actionError)
      setError(message)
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
  const closeReview = () => requestChange(() => onNavigateToAppeal?.(''))
  const studentLabel = [selected?.studentCode, selected?.studentName].filter(Boolean).join(' - ') || 'Chi tiết phúc khảo'
  const drawerPoints = (value: number | null | undefined) => {
    if (value == null) return '—'
    if (!scopedAppeal) return <ReviewPoints points={value} maximum={'10'} />
    if (!appealedEffectiveMaxPoints) return <span title="Chưa có trọng số câu hỏi">—</span>
    return <ReviewPoints points={value * appealedEffectiveMaxPoints / 10} maximum={appealedEffectiveMaxPoints.toFixed(2)} />
  }
  const appealScopeBadgeLabel = scopedAppeal
    ? appealedItemLabel != null
      ? `Phúc khảo riêng ${appealedItemLabel} — thang 10`
      : 'Phúc khảo riêng 1 câu — thang 10'
    : 'Phúc khảo toàn bài — tổng điểm quy đổi 10.00'

  if (workspaceActive === false) return null
  return (
    <div className={embedded ? ds.page : eoUi.page}>
      <header className={embedded ? 'hidden' : eoUi.pageHeader}>
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2">
            <span className={eoUi.bannerPill}>
              {canManageAppeals
                ? 'Cổng Khảo thí · Phúc khảo 3 bước'
                : 'Cổng Giảng viên · Chấm phúc khảo'}
            </span>
          </div>
          <h2 className={eoUi.pageTitle}>
            {canManageAppeals
              ? 'Điều phối Phúc khảo (3 bước)'
              : 'Chấm lại đơn Phúc khảo được phân công'}
          </h2>
          <p className={eoUi.pageSubtitle}>
            {canManageAppeals
              ? 'Phân công giảng viên độc lập đúng môn học & học kỳ (≤ 12 SV/môn/kỳ & ≤ 24 đơn đang xử lý toàn hệ thống, loại trừ Giám khảo đầu); giảng viên chấm lại sẽ chốt điểm trực tiếp.'
              : 'Đối chiếu bản ghi âm, nhận xét AI và chấm & chốt điểm phúc khảo.'}
          </p>
        </div>
        <button
          type="button"
          className={eoUi.bannerBtnOutline}
          onClick={() => void loadAppeals()}
          disabled={loading}
        >
          <RefreshCw className={cn('size-4', loading && 'animate-spin')} /> Làm mới
        </button>
      </header>

      {embedded && !listFailed && <StatusToast error={error} notice={notice} onDismiss={() => { setError(''); setNotice('') }} />}
      {!embedded && !listFailed && (error || notice) && (
        <div
          role={error ? 'alert' : 'status'}
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm font-medium',
            error
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800',
          )}
        >
          <span>{error || notice}</span>
          {error ? (
            <button type="button" className={eoUi.btnOutline} onClick={() => void loadAppeals()}>
              <RefreshCw className="size-4" /> Thử lại
            </button>
          ) : null}
        </div>
      )}

      {canManageAppeals && (
        <section className={cn(eoUi.cardPadded, 'p-4 sm:p-5')}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className={eoUi.cardTitle}>Phân bổ tự động Giảng viên chấm phúc khảo theo môn</h3>
              <p className={eoUi.cardHint}>
                Hệ thống tự động lọc giảng viên đúng môn học & học kỳ, cân bằng tải (tối đa 12
                SV/môn/kỳ & {MAX_APPEALS_PER_LECTURER} đơn đang xử lý/GV) và loại trừ 100% Giám khảo
                đã chấm ca thi ban đầu.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void previewAutoAllocation()}
                className={eoUi.btnOutline}
              >
                <Sparkles className="size-4" /> Đề xuất phân bổ tự động
              </button>
              {showProposalPanel && resolvedProposalAssignments.length > 0 && (
                <button
                  type="button"
                  disabled={busy || hasDynamicQuotaExceeded}
                  onClick={() => setConfirmBatchAssignOpen(true)}
                  className={eoUi.btnPrimary}
                >
                  <UserRoundCog className="size-4" /> Xác nhận phân công (
                  {resolvedProposalAssignments.length} đơn)
                </button>
              )}
            </div>
          </div>

          {showProposalPanel && proposal && (
            <div className={cn(eoUi.insetBox, 'mt-4 space-y-3 p-4 text-xs text-[#1E3A5F]')}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-[#0F2854]">
                  Tổng đơn chờ: {proposal.totalAppeals} · Giảng viên khả dụng:{' '}
                  {proposal.totalLecturers} · Đủ điều kiện phân bổ:{' '}
                  {resolvedProposalAssignments.length}
                </p>
                {(proposal.exceedsStandardQuota || hasDynamicQuotaExceeded) && (
                  <span className={eoUi.pillDanger}>
                    Cảnh báo: Số đơn vượt định mức {MAX_APPEALS_PER_LECTURER} bài/GV
                  </span>
                )}
              </div>

              {lecturerPool.length > 0 && (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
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
                      <div key={summary.lecturerId} className={cn(eoUi.subCard, 'p-3')}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-semibold text-[#0F2854]">
                            {summary.lecturerName}
                          </span>
                          <span
                            className={cn(
                              'font-mono font-semibold tabular-nums',
                              isFull ? 'text-[#B8344B]' : 'text-[#1C4D8D]',
                            )}
                          >
                            {quota.totalLoad}/{MAX_APPEALS_PER_LECTURER}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-[#526D8F]">
                          Đang giữ {quota.existingActive}/{MAX_APPEALS_PER_LECTURER} (còn{' '}
                          {quota.remainingBeforeBatch})
                          {quota.proposedCount > 0 ? ` · Đề xuất +${quota.proposedCount}` : ''}
                        </p>
                        <div className="mt-2 overflow-hidden rounded-full progress-track">
                          <div
                            className={cn(
                              'h-full rounded-full transition-all',
                              isFull ? 'bg-rose-500' : 'progress-fill',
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
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {proposal.items.map((item) => {
                    const chosenId =
                      proposalOverrides[item.appealId] ?? item.proposedLecturerId ?? ''
                    const itemLecturers = Array.isArray(item.eligibleLecturerIds)
                      ? buildLecturerPoolFromProposal(proposal, item.eligibleLecturerIds)
                      : lecturerPool
                    return (
                      <div key={item.appealId} className={cn(eoUi.subCard, 'p-3.5')}>
                        <p className="font-semibold text-[#1C4D8D]">
                          {item.studentCode} · {item.studentName}
                        </p>
                        <p className="mt-0.5 truncate text-[#314C70]">{item.sessionTitle}</p>
                        {item.initialExaminerName && (
                          <p className="mt-1 text-[11px] text-[#526D8F]">
                            Loại trừ GK đầu:{' '}
                            <strong className="font-semibold text-[#0F2854]">
                              {item.initialExaminerName}
                            </strong>
                          </p>
                        )}
                        <label className="mt-2.5 block text-[11px] font-semibold text-[#314C70]">
                          GV chấm lại đề xuất
                          <select
                            aria-label={`Chọn giảng viên chấm lại cho ${item.studentCode}`}
                            className={cn(eoUi.selectField, 'mt-1 text-xs')}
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
                              const matchedAppeal = appeals.find((a) => a.id === item.appealId)
                              const isInitialExaminer =
                                Boolean(item.initialExaminerUserId) &&
                                summary.lecturerId === item.initialExaminerUserId
                              const isInitialAuditor =
                                !isInitialExaminer &&
                                Boolean(matchedAppeal?.initialAuditorUserId) &&
                                summary.lecturerId === matchedAppeal?.initialAuditorUserId
                              const isAtQuota =
                                summary.lecturerId !== chosenId &&
                                (quota.isAtExistingCap || quota.isFullWithBatch)
                              return (
                                <option
                                  key={summary.lecturerId}
                                  value={summary.lecturerId}
                                  disabled={isInitialExaminer || isInitialAuditor || isAtQuota}
                                >
                                  {summary.lecturerName} (Đang giữ {quota.existingActive}/
                                  {MAX_APPEALS_PER_LECTURER}, còn {quota.remainingBeforeBatch} ·{' '}
                                  {quota.totalLoad}/{MAX_APPEALS_PER_LECTURER})
                                  {isInitialExaminer
                                    ? ' · Giám khảo đầu'
                                    : isInitialAuditor
                                      ? ' · Giảng viên hậu kiểm đầu'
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

      <section className={embedded ? undefined : 'grid items-start gap-4 lg:grid-cols-[minmax(320px,0.88fr)_minmax(0,1.45fr)]'}>
        <div className={embedded ? ds.section : eoUi.card}>
          {embedded ? <>
            <SectionHeader icon={Gavel} title="Đơn phúc khảo" badge={`${filteredAppeals.length} đơn`}
              hint="Xem lý do phúc khảo, đối chiếu bài làm và gửi kết quả chấm lại."
              action={<ReviewHeaderFilters options={courseOptions} course={selectedCourse}
                onCourse={(value) => requestChange(() => {
                  setCourse(value)
                  setAppealPage(1)
                  onNavigateToAppeal?.('')
                })}
                label="Tìm kiếm đơn phúc khảo" placeholder="MSSV, họ tên, kỳ thi…" search={searchQuery}
                onSearch={(value) => { setSearchQuery(value); setAppealPage(1) }}>
                <RefreshButton onClick={() => requestChange(() => void loadAppeals())} busy={loading} />
              </ReviewHeaderFilters>} />
            <div className={ds.listFilters}>
              <StatusTabs label="Nhóm trạng thái đơn phúc khảo" value={statusFilter}
                options={appealTabOptions}
                onChange={(value) => requestChange(() => { handleFilterChange(value); setAppealPage(1) })} />
            </div>
          </> : <>
          <div className={cn(eoUi.cardHeader, 'flex items-center justify-between gap-2')}>
            <div>
              <div className="flex items-center gap-2">
                <h3 className={eoUi.cardTitle}>Danh sách đơn</h3>
                <span className={eoUi.pillBrand}>{filteredAppeals.length} đơn</span>
              </div>
              {!embedded && <p className={eoUi.cardHint}>Quy trình phúc khảo 3 bước</p>}
            </div>
          </div>
          <div className={isInstructor ? ds.listFilters : 'border-b-[1.5px] border-[#8AB4DC] bg-white px-3.5 py-2.5'}>
            <StatusTabs
              variant={isInstructor ? 'tabs' : 'pills'}
              label="Nhóm trạng thái đơn phúc khảo"
              value={statusFilter}
              options={appealTabOptions}
              onChange={(nextValue) => handleFilterChange(nextValue)}
            />
          </div>
          <div className="grid gap-2.5 border-b-[1.5px] border-[#8AB4DC] bg-[#F4F9FD] p-3.5">
            <label className="relative block">
              <span className="sr-only">Tìm kiếm đơn phúc khảo</span>
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#526D8F]"
                aria-hidden="true"
              />
              <input
                type="search"
                className={cn(eoUi.inputField, 'pl-10')}
                placeholder="Tìm MSSV, họ tên, kỳ thi hoặc lý do…"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </label>
            <FilterDropMenu
              label="Lọc theo môn / kỳ thi"
              value={sessionFilter}
              options={courseSessionOptions}
              onChange={(nextValue) => requestChange(() => { handleSessionFilterChange(nextValue); setAppealPage(1) })}
              className="w-full"
              menuMinWidth={260}
              wrapOptions
              buttonClassName={eoUi.filterButton}
            />
            <label className="block">
              <span className="sr-only">Lọc trạng thái đơn phúc khảo</span>
              <select
                aria-label="Lọc trạng thái đơn phúc khảo"
                className={eoUi.selectField}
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
          </>}
          {loading ? <SectionListLoading label="Đang tải danh sách đơn phúc khảo…" />
            : listFailed ? <SectionListError title="Không tải được danh sách đơn phúc khảo" onRetry={() => requestChange(() => void loadAppeals())} /> : (
            <div className={embedded ? (filteredAppeals.length ? ds.rowList : ds.listState) : 'max-h-[640px] space-y-2.5 overflow-y-auto p-3.5'}>
              {visibleAppeals.map((appeal) => {
                const isSelected = selected?.id === appeal.id
                return (
                  <button
                    key={appeal.id}
                    type="button"
                    aria-pressed={embedded ? routeAppealId === appeal.id : undefined}
                    onClick={() => openAppeal(appeal)}
                    className={cn(
                      embedded ? cn(ds.dividedListRow, '@container w-full text-left transition', isSelected && routeAppealId === appeal.id ? ds.listRowViewing : ds.listRowHover) : 'w-full rounded-xl border-[1.5px] p-3.5 text-left transition-all duration-150 active:scale-[0.985] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none motion-reduce:transition-none',
                      !embedded && isSelected
                        ? 'border-[#1C4D8D] bg-[#E3F1FD] ring-2 ring-[#2463C9]/22'
                        : !embedded && 'border-[#6897C8] bg-white shadow-[0_2px_6px_rgba(15,40,84,0.06)] hover:border-[#1C4D8D] hover:bg-[#F4F9FD]',
                    )}
                  >
                    {embedded ? (
                      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 @min-[34rem]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem] @min-[52rem]:grid-cols-[minmax(13.5rem,5.5fr)_minmax(0,5fr)_10.5rem_8rem_7rem] @min-[64rem]:gap-5">
                        <div className="col-span-2 flex min-w-0 items-center gap-3 @min-[34rem]:col-span-1">
                          <span className={cn(ds.listRowIcon, 'shrink-0')}><UserRound className="size-5" aria-hidden="true" /></span>
                          <div className="min-w-0">
                            <strong className="block text-base leading-snug wrap-anywhere text-[#0F2854]">
                              {[appeal.studentCode, appeal.studentName || 'Sinh viên'].filter(Boolean).join(' - ')}
                            </strong>
                            {Number.isFinite(Date.parse(appeal.createdAt)) && <time className="mt-1 flex items-center gap-1.5 text-xs font-medium text-[#526D8F]" dateTime={appeal.createdAt}>
                              <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                              Gửi {new Date(appeal.createdAt).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Saigon', timeStyle: 'short' })}
                              {' · '}{new Date(appeal.createdAt).toLocaleDateString('vi-VN', { timeZone: 'Asia/Saigon' })}
                            </time>}
                          </div>
                        </div>
                        <div className="col-span-2 min-w-0 @min-[52rem]:col-span-1">
                          <span className="line-clamp-2 text-sm font-semibold wrap-anywhere text-[#1E3A5F]">{appeal.sessionTitle || appeal.reason}</span>
                          <span className="mt-1 block text-xs text-[#526D8F]">Phạm vi <strong className="ml-1 text-[#1C4D8D]">{appeal.targetItemId ? 'Theo ý' : appeal.submissionId || appeal.targetQuestionId ? 'Theo câu' : 'Toàn bài'}</strong></span>
                        </div>
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 @min-[34rem]:contents">
                          <div className="@max-[34rem]:empty:hidden @min-[52rem]:justify-self-center">
                            <AppealPaperBadge appeal={appeal} />
                          </div>
                          <div className="@min-[34rem]:justify-self-center">
                            <span className={getLecturerAppealChip(appeal.status)}>
                              {appeal.status === 'ASSIGNED_TO_LECTURER' ? 'Chờ chấm lại'
                                : appeal.status === 'REGRADED_BY_LECTURER' ? 'Đã chấm lại'
                                : getAppealStatusLabel(appeal.status)}
                            </span>
                          </div>
                        </div>
                        <span className={cn(
                          ds.outlineButton, ds.listRowAction, 'justify-self-end',
                          routeAppealId === appeal.id
                            ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white hover:bg-[#0F2854]'
                            : 'border-[#4988C4] bg-white text-[#1E3A5F] hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)]',
                        )}>
                          <Eye className="size-4" aria-hidden="true" />
                          {routeAppealId === appeal.id ? 'Đang xem' : 'Xem đơn'}
                        </span>
                      </div>
                    ) : <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-[#1C4D8D]">{appeal.studentCode || '—'}</span>
                      <span className={getStatusChipClass(appeal.status)}>{getAppealStatusLabel(appeal.status)}</span>
                    </div>
                    <p className="mt-2 text-sm font-semibold text-[#0F2854]">
                      {appeal.studentName || 'Sinh viên'}
                    </p>
                    <div className="mt-1.5 flex items-center gap-1.5">
                      {appeal.sessionTitle ? (
                        <span className={cn(eoUi.pillNeutral, 'max-w-full truncate')}>
                          {appeal.sessionTitle}
                        </span>
                      ) : (
                        <p className="truncate text-xs text-[#526D8F]">{appeal.reason}</p>
                      )}
                    </div>
                    </>}
                  </button>
                )
              })}
              {filteredAppeals.length === 0 && (
                <EmptyState
                  compact={!embedded}
                  icon={Gavel}
                  title="Chưa có đơn phúc khảo"
                  description="Đơn mới hoặc đơn khớp bộ lọc sẽ xuất hiện tại đây."
                />
              )}
            </div>
          )}
          {embedded && appealPageCount > 1 && <RowListPagination label="Phân trang đơn phúc khảo"
            page={currentAppealPage} pageCount={appealPageCount} onPageChange={setAppealPage} />}
        </div>

        <ExamReviewDetailSurface embedded={embedded} open={drawerOpen}
          label={studentLabel} onClose={closeReview} bodyClassName="bg-white p-0"
          header={selected && <>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <p className={overlay.eyebrow}>Phúc khảo{appealIndex >= 0 && ' · ' + (appealIndex + 1) + '/' + filteredAppeals.length}</p>
                  <span className={getLecturerAppealChip(selected.status)}>{getAppealStatusLabel(selected.status)}</span>
                </div>
                <h2 className={cn(overlay.title, 'wrap-anywhere')}>{studentLabel}</h2>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <ReviewNavigation index={appealIndex} total={filteredAppeals.length}
                  onSelect={(index) => openAppeal(filteredAppeals[index])} />
                <button type="button" onClick={closeReview} aria-label="Đóng" className={drawerButtons.icon}><X className="size-4" /></button>
              </div>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#ADCDEE] bg-[#EFF7FF] px-3 py-1.5">
                <p className="text-xs font-bold text-[#1E3A5F]">Điểm gốc</p>
                <p className="text-lg font-black whitespace-nowrap text-[#174785] tabular-nums sm:text-xl">
                  {drawerPoints(selected.originalScore)}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#A6DCCD] bg-[#EFFBF6] px-3 py-1.5">
                <p className="text-xs font-bold text-[#155F51]">Điểm mới</p>
                <p className="text-lg font-black whitespace-nowrap text-[#076552] tabular-nums sm:text-xl">
                  {canRegradeAppeal && changedRows.length
                    ? wholeReview ? drawerPoints(preview) : <ReviewPoints points={Number(displayedScore)} maximum={scoreMaximum?.toFixed(2) ?? ''} />
                    : drawerPoints(selected.proposedScore)}
                </p>
              </div>
            </div>
          </>}
          footer={embedded && canRegradeAppeal && (
            <div className={drawerButtons.footer}>
              {wholeReview && !evidenceLoading && !answersValid && (
                <span role="alert" className="text-sm text-[#8C2836]">Chưa đủ dữ liệu câu hỏi để chốt điểm.</span>
              )}
              <button type="button" className={drawerButtons.primary} disabled={busy || !scoreMaximum || (wholeReview && !answersValid)} onClick={() => setRegradeId(selected.id)}>
                <Gavel className="size-4" aria-hidden="true" /> Hoàn tất phúc khảo
              </button>
            </div>
          )}>
        {selected ? (
          <>
          <div className="space-y-4">
            <section key={embedded ? selected.id : undefined} className={embedded ? undefined : eoUi.card}>
              {!embedded && <div className={cn(eoUi.cardHeader, 'flex flex-wrap items-center justify-between gap-2')}>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className={eoUi.cardTitle}>
                      Chi tiết đơn #{selected.id.slice(-8)}
                      {selected.studentCode ? ` · ${selected.studentCode}` : ''}
                    </h3>
                    <span className={getStatusChipClass(selected.status)}>
                      {getAppealStatusLabel(selected.status)}
                    </span>
                  </div>
                  <p className={eoUi.cardHint}>
                    {selected.studentName} · {selected.studentCode}
                  </p>
                </div>
              </div>}
              <div className={cn('space-y-4', embedded ? 'p-4 sm:px-5' : 'p-5')}>
                {embedded ? (
                  <div className="relative space-y-2 pb-4 after:absolute after:inset-x-[-16px] after:bottom-0 after:h-px after:bg-[#9EB7D2] sm:after:inset-x-[-20px]">
                    <div className="flex flex-wrap items-center gap-2">
                      {!scopedAppeal && <span className={ds.infoChip}>Toàn bài</span>}
                      <h3 className="text-sm font-semibold wrap-anywhere text-[#1E3A5F]">{selected.sessionTitle || 'Đơn phúc khảo'}</h3>
                    </div>
                    <div className="rounded-xl border border-[#C5D9EB] bg-[#F4FBFD] px-3 py-2">
                      <h4 className="text-sm font-bold text-[#0F2854]">Lý do phúc khảo</h4>
                      <p className="mt-1 text-[15px] font-medium leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#182230]">{selected.reason}</p>
                    </div>
                    <AppealPaperBadge appeal={selected} evidence={evidence} detailed />
                    {selected.reviewNotes && <p className="text-sm whitespace-pre-wrap wrap-anywhere text-[#1E3A5F]"><strong>Biên bản chấm lại</strong><br />{selected.reviewNotes}</p>}
                    {selected.decisionNotes?.trim() && selected.decisionNotes.trim() !== (selected.reviewNotes ?? '').trim() && <p className="text-sm whitespace-pre-wrap wrap-anywhere text-[#1E3A5F]"><strong>Kết quả / nhận xét phúc khảo</strong><br />{selected.decisionNotes}</p>}
                  </div>
                ) : <>
                <ol aria-label="Tiến trình phúc khảo 3 bước" className="flex flex-wrap gap-2">
                  {APPEAL_STEPS.map((step, index) => {
                    const completed = index <= currentStepIndex
                    const isCurrent = index === currentStepIndex
                    return (
                      <li
                        key={step.key}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-full border-[1.5px] px-2.5 py-1 text-xs leading-snug font-semibold transition',
                          isCurrent
                            ? 'border-[#1C4D8D] bg-[#E3F1FD] text-[#0F2854] shadow-[0_0_0_2px_rgba(28,77,141,0.12)]'
                            : completed
                              ? 'border-[#7BA8D6] bg-[#EFF7FE] text-[#154580]'
                              : 'border-[#8AB4DC] bg-white text-[#3A5A80]',
                        )}
                      >
                        <CheckCircle2
                          className={cn(
                            'size-3.5 shrink-0',
                            completed ? 'text-[#1C4D8D]' : 'text-[#9EB7D2]',
                          )}
                          aria-hidden="true"
                        />
                        <span>{step.label}</span>
                      </li>
                    )
                  })}
                </ol>

                <div
                  className={cn(
                    eoUi.subCard,
                    selected.proposedScore != null && eoUi.focusSuccess,
                    'p-4 text-sm leading-relaxed text-[#314C70]',
                  )}
                >
                  <div className="mb-2.5 flex flex-wrap items-center gap-2">
                    <span
                      className={scopedAppeal ? eoUi.pillWarning : eoUi.pillBrand}
                    >
                      {appealScopeBadgeLabel}
                    </span>
                    {scopedAppeal && typeof appealedEffectiveMaxPoints === 'number' ? (
                      <span className={eoUi.pillSuccess}>
                        Trọng số câu: {appealedEffectiveMaxPoints.toFixed(2)} đ
                      </span>
                    ) : null}
                  </div>
                  <p>
                    <strong className="font-semibold text-[#0F2854]">Kỳ thi:</strong>{' '}
                    {selected.sessionTitle || '—'}
                  </p>
                  <p className="mt-1.5">
                    <strong className="font-semibold text-[#0F2854]">Lý do khiếu nại:</strong>{' '}
                    {selected.reason}
                  </p>
                  <p className="mt-2 tabular-nums">
                    <strong className="font-semibold text-[#0F2854]">
                      {scopedAppeal ? 'Điểm gốc (thang 10 câu):' : 'Điểm gốc (tổng bài):'}
                    </strong>{' '}
                    {selected.originalScore ?? '—'} ·{' '}
                    <strong className="font-semibold text-[#0F2854]">Điểm chấm lại:</strong>{' '}
                    <span
                      className={cn(
                        selected.proposedScore != null && 'font-bold text-[#126E57]',
                      )}
                    >
                      {selected.proposedScore ?? '—'}
                    </span>{' '}
                    · <strong className="font-semibold text-[#0F2854]">Trạng thái:</strong>{' '}
                    {getAppealStatusLabel(selected.status)}
                  </p>
                  {selected.assignedTo && selected.assignedToName ? (
                    <p className="mt-2">
                      <strong className="font-semibold text-[#0F2854]">
                        Giảng viên chấm lại độc lập:
                      </strong>{' '}
                      {selected.assignedToName}
                    </p>
                  ) : null}
                  {selected.reviewNotes ? (
                    <p className="mt-2 whitespace-pre-wrap">
                      <strong className="font-semibold text-[#0F2854]">
                        Biên bản chấm lại của Giảng viên:
                      </strong>{' '}
                      {selected.reviewNotes}
                    </p>
                  ) : null}
                  {selected.decisionNotes?.trim() && selected.decisionNotes.trim() !== (selected.reviewNotes ?? '').trim() ? (
                    <p className="mt-2 whitespace-pre-wrap">
                      <strong className="font-semibold text-[#0F2854]">
                        Kết quả / nhận xét phúc khảo:
                      </strong>{' '}
                      {selected.decisionNotes}
                    </p>
                  ) : null}
                </div>

                </>}
                {embedded && evidence && appealedMainSub && (
                  <ReviewScopeHeader>
                    {(appealedMainSub.sectionTitle || appealedMainSub.sectionOrderIndex != null) && (
                      <span className="font-semibold text-[#174785]">{formatSectionHeading(appealedMainSub.sectionOrderIndex, appealedMainSub.sectionTitle)}</span>
                    )}
                    <span className={ds.infoChip}>{appealedItemLabel}</span>
                  </ReviewScopeHeader>
                )}
                {embedded && evidence && !scopedAppeal && evidenceMainSubs.length > 1 && (
                  <ReviewTabs mainSubmissions={reviewSubs}
                    activeSub={findReviewSubmission(reviewSubs, selectedSubmissionId) ?? reviewSubs[0]}
                    onChange={setSelectedSubmissionId} inset />
                )}
                <div className={embedded ? undefined : cn(eoUi.subCard, 'p-4')}>
                  {!embedded && <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold tracking-[0.06em] text-[#1C4D8D] uppercase">
                      <FileAudio2 className="size-4" aria-hidden="true" />
                      Bằng chứng bài thi
                      {evidence?.followUpItems && evidence.followUpItems.length > 0 ? (
                        <span className={eoUi.pillBrand}>
                          {evidence.followUpItems.length} câu phụ
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => setEvidenceDrawerOpen(true)}
                      className={cn(eoUi.btnOutline, 'h-9 text-xs', embedded && 'hidden')}
                    >
                      <FileAudio2 className="size-4" /> Mở ngăn bằng chứng đầy đủ
                    </button>
                  </div>}
                  {evidenceLoading ? (
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1E3A5F]">
                      <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
                      Đang tải dữ liệu bài thi…
                    </div>
                  ) : evidence ? (
                    (() => {
                      const mainSubs: AuditMainSubmissionItem[] = reviewSubs
                      const targetSubId = selectedSubmissionId || appealedMainSub?.submissionId || ''
                      if (embedded && scopedAppeal && !appealedMainSub) {
                        return <p role="alert">Không tải được thông tin câu hỏi của đơn phúc khảo. Vui lòng liên hệ Khảo thí.</p>
                      }
                      if (embedded && isAbsentOverrideReason(evidence.overrideReason) && !mainSubs.length) {
                        return <p className="text-sm text-[#1E3A5F]">Hệ thống ghi nhận vắng thi. Vui lòng đối chiếu thông tin tham dự với Khảo thí.</p>
                      }
                      const scopedParts = embedded && reviewTarget ? appealQuestionParts(reviewTarget, mainSubs) : []
                      const activeSub = embedded && appealedMainSub
                        ? findReviewSubmission(scopedParts, targetSubId) ?? scopedParts[0] ?? appealedMainSub
                        : findReviewSubmission(mainSubs, targetSubId) ?? mainSubs[0] ?? null
                      const parentScope = !!reviewTarget && !!scopedParts.length && !scopedParts.includes(reviewTarget)
                      const itemTarget = reviewTarget && scopedParts.includes(reviewTarget) ? reviewTarget.submissionId : null
                      const activeIsMissing =
                        activeSub?.answerStatus === 'MISSING' ||
                        Boolean(activeSub?.submissionId && activeSub.submissionId.startsWith('missing:'))
                      const rawActiveSubId = activeSub
                        ? activeIsMissing
                          ? null
                          : activeSub.submissionId
                        : (evidence.submissionId ?? null)
                      const activeSubId =
                        rawActiveSubId && !rawActiveSubId.startsWith('missing:')
                          ? rawActiveSubId
                          : null
                      const activeFollowUps = activeIsMissing
                        ? []
                        : filterFollowUpsForSubmission(
                            evidence.followUpItems ?? [],
                            activeSub,
                            mainSubs.length,
                          )
                      const activeAudioUrl = activeSub
                        ? activeIsMissing
                          ? null
                          : activeSub.audioR2Url
                        : evidence.audioR2Url
                      const activeAudioHash = activeSub
                        ? activeIsMissing
                          ? null
                          : activeSub.audioHashSha256
                        : evidence.audioHashSha256
                      const activeTranscript = activeSub
                        ? activeSub.transcriptWhisper
                        : evidence.transcriptWhisper
                      const activeCotTrace = activeSub ? activeSub.cotTrace : evidence.cotTrace
                      const activeDualModel = resolveDualModelGrading(
                        activeSub ? activeSub.dualModelGrading : evidence.dualModelGrading,
                        activeCotTrace,
                      )
                      const activeCleanCotTrace = activeDualModel
                        ? stripDualModelHeaderFromCotTrace(activeCotTrace)
                        : activeCotTrace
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
                        : (evidence.effectiveMaxPoints ?? evidence.maxPoints ?? null)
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
                      const activePaStatus = activeSub
                        ? activeSub.pronunciationAssessmentStatus
                        : !mainSubs.length
                          ? evidence.pronunciationAssessmentStatus
                          : null
                      const activePaEvidence = activeSub
                        ? activeSub.pronunciationAssessment
                        : !mainSubs.length
                          ? evidence.pronunciationAssessment
                          : null
                      if (embedded) {
                        const confidence = activeSub ? activeSub.confidenceScore : evidence.confidenceScore
                        const scopedEvidence = appealedMainSub ? {
                          ...evidence,
                          followUpItems: (evidence.followUpItems ?? []).filter(fu => {
                            if (fu.parentSubmissionId) return fu.parentSubmissionId === activeSub?.submissionId
                            if (mainSubs.length === 1) return !fu.examQuestionId || fu.examQuestionId === appealedMainSub.examQuestionId
                            return !!fu.examQuestionId && fu.examQuestionId === appealedMainSub.examQuestionId &&
                              mainSubs.filter(sub => sub.examQuestionId === fu.examQuestionId).length === 1
                          }),
                        } : evidence
                        return (
                          <div className="space-y-4">
                            {!questionParts(activeSub, mainSubs).length && <div className="space-y-2 empty:hidden">
                              {confidence != null && confidence < CONFIDENCE_THRESHOLD ? (
                                <div className="flex items-start gap-2 rounded-lg border border-[#F0A7AE] bg-[#FFEEF0] px-3 py-2 text-xs font-medium leading-4 text-[#8C2836]">
                                  <ShieldAlert className="size-4 shrink-0" />
                                  <p><strong>Độ tin cậy AI thấp ({formatConfidence(confidence)}).</strong> Kiểm tra phát âm hoặc chất lượng ghi âm.</p>
                                </div>
                              ) : (appealedMainSub || mainSubs.length <= 1) && confidence != null && (
                                <p className="text-xs font-semibold text-[#526D8F]">Độ tin cậy AI · {formatConfidence(confidence)}</p>
                              )}
                            </div>}
                            {parentScope && canRegradeAppeal && scopedRow && (
                              <button type="button" className={drawerButtons.secondary} disabled={busy}
                                onClick={() => startEdit(scopedRow.sub.submissionId)}>
                                <Pencil className="size-3.5" aria-hidden="true" /> Chỉnh điểm {scopedRow.label}
                              </button>
                            )}
                            <ReviewAnswer onReloadEvidence={() => setEvidenceReload(key => key + 1)}
                              allowMissingEdit draftIds={draftIds}
                              onEditPart={canRegradeAppeal && !busy && !parentScope && editableRows.length ? startEdit : undefined}
                              onPartChange={setSelectedSubmissionId} showFinal targetId={itemTarget} key={activeTimelineScopeKey} activeCandidate={scopedEvidence} activeSub={activeSub} parentQuestion={appealedMainSub}
                              mainSubmissions={mainSubs} activeMaxPoints={activeMaxPoints} embedded enableKeyboardShortcuts={!editing && !regradeOpen && !confirmDecisionOpen && !confirmBatchAssignOpen && !pendingChange} />
                          </div>
                        )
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
                                  scopedAppeal &&
                                  sub.submissionId === appealedMainSub?.submissionId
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
                                      setFollowUpSeekState(null)
                                      setTimelineSelection({ scopeKey: '', markerIndex: null })
                                    }}
                                    className={cn(
                                      'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-bold transition',
                                      isActiveTab
                                        ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white hover:bg-[#0F2854]'
                                        : isAppealedTarget
                                          ? 'border-[#d4a017] bg-[#fff8e6] text-[#8d6118] hover:border-[#1C4D8D]'
                                          : 'border-[#7AA5D2] bg-[#EDF5FD] text-[#0F2854] hover:border-[#1C4D8D]',
                                    )}
                                  >
                                    <span>{formatSubmissionTabLabel(sub, idx)}</span>
                                    {isAppealedTarget ? (
                                      <span
                                        className={cn(
                                          'rounded-md px-1.5 py-0.5 text-[10px] font-semibold',
                                          isActiveTab
                                            ? 'bg-amber-50 text-amber-800'
                                            : 'bg-amber-100 text-amber-900',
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

                          {wholeReview && activeSub && (
                            <button type="button" className={drawerButtons.secondary} disabled={busy}
                              onClick={() => startEdit(activeSub.submissionId)}>
                              <Pencil className="size-3.5" aria-hidden="true" /> Chỉnh điểm {activeSubLabel}
                            </button>
                          )}
                          {(activeSectionTitle ||
                            activeQuestionTypeName ||
                            (activeArchetype && activeArchetype !== 'ORAL_STANDARD') ||
                            typeof activeMaxPoints === 'number') && (
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              {activeSectionTitle ? (
                                <span className={eoUi.pillBrand}>
                                  {formatSectionHeading(activeSectionOrder, activeSectionTitle)}
                                </span>
                              ) : null}
                              {activeQuestionTypeName ? (
                                <span className={eoUi.pillBrand}>{activeQuestionTypeName}</span>
                              ) : null}
                              {activeArchetype && activeArchetype !== 'ORAL_STANDARD' ? (
                                <span className={eoUi.pillBrand}>
                                  {getArchetypeMeta(activeArchetype).shortLabel}
                                </span>
                              ) : null}
                              {activeGradingMode && activeGradingMode !== 'TRANSCRIPT_RUBRIC' ? (
                                <span className={eoUi.pillNeutral}>
                                  {getGradingModeMeta(activeGradingMode).shortLabel}
                                </span>
                              ) : null}
                              {typeof activeMaxPoints === 'number' ? (
                                <span className={eoUi.pillSuccess}>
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
                            <div className="rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#EDF5FD] p-3 text-xs text-[#1E3A5F]">
                              <p className="font-bold text-[#0F2854]">
                                {activeSubLabel ?? 'Câu hỏi chính'}
                                {activeQuestionTitle ? `: ${activeQuestionTitle}` : ''}
                              </p>
                              {activeQuestionContent ? (
                                <div className="mt-1 whitespace-pre-wrap leading-relaxed">
                                  <ExamPrompt type={activeSub?.archetypeCode} config={activeSub?.reviewConfigJson} text={activeQuestionContent} />
                                </div>
                              ) : null}
                              {activeQuestionImageUrl ? (
                                <QuestionImage
                                  imageUrl={activeQuestionImageUrl}
                                  imageAlt={activeQuestionImageDesc}
                                  className="mt-2"
                                />
                              ) : null}
                              {activeSub?.questionItemId || activeSub?.questionItemPrompt ? (
                                <div className="mt-2 space-y-1.5 rounded-lg border border-[#4988C4]/25 bg-white p-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <strong className="text-[#0F2854]">
                                      {activeSub.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Câu hỏi con #'} {activeSub.questionItemOrderIndex ?? 1}
                                    </strong>
                                    {typeof activeSub.questionItemWeight === 'number' ? (
                                      <span className={eoUi.pillBrand}>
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
                                ticketId={activeIsMissing ? null : evidence.ticketId}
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
                              {(activePaEvidence ||
                                (activePaStatus && activePaStatus !== 'NOT_ENABLED')) && (
                                <PronunciationAssessmentPanel
                                  compact
                                  assessment={activePaEvidence}
                                  status={activePaStatus}
                                  maxWordPoints={activeMaxPoints}
                                  onSeekToMs={
                                    activeAudioUrl
                                      ? (offsetMs) => {
                                          pendingInlineScrollRef.current = true
                                          inlineSeekNonceRef.current += 1
                                          setWaveformSeekState({
                                            scopeKey: activeTimelineScopeKey,
                                            timeSec: Math.max(0, offsetMs / 1000),
                                            nonce: inlineSeekNonceRef.current,
                                            autoPlay: true,
                                          })
                                        }
                                      : undefined
                                  }
                                />
                              )}
                            </div>
                          )}
                          <div className="grid gap-3 text-xs text-[#1E3A5F] sm:grid-cols-2">
                            <ReviewContext key={activeSub?.submissionId} row={activeSub} />
                {activeIsTextWriting ? (
                              <div className="rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#EDF5FD] p-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="flex items-center gap-1.5 font-bold text-[#0F2854]">
                                    <FileText className="size-3.5 text-[#14765e]" aria-hidden="true" />
                                    Bài viết của thí sinh
                                  </p>
                                  <span className={eoUi.pillSuccess}>
                                    {countWords(activeWrittenAnswerText ?? '')} từ
                                  </span>
                                </div>
                                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#0F2854]">
                                  {activeWrittenAnswerText?.trim() ||
                                    'Thí sinh chưa nhập nội dung bài viết.'}
                                </p>
                              </div>
                            ) : (
                              <div className="rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#EDF5FD] p-3">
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
                            <div className="space-y-2 rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#EDF5FD] p-3">
                              <p className="font-bold text-[#0F2854]">
                                Điểm AI: {activeAi ?? '—'} · Điểm cuối: {activeFinal ?? '—'}
                              </p>
                              {activeDualModel && (
                                <DualModelScoreCard
                                  summary={activeDualModel}
                                  maxPoints={activeMaxPoints}
                                />
                              )}
                              {(activeCleanCotTrace || !activeDualModel) && (
                                <p className="mt-1 whitespace-pre-wrap leading-relaxed">
                                  {activeCleanCotTrace || 'Chưa có phân tích chấm điểm của AI.'}
                                </p>
                              )}
                            </div>
                          </div>
                          {activeFollowUps.length > 0 ? (
                            <div className="space-y-2 rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#EDF5FD] p-3 text-xs text-[#1E3A5F]">
                              <p className="flex items-center gap-1.5 font-bold text-[#1C4D8D]">
                                <MessageSquareQuote className="size-3.5" aria-hidden="true" />
                                Câu hỏi phụ đi kèm ({activeFollowUps.length})
                              </p>
                              <div className="space-y-2">
                                {activeFollowUps.map((fu) => {
                                  const fuDualModel = resolveDualModelGrading(
                                    fu.dualModelGrading,
                                    fu.cotTrace,
                                  )
                                  const fuCleanCot = fuDualModel
                                    ? stripDualModelHeaderFromCotTrace(fu.cotTrace)
                                    : fu.cotTrace
                                  return (
                                  <article
                                    key={fu.submissionId}
                                    className="space-y-1.5 rounded-lg border-[1.5px] border-[#6897C8] bg-white p-2.5 shadow-2xs"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <strong className="text-[#0F2854]">
                                        Câu phụ #{fu.followUpIndex}
                                      </strong>
                                      <span className={eoUi.pillBrand}>
                                        AI: {fu.aiScore === null ? '—' : fu.aiScore.toFixed(1)} · Chốt:{' '}
                                        {fu.finalScore === null ? '—' : fu.finalScore.toFixed(1)}
                                      </span>
                                    </div>
                                    {fuDualModel && <DualModelScoreCard summary={fuDualModel} compact />}
                                    {fu.followUpPrompt ? (
                                      <p className="font-semibold text-[#1C4D8D]">
                                        Câu hỏi phụ: {fu.followUpPrompt}
                                      </p>
                                    ) : null}
                                    <p className="whitespace-pre-wrap leading-relaxed">
                                      <strong className="text-[#0F2854]">Trả lời:</strong>{' '}
                                      {fu.transcriptWhisper || 'Chưa có nội dung chuyển giọng nói.'}
                                    </p>
                                    {fuCleanCot ? (
                                      <p className="whitespace-pre-wrap leading-relaxed">
                                        <strong className="text-[#0F2854]">Phân tích AI:</strong>{' '}
                                        {fuCleanCot}
                                      </p>
                                    ) : null}
                                    {fu.audioR2Url ? (
                                      <div
                                        ref={(el) => {
                                          followUpWaveformRefs.current[fu.submissionId] = el
                                        }}
                                      >
                                        <WaveformPlayer
                                          key={`appeal-inline-fu-${fu.submissionId}`}
                                          audioUrl={fu.audioR2Url}
                                          hashSha256={fu.audioHashSha256}
                                          studentCode={`${evidence.studentCode}-FU${fu.followUpIndex}`}
                                          seatNumber={evidence.seatNumber}
                                          ticketId={evidence.ticketId}
                                          submissionId={fu.submissionId}
                                          timelineMarkers={fu.timelineMarkers}
                                          seekRequest={
                                            followUpSeekState?.submissionId === fu.submissionId
                                              ? {
                                                  timeSec: followUpSeekState.timeSec,
                                                  nonce: followUpSeekState.nonce,
                                                  autoPlay: followUpSeekState.autoPlay,
                                                }
                                              : null
                                          }
                                          onSeekHandled={(handledNonce) =>
                                            setFollowUpSeekState((prev) =>
                                              prev?.nonce === handledNonce ? null : prev,
                                            )
                                          }
                                          enableKeyboardShortcuts={false}
                                        />
                                      </div>
                                    ) : null}
                                    {fu.pronunciationAssessment ||
                                    (fu.pronunciationAssessmentStatus &&
                                      fu.pronunciationAssessmentStatus !== 'NOT_ENABLED') ? (
                                      <PronunciationAssessmentPanel
                                        compact
                                        assessment={fu.pronunciationAssessment}
                                        status={fu.pronunciationAssessmentStatus}
                                        maxWordPoints={activeMaxPoints}
                                        onSeekToMs={
                                          fu.audioR2Url
                                            ? (offsetMs) => {
                                                inlineSeekNonceRef.current += 1
                                                setFollowUpSeekState({
                                                  submissionId: fu.submissionId,
                                                  timeSec: Math.max(0, offsetMs / 1000),
                                                  nonce: inlineSeekNonceRef.current,
                                                  autoPlay: true,
                                                })
                                                scrollElementIntoViewNearest(
                                                  followUpWaveformRefs.current[fu.submissionId],
                                                )
                                              }
                                            : undefined
                                        }
                                      />
                                    ) : null}
                                  </article>
                                  )
                                })}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      )
                    })()
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-[#1E3A5F]">
                      <p role="status">{evidenceError || 'Chưa có dữ liệu bài thi cho đơn này.'}</p>
                      {evidenceError && (
                        <button type="button" className={cn(ds.outlineButton, ds.listRowAction)}
                          onClick={() => setEvidenceReload(key => key + 1)}>
                          <RefreshCw className="size-3.5" aria-hidden="true" /> Tải lại
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {!embedded && (canAssignAppeal || canDecideAppeal || canRegradeAppeal ? (
                  <>
                    {(canDecideAppeal || canRegradeAppeal) && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        {canDecideAppeal && (
                          <label className="grid gap-1 text-xs font-semibold text-[#314C70]">
                            Quyết định của Khảo thí
                            <select
                              className={eoUi.selectField}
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
                        {wholeReview ? scoreSummary : <label className={fieldLabelClass(Boolean(scoreError))}>
                          {scopedAppeal
                            ? appealedItemLabel != null
                              ? `Điểm chấm lại (${appealedItemLabel} — thang 10)`
                              : 'Điểm chấm lại (riêng câu phúc khảo — thang 10)'
                            : 'Điểm chấm lại (tổng điểm quy đổi 10.00)'}
                          <input
                            type="number"
                            min="0"
                            max="10"
                            step="0.1"
                            readOnly={canDecideAppeal && !canRegradeAppeal}
                            disabled={canDecideAppeal && !canRegradeAppeal}
                            className={cn(
                              eoUi.inputField,
                              'mt-1',
                              canDecideAppeal && !canRegradeAppeal && 'bg-[#F3F8FD] text-[#314C70]',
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
                            <p className="mt-1 text-[11px] font-medium text-[#526D8F]">
                              Điểm đề xuất do giảng viên chấm lại khóa cố định (Khảo thí chỉ phê duyệt hoặc giữ điểm gốc).
                            </p>
                          ) : scopedAppeal ? (
                            <p className="mt-1 text-[11px] font-medium text-[#526D8F]">
                              Nhập điểm thang 10 cho riêng câu hỏi bị phúc khảo; khi bạn gửi biên bản, hệ thống sẽ tự động tính lại tổng điểm quy đổi theo trọng số đề và chốt điểm phúc khảo.
                            </p>
                          ) : null}
                          <FieldError message={scoreError} />
                        </label>}
                      </div>
                    )}

                    {(canDecideAppeal || canRegradeAppeal) && (
                      <div>
                        <textarea
                          className={cn(
                            eoUi.textareaField,
                            'min-h-24',
                            notesError && fieldInvalidClass,
                          )}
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

                    <div className="flex flex-wrap items-start gap-2.5">
                      {canManageAppeals && (
                        <>
                          <button
                            type="button"
                            disabled={busy || !canDecideAppeal}
                            onClick={requestDecision}
                            className={eoUi.btnPrimary}
                          >
                            <Gavel className="size-4" /> Phê duyệt quyết định cuối
                          </button>
                          <div className="min-w-[240px] flex-1">
                            <select
                              aria-label="Chọn giảng viên chấm lại độc lập"
                              className={cn(eoUi.selectField, lecturerIdError && fieldInvalidClass)}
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
                                const initialExaminerId =
                                  selectedProposalItem?.initialExaminerUserId ??
                                  selected?.initialExaminerUserId ??
                                  null
                                const isInitialExaminer =
                                  Boolean(initialExaminerId) &&
                                  summary.lecturerId === initialExaminerId
                                const isInitialAuditor =
                                  !isInitialExaminer &&
                                  Boolean(selected?.initialAuditorUserId) &&
                                  summary.lecturerId === selected?.initialAuditorUserId
                                const isCourseStudentCapReached = summary.remainingCourseStudentQuota === 0
                                const isAtQuota =
                                  isCourseStudentCapReached ||
                                  quota.isAtExistingCap ||
                                  (summary.existingActiveCount == null &&
                                    summary.remainingQuota == null &&
                                    quota.totalLoad >= MAX_APPEALS_PER_LECTURER)
                                return (
                                  <option
                                    key={summary.lecturerId}
                                    value={summary.lecturerId}
                                    disabled={isInitialExaminer || isInitialAuditor || isAtQuota}
                                  >
                                    {summary.lecturerName}
                                    {summary.email ? ` (${summary.email})` : ''}
                                    {typeof summary.courseStudentCount === 'number'
                                      ? ` · ${summary.courseStudentCount}/12 SV môn`
                                      : ''}{' '}
                                    · Đang giữ {quota.existingActive}/{MAX_APPEALS_PER_LECTURER} (còn{' '}
                                    {quota.remainingBeforeBatch})
                                    {isInitialExaminer
                                      ? ' · Giám khảo đầu'
                                      : isInitialAuditor
                                        ? ' · Giảng viên hậu kiểm đầu'
                                        : isCourseStudentCapReached
                                          ? ' · Đủ 12/12 SV môn'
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
                            className={eoUi.btnOutline}
                          >
                            <UserRoundCog className="size-4" /> Phân công GV chấm lại
                          </button>
                        </>
                      )}
                      {!embedded && canRegradeAppeal && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={submitRegrade}
                          className={eoUi.btnPrimary}
                        >
                          <Gavel className="size-4" /> Gửi biên bản &amp; chốt điểm
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl border-[1.5px] border-[#7AA5D2] bg-[#EDF5FD] p-3 text-xs font-semibold text-[#1C4D8D]">
                    {isInstructor
                      ? 'Đơn phúc khảo này không ở trạng thái chờ bạn chấm lại. Bạn có thể xem lại biên bản và bằng chứng ở chế độ chỉ đọc.'
                      : 'Đơn phúc khảo đang ở trạng thái chờ Giảng viên chấm lại hoặc đã hoàn tất quy trình phúc khảo.'}
                  </div>
                ))}
              </div>
            </section>
          </div>
          </>
        ) : (
          <EmptyState
            className="min-h-[320px] justify-center"
            icon={Gavel}
            title="Chưa chọn đơn"
            description="Chọn một đơn phúc khảo ở danh sách bên trái để xử lý."
          />
        )}
        </ExamReviewDetailSurface>
      </section>

      {canRegradeAppeal && editing && editRow && (
        <FormDialog title="Điều chỉnh điểm" eyebrow="Phúc khảo" icon={Pencil} size="sm" nested
          busy={busy} onClose={() => setEditing(null)} headerClassName="py-3"
          bodyClassName="space-y-3 bg-white p-4" spacing="custom"
          footer={<DialogFooter className="px-4 py-3">
            <button type="button" className={ds.outlineButton} disabled={busy} onClick={() => setEditing(null)}>Quay lại bài làm</button>
            <button type="submit" form="appeal-adjustment" className={ds.primaryButton} disabled={busy}>Lưu điểm tạm</button>
          </DialogFooter>}>
          <form id="appeal-adjustment" noValidate className="space-y-3" onSubmit={event => { event.preventDefault(); saveEdit() }}>
            <h3 className="font-bold text-[#0F2854]">{editRow.label}</h3>
            <ReviewScoreFields inputId="appeal-score" maximum={editRow.maximum} originalLabel="Điểm gốc" originalScore={editRow.initial}
              scoreLabel="Điểm sau phúc khảo" score={editing.value} scoreError={editing.error} busy={busy}
              onChange={value => setEditing({ ...editing, value, error: '' })} />
            <p className="text-sm text-[#526D8F]">Điểm chỉ được cập nhật chính thức khi bạn chốt biên bản phúc khảo.</p>
          </form>
        </FormDialog>
      )}

      {embedded && regradeOpen && !!scoreMaximum && selected && selected.id === routeAppealId && canRegradeAppeal && (
        <FormDialog
          title="Kết quả chấm lại" eyebrow="Phúc khảo" icon={Gavel} size="sm" nested
          busy={busy} onClose={() => setRegradeId(null)}
          headerClassName="py-3"
          bodyClassName="space-y-3 bg-white p-4" spacing="custom"
          footer={<DialogFooter className="px-4 py-3">
            <button type="button" className={ds.outlineButton} disabled={busy} onClick={() => setRegradeId(null)}>
              Quay lại bài làm
            </button>
            <button type="button" className={ds.primaryButton} disabled={busy || (wholeReview && !answersValid)} onClick={submitRegrade}>
              <CheckCircle2 className="size-4" aria-hidden="true" />
              {busy ? 'Đang gửi…' : 'Gửi biên bản & chốt điểm'}
            </button>
          </DialogFooter>}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold wrap-anywhere text-[#0F2854]">{studentLabel}</h3>
            <span className={ds.infoChip}>{scopedAppeal ? appealedItemLabel ?? 'Câu phúc khảo' : 'Toàn bài'}</span>
          </div>
          {scoreSummary}

          <div>
            <label htmlFor="appeal-review-notes" className="mb-1 block text-sm font-bold text-[#0F2854]">Biên bản chấm lại</label>
            <textarea id="appeal-review-notes" rows={3} disabled={busy} value={notes}
              className={cn(eoUi.inputField, 'h-auto resize-none overflow-y-auto py-2.5', notesError && fieldInvalidClass)}
              placeholder="Nêu căn cứ giữ nguyên hoặc điều chỉnh điểm…"
              aria-invalid={Boolean(notesError)}
              onChange={event => { setNotes(event.target.value); setNotesError('') }} />
            {notesError ? <FieldError message={notesError} /> : (
              <p className="mt-1 text-xs text-[#526D8F]">Tối thiểu 10 ký tự</p>
            )}
          </div>
        </FormDialog>
      )}

      {pendingChange && <ConfirmDialog variant="calm" tone="danger"
        title="Bỏ thay đổi chưa gửi?" message="Điểm sau phúc khảo và biên bản vừa nhập sẽ bị mất."
        confirmLabel="Bỏ thay đổi" cancelLabel="Tiếp tục chấm"
        onConfirm={() => { setPendingChange(null); pendingChange() }}
        onCancel={() => setPendingChange(null)} />}

      {confirmDecisionOpen && selected ? (
        <ConfirmDialog
          variant="calm"
          tone={decision === 'APPROVED' ? 'warning' : 'info'}
          eyebrow="XÁC NHẬN QUYẾT ĐỊNH PHÚC KHẢO (ĐƠN TỒN CŨ)"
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
          eyebrow="BƯỚC 2 · PHÂN CÔNG ĐỒNG LOẠT"
          title={`Phân công ${resolvedProposalAssignments.length} đơn phúc khảo cho giảng viên chấm lại?`}
          message={`Các giảng viên được chọn đều tuân thủ định mức kép (≤ 12 SV/môn/kỳ & ≤ ${MAX_APPEALS_PER_LECTURER} đơn đang xử lý) và loại trừ Giám khảo chấm ca ban đầu.`}
          confirmLabel="Xác nhận phân công hàng loạt"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={executeBatchAssign}
          onCancel={() => !busy && setConfirmBatchAssignOpen(false)}
        />
      ) : null}

      {!embedded && selected ? (
        <AppealRegradeEvidenceDrawer
          key={selected.id}
          appealId={selected.id}
          studentCode={selected.studentCode}
          studentName={selected.studentName}
          targetSubmissionId={selected.submissionId ?? null}
          targetQuestionId={selected.targetQuestionId ?? null}
          targetItemId={selected.targetItemId ?? null}
          initialEvidence={evidence}
          open={evidenceDrawerOpen}
          onClose={() => setEvidenceDrawerOpen(false)}
        />
      ) : null}
    </div>
  )
}

function RoutedAppealManagementPage(props: AppealWorkspaceProps) {
  const { appealId } = useParams<{ appealId?: string }>()
  const navigate = useNavigate()
  const location = useLocation()

  const basePath = location.pathname.startsWith('/examination-officer/appeals')
    ? '/examination-officer/appeals'
    : location.pathname.startsWith('/lecturer/appeals')
      ? '/lecturer/appeals'
      : null

  const handleNavigateToAppeal = useCallback(
    (nextAppealId: string) => {
      if (basePath) {
        const pathname = nextAppealId ? `${basePath}/${nextAppealId}` : basePath
        if (props.workspaceActive !== undefined && pathname === location.pathname) return
        navigate({ pathname,
          search: props.workspaceActive === undefined ? '' : location.search }, { replace: true })
      }
    },
    [basePath, location.pathname, location.search, navigate, props.workspaceActive],
  )

  return (
    <AppealManagementPageContent
      {...props}
      routeAppealId={appealId}
      onNavigateToAppeal={handleNavigateToAppeal}
    />
  )
}

export function AppealManagementPage(props: AppealWorkspaceProps = {}) {
  const inRouter = useInRouterContext()
  return inRouter ? <RoutedAppealManagementPage {...props} /> : <AppealManagementPageContent {...props} />
}
