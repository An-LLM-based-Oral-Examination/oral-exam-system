import type { ResultSection } from '@/lib/resultSection'
import type { QuestionArchetype } from '@/types/mf04V3.types'
/** MF-05 / R6 — Ca thi vấn đáp trên lớp (điểm thành phần). */

export type InClassShiftStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED' | 'FINALIZED'

export type InClassSubmissionStatus =
  | 'JOINED'
  | 'IN_PROGRESS'
  | 'SUBMITTED'
  | 'GRADING'
  | 'GRADED'
  | 'AUDITED'
  | 'FINALIZED'
  | 'ABSENT'
  | 'SUSPENDED'

export type InClassDifficulty = 'easy' | 'medium' | 'hard'

export type InputModality = 'VOICE' | 'TEXT'

/** Chế độ nguồn câu hỏi khi đọc ca (hỗ trợ đọc tương thích ngược ca cũ SELECTED_POOL). */
export type InClassQuestionPoolMode =
  | 'ALL_COURSE_BANK'
  | 'SELECTED_CLOS'
  | 'SELECTED_POOL'
  | 'QUESTION_TYPES'

/** Chế độ nguồn câu hỏi khi tạo ca mới theo thiết kế RC-3 & CT-5. */
export type InClassCreatePoolMode = 'ALL_COURSE_BANK' | 'SELECTED_CLOS' | 'QUESTION_TYPES'

export interface InClassDifficultyCounts {
  easy: number
  medium: number
  hard: number
  total: number
}

export interface InClassCloPoolStat {
  cloId: string
  cloCode: string
  description: string
  counts: InClassDifficultyCounts
}

export interface InClassPoolQuestionTypeStats {
  questionTypeId: string
  code?: string | null
  name: string
  archetypeCode: QuestionArchetype | string
  counts: InClassDifficultyCounts
}

export interface ClassPart {
  questionCount?: number | null
  title: string
  minutes: number
  questionTypeIds: string[]
}

export interface InClassShiftPoolStats {
  classId: string
  courseId: string
  courseCode: string
  isEnglishCourse?: boolean
  courseBankCounts: InClassDifficultyCounts
  clos: InClassCloPoolStat[]
  questionTypes?: InClassPoolQuestionTypeStats[]
}

export interface InClassShiftTypeAllocationInput {
  questionTypeId: string
  questionCount: number
}

export interface InClassShiftTypeAllocationDto {
  questionTypeId: string
  questionTypeCode?: string | null
  questionTypeName: string
  archetypeCode: QuestionArchetype | string
  questionCount: number
}

export interface InClassApprovedBasketQuestion {
  id: string
  title: string
  difficulty: InClassDifficulty
  questionTypeId?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype | string | null
  hasAudio?: boolean
  itemCount?: number
}

export interface InClassAssignedQuestionItem {
  id: string
  orderIndex: number
  promptText: string
  internalWeight: number
}

export interface LecturerClassOption {
  id: string
  name: string
  courseId?: string
  courseCode: string
  courseName: string
  studentCount?: number
}

export interface InClassShift {
  englishStt?: boolean
  id: string
  classId: string
  className: string
  courseCode: string
  courseName?: string
  title: string
  description: string
  status: InClassShiftStatus
  isLocked?: boolean
  startTime: string
  durationMinutes: number
  examDurationMinutes: number | null
  questionCount: number
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  isAutoPublishGrades: boolean
  questionPoolMode: InClassQuestionPoolMode
  selectedDifficulties: InClassDifficulty[]
  selectedCloIds: string[]
  selectedCloCodes?: string[]
  blueprint?: ClassPart[]
  typeAllocations?: InClassShiftTypeAllocationDto[]
  selectedQuestionIds?: string[]
  passwordRotationSeconds: number
  gracePeriodSeconds: number
  joinedCount: number
  submittedCount: number
  createdAt: string
  finalizedAt?: string | null
  endTime?: string | null
  /** Trạng thái tham gia của SV hiện tại: JOINED | IN_PROGRESS | SUBMITTED | GRADED | AUDITED | FINALIZED | ABSENT | SUSPENDED */
  myParticipationStatus?: string | null
  /** Thời điểm SV vào phòng (ISO UTC). */
  myJoinedAt?: string | null
  /** Hết giờ làm bài cá nhân (ISO UTC). */
  myExamEndsAt?: string | null
  /** Số giây còn lại theo đồng hồ server. */
  myRemainingSeconds?: number | null
  /** Điểm chốt của SV hiện tại (chỉ hợp lệ khi ca đã FINALIZED / isLocked). */
  myFinalScore?: number | null
}

export interface CreateInClassShiftRequest {
  classId: string
  shiftName: string
  startTime: string
  endTime: string
  description?: string
  questionPoolMode: InClassCreatePoolMode
  totalQuestionsPerStudent: number
  selectedDifficulties: InClassDifficulty[]
  selectedCloIds?: string[]
  blueprint?: ClassPart[]
  typeAllocations?: InClassShiftTypeAllocationInput[]
  selectedQuestionIds?: string[]
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  isAutoPublishGrades: boolean
  examDurationMinutes: number
}

export interface ActiveTotpPassword {
  shiftId: string
  currentOtpCode: string
  generatedAt: string
  expiresAt: string
  gracePeriodSeconds: number
  remainingSeconds: number
  previousOtpCode?: string | null
}

export type InClassAnswerStatus = 'PENDING' | 'ANSWERED' | 'GRADING' | 'GRADED' | 'AUDITED'

/** Một câu trong bài ca trên lớp — mỗi câu có transcript riêng. */
export interface InClassQuestionAnswer {
  partOrder?: number
  partTitle?: string
  authoringConfigJson?: string | null
  audioPreviewUrl?: string | null
  aiConfidenceScore?: number | null
  answerId: string
  questionId: string
  questionItemId?: string | null
  questionItemOrderIndex?: number | null
  questionItemPromptText?: string | null
  questionItemWeight?: number | null
  inputModality?: InputModality | null
  questionTypeId?: string | null
  questionTypeCode?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype | string | null
  orderIndex: number
  /** Số thứ tự câu hỏi chính (1..N) để định danh nhóm câu chính + câu phụ */
  mainOrderIndex?: number
  title: string
  content?: string | null
  isFollowUp?: boolean
  followUpIndex?: number
  parentSubmissionId?: string | null
  /** Nội dung câu hỏi phụ AI đã hỏi cho lượt trả lời này */
  followUpPrompt?: string | null
  status: InClassAnswerStatus
  transcript?: string | null
  /** Nhận xét / rationale của AI khi chấm câu này */
  hasClozeAudio?: boolean
  aiFeedback?: string | null
  aiScore?: number | null
  /** Điểm GV chỉnh cho câu (null = chưa chỉnh, dùng aiScore) */
  lecturerScore?: number | null
  lecturerComment?: string | null
}

export interface InClassSubmission {
  id: string
  shiftId: string
  studentId: string
  studentCode: string
  studentEmail?: string | null
  studentName: string
  status: InClassSubmissionStatus
  isOnHold?: boolean
  holdReason?: string | null
  aiScore: number | null
  finalScore: number | null
  suspensionReason?: string
  overridden: boolean
  overrideReason?: string | null
  /** @deprecated Dùng answers[].transcript — giữ để tương thích mock cũ */
  transcript?: string | null
  answers: InClassQuestionAnswer[]
  joinedAt: string
  submittedAt?: string | null
}

export interface GradeInClassSubmissionRequest {
  adjustedScore: number
  overrideReason: string
}

export interface GradeInClassAnswerRequest {
  lecturerScore: number
  lecturerComment?: string
}

export interface StudentExamQuestion {
  examInputMode?: string | null
  transcriptBufferSeconds?: number | null
  partTitle?: string
  partOrder?: number
  startSeconds?: number
  endSeconds?: number
  questionId: string
  title: string
  content: string
  imageUrl?: string | null
  imageDescription?: string | null
  questionTypeId?: string | null
  questionTypeCode?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype | string | null
  audioPreviewUrl?: string | null
  authoringConfigJson?: string | null
  items?: InClassAssignedQuestionItem[]
}

/** Kết quả enter / resume phòng làm bài. */
export interface EnterInClassExamResult {
  writingDrafts?: Record<string, string>
  partClockStart?: string
  questions: StudentExamQuestion[]
  joinedAt: string
  examEndsAt: string
  remainingSeconds: number
  timedOut: boolean
  status: string
  isOnHold?: boolean
  holdReason?: string | null
}

export type InClassSecurityAlertType =
  | 'FOCUS_LOSS'
  | 'OTP_BRUTE_FORCE'
  | 'RESUME_DEVICE_MISMATCH'

export type InClassSecurityAlertSeverity = 'warning' | 'high'

export type InClassSecurityEventType = 'FOCUS_LOSS' | 'TAB_SWITCH'

export interface InClassSecurityAlert {
  alertId: string
  shiftId: string
  studentId: string
  studentCode?: string | null
  studentName?: string | null
  alertType: InClassSecurityAlertType
  severity: InClassSecurityAlertSeverity
  message: string
  occurrenceCount: number
  awayDurationSeconds?: number | null
  deviceId?: string | null
  ipAddress?: string | null
  occurredAtUtc: string
}

export interface InClassParticipantHoldState {
  shiftId: string
  studentId: string
  isOnHold: boolean
  reason?: string | null
  updatedByUserId?: string | null
  updatedAtUtc?: string | null
}

export interface StudentExamResult extends ResultSection {
  criteriaScores?: {
    criterionId: string
    criterionName: string
    score: number
    maxScore?: number
    comment: string | null
  }[]
  submissionId: string
  questionId: string
  questionItemId?: string | null
  questionItemOrderIndex?: number | null
  questionItemPromptText?: string | null
  questionItemWeight?: number | null
  inputModality?: InputModality | null
  questionTypeId?: string | null
  questionTypeCode?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype | string | null
  mainOrderIndex?: number
  title: string
  content: string
  transcript: string
  aiScore: number | null
  hasClozeAudio?: boolean
  aiFeedback: string | null
  finalScore: number | null
  lecturerNotes: string | null
  status: string
  isFollowUp?: boolean
  followUpIndex?: number
  parentSubmissionId?: string | null
  followUpPrompt?: string | null
  nextFollowUpPrompt?: string | null
}

export interface InClassNextFollowUp {
  hasMoreFollowUp: boolean
  followUpIndex: number
  maxFollowUpQuestions: number
  parentSubmissionId: string
  questionId: string
  followUpPrompt: string | null
}

export interface SubmitStudentInClassAnswerResponse {
  submissionId: string
  shiftId: string
  questionId: string
  questionItemId?: string | null
  inputModality?: InputModality | null
  status: string
  isFollowUp: boolean
  parentSubmissionId: string | null
  followUpIndex: number
}

export interface FinalizeInClassGradesResponse {
  shiftId: string
  status: InClassShiftStatus
  isLocked: boolean
  finalizedAt: string
  message: string
}
