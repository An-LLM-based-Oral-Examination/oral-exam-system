import { ErrorState } from '@/components/common/ErrorState'
import { SearchField } from '@/components/common/SearchField'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  GraduationCap,
  Layers,
  UsersRound,
} from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { LoadingState } from '@/components/common/LoadingState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { ds } from '@/design/system'
import { useSearchInput } from '@/hooks/useSearchInput'
import { cn } from '@/lib/utils'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { pickCurrentSemester } from '@/lib/semester'
import { userMessage } from '@/lib/userMessage'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { courseCloService } from '@/services/courseClo.service'
import { classService } from '@/services/class.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { ListPagination } from '@/components/common/ListPagination'
import { ExamRefreshButton } from '@/components/official-exams/ExamPreparationShared'
import type { ManagedCloCourse } from '@/types/courseClo.types'
import type { SemesterOption } from '@/types/class.types'
import type { AssignmentOffering } from '@/types/lecturerAssignment.types'

interface DepartmentCourses {
  courses: ManagedCloCourse[]
  offerings: AssignmentOffering[]
  semesters: SemesterOption[]
}

export default function DepartmentCoursesPage() {
  const [data, setData] = useState<DepartmentCourses | null>(null)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const { state } = useLocation()
  const [semesterId, setSemesterId] = useState<string>(state?.semesterId ?? '')
  const [coursePage, setCoursePage] = useState<number>(state?.coursePage ?? 1)
  const [wideCourseGrid, setWideCourseGrid] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 64rem)').matches
      : true,
  )
  const [lecturerCounts, setLecturerCounts] = useState<{ semesterId: string; counts: Map<string, number> }>()
  const search = useSearchInput(undefined, state?.query ?? '')

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia('(min-width: 64rem)')
    const update = () => {
      setWideCourseGrid(media.matches)
      setCoursePage(1)
    }
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      courseCloService.getManagedCourses(),
      lecturerAssignmentService.offerings(controller.signal),
      classService.listSemesters(),
    ]).then(([courses, offerings, semesters]) => {
      if (controller.signal.aborted) return
      setData({ courses, offerings, semesters })
      setError('')
      setSemesterId((current) =>
        current && semesters.some((semester) => semester.id === current)
          ? current
          : (pickCurrentSemester(semesters)?.id ?? ''),
      )
    }).catch((failure) => {
      if (!controller.signal.aborted) {
        setError(userMessage(failure, 'Không tải được danh sách môn học của bộ môn.'))
      }
    })

    return () => controller.abort()
  }, [reloadKey])

  useEffect(() => {
    if (!data || !semesterId) return
    const controller = new AbortController()
    const managedCourseIds = new Set(data.courses.map((course) => course.id))
    const offerings = data.offerings.filter((offering) => managedCourseIds.has(offering.courseId) && offering.semesterId === semesterId && offering.isOfferingEnabled)
    void Promise.allSettled(offerings.map(async (offering) => ({
      courseId: offering.courseId,
      lecturers: await lecturerAssignmentService.assignments(offering.courseOfferingId, controller.signal),
    }))).then((results) => {
      if (controller.signal.aborted) return
      const idsByCourse = new Map<string, Set<string>>()
      const failedCourses = new Set<string>()
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          failedCourses.add(offerings[index].courseId)
          return
        }
        const ids = idsByCourse.get(result.value.courseId) ?? new Set<string>()
        result.value.lecturers.filter((lecturer) => lecturer.isActive)
          .forEach((lecturer) => ids.add(lecturer.lecturerId))
        idsByCourse.set(result.value.courseId, ids)
      })
      const counts = new Map(Array.from(idsByCourse)
        .filter(([id]) => !failedCourses.has(id))
        .map(([id, lecturers]) => [id, lecturers.size]))
      setLecturerCounts({ semesterId, counts })
    })
    return () => controller.abort()
  }, [data, semesterId])

  const semestersByCourse = new Map<string, Map<string, string>>()
  const departmentCourseIds = new Set(data?.courses.map((course) => course.id))
  for (const offering of data?.offerings ?? []) {
    if (!departmentCourseIds.has(offering.courseId) || !offering.isOfferingEnabled) continue
    const courseSemesters = semestersByCourse.get(offering.courseId) ?? new Map<string, string>()
    courseSemesters.set(offering.semesterId, offering.semesterCode)
    semestersByCourse.set(offering.courseId, courseSemesters)
  }

  const keyword = search.query.toLocaleLowerCase('vi')
  const courses = (data?.courses ?? [])
    .filter(
      (course) =>
        (!semesterId || !semestersByCourse.has(course.id) || semestersByCourse.get(course.id)?.has(semesterId)) &&
        (course.code.toLocaleLowerCase('vi').includes(keyword) ||
          course.name.toLocaleLowerCase('vi').includes(keyword)),
    )
    .sort((left, right) => left.code.localeCompare(right.code, 'vi'))
  const semesterOptions = [
    ...(data?.semesters ?? []).map((semester) => ({
      value: semester.id,
      label: semester.name || semester.code,
    })),
  ]
  const coursePageSize = wideCourseGrid ? 6 : 2
  const coursePageCount = Math.max(1, Math.ceil(courses.length / coursePageSize))
  const currentCoursePage = Math.min(coursePage, coursePageCount)
  const visibleCourses = courses.slice((currentCoursePage - 1) * coursePageSize, currentCoursePage * coursePageSize)

  return (
    <div lang="vi" className={ds.page}>
      <section className={ds.section}>
        <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}><BookOpen className={ds.sectionIcon} /></span>
              <h1 className={ds.sectionTitle}>Môn học của bộ môn</h1>
              {data && <span className={ds.sectionBadge}>{courses.length} môn</span>}
            </div>
            <p className={ds.sectionHint}>Chọn môn để phân công giảng viên, quản lý CLO, loại câu hỏi và khung đề.</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <FilterDropMenu
              label="Lọc theo học kỳ"
              options={semesterOptions}
              emptyText="Chưa có học kỳ"
              value={semesterId}
              onChange={(value) => {
                setSemesterId(value)
                setCoursePage(1)
              }}
              className={ds.filterSemester}
              menuMinWidth={ds.filterMenuMinWidth}
              wrapOptions
            />
            <div className={cn('relative', ds.searchControl)}>
              <SearchField
                type="search"
                aria-label="Tìm theo tên hoặc mã môn"
                placeholder="Tìm theo tên hoặc mã môn"
                value={search.draft}
                onChange={(event) => {
                  search.change(event.target.value)
                  setCoursePage(1)
                }}
                onKeyDown={search.onKeyDown}
                className={cn(ds.field, 'h-10 min-h-10 rounded-full pl-9 shadow-[0_2px_8px_rgba(23,48,96,0.04)]')}
              />
            </div>
            <ExamRefreshButton
              label="Làm mới danh sách môn học"
              busy={!data && !error}
              onClick={() => {
                setError('')
                setData(null)
                setReloadKey((current) => current + 1)
              }}
            />
          </div>
        </div>
        <div className={cn(ds.sectionBody, coursePageCount > 1 && 'pb-0')}>
          {error ? (
            <ErrorState hasRefresh
              title={error}
              onRetry={() => {
                setError('')
                setReloadKey((current) => current + 1)
              }}
            />
          ) : !data ? (
            <LoadingState label="Đang tải môn học…" />
          ) : courses.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={keyword ? 'Không tìm thấy môn học phù hợp' : 'Bạn chưa được phân công phụ trách môn học nào'}
              description={keyword ? 'Thử đổi từ khóa tìm kiếm.' : undefined}
            />
          ) : (
            <div>
              <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {visibleCourses.map((course) => {
                const allCourseSemesters = Array.from(semestersByCourse.get(course.id) ?? [])
                const hasOfferingInSemester = Boolean(
                  semesterId && semestersByCourse.get(course.id)?.has(semesterId),
                )
                const courseSemesters = semesterId
                  ? allCourseSemesters.filter(([id]) => id === semesterId)
                  : allCourseSemesters.slice(0, 3)
                return (
                  <li key={course.id}>
                    <Link
                  state={{ semesterId, coursePage: currentCoursePage, query: search.draft }}
                      to={{
                        pathname: `${ROUTE_PATHS.departmentHead.courses}/${encodeURIComponent(course.id)}`,
                        search:
                          semesterId && hasOfferingInSemester
                            ? `?semester=${encodeURIComponent(semesterId)}`
                            : '',
                      }}
                      className={cn(
                        'group relative flex h-full w-full cursor-pointer flex-col overflow-hidden rounded-[22px] border border-[#4988C4] text-left transition duration-200',
                        'bg-[linear-gradient(180deg,#EAF5FB_0%,#F8FBFD_22%,#FFFFFF_48%,#FFFFFF_100%)]',
                        'hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[linear-gradient(180deg,#DCEFFA_0%,#F4FBFD_24%,#F8FBFD_52%,#F8FBFD_100%)] hover:shadow-[0_14px_28px_rgba(15,40,84,0.16)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]',
                        ds.panelShadow,
                      )}
                    >
                      <div className="pointer-events-none absolute inset-x-0 top-0 h-14 overflow-hidden rounded-t-[21px]" aria-hidden="true">
                        <div className="absolute inset-x-6 top-0 h-10 bg-[radial-gradient(ellipse_at_top,rgba(73,136,196,0.18)_0%,rgba(189,232,245,0.12)_42%,transparent_72%)]" />
                        <div className={ds.softCardAccentLine} />
                      </div>
                      <div className="relative flex flex-1 flex-col p-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={cn('inline-flex h-7 items-center rounded-lg border border-current/25 px-2.5 text-xs font-black tracking-[0.05em]', courseCodeTone(course.code))}>{course.code}</span>
                            {course.credits != null && (
                              <span className={ds.infoChip}><Layers className="size-3.5" aria-hidden="true" /> {course.credits} tín chỉ</span>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {courseSemesters.length > 0 ? (
                              courseSemesters.map(([id, label]) => (
                                <span key={id} className={ds.infoChip}>{label}</span>
                              ))
                            ) : (
                              <span className="inline-flex items-center rounded-full border border-[#E3A93E] bg-[#FDEEC9] px-2.5 py-0.5 text-xs font-semibold text-[#8B4B03]">
                                {semesterId ? 'Chưa mở lớp trong kỳ' : 'Chưa mở lớp'}
                              </span>
                            )}
                          </div>
                        </div>
                        <h2 className="mt-3 line-clamp-2 text-base leading-snug font-bold text-[#0F2854] sm:text-[17px]">{course.name}</h2>
                        {course.academicProgramName && (
                          <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-[#1E3A5F]">
                            <GraduationCap className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                            {course.academicProgramName}
                          </p>
                        )}
                        {course.description?.trim() && (
                          <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[#1E3A5F]">{course.description}</p>
                        )}
                        <div className="mt-auto flex flex-wrap gap-2 pt-4">
                          {course.activeCloCount != null && course.totalCloCount != null && (
                            <span className={ds.infoChip}>
                              <BookOpenCheck className="size-3.5" aria-hidden="true" />
                              {course.activeCloCount}/{course.totalCloCount} CLO
                            </span>
                          )}
                          {semesterId && hasOfferingInSemester && (
                            <span className={ds.infoChip}>
                              <UsersRound className="size-3.5" aria-hidden="true" />
                              {lecturerCounts?.semesterId === semesterId
                                ? lecturerCounts.counts.has(course.id)
                                  ? `${lecturerCounts.counts.get(course.id)} giảng viên`
                                  : 'Chưa tải được số giảng viên'
                                : 'Đang tải giảng viên…'}
                            </span>
                          )}
                        </div>
                        <div className="mt-auto flex items-center justify-between gap-2 pt-0.5">
                          {course.isActive !== undefined && (
                            <span className={cn('inline-flex items-center gap-1.5 text-xs font-semibold', course.isActive ? 'text-[#0f765b]' : 'text-[#1E3A5F]')}>
                              <span className={cn('size-1.5 shrink-0 rounded-full', course.isActive ? 'bg-[#0f765b]' : 'bg-[#64748B]')} aria-hidden="true" />
                              {course.isActive ? 'Hoạt động' : 'Ngừng hoạt động'}
                            </span>
                          )}
                          <span className="ml-auto inline-flex h-9 items-center gap-1 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] transition group-hover:border-[#1C4D8D] group-hover:bg-[#E7F3FB]">
                            Chi tiết <ArrowRight className="size-3.5 transition group-hover:translate-x-0.5" aria-hidden="true" />
                          </span>
                        </div>
                      </div>
                    </Link>
                  </li>
                )
              })}
            </ul>
            {coursePageCount > 1 && (
              <ListPagination compact
                label="Phân trang môn học của bộ môn"
                page={currentCoursePage}
                pageCount={coursePageCount}
                onPageChange={setCoursePage}
              />
            )}
            </div>
          )}
        </div>
      </section>
    </div>
  )
}
