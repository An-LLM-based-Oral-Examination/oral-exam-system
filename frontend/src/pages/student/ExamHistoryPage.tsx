import { StudentRoleplayConversation } from './StudentRoleplayConversation'
import { RoleplayPrompt } from '@/components/question/RoleplayPrompt'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { groupLabel } from '@/lib/paperPresentation'
import { ItemGroupLabel } from '@/components/question/ItemGroupLabel'
import { formatViDateTime } from '@/lib/formatViDateTime'
import { ErrorState } from '@/components/common/ErrorState'
import { countWords } from '@/lib/mf04V4Archetypes'
import { StatusTabs } from '@/components/common/StatusTabs'
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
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
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { toast } from '@/components/common/toastStore'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { isPublishedOfficialTicket } from '@/lib/officialExamStatus'
import { officialTicketStatus, readOfficialTickets, SUBMITTED_OR_FINISHED_TICKET_STATUSES, type LiveOfficialExamSummary } from '@/lib/studentExamSchedule'
import {
  resolveSubItemMaxPointsFromGroup,
} from '@/lib/mf04V4Archetypes'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { CompactPagination } from '@/components/common/CompactPagination'
import { ListPagination } from '@/components/common/ListPagination'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { BannerFact, PageBanner, SectionHeader } from '@/design/ui'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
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

function extractErrorMessage(error: unknown, fallback = 'Không thể tải dữ liệu lịch sử.') {
  return userMessage(error, fallback)
}

function formatDateTime(value: string | null) {
  if (!value) return 'Chưa ghi nhận'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatViDateTime(date, {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  })
}

function formatRoomLabel(roomLab?: string | null) {
  const trimmed = (roomLab ?? '').trim()
  if (!trimmed) return 'Phòng thi'
  return /^phòng\b/i.test(trimmed) ? trimmed : `Phòng ${trimmed}`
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

function matchesAppealToScorecardRow(
  item: Appeal,
  row: StudentOfficialExamQuestionScorecard,
  submissionId: string | null,
): boolean {
  if (submissionId && item.submissionId) {
    return item.submissionId === submissionId
  }
  if (item.targetQuestionId) {
    return (
      item.targetQuestionId === row.questionId &&
      (item.targetItemId ?? null) === (row.questionItemId ?? null)
    )
  }
  return false
}

function resolveScorecardAppealScopeState(
  scorecard: readonly StudentOfficialExamQuestionScorecard[],
  nonCancelledTicketAppeals: readonly Appeal[],
  requestedScope: string,
) {
  const hasWholeTicketAppeal = nonCancelledTicketAppeals.some(
    (item) => !item.submissionId && !item.targetQuestionId && !item.targetItemId,
  )
  const hasPriorScopedAppeal = nonCancelledTicketAppeals.length > 0 && !hasWholeTicketAppeal

  const scopedRows = scorecard.map((q, idx) => {
    const submissionId = readOptionalScorecardSubmissionId(q)
    const isAlreadyResolved = nonCancelledTicketAppeals.some((item) => {
      const status = item.status.trim().toUpperCase()
      if (status !== 'APPROVED' && status !== 'REJECTED') return false
      return matchesAppealToScorecardRow(item, q, submissionId)
    })
    return {
      value: submissionId ? `sub:${submissionId}` : `q:${idx}`,
      disabled: isAlreadyResolved,
    }
  })

  const availableValues: Array<{ value: string; disabled: boolean }> = hasWholeTicketAppeal
    ? []
    : hasPriorScopedAppeal
      ? scopedRows
      : [{ value: 'whole', disabled: false }, ...scopedRows]

  const effectiveAppealScope = availableValues.some(
    (option) => !option.disabled && option.value === requestedScope,
  )
    ? requestedScope
    : (availableValues.find((option) => !option.disabled)?.value ?? '')

  return {
    hasWholeTicketAppeal,
    hasPriorScopedAppeal,
    scopedRows,
    effectiveAppealScope,
  }
}

const officialWarningChip = cn(ds.infoChip, 'border-[#ead39a] bg-[#fff7e2] text-[#80540c]')
const officialAppealRepliedChip = cn(ds.infoChip, 'border-[#d4c4f5] bg-[#f3edff] text-[#5d3ba6]')

type StudentOfficialExamGradeView = StudentOfficialExamGrade & {
  isAbsent?: boolean
  isSuspended?: boolean
  hasNoAnswers?: boolean
  suspensionReason?: string | null
}

function ExamParticipationTag({
  ticket,
  grade,
}: {
  ticket: LiveOfficialExamSummary
  grade?: StudentOfficialExamGradeView
}) {
  if (ticket.isSuspended || grade?.isSuspended) return <span className={ds.dangerChip}>Đình chỉ thi</span>
  if (ticket.isAbsent || grade?.isAbsent) return <span className={ds.dangerChip}>Vắng thi</span>
  if (ticket.hasNoAnswers || grade?.hasNoAnswers) return <span className={officialWarningChip}>Không làm câu nào</span>
  return null
}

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
  if (normalized === 'CANCELLED') return 'Đã hủy'
  return status || 'Đang xử lý'
}

function OfficialGradeConfirmButton({ grade, busy, onClick }: {
  grade: StudentOfficialExamGrade
  busy: boolean
  onClick: () => void
}) {
  if (grade.studentAcknowledgementStatus === 'ACKNOWLEDGED') return null
  return (
    <button type="button" disabled={busy || !grade.internalAppeal.canAcknowledge} onClick={onClick} className={ds.primaryButton}>
      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
      Xác nhận điểm
    </button>
  )
}

function formatAppealScore(item: Appeal) {
  const status = item.status.trim().toUpperCase()
  if (status === 'REJECTED') return 'Giữ nguyên điểm'
  if (status !== 'APPROVED') return null
  if (item.originalScore == null || item.proposedScore == null) return null
  if (item.proposedScore === item.originalScore) return 'Giữ nguyên điểm'
  return `Điều chỉnh điểm: ${item.originalScore.toFixed(2)} → ${item.proposedScore.toFixed(2)}/10`
}

function AppealTextPreview({ label, notes, className }: { label: string; notes: string; className?: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    const paragraph = textRef.current
    if (!paragraph || expanded) return
    const measure = () => setOverflows(paragraph.scrollHeight > paragraph.clientHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(paragraph)
    return () => observer.disconnect()
  }, [expanded, notes])

  return (
    <div className={cn('min-w-0 text-sm text-[#1E3A5F]', className)}>
      <p className="mb-1 text-xs font-semibold">{label}</p>
      <p ref={textRef} className={cn('break-words whitespace-pre-wrap leading-relaxed', !expanded && 'line-clamp-2')}>
        {notes}
      </p>
      {(overflows || expanded) && (
        <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)} className="mt-1 text-xs font-semibold text-[#1C4D8D] underline underline-offset-2 transition-colors enabled:hover:text-[#0F2854] enabled:hover:decoration-2">
          {expanded ? 'Thu gọn' : 'Xem thêm'}
        </button>
      )}
    </div>
  )
}

function AppealDetails({ item }: { item: Appeal }) {
  const feedbackNotes = item.decisionNotes?.trim() || item.reviewNotes?.trim()
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={officialAppealStatusChip(item.status)}>
          {formatAppealStatusLabel(item.status)}
        </span>
        <span className={ds.mutedChip}>
          {item.targetItemId ? 'Theo ý' : item.submissionId || item.targetQuestionId ? 'Theo câu hỏi cụ thể' : 'Toàn bài'}
        </span>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[#1E3A5F] tabular-nums">
        <p><strong>Ngày gửi:</strong> {formatDateTime(item.createdAt)}</p>
        {item.resolvedAt && <p><strong>Ngày phản hồi:</strong> {formatDateTime(item.resolvedAt)}</p>}
      </div>
      <p className="break-words"><strong>Lý do:</strong> {item.reason}</p>
      {['APPROVED', 'REJECTED'].includes(item.status.toUpperCase()) && (
        <p className="font-semibold tabular-nums">
          {formatAppealScore(item) ?? 'Đã chấp thuận phúc khảo'}
        </p>
      )}
      {feedbackNotes ? (
        <p className="break-words border-t border-[#E2EAF2] pt-2 leading-relaxed text-[#1E3A5F]">
          <strong>Kết quả / nhận xét phúc khảo:</strong> {feedbackNotes}
        </p>
      ) : null}
    </>
  )
}

export function OfficialExamScorecardView({
  ticket,
  grade,
  appeal,
  appeals,
  focusAppeal = false,
  footerActions,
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
  grade: StudentOfficialExamGradeView
  appeal?: Appeal | undefined
  appeals?: Appeal[]
  focusAppeal?: boolean
  footerActions?: HTMLDivElement | null
  focusedAppealId?: string | null
  appealScope?: string
  onChangeAppealScope?: (next: string) => void
  appealReason: string
  appealReasonError: string
  onChangeAppealReason: (next: string) => void
  onAcknowledge?: () => void
  onCreateAppeal: (scope?: string) => void
  busy: boolean
}) {
  const [appealOpen, setAppealOpen] = useState(focusAppeal)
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
  const nonCancelledTicketAppeals = useMemo(
    () => ticketAppeals.filter((item) => item.status.trim().toUpperCase() !== 'CANCELLED'),
    [ticketAppeals],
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

  function formatRowScore(idx: number) {
    const { maxPoints, weightedScore } = resolvedScorecardWeights[idx]
    return maxPoints != null && weightedScore != null
      ? `${weightedScore.toFixed(2)}/${maxPoints.toFixed(2)} đ`
      : `${grade.detailedScorecard[idx].score.toFixed(1)}/10`
  }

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

  const sectionStart = useRef<HTMLDivElement>(null)
  const [activeSectionKey, setActiveSectionKey] = useState(() => groupedSections[0]?.key ?? 'default-section')
  const selectedSectionKey = groupedSections.some((section) => section.key === activeSectionKey)
    ? activeSectionKey
    : groupedSections[0]?.key
  const selectedSection = groupedSections.find((section) => section.key === selectedSectionKey)
  const questionsBySlot = new Map<string, NonNullable<typeof selectedSection>['items']>()
  for (const item of selectedSection?.items ?? []) {
    const key = JSON.stringify([item.question.questionId, item.question.slotOrder ?? null])
    const items = questionsBySlot.get(key)
    if (items) items.push(item)
    else questionsBySlot.set(key, [item])
  }

  const isAcknowledged = grade.studentAcknowledgementStatus === 'ACKNOWLEDGED'
  const isSuspended = Boolean(ticket.isSuspended || grade.isSuspended)
  const isAbsent = Boolean(ticket.isAbsent || grade.isAbsent)
  const hasNoAnswers = Boolean(ticket.hasNoAnswers || grade.hasNoAnswers)
  const suspensionReason = grade.suspensionReason?.trim() || ticket.suspensionReason?.trim() || null

  const {
    hasPriorScopedAppeal,
    scopedRows,
    effectiveAppealScope,
  } = useMemo(
    () =>
      resolveScorecardAppealScopeState(
        grade.detailedScorecard,
        nonCancelledTicketAppeals,
        appealScope,
      ),
    [appealScope, grade.detailedScorecard, nonCancelledTicketAppeals],
  )

  const scopedAppealOptions = useMemo(
    () =>
      grade.detailedScorecard.map((q, idx) => {
        const parentNumber = questionNumberById.get(q.questionId) ?? idx + 1
        const prefix = isSubItemScorecardRow(q)
          ? `Câu ${parentNumber} · ${q.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'Từ' : 'Ý'} ${q.questionItemOrderIndex}`
          : `Câu ${parentNumber}`
        const title = q.questionItemPrompt?.trim() || q.questionTitle
        const resolved = resolvedScorecardWeights[idx]
        const scoreText =
          resolved && resolved.maxPoints != null && resolved.weightedScore != null
            ? `${resolved.weightedScore.toFixed(2)}/${resolved.maxPoints.toFixed(2)} đ`
            : `${q.score.toFixed(1)}/10`
        const rowState = scopedRows[idx]
        const isAlreadyResolved = Boolean(rowState?.disabled)
        return {
          value: rowState?.value ?? `q:${idx}`,
          label: title ? `${prefix}: ${title}` : prefix,
          description: isAlreadyResolved ? `Điểm: ${scoreText} · Đã phúc khảo` : `Điểm: ${scoreText}`,
          disabled: isAlreadyResolved,
        }
      }),
    [grade.detailedScorecard, questionNumberById, resolvedScorecardWeights, scopedRows],
  )

  const remainingScopedOptions = scopedAppealOptions.filter((option) => !option.disabled)
  const canAppealAnotherQuestion =
    !isAcknowledged &&
    canAppeal &&
    !grade.internalAppeal.wholeTicketOnly &&
    hasPriorScopedAppeal &&
    remainingScopedOptions.length > 0

  const appealDropdownOptions: Array<{
    value: string
    label: string
    description?: string
    disabled?: boolean
  }> = hasPriorScopedAppeal
    ? scopedAppealOptions
    : [{ value: 'whole', label: 'Toàn bộ bài thi', disabled: false }, ...scopedAppealOptions]

  const resolvedSubmissionScope = grade.internalAppeal.wholeTicketOnly
    ? 'whole'
    : effectiveAppealScope

  const handleOpenAppealDialog = () => {
    if (hasPriorScopedAppeal && remainingScopedOptions.length > 0 && onChangeAppealScope) {
      const isCurrentScopeAvailable = remainingScopedOptions.some(
        (option) => option.value === appealScope,
      )
      if (!isCurrentScopeAvailable) {
        onChangeAppealScope(remainingScopedOptions[0].value)
      }
    }
    setAppealOpen(true)
  }

  const appealButton = (
    <button type="button" className={ds.outlineButton} onClick={handleOpenAppealDialog}>
      <MessageSquareText className="size-4" aria-hidden="true" />
      {hasPriorScopedAppeal ? 'Phúc khảo câu khác' : 'Phúc khảo'}
    </button>
  )

  const canShowAppealAction =
    !isAcknowledged && (nonCancelledTicketAppeals.length === 0 || canAppealAnotherQuestion)
  const showCreateAppealForm =
    !isAcknowledged &&
    grade.internalAppeal.canAppeal &&
    (nonCancelledTicketAppeals.length === 0 || canAppealAnotherQuestion)

  return (
    <div className="space-y-3">
      <div hidden={focusAppeal && ticketAppeals.length === 0}>
      <section aria-label="Tổng quan kết quả" className="mb-[12px] grid gap-3 rounded-2xl border border-[#9EB7D2] bg-gradient-to-br from-[#EDF7FC] to-white p-3.5 shadow-[0_5px_14px_-7px_rgba(15,40,84,0.26)] sm:p-4 md:grid-cols-[minmax(0,1fr)_minmax(210px,auto)]">
        <div className="min-w-0 self-center space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            {(grade.courseCode || ticket.courseCode) && (
              <span className={ds.infoChip}>{grade.courseCode || ticket.courseCode}</span>
            )}
            {ticket.roomLab?.trim() && (
              <span className="inline-flex items-center gap-1 text-sm font-semibold text-[#214873]">
                <MapPin className="size-4" aria-hidden="true" />
                {formatRoomLabel(ticket.roomLab)}
              </span>
            )}
            <ExamParticipationTag ticket={ticket} grade={grade} />
          </div>
          <h3 className="break-words text-lg font-bold text-[#0F2854] sm:text-xl">
            {ticket.sessionTitle || ticket.courseName}
          </h3>
          {ticket.shiftName && ticket.shiftName !== ticket.sessionTitle && (
            <p className="text-sm font-medium text-[#1E3A5F]">
              {ticket.shiftName.replace(/(\d{1,2}[:h]\d{2})\s*[-–]\s*(?=\d{1,2}[:h]\d{2})/gi, '$1 - ')}
            </p>
          )}
        </div>

        <div className="self-center space-y-2 rounded-xl border border-[#A9C9E5] bg-gradient-to-br from-[#D7F1F8] to-[#F4FBFD] px-4 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold text-[#1E3A5F] uppercase">Điểm chính thức</p>
            {isAcknowledged ? (
              <span className={ds.successChip}>Đã xác nhận</span>
            ) : hasOpenAppeal ? (
              <span className={officialWarningChip}>Đang phúc khảo</span>
            ) : grade.internalAppeal.canAcknowledge ? (
              <span className={officialWarningChip}>Chờ xác nhận</span>
            ) : null}
          </div>
          <p className="text-3xl leading-none font-black tracking-tight tabular-nums text-[#0F2854]">
            {grade.totalScore === null ? '—' : grade.totalScore.toFixed(2)}
            {grade.totalScore !== null && <span className="ml-1 text-sm font-semibold">/10</span>}
          </p>
          {onAcknowledge && nonCancelledTicketAppeals.length === 0 && <OfficialGradeConfirmButton grade={grade} busy={busy} onClick={onAcknowledge} />}
        </div>
      </section>

      {ticketAppeals.length > 0 && (
        <section
          aria-label="Đơn phúc khảo đã gửi"
          ref={focusedAppealId ? undefined : focusAppealSection}
          className="mb-[12px] space-y-2"
        >
          <h3 className="text-sm font-bold text-[#0F2854]">Đơn phúc khảo đã gửi</h3>
          {ticketAppeals.map((item) => (
            <div
              key={item.id}
              ref={focusedAppealId === item.id ? focusAppealSection : undefined}
              className="space-y-2 rounded-xl border border-[#CBD8E6] bg-white p-3 text-sm text-[#0F2854]"
            >
              <AppealDetails item={item} />
            </div>
          ))}
        </section>
      )}

      {isSuspended && (
        <div
          role="status"
          className="mb-[12px] flex items-start gap-2.5 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-3.5 py-3 text-sm text-[#a43c47]"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0">
            <p className="font-bold">Đình chỉ thi · 0.00đ</p>
            <p className="mt-0.5 leading-relaxed">
              {suspensionReason || 'Bài thi đã bị đình chỉ do vi phạm quy chế thi.'}
            </p>
          </div>
        </div>
      )}

      <div>
        {isAbsent || (isSuspended && grade.detailedScorecard.length === 0) || grade.detailedScorecard.length === 0 ? (
          <p role="status" className="flex items-center gap-2 rounded-xl border border-dashed border-[#9EB7D2] bg-white px-3.5 py-2.5 text-sm text-[#1E3A5F]">
            <FileCheck2 className="size-4 shrink-0 text-[#4988C4]" aria-hidden="true" />
            {isSuspended
              ? 'Bài thi đã bị đình chỉ nên không có chi tiết bài làm để hiển thị.'
              : isAbsent
                ? 'Bạn được ghi nhận vắng thi nên không có bài làm để hiển thị.'
                : hasNoAnswers
                  ? 'Bài đã nộp không có câu trả lời nào được ghi nhận.'
                  : 'Chưa có chi tiết từng câu hỏi cho ca thi này.'}
          </p>
        ) : (
          <>
            <div ref={sectionStart} />
            {groupedSections.length > 1 && (
              <div className="sticky top-0 z-20 -mx-3.5 mb-3 bg-white px-3.5 pt-2 sm:-mx-4 sm:px-4">
                <StatusTabs
                  label="Các phần của bài thi"
                  className="flex flex-nowrap gap-1 overflow-x-auto overflow-y-hidden border-b-0 shadow-[inset_0_-2px_0_#1C4D8D] [&>button]:shrink-0 [&>button]:whitespace-nowrap [&>button[aria-selected=true]]:mb-0 [&>button[aria-selected=true]]:border-b-white"
                  value={selectedSectionKey ?? ''}
                  options={groupedSections.map((group, index) => {
                    if (group.orderIndex === null && !group.title) {
                      return { value: group.key, label: 'Chưa phân phần' }
                    }
                    const label = `Phần ${group.orderIndex ?? index + 1}`
                    const score = group.sectionWeighted
                    const max = group.sectionMaxPoints
                    const formatPoints = (points: number) => points.toLocaleString('vi-VN', { maximumFractionDigits: 2 })
                    return {
                      value: group.key,
                      label: score !== null && max !== null
                        ? (
                            <>
                              {label}
                              <span aria-hidden="true">·</span>
                              <span className="shrink-0 whitespace-nowrap rounded-full bg-[#E2F3E8] px-1.5 py-0.5 font-bold tabular-nums text-[#17613A]">
                                {formatPoints(score)}/{formatPoints(max)} đ
                              </span>
                            </>
                          )
                        : label,
                    }
                  })}
                  onChange={(key) => {
                    if (key === selectedSectionKey) return
                    sectionStart.current?.scrollIntoView?.({ block: 'nearest' })
                    setActiveSectionKey(key)
                  }}
                />
              </div>
            )}
            {groupedSections.filter((group) => group.key === selectedSectionKey).map((group) => (
              <div key={group.key} className="space-y-2">
                {groupedSections.length > 1 && group.title && (
                  <h4 className="break-words px-1 pt-1 text-base font-bold leading-snug text-[#0F2854]">
                    {group.title.replace(/^phần\s+\d+\s*[:.\-–—]\s*/i, '') || group.title}
                  </h4>
                )}
                {groupedSections.length === 1 && group.sectionMaxPoints !== null && group.sectionWeighted !== null && (
                  <div className="flex justify-end">
                    <span className="rounded-full bg-white px-2.5 py-0.5 font-mono text-[11px] font-bold text-[#1C4D8D] tabular-nums">
                      Phần: {group.sectionWeighted.toFixed(2)}/{group.sectionMaxPoints.toFixed(2)} đ
                    </span>
                  </div>
                )}

                {Array.from(questionsBySlot).map(([key, items], index) => {
                  const { question: first, idx: firstIndex } = items[0]
                  const hasSubItems = items.some(({ question }) => isSubItemScorecardRow(question))
                  const content = items.map(({ question }) => question.questionContent?.trim()).find(Boolean)
                  const image = items.find(({ question }) => question.questionImageUrl?.trim())?.question
                  const roleplay = first.archetypeCode === 'AI_ROLEPLAY'
                  const title = first.questionTitle?.trim()
                  const scores = items.map(({ idx }) => resolvedScorecardWeights[idx])
                  const total = scores.every((score) => score.maxPoints != null && score.weightedScore != null)
                    ? scores.reduce((sum, score) => ({
                        earned: sum.earned + (score.weightedScore ?? 0),
                        max: sum.max + (score.maxPoints ?? 0),
                      }), { earned: 0, max: 0 })
                    : null
                  const number = questionNumberById.get(first.questionId) ?? firstIndex + 1
                  return (
                    <details key={key} open={index === 0} className="group overflow-hidden rounded-2xl border border-[#91B5D9] bg-white shadow-sm">
                      <summary className="flex cursor-pointer list-none items-center gap-2 bg-[#DCEFFB] px-4 py-3 transition-colors hover:bg-[#CDE6F8] [&::-webkit-details-marker]:hidden">
                        <span className="min-w-0 flex-1 break-words text-base font-bold text-[#0F2854]">
                          Câu {number}{title && title !== content ? ' · ' + title : ''}
                        </span>
                        {roleplay && <span className={ds.infoChip}>Nhập vai</span>}
                        {hasSubItems && <span className={ds.infoChip}>{items.length} {first.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' ? 'từ' : 'ý'}</span>}
                        {total ? (
                          <span className="shrink-0 rounded-full border border-[#80C9AF] bg-[#E1F8EE] px-2.5 py-1 text-sm font-extrabold tabular-nums text-[#086047]">
                            {total.earned.toFixed(2)}/{total.max.toFixed(2)} đ
                          </span>
                        ) : !hasSubItems && (
                          <span className="shrink-0 text-sm font-bold tabular-nums text-[#1C4D8D]">
                            {first.score.toFixed(1)}/10
                          </span>
                        )}
                        <ChevronDown className="size-4 shrink-0 text-[#1C4D8D] group-open:rotate-180" aria-hidden="true" />
                      </summary>
                      {(content || image || (roleplay && first.reviewConfigJson)) && (
                        <div className="flex flex-wrap items-start gap-2.5 border-t border-[#9EB7D2] px-4 pt-3.5 pb-3">
                          {roleplay ? (
                            <div className="min-w-0 flex-[1_1_16rem]">
                              <RoleplayPrompt studentView text={content} config={first.reviewConfigJson} />
                            </div>
                          ) : content && (
                            <div className="min-w-0 flex-[1_1_16rem]">
                              {hasSubItems && (
                                <p className="mb-1 text-xs font-bold text-[#1C4D8D]">Ngữ liệu / Đề bài gốc</p>
                              )}
                              <p className="whitespace-pre-wrap break-words text-[17px] leading-relaxed font-semibold text-[#0F2854]"><ExamPrompt type={first.archetypeCode} config={first.reviewConfigJson} text={content} /></p>
                            </div>
                          )}
                          {image && (
                            <QuestionImage
                              imageUrl={image.questionImageUrl}
                              imageAlt={image.questionImageDescription}
                              triggerLabel="Xem ảnh"
                            />
                          )}
                        </div>
                      )}
                      {items.map(({ question, idx }) => {
                        const isWritten = isWrittenScorecardRow(question)
                        const writtenText = question.writtenAnswerText?.trim() ?? ''
                        const hasAnswer = isWritten ? writtenText : question.studentTranscript?.trim()
                        const isUnanswered = !hasAnswer && !question.roleplayTurns?.some(turn => turn.transcript?.trim()) && question.score === 0 && question.criteriaScores.length === 0
                        const group = groupLabel(question.reviewConfigJson, question.questionItemOrderIndex)
                        const prompt = question.questionItemPrompt?.trim()
                        const isWord = question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
                        const itemLabel = isSubItemScorecardRow(question)
                          ? (isWord ? 'Từ ' : 'Ý ') + question.questionItemOrderIndex
                          : undefined
                        return (
                          <div
                            key={buildScorecardRowKey(question, idx)}
                            role={itemLabel ? 'group' : undefined}
                            aria-label={itemLabel}
                            className={cn(
                              'space-y-3 px-4 pb-4',
                              itemLabel ? 'border-t border-[#92B5DA]' : (roleplay || !(content || image)) && 'border-t border-[#B8CEE5] pt-3',
                            )}
                          >
                            {itemLabel && (
                              <div className="-mx-4 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 border-b border-[#C6DBF1] bg-[#EFF5FD] px-4 py-2.5 sm:flex-nowrap">
                                <span className="shrink-0 rounded-lg bg-[#1C4D8D] px-2.5 py-1 text-sm font-bold text-white">{itemLabel}</span>
                                {prompt && prompt !== content ? (
                                  <p className="order-last min-w-0 w-full whitespace-pre-wrap break-words text-base leading-relaxed font-semibold text-[#0F2854] sm:order-none sm:flex-1">
                                    {prompt}<ItemGroupLabel label={group} />
                                  </p>
                                ) : <ItemGroupLabel label={group} />}
                                {(items.length > 1 || !total) && (
                                  <span className="ml-auto shrink-0 rounded-full border border-[#8DCCB3] bg-[#E1F8EE] px-2.5 py-1 text-sm font-bold tabular-nums text-[#086047]">
                                    {formatRowScore(idx)}
                                  </span>
                                )}
                              </div>
                            )}
                            <div>
                              {roleplay ? <StudentRoleplayConversation question={question} /> : isWord ? (
                                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                  <span className="text-sm font-bold text-[#164981]">Từ nhận dạng được</span>
                                  <span className="break-words text-base font-semibold text-[#142D4F]">{hasAnswer || 'Chưa nhận dạng được từ này.'}</span>
                                </div>
                              ) : (
                                <>
                                  <p className="text-sm font-bold text-[#164981]">
                                    {isWritten ? 'Bài viết của bạn' : 'Câu trả lời của bạn:'}
                                  </p>
                                  {isWritten && writtenText && <span className="text-xs font-semibold text-[#526D8F]">{countWords(writtenText)} từ</span>}
                                  <p className="mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-[#EAF3FF] px-3 py-2.5 text-base font-medium leading-relaxed text-[#162D48]">
                                    {hasAnswer || (isUnanswered ? 'Thí sinh không có câu trả lời cho câu hỏi này (0.00 điểm).' : 'Không ghi nhận nội dung trả lời cho câu hỏi này.')}
                                  </p>
                                </>
                              )}
                              {!!question.pronunciationHints?.length && (
                                <details className="mt-2 rounded-xl border border-[#B7CBE0] bg-[#F4FAFF] px-3 py-2 text-sm">
                                  <summary className="cursor-pointer font-semibold text-[#1C4D8D]">Gợi ý luyện phát âm</summary>
                                  {question.pronunciationHints.map(hint => <p key={hint} className="mt-1">{hint}</p>)}
                                </details>
                              )}
                            </div>

                            {(question.strengths?.trim() || question.weaknesses?.trim() || question.improvementSuggestions?.trim() || question.lecturerOverrideReason?.trim()) && (
                              <div className="space-y-1.5 border-t border-[#B8CEE5] pt-3 text-[15px] leading-relaxed whitespace-pre-line text-[#182F4B]">
                                <p className="flex items-center gap-1.5 font-bold text-[#086047]">
                                  <MessageSquareText className="size-4" />
                                  Nhận xét
                                </p>
                                {question.strengths?.trim() && <p>{question.strengths}</p>}
                                {question.weaknesses?.trim() && <p><strong>Cần cải thiện · </strong>{question.weaknesses}</p>}
                                {question.improvementSuggestions?.trim() && <p><strong>Gợi ý · </strong>{question.improvementSuggestions}</p>}
                              </div>
                            )}

                            {question.criteriaScores.length > 0 && (
                              <details className="group/criteria overflow-hidden rounded-xl border border-[#A9C5E2]">
                                <summary className="flex cursor-pointer list-none items-center gap-2 bg-[#DEEEFC] px-3 py-2 text-sm font-bold text-[#123866] hover:bg-[#CDE6F8] focus-visible:outline-offset-[-2px] [&::-webkit-details-marker]:hidden">
                                  <ChevronDown aria-hidden="true" className="size-4 -rotate-90 transition-transform group-open/criteria:rotate-0" />
                                  <span>Tiêu chí chấm</span>
                                  <span className="ml-auto hidden group-open/criteria:inline">Điểm</span>
                                </summary>
                                {question.criteriaScores.map((criterion, cIdx) => (
                                  <div key={criterion.criterionName + cIdx} className="border-t border-[#C0D5EA] px-3 py-2 text-[15px]">
                                    <div className="flex items-start justify-between gap-3 font-bold text-[#102D51]">
                                      <p className="min-w-0 break-words">{criterion.criterionName}</p>
                                      <p className="shrink-0 tabular-nums text-[#185391]">
                                        {criterion.score.toFixed(1)}/{criterion.maxScore.toFixed(1)}
                                      </p>
                                    </div>
                                    {criterion.comment && <p className="mt-1 leading-relaxed text-[#243D5A]">{criterion.comment}</p>}
                                  </div>
                                ))}
                              </details>
                            )}
                          </div>
                        )
                      })}
                    </details>
                  )
                })}
              </div>
            ))}
          </>
        )}
      </div>

      {canShowAppealAction && (footerActions
        ? createPortal(appealButton, footerActions)
        : footerActions === undefined && <div className="flex justify-end">{appealButton}</div>)}
      </div>
      {appealOpen && canShowAppealAction && (
      <FormDialog
        title={showCreateAppealForm ? 'Gửi đơn phúc khảo' : 'Phúc khảo'}
        icon={MessageSquareText}
        nested
        align="center"
        size="md"
        maxHeight="max-h-[min(86vh,680px)]"
        bodyClassName="bg-[#F8FBFD] p-4 sm:p-5"
        busy={busy}
        onClose={() => setAppealOpen(false)}
        footer={(
          <DialogFooter className="flex-row flex-wrap items-center justify-end bg-white">
            {showCreateAppealForm && (
              <button
                type="button"
                className={ds.primaryButton}
                disabled={busy || !canAppeal || !resolvedSubmissionScope}
                onClick={() => onCreateAppeal(resolvedSubmissionScope)}
              >
                Gửi đơn phúc khảo
              </button>
            )}
          </DialogFooter>
        )}
      >
      <div
        ref={focusedAppealId ? undefined : focusAppealSection}
      >
        {(nonCancelledTicketAppeals.length === 0 || canAppealAnotherQuestion) && (
          <>
            <div className={cn(
              'flex items-start gap-2 rounded-xl border px-3 py-2 text-sm leading-relaxed',
              isAcknowledged
                ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                : 'border-[#CBD8E6] bg-[#EAF5FB] text-[#1E3A5F]',
            )}>
              {isAcknowledged && <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
              <div className="min-w-0">
                {!isAcknowledged && (
                  grade.internalAppeal.canAppeal ? (
                    <p className="flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold sm:gap-2 sm:text-sm">
                      <CalendarDays className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                      Hạn gửi phúc khảo: <strong className="tabular-nums text-[#0F2854]">{formatDateTime(grade.internalAppeal.appealDeadlineAtUtc)}</strong>
                    </p>
                  ) : (
                    grade.internalAppeal.instruction && <p>{grade.internalAppeal.instruction}</p>
                  )
                )}
                {isAcknowledged && <p>{grade.internalAppeal.instruction}</p>}
              </div>
            </div>
            {!isAcknowledged && deadlineExpired && (
              <p role="status" className="mt-2 text-sm">
                Đã hết hạn gửi phúc khảo.
              </p>
            )}
          </>
        )}

        {showCreateAppealForm && (
          <div className="mt-4 space-y-4">
            {grade.internalAppeal.wholeTicketOnly && (
              <p className="text-sm font-medium text-[#1E3A5F]">Phạm vi phúc khảo <span className={ds.infoChip}>Toàn bài</span></p>
            )}
            {!grade.internalAppeal.wholeTicketOnly && grade.detailedScorecard.length > 0 && onChangeAppealScope && (
              <div>
                <p className={cn(fieldLabelClass(false), 'mb-1.5')}>Phạm vi phúc khảo</p>
                <FilterDropMenu
                  label="Phạm vi phúc khảo"
                  value={effectiveAppealScope}
                  disabled={!canAppeal || busy}
                  onChange={onChangeAppealScope}
                  wrapOptions
                  options={appealDropdownOptions}
                />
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
                rows={3}
                value={appealReason}
                disabled={!canAppeal || busy}
                onChange={(event) => onChangeAppealReason(event.target.value)}
                aria-invalid={appealReasonError ? true : undefined}
                placeholder="Nhập lý do đề nghị phúc khảo chi tiết (tối thiểu 10 ký tự)..."
                className={cn(
                  ds.field,
                  'min-h-[calc(3lh+1.5rem+2px)] max-h-[calc(3lh+1.5rem+2px)] resize-none overflow-y-auto py-3 font-normal leading-relaxed [field-sizing:content] disabled:cursor-not-allowed disabled:bg-[#F0F3F7] disabled:opacity-70',
                  appealReasonError && fieldInvalidClass,
                )}
              />
              <FieldError message={appealReasonError} />
            </div>
          </div>
        )}
      </div>
      </FormDialog>
      )}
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
    ? `${startTime} - ${endTime} · ${day}`
    : `${startTime} · ${day} - ${endTime} · ${endDay}`
}


function OfficialExamLists({
  tickets, appeals, onOpen,
}: {
  tickets: LiveOfficialExamSummary[]
  appeals: Appeal[]
  onOpen: (id: string) => void
}) {
  const [statusFilter, setStatusFilter] = useState<'all' | 'upcoming' | 'live' | 'awaiting' | 'published'>('upcoming')
  const [page, setPage] = useState(1)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const statusOf = (ticket: LiveOfficialExamSummary) => officialTicketStatus(ticket, now)
  const filters = [
    { value: 'upcoming', label: 'Sắp tới', dotClass: 'bg-[#d99a10]', count: tickets.filter((ticket) => statusOf(ticket) === 'upcoming').length },
    { value: 'live', label: 'Đang diễn ra', dotClass: 'bg-[#4988C4]', count: tickets.filter((ticket) => statusOf(ticket) === 'live').length },
    { value: 'awaiting', label: 'Chờ công bố điểm', dotClass: 'bg-[#d99a10]', count: tickets.filter((ticket) => statusOf(ticket) === 'awaiting').length },
    { value: 'published', label: 'Đã có điểm', dotClass: 'bg-[#16836a]', count: tickets.filter((ticket) => statusOf(ticket) === 'published').length },
    { value: 'all', label: 'Tất cả', dotClass: 'bg-[#4988C4]', count: tickets.length },
  ] as const
  const latestByTicket = new Map<string, Appeal>()
  for (const appeal of appeals) {
    const latest = latestByTicket.get(appeal.ticketId)
    if (!latest) {
      latestByTicket.set(appeal.ticketId, appeal)
      continue
    }
    const appealIsCancelled = appeal.status.trim().toUpperCase() === 'CANCELLED'
    const latestIsCancelled = latest.status.trim().toUpperCase() === 'CANCELLED'
    if (latestIsCancelled && !appealIsCancelled) {
      latestByTicket.set(appeal.ticketId, appeal)
    } else if (latestIsCancelled === appealIsCancelled && Date.parse(appeal.createdAt) > Date.parse(latest.createdAt)) {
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

  const pageCount = Math.max(1, Math.ceil(rows.length / SECTION_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * SECTION_LIST_PAGE_SIZE
  const visibleRows = rows.slice(start, start + SECTION_LIST_PAGE_SIZE)

  return (
    <div>
      <div className={ds.listFilters}>
      <StatusTabs
        label="Trạng thái lịch thi"
        value={statusFilter}
        options={filters}
        onChange={(status) => {
          setStatusFilter(status)
          setPage(1)
        }}
      />
      </div>
      {rows.length === 0 ? (
        <div className={ds.listState}>
          <EmptyState
            icon={CalendarDays}
            title={tickets.length ? 'Chưa có ca phù hợp' : 'Chưa có lịch thi chính thức'}
            description={
              tickets.length
                ? 'Chọn trạng thái khác để xem danh sách ca thi.'
                : 'Lịch thi sẽ hiển thị tại đây khi bạn được xếp ca.'
            }
          />
        </div>
      ) : (
        <ul className={ds.dividedList}>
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
                className={cn(ds.dividedListRow, 'flex items-center gap-3')}
              >
                <span className={ds.listRowIcon} aria-hidden="true">
                  <CalendarDays className="size-5" />
                </span>
                <div className="grid min-w-0 flex-1 gap-3 lg:grid-cols-[minmax(0,0.95fr)_minmax(10rem,0.6fr)_6rem_9rem] lg:items-center lg:gap-6">
                  <div className="min-w-0 space-y-1.5">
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
                      {published && <ExamParticipationTag ticket={ticket} />}
                      {published && appeal && (
                        <span className={officialAppealStatusChip(appeal.status)}>{appealLabel}</span>
                      )}
                    </div>
                    <h3 className="text-base leading-snug font-bold wrap-anywhere text-[#0F2854]">{title}</h3>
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
                      <p
                        className={cn(
                          'text-base font-bold tabular-nums',
                          ticket.isSuspended || ticket.isAbsent ? 'text-[#a43c47]' : 'text-[#14765e]',
                        )}
                      >
                        {ticket.finalScore.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} / 10
                      </p>
                    </div>
                  )}
                  {published && (
                    <button type="button" className={cn(ds.outlineButton, ds.listRowAction, 'w-fit lg:col-start-4 lg:justify-self-end')} onClick={() => onOpen(ticket.ticketId)}>
                      <Eye className="size-4 shrink-0" aria-hidden="true" />
                      Xem chi tiết
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > 0 && pageCount > 1 && (
        <ListPagination compact label="Phân trang lịch thi chính thức" page={currentPage} pageCount={pageCount} onPageChange={setPage} />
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
  const appealsPageCount = Math.max(1, Math.ceil(appeals.length / SECTION_LIST_PAGE_SIZE))
  const currentAppealsPage = Math.min(appealsPage, appealsPageCount)
  const appealsPageStart = (currentAppealsPage - 1) * SECTION_LIST_PAGE_SIZE
  const visibleAppeals = [...appeals]
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(appealsPageStart, appealsPageStart + SECTION_LIST_PAGE_SIZE)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [activeModal, setActiveModal] = useState<{
    id: string
  } | null>(null)
  const [modalLoading, setModalLoading] = useState(false)
  const [modalLoadFailed, setModalLoadFailed] = useState(false)
  const [resultFooterActions, setResultFooterActions] = useState<HTMLDivElement | null>(null)
  const [appealReasonError, setAppealReasonError] = useState('')
  const [officialGrades, setOfficialGrades] = useState<Record<string, StudentOfficialExamGradeView>>({})
  const [appealScope, setAppealScope] = useState<string>('whole')
  const [appealReason, setAppealReason] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const [acknowledgeConfirmTicketId, setAcknowledgeConfirmTicketId] = useState<string | null>(null)
  const historyEpochRef = useRef(0)
  const modalEpochRef = useRef(0)
  const actionBusyRef = useRef(false)

  const loadAllHistories = useCallback(async (only?: 'appeals' | 'results') => {
    const requestEpoch = ++historyEpochRef.current
    setLoading(true)
    if (only !== 'appeals') setError(null)

    const [dashboardRes, appealsRes] = await Promise.allSettled([
      only === 'appeals' ? null : apiClient.get<unknown>('/student/dashboard'),
      only === 'results' ? null : appealsService.list(),
    ])
    if (historyEpochRef.current !== requestEpoch) return

    if (dashboardRes.status === 'rejected') {
      setError(extractErrorMessage(dashboardRes.reason))
    } else if (dashboardRes.value) {
      setOfficialGrades({})
      setOfficialItems(readOfficialTickets(dashboardRes.value.data))
    }
    if (only !== 'results') {
      setAppealsUnavailable(appealsRes.status === 'rejected')
      if (appealsRes.status === 'fulfilled') setAppeals(appealsRes.value ?? [])
    }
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
    if (searchParams.get('section') === 'appeal') {
      const timer = window.setTimeout(() => setAppealsDialogOpen(true), 0)
      return () => window.clearTimeout(timer)
    }
    const timer = window.setTimeout(() => void openDetailFromSearch(id), 0)
    return () => window.clearTimeout(timer)
  }, [searchParams])

  const closeAppealsDialog = () => {
    setAppealsDialogOpen(false)
    if (searchParams.get('section') === 'appeal') {
      const next = new URLSearchParams(searchParams)
      next.delete('section')
      next.delete('id')
      setSearchParams(next, { replace: true })
    }
  }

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

  const createOfficialAppeal = async (ticketId: string, requestedScope?: string) => {
    if (actionBusyRef.current) return
    const trimmedReason = appealReason.trim()
    if (trimmedReason.length < 10) {
      setAppealReasonError('Lý do phúc khảo cần có ít nhất 10 ký tự.')
      return
    }
    let resolvedSubmissionId: string | null = null
    const grade = officialGrades[ticketId]
    const nonCancelledTicketAppeals = appeals.filter(
      (item) => item.ticketId === ticketId && item.status.trim().toUpperCase() !== 'CANCELLED',
    )
    const scopeState = resolveScorecardAppealScopeState(
      grade?.detailedScorecard ?? [],
      nonCancelledTicketAppeals,
      requestedScope ?? appealScope,
    )
    const scope = grade?.internalAppeal.wholeTicketOnly
      ? scopeState.hasWholeTicketAppeal
        ? ''
        : 'whole'
      : scopeState.effectiveAppealScope
    if (!scope || (scopeState.hasPriorScopedAppeal && scope === 'whole')) {
      setAppealReasonError('Tất cả các câu hỏi đủ điều kiện đều đã được phúc khảo.')
      return
    }
    let target: { targetQuestionId: string; targetItemId: string | null } | undefined
    if (scope.startsWith('sub:')) {
      resolvedSubmissionId = scope.slice(4)
    } else if (scope.startsWith('q:')) {
      const row = grade?.detailedScorecard[Number(scope.slice(2))]
      if (!row?.questionId || (isSubItemScorecardRow(row) && !row.questionItemId)) {
        setAppealReasonError('Không xác định được câu hoặc ý. Vui lòng tải lại kết quả.')
        return
      }
      target = { targetQuestionId: row.questionId, targetItemId: row.questionItemId ?? null }
    }

    actionBusyRef.current = true
    setAppealReasonError('')
    setActionBusy(true)
    try {
      const created = await appealsService.create({
        ticketId,
        submissionId: resolvedSubmissionId,
        ...target,
        reason: trimmedReason,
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
        {loading ? (
          <SectionListLoading label="Đang tải thông tin thi…" />
        ) : error ? (
          <SectionListError title="Không tải được lịch sử thi" onRetry={() => void loadAllHistories('results')} />
        ) : (
          <OfficialExamLists tickets={officialItems} appeals={appeals} onOpen={(id) => void openDetailModal(id)} />
        )}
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
          size="3xl"
          align="center"
          maxHeight="max-h-[min(88vh,720px)]"
          onClose={closeAppealsDialog}
          footer={!loading && !appealsUnavailable && appealsPageCount > 1 ? (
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
              <ErrorState className="my-3.5" title="Không tải được danh sách đơn phúc khảo" onRetry={() => void loadAllHistories('appeals')} />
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
                  const scoreSummary = formatAppealScore(appeal)
                  const feedbackNotes = appeal.decisionNotes?.trim() || appeal.reviewNotes?.trim()
                  return (
                    <li key={appeal.id} className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] items-start gap-x-4 gap-y-3 py-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1.2fr)_minmax(0,0.6fr)_minmax(0,1.2fr)]">
                      <div className="col-span-2 min-w-0 space-y-1 md:col-span-1">
                        <p className="break-words font-bold text-[#0F2854]">{ticket?.sessionTitle || appeal.sessionTitle || ticket?.courseName || ticket?.courseCode || 'Ca thi chính thức'}</p>
                        <p className="text-xs text-[#1E3A5F]">{ticket?.courseName && `${ticket.courseName} · `}Gửi lúc {formatDateTime(appeal.createdAt)}</p>
                        <span className={officialAppealStatusChip(appeal.status)}>{formatAppealStatusLabel(appeal.status)}</span>
                      </div>
                      <AppealTextPreview label="Lý do" notes={appeal.reason} />
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-semibold text-[#1E3A5F]">Điểm điều chỉnh</p>
                        <p className="text-sm font-semibold tabular-nums text-[#1C4D8D]">
                          {scoreSummary?.replace(/^Điều chỉnh điểm: /, '') ?? '—'}
                        </p>
                      </div>
                      {feedbackNotes && (
                        <AppealTextPreview
                          label="Kết quả / nhận xét phúc khảo"
                          notes={feedbackNotes}
                          className="col-span-full md:col-span-1"
                        />
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </FormDialog>
      )}

      {activeModal && searchParams.get('section') !== 'appeal' && (
        <FormDialog
          title="Chi tiết thi chính thức"
          footer={!modalLoading && !modalLoadFailed && officialGrades[activeModal.id] ? (
              <DialogFooter className="flex-row flex-wrap items-center justify-end">
                <div ref={setResultFooterActions} />
                {!appeals.some((item) => item.ticketId === activeModal.id && item.status.trim().toUpperCase() !== 'CANCELLED') && <OfficialGradeConfirmButton
                  grade={officialGrades[activeModal.id]}
                  busy={actionBusy}
                  onClick={() => setAcknowledgeConfirmTicketId(activeModal.id)}
                />}
              </DialogFooter>
            ) : undefined}
          onClose={closeDetailModal}
          size="2xl-wide"
          align="center"
          maxHeight="max-h-[92dvh]"
          bodyClassName="bg-[#F8FBFD] px-3.5 pt-0 pb-3.5 sm:px-4 sm:pb-4 [&>div]:pt-3.5 sm:[&>div]:pt-4"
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
                  isAbsent: officialGrades[activeModal.id].isAbsent,
                  isSuspended: officialGrades[activeModal.id].isSuspended,
                  suspensionReason: officialGrades[activeModal.id].suspensionReason ?? null,
                  hasNoAnswers: officialGrades[activeModal.id].hasNoAnswers,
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
              onCreateAppeal={(scope) => void createOfficialAppeal(activeModal.id, scope)}
              busy={actionBusy}
              footerActions={resultFooterActions}
            />
          ) : null}
        </FormDialog>
      )}

      {acknowledgeConfirmTicketId && (
        <ConfirmDialog
          tone="warning"
          icon={CheckCircle2}
          title="Xác nhận đồng ý điểm thi chính thức?"
          message="Sau khi xác nhận đồng ý điểm, bạn sẽ không thể gửi đơn phúc khảo cho bài thi này nữa. Hành động này không thể hoàn tác."
          confirmLabel="Xác nhận đồng ý điểm"
          cancelLabel="Quay lại"
          pending={actionBusy}
          onCancel={() => {
            if (!actionBusy) setAcknowledgeConfirmTicketId(null)
          }}
          onConfirm={() => {
            const targetId = acknowledgeConfirmTicketId
            setAcknowledgeConfirmTicketId(null)
            void acknowledgeOfficialGrade(targetId)
          }}
        />
      )}
    </div>
  )
}
