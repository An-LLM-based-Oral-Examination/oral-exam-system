import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  Tag,
  Trash2,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { LoadingState } from '@/components/common/LoadingState'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { TextareaField } from '@/components/common/TextareaField'
import { toast } from '@/components/common/toastStore'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { extractMf04ErrorCode, preparationError } from '@/lib/examPreparation'
import {
  getArchetypeMeta,
  normalizeQuestionArchetype,
  QUESTION_ARCHETYPE_OPTIONS,
  type ArchetypeBadgeTone,
} from '@/lib/mf04V4Archetypes'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import type { CourseQuestionTypeDto, QuestionArchetype } from '@/types/mf04V3.types'

interface CourseQuestionTypesPanelProps {
  courseId: string
  courseCode: string
  onChanged?: () => void
}

function normalizeErrorToken(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const withoutQuery = trimmed.split(/[?#]/, 1)[0].replace(/\/+$/, '')
  const segment = withoutQuery.includes('/')
    ? (withoutQuery.split('/').pop() ?? withoutQuery)
    : withoutQuery
  return segment.replace(/-/g, '_').toUpperCase()
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function getApiErrorCode(error: unknown): { status?: number; codes: string[]; detail: string } {
  const rec = asRecord(error)
  if (!rec) {
    return { codes: [], detail: '' }
  }
  const response = asRecord(rec.response)
  const responseData = asRecord(response?.data)
  const data = asRecord(rec.data)
  const problem = asRecord(rec.problem)
  const responseProblem = asRecord(responseData?.problem)

  const status =
    typeof response?.status === 'number'
      ? response.status
      : typeof responseData?.status === 'number'
        ? responseData.status
        : typeof rec.status === 'number'
          ? rec.status
          : undefined

  const sources = [responseProblem, responseData, problem, data, rec].filter(
    (source): source is Record<string, unknown> => source !== null,
  )

  const codeSet = new Set<string>()
  const detailParts: string[] = []
  for (const source of sources) {
    const extensions = asRecord(source.extensions) ?? asRecord(source.Extensions)
    const tokenCandidates = [
      extensions?.errorCode,
      extensions?.ErrorCode,
      extensions?.code,
      extensions?.Code,
      source.errorCode,
      source.ErrorCode,
      source.code,
      source.Code,
      source.type,
      source.Type,
    ]
    for (const candidate of tokenCandidates) {
      if (typeof candidate === 'string' && candidate.trim()) {
        const normalized = normalizeErrorToken(candidate)
        if (normalized) codeSet.add(normalized)
      }
    }
    for (const textField of [source.detail, source.Detail, source.title, source.Title, source.type, source.Type]) {
      if (typeof textField === 'string' && textField.trim()) {
        detailParts.push(textField.trim())
      }
    }
  }

  return { status, codes: Array.from(codeSet), detail: detailParts.join(' ') }
}

function isQuestionTypeInUseError(error: unknown): boolean {
  const { status, codes, detail } = getApiErrorCode(error)
  if (codes.includes('QUESTION_TYPE_IN_USE')) return true
  if (codes.includes('QUESTION_TYPE_ARCHETYPE_IN_USE')) return false
  return status === 409 && /QUESTION_TYPE_IN_USE|đang được sử dụng|tham chiếu/i.test(detail)
}

function isQuestionTypeNameExistsError(error: unknown): boolean {
  const { status, codes, detail } = getApiErrorCode(error)
  if (codes.includes('QUESTION_TYPE_NAME_EXISTS')) return true
  return status === 409 && /QUESTION_TYPE_NAME_EXISTS|đã tồn tại|trùng/i.test(detail)
}

function isDeleteBlockedByFlag(item: CourseQuestionTypeDto): boolean {
  return item.canDelete === false
}

function isArchetypeInUseError(error: unknown): boolean {
  if (extractMf04ErrorCode(error) === 'QUESTION_TYPE_ARCHETYPE_IN_USE') return true
  const { status, codes, detail } = getApiErrorCode(error)
  if (codes.includes('QUESTION_TYPE_ARCHETYPE_IN_USE')) return true
  return status === 409 && /QUESTION_TYPE_ARCHETYPE_IN_USE/i.test(detail)
}

const ARCHETYPE_BADGE_CLASSES: Readonly<Record<ArchetypeBadgeTone, string>> = {
  slate: 'inline-flex items-center rounded-full border border-[#CBD8E6] bg-[#F4F7FA] px-2.5 py-0.5 text-xs font-semibold text-[#1E3A5F]',
  blue: 'inline-flex items-center rounded-full border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D]',
  emerald:
    'inline-flex items-center rounded-full border border-[#a9dfc7] bg-[#eaf8f1] px-2.5 py-0.5 text-xs font-semibold text-[#14765e]',
  amber:
    'inline-flex items-center rounded-full border border-[#efd092] bg-[#fff7e6] px-2.5 py-0.5 text-xs font-semibold text-[#94600e]',
  violet:
    'inline-flex items-center rounded-full border border-[#cfc0ef] bg-[#f2edfc] px-2.5 py-0.5 text-xs font-semibold text-[#5b34a6]',
  cyan: 'inline-flex items-center rounded-full border border-[#99d8e6] bg-[#ebf9fc] px-2.5 py-0.5 text-xs font-semibold text-[#0e6b7e]',
  rose: 'inline-flex items-center rounded-full border border-[#f3bdc9] bg-[#fff1f3] px-2.5 py-0.5 text-xs font-semibold text-[#9f1239]',
}

export function CourseQuestionTypesPanel({
  courseId,
  courseCode,
  onChanged,
}: CourseQuestionTypesPanelProps) {
  const [items, setItems] = useState<CourseQuestionTypeDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [showInactive, setShowInactive] = useState(true)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [editingItem, setEditingItem] = useState<CourseQuestionTypeDto | null>(null)
  const [deletingItem, setDeletingItem] = useState<CourseQuestionTypeDto | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [deleteConflictInUse, setDeleteConflictInUse] = useState(false)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [displayOrder, setDisplayOrder] = useState('1')
  const [archetypeCode, setArchetypeCode] = useState<QuestionArchetype>('ORAL_STANDARD')
  const [isActive, setIsActive] = useState(true)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState('')
  const [saving, setSaving] = useState(false)
  const isMountedRef = useRef(true)
  const submitPendingRef = useRef(false)
  const togglePendingRef = useRef(false)
  const deletePendingRef = useRef(false)
  const loadEpochRef = useRef(0)
  const loadControllerRef = useRef<AbortController | null>(null)

  const load = useCallback(async () => {
    if (!isMountedRef.current) return
    loadControllerRef.current?.abort()
    const controller = new AbortController()
    loadControllerRef.current = controller
    const epoch = ++loadEpochRef.current

    setLoading(true)
    setError('')
    try {
      const list = await courseQuestionTypeService.list(courseId, true, controller.signal)
      if (isMountedRef.current && !controller.signal.aborted && epoch === loadEpochRef.current) {
        setItems([...list].sort((a, b) => a.displayOrder - b.displayOrder))
      }
    } catch (err) {
      if (isMountedRef.current && !controller.signal.aborted && epoch === loadEpochRef.current) {
        setError(userMessage(err, 'Không tải được danh mục loại câu hỏi của môn học.'))
      }
    } finally {
      if (isMountedRef.current && !controller.signal.aborted && epoch === loadEpochRef.current) {
        setLoading(false)
      }
    }
  }, [courseId])

  useEffect(() => {
    isMountedRef.current = true
    const timer = window.setTimeout(() => {
      void load()
    }, 0)
    return () => {
      isMountedRef.current = false
      window.clearTimeout(timer)
      loadControllerRef.current?.abort()
      loadControllerRef.current = null
    }
  }, [load])

  const visibleItems = showInactive ? items : items.filter((item) => item.isActive)
  const activeCount = items.filter((item) => item.isActive).length

  function openCreateDialog() {
    const nextOrder = items.reduce((max, item) => Math.max(max, item.displayOrder), 0) + 1
    setEditingItem(null)
    setCode('')
    setName('')
    setDescription('')
    setDisplayOrder(String(nextOrder))
    setArchetypeCode('ORAL_STANDARD')
    setIsActive(true)
    setFieldErrors({})
    setFormError('')
    setDialogOpen(true)
  }

  function openEditDialog(item: CourseQuestionTypeDto) {
    setEditingItem(item)
    setCode(item.code ?? '')
    setName(item.name)
    setDescription(item.description ?? '')
    setDisplayOrder(String(item.displayOrder))
    setArchetypeCode(normalizeQuestionArchetype(item.archetypeCode))
    setIsActive(item.isActive)
    setFieldErrors({})
    setFormError('')
    setDialogOpen(true)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitPendingRef.current) return

    const nextErrors: Record<string, string> = {}
    const trimmedCode = code.trim()
    const trimmedName = name.trim()
    const parsedOrder = Number(displayOrder)

    if (trimmedCode.length > 40) {
      nextErrors.code = 'Mã loại câu hỏi tối đa 40 ký tự (ví dụ: THEORY, CODE_READ).'
    }
    if (!trimmedName || trimmedName.length > 120) {
      nextErrors.name = 'Nhập tên loại câu hỏi (1–120 ký tự).'
    }
    if (!Number.isInteger(parsedOrder) || parsedOrder < 1 || parsedOrder > 999) {
      nextErrors.displayOrder = 'Thứ tự hiển thị phải là số nguyên từ 1 đến 999.'
    }

    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return

    submitPendingRef.current = true
    setSaving(true)
    setFormError('')
    try {
      if (editingItem) {
        await courseQuestionTypeService.update(courseId, editingItem.id, {
          code: trimmedCode || null,
          name: trimmedName,
          description: description.trim() || null,
          displayOrder: parsedOrder,
          isActive,
          archetypeCode,
        })
        toast.success(`Đã cập nhật loại câu hỏi "${trimmedName}".`)
      } else {
        await courseQuestionTypeService.create(courseId, {
          code: trimmedCode || null,
          name: trimmedName,
          description: description.trim() || null,
          displayOrder: parsedOrder,
          archetypeCode,
        })
        toast.success(`Đã thêm loại câu hỏi "${trimmedName}".`)
      }
      if (!isMountedRef.current) return
      setDialogOpen(false)
      await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      if (!isMountedRef.current) return
      if (isQuestionTypeNameExistsError(err)) {
        setFieldErrors((prev) => ({
          ...prev,
          name: 'Tên loại câu hỏi đã tồn tại trong môn học này.',
        }))
        setFormError('Tên loại câu hỏi bị trùng trong môn học. Vui lòng đặt tên khác.')
      } else if (isArchetypeInUseError(err)) {
        const translated = preparationError(err)
        setFieldErrors((prev) => ({
          ...prev,
          archetypeCode: translated,
        }))
        setFormError('')
      } else {
        setFormError(preparationError(err))
      }
    } finally {
      submitPendingRef.current = false
      if (isMountedRef.current) {
        setSaving(false)
      }
    }
  }

  async function handleToggleActive(item: CourseQuestionTypeDto, nextActive: boolean) {
    if (togglePendingRef.current) return
    togglePendingRef.current = true
    setTogglingId(item.id)
    try {
      await courseQuestionTypeService.update(courseId, item.id, {
        code: item.code ?? null,
        name: item.name,
        description: item.description,
        displayOrder: item.displayOrder,
        isActive: nextActive,
        archetypeCode: normalizeQuestionArchetype(item.archetypeCode),
      })
      toast.success(
        nextActive
          ? `Đã kích hoạt lại loại câu hỏi "${item.name}".`
          : `Đã ngừng kích hoạt loại câu hỏi "${item.name}".`,
      )
      if (!isMountedRef.current) return
      setDeletingItem(null)
      setDeleteConflictInUse(false)
      setDeleteError('')
      await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      toast.error(userMessage(err, 'Không thể đổi trạng thái loại câu hỏi.'))
    } finally {
      togglePendingRef.current = false
      if (isMountedRef.current) {
        setTogglingId(null)
      }
    }
  }

  async function confirmDelete() {
    if (!deletingItem || deletePendingRef.current) return
    deletePendingRef.current = true
    setDeleteBusy(true)
    setDeleteError('')
    setDeleteConflictInUse(false)
    try {
      await courseQuestionTypeService.remove(courseId, deletingItem.id)
      toast.success(`Đã xóa loại câu hỏi "${deletingItem.name}".`)
      if (!isMountedRef.current) return
      setDeletingItem(null)
      await load()
      if (!isMountedRef.current) return
      onChanged?.()
    } catch (err) {
      if (!isMountedRef.current) return
      if (isQuestionTypeInUseError(err)) {
        setDeleteConflictInUse(true)
        setDeleteError(
          'Loại câu hỏi này đang được tham chiếu bởi câu hỏi thi thật hoặc Khung đề thi nên không thể xóa cứng. Bạn có thể chuyển sang trạng thái Ngừng hoạt động.',
        )
      } else {
        setDeleteError(userMessage(err, 'Không thể xóa loại câu hỏi.'))
      }
    } finally {
      deletePendingRef.current = false
      if (isMountedRef.current) {
        setDeleteBusy(false)
      }
    }
  }

  return (
    <section className={ds.section}>
      <SectionHeader
        icon={Tag}
        title="Danh mục Loại câu hỏi thi thật"
        badge={`${activeCount}/${items.length} hoạt động`}
        hint="Phân loại câu hỏi theo đặc thù môn học để gắn vào từng vị trí của Khung đề thi thật và ngân hàng câu hỏi thi thật."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#CBD8E6] bg-white px-3 py-2 text-xs font-semibold text-[#1E3A5F]">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(e) => setShowInactive(e.target.checked)}
                className="size-4 accent-[#1C4D8D]"
              />
              Hiện loại ngừng hoạt động
            </label>
            <button
              type="button"
              className={ds.outlineButton}
              disabled={loading}
              onClick={() => void load()}
            >
              <RefreshCw className={cn('size-4', loading && 'animate-spin')} aria-hidden="true" />
              Làm mới
            </button>
            <button type="button" className={ds.primaryButton} onClick={openCreateDialog}>
              <Plus className="size-4" aria-hidden="true" />
              Thêm loại câu hỏi
            </button>
          </div>
        }
      />

      {error && (
        <div
          role="alert"
          className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-4 py-3 text-sm text-[#9f1239]"
        >
          <span className="inline-flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <button type="button" className={ds.outlineButton} onClick={() => void load()}>
            Thử lại
          </button>
        </div>
      )}

      {loading ? (
        <LoadingState />
      ) : error && items.length === 0 ? null : visibleItems.length === 0 ? (
        <div className="p-6">
          {items.length > 0 && !showInactive ? (
            <EmptyState
              icon={Tag}
              title="Không có loại câu hỏi nào đang hoạt động"
              description={`Tất cả ${items.length} loại câu hỏi của môn ${courseCode} hiện đang ở trạng thái ngừng hoạt động.`}
              action={
                <button
                  type="button"
                  className={ds.outlineButton}
                  onClick={() => setShowInactive(true)}
                >
                  Hiện loại ngừng hoạt động
                </button>
              }
            />
          ) : (
            <EmptyState
              icon={Tag}
              title="Chưa có loại câu hỏi nào"
              description={`Thêm ít nhất 1 loại câu hỏi (ví dụ: Lý thuyết cốt lõi, Đọc hiểu mã nguồn, Tình huống thiết kế) cho môn ${courseCode} trước khi cấu hình Khung đề thi thật.`}
              action={
                <button type="button" className={ds.primaryButton} onClick={openCreateDialog}>
                  <Plus className="size-4" aria-hidden="true" />
                  Thêm loại câu hỏi đầu tiên
                </button>
              }
            />
          )}
        </div>
      ) : (
        <div className="overflow-x-auto px-3 pb-5 pt-3 sm:px-4">
          <table className="w-full min-w-[780px] table-fixed border-collapse text-left text-sm lg:min-w-0">
            <colgroup>
              <col className="w-[46px]" />
              <col className="w-[22%]" />
              <col className="w-[15%]" />
              <col className="w-[17%]" />
              <col className="w-[72px]" />
              <col className="w-[104px]" />
              <col className="w-[196px]" />
            </colgroup>
            <thead>
              <tr className="border-b border-[#CBD8E6] text-xs font-bold uppercase tracking-wide text-[#1E3A5F]">
                <th className="py-2.5 pr-2 whitespace-nowrap">STT</th>
                <th className="py-2.5 pr-2">Mã &amp; Tên loại câu hỏi</th>
                <th className="py-2.5 pr-2 whitespace-nowrap">Kiểu bài</th>
                <th className="py-2.5 pr-2">Mô tả</th>
                <th className="py-2.5 pr-2 whitespace-nowrap">Đang dùng</th>
                <th className="py-2.5 pr-2 whitespace-nowrap">Trạng thái</th>
                <th className="py-2.5 text-right whitespace-nowrap">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2ECF5]">
              {visibleItems.map((item) => {
                const cannotDelete = isDeleteBlockedByFlag(item)
                const archMeta = getArchetypeMeta(item.archetypeCode)
                return (
                <tr key={item.id} className={cn(!item.isActive && 'bg-[#F8FAFC] opacity-75')}>
                  <td className="py-2.5 pr-2 whitespace-nowrap text-xs font-bold text-[#0F2854] tabular-nums">
                    #{item.displayOrder}
                  </td>
                  <td className="py-2.5 pr-2 break-words">
                    <div className="flex flex-wrap items-center gap-1">
                      {item.code && (
                        <span className="rounded-md border border-[#9EB7D2] bg-[#E7F3FB] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[#1C4D8D]">
                          {item.code}
                        </span>
                      )}
                      <span className="text-xs leading-snug font-bold text-[#0F2854] sm:text-sm">
                        {item.name}
                      </span>
                    </div>
                  </td>
                  <td className="py-2.5 pr-2">
                    <span
                      className={cn(
                        ARCHETYPE_BADGE_CLASSES[archMeta.badgeTone],
                        'max-w-full px-2 py-0.5 text-[11px] leading-tight whitespace-normal break-words',
                      )}
                      title={archMeta.description}
                    >
                      {archMeta.shortLabel}
                    </span>
                  </td>
                  <td className="py-2.5 pr-2 text-xs leading-snug break-words text-[#1E3A5F]">
                    {item.description?.trim() ? item.description : '—'}
                  </td>
                  <td className="py-2.5 pr-2 whitespace-nowrap text-xs font-semibold text-[#0F2854] tabular-nums">
                    {item.usageCount} lượt
                  </td>
                  <td className="py-2.5 pr-2">
                    {item.isActive ? (
                      <span className={cn(ds.successChip, 'px-2 py-0.5 text-[11px] whitespace-nowrap')}>
                        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                        Hoạt động
                      </span>
                    ) : (
                      <span className={cn(ds.mutedChip, 'px-2 py-0.5 text-[11px] whitespace-nowrap')}>
                        Ngừng
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center justify-end gap-1">
                      <button
                        type="button"
                        disabled={Boolean(togglingId)}
                        className={cn(ds.outlineButton, 'h-8 gap-1 px-2 text-xs whitespace-nowrap')}
                        onClick={() => openEditDialog(item)}
                      >
                        <Pencil className="size-3" aria-hidden="true" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        className={cn(
                          ds.outlineButton,
                          'h-8 gap-1 px-2 text-xs whitespace-nowrap',
                          cannotDelete && item.isActive && 'border-[#1C4D8D] bg-[#E7F3FB] text-[#0F2854]',
                        )}
                        disabled={Boolean(togglingId)}
                        onClick={() => void handleToggleActive(item, !item.isActive)}
                      >
                        <Power className="size-3" aria-hidden="true" />
                        {item.isActive ? 'Tắt' : 'Bật'}
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(togglingId) || cannotDelete}
                        aria-label={`Xóa loại câu hỏi ${item.name}`}
                        title={
                          cannotDelete
                            ? 'Loại câu hỏi đang được sử dụng — hãy dùng nút Tắt để ngừng hoạt động'
                            : `Xóa loại câu hỏi ${item.name}`
                        }
                        className={cn(
                          ds.outlineButton,
                          'h-8 gap-1 border-[#c2415b] bg-[#fff7f8] px-2 text-xs whitespace-nowrap text-[#9f1239] hover:border-[#9f1239] hover:bg-[#ffe9ed] disabled:border-[#CBD8E6] disabled:bg-[#F4F7FA] disabled:text-[#1E3A5F] disabled:opacity-45',
                        )}
                        onClick={() => {
                          setDeleteError('')
                          setDeleteConflictInUse(false)
                          setDeletingItem(item)
                        }}
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                        Xóa
                      </button>
                    </div>
                  </td>
                </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {dialogOpen && (
        <FormDialog
          title={editingItem ? 'Cập nhật loại câu hỏi' : 'Thêm loại câu hỏi mới'}
          eyebrow={courseCode}
          icon={Tag}
          size="sm"
          busy={saving}
          onClose={() => setDialogOpen(false)}
          footer={
            <SubmitDialogFooter
              form="course-question-type-form"
              label={editingItem ? 'Lưu thay đổi' : 'Tạo loại câu hỏi'}
              busyLabel="Đang lưu…"
              busy={saving}
              onCancel={() => setDialogOpen(false)}
            />
          }
        >
          <form
            id="course-question-type-form"
            noValidate
            onSubmit={(e) => void handleSubmit(e)}
            className="space-y-4"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="qt-code" className={fieldLabelClass(Boolean(fieldErrors.code))}>
                  Mã loại câu hỏi (không bắt buộc)
                </label>
                <input
                  id="qt-code"
                  type="text"
                  maxLength={40}
                  value={code}
                  placeholder="VD: THEORY, CODE_READ"
                  onChange={(e) => {
                    setCode(e.target.value)
                    setFieldErrors((prev) => ({ ...prev, code: '' }))
                  }}
                  className={cn(ds.field, 'mt-1.5 font-mono', fieldErrors.code && fieldInvalidClass)}
                />
                <FieldError message={fieldErrors.code} />
              </div>
              <div>
                <label
                  htmlFor="qt-order"
                  className={fieldLabelClass(Boolean(fieldErrors.displayOrder))}
                >
                  Thứ tự hiển thị <span className="text-[#c2415b]">*</span>
                </label>
                <input
                  id="qt-order"
                  type="number"
                  min={1}
                  max={999}
                  step={1}
                  value={displayOrder}
                  onChange={(e) => {
                    setDisplayOrder(e.target.value)
                    setFieldErrors((prev) => ({ ...prev, displayOrder: '' }))
                  }}
                  className={cn(
                    ds.field,
                    'mt-1.5 tabular-nums',
                    fieldErrors.displayOrder && fieldInvalidClass,
                  )}
                />
                <FieldError message={fieldErrors.displayOrder} />
              </div>
            </div>

            <div>
              <label htmlFor="qt-name" className={fieldLabelClass(Boolean(fieldErrors.name))}>
                Tên loại câu hỏi <span className="text-[#c2415b]">*</span>
              </label>
              <input
                id="qt-name"
                type="text"
                maxLength={120}
                value={name}
                placeholder="VD: Lý thuyết cốt lõi"
                onChange={(e) => {
                  setName(e.target.value)
                  setFieldErrors((prev) => ({ ...prev, name: '' }))
                }}
                className={cn(ds.field, 'mt-1.5', fieldErrors.name && fieldInvalidClass)}
              />
              <FieldError message={fieldErrors.name} />
            </div>

            <div>
              <label
                htmlFor="qt-archetype"
                className={fieldLabelClass(Boolean(fieldErrors.archetypeCode))}
              >
                Kiểu bài học thuật chuẩn <span className="text-[#c2415b]">*</span>
              </label>
              <select
                id="qt-archetype"
                value={archetypeCode}
                onChange={(e) => {
                  setArchetypeCode(normalizeQuestionArchetype(e.target.value))
                  setFieldErrors((prev) => ({ ...prev, archetypeCode: '' }))
                  setFormError('')
                }}
                className={cn(ds.field, 'mt-1.5', fieldErrors.archetypeCode && fieldInvalidClass)}
              >
                {QUESTION_ARCHETYPE_OPTIONS.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="mt-1.5 rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3 py-2 text-xs leading-relaxed text-[#1E3A5F]">
                {getArchetypeMeta(archetypeCode).description}
              </p>
              {editingItem && (editingItem.usageCount > 0 || editingItem.canDelete === false) && (
                <p className="mt-1.5 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-medium text-[#855209]">
                  Loại câu hỏi này đang được tham chiếu
                  {editingItem.usageCount > 0 ? ` (${editingItem.usageCount} lượt)` : ''}. Việc đổi
                  sang kiểu bài học thuật khác sẽ bị hệ thống chặn để bảo toàn dữ liệu đề thi đã có.
                </p>
              )}
              {fieldErrors.archetypeCode && (
                <p role="alert" className="mt-1 text-xs font-semibold text-[#9f1239]">
                  {fieldErrors.archetypeCode}
                </p>
              )}
            </div>

            <TextareaField
              label="Mô tả ngắn"
              placeholder="Mô tả mục tiêu đánh giá của loại câu hỏi này (không bắt buộc)"
              value={description}
              maxLength={500}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
            />

            {editingItem && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[#CBD8E6] bg-[#F4FBFD] px-3.5 py-2.5 text-sm font-semibold text-[#0F2854]">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="size-4 accent-[#1C4D8D]"
                />
                Đang hoạt động (cho phép chọn vào Khung đề và câu hỏi mới)
              </label>
            )}

            {formError && (
              <p
                role="alert"
                className="rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-sm text-[#9f1239]"
              >
                {formError}
              </p>
            )}
          </form>
        </FormDialog>
      )}

      {deletingItem && (
        <ConfirmDialog
          title="Xác nhận xóa loại câu hỏi"
          tone="danger"
          message={`Bạn muốn xóa loại câu hỏi "${deletingItem.name}"${deletingItem.code ? ` (${deletingItem.code})` : ''} khỏi môn ${courseCode}?`}
          confirmLabel="Xóa loại câu hỏi"
          cancelLabel="Đóng"
          pending={deleteBusy || togglingId === deletingItem.id}
          onConfirm={() => void confirmDelete()}
          onCancel={() => {
            if (!deleteBusy && togglingId !== deletingItem.id) {
              setDeletingItem(null)
              setDeleteError('')
              setDeleteConflictInUse(false)
            }
          }}
        >
          {deleteError && (
            <div
              role="alert"
              className="mt-2 space-y-2.5 rounded-xl border border-[#f3bdc9] bg-[#fff1f3] p-3 text-sm text-[#9f1239]"
            >
              <p>{deleteError}</p>
              {deleteConflictInUse && deletingItem.isActive && (
                <button
                  type="button"
                  disabled={deleteBusy || togglingId === deletingItem.id}
                  onClick={() => void handleToggleActive(deletingItem, false)}
                  className={cn(ds.outlineButton, 'h-9 text-xs')}
                >
                  <Power className="size-3.5" aria-hidden="true" />
                  Chuyển sang Ngừng hoạt động
                </button>
              )}
            </div>
          )}
        </ConfirmDialog>
      )}
    </section>
  )
}
