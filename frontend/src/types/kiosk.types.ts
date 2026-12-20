import type {
  AuditCriterionEvidenceItem,
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
  CheckInPhotoPolicy,
  CheckInPhotoUrlResponse,
  DirectCheckInVerificationStatus,
  ExamAntiCheatLog,
  ExamAttemptType,
  ExamTicket,
  ExamTicketStatus,
  LockExamTicketResponse,
  OverrideCriterionScore,
  OverrideExamScoreRequest,
  OverrideExamScoreResponse,
  StudentWorkstationTicket,
  TicketCheckInPhotoResponse,
  WorkstationExamQuestion,
} from '@/types/officialExam.types'
import type {
  KioskMediaPreCacheItemDto,
  KioskQuestionItemDto,
  KioskSlotStateDto,
  KioskWritingDraftStateDto,
  SlotCompletionReason,
  TicketSlotStatus,
} from '@/types/mf04V3.types'
import type { ProctorSeatItem } from '@/types/proctor.types'

export type {
  AuditCriterionEvidenceItem,
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
  CheckInPhotoPolicy,
  CheckInPhotoUrlResponse,
  DirectCheckInVerificationStatus,
  ExamAntiCheatLog,
  ExamAttemptType,
  ExamTicket,
  ExamTicketStatus,
  KioskMediaPreCacheItemDto,
  KioskQuestionItemDto,
  KioskSlotStateDto,
  KioskWritingDraftStateDto,
  LockExamTicketResponse,
  OverrideCriterionScore,
  OverrideExamScoreRequest,
  OverrideExamScoreResponse,
  ProctorSeatItem,
  SlotCompletionReason,
  StudentWorkstationTicket,
  TicketCheckInPhotoResponse,
  TicketSlotStatus,
  WorkstationExamQuestion,
}

export interface KioskRequestHeaders {
  deviceId?: string | null
  kioskSessionToken?: string | null
  kioskVersion?: string | null
}

export interface WorkstationFollowUpItem {
  submissionId: string
  parentSubmissionId: string | null
  examQuestionId: string
  questionItemId?: string | null
  followUpIndex: number
  followUpPrompt: string | null
  generatedFollowUpPrompt?: string | null
  transcriptWhisper: string | null
  audioObjectKey?: string | null
  audioR2Url: string | null
  audioHashSha256: string | null
  aiScore: number | null
  finalScore: number | null
}

export interface KioskExamSectionDto {
  sectionId: string
  orderIndex: number
  title: string
  description: string | null
  durationMinutes: number
  questionIds: string[]
  hasStrictSlotTimers?: boolean
  allowSlotCarryOver?: boolean
  slotIds?: string[]
}

export type TicketSectionStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'
export type SectionCompletionReason =
  | 'MANUAL_NEXT'
  | 'SECTION_TIMEOUT'
  | 'EXAM_SUBMITTED'
  | 'TICKET_LOCKED'

export interface KioskSectionStateDto {
  sectionStateId: string
  sectionId: string
  sectionOrderIndex: number
  status: TicketSectionStatus
  allocatedSeconds: number
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SectionCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
}

export interface KioskWorkstationTicket extends StudentWorkstationTicket {
  examAttemptType: ExamAttemptType
  isExamPublished: boolean
  isKioskLocked: boolean
  isSuspended?: boolean
  deviceId: string | null
  deviceLockedAt: string | null
  deviceUnlockCount: number
  violationCount: number
  maxViolations: number
  lockThreshold: number
  remainingStrikes: number
  serverNowUtc: string
  followUps: WorkstationFollowUpItem[]
  sessionSetId?: string | null
  examStartedAt?: string | null
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number | null
  remainingShiftSeconds?: number | null
  activeSectionId?: string | null
  sections?: KioskExamSectionDto[]
  sectionStates?: KioskSectionStateDto[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotStateDto[]
  mediaPreCache?: KioskMediaPreCacheItemDto[]
  submittedQuestionItemIds?: string[] | null
}

export type KioskTicketDto = KioskWorkstationTicket

export interface KioskTicketState {
  ticketId: string
  shiftId: string
  status: ExamTicketStatus | string
  isExamPublished?: boolean
  isKioskLocked: boolean
  isSuspended?: boolean
  examStartedAt?: string | null
  violationCount: number
  maxViolations: number
  lockThreshold: number
  remainingStrikes: number
  serverNowUtc: string
  deviceId: string | null
  deviceLockedAt: string | null
  deviceUnlockCount: number
  followUps: WorkstationFollowUpItem[]
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number | null
  activeSectionId?: string | null
  activeSectionDeadlineUtc?: string | null
  activeSectionRemainingSeconds?: number | null
  sectionStates?: KioskSectionStateDto[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotStateDto[]
  submittedQuestionItemIds?: string[] | null
  hasCheckInPhoto?: boolean
  checkInPhotoCapturedAtUtc?: string | null
  requireCheckInPhoto?: boolean
  checkInPhotoPolicy?: import('./officialExam.types').CheckInPhotoPolicy
  directCheckInVerificationStatus?: import('./officialExam.types').DirectCheckInVerificationStatus
  directCheckInVerificationRequestedAtUtc?: string | null
  directCheckInVerificationConfirmedAtUtc?: string | null
}

export interface StartOfficialExamResponse {
  ticketId: string
  examStartedAt: string
  examDeadlineUtc?: string | null
  activeSectionId?: string | null
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  autoSubmittedOnTimeout?: boolean
}

export interface KioskCheckInRequest {
  deviceId?: string | null
  kioskVersion?: string | null
}

export interface KioskCheckInResponse extends ExamTicket {
  deviceId: string | null
  deviceLockedAt: string | null
  deviceUnlockCount: number
  activeSessionToken: string | null
  activeSectionId?: string | null
  sectionStates?: KioskSectionStateDto[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotStateDto[]
  mediaPreCache?: KioskMediaPreCacheItemDto[]
  autoSubmittedOnTimeout?: boolean
}

export interface KioskHeartbeatRequest {
  audioLevelDb?: number | null
  isFullscreen?: boolean | null
  displayCount?: number | null
  deviceId?: string | null
  kioskVersion?: string | null
}

export interface KioskHeartbeatResponse {
  ticketId: string
  shiftId?: string
  status: ExamTicketStatus | string
  shiftStatus?: string | null
  isLocked: boolean
  isSuspended?: boolean
  deviceUnlockRequired: boolean
  shouldTerminateExam: boolean
  notice?: string | null
  remainingShiftSeconds: number | null
  serverNowUtc: string
  examDeadlineUtc?: string | null
  remainingExamSeconds?: number | null
  activeSectionId?: string | null
  activeSectionDeadlineUtc?: string | null
  activeSectionRemainingSeconds?: number | null
  sectionStates?: KioskSectionStateDto[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotStateDto[]
}

export interface CompleteTicketSectionRequest {
  reason: 'MANUAL_NEXT' | 'SECTION_TIMEOUT'
  confirmUnanswered: boolean
}

export interface CompleteTicketSectionResponse {
  ticketId: string
  completedSection: KioskSectionStateDto
  nextSection: KioskSectionStateDto | null
  unusedSecondsCarriedOver: number
  activeSectionId: string | null
  allSectionsFinished: boolean
  serverUtcNow: string
  sectionStates: KioskSectionStateDto[]
  activeSlotId?: string | null
  activeSlotDeadlineUtc?: string | null
  activeSlotRemainingSeconds?: number | null
  slotStates?: KioskSlotStateDto[]
}

export interface CompleteTicketSlotRequest {
  reason: 'MANUAL_NEXT' | 'SLOT_TIMEOUT'
  confirmUnanswered: boolean
}

export interface CompleteTicketSlotResponse {
  ticketId: string
  completedSlot: KioskSlotStateDto
  nextSlot: KioskSlotStateDto | null
  unusedSecondsCarriedOver: number
  activeSlotId: string | null
  activeSectionId: string | null
  allSlotsInSectionFinished: boolean
  serverUtcNow: string
  sectionStates: KioskSectionStateDto[]
  slotStates: KioskSlotStateDto[]
}

export interface ConsumeSlotAudioPlayRequest {
  clientAttemptId?: string | null
}

export interface ConsumeSlotAudioPlayResponse {
  ticketId: string
  slotId: string
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null
  lastAudioPlayedAt: string | null
}

export interface SaveWritingDraftRequest {
  questionItemId?: string | null
  writtenAnswerText: string
  draftVersion: number
  timeSpentSeconds: number
  contentHash?: string | null
}

export interface SaveWritingDraftResponse {
  submissionId: string
  ticketId: string
  questionId: string
  questionItemId: string | null
  draftVersion: number
  wordCount: number
  savedAt: string
  idempotentReplay: boolean
}

export interface RefreshKioskMediaUrlsResponse {
  ticketId: string
  serverUtcNow: string
  mediaPreCache: KioskMediaPreCacheItemDto[]
}

export interface LogAntiCheatEventRequest {
  ticketId: string
  shiftId: string
  studentId?: string | null
  eventType: string
  severity: string
  details?: string | null
  clientEventId?: string
}

export interface LogAntiCheatEventResponse extends ExamAntiCheatLog {
  isLocked: boolean
  maxViolations: number
  lockThreshold: number
  remainingStrikes: number
}

export interface AuthorizeQuestionAudioUploadRequest {
  followUpIndex: number
  questionItemId?: string | null
  expectedSha256Base64?: string | null
  expectedRecordingCount?: number | null
}

export interface SubmitOfficialQuestionAnswerRequest {
  followUpIndex: number
  parentSubmissionId?: string | null
  questionItemId?: string | null
  audioObjectKey?: string | null
  audioHashSha256?: string | null
  recordingLeaseToken?: string | null
  writtenAnswerText?: string | null
  draftVersion?: number | null
  initialVoiceTranscript?: string | null
  transcriptWhisper?: string | null
  timestampsWhisper?: string | null
  timeSpentSeconds: number
  isManuallyEdited?: boolean
  enableTakeSelection?: boolean
  localRecordingCount?: number | null
  confirmedTakeNumber?: number | null
}

export interface SubmitOfficialQuestionAnswerResponse {
  submissionId: string
  ticketId: string
  questionId: string
  questionItemId?: string | null
  followUpIndex: number
  audioObjectKey?: string | null
  audioHashSha256: string
  writtenAnswerText?: string | null
  status: string
  canRequestFollowUp: boolean
  recordingCount?: number
  playbackUrl?: string | null
}

export interface RecordingSelectionRequest {
  questionId: string
  questionItemId?: string | null
  expectedRecordingCount: number
  takeNumber: number
  finalize: boolean
}

export interface RecordingSelectionResult {
  selectedTakeNumber: number
  isFinalized: boolean
  recordingCount: number
  submissionId: string
}

export interface NextOfficialFollowUpResponse {
  hasMoreFollowUp: boolean
  followUpIndex: number
  maxFollowUpQuestions: number
  parentSubmissionId: string
  questionId: string
  followUpPrompt: string | null
}
