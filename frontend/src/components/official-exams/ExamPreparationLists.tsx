import { useState } from 'react'
import { Clock3, Eye, FileText, Pencil, Trash2 } from 'lucide-react'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { preparationDate } from '@/lib/examPreparation'
import { DividedList } from '@/components/common/DividedList'
import { ProgressBar } from '@/components/common/ProgressBar'
import type { ExamAuthoringAssignment, ExamPaper } from '@/types/examPreparation.types'
import { ExamStatusBadge } from './ExamPreparationShared'
export function ExamPaperRows({
  papers,
  structureId,
  selectedId,
  authorName,
  onSelect,
  onEdit,
  onDelete,
  selection,
  incompleteReason,
  fullWidth = false,
}: {
  fullWidth?: boolean
  selection?: { ids: string[]; eligibleIds: string[]; disabledReason?: (paper: ExamPaper) => string; onToggle: (id: string) => void }
  incompleteReason?: (paper: ExamPaper) => string | null
  onEdit?: (id: string) => void
  onDelete?: (paper: ExamPaper) => void
  papers: ExamPaper[]
  structureId: string | null
  selectedId?: string
  authorName: (p: ExamPaper) => string
  onSelect: (id: string) => void
}) {
  return (
    <DividedList as="div" className={cn(ds.rowList, !fullWidth && '@container')}>
      {papers.map((p) => {
        const incompleteLabel = incompleteReason?.(p)
        return (
        <div
          key={p.id}
          role="button"
          tabIndex={0}
          aria-label={`Xem bộ đề ${p.setCode}`}
          onClick={() => onSelect(p.id)}
          onKeyDown={(e) => {
            if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              onSelect(p.id)
            }
          }}
          className={cn(
            'grid min-w-0 cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-[#1C4D8D]',
            ds.dividedListRow,
              fullWidth
                ? 'gap-3 md:grid-cols-[minmax(0,1fr)_130px_75px_auto] lg:gap-6'
                : 'grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 @min-[42rem]:grid-cols-[minmax(0,1fr)_10rem_auto] @min-[42rem]:gap-x-6',
            selectedId === p.id && (fullWidth
              ? 'bg-[#E7F3FB] shadow-[inset_4px_0_0_0_#1C4D8D]'
              : ds.listRowViewing),
            !fullWidth && selectedId !== p.id &&
              (selection?.ids.includes(p.id) ? ds.listRowSelected : ds.listRowHover),
          )}
        >
          <div className={cn('flex min-w-0 items-center gap-3', !fullWidth && 'col-span-2 @min-[42rem]:col-span-1')}>
            {!fullWidth && !selection && (
              <span className={cn(ds.listRowIcon, 'hidden shrink-0 @min-[48rem]:grid')}>
                <FileText className="size-5" aria-hidden="true" />
              </span>
            )}
            {selection && (
              <span
                className="flex w-4 shrink-0 items-center"
                title={selection.disabledReason?.(p) || undefined}
                onClick={(event) => event.stopPropagation()}
              >
                <input
                  type="checkbox"
                  aria-label={`Chọn bộ đề ${p.setCode}`}
                  aria-description={selection.disabledReason?.(p) || undefined}
                  checked={selection.ids.includes(p.id)}
                  disabled={!selection.eligibleIds.includes(p.id)}
                  onChange={() => selection.onToggle(p.id)}
                  className="size-4 rounded border-[#4988C4] text-[#1C4D8D] accent-[#4988C4] focus:ring-[#1C4D8D] disabled:pointer-events-none"
                />
              </span>
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <strong className="text-base wrap-anywhere text-[#0F2854]">{p.setCode}</strong>
                <ExamStatusBadge status={p.status} />
                {incompleteLabel && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#eed39a] bg-[#fff4df] px-2.5 py-1 text-xs font-bold text-[#855209]">
                    {incompleteLabel}
                  </span>
                )}
                {p.structureId !== structureId && (
                  <span className={ds.dangerChip}>Cấu trúc cũ</span>
                )}
                {!p.assignmentId && <span className={ds.dangerChip}>Chưa gắn phân công</span>}
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-[#1E3A5F]">
                <span className="min-w-0 font-medium wrap-anywhere">{authorName(p)}</span>
                {!fullWidth && (
                  <span className="border-l border-[#9EB7D2] pl-2 text-xs font-semibold tabular-nums">
                    {p.questions.length} câu
                  </span>
                )}
              </p>
            </div>
          </div>
          <div>
            <p className="flex items-center gap-1.5 text-xs text-[#1E3A5F]">
              {!fullWidth && <Clock3 className="size-3.5 text-[#1C4D8D]" aria-hidden="true" />}
              {p.submittedAt ? 'Thời gian gửi' : 'Tạo bản nháp'}
            </p>
            <p className="mt-1 text-sm font-semibold text-[#0F2854] tabular-nums">
              {preparationDate(p.submittedAt ?? p.generatedAt)}
            </p>
          </div>
          {fullWidth && (
            <div>
              <p className="text-xs text-[#1E3A5F]">Số câu</p>
              <p className="mt-1 text-sm font-bold text-[#0F2854]">{p.questions.length} câu</p>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            {onEdit && ['DRAFT', 'NEEDS_REVISION'].includes(p.status) && (
              <button
                type="button"
                className={cn(ds.outlineButton, fullWidth && ds.listRowAction)}
                onClick={(e) => {
                  e.stopPropagation()
                  onEdit(p.id)
                }}
              >
                Chỉnh sửa
              </button>
            )}
            {onDelete && ['DRAFT', 'NEEDS_REVISION', 'REJECTED'].includes(p.status) && (
              <button
                type="button"
                className={cn(
                  ds.dangerOutlineButton,
                  fullWidth && ds.listRowAction,
                )}
                onClick={(e) => {
                  e.stopPropagation()
                  onDelete(p)
                }}
              >
                <Trash2 className="size-4" />
                Xóa nháp
              </button>
            )}
            <button
              type="button"
              className={cn(ds.outlineButton, ds.listRowAction, 'justify-self-end')}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(p.id)
              }}
            >
              <Eye className="size-3.5" aria-hidden="true" />
              Xem đề
            </button>
          </div>
        </div>
        )
      })}
    </DividedList>
  )
}
export function ExamAssignmentRows({
  assignments,
  structureId,
  locked = false,
  onEdit,
  onCap,
  onDelete,
}: {
  assignments: ExamAuthoringAssignment[]
  structureId: string | null
  locked?: boolean
  onCap?: (assignment: ExamAuthoringAssignment, count: number) => void
  onEdit?: (assignment: ExamAuthoringAssignment) => void
  onDelete?: (assignment: ExamAuthoringAssignment) => void
}) {
  const [now] = useState(Date.now)
  const showActions = !locked && Boolean(onEdit || onCap || onDelete)
  return (
    <DividedList as="div" className={cn(ds.rowList, '@container')}>
      {assignments.map((a) => {
        const completedCount = Math.max(a.approved, a.handedOver)
        const summary = [
          a.pending && a.pending + ' chờ duyệt',
          a.needsRevision && a.needsRevision + ' cần sửa',
          a.draft && a.draft + ' nháp',
          a.rejected && a.rejected + ' từ chối',
          a.handedOver && a.handedOver + ' đã bàn giao',
        ].filter(Boolean).join(' · ')
        const linkedPaperCount =
          a.draft + a.pending + a.needsRevision + completedCount + a.rejected
        const submittedCount = a.pending + completedCount
        const canDelete = linkedPaperCount === 0
        const isOutdatedStructure = Boolean(structureId && a.structureId !== structureId)
        return (
          <div
            key={a.id}
            className={cn(
              ds.dividedListRow,
              ds.listRowHover,
              'grid min-w-0 items-center gap-3 @sm:grid-cols-2 @min-[58rem]:gap-x-5',
              showActions
                ? '@min-[58rem]:grid-cols-[minmax(0,1fr)_10rem_10rem_minmax(11rem,0.8fr)_auto]'
                : '@min-[58rem]:grid-cols-[minmax(0,1fr)_11rem_11rem_minmax(12rem,0.7fr)]',
            )}
          >
            <div className="min-w-0 @sm:col-span-2 @min-[58rem]:col-span-1">
              <p className="text-base font-bold wrap-anywhere text-[#0F2854]">{a.lecturerName}</p>
              {a.notes && (
                <p className="mt-1 text-sm wrap-anywhere whitespace-pre-wrap text-[#1E3A5F]">
                  {a.notes}
                </p>
              )}
              {a.structureId !== structureId && (
                <span className={cn(ds.dangerChip, 'mt-2')}>Cấu trúc cũ</span>
              )}
            </div>
            <div>
              <p className="text-xs text-[#1E3A5F]">Thời gian phân công</p>
              <p className="mt-1 text-sm font-semibold text-[#0F2854]">
                {preparationDate(a.assignedAt)}
              </p>
            </div>
            <div>
              <p className="text-xs text-[#1E3A5F]">Hạn nộp</p>
              <p
                className={cn(
                  'mt-1 text-sm font-semibold',
                  completedCount < a.setCount && Date.parse(a.deadline) < now
                    ? 'text-[#9f1239]'
                    : 'text-[#0F2854]',
                )}
              >
                {preparationDate(a.deadline)}
              </p>
            </div>
            <div className="min-w-0 @sm:col-span-2 @min-[58rem]:col-span-1">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-1 text-xs font-semibold text-[#1E3A5F]">
                Đã duyệt
                <strong className="text-sm tabular-nums text-[#0F2854]">{completedCount}/{a.setCount} bộ</strong>
              </div>
              <ProgressBar
                value={completedCount}
                max={Math.max(1, a.setCount)}
                aria-label={`Tiến độ ${a.lecturerName}`}
              />
              {summary && <p className="mt-2 text-xs font-medium text-[#1E3A5F]">{summary}</p>}
            </div>
            {showActions && (
              <div className="flex flex-wrap items-center justify-end gap-2 @sm:col-span-2 @min-[58rem]:col-span-1">
                {isOutdatedStructure && onCap && submittedCount > 0 && submittedCount < a.setCount && (
                  <button
                    type="button"
                    className={cn(ds.outlineButton, ds.listRowAction)}
                    onClick={() => onCap(a, submittedCount)}
                  >
                    Chốt {submittedCount} đề đã nộp
                  </button>
                )}
                {onEdit && (
                  <button
                    type="button"
                    aria-label={`Sửa phân công ${a.lecturerName}`}
                    disabled={isOutdatedStructure}
                    title={
                      isOutdatedStructure
                        ? 'Phân công thuộc phiên bản cấu trúc cũ, không thể chỉnh sửa.'
                        : `Sửa phân công ${a.lecturerName}`
                    }
                    className={cn(ds.outlineButton, ds.listRowAction)}
                    onClick={() => onEdit(a)}
                  >
                    <Pencil className="size-3.5" aria-hidden="true" />
                    Sửa
                  </button>
                )}
                {onDelete && (
                  <button
                    type="button"
                    aria-label={`Gỡ phân công ${a.lecturerName}`}
                    disabled={!canDelete}
                    title={
                      canDelete
                        ? `Gỡ phân công ${a.lecturerName}`
                        : `Không thể gỡ vì giảng viên đã tạo ${linkedPaperCount} bộ đề gắn với phân công này`
                    }
                    className={cn(
                      ds.dangerOutlineButton,
                      ds.listRowAction,
                      'disabled:border-[#CBD8E6] disabled:bg-[#F4F7FA] disabled:text-[#1E3A5F] disabled:opacity-45',
                    )}
                    onClick={() => onDelete(a)}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Gỡ
                  </button>
                )}
              </div>
            )}
          </div>
        )
      })}
    </DividedList>
  )
}
