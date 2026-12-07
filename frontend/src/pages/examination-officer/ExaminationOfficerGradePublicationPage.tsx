import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Download,
  FileBarChart2,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  UserX,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type {
  AuditEvidenceItem,
  ExamShift,
  PublishGradesResponse,
  ShiftOverview,
} from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { ds } from '@/design/system'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  formatAbsentReason,
  formatEoTimeRange,
  formatSuspensionReason,
  getShiftStatusMeta,
  getTicketStatusMeta,
  isAbsentOverrideReason,
  isSuspendedOverrideReason,
} from '@/components/examination-officer/eoFormatters'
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

const REVIEWED_TICKET_STATUSES = new Set(['AUDITED', 'PUBLISHED'])
const INCOMPLETE_TICKET_STATUSES = new Set(['SCHEDULED', 'IN_PROGRESS', 'SUBMITTED'])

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
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false)
  const [confirmMarkAbsentOpen, setConfirmMarkAbsentOpen] = useState(false)
  const [reassignTarget, setReassignTarget] = useState<ReassignShiftStaffTarget | null>(null)
  const [unsuspendTarget, setUnsuspendTarget] = useState<UnsuspendTicketTarget | null>(null)
  const [suspendTarget, setSuspendTarget] = useState<SuspendTicketTarget | null>(null)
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

    if (shiftsResult.status === 'fulfilled') {
      setAllShifts(shiftsResult.value)
      const matched = shiftsResult.value.find((item) => item.id === shiftId) ?? null
      setShift(matched)
      setCertificateHash(matched?.certificateHash ?? null)
    }

    if (overviewResult.status === 'fulfilled') {
      setOverview(overviewResult.value)
      if (overviewResult.value?.certificateHash) {
        setCertificateHash(overviewResult.value.certificateHash)
      }
    }

    setLoading(false)
  }, [shiftId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (prevShiftIdRef.current !== shiftId) {
        prevShiftIdRef.current = shiftId
        setPublished(null)
        setCertificateHash(null)
        setConfirmPublishOpen(false)
        setConfirmMarkAbsentOpen(false)
        setReassignTarget(null)
        setUnsuspendTarget(null)
        setSuspendTarget(null)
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
    if (actionPendingRef.current || busy || !shiftId) return
    actionPendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const result = await officialExamService.publishGrades(shiftId)
      setPublished(result)
      setConfirmPublishOpen(false)
      toast.success(result.message || 'Đã công bố điểm.')
      await load()
    } catch (publishError) {
      const message = userMessage(publishError, 'Không thể công bố điểm.')
      setError(message)
      toast.error(message)
      setConfirmPublishOpen(false)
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
      toast.error(message)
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

  const effectiveShiftStatus = (overview?.status ?? shift?.status ?? '').trim().toLowerCase()
  const effectiveEndTime = overview?.endTime ?? shift?.endTime ?? null
  const isShiftEnded = useMemo(() => {
    if (effectiveShiftStatus === 'completed' || effectiveShiftStatus === 'closed') return true
    if (effectiveShiftStatus === 'cancelled') return false
    if (!effectiveEndTime) return false
    const endMs = Date.parse(effectiveEndTime)
    return Number.isFinite(endMs) && referenceNowMs >= endMs
  }, [effectiveEndTime, effectiveShiftStatus, referenceNowMs])

  const canMarkAbsent = Boolean(
    !isAlreadyPublished &&
      unmarkedScheduledCount > 0 &&
      (isShiftEnded || overview?.summary.canMarkAbsent) &&
      typeof officialExamService.markAbsentTickets === 'function',
  )

  const canUnsuspendAny =
    !isAlreadyPublished && typeof officialExamService.unsuspendTicket === 'function'
  const canSuspendAny =
    !isAlreadyPublished && typeof proctorService.suspendTicket === 'function'
  const showRowActionColumn = canUnsuspendAny || canSuspendAny

  const publishedTimestamp =
    published?.publishedAt ?? overview?.gradesPublishedAt ?? shift?.gradesPublishedAt ?? null
  const publishBlockedReasons = useMemo(() => {
    const reasons: string[] = []
    if (effectiveShiftStatus === 'scheduled' || effectiveShiftStatus === 'cancelled') {
      reasons.push(
        effectiveShiftStatus === 'cancelled'
          ? 'Ca thi đã bị hủy nên không thể công bố điểm.'
          : 'Ca thi chưa kết thúc (trạng thái Đã lên lịch).',
      )
    } else if (effectiveShiftStatus === 'in_progress') {
      const endMs = effectiveEndTime ? Date.parse(effectiveEndTime) : Number.NaN
      if (!Number.isFinite(endMs) || referenceNowMs < endMs) {
        reasons.push('Ca thi đang diễn ra và chưa tới giờ kết thúc.')
      }
    }
    if (pendingAiGradingCount > 0) {
      reasons.push(`Còn ${pendingAiGradingCount} bài thi chưa hoàn tất chấm AI.`)
    }
    if (kioskAutoLockedPendingCount > 0) {
      reasons.push(
        `Còn ${kioskAutoLockedPendingCount} vé bị Kiosk tự khóa do vi phạm chưa được đình chỉ hoặc hậu kiểm.`,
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
    return reasons
  }, [
    effectiveEndTime,
    effectiveShiftStatus,
    evidence.length,
    kioskAutoLockedPendingCount,
    lockedCount,
    pendingAiGradingCount,
    referenceNowMs,
    unlockedCount,
    unresolvedSuspiciousCount,
  ])

  const canPublish =
    !busy &&
    !loading &&
    !isAlreadyPublished &&
    evidence.length > 0 &&
    ungradedCount === 0 &&
    unlockedCount === 0 &&
    publishBlockedReasons.length === 0

  return (
    <DialogScope name={shift?.shiftName}>
      <div className={ds.page}>
      <PageBanner
        icon={FileBarChart2}
        eyebrow="CÔNG BỐ ĐIỂM"
        title={shift ? `Hậu kiểm & khóa điểm · ${shift.shiftName}` : 'Hậu kiểm và khóa điểm'}
        description={
          shift
            ? `Phòng ${shift.roomLab} · ${formatEoTimeRange(shift.startTime, shift.endTime)} · ${getShiftStatusMeta(shift.status).label}`
            : 'Chỉ công bố sau khi hoàn tất chấm điểm và hậu kiểm. Sau khi công bố, bảng điểm sẽ được khóa cố định trên hệ thống.'
        }
      />
      <div className="flex flex-wrap gap-2">
        <Link to="/examination-officer/grades" className={ds.outlineButton}>
          <ArrowLeft className="size-4" /> Danh sách ca
        </Link>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className={ds.outlineButton}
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
          className={ds.outlineButton}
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
          className={ds.outlineButton}
        >
          <Download className="size-4" /> Xuất PDF
        </button>
      </div>
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
        >
          {error}
        </div>
      ) : null}
      {certificateHash ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#b7e4cf] bg-[#effaf6] px-4 py-3 text-xs font-semibold text-[#146c54]">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
            <span>Mã xác thực biên bản:</span>
            <code className="font-mono break-all text-[#0F2854]">{certificateHash}</code>
          </div>
          <Link
            to={`/verify/grades/${encodeURIComponent(certificateHash)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg border border-emerald-600 bg-white px-3 py-1.5 text-xs font-bold text-[#146c54] hover:bg-[#f0fdf4]"
          >
            Xác thực chứng thư QR →
          </Link>
        </div>
      ) : null}
      {overview ? (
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
                    canReopenForExam: false,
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
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <article className="rounded-2xl border border-[#9EB7D2] bg-white px-4 py-4">
          <p className="text-xs font-bold text-[#1E3A5F] uppercase">Số bài chấm</p>
          <strong className="mt-1 block text-2xl font-black text-[#0F2854]">
            {evidence.length}
          </strong>
        </article>
        <article className="rounded-2xl border border-[#9EB7D2] bg-[#F4FBFD] px-4 py-4">
          <p className="text-xs font-bold text-[#1C4D8D] uppercase">Chốt điểm Giám khảo</p>
          <strong className="mt-1 block text-lg font-black text-[#0F2854]">
            Đã chốt điểm: {lockedCount}/{evidence.length} thí sinh
          </strong>
        </article>
        <article className="rounded-2xl border border-[#f3d19a] bg-[#fff8ed] px-4 py-4">
          <p className="text-xs font-bold text-[#8a5511] uppercase">Cần lưu ý</p>
          <strong className="mt-1 block text-2xl font-black text-[#8a5511]">
            {suspiciousCount}
          </strong>
        </article>
        <article className="rounded-2xl border border-[#b7e4cf] bg-[#effaf6] px-4 py-4">
          <p className="text-xs font-bold text-[#146c54] uppercase">Trạng thái</p>
          <strong className="mt-1 block text-sm font-black text-[#146c54]">
            {isAlreadyPublished ? 'ĐÃ CÔNG BỐ' : 'CHƯA CÔNG BỐ'}
          </strong>
          {isAlreadyPublished && publishedTimestamp ? (
            <span className="mt-1 block text-[11px] font-semibold text-[#146c54]">
              {new Date(publishedTimestamp).toLocaleString('vi-VN')}
            </span>
          ) : null}
        </article>
      </section>

      {!isAlreadyPublished && publishBlockedReasons.length > 0 ? (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-[#f3d19a] bg-[#fff8ed] px-4 py-3 text-xs font-semibold text-[#8a5511]"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-bold">Chưa đủ điều kiện công bố điểm:</p>
            <ul className="list-disc pl-4">
              {publishBlockedReasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      <section className={ds.section}>
        <SectionHeader
          icon={LockKeyhole}
          title="Bảng điểm ca thi"
          hint={
            isAlreadyPublished
              ? 'Bảng điểm đã khóa cố định sau khi công bố. Mọi điều chỉnh về sau chỉ thực hiện qua quy trình Phúc khảo.'
              : 'Sau khi công bố, bảng điểm sẽ được khóa cố định và không thể hoàn tác trực tiếp.'
          }
          action={
            <div className="flex flex-wrap items-center gap-2">
              {canMarkAbsent ? (
                <button
                  type="button"
                  onClick={() => setConfirmMarkAbsentOpen(true)}
                  disabled={busy || loading}
                  className={ds.outlineButton}
                >
                  <UserX className="size-4" /> Chốt vắng thi (0đ) cho {unmarkedScheduledCount} thí
                  sinh
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => setConfirmPublishOpen(true)}
                disabled={!canPublish}
                className={ds.primaryButton}
              >
                <LockKeyhole className="size-4" />{' '}
                {isAlreadyPublished ? 'Đã công bố' : 'Công bố điểm'}
              </button>
            </div>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] text-left text-sm">
            <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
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
            <tbody className="divide-y divide-[#CBD8E6]">
              {evidence.map((item) => {
                const isSuspended = isSuspendedOverrideReason(item.overrideReason)
                const isAbsent = isAbsentOverrideReason(item.overrideReason)
                const isAutoLocked = isKioskAutoLockedPendingReview(item)
                const ticketStatusMeta = getTicketStatusMeta(item.status)
                const progress = getSubmissionGradingProgress(item)
                const displayedAiScore = item.ticketTotalAiScore ?? item.aiScore
                const displayedFinalScore = item.ticketTotalFinalScore ?? item.finalScore
                const canUnsuspendRow = Boolean(
                  canUnsuspendAny && isSuspended && !item.isLocked,
                )
                const canSuspendRow = Boolean(
                  canSuspendAny && isAutoLocked && !item.isLocked,
                )
                const noteText =
                  item.suspiciousReason ||
                  (isSuspended
                    ? formatSuspensionReason(item.overrideReason)
                    : isAbsent
                      ? formatAbsentReason(item.overrideReason)
                      : '')
                return (
                  <tr key={`${item.ticketId}-${item.questionId ?? 'summary'}`}>
                    <td className="px-5 py-3 font-semibold text-[#0F2854]">
                      <span>
                        {item.studentCode} · {item.fullName}
                      </span>
                      {progress && progress.total > 1 ? (
                        <span
                          className={
                            progress.graded < progress.total
                              ? 'mt-0.5 block text-[11px] font-semibold text-[#8a5511]'
                              : 'mt-0.5 block text-[11px] font-medium text-[#1E3A5F]'
                          }
                        >
                          {progress.graded}/{progress.total} câu đã chấm
                        </span>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      {isAutoLocked ? (
                        <span className={ds.dangerChip}>Kiosk tự khóa</span>
                      ) : isSuspended ? (
                        <span className={ds.dangerChip}>Đình chỉ (0.00đ)</span>
                      ) : isAbsent ? (
                        <span className={ds.mutedChip}>Vắng thi (0.00đ)</span>
                      ) : item.isLocked && item.status.trim().toUpperCase() === 'LOCKED' ? (
                        <span className={ds.successChip}>Đã chốt điểm</span>
                      ) : (
                        <span className={ticketStatusMeta.chipClass}>{ticketStatusMeta.label}</span>
                      )}
                    </td>
                    <td className="px-5 py-3 font-mono font-medium text-[#1E3A5F] tabular-nums">
                      {formatScoreCell(displayedAiScore)}
                    </td>
                    <td className="px-5 py-3 font-mono font-semibold text-[#0F2854] tabular-nums">
                      {formatScoreCell(displayedFinalScore)}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      {item.isLocked ? (
                        <span className={ds.successChip}>Đã khóa</span>
                      ) : (
                        <span className={ds.infoChip}>Chưa khóa</span>
                      )}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      {isSuspended ? (
                        <span className={ds.dangerChip}>Đình chỉ</span>
                      ) : isAbsent ? (
                        <span className={ds.mutedChip}>Vắng thi</span>
                      ) : item.isSuspicious ? (
                        <span className={ds.dangerChip}>Nghi ngờ</span>
                      ) : (
                        <span className={ds.successChip}>Bình thường</span>
                      )}
                    </td>
                    <td
                      className="max-w-[260px] truncate px-5 py-3 text-xs font-medium text-[#1E3A5F]"
                      title={noteText || undefined}
                    >
                      {noteText || '—'}
                    </td>
                    {showRowActionColumn ? (
                      <td className="px-5 py-3 text-right whitespace-nowrap">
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
                                canReopenForExam: false,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#1C4D8D] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB]"
                          >
                            <RotateCcw className="size-3.5" /> Gỡ đình chỉ
                          </button>
                        ) : canSuspendRow ? (
                          <button
                            type="button"
                            onClick={() =>
                              setSuspendTarget({
                                ticketId: item.ticketId,
                                studentCode: item.studentCode,
                                fullName: item.fullName,
                                seatNumber: item.seatNumber,
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#f3c2c8] bg-[#fff4f5] px-2.5 py-1 text-xs font-bold text-[#a43d4b] transition hover:bg-[#fdecec]"
                          >
                            <Ban className="size-3.5" /> Đình chỉ thi
                          </button>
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
        {!loading && evidence.length === 0 ? (
          <div className="p-5">
            <EmptyState
              compact
              icon={LockKeyhole}
              title="Chưa có dữ liệu hậu kiểm"
              description="Hiện chưa có dữ liệu chấm bài nào cho ca thi này."
            />
          </div>
        ) : null}
      </section>

      {confirmPublishOpen ? (
        <ConfirmDialog
          variant="calm"
          tone="danger"
          eyebrow="KHÓA ĐIỂM CHÍNH THỨC · KHÔNG THỂ HOÀN TÁC"
          title="Xác nhận công bố điểm toàn ca thi?"
          message={`Hệ thống sẽ công bố điểm cho ${evidence.length} bài thi và khóa bảng điểm cố định. Mọi điều chỉnh về sau chỉ được thực hiện qua quy trình Phúc khảo.`}
          confirmLabel="Xác nhận công bố điểm"
          cancelLabel="Hủy"
          pending={busy}
          onConfirm={() => void executePublish()}
          onCancel={() => !busy && setConfirmPublishOpen(false)}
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
        open={Boolean(unsuspendTarget)}
        target={unsuspendTarget}
        onClose={() => setUnsuspendTarget(null)}
        onUnsuspended={() => void load()}
      />

      <SuspendTicketDialog
        key={suspendTarget?.ticketId ?? 'suspend-closed'}
        open={Boolean(suspendTarget)}
        target={suspendTarget}
        onClose={() => setSuspendTarget(null)}
        onSuspended={() => void load()}
      />
    </div>
    </DialogScope>
  )
}
