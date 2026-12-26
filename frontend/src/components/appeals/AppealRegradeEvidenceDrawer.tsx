import { ReviewContext } from '@/components/question/ReviewContext'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { drawerButtons } from '@/design/drawerButtons'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  FileAudio2,
  FileText,
  LoaderCircle,
  MessageSquareQuote,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { appealsService } from '@/services/appeals.service'
import type {
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
} from '@/types/officialExam.types'
import { WaveformPlayer, type WaveformSeekRequest } from '@/components/audio/WaveformPlayer'
import { PronunciationAssessmentPanel } from '@/components/audio/PronunciationAssessmentPanel'
import { HighlightedTranscript } from '@/components/audio/HighlightedTranscript'
import {
  buildRubricMarkerLookup,
  formatTimelineTime,
  normalizeCriterionId,
  resolveTranscriptHighlightTone,
  scrollElementIntoViewNearest,
} from '@/lib/evidenceTimeline'
import { QuestionImage } from '@/components/question/QuestionImage'
import { DualModelScoreCard } from '@/components/audit/DualModelScoreCard'
import {
  resolveDualModelGrading,
  stripDualModelHeaderFromCotTrace,
} from '@/lib/dualModelGrading'
import { ds } from '@/design/system'
import { formatSectionHeading } from '@/lib/examPaperAuthoring'
import {
  countWords,
  getArchetypeMeta,
  getGradingModeMeta,
  resolveSubItemMaxPointsFromGroup,
} from '@/lib/mf04V4Archetypes'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { reviewWeights } from '@/pages/lecturer/reviewWeights'

interface AppealRegradeEvidenceDrawerProps {
  appealId: string
  studentCode?: string
  studentName?: string
  targetSubmissionId?: string | null
  targetQuestionId?: string | null
  targetItemId?: string | null
  initialEvidence?: AuditEvidenceItem | null
  open: boolean
  onClose: () => void
}

const TICKET_STATUS_LABELS: Record<string, string> = {
  SCHEDULED: 'Đã xếp lịch',
  IN_PROGRESS: 'Đang làm bài',
  SUBMITTED: 'Đã nộp bài',
  AI_GRADED: 'AI đã chấm',
  AUDITED: 'Đã hậu kiểm',
  PUBLISHED: 'Đã công bố điểm',
  LOCKED: 'Đã khóa bài thi',
}

function formatTicketStatus(status: string): string {
  return TICKET_STATUS_LABELS[status.trim().toUpperCase()] ?? status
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

function getEvidenceItemKey(sub: AuditMainSubmissionItem): string {
  return sub.submissionId || `missing:${sub.examQuestionId}:${sub.questionItemId ?? ''}`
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

export function AppealRegradeEvidenceDrawer({
  appealId,
  studentCode,
  studentName,
  targetSubmissionId = null,
  targetQuestionId = null,
  targetItemId = null,
  initialEvidence = null,
  open,
  onClose,
}: AppealRegradeEvidenceDrawerProps) {
  const [loadedState, setLoadedState] = useState<{
    appealId: string
    item: AuditEvidenceItem | null
  }>({ appealId: '', item: null })
  const [selectedSubState, setSelectedSubState] = useState<{
    appealId: string
    submissionId: string
  }>({ appealId: '', submissionId: '' })
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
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
  const loadEpochRef = useRef(0)
  const attemptedAppealIdRef = useRef<string | null>(null)
  const loadedAppealIdRef = useRef<string | null>(null)
  const waveformContainerRef = useRef<HTMLDivElement>(null)
  const followUpWaveformRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const rubricTableRef = useRef<HTMLDivElement>(null)
  const pendingScrollTargetRef = useRef<'waveform' | 'criterion' | null>(null)
  const seekNonceRef = useRef(0)

  const evidence =
    loadedState.appealId === appealId ? loadedState.item : initialEvidence

  const loadEvidence = useCallback(async () => {
    if (!open || !appealId || typeof appealsService.getEvidence !== 'function') return
    attemptedAppealIdRef.current = appealId
    const epoch = ++loadEpochRef.current
    setLoading(true)
    setError('')
    try {
      const item = await appealsService.getEvidence(appealId)
      if (epoch !== loadEpochRef.current) return
      loadedAppealIdRef.current = appealId
      setLoadedState({ appealId, item })
    } catch (loadError) {
      if (epoch !== loadEpochRef.current) return
      if (loadedAppealIdRef.current === appealId) {
        loadedAppealIdRef.current = null
      }
      setLoadedState({ appealId, item: null })
      setError(
        userMessage(
          loadError,
          'Không thể tải bằng chứng âm thanh và lập luận AI cho đơn phúc khảo này.',
        ),
      )
    } finally {
      if (epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [appealId, open])

  useEffect(() => {
    if (!open) {
      loadEpochRef.current += 1
      attemptedAppealIdRef.current = null
      return
    }
    if (initialEvidence && loadedAppealIdRef.current !== appealId) {
      return
    }
    if (loadedAppealIdRef.current === appealId || attemptedAppealIdRef.current === appealId) {
      return
    }
    const timer = window.setTimeout(() => {
      attemptedAppealIdRef.current = appealId
      void loadEvidence()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [appealId, initialEvidence, loadEvidence, open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setWaveformSeekState(null)
        setFollowUpSeekState(null)
        setTimelineSelection({ scopeKey: '', markerIndex: null })
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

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
  }, [appealId, timelineSelection.scopeKey, timelineSelection.markerIndex, timelineSelection.nonce, waveformSeekState?.nonce])

  if (!open) return null

  const mainSubmissions = evidence
    ? reviewWeights([...(evidence.mainSubmissions ?? []), ...(evidence.missingQuestions ?? [])]).sort(
        (a, b) => a.orderIndex - b.orderIndex || (a.questionItemOrderIndex ?? 0) - (b.questionItemOrderIndex ?? 0),
      )
    : []
  const scopedAppeal = Boolean(targetSubmissionId || targetQuestionId)
  const appealedSub = targetQuestionId
    ? (mainSubmissions.find(
        (sub) =>
          sub.examQuestionId === targetQuestionId &&
          (sub.questionItemId ?? null) === (targetItemId ?? null),
      ) ?? null)
    : targetSubmissionId
      ? (mainSubmissions.find((sub) => sub.submissionId === targetSubmissionId) ?? null)
      : null
  const scopedSelectedSubmissionId =
    selectedSubState.appealId === appealId ? selectedSubState.submissionId : ''
  const defaultTargetKey = appealedSub
    ? getEvidenceItemKey(appealedSub)
    : targetSubmissionId || ''
  const effectiveSubmissionKey = scopedSelectedSubmissionId || defaultTargetKey
  const activeSub: AuditMainSubmissionItem | null =
    mainSubmissions.length > 0
      ? (mainSubmissions.find((sub) => getEvidenceItemKey(sub) === effectiveSubmissionKey) ??
        appealedSub ??
        mainSubmissions[0])
      : null
  const appealedOrderIndex = appealedSub
    ? appealedSub.orderIndex || mainSubmissions.indexOf(appealedSub) + 1
    : null
  const appealedItemLabel =
    appealedOrderIndex != null
      ? appealedSub?.questionItemOrderIndex != null
        ? `Câu ${appealedOrderIndex} · ${appealedSub.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Ý'} ${appealedSub.questionItemOrderIndex}`
        : `Câu ${appealedOrderIndex}`
      : null

  const activeIsMissing = activeSub?.answerStatus === 'MISSING'
  const activeSubmissionId = activeSub
    ? activeIsMissing
      ? null
      : activeSub.submissionId
    : (evidence?.submissionId ?? null)
  const activeAudioUrl = activeSub
    ? activeIsMissing
      ? null
      : activeSub.audioR2Url
    : (evidence?.audioR2Url ?? null)
  const activeAudioHash = activeSub
    ? activeIsMissing
      ? null
      : activeSub.audioHashSha256
    : (evidence?.audioHashSha256 ?? null)
  const activeQuestionTitle = activeSub ? activeSub.questionTitle : (evidence?.questionTitle ?? null)
  const activeQuestionContent = activeSub
    ? activeSub.questionContent
    : (evidence?.questionContent ?? null)
  const activeQuestionImageUrl = activeSub
    ? activeSub.questionImageUrl
    : (evidence?.questionImageUrl ?? null)
  const activeQuestionImageDescription = activeSub
    ? activeSub.questionImageDescription
    : (evidence?.questionImageDescription ?? null)
  const activeTranscript = activeSub
    ? activeSub.transcriptWhisper
    : (evidence?.transcriptWhisper ?? null)
  const activeCotTrace = activeSub ? activeSub.cotTrace : (evidence?.cotTrace ?? null)
  const activeDualModel = resolveDualModelGrading(
    activeSub ? activeSub.dualModelGrading : (evidence?.dualModelGrading ?? null),
    activeCotTrace,
  )
  const activeCleanCotTrace = activeDualModel
    ? stripDualModelHeaderFromCotTrace(activeCotTrace)
    : activeCotTrace
  const activeSectionTitle = activeSub ? activeSub.sectionTitle : (evidence?.sectionTitle ?? null)
  const activeSectionOrderIndex = activeSub
    ? activeSub.sectionOrderIndex
    : (evidence?.sectionOrderIndex ?? null)
  const activeQuestionTypeName = activeSub
    ? activeSub.questionTypeName
    : (evidence?.questionTypeName ?? null)
  const activeArchetype = activeSub?.archetypeCode ?? null
  const activeGradingMode = activeSub?.gradingMode ?? null
  const activeWrittenAnswerText = activeSub?.writtenAnswerText ?? null
  const activeIsTextWriting = isTextWritingSubmission(activeSub, activeAudioUrl)
  const activeSubLabel = activeSub
    ? formatSubmissionTabLabel(activeSub, Math.max(0, mainSubmissions.indexOf(activeSub)))
    : null
  const activeMaxPoints = activeSub
    ? resolveSubItemMaxPointsFromGroup(activeSub, mainSubmissions)
    : (evidence?.maxPoints ?? null)
  const activeAiScore = activeSub ? activeSub.aiScore : (evidence?.aiScore ?? null)
  const activeFinalScore = activeSub ? activeSub.finalScore : (evidence?.finalScore ?? null)
  const activeWeightedAi = activeSub
    ? activeSub.weightedAiScore
    : (evidence?.weightedAiScore ?? null)
  const activeWeightedFinal = activeSub
    ? activeSub.weightedFinalScore
    : (evidence?.weightedFinalScore ?? null)
  const activeCriterionDetails = activeSub
    ? (activeSub.criterionDetails ?? [])
    : (evidence?.criterionDetails ?? [])
  const activeTimelineMarkers = activeSub
    ? (activeSub.timelineMarkers ?? [])
    : (evidence?.timelineMarkers ?? [])
  const activeTimelineScopeKey = `${appealId}:${activeSubmissionId ?? ''}:${activeSub?.questionItemId ?? ''}`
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

  const handleWaveformSeekHandled = (handledNonce: number) => {
    setWaveformSeekState((prev) => (prev?.nonce === handledNonce ? null : prev))
  }

  const handleCloseDrawer = () => {
    setWaveformSeekState(null)
    setFollowUpSeekState(null)
    setTimelineSelection({ scopeKey: '', markerIndex: null })
    onClose()
  }

  const rawMainPronunciationStatus =
    activeSub?.pronunciationAssessmentStatus ??
    (!mainSubmissions.length ? evidence?.pronunciationAssessmentStatus : null) ??
    null
  const shownMainPronunciationStatus =
    rawMainPronunciationStatus === 'NOT_ENABLED' ? null : rawMainPronunciationStatus
  const ticketTotalAi = evidence ? (evidence.ticketTotalAiScore ?? evidence.aiScore) : null
  const ticketTotalFinal = evidence ? (evidence.ticketTotalFinalScore ?? evidence.finalScore) : null
  const followUps = evidence
    ? filterFollowUpsForSubmission(evidence.followUpItems ?? [], activeSub, mainSubmissions.length)
    : []

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#0F2854]/35 backdrop-blur-[1px]"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) handleCloseDrawer()
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Hồ sơ bằng chứng phúc khảo"
        className="flex h-full w-full max-w-2xl flex-col border-l border-[#9EB7D2] bg-white shadow-[-16px_0_40px_rgba(15,40,84,0.18)]"
      >
        <header className="flex items-start justify-between gap-3 border-b border-[#CBD8E6] bg-[#F4FBFD] px-5 py-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-[#1C4D8D] uppercase">
              <FileAudio2 className="size-3.5" aria-hidden="true" />
              Hồ sơ bằng chứng bài thi
            </p>
            <h2 className="mt-1 truncate text-base font-black text-[#0F2854]">
              {evidence?.studentCode || studentCode || 'Thí sinh'}
              {evidence?.fullName || studentName
                ? ` · ${evidence?.fullName || studentName}`
                : ''}
            </h2>
            {evidence ? (
              <p className="mt-0.5 text-xs text-[#1E3A5F]">
                Ghế #{String(evidence.seatNumber).padStart(2, '0')} · Trạng thái:{' '}
                {formatTicketStatus(evidence.status)}
              </p>
            ) : null}
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span
                className={
                  scopedAppeal
                    ? cn(ds.infoChip, 'border-[#e6c47a] bg-[#fff8e6] text-[#8d6118]')
                    : ds.infoChip
                }
              >
                {scopedAppeal
                  ? appealedItemLabel != null
                    ? `Phúc khảo riêng ${appealedItemLabel} — thang 10`
                    : 'Phúc khảo riêng 1 câu — thang 10'
                  : 'Phúc khảo toàn bài — tổng điểm quy đổi 10.00'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <RefreshButton
              label="Tải lại bằng chứng phúc khảo"
              onClick={() => void loadEvidence()}
              busy={loading}
              className={drawerButtons.icon}
            />
            <button
              type="button"
              onClick={handleCloseDrawer}
              className={drawerButtons.icon}
              aria-label="Đóng ngăn bằng chứng"
            >
              <X className="size-4" />
            </button>
          </div>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 text-xs font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-7 animate-spin text-[#1C4D8D]" />
              <span>Đang tải bản ghi âm, nội dung chuyển giọng nói và nhận xét AI…</span>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-xs font-semibold text-[#a43d4b]"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={() => void loadEvidence()}
                className={drawerButtons.secondary}
              >
                <RefreshCw className="size-3.5" /> Thử lại
              </button>
            </div>
          ) : evidence ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
                  <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                    {mainSubmissions.length > 1 ? 'Tổng AI vé' : 'Điểm AI'}
                  </p>
                  <strong className="mt-1 block font-mono text-xl font-black text-[#0F2854]">
                    {ticketTotalAi === null ? '—' : ticketTotalAi.toFixed(1)}
                  </strong>
                </div>
                <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
                  <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">
                    {mainSubmissions.length > 1 ? 'Tổng điểm vé' : 'Điểm hiện tại'}
                  </p>
                  <strong className="mt-1 block font-mono text-xl font-black text-[#1C4D8D]">
                    {ticketTotalFinal === null ? '—' : ticketTotalFinal.toFixed(1)}
                  </strong>
                </div>
                <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
                  <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Độ tin cậy AI</p>
                  <strong className="mt-1 block font-mono text-xl font-black text-[#0f765b]">
                    {evidence.confidenceScore === null
                      ? '—'
                      : `${Math.round(evidence.confidenceScore * 100)}%`}
                  </strong>
                </div>
              </div>

              {mainSubmissions.length > 1 ? (
                <div className="rounded-xl border border-[#9EB7D2] bg-[#F8FBFD] p-3">
                  <p className="mb-2 text-xs font-bold text-[#1E3A5F]">
                    Chọn câu hỏi trong bài thi ({mainSubmissions.length} câu)
                  </p>
                  <div
                    role="tablist"
                    aria-label="Danh sách câu hỏi trong hồ sơ phúc khảo"
                    className="flex flex-wrap gap-2"
                  >
                    {mainSubmissions.map((sub, idx) => {
                      const subKey = getEvidenceItemKey(sub)
                      const isSelected = activeSub ? getEvidenceItemKey(activeSub) === subKey : false
                      const isAppealedTarget = Boolean(appealedSub) && getEvidenceItemKey(appealedSub!) === subKey
                      const subScore = sub.finalScore ?? sub.aiScore
                      const subMaxPts = resolveSubItemMaxPointsFromGroup(sub, mainSubmissions)
                      return (
                        <button
                          key={subKey}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => {
                            setSelectedSubState({ appealId, submissionId: subKey })
                            setWaveformSeekState(null)
                            setFollowUpSeekState(null)
                            setTimelineSelection({ scopeKey: '', markerIndex: null })
                          }}
                          className={cn(
                            'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                            isSelected
                              ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white shadow-sm'
                              : isAppealedTarget
                                ? 'border-[#d4a017] bg-[#fff8e6] text-[#8d6118] hover:border-[#1C4D8D]'
                                : 'border-[#9EB7D2] bg-white text-[#0F2854] hover:border-[#1C4D8D]',
                          )}
                        >
                          <span>{formatSubmissionTabLabel(sub, idx)}</span>
                          {isAppealedTarget ? (
                            <span
                              className={cn(
                                'rounded-full px-1.5 py-0.5 text-[10px] font-extrabold',
                                isSelected
                                  ? 'bg-[#fff4df] text-[#8d6118]'
                                  : 'bg-[#fde9b8] text-[#7a500c]',
                              )}
                            >
                              Phúc khảo
                            </span>
                          ) : null}
                          {typeof subMaxPts === 'number' ? (
                            <span
                              className={cn(
                                'font-mono text-[11px]',
                                isSelected ? 'text-[#BDE8F5]' : 'text-[#1E3A5F]',
                              )}
                            >
                              ({subMaxPts.toFixed(2)}đ)
                            </span>
                          ) : null}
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
                        </button>
                      )
                    })}
                  </div>
                </div>
              ) : null}

              {(activeSectionTitle ||
                activeQuestionTypeName ||
                activeMaxPoints != null ||
                activeSub) && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white p-3 text-xs">
                  {activeSectionTitle ? (
                    <span className={ds.infoChip}>
                      {formatSectionHeading(activeSectionOrderIndex, activeSectionTitle)}
                    </span>
                  ) : null}
                  {activeQuestionTypeName ? (
                    <span className={ds.infoChip}>Loại câu: {activeQuestionTypeName}</span>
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
                    </span>
                  ) : null}
                  {activeSub ? (
                    <span className="inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D] tabular-nums">
                      {activeSubLabel}: AI{' '}
                      {activeAiScore === null ? '—' : activeAiScore.toFixed(1)}/10 · Điểm chốt{' '}
                      {activeFinalScore === null ? '—' : activeFinalScore.toFixed(1)}/10
                      {typeof activeMaxPoints === 'number' &&
                      (activeWeightedFinal != null || activeWeightedAi != null)
                        ? ` (Quy đổi ${(activeWeightedFinal ?? activeWeightedAi ?? 0).toFixed(2)}/${activeMaxPoints.toFixed(2)} đ)`
                        : ''}
                    </span>
                  ) : null}
                </div>
              )}

              {!activeIsTextWriting && (
                <>
                  <div ref={waveformContainerRef}>
                    <WaveformPlayer
                      key={`drawer-waveform-${evidence.ticketId}:${activeSubmissionId ?? ''}:${activeSub?.questionItemId ?? ''}`}
                      audioUrl={activeAudioUrl}
                      hashSha256={activeAudioHash}
                      studentCode={evidence.studentCode}
                      seatNumber={evidence.seatNumber}
                      ticketId={activeIsMissing ? null : evidence.ticketId}
                      submissionId={activeSubmissionId}
                      timelineMarkers={activeTimelineMarkers}
                      selectedMarkerIndex={selectedMarkerIndex}
                      seekRequest={activeWaveformSeekRequest}
                      enableKeyboardShortcuts={open}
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
                  {!activeIsMissing && (
                    <PronunciationAssessmentPanel
                      assessment={
                        activeSub?.pronunciationAssessment ??
                        (!mainSubmissions.length ? evidence.pronunciationAssessment : null)
                      }
                      status={shownMainPronunciationStatus}
                      maxWordPoints={activeMaxPoints}
                      onSeekToMs={
                        activeAudioUrl
                          ? (offsetMs) => {
                              pendingScrollTargetRef.current = 'waveform'
                              seekNonceRef.current += 1
                              setWaveformSeekState({
                                scopeKey: activeTimelineScopeKey,
                                timeSec: Math.max(0, offsetMs / 1000),
                                nonce: seekNonceRef.current,
                                autoPlay: true,
                              })
                            }
                          : undefined
                      }
                    />
                  )}

                  <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3 text-xs text-[#1E3A5F]">
                    <p className="flex items-center gap-1.5 font-bold text-[#0F2854]">
                      <ShieldCheck className="size-4 text-[#0f765b]" aria-hidden="true" />
                      Mã đối chiếu bản ghi âm
                    </p>
                    <p className="mt-1 break-all font-mono text-[11px] text-[#1C4D8D]">
                      {activeAudioHash || 'Chưa có mã đối chiếu.'}
                    </p>
                  </div>
                </>
              )}

              {activeQuestionTitle ||
              activeQuestionContent ||
              activeQuestionImageUrl ||
              activeSub?.questionItemPrompt ? (
                <section className="rounded-xl border border-[#CBD8E6] bg-white p-4 text-xs text-[#1E3A5F]">
                  <p className="font-bold text-[#0F2854]">
                    {activeSubLabel ?? 'Câu hỏi chính'}
                    {activeQuestionTitle ? `: ${activeQuestionTitle}` : ''}
                  </p>
                  {activeQuestionContent ? (
                    <div className="mt-1.5 whitespace-pre-wrap leading-relaxed">
                      <ExamPrompt type={activeSub?.archetypeCode} config={activeSub?.reviewConfigJson} text={activeQuestionContent} />
                    </div>
                  ) : null}
                  {activeQuestionImageUrl ? (
                    <QuestionImage
                      imageUrl={activeQuestionImageUrl}
                      imageAlt={activeQuestionImageDescription}
                      className="mt-3"
                    />
                  ) : null}
                  {activeSub?.questionItemId || activeSub?.questionItemPrompt ? (
                    <div className="mt-3 space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-[#0F2854]">
                          {activeSub.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Câu hỏi con #'} {activeSub.questionItemOrderIndex ?? 1}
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
                        <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                          <p className="text-[11px] font-bold text-[#14765e] uppercase">
                            Đáp án chuẩn
                          </p>
                          <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#0F2854]">
                            {activeSub.questionItemExpectedAnswer}
                          </p>
                        </div>
                      ) : null}
                      {activeSub.questionItemScoringNotes ? (
                        <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                          <p className="text-[11px] font-bold text-[#1C4D8D] uppercase">
                            Tiêu chí / điểm bán phần
                          </p>
                          <p className="mt-1 whitespace-pre-wrap leading-relaxed text-[#1E3A5F]">
                            {activeSub.questionItemScoringNotes}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </section>
              ) : null}

              <div className="grid gap-3 sm:grid-cols-2">
                <ReviewContext key={activeSub?.submissionId} row={activeSub} />
                {activeIsTextWriting ? (
                  <section className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4 text-xs text-[#1E3A5F]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 font-bold text-[#0F2854]">
                        <FileText className="size-3.5 text-[#14765e]" aria-hidden="true" />
                        Bài viết của thí sinh
                      </p>
                      <span className={ds.successChip}>
                        {countWords(activeWrittenAnswerText ?? '')} từ
                      </span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap leading-relaxed text-[#0F2854]">
                      {activeWrittenAnswerText?.trim() || 'Thí sinh chưa nhập nội dung bài viết.'}
                    </p>
                  </section>
                ) : (
                  <section className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4 text-xs text-[#1E3A5F]">
                    <p className="font-bold text-[#0F2854]">Nội dung chuyển giọng nói (Bài làm gốc)</p>
                    <div className="mt-2">
                      <HighlightedTranscript
                        transcript={activeTranscript}
                        emptyMessage={
                          activeIsMissing
                            ? 'Thí sinh bỏ trống câu/ý này (chưa có câu trả lời hoặc bản ghi âm).'
                            : 'Chưa có nội dung chuyển giọng nói.'
                        }
                        highlightQuote={selectedTimelineMarker?.quote ?? null}
                        highlightLabel={selectedTimelineMarker?.label ?? null}
                        highlightTone={activeTranscriptHighlightTone}
                        onHighlightClick={
                          selectedMarkerIndex !== null
                            ? () => jumpToTimelineMarker(selectedMarkerIndex)
                            : undefined
                        }
                        className="leading-relaxed"
                      />
                    </div>
                  </section>
                )}

                <section className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-4 text-xs text-[#1E3A5F]">
                  <p className="flex items-center gap-1.5 font-bold text-[#0F2854]">
                    <Sparkles className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />
                    Phân tích chấm điểm của AI
                  </p>
                  {activeDualModel && (
                    <DualModelScoreCard
                      summary={activeDualModel}
                      maxPoints={activeMaxPoints}
                      className="mt-2.5"
                    />
                  )}
                  {(activeCleanCotTrace || !activeDualModel) && (
                    <p className="mt-2 whitespace-pre-wrap leading-relaxed">
                      {activeCleanCotTrace || 'Chưa có phân tích chấm điểm của AI.'}
                    </p>
                  )}
                </section>
              </div>

              {activeCriterionDetails.length > 0 ? (
                <div
                  ref={rubricTableRef}
                  className="overflow-x-auto rounded-xl border border-[#CBD8E6]"
                >
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#F4FBFD] text-[#1E3A5F]">
                      <tr>
                        <th className="px-3 py-2 font-bold">Tiêu chí chấm</th>
                        <th className="px-2 py-2 text-right font-bold">Điểm</th>
                        <th className="px-2 py-2 text-right font-bold">Tối đa</th>
                      </tr>
                    </thead>
                    <tbody className={ds.dividedRows}>
                      {activeCriterionDetails.map((criterion) => {
                        const matchedIdx =
                          rubricMarkerIndexByCriterion.byId.get(
                            normalizeCriterionId(criterion.criterionId),
                          ) ??
                          rubricMarkerIndexByCriterion.byName.get(
                            criterion.criterionName.trim().toLowerCase(),
                          )
                        const matchedMarker =
                          matchedIdx !== undefined ? activeTimelineMarkers[matchedIdx] : undefined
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
                                <span className="font-semibold">{criterion.criterionName}</span>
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
                              {criterion.comment ? (
                                <p className="mt-0.5 text-[11px] text-[#1E3A5F]">
                                  {criterion.comment}
                                </p>
                              ) : null}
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
              ) : null}

              <section className="space-y-3 rounded-xl border border-[#9EB7D2] bg-white p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold tracking-[0.06em] text-[#1C4D8D] uppercase">
                    <MessageSquareQuote className="size-4" aria-hidden="true" />
                    Các lượt câu hỏi phụ ({followUps.length})
                  </h3>
                </div>

                {followUps.length === 0 ? (
                  <p className="text-xs text-[#1E3A5F]">
                    Bài thi này không có câu hỏi phụ đi kèm.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {followUps.map((item) => {
                      const itemDualModel = resolveDualModelGrading(
                        item.dualModelGrading,
                        item.cotTrace,
                      )
                      const itemCleanCot = itemDualModel
                        ? stripDualModelHeaderFromCotTrace(item.cotTrace)
                        : item.cotTrace
                      return (
                      <article
                        key={item.submissionId}
                        className="space-y-2.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3.5 text-xs text-[#1E3A5F]"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <strong className="text-[#0F2854]">
                            Câu phụ #{item.followUpIndex}
                          </strong>
                          <span className={ds.infoChip}>
                            Điểm AI: {item.aiScore === null ? '—' : item.aiScore.toFixed(1)} · Điểm chốt:{' '}
                            {item.finalScore === null ? '—' : item.finalScore.toFixed(1)}
                          </span>
                        </div>
                        {itemDualModel && <DualModelScoreCard summary={itemDualModel} compact />}
                        {item.followUpPrompt ? (
                          <p className="font-semibold text-[#1C4D8D]">
                            Câu hỏi phụ: {item.followUpPrompt}
                          </p>
                        ) : null}
                        <p className="whitespace-pre-wrap leading-relaxed">
                          <strong className="text-[#0F2854]">Nội dung chuyển giọng nói:</strong>{' '}
                          {item.transcriptWhisper || 'Chưa có nội dung chuyển giọng nói.'}
                        </p>
                        {itemCleanCot ? (
                          <p className="whitespace-pre-wrap leading-relaxed">
                            <strong className="text-[#0F2854]">Phân tích chấm điểm của AI:</strong>{' '}
                            {itemCleanCot}
                          </p>
                        ) : null}
                        {item.audioR2Url ? (
                          <div
                            ref={(el) => {
                              followUpWaveformRefs.current[item.submissionId] = el
                            }}
                          >
                            <WaveformPlayer
                              key={`drawer-followup-${item.submissionId}`}
                              audioUrl={item.audioR2Url}
                              hashSha256={item.audioHashSha256}
                              studentCode={`${evidence.studentCode}-FU${item.followUpIndex}`}
                              seatNumber={evidence.seatNumber}
                              ticketId={evidence.ticketId}
                              submissionId={item.submissionId}
                              timelineMarkers={item.timelineMarkers}
                              seekRequest={
                                followUpSeekState?.submissionId === item.submissionId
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
                            />
                          </div>
                        ) : null}
                        <PronunciationAssessmentPanel
                          compact
                          assessment={item.pronunciationAssessment}
                          status={
                            item.pronunciationAssessmentStatus === 'NOT_ENABLED'
                              ? null
                              : item.pronunciationAssessmentStatus
                          }
                          maxWordPoints={activeMaxPoints}
                          onSeekToMs={
                            item.audioR2Url
                              ? (offsetMs) => {
                                  seekNonceRef.current += 1
                                  setFollowUpSeekState({
                                    submissionId: item.submissionId,
                                    timeSec: Math.max(0, offsetMs / 1000),
                                    nonce: seekNonceRef.current,
                                    autoPlay: true,
                                  })
                                  scrollElementIntoViewNearest(
                                    followUpWaveformRefs.current[item.submissionId],
                                  )
                                }
                              : undefined
                          }
                        />
                      </article>
                      )
                    })}
                  </div>
                )}
              </section>
            </>
          ) : (
            <p className="text-xs text-[#1E3A5F]">
              Chưa có dữ liệu bằng chứng cho đơn phúc khảo này.
            </p>
          )}
        </div>
      </aside>
    </div>
  )
}
