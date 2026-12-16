import { RefreshButton } from '@/components/common/RefreshButton'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { TextareaField } from '@/components/common/TextareaField'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { BookOpenCheck, Pencil, Plus, RefreshCw, Save, Trash2 } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { FieldError } from '@/components/common/formField'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { courseCloService } from '@/services/courseClo.service'
import { CLO_BLOOM_LEVELS, type CloBloomLevel, type CourseClo, type ManagedCloCourse, type UpdateCourseCloInput } from '@/types/courseClo.types'
import { userMessage } from '@/lib/userMessage'

const control = ds.field
const button = ds.outlineButton
const createdDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh',
})
const freshForm = (orderIndex = 1): UpdateCourseCloInput => ({ cloCode: '', description: '', bloomLevel: 'Understand', orderIndex, isActive: true })

export default function DepartmentCourseClosPage({
  managedCourse,
  onClosChanged,
}: { managedCourse?: ManagedCloCourse; onClosChanged?: () => void } = {}) {
  const [courses, setCourses] = useState<ManagedCloCourse[]>([])
  const [selectedCourseId, setCourseId] = useState('')
  const courseId = managedCourse?.id ?? selectedCourseId
  const [clos, setClos] = useState<CourseClo[]>([])
  const [loading, setLoading] = useState(true)
  const [coursesLoaded, setCoursesLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const [editing, setEditing] = useState<CourseClo | 'new' | null>(null)
  const [deleting, setDeleting] = useState<CourseClo | null>(null)
  const [form, setForm] = useState(freshForm())
  const [fieldErrors, setFieldErrors] = useState<{ cloCode?: string; description?: string; bloomLevel?: string }>({})
  const coursesEpochRef = useRef(0)
  const listEpochRef = useRef(0)
  const savePendingRef = useRef(false)
  const removePendingRef = useRef(false)

  function updateForm<Key extends keyof UpdateCourseCloInput>(key: Key, value: UpdateCourseCloInput[Key]) {
    setForm(current => ({ ...current, [key]: value }))
    setFieldErrors(current => ({ ...current, [key]: undefined }))
    setError('')
  }

  useEffect(() => {
    if (managedCourse || coursesLoaded) return
    const controller = new AbortController()
    const epoch = ++coursesEpochRef.current
    void courseCloService.getManagedCourses().then(items => {
      if (controller.signal.aborted || epoch !== coursesEpochRef.current) return
      setLoadError('')
      setCourses(items)
      setCourseId(items[0]?.id ?? '')
      setCoursesLoaded(true)
      if (!items.length) setLoading(false)
    }).catch(failure => {
      if (controller.signal.aborted || epoch !== coursesEpochRef.current) return
      setLoadError(userMessage(failure, 'Không tải được các môn phụ trách.'))
      setLoading(false)
    })
    return () => { controller.abort() }
  }, [managedCourse, coursesLoaded, revision])

  useEffect(() => {
    if (!courseId) return
    const controller = new AbortController()
    const epoch = ++listEpochRef.current
    void courseCloService.list(courseId).then(items => {
      if (controller.signal.aborted || epoch !== listEpochRef.current) return
      setLoadError('')
      setClos(items)
    })
      .catch(failure => {
        if (controller.signal.aborted || epoch !== listEpochRef.current) return
        setLoadError(userMessage(failure, 'Không tải được danh sách CLO.'))
      })
      .finally(() => {
        if (controller.signal.aborted || epoch !== listEpochRef.current) return
        setLoading(false)
      })
    return () => { controller.abort() }
  }, [courseId, revision])

  function prepareLoad() {
    setLoading(true)
    setClos([])
    setEditing(null)
    setDeleting(null)
    setLoadError('')
    setError('')
    setNotice('')
  }

  function startEdit(clo?: CourseClo) {
    setFieldErrors({})
    setEditing(clo ?? 'new')
    setForm(clo ? {
      cloCode: clo.cloCode, description: clo.description, bloomLevel: clo.bloomLevel,
      orderIndex: clo.orderIndex, isActive: clo.isActive,
    } : freshForm(Math.max(0, ...clos.map(item => item.orderIndex)) + 1))
    setError('')
    setNotice('')
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!editing || !courseId || busy || savePendingRef.current) return
    const input = { ...form, cloCode: form.cloCode.trim().toUpperCase(), description: form.description.trim() }
    const errors: typeof fieldErrors = {}
    if (!input.cloCode) errors.cloCode = 'Vui lòng nhập mã CLO.'
    else if (input.cloCode.length > 30) errors.cloCode = 'Mã CLO không được vượt quá 30 ký tự.'
    if (!input.description) errors.description = 'Vui lòng nhập mô tả chuẩn đầu ra.'
    else if (input.description.length > 1000) errors.description = 'Mô tả không được vượt quá 1000 ký tự.'
    if (!CLO_BLOOM_LEVELS.includes(input.bloomLevel)) errors.bloomLevel = 'Vui lòng chọn Bloom mục tiêu hợp lệ.'
    if (clos.some(item => item.id !== (editing === 'new' ? '' : editing.id)
      && item.cloCode.trim().toUpperCase() === input.cloCode)) {
      errors.cloCode = 'Mã CLO đã tồn tại trong môn học.'
    }
    setFieldErrors(errors)
    setError('')
    if (Object.keys(errors).length > 0) return
    savePendingRef.current = true
    setBusy(true)
    setError('')
    try {
      const saved = editing === 'new'
        ? await courseCloService.create(courseId, { cloCode: input.cloCode, description: input.description, bloomLevel: input.bloomLevel, orderIndex: input.orderIndex })
        : await courseCloService.update(courseId, editing.id, input)
      setClos(current => [...current.filter(item => item.id !== saved.id), saved].sort((a, b) => a.orderIndex - b.orderIndex || a.cloCode.localeCompare(b.cloCode)))
      onClosChanged?.()
      setEditing(null)
      setNotice('Đã lưu chuẩn đầu ra.')
    } catch (failure) { setError(userMessage(failure, 'Không lưu được CLO. Vui lòng thử lại.')) }
    finally {
      savePendingRef.current = false
      setBusy(false)
    }
  }

  async function remove() {
    if (!deleting || busy || removePendingRef.current) return
    removePendingRef.current = true
    setBusy(true)
    setError('')
    try {
      await courseCloService.remove(courseId, deleting.id)
      setClos(current => current.filter(item => item.id !== deleting.id))
      onClosChanged?.()
      setDeleting(null)
      setNotice('Đã xóa chuẩn đầu ra.')
    } catch (failure) {
      setDeleting(null)
      const baseMessage = userMessage(failure, 'Không xóa được CLO. Vui lòng kiểm tra các tham chiếu.')
      const isConflict = typeof failure === 'object' && failure !== null && 'status' in failure && failure.status === 409
      const needsDeactivateHint = (isConflict || /tham chiếu|sử dụng/i.test(baseMessage)) && !/ngừng sử dụng|is_active|isActive|tạm ngừng|vô hiệu/i.test(baseMessage)
      setError(needsDeactivateHint ? `${baseMessage} Hãy chọn Sửa và chuyển sang trạng thái Ngừng sử dụng thay vì xóa.` : baseMessage)
    }
    finally {
      removePendingRef.current = false
      setBusy(false)
    }
  }

  return <div className={managedCourse ? 'space-y-4' : ds.page}>
    {!managedCourse && <header className={cn(ds.section, ds.sectionHeader)}>
      <div className={ds.sectionTitleRow}>
        <span className={ds.sectionIconWrap}><BookOpenCheck className={ds.sectionIcon} /></span>
        <h1 className={ds.sectionTitle}>Chuẩn đầu ra môn học</h1>
      </div>
      <p className={ds.sectionHint}>Quản lý các chuẩn đầu ra được câu hỏi và cấu trúc đề tham chiếu.</p>
    </header>}
    {error && !editing && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-green-50 p-3 text-sm text-green-800">{notice}</p>}
    <section className={ds.section}>
      <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
        <div className={ds.sectionHeading}>
          <div className={ds.sectionTitleRow}>
            <span className={ds.sectionIconWrap}><BookOpenCheck className={ds.sectionIcon} /></span>
            <h2 className={ds.sectionTitle}>Danh sách CLO</h2>
            {!loading && !loadError && <span className={ds.sectionBadge}>{clos.length} CLO</span>}
          </div>
          {!managedCourse && <p className={ds.sectionHint}>Chuẩn đầu ra của môn học</p>}
        </div>
        {(managedCourse || courses.length > 0) && <div className="flex min-w-0 flex-wrap items-center gap-2">
      {!managedCourse && (
        <div className={ds.filterCourse}>
          <FilterDropMenu
            label="Môn học phụ trách"
            menuMinWidth={ds.filterMenuMinWidth}
            value={courseId}
            disabled={busy}
            options={courses.map((course) => ({ value: course.id, label: `${course.code} — ${course.name}` }))}
            onChange={(value) => {
              if (value === courseId) return
              prepareLoad()
              setCourseId(value)
            }}
            wrapOptions
          />
        </div>
      )}
      <RefreshButton
        onClick={() => { prepareLoad(); setRevision(value => value + 1) }}
        disabled={loading || busy}
      />
      <button className={ds.primaryButton} disabled={loading || busy || Boolean(loadError)} onClick={() => startEdit()}>
        <Plus className="size-4" aria-hidden="true" /> Thêm CLO
      </button>
        </div>}
      </div>
      <div className={cn(ds.sectionBody, !loading && !loadError && clos.length > 0 && 'py-0 sm:py-0')}>
    {loading ? <p role="status">Đang tải CLO...</p> : loadError
      ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f5c2c7] bg-[#fff0f1] p-3.5 text-sm text-[#9f1239]">
          <span>{loadError}</span>
          <button
            type="button"
            className={button}
            onClick={() => {
              prepareLoad()
              setRevision(value => value + 1)
            }}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Thử lại
          </button>
        </div>
      : coursesLoaded && !courses.length
      ? <EmptyState icon={BookOpenCheck} title="Bạn chưa được phân công phụ trách môn học nào." />
      : courseId && (clos.length === 0
        ? <EmptyState icon={BookOpenCheck} title="Môn học chưa có CLO" description="Thêm chuẩn đầu ra đầu tiên cho môn học."
            action={<button type="button" className={ds.primaryButton} disabled={busy} onClick={() => startEdit()}>
              <Plus className="size-4" aria-hidden="true" /> Thêm CLO
            </button>} />
        : <ul aria-label="Danh sách CLO" className="divide-y divide-[#CBD8E6]">
            {clos.map((clo) => {
              const createdAt = new Date(clo.createdAt)

              return (
              <li
                key={clo.id}
                onClick={(event) => {
                  if (busy || shouldIgnoreRowClick(event)) return
                  startEdit(clo)
                }}
                className={cn(
                  'flex flex-wrap items-center gap-3 py-4 transition-colors lg:grid lg:grid-cols-[minmax(0,1fr)_140px_auto]',
                  !busy && 'cursor-pointer hover:bg-[#EBF5FC]',
                )}
              >
                <div className="min-w-0 basis-full [overflow-wrap:anywhere] lg:pr-12">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex rounded-lg border border-[#9EB7D2] bg-[#E7F3FB] px-2.5 py-1 font-mono text-sm font-bold text-[#1C4D8D]">{clo.cloCode}</span>
                    <span className={cn('rounded-full border border-[#9EB7D2] px-2 py-1 text-xs font-bold whitespace-nowrap', clo.isActive ? 'bg-[#eaf9f4] text-[#17745b]' : 'bg-[#EEF3F8] text-[#1E3A5F]')}>
                      {clo.isActive ? 'Hoạt động' : 'Ngừng sử dụng'}
                    </span>
                  </div>
                  <p className="mt-2 text-sm leading-snug font-bold whitespace-pre-wrap text-[#0F2854]">{clo.description}</p>
                  {Number.isFinite(createdAt.getTime()) && (
                    <p className="mt-1 text-xs text-[#1E3A5F]">
                      Tạo ngày <time dateTime={createdAt.toISOString()}>{createdDateFormatter.format(createdAt)}</time>
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 lg:block">
                  <span className="text-xs font-semibold text-[#1E3A5F] lg:block">Bloom mục tiêu</span>
                  <span className="mt-0.5 inline-flex rounded-lg border border-[#9EB7D2] bg-[#4988C4]/16 px-2 py-1 text-xs font-bold text-[#1C4D8D]">{clo.bloomLevel}</span>
                </div>
                <div
                  data-row-click-ignore="true"
                  className="ml-auto flex shrink-0 items-center gap-2 whitespace-nowrap"
                >
                  <button type="button" className={cn(button, 'h-9 px-3 text-xs')} aria-label={`Sửa ${clo.cloCode}`} disabled={busy} onClick={() => startEdit(clo)}>
                    <Pencil className="size-3.5" aria-hidden="true" /> Sửa
                  </button>
                  <button
                    type="button"
                    className={cn(button, 'h-9 border-rose-500 bg-[#fff7f8] px-3 text-xs text-[#b8344b] enabled:hover:border-[#b8344b] enabled:hover:bg-[#ffe9ed]')}
                    aria-label={`Xóa ${clo.cloCode}`}
                    disabled={busy}
                    onClick={() => { setDeleting(clo); setError(''); setNotice('') }}
                  >
                    <Trash2 className="size-3.5" aria-hidden="true" /> Xóa
                  </button>
                </div>
              </li>
              )
            })}
          </ul>)}
      </div>
    </section>
    {editing && <FormDialog
      eyebrow="Chi tiết môn học"
      title={editing === 'new' ? 'Thêm chuẩn đầu ra' : `Sửa ${editing.cloCode}`}
      icon={BookOpenCheck}
      size="sm"
      busy={busy}
      onClose={() => setEditing(null)}
      footer={<SubmitDialogFooter
              form="department-clo-form"
              label="Lưu CLO"
              busyLabel="Đang lưu…"
              busy={busy}
              icon={Save}
              onCancel={() => setEditing(null)}
            />}
    >
      <form id="department-clo-form" noValidate onSubmit={event => void save(event)} className="grid gap-3 sm:grid-cols-2">
        {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800 sm:col-span-2">{error}</p>}
        <label className="block min-w-0">
          <span className={fieldLabelClass(Boolean(fieldErrors.cloCode))}>Mã CLO</span>
          <input className={cn(control, 'mt-1.5', fieldErrors.cloCode && fieldInvalidClass)} aria-invalid={Boolean(fieldErrors.cloCode)} aria-describedby={fieldErrors.cloCode ? 'clo-code-error' : undefined} placeholder="Ví dụ: CLO1" value={form.cloCode} maxLength={30} required disabled={busy} onChange={event => updateForm('cloCode', event.target.value)} />
          {fieldErrors.cloCode && <div id="clo-code-error" role="alert"><FieldError message={fieldErrors.cloCode} /></div>}
        </label>
        <div className="min-w-0">
          <span className={fieldLabelClass(Boolean(fieldErrors.bloomLevel))}>Bloom mục tiêu</span>
          <FilterDropMenu
            label="Bloom mục tiêu"
            className="mt-1.5"
            disabled={busy}
            invalid={Boolean(fieldErrors.bloomLevel)}
            value={form.bloomLevel}
            menuMinWidth={0}
            options={CLO_BLOOM_LEVELS.map((level) => ({ value: level, label: level }))}
            onChange={(value) => updateForm('bloomLevel', value as CloBloomLevel)}
          />
          <p className="mt-1.5 text-xs leading-relaxed text-[#1E3A5F]">Mức tư duy mà sinh viên cần đạt</p>
          {fieldErrors.bloomLevel && <div role="alert"><FieldError message={fieldErrors.bloomLevel} /></div>}
        </div>
        <TextareaField label="Tên / mô tả chuẩn đầu ra" error={fieldErrors.description} wrapperClassName="sm:col-span-2"    placeholder="Nhập kiến thức hoặc năng lực sinh viên cần đạt" rows={3} maxLength={1000} required disabled={busy} value={form.description} onChange={event => updateForm('description', event.target.value)} />

        {editing !== 'new' && (
          <button
            type="button"
            role="switch"
            aria-label="Hoạt động"
            aria-checked={form.isActive}
            disabled={busy}
            onClick={() => setForm({ ...form, isActive: !form.isActive })}
            className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#7290B0] bg-white px-3 py-3 text-left transition enabled:hover:border-[#4988C4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:opacity-50 sm:col-span-2"
          >
            <span>
              <span className="block text-sm font-bold text-[#0F2854]">Hoạt động</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-[#1E3A5F]">Cho phép chọn CLO khi tạo câu hỏi.</span>
            </span>
            <span aria-hidden="true" className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', form.isActive ? 'bg-[#16836a]' : 'bg-[#64748b]')}>
              <span className={cn('absolute top-0.5 left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform motion-reduce:transition-none', form.isActive && 'translate-x-5')} />
            </span>
          </button>
        )}
      </form>
    </FormDialog>}
    {deleting && <ConfirmDialog
      tone="danger"
      title={`Xác nhận xóa ${deleting.cloCode}`}
      message="CLO đang được câu hỏi hoặc cấu trúc đề sử dụng sẽ được giữ lại."
      confirmLabel="Xác nhận xóa"
      cancelLabel="Hủy"
      pending={busy}
      onConfirm={() => void remove()}
      onCancel={() => setDeleting(null)}
    />}
  </div>
}
