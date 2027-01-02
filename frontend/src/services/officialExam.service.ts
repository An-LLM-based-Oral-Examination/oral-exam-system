import axios, { type AxiosResponse } from 'axios'
import apiClient from './api.client'
import { getActiveKioskBridge } from '@/lib/kioskNativeBridge'
import {
  normalizeNullableQuestionArchetype,
  normalizeNullableSlotGradingMode,
  normalizeQuestionArchetype,
  normalizeSlotGradingMode,
} from '@/lib/mf04V4Archetypes'
import {
  asArray,
  field,
  invalidResponse,
  isRecord,
  normalizeFileName,
  readBoolean,
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  requiredBoolean,
  requiredDateString,
  requiredNumber,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import type { KioskRequestHeaders } from '@/types/kiosk.types'
import type {
  ExamQuestionItemDto,
  KioskQuestionItemDto,
  KioskWritingDraftStateDto,
} from '@/types/mf04V3.types'
import type {
  KioskEnvironmentPolicy,
  AcknowledgeOfficialGradeResponse,
  AddSessionCandidatesRequest,
  AddSessionCandidatesResponse,
  AssignExamTicketRequest,
  UpdateExamTicketRequest,
  AutoAllocatedRoom,
  AutoAllocatedShiftGroup,
  AutoAllocateStudentsRequest,
  AutoAllocateStudentsResponse,
  BatchCreateSessionsRequest,
  BatchCreateSessionsResponse,
  BatchOpenShiftsRequest,
  BatchOpenShiftsResponse,
  BusyScheduleShift,
  BulkExamTicketImportCommitResult,
  BulkExamTicketImportIssue,
  BulkExamTicketImportPreview,
  BulkExamTicketImportPreviewRow,
  AudioSealResponse,
  AudioUploadAuthorization,
  AuditCriterionEvidenceItem,
  AuditEvidenceItem,
  AuditFollowUpEvidenceItem,
  AuditMainSubmissionItem,
  DualModelGradingSummary,
  PronunciationAssessmentEvidence,
  PronunciationAssessmentStatus,
  PronunciationPhonemeIssueEvidence,
  PronunciationWordEvidence,
  CandidateImportCommitResponse,
  CandidateImportIssue,
  CandidateImportMode,
  CandidateImportPreviewResponse,
  CandidateImportPreviewRow,
  CheckInPhotoPolicy,
  CheckInPhotoUrlResponse,
  ConfigureOfficialExamFollowUpRequest,
  ConfirmTicketAuditRequest,
  DeleteExamShiftOptions,
  DeleteOfficialExamSessionOptions,
  DirectCheckInVerificationStatus,
  DistributeShiftTicketsItem,
  DistributeShiftTicketsRequest,
  DistributeShiftTicketsResponse,
  EligibleCourseSessionSummary,
  ExamAntiCheatLog,
  ExamAttemptType,
  EvidenceTimelineMarker,
  EvidenceTimelineMarkerKind,
  ExamSet,
  ExamSetQuestion,
  CreateExamShiftRequest,
  CreateExamStructureRequest,
  CreateOfficialExamSessionRequest,
  ExamStructure,
  ExamShift,
  ExamTicket,
  ExamTicketStatus,
  FinalizeShiftGradingResponse,
  GetExamStructuresParams,
  GetExamSetsParams,
  GetExamShiftsParams,
  GetBusySchedulesParams,
  GetOfficialExamSessionsParams,
  GetSessionCandidatesParams,
  IssueKioskEmergencyExitChallengeResponse,
  LockExamTicketResponse,
  MarkAbsentTicketsResponse,
  OfficialExamAnswerSubmissionRequest,
  OfficialExamEnrollmentEstimate,
  OfficialExamAudioPlaybackUrlResponse,
  OfficialExamExportFile,
  OfficialExamSession,
  OfficialExamShiftStaffMember,
  OfficialExamShiftStaffResponse,
  OfficialExamStudentLookup,
  OfficialExamSubmissionStatusResponse,
  OfficialShiftStatusValue,
  OverrideExamScoreRequest,
  OverrideExamScoreResponse,
  PublishGradesRequest,
  PublishGradesResponse,
  PublishSessionGradesResponse,
  PublishExamShiftResponse,
  RetakeCandidatesFromFeResponse,
  ReassignExamShiftStaffRequest,
  ReassignExamShiftStaffResponse,
  ResolveTicketReconciliationRequest,
  ResolveTicketReconciliationResponse,
  ReorganizeRoomPreview,
  ReorganizeSessionShiftsRequest,
  ReorganizeSessionShiftsResponse,
  ReorganizeShiftConflict,
  SealOfficialExamAudioRequest,
  SemesterEligibleExamCourse,
  SessionCandidateItem,
  SessionCandidatesResponse,
  UnpublishExamShiftResponse,
  ShiftAuditLogItem,
  ShiftOverview,
  ShiftOverviewStudent,
  ShiftOverviewSummary,
  StudentOfficialExamCriterionScore,
  StudentOfficialExamGrade,
  StudentOfficialExamQuestionScorecard,
  StudentWorkstationTicket,
  SubmitOfficialExamRequest,
  SubmitOfficialExamResponse,
  TicketCheckInPhotoResponse,
  UnlockTicketDeviceResponse,
  UnsuspendExamTicketRequest,
  UnsuspendExamTicketResponse,
  UpdateExamShiftRequest,
  UpdateExamStructureRequest,
  UpdateOfficialExamSessionRequest,
  UpdateShiftStatusRequest,
  WorkstationExamQuestion,
} from '@/types/officialExam.types'

function normalizeStatus(value: unknown): ExamTicketStatus | string {
  return typeof value === 'string' && value.trim() ? value : 'SCHEDULED'
}

function buildOfficialKioskHeaders(
  ticketId?: string | null,
  headers?: KioskRequestHeaders,
): Record<string, string> {
  const bridge = getActiveKioskBridge()
  const fallback = bridge.getKioskHeaders(ticketId)
  const deviceId = headers?.deviceId?.trim() || fallback.deviceId?.trim() || bridge.getDeviceId()
  const kioskVersion =
    headers?.kioskVersion?.trim() || fallback.kioskVersion?.trim() || bridge.getKioskVersion()
  const sessionToken = headers?.kioskSessionToken?.trim() || fallback.kioskSessionToken?.trim()
  const result: Record<string, string> = {
    'X-Device-Id': deviceId,
    'X-Kiosk-Version': kioskVersion,
  }
  if (sessionToken) {
    result['X-Kiosk-Session-Token'] = sessionToken
  }
  return result
}

const TIMELINE_MARKER_KINDS = new Set<EvidenceTimelineMarkerKind>([
  'RUBRIC_MATCH',
  'SILENCE_GAP',
  'SUSPICIOUS',
  'ANTI_CHEAT',
])

function normalizeEvidenceTimelineMarkers(raw: unknown): EvidenceTimelineMarker[] {
  if (!Array.isArray(raw)) return []
  const markers: EvidenceTimelineMarker[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const rawKind = readString(item, 'kind')?.trim().toUpperCase()
    if (!rawKind || !TIMELINE_MARKER_KINDS.has(rawKind as EvidenceTimelineMarkerKind)) continue
    const rawStart = readNumber(item, 'startSec')
    if (rawStart === null || !Number.isFinite(rawStart) || rawStart < 0) continue
    const rawEnd = readNumber(item, 'endSec')
    const startSec = rawStart
    const endSec =
      rawEnd !== null && Number.isFinite(rawEnd) && rawEnd >= startSec ? rawEnd : startSec
    const label = readString(item, 'label') ?? rawKind
    markers.push({
      startSec,
      endSec,
      kind: rawKind as EvidenceTimelineMarkerKind,
      label,
      criterionId: readNullableString(item, 'criterionId'),
      criterionName: readNullableString(item, 'criterionName'),
      severity: readNullableString(item, 'severity'),
      quote: readNullableString(item, 'quote'),
      eventType: readNullableString(item, 'eventType'),
    })
  }
  return markers
}

function normalizePronunciationPhoneme(
  value: unknown,
): PronunciationPhonemeIssueEvidence | null {
  if (!isRecord(value)) return null
  const phoneme = readString(value, 'phoneme')
  if (!phoneme) return null
  return {
    phoneme,
    accuracyScore: readNullableNumber(value, 'accuracyScore'),
  }
}

function normalizePronunciationWord(value: unknown): PronunciationWordEvidence | null {
  if (!isRecord(value)) return null
  const word = readString(value, 'word')
  if (!word) return null
  const rawPhonemes = field(value, 'phonemeIssues', 'phonemes')
  return {
    word,
    accuracyScore: readNullableNumber(value, 'accuracyScore'),
    errorType: readString(value, 'errorType') ?? 'None',
    offsetMs: readNumber(value, 'offsetMs') ?? 0,
    durationMs: readNumber(value, 'durationMs') ?? 0,
    suspectedMissingEnding: readBoolean(value, 'suspectedMissingEnding') ?? false,
    phonemeIssues: Array.isArray(rawPhonemes)
      ? rawPhonemes
          .map(normalizePronunciationPhoneme)
          .filter((p): p is PronunciationPhonemeIssueEvidence => p !== null)
      : [],
  }
}

function normalizePronunciationAssessmentStatus(
  value: unknown,
): PronunciationAssessmentStatus | null {
  if (typeof value !== 'string') return null
  const normalized = value.trim().toUpperCase()
  switch (normalized) {
    case 'AVAILABLE':
    case 'NOT_ENABLED':
    case 'PENDING':
    case 'NO_SPEECH':
    case 'SERVICE_ERROR':
      return normalized
    default:
      return null
  }
}

function normalizePronunciationAssessment(value: unknown): PronunciationAssessmentEvidence | null {
  if (!isRecord(value)) return null
  const provider = readString(value, 'provider')
  const assessmentMode = readString(value, 'assessmentMode')
  if (!provider || !assessmentMode) return null
  const rawWords = field(value, 'words')
  return {
    provider,
    assessmentMode,
    locale: readString(value, 'locale') ?? 'en-US',
    accuracyScore: readNullableNumber(value, 'accuracyScore'),
    fluencyScore: readNullableNumber(value, 'fluencyScore'),
    prosodyScore: readNullableNumber(value, 'prosodyScore'),
    completenessScore: readNullableNumber(value, 'completenessScore'),
    pronunciationScore: readNullableNumber(value, 'pronunciationScore'),
    speechRateWpm: readNullableNumber(value, 'speechRateWpm'),
    pauseCount: readNumber(value, 'pauseCount') ?? 0,
    mispronouncedWordCount: readNumber(value, 'mispronouncedWordCount') ?? 0,
    omissionCount: readNumber(value, 'omissionCount') ?? 0,
    words: Array.isArray(rawWords)
      ? rawWords
          .map(normalizePronunciationWord)
          .filter((w): w is PronunciationWordEvidence => w !== null)
      : [],
    assessedAt: readString(value, 'assessedAt') ?? '',
  }
}

function normalizeDualModelGrading(value: unknown): DualModelGradingSummary | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const statusCode = readString(record, 'statusCode')
  if (!statusCode) return null
  return {
    statusCode,
    judgeARound1Model: readNullableString(record, 'judgeARound1Model'),
    judgeBRound1Model: readNullableString(record, 'judgeBRound1Model'),
    judgeAModel: readNullableString(record, 'judgeAModel'),
    judgeBModel: readNullableString(record, 'judgeBModel'),
    judgeARound1Score: readNullableNumber(record, 'judgeARound1Score'),
    judgeBRound1Score: readNullableNumber(record, 'judgeBRound1Score'),
    round1Delta: readNullableNumber(record, 'round1Delta'),
    hasRound2: readBoolean(record, 'hasRound2') ?? false,
    judgeARound2Score: readNullableNumber(record, 'judgeARound2Score'),
    judgeBRound2Score: readNullableNumber(record, 'judgeBRound2Score'),
    round2Delta: readNullableNumber(record, 'round2Delta'),
    judgeAShift: readNullableNumber(record, 'judgeAShift'),
    judgeBShift: readNullableNumber(record, 'judgeBShift'),
    judgeAFinalScore: readNullableNumber(record, 'judgeAFinalScore'),
    judgeBFinalScore: readNullableNumber(record, 'judgeBFinalScore'),
    judgeAWeight: readNullableNumber(record, 'judgeAWeight'),
    judgeBWeight: readNullableNumber(record, 'judgeBWeight'),
    finalScore: readNullableNumber(record, 'finalScore'),
    confidenceScore: readNullableNumber(record, 'confidenceScore'),
    isDegradedSingleModel: readBoolean(record, 'isDegradedSingleModel') ?? false,
    judgeAReasoning: readNullableString(record, 'judgeAReasoning'),
    judgeBReasoning: readNullableString(record, 'judgeBReasoning'),
  }
}

function normalizeAuditCriterionEvidence(value: unknown): AuditCriterionEvidenceItem {
  const record = requireRecord(value, 'Chi tiết tiêu chí hậu kiểm không hợp lệ.')
  const rawBands = field(record, 'bandDescriptors')
  const bandDescriptors = Array.isArray(rawBands)
    ? rawBands
        .filter(isRecord)
        .map((item) => ({
          band: readString(item, 'band')?.trim() ?? '',
          descriptor: readString(item, 'descriptor')?.trim() ?? '',
        }))
        .filter((item) => Boolean(item.band && item.descriptor))
    : undefined
  return {
    criterionId: readString(record, 'criterionId', 'id') ?? '',
    criterionName: readString(record, 'criterionName', 'name') ?? '',
    maxScore: readNumber(record, 'maxScore') ?? 0,
    aiScore: readNullableNumber(record, 'aiScore'),
    auditedScore: readNullableNumber(record, 'auditedScore'),
    comment: readNullableString(record, 'comment', 'lecturerComment'),
    bandDescriptors: bandDescriptors && bandDescriptors.length > 0 ? bandDescriptors : null,
  }
}

function normalizeAuditReply(record: Record<string, unknown>) {
  const mode = readNullableString(record, 'roleplayResponseMode')
  const roleplayResponseMode: AuditMainSubmissionItem['roleplayResponseMode'] =
    mode === 'TEXT_ONLY' || mode === 'AUDIO_ONLY' || mode === 'AUDIO_AND_TEXT' ? mode : null
  return {
    roleplayResponseMode,
    roleplayReplyText: readNullableString(record, 'roleplayReplyText'),
    roleplayHasOriginalAudio: readBoolean(record, 'roleplayHasOriginalAudio') ?? false,
    followUpGenerationStatus: readNullableString(record, 'followUpGenerationStatus'),
  }
}

function normalizeAuditMainSubmission(value: unknown): AuditMainSubmissionItem {
  const record = requireRecord(value, 'Bằng chứng câu hỏi chính không hợp lệ.')
  const rawCriteria = field(record, 'criterionDetails', 'criteriaScores')
  return {
    ...normalizeAuditReply(record),
    requiresPronunciationReview: readBoolean(record, 'requiresPronunciationReview') ?? false,
    answerStatus: readNullableString(record, 'answerStatus'),
    gradingStatus: readNullableString(record, 'gradingStatus'),
    followUpGenerationStatus: readNullableString(record, 'followUpGenerationStatus'),
    gradingFailureCode: readNullableString(record, 'gradingFailureCode'),
    // Missing questions need a stable local navigation key, never a playback or score API id.
    submissionId: readString(record, 'answerStatus') === 'MISSING'
      ? `missing:${requiredString(record, 'examQuestionId', 'Thiếu mã câu hỏi.')}:${readString(record, 'questionItemId') ?? ''}`
      : requiredString(record, 'submissionId', 'Bằng chứng câu hỏi chính thiếu mã bài nộp.', 'id'),
    examQuestionId: readString(record, 'examQuestionId', 'questionId') ?? '',
    orderIndex: readNumber(record, 'orderIndex') ?? 1,
    questionTitle: readNullableString(record, 'questionTitle', 'title'),
    questionContent: readNullableString(record, 'questionContent', 'content'),
    questionImageUrl: readNullableString(record, 'questionImageUrl', 'imageUrl'),
    questionImageDescription: readNullableString(
      record,
      'questionImageDescription',
      'imageDescription',
    ),
    audioR2Url: readNullableString(record, 'audioR2Url', 'audioUrl'),
    audioHashSha256: readNullableString(record, 'audioHashSha256', 'audioHash'),
    transcriptWhisper: readNullableString(record, 'transcriptWhisper', 'transcript'),
    timestampsWhisper: readNullableString(record, 'timestampsWhisper'),
    aiScore: readNullableNumber(record, 'aiScore'),
    confidenceScore: readNullableNumber(record, 'confidenceScore'),
    isSuspicious: readBoolean(record, 'isSuspicious') ?? false,
    suspiciousReason: readNullableString(record, 'suspiciousReason'),
    finalScore: readNullableNumber(record, 'finalScore'),
    cotTrace: readNullableString(record, 'cotTrace', 'aiChainOfThought'),
    dualModelGrading: normalizeDualModelGrading(field(record, 'dualModelGrading')),
    pronunciationAssessment: normalizePronunciationAssessment(
      field(record, 'pronunciationAssessment'),
    ),
    pronunciationAssessmentStatus: normalizePronunciationAssessmentStatus(
      field(record, 'pronunciationAssessmentStatus'),
    ),
    clozeMissingEndingScorePercent: readNullableNumber(record, 'clozeMissingEndingScorePercent'),
    clozeFullCreditAccuracyThreshold: readNullableNumber(record, 'clozeFullCreditAccuracyThreshold'),
    sectionId: readNullableString(record, 'sectionId'),
    sectionOrderIndex: readNullableNumber(record, 'sectionOrderIndex'),
    sectionTitle: readNullableString(record, 'sectionTitle'),
    questionTypeName: readNullableString(record, 'questionTypeName'),
    maxPoints: readNullableNumber(record, 'maxPoints'),
    effectiveMaxPoints: readNullableNumber(record, 'effectiveMaxPoints'),
    weightedAiScore: readNullableNumber(record, 'weightedAiScore'),
    weightedFinalScore: readNullableNumber(record, 'weightedFinalScore'),
    archetypeCode: normalizeNullableQuestionArchetype(field(record, 'archetypeCode')),
    gradingMode: normalizeNullableSlotGradingMode(field(record, 'gradingMode')),
    questionItemId: readNullableString(record, 'questionItemId'),
    questionItemOrderIndex: readNullableNumber(record, 'questionItemOrderIndex'),
    questionItemPrompt: readNullableString(record, 'questionItemPrompt'),
    questionItemWeight: readNullableNumber(record, 'questionItemWeight'),
    reviewConfigJson: readNullableString(record, 'reviewConfigJson'),
    questionAudioUrl: readNullableString(record, 'questionAudioUrl'),
    itemAudioUrl: readNullableString(record, 'itemAudioUrl'),
    sampleAnswer: readNullableString(record, 'sampleAnswer'),
    keyPoints: readNullableString(record, 'keyPoints'),
    scoringGuidance: readNullableString(record, 'scoringGuidance'),
    sourcePrompt: readNullableString(record, 'sourcePrompt'),
    sourceWriting: readNullableString(record, 'sourceWriting'),
    questionItemExpectedAnswer: readNullableString(record,  'questionItemExpectedAnswer'),
    questionItemScoringNotes: readNullableString(record, 'questionItemScoringNotes'),
    writtenAnswerText: readNullableString(record, 'writtenAnswerText'),
    criterionDetails: Array.isArray(rawCriteria)
      ? rawCriteria.map(normalizeAuditCriterionEvidence)
      : undefined,
    timelineMarkers: normalizeEvidenceTimelineMarkers(field(record, 'timelineMarkers')),
  }
}

function normalizeAuditFollowUpEvidence(value: unknown): AuditFollowUpEvidenceItem {
  const record = requireRecord(value, 'Bằng chứng câu hỏi phụ không hợp lệ.')
  const rawCriteria = field(record, 'criterionDetails', 'criteriaScores')
  return {
    ...normalizeAuditReply(record),
    submissionId: requiredString(record, 'submissionId', 'Bằng chứng câu hỏi phụ thiếu mã bài nộp.', 'id'),
    parentSubmissionId: readNullableString(record, 'parentSubmissionId'),
    examQuestionId: readNullableString(record, 'examQuestionId', 'questionId'),
    gradingStatus: readNullableString(record, 'gradingStatus'),
    followUpGenerationStatus: readNullableString(record, 'followUpGenerationStatus'),
    gradingFailureCode: readNullableString(record, 'gradingFailureCode'),
    isSuspicious: readBoolean(record, 'isSuspicious') ?? false,
    suspiciousReason: readNullableString(record, 'suspiciousReason'),
    followUpIndex: readNumber(record, 'followUpIndex') ?? 1,
    followUpPrompt: readNullableString(record, 'followUpPrompt', 'generatedFollowUpPrompt'),
    transcriptWhisper: readNullableString(record, 'transcriptWhisper', 'transcript'),
    timestampsWhisper: readNullableString(record, 'timestampsWhisper'),
    audioR2Url: readNullableString(record, 'audioR2Url', 'audioUrl'),
    audioHashSha256: readNullableString(record, 'audioHashSha256', 'audioHash'),
    aiScore: readNullableNumber(record, 'aiScore'),
    finalScore: readNullableNumber(record, 'finalScore'),
    cotTrace: readNullableString(record, 'cotTrace', 'aiChainOfThought'),
    dualModelGrading: normalizeDualModelGrading(field(record, 'dualModelGrading')),
    criterionDetails: Array.isArray(rawCriteria)
      ? rawCriteria.map(normalizeAuditCriterionEvidence)
      : undefined,
    pronunciationAssessment: normalizePronunciationAssessment(
      field(record, 'pronunciationAssessment'),
    ),
    pronunciationAssessmentStatus: normalizePronunciationAssessmentStatus(
      field(record, 'pronunciationAssessmentStatus'),
    ),
    timelineMarkers: normalizeEvidenceTimelineMarkers(field(record, 'timelineMarkers')),
  }
}

export function normalizeAuditEvidence(value: unknown): AuditEvidenceItem {
  const record = requireRecord(value, 'Bằng chứng hậu kiểm không hợp lệ.')
  const ticketId = requiredString(record, 'ticketId', 'Bằng chứng hậu kiểm thiếu mã vé thi.')
  const rawFollowUps = field(record, 'followUpItems', 'followUps')
  const rawCriteria = field(record, 'criterionDetails', 'criteriaScores')
  const rawMainSubmissions = field(record, 'mainSubmissions')
  const missing = field(record, 'missingQuestions')
  const audioR2Url = readNullableString(record, 'audioR2Url', 'audioUrl')
  const audioHashSha256 = readNullableString(record, 'audioHashSha256', 'audioHash')
  const transcriptWhisper = readNullableString(record, 'transcriptWhisper', 'transcript')
  const timestampsWhisper = readNullableString(record, 'timestampsWhisper')
  const aiScore = readNullableNumber(record, 'aiScore')
  const confidenceScore = readNullableNumber(record, 'confidenceScore')
  const isSuspicious = readBoolean(record, 'isSuspicious') ?? false
  const suspiciousReason = readNullableString(record, 'suspiciousReason')
  const cotTrace = readNullableString(record, 'cotTrace', 'aiChainOfThought')
  const dualModelGrading = normalizeDualModelGrading(field(record, 'dualModelGrading'))
  const pronunciationAssessment = normalizePronunciationAssessment(
    field(record, 'pronunciationAssessment'),
  )
  const pronunciationAssessmentStatus = normalizePronunciationAssessmentStatus(
    field(record, 'pronunciationAssessmentStatus'),
  )
  const finalScore = readNullableNumber(record, 'finalScore')
  const submissionId = readNullableString(record, 'submissionId')
  const questionId = readNullableString(record, 'questionId')
  const questionTitle = readNullableString(record, 'questionTitle')
  const questionContent = readNullableString(record, 'questionContent')
  const questionImageUrl = readNullableString(record, 'questionImageUrl')
  const questionImageDescription = readNullableString(record, 'questionImageDescription')
  const sectionId = readNullableString(record, 'sectionId')
  const sectionOrderIndex = readNullableNumber(record, 'sectionOrderIndex')
  const sectionTitle = readNullableString(record, 'sectionTitle')
  const questionTypeName = readNullableString(record, 'questionTypeName')
  const maxPoints = readNullableNumber(record, 'maxPoints')
  const effectiveMaxPoints = readNullableNumber(record, 'effectiveMaxPoints')
  const weightedAiScore = readNullableNumber(record, 'weightedAiScore')
  const weightedFinalScore = readNullableNumber(record, 'weightedFinalScore')
  const criterionDetails = Array.isArray(rawCriteria)
    ? rawCriteria.map(normalizeAuditCriterionEvidence)
    : undefined
  const timelineMarkers = normalizeEvidenceTimelineMarkers(field(record, 'timelineMarkers'))

  let mainSubmissions: AuditMainSubmissionItem[]
  if (Array.isArray(rawMainSubmissions)) {
    mainSubmissions = rawMainSubmissions
      .map(normalizeAuditMainSubmission)
      .sort(
        (left, right) =>
          (left.sectionOrderIndex ?? 0) - (right.sectionOrderIndex ?? 0) ||
          left.orderIndex - right.orderIndex ||
          (left.questionItemOrderIndex ?? 0) - (right.questionItemOrderIndex ?? 0),
      )
  } else if (Array.isArray(missing) && missing.length > 0 && !submissionId) {
    mainSubmissions = []
  } else if (
    submissionId ||
    questionId ||
    audioR2Url ||
    transcriptWhisper ||
    aiScore !== null ||
    finalScore !== null
  ) {
    mainSubmissions = [
      {
        submissionId: submissionId ?? '',
        examQuestionId: questionId ?? '',
        orderIndex: 1,
        questionTitle,
        questionContent,
        questionImageUrl,
        questionImageDescription,
        audioR2Url,
        audioHashSha256,
        transcriptWhisper,
        timestampsWhisper,
        aiScore,
        confidenceScore,
        isSuspicious,
        suspiciousReason,
        finalScore,
        cotTrace,
        dualModelGrading,
        pronunciationAssessment,
        pronunciationAssessmentStatus,
        sectionId,
        sectionOrderIndex,
        sectionTitle,
        questionTypeName,
        maxPoints,
        effectiveMaxPoints,
        weightedAiScore,
        weightedFinalScore,
        archetypeCode: normalizeNullableQuestionArchetype(field(record, 'archetypeCode')),
        gradingMode: normalizeNullableSlotGradingMode(field(record, 'gradingMode')),
        questionItemId: readNullableString(record, 'questionItemId'),
        questionItemOrderIndex: readNullableNumber(record, 'questionItemOrderIndex'),
        questionItemPrompt: readNullableString(record, 'questionItemPrompt'),
        questionItemWeight: readNullableNumber(record, 'questionItemWeight'),
        reviewConfigJson: readNullableString(record, 'reviewConfigJson'),
        questionAudioUrl: readNullableString(record, 'questionAudioUrl'),
        itemAudioUrl: readNullableString(record, 'itemAudioUrl'),
        sampleAnswer: readNullableString(record, 'sampleAnswer'),
        keyPoints: readNullableString(record, 'keyPoints'),
        scoringGuidance: readNullableString(record, 'scoringGuidance'),
        sourcePrompt: readNullableString(record, 'sourcePrompt'),
        sourceWriting: readNullableString(record, 'sourceWriting'),
        questionItemExpectedAnswer: readNullableString(record,  'questionItemExpectedAnswer'),
        questionItemScoringNotes: readNullableString(record, 'questionItemScoringNotes'),
        writtenAnswerText: readNullableString(record, 'writtenAnswerText'),
        criterionDetails,
        timelineMarkers,
      },
    ]
  } else {
    mainSubmissions = []
  }

  return {
    ticketId,
    studentCode: requiredString(record, 'studentCode', 'Bằng chứng hậu kiểm thiếu mã sinh viên.'),
    fullName: requiredString(record, 'fullName', 'Bằng chứng hậu kiểm thiếu họ tên sinh viên.'),
    seatNumber: requiredNumber(record, 'seatNumber', 'Bằng chứng hậu kiểm thiếu số ghế.'),
    status: normalizeStatus(field(record, 'status')),
    audioR2Url,
    audioHashSha256,
    transcriptWhisper,
    timestampsWhisper,
    aiScore,
    confidenceScore,
    isSuspicious,
    suspiciousReason,
    cotTrace,
    dualModelGrading,
    pronunciationAssessment,
    pronunciationAssessmentStatus,
    finalScore,
    isLocked: readBoolean(record, 'isLocked') ?? false,
    submissionId,
    overrideReason: readNullableString(record, 'overrideReason'),
    isManuallyReviewed: readBoolean(record, 'isManuallyReviewed') ?? false,
    auditedByName: readNullableString(record, 'auditedByName'),
    questionId,
    questionTitle,
    questionContent,
    questionImageUrl,
    questionImageDescription,
    sectionId,
    sectionOrderIndex,
    sectionTitle,
    questionTypeName,
    maxPoints,
    effectiveMaxPoints,
    weightedAiScore,
    weightedFinalScore,
    ticketTotalAiScore: readNullableNumber(record, 'ticketTotalAiScore'),
    ticketTotalFinalScore: readNullableNumber(record, 'ticketTotalFinalScore'),
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? undefined,
    checkInPhotoCapturedAtUtc: readNullableString(
      record,
      'checkInPhotoCapturedAtUtc',
      'checkInPhotoCapturedAt',
    ),
    missingQuestions: Array.isArray(missing) ? missing.map(normalizeAuditMainSubmission) : [],
    hasNoAnswers: readBoolean(record, 'hasNoAnswers') ?? false,
    answeredSubmissionCount: readNumber(record, 'answeredSubmissionCount') ?? 0,
    criterionDetails,
    mainSubmissions,
    followUpItems: Array.isArray(rawFollowUps)
      ? rawFollowUps.map(normalizeAuditFollowUpEvidence)
      : undefined,
    timelineMarkers,
  }
}

export function normalizeAntiCheatLog(value: unknown): ExamAntiCheatLog {
  const record = requireRecord(value, 'Log chống gian lận không hợp lệ.')
  const id = requiredString(record, 'id', 'Log chống gian lận thiếu mã.')
  const rawClientEventId = readNullableString(record, 'clientEventId')
  const clientEventId = rawClientEventId && rawClientEventId.trim() ? rawClientEventId.trim() : id
  const isLocked = readBoolean(record, 'isLocked', 'isKioskLocked')
  const remainingStrikes = readNumber(record, 'remainingStrikes')
  return {
    id,
    ticketId: requiredString(record, 'ticketId', 'Log chống gian lận thiếu mã vé.'),
    shiftId: requiredString(record, 'shiftId', 'Log chống gian lận thiếu mã ca.'),
    studentId: requiredString(record, 'studentId', 'Log chống gian lận thiếu mã sinh viên.'),
    clientEventId,
    studentCode: readString(record, 'studentCode') ?? '',
    studentName: readString(record, 'studentName') ?? '',
    eventType: requiredString(record, 'eventType', 'Log chống gian lận thiếu loại sự kiện.'),
    severity: requiredString(record, 'severity', 'Log chống gian lận thiếu mức độ.'),
    details: readNullableString(record, 'details'),
    violationCount: readNumber(record, 'violationCount') ?? 0,
    occurredAt: requiredDateString(record, 'occurredAt', 'Log chống gian lận thiếu thời điểm.'),
    ...(isLocked !== null ? { isLocked } : {}),
    ...(remainingStrikes !== null ? { remainingStrikes: Math.max(0, remainingStrikes) } : {}),
  }
}

function readTrimmedNullable(
  record: Record<string, unknown>,
  key: string,
  ...aliases: string[]
): string | null {
  const raw = readNullableString(record, key, ...aliases)
  return raw && raw.trim() ? raw.trim() : null
}

function normalizeExamSetQuestionItem(value: unknown, index: number): ExamQuestionItemDto | null {
  if (!isRecord(value)) return null
  return {
    id: readString(value, 'id') ?? '',
    orderIndex: readNumber(value, 'orderIndex') ?? index + 1,
    promptText: readString(value, 'promptText') ?? '',
    expectedAnswer: readNullableString(value, 'expectedAnswer'),
    scoringNotes: readNullableString(value, 'scoringNotes'),
    internalWeight: readNumber(value, 'internalWeight') ?? 1,
    promptTtsAudioKey: readTrimmedNullable(value, 'promptTtsAudioKey'),
  }
}

function normalizeExamSetQuestion(value: unknown): ExamSetQuestion {
  const record = requireRecord(value, 'Câu hỏi trong bộ đề không hợp lệ.')
  const duplicateInSets = field(record, 'duplicateInSets')
  const rawArchetype = field(record, 'archetypeCode')
  const audioObjectKey = readTrimmedNullable(record, 'audioObjectKey')
  const rawAudioPresent = field(record, 'audioObjectKey') !== undefined
  const rawItems = field(record, 'items')
  const items = Array.isArray(rawItems)
    ? rawItems
        .map(normalizeExamSetQuestionItem)
        .filter((item): item is ExamQuestionItemDto => item !== null)
        .sort((left, right) => left.orderIndex - right.orderIndex)
    : undefined
  const hasAudio = readBoolean(record, 'hasAudio') ?? (audioObjectKey !== null ? true : undefined)
  const itemCount = readNumber(record, 'itemCount') ?? (items ? items.length : undefined)
  const rawAuthoringConfig = field(record, 'authoringConfigJson')
  return {
    questionId: requiredString(record, 'questionId', 'Câu hỏi trong bộ đề thiếu mã.'),
    orderIndex: requiredNumber(record, 'orderIndex', 'Câu hỏi trong bộ đề thiếu thứ tự.'),
    title: requiredString(record, 'title', 'Câu hỏi trong bộ đề thiếu tiêu đề.'),
    content: requiredString(record, 'content', 'Câu hỏi trong bộ đề thiếu nội dung.'),
    bloomLevel: requiredString(record, 'bloomLevel', 'Câu hỏi trong bộ đề thiếu Bloom level.'),
    difficulty: requiredString(record, 'difficulty', 'Câu hỏi trong bộ đề thiếu độ khó.'),
    isDuplicate: readBoolean(record, 'isDuplicate') ?? false,
    duplicateInSets: Array.isArray(duplicateInSets)
      ? duplicateInSets.filter((item): item is string => typeof item === 'string')
      : [],
    ...(rawArchetype !== undefined
      ? { archetypeCode: normalizeQuestionArchetype(rawArchetype) }
      : {}),
    ...(audioObjectKey !== null
      ? { audioObjectKey }
      : rawAudioPresent
        ? { audioObjectKey: null }
        : {}),
    ...(hasAudio !== undefined ? { hasAudio } : {}),
    ...(rawAuthoringConfig !== undefined
      ? { authoringConfigJson: readNullableString(record, 'authoringConfigJson') }
      : {}),
    ...(itemCount !== undefined ? { itemCount } : {}),
    ...(items !== undefined ? { items } : {}),
  }
}

function normalizeExamSet(value: unknown): ExamSet {
  const record = requireRecord(value, 'Bộ đề thi thật không hợp lệ.')
  const questions = field(record, 'questions')
  return {
    id: requiredString(record, 'id', 'Bộ đề thiếu mã.'),
    academicProgramCode: readNullableString(record, 'academicProgramCode'),
    structureId: requiredString(record, 'structureId', 'Bộ đề thiếu cấu trúc.'),
    courseId: requiredString(record, 'courseId', 'Bộ đề thiếu mã môn.'),
    courseCode: requiredString(record, 'courseCode', 'Bộ đề thiếu mã môn hiển thị.'),
    sessionId: readNullableString(record, 'sessionId'),
    createdBy: readNullableString(record, 'createdBy'),
    setCode: requiredString(record, 'setCode', 'Bộ đề thiếu mã bộ đề.'),
    status: requiredString(record, 'status', 'Bộ đề thiếu trạng thái.'),
    approvedBy: readNullableString(record, 'approvedBy'),
    reviewNotes: readNullableString(record, 'reviewNotes'),
    submittedAt: readNullableString(record, 'submittedAt'),
    approvedAt: readNullableString(record, 'approvedAt'),
    handedOverAt: readNullableString(record, 'handedOverAt'),
    generatedAt: requiredDateString(record, 'generatedAt', 'Bộ đề thiếu thời điểm tạo.'),
    isActive: readBoolean(record, 'isActive') ?? false,
    questions: Array.isArray(questions) ? questions.map(normalizeExamSetQuestion) : [],
  }
}

function normalizePublishResponse(payload: unknown): PublishGradesResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi công bố điểm không hợp lệ.')
  return {
    shiftId: requiredString(record, 'shiftId', 'Phản hồi công bố điểm thiếu mã ca thi.'),
    totalPublished: requiredNumber(
      record,
      'totalPublished',
      'Phản hồi công bố điểm thiếu tổng số sinh viên.',
    ),
    publishedAt: requiredDateString(
      record,
      'publishedAt',
      'Phản hồi công bố điểm thiếu thời điểm công bố.',
    ),
    message: requiredString(record, 'message', 'Phản hồi công bố điểm thiếu thông báo.'),
  }
}

function normalizePublishSessionGradesResponse(payload: unknown): PublishSessionGradesResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi công bố điểm toàn đợt không hợp lệ.')
  return {
    sessionId: requiredString(record, 'sessionId', 'Phản hồi công bố điểm thiếu mã đợt thi.'),
    publishedShiftCount: requiredNumber(
      record,
      'publishedShiftCount',
      'Phản hồi công bố điểm thiếu số ca đã công bố.',
    ),
    totalPublishedTickets: requiredNumber(
      record,
      'totalPublishedTickets',
      'Phản hồi công bố điểm thiếu tổng số vé đã công bố.',
    ),
    publishedAt: requiredDateString(
      record,
      'publishedAt',
      'Phản hồi công bố điểm thiếu thời điểm công bố.',
    ),
    sessionStatus: readString(record, 'sessionStatus') ?? '',
    message: readString(record, 'message') ?? 'Đã công bố điểm toàn đợt thi.',
  }
}

function normalizeUnpublishExamShiftResponse(payload: unknown): UnpublishExamShiftResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi thu hồi mở đề không hợp lệ.')
  return {
    success: readBoolean(record, 'success') ?? false,
    shiftId: requiredString(record, 'shiftId', 'Phản hồi thu hồi mở đề thiếu mã ca thi.'),
    isExamPublished: readBoolean(record, 'isExamPublished') ?? true,
    message: readString(record, 'message') ?? 'Không thể thu hồi trạng thái mở đề.',
  }
}

function normalizeRetakeCandidatesFromFe(payload: unknown): RetakeCandidatesFromFeResponse {
  const record = requireRecord(unwrapPayload(payload), 'Danh sách thi lại từ FE không hợp lệ.')
  const rawCandidates = field(record, 'candidates')
  const candidates = Array.isArray(rawCandidates)
    ? rawCandidates.map((value) => {
        const candidate = requireRecord(value, 'Thông tin thí sinh thi lại không hợp lệ.')
        return {
          studentId: requiredString(candidate, 'studentId', 'Thí sinh thi lại thiếu mã người dùng.'),
          studentCode: readString(candidate, 'studentCode') ?? '',
          fullName: readString(candidate, 'fullName') ?? '',
          email: readString(candidate, 'email') ?? '',
          feScore: readNullableNumber(candidate, 'feScore'),
          retakeReason: readString(candidate, 'retakeReason') ?? '',
        }
      })
    : []
  return {
    reSessionId: requiredString(record, 'reSessionId', 'Danh sách thi lại thiếu mã đợt RE.'),
    feSessionId: readNullableString(record, 'feSessionId'),
    feSessionTitle: readNullableString(record, 'feSessionTitle'),
    candidates,
    unpublishedFeTicketCount: readNumber(record, 'unpublishedFeTicketCount') ?? 0,
    warningMessage: readNullableString(record, 'warningMessage'),
  }
}

function normalizePublishShiftResponse(payload: unknown): PublishExamShiftResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi công bố đề không hợp lệ.')
  return {
    success: readBoolean(record, 'success') ?? false,
    shiftId: requiredString(record, 'shiftId', 'Phản hồi công bố đề thiếu mã ca thi.'),
    message: requiredString(record, 'message', 'Phản hồi công bố đề thiếu thông báo.'),
  }
}

function normalizeAttemptType(value: unknown): ExamAttemptType {
  return typeof value === 'string' && value.trim().toUpperCase() === 'RE' ? 'RE' : 'FE'
}

function distributionMode(record: Record<string, unknown>) {
  const mode = readString(record, 'examDistributionMode')
  return mode === 'SHARED_PER_SHIFT' || mode === 'UNIQUE_PER_STUDENT' || mode === 'LEGACY' ? mode : undefined
}

function normalizeSession(value: unknown): OfficialExamSession {
  const record = requireRecord(value, 'Kỳ thi thật không hợp lệ.')
  return {
    examDistributionMode: distributionMode(record),
    id: requiredString(record, 'id', 'Kỳ thi thật thiếu mã kỳ thi.'),
    courseId: requiredString(record, 'courseId', 'Kỳ thi thật thiếu mã môn học.'),
    courseCode: readNullableString(record, 'courseCode'),
    courseName: readNullableString(record, 'courseName'),
    semesterId: readNullableString(record, 'semesterId'),
    academicProgramId: readNullableString(record, 'academicProgramId'),
    academicProgramCode: readNullableString(record, 'academicProgramCode'),
    academicProgramName: readNullableString(record, 'academicProgramName'),
    examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
    examStructureId: readNullableString(record, 'examStructureId'),
    title: requiredString(record, 'title', 'Kỳ thi thật thiếu tiêu đề.'),
    examDate: requiredString(record, 'examDate', 'Kỳ thi thật thiếu ngày thi.'),
    hasFollowUp: readBoolean(record, 'hasFollowUp') ?? false,
    maxFollowUpQuestions: readNumber(record, 'maxFollowUpQuestions') ?? 0,
    examInputMode: readString(record, 'examInputMode') ?? 'VoiceOnly',
    transcriptBufferSeconds: readNumber(record, 'transcriptBufferSeconds') ?? 0,
    status: requiredString(record, 'status', 'Kỳ thi thật thiếu trạng thái.'),
    candidateCount: readNumber(record, 'candidateCount') ?? undefined,
    allocatedCandidateCount: readNumber(record, 'allocatedCandidateCount') ?? undefined,
    requiredSetCount: readNullableNumber(record, 'requiredSetCount'),
    reusePercent: readNullableNumber(record, 'reusePercent'),
    preparationDeadline: readNullableString(record, 'preparationDeadline'),
    preparationStatus: readNullableString(record, 'preparationStatus'),
    handedOverSetCount: readNumber(record, 'handedOverSetCount') ?? undefined,
    activeShiftCount: readNumber(record, 'activeShiftCount') ?? undefined,
    blueprintDurationMinutes: readNullableNumber(record, 'blueprintDurationMinutes'),
    hasShiftDurationMismatch: readBoolean(record, 'hasShiftDurationMismatch') ?? undefined,
    operationalStage: readNullableString(record, 'operationalStage'),
    pendingHours: readNullableNumber(record, 'pendingHours'),
    isOverdueSla: readBoolean(record, 'isOverdueSla') ?? false,
  }
}

function normalizeShift(value: unknown): ExamShift {
  const record = requireRecord(value, 'Ca thi thật không hợp lệ.')
  const maxSeats = readNumber(record, 'maxSeats', 'totalSeats') ?? 24
  const assignedTicketsCount = readNumber(record, 'assignedTicketsCount', 'ticketCount') ?? 0
  const remainingSeats =
    readNumber(record, 'remainingSeats') ?? Math.max(0, maxSeats - assignedTicketsCount)
  const gradesPublishedAt = readNullableString(record, 'gradesPublishedAt', 'certificateSignedAt')
  const isGradesPublished =
    readBoolean(record, 'isGradesPublished') ?? Boolean(gradesPublishedAt)
  return {
    id: requiredString(record, 'id', 'Ca thi thật thiếu mã ca thi.'),
    sessionId: requiredString(record, 'sessionId', 'Ca thi thật thiếu mã kỳ thi.'),
    shiftName: requiredString(record, 'shiftName', 'Ca thi thật thiếu tên ca.'),
    originalStartTime: readNullableString(record, 'originalStartTime'),
    originalEndTime: readNullableString(record, 'originalEndTime'),
    bufferWarning: readNullableString(record, 'bufferWarning'),
    roomLab: requiredString(record, 'roomLab', 'Ca thi thật thiếu phòng thi.'),
    startTime: requiredDateString(record, 'startTime', 'Ca thi thật thiếu thời gian bắt đầu.'),
    endTime: requiredDateString(record, 'endTime', 'Ca thi thật thiếu thời gian kết thúc.'),
    proctorUserId: readNullableString(record, 'proctorUserId'),
    examinerUserId: readNullableString(record, 'examinerUserId'),
    examinerName: readNullableString(record, 'examinerName'),
    proctorName: readNullableString(record, 'proctorName'),
    status: requiredString(record, 'status', 'Ca thi thật thiếu trạng thái.'),
    isExamPublished: readBoolean(record, 'isExamPublished') ?? undefined,
    isGradesPublished,
    gradingFinalizedAt: readNullableString(record, 'gradingFinalizedAt'),
    gradesPublishedAt,
    certificateHash: readNullableString(record, 'certificateHash'),
    examAttemptType:
      field(record, 'examAttemptType') !== undefined
        ? normalizeAttemptType(field(record, 'examAttemptType'))
        : undefined,
    maxSeats,
    assignedTicketsCount,
    remainingSeats,
    checkInPhotoPolicy: (readString(record, 'checkInPhotoPolicy') ?? 'REQUIRED_WITH_PROCTOR_FALLBACK') as ExamShift['checkInPhotoPolicy'],
    allowMultipleDisplays: readBoolean(record, 'allowMultipleDisplays') ?? false,
    enforceUniqueDevice: readBoolean(record, 'enforceUniqueDevice') ?? true,
    enableKeyboardLockdown: readBoolean(record, 'enableKeyboardLockdown') ?? true,
    enableFocusMonitoring: readBoolean(record, 'enableFocusMonitoring') ?? true,
    policyVersion: readNumber(record, 'policyVersion') ?? 1,
    examinerTeachingOverlapCount: readNumber(record, 'examinerTeachingOverlapCount') ?? 0,
    pendingHours: readNullableNumber(record, 'pendingHours'),
    isOverdueSla: readBoolean(record, 'isOverdueSla') ?? false,
  }
}

function normalizeExamStructure(value: unknown): ExamStructure {
  const record = requireRecord(value, 'Cấu trúc đề thi không hợp lệ.')
  const requiredSetCount = readNumber(record, 'requiredSetCount')
  const slotDefinitions = readNullableString(record, 'slotDefinitions')
  return {
    id: requiredString(record, 'id', 'Cấu trúc đề thi thiếu mã.'),
    courseId: requiredString(record, 'courseId', 'Cấu trúc đề thi thiếu mã môn.'),
    courseCode: requiredString(record, 'courseCode', 'Cấu trúc đề thi thiếu mã môn hiển thị.'),
    createdBy: requiredString(record, 'createdBy', 'Cấu trúc đề thi thiếu người tạo.'),
    name: requiredString(record, 'name', 'Cấu trúc đề thi thiếu tên.'),
    totalQuestions: requiredNumber(record, 'totalQuestions', 'Cấu trúc đề thi thiếu số câu.'),
    durationMinutes: requiredNumber(record, 'durationMinutes', 'Cấu trúc đề thi thiếu thời lượng.'),
    bloomDistribution: requiredString(
      record,
      'bloomDistribution',
      'Cấu trúc đề thi thiếu phân bổ Bloom.',
    ),
    isActive: requiredBoolean(record, 'isActive', 'Cấu trúc đề thi thiếu trạng thái.'),
    createdAt: requiredDateString(record, 'createdAt', 'Cấu trúc đề thi thiếu thời điểm tạo.'),
    ...(requiredSetCount !== null ? { requiredSetCount } : {}),
    ...(slotDefinitions !== null ? { slotDefinitions } : {}),
  }
}

export function normalizeTicket(value: unknown): ExamTicket {
  const record = requireRecord(value, 'Vé thi thật không hợp lệ.')
  return {
    id: requiredString(record, 'id', 'Vé thi thật thiếu mã vé.'),
    shiftId: requiredString(record, 'shiftId', 'Vé thi thật thiếu mã ca thi.'),
    studentId: requiredString(record, 'studentId', 'Vé thi thật thiếu mã sinh viên.'),
    candidateId: readNullableString(record, 'candidateId'),
    studentCode: readNullableString(record, 'studentCode'),
    fullName: readNullableString(record, 'fullName'),
    seatNumber: requiredNumber(record, 'seatNumber', 'Vé thi thật thiếu số ghế.'),
    ipAddress: readNullableString(record, 'ipAddress'),
    deviceId: readNullableString(record, 'deviceId'),
    deviceLockedAt: readNullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: readNumber(record, 'deviceUnlockCount') ?? 0,
    status: normalizeStatus(field(record, 'status')),
    checkedInAt: requiredDateString(
      record,
      'checkedInAt',
      'Vé thi thật thiếu thời điểm điểm danh.',
    ),
    sessionSetId: readNullableString(record, 'sessionSetId'),
    examSetId: readNullableString(record, 'examSetId'),
    setCode: readNullableString(record, 'setCode', 'examSetCode'),
    examCode: readNullableString(record, 'examCode'),
    examStartedAt: readNullableString(record, 'examStartedAt'),
    examDeadlineUtc: readNullableString(record, 'examDeadlineUtc'),
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? undefined,
    checkInPhotoCapturedAtUtc: readNullableString(
      record,
      'checkInPhotoCapturedAtUtc',
      'checkInPhotoCapturedAt',
    ),
  }
}

function normalizeBulkImportIssue(value: unknown): BulkExamTicketImportIssue {
  const record = requireRecord(value, 'Lỗi import roster không hợp lệ.')
  return {
    sourceRow: readNullableNumber(record, 'sourceRow'),
    code: readString(record, 'code') ?? 'IMPORT_ROW_INVALID',
    field: readNullableString(record, 'field'),
    message: requiredString(record, 'message', 'Lỗi import roster thiếu nội dung.'),
  }
}

function normalizeBulkImportRow(value: unknown): BulkExamTicketImportPreviewRow {
  const record = requireRecord(value, 'Dòng preview roster không hợp lệ.')
  const errors = field(record, 'errors')
  const rawIssues = field(record, 'issues')
  const normalizedErrors = Array.isArray(errors) ? errors.map(normalizeBulkImportIssue) : []
  const normalizedIssues = Array.isArray(rawIssues)
    ? rawIssues.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : normalizedErrors.map((issue) => issue.message)
  return {
    sourceRow: requiredNumber(record, 'sourceRow', 'Dòng preview roster thiếu số dòng.'),
    studentCode: readString(record, 'studentCode') ?? '',
    fullName: readNullableString(record, 'fullName'),
    seatNumber: readNullableNumber(record, 'seatNumber'),
    ipAddress: readNullableString(record, 'ipAddress'),
    setCode: readNullableString(record, 'setCode'),
    isValid: readBoolean(record, 'isValid') ?? false,
    errors: normalizedErrors,
    issues: normalizedIssues,
  }
}

function normalizeBulkImportPreview(payload: unknown): BulkExamTicketImportPreview {
  const record = requireRecord(unwrapPayload(payload), 'Preview import roster không hợp lệ.')
  const rows = field(record, 'rows')
  const globalErrors = field(record, 'globalErrors', 'issues')
  const reservedExamSetCodes = field(record, 'reservedExamSetCodes')
  const normalizedRows = Array.isArray(rows) ? rows.map(normalizeBulkImportRow) : []
  const rowErrorMessages = new Set(
    normalizedRows.flatMap((row) =>
      row.errors.map((issue) => `${issue.sourceRow ?? ''}:${issue.code}:${issue.message}`),
    ),
  )
  const parsedGlobalErrors = Array.isArray(globalErrors)
    ? globalErrors
        .map(normalizeBulkImportIssue)
        .filter(
          (issue) =>
            issue.sourceRow === null ||
            !rowErrorMessages.has(`${issue.sourceRow ?? ''}:${issue.code}:${issue.message}`),
        )
    : []
  const maxSeats = readNullableNumber(record, 'maxSeats') ?? undefined
  const existingTicketCount = readNullableNumber(record, 'existingTicketCount') ?? undefined
  const remainingSeats =
    readNullableNumber(record, 'remainingSeats') ??
    (maxSeats !== undefined && existingTicketCount !== undefined
      ? Math.max(0, maxSeats - existingTicketCount)
      : undefined)
  const fallbackTotalRowCount = normalizedRows.length
  const fallbackValidRowCount = normalizedRows.filter((row) => row.isValid).length
  const fallbackErrorRowCount = normalizedRows.filter((row) => !row.isValid).length
  const rawTotalRowCount = readNumber(record, 'totalRowCount', 'rowCount')
  const rawValidRowCount = readNumber(record, 'validRowCount')
  const rawErrorRowCount = readNumber(record, 'errorRowCount')
  const totalRowCount =
    rawTotalRowCount !== null && (rawTotalRowCount > 0 || fallbackTotalRowCount === 0)
      ? rawTotalRowCount
      : fallbackTotalRowCount
  const validRowCount = rawValidRowCount ?? fallbackValidRowCount
  const errorRowCount =
    rawErrorRowCount !== null && (rawErrorRowCount > 0 || fallbackErrorRowCount === 0)
      ? rawErrorRowCount
      : fallbackErrorRowCount

  return {
    shiftId: requiredString(record, 'shiftId', 'Preview import roster thiếu mã ca thi.'),
    totalRowCount,
    validRowCount,
    errorRowCount,
    availableHandedOverSetCount:
      readNumber(record, 'availableHandedOverSetCount', 'availableSetCount') ?? 0,
    rows: normalizedRows,
    globalErrors: parsedGlobalErrors,
    reservedExamSetCodes: Array.isArray(reservedExamSetCodes)
      ? reservedExamSetCodes.filter((code): code is string => typeof code === 'string')
      : normalizedRows
          .map((row) => row.setCode)
          .filter((code): code is string => typeof code === 'string' && code.trim().length > 0),
    maxSeats,
    existingTicketCount,
    remainingSeats,
    canCommit: readBoolean(record, 'canCommit') ?? false,
  }
}

function normalizeBulkImportCommit(payload: unknown): BulkExamTicketImportCommitResult {
  const record = requireRecord(unwrapPayload(payload), 'Kết quả import roster không hợp lệ.')
  const tickets = field(record, 'tickets')
  return {
    shiftId: requiredString(record, 'shiftId', 'Kết quả import roster thiếu mã ca thi.'),
    createdTicketCount: readNumber(record, 'createdTicketCount') ?? 0,
    tickets: Array.isArray(tickets) ? tickets.map(normalizeTicket) : [],
  }
}

function normalizeKioskQuestionItem(value: unknown, index: number): KioskQuestionItemDto {
  const record = requireRecord(value, 'Câu hỏi con Kiosk không hợp lệ.')
  return {
    id: requiredString(record, 'id', 'Câu hỏi con Kiosk thiếu mã định danh.'),
    orderIndex: readNumber(record, 'orderIndex') ?? index + 1,
    promptText: readString(record, 'promptText') ?? '',
    internalWeight: readNumber(record, 'internalWeight') ?? 1,
    promptTtsAudioKey: readNullableString(record, 'promptTtsAudioKey'),
    promptTtsPresignedUrl: readNullableString(record, 'promptTtsPresignedUrl'),
    promptTtsPresignedExpiresAt: readNullableString(record, 'promptTtsPresignedExpiresAt'),
    savedWritingDraft: normalizeKioskWritingDraftState(field(record, 'savedWritingDraft')),
  }
}

function normalizeKioskWritingDraftState(value: unknown): KioskWritingDraftStateDto | null {
  if (value === null || value === undefined) return null
  if (!isRecord(value)) return null
  const submissionId = readString(value, 'submissionId', 'id')
  const questionId = readString(value, 'questionId', 'examQuestionId')
  if (!submissionId || !questionId) return null
  const rawFinalized = readBoolean(value, 'isFinalized')
  const rawSubmitted = readBoolean(value, 'isSubmitted')
  const isFinalized = Boolean(rawFinalized ?? rawSubmitted ?? false)
  return {
    submissionId,
    questionId,
    questionItemId: readNullableString(value, 'questionItemId'),
    writtenAnswerText: readString(value, 'writtenAnswerText') ?? '',
    draftVersion: readNumber(value, 'draftVersion') ?? 0,
    savedAt: readString(value, 'savedAt') ?? '',
    isFinalized,
    ...(rawSubmitted !== null ? { isSubmitted: rawSubmitted } : {}),
  }
}

function normalizeWorkstationQuestion(value: unknown): WorkstationExamQuestion {
  const record = requireRecord(value, 'Câu hỏi thi thật không hợp lệ.')
  const rawInputMode = readNullableString(record, 'inputMode')?.trim() ?? null
  const normalizedInputMode =
    rawInputMode?.toLowerCase() === 'voiceonly'
      ? 'VoiceOnly'
      : rawInputMode?.toLowerCase() === 'voicewithtranscriptedit'
        ? 'VoiceWithTranscriptEdit'
        : null
  const archetypeCode = normalizeQuestionArchetype(field(record, 'archetypeCode'))
  const gradingMode = normalizeSlotGradingMode(field(record, 'gradingMode'), archetypeCode)
  const rawItems = field(record, 'items')
  const items = Array.isArray(rawItems)
    ? rawItems
        .map(normalizeKioskQuestionItem)
        .sort((left, right) => left.orderIndex - right.orderIndex)
    : []
  const content = readString(record, 'content')
  if (content === null) {
    return invalidResponse('Câu hỏi thi thật thiếu nội dung.')
  }
  const rawRecordingStates = field(record, 'recordingStates')
  const recordingStates = Array.isArray(rawRecordingStates)
    ? rawRecordingStates
        .map((entry) => {
          if (!isRecord(entry)) return null
          const rawTakes = field(entry, 'takes')
          const takes = Array.isArray(rawTakes)
            ? rawTakes
                .map((take) => {
                  if (!isRecord(take)) return null
                  const takeNumber = readNumber(take, 'takeNumber')
                  if (takeNumber === null) return null
                  return {
                    takeNumber,
                    playbackUrl: readNullableString(take, 'playbackUrl'),
                  }
                })
                .filter((take): take is { takeNumber: number; playbackUrl: string | null } => take !== null)
            : null
          return {
            questionItemId: readNullableString(entry, 'questionItemId'),
            recordingCount: readNumber(entry, 'recordingCount') ?? 0,
            playbackUrl: readNullableString(entry, 'playbackUrl'),
            selectedTakeNumber: readNumber(entry, 'selectedTakeNumber') ?? 1,
            isFinalized: readBoolean(entry, 'isFinalized') ?? false,
            ...(takes !== null ? { takes } : {}),
          }
        })
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
    : undefined
  return {
    questionId: requiredString(record, 'questionId', 'Câu hỏi thi thật thiếu mã câu hỏi.'),
    orderIndex: requiredNumber(record, 'orderIndex', 'Câu hỏi thi thật thiếu thứ tự.'),
    title: requiredString(record, 'title', 'Câu hỏi thi thật thiếu tiêu đề.'),
    content,
    bloomLevel: requiredString(record, 'bloomLevel', 'Câu hỏi thi thật thiếu Bloom level.'),
    difficulty: requiredString(record, 'difficulty', 'Câu hỏi thi thật thiếu độ khó.'),
    imageUrl: readNullableString(record, 'imageUrl'),
    imageDescription: readNullableString(record, 'imageDescription', 'imageAlt'),
    englishStt: record.englishStt === true,
    structureSlotId: readNullableString(record, 'structureSlotId'),
    sectionId: readNullableString(record, 'sectionId'),
    sectionOrderIndex: readNullableNumber(record, 'sectionOrderIndex'),
    slotOrderInSection: readNullableNumber(record, 'slotOrderInSection'),
    questionTypeName: readNullableString(record, 'questionTypeName'),
    maxPoints: readNullableNumber(record, 'maxPoints'),
    inputMode: normalizedInputMode,
    transcriptBufferSeconds: readNullableNumber(record, 'transcriptBufferSeconds'),
    hasFollowUp: readBoolean(record, 'hasFollowUp'),
    maxFollowUpQuestions: readNullableNumber(record, 'maxFollowUpQuestions'),
    archetypeCode,
    gradingMode,
    durationSeconds: readNullableNumber(record, 'durationSeconds'),
    prepSeconds: readNullableNumber(record, 'prepSeconds'),
    minSubItems: readNumber(record, 'minSubItems') ?? 0,
    maxSubItems: readNumber(record, 'maxSubItems') ?? 0,
    contextSourceSlotId: readNullableString(record, 'contextSourceSlotId'),
    maxAudioPlays: readNullableNumber(record, 'maxAudioPlays'),
    maxReRecordings: readNumber(record, 'maxReRecordings') ?? 1,
    allowRecordingPlayback: readBoolean(record, 'allowRecordingPlayback') ?? true,
    allowNotepad: readBoolean(record, 'allowNotepad') ?? false,
    keepStimulusVisible: readBoolean(record, 'keepStimulusVisible') ?? true,
    audioObjectKey: readNullableString(record, 'audioObjectKey'),
    audioPresignedUrl: readNullableString(record, 'audioPresignedUrl'),
    audioPresignedExpiresAt: readNullableString(record, 'audioPresignedExpiresAt'),
    authoringConfigJson: readNullableString(record, 'authoringConfigJson'),
    items,
    savedWritingDraft: normalizeKioskWritingDraftState(field(record, 'savedWritingDraft')),
    ...(recordingStates !== undefined ? { recordingStates } : {}),
  }
}

export function normalizeSubmittedQuestionItemIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of value) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || seen.has(trimmed)) continue
    seen.add(trimmed)
    result.push(trimmed)
  }
  return result
}

export function normalizeWorkstationTicket(payload: unknown): StudentWorkstationTicket {
  const record = requireRecord(unwrapPayload(payload), 'Vé thi tại máy trạm không hợp lệ.')
  const questionsValue = field(record, 'questions')
  const questions =
    questionsValue === undefined || questionsValue === null
      ? []
      : Array.isArray(questionsValue)
        ? questionsValue.map(normalizeWorkstationQuestion)
        : invalidResponse('Danh sách câu hỏi của vé thi không hợp lệ.')
  return {
    id: requiredString(record, 'id', 'Vé thi tại máy trạm thiếu mã vé.'),
    shiftId: requiredString(record, 'shiftId', 'Vé thi tại máy trạm thiếu mã ca thi.'),
    shiftName: requiredString(record, 'shiftName', 'Vé thi tại máy trạm thiếu tên ca.'),
    roomLab: requiredString(record, 'roomLab', 'Vé thi tại máy trạm thiếu phòng thi.'),
    startTime: requiredDateString(
      record,
      'startTime',
      'Vé thi tại máy trạm thiếu thời gian bắt đầu.',
    ),
    endTime: requiredDateString(record, 'endTime', 'Vé thi tại máy trạm thiếu thời gian kết thúc.'),
    shiftStatus: requiredString(record, 'shiftStatus', 'Vé thi tại máy trạm thiếu trạng thái ca.'),
    sessionTitle: requiredString(record, 'sessionTitle', 'Vé thi tại máy trạm thiếu tên kỳ thi.'),
    studentId: requiredString(record, 'studentId', 'Vé thi tại máy trạm thiếu mã sinh viên.'),
    seatNumber: requiredNumber(record, 'seatNumber', 'Vé thi tại máy trạm thiếu số ghế.'),
    status: normalizeStatus(field(record, 'status')),
    examSetId: readNullableString(record, 'examSetId'),
    examSetCode: readNullableString(record, 'examSetCode'),
    examCode: readNullableString(record, 'examCode'),
    examInputMode: readNullableString(record, 'examInputMode'),
    transcriptBufferSeconds: readNumber(record, 'transcriptBufferSeconds') ?? 60,
    hasFollowUp: readBoolean(record, 'hasFollowUp') ?? false,
    maxFollowUpQuestions: readNumber(record, 'maxFollowUpQuestions') ?? 2,
    questions: questions.sort((left, right) => left.orderIndex - right.orderIndex),
    submittedQuestionItemIds: normalizeSubmittedQuestionItemIds(
      field(record, 'submittedQuestionItemIds'),
    ),
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? undefined,
    checkInPhotoCapturedAtUtc: readNullableString(
      record,
      'checkInPhotoCapturedAtUtc',
      'checkInPhotoCapturedAt',
    ),
    requireCheckInPhoto: readBoolean(record, 'requireCheckInPhoto') ?? undefined,
    checkInPhotoPolicy: readNullableString(record, 'checkInPhotoPolicy') as
      | CheckInPhotoPolicy
      | undefined,
    directCheckInVerificationStatus: readNullableString(
      record,
      'directCheckInVerificationStatus',
    ) as DirectCheckInVerificationStatus | undefined,
    directCheckInVerificationRequestedAtUtc: readNullableString(
      record,
      'directCheckInVerificationRequestedAtUtc',
    ),
    directCheckInVerificationConfirmedAtUtc: readNullableString(
      record,
      'directCheckInVerificationConfirmedAtUtc',
    ),
    examDistributionMode: distributionMode(record),
  }
}

export function normalizeCheckInPhotoResponse(payload: unknown): TicketCheckInPhotoResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi tải ảnh xác thực không hợp lệ.')
  const capturedAtUtc =
    readString(record, 'capturedAtUtc', 'checkInPhotoCapturedAtUtc', 'capturedAt') ??
    new Date().toISOString()
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi tải ảnh xác thực thiếu mã vé.'),
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? true,
    capturedAtUtc,
    sha256: readString(record, 'sha256', 'checkInPhotoSha256') ?? '',
    previewUrl: requiredString(
      record,
      'previewUrl',
      'Phản hồi tải ảnh xác thực thiếu đường dẫn xem trước.',
    ),
    previewExpiresAtUtc:
      readString(record, 'previewExpiresAtUtc', 'expiresAtUtc', 'expiresAt') ?? '',
    contentType: readString(record, 'contentType') ?? 'image/jpeg',
    sizeBytes: readNumber(record, 'sizeBytes') ?? 0,
  }
}

export function normalizeCheckInPhotoUrlResponse(payload: unknown): CheckInPhotoUrlResponse {
  const record = requireRecord(
    unwrapPayload(payload),
    'Phản hồi đường dẫn xem ảnh xác thực không hợp lệ.',
  )
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi xem ảnh xác thực thiếu mã vé.'),
    previewUrl: requiredString(
      record,
      'previewUrl',
      'Phản hồi xem ảnh xác thực thiếu đường dẫn hình ảnh.',
    ),
    expiresAtUtc: readString(record, 'expiresAtUtc', 'expiresAt', 'previewExpiresAtUtc') ?? '',
    capturedAtUtc:
      readString(record, 'capturedAtUtc', 'checkInPhotoCapturedAtUtc', 'capturedAt') ?? '',
    sha256: readString(record, 'sha256', 'checkInPhotoSha256') ?? '',
  }
}

export function normalizeAuthorization(payload: unknown): AudioUploadAuthorization {
  const record = requireRecord(unwrapPayload(payload), 'Quyền tải audio không hợp lệ.')
  const headers = field(record, 'requiredHeaders')
  const requiredHeaders: Record<string, string> = {}
  if (isRecord(headers)) {
    for (const [key, value] of Object.entries(headers)) {
      if (typeof value === 'string') requiredHeaders[key] = value
    }
  }
  const recordingLeaseToken = readNullableString(record, 'recordingLeaseToken')
  const recordingLeaseExpiresAtUtc = readNullableString(record, 'recordingLeaseExpiresAtUtc')
  return {
    objectKey: requiredString(record, 'objectKey', 'Quyền tải audio thiếu object key.'),
    fileName: requiredString(record, 'fileName', 'Quyền tải audio thiếu tên file.'),
    uploadUrl: requiredString(record, 'uploadUrl', 'Quyền tải audio thiếu URL tải lên.'),
    expiresAt: requiredDateString(record, 'expiresAt', 'Quyền tải audio thiếu thời gian hết hạn.'),
    requiredHeaders,
    ...(recordingLeaseToken !== null ? { recordingLeaseToken } : {}),
    ...(recordingLeaseExpiresAtUtc !== null ? { recordingLeaseExpiresAtUtc } : {}),
  }
}

export function normalizeAudioSeal(payload: unknown): AudioSealResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi niêm phong audio không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi niêm phong audio thiếu mã vé.'),
    objectKey: requiredString(record, 'objectKey', 'Phản hồi niêm phong audio thiếu object key.'),
    sha256: requiredString(record, 'sha256', 'Phản hồi niêm phong audio thiếu mã SHA-256.'),
    contentLength: requiredNumber(
      record,
      'contentLength',
      'Phản hồi niêm phong audio thiếu dung lượng.',
    ),
    verifiedAt: requiredDateString(
      record,
      'verifiedAt',
      'Phản hồi niêm phong audio thiếu thời điểm xác minh.',
    ),
  }
}

export function normalizeSubmit(payload: unknown): SubmitOfficialExamResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi nộp bài thi thật không hợp lệ.')
  const isKioskLocked = readBoolean(record, 'isKioskLocked')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi nộp bài thi thiếu mã vé.'),
    status: requiredString(record, 'status', 'Phản hồi nộp bài thi thiếu trạng thái.'),
    submittedAt: requiredDateString(
      record,
      'submittedAt',
      'Phản hồi nộp bài thi thiếu thời điểm nộp.',
    ),
    submissionCount: requiredNumber(
      record,
      'submissionCount',
      'Phản hồi nộp bài thi thiếu số lượng câu.',
    ),
    ...(isKioskLocked !== null ? { isKioskLocked } : {}),
  }
}

export function normalizeSubmissionStatus(payload: unknown): OfficialExamSubmissionStatusResponse {
  const record = requireRecord(unwrapPayload(payload), 'Trạng thái nộp bài thi thật không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Trạng thái nộp bài thiếu mã vé.'),
    status: requiredString(record, 'status', 'Trạng thái nộp bài thiếu trạng thái.'),
    submittedAt: readNullableString(record, 'submittedAt'),
    totalSubmissions: requiredNumber(
      record,
      'totalSubmissions',
      'Trạng thái nộp bài thiếu tổng số submission.',
    ),
    pendingSubmissions: requiredNumber(
      record,
      'pendingSubmissions',
      'Trạng thái nộp bài thiếu số submission đang chờ.',
    ),
    gradedSubmissions: requiredNumber(
      record,
      'gradedSubmissions',
      'Trạng thái nộp bài thiếu số submission đã chấm.',
    ),
    failedSubmissions: requiredNumber(
      record,
      'failedSubmissions',
      'Trạng thái nộp bài thiếu số submission lỗi.',
    ),
  }
}

export function normalizeOverride(payload: unknown): OverrideExamScoreResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi ghi đè điểm không hợp lệ.')
  return {
    auditId: requiredString(record, 'auditId', 'Phản hồi ghi đè điểm thiếu mã audit.'),
    ticketId: requiredString(record, 'ticketId', 'Phản hồi ghi đè điểm thiếu mã vé.'),
    lecturerId: requiredString(record, 'lecturerId', 'Phản hồi ghi đè điểm thiếu mã giảng viên.'),
    originalAiScore: requiredNumber(
      record,
      'originalAiScore',
      'Phản hồi ghi đè điểm thiếu điểm AI gốc.',
    ),
    auditedScore: requiredNumber(
      record,
      'auditedScore',
      'Phản hồi ghi đè điểm thiếu điểm hậu kiểm.',
    ),
    overrideReason: requiredString(record, 'overrideReason', 'Phản hồi ghi đè điểm thiếu lý do.'),
    ticketStatus: requiredString(
      record,
      'ticketStatus',
      'Phản hồi ghi đè điểm thiếu trạng thái vé.',
    ),
    isLocked: requiredBoolean(record, 'isLocked', 'Phản hồi ghi đè điểm thiếu trạng thái khóa.'),
    auditedAt: requiredDateString(
      record,
      'auditedAt',
      'Phản hồi ghi đè điểm thiếu thời điểm hậu kiểm.',
    ),
  }
}

export function normalizeLock(payload: unknown): LockExamTicketResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi khóa vé thi không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi khóa vé thiếu mã vé.'),
    isLocked: requiredBoolean(record, 'isLocked', 'Phản hồi khóa vé thiếu trạng thái khóa.'),
    lockedAt: requiredDateString(record, 'lockedAt', 'Phản hồi khóa vé thiếu thời điểm khóa.'),
    status: requiredString(record, 'status', 'Phản hồi khóa vé thiếu trạng thái.'),
    message: requiredString(record, 'message', 'Phản hồi khóa vé thiếu thông báo.'),
  }
}

function normalizeCriterionScore(value: unknown): StudentOfficialExamCriterionScore {
  const record = requireRecord(value, 'Điểm tiêu chí thi thật không hợp lệ.')
  return {
    criterionName: requiredString(record, 'criterionName', 'Điểm tiêu chí thiếu tên.'),
    score: requiredNumber(record, 'score', 'Điểm tiêu chí thiếu điểm.'),
    maxScore: requiredNumber(record, 'maxScore', 'Điểm tiêu chí thiếu điểm tối đa.'),
    comment: readNullableString(record, 'comment'),
  }
}

function normalizeScorecard(value: unknown): StudentOfficialExamQuestionScorecard {
  const record = requireRecord(value, 'Scorecard câu hỏi thi thật không hợp lệ.')
  const criteria = field(record, 'criteriaScores')
  const turns = field(record, 'roleplayTurns')
  return {
    roleplayTurns: Array.isArray(turns) ? turns.filter(isRecord).map((turn, index) => ({
      followUpIndex: readNullableNumber(turn, 'followUpIndex') ?? index + 1,
      prompt: readNullableString(turn, 'prompt'),
      transcript: readNullableString(turn, 'transcript'),
    })).sort((a, b) => a.followUpIndex - b.followUpIndex) : [],
    submissionId: readNullableString(record, 'submissionId'),
    questionId: requiredString(record, 'questionId', 'Scorecard thiếu mã câu hỏi.'),
    score: requiredNumber(record, 'score', 'Scorecard thiếu điểm.'),
    criteriaScores: Array.isArray(criteria) ? criteria.map(normalizeCriterionScore) : [],
    strengths: readNullableString(record, 'strengths'),
    weaknesses: readNullableString(record, 'weaknesses'),
    improvementSuggestions: readNullableString(record, 'improvementSuggestions'),
    studentTranscript: readNullableString(record, 'studentTranscript'),
    lecturerOverrideReason: readNullableString(record, 'lecturerOverrideReason'),
    questionTitle: readNullableString(record, 'questionTitle'),
    questionContent: readNullableString(record, 'questionContent'),
    questionImageUrl: readNullableString(record, 'questionImageUrl'),
    questionImageDescription: readNullableString(record, 'questionImageDescription'),
    sectionOrderIndex: readNullableNumber(record, 'sectionOrderIndex'),
    sectionTitle: readNullableString(record, 'sectionTitle'),
    maxPoints: readNullableNumber(record, 'maxPoints'),
    effectiveMaxPoints: readNullableNumber(record, 'effectiveMaxPoints'),
    weightedScore: readNullableNumber(record, 'weightedScore'),
    slotOrder: readNullableNumber(record, 'slotOrder'),
    questionTypeCode: readNullableString(record, 'questionTypeCode'),
    questionTypeName: readNullableString(record, 'questionTypeName'),
    archetypeCode: normalizeNullableQuestionArchetype(field(record, 'archetypeCode')),
    gradingMode: normalizeNullableSlotGradingMode(field(record, 'gradingMode')),
    questionItemId: readNullableString(record, 'questionItemId'),
    questionItemOrderIndex: readNullableNumber(record, 'questionItemOrderIndex'),
    questionItemPrompt: readNullableString(record, 'questionItemPrompt'),
    questionItemWeight: readNullableNumber(record, 'questionItemWeight'),
    writtenAnswerText: readNullableString(record, 'writtenAnswerText'),
    reviewConfigJson: readNullableString(record, 'reviewConfigJson'),
    pronunciationHints: [field(record, 'pronunciationHints')].flatMap(value =>
      Array.isArray(value) ? value.filter((hint): hint is string => typeof hint === 'string') : []),
  }
}

export function normalizeGrade(payload: unknown): StudentOfficialExamGrade {
  const record = requireRecord(unwrapPayload(payload), 'Điểm thi thật không hợp lệ.')
  const scorecards = field(record, 'detailedScorecard')
  const appeal = isRecord(field(record, 'internalAppeal'))
    ? (field(record, 'internalAppeal') as Record<string, unknown>)
    : {}
  return {
    ticketId: requiredString(record, 'ticketId', 'Điểm thi thật thiếu mã vé.'),
    studentCode: requiredString(record, 'studentCode', 'Điểm thi thật thiếu mã sinh viên.'),
    fullName: requiredString(record, 'fullName', 'Điểm thi thật thiếu họ tên.'),
    courseCode: requiredString(record, 'courseCode', 'Điểm thi thật thiếu mã môn.'),
    status: requiredString(record, 'status', 'Điểm thi thật thiếu trạng thái.'),
    isLocked: requiredBoolean(record, 'isLocked', 'Điểm thi thật thiếu trạng thái khóa.'),
    isAbsent: readBoolean(record, 'isAbsent') ?? false,
    isSuspended: readBoolean(record, 'isSuspended') ?? false,
    hasNoAnswers: readBoolean(record, 'hasNoAnswers') ?? false,
    suspensionReason: readNullableString(record, 'suspensionReason'),
    totalScore: readNullableNumber(record, 'totalScore'),
    publishedAt: readNullableString(record, 'publishedAt'),
    publishedBy: readNullableString(record, 'publishedBy'),
    studentAcknowledgementStatus: requiredString(
      record,
      'studentAcknowledgementStatus',
      'Điểm thi thật thiếu trạng thái xác nhận.',
    ),
    detailedScorecard: Array.isArray(scorecards) ? scorecards.map(normalizeScorecard) : [],
    internalAppeal: {
      wholeTicketOnly: readBoolean(appeal, 'wholeTicketOnly') ?? false,
      canAppeal: readBoolean(appeal, 'canAppeal') ?? false,
      instruction: readString(appeal, 'instruction') ?? '',
      appealDeadlineDays: readNumber(appeal, 'appealDeadlineDays') ?? 0,
      appealDeadlineAtUtc: readNullableString(appeal, 'appealDeadlineAtUtc'),
      canAcknowledge: readBoolean(appeal, 'canAcknowledge') ?? false,
      appealEndpoint: readString(appeal, 'appealEndpoint') ?? '/api/v1/appeals',
    },
  }
}

function normalizeAcknowledge(payload: unknown): AcknowledgeOfficialGradeResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi xác nhận điểm không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi xác nhận điểm thiếu mã vé.'),
    studentId: requiredString(record, 'studentId', 'Phản hồi xác nhận điểm thiếu mã sinh viên.'),
    studentAcknowledgementStatus: requiredString(
      record,
      'studentAcknowledgementStatus',
      'Phản hồi xác nhận điểm thiếu trạng thái.',
    ),
    acknowledgedAtUtc: requiredDateString(
      record,
      'acknowledgedAtUtc',
      'Phản hồi xác nhận điểm thiếu thời điểm.',
    ),
    message: requiredString(record, 'message', 'Phản hồi xác nhận điểm thiếu thông báo.'),
  }
}

function exportFile(response: AxiosResponse<Blob>, fallbackName: string): OfficialExamExportFile {
  const readHeader = (name: string): string | undefined => {
    const value = response.headers[name]
    return typeof value === 'string'
      ? value
      : value === undefined || value === null
        ? undefined
        : String(value)
  }
  const signatureThumbprint = readHeader('x-signature-thumbprint') ?? null
  return {
    blob: response.data,
    fileName: normalizeFileName(readHeader('content-disposition'), fallbackName),
    contentType: readHeader('content-type') ?? 'application/octet-stream',
    certificateHash: readHeader('x-certificate-hash') ?? null,
    ...(signatureThumbprint !== null ? { signatureThumbprint } : {}),
  }
}

function normalizeCandidateImportMode(value: unknown): CandidateImportMode {
  return typeof value === 'string' && value.trim().toUpperCase() === 'APPEND' ? 'APPEND' : 'REPLACE'
}

function normalizeEligibleSessionSummary(value: unknown): EligibleCourseSessionSummary | null {
  if (!isRecord(value)) return null
  const sessionId = readString(value, 'sessionId', 'id')
  if (!sessionId) return null
  return {
    sessionId,
    title: readString(value, 'title') ?? '',
    status: readString(value, 'status') ?? 'scheduled',
    candidateCount: readNumber(value, 'candidateCount') ?? 0,
    allocatedCount: readNumber(value, 'allocatedCount', 'allocatedCandidateCount') ?? 0,
  }
}

function normalizeEligibleCourse(value: unknown): SemesterEligibleExamCourse {
  const record = requireRecord(value, 'Thông tin môn đủ điều kiện mở kỳ thi không hợp lệ.')
  const existingSessionId = readNullableString(record, 'existingSessionId')
  const existingSessionTitle = readNullableString(record, 'existingSessionTitle')
  const existingSessionStatus = readNullableString(record, 'existingSessionStatus')
  const feSession = normalizeEligibleSessionSummary(field(record, 'feSession'))
  return {
    courseId: requiredString(record, 'courseId', 'Môn đủ điều kiện thiếu mã môn.'),
    courseCode: requiredString(record, 'courseCode', 'Môn đủ điều kiện thiếu mã hiển thị.'),
    courseName: requiredString(record, 'courseName', 'Môn đủ điều kiện thiếu tên môn.'),
    semesterId: requiredString(record, 'semesterId', 'Môn đủ điều kiện thiếu học kỳ.'),
    semesterCode: readString(record, 'semesterCode') ?? '',
    activeClassCount: readNumber(record, 'activeClassCount') ?? 0,
    eligibleStudentCount: readNumber(record, 'eligibleStudentCount') ?? 0,
    maxStudentsPerRoom: readNumber(record, 'maxStudentsPerRoom') ?? 24,
    examDistributionMode: distributionMode(record),
    recommendedRoomCount: readNumber(record, 'recommendedRoomCount') ?? 0,
    activeExamStructureId: readNullableString(record, 'activeExamStructureId'),
    activeExamStructureName: readNullableString(record, 'activeExamStructureName'),
    activeExamStructureDurationMinutes:
      readNumber(record, 'activeExamStructureDurationMinutes') ?? null,
    handedOverExamSetCount: readNumber(record, 'handedOverExamSetCount') ?? 0,
    hasFollowUp: readBoolean(record, 'hasFollowUp') ?? false,
    maxFollowUpQuestions: readNumber(record, 'maxFollowUpQuestions') ?? 2,
    existingSessionId,
    existingSessionTitle,
    existingSessionStatus,
    feSession,
    reSession: normalizeEligibleSessionSummary(field(record, 'reSession')),
  }
}

function normalizeBatchCreateSessionsResponse(payload: unknown): BatchCreateSessionsResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi tạo hàng loạt kỳ thi không hợp lệ.')
  const sessions = field(record, 'sessions')
  return {
    semesterId: requiredString(record, 'semesterId', 'Phản hồi tạo kỳ thi thiếu mã học kỳ.'),
    createdCount: readNumber(record, 'createdCount') ?? (Array.isArray(sessions) ? sessions.length : 0),
    sessions: Array.isArray(sessions) ? sessions.map(normalizeSession) : [],
  }
}

function normalizeCandidateImportIssue(value: unknown): CandidateImportIssue {
  const record = requireRecord(value, 'Lỗi import danh sách thí sinh không hợp lệ.')
  return {
    sourceRow: readNullableNumber(record, 'sourceRow'),
    message: requiredString(record, 'message', 'Lỗi import thí sinh thiếu nội dung.'),
  }
}

function normalizeCandidateImportPreviewRow(value: unknown): CandidateImportPreviewRow {
  const record = requireRecord(value, 'Dòng preview thí sinh không hợp lệ.')
  const rawIssues = field(record, 'issues')
  const issues = Array.isArray(rawIssues)
    ? rawIssues.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : []
  return {
    sourceRow: readNumber(record, 'sourceRow') ?? 0,
    studentCode: readString(record, 'studentCode') ?? '',
    studentId: readNullableString(record, 'studentId'),
    fullName: readNullableString(record, 'fullName'),
    email: readNullableString(record, 'email'),
    isEnrolledInSemester: readBoolean(record, 'isEnrolledInSemester') ?? true,
    alreadyInSession: readBoolean(record, 'alreadyInSession') ?? false,
    isValid: readBoolean(record, 'isValid') ?? issues.length === 0,
    issues,
  }
}

function normalizeCandidateImportPreview(payload: unknown): CandidateImportPreviewResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi preview thí sinh không hợp lệ.')
  const rawRows = field(record, 'rows')
  const rawIssues = field(record, 'issues')
  const rows = Array.isArray(rawRows) ? rawRows.map(normalizeCandidateImportPreviewRow) : []
  const maxStudentsPerRoom = readNumber(record, 'maxStudentsPerRoom') ?? 24
  const validCount = readNumber(record, 'validCount') ?? rows.filter((row) => row.isValid).length
  const invalidCount =
    readNumber(record, 'invalidCount', 'errorCount') ?? rows.filter((row) => !row.isValid).length
  const projectedTotalCandidates = readNumber(record, 'projectedTotalCandidates') ?? validCount
  return {
    sessionId: requiredString(record, 'sessionId', 'Preview thí sinh thiếu mã kỳ thi.'),
    examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
    mode: normalizeCandidateImportMode(field(record, 'mode')),
    totalRows: readNumber(record, 'totalRows') ?? rows.length,
    validCount,
    invalidCount,
    duplicateCount: readNumber(record, 'duplicateCount') ?? 0,
    canCommit: readBoolean(record, 'canCommit') ?? (invalidCount === 0 && validCount > 0),
    existingCandidateCount: readNumber(record, 'existingCandidateCount') ?? 0,
    projectedTotalCandidates,
    maxStudentsPerRoom,
    recommendedTotalRooms:
      readNumber(record, 'recommendedTotalRooms') ??
      Math.ceil(projectedTotalCandidates / Math.max(1, maxStudentsPerRoom)),
    issues: Array.isArray(rawIssues) ? rawIssues.map(normalizeCandidateImportIssue) : [],
    rows,
    willRevokeTicketCount: readNumber(record, 'willRevokeTicketCount') ?? 0,
    preservedTicketCount: readNumber(record, 'preservedTicketCount') ?? 0,
    unenrolledWarningCodes: normalizeStringArray(field(record, 'unenrolledWarningCodes')),
    passedInFeCodes: normalizeStringArray(field(record, 'passedInFeCodes')),
  }
}

function normalizeCandidateImportCommit(payload: unknown): CandidateImportCommitResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi lưu danh sách thí sinh không hợp lệ.')
  const totalCandidateCount = readNumber(record, 'totalCandidateCount') ?? 0
  return {
    sessionId: requiredString(record, 'sessionId', 'Kết quả import thí sinh thiếu mã kỳ thi.'),
    examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
    mode: normalizeCandidateImportMode(field(record, 'mode')),
    importedCount: readNumber(record, 'importedCount') ?? 0,
    totalCandidateCount,
    recommendedTotalRooms:
      readNumber(record, 'recommendedTotalRooms') ?? Math.ceil(totalCandidateCount / 24),
    importedAt: readString(record, 'importedAt') ?? new Date().toISOString(),
    revokedTicketCount: readNumber(record, 'revokedTicketCount') ?? 0,
  }
}

function normalizeSessionCandidateItem(value: unknown): SessionCandidateItem {
  const record = requireRecord(value, 'Thông tin thí sinh trong kỳ thi không hợp lệ.')
  return {
    studentId: requiredString(record, 'studentId', 'Thí sinh thiếu mã người dùng.'),
    studentCode: requiredString(record, 'studentCode', 'Thí sinh thiếu MSSV.'),
    fullName: readString(record, 'fullName') ?? '',
    email: readNullableString(record, 'email'),
    importedAt: readString(record, 'importedAt') ?? '',
    isAllocated: readBoolean(record, 'isAllocated') ?? false,
    ticketId: readNullableString(record, 'ticketId'),
    shiftId: readNullableString(record, 'shiftId'),
    roomLab: readNullableString(record, 'roomLab'),
    seatNumber: readNullableNumber(record, 'seatNumber'),
    ticketStatus: readNullableString(record, 'ticketStatus'),
  }
}

function normalizeSessionCandidates(payload: unknown): SessionCandidatesResponse {
  const record = requireRecord(unwrapPayload(payload), 'Danh sách thí sinh kỳ thi không hợp lệ.')
  const rawItems = field(record, 'items')
  const items = Array.isArray(rawItems) ? rawItems.map(normalizeSessionCandidateItem) : []
  const totalCount = readNumber(record, 'totalCount') ?? items.length
  const allocatedCount =
    readNumber(record, 'allocatedCount') ?? items.filter((item) => item.isAllocated).length
  return {
    sessionId: requiredString(record, 'sessionId', 'Danh sách thí sinh thiếu mã kỳ thi.'),
    examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
    totalCount,
    allocatedCount,
    unallocatedCount: readNumber(record, 'unallocatedCount') ?? Math.max(0, totalCount - allocatedCount),
    pageNumber: readNumber(record, 'pageNumber') ?? 1,
    pageSize: readNumber(record, 'pageSize') ?? 50,
    items,
  }
}

function normalizeStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
}

function normalizeOfficialExamStudentLookup(value: unknown): OfficialExamStudentLookup {
  const record = requireRecord(value, 'Thông tin tìm kiếm sinh viên không hợp lệ.')
  return {
    studentId: requiredString(record, 'studentId', 'Sinh viên thiếu mã người dùng.'),
    studentCode: readString(record, 'studentCode') ?? '',
    fullName: readString(record, 'fullName') ?? '',
    email: readString(record, 'email') ?? '',
    isAlreadyCandidate: readBoolean(record, 'isAlreadyCandidate') ?? false,
    isEnrolledInCourse: readBoolean(record, 'isEnrolledInCourse') ?? false,
  }
}

function normalizeAddSessionCandidatesResponse(payload: unknown): AddSessionCandidatesResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi thêm thí sinh thủ công không hợp lệ.')
  const totalCandidateCount = readNumber(record, 'totalCandidateCount') ?? 0
  return {
    sessionId: requiredString(record, 'sessionId', 'Kết quả thêm thí sinh thiếu mã kỳ thi.'),
    examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
    addedCount: readNumber(record, 'addedCount') ?? 0,
    addedStudentCodes: normalizeStringArray(field(record, 'addedStudentCodes')),
    alreadyExistsStudentCodes: normalizeStringArray(field(record, 'alreadyExistsStudentCodes')),
    notFoundStudentCodes: normalizeStringArray(field(record, 'notFoundStudentCodes')),
    totalCandidateCount,
    recommendedTotalRooms:
      readNumber(record, 'recommendedTotalRooms') ?? Math.ceil(totalCandidateCount / 24),
    addedAt: readString(record, 'addedAt') ?? new Date().toISOString(),
    unenrolledWarningCodes: normalizeStringArray(field(record, 'unenrolledWarningCodes')),
    passedInFeCodes: normalizeStringArray(field(record, 'passedInFeCodes')),
  }
}

function normalizeEnrollmentEstimate(payload: unknown): OfficialExamEnrollmentEstimate {
  const record = requireRecord(unwrapPayload(payload), 'Ước tính phòng thi không hợp lệ.')
  const maxStudentsPerRoom = readNumber(record, 'maxStudentsPerRoom') ?? 24
  const importedCandidateCount =
    readNumber(record, 'importedCandidateCount', 'eligibleStudentCount') ?? 0
  const eligibleStudentCount = readNumber(record, 'eligibleStudentCount') ?? importedCandidateCount
  const allocatedStudentCount = readNumber(record, 'allocatedStudentCount') ?? 0
  const unallocatedStudentCount =
    readNumber(record, 'unallocatedStudentCount') ??
    Math.max(0, eligibleStudentCount - allocatedStudentCount)
  return {
    sessionId: requiredString(record, 'sessionId', 'Ước tính phòng thiếu mã kỳ thi.'),
    courseId: requiredString(record, 'courseId', 'Ước tính phòng thiếu mã môn học.'),
    courseCode: readString(record, 'courseCode') ?? '',
    courseName: readString(record, 'courseName') ?? '',
    semesterId: readString(record, 'semesterId') ?? '',
    semesterCode: readString(record, 'semesterCode') ?? '',
    examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
    candidateSource: readString(record, 'candidateSource') ?? 'IMPORTED_CANDIDATES',
    hasImportedCandidates: readBoolean(record, 'hasImportedCandidates') ?? importedCandidateCount > 0,
    importedCandidateCount,
    semesterEnrolledCount: readNumber(record, 'semesterEnrolledCount') ?? 0,
    eligibleStudentCount,
    allocatedStudentCount,
    unallocatedStudentCount,
    maxStudentsPerRoom,
    recommendedTotalRooms:
      readNumber(record, 'recommendedTotalRooms') ??
      Math.ceil(eligibleStudentCount / Math.max(1, maxStudentsPerRoom)),
    recommendedAdditionalRooms: readNumber(record, 'recommendedAdditionalRooms') ?? 0,
    currentShiftRoomCount: readNumber(record, 'currentShiftRoomCount') ?? 0,
    currentTotalCapacity: readNumber(record, 'currentTotalCapacity') ?? 0,
    currentAvailableSeats: readNumber(record, 'currentAvailableSeats') ?? 0,
    handedOverExamSetCount: readNumber(record, 'handedOverExamSetCount') ?? 0,
  }
}

function normalizeBatchOpenShiftsResponse(payload: unknown): BatchOpenShiftsResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi mở hàng loạt phòng thi không hợp lệ.')
  const shifts = field(record, 'shifts')
  return {
    sessionId: requiredString(record, 'sessionId', 'Phản hồi mở phòng thiếu mã kỳ thi.'),
    shiftGroupName: readString(record, 'shiftGroupName') ?? '',
    createdRoomCount: readNumber(record, 'createdRoomCount') ?? (Array.isArray(shifts) ? shifts.length : 0),
    totalCapacityCreated: readNumber(record, 'totalCapacityCreated') ?? 0,
    shifts: Array.isArray(shifts) ? shifts.map(normalizeShift) : [],
  }
}

function normalizeAutoAllocatedRoom(value: unknown): AutoAllocatedRoom {
  const record = requireRecord(value, 'Phòng phân bổ tự động không hợp lệ.')
  return {
    shiftId: requiredString(record, 'shiftId', 'Phòng phân bổ thiếu mã ca thi.'),
    roomLab: readString(record, 'roomLab') ?? '',
    maxSeats: readNumber(record, 'maxSeats') ?? 24,
    assignedBefore: readNumber(record, 'assignedBefore') ?? 0,
    assignedNow: readNumber(record, 'assignedNow') ?? 0,
    totalAfter: readNumber(record, 'totalAfter') ?? 0,
  }
}

function normalizeAutoAllocatedShiftGroup(value: unknown): AutoAllocatedShiftGroup {
  const record = requireRecord(value, 'Nhóm ca phân bổ tự động không hợp lệ.')
  const rooms = field(record, 'rooms')
  return {
    startTime: readString(record, 'startTime') ?? '',
    endTime: readString(record, 'endTime') ?? '',
    isFinalBalancedShift: readBoolean(record, 'isFinalBalancedShift') ?? false,
    totalAssignedInGroup: readNumber(record, 'totalAssignedInGroup') ?? 0,
    rooms: Array.isArray(rooms) ? rooms.map(normalizeAutoAllocatedRoom) : [],
  }
}

function normalizeAutoAllocateResponse(payload: unknown): AutoAllocateStudentsResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi chia phòng ngẫu nhiên không hợp lệ.')
  const shiftGroups = field(record, 'shiftGroups')
  return {
    sessionId: requiredString(record, 'sessionId', 'Phản hồi chia phòng thiếu mã kỳ thi.'),
    dryRun: readBoolean(record, 'dryRun') ?? false,
    totalEligibleStudents: readNumber(record, 'totalEligibleStudents') ?? 0,
    previouslyAllocatedCount: readNumber(record, 'previouslyAllocatedCount') ?? 0,
    newlyAllocatedCount: readNumber(record, 'newlyAllocatedCount') ?? 0,
    shiftGroups: Array.isArray(shiftGroups)
      ? shiftGroups.map(normalizeAutoAllocatedShiftGroup)
      : [],
  }
}

function normalizeDistributeTicketsItem(value: unknown): DistributeShiftTicketsItem {
  const record = requireRecord(value, 'Thông tin vé được phát đề không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Vé phát đề thiếu mã vé.'),
    studentCode: readString(record, 'studentCode') ?? '',
    seatNumber: readNumber(record, 'seatNumber') ?? 0,
    examSetId: requiredString(record, 'examSetId', 'Vé phát đề thiếu mã bộ đề.'),
    examCode: readNullableString(record, 'examCode'),
  }
}

function normalizeBusyScheduleShift(value: unknown): BusyScheduleShift {
  const record = requireRecord(value, 'Lịch bận ca thi không hợp lệ.')
  return {
    shiftId: requiredString(record, 'shiftId', 'Lịch bận thiếu mã ca thi.', 'id'),
    sessionId: readString(record, 'sessionId') ?? '',
    courseId: readString(record, 'courseId') ?? '',
    courseCode: readString(record, 'courseCode') ?? '',
    shiftName: readString(record, 'shiftName') ?? '',
    roomLab: readString(record, 'roomLab') ?? '',
    startTime: requiredDateString(record, 'startTime', 'Lịch bận thiếu thời gian bắt đầu.'),
    endTime: requiredDateString(record, 'endTime', 'Lịch bận thiếu thời gian kết thúc.'),
    proctorUserId: readNullableString(record, 'proctorUserId'),
    examinerUserId: readNullableString(record, 'examinerUserId'),
  }
}

function normalizeReorganizeShiftConflict(value: unknown): ReorganizeShiftConflict {
  const record = requireRecord(value, 'Xung đột điều phối ca thi không hợp lệ.')
  return {
    shiftId: readString(record, 'shiftId') ?? '',
    field: readString(record, 'field') ?? '',
    message: readString(record, 'message') ?? 'Phát hiện xung đột lịch phòng hoặc nhân sự.',
    suggestedRoomLab: readNullableString(record, 'suggestedRoomLab'),
    suggestedProctorUserId: readNullableString(record, 'suggestedProctorUserId'),
    suggestedExaminerUserId: readNullableString(record, 'suggestedExaminerUserId'),
  }
}

function normalizeReorganizeRoomPreview(value: unknown): ReorganizeRoomPreview {
  const record = requireRecord(value, 'Dòng xem trước phòng thi không hợp lệ.')
  return {
    shiftId: requiredString(record, 'shiftId', 'Xem trước phòng thiếu mã phòng thi.'),
    shiftName: readString(record, 'shiftName') ?? '',
    roomLab: readString(record, 'roomLab') ?? '',
    startTime: readString(record, 'startTime') ?? '',
    endTime: readString(record, 'endTime') ?? '',
    maxSeatsBefore: readNumber(record, 'maxSeatsBefore') ?? 0,
    maxSeatsAfter: readNumber(record, 'maxSeatsAfter') ?? 0,
    assignedBefore: readNumber(record, 'assignedBefore') ?? 0,
    assignedAfter: readNumber(record, 'assignedAfter') ?? 0,
    action: readString(record, 'action') ?? 'MOVED',
  }
}

function normalizeReorganizeSessionShiftsResponse(
  payload: unknown,
): ReorganizeSessionShiftsResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi điều phối ca thi không hợp lệ.')
  const rawConflicts = field(record, 'conflicts')
  const rawPreviews = field(record, 'roomPreviews')
  return {
    sessionId: requiredString(record, 'sessionId', 'Phản hồi điều phối thiếu mã đợt thi.'),
    operation: readString(record, 'operation') ?? '',
    dryRun: readBoolean(record, 'dryRun') ?? false,
    affectedShiftCount: readNumber(record, 'affectedShiftCount') ?? 0,
    movedStudentCount: readNumber(record, 'movedStudentCount') ?? 0,
    returnedToWaitingCount: readNumber(record, 'returnedToWaitingCount') ?? 0,
    clearedDraftPaperTicketCount: readNumber(record, 'clearedDraftPaperTicketCount') ?? 0,
    cancelledInsteadOfDeletedCount: readNumber(record, 'cancelledInsteadOfDeletedCount') ?? 0,
    deletedShiftCount: readNumber(record, 'deletedShiftCount') ?? 0,
    requiresAdditionalExamSets: readBoolean(record, 'requiresAdditionalExamSets') ?? false,
    currentRequiredSetCount: readNullableNumber(record, 'currentRequiredSetCount'),
    minimumRequiredSetCount: readNumber(record, 'minimumRequiredSetCount') ?? 0,
    conflicts: Array.isArray(rawConflicts)
      ? rawConflicts.map(normalizeReorganizeShiftConflict)
      : [],
    roomPreviews: Array.isArray(rawPreviews)
      ? rawPreviews.map(normalizeReorganizeRoomPreview)
      : [],
  }
}

function normalizeDistributeTicketsResponse(payload: unknown): DistributeShiftTicketsResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi phát bộ đề ca thi không hợp lệ.')
  const tickets = field(record, 'distributedTickets')
  return {
    shiftId: requiredString(record, 'shiftId', 'Phản hồi phát đề thiếu mã ca thi.'),
    totalDistributed: readNumber(record, 'totalDistributed') ?? 0,
    message: readString(record, 'message') ?? 'Đã phân bổ bộ đề thi cho ca thi.',
    distributedTickets: Array.isArray(tickets) ? tickets.map(normalizeDistributeTicketsItem) : [],
  }
}

export const officialExamService = {
  async getExamStructures(
    params: GetExamStructuresParams = {},
    signal?: AbortSignal,
  ): Promise<ExamStructure[]> {
    const response = await apiClient.get<unknown>('/exam-structures', {
      params,
      ...(signal ? { signal } : {}),
    })
    return asArray(response.data, 'API cấu trúc đề thi không trả về danh sách.').map(
      normalizeExamStructure,
    )
  },

  async getExamStructure(id: string, signal?: AbortSignal): Promise<ExamStructure> {
    const response = await apiClient.get<unknown>(
      `/exam-structures/${encodeURIComponent(id)}`,
      ...(signal ? [{ signal }] : []),
    )
    return normalizeExamStructure(unwrapPayload(response.data))
  },

  async getExamSets(params: GetExamSetsParams, signal?: AbortSignal): Promise<ExamSet[]> {
    const response = await apiClient.get<unknown>('/official-exams/exam-sets', {
      params,
      ...(signal ? { signal } : {}),
    })
    return asArray(response.data, 'API bộ đề thi thật không trả về danh sách.').map(
      normalizeExamSet,
    )
  },

  async createExamStructure(payload: CreateExamStructureRequest): Promise<ExamStructure> {
    const response = await apiClient.post<unknown>('/exam-structures', payload)
    return normalizeExamStructure(unwrapPayload(response.data))
  },

  async updateExamStructure(
    id: string,
    payload: UpdateExamStructureRequest,
  ): Promise<ExamStructure> {
    const response = await apiClient.put<unknown>(
      `/exam-structures/${encodeURIComponent(id)}`,
      payload,
    )
    return normalizeExamStructure(unwrapPayload(response.data))
  },

  async getSessions(
    params: GetOfficialExamSessionsParams = {},
    signal?: AbortSignal,
  ): Promise<OfficialExamSession[]> {
    const response = await apiClient.get<unknown>('/official-exams/sessions', {
      params,
      ...(signal ? { signal } : {}),
    })
    return asArray(response.data, 'API kỳ thi thật không trả về danh sách kỳ thi.').map(
      normalizeSession,
    )
  },

  async createSession(payload: CreateOfficialExamSessionRequest): Promise<OfficialExamSession> {
    const response = await apiClient.post<unknown>('/official-exams/sessions', payload)
    return normalizeSession(unwrapPayload(response.data))
  },

  async updateSession(
    sessionId: string,
    payload: UpdateOfficialExamSessionRequest,
  ): Promise<OfficialExamSession> {
    const response = await apiClient.put<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}`,
      payload,
    )
    return normalizeSession(unwrapPayload(response.data))
  },

  async deleteSession(
    sessionId: string,
    options?: DeleteOfficialExamSessionOptions,
  ): Promise<void> {
    const params: Record<string, boolean> = {}
    if (options?.clearUnallocatedCandidates) params.clearUnallocatedCandidates = true
    if (options?.forceCleanDraftSession) params.forceCleanDraftSession = true
    if (Object.keys(params).length > 0) {
      await apiClient.delete<unknown>(
        `/official-exams/sessions/${encodeURIComponent(sessionId)}`,
        { params },
      )
      return
    }
    await apiClient.delete<unknown>(`/official-exams/sessions/${encodeURIComponent(sessionId)}`)
  },

  async getBusySchedules(
    params: GetBusySchedulesParams = {},
    signal?: AbortSignal,
  ): Promise<BusyScheduleShift[]> {
    const query: Record<string, string> = {}
    if (params.semesterId) query.semesterId = params.semesterId
    if (params.excludeSessionId) query.excludeSessionId = params.excludeSessionId
    const response = await apiClient.get<unknown>('/official-exams/busy-schedules', {
      params: Object.keys(query).length > 0 ? query : undefined,
      ...(signal ? { signal } : {}),
    })
    return asArray(response.data, 'API lịch bận ca thi không trả về danh sách.').map(
      normalizeBusyScheduleShift,
    )
  },

  async reorganizeSessionShifts(
    sessionId: string,
    payload: ReorganizeSessionShiftsRequest,
  ): Promise<ReorganizeSessionShiftsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/shifts/reorganize`,
      payload,
      { timeout: 90_000 },
    )
    return normalizeReorganizeSessionShiftsResponse(response.data)
  },

  async getShifts(params: GetExamShiftsParams = {}, signal?: AbortSignal): Promise<ExamShift[]> {
    const response = await apiClient.get<unknown>('/official-exams/shifts', {
      params,
      ...(signal ? { signal } : {}),
    })
    return asArray(response.data, 'API ca thi thật không trả về danh sách ca thi.').map(
      normalizeShift,
    )
  },

  async createShift(payload: CreateExamShiftRequest): Promise<ExamShift> {
    const response = await apiClient.post<unknown>('/official-exams/shifts', payload)
    return normalizeShift(unwrapPayload(response.data))
  },

  async updateShift(shiftId: string, payload: UpdateExamShiftRequest): Promise<void> {
    await apiClient.put<unknown>(`/official-exams/shifts/${encodeURIComponent(shiftId)}`, payload)
  },

  async deleteShift(shiftId: string, options?: DeleteExamShiftOptions): Promise<void> {
    if (options?.revokeUnusedTickets) {
      await apiClient.delete<unknown>(`/official-exams/shifts/${encodeURIComponent(shiftId)}`, {
        params: { revokeUnusedTickets: true },
      })
      return
    }
    await apiClient.delete<unknown>(`/official-exams/shifts/${encodeURIComponent(shiftId)}`)
  },

  async publishShift(shiftId: string): Promise<PublishExamShiftResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/publish`,
    )
    return normalizePublishShiftResponse(response.data)
  },

  async unpublishShift(shiftId: string): Promise<UnpublishExamShiftResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/unpublish`,
    )
    return normalizeUnpublishExamShiftResponse(response.data)
  },

  async assignTicket(payload: AssignExamTicketRequest): Promise<ExamTicket> {
    const response = await apiClient.post<unknown>('/official-exams/tickets', payload)
    return normalizeTicket(unwrapPayload(response.data))
  },

  async updateTicket(ticketId: string, payload: UpdateExamTicketRequest): Promise<ExamTicket> {
    const response = await apiClient.patch<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}`,
      payload,
    )
    return normalizeTicket(unwrapPayload(response.data))
  },

  async deleteTicket(ticketId: string): Promise<void> {
    await apiClient.delete<unknown>(`/official-exams/tickets/${encodeURIComponent(ticketId)}`)
  },

  async previewTicketRosterImport(
    shiftId: string,
    file: File,
  ): Promise<BulkExamTicketImportPreview> {
    const formData = new FormData()
    formData.append('file', file)
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/tickets/import/preview`,
      formData,
      { timeout: 90_000 },
    )
    return normalizeBulkImportPreview(response.data)
  },

  async commitTicketRosterImport(
    shiftId: string,
    file: File,
  ): Promise<BulkExamTicketImportCommitResult> {
    const formData = new FormData()
    formData.append('file', file)
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/tickets/import/commit`,
      formData,
      { timeout: 90_000 },
    )
    return normalizeBulkImportCommit(response.data)
  },

  async downloadCandidateImportTemplate(
    format: 'csv' | 'xlsx' = 'xlsx',
  ): Promise<OfficialExamExportFile> {
    const response = await apiClient.get<Blob>('/official-exams/candidates/import/template', {
      params: { format },
      responseType: 'blob',
    })
    return exportFile(response, `exam-candidates-template.${format}`)
  },

  async downloadCandidateTemplate(
    format: 'csv' | 'xlsx' = 'xlsx',
  ): Promise<OfficialExamExportFile> {
    return this.downloadCandidateImportTemplate(format)
  },

  async downloadTicketRosterTemplate(
    format: 'csv' | 'xlsx' = 'xlsx',
  ): Promise<OfficialExamExportFile> {
    const response = await apiClient.get<Blob>('/official-exams/tickets/import/template', {
      params: { format },
      responseType: 'blob',
    })
    return exportFile(response, `exam-tickets-template.${format}`)
  },

  async getEligibleCourses(
    semesterId: string,
    signal?: AbortSignal,
  ): Promise<SemesterEligibleExamCourse[]> {
    const response = await apiClient.get<unknown>(
      `/official-exams/semesters/${encodeURIComponent(semesterId)}/eligible-courses`,
      ...(signal ? [{ signal }] : []),
    )
    return asArray(response.data, 'API môn đủ điều kiện mở kỳ thi không trả về danh sách.').map(
      normalizeEligibleCourse,
    )
  },

  async batchCreateSessions(
    semesterId: string,
    payload: BatchCreateSessionsRequest,
  ): Promise<BatchCreateSessionsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/semesters/${encodeURIComponent(semesterId)}/sessions/batch`,
      payload,
    )
    return normalizeBatchCreateSessionsResponse(response.data)
  },

  async previewCandidateImport(
    sessionId: string,
    file: File,
    mode: CandidateImportMode = 'REPLACE',
  ): Promise<CandidateImportPreviewResponse> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('mode', mode)
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/candidates/import/preview`,
      formData,
      { timeout: 90_000 },
    )
    return normalizeCandidateImportPreview(response.data)
  },

  async commitCandidateImport(
    sessionId: string,
    file: File,
    mode: CandidateImportMode = 'REPLACE',
  ): Promise<CandidateImportCommitResponse> {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('mode', mode)
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/candidates/import/commit`,
      formData,
      { timeout: 90_000 },
    )
    return normalizeCandidateImportCommit(response.data)
  },

  async getSessionCandidates(
    sessionId: string,
    params: GetSessionCandidatesParams = {},
    signal?: AbortSignal,
  ): Promise<SessionCandidatesResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/candidates`,
      {
        params,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeSessionCandidates(response.data)
  },

  async searchStudents(
    params: { q?: string; sessionId?: string; pageSize?: number } = {},
    signal?: AbortSignal,
  ): Promise<OfficialExamStudentLookup[]> {
    const response = await apiClient.get<unknown>('/official-exams/students/search', {
      params,
      ...(signal ? { signal } : {}),
    })
    return asArray(response.data, 'API tìm kiếm sinh viên không trả về danh sách.').map(
      normalizeOfficialExamStudentLookup,
    )
  },

  async addSessionCandidates(
    sessionId: string,
    payload: AddSessionCandidatesRequest,
  ): Promise<AddSessionCandidatesResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/candidates`,
      payload,
    )
    return normalizeAddSessionCandidatesResponse(response.data)
  },

  async getRetakeCandidatesFromFe(
    reSessionId: string,
    signal?: AbortSignal,
  ): Promise<RetakeCandidatesFromFeResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/sessions/${encodeURIComponent(reSessionId)}/retake-candidates-from-fe`,
      signal ? { signal } : undefined,
    )
    return normalizeRetakeCandidatesFromFe(response.data)
  },

  async cancelShiftForSystemFault(shiftId: string, reason: string): Promise<void> {
    await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/cancel-system-fault`,
      { reason },
      { timeout: 90_000 },
    )
  },

  async removeSessionCandidate(sessionId: string, studentId: string): Promise<void> {
    await apiClient.delete<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/candidates/${encodeURIComponent(studentId)}`,
    )
  },

  async getEnrollmentEstimate(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<OfficialExamEnrollmentEstimate> {
    const response = await apiClient.get<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/enrollment-estimate`,
      ...(signal ? [{ signal }] : []),
    )
    return normalizeEnrollmentEstimate(response.data)
  },

  async batchOpenShifts(
    sessionId: string,
    payload: BatchOpenShiftsRequest,
  ): Promise<BatchOpenShiftsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/shifts/batch`,
      payload,
    )
    return normalizeBatchOpenShiftsResponse(response.data)
  },

  async autoAllocateStudents(
    sessionId: string,
    payload: AutoAllocateStudentsRequest,
  ): Promise<AutoAllocateStudentsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/auto-allocate-students`,
      payload,
      { timeout: 90_000 },
    )
    return normalizeAutoAllocateResponse(response.data)
  },

  async distributeShiftTickets(
    shiftId: string,
    payload: DistributeShiftTicketsRequest = { allowRandomShuffle: true },
  ): Promise<DistributeShiftTicketsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/distribute-tickets`,
      payload,
    )
    return normalizeDistributeTicketsResponse(response.data)
  },

  async updateShiftStatus(
    shiftId: string,
    status: OfficialShiftStatusValue,
    reason?: string | null,
  ): Promise<ExamShift> {
    const trimmedReason = reason?.trim()
    const payload: UpdateShiftStatusRequest = trimmedReason
      ? { status, reason: trimmedReason }
      : { status }
    const response = await apiClient.put<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/status`,
      payload,
    )
    return normalizeShift(unwrapPayload(response.data))
  },

  async getKioskEnvironmentPolicy(
    shiftId: string,
  ): Promise<KioskEnvironmentPolicy> {
    const response = await apiClient.get<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/kiosk-environment-policy`,
    )
    const record = requireRecord(unwrapPayload(response.data), 'Chính sách môi trường thi không hợp lệ.')
    return {
      shiftId: requiredString(record, 'shiftId', 'Chính sách môi trường thi thiếu shiftId.'),
      allowMultipleDisplays: readBoolean(record, 'allowMultipleDisplays') ?? false,
      enableKeyboardLockdown: readBoolean(record, 'enableKeyboardLockdown') ?? true,
      enableFocusMonitoring: readBoolean(record, 'enableFocusMonitoring') ?? true,
      enforceUniqueDevice: readBoolean(record, 'enforceUniqueDevice') ?? true,
      checkInPhotoPolicy: (readString(record, 'checkInPhotoPolicy') ?? 'REQUIRED_WITH_PROCTOR_FALLBACK') as KioskEnvironmentPolicy['checkInPhotoPolicy'],
      policyVersion: readNumber(record, 'policyVersion') ?? 1,
    }
  },

  async updateKioskEnvironmentPolicy(
    shiftId: string,
    allowMultipleDisplays: boolean,
  ): Promise<KioskEnvironmentPolicy> {
    const response = await apiClient.put<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/kiosk-environment-policy`,
      { allowMultipleDisplays },
    )
    const record = requireRecord(unwrapPayload(response.data), 'Chính sách môi trường thi không hợp lệ.')
    return {
      shiftId: requiredString(record, 'shiftId', 'Chính sách môi trường thi thiếu shiftId.'),
      allowMultipleDisplays: readBoolean(record, 'allowMultipleDisplays') ?? false,
      enableKeyboardLockdown: readBoolean(record, 'enableKeyboardLockdown') ?? true,
      enableFocusMonitoring: readBoolean(record, 'enableFocusMonitoring') ?? true,
      enforceUniqueDevice: readBoolean(record, 'enforceUniqueDevice') ?? true,
      checkInPhotoPolicy: (readString(record, 'checkInPhotoPolicy') ?? 'REQUIRED_WITH_PROCTOR_FALLBACK') as KioskEnvironmentPolicy['checkInPhotoPolicy'],
      policyVersion: readNumber(record, 'policyVersion') ?? 1,
    }
  },

  async configureFollowUp(
    sessionId: string,
    payload: ConfigureOfficialExamFollowUpRequest,
  ): Promise<OfficialExamSession> {
    const response = await apiClient.put<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/follow-up-config`,
      payload,
    )
    return normalizeSession(unwrapPayload(response.data))
  },

  async getCurrentTicket(
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<StudentWorkstationTicket> {
    const response = await apiClient.get<unknown>('/official-exams/tickets/current', {
      headers: buildOfficialKioskHeaders(null, headers),
      ...(signal ? { signal } : {}),
    })
    return normalizeWorkstationTicket(response.data)
  },

  async checkIn(
    ticketId: string,
    payload?: { deviceId?: string | null; kioskVersion?: string | null },
    headers?: KioskRequestHeaders,
  ): Promise<ExamTicket> {
    const resolvedHeaders = buildOfficialKioskHeaders(ticketId, {
      ...headers,
      deviceId: headers?.deviceId ?? payload?.deviceId,
      kioskVersion: headers?.kioskVersion ?? payload?.kioskVersion,
    })
    const body = {
      deviceId: resolvedHeaders['X-Device-Id'],
      kioskVersion: resolvedHeaders['X-Kiosk-Version'],
    }
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in`,
      body,
      { headers: resolvedHeaders },
    )
    return normalizeTicket(unwrapPayload(response.data))
  },

  /** Compatibility alias for the Kiosk flow; the dedicated proctor service exposes the typed version. */
  async suspendTicket(
    ticketId: string,
    payload: { reason: string; blurViolationCount?: number | null },
  ): Promise<unknown> {
    const response = await apiClient.post<unknown>(
      `/proctor/tickets/${encodeURIComponent(ticketId)}/suspend`,
      payload,
    )
    return unwrapPayload(response.data)
  },

  async createAudioUploadAuthorization(ticketId: string): Promise<AudioUploadAuthorization> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio-upload-authorizations`,
    )
    return normalizeAuthorization(response.data)
  },

  /** Uploads the recorded blob directly to the pre-signed storage URL returned by the API. */
  async uploadAudio(authorization: AudioUploadAuthorization, audio: Blob): Promise<void> {
    await axios.put(authorization.uploadUrl, audio, {
      headers: { ...authorization.requiredHeaders },
      timeout: 120000,
    })
  },

  async sealAudio(
    ticketId: string,
    payload: SealOfficialExamAudioRequest,
  ): Promise<AudioSealResponse> {
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio`,
      payload,
      { timeout: 60_000 },
    )
    return normalizeAudioSeal(response.data)
  },

  async submitExam(
    ticketId: string,
    answers: OfficialExamAnswerSubmissionRequest[],
  ): Promise<SubmitOfficialExamResponse> {
    const payload: SubmitOfficialExamRequest = { answers }
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submission`,
      payload,
      { timeout: 60_000 },
    )
    return normalizeSubmit(response.data)
  },

  async getSubmissionStatus(
    ticketId: string,
    signal?: AbortSignal,
  ): Promise<OfficialExamSubmissionStatusResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submission`,
      ...(signal ? [{ signal }] : []),
    )
    return normalizeSubmissionStatus(response.data)
  },

  async getAuditEvidence(shiftId: string, signal?: AbortSignal): Promise<AuditEvidenceItem[]> {
    const response = await apiClient.get<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/audit-evidence`,
      ...(signal ? [{ signal }] : []),
    )
    return asArray(response.data, 'API hậu kiểm không trả về danh sách bằng chứng.').map(
      normalizeAuditEvidence,
    )
  },

  async getAntiCheatLogs(
    shiftId: string,
    ticketId?: string,
    signal?: AbortSignal,
    suppressNetworkToast = false,
  ): Promise<ExamAntiCheatLog[]> {
    const response = await apiClient.get<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/anti-cheat/logs`,
      {
        params: ticketId ? { ticketId } : undefined,
        ...(signal ? { signal } : {}),
        ...(suppressNetworkToast ? { suppressNetworkToast } : {}),
      },
    )
    return asArray(response.data, 'API log chống gian lận không trả về danh sách.').map(
      normalizeAntiCheatLog,
    )
  },

  async overrideScore(
    ticketId: string,
    payload: OverrideExamScoreRequest,
  ): Promise<OverrideExamScoreResponse> {
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/override-score`,
      {
        ...payload,
        ticketId,
      },
    )
    return normalizeOverride(response.data)
  },

  async lockTicket(ticketId: string, acceptedPronunciationIds?: string[]): Promise<LockExamTicketResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/lock`,
      {
        ticketId,
        ...(acceptedPronunciationIds?.length ? { acceptedPronunciationIds } : {}),
      },
    )
    return normalizeLock(response.data)
  },

  async confirmTicketAudit(
    ticketId: string,
    payload: ConfirmTicketAuditRequest = {},
  ): Promise<OverrideExamScoreResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/confirm-audit`,
      {
        ...(payload.auditedScore != null ? { auditedScore: payload.auditedScore } : {}),
        ...(payload.overrideReason?.trim() ? { overrideReason: payload.overrideReason.trim() } : {}),
        ...(payload.submissionId ? { submissionId: payload.submissionId } : {}),
        ...(payload.acceptedPronunciationIds?.length
          ? { acceptedPronunciationIds: payload.acceptedPronunciationIds }
          : {}),
      },
    )
    return normalizeOverride(response.data)
  },

  async resolveTicketReconciliation(
    ticketId: string,
    payload: ResolveTicketReconciliationRequest,
  ): Promise<ResolveTicketReconciliationResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/resolve-reconciliation`,
      {
        resolutionDecision: payload.resolutionDecision,
        reason: payload.reason.trim(),
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi đối soát hồ sơ 05-A không hợp lệ.',
    )
    const decision = readString(record, 'resolutionDecision')
    if (decision !== 'GRADE_AS_IS' && decision !== 'FORCE_ZERO') {
      return invalidResponse('Phản hồi đối soát hồ sơ 05-A có quyết định không hợp lệ.')
    }
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi đối soát thiếu mã vé thi.'),
      shiftId: requiredString(record, 'shiftId', 'Phản hồi đối soát thiếu mã ca thi.'),
      resolutionDecision: decision,
      ticketStatus: readString(record, 'ticketStatus') ?? '',
      resolvedAuditCount: readNumber(record, 'resolvedAuditCount') ?? 0,
      resolvedAtUtc: requiredDateString(
        record,
        'resolvedAtUtc',
        'Phản hồi đối soát thiếu thời điểm xác nhận.',
      ),
      reason: readString(record, 'reason') ?? payload.reason.trim(),
    }
  },

  async publishGrades(
    shiftId: string,
    payload: PublishGradesRequest = {},
  ): Promise<PublishGradesResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/publish-grades`,
      payload,
      { timeout: 90_000 },
    )
    return normalizePublishResponse(response.data)
  },

  async publishSessionGrades(sessionId: string): Promise<PublishSessionGradesResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/publish-grades`,
      undefined,
      { timeout: 120_000 },
    )
    return normalizePublishSessionGradesResponse(response.data)
  },

  async exportSessionExcel(sessionId: string): Promise<OfficialExamExportFile> {
    const response = await apiClient.get<Blob>(
      `/official-exams/sessions/${encodeURIComponent(sessionId)}/export-excel`,
      {
        responseType: 'blob',
        timeout: 120_000,
      },
    )
    return exportFile(response, `official-exam-session-${sessionId}.xlsx`)
  },

  async exportShiftExcel(shiftId: string): Promise<OfficialExamExportFile> {
    const response = await apiClient.get<Blob>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/export-excel`,
      {
        responseType: 'blob',
        timeout: 90_000,
      },
    )
    return exportFile(response, `official-exam-${shiftId}.xlsx`)
  },

  async exportShiftPdf(shiftId: string): Promise<OfficialExamExportFile> {
    const response = await apiClient.get<Blob>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/export-pdf`,
      {
        responseType: 'blob',
        timeout: 90_000,
      },
    )
    return exportFile(response, `official-exam-${shiftId}.pdf`)
  },

  async getStudentGrade(
    ticketId: string,
    studentId?: string,
    signal?: AbortSignal,
  ): Promise<StudentOfficialExamGrade> {
    const response = await apiClient.get<unknown>(
      `/student/official-exams/${encodeURIComponent(ticketId)}/grade`,
      {
        params: studentId ? { studentId } : undefined,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeGrade(response.data)
  },

  async acknowledgeGrade(
    ticketId: string,
    studentId?: string,
  ): Promise<AcknowledgeOfficialGradeResponse> {
    const response = await apiClient.post<unknown>(
      `/student/official-exams/${encodeURIComponent(ticketId)}/acknowledge-grade`,
      undefined,
      {
        params: studentId ? { studentId } : undefined,
      },
    )
    return normalizeAcknowledge(response.data)
  },

  async unlockTicketDevice(
    ticketId: string,
    reason: string,
    dataReconciliationConfirmed = false,
    requireDeviceChange?: boolean,
    forceDeadDeviceReplacement = false,
  ): Promise<UnlockTicketDeviceResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/unlock-device`,
      {
        reason: reason.trim(),
        dataReconciliationConfirmed: Boolean(dataReconciliationConfirmed),
        ...(requireDeviceChange !== undefined
          ? { requireDeviceChange: Boolean(requireDeviceChange) }
          : {}),
        ...(forceDeadDeviceReplacement ? { forceDeadDeviceReplacement: true } : {}),
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi mở khóa thiết bị BYOD không hợp lệ.',
    )
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi mở khóa thiết bị thiếu mã vé.'),
      shiftId: readString(record, 'shiftId') ?? '',
      studentCode: readString(record, 'studentCode') ?? '',
      seatNumber: readNumber(record, 'seatNumber') ?? 0,
      previousDeviceId: readNullableString(record, 'previousDeviceId'),
      deviceUnlockCount: readNumber(record, 'deviceUnlockCount') ?? 1,
      unlockedBy: readString(record, 'unlockedBy') ?? '',
      unlockedAt: readString(record, 'unlockedAt') ?? new Date().toISOString(),
      reason: readString(record, 'reason') ?? reason.trim(),
      deadDeviceReplaced: readBoolean(record, 'deadDeviceReplaced') ?? false,
      freezeApplied: readBoolean(record, 'freezeApplied') ?? false,
      reconciliation05ARequired: readBoolean(record, 'reconciliation05ARequired') ?? false,
      recoveryIncidentId: readNullableString(record, 'recoveryIncidentId'),
    }
  },

  async issueEmergencyExitChallenge(
    ticketId: string,
    reason: string,
  ): Promise<IssueKioskEmergencyExitChallengeResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/emergency-exit-challenges`,
      { reason: reason.trim() },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi cấp mã thoát khẩn cấp không hợp lệ.',
    )
    return {
      challengeId: requiredString(
        record,
        'challengeId',
        'Phản hồi cấp mã thoát khẩn cấp thiếu mã định danh.',
      ),
      ticketId: requiredString(
        record,
        'ticketId',
        'Phản hồi cấp mã thoát khẩn cấp thiếu mã vé thi.',
      ),
      challenge: requiredString(
        record,
        'challenge',
        'Phản hồi cấp mã thoát khẩn cấp thiếu mã xác thực.',
      ),
      expiresAtUtc: requiredDateString(
        record,
        'expiresAtUtc',
        'Phản hồi cấp mã thoát khẩn cấp thiếu thời điểm hết hạn.',
      ),
    }
  },

  async getAudioStream(ticketId: string, submissionId?: string | null, signal?: AbortSignal): Promise<ArrayBuffer> {
    const response = await apiClient.get<ArrayBuffer>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio-stream`,
      {
        params: submissionId ? { submissionId } : undefined,
        responseType: 'arraybuffer',
        suppressNetworkToast: true,
        timeout: 30000,
        signal,
      },
    )
    return response.data
  },

  async getAudioPlaybackUrl(
    ticketId: string,
    submissionId?: string | null,
    signal?: AbortSignal,
  ): Promise<OfficialExamAudioPlaybackUrlResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio-playback-url`,
      {
        params: submissionId ? { submissionId } : undefined,
        ...(signal ? { signal } : {}),
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi liên kết âm thanh R2 không hợp lệ.',
    )
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi liên kết âm thanh thiếu mã vé.'),
      submissionId: readNullableString(record, 'submissionId'),
      downloadUrl: requiredString(
        record,
        'downloadUrl',
        'Phản hồi liên kết âm thanh thiếu đường dẫn tải.',
      ),
      audioHashSha256: readNullableString(record, 'audioHashSha256'),
      expiresAt: requiredDateString(
        record,
        'expiresAt',
        'Phản hồi liên kết âm thanh thiếu thời điểm hết hạn.',
      ),
    }
  },

  async getRoleplayReviewAudio(ticketId: string, submissionId: string, signal: AbortSignal): Promise<Blob> {
    const { data } = await apiClient.post<Blob>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submissions/${encodeURIComponent(submissionId)}/audit-roleplay-audio`,
      null,
      { responseType: 'blob', signal, timeout: 15000 },
    )
    if (!(data instanceof Blob) || !data.size || !data.type.startsWith('audio/')) {
      throw new Error('Không tải được giọng AI.')
    }
    return data
  },

  async getAudioStreamBlob(
    ticketId: string,
    submissionId?: string | null,
    signal?: AbortSignal,
  ): Promise<Blob> {
    const response = await apiClient.get<Blob>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio-stream`,
      {
        params: submissionId ? { submissionId } : undefined,
        responseType: 'blob',
        ...(signal ? { signal } : {}),
      },
    )
    const blob = response.data
    const mime = (blob?.type ?? '').toLowerCase()
    if (
      !(blob instanceof Blob) ||
      blob.size <= 0 ||
      mime.includes('text/html') ||
      mime.includes('application/json')
    ) {
      throw new Error('Luồng âm thanh trả về không hợp lệ hoặc rỗng.')
    }
    return blob
  },

  async getShiftStaff(
    params?: {
      courseId?: string | null
      semesterId?: string | null
    },
    signal?: AbortSignal,
  ): Promise<OfficialExamShiftStaffResponse> {
    const response = await apiClient.get<unknown>('/official-exams/shift-staff', {
      params: {
        courseId: params?.courseId || undefined,
        semesterId: params?.semesterId || undefined,
      },
      ...(signal ? { signal } : {}),
    })
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi danh sách nhân sự ca thi không hợp lệ.',
    )
    const parseStaffList = (raw: unknown): OfficialExamShiftStaffMember[] => {
      if (!Array.isArray(raw)) return []
      const result: OfficialExamShiftStaffMember[] = []
      for (const item of raw) {
        if (!isRecord(item)) continue
        const userId = readString(item, 'userId')
        const fullName = readString(item, 'fullName')
        if (!userId || !fullName) continue
        result.push({
          userId,
          fullName,
          email: readNullableString(item, 'email'),
          username: readNullableString(item, 'username'),
          role: readString(item, 'role') ?? '',
          detail: readNullableString(item, 'detail'),
          isCourseAssigned: readBoolean(item, 'isCourseAssigned') ?? false,
          teachingClassOverlapCount: readNumber(item, 'teachingClassOverlapCount') ?? 0,
          hasTeachingClassOverlap: readBoolean(item, 'hasTeachingClassOverlap') ?? false,
        })
      }
      return result
    }
    return {
      proctors: parseStaffList(field(record, 'proctors')),
      examiners: parseStaffList(field(record, 'examiners')),
    }
  },

  async resolveOfficerReconciliation(ticketId: string, resolutionDecision: 'CONFIRM_NO_DATA' | 'GRADE_AS_IS', reason: string, recoveryChecked: boolean) {
    await apiClient.post(`/official-exams/tickets/${encodeURIComponent(ticketId)}/resolve-reconciliation`, { resolutionDecision, reason, recoveryChecked })
  },

  async getShiftOverview(shiftId: string, signal?: AbortSignal): Promise<ShiftOverview> {
    const response = await apiClient.get<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/overview`,
      ...(signal ? [{ signal }] : []),
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi hồ sơ tổng hợp ca thi không hợp lệ.',
    )
    const rawSummary = requireRecord(
      field(record, 'summary'),
      'Hồ sơ tổng hợp ca thi thiếu thông tin tóm tắt.',
    )
    const summary: ShiftOverviewSummary = {
      totalTickets: readNumber(rawSummary, 'totalTickets') ?? 0,
      scheduledCount: readNumber(rawSummary, 'scheduledCount') ?? 0,
      inProgressCount: readNumber(rawSummary, 'inProgressCount') ?? 0,
      submittedCount: readNumber(rawSummary, 'submittedCount') ?? 0,
      aiGradedCount: readNumber(rawSummary, 'aiGradedCount') ?? 0,
      auditedCount: readNumber(rawSummary, 'auditedCount') ?? 0,
      violationLockedCount: readNumber(rawSummary, 'violationLockedCount') ?? 0,
      finalizedCount: readNumber(rawSummary, 'finalizedCount') ?? 0,
      publishedCount: readNumber(rawSummary, 'publishedCount') ?? 0,
      absentCount: readNumber(rawSummary, 'absentCount') ?? 0,
      suspendedCount: readNumber(rawSummary, 'suspendedCount') ?? 0,
      canReassignStaff: readBoolean(rawSummary, 'canReassignStaff') ?? false,
      canMarkAbsent: readBoolean(rawSummary, 'canMarkAbsent') ?? false,
      canFinalizeGrading: readBoolean(rawSummary, 'canFinalizeGrading') ?? false,
      canPublishGrades: readBoolean(rawSummary, 'canPublishGrades') ?? false,
      noAnswerCount: readNumber(rawSummary, 'noAnswerCount') ?? 0,
      pending05AReconciliationCount:
        readNumber(rawSummary, 'pending05AReconciliationCount') ?? 0,
    }
    const rawStudents = field(record, 'students')
    const students: ShiftOverviewStudent[] = Array.isArray(rawStudents)
      ? rawStudents
          .filter(isRecord)
          .map((item) => ({
            ticketId: requiredString(item, 'ticketId', 'Danh sách sinh viên ca thi thiếu mã vé.'),
            studentId: readString(item, 'studentId') ?? '',
            studentCode: readString(item, 'studentCode') ?? '',
            fullName: readString(item, 'fullName') ?? '',
            seatNumber: readNumber(item, 'seatNumber') ?? 0,
            status: normalizeStatus(field(item, 'status')),
            isLocked: readBoolean(item, 'isLocked') ?? false,
            reconciliation: (() => {
              const data = field(item, 'reconciliation')
              if (!isRecord(data)) return undefined
              const delivery = readString(data, 'deliveryStatus')
              const decision = readString(data, 'decision')
              const times = field(data, 'reportedAt')
              return {
                deliveryStatus: delivery === 'PENDING' || delivery === 'APPROVED' ? delivery : null,
                deliveryIncidentId: readNullableString(data, 'deliveryIncidentId'),
                decision: decision === 'GRADE_AS_IS' || decision === 'CONFIRM_NO_DATA' ? decision : null,
                received: readNullableNumber(data, 'received'),
                missing: readNullableNumber(data, 'missing'),
                cause: readString(data, 'cause') ?? 'Chưa xác định nguyên nhân',
                verification: readNullableString(data, 'verification'),
                reportedAt: Array.isArray(times) ? times.filter((v): v is string => typeof v === 'string') : [],
              } satisfies ShiftOverviewStudent['reconciliation']
            })(),
            isViolationLocked: readBoolean(item, 'isViolationLocked') ?? false,
            isSuspended: readBoolean(item, 'isSuspended') ?? false,
            isAbsent: readBoolean(item, 'isAbsent') ?? false,
            examSetCode: readNullableString(item, 'examSetCode'),
            deviceId: readNullableString(item, 'deviceId'),
            deviceUnlockCount: readNumber(item, 'deviceUnlockCount') ?? 0,
            violationCount: readNumber(item, 'violationCount') ?? 0,
            aiScore: readNullableNumber(item, 'aiScore'),
            finalScore: readNullableNumber(item, 'finalScore'),
            auditedByName: readNullableString(item, 'auditedByName'),
            overrideReason: readNullableString(item, 'overrideReason'),
            submittedAt: readNullableString(item, 'submittedAt'),
            gradesPublishedAt: readNullableString(item, 'gradesPublishedAt'),
            hasCheckInPhoto: readBoolean(item, 'hasCheckInPhoto') ?? undefined,
            checkInPhotoCapturedAtUtc: readNullableString(
              item,
              'checkInPhotoCapturedAtUtc',
              'checkInPhotoCapturedAt',
            ),
            hasNoAnswers: readBoolean(item, 'hasNoAnswers') ?? false,
            answeredSubmissionCount: readNumber(item, 'answeredSubmissionCount') ?? 0,
            hasPending05AReconciliation:
              readBoolean(item, 'hasPending05AReconciliation') ?? false,
          }))
      : []
    const rawAuditLogs = field(record, 'recentAuditLogs')
    const recentAuditLogs: ShiftAuditLogItem[] = Array.isArray(rawAuditLogs)
      ? rawAuditLogs
          .filter(isRecord)
          .map((item) => ({
            id: readString(item, 'id') ?? '',
            action: readString(item, 'action') ?? '',
            actorName: readString(item, 'actorName') ?? '',
            detail: readNullableString(item, 'detail') ?? readNullableString(item, 'newValues'),
            createdAt: readString(item, 'createdAt') ?? '',
          }))
      : []

    return {
      shiftId: requiredString(record, 'shiftId', 'Hồ sơ ca thi thiếu mã ca.'),
      sessionId: readString(record, 'sessionId') ?? '',
      semesterId: readNullableString(record, 'semesterId'),
      semesterCode: readNullableString(record, 'semesterCode'),
      semesterName: readNullableString(record, 'semesterName'),
      courseId: readString(record, 'courseId') ?? '',
      courseCode: readNullableString(record, 'courseCode'),
      courseName: readNullableString(record, 'courseName'),
      examAttemptType: normalizeAttemptType(field(record, 'examAttemptType')),
      shiftName: readString(record, 'shiftName') ?? '',
      roomLab: readString(record, 'roomLab') ?? '',
      maxSeats: readNumber(record, 'maxSeats') ?? 24,
      startTime: requiredDateString(record, 'startTime', 'Hồ sơ ca thi thiếu thời gian bắt đầu.'),
      endTime: requiredDateString(record, 'endTime', 'Hồ sơ ca thi thiếu thời gian kết thúc.'),
      status: readString(record, 'status') ?? 'scheduled',
      isExamPublished: readBoolean(record, 'isExamPublished') ?? false,
      publishedAt: readNullableString(record, 'publishedAt'),
      isGradesPublished: readBoolean(record, 'isGradesPublished') ?? false,
      gradingFinalizedAt: readNullableString(record, 'gradingFinalizedAt'),
      gradesPublishedAt: readNullableString(record, 'gradesPublishedAt'),
      certificateHash: readNullableString(record, 'certificateHash'),
      proctorUserId: readNullableString(record, 'proctorUserId'),
      proctorName: readNullableString(record, 'proctorName'),
      proctorEmail: readNullableString(record, 'proctorEmail'),
      examinerUserId: readNullableString(record, 'examinerUserId'),
      examinerName: readNullableString(record, 'examinerName'),
      examinerEmail: readNullableString(record, 'examinerEmail'),
      examinerTeachingOverlapCount: readNumber(record, 'examinerTeachingOverlapCount') ?? 0,
      pendingHours: readNullableNumber(record, 'pendingHours'),
      isOverdueSla: readBoolean(record, 'isOverdueSla') ?? false,
      examOfficerName: readNullableString(record, 'examOfficerName'),
      summary,
      students,
      recentAuditLogs,
    }
  },

  async reassignShiftStaff(
    shiftId: string,
    payload: ReassignExamShiftStaffRequest,
  ): Promise<ReassignExamShiftStaffResponse> {
    const response = await apiClient.put<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/staff`,
      {
        proctorUserId: payload.proctorUserId,
        examinerUserId: payload.examinerUserId,
        reason: payload.reason?.trim() ? payload.reason.trim() : null,
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi điều chỉnh nhân sự ca thi không hợp lệ.',
    )
    return {
      shiftId: requiredString(record, 'shiftId', 'Phản hồi điều chỉnh nhân sự thiếu mã ca thi.'),
      proctorUserId: readString(record, 'proctorUserId') ?? payload.proctorUserId,
      proctorName: readString(record, 'proctorName') ?? '',
      examinerUserId: readString(record, 'examinerUserId') ?? payload.examinerUserId,
      examinerName: readString(record, 'examinerName') ?? '',
      updatedAt: readString(record, 'updatedAt') ?? new Date().toISOString(),
    }
  },

  async unsuspendTicket(
    ticketId: string,
    payload: UnsuspendExamTicketRequest,
  ): Promise<UnsuspendExamTicketResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/unsuspend`,
      {
        reason: payload.reason.trim(),
        ...(payload.reopenForExam !== undefined ? { reopenForExam: payload.reopenForExam } : {}),
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi gỡ đình chỉ vé thi không hợp lệ.',
    )
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi gỡ đình chỉ thiếu mã vé thi.'),
      shiftId: readString(record, 'shiftId') ?? '',
      studentCode: readString(record, 'studentCode') ?? '',
      fullName: readString(record, 'fullName') ?? '',
      seatNumber: readNumber(record, 'seatNumber') ?? 0,
      previousStatus: readString(record, 'previousStatus') ?? 'LOCKED',
      newStatus: readString(record, 'newStatus') ?? 'SUBMITTED',
      reopenedForExam: readBoolean(record, 'reopenedForExam') ?? Boolean(payload.reopenForExam),
      requeuedGradingJobs: readNumber(record, 'requeuedGradingJobs') ?? 0,
      updatedAt: readString(record, 'updatedAt') ?? new Date().toISOString(),
      message: readString(record, 'message') ?? 'Đã gỡ đình chỉ vé thi.',
    }
  },

  async markAbsentTickets(
    shiftId: string,
    reason?: string | null,
  ): Promise<MarkAbsentTicketsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/mark-absent`,
      {
        reason: reason?.trim() ? reason.trim() : null,
      },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi chốt vắng thi không hợp lệ.',
    )
    const rawCodes = field(record, 'markedStudentCodes')
    return {
      shiftId: requiredString(record, 'shiftId', 'Phản hồi chốt vắng thi thiếu mã ca thi.'),
      markedCount: readNumber(record, 'markedCount') ?? 0,
      markedStudentCodes: Array.isArray(rawCodes)
        ? rawCodes.filter((code): code is string => typeof code === 'string')
        : [],
      updatedAt: readString(record, 'updatedAt') ?? new Date().toISOString(),
      message: readString(record, 'message') ?? 'Đã chốt vắng thi (0đ) cho thí sinh.',
    }
  },

  async finalizeShiftGrading(shiftId: string): Promise<FinalizeShiftGradingResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/shifts/${encodeURIComponent(shiftId)}/finalize-grading`,
      {},
      { timeout: 90_000 },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi chốt điểm toàn ca không hợp lệ.',
    )
    return {
      shiftId: requiredString(record, 'shiftId', 'Phản hồi chốt điểm toàn ca thiếu mã ca thi.'),
      finalizedCount: readNumber(record, 'finalizedCount') ?? 0,
      alreadyFinalizedCount: readNumber(record, 'alreadyFinalizedCount') ?? 0,
      totalTickets: readNumber(record, 'totalTickets') ?? 0,
      finalizedAt: readString(record, 'finalizedAt') ?? new Date().toISOString(),
      message:
        readString(record, 'message') ??
        'Đã chốt điểm toàn ca — Phòng Khảo thí có thể công bố điểm.',
    }
  },

  async uploadCheckInPhoto(
    ticketId: string,
    photoBlob: Blob,
    headers?: KioskRequestHeaders,
  ): Promise<TicketCheckInPhotoResponse> {
    const formData = new FormData()
    const fileExtension = photoBlob.type.toLowerCase().includes('webp') ? 'webp' : 'jpg'
    formData.append('photo', photoBlob, `check-in.${fileExtension}`)
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in-photo`,
      formData,
      {
        headers: buildOfficialKioskHeaders(ticketId, headers),
        timeout: 30_000,
      },
    )
    return normalizeCheckInPhotoResponse(response.data)
  },

  async getCheckInPhotoUrl(
    ticketId: string,
    signal?: AbortSignal,
  ): Promise<CheckInPhotoUrlResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in-photo-url`,
      ...(signal ? [{ signal }] : []),
    )
    return normalizeCheckInPhotoUrlResponse(response.data)
  },
}

export type OfficialExamService = typeof officialExamService
