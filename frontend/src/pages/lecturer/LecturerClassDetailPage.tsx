import { DialogScope } from '@/design/DialogContext'
import { SectionHeader } from '@/design/ui'
import { ListPagination } from '@/components/common/ListPagination'
import { LoadingState } from '@/components/common/LoadingState'
import { SearchField } from '@/components/common/SearchField'
import { BackLink } from '@/components/common/BackLink'
import { SEARCH_DELAY_MS, useSearchInput } from '@/hooks/useSearchInput'
import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Check,
  ClipboardList,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  LoaderCircle,
  Lock,
  Pencil,
  Plus,
  Search,
  Trash2,
  Unlock,
  Users,
  UserMinus,
  UsersRound,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { Button } from '@/components/common/Button'
import { RosterDate } from '@/components/common/RosterDate'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass, fieldLabelClass } from '@/components/common/formFieldClasses'
import { toast } from '@/components/common/toastStore'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { scheduleUi } from '@/lib/scheduleUi'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { InClassShiftHubPage } from '@/pages/lecturer/InClassShiftHubPage'
import { classService } from '@/services/class.service'
import type {
  ClassDetail,
  ClassStudent,
  ClassStudentLookup,
  ResetClassPasswordResponse,
} from '@/types/class.types'

type DetailTab = 'shifts' | 'students'

function formatClassError(error: unknown, fallback: string) {
  const message = userMessage(error, fallback)
  return message.replace(/^VALIDATION\s*[:\-–—]\s*/i, '').trim() || fallback
}

async function copyText(value: string): Promise<boolean> {
  if (!value) return false
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
  } catch {
    // Fallback sang execCommand khi Clipboard API bị hạn chế
  }
  if (typeof document === 'undefined' || !document.body) return false
  const textarea = document.createElement('textarea')
  textarea.value = value
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.opacity = '0'
  try {
    document.body.appendChild(textarea)
    textarea.select()
    return typeof document.execCommand === 'function' ? document.execCommand('copy') : false
  } catch {
    return false
  } finally {
    textarea.value = ''
    textarea.remove()
  }
}

function joinMethodLabel(value: string) {
  const key = value.toLowerCase()
  if (key === 'assigned') return 'Được thêm'
  if (key === 'self' || key === 'self_enroll') return 'Tự tham gia'
  if (key === 'password') return 'Mật khẩu'
  return value || 'Tham gia'
}

function nameInitial(name: string) {
  const part = name.trim().split(/\s+/).filter(Boolean).at(-1) || '?'
  return part.slice(0, 1).toUpperCase()
}

export function LecturerClassDetailPage() {
  const { classId = '' } = useParams()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab: DetailTab = searchParams.get('tab') === 'students' ? 'students' : 'shifts'
  const [detail, setDetail] = useState<ClassDetail | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deletingClass, setDeletingClass] = useState(false)
  const [sessionJoinPassword, setSessionJoinPassword] = useState<string | null>(null)
  const [removing, setRemoving] = useState<ClassStudent | null>(null)
  const [removingBusy, setRemovingBusy] = useState(false)
  const loadRequestIdRef = useRef(0)
  const removePendingRef = useRef(false)
  const deletePendingRef = useRef(false)

  const load = useCallback(async (targetClassId: string) => {
    if (!targetClassId) return
    const requestId = ++loadRequestIdRef.current
    setLoading(true)
    setLoadError('')
    try {
      const nextDetail = await classService.getClassDetail(targetClassId)
      if (requestId !== loadRequestIdRef.current) return
      setDetail(nextDetail)
    } catch (error) {
      if (requestId !== loadRequestIdRef.current) return
      const message = formatClassError(error, 'Không tải được dữ liệu lớp học. Vui lòng thử lại.')
      setLoadError(message)
      setDetail((current) => (current?.classId === targetClassId ? current : null))
    } finally {
      if (requestId === loadRequestIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    return scheduleUi(() => {
      setDetail((current) => (current?.classId === classId ? current : null))
      setLoadError('')
      setSessionJoinPassword(null)
      setResetOpen(false)
      void load(classId)
    })
  }, [classId, load])

  const selectTab = (next: DetailTab) => {
    const params = new URLSearchParams(searchParams)
    params.set('tab', next)
    setSearchParams(params, { replace: true })
  }

  const confirmRemove = async () => {
    if (!detail || !removing || removingBusy || removePendingRef.current) return
    removePendingRef.current = true
    setRemovingBusy(true)
    try {
      await classService.dropStudent(detail.classId, removing.studentId)
      toast.success(`Đã xóa ${removing.fullName} khỏi lớp.`)
      setRemoving(null)
      await load(detail.classId)
    } catch (removeError) {
      toast.error(userMessage(removeError, 'Không xóa được sinh viên. Vui lòng thử lại.'))
    } finally {
      removePendingRef.current = false
      setRemovingBusy(false)
    }
  }

  const confirmDeleteClass = async () => {
    if (!detail || deletingClass || deletePendingRef.current) return
    deletePendingRef.current = true
    setDeletingClass(true)
    try {
      await classService.deleteClass(detail.classId)
      toast.success(`Đã xóa lớp “${detail.name || detail.code}”.`)
      navigate('/lecturer/classes')
    } catch (deleteError) {
      toast.error(formatClassError(deleteError, 'Không xóa được lớp học. Vui lòng thử lại.'))
      deletePendingRef.current = false
      setDeletingClass(false)
    }
  }

  return (
    <DialogScope name={detail?.name || detail?.code}>
      <div lang="vi" className={cn(ds.page, 'pb-8')}>
      <div className="space-y-3">
      <BackLink
        to="/lecturer/classes">Về danh sách</BackLink>

      <div className="space-y-6">
      {loading && !detail ? (
        <LoadingState label="Đang tải lớp…" />
      ) : null}

      {loadError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-500 bg-[#fdecec] px-4 py-3 text-sm font-semibold text-[#b8344b]"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void load(classId)}
            disabled={loading}
            className="inline-flex min-h-8 items-center rounded-lg border border-rose-500 bg-white px-3 text-xs font-bold text-[#b8344b] transition enabled:hover:bg-[#fff7f8] disabled:opacity-60"
          >
            Thử lại
          </button>
        </div>
      ) : null}

      {detail ? (
        <>
          <section className={cn(ds.section, 'overflow-hidden')}>
            <div className={cn(ds.sectionHeader, 'space-y-3')}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className={cn(ds.sectionHeading, 'flex-1')}>
                  <div className={ds.sectionTitleRow}>
                    <span className={ds.sectionIconWrap}>
                      <UsersRound className={ds.sectionIcon} />
                    </span>
                    <h1 className={cn(ds.sectionTitle, 'wrap-anywhere')}>{detail.name || detail.code}</h1>
                  </div>
                  <p className={cn(ds.sectionHint, 'flex flex-wrap items-center gap-x-2 gap-y-1')}>
                    <span>{detail.courseName || detail.code}</span>
                    {detail.courseCode ? (
                      <>
                        <span className="text-[#82aedb]" aria-hidden="true">·</span>
                        <span className="font-bold text-[#1C4D8D]">{detail.courseCode}</span>
                      </>
                    ) : null}
                    {detail.semesterCode ? (
                      <>
                        <span className="text-[#82aedb]" aria-hidden="true">·</span>
                        <span className="font-bold text-[#1C4D8D]">{detail.semesterCode}</span>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
                  <Button type="button" variant="outline" onClick={() => setEditOpen(true)}>
                    <Pencil className="size-4" aria-hidden="true" />
                    Sửa lớp
                  </Button>
                  <Button type="button" variant="danger" onClick={() => setDeleteOpen(true)}>
                    <Trash2 className="size-4" aria-hidden="true" />
                    Xóa lớp
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                  <div className="inline-flex h-10 min-w-0 max-w-full items-center gap-2 rounded-xl border border-[#9EB7D2] bg-white py-1.5 pr-1.5 pl-2.5">
                    <KeyRound className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <span className="text-[11px] font-bold tracking-[0.04em] text-[#1E3A5F] uppercase">
                      Mật khẩu
                    </span>
                    <JoinPasswordReveal
                      key={sessionJoinPassword ?? detail.joinPassword ?? 'none'}
                      password={sessionJoinPassword ?? detail.joinPassword}
                      hasPassword={detail.hasPassword}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setLoadError('')
                      setResetOpen(true)
                    }}
                    className={cn(ds.outlineButton, 'h-10 min-h-10 shrink-0 px-3 text-xs')}
                  >
                    <KeyRound className="size-3.5" aria-hidden="true" />
                    Đổi mật khẩu
                  </button>
                </div>
                <span className={ds.infoChip}>
                  <Users className="size-3.5 shrink-0" aria-hidden="true" />
                  {detail.enrolledCount}/{detail.maxStudents} SV
                </span>
                <span className={detail.isJoinEnabled ? ds.successChip : ds.infoChip}>
                  {detail.isJoinEnabled ? (
                    <Unlock className="size-3.5 shrink-0" aria-hidden="true" />
                  ) : (
                    <Lock className="size-3.5 shrink-0" aria-hidden="true" />
                  )}
                  {detail.isJoinEnabled ? 'Đang mở' : 'Đã khóa'}
                </span>
              </div>

              <div
                className="grid w-full grid-cols-2 gap-1 rounded-2xl border border-[#9EB7D2] bg-white p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                role="tablist"
                aria-label="Nội dung lớp"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'shifts'}
                  onClick={() => selectTab('shifts')}
                  className={cn(
                    'group inline-flex h-10 items-center justify-center gap-2 rounded-[14px] px-3 py-2 text-[15px] font-bold transition duration-200',
                    tab === 'shifts'
                      ? 'bg-[#1C4D8D] text-white shadow-[0_8px_18px_rgba(28,77,141,0.28)]'
                      : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
                  )}
                >
                  <ClipboardList
                    className={cn(
                      'size-4 shrink-0 transition',
                      tab === 'shifts' ? 'text-[#BDE8F5]' : 'text-[#1E3A5F] group-hover:text-[#1C4D8D]',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">Ca kiểm tra</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'students'}
                  onClick={() => selectTab('students')}
                  className={cn(
                    'group inline-flex h-10 items-center justify-center gap-2 rounded-[14px] px-3 py-2 text-[15px] font-bold transition duration-200',
                    tab === 'students'
                      ? 'bg-[#1C4D8D] text-white shadow-[0_8px_18px_rgba(28,77,141,0.28)]'
                      : 'text-[#1E3A5F] hover:bg-[#F4FBFD] hover:text-[#0F2854]',
                  )}
                >
                  <Users
                    className={cn(
                      'size-4 shrink-0 transition',
                      tab === 'students' ? 'text-[#BDE8F5]' : 'text-[#1E3A5F] group-hover:text-[#1C4D8D]',
                    )}
                    aria-hidden="true"
                  />
                  <span className="truncate">Sinh viên</span>
                </button>
              </div>
            </div>
          </section>

          {tab === 'shifts' ? (
            <InClassShiftHubPage key={detail.classId} classId={detail.classId} embedded />
          ) : (
            <StudentRoster
              key={detail.classId}
              detail={detail}
              onAdd={() => setAddOpen(true)}
              onRemove={setRemoving}
            />
          )}
        </>
      ) : null}
      </div>
      </div>

      {addOpen && detail ? (
        <AddStudentDialog
          classId={detail.classId}
          onClose={() => setAddOpen(false)}
          onAdded={async (name) => {
            setAddOpen(false)
            toast.success(`Đã thêm ${name} vào lớp.`)
            await load(detail.classId)
          }}
        />
      ) : null}

      {resetOpen && detail ? (
        <ResetClassPasswordDialog
          detail={detail}
          onClose={() => setResetOpen(false)}
          onResetSuccess={async (response) => {
            setResetOpen(false)
            setSessionJoinPassword(response.joinPassword)
            setDetail((current) =>
              current && current.classId === (response.classId || detail.classId)
                ? {
                    ...current,
                    joinCode: response.joinCode || current.joinCode,
                    hasPassword: response.hasPassword,
                    isJoinEnabled: response.isJoinEnabled,
                  }
                : current,
            )
            toast.success('Đã đổi mật khẩu lớp.')
            await load(detail.classId)
          }}
        />
      ) : null}

      {editOpen && detail ? (
        <EditClassDialog
          detail={detail}
          onClose={() => setEditOpen(false)}
          onSaved={async () => {
            setEditOpen(false)
            toast.success('Đã cập nhật thông tin lớp học.')
            await load(detail.classId)
          }}
        />
      ) : null}

      {deleteOpen && detail ? (
        <ConfirmDialog
          tone="danger"
          icon={Trash2}
          title="Xóa lớp học phần?"
          message={`Xóa mềm lớp “${detail.name || detail.code}”. Chỉ xóa được khi lớp không có ca kiểm tra đang mở hoặc đã khóa điểm.`}
          confirmLabel="Xóa lớp"
          cancelLabel="Hủy"
          pending={deletingClass}
          onConfirm={() => void confirmDeleteClass()}
          onCancel={() => {
            if (!deletingClass) setDeleteOpen(false)
          }}
        />
      ) : null}

      {removing ? (
        <ConfirmDialog
          tone="danger"
          title="Xóa sinh viên"
          message={`Xóa ${removing.fullName} khỏi lớp. Sinh viên không vào ca mới của lớp này. Bài đã nộp vẫn nằm ở bảng điểm.`}
          confirmLabel="Xóa"
          cancelLabel="Hủy"
          pending={removingBusy}
          onConfirm={() => void confirmRemove()}
          onCancel={() => {
            if (!removingBusy) setRemoving(null)
          }}
        />
      ) : null}
    </div>
    </DialogScope>
  )
}

function StudentRoster({
  detail,
  onAdd,
  onRemove,
}: {
  detail: ClassDetail
  onAdd: () => void
  onRemove: (student: ClassStudent) => void
}) {
  const [page, setPage] = useState(1)
  const keywordInput = useSearchInput(() => setPage(1))
  const keyword = keywordInput.query.toLocaleLowerCase('vi-VN')
  const students = detail.students.filter((student) => {
    const text = `${student.fullName} ${student.studentCode} ${student.email}`.toLocaleLowerCase('vi-VN')
    return text.includes(keyword)
  })
  const pageCount = Math.max(1, Math.ceil(students.length / SECTION_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const start = (currentPage - 1) * SECTION_LIST_PAGE_SIZE
  const visibleStudents = students.slice(start, start + SECTION_LIST_PAGE_SIZE)

  return (
    <section className={ds.section}>
      <SectionHeader
        icon={Users}
        title="Danh sách sinh viên"
        badge={`${students.length} sinh viên`}
        hint="Sinh viên đang tham gia lớp này"
        className="flex-row flex-wrap items-center justify-between p-5 sm:p-5"
        action={
          <div className="flex flex-wrap items-center gap-2">
          <label className={cn('relative', ds.searchControl)}>
            <span className="sr-only">Tìm sinh viên</span>
            <SearchField
              value={keywordInput.draft}
              onChange={(event) => keywordInput.change(event.target.value)}
              onKeyDown={keywordInput.onKeyDown}
              placeholder="Tên, mã hoặc email"
              className="h-10 w-full rounded-full border border-[#4988C4] bg-white py-0 pr-4 pl-9 text-sm font-semibold text-[#0F2854] shadow-[0_2px_8px_rgba(23,48,96,0.04)] outline-none placeholder:font-medium placeholder:text-[#27476E] focus:ring-2 focus:ring-[#1C4D8D]/15"
            />
          </label>
          <button type="button" className={cn(ds.primaryButton, 'min-h-10')} onClick={onAdd}>
            <Plus className="size-3.5" />
            Thêm sinh viên
          </button>
        </div>
        }
      />
      <div className={students.length === 0 ? ds.listState : ''}>
        {detail.students.length === 0 ? (
          <EmptyState
            icon={Users}
            title="Lớp chưa có sinh viên"
            description="Thêm sinh viên bằng mã hoặc email."
            action={
              <button type="button" onClick={onAdd} className={ds.primaryButton}>
                <Plus className="size-3.5" aria-hidden="true" />
                Thêm sinh viên
              </button>
            }
          />
        ) : students.length === 0 ? (
          <EmptyState icon={Search} title="Không có sinh viên khớp từ khóa" />
        ) : (
          <ul aria-label="Danh sách sinh viên trong lớp" className={ds.dividedList}>
            {visibleStudents.map((student) => (
              <li
                key={student.studentId}
                className={cn(ds.dividedListRow, 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 transition-colors hover:bg-[#F3F8FC] md:grid-cols-[minmax(0,1fr)_auto_auto] lg:gap-6')}
              >
                <div className="col-span-2 flex min-w-0 items-start gap-3 md:col-span-1">
                  <span className={cn(ds.listRowIcon, 'text-sm font-bold')} aria-hidden="true">
                    {nameInitial(student.fullName)}
                  </span>
                  <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                    <p className="text-base leading-snug font-bold text-[#0F2854]">{student.fullName}</p>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <span className="font-mono text-xs font-bold text-[#1C4D8D]">{student.studentCode || 'Chưa có mã'}</span>
                      <span className="min-w-0 text-sm text-[#1E3A5F]">{student.email}</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 md:grid md:grid-cols-[8rem_7.5rem]">
                  <RosterDate label="Ngày tham gia" value={student.enrolledAt} />
                  <span className={cn(ds.infoChip, 'w-fit')}>{joinMethodLabel(student.joinMethod)}</span>
                </div>
                <button
                  type="button"
                  className={cn(ds.dangerOutlineButton, ds.listRowAction, 'shrink-0 self-end md:self-center')}
                  aria-label={`Xóa ${student.fullName}`}
                  onClick={() => onRemove(student)}
                >
                  <UserMinus className="size-3.5" aria-hidden="true" /> Xóa
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      {students.length > 0 && (
        <ListPagination compact
            label="Phân trang danh sách sinh viên"
            page={currentPage}
            pageCount={pageCount}
            onPageChange={setPage}
          />
      )}
    </section>
  )
}

function AddStudentDialog({
  classId,
  onClose,
  onAdded,
}: {
  classId: string
  onClose: () => void
  onAdded: (name: string) => Promise<void>
}) {
  const [lookup, setLookup] = useState({ query: '', delay: SEARCH_DELAY_MS })
  const [queryError, setQueryError] = useState('')
  const [addError, setAddError] = useState('')
  const [match, setMatch] = useState<ClassStudentLookup | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [looking, setLooking] = useState(false)
  const [adding, setAdding] = useState(false)
  const addPendingRef = useRef(false)

  useEffect(() => {
    const term = lookup.query.trim()
    if (!term) return

    let active = true
    const timer = window.setTimeout(async () => {
      setLooking(true)
      try {
        const found = await classService.lookupStudent(term)
        if (!active) return
        if (found.studentId) {
          setMatch(found)
        } else {
          setNotFound(true)
        }
      } catch (searchError) {
        if (!active) return
        if (typeof searchError === 'object' && searchError !== null &&
          'status' in searchError && searchError.status === 404) {
          setNotFound(true)
        } else {
          setQueryError(userMessage(searchError, 'Không tìm được sinh viên. Vui lòng thử lại.'))
        }
      } finally {
        if (active) setLooking(false)
      }
    }, lookup.delay)

    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [lookup])

  const search = (event: FormEvent) => {
    event.preventDefault()
    if (looking || adding) return
    if (!lookup.query.trim()) {
      setQueryError('Nhập đủ mã sinh viên hoặc email.')
      return
    }
    setQueryError('')
    setMatch(null)
    setNotFound(false)
    setLookup({ query: lookup.query, delay: 0 })
  }

  const add = async () => {
    if (!match || adding || addPendingRef.current) return
    addPendingRef.current = true
    setAdding(true)
    setAddError('')
    try {
      await classService.assignStudent(classId, match.studentId)
      await onAdded(match.fullName)
    } catch (err) {
      const message = formatClassError(err, 'Không thêm được sinh viên. Vui lòng thử lại.')
      setAddError(message)
      addPendingRef.current = false
      setAdding(false)
    }
  }

  return (
    <FormDialog
      titleId="add-student-title"
      eyebrow="Chi tiết lớp học"
      title="Thêm sinh viên"
      icon={Users}
      size="sm"
      onClose={onClose}
      busy={adding}
      footer={(
        <DialogFooter className="bg-white sm:flex-row">
          <button type="button" onClick={onClose} disabled={adding} className={cn(ds.outlineButton, 'min-h-10')}>Hủy</button>
          <button type="button" onClick={() => void add()} disabled={!match || adding} className={cn(ds.primaryButton, 'min-h-10')}>
            {adding ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-3.5" />}
            Thêm vào lớp
          </button>
        </DialogFooter>
      )}
    >
      <form onSubmit={search} className="space-y-3">
        {addError ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2.5 text-xs font-semibold text-[#b8344b]"
          >
            {addError}
          </div>
        ) : null}
        <label className="block">
          <span className={fieldLabelClass(Boolean(queryError))}>Mã hoặc email</span>
          <div className="relative mt-1.5">
            <input
              value={lookup.query}
              onChange={(event) => {
                setLookup({ query: event.target.value, delay: SEARCH_DELAY_MS })
                setQueryError('')
                setAddError('')
                setMatch(null)
                setNotFound(false)
                setLooking(false)
              }}
              disabled={adding}
              placeholder="Nhập mã sinh viên hoặc email"
              aria-invalid={Boolean(queryError) || undefined}
              className={cn(ds.field, 'w-full pr-10', queryError && fieldInvalidClass)}
            />
            {looking && (
              <span role="status" className="absolute top-1/2 right-3 -translate-y-1/2">
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                <span className="sr-only">Đang tìm sinh viên</span>
              </span>
            )}
          </div>
          <FieldError message={queryError} />
        </label>
        {notFound && !looking && (
          <EmptyState compact icon={Search} title="Không tìm thấy sinh viên" description="Thử mã sinh viên hoặc email khác." />
        )}
        {match ? (
          <div className="rounded-xl bg-[#F8FBFD] px-3 py-2.5">
            <p className="text-sm font-bold text-[#0F2854]">{match.fullName}</p>
            <p className="text-xs text-[#1E3A5F]">{match.studentCode || 'Chưa có mã'} · {match.email}</p>
          </div>
        ) : null}
      </form>
    </FormDialog>
  )
}

function JoinPasswordReveal({
  password,
  hasPassword,
}: {
  password: string | null | undefined
  hasPassword: boolean
}) {
  const [visible, setVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const secret = password?.trim() || ''
  const canReveal = Boolean(secret)

  const toggle = (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (!canReveal) {
      toast.info(
        'Mật khẩu cũ được mã hóa một chiều. Bấm "Đổi mật khẩu" một lần để lưu và bật xem trực tiếp.',
      )
      return
    }
    setVisible((current) => !current)
  }

  const handleCopy = async (event: MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (!secret) return
    const ok = await copyText(secret)
    if (ok) {
      setCopied(true)
      toast.success('Đã sao chép mật khẩu tham gia.')
      return
    }
    toast.warning('Không thể tự động sao chép mật khẩu.')
  }

  return (
    <div className="inline-flex min-w-0 items-center gap-0.5">
      <p
        title={visible && secret ? secret : undefined}
        className="max-w-[11rem] truncate font-mono text-sm font-black tracking-[0.06em] text-[#0F2854] sm:max-w-[16rem]"
      >
        {!hasPassword && !secret ? 'Chưa đặt' : visible && secret ? secret : '••••••••'}
      </p>
      {canReveal || hasPassword ? (
        <button
          type="button"
          aria-label={visible ? 'Ẩn mật khẩu tham gia' : 'Hiện mật khẩu tham gia'}
          aria-pressed={canReveal ? visible : undefined}
          title={
            canReveal
              ? visible
                ? 'Ẩn mật khẩu tham gia'
                : 'Hiện mật khẩu tham gia'
              : 'Mật khẩu cũ chưa thể hiển thị lại — bấm Đổi mật khẩu một lần để bật xem trực tiếp'
          }
          onClick={toggle}
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[#1C4D8D] transition hover:bg-[#E7F3FB]"
        >
          {visible && canReveal ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
        </button>
      ) : null}
      {canReveal ? (
        <button
          type="button"
          aria-label="Sao chép mật khẩu tham gia"
          onClick={(event) => void handleCopy(event)}
          className="flex size-7 shrink-0 items-center justify-center rounded-lg text-[#1C4D8D] transition hover:bg-[#E7F3FB]"
        >
          {copied ? <Check className="size-3.5 text-[#0f765b]" /> : <Copy className="size-3.5" />}
        </button>
      ) : null}
    </div>
  )
}

function ResetClassPasswordDialog({
  detail,
  onClose,
  onResetSuccess,
}: {
  detail: ClassDetail
  onClose: () => void
  onResetSuccess: (response: ResetClassPasswordResponse) => Promise<void>
}) {
  const [newPassword, setNewPassword] = useState('')
  const [showNewPassword, setShowNewPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<{ newPassword?: string }>({})
  const [submitError, setSubmitError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitPendingRef = useRef(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || submitPendingRef.current) return

    const trimmedPassword = newPassword.trim()
    const nextErrors: { newPassword?: string } = {}
    if (trimmedPassword.length < 8) {
      nextErrors.newPassword = 'Mật khẩu mới cần ít nhất 8 ký tự.'
    } else if (trimmedPassword.length > 128) {
      nextErrors.newPassword = 'Mật khẩu mới tối đa 128 ký tự.'
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setFieldErrors({})
    setSubmitError('')
    try {
      const response = await classService.resetPassword(detail.classId, {
        newPassword: trimmedPassword,
      })
      await onResetSuccess(response)
    } catch (resetError) {
      const message = formatClassError(
        resetError,
        'Không đặt lại được mật khẩu lớp. Vui lòng thử lại.',
      )
      setSubmitError(message)
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      titleId="reset-class-password-title"
      eyebrow="Chi tiết lớp học"
      title="Đổi mật khẩu"
      size="xs"
      icon={KeyRound}
      onClose={onClose}
      busy={busy}
      footer={(
        <DialogFooter className="bg-white sm:flex-row">
          <button type="button" onClick={onClose} disabled={busy} className={cn(ds.outlineButton, 'min-h-10')}>
            Hủy
          </button>
          <button type="submit" form="reset-class-password-form" disabled={busy} className={cn(ds.primaryButton, 'min-h-10')}>
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-3.5" />}
            Lưu mật khẩu
          </button>
        </DialogFooter>
      )}
    >
      <form id="reset-class-password-form" onSubmit={(event) => void submit(event)} className="space-y-3" noValidate>
        {submitError ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2.5 text-xs font-semibold text-[#b8344b]"
          >
            {submitError}
          </div>
        ) : null}

        <div className="block">
          <label htmlFor="reset-class-new-password" className={fieldLabelClass(Boolean(fieldErrors.newPassword))}>
            Mật khẩu mới
          </label>
          <div className="relative mt-1.5">
            <input
              id="reset-class-new-password"
              type={showNewPassword ? 'text' : 'password'}
              value={newPassword}
              onChange={(event) => {
                setNewPassword(event.target.value)
                setSubmitError('')
                setFieldErrors((current) => ({ ...current, newPassword: undefined }))
              }}
              placeholder="Nhập mật khẩu mới"
              autoComplete="new-password"
              maxLength={128}
              disabled={busy}
              aria-invalid={Boolean(fieldErrors.newPassword) || undefined}
              className={cn(ds.field, 'pr-10', fieldErrors.newPassword && fieldInvalidClass)}
            />
            <button
              type="button"
              aria-label={showNewPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              aria-pressed={showNewPassword}
              onClick={() => setShowNewPassword((visible) => !visible)}
              className="absolute top-1/2 right-2 flex size-8 -translate-y-1/2 items-center justify-center rounded-lg text-[#1E3A5F] transition hover:bg-[#E7F3FB] hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#1C4D8D]"
            >
              {showNewPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
            </button>
          </div>
          <FieldError message={fieldErrors.newPassword} />
        </div>
      </form>
    </FormDialog>
  )
}

function EditClassDialog({
  detail,
  onClose,
  onSaved,
}: {
  detail: ClassDetail
  onClose: () => void
  onSaved: () => Promise<void>
}) {
  const [code, setCode] = useState(detail.code)
  const [name, setName] = useState(detail.name)
  const [maxStudentsInput, setMaxStudentsInput] = useState(String(detail.maxStudents || 35))
  const [isJoinEnabled, setIsJoinEnabled] = useState(detail.isJoinEnabled)
  const [fieldErrors, setFieldErrors] = useState<{
    code?: string
    name?: string
    maxStudents?: string
  }>({})
  const [submitError, setSubmitError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitPendingRef = useRef(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || submitPendingRef.current) return

    const nextErrors: { code?: string; name?: string; maxStudents?: string } = {}
    const parsedMax =
      maxStudentsInput.trim() === '' ? Number.NaN : Number(maxStudentsInput.trim())
    if (code.trim().length < 2) nextErrors.code = 'Mã lớp cần ít nhất 2 ký tự.'
    if (name.trim().length < 2) nextErrors.name = 'Tên lớp cần ít nhất 2 ký tự.'
    if (!Number.isInteger(parsedMax) || parsedMax < 1 || parsedMax > 200) {
      nextErrors.maxStudents = 'Sĩ số từ 1 đến 200.'
    } else if (parsedMax < detail.enrolledCount) {
      nextErrors.maxStudents = `Sĩ số tối đa không được nhỏ hơn số sinh viên hiện tại (${detail.enrolledCount}).`
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors)
      return
    }

    submitPendingRef.current = true
    setBusy(true)
    setFieldErrors({})
    setSubmitError('')
    try {
      await classService.updateClass(detail.classId, {
        code: code.trim(),
        name: name.trim(),
        maxStudents: parsedMax,
        allowSelfEnrollment: detail.allowSelfEnrollment,
        isJoinEnabled,
      })
      await onSaved()
    } catch (updateError) {
      const message = formatClassError(
        updateError,
        'Không cập nhật được thông tin lớp học. Vui lòng thử lại.',
      )
      setSubmitError(message)
      submitPendingRef.current = false
      setBusy(false)
    }
  }

  return (
    <FormDialog
      titleId="edit-class-title"
      eyebrow="Chi tiết lớp học"
      title="Chỉnh sửa lớp học"
      size="sm"
      icon={Pencil}
      onClose={onClose}
      busy={busy}
      footer={(
        <DialogFooter className="bg-white sm:flex-row">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className={cn(ds.outlineButton, 'min-h-10')}
          >
            Hủy
          </button>
          <button
            type="submit"
            form="edit-class-form"
            disabled={busy}
            className={cn(ds.primaryButton, 'min-h-10')}
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" /> : <Pencil className="size-3.5" />}
            Lưu thay đổi
          </button>
        </DialogFooter>
      )}
    >
      <form id="edit-class-form" onSubmit={(event) => void submit(event)} className="space-y-3" noValidate>
        {submitError ? (
          <div
            role="alert"
            className="rounded-xl border border-[#f3c2c8] bg-[#fdecec] px-3 py-2.5 text-xs font-semibold text-[#b8344b]"
          >
            {submitError}
          </div>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className={fieldLabelClass(Boolean(fieldErrors.code))}>Mã lớp</span>
            <input
              value={code}
              onChange={(event) => {
                setCode(event.target.value)
                setSubmitError('')
                setFieldErrors((current) => ({ ...current, code: undefined }))
              }}
              maxLength={50}
              disabled={busy}
              aria-invalid={Boolean(fieldErrors.code) || undefined}
              className={cn(ds.field, 'mt-1.5', fieldErrors.code && fieldInvalidClass)}
            />
            <FieldError message={fieldErrors.code} />
          </label>
          <label className="block">
            <span className={fieldLabelClass(Boolean(fieldErrors.maxStudents))}>Sĩ số tối đa</span>
            <input
              type="number"
              min={Math.max(1, detail.enrolledCount)}
              max={200}
              value={maxStudentsInput}
              onChange={(event) => {
                setMaxStudentsInput(event.target.value)
                setSubmitError('')
                setFieldErrors((current) => ({ ...current, maxStudents: undefined }))
              }}
              disabled={busy}
              aria-invalid={Boolean(fieldErrors.maxStudents) || undefined}
              className={cn(ds.field, 'mt-1.5', fieldErrors.maxStudents && fieldInvalidClass)}
            />
            <FieldError message={fieldErrors.maxStudents} />
          </label>
        </div>

        <label className="block">
          <span className={fieldLabelClass(Boolean(fieldErrors.name))}>Tên lớp</span>
          <input
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              setSubmitError('')
              setFieldErrors((current) => ({ ...current, name: undefined }))
            }}
            maxLength={150}
            disabled={busy}
            aria-invalid={Boolean(fieldErrors.name) || undefined}
            className={cn(ds.field, 'mt-1.5', fieldErrors.name && fieldInvalidClass)}
          />
          <FieldError message={fieldErrors.name} />
        </label>

        <button
          type="button"
          role="switch"
          aria-checked={isJoinEnabled}
          disabled={busy}
          onClick={() => setIsJoinEnabled((current) => !current)}
          className="flex h-11 w-full items-center justify-between gap-3 rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-bold text-[#0F2854] transition-colors enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:opacity-60"
        >
          <span>Cho phép sinh viên tự vào lớp bằng mật khẩu</span>
          <span
            aria-hidden="true"
            className={cn(
              'relative h-6 w-11 shrink-0 rounded-full transition-colors',
              isJoinEnabled ? 'bg-[#16836a]' : 'bg-[#64748b]',
            )}
          >
            <span
              className={cn(
                'absolute top-0.5 left-0.5 size-5 rounded-full bg-white transition-transform motion-reduce:transition-none',
                isJoinEnabled && 'translate-x-5',
              )}
            />
          </span>
        </button>
      </form>
    </FormDialog>
  )
}
