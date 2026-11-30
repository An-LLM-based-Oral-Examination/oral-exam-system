import { DialogScope } from '@/design/DialogContext'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Download,
  FileBarChart2,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { officialExamService } from '@/services/officialExam.service'
import type {
  AuditEvidenceItem,
  ExamShift,
  PublishGradesResponse,
} from '@/types/officialExam.types'
import { PageBanner, SectionHeader } from '@/design/ui'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { ds } from '@/design/system'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { userMessage } from '@/lib/userMessage'
import {
  formatEoTimeRange,
  getShiftStatusMeta,
} from '@/components/examination-officer/eoFormatters'

const REVIEWED_TICKET_STATUSES = new Set(['AUDITED', 'PUBLISHED'])
const INCOMPLETE_TICKET_STATUSES = new Set(['SCHEDULED', 'IN_PROGRESS', 'SUBMITTED'])

export function ExaminationOfficerGradePublicationPage() {
  const { shiftId = '' } = useParams<{ shiftId: string }>()
  const [shift, setShift] = useState<ExamShift | null>(null)
  const [evidence, setEvidence] = useState<AuditEvidenceItem[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [published, setPublished] = useState<PublishGradesResponse | null>(null)
  const [confirmPublishOpen, setConfirmPublishOpen] = useState(false)
  const [certificateHash, setCertificateHash] = useState<string | null>(null)
  const [referenceNowMs, setReferenceNowMs] = useState(() => Date.now())
  const loadEpochRef = useRef(0)
  const prevShiftIdRef = useRef(shiftId)

  const load = useCallback(async () => {
    const epoch = ++loadEpochRef.current
    if (!shiftId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    const [evidenceResult, shiftsResult] = await Promise.allSettled([
      officialExamService.getAuditEvidence(shiftId),
      typeof officialExamService.getShifts === 'function'
        ? officialExamService.getShifts()
        : Promise.resolve([] as ExamShift[]),
    ])
    if (epoch !== loadEpochRef.current) return

    setReferenceNowMs(Date.now())

    if (evidenceResult.status === 'fulfilled') {
      setEvidence(evidenceResult.value)
    } else {
      setError(userMessage(evidenceResult.reason, 'Không tải được dữ liệu hậu kiểm.'))
    }

    if (shiftsResult.status === 'fulfilled') {
      const matched = shiftsResult.value.find((item) => item.id === shiftId) ?? null
      setShift(matched)
      setCertificateHash(matched?.certificateHash ?? null)
    }

    setLoading(false)
  }, [shiftId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (prevShiftIdRef.current !== shiftId) {
        prevShiftIdRef.current = shiftId
        setPublished(null)
        setCertificateHash(null)
        setShift(null)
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
    if (busy || !shiftId) return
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
      setBusy(false)
    }
  }

  const download = async (kind: 'excel' | 'pdf') => {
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

  const ungradedCount = useMemo(
    () =>
      evidence.filter(
        (item) =>
          INCOMPLETE_TICKET_STATUSES.has(item.status.toUpperCase()) ||
          (item.aiScore === null && item.finalScore === null),
      ).length,
    [evidence],
  )

  const isAlreadyPublished = useMemo(() => {
    if (published) return true
    if (shift?.isGradesPublished || Boolean(shift?.gradesPublishedAt)) return true
    if (evidence.length === 0) return false
    return evidence.some((item) => item.status.toUpperCase() === 'PUBLISHED')
  }, [evidence, published, shift])

  const publishedTimestamp = published?.publishedAt ?? shift?.gradesPublishedAt ?? null
  const publishBlockedReasons = useMemo(() => {
    const reasons: string[] = []
    const shiftStatus = shift?.status?.trim().toLowerCase()
    if (shiftStatus === 'scheduled' || shiftStatus === 'cancelled') {
      reasons.push(
        shiftStatus === 'cancelled'
          ? 'Ca thi đã bị hủy nên không thể công bố điểm.'
          : 'Ca thi chưa kết thúc (trạng thái Đã lên lịch).',
      )
    } else if (shiftStatus === 'in_progress') {
      const endMs = shift?.endTime ? Date.parse(shift.endTime) : Number.NaN
      if (!Number.isFinite(endMs) || referenceNowMs < endMs) {
        reasons.push('Ca thi đang diễn ra và chưa tới giờ kết thúc.')
      }
    }
    if (ungradedCount > 0) {
      reasons.push(`Còn ${ungradedCount} bài thi chưa hoàn tất chấm AI.`)
    }
    if (unresolvedSuspiciousCount > 0) {
      reasons.push(`Còn ${unresolvedSuspiciousCount} bài nghi ngờ chưa được Giám khảo hậu kiểm.`)
    }
    return reasons
  }, [referenceNowMs, shift, ungradedCount, unresolvedSuspiciousCount])

  const canPublish =
    !busy &&
    !loading &&
    !isAlreadyPublished &&
    evidence.length > 0 &&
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
          disabled={busy}
          className={ds.outlineButton}
        >
          <Download className="size-4" /> Xuất Excel
        </button>
        <button
          type="button"
          onClick={() => void download('pdf')}
          disabled={busy}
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
            rel="noreferrer"
            className="rounded-lg border border-emerald-600 bg-white px-3 py-1.5 text-xs font-bold text-[#146c54] hover:bg-[#f0fdf4]"
          >
            Xác thực chứng thư QR →
          </Link>
        </div>
      ) : null}
      <section className="grid gap-3 sm:grid-cols-3">
        <article className="rounded-2xl border border-[#9EB7D2] bg-white px-4 py-4">
          <p className="text-xs font-bold text-[#1E3A5F] uppercase">Số bài chấm</p>
          <strong className="mt-1 block text-2xl font-black text-[#0F2854]">
            {evidence.length}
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
            <button
              type="button"
              onClick={() => setConfirmPublishOpen(true)}
              disabled={!canPublish}
              className={ds.primaryButton}
            >
              <LockKeyhole className="size-4" />{' '}
              {isAlreadyPublished ? 'Đã công bố' : 'Công bố điểm'}
            </button>
          }
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="bg-[#F4FBFD] text-xs font-bold text-[#1E3A5F] uppercase">
              <tr>
                <th className="px-5 py-3">Sinh viên</th>
                <th className="px-5 py-3">Điểm AI</th>
                <th className="px-5 py-3">Điểm cuối</th>
                <th className="px-5 py-3">Khóa điểm</th>
                <th className="px-5 py-3">Kiểm tra</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#CBD8E6]">
              {evidence.map((item) => (
                <tr key={`${item.ticketId}-${item.questionId ?? 'summary'}`}>
                  <td className="px-5 py-3 font-semibold text-[#0F2854]">
                    {item.studentCode} · {item.fullName}
                  </td>
                  <td className="px-5 py-3 font-medium text-[#1E3A5F]">{item.aiScore ?? '—'}</td>
                  <td className="px-5 py-3 font-semibold text-[#0F2854]">
                    {item.finalScore ?? '—'}
                  </td>
                  <td className="px-5 py-3">
                    {item.isLocked ? (
                      <span className={ds.successChip}>Đã khóa</span>
                    ) : (
                      <span className={ds.infoChip}>Chưa khóa</span>
                    )}
                  </td>
                  <td className="px-5 py-3">
                    {item.isSuspicious ? (
                      <span className={ds.dangerChip}>Nghi ngờ</span>
                    ) : (
                      <span className={ds.successChip}>Bình thường</span>
                    )}
                  </td>
                </tr>
              ))}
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
    </div>
    </DialogScope>
  )
}
