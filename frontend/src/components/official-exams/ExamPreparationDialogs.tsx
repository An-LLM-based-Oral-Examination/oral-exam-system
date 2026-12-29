import { DateField, ClockField } from '@/components/common/DateTimeFields'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Layers, Minus, Pencil, Plus, Save, Send, Settings2, UserRoundPlus, UsersRound, X } from 'lucide-react'
import { FormDialog, DialogFooter } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { TextareaField } from '@/components/common/TextareaField'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { toast } from '@/components/common/toastStore'
import { examPreparationService as service } from '@/services/examPreparation.service'
import { examSetBankService } from '@/services/examSetBank.service'
import type { ExamSetBankItemDto } from '@/types/mf04V3.types'
import { officialExamService } from '@/services/officialExam.service'
import type { OfficialExamSession } from '@/types/officialExam.types'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import {
  getHandedOverSetIds,
  isDeliverable,
  isValidExamDeadline,
  localDateTime,
  preparationError,
} from '@/lib/examPreparation'
import type { AssignedLecturer, LecturerDirectoryItem } from '@/types/lecturerAssignment.types'
import type { CourseClo } from '@/types/courseClo.types'
import type {
  BlueprintInput,
  ExamAuthoringAssignment,
  ExamBlueprint,
  ExamPaper,
  ExamPreparation,
} from '@/types/examPreparation.types'
import { ExamLoadError } from './ExamPreparationShared'
import { ExamReuseField } from './ExamReuseField'
import { NumberStepper } from '@/components/common/NumberStepper'

function BlueprintSliderField({
  id,
  label,
  value,
  onChange,
  error,
  disabled,
  sliderMax,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  error?: string
  disabled: boolean
  sliderMax: number
}) {
  const maximum = id === 'blueprint-follow-up' ? sliderMax : Math.max(sliderMax, Number(value) || 1)
  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className={fieldLabelClass(Boolean(error))}>
          {label}
        </label>
        <input
          id={id}
          type="number"
          min={1}
          step={1}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(
            ds.field,
            'h-10 w-16 shrink-0 px-2 text-center tabular-nums disabled:bg-[#EEF3F8] disabled:text-[#1E3A5F]',
            error && fieldInvalidClass,
          )}
        />
      </div>
      <input
        type="range"
        min={1}
        max={maximum}
        step={1}
        disabled={disabled}
        aria-label={`${label} thanh trượt`}
        value={Math.min(maximum, Math.max(1, Number(value) || 1))}
        onChange={(e) => onChange(e.target.value)}
        className="mt-3 h-2 w-full cursor-pointer accent-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45"
      />
      <div id={`${id}-error`}>
        <FieldError message={error} />
      </div>
    </div>
  )
}
const validNumber = (value: string, min: number) =>
  value.trim() !== '' &&
  Number.isInteger(Number(value)) &&
  Number(value) >= min &&
  Number(value) <= 2147483647

export function ExamBlueprintDialog({
  sessionId,
  session,
  current,
  clos,
  locked,
  hasActivePapers = false,
  initialEditing,
  onClose,
  onSaved,
  onSavedAndAssign,
  reusePercent: initialReusePercent = 30,
  requiredSetCount,
}: {
  sessionId: string
  session?: OfficialExamSession
  current?: ExamBlueprint
  clos: CourseClo[]
  locked: boolean
  hasActivePapers?: boolean
  initialEditing?: boolean
  onClose: () => void
  onSaved: () => void
  onSavedAndAssign?: (updatedInPlace: boolean, structureId: string) => void
  reusePercent?: number
  requiredSetCount?: number
}) {
  const activeClos = clos.filter((c) => c.isActive)
  const [editing, setEditing] = useState(initialEditing ?? !current)
  const [reusePercent, setReusePercent] = useState(initialReusePercent)
  const [form, setForm] = useState({
    name: current?.name ?? (session?.title ? `Cấu trúc ${session.title}` : ''),
    durationMinutes: String(current?.durationMinutes ?? 30),
    easyCount: String(current?.easyCount ?? 1),
    mediumCount: String(current?.mediumCount ?? 3),
    hardCount: String(current?.hardCount ?? 1),
  })
  const [cloIds, setCloIds] = useState<string[]>(
    current && current.cloIds.length > 0 ? current.cloIds : activeClos.map((c) => c.id),
  )
  const [closExpanded, setClosExpanded] = useState(false)
  const [followUp, setFollowUp] = useState(session?.hasFollowUp ?? false)
  const [followUpCount, setFollowUpCount] = useState(String(session?.maxFollowUpQuestions || 2))
  const [picker, setPicker] = useState(false)
  const [draftClos, setDraftClos] = useState<string[]>([])
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const assignAfterSaveRef = useRef(false)
  const total = Number(form.easyCount) + Number(form.mediumCount) + Number(form.hardCount)
  function update(key: keyof typeof form, value: string) {
    setForm((f) => ({ ...f, [key]: value }))
    setErrors((e) => ({ ...e, [key]: '', distribution: '' }))
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (pending.current || locked) return
    const next: Record<string, string> = {}
    if (!form.name.trim() || form.name.length > 200)
      next.name = 'Nhập tên cấu trúc, tối đa 200 ký tự.'
    if (!validNumber(form.durationMinutes, 5) || Number(form.durationMinutes) > 180)
      next.durationMinutes = 'Thời gian làm bài phải từ 5 đến 180 phút.'
    for (const key of ['easyCount', 'mediumCount', 'hardCount'] as const)
      if (!validNumber(form[key], 0))
        next[key] = 'Nhập số nguyên hợp lệ.'
    if (!Number.isInteger(total) || total < 1 || total > 20)
      next.distribution = 'Tổng số câu phải là số nguyên từ 1 đến 20.'
    if (!cloIds.length || cloIds.some((id) => !activeClos.some((c) => c.id === id)))
      next.clos = 'Chọn ít nhất một CLO đang hoạt động của môn học.'
    if (session && followUp && (!validNumber(followUpCount, 1) || Number(followUpCount) > 5))
      next.followUp = 'Số câu hỏi phụ phải từ 1 đến 5.'
    setErrors(next)
    if (Object.keys(next).length) {
      assignAfterSaveRef.current = false
      return
    }
    pending.current = true
    setBusy(true)
    setError('')
    const requestUpdateInPlace = Boolean(current && !hasActivePapers)
    const input: BlueprintInput = {
      name: form.name.trim(),
      totalQuestions: total,
      durationMinutes: Number(form.durationMinutes),
      easyCount: Number(form.easyCount),
      mediumCount: Number(form.mediumCount),
      hardCount: Number(form.hardCount),
      cloIds,
      reusePercent,
      ...(current ? { updateInPlace: requestUpdateInPlace } : {}),
    }
    try {
      if (
        session &&
        (followUp !== session.hasFollowUp ||
          (followUp && Number(followUpCount) !== session.maxFollowUpQuestions))
      ) {
        await officialExamService.configureFollowUp(sessionId, {
          hasFollowUp: followUp,
          maxFollowUpQuestions: followUp
            ? Number(followUpCount)
            : session.maxFollowUpQuestions || 2,
        })
      }
      const result = await service.configure(sessionId, input)
      const actualUpdatedInPlace = Boolean(result?.updatedInPlace)
      toast.success(
        actualUpdatedInPlace
          ? 'Đã cập nhật cấu trúc đề thi.'
          : current
            ? 'Đã tạo phiên bản cấu trúc đề thi mới.'
            : 'Đã lưu cấu trúc đề thi.',
      )
      if (assignAfterSaveRef.current && onSavedAndAssign) {
        assignAfterSaveRef.current = false
        onSavedAndAssign(actualUpdatedInPlace, result.structureId)
      } else {
        onSaved()
        onClose()
      }
    } catch (failure) {
      assignAfterSaveRef.current = false
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  async function saveReuse() {
    if (pending.current || locked) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await service.updateReuse(sessionId, reusePercent)
      toast.success('Đã cập nhật tỷ lệ tái sử dụng.')
      onSaved()
    } catch (failure) {
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <>
      <FormDialog
        title={editing ? 'Cấu hình đề thi' : 'Cấu trúc đề thi'}
        spacing="custom"
        eyebrow={session?.title ?? 'Chuẩn bị đề thi'}
        icon={Settings2}
        size="2xl"
        busy={busy}
        onClose={onClose}
        footer={
          editing && !locked ? (
            onSavedAndAssign ? (
              <DialogFooter key="blueprint-edit-assign-footer">
                <button
                  key="blueprint-cancel"
                  type="button"
                  className={ds.outlineButton}
                  disabled={busy}
                  onClick={onClose}
                >
                  Hủy
                </button>
                <button
                  key="blueprint-save"
                  type="submit"
                  form="exam-blueprint"
                  className={ds.outlineButton}
                  disabled={busy}
                  onClick={() => {
                    assignAfterSaveRef.current = false
                  }}
                >
                  <Save className="size-4" />
                  {busy ? 'Đang lưu…' : 'Lưu cấu trúc'}
                </button>
                <button
                  key="blueprint-save-assign"
                  type="submit"
                  form="exam-blueprint"
                  className={ds.primaryButton}
                  disabled={busy}
                  onClick={() => {
                    assignAfterSaveRef.current = true
                  }}
                >
                  <UsersRound className="size-4" />
                  {busy ? 'Đang lưu…' : 'Lưu & Giao giảng viên ngay'}
                </button>
              </DialogFooter>
            ) : (
              <SubmitDialogFooter
                key="blueprint-edit-footer"
                form="exam-blueprint"
                label="Lưu cấu trúc"
                busyLabel="Đang lưu…"
                busy={busy}
                icon={Save}
                onCancel={onClose}
              />
            )
          ) : (
            <DialogFooter key="blueprint-view-footer">
              {!locked && (
                <button
                  key="blueprint-start-edit"
                  type="button"
                  className={
                    reusePercent !== initialReusePercent ? ds.outlineButton : ds.primaryButton
                  }
                  disabled={busy}
                  onClick={(event) => {
                    event.preventDefault()
                    setEditing(true)
                  }}
                >
                  {hasActivePapers ? 'Tạo phiên bản mới' : 'Chỉnh sửa cấu trúc'}
                </button>
              )}
              {!locked && current && reusePercent !== initialReusePercent && (
                <button
                  key="blueprint-save-reuse"
                  type="button"
                  className={ds.primaryButton}
                  disabled={busy}
                  onClick={() => void saveReuse()}
                >
                  <Save className="size-4" />
                  {busy ? 'Đang lưu…' : 'Lưu thay đổi'}
                </button>
              )}
            </DialogFooter>
          )
        }
      >
        {!editing || locked ? (
          <div className="space-y-3">
            <section className="min-w-0 space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-3.5">
              {current && (
                <>
                  <div className="grid grid-cols-3 gap-3">
                    {[
                      { label: 'Số câu mỗi đề', value: current.totalQuestions, unit: 'câu' },
                      { label: 'Thời gian làm bài', value: current.durationMinutes, unit: 'phút' },
                      {
                        label: 'Phạm vi CLO',
                        value: current.cloIds.length > 0 ? current.cloIds.length : 'Bất kỳ',
                        unit: current.cloIds.length > 0 ? 'CLO' : 'CLO hoạt động',
                      },
                    ].map((item) => (
                      <div
                        key={item.label}
                        className="min-w-0 rounded-xl border border-[#7AA9D8] bg-[linear-gradient(145deg,#edf7fd_0%,#d4e9f8_100%)] p-3"
                      >
                        <p className="text-xs font-semibold text-[#1E3A5F]">{item.label}</p>
                        <p className="mt-1 text-xl font-bold text-[#1C4D8D] tabular-nums">
                          {item.value}{' '}
                          <span className="text-xs font-medium text-[#1E3A5F]">{item.unit}</span>
                        </p>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-[#CBD8E6] pt-3">
                    <p className={fieldLabelClass()}>Phân bổ độ khó</p>
                    <div className="mt-2 grid grid-cols-3 gap-3">
                      {[
                        {
                          label: 'Dễ',
                          value: current.easyCount,
                          color: cn(
                            'border-[#6BBF9B] text-[#14765e]',
                            'bg-[linear-gradient(145deg,#f1faf6_0%,#e0f2e8_100%)]',
                          ),
                        },
                        {
                          label: 'Trung bình',
                          value: current.mediumCount,
                          color: cn(
                            'border-[#D9AF5B] text-[#855209]',
                            'bg-[linear-gradient(145deg,#fffbf1_0%,#fbefcf_100%)]',
                          ),
                        },
                        {
                          label: 'Khó',
                          value: current.hardCount,
                          color: cn(
                            'border-[#DF8EB8] text-[#b8344b]',
                            'bg-[linear-gradient(145deg,#fff5f9_0%,#fbe5ef_100%)]',
                          ),
                        },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className={cn(
                            'flex min-w-0 flex-wrap items-center justify-between gap-1 rounded-xl border px-3 py-2 text-sm',
                            item.color,
                          )}
                        >
                          <span className="font-semibold">{item.label}</span>
                          <span className="font-bold whitespace-nowrap tabular-nums">
                            {item.value} câu
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
              {session && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#CBD8E6] pt-3">
                  <span className="text-sm font-semibold text-[#1E3A5F]">Câu hỏi phụ</span>
                  <span
                    className={cn(
                      'rounded-full border border-current/25 px-3 py-1 text-xs font-bold',
                      session.hasFollowUp
                        ? 'bg-[#E8F8F3] text-[#14765e]'
                        : 'bg-[#eef2f6] text-[#1E3A5F]',
                    )}
                  >
                    {session.hasFollowUp
                      ? `Tối đa ${session.maxFollowUpQuestions} câu`
                      : 'Không sử dụng'}
                  </span>
                </div>
              )}
            </section>
            <section className="rounded-2xl border border-[#9EB7D2] bg-white p-3.5">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-bold text-[#0F2854]">
                  Nội dung các CLO ·{' '}
                  {cloIds.length > 0 ? `${cloIds.length} CLO` : 'Bất kỳ CLO hoạt động'}
                </p>
                <button
                  type="button"
                  className="shrink-0 text-sm font-bold text-[#1C4D8D] enabled:hover:underline"
                  aria-expanded={closExpanded}
                  aria-controls="blueprint-clo-details"
                  disabled={!cloIds.length}
                  onClick={() => setClosExpanded((v) => !v)}
                >
                  {closExpanded ? 'Thu gọn' : 'Xem thêm'}
                </button>
              </div>
              {closExpanded && (
                <ul id="blueprint-clo-details" className="mt-3 space-y-3">
                  {clos
                    .filter((c) => cloIds.includes(c.id))
                    .map((c) => (
                      <li
                        key={c.id}
                        className="rounded-xl border border-[#CBD8E6] bg-white p-3 text-sm"
                      >
                        <span className={ds.infoChip}>{c.cloCode}</span>
                        <p className="mt-2 leading-relaxed wrap-anywhere text-[#0F2854]">
                          {c.description}
                        </p>
                      </li>
                    ))}
                </ul>
              )}
            </section>
          </div>
        ) : (
          <form
            id="exam-blueprint"
            noValidate
            onSubmit={(event) => void save(event)}
            className="min-w-0 space-y-3"
          >
            {current &&
              (hasActivePapers ? (
                <div
                  role="status"
                  className="rounded-xl border border-[#f3d19a] bg-[#fff8eb] px-3.5 py-2.5 text-sm leading-relaxed text-[#855209]"
                >
                  Đợt thi đã có bộ đề đang soạn hoặc đã gửi duyệt. Lưu thay đổi sẽ{' '}
                  <strong>tạo phiên bản cấu trúc mới</strong>; các phân công và bộ đề cũ giữ
                  nguyên cấu trúc trước đó, còn bàn giao chỉ sử dụng phiên bản mới nhất.
                </div>
              ) : (
                <div
                  role="status"
                  className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5 text-sm leading-relaxed text-[#1E3A5F]"
                >
                  Chưa có bộ đề nào thuộc cấu trúc hiện tại. Thay đổi sẽ{' '}
                  <strong>cập nhật trực tiếp</strong> cấu trúc hiện hành mà không làm ảnh hưởng
                  các phân công giảng viên đã giao.
                </div>
              ))}
            <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
              <div className="min-w-0">
                <label htmlFor="blueprint-name" className={fieldLabelClass(Boolean(errors.name))}>
                  Tên cấu trúc
                </label>
                <input
                  id="blueprint-name"
                  className={cn(ds.field, 'mt-1.5 h-10', errors.name && fieldInvalidClass)}
                  value={form.name}
                  maxLength={200}
                  onChange={(e) => update('name', e.target.value)}
                  aria-invalid={Boolean(errors.name)}
                  placeholder="Nhập tên cấu trúc đề thi"
                />
                <FieldError message={errors.name} />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="blueprint-duration"
                  className={fieldLabelClass(Boolean(errors.durationMinutes))}
                >
                  Thời gian làm bài
                </label>
                <div className="mt-1.5">
                  <NumberStepper
                    id="blueprint-duration"
                    label="Thời gian làm bài"
                    value={form.durationMinutes}
                    min={5}
                    max={180}
                    unit="phút"
                    disabled={busy}
                    onChange={(v) => update('durationMinutes', v)}
                    invalid={Boolean(errors.durationMinutes)}
                  />
                </div>
                <FieldError message={errors.durationMinutes} />
              </div>
            </div>
            {session && (
              <section className="space-y-3 rounded-2xl border border-[#9EB7D2] bg-white p-3.5">
                <div className="grid items-center gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    role="switch"
                    aria-label="Câu hỏi phụ"
                    aria-checked={followUp}
                    disabled={busy}
                    onClick={() => {
                      setFollowUp((v) => !v)
                      setErrors((v) => ({ ...v, followUp: '' }))
                    }}
                    className="flex h-10 items-center justify-between gap-3 rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-bold text-[#0F2854] transition-colors enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:opacity-60"
                  >
                    Câu hỏi phụ
                    <span
                      aria-hidden="true"
                      className={cn(
                        'relative h-6 w-11 shrink-0 rounded-full transition-colors',
                        followUp ? 'bg-[#16836a]' : 'bg-[#64748b]',
                      )}
                    >
                      <span
                        className={cn(
                          'absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform motion-reduce:transition-none',
                          followUp && 'translate-x-5',
                        )}
                      />
                    </span>
                  </button>
                  <BlueprintSliderField
                    id="blueprint-follow-up"
                    label="Số câu phụ tối đa"
                    value={followUpCount}
                    sliderMax={5}
                    disabled={!followUp || busy}
                    onChange={(v) => {
                      setFollowUpCount(v)
                      setErrors((e) => ({ ...e, followUp: '' }))
                    }}
                    error={errors.followUp}
                  />
                </div>
              </section>
            )}
            <div className="rounded-2xl border border-[#9EB7D2] bg-white p-3.5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <p className={fieldLabelClass(Boolean(errors.distribution))}>Phân bổ độ khó</p>
                <span className="text-xs font-bold text-[#1C4D8D]">
                  {Number.isFinite(total) ? total : 0} câu
                </span>
              </div>
              <div className="mt-2 grid w-full grid-cols-3 gap-x-3 sm:gap-x-8">
                {(
                  [
                    { key: 'easyCount', label: 'Dễ' },
                    { key: 'mediumCount', label: 'Trung bình' },
                    { key: 'hardCount', label: 'Khó' },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="min-w-0 first:justify-self-start last:justify-self-end nth-2:justify-self-center"
                  >
                    <label className="grid min-w-0 grid-cols-[minmax(0,max-content)_auto] items-center gap-1.5">
                      <span
                        aria-hidden="true"
                        className="invisible col-start-1 row-start-1 text-sm font-bold"
                      >
                        Trung bình:
                      </span>
                      <span className="col-start-1 row-start-1 text-sm font-bold text-[#0F2854]">
                        {item.label}:
                      </span>
                      <input
                        id={`blueprint-${item.key}`}
                        type="number"
                        min={0}
                        step={1}
                        value={form[item.key]}
                        disabled={busy}
                        onChange={(e) => update(item.key, e.target.value)}
                        aria-invalid={Boolean(errors[item.key] || errors.distribution)}
                        aria-describedby={
                          errors[item.key]
                            ? `blueprint-${item.key}-error`
                            : errors.distribution
                              ? 'blueprint-distribution-error'
                              : undefined
                        }
                        className={cn(
                          ds.field,
                          'min-h-9 w-10 min-w-0 shrink px-1 text-center tabular-nums sm:w-16',
                          (errors[item.key] || errors.distribution) && fieldInvalidClass,
                        )}
                      />
                    </label>
                    <div id={`blueprint-${item.key}-error`}>
                      <FieldError message={errors[item.key]} />
                    </div>
                  </div>
                ))}
              </div>
              <div id="blueprint-distribution-error">
                <FieldError message={errors.distribution} />
              </div>
            </div>
            <div>
              <div
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-[#F4FBFD] p-3.5',
                  errors.clos ? 'border-[#c2415b]' : 'border-[#9EB7D2]',
                )}
              >
                <div>
                  <p className="text-sm font-bold text-[#0F2854]">Đã chọn {cloIds.length} CLO</p>
                  <p className="mt-1 text-xs text-[#1E3A5F]">Giới hạn phạm vi câu hỏi của đề.</p>
                </div>
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => {
                    setDraftClos(cloIds.filter((id) => activeClos.some((c) => c.id === id)))
                    setPicker(true)
                  }}
                >
                  <Layers className="size-4" />
                  Chọn CLO
                </button>
                {cloIds.length > 0 && (
                  <button
                    type="button"
                    className="text-sm font-bold text-[#1C4D8D] hover:underline"
                    aria-expanded={closExpanded}
                    aria-controls="blueprint-selected-clos"
                    onClick={() => setClosExpanded((v) => !v)}
                  >
                    {closExpanded ? 'Thu gọn' : 'Xem thêm'}
                  </button>
                )}
                {cloIds.length > 0 && closExpanded && (
                  <div id="blueprint-selected-clos" className="flex w-full flex-wrap gap-2">
                    {clos
                      .filter((clo) => cloIds.includes(clo.id))
                      .map((clo) => (
                        <span
                          key={clo.id}
                          className={cn(ds.infoChip, 'gap-1 bg-white pr-1 whitespace-nowrap')}
                        >
                          {clo.cloCode}
                          <button
                            type="button"
                            aria-label={`Bỏ ${clo.cloCode}`}
                            disabled={busy}
                            onClick={() => {
                              setCloIds((ids) => ids.filter((id) => id !== clo.id))
                              setErrors((errors) => ({ ...errors, clos: '' }))
                            }}
                            className="flex size-6 items-center justify-center rounded-full text-[#1E3A5F] enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#1C4D8D]"
                          >
                            <X className="size-3.5" aria-hidden="true" />
                          </button>
                        </span>
                      ))}
                  </div>
                )}
              </div>
              <FieldError message={errors.clos} />
            </div>
            <ExamReuseField
              sessionId={sessionId}
              input={{
                name: form.name,
                totalQuestions: total,
                durationMinutes: Number(form.durationMinutes),
                easyCount: Number(form.easyCount),
                mediumCount: Number(form.mediumCount),
                hardCount: Number(form.hardCount),
                cloIds,
              }}
              value={reusePercent}
              onChange={setReusePercent}
              disabled={busy}
              requiredSetCount={requiredSetCount}
            />
            {error && <ExamLoadError message={error} />}
          </form>
        )}
        {!editing && current && (
          <div className="mt-3 space-y-3">
            <ExamReuseField
              sessionId={sessionId}
              input={current}
              value={reusePercent}
              onChange={setReusePercent}
              disabled={busy || locked}
              requiredSetCount={requiredSetCount}
            />
            {error && <ExamLoadError message={error} />}
          </div>
        )}
      </FormDialog>
      {picker && (
        <FormDialog
          title="Chọn CLO"
          eyebrow="Cấu trúc đề thi"
          icon={Layers}
          size="lg"
          nested
          onClose={() => setPicker(false)}
          maxHeight="max-h-[min(90dvh,760px)]"
          bodyClassName="bg-[#F8FBFD] p-0 sm:p-0"
          headerExtra={
            <span
              className={cn(
                ds.sectionBadge,
                'shrink-0 whitespace-nowrap',
                draftClos.length === 0 && 'border-[#efc8cc] bg-[#fff2f3] text-[#a93d48]',
              )}
            >
              {draftClos.length}/{activeClos.length} CLO
            </span>
          }
          beforeBody={
            <div className="shrink-0 space-y-1 border-b border-[#9EB7D2] bg-[#F4FBFD] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm font-semibold text-[#0F2854]">
                  Chọn CLO để giới hạn phạm vi câu hỏi của đề.
                </p>
                <button
                  type="button"
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1E3A5F] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-white disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none"
                  disabled={!activeClos.length || busy}
                  onClick={() =>
                    setDraftClos(
                      activeClos.every((clo) => draftClos.includes(clo.id))
                        ? []
                        : activeClos.map((clo) => clo.id),
                    )
                  }
                >
                  {activeClos.length > 0 &&
                  activeClos.every((clo) => draftClos.includes(clo.id)) ? (
                    <X className="size-3.5" aria-hidden="true" />
                  ) : (
                    <Check className="size-3.5" aria-hidden="true" />
                  )}
                  {activeClos.length > 0 && activeClos.every((clo) => draftClos.includes(clo.id))
                    ? 'Bỏ chọn'
                    : 'Chọn tất cả'}
                </button>
              </div>
              {draftClos.length === 0 && (
                <div role="alert">
                  <FieldError message="Chọn ít nhất một CLO đang hoạt động của môn học." />
                </div>
              )}
            </div>
          }
          footer={
            <DialogFooter className="bg-white">
              <button type="button" className={ds.outlineButton} onClick={() => setPicker(false)}>
                Hủy
              </button>
              <button
                type="button"
                className={ds.primaryButton}
                disabled={!draftClos.length}
                onClick={() => {
                  setCloIds(draftClos)
                  setErrors((e) => ({ ...e, clos: '' }))
                  setPicker(false)
                }}
              >
                Xác nhận lựa chọn
              </button>
            </DialogFooter>
          }
        >
          {activeClos.length ? (
            <ul className="space-y-2 p-3.5 sm:p-3.5">
              {activeClos.map((c) => (
                <li key={c.id}>
                  <label
                    className={cn(
                      'relative flex cursor-pointer items-start gap-2.5 overflow-hidden rounded-xl border px-3.5 py-3 transition motion-reduce:transition-none',
                      draftClos.includes(c.id)
                        ? 'border-[#4988C4] bg-[#EDF7FC]'
                        : 'border-[#7290B0] bg-white hover:border-[#4988C4] hover:bg-[#F8FBFD]',
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-1 size-4 shrink-0 rounded border-[#4988C4] accent-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
                      checked={draftClos.includes(c.id)}
                      onChange={(e) =>
                        setDraftClos((ids) =>
                          e.target.checked ? [...ids, c.id] : ids.filter((id) => id !== c.id),
                        )
                      }
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex rounded-lg border border-[#9EB7D2] bg-white px-2 py-0.5 font-mono text-xs font-bold text-[#1C4D8D]">
                          {c.cloCode}
                        </span>
                        <span className="text-xs text-[#1E3A5F]">
                          Bloom mục tiêu: {c.bloomLevel}
                        </span>
                      </div>
                      <p className="mt-1.5 text-sm leading-6 wrap-anywhere text-[#0F2854]">
                        {c.description}
                      </p>
                    </div>
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-5">
              <EmptyState
                title="Chưa có CLO đang hoạt động"
                description="Bổ sung CLO trong chi tiết môn học trước khi cấu hình đề."
              />
            </div>
          )}
        </FormDialog>
      )}
    </>
  )
}

function normalizeLecturerSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLocaleLowerCase('vi-VN')
}

function matchesQuickLecturerQuery(row: LecturerDirectoryItem, rawQuery: string) {
  const trimmed = rawQuery.trim()
  if (!trimmed) return true
  const lower = trimmed.toLocaleLowerCase('vi-VN')
  const haystack = `${row.fullName} ${row.email}`.toLocaleLowerCase('vi-VN')
  if (haystack.includes(lower)) return true
  return normalizeLecturerSearchText(haystack).includes(normalizeLecturerSearchText(trimmed))
}

function QuickCourseLecturerAssignDialog({
  offeringId,
  courseCode,
  existingLecturerIds,
  onClose,
  onAssigned,
}: {
  offeringId: string
  courseCode: string
  existingLecturerIds: string[]
  onClose: () => void
  onAssigned: () => void
}) {
  const [directory, setDirectory] = useState<LecturerDirectoryItem[]>()
  const [remoteSearch, setRemoteSearch] = useState<{
    query: string
    items: LecturerDirectoryItem[]
    error: string
  } | null>(null)
  const [searchText, setSearchText] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const trimmedQuery = searchText.trim()

  useEffect(() => {
    const controller = new AbortController()
    void lecturerAssignmentService
      .search(offeringId, '', controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setDirectory(rows)
          setLoadError('')
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(preparationError(failure))
      })
    return () => controller.abort()
  }, [offeringId, retry])

  useEffect(() => {
    if (trimmedQuery.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void lecturerAssignmentService
        .search(offeringId, trimmedQuery, controller.signal)
        .then((rows) => {
          if (!controller.signal.aborted) {
            setRemoteSearch({ query: trimmedQuery, items: rows, error: '' })
          }
        })
        .catch((failure) => {
          if (!controller.signal.aborted) {
            setRemoteSearch({
              query: trimmedQuery,
              items: [],
              error: preparationError(failure),
            })
          }
        })
    }, 250)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [offeringId, trimmedQuery, retry])

  const existingSet = new Set(existingLecturerIds)
  const matchedRemote =
    trimmedQuery.length >= 2 && remoteSearch?.query === trimmedQuery ? remoteSearch : null
  const searching = trimmedQuery.length >= 2 && matchedRemote === null
  const effectiveSearchError = matchedRemote ? matchedRemote.error : loadError
  const sourceItems =
    matchedRemote && !matchedRemote.error
      ? matchedRemote.items
      : (directory ?? []).filter((item) => matchesQuickLecturerQuery(item, trimmedQuery))
  const available = sourceItems.filter((item) => !existingSet.has(item.id))
  const activeSelectedIds = selectedIds.filter((id) => !existingSet.has(id))
  const allVisibleSelected =
    available.length > 0 && available.every((item) => activeSelectedIds.includes(item.id))

  function toggleOne(id: string) {
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    )
    setSaveError('')
  }

  function toggleAllVisible() {
    setSelectedIds((current) => {
      if (allVisibleSelected) {
        const visibleSet = new Set(available.map((item) => item.id))
        return current.filter((id) => !visibleSet.has(id))
      }
      return [...new Set([...current, ...available.map((item) => item.id)])]
    })
    setSaveError('')
  }

  async function submit() {
    if (pending.current || activeSelectedIds.length === 0) return
    pending.current = true
    setBusy(true)
    setSaveError('')
    try {
      const mergedIds = [...new Set([...existingLecturerIds, ...activeSelectedIds])]
      await lecturerAssignmentService.sync(offeringId, mergedIds)
      toast.success(`Đã phân công ${activeSelectedIds.length} giảng viên vào môn ${courseCode}.`)
      onAssigned()
      onClose()
    } catch (failure) {
      setSaveError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title="Phân công giảng viên vào môn học"
      eyebrow={courseCode}
      icon={UserRoundPlus}
      size="sm"
      nested
      busy={busy}
      onClose={onClose}
      footer={
        <DialogFooter className="bg-white">
          <button type="button" className={ds.outlineButton} disabled={busy} onClick={onClose}>
            Hủy
          </button>
          <button
            type="button"
            className={ds.primaryButton}
            disabled={busy || activeSelectedIds.length === 0 || (Boolean(loadError) && !matchedRemote)}
            onClick={() => void submit()}
          >
            <UserRoundPlus className="size-4" aria-hidden="true" />
            {busy
              ? 'Đang lưu…'
              : activeSelectedIds.length > 0
                ? `Phân công ${activeSelectedIds.length} giảng viên`
                : 'Phân công giảng viên'}
          </button>
        </DialogFooter>
      }
    >
      <div className="space-y-3">
        <label className="block">
          <span className={fieldLabelClass(Boolean(effectiveSearchError))}>Tìm giảng viên</span>
          <input
            type="text"
            maxLength={100}
            value={searchText}
            disabled={busy}
            onChange={(e) => {
              const nextValue = e.target.value
              setSearchText(nextValue)
              if (nextValue.trim() !== trimmedQuery) {
                setRemoteSearch(null)
              }
            }}
            placeholder="Lọc theo tên hoặc email giảng viên"
            className={cn(ds.field, 'mt-1.5')}
          />
        </label>
        {effectiveSearchError ? (
          <ExamLoadError
            message={effectiveSearchError}
            onRetry={() => {
              setRemoteSearch(null)
              setRetry((n) => n + 1)
            }}
          />
        ) : !directory && !matchedRemote ? (
          <LoadingState label="Đang tải danh sách giảng viên…" />
        ) : searching && available.length === 0 ? (
          <LoadingState label="Đang tìm giảng viên…" />
        ) : available.length > 0 ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-[#1E3A5F]">
                {available.length} giảng viên khả dụng
                {activeSelectedIds.length > 0 ? ` · Đã chọn ${activeSelectedIds.length}` : ''}
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={toggleAllVisible}
                className="inline-flex items-center gap-1 rounded-lg border border-[#4988C4] bg-[#F4FBFD] px-2.5 py-1 text-xs font-bold text-[#1C4D8D] enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
              >
                {allVisibleSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
              </button>
            </div>
            <div className="max-h-60 space-y-1.5 overflow-y-auto">
              {available.map((item) => {
                const checked = activeSelectedIds.includes(item.id)
                return (
                  <label
                    key={item.id}
                    className={cn(
                      'flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 transition',
                      checked
                        ? 'border-[#4988C4] bg-[#EDF7FC]'
                        : 'border-[#9EB7D2] bg-white hover:border-[#4988C4]',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={busy}
                      onChange={() => toggleOne(item.id)}
                      className="size-4 shrink-0 accent-[#1C4D8D]"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold wrap-anywhere text-[#0F2854]">
                        {item.fullName}
                      </span>
                      <span className="block text-xs wrap-anywhere text-[#1E3A5F]">
                        {item.email}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          </div>
        ) : (
          <EmptyState
            compact
            title={
              trimmedQuery
                ? 'Không tìm thấy giảng viên phù hợp chưa được phân công'
                : 'Không còn giảng viên khả dụng chưa được phân công'
            }
            description={
              trimmedQuery
                ? 'Thử nhập từ khóa khác hoặc xóa bộ lọc để xem toàn bộ danh sách giảng viên.'
                : 'Tất cả giảng viên đang hoạt động đã được gán vào môn học trong học kỳ này.'
            }
          />
        )}
        {saveError && <ExamLoadError message={saveError} />}
      </div>
    </FormDialog>
  )
}

export function ExamAssignmentDialog({
  preparation,
  blueprint,
  offeringId,
  onClose,
  onSaved,
}: {
  preparation: ExamPreparation
  blueprint?: ExamBlueprint
  offeringId?: string
  onClose: () => void
  onSaved: () => void
}) {
  const [lecturers, setLecturers] = useState<AssignedLecturer[]>()
  const [loadError, setLoadError] = useState('')
  const [retry, setRetry] = useState(0)
  const [courseAssignOpen, setCourseAssignOpen] = useState(false)
  const [selection, setSelection] = useState<Record<string, string>>({})
  const [deadline, setDeadline] = useState(localDateTime(preparation.deadline))
  const [notes, setNotes] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    if (!offeringId) return
    const controller = new AbortController()
    void lecturerAssignmentService
      .assignments(offeringId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setLecturers([
            ...new Map(
              rows.filter((row) => row.isActive).map((row) => [row.lecturerId, row]),
            ).values(),
          ])
          setLoadError('')
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) setLoadError(preparationError(failure))
      })
    return () => controller.abort()
  }, [offeringId, retry])
  const candidates = (lecturers ?? []).filter(
    (l) =>
      !preparation.assignments.some(
        (a) => a.structureId === preparation.examStructureId && a.lecturerId === l.lecturerId,
      ),
  )
  const selected = Object.keys(selection)
  const assigned = preparation.assignments.filter(
    (a) => a.structureId === preparation.examStructureId,
  )
  const assignedCount = assigned.reduce((sum, a) => sum + a.setCount, 0)
  const selectedCount = selected.reduce((sum, id) => sum + (Number(selection[id]) || 0), 0)
  async function save(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    const next: Record<string, string> = {}
    if (!selected.length || selected.some((id) => !candidates.some((l) => l.lecturerId === id)))
      next.lecturer = 'Vui lòng chọn giảng viên được phân công môn học.'
    for (const id of selected)
      if (!validNumber(selection[id], 1)) next[id] = 'Nhập số bộ đề lớn hơn 0.'
    if (!preparation.examStructureId) next.lecturer = 'Cấu hình đề thi trước khi phân công.'
    if (notes.length > 2000) next.notes = 'Ghi chú tối đa 2000 ký tự.'
    const due = new Date(deadline)
    if (!isValidExamDeadline(deadline, preparation.deadline))
      next.deadline = 'Hạn nộp phải ở tương lai và không sau hạn bàn giao.'
    setErrors(next)
    if (Object.keys(next).length) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await service.assignBatch(preparation.sessionId, {
        lecturers: selected.map((lecturerId) => ({
          lecturerId,
          setCount: Number(selection[lecturerId]),
        })),
        structureId: preparation.examStructureId!,
        deadline: due.toISOString(),
        notes: notes.trim(),
      })
      toast.success('Đã phân công soạn đề.')
      onSaved()
      onClose()
    } catch (failure) {
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <>
    <FormDialog
      title="Phân công soạn đề"
      eyebrow={preparation.courseCode}
      icon={UsersRound}
      size="md"
      busy={busy}
      onClose={onClose}
      footer={
        <SubmitDialogFooter
          form="exam-assignment"
          label={
            selected.length
              ? `Phân công ${selected.length} giảng viên · ${selectedCount} bộ đề`
              : 'Giao soạn đề'
          }
          busyLabel="Đang lưu…"
          busy={busy}
          disabled={
            !offeringId ||
            !candidates.length ||
            !selected.length ||
            !preparation.examStructureId ||
            Boolean(loadError)
          }
          onCancel={onClose}
        />
      }
    >
      {!offeringId ? (
        <EmptyState
          title="Môn chưa được mở trong học kỳ"
          description="Kiểm tra phân công môn học trước khi giao soạn đề."
        />
      ) : loadError ? (
        <ExamLoadError message={loadError} onRetry={() => setRetry((n) => n + 1)} />
      ) : !lecturers ? (
        <LoadingState />
      ) : !lecturers.length ? (
        <EmptyState
          title="Không có giảng viên để phân công"
          description="Các giảng viên đã được giao cấu trúc này hoặc môn học chưa có giảng viên đang hoạt động."
          action={
            <button
              type="button"
              className={ds.primaryButton}
              onClick={() => setCourseAssignOpen(true)}
            >
              <UserRoundPlus className="size-4" aria-hidden="true" />
              Thêm giảng viên vào môn
            </button>
          }
        />
      ) : (
        <form
          id="exam-assignment"
          noValidate
          onSubmit={(event) => void save(event)}
          className="space-y-3"
        >
          <div className="grid min-w-0 grid-cols-3 gap-3">
            {[
              {
                label: 'Cần chuẩn bị',
                value: preparation.requiredSetCount,
                tone: 'border-[#88b2de]/55 bg-[linear-gradient(145deg,#edf7fd_0%,#d4e9f8_100%)]',
                text: 'text-[#1C4D8D]',
              },
              {
                label: 'Đã giao',
                value: assignedCount,
                tone: 'border-[#a8d8c9] bg-[linear-gradient(145deg,#eefaf5_0%,#d6efe5_100%)]',
                text: 'text-[#0d684f]',
              },
              {
                label: 'Còn cần giao',
                value: Math.max(0, preparation.requiredSetCount - assignedCount),
                tone:
                  assignedCount < preparation.requiredSetCount
                    ? 'border-[#efd092] bg-[linear-gradient(145deg,#fffaf0_0%,#fff0cc_100%)]'
                    : 'border-[#a8d8c9] bg-[linear-gradient(145deg,#eefaf5_0%,#d6efe5_100%)]',
                text:
                  assignedCount < preparation.requiredSetCount
                    ? 'text-[#7c4d08]'
                    : 'text-[#0d684f]',
              },
            ].map((item) => (
              <div
                key={item.label}
                className={cn(
                  'min-w-0 rounded-xl border p-3.5 shadow-sm shadow-[#0F2854]/5',
                  item.tone,
                )}
              >
                <p className="min-h-8 text-xs font-semibold text-[#1E3A5F] sm:min-h-0">
                  {item.label}
                </p>
                <p
                  className={cn(
                    'mt-1 flex flex-wrap items-baseline gap-x-1 text-2xl font-bold tabular-nums',
                    item.text,
                  )}
                >
                  {item.value} <span className="text-xs font-medium text-[#1E3A5F]">bộ đề</span>
                </p>
              </div>
            ))}
          </div>
          {blueprint && (
            <p className="text-sm leading-relaxed wrap-anywhere text-[#1E3A5F]">
              <strong className="text-[#0F2854]">{blueprint.name}</strong> ·{' '}
              {blueprint.totalQuestions} câu · {blueprint.durationMinutes} phút · Dễ{' '}
              {blueprint.easyCount} / TB {blueprint.mediumCount} / Khó {blueprint.hardCount}
            </p>
          )}
          <fieldset className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <legend className={fieldLabelClass(Boolean(errors.lecturer))}>
                Giảng viên được phân công môn học
              </legend>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setCourseAssignOpen(true)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#4988C4] bg-white px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                >
                  <UserRoundPlus className="size-3.5" aria-hidden="true" /> Thêm GV vào môn
                </button>
                {candidates.length > 0 ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      const remaining = Math.max(
                        candidates.length,
                        preparation.requiredSetCount - assignedCount,
                      )
                      const base = Math.floor(remaining / candidates.length)
                      const extra = remaining % candidates.length
                      const nextSelection: Record<string, string> = {}
                      candidates.forEach((candidate, idx) => {
                        nextSelection[candidate.lecturerId] = String(
                          Math.max(1, base + (idx < extra ? 1 : 0)),
                        )
                      })
                      setSelection(nextSelection)
                      setErrors((old) => ({ ...old, lecturer: '' }))
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#4988C4] bg-[#F4FBFD] px-2.5 py-1 text-xs font-bold text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] disabled:opacity-50"
                  >
                    <Check className="size-3.5" /> Chọn tất cả &amp; chia đều
                  </button>
                ) : null}
              </div>
            </div>
            <p className="mt-1 text-xs text-[#1E3A5F]">
              Chọn giảng viên và số bộ đề cần soạn cho từng người. Sau khi giao, hệ thống tự gửi
              thông báo ngay cho từng giảng viên.
            </p>
            <div className="mt-3 space-y-2.5">
              {lecturers.map((l) => {
                const existing = assigned.find((a) => a.lecturerId === l.lecturerId)
                const checked = Object.hasOwn(selection, l.lecturerId)
                return (
                  <div
                    key={l.lecturerId}
                    className={cn(
                      'flex min-w-0 flex-wrap items-center gap-3 rounded-xl border p-3 transition-colors motion-reduce:transition-none sm:p-3.5',
                      checked ? 'border-[#4988C4] bg-[#EDF7FC]' : 'border-[#9EB7D2] bg-white',
                      existing && 'border-slate-200 bg-slate-50',
                    )}
                  >
                    <label
                      className={cn(
                        'flex min-w-0 flex-1 items-center gap-3',
                        existing || busy ? 'cursor-default' : 'cursor-pointer',
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={busy || Boolean(existing)}
                        checked={checked}
                        onChange={(e) => {
                          setSelection((old) => {
                            const next = { ...old }
                            if (e.target.checked) next[l.lecturerId] = '1'
                            else delete next[l.lecturerId]
                            return next
                          })
                          setErrors((old) => ({ ...old, lecturer: '' }))
                        }}
                        className="size-4 shrink-0 accent-[#1C4D8D]"
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          'hidden size-10 shrink-0 items-center justify-center rounded-xl text-sm font-bold sm:flex',
                          existing
                            ? 'bg-[#E5EDF5] text-[#1E3A5F]'
                            : checked
                              ? 'bg-[#1C4D8D] text-white'
                              : 'bg-[#E7F3FB] text-[#1C4D8D]',
                        )}
                      >
                        {l.fullName.trim().split(/\s+/).at(-1)?.charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold wrap-anywhere text-[#0F2854]">
                          {l.fullName}
                        </span>
                        <span className="block text-xs wrap-anywhere text-[#1E3A5F]">
                          {l.email}
                        </span>
                      </span>
                    </label>
                    {existing ? (
                      <span className={cn(ds.infoChip, 'gap-1.5 whitespace-nowrap')}>
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-[#4988C4]" />
                        Đã giao {existing.setCount} bộ đề
                      </span>
                    ) : (
                      <div className="shrink-0">
                        <div
                          className={cn(
                            'inline-flex h-10 items-center gap-1 rounded-xl border border-[#7290B0] bg-white px-1 shadow-sm shadow-[#0F2854]/10',
                            errors[l.lecturerId] && fieldInvalidClass,
                            (!checked || busy) && 'bg-slate-100',
                          )}
                        >
                          <button
                            type="button"
                            aria-label={`Giảm số đề của ${l.fullName}`}
                            disabled={!checked || busy || Number(selection[l.lecturerId]) <= 1}
                            onClick={() => {
                              setSelection((old) => ({
                                ...old,
                                [l.lecturerId]: String(
                                  Math.max(1, (Number(old[l.lecturerId]) || 1) - 1),
                                ),
                              }))
                              setErrors((old) => ({ ...old, [l.lecturerId]: '' }))
                            }}
                            className="flex size-8 items-center justify-center rounded-lg text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Minus className="size-3.5" />
                          </button>
                          <label className="flex items-center gap-1 pr-1">
                            <span className="sr-only">Số bộ đề của {l.fullName}</span>
                            <input
                              id={`assignment-count-${l.lecturerId}`}
                              aria-label={`Số bộ đề của ${l.fullName}`}
                              type="number"
                              min={1}
                              max={30}
                              step={1}
                              value={selection[l.lecturerId] ?? ''}
                              disabled={!checked || busy}
                              onChange={(e) => {
                                setSelection((old) => ({ ...old, [l.lecturerId]: e.target.value }))
                                setErrors((old) => ({ ...old, [l.lecturerId]: '' }))
                              }}
                              aria-invalid={Boolean(errors[l.lecturerId])}
                              className="h-8 w-10 [appearance:textfield] appearance-none border-0 bg-transparent text-center text-sm font-bold text-[#0F2854] tabular-nums outline-none focus:ring-0 focus:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                            />
                            <span className="text-xs font-semibold text-[#1E3A5F]">đề</span>
                          </label>
                          <button
                            type="button"
                            aria-label={`Tăng số đề của ${l.fullName}`}
                            disabled={
                              !checked || busy || Number(selection[l.lecturerId]) >= 30
                            }
                            onClick={() => {
                              setSelection((old) => ({
                                ...old,
                                [l.lecturerId]: String(
                                  Math.min(
                                    30,
                                    Math.max(1, (Number(old[l.lecturerId]) || 0) + 1),
                                  ),
                                ),
                              }))
                              setErrors((old) => ({ ...old, [l.lecturerId]: '' }))
                            }}
                            className="flex size-8 items-center justify-center rounded-lg text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-35"
                          >
                            <Plus className="size-3.5" />
                          </button>
                        </div>
                        <FieldError message={errors[l.lecturerId]} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <FieldError message={errors.lecturer} />
          </fieldset>
          <div role="status" className="text-sm text-[#1E3A5F]">
            Đang chọn{' '}
            <strong className="text-[#1C4D8D]">
              {selected.length} giảng viên · {selectedCount} bộ đề
            </strong>
            .
            {selected.length > 0 &&
              (assignedCount + selectedCount < preparation.requiredSetCount
                ? ' Chưa đủ số đề cần chuẩn bị; có thể phân công bổ sung sau.'
                : assignedCount + selectedCount > preparation.requiredSetCount
                  ? ' Số đề vượt yêu cầu sẽ dùng để dự phòng.'
                  : ' Đã đủ số đề cần chuẩn bị.')}
          </div>
          <div>
            <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
              <DateField
                label="Ngày hạn nộp"
                value={deadline.split('T')[0]}
                invalid={Boolean(errors.deadline)}
                onChange={(value) => {
                  setDeadline(`${value}T${deadline.split('T')[1] || '00:00'}`)
                  setErrors((old) => ({ ...old, deadline: '' }))
                }}
              />
              <ClockField
                label="Giờ hạn nộp"
                value={deadline.split('T')[1] || '00:00'}
                invalid={Boolean(errors.deadline)}
                onChange={(value) => {
                  setDeadline(`${deadline.split('T')[0]}T${value}`)
                  setErrors((old) => ({ ...old, deadline: '' }))
                }}
              />
            </div>
            <FieldError message={errors.deadline} />
          </div>
          <TextareaField
            label="Ghi chú chung (không bắt buộc)"
            placeholder="Nhập yêu cầu dành cho giảng viên"
            value={notes}
            maxLength={2000}
            onChange={(e) => setNotes(e.target.value)}
            rows={2}
            className="min-h-0"
          />
          <FieldError message={errors.notes} />
          {error && <ExamLoadError message={error} />}
        </form>
      )}
    </FormDialog>
    {courseAssignOpen && offeringId && (
      <QuickCourseLecturerAssignDialog
        offeringId={offeringId}
        courseCode={preparation.courseCode}
        existingLecturerIds={(lecturers ?? []).map((item) => item.lecturerId)}
        onClose={() => setCourseAssignOpen(false)}
        onAssigned={() => setRetry((n) => n + 1)}
      />
    )}
    </>
  )
}

export function ExamDeliveryDialog({
  preparation,
  papers,
  onClose,
  onSaved,
}: {
  preparation: ExamPreparation
  papers: ExamPaper[]
  onClose: () => void
  onSaved: () => void
}) {
  const handedOverIds = getHandedOverSetIds(preparation)
  const alreadyHandedOverCount = Math.max(preparation.handedOverSetCount, handedOverIds.size)
  const remainingNeeded = Math.max(0, preparation.requiredSetCount - alreadyHandedOverCount)
  const eligible = papers.filter((p) => isDeliverable(p, preparation, handedOverIds))
  const [bankItems, setBankItems] = useState<ExamSetBankItemDto[]>([])
  useEffect(() => {
    let active = true
    void examSetBankService.list(preparation.courseId, {
      sessionId: preparation.sessionId,
      structureId: preparation.examStructureId ?? undefined,
      status: 'OFFICIAL',
      pageNumber: 1,
      pageSize: 100,
    }).then((result) => {
      if (active) setBankItems(result.items.filter((item) => !item.isSampleSet && !item.usedInCurrentSemester && !item.handedOverToCurrentSession))
    }).catch(() => {
      if (active) setBankItems([])
    })
    return () => { active = false }
  }, [preparation.courseId, preparation.examStructureId, preparation.sessionId])
  const eligibleBank = bankItems.filter((item) =>
    !eligible.some((paper) => paper.id === item.id) &&
    (!preparation.examStructureId || !item.structureId || item.structureId === preparation.examStructureId),
  )
  const [selected, setSelected] = useState(() =>
    eligible.slice(0, remainingNeeded).map((p) => p.id),
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  async function send(event: FormEvent) {
    event.preventDefault()
    if (pending.current || selected.length !== remainingNeeded || remainingNeeded === 0) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await service.handOver(preparation.sessionId, selected)
      toast.success('Đã bàn giao bộ đề cho Khảo thí.')
      onSaved()
      onClose()
    } catch (failure) {
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  const renderDeliveryRow = (p: { id: string; code: string; count: number; source: string }) => (
    <label
      key={p.id}
      className={cn(
        'flex cursor-pointer items-center gap-3 border-b border-[#E5EDF5] px-3 py-2.5 text-sm text-[#0F2854] transition-colors last:border-b-0',
        selected.includes(p.id) ? 'bg-[#EAF4FC]' : 'bg-white hover:bg-[#F7FAFD]',
        busy && 'cursor-wait',
      )}
    >
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-[#1C4D8D]"
        checked={selected.includes(p.id)}
        disabled={busy}
        onChange={(e) => setSelected((ids) => e.target.checked ? [...ids, p.id] : ids.filter((id) => id !== p.id))}
      />
        <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <strong className="min-w-0 wrap-anywhere text-[15px] leading-tight">{p.code}</strong>
          <span className="flex shrink-0 items-center gap-2 text-xs text-[#1E3A5F]">
            <span className={ds.successChip}>Đã duyệt</span>
            <span>{p.count} câu</span>
          </span>
      </span>
    </label>
  )
  return (
    <FormDialog
      title="Chọn bộ đề bàn giao"
      eyebrow={preparation.title}
      icon={Send}
      size="md"
      busy={busy}
      onClose={onClose}
      footer={
        <SubmitDialogFooter
          form="exam-delivery"
          label="Bàn giao bộ đề"
          busyLabel="Đang bàn giao…"
          busy={busy}
          disabled={selected.length !== remainingNeeded || remainingNeeded === 0}
          icon={Send}
          onCancel={onClose}
        />
      }
    >
      <form id="exam-delivery" onSubmit={(event) => void send(event)} className="space-y-3">
        <div className="flex items-center justify-between rounded-xl border border-[#C5D9EB] bg-[#EAF4FC] px-4 py-3 text-sm text-[#0F2854]">
          <span className="font-semibold">Bộ đề đủ điều kiện</span>
          <span className="font-bold tabular-nums text-[#1C4D8D]">{selected.length}/{remainingNeeded}</span>
        </div>
        {eligible.length || eligibleBank.length ? (
          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {[
              { label: 'Bộ đề của giảng viên', items: eligible.map((p) => ({ id: p.id, code: p.setCode, count: p.questions.length, source: 'Giảng viên' })) },
              { label: 'Bộ đề trong kho', items: eligibleBank.map((p) => ({ id: p.id, code: p.setCode, count: p.questionCount, source: 'Kho đề' })) },
            ].map((group) => group.items.length > 0 && (
              <section key={group.label}>
                <h3 className="mb-1 px-1 text-xs font-bold text-[#1C4D8D]">{group.label} <span className="font-normal text-[#6C85A2]">({group.items.length})</span></h3>
                <div className="overflow-hidden rounded-xl border border-[#C5D9EB] bg-white shadow-sm">
                  {group.items.map(renderDeliveryRow)}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <EmptyState title="Chưa có đề đủ điều kiện bàn giao" />
        )}
        {error && <ExamLoadError message={error} />}
      </form>
    </FormDialog>
  )
}

export function ExamAssignmentEditDialog({
  assignment,
  preparation,
  onClose,
  onSaved,
}: {
  assignment: ExamAuthoringAssignment
  preparation: ExamPreparation
  onClose: () => void
  onSaved: () => void
}) {
  const [setCount, setSetCount] = useState(String(assignment.setCount))
  const [deadline, setDeadline] = useState(localDateTime(assignment.deadline))
  const [notes, setNotes] = useState(assignment.notes ?? '')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const completedCount = Math.max(assignment.approved, assignment.handedOver)

  async function save(event: FormEvent) {
    event.preventDefault()
    if (pending.current) return
    const next: Record<string, string> = {}
    if (!validNumber(setCount, 1) || Number(setCount) > 30) {
      next.setCount = 'Nhập số bộ đề là số nguyên từ 1 đến 30.'
    }
    if (notes.length > 2000) next.notes = 'Ghi chú tối đa 2000 ký tự.'
    const due = new Date(deadline)
    if (!isValidExamDeadline(deadline, preparation.deadline)) {
      next.deadline = 'Hạn nộp phải ở tương lai và không sau hạn bàn giao.'
    }
    setErrors(next)
    if (Object.keys(next).length) return

    pending.current = true
    setBusy(true)
    setError('')
    try {
      await service.updateAssignment(assignment.id, {
        setCount: Number(setCount),
        deadline: due.toISOString(),
        notes: notes.trim() || null,
      })
      toast.success(`Đã cập nhật phân công của ${assignment.lecturerName}.`)
      onSaved()
      onClose()
    } catch (failure) {
      setError(preparationError(failure))
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      title="Chỉnh sửa phân công soạn đề"
      eyebrow={preparation.courseCode}
      icon={Pencil}
      size="sm"
      busy={busy}
      onClose={onClose}
      footer={
        <SubmitDialogFooter
          form="exam-assignment-edit"
          label="Lưu thay đổi"
          busyLabel="Đang lưu…"
          busy={busy}
          icon={Save}
          onCancel={onClose}
        />
      }
    >
      <form
        id="exam-assignment-edit"
        noValidate
        onSubmit={(event) => void save(event)}
        className="space-y-3"
      >
        <div className="rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-2.5">
          <p className="text-sm font-bold text-[#0F2854]">{assignment.lecturerName}</p>
          <p className="mt-1 text-xs text-[#1E3A5F]">
            Hiện có {completedCount} đã duyệt · {assignment.pending} chờ duyệt ·{' '}
            {assignment.needsRevision} cần sửa · {assignment.draft} nháp
            {assignment.handedOver > 0 ? ` · ${assignment.handedOver} đã bàn giao` : ''}
          </p>
        </div>
        <div>
          <label htmlFor="edit-assignment-sets" className={fieldLabelClass(Boolean(errors.setCount))}>
            Số bộ đề được giao
          </label>
          <div className="mt-1.5">
            <NumberStepper
              id="edit-assignment-sets"
              label="Số bộ đề được giao"
              value={setCount}
              min={1}
              max={30}
              unit="bộ đề"
              disabled={busy}
              onChange={(value) => {
                setSetCount(value)
                setErrors((old) => ({ ...old, setCount: '' }))
              }}
              invalid={Boolean(errors.setCount)}
            />
          </div>
          <FieldError message={errors.setCount} />
        </div>
        <div>
          <div className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <DateField
              label="Ngày hạn nộp"
              value={deadline.split('T')[0]}
              invalid={Boolean(errors.deadline)}
              onChange={(value) => {
                setDeadline(`${value}T${deadline.split('T')[1] || '00:00'}`)
                setErrors((old) => ({ ...old, deadline: '' }))
              }}
            />
            <ClockField
              label="Giờ hạn nộp"
              value={deadline.split('T')[1] || '00:00'}
              invalid={Boolean(errors.deadline)}
              onChange={(value) => {
                setDeadline(`${deadline.split('T')[0]}T${value}`)
                setErrors((old) => ({ ...old, deadline: '' }))
              }}
            />
          </div>
          <FieldError message={errors.deadline} />
        </div>
        <TextareaField
          label="Ghi chú cho giảng viên"
          placeholder="Nhập yêu cầu dành cho giảng viên (không bắt buộc)"
          value={notes}
          maxLength={2000}
          onChange={(e) => {
            setNotes(e.target.value)
            setErrors((old) => ({ ...old, notes: '' }))
          }}
          rows={3}
          className="min-h-0"
        />
        <FieldError message={errors.notes} />
        {error && <ExamLoadError message={error} />}
      </form>
    </FormDialog>
  )
}
