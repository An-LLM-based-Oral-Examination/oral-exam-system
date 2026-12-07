import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { LoadingState } from '@/components/common/LoadingState'
import { SearchField } from '@/components/common/SearchField'
import { pickCurrentSemester } from '@/lib/semester'
import { useSearchInput } from '@/hooks/useSearchInput'
import { ClassCapacity } from '@/components/common/ClassCapacity'
import { CompactPagination } from '@/components/common/CompactPagination'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  UsersRound,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { StatusToast } from '@/components/common/toast'
import { toast } from '@/components/common/toastStore'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { scheduleUi } from '@/lib/scheduleUi'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { classService } from '@/services/class.service'
import type { LecturerCourseOffering, ManagedClass, SemesterOption } from '@/types/class.types'

function getErrorMessage(error: unknown) {
  const message = userMessage(error, 'Không tải được dữ liệu lớp học. Vui lòng thử lại.')
  return message.replace(/^VALIDATION\s*[:\-–—]\s*/i, '').trim() || 'Không tải được dữ liệu lớp học. Vui lòng thử lại.'
}

const COURSE_CODE_TONES = [
  'border border-[#7CB0E0] bg-[#4988C4]/16 text-[#1C4D8D]',
  'border border-[#14765e]/30 bg-[#e8f8f3] text-[#14765e]',
  'border border-[#9a530d]/30 bg-[#fff4e8] text-[#9a530d]',
  'border border-[#6d4cc4]/30 bg-[#f3eefe] text-[#6d4cc4]',
  'border border-[#0e7490]/30 bg-[#e7f6fb] text-[#0e7490]',
  'border border-[#b8344b]/30 bg-[#fdecef] text-[#b8344b]',
  'border border-[#3d7a2a]/30 bg-[#eef8e8] text-[#3d7a2a]',
  'border border-[#be185d]/30 bg-[#fff0f6] text-[#be185d]',
]

function courseToneIndex(code: string) {
  let hash = 0
  for (let index = 0; index < code.length; index += 1) hash = (hash * 31 + code.charCodeAt(index)) >>> 0
  return hash
}

function courseCodeTone(code: string) {
  return COURSE_CODE_TONES[courseToneIndex(code) % COURSE_CODE_TONES.length]
}

export function LecturerClassManagementPage() {
  const [offerings, setOfferings] = useState<LecturerCourseOffering[]>([])
  const [semesterCatalog, setSemesterCatalog] = useState<SemesterOption[]>([])
  const [classSemesterEntries, setClassSemesterEntries] = useState<Array<[string, string]>>([])
  const [classes, setClasses] = useState<ManagedClass[]>([])
  const [semesterId, setSemesterId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [courseCode, setCourseCode] = useState('ALL')
  const [classPage, setClassPage] = useState(1)
  const classSearch = useSearchInput(() => setClassPage(1))
  const appliedClassSearch = classSearch.query
  const [classPageSize, setClassPageSize] = useState(() =>
    window.matchMedia('(min-width: 80rem)').matches ? 6 : window.matchMedia('(min-width: 40rem)').matches ? 4 : 2,
  )
  const navigate = useNavigate()
  const loadRequestIdRef = useRef(0)

  useEffect(() => {
    const wide = window.matchMedia('(min-width: 80rem)')
    const medium = window.matchMedia('(min-width: 40rem)')
    const update = () => {
      setClassPageSize(wide.matches ? 6 : medium.matches ? 4 : 2)
      setClassPage(1)
    }
    wide.addEventListener('change', update)
    medium.addEventListener('change', update)
    return () => {
      wide.removeEventListener('change', update)
      medium.removeEventListener('change', update)
    }
  }, [])

  const load = useCallback(async (selectedSemester: string) => {
    const requestId = ++loadRequestIdRef.current
    setLoading(true)
    setError('')
    try {
      const [offeringResult, semesterResult, allClassesResult] = await Promise.all([
        classService.listMyOfferings(),
        classService.listSemesters(),
        selectedSemester ? Promise.resolve(null) : classService.listLecturerClasses(),
      ])
      const knownClassSemesters = new Map<string, string>()
      if (allClassesResult) {
        for (const cls of allClassesResult) {
          if (cls.semesterId) knownClassSemesters.set(cls.semesterId, cls.semesterCode)
        }
      }
      const assignedIds = new Set([
        ...offeringResult.map((item) => item.semesterId).filter(Boolean),
        ...knownClassSemesters.keys(),
      ])
      const assignedSemesters = semesterResult.filter((item) => assignedIds.has(item.id))
      const current = pickCurrentSemester(assignedSemesters.length > 0 ? assignedSemesters : semesterResult)
      const nextId = selectedSemester || current?.id || assignedSemesters[0]?.id || semesterResult[0]?.id || ''
      const classResult = selectedSemester
        ? await classService.listLecturerClasses(nextId)
        : allClassesResult
          ? nextId
            ? allClassesResult.filter((item) => item.semesterId === nextId)
            : allClassesResult
          : []
      if (requestId !== loadRequestIdRef.current) return
      setOfferings(offeringResult)
      setSemesterCatalog(semesterResult)
      if (allClassesResult) {
        setClassSemesterEntries([...knownClassSemesters.entries()])
      }
      setSemesterId(nextId)
      setClasses(classResult)
    } catch (loadError) {
      if (requestId !== loadRequestIdRef.current) return
      setError(getErrorMessage(loadError))
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    return scheduleUi(() => {
      void load('')
    })
  }, [load])

  const semesters = useMemo(() => {
    const assigned = new Map<string, string>()
    for (const item of offerings) {
      if (item.semesterId) assigned.set(item.semesterId, item.semesterCode)
    }
    for (const [id, code] of classSemesterEntries) {
      if (id && !assigned.has(id)) assigned.set(id, code)
    }
    for (const cls of classes) {
      if (cls.semesterId && !assigned.has(cls.semesterId)) {
        assigned.set(cls.semesterId, cls.semesterCode)
      }
    }
    return [...assigned.entries()].map(([id, code]) => ({
      value: id,
      label: semesterCatalog.find((item) => item.id === id)?.name || code,
    }))
  }, [classSemesterEntries, classes, offerings, semesterCatalog])

  const visibleOfferings = offerings.filter((item) => item.semesterId === semesterId)
  const courseOptions = useMemo(() => {
    const map = new Map<string, string>()
    for (const item of visibleOfferings) {
      if (item.courseCode) map.set(item.courseCode, item.courseName || item.courseCode)
    }
    if (map.size === 0) return []
    return [
      { value: 'ALL', label: 'Tất cả môn' },
      ...[...map.entries()].map(([code, name]) => ({ value: code, label: `${code} · ${name}` })),
    ]
  }, [visibleOfferings])
  const searchTerm = appliedClassSearch.trim().toLocaleLowerCase('vi-VN')
  const visibleClasses = classes.filter((item) => {
    const matchesCourse = courseCode === 'ALL' || item.courseCode === courseCode
    const matchesSearch = !searchTerm || [item.name, item.code, item.courseCode, item.courseName].some(
      (value) => value?.toLocaleLowerCase('vi-VN').includes(searchTerm),
    )
    return matchesCourse && matchesSearch
  })
  const classPageCount = Math.max(1, Math.ceil(visibleClasses.length / classPageSize))
  const currentClassPage = Math.min(classPage, classPageCount)
  const classStart = (currentClassPage - 1) * classPageSize
  const pageClasses = visibleClasses.slice(classStart, classStart + classPageSize)

  return (
    <div lang="vi" className={ds.page}>
      <StatusToast
        notice={notice}
        error={error}
        onDismiss={() => {
          setError('')
          setNotice('')
        }}
      />

      <section className={ds.section}>
        <div className={cn(ds.sectionHeader, 'flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-between')}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}>
                  <UsersRound className={ds.sectionIcon} />
                </span>
                <h2 className={ds.sectionTitle}>Lớp học của tôi</h2>
                <span className={ds.sectionBadge}>{visibleClasses.length} lớp</span>
              </div>
              <p className={ds.sectionHint}>Quản lý lớp theo học kỳ và môn được phân công</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <FilterDropMenu
                label="Học kỳ"
                value={semesterId}
                disabled={loading}
                onChange={(value) => {
                  setSemesterId(value)
                  setClassPage(1)
                  setCourseCode('ALL')
                  void load(value)
                }}
                options={semesters}
                emptyText={loading ? 'Đang tải…' : 'Chưa có học kỳ'}
                className="w-40 max-w-full shrink-0"
                menuMinWidth={ds.filterMenuMinWidth}
              />
              <FilterDropMenu
                label="Môn"
                value={courseOptions.some((item) => item.value === courseCode) ? courseCode : 'ALL'}
                disabled={loading}
                onChange={(value) => {
                  setCourseCode(value)
                  setClassPage(1)
                }}
                options={courseOptions}
                emptyText={loading ? 'Đang tải…' : 'Chưa có môn trong kỳ này'}
                className="w-48 max-w-full shrink-0"
                menuMinWidth={ds.filterMenuMinWidth}
                wrapOptions
              />
              <div className="relative w-64 max-w-full shrink-0 sm:w-72">
                <SearchField
                  type="search"
                  aria-label="Tìm theo tên lớp, mã lớp hoặc mã môn"
                  placeholder="Tìm tên lớp, mã lớp, mã môn"
                  value={classSearch.draft}
                  onChange={(event) => classSearch.change(event.target.value)}
                  onKeyDown={classSearch.onKeyDown}
                  className={cn(ds.field, 'h-10 min-h-10 w-full rounded-full pr-3 pl-10 shadow-[0_2px_8px_rgba(23,48,96,0.04)] transition')}
                />
              </div>
              <button type="button" className={cn(ds.primaryButton, 'min-h-10 shrink-0 whitespace-nowrap')} onClick={() => setCreateOpen(true)}>
                <Plus className="size-3.5" />
                Tạo lớp
              </button>
            </div>
        </div>
        <div className={ds.sectionBody}>
          {error && (
            <div
              role="alert"
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm font-semibold text-[#a43c47]"
            >
              <span className="flex items-center gap-2">
                <AlertCircle className="size-4 shrink-0" />
                {error}
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => void load(semesterId)}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-[#c2415b] bg-white px-3 text-xs font-bold text-[#a43c47] transition hover:bg-[#ffe9ed] disabled:opacity-50"
              >
                <RefreshCw className={cn('size-3.5', loading && 'animate-spin motion-reduce:animate-none')} />
                Thử lại
              </button>
            </div>
          )}
          {loading ? (
            <LoadingState label="Đang tải lớp…" />
          ) : error && classes.length === 0 ? null : visibleClasses.length === 0 ? (
            <EmptyState
              icon={UsersRound}
              title={searchTerm ? 'Không tìm thấy lớp phù hợp' : 'Chưa có lớp trong bộ lọc này'}
              description={searchTerm ? 'Thử tên lớp hoặc mã lớp khác.' : 'Đổi học kỳ/môn hoặc tạo lớp mới cho môn được phân công.'}
              action={searchTerm ? undefined : (
                <button type="button" className={ds.primaryButton} onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" />
                  Tạo lớp
                </button>
              )}
            />
          ) : (
            <div className="space-y-5">
              <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {pageClasses.map((item) => (
                  <li key={item.id}>
                    <LecturerClassCard item={item} onOpen={(classId) => navigate(`/lecturer/classes/${classId}`)} />
                  </li>
                ))}
              </ul>
              <CompactPagination
                label="Phân trang lớp học của tôi"
                page={currentClassPage}
                pageCount={classPageCount}
                onPageChange={setClassPage}
              />
            </div>
          )}
        </div>
      </section>

      {createOpen && (
        <CreateClassDialog
          offerings={visibleOfferings.length > 0 ? visibleOfferings : offerings}
          onClose={() => setCreateOpen(false)}
          onCreated={(name) => {
            setCreateOpen(false)
            setNotice(`Đã tạo lớp “${name}”.`)
            void load(semesterId)
          }}
        />
      )}


    </div>
  )
}

function classShiftLine(item: ManagedClass) {
  if (item.activeShiftCount > 0) return `${item.activeShiftCount} ca đang diễn ra`
  if (item.shiftCount > 0) return 'Chưa có ca đang diễn ra'
  return 'Chưa có ca'
}

function LecturerClassCard({
  item,
  onOpen,
}: {
  item: ManagedClass
  onOpen: (classId: string) => void
}) {

  return (
    <article
      role="button"
      tabIndex={0}
      onClick={() => onOpen(item.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(item.id)
        }
      }}
      className={cn(
        'group relative flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[22px] border border-[#4988C4] text-left transition duration-200',
        'bg-[linear-gradient(180deg,#EAF5FB_0%,#F8FBFD_22%,#FFFFFF_48%,#FFFFFF_100%)]',
        'hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[linear-gradient(180deg,#DCEFFA_0%,#F4FBFD_24%,#F8FBFD_52%,#F8FBFD_100%)] hover:shadow-[0_14px_28px_rgba(15,40,84,0.16)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
        ds.panelShadow,
      )}
    >
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-14 overflow-hidden rounded-t-[21px]"
        aria-hidden="true"
      >
        <div className="absolute inset-x-6 top-0 h-10 bg-[radial-gradient(ellipse_at_top,rgba(73,136,196,0.18)_0%,rgba(189,232,245,0.12)_42%,transparent_72%)]" />
        <div className={ds.softCardAccentLine} />
      </div>
      <div className="relative flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex h-7 items-center rounded-lg border border-current/25 px-2.5 text-xs font-black tracking-[0.05em]',
                courseCodeTone(item.courseCode),
              )}
            >
              {item.courseCode}
            </span>
            <span className="inline-flex h-7 items-center gap-1 rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2.5 text-xs font-bold text-[#1C4D8D]">
              <CalendarDays className="size-3 shrink-0" aria-hidden="true" />
              {item.semesterCode}
            </span>
          </div>
        </div>

        <p className="mt-3 text-[11px] font-bold tracking-[0.08em] text-[#1E3A5F] uppercase">
          {item.code || 'Mã lớp'}
        </p>
        <h3 className="mt-1 line-clamp-2 text-[1.35rem] leading-snug font-bold tracking-[-0.03em] text-[#0F2854]">
          {item.name}
        </h3>
        <p className="mt-1 line-clamp-1 text-sm font-semibold text-[#1E3A5F]">{item.courseName}</p>

        <ClassCapacity enrolledCount={item.enrolledCount} maxStudents={item.maxStudents} />

        <p className={cn('mt-3 text-sm font-bold', item.activeShiftCount > 0 ? 'text-[#14765e]' : 'text-[#1E3A5F]')}>
          {classShiftLine(item)}
        </p>

        <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
          <span className="text-xs font-semibold text-[#1E3A5F]">Mở lớp</span>
          <span className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition group-hover:border-[#1C4D8D] group-hover:bg-[#E7F3FB]">
            Chi tiết
            <ArrowRight className="size-3.5 transition group-hover:translate-x-0.5" aria-hidden="true" />
          </span>
        </div>
      </div>
    </article>
  )
}


type CreateClassFieldErrors = {
  offeringId?: string
  code?: string
  name?: string
  password?: string
  maxStudents?: string
}

function CreateClassDialog({
  offerings,
  onClose,
  onCreated,
}: {
  offerings: LecturerCourseOffering[]
  onClose: () => void
  onCreated: (name: string) => void
}) {
  const [offeringId, setOfferingId] = useState(offerings[0]?.courseOfferingId ?? '')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [maxStudentsInput, setMaxStudentsInput] = useState('35')
  const [busy, setBusy] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<CreateClassFieldErrors>({})
  const submitPendingRef = useRef(false)
  const parsedMaxStudents =
    maxStudentsInput.trim() === '' ? Number.NaN : Number(maxStudentsInput.trim())

  const clearFieldError = (key: keyof CreateClassFieldErrors) => {
    setSubmitError('')
    setFieldErrors((current) => {
      if (!current[key]) return current
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  const validate = (): CreateClassFieldErrors => {
    const next: CreateClassFieldErrors = {}
    if (!offeringId) next.offeringId = 'Chọn môn được phân công.'
    if (code.trim().length < 2) next.code = 'Mã lớp cần ít nhất 2 ký tự.'
    if (name.trim().length < 2) next.name = 'Tên lớp cần ít nhất 2 ký tự.'
    if (password.trim().length < 8) next.password = 'Mật khẩu cần ít nhất 8 ký tự.'
    else if (password.trim().length > 128) next.password = 'Mật khẩu tối đa 128 ký tự.'
    if (
      !Number.isInteger(parsedMaxStudents) ||
      parsedMaxStudents < 1 ||
      parsedMaxStudents > 200
    ) {
      next.maxStudents = 'Sĩ số từ 1 đến 200.'
    }
    return next
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || submitPendingRef.current) return

    const nextErrors = validate()
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setSubmitError('')
    setFieldErrors({})
    try {
      await classService.createClass({
        courseOfferingId: offeringId,
        code: code.trim(),
        name: name.trim(),
        password: password.trim(),
        maxStudents: parsedMaxStudents,
      })
      onCreated(name.trim())
    } catch (createError) {
      const message = getErrorMessage(createError)
      setSubmitError(message)
      toast.error(message)
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      titleId="create-class-title"
      eyebrow="Quản lý lớp học"
      title="Tạo lớp mới"
      icon={Plus}
      onClose={onClose}
      busy={busy}
      footer={(
        <SubmitDialogFooter form="create-class-form" label="Tạo lớp" busyLabel="Đang tạo…" busy={busy} disabled={offerings.length === 0} icon={Plus} onCancel={onClose} />
      )}
    >
      <form id="create-class-form" onSubmit={(event) => void submit(event)} className="space-y-3" noValidate>
        {submitError ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2.5 text-xs font-semibold text-[#b8344b]"
          >
            {submitError}
          </div>
        ) : null}
        <div className="block">
          <span className={fieldLabelClass(Boolean(fieldErrors.offeringId))}>Môn được phân công</span>
          <FilterDropMenu
            label="Chọn môn được phân công"
            value={offeringId}
            onChange={(value) => {
              setOfferingId(value)
              clearFieldError('offeringId')
            }}
            options={offerings.map((item) => ({
              value: item.courseOfferingId,
              label: `${item.courseCode} · ${item.courseName}${item.semesterCode ? ` (${item.semesterCode})` : ''}`,
            }))}
            emptyText="Chưa có môn được phân công"
            invalid={Boolean(fieldErrors.offeringId)}
            className="mt-1.5 w-full"
          />
          <FieldError message={fieldErrors.offeringId} />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={fieldLabelClass(Boolean(fieldErrors.code))}>Mã lớp</span>
            <input
              value={code}
              onChange={(event) => {
                setCode(event.target.value)
                clearFieldError('code')
              }}
              maxLength={50}
              aria-invalid={Boolean(fieldErrors.code) || undefined}
              className={cn(ds.field, 'mt-1.5', fieldErrors.code && fieldInvalidClass)}
              placeholder="SE1802-CSD"
            />
            <FieldError message={fieldErrors.code} />
          </label>
          <label className="block">
            <span className={fieldLabelClass(Boolean(fieldErrors.name))}>Tên lớp</span>
            <input
              value={name}
              onChange={(event) => {
                setName(event.target.value)
                clearFieldError('name')
              }}
              maxLength={150}
              aria-invalid={Boolean(fieldErrors.name) || undefined}
              className={cn(ds.field, 'mt-1.5', fieldErrors.name && fieldInvalidClass)}
              placeholder="Lớp SE1802-CSD"
            />
            <FieldError message={fieldErrors.name} />
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-[1fr_8.5rem]">
          <div className="block">
            <label htmlFor="create-class-join-password" className={fieldLabelClass(Boolean(fieldErrors.password))}>
              Mật khẩu tham gia
            </label>
            <div className="relative mt-1.5">
              <input
                id="create-class-join-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value)
                  clearFieldError('password')
                }}
                aria-invalid={Boolean(fieldErrors.password) || undefined}
                className={cn(ds.field, 'pr-10', fieldErrors.password && fieldInvalidClass)}
                placeholder="Ít nhất 8 ký tự"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                aria-pressed={showPassword}
                onClick={() => setShowPassword((visible) => !visible)}
                className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#1E3A5F] transition hover:bg-[#E7F3FB] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D]"
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </button>
            </div>
            <FieldError message={fieldErrors.password} />
          </div>
          <label className="block">
            <span className={fieldLabelClass(Boolean(fieldErrors.maxStudents))}>Sĩ số tối đa</span>
            <input
              type="number"
              min={1}
              max={200}
              value={maxStudentsInput}
              onChange={(event) => {
                setMaxStudentsInput(event.target.value)
                clearFieldError('maxStudents')
              }}
              aria-invalid={Boolean(fieldErrors.maxStudents) || undefined}
              className={cn(ds.field, 'mt-1.5', fieldErrors.maxStudents && fieldInvalidClass)}
            />
            <FieldError message={fieldErrors.maxStudents} />
          </label>
        </div>
      </form>
    </FormDialog>
  )
}
