/**
 * MF-03 contracts. Values mirror the .NET question-bank DTOs and domain enums.
 */
import type {
  ExamQuestionItemDto,
  ExamQuestionItemInput,
  QuestionArchetype,
  QuestionAudioPreviewUrlResponse,
  RubricBandDescriptor,
  UploadQuestionAudioResponse,
} from '@/types/mf04V3.types'

export type {
  ExamQuestionItemDto,
  ExamQuestionItemInput,
  QuestionArchetype,
  QuestionAudioPreviewUrlResponse,
  UploadQuestionAudioResponse,
}

export type QuestionApprovalStatus =
  'DRAFT' | 'SUBMITTED_FOR_REVIEW' | 'APPROVED' | 'NEEDS_REVISION' | 'REJECTED'

export type BloomLevel = 'Remember' | 'Understand' | 'Apply' | 'Analyze' | 'Evaluate' | 'Create'

export type QuestionDifficulty = 'easy' | 'medium' | 'hard'

export type QuestionSource = 'manual' | 'flm_api'

export type UsageScope = 'practice' | 'exam' | 'official_exam'

export type TargetQuestionBank = 'PRACTICE' | 'OFFICIAL'
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2'

export interface DifficultyDistribution {
  easy: number
  medium: number
  hard: number
}

export interface RubricCriterionDraft {
  criterionName: string
  maxScore: number
  weight: number
  bloomLevel: BloomLevel
  description: string
  orderIndex?: number
  bandDescriptors?: RubricBandDescriptor[] | null
  bandDescriptorsJson?: string | null
}

export interface RubricDraft {
  name: string
  description?: string | null
  totalMaxScore: number
  criteria: RubricCriterionDraft[]
}

export interface RubricCriterionDetail {
  id: string
  criterionName: string
  description: string | null
  maxScore: number
  weight: number
  bloomLevel: BloomLevel | null
  orderIndex: number
  bandDescriptors?: RubricBandDescriptor[] | null
  bandDescriptorsJson?: string | null
}

export interface RubricDetail {
  id: string
  name: string
  description: string | null
  totalMaxScore: number
  criteria: RubricCriterionDetail[]
}

export interface QuestionSummary {
  cloId?: string | null
  cloCode?: string | null
  structureId?: string | null
  questionTypeId?: string | null
  questionTypeName?: string | null
  usageScope?: UsageScope | null
  imageUrl?: string | null
  imageDescription?: string | null
  reviewNotes?: string | null
  id: string
  courseId: string
  courseCode: string
  title: string
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel
  source: QuestionSource
  approvalStatus: QuestionApprovalStatus
  submittedBy: string | null
  approvedBy: string | null
  approvedAt?: string | null
  createdAt: string
  totalRubricScore: number
  isActive?: boolean
  bankCurationStatus?: string | null
  archetypeCode?: QuestionArchetype
  audioObjectKey?: string | null
  hasAudio?: boolean
  authoringConfigJson?: string | null
  itemCount?: number
  items?: ExamQuestionItemDto[]
}

export interface QuestionDetail {
  id: string
  courseId: string
  courseCode: string
  academicProgramCode?: string | null
  rubricId: string
  structureId?: string | null
  title: string
  content: string
  imageUrl?: string | null
  imageAlt?: string | null
  imageDescription?: string | null
  cloId?: string | null
  cloCode?: string | null
  questionTypeId?: string | null
  questionTypeName?: string | null
  archetypeCode?: QuestionArchetype
  audioObjectKey?: string | null
  hasAudio?: boolean
  authoringConfigJson?: string | null
  itemCount?: number
  items?: ExamQuestionItemDto[]
  usageScope?: UsageScope | null
  sampleAnswer: string | null
  keyPoints: string[]
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel
  source: QuestionSource
  approvalStatus: QuestionApprovalStatus
  submittedBy: string | null
  submittedByName: string | null
  approvedBy: string | null
  approvedByName: string | null
  approvedAt?: string | null
  reviewNotes: string | null
  isActive: boolean
  createdAt: string
  rubric: RubricDetail
}

export interface PagedResult<T> {
  items: T[]
  totalCount: number
  pageNumber: number
  pageSize: number
  totalPages: number
}

export interface QuestionFilters {
  courseId?: string
  approvalStatus?: QuestionApprovalStatus
  difficulty?: QuestionDifficulty
  bloomLevel?: BloomLevel
  source?: QuestionSource
  usageScope?: UsageScope
  cloId?: string
  questionTypeId?: string
  search?: string
  submittedBy?: string
  pageNumber?: number
  pageSize?: number
  bankReadyOnly?: boolean
  excludeRealExamSets?: boolean
}

export interface CreateDraftQuestionRequest {
  courseId: string
  title: string
  content: string
  sampleAnswer: string
  keyPoints: string[]
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel
  source?: QuestionSource
  usageScope?: UsageScope
  hasFollowUp: boolean
  followUpPrompt?: string | null
  rubric?: RubricDraft | null
  lecturerId?: string
  imageUrl?: string | null
  imageDescription?: string | null
  cloId?: string | null
  questionTypeId?: string | null
  structureId?: string | null
  rubricId?: string | null
  isPaperPrivate?: boolean
  audioObjectKey?: string | null
  authoringConfigJson?: string | null
  items?: ExamQuestionItemInput[] | null
}

export interface CreateDraftQuestionResponse {
  questionId: string
}

export interface UpdateQuestionDraftRequest {
  title: string
  content: string
  sampleAnswer: string
  keyPoints: string[]
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel
  rubric?: RubricDraft | null
  cloId?: string | null
  questionTypeId?: string | null
  imageUrl?: string | null
  imageDescription?: string | null
  clearImage?: boolean
  audioObjectKey?: string | null
  clearAudio?: boolean
  authoringConfigJson?: string | null
  items?: ExamQuestionItemInput[] | null
}

export interface GeneratedQuestionDraft {
  tempId: string
  cloId?: string | null
  cloCode?: string | null
  title: string
  content: string
  imageUrl?: string | null
  imageAlt?: string | null
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel
  source: QuestionSource
  usageScope: UsageScope
  modelAnswer: string
  keyPoints: string[]
  hasFollowUp: boolean
  followUpPrompt: string | null
  rubric: RubricDraft
  questionTypeId?: string | null
  archetypeCode?: QuestionArchetype | null
  cefrLevel?: CefrLevel | null
  audioObjectKey?: string | null
  authoringConfigJson?: string | null
  items?: ExamQuestionItemDto[]
}

export interface GenerateQuestionsFromFlmRequest {
  courseId: string
  selectedCloCodes: string[]
  topics: string[]
  numberOfQuestions: number
  usageScope: UsageScope
  targetBloomLevels: BloomLevel[]
  difficultyDistribution: DifficultyDistribution
  requesterUserId?: string
  targetBank?: TargetQuestionBank
  questionTypeId?: string
  cefrLevel?: CefrLevel
  topic?: string | null
  subItemCount?: number | null
  sourcePassage?: string | null
  audioObjectKey?: string | null
  verifiedTranscript?: string | null
  imageObjectKey?: string | null
}

export interface TranscribeStimulusAudioRequest {
  courseId: string
  audioObjectKey: string
}

export interface TranscribeStimulusAudioResponse {
  courseId: string
  audioObjectKey: string
  transcript: string
  rawTranscript: string
  provider: string
  usedFallback: boolean
  confidenceScore: number | null
}

export interface GenerateQuestionsFromFlmResponse {
  courseId: string
  courseCode: string
  generatedCount: number
  source: 'flm_api'
  questions: GeneratedQuestionDraft[]
}

export interface BatchSubmitForReviewRequest {
  courseId: string
  questionIds: string[]
  submissionNotes?: string | null
  lecturerId?: string
}

export interface BatchSubmitForReviewResponse {
  courseId: string
  submittedCount: number
  approvalStatus: 'SUBMITTED_FOR_REVIEW'
  submittedBy: string
  submittedAt: string
  message: string
}

export interface ReviewQuestionDecisionRequest {
  decision: 'APPROVED' | 'NEEDS_REVISION' | 'REJECTED'
  reviewNotes?: string
  targetUsageScope?: UsageScope
  reviewerId?: string
}

export interface BatchApproveQuestionsResult {
  approvedCount: number
  questionIds?: string[]
}

export interface ApprovedQuestionItemRequest {
  title: string
  content: string
  difficulty: QuestionDifficulty
  bloomLevel: BloomLevel
  usageScope: UsageScope
  source: QuestionSource
  modelAnswer: string
  keyPoints: string[]
  hasFollowUp: boolean
  followUpPrompt?: string | null
  rubric: RubricDraft
  imageUrl?: string | null
  imageDescription?: string | null
  cloId?: string | null
  questionTypeId?: string | null
  structureId?: string | null
  isPaperPrivate?: boolean
}

export interface BatchApproveQuestionsRequest {
  courseId: string
  questions: ApprovedQuestionItemRequest[]
  approverId?: string
}

export interface BatchApproveQuestionsResponse {
  courseId: string
  totalApproved: number
  approvedQuestions: Array<{
    questionId: string
    rubricId: string
    title: string
    usageScope: string
    source: string
    status: QuestionApprovalStatus
    approvedBy: string
    createdAt: string
  }>
}

export interface BatchApprovePendingFailure {
  id: string
  message: string
}

export interface BatchApprovePendingResult {
  approvedCount: number
  approvedIds: string[]
  failed: BatchApprovePendingFailure[]
}

export interface UploadQuestionImageResponse {
  imageUrl: string
  objectKey: string
  fileName: string
  contentType: string
  sizeBytes: number
  description?: string | null
}

/** Compatibility aliases for components that use shorter rubric names. */
export type RubricCriterion = RubricCriterionDetail
export type Question = QuestionDetail
export type QuestionBankItem = QuestionDetail
export type CreateQuestionRequest = CreateDraftQuestionRequest
