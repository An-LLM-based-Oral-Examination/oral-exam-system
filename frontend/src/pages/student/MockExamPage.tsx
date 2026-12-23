import { formatViDateTime } from '@/lib/formatViDateTime'
import { ErrorState } from '@/components/common/ErrorState'
import { coloredCardTones } from '@/design/coloredCardTones'
import { MicrophoneCheckPanel } from '@/components/common/MicrophoneCheckPanel'
import { MICROPHONE_STATUS, useMicrophoneCheck } from '@/hooks/useMicrophoneCheck'
import { CompactPagination } from '@/components/common/CompactPagination'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  Award,
  Bot,
  ChevronDown,
  Eye,
  GraduationCap,
  History,
  LoaderCircle,
  LockKeyhole,
  Mic2,
  Play,
  ShieldCheck,
  TimerReset,
  AlertTriangle,
  Keyboard,
  ListChecks,
  PenLine,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { normalizeExamInputMode } from '@/lib/examInputMode'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { toast } from '@/components/common/toastStore'
import { BannerFact, PageBanner } from '@/design/ui'
import { MockExamScorecard } from '@/components/mock-exam/MockExamScorecard'
import { courseService } from '@/services/course.service'
import {
  getMockExamErrorDetail,
  getMockExamErrorStatus,
  mockExamService,
} from '@/services/mockExam.service'
import type { CourseDto } from '@/types/practice.types'
import type {
  MockExamHistoryItem,
  MockExamQuota,
  MockExamScorecard as MockExamScorecardData,
} from '@/types/mockExam.types'
import {
  listMockExamSessions,
  removeMockExamSession,
  saveMockExamSession,
  secondsUntilExpiry,
} from '@/utils/mockExamSessionStorage'

const MockExamHeroThreeScene = lazy(() =>
  import('./MockExamHeroThreeScene').then((module) => ({
    default: module.MockExamHeroThreeScene,
  })),
)

const COURSE_PAGE_SIZE = 4
const RECENT_HISTORY_SIZE = 4
const ARCHIVE_PAGE_SIZE = 5

const HISTORY_STATUS_OPTIONS = [
  { value: '', label: 'Mọi trạng thái' },
  { value: 'in_progress', label: 'Đang làm' },
  { value: 'submitted', label: 'Đã nộp' },
  { value: 'graded', label: 'Đã chấm' },
  { value: 'abandoned', label: 'Đã bỏ' },
]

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

const EXAM_STEPS = [
  {
    title: 'Chọn môn còn lượt',
    hint: 'Bấm Bắt đầu, chọn hình thức thi.',
    icon: Play,
    card: coloredCardTones.blue,
    badge: 'bg-[#1C4D8D] text-white',
    iconClass: 'text-[#1C4D8D]',
  },
  {
    title: 'Kiểm tra micro',
    hint: 'Nói thử một câu trước khi vào.',
    icon: Mic2,
    card: coloredCardTones.green,
    badge: 'bg-[#14765e] text-white',
    iconClass: 'text-[#14765e]',
  },
  {
    title: 'Nhấn để ghi âm',
    hint: 'Nhấn micro hoặc Space để bật tắt.',
    icon: Keyboard,
    card: coloredCardTones.rose,
    badge: 'bg-[#e11d74] text-white',
    iconClass: 'text-[#9d174d]',
  },
  {
    title: 'Sửa lời rồi sang câu',
    hint: 'Sửa lời, rồi sang câu hoặc nộp.',
    icon: PenLine,
    card: coloredCardTones.violet,
    badge: 'bg-[#6d4cc4] text-white',
    iconClass: 'text-[#6d4cc4]',
  },
]

const EXAM_NOTES = [
  'Điểm thi thử không cộng vào học phần.',
  'Mỗi môn có số lượt riêng, làm mới lúc 00:00.',
  'Hết giờ bài tự nộp. Câu chưa trả lời tính 0 điểm.',
  'Môn hết lượt không bắt đầu được đến ngày hôm sau.',
  'Có thể bật tự động đọc câu trong phòng thi.',
]

function courseCodeTone(code: string) {
  return COURSE_CODE_TONES[courseToneIndex(code) % COURSE_CODE_TONES.length]
}


function formatExamDate(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return formatViDateTime(date, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  })
}

function formatClock(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function normalizeHistoryStatus(status: string) {
  return status.trim().toLowerCase()
}

function statusLabel(status: string) {
  const normalized = normalizeHistoryStatus(status)
  return HISTORY_STATUS_OPTIONS.find((option) => option.value === normalized)?.label ?? status
}

function statusChipClass(status: string) {
  const normalized = normalizeHistoryStatus(status)
  if (normalized === 'graded') return 'border border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
  if (normalized === 'submitted') return 'border border-[#f3ddb0] bg-[#fff8eb] text-[#8a5511]'
  if (normalized === 'abandoned') return 'border border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
  if (normalized === 'in_progress') return 'border border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]'
  return 'border border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]'
}

/** Ca chưa nộp — có thể vào phòng thi tiếp. */
function canResumeHistoryItem(status: string) {
  return normalizeHistoryStatus(status) === 'in_progress'
}

/** Ca đã chấm hoặc đã nộp chờ chấm đều xem được chi tiết bài nộp / bảng điểm. */
function canViewScorecard(status: string) {
  const normalized = normalizeHistoryStatus(status)
  return normalized === 'graded' || normalized === 'submitted'
}

export function MockExamPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [courses, setCourses] = useState<CourseDto[]>([])
  const [openCourseId, setOpenCourseId] = useState<string | null>(null)
  const [quotas, setQuotas] = useState<Record<string, MockExamQuota>>({})
  const [quotaFailedIds, setQuotaFailedIds] = useState<string[]>([])
  const [hasFollowUp, setHasFollowUp] = useState(false)
  const [isLoadingCourses, setIsLoadingCourses] = useState(true)
  const [coursesError, setCoursesError] = useState('')
  const [isLoadingQuotas, setIsLoadingQuotas] = useState(false)
  const [isStarting, setIsStarting] = useState(false)
  const startingRef = useRef(false)
  const coursesEpochRef = useRef(0)
  const quotasEpochRef = useRef(0)
  const historyEpochRef = useRef(0)
  const archiveEpochRef = useRef(0)
  const microphoneCheck = useMicrophoneCheck()
  const { deviceState, setDeviceState, deviceNames, setMicLevel, stopMicTest } = microphoneCheck
  const [quotaModal, setQuotaModal] = useState('')
  const [coursePage, setCoursePage] = useState(1)
  const [historyItems, setHistoryItems] = useState<MockExamHistoryItem[]>([])
  const [historyTotal, setHistoryTotal] = useState(0)
  const [guideOpen, setGuideOpen] = useState(true)
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [archiveCourseId, setArchiveCourseId] = useState('')
  const [archiveStatus, setArchiveStatus] = useState('')
  const [archivePage, setArchivePage] = useState(1)
  const [archiveItems, setArchiveItems] = useState<MockExamHistoryItem[]>([])
  const [archiveTotalPages, setArchiveTotalPages] = useState(0)
  const [archiveTotalCount, setArchiveTotalCount] = useState(0)
  const [isLoadingArchive, setIsLoadingArchive] = useState(false)
  const [archiveError, setArchiveError] = useState('')
  const [isLoadingHistory, setIsLoadingHistory] = useState(true)
  const [historyError, setHistoryError] = useState('')
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null)
  const [historyDetails, setHistoryDetails] = useState<Record<string, MockExamScorecardData>>({})
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null)
  const [activeSessionVersion, setActiveSessionVersion] = useState(0)
  const courseSectionRef = useRef<HTMLElement | null>(null)
  const [compactSectionHeight, setCompactSectionHeight] = useState<number | null>(null)

  const localSessions = useMemo(() => {
    void activeSessionVersion
    return listMockExamSessions()
  }, [activeSessionVersion])
  const modalCourse = courses.find((course) => course.id === openCourseId) ?? null
  const coursePageCount = Math.max(1, Math.ceil(courses.length / COURSE_PAGE_SIZE))
  const currentCoursePage = Math.min(coursePage, coursePageCount)
  const visibleCourses = courses.slice(
    (currentCoursePage - 1) * COURSE_PAGE_SIZE,
    currentCoursePage * COURSE_PAGE_SIZE,
  )
  const recentHistoryLimit = courses.length < 3 ? 2 : RECENT_HISTORY_SIZE
  const visibleHistoryItems = historyItems.slice(0, recentHistoryLimit)
  const modalQuota = modalCourse ? (quotas[modalCourse.id] ?? null) : null
  const deviceStatus = MICROPHONE_STATUS[deviceState]
  const canStart = Boolean(
    modalCourse && modalQuota?.canStartExam && deviceState === 'ready' && !isStarting,
  )

  useEffect(() => {
    const courseSection = courseSectionRef.current
    if (!courseSection || courses.length >= 3) {
      setCompactSectionHeight(null)
      return
    }

    let rafId: number | null = null
    const updateHeight = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        const isXl =
          typeof window.matchMedia === 'function'
            ? window.matchMedia('(min-width: 1280px)').matches
            : window.innerWidth >= 1280
        if (!isXl) {
          setCompactSectionHeight(null)
          return
        }
        setCompactSectionHeight(Math.round(courseSection.getBoundingClientRect().height))
      })
    }

    updateHeight()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateHeight) : null
    observer?.observe(courseSection)
    window.addEventListener('resize', updateHeight)
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      observer?.disconnect()
      window.removeEventListener('resize', updateHeight)
    }
  }, [courses.length])

  const loadQuotas = useCallback(async (courseIds: string[]) => {
    const epoch = ++quotasEpochRef.current
    if (courseIds.length === 0) {
      setQuotas({})
      setQuotaFailedIds([])
      setIsLoadingQuotas(false)
      return
    }

    setIsLoadingQuotas(true)
    const applyBatchResults = (
      results: Array<{ courseId: string; quota: MockExamQuota | null; failed: boolean }>,
    ) => {
      if (quotasEpochRef.current !== epoch) return
      setQuotas((current) => {
        const next = { ...current }
        for (const result of results) {
          if (result.quota) next[result.courseId] = result.quota
        }
        return next
      })
      setQuotaFailedIds((current) => {
        const next = new Set(current)
        for (const result of results) {
          if (result.failed) next.add(result.courseId)
          else next.delete(result.courseId)
        }
        return [...next]
      })
    }

    const fetchQuota = async (courseId: string) => {
      try {
        return { courseId, quota: await mockExamService.getQuota(courseId), failed: false }
      } catch {
        return { courseId, quota: null, failed: true }
      }
    }

    const firstPageIds = courseIds.slice(0, COURSE_PAGE_SIZE)
    const remainingIds = courseIds.slice(COURSE_PAGE_SIZE)
    const firstResults = await Promise.all(firstPageIds.map(fetchQuota))
    applyBatchResults(firstResults)
    if (remainingIds.length > 0 && quotasEpochRef.current === epoch) {
      const restResults = await Promise.all(remainingIds.map(fetchQuota))
      applyBatchResults(restResults)
    }
    if (quotasEpochRef.current === epoch) {
      setIsLoadingQuotas(false)
    }
  }, [])

  const loadCourses = useCallback(async () => {
    const epoch = ++coursesEpochRef.current
    setIsLoadingCourses(true)
    setCoursesError('')
    try {
      const nextCourses = await courseService.getEnrolledCourses()
      if (coursesEpochRef.current !== epoch) return
      setCourses(nextCourses)
      const requestedCourse = searchParams.get('course')?.trim().toLowerCase()
      const requestedCourseMatch = requestedCourse
        ? nextCourses.find(
            (course) =>
              course.id.toLowerCase() === requestedCourse ||
              course.code.trim().toLowerCase() === requestedCourse,
          )
        : undefined
      if (requestedCourseMatch) {
        await loadQuotas(nextCourses.map((course) => course.id))
        if (coursesEpochRef.current !== epoch) return
        setOpenCourseId(requestedCourseMatch.id)
      } else {
        setOpenCourseId(null)
        void loadQuotas(nextCourses.map((course) => course.id))
      }
    } catch (error) {
      if (coursesEpochRef.current !== epoch) return
      const message = getMockExamErrorDetail(error, 'Không thể tải danh sách môn học.')
      setCoursesError(message)
    } finally {
      if (coursesEpochRef.current === epoch) setIsLoadingCourses(false)
    }
  }, [loadQuotas, searchParams])

  const reconcileLocalSessions = useCallback((items: MockExamHistoryItem[]) => {
    const closedIds = new Set(items.filter((item) => !canResumeHistoryItem(item.status)).map((item) => item.sessionId))
    const closedSessions = listMockExamSessions().filter((session) => closedIds.has(session.sessionId))
    for (const session of closedSessions) removeMockExamSession(session.sessionId)
    if (closedSessions.length > 0) setActiveSessionVersion((current) => current + 1)
  }, [])

  const loadHistory = useCallback(async () => {
    const epoch = ++historyEpochRef.current
    setIsLoadingHistory(true)
    setHistoryError('')
    try {
      const page = await mockExamService.getHistory({
        pageIndex: 1,
        pageSize: RECENT_HISTORY_SIZE,
      })
      if (historyEpochRef.current !== epoch) return
      setHistoryItems(page.items)
      setHistoryTotal(page.totalCount)
      setHistoryError('')
      reconcileLocalSessions(page.items)
    } catch (error) {
      if (historyEpochRef.current !== epoch) return
      setHistoryItems([])
      setHistoryError(getMockExamErrorDetail(error, 'Không thể tải lịch sử thi thử.'))
    } finally {
      if (historyEpochRef.current === epoch) setIsLoadingHistory(false)
    }
  }, [reconcileLocalSessions])

  const loadArchive = useCallback(async () => {
    if (!archiveOpen) return
    const epoch = ++archiveEpochRef.current
    setIsLoadingArchive(true)
    setArchiveError('')
    try {
      const page = await mockExamService.getHistory({
        courseId: archiveCourseId || undefined,
        status: archiveStatus || undefined,
        pageIndex: archivePage,
        pageSize: ARCHIVE_PAGE_SIZE,
      })
      if (archiveEpochRef.current !== epoch) return
      setArchiveItems(page.items)
      setArchiveTotalPages(page.totalPages)
      setArchiveTotalCount(page.totalCount)
      setArchiveError('')
      reconcileLocalSessions(page.items)
    } catch (error) {
      if (archiveEpochRef.current !== epoch) return
      setArchiveItems([])
      setArchiveError(getMockExamErrorDetail(error, 'Không thể tải toàn bộ lịch sử thi thử.'))
    } finally {
      if (archiveEpochRef.current === epoch) setIsLoadingArchive(false)
    }
  }, [archiveCourseId, archiveOpen, archivePage, archiveStatus, reconcileLocalSessions])

  useEffect(() => {
    const timer = window.setTimeout(() => void loadCourses(), 0)
    return () => window.clearTimeout(timer)
  }, [loadCourses])

  useEffect(() => {
    const timer = window.setTimeout(() => void loadHistory(), 0)
    return () => window.clearTimeout(timer)
  }, [loadHistory])

  useEffect(() => {
    if (!archiveOpen) return
    const timer = window.setTimeout(() => void loadArchive(), 0)
    return () => window.clearTimeout(timer)
  }, [archiveOpen, loadArchive])

  const [startError, setStartError] = useState('')

  const closeCourseModal = useCallback(() => {
    stopMicTest()
    setMicLevel(0)
    setStartError('')
    setDeviceState((current) =>
      current === 'checking' || current === 'testing' ? 'idle' : current,
    )
    setOpenCourseId(null)
  }, [setDeviceState, setMicLevel, stopMicTest])

  useEffect(() => {
    if (!quotaModal && !openCourseId && !archiveOpen && !expandedHistoryId) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (document.querySelector('[data-filter-open="true"]')) return
      if (expandedHistoryId) setExpandedHistoryId(null)
      else if (quotaModal) setQuotaModal('')
      else if (archiveOpen) setArchiveOpen(false)
      else closeCourseModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [archiveOpen, closeCourseModal, expandedHistoryId, openCourseId, quotaModal])




  const openCourse = (courseId: string) => {
    setOpenCourseId(courseId)
    setHasFollowUp(false)
    setStartError('')
    setExpandedHistoryId(null)
  }

  const startExam = async () => {
    if (!modalCourse || !modalQuota?.canStartExam || deviceState !== 'ready' || isStarting || startingRef.current) return
    startingRef.current = true
    setIsStarting(true)
    setStartError('')
    try {
      const session = await mockExamService.startSession(modalCourse.id, hasFollowUp)
      const examInputMode = normalizeExamInputMode(
        session.examInputMode ?? modalCourse.examInputMode,
      )
      saveMockExamSession({ ...session, examInputMode, questions: session.questions, answers: [] })
      setActiveSessionVersion((current) => current + 1)
      navigate(`/mock-exam/session?session=${encodeURIComponent(session.sessionId)}`)
    } catch (error) {
      const status = getMockExamErrorStatus(error)
      if (status === 429) {
        setQuotas((current) => {
          const existing = current[modalCourse.id]
          return existing
            ? {
                ...current,
                [modalCourse.id]: { ...existing, remainingCount: 0, canStartExam: false },
              }
            : current
        })
        setQuotaModal(
          getMockExamErrorDetail(
            error,
            'Bạn đã dùng hết hạn ngạch thi thử hôm nay. Vui lòng quay lại vào ngày mai.',
          ),
        )
        const refreshed = await mockExamService.getQuota(modalCourse.id).catch(() => null)
        if (refreshed) {
          setQuotas((current) => ({ ...current, [modalCourse.id]: refreshed }))
          setQuotaFailedIds((current) => current.filter((id) => id !== modalCourse.id))
        }
        return
      }
      const fallbackMessage =
        status === 409
          ? 'Môn học này chưa có cấu trúc đề thi thử. Vui lòng liên hệ giảng viên hoặc Trưởng bộ môn.'
          : status === 403
            ? 'Bạn chưa đủ điều kiện hoặc chưa tham gia lớp học phần đang mở cho môn này.'
            : 'Không thể bắt đầu ca thi thử.'
      const detail = getMockExamErrorDetail(error, fallbackMessage)
      setStartError(detail)
    } finally {
      startingRef.current = false
      setIsStarting(false)
    }
  }

  const handleStartExam = () => {
    if (!modalCourse || !modalQuota?.canStartExam || deviceState !== 'ready' || isStarting || startingRef.current) return
    void startExam()
  }

  const resumeSession = (sessionId: string) => {
    setActiveSessionVersion((current) => current + 1)
    navigate(`/mock-exam/session?session=${encodeURIComponent(sessionId)}`)
  }

  const openHistoryScorecard = useCallback(async (sessionId: string) => {
    setExpandedHistoryId(sessionId)
    const cachedDetail = historyDetails[sessionId]
    if (cachedDetail && !cachedDetail.isGradingPending) return

    setLoadingDetailId(sessionId)
    try {
      const detail = await mockExamService.getHistoryDetail(sessionId)
      setHistoryDetails((current) => ({ ...current, [sessionId]: detail }))
      if (!detail.isGradingPending) {
        setHistoryItems((current) =>
          current.map((entry) =>
            entry.sessionId === sessionId
              ? { ...entry, status: 'graded', totalScore: detail.totalScore }
              : entry,
          ),
        )
        setArchiveItems((current) =>
          current.map((entry) =>
            entry.sessionId === sessionId
              ? { ...entry, status: 'graded', totalScore: detail.totalScore }
              : entry,
          ),
        )
      }
    } catch (error) {
      toast.error(getMockExamErrorDetail(error, 'Không thể mở bảng điểm của ca thi này.'))
      setExpandedHistoryId(null)
    } finally {
      setLoadingDetailId(null)
    }
  }, [historyDetails])

  useEffect(() => {
    const id = searchParams.get('scorecard')
    if (!id) return
    const params = new URLSearchParams(searchParams)
    params.delete('scorecard')
    const timer = window.setTimeout(() => {
      navigate({ search: params.toString() }, { replace: true })
      void openHistoryScorecard(id)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [navigate, openHistoryScorecard, searchParams])

  const handleToggleHistory = async (item: MockExamHistoryItem) => {
    if (canResumeHistoryItem(item.status)) {
      resumeSession(item.sessionId)
      return
    }

    if (!canViewScorecard(item.status)) {
      setExpandedHistoryId(null)
      return
    }

    if (expandedHistoryId === item.sessionId) {
      setExpandedHistoryId(null)
      return
    }

    await openHistoryScorecard(item.sessionId)
  }

  const renderHistoryAction = (item: MockExamHistoryItem) => {
    const isOpen = expandedHistoryId === item.sessionId
    const canResume = canResumeHistoryItem(item.status)
    const canView = canViewScorecard(item.status)
    const status = normalizeHistoryStatus(item.status)

    if (canResume) {
      return (
        <button
          type="button"
          onClick={() => void handleToggleHistory(item)}
          className={cn(ds.outlineButton, 'h-9 min-h-9 rounded-lg px-3 text-xs')}
        >
          <ArrowRight className="size-3" />
          Tiếp tục
        </button>
      )
    }

    if (canView) {
      const isSubmittedPending = status === 'submitted'
      return (
        <button
          type="button"
          onClick={() => void handleToggleHistory(item)}
          className={cn(ds.outlineButton, 'h-9 min-h-9 rounded-lg px-3 text-xs')}
          aria-expanded={isOpen}
        >
          <Eye className="size-3" />
          {isSubmittedPending
            ? isOpen
              ? 'Đóng bài nộp'
              : 'Xem bài nộp'
            : isOpen
              ? 'Đóng bảng điểm'
              : 'Xem điểm'}
        </button>
      )
    }

    return (
      <span className="inline-flex min-h-9 items-center rounded-lg border border-[#9EB7D2] bg-[#f7f9fc] px-3 text-xs font-semibold text-[#1E3A5F]">
        {status === 'abandoned' ? 'Không có bảng điểm' : 'Chưa có bảng điểm'}
      </span>
    )
  }

  const renderHistoryRow = (item: MockExamHistoryItem) => (
    <li key={item.sessionId} className="relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1.5 border-b border-[#9EB7D2] px-3 py-2 transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] sm:items-center xl:grid-cols-[auto_minmax(0,1fr)_auto]">
      <span className="grid size-9 place-items-center rounded-xl border border-[#CBD8E6] bg-[#E7F3FB] text-[#1C4D8D]">
        <TimerReset className="size-4" aria-hidden="true" />
      </span>
      <div className="min-w-0 space-y-1.5">
        <h3 className="break-words text-sm font-bold leading-snug text-[#0F2854]">{item.courseName || item.courseCode}</h3>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#1E3A5F]">
          {item.courseCode && item.courseName && <span className="font-mono font-semibold">{item.courseCode}</span>}
          <time dateTime={item.startedAt}>{formatExamDate(item.startedAt)}</time>
          <span>{item.answeredQuestions}/{item.totalQuestions} câu</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn('rounded-full border border-current/25 px-2 py-0.5 text-xs font-bold', statusChipClass(item.status))}>
            {statusLabel(item.status)}
          </span>
          {normalizeHistoryStatus(item.status) === 'graded' && item.totalScore !== null && (
            <span className="px-1 text-sm font-bold tabular-nums text-[#14765e]">
              {item.totalScore.toFixed(2)}<span className="text-xs font-semibold"> / 10</span>
            </span>
          )}
        </div>
      </div>
      <div className="col-start-2 min-w-0 xl:col-start-3">{renderHistoryAction(item)}</div>
    </li>
  )

  const selectedDetail = expandedHistoryId ? historyDetails[expandedHistoryId] : undefined

  const renderUnfinishedSessions = (sessions: typeof localSessions) => (
    <ul className="space-y-2">
      {sessions.map((item) => {
        const secondsLeft = item.pausedRemainingSeconds ?? secondsUntilExpiry(item.expiresAt)
        const answered = item.answers.filter((answer) => !answer.isFollowUp).length
        return (
          <li
            key={item.sessionId}
            className="flex flex-col gap-3 rounded-xl border border-[#f0d7a8] bg-[#fffaf3] px-3 py-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="text-xs font-bold tracking-[0.06em] text-[#b45309]">
                {item.courseCode}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[#0F2854]">{item.courseName}</p>
              <p className="mt-0.5 text-xs text-[#1E3A5F]">
                {secondsLeft > 0
                  ? `Còn ${formatClock(secondsLeft)} · Đã trả lời ${answered}/${item.questions.length}`
                  : `Đã hết giờ · Đã trả lời ${answered}/${item.questions.length}`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => resumeSession(item.sessionId)}
              className={ds.outlineButton}
            >
              Tiếp tục
              <ArrowRight className="size-4" />
            </button>
          </li>
        )
      })}
    </ul>
  )

  return (
    <div className={ds.page}>
      <PageBanner
        sceneClassName="lg:h-0"
        icon={ShieldCheck}
        eyebrow="Thi thử · Không tính điểm"
        title="Thi thử Vấn đáp Giả lập"
        description="Làm bài có đồng hồ tính giờ, trả lời bằng giọng nói và nhận bảng điểm theo tiêu chí ngay khi nộp."
        extras={
          <>
            <BannerFact icon={TimerReset}>Hết giờ thì bài tự nộp</BannerFact>
            <BannerFact icon={Mic2} tone="green">
              Nhấn micro hoặc Space để nói
            </BannerFact>
            <BannerFact icon={Bot} tone="violet">
              Bảng điểm ngay khi nộp
            </BannerFact>
          </>
        }
        scene={
          <Suspense
            fallback={
              <div className="flex size-full items-center justify-center" aria-hidden="true">
                <div className="size-20 animate-pulse rounded-full border border-[#9EB7D2] bg-[#4988C4]/10 motion-reduce:animate-none" />
              </div>
            }
          >
            <MockExamHeroThreeScene
              scanning={deviceState === 'checking' || deviceState === 'testing'}
              ready={deviceState === 'ready'}
            />
          </Suspense>
        }
      />

      {localSessions.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-[#f3e2c4] bg-white shadow-[0_1px_0_#fff_inset,0_8px_14px_rgba(176,106,18,0.18)]">
          <div className="border-l-4 border-[#e07a12] px-5 py-4">
            <p className="text-sm font-bold text-[#0F2854]">
              Ca thi chưa hoàn thành ({localSessions.length})
            </p>
            <p className="mt-0.5 text-xs text-[#1E3A5F]">
              Tiếp tục sẽ vào đúng câu đã làm, không tạo đề mới.
            </p>
            <div className="mt-3">{renderUnfinishedSessions(localSessions.slice(0, 2))}</div>
            {localSessions.length > 2 && (
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setArchiveCourseId('')
                    setArchiveStatus('in_progress')
                    setArchivePage(1)
                    setExpandedHistoryId(null)
                    setArchiveOpen(true)
                  }}
                  className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB] hover:underline focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
                >
                  Xem lịch sử <ArrowRight className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      <div
        className={cn(
          'grid gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]',
          courses.length < 3 && 'xl:items-start',
        )}
      >
        <section ref={courseSectionRef} className={cn(ds.section, 'flex min-w-0 flex-col')}>
          <div className={ds.sectionHeader}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}>
                  <GraduationCap className={ds.sectionIcon} aria-hidden="true" />
                </span>
                <h2 className={ds.sectionTitle}>Môn học của tôi</h2>
              </div>
              <p className={ds.sectionHint}>Chọn môn để bắt đầu phiên thi thử</p>
            </div>
          </div>

          <div className={cn(ds.sectionBody, 'flex flex-1 flex-col gap-4')}>
            {isLoadingCourses ? (
              <div className="flex items-center gap-2 text-sm font-semibold text-[#1E3A5F]">
                <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
                Đang tải môn học…
              </div>
            ) : coursesError ? (
              <ErrorState title="Không tải được danh sách môn học" onRetry={() => void loadCourses()} />
            ) : courses.length === 0 ? (
              <EmptyState
                icon={GraduationCap}
                title="Chưa có môn học đang mở"
                description="Tham gia lớp học phần trước để thấy môn đủ điều kiện thi thử."
                action={(
                  <Link to="/classes" className={ds.primaryButton}>
                    Đến lớp học của tôi
                    <ArrowRight className="size-4" aria-hidden="true" />
                  </Link>
                )}
              />
            ) : (
              <>
                <div
                  className={cn(
                    'grid flex-1 grid-cols-1 gap-4 sm:grid-cols-2',
                    courses.length >= 3 && 'sm:grid-rows-2',
                  )}
                >
                  {visibleCourses.map((course) => {
                    const courseQuota = quotas[course.id]
                    const exhausted = Boolean(courseQuota && !courseQuota.canStartExam)
                    const quotaUnknown = !isLoadingQuotas && quotaFailedIds.includes(course.id)
                    return (
                      <article
                        key={course.id}
                        className={cn(
                          exhausted
                            ? 'relative flex h-full flex-col overflow-hidden rounded-[22px] border border-[#9EB7D2] bg-[#f7f8fa] p-3.5'
                            : cn(ds.softCard, ds.softCardHover, ds.panelShadow),
                        )}
                      >
                        {!exhausted && (
                          <div className={ds.softCardAccentWrap} aria-hidden="true">
                            <div className={ds.softCardAccentGlow} />
                            <div className={ds.softCardAccentLine} />
                          </div>
                        )}
                        <div className={exhausted ? 'flex h-full flex-1 flex-col' : 'relative flex h-full flex-1 flex-col p-3.5'}>
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  'inline-flex h-6 shrink-0 items-center rounded-md px-2 text-xs font-bold tracking-[0.04em] whitespace-nowrap',
                                  exhausted ? 'border border-[#9EB7D2] bg-[#e8edf3] text-[#1E3A5F]' : courseCodeTone(course.code),
                                )}
                              >
                                {course.code}
                              </span>
                              <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-[#7290B0] bg-white px-2 text-xs font-semibold whitespace-nowrap text-[#1E3A5F]">
                                <GraduationCap className="size-3 shrink-0 text-[#1C4D8D]" />
                                {course.credits} tín chỉ
                              </span>
                            </div>
                            <span
                              className={cn(
                                'inline-flex h-6 shrink-0 items-center gap-1 rounded-full border px-2 text-xs font-semibold whitespace-nowrap tabular-nums',
                                exhausted
                                  ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                                  : courseQuota
                                    ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                                    : 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]',
                              )}
                            >
                              <TimerReset className="size-3 shrink-0" />
                              {courseQuota
                                ? exhausted
                                  ? 'Hết lượt'
                                  : `${courseQuota.remainingCount}/${courseQuota.maxDailyQuota}`
                                : quotaUnknown
                                  ? 'Chưa rõ'
                                  : '…'}
                            </span>
                          </div>
                          <h3
                            className={cn(
                              'mt-3 min-w-0 truncate text-xl leading-snug font-bold',
                              exhausted ? 'text-[#1E3A5F]' : 'text-[#0F2854]',
                            )}
                          >
                            {course.name}
                          </h3>
                          {exhausted ? (
                            <p className="mt-auto pt-3 text-xs font-semibold text-[#1E3A5F]">
                              Hết lượt · quay lại ngày mai
                            </p>
                          ) : (
                            <div className="mt-auto pt-3">
                              <button
                                type="button"
                                onClick={() => openCourse(course.id)}
                                className={ds.outlineButton}
                              >
                                <Play className="size-3.5 fill-current" />
                                Bắt đầu
                              </button>
                            </div>
                          )}
                        </div>
                      </article>
                    )
                  })}
                </div>
                <CompactPagination
                  label="Phân trang môn học"
                  page={currentCoursePage}
                  pageCount={coursePageCount}
                  onPageChange={setCoursePage}
                />
              </>
            )}
          </div>
        </section>

        <section
          className={cn(ds.section, 'flex min-w-0 flex-col', compactSectionHeight && 'overflow-hidden')}
          style={compactSectionHeight ? { height: compactSectionHeight } : undefined}
        >
          <div className={ds.sectionHeader}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}>
                  <History className={ds.sectionIcon} aria-hidden="true" />
                </span>
                <h2 className={ds.sectionTitle}>Lịch sử</h2>
                <span className={ds.sectionBadge}>
                  {historyTotal > recentHistoryLimit
                    ? `${recentHistoryLimit}/${historyTotal}`
                    : `${historyTotal} phiên`}
                </span>
              </div>
              <p className={ds.sectionHint}>
                {historyTotal > recentHistoryLimit
                  ? `${recentHistoryLimit} phiên gần nhất trong ${historyTotal} lượt`
                  : 'Các phiên thi thử gần nhất'}
              </p>
            </div>
          </div>

          <div className={cn(ds.sectionBody, 'flex min-h-0 flex-1 flex-col gap-4', !isLoadingHistory && historyItems.length > 0 && 'gap-2.5 pt-2 pb-3 sm:pt-2 sm:pb-3')}>
            {isLoadingHistory ? (
              <div className="flex flex-1 items-center gap-2 text-sm font-semibold text-[#1E3A5F]">
                <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
                Đang tải lịch sử…
              </div>
            ) : historyError && historyItems.length === 0 ? (
              <ErrorState className="flex-1 justify-center" title="Không tải được lịch sử thi thử" onRetry={() => void loadHistory()} />
            ) : historyItems.length === 0 ? (
              <EmptyState
                className="flex-1 justify-center"
                icon={History}
                title="Chưa có ca thi thử nào"
                description="Lịch sử và điểm sẽ hiện sau khi thi thử."
              />
            ) : (
              <ul
                className={cn(
                  'grid min-h-0 flex-1',
                  recentHistoryLimit === 2 ? 'grid-rows-2' : 'grid-rows-4',
                )}
              >
                {visibleHistoryItems.map(renderHistoryRow)}
              </ul>
            )}

            {!isLoadingHistory && historyItems.length > 0 && (
            <div className="flex h-7 shrink-0 items-center justify-end text-xs">
              <button
                type="button"
                onClick={() => {
                  setArchiveCourseId('')
                  setArchiveStatus('')
                  setArchivePage(1)
                  setArchiveOpen(true)
                  setExpandedHistoryId(null)
                }}
                className="ml-auto inline-flex items-center gap-1 rounded-md px-1 py-0.5 font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] hover:text-[#0F2854] hover:underline focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
              >
                Xem tất cả
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </button>
            </div>
            )}
          </div>

        </section>
      </div>

      <section className={cn(ds.section, 'mb-0!')}>
        <button
          type="button"
          onClick={() => setGuideOpen((open) => !open)}
          aria-expanded={guideOpen}
          className={cn(
            ds.sectionHeader,
            'flex w-full cursor-pointer items-center justify-between gap-3 text-left transition-shadow enabled:hover:shadow-[inset_0_0_0_100px_rgba(28,77,141,0.07)]',
            !guideOpen && 'border-b-0',
          )}
        >
          <span className={ds.sectionHeading}>
            <span className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <ListChecks className={ds.sectionIcon} aria-hidden="true" />
              </span>
              <h2 className={ds.sectionTitle}>Hướng dẫn thi thử</h2>
            </span>
            <span className={cn(ds.sectionHint, 'block')}>
              Bốn bước từ chọn môn đến khi nộp bài
            </span>
          </span>
          <ChevronDown
            className={cn(
              'size-5 shrink-0 text-[#1C4D8D] transition',
              guideOpen && 'rotate-180',
            )}
            aria-hidden="true"
          />
        </button>
        {guideOpen && (
          <div className={ds.sectionBody}>
            <ol className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {EXAM_STEPS.map((step, index) => {
                const StepIcon = step.icon
                return (
                  <li
                    key={step.title}
                    className={cn(
                      'flex gap-3 rounded-2xl border p-3.5 shadow-[0_1px_0_#fff_inset,0_8px_18px_rgba(23,48,96,0.14)]',
                      step.card,
                    )}
                  >
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold',
                        step.badge,
                      )}
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5 text-sm font-bold text-[#0F2854]">
                        <StepIcon className={cn('size-4 shrink-0 stroke-[2.5]', step.iconClass)} />
                        {step.title}
                      </span>
                      <span className="mt-1 block text-xs leading-relaxed text-[#1E3A5F]">
                        {step.hint}
                      </span>
                    </span>
                  </li>
                )
              })}
            </ol>
            <div className="mt-4 rounded-2xl border border-[#f0b56a] bg-[#fff6e8] p-4 shadow-[0_1px_0_#fff_inset,0_8px_18px_rgba(180,83,9,0.12)]">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[#b45309]">
                <AlertTriangle className="size-4 shrink-0 text-[#b45309]" aria-hidden="true" />
                Lưu ý
              </h3>
              <ul className="mt-3 flex flex-wrap gap-2">
                {EXAM_NOTES.map((note) => (
                  <li
                    key={note}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#f0b56a] bg-white px-3 py-1.5 text-xs font-semibold text-[#b45309]"
                  >
                    <span className="size-1.5 shrink-0 rounded-full bg-[#e07a12]" />
                    {note}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </section>

      {archiveOpen && (
        <FormDialog
          titleId="mock-history-title"
          eyebrow="Thi thử"
          title="Lịch sử thi thử"
          icon={History}
          headerExtra={!isLoadingArchive && !archiveError && (
            <span className={ds.sectionBadge}>{archiveTotalCount} phiên</span>
          )}
          bodyClassName="bg-white p-0"
          onClose={() => setArchiveOpen(false)}
          size="xl"
          align="center"
          maxHeight="max-h-[min(88vh,720px)]"
          beforeBody={(
            <div className="flex flex-wrap items-center gap-2 border-b border-[#9EB7D2] bg-white px-5 py-3">
              <FilterDropMenu
                label="Lọc theo môn học"
                value={archiveCourseId}
                onChange={(nextValue) => {
                  setArchiveCourseId(nextValue)
                  setArchivePage(1)
                }}
                options={
                  courses.length === 0
                    ? []
                    : [
                        { value: '', label: 'Tất cả môn' },
                        ...courses.map((course) => ({
                          value: course.id,
                          label: `${course.code} · ${course.name}`,
                        })),
                      ]
                }
                emptyText="Chưa có môn học"
                className="w-full min-w-0 flex-1 basis-56 sm:max-w-96"
              />
              <FilterDropMenu
                label="Lọc theo trạng thái"
                value={archiveStatus}
                onChange={(nextValue) => {
                  setArchiveStatus(nextValue)
                  setArchivePage(1)
                }}
                options={HISTORY_STATUS_OPTIONS}
                className="w-full min-w-0 sm:w-44"
              />
            </div>
          )}
          footer={(
            <DialogFooter className="justify-center bg-white sm:justify-center">
              <CompactPagination
                label="Phân trang lịch sử thi thử"
                page={Math.min(archivePage, Math.max(1, archiveTotalPages))}
                pageCount={Math.max(1, archiveTotalPages)}
                onPageChange={setArchivePage}
              />
            </DialogFooter>
            )
          }
        >
            <div className="px-5">
              {archiveError ? (
                <p className="rounded-xl bg-white px-4 py-8 text-sm text-[#ae3d50]">{archiveError}</p>
              ) : isLoadingArchive ? (
                <div className="flex items-center gap-2 rounded-xl bg-white px-4 py-8 text-sm font-semibold text-[#1E3A5F]">
                  <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
                  Đang tải lịch sử…
                </div>
              ) : archiveItems.length === 0 ? (
                <EmptyState
                  compact
                  className="my-3.5"
                  icon={History}
                  title="Không có phiên thi thử phù hợp"
                  description="Thử thay đổi bộ lọc để xem các phiên khác."
                />
              ) : (
                <ul className="divide-y divide-[#9EB7D2]">
                  {archiveItems.map((item) => (
                    <li key={item.sessionId} className="relative flex min-w-0 flex-col justify-between gap-2 bg-white py-3 transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] sm:flex-row sm:items-center">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.courseCode && (
                            <span className={cn('rounded-md px-2 py-0.5 text-xs font-black', courseCodeTone(item.courseCode))}>
                              {item.courseCode}
                            </span>
                          )}
                          <span className={cn('rounded-full border border-current/25 px-2 py-0.5 text-xs font-bold', statusChipClass(item.status))}>
                            {statusLabel(item.status)}
                          </span>
                          <time className="text-sm text-[#1E3A5F]" dateTime={item.startedAt}>{formatExamDate(item.startedAt)}</time>
                        </div>
                        <h3 className="mt-1.5 break-words text-sm font-bold text-[#0F2854]">{item.courseName || item.courseCode}</h3>
                        <p className="mt-0.5 text-xs text-[#1E3A5F]">Đã trả lời {item.answeredQuestions}/{item.totalQuestions} câu</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                        {normalizeHistoryStatus(item.status) === 'graded' && item.totalScore !== null && (
                          <span className={ds.successChip}>{item.totalScore.toFixed(2)}/10</span>
                        )}
                        {renderHistoryAction(item)}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
        </FormDialog>
      )}

      {expandedHistoryId && (
        <FormDialog
          titleId="mock-scorecard-title"
          eyebrow="Thi thử"
          title={selectedDetail?.isGradingPending ? 'Bài nộp chờ chấm điểm' : 'Bảng điểm'}
          icon={Award}
          onClose={() => setExpandedHistoryId(null)}
          size="xl"
          nested
          maxHeight="max-h-[min(90dvh,820px)]"
        >
          {loadingDetailId === expandedHistoryId && (
            <div className="flex items-center gap-2 text-sm font-semibold text-[#1E3A5F]">
              <LoaderCircle className="size-4 animate-spin text-[#1C4D8D]" />
              Đang mở bảng điểm…
            </div>
          )}
          {selectedDetail && <MockExamScorecard scorecard={selectedDetail} />}
        </FormDialog>
      )}

      {modalCourse && (
        <FormDialog
          titleId="mock-course-title"
          eyebrow="Thi thử"
          title={modalCourse.name}
          icon={GraduationCap}
          onClose={closeCourseModal}
          busy={isStarting}
          size="md"
          maxHeight="max-h-[min(90dvh,720px)]"
          headerExtra={(
            <span
              className={cn(
                'inline-flex max-w-[9.5rem] items-center gap-1 truncate rounded-full border px-2.5 py-1 text-[11px] font-bold sm:max-w-none',
                modalQuota && !modalQuota.canStartExam
                  ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                  : modalQuota
                    ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                    : 'border-[#9EB7D2] bg-white text-[#1C4D8D]',
              )}
            >
              <TimerReset className="size-3.5 shrink-0" />
              <span className="truncate">
                {modalQuota
                  ? modalQuota.canStartExam
                    ? `Còn ${modalQuota.remainingCount}/${modalQuota.maxDailyQuota} lượt`
                    : 'Hết lượt'
                  : quotaFailedIds.includes(modalCourse.id)
                    ? 'Chưa rõ lượt'
                    : 'Đang kiểm tra…'}
              </span>
            </span>
          )}
          footer={(
            <DialogFooter className="bg-white">
              <button
                type="button"
                onClick={() => void handleStartExam()}
                disabled={!canStart}
                className={cn(ds.primaryButton, 'w-full sm:w-auto')}
              >
                {isStarting ? (
                  <LoaderCircle className="size-4 animate-spin" />
                ) : (
                  <Play className="size-4 fill-current" />
                )}
                {isStarting
                  ? 'Đang tạo đề thi…'
                  : deviceState === 'ready'
                    ? 'Bắt đầu thi thử'
                    : 'Kiểm tra micro để tiếp tục'}
              </button>
            </DialogFooter>
          )}
        >
            <div className="space-y-3">
              {startError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-[#f3c9d0] bg-[#fff7f8] px-3 py-2.5 text-sm leading-relaxed font-medium text-[#b4233c]"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{startError}</span>
                </div>
              )}

              {modalQuota && !modalQuota.canStartExam && (
                <p className="rounded-xl border border-[#f3c9d0] bg-[#fff7f8] px-3 py-2 text-sm leading-relaxed text-[#b4233c]">
                  Môn này đã hết lượt thi thử hôm nay. Quay lại vào ngày mai.
                </p>
              )}

              <fieldset>
                <legend className="text-sm font-bold text-[#0F2854]">Hình thức thi</legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setHasFollowUp(false)}
                    className={cn(
                      'rounded-2xl border bg-white px-3.5 py-3 text-left shadow-[0_8px_22px_rgba(23,48,96,0.06)]',
                      !hasFollowUp ? 'border-[#1C4D8D]' : 'border-[#7290B0] hover:border-[#4988C4]',
                    )}
                    aria-pressed={!hasFollowUp}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          'size-3.5 rounded-full border-2',
                          !hasFollowUp ? 'border-[#1C4D8D] bg-[#1C4D8D]' : 'border-[#7290B0]',
                        )}
                      />
                      <span className="text-sm font-bold text-[#0F2854]">Không câu hỏi phụ</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setHasFollowUp(true)}
                    className={cn(
                      'rounded-2xl border bg-white px-3.5 py-3 text-left shadow-[0_8px_22px_rgba(23,48,96,0.06)]',
                      hasFollowUp ? 'border-[#1C4D8D]' : 'border-[#7290B0] hover:border-[#4988C4]',
                    )}
                    aria-pressed={hasFollowUp}
                  >
                    <span className="flex items-center gap-2">
                      <span
                        className={cn(
                          'size-3.5 rounded-full border-2',
                          hasFollowUp ? 'border-[#1C4D8D] bg-[#1C4D8D]' : 'border-[#7290B0]',
                        )}
                      />
                      <span className="text-sm font-bold text-[#0F2854]">Có câu hỏi phụ</span>
                    </span>
                  </button>
                </div>
                <p className="mt-3 rounded-2xl border border-[#9EB7D2] bg-white px-4 py-3 text-sm leading-relaxed text-[#1E3A5F] shadow-[0_8px_22px_rgba(23,48,96,0.06)]">
                  {hasFollowUp
                    ? 'Hệ thống AI sẽ tự động sinh câu hỏi phụ đào sâu theo ngữ cảnh câu trả lời của bạn và cộng thêm thời gian làm bài.'
                    : 'Chỉ làm các câu chính trong đề. Thời gian theo cấu hình môn, thường 30 phút.'}
                </p>
              </fieldset>

              {modalCourse.examInputMode === 'VoiceOnly' && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-3.5 py-2.5 text-xs font-semibold leading-relaxed text-[#0F2854]"
                >
                  <LockKeyhole
                    className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]"
                    aria-hidden="true"
                  />
                  <span>
                    Môn học áp dụng chế độ chỉ thu giọng nói — không cho phép chỉnh sửa văn bản
                    bóc băng, vui lòng ghi âm lại nếu cần.
                  </span>
                </div>
              )}

              <MicrophoneCheckPanel check={microphoneCheck} />
            </div>
        </FormDialog>
      )}

      {quotaModal && (
        <ConfirmDialog
          tone="danger"
          eyebrow="Thi thử"
          title="Hết lượt thi thử hôm nay"
          message={quotaModal}
          confirmLabel="Đã hiểu"
          onConfirm={() => setQuotaModal('')}
        />
      )}
      <div className="sr-only" aria-live="polite">
        {deviceStatus.title}. {deviceNames || deviceStatus.helper}
      </div>
    </div>
  )
}
