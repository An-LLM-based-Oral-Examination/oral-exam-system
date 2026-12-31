import { createPortal } from 'react-dom'
import { ArrowRight, CircleAlert, Clock3, LogOut, Send } from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { cn } from '@/lib/utils'
import { ds } from '@/design/system'

type ReviewItem = {
  number: number
  section: string
  state: 'saved' | 'draft' | 'missing'
  jump?: () => void
}

type Props = {
  mode: 'advance' | 'submit' | 'leave' | 'submitLeave'
  title: string
  confirmLabel: string
  cancelLabel?: string
  scope?: string
  items?: ReviewItem[]
  warnings?: string[]
  message?: string
  busy: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function ExamActionDialog({ mode, title, confirmLabel, cancelLabel = 'Làm tiếp',
  scope = 'Toàn bài', items = [], warnings = [], message, busy, onCancel, onConfirm }: Props) {
  const leaving = mode === 'leave' || mode === 'submitLeave'
  const pending = items.filter(q => q.state !== 'saved')
  const completeCount = items.length - pending.length
  const draftCount = pending.filter(q => q.state === 'draft').length
  const description = message ?? {
    advance: 'Bạn không thể quay lại phần này. Thời gian còn lại sẽ không được cộng sang phần tiếp theo.',
    submit: 'Sau khi nộp, bạn không thể chỉnh sửa bài làm.',
    leave: 'Thời gian làm bài vẫn tiếp tục chạy khi bạn rời phòng. Bạn có thể quay lại trước khi hết giờ.',
    submitLeave: 'Rời phòng sẽ nộp bài và kết thúc lượt kiểm tra. Bạn không thể quay lại chỉnh sửa.',
  }[mode]
  const Icon = leaving ? LogOut : mode === 'advance' ? ArrowRight : Send
  const missingCount = pending.length - draftCount
  const showWarning = warnings.length > 0
  return createPortal(
    <FormDialog
      titleId="exam-action-title"
      title={title}
      icon={Icon}
      size="sm"
      spacing="custom"
      headerClassName="border-[#d8e6f2] px-4 py-3 [&>div]:items-center [&>div>div]:items-center [&_h2]:leading-tight"
      bodyClassName="bg-white px-4 py-3"
      busy={busy}
      onClose={onCancel}
      footer={
        <DialogFooter variant="calm" className="flex-row flex-wrap justify-end border-[#dce7f1] bg-[#f7fafd] px-4 py-3">
          <button type="button" disabled={busy} className={cn(ds.outlineButton, 'px-3 max-sm:grow')} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            className={cn(leaving ? ds.dangerButton : ds.primaryButton, 'px-3 shadow-sm max-sm:grow')}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-3 text-sm text-[#183b60]">
        {items.length > 0 && (
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-3">
              <strong className="min-w-0 break-words text-[#0f2854]">{scope}</strong>
              <span className="shrink-0 font-semibold text-emerald-800 tabular-nums">
                {completeCount}/{items.length} câu đã lưu
              </span>
            </div>
            <div className="flex h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
              <div className="bg-emerald-600" style={{ width: (100 * completeCount / items.length) + '%' }} />
              <div className="bg-amber-400" style={{ width: (100 * draftCount / items.length) + '%' }} />
            </div>
            {pending.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-medium">
                {draftCount > 0 && <span className="flex items-center gap-1.5 text-amber-900">
                  <span className="size-2 rounded-full bg-amber-400" />Chờ lưu {draftCount}
                </span>}
                {missingCount > 0 && <span className="flex items-center gap-1.5 text-slate-600">
                  <span className="size-2 rounded-full bg-slate-300" />Chưa hoàn thành {missingCount}
                </span>}
              </div>
            )}
            {[...new Set(pending.map(q => q.section))].map(section => (
              <div key={section} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0 break-words text-xs font-semibold">{section}</span>
                <div className="flex flex-wrap gap-1.5">
                  {pending.filter(q => q.section === section).map(q => (
                    <button
                      key={q.number}
                      type="button"
                      disabled={busy || !q.jump}
                      title={q.jump ? 'Quay lại câu ' + q.number : 'Không thể quay lại câu này'}
                      aria-description={q.state === 'draft' ? 'Chờ lưu' : 'Chưa hoàn thành'}
                      onClick={() => { onCancel(); q.jump?.() }}
                      className={cn(
                        'size-9 rounded-lg border font-bold tabular-nums enabled:hover:border-blue-600 focus-visible:outline-2 focus-visible:outline-blue-700 disabled:cursor-not-allowed disabled:opacity-65',
                        q.state === 'draft' ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-slate-300 bg-slate-50 text-slate-700',
                      )}
                    >
                      {q.number}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {showWarning && (
          <div className="flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 leading-5 text-amber-950">
            <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden="true" />
            <div className="space-y-1">{warnings.map((warning, i) => <p key={i}>{warning}</p>)}</div>
          </div>
        )}
        <p className="flex items-start gap-2 leading-5">
          {mode === 'leave' && <Clock3 className="mt-0.5 size-4 shrink-0 text-[#285f99]" aria-hidden="true" />}
          {description}
        </p>
      </div>
    </FormDialog>,
    document.body,
  )
}
