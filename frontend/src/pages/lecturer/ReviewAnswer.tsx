import { Bot, CircleCheck, CircleMinus, Clock, TriangleAlert, UserRound } from 'lucide-react'
import { readPresentation } from '@/lib/paperPresentation'
import { ItemGroupLabel } from '@/components/question/ItemGroupLabel'
import { groupLabel } from '@/lib/paperPresentation'
import { ConfidenceBadge } from './ConfidenceBadge'
import { ReviewContext } from '@/components/question/ReviewContext'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { drawerButtons } from '@/design/drawerButtons'
import { WordReadingReview } from './WordReadingReview'
import { RoleplayReview } from './RoleplayReview'
import {
  formatConfidence,
  formatSubmissionTabLabel,
  questionParts,
} from './reviewAnswerUtils'
import { answerScore } from './reviewWeights'
import { parseSuspiciousReasons } from './auditStatus'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { CONFIDENCE_THRESHOLD, reviewSections, submissionNeedsAttention } from './reviewSections'
import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  BookOpen,
  FileSearch,
  FileText,
  MessageSquareMore,
  Pencil,
  Play,
  Sparkles,
} from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { ListeningPrompt } from './ListeningPrompt'
import { countWords, parseAuthoringConfig, resolveSubItemMaxPointsFromGroup } from '@/lib/mf04V4Archetypes'
import type {
  AuditEvidenceItem,
  AuditMainSubmissionItem,
  AuditFollowUpEvidenceItem,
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
import { DualModelScoreCard, JudgeScoreSummary } from '@/components/audit/DualModelScoreCard'
import {
  resolveDualModelGrading,
  stripDualModelHeaderFromCotTrace,
} from '@/lib/dualModelGrading'
import { StatusTabs } from '@/components/common/StatusTabs'
import { useReviewNavigationRef } from './useReviewNavigationRef'
export { CONFIDENCE_THRESHOLD }
function ItemStatus({ part }: { part: AuditMainSubmissionItem }) {
  const [Icon, label, color] = part.answerStatus === 'UNRECORDED' || part.answerStatus === 'MISSING'
    ? [CircleMinus, 'Bỏ trống', 'text-[#526D8F]'] as const
    : part.answerStatus === 'PROCESSING'
      ? [Clock, 'Đang chấm', 'text-[#1C4D8D]'] as const
      : submissionNeedsAttention(part)
        ? [TriangleAlert, 'Cần kiểm tra', 'text-[#A32232]'] as const
        : [CircleCheck, 'Đã trả lời', 'text-[#086445]'] as const

  return (
    <span title={label} className={cn('inline-flex rounded-full bg-white p-0.5', color)}>
      <Icon size={14} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

function cleanComment(text?: string | null) {
  return (
    text
      ?.trim()
      .replace(/^Đạt\s+\d+(?:[.,]\d+)?\s*\/\s*\d+(?:[.,]\d+)?\s*(?:điểm|đ)\s*[—–-]\s*/iu, '') ?? ''
  )
}

// Older Roleplay evaluations appended one evidence line per recording.
function rubricSummary(text?: string | null) {
  return text?.split(/\r?\n/).filter(line => !/^\s*\[Lượt \d+\]/u.test(line)).join('\n').trim()
}

function conciseFeedback(text?: string | null, comments: (string | null | undefined)[] = []) {
  const seen = new Set(comments.map((comment) => comment?.trim().toLowerCase()))
  return (text ?? '')
    .split(/\[Bước\s+\d+\s*[-–][^\]]+\]\s*:?\s*|\n/gi)
    .map((line) => cleanComment(line.trim().replace(/^\[CoT Grading\]\s*/i, '')))
    .filter((line) => {
      const key = line.toLowerCase()
      if (!line || seen.has(key) || /^Confidence\s*=\s*\d/i.test(line)) return false
      seen.add(key)
      return true
    })
    .join('\n')
}

function filterFollowUpsForSubmission(
  allFollowUps: AuditFollowUpEvidenceItem[],
  activeSub: AuditMainSubmissionItem | null,
  mainCount: number,
): AuditFollowUpEvidenceItem[] {
  if (activeSub?.answerStatus === 'MISSING' || allFollowUps.length === 0) return []
  if (!activeSub) return allFollowUps
  if (activeSub.archetypeCode === 'AI_ROLEPLAY' && activeSub.roleplayResponseMode) {
    const ids = new Set([activeSub.submissionId])
    return [...allFollowUps].sort((a, b) => a.followUpIndex - b.followUpIndex).filter(turn => {
      if (turn.examQuestionId && turn.examQuestionId !== activeSub.examQuestionId) return false
      if (turn.parentSubmissionId ? !ids.has(turn.parentSubmissionId) : turn.examQuestionId !== activeSub.examQuestionId) return false
      ids.add(turn.submissionId)
      return true
    })
  }
  if (mainCount <= 1) return allFollowUps
  const hasAnyLinkage = allFollowUps.some((fu) =>
    Boolean(fu.parentSubmissionId || fu.examQuestionId),
  )
  if (!hasAnyLinkage) return allFollowUps
  return allFollowUps.filter(
    (fu) =>
      (fu.parentSubmissionId && fu.parentSubmissionId === activeSub.submissionId) ||
      (!fu.parentSubmissionId &&
        fu.examQuestionId &&
        fu.examQuestionId === activeSub.examQuestionId),
  )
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



export function ReviewScopeHeader({ children }: { children: ReactNode }) {
  const navigationRef = useReviewNavigationRef()
  return <div ref={navigationRef} className="sticky top-0 z-20 -mx-4 -mt-4 flex flex-wrap items-center gap-2 border-b border-[#9EB7D2] bg-white px-4 py-2 sm:-mx-5 sm:px-5">{children}</div>
}

export function ReviewTabs({
  mainSubmissions,
  activeSub,
  onChange,
  targetId,
  inset = false,
}: {
  mainSubmissions: AuditMainSubmissionItem[]
  activeSub: AuditMainSubmissionItem | null
  onChange: (id: string) => void
  targetId?: string | null
  inset?: boolean
}) {
  const navigationRef = useReviewNavigationRef()
  const sections = reviewSections(mainSubmissions, targetId)
  const current = sections.find(section => activeSub && section.questions.includes(activeSub)) ?? sections[0]
  if (!current) return null
  const groups = new Map<string, AuditMainSubmissionItem[]>()
  for (const item of current.questions) {
    const key = item.examQuestionId || item.submissionId
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  const tabs = [...groups.values()].map(items => {
    const target = items.find(item => item.submissionId === targetId)
    const selected = items.find(item => item.submissionId === activeSub?.submissionId)
    const preferred = selected ?? target ?? items.find(submissionNeedsAttention) ?? items[0]
    const scores = items.flatMap(item => item.confidenceScore == null || item.answerStatus === 'UNRECORDED' || item.answerStatus === 'MISSING' ? [] : [item.confidenceScore])
    return { items, preferred, target, lowest: scores.length ? Math.min(...scores) : null }
  })
  return (
    <div ref={navigationRef} className={cn('sticky top-0 z-20 shrink-0 border-b border-[#9EB7D2] bg-white px-4 pt-2 sm:px-5', inset && '-mx-4 -mt-4 sm:-mx-5')}>
      {sections.length > 1 && (
        <div className="mb-2 flex w-full items-center gap-2">
          <FilterDropMenu label="Phần thi" value={current.value} options={sections}
            className="min-w-0 flex-1" buttonClassName="font-semibold"
            descriptionClassName="text-sm font-bold text-[#086445]" menuMinWidth={ds.filterMenuMinWidth} wrapOptions
            onChange={value => {
              const section = sections.find(item => item.value === value)
              if (section && section !== current) onChange(section.preferred.submissionId)
            }} />
          <span className={cn(ds.successChip, 'h-10 shrink-0 px-3 py-0 text-base font-extrabold tabular-nums')}>{current.scoreLabel}</span>
        </div>
      )}
      <div key={current.value} className="overflow-x-auto overflow-y-hidden">
      <StatusTabs
        label="Danh sách câu hỏi của thí sinh"
        value={activeSub?.submissionId ?? ''}
        className="min-w-max flex-nowrap [&>button]:shrink-0 [&>button]:gap-0"
        options={tabs.map(({ preferred: sub, items, target, lowest }, index) => ({
          value: sub.submissionId,
          label: (
            <>
              {items.length > 1 ? 'Câu ' + (items[0].orderIndex || index + 1) : formatSubmissionTabLabel(sub, index)}
              {(lowest != null || sub.answerStatus !== 'UNRECORDED') && <>
                <span aria-hidden="true" className="mx-0.5 text-[#526D8F]">·</span>
                <ConfidenceBadge score={lowest} />
              </>}

              {target && (
                <span className="ml-1.5 text-xs font-semibold text-amber-800">Phúc khảo</span>
              )}
            </>
          ),
        }))}
        onChange={onChange}
      />
      </div>

    </div>
  )
}
export const ReviewPoints = ({ points, maximum }: { points: number | null; maximum: string }) => (
  <>
    {points?.toFixed(2) ?? '—'}
    <span className="text-sm font-semibold opacity-80"> / {maximum} đ</span>
  </>
)
export function QuestionScores({
  activeMaxPoints,
  activeWeightedAi,
  activeWeightedFinal,
  activeAiScore,
  activeFinalScore,
  showFinal,
}: {
  activeMaxPoints: number | null
  activeWeightedAi?: number | null
  activeWeightedFinal?: number | null
  activeAiScore: number | null
  activeFinalScore: number | null
  showFinal: boolean
}) {
  const formatQuestionPoints = (weighted: number | null | undefined, raw: number | null) => {
    if (activeMaxPoints == null || activeMaxPoints <= 0) return <span title="Chưa có trọng số câu hỏi">—</span>
    const points = weighted ?? (raw == null ? null : (raw * activeMaxPoints) / 10)
    return <ReviewPoints points={points} maximum={activeMaxPoints.toFixed(2)} />
  }
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#ADCDEE] bg-[#EFF7FF] px-3 py-1.5">
        <p className="text-xs font-bold text-[#1E3A5F]">Điểm AI</p>
        <p className="text-lg font-black whitespace-nowrap text-[#174785] tabular-nums sm:text-xl">
          {formatQuestionPoints(activeWeightedAi, activeAiScore)}
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl border border-[#A6DCCD] bg-[#EFFBF6] px-3 py-1.5">
        <p className="text-xs font-bold text-[#155F51]">Điểm sau hậu kiểm</p>
        <p className="text-lg font-black whitespace-nowrap text-[#076552] tabular-nums sm:text-xl">
          {showFinal ? formatQuestionPoints(activeWeightedFinal, activeFinalScore) : '—'}
        </p>
      </div>
    </div>
  )
}
interface ReviewAnswerProps {
  onReloadEvidence?: () => void
  activeCandidate: AuditEvidenceItem
  activeMaxPoints: number | null
  activeSub: AuditMainSubmissionItem | null
  mainSubmissions: AuditMainSubmissionItem[]
  embedded: boolean
  enableKeyboardShortcuts: boolean
  onEditPart?: (id: string) => void
  allowMissingEdit?: boolean
  draftIds?: ReadonlySet<string>
  onEditWholeTicket?: () => void
  showFinal?: boolean
}

function CompactScore({ points, maximum, final, label }: { points: number | null; maximum: number | null; final: boolean; label?: string }) {
  if (maximum == null || maximum <= 0) return null
  return <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums',
    final ? 'border-[#A6DCCD] bg-[#EFFBF6] text-[#076552]' : 'border-[#ADCDEE] bg-[#EFF7FF] text-[#174785]')}>
    <span className="sr-only">{label ?? (final ? 'Sau hậu kiểm' : 'Điểm AI')} · </span>
    <span className="text-sm font-black"><ReviewPoints points={points} maximum={maximum.toFixed(2)} /></span>
  </span>
}

export function ReviewAnswer(props: ReviewAnswerProps & {
  parentQuestion?: AuditMainSubmissionItem | null
  onPartChange: (id: string) => void
  onEditPart?: (id: string) => void
  targetId?: string | null
  showFinal?: boolean
}) {
  const { activeSub, mainSubmissions, embedded, onEditPart, onEditWholeTicket, targetId, showFinal } = props
  const words = questionParts(activeSub, mainSubmissions)
  const visibleWords = targetId ? words.filter(word => word.submissionId === targetId) : words
  if (activeSub?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && visibleWords.length > 0) {
    return <WordReadingReview candidate={props.activeCandidate} words={visibleWords} scoreGroup={words} selected={targetId ? visibleWords[0] : activeSub} parentQuestion={props.parentQuestion}
      onSelect={props.onPartChange} onEdit={onEditPart} allowMissingEdit={props.allowMissingEdit} enableKeyboardShortcuts={props.enableKeyboardShortcuts} />
  }
  const parts = embedded ? visibleWords : []
  if (!activeSub || !parts.length) return <SubmissionAnswer {...props} />
  const item = parts.includes(activeSub) ? activeSub : parts[0]
  const number = item.questionItemOrderIndex ?? parts.indexOf(item) + 1
  const group = groupLabel(item.reviewConfigJson ?? props.parentQuestion?.reviewConfigJson ?? activeSub.reviewConfigJson, number)
  const maximum = resolveSubItemMaxPointsFromGroup(item, mainSubmissions)
  let useFinal = false
  let total: number | null = 0
  let maxTotal = 0
  for (const part of parts) {
    const max = resolveSubItemMaxPointsFromGroup(part, mainSubmissions)
    if (max == null) {
      maxTotal = 0
      break
    }
    maxTotal += max
    const { points, final } = answerScore(part, max, showFinal)
    useFinal ||= final
    total = total == null || points == null ? null : total + points
  }
  const image = props.parentQuestion?.questionImageUrl ? props.parentQuestion : parts.find(item => item.questionImageUrl)
  const recording = props.parentQuestion?.questionAudioUrl || parts.find(part => part.questionAudioUrl)?.questionAudioUrl
  const material = Boolean(recording) || activeSub.archetypeCode === 'STIMULUS_MULTI_ORAL'
  const prompt = props.parentQuestion?.questionContent || parts.find(item => item.questionContent)?.questionContent
  return (
    <div className="review-material space-y-4" onPlayCapture={event => {
      event.currentTarget.querySelectorAll('audio').forEach(audio => {
        if (audio !== event.target && !audio.paused) audio.pause()
      })
    }}>
      <div>
        <div className="flex items-center gap-2">
          <BookOpen className="size-4 text-[#1C4D8D]" aria-hidden="true" />
          <h3 className="text-base font-bold text-[#0F2854]">Câu hỏi</h3>
          {parts.length > 1 && <CompactScore points={total} maximum={maxTotal} final={useFinal}
            label={props.draftIds ? 'Điểm câu' : useFinal ? 'Tổng điểm câu' : 'Tổng điểm AI'} />}
          {image && <QuestionImage imageUrl={image.questionImageUrl} imageAlt={image.questionImageDescription}
            triggerLabel="Xem ảnh" className="ml-auto" />}
        </div>
        {recording && <ListeningPrompt key={'audio-' + activeSub.examQuestionId} src={recording} />}
        {prompt && !material && <div className="mt-2 whitespace-pre-wrap wrap-anywhere"><ExamPrompt type={activeSub.archetypeCode} config={activeSub.reviewConfigJson} text={prompt} /></div>}
        {prompt && material && (
          <details key={activeSub.examQuestionId} className="mt-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2">
            <summary className="cursor-pointer text-sm font-bold text-[#1C4D8D]">{recording ? 'Transcript bài nghe' : 'Bài đọc'}</summary>
            <div className="mt-2 text-[15px] leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#111827]">
              <ExamPrompt type={activeSub.archetypeCode} config={activeSub.reviewConfigJson} text={prompt} />
            </div>
          </details>
        )}
        <ReviewContext key={'context-' + activeSub.examQuestionId} row={{ ...activeSub, questionAudioUrl: null }} scope="question" />
      </div>
      {parts.length > 1 && (
        <div className="sticky top-[var(--review-navigation-height,0px)] z-10 isolate flex border-y border-[#9EB7D2] bg-white py-2">
          <StatusTabs label="Các ý trong câu hỏi" value={item.submissionId}
            onChange={props.onPartChange} variant="pills"
            options={parts.map((part, index) => ({
              value: part.submissionId,
              label: (
                <>
                  Ý {part.questionItemOrderIndex ?? index + 1}

                  {material ? <ItemStatus part={part} /> : <ConfidenceBadge score={part.confidenceScore} />}
                  {part.submissionId === targetId && 'Phúc khảo'}
                </>
              ),
            }))}
          />
        </div>
      )}
      <section key={item.submissionId} aria-label={'Ý ' + number} className="space-y-4 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200">
        {(material || parts.length === 1) && item.confidenceScore != null && <span className={item.confidenceScore < CONFIDENCE_THRESHOLD ? ds.dangerChip : ds.successChip}>
            AI tin cậy {formatConfidence(item.confidenceScore)}
        </span>}
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {(group || (item.questionItemPrompt && item.questionItemPrompt.trim() !== prompt?.trim())) && (
            <p className="min-w-0 flex-1 text-[15px] font-semibold whitespace-pre-wrap wrap-anywhere text-[#111827]">{item.questionItemPrompt?.trim() && item.questionItemPrompt.trim() !== prompt?.trim() ? item.questionItemPrompt : 'Ý ' + number}<ItemGroupLabel label={group} /></p>
          )}
          <CompactScore {...answerScore(item, maximum, showFinal)} {...(props.draftIds && { label: props.draftIds.has(item.submissionId) ? 'Điểm tạm' : 'Điểm ý' })} />
          {onEditPart && (props.allowMissingEdit || (item.answerStatus !== 'MISSING' && item.answerStatus !== 'UNRECORDED')) && item.answerStatus !== 'PROCESSING' ? <button type="button" aria-label={'Chỉnh điểm ý ' + number}
            className={cn(drawerButtons.secondary, 'ml-auto shrink-0')}
            onClick={() => onEditPart(item.submissionId)}>
            <Pencil className="size-3.5" aria-hidden="true" /> Chỉnh điểm
          </button> : onEditWholeTicket && (item.answerStatus === 'MISSING' || item.answerStatus === 'UNRECORDED') ? <button type="button"
            className={cn(drawerButtons.secondary, 'ml-auto shrink-0')}
            onClick={onEditWholeTicket}>
            <Pencil className="size-3.5" aria-hidden="true" /> Chấm điểm toàn vé
          </button> : null}
        </div>
        <ReviewContext row={item} scope="item" />
        {item.questionItemScoringNotes?.trim() && (
          <p className="border-l-2 border-[#94BDE6] pl-2 text-sm leading-5 whitespace-pre-wrap wrap-anywhere text-[#365579]">
            <strong>Gợi ý chấm · </strong>{item.questionItemScoringNotes}
          </p>
        )}
        {submissionNeedsAttention(item) && <p className="rounded-lg bg-[#FFEEF0] px-3 py-2 text-sm font-semibold text-[#8C2836]">
          {parseSuspiciousReasons(item.suspiciousReason).join(' · ') || (item.confidenceScore != null && item.confidenceScore < CONFIDENCE_THRESHOLD
            ? 'Độ tin cậy AI thấp. Kiểm tra phát âm hoặc chất lượng ghi âm.' : 'Ý này được đánh dấu cần kiểm tra.')}
        </p>}
        <SubmissionAnswer {...props} activeSub={item} activeMaxPoints={maximum} grouped />
      </section>
    </div>
  )
}

function TurnDetails({ collapse, label, children }: { collapse: boolean; label: string; children: ReactNode }) {
  if (!collapse) return <>{children}</>
  return (
    <details className="mt-1 text-sm text-[#142B48]">
      <summary className="w-fit cursor-pointer py-1 font-semibold text-[#1C4D8D] hover:underline">{label}</summary>
      {children}
    </details>
  )
}

function SubmissionAnswer({
  activeCandidate, activeMaxPoints, activeSub, mainSubmissions, embedded, enableKeyboardShortcuts, grouped, onEditPart, allowMissingEdit, draftIds, onEditWholeTicket, showFinal, onReloadEvidence,
}: ReviewAnswerProps & { grouped?: boolean }) {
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
  const waveformContainerRef = useRef<HTMLDivElement>(null)
  const followUpWaveformRefs = useRef<Record<string, HTMLDivElement | null>>({})
  const rubricTableRef = useRef<HTMLDivElement>(null)
  const pendingScrollTargetRef = useRef<'waveform' | 'criterion' | null>(null)
  const seekNonceRef = useRef(0)
  const missing = activeSub?.answerStatus === 'MISSING'
  const processing = activeSub?.answerStatus === 'PROCESSING'
  const unrecorded = missing || activeSub?.answerStatus === 'UNRECORDED' || activeCandidate.hasNoAnswers
  const activeSubmissionId = activeSub
    ? missing ? null : activeSub.submissionId
    : (activeCandidate?.submissionId ?? null)
  // Ticket audio can also be the latest submission's audio. Only expose it as a
  // whole-paper recording when there are no submission records at all.
  const masterOnly = missing && !activeCandidate.submissionId && !activeCandidate.mainSubmissions?.length &&
    !activeCandidate.followUpItems?.length && Boolean(activeCandidate.audioR2Url)
  const audioSource = activeSub && !masterOnly ? activeSub : activeCandidate
  const activeAudioUrl = audioSource.audioR2Url ?? null
  const activeAudioHash = audioSource.audioHashSha256 ?? null
  const activeTranscript = activeSub
    ? activeSub.transcriptWhisper
    : (activeCandidate?.transcriptWhisper ?? null)
  const activeCotTrace = activeSub ? activeSub.cotTrace : (activeCandidate?.cotTrace ?? null)
  const activeDualModelGrading = activeSub
    ? activeSub.dualModelGrading
    : (activeCandidate?.dualModelGrading ?? null)
  const resolvedDualModel = resolveDualModelGrading(activeDualModelGrading, activeCotTrace)
  const roleplay = activeSub?.archetypeCode === 'AI_ROLEPLAY'
  const conversation = roleplay && activeSub.roleplayResponseMode
  const activeWrittenAnswerText = activeSub?.writtenAnswerText ?? null
  const reviewSectionClass = embedded
    ? undefined
    : cn('rounded-2xl border border-[#9EB7D2] bg-white p-4 sm:p-5', ds.panelShadow)
  const reviewHeadingClass = cn('font-bold text-[#0F2854]', embedded ? 'text-base' : 'text-sm')
  const questionTextClass =
    'text-[15px] font-semibold leading-relaxed whitespace-pre-wrap wrap-anywhere text-[#111827]'
  const answerTextClass =
    'text-[15px] font-medium leading-[1.75] whitespace-pre-wrap wrap-anywhere text-[#182230]'
  const feedbackTextClass = 'text-sm font-medium leading-relaxed wrap-anywhere text-[#243044]'
  const activeIsTextWriting = isTextWritingSubmission(activeSub, activeAudioUrl)
  const { minWords, maxWords } = parseAuthoringConfig(activeSub?.reviewConfigJson)
  const wordLimit = minWords && maxWords ? ' / ' + minWords + '–' + maxWords
    : minWords ? ' / tối thiểu ' + minWords : maxWords ? ' / tối đa ' + maxWords : ''
  const activeSubLabel = activeSub
    ? formatSubmissionTabLabel(activeSub, Math.max(0, mainSubmissions.indexOf(activeSub)))
    : null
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
  const cleanCotForFeedback = resolvedDualModel
    ? stripDualModelHeaderFromCotTrace(activeCotTrace)
    : activeCotTrace
  const feedback = embedded
    ? conciseFeedback(
        cleanCotForFeedback,
        activeCriterionDetails.map((item) => cleanComment(item.comment)),
      )
    : cleanCotForFeedback
  const activeTimelineMarkers = activeSub
    ? (activeSub.timelineMarkers ?? [])
    : (activeCandidate?.timelineMarkers ?? [])
  const activeTimelineScopeKey = `${activeCandidate?.ticketId ?? ''}:${activeSubmissionId ?? ''}:${activeSub?.questionItemId ?? ''}`
  const selectedMarkerIndex =
    timelineSelection.scopeKey === activeTimelineScopeKey ? timelineSelection.markerIndex : null
  const selectedTimelineMarker =
    selectedMarkerIndex !== null ? (activeTimelineMarkers[selectedMarkerIndex] ?? null) : null
  const activeWaveformSeekRequest =
    waveformSeekState?.scopeKey === activeTimelineScopeKey ? waveformSeekState : null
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
  }, [
    activeTimelineScopeKey,
    selectedMarkerIndex,
    timelineSelection.nonce,
    waveformSeekState?.nonce,
  ])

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
  const activePronunciation = activeSub?.pronunciationAssessment ?? (!mainSubmissions.length ? activeCandidate.pronunciationAssessment : null) ?? null
  const activePronunciationStatus = activeSub ? activeSub.pronunciationAssessmentStatus : activeCandidate.pronunciationAssessmentStatus
  const shownPronunciationStatus = activePronunciationStatus === 'NOT_ENABLED' || unrecorded || activeIsTextWriting ? null : activePronunciationStatus ?? null
  const clozePartCount = questionParts(activeSub, mainSubmissions).length
  const clozePaWordCount =
    activePronunciation?.words && activePronunciation.words.length > 0
      ? activePronunciation.words.filter(
          (w) => (w.errorType || '').toLowerCase() !== 'insertion',
        ).length
      : 0
  const clozeWordDivisor = Math.max(clozePaWordCount || clozePartCount, 1)
  const baseMaxPoints =
    activeMaxPoints ?? activeSub?.effectiveMaxPoints ?? activeSub?.maxPoints ?? null
  const resolvedMaxWordPoints =
    activeSub?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' &&
    !activeSub.questionItemId &&
    baseMaxPoints != null &&
    baseMaxPoints > 0
      ? Math.round((baseMaxPoints / clozeWordDivisor) * 100) / 100
      : activeMaxPoints
  if (embedded && activeSub?.answerStatus === 'UNRECORDED' && !activeFollowUps.length && !activeAudioUrl) {
    return <div className="space-y-3">
      {!grouped && activeQuestionContent && <div className="whitespace-pre-wrap"><ExamPrompt type={activeSub?.archetypeCode} config={activeIsTextWriting && embedded ? undefined : activeSub?.reviewConfigJson} text={activeQuestionContent} /></div>}
      {!grouped && <ReviewContext row={activeSub} />}
      <p className="text-sm font-semibold text-[#526D8F]">Bỏ trống</p>
    </div>
  }
  const { studentRole, examinerRole } = readPresentation(roleplay ? activeSub.reviewConfigJson : null)
  const studentLabel = studentRole?.trim() ? 'Sinh viên · ' + studentRole.trim() : 'Sinh viên'
  const aiLabel = examinerRole?.trim() ? 'AI · ' + examinerRole.trim() : 'AI'
  const turns = roleplay ? [...activeFollowUps].sort((a, b) => a.followUpIndex - b.followUpIndex) : activeFollowUps
  const followUpView = activeFollowUps.length > 0 && (
        <section
          className={roleplay ? 'min-w-0' : cn(
            'rounded-2xl border border-[#9EB7D2] bg-white p-4',
            ds.panelShadow,
            embedded ? 'mt-4' : 'sm:p-5',
          )}
        >
          {!roleplay && <div className="flex items-center gap-2">
            <MessageSquareMore className="size-4 text-[#1C4D8D]" />
            <h3 className={reviewHeadingClass}>
              Câu hỏi phụ &amp; câu trả lời ({activeFollowUps.length})
            </h3>
          </div>}
          <div className={roleplay ? "space-y-4" : "mt-3 space-y-3"}>
            {turns.map((fu) => {
              const fuScore = fu.finalScore ?? fu.aiScore
              const fuDualModel = resolveDualModelGrading(fu.dualModelGrading, fu.cotTrace)
              const cleanFuCot = fuDualModel
                ? stripDualModelHeaderFromCotTrace(fu.cotTrace)
                : fu.cotTrace
              const followUpFeedback = embedded ? conciseFeedback(cleanFuCot) : cleanFuCot
              const turnFeedback = (!embedded || followUpFeedback || fuDualModel) && (
                      <div className="rounded-lg border border-[#CBD8E6] bg-white p-2.5">
                        {!roleplay && <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Nhận xét của AI</p>}
                        {embedded && fuDualModel && (
                          <JudgeScoreSummary summary={fuDualModel} maxPoints={activeMaxPoints} />
                        )}
                        <p
                          className={cn(
                            'mt-1 whitespace-pre-wrap',
                            embedded ? feedbackTextClass : 'text-xs leading-relaxed text-[#1E3A5F]',
                          )}
                        >
                          {followUpFeedback || 'Chưa có phân tích AI.'}
                        </p>
                      </div>
                    )
              return (
                <article
                  key={fu.submissionId}
                  className={roleplay ? 'min-w-0' : 'space-y-2.5 rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3'}
                >
                  {!roleplay && <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#0F2854]">
                      Câu hỏi phụ #{fu.followUpIndex}
                    </span>
                    <span className="rounded-full bg-[#E7F3FB] px-2 py-0.5 font-mono text-xs font-bold text-[#1C4D8D]">
                      {fuScore == null ? 'Chưa chấm' : embedded ? 'Tính chung với câu chính' : `${fuScore.toFixed(1)} / 10`}
                    </span>
                  </div>}
                  {!roleplay && !embedded && fuDualModel && <DualModelScoreCard summary={fuDualModel} compact />}
                  {roleplay ? (
                    <div className="mb-3">
                      <p className="flex items-center gap-1.5 text-sm font-bold text-[#117560]"><Bot className="size-4" />{aiLabel}</p>
                      <p className={cn('mt-1', answerTextClass)}>{fu.followUpPrompt?.trim() || 'Chưa có lời thoại của AI.'}</p>
                    </div>
                  ) : fu.followUpPrompt && (
                    <p
                      className={
                        embedded ? questionTextClass : 'text-xs font-semibold text-[#0F2854]'
                      }
                    >
                      {fu.followUpPrompt}
                    </p>
                  )}
                  <div className={cn("grid gap-2.5", !roleplay && "lg:grid-cols-2")}>
                    <div className={roleplay ? 'min-w-0' : 'rounded-lg border border-[#CBD8E6] bg-white p-2.5'}>
                      {roleplay ? (
                        <p className="flex items-center gap-1.5 text-sm font-bold text-[#1C4D8D]"><UserRound className="size-4" />{studentLabel}</p>
                      ) : <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Nội dung trả lời</p>}
                      <p
                        className={cn(
                          'mt-1 whitespace-pre-wrap',
                          embedded ? answerTextClass : 'text-xs leading-relaxed text-[#1E3A5F]',
                        )}
                      >
                        {fu.transcriptWhisper?.trim() || (fu.audioR2Url ? 'Chưa có bản chép lời. Hãy nghe bản ghi bên dưới.' : 'Chưa ghi nhận câu trả lời của sinh viên.')}
                      </p>
                    </div>
                    {!roleplay && turnFeedback}
                  </div>
                  {(fu.audioR2Url || roleplay) && (
                    <div
                      ref={(el) => {
                        followUpWaveformRefs.current[fu.submissionId] = el
                      }}
                    >
                      <WaveformPlayer
                        compact={embedded || roleplay}
                        inlinePlayback={roleplay}
                        key={`waveform-followup-${fu.submissionId}`}
                        audioUrl={fu.audioR2Url}
                        hashSha256={fu.audioHashSha256}
                        studentCode={activeCandidate.studentCode}
                        seatNumber={activeCandidate.seatNumber}
                        ticketId={activeCandidate.ticketId}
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
                          setFollowUpSeekState((prev) => (prev?.nonce === handledNonce ? null : prev))
                        }
                      />
                    </div>
                  )}
                  {(fu.pronunciationAssessment || (fu.pronunciationAssessmentStatus && fu.pronunciationAssessmentStatus !== 'NOT_ENABLED')) && (
                    <TurnDetails collapse={roleplay && !!fu.pronunciationAssessment} label="Phân tích phát âm">
                    <PronunciationAssessmentPanel
                      compact={embedded}
                      assessment={fu.pronunciationAssessment}
                      status={fu.pronunciationAssessmentStatus}
                      maxWordPoints={activeMaxPoints}
                      onSeekToMs={
                        fu.audioR2Url
                          ? (offsetMs) => {
                              seekNonceRef.current += 1
                              setFollowUpSeekState({
                                submissionId: fu.submissionId,
                                timeSec: Math.max(0, offsetMs / 1000),
                                nonce: seekNonceRef.current,
                                autoPlay: true,
                              })
                              scrollElementIntoViewNearest(
                                followUpWaveformRefs.current[fu.submissionId],
                              )
                            }
                          : undefined
                      }
                    />
                    </TurnDetails>
                  )}
                  {roleplay && turnFeedback && (
                    <TurnDetails collapse label="Nhận xét của AI cho lượt này">
                      {!embedded && fuDualModel && <DualModelScoreCard summary={fuDualModel} compact />}
                      {turnFeedback}
                    </TurnDetails>
                  )}
                </article>
              )
            })}
          </div>
        </section>
      )
  return (
    <>
      {!grouped && ((embedded && onEditPart && activeSub) || (!embedded && activeQuestionTitle) ||
        activeQuestionContent || (roleplay && activeSub?.reviewConfigJson) ||
        activeQuestionImageUrl ||
        activeSub?.questionItemPrompt || activeSub?.questionAudioUrl || activeSub?.itemAudioUrl || activeSub?.scoringGuidance || activeSub?.sampleAnswer || activeSub?.keyPoints || activeSub?.sourcePrompt || activeSub?.sourceWriting) && (
        <section className={reviewSectionClass}>
          <div className="flex flex-wrap items-center gap-2">
            <BookOpen className="size-4 text-[#1C4D8D]" />
            <h3 className={reviewHeadingClass}>
              {embedded
                ? (roleplay ? 'Câu hỏi nhập vai' : 'Câu hỏi')
                : activeSubLabel
                  ? `Nội dung ${activeSubLabel}`
                  : 'Nội dung câu hỏi'}
            </h3>
            {embedded && <CompactScore {...answerScore(activeSub ?? activeCandidate, activeMaxPoints, showFinal)} {...(activeSub && draftIds && { label: draftIds.has(activeSub.submissionId) ? 'Điểm tạm' : 'Điểm câu' })} />}
            {embedded && <div className="ml-auto flex flex-wrap items-center gap-2 empty:hidden">
            {activeQuestionImageUrl && (
              <QuestionImage imageUrl={activeQuestionImageUrl} imageAlt={activeQuestionImageDescription}
                triggerLabel="Xem ảnh" />
            )}
            {onEditPart && activeSub && (allowMissingEdit || (activeSub.answerStatus !== 'MISSING' && activeSub.answerStatus !== 'UNRECORDED')) && activeSub.answerStatus !== 'PROCESSING' ? <button type="button" className={cn(drawerButtons.secondary, 'shrink-0')}
              onClick={() => onEditPart(activeSub.submissionId)}><Pencil className="size-3.5" aria-hidden="true" /> Chỉnh điểm</button>
              : onEditWholeTicket && (!activeSub || activeSub.answerStatus === 'MISSING' || activeSub.answerStatus === 'UNRECORDED') ? <button type="button" className={cn(drawerButtons.secondary, 'shrink-0')}
              onClick={onEditWholeTicket}><Pencil className="size-3.5" aria-hidden="true" /> Chấm điểm toàn vé</button> : null}
            </div>}
          </div>
          {!embedded &&
            activeQuestionTitle &&
            activeQuestionTitle.trim() !== activeQuestionContent?.trim() && (
              <p className="mt-2 text-sm font-bold text-[#0F2854]">{activeQuestionTitle}</p>
            )}
          {(activeQuestionContent || (roleplay && activeSub?.reviewConfigJson)) && (
            <div
              className={cn(
                'mt-1.5',
                embedded
                  ? cn(questionTextClass, activeIsTextWriting && 'font-normal')
                  : 'text-sm leading-relaxed whitespace-pre-wrap text-[#1E3A5F]',
              )}
            >
              <ExamPrompt type={activeSub?.archetypeCode} config={activeSub?.reviewConfigJson} text={activeQuestionContent} />
            </div>
          )}
          {!embedded && activeQuestionImageUrl && (
            <QuestionImage
              imageUrl={activeQuestionImageUrl}
              imageAlt={activeQuestionImageDescription}
              className="mt-3"
            />
          )}
          {!embedded && (activeSub?.questionItemId || activeSub?.questionItemPrompt) && (
            <div className="mt-3 space-y-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3 text-xs text-[#1E3A5F]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-[#0F2854]">
                  Câu hỏi con #{activeSub.questionItemOrderIndex ?? 1}
                </strong>
                {typeof activeSub.questionItemWeight === 'number' && (
                  <span className={ds.infoChip}>Điểm nội bộ: {activeSub.questionItemWeight}</span>
                )}
              </div>
              {activeSub.questionItemPrompt && (
                <p className="leading-relaxed font-semibold whitespace-pre-wrap text-[#0F2854]">
                  {activeSub.questionItemPrompt}
                </p>
              )}
              {activeSub.questionItemScoringNotes?.trim() && (
                <p className="border-l-2 border-[#94BDE6] pl-2 text-sm leading-5 whitespace-pre-wrap wrap-anywhere text-[#365579]">
                  <strong>Gợi ý chấm · </strong>{activeSub.questionItemScoringNotes}
                </p>
              )}
            </div>
          )}
          <ReviewContext key={activeSub?.submissionId} row={activeSub} />
        </section>
      )}

      <div
        className={
          embedded ? 'space-y-4 border-t border-[#9EB7D2] pt-4' : 'grid gap-4 xl:grid-cols-2'
        }
      >
        {conversation && !unrecorded ? (
          <RoleplayReview key={activeTimelineScopeKey} ticketId={activeCandidate.ticketId}
            first={activeSub} turns={turns} studentLabel={studentLabel} aiLabel={aiLabel}
            maximum={activeMaxPoints} seek={activeWaveformSeekRequest}
            onSeekHandled={handleWaveformSeekHandled} />
        ) : activeIsTextWriting ? (
          <section className={reviewSectionClass}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="size-4 text-[#14765e]" />
                <h3 className={reviewHeadingClass}>Câu trả lời <span className="text-sm font-semibold text-[#365579]">({countWords(activeWrittenAnswerText?.trim() || activeTranscript || '')}{wordLimit} từ)</span></h3>
              </div>
            </div>
            <div
              className={
                embedded
                  ? 'mt-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] p-3 text-sm'
                  : 'mt-3 max-h-72 overflow-y-auto rounded-xl border border-[#9EB7D2] bg-[#F8FBFD] p-3'
              }
            >
              <p
                className={
                  embedded
                    ? answerTextClass
                    : 'text-xs leading-[1.7] whitespace-pre-wrap text-[#0F2854]'
                }
              >
                {activeWrittenAnswerText?.trim() ||
                  activeTranscript?.trim() ||
                  'Chưa ghi nhận câu trả lời của sinh viên.'}
              </p>
            </div>
          </section>
        ) : (
          <div className={embedded ? undefined : 'contents'}>
            <section className={reviewSectionClass}>
              <div className="flex items-center gap-2">
                {roleplay ? <MessageSquareMore className="size-4 text-[#1C4D8D]" /> : <FileSearch className="size-4 text-[#1C4D8D]" />}
                <h3 className={reviewHeadingClass}>{roleplay ? 'Hội thoại nhập vai' : 'Câu trả lời'}</h3>
                {roleplay && turns.length > 0 && <span className={ds.infoChip}>{turns.length} lượt trao đổi</span>}
              </div>
              <div
                className={
                  roleplay ? 'mt-3' : embedded
                    ? 'mt-2 text-sm'
                    : 'mt-3 max-h-72 overflow-y-auto rounded-xl border border-[#9EB7D2] bg-white p-3'
                }
              >
                {roleplay && <p className="mb-1 flex items-center gap-1.5 text-sm font-bold text-[#1C4D8D]"><UserRound className="size-4" />{studentLabel}</p>}
                <HighlightedTranscript
                  className={embedded ? answerTextClass : undefined}
                  transcript={activeTranscript}
                  emptyMessage={missing || (unrecorded && !activeAudioUrl)
                    ? 'Chưa ghi nhận câu trả lời của sinh viên.'
                    : 'Chưa có nội dung chuyển từ giọng nói.'}
                  highlightQuote={embedded ? null : (selectedTimelineMarker?.quote ?? null)}
                  highlightLabel={embedded ? null : (selectedTimelineMarker?.label ?? null)}
                  highlightTone={activeTranscriptHighlightTone}
                  onHighlightClick={
                    selectedMarkerIndex !== null
                      ? () => jumpToTimelineMarker(selectedMarkerIndex)
                      : undefined
                  }
                />
              </div>
            </section>
            <div ref={waveformContainerRef}>
              {masterOnly && <p className="text-sm font-semibold text-[#0F2854]">Bản ghi âm toàn bài</p>}
              <WaveformPlayer
                compact={embedded || roleplay}
                inlinePlayback={roleplay}
                key={`waveform-${activeCandidate.ticketId}:${activeSubmissionId ?? ''}:${activeSub?.questionItemId ?? ''}`}
                audioUrl={activeAudioUrl}
                hashSha256={activeAudioHash}
                studentCode={activeCandidate.studentCode}
                seatNumber={activeCandidate.seatNumber}
                ticketId={missing && !masterOnly ? null : activeCandidate.ticketId}
                onRetryMissing={missing ? onReloadEvidence : undefined}
                submissionId={activeSubmissionId}
                timelineMarkers={activeTimelineMarkers}
                selectedMarkerIndex={selectedMarkerIndex}
                seekRequest={activeWaveformSeekRequest}
                enableKeyboardShortcuts={enableKeyboardShortcuts}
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
              {(activePronunciation || (shownPronunciationStatus && shownPronunciationStatus !== 'AVAILABLE')) && (
                <TurnDetails key={activeSubmissionId} collapse={roleplay && !!activePronunciation} label="Phân tích phát âm">
                <PronunciationAssessmentPanel
                  compact={embedded}
                  assessment={activePronunciation}
                  status={shownPronunciationStatus}
                  maxWordPoints={resolvedMaxWordPoints}
                  missingEndingScorePercent={activeSub?.clozeMissingEndingScorePercent}
                  fullCreditAccuracyThreshold={activeSub?.clozeFullCreditAccuracyThreshold}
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
                </TurnDetails>
              )}
            </div>
          </div>
        )}

        {roleplay && (!conversation || unrecorded) && followUpView}
        {embedded && !resolvedDualModel && !feedback && activeCriterionDetails.length === 0 ? (
          <p className="border-t border-[#9EB7D2] pt-4 text-sm font-medium text-[#526D8F]">
            {processing ? 'AI đang xử lý câu trả lời.' : 'Chưa có nhận xét của AI.'}
          </p>
        ) : (
          <section className={embedded ? 'border-t border-[#9EB7D2] pt-4' : reviewSectionClass}>
            <div className="flex items-center gap-2">
              <span className="grid size-7 place-items-center rounded-lg bg-[#DDF5EE] text-[#11644E]">
                <Sparkles className="size-4" />
              </span>
              <h3 className="text-base font-bold text-[#0F2854]">
                {embedded ? 'Nhận xét của AI' : 'Phân tích AI theo tiêu chí'}
              </h3>
            </div>
            {!embedded && resolvedDualModel && (
              <DualModelScoreCard
                summary={resolvedDualModel}
                maxPoints={activeMaxPoints}
                className="mt-3"
              />
            )}
            {embedded && feedback && (
              <div className={cn('mt-2 space-y-1.5', feedbackTextClass)}>
                {feedback.split('\n').map((line) => (
                  <p key={line}>{line}</p>
                ))}
              </div>
            )}
            {!embedded && (feedback || !resolvedDualModel) && (
              <p className="mt-2 max-h-72 overflow-y-auto rounded-xl border border-[#9EB7D2] p-3 text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                {feedback || 'Chưa có phân tích chấm điểm của AI để hiển thị.'}
              </p>
            )}
            {activeCriterionDetails.length > 0 && (
              <div
                ref={rubricTableRef}
                className="mt-3 overflow-x-auto rounded-xl border border-[#B6CDE5]"
              >
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#E6F3FB] text-[#174785]">
                    <tr>
                      <th className="px-3 py-2 font-bold">Tiêu chí chấm</th>
                      <th className="w-px py-2 pr-5 pl-1.5 text-left font-bold">Điểm</th>
                    </tr>
                  </thead>
                  <tbody className={ds.dividedRows}>
                    {activeCriterionDetails.map((criterion) => {
                      const scale = !embedded ? 1 : activeMaxPoints != null && activeMaxPoints > 0
                        ? activeMaxPoints / 10 : null
                      const earned = criterion.auditedScore ?? criterion.aiScore
                      const comment = cleanComment(conversation ? rubricSummary(criterion.aiComment ?? criterion.comment) : criterion.comment).replace(
                        'đáp ứng tốt tiêu chí "' + criterion.criterionName + '"',
                        'đáp ứng tốt tiêu chí',
                      )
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
                            isSelectedCriterion ? 'bg-[#eefaf5]' : cn('bg-white', ds.listRowHover),
                          )}
                        >
                          <td className="py-1.5 pr-2.5 pl-3 text-[#0F2854]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span
                                className={
                                  embedded
                                    ? 'text-sm font-semibold text-[#111827]'
                                    : 'text-sm font-bold'
                                }
                              >
                                {criterion.criterionName}
                              </span>
                              {matchedMarker &&
                              matchedIdx !== undefined &&
                              activeAudioUrl &&
                              !activeIsTextWriting ? (
                                <button
                                  type="button"
                                  title="Nghe từ mốc gợi ý trong bản ghi câu trả lời"
                                  aria-label={
                                    'Nghe từ mốc gợi ý ' +
                                    formatTimelineTime(matchedMarker.startSec) +
                                    ' cho ' +
                                    criterion.criterionName
                                  }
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
                            {conversation && criterion.aiComment != null && criterion.comment && criterion.comment !== criterion.aiComment && (
                              <p className="mt-1 text-sm">Giảng viên · {criterion.comment}</p>
                            )}
                            {comment && (
                              <p
                                className={cn(
                                  'mt-0.5 text-[13px] leading-normal wrap-anywhere',
                                  embedded ? 'font-medium text-[#344054]' : 'text-[#365679]',
                                )}
                              >
                                {comment}
                              </p>
                            )}
                            {criterion.bandDescriptors && criterion.bandDescriptors.length > 0 && (
                              <details className="mt-1.5 rounded-lg border border-[#DCE8F2] bg-[#F8FBFF] px-2.5 py-1">
                                <summary className="cursor-pointer text-[11px] font-semibold text-[#1C4D8D]">
                                  Xem mô tả mức Band ({criterion.bandDescriptors.length} mức)
                                </summary>
                                <div className="mt-1.5 space-y-1 border-t border-[#DCE8F2] pt-1.5 text-[11px] leading-relaxed text-[#1E3A5F]">
                                  {criterion.bandDescriptors.map((b, bIdx) => (
                                    <p key={`${b.band}-${bIdx}`}>
                                      <strong className="font-mono text-[#0F2854]">Band {b.band}:</strong>{' '}
                                      {b.descriptor}
                                    </p>
                                  ))}
                                </div>
                              </details>
                            )}
                          </td>
                          <td className="py-1.5 pr-5 pl-1.5 text-left align-top text-sm font-bold whitespace-nowrap text-[#1C4D8D] tabular-nums">
                            {scale == null ? <span title="Chưa có trọng số câu hỏi">—</span> : (
                              <>
                                {earned == null ? '—' : (earned * scale).toFixed(2)}
                                <span className="font-medium text-[#526D8F]">
                                  {' '}/ {(criterion.maxScore * scale).toFixed(2)}
                                </span>
                              </>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {embedded && resolvedDualModel && (
              <JudgeScoreSummary key={activeSub?.submissionId} summary={resolvedDualModel} maxPoints={activeMaxPoints} />
            )}
          </section>
        )}
      </div>

      {!roleplay && followUpView}
    </>
  )
}
