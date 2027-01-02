/** MF-04 contracts returned by the official-exam, proctor and student APIs. */
import type {
  ExamQuestionItemDto,
  KioskQuestionItemDto,
  KioskWritingDraftStateDto,
  QuestionArchetype,
  RoleplayResponseMode,
  RubricBandDescriptor,
  SlotGradingMode,
} from '@/types/mf04V3.types'

type OfficialExamInputMode = string
export type ExamAttemptType = 'FE' | 'RE'
export type ExamTicketStatus =
  'SCHEDULED' | 'IN_PROGRESS' | 'SUBMITTED' | 'AI_GRADED' | 'AUDITED' | 'PUBLISHED' | 'LOCKED'

export type EvidenceTimelineMarkerKind =
  | 'RUBRIC_MATCH'
  | 'SILENCE_GAP'
  | 'SUSPICIOUS'
  | 'ANTI_CHEAT'

export interface EvidenceTimelineMarker {
  startSec: number
  endSec: number
  kind: EvidenceTimelineMarkerKind
  label: string
  criterionId?: string | null
  criterionName?: string | null
  severity?: string | null
  quote?: string | null
  eventType?: string | null
}

export type DualModelGradingStatusCode =
  | 'GEMINI_PASS'
  | 'DUAL_PASS'
  | 'DUAL_PASS_SKIPPED'
  | 'COUNCIL_R1_AGREEMENT'
  | 'COUNCIL_ESCALATED'
  | 'COUNCIL_R2_CONVERGED'
  | 'COUNCIL_R2_DIVERGED'
  | 'ROUND2_PARTIAL_FAILURE'
  | 'DUAL_MODEL_DEGRADED'
  | 'DUAL_MODEL_DEGRADED_GEMINI_DOWN'

export interface DualModelGradingSummary {
  statusCode: DualModelGradingStatusCode | string
  judgeARound1Model?: string | null
  judgeBRound1Model?: string | null
  judgeAModel: string | null
  judgeBModel: string | null
  judgeARound1Score: number | null
  judgeBRound1Score: number | null
  round1Delta: number | null
  hasRound2: boolean
  judgeARound2Score: number | null
  judgeBRound2Score: number | null
  round2Delta: number | null
  judgeAShift: number | null
  judgeBShift: number | null
  judgeAFinalScore: number | null
  judgeBFinalScore: number | null
  judgeAWeight: number | null
  judgeBWeight: number | null
  finalScore: number | null
  confidenceScore: number | null
  isDegradedSingleModel: boolean
  judgeAReasoning: string | null
  judgeBReasoning: string | null
}

export interface AuditCriterionEvidenceItem {
  aiComment?: string | null
  criterionId: string
  criterionName: string
  maxScore: number
  aiScore: number | null
  auditedScore: number | null
  comment: string | null
  bandDescriptors?: RubricBandDescriptor[] | null
}

export interface PronunciationPhonemeIssueEvidence {
  phoneme: string
  accuracyScore: number | null
}

export interface PronunciationWordEvidence {
  word: string
  offsetMs: number
  durationMs: number
  accuracyScore: number | null
  errorType: string
  phonemeIssues?: PronunciationPhonemeIssueEvidence[] | null
  suspectedMissingEnding?: boolean
}

/** Trạng thái chấm phát âm Azure do BE trả về (additive, tương thích ngược). */
export type PronunciationAssessmentStatus =
  | 'AVAILABLE'
  | 'NOT_ENABLED'
  | 'PENDING'
  | 'NO_SPEECH'
  | 'SERVICE_ERROR'

export interface PronunciationAssessmentEvidence {
  provider: string
  assessmentMode: 'SCRIPTED' | 'UNSCRIPTED' | string
  locale: string
  accuracyScore: number | null
  fluencyScore: number | null
  prosodyScore: number | null
  completenessScore: number | null
  pronunciationScore: number | null
  speechRateWpm: number | null
  pauseCount: number
  mispronouncedWordCount: number
  omissionCount: number
  words: PronunciationWordEvidence[]
  assessedAt: string
}

interface AuditRoleplayReply {
  roleplayResponseMode?: RoleplayResponseMode | null
  roleplayReplyText?: string | null
  roleplayHasOriginalAudio?: boolean
  followUpGenerationStatus?: string | null
}

export interface AuditMainSubmissionItem extends AuditRoleplayReply {
  reviewConfigJson?: string | null
  questionAudioUrl?: string | null
  itemAudioUrl?: string | null
  sampleAnswer?: string | null
  keyPoints?: string | null
  scoringGuidance?: string | null
  sourcePrompt?: string | null
  sourceWriting?: string | null
  requiresPronunciationReview?: boolean
  answerStatus?: string | null
  gradingStatus?: string | null
  followUpGenerationStatus?: string | null
  gradingFailureCode?: string | null
  submissionId: string
  examQuestionId: string
  orderIndex: number
  questionTitle: string | null
  questionContent: string | null
  questionImageUrl: string | null
  questionImageDescription: string | null
  audioR2Url: string | null
  audioHashSha256: string | null
  transcriptWhisper: string | null
  timestampsWhisper: string | null
  aiScore: number | null
  confidenceScore: number | null
  isSuspicious: boolean
  suspiciousReason: string | null
  finalScore: number | null
  cotTrace: string | null
  dualModelGrading?: DualModelGradingSummary | null
  sectionId: string | null
  sectionOrderIndex: number | null
  sectionTitle: string | null
  questionTypeName: string | null
  maxPoints: number | null
  effectiveMaxPoints?: number | null
  weightedAiScore: number | null
  weightedFinalScore: number | null
  archetypeCode?: QuestionArchetype | null
  gradingMode?: SlotGradingMode | null
  questionItemId?: string | null
  questionItemOrderIndex?: number | null
  questionItemPrompt?: string | null
  questionItemWeight?: number | null
  questionItemExpectedAnswer?: string | null
  questionItemScoringNotes?: string | null
  writtenAnswerText?: string | null
  criterionDetails?: AuditCriterionEvidenceItem[]
  timelineMarkers?: EvidenceTimelineMarker[]
  pronunciationAssessment?: PronunciationAssessmentEvidence | null
  pronunciationAssessmentStatus?: PronunciationAssessmentStatus | null
  clozeMissingEndingScorePercent?: number | null
  clozeFullCreditAccuracyThreshold?: number | null
}

export interface AuditFollowUpEvidenceItem extends AuditRoleplayReply {
  submissionId: string
  parentSubmissionId?: string | null
  examQuestionId?: string | null
  gradingStatus?: string | null
  followUpGenerationStatus?: string | null
  gradingFailureCode?: string | null
  isSuspicious?: boolean
  suspiciousReason?: string | null
  followUpIndex: number
  followUpPrompt: string | null
  transcriptWhisper: string | null
  timestampsWhisper?: string | null
  audioR2Url: string | null
  audioHashSha256: string | null
  aiScore: number | null
  finalScore: number | null
  cotTrace: string | null
  dualModelGrading?: DualModelGradingSummary | null
  criterionDetails?: AuditCriterionEvidenceItem[] | null
  timelineMarkers?: EvidenceTimelineMarker[]
  pronunciationAssessment?: PronunciationAssessmentEvidence | null
  pronunciationAssessmentStatus?: PronunciationAssessmentStatus | null
}

export interface AuditEvidenceItem {
  missingQuestions?: AuditMainSubmissionItem[]
  ticketId: string
  studentCode: string
  fullName: string
  seatNumber: number
  status: ExamTicketStatus | string
  audioR2Url: string | null
  audioHashSha256: string | null
  transcriptWhisper: string | null
  timestampsWhisper?: string | null
  aiScore: number | null
  confidenceScore: number | null
  isSuspicious: boolean
  suspiciousReason: string | null
  cotTrace: string | null
  dualModelGrading?: DualModelGradingSummary | null
  finalScore: number | null
  isLocked: boolean
  submissionId?: string | null
  overrideReason?: string | null
  isManuallyReviewed?: boolean
  auditedByName?: string | null
  questionId?: string | null
  questionTitle?: string | null
  questionContent?: string | null
  questionImageUrl?: string | null
  questionImageDescription?: string | null
  sectionId?: string | null
  sectionOrderIndex?: number | null
  sectionTitle?: string | null
  questionTypeName?: string | null
  maxPoints?: number | null
  effectiveMaxPoints?: number | null
  weightedAiScore?: number | null
  weightedFinalScore?: number | null
  ticketTotalAiScore?: number | null
  ticketTotalFinalScore?: number | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
  hasNoAnswers?: boolean
  answeredSubmissionCount?: number
  criterionDetails?: AuditCriterionEvidenceItem[]
  mainSubmissions?: AuditMainSubmissionItem[]
  followUpItems?: AuditFollowUpEvidenceItem[]
  timelineMarkers?: EvidenceTimelineMarker[]
  pronunciationAssessment?: PronunciationAssessmentEvidence | null
  pronunciationAssessmentStatus?: PronunciationAssessmentStatus | null
}

export interface ExamAntiCheatLog {
  id: string
  ticketId: string
  shiftId: string
  studentId: string
  clientEventId: string
  studentCode: string
  studentName: string
  eventType: string
  severity: string
  details: string | null
  violationCount: number
  occurredAt: string
  isLocked?: boolean
  remainingStrikes?: number
}

export type AntiCheatLogItem = ExamAntiCheatLog

export interface ExamSetQuestion {
  questionId: string
  orderIndex: number
  title: string
  content: string
  bloomLevel: string
  difficulty: string
  isDuplicate: boolean
  duplicateInSets: string[]
  archetypeCode?: QuestionArchetype
  audioObjectKey?: string | null
  hasAudio?: boolean
  authoringConfigJson?: string | null
  itemCount?: number
  items?: ExamQuestionItemDto[]
}

export interface ExamSet {
  id: string
  structureId: string
  courseId: string
  courseCode: string
  academicProgramCode?: string | null
  sessionId: string | null
  createdBy: string | null
  setCode: string
  status: string
  approvedBy: string | null
  reviewNotes: string | null
  submittedAt: string | null
  approvedAt: string | null
  handedOverAt: string | null
  generatedAt: string
  isActive: boolean
  questions: ExamSetQuestion[]
}

export interface PublishGradesResponse {
  shiftId: string
  totalPublished: number
  publishedAt: string
  message: string
}

/** Kept for backwards compatibility; the backend derives the actor from the access token. */
export interface PublishGradesRequest {
  lecturerId?: string
  confirmEarlyPartialPublish?: boolean
}

export interface PublishSessionGradesResponse {
  sessionId: string
  publishedShiftCount: number
  totalPublishedTickets: number
  publishedAt: string
  sessionStatus: string
  message: string
}

export interface UnpublishExamShiftResponse {
  success: boolean
  shiftId: string
  isExamPublished: boolean
  message: string
}

export interface RetakeCandidateFromFe {
  studentId: string
  studentCode: string
  fullName: string
  email: string
  feScore: number | null
  retakeReason: string
}

export interface RetakeCandidatesFromFeResponse {
  reSessionId: string
  feSessionId: string | null
  feSessionTitle: string | null
  candidates: RetakeCandidateFromFe[]
  unpublishedFeTicketCount?: number
  warningMessage?: string | null
}

export interface PublishExamShiftResponse {
  success: boolean
  shiftId: string
  message: string
}

export type ExamDistributionMode = 'SHARED_PER_SHIFT' | 'UNIQUE_PER_STUDENT' | 'LEGACY'

export interface OfficialExamSession {
  examDistributionMode?: ExamDistributionMode
  id: string
  courseId: string
  courseCode?: string | null
  courseName?: string | null
  semesterId?: string | null
  academicProgramId?: string | null
  academicProgramCode?: string | null
  academicProgramName?: string | null
  examAttemptType?: ExamAttemptType
  examStructureId?: string | null
  title: string
  examDate: string
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  examInputMode: OfficialExamInputMode
  transcriptBufferSeconds: number
  status: string
  candidateCount?: number
  allocatedCandidateCount?: number
  requiredSetCount?: number | null
  reusePercent?: number | null
  preparationDeadline?: string | null
  preparationStatus?: string | null
  handedOverSetCount?: number
  activeShiftCount?: number
  blueprintDurationMinutes?: number | null
  hasShiftDurationMismatch?: boolean
  operationalStage?: string | null
  pendingHours?: number | null
  isOverdueSla?: boolean
}

export interface GetOfficialExamSessionsParams {
  courseId?: string
  semesterId?: string
  academicProgramId?: string
  examAttemptType?: ExamAttemptType
  status?: string
}

export interface ExamStructure {
  id: string
  courseId: string
  courseCode: string
  createdBy: string
  name: string
  totalQuestions: number
  durationMinutes: number
  bloomDistribution: string
  isActive: boolean
  createdAt: string
  requiredSetCount?: number
  slotDefinitions?: string | null
}

export interface GetExamStructuresParams {
  courseId?: string
  isActive?: boolean
  mockOnly?: boolean
}

export interface GetExamSetsParams {
  courseId: string
  sessionId?: string
  status?: string
}

export interface CreateExamStructureRequest {
  courseId: string
  name: string
  totalQuestions?: number
  durationMinutes?: number
  bloomDistribution?: string | null
  isActive?: boolean
}

export interface UpdateExamStructureRequest {
  name: string
  totalQuestions?: number
  durationMinutes?: number
  bloomDistribution?: string | null
  isActive?: boolean
  requiredSetCount?: number
  slotDefinitions?: string | null
}

export interface CreateOfficialExamSessionRequest {
  courseId: string
  semesterId?: string | null
  examStructureId: string | null
  title?: string | null
  examDate: string
  examAttemptType?: ExamAttemptType
  hasFollowUp?: boolean
  maxFollowUpQuestions?: number
  examInputMode?: OfficialExamInputMode | null
  transcriptBufferSeconds?: number
}

export interface UpdateOfficialExamSessionRequest {
  examStructureId?: string | null
  title: string
  examDate: string
  examInputMode?: OfficialExamInputMode | null
  transcriptBufferSeconds?: number
}

export interface DeleteOfficialExamSessionOptions {
  clearUnallocatedCandidates?: boolean
  forceCleanDraftSession?: boolean
}

export interface DeleteExamShiftOptions {
  revokeUnusedTickets?: boolean
}

export interface ExamShift {
  originalStartTime?: string | null
  originalEndTime?: string | null
  bufferWarning?: string | null
  id: string
  sessionId: string
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  extendedEndTime?: string | null
  proctorUserId: string | null
  examinerUserId: string | null
  examinerName: string | null
  proctorName: string | null
  status: string
  isExamPublished?: boolean
  isGradesPublished?: boolean
  gradingFinalizedAt?: string | null
  gradesPublishedAt?: string | null
  certificateHash?: string | null
  examAttemptType?: ExamAttemptType
  maxSeats?: number
  assignedTicketsCount?: number
  remainingSeats?: number
  checkInPhotoPolicy?: CheckInPhotoPolicy
  allowMultipleDisplays?: boolean
  enforceUniqueDevice?: boolean
  enableKeyboardLockdown?: boolean
  enableFocusMonitoring?: boolean
  policyVersion?: number
  examinerTeachingOverlapCount?: number
  pendingHours?: number | null
  isOverdueSla?: boolean
}

export type CheckInPhotoPolicy =
  | 'REQUIRED_WITH_PROCTOR_FALLBACK'
  | 'REQUIRED_PHOTO_ONLY'
  | 'DISABLED'

export interface KioskEnvironmentPolicy {
  shiftId: string
  allowMultipleDisplays: boolean
  enforceUniqueDevice: boolean
  enableKeyboardLockdown: boolean
  enableFocusMonitoring: boolean
  checkInPhotoPolicy: CheckInPhotoPolicy
  policyVersion: number
}

export interface GetExamShiftsParams {
  sessionId?: string
  semesterId?: string
  academicProgramId?: string
  proctorUserId?: string
  examinerUserId?: string
  status?: string
}

export interface CreateExamShiftRequest {
  sessionId: string
  shiftName?: string | null
  roomLab?: string | null
  startTime: string
  endTime: string
  proctorUserId: string
  examinerUserId: string
  maxSeats?: number
  checkInPhotoPolicy?: CheckInPhotoPolicy
  allowMultipleDisplays?: boolean
  enforceUniqueDevice?: boolean
  enableKeyboardLockdown?: boolean
  enableFocusMonitoring?: boolean
  evictOverflowToWaitingList?: boolean
}

export interface UpdateExamShiftRequest {
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  proctorUserId: string
  examinerUserId: string
  maxSeats?: number | null
  checkInPhotoPolicy?: CheckInPhotoPolicy
  allowMultipleDisplays?: boolean
  enforceUniqueDevice?: boolean
  enableKeyboardLockdown?: boolean
  enableFocusMonitoring?: boolean
  evictOverflowToWaitingList?: boolean
}

export interface AssignExamTicketRequest {
  shiftId: string
  studentCode: string
  studentId?: string
  seatNumber: number
  ipAddress?: string | null
  allowWithoutExamSet?: boolean
}

export interface UpdateExamTicketRequest {
  targetShiftId?: string | null
  seatNumber?: number | null
}

export interface ExamTicket {
  id: string
  shiftId: string
  studentId: string
  candidateId?: string | null
  studentCode: string | null
  fullName?: string | null
  seatNumber: number
  ipAddress: string | null
  deviceId?: string | null
  deviceLockedAt?: string | null
  deviceUnlockCount?: number
  status: ExamTicketStatus | string
  checkedInAt: string
  sessionSetId?: string | null
  examSetId: string | null
  setCode?: string | null
  examCode?: string | null
  examStartedAt?: string | null
  examDeadlineUtc?: string | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
  hasNoAnswers?: boolean
  answeredSubmissionCount?: number
}

export interface BulkExamTicketImportIssue {
  sourceRow: number | null
  code: string
  field: string | null
  message: string
}

export interface BulkExamTicketImportPreviewRow {
  sourceRow: number
  studentCode: string
  fullName: string | null
  seatNumber: number | null
  ipAddress: string | null
  setCode: string | null
  isValid: boolean
  errors: BulkExamTicketImportIssue[]
  issues?: string[]
}

export interface BulkExamTicketImportPreview {
  shiftId: string
  totalRowCount: number
  validRowCount: number
  errorRowCount: number
  availableHandedOverSetCount: number
  rows: BulkExamTicketImportPreviewRow[]
  globalErrors: BulkExamTicketImportIssue[]
  reservedExamSetCodes?: string[]
  maxSeats?: number
  existingTicketCount?: number
  remainingSeats?: number
  canCommit: boolean
}

export interface BulkExamTicketImportCommitResult {
  shiftId: string
  createdTicketCount: number
  tickets: ExamTicket[]
}

export interface KioskRecordingStateDto {
  questionItemId: string | null
  recordingCount: number
  playbackUrl: string | null
  selectedTakeNumber: number
  isFinalized: boolean
}

export interface WorkstationExamQuestion {
  englishStt?: boolean
  questionId: string
  orderIndex: number
  title: string
  content: string
  bloomLevel: string
  difficulty: string
  imageUrl: string | null
  imageDescription: string | null
  structureSlotId?: string | null
  sectionId?: string | null
  sectionOrderIndex?: number | null
  slotOrderInSection?: number | null
  questionTypeName?: string | null
  maxPoints?: number | null
  inputMode?: 'VoiceOnly' | 'VoiceWithTranscriptEdit' | null
  transcriptBufferSeconds?: number | null
  hasFollowUp?: boolean | null
  maxFollowUpQuestions?: number | null
  archetypeCode?: QuestionArchetype
  gradingMode?: SlotGradingMode
  durationSeconds?: number | null
  prepSeconds?: number | null
  minSubItems?: number
  maxSubItems?: number
  contextSourceSlotId?: string | null
  maxAudioPlays?: number | null
  maxReRecordings?: number
  allowRecordingPlayback?: boolean
  allowNotepad?: boolean
  keepStimulusVisible?: boolean
  audioObjectKey?: string | null
  audioPresignedUrl?: string | null
  audioPresignedExpiresAt?: string | null
  authoringConfigJson?: string | null
  items?: KioskQuestionItemDto[]
  savedWritingDraft?: KioskWritingDraftStateDto | null
  recordingStates?: KioskRecordingStateDto[] | null
}

export interface StudentWorkstationTicket {
  id: string
  shiftId: string
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  shiftStatus: string
  sessionTitle: string
  studentId: string
  seatNumber: number
  status: ExamTicketStatus | string
  examSetId: string | null
  examSetCode: string | null
  examCode?: string | null
  examInputMode: OfficialExamInputMode | null
  transcriptBufferSeconds: number
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  questions: WorkstationExamQuestion[]
  submittedQuestionItemIds?: string[] | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
  requireCheckInPhoto?: boolean
  checkInPhotoPolicy?: CheckInPhotoPolicy
  directCheckInVerificationStatus?: DirectCheckInVerificationStatus
  directCheckInVerificationRequestedAtUtc?: string | null
  directCheckInVerificationConfirmedAtUtc?: string | null
  examDistributionMode?: ExamDistributionMode
}

export interface TicketCheckInPhotoResponse {
  ticketId: string
  hasCheckInPhoto: boolean
  capturedAtUtc: string
  sha256: string
  previewUrl: string
  previewExpiresAtUtc: string
  contentType: string
  sizeBytes: number
}

export interface CheckInPhotoUrlResponse {
  ticketId: string
  previewUrl: string
  expiresAtUtc: string
  capturedAtUtc: string
  sha256: string
}

export type DirectCheckInVerificationStatus = 'NONE' | 'PENDING' | 'CONFIRMED'

export interface DirectCheckInVerificationResponse {
  ticketId: string
  shiftId: string
  status: DirectCheckInVerificationStatus
  reason: string
  requestedAtUtc: string
  confirmedByUserId: string | null
  confirmedAtUtc: string | null
  note: string | null
}

export interface AudioUploadAuthorization {
  objectKey: string
  fileName: string
  uploadUrl: string
  expiresAt: string
  requiredHeaders: Record<string, string>
  recordingLeaseToken?: string | null
  recordingLeaseExpiresAtUtc?: string | null
}

export interface SealOfficialExamAudioRequest {
  objectKey?: string | null
  sha256?: string | null
  recordingLeaseToken?: string | null
}

export interface AudioSealResponse {
  ticketId: string
  objectKey: string
  sha256: string
  contentLength: number
  verifiedAt: string
}

export interface OfficialExamAnswerSubmissionRequest {
  examQuestionId: string
  initialVoiceTranscript?: string | null
  transcriptWhisper?: string | null
  timestampsWhisper?: string | null
  timeSpentSeconds: number
  isManuallyEdited?: boolean
}

export interface SubmitOfficialExamRequest {
  answers: OfficialExamAnswerSubmissionRequest[]
  recordingLeaseToken?: string | null
}

export interface SubmitOfficialExamResponse {
  ticketId: string
  status: string
  submittedAt: string
  submissionCount: number
  isKioskLocked?: boolean
}

export interface OfficialExamSubmissionStatusResponse {
  ticketId: string
  status: string
  submittedAt: string | null
  totalSubmissions: number
  pendingSubmissions: number
  gradedSubmissions: number
  failedSubmissions: number
}

export interface OverrideCriterionScore {
  criterionId: string
  auditedScore: number
  lecturerComment?: string | null
  aiScore?: number | null
  comment?: string | null
}

export interface OverrideExamScoreRequest {
  ticketId?: string
  submissionId?: string | null
  auditedScore: number
  overrideReason: string
  criterionDetails?: OverrideCriterionScore[] | null
  criteriaScores?: OverrideCriterionScore[] | null
}

export interface OverrideExamScoreResponse {
  auditId: string
  ticketId: string
  lecturerId: string
  originalAiScore: number
  auditedScore: number
  overrideReason: string
  ticketStatus: string
  isLocked: boolean
  auditedAt: string
}

export interface LockExamTicketResponse {
  ticketId: string
  isLocked: boolean
  lockedAt: string
  status: string
  message: string
}

export interface OfficialExamExportFile {
  blob: Blob
  fileName: string
  contentType: string
  certificateHash: string | null
  signatureThumbprint?: string | null
}

export interface StudentOfficialExamCriterionScore {
  criterionName: string
  score: number
  maxScore: number
  comment: string | null
}

export interface StudentOfficialExamQuestionScorecard {
  reviewConfigJson?: string | null
  pronunciationHints?: string[]
  roleplayTurns?: { followUpIndex: number; prompt: string | null; transcript: string | null }[]
  submissionId?: string | null
  questionId: string
  score: number
  criteriaScores: StudentOfficialExamCriterionScore[]
  strengths: string | null
  weaknesses: string | null
  improvementSuggestions: string | null
  questionTitle: string | null
  questionContent: string | null
  questionImageUrl: string | null
  questionImageDescription: string | null
  studentTranscript: string | null
  lecturerOverrideReason: string | null
  sectionOrderIndex?: number | null
  sectionTitle?: string | null
  maxPoints?: number | null
  effectiveMaxPoints?: number | null
  weightedScore?: number | null
  slotOrder?: number | null
  questionTypeCode?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype | null
  gradingMode?: SlotGradingMode | null
  questionItemId?: string | null
  questionItemOrderIndex?: number | null
  questionItemPrompt?: string | null
  questionItemWeight?: number | null
  writtenAnswerText?: string | null
}

export interface StudentInternalAppealInfo {
  wholeTicketOnly?: boolean
  canAppeal: boolean
  instruction: string
  appealDeadlineDays: number
  appealDeadlineAtUtc: string | null
  canAcknowledge: boolean
  appealEndpoint: string
}

export interface StudentOfficialExamGrade {
  ticketId: string
  studentCode: string
  fullName: string
  courseCode: string
  status: string
  isLocked: boolean
  isAbsent?: boolean
  isSuspended?: boolean
  hasNoAnswers?: boolean
  suspensionReason?: string | null
  totalScore: number | null
  publishedAt: string | null
  publishedBy: string | null
  studentAcknowledgementStatus: string
  detailedScorecard: StudentOfficialExamQuestionScorecard[]
  internalAppeal: StudentInternalAppealInfo
}

export interface AcknowledgeOfficialGradeResponse {
  ticketId: string
  studentId: string
  studentAcknowledgementStatus: string
  acknowledgedAtUtc: string
  message: string
}

export type CandidateImportMode = 'REPLACE' | 'APPEND'

export interface EligibleCourseSessionSummary {
  sessionId: string
  title: string
  status: string
  candidateCount: number
  allocatedCount: number
}

export interface SemesterEligibleExamCourse {
  examDistributionMode?: ExamDistributionMode
  courseId: string
  courseCode: string
  courseName: string
  semesterId: string
  semesterCode: string
  activeClassCount: number
  eligibleStudentCount: number
  maxStudentsPerRoom: number
  recommendedRoomCount: number
  activeExamStructureId: string | null
  activeExamStructureName: string | null
  activeExamStructureDurationMinutes?: number | null
  handedOverExamSetCount: number
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  existingSessionId: string | null
  existingSessionTitle: string | null
  existingSessionStatus: string | null
  feSession: EligibleCourseSessionSummary | null
  reSession: EligibleCourseSessionSummary | null
}

export interface BatchCreateOfficialExamSessionCourseItem {
  courseId: string
  title?: string | null
  examAttemptType?: ExamAttemptType
}

export interface BatchCreateSessionsRequest {
  examDate: string
  examAttemptType?: ExamAttemptType
  examInputMode?: OfficialExamInputMode | null
  transcriptBufferSeconds?: number
  skipExisting?: boolean
  courses: BatchCreateOfficialExamSessionCourseItem[]
}

export interface BatchCreateSessionsResponse {
  semesterId: string
  createdCount: number
  sessions: OfficialExamSession[]
}

export interface CandidateImportIssue {
  sourceRow: number | null
  message: string
}

export interface CandidateImportPreviewRow {
  sourceRow: number
  studentCode: string
  studentId: string | null
  fullName: string | null
  email: string | null
  isEnrolledInSemester: boolean
  alreadyInSession: boolean
  isValid: boolean
  issues: string[]
}

export interface CandidateImportPreviewResponse {
  sessionId: string
  examAttemptType: ExamAttemptType
  mode: CandidateImportMode
  totalRows: number
  validCount: number
  invalidCount: number
  duplicateCount: number
  canCommit: boolean
  existingCandidateCount: number
  projectedTotalCandidates: number
  maxStudentsPerRoom: number
  recommendedTotalRooms: number
  issues: CandidateImportIssue[]
  rows: CandidateImportPreviewRow[]
  willRevokeTicketCount?: number
  preservedTicketCount?: number
  unenrolledWarningCodes?: string[]
  passedInFeCodes?: string[]
}

export interface CandidateImportCommitResponse {
  sessionId: string
  examAttemptType: ExamAttemptType
  mode: CandidateImportMode
  importedCount: number
  totalCandidateCount: number
  recommendedTotalRooms: number
  importedAt: string
  revokedTicketCount?: number
}

export interface SessionCandidateItem {
  studentId: string
  studentCode: string
  fullName: string
  email: string | null
  importedAt: string
  isAllocated: boolean
  ticketId: string | null
  shiftId: string | null
  roomLab: string | null
  seatNumber: number | null
  ticketStatus: string | null
}

export interface GetSessionCandidatesParams {
  search?: string
  allocatedOnly?: boolean
  pageNumber?: number
  pageSize?: number
}

export interface SessionCandidatesResponse {
  sessionId: string
  examAttemptType: ExamAttemptType
  totalCount: number
  allocatedCount: number
  unallocatedCount: number
  pageNumber: number
  pageSize: number
  items: SessionCandidateItem[]
}

export interface OfficialExamStudentLookup {
  studentId: string
  studentCode: string
  fullName: string
  email: string
  isAlreadyCandidate: boolean
  isEnrolledInCourse: boolean
}

export interface AddSessionCandidatesRequest {
  studentCodes?: string[]
  studentIds?: string[]
}

export interface AddSessionCandidatesResponse {
  sessionId: string
  examAttemptType: ExamAttemptType
  addedCount: number
  addedStudentCodes: string[]
  alreadyExistsStudentCodes: string[]
  notFoundStudentCodes: string[]
  totalCandidateCount: number
  recommendedTotalRooms: number
  addedAt: string
  unenrolledWarningCodes?: string[]
  passedInFeCodes?: string[]
}

export interface OfficialExamEnrollmentEstimate {
  sessionId: string
  courseId: string
  courseCode: string
  courseName: string
  semesterId: string
  semesterCode: string
  examAttemptType: ExamAttemptType
  candidateSource: string
  hasImportedCandidates: boolean
  importedCandidateCount: number
  semesterEnrolledCount: number
  eligibleStudentCount: number
  allocatedStudentCount: number
  unallocatedStudentCount: number
  maxStudentsPerRoom: number
  recommendedTotalRooms: number
  recommendedAdditionalRooms: number
  currentShiftRoomCount: number
  currentTotalCapacity: number
  currentAvailableSeats: number
  handedOverExamSetCount: number
}

export interface BatchOpenExamShiftRoomRequest {
  roomLab: string
  maxSeats: number
  proctorUserId: string
  examinerUserId: string
}

export interface BatchOpenShiftsRequest {
  shiftGroupName: string
  startTime: string
  endTime: string
  checkInPhotoPolicy?: CheckInPhotoPolicy
  allowMultipleDisplays?: boolean
  enforceUniqueDevice?: boolean
  enableKeyboardLockdown?: boolean
  enableFocusMonitoring?: boolean
  rooms: BatchOpenExamShiftRoomRequest[]
}

export interface BatchOpenShiftsResponse {
  sessionId: string
  shiftGroupName: string
  createdRoomCount: number
  totalCapacityCreated: number
  shifts: ExamShift[]
}

export interface AutoAllocateStudentsRequest {
  shiftIds?: string[] | null
  assignHandedOverExamSets: boolean
  dryRun: boolean
}

export interface AutoAllocatedRoom {
  shiftId: string
  roomLab: string
  maxSeats: number
  assignedBefore: number
  assignedNow: number
  totalAfter: number
}

export interface AutoAllocatedShiftGroup {
  startTime: string
  endTime: string
  isFinalBalancedShift: boolean
  totalAssignedInGroup: number
  rooms: AutoAllocatedRoom[]
}

export interface AutoAllocateStudentsResponse {
  sessionId: string
  dryRun: boolean
  totalEligibleStudents: number
  previouslyAllocatedCount: number
  newlyAllocatedCount: number
  shiftGroups: AutoAllocatedShiftGroup[]
}

export interface DistributeShiftTicketsRequest {
  allowRandomShuffle?: boolean
}

export interface DistributeShiftTicketsItem {
  ticketId: string
  studentCode: string
  seatNumber: number
  examSetId: string
  examCode?: string | null
}

export interface DistributeShiftTicketsResponse {
  shiftId: string
  totalDistributed: number
  message: string
  distributedTickets: DistributeShiftTicketsItem[]
}

export type OfficialShiftStatusValue = 'scheduled' | 'in_progress' | 'completed' | 'cancelled'

export interface UpdateShiftStatusRequest {
  status: OfficialShiftStatusValue
  reason?: string | null
}

export interface BusyScheduleShift {
  shiftId: string
  sessionId: string
  courseId: string
  courseCode: string
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  proctorUserId: string | null
  examinerUserId: string | null
}

export interface GetBusySchedulesParams {
  semesterId?: string
  excludeSessionId?: string
}

export type ReorganizeShiftOperation =
  | 'SPLIT_TO_NEW_SHIFT'
  | 'MERGE_INTO_SHIFT'
  | 'DISSOLVE_SHIFTS'

export type DissolveStudentMode =
  | 'REDISTRIBUTE_TO_SHIFTS'
  | 'RETURN_TO_WAITING_LIST'

export interface ReorganizeRoomOverride {
  shiftId: string
  roomLab?: string | null
  proctorUserId?: string | null
  examinerUserId?: string | null
}

export interface ReorganizeSessionShiftsRequest {
  operation: ReorganizeShiftOperation
  dryRun: boolean
  sourceShiftIds: string[]
  targetShiftGroupName?: string | null
  targetStartTime?: string | null
  targetEndTime?: string | null
  roomOverrides?: ReorganizeRoomOverride[]
  dissolveStudentMode?: DissolveStudentMode | null
  recipientShiftIds?: string[]
  expandRecipientMaxSeatsUpTo?: number | null
  cancelReason?: string | null
  renumberPreOpenShifts?: boolean
}

export interface ReorganizeShiftConflict {
  shiftId: string
  field: string
  message: string
  suggestedRoomLab?: string | null
  suggestedProctorUserId?: string | null
  suggestedExaminerUserId?: string | null
}

export type ReorganizeRoomPreviewAction = 'MOVED' | 'RECIPIENT' | 'DELETED' | 'CANCELLED' | string

export interface ReorganizeRoomPreview {
  shiftId: string
  shiftName: string
  roomLab: string
  startTime: string
  endTime: string
  maxSeatsBefore: number
  maxSeatsAfter: number
  assignedBefore: number
  assignedAfter: number
  action: ReorganizeRoomPreviewAction
}

export interface ReorganizeSessionShiftsResponse {
  sessionId: string
  operation: ReorganizeShiftOperation | string
  dryRun: boolean
  affectedShiftCount: number
  movedStudentCount: number
  returnedToWaitingCount: number
  clearedDraftPaperTicketCount: number
  cancelledInsteadOfDeletedCount: number
  deletedShiftCount: number
  requiresAdditionalExamSets: boolean
  currentRequiredSetCount: number | null
  minimumRequiredSetCount: number
  conflicts: ReorganizeShiftConflict[]
  roomPreviews: ReorganizeRoomPreview[]
}

export interface ConfigureOfficialExamFollowUpRequest {
  hasFollowUp: boolean
  maxFollowUpQuestions: number
}

export interface UnlockTicketDeviceRequest {
  reason: string
  dataReconciliationConfirmed?: boolean
  requireDeviceChange?: boolean
  forceDeadDeviceReplacement?: boolean
}

export interface UnlockTicketDeviceResponse {
  ticketId: string
  shiftId: string
  studentCode: string
  seatNumber: number
  previousDeviceId: string | null
  deviceUnlockCount: number
  unlockedBy: string
  unlockedAt: string
  reason: string
  deadDeviceReplaced?: boolean
  freezeApplied?: boolean
  reconciliation05ARequired?: boolean
  recoveryIncidentId?: string | null
}

export interface IssueKioskEmergencyExitChallengeRequest {
  reason: string
}

export interface IssueKioskEmergencyExitChallengeResponse {
  challengeId: string
  ticketId: string
  challenge: string
  expiresAtUtc: string
}

export interface OfficialExamAudioPlaybackUrlResponse {
  ticketId: string
  submissionId: string | null
  downloadUrl: string
  audioHashSha256: string | null
  expiresAt: string
}

export interface OfficialExamShiftStaffMember {
  userId: string
  fullName: string
  email: string | null
  username: string | null
  role: string
  detail: string | null
  isCourseAssigned: boolean
  teachingClassOverlapCount?: number
  hasTeachingClassOverlap?: boolean
}

export interface OfficialExamShiftStaffResponse {
  proctors: OfficialExamShiftStaffMember[]
  examiners: OfficialExamShiftStaffMember[]
}

export interface ReassignExamShiftStaffRequest {
  proctorUserId: string
  examinerUserId: string
  reason?: string | null
}

export interface ReassignExamShiftStaffResponse {
  shiftId: string
  proctorUserId: string
  proctorName: string
  examinerUserId: string
  examinerName: string
  updatedAt: string
}

export interface ShiftOverviewSummary {
  totalTickets: number
  scheduledCount: number
  inProgressCount: number
  submittedCount: number
  aiGradedCount: number
  auditedCount: number
  violationLockedCount: number
  finalizedCount: number
  publishedCount: number
  absentCount: number
  suspendedCount: number
  canReassignStaff: boolean
  canMarkAbsent: boolean
  canFinalizeGrading: boolean
  canPublishGrades: boolean
  noAnswerCount?: number
  pending05AReconciliationCount?: number
}

export interface ShiftOverviewStudent {
  reconciliation?: {
    deliveryStatus?: 'PENDING' | 'APPROVED' | null
    deliveryIncidentId?: string | null
    decision: 'CONFIRM_NO_DATA' | 'GRADE_AS_IS' | null
    cause: string
    verification: string | null
    received: number | null
    missing: number | null
    reportedAt: string[]
  }
  ticketId: string
  studentId: string
  studentCode: string
  fullName: string
  seatNumber: number
  status: ExamTicketStatus | string
  isLocked: boolean
  isViolationLocked: boolean
  isSuspended: boolean
  isAbsent: boolean
  examSetCode: string | null
  deviceId: string | null
  deviceUnlockCount: number
  violationCount: number
  aiScore: number | null
  finalScore: number | null
  auditedByName: string | null
  overrideReason: string | null
  submittedAt: string | null
  gradesPublishedAt: string | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
  hasNoAnswers?: boolean
  answeredSubmissionCount?: number
  hasPending05AReconciliation?: boolean
}

export interface ShiftAuditLogItem {
  id: string
  action: string
  actorName: string
  detail: string | null
  createdAt: string
}

export interface ShiftOverview {
  shiftId: string
  sessionId: string
  semesterId?: string | null
  semesterCode: string | null
  semesterName: string | null
  courseId: string
  courseCode: string | null
  courseName: string | null
  examAttemptType: ExamAttemptType
  shiftName: string
  roomLab: string
  maxSeats: number
  startTime: string
  endTime: string
  status: string
  isExamPublished: boolean
  publishedAt: string | null
  isGradesPublished: boolean
  gradingFinalizedAt?: string | null
  gradesPublishedAt: string | null
  certificateHash: string | null
  proctorUserId: string | null
  proctorName: string | null
  proctorEmail: string | null
  examinerUserId: string | null
  examinerName: string | null
  examinerEmail: string | null
  examinerTeachingOverlapCount?: number
  pendingHours?: number | null
  isOverdueSla?: boolean
  examOfficerName: string | null
  summary: ShiftOverviewSummary
  students: ShiftOverviewStudent[]
  recentAuditLogs: ShiftAuditLogItem[]
}

export interface UnsuspendExamTicketRequest {
  reason: string
  reopenForExam?: boolean
}

export interface UnsuspendExamTicketResponse {
  ticketId: string
  shiftId: string
  studentCode: string
  fullName: string
  seatNumber: number
  previousStatus: string
  newStatus: string
  reopenedForExam: boolean
  requeuedGradingJobs: number
  updatedAt: string
  message: string
}

export interface MarkAbsentTicketsResponse {
  shiftId: string
  markedCount: number
  markedStudentCodes: string[]
  updatedAt: string
  message: string
}

export interface FinalizeShiftGradingResponse {
  shiftId: string
  finalizedCount: number
  alreadyFinalizedCount: number
  totalTickets: number
  finalizedAt: string
  message: string
}

export type TicketReconciliationDecision = 'GRADE_AS_IS' | 'FORCE_ZERO'

export interface ResolveTicketReconciliationRequest {
  resolutionDecision: TicketReconciliationDecision
  reason: string
}

export interface ResolveTicketReconciliationResponse {
  ticketId: string
  shiftId: string
  resolutionDecision: TicketReconciliationDecision
  ticketStatus: string
  resolvedAuditCount: number
  resolvedAtUtc: string
  reason: string
}

export interface ConfirmTicketAuditRequest {
  auditedScore?: number | null
  overrideReason?: string | null
  submissionId?: string | null
  acceptedPronunciationIds?: string[]
}
