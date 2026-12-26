import { drawerButtons } from '@/design/drawerButtons'
import { PaperQuestionReview } from './PaperQuestionReview'
import { PaperTabPoints } from './PaperTabPoints'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { ProgressBar } from '@/components/common/ProgressBar'
import { type ComponentProps, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Layers3,
  UserRound,
  Check,
  FilePenLine,
  History,
  LoaderCircle,
  X,
} from 'lucide-react'
import { FormDialog, SideDrawer } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { StatusTabs } from '@/components/common/StatusTabs'
import { DialogScope } from '@/design/DialogContext'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { TextareaField } from '@/components/common/TextareaField'
import { LoadingState } from '@/components/common/LoadingState'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { examPreparationService as service } from '@/services/examPreparation.service'
import {
  formatSectionHeading,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import { isEnglishCourseCode } from '@/lib/mf04V4Archetypes'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  PaperSimilarityReport,
  BankPromotionCandidate,
  ExamPaper,
  PaperDecision,
  PaperRevision,
  PaperStatus,
} from '@/types/examPreparation.types'
import { SimilarityBadge } from './SimilarityBadge'
import { OverallSimilarity, PaperSimilarityPanel, QuestionComparison } from './PaperSimilarityPanel'
import { PaperBankPromotionDialog } from './PaperBankPromotionDialog'
import { ExamLoadError, ExamStatusBadge } from './ExamPreparationShared'

const navButton = drawerButtons.icon
const HISTORY_ACTION_LABELS: Record<string, string> = {
  CREATED: 'Tạo bản nháp',
  DRAFT_SAVED: 'Lưu bản nháp',
  UPDATED: 'Cập nhật bộ đề',
  ARCHIVED: 'Đã xóa bản nháp',
  DELETED: 'Đã xóa bộ đề',
  REVOKED: 'Thu hồi bàn giao',
  RETURNED_FOR_REVISION: 'Trả về chỉnh sửa',
}
function PaperReviewPopup(
  props: Pick<
    ComponentProps<typeof SideDrawer>,
    'label' | 'busy' | 'onClose' | 'bodyClassName' | 'header' | 'footer' | 'children'
  >,
) {
  return (
    <FormDialog
      {...props}
      spacing="custom"
      align="center"
      size="3xl"
      maxHeight="max-h-[min(92dvh,880px)]"
    />
  )
}

export function ExamPaperReviewDrawer({
  paper,
  courseCode,
  author,
  clos,
  readOnly,
  onClose,
  onPrevious,
  onNext,
  onReviewed,
  reviewer = true,
  sidePanel = false,
  sidePanelActions,
  position,
}: {
  position?: string
  reviewer?: boolean
  sidePanel?: boolean
  sidePanelActions?: ComponentProps<typeof SideDrawer>['footer']
  paper: ExamPaper
  courseCode?: string | null
  author: string
  clos: CourseClo[]
  readOnly: boolean
  onClose: () => void
  onPrevious?: () => void
  onNext?: () => void
  onReviewed: (id: string, status: PaperStatus, notes: string) => void
}) {
  const isEnglishCourse = isEnglishCourseCode(courseCode ?? paper.courseCode)
  const questions = [...paper.questions].sort((a, b) => a.orderIndex - b.orderIndex)
  const [questionIndex, setQuestionIndex] = useState('0')
  const [seen, setSeen] = useState(() => new Set(['0']))
  const [similarity, setSimilarity] = useState<PaperSimilarityReport>()
  const [promotion, setPromotion] = useState<BankPromotionCandidate[]>()
  const [approved, setApproved] = useState(false)
  const [duplicateError, setDuplicateError] = useState('')
  const [retry, setRetry] = useState(0)
  const [action, setAction] = useState<'request-changes' | 'reject'>()
  const [notes, setNotes] = useState('')
  const [noteError, setNoteError] = useState('')
  const [decisionError, setDecisionError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const bankCandidatesControllerRef = useRef<AbortController | null>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyResult, setHistoryResult] = useState<{ id: string; rows?: PaperRevision[]; error?: string }>()
  const history = historyResult?.id === paper.id ? historyResult.rows : undefined
  const historyError = historyResult?.id === paper.id ? historyResult.error : undefined
  const showHistory = Boolean(history?.length || historyError)
  const [historyRetry, setHistoryRetry] = useState(0)
  const question = questions[Number(questionIndex)]
  const navigation = useRef<HTMLDivElement>(null)
  const grouped = new Map<string, number[]>()
  questions.forEach((q, index) => {
    const key = String(q.sectionId || q.sectionOrderIndex || q.sectionTitle || 'default')
    const members = grouped.get(key) ?? []
    members.push(index)
    grouped.set(key, members)
  })
  const equalPoints =
    questions.length && !questions.some((q) => Number(q.maxPoints) > 0)
      ? 10 / questions.length
      : undefined
  const points = questions.map((q) => (Number(q.maxPoints) > 0 ? Number(q.maxPoints) : equalPoints))
  const sections = Array.from(grouped, ([value, indices], index) => {
    const first = questions[indices[0]]
    const total = indices.every((i) => points[i] != null)
      ? indices.reduce((sum, i) => sum + (points[i] ?? 0), 0)
      : undefined
    return {
      value,
      indices,
      label: formatSectionHeading(first.sectionOrderIndex ?? index + 1, first.sectionTitle),
      description: total == null ? undefined : total.toFixed(2) + ' đ',
    }
  })
  const section =
    sections.find((part) => part.indices.includes(Number(questionIndex))) ?? sections[0]
  useLayoutEffect(() => {
    const bar = navigation.current
    const body = bar?.parentElement
    if (!bar || !body) return
    const measure = () => body.style.setProperty('--paper-nav-height', bar.offsetHeight + 'px')
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [questions.length])
  function selectQuestion(value: string) {
    setQuestionIndex(value)
    setSeen((current) => new Set([...current, value]))
    const body = navigation.current?.parentElement
    body?.scrollTo?.({ top: 0 })
  }
  const clo = clos.find((item) => item.id === question?.cloId)
  const shouldCheckSimilarity = reviewer && !paper.isSampleSet && paper.status !== 'DRAFT'
  const showAuthorSummary = !reviewer && !paper.isSampleSet && paper.status !== 'DRAFT'
  const [summary, setSummary] = useState<{ id: string; percent: number }>()
  useEffect(() => {
    if (!showAuthorSummary || paper.overallSimilarityPercent !== undefined) return
    const controller = new AbortController()
    void service.paperById(paper.id, controller.signal).then((detail) => {
      if (!controller.signal.aborted && detail.overallSimilarityPercent != null) {
        setSummary({ id: paper.id, percent: detail.overallSimilarityPercent })
      }
    }).catch(() => {
      // An unavailable summary must not block viewing the paper.
    })
    return () => controller.abort()
  }, [showAuthorSummary, paper.id, paper.overallSimilarityPercent])
  const authorPercent = paper.overallSimilarityPercent === undefined && summary?.id === paper.id
    ? summary.percent : paper.overallSimilarityPercent
  const canReview =
    !approved && !readOnly && !paper.isSampleSet && paper.status === 'SUBMITTED_FOR_REVIEW'
  const allCollidingSets = Array.from(new Set(questions.flatMap((q) => q.duplicateInSets ?? [])))
  const otherSets = allCollidingSets.filter((code) => !question?.duplicateInSets?.includes(code))
  const showOverlapBanner =
    shouldCheckSimilarity &&
    (paper.overlapSeverity === 'RED_APPROVED' ||
      paper.overlapSeverity === 'YELLOW_PENDING' ||
      allCollidingSets.length > 0)

  useEffect(() => {
    if (!shouldCheckSimilarity) return
    const controller = new AbortController()
    void service
      .similarity(paper.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setSimilarity(data)
          setDuplicateError('')
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setDuplicateError(preparationError(error))
      })
    return () => controller.abort()
  }, [paper.id, retry, shouldCheckSimilarity])
  useEffect(() => {
    const controller = new AbortController()
    void service
      .history(paper.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setHistoryResult({ id: paper.id, rows: data })
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setHistoryResult({ id: paper.id, error: preparationError(error) })
      })
    return () => controller.abort()
  }, [paper.id, paper.status, historyRetry])

  async function decide(decision: PaperDecision) {
    if (pending.current) return
    const message = decision === 'approve' ? '' : notes.trim()
    if (decision !== 'approve' && !message) {
      setNoteError('Vui lòng nhập phản hồi cho giảng viên.')
      return
    }
    if (message.length > 2000) {
      setNoteError('Phản hồi tối đa 2000 ký tự.')
      return
    }
    pending.current = true
    setBusy(true)
    setDecisionError('')
    try {
      const result = await service.decide(paper.id, decision, message)
      toast.success(
        decision === 'approve'
          ? 'Đã duyệt bộ đề.'
          : decision === 'reject'
            ? 'Đã từ chối bộ đề.'
            : 'Đã gửi yêu cầu chỉnh sửa.',
      )
      setAction(undefined)
      if (decision === 'approve' && result.bankCandidates?.length) {
        setApproved(true)
        if (result.similarity) setSimilarity(result.similarity)
        setPromotion(result.bankCandidates)
      } else {
        onReviewed(
          paper.id,
          decision === 'approve'
            ? 'OFFICIAL'
            : decision === 'reject'
              ? 'REJECTED'
              : 'NEEDS_REVISION',
          message,
        )
      }
    } catch (error) {
      setDecisionError(preparationError(error))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const close = () => {
    if (!pending.current) {
      if (approved) onReviewed(paper.id, 'OFFICIAL', '')
      else onClose()
    }
  }
  useEffect(() => {
    return () => {
      bankCandidatesControllerRef.current?.abort()
      bankCandidatesControllerRef.current = null
    }
  }, [paper.id])

  async function openBankCandidates() {
    if (pending.current) return
    bankCandidatesControllerRef.current?.abort()
    const controller = new AbortController()
    bankCandidatesControllerRef.current = controller
    pending.current = true
    setBusy(true)
    setDecisionError('')
    try {
      const candidates = await service.bankCandidates(paper.id, controller.signal)
      if (controller.signal.aborted) return
      if (candidates.length) setPromotion(candidates)
      else toast.info('Không còn câu mới cần thêm vào ngân hàng.')
    } catch (failure) {
      if (!controller.signal.aborted) {
        setDecisionError(preparationError(failure))
      }
    } finally {
      if (bankCandidatesControllerRef.current === controller) {
        bankCandidatesControllerRef.current = null
      }
      pending.current = false
      setBusy(false)
    }
  }
  const canPromote =
    reviewer && !readOnly && !approved && !paper.isSampleSet && paper.status === 'OFFICIAL'
  const ReviewOverlay = sidePanel ? SideDrawer : PaperReviewPopup
  return (
    <DialogScope name={paper.setCode}>
      <ReviewOverlay
        {...(sidePanel ? { nonModal: true, size: '2xl' as const } : {})}
        label={reviewer ? 'Xem và duyệt bộ đề' : 'Xem bộ đề'}
        busy={busy}
        onClose={close}
        bodyClassName="bg-white p-0 sm:p-0"
        header={
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-xs font-bold tracking-wider text-[#1C4D8D] uppercase">
                    {canReview ? 'Duyệt bộ đề' : 'Xem bộ đề'}
                    {position && ' · ' + position}
                  </p>
                  {(courseCode || paper.courseCode) && (
                    <span className="rounded-full border border-[#9EB7D2] bg-white/80 px-2 py-0.5 font-mono text-xs font-bold wrap-anywhere text-[#1C4D8D]">
                      {courseCode || paper.courseCode}
                    </span>
                  )}
                  <ExamStatusBadge status={approved ? 'OFFICIAL' : paper.status} />
                </div>
                <h2 className="mt-1 text-lg leading-snug font-bold wrap-anywhere text-[#0F2854]">
                  {paper.setCode}
                </h2>
              </div>
              <div className="flex shrink-0 gap-1.5">
                {(onPrevious || onNext) && (
                  <>
                    <button
                      type="button"
                      className={navButton}
                      aria-label="Bộ đề trước"
                      disabled={!onPrevious || busy || approved}
                      onClick={onPrevious}
                    >
                      <ArrowLeft className="size-4" />
                    </button>
                    <button
                      type="button"
                      className={navButton}
                      aria-label="Bộ đề tiếp"
                      disabled={!onNext || busy || approved}
                      onClick={onNext}
                    >
                      <ArrowRight className="size-4" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={navButton}
                  aria-label="Đóng bộ đề"
                  disabled={busy}
                  onClick={close}
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-medium text-[#1E3A5F]">
              <div className="flex min-w-0 flex-auto items-center gap-3 sm:flex-1">
                {reviewer && author && (
                  <span className="inline-flex min-w-0 items-center gap-1.5 border-r border-[#A9C5DC] pr-3">
                    <UserRound aria-hidden="true" className="size-4 shrink-0 text-[#1C4D8D]" />
                    <span className="truncate font-semibold text-[#0F2854]" title={author}>{author}</span>
                  </span>
                )}
                <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap tabular-nums">
                  <Layers3 aria-hidden="true" className="size-4 text-[#1C4D8D]" />
                  {sections.length > 0 && (
                    <>
                      <span><strong>{sections.length}</strong> phần</span>
                      <span aria-hidden="true" className="text-[#49698C]">·</span>
                    </>
                  )}
                  <span><strong>{questions.length}</strong> câu</span>
                </span>
              </div>
              {showAuthorSummary && authorPercent != null && <OverallSimilarity percent={authorPercent} />}
              {shouldCheckSimilarity && similarity && <PaperSimilarityPanel report={similarity} />}
            </div>
            {canReview && questions.length > 0 && (
              <div className="flex items-center gap-3 border-t border-[#B2CDE4] pt-2 text-xs font-semibold">
                Đã xem {Math.min(seen.size, questions.length)}/{questions.length} câu
                <ProgressBar
                  className="min-w-12 flex-1"
                  value={seen.size}
                  max={questions.length}
                  aria-label="Tiến độ xem đề"
                />
              </div>
            )}
          </div>
        }
        footer={(showHistory || sidePanelActions || canReview || canPromote || (decisionError && !action)) ? (
          <div className="shrink-0 border-t border-[#9EB7D2] bg-white px-4 py-3 sm:px-5">
            {decisionError && !action && (
              <div className="mb-3">
                <ExamLoadError message={decisionError} />
              </div>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {showHistory && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setHistoryOpen(true)}
                  className={cn(drawerButtons.secondary, 'mr-auto')}
                >
                  <History className="size-3.5" aria-hidden="true" /> Lịch sử xử lý
                </button>
              )}
              {sidePanelActions}
              {canReview && (
                <>
                  <button
                    type="button"
                    className={drawerButtons.danger}
                    disabled={busy}
                    onClick={() => {
                      setAction('reject')
                      setNotes('')
                      setNoteError('')
                      setDecisionError('')
                    }}
                  >
                    <X className="size-3.5" />
                    Từ chối
                  </button>
                  <button
                    type="button"
                    className={drawerButtons.secondary}
                    disabled={busy}
                    onClick={() => {
                      setAction('request-changes')
                      setNotes('')
                      setNoteError('')
                      setDecisionError('')
                    }}
                  >
                    <FilePenLine className="size-3.5" />
                    Yêu cầu sửa
                  </button>
                  <button
                    type="button"
                    className={drawerButtons.primary}
                    disabled={busy || !questions.length || !similarity || Boolean(duplicateError)}
                    onClick={() => void decide('approve')}
                  >
                    {busy ? (
                      <LoaderCircle className="size-3.5 animate-spin" />
                    ) : (
                      <Check className="size-3.5" />
                    )}
                    Duyệt bộ đề
                  </button>
                </>
              )}
              {canPromote && (
                <button
                  type="button"
                  disabled={busy}
                  className={drawerButtons.secondary}
                  onClick={() => void openBankCandidates()}
                >
                  <BookOpenCheck className="size-3.5" /> Thêm câu vào ngân hàng
                </button>
              )}
            </div>
          </div>
        ) : undefined}
      >
        {section && (
          <div
            ref={navigation}
            className="sticky top-0 z-20 border-b border-[#9EB7D2] bg-white px-4 pt-2 sm:px-5"
          >
            {sections.length > 1 && (
              <div className="mb-2 flex items-center gap-2">
                <FilterDropMenu
                  label="Phần thi"
                  value={section.value}
                  options={sections}
                  className="min-w-0 flex-1"
                  buttonClassName="font-semibold"
                  wrapOptions
                  descriptionClassName="text-sm font-bold text-[#086445]"
                  menuMinWidth={ds.filterMenuMinWidth}
                  onChange={(value) => {
                    const next = sections.find((part) => part.value === value)
                    if (next && next !== section) selectQuestion(String(next.indices[0]))
                  }}
                />
                {section.description && (
                  <span
                    className={cn(
                      ds.successChip,
                      'h-10 shrink-0 px-3 py-0 text-base font-extrabold tabular-nums',
                    )}
                  >
                    {section.description}
                  </span>
                )}
              </div>
            )}
            <div key={section.value} className="overflow-x-auto overflow-y-hidden">
              <StatusTabs
                label="Các câu trong bộ đề"
                className="min-w-max flex-nowrap [&>button]:shrink-0 [&>button]:gap-0"
                value={questionIndex}
                options={section.indices.map((index) => {
                  const q = questions[index]
                  const simPercent = similarity?.questions.find(
                    (item) => item.questionId === q.questionId,
                  )?.percent
                  return {
                    value: String(index),
                    label: (
                      <span className="inline-flex items-center">
                        Câu {index + 1}
                        <PaperTabPoints points={points[index]} />
                        {shouldCheckSimilarity && similarity?.comparedPaper && (
                          <>
                            <span aria-hidden="true" className="mx-0.5 text-[#526D8F]">
                              ·
                            </span>
                            <span className="sr-only">Tương đồng </span>
                            {simPercent == null ? (
                              <span
                                className="inline-flex min-w-10 justify-center rounded-full bg-[#EDF2F7] px-2 py-0.5 leading-4 text-[#526D8F]"
                                title="Chưa có dữ liệu đối chiếu"
                              >
                                <span aria-hidden="true">—</span>
                                <span className="sr-only">chưa có dữ liệu</span>
                              </span>
                            ) : (
                              <SimilarityBadge percent={simPercent} compact />
                            )}
                          </>
                        )}
                      </span>
                    ),
                  }
                })}
                onChange={selectQuestion}
              />
            </div>
          </div>
        )}
        <div className="min-w-0 space-y-4 bg-white p-4 text-[#0F2854] sm:px-5">
          {sections.length === 1 && question?.sectionTitle && (
            <p className="text-sm font-semibold wrap-anywhere text-[#1C4D8D]">{section.label}</p>
          )}
          {shouldCheckSimilarity && duplicateError ? (
            <ExamLoadError
              message={`Chưa đối chiếu được bộ đề: ${duplicateError}`}
              onRetry={() => setRetry((n) => n + 1)}
            />
          ) : shouldCheckSimilarity && !similarity ? (
            <p role="status" className="text-xs text-[#1E3A5F]">
              Đang đối chiếu bộ đề…
            </p>
          ) : null}
          {shouldCheckSimilarity && (
            <QuestionComparison
              report={similarity}
              questionId={question?.questionId}
              warning={showOverlapBanner && (
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <div className="min-w-0 space-y-1 wrap-anywhere">
                    <p className="text-sm font-bold">
                      {paper.overlapSeverity === 'RED_APPROVED'
                        ? `Trùng với bộ đề đã duyệt (${paper.redOverlapQuestionCount ?? 0} câu)`
                        : paper.overlapSeverity === 'YELLOW_PENDING'
                          ? `Trùng với bộ đề chờ duyệt (${paper.yellowOverlapQuestionCount ?? 0} câu · ${paper.yellowOverlapPercent ?? 0}%)`
                          : 'Trùng câu trong đợt thi'}
                    </p>
                    {question?.duplicateInSets?.length ? (
                      <p className="text-xs">Câu {Number(questionIndex) + 1} trùng với đề <strong>{question.duplicateInSets.join(', ')}</strong></p>
                    ) : null}
                    {otherSets.length > 0 && (
                      <p className="text-xs">Đề trùng ở câu khác · {otherSets.join(', ')}</p>
                    )}
                  </div>
                </div>
              )}
              approvedOverlap={paper.overlapSeverity === 'RED_APPROVED'}
            />
          )}
          {paper.reviewNotes &&
            ['NEEDS_REVISION', 'REJECTED', 'OFFICIAL', 'HANDED_OVER'].includes(paper.status) && (
              <section className="rounded-xl border border-[#f3d19a] bg-[#fff8eb] p-3">
                <h3 className="text-sm font-bold text-[#92600c]">Phản hồi trưởng bộ môn</h3>
                <p className="mt-1 text-sm wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                  {paper.reviewNotes}
                </p>
              </section>
            )}
          {question ? (
            <PaperQuestionReview
              key={questionIndex}
              question={question}
              source={question.contextSourceSlotId
                ? questions.find(q => q.structureSlotId === question.contextSourceSlotId)
                : undefined}
              clo={clo}
              english={isEnglishCourse}
              points={points[Number(questionIndex)]}
            />
          ) : (
            <EmptyState compact icon={BookOpenCheck} title="Bộ đề chưa có câu hỏi" />
          )}
        </div>
      </ReviewOverlay>
      {historyOpen && (
        <FormDialog
          nested
          title="Lịch sử xử lý"
          eyebrow={paper.setCode}
          icon={History}
          size="sm"
          onClose={() => setHistoryOpen(false)}
        >
          {historyError ? (
            <ExamLoadError message={historyError} onRetry={() => setHistoryRetry((n) => n + 1)} />
          ) : !history ? (
            <LoadingState />
          ) : history.length === 0 ? (
            <p className="mt-2 text-sm text-[#1E3A5F]">Chưa có lịch sử.</p>
          ) : (
            <ol className={cn(ds.rowList, 'mt-3')}>
              {history.map((item) => (
                <li key={item.id} className="py-2 text-sm">
                  <p className="font-bold text-[#0F2854]">
                    {PAPER_LABELS[item.action] ?? HISTORY_ACTION_LABELS[item.action] ?? item.action}{' '}
                    · {preparationDate(item.createdAt)}
                  </p>
                  {item.notes && (
                    <p className="mt-1 wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                      {item.notes}
                    </p>
                  )}
                </li>
              ))}
            </ol>
          )}
        </FormDialog>
      )}
      {promotion && (
        <PaperBankPromotionDialog
          paperId={paper.id}
          setCode={paper.setCode}
          candidates={promotion}
          onClose={() => {
            setPromotion(undefined)
            if (approved) onReviewed(paper.id, 'OFFICIAL', '')
          }}
        />
      )}
      {action && (
        <FormDialog
          title={action === 'reject' ? 'Từ chối bộ đề' : 'Yêu cầu chỉnh sửa'}
          eyebrow={paper.setCode}
          icon={action === 'reject' ? X : FilePenLine}
          size="sm"
          nested
          busy={busy}
          onClose={() => {
            if (!busy) setAction(undefined)
          }}
          footer={
            <SubmitDialogFooter
              form="paper-review-notes"
              label={action === 'reject' ? 'Xác nhận từ chối' : 'Gửi yêu cầu'}
              busyLabel="Đang gửi…"
              busy={busy}
              danger={action === 'reject'}
              onCancel={() => setAction(undefined)}
            />
          }
        >
          <form
            id="paper-review-notes"
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault()
              void decide(action)
            }}
          >
            <p className="text-sm text-[#1E3A5F]">Phản hồi áp dụng cho cả bộ đề {paper.setCode}.</p>
            <TextareaField
              label="Phản hồi cho giảng viên"
              placeholder="Nêu nội dung cần điều chỉnh hoặc lý do từ chối"
              value={notes}
              onChange={(event) => {
                setNotes(event.target.value)
                setNoteError('')
              }}
              maxLength={2000}
              rows={3}
              autoFocus
              error={noteError}
            />
            {decisionError && <ExamLoadError message={decisionError} />}
          </form>
        </FormDialog>
      )}
    </DialogScope>
  )
}
