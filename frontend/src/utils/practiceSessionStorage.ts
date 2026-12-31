import type {
  BatchPracticeAnswer,
  ExamInputMode,
  PracticeAnswerDetail,
  PracticeDifficulty,
  PracticeQuestion,
  PracticeSessionConfig,
} from '@/types/practice.types'
import { normalizeExamInputMode } from '@/lib/examInputMode'
import { resolvePracticeMode } from '@/lib/practiceEnglish'
import { safeJsonParse } from '@/utils/json.utils'

const STORAGE_PREFIX = 'mf01_practice_session:'

export interface PendingPracticeSubmission {
  questionId: string
  answerText: string
  isFollowUp: boolean
  parentAnswerId: string | null
  attemptedAt: string
  knownAnswerIds: string[]
}

export interface StoredPracticeRuntime {
  version: 1
  sessionId: string
  studentId: string
  transcriptBufferSeconds: number
  examInputMode?: ExamInputMode
  config: PracticeSessionConfig
  questions: PracticeQuestion[]
  drafts: BatchPracticeAnswer[]
  currentQuestionIndex: number
  mainQuestionsCompleted: number
  questionDifficulties: Record<string, PracticeDifficulty>
  activeFollowUp: {
    questionId: string
    prompt: string
    parentAnswerId: string
  } | null
  pendingSubmission?: PendingPracticeSubmission | null
  pendingAnswerId: string | null
  resolvedAnswer?: PracticeAnswerDetail | null
  submittedAnswerIdsByQuestion?: Record<string, string>
  fullSessionSubmitted: boolean
  /** Bản nháp hiện tại để khôi phục an toàn sau khi reload trang. */
  draftAnswerText?: string
  voiceBaselineTranscript?: string
  draftAnswerMode?: 'voice' | 'text'
  showBuffer?: boolean
  bufferDeadlineTimestamp?: number | null
}

function restoredAnswerMode(
  runtime: Pick<StoredPracticeRuntime, 'questions' | 'currentQuestionIndex' | 'draftAnswerMode'>,
  examInputMode: ExamInputMode,
) {
  return resolvePracticeMode(
    runtime.questions[runtime.currentQuestionIndex],
    runtime.draftAnswerMode ?? 'voice',
    examInputMode === 'VoiceOnly',
  )
}

function storageKey(sessionId: string) {
  return `${STORAGE_PREFIX}${sessionId}`
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((item) => typeof item === 'string')
  )
}

function isPendingSubmission(value: unknown): value is PendingPracticeSubmission {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Partial<PendingPracticeSubmission>
  return (
    typeof candidate.questionId === 'string' &&
    typeof candidate.answerText === 'string' &&
    typeof candidate.isFollowUp === 'boolean' &&
    (candidate.parentAnswerId === null || typeof candidate.parentAnswerId === 'string') &&
    typeof candidate.attemptedAt === 'string' &&
    !Number.isNaN(Date.parse(candidate.attemptedAt)) &&
    Array.isArray(candidate.knownAnswerIds) &&
    candidate.knownAnswerIds.every((answerId) => typeof answerId === 'string')
  )
}

function isStoredRuntime(value: unknown): value is StoredPracticeRuntime {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Partial<StoredPracticeRuntime>
  return (
    candidate.version === 1 &&
    typeof candidate.sessionId === 'string' &&
    typeof candidate.studentId === 'string' &&
    typeof candidate.transcriptBufferSeconds === 'number' &&
    typeof candidate.config === 'object' &&
    candidate.config !== null &&
    Array.isArray(candidate.questions) &&
    Array.isArray(candidate.drafts) &&
    typeof candidate.currentQuestionIndex === 'number' &&
    typeof candidate.mainQuestionsCompleted === 'number' &&
    typeof candidate.questionDifficulties === 'object' &&
    candidate.questionDifficulties !== null &&
    (candidate.activeFollowUp === null || typeof candidate.activeFollowUp === 'object') &&
    (candidate.pendingSubmission === undefined ||
      candidate.pendingSubmission === null ||
      isPendingSubmission(candidate.pendingSubmission)) &&
    (candidate.pendingAnswerId === null || typeof candidate.pendingAnswerId === 'string') &&
    (candidate.resolvedAnswer === undefined ||
      candidate.resolvedAnswer === null ||
      typeof candidate.resolvedAnswer === 'object') &&
    (candidate.submittedAnswerIdsByQuestion === undefined ||
      isStringRecord(candidate.submittedAnswerIdsByQuestion)) &&
    typeof candidate.fullSessionSubmitted === 'boolean'
  )
}

function getSafeSessionStorage(): Storage | null {
  try {
    if (typeof window === 'undefined') return null
    return window.sessionStorage ?? null
  } catch {
    return null
  }
}

export function savePracticeRuntime(runtime: StoredPracticeRuntime) {
  try {
    const normalizedExamInputMode = normalizeExamInputMode(
      runtime.examInputMode ?? runtime.config.examInputMode,
    )
    const normalizedRuntime: StoredPracticeRuntime = {
      ...runtime,
      examInputMode: normalizedExamInputMode,
      config: {
        ...runtime.config,
        examInputMode: normalizedExamInputMode,
      },
      draftAnswerMode: restoredAnswerMode(runtime, normalizedExamInputMode),
    }
    getSafeSessionStorage()?.setItem(
      storageKey(normalizedRuntime.sessionId),
      JSON.stringify(normalizedRuntime),
    )
  } catch {
    // Bỏ qua QuotaExceededError / SecurityError để không làm văng phiên luyện tập.
  }
}

export function loadPracticeRuntime(sessionId: string): StoredPracticeRuntime | null {
  try {
    const rawValue = getSafeSessionStorage()?.getItem(storageKey(sessionId))
    if (!rawValue) return null
    const value = safeJsonParse<unknown>(rawValue, null)
    if (!isStoredRuntime(value)) return null
    const examInputMode = normalizeExamInputMode(
      value.examInputMode ?? value.config.examInputMode,
    )
    return {
      ...value,
      examInputMode,
      config: {
        ...value.config,
        examInputMode,
      },
      pendingSubmission: value.pendingSubmission ?? null,
      submittedAnswerIdsByQuestion: value.submittedAnswerIdsByQuestion ?? {},
      draftAnswerText: value.draftAnswerText ?? '',
      voiceBaselineTranscript: value.voiceBaselineTranscript ?? value.draftAnswerText ?? '',
      draftAnswerMode: restoredAnswerMode(value, examInputMode),
      showBuffer: value.showBuffer ?? false,
      bufferDeadlineTimestamp: value.bufferDeadlineTimestamp ?? null,
    }
  } catch {
    return null
  }
}

export function removePracticeRuntime(sessionId: string) {
  try {
    getSafeSessionStorage()?.removeItem(storageKey(sessionId))
  } catch {
    // Bỏ qua lỗi truy cập storage.
  }
}

export function clearPracticeRuntimes() {
  try {
    const storage = getSafeSessionStorage()
    if (!storage) return
    const keys: string[] = []
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i)
      if (key && key.startsWith(STORAGE_PREFIX)) {
        keys.push(key)
      }
    }
    for (const key of keys) {
      storage.removeItem(key)
    }
  } catch {
    // Bỏ qua lỗi truy cập storage.
  }
}
