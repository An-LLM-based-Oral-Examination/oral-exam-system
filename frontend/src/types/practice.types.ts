/**
 * Hợp đồng dữ liệu MF-01 dùng chung giữa giao diện, REST API và PracticeHub.
 */

export type SubmissionStatus = 'PENDING' | 'QUEUED' | 'GRADED' | 'PENDING_RETRY' | 'FAILED'

export type PracticeMode = 'PER_QUESTION' | 'FULL_SESSION' | 'LIVE_VOICE'

export type ApiPracticeMode = 'per_question' | 'full_session' | 'live_voice'

export type LivePracticePersona = 'se_tech_lead' | 'se_client' | 'ent_examiner'

export type LivePracticeTerminationReason =
  | 'completed_by_student'
  | 'time_limit_reached'
  | 'idle_timeout'
  | 'off_topic_terminated'
  | 'prompt_injection_terminated'
  | 'connection_lost'

export type LivePracticeStoredTerminationReason = LivePracticeTerminationReason | 'aborted'

export type LivePracticeTurnRole = 'student' | 'examiner'

export interface LivePracticeTurn {
  role: LivePracticeTurnRole
  text: string
  timestampMs: number
}

export interface CreateLivePracticeTokenRequest {
  courseId: string
  difficulty?: PracticeDifficulty
  persona?: LivePracticePersona
}

export interface CreateLivePracticeTokenResponse {
  sessionId: string
  courseCode: string
  courseName: string
  isEnglishCourse: boolean
  activeClosCount: number
  ephemeralToken: string
  model: string
  expiresAtUtc: string
  maxDurationSeconds: number
  idleTimeoutSeconds: number
  maxOffTopicStrikes: number
  remainingSessionsTodayForCourse: number
  questionId?: string | null
  questionTitle?: string | null
  questionContent?: string | null
  cloCode?: string | null
  persona?: LivePracticePersona | null
}

export interface CompleteLivePracticeSessionRequest {
  turns: LivePracticeTurn[]
  durationSeconds: number
  offTopicStrikes: number
  terminationReason: LivePracticeTerminationReason
}

export interface LivePracticeScorecardDetail {
  criterionId: string
  criterionName: string
  score: number
  maxScore: number
  comment: string | null
}

export interface CompleteLivePracticeSessionResponse {
  sessionId: string
  summaryText: string
  isSuspicious: boolean
  suspiciousReason?: string | null
  terminationReason: LivePracticeStoredTerminationReason
  offTopicStrikes: number
  durationSeconds: number
  answerId?: string | null
  score?: number | null
  confidenceScore?: number | null
  feedback?: string
  details?: LivePracticeScorecardDetail[]
}

export interface AbortLivePracticeSessionRequest {
  reason?: string
  hadAnyUserTurn: boolean
}

export interface AbortLivePracticeSessionResponse {
  sessionId: string
  status: string
  quotaRefunded: boolean
  remainingSessionsTodayForCourse: number
}

export type PracticeDifficulty = 'easy' | 'medium' | 'hard'

export type PracticeDifficultyOption = PracticeDifficulty | 'progressive'

export type PracticeSessionStatus = 'in_progress' | 'completed' | 'abandoned' | 'timed_out'

export type PracticeAnswerStatus = 'pending' | 'grading' | 'graded' | 'failed'

export type ExamInputMode = 'VoiceOnly' | 'VoiceWithTranscriptEdit'

export interface PracticeSessionConfig {
  academicProgramCode?: string | null
  courseId: string
  courseName: string
  courseCode: string
  mode: PracticeMode
  selectedDifficulties: PracticeDifficulty[]
  questionCount: number | null
  microphoneName: string
  examInputMode?: ExamInputMode
}

export interface CourseDto {
  academicProgramCode?: string | null
  id: string
  code: string
  name: string
  credits: number
  transcriptBufferSeconds: number
  maxFollowUpQuestions: number
  hasFollowUp: boolean
  examInputMode: ExamInputMode
  isActive: boolean
  maxLivePracticePerDay?: number | null
}

export interface CourseConfigurationDto {
  academicProgramCode?: string | null
  courseId: string
  courseCode: string
  courseName: string
  transcriptBufferSeconds: number
  maxFollowUpQuestions: number
  hasFollowUp: boolean
  examInputMode: ExamInputMode
  isActive: boolean
  mockExamDurationMinutes?: number
  mockExamTotalQuestions?: number
  mockExamDifficultyDistribution?: string
  mockExamBloomDistribution?: string
  maxLivePracticePerDay?: number | null
}

export type UpdateCourseConfigurationRequest = Pick<CourseConfigurationDto,
  'transcriptBufferSeconds' | 'maxFollowUpQuestions' | 'hasFollowUp' | 'examInputMode' |
  'mockExamDurationMinutes' | 'mockExamTotalQuestions' | 'mockExamDifficultyDistribution'> & {
  maxLivePracticePerDay?: number | null
  clearMaxLivePracticePerDay?: boolean
}

export interface PracticeQuestionMetadata {
  questionTypeId?: string | null
  questionTypeCode?: string | null
  questionTypeName?: string | null
  archetypeCode?: string | null
  audioPreviewUrl?: string | null
  authoringConfigJson?: string | null
  items?: { id: string; orderIndex: number; promptText: string; internalWeight: number }[]
}

export interface PracticeQuestion extends PracticeQuestionMetadata {
  parentQuestionId?: string
  /** Ngữ liệu gốc, nội dung và vị trí ý con khi câu nhiều ý được tách thành từng bước trả lời. */
  stimulusContent?: string
  itemPrompt?: string
  itemPosition?: { number: number; total: number }
  questionId: string
  content: string
  imageUrl?: string | null
  imageAlt?: string | null
  difficulty?: PracticeDifficulty | null
  cloCode?: string | null
  bloomLevel?: string | null
  rubricCriteria: string[]
}

export interface NextPracticeQuestion extends PracticeQuestionMetadata {
  id: string
  content: string
  imageUrl?: string | null
  imageAlt?: string | null
  difficulty: PracticeDifficulty
  cloCode?: string | null
  bloomLevel?: string | null
  questionOrder: number
  rubricCriteria: string[]
}

export interface NextPracticeQuestionResponse {
  hasMoreQuestions: boolean
  message: string | null
  question: NextPracticeQuestion | null
}

export interface StartPracticeSessionRequest {
  questionTypeIds?: string[]
  courseId: string
  difficulty?: PracticeDifficultyOption | null
  questionCount?: number | null
  isFullSession: boolean
  topic?: string | null
  studentId?: string | null
  difficulties?: PracticeDifficulty[] | null
}

export interface StartPracticeSessionResponse {
  sessionId: string
  transcriptBufferSeconds: number
  examInputMode?: ExamInputMode
  questions: PracticeQuestion[]
}

export interface PracticeAnswerMetadata {
  questionItemId?: string | null
  inputModality?: 'VOICE' | 'TEXT' | null
}

export interface SubmitPracticeAnswerRequest extends PracticeAnswerMetadata {
  questionId: string
  studentId: string
  answerText: string
  isFollowUp: boolean
  parentAnswerId?: string | null
}

export interface SubmitPracticeAnswerResponse {
  answerId: string
}

export interface BatchPracticeAnswer extends PracticeAnswerMetadata {
  questionId: string
  answerText: string
  isFollowUp: boolean
  parentAnswerId?: string | null
}

export interface SubmitPracticeBatchRequest {
  studentId: string
  answers: BatchPracticeAnswer[]
}

export interface CompletePracticeSessionResponse {
  message: string
}

export interface PracticeEvaluationDetail {
  criterionId: string
  criterionName: string
  score: number
  maxScore?: number
  comment: string | null
}

export interface PracticeAnswerDetail extends PracticeAnswerMetadata {
  answerId: string
  questionId: string
  answerText: string
  isFollowUp: boolean
  parentAnswerId: string | null
  promptText?: string | null
  status: PracticeAnswerStatus
  submittedAt: string
  totalScore: number | null
  feedback: string | null
  confidenceScore: number | null
  isSuspicious: boolean | null
  needsFollowUp: boolean
  followUpPrompt: string | null
  criteriaScores: PracticeEvaluationDetail[]
}

export interface PracticeSessionDetail {
  academicProgramCode?: string | null
  sessionId: string
  courseId: string
  courseCode: string
  courseName: string
  studentId: string
  studentName: string
  practiceMode: ApiPracticeMode
  status: PracticeSessionStatus
  totalScore?: number | null
  transcriptBufferSeconds: number
  examInputMode?: ExamInputMode
  startedAt: string
  endedAt: string | null
  questions: PracticeQuestion[]
  answers: PracticeAnswerDetail[]
  livePersona?: LivePracticePersona | null
  liveDurationSeconds?: number | null
  liveOffTopicStrikes?: number
  liveTerminationReason?: LivePracticeStoredTerminationReason | null
  liveTranscriptJson?: string | null
  liveSummaryText?: string | null
}

export interface PracticeHistoryItem {
  sessionId: string
  courseId: string
  courseCode: string
  courseName: string
  practiceMode: ApiPracticeMode
  status: PracticeSessionStatus
  startedAt: string
  endedAt: string | null
  totalQuestions: number
  answeredQuestions: number
  averageScore: number | null
  livePersona?: LivePracticePersona | null
  liveDurationSeconds?: number | null
  liveOffTopicStrikes?: number
  liveTerminationReason?: LivePracticeStoredTerminationReason | null
  hasLiveSummary?: boolean
}

export interface UploadAudioResponse {
  transcript: string
}

/** Dữ liệu hiển thị Scorecard hiện có của frontend. */
export interface CriterionScore {
  criterionId: string
  criterionName?: string
  score: number
  maxScore?: number
  comment: string
  questionNumber?: number
}

export interface ScorecardPayload {
  submissionId: string
  totalScore: number
  previousTotalScore?: number | null
  followUpTurnScore?: number | null
  followUpCriterionName?: string | null
  followUpCriterionScore?: number | null
  followUpCriterionMaxScore?: number | null
  criteriaScores: CriterionScore[]
  feedback: string
  needsFollowUp?: boolean
  followUpPrompt?: string | null
  followUpQuestion?: string
}

/** Cấu hình runtime cho chế độ luyện tập tự do MF-01 từ GET /api/v1/practice/config. */
export interface PracticeRuntimeConfigDto {
  minMixedPracticeQuestions: number
  maxMixedPracticeQuestions: number
  maxPracticeQuestionsPerSession: number
  maxPracticeFollowUpQuestions: number
  sessionInactivityTimeoutMinutes: number
  transcriptBufferSeconds: number
  examInputMode?: ExamInputMode
  courseId?: string | null
  liveEnabled?: boolean
  liveMaxSessionsPerCoursePerDay?: number
  liveRemainingSessionsTodayForCourse?: number | null
  liveMaxDurationSeconds?: number
  liveIdleTimeoutSeconds?: number
  liveMaxOffTopicStrikes?: number
}

/** Tên tương thích cho những component cũ còn dùng PracticeSession. */
export type PracticeSession = PracticeSessionDetail
