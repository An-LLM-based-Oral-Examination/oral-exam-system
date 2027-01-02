import { isLanguageCourse } from '@/lib/courseLanguage'
import { ENGLISH_STT_HINT } from '@/lib/speechCourseLanguage'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  BookOpenText,
  CheckCircle2,
  Keyboard,
  LoaderCircle,
  LockKeyhole,
  Mic,
  RefreshCw,
  Settings,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  isVoiceOnlyModeError,
  normalizeExamInputMode,
  VOICE_ONLY_MODE_ERROR_MESSAGE,
} from '@/lib/examInputMode'
import { renderTtsFormattedPrompt } from '@/lib/ttsPromptFormat'
import { countWords } from '@/lib/mf04V4Archetypes'
import {
  acceptsPracticeText,
  answerFields,
  averagePracticeScore,
  batchFields,
  clozeBlankNumbers,
  draftModality,
  formatClozeAnswer,
  minPracticeAnswerLength,
  parseClozeAnswer,
  practiceStepAnswer,
  practiceSteps,
  resolvePracticeMode,
  safePracticeAudioUrl,
  toPracticeQuestions,
} from '@/lib/practiceEnglish'
import { extractProblemErrorCode, userMessage } from '@/lib/userMessage'
import { shouldIgnoreSpaceShortcut } from '@/lib/keyboardShortcuts'
import {
  classifySegmentError,
  summarizeSegmentOutcomes,
  type SttSegmentOutcome,
} from '@/lib/sttSegments'
import { toast } from '@/components/common/toastStore'
import {
  isLikelySilentOrInvalidTranscript,
  looksLikeQuestionEcho,
} from '@/lib/transcriptGuards'
import { ds } from '@/design/system'
import { ConfirmDialog } from '@/design/ConfirmDialog'
import { BufferScreen } from '@/components/practice/BufferScreen'
import { ScorecardModal } from '@/components/practice/ScorecardModal'
import { ExamPrompt } from '@/components/question/ExamPrompt'
import { QuestionImage } from '@/components/question/QuestionImage'
import { useAuth } from '@/hooks/useAuth'
import { useAudioRecorder } from '@/hooks/useAudioRecorder'
import { MicrophoneRecoveryBanner } from '@/components/audio/MicrophoneRecoveryBanner'
import { RecordingMicButton } from '@/components/audio/RecordingMicButton'
import { useSignalR } from '@/hooks/useSignalR'
import { practiceService } from '@/services/practice.service'
import {
  getTtsVoiceForCourse,
  isSpeechPlaybackCancellation,
  playNaturalSpeech,
  sanitizeTextForTts,
  stopSpeechPlayback,
} from '@/services/speech.service'
import { storageService } from '@/services/storage.service'
import type {
  PracticeAnswerDetail,
  PracticeDifficulty,
  PracticeQuestion,
  ScorecardPayload,
} from '@/types/practice.types'
import {
  loadPracticeRuntime,
  removePracticeRuntime,
  savePracticeRuntime,
  type PendingPracticeSubmission,
  type StoredPracticeRuntime,
} from '@/utils/practiceSessionStorage'

const DIFFICULTY_META: Record<PracticeDifficulty, { label: string; className: string }> = {
  easy: { label: 'Dễ', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  medium: { label: 'Trung bình', className: 'border-amber-200 bg-amber-50 text-amber-700' },
  hard: { label: 'Khó', className: 'border-rose-200 bg-rose-50 text-rose-700' },
}

type AnswerInputMode = 'voice' | 'text'

/**
 * Keep numbered prompts readable in the practice flow.
 * For prompts such as "...: 1. ... 2. ... 3. ...", each numbered item
 * is rendered on its own line while leaving normal prose unchanged.
 */
function formatPracticePrompt(prompt: string): string {
  const normalizedPrompt = prompt.replace(/\s+/g, ' ').trim()
  if (!normalizedPrompt) return prompt

  const markerPattern = /\b(\d{1,2})\.\s+/g
  const markers: Array<{ number: number; start: number }> = []
  let match: RegExpExecArray | null

  while ((match = markerPattern.exec(normalizedPrompt)) !== null) {
    markers.push({
      number: Number(match[1]),
      start: match.index,
    })
  }

  let firstMarkerIndex = -1
  for (let index = markers.length - 1; index >= 0; index -= 1) {
    if (markers[index].number !== 1) continue
    if (markers.slice(index + 1).some((marker) => marker.number === 2)) {
      firstMarkerIndex = index
      break
    }
  }
  if (firstMarkerIndex < 0) return prompt

  const numberedMarkers = [markers[firstMarkerIndex]]
  let expectedNumber = 2
  let searchFrom = firstMarkerIndex + 1

  while (searchFrom < markers.length) {
    const nextMarkerIndex = markers.findIndex(
      (marker, index) => index >= searchFrom && marker.number === expectedNumber,
    )
    if (nextMarkerIndex < 0) break

    numberedMarkers.push(markers[nextMarkerIndex])
    expectedNumber += 1
    searchFrom = nextMarkerIndex + 1
  }

  if (numberedMarkers.length < 2) return prompt

  const lines: string[] = []
  const introduction = normalizedPrompt.slice(0, numberedMarkers[0].start).trim()
  if (introduction) lines.push(introduction)

  numberedMarkers.forEach((marker, index) => {
    const nextStart = numberedMarkers[index + 1]?.start ?? normalizedPrompt.length
    const item = normalizedPrompt.slice(marker.start, nextStart).trim()
    if (item) lines.push(item)
  })

  return lines.join('\n')
}

function formatRecordingDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
}

function findStoredQuestionAnswer(
  runtime: StoredPracticeRuntime,
  questionId: string,
  answers: PracticeAnswerDetail[],
  transientDrafts: Record<string, string>,
) {
  const transientDraft = transientDrafts[questionId]
  if (transientDraft !== undefined) return transientDraft

  const savedDraft = [...runtime.drafts]
    .reverse()
    .find((answer) => answer.questionId === questionId && !answer.isFollowUp)
  if (savedDraft) return savedDraft.answerText

  const submittedAnswer = [...answers]
    .reverse()
    .find((answer) => answer.questionId === questionId && !answer.isFollowUp)
  return submittedAnswer?.answerText ?? ''
}

function getErrorInfo(error: unknown) {
  if (typeof error !== 'object' || error === null) {
    return { status: 500, code: null as string | null, message: 'Không thể xử lý yêu cầu. Vui lòng thử lại.' }
  }
  const candidate = error as Record<string, unknown>
  const status = typeof candidate.status === 'number' ? candidate.status : 500
  const code = extractProblemErrorCode(error)
  const rawMessage = candidate.detail ?? candidate.error ?? candidate.message ?? candidate.title
  const fallback = isVoiceOnlyModeError(error)
    ? VOICE_ONLY_MODE_ERROR_MESSAGE
    : 'Không thể xử lý yêu cầu. Vui lòng thử lại.'
  const message = userMessage(
    typeof rawMessage === 'string' && rawMessage.trim() ? rawMessage : error,
    fallback,
  )

  if ([502, 503, 504].includes(status) || /status code (502|503|504)/i.test(message)) {
    return {
      status,
      code,
      message:
        'Máy chủ đang tạm thời không phản hồi. Nội dung hiện tại vẫn được giữ; vui lòng thử lại sau giây lát.',
    }
  }

  return {
    status,
    code,
    message,
  }
}



function toScorecard(
  result: PracticeAnswerDetail,
  allAnswers: PracticeAnswerDetail[] = [],
): ScorecardPayload {
  if (result.isFollowUp && allAnswers.length > 0) {
    const questionAnswers = [...allAnswers, result].filter(
      (a) => a.questionId === result.questionId && a.status === 'graded',
    )
    const mainCandidates = questionAnswers.filter((a) => !a.isFollowUp)
    const mainAnswer = mainCandidates[mainCandidates.length - 1] ?? null

    if (mainAnswer && mainAnswer.totalScore !== null && mainAnswer.totalScore !== undefined) {
      const followUpMap = new Map<string, PracticeAnswerDetail>()
      for (const a of questionAnswers) {
        if (a.isFollowUp) followUpMap.set(a.answerId, a)
      }
      const followUps = [...followUpMap.values()]
      const mergedCriteria = mainAnswer.criteriaScores.map((c) => ({
        criterionId: c.criterionId,
        criterionName: c.criterionName,
        score: c.score,
        maxScore: c.maxScore,
        comment: c.comment ?? 'Không có nhận xét bổ sung.',
      }))

      let hasCriterionImprovement = false
      for (const fu of followUps) {
        for (const fuCrit of fu.criteriaScores ?? []) {
          const target = mergedCriteria.find(
            (m) =>
              m.criterionId === fuCrit.criterionId ||
              (m.criterionName &&
                fuCrit.criterionName &&
                m.criterionName.toLowerCase() === fuCrit.criterionName.toLowerCase()),
          )
          if (target && fuCrit.score > target.score) {
            const maxAllowed = target.maxScore && target.maxScore > 0 ? target.maxScore : 10
            target.score = Math.min(fuCrit.score, maxAllowed)
            if (fuCrit.comment?.trim()) {
              target.comment = `${fuCrit.comment.trim()} (Đã cập nhật từ câu hỏi phụ)`
            }
            hasCriterionImprovement = true
          }
        }
      }

      const fuScores = followUps
        .map((fu) => fu.totalScore)
        .filter((s): s is number => s !== null && s !== undefined && Number.isFinite(s))
      let effectiveScore = mainAnswer.totalScore
      if (hasCriterionImprovement && mergedCriteria.length > 1) {
        const mergedSum = mergedCriteria.reduce((acc, c) => acc + c.score, 0)
        effectiveScore = Math.min(10, Math.max(0, Math.round(mergedSum * 100) / 100))
      } else if (fuScores.length > 0) {
        const avgFu = fuScores.reduce((acc, s) => acc + s, 0) / fuScores.length
        const weighted = Math.round((mainAnswer.totalScore * 0.7 + avgFu * 0.3) * 100) / 100
        effectiveScore =
          avgFu >= mainAnswer.totalScore
            ? Math.min(
                10,
                Math.max(0, Math.round(Math.max(mainAnswer.totalScore, ...fuScores) * 100) / 100),
              )
            : Math.min(10, Math.max(0, Math.max(mainAnswer.totalScore, weighted)))
      }

      const firstFuCrit = result.criteriaScores[0]
      return {
        submissionId: result.answerId,
        totalScore: effectiveScore,
        previousTotalScore: mainAnswer.totalScore,
        followUpTurnScore: result.totalScore ?? 0,
        followUpCriterionName: firstFuCrit?.criterionName ?? null,
        followUpCriterionScore: firstFuCrit?.score ?? null,
        followUpCriterionMaxScore: firstFuCrit?.maxScore ?? null,
        criteriaScores: mergedCriteria.length > 0 ? mergedCriteria : result.criteriaScores.map((criterion) => ({
          criterionId: criterion.criterionId,
          criterionName: criterion.criterionName,
          score: criterion.score,
          maxScore: criterion.maxScore,
          comment: criterion.comment ?? 'Không có nhận xét bổ sung.',
        })),
        feedback: result.feedback ?? 'Hệ thống chưa trả về nhận xét tổng thể.',
        needsFollowUp: result.needsFollowUp,
        followUpPrompt: result.followUpPrompt,
      }
    }
  }

  return {
    submissionId: result.answerId,
    totalScore: result.totalScore ?? 0,
    criteriaScores: result.criteriaScores.map((criterion) => ({
      criterionId: criterion.criterionId,
      criterionName: criterion.criterionName,
      score: criterion.score,
      maxScore: criterion.maxScore,
      comment: criterion.comment ?? 'Không có nhận xét bổ sung.',
    })),
    feedback: result.feedback ?? 'Hệ thống chưa trả về nhận xét tổng thể.',
    needsFollowUp: result.needsFollowUp,
    followUpPrompt: result.followUpPrompt,
  }
}

function toFullSessionScorecard(
  sessionId: string,
  questions: PracticeQuestion[],
  results: PracticeAnswerDetail[],
): ScorecardPayload {
  const gradedResults = questions
    .map((question, index) => ({
      questionNumber: index + 1,
      result: results.find((result) => result.questionId === question.questionId),
    }))
    .filter(
      (item): item is { questionNumber: number; result: PracticeAnswerDetail } =>
        Boolean(item.result && item.result.status === 'graded' && item.result.totalScore !== null),
    )
  const totalScore = averagePracticeScore(
    questions,
    (question) =>
      gradedResults.find((item) => item.result.questionId === question.questionId)?.result
        .totalScore ?? 0,
  )

  const criteriaScores = gradedResults.flatMap(({ questionNumber, result }) =>
    result.criteriaScores.map((criterion, criterionIndex) => ({
      criterionId: `${result.questionId}-${criterion.criterionId}-${criterionIndex}`,
      criterionName: criterion.criterionName,
      score: criterion.score,
      maxScore: criterion.maxScore,
      comment: criterion.comment ?? 'Không có nhận xét bổ sung.',
      questionNumber,
    })),
  )

  return {
    submissionId: sessionId,
    totalScore,
    criteriaScores,
    feedback: gradedResults
      .map(({ questionNumber, result }) => `Câu ${questionNumber}: ${result.feedback ?? 'Không có nhận xét.'}`)
      .join('\n'),
  }
}

function minLengthOf(runtime: StoredPracticeRuntime, questionId: string) {
  return minPracticeAnswerLength(
    runtime.questions.find((question) => question.questionId === questionId),
  )
}

function mergeResults(...collections: PracticeAnswerDetail[][]) {
  const resultMap = new Map<string, PracticeAnswerDetail>()
  for (const collection of collections) {
    for (const result of collection) resultMap.set(result.answerId, result)
  }
  return [...resultMap.values()]
}

function compareSubmittedAtDescending(left: PracticeAnswerDetail, right: PracticeAnswerDetail) {
  return Date.parse(right.submittedAt) - Date.parse(left.submittedAt)
}

function matchesPendingSubmission(
  answer: PracticeAnswerDetail,
  pendingSubmission: PendingPracticeSubmission,
) {
  if (pendingSubmission.knownAnswerIds.includes(answer.answerId)) return false

  const attemptedAt = Date.parse(pendingSubmission.attemptedAt)
  const submittedAt = Date.parse(answer.submittedAt)
  const clockSkewAllowanceMs = 5 * 60 * 1_000

  return (
    answer.questionId === pendingSubmission.questionId &&
    answer.answerText.trim() === pendingSubmission.answerText.trim() &&
    answer.isFollowUp === pendingSubmission.isFollowUp &&
    answer.parentAnswerId === pendingSubmission.parentAnswerId &&
    submittedAt >= attemptedAt - clockSkewAllowanceMs
  )
}

function findRecoveredAnswer(
  answers: PracticeAnswerDetail[],
  pendingSubmission: PendingPracticeSubmission,
) {
  return answers
    .filter((answer) => matchesPendingSubmission(answer, pendingSubmission))
    .sort(compareSubmittedAtDescending)[0]
}

function selectFullSessionTerminalResults(
  questions: PracticeQuestion[],
  results: PracticeAnswerDetail[],
  submittedAnswerIdsByQuestion: Record<string, string>,
) {
  return questions
    .map((question) => {
      const submittedAnswerId = submittedAnswerIdsByQuestion[question.questionId]
      if (submittedAnswerId) {
        return results.find(
          (result) =>
            result.answerId === submittedAnswerId &&
            !result.isFollowUp &&
            (result.status === 'graded' || result.status === 'failed'),
        )
      }

      return results
        .filter(
          (result) =>
            result.questionId === question.questionId &&
            !result.isFollowUp &&
            (result.status === 'graded' || result.status === 'failed'),
        )
        .sort(compareSubmittedAtDescending)[0]
    })
    .filter((result): result is PracticeAnswerDetail => Boolean(result))
}

function waitForRecovery(delayMs: number) {
  return new Promise<void>((resolve) => window.setTimeout(resolve, delayMs))
}

export const PracticeSessionPage: React.FC = () => {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { user } = useAuth()
  const sessionId = searchParams.get('session')
  const [runtime, setRuntime] = useState<StoredPracticeRuntime | null>(() =>
    sessionId ? loadPracticeRuntime(sessionId) : null,
  )
  const [isHydratingRuntime, setIsHydratingRuntime] = useState<boolean>(() =>
    Boolean(sessionId && !loadPracticeRuntime(sessionId)),
  )
  const hydratedSessionIdRef = useRef<string | null>(null)
  const initialDraftMode: AnswerInputMode = runtime?.draftAnswerMode ?? 'voice'
  const [answerInputMode, setAnswerInputMode] = useState<AnswerInputMode>(initialDraftMode)
  const [transcript, setTranscript] = useState(() =>
    initialDraftMode === 'voice' ? (runtime?.draftAnswerText ?? '') : '',
  )
  const [voiceBaselineTranscript, setVoiceBaselineTranscript] = useState(() =>
    initialDraftMode === 'voice'
      ? (runtime?.voiceBaselineTranscript ?? runtime?.draftAnswerText ?? '')
      : '',
  )
  const [textAnswer, setTextAnswer] = useState(() =>
    initialDraftMode === 'text' ? (runtime?.draftAnswerText ?? '') : '',
  )
  const [showBuffer, setShowBuffer] = useState(
    () => runtime?.showBuffer === true && Boolean(runtime?.draftAnswerText?.trim()),
  )
  const [bufferDeadlineTimestamp, setBufferDeadlineTimestamp] = useState<number | null>(
    () => runtime?.bufferDeadlineTimestamp ?? null,
  )
  const [bufferError, setBufferError] = useState('')
  const [bufferWarning, setBufferWarning] = useState('')
  const [pageError, setPageError] = useState('')
  const [isSessionExpired, setIsSessionExpired] = useState(false)
  const [sessionNotice, setSessionNotice] = useState('')
  const [isReadingQuestion, setIsReadingQuestion] = useState(false)
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [recordingElapsedSeconds, setRecordingElapsedSeconds] = useState(0)
  const [hideRecognizedAnswerHeader, setHideRecognizedAnswerHeader] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isCompleting, setIsCompleting] = useState(false)
  const [isManualSyncing, setIsManualSyncing] = useState(false)
  const [showStopConfirmation, setShowStopConfirmation] = useState(false)
  const [showSettings, setShowSettings] = useState(false)
  const [fullSessionSubmitConfirmation, setFullSessionSubmitConfirmation] = useState<{
    answerText: string
    unansweredCount: number
  } | null>(null)
  const [scorecard, setScorecard] = useState<ScorecardPayload | null>(null)
  const [scorecardTitle, setScorecardTitle] = useState('Bảng điểm câu trả lời')
  const [scorecardDismissed, setScorecardDismissed] = useState(false)
  const [showGradingComplete, setShowGradingComplete] = useState(false)
  const [gradingElapsedSeconds, setGradingElapsedSeconds] = useState(0)
  const [latestResult, setLatestResult] = useState<PracticeAnswerDetail | null>(null)
  const [syncedResults, setSyncedResults] = useState<PracticeAnswerDetail[]>([])
  const processedAnswerIds = useRef(new Set<string>())
  const transientDraftsRef = useRef<Record<string, string>>({})
  const isTransitioningRef = useRef(false)
  const syncInFlightRef = useRef(false)
  const submissionRecoveryInFlightRef = useRef(false)
  const submissionRequestInFlightRef = useRef(false)
  const segmentPromisesRef = useRef<Array<Promise<SttSegmentOutcome>>>([])
  const vocabularyHintRef = useRef<string | undefined>(undefined)
  const speechRequestRef = useRef(0)
  const scorecardRevealTimerRef = useRef<number | null>(null)
  const fullSessionScorecardTimerRef = useRef<number | null>(null)
  const isSessionExpiredRef = useRef(false)
  const scorecardDismissedRef = useRef(false)
  const hasOpenFullSessionScorecardRef = useRef(false)
  const pendingSkipFollowUpRef = useRef(false)
  const runtimeRef = useRef<StoredPracticeRuntime | null>(runtime)
  const backdropPointerDownInsideRef = useRef(false)
  const activeResolvedAnswerIdRef = useRef<string | null>(
    runtime?.resolvedAnswer?.answerId ?? null,
  )
  const allResultsRef = useRef<PracticeAnswerDetail[]>([])

  const clearScorecardRevealTimer = useCallback(() => {
    if (scorecardRevealTimerRef.current !== null) {
      window.clearTimeout(scorecardRevealTimerRef.current)
      scorecardRevealTimerRef.current = null
    }
  }, [])

  const clearFullSessionScorecardTimer = useCallback(() => {
    if (fullSessionScorecardTimerRef.current !== null) {
      window.clearTimeout(fullSessionScorecardTimerRef.current)
      fullSessionScorecardTimerRef.current = null
    }
  }, [])
  const handleRecorderSegment = useCallback(
    (segmentBlob: Blob) => {
      const segmentPromise: Promise<SttSegmentOutcome> = storageService
        .uploadPracticeAudio(segmentBlob, {
          clientTranscript: undefined,
          vocabularyHint: vocabularyHintRef.current,
          ...(sessionId ? { sessionId } : {}),
        })
        .then((res) => ({
          transcript: res.transcript.trim(),
          isSilence: false,
          failed: false,
        }))
        .catch(classifySegmentError)
      segmentPromisesRef.current.push(segmentPromise)
    },
    [sessionId],
  )
  const {
    isRecording,
    inputLevel,
    inputSpectrum,
    error: recorderError,
    micIssue: recorderMicIssue,
    connectionState: recorderConnectionState,
    activeDeviceLabel: recorderDeviceLabel,
    startRecording,
    stopRecording,
    cancelRecording,
    reconnectMicrophone,
    getLastTailBlob,
    clearError: clearRecorderError,
  } = useAudioRecorder({
    segmentDurationMs: 20_000,
    onSegment: handleRecorderSegment,
    monitorInputLevel: true,
  })

  const lastPageError = useRef('')
  const lastRecorderError = useRef('')
  useEffect(() => {
    if (pageError && pageError !== lastPageError.current) {
      lastPageError.current = pageError
      toast.error(pageError)
    }
    if (!pageError) lastPageError.current = ''
  }, [pageError])
  useEffect(() => {
    if (recorderError && recorderError !== lastRecorderError.current) {
      lastRecorderError.current = recorderError
      toast.error(recorderError)
    }
    if (!recorderError) lastRecorderError.current = ''
  }, [recorderError])

  const {
    status: hubStatus,
    isConnected: isHubConnected,
    gradingResults: hubGradingResults,
    gradingErrors,
    reconnectVersion,
  } = useSignalR(sessionId)

  const updateRuntime = useCallback(
    (updater: (current: StoredPracticeRuntime) => StoredPracticeRuntime) => {
      setRuntime((current) => {
        if (!current) return current
        const next = updater(current)
        savePracticeRuntime(next)
        return next
      })
    },
    [],
  )

  const persistAnswerDraft = useCallback(
    (
      text: string,
      inputMode: AnswerInputMode,
      bufferVisible = showBuffer,
      deadline = bufferDeadlineTimestamp,
      baseline = voiceBaselineTranscript,
    ) => {
      updateRuntime((current) => ({
        ...current,
        draftAnswerText: text,
        voiceBaselineTranscript: baseline,
        draftAnswerMode: inputMode,
        showBuffer: bufferVisible,
        bufferDeadlineTimestamp: deadline,
      }))
    },
    [bufferDeadlineTimestamp, showBuffer, updateRuntime, voiceBaselineTranscript],
  )

  const mode = runtime?.config.mode ?? null
  const examInputMode = normalizeExamInputMode(
    runtime?.examInputMode ?? runtime?.config.examInputMode,
  )
  const currentQuestion = runtime?.questions[runtime.currentQuestionIndex] ?? null
  const englishPractice = isLanguageCourse(runtime?.config.courseCode, runtime?.config.academicProgramCode)
  const isVoiceOnlyCourse = examInputMode === 'VoiceOnly'
  const effectiveAnswerInputMode = resolvePracticeMode(
    currentQuestion,
    answerInputMode,
    isVoiceOnlyCourse,
  )
  // Điền khuyết gõ từ và Viết luận vẫn nhập văn bản được dù môn cấu hình VoiceOnly.
  const isVoiceOnly = isVoiceOnlyCourse && effectiveAnswerInputMode === 'voice'
  const isClozeQuestion = currentQuestion?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
  const isWritingQuestion = currentQuestion?.archetypeCode === 'TEXT_WRITING'
  const isStimulusQuestion = currentQuestion?.archetypeCode === 'STIMULUS_MULTI_ORAL'
  const clozeBlanks = clozeBlankNumbers(currentQuestion)
  const minAnswerLength = minPracticeAnswerLength(currentQuestion)
  const stimulusAudioUrl = safePracticeAudioUrl(currentQuestion?.audioPreviewUrl)
  const stimulusAudioRef = useRef<HTMLAudioElement | null>(null)
  const contentScrollRef = useRef<HTMLDivElement | null>(null)
  const activeFollowUpId = runtime?.activeFollowUp?.parentAnswerId
  // Sang câu mới thì đưa khung về đầu để sinh viên thấy đề trước.
  useEffect(() => {
    if (contentScrollRef.current) contentScrollRef.current.scrollTop = 0
  }, [currentQuestion?.questionId, activeFollowUpId])
  const [failedAudioUrl, setFailedAudioUrl] = useState<string | null>(null)
  const [isRefreshingAudio, setIsRefreshingAudio] = useState(false)
  const runtimeQuestions = runtime?.questions
  const gradingResults = useMemo(() => {
    const stepIds = new Set(runtimeQuestions?.map((question) => question.questionId))
    return hubGradingResults.map((result) =>
      result.questionItemId && stepIds.has(result.questionItemId)
        ? practiceStepAnswer(result)
        : result,
    )
  }, [hubGradingResults, runtimeQuestions])
  const currentDifficulty = currentQuestion
    ? (runtime?.questionDifficulties[currentQuestion.questionId] ??
      currentQuestion.difficulty ??
      (runtime?.config.mode === 'PER_QUESTION' &&
      runtime.config.selectedDifficulties.length === 1
        ? runtime.config.selectedDifficulties[0]
        : undefined))
    : undefined
  const currentCloCode = currentQuestion?.cloCode?.trim() || null
  const activePrompt = runtime?.activeFollowUp?.prompt ?? currentQuestion?.content ?? ''
  const practiceVocabularyHint = useMemo(() => {
    if (englishPractice) {
      return ENGLISH_STT_HINT
    }
    const parts = [
      runtime?.config.courseCode?.trim(),
      runtime?.config.courseName?.trim(),
    ].filter((part): part is string => Boolean(part))

    // Thêm các tiêu chí rubric ngắn gọn (không phải câu hỏi, đã khử nhãn (Y1)/(Y2)) làm keyword tags
    if (currentQuestion?.rubricCriteria && currentQuestion.rubricCriteria.length > 0) {
      const cleanCriteria = Array.from(
        new Set(
          currentQuestion.rubricCriteria
            .map((criterion) =>
              sanitizeTextForTts(criterion),
            )
            .filter((criterion) => criterion.length > 0 && criterion.length <= 50 && !criterion.includes('?')),
        ),
      )
      if (cleanCriteria.length > 0) {
        parts.push(cleanCriteria.join(', '))
      }
    }

    return parts.length > 0 ? parts.join(' - ').slice(0, 240) : undefined
  }, [
    currentQuestion,
    runtime?.config.courseCode,
    englishPractice,
    runtime?.config.courseName,
  ])
  useEffect(() => {
    vocabularyHintRef.current = practiceVocabularyHint
  }, [practiceVocabularyHint])
  const hasQuestionImage = Boolean(currentQuestion?.imageUrl?.trim())
  const isTextLayout = effectiveAnswerInputMode === 'text'
  const isImageTextLayout = hasQuestionImage && isTextLayout
  const currentQuestionNumber = (runtime?.currentQuestionIndex ?? 0) + 1
  const allResults = useMemo(
    () => mergeResults(syncedResults, gradingResults),
    [gradingResults, syncedResults],
  )
  useEffect(() => {
    runtimeRef.current = runtime
    activeResolvedAnswerIdRef.current = runtime?.resolvedAnswer?.answerId ?? null
  }, [runtime])
  useEffect(() => {
    isSessionExpiredRef.current = isSessionExpired
  }, [isSessionExpired])
  useEffect(() => {
    scorecardDismissedRef.current = scorecardDismissed
  }, [scorecardDismissed])
  useEffect(() => {
    hasOpenFullSessionScorecardRef.current = mode === 'FULL_SESSION' && Boolean(scorecard)
  }, [mode, scorecard])
  useEffect(() => {
    allResultsRef.current = allResults
  }, [allResults])
  const currentGradedResult = useMemo(() => {
    if (mode !== 'PER_QUESTION' || !currentQuestion) return null

    return (
      allResults
        .filter(
          (result) =>
            result.questionId === currentQuestion.questionId && result.status === 'graded',
        )
        .sort(compareSubmittedAtDescending)[0] ?? null
    )
  }, [allResults, currentQuestion, mode])
  const runtimeIssue = !sessionId
    ? 'Đường dẫn phiên luyện tập thiếu mã phiên.'
    : !runtime
      ? 'Không tìm thấy cấu hình phiên trong trình duyệt. Hãy quay lại và tạo phiên luyện tập mới.'
      : !user
        ? 'Không tìm thấy tài khoản sinh viên đang đăng nhập.'
        : runtime.studentId !== user.id
          ? 'Phiên luyện tập này thuộc về một tài khoản sinh viên khác.'
          : ''

  const userId = user?.id ?? null

  const isClosedSessionError = useCallback(
    (problem: { status?: number; message: string }) =>
      problem.status === 404 ||
      problem.status === 410 ||
      (problem.status === 409 &&
        /(đã kết thúc|đã đóng|đã hoàn thành|hết hạn|timed_out|completed|abandoned)/i.test(
          problem.message,
        )),
    [],
  )

  const applyExpiredSessionState = useCallback(
    (message: string, notice: string) => {
      clearScorecardRevealTimer()
      clearFullSessionScorecardTimer()
      isSessionExpiredRef.current = true
      setIsSessionExpired(true)
      scorecardDismissedRef.current = false
      setScorecardDismissed(false)
      pendingSkipFollowUpRef.current = false
      hasOpenFullSessionScorecardRef.current = false
      setFullSessionSubmitConfirmation(null)
      setShowBuffer(false)
      setBufferDeadlineTimestamp(null)
      setBufferError('')
      setBufferWarning('')
      setScorecard(null)
      setLatestResult(null)
      setShowGradingComplete(false)
      activeResolvedAnswerIdRef.current = null
      updateRuntime((current) => ({
        ...current,
        pendingAnswerId: null,
        pendingSubmission: null,
        resolvedAnswer: null,
        fullSessionSubmitted: false,
        showBuffer: false,
        bufferDeadlineTimestamp: null,
      }))
      setIsSubmitting(false)
      setPageError(message)
      setSessionNotice(notice)
    },
    [clearFullSessionScorecardTimer, clearScorecardRevealTimer, updateRuntime],
  )

  const synchronizeSession = useCallback(
    async (notifyUser = false) => {
      const activeRuntime = runtimeRef.current
      if (!sessionId || !activeRuntime) return
      if (syncInFlightRef.current) {
        if (notifyUser) {
          setSessionNotice('Hệ thống đang đồng bộ trạng thái chấm. Vui lòng đợi trong giây lát.')
        }
        return
      }
      syncInFlightRef.current = true
      if (notifyUser) setIsManualSyncing(true)
      try {
        if (notifyUser && activeRuntime.fullSessionSubmitted && userId) {
          try {
            await practiceService.completeSession(sessionId, userId)
          } catch (completeError) {
            const completeProblem = getErrorInfo(completeError)
            if (isClosedSessionError(completeProblem)) {
              throw completeError
            }
          }
        }
        const session = practiceSteps(await practiceService.getSession(sessionId))
        setSyncedResults(session.answers)
        if (session.examInputMode) {
          const serverInputMode = normalizeExamInputMode(session.examInputMode)
          const currentInputMode = normalizeExamInputMode(
            activeRuntime.examInputMode ?? activeRuntime.config.examInputMode,
          )
          if (serverInputMode !== currentInputMode) {
            updateRuntime((current) => ({
              ...current,
              examInputMode: serverInputMode,
              config: { ...current.config, examInputMode: serverInputMode },
              draftAnswerMode: resolvePracticeMode(
                current.questions[current.currentQuestionIndex],
                current.draftAnswerMode ?? 'voice',
                serverInputMode === 'VoiceOnly',
              ),
            }))
            if (
              serverInputMode === 'VoiceOnly' &&
              !acceptsPracticeText(activeRuntime.questions[activeRuntime.currentQuestionIndex])
            ) {
              setAnswerInputMode('voice')
              setTextAnswer('')
            }
          }
        }
        const normalizedStatus = session.status?.trim().toLowerCase() ?? ''
        const isExpectedCompletedFullSession =
          normalizedStatus === 'completed' &&
          activeRuntime.config.mode === 'FULL_SESSION' &&
          (activeRuntime.fullSessionSubmitted || hasOpenFullSessionScorecardRef.current)
        if (
          normalizedStatus === 'timed_out' ||
          normalizedStatus === 'abandoned' ||
          (normalizedStatus === 'completed' && !isExpectedCompletedFullSession)
        ) {
          applyExpiredSessionState(
            normalizedStatus === 'timed_out'
              ? 'Phiên luyện tập đã tự động kết thúc do quá thời gian không tương tác.'
              : 'Phiên luyện tập đã kết thúc trên máy chủ.',
            'Phiên luyện tập đã kết thúc trên máy chủ. Bạn có thể bấm Kết thúc phiên (X) để tạo phiên mới.',
          )
          return
        }
        if (notifyUser) {
          setPageError('')
          setSessionNotice('')
          toast.info('Đã đồng bộ trạng thái chấm mới nhất từ máy chủ.')
        }
      } catch (syncError) {
        const problem = getErrorInfo(syncError)
        if (isClosedSessionError(problem)) {
          if (
            !notifyUser &&
            activeRuntime.config.mode === 'FULL_SESSION' &&
            hasOpenFullSessionScorecardRef.current
          ) {
            return
          }
          applyExpiredSessionState(
            problem.message,
            problem.status === 404
              ? 'Phiên luyện tập này không còn tồn tại trên máy chủ. Bạn có thể bấm Kết thúc phiên (X) để tạo phiên mới.'
              : 'Phiên luyện tập đã hết hạn không tương tác. Bạn có thể bấm Kết thúc phiên (X) để tạo phiên mới.',
          )
        } else if (notifyUser) {
          setPageError(problem.message)
        }
      } finally {
        syncInFlightRef.current = false
        if (notifyUser) setIsManualSyncing(false)
      }
    },
    [applyExpiredSessionState, isClosedSessionError, sessionId, updateRuntime, userId],
  )

  useEffect(() => {
    if (!sessionId || !user) return
    if (runtime && runtime.sessionId === sessionId && runtime.studentId === user.id) {
      return
    }
    if (hydratedSessionIdRef.current === sessionId) {
      return
    }

    let cancelled = false

    const hydrateRuntimeFromServer = async () => {
      await Promise.resolve()
      if (cancelled) return

      const stored = loadPracticeRuntime(sessionId)
      if (stored && stored.studentId === user.id) {
        hydratedSessionIdRef.current = sessionId
        const restoredMode: AnswerInputMode = stored.draftAnswerMode ?? 'voice'
        setRuntime(stored)
        setAnswerInputMode(restoredMode)
        setTranscript(restoredMode === 'voice' ? (stored.draftAnswerText ?? '') : '')
        setVoiceBaselineTranscript(
          restoredMode === 'voice'
            ? (stored.voiceBaselineTranscript ?? stored.draftAnswerText ?? '')
            : '',
        )
        setTextAnswer(restoredMode === 'text' ? (stored.draftAnswerText ?? '') : '')
        setShowBuffer(stored.showBuffer === true && Boolean(stored.draftAnswerText?.trim()))
        setBufferDeadlineTimestamp(stored.bufferDeadlineTimestamp ?? null)
        setIsHydratingRuntime(false)
        return
      }

      setIsHydratingRuntime(true)
      setPageError('')

      try {
        const serverSession = practiceSteps(await practiceService.getSession(sessionId))
        if (cancelled) return

        if (serverSession.studentId && serverSession.studentId !== user.id) {
          setPageError('Phiên luyện tập này thuộc về một tài khoản sinh viên khác.')
          setIsHydratingRuntime(false)
          return
        }

        const hasPendingGradingAnswers = serverSession.answers.some(
          (answer) => answer.status === 'pending' || answer.status === 'grading',
        )
        const isSubmittedFullSession =
          serverSession.practiceMode === 'full_session' &&
          serverSession.status === 'completed' &&
          serverSession.answers.length > 0

        if (
          serverSession.status !== 'in_progress' &&
          !isSubmittedFullSession &&
          !hasPendingGradingAnswers
        ) {
          setPageError(
            'Phiên luyện tập này đã kết thúc hoặc tự động đóng do quá thời gian không tương tác. Vui lòng xem kết quả tại Lịch sử luyện tập.',
          )
          setIsHydratingRuntime(false)
          return
        }

        setSyncedResults(serverSession.answers)

        const hydratedMode =
          serverSession.practiceMode === 'full_session' ? 'FULL_SESSION' : 'PER_QUESTION'
        const sortedAnswers = [...serverSession.answers].sort(
          (left, right) => Date.parse(left.submittedAt) - Date.parse(right.submittedAt),
        )
        const mainAnswers = sortedAnswers.filter((answer) => !answer.isFollowUp)
        const answeredMainQuestionIds = new Set(mainAnswers.map((answer) => answer.questionId))

        const submittedAnswerIdsByQuestion: Record<string, string> = {}
        for (const answer of mainAnswers) {
          submittedAnswerIdsByQuestion[answer.questionId] = answer.answerId
        }

        const drafts = mainAnswers.map((answer) => ({
          questionId: answer.questionId,
          answerText: answer.answerText,
          isFollowUp: false,
          parentAnswerId: null,
          ...(answer.inputModality ? { inputModality: answer.inputModality } : {}),
        }))

        const questions: PracticeQuestion[] = [...serverSession.questions]
        const questionDifficulties: Record<string, PracticeDifficulty> = {}
        let currentQuestionIndex = 0
        let mainQuestionsCompleted = answeredMainQuestionIds.size
        let activeFollowUp: StoredPracticeRuntime['activeFollowUp'] = null
        let pendingAnswerId: string | null = null
        let resolvedAnswer: PracticeAnswerDetail | null = null
        let fullSessionSubmitted = false

        if (hydratedMode === 'FULL_SESSION') {
          const firstUnansweredIndex = questions.findIndex(
            (q) => !answeredMainQuestionIds.has(q.questionId),
          )
          const hasPendingGrading = sortedAnswers.some(
            (a) => a.status === 'pending' || a.status === 'grading',
          )
          if (
            questions.length > 0 &&
            (serverSession.status === 'completed' || firstUnansweredIndex < 0 || hasPendingGrading)
          ) {
            currentQuestionIndex = Math.max(0, questions.length - 1)
            mainQuestionsCompleted = questions.length
            fullSessionSubmitted = true
          } else {
            currentQuestionIndex = firstUnansweredIndex >= 0 ? firstUnansweredIndex : 0
            mainQuestionsCompleted = answeredMainQuestionIds.size
          }
        } else {
          const latestPendingAnswer =
            [...sortedAnswers]
              .reverse()
              .find((a) => a.status === 'pending' || a.status === 'grading') ?? null
          const firstUnansweredIndex = questions.findIndex(
            (q) => !answeredMainQuestionIds.has(q.questionId),
          )
          const lastAnswer = sortedAnswers[sortedAnswers.length - 1] ?? null
          const lastAnswerHasFollowUpChild = lastAnswer
            ? sortedAnswers.some((a) => a.parentAnswerId === lastAnswer.answerId)
            : false

          if (latestPendingAnswer) {
            const pendingIdx = questions.findIndex(
              (q) => q.questionId === latestPendingAnswer.questionId,
            )
            currentQuestionIndex =
              pendingIdx >= 0 ? pendingIdx : Math.max(0, questions.length - 1)
            pendingAnswerId = latestPendingAnswer.answerId
            mainQuestionsCompleted = Math.max(0, answeredMainQuestionIds.size - 1)
            if (latestPendingAnswer.isFollowUp && latestPendingAnswer.parentAnswerId) {
              const parentAnswer = sortedAnswers.find(
                (a) => a.answerId === latestPendingAnswer.parentAnswerId,
              )
              if (parentAnswer?.followUpPrompt?.trim()) {
                activeFollowUp = {
                  questionId: latestPendingAnswer.questionId,
                  prompt: parentAnswer.followUpPrompt.trim(),
                  parentAnswerId: latestPendingAnswer.parentAnswerId,
                }
              }
            }
          } else if (firstUnansweredIndex >= 0) {
            currentQuestionIndex = firstUnansweredIndex
            mainQuestionsCompleted = answeredMainQuestionIds.size
          } else if (
            lastAnswer &&
            lastAnswer.status === 'graded' &&
            lastAnswer.needsFollowUp &&
            lastAnswer.followUpPrompt?.trim() &&
            !lastAnswerHasFollowUpChild
          ) {
            const followUpIdx = questions.findIndex(
              (q) => q.questionId === lastAnswer.questionId,
            )
            currentQuestionIndex =
              followUpIdx >= 0 ? followUpIdx : Math.max(0, questions.length - 1)
            mainQuestionsCompleted = Math.max(0, answeredMainQuestionIds.size - 1)
            activeFollowUp = {
              questionId: lastAnswer.questionId,
              prompt: lastAnswer.followUpPrompt.trim(),
              parentAnswerId: lastAnswer.answerId,
            }
          } else {
            try {
              const nextResponse = await practiceService.getNextQuestion(sessionId, user.id)
              if (cancelled) return
              if (nextResponse.hasMoreQuestions && nextResponse.question) {
                const nextQuestions = toPracticeQuestions(nextResponse.question)
                for (const nextQuestion of nextQuestions) {
                  if (!questions.some((q) => q.questionId === nextQuestion.questionId)) {
                    questions.push(nextQuestion)
                  }
                  questionDifficulties[nextQuestion.questionId] = nextResponse.question.difficulty
                }
                currentQuestionIndex = questions.findIndex(
                  (q) => q.questionId === nextQuestions[0].questionId,
                )
                mainQuestionsCompleted = answeredMainQuestionIds.size
              } else if (questions.length > 0) {
                currentQuestionIndex = questions.length - 1
                mainQuestionsCompleted = answeredMainQuestionIds.size
                resolvedAnswer = lastAnswer?.status === 'graded' ? lastAnswer : null
              }
            } catch {
              if (questions.length > 0) {
                currentQuestionIndex = questions.length - 1
                mainQuestionsCompleted = answeredMainQuestionIds.size
                resolvedAnswer = lastAnswer?.status === 'graded' ? lastAnswer : null
              }
            }
          }
        }

        if (questions.length === 0) {
          setPageError('Không tìm thấy câu hỏi nào trong phiên luyện tập này.')
          setIsHydratingRuntime(false)
          return
        }

        const hydratedExamInputMode = normalizeExamInputMode(serverSession.examInputMode)
        const hydratedRuntime: StoredPracticeRuntime = {
          version: 1,
          sessionId: serverSession.sessionId,
          studentId: serverSession.studentId || user.id,
          transcriptBufferSeconds:
            serverSession.transcriptBufferSeconds > 0
              ? serverSession.transcriptBufferSeconds
              : 60,
          examInputMode: hydratedExamInputMode,
          config: {
            courseId: serverSession.courseId,
            courseCode: serverSession.courseCode,
            academicProgramCode: serverSession.academicProgramCode,
            courseName: serverSession.courseName,
            mode: hydratedMode,
            selectedDifficulties: [],
            questionCount: hydratedMode === 'FULL_SESSION' ? questions.length : null,
            microphoneName: 'Micro mặc định',
            examInputMode: hydratedExamInputMode,
          },
          questions,
          drafts,
          currentQuestionIndex: Math.min(
            Math.max(currentQuestionIndex, 0),
            questions.length - 1,
          ),
          mainQuestionsCompleted,
          questionDifficulties,
          activeFollowUp,
          pendingSubmission: null,
          pendingAnswerId,
          resolvedAnswer,
          submittedAnswerIdsByQuestion,
          fullSessionSubmitted,
          draftAnswerText: '',
          voiceBaselineTranscript: '',
          draftAnswerMode: 'voice',
          showBuffer: false,
          bufferDeadlineTimestamp: null,
        }

        savePracticeRuntime(hydratedRuntime)
        setRuntime(hydratedRuntime)
        if (hydratedExamInputMode === 'VoiceOnly') {
          setAnswerInputMode('voice')
          setTextAnswer('')
        }
        setSessionNotice('')
        toast.info('Đã khôi phục phiên luyện tập đang làm dở từ máy chủ.')
      } catch (hydrateError) {
        if (cancelled) return
        const problem = getErrorInfo(hydrateError)
        setPageError(problem.message)
      } finally {
        if (!cancelled) {
          hydratedSessionIdRef.current = sessionId
          setIsHydratingRuntime(false)
        }
      }
    }

    void hydrateRuntimeFromServer()
    return () => {
      cancelled = true
    }
  }, [runtime, sessionId, user])

  const hasOpenScorecard = Boolean(scorecard)

  useEffect(() => {
    if (isSessionExpired || hasOpenScorecard || isHubConnected) return
    const needsPerQuestionPoll = Boolean(runtime?.pendingAnswerId && !runtime?.resolvedAnswer)
    const needsFullSessionPoll = Boolean(runtime?.fullSessionSubmitted)
    if (!needsPerQuestionPoll && !needsFullSessionPoll) return
    let cancelled = false
    let pollTimer: number | undefined

    const poll = async () => {
      await synchronizeSession()
      if (!cancelled) pollTimer = window.setTimeout(() => void poll(), 3_000)
    }

    pollTimer = window.setTimeout(() => void poll(), 0)
    return () => {
      cancelled = true
      if (pollTimer !== undefined) window.clearTimeout(pollTimer)
    }
  }, [
    hasOpenScorecard,
    isHubConnected,
    isSessionExpired,
    runtime?.fullSessionSubmitted,
    runtime?.pendingAnswerId,
    runtime?.resolvedAnswer,
    synchronizeSession,
  ])

  useEffect(() => {
    if (reconnectVersion <= 0 || isSessionExpired || (mode === 'FULL_SESSION' && hasOpenScorecard)) {
      return
    }
    const syncTimer = window.setTimeout(() => void synchronizeSession(), 0)
    return () => window.clearTimeout(syncTimer)
  }, [hasOpenScorecard, isSessionExpired, mode, reconnectVersion, synchronizeSession])

  useEffect(() => {
    if (
      !runtime?.resolvedAnswer ||
      mode !== 'PER_QUESTION' ||
      isSessionExpired ||
      showGradingComplete ||
      scorecardDismissed ||
      Boolean(pageError)
    ) {
      return
    }
    const result = runtime.resolvedAnswer
    processedAnswerIds.current.add(result.answerId)
    const restoreTimer = window.setTimeout(() => {
      if (isSessionExpiredRef.current || scorecardDismissedRef.current) return
      setLatestResult(result)
      setScorecard(toScorecard(result, allResults))
      setScorecardTitle(result.isFollowUp ? 'Bảng điểm câu hỏi đào sâu' : 'Bảng điểm câu trả lời')
      setShowGradingComplete(false)
      setIsSubmitting(false)
    }, 0)
    return () => window.clearTimeout(restoreTimer)
  }, [
    allResults,
    isSessionExpired,
    mode,
    pageError,
    runtime?.resolvedAnswer,
    scorecardDismissed,
    showGradingComplete,
  ])

  useEffect(() => {
    if (
      mode !== 'PER_QUESTION' ||
      !currentQuestion ||
      showGradingComplete ||
      isSessionExpired ||
      Boolean(pageError) ||
      scorecardDismissed
    ) {
      return
    }
    if (
      (runtime?.pendingAnswerId && !runtime?.resolvedAnswer) ||
      (runtime?.activeFollowUp && !runtime?.resolvedAnswer)
    ) {
      return
    }

    const result = currentGradedResult
    const timer = window.setTimeout(() => {
      if (isSessionExpiredRef.current || scorecardDismissedRef.current) return
      if (!result) {
        if (!runtime?.resolvedAnswer) setScorecard(null)
        return
      }

      setLatestResult(result)
      setScorecard(toScorecard(result, allResults))
      setScorecardTitle(result.isFollowUp ? 'Bảng điểm câu hỏi đào sâu' : 'Bảng điểm câu trả lời')
    }, 0)

    return () => window.clearTimeout(timer)
  }, [
    allResults,
    currentGradedResult,
    currentQuestion,
    isSessionExpired,
    mode,
    pageError,
    runtime?.activeFollowUp,
    runtime?.pendingAnswerId,
    runtime?.resolvedAnswer,
    scorecardDismissed,
    showGradingComplete,
  ])

  useEffect(() => {
    if (!runtime || mode !== 'PER_QUESTION' || !runtime.pendingAnswerId || isSessionExpired) return
    const liveResult = gradingResults.find((item) => item.answerId === runtime.pendingAnswerId)
    const result =
      liveResult ?? allResults.find((item) => item.answerId === runtime.pendingAnswerId)
    if (!result || result.status !== 'graded' || processedAnswerIds.current.has(result.answerId)) {
      return
    }

    const followUpPromptMissing = Boolean(result.needsFollowUp && !result.followUpPrompt?.trim())
    const normalizedResult: PracticeAnswerDetail = followUpPromptMissing
      ? { ...result, needsFollowUp: false, followUpPrompt: null }
      : result

    const resultTimer = window.setTimeout(() => {
      if (
        processedAnswerIds.current.has(normalizedResult.answerId) ||
        isSessionExpiredRef.current
      ) {
        return
      }
      processedAnswerIds.current.add(normalizedResult.answerId)
      setLatestResult(normalizedResult)
      setShowGradingComplete(true)
      setIsSubmitting(false)
      setPageError('')
      scorecardDismissedRef.current = false
      setScorecardDismissed(false)
      pendingSkipFollowUpRef.current = false
      activeResolvedAnswerIdRef.current = normalizedResult.answerId
      updateRuntime((current) => ({
        ...current,
        pendingAnswerId: null,
        resolvedAnswer: normalizedResult,
      }))
      clearScorecardRevealTimer()
      scorecardRevealTimerRef.current = window.setTimeout(() => {
        scorecardRevealTimerRef.current = null
        if (
          isSessionExpiredRef.current ||
          scorecardDismissedRef.current ||
          activeResolvedAnswerIdRef.current !== normalizedResult.answerId
        ) {
          return
        }
        setScorecard(toScorecard(normalizedResult, allResultsRef.current))
        setScorecardTitle(
          normalizedResult.isFollowUp ? 'Bảng điểm câu hỏi đào sâu' : 'Bảng điểm câu trả lời',
        )
        setShowGradingComplete(false)
      }, 900)
    }, 0)
    return () => window.clearTimeout(resultTimer)
  }, [
    allResults,
    clearScorecardRevealTimer,
    gradingResults,
    isSessionExpired,
    mode,
    runtime,
    updateRuntime,
  ])

  useEffect(() => {
    if (!runtime?.pendingAnswerId) return
    const gradingError = gradingErrors.find(
      (item) => item.answerId === runtime.pendingAnswerId || item.answerId === 'unknown',
    )
    if (!gradingError) return
    const errorTimer = window.setTimeout(() => {
      updateRuntime((current) => ({
        ...current,
        pendingAnswerId: null,
        pendingSubmission: null,
      }))
      setIsSubmitting(false)
      setPageError(gradingError.message)
      setSessionNotice(
        'Câu trả lời đã được lưu để chấm bù. Bạn có thể chờ hệ thống hoàn tất chấm hoặc kết thúc phiên.',
      )
    }, 0)
    return () => window.clearTimeout(errorTimer)
  }, [gradingErrors, runtime?.pendingAnswerId, updateRuntime])

  useEffect(() => {
    if (!runtime?.pendingAnswerId || mode !== 'PER_QUESTION') return
    const failedAnswer = syncedResults.find(
      (result) => result.answerId === runtime.pendingAnswerId && result.status === 'failed',
    )
    if (!failedAnswer) return

    const failedTimer = window.setTimeout(() => {
      updateRuntime((current) => ({
        ...current,
        pendingAnswerId: null,
        pendingSubmission: null,
      }))
      setIsSubmitting(false)
      setPageError(
        'Dịch vụ AI chưa chấm được câu trả lời. Bài làm đã được lưu và đang chờ xử lý lại.',
      )
      setSessionNotice(
        'Bạn có thể chờ hệ thống xử lý lại hoặc kết thúc phiên bất kỳ lúc nào.',
      )
    }, 0)
    return () => window.clearTimeout(failedTimer)
  }, [mode, runtime?.pendingAnswerId, syncedResults, updateRuntime])

  useEffect(() => {
    if (
      !runtime?.fullSessionSubmitted ||
      mode !== 'FULL_SESSION' ||
      scorecard ||
      showGradingComplete ||
      isSessionExpired
    ) {
      return
    }
    const terminalResults = selectFullSessionTerminalResults(
      runtime.questions,
      allResults,
      runtime.submittedAnswerIdsByQuestion ?? {},
    )
    if (terminalResults.length < runtime.questions.length) return

    const gradedResults = terminalResults.filter((result) => result.status === 'graded')
    if (gradedResults.length !== runtime.questions.length) {
      const failedTimer = window.setTimeout(
        () =>
          setPageError(
            'Một số câu đang chờ chấm lại do dịch vụ AI tạm thời quá tải. Bài làm đã được lưu an toàn.',
          ),
        0,
      )
      return () => window.clearTimeout(failedTimer)
    }

    const scorecardTimer = window.setTimeout(() => {
      setShowGradingComplete(true)
      setIsSubmitting(false)
      setPageError('')
      clearFullSessionScorecardTimer()
      fullSessionScorecardTimerRef.current = window.setTimeout(() => {
        fullSessionScorecardTimerRef.current = null
        if (isSessionExpiredRef.current || !runtimeRef.current?.fullSessionSubmitted) return
        hasOpenFullSessionScorecardRef.current = true
        setScorecard(toFullSessionScorecard(runtime.sessionId, runtime.questions, gradedResults))
        setScorecardTitle('Bảng điểm tổng kết phiên luyện trọn gói')
        setShowGradingComplete(false)
      }, 900)
    }, 0)
    return () => window.clearTimeout(scorecardTimer)
  }, [
    allResults,
    clearFullSessionScorecardTimer,
    isSessionExpired,
    mode,
    runtime,
    scorecard,
    showGradingComplete,
  ])

  useEffect(() => {
    return () => {
      speechRequestRef.current += 1
      stopSpeechPlayback()
      clearScorecardRevealTimer()
      clearFullSessionScorecardTimer()
    }
  }, [clearFullSessionScorecardTimer, clearScorecardRevealTimer])

  useEffect(() => {
    if (!runtime) return
    const preventAccidentalExit = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', preventAccidentalExit)
    return () => window.removeEventListener('beforeunload', preventAccidentalExit)
  }, [runtime])

  useEffect(() => {
    const gradingIsActive = Boolean(
      !showGradingComplete &&
        ((runtime?.pendingAnswerId && !runtime?.resolvedAnswer) ||
          runtime?.fullSessionSubmitted ||
          runtime?.pendingSubmission),
    )
    if (!gradingIsActive) {
      const resetTimer = window.setTimeout(() => setGradingElapsedSeconds(0), 0)
      return () => window.clearTimeout(resetTimer)
    }

    const startedAt = Date.now()
    const updateElapsedTime = () => {
      setGradingElapsedSeconds(Math.floor((Date.now() - startedAt) / 1_000))
    }
    const initialTimer = window.setTimeout(updateElapsedTime, 0)
    const intervalId = window.setInterval(updateElapsedTime, 1_000)
    return () => {
      window.clearTimeout(initialTimer)
      window.clearInterval(intervalId)
    }
  }, [
    runtime?.fullSessionSubmitted,
    runtime?.pendingAnswerId,
    runtime?.pendingSubmission,
    runtime?.resolvedAnswer,
    showGradingComplete,
  ])

  const recordingStartedAtRef = useRef<number>(0)

  useEffect(() => {
    if (!isRecording) {
      const resetTimer = window.setTimeout(() => setRecordingElapsedSeconds(0), 0)
      return () => window.clearTimeout(resetTimer)
    }

    const updateElapsedTime = () => {
      if (recordingStartedAtRef.current <= 0) return
      setRecordingElapsedSeconds(
        Math.max(0, Math.floor((Date.now() - recordingStartedAtRef.current) / 1_000)),
      )
    }

    const initialTimer = window.setTimeout(updateElapsedTime, 0)
    const intervalId = window.setInterval(updateElapsedTime, 250)
    return () => {
      window.clearTimeout(initialTimer)
      window.clearInterval(intervalId)
    }
  }, [isRecording])

  const handleReadQuestion = () => {
    if (!activePrompt) return
    if (isReadingQuestion) {
      speechRequestRef.current += 1
      stopSpeechPlayback()
      setIsReadingQuestion(false)
      return
    }

    const requestId = ++speechRequestRef.current
    stimulusAudioRef.current?.pause()
    setIsReadingQuestion(true)
    void playNaturalSpeech(
      activePrompt,
      getTtsVoiceForCourse(
        runtime?.config.courseCode,
        runtime?.config.courseName,
        activePrompt,
        runtime?.config.academicProgramCode,
      ),
      0.95,
    ).catch((error: unknown) => {
      if (speechRequestRef.current !== requestId || isSpeechPlaybackCancellation(error)) return
      setPageError(userMessage(error, 'Không thể phát câu hỏi bằng giọng AI. Vui lòng thử lại.'))
    }).finally(() => {
      if (speechRequestRef.current === requestId) setIsReadingQuestion(false)
    })
  }

  const handleRecording = async () => {
    if (
      !runtime ||
      isSessionExpiredRef.current ||
      isSessionExpired ||
      (runtime.config.mode === 'PER_QUESTION' && Boolean(runtime.resolvedAnswer)) ||
      (runtime.config.mode === 'FULL_SESSION' &&
        Boolean(currentQuestion && runtime.submittedAnswerIdsByQuestion?.[currentQuestion.questionId])) ||
      Boolean(runtime.pendingSubmission) ||
      Boolean(runtime.pendingAnswerId && !runtime.resolvedAnswer) ||
      Boolean(runtime.fullSessionSubmitted) ||
      (!isRecording && (isTranscribing || isSubmitting))
    ) {
      return
    }
    setPageError('')
    setBufferError('')
    setBufferWarning('')

    if (!isRecording) {
      speechRequestRef.current += 1
      stopSpeechPlayback()
      stimulusAudioRef.current?.pause()
      setIsReadingQuestion(false)
      setTranscript('')
      setVoiceBaselineTranscript('')
      setBufferDeadlineTimestamp(null)
      setShowBuffer(false)
      setRecordingElapsedSeconds(0)
      setHideRecognizedAnswerHeader(false)
      persistAnswerDraft('', 'voice', false, null, '')
      clearRecorderError()
      segmentPromisesRef.current = []
      try {
        await startRecording()
        recordingStartedAtRef.current = Date.now()
        setSessionNotice('')
      } catch (recordingError) {
        setPageError(getErrorInfo(recordingError).message)
      }
      return
    }

    setIsTranscribing(true)
    setSessionNotice('')
    try {
      const audio = await stopRecording()
      await new Promise<void>((resolve) => window.setTimeout(resolve, 50))
      const recordedSeconds =
        recordingStartedAtRef.current > 0
          ? Math.max(1, Math.round((Date.now() - recordingStartedAtRef.current) / 1_000))
          : 0
      recordingStartedAtRef.current = 0
      const echoTarget = {
        title: currentQuestion?.itemPrompt || activePrompt || currentQuestion?.content || '',
        content: currentQuestion?.itemPrompt || currentQuestion?.content || activePrompt || '',
      }
      const preTranscribedPromises = [...segmentPromisesRef.current]
      segmentPromisesRef.current = []

      let finalTranscript = ''
      let failedChunkCount = 0
      let preFailedCount = 0
      let firstSegmentErrorDetail: string | undefined

      if (preTranscribedPromises.length > 0) {
        const tailBlob = getLastTailBlob ? getLastTailBlob() : audio
        const tailPromise: Promise<SttSegmentOutcome> =
          tailBlob && tailBlob.size >= 2_048
            ? storageService
                .uploadPracticeAudio(tailBlob, {
                  clientTranscript: undefined,
                  vocabularyHint: practiceVocabularyHint,
                  sessionId: runtime.sessionId,
                })
                .then((res): SttSegmentOutcome => ({
                  transcript: res.transcript.trim(),
                  isSilence: false,
                  failed: false,
                }))
                .catch(classifySegmentError)
            : Promise.resolve({ transcript: null, isSilence: true, failed: false })

        const preResults = await Promise.all(preTranscribedPromises)
        const tailResult = await tailPromise
        const preSummary = summarizeSegmentOutcomes(preResults)
        preFailedCount = preSummary.failedCount
        const allSummary = summarizeSegmentOutcomes([...preResults, tailResult])
        failedChunkCount = allSummary.failedCount
        firstSegmentErrorDetail = allSummary.firstErrorDetail ?? preSummary.firstErrorDetail
        finalTranscript = allSummary.validOutcomes
          .map((part) => (part.transcript ?? '').trim())
          .filter((part) => part.length > 0)
          .join(' ')
          .trim()
      }

      if (!finalTranscript && audio.size > 0) {
        try {
          const response = await storageService.uploadPracticeAudio(audio, {
            clientTranscript: undefined,
            vocabularyHint: practiceVocabularyHint,
            sessionId: runtime.sessionId,
          })
          finalTranscript = response.transcript.trim()
          failedChunkCount = preFailedCount
        } catch (fallbackError) {
          if (preFailedCount > 0 && getErrorInfo(fallbackError).status === 422) {
            throw {
              status: 502,
              detail:
                firstSegmentErrorDetail ||
                'Một số đoạn ghi âm (20 giây) gặp lỗi kết nối khi nhận diện giọng nói. Vui lòng thử thu âm lại.',
            }
          }
          throw fallbackError
        }
      } else if (!finalTranscript && preFailedCount > 0) {
        throw {
          status: 502,
          detail:
            firstSegmentErrorDetail ||
            'Không thể nhận diện các đoạn ghi âm vừa rồi do lỗi kết nối. Vui lòng thử thu âm lại.',
        }
      }

      const PICTURE_HALLUCINATION_REGEX =
        /(?:looking\s+at\s+the\s+picture\s*,?\s*i\s+see\s+a\s+family|they\s+are\s+in\s+the\s+kitchen(?:\s+room)?|demonstrate\s+the\s+wearing\s+t-?shirt\s+and\s+jeans)/iu

      if (
        isLikelySilentOrInvalidTranscript(finalTranscript, recordedSeconds) ||
        PICTURE_HALLUCINATION_REGEX.test(finalTranscript) ||
        // Điền khuyết yêu cầu đọc to chính đoạn văn trong đề nên không lọc tiếng vọng.
        (!isClozeQuestion && looksLikeQuestionEcho(finalTranscript, echoTarget))
      ) {
        throw {
          status: 422,
          detail:
            'Không nhận diện được giọng nói hoặc âm thanh quá nhỏ. Vui lòng kiểm tra micro hoặc bấm Thu âm lại để trả lời lại.',
        }
      }
      const nextDeadline = Date.now() + runtime.transcriptBufferSeconds * 1_000
      setVoiceBaselineTranscript(finalTranscript)
      setTranscript(finalTranscript)
      setBufferDeadlineTimestamp(nextDeadline)
      setShowBuffer(true)
      persistAnswerDraft(finalTranscript, 'voice', true, nextDeadline, finalTranscript)
      if (failedChunkCount > 0) {
        const chunkWarning = `Có ${failedChunkCount} đoạn ghi âm (20 giây) gặp lỗi nhận diện giọng nói. Nội dung các đoạn còn lại vẫn được giữ; vui lòng kiểm tra hoặc bấm "Thu âm lại" trước khi nộp.`
        setBufferWarning(chunkWarning)
        setSessionNotice(chunkWarning)
      } else {
        setBufferWarning('')
        setSessionNotice(
          isVoiceOnly
            ? 'Đã bóc băng xong. Hãy kiểm tra nội dung rồi nộp, hoặc bấm Thu âm lại nếu cần.'
            : 'Đã bóc băng xong. Hãy rà soát thuật ngữ trước khi nộp.',
        )
      }
    } catch (uploadError) {
      setPageError(getErrorInfo(uploadError).message)
      setSessionNotice('')
    } finally {
      setIsTranscribing(false)
    }
  }

  const handleRecordingRef = useRef(handleRecording)
  useEffect(() => {
    handleRecordingRef.current = handleRecording
  })

  useEffect(() => {
    if (effectiveAnswerInputMode !== 'voice') return

    const handleSpaceShortcut = (event: KeyboardEvent) => {
      if (shouldIgnoreSpaceShortcut(event)) return

      const answerIsLocked = Boolean(
        isSessionExpiredRef.current ||
          isSessionExpired ||
          (runtime?.config.mode === 'PER_QUESTION' && Boolean(runtime.resolvedAnswer)) ||
          (runtime?.config.mode === 'FULL_SESSION' &&
            Boolean(currentQuestion && runtime?.submittedAnswerIdsByQuestion?.[currentQuestion.questionId])) ||
          runtime?.pendingSubmission ||
          (runtime?.pendingAnswerId && !runtime?.resolvedAnswer) ||
          runtime?.fullSessionSubmitted,
      )
      const gradingIsVisible = showGradingComplete || answerIsLocked
      if (
        isTranscribing ||
        isSubmitting ||
        answerIsLocked ||
        showBuffer ||
        gradingIsVisible ||
        showStopConfirmation ||
        showSettings ||
        Boolean(fullSessionSubmitConfirmation) ||
        Boolean(scorecard)
      ) {
        return
      }

      event.preventDefault()
      void handleRecordingRef.current()
    }

    window.addEventListener('keydown', handleSpaceShortcut)
    return () => window.removeEventListener('keydown', handleSpaceShortcut)
  }, [
    effectiveAnswerInputMode,
    currentQuestion,
    fullSessionSubmitConfirmation,
    isSessionExpired,
    isSubmitting,
    isTranscribing,
    runtime?.config.mode,
    runtime?.fullSessionSubmitted,
    runtime?.pendingAnswerId,
    runtime?.pendingSubmission,
    runtime?.resolvedAnswer,
    runtime?.submittedAnswerIdsByQuestion,
    scorecard,
    showBuffer,
    showGradingComplete,
    showSettings,
    showStopConfirmation,
  ])

  const openStopConfirmation = () => {
    setShowStopConfirmation(true)
  }

  const applyConfirmedSubmission = useCallback(
    async (
      runtimeAtSubmission: StoredPracticeRuntime,
      pendingSubmission: PendingPracticeSubmission,
      answerId: string,
    ) => {
      const questionIndex = runtimeAtSubmission.questions.findIndex(
        (question) => question.questionId === pendingSubmission.questionId,
      )
      if (questionIndex < 0) {
        setIsSubmitting(false)
        setPageError('Không thể đối chiếu câu trả lời với câu hỏi trong phiên hiện tại.')
        return
      }

      if (runtimeAtSubmission.config.mode === 'FULL_SESSION') {
        const currentDraft = {
          questionId: pendingSubmission.questionId,
          answerText: pendingSubmission.answerText,
          isFollowUp: false,
          parentAnswerId: null,
          ...draftModality(
            runtimeAtSubmission.questions[questionIndex],
            runtimeAtSubmission.draftAnswerMode ?? 'voice',
          ),
        }
        const drafts = [
          ...runtimeAtSubmission.drafts.filter(
            (answer) => answer.questionId !== pendingSubmission.questionId,
          ),
          currentDraft,
        ]
        const isLastQuestion = questionIndex >= runtimeAtSubmission.questions.length - 1

        updateRuntime((current) => ({
          ...current,
          drafts: [
            ...current.drafts.filter(
              (answer) => answer.questionId !== pendingSubmission.questionId,
            ),
            currentDraft,
          ],
          currentQuestionIndex: isLastQuestion
            ? current.currentQuestionIndex
            : Math.max(current.currentQuestionIndex, questionIndex + 1),
          mainQuestionsCompleted: Math.max(current.mainQuestionsCompleted, questionIndex + 1),
          pendingSubmission: null,
          draftAnswerText: '',
          voiceBaselineTranscript: '',
          showBuffer: false,
          bufferDeadlineTimestamp: null,
          submittedAnswerIdsByQuestion: {
            ...(current.submittedAnswerIdsByQuestion ?? {}),
            [pendingSubmission.questionId]: answerId,
          },
          fullSessionSubmitted: isLastQuestion || current.fullSessionSubmitted,
        }))
        setShowBuffer(false)
        setBufferDeadlineTimestamp(null)
        setBufferWarning('')
        setTranscript('')
        setVoiceBaselineTranscript('')
        setTextAnswer('')

        if (!isLastQuestion) {
          setSessionNotice('')
          setIsSubmitting(false)
          return
        }

        setSessionNotice(
          `Đã tiếp nhận ${drafts.length} câu trả lời. Đang chờ hoàn tất bảng điểm tổng kết…`,
        )

        try {
          await practiceService.completeSession(
            runtimeAtSubmission.sessionId,
            runtimeAtSubmission.studentId,
          )
        } catch (completeError) {
          let completedOnServer = false
          try {
            const session = practiceSteps(
              await practiceService.getSession(runtimeAtSubmission.sessionId),
            )
            setSyncedResults(session.answers)
            completedOnServer =
              session.status === 'completed' ||
              session.status === 'abandoned' ||
              session.status === 'timed_out'
          } catch {
            // Giữ trạng thái chưa xác nhận khi không thể đọc lại phiên từ backend.
          }
          if (!completedOnServer) {
            setPageError(getErrorInfo(completeError).message)
            setSessionNotice(
              'Các câu trả lời đã được lưu nhưng chưa xác nhận được trạng thái kết thúc phiên. Hãy dùng nút kiểm tra tiến độ để thử lại.',
            )
          }
        } finally {
          setIsSubmitting(false)
        }
        return
      }

      clearScorecardRevealTimer()
      scorecardDismissedRef.current = false
      setScorecardDismissed(false)
      pendingSkipFollowUpRef.current = false
      activeResolvedAnswerIdRef.current = null
      updateRuntime((current) => ({
        ...current,
        pendingSubmission: null,
        pendingAnswerId: answerId,
        resolvedAnswer: null,
        draftAnswerText: '',
        voiceBaselineTranscript: '',
        showBuffer: false,
        bufferDeadlineTimestamp: null,
      }))
      setShowBuffer(false)
      setBufferDeadlineTimestamp(null)
      setBufferWarning('')
      setTranscript('')
      setVoiceBaselineTranscript('')
      setTextAnswer('')
      setSessionNotice('')
    },
    [clearScorecardRevealTimer, updateRuntime],
  )

  const reconcilePendingSubmission = useCallback(
    async (
      runtimeAtSubmission: StoredPracticeRuntime,
      originalErrorMessage?: string,
    ): Promise<'recovered' | 'not_found' | 'unavailable' | 'in_progress'> => {
      const pendingSubmission = runtimeAtSubmission.pendingSubmission
      if (!pendingSubmission) return 'not_found'
      if (submissionRecoveryInFlightRef.current) return 'in_progress'

      submissionRecoveryInFlightRef.current = true
      setIsSubmitting(true)
      let latestAnswers: PracticeAnswerDetail[] | null = null
      let lastReadSucceeded = false
      let lastReadError: unknown = null

      try {
        const recoveryDelays = [0, 750, 1_500]
        for (const delayMs of recoveryDelays) {
          if (delayMs > 0) await waitForRecovery(delayMs)
          try {
            const session = practiceSteps(
              await practiceService.getSession(runtimeAtSubmission.sessionId),
            )
            latestAnswers = session.answers
            lastReadSucceeded = true
            lastReadError = null
            setSyncedResults(session.answers)

            const recoveredAnswer = findRecoveredAnswer(session.answers, pendingSubmission)
            if (recoveredAnswer) {
              await applyConfirmedSubmission(
                runtimeAtSubmission,
                pendingSubmission,
                recoveredAnswer.answerId,
              )
              setPageError('')
              setBufferError('')
              setSessionNotice(
                'Máy chủ đã lưu câu trả lời dù phản hồi xác nhận bị gián đoạn. Không cần nộp lại.',
              )
              return 'recovered'
            }
          } catch (readError) {
            lastReadSucceeded = false
            lastReadError = readError
          }
        }

        if (lastReadSucceeded && latestAnswers) {
          updateRuntime((current) =>
            current.pendingSubmission?.attemptedAt === pendingSubmission.attemptedAt
              ? { ...current, pendingSubmission: null }
              : current,
          )
          setTranscript(pendingSubmission.answerText)
          if (effectiveAnswerInputMode === 'voice') {
            setVoiceBaselineTranscript(pendingSubmission.answerText)
            setBufferDeadlineTimestamp(
              Date.now() + runtimeAtSubmission.transcriptBufferSeconds * 1_000,
            )
            setShowBuffer(true)
          } else {
            setTextAnswer(pendingSubmission.answerText)
            setBufferDeadlineTimestamp(null)
            setShowBuffer(false)
          }
          const message =
            originalErrorMessage ??
            'Máy chủ chưa ghi nhận câu trả lời. Nội dung đã được khôi phục để bạn nộp lại.'
          setBufferError(message)
          setPageError(message)
          setSessionNotice('')
          toast.info('Đã xác minh không có bản ghi trùng cho lần nộp vừa rồi.')
          return 'not_found'
        }

        setShowBuffer(false)
        setBufferDeadlineTimestamp(null)
        setTranscript('')
        setTextAnswer('')
        setPageError(
          lastReadError
            ? getErrorInfo(lastReadError).message
            : 'Chưa thể xác minh trạng thái câu trả lời với máy chủ.',
        )
        setSessionNotice(
          'Chưa xác định được máy chủ đã lưu câu trả lời hay chưa. Không nộp lại; hãy bấm “Xác minh lần nộp” khi kết nối ổn định.',
        )
        return 'unavailable'
      } finally {
        submissionRecoveryInFlightRef.current = false
        setIsSubmitting(false)
      }
    },
    [applyConfirmedSubmission, effectiveAnswerInputMode, updateRuntime],
  )

  useEffect(() => {
    if (!runtime?.pendingSubmission || submissionRequestInFlightRef.current) return
    const runtimeAtRecovery = runtime
    const recoveryTimer = window.setTimeout(() => {
      if (!submissionRequestInFlightRef.current) {
        void reconcilePendingSubmission(runtimeAtRecovery)
      }
    }, 250)
    return () => window.clearTimeout(recoveryTimer)
  }, [reconcilePendingSubmission, runtime])

  useEffect(() => {
    const onOnline = () => {
      if (runtime?.pendingSubmission && !submissionRequestInFlightRef.current) {
        void reconcilePendingSubmission(runtime)
      }
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [reconcilePendingSubmission, runtime])

  const requestFullSessionSubmitConfirmation = (answerText = currentAnswerDraft) => {
    if (
      !runtime ||
      mode !== 'FULL_SESSION' ||
      isSessionExpiredRef.current ||
      isSessionExpired ||
      runtime.fullSessionSubmitted
    ) {
      return
    }

    const normalizedAnswer = answerText.trim()
    const answeredQuestionIds = new Set(
      runtime.drafts
        .filter(
          (answer) =>
            !answer.isFollowUp &&
            answer.answerText.trim().length >= minLengthOf(runtime, answer.questionId),
        )
        .map((answer) => answer.questionId),
    )
    if (normalizedAnswer.length >= minAnswerLength && currentQuestion) {
      answeredQuestionIds.add(currentQuestion.questionId)
    }

    setFullSessionSubmitConfirmation({
      answerText: normalizedAnswer,
      unansweredCount: Math.max(runtime.questions.length - answeredQuestionIds.size, 0),
    })
  }

  const applyVoiceOnlyEnforcement = useCallback(
    (message: string) => {
      setAnswerInputMode('voice')
      setTextAnswer('')
      setBufferError(message)
      setPageError(message)
      setSessionNotice(
        'Môn học áp dụng chế độ chỉ thu giọng nói (VoiceOnly). Vui lòng bấm "Thu âm lại" để ghi âm câu trả lời mới.',
      )
      updateRuntime((current) => ({
        ...current,
        examInputMode: 'VoiceOnly',
        config: {
          ...current.config,
          examInputMode: 'VoiceOnly',
        },
        draftAnswerMode: 'voice',
        pendingSubmission: null,
      }))
    },
    [updateRuntime],
  )

  const submitConfirmedFullSession = async () => {
    if (
      !runtime ||
      !user ||
      !fullSessionSubmitConfirmation ||
      mode !== 'FULL_SESSION' ||
      isSessionExpiredRef.current ||
      isSessionExpired ||
      runtime.fullSessionSubmitted
    ) {
      return
    }

    setIsSubmitting(true)
    setShowGradingComplete(false)
    setBufferError('')
    setBufferWarning('')
    setPageError('')

    const answersByQuestionId = new Map(
      runtime.drafts
        .filter((answer) => !answer.isFollowUp)
        .map((answer) => [answer.questionId, answer.answerText.trim()]),
    )
    const finalAnswer = fullSessionSubmitConfirmation.answerText.trim()
    if (finalAnswer.length >= minAnswerLength && currentQuestion) {
      answersByQuestionId.set(currentQuestion.questionId, finalAnswer)
    }

    const alreadySubmittedMap = runtime.submittedAnswerIdsByQuestion ?? {}
    const drafts = runtime.questions.map((question) => {
      const rawText = answersByQuestionId.get(question.questionId) ?? ''
      const savedModality = runtime.drafts.find(
        (answer) => answer.questionId === question.questionId && !answer.isFollowUp,
      )?.inputModality
      const answerMode =
        question.questionId === currentQuestion?.questionId && finalAnswer.length > 0
          ? effectiveAnswerInputMode
          : savedModality === 'TEXT'
            ? 'text'
            : 'voice'
      return {
        questionId: question.questionId,
        answerText: rawText.length >= minPracticeAnswerLength(question) ? rawText : '',
        isFollowUp: false,
        parentAnswerId: null,
        ...draftModality(question, answerMode),
      }
    })
    const remainingBatchAnswers = drafts
      .filter((answer) => !alreadySubmittedMap[answer.questionId])
      .map((answer) => batchFields(runtime.questions, answer))

    try {
      if (remainingBatchAnswers.length > 0) {
        await practiceService.submitBatchAnswers(runtime.sessionId, {
          studentId: user.id,
          answers: remainingBatchAnswers,
        })
      } else {
        await practiceService.completeSession(runtime.sessionId, user.id)
      }
      updateRuntime((current) => ({
        ...current,
        drafts,
        mainQuestionsCompleted: current.questions.length,
        pendingSubmission: null,
        submittedAnswerIdsByQuestion: {},
        draftAnswerText: '',
        showBuffer: false,
        bufferDeadlineTimestamp: null,
        fullSessionSubmitted: true,
      }))
      setFullSessionSubmitConfirmation(null)
      setShowBuffer(false)
      setBufferDeadlineTimestamp(null)
      setBufferWarning('')
      setTranscript('')
      setTextAnswer('')
      setSessionNotice('')
    } catch (batchError) {
      const problem = getErrorInfo(batchError)
      if (isClosedSessionError(problem)) {
        applyExpiredSessionState(
          problem.message,
          problem.status === 404
            ? 'Phiên luyện tập này không còn tồn tại trên máy chủ. Bạn có thể bấm Kết thúc phiên (X) để tạo phiên mới.'
            : 'Phiên luyện tập đã hết hạn không tương tác. Bạn có thể bấm Kết thúc phiên (X) để tạo phiên mới.',
        )
        return
      }
      if (isVoiceOnlyModeError(batchError)) {
        setFullSessionSubmitConfirmation(null)
        applyVoiceOnlyEnforcement(problem.message)
        setIsSubmitting(false)
        return
      }
      setBufferError(problem.message)
      setPageError(problem.message)
      setSessionNotice('Chưa nộp được bài. Nội dung vẫn được giữ để bạn thử lại.')
      setIsSubmitting(false)
    }
  }

  const handleConfirmSubmit = async (finalText: string) => {
    if (
      !runtime ||
      !currentQuestion ||
      !user ||
      isSubmitting ||
      isSessionExpiredRef.current ||
      isSessionExpired ||
      (mode === 'PER_QUESTION' && Boolean(runtime.resolvedAnswer)) ||
      Boolean(runtime.pendingAnswerId && !runtime.resolvedAnswer) ||
      Boolean(runtime.fullSessionSubmitted) ||
      submissionRequestInFlightRef.current
    ) {
      return
    }
    const rawTrimmed = finalText.trim()
    const isFullSessionFinalBlankSkip =
      mode === 'FULL_SESSION' &&
      runtime.currentQuestionIndex >= runtime.questions.length - 1 &&
      rawTrimmed.length === 0
    const voiceBaseline = voiceBaselineTranscript.trim()
    const savedVoiceDraft =
      runtime.drafts
        .find((answer) => answer.questionId === currentQuestion.questionId && !answer.isFollowUp)
        ?.answerText.trim() ?? ''
    if (isVoiceOnly && !isFullSessionFinalBlankSkip) {
      const verifiedVoiceText =
        voiceBaseline.length >= minAnswerLength ? voiceBaseline : savedVoiceDraft
      if (verifiedVoiceText.length < minAnswerLength) {
        const validationMessage =
          'Môn học áp dụng chế độ chỉ thu giọng nói (VoiceOnly). Vui lòng ghi âm câu trả lời trước khi nộp.'
        setBufferError(validationMessage)
        setPageError(validationMessage)
        return
      }
    }
    const normalizedAnswer =
      isVoiceOnly && !isFullSessionFinalBlankSkip && voiceBaseline.length >= minAnswerLength
        ? voiceBaseline
        : rawTrimmed
    if (
      mode === 'FULL_SESSION' &&
      runtime.currentQuestionIndex >= runtime.questions.length - 1
    ) {
      if (normalizedAnswer.length > 0 && normalizedAnswer.length < minAnswerLength) {
        const validationMessage = `Câu trả lời cần tối thiểu ${minAnswerLength} ký tự trước khi xác nhận nộp.`
        setBufferError(validationMessage)
        if (effectiveAnswerInputMode === 'text') setPageError(validationMessage)
        return
      }
      requestFullSessionSubmitConfirmation(normalizedAnswer)
      return
    }
    if (normalizedAnswer.length < minAnswerLength) {
      const validationMessage = isClozeQuestion
        ? 'Hãy điền ít nhất một ô trống trước khi nộp.'
        : `Câu trả lời cần ít nhất ${minAnswerLength} ký tự trước khi nộp.`
      setBufferError(validationMessage)
      if (effectiveAnswerInputMode === 'text') setPageError(validationMessage)
      return
    }
    if (runtime.pendingSubmission) {
      const pendingMessage =
        'Lần nộp trước đang được xác minh. Không nộp lại để tránh tạo câu trả lời trùng.'
      setBufferError(pendingMessage)
      if (effectiveAnswerInputMode === 'text') setPageError(pendingMessage)
      return
    }
    setIsSubmitting(true)
    setShowGradingComplete(false)
    setBufferError('')
    setBufferWarning('')
    setPageError('')

    if (mode === 'FULL_SESSION') {
      const currentDraft = {
        questionId: currentQuestion.questionId,
        answerText: normalizedAnswer,
        isFollowUp: false,
        parentAnswerId: null,
        ...draftModality(currentQuestion, effectiveAnswerInputMode),
      }
      const drafts = [
        ...runtime.drafts.filter((answer) => answer.questionId !== currentQuestion.questionId),
        currentDraft,
      ]
      const nextIndex = Math.min(runtime.currentQuestionIndex + 1, runtime.questions.length - 1)
      let savedAnswerId = runtime.submittedAnswerIdsByQuestion?.[currentQuestion.questionId] ?? ''
      let persistedOnServer = Boolean(savedAnswerId)

      // Gửi dần câu vừa xác nhận lên BE để bảo toàn dữ liệu & làm mới LastActivityAt (chống quá hạn 5 phút ở chế độ Trọn gói).
      if (!persistedOnServer) {
        try {
          const savedResponse = await practiceService.submitAnswer(runtime.sessionId, {
            ...answerFields(currentQuestion, effectiveAnswerInputMode),
            studentId: user.id,
            answerText: normalizedAnswer,
            isFollowUp: false,
            parentAnswerId: null,
          })
          savedAnswerId = savedResponse.answerId || `submitted:${currentQuestion.questionId}`
          persistedOnServer = true
        } catch (progressiveError) {
          const problem = getErrorInfo(progressiveError)
          if (isClosedSessionError(problem)) {
            applyExpiredSessionState(
              problem.message,
              problem.status === 404
                ? 'Phiên luyện tập này không còn tồn tại trên máy chủ. Hãy tạo phiên mới.'
                : 'Phiên luyện tập đã hết hạn không tương tác. Các câu đã lưu trước đó vẫn được bảo toàn.',
            )
            return
          }
          if (isVoiceOnlyModeError(progressiveError)) {
            applyVoiceOnlyEnforcement(problem.message)
            setIsSubmitting(false)
            return
          }
          if (problem.status === 409) {
            savedAnswerId = `submitted:${currentQuestion.questionId}`
            persistedOnServer = true
          }
          // Nếu lỗi mạng tạm thời, vẫn lưu cục bộ vào drafts để nộp lại ở bước chốt phiên.
        }
      }

      updateRuntime((current) => ({
        ...current,
        drafts,
        currentQuestionIndex: nextIndex,
        mainQuestionsCompleted: Math.max(current.mainQuestionsCompleted, drafts.length),
        submittedAnswerIdsByQuestion: persistedOnServer
          ? {
              ...(current.submittedAnswerIdsByQuestion ?? {}),
              [currentQuestion.questionId]: savedAnswerId,
            }
          : (current.submittedAnswerIdsByQuestion ?? {}),
        draftAnswerText: '',
        voiceBaselineTranscript: '',
        showBuffer: false,
        bufferDeadlineTimestamp: null,
      }))
      setShowBuffer(false)
      setBufferDeadlineTimestamp(null)
      setBufferWarning('')
      setTranscript('')
      setVoiceBaselineTranscript('')
      setTextAnswer('')
      setIsSubmitting(false)
      setSessionNotice(
        persistedOnServer
          ? `Đã lưu an toàn câu ${drafts.length}/${runtime.questions.length} lên máy chủ. Tiếp tục câu kế tiếp.`
          : `Đã lưu cục bộ câu ${drafts.length}/${runtime.questions.length}. Tiếp tục câu kế tiếp.`,
      )
      return
    }

    const activeFollowUpAtSubmission = runtime.activeFollowUp
    const knownAnswerIds = new Set(allResults.map((answer) => answer.answerId))
    for (const answerId of Object.values(runtime.submittedAnswerIdsByQuestion ?? {})) {
      knownAnswerIds.add(answerId)
    }
    if (runtime.pendingAnswerId) knownAnswerIds.add(runtime.pendingAnswerId)
    if (runtime.resolvedAnswer) knownAnswerIds.add(runtime.resolvedAnswer.answerId)

    const pendingSubmission: PendingPracticeSubmission = {
      questionId: currentQuestion.questionId,
      answerText: normalizedAnswer,
      isFollowUp: Boolean(activeFollowUpAtSubmission),
      parentAnswerId: activeFollowUpAtSubmission?.parentAnswerId ?? null,
      attemptedAt: new Date().toISOString(),
      knownAnswerIds: [...knownAnswerIds],
    }
    const runtimeAtSubmission: StoredPracticeRuntime = {
      ...runtime,
      pendingSubmission,
    }
    savePracticeRuntime(runtimeAtSubmission)
    setRuntime(runtimeAtSubmission)
    submissionRequestInFlightRef.current = true

    try {
      const response = await practiceService.submitAnswer(runtime.sessionId, {
        ...answerFields(currentQuestion, effectiveAnswerInputMode),
        studentId: user.id,
        answerText: normalizedAnswer,
        isFollowUp: pendingSubmission.isFollowUp,
        parentAnswerId: pendingSubmission.parentAnswerId,
      })
      submissionRequestInFlightRef.current = false
      await applyConfirmedSubmission(runtimeAtSubmission, pendingSubmission, response.answerId)
    } catch (submitError) {
      submissionRequestInFlightRef.current = false
      const problem = getErrorInfo(submitError)
      if (isClosedSessionError(problem)) {
        applyExpiredSessionState(
          problem.message,
          problem.status === 404
            ? 'Phiên luyện tập này không còn tồn tại trên máy chủ. Hãy tạo phiên mới.'
            : 'Phiên đã hết hạn do không có tương tác. Hãy tạo phiên mới.',
        )
        return
      }

      if (isVoiceOnlyModeError(submitError)) {
        applyVoiceOnlyEnforcement(problem.message)
        setIsSubmitting(false)
        return
      }

      await reconcilePendingSubmission(runtimeAtSubmission, problem.message)
    }
  }

  const handleFinalFullSessionSubmit = () => {
    if (!runtime || mode !== 'FULL_SESSION') {
      return
    }

    requestFullSessionSubmitConfirmation()
  }

  const completeAndExit = useCallback(async () => {
    if (!runtime || isCompleting) return
    clearScorecardRevealTimer()
    clearFullSessionScorecardTimer()
    pendingSkipFollowUpRef.current = false
    hasOpenFullSessionScorecardRef.current = false
    activeResolvedAnswerIdRef.current = null
    setShowGradingComplete(false)
    setIsCompleting(true)
    setPageError('')
    try {
      if (user && !(runtime.config.mode === 'FULL_SESSION' && runtime.fullSessionSubmitted)) {
        const alreadySubmittedMap = runtime.submittedAnswerIdsByQuestion ?? {}
        const validUnsentDrafts =
          runtime.config.mode === 'FULL_SESSION'
            ? runtime.drafts
                .filter(
                  (answer) =>
                    !answer.isFollowUp &&
                    !alreadySubmittedMap[answer.questionId] &&
                    answer.answerText.trim().length >= minLengthOf(runtime, answer.questionId),
                )
                .map((answer) => ({
                  ...answer,
                  answerText: answer.answerText.trim(),
                }))
            : []
        if (validUnsentDrafts.length > 0) {
          try {
            await practiceService.submitBatchAnswers(runtime.sessionId, {
              studentId: user.id,
              answers: validUnsentDrafts.map((answer) => batchFields(runtime.questions, answer)),
            })
          } catch {
            // Tiếp tục đóng phiên kể cả khi batch đã nộp hoặc phiên đã đóng.
          }
        }
        await practiceService.completeSession(runtime.sessionId, user.id)
      }
    } catch {
      // Cho phép thoát phiên dứt điểm ngay cả khi phiên trên máy chủ đã hết hạn (410), không tồn tại (404) hoặc dịch vụ tạm lỗi.
    } finally {
      clearScorecardRevealTimer()
      clearFullSessionScorecardTimer()
      cancelRecording()
      stopSpeechPlayback()
      removePracticeRuntime(runtime.sessionId)
      setIsCompleting(false)
      setShowStopConfirmation(false)
      navigate('/practice', { replace: true })
    }
  }, [
    cancelRecording,
    clearFullSessionScorecardTimer,
    clearScorecardRevealTimer,
    isCompleting,
    navigate,
    runtime,
    user,
  ])

  const moveAfterScorecard = async (skipFollowUp?: boolean) => {
    const targetResult = latestResult ?? runtime?.resolvedAnswer ?? null
    if (!runtime || !targetResult || mode !== 'PER_QUESTION' || isTransitioningRef.current) {
      return
    }
    const effectiveSkipFollowUp = skipFollowUp ?? pendingSkipFollowUpRef.current
    pendingSkipFollowUpRef.current = effectiveSkipFollowUp
    isTransitioningRef.current = true
    clearScorecardRevealTimer()

    setPageError('')
    setBufferWarning('')

    const trimmedFollowUpPrompt = targetResult.followUpPrompt?.trim() ?? ''
    if (!effectiveSkipFollowUp && targetResult.needsFollowUp && trimmedFollowUpPrompt) {
      const parentAnswerId = targetResult.answerId
      pendingSkipFollowUpRef.current = false
      scorecardDismissedRef.current = false
      setScorecardDismissed(false)
      activeResolvedAnswerIdRef.current = null
      updateRuntime((current) => ({
        ...current,
        activeFollowUp: {
          questionId: targetResult.questionId,
          prompt: trimmedFollowUpPrompt,
          parentAnswerId,
        },
        pendingAnswerId: null,
        resolvedAnswer: null,
        draftAnswerText: '',
        voiceBaselineTranscript: '',
      }))
      setScorecard(null)
      setTranscript('')
      setVoiceBaselineTranscript('')
      setTextAnswer('')
      setLatestResult(null)
      setSessionNotice('AI yêu cầu một câu hỏi đào sâu trước khi chuyển sang câu chính tiếp theo.')
      isTransitioningRef.current = false
      return
    }

    const completedQuestions = runtime.mainQuestionsCompleted + 1

    const nextItem = runtime.questions[runtime.currentQuestionIndex + 1]
    if (nextItem?.parentQuestionId && nextItem.parentQuestionId === currentQuestion?.parentQuestionId) {
      // Còn ý con của cùng ngữ liệu thì làm tiếp, chưa xin câu mới từ máy chủ.
      pendingSkipFollowUpRef.current = false
      scorecardDismissedRef.current = false
      setScorecardDismissed(false)
      activeResolvedAnswerIdRef.current = null
      updateRuntime((current) => ({
        ...current,
        currentQuestionIndex: current.currentQuestionIndex + 1,
        mainQuestionsCompleted: completedQuestions,
        activeFollowUp: null,
        pendingAnswerId: null,
        resolvedAnswer: null,
        draftAnswerText: '',
        voiceBaselineTranscript: '',
      }))
      setScorecard(null)
      setTranscript('')
      setVoiceBaselineTranscript('')
      setTextAnswer('')
      setLatestResult(null)
      setSessionNotice('')
      isTransitioningRef.current = false
      return
    }

    setIsSubmitting(true)
    try {
      const response = await practiceService.getNextQuestion(runtime.sessionId, user?.id)
      if (!response.hasMoreQuestions || !response.question) {
        const exhaustedMessage =
          response.message ?? 'Kho câu hỏi phù hợp cho phiên luyện tập này đã hết.'
        setSessionNotice(exhaustedMessage)
        await completeAndExit()
        return
      }

      const nextQuestions = toPracticeQuestions(response.question)
      pendingSkipFollowUpRef.current = false
      scorecardDismissedRef.current = false
      setScorecardDismissed(false)
      activeResolvedAnswerIdRef.current = null
      updateRuntime((current) => ({
        ...current,
        questions: [...current.questions, ...nextQuestions],
        currentQuestionIndex: current.questions.length,
        mainQuestionsCompleted: completedQuestions,
        activeFollowUp: null,
        pendingAnswerId: null,
        resolvedAnswer: null,
        draftAnswerText: '',
        voiceBaselineTranscript: '',
        questionDifficulties: {
          ...current.questionDifficulties,
          ...Object.fromEntries(
            nextQuestions.map((question) => [question.questionId, response.question!.difficulty]),
          ),
        },
      }))
      setScorecard(null)
      setTranscript('')
      setVoiceBaselineTranscript('')
      setTextAnswer('')
      setLatestResult(null)
      setSessionNotice('')
    } catch (nextError) {
      const problem = getErrorInfo(nextError)
      if (isClosedSessionError(problem)) {
        applyExpiredSessionState(
          problem.message,
          problem.status === 404
            ? 'Phiên luyện tập này không còn tồn tại trên máy chủ. Bạn có thể bấm Kết thúc phiên luyện tập để quay lại.'
            : 'Phiên luyện tập đã hết hạn do quá thời gian không tương tác. Bạn có thể bấm Kết thúc phiên luyện tập để tạo phiên mới.',
        )
      } else {
        setPageError(problem.message)
        setSessionNotice(
          'Chưa thể bốc câu tiếp theo. Bảng điểm được giữ nguyên để bạn thử lại.',
        )
      }
    } finally {
      setIsSubmitting(false)
      isTransitioningRef.current = false
    }
  }

  const handleReopenResolvedScorecard = () => {
    const targetResult = runtime?.resolvedAnswer ?? latestResult
    if (!targetResult) return
    scorecardDismissedRef.current = false
    setScorecardDismissed(false)
    setLatestResult(targetResult)
    setScorecard(toScorecard(targetResult, allResults))
    setScorecardTitle(
      targetResult.isFollowUp ? 'Bảng điểm câu hỏi đào sâu' : 'Bảng điểm câu trả lời',
    )
  }

  /** Điền khuyết mở lại đúng cách đã trả lời; dạng khác theo quy tắc của loại câu. */
  const storedAnswerMode = (
    question: PracticeQuestion | undefined,
    drafts: StoredPracticeRuntime['drafts'],
  ): AnswerInputMode => {
    const saved = drafts.find(
      (answer) => answer.questionId === question?.questionId && !answer.isFollowUp,
    )?.inputModality
    const preferred =
      question?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && saved
        ? saved === 'TEXT'
          ? 'text'
          : 'voice'
        : answerInputMode
    return resolvePracticeMode(question, preferred, isVoiceOnlyCourse)
  }

  const switchAnswerMode = (nextMode: AnswerInputMode) => {
    if (isInputModeLocked || nextMode === effectiveAnswerInputMode) return
    stopSpeechPlayback()
    if (isRecording) cancelRecording()
    setHideRecognizedAnswerHeader(false)
    setAnswerInputMode(nextMode)
    setShowBuffer(false)
    setBufferDeadlineTimestamp(null)
    setPageError('')
    setBufferError('')
    persistAnswerDraft(nextMode === 'voice' ? transcript : textAnswer, nextMode, false, null)
  }

  const refreshStimulusAudio = async () => {
    if (!runtime || !currentQuestion || isRefreshingAudio) return
    const parentId = currentQuestion.parentQuestionId ?? currentQuestion.questionId
    setIsRefreshingAudio(true)
    try {
      const session = await practiceService.getSession(runtime.sessionId)
      const freshUrl = session.questions.find(
        (question) => question.questionId === parentId,
      )?.audioPreviewUrl
      if (!freshUrl) throw new Error('Máy chủ chưa trả được audio của câu hỏi này. Vui lòng thử lại.')
      updateRuntime((current) => ({
        ...current,
        questions: current.questions.map((question) =>
          (question.parentQuestionId ?? question.questionId) === parentId
            ? { ...question, audioPreviewUrl: freshUrl }
            : question,
        ),
      }))
      setFailedAudioUrl(null)
    } catch (audioError) {
      setPageError(getErrorInfo(audioError).message)
    } finally {
      setIsRefreshingAudio(false)
    }
  }

  const handlePreviousQuestion = () => {
    if (
      !runtime ||
      !user ||
      mode !== 'FULL_SESSION' ||
      runtime.currentQuestionIndex <= 0 ||
      isSessionExpiredRef.current ||
      isSessionExpired ||
      isRecording ||
      isTranscribing ||
      isSubmitting ||
      showBuffer ||
      runtime.pendingSubmission ||
      runtime.pendingAnswerId ||
      runtime.fullSessionSubmitted ||
      runtime.activeFollowUp ||
      isCompleting ||
      isTransitioningRef.current
    ) {
      return
    }

    const currentQuestionId = runtime.questions[runtime.currentQuestionIndex]?.questionId
    if (currentQuestionId && currentAnswerDraft.trim()) {
      transientDraftsRef.current[currentQuestionId] = currentAnswerDraft
    }

    const previousIndex = runtime.currentQuestionIndex - 1
    const previousQuestionId = runtime.questions[previousIndex]?.questionId
    if (!previousQuestionId) return

    const nextDrafts =
      mode === 'FULL_SESSION' && currentQuestionId && currentAnswerDraft.trim()
        ? [
            ...runtime.drafts.filter((answer) => answer.questionId !== currentQuestionId),
            {
              questionId: currentQuestionId,
              answerText: currentAnswerDraft,
              isFollowUp: false,
              parentAnswerId: null,
              ...draftModality(runtime.questions[runtime.currentQuestionIndex], effectiveAnswerInputMode),
            },
          ]
        : runtime.drafts
    const previousMode = storedAnswerMode(runtime.questions[previousIndex], nextDrafts)
    const previousAnswerText = findStoredQuestionAnswer(
      { ...runtime, drafts: nextDrafts },
      previousQuestionId,
      allResults,
      transientDraftsRef.current,
    )
    const nextRuntime: StoredPracticeRuntime = {
      ...runtime,
      drafts: nextDrafts,
      currentQuestionIndex: previousIndex,
      activeFollowUp: null,
      pendingAnswerId: null,
      resolvedAnswer: null,
      draftAnswerText: previousAnswerText,
      voiceBaselineTranscript: previousMode === 'voice' ? previousAnswerText : '',
      draftAnswerMode: previousMode,
      showBuffer: false,
      bufferDeadlineTimestamp: null,
    }

    isTransitioningRef.current = true
    savePracticeRuntime(nextRuntime)
    setRuntime(nextRuntime)
    setShowBuffer(false)
    setBufferDeadlineTimestamp(null)
    setAnswerInputMode(previousMode)
    setTranscript(previousMode === 'voice' ? previousAnswerText : '')
    setVoiceBaselineTranscript(previousMode === 'voice' ? previousAnswerText : '')
    setTextAnswer(previousMode === 'text' ? previousAnswerText : '')
    setScorecard(null)
    setLatestResult(null)
    setPageError('')
    setBufferError('')
    setBufferWarning('')
    setHideRecognizedAnswerHeader(false)
    setSessionNotice('')
    isTransitioningRef.current = false
  }

  const handleSkipQuestion = async () => {
    if (
      !runtime ||
      !user ||
      mode !== 'FULL_SESSION' ||
      isSessionExpiredRef.current ||
      isSessionExpired ||
      isRecording ||
      isSubmitting ||
      showBuffer ||
      runtime.pendingSubmission ||
      runtime.fullSessionSubmitted ||
      isTransitioningRef.current
    ) {
      return
    }

    isTransitioningRef.current = true
    setPageError('')
    setBufferWarning('')
    setSessionNotice('')

    try {
      const currentQuestionId = runtime.questions[runtime.currentQuestionIndex]?.questionId
      const shouldPreserveCurrentDraft =
        Boolean(currentQuestionId) &&
        !isCurrentFullSessionQuestionPersisted &&
        Boolean(currentAnswerDraft.trim())
      if (shouldPreserveCurrentDraft && currentQuestionId) {
        transientDraftsRef.current[currentQuestionId] = currentAnswerDraft
      }

      const nextDrafts =
        shouldPreserveCurrentDraft && currentQuestionId
          ? [
              ...runtime.drafts.filter((answer) => answer.questionId !== currentQuestionId),
              {
                questionId: currentQuestionId,
                answerText: currentAnswerDraft,
                isFollowUp: false,
                parentAnswerId: null,
                ...draftModality(
                  runtime.questions[runtime.currentQuestionIndex],
                  effectiveAnswerInputMode,
                ),
              },
            ]
          : runtime.drafts

      const nextIndex = runtime.currentQuestionIndex + 1
      if (nextIndex >= runtime.questions.length) {
        requestFullSessionSubmitConfirmation('')
        return
      }

      const nextQuestionId = runtime.questions[nextIndex]?.questionId ?? ''
      const nextMode = storedAnswerMode(runtime.questions[nextIndex], nextDrafts)
      const nextAnswerText = nextQuestionId
        ? findStoredQuestionAnswer(
            { ...runtime, drafts: nextDrafts },
            nextQuestionId,
            allResults,
            transientDraftsRef.current,
          )
        : ''

      updateRuntime((current) => ({
        ...current,
        drafts: nextDrafts,
        currentQuestionIndex: nextIndex,
        activeFollowUp: null,
        pendingAnswerId: null,
        resolvedAnswer: null,
        draftAnswerText: nextAnswerText,
        voiceBaselineTranscript: nextMode === 'voice' ? nextAnswerText : '',
        draftAnswerMode: nextMode,
        showBuffer: false,
        bufferDeadlineTimestamp: null,
      }))

      setScorecard(null)
      setAnswerInputMode(nextMode)
      setTranscript(nextMode === 'voice' ? nextAnswerText : '')
      setVoiceBaselineTranscript(nextMode === 'voice' ? nextAnswerText : '')
      setTextAnswer(nextMode === 'text' ? nextAnswerText : '')
      setHideRecognizedAnswerHeader(false)
      setLatestResult(null)
    } catch (skipError) {
      setPageError(getErrorInfo(skipError).message)
    } finally {
      setIsSubmitting(false)
      isTransitioningRef.current = false
    }
  }

  if (isHydratingRuntime && sessionId && user) {
    return (
      <section className="mx-auto mt-12 max-w-xl overflow-hidden rounded-[22px] border border-[#9EB7D2] bg-white text-center shadow-[0_18px_48px_rgba(31,61,105,0.09)]">
        <div className="bg-[linear-gradient(135deg,#f4fbfd,#BDE8F5)] px-6 py-8">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-white text-[#1C4D8D] shadow-[0_10px_28px_rgba(28,77,141,0.12)]">
            <LoaderCircle className="size-7 animate-spin motion-reduce:animate-none" />
          </span>
          <div className="mt-4">
            <h1 className="text-xl font-bold text-[#0F2854]">Đang khôi phục phiên luyện tập…</h1>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#1E3A5F]">
              Hệ thống đang đồng bộ danh sách câu hỏi và tiến độ làm bài từ máy chủ.
            </p>
          </div>
        </div>
      </section>
    )
  }

  if (!runtime || !sessionId || !currentQuestion || !user || runtime.studentId !== user.id) {
    return (
      <section className="mx-auto mt-12 max-w-xl overflow-hidden rounded-[22px] border border-[#efcbd1] bg-white text-center shadow-[0_18px_48px_rgba(31,61,105,0.09)]">
        <div className="bg-[linear-gradient(135deg,#fff8f9,#BDE8F5)] px-6 py-8">
          <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-white text-[#b8344b] shadow-[0_10px_28px_rgba(211,72,95,0.12)]">
            <AlertCircle className="size-7" />
          </span>
          <div className="mt-4">
            <h1 className="text-xl font-bold text-[#0F2854]">Không thể mở phiên luyện tập</h1>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#1E3A5F]">
              {pageError || runtimeIssue || 'Dữ liệu phiên luyện tập không đầy đủ hoặc đã bị xóa.'}
            </p>
          </div>
        </div>
        <div className="border-t border-[#9EB7D2] bg-white p-4">
          <button
            type="button"
            onClick={() => navigate('/practice')}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-5 text-sm font-bold text-white shadow-[0_10px_24px_rgba(36,94,234,0.2)] transition duration-200 hover:-translate-y-0.5 hover:bg-[#0F2854] hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] motion-reduce:transform-none"
          >
            <ArrowLeft className="size-4" /> Tạo phiên mới
          </button>
        </div>
      </section>
    )
  }

  const isVerifyingSubmission = Boolean(runtime.pendingSubmission)
  const isWaitingForGrade = Boolean(
    (runtime.pendingAnswerId && !runtime.resolvedAnswer) || runtime.fullSessionSubmitted,
  )
  const isResolvedPerQuestion = mode === 'PER_QUESTION' && Boolean(runtime.resolvedAnswer)
  const isCurrentFullSessionQuestionPersisted =
    mode === 'FULL_SESSION' &&
    Boolean(currentQuestion && runtime.submittedAnswerIdsByQuestion?.[currentQuestion.questionId])
  const isAnswerLocked =
    isVerifyingSubmission || isWaitingForGrade || isSessionExpired || isResolvedPerQuestion
  const currentAnswerDraft = effectiveAnswerInputMode === 'voice' ? transcript : textAnswer
  const showGradingCard =
    showGradingComplete ||
    isWaitingForGrade ||
    Boolean(isSubmitting && (runtime?.pendingSubmission || runtime?.fullSessionSubmitted))
  const isGradingActive = showGradingCard && !showGradingComplete
  const isLongGrading = isGradingActive && gradingElapsedSeconds >= 10
  const isFinalFullSessionQuestion =
    mode === 'FULL_SESSION' && runtime.currentQuestionIndex >= runtime.questions.length - 1
  const isInputModeLocked =
    isRecording ||
    isTranscribing ||
    isSubmitting ||
    isAnswerLocked ||
    isCurrentFullSessionQuestionPersisted ||
    showBuffer ||
    showGradingCard

  const canSubmitCurrentAnswer =
    currentAnswerDraft.trim().length >= minAnswerLength &&
    !isSubmitting &&
    !isAnswerLocked &&
    !isCurrentFullSessionQuestionPersisted &&
    !showGradingCard
  const showSignalRFallbackBanner =
    mode === 'PER_QUESTION' && (hubStatus === 'offline' || hubStatus === 'reconnecting')
  const totalMainQuestions = mode === 'FULL_SESSION' ? runtime.questions.length : null
  const completedMainQuestions = runtime.mainQuestionsCompleted
  const progressPercentage = totalMainQuestions
    ? Math.round((completedMainQuestions / totalMainQuestions) * 100)
    : 0
  const modeLabel = mode === 'PER_QUESTION' ? 'Luyện từng câu' : 'Luyện trọn gói · Tăng dần độ khó'
  const reviewHint = isSessionExpired
    ? 'Phiên luyện tập đã hết hạn hoặc không còn tồn tại. Vui lòng đóng để tạo phiên mới.'
    : isResolvedPerQuestion
      ? 'Câu hỏi đã được chấm điểm. Hãy xem lại bảng điểm hoặc chuyển sang câu tiếp theo.'
      : isVerifyingSubmission
    ? 'Chưa xác định được máy chủ đã nhận câu trả lời hay chưa. Không nộp lại để tránh trùng dữ liệu.'
    : isWaitingForGrade
      ? 'Vui lòng chờ hệ thống hoàn tất chấm điểm.'
      : currentAnswerDraft.trim().length < minAnswerLength
        ? effectiveAnswerInputMode === 'voice'
          ? 'Hãy ghi âm câu trả lời trước khi chuyển sang bước rà soát.'
          : `Câu trả lời cần ít nhất ${minAnswerLength} ký tự trước khi chuyển sang bước rà soát.`
        : effectiveAnswerInputMode === 'voice'
          ? isVoiceOnly
            ? 'Chế độ chỉ thu giọng nói — kiểm tra lại bản bóc băng rồi xác nhận nộp, hoặc ghi âm lại nếu cần.'
            : `Bạn có ${runtime.transcriptBufferSeconds} giây để hiệu đính trước khi nộp.`
          : 'Nội dung sẽ được gửi trực tiếp để AI chấm sau khi bạn xác nhận.'

  return (
    <div
      onMouseDown={(event) => {
        backdropPointerDownInsideRef.current = event.target !== event.currentTarget
      }}
      onPointerDown={(event) => {
        backdropPointerDownInsideRef.current = event.target !== event.currentTarget
      }}
      onClick={(event) => {
        const startedInside = backdropPointerDownInsideRef.current
        backdropPointerDownInsideRef.current = false
        if (startedInside) return
        if (
          event.target === event.currentTarget &&
          !isCompleting &&
          !isRecording &&
          !isSubmitting &&
          !isTranscribing
        ) {
          openStopConfirmation()
        }
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-[#6f8099]/70 p-3 font-sans text-[#0F2854] sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="practice-session-title"
        className="flex h-[min(695px,calc(100dvh-3rem))] max-h-[calc(100dvh-3rem)] w-full max-w-7xl flex-col overflow-hidden rounded-[28px] border border-[#9EB7D2] bg-white shadow-[0_24px_60px_rgba(16,32,61,0.22)]"
      >
      <section
        className={cn(
          ds.banner,
          'shrink-0 rounded-none border-x-0 border-t-0 px-3 py-2.5 text-white shadow-none sm:px-5 sm:py-3',
        )}
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              'linear-gradient(rgba(255,255,255,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.08) 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
        <div className="pointer-events-none absolute -bottom-32 left-[38%] size-72 rounded-full bg-[#7357ff]/9 blur-3xl" />

        <div className="relative z-10">
          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-xs font-bold tracking-[0.08em] text-[#BDE8F5] uppercase">
                {runtime.config.courseCode}
              </p>
              <h1
                id="practice-session-title"
                className="mt-0.5 truncate text-sm font-bold text-white sm:text-base"
              >
                {runtime.config.courseName}
              </h1>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                role="status"
                aria-live="polite"
                  className="hidden items-center gap-1.5 text-xs font-semibold text-[#E2F1FA]"
              >
                {hubStatus === 'connected' ? (
                  <Wifi className="size-3.5 text-[#BDE8F5]" />
                ) : (
                  <WifiOff className="size-3.5 text-amber-200" />
                )}
                {hubStatus === 'connected' ? 'Kết nối ổn định' : 'Đang kết nối lại…'}
              </span>
              <button
                type="button"
                aria-label="Cài đặt phiên luyện tập"
                aria-expanded={showSettings}
                onClick={() => setShowSettings((current) => !current)}
                className="flex size-9 items-center justify-center rounded-full border border-white/60 bg-white/10 text-white transition hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              >
                <Settings className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Kết thúc phiên luyện tập"
                onClick={openStopConfirmation}
                disabled={isCompleting}
                className="flex size-9 items-center justify-center rounded-full border border-white/60 bg-white/10 text-white transition enabled:hover:bg-white/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50"
              >
                <X className="size-4" />
              </button>
            </div>
          </div>

          {showSettings && (
            <div className="mt-3 rounded-2xl border border-white/60 bg-white/12 p-3">
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-white">
                <span className="inline-flex items-center gap-1.5">
                  <LockKeyhole className="size-3.5 text-[#BDE8F5]" /> {modeLabel}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Sparkles className="size-3.5 text-[#BDE8F5]" /> Thời gian hiệu đính{' '}
                  {runtime.transcriptBufferSeconds} giây
                </span>
                {isVoiceOnly && (
                  <span className="inline-flex items-center gap-1.5">
                    <Mic className="size-3.5 text-[#BDE8F5]" /> Chế độ chỉ thu giọng nói (VoiceOnly)
                  </span>
                )}
              </div>
            </div>
          )}

          <div className="mt-2 flex items-center gap-2 border-t border-white/15 pt-2">
            <span className="shrink-0 text-xs font-bold text-white">
              {mode === 'FULL_SESSION'
                ? `Câu ${currentQuestionNumber}/${totalMainQuestions}`
                : `Câu ${currentQuestionNumber}`}
            </span>
            <div
              className="flex progress-height min-w-0 flex-1 gap-1.5"
              role="progressbar"
              aria-label="Tiến độ phiên luyện tập"
              aria-valuemin={0}
              aria-valuemax={totalMainQuestions ?? undefined}
              aria-valuenow={completedMainQuestions}
            >
              {Array.from({
                length:
                  mode === 'FULL_SESSION'
                    ? Math.max(totalMainQuestions ?? 1, 1)
                    : Math.max(Math.min(currentQuestionNumber, 5), 1),
              }).map((_, index) => (
                <span
                  key={index}
                  className={cn(
                    'h-full flex-1 rounded-full transition-colors',
                    index < completedMainQuestions
                      ? 'bg-white'
                      : index === currentQuestionNumber - 1
                        ? 'bg-[#BDE8F5]'
                        : 'bg-white/25',
                  )}
                />
              ))}
            </div>
            {mode === 'FULL_SESSION' && (
              <span className="hidden shrink-0 text-xs font-bold text-[#E2F1FA] sm:inline">
                {progressPercentage}%
              </span>
            )}
          </div>
        </div>
      </section>

      <div
        ref={contentScrollRef}
        className={cn(
          'flex min-h-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto bg-white px-5 py-3.5 sm:px-7 sm:py-4',
          hasQuestionImage && 'gap-1 px-3 py-3 sm:px-6 sm:py-3.5',
        )}
      >
      {showSignalRFallbackBanner && (
        <div
          className="flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 text-xs font-semibold text-amber-900 shadow-[0_6px_18px_rgba(180,83,9,0.06)]"
          role="status"
          aria-live="polite"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-white text-amber-700 shadow-sm">
            <WifiOff className="size-3.5" aria-hidden="true" />
          </span>
          <span className="pt-0.5 leading-relaxed">
            {hubStatus === 'reconnecting'
              ? 'Đang kết nối lại kênh chấm điểm thời gian thực — bạn vẫn có thể nộp bài bình thường, kết quả sẽ tự động đồng bộ mỗi 3 giây.'
              : 'Kết nối thời gian thực đang ngoại tuyến — bạn vẫn có thể nộp bài bình thường, hệ thống sẽ tự động đồng bộ kết quả chấm mỗi 3 giây.'}
          </span>
        </div>
      )}

      {pageError && !scorecard && (
        <div
          className="flex items-start gap-2.5 rounded-2xl border border-[#efcbd1] bg-[#fff5f6] px-3.5 py-2.5 text-xs font-semibold text-[#b4233c] shadow-[0_6px_18px_rgba(180,35,60,0.06)]"
          role="alert"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-white text-[#b8344b] shadow-sm">
            <AlertCircle className="size-3.5" aria-hidden="true" />
          </span>
          <span className="pt-0.5 leading-relaxed">{pageError}</span>
        </div>
      )}

      {sessionNotice && !showGradingCard && !runtime.activeFollowUp && (
        <div
          className="flex items-start gap-2.5 rounded-2xl border border-[#9EB7D2] bg-[#f4f9ff] px-3.5 py-2.5 text-xs font-semibold text-[#1C4D8D] shadow-[0_6px_18px_rgba(28,77,141,0.06)]"
          role="status"
          aria-live="polite"
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-white text-[#1C4D8D] shadow-sm">
            {isSubmitting || isTranscribing || isVerifyingSubmission || isWaitingForGrade ? (
              <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
            ) : (
              <CheckCircle2 className="size-3.5" />
            )}
          </span>
          <span className="pt-0.5 leading-relaxed">{sessionNotice}</span>
        </div>
      )}

      {runtime.pendingSubmission && (
        <button
          type="button"
          onClick={() => void reconcilePendingSubmission(runtime)}
          disabled={isSubmitting}
          className="mx-auto flex h-10 items-center gap-2 rounded-xl border border-amber-600 bg-white px-4 text-sm font-bold text-amber-700 shadow-sm transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-amber-500 disabled:cursor-wait disabled:opacity-60 motion-reduce:transform-none"
        >
          <RefreshCw
            className={`size-4 ${isSubmitting ? 'animate-spin motion-reduce:animate-none' : ''}`}
          />
          {isSubmitting ? 'Đang xác minh lần nộp…' : 'Xác minh câu trả lời đã nộp'}
        </button>
      )}

      {runtime.fullSessionSubmitted && !scorecard && !showGradingCard && (
        <button
          type="button"
          onClick={() => void synchronizeSession(true)}
          disabled={isManualSyncing}
          className="mx-auto flex min-h-10 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-4 text-sm font-bold text-[#1C4D8D] shadow-sm transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#f1f6ff] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-wait disabled:opacity-60 motion-reduce:transform-none"
        >
          <RefreshCw
            className={cn('size-3.5', isManualSyncing && 'animate-spin motion-reduce:animate-none')}
          />
          {isManualSyncing ? 'Đang kiểm tra…' : 'Kiểm tra tiến độ chấm'}
        </button>
      )}

      {mode === 'PER_QUESTION' &&
        Boolean(runtime.resolvedAnswer) &&
        !scorecard &&
        !isSessionExpired &&
        !showGradingCard && (
          <div
            className="flex flex-col gap-2.5 rounded-2xl border border-[#9EB7D2] bg-[#f4f9ff] px-4 py-3 text-xs text-[#0F2854] shadow-[0_6px_18px_rgba(28,77,141,0.06)] sm:flex-row sm:items-center sm:justify-between"
            role="region"
            aria-label="Khôi phục chuyển câu sau khi chấm điểm"
          >
            <div className="min-w-0">
              <p className="font-bold text-[#0F2854]">
                Câu hỏi này đã được chấm điểm (
                {runtime.resolvedAnswer!.totalScore?.toFixed(1) ?? '0.0'}/10).
              </p>
              <p className="mt-0.5 text-[#1E3A5F]">
                Bạn có thể xem lại bảng điểm hoặc thử chuyển sang câu tiếp theo.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleReopenResolvedScorecard}
                disabled={isSubmitting || isCompleting}
                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3.5 text-xs font-bold text-[#1C4D8D] shadow-sm transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#edf5ff] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none"
              >
                <Sparkles className="size-3.5" aria-hidden="true" />
                Xem lại bảng điểm
              </button>
              <button
                type="button"
                onClick={() => void moveAfterScorecard()}
                disabled={isSubmitting || isCompleting}
                className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl bg-[#1C4D8D] px-3.5 text-xs font-bold text-white shadow-[0_8px_18px_rgba(28,77,141,0.2)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transform-none"
              >
                <RefreshCw
                  className={cn(
                    'size-3.5',
                    isSubmitting && 'animate-spin motion-reduce:animate-none',
                  )}
                  aria-hidden="true"
                />
                {isSubmitting ? 'Đang chuyển câu…' : 'Thử chuyển câu tiếp theo'}
              </button>
            </div>
          </div>
        )}

      {/* Không co lại khi thiếu chỗ: nội dung dài sẽ cuộn cùng cả khung thay vì bị cắt. */}
      <div className="mx-auto flex w-full max-w-6xl shrink-0 grow flex-col gap-1">
        <div
          className={cn(
            isTextLayout
              ? 'grid min-h-0 flex-none grid-rows-[auto_auto_auto] gap-1'
              : 'flex min-h-0 flex-1 flex-col gap-1',
          )}
        >
          <article className="shrink-0 overflow-hidden rounded-[22px] border-0 bg-white shadow-none">
            <div
              className={cn(
                'border-b border-[#9EB7D2] px-4 py-3 sm:px-5 sm:py-4',
                hasQuestionImage &&
                  (isImageTextLayout
                    ? 'grid items-stretch gap-3 sm:gap-4 md:grid-cols-[minmax(13rem,34%)_minmax(0,1fr)]'
                    : 'grid items-stretch gap-4 sm:gap-5 md:grid-cols-[minmax(16rem,40%)_minmax(0,1fr)]'),
              )}
            >
              <QuestionImage
                imageUrl={currentQuestion.imageUrl}
                imageAlt={currentQuestion.imageAlt}
                showCaption={false}
                className={cn(
                  'mt-2 max-h-[14vh] [&>div]:min-h-0 [&>div]:p-1 [&_img]:max-h-[12vh]',
                  hasQuestionImage &&
                    (isImageTextLayout
                      ? 'mt-0 h-[clamp(180px,22vh,230px)] max-h-[clamp(180px,22vh,230px)] md:h-[clamp(210px,26vh,270px)] md:max-h-[clamp(210px,26vh,270px)] p-1 [&>div]:h-full [&>div]:!min-h-0 [&>div]:p-1 [&_img]:!max-h-[clamp(11rem,26vh,18rem)]'
                      : 'mt-0 h-[clamp(180px,24vh,240px)] max-h-[clamp(180px,24vh,240px)] md:h-[clamp(230px,30vh,300px)] md:max-h-[clamp(230px,30vh,300px)] p-1 [&>div]:h-full [&>div]:!min-h-0 [&>div]:p-1 [&_img]:!max-h-[clamp(12rem,30vh,19rem)]'),
                )}
              />

              <div className={cn(hasQuestionImage && 'min-w-0')}>
                <div
                  className={cn(
                    'flex flex-wrap items-start justify-between gap-3',
                    isTextLayout && 'gap-2',
                  )}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1E3A5F]">
                      <BookOpenText className="size-4 text-[#1C4D8D]" />
                      {runtime.activeFollowUp
                        ? `Câu hỏi đào sâu của câu ${currentQuestionNumber}`
                        : currentDifficulty
                          ? 'Luyện tập'
                          : 'Câu hỏi luyện tập'}
                    </span>
                      {runtime.config.mode === 'FULL_SESSION' && runtime.drafts.length > 0 && (
                        <span role="status" className="text-xs font-semibold text-emerald-800">
                          Đã lưu {runtime.drafts.length}/{runtime.questions.length} câu
                        </span>
                      )}
                    {!englishPractice && currentCloCode && (
                      <span className="rounded-full border border-[#9EB7D2] bg-[#F4FBFD] px-2.5 py-0.5 text-xs font-bold text-[#1C4D8D]">
                        {currentCloCode}
                      </span>
                    )}
                    {!englishPractice && currentDifficulty && (
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${DIFFICULTY_META[currentDifficulty].className}`}
                      >
                        {DIFFICULTY_META[currentDifficulty].label}
                      </span>
                    )}
                    {runtime.activeFollowUp && (
                      <span className="rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700">
                        Đào sâu theo câu trả lời
                      </span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={handleReadQuestion}
                    disabled={isRecording}
                    aria-pressed={isReadingQuestion}
                    className={cn(
                      'inline-flex min-h-9 shrink-0 items-center justify-center gap-2 rounded-xl border px-3 text-sm font-bold transition focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
                      isReadingQuestion
                        ? 'border-rose-600 bg-[#fff1f3] text-[#9f1239] enabled:hover:border-rose-700 enabled:hover:bg-[#ffe4e9] focus-visible:outline-[#9f1239]'
                        : 'border-[#4988C4] bg-white text-[#1C4D8D] enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#F4FBFD] focus-visible:outline-[#1C4D8D]',
                    )}
                  >
                    {isReadingQuestion ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
                    {isReadingQuestion ? 'Tắt đọc' : 'Đọc câu hỏi'}
                  </button>
                </div>

                <div
                  className={cn(
                    hasQuestionImage ? 'mt-2 pr-1.5' : 'mt-2.5 pr-1.5',
                  )}
                >
                  <h2
                    className={cn(
                      isTextLayout
                        ? 'text-[clamp(15px,1.25vw,18px)] leading-relaxed'
                        : hasQuestionImage
                          ? 'text-[clamp(16px,1.35vw,19px)] leading-relaxed'
                          : 'text-[clamp(17px,1.5vw,21px)] leading-relaxed',
                      'font-semibold whitespace-pre-line text-[#0F2854]',
                    )}
                  >
                    {!runtime.activeFollowUp &&
                    (isClozeQuestion || isWritingQuestion || currentQuestion.itemPrompt) ? (
                      <ExamPrompt
                        type={currentQuestion.archetypeCode}
                        text={currentQuestion.stimulusContent ?? currentQuestion.content}
                        config={currentQuestion.authoringConfigJson}
                      />
                    ) : (
                      renderTtsFormattedPrompt(formatPracticePrompt(activePrompt))
                    )}
                  </h2>
                  {stimulusAudioUrl && (
                    <div className="mt-3 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] p-3">
                      <p className="mb-1.5 text-xs font-bold text-[#1C4D8D]">Audio bài nghe</p>
                      <audio
                        ref={stimulusAudioRef}
                        aria-label="Audio bài nghe"
                        controls={!isRecording}
                        controlsList="nodownload"
                        preload="metadata"
                        data-space-ignore="true"
                        src={stimulusAudioUrl}
                        className="w-full"
                        onPlay={() => {
                          speechRequestRef.current += 1
                          stopSpeechPlayback()
                          setIsReadingQuestion(false)
                        }}
                        onError={() => setFailedAudioUrl(stimulusAudioUrl)}
                      />
                      {failedAudioUrl === stimulusAudioUrl && (
                        <div role="alert" className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#855209]">
                          <span>Link nghe đã hết hạn hoặc chưa tải được.</span>
                          <button
                            type="button"
                            onClick={() => void refreshStimulusAudio()}
                            disabled={isRefreshingAudio}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 font-bold text-[#1C4D8D] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-wait disabled:opacity-60"
                          >
                            <RefreshCw className={cn('size-3.5', isRefreshingAudio && 'animate-spin motion-reduce:animate-none')} />
                            {isRefreshingAudio ? 'Đang tải…' : 'Tải lại audio'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {currentQuestion.itemPrompt && currentQuestion.itemPosition && (
                    <div className="mt-3 rounded-xl border border-[#9EB7D2] bg-[#F4FBFD] px-3.5 py-3">
                      <p className="text-xs font-bold text-[#1C4D8D]">
                        Ý {currentQuestion.itemPosition.number}/{currentQuestion.itemPosition.total}
                      </p>
                      <p className="mt-1 text-base leading-snug font-semibold text-[#0F2854]">
                        {currentQuestion.itemPrompt}
                      </p>
                    </div>
                  )}
                </div>

              </div>
            </div>
          </article>

          <section
            className={cn(
              'shrink-0 grow rounded-[22px] border-0 bg-white shadow-none',
              showGradingCard ? 'overflow-visible' : 'overflow-hidden',
              isTextLayout && 'flex flex-col overflow-visible',
            )}
          >
            {showGradingCard && (
              <div className="flex min-h-[260px] flex-1 items-center justify-center px-3 py-6 sm:px-6 sm:py-8">
                <div
                  role="status"
                  aria-live="polite"
                  className={cn(
                    'w-full max-w-2xl rounded-3xl border px-5 py-6 shadow-[0_16px_36px_rgba(31,61,105,0.1)] transition-colors sm:px-7',
                    showGradingComplete
                      ? 'border-[#b9eadc] bg-[linear-gradient(135deg,#f5fffb_0%,#e9faf5_100%)]'
                      : 'border-[#9EB7D2] bg-[linear-gradient(135deg,#f7fbff_0%,#edf5ff_100%)]',
                  )}
                >
                  <div className="flex items-start gap-4">
                    <span
                      className={cn(
                        'relative flex size-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-[0_10px_24px_rgba(28,77,141,0.2)]',
                        showGradingComplete ? 'bg-[#14765e]' : 'bg-[#1C4D8D]',
                      )}
                    >
                      {!showGradingComplete && (
                        <>
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -inset-1 rounded-[1.15rem] border border-[#45b9df]/45 border-t-[#82aedb]/55 animate-[spin_2.6s_linear_infinite] motion-reduce:animate-none"
                          />
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute -inset-2 rounded-[1.35rem] bg-[#45b9df]/15 blur-md animate-pulse motion-reduce:animate-none"
                          />
                        </>
                      )}
                      {showGradingComplete ? (
                        <CheckCircle2 className="relative z-10 size-6" />
                      ) : (
                        <Sparkles className="relative z-10 size-6 animate-pulse motion-reduce:animate-none" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          'text-xs font-black tracking-[0.12em] uppercase',
                          showGradingComplete ? 'text-[#14765e]' : 'text-[#1C4D8D]',
                        )}
                      >
                        Phản hồi AI
                      </p>
                      <h2 className="mt-1 text-xl font-bold text-[#0F2854] sm:text-2xl">
                        {showGradingComplete ? 'Đã chấm xong' : 'AI đang chấm điểm'}
                      </h2>
                      <p className="mt-1 text-sm leading-relaxed text-[#1E3A5F]">
                        {showGradingComplete
                          ? 'Kết quả đã sẵn sàng. Bảng điểm sẽ được mở ngay sau đây.'
                          : isLongGrading
                            ? 'AI vẫn đang xử lý, vui lòng chờ thêm một chút…'
                            : 'Đang phân tích câu trả lời theo các tiêu chí đánh giá.'}
                        {!showGradingComplete && (
                          <span className="ml-1 inline-flex gap-0.5 align-middle" aria-hidden="true">
                            {[0, 1, 2].map((dot) => (
                              <span
                                key={dot}
                                className="size-1 rounded-full bg-[#52709c] animate-bounce motion-reduce:animate-none"
                                style={{ animationDelay: `${dot * 140}ms` }}
                              />
                            ))}
                          </span>
                        )}
                      </p>
                      {mode === 'PER_QUESTION' && !isHubConnected && !showGradingComplete && (
                        <p className="mt-2 text-xs font-medium text-[#1E3A5F]">
                          Đang đồng bộ kết quả chấm định kỳ mỗi 3 giây (chế độ dự phòng).
                        </p>
                      )}
                      {!showGradingComplete && !isSessionExpired && (
                        <div className="mt-3">
                          <button
                            type="button"
                            onClick={() => void synchronizeSession(true)}
                            disabled={isManualSyncing}
                            className="inline-flex min-h-9 items-center gap-2 rounded-xl border border-[#4988C4] bg-white px-3.5 text-xs font-bold text-[#1C4D8D] shadow-sm transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#f1f6ff] focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-wait disabled:opacity-60 motion-reduce:transform-none"
                          >
                            <RefreshCw
                              className={cn(
                                'size-3.5',
                                isManualSyncing && 'animate-spin motion-reduce:animate-none',
                              )}
                            />
                            {isManualSyncing ? 'Đang kiểm tra…' : 'Kiểm tra tiến độ chấm'}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                </div>
              </div>
            )}

            <div className="hidden flex-col gap-3 border-b border-[#9EB7D2] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div className="flex items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#4988C4]/16 text-[#1C4D8D]">
                  {answerInputMode === 'voice' ? (
                    <Mic className="size-5" />
                  ) : (
                    <Keyboard className="size-5" />
                  )}
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-[#0F2854]">Khu vực trả lời</h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#1E3A5F]">
                    {answerInputMode === 'voice'
                      ? 'Nói tự nhiên; bạn sẽ được hiệu đính bản nhận diện trước khi nộp.'
                      : 'Nhập câu trả lời trực tiếp và kiểm tra nội dung trước khi gửi.'}
                  </p>
                </div>
              </div>
              <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-[#d9e8e3] bg-[#f1faf7] px-3 py-1.5 text-xs font-bold text-[#19785f] sm:self-auto">
                <ShieldCheck className="size-3.5" />
                {answerInputMode === 'voice' ? 'Không lưu bản ghi âm' : 'Chỉ lưu nội dung văn bản'}
              </span>
            </div>

            <div
              className={cn(
                'space-y-2 p-2 sm:p-3',
                hasQuestionImage && 'space-y-0 p-1 sm:p-2',
                isTextLayout && 'flex min-h-0 flex-1 flex-col overflow-visible',
                showGradingCard && 'hidden',
              )}
            >
              {effectiveAnswerInputMode === 'voice' && (
                  <div
                    className={cn(
                      'relative flex flex-col items-center gap-2 overflow-hidden border-0 bg-transparent p-0 text-center',
                      hasQuestionImage && 'justify-center',
                    )}
                  >
                  {isVoiceOnly && (
                    <div
                      role="status"
                      className="mb-1 flex w-full max-w-2xl items-start gap-2 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-3.5 py-2 text-left text-xs font-semibold leading-relaxed text-[#0F2854]"
                    >
                      <LockKeyhole
                        className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]"
                        aria-hidden="true"
                      />
                      <span>
                        Chế độ chỉ thu giọng nói (VoiceOnly) — văn bản bóc băng chỉ để xem, không
                        thể chỉnh sửa thủ công. Hãy ghi âm lại nếu cần điều chỉnh.
                      </span>
                    </div>
                  )}
                  <MicrophoneRecoveryBanner
                    className="mb-1 w-full max-w-xl text-left"
                    issue={recorderMicIssue}
                    connectionState={recorderConnectionState}
                    deviceLabel={recorderDeviceLabel}
                    preserveWorkNotice
                    onRetry={reconnectMicrophone}
                  />
                  <RecordingMicButton
                    recording={isRecording}
                    processing={isTranscribing}
                    elapsedLabel={formatRecordingDuration(recordingElapsedSeconds)}
                    level={inputLevel}
                    spectrum={inputSpectrum}
                    disabled={
                      isTranscribing ||
                      isSubmitting ||
                      isAnswerLocked ||
                      isCurrentFullSessionQuestionPersisted
                    }
                    onClick={() => void handleRecording()}
                  />
                  {!isTranscribing && (
                    <p className="text-center text-sm font-bold text-[#0F2854]" aria-live="polite">
                      {isRecording ? 'Nhấn để dừng ghi âm' : 'Nhấn để bắt đầu ghi âm'}
                    </p>
                  )}
                  <p className="text-center text-xs leading-relaxed text-[#1E3A5F]">
                    Nhấn nút hoặc phím{' '}
                    <kbd className="rounded bg-[#F4FBFD] px-1.5 py-0.5 font-bold text-[#0F2854]">
                      Space
                    </kbd>{' '}
                    để bật/tắt. Dừng để xem nội dung đã ghi.
                  </p>
                </div>
              )}

              <div
                className={cn(
                  'rounded-2xl border p-3 sm:p-4',
                  effectiveAnswerInputMode === 'text'
                    ? 'border-[#9EB7D2] bg-[#f8fbff] shadow-[0_8px_22px_rgba(31,61,105,0.06)]'
                    : 'border-[#9EB7D2] bg-white',
                  effectiveAnswerInputMode === 'voice' && !currentAnswerDraft.trim() && 'hidden',
                  isTextLayout && 'flex min-h-0 flex-1 flex-col overflow-hidden p-2.5 sm:p-3',
                )}
              >
                {isCurrentFullSessionQuestionPersisted && (
                  <div
                    role="status"
                    className="mb-2 flex items-center gap-2 rounded-xl border border-[#b7e4cf] bg-[#eaf8f4] px-3 py-2 text-xs font-semibold text-[#14765e]"
                  >
                    <CheckCircle2 className="size-3.5 shrink-0" />
                    <span>
                      Câu trả lời này đã được lưu lên máy chủ (chỉ xem lại, không thể sửa đổi).
                    </span>
                  </div>
                )}
                {!(effectiveAnswerInputMode === 'voice' && hideRecognizedAnswerHeader) && (
                  <div
                    className={cn(
                      'flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between',
                      isTextLayout && 'shrink-0 gap-1',
                    )}
                  >
                  <div className="flex min-w-0 items-start gap-2.5">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#e8f2ff] text-[#1C4D8D]">
                      {effectiveAnswerInputMode === 'voice' ? (
                        <Mic className="size-4" />
                      ) : (
                        <Keyboard className="size-4" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#0F2854]">
                        {effectiveAnswerInputMode === 'voice'
                          ? 'Bản trả lời nhận diện từ giọng nói'
                          : isClozeQuestion
                            ? 'Gõ từ vào ô trống'
                            : isWritingQuestion
                              ? 'Viết bài luận'
                              : 'Nhập câu trả lời bằng văn bản'}
                      </p>
                    <p className="mt-0.5 text-xs text-[#1E3A5F]">
                      {effectiveAnswerInputMode === 'voice'
                        ? isVoiceOnly
                          ? 'Văn bản bóc băng chỉ để xem — không thể chỉnh sửa thủ công. Hãy ghi âm lại nếu cần.'
                          : 'Bạn có thể hiệu đính thuật ngữ kỹ thuật ở bước tiếp theo.'
                        : 'Trình bày đầy đủ ý chính bằng bàn phím; nội dung sẽ được gửi để AI chấm.'}
                    </p>
                    </div>
                  </div>
                  {currentAnswerDraft.trim() && (
                    <span className="inline-flex items-center gap-1.5 self-start rounded-full border border-[#b7e4cf] bg-[#eaf8f4] px-2.5 py-1 text-xs font-bold text-[#14765e] sm:self-auto">
                      <CheckCircle2 className="size-3" />
                      {effectiveAnswerInputMode === 'voice'
                        ? 'Đã nhận diện'
                        : isWritingQuestion
                          ? 'Đã lưu nháp'
                          : isClozeQuestion
                            ? 'Đã lưu nháp'
                            : `${textAnswer.trim().length} ký tự`}
                    </span>
                  )}
                  </div>
                )}
                {effectiveAnswerInputMode === 'text' && clozeBlanks.length > 0 ? (
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {clozeBlanks.map((number) => (
                    <label key={number} className="flex items-center gap-2 text-sm font-bold text-[#0F2854]">
                      <span className="shrink-0">({number})</span>
                      <input
                        type="text"
                        aria-label={`Ô trống ${number}`}
                        autoComplete="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        maxLength={120}
                        value={parseClozeAnswer(textAnswer)[number] ?? ''}
                        disabled={isInputModeLocked}
                        onChange={(event) => {
                          const nextAnswer = formatClozeAnswer({
                            ...parseClozeAnswer(textAnswer),
                            [number]: event.target.value,
                          })
                          setTextAnswer(nextAnswer)
                          persistAnswerDraft(nextAnswer, 'text')
                          setPageError('')
                          setBufferError('')
                        }}
                        className="min-h-10 w-full rounded-xl border border-[#4988C4] bg-white px-3 text-sm font-medium outline-none focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#1C4D8D]/10 disabled:cursor-not-allowed disabled:bg-[#f3f6fa]"
                      />
                    </label>
                  ))}
                </div>
                ) : (
                <textarea
                  aria-label={
                    effectiveAnswerInputMode === 'voice'
                      ? 'Bản trả lời được nhận diện từ giọng nói'
                      : 'Nhập câu trả lời bằng văn bản'
                  }
                  aria-readonly={effectiveAnswerInputMode === 'voice' ? 'true' : undefined}
                  className={cn(
                    'w-full rounded-xl border border-[#4988C4] text-sm leading-relaxed outline-none placeholder:text-[#27476E] disabled:cursor-not-allowed disabled:bg-[#f3f6fa]',
                    effectiveAnswerInputMode === 'voice' && isVoiceOnly
                      ? 'cursor-default border-[#9EB7D2] bg-[#f4f7fb] text-[#1E3A5F]'
                      : 'bg-white text-[#0F2854]',
                    isTextLayout
                      ? 'mt-2 h-[clamp(8.5rem,23vh,15rem)] min-h-[8.5rem] flex-1 resize-none overflow-y-auto p-3.5 focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#1C4D8D]/10'
                      : 'mt-3 min-h-28 max-h-32 p-3.5',
                    effectiveAnswerInputMode === 'text'
                      ? 'resize-none overflow-y-auto focus:border-[#1C4D8D] focus:ring-3 focus:ring-[#1C4D8D]/10'
                      : 'resize-none',
                  )}
                  value={currentAnswerDraft}
                  onChange={(event) => {
                    if (isVoiceOnly || effectiveAnswerInputMode !== 'text' || isInputModeLocked) return
                    setTextAnswer(event.target.value)
                    persistAnswerDraft(event.target.value, 'text')
                    setPageError('')
                    setBufferError('')
                  }}
                  onPaste={(event) => {
                    if (effectiveAnswerInputMode === 'text') event.preventDefault()
                  }}
                  onCopy={(event) => {
                    if (effectiveAnswerInputMode === 'text') event.preventDefault()
                  }}
                  onCut={(event) => {
                    if (effectiveAnswerInputMode === 'text') event.preventDefault()
                  }}
                  onDrop={(event) => {
                    if (effectiveAnswerInputMode === 'text') event.preventDefault()
                  }}
                  readOnly={effectiveAnswerInputMode === 'voice'}
                  disabled={effectiveAnswerInputMode === 'text' && isInputModeLocked}
                  placeholder={
                    effectiveAnswerInputMode === 'voice'
                      ? 'Nội dung câu trả lời sẽ xuất hiện tại đây sau khi bạn dừng ghi âm…'
                      : isWritingQuestion
                        ? 'Nhập bài viết tiếng Anh của bạn tại đây…'
                        : isClozeQuestion
                          ? 'Nhập đáp án theo thứ tự, ví dụ: (1) routine; (2) focus'
                          : 'Nhập câu trả lời của bạn tại đây…'
                  }
                />
                )}
                {effectiveAnswerInputMode === 'text' && (
                  <div
                    className={cn(
                      'mt-2 flex flex-wrap items-center justify-between gap-2 text-xs',
                      isTextLayout && 'mt-1 shrink-0',
                    )}
                  >
                    <span className="text-[#1E3A5F]">
                      {isClozeQuestion
                        ? 'Ô bỏ trống sẽ không được tính điểm.'
                        : `Tối thiểu ${minAnswerLength} ký tự để gửi câu trả lời.`}
                    </span>
                    {(!isClozeQuestion || clozeBlanks.length > 0) && (
                      <span
                        className={
                          textAnswer.trim().length >= minAnswerLength
                            ? 'font-bold text-[#14765e]'
                            : 'font-semibold text-[#855209]'
                        }
                      >
                        {isWritingQuestion
                          ? `${countWords(textAnswer)} từ`
                          : isClozeQuestion
                            ? `Đã điền ${Object.keys(parseClozeAnswer(textAnswer)).length}/${clozeBlanks.length} ô`
                            : `${textAnswer.trim().length}/${minAnswerLength} ký tự tối thiểu`}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            <div
              className={cn(
                'flex flex-col gap-2 border-t border-[#9EB7D2] bg-white px-2 py-1.5 sm:flex-row sm:items-center sm:justify-between sm:px-3',
                (!currentAnswerDraft.trim() || isCurrentFullSessionQuestionPersisted) && 'hidden',
                'shrink-0',
              )}
            >
              <div className="flex min-w-0 items-start gap-2 text-xs leading-relaxed text-[#1E3A5F]">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-[#1C4D8D]" />
                <span>{reviewHint}</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!canSubmitCurrentAnswer) return
                  if (effectiveAnswerInputMode === 'text') {
                    void handleConfirmSubmit(currentAnswerDraft)
                    return
                  }

                  const nextDeadline =
                    bufferDeadlineTimestamp ?? Date.now() + runtime.transcriptBufferSeconds * 1_000
                  setBufferDeadlineTimestamp(nextDeadline)
                  setShowBuffer(true)
                  persistAnswerDraft(currentAnswerDraft, 'voice', true, nextDeadline)
                }}
                disabled={!canSubmitCurrentAnswer}
                className={cn(
                  'inline-flex min-h-9 w-full shrink-0 items-center justify-center gap-2 rounded-xl bg-[#1C4D8D] px-3 text-xs font-bold text-white shadow-[0_10px_24px_rgba(36,94,234,0.2)] transition enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none sm:w-auto',
                )}
              >
                {isSubmitting ? (
                  <LoaderCircle className="size-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Send className="size-4" />
                )}
                {isSubmitting
                  ? 'Đang gửi câu trả lời…'
                  : effectiveAnswerInputMode === 'voice'
                    ? 'Rà soát và gửi câu trả lời'
                    : 'Gửi câu trả lời bằng văn bản'}
              </button>
            </div>
          </section>

          {mode === 'PER_QUESTION' &&
            effectiveAnswerInputMode === 'text' &&
            !scorecard &&
            !showGradingCard &&
            (isSubmitting || isWaitingForGrade) && (
              <div
                className="flex shrink-0 items-center justify-center gap-2 rounded-xl border border-[#9EB7D2] bg-[#f2f7ff] px-3 py-2 text-xs font-semibold text-[#1C4D8D]"
                role="status"
                aria-live="polite"
              >
                <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" />
                <span>Đang chờ AI chấm điểm câu trả lời của bạn…</span>
              </div>
            )}

          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            {isClozeQuestion ? (
              <div
                role="group"
                aria-label="Chọn cách trả lời điền khuyết"
                className="inline-flex rounded-xl border border-[#9EB7D2] bg-white p-1"
              >
                {(
                  [
                    ['text', 'Gõ từ vào ô trống', Keyboard],
                    ['voice', 'Bấm Mic đọc to', Mic],
                  ] as const
                ).map(([value, label, Icon]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={effectiveAnswerInputMode === value}
                    disabled={isInputModeLocked}
                    onClick={() => switchAnswerMode(value)}
                    className={cn(
                      'inline-flex min-h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition focus-visible:outline-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-60',
                      effectiveAnswerInputMode === value
                        ? 'bg-[#1C4D8D] text-white'
                        : 'text-[#1E3A5F] enabled:hover:bg-[#E7F3FB]',
                    )}
                  >
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" /> {label}
                  </button>
                ))}
              </div>
            ) : isWritingQuestion || isStimulusQuestion ? (
              <span className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-3 text-xs font-bold text-[#0F2854]">
                {isWritingQuestion ? (
                  <Keyboard className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Mic className="size-3.5 shrink-0" aria-hidden="true" />
                )}
                {isWritingQuestion ? 'Bài viết: nhập bằng văn bản' : 'Dạng bài trả lời bằng giọng nói'}
              </span>
            ) : isVoiceOnly ? (
              <span
                role="status"
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#9EB7D2] bg-[#E7F3FB] px-3 text-xs font-bold text-[#0F2854]"
              >
                <LockKeyhole className="size-3.5 shrink-0 text-[#1C4D8D]" aria-hidden="true" />
                Chỉ thu giọng nói (VoiceOnly)
              </span>
            ) : (
              <button
                type="button"
                onClick={() =>
                  switchAnswerMode(effectiveAnswerInputMode === 'voice' ? 'text' : 'voice')
                }
                disabled={isInputModeLocked}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#1C4D8D] shadow-[0_4px_12px_rgba(31,61,105,0.06)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none"
              >
                {effectiveAnswerInputMode === 'voice' ? (
                  <>
                    <Keyboard className="size-3.5 shrink-0" /> Chuyển sang trả lời bằng văn bản
                  </>
                ) : (
                  <>
                    <Mic className="size-3.5 shrink-0" /> Chuyển sang trả lời bằng giọng nói
                  </>
                )}
              </button>
            )}
            <div className="ml-auto flex items-center gap-2">
              {mode === 'FULL_SESSION' && (
                <button
                  type="button"
                  aria-label="Quay lại câu trước"
                  onClick={handlePreviousQuestion}
                  disabled={
                    !runtime ||
                    runtime.currentQuestionIndex <= 0 ||
                    Boolean(runtime.activeFollowUp) ||
                    isRecording ||
                    isSubmitting ||
                    isTranscribing ||
                    isAnswerLocked ||
                    showBuffer ||
                    showGradingCard ||
                    isCompleting
                  }
                  className={cn(
                    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-2.5 text-xs font-bold text-[#0F2854] shadow-[0_4px_12px_rgba(31,61,105,0.06)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 sm:px-3 motion-reduce:transform-none',
                  )}
                >
                  <ArrowLeft className="size-3.5" /> Quay lại
                </button>
              )}
              {mode === 'FULL_SESSION' && !isFinalFullSessionQuestion && (
                <button
                  type="button"
                  onClick={() => void handleSkipQuestion()}
                  disabled={
                    isRecording ||
                    isSubmitting ||
                    isTranscribing ||
                    isAnswerLocked ||
                    showBuffer ||
                    showGradingCard ||
                    isCompleting
                  }
                  className={cn(
                    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-[#4988C4] bg-white px-3 text-xs font-bold text-[#0F2854] shadow-[0_4px_12px_rgba(31,61,105,0.06)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:border-[#1C4D8D] enabled:hover:bg-[#E7F3FB] enabled:hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',
                  )}
                >
                  {isCurrentFullSessionQuestionPersisted ? 'Câu tiếp theo' : 'Bỏ qua'}{' '}
                  <ArrowLeft className="size-3.5 rotate-180" />
                </button>
              )}
              {mode === 'FULL_SESSION' && !runtime.fullSessionSubmitted && (
                <button
                  type="button"
                  onClick={handleFinalFullSessionSubmit}
                  disabled={
                    isRecording ||
                    isSubmitting ||
                    isTranscribing ||
                    isAnswerLocked ||
                    showBuffer ||
                    showGradingCard ||
                    isCompleting
                  }
                  className={cn(
                    'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl bg-[#1C4D8D] px-3.5 text-xs font-bold text-white shadow-[0_6px_14px_rgba(36,94,234,0.2)] transition duration-200 enabled:hover:-translate-y-0.5 enabled:hover:bg-[#0F2854] enabled:hover:shadow-[0_12px_22px_rgba(15,40,84,0.28)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1C4D8D] disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transform-none',
                  )}
                >
                  <Send className="size-3.5" /> Nộp bài
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      </div>

      {showBuffer && effectiveAnswerInputMode === 'voice' && (
        <BufferScreen
          key={`${effectiveAnswerInputMode}-${bufferDeadlineTimestamp ?? 'practice-buffer'}`}
          initialTranscript={voiceBaselineTranscript || currentAnswerDraft}
          durationSeconds={runtime.transcriptBufferSeconds}
          deadlineTimestamp={bufferDeadlineTimestamp}
          isVoiceOnly={isVoiceOnly}
          minLength={minAnswerLength}
          onConfirmSubmit={(finalText) => void handleConfirmSubmit(finalText)}
          onTranscriptChange={(text) => {
            if (isVoiceOnly) return
            if (effectiveAnswerInputMode === 'voice') setTranscript(text)
            else setTextAnswer(text)
            persistAnswerDraft(text, effectiveAnswerInputMode, true, bufferDeadlineTimestamp)
          }}
          onCancel={(currentTranscript) => {
            setShowBuffer(false)
            setBufferDeadlineTimestamp(null)
            setBufferError('')
            setBufferWarning('')
            if (effectiveAnswerInputMode === 'voice') {
              setTranscript('')
              setVoiceBaselineTranscript('')
              persistAnswerDraft('', 'voice', false, null, '')
            } else {
              setTextAnswer(currentTranscript)
              persistAnswerDraft(currentTranscript, 'text', false, null)
            }
            setHideRecognizedAnswerHeader(true)
            setSessionNotice('')
          }}
          onReRecord={() => {
            setShowBuffer(false)
            setBufferDeadlineTimestamp(null)
            setBufferError('')
            setBufferWarning('')
            if (effectiveAnswerInputMode === 'voice') {
              setTranscript('')
              setVoiceBaselineTranscript('')
              persistAnswerDraft('', 'voice', false, null, '')
            }
            setHideRecognizedAnswerHeader(true)
            setSessionNotice('')
            toast.info('Đã hủy bản ghi âm cũ. Hãy bấm phím Cách hoặc nút Micro để thu âm lại.')
          }}
          isSubmitting={isSubmitting}
          errorMessage={bufferError}
          warningMessage={bufferWarning}
        />
      )}

      {scorecard && (
        <ScorecardModal
          scorecard={scorecard}
          title={scorecardTitle}
          errorMessage={pageError}
          suppressErrorToast
          onClose={() => {
            if (mode === 'FULL_SESSION') {
              void completeAndExit()
            } else if (pageError) {
              scorecardDismissedRef.current = true
              setScorecardDismissed(true)
              setScorecard(null)
            } else {
              void moveAfterScorecard(false)
            }
          }}
          onNextQuestion={mode === 'PER_QUESTION' ? () => void moveAfterScorecard(false) : undefined}
          onSkipFollowUp={
            mode === 'PER_QUESTION' && latestResult?.needsFollowUp && latestResult?.followUpPrompt?.trim()
              ? () => void moveAfterScorecard(true)
              : undefined
          }
          nextActionLabel={
            latestResult?.needsFollowUp && latestResult?.followUpPrompt?.trim()
              ? 'Trả lời câu hỏi đào sâu'
              : mode === 'FULL_SESSION' &&
                  runtime.mainQuestionsCompleted + 1 >= (runtime.config.questionCount ?? 0)
                ? 'Hoàn tất phiên'
                : 'Câu chính tiếp theo'
          }
          isActionPending={isSubmitting || isCompleting}
        />
      )}

      {fullSessionSubmitConfirmation && (
        <ConfirmDialog
          tone="warning"
          icon={Send}
          eyebrow="Phiên luyện tập"
          title="Bạn có chắc muốn nộp bài không?"
          message={
            fullSessionSubmitConfirmation.unansweredCount > 0
              ? `Bạn còn ${fullSessionSubmitConfirmation.unansweredCount} câu chưa trả lời. Những câu này sẽ được tính 0 điểm. Nếu xác nhận, bài làm sẽ được lưu và AI bắt đầu chấm điểm.`
              : 'Bạn đã trả lời tất cả câu hỏi. Nếu xác nhận, bài làm sẽ được lưu và AI bắt đầu chấm điểm.'
          }
          confirmLabel="Xác nhận nộp bài"
          cancelLabel="Hủy và tiếp tục"
          pending={isSubmitting}
          onCancel={() => setFullSessionSubmitConfirmation(null)}
          onConfirm={() => void submitConfirmedFullSession()}
        />
      )}

      {showStopConfirmation && (
        <ConfirmDialog
          tone="danger"
          icon={Square}
          eyebrow="Phiên luyện tập"
          title={isSessionExpired ? 'Phiên luyện tập đã hết hạn' : 'Kết thúc phiên luyện tập?'}
          message={
            isSessionExpired
              ? 'Phiên luyện tập đã kết thúc trên máy chủ. Các câu đã nộp trước đó vẫn được lưu.'
              : isRecording
                ? 'Bản ghi đang thực hiện sẽ bị xóa. Các câu trả lời đã nộp trước đó vẫn được lưu.'
                : mode === 'FULL_SESSION' && !runtime.fullSessionSubmitted
                  ? 'Các câu đã xác nhận trước đó vẫn được lưu. Bản trả lời chưa nộp của câu hiện tại sẽ không được ghi nhận.'
                  : 'Các câu đã nộp vẫn được lưu. Bản trả lời chưa nộp của câu hiện tại sẽ không được ghi nhận.'
          }
          confirmLabel={isCompleting ? 'Đang kết thúc…' : 'Kết thúc phiên'}
          cancelLabel={isSessionExpired ? 'Đóng hộp thoại' : 'Tiếp tục luyện'}
          pending={isCompleting}
          onCancel={() => setShowStopConfirmation(false)}
          onConfirm={() => void completeAndExit()}
        />
      )}
      </div>
    </div>
  )
}
