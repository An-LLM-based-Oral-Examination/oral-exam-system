import { coloredCardTones } from '@/design/coloredCardTones'
import { CompactPagination } from '@/components/common/CompactPagination'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertTriangle,
  ArrowRight,
  Award,
  CalendarDays,
  Clock3,
  TimerReset,
  CheckCircle2,
  FileCheck2,
  Gauge,
  History,
  MapPin,
  Mic2,
  RefreshCw,
  TrendingUp,
  UsersRound,
  type LucideIcon,
} from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { userMessage } from '@/lib/userMessage'
import { ds } from '@/design/system'
import apiClient from '@/services/api.client'
import {
  studentOverviewService,
  type CourseSummary,
  type MockExamQuota,
  type OfficialExamTicketOverview,
  type PracticeHistoryItem,
} from '@/services/studentOverview.service'
import { EmptyState } from '@/components/common/EmptyState'
import { inClassShiftService } from '@/services/inClassShift.service'
import type { InClassShift } from '@/types/inClassShift.types'
import { BannerFact, PageBanner, SectionHeader } from '@/design/ui'
import { classService } from '@/services/class.service'
import type { SemesterOption } from '@/types/class.types'
import { mockExamService } from '@/services/mockExam.service'
import type { MockExamHistoryItem } from '@/types/mockExam.types'
import { listMockExamSessions, secondsUntilExpiry } from '@/utils/mockExamSessionStorage'

const StudentOverviewThreeScene = lazy(() =>
  import('./StudentOverviewThreeScene').then((module) => ({
    default: module.StudentOverviewThreeScene,
  })),
)

interface OverviewStat {
  label: string
  value: string
  suffix?: string
  helper: string
  icon: LucideIcon
  cardClassName: string
  iconClassName: string
  badgeText: string
  badgeClassName: string
  trend?: string
}

interface RecentActivity {
  id: string
  type: 'practice' | 'mock' | 'guided' | 'in-class'
  typeLabel: string
  courseCode: string
  courseName: string
  title: string
  completedLabel: string
  progressLabel: string
  resultLabel: string
  score: number | null
  destination: string
}

const COURSE_CODE_TONES = [
  'border border-[#7CB0E0] bg-[#4988C4]/16 text-[#1C4D8D]',
  'border border-[#14765e]/30 bg-[#e8f8f3] text-[#14765e]',
  'border border-[#9a530d]/30 bg-[#fff4e8] text-[#9a530d]',
  'border border-[#6d4cc4]/30 bg-[#f3eefe] text-[#6d4cc4]',
  'border border-[#0e7490]/30 bg-[#e7f6fb] text-[#0e7490]',
  'border border-[#b8344b]/30 bg-[#fdecef] text-[#b8344b]',
  'border border-[#3d7a2a]/30 bg-[#eef8e8] text-[#3d7a2a]',
]

function courseCodeTone(code?: string) {
  if (!code) return COURSE_CODE_TONES[0]
  const hash = Array.from(code).reduce((sum, char) => sum + char.charCodeAt(0), 0)
  return COURSE_CODE_TONES[hash % COURSE_CODE_TONES.length]
}

function padCount(value: number) {
  return String(value).padStart(2, '0')
}

function average(values: number[]) {
  if (values.length === 0) return null
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function formatScore(score: number) {
  return score.toFixed(1)
}

function formatRemainingTime(totalSeconds: number) {
  const safeSeconds = Math.max(0, totalSeconds)
  const minutes = Math.floor(safeSeconds / 60)
  const seconds = safeSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function formatSignedDelta(delta: number) {
  const rounded = Math.round(delta * 10) / 10
  const prefix = rounded > 0 ? '+' : ''
  return `${prefix}${rounded.toFixed(1)}`
}

function formatRelativeCompletion(iso: string | null, now: Date, inProgress: boolean) {
  if (inProgress) return 'Đang diễn ra'
  if (!iso) return 'Chưa có thời điểm hoàn thành'

  const then = new Date(iso)
  if (Number.isNaN(then.getTime())) return 'Đã ghi nhận'

  const minutes = Math.round((now.getTime() - then.getTime()) / 60_000)
  if (minutes < 1) return 'Hoàn thành vừa xong'
  if (minutes < 60) return `Hoàn thành ${minutes} phút trước`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Hoàn thành ${hours} giờ trước`
  const days = Math.round(hours / 24)
  if (days === 1) return 'Hoàn thành hôm qua'
  if (days < 7) return `Hoàn thành ${days} ngày trước`
  const weeks = Math.round(days / 7)
  return `Hoàn thành ${weeks} tuần trước`
}

function buildOverviewStats(
  courses: CourseSummary[],
  history: PracticeHistoryItem[],
  quotas: MockExamQuota[],
  classCount: number,
  now: Date,
): OverviewStat[] {
  const completed = history.filter((item) => item.status === 'completed')
  const scored = completed.filter(
    (item): item is PracticeHistoryItem & { averageScore: number } => item.averageScore !== null,
  )
  const overallAverage = average(scored.map((item) => item.averageScore))
  const passingCount = scored.filter((item) => item.averageScore >= 5).length
  const passRate = scored.length > 0 ? Math.round((passingCount / scored.length) * 1000) / 10 : null

  const weekMs = 7 * 24 * 60 * 60 * 1000
  const recentScores = scored
    .filter((item) => now.getTime() - new Date(item.endedAt ?? item.startedAt).getTime() <= weekMs)
    .map((item) => item.averageScore)
  const previousScores = scored
    .filter((item) => {
      const age = now.getTime() - new Date(item.endedAt ?? item.startedAt).getTime()
      return age > weekMs && age <= weekMs * 2
    })
    .map((item) => item.averageScore)
  const recentAverage = average(recentScores)
  const previousAverage = average(previousScores)
  const scoreDelta =
    recentAverage !== null && previousAverage !== null ? recentAverage - previousAverage : null

  const quotaRemaining = quotas.reduce((sum, quota) => sum + quota.remainingCount, 0)
  const quotaLimit = quotas.reduce((sum, quota) => sum + quota.maxDailyQuota, 0)
  const courseCodes = courses
    .map((course) => course.code)
    .filter(Boolean)
    .slice(0, 3)
    .join(', ')

  return [
    {
      label: 'Lớp đã tham gia',
      value: padCount(classCount),
      suffix: 'Lớp',
      helper: courses.length > 0 ? `${courses.length} môn · ${courseCodes}` : 'Tìm lớp để tham gia học phần',
      icon: UsersRound,
      cardClassName: coloredCardTones.blue,
      iconClassName: 'bg-[#1C4D8D] text-white',
      badgeText: 'Học kỳ hiện tại',
      badgeClassName: 'border border-[#9EB7D2] bg-white text-[#1C4D8D]',
    },
    {
      label: 'Phiên đã hoàn tất',
      value: padCount(completed.length),
      suffix: 'Phiên',
      helper:
        quotaLimit > 0
          ? `${quotaRemaining}/${quotaLimit} lượt thi thử còn lại hôm nay`
          : passRate === null
            ? 'Chưa có phiên đã chấm điểm'
            : `${passRate}% phiên đạt từ 5.0 điểm`,
      icon: Mic2,
      cardClassName: coloredCardTones.green,
      iconClassName: 'bg-[#14765e] text-white',
      badgeText: 'Tích lũy',
      badgeClassName: 'bg-white text-[#14765e]',
    },
    {
      label: 'Điểm trung bình',
      value: overallAverage === null ? '—' : formatScore(overallAverage),
      suffix: overallAverage === null ? undefined : '/10',
      helper:
        scoreDelta === null
          ? 'Tính trên các phiên đã hoàn thành'
          : `${formatSignedDelta(scoreDelta)} điểm so với tuần trước`,
      trend: scoreDelta !== null && scoreDelta > 0 ? formatSignedDelta(scoreDelta) : undefined,
      icon: Gauge,
      cardClassName: coloredCardTones.violet,
      iconClassName: 'bg-[#6d4cc4] text-white',
      badgeText: 'Theo tiêu chí',
      badgeClassName: 'bg-white text-[#6d4cc4]',
    },
  ]
}

function hasSubmittedShift(shift: InClassShift) {
  return ['SUBMITTED', 'GRADED', 'FINALIZED', 'COMPLETED'].includes(shift.myParticipationStatus?.toUpperCase() ?? '')
}

function buildRecentActivities(
  history: PracticeHistoryItem[],
  now: Date,
  mockHistory: MockExamHistoryItem[],
  shifts: InClassShift[],
): RecentActivity[] {
  const practiceActivities: Array<RecentActivity & { sortTime: number }> = history.map((item) => {
    const inProgress = item.status === 'in_progress'
    const isLiveVoice = item.practiceMode === 'live_voice'
    const isFullSession = item.practiceMode === 'full_session'
    const isGuardTerminatedLive =
      isLiveVoice &&
      item.status === 'completed' &&
      item.averageScore === null &&
      (item.liveTerminationReason === 'off_topic_terminated' ||
        item.liveTerminationReason === 'prompt_injection_terminated')
    const isCompletedLiveSummary =
      isLiveVoice &&
      item.status === 'completed' &&
      item.averageScore === null &&
      !isGuardTerminatedLive
    const iso = item.endedAt ?? item.startedAt
    const liveProgressLabel =
      typeof item.liveDurationSeconds === 'number' && Number.isFinite(item.liveDurationSeconds)
        ? `${Math.floor(item.liveDurationSeconds / 60)}p ${String(item.liveDurationSeconds % 60).padStart(2, '0')}s`
        : 'Trò chuyện theo môn'
    return {
      id: `practice-${item.sessionId}`,
      type: isFullSession ? 'guided' : 'practice',
      typeLabel: isLiveVoice
        ? 'Trợ giảng AI Live'
        : isFullSession
          ? 'Luyện trọn gói'
          : 'Luyện từng câu',
      courseCode: item.courseCode,
      courseName: item.courseName,
      title: item.courseName || 'Phiên luyện tập',
      completedLabel: formatRelativeCompletion(iso, now, inProgress),
      progressLabel:
        isLiveVoice && item.totalQuestions === 0
          ? liveProgressLabel
          : `${item.answeredQuestions}/${item.totalQuestions} câu`,
      resultLabel:
        item.averageScore !== null
          ? `${item.averageScore.toFixed(2)} / 10`
          : isCompletedLiveSummary
            ? 'Đã tổng kết'
            : isGuardTerminatedLive
              ? 'Kết thúc sớm'
              : item.status === 'abandoned'
                ? 'Đã bỏ'
                : item.status === 'timed_out'
                  ? 'Hết giờ'
                  : 'Chưa có điểm',
      score: item.averageScore,
      destination:
        inProgress && !isLiveVoice
          ? `/practice/session?session=${encodeURIComponent(item.sessionId)}`
          : `/practice?scorecard=${encodeURIComponent(item.sessionId)}`,
      sortTime: new Date(iso).getTime() || 0,
    }
  })

  const mockActivities: Array<RecentActivity & { sortTime: number }> = mockHistory.filter((item) =>
    ['in_progress', 'submitted', 'graded', 'completed'].includes(item.status.toLowerCase()),
  ).map((item) => {
    const status = item.status.toLowerCase()
    const inProgress = status === 'in_progress'
    return {
      id: `mock-${item.sessionId}`,
      type: 'mock',
      typeLabel: 'Thi thử',
      courseCode: item.courseCode,
      courseName: item.courseName,
      title: item.courseName || 'Ca thi thử',
      completedLabel: formatRelativeCompletion(item.startedAt, now, inProgress),
      progressLabel: `${item.answeredQuestions}/${item.totalQuestions} câu`,
      resultLabel: item.totalScore === null ? 'Chưa có điểm' : `${item.totalScore.toFixed(2)} / 10`,
      score: item.totalScore,
      destination: inProgress
        ? `/mock-exam/session?session=${encodeURIComponent(item.sessionId)}`
        : `/mock-exam?scorecard=${encodeURIComponent(item.sessionId)}`,
      sortTime: new Date(item.startedAt).getTime() || 0,
    }
  })

  const shiftActivities: Array<RecentActivity & { sortTime: number }> = shifts.filter(hasSubmittedShift).map((shift) => {
    const finalizedScore =
      shift.status === 'FINALIZED' &&
      typeof shift.myFinalScore === 'number' &&
      Number.isFinite(shift.myFinalScore)
        ? shift.myFinalScore
        : null
    return {
      id: shift.id,
      type: 'in-class',
      typeLabel: 'Ca kiểm tra',
      courseCode: shift.courseCode,
      courseName: shift.className,
      title: shift.title,
      completedLabel: formatRelativeCompletion(shift.myJoinedAt ?? shift.startTime, now, false),
      progressLabel: `${shift.questionCount} câu`,
      resultLabel:
        finalizedScore !== null
          ? `${finalizedScore.toFixed(2)} / 10`
          : shift.status === 'FINALIZED'
            ? 'Đã có kết quả'
            : 'Chưa có điểm',
      score: finalizedScore,
      destination: shift.status === 'FINALIZED' ? `/classes/${encodeURIComponent(shift.classId)}?result=${encodeURIComponent(shift.id)}` : '',
      sortTime: Date.parse(shift.myJoinedAt ?? shift.startTime) || 0,
    }
  })

  return [...practiceActivities, ...mockActivities, ...shiftActivities]
    .sort((a, b) => b.sortTime - a.sortTime)
    .map((entry) => ({
      id: entry.id,
      type: entry.type,
      typeLabel: entry.typeLabel,
      courseCode: entry.courseCode,
      courseName: entry.courseName,
      title: entry.title,
      completedLabel: entry.completedLabel,
      progressLabel: entry.progressLabel,
      resultLabel: entry.resultLabel,
      score: entry.score,
      destination: entry.destination,
    }))
}

function getGreeting(hour: number) {
  if (hour >= 5 && hour < 12) return 'Chào buổi sáng'
  if (hour >= 12 && hour < 18) return 'Chào buổi chiều'
  return 'Chào buổi tối'
}

type JsonRecord = Record<string, unknown>

function isJsonRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringField(record: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string') return value
  }
  return ''
}

function readNumberField(record: JsonRecord, ...keys: string[]) {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  return null
}

type DashboardOfficialTicket = OfficialExamTicketOverview & {
  endTime?: string
  shiftStatus?: string
  submittedAt?: string | null
  isGradesPublished?: boolean
  isAbsent?: boolean
  isSuspended?: boolean
  suspensionReason?: string | null
  hasNoAnswers?: boolean
}

function extractDashboardOverview(payload: unknown): {
  officialExamTickets: DashboardOfficialTicket[]
  courseQuotas: MockExamQuota[]
} {
  const root = isJsonRecord(payload)
    ? (payload.value ?? payload.Value ?? payload.data ?? payload.Data ?? payload)
    : null
  if (!isJsonRecord(root)) {
    return { officialExamTickets: [], courseQuotas: [] }
  }

  const rawTickets = root.officialExamTickets ?? root.OfficialExamTickets
  const officialExamTickets: DashboardOfficialTicket[] = Array.isArray(rawTickets)
    ? rawTickets
        .filter(isJsonRecord)
        .map((item) => ({
          ticketId: readStringField(item, 'ticketId', 'TicketId'),
          courseCode: readStringField(item, 'courseCode', 'CourseCode'),
          courseName: readStringField(item, 'courseName', 'CourseName', 'sessionTitle', 'SessionTitle'),
          shiftName: readStringField(item, 'shiftName', 'ShiftName'),
          roomLab: readStringField(item, 'roomLab', 'RoomLab'),
          startTime: readStringField(item, 'startTime', 'StartTime', 'examDate', 'ExamDate'),
          endTime: readStringField(item, 'endTime', 'EndTime') || undefined,
          seatNumber: readNumberField(item, 'seatNumber', 'SeatNumber') ?? 0,
          status: readStringField(item, 'status', 'Status'),
          shiftStatus: readStringField(item, 'shiftStatus', 'ShiftStatus') || undefined,
          submittedAt: readStringField(item, 'submittedAt', 'SubmittedAt') || null,
          isGradesPublished:
            typeof (item.isGradesPublished ?? item.IsGradesPublished) === 'boolean'
              ? Boolean(item.isGradesPublished ?? item.IsGradesPublished)
              : undefined,
          isAbsent:
            typeof (item.isAbsent ?? item.IsAbsent) === 'boolean'
              ? Boolean(item.isAbsent ?? item.IsAbsent)
              : undefined,
          isSuspended:
            typeof (item.isSuspended ?? item.IsSuspended) === 'boolean'
              ? Boolean(item.isSuspended ?? item.IsSuspended)
              : undefined,
          suspensionReason: readStringField(item, 'suspensionReason', 'SuspensionReason') || null,
          hasNoAnswers:
            typeof (item.hasNoAnswers ?? item.HasNoAnswers) === 'boolean'
              ? Boolean(item.hasNoAnswers ?? item.HasNoAnswers)
              : undefined,
        }))
        .filter((ticket) => Boolean(ticket.ticketId))
    : []

  const rawQuotas = root.courseQuotas ?? root.CourseQuotas
  const courseQuotas: MockExamQuota[] = Array.isArray(rawQuotas)
    ? rawQuotas
        .filter(isJsonRecord)
        .map((item) => {
          const courseId = readStringField(item, 'courseId', 'CourseId')
          if (!courseId) return null
          const maxDailyQuota =
            readNumberField(item, 'maxMockExamsPerDay', 'MaxMockExamsPerDay', 'maxDailyQuota', 'MaxDailyQuota') ?? 0
          const usedCount =
            readNumberField(item, 'usedMockExamsToday', 'UsedMockExamsToday', 'usedCount', 'UsedCount') ?? 0
          const remainingCount =
            readNumberField(
              item,
              'remainingMockExamsToday',
              'RemainingMockExamsToday',
              'remainingCount',
              'RemainingCount',
            ) ?? Math.max(0, maxDailyQuota - usedCount)
          return {
            courseId,
            usedCount,
            remainingCount,
            maxDailyQuota,
            canStartExam: remainingCount > 0,
          }
        })
        .filter((quota): quota is MockExamQuota => quota !== null)
    : []

  return { officialExamTickets, courseQuotas }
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
  return (
    covering.find((item) => item.isActive) ??
    covering[0] ??
    semesters.find((item) => item.isActive) ??
    semesters[0] ??
    null
  )
}

function formatSemesterEyebrow(semesterLabel?: string | null) {
  const trimmed = semesterLabel?.trim() ?? ''
  if (!trimmed) return 'Tổng quan học tập'
  return /^học kỳ(?:\s|$)/i.test(trimmed) ? trimmed : `Học kỳ ${trimmed}`
}

function formatRoomLabel(roomLab?: string | null) {
  const trimmed = roomLab?.trim() ?? ''
  if (!trimmed) return 'Chưa xếp phòng'
  return /^phòng(?:\s|$)/i.test(trimmed) ? trimmed : `Phòng ${trimmed}`
}

function getActivityBadgeClass(type: RecentActivity['type']) {
  if (type === 'mock') return 'border border-[#b8d6ec] bg-[#E7F3FB] text-[#1C4D8D]'
  if (type === 'guided') return 'border border-[#d9ccf6] bg-[#f3eefe] text-[#6d4cc4]'
  return 'border border-[#b7e4cf] bg-[#e8f8f3] text-[#14765e]'
}

export function StudentDashboardPage() {
  const { user } = useAuth()
  const [now, setNow] = useState(() => new Date())
  const [shiftPage, setShiftPage] = useState(1)
  const [courses, setCourses] = useState<CourseSummary[]>([])
  const [history, setHistory] = useState<PracticeHistoryItem[]>([])
  const [mockHistory, setMockHistory] = useState<MockExamHistoryItem[]>([])
  const [officialTickets, setOfficialTickets] = useState<DashboardOfficialTicket[]>([])
  const [quotas, setQuotas] = useState<MockExamQuota[]>([])
  const [shifts, setShifts] = useState<InClassShift[] | null>(null)
  const [classCount, setClassCount] = useState(0)
  const [activeSemesterLabel, setActiveSemesterLabel] = useState('')
  const [loadError, setLoadError] = useState('')
  const [classesLoadFailed, setClassesLoadFailed] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const dashboardEpochRef = useRef(0)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const loadDashboard = useCallback(async () => {
    const epoch = ++dashboardEpochRef.current
    setIsLoading(true)
    setLoadError('')
    setClassesLoadFailed(false)

    const [
      coursesResult,
      classesResult,
      historyResult,
      mockHistoryResult,
      dashboardResult,
      shiftsResult,
      semestersResult,
    ] = await Promise.allSettled([
      studentOverviewService.getCourses(),
      classService.listMyClasses(),
      studentOverviewService.getPracticeHistory(),
      mockExamService.getHistory({ pageIndex: 1, pageSize: 10 }),
      apiClient.get<unknown>('/student/dashboard'),
      inClassShiftService.listStudentShifts(),
      classService.listSemesters(),
    ])

    if (dashboardEpochRef.current !== epoch) return

    const enrolledIds = new Set(
      classesResult.status === 'fulfilled'
        ? classesResult.value.map((item) => item.courseId).filter(Boolean)
        : [],
    )
    const nextCourses =
      coursesResult.status === 'fulfilled'
        ? coursesResult.value.filter((course) => enrolledIds.has(course.id))
        : []
    const nextHistory = historyResult.status === 'fulfilled' ? historyResult.value : []
    const nextMockHistory =
      mockHistoryResult.status === 'fulfilled' ? mockHistoryResult.value.items : []
    const dashboardOverview =
      dashboardResult.status === 'fulfilled'
        ? extractDashboardOverview(dashboardResult.value.data)
        : { officialExamTickets: [], courseQuotas: [] }
    const currentSemester =
      semestersResult.status === 'fulfilled'
        ? pickCurrentSemester(semestersResult.value)
        : null

    setClassCount(classesResult.status === 'fulfilled' ? classesResult.value.length : 0)
    setClassesLoadFailed(classesResult.status === 'rejected')
    setCourses(nextCourses)
    setHistory(nextHistory)
    setMockHistory(nextMockHistory)
    setOfficialTickets(dashboardOverview.officialExamTickets)
    setQuotas(dashboardOverview.courseQuotas)
    setActiveSemesterLabel(currentSemester ? currentSemester.name || currentSemester.code : '')
    setShifts(shiftsResult.status === 'fulfilled' ? shiftsResult.value : null)

    if (coursesResult.status === 'rejected' && historyResult.status === 'rejected') {
      const message = userMessage(
        coursesResult.reason,
        'Không tải được dữ liệu tổng quan. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (coursesResult.status === 'rejected') {
      const message = userMessage(
        coursesResult.reason,
        'Không tải được dữ liệu tổng quan. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (classesResult.status === 'rejected') {
      const message = userMessage(
        classesResult.reason,
        'Không tải được danh sách lớp học. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (dashboardResult.status === 'rejected') {
      const message = userMessage(
        dashboardResult.reason,
        'Không tải được lịch thi chính thức và hạn ngạch thi thử. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (historyResult.status === 'rejected') {
      const message = userMessage(
        historyResult.reason,
        'Không tải được lịch sử luyện tập. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (mockHistoryResult.status === 'rejected') {
      const message = userMessage(
        mockHistoryResult.reason,
        'Không tải được lịch sử thi thử. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (shiftsResult.status === 'rejected') {
      const message = userMessage(
        shiftsResult.reason,
        'Không tải được danh sách ca kiểm tra trên lớp. Vui lòng thử lại.',
      )
      setLoadError(message)
    } else if (semestersResult.status === 'rejected') {
      const message = userMessage(
        semestersResult.reason,
        'Không tải được thông tin học kỳ hiện tại. Vui lòng thử lại.',
      )
      setLoadError(message)
    }

    setIsLoading(false)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => void loadDashboard(), 0)
    return () => {
      window.clearTimeout(timer)
      dashboardEpochRef.current += 1
    }
  }, [loadDashboard])

  const overviewStats = useMemo(
    () => buildOverviewStats(courses, history, quotas, classCount, now),
    [courses, history, quotas, classCount, now],
  )
  const recentActivities = useMemo(
    () => buildRecentActivities(history, now, mockHistory, shifts ?? []),
    [history, now, mockHistory, shifts],
  )
  const displayedActivities = recentActivities.filter((activity) =>
    activity.type === 'in-class' ||
    (activity.destination &&
      !activity.destination.startsWith('/mock-exam/session?') &&
      !activity.destination.startsWith('/practice/session?')),
  ).slice(0, 3)
  const upcomingShifts = [
    ...(shifts ?? [])
      .filter((shift) => !hasSubmittedShift(shift) && (shift.status === 'ACTIVE' || shift.status === 'SCHEDULED'))
      .map((shift) => ({
        id: `class-${shift.id}`,
        kind: 'Kiểm tra trên lớp',
        title: shift.title,
        place: shift.className,
        startTime: shift.startTime,
        active: shift.status === 'ACTIVE',
        destination: `/classes/${encodeURIComponent(shift.classId)}`,
        action: 'Vào lớp',
      })),
    ...officialTickets
      .filter((ticket) => {
        const status = ticket.status.trim().toUpperCase()
        const shiftStatus = (ticket.shiftStatus ?? '').trim().toLowerCase()
        if (shiftStatus === 'completed' || shiftStatus === 'closed' || shiftStatus === 'cancelled') {
          return false
        }
        if (ticket.submittedAt || ticket.isGradesPublished || ticket.isSuspended) {
          return false
        }
        const end = Date.parse(ticket.endTime ?? '')
        return (status === 'SCHEDULED' || status === 'IN_PROGRESS') &&
          (!Number.isFinite(end) || end > now.getTime())
      })
      .map((ticket) => {
        const shiftStatus = (ticket.shiftStatus ?? '').trim().toLowerCase()
        const isLive = shiftStatus
          ? shiftStatus === 'in_progress' || ticket.status.trim().toUpperCase() === 'IN_PROGRESS'
          : ticket.status.trim().toUpperCase() === 'IN_PROGRESS' ||
            Date.parse(ticket.startTime) <= now.getTime()
        return {
          id: `official-${ticket.ticketId}`,
          kind: 'Thi chính thức',
          title: ticket.shiftName || ticket.courseName || ticket.courseCode,
          place: `${formatRoomLabel(ticket.roomLab)} · Ghế #${String(ticket.seatNumber).padStart(2, '0')}`,
          startTime: ticket.startTime,
          active: isLive,
          destination: '/exam',
          action: 'Xem lịch thi',
        }
      }),
  ].sort((left, right) => Number(right.active) - Number(left.active) ||
    (Date.parse(left.startTime) || 0) - (Date.parse(right.startTime) || 0))
  const shiftPageCount = Math.max(1, Math.ceil(upcomingShifts.length / 2))
  const currentShiftPage = Math.min(shiftPage, shiftPageCount)
  const visibleShifts = upcomingShifts.slice((currentShiftPage - 1) * 2, currentShiftPage * 2)
  const resumeActivities = recentActivities.filter((activity) =>
    (activity.type === 'mock' && activity.destination.startsWith('/mock-exam/session?')) ||
    ((activity.type === 'practice' || activity.type === 'guided') &&
      activity.destination.startsWith('/practice/session?')),
  ).slice(0, 2)
  const publishedSuspendedTickets = officialTickets.filter(
    (ticket) =>
      Boolean(ticket.isSuspended) &&
      (Boolean(ticket.isGradesPublished) || ticket.status.trim().toUpperCase() === 'PUBLISHED'),
  )
  const storedMockSessions = resumeActivities.length > 0 ? listMockExamSessions() : []
  const studentName = user?.fullName ?? 'Sinh viên'

  return (
    <div className={ds.page}>
      <PageBanner
        icon={Award}
        eyebrow={formatSemesterEyebrow(activeSemesterLabel)}
        title={
          <>
            {getGreeting(now.getHours())},{' '}
            <span className="text-[#BDE8F5]">{studentName}</span>
          </>
        }
        description="Quản lý lớp học phần tại đây. Luyện tập và thi thử chỉ mở các môn của lớp bạn đã tham gia."
        extras={
          <>
            <BannerFact icon={Mic2}>Luyện tập theo tiêu chí</BannerFact>
            <BannerFact icon={Gauge} tone="green">
              Thi thử không tính điểm
            </BannerFact>
            <BannerFact icon={CalendarDays} tone="violet">
              Theo dõi lịch thi chính thức
            </BannerFact>
          </>
        }
        scene={
          <Suspense
            fallback={
              <div className="flex size-full items-center justify-center" aria-hidden="true">
                <div className="size-28 animate-pulse rounded-full border border-[#7cdff4]/40 bg-[#dffaff]/30 motion-reduce:animate-none" />
              </div>
            }
          >
            <StudentOverviewThreeScene />
          </Suspense>
        }
      />

      {loadError && !isLoading && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
        >
          <span className="inline-flex min-w-0 flex-1 items-center gap-2 font-medium">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </span>
          <button
            type="button"
            onClick={() => void loadDashboard()}
            className={cn(ds.outlineButton, 'h-8 min-h-8 shrink-0 px-3 text-xs')}
          >
            <RefreshCw className="size-3.5" aria-hidden="true" />
            Thử lại
          </button>
        </div>
      )}

      {publishedSuspendedTickets.length > 0 && !isLoading && (
        <section
          aria-label="Thông báo đình chỉ thi chính thức"
          className="space-y-2 rounded-2xl border border-[#f0c5c9] bg-[#fff5f6] px-4 py-3 text-sm text-[#a43c47]"
        >
          {publishedSuspendedTickets.map((ticket) => (
            <div
              key={ticket.ticketId}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                <span className={ds.dangerChip}>Đình chỉ thi</span>
                <strong className="text-[#0F2854]">
                  {ticket.courseCode || ticket.courseName}
                  {ticket.shiftName ? ` · ${ticket.shiftName}` : ''}
                </strong>
                <span className="text-xs font-medium text-[#a43c47]">
                  {ticket.suspensionReason || 'Bài thi đã bị đình chỉ do vi phạm quy chế thi (0.00đ).'}
                </span>
              </div>
              <Link
                to={`/history?id=${encodeURIComponent(ticket.ticketId)}`}
                className={cn(ds.outlineButton, 'h-8 min-h-8 shrink-0 px-3 text-xs')}
              >
                Xem chi tiết
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          ))}
        </section>
      )}

      <section aria-label="Tóm tắt học tập" className="relative z-10 grid gap-3 md:grid-cols-3">
        {(isLoading
          ? buildOverviewStats([], [], [], 0, now).map((stat) => ({
              ...stat,
              value: '…',
              helper: 'Đang đồng bộ dữ liệu...',
            }))
          : overviewStats
        ).map(({ label, value, suffix, helper, icon: Icon, iconClassName, cardClassName, trend }) => (
          <article
            key={label}
            className={cn('flex items-center gap-4 rounded-2xl border px-4 py-4', cardClassName)}
          >
            <span className={cn('flex size-12 shrink-0 items-center justify-center rounded-2xl', iconClassName)}>
              <Icon className="size-5" />
            </span>
            <div className="min-w-0">
              <p className="text-[11px] leading-snug font-bold tracking-[0.04em] text-[#1E3A5F] uppercase">{label}</p>
              <div className="mt-0.5 flex items-baseline gap-1.5">
                <strong className="text-[1.65rem] leading-none font-black tracking-[-0.04em] text-[#0F2854]">{value}</strong>
                {suffix && <span className="text-xs font-bold text-[#1C4D8D]">{suffix}</span>}
              </div>
              <p className="mt-1 flex items-start gap-1 text-xs leading-snug font-semibold text-[#1E3A5F]">
                {trend ? <TrendingUp className="mt-0.5 size-3.5 shrink-0 text-[#14765e]" /> : <CheckCircle2 className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" />}
                <span className={cn('min-w-0 break-words', trend && 'text-[#14765e]')}>{helper}</span>
              </p>
            </div>
          </article>
        ))}
      </section>

      <div className='grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'>
        <section className={cn(ds.section, 'flex flex-col')}>
          <SectionHeader
            icon={CalendarDays}
            title="Lịch kiểm tra và thi sắp tới"
            hint="Ca kiểm tra trên lớp và lịch thi chính thức đã được xếp"
            className="flex flex-wrap items-center justify-between gap-2"
          />
          <div className={cn(ds.sectionBody, 'flex flex-1 flex-col', upcomingShifts.length > 0 && 'pt-1 pb-3 sm:pb-3')}>
            {upcomingShifts.length ? (
              <div className="flex min-h-[180px] flex-1 flex-col gap-3">
                <ul className="grid flex-1 grid-rows-2">
                  {visibleShifts.map((shift) => (
                    <li key={shift.id} className="grid grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-3 gap-y-2 border-b border-[#9EB7D2] bg-white px-1.5 py-1.5 sm:px-2 relative transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                      <span className="grid size-10 place-items-center rounded-lg bg-[#E7F3FB] text-[#1C4D8D]">
                        <CalendarDays className="size-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p title={shift.title} className="break-words text-base font-bold leading-snug text-[#0F2854]">{shift.title}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className={cn(
                            'inline-flex items-center gap-1 shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-bold',
                            shift.active
                              ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                              : 'border-[#f3e0bf] bg-[#fff6e8] text-[#9a530d]',
                          )}>
                            <TimerReset className="size-3 shrink-0" aria-hidden="true" />
                            {shift.active ? 'Đang diễn ra' : 'Sắp diễn ra'}
                          </span>
                          <span className={ds.mutedChip}>{shift.kind}</span>
                          {shift.place && <span className="inline-flex items-center gap-1 text-sm font-medium text-[#1E3A5F]">
                            {shift.kind === 'Thi chính thức' ? <MapPin className="size-3.5 shrink-0" aria-hidden="true" /> : <UsersRound className="size-3.5 shrink-0" aria-hidden="true" />}
                            {shift.place}
                          </span>}
                          <span className="inline-flex items-center gap-1 text-sm font-medium text-[#1E3A5F]">
                            <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                            <time dateTime={shift.startTime}>{new Date(shift.startTime).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })}</time>
                          </span>
                        </div>
                      </div>
                      <Link
                        to={shift.destination}
                        className={cn(ds.outlineButton, 'h-8 min-h-8 col-start-2 w-fit px-2.5 text-xs sm:col-start-3')}
                      >
                        {shift.action}
                        <ArrowRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
                <CompactPagination
                  label="Phân trang lịch kiểm tra và thi"
                  page={currentShiftPage}
                  pageCount={shiftPageCount}
                  onPageChange={setShiftPage}
                />
              </div>
            ) : isLoading ? (
              <p role="status" className="text-sm text-[#1E3A5F]">Đang tải lịch kiểm tra và thi…</p>
            ) : (
              <EmptyState compact className="min-h-[202px] w-full flex-1 justify-center" icon={CalendarDays} title={shifts ? 'Chưa có lịch kiểm tra hoặc thi sắp tới' : 'Không tải được lịch kiểm tra'}
                description={shifts ? 'Lịch kiểm tra và thi chính thức sẽ hiển thị khi bạn được xếp ca.' : 'Tải lại trang để thử lấy lịch ca kiểm tra.'}
              />
            )}
          </div>
        </section>
        <section className={cn(ds.section, 'flex flex-col')}>
          <SectionHeader icon={Mic2} title="Tiếp tục học" hint="Mở lại phiên đang dở" className="flex flex-wrap items-center justify-between gap-2" />
          <div className={cn(ds.sectionBody, 'flex flex-1 flex-col', resumeActivities.length > 0 && 'pt-1 pb-3 sm:pb-3')}>
            {resumeActivities.length > 0 ? (
              <div className="flex flex-1 flex-col">
                <div className="grid min-h-[180px] flex-1 grid-rows-2">
                {resumeActivities.map((resumeActivity) => {
                  const storedSession = storedMockSessions.find((item) => `mock-${item.sessionId}` === resumeActivity.id)
                  const resumeRemainingSeconds = storedSession
                    ? storedSession.pausedRemainingSeconds ?? secondsUntilExpiry(storedSession.expiresAt)
                    : null

                  return (
                    <div key={resumeActivity.id} className="relative grid grid-cols-[auto_minmax(0,1fr)] content-center items-center gap-x-3 gap-y-2 border-b border-[#9EB7D2] bg-white px-1.5 py-1.5 transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:px-2">
                      <span className="grid size-10 place-items-center rounded-lg bg-[#E7F3FB] text-[#1C4D8D]">
                        <TimerReset className="size-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p title={resumeActivity.title} className="truncate text-base font-bold leading-snug text-[#0F2854]">{resumeActivity.title}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span className={cn('inline-flex items-center rounded-full border border-current/25 px-2.5 py-1 text-xs font-bold', getActivityBadgeClass(resumeActivity.type))}>
                            {resumeActivity.typeLabel}
                          </span>
                          <span className="text-sm font-medium tabular-nums text-[#1E3A5F]">
                            {resumeActivity.progressLabel}
                          </span>
                          {resumeRemainingSeconds !== null && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#f0d09d] bg-[#fff7e8] px-2.5 py-0.5 text-xs font-bold tabular-nums text-[#855209]">
                              <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                              Còn {formatRemainingTime(resumeRemainingSeconds)}
                            </span>
                          )}
                        </div>
                      </div>
                      <Link to={resumeActivity.destination} className={cn(ds.outlineButton, 'col-start-2 h-8 min-h-8 w-fit px-2.5 text-xs sm:col-start-3')}>
                        Tiếp tục <ArrowRight className="size-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  )
                })}
                </div>
                <div className="mt-3 flex h-8 shrink-0 items-center justify-end">
                  <Link
                    to={resumeActivities.some((a) => a.type === 'mock') ? '/mock-exam' : '/practice'}
                    className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB] hover:underline focus-visible:outline-2 focus-visible:outline-[#1C4D8D]"
                  >
                    {resumeActivities.some((a) => a.type === 'mock')
                      ? 'Đến trang thi thử'
                      : 'Đến trang luyện tập'}{' '}
                    <ArrowRight className="size-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            ) : isLoading ? (
              <p role="status" className="text-sm text-[#1E3A5F]">Đang tải phiên học…</p>
            ) : (
              <EmptyState
                compact
                className="min-h-[202px] w-full flex-1 justify-center"
                icon={Mic2}
                title={
                  classesLoadFailed
                    ? 'Không tải được danh sách lớp'
                    : classCount === 0
                      ? 'Chưa tham gia lớp'
                      : 'Chưa có phiên đang dở'
                }
                description={
                  classesLoadFailed
                    ? undefined
                    : classCount === 0
                      ? 'Tham gia lớp để luyện tập hoặc thi thử.'
                      : 'Bắt đầu luyện tập hoặc thi thử.'
                }
                action={
                  classesLoadFailed ? undefined : classCount === 0 ? (
                    <Link to="/classes" className={ds.primaryButton}>Tìm lớp</Link>
                  ) : (
                    <>
                      <Link to="/practice" className={ds.primaryButton}><Mic2 className="size-4" aria-hidden="true" /> Luyện tập</Link>
                      <Link to="/mock-exam" className={ds.primaryButton}><FileCheck2 className="size-4" aria-hidden="true" /> Thi thử</Link>
                    </>
                  )
                }
              />
            )}
          </div>
        </section>
      </div>

      <section className={cn(ds.section, 'overflow-hidden')}>
        <div
          className={cn(
            ds.sectionHeader,
            'flex flex-col justify-between gap-2 sm:flex-row sm:items-center',
          )}
        >
          <div className={ds.sectionHeading}>
            <div className={ds.sectionTitleRow}>
              <span className={ds.sectionIconWrap}>
                <History className={ds.sectionIcon} />
              </span>
              <h2 className={ds.sectionTitle}>Bài đã làm gần đây</h2>
              <span className={ds.sectionBadge}>
                {isLoading ? '…' : `${displayedActivities.length} bài`}
              </span>
            </div>
            <p className={ds.sectionHint}>Luyện tập, thi thử và ca kiểm tra</p>
          </div>

        </div>

        <div className={displayedActivities.length ? "px-4 pt-1 pb-5 sm:px-5" : ds.sectionBody}>
          {!isLoading && displayedActivities.length === 0 && (
            <EmptyState
              compact
              className="w-full justify-center"
              icon={History}
              title="Chưa có bài đã làm"
              description="Các phiên luyện tập, thi thử và ca kiểm tra đã nộp sẽ xuất hiện tại đây."
            />
          )}

          {displayedActivities.map((activity) => (
            <article
              key={activity.id}
              className="group relative grid grid-cols-2 gap-y-3 gap-x-4 border-b border-[#9EB7D2] py-3.5 transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] md:grid-cols-[minmax(0,1fr)_110px_145px_auto] md:items-center lg:grid-cols-[fit-content(560px)_110px_minmax(145px,1fr)_auto]"
            >
              <div className="col-span-2 flex min-w-0 items-center gap-3.5 md:col-span-1">
                <span
                  className={cn(
                    'inline-flex h-9 min-w-[74px] shrink-0 items-center justify-center rounded-xl px-2.5 text-xs font-black tracking-[0.02em]',
                    courseCodeTone(activity.courseCode),
                  )}
                >
                  {activity.courseCode || 'MÔN'}
                </span>

                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={cn(
                        'rounded-md px-2 py-0.5 text-xs font-bold',
                        getActivityBadgeClass(activity.type),
                      )}
                    >
                      {activity.typeLabel}
                    </span>
                    <span className="text-xs font-medium text-[#1E3A5F]">
                      {activity.completedLabel}
                    </span>
                  </div>
                  <h3 className="mt-1 truncate text-sm font-bold text-[#0F2854]">
                    {activity.title}
                  </h3>
                  {activity.courseName && activity.courseName !== activity.title && (
                    <p className="mt-1 max-w-[28rem] truncate text-xs font-medium text-[#1E3A5F]">
                      {activity.courseName}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center pl-[88px] text-xs md:border-l md:border-[#CBD8E6] md:pl-3">
                <strong className="inline-flex items-center gap-1.5 text-sm font-extrabold whitespace-nowrap text-[#0F2854]">
                  <FileCheck2 className="size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                  {activity.progressLabel}
                </strong>
              </div>
              <div className="flex items-center text-xs md:justify-end md:pr-3">
                <span
                  className={cn(
                    'inline-flex min-h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-extrabold whitespace-nowrap',
                    activity.resultLabel === 'Kết thúc sớm'
                      ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                      : activity.resultLabel === 'Chưa có điểm' ||
                          activity.resultLabel === 'Đã bỏ' ||
                          activity.resultLabel === 'Hết giờ'
                        ? 'border-[#f0d09d] bg-[#fff7e8] text-[#855209]'
                        : 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
                  )}
                >
                  {activity.resultLabel === 'Kết thúc sớm' ||
                  activity.resultLabel === 'Chưa có điểm' ||
                  activity.resultLabel === 'Đã bỏ' ||
                  activity.resultLabel === 'Hết giờ'
                    ? <Clock3 className="size-3.5 shrink-0" aria-hidden="true" />
                    : <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />}
                  {activity.resultLabel}
                </span>
              </div>

              <div className="col-span-2 flex items-center justify-end gap-3 pl-[88px] md:col-span-1 md:pl-0">
                {activity.destination &&
                  (activity.score !== null ||
                    activity.type === 'in-class' ||
                    activity.resultLabel === 'Đã tổng kết' ||
                    activity.resultLabel === 'Kết thúc sớm') && (
                <Link
                  to={activity.destination}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#1C4D8D] px-3.5 text-xs font-bold text-white shadow-2xs transition duration-200 hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
                  aria-label={activity.destination.startsWith('/mock-exam/session?') ? `Tiếp tục thi thử môn ${activity.title}` : `Xem chi tiết cho ${activity.title}`}
                >
                  <FileCheck2 className="size-3.5" />
                  {activity.resultLabel === 'Đã tổng kết'
                    ? 'Xem tổng kết'
                    : activity.resultLabel === 'Kết thúc sớm'
                      ? 'Xem chi tiết'
                      : 'Xem kết quả'}
                </Link>
                )}
              </div>
            </article>
          ))}
        </div>

      </section>


    </div>
  )
}

export { StudentDashboardPage as StudentOverviewPage }
