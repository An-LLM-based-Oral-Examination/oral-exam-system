import { DialogScope } from '@/design/DialogContext'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { useState } from 'react'
import {
  BookOpenCheck,
  CalendarDays,
  Clock3,
  Eye,
  FileCheck2,
  Plus,
  Send,
  Settings2,
  UsersRound,
} from 'lucide-react'
import { useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '@/hooks/useAuth'
import { useSearchInput } from '@/hooks/useSearchInput'
import { useExamPreparationDetail } from '@/hooks/useExamPreparationDetail'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { cn } from '@/lib/utils'
import { BackLink } from '@/components/common/BackLink'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { SearchField } from '@/components/common/SearchField'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ProgressBar } from '@/components/common/ProgressBar'
import { ListPagination } from '@/components/common/ListPagination'
import { toast } from '@/components/common/toastStore'
import { ExamPaperReviewDrawer } from '@/components/official-exams/ExamPaperReviewDrawer'
import {
  ExamAssignmentDialog,
  ExamAssignmentEditDialog,
  ExamBlueprintDialog,
  ExamDeliveryDialog,
} from '@/components/official-exams/ExamPreparationDialogs'
import {
  SamplePaperCreateDialog,
  SamplePaperViewerDialog,
} from '@/components/official-exams/SamplePaperDialogs'
import { ExamPaperRows, ExamAssignmentRows } from '@/components/official-exams/ExamPreparationLists'
import {
  ExamLoadError,
  ExamRefreshButton,
  ExamStatusBadge,
} from '@/components/official-exams/ExamPreparationShared'
import { examPreparationService } from '@/services/examPreparation.service'
import {
  EXAM_PREPARATION_PATH,
  isDeliverable,
  PAPER_LABELS,
  preparationDate,
  preparationError,
} from '@/lib/examPreparation'
import type {
  ExamAuthoringAssignment,
  ExamPaper,
  PaperStatus,
} from '@/types/examPreparation.types'

const statuses = [
  '',
  'SUBMITTED_FOR_REVIEW',
  'NEEDS_REVISION',
  'OFFICIAL',
  'REJECTED',
  'HANDED_OVER',
] as const

export function ExamPreparationDetailPage() {
  const { sessionId = '' } = useParams()
  const { user } = useAuth()
  const allowed = user?.role === 'DepartmentHead'
  const { data, loading, error, refresh, updatePaper } = useExamPreparationDetail(
    sessionId,
    allowed,
  )
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const tab = params.get('tab') === 'assignments' ? 'assignments' : 'papers'
  const requestedFilter = params.get('paperStatus') ?? ''
  const filter = statuses.some((status) => status === requestedFilter) ? requestedFilter : ''
  const authorFilter = params.get('author') ?? ''
  const [dialog, setDialog] = useState<
    'blueprint' | 'assignment' | 'delivery' | 'sample-create' | 'sample-view'
  >()
  const [pendingAssignStructureId, setPendingAssignStructureId] = useState<string | null>(null)
  const [editingAssignment, setEditingAssignment] = useState<ExamAuthoringAssignment>()
  const [deletingAssignment, setDeletingAssignment] = useState<ExamAuthoringAssignment>()
  const [deletingBusy, setDeletingBusy] = useState(false)
  const [deleteAssignmentError, setDeleteAssignmentError] = useState('')
  const [selectedId, setSelectedId] = useState<string>()
  const search = useSearchInput((query) => change('q', query), params.get('q') ?? '')

  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next, { replace: true })
  }

  const preparation = data?.preparation
  const blueprint = data?.blueprint
  const allPapers = data?.papers ?? []
  const samplePaper = allPapers.find(
    (p) =>
      Boolean(p.isSampleSet) &&
      p.structureId === preparation?.examStructureId &&
      p.isActive &&
      p.status !== 'REJECTED',
  )
  const excludedSampleQuestionIds = allPapers
    .filter((p) => !p.isSampleSet && p.status !== 'REJECTED')
    .flatMap((p) =>
      p.questions.flatMap((q) =>
        [q.questionId, q.sourceQuestionId].filter((id): id is string => Boolean(id)),
      ),
    )
  const authors = preparation?.assignments ?? []
  const currentStructureAssignments = authors.filter(
    (a) => !preparation?.examStructureId || a.structureId === preparation.examStructureId,
  )
  const hasActivePapers =
    allPapers.some(
      (p) =>
        !p.isSampleSet &&
        p.isActive &&
        p.status !== 'REJECTED' &&
        (!preparation?.examStructureId || p.structureId === preparation.examStructureId),
    ) ||
    currentStructureAssignments.some(
      (a) => a.draft + a.pending + a.needsRevision + a.approved + a.handedOver > 0,
    )
  const papers = allPapers.filter((p) => !p.isSampleSet && p.status !== 'DRAFT')
  const locked = preparation?.status === 'HANDED_OVER' || data?.session?.status !== 'scheduled'
  const hasBlueprint = Boolean(
    blueprint &&
      blueprint.cloIds.length &&
      blueprint.easyCount + blueprint.mediumCount + blueprint.hardCount ===
        blueprint.totalQuestions,
  )
  const autoOpenAssignment =
    pendingAssignStructureId !== null &&
    hasBlueprint &&
    preparation?.examStructureId === pendingAssignStructureId &&
    !loading
  const activeDialog = dialog ?? (autoOpenAssignment ? 'assignment' : undefined)
  const eligible = preparation ? papers.filter((p) => isDeliverable(p, preparation)) : []

  function authorName(p: ExamPaper) {
    return (
      authors.find((a) => a.id === p.assignmentId)?.lecturerName ??
      authors.find((a) => a.lecturerId === p.createdBy)?.lecturerName ??
      'Chưa có thông tin người soạn'
    )
  }

  const matching = papers.filter(
    (p) =>
      (!authorFilter || p.createdBy === authorFilter) &&
      `${p.setCode} ${authorName(p)}`
        .toLocaleLowerCase('vi-VN')
        .includes(search.query.toLocaleLowerCase('vi-VN')),
  )
  const filtered = matching.filter((p) => !filter || p.status === filter)
  const selected = papers.find((p) => p.id === selectedId)
  const selectedIndex = filtered.findIndex((p) => p.id === selectedId)
  const pageCount = Math.max(1, Math.ceil(filtered.length / 8))
  const page = Math.min(Math.max(1, Math.trunc(Number(params.get('page')) || 1)), pageCount)

  function reviewed(id: string, status: PaperStatus, notes: string) {
    const index = filtered.findIndex((p) => p.id === id)
    const next = [...filtered.slice(index + 1), ...filtered.slice(0, index)].find(
      (p) => p.id !== id && p.status === 'SUBMITTED_FOR_REVIEW',
    )
    updatePaper(id, status, notes)
    setSelectedId(next?.id)
    refresh()
  }

  async function confirmDeleteAssignment() {
    if (!deletingAssignment || deletingBusy) return
    setDeletingBusy(true)
    setDeleteAssignmentError('')
    try {
      await examPreparationService.deleteAssignment(deletingAssignment.id)
      toast.success(`Đã gỡ phân công của ${deletingAssignment.lecturerName}.`)
      setDeletingAssignment(undefined)
      refresh()
    } catch (failure) {
      setDeleteAssignmentError(preparationError(failure))
    } finally {
      setDeletingBusy(false)
    }
  }

  const state = location.state as { backTo?: string } | null
  const backTo = state?.backTo?.startsWith(EXAM_PREPARATION_PATH)
    ? state.backTo
    : EXAM_PREPARATION_PATH

  if (!allowed) return <ExamLoadError message="Bạn không có quyền quản lý chuẩn bị đề thi." />
  if (!data)
    return (
      <div>
        <BackLink to={backTo} className="mb-3">
          Về danh sách
        </BackLink>
        <section className={ds.section}>
          <SectionHeader icon={FileCheck2} title="Chi tiết yêu cầu" />
          {loading ? (
            <LoadingState />
          ) : (
            <div className="p-5">
              <ExamLoadError
                message={error ?? 'Không tìm thấy yêu cầu chuẩn bị đề.'}
                onRetry={refresh}
              />
            </div>
          )}
        </section>
      </div>
    )
  if (!preparation)
    return (
      <div>
        <BackLink to={backTo} className="mb-3">
          Về danh sách
        </BackLink>
        <EmptyState
          icon={FileCheck2}
          title="Chưa có yêu cầu chuẩn bị đề"
          description="Khảo thí chưa gửi yêu cầu cho kỳ thi này."
        />
      </div>
    )

  const done = preparation.status === 'HANDED_OVER'
  const progress = done ? preparation.handedOverSetCount : preparation.approvedSetCount
  const outdatedApprovedCount = papers.filter(
    (p) => p.status === 'OFFICIAL' && p.structureId !== preparation.examStructureId,
  ).length
  const selectedClos = blueprint ? data.clos.filter((c) => blueprint.cloIds.includes(c.id)) : []

  return (
    <DialogScope name={preparation.title ?? data.session?.title}>
      <div className="min-w-0 space-y-5">
        <div>
          <BackLink to={backTo} className="mb-3">
            Về danh sách
          </BackLink>
          <section className={cn(ds.section, ds.sectionHeader, 'rounded-b-2xl')}>
            <div className="flex min-w-0 flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className={ds.sectionIconWrap}>
                    <FileCheck2 className="size-4" aria-hidden="true" />
                  </span>
                  <h1 className={cn(ds.sectionTitle, 'wrap-anywhere')}>{preparation.title}</h1>
                  <ExamStatusBadge preparation status={preparation.status} />
                </div>
                <p className="mt-2 text-sm leading-relaxed wrap-anywhere text-[#1E3A5F]">
                  {data.course?.name ?? preparation.courseCode} ·{' '}
                  <strong className="text-[#0F2854]">{preparation.courseCode}</strong> ·{' '}
                  {preparation.semesterCode} ·{' '}
                  {data.session?.examAttemptType === 'RE' ? 'Thi lại' : 'Thi cuối kỳ'}
                </p>
                {hasBlueprint && blueprint ? (
                  <p className="mt-2 text-sm leading-relaxed font-semibold text-[#1C4D8D]">
                    {blueprint.totalQuestions} câu · {blueprint.durationMinutes} phút · Dễ{' '}
                    {blueprint.easyCount} / TB {blueprint.mediumCount} / Khó {blueprint.hardCount} ·{' '}
                    {blueprint.cloIds.length} CLO
                    {data.session
                      ? ` · Câu hỏi phụ: ${
                          data.session.hasFollowUp
                            ? `Bật (tối đa ${data.session.maxFollowUpQuestions})`
                            : 'Tắt'
                        }`
                      : ''}
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-[#1E3A5F]">
                    Cấu hình đề thi trước khi phân công giảng viên.
                  </p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  <span className={ds.infoChip}>
                    {preparation.requiredSetCount} bộ đề cần chuẩn bị
                  </span>
                  <span className={ds.infoChip}>
                    <Clock3 className="size-3.5" aria-hidden="true" />
                    Hạn: {preparationDate(preparation.deadline)}
                  </span>
                  {data.session && (
                    <span className={ds.infoChip}>
                      <CalendarDays className="size-3.5" aria-hidden="true" />
                      Ngày thi: {new Date(data.session.examDate).toLocaleDateString('vi-VN')}
                    </span>
                  )}
                  {samplePaper && (
                    <span className={ds.infoChip}>
                      Đề mẫu: {samplePaper.setCode} ({samplePaper.questions.length} câu)
                    </span>
                  )}
                </div>
              </div>

              <div className="flex w-full max-w-xs flex-col gap-3 lg:w-72">
                <div className="flex flex-wrap justify-end gap-2">
                  {samplePaper ? (
                    <button
                      type="button"
                      className={ds.outlineButton}
                      disabled={loading}
                      onClick={() => setDialog('sample-view')}
                    >
                      <Eye className="size-4" aria-hidden="true" />
                      Xem đề mẫu
                    </button>
                  ) : hasBlueprint && !locked ? (
                    <button
                      type="button"
                      className={ds.outlineButton}
                      disabled={loading}
                      onClick={() => setDialog('sample-create')}
                    >
                      <FileCheck2 className="size-4" aria-hidden="true" />
                      Tạo đề mẫu
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={blueprint ? ds.outlineButton : ds.primaryButton}
                    disabled={loading || (locked && !blueprint)}
                    onClick={() => setDialog('blueprint')}
                  >
                    <Settings2 className="size-4" aria-hidden="true" />
                    {blueprint ? 'Xem cấu trúc' : 'Cấu hình đề thi'}
                  </button>
                </div>
                <div>
                  <ProgressBar
                    aria-label="Tiến độ chuẩn bị đề"
                    value={progress}
                    max={Math.max(1, preparation.requiredSetCount)}
                  />
                  <p className="mt-2 text-sm font-semibold text-[#1C4D8D]">
                    {progress}/{preparation.requiredSetCount} đề{' '}
                    {done ? 'đã bàn giao' : 'đã duyệt'}
                  </p>
                </div>
              </div>
            </div>
            {preparation.notes && (
              <p className="mt-3 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                <strong className="text-[#0F2854]">Ghi chú Khảo thí:</strong> {preparation.notes}
              </p>
            )}
            {preparation.handedOverAt && (
              <p className="mt-2 text-sm font-semibold text-[#14765e]">
                Đã bàn giao {preparationDate(preparation.handedOverAt)}
              </p>
            )}
            <div
              role="tablist"
              aria-label="Nội dung yêu cầu chuẩn bị đề"
              className="mt-4 grid grid-cols-2 gap-1 rounded-[18px] border border-[#82aedb]/55 bg-white/80 p-1 shadow-[0_6px_14px_rgba(15,40,84,0.12)]"
            >
              {(
                [
                  { id: 'papers', label: 'Bộ đề', icon: BookOpenCheck },
                  { id: 'assignments', label: 'Phân công', icon: UsersRound },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  id={`preparation-tab-${t.id}`}
                  role="tab"
                  aria-selected={tab === t.id}
                  aria-controls="preparation-panel"
                  onClick={() => change('tab', t.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault()
                      const next = t.id === 'papers' ? 'assignments' : 'papers'
                      change('tab', next)
                      document.getElementById(`preparation-tab-${next}`)?.focus()
                    }
                  }}
                  tabIndex={tab === t.id ? 0 : -1}
                  className={cn(
                    'flex min-h-10 items-center justify-center gap-2 rounded-[14px] px-3 py-2 text-sm font-bold transition',
                    tab === t.id
                      ? 'bg-[#1C4D8D] text-white shadow-[0_8px_18px_rgba(28,77,141,0.28)]'
                      : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
                  )}
                >
                  <t.icon className="size-4" aria-hidden="true" />
                  {t.label}
                </button>
              ))}
            </div>
          </section>
        </div>

        {error && <ExamLoadError message={error} onRetry={refresh} />}

        <div id="preparation-panel" role="tabpanel" aria-labelledby={`preparation-tab-${tab}`}>
          {tab === 'papers' ? (
            <section className={ds.section}>
              <SectionHeader
                icon={BookOpenCheck}
                title="Danh sách bộ đề"
                badge={`${papers.length} bộ đề`}
                hint="Xem từng câu và quyết định ngay trong bộ đề"
                action={
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                    <FilterDropMenu
                      label="Tất cả giảng viên"
                      value={authorFilter}
                      options={[
                        { value: '', label: 'Tất cả giảng viên' },
                        ...[
                          ...new Map(
                            authors.map((a) => [
                              a.lecturerId,
                              { value: a.lecturerId, label: a.lecturerName },
                            ]),
                          ).values(),
                        ],
                      ]}
                      onChange={(v) => change('author', v)}
                      className={ds.filterRole}
                      wrapOptions
                      menuMinWidth={0}
                    />
                    <div className={cn('relative', ds.searchControl)}>
                      <SearchField
                        aria-label="Tìm bộ đề"
                        placeholder="Mã đề hoặc giảng viên"
                        value={search.draft}
                        onChange={(e) => search.change(e.target.value)}
                        onKeyDown={search.onKeyDown}
                      />
                    </div>
                    <ExamRefreshButton onClick={refresh} busy={loading} />
                    {!locked && (
                      <button
                        type="button"
                        className={ds.primaryButton}
                        disabled={loading || eligible.length < preparation.requiredSetCount}
                        title={
                          eligible.length < preparation.requiredSetCount
                            ? `Cần ${preparation.requiredSetCount} đề đã duyệt theo cấu trúc hiện tại`
                            : undefined
                        }
                        onClick={() => setDialog('delivery')}
                      >
                        <Send className="size-4" aria-hidden="true" />
                        Bàn giao ({eligible.length}/{preparation.requiredSetCount})
                      </button>
                    )}
                  </div>
                }
              />
              <div className="px-4 pt-3 sm:px-5">
                <StatusTabs
                  label="Trạng thái bộ đề"
                  value={filter}
                  options={statuses.map((status) => ({
                    value: status,
                    label: status ? PAPER_LABELS[status] : 'Tất cả',
                    count: matching.filter((p) => !status || p.status === status).length,
                    dotClass: ['OFFICIAL', 'HANDED_OVER'].includes(status)
                      ? 'bg-[#16836a]'
                      : ['REJECTED', 'NEEDS_REVISION'].includes(status)
                        ? 'bg-[#c2415b]'
                        : 'bg-[#d99a10]',
                  }))}
                  onChange={(v) => change('paperStatus', v)}
                />
              </div>
              {!done && outdatedApprovedCount > 0 && (
                <div className="px-4 pt-3 sm:px-5">
                  <p className="rounded-xl border border-[#f3d19a] bg-[#fff8eb] px-3.5 py-2.5 text-sm text-[#855209]">
                    Có {outdatedApprovedCount} bộ đề đã duyệt thuộc phiên bản cấu trúc cũ nên không
                    được tính vào danh sách đủ điều kiện bàn giao.
                  </p>
                </div>
              )}
              {loading ? (
                <LoadingState />
              ) : !filtered.length ? (
                <div className="p-5">
                  <EmptyState
                    icon={BookOpenCheck}
                    title={papers.length ? 'Chưa có bộ đề phù hợp' : 'Chưa có bộ đề'}
                    description={
                      papers.length
                        ? 'Thử đổi trạng thái hoặc nội dung tìm kiếm.'
                        : !hasBlueprint
                          ? 'Cấu hình cấu trúc đề thi trước khi phân công giảng viên.'
                          : authors.length
                            ? 'Bộ đề sẽ xuất hiện khi giảng viên gửi duyệt.'
                            : 'Phân công giảng viên để bắt đầu soạn đề.'
                    }
                    action={
                      !authors.length && !locked && hasBlueprint ? (
                        <button
                          type="button"
                          className={ds.primaryButton}
                          onClick={() => setDialog('assignment')}
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          Phân công soạn đề
                        </button>
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <>
                  <ExamPaperRows
                    papers={filtered.slice((page - 1) * 8, page * 8)}
                    structureId={preparation.examStructureId}
                    selectedId={selectedId}
                    authorName={authorName}
                    onSelect={setSelectedId}
                  />
                  <ListPagination
                    label="Phân trang bộ đề"
                    page={page}
                    pageCount={pageCount}
                    onPageChange={(n) => {
                      const next = new URLSearchParams(params)
                      next.set('page', String(n))
                      setParams(next, { replace: true })
                    }}
                  />
                </>
              )}
            </section>
          ) : (
            <section className={ds.section}>
              <SectionHeader
                icon={UsersRound}
                title="Phân công soạn đề"
                badge={`${authors.length} phân công`}
                hint="Theo dõi số bộ đề được giao và tiến độ giảng viên"
                action={
                  <div className="flex items-center gap-2">
                    <ExamRefreshButton onClick={refresh} busy={loading} />
                    {!locked && authors.length > 0 && (
                      <button
                        type="button"
                        className={ds.primaryButton}
                        disabled={!hasBlueprint || loading}
                        onClick={() => setDialog('assignment')}
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        Phân công soạn đề
                      </button>
                    )}
                  </div>
                }
              />
              {loading ? (
                <LoadingState />
              ) : !authors.length ? (
                <div className="p-5">
                  <EmptyState
                    icon={UsersRound}
                    title="Chưa có phân công soạn đề"
                    description={
                      hasBlueprint
                        ? 'Chọn giảng viên được phân công môn học để giao soạn đề.'
                        : 'Cấu hình cấu trúc đề trước khi phân công.'
                    }
                    action={
                      !locked ? (
                        <button
                          type="button"
                          className={ds.primaryButton}
                          onClick={() => setDialog(hasBlueprint ? 'assignment' : 'blueprint')}
                        >
                          <Plus className="size-4" aria-hidden="true" />
                          {hasBlueprint ? 'Phân công soạn đề' : 'Cấu hình đề'}
                        </button>
                      ) : undefined
                    }
                  />
                </div>
              ) : (
                <ExamAssignmentRows
                  assignments={authors}
                  structureId={preparation.examStructureId}
                  locked={locked}
                  onEdit={(assignment) => setEditingAssignment(assignment)}
                  onDelete={(assignment) => {
                    setDeleteAssignmentError('')
                    setDeletingAssignment(assignment)
                  }}
                />
              )}
            </section>
          )}
        </div>

        {activeDialog === 'blueprint' && (
          <ExamBlueprintDialog
            sessionId={sessionId}
            session={data.session}
            current={blueprint}
            reusePercent={preparation.reusePercent ?? 30}
            requiredSetCount={preparation.requiredSetCount}
            clos={data.clos}
            locked={locked}
            hasActivePapers={hasActivePapers}
            onClose={() => {
              setPendingAssignStructureId(null)
              setDialog(undefined)
            }}
            onSaved={refresh}
            onSavedAndAssign={(updatedInPlace, structureId) => {
              setDialog(undefined)
              change('tab', 'assignments')
              if (updatedInPlace && preparation.examStructureId === structureId) {
                setPendingAssignStructureId(null)
                setDialog('assignment')
                refresh()
              } else {
                setPendingAssignStructureId(structureId)
                refresh()
              }
            }}
          />
        )}

        {activeDialog === 'assignment' && (
          <ExamAssignmentDialog
            preparation={preparation}
            blueprint={blueprint}
            offeringId={data.offeringId}
            onClose={() => {
              setPendingAssignStructureId(null)
              setDialog(undefined)
            }}
            onSaved={() => {
              setPendingAssignStructureId(null)
              setDialog(undefined)
              refresh()
            }}
          />
        )}

        {editingAssignment && !locked && (
          <ExamAssignmentEditDialog
            assignment={editingAssignment}
            preparation={preparation}
            onClose={() => setEditingAssignment(undefined)}
            onSaved={() => {
              setEditingAssignment(undefined)
              refresh()
            }}
          />
        )}

        {deletingAssignment && !locked && (
          <ConfirmDialog
            title="Xác nhận gỡ phân công"
            tone="danger"
            message={`Gỡ phân công soạn ${deletingAssignment.setCount} bộ đề của giảng viên ${deletingAssignment.lecturerName}?`}
            confirmLabel="Gỡ phân công"
            cancelLabel="Hủy"
            pending={deletingBusy}
            onConfirm={() => void confirmDeleteAssignment()}
            onCancel={() => {
              if (!deletingBusy) {
                setDeletingAssignment(undefined)
                setDeleteAssignmentError('')
              }
            }}
          >
            {deleteAssignmentError && <ExamLoadError message={deleteAssignmentError} />}
          </ConfirmDialog>
        )}

        {activeDialog === 'delivery' && (
          <ExamDeliveryDialog
            preparation={preparation}
            papers={papers}
            onClose={() => setDialog(undefined)}
            onSaved={() => {
              setSelectedId(undefined)
              refresh()
            }}
          />
        )}

        {activeDialog === 'sample-create' && preparation.examStructureId && (
          <SamplePaperCreateDialog
            courseId={preparation.courseId}
            courseCode={preparation.courseCode}
            structureId={preparation.examStructureId}
            sessionId={preparation.sessionId}
            clos={selectedClos.length > 0 ? selectedClos : data.clos}
            excludedQuestionIds={excludedSampleQuestionIds}
            onClose={() => setDialog(undefined)}
            onSaved={refresh}
          />
        )}

        {activeDialog === 'sample-view' && samplePaper && (
          <SamplePaperViewerDialog
            paper={samplePaper}
            clos={data.clos}
            canDelete={!locked}
            onClose={() => setDialog(undefined)}
            onDeleted={refresh}
          />
        )}

        {selected && (
          <ExamPaperReviewDrawer
            key={selected.id}
            paper={selected}
            author={authorName(selected)}
            clos={data.clos}
            readOnly={locked || !selected.assignmentId}
            onClose={() => setSelectedId(undefined)}
            onPrevious={
              selectedIndex > 0 ? () => setSelectedId(filtered[selectedIndex - 1].id) : undefined
            }
            onNext={
              selectedIndex >= 0 && selectedIndex < filtered.length - 1
                ? () => setSelectedId(filtered[selectedIndex + 1].id)
                : undefined
            }
            onReviewed={reviewed}
          />
        )}
      </div>
    </DialogScope>
  )
}
