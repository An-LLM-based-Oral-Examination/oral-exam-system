import { useCourseList } from '@/components/official-exams/useCourseList'
import { RefreshButton } from '@/components/common/RefreshButton'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Check, LoaderCircle, Search, UserRoundMinus, UserRoundPlus, UsersRound, X } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { RosterDate } from '@/components/common/RosterDate'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { FieldError } from '@/components/common/formField'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { useAuth } from '@/hooks/useAuth'
import { SEARCH_DELAY_MS } from '@/hooks/useSearchInput'
import { pickCurrentSemester } from '@/lib/semester'
import { classService } from '@/services/class.service'
import { lecturerAssignmentService as service } from '@/services/lecturerAssignment.service'
import type {
  AssignedLecturer,
  AssignmentOffering,
  LecturerDirectoryItem,
} from '@/types/lecturerAssignment.types'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { SubmitDialogFooter } from '@/components/common/SubmitDialogFooter'
import { FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'

type PendingChange =
  | { kind: 'add'; lecturers: LecturerDirectoryItem[] }
  | { kind: 'remove'; lecturer: LecturerDirectoryItem }

function normalizeSearchText(value: string) {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLocaleLowerCase('vi-VN')
}

function matchesLecturerQuery(row: LecturerDirectoryItem, rawQuery: string) {
  const trimmed = rawQuery.trim()
  if (!trimmed) return true
  const lower = trimmed.toLocaleLowerCase('vi-VN')
  const haystack = `${row.fullName} ${row.email}`.toLocaleLowerCase('vi-VN')
  if (haystack.includes(lower)) return true
  return normalizeSearchText(haystack).includes(normalizeSearchText(trimmed))
}

export function DepartmentLecturerAssignmentPage({
  courseId, courseOfferings,
  initialSemesterId = '',
  onSemesterChange,
  onAssignmentsChanged, onCountChange,
}: {
  courseId?: string
  courseOfferings?: AssignmentOffering[]
  initialSemesterId?: string
  onSemesterChange?: (semesterId: string) => void
  onAssignmentsChanged?: () => void
  onCountChange?: (count: number) => void
} = {}) {
  const { user } = useAuth()
  const allowed = user?.role === 'DepartmentHead'
  const [offerings, setOfferings] = useState<AssignmentOffering[]>([])
  const [semesterId, setSemesterId] = useState(initialSemesterId)
  const [offeringId, setOfferingId] = useState('')
  const [assigned, setAssigned] = useState<AssignedLecturer[]>([])
  const [lookup, setLookup] = useState({ search: '', delay: SEARCH_DELAY_MS })
  const { search, delay } = lookup
  const [directoryState, setDirectoryState] = useState<{
    key: string
    items: LecturerDirectoryItem[]
    error: string
  } | null>(null)
  const [directoryRetry, setDirectoryRetry] = useState(0)
  const [remoteRetry, setRemoteRetry] = useState(0)
  const [remoteSearchState, setRemoteSearchState] = useState<{
    offeringId: string
    query: string
    retry: number
    items: LecturerDirectoryItem[]
    error: string
  } | null>(null)
  const [selectedLecturers, setSelectedLecturers] = useState<Record<string, LecturerDirectoryItem>>({})
  const [pending, setPending] = useState<PendingChange | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingAssignments, setLoadingAssignments] = useState(true)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [error, setError] = useState('')
  const [addError, setAddError] = useState('')
  const [notice, setNotice] = useState('')
  const [reload, setReload] = useState(0)

  useEffect(() => {
    if (!allowed) return
    const controller = new AbortController()
    void Promise.all([
      courseOfferings ? Promise.resolve(courseOfferings) : service.offerings(controller.signal),
      courseOfferings ? Promise.resolve([]) : classService.listSemesters().catch(() => []),
    ])
      .then(([rows, semesterList]) => {
        if (controller.signal.aborted) return
        const enabled = rows.filter((row) => row.isOfferingEnabled && (!courseId || row.courseId === courseId))
        setOfferings(enabled)
        const enabledSemesterIds = new Set(enabled.map((row) => row.semesterId))
        const matchingSemesters = semesterList.filter((item) => enabledSemesterIds.has(item.id))
        const preferredSemesterId =
          pickCurrentSemester(matchingSemesters, false)?.id ?? enabled[0]?.semesterId ?? ''
        setSemesterId((current) =>
          enabled.some((row) => row.semesterId === current) ? current : preferredSemesterId,
        )
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(userMessage(failure, 'Không tải được danh sách môn phụ trách.'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [allowed, courseId, courseOfferings, reload])

  const semesters = useMemo(
    () => [...new Map(offerings.map((row) => [row.semesterId, row.semesterCode])).entries()],
    [offerings],
  )
  const visibleOfferings = useMemo(
    () => offerings.filter((row) => row.semesterId === semesterId),
    [offerings, semesterId],
  )
  const effectiveOfferingId = visibleOfferings.some((row) => row.courseOfferingId === offeringId)
    ? offeringId
    : (visibleOfferings[0]?.courseOfferingId ?? '')
  const offering = visibleOfferings.find((row) => row.courseOfferingId === effectiveOfferingId)
  const directoryKey = `${effectiveOfferingId}:${directoryRetry}`
  const trimmedSearch = search.trim()

  useEffect(() => {
    if (!allowed || !effectiveOfferingId) return
    const controller = new AbortController()
    void service
      .assignments(effectiveOfferingId, controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) setAssigned(rows.filter((row) => row.isActive))
      })
      .catch((failure) => {
        if (!controller.signal.aborted)
          setError(userMessage(failure, 'Không tải được phân công hiện tại.'))
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingAssignments(false)
      })
    return () => controller.abort()
  }, [allowed, effectiveOfferingId, reload])

  useEffect(() => {
    if (!allowed || !addOpen || !effectiveOfferingId) return
    const controller = new AbortController()
    void service
      .search(effectiveOfferingId, '', controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted) {
          setDirectoryState({ key: directoryKey, items: rows, error: '' })
        }
      })
      .catch((failure) => {
        if (!controller.signal.aborted) {
          setDirectoryState({
            key: directoryKey,
            items: [],
            error: userMessage(failure, 'Không tải được danh sách giảng viên khả dụng.'),
          })
        }
      })
    return () => controller.abort()
  }, [allowed, addOpen, directoryKey, effectiveOfferingId])

  useEffect(() => {
    if (!allowed || !addOpen || !effectiveOfferingId || trimmedSearch.length < 2) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      void service
        .search(effectiveOfferingId, trimmedSearch, controller.signal)
        .then((rows) => {
          if (!controller.signal.aborted) {
            setRemoteSearchState({
              offeringId: effectiveOfferingId,
              query: trimmedSearch,
              retry: remoteRetry,
              items: rows,
              error: '',
            })
          }
        })
        .catch((failure) => {
          if (!controller.signal.aborted) {
            setRemoteSearchState({
              offeringId: effectiveOfferingId,
              query: trimmedSearch,
              retry: remoteRetry,
              items: [],
              error: userMessage(failure, 'Không tìm được giảng viên.'),
            })
          }
        })
    }, delay)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [allowed, addOpen, delay, effectiveOfferingId, remoteRetry, trimmedSearch])

  const loadingDirectory =
    addOpen && Boolean(effectiveOfferingId) && directoryState?.key !== directoryKey
  const directoryItems = directoryState?.key === directoryKey ? directoryState.items : []
  const directoryError = directoryState?.key === directoryKey ? directoryState.error : ''
  const matchedRemote =
    trimmedSearch.length >= 2 &&
    remoteSearchState?.offeringId === effectiveOfferingId &&
    remoteSearchState.query === trimmedSearch &&
    remoteSearchState.retry === remoteRetry
      ? remoteSearchState
      : null
  const searching =
    allowed &&
    addOpen &&
    Boolean(effectiveOfferingId) &&
    trimmedSearch.length >= 2 &&
    matchedRemote === null
  const searchError = matchedRemote ? matchedRemote.error : directoryError
  const activeIds = new Set(assigned.map((row) => row.lecturerId))
  const sourceCandidates =
    matchedRemote && !matchedRemote.error
      ? matchedRemote.items
      : directoryItems.filter((candidate) => matchesLecturerQuery(candidate, trimmedSearch))
  const available = sourceCandidates.filter((candidate) => !activeIds.has(candidate.id))
  const selectedList = Object.values(selectedLecturers).filter((row) => !activeIds.has(row.id))
  const selectedIds = new Set(selectedList.map((row) => row.id))
  const allVisibleSelected = available.length > 0 && available.every((row) => selectedIds.has(row.id))
  const disabled = saving || loadingAssignments || !!error

  function toggleLecturer(row: LecturerDirectoryItem) {
    setSelectedLecturers((current) => {
      if (Object.hasOwn(current, row.id)) {
        const next = { ...current }
        delete next[row.id]
        return next
      }
      return { ...current, [row.id]: row }
    })
  }

  function toggleAllVisible() {
    setSelectedLecturers((current) => {
      const next = { ...current }
      if (allVisibleSelected) {
        for (const row of available) delete next[row.id]
      } else {
        for (const row of available) next[row.id] = row
      }
      return next
    })
  }

  function closeAddDialog() {
    setAddOpen(false)
    setLookup({ search: '', delay: SEARCH_DELAY_MS })
    setDirectoryState(null)
    setRemoteSearchState(null)
    setSelectedLecturers({})
    setAddError('')
  }

  function resetSelection() {
    setAssigned([])
    setLoadingAssignments(true)
    setDirectoryState(null)
    setRemoteSearchState(null)
    setLookup({ search: '', delay: SEARCH_DELAY_MS })
    setSelectedLecturers({})
    setPending(null)
    setNotice('')
    setError('')
    setAddError('')
  }

  function refresh() {
    resetSelection()
    setLoading(true)
    setReload((value) => value + 1)
  }

  async function confirmChange() {
    if (!pending || !effectiveOfferingId || saving || savingRef.current) return
    const ids = assigned.map((row) => row.lecturerId)
    const next =
      pending.kind === 'add'
        ? [...new Set([...ids, ...pending.lecturers.map((row) => row.id)])]
        : ids.filter((id) => id !== pending.lecturer.id)
    savingRef.current = true
    setSaving(true)
    if (pending.kind === 'add') setAddError('')
    else setError('')
    try {
      const result = await service.sync(effectiveOfferingId, next)
      setAssigned(result.lecturers.filter((row) => row.isActive))
      onAssignmentsChanged?.()
      if (pending.kind === 'add') {
        setNotice(
          pending.lecturers.length === 1
            ? `Đã phân công ${pending.lecturers[0].fullName}.`
            : `Đã phân công ${pending.lecturers.length} giảng viên.`,
        )
      } else {
        setNotice(`Đã gỡ phân công ${pending.lecturer.fullName}.`)
      }
      setPending(null)
      setSelectedLecturers({})
      if (pending.kind === 'add') closeAddDialog()
    } catch (failure) {
      const message = userMessage(
        failure,
        'Không lưu được phân công. Vui lòng tải lại danh sách trước khi thử lại.',
      )
      if (pending.kind === 'add') setAddError(message)
      else setError(message)
      setPending(null)
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  useEffect(() => {
    if (!loadingAssignments && !error && visibleOfferings.length === 1) onCountChange?.(assigned.length)
  }, [assigned.length, error, loadingAssignments, onCountChange, visibleOfferings.length])

  const roster = useCourseList(assigned, 'Tìm theo tên, email...', row => [row.fullName, row.email].join(' '))
  if (!allowed) return <p role="alert">Chỉ Trưởng bộ môn được quản lý phân công giảng viên.</p>

  return (
    <div className={courseId ? 'space-y-4' : ds.page}>
      {!courseId && (
        <header className={cn(ds.section, ds.sectionHeader)}>
          <div className={ds.sectionTitleRow}>
            <span className={ds.sectionIconWrap}>
              <UsersRound className={ds.sectionIcon} />
            </span>
            <h1 className={ds.sectionTitle}>Phân công</h1>
          </div>
          <p className={ds.sectionHint}>
            Chọn học kỳ và môn phụ trách để thêm hoặc gỡ giảng viên đang hoạt động.
          </p>
        </header>
      )}
      {error && !addOpen && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"
        >
          {error}{' '}
          <button type="button" className={ds.outlineButton} disabled={saving} onClick={refresh}>
            Tải lại phân công
          </button>
        </div>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">
          {notice}
        </p>
      )}
      {loading ? (
        <p
          role="status"
          className="flex items-center justify-center gap-2 p-5 text-sm text-[#1E3A5F]"
        >
          <LoaderCircle
            className="size-4 animate-spin motion-reduce:animate-none"
            aria-hidden="true"
          />
          Đang tải môn phụ trách…
        </p>
      ) : error && offerings.length === 0 ? null : offerings.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title={
            courseId
              ? 'Môn học chưa được mở trong học kỳ nào'
              : 'Chưa có môn được mở thuộc phạm vi phụ trách.'
          }
        />
      ) : (
        <>
          {addOpen && !pending && (
            <FormDialog
              eyebrow={[offering?.courseCode, offering?.semesterCode].filter(Boolean).join(' · ')}
              busy={saving}
              title="Thêm phân công"
              icon={UserRoundPlus}
              size="sm"
              onClose={closeAddDialog}
              footer={
                <SubmitDialogFooter
                  form="department-lecturer-assignment-form"
                  label={
                    selectedList.length > 1
                      ? 'Thêm ' + selectedList.length + ' giảng viên'
                      : 'Thêm giảng viên'
                  }
                  busyLabel="Đang phân công…"
                  busy={saving}
                  disabled={loadingAssignments || !selectedList.length}
                  onCancel={closeAddDialog}
                />
              }
            >
              <form
                id="department-lecturer-assignment-form"
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (!saving && !loadingAssignments && selectedList.length) {
                    setPending({ kind: 'add', lecturers: selectedList })
                  }
                }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="assignment-search"
                      className={fieldLabelClass(Boolean(searchError))}
                    >
                      Tìm giảng viên
                    </label>
                    <span aria-live="polite" className="text-xs font-bold text-[#1C4D8D]">
                      {selectedList.length > 0 && 'Đã chọn ' + selectedList.length}
                    </span>
                  </div>
                  <div className="relative mt-1.5">
                    <Search
                      className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#1E3A5F]"
                      aria-hidden="true"
                    />
                    <input
                      id="assignment-search"
                      type="text"
                      maxLength={100}
                      className={cn(ds.field, 'pr-10 pl-9')}
                      value={search}
                      disabled={saving || loadingAssignments}
                      onChange={(event) => {
                        const nextValue = event.target.value
                        const nextTrimmed = nextValue.trim()
                        setLookup({ search: nextValue, delay: SEARCH_DELAY_MS })
                        if (nextTrimmed !== trimmedSearch) {
                          setRemoteSearchState(null)
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
                        event.preventDefault()
                        if (trimmedSearch.length >= 2 && delay !== 0 && searching) {
                          setLookup({ search, delay: 0 })
                        }
                      }}
                      placeholder="Nhập họ tên hoặc email"
                    />
                    {searching && (
                      <span role="status" className="absolute top-1/2 right-3 -translate-y-1/2">
                        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                        <span className="sr-only">Đang tìm giảng viên</span>
                      </span>
                    )}
                    {!searching && search && (
                      <button
                        type="button"
                        aria-label="Xóa tìm kiếm"
                        disabled={saving || loadingAssignments}
                        className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-[#1E3A5F] enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#1C4D8D]"
                        onClick={() => {
                          setLookup({ search: '', delay: SEARCH_DELAY_MS })
                          setRemoteSearchState(null)
                        }}
                      >
                        <X className="size-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
                {searchError && (
                  <div role="alert" className="space-y-2">
                    <FieldError message={searchError} />
                    {matchedRemote?.error ? (
                      <button
                        type="button"
                        className={ds.outlineButton}
                        onClick={() => {
                          setRemoteSearchState(null)
                          setRemoteRetry((n) => n + 1)
                        }}
                      >
                        Thử lại
                      </button>
                    ) : !matchedRemote && directoryError ? (
                      <button
                        type="button"
                        className={ds.outlineButton}
                        onClick={() => setDirectoryRetry((n) => n + 1)}
                      >
                        Thử lại
                      </button>
                    ) : null}
                  </div>
                )}
                {loadingDirectory ? (
                  <p
                    role="status"
                    className="flex items-center justify-center gap-2 py-4 text-sm text-[#1E3A5F]"
                  >
                    <LoaderCircle
                      className="size-4 animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                    Đang tải danh sách giảng viên khả dụng…
                  </p>
                ) : searchError ? null : available.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[#1E3A5F]">
                        Chọn từ danh sách bên dưới ({available.length} giảng viên chưa phân công)
                      </p>
                      <button
                        type="button"
                        disabled={saving || loadingAssignments}
                        onClick={toggleAllVisible}
                        className={cn(ds.outlineButton, ds.listRowAction, 'shrink-0 gap-1.5')}
                      >
                        {allVisibleSelected ? (
                          <X className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Check className="size-3.5" aria-hidden="true" />
                        )}
                        {allVisibleSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                      </button>
                    </div>
                    <div
                      role="listbox"
                      aria-multiselectable="true"
                      aria-label="Giảng viên phù hợp"
                      className="max-h-60 divide-y divide-[#B5D0EA] overflow-y-auto rounded-xl border border-[#9EB7D2] bg-white"
                    >
                      {available.map((row) => {
                        const checked = selectedIds.has(row.id)
                        return (
                          <button
                            key={row.id}
                            type="button"
                            role="option"
                            aria-label={`${row.fullName} — ${row.email}`}
                            aria-selected={checked}
                            disabled={saving || loadingAssignments}
                            onClick={() => toggleLecturer(row)}
                            className={cn(
                              'flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors focus-visible:-outline-offset-2',
                              checked
                                ? 'bg-[#D9F1FA] shadow-[inset_3px_0_0_#1C4D8D]'
                                : 'bg-white enabled:hover:bg-[#EBF5FC]',
                            )}
                          >
                            <span
                              aria-hidden="true"
                              className={cn(
                                'grid size-4.5 shrink-0 place-items-center rounded border transition',
                                checked
                                  ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                                  : 'border-[#7290B0] bg-white text-transparent',
                              )}
                            >
                              <Check className="size-3" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-bold wrap-anywhere text-[#0F2854]">
                                {row.fullName}
                              </span>
                              <span className="block text-xs [overflow-wrap:anywhere] text-[#1E3A5F]">
                                {row.email}
                              </span>
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                ) : !searching && !searchError ? (
                  <EmptyState
                    compact
                    icon={Search}
                    title={
                      trimmedSearch
                        ? 'Không có giảng viên phù hợp chưa được phân công.'
                        : 'Không còn giảng viên khả dụng chưa được phân công.'
                    }
                    description={
                      trimmedSearch
                        ? 'Thử tên hoặc email khác hoặc xóa từ khóa để xem toàn bộ danh sách.'
                        : 'Tất cả giảng viên đang hoạt động trong danh sách đã được phân công môn học này.'
                    }
                  />
                ) : null}
                {addError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-[#f3bdc9] bg-[#fff1f3] px-3.5 py-2.5 text-sm text-[#9f1239]"
                  >
                    {addError}
                  </p>
                )}
              </form>
            </FormDialog>
          )}
          <section className={ds.section} aria-label="Phân công hiện tại">
            <div
              className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-2')}
            >
              <div className={ds.sectionHeading}>
                <div className={ds.sectionTitleRow}>
                  <span className={ds.sectionIconWrap}>
                    <UsersRound className={ds.sectionIcon} />
                  </span>
                  <h2 className={ds.sectionTitle}>Danh sách giảng viên</h2>
                  {!loadingAssignments && (
                    <span className={ds.sectionBadge}>{assigned.length} giảng viên</span>
                  )}
                </div>
                <p className={ds.sectionHint}>Giảng viên được phân công theo học kỳ</p>
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                {roster.search}
                {!courseId && (
                  <div className="min-w-0">
                    <FilterDropMenu
                      label="Học kỳ"
                      className={ds.filterSemester}
                      menuMinWidth={ds.filterMenuMinWidth}
                      wrapOptions
                      value={semesterId}
                      options={semesters.map(([value, label]) => ({ value, label }))}
                      disabled={saving}
                      onChange={(value) => {
                        if (value === semesterId) return
                        resetSelection()
                        setSemesterId(value)
                        onSemesterChange?.(value)
                        setOfferingId('')
                      }}
                    />
                  </div>
                )}
                {(!courseId || visibleOfferings.length > 1) && (
                  <div className="min-w-0">
                    <FilterDropMenu
                      label="Môn học"
                      className={ds.filterCourse}
                      menuMinWidth={ds.filterMenuMinWidth}
                      wrapOptions
                      value={effectiveOfferingId}
                      options={visibleOfferings.map((row) => ({
                        value: row.courseOfferingId,
                        label: `${row.courseCode} — ${row.courseName}`,
                      }))}
                      disabled={saving}
                      onChange={(value) => {
                        if (value === effectiveOfferingId) return
                        resetSelection()
                        setOfferingId(value)
                      }}
                    />
                  </div>
                )}
                <RefreshButton onClick={refresh} disabled={saving || loadingAssignments} />
                <button
                  type="button"
                  className={ds.primaryButton}
                  disabled={disabled}
                  onClick={() => setAddOpen(true)}
                >
                  <UserRoundPlus className="size-4" aria-hidden="true" /> Thêm phân công
                </button>
              </div>
            </div>
            <div className={loadingAssignments || !roster.rows.length ? ds.sectionBody : undefined}>
              {loadingAssignments ? (
                <p role="status">Đang tải phân công…</p>
              ) : error && assigned.length === 0 ? null : assigned.length === 0 ? (
                <EmptyState
                  icon={UsersRound}
                  title="Chưa phân công giảng viên cho môn trong học kỳ này."
                  action={
                    <button
                      type="button"
                      className={ds.primaryButton}
                      disabled={disabled}
                      onClick={() => setAddOpen(true)}
                    >
                      <UserRoundPlus className="size-4" aria-hidden="true" /> Thêm phân công
                    </button>
                  }
                />
              ) : !roster.rows.length ? (
                <EmptyState icon={UsersRound} title="Không tìm thấy giảng viên phù hợp" />
              ) : (
                <ul aria-label="Giảng viên được phân công" className="divide-y divide-[#CBD8E6]">
                  {roster.rows.map((row) => (
                    <li
                      key={row.lecturerId}
                      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4 transition-colors hover:bg-[#EBF5FC] sm:px-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_15rem_auto]"
                    >
                      <div className="flex min-w-0 basis-full items-center gap-3">
                        <span
                          className="grid size-9 shrink-0 place-items-center rounded-lg bg-[#E7F3FB] text-sm font-bold text-[#1C4D8D]"
                          aria-hidden="true"
                        >
                          {row.fullName
                            .trim()
                            .split(/\s+/)
                            .at(-1)
                            ?.slice(0, 1)
                            .toLocaleUpperCase('vi') || '?'}
                        </span>
                        <p className="text-base font-bold [overflow-wrap:anywhere] text-[#0F2854]">
                          {row.fullName}
                        </p>
                      </div>
                      <p className="min-w-0 text-sm [overflow-wrap:anywhere] text-[#1E3A5F]">
                        {row.email}
                      </p>
                      <RosterDate label="Ngày phân công" value={row.assignedAt} />
                      <button
                        type="button"
                        className={cn(ds.dangerOutlineButton, 'ml-auto h-9 shrink-0 px-3 text-xs')}
                        disabled={disabled}
                        aria-label={`Gỡ phân công ${row.fullName}`}
                        onClick={() =>
                          setPending({
                            kind: 'remove',
                            lecturer: {
                              id: row.lecturerId,
                              fullName: row.fullName,
                              email: row.email,
                            },
                          })
                        }
                      >
                        <UserRoundMinus className="size-3.5" aria-hidden="true" /> Gỡ
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {!loadingAssignments && roster.pagination}
            </div>
          </section>
        </>
      )}
      {pending && (
        <ConfirmDialog
          title={pending.kind === 'add' ? 'Xác nhận phân công' : 'Xác nhận gỡ phân công'}
          message={
            pending.kind === 'add'
              ? pending.lecturers.length === 1
                ? `${pending.lecturers[0].fullName} — ${offering?.courseCode}, ${offering?.semesterCode}. Giảng viên sẽ được cấp quyền trên môn trong học kỳ này.`
                : `Phân công ${pending.lecturers.length} giảng viên (${pending.lecturers.map((l) => l.fullName).join(', ')}) — ${offering?.courseCode}, ${offering?.semesterCode}. Các giảng viên sẽ được cấp quyền trên môn trong học kỳ này.`
              : `${pending.lecturer.fullName} — ${offering?.courseCode}, ${offering?.semesterCode}. Gỡ phân công chỉ thu hồi quyền trên môn trong học kỳ này; dữ liệu lớp và bài chấm được giữ lại.`
          }
          confirmLabel="Xác nhận"
          cancelLabel="Hủy"
          pending={saving}
          onConfirm={() => void confirmChange()}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  )
}

export default DepartmentLecturerAssignmentPage
