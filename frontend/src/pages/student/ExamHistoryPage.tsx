import { StatusTabs } from '@/components/common/StatusTabs'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Award,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  FileCheck2,
  FileText,
  LoaderCircle,
  Eye,
  Clock3,
  MapPin,
  MessageSquareText,

} from 'lucide-react'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { isPublishedOfficialTicket } from '@/lib/officialExamStatus'
import {
  countWords,
  getArchetypeMeta,
  resolveSubItemMaxPointsFromGroup,
} from '@/lib/mf04V4Archetypes'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { CompactPagination } from '@/components/common/CompactPagination'
import { BannerFact, PageBanner, SectionHeader } from '@/design/ui'
import { ds } from '@/design/system'
import apiClient from '@/services/api.client'
import { appealsService } from '@/services/appeals.service'
import { officialExamService } from '@/services/officialExam.service'
import { EmptyState } from '@/components/common/EmptyState'
import { QuestionImage } from '@/components/question/QuestionImage'
import type { Appeal } from '@/types/appeal.types'
import type {
  StudentOfficialExamGrade,
  StudentOfficialExamQuestionScorecard,
} from '@/types/officialExam.types'

interface LiveOfficialExamSummary {
  ticketId: string
  shiftId: string
  courseCode: string
  courseName: string
  sessionTitle: string
  shiftName: string
  roomLab: string
  examDate: string
  startTime: string
  endTime: string
  seatNumber: number
  status: string
  shiftStatus?: string
  submittedAt?: string | null
  hasNoAnswers?: boolean
  finalScore: number | null
  isLocked: boolean
  isGradesPublished?: boolean
  gradesPublishedAt?: string | null
  studentAcknowledgementStatus: string
}

/**
 * The official-grade endpoint deliberately rejects every state before publication.
 * Keep those tickets in the exam workspace, not in this published-results view.
 */
function unwrapDashboardPayload<T>(payload: unknown): T {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>
    return (record.value ?? record.Value ?? record.data ?? record.Data ?? payload) as T
  }
  return payload as T
}

function extractErrorMessage(error: unknown, fallback = 'Không thể tải dữ liệu lịch sử.') {
  return userMessage(error, fallback)
}

function formatDateTime(value: string | null) {
  if (!value) return 'Chưa ghi nhận'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(date)
}

function formatRoomLabel(roomLab?: string | null) {
  const trimmed = (roomLab ?? '').trim()
  if (!trimmed) return 'Phòng thi'
  return /^phòng\b/i.test(trimmed) ? trimmed : `Phòng ${trimmed}`
}

function formatSectionHeading(orderIndex?: number | null, title?: string | null) {
  const trimmed = (title ?? '').trim()
  if (trimmed) {
    if (orderIndex != null && !/^phần\s+\d+\s*[:.-]?/i.test(trimmed)) {
      return `Phần ${orderIndex}: ${trimmed}`
    }
    return trimmed
  }
  return orderIndex != null ? `Phần ${orderIndex}` : 'Nội dung thi'
}

function readOptionalScorecardSubmissionId(question: StudentOfficialExamQuestionScorecard): string | null {
  const raw = question.submissionId
  return typeof raw === 'string' && raw.trim() ? raw.trim() : null
}

function buildQuestionNumberById(
  scorecard: readonly StudentOfficialExamQuestionScorecard[],
): Map<string, number> {
  const map = new Map<string, number>()
  let nextNumber = 1
  for (const q of scorecard) {
    if (!map.has(q.questionId)) {
      map.set(q.questionId, nextNumber)
      nextNumber += 1
    }
  }
  return map
}

function isWrittenScorecardRow(question: StudentOfficialExamQuestionScorecard): boolean {
  return (
    question.archetypeCode === 'TEXT_WRITING' ||
    question.gradingMode === 'TEXT_RUBRIC' ||
    Boolean(question.writtenAnswerText?.trim())
  )
}

function isSubItemScorecardRow(question: StudentOfficialExamQuestionScorecard): boolean {
  return question.questionItemOrderIndex != null
}

function buildScorecardRowKey(
  question: StudentOfficialExamQuestionScorecard,
  idx: number,
): string {
  return `${question.questionId}-${question.questionItemId ?? 'main'}-${idx}`
}

function formatSubItemWeight(weight: number): string {
  return Number.isInteger(weight) ? String(weight) : weight.toFixed(2)
}

const officialWarningChip = cn(ds.infoChip, 'border-[#ead39a] bg-[#fff7e2] text-[#80540c]')
const officialAppealRepliedChip = cn(ds.infoChip, 'border-[#d4c4f5] bg-[#f3edff] text-[#5d3ba6]')

function officialAppealStatusChip(status: string) {
  const normalized = status.trim().toUpperCase()
  if (normalized === 'APPROVED' || normalized === 'REJECTED') return officialAppealRepliedChip
  if (['SUBMITTED_TO_EXAM_OFFICE', 'SUBMITTED', 'PENDING'].includes(normalized)) return ds.infoChip
  return isPendingAppealStatus(normalized) ? officialWarningChip : ds.mutedChip
}

function isPendingAppealStatus(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  return (
    normalized === 'SUBMITTED_TO_EXAM_OFFICE' ||
    normalized === 'SUBMITTED' ||
    normalized === 'PENDING' ||
    normalized === 'ASSIGNED_TO_LECTURER' ||
    normalized === 'ASSIGNED' ||
    normalized === 'REGRADED_BY_LECTURER' ||
    normalized === 'REGRADED'
  )
}

function formatAppealStatusLabel(status?: string | null) {
  const normalized = (status ?? '').trim().toUpperCase()
  if (normalized === 'SUBMITTED_TO_EXAM_OFFICE' || normalized === 'SUBMITTED' || normalized === 'PENDING') {
    return 'Đã gửi Khảo thí'
  }
  if (normalized === 'ASSIGNED_TO_LECTURER' || normalized === 'ASSIGNED') {
    return 'Đã phân công giảng viên chấm lại'
  }
  if (normalized === 'REGRADED_BY_LECTURER' || normalized === 'REGRADED') {
    return 'Giảng viên đã chấm lại'
  }
  if (normalized === 'APPROVED') return 'Đã chấp thuận'
  if (normalized === 'REJECTED') return 'Không chấp thuận'
  return status || 'Đang xử lý'
}

export function OfficialExamScorecardView({
  ticket,
  grade,
  appeal,
  appeals,
  focusAppeal = false,
  focusedAppealId,
  appealScope = 'whole',
  onChangeAppealScope,
  appealReason,
  appealReasonError,
  onChangeAppealReason,
  onAcknowledge,
  onCreateAppeal,
  busy,
}: {
  ticket: LiveOfficialExamSummary
  grade: StudentOfficialExamGrade
  appeal?: Appeal | undefined
  appeals?: Appeal[]
  focusAppeal?: boolean
  focusedAppealId?: string | null
  appealScope?: string
  onChangeAppealScope?: (next: string) => void
  appealReason: string
  appealReasonError: string
  onChangeAppealReason: (next: string) => void
  onAcknowledge: () => void
  onCreateAppeal: () => void
  busy: boolean
}) {
  const [openQuestionKey, setOpenQuestionKey] = useState<string | null>(() =>
    grade.detailedScorecard[0] ? buildScorecardRowKey(grade.detailedScorecard[0], 0) : null,
  )
  const focusAppealSection = useCallback((node: HTMLElement | null) => {
    if (focusAppeal && node) node.scrollIntoView?.({ block: 'start' })
  }, [focusAppeal])
  const [mountedAtMs] = useState<number>(() => Date.now())
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const deadline = grade.internalAppeal.appealDeadlineAtUtc
    ? Date.parse(grade.internalAppeal.appealDeadlineAtUtc) : Number.NaN
  const hasClientClockSkewPastDeadline =
    grade.internalAppeal.canAppeal && Number.isFinite(deadline) && mountedAtMs >= deadline
  const deadlineExpired =
    !hasClientClockSkewPastDeadline && Number.isFinite(deadline) && now >= deadline
  const ticketAppeals = useMemo(
    () => (appeals ? appeals : appeal ? [appeal] : []),
    [appeal, appeals],
  )
  const hasOpenAppeal = ticketAppeals.some((item) => isPendingAppealStatus(item.status))
  const canAppeal =
    grade.internalAppeal.canAppeal &&
    Number.isFinite(deadline) &&
    !deadlineExpired &&
    grade.studentAcknowledgementStatus !== 'ACKNOWLEDGED' &&
    !hasOpenAppeal

  const hasSectionMetadata = grade.detailedScorecard.some(
    (q) => q.sectionOrderIndex != null || Boolean(q.sectionTitle?.trim()),
  )
  const questionNumberById = useMemo(
    () => buildQuestionNumberById(grade.detailedScorecard),
    [grade.detailedScorecard],
  )
  const resolvedScorecardWeights = useMemo(() => {
    const normalizedForGuard = grade.detailedScorecard.map((q, idx) => ({
      submissionId: readOptionalScorecardSubmissionId(q) ?? `scorecard-row-${idx}`,
      questionId: q.questionId,
      questionItemId:
        q.questionItemId ??
        (q.questionItemOrderIndex != null ? `order-${q.questionItemOrderIndex}` : null),
      questionItemWeight: q.questionItemWeight,
      maxPoints: q.maxPoints,
      effectiveMaxPoints: q.effectiveMaxPoints ?? null,
      score: q.score,
      weightedScore: q.weightedScore,
    }))

    return grade.detailedScorecard.map((question, idx) => {
      const effectiveMax = resolveSubItemMaxPointsFromGroup(
        normalizedForGuard[idx],
        normalizedForGuard,
      )
      if (effectiveMax === null || !Number.isFinite(effectiveMax) || effectiveMax <= 0) {
        return { maxPoints: null, weightedScore: null }
      }
      const weightedScore =
        typeof question.weightedScore === 'number' && Number.isFinite(question.weightedScore)
          ? question.weightedScore
          : (question.score / 10) * effectiveMax
      return {
        maxPoints: effectiveMax,
        weightedScore,
      }
    })
  }, [grade.detailedScorecard])

  const weightedSummary = useMemo(() => {
    let totalWeighted = 0
    let totalMaxPoints = 0
    let countWithWeight = 0
    for (const resolved of resolvedScorecardWeights) {
      if (resolved.maxPoints !== null && resolved.weightedScore !== null) {
        totalMaxPoints += resolved.maxPoints
        totalWeighted += resolved.weightedScore
        countWithWeight += 1
      }
    }
    return countWithWeight > 0
      ? {
          totalWeighted: Math.round(totalWeighted * 100) / 100,
          totalMaxPoints: Math.round(totalMaxPoints * 100) / 100,
        }
      : null
  }, [resolvedScorecardWeights])

  const groupedSections = useMemo(() => {
    const items = grade.detailedScorecard.map((question, idx) => ({ question, idx }))
    if (!hasSectionMetadata) {
      return [
        {
          key: 'default-section',
          orderIndex: null as number | null,
          title: null as string | null,
          items,
          sectionWeighted: null as number | null,
          sectionMaxPoints: null as number | null,
        },
      ]
    }

    const groups: Array<{
      key: string
      orderIndex: number | null
      title: string | null
      items: Array<{ question: StudentOfficialExamQuestionScorecard; idx: number }>
      sectionWeighted: number | null
      sectionMaxPoints: number | null
    }> = []
    const byKey = new Map<string, (typeof groups)[number]>()

    for (const entry of items) {
      const order = entry.question.sectionOrderIndex ?? null
      const title = entry.question.sectionTitle?.trim() || null
      const key = `${order ?? 'x'}::${title ?? ''}`
      let group = byKey.get(key)
      if (!group) {
        group = {
          key,
          orderIndex: order,
          title,
          items: [],
          sectionWeighted: null,
          sectionMaxPoints: null,
        }
        byKey.set(key, group)
        groups.push(group)
      }
      group.items.push(entry)
    }

    for (const group of groups) {
      let sumW = 0
      let sumM = 0
      let hasW = false
      for (const { idx } of group.items) {
        const resolved = resolvedScorecardWeights[idx]
        if (resolved && resolved.maxPoints !== null && resolved.weightedScore !== null) {
          sumM += resolved.maxPoints
          sumW += resolved.weightedScore
          hasW = true
        }
      }
      if (hasW) {
        group.sectionWeighted = Math.round(sumW * 100) / 100
        group.sectionMaxPoints = Math.round(sumM * 100) / 100
      }
    }

    return groups.sort((a, b) => {
      if (a.orderIndex != null && b.orderIndex != null) return a.orderIndex - b.orderIndex
      if (a.orderIndex != null) return -1
      if (b.orderIndex != null) return 1
      return 0
    })
  }, [grade.detailedScorecard, hasSectionMetadata, resolvedScorecardWeights])

  const isAcknowledged = grade.studentAcknowledgementStatus === 'ACKNOWLEDGED'
  const showCreateAppealForm = !isAcknowledged &&
    (ticketAppeals.length === 0 || (canAppeal && ticketAppeals.every((a) => a.status !== 'APPROVED')))

  return (
    <div className="space-y-3">
      <section aria-label="Tổng quan kết quả" className="grid gap-4 rounded-2xl border border-[#9EB7D2] bg-gradient-to-br from-[#EDF7FC] to-white p-4 shadow-[0_5px_14px_-7px_rgba(15,40,84,0.26)] sm:p-5 md:grid-cols-[minmax(0,1fr)_minmax(220px,auto)]">
        <div className="min-w-0 self-center space-y-2">
          {(grade.courseCode || ticket.courseCode) && (
            <span className={ds.infoChip}>{grade.courseCode || ticket.courseCode}</span>
          )}
          <h3 className="break-words text-xl font-bold text-[#0F2854]">
            {ticket.courseName || ticket.sessionTitle}
          </h3>
          {ticket.shiftName && <p className="text-sm font-medium text-[#1E3A5F]">{ticket.shiftName}</p>}
          <div className="flex flex-wrap gap-2 text-xs text-[#1E3A5F]">
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1.5 font-semibold">
              <MapPin className="size-3.5 shrink-0 text-[#4988C4]" aria-hidden="true" />
              {formatRoomLabel(ticket.roomLab)} · Số ghế {ticket.seatNumber}
            </span>
            {grade.publishedAt && (
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#CBD8E6] bg-white px-2.5 py-1.5 font-semibold tabular-nums">
                <CalendarDays className="size-3.5 shrink-0 text-[#4988C4]" aria-hidden="true" />
                Công bố lúc {formatDateTime(grade.publishedAt)}
              </span>
            )}
          </div>
          <p className="break-words text-xs text-[#1E3A5F]">
            <strong>Người công bố:</strong> {grade.publishedBy?.trim() || 'Phòng Khảo thí'}
          </p>
        </div>

        <div className="self-center space-y-3 rounded-xl bg-gradient-to-br from-[#0F2854] to-[#1C4D8D] p-4 shadow-[0_8px_18px_-7px_rgba(15,40,84,0.5)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold text-[#DCEEFE]">Điểm chính thức</p>
            {isAcknowledged ? (
              <span className={ds.successChip}>Đã xác nhận</span>
            ) : hasOpenAppeal ? (
              <span className={officialWarningChip}>Đang phúc khảo</span>
            ) : grade.internalAppeal.canAcknowledge ? (
              <span className={officialWarningChip}>Chờ xác nhận</span>
            ) : null}
          </div>
          <p className="text-4xl leading-none font-black tracking-tight tabular-nums text-white">
            {grade.totalScore === null ? '—' : grade.totalScore.toFixed(2)}
            {grade.totalScore !== null && <span className="ml-1 text-sm font-semibold text-[#DCEEFE]">/10</span>}
          </p>
          {grade.studentAcknowledgementStatus !== 'ACKNOWLEDGED' && (
            <button
              type="button"
              disabled={busy || !grade.internalAppeal.canAcknowledge}
              onClick={onAcknowledge}
              className={cn(ds.outlineButton, 'h-auto min-h-9 w-full px-3 py-1.5 text-xs')}
            >
              <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
              Xác nhận đồng ý điểm thi
            </button>
          )}
        </div>
      </section>

      <div className="space-y-3">
        {grade.detailedScorecard.length === 0 ? (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-dashed border-[#9EB7D2] bg-white px-3.5 py-2.5 text-sm text-[#1E3A5F]">
            <FileCheck2 className="size-4 shrink-0 text-[#4988C4]" aria-hidden="true" />
            Chưa có chi tiết từng câu hỏi cho ca thi này.
          </p>
        ) : (
          <>
            {weightedSummary && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5 text-xs text-[#1E3A5F]">
                <span className="font-semibold">
                  Tổng điểm quy đổi theo trọng số đề thi
                </span>
                <span className="font-mono font-bold text-[#0F2854] tabular-nums">
                  {weightedSummary.totalWeighted.toFixed(2)} / {weightedSummary.totalMaxPoints.toFixed(2)} đ
                </span>
              </div>
            )}

            {groupedSections.map((group) => (
              <div key={group.key} className="space-y-2">
                {hasSectionMetadata && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#EEF5FB] px-3.5 py-2">
                    <p className="text-xs font-bold text-[#0F2854]">
                      {formatSectionHeading(group.orderIndex, group.title)}
                    </p>
                    {group.sectionMaxPoints !== null && group.sectionWeighted !== null && (
                      <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#1C4D8D] tabular-nums">
                        Phần: {group.sectionWeighted.toFixed(2)}/{group.sectionMaxPoints.toFixed(2)} đ
                      </span>
                    )}
                  </div>
                )}

                {group.items.map(({ question, idx }) => {
                  const itemKey = buildScorecardRowKey(question, idx)
                  const isOpen = openQuestionKey === itemKey
                  const isSubItem = isSubItemScorecardRow(question)
                  const isWritten = isWrittenScorecardRow(question)
                  const writtenText = question.writtenAnswerText?.trim() ?? ''
                  const writtenWordCount = isWritten ? countWords(writtenText) : 0
                  const hasAnswerContent = isWritten
                    ? Boolean(writtenText)
                    : Boolean(question.studentTranscript?.trim())
                  const isUnanswered =
                    !hasAnswerContent &&
                    question.score === 0 &&
                    question.criteriaScores.length === 0
                  const resolvedWeight = resolvedScorecardWeights[idx]
                  const effectiveMaxPoints = resolvedWeight?.maxPoints ?? null
                  const displayWeighted =
                    effectiveMaxPoints !== null && resolvedWeight?.weightedScore != null
                      ? Math.round(resolvedWeight.weightedScore * 100) / 100
                      : null
                  const questionTypeLabel =
                    question.questionTypeName?.trim() || question.questionTypeCode?.trim() || null
                  const archetypeShortLabel =
                    question.archetypeCode && question.archetypeCode !== 'ORAL_STANDARD'
                      ? getArchetypeMeta(question.archetypeCode).shortLabel
                      : isWritten
                        ? getArchetypeMeta('TEXT_WRITING').shortLabel
                        : null
                  const showArchetypeBadge =
                    Boolean(archetypeShortLabel) &&
                    archetypeShortLabel?.toLowerCase() !== questionTypeLabel?.toLowerCase()
                  const parentQuestionNumber = questionNumberById.get(question.questionId) ?? idx + 1
                  const hasSubItemWeight =
                    isSubItem &&
                    typeof question.questionItemWeight === 'number' &&
                    Number.isFinite(question.questionItemWeight) &&
                    question.questionItemWeight > 0
                  const subItemPrompt = question.questionItemPrompt?.trim() || null
                  const parentContent = question.questionContent?.trim() || null
                  const headerSummaryText =
                    isSubItem && subItemPrompt
                      ? subItemPrompt
                      : parentContent || question.questionTitle || `Câu hỏi #${parentQuestionNumber}`
                  const showParentStimulusContext =
                    isSubItem &&
                    Boolean(subItemPrompt) &&
                    Boolean(parentContent) &&
                    parentContent !== subItemPrompt
                  return (
                    <article
                      key={itemKey}
                      className="overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white"
                    >
                      <button
                        type="button"
                        onClick={() => setOpenQuestionKey(isOpen ? null : itemKey)}
                        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[#4988C4]/14"
                        aria-expanded={isOpen}
                      >
                        <span className="min-w-0">
                          <span className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-[#1C4D8D]">
                            <span>
                              Câu {parentQuestionNumber}
                              {question.slotOrder != null && question.slotOrder !== parentQuestionNumber
                                ? ` (Câu ${question.slotOrder})`
                                : ''}{' '}
                              ·{' '}
                              {question.questionTitle ||
                                (isWritten ? 'Bài viết luận' : 'Câu hỏi vấn đáp')}
                            </span>
                            {isSubItem && (
                              <span className="rounded-full border border-[#7CB0E0] bg-[#E7F3FB] px-2 py-0.5 text-[11px] font-bold text-[#1C4D8D]">
                                Ý {question.questionItemOrderIndex}
                              </span>
                            )}
                            {hasSubItemWeight && (
                              <span className="rounded-full border border-[#CBD8E6] bg-[#F8FBFD] px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F] tabular-nums">
                                Trọng số ý: {formatSubItemWeight(question.questionItemWeight!)}
                              </span>
                            )}
                            {showArchetypeBadge && archetypeShortLabel && (
                              <span
                                className={cn(
                                  'rounded-full border px-2 py-0.5 text-[11px] font-semibold',
                                  isWritten
                                    ? 'border-[#9ed8c2] bg-[#edfbf6] text-[#0f765b]'
                                    : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
                                )}
                              >
                                {archetypeShortLabel}
                              </span>
                            )}
                            {questionTypeLabel && (
                              <span className="rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2 py-0.5 text-[11px] font-semibold text-[#1E3A5F]">
                                {questionTypeLabel}
                              </span>
                            )}
                            {isUnanswered && (
                              <span className="rounded-full border border-[#f0c5c9] bg-[#fff5f6] px-2 py-0.5 text-[11px] font-bold text-[#a43c47]">
                                Bỏ trống · 0đ
                              </span>
                            )}
                          </span>
                          <span
                            className={cn(
                              'mt-1 block text-sm leading-relaxed font-semibold whitespace-pre-line text-[#0F2854]',
                              !isOpen && 'line-clamp-2',
                            )}
                          >
                            {headerSummaryText}
                          </span>
                        </span>
                        <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5 tabular-nums">
                          {effectiveMaxPoints !== null && displayWeighted !== null && (
                            <span className="rounded-full border border-[#b7e4cf] bg-[#edfbf6] px-2.5 py-1 font-mono text-xs font-bold text-[#0f765b]">
                              {displayWeighted.toFixed(2)}/{effectiveMaxPoints.toFixed(2)} đ
                            </span>
                          )}
                          <span className="rounded-full bg-[#4988C4]/16 px-2.5 py-1 text-sm font-bold text-[#1C4D8D]">
                            {question.score.toFixed(1)}/10
                          </span>
                          <ChevronDown
                            className={cn('size-4 text-[#1E3A5F] transition', isOpen && 'rotate-180')}
                          />
                        </span>
                      </button>

                      {isOpen && (
                        <div className="space-y-3 border-t border-[#9EB7D2] px-4 py-4">
                          {showParentStimulusContext && parentContent ? (
                            <div className="rounded-xl border border-[#CBD8E6] bg-[#F8FBFD] p-3">
                              <p className="text-xs font-bold text-[#1E3A5F]">
                                Ngữ liệu / Đề bài gốc
                              </p>
                              <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
                                {parentContent}
                              </p>
                            </div>
                          ) : null}

                          {question.questionImageUrl?.trim() ? (
                            <div className="overflow-hidden rounded-xl border border-[#9EB7D2] bg-white p-3">
                              <QuestionImage
                                imageUrl={question.questionImageUrl}
                                imageAlt={question.questionImageDescription}
                                framed={false}
                                showCaption={false}
                                className="w-full overflow-hidden rounded-xl"
                              />
                            </div>
                          ) : null}

                          {isWritten ? (
                            <div className="rounded-xl border border-[#b7e4cf] bg-[#f4fbf8] p-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="flex items-center gap-1.5 text-xs font-bold text-[#0f765b]">
                                  <FileText className="size-3.5" aria-hidden="true" />
                                  Bài viết của bạn
                                </p>
                                <span className="rounded-full border border-[#b7e4cf] bg-white px-2.5 py-0.5 text-[11px] font-bold text-[#0f765b] tabular-nums">
                                  {writtenWordCount} từ
                                </span>
                              </div>
                              <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
                                {writtenText || 'Không ghi nhận nội dung bài viết cho câu hỏi này.'}
                              </p>
                            </div>
                          ) : (
                            <div className="rounded-xl bg-[#4988C4]/16 p-3">
                              <p className="text-xs font-bold text-[#1C4D8D]">
                                Câu trả lời của bạn
                              </p>
                              <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#0F2854]">
                                {question.studentTranscript?.trim() ||
                                  'Không ghi nhận nội dung trả lời cho câu hỏi này.'}
                              </p>
                            </div>
                          )}

                          <div className="rounded-xl border border-[#d9f3ea] bg-[#f4fbf8] p-3">
                            <p className="flex items-center gap-1.5 text-xs font-bold text-[#14765e]">
                              <MessageSquareText className="size-3.5" />
                              Nhận xét đánh giá
                            </p>
                            <p className="mt-1.5 text-sm leading-relaxed whitespace-pre-line text-[#1E3A5F]">
                              {question.strengths?.trim() ||
                                (isUnanswered
                                  ? 'Thí sinh không có câu trả lời cho câu hỏi này (0.00 điểm).'
                                  : 'Đã chấm điểm theo tiêu chí đánh giá.')}
                            </p>
                            {question.lecturerOverrideReason?.trim() && (
                              <p className="mt-2 rounded-lg bg-white px-2.5 py-1.5 text-xs font-semibold text-[#1C4D8D]">
                                Ghi chú hậu kiểm của Giảng viên: {question.lecturerOverrideReason}
                              </p>
                            )}
                          </div>

                          {question.criteriaScores.length > 0 && (
                            <div className="space-y-2">
                              <p className="text-xs font-bold tracking-[0.04em] text-[#1C4D8D] uppercase">
                                Chi tiết theo tiêu chí chấm
                              </p>
                              {question.criteriaScores.map((criterion, cIdx) => {
                                const ratio =
                                  criterion.maxScore > 0
                                    ? Math.min(
                                        100,
                                        Math.max(0, (criterion.score / criterion.maxScore) * 100),
                                      )
                                    : 0
                                return (
                                  <div
                                    key={`${criterion.criterionName}-${cIdx}`}
                                    className="rounded-xl border border-[#9EB7D2] px-3 py-2.5"
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <p className="text-sm font-bold text-[#0F2854]">
                                        {criterion.criterionName}
                                      </p>
                                      <p className="shrink-0 text-sm font-bold text-[#1C4D8D]">
                                        {criterion.score.toFixed(1)}/{criterion.maxScore.toFixed(1)}
                                      </p>
                                    </div>
                                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#eef2f7]">
                                      <div
                                        className="h-full rounded-full bg-[#4f7df0]"
                                        style={{ width: `${ratio}%` }}
                                      />
                                    </div>
                                    {criterion.comment && (
                                      <p className="mt-2 text-sm leading-relaxed text-[#1E3A5F]">
                                        {criterion.comment}
                                      </p>
                                    )}
                                  </div>
                                )
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            ))}
          </>
        )}
      </div>

      <section
        ref={focusedAppealId ? undefined : focusAppealSection}
        aria-label={ticketAppeals.length > 0 ? 'Đơn phúc khảo' : undefined}
        className={ticketAppeals.length === 0 && !isAcknowledged ? 'rounded-2xl border border-[#9EB7D2] bg-white p-4 shadow-[0_5px_14px_-7px_rgba(15,40,84,0.26)]' : undefined}
      >
        {ticketAppeals.length > 0 && (
          <h3 className="mb-2 flex items-center gap-2 text-base font-bold text-[#0F2854]">
            <MessageSquareText className="size-4 text-[#1C4D8D]" aria-hidden="true" />
            Phúc khảo nội bộ
          </h3>
        )}
        {ticketAppeals.length === 0 && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-2 text-base font-bold text-[#0F2854]">
                <MessageSquareText className="size-4 text-[#1C4D8D]" aria-hidden="true" />
                Phúc khảo nội bộ
              </h3>
              {!isAcknowledged && (
                <span className={ds.mutedChip}>Thời hạn {grade.internalAppeal.appealDeadlineDays} ngày</span>
              )}
            </div>
            <div className={cn(
              'flex items-start gap-2 rounded-xl border px-3 py-2.5 text-sm font-medium',
              isAcknowledged
                ? 'mt-2 border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                : 'mt-3 border-[#CBD8E6] bg-[#F4FBFD] text-[#1E3A5F]',
            )}>
              {isAcknowledged && <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
              <p>{grade.internalAppeal.instruction}</p>
            </div>
            {!isAcknowledged && (
              <p className="mt-1 text-xs text-[#1E3A5F]">
                Hạn gửi phúc khảo: {formatDateTime(grade.internalAppeal.appealDeadlineAtUtc)} (giờ Việt Nam)
              </p>
            )}
            {!isAcknowledged && deadlineExpired && (
              <p role="status" className="mt-2 text-sm">
                Đã hết hạn gửi phúc khảo.
              </p>
            )}
          </>
        )}

        {ticketAppeals.length > 0 && (
          <div className="space-y-2">
            {ticketAppeals.map((item) => (
              <div
                key={item.id}
                ref={focusedAppealId === item.id ? focusAppealSection : undefined}
                className="space-y-3 rounded-2xl border border-[#CBD8E6] bg-white p-4 text-sm text-[#0F2854] shadow-[0_5px_14px_-7px_rgba(15,40,84,0.26)]"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={officialAppealStatusChip(item.status)}>
                    {formatAppealStatusLabel(item.status)}
                  </span>
                  <span className={ds.mutedChip}>
                    {item.submissionId ? 'Theo câu hỏi cụ thể' : 'Toàn bài'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 text-[#1E3A5F] tabular-nums">
                  <p><strong>Ngày gửi:</strong> {formatDateTime(item.createdAt)}</p>
                  {item.resolvedAt && <p><strong>Ngày phản hồi:</strong> {formatDateTime(item.resolvedAt)}</p>}
                </div>
                <p className="break-words"><strong>Lý do:</strong> {item.reason}</p>
                {['APPROVED', 'REJECTED'].includes(item.status.toUpperCase()) && (
                  <p className="font-semibold tabular-nums">
                    {item.status.toUpperCase() === 'REJECTED'
                      ? 'Giữ nguyên điểm'
                      : item.originalScore == null || item.proposedScore == null
                        ? 'Đã chấp thuận phúc khảo'
                        : item.proposedScore === item.originalScore
                          ? 'Giữ nguyên điểm'
                          : `Điều chỉnh điểm: ${item.originalScore.toFixed(2)} → ${item.proposedScore.toFixed(2)}/10`}
                  </p>
                )}
                {item.decisionNotes ? (
                  <p className="break-words border-t border-[#E2EAF2] pt-2 leading-relaxed text-[#1E3A5F]">
                    <strong>Quyết định của Khảo thí:</strong> {item.decisionNotes}
                  </p>
                ) : null}
              </div>
            ))}
          </div>
        )}

        {showCreateAppealForm && (
          <div className="mt-3 space-y-2.5">
            {grade.detailedScorecard.length > 0 && onChangeAppealScope && (
              <div>
                <label
                  htmlFor="appeal-scope"
                  className="mb-1.5 block text-xs font-bold text-[#0F2854]"
                >
                  Phạm vi phúc khảo
                </label>
                <select
                  id="appeal-scope"
                  value={appealScope}
                  disabled={!canAppeal || busy}
                  onChange={(event) => onChangeAppealScope(event.target.value)}
                  className="min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 py-2 text-sm font-medium text-[#0F2854] outline-none focus:border-[#1C4D8D] disabled:cursor-not-allowed disabled:bg-[#f0f3f7] disabled:opacity-70"
                >
                  <option value="whole">Toàn bộ bài thi (mặc định)</option>
                  {grade.detailedScorecard.map((q, idx) => {
                    const submissionId = readOptionalScorecardSubmissionId(q)
                    const optionValue = submissionId ? `sub:${submissionId}` : `q:${idx}`
                    const parentNumber = questionNumberById.get(q.questionId) ?? idx + 1
                    const optionLabel = isSubItemScorecardRow(q)
                      ? `Câu ${parentNumber} · Ý ${q.questionItemOrderIndex}: ${q.questionItemPrompt?.trim() || q.questionTitle || `Câu hỏi #${parentNumber}`}`
                      : `Câu ${parentNumber}: ${q.questionTitle || `Câu hỏi #${parentNumber}`}`
                    return (
                      <option key={buildScorecardRowKey(q, idx)} value={optionValue}>
                        {optionLabel} ({q.score.toFixed(1)}/10)
                      </option>
                    )
                  })}
                </select>
              </div>
            )}
            <div>
              <label
                htmlFor="appeal-reason"
                className={cn(fieldLabelClass(Boolean(appealReasonError)), 'mb-1.5 block')}
              >
                Lý do phúc khảo
              </label>
              <textarea
                id="appeal-reason"
                value={appealReason}
                disabled={!canAppeal || busy}
                onChange={(event) => onChangeAppealReason(event.target.value)}
                aria-invalid={appealReasonError ? true : undefined}
                placeholder="Nhập lý do đề nghị phúc khảo chi tiết (tối thiểu 10 ký tự)..."
                className={cn(
                  'min-h-20 w-full rounded-xl border border-[#4988C4] bg-white p-3 text-sm text-[#0F2854] placeholder:text-[#27476E] outline-none focus:border-[#1C4D8D] disabled:cursor-not-allowed disabled:bg-[#f0f3f7] disabled:opacity-70',
                  appealReasonError && fieldInvalidClass,
                )}
              />
              <FieldError message={appealReasonError} />
            </div>
            <button
              type="button"
              disabled={busy || !canAppeal}
              onClick={onCreateAppeal}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#1C4D8D] px-4 py-2 text-xs font-bold text-white transition duration-200 hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] disabled:opacity-60 motion-reduce:transform-none"
            >
              Gửi đơn phúc khảo
            </button>
          </div>
        )}
      </section>
    </div>
  )
}

function formatOfficialExamWindow(start: string, end: string, examDate: string) {
  const startDate = new Date(start)
  if (Number.isNaN(startDate.getTime())) return formatDateTime(start || examDate)

  const date = new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Asia/Ho_Chi_Minh',
  })
  const time = new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  })
  const day = date.format(startDate)
  const startTime = time.format(startDate)
  const endDate = new Date(end)
  if (Number.isNaN(endDate.getTime())) return `${startTime} · ${day}`

  const endTime = time.format(endDate)
  const endDay = date.format(endDate)
  return day === endDay
    ? `${startTime}–${endTime} · ${day}`
    : `${startTime} · ${day} – ${endTime} · ${endDay}`
}

const OFFICIAL_LIST_PAGE_SIZE = 5

function OfficialExamLists({
  tickets, appeals, onOpen,
}: {
  tickets: LiveOfficialExamSummary[]
  appeals: Appeal[]
  onOpen: (id: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'upcoming' | 'live' | 'awaiting' | 'published'>('all')
  const [page, setPage] = useState(1)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const SUBMITTED_OR_FINISHED_TICKET_STATUSES = new Set([
    'SUBMITTED',
    'AI_GRADED',
    'AUDITED',
    'LOCKED',
    'PUBLISHED',
  ])
  const statusOf = (ticket: LiveOfficialExamSummary) => {
    if (isPublishedOfficialTicket(ticket.status, ticket)) return 'published'
    const shiftStatus = (ticket.shiftStatus ?? '').trim().toLowerCase()
    const ticketStatus = ticket.status.trim().toUpperCase()
    if (shiftStatus === 'cancelled') {
      return 'cancelled'
    }
    if (shiftStatus === 'completed' || shiftStatus === 'closed') {
      return 'awaiting'
    }
    if (Boolean(ticket.submittedAt) || SUBMITTED_OR_FINISHED_TICKET_STATUSES.has(ticketStatus)) {
      return 'awaiting'
    }
    if (Date.parse(ticket.endTime) <= now) return 'awaiting'
    if (shiftStatus === 'in_progress' || ticketStatus === 'IN_PROGRESS') return 'live'
    if (shiftStatus === 'scheduled') return 'upcoming'
    return Date.parse(ticket.startTime) <= now ? 'live' : 'upcoming'
  }
  const filters = [
    { value: 'all', label: 'Tất cả', count: tickets.length },
    { value: 'upcoming', label: 'Sắp tới', count: tickets.filter((ticket) => statusOf(ticket) === 'upcoming').length },
    { value: 'live', label: 'Đang diễn ra', count: tickets.filter((ticket) => statusOf(ticket) === 'live').length },
    { value: 'awaiting', label: 'Chờ công bố điểm', count: tickets.filter((ticket) => statusOf(ticket) === 'awaiting').length },
    { value: 'published', label: 'Đã có điểm', count: tickets.filter((ticket) => statusOf(ticket) === 'published').length },
  ] as const
  const latestByTicket = new Map<string, Appeal>()
  for (const appeal of appeals) {
    const latest = latestByTicket.get(appeal.ticketId)
    if (!latest || Date.parse(appeal.createdAt) > Date.parse(latest.createdAt)) {
      latestByTicket.set(appeal.ticketId, appeal)
    }
  }
  const rows = tickets.filter((ticket) => statusFilter === 'all' || statusOf(ticket) === statusFilter)
  const rank = { live: 0, upcoming: 1, awaiting: 2, published: 3, cancelled: 4 }
  rows.sort((a, b) => {
    const first = statusOf(a)
    const second = statusOf(b)
    if (first !== second) return rank[first] - rank[second]
    if (first === 'awaiting' || first === 'published') {
      return Date.parse(b.gradesPublishedAt || b.startTime) - Date.parse(a.gradesPublishedAt || a.startTime)
    }
    return Date.parse(a.startTime) - Date.parse(b.startTime)
  })

  const pageCount = Math.max(1, Math.ceil(rows.length / OFFICIAL_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * OFFICIAL_LIST_PAGE_SIZE
  const visibleRows = rows.slice(start, start + OFFICIAL_LIST_PAGE_SIZE)

  return (
    <div className="space-y-4">
      <StatusTabs
        label="Trạng thái lịch thi"
        value={statusFilter}
        options={filters}
        onChange={(status) => {
          setStatusFilter(status)
          setPage(1)
        }}
      />
      {rows.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={tickets.length ? 'Chưa có ca phù hợp' : 'Chưa có lịch thi chính thức'}
          description={
            tickets.length
              ? 'Chọn trạng thái khác để xem danh sách ca thi.'
              : 'Lịch thi sẽ hiển thị tại đây khi bạn được xếp ca.'
          }
        />
      ) : (
        <ul className="-mx-3.5 divide-y divide-[#B7CBE0] border-y border-[#B7CBE0] bg-white">
          {visibleRows.map((ticket) => {
            const published = isPublishedOfficialTicket(ticket.status, ticket)
            const appeal = latestByTicket.get(ticket.ticketId)
            const status = statusOf(ticket)
            const shiftStatus = (ticket.shiftStatus ?? '').trim().toLowerCase()
            const ticketStatus = ticket.status.trim().toUpperCase()
            const isCancelledShift = shiftStatus === 'cancelled'
            const hasSubmitted =
              Boolean(ticket.submittedAt) || SUBMITTED_OR_FINISHED_TICKET_STATUSES.has(ticketStatus)
            const ended = status === 'awaiting' || status === 'published'
            const appealStatus = appeal?.status.trim().toUpperCase()
            const appealLabel = appealStatus === 'APPROVED' || appealStatus === 'REJECTED'
              ? 'Phúc khảo đã phản hồi'
              : appealStatus === 'CANCELLED'
                ? 'Đã hủy đơn phúc khảo'
                : ['SUBMITTED_TO_EXAM_OFFICE', 'SUBMITTED', 'PENDING'].includes(appealStatus ?? '')
                  ? 'Đã gửi đơn phúc khảo'
                  : 'Phúc khảo đang xử lý'
            const title = ticket.sessionTitle || ticket.courseName || ticket.courseCode || 'Ca thi chính thức'

            return (
              <li
                key={ticket.ticketId}
                className="grid gap-3 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(10rem,0.55fr)_6rem_9rem] lg:items-center lg:gap-6"
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ticket.courseCode && <span className={cn(ds.mutedChip, 'font-mono')}>{ticket.courseCode}</span>}
                    <span className={cn(
                      ds.infoChip,
                      isCancelledShift
                        ? 'border-[#f0c5c9] bg-[#fff5f6] text-[#a43c47]'
                        : ended
                          ? ds.mutedChip
                          : status === 'live'
                            ? 'border-[#83cfc8] bg-[#d6f5ef] text-[#075e57]'
                            : 'border-[#abc8ec] bg-[#e3efff] text-[#174786]',
                    )}>
                      {isCancelledShift
                        ? 'Ca thi đã hủy'
                        : ended
                          ? hasSubmitted && !published
                            ? 'Đã nộp bài'
                            : 'Đã kết thúc'
                          : status === 'live'
                            ? 'Đang diễn ra'
                            : 'Sắp diễn ra'}
                    </span>
                    {ended && !isCancelledShift && (
                      <span className={published ? ds.successChip : officialWarningChip}>
                        {published ? 'Đã công bố điểm' : 'Chờ công bố điểm'}
                      </span>
                    )}
                    {published && ticket.hasNoAnswers && (
                      <span className={officialWarningChip}>Không làm câu nào</span>
                    )}
                    {appeal && (
                      <span className={officialAppealStatusChip(appeal.status)}>{appealLabel}</span>
                    )}
                  </div>
                  <h3 className="break-words text-lg font-bold tracking-[-0.02em] text-[#0F2854]">{title}</h3>
                  {ticket.courseName && ticket.courseName !== title && (
                    <p className="break-words text-sm text-[#1E3A5F]">{ticket.courseName}</p>
                  )}
                </div>
                <dl className="space-y-2 text-sm">
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2">
                    <Clock3 className="row-span-2 mt-0.5 size-4 text-[#1C4D8D]" aria-hidden="true" />
                    <dt className="text-xs font-medium text-[#1E3A5F]">Thời gian</dt>
                    <dd className="font-bold tabular-nums text-[#0F2854]">
                      {formatOfficialExamWindow(ticket.startTime, ticket.endTime, ticket.examDate)}
                    </dd>
                  </div>
                  <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2">
                    <MapPin className="row-span-2 mt-0.5 size-4 text-[#1C4D8D]" aria-hidden="true" />
                    <dt className="text-xs font-medium text-[#1E3A5F]">Phòng thi</dt>
                    <dd className="break-words font-bold text-[#0F2854]">
                      {ticket.roomLab.trim() || 'Chưa công bố phòng'}
                    </dd>
                  </div>
                </dl>
                {published && ticket.finalScore != null && (
                  <div className="lg:col-start-3">
                    <p className="text-sm font-semibold text-[#0F2854]">Điểm</p>
                    <p className="text-base font-bold tabular-nums text-[#14765e]">
                      {ticket.finalScore.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} / 10
                    </p>
                  </div>
                )}
                {published && (
                  <button type="button" className={cn(ds.outlineButton, 'w-fit lg:col-start-4 lg:justify-self-end')} onClick={() => onOpen(ticket.ticketId)}>
                    <Eye className="size-4 shrink-0" aria-hidden="true" />
                    Xem chi tiết
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > 0 && (
        <CompactPagination label="Phân trang lịch thi chính thức" page={currentPage} pageCount={pageCount} onPageChange={setPage} />
      )}
    </div>
  )
}

export function StudentOfficialExamsPage() {
  const { user } = useAuth()
  const userId = user?.id
  const [searchParams, setSearchParams] = useSearchParams()
  const [appealsDialogOpen, setAppealsDialogOpen] = useState(false)
  const [appealsPage, setAppealsPage] = useState(1)
  const [appealsUnavailable, setAppealsUnavailable] = useState(false)

  const [officialItems, setOfficialItems] = useState<LiveOfficialExamSummary[]>([])
  const [appeals, setAppeals] = useState<Appeal[]>([])
  const appealsPageCount = Math.max(1, Math.ceil(appeals.length / OFFICIAL_LIST_PAGE_SIZE))
  const currentAppealsPage = Math.min(appealsPage, appealsPageCount)
  const appealsPageStart = (currentAppealsPage - 1) * OFFICIAL_LIST_PAGE_SIZE
  const visibleAppeals = [...appeals]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(appealsPageStart, appealsPageStart + OFFICIAL_LIST_PAGE_SIZE)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [activeModal, setActiveModal] = useState<{
    id: string
  } | null>(null)
  const [modalLoading, setModalLoading] = useState(false)
  const [modalLoadFailed, setModalLoadFailed] = useState(false)
  const [appealReasonError, setAppealReasonError] = useState('')
  const [officialGrades, setOfficialGrades] = useState<Record<string, StudentOfficialExamGrade>>({})
  const [appealScope, setAppealScope] = useState<string>('whole')
  const [appealReason, setAppealReason] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const historyEpochRef = useRef(0)
  const modalEpochRef = useRef(0)
  const actionBusyRef = useRef(false)

  const loadAllHistories = useCallback(async () => {
    const requestEpoch = ++historyEpochRef.current
    setLoading(true)
    setError(null)
    setOfficialGrades({})

    const [dashboardRes, appealsRes] = await Promise.allSettled([
      apiClient.get<unknown>('/student/dashboard'),
      appealsService.list(),
    ])
    if (historyEpochRef.current !== requestEpoch) return

    if (dashboardRes.status === 'fulfilled') {
      const dashboard = unwrapDashboardPayload<Record<string, unknown>>(dashboardRes.value.data)
      const raw = dashboard.officialExamTickets ?? dashboard.OfficialExamTickets
      const list = Array.isArray(raw) ? raw : []
      setOfficialItems(
        list
          .map((value) => {
            const record = value as Record<string, unknown>
            const read = (key: string) =>
              record[key] ?? record[key.charAt(0).toUpperCase() + key.slice(1)]
            const rawIsGradesPublished = read('isGradesPublished')
            const rawGradesPublishedAt = read('gradesPublishedAt')
            return {
              ticketId: String(read('ticketId') ?? ''),
              shiftId: String(read('shiftId') ?? ''),
              courseCode: String(read('courseCode') ?? ''),
              courseName: String(read('courseName') ?? ''),
              sessionTitle: String(read('sessionTitle') ?? ''),
              shiftName: String(read('shiftName') ?? ''),
              roomLab: String(read('roomLab') ?? ''),
              examDate: String(read('examDate') ?? ''),
              startTime: String(read('startTime') ?? ''),
              endTime: String(read('endTime') ?? ''),
              seatNumber: Number(read('seatNumber') ?? 0),
              status: String(read('status') ?? ''),
              shiftStatus: typeof read('shiftStatus') === 'string' ? String(read('shiftStatus')) : undefined,
              submittedAt: typeof read('submittedAt') === 'string' ? String(read('submittedAt')) : null,
              hasNoAnswers:
                typeof read('hasNoAnswers') === 'boolean' ? Boolean(read('hasNoAnswers')) : undefined,
              finalScore:
                typeof read('finalScore') === 'number' ? Number(read('finalScore')) : null,
              isLocked: Boolean(read('isLocked')),
              isGradesPublished:
                typeof rawIsGradesPublished === 'boolean' ? rawIsGradesPublished : undefined,
              gradesPublishedAt:
                typeof rawGradesPublishedAt === 'string'
                  ? rawGradesPublishedAt
                  : rawGradesPublishedAt === null
                    ? null
                    : undefined,
              studentAcknowledgementStatus: String(
                read('studentAcknowledgementStatus') ?? 'PENDING',
              ),
            }
          })
          .filter((item) => item.ticketId),
      )
    } else {
      setOfficialItems([])
    }

    setAppealsUnavailable(appealsRes.status === 'rejected')
    if (appealsRes.status === 'fulfilled') {
      setAppeals(appealsRes.value)
    } else {
      setAppeals([])
    }

    if (dashboardRes.status === 'rejected') setError(extractErrorMessage(dashboardRes.reason))
    setLoading(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadAllHistories()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [loadAllHistories, userId])

  const openDetailModal = async (id: string) => {
    const requestEpoch = ++modalEpochRef.current
    setActiveModal({ id })
    setModalLoading(false)
    setModalLoadFailed(false)
    setAppealReason('')
    setAppealReasonError('')
    setAppealScope('whole')

    if (officialGrades[id]) return
    setModalLoading(true)
    try {
      const grade = await officialExamService.getStudentGrade(id, userId)
      if (modalEpochRef.current !== requestEpoch) return
      setOfficialGrades((prev) => ({ ...prev, [id]: grade }))
    } catch (err) {
      if (modalEpochRef.current !== requestEpoch) return
      setModalLoadFailed(true)
      toast.error(
        extractErrorMessage(
          err,
          'Điểm ca thi chính thức chưa được công bố hoặc chưa có dữ liệu hậu kiểm.',
        ),
      )
    } finally {
      if (modalEpochRef.current === requestEpoch) setModalLoading(false)
    }
  }
  const openDetailFromSearch = useEffectEvent(openDetailModal)

  useEffect(() => {
    const id = searchParams.get('id')
    if (!id) return
    const timer = window.setTimeout(() => void openDetailFromSearch(id), 0)
    return () => window.clearTimeout(timer)
  }, [searchParams])

  const closeDetailModal = () => {
    modalEpochRef.current += 1
    setActiveModal(null)
    setModalLoading(false)
    setModalLoadFailed(false)
    setAppealReason('')
    setAppealReasonError('')
    setAppealScope('whole')
    if (searchParams.has('id') || searchParams.has('type')) {
      setSearchParams({}, { replace: true })
    }
  }

  const acknowledgeOfficialGrade = async (ticketId: string) => {
    if (actionBusyRef.current) return
    actionBusyRef.current = true
    setActionBusy(true)
    try {
      await officialExamService.acknowledgeGrade(ticketId, user?.id)
      setOfficialItems((current) =>
        current.map((item) =>
          item.ticketId === ticketId
            ? { ...item, studentAcknowledgementStatus: 'ACKNOWLEDGED' }
            : item,
        ),
      )
      setOfficialGrades((current) =>
        current[ticketId]
          ? {
              ...current,
              [ticketId]: {
                ...current[ticketId],
                studentAcknowledgementStatus: 'ACKNOWLEDGED',
                internalAppeal: { ...current[ticketId].internalAppeal, canAppeal: false, canAcknowledge: false,
                  instruction: 'Bạn đã xác nhận đồng ý điểm thi.' },
              },
            }
          : current,
      )
      const message = 'Đã xác nhận đồng ý kết quả điểm thi chính thức.'
      toast.success(message)
    } catch (requestError) {
      toast.error(extractErrorMessage(requestError))
    } finally {
      actionBusyRef.current = false
      setActionBusy(false)
    }
  }

  const createOfficialAppeal = async (ticketId: string) => {
    if (actionBusyRef.current) return
    const trimmedReason = appealReason.trim()
    if (trimmedReason.length < 10) {
      setAppealReasonError('Lý do phúc khảo cần có ít nhất 10 ký tự.')
      return
    }
    let resolvedSubmissionId: string | null = null
    let effectiveReason = trimmedReason
    if (appealScope.startsWith('sub:')) {
      resolvedSubmissionId = appealScope.slice(4).trim() || null
    } else if (appealScope.startsWith('q:')) {
      const qIdx = Number(appealScope.slice(2))
      const scorecard = officialGrades[ticketId]?.detailedScorecard ?? []
      const targetQuestion = Number.isInteger(qIdx) ? scorecard[qIdx] : undefined
      if (targetQuestion) {
        const questionNumbers = buildQuestionNumberById(scorecard)
        const parentNumber = questionNumbers.get(targetQuestion.questionId) ?? qIdx + 1
        const subItemTag = isSubItemScorecardRow(targetQuestion)
          ? ` · Ý ${targetQuestion.questionItemOrderIndex}`
          : ''
        const titleOrPrompt = isSubItemScorecardRow(targetQuestion)
          ? targetQuestion.questionItemPrompt?.trim() ||
            targetQuestion.questionTitle ||
            `Câu hỏi #${parentNumber}`
          : targetQuestion.questionTitle || `Câu hỏi #${parentNumber}`
        const prefix = `[Câu ${parentNumber}${subItemTag}: ${titleOrPrompt}]`
        if (!effectiveReason.startsWith(prefix)) {
          effectiveReason = `${prefix} ${effectiveReason}`
        }
      }
    }

    actionBusyRef.current = true
    setAppealReasonError('')
    setActionBusy(true)
    try {
      const created = await appealsService.create({
        ticketId,
        submissionId: resolvedSubmissionId,
        reason: effectiveReason,
      })
      setAppeals((current) => [created, ...current])
      setOfficialGrades((current) => current[ticketId] ? {
        ...current, [ticketId]: { ...current[ticketId], internalAppeal: {
          ...current[ticketId].internalAppeal, canAppeal: false, canAcknowledge: false,
          instruction: 'Đơn phúc khảo đang được xử lý; không thể xác nhận đồng ý điểm.',
        } },
      } : current)
      setAppealReason('')
      setAppealScope('whole')
      toast.success('Đã gửi đơn phúc khảo để tiếp nhận và xử lý.')
    } catch (requestError) {
      toast.error(extractErrorMessage(requestError))
    } finally {
      actionBusyRef.current = false
      setActionBusy(false)
    }
  }

  return (
    <div lang="vi" className={ds.page}>
      <PageBanner
        icon={CalendarDays}
        eyebrow="Kỳ thi của tôi"
        title="Thi chính thức"
        description="Theo dõi các ca được phân công và kết quả của từng bài thi."
        extras={
          <>
            <BannerFact icon={CalendarDays}>Lịch thi cá nhân</BannerFact>
            <BannerFact icon={FileCheck2} tone="green">Bảng điểm đã công bố</BannerFact>
            <BannerFact icon={MessageSquareText} tone="violet">Theo dõi đơn phúc khảo</BannerFact>
          </>
        }
      />
      <section className={ds.section} aria-label="Lịch thi chính thức">
        <SectionHeader
          icon={CalendarDays}
          title="Lịch thi chính thức"
          hint="Bài thi được thực hiện trên ứng dụng desktop."
          action={
            <button type="button" className={ds.outlineButton} onClick={() => {
              setAppealsPage(1)
              setAppealsDialogOpen(true)
            }}>
              <FileText className="size-4" aria-hidden="true" />
              Đơn phúc khảo
              {appeals.length > 0 && <span className={ds.infoChip}>{appeals.length}</span>}
            </button>
          }
        />
        <div className={cn(ds.sectionBody, 'space-y-4 px-3.5 py-3')}>
          {loading ? (
            <div role="status" className="flex items-center gap-2 py-6 text-sm text-[#1C4D8D]">
              <LoaderCircle className="size-5 animate-spin" aria-hidden="true" /> Đang tải thông tin thi…
            </div>
          ) : error ? (
            <div className="space-y-3">
              <p role="alert" className="text-sm text-rose-700">{error}</p>
              <button type="button" className={ds.outlineButton} onClick={() => void loadAllHistories()}>Thử lại</button>
            </div>
          ) : (
            <OfficialExamLists tickets={officialItems} appeals={appeals} onOpen={(id) => void openDetailModal(id)} />
          )}
        </div>
      </section>
      {appealsDialogOpen && (
        <FormDialog
          titleId="student-official-appeals-title"
          title="Đơn phúc khảo của tôi"
          icon={FileText}
          headerExtra={!loading && !appealsUnavailable && (
            <span className={ds.sectionBadge}>{appeals.length} đơn</span>
          )}
          bodyClassName="bg-white p-0"
          size="xl"
          align="center"
          maxHeight="max-h-[min(88vh,720px)]"
          onClose={() => setAppealsDialogOpen(false)}
          footer={!loading && !appealsUnavailable && appeals.length > 0 ? (
            <DialogFooter className="justify-center bg-white sm:justify-center">
              <CompactPagination
                label="Phân trang đơn phúc khảo"
                page={currentAppealsPage}
                pageCount={appealsPageCount}
                onPageChange={setAppealsPage}
              />
            </DialogFooter>
          ) : undefined}
        >
          <div className="px-5">
            {loading ? (
              <p role="status" className="px-4 py-8 text-sm text-[#1E3A5F]">Đang tải đơn phúc khảo…</p>
            ) : appealsUnavailable ? (
              <div className="space-y-3 py-3.5">
                <p role="alert" className="text-sm text-rose-700">Chưa tải được danh sách đơn phúc khảo.</p>
                <button type="button" className={ds.outlineButton} onClick={() => void loadAllHistories()}>Thử lại</button>
              </div>
            ) : appeals.length === 0 ? (
              <EmptyState
                className="my-3.5"
                icon={FileText}
                title="Chưa có đơn phúc khảo"
                description="Bạn có thể gửi đơn từ chi tiết bài thi đã công bố điểm nếu còn hạn và đủ điều kiện."
              />
            ) : (
              <ul className="divide-y divide-[#CBD8E6] bg-white">
                {visibleAppeals.map((appeal) => {
                  const ticket = officialItems.find((item) => item.ticketId === appeal.ticketId)
                  return (
                    <li key={appeal.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0 flex-1 basis-48 space-y-1">
                        <p className="break-words font-bold text-[#0F2854]">{ticket?.sessionTitle || appeal.sessionTitle || ticket?.courseName || ticket?.courseCode || 'Ca thi chính thức'}</p>
                        <p className="text-xs text-[#1E3A5F]">{ticket?.courseName && `${ticket.courseName} · `}Gửi lúc {formatDateTime(appeal.createdAt)}</p>
                        <span className={officialAppealStatusChip(appeal.status)}>{formatAppealStatusLabel(appeal.status)}</span>
                      </div>
                      <button type="button" className={ds.outlineButton} onClick={() => {
                        setAppealsDialogOpen(false)
                        setSearchParams({ id: appeal.ticketId, section: 'appeal', appealId: appeal.id })
                      }}>
                        Xem đơn <ArrowRight className="size-4" aria-hidden="true" />
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </FormDialog>
      )}

      {activeModal && (
        <FormDialog
          titleId="exam-history-detail-title"
          eyebrow="Thi chính thức"
          title="Chi tiết thi chính thức"
          icon={Award}
          onClose={closeDetailModal}
          size="2xl"
          align="center"
          maxHeight="max-h-[min(90vh,820px)]"
        >
          {modalLoading ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center gap-2 text-sm font-semibold text-[#1C4D8D]">
              <LoaderCircle className="size-6 animate-spin" />
              Đang tải nội dung câu hỏi, câu trả lời và nhận xét...
            </div>
          ) : modalLoadFailed ? (
            <EmptyState compact icon={AlertCircle} title="Chưa thể hiển thị bảng điểm chi tiết" />
          ) : officialGrades[activeModal.id] ? (
            <OfficialExamScorecardView
              key={activeModal.id}
              ticket={
                officialItems.find((item) => item.ticketId === activeModal.id) ?? {
                  ticketId: activeModal.id,
                  shiftId: '',
                  courseCode: officialGrades[activeModal.id].courseCode,
                  courseName: officialGrades[activeModal.id].courseCode,
                  sessionTitle: '',
                  shiftName: 'Ca thi chính thức',
                  roomLab: 'Phòng thi',
                  examDate: officialGrades[activeModal.id].publishedAt ?? '',
                  startTime: officialGrades[activeModal.id].publishedAt ?? '',
                  endTime: officialGrades[activeModal.id].publishedAt ?? '',
                  seatNumber: 1,
                  status: officialGrades[activeModal.id].status,
                  finalScore: officialGrades[activeModal.id].totalScore,
                  isLocked: officialGrades[activeModal.id].isLocked,
                  studentAcknowledgementStatus:
                    officialGrades[activeModal.id].studentAcknowledgementStatus,
                }
              }
              grade={officialGrades[activeModal.id]}
              appeals={appeals.filter((a) => a.ticketId === activeModal.id)}
              appealScope={appealScope}
              onChangeAppealScope={setAppealScope}
              appealReason={appealReason}
              appealReasonError={appealReasonError}
              onChangeAppealReason={(next) => {
                setAppealReason(next)
                setAppealReasonError('')
              }}
              onAcknowledge={() => void acknowledgeOfficialGrade(activeModal.id)}
              onCreateAppeal={() => void createOfficialAppeal(activeModal.id)}
              busy={actionBusy}
              focusAppeal={searchParams.get('section') === 'appeal'}
              focusedAppealId={searchParams.get('appealId')}
            />
          ) : null}
        </FormDialog>
      )}
    </div>
  )
}
