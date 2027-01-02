import { usePageLoadFailure } from '@/components/common/usePageRefresh'
import { formatViDateTime } from '@/lib/formatViDateTime'
import { ErrorState } from '@/components/common/ErrorState'
import { coloredCardTones, selectedCardBackgrounds } from '@/design/coloredCardTones'
import { MicrophoneCheckPanel } from '@/components/common/MicrophoneCheckPanel'
import { useMicrophoneCheck } from '@/hooks/useMicrophoneCheck'
import { expandPracticeQuestions, practiceSteps } from '@/lib/practiceEnglish'
import { courseQuestionTypeService } from '@/services/courseQuestionType.service'
import type { CourseQuestionTypeDto } from '@/types/mf04V3.types'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  ArrowRight,
  AudioLines,
  Award,
  ChartNoAxesCombined,
  Check,
  Clock3,
  FileCheck2,
  Eye,
  History,
  Info,
  Lightbulb,
  LoaderCircle,
  LockKeyhole,
  Mic2,
  Minus,
  Plus,
  Radio,
  Settings2,
  ShieldCheck,
  Volume2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { normalizeExamInputMode } from '@/lib/examInputMode'
import { userMessage } from '@/lib/userMessage'
import { CompactPagination } from '@/components/common/CompactPagination'
import { DialogFooter, FormDialog } from '@/design/overlays'
import { ds } from '@/design/system'
import { useAuth } from '@/hooks/useAuth'
import { courseService } from '@/services/course.service'
import { practiceService } from '@/services/practice.service'
import {
  getTtsVoiceForCourse,
  isEnglishCourse,
  isSpeechPlaybackCancellation,
  playNaturalSpeech,
  stopSpeechPlayback,
} from '@/services/speech.service'
import { savePracticeRuntime } from '@/utils/practiceSessionStorage'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { LoadingState } from '@/components/common/LoadingState'
import { EmptyState } from '@/components/common/EmptyState'
import { toast } from '@/components/common/toastStore'
import { PracticeSessionScorecard } from '@/components/practice/PracticeSessionScorecard'
import { BannerFact, PageBanner } from '@/design/ui'
import type {
  CourseDto,
  ExamInputMode,
  PracticeDifficulty,
  PracticeHistoryItem,
  PracticeMode,
  PracticeSessionConfig,
  PracticeSessionDetail,
} from '@/types/practice.types'



const PracticeHeroThreeScene = lazy(() =>
  import('./PracticeHeroThreeScene').then((module) => ({
    default: module.PracticeHeroThreeScene,
  })),
)

const DEFAULT_FULL_SESSION_MIN_QUESTIONS = 3
const DEFAULT_FULL_SESSION_MAX_QUESTIONS = 10

function clampMixedQuestionBounds(rawMin?: number | null, rawMax?: number | null) {
  const minCandidate =
    typeof rawMin === 'number' && Number.isFinite(rawMin)
      ? Math.round(rawMin)
      : DEFAULT_FULL_SESSION_MIN_QUESTIONS
  const maxCandidate =
    typeof rawMax === 'number' && Number.isFinite(rawMax)
      ? Math.round(rawMax)
      : DEFAULT_FULL_SESSION_MAX_QUESTIONS
  const min = Math.min(50, Math.max(3, minCandidate))
  const max = Math.min(50, Math.max(min, maxCandidate))
  return { min, max }
}

const COURSE_CODE_TONES = [
  'border border-[#7CB0E0] bg-[#4988C4]/16 text-[#1C4D8D]',
  'border border-[#14765e]/30 bg-[#e8f8f3] text-[#14765e]',
  'border border-[#9a530d]/30 bg-[#fff4e8] text-[#9a530d]',
  'border border-[#1C4D8D]/30 bg-[#f3eefe] text-[#1C4D8D]',
  'border border-[#0e7490]/30 bg-[#e7f6fb] text-[#0e7490]',
  'border border-[#b8344b]/30 bg-[#fdecef] text-[#b8344b]',
  'border border-[#3d7a2a]/30 bg-[#eef8e8] text-[#3d7a2a]',
]

function courseCodeTone(code?: string) {
  if (!code) return COURSE_CODE_TONES[0]
  const hash = Array.from(code).reduce((sum, char) => sum + char.charCodeAt(0), 0)
  return COURSE_CODE_TONES[hash % COURSE_CODE_TONES.length]
}

const DIFFICULTY_OPTIONS: Array<{
  value: PracticeDifficulty
  label: string
  helper: string
  selectedClassName: string
  badgeClassName: string
}> = [
  {
    value: 'easy',
    selectedClassName: cn(coloredCardTones.green, selectedCardBackgrounds.green),
    badgeClassName: 'bg-[#16836a] text-white',
    label: 'Dễ',
    helper: 'Củng cố nền tảng',
  },
  {
    value: 'medium',
    selectedClassName: cn(coloredCardTones.amber, selectedCardBackgrounds.amber),
    badgeClassName: 'bg-[#9a530d] text-white',
    label: 'Trung bình',
    helper: 'Vận dụng kiến thức',
  },
  {
    value: 'hard',
    selectedClassName: cn(coloredCardTones.rose, selectedCardBackgrounds.rose),
    badgeClassName: 'bg-[#c2415b] text-white',
    label: 'Khó',
    helper: 'Phân tích chuyên sâu',
  },
]


function formatPracticeDate(value: string) {
  return formatViDateTime(new Date(value), {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Ho_Chi_Minh',
  })
}

function isGuardTerminatedLiveReason(
  reason?: PracticeHistoryItem['liveTerminationReason'],
) {
  return reason === 'off_topic_terminated' || reason === 'prompt_injection_terminated'
}

function isGuardTerminatedLiveSession(item: PracticeHistoryItem) {
  return (
    item.practiceMode === 'live_voice' &&
    item.status === 'completed' &&
    item.averageScore === null &&
    isGuardTerminatedLiveReason(item.liveTerminationReason)
  )
}

function isCompletedLiveSummary(item: PracticeHistoryItem) {
  return (
    item.practiceMode === 'live_voice' &&
    item.status === 'completed' &&
    item.averageScore === null &&
    !isGuardTerminatedLiveReason(item.liveTerminationReason)
  )
}

function isCompletedWithoutAnswers(item: PracticeHistoryItem) {
  return (
    !isCompletedLiveSummary(item) &&
    !isGuardTerminatedLiveSession(item) &&
    item.status === 'completed' &&
    item.answeredQuestions === 0 &&
    item.averageScore === null
  )
}

function formatLiveDurationLabel(seconds?: number | null) {
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0) {
    const mins = Math.floor(seconds / 60)
    const secs = Math.floor(seconds % 60)
    return `${mins}p ${String(secs).padStart(2, '0')}s`
  }
  return 'Trò chuyện theo môn'
}

function getPracticeModeLabel(mode: PracticeHistoryItem['practiceMode']) {
  if (mode === 'live_voice') return 'Trợ giảng AI Live'
  return mode === 'per_question' ? 'Luyện từng câu' : 'Luyện trọn gói'
}

const practiceSettingsClass = cn(
  'flex flex-col justify-center gap-3 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3 py-2.5 sm:min-h-[120px]',
  ds.panelShadow,
)

export function PracticePage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const userId = user?.id ?? ''
  const [courses, setCourses] = useState<CourseDto[]>([])
  const [practiceHistory, setPracticeHistory] = useState<PracticeHistoryItem[]>([])
  const [selectedCourseId, setSelectedCourseId] = useState('')
  const [feedbackMode, setFeedbackMode] = useState<Exclude<PracticeMode, 'LIVE_VOICE'>>('PER_QUESTION')
  const [selectedDifficulties, setSelectedDifficulties] = useState<PracticeDifficulty[]>(['medium'])
  const [minMixedQuestions, setMinMixedQuestions] = useState(DEFAULT_FULL_SESSION_MIN_QUESTIONS)
  const [maxMixedQuestions, setMaxMixedQuestions] = useState(DEFAULT_FULL_SESSION_MAX_QUESTIONS)
  const [runtimeExamInputMode, setRuntimeExamInputMode] = useState<ExamInputMode | null>(null)
  const [questionCount, setQuestionCount] = useState(5)
  const [questionCountInput, setQuestionCountInput] = useState('5')
  const [coursesLoadFailed, setCoursesLoadFailed] = useState(false)
  const [historyLoadFailed, setHistoryLoadFailed] = useState(false)
  const loadEpochRef = useRef(0)
  const startingRef = useRef(false)
  const microphoneCheck = useMicrophoneCheck()
  const { deviceState: microphoneState, deviceNames: microphoneName } = microphoneCheck
  const setupSectionRef = useRef<HTMLElement>(null)
  const historyColumnRef = useRef<HTMLElement>(null)

  useEffect(() => {
    // Freeze the history column while the microphone temporarily adds its meter.
    if (microphoneState === 'checking' || microphoneState === 'testing') return
    const section = setupSectionRef.current
    const column = historyColumnRef.current
    if (!section || !column) return
    let rafId: number | null = null
    const syncHeight = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        column.style.setProperty('--practice-column-height', `${section.getBoundingClientRect().height}px`)
      })
    }
    syncHeight()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncHeight) : null
    observer?.observe(section)
    window.addEventListener('resize', syncHeight)
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId)
      observer?.disconnect()
      window.removeEventListener('resize', syncHeight)
    }
  }, [microphoneState])

  const [isVoicePreviewPlaying, setIsVoicePreviewPlaying] = useState(false)
  const [voicePreviewMessage, setVoicePreviewMessage] = useState('')
  const speechRequestRef = useRef(0)
  const [showAllHistoryModal, setShowAllHistoryModal] = useState(false)
  const [historyPage, setHistoryPage] = useState(1)
  const [selectedScorecardId, setSelectedScorecardId] = useState<string | null>(null)
  const [scorecardMap, setScorecardMap] = useState<Record<string, PracticeSessionDetail>>({})
  const [isLoadingScorecard, setIsLoadingScorecard] = useState(false)
  const [scorecardError, setScorecardError] = useState('')
  const [isLoadingData, setIsLoadingData] = useState(true)
  const [isStarting, setIsStarting] = useState(false)
  const recentPracticeHistory = practiceHistory.slice(0, 6)
  const historyPageSize = 5
  const historyPageCount = Math.max(1, Math.ceil(practiceHistory.length / historyPageSize))
  const currentHistoryPage = Math.min(historyPage, historyPageCount)
  const historyStart = (currentHistoryPage - 1) * historyPageSize
  const visiblePracticeHistory = practiceHistory.slice(historyStart, historyStart + historyPageSize)
  const completedRecentSessions = recentPracticeHistory.filter((item) => item.status === 'completed')
  const scoredRecentSessions = completedRecentSessions.filter((item) => item.averageScore !== null)
  const recentAverageScore = scoredRecentSessions.length > 0
    ? scoredRecentSessions.reduce((sum, item) => sum + (item.averageScore ?? 0), 0) / scoredRecentSessions.length
    : null
  const recentAnsweredQuestions = recentPracticeHistory.reduce((sum, item) => sum + item.answeredQuestions, 0)

  const selectedCourse = useMemo(
    () => courses.find((course) => course.id === selectedCourseId) ?? null,
    [courses, selectedCourseId],
  )
  const englishCourseId = selectedCourse && isEnglishCourse(selectedCourse.code, selectedCourse.name, selectedCourse.academicProgramCode)
    ? selectedCourse.id : null
  const [types, setTypes] = useState<CourseQuestionTypeDto[]>([])
  const [typeIds, setTypeIds] = useState<string[]>([])
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  useEffect(() => {
    if (!englishCourseId) return
    const controller = new AbortController()
    courseQuestionTypeService.list(englishCourseId, false, controller.signal).then(rows => {
      if (controller.signal.aborted) return
      setTypes(rows.filter(row => row.courseId === englishCourseId && row.isActive &&
        ['ORAL_STANDARD', 'STIMULUS_MULTI_ORAL', 'TEXT_WRITING', 'ORAL_CLOZE_READ_ALOUD'].includes(row.archetypeCode ?? '')))
      setCatalogStatus('ready')
    }).catch(() => {
      if (!controller.signal.aborted) setCatalogStatus('error')
    })
    return () => controller.abort()
  }, [englishCourseId])
  const selectedCourseExamInputMode = normalizeExamInputMode(
    runtimeExamInputMode ?? selectedCourse?.examInputMode,
  )
  const estimatedMinutes = questionCount * 3

  const openPracticeScorecard = useCallback(
    async (sessionId: string) => {
      setSelectedScorecardId(sessionId)
      setScorecardError('')
      if (scorecardMap[sessionId]) return

      setIsLoadingScorecard(true)
      try {
        const detail = await practiceService.getSession(sessionId)
        setScorecardMap((prev) => ({ ...prev, [sessionId]: practiceSteps(detail) }))
      } catch (err) {
        const message = userMessage(err, 'Không tải được chi tiết câu hỏi và nhận xét phiên luyện tập.')
        setScorecardError(message)
        toast.error(message)
      } finally {
        setIsLoadingScorecard(false)
      }
    },
    [scorecardMap],
  )

  useEffect(() => {
    const id = searchParams.get('scorecard')
    if (!id) return
    const params = new URLSearchParams(searchParams)
    params.delete('scorecard')
    const timer = window.setTimeout(() => {
      navigate({ search: params.toString() }, { replace: true })
      void openPracticeScorecard(id)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [navigate, openPracticeScorecard, searchParams])

  const loadPracticeData = useCallback(async (only?: 'courses' | 'history') => {
    if (!userId) return
    const epoch = ++loadEpochRef.current
    setIsLoadingData(true)
    if (only !== 'history') setCoursesLoadFailed(false)
    if (only !== 'courses') setHistoryLoadFailed(false)

    try {
      const [coursesResult, historyResult] = await Promise.allSettled([
        only === 'history' ? null : courseService.getEnrolledCourses(),
        only === 'courses' ? null : practiceService.getStudentHistory(userId),
      ])
      if (loadEpochRef.current !== epoch) return
      if (only !== 'courses') {
        setHistoryLoadFailed(historyResult.status === 'rejected')
        if (historyResult.status === 'fulfilled') setPracticeHistory(historyResult.value ?? [])
      }
      if (coursesResult.status === 'fulfilled' && !coursesResult.value) return

      if (coursesResult.status === 'rejected') {
        setCoursesLoadFailed(true)
        return
      }

      const availableCourses = coursesResult.value ?? []
      setCourses(availableCourses)
      const requestedCourse = searchParams.get('course')?.trim().toLowerCase()
      const requestedCourseMatch = requestedCourse
        ? availableCourses.find(
            (course) =>
              course.id.toLowerCase() === requestedCourse ||
              course.code.trim().toLowerCase() === requestedCourse,
          )
        : undefined
      setSelectedCourseId((current) =>
        availableCourses.some((course) => course.id === current)
          ? current
          : (requestedCourseMatch?.id ?? availableCourses[0]?.id ?? ''),
      )
    } finally {
      if (loadEpochRef.current === epoch) setIsLoadingData(false)
    }
  }, [searchParams, userId])

  usePageLoadFailure(!isLoadingData && (coursesLoadFailed || historyLoadFailed), () => {
    const only = coursesLoadFailed && historyLoadFailed ? undefined : coursesLoadFailed ? 'courses' : 'history'
    void loadPracticeData(only)
  })
  const historyUnavailable = historyLoadFailed && practiceHistory.length === 0

  useEffect(() => {
    const loadTimer = window.setTimeout(() => void loadPracticeData(), 0)
    return () => window.clearTimeout(loadTimer)
  }, [loadPracticeData])

  useEffect(() => {
    return () => {
      speechRequestRef.current += 1
      stopSpeechPlayback()
    }
  }, [])

  const handleVoicePreview = () => {
    if (!selectedCourse) return

    if (isVoicePreviewPlaying) {
      speechRequestRef.current += 1
      stopSpeechPlayback()
      setIsVoicePreviewPlaying(false)
      setVoicePreviewMessage('Đã dừng nghe thử giọng đọc đề.')
      return
    }

    const requestId = ++speechRequestRef.current
    const isEnglish = isEnglishCourse(selectedCourse.code, selectedCourse.name, selectedCourse.academicProgramCode)
    const previewText = `Xin chào. Phiên luyện tập ${selectedCourse.name} đã sẵn sàng. Hãy trả lời rõ ràng và tự tin.`
    setIsVoicePreviewPlaying(true)
    setVoicePreviewMessage('Đang phát thử giọng đọc đề...')

    void playNaturalSpeech(
      isEnglish
        ? `Hello. The ${selectedCourse.name} practice session is ready. Please answer clearly and confidently.`
        : previewText,
      getTtsVoiceForCourse(selectedCourse.code, selectedCourse.name, undefined, selectedCourse.academicProgramCode),
      0.94,
    )
      .then(() => {
        if (speechRequestRef.current === requestId) setVoicePreviewMessage('Đã phát xong câu chào mẫu.')
      })
      .catch((error: unknown) => {
        if (speechRequestRef.current !== requestId || isSpeechPlaybackCancellation(error)) return
        setVoicePreviewMessage(userMessage(error, 'Không thể phát giọng đọc đề. Vui lòng thử lại.'))
      })
      .finally(() => {
        if (speechRequestRef.current === requestId) setIsVoicePreviewPlaying(false)
      })
  }


  const toggleDifficulty = (difficulty: PracticeDifficulty) => {
    setSelectedDifficulties((current) => {
      if (current.includes(difficulty)) {
        return current.length === 1 ? current : current.filter((item) => item !== difficulty)
      }
      return DIFFICULTY_OPTIONS.map(({ value }) => value).filter(
        (value) => current.includes(value) || value === difficulty,
      )
    })
  }

  const questionCountRef = useRef(questionCount)
  useEffect(() => {
    questionCountRef.current = questionCount
  }, [questionCount])

  useEffect(() => {
    if (!userId) return
    const loadConfigFn = practiceService.getRuntimeConfig
    if (typeof loadConfigFn !== 'function') return

    let cancelled = false
    void loadConfigFn(selectedCourseId || undefined)
      .then((runtimeConfig) => {
        if (cancelled) return
        const bounds = clampMixedQuestionBounds(
          runtimeConfig.minMixedPracticeQuestions,
          runtimeConfig.maxMixedPracticeQuestions,
        )
        setMinMixedQuestions(bounds.min)
        setMaxMixedQuestions(bounds.max)
        setRuntimeExamInputMode(
          runtimeConfig.examInputMode
            ? normalizeExamInputMode(runtimeConfig.examInputMode)
            : null,
        )
        const clamped = Math.min(bounds.max, Math.max(bounds.min, questionCountRef.current))
        setQuestionCount(clamped)
        setQuestionCountInput(String(clamped))
      })
      .catch(() => {
        if (cancelled) return
        setMinMixedQuestions(DEFAULT_FULL_SESSION_MIN_QUESTIONS)
        setMaxMixedQuestions(DEFAULT_FULL_SESSION_MAX_QUESTIONS)
        setRuntimeExamInputMode(null)
        const clamped = Math.min(
          DEFAULT_FULL_SESSION_MAX_QUESTIONS,
          Math.max(DEFAULT_FULL_SESSION_MIN_QUESTIONS, questionCountRef.current),
        )
        setQuestionCount(clamped)
        setQuestionCountInput(String(clamped))
      })

    return () => {
      cancelled = true
    }
  }, [userId, selectedCourseId])

  const updateFullSessionQuestionCount = (nextValue: number) => {
    if (!Number.isFinite(nextValue)) return
    const clamped = Math.min(maxMixedQuestions, Math.max(minMixedQuestions, Math.round(nextValue)))
    setQuestionCount(clamped)
    setQuestionCountInput(String(clamped))
  }

  const selectFeedbackMode = (mode: Exclude<PracticeMode, 'LIVE_VOICE'>) => {
    setFeedbackMode(mode)
    if (mode === 'FULL_SESSION') {
      const clamped = Math.min(maxMixedQuestions, Math.max(minMixedQuestions, questionCountRef.current))
      setQuestionCount(clamped)
      setQuestionCountInput(String(clamped))
    }
  }

  const handleStartPractice = async () => {
    if (!selectedCourse || !user || isStarting || startingRef.current) return

    startingRef.current = true
    setIsStarting(true)
    const config: PracticeSessionConfig = {
      courseId: selectedCourse.id,
      courseName: selectedCourse.name,
      courseCode: selectedCourse.code,
      academicProgramCode: selectedCourse.academicProgramCode,
      mode: feedbackMode,
      selectedDifficulties: feedbackMode === 'PER_QUESTION' ? selectedDifficulties : [],
      questionCount: feedbackMode === 'FULL_SESSION' ? questionCount : null,
      microphoneName,
    }

    try {
      const session = await practiceService.startSession({
        courseId: selectedCourse.id,
        ...(englishCourseId && typeIds.length ? { questionTypeIds: typeIds } : {}),
        studentId: user.id,
        difficulty: feedbackMode === 'FULL_SESSION' ? 'progressive' : null,
        difficulties: feedbackMode === 'PER_QUESTION' ? selectedDifficulties : null,
        ...(feedbackMode === 'FULL_SESSION' ? { questionCount } : {}),
        isFullSession: feedbackMode === 'FULL_SESSION',
      })

      if (session.questions.length === 0) {
        throw new Error('Hệ thống chưa tìm thấy câu hỏi phù hợp cho phiên luyện tập.')
      }

      const initialDifficulties: Record<string, PracticeDifficulty> = {}
      for (const questionItem of session.questions) {
        if (questionItem.difficulty) {
          initialDifficulties[questionItem.questionId] = questionItem.difficulty
        } else if (feedbackMode === 'PER_QUESTION' && selectedDifficulties.length === 1) {
          initialDifficulties[questionItem.questionId] = selectedDifficulties[0]
        }
      }

      const resolvedExamInputMode = normalizeExamInputMode(
        session.examInputMode ?? selectedCourseExamInputMode,
      )
      savePracticeRuntime({
        version: 1,
        sessionId: session.sessionId,
        studentId: user.id,
        transcriptBufferSeconds: session.transcriptBufferSeconds,
        examInputMode: resolvedExamInputMode,
        config: {
          ...config,
          examInputMode: resolvedExamInputMode,
        },
        questions: expandPracticeQuestions(session.questions),
        drafts: [],
        currentQuestionIndex: 0,
        mainQuestionsCompleted: 0,
        questionDifficulties: initialDifficulties,
        activeFollowUp: null,
        pendingSubmission: null,
        pendingAnswerId: null,
        resolvedAnswer: null,
        submittedAnswerIdsByQuestion: {},
        fullSessionSubmitted: false,
        draftAnswerText: '',
        draftAnswerMode: 'voice',
        showBuffer: false,
        bufferDeadlineTimestamp: null,
      })

      navigate(`/practice/session?session=${session.sessionId}`)
    } catch (startError) {
      toast.error(userMessage(startError, 'Không bắt đầu được phiên luyện tập. Vui lòng thử lại.'))
    } finally {
      startingRef.current = false
      setIsStarting(false)
    }
  }

  return (
    <div className={ds.page}>
      <PageBanner
        sceneClassName="lg:h-0"
        icon={Mic2}
        eyebrow="Luyện tập tương tác theo học phần"
        title="Phòng Luyện tập Vấn đáp Chuyên ngành"
        description="Luyện phản xạ trả lời bằng giọng nói hoặc văn bản, nhận chấm điểm theo tiêu chí và câu hỏi phụ đào sâu ngay trong phiên."
        extras={
          <>
            <BannerFact icon={ShieldCheck}>Chấm theo tiêu chí</BannerFact>
            <BannerFact icon={AudioLines} tone="green">
              Giọng nói hoặc văn bản
            </BannerFact>
            <BannerFact icon={Lightbulb} tone="violet">
              Câu hỏi đào sâu trong phiên
            </BannerFact>
          </>
        }
        scene={
          <Suspense
            fallback={
              <div className="flex size-full items-center justify-center" aria-hidden="true">
                <div className="size-20 animate-pulse rounded-full border border-[#7ce8f4]/30 bg-[#3dd5ee]/10 motion-reduce:animate-none" />
              </div>
            }
          >
            <PracticeHeroThreeScene active={isVoicePreviewPlaying} />
          </Suspense>
        }
      />

      <div className="mb-0! grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section ref={setupSectionRef} className={cn(ds.section, 'min-w-0 overflow-hidden')}>
          <div className={cn(ds.sectionHeader, 'flex flex-wrap items-center justify-between gap-3')}>
            <div className={ds.sectionHeading}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}>
                  <Settings2 className={ds.sectionIcon} />
                </span>
                <h2 className={ds.sectionTitle}>Thiết lập luyện tập</h2>
              </div>
              <p className={ds.sectionHint}>Chọn môn, chế độ và độ khó</p>
            </div>
            <button
              type="button"
              onClick={handleVoicePreview}
              disabled={!selectedCourse}
              title={!selectedCourse ? 'Chọn môn học trước khi nghe thử giọng' : undefined}
              className={ds.outlineButton}
            >
              {isVoicePreviewPlaying ? (
                <AudioLines className="size-4 animate-pulse motion-reduce:animate-none" />
              ) : (
                <Volume2 className="size-4" />
              )}
              {isVoicePreviewPlaying ? 'Dừng nghe thử' : 'Nghe thử giọng'}
            </button>
          </div>

          <div className={cn(ds.sectionBody, 'space-y-4', (isLoadingData || coursesLoadFailed || courses.length > 0) && 'pt-2')}>
            {isLoadingData ? (
              <LoadingState label="Đang tải môn học…" className="min-h-10" />
            ) : !coursesLoadFailed && courses.length === 0 ? (
              <div role="status" className="flex items-start gap-2.5 rounded-xl border border-[#f3ddb0] bg-[#fff8eb] px-3.5 py-3 text-sm leading-relaxed text-[#8a641e]">
                <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <p>
                  <span className="font-bold">Chưa có môn để luyện tập.</span>{' '}
                  Hãy tham gia lớp tại{' '}
                  <Link to="/classes" className="inline-flex items-center gap-1 whitespace-nowrap border-b border-current leading-tight font-bold text-[#1C4D8D] hover:text-[#0F2854]">Quản lý lớp học<ArrowRight className="size-3.5" aria-hidden="true" /></Link>
                </p>
              </div>
            ) : (
              <div>
                <span className={fieldLabelClass()}>Môn học</span>
                <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-3">
                  {coursesLoadFailed && !courses.length ? (
                    <EmptyState
                      title="Chưa thể hiển thị môn học"
                      className="h-10 min-w-48 flex-1 justify-center rounded-xl px-3 py-0 [&>h3]:text-sm [&>h3]:font-medium [&>h3]:text-[#49698C]"
                    />
                  ) : (
                    <FilterDropMenu
                      label="Chọn môn học"
                      value={selectedCourseId}
                      onChange={courseId => {
                        if (courseId === selectedCourseId) return
                        setSelectedCourseId(courseId)
                        setTypes([])
                        setTypeIds([])
                        setCatalogStatus('loading')
                      }}
                      disabled={isLoadingData || courses.length === 0}
                      options={courses.map((course) => ({ value: course.id, label: `${course.code} · ${course.name}` }))}
                      emptyText={isLoadingData ? 'Đang tải môn học…' : 'Chưa có môn từ lớp đã tham gia'}
                      className="min-w-48 flex-1"
                      wrapOptions
                    />
                  )}
                  <div className="flex min-w-0 max-w-full items-center gap-2 rounded-xl bg-[#E7F3FB] px-3 py-2.5 text-sm shadow-sm shadow-[#0F2854]/10 leading-relaxed text-[#1E3A5F]">
                    <Info className="mt-0.5 size-4 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                    <p className="truncate" title="Tham gia thêm lớp để luyện tập các môn khác.">
                      <Link to="/classes" className="font-bold text-[#1C4D8D] underline underline-offset-2 hover:text-[#0F2854]">Tham gia thêm lớp</Link>{' '}
                      để luyện tập các môn khác.
                    </p>
                  </div>
                </div>
                {englishCourseId && (
                  <fieldset className="mt-3 space-y-2 text-sm" disabled={isStarting}>
                    <legend className="font-bold">Loại câu luyện tập · Part 1–3</legend>
                    <p role="status">{catalogStatus === 'loading' ? 'Đang tải loại câu…'
                      : catalogStatus === 'error' ? 'Chưa tải được loại câu. Bạn vẫn có thể luyện tập không lọc.'
                      : types.length ? 'Để trống để luyện tất cả loại câu.' : 'Chưa có loại câu để lọc.'}</p>
                    <div className="flex flex-wrap gap-3">
                      {types.map(type => (
                        <label key={type.id} className="flex items-center gap-2">
                          <input type="checkbox" checked={typeIds.includes(type.id)}
                            onChange={event => setTypeIds(event.target.checked
                              ? [...typeIds, type.id] : typeIds.filter(id => id !== type.id))} />
                          {type.name}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                {selectedCourse && !englishCourseId && selectedCourseExamInputMode === 'VoiceOnly' && (
                  <div
                    role="status"
                    className="mt-2.5 flex items-start gap-2 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-3 py-2 text-xs font-semibold leading-relaxed text-[#0F2854]"
                  >
                    <LockKeyhole
                      className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]"
                      aria-hidden="true"
                    />
                    <span>
                      Môn học áp dụng chế độ chỉ thu giọng nói (VoiceOnly) — bạn chỉ trả lời bằng
                      micro và không chỉnh sửa thủ công văn bản bóc băng.
                    </span>
                  </div>
                )}
              </div>
            )}

            <fieldset>
              <legend className={fieldLabelClass()}>
                Chế độ luyện tập
              </legend>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <label
                  className={cn(
                    ds.panelShadow,
                    'group relative cursor-pointer rounded-xl border p-3 transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#1C4D8D] motion-reduce:transition-none',
                    feedbackMode === 'PER_QUESTION'
                      ? cn(coloredCardTones.blue, selectedCardBackgrounds.blue)
                      : 'border-[#7290B0] bg-white',
                  )}
                >
                  <input
                    type="radio"
                    name="feedback-mode"
                    value="PER_QUESTION"
                    checked={feedbackMode === 'PER_QUESTION'}
                    onChange={() => selectFeedbackMode('PER_QUESTION')}
                    className="sr-only"
                  />
                  <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-[#1C4D8D] text-white">
                      <Radio className="size-4" />
                    </div>
                    <h3 className="text-base font-bold leading-snug text-[#0F2854]">Luyện từng câu</h3>
                    <span
                      className={cn(
                        'flex size-5 items-center justify-center rounded-full border transition',
                        feedbackMode === 'PER_QUESTION'
                          ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                          : 'border-[#7290B0] bg-white text-transparent',
                      )}
                    >
                      <Check className="size-3" />
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#1E3A5F]">
                    Nhận điểm và nhận xét sau mỗi câu trả lời.
                  </p>
                  <span className={cn(ds.infoChip, 'mt-2')}>
                    <Radio className="size-3" /> Không giới hạn câu · Có câu hỏi phụ
                  </span>
                </label>

                <label
                  className={cn(
                    ds.panelShadow,
                    'group relative cursor-pointer rounded-xl border p-3 transition has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[#1C4D8D] motion-reduce:transition-none',
                    feedbackMode === 'FULL_SESSION'
                      ? cn(coloredCardTones.violet, selectedCardBackgrounds.violet)
                      : 'border-[#7290B0] bg-white',
                  )}
                >
                  <input
                    type="radio"
                    name="feedback-mode"
                    value="FULL_SESSION"
                    checked={feedbackMode === 'FULL_SESSION'}
                    onChange={() => selectFeedbackMode('FULL_SESSION')}
                    className="sr-only"
                  />
                  <div className="grid grid-cols-[auto_1fr_auto] items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-xl bg-[#6d4cc4] text-white">
                      <ShieldCheck className="size-4" />
                    </div>
                    <h3 className="text-base font-bold leading-snug text-[#0F2854]">Luyện trọn gói</h3>
                    <span
                      className={cn(
                        'flex size-5 items-center justify-center rounded-full border transition',
                        feedbackMode === 'FULL_SESSION'
                          ? 'border-[#6d4cc4] bg-[#6d4cc4] text-white'
                          : 'border-[#7290B0] bg-white text-transparent',
                      )}
                    >
                      <Check className="size-3" />
                    </span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-[#1E3A5F]">
                    Nhận điểm và nhận xét khi hoàn thành cả phiên.
                  </p>
                  <span className={cn(ds.infoChip, 'mt-2 border-[#d4c4f5] bg-[#F7F3FD] text-[#6d4cc4]')}>
                    <Clock3 className="size-3" /> {minMixedQuestions}–{maxMixedQuestions} câu · Không có câu hỏi phụ
                  </span>
                </label>
              </div>
            </fieldset>

            {feedbackMode === 'PER_QUESTION' ? (
              <section className={practiceSettingsClass}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className={fieldLabelClass()}>Chọn mức độ câu hỏi</h3>
                  <span className={cn(ds.sectionBadge, 'shrink-0 whitespace-nowrap')}>
                    Đã chọn {selectedDifficulties.length}/3 mức
                  </span>
                </div>

                <div className="grid gap-2 sm:grid-cols-3 sm:gap-3" aria-label="Các mức độ luyện tập">
                  {DIFFICULTY_OPTIONS.map((option) => {
                    const selected = selectedDifficulties.includes(option.value)
                    const isOnlySelection = selected && selectedDifficulties.length === 1

                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        aria-disabled={isOnlySelection}
                        onClick={() => toggleDifficulty(option.value)}
                        className={cn(
                          'flex min-w-0 items-center gap-2 rounded-xl border px-3 py-2.5 text-left shadow-sm shadow-[#0F2854]/10 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transition-none',
                          selected
                            ? option.selectedClassName
                            : 'border-[#7290B0] bg-white enabled:hover:border-[#4988C4]',
                        )}
                        title={
                          isOnlySelection ? 'Phiên luyện tập cần ít nhất một mức độ.' : undefined
                        }
                      >
                        <span
                          className={cn(
                            'flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-black',
                            selected ? option.badgeClassName : 'bg-[#E7F3FB] text-[#1E3A5F]',
                          )}
                        >
                          {option.label.charAt(0)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-bold text-[#0F2854]">
                            {option.label}
                          </span>
                          <span className="mt-0.5 block text-xs text-[#1E3A5F]">
                            {option.helper}
                          </span>
                        </span>
                        <span
                          className={cn(
                            'flex size-4 shrink-0 items-center justify-center rounded-full border',
                            selected
                              ? 'border-[#1C4D8D] bg-[#1C4D8D] text-white'
                              : 'border-[#9EB7D2] text-transparent',
                          )}
                        >
                          <Check className="size-2.5" />
                        </span>
                      </button>
                    )
                  })}
                </div>
              </section>
            ) : (
              <section className={practiceSettingsClass}>
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#1C4D8D] text-white shadow-xs">
                      <Clock3 className="size-4" />
                    </div>
                    <div>
                      <p className={fieldLabelClass()}>
                        Lộ trình tăng dần · Dễ → Trung bình → Khó
                      </p>
                      <p className="mt-0.5 text-sm font-bold text-[#0F2854]">
                        {questionCount} câu hỏi · khoảng {estimatedMinutes} phút
                      </p>
                    </div>
                  </div>

                  <div className="inline-flex h-10 shrink-0 items-center gap-1 rounded-xl border border-[#7290B0] bg-white px-1 shadow-sm shadow-[#0F2854]/10">
                    <button
                      type="button"
                      onClick={() => updateFullSessionQuestionCount(questionCount - 1)}
                      disabled={questionCount <= minMixedQuestions}
                      className="flex size-8 items-center justify-center rounded-lg text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label="Giảm một câu"
                    >
                      <Minus className="size-3.5" />
                    </button>
                    <label className="flex items-center gap-1 pr-1">
                      <span className="sr-only">Số câu hỏi luyện trọn gói</span>
                      <input
                        type="number"
                        min={minMixedQuestions}
                        max={maxMixedQuestions}
                        value={questionCountInput}
                        onChange={(event) => {
                          const raw = event.target.value
                          setQuestionCountInput(raw)
                          if (raw.trim() === '') return
                          const parsed = Number(raw)
                          if (
                            Number.isInteger(parsed) &&
                            parsed >= minMixedQuestions &&
                            parsed <= maxMixedQuestions
                          ) {
                            setQuestionCount(parsed)
                          }
                        }}
                        onBlur={() => {
                          const trimmed = questionCountInput.trim()
                          if (!trimmed) {
                            setQuestionCountInput(String(questionCount))
                            return
                          }
                          const parsed = Number(trimmed)
                          if (!Number.isFinite(parsed)) {
                            setQuestionCountInput(String(questionCount))
                            return
                          }
                          updateFullSessionQuestionCount(parsed)
                        }}
                        className="h-8 w-10 appearance-none border-0 bg-transparent text-center text-sm font-bold text-[#0F2854] tabular-nums outline-none focus:outline-none focus:ring-0 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="text-xs font-semibold text-[#1E3A5F]">câu</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => updateFullSessionQuestionCount(questionCount + 1)}
                      disabled={questionCount >= maxMixedQuestions}
                      className="flex size-8 items-center justify-center rounded-lg text-[#1C4D8D] transition enabled:hover:bg-[#E7F3FB] enabled:hover:text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-35"
                      aria-label="Tăng một câu"
                    >
                      <Plus className="size-3.5" />
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5 px-0.5 pt-1.5">
                  <input
                    type="range"
                    min={minMixedQuestions}
                    max={maxMixedQuestions}
                    value={questionCount}
                    onChange={(event) => updateFullSessionQuestionCount(Number(event.target.value))}
                    className="block h-1.5 w-full cursor-pointer accent-[#1C4D8D]"
                    aria-label={`Chọn số câu hỏi từ ${minMixedQuestions} đến ${maxMixedQuestions}`}
                  />
                  <div className="flex justify-between font-mono text-xs font-semibold text-[#1C4D8D]">
                    <span>{minMixedQuestions} câu</span>
                    <span>{maxMixedQuestions} câu</span>
                  </div>
                </div>
              </section>
            )}

            <MicrophoneCheckPanel check={microphoneCheck} />

            <button
              type="button"
              onClick={() => void handleStartPractice()}
              disabled={isStarting || isLoadingData || !selectedCourse}
              className={cn(ds.primaryButton, 'group w-full')}
            >
              {isStarting ? (
                <LoaderCircle className="size-4 animate-spin" />
              ) : (
                <Mic2 className="size-4" />
              )}
              {isStarting
                ? 'Đang khởi tạo phiên luyện tập…'
                : feedbackMode === 'PER_QUESTION'
                  ? 'Bắt đầu luyện từng câu'
                  : `Bắt đầu gói ${questionCount} câu hỏi`}
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5 motion-reduce:transform-none" />
            </button>
          </div>
        </section>

        <aside ref={historyColumnRef} className="flex min-w-0 flex-col gap-4 lg:h-[var(--practice-column-height,auto)]">
          <section className={cn(ds.section, 'shrink-0')}>
            <div className={ds.sectionHeader}>
              <div className={ds.sectionTitleRow}>
                <span className={ds.sectionIconWrap}><ChartNoAxesCombined className={ds.sectionIcon} aria-hidden="true" /></span>
                <h2 className={ds.sectionTitle}>Tổng quan luyện tập</h2>
              </div>
              <p className={ds.sectionHint}>{isLoadingData ? 'Đang tải thống kê…' : recentPracticeHistory.length > 0 ? `Dựa trên ${recentPracticeHistory.length} phiên gần nhất` : 'Theo dõi kết quả sau mỗi phiên luyện tập'}</p>
            </div>
            <dl className="grid grid-cols-3 gap-3 p-4 sm:p-5">
              <div className={cn('rounded-xl border px-2 py-3 text-center', coloredCardTones.blue)}>
                <dd className="text-2xl font-bold text-[#1C4D8D] tabular-nums">{isLoadingData || historyUnavailable ? '—' : completedRecentSessions.length}</dd>
                <dt className="mt-1 text-xs font-semibold text-[#1E3A5F]">Phiên hoàn thành</dt>
              </div>
              <div className={cn('rounded-xl border px-2 py-3 text-center', coloredCardTones.green)}>
                <dd className="text-2xl font-bold text-[#0d684f] tabular-nums">{isLoadingData || historyUnavailable ? '—' : recentAnsweredQuestions}</dd>
                <dt className="mt-1 text-xs font-semibold text-[#1E3A5F]">Câu đã trả lời</dt>
              </div>
              <div className={cn('rounded-xl border px-2 py-3 text-center', coloredCardTones.violet)}>
                <dd className="text-2xl font-bold text-[#5b3cb3] tabular-nums">{recentAverageScore === null ? '—' : recentAverageScore.toFixed(1)}</dd>
                <dt className="mt-1 text-xs font-semibold text-[#1E3A5F]">Điểm TB / 10</dt>
              </div>
            </dl>
          </section>

          <section className={cn(ds.section, 'flex min-h-0 min-w-0 flex-1 flex-col')}>
            <div className={cn(ds.sectionHeader, 'shrink-0')}>
              <div className={ds.sectionHeading}>
                <div className={ds.sectionTitleRow}>
                  <span className={ds.sectionIconWrap}><History className={ds.sectionIcon} aria-hidden="true" /></span>
                  <h2 className={ds.sectionTitle}>Lịch sử</h2>
                  {!historyUnavailable && <span className={ds.sectionBadge}>{practiceHistory.length > 4 ? `4/${practiceHistory.length}` : `${practiceHistory.length} phiên`}</span>}
                </div>
                <p className={ds.sectionHint}>{practiceHistory.length > 4 ? `4 phiên gần nhất trong ${practiceHistory.length} lượt` : 'Các phiên luyện tập gần nhất'}</p>
              </div>
            </div>
            <div className={cn(
              ds.sectionBody,
              'flex min-h-0 flex-1 flex-col gap-4',
              isLoadingData && 'pt-2',
              !isLoadingData && practiceHistory.length > 0 && 'gap-2.5 pt-2 pb-3 sm:pb-3',
            )}>
              {isLoadingData ? (
                <LoadingState label="Đang tải lịch sử…" className="flex-1" />
              ) : historyUnavailable ? (
                <EmptyState
                  icon={History}
                  title="Chưa thể hiển thị lịch sử"
                  className="min-h-48 flex-1 justify-center lg:min-h-0"
                />
              ) : practiceHistory.length === 0 ? (
                <EmptyState className="flex-1 justify-center" icon={History} title="Chưa có phiên luyện tập nào" description="Lịch sử và điểm sẽ hiện sau khi luyện tập." />
              ) : (
                <ul className="grid min-h-0 flex-1 grid-rows-[repeat(4,minmax(min-content,1fr))] overflow-y-auto overscroll-contain">
                  {recentPracticeHistory.slice(0, 4).map((item) => {
                    const isLiveSummary = isCompletedLiveSummary(item)
                    const isLiveGuardTerminated = isGuardTerminatedLiveSession(item)
                    const isLiveMode = item.practiceMode === 'live_voice'
                    return (
                    <li key={item.sessionId} className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-2 border-b border-[#9EB7D2] px-3 py-2 transition-shadow hover:z-10 hover:shadow-[0_7px_7px_-7px_rgba(15,40,84,0.55)] sm:grid-cols-[auto_minmax(0,1fr)_auto]">
                      <span className="grid size-10 place-items-center rounded-lg bg-[#E7F3FB] text-[#1C4D8D]">
                        {isLiveMode ? <AudioLines className="size-5" aria-hidden="true" /> : <Mic2 className="size-5" aria-hidden="true" />}
                      </span>
                      <div className="min-w-0">
                        <h3 title={item.courseName} className="truncate text-sm leading-snug font-bold text-[#0F2854]">{item.courseName}</h3>
                        <div className="mt-1.5 flex min-w-0 items-center gap-x-2 text-xs text-[#1E3A5F]">
                          <span className={cn('shrink-0 rounded-full border px-2 py-0.5 font-bold whitespace-nowrap',
                            item.averageScore !== null || isLiveSummary ? 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]'
                              : isLiveGuardTerminated || item.status === 'abandoned' ? 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]'
                                : item.status === 'timed_out' ? 'border-[#f3ddb0] bg-[#fff8eb] text-[#8a5511]'
                                  : item.status === 'in_progress' ? 'border-[#9EB7D2] bg-[#F4FBFD] text-[#1C4D8D]'
                                    : isCompletedWithoutAnswers(item) ? 'border-[#CBD8E6] bg-[#EFF4F9] text-[#1E3A5F]'
                                      : 'border-[#f3ddb0] bg-[#fff8eb] text-[#8a5511]')}>
                            {item.averageScore !== null
                              ? `${item.averageScore.toFixed(2)}/10`
                              : isLiveSummary
                                ? 'Đã tổng kết'
                                : isLiveGuardTerminated
                                  ? 'Kết thúc sớm'
                                  : item.status === 'in_progress'
                                    ? 'Đang làm'
                                    : item.status === 'abandoned'
                                      ? 'Đã bỏ'
                                      : item.status === 'timed_out'
                                        ? 'Hết giờ'
                                        : isCompletedWithoutAnswers(item)
                                          ? 'Không trả lời'
                                          : 'Đang chấm'}
                          </span>
                          <time className="min-w-0 truncate" title={formatPracticeDate(item.startedAt)} dateTime={item.startedAt}>{formatPracticeDate(item.startedAt)}</time>
                          <span className="shrink-0 whitespace-nowrap">
                            {isLiveMode && item.totalQuestions === 0
                              ? formatLiveDurationLabel(item.liveDurationSeconds)
                              : `${item.answeredQuestions}/${item.totalQuestions} câu`}
                          </span>
                        </div>
                      </div>
                      <div className="col-start-2 min-w-0 sm:col-start-3">
                        {item.status === 'in_progress' && !isLiveMode ? (
                          <Link to={`/practice/session?session=${encodeURIComponent(item.sessionId)}`} className={cn(ds.outlineButton, 'h-9 min-h-9 rounded-lg px-3 text-xs')}>
                            <ArrowRight className="size-3" /> Tiếp tục
                          </Link>
                        ) : (
                          <button type="button" onClick={() => void openPracticeScorecard(item.sessionId)} className={cn(ds.outlineButton, 'h-9 min-h-9 rounded-lg px-3 text-xs')}>
                            <Eye className="size-3" />{' '}
                            {isLiveSummary
                              ? 'Xem tổng kết'
                              : isLiveMode && item.averageScore === null
                                ? 'Xem chi tiết'
                                : 'Xem điểm'}
                          </button>
                        )}
                      </div>
                    </li>
                    )
                  })}
                </ul>
              )}
              {!isLoadingData && practiceHistory.length > 0 && (
                <div className="flex h-7 shrink-0 items-center justify-end text-xs">
                  <button type="button" onClick={() => {
                    setHistoryPage(1)
                    setShowAllHistoryModal(true)
                  }} className="ml-auto inline-flex items-center gap-1 rounded-md px-1 py-0.5 font-bold text-[#1C4D8D] transition hover:bg-[#E7F3FB] hover:text-[#0F2854] hover:underline focus-visible:outline-2 focus-visible:outline-[#1C4D8D]">
                    Xem tất cả <ArrowRight className="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </section>

        </aside>
      </div>

      {showAllHistoryModal && (
        <FormDialog
          titleId="practice-history-title"
          eyebrow="Luyện tập"
          title="Lịch sử luyện tập"
          headerExtra={<span className={ds.sectionBadge}>{practiceHistory.length} phiên</span>}
          bodyClassName="bg-white p-0"
          icon={History}
          onClose={() => setShowAllHistoryModal(false)}
          size="2xl"
          align="center"
          maxHeight="max-h-[min(94dvh,720px)]"
          footer={historyPageCount > 1 ? (
            <DialogFooter className="justify-center bg-white py-2 sm:justify-center">
              <CompactPagination
                label="Phân trang lịch sử luyện tập"
                page={currentHistoryPage}
                pageCount={historyPageCount}
                onPageChange={setHistoryPage}
              />
            </DialogFooter>
          ) : undefined}
        >
          <div className="divide-y divide-[#9EB7D2] px-3 sm:px-5">
            {visiblePracticeHistory.map((item) => {
              const isLiveSummary = isCompletedLiveSummary(item)
              const isLiveGuardTerminated = isGuardTerminatedLiveSession(item)
              const isLiveMode = item.practiceMode === 'live_voice'
              return (
              <article
                key={item.sessionId}
                className="flex min-w-0 items-center justify-between gap-2 py-2.5 hover:bg-[#F5FAFF] sm:gap-4 sm:py-3.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 sm:gap-x-2">
                    <span
                      className={cn(
                        'rounded-md px-2 py-0.5 text-xs font-black',
                        courseCodeTone(item.courseCode),
                      )}
                    >
                      {item.courseCode}
                    </span>
                    <span className={cn(ds.infoChip, 'max-sm:px-1.5 max-sm:py-0.5 max-sm:text-[11px]')}>
                      {getPracticeModeLabel(item.practiceMode)}
                    </span>
                    <span className="text-xs tabular-nums text-[#1E3A5F]">
                      {formatPracticeDate(item.startedAt)}
                    </span>
                  </div>
                  <div className="mt-1 flex min-w-0 items-baseline gap-x-2">
                    <h3 className="min-w-0 truncate text-sm font-bold text-[#0F2854]" title={item.courseName || item.courseCode}>{item.courseName}</h3>
                    <p className="shrink-0 text-xs text-[#1E3A5F]">
                      {isLiveMode && item.totalQuestions === 0
                        ? `${formatLiveDurationLabel(item.liveDurationSeconds)}`
                        : `${item.answeredQuestions}/${item.totalQuestions} câu chính`}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2.5">
                  <span
                    className={
                      isLiveSummary || item.averageScore !== null
                        ? ds.successChip
                        : isLiveGuardTerminated || item.status === 'abandoned'
                          ? cn(ds.infoChip, 'border-[#f3c2c8] bg-[#fdecec] text-[#b8344b]')
                          : isCompletedWithoutAnswers(item)
                            ? ds.mutedChip
                            : ds.infoChip
                    }
                  >
                    {item.averageScore !== null
                      ? `${item.averageScore.toFixed(1)}/10`
                      : isLiveSummary
                        ? 'Đã tổng kết'
                        : isLiveGuardTerminated
                          ? 'Kết thúc sớm'
                          : item.status === 'abandoned'
                            ? 'Đã bỏ'
                            : item.status === 'timed_out'
                              ? 'Hết giờ'
                              : item.status === 'in_progress'
                                ? 'Đang làm'
                                : isCompletedWithoutAnswers(item) ? 'Không trả lời' : 'Đang chấm'}
                  </span>
                  {item.status === 'in_progress' && !isLiveMode && (
                    <Link
                      to={`/practice/session?session=${encodeURIComponent(item.sessionId)}`}
                      onClick={() => setShowAllHistoryModal(false)}
                      className={cn(ds.primaryButton, 'shrink-0')}
                    >
                      <ArrowRight className="size-3.5" />
                      Tiếp tục
                    </Link>
                  )}
                  <button
                    type="button"
                    onClick={() => void openPracticeScorecard(item.sessionId)}
                    className={cn(ds.outlineButton, 'shrink-0 max-sm:h-9 max-sm:px-2 max-sm:text-xs')}
                  >
                    <FileCheck2 className="size-3.5 max-sm:hidden" />
                    Xem chi tiết
                  </button>
                </div>
              </article>
              )
            })}
          </div>
        </FormDialog>
      )}

      {selectedScorecardId && (
        <FormDialog
          nested={showAllHistoryModal}
          titleId="practice-scorecard-title"
          eyebrow="Luyện tập"
          title="Chi tiết phiên luyện tập"
          icon={Award}
          onClose={() => {
            setSelectedScorecardId(null)
            setScorecardError('')
          }}
          size="2xl-wide"
          align="center"
          maxHeight="max-h-[min(90vh,820px)]"
        >
          {isLoadingScorecard ? (
            <LoadingState label="Đang tải chi tiết phiên luyện tập…" />
          ) : scorecardError ? (
            <ErrorState title={scorecardError} onRetry={() => void openPracticeScorecard(selectedScorecardId)} />
          ) : scorecardMap[selectedScorecardId] ? (
            <PracticeSessionScorecard session={scorecardMap[selectedScorecardId]} />
          ) : null}
        </FormDialog>
      )}

      <div className="sr-only" aria-live="polite">
        {voicePreviewMessage}
        {microphoneState === 'ready' && ` Microphone ${microphoneName} đã sẵn sàng.`}
      </div>
    </div>
  )
}

export { PracticePage as PracticeSetupPage }
