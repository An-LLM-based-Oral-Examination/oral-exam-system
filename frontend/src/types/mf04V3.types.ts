import type { BloomLevel, QuestionDifficulty } from '@/types/rubric.types'

export type BlueprintInputMode = 'VoiceOnly' | 'VoiceWithTranscriptEdit'

export type QuestionArchetype =
  | 'ORAL_STANDARD'
  | 'STIMULUS_MULTI_ORAL'
  | 'ORAL_CLOZE_READ_ALOUD'
  | 'TEXT_WRITING'
  | 'ORAL_REPRODUCTION'
  | 'AI_ROLEPLAY'
  | 'AUDIO_PROMPT_ORAL'

export type SlotGradingMode =
  'TRANSCRIPT_RUBRIC' | 'AUDIO_NATIVE_RUBRIC' | 'TEXT_RUBRIC' | 'CROSS_BLOCK_CHECK'

export type TicketSlotStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'TIMED_OUT'

export type SlotCompletionReason =
  'MANUAL_NEXT' | 'SLOT_TIMEOUT' | 'SECTION_TIMEOUT' | 'EXAM_SUBMITTED' | 'TICKET_LOCKED'

export interface ExamQuestionItemInput {
  orderIndex: number
  promptText: string
  expectedAnswer?: string | null
  scoringNotes?: string | null
  internalWeight?: number
  promptTtsAudioKey?: string | null
}

export interface ExamQuestionItemDto {
  id: string
  orderIndex: number
  promptText: string
  expectedAnswer: string | null
  scoringNotes: string | null
  internalWeight: number
  promptTtsAudioKey: string | null
}

export interface UploadQuestionAudioResponse {
  audioObjectKey: string
  previewUrl: string
  expiresAt: string
  contentType: string
  sizeBytes: number
}

export interface QuestionAudioPreviewUrlResponse {
  audioObjectKey: string
  downloadUrl: string
  expiresAt: string
}

export interface KioskQuestionItemDto {
  id: string
  orderIndex: number
  promptText: string
  internalWeight: number
  promptTtsAudioKey: string | null
  promptTtsPresignedUrl: string | null
  promptTtsPresignedExpiresAt: string | null
  savedWritingDraft?: KioskWritingDraftStateDto | null
}

export interface KioskWritingDraftStateDto {
  submissionId: string
  questionId: string
  questionItemId: string | null
  writtenAnswerText: string
  draftVersion: number
  savedAt: string
  isFinalized?: boolean
  isSubmitted?: boolean
}

export interface KioskMediaPreCacheItemDto {
  questionId: string
  questionItemId: string | null
  mediaKind: 'STIMULUS_AUDIO' | 'ITEM_TTS_AUDIO'
  objectKey: string
  downloadUrl: string
  expiresAt: string
}

export interface KioskSlotStateDto {
  slotStateId: string
  sectionStateId: string
  slotId: string
  sectionId: string
  slotOrderInSection: number
  status: TicketSlotStatus
  allocatedSeconds: number | null
  carryOverSeconds: number
  startedAt: string | null
  deadlineUtc: string | null
  completedAt: string | null
  completionReason: SlotCompletionReason | null
  unusedSecondsCarriedOut: number
  remainingSeconds: number
  audioPlayCount: number
  maxAudioPlays: number | null
  remainingAudioPlays: number | null
  lastAudioPlayedAt: string | null
}

export interface CourseQuestionTypeDto {
  id: string
  courseId: string
  code: string | null
  name: string
  description: string | null
  displayOrder: number
  isActive: boolean
  usageCount: number
  canDelete?: boolean
  archetypeCode?: QuestionArchetype
  createdBy: string | null
  createdAt: string
  updatedAt: string
}

export interface CreateCourseQuestionTypeRequest {
  code?: string | null
  name: string
  description?: string | null
  displayOrder: number
  archetypeCode?: QuestionArchetype
}

export interface UpdateCourseQuestionTypeRequest {
  code?: string | null
  name: string
  description?: string | null
  displayOrder: number
  isActive: boolean
  archetypeCode?: QuestionArchetype
}

export interface RubricBandDescriptor {
  band: string
  descriptor: string
}

export interface BlueprintRubricCriterionDto {
  id?: string | null
  criterionName: string
  description?: string | null
  maxScore: number
  weight: number
  bloomLevel?: BloomLevel | null
  orderIndex: number
  bandDescriptors?: RubricBandDescriptor[] | null
}

export interface BlueprintRubricDto {
  id?: string | null
  name: string
  description?: string | null
  totalMaxScore: number
  criteria: BlueprintRubricCriterionDto[]
}

export interface ItemGroupRule {
  passageCount?: number
  code: string
  label: string
  count: number
  weight: number
  missingEndingScorePercent?: number | null
  fullCreditAccuracyThreshold?: number | null
  autoApproveClearMatches?: boolean
}

export type RoleplayResponseMode = 'TEXT_ONLY' | 'AUDIO_ONLY' | 'AUDIO_AND_TEXT'

export interface RoleplayRules {
  minCues: number
  maxCues: number
  /** A missing mode preserves the original blueprint's fixed follow-up limit. */
  responseMode?: RoleplayResponseMode | null
}

interface SlotPresentationRules {
  itemGroups?: ItemGroupRule[] | null
  roleplayRules?: RoleplayRules | null
}

export interface OfficialBlueprintSlotInput extends SlotPresentationRules {
  slotOrderInSection: number
  questionTypeId: string
  cloId: string | null
  difficulty: QuestionDifficulty
  bloomLevel?: BloomLevel | null
  maxPoints: number
  inputMode: BlueprintInputMode
  transcriptBufferSeconds: number | null
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  durationSeconds?: number | null
  prepSeconds?: number | null
  minSubItems?: number
  maxSubItems?: number
  contextSourceSlotId?: string | null
  contextSourceGlobalOrderIndex?: number | null
  gradingMode?: SlotGradingMode | null
  maxAudioPlays?: number | null
  maxReRecordings?: number
  allowRecordingPlayback?: boolean
  allowNotepad?: boolean
  keepStimulusVisible?: boolean
  scoringRuleNotes?: string | null
  authoringGuidelineNotes?: string | null
  rubric?: BlueprintRubricDto | null
}

export interface OfficialBlueprintSectionInput {
  orderIndex: number
  title: string
  description?: string | null
  durationMinutes: number
  hasStrictSlotTimers?: boolean
  allowSlotCarryOver?: boolean
  scoringRuleNotes?: string | null
  authoringGuidelineNotes?: string | null
  rubric?: BlueprintRubricDto | null
  slots: OfficialBlueprintSlotInput[]
}

export interface SaveOfficialBlueprintRequest {
  structureId?: string
  createIndependent?: boolean
  name: string
  sections: OfficialBlueprintSectionInput[]
}

export interface OfficialBlueprintSlotDto extends SlotPresentationRules {
  questionTypeCode?: string | null
  id: string
  sectionId: string
  slotOrderInSection: number
  globalOrderIndex: number
  questionTypeId: string
  questionTypeName: string
  archetypeCode?: QuestionArchetype
  cloId: string | null
  cloCode: string | null
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel | null
  maxPoints: number
  inputMode: BlueprintInputMode
  transcriptBufferSeconds: number | null
  hasFollowUp: boolean
  maxFollowUpQuestions: number
  durationSeconds?: number | null
  prepSeconds?: number | null
  minSubItems?: number
  maxSubItems?: number
  contextSourceSlotId?: string | null
  contextSourceGlobalOrderIndex?: number | null
  gradingMode?: SlotGradingMode | null
  maxAudioPlays?: number | null
  maxReRecordings?: number
  allowRecordingPlayback?: boolean
  allowNotepad?: boolean
  keepStimulusVisible?: boolean
  scoringRuleNotes?: string | null
  authoringGuidelineNotes?: string | null
  rubric?: BlueprintRubricDto | null
}

export interface OfficialBlueprintSectionDto {
  id: string
  orderIndex: number
  title: string
  description: string | null
  durationMinutes: number
  hasStrictSlotTimers?: boolean
  allowSlotCarryOver?: boolean
  scoringRuleNotes?: string | null
  authoringGuidelineNotes?: string | null
  rubric?: BlueprintRubricDto | null
  slots: OfficialBlueprintSlotDto[]
}

export interface OfficialBlueprintDto {
  id: string
  courseId: string
  courseCode: string
  academicProgramCode?: string | null
  name: string
  structureKind: 'OFFICIAL' | string
  version: number
  parentStructureId: string | null
  totalQuestions: number
  easyCount: number
  mediumCount: number
  hardCount: number
  durationMinutes: number
  requiredSetCount: number
  isActive: boolean
  isReferenced: boolean
  createdBy: string
  createdAt: string
  sections: OfficialBlueprintSectionDto[]
}

export interface OfficialBlueprintResponse {
  hasBlueprint: boolean
  blueprint: OfficialBlueprintDto | null
}

export interface SaveOfficialBlueprintResponse {
  blueprint: OfficialBlueprintDto
  createdNewVersion: boolean
  previousStructureId: string | null
}

export interface OfficialBlueprintVersionSummaryDto {
  blueprintGroupId?: string
  id: string
  courseId: string
  name: string
  version: number
  parentStructureId: string | null
  totalQuestions: number
  durationMinutes: number
  sectionCount: number
  requiredSetCount: number
  isActive: boolean
  isReferenced: boolean
  createdAt: string
}

export interface ExamSetBankItemDto {
  submissionBatchId?: string | null
  submittedAt?: string | null
  structureName?: string | null
  isSessionAssignment?: boolean
  id: string
  courseId: string
  structureId: string
  structureVersion: number
  assignmentId: string | null
  setCode: string
  status: string
  isSampleSet: boolean
  isActive: boolean
  createdBy: string | null
  createdByName: string | null
  approvedBy: string | null
  approvedAt: string | null
  questionCount: number
  expectedQuestionCount?: number
  usedInCurrentSemester: boolean
  currentSemesterSessionTitle: string | null
  pastUsageCount: number
  pastSemesterCodes: string[]
  handedOverToCurrentSession: boolean
  sessionSetId: string | null
  canRevokeFromCurrentSession: boolean
}

export interface GetExamSetBankParams {
  structureId?: string
  status?: string
  sessionId?: string
  search?: string
  pageNumber?: number
  pageSize?: number
}

export interface CreateCourseAuthoringAssignmentsRequest {
  structureId: string
  sessionId?: string | null
  lecturers: Array<{
    lecturerId: string
    setCount: number
  }>
  deadline: string
  notes?: string | null
}

export interface CreateCourseAuthoringAssignmentsResponse {
  count: number
  ids: string[]
}

export interface CourseAuthoringAssignmentDto {
  readyDraftCount?: number
  id: string
  courseId: string
  sessionId: string | null
  sessionTitle: string | null
  isBankAssignment: boolean
  structureId: string | null
  structureName: string | null
  structureVersion: number | null
  lecturerId: string
  lecturerName: string
  assignedBy: string
  setCount: number
  deadline: string
  notes: string | null
  assignedAt: string
  draft: number
  pending: number
  hasReturnedPapers?: boolean
  needsRevision: number
  rejected: number
  approved: number
}

export interface GetCourseAuthoringAssignmentsParams {
  structureId?: string
  sessionId?: string
  bankOnly?: boolean
}

export interface GetAllAuthoringAssignmentsParams extends GetCourseAuthoringAssignmentsParams {
  courseId?: string
}

export interface SessionHandedOverSetDto {
  sessionSetId: string
  examSetId: string
  setCode: string
  structureId: string
  structureVersion: number
  sourceType: string
  handedOverAt: string
  ticketCount: number
  canRevoke: boolean
}

export interface HandOverExamSetsResponse {
  sessionId: string
  handedOverCount: number
  totalActiveHandedOverCount: number
  handedOverSets: SessionHandedOverSetDto[]
  reuseWarnings: string[]
}

export interface RevokeHandedOverSetResponse {
  sessionSetId: string
  examSetId: string
  revokedAt: string
}

export interface ExamPaperSlotAssignmentInput {
  structureSlotId: string
  questionId: string
}
