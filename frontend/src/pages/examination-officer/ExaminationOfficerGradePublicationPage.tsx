import { formatViDateTime } from '@/lib/formatViDateTime'
import { canSuspendTicket, useDisciplineWindow } from '@/hooks/useDisciplineWindow'
import { RefreshCw } from 'lucide-react'
import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ChevronDown,
  Clock,
  Download,
  FileBarChart2,
  LockKeyhole,
  RotateCcw,
  Copy,
  ShieldCheck,
  UserX,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { readRecovery } from '@/services/examRecovery.service'
import { listIncidents, type IncidentRow } from '@/services/incidentCenter.service'
import type { DeadLetterQueueTask } from '@/types/deadLetterQueue.types'
import type {
  AuditEvidenceItem,
  ExamShift,
  PublishGradesResponse,
  ShiftOverview,
  ShiftOverviewStudent,
} from '@/types/officialExam.types'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import { extractProblemDetails } from '@/lib/problemDetails'
import {
  formatAbsentReason,
  formatEoTimeRange,
  formatRoomLabLabel,
  formatSuspensionReason,
  getShiftStatusMeta,
  getTicketStatusMeta,
  isAbsentOverrideReason,
  isSuspendedOverrideReason,
} from '@/components/examination-officer/eoFormatters'
import { eoUi } from '@/components/examination-officer/eoUi'
import { ShiftOverviewPanel } from '@/components/examination-officer/ShiftOverviewPanel'
import {
  ReassignShiftStaffDialog,
  type ReassignShiftStaffTarget,
} from '@/components/examination-officer/ReassignShiftStaffDialog'
import {
  UnsuspendTicketDialog,
  type UnsuspendTicketTarget,
} from '@/components/examination-officer/UnsuspendTicketDialog'
import {
  SuspendTicketDialog,
  type SuspendTicketTarget,
} from '@/components/examination-officer/SuspendTicketDialog'
import { IncidentReview } from '@/components/examination-officer/IncidentReview'

const REVIEWED_TICKET_STATUSES = new Set(['AUDITED', 'PUBLISHED'])
const INCOMPLETE_TICKET_STATUSES = new Set(['SCHEDULED', 'IN_PROGRESS', 'SUBMITTED'])
const SUBMISSION_GRACE_PERIOD_MS = 2 * 60 * 1000
const REASON_PREVIEW_LINE_COUNT = 2

function ExpandableReasonText({ text }: { text: string }) {
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)
  const textId = useId()
  const textRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const element = textRef.current
    if (!element || expanded) return

    const measureOverflow = () => {
      const parent = element.parentElement
      if (!parent) return

      const measurementElement = element.cloneNode(true) as HTMLSpanElement
      measurementElement.removeAttribute('id')
      measurementElement.classList.remove('line-clamp-2')
      measurementElement.style.position = 'absolute'
      measurementElement.style.visibility = 'hidden'
      measurementElement.style.pointerEvents = 'none'
      measurementElement.style.width = `${element.clientWidth}px`
      measurementElement.style.height = 'auto'
      measurementElement.style.maxHeight = 'none'
      measurementElement.style.overflow = 'visible'
      parent.appendChild(measurementElement)

      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight)
      const naturalHeight = measurementElement.getBoundingClientRect().height
      measurementElement.remove()
      setOverflows(naturalHeight > lineHeight * REASON_PREVIEW_LINE_COUNT + 1)
    }

    measureOverflow()
    if (typeof ResizeObserver === 'undefined') return

    const observer = new ResizeObserver(measureOverflow)
    observer.observe(element)
    return () => observer.disconnect()
  }, [expanded, text])

  return (
    <div className="min-w-0">
      <span
        id={textId}
        ref={textRef}
        className={cn(
          'block break-words whitespace-pre-wrap leading-5 [overflow-wrap:anywhere]',
          !expanded && 'line-clamp-2',
        )}
      >
        {text.trim() || '—'}
      </span>
      {overflows || expanded ? (
        <button
          type="button"
          aria-controls={textId}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#1C4D8D] transition-colors hover:text-[#0F2854] focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
        >
          {expanded ? 'Thu gọn' : 'Xem thêm'}
          <ChevronDown
            className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
            aria-hidden="true"
          />
        </button>
      ) : null}
    </div>
  )
}

function isKioskAutoLockedPendingReview(item: AuditEvidenceItem): boolean {
  return (
    item.status.trim().toUpperCase() === 'LOCKED' &&
    !item.isLocked &&
    !isSuspendedOverrideReason(item.overrideReason)
  )
}

function getSubmissionGradingProgress(item: AuditEvidenceItem): {
  graded: number
  total: number
} | null {
  const subs = item.mainSubmissions
  if (!subs || subs.length === 0) return null
  const graded = subs.filter((sub) => sub.finalScore !== null || sub.aiScore !== null).length
  return { graded, total: subs.length }
}

function getPendingPronunciationReviewCount(item: AuditEvidenceItem): number {
  if (
    isSuspendedOverrideReason(item.overrideReason) ||
    isAbsentOverrideReason(item.overrideReason)
  ) {
    return 0
  }
  const subs = item.mainSubmissions
  if (!subs || subs.length === 0) return 0
  return subs.filter((sub) => Boolean(sub.requiresPronunciationReview)).length
}

function hasCompleteTicketScore(item: AuditEvidenceItem): boolean {
  const effectiveAi = item.ticketTotalAiScore ?? item.aiScore
  const effectiveFinal = item.ticketTotalFinalScore ?? item.finalScore
  if (item.isLocked && effectiveFinal !== null) {
    return true
  }
  const progress = getSubmissionGradingProgress(item)
  if (progress !== null) {
    return progress.graded === progress.total
  }
  return effectiveAi !== null || effectiveFinal !== null
}

function formatScoreCell(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(2) : '—'
}

export function ExaminationOfficerGradePublicationPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [shift, setShift] = useState<ExamShift | null>(null)
  const [allShifts, setAllShifts] = useState<ExamShift[]>([])
  const [overview, setOverview] = useState<ShiftOverview | null>(null)
  const [evidence, setEvidence] = useState<AuditEvidenceItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [published, setPublished] = useState<PublishGradesResponse | null>(null)
  const [publishDialog, setPublishDialog] = useState<'standard' | 'early' | null>(null)
  const [confirmMarkAbsentOpen, setConfirmMarkAbsentOpen] = useState(false)
  const [reassignTarget, setReassignTarget] = useState<ReassignShiftStaffTarget | null>(null)
  const [unsuspendTarget, setUnsuspendTarget] = useState<UnsuspendTicketTarget | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<SuspendTicketTarget | null>(null)
  const [pendingDisciplineIncidents, setPendingDisciplineIncidents] = useState<IncidentRow[]>([])
  const [disciplineReviewTarget, setDisciplineReviewTarget] = useState<IncidentRow | null>(null)
  const [sessionUnallocatedCount, setSessionUnallocatedCount] = useState(0)
  const [pendingKioskSyncTickets, setPendingKioskSyncTickets] = useState(0)
  const [pendingKioskSyncAnswers, setPendingKioskSyncAnswers] = useState(0)
  const [unresolvedDlqCount, setUnresolvedDlqCount] = useState(0)
  const [certificateHash, setCertificateHash] = useState<string | null>(null)
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())
  const loadEpochRef = useRef(0)
  const prevShiftIdRef = useRef(shiftId)
  const actionPendingRef = useRef(false)

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    if (!shiftId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    const [evidenceResult, shiftsResult, overviewResult] = await Promise.allSettled([
      officialExamService.getAuditEvidence(shiftId),
      typeof officialExamService.getShifts === 'function'
        ? officialExamService.getShifts()
        : Promise.resolve([] as ExamShift[]),
      typeof officialExamService.getShiftOverview === 'function'
        ? officialExamService.getShiftOverview(shiftId)
        : Promise.resolve(null as ShiftOverview | null),
    ])
    if (epoch !== loadEpochRef.current) return

    setReferenceNowMs(Date.now())

    if (evidenceResult.status === 'fulfilled') {
      setEvidence(evidenceResult.value)
    } else {
      setError(userMessage(evidenceResult.reason, 'Không tải được dữ liệu hậu kiểm.'))
    }

    let matchedShift: ExamShift | null = null
    if (shiftsResult.status === 'fulfilled') {
      setAllShifts(shiftsResult.value)
      matchedShift = shiftsResult.value.find((item) => item.id === shiftId) ?? null
      setShift(matchedShift)
      setCertificateHash(matchedShift?.certificateHash ?? null)
    }

    if (overviewResult.status === 'fulfilled') {
      setOverview(overviewResult.value)
      if (overviewResult.value?.certificateHash) {
        setCertificateHash(overviewResult.value.certificateHash)
      }
    }

    const shiftAlreadyPublished =
      (overviewResult.status === 'fulfilled' &&
        Boolean(
          overviewResult.value?.isGradesPublished || overviewResult.value?.gradesPublishedAt,
        )) ||
      Boolean(matchedShift?.isGradesPublished || matchedShift?.gradesPublishedAt) ||
      (evidenceResult.status === 'fulfilled' &&
        evidenceResult.value.some((item) => item.status.toUpperCase() === 'PUBLISHED'))

    if (shiftAlreadyPublished || typeof listIncidents !== 'function') {
      setPendingDisciplineIncidents([])
    } else {
      void listIncidents(false)
        .then((rows) => {
          if (epoch !== loadEpochRef.current) return
          setPendingDisciplineIncidents(
            Array.isArray(rows)
              ? rows.filter(
                  (row) =>
                    row.shiftId === shiftId &&
                    row.kind === 'DISCIPLINE' &&
                    row.status === 'FORWARDED',
                )
              : [],
          )
        })
        .catch(() => {
          if (epoch === loadEpochRef.current) {
            setPendingDisciplineIncidents([])
          }
        })
    }

    const effectiveSessionId =
      (overviewResult.status === 'fulfilled' ? overviewResult.value?.sessionId : null) ??
      matchedShift?.sessionId ??
      null

    if (
      effectiveSessionId &&
      typeof officialExamService.getEnrollmentEstimate === 'function'
    ) {
      void Promise.resolve(officialExamService.getEnrollmentEstimate(effectiveSessionId))
        .then((estimateData) => {
          if (epoch !== loadEpochRef.current) return
          setSessionUnallocatedCount(Math.max(0, estimateData?.unallocatedStudentCount ?? 0))
        })
        .catch(() => {
          if (epoch === loadEpochRef.current) {
            setSessionUnallocatedCount(0)
          }
        })
    } else {
      setSessionUnallocatedCount(0)
    }

    if (typeof readRecovery === 'function') {
      const recoveryController = new AbortController()
      void Promise.resolve(readRecovery(shiftId, recoveryController.signal))
        .then((rows) => {
          if (epoch !== loadEpochRef.current) return
          let ticketCount = 0
          let answersCount = 0
          for (const row of Array.isArray(rows) ? rows : []) {
            if (
              (row.pendingCount ?? 0) > 0 ||
              row.resumeState === 'SYNC_ONLY' ||
              row.resumeState === 'SEALED_SYNC'
            ) {
              ticketCount += 1
              answersCount += Math.max(0, row.pendingCount ?? 0)
            }
          }
          setPendingKioskSyncTickets(ticketCount)
          setPendingKioskSyncAnswers(answersCount)
        })
        .catch(() => {
          if (epoch === loadEpochRef.current) {
            setPendingKioskSyncTickets(0)
            setPendingKioskSyncAnswers(0)
          }
        })
    } else {
      setPendingKioskSyncTickets(0)
      setPendingKioskSyncAnswers(0)
    }

    if (typeof deadLetterQueueService?.listForExaminationOfficer === 'function') {
      const dlqController = new AbortController()
      const ticketIdsLower = new Set<string>()
      if (evidenceResult.status === 'fulfilled') {
        for (const item of evidenceResult.value) {
          if (item.ticketId) ticketIdsLower.add(item.ticketId.toLowerCase())
        }
      }
      if (overviewResult.status === 'fulfilled' && overviewResult.value?.students) {
        for (const student of overviewResult.value.students) {
          if (student.ticketId) ticketIdsLower.add(student.ticketId.toLowerCase())
        }
      }
      const shiftIdLower = shiftId.toLowerCase()
      const sessionIdLower = effectiveSessionId?.toLowerCase() ?? ''
      void Promise.resolve(
        deadLetterQueueService.listForExaminationOfficer('pending', dlqController.signal),
      )
        .then((tasks: DeadLetterQueueTask[]) => {
          if (epoch !== loadEpochRef.current) return
          let matchedCount = 0
          for (const task of Array.isArray(tasks) ? tasks : []) {
            const flow = (task.flowType ?? '').trim().toUpperCase()
            if (flow && flow !== 'OFFICIAL_EXAM') continue
            const payloadLower = (task.payloadJson ?? '').toLowerCase()
            let matchesShift =
              (Boolean(shiftIdLower) && payloadLower.includes(shiftIdLower)) ||
              (Boolean(sessionIdLower) && payloadLower.includes(sessionIdLower))
            if (!matchesShift) {
              for (const ticketIdLower of ticketIdsLower) {
                if (payloadLower.includes(ticketIdLower)) {
                  matchesShift = true
                  break
                }
              }
            }
            if (matchesShift) matchedCount += 1
          }
          setUnresolvedDlqCount(matchedCount)
        })
        .catch(() => {
          if (epoch === loadEpochRef.current) {
            setUnresolvedDlqCount(0)
          }
        })
    } else {
      setUnresolvedDlqCount(0)
    }

    setLoading(false)
  }, [shiftId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (prevShiftIdRef.current !== shiftId) {
        prevShiftIdRef.current = shiftId
        setPublished(null)
        setCertificateHash(null)
        setPublishDialog(null)
        setConfirmMarkAbsentOpen(false)
        setReassignTarget(null)
        setUnsuspendTarget(null)
        setSuspendTarget(null)
        setPendingDisciplineIncidents([])
        setDisciplineReviewTarget(null)
        setSessionUnallocatedCount(0)
        setPendingKioskSyncTickets(0)
        setPendingKioskSyncAnswers(0)
        setUnresolvedDlqCount(0)
        setShift(null)
        setOverview(null)
        setEvidence([])
      }
      if (shiftId) void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadEpochRef.current += 1
    }
  }, [shiftId, load])

  const executePublish = async () => {
    if (actionPendingRef.current || !canPublish || !shiftId) return
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = publishDialog === 'early'
        ? await officialExamService.publishGrades(shiftId, { confirmEarlyPartialPublish: true })
        : await officialExamService.publishGrades(shiftId)
      setPublished(result)
      setPublishDialog(null)
      toast.success(result.message || 'Đã công bố điểm.')
      await load()
    } catch (publishError) {
      if (prevShiftIdRef.current !== shiftId) return
      const problem = extractProblemDetails(publishError, 'Không thể công bố điểm.')
      if (publishDialog === 'standard' && problem.status === 409 &&
          problem.errorCode === 'EARLY_PARTIAL_PUBLISH_CONFIRMATION_REQUIRED') {
        setPublishDialog('early')
        return
      }
      const message = userMessage(publishError, 'Không thể công bố điểm.')
      setError(message)
      setPublishDialog(null)
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const executeMarkAbsent = async () => {
    if (
      actionPendingRef.current ||
      busy ||
      !shiftId ||
      typeof officialExamService.markAbsentTickets !== 'function'
    ) {
      return
    }
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await officialExamService.markAbsentTickets(shiftId)
      setConfirmMarkAbsentOpen(false)
      toast.success(
        result.message || `Đã chốt vắng thi (0đ) cho ${result.markedCount} thí sinh.`,
      )
      await load()
    } catch (absentError) {
      const message = userMessage(absentError, 'Không thể chốt vắng thi cho ca này.')
      setError(message)
      setConfirmMarkAbsentOpen(false)
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const download = async (kind: 'excel' | 'pdf') => {
    if (actionPendingRef.current || busy || !shiftId) return
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const file =
        kind === 'excel'
          ? await officialExamService.exportShiftExcel(shiftId)
          : await officialExamService.exportShiftPdf(shiftId)
      if (file.certificateHash) {
        setCertificateHash(file.certificateHash)
      }
      const objectUrl = URL.createObjectURL(file.blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = file.fileName
      anchor.style.display = 'none'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(objectUrl)
      toast.success(`Đã tải báo cáo ${kind.toUpperCase()}.`)
    } catch (downloadError) {
      setError(userMessage(downloadError, 'Không tải được báo cáo.'))
    } finally {
      actionPendingRef.current = false
      setBusy(false)
    }
  }

  const disciplineOpen = useDisciplineWindow(
    overview?.status ?? shift?.status,
    overview?.startTime ?? shift?.startTime,
    overview?.endTime ?? shift?.endTime,
  )
  const pendingDisciplineByTicket = useMemo(() => {
    const map = new Map<string, IncidentRow>()
    for (const row of pendingDisciplineIncidents) {
      if (disciplineOpen && row.canSuspend && !map.has(row.ticketId)) {
        map.set(row.ticketId, row)
      }
    }
    return map
  }, [pendingDisciplineIncidents, disciplineOpen])

  const overviewStudentByTicket = useMemo(() => {
    const map = new Map<string, ShiftOverviewStudent>()
    for (const student of overview?.students ?? []) {
      map.set(student.ticketId, student)
    }
    return map
  }, [overview?.students])

  const pendingDisciplineTicketsCount = useMemo(
    () =>
      evidence.filter(
        (item) =>
          !item.isLocked &&
          !isSuspendedOverrideReason(item.overrideReason) &&
          pendingDisciplineByTicket.has(item.ticketId),
      ).length,
    [evidence, pendingDisciplineByTicket],
  )

  const suspiciousCount = useMemo(
    () => evidence.filter((item) => item.isSuspicious).length,
    [evidence],
  )

  const unresolvedSuspiciousCount = useMemo(
    () =>
      evidence.filter(
        (item) =>
          item.isSuspicious &&
          !item.isLocked &&
          !REVIEWED_TICKET_STATUSES.has(item.status.toUpperCase()),
      ).length,
    [evidence],
  )

  const kioskAutoLockedPendingCount = useMemo(
    () => evidence.filter((item) => isKioskAutoLockedPendingReview(item)).length,
    [evidence],
  )

  const pendingPronunciationTicketsCount = useMemo(
    () => evidence.filter((item) => getPendingPronunciationReviewCount(item) > 0).length,
    [evidence],
  )

  const pendingAiGradingCount = useMemo(
    () =>
      evidence.filter(
        (item) =>
          !isKioskAutoLockedPendingReview(item) &&
          !isSuspendedOverrideReason(item.overrideReason) &&
          !isAbsentOverrideReason(item.overrideReason) &&
          (INCOMPLETE_TICKET_STATUSES.has(item.status.toUpperCase()) ||
            !hasCompleteTicketScore(item)),
      ).length,
    [evidence],
  )

  const unmarkedScheduledCount = useMemo(
    () =>
      evidence.filter(
        (item) =>
          item.status.toUpperCase() === 'SCHEDULED' &&
          !isAbsentOverrideReason(item.overrideReason) &&
          !isSuspendedOverrideReason(item.overrideReason),
      ).length,
    [evidence],
  )

  const lockedCount = useMemo(
    () => evidence.filter((item) => item.isLocked).length,
    [evidence],
  )
  const unlockedCount = evidence.length - lockedCount

  const ungradedCount = pendingAiGradingCount + kioskAutoLockedPendingCount

  const isAlreadyPublished = useMemo(() => {
    if (published) return true
    if (overview?.isGradesPublished || Boolean(overview?.gradesPublishedAt)) return true
    if (shift?.isGradesPublished || Boolean(shift?.gradesPublishedAt)) return true
    if (evidence.length === 0) return false
    return evidence.some((item) => item.status.toUpperCase() === 'PUBLISHED')
  }, [evidence, overview, published, shift])

  const gradingFinalized = isAlreadyPublished || Boolean(overview?.gradingFinalizedAt ?? shift?.gradingFinalizedAt)
  const effectiveShiftStatus = (overview?.status ?? shift?.status ?? '').trim().toLowerCase()
  const effectiveEndTime = overview?.endTime ?? shift?.endTime ?? null
  const isShiftEnded = useMemo(() => {
    if (effectiveShiftStatus === 'completed' || effectiveShiftStatus === 'closed') return true
    if (effectiveShiftStatus === 'cancelled') return false
    if (!effectiveEndTime) return false
    const endMs = Date.parse(effectiveEndTime)
    return Number.isFinite(endMs) && referenceNowMs >= endMs + SUBMISSION_GRACE_PERIOD_MS
  }, [effectiveEndTime, effectiveShiftStatus, referenceNowMs])

  const canMarkAbsent = Boolean(
    !isAlreadyPublished &&
      unmarkedScheduledCount > 0 &&
      (overview ? Boolean(overview.summary.canMarkAbsent) : isShiftEnded) &&
      typeof officialExamService.markAbsentTickets === 'function',
  )

  const canUnsuspendAny =
    !gradingFinalized && effectiveShiftStatus !== 'cancelled' && typeof officialExamService.unsuspendTicket === 'function'
  const canSuspendAny =
    !gradingFinalized && disciplineOpen && overview?.isExamPublished !== false && typeof proctorService.suspendTicket === 'function'
  const showRowActionColumn = canUnsuspendAny || canSuspendAny

  const publishedTimestamp =
    published?.publishedAt ?? overview?.gradesPublishedAt ?? shift?.gradesPublishedAt ?? null
  const attentionCount = isAlreadyPublished ? suspiciousCount : unresolvedSuspiciousCount
  const hasPendingAttention = !isAlreadyPublished && attentionCount > 0
  const attentionLabel = isAlreadyPublished ? 'Bài có cảnh báo' : 'Cần hậu kiểm'
  const attentionDescription = isAlreadyPublished
    ? attentionCount > 0
      ? 'Ghi nhận trong ca thi'
      : 'Không ghi nhận bất thường'
    : attentionCount > 0
      ? 'Cần rà soát trước khi công bố'
      : 'Không còn bài cần rà soát'
  const attentionNumberClass = hasPendingAttention
    ? 'text-amber-700'
    : isAlreadyPublished && attentionCount > 0
      ? 'text-[#1C4D8D]'
      : 'text-emerald-700'
  const attentionIconClass = hasPendingAttention
    ? 'bg-[linear-gradient(135deg,#D97706_0%,#F59E0B_100%)] shadow-[0_6px_14px_-4px_rgba(217,119,6,0.42)]'
    : isAlreadyPublished && attentionCount > 0
      ? 'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)]'
      : 'bg-[linear-gradient(135deg,#059669_0%,#10B981_100%)] shadow-[0_6px_14px_-4px_rgba(5,150,105,0.42)]'
  const shiftStatusBlockReason = useMemo(() => {
    if (effectiveShiftStatus === 'cancelled') {
      return 'Ca thi đã bị hủy nên không thể công bố điểm.'
    }
    if (effectiveShiftStatus === 'scheduled') {
      return 'Ca thi chưa kết thúc (trạng thái Đã lên lịch).'
    }
    if (effectiveShiftStatus === 'in_progress') {
      const endMs = effectiveEndTime ? Date.parse(effectiveEndTime) : Number.NaN
      if (!Number.isFinite(endMs) || referenceNowMs < endMs) {
        return 'Ca thi đang diễn ra và chưa tới giờ kết thúc.'
      }
      if (referenceNowMs < endMs + SUBMISSION_GRACE_PERIOD_MS) {
        return 'Ca thi đang trong thời gian ân hạn nộp bài (2 phút sau giờ kết thúc).'
      }
    }
    return null
  }, [effectiveEndTime, effectiveShiftStatus, referenceNowMs])

  const publishBlockedReasons = useMemo(() => {
    const reasons: string[] = []
    if (shiftStatusBlockReason) {
      reasons.push(shiftStatusBlockReason)
    }
    if (unmarkedScheduledCount > 0) {
      reasons.push(
        `Còn ${unmarkedScheduledCount} thí sinh vắng mặt chưa được chốt vắng thi (0đ).`,
      )
    }
    if (pendingAiGradingCount > 0) {
      reasons.push(`Còn ${pendingAiGradingCount} bài thi chưa hoàn tất chấm AI.`)
    }
    if (pendingPronunciationTicketsCount > 0) {
      reasons.push(
        `Còn ${pendingPronunciationTicketsCount} bài thi chờ Giảng viên duyệt phát âm từng từ trước khi công bố điểm.`,
      )
    }
    if (kioskAutoLockedPendingCount > 0) {
      reasons.push(
        `Còn ${kioskAutoLockedPendingCount} vé bị Kiosk tự khóa do vi phạm chưa được đình chỉ hoặc hậu kiểm.`,
      )
    }
    if (pendingDisciplineTicketsCount > 0) {
      reasons.push(
        `Còn ${pendingDisciplineTicketsCount} đề nghị đình chỉ của Giám thị chưa được xem xét trước khi công bố điểm.`,
      )
    }
    if (unresolvedSuspiciousCount > 0) {
      reasons.push(`Còn ${unresolvedSuspiciousCount} bài nghi ngờ chưa được Giám khảo hậu kiểm.`)
    }
    if (evidence.length > 0 && unlockedCount > 0) {
      reasons.push(
        `Cần Giám khảo chốt điểm toàn bộ ${evidence.length}/${evidence.length} bài (hiện đã chốt ${lockedCount}/${evidence.length}) trước khi công bố điểm.`,
      )
    }
    if (evidence.length > 0 && !gradingFinalized && unlockedCount === 0) {
      reasons.push('Giảng viên cần chọn “Hoàn tất hậu kiểm” cho ca này trước khi công bố điểm.')
    }
    return reasons
  }, [
    gradingFinalized,
    evidence.length,
    kioskAutoLockedPendingCount,
    lockedCount,
    pendingAiGradingCount,
    pendingDisciplineTicketsCount,
    pendingPronunciationTicketsCount,
    shiftStatusBlockReason,
    unmarkedScheduledCount,
    unlockedCount,
    unresolvedSuspiciousCount,
  ])

  const canPublish =
    !busy &&
    !loading &&
    !isAlreadyPublished &&
    gradingFinalized &&
    evidence.length > 0 &&
    ungradedCount === 0 &&
    pendingPronunciationTicketsCount === 0 &&
    unlockedCount === 0 &&
    publishBlockedReasons.length === 0

  const preflightSteps = useMemo(
    () => [
      {
        key: 'shift-ended',
        title: '1. Kết thúc ca & chốt vắng',
        ready: evidence.length > 0 && !shiftStatusBlockReason && unmarkedScheduledCount === 0,
        detail: shiftStatusBlockReason
          ? effectiveShiftStatus === 'cancelled'
            ? 'Ca thi đã bị hủy'
            : effectiveShiftStatus === 'scheduled'
              ? 'Ca thi chưa kết thúc (Đã lên lịch)'
              : 'Chờ ca thi kết thúc'
          : evidence.length === 0
            ? 'Chưa có bài chấm'
            : unmarkedScheduledCount > 0
              ? `Còn ${unmarkedScheduledCount} thí sinh chưa chốt vắng`
              : 'Ca thi đã kết thúc đầy đủ',
      },
      {
        key: 'ai-complete',
        title: '2. Chấm AI & xử lý Kiosk',
        ready:
          evidence.length > 0 &&
          pendingAiGradingCount === 0 &&
          kioskAutoLockedPendingCount === 0,
        detail:
          evidence.length === 0
            ? 'Chưa có bài chấm'
            : pendingAiGradingCount > 0
              ? `Còn ${pendingAiGradingCount} bài đang chờ AI chấm`
              : kioskAutoLockedPendingCount > 0
                ? `Còn ${kioskAutoLockedPendingCount} vé Kiosk tự khóa chưa xử lý`
                : '100% bài nộp đã hoàn tất chấm AI',
      },
      {
        key: 'examiner-lock',
        title: '3. Hoàn tất hậu kiểm toàn ca',
        ready:
          gradingFinalized &&
          evidence.length > 0 &&
          unlockedCount === 0 &&
          unresolvedSuspiciousCount === 0 &&
          pendingPronunciationTicketsCount === 0,
        detail:
          evidence.length === 0
            ? 'Chưa có bài chấm'
            : pendingPronunciationTicketsCount > 0
              ? `Còn ${pendingPronunciationTicketsCount} bài chờ GV duyệt phát âm từng từ`
              : unresolvedSuspiciousCount > 0
                ? `Còn ${unresolvedSuspiciousCount} bài nghi ngờ chưa hậu kiểm`
                : unlockedCount > 0
                  ? `Đã chốt ${lockedCount}/${evidence.length} thí sinh`
                  : gradingFinalized
                    ? 'Giảng viên đã hoàn tất hậu kiểm toàn ca'
                    : 'Chờ giảng viên hoàn tất hậu kiểm toàn ca',
      },
    ],
    [
      effectiveShiftStatus,
      gradingFinalized,
      evidence.length,
      kioskAutoLockedPendingCount,
      lockedCount,
      pendingAiGradingCount,
      pendingPronunciationTicketsCount,
      shiftStatusBlockReason,
      unlockedCount,
      unmarkedScheduledCount,
      unresolvedSuspiciousCount,
    ],
  )

  return (
    <DialogScope name={shift?.shiftName}>
      <div className={eoUi.page}>
      <header className={cn(eoUi.contentPageHeader, 'items-start')}>
        <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1">
          <Link
            to="/examination-officer/grades"
            aria-label="Quay lại danh sách ca"
            title="Quay lại danh sách ca"
            className={cn(eoUi.contentPageActionOutline, 'row-span-2 size-9 shrink-0 justify-center px-0')}
          >
            <ArrowLeft className="size-4" />
          </Link>
          <div className="flex min-w-0 items-center gap-2.5">
            <span className={eoUi.contentPageIconWrap}>
              <FileBarChart2 className={eoUi.contentPageIcon} aria-hidden="true" />
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <h2 className={eoUi.contentPageTitle}>
                {shift
                  ? `${isAlreadyPublished ? 'Bảng điểm đã công bố' : 'Hậu kiểm & khóa điểm'} · ${shift.shiftName}`
                  : 'Hậu kiểm và khóa điểm'}
              </h2>
              {shift ? (
                <span className={eoUi.contentPagePill}>
                  {getShiftStatusMeta(shift.status).label}
                </span>
              ) : null}
            </div>
          </div>
          <p className={cn(eoUi.contentPageSubtitle, 'col-start-2 tabular-nums')}>
            {shift
              ? `${formatRoomLabLabel(shift.roomLab)} · ${formatEoTimeRange(shift.startTime, shift.endTime)}`
              : 'Công bố và khóa cố định bảng điểm sau khi hoàn tất chấm & hậu kiểm.'}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className={eoUi.contentPageActionOutline}
          >
            <RefreshCw className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
          </button>
          <button
            type="button"
            onClick={() => void download('excel')}
            disabled={busy || loading || !isAlreadyPublished}
            title={
              !isAlreadyPublished
                ? 'Chỉ xuất được biên bản Excel sau khi đã công bố điểm ca thi.'
                : undefined
            }
            className={eoUi.contentPageActionOutline}
          >
            <Download className="size-4" /> Xuất Excel
          </button>
          <button
            type="button"
            onClick={() => void download('pdf')}
            disabled={busy || loading || !isAlreadyPublished}
            title={
              !isAlreadyPublished
                ? 'Chỉ xuất được biên bản PDF ký số sau khi đã công bố điểm ca thi.'
                : undefined
            }
            className={eoUi.contentPageActionOutline}
          >
            <Download className="size-4" /> Xuất PDF
          </button>
        </div>
      </header>

      {error ? (
        <div
          role="alert"
          className="rounded-2xl border border-rose-500/30 bg-[#FDF0F2] px-4 py-3 text-sm font-medium text-[#B8344B]"
        >
          {error}
        </div>
      ) : null}
      {certificateHash ? (
        <div className="flex flex-wrap items-start gap-2 rounded-2xl border border-emerald-600/28 bg-[#EBF9F2] px-4 py-2 text-xs font-medium text-[#126E57]">
          <details key={certificateHash} className="group min-w-0 flex-auto">
            <summary className="flex min-h-8 cursor-pointer list-none flex-wrap items-center gap-2 [&::-webkit-details-marker]:hidden">
              <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>Biên bản đã phát hành</span>
              <code className="text-[#0F2854]">
                {certificateHash.length > 15
                  ? `${certificateHash.slice(0, 8)}…${certificateHash.slice(-6)}`
                  : certificateHash}
              </code>
              <span className="sr-only">Chi tiết mã xác thực biên bản</span>
              <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
            </summary>
            <code className="mt-1 block select-all break-all rounded-lg bg-white/80 px-2 py-1 text-[#0F2854]">
              {certificateHash}
            </code>
          </details>
          <button
            type="button"
            aria-label="Sao chép mã xác thực biên bản"
            title="Sao chép mã xác thực biên bản"
            className="grid size-8 place-items-center rounded-lg hover:bg-white"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(certificateHash)
                toast.success('Đã sao chép mã xác thực biên bản.')
              } catch {
                toast.warning('Không thể sao chép tự động. Hãy mở chi tiết mã để sao chép thủ công.')
              }
            }}
          >
            <Copy className="size-4" aria-hidden="true" />
          </button>
          <Link
            aria-label="Xác thực chứng thư QR"
            to={`/verify/grades/${encodeURIComponent(certificateHash)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-xl border border-emerald-600/40 bg-white px-3 py-1.5 text-xs font-semibold text-[#126E57] transition hover:bg-[#F3FCF8]"
          >
            Xác thực QR →
          </Link>
        </div>
      ) : null}

      {sessionUnallocatedCount > 0 ? (
        <div
          role="status"
          className={cn(
            eoUi.focusWarn,
            'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
          )}
        >
          <span className="inline-flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Đợt thi này vẫn còn <strong>{sessionUnallocatedCount} thí sinh chưa được xếp phòng</strong>{' '}
              — trạng thái đợt thi sẽ tiếp tục mở cho đến khi xếp phòng bổ sung hoặc gỡ khỏi danh
              sách chờ.
            </span>
          </span>
          {(overview?.sessionId ?? shift?.sessionId) ? (
            <Link
              to={`/examination-officer/exams/${encodeURIComponent(overview?.sessionId ?? shift?.sessionId ?? '')}?step=4`}
              className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
            >
              Về phân bổ đợt thi →
            </Link>
          ) : null}
        </div>
      ) : null}

      {pendingKioskSyncTickets > 0 ? (
        <div
          role="status"
          className={cn(
            eoUi.focusWarn,
            'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
          )}
        >
          <span className="inline-flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Có <strong>{pendingKioskSyncTickets} thí sinh</strong> trong ca này đang còn bài thi
              chờ đồng bộ từ Kiosk
              {pendingKioskSyncAnswers > 0 ? ` (${pendingKioskSyncAnswers} câu chờ tải lên)` : ''}.
              Vui lòng kiểm tra màn hình Giám sát trước khi chốt và công bố điểm.
            </span>
          </span>
          <Link
            to={`/examination-officer/monitor/${encodeURIComponent(shiftId)}`}
            className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
          >
            Mở Giám sát ca →
          </Link>
        </div>
      ) : null}

      {unresolvedDlqCount > 0 ? (
        <div
          role="alert"
          className={cn(
            eoUi.focusDanger,
            'flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3 text-xs font-medium text-[#B8344B]',
          )}
        >
          <span className="inline-flex min-w-0 flex-1 items-start gap-2">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Phát hiện <strong>{unresolvedDlqCount} bài chấm gặp lỗi</strong> liên quan đến ca thi này chưa được xử lý.
              Cần xem nguyên nhân và xử lý trước khi công bố điểm.
            </span>
          </span>
          <Link
            to="/examination-officer/dlq"
            className={cn(eoUi.btnOutline, 'h-8 shrink-0 px-3 text-xs whitespace-nowrap')}
          >
            Xem bài chấm cần xử lý →
          </Link>
        </div>
      ) : null}
      {overview ? (
        <details className="group space-y-2">
          <summary
            className={cn(
              eoUi.card,
              'flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 text-[#0F2854] transition hover:bg-[#F8FBFE] [&::-webkit-details-marker]:hidden',
            )}
          >
            <span className="min-w-0">
              <span className="block text-sm font-bold">Hồ sơ tổng hợp ca thi</span>
              <span className="mt-0.5 block truncate text-xs font-medium text-[#526D8F]">
                {overview.shiftName} · {getShiftStatusMeta(overview.status).label}
              </span>
            </span>
            <span className="inline-flex shrink-0 items-center gap-2 text-xs font-semibold text-[#1C4D8D]">
              Xem chi tiết
              <ChevronDown
                className="size-4 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </span>
          </summary>
          <ShiftOverviewPanel
            overview={overview}
            defaultShowStudentTable={false}
            canReassignStaff={
              overview.summary.canReassignStaff &&
              typeof officialExamService.reassignShiftStaff === 'function'
            }
            onReassignStaff={() =>
              setReassignTarget({
                shiftId: overview.shiftId,
                shiftName: overview.shiftName,
                roomLab: overview.roomLab,
                shiftStatus: overview.status,
                courseId: overview.courseId,
                semesterId: overview.semesterId ?? undefined,
                startTime: overview.startTime,
                endTime: overview.endTime,
                proctorUserId: overview.proctorUserId,
                proctorName: overview.proctorName,
                examinerUserId: overview.examinerUserId,
                examinerName: overview.examinerName,
              })
            }
            onUnsuspendStudent={
              canUnsuspendAny
                ? (student) =>
                    setUnsuspendTarget({
                      ticketId: student.ticketId,
                      studentCode: student.studentCode,
                      fullName: student.fullName,
                      seatNumber: student.seatNumber,
                      suspensionReason: student.overrideReason,
                      canReopenForExam: disciplineOpen,
                    })
                : undefined
            }
            onSuspendStudent={
              canSuspendAny
                ? (student) =>
                    setSuspendTarget({
                      ticketId: student.ticketId,
                      studentCode: student.studentCode,
                      fullName: student.fullName,
                      seatNumber: student.seatNumber,
                      violationCount: student.violationCount,
                    })
                : undefined
            }
          />
        </details>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className={cn(eoUi.statCardStatic, 'group flex-row items-center justify-between gap-3')}>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[#3A5A80]">Hồ sơ hậu kiểm</p>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <strong className="text-2xl leading-none font-bold tracking-tight text-[#0F2854] tabular-nums">
                {evidence.length}
              </strong>
              <span className="truncate text-xs text-[#416084]">Tổng số bài trong ca</span>
            </div>
          </div>
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] text-white shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)]">
            <FileBarChart2 className="size-4" strokeWidth={2} aria-hidden="true" />
          </span>
        </article>
        <article className={cn(eoUi.statCardStatic, 'group')}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-[#3A5A80]">
                {isAlreadyPublished ? 'Điểm đã khóa' : 'Chốt điểm Giám khảo'}
              </p>
              <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <strong className="text-2xl leading-none font-bold tracking-tight text-[#0F2854] tabular-nums">
                  {lockedCount}/{evidence.length}
                </strong>
                <span className="truncate text-xs text-[#416084] tabular-nums">
                  Đã chốt điểm: {lockedCount}/{evidence.length} thí sinh
                </span>
              </div>
            </div>
            <span
              className={cn(
                'grid size-9 shrink-0 place-items-center rounded-xl',
                evidence.length > 0 && lockedCount === evidence.length
                  ? 'bg-[#e8f8f1] text-[#14765e]'
                  : 'bg-[#E7F3FB] text-[#1C4D8D]',
              )}
            >
              <LockKeyhole className="size-4" strokeWidth={2} aria-hidden="true" />
            </span>
          </div>
          {!isAlreadyPublished ? (
            <div className="mt-2 w-full overflow-hidden rounded-full progress-track">
              <div
                className="h-full rounded-full progress-fill transition-[width] duration-300"
                style={{
                  width: `${evidence.length > 0 ? Math.min(100, Math.round((lockedCount / evidence.length) * 100)) : 0}%`,
                }}
              />
            </div>
          ) : null}
        </article>
        <article
          className={cn(
            eoUi.statCardStatic,
            'group flex-row items-center justify-between gap-3',
            hasPendingAttention && eoUi.focusWarn,
          )}
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[#3A5A80]">{attentionLabel}</p>
            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <strong
                className={cn(
                  'text-2xl leading-none font-bold tracking-tight tabular-nums',
                  attentionNumberClass,
                )}
              >
                {attentionCount}
              </strong>
              <span className="truncate text-xs text-[#416084]">
                {attentionDescription}
              </span>
            </div>
          </div>
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-xl text-white',
              attentionIconClass,
            )}
          >
            {hasPendingAttention ? (
              <AlertTriangle className="size-4" strokeWidth={2} aria-hidden="true" />
            ) : (
              <ShieldCheck className="size-4" strokeWidth={2} aria-hidden="true" />
            )}
          </span>
        </article>
        <article
          className={cn(
            eoUi.statCardStatic,
            'group flex-row items-center justify-between gap-3',
            isAlreadyPublished && eoUi.focusSuccess,
          )}
        >
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[#3A5A80]">Trạng thái</p>
            <strong
              className={cn(
                'mt-1.5 inline-flex items-center gap-1.5 text-sm font-bold tracking-tight',
                isAlreadyPublished ? 'text-emerald-700' : 'text-[#0F2854]',
              )}
            >
              <span
                className={cn(
                  'size-2 shrink-0 rounded-full',
                  isAlreadyPublished ? 'bg-emerald-600' : 'bg-[#1C4D8D]',
                )}
                aria-hidden="true"
              />
              {isAlreadyPublished ? 'Đã công bố' : 'Chưa công bố'}
            </strong>
            {isAlreadyPublished && publishedTimestamp ? (
              <span className="mt-0.5 block truncate text-xs text-emerald-700 tabular-nums">
                {formatViDateTime(new Date(publishedTimestamp))}
              </span>
            ) : (
              <p className="mt-0.5 truncate text-xs text-[#526D8F]">Đang chờ khóa bảng điểm</p>
            )}
          </div>
          <span
            className={cn(
              'grid size-9 shrink-0 place-items-center rounded-xl text-white',
              isAlreadyPublished
                ? 'bg-[linear-gradient(135deg,#059669_0%,#10B981_100%)] shadow-[0_6px_14px_-4px_rgba(5,150,105,0.42)]'
                : 'bg-[linear-gradient(135deg,#1C4D8D_0%,#2563EB_100%)] shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)]',
            )}
          >
            <ShieldCheck className="size-4" strokeWidth={2} aria-hidden="true" />
          </span>
        </article>
      </section>

      {!isAlreadyPublished ? (
        <section
          aria-label="Điều kiện tiên quyết trước khi công bố"
          className="grid gap-3 md:grid-cols-3"
        >
          {preflightSteps.map((step) => (
            <div
              key={step.key}
              className={cn(
                'flex items-center gap-3 rounded-xl border-[1.5px] px-3.5 py-2.5 shadow-[0_2px_6px_rgba(15,40,84,0.05)]',
                step.ready ? eoUi.focusSuccess : eoUi.focusWarn,
              )}
            >
              <span
                className={cn(
                  'grid size-7 shrink-0 place-items-center rounded-full',
                  step.ready
                    ? 'bg-emerald-100/90 text-emerald-700'
                    : 'bg-amber-100/90 text-amber-700',
                )}
                aria-hidden="true"
              >
                {step.ready ? <CheckCircle2 className="size-4" /> : <Clock className="size-4" />}
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[#0F2854]">{step.title}</p>
                <p className="mt-0.5 text-xs text-[#416084]">{step.detail}</p>
              </div>
            </div>
          ))}
        </section>
      ) : null}

      {!isAlreadyPublished && publishBlockedReasons.length > 0 ? (
        <div
          role="status"
          className={cn(
            'flex items-start gap-2.5 rounded-2xl border px-4 py-3 text-xs font-medium text-[#8A5307]',
            eoUi.focusWarn,
          )}
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">Chưa đủ điều kiện công bố điểm:</p>
            <ul className="list-disc space-y-0.5 pl-4">
              {publishBlockedReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <section className={eoUi.card}>
        <div className={cn(eoUi.cardHeader, 'flex flex-wrap items-center justify-between gap-3')}>
          <div>
            <h3 className={eoUi.cardTitle}>Bảng điểm ca thi</h3>
            <p className={eoUi.cardHint}>
              {isAlreadyPublished
                ? 'Bảng điểm đã khóa cố định sau khi công bố. Mọi điều chỉnh về sau chỉ thực hiện qua quy trình Phúc khảo.'
                : 'Sau khi công bố, bảng điểm sẽ được khóa cố định và không thể hoàn tác trực tiếp.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canMarkAbsent ? (
              <button
                type="button"
                onClick={() => setConfirmMarkAbsentOpen(true)}
                disabled={busy || loading}
                className={eoUi.btnOutline}
              >
                <UserX className="size-4" /> Chốt vắng thi (0đ) cho {unmarkedScheduledCount} thí sinh
              </button>
            ) : null}
            {isAlreadyPublished ? (
              <span className={cn(eoUi.pillSuccess, 'inline-flex items-center gap-1.5 px-3 py-2')}>
                <LockKeyhole className="size-4" aria-hidden="true" /> Đã công bố
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setPublishDialog('standard')}
                disabled={!canPublish}
                className={eoUi.btnPrimary}
              >
                <LockKeyhole className="size-4" /> Công bố điểm
              </button>
            )}
          </div>
        </div>
        {loading && evidence.length === 0 ? (
          <div className="px-5 py-10 text-center text-sm font-medium text-[#526D8F]">
            Đang tải danh sách bài chấm hậu kiểm…
          </div>
        ) : evidence.length === 0 ? (
          !error ? (
            <div className="p-6">
              <EmptyState
                compact
                icon={LockKeyhole}
                title="Chưa có dữ liệu hậu kiểm"
                description="Hiện chưa có dữ liệu chấm bài nào cho ca thi này."
              />
            </div>
          ) : null
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className={eoUi.tableHead}>
                <tr>
                  <th className="px-5 py-3">Sinh viên</th>
                  <th className="px-5 py-3">Trạng thái</th>
                  <th className="px-5 py-3">Điểm AI</th>
                  <th className="px-5 py-3">Điểm cuối</th>
                  <th className="px-5 py-3">Khóa điểm</th>
                  <th className="px-5 py-3">Kiểm tra</th>
                  <th className="px-5 py-3">Lý do nghi ngờ</th>
                  {showRowActionColumn ? <th className="px-5 py-3 text-right">Thao tác</th> : null}
                </tr>
              </thead>
              <tbody className={eoUi.tableBody}>
                {evidence.map((item) => {
                const isSuspended = isSuspendedOverrideReason(item.overrideReason)
                const isAbsent = isAbsentOverrideReason(item.overrideReason)
                const isAutoLocked = isKioskAutoLockedPendingReview(item)
                const isNoAnswers = Boolean(item.hasNoAnswers) && !isSuspended && !isAbsent && !isAutoLocked
                const ticketStatusMeta = getTicketStatusMeta(item.status)
                const progress = getSubmissionGradingProgress(item)
                const pendingPronunciationCount = getPendingPronunciationReviewCount(item)
                const displayedAiScore = item.ticketTotalAiScore ?? item.aiScore
                const displayedFinalScore = item.ticketTotalFinalScore ?? item.finalScore
                const pendingDiscipline = pendingDisciplineByTicket.get(item.ticketId) ?? null
                const overviewStudent = overviewStudentByTicket.get(item.ticketId)
                const hasPendingDiscipline = Boolean(
                  pendingDiscipline && !isSuspended && !item.isLocked,
                )
                const hasDisciplineOrSuspiciousFlag =
                  hasPendingDiscipline ||
                  Boolean(item.isSuspicious) ||
                  (overviewStudent?.violationCount ?? 0) > 0
                const isEligibleForSuspend =
                  !isSuspended &&
                  !isAbsent &&
                  canSuspendTicket(item) &&
                  canSuspendTicket(overviewStudent)
                const canUnsuspendRow = Boolean(
                  canUnsuspendAny && isSuspended && !item.isLocked,
                )
                const canSuspendRow = Boolean(
                  canSuspendAny &&
                    !item.isLocked &&
                    isEligibleForSuspend &&
                    (isAutoLocked || hasDisciplineOrSuspiciousFlag),
                )
                const noteText =
                  item.suspiciousReason ||
                  (hasPendingDiscipline
                    ? pendingDiscipline?.reason?.trim() || 'Giám thị đề nghị xem xét đình chỉ thi'
                    : isSuspended
                      ? formatSuspensionReason(item.overrideReason)
                      : isAbsent
                        ? formatAbsentReason(item.overrideReason)
                        : isNoAnswers
                          ? 'Đã vào thi nhưng không trả lời câu hỏi nào (0.00đ)'
                          : pendingPronunciationCount > 0
                            ? `Còn ${pendingPronunciationCount} câu đọc từ chờ Giảng viên duyệt phát âm`
                            : '')
                return (
                  <tr
                    key={`${item.ticketId}-${item.questionId ?? 'summary'}`}
                    className={eoUi.tableRow}
                  >
                    <td className="px-5 py-3.5 font-semibold text-[#0F2854]">
                      <span>
                        {item.studentCode} · {item.fullName}
                      </span>
                      {progress && progress.total > 1 ? (
                        <span
                          className={
                            progress.graded < progress.total
                              ? 'mt-0.5 block text-[11px] font-semibold text-[#8A5307]'
                              : 'mt-0.5 block text-[11px] font-medium text-[#526D8F]'
                          }
                        >
                          {progress.graded}/{progress.total} câu đã chấm
                        </span>
                      ) : null}
                      {pendingPronunciationCount > 0 ? (
                        <span className="mt-0.5 block text-[11px] font-semibold text-[#8A5307]">
                          Chờ GV duyệt phát âm ({pendingPronunciationCount} câu)
                        </span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      {isAutoLocked ? (
                        <span className={eoUi.pillDanger}>Kiosk tự khóa</span>
                      ) : isSuspended ? (
                        <span className={eoUi.pillDanger}>Đình chỉ (0.00đ)</span>
                      ) : isAbsent ? (
                        <span className={eoUi.pillNeutral}>Vắng thi (0.00đ)</span>
                      ) : isNoAnswers ? (
                        <span className={eoUi.pillWarning}>Không làm câu nào (0.00đ)</span>
                      ) : item.isLocked && item.status.trim().toUpperCase() === 'LOCKED' ? (
                        <span className={eoUi.pillSuccess}>Đã chốt điểm</span>
                      ) : (
                        <span className={ticketStatusMeta.chipClass}>{ticketStatusMeta.label}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-medium text-[#314C70] tabular-nums">
                      {formatScoreCell(displayedAiScore)}
                    </td>
                    <td className="px-5 py-3.5 font-mono font-semibold text-[#0F2854] tabular-nums">
                      {formatScoreCell(displayedFinalScore)}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      {item.isLocked ? (
                        <span className={eoUi.pillSuccess}>Đã khóa</span>
                      ) : (
                        <span className={eoUi.pillBrand}>Chưa khóa</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 whitespace-nowrap">
                      {isSuspended ? (
                        <span className={eoUi.pillDanger}>Đình chỉ</span>
                      ) : isAbsent ? (
                        <span className={eoUi.pillNeutral}>Vắng thi</span>
                      ) : hasPendingDiscipline ? (
                        <span className={eoUi.pillDanger}>Đề nghị đình chỉ</span>
                      ) : isNoAnswers ? (
                        <span className={eoUi.pillWarning}>Không làm bài</span>
                      ) : item.isSuspicious ? (
                        <span className={eoUi.pillDanger}>Nghi ngờ</span>
                      ) : pendingPronunciationCount > 0 ? (
                        <span className={eoUi.pillWarning}>Chờ duyệt phát âm</span>
                      ) : (
                        <span className={eoUi.pillSuccess}>Bình thường</span>
                      )}
                    </td>
                    <td className="max-w-[260px] px-5 py-3.5 align-top text-xs text-[#314C70]">
                      <ExpandableReasonText text={noteText} />
                    </td>
                    {showRowActionColumn ? (
                      <td className="px-5 py-3.5 text-right whitespace-nowrap">
                        {canUnsuspendRow ? (
                          <button
                            type="button"
                            onClick={() =>
                              setUnsuspendTarget({
                                ticketId: item.ticketId,
                                studentCode: item.studentCode,
                                fullName: item.fullName,
                                seatNumber: item.seatNumber,
                                suspensionReason: item.overrideReason,
                                canReopenForExam: disciplineOpen,
                              })
                            }
                            className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                          >
                            <RotateCcw className="size-3.5" /> Gỡ đình chỉ
                          </button>
                        ) : canSuspendRow || hasPendingDiscipline ? (
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {hasPendingDiscipline && pendingDiscipline ? (
                              <button
                                type="button"
                                onClick={() => setDisciplineReviewTarget(pendingDiscipline)}
                                className={cn(eoUi.btnOutline, 'h-8 px-3 text-xs')}
                              >
                                Xem xét kỷ luật
                              </button>
                            ) : null}
                            {canSuspendRow ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setSuspendTarget({
                                    ticketId: item.ticketId,
                                    studentCode: item.studentCode,
                                    fullName: item.fullName,
                                    seatNumber: item.seatNumber,
                                    violationCount: overviewStudent?.violationCount,
                                  })
                                }
                                className={cn(eoUi.btnDangerSoft, 'h-8 px-3 text-xs')}
                              >
                                <Ban className="size-3.5" /> Đình chỉ thi
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <span className="text-xs text-[#7290B0]">—</span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                )
              })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {publishDialog ? (
        <ConfirmDialog
          key={publishDialog}
          variant="calm"
          tone="danger"
          eyebrow="KHÓA ĐIỂM CHÍNH THỨC · KHÔNG THỂ HOÀN TÁC"
          title={publishDialog === 'early' ? 'Xác nhận công bố điểm sớm?' : 'Xác nhận công bố điểm toàn ca thi?'}
          message={publishDialog === 'early'
            ? `Đợt thi vẫn còn ca hoặc phòng chưa kết thúc. Bạn có muốn công bố và khóa điểm riêng cho ${shift ? formatRoomLabLabel(shift.roomLab) + ' · ' + shift.shiftName : 'phòng này'} không? Sau khi công bố, chỉ có thể điều chỉnh điểm qua phúc khảo.`
            : `Hệ thống sẽ công bố điểm cho ${evidence.length} bài thi và khóa bảng điểm cố định. Mọi điều chỉnh về sau chỉ được thực hiện qua quy trình Phúc khảo.`}
          confirmLabel={publishDialog === 'early' ? 'Xác nhận công bố sớm' : 'Xác nhận công bố điểm'}
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void executePublish()}
          onCancel={() => !busy && setPublishDialog(null)}
        />
      ) : null}

      {confirmMarkAbsentOpen ? (
        <ConfirmDialog
          variant="calm"
          tone="warning"
          icon={UserX}
          eyebrow="CHỐT VẮNG THI (0.00Đ)"
          title={`Chốt vắng thi (0đ) cho ${unmarkedScheduledCount} thí sinh?`}
          message={`Hệ thống sẽ ghi nhận 0.00 điểm vắng thi cho ${unmarkedScheduledCount} thí sinh chưa vào phòng sau khi ca thi kết thúc.`}
          confirmLabel="Xác nhận chốt vắng thi"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void executeMarkAbsent()}
          onCancel={() => !busy && setConfirmMarkAbsentOpen(false)}
        />
      ) : null}

      <ReassignShiftStaffDialog
        open={Boolean(reassignTarget)}
        target={reassignTarget}
        existingShifts={allShifts}
        onClose={() => setReassignTarget(null)}
        onReassigned={() => void load()}
      />

      <UnsuspendTicketDialog
        open={Boolean(unsuspendTarget && canUnsuspendAny && (!unsuspendTarget.canReopenForExam || disciplineOpen))}
        target={unsuspendTarget}
        onClose={() => setUnsuspendTarget(null)}
        onUnsuspended={() => void load()}
      />

      <SuspendTicketDialog
        key={suspendTarget?.ticketId ?? 'suspend-closed'}
        open={Boolean(suspendTarget && canSuspendAny && canSuspendTicket(overviewStudentByTicket.get(suspendTarget.ticketId)))}
        target={suspendTarget}
        onClose={() => setSuspendTarget(null)}
        onSuspended={() => void load()}
      />

      {disciplineReviewTarget ? (
        <IncidentReview
          key={disciplineReviewTarget.id}
          row={disciplineReviewTarget}
          close={() => setDisciplineReviewTarget(null)}
          complete={() => {
            setDisciplineReviewTarget(null)
            void load()
          }}
        />
      ) : null}
    </div>
    </DialogScope>
  )
}
