import { ErrorState } from '@/components/common/ErrorState'
import { SearchField } from '@/components/common/SearchField'
import { CompactPagination } from '@/components/common/CompactPagination'
import { ClassCapacity } from '@/components/common/ClassCapacity'
import { inClassShiftService } from '@/services/inClassShift.service'
import type { InClassShift } from '@/types/inClassShift.types'
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, BookOpen, CalendarDays, Eye, EyeOff, GraduationCap, KeyRound, LoaderCircle, Search, UserRound, UsersRound, X } from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FieldError } from '@/components/common/formField'
import { fieldInvalidClass } from '@/components/common/formFieldClasses'
import { StatusToast } from '@/components/common/toast'
import { toast } from '@/components/common/toastStore'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { scheduleUi } from '@/lib/scheduleUi'
import { shouldIgnoreRowClick } from '@/lib/interactiveRow'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { classService } from '@/services/class.service'
import type { JoinableClassItem, SemesterOption, StudentClassItem } from '@/types/class.types'

const MY_CLASSES_PAGE_SIZE = 6

function getErrorMessage(error: unknown) {
  return userMessage(error, 'Không tải được lớp học. Vui lòng thử lại.')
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
  for (let index = 0; index < code.length; index += 1) {
    hash = (hash * 31 + code.charCodeAt(index)) >>> 0
  }
  return hash
}

function courseCodeTone(code: string) {
  return COURSE_CODE_TONES[courseToneIndex(code) % COURSE_CODE_TONES.length]
}

function dateKey(value: string) {
  const [year, month, day] = value.slice(0, 10).split('-').map(Number)
  if (!year || !month || !day) return null
  return year * 10000 + month * 100 + day
}

function pickCurrentSemester(semesters: SemesterOption[]) {
  const today = new Date()
  const todayKey = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate()
  const covering = semesters.filter((item) => {
    const start = dateKey(item.startDate)
    const end = dateKey(item.endDate)
    return start !== null && end !== null && todayKey >= start && todayKey <= end
  })
  return covering.find((item) => item.isActive) ?? covering[0] ?? semesters.find((item) => item.isActive) ?? semesters[0]
}

function StudentClassCard({ item, onJoin, shifts }: {
  item: StudentClassItem | JoinableClassItem
  shifts: InClassShift[] | null
  onJoin: (item: JoinableClassItem) => void
}) {
  const navigate = useNavigate()
  const joinable = 'canJoin' in item ? item : undefined
  const enrolled = !joinable || joinable.isAlreadyEnrolled
  const canJoinCard = Boolean(!enrolled && joinable?.canJoin)
  const isInteractive = enrolled || canJoinCard
  const activeShiftCount = shifts?.filter((shift) => shift.classId === item.classId && shift.status === 'ACTIVE').length ?? 0

  const activateCard = () => {
    if (!isInteractive) return
    if (enrolled) {
      navigate(`/classes/${encodeURIComponent(item.classId)}`)
    } else if (joinable?.canJoin) {
      onJoin(joinable)
    }
  }

  return (
    <li
      tabIndex={isInteractive ? 0 : undefined}
      onClick={(event) => {
        if (!isInteractive || shouldIgnoreRowClick(event)) return
        activateCard()
      }}
      onKeyDown={(event) => {
        if (!isInteractive || event.target !== event.currentTarget) return
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          activateCard()
        }
      }}
      className={cn(
        'relative flex h-full w-full flex-col overflow-hidden rounded-[22px] border border-[#9EB7D2] transition duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
        'bg-[linear-gradient(180deg,#EAF5FB_0%,#F8FBFD_22%,#FFFFFF_48%,#FFFFFF_100%)]',
        isInteractive &&
          'cursor-pointer hover:-translate-y-0.5 hover:border-[#4988C4] hover:bg-[linear-gradient(180deg,#DCEFFA_0%,#F4FBFD_24%,#F8FBFD_52%,#F8FBFD_100%)] hover:shadow-[0_14px_28px_rgba(15,40,84,0.16)]',
        ds.panelShadow,
      )}
    >
      <div className="pointer-events-none absolute inset-x-0 top-0 h-14 overflow-hidden rounded-t-[21px]" aria-hidden="true">
        <div className="absolute inset-x-6 top-0 h-10 bg-[radial-gradient(ellipse_at_top,rgba(73,136,196,0.18)_0%,rgba(189,232,245,0.12)_42%,transparent_72%)]" />
        <div className={ds.softCardAccentLine} />
      </div>
      <div className="relative flex h-full flex-1 flex-col p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className={cn('inline-flex h-6 items-center rounded-md px-2 text-xs font-bold tracking-[0.04em]', courseCodeTone(item.courseCode))}>
              {item.courseCode}
            </span>
            <span className="inline-flex h-6 items-center gap-1 rounded-full border border-[#7290B0] bg-white px-2 text-xs font-semibold text-[#1E3A5F]">
              <GraduationCap className="size-3 shrink-0 text-[#1C4D8D]" />
              {item.semesterCode}
            </span>
          </div>
          <span className="inline-flex min-h-6 max-w-full items-center gap-1 rounded-full border border-[#b7e4cf] bg-white px-2 py-0.5 text-xs font-semibold text-[#14765e]">
            <UserRound className="size-3 shrink-0" />
            <span className="break-words">{item.lecturerName || (enrolled ? 'Giảng viên' : 'Chưa phân công')}</span>
          </span>
        </div>
        <h3 className="mt-3 truncate text-xl leading-snug font-bold text-[#0F2854]">{item.className}</h3>
        <p className="mt-1 truncate text-sm font-semibold text-[#1E3A5F]">{item.courseName}</p>
        {item.enrolledCount != null && (
          <ClassCapacity enrolledCount={item.enrolledCount} maxStudents={item.maxStudents} />
        )}
        {joinable?.isAlreadyEnrolled ? (
          <div className="mt-auto pt-3">
            <Link
              to={`/classes/${encodeURIComponent(item.classId)}`}
              className="flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-[#b7e4cf] bg-[#e8f8f1] px-3 text-sm font-semibold text-[#14765e] transition hover:border-[#14765e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
            >
              Đã tham gia · Mở lớp
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : enrolled ? (
          <div className="mt-auto space-y-0.5 pt-3">
            <p className={cn('text-sm font-semibold', activeShiftCount > 0 ? 'font-bold text-[#14765e]' : 'text-[#1E3A5F]')}>{activeShiftCount > 0 ? `${activeShiftCount} ca đang diễn ra`
                : shifts ? 'Chưa có ca đang diễn ra' : 'Chưa tải được lịch ca'}
            </p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1E3A5F]">Mở lớp</span>
              <Link
                to={`/classes/${encodeURIComponent(item.classId)}`}
                className="inline-flex h-9 items-center gap-1 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition hover:border-[#1C4D8D] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
              >
                Chi tiết <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        ) : (
          <div data-row-click-ignore="true" className="mt-auto pt-3">
            <button
              type="button"
              disabled={!joinable?.canJoin}
              onClick={() => joinable && onJoin(joinable)}
              className={cn(ds.outlineButton, 'w-full')}
            >
              <KeyRound className="size-4" />
              {joinable?.canJoin ? 'Tham gia lớp' : 'Lớp đã đầy'}
            </button>
          </div>
        )}
      </div>
    </li>
  )
}

export function StudentClassPanel({ onClassCount, renderBanner }: { onClassCount?: (count: number) => void; renderBanner: (search: ReactNode) => ReactNode }) {
  const navigate = useNavigate()
  const [submittedKeyword, setSubmittedKeyword] = useState('')
  const [semesters, setSemesters] = useState<SemesterOption[]>([])
  const [semesterId, setSemesterId] = useState('')
  const [classPage, setClassPage] = useState(1)
  const [shifts, setShifts] = useState<InClassShift[] | null>(null)
  const [mine, setMine] = useState<StudentClassItem[]>([])
  const [directory, setDirectory] = useState<JoinableClassItem[]>([])
  const [loading, setLoading] = useState(true)
  const [searching, setSearching] = useState(false)
  const [searched, setSearched] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [joinTarget, setJoinTarget] = useState<JoinableClassItem | null>(null)
  const [joining, setJoining] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [searchFailed, setSearchFailed] = useState(false)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [appliedKeyword, setAppliedKeyword] = useState('')
  const [searchRetryTick, setSearchRetryTick] = useState(0)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const requestId = useRef(0)
  const loadMineEpochRef = useRef(0)
  const joiningRef = useRef(false)
  const passwordRef = useRef<HTMLInputElement>(null)
  const onClassCountRef = useRef(onClassCount)

  useEffect(() => {
    onClassCountRef.current = onClassCount
  }, [onClassCount])

  const loadMine = useCallback(async (silent = false) => {
    const epoch = ++loadMineEpochRef.current
    if (!silent) setLoading(true)
    setError('')
    try {
      const [semesterResult, myResult] = await Promise.all([
        classService.listSemesters(),
        classService.listMyClasses(),
      ])
      if (loadMineEpochRef.current !== epoch) return
      setSemesters(semesterResult)
      setSemesterId((current) => semesterResult.some((item) => item.id === current) ? current : pickCurrentSemester(semesterResult)?.id || '')
      setMine(myResult)
      onClassCountRef.current?.(myResult.length)
    } catch (loadError) {
      if (loadMineEpochRef.current !== epoch) return
      setError(getErrorMessage(loadError))
    } finally {
      if (loadMineEpochRef.current === epoch) setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    void inClassShiftService.listStudentShifts().then((items) => {
      if (active) setShifts(items)
    }).catch(() => {
      if (active) setShifts(null)
    })
    return () => { active = false }
  }, [])

  useEffect(() => {
    return scheduleUi(() => {
      void loadMine()
    })
  }, [loadMine])

  useEffect(() => {
    const trimmed = (submittedKeyword || keyword).trim()
    if (!semesterId || !trimmed) {
      requestId.current += 1
      return scheduleUi(() => {
        setAppliedKeyword(trimmed)
        setDirectory([])
        setSearched(false)
        setSearching(false)
        setSearchFailed(false)
      })
    }

    const current = ++requestId.current
    const timer = window.setTimeout(() => {
      setAppliedKeyword(trimmed)
      setSearched(true)
      setSearchFailed(false)
      setSearching(true)
      void (async () => {
        try {
          const openResult = await classService.searchClasses({
            keyword: trimmed,
            semesterId,
          })
          if (requestId.current !== current) return
          setDirectory(openResult)
          setError('')
        } catch (searchError) {
          if (requestId.current !== current) return
          setDirectory([])
          setSearchFailed(true)
          toast.error(getErrorMessage(searchError))
        } finally {
          if (requestId.current === current) setSearching(false)
        }
      })()
    }, 280)

    return () => window.clearTimeout(timer)
  }, [keyword, submittedKeyword, semesterId, searchRetryTick])

  useEffect(() => {
    if (!joinTarget) return
    if (joinTarget.requiresPassword) passwordRef.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !joining) setJoinTarget(null)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [joinTarget, joining])

  useEffect(() => {
    if (submittedKeyword || !searched || joinTarget) return
    const onPointerDown = (event: PointerEvent) => {
      if (!searchRef.current?.contains(event.target as Node)) setSearched(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSearched(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [searched, joinTarget, submittedKeyword])

  const semesterOptions = useMemo(
    () => semesters.map((item) => ({ value: item.id, label: item.name || item.code })),
    [semesters],
  )
  const myClasses = mine.filter((item) => item.semesterId === semesterId)
  const classPageCount = Math.max(1, Math.ceil(myClasses.length / MY_CLASSES_PAGE_SIZE))
  const currentClassPage = Math.min(classPage, classPageCount)
  const pageStart = (currentClassPage - 1) * MY_CLASSES_PAGE_SIZE
  const visibleClasses = myClasses.slice(pageStart, pageStart + MY_CLASSES_PAGE_SIZE)
  const openClasses = directory.filter((item) => item.semesterId === semesterId)

  const clearSearch = () => {
    requestId.current += 1
    setKeyword('')
    setSubmittedKeyword('')
    setDirectory([])
    setSearched(false)
    setSearching(false)
    setSearchFailed(false)
    setError('')
  }

  const openJoin = (item: JoinableClassItem) => {
    setJoinTarget(item)
    setPassword('')
    setShowPassword(false)
    setPasswordError('')
  }

  const confirmJoin = async () => {
    if (!joinTarget || joining || joiningRef.current) return
    if (joinTarget.requiresPassword && password.trim().length === 0) {
      setPasswordError('Nhập mật khẩu lớp để tham gia.')
      passwordRef.current?.focus()
      return
    }
    setPasswordError('')
    joiningRef.current = true
    setJoining(true)
    try {
      await classService.joinClass(joinTarget.classId, joinTarget.requiresPassword ? password : undefined)
      setNotice(`Đã tham gia ${joinTarget.className}. Môn này đã có trong Luyện tập và Thi thử.`)
      setJoinTarget(null)
      setPassword('')
      if (submittedKeyword) {
        setDirectory((current) => current.map((item) =>
          item.classId === joinTarget.classId ? { ...item, isAlreadyEnrolled: true, canJoin: false } : item,
        ))
      } else {
        setSearched(false)
      }
      await loadMine(true)
    } catch (joinFailure) {
      const message = getErrorMessage(joinFailure)
      if (joinTarget.requiresPassword) {
        setPasswordError(message)
        passwordRef.current?.focus()
      }
      toast.error(message)
    } finally {
      joiningRef.current = false
      setJoining(false)
    }
  }

  return (
    <>
      {renderBanner(
        <form
          className="w-full sm:w-auto"
          onSubmit={(event: FormEvent) => {
            event.preventDefault()
            const query = keyword.trim()
            if (query && semesterId) {
              setSubmittedKeyword(query)
            }
          }}
        >
          <div ref={searchRef} className="relative min-w-0 sm:w-72">
            <div className="relative">
              <SearchField
                ref={searchInputRef}
                value={keyword}
                hideNativeClear
                onChange={(event) => {
                  if (!event.target.value) {
                    clearSearch()
                    return
                  }
                  setSubmittedKeyword('')
                  setKeyword(event.target.value)
                }}
                placeholder="Tìm tên lớp hoặc mã môn"
                aria-label="Tìm tên lớp hoặc mã môn"
                aria-expanded={!submittedKeyword && searched}
                aria-controls={submittedKeyword ? undefined : 'class-search-suggestions'}
                className={cn(ds.field, 'h-10 min-h-10 pr-10 pl-9')}
              />
              {keyword && (
                <button
                  type="button"
                  aria-label="Xóa tìm kiếm"
                  onClick={() => {
                    clearSearch()
                    searchInputRef.current?.focus()
                  }}
                  className="absolute top-1/2 right-2 grid size-7 -translate-y-1/2 place-items-center rounded-full text-[#1E3A5F] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </div>
            {!submittedKeyword && searched && (
              <div
                id="class-search-suggestions"
                role="region"
                aria-label="Kết quả tìm lớp"
                className="absolute top-[calc(100%+8px)] left-0 z-40 flex max-h-80 w-full flex-col overflow-hidden rounded-2xl border border-[#9EB7D2] bg-white shadow-[0_12px_32px_rgba(15,40,84,0.16)]"
              >
                <div className="flex shrink-0 items-center gap-2 border-b border-[#DCE8F3] bg-[#F4F9FD] px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#0F2854]">Kết quả tìm lớp</p>
                    <p className="truncate text-xs text-[#314C70]" title={appliedKeyword}>“{appliedKeyword}”</p>
                  </div>
                  {!searching && !searchFailed && (
                    <span className={cn(ds.sectionBadge, 'shrink-0')}>{openClasses.length} lớp</span>
                  )}
                  <button
                    type="button"
                    aria-label="Đóng kết quả"
                    onClick={() => {
                      setSearched(false)
                      searchInputRef.current?.focus()
                    }}
                    className="grid size-7 shrink-0 place-items-center rounded-full text-[#1E3A5F] hover:bg-[#E7F3FB] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
                  >
                    <X className="size-4" aria-hidden="true" />
                  </button>
                </div>
                {searching ? (
                  <p role="status" className="flex items-center gap-2 px-4 py-4 text-sm text-[#1E3A5F]">
                    <LoaderCircle className="size-4 animate-spin text-[#1C4D8D] motion-reduce:animate-none" aria-hidden="true" />
                    Đang tìm lớp…
                  </p>
                ) : searchFailed ? (
                  <div className="flex items-center justify-between gap-2 px-4 py-3 text-sm text-[#a43c47]">
                    <span>Không thể tải kết quả tìm kiếm.</span>
                    <button
                      type="button"
                      onClick={() => setSearchRetryTick((tick) => tick + 1)}
                      className={cn(ds.outlineButton, 'h-7 min-h-7 shrink-0 px-2.5 text-xs')}
                    >
                      Thử lại
                    </button>
                  </div>
                ) : openClasses.length === 0 ? (
                  <div role="status" className="flex items-start gap-3 px-4 py-4">
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#E7F3FB] text-[#1C4D8D]">
                      <Search className="size-4" aria-hidden="true" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#0F2854]">Không tìm thấy lớp phù hợp</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-[#314C70]">Thử tên lớp hoặc mã môn khác.</p>
                    </div>
                  </div>
                ) : (
                  <ul className="min-h-0 divide-y divide-[#C9D9E8] overflow-y-auto overscroll-contain">
                    {openClasses.map((item) => {
                      const isRowInteractive = item.isAlreadyEnrolled || item.canJoin
                      return (
                        <li
                          key={item.classId}
                          tabIndex={isRowInteractive ? 0 : undefined}
                          onClick={(event) => {
                            if (!isRowInteractive || shouldIgnoreRowClick(event)) return
                            if (item.isAlreadyEnrolled) {
                              navigate(`/classes/${encodeURIComponent(item.classId)}`)
                            } else if (item.canJoin) {
                              openJoin(item)
                            }
                          }}
                          onKeyDown={(event) => {
                            if (!isRowInteractive || event.target !== event.currentTarget) return
                            if (event.key === 'Enter' || event.key === ' ') {
                              event.preventDefault()
                              if (item.isAlreadyEnrolled) {
                                navigate(`/classes/${encodeURIComponent(item.classId)}`)
                              } else if (item.canJoin) {
                                openJoin(item)
                              }
                            }
                          }}
                          className={cn(
                            'px-3.5 py-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1C4D8D]',
                            isRowInteractive && 'cursor-pointer hover:bg-[#DCEFFA]',
                          )}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 flex-col items-start gap-0.5">
                                <div className="flex min-w-0 max-w-full items-center gap-1">
                                  <span className={cn('inline-flex h-5 shrink-0 items-center rounded-md px-1.5 text-[10px] font-bold tracking-[0.02em]', courseCodeTone(item.courseCode))}>{item.courseCode}</span>
                                  <span className="-ml-0.5 truncate text-xs text-[#1E3A5F]">· {item.semesterCode} · {item.enrolledCount}/{item.maxStudents} SV</span>
                                </div>
                                <p className="min-w-0 max-w-full truncate text-[15px] font-bold text-[#0F2854]">{item.className}</p>
                              </div>
                            </div>
                            {item.isAlreadyEnrolled ? (
                              <Link
                                to={`/classes/${encodeURIComponent(item.classId)}`}
                                className="shrink-0 rounded-full border border-[#b7e4cf] bg-[#e8f8f3] px-2 py-0.5 text-[11px] font-bold text-[#14765e] transition hover:border-[#14765e] focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
                              >
                                Đã tham gia
                              </Link>
                            ) : (
                              <button type="button" disabled={!item.canJoin} onClick={() => openJoin(item)} className={cn(ds.primaryButton, 'h-8 min-h-8 shrink-0 gap-1 px-2 text-xs')}>
                                <KeyRound className="size-3.5" />
                                {item.canJoin ? 'Tham gia' : 'Đầy'}
                              </button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </form>
      )}
      <div className="space-y-3">
      {submittedKeyword && (
        <button
          type="button"
          onClick={clearSearch}
          className="inline-flex min-h-8 w-fit items-center gap-1.5 rounded-lg text-base font-bold text-[#1C4D8D] transition hover:text-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]"
        >
          <ArrowLeft className="size-5" aria-hidden="true" />
          Về danh sách
        </button>
      )}
        <section className={cn(ds.section, 'overflow-visible')}>
          <div className={cn(ds.sectionHeader, 'relative z-20 flex flex-wrap items-center justify-between gap-3')}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}><UsersRound className={ds.sectionIcon} /></span>
                <h2 className={ds.sectionTitle}>{submittedKeyword ? 'Kết quả tìm kiếm' : 'Danh sách lớp học'}</h2>
                {!submittedKeyword && !loading && <span className={ds.sectionBadge}>{myClasses.length} lớp</span>}
              </div>
              <p className={ds.sectionHint} aria-live="polite">
                {submittedKeyword ? (
                  <>
                    Kết quả cho “{submittedKeyword}”
                    {searched && !searching && !searchFailed && appliedKeyword === submittedKeyword && ` · ${openClasses.length} lớp`}
                  </>
                ) : 'Các lớp đã tham gia trong kỳ này'}
              </p>
            </div>
            {!submittedKeyword && (
              <FilterDropMenu
                label="Học kỳ"
                value={semesterId}
                onChange={(id) => {
                  setSemesterId(id)
                  setClassPage(1)
                }}
                options={semesterOptions}
                emptyText="Chưa có học kỳ"
                className={ds.filterSemester}
                menuMinWidth={ds.filterMenuMinWidth}
                wrapOptions
              />
            )}

          </div>

          <div className={cn(ds.sectionBody, 'space-y-4')}>
            <StatusToast
              notice={notice}
              error={error && !searched ? error : ''}
              onDismiss={() => {
                setError('')
                setNotice('')
              }}
            />

            {submittedKeyword ? (
              <div id="class-search-results" className="space-y-2">
                {searching || !searched || appliedKeyword !== submittedKeyword ? (
                  <div className="flex min-h-28 items-center justify-center gap-2 text-sm text-[#1E3A5F]">
                    <LoaderCircle className="size-5 animate-spin text-[#1C4D8D]" /> Đang tìm lớp...
                  </div>
                ) : searchFailed ? (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
                  >
                    <p className="min-w-0 flex-1 font-medium">
                      Không thể tải kết quả tìm kiếm. Vui lòng thử lại.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchRetryTick((tick) => tick + 1)}
                      className={cn(ds.outlineButton, 'h-8 min-h-8 shrink-0 px-3 text-xs')}
                    >
                      Thử lại
                    </button>
                  </div>
                ) : openClasses.length === 0 ? (
                  <EmptyState
                    icon={UsersRound}
                    title="Không tìm thấy lớp phù hợp"
                    description="Thử tìm theo tên lớp hoặc mã môn khác."
                  />
                ) : (
                  <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {openClasses.map((item) => (
                      <StudentClassCard key={item.classId} item={item} onJoin={openJoin} shifts={shifts} />
                    ))}
                  </ul>
                )}
              </div>
            ) : loading ? (
              <div className="flex min-h-28 items-center justify-center gap-2 text-sm text-[#1E3A5F]">
                <LoaderCircle className="size-5 animate-spin text-[#1C4D8D]" /> Đang tải lớp...
              </div>
            ) : error && myClasses.length === 0 ? (
              <ErrorState title="Không tải được danh sách lớp" onRetry={() => void loadMine()} />
            ) : (
              <div className="space-y-4">
                <div>
                  {myClasses.length === 0 ? (
                    <EmptyState
                      icon={UsersRound}
                      title="Chưa có lớp trong học kỳ này"
                      description="Tìm đúng tên lớp hoặc mã môn rồi nhập mật khẩu để tham gia."
                    />
                  ) : (
                    <div className="space-y-4">
                      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                        {visibleClasses.map((item) => (
                          <StudentClassCard key={item.classId} item={item} onJoin={openJoin} shifts={shifts} />
                        ))}
                      </ul>
                      {classPageCount > 1 && (
                        <CompactPagination
                          label="Phân trang lớp học của tôi"
                          page={currentClassPage}
                          pageCount={classPageCount}
                          onPageChange={setClassPage}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
          {joinTarget && (
            <FormDialog
              titleId="join-class-title"
              eyebrow="Quản lý lớp học"
              title={joinTarget.courseName}
              icon={BookOpen}
              onClose={() => setJoinTarget(null)}
              busy={joining}
              size="sm"
              align="center"
              footer={(
                <DialogFooter>
                  <button type="button" disabled={joining} onClick={() => setJoinTarget(null)} className={ds.outlineButton}>
                    Hủy
                  </button>
                  <button type="submit" form="join-class-form" disabled={joining} className={ds.primaryButton}>
                    {joining ? <LoaderCircle className="size-4 animate-spin" /> : <KeyRound className="size-4" />}
                    Tham gia
                  </button>
                </DialogFooter>
              )}
            >
              <div className="mb-3 min-w-0">
                <p className="text-[11px] font-bold tracking-[0.04em] text-[#1E3A5F] uppercase">Lớp học</p>
                <h3 className="mt-1 text-lg leading-snug font-bold wrap-anywhere text-[#0F2854]">{joinTarget.className}</h3>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className={ds.infoChip}>{joinTarget.classCode}</span>
                  <span className={cn(ds.infoChip, 'bg-[#E7F3FB]')}>
                    <CalendarDays className="size-3.5" aria-hidden="true" /> Học kỳ {joinTarget.semesterCode}
                  </span>
                </div>
              </div>
              <dl className="space-y-2.5">
                <div className="flex items-center gap-3 rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#e7f8f2] text-[#14765e]"><UserRound className="size-4" /></span>
                  <div className="min-w-0">
                    <dt className="text-[11px] font-bold tracking-[0.04em] text-[#1E3A5F] uppercase">Giảng viên</dt>
                    <dd className="truncate text-sm font-bold text-[#0F2854]">{joinTarget.lecturerName || 'Chưa phân công'}</dd>
                  </div>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-[#9EB7D2] bg-white px-3 py-2.5">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#fff3e6] text-[#9a530d]"><UsersRound className="size-4" /></span>
                  <div className="min-w-0 flex-1">
                    <dt className="text-[11px] font-bold tracking-[0.04em] text-[#1E3A5F] uppercase">Sĩ số</dt>
                    <dd className="text-sm font-bold text-[#0F2854]">{joinTarget.enrolledCount}/{joinTarget.maxStudents} sinh viên</dd>
                    <div className="mt-1.5 overflow-hidden rounded-full progress-track">
                      <span
                        className={cn(
                          'block h-full rounded-full',
                          joinTarget.maxStudents > 0 && joinTarget.enrolledCount / joinTarget.maxStudents >= 0.85
                            ? 'progress-fill-warning'
                            : 'progress-fill',
                        )}
                        style={{ width: `${joinTarget.maxStudents > 0 ? Math.min(100, (joinTarget.enrolledCount / joinTarget.maxStudents) * 100) : 0}%` }}
                      />
                    </div>
                  </div>
                </div>
              </dl>
              <form
                id="join-class-form"
                className="mt-3 space-y-3"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault()
                  void confirmJoin()
                }}
              >
                {joinTarget.requiresPassword && (
                  <div className="block">
                    <label
                      htmlFor="student-join-class-password"
                      className={cn('text-sm font-bold', passwordError ? 'text-[#9f1239]' : 'text-[#0F2854]')}
                    >
                      Mật khẩu lớp
                    </label>
                    <div className="relative mt-1.5">
                      <KeyRound className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[#1E3A5F]" />
                      <input
                        id="student-join-class-password"
                        ref={passwordRef}
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(event) => {
                          setPassword(event.target.value)
                          setPasswordError('')
                        }}
                        placeholder="Nhập mật khẩu được giảng viên cấp"
                        aria-invalid={Boolean(passwordError)}
                        className={cn(ds.field, 'pr-10 pl-9', passwordError && fieldInvalidClass)}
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
                    <FieldError message={passwordError} />
                  </div>
                )}
              </form>
            </FormDialog>
          )}
        </section>
      </div>
    </>
  )
}
