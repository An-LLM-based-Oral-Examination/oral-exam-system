import { SearchField } from '@/components/common/SearchField'
import { useEffect, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  BookOpenCheck,
  GraduationCap,
  Layers,
  LoaderCircle,
  RefreshCw,
  UsersRound,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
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
  const [semesterId, setSemesterId] = useState('')
  const [lecturerCounts, setLecturerCounts] = useState<{ semesterId: string; counts: Map<string, number> }>()
  const search = useSearchInput()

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
        course.code.toLocaleLowerCase('vi').includes(keyword) ||
        course.name.toLocaleLowerCase('vi').includes(keyword),
    )
    .sort((left, right) => {
      if (!semesterId) return left.code.localeCompare(right.code, 'vi')
      const leftOpen = semestersByCourse.get(left.id)?.has(semesterId) ? 1 : 0
      const rightOpen = semestersByCourse.get(right.id)?.has(semesterId) ? 1 : 0
      return rightOpen - leftOpen || left.code.localeCompare(right.code, 'vi')
    })
  const semesterOptions = [
    { value: '', label: 'Tất cả học kỳ' },
    ...(data?.semesters ?? []).map((semester) => ({
      value: semester.id,
      label: semester.name || semester.code,
    })),
  ]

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
            <p className={ds.sectionHint}>Danh sách môn học thuộc bộ môn phụ trách</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <FilterDropMenu
              label="Lọc theo học kỳ"
              options={semesterOptions}
              emptyText="Chưa có học kỳ"
              value={semesterId}
              onChange={setSemesterId}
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
                onChange={(event) => search.change(event.target.value)}
                onKeyDown={search.onKeyDown}
                className={cn(ds.field, 'h-10 min-h-10 rounded-full pl-9 shadow-[0_2px_8px_rgba(23,48,96,0.04)]')}
              />
            </div>
          </div>
        </div>
        <div className={ds.sectionBody}>
          {error ? (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f5c2c7] bg-[#fff0f1] p-3.5 text-sm text-[#9f1239]"
            >
              <span>{error}</span>
              <button
                type="button"
                className={ds.outlineButton}
                onClick={() => {
                  setError('')
                  setData(null)
                  setReloadKey((current) => current + 1)
                }}
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Thử lại
              </button>
            </div>
          ) : !data ? (
            <p role="status" className="flex min-h-32 items-center justify-center gap-2 text-sm text-[#1E3A5F]">
              <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              Đang tải môn học…
            </p>
          ) : courses.length === 0 ? (
            <EmptyState
              icon={BookOpen}
              title={keyword ? 'Không tìm thấy môn học phù hợp' : 'Bạn chưa được phân công phụ trách môn học nào'}
              description={keyword ? 'Thử đổi từ khóa tìm kiếm.' : undefined}
            />
          ) : (
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {courses.map((course) => {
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
                      to={{
                        pathname: `${ROUTE_PATHS.departmentHead.courses}/${encodeURIComponent(course.id)}`,
                        search:
                          semesterId && hasOfferingInSemester
                            ? `?semester=${encodeURIComponent(semesterId)}`
                            : '',
                      }}
                      className={cn(ds.softCard, ds.softCardHover, ds.panelShadow, 'group flex flex-col border-[#4988C4] p-4 hover:border-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D]')}
                    >
                      <div className={ds.softCardAccentWrap} aria-hidden="true">
                        <div className={ds.softCardAccentGlow} />
                        <div className={ds.softCardAccentLine} />
                      </div>
                      <div className="relative flex flex-1 flex-col">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className={cn('inline-flex h-6 items-center rounded-md px-2 text-xs font-bold tracking-[0.04em]', courseCodeTone(course.code))}>{course.code}</span>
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
                              <span className="inline-flex items-center rounded-full border border-[#efdbaf] bg-[#fff8e8] px-2.5 py-0.5 text-xs font-semibold text-[#925812]">
                                {semesterId ? 'Chưa mở lớp trong kỳ' : 'Chưa mở lớp'}
                              </span>
                            )}
                          </div>
                        </div>
                        <h2 className="mt-3 line-clamp-2 text-lg leading-snug font-bold text-[#0F2854] sm:text-[19px]">{course.name}</h2>
                        {course.academicProgramName && (
                          <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-[#1E3A5F]">
                            <GraduationCap className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
                            {course.academicProgramName}
                          </p>
                        )}
                        {course.description?.trim() && (
                          <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-[#1E3A5F]">{course.description}</p>
                        )}
                        <div className="mt-auto flex flex-wrap gap-2 pt-2.5">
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
                        <div className="mt-0.5 flex items-center justify-between gap-2">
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
          )}
        </div>
      </section>
    </div>
  )
}
