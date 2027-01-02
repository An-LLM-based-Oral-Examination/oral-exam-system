import { usePageLoadFailure } from '@/components/common/usePageRefresh'
import { courseCodeTone } from '@/lib/courseCodeTone'
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ListPagination } from '@/components/common/ListPagination'
import {
  CheckCircle2,
  ChevronRight,
  FilePenLine,
  GraduationCap,
  Mic,
  ScanSearch,
  Users,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { classService } from '@/services/class.service'
import { questionService } from '@/services/question.service'
import type { LecturerCourseOffering, ManagedClass, SemesterOption } from '@/types/class.types'
import type { QuestionSummary } from '@/types/rubric.types'
import { cn } from '@/lib/utils'
import { EmptyState } from '@/components/common/EmptyState'
import { BannerFact, PageBanner } from '@/design/ui'
import { ds } from '@/design/system'

const LecturerOverviewThreeScene = lazy(() =>
  import('./LecturerOverviewThreeScene').then((module) => ({
    default: module.LecturerOverviewThreeScene,
  })),
)

interface DashboardMetric {
  label: string
  failed?: boolean
  value: number
  helper: string
  icon: LucideIcon
  iconClassName: string
  cardClassName: string
}

function countStatus(questions: QuestionSummary[] | undefined, status: string) {
  return Array.isArray(questions)
    ? questions.filter((question) => question.approvalStatus === status).length
    : 0
}

function isOwnedByUser(question: QuestionSummary, userId: string | undefined) {
  return Boolean(userId && question.submittedBy?.toLowerCase() === userId.toLowerCase())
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

function getGreeting(hour: number) {
  if (hour >= 5 && hour < 12) return 'Chào buổi sáng'
  if (hour >= 12 && hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}

export function LecturerDashboardPage() {
  const { hash, key } = useLocation()
  useEffect(() => {
    if (hash === '#assigned-courses') {
      document.getElementById('assigned-courses')?.scrollIntoView?.({ block: 'start' })
    } else if (!hash) {
      document.getElementById('portal-main-content')?.scrollIntoView?.({ block: 'start' })
    }
  }, [hash, key])
  const { user } = useAuth()
  const [questions, setQuestions] = useState<QuestionSummary[]>([])
  const [offerings, setOfferings] = useState<LecturerCourseOffering[]>([])
  const [classes, setClasses] = useState<ManagedClass[]>([])
  const [semester, setSemester] = useState<SemesterOption | null>(null)
  const [semesterCode, setSemesterCode] = useState('')
  const loaded = useRef({ classes: false, questions: false, offerings: false })
  const [loadFailed, setLoadFailed] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [classesFailed, setClassesFailed] = useState(false)
  const [questionsFailed, setQuestionsFailed] = useState(false)
  const [offeringsFailed, setOfferingsFailed] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  const [coursePage, setCoursePage] = useState(1)
  const [wideCourseGrid, setWideCourseGrid] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 64rem)').matches
      : true,
  )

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
    let isActive = true

    const loadOverview = async () => {
      let failed = false
      setIsLoading(true)
      setClassesFailed(false)
      setQuestionsFailed(false)
      setOfferingsFailed(false)
      try {
        const [offeringsSettled, semestersSettled, classesSettled] = await Promise.allSettled([
          classService.listMyOfferings(),
          classService.listSemesters(),
          classService.listLecturerClasses(),
        ])
        if (!isActive) return

        const offeringResult = offeringsSettled.status === 'fulfilled' ? offeringsSettled.value : []
        const semesterResult = semestersSettled.status === 'fulfilled' ? semestersSettled.value : []
        const classResult = classesSettled.status === 'fulfilled' ? classesSettled.value : []

        const current = pickCurrentSemester(semesterResult)
        const currentId = current?.id ?? offeringResult[0]?.semesterId ?? classResult[0]?.semesterId ?? ''
        const currentCode =
          current?.code ||
          offeringResult.find((item) => item.semesterId === currentId)?.semesterCode ||
          classResult.find((item) => item.semesterId === currentId)?.semesterCode ||
          ''

        const semesterOk = semestersSettled.status === 'fulfilled'
        const offeringsOk = offeringsSettled.status === 'fulfilled' && semesterOk
        const classesOk = classesSettled.status === 'fulfilled' && semesterOk
        failed = !offeringsOk || !classesOk
        if (semesterOk) {
          setSemester(current ?? null)
          setSemesterCode(currentCode)
        }
        if (offeringsOk) {
          setOfferings(currentId ? offeringResult.filter(item => item.semesterId === currentId) : offeringResult)
          loaded.current.offerings = true
        }
        if (classesOk) {
          setClasses(currentId ? classResult.filter(item => item.semesterId === currentId) : classResult)
          loaded.current.classes = true
        }
        setOfferingsFailed(!loaded.current.offerings)
        setClassesFailed(!loaded.current.classes)

        try {
          const baseQuery = {
            pageSize: 100,
            ...(user?.role === 'Instructor' && user?.id ? { submittedBy: user.id } : {}),
          }
          const firstPage = await questionService.getQuestions({ ...baseQuery, pageNumber: 1 })
          if (!isActive) return
          const allQuestions: QuestionSummary[] = Array.isArray(firstPage.items)
            ? [...firstPage.items]
            : []
          const PAGE_BATCH_SIZE = 4
          for (let next = 2; next <= firstPage.totalPages; next += PAGE_BATCH_SIZE) {
            if (!isActive) return
            const batchPages = Array.from(
              { length: Math.min(PAGE_BATCH_SIZE, firstPage.totalPages - next + 1) },
              (_, offset) => next + offset,
            )
            const batchResults = await Promise.all(
              batchPages.map((pageNumber) =>
                questionService.getQuestions({ ...baseQuery, pageNumber }),
              ),
            )
            for (const page of batchResults) {
              if (Array.isArray(page.items)) allQuestions.push(...page.items)
            }
          }
          const visibleQuestions =
            user?.role === 'Instructor'
              ? allQuestions.filter((question) => isOwnedByUser(question, user?.id))
              : allQuestions

          if (isActive) {
            setQuestions(visibleQuestions)
            loaded.current.questions = true
          }
        } catch {
          failed = true
          if (isActive) setQuestionsFailed(!loaded.current.questions)
        }
      } catch {
        failed = true
        if (isActive) {
          setClassesFailed(!loaded.current.classes)
          setQuestionsFailed(!loaded.current.questions)
          setOfferingsFailed(!loaded.current.offerings)
        }
      } finally {
        if (isActive) setLoadFailed(failed)
        if (isActive) setIsLoading(false)
      }
    }

    void loadOverview()
    return () => {
      isActive = false
    }
  }, [reloadTick, user?.id, user?.role])

  usePageLoadFailure(!isLoading && loadFailed, () => setReloadTick(tick => tick + 1))
  const assignedCourses = useMemo(() => {
    const map = new Map<string, LecturerCourseOffering>()
    for (const item of offerings) {
      if (item.courseId && !map.has(item.courseId)) map.set(item.courseId, item)
    }
    return [...map.values()]
  }, [offerings])

  const coursePageSize = wideCourseGrid ? 6 : 2
  const coursePageCount = Math.max(1, Math.ceil(assignedCourses.length / coursePageSize))
  const currentCoursePage = Math.min(coursePage, coursePageCount)
  const courseStart = (currentCoursePage - 1) * coursePageSize
  const visibleCourses = assignedCourses.slice(courseStart, courseStart + coursePageSize)

  const metrics = useMemo<DashboardMetric[]>(
    () => [
      {
        label: 'Môn phân công',
        value: assignedCourses.length,
        helper: semesterCode ? `Kỳ ${semesterCode}` : 'Kỳ hiện tại',
        icon: GraduationCap,
        iconClassName: 'bg-[#1C4D8D] text-white',
        cardClassName: 'border-[#7AA9D8] bg-[linear-gradient(145deg,#e9f5fc_0%,#cae3f5_100%)] shadow-[0_14px_28px_rgba(28,77,141,0.18)]',
      },
      {
        label: 'Lớp phụ trách',
        failed: classesFailed,
        value: classes.length,
        helper: 'Lớp đã mở trong kỳ này',
        icon: UsersRound,
        iconClassName: 'bg-[#c26a12] text-white',
        cardClassName: 'border-[#D9AF5B] bg-[linear-gradient(145deg,#fff4e2_0%,#f9dcac_100%)] shadow-[0_14px_28px_rgba(194,106,18,0.16)]',
      },
      {
        label: 'Sinh viên',
        failed: classesFailed,
        value: classes.reduce((total, item) => total + item.enrolledCount, 0),
        helper: 'Đang theo học các lớp',
        icon: Users,
        iconClassName: 'bg-[#6d4cc4] text-white',
        cardClassName: 'border-[#A990DC] bg-[linear-gradient(145deg,#f2eafc_0%,#ddcef7_100%)] shadow-[0_14px_28px_rgba(109,76,196,0.16)]',
      },
      {
        label: 'Câu đã duyệt',
        failed: questionsFailed,
        value: countStatus(questions, 'APPROVED'),
        helper: 'Sẵn sàng đưa vào ca thi',
        icon: CheckCircle2,
        iconClassName: 'bg-[#16836a] text-white',
        cardClassName: 'border-[#6BBF9B] bg-[linear-gradient(145deg,#e8f7f1_0%,#c6ebd9_100%)] shadow-[0_14px_28px_rgba(22,131,106,0.16)]',
      },
    ],
    [assignedCourses.length, classes, questions, semesterCode, classesFailed, questionsFailed],
  )

  const now = new Date()

  return (
    <div className={ds.page}>
      <PageBanner
        icon={GraduationCap}
        eyebrow={`Học kỳ ${semester?.name || semesterCode || 'hiện tại'}`}
        title={
          <>
            {getGreeting(now.getHours())},{' '}
            <span className="text-[#BDE8F5]">{user?.fullName ?? 'Giảng viên'}</span>
          </>
        }
        description="Soạn câu hỏi luyện tập, mở ca vấn đáp trên lớp và hậu kiểm bằng chứng."
        extras={
          <>
            <BannerFact icon={FilePenLine}>Soạn câu hỏi luyện tập</BannerFact>
            <BannerFact icon={Mic} tone="green">
              Mở ca vấn đáp trên lớp
            </BannerFact>
            <BannerFact icon={ScanSearch} tone="violet">
              Hậu kiểm bằng chứng
            </BannerFact>
          </>
        }
        scene={
          <Suspense fallback={null}>
            <LecturerOverviewThreeScene />
          </Suspense>
        }
      />

      <section aria-label="Tóm tắt giảng dạy" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {metrics.map(({ label, value, helper, icon: Icon, iconClassName, cardClassName, failed }) => failed ? (
          <EmptyState key={label} compact title="Chưa thể hiển thị dữ liệu" />
        ) : (
          <article key={label} className={cn('flex items-center gap-4 rounded-2xl border px-4 py-4', cardClassName)}>
            <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-2xl', iconClassName)}>
              <Icon className="size-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-[11px] font-bold tracking-[0.06em] text-[#1E3A5F] uppercase">{label}</p>
              <strong className={cn('mt-0.5 block text-[1.65rem] leading-none font-black tracking-[-0.04em] text-[#0F2854]', isLoading && 'animate-pulse motion-reduce:animate-none')}>
                {isLoading ? '…' : String(value).padStart(2, '0')}
              </strong>
              <p className="mt-1 truncate text-xs font-semibold text-[#1E3A5F]">{helper}</p>
            </div>
          </article>
        ))}
      </section>

      <section id="assigned-courses" className={cn(ds.section, 'scroll-mt-24')}>
        <div className={cn(ds.sectionHeader, 'flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between')}>
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <GraduationCap className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>Môn được phân công</h2>
              <span className={ds.sectionBadge}>
                {isLoading ? '…' : `${assignedCourses.length} môn`}
              </span>
            </div>
            <p className={ds.sectionHint}>
              Môn được phân công trong {semester?.name || semesterCode || 'kỳ hiện tại'}
            </p>
          </div>
          <Link to="/lecturer/classes" className={ds.outlineButton}>
            Quản lý lớp
            <ChevronRight className="size-3.5" />
          </Link>
        </div>
        <div className={cn(ds.sectionBody, coursePageCount > 1 && 'pb-0')}>
          {isLoading ? (
            <p className="text-sm font-semibold text-[#1E3A5F]">Đang tải môn được phân công...</p>
          ) : offeringsFailed ? (
            <EmptyState title="Chưa thể hiển thị dữ liệu" />
          ) : assignedCourses.length === 0 ? (
            <EmptyState
              icon={GraduationCap}
              title="Chưa có môn được phân công"
              description={`Chưa có môn trong kỳ ${semesterCode || 'hiện tại'}. Liên hệ Trưởng Bộ môn nếu thiếu phân công.`}
            />
          ) : (
            <div>
            <ul className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {visibleCourses.map((course) => {
                const courseClasses = classes.filter((item) => item.courseCode === course.courseCode)
                const studentCount = courseClasses.reduce((total, item) => total + item.enrolledCount, 0)
                return (
                  <li
                    key={course.courseOfferingId}
                    className={cn(
                      'relative flex h-full flex-col overflow-hidden rounded-[22px] border border-[#9EB7D2]',
                      'bg-[linear-gradient(180deg,#EAF5FB_0%,#F8FBFD_22%,#FFFFFF_48%,#FFFFFF_100%)]',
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
                    <div className="relative flex h-full flex-1 flex-col p-4">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cn(
                            'inline-flex h-6 items-center rounded-md px-2 text-xs font-bold tracking-[0.04em]',
                            courseCodeTone(course.courseCode),
                          )}
                        >
                          {course.courseCode}
                        </span>
                        <span className={ds.infoChip}>{course.semesterCode}</span>
                      </div>
                      <h3 className="mt-3 line-clamp-2 text-base leading-snug font-bold text-[#0F2854] sm:text-[17px]">
                        {course.courseName}
                      </h3>
                      <p className="mt-1.5 line-clamp-2 text-xs font-semibold text-[#1E3A5F]">
                        {courseClasses.length > 0
                          ? courseClasses
                              .map((item) => item.code || item.name)
                              .filter(Boolean)
                              .join(' · ')
                          : 'Chưa mở lớp'}
                      </p>
                      <div className="mt-auto flex flex-wrap gap-2 pt-4">
                        <span className={ds.infoChip}>
                          <UsersRound className="size-3.5" aria-hidden="true" />
                          {courseClasses.length} lớp
                        </span>
                        <span className={ds.infoChip}>
                          <Users className="size-3.5" aria-hidden="true" />
                          {studentCount} sinh viên
                        </span>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
              {coursePageCount > 1 && (
                <ListPagination compact
                  label="Phân trang môn được phân công"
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

export { LecturerDashboardPage as DashboardPage }
