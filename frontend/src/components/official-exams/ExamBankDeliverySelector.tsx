import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArchiveRestore,
  CheckCircle2,
  Library,
  Lock,
  Send,
  Sparkles,
  Undo2,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { RowListPagination } from '@/components/common/ListPagination'
import { LoadingState } from '@/components/common/LoadingState'
import { SearchField } from '@/components/common/SearchField'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { preparationError } from '@/lib/examPreparation'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { examPreparationService } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import type { ExamPreparation } from '@/types/examPreparation.types'
import type { ExamSetBankItemDto } from '@/types/mf04V3.types'

interface ExamBankDeliverySelectorProps {
  preparation: ExamPreparation
  onClose: () => void
  onDelivered: () => void
}

export function ExamBankDeliverySelector({
  preparation,
  onClose,
  onDelivered,
}: ExamBankDeliverySelectorProps) {
  const [items, setItems] = useState<ExamSetBankItemDto[]>([])
  const [pageNumber, setPageNumber] = useState(1)
  const [totalPages, setTotalPages] = useState(1)
  const [totalCount, setTotalCount] = useState(0)
  const [searchDraft, setSearchDraft] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [onlyMatchingStructure, setOnlyMatchingStructure] = useState(() =>
    Boolean(preparation.examStructureId),
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [submitError, setSubmitError] = useState('')
  const [reuseWarnings, setReuseWarnings] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const pendingRef = useRef(false)
  const hasAutoSelectedRef = useRef(false)

  const [revokeTarget, setRevokeTarget] = useState<{ examSetId: string; setCode: string } | null>(
    null,
  )
  const loadEpochRef = useRef(0)
  const loadControllerRef = useRef<AbortController | null>(null)

  const alreadyHandedOverCount = preparation.handedOverSetCount
  const remainingNeeded = Math.max(0, preparation.requiredSetCount - alreadyHandedOverCount)
  const isSupplemental = alreadyHandedOverCount > 0

  const isStructureMismatched = useCallback(
    (item: ExamSetBankItemDto) =>
      Boolean(
        preparation.examStructureId &&
          item.structureId &&
          item.structureId !== preparation.examStructureId,
      ),
    [preparation.examStructureId],
  )

  const isItemEligibleForDelivery = useCallback(
    (item: ExamSetBankItemDto) =>
      !item.isSampleSet &&
      !item.usedInCurrentSemester &&
      !item.handedOverToCurrentSession &&
      !isStructureMismatched(item),
    [isStructureMismatched],
  )

  const prioritizeEligibleItems = useCallback(
    (list: readonly ExamSetBankItemDto[]) =>
      list
        .filter((item) => isItemEligibleForDelivery(item))
        .sort((left, right) => {
          const leftFresh = (left.pastUsageCount ?? 0) === 0 ? 0 : 1
          const rightFresh = (right.pastUsageCount ?? 0) === 0 ? 0 : 1
          if (leftFresh !== rightFresh) return leftFresh - rightFresh
          return (left.pastUsageCount ?? 0) - (right.pastUsageCount ?? 0)
        }),
    [isItemEligibleForDelivery],
  )

  const load = useCallback(async () => {
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    const epoch = ++loadEpochRef.current

    setLoading(true)
    setError('')
    try {
      const res = await examSetBankService.list(
        preparation.courseId,
        {
          sessionId: preparation.sessionId,
          ...(onlyMatchingStructure && preparation.examStructureId
            ? { structureId: preparation.examStructureId }
            : {}),
          status: 'OFFICIAL',
          search: searchQuery || undefined,
          pageNumber,
          pageSize: 12,
        },
        controller.signal,
      )
      if (!controller.signal.aborted && epoch === loadEpochRef.current) {
        const nextTotalPages = Math.max(1, res.totalPages)
        const visibleItems = res.items.filter((item) => !item.isSampleSet)
        const ineligibleIds = new Set(
          res.items.filter((item) => !isItemEligibleForDelivery(item)).map((item) => item.id),
        )
        if (!hasAutoSelectedRef.current && pageNumber === 1) {
          const prioritizedEligible = prioritizeEligibleItems(visibleItems)
          if (remainingNeeded > 0 && prioritizedEligible.length > 0) {
            hasAutoSelectedRef.current = true
            setSelectedIds(prioritizedEligible.slice(0, remainingNeeded).map((item) => item.id))
          } else {
            if (visibleItems.length > 0) {
              hasAutoSelectedRef.current = true
            }
            setSelectedIds((current) => {
              const pruned = current.filter((id) => !ineligibleIds.has(id))
              return pruned.length === current.length ? current : pruned
            })
          }
        } else {
          setSelectedIds((current) => {
            const pruned = current.filter((id) => !ineligibleIds.has(id))
            return pruned.length === current.length ? current : pruned
          })
        }
        setTotalCount(res.totalCount)
        setTotalPages(nextTotalPages)
        if (pageNumber > nextTotalPages) {
          setPageNumber(nextTotalPages)
        } else {
          setItems(visibleItems)
        }
      }
    } catch (err) {
      if (!controller.signal.aborted && epoch === loadEpochRef.current) {
        setError(userMessage(err, 'Không tải được Ngân hàng Bộ Đề cho kỳ thi này.'))
      }
    } finally {
      if (!controller.signal.aborted && epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [
    isItemEligibleForDelivery,
    onlyMatchingStructure,
    pageNumber,
    preparation.courseId,
    preparation.examStructureId,
    preparation.sessionId,
    prioritizeEligibleItems,
    remainingNeeded,
    searchQuery,
  ])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      window.clearTimeout(timer)
      loadControllerRef.current?.abort()
      loadControllerRef.current = null
    }
  }, [load])

  const prioritizedEligibleVisible = useMemo(
    () => prioritizeEligibleItems(items),
    [items, prioritizeEligibleItems],
  )
  const quickPickTargetCount =
    remainingNeeded > 0
      ? Math.min(remainingNeeded, prioritizedEligibleVisible.length)
      : prioritizedEligibleVisible.length

  function quickSelectNeeded() {
    if (prioritizedEligibleVisible.length === 0) return
    hasAutoSelectedRef.current = true
    setSubmitError('')
    setSelectedIds(prioritizedEligibleVisible.slice(0, quickPickTargetCount).map((item) => item.id))
  }

  function toggleItem(item: ExamSetBankItemDto) {
    if (
      item.isSampleSet ||
      item.usedInCurrentSemester ||
      item.handedOverToCurrentSession ||
      isStructureMismatched(item)
    ) {
      return
    }
    setSubmitError('')
    setSelectedIds((current) =>
      current.includes(item.id)
        ? current.filter((entry) => entry !== item.id)
        : [...current, item.id],
    )
  }

  async function handleDeliver(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingRef.current || selectedIds.length !== remainingNeeded || remainingNeeded === 0) return

    pendingRef.current = true
    setBusy(true)
    setSubmitError('')
    setReuseWarnings([])
    try {
      const result = await examPreparationService.handOver(preparation.sessionId, selectedIds)
      const warnings = result?.reuseWarnings ?? []
      toast.success(
        isSupplemental
          ? `Đã bàn giao bổ sung ${selectedIds.length} bộ đề cho kỳ thi.`
          : `Đã bàn giao ${selectedIds.length} bộ đề từ Ngân hàng cho Khảo thí.`,
      )
      setSelectedIds([])
      onDelivered()
      if (warnings.length > 0) {
        setReuseWarnings(warnings)
        void load()
      } else {
        onClose()
      }
    } catch (err) {
      const { status, text } = extractBankDeliveryError(err)
      if (
        status === 409 &&
        /EXAM_SET_ALREADY_USED_IN_SEMESTER|đã được sử dụng trong học kỳ|đã được bàn giao cho đợt thi/i.test(
          text,
        )
      ) {
        const detailed = preparationError(err)
        setSelectedIds([])
        setSubmitError(
          detailed && detailed !== 'Không thể tải dữ liệu. Vui lòng thử lại.'
            ? detailed
            : 'Có bộ đề đã được sử dụng cho một đợt thi khác trong cùng học kỳ. Danh sách chọn đã được đặt lại, vui lòng chọn lại bộ đề khả dụng.',
        )
        void load()
      } else {
        setSubmitError(preparationError(err))
      }
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <>
      <FormDialog
        title={isSupplemental ? 'Bàn giao bổ sung từ Ngân hàng Bộ Đề' : 'Chọn bàn giao từ Ngân hàng Bộ Đề'}
        eyebrow={`${preparation.courseCode} · ${preparation.title}`}
        icon={Library}
        size="lg"
        busy={busy}
        onClose={onClose}
        footer={
          <DialogFooter>
            <button
              type="submit"
              form="bank-delivery-form"
              disabled={busy || selectedIds.length !== remainingNeeded || remainingNeeded === 0}
              className={ds.primaryButton}
            >
              <Send className="size-4" aria-hidden="true" />
              {busy
                ? 'Đang bàn giao…'
                : isSupplemental
                  ? `Bàn giao bổ sung (${selectedIds.length} bộ đề)`
                  : `Bàn giao ${selectedIds.length} bộ đề đã chọn`}
            </button>
          </DialogFooter>
        }
      >
        <form id="bank-delivery-form" onSubmit={(e) => void handleDeliver(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] p-3">
              <p className="text-xs font-semibold text-[#1E3A5F]">Mục tiêu kỳ thi</p>
              <p className="mt-1 text-lg font-bold text-[#1C4D8D] tabular-nums">
                {preparation.requiredSetCount} bộ đề
              </p>
            </div>
            <div className="rounded-xl border border-[#a9dfc7] bg-[#eaf8f1] p-3">
              <p className="text-xs font-semibold text-[#14765e]">Đã bàn giao</p>
              <p className="mt-1 text-lg font-bold text-[#14765e] tabular-nums">
                {alreadyHandedOverCount} bộ đề
              </p>
            </div>
            <div className="rounded-xl border border-[#cfc0ef] bg-[#f2edfc] p-3">
              <p className="text-xs font-semibold text-[#5b34a6]">Đang chọn thêm</p>
              <p className="mt-1 text-lg font-bold text-[#5b34a6] tabular-nums">
                {selectedIds.length} bộ đề
                {remainingNeeded > 0 ? ` (cần chọn đúng ${remainingNeeded})` : ''}
              </p>
            </div>
          </div>

          {!loading && (prioritizedEligibleVisible.length > 0 || selectedIds.length > 0) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3.5 py-2.5">
              <p className="text-xs font-semibold text-[#1E3A5F]">
                Khả dụng trang này:{' '}
                <strong className="text-[#0F2854] tabular-nums">
                  {prioritizedEligibleVisible.length}
                </strong>{' '}
                bộ đề · Ưu tiên bộ đề chưa từng sử dụng ở kỳ trước.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {quickPickTargetCount > 0 && (
                  <button
                    type="button"
                    className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}
                    disabled={busy}
                    onClick={quickSelectNeeded}
                  >
                    <Sparkles className="size-3.5" aria-hidden="true" />
                    {remainingNeeded > 0
                      ? `Chọn đủ ${quickPickTargetCount} đề`
                      : `Chọn ${quickPickTargetCount} đề khả dụng`}
                  </button>
                )}
                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    className={cn(ds.outlineButton, 'h-8 min-h-8 px-3 text-xs')}
                    disabled={busy}
                    onClick={() => {
                      hasAutoSelectedRef.current = true
                      setSelectedIds([])
                      setSubmitError('')
                    }}
                  >
                    Bỏ chọn
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <SearchField
                aria-label="Tìm mã bộ đề trong kho"
                placeholder="Tìm mã bộ đề trong Ngân hàng…"
                value={searchDraft}
                onChange={(e) => {
                  const nextValue = e.target.value
                  setSearchDraft(nextValue)
                  if (nextValue === '' && searchQuery !== '') {
                    setPageNumber(1)
                    setSearchQuery('')
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    setPageNumber(1)
                    setSearchQuery(searchDraft.trim())
                  }
                }}
              />
            </div>
            <button
              type="button"
              className={ds.outlineButton}
              onClick={() => {
                setPageNumber(1)
                setSearchQuery(searchDraft.trim())
              }}
            >
              Tìm
            </button>
            <RefreshButton onClick={() => void load()} busy={loading} />
            {preparation.examStructureId && (
              <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3 text-xs font-semibold text-[#1E3A5F]">
                <input
                  type="checkbox"
                  checked={onlyMatchingStructure}
                  onChange={(e) => {
                    setOnlyMatchingStructure(e.target.checked)
                    setPageNumber(1)
                  }}
                  className="size-4 accent-[#1C4D8D]"
                />
                Chỉ hiện đúng khung đề kỳ thi
              </label>
            )}
          </div>

          {error && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-sm text-[#9f1239]"
            >
              <span className="inline-flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                {error}
              </span>
              <button
                type="button"
                className={cn(ds.outlineButton, 'h-8 px-3 text-xs')}
                onClick={() => void load()}
              >
                Thử lại
              </button>
            </div>
          )}

          {loading ? (
            <LoadingState />
          ) : error && items.length === 0 ? null : items.length === 0 ? (
            <EmptyState
              icon={Library}
              title={
                onlyMatchingStructure && preparation.examStructureId
                  ? 'Chưa có bộ đề đã duyệt khớp đúng phiên bản khung đề này'
                  : 'Không có bộ đề chính thức (đã duyệt) phù hợp trong Ngân hàng'
              }
              description={
                onlyMatchingStructure && preparation.examStructureId
                  ? 'Bạn có thể tắt bộ lọc khung đề để kiểm tra các bộ đề thuộc phiên bản khung khác hoặc phân công giảng viên soạn bổ sung.'
                  : 'Hãy duyệt bộ đề của giảng viên hoặc phân công thêm giảng viên soạn bổ sung.'
              }
              action={
                onlyMatchingStructure && preparation.examStructureId ? (
                  <button
                    type="button"
                    className={ds.outlineButton}
                    onClick={() => {
                      setOnlyMatchingStructure(false)
                      setPageNumber(1)
                    }}
                  >
                    Tắt lọc khung đề để xem toàn bộ kho
                  </button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-[#9EB7D2] bg-white">
              <div className={cn(ds.rowList, 'max-h-80 overflow-y-auto')}>
                {items.map((item) => {
                  const isLockedSameSemester =
                    item.usedInCurrentSemester && !item.handedOverToCurrentSession
                  const isAlreadyInThisSession = item.handedOverToCurrentSession
                  const structureMismatch = !isAlreadyInThisSession && isStructureMismatched(item)
                  const isChecked = selectedIds.includes(item.id)
                  const disabled =
                    busy ||
                    item.isSampleSet ||
                    isLockedSameSemester ||
                    isAlreadyInThisSession ||
                    structureMismatch

                  return (
                    <div
                      key={item.id}
                      className={cn(
                        'flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 transition-colors',
                        (isLockedSameSemester || structureMismatch) && 'bg-[#F4F7FA] opacity-70',
                        isAlreadyInThisSession && 'bg-[#F0FAF5]',
                        isChecked && 'bg-[#E7F3FB]',
                      )}
                    >
                      <label
                        className={cn(
                          'flex min-w-0 flex-1 items-start gap-3',
                          disabled ? 'cursor-not-allowed' : 'cursor-pointer',
                        )}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Chọn bàn giao bộ đề ${item.setCode}`}
                          checked={isChecked || isAlreadyInThisSession}
                          disabled={disabled}
                          onChange={() => toggleItem(item)}
                          className="mt-1 size-4 shrink-0 accent-[#1C4D8D]"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-sm text-[#0F2854]">{item.setCode}</strong>
                            <span className={ds.infoChip}>v{item.structureVersion}</span>
                            <span className={ds.mutedChip}>{item.questionCount} câu</span>
                            {structureMismatch && (
                              <span className={ds.dangerChip}>
                                <AlertTriangle className="size-3" aria-hidden="true" />
                                Lệch khung đề
                              </span>
                            )}
                            {isAlreadyInThisSession && (
                              <span className={ds.successChip}>
                                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                                Đã bàn giao kỳ này
                              </span>
                            )}
                            {item.pastUsageCount > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#efd092] bg-[#fff7e6] px-2.5 py-0.5 text-xs font-bold text-[#94600e]">
                                <AlertTriangle className="size-3" aria-hidden="true" />
                                Đã dùng:{' '}
                                {item.pastSemesterCodes.length > 0
                                  ? item.pastSemesterCodes.join(', ')
                                  : `${item.pastUsageCount} kỳ trước`}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#1E3A5F]">
                            Người soạn: {item.createdByName ?? '—'}
                          </p>
                          {structureMismatch && (
                            <p className="inline-flex items-center gap-1 text-xs font-semibold text-[#9f1239]">
                              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                              Bộ đề thuộc phiên bản khung đề khác với đợt thi này nên không đủ điều
                              kiện bàn giao.
                            </p>
                          )}
                          {isLockedSameSemester && (
                            <p className="inline-flex items-center gap-1 text-xs font-semibold text-[#9f1239]">
                              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                              Đã dùng trong cùng học kỳ (
                              {item.currentSemesterSessionTitle ?? 'Kỳ thi khác'})
                            </p>
                          )}
                        </div>
                      </label>

                      {isAlreadyInThisSession && item.canRevokeFromCurrentSession && (
                        <button
                          type="button"
                          className={cn(ds.dangerOutlineButton, ds.listRowAction)}
                          onClick={() =>
                            setRevokeTarget({ examSetId: item.id, setCode: item.setCode })
                          }
                        >
                          <Undo2 className="size-3.5" aria-hidden="true" />
                          Thu hồi đề
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
              {totalPages > 1 && (
                <RowListPagination
                  label={`Trang ngân hàng (${totalCount} bộ đề)`}
                  page={pageNumber}
                  pageCount={totalPages}
                  onPageChange={setPageNumber}
                />
              )}
            </div>
          )}

          {reuseWarnings.length > 0 && (
            <div className="rounded-xl border border-[#efd092] bg-[#fff8eb] p-3 text-xs text-[#855209]">
              <p className="font-bold">Cảnh báo tái sử dụng đề:</p>
              <ul className="mt-1 list-disc pl-4">
                {reuseWarnings.map((warning, idx) => {
                  const text =
                    typeof warning === 'string'
                      ? warning
                      : typeof warning === 'object' &&
                          warning !== null &&
                          'message' in warning &&
                          typeof (warning as { message?: unknown }).message === 'string'
                        ? (warning as { message: string }).message
                        : String(warning)
                  return <li key={`${idx}-${text}`}>{text}</li>
                })}
              </ul>
            </div>
          )}

          {submitError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-sm text-[#9f1239]"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{submitError}</span>
            </div>
          )}
        </form>
      </FormDialog>

      {revokeTarget && (
        <RevokeHandedOverSetDialog
          sessionId={preparation.sessionId}
          examSetId={revokeTarget.examSetId}
          setCode={revokeTarget.setCode}
          nested
          onClose={() => setRevokeTarget(null)}
          onRevoked={() => {
            setRevokeTarget(null)
            void load()
            onDelivered()
          }}
        />
      )}
    </>
  )
}

function extractBankDeliveryError(error: unknown): { status?: number; text: string } {
  if (typeof error === 'object' && error !== null) {
    const rec = error as Record<string, unknown>
    const response =
      typeof rec.response === 'object' && rec.response !== null
        ? (rec.response as Record<string, unknown>)
        : undefined
    const data =
      response && typeof response.data === 'object' && response.data !== null
        ? (response.data as Record<string, unknown>)
        : rec
    const status =
      typeof response?.status === 'number'
        ? response.status
        : typeof rec.status === 'number'
          ? rec.status
          : undefined
    const text = [
      typeof data.detail === 'string' ? data.detail : '',
      typeof data.title === 'string' ? data.title : '',
      typeof data.type === 'string' ? data.type : '',
      typeof data.code === 'string' ? data.code : '',
    ]
      .filter(Boolean)
      .join(' ')
    return { status, text }
  }
  return { text: '' }
}

interface RevokeHandedOverSetDialogProps {
  sessionId: string
  examSetId: string
  setCode: string
  nested?: boolean
  onClose: () => void
  onRevoked: () => void
}

export function RevokeHandedOverSetDialog({
  sessionId,
  examSetId,
  setCode,
  nested = false,
  onClose,
  onRevoked,
}: RevokeHandedOverSetDialogProps) {
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pendingRef = useRef(false)

  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingRef.current) return
    const trimmed = reason.trim()
    if (!trimmed) {
      setReasonError('Vui lòng nhập lý do thu hồi đề.')
      return
    }
    pendingRef.current = true
    setBusy(true)
    setError('')
    try {
      await examSetBankService.revokeHandedOverSet(sessionId, examSetId, trimmed)
      toast.success(`Đã thu hồi đề ${setCode} khỏi kỳ thi.`)
      onRevoked()
    } catch (err) {
      const { status, text } = extractBankDeliveryError(err)
      if (
        status === 409 &&
        /EXAM_SET_IN_USE_BY_TICKET|đã được gán cho thí sinh|đã gán cho thí sinh/i.test(text)
      ) {
        setError(
          'Không thể thu hồi đề vì đề này đã được gán cho thí sinh trong kỳ thi.',
        )
      } else {
        setError(preparationError(err))
      }
    } finally {
      pendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title="Thu hồi đề"
      eyebrow="Chuẩn bị đề thi"
      icon={ArchiveRestore}
      size="sm"
      nested={nested}
      busy={busy}
      onClose={onClose}
      footer={
        <SubmitDialogFooter
          form="revoke-handed-over-set-form"
          label="Thu hồi đề"
          danger
          busyLabel="Đang thu hồi…"
          busy={busy}
          icon={Undo2}
          onCancel={onClose}
        />
      }
    >
      <form
        id="revoke-handed-over-set-form"
        noValidate
        onSubmit={(e) => void handleConfirm(e)}
        className="space-y-3"
      >
        <div className="rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3.5 py-3 text-sm leading-relaxed text-[#1E3A5F]">
          <p className="font-semibold wrap-anywhere text-[#0F2854]">
            Thu hồi đề <strong>{setCode}</strong> khỏi kỳ thi?
          </p>
          <p className="mt-1">
            Đề vẫn được giữ ở trạng thái đã duyệt trong ngân hàng đề.
            Chỉ có thể thu hồi khi Khảo thí chưa phát vé sử dụng đề này.
          </p>
        </div>
        <TextareaField
          label={<>Lý do thu hồi <span className="text-[#B8344B]">*</span></>}
          labelAction={<span className="text-xs tabular-nums text-[#49698C]">{reason.length}/500</span>}
          placeholder="Ví dụ: Cần sửa đáp án câu 2"
          required
          disabled={busy}
          error={reasonError}
          className="min-h-0 resize-none overflow-y-auto"
          value={reason}
          maxLength={500}
          rows={3}
          onChange={(e) => {
            setReason(e.target.value)
            setReasonError('')
            setError('')
          }}
        />
        <FieldError message={error} />
      </form>
    </FormDialog>
  )
}
