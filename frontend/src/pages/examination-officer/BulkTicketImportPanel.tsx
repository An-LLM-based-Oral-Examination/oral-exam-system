import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileUp,
  LoaderCircle,
  TicketCheck,
  UploadCloud,
  XCircle,
} from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import { proctorService } from '@/services/proctor.service'
import type {
  BulkExamTicketImportIssue,
  BulkExamTicketImportPreview,
  BulkExamTicketImportCommitResult,
  ExamShift,
  ExamTicket,
} from '@/types/officialExam.types'
import type { ShiftAttendanceMonitor } from '@/types/proctor.types'
import { SectionHeader } from '@/design/ui'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { extractProblemErrorCode, userMessage } from '@/lib/userMessage'
import { DEFAULT_SHIFT_CAPACITY } from '@/lib/shiftCapacity'
import { toast } from '@/components/common/toastStore'
import { getTicketStatusMeta } from '@/components/examination-officer/eoFormatters'

const MAX_FILE_SIZE = 1_048_576
const ACCEPTED_EXTENSIONS = ['.csv', '.xlsx']

interface BulkTicketImportPanelProps {
  shiftId: string
  shift?: ExamShift | null
  availableHandedOverSetCount?: number | null
  embedded?: boolean
  onBusyChange?: (busy: boolean) => void
  onCompleted?: (result: BulkExamTicketImportCommitResult) => void
  onRefreshShift?: () => void | Promise<void>
}

function issueMessage(issue: BulkExamTicketImportIssue) {
  return issue.sourceRow ? `Dòng ${issue.sourceRow}: ${issue.message}` : issue.message
}

function isConflict(error: unknown) {
  if (typeof error !== 'object' || error === null) return false
  if ('status' in error && error.status === 409) return true
  if (
    'response' in error &&
    typeof error.response === 'object' &&
    error.response !== null &&
    'status' in error.response
  ) {
    return error.response.status === 409
  }
  return false
}

function conflictMessage(error: unknown) {
  const message = userMessage(
    error,
    'Dữ liệu ca thi đã thay đổi. Hãy kiểm tra lại tệp trước khi xác nhận phát vé.',
  )
  const code = extractProblemErrorCode(error)
  if (code) {
    return `${message} (${code}) · Vui lòng kiểm tra lại tệp danh sách.`
  }
  return `${message} · Vui lòng kiểm tra lại tệp danh sách.`
}

function triggerDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.click()
  URL.revokeObjectURL(url)
}

export function BulkTicketImportPanel({
  shiftId,
  shift = null,
  availableHandedOverSetCount = null,
  embedded = false,
  onBusyChange,
  onCompleted,
  onRefreshShift,
}: BulkTicketImportPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const previousShiftIdRef = useRef(shiftId)
  const previewPendingRef = useRef(false)
  const commitPendingRef = useRef(false)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<BulkExamTicketImportPreview | null>(null)
  const [attendance, setAttendance] = useState<ShiftAttendanceMonitor | null>(null)
  const [lastCommittedTickets, setLastCommittedTickets] = useState<ExamTicket[]>([])
  const [downloadingFormat, setDownloadingFormat] = useState<'csv' | 'xlsx' | null>(null)
  const [isPreviewing, setIsPreviewing] = useState(false)
  const [isCommitting, setIsCommitting] = useState(false)
  const [isRefreshingRoster, setIsRefreshingRoster] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [successMessage, setSuccessMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (previousShiftIdRef.current === shiftId) return
    previousShiftIdRef.current = shiftId
    previewPendingRef.current = false
    commitPendingRef.current = false
    setSelectedFile(null)
    setPreview(null)
    setAttendance(null)
    setLastCommittedTickets([])
    setShowConfirm(false)
    setSuccessMessage('')
    setError('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [shiftId])

  const setBusyState = (busy: boolean) => {
    onBusyChange?.(busy)
  }

  const selectFile = (file: File | undefined) => {
    if (!file || previewPendingRef.current || commitPendingRef.current || isPreviewing || isCommitting) {
      return
    }
    const extension = file.name.slice(file.name.lastIndexOf('.')).toLowerCase()
    if (!ACCEPTED_EXTENSIONS.includes(extension)) {
      setSelectedFile(null)
      setPreview(null)
      setAttendance(null)
      setShowConfirm(false)
      setSuccessMessage('')
      setError('Chỉ hỗ trợ tệp .csv hoặc .xlsx.')
      return
    }
    if (file.size > MAX_FILE_SIZE) {
      setSelectedFile(null)
      setPreview(null)
      setAttendance(null)
      setShowConfirm(false)
      setSuccessMessage('')
      setError('Dung lượng file không được vượt quá 1 MB.')
      return
    }
    setSelectedFile(file)
    setPreview(null)
    setAttendance(null)
    setShowConfirm(false)
    setSuccessMessage('')
    setError('')
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    if (previewPendingRef.current || commitPendingRef.current || isPreviewing || isCommitting) return
    selectFile(event.dataTransfer.files?.[0])
  }

  const previewFile = async () => {
    if (
      !selectedFile ||
      !shiftId ||
      previewPendingRef.current ||
      commitPendingRef.current ||
      isPreviewing ||
      isCommitting
    ) {
      return
    }
    const targetShiftId = shiftId
    previewPendingRef.current = true
    setIsPreviewing(true)
    setBusyState(true)
    setShowConfirm(false)
    setError('')
    try {
      const nextPreview = await officialExamService.previewTicketRosterImport(
        targetShiftId,
        selectedFile,
      )
      if (previousShiftIdRef.current !== targetShiftId) return
      setPreview(nextPreview)
    } catch (previewError) {
      if (previousShiftIdRef.current !== targetShiftId) return
      setPreview(null)
      setError(userMessage(previewError, 'Không thể kiểm tra tệp danh sách thí sinh.'))
    } finally {
      previewPendingRef.current = false
      if (previousShiftIdRef.current === targetShiftId) {
        setIsPreviewing(false)
        setBusyState(false)
      }
    }
  }

  const commitImport = async () => {
    if (
      !selectedFile ||
      !canCommit ||
      !shiftId ||
      previewPendingRef.current ||
      commitPendingRef.current ||
      isPreviewing ||
      isCommitting
    ) {
      return
    }
    const targetShiftId = shiftId
    commitPendingRef.current = true
    setIsCommitting(true)
    setBusyState(true)
    setError('')
    try {
      const result = await officialExamService.commitTicketRosterImport(
        targetShiftId,
        selectedFile,
      )
      if (previousShiftIdRef.current !== targetShiftId) return
      setLastCommittedTickets(result.tickets)
      setIsRefreshingRoster(true)
      try {
        const [refreshedAttendance] = await Promise.all([
          proctorService.getShiftAttendance(targetShiftId),
          Promise.resolve(onRefreshShift?.()),
        ])
        if (previousShiftIdRef.current !== targetShiftId) return
        setAttendance(refreshedAttendance)
      } catch {
        if (previousShiftIdRef.current !== targetShiftId) return
        toast.warning('Đã phát vé thành công nhưng chưa tải lại được danh sách ghế của ca thi.')
      } finally {
        if (previousShiftIdRef.current === targetShiftId) {
          setIsRefreshingRoster(false)
        }
      }
      if (previousShiftIdRef.current !== targetShiftId) return
      onCompleted?.(result)
      setShowConfirm(false)
      setSelectedFile(null)
      setPreview(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      setSuccessMessage(`Đã phát ${result.createdTicketCount} vé thi và phân bộ đề thành công.`)
    } catch (commitError) {
      if (previousShiftIdRef.current !== targetShiftId) return
      setShowConfirm(false)
      if (isConflict(commitError)) {
        setPreview(null)
        setError(conflictMessage(commitError))
        void Promise.resolve(onRefreshShift?.()).catch(() => {})
      } else {
        setError(userMessage(commitError, 'Không thể xác nhận phát vé hàng loạt.'))
      }
    } finally {
      commitPendingRef.current = false
      if (previousShiftIdRef.current === targetShiftId) {
        setIsCommitting(false)
        setBusyState(false)
      }
    }
  }

  const downloadTemplate = async (format: 'csv' | 'xlsx') => {
    if (downloadingFormat || isCommitting) return
    setDownloadingFormat(format)
    try {
      const file = await officialExamService.downloadTicketRosterTemplate(format)
      triggerDownload(file.blob, file.fileName)
    } catch (downloadError) {
      const message = userMessage(downloadError, 'Không tải được tệp mẫu danh sách.')
      setError(message)
    } finally {
      setDownloadingFormat(null)
    }
  }

  const effectiveMaxSeats =
    preview?.maxSeats ?? shift?.maxSeats ?? attendance?.totalSeats ?? DEFAULT_SHIFT_CAPACITY
  const effectiveExistingTickets =
    preview?.existingTicketCount ??
    attendance?.assignedTicketsCount ??
    shift?.assignedTicketsCount ??
    0
  const effectiveRemainingSeats =
    preview?.remainingSeats ??
    shift?.remainingSeats ??
    Math.max(0, effectiveMaxSeats - effectiveExistingTickets)
  const effectiveAvailableSets =
    preview?.availableHandedOverSetCount ?? availableHandedOverSetCount ?? 0
  const reservedSetCodes = useMemo(() => {
    if (!preview) return []
    if (Array.isArray(preview.reservedExamSetCodes) && preview.reservedExamSetCodes.length > 0) {
      return preview.reservedExamSetCodes
    }
    return preview.rows
      .map((row) => row.setCode)
      .filter((code): code is string => typeof code === 'string' && code.trim().length > 0)
  }, [preview])

  const committedTicketBySeat = useMemo(() => {
    const map = new Map<number, ExamTicket>()
    for (const ticket of lastCommittedTickets) {
      map.set(ticket.seatNumber, ticket)
    }
    return map
  }, [lastCommittedTickets])

  const dedupedGlobalErrors = useMemo(() => {
    if (!preview) return []
    const rowIssueMessages = new Set<string>()
    for (const row of preview.rows) {
      const messages =
        row.issues && row.issues.length > 0
          ? row.issues
          : (row.errors ?? []).map((issue) => issue.message)
      for (const msg of messages) {
        const normalized = msg.trim().toLowerCase()
        if (normalized) rowIssueMessages.add(normalized)
      }
    }
    const seenGlobal = new Set<string>()
    return preview.globalErrors.filter((issue) => {
      if (issue.sourceRow !== null && issue.sourceRow !== undefined) return false
      const normalized = issue.message.trim().toLowerCase()
      if (!normalized || rowIssueMessages.has(normalized) || seenGlobal.has(normalized)) {
        return false
      }
      seenGlobal.add(normalized)
      return true
    })
  }, [preview])

  const hasAnyError = preview
    ? preview.errorRowCount > 0 ||
      preview.globalErrors.length > 0 ||
      preview.rows.some(
        (row) =>
          !row.isValid ||
          (row.errors && row.errors.length > 0) ||
          (row.issues && row.issues.length > 0),
      )
    : true

  const canCommit = Boolean(
    preview &&
      preview.canCommit &&
      !hasAnyError &&
      selectedFile &&
      !isPreviewing &&
      !isCommitting,
  )
  const sectionClassName = embedded ? 'overflow-hidden rounded-2xl border-[1.5px] border-[#6392C4] bg-white shadow-[0_2px_8px_rgba(15,40,84,0.08)]' : ds.section

  return (
    <div className={embedded ? 'grid gap-4' : ds.page}>
      {error ? (
        <div
          role="alert"
          className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#a43d4b]"
        >
          {error}
        </div>
      ) : null}

      {successMessage ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-xl border border-[#b7e4cf] bg-[#e8f8f1] px-4 py-3 text-sm font-semibold text-[#14765e]"
        >
          <CheckCircle2 className="mt-0.5 size-5 shrink-0" />
          <span>{successMessage}</span>
        </div>
      ) : null}

      <section className={sectionClassName}>
        <SectionHeader
          icon={FileUp}
          title="1. Chọn tệp danh sách thí sinh"
          hint="Tệp chỉ được xử lý trực tiếp trong phiên làm việc hiện tại để bảo mật dữ liệu."
          action={
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void downloadTemplate('csv')}
                disabled={downloadingFormat !== null || isCommitting}
                className={ds.outlineButton}
              >
                {downloadingFormat === 'csv' ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <Download className="size-4" />
                )}{' '}
                Tải mẫu CSV
              </button>
              <button
                type="button"
                onClick={() => void downloadTemplate('xlsx')}
                disabled={downloadingFormat !== null || isCommitting}
                className={ds.outlineButton}
              >
                {downloadingFormat === 'xlsx' ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <FileSpreadsheet className="size-4" />
                )}{' '}
                Tải mẫu Excel
              </button>
            </div>
          }
        />
        <div className="grid gap-4 p-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border-[1.5px] border-[#729FCD] bg-[#E6F1FC] px-4 py-3 text-xs font-bold text-[#0F2854]">
            <span>Sức chứa ca thi: {effectiveMaxSeats}</span>
            <span>Ghế hợp lệ: 1–{effectiveMaxSeats}</span>
            <span className="font-semibold text-[#1E3A5F]">
              Số vé đã phát: {effectiveExistingTickets}
            </span>
            <span className="font-semibold text-[#1E3A5F]">
              Số chỗ còn lại: {effectiveRemainingSeats}
            </span>
          </div>
          <div
            className={cn(
              'rounded-xl border-[1.5px] border-dashed border-[#5E8EC2] bg-[#EDF5FD] p-6 text-center',
              (isPreviewing || isCommitting) && 'pointer-events-none opacity-60',
            )}
            onDragOver={(event) => event.preventDefault()}
            onDrop={handleDrop}
          >
            <input
              ref={fileInputRef}
              id={embedded ? 'embedded-exam-roster-file' : 'exam-roster-file'}
              aria-label="Chọn tệp danh sách thí sinh"
              type="file"
              accept=".csv,.xlsx"
              disabled={isPreviewing || isCommitting}
              className="sr-only"
              onChange={(event) => selectFile(event.target.files?.[0])}
            />
            <label
              htmlFor={embedded ? 'embedded-exam-roster-file' : 'exam-roster-file'}
              className="mx-auto flex max-w-md cursor-pointer flex-col items-center gap-2 text-[#1C4D8D]"
            >
              <UploadCloud className="size-9" aria-hidden="true" />
              <strong>Kéo thả hoặc chọn tệp danh sách thí sinh</strong>
              <span className="text-xs font-medium text-[#1E3A5F]">
                Các cột theo mẫu: MSSV, Số ghế, Địa chỉ mạng (không bắt buộc) · CSV hoặc Excel tối
                đa 1 MB
              </span>
            </label>
          </div>
          {selectedFile ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border-[1.5px] border-[#729FCD] bg-[#E6F1FC] px-4 py-3">
              <div>
                <strong className="block text-sm text-[#0F2854]">{selectedFile.name}</strong>
                <span className="text-xs font-medium text-[#1E3A5F]">
                  {Math.ceil(selectedFile.size / 1024)} KB
                </span>
              </div>
              <button
                type="button"
                onClick={previewFile}
                disabled={isPreviewing || isCommitting}
                className={ds.primaryButton}
              >
                <ClipboardCheck className="size-4" />{' '}
                {isPreviewing ? 'Đang kiểm tra…' : 'Kiểm tra danh sách'}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {preview ? (
        <section className={sectionClassName}>
          <SectionHeader
            icon={ClipboardCheck}
            title="2. Kiểm tra trước khi phát vé"
            badge={`${preview.validRowCount}/${preview.totalRowCount} hợp lệ`}
            hint="Họ tên thí sinh và bộ đề dự kiến được hệ thống tự động đối chiếu."
          />
          <div className="grid gap-3 p-5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              ['Sức chứa ca thi', effectiveMaxSeats],
              ['Số vé đã tồn tại', effectiveExistingTickets],
              ['Số chỗ còn lại', effectiveRemainingSeats],
              ['Tổng số dòng hợp lệ', preview.validRowCount],
              [
                'Tổng số dòng/lỗi không hợp lệ',
                preview.errorRowCount + dedupedGlobalErrors.length,
              ],
              ['Bộ đề đã bàn giao khả dụng', effectiveAvailableSets],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                className="rounded-xl border-[1.5px] border-[#6C99C9] bg-[#EEF6FD] p-3"
              >
                <span className="block text-xs font-semibold text-[#1E3A5F]">{label}</span>
                <strong className="mt-1 block text-2xl text-[#0F2854]">{value}</strong>
              </div>
            ))}
          </div>
          <div className="mx-5 mb-4 space-y-1 rounded-xl border-[1.5px] border-[#729FCD] bg-[#E6F1FC] px-4 py-3 text-xs text-[#0F2854]">
            <p className="font-semibold">
              {`Danh sách mã bộ đề kho nội bộ dự kiến (${reservedSetCodes.length}): ${
                reservedSetCodes.length > 0 ? reservedSetCodes.join(', ') : 'Chưa có bộ đề dự kiến'
              }`}
            </p>
            <p className="font-medium text-[#1E3A5F]">
              Lưu ý: Bước kiểm tra hiển thị mã bộ đề nội bộ trong kho (BANK-…). Sau khi bấm xác
              nhận phát vé, hệ thống sẽ tự sinh <strong>Mã đề</strong> cá nhân riêng cho từng thí
              sinh.
            </p>
          </div>
          {dedupedGlobalErrors.length > 0 ? (
            <div
              role="alert"
              className="mx-5 mb-4 grid max-h-48 gap-2 overflow-y-auto rounded-xl border border-[#f3c2c8] bg-[#fdecec] p-4 text-sm text-[#a43d4b]"
            >
              {dedupedGlobalErrors.map((issue, index) => (
                <span key={`${issue.code}-${index}`}>{issueMessage(issue)}</span>
              ))}
            </div>
          ) : null}
          <div className="max-h-96 overflow-auto px-5 pb-5">
            <table className="w-full min-w-[920px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b-[1.5px] border-[#78A5D4] bg-[#E3F0FC] text-xs tracking-wide text-[#153661] uppercase">
                  <th className="px-3 py-3">Dòng</th>
                  <th className="px-3 py-3">MSSV</th>
                  <th className="px-3 py-3">Họ tên</th>
                  <th className="px-3 py-3">Ghế</th>
                  <th className="px-3 py-3">Địa chỉ mạng</th>
                  <th className="px-3 py-3">Bộ đề kho dự kiến</th>
                  <th className="px-3 py-3">Trạng thái/lỗi</th>
                </tr>
              </thead>
              <tbody>
                {preview.rows.map((row) => {
                  const rowIssueTexts =
                    row.issues && row.issues.length > 0
                      ? row.issues
                      : (row.errors ?? []).map((issue) => issue.message)
                  const isRowValid = row.isValid && rowIssueTexts.length === 0
                  return (
                    <tr
                      key={row.sourceRow}
                      className={cn(
                        'border-b border-[#B5D0EA] align-top',
                        isRowValid ? 'bg-white' : 'bg-[#fff5f6]',
                      )}
                    >
                      <td className="px-3 py-3 font-semibold text-[#1E3A5F]">{row.sourceRow}</td>
                      <td className="px-3 py-3 font-semibold text-[#0F2854]">
                        {row.studentCode || '—'}
                      </td>
                      <td className="px-3 py-3 font-medium text-[#1C4D8D]">
                        {row.fullName || 'Không tra cứu được'}
                      </td>
                      <td className="px-3 py-3 font-medium text-[#0F2854]">
                        {row.seatNumber ?? '—'}
                      </td>
                      <td className="px-3 py-3 font-medium text-[#1E3A5F]">
                        {row.ipAddress || '—'}
                      </td>
                      <td className="px-3 py-3 font-semibold text-[#0F2854]">
                        {row.setCode || '—'}
                      </td>
                      <td className="px-3 py-3">
                        {isRowValid ? (
                          <span className={ds.successChip}>
                            <CheckCircle2 className="mr-1 inline size-3" /> Hợp lệ
                          </span>
                        ) : (
                          <div className="grid gap-1 text-xs font-semibold text-[#a43d4b]">
                            <span>
                              <XCircle className="mr-1 inline size-3" /> Có lỗi
                            </span>
                            {rowIssueTexts.map((message, index) => (
                              <span key={`${row.sourceRow}-issue-${index}`}>{message}</span>
                            ))}
                          </div>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="flex justify-end border-t-[1.5px] border-[#78A5D4] bg-[#EDF5FD] p-5">
            <button
              type="button"
              onClick={() => setShowConfirm(true)}
              disabled={!canCommit}
              className={ds.primaryButton}
            >
              <TicketCheck className="size-4" />{' '}
              {isCommitting ? 'Đang phát vé…' : 'Xác nhận phát vé hàng loạt'}
            </button>
          </div>
        </section>
      ) : null}

      {showConfirm && preview ? (
        <FormDialog
          open
          align="center"
          size="md"
          eyebrow="XÁC NHẬN PHÁT VÉ HÀNG LOẠT"
          title="3. Xác nhận phát vé"
          icon={TicketCheck}
          busy={isCommitting}
          onClose={() => !isCommitting && setShowConfirm(false)}
          footer={
            <DialogFooter className="justify-end bg-white">
              <button
                type="button"
                onClick={() => setShowConfirm(false)}
                disabled={isCommitting}
                className={ds.outlineButton}
              >
                Kiểm tra lại
              </button>
              <button
                type="button"
                onClick={() => void commitImport()}
                disabled={isCommitting}
                className={ds.primaryButton}
              >
                {isCommitting ? <LoaderCircle className="size-4 animate-spin" /> : null}
                {isCommitting ? 'Đang xử lý…' : 'Xác nhận phát vé'}
              </button>
            </DialogFooter>
          }
        >
          <div className="rounded-xl border border-[#edca8c] bg-[#fff8ed] p-4 text-sm leading-6 text-[#8a5c1c]">
            <p>
              Hệ thống sẽ phát <strong>{preview.validRowCount} vé thi</strong> và phân{' '}
              <strong>{preview.validRowCount} bộ đề đã bàn giao</strong>.
            </p>
            <p className="mt-1 font-bold text-[#7f4d0b]">Thao tác không thể hoàn tác.</p>
          </div>
        </FormDialog>
      ) : null}

      {isRefreshingRoster ? (
        <div className="flex items-center gap-2 rounded-xl border-[1.5px] border-[#6C99C9] bg-white px-4 py-3 text-sm font-semibold text-[#1E3A5F]">
          <LoaderCircle className="size-4 animate-spin" /> Đang làm mới danh sách vé và sức chứa ca
          thi…
        </div>
      ) : null}

      {attendance ? (
        <section className={sectionClassName}>
          <SectionHeader
            icon={TicketCheck}
            title="Danh sách vé vừa cập nhật"
            badge={`${attendance.assignedTicketsCount} vé`}
            hint="Danh sách vé mới nhất đã được đồng bộ sau khi phát vé thành công."
          />
          <div className="overflow-x-auto p-5">
            <table className="w-full min-w-[820px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b-[1.5px] border-[#78A5D4] bg-[#E3F0FC] text-xs tracking-wide text-[#153661] uppercase">
                  <th className="px-3 py-3">Ghế</th>
                  <th className="px-3 py-3">MSSV</th>
                  <th className="px-3 py-3">Họ tên</th>
                  <th className="px-3 py-3">Thiết bị dự thi</th>
                  <th className="px-3 py-3">Mã đề được cấp</th>
                  <th className="px-3 py-3">Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {attendance.seats
                  .filter((seat) => seat.isOccupied)
                  .map((seat) => {
                    const committedTicket = committedTicketBySeat.get(seat.seatNumber)
                    const assignedExamCode = seat.examCode || committedTicket?.examCode || '—'
                    const ticketStatusMeta = getTicketStatusMeta(seat.status)
                    return (
                      <tr key={seat.seatNumber} className="border-b border-[#B5D0EA]">
                        <td className="px-3 py-3 font-semibold text-[#0F2854]">
                          {seat.seatNumber}
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#0F2854]">
                          {seat.studentCode || '—'}
                        </td>
                        <td className="px-3 py-3 font-medium text-[#1C4D8D]">
                          {seat.fullName || '—'}
                        </td>
                        <td className="px-3 py-3 font-medium text-[#1E3A5F]">
                          {seat.deviceId || seat.ipAddress || 'Chưa điểm danh thiết bị'}
                        </td>
                        <td className="px-3 py-3 font-semibold text-[#0F2854]">
                          {assignedExamCode}
                        </td>
                        <td className="px-3 py-3">
                          <span className={ticketStatusMeta.chipClass}>
                            {ticketStatusMeta.label}
                          </span>
                        </td>
                      </tr>
                    )
                  })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  )
}
