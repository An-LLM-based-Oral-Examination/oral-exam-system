import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FilterSwitch } from '@/components/common/FilterSwitch'
import { useCourseList } from '@/components/official-exams/useCourseList'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertCircle, Pencil, Plus, Power, Tag, Trash2 } from 'lucide-react'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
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
  ARCHETYPE_BADGE_CLASSES,
  getArchetypeMeta,
  normalizeQuestionArchetype,
  QUESTION_ARCHETYPE_OPTIONS,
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
    for (const textField of [
      source.detail,
      source.Detail,
      source.title,
      source.Title,
      source.type,
      source.Type,
    ]) {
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

export function CourseQuestionTypesPanel({
  courseId,
  courseCode,
  onChanged,
}: CourseQuestionTypesPanelProps) {
  const [items, setItems] = useState<CourseQuestionTypeDto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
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

  const catalog = useCourseList(
    items,
    'Tìm mã, tên loại câu hỏi...',
    (row) => [row.code, row.name, row.description].join(' '),
    (row) => row.isActive,
  )
  const activeCount = items.filter((item) => item.isActive).length

  function openCreateDialog() {
    setEditingItem(null)
    setCode('')
    setName('')
    setDescription('')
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

    if (trimmedCode.length > 40) {
      nextErrors.code = 'Mã loại câu hỏi tối đa 40 ký tự (ví dụ: THEORY, CODE_READ).'
    }
    if (!trimmedName || trimmedName.length > 120) {
      nextErrors.name = 'Nhập tên loại câu hỏi (1–120 ký tự).'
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
          displayOrder: editingItem.displayOrder,
          isActive,
          archetypeCode,
        })
        toast.success(`Đã cập nhật loại câu hỏi "${trimmedName}".`)
      } else {
        await courseQuestionTypeService.create(courseId, {
          code: trimmedCode || null,
          name: trimmedName,
          description: description.trim() || null,
          displayOrder: items.reduce((max, item) => Math.max(max, item.displayOrder), 0) + 1,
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

  async function deactivateAfterDeleteConflict(item: CourseQuestionTypeDto) {
    if (togglePendingRef.current) return
    togglePendingRef.current = true
    setTogglingId(item.id)
    try {
      await courseQuestionTypeService.update(courseId, item.id, {
        code: item.code ?? null,
        name: item.name,
        description: item.description,
        displayOrder: item.displayOrder,
        isActive: false,
        archetypeCode: normalizeQuestionArchetype(item.archetypeCode),
      })
      toast.success('Đã ngừng sử dụng loại câu hỏi "' + item.name + '".')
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
        title="Loại câu hỏi"
        badge={`${activeCount}/${items.length} hoạt động`}
        hint="Quản lý các dạng câu hỏi."
        action={
          <div className="flex flex-wrap items-center gap-2">
            {catalog.visibilitySwitch}
            {catalog.search}
            <RefreshButton onClick={() => void load()} busy={loading} />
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
      ) : error && !items.length ? null : !catalog.rows.length ? (
        <div className={ds.sectionBody}>
          <EmptyState
            icon={Tag}
            title={
              items.length ? 'Không tìm thấy loại câu hỏi phù hợp' : 'Chưa có loại câu hỏi nào'
            }
          />
        </div>
      ) : (
        <table className="block w-full table-fixed lg:min-w-0">
          <thead className="sr-only">
            <tr>
              <th>Loại câu hỏi</th>
              <th>Dạng câu hỏi</th>
              <th>Lượt dùng</th>
              <th className="whitespace-nowrap">Thao tác</th>
            </tr>
          </thead>
          <tbody className="block divide-y divide-[#B5D0EA]">
            {catalog.rows.map((item) => {
              const cannotDelete = isDeleteBlockedByFlag(item)
              const archMeta = getArchetypeMeta(item.archetypeCode)
              return (
                <tr
                  key={item.id}
                  onClick={(event) => {
                    if (!togglingId && !shouldIgnoreRowClick(event)) openEditDialog(item)
                  }}
                  className={cn(
                    ds.dividedListRow,
                    'flex flex-wrap items-center gap-3 transition-colors lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(10rem,22%)_6rem_auto]',
                    !togglingId && 'cursor-pointer hover:bg-[#EBF5FC]',
                  )}
                >
                  <td className="min-w-0 basis-full wrap-anywhere">
                    <div className="flex flex-wrap items-center gap-2">
                      {item.code && (
                        <span className="inline-flex max-w-full rounded-lg border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-1 font-mono text-sm font-bold text-[#1C4D8D]">
                          {item.code}
                        </span>
                      )}
                      <span className={item.isActive ? ds.successChip : ds.mutedChip}>
                        {item.isActive ? 'Hoạt động' : 'Ngừng sử dụng'}
                      </span>
                    </div>
                    <p className="mt-2 text-base leading-snug font-bold text-[#0F2854]">
                      {item.name}
                    </p>
                    {item.description && (
                      <p
                        className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#1E3A5F]"
                        title={item.description}
                      >
                        {item.description}
                      </p>
                    )}
                  </td>
                  <td className="min-w-0 space-y-1">
                    <span className="block text-xs font-semibold text-[#1E3A5F]">Dạng câu hỏi</span>
                    <span
                      className={cn(
                        ARCHETYPE_BADGE_CLASSES[archMeta.badgeTone],
                        'max-w-full px-2 py-1 text-xs wrap-anywhere whitespace-normal',
                      )}
                      title={archMeta.description}
                    >
                      {archMeta.shortLabel}
                    </span>
                    {(archMeta.supportsAudioStimulus || archMeta.supportsSubItems) && (
                      <p className="text-xs text-[#1E3A5F]">
                        {[
                          archMeta.supportsAudioStimulus && 'Hỗ trợ âm thanh',
                          archMeta.supportsSubItems && 'Nhiều ý',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </td>
                  <td className="space-y-1">
                    <span className="block text-xs font-semibold text-[#1E3A5F]">Lượt dùng</span>
                    <span className="block text-sm font-bold text-[#0F2854] tabular-nums">
                      {item.usageCount}
                    </span>
                  </td>
                  <td
                    data-row-click-ignore="true"
                    className="ml-auto flex flex-wrap items-center justify-end gap-2"
                  >
                    <button
                      type="button"
                      disabled={Boolean(togglingId)}
                      className={cn(ds.outlineButton, ds.listRowAction, 'gap-1.5')}
                      onClick={() => openEditDialog(item)}
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                      Sửa
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(togglingId) || cannotDelete}
                      aria-label={`Xóa loại câu hỏi ${item.name}`}
                      title={
                        cannotDelete
                          ? 'Không thể xóa loại câu hỏi đang được sử dụng.'
                          : `Xóa loại câu hỏi ${item.name}`
                      }
                      className={cn(
                        ds.dangerOutlineButton,
                        ds.listRowAction,
                        'gap-1.5 disabled:border-[#CBD8E6] disabled:bg-[#F4F7FA] disabled:text-[#1E3A5F] disabled:opacity-45',
                      )}
                      onClick={() => {
                        setDeleteError('')
                        setDeleteConflictInUse(false)
                        setDeletingItem(item)
                      }}
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      Xóa
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {!loading && catalog.pagination}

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
            <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:items-start">
              <div className="min-w-0">
                <label
                  htmlFor="qt-code"
                  className={cn(fieldLabelClass(Boolean(fieldErrors.code)), 'block')}
                >
                  Mã loại câu hỏi
                </label>
                <input
                  id="qt-code"
                  type="text"
                  maxLength={40}
                  value={code}
                  placeholder="VD: THEORY"
                  onChange={(e) => {
                    setCode(e.target.value)
                    setFieldErrors((prev) => ({ ...prev, code: '' }))
                  }}
                  className={cn(
                    ds.field,
                    'mt-1.5 font-mono',
                    fieldErrors.code && fieldInvalidClass,
                  )}
                />
                <FieldError message={fieldErrors.code} />
              </div>
              <div className="min-w-0">
                <label
                  htmlFor="qt-name"
                  className={cn(fieldLabelClass(Boolean(fieldErrors.name)), 'block')}
                >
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
            </div>

            <div>
              <span className={fieldLabelClass(Boolean(fieldErrors.archetypeCode))}>
                Dạng câu hỏi <span className="text-[#c2415b]">*</span>
              </span>
              <FilterDropMenu
                label="Dạng câu hỏi"
                className="mt-1.5"
                disabled={saving}
                invalid={Boolean(fieldErrors.archetypeCode)}
                value={archetypeCode}
                menuMinWidth={0}
                wrapOptions
                options={QUESTION_ARCHETYPE_OPTIONS.map(({ code, label }) => ({ value: code, label }))}
                onChange={(value) => {
                  setArchetypeCode(normalizeQuestionArchetype(value))
                  setFieldErrors((prev) => ({ ...prev, archetypeCode: '' }))
                  setFormError('')
                }}
              />
              <p className="mt-1.5 text-xs leading-relaxed text-[#365579]">
                {getArchetypeMeta(archetypeCode).description}
              </p>
              {editingItem && (editingItem.usageCount > 0 || editingItem.canDelete === false) && (
                <p className="mt-1.5 rounded-xl border border-[#efd092] bg-[#fff8eb] px-3 py-2 text-xs font-medium text-[#855209]">
                  Loại câu hỏi này đang được tham chiếu
                  {editingItem.usageCount > 0 ? ` (${editingItem.usageCount} lượt)` : ''}. Việc đổi
                  dạng câu hỏi sẽ bị chặn để bảo toàn đề thi đã có.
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
              placeholder="Mục tiêu đánh giá (không bắt buộc)"
              className="h-auto min-h-0 resize-none overflow-y-auto leading-5"
              value={description}
              maxLength={500}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
            />

            {editingItem && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#CBD8E6] pt-3">
                <div className="min-w-0 flex-1 basis-52">
                  <p className="text-sm font-bold text-[#0F2854]">Trạng thái sử dụng</p>
                  <p className="mt-1 text-xs text-[#365579]">
                    {isActive
                      ? 'Có thể chọn khi tạo khung đề và câu hỏi mới.'
                      : 'Ẩn khỏi danh sách chọn khi tạo khung đề và câu hỏi mới.'}
                  </p>
                </div>
                <FilterSwitch
                  checked={isActive}
                  onChange={setIsActive}
                  label={isActive ? 'Hoạt động' : 'Ngừng sử dụng'}
                  title="Cho phép sử dụng loại câu hỏi này"
                />
              </div>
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
                  onClick={() => void deactivateAfterDeleteConflict(deletingItem)}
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
