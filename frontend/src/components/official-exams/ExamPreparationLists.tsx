import { useState } from 'react'
import { Eye, Pencil, Trash2 } from 'lucide-react'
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
  selection?: { ids: string[]; eligibleIds: string[]; onToggle: (id: string) => void }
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
    <DividedList as="div" className={fullWidth ? ds.dividedList : 'mt-2 px-4 sm:px-5'}>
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
            'grid min-w-0 cursor-pointer items-center focus-visible:outline-2 focus-visible:outline-[#1C4D8D] md:grid-cols-[minmax(0,1fr)_130px_75px_auto]',
            fullWidth ? cn(ds.dividedListRow, 'gap-3 lg:gap-6') : 'gap-4 border-l-4 border-l-transparent py-4 pr-1 pl-1',
            selectedId === p.id && (fullWidth
              ? 'bg-[#E7F3FB] shadow-[inset_4px_0_0_0_#1C4D8D]'
              : 'border-l-[#1C4D8D] bg-[#E7F3FB]'),
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            {selection && (
              <input
                type="checkbox"
                aria-label={`Chọn bộ đề ${p.setCode}`}
                checked={selection.ids.includes(p.id)}
                disabled={!selection.eligibleIds.includes(p.id)}
                onClick={(e) => e.stopPropagation()}
                onChange={() => selection.onToggle(p.id)}
                className="size-4 shrink-0 accent-[#1C4D8D]"
              />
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
              <p className="mt-1.5 text-sm font-medium wrap-anywhere text-[#1E3A5F]">
                {authorName(p)}
              </p>
            </div>
          </div>
          <div>
            <p className="text-xs text-[#1E3A5F]">
              {p.submittedAt ? 'Thời gian gửi' : 'Tạo bản nháp'}
            </p>
            <p className="mt-1 text-sm font-semibold text-[#0F2854]">
              {preparationDate(p.submittedAt ?? p.generatedAt)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#1E3A5F]">Số câu</p>
            <p className="mt-1 text-sm font-bold text-[#0F2854]">{p.questions.length} câu</p>
          </div>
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
              className={cn(ds.outlineButton, fullWidth && ds.listRowAction, 'justify-self-end')}
              onClick={(e) => {
                e.stopPropagation()
                onSelect(p.id)
              }}
            >
              <Eye className="size-4" />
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
  onDelete,
}: {
  assignments: ExamAuthoringAssignment[]
  structureId: string | null
  locked?: boolean
  onEdit?: (assignment: ExamAuthoringAssignment) => void
  onDelete?: (assignment: ExamAuthoringAssignment) => void
}) {
  const [now] = useState(Date.now)
  const showActions = !locked && Boolean(onEdit || onDelete)
  return (
    <DividedList as="div" className="px-4 sm:px-5">
      {assignments.map((a) => {
        const completedCount = Math.max(a.approved, a.handedOver)
        const linkedPaperCount =
          a.draft + a.pending + a.needsRevision + completedCount + a.rejected
        const canDelete = linkedPaperCount === 0
        const isOutdatedStructure = Boolean(structureId && a.structureId !== structureId)
        return (
          <div
            key={a.id}
            className={cn(
              'grid min-w-0 items-center gap-4 py-4 sm:grid-cols-2',
              showActions
                ? 'lg:grid-cols-[minmax(0,1fr)_135px_90px_135px_minmax(130px,0.7fr)_auto]'
                : 'lg:grid-cols-[minmax(0,1fr)_145px_100px_145px_minmax(130px,0.7fr)]',
            )}
          >
            <div className="min-w-0">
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
              <p className="text-xs text-[#1E3A5F]">Được giao</p>
              <p className="mt-1 text-sm font-bold text-[#0F2854]">{a.setCount} bộ đề</p>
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
            <div>
              <ProgressBar
                value={completedCount}
                max={Math.max(1, a.setCount)}
                aria-label={`Tiến độ ${a.lecturerName}`}
              />
              <p className="mt-2 text-xs font-semibold text-[#1E3A5F]">
                {completedCount}/{a.setCount} đã duyệt · {a.pending} chờ duyệt
                {a.handedOver > 0 ? ` · ${a.handedOver} đã bàn giao` : ''}
              </p>
              <p className="mt-1 text-xs text-[#1E3A5F]">
                {a.draft} nháp · {a.needsRevision} cần sửa · {a.rejected} từ chối
              </p>
            </div>
            {showActions && (
              <div className="flex flex-wrap items-center justify-end gap-1.5">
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
                    className={cn(ds.outlineButton, 'h-9 px-3 text-xs')}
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
                      'h-9 px-3 text-xs disabled:border-[#CBD8E6] disabled:bg-[#F4F7FA] disabled:text-[#1E3A5F] disabled:opacity-45',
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
