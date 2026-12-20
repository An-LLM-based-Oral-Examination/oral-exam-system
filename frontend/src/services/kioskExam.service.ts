import apiClient from './api.client'
import {
  asArray,
  field,
  readBoolean,
  readNullableNumber,
  readNullableString,
  readNumber,
  readString,
  requiredString,
  requireRecord,
  unwrapPayload,
} from './mf04.response'
import {
  normalizeAntiCheatLog,
  normalizeAudioSeal,
  normalizeAuditEvidence,
  normalizeAuthorization,
  normalizeCheckInPhotoResponse,
  normalizeCheckInPhotoUrlResponse,
  normalizeLock,
  normalizeOverride,
  normalizeSubmissionStatus,
  normalizeSubmit,
  normalizeSubmittedQuestionItemIds,
  normalizeTicket,
  normalizeWorkstationTicket,
  officialExamService,
} from './officialExam.service'
import type {
  AudioSealResponse,
  AudioUploadAuthorization,
  CheckInPhotoPolicy,
  DirectCheckInVerificationResponse,
  DirectCheckInVerificationStatus,
  OfficialExamAnswerSubmissionRequest,
  OfficialExamSubmissionStatusResponse,
  SealOfficialExamAudioRequest,
  SubmitOfficialExamResponse,
} from '@/types/officialExam.types'
import type {
  AuditEvidenceItem,
  AuthorizeQuestionAudioUploadRequest,
  CheckInPhotoUrlResponse,
  CompleteTicketSectionRequest,
  CompleteTicketSectionResponse,
  CompleteTicketSlotRequest,
  CompleteTicketSlotResponse,
  ConsumeSlotAudioPlayRequest,
  ConsumeSlotAudioPlayResponse,
  KioskCheckInRequest,
  KioskCheckInResponse,
  KioskExamSectionDto,
  KioskHeartbeatRequest,
  KioskHeartbeatResponse,
  KioskMediaPreCacheItemDto,
  KioskRequestHeaders,
  KioskSectionStateDto,
  KioskSlotStateDto,
  KioskTicketState,
  KioskWorkstationTicket,
  LockExamTicketResponse,
  LogAntiCheatEventRequest,
  LogAntiCheatEventResponse,
  NextOfficialFollowUpResponse,
  OverrideExamScoreRequest,
  OverrideExamScoreResponse,
  RefreshKioskMediaUrlsResponse,
  SaveWritingDraftRequest,
  SaveWritingDraftResponse,
  SectionCompletionReason,
  SlotCompletionReason,
  StartOfficialExamResponse,
  SubmitOfficialQuestionAnswerRequest,
  SubmitOfficialQuestionAnswerResponse,
  TicketCheckInPhotoResponse,
  TicketSectionStatus,
  TicketSlotStatus,
  WorkstationFollowUpItem,
} from '@/types/kiosk.types'

const DEFAULT_MAX_VIOLATIONS = 3
const DEFAULT_LOCK_THRESHOLD = 4

function buildKioskHeaders(headers?: KioskRequestHeaders): Record<string, string> | undefined {
  if (!headers) return undefined
  const result: Record<string, string> = {}
  if (headers.deviceId?.trim()) result['X-Device-Id'] = headers.deviceId.trim()
  if (headers.kioskSessionToken?.trim()) {
    result['X-Kiosk-Session-Token'] = headers.kioskSessionToken.trim()
  }
  if (headers.kioskVersion?.trim()) result['X-Kiosk-Version'] = headers.kioskVersion.trim()
  return Object.keys(result).length > 0 ? result : undefined
}

function generateClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `evt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function normalizeFollowUpItem(value: unknown): WorkstationFollowUpItem {
  const record = requireRecord(value, 'Dữ liệu câu hỏi phụ Kiosk không hợp lệ.')
  return {
    submissionId: requiredString(record, 'submissionId', 'Câu hỏi phụ thiếu mã bài nộp.', 'id'),
    parentSubmissionId: readNullableString(record, 'parentSubmissionId'),
    examQuestionId: requiredString(
      record,
      'examQuestionId',
      'Câu hỏi phụ thiếu mã câu hỏi.',
      'questionId',
    ),
    questionItemId: readNullableString(record, 'questionItemId'),
    followUpIndex: readNumber(record, 'followUpIndex') ?? 0,
    followUpPrompt: readNullableString(record, 'followUpPrompt'),
    generatedFollowUpPrompt: readNullableString(record, 'generatedFollowUpPrompt'),
    transcriptWhisper: readNullableString(record, 'transcriptWhisper', 'transcript'),
    audioObjectKey: readNullableString(record, 'audioObjectKey'),
    audioR2Url: readNullableString(record, 'audioR2Url', 'audioUrl'),
    audioHashSha256: readNullableString(record, 'audioHashSha256', 'audioHash'),
    aiScore: readNullableNumber(record, 'aiScore'),
    finalScore: readNullableNumber(record, 'finalScore'),
  }
}

function normalizeFollowUpList(value: unknown): WorkstationFollowUpItem[] {
  return Array.isArray(value) ? value.map(normalizeFollowUpItem) : []
}

function normalizeSectionStatus(value: unknown): TicketSectionStatus {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'IN_PROGRESS':
      return 'IN_PROGRESS'
    case 'COMPLETED':
      return 'COMPLETED'
    case 'TIMED_OUT':
      return 'TIMED_OUT'
    default:
      return 'NOT_STARTED'
  }
}

function normalizeSectionCompletionReason(value: unknown): SectionCompletionReason | null {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'MANUAL_NEXT':
      return 'MANUAL_NEXT'
    case 'SECTION_TIMEOUT':
      return 'SECTION_TIMEOUT'
    case 'EXAM_SUBMITTED':
      return 'EXAM_SUBMITTED'
    case 'TICKET_LOCKED':
      return 'TICKET_LOCKED'
    default:
      return null
  }
}

function normalizeSlotStatus(value: unknown): TicketSlotStatus {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'IN_PROGRESS':
      return 'IN_PROGRESS'
    case 'COMPLETED':
      return 'COMPLETED'
    case 'TIMED_OUT':
      return 'TIMED_OUT'
    default:
      return 'NOT_STARTED'
  }
}

function normalizeSlotCompletionReason(value: unknown): SlotCompletionReason | null {
  switch (typeof value === 'string' ? value.trim().toUpperCase() : '') {
    case 'MANUAL_NEXT':
      return 'MANUAL_NEXT'
    case 'SLOT_TIMEOUT':
      return 'SLOT_TIMEOUT'
    case 'SECTION_TIMEOUT':
      return 'SECTION_TIMEOUT'
    case 'EXAM_SUBMITTED':
      return 'EXAM_SUBMITTED'
    case 'TICKET_LOCKED':
      return 'TICKET_LOCKED'
    default:
      return null
  }
}

function normalizeKioskExamSection(value: unknown): KioskExamSectionDto {
  const record = requireRecord(value, 'Thông tin Phần thi Kiosk không hợp lệ.')
  const rawQuestionIds = field(record, 'questionIds')
  const rawSlotIds = field(record, 'slotIds')
  const hasStrictSlotTimers = readBoolean(record, 'hasStrictSlotTimers') ?? false
  const allowSlotCarryOver = hasStrictSlotTimers
    ? (readBoolean(record, 'allowSlotCarryOver') ?? false)
    : false
  return {
    sectionId: requiredString(record, 'sectionId', 'Phần thi Kiosk thiếu mã phần.', 'id'),
    orderIndex: readNumber(record, 'orderIndex') ?? 1,
    title: readString(record, 'title') ?? 'Phần thi',
    description: readNullableString(record, 'description'),
    durationMinutes: readNumber(record, 'durationMinutes') ?? 0,
    questionIds: Array.isArray(rawQuestionIds)
      ? rawQuestionIds.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [],
    hasStrictSlotTimers,
    allowSlotCarryOver,
    slotIds: Array.isArray(rawSlotIds)
      ? rawSlotIds.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [],
  }
}

function normalizeKioskSlotState(value: unknown): KioskSlotStateDto {
  const record = requireRecord(value, 'Trạng thái vị trí câu hỏi Kiosk không hợp lệ.')
  const audioPlayCount = Math.max(0, readNumber(record, 'audioPlayCount') ?? 0)
  const maxAudioPlays = readNullableNumber(record, 'maxAudioPlays')
  const explicitRemainingAudioPlays = readNullableNumber(record, 'remainingAudioPlays')
  const remainingAudioPlays =
    explicitRemainingAudioPlays !== null
      ? Math.max(0, explicitRemainingAudioPlays)
      : maxAudioPlays !== null
        ? Math.max(0, maxAudioPlays - audioPlayCount)
        : null
  return {
    slotStateId: readString(record, 'slotStateId', 'id') ?? '',
    sectionStateId: readString(record, 'sectionStateId') ?? '',
    slotId: requiredString(record, 'slotId', 'Trạng thái vị trí thiếu mã vị trí.'),
    sectionId: readString(record, 'sectionId') ?? '',
    slotOrderInSection: readNumber(record, 'slotOrderInSection', 'orderIndex') ?? 1,
    status: normalizeSlotStatus(field(record, 'status')),
    allocatedSeconds: readNullableNumber(record, 'allocatedSeconds'),
    carryOverSeconds: Math.max(0, readNumber(record, 'carryOverSeconds') ?? 0),
    startedAt: readNullableString(record, 'startedAt'),
    deadlineUtc: readNullableString(record, 'deadlineUtc'),
    completedAt: readNullableString(record, 'completedAt'),
    completionReason: normalizeSlotCompletionReason(field(record, 'completionReason')),
    unusedSecondsCarriedOut: Math.max(0, readNumber(record, 'unusedSecondsCarriedOut') ?? 0),
    remainingSeconds: Math.max(0, readNumber(record, 'remainingSeconds') ?? 0),
    audioPlayCount,
    maxAudioPlays,
    remainingAudioPlays,
    lastAudioPlayedAt: readNullableString(record, 'lastAudioPlayedAt'),
  }
}

function buildSectionOrderMap(
  sections?: readonly KioskExamSectionDto[],
  sectionStates?: readonly KioskSectionStateDto[],
): Map<string, number> {
  const orderMap = new Map<string, number>()
  if (sections) {
    for (const sec of sections) {
      if (sec.sectionId && !orderMap.has(sec.sectionId)) {
        orderMap.set(sec.sectionId, sec.orderIndex)
      }
    }
  }
  if (sectionStates) {
    for (const state of sectionStates) {
      if (state.sectionId && !orderMap.has(state.sectionId)) {
        orderMap.set(state.sectionId, state.sectionOrderIndex)
      }
    }
  }
  return orderMap
}

function normalizeKioskSlotStateList(
  value: unknown,
  sectionOrderById?: ReadonlyMap<string, number>,
): KioskSlotStateDto[] | undefined {
  if (!Array.isArray(value)) return undefined
  const normalized = value.map(normalizeKioskSlotState)
  const firstSeenSectionRank = new Map<string, number>()
  for (const slot of normalized) {
    if (!firstSeenSectionRank.has(slot.sectionId)) {
      firstSeenSectionRank.set(slot.sectionId, firstSeenSectionRank.size)
    }
  }
  return normalized.sort((left, right) => {
    if (left.sectionId !== right.sectionId) {
      const leftExplicit = sectionOrderById?.get(left.sectionId)
      const rightExplicit = sectionOrderById?.get(right.sectionId)
      if (
        leftExplicit !== undefined &&
        rightExplicit !== undefined &&
        leftExplicit !== rightExplicit
      ) {
        return leftExplicit - rightExplicit
      }
      if (leftExplicit !== undefined && rightExplicit === undefined) return -1
      if (leftExplicit === undefined && rightExplicit !== undefined) return 1
      return (
        (firstSeenSectionRank.get(left.sectionId) ?? 0) -
        (firstSeenSectionRank.get(right.sectionId) ?? 0)
      )
    }
    return left.slotOrderInSection - right.slotOrderInSection
  })
}

function normalizeMediaPreCacheKind(value: unknown): KioskMediaPreCacheItemDto['mediaKind'] {
  return typeof value === 'string' && value.trim().toUpperCase() === 'ITEM_TTS_AUDIO'
    ? 'ITEM_TTS_AUDIO'
    : 'STIMULUS_AUDIO'
}

function normalizeKioskMediaPreCacheItem(value: unknown): KioskMediaPreCacheItemDto {
  const record = requireRecord(value, 'Thông tin tệp media tải trước Kiosk không hợp lệ.')
  return {
    questionId: requiredString(record, 'questionId', 'Media tải trước thiếu mã câu hỏi.'),
    questionItemId: readNullableString(record, 'questionItemId'),
    mediaKind: normalizeMediaPreCacheKind(field(record, 'mediaKind')),
    objectKey: requiredString(record, 'objectKey', 'Media tải trước thiếu khóa tệp R2.'),
    downloadUrl: requiredString(record, 'downloadUrl', 'Media tải trước thiếu đường dẫn tải.'),
    expiresAt: readString(record, 'expiresAt') ?? '',
  }
}

function normalizeKioskMediaPreCacheList(value: unknown): KioskMediaPreCacheItemDto[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map(normalizeKioskMediaPreCacheItem)
}

function normalizeKioskSectionState(value: unknown): KioskSectionStateDto {
  const record = requireRecord(value, 'Trạng thái Phần thi Kiosk không hợp lệ.')
  return {
    sectionStateId: readString(record, 'sectionStateId', 'id') ?? '',
    sectionId: requiredString(record, 'sectionId', 'Trạng thái phần thi thiếu mã phần.'),
    sectionOrderIndex: readNumber(record, 'sectionOrderIndex', 'orderIndex') ?? 1,
    status: normalizeSectionStatus(field(record, 'status')),
    allocatedSeconds: readNumber(record, 'allocatedSeconds') ?? 0,
    carryOverSeconds: readNumber(record, 'carryOverSeconds') ?? 0,
    startedAt: readNullableString(record, 'startedAt'),
    deadlineUtc: readNullableString(record, 'deadlineUtc'),
    completedAt: readNullableString(record, 'completedAt'),
    completionReason: normalizeSectionCompletionReason(field(record, 'completionReason')),
    unusedSecondsCarriedOut: readNumber(record, 'unusedSecondsCarriedOut') ?? 0,
    remainingSeconds: Math.max(0, readNumber(record, 'remainingSeconds') ?? 0),
  }
}

function normalizeKioskExamSectionList(value: unknown): KioskExamSectionDto[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map(normalizeKioskExamSection).sort((a, b) => a.orderIndex - b.orderIndex)
}

function normalizeKioskSectionStateList(value: unknown): KioskSectionStateDto[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value
    .map(normalizeKioskSectionState)
    .sort((a, b) => a.sectionOrderIndex - b.sectionOrderIndex)
}

function computeRemainingStrikes(
  record: Record<string, unknown>,
  violationCount: number,
  lockThreshold: number,
): number {
  const explicit = readNumber(record, 'remainingStrikes')
  if (explicit !== null) return Math.max(0, explicit)
  return Math.max(0, lockThreshold - violationCount)
}

function normalizeKioskWorkstationTicket(payload: unknown): KioskWorkstationTicket {
  const base = normalizeWorkstationTicket(payload)
  const record = requireRecord(unwrapPayload(payload), 'Vé thi Kiosk không hợp lệ.')
  const violationCount = readNumber(record, 'violationCount') ?? 0
  const maxViolations = readNumber(record, 'maxViolations') ?? DEFAULT_MAX_VIOLATIONS
  const lockThreshold =
    readNumber(record, 'lockThreshold') ?? Math.max(maxViolations + 1, DEFAULT_LOCK_THRESHOLD)
  const isKioskLocked =
    readBoolean(record, 'isKioskLocked', 'isLocked') ??
    (base.status.toUpperCase() === 'LOCKED' || violationCount >= lockThreshold)
  const rawAttemptType = readString(record, 'examAttemptType')
  const sections = normalizeKioskExamSectionList(field(record, 'sections'))
  const sectionStates = normalizeKioskSectionStateList(field(record, 'sectionStates'))
  const sectionOrderById = buildSectionOrderMap(sections, sectionStates)
  return {
    ...base,
    examAttemptType: rawAttemptType?.toUpperCase() === 'RE' ? 'RE' : 'FE',
    isExamPublished:
      readBoolean(record, 'isExamPublished') ??
      (base.questions.length > 0 || base.shiftStatus.toLowerCase() === 'in_progress'),
    isKioskLocked,
    isSuspended: readBoolean(record, 'isSuspended') ?? false,
    deviceId: readNullableString(record, 'deviceId'),
    deviceLockedAt: readNullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: readNumber(record, 'deviceUnlockCount') ?? 0,
    violationCount,
    maxViolations,
    lockThreshold,
    remainingStrikes: computeRemainingStrikes(record, violationCount, lockThreshold),
    serverNowUtc: readString(record, 'serverNowUtc') ?? new Date().toISOString(),
    followUps: normalizeFollowUpList(field(record, 'followUps')),
    sessionSetId: readNullableString(record, 'sessionSetId'),
    examStartedAt: readNullableString(record, 'examStartedAt'),
    examDeadlineUtc: readNullableString(record, 'examDeadlineUtc'),
    remainingExamSeconds: readNullableNumber(record, 'remainingExamSeconds'),
    remainingShiftSeconds: readNullableNumber(record, 'remainingShiftSeconds'),
    activeSectionId: readNullableString(record, 'activeSectionId'),
    sections,
    sectionStates,
    activeSlotId: readNullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: readNullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: readNullableNumber(
      record,
      'activeSlotRemainingSeconds',
      'remainingSlotSeconds',
    ),
    slotStates: normalizeKioskSlotStateList(field(record, 'slotStates'), sectionOrderById),
    mediaPreCache: normalizeKioskMediaPreCacheList(field(record, 'mediaPreCache')),
    submittedQuestionItemIds:
      normalizeSubmittedQuestionItemIds(field(record, 'submittedQuestionItemIds')) ??
      base.submittedQuestionItemIds,
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? base.hasCheckInPhoto,
    checkInPhotoCapturedAtUtc:
      readNullableString(record, 'checkInPhotoCapturedAtUtc', 'checkInPhotoCapturedAt') ??
      base.checkInPhotoCapturedAtUtc,
    requireCheckInPhoto: readBoolean(record, 'requireCheckInPhoto') ?? base.requireCheckInPhoto,
    checkInPhotoPolicy:
      (readNullableString(record, 'checkInPhotoPolicy') as CheckInPhotoPolicy | null) ??
      base.checkInPhotoPolicy,
    directCheckInVerificationStatus:
      (readNullableString(
        record,
        'directCheckInVerificationStatus',
      ) as DirectCheckInVerificationStatus | null) ?? base.directCheckInVerificationStatus,
    directCheckInVerificationRequestedAtUtc:
      readNullableString(record, 'directCheckInVerificationRequestedAtUtc') ??
      base.directCheckInVerificationRequestedAtUtc,
    directCheckInVerificationConfirmedAtUtc:
      readNullableString(record, 'directCheckInVerificationConfirmedAtUtc') ??
      base.directCheckInVerificationConfirmedAtUtc,
  }
}

function normalizeKioskTicketState(payload: unknown): KioskTicketState {
  const record = requireRecord(unwrapPayload(payload), 'Trạng thái vé thi Kiosk không hợp lệ.')
  const status = readString(record, 'status', 'ticketStatus') ?? 'SCHEDULED'
  const violationCount = readNumber(record, 'violationCount') ?? 0
  const maxViolations = readNumber(record, 'maxViolations') ?? DEFAULT_MAX_VIOLATIONS
  const lockThreshold =
    readNumber(record, 'lockThreshold') ?? Math.max(maxViolations + 1, DEFAULT_LOCK_THRESHOLD)
  const sectionStates = normalizeKioskSectionStateList(field(record, 'sectionStates'))
  const sectionOrderById = buildSectionOrderMap(undefined, sectionStates)
  return {
    ticketId: requiredString(record, 'ticketId', 'Trạng thái vé thiếu mã vé.', 'id'),
    shiftId: requiredString(record, 'shiftId', 'Trạng thái vé thiếu mã ca thi.'),
    status,
    isExamPublished: readBoolean(record, 'isExamPublished') ?? undefined,
    isKioskLocked:
      readBoolean(record, 'isKioskLocked', 'isLocked') ??
      (status.toUpperCase() === 'LOCKED' || violationCount >= lockThreshold),
    isSuspended: readBoolean(record, 'isSuspended') ?? false,
    examStartedAt: readNullableString(record, 'examStartedAt'),
    violationCount,
    maxViolations,
    lockThreshold,
    remainingStrikes: computeRemainingStrikes(record, violationCount, lockThreshold),
    serverNowUtc: readString(record, 'serverNowUtc', 'serverUtcNow') ?? new Date().toISOString(),
    deviceId: readNullableString(record, 'deviceId'),
    deviceLockedAt: readNullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: readNumber(record, 'deviceUnlockCount') ?? 0,
    followUps: normalizeFollowUpList(field(record, 'followUps')),
    examDeadlineUtc: readNullableString(record, 'examDeadlineUtc'),
    remainingExamSeconds: readNullableNumber(record, 'remainingExamSeconds'),
    activeSectionId: readNullableString(record, 'activeSectionId'),
    activeSectionDeadlineUtc: readNullableString(record, 'activeSectionDeadlineUtc'),
    activeSectionRemainingSeconds: readNullableNumber(
      record,
      'activeSectionRemainingSeconds',
      'remainingSectionSeconds',
    ),
    sectionStates,
    activeSlotId: readNullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: readNullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: readNullableNumber(
      record,
      'activeSlotRemainingSeconds',
      'remainingSlotSeconds',
    ),
    slotStates: normalizeKioskSlotStateList(field(record, 'slotStates'), sectionOrderById),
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
  }
}

function normalizeKioskCheckIn(payload: unknown): KioskCheckInResponse {
  const unwrapped = unwrapPayload(payload)
  const record = requireRecord(unwrapped, 'Phản hồi check-in Kiosk không hợp lệ.')
  const base = normalizeTicket(record)
  const sectionStates = normalizeKioskSectionStateList(field(record, 'sectionStates'))
  const sectionOrderById = buildSectionOrderMap(undefined, sectionStates)
  return {
    ...base,
    deviceId: readNullableString(record, 'deviceId'),
    deviceLockedAt: readNullableString(record, 'deviceLockedAt'),
    deviceUnlockCount: readNumber(record, 'deviceUnlockCount') ?? 0,
    activeSessionToken: readNullableString(
      record,
      'activeSessionToken',
      'sessionToken',
      'kioskSessionToken',
    ),
    activeSectionId: readNullableString(record, 'activeSectionId'),
    sectionStates,
    activeSlotId: readNullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: readNullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: readNullableNumber(
      record,
      'activeSlotRemainingSeconds',
      'remainingSlotSeconds',
    ),
    slotStates: normalizeKioskSlotStateList(field(record, 'slotStates'), sectionOrderById),
    mediaPreCache: normalizeKioskMediaPreCacheList(field(record, 'mediaPreCache')),
    autoSubmittedOnTimeout: readBoolean(record, 'autoSubmittedOnTimeout') ?? false,
    hasCheckInPhoto: readBoolean(record, 'hasCheckInPhoto') ?? base.hasCheckInPhoto,
    checkInPhotoCapturedAtUtc:
      readNullableString(record, 'checkInPhotoCapturedAtUtc', 'checkInPhotoCapturedAt') ??
      base.checkInPhotoCapturedAtUtc,
  }
}

function normalizeKioskHeartbeatResponse(payload: unknown): KioskHeartbeatResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi heartbeat Kiosk không hợp lệ.')
  const status = readString(record, 'ticketStatus', 'status') ?? 'IN_PROGRESS'
  const normalizedStatus = status.toUpperCase()
  const isSuspended = readBoolean(record, 'isSuspended') ?? false
  const isLocked =
    readBoolean(record, 'isLocked', 'isKioskLocked') ??
    (normalizedStatus === 'LOCKED' || isSuspended)
  const deviceUnlockRequired = readBoolean(record, 'deviceUnlockRequired') ?? false
  const shouldTerminateExam =
    readBoolean(record, 'shouldTerminateExam') ??
    (isLocked ||
      isSuspended ||
      normalizedStatus === 'LOCKED' ||
      normalizedStatus === 'SUBMITTED' ||
      normalizedStatus === 'PUBLISHED')
  const sectionStates = normalizeKioskSectionStateList(field(record, 'sectionStates'))
  const sectionOrderById = buildSectionOrderMap(undefined, sectionStates)
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi heartbeat thiếu mã vé.', 'id'),
    shiftId: readString(record, 'shiftId') ?? undefined,
    status,
    shiftStatus: readNullableString(record, 'shiftStatus'),
    isLocked,
    isSuspended,
    deviceUnlockRequired,
    shouldTerminateExam,
    notice: readNullableString(record, 'notice'),
    remainingShiftSeconds: readNullableNumber(record, 'remainingShiftSeconds'),
    serverNowUtc: readString(record, 'serverNowUtc', 'serverUtcNow') ?? new Date().toISOString(),
    examDeadlineUtc: readNullableString(record, 'examDeadlineUtc'),
    remainingExamSeconds: readNullableNumber(record, 'remainingExamSeconds'),
    activeSectionId: readNullableString(record, 'activeSectionId'),
    activeSectionDeadlineUtc: readNullableString(record, 'activeSectionDeadlineUtc'),
    activeSectionRemainingSeconds: readNullableNumber(
      record,
      'activeSectionRemainingSeconds',
      'remainingSectionSeconds',
    ),
    sectionStates,
    activeSlotId: readNullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: readNullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: readNullableNumber(
      record,
      'activeSlotRemainingSeconds',
      'remainingSlotSeconds',
    ),
    slotStates: normalizeKioskSlotStateList(field(record, 'slotStates'), sectionOrderById),
  }
}

function normalizeCompleteSectionResponse(payload: unknown): CompleteTicketSectionResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi hoàn thành Phần thi không hợp lệ.')
  const rawNext = field(record, 'nextSection')
  const sectionStates = normalizeKioskSectionStateList(field(record, 'sectionStates')) ?? []
  const sectionOrderById = buildSectionOrderMap(undefined, sectionStates)
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi hoàn thành Phần thiếu mã vé.'),
    completedSection: normalizeKioskSectionState(field(record, 'completedSection')),
    nextSection: rawNext ? normalizeKioskSectionState(rawNext) : null,
    unusedSecondsCarriedOver: Math.max(0, readNumber(record, 'unusedSecondsCarriedOver') ?? 0),
    activeSectionId: readNullableString(record, 'activeSectionId'),
    allSectionsFinished: readBoolean(record, 'allSectionsFinished') ?? false,
    serverUtcNow: readString(record, 'serverUtcNow', 'serverNowUtc') ?? new Date().toISOString(),
    sectionStates,
    activeSlotId: readNullableString(record, 'activeSlotId'),
    activeSlotDeadlineUtc: readNullableString(record, 'activeSlotDeadlineUtc'),
    activeSlotRemainingSeconds: readNullableNumber(
      record,
      'activeSlotRemainingSeconds',
      'remainingSlotSeconds',
    ),
    slotStates: normalizeKioskSlotStateList(field(record, 'slotStates'), sectionOrderById),
  }
}

function normalizeCompleteSlotResponse(payload: unknown): CompleteTicketSlotResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi hoàn thành vị trí câu hỏi không hợp lệ.')
  const rawNext = field(record, 'nextSlot')
  const sectionStates = normalizeKioskSectionStateList(field(record, 'sectionStates')) ?? []
  const sectionOrderById = buildSectionOrderMap(undefined, sectionStates)
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi hoàn thành vị trí thiếu mã vé.'),
    completedSlot: normalizeKioskSlotState(field(record, 'completedSlot')),
    nextSlot: rawNext ? normalizeKioskSlotState(rawNext) : null,
    unusedSecondsCarriedOver: Math.max(0, readNumber(record, 'unusedSecondsCarriedOver') ?? 0),
    activeSlotId: readNullableString(record, 'activeSlotId'),
    activeSectionId: readNullableString(record, 'activeSectionId'),
    allSlotsInSectionFinished: readBoolean(record, 'allSlotsInSectionFinished') ?? false,
    serverUtcNow: readString(record, 'serverUtcNow', 'serverNowUtc') ?? new Date().toISOString(),
    sectionStates,
    slotStates: normalizeKioskSlotStateList(field(record, 'slotStates'), sectionOrderById) ?? [],
  }
}

function normalizeConsumeAudioPlayResponse(payload: unknown): ConsumeSlotAudioPlayResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi ghi nhận lượt nghe âm thanh không hợp lệ.')
  const audioPlayCount = Math.max(0, readNumber(record, 'audioPlayCount') ?? 0)
  const maxAudioPlays = readNullableNumber(record, 'maxAudioPlays')
  const explicitRemaining = readNullableNumber(record, 'remainingAudioPlays')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi lượt nghe thiếu mã vé.'),
    slotId: requiredString(record, 'slotId', 'Phản hồi lượt nghe thiếu mã vị trí.'),
    audioPlayCount,
    maxAudioPlays,
    remainingAudioPlays:
      explicitRemaining !== null
        ? Math.max(0, explicitRemaining)
        : maxAudioPlays !== null
          ? Math.max(0, maxAudioPlays - audioPlayCount)
          : null,
    lastAudioPlayedAt: readNullableString(record, 'lastAudioPlayedAt'),
  }
}

function normalizeSaveWritingDraftResponse(payload: unknown): SaveWritingDraftResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi lưu nháp bài viết không hợp lệ.')
  return {
    submissionId: requiredString(record, 'submissionId', 'Phản hồi lưu nháp thiếu mã bài nộp.', 'id'),
    ticketId: requiredString(record, 'ticketId', 'Phản hồi lưu nháp thiếu mã vé.'),
    questionId: requiredString(record, 'questionId', 'Phản hồi lưu nháp thiếu mã câu hỏi.', 'examQuestionId'),
    questionItemId: readNullableString(record, 'questionItemId'),
    draftVersion: Math.max(0, readNumber(record, 'draftVersion') ?? 0),
    wordCount: Math.max(0, readNumber(record, 'wordCount') ?? 0),
    savedAt: readString(record, 'savedAt') ?? new Date().toISOString(),
    idempotentReplay: readBoolean(record, 'idempotentReplay') ?? false,
  }
}

function normalizeRefreshMediaUrlsResponse(payload: unknown): RefreshKioskMediaUrlsResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi làm mới liên kết media Kiosk không hợp lệ.')
  return {
    ticketId: requiredString(record, 'ticketId', 'Phản hồi làm mới media thiếu mã vé.'),
    serverUtcNow: readString(record, 'serverUtcNow', 'serverNowUtc') ?? new Date().toISOString(),
    mediaPreCache: normalizeKioskMediaPreCacheList(field(record, 'mediaPreCache')) ?? [],
  }
}

function normalizeLogAntiCheatResponse(payload: unknown): LogAntiCheatEventResponse {
  const unwrapped = unwrapPayload(payload)
  const record = requireRecord(unwrapped, 'Phản hồi ghi nhận chống gian lận không hợp lệ.')
  const base = normalizeAntiCheatLog(record)
  const maxViolations = readNumber(record, 'maxViolations') ?? DEFAULT_MAX_VIOLATIONS
  const lockThreshold =
    readNumber(record, 'lockThreshold') ?? Math.max(maxViolations + 1, DEFAULT_LOCK_THRESHOLD)
  const isLocked =
    readBoolean(record, 'isLocked', 'isKioskLocked') ?? base.violationCount >= lockThreshold
  return {
    ...base,
    isLocked,
    maxViolations,
    lockThreshold,
    remainingStrikes: computeRemainingStrikes(record, base.violationCount, lockThreshold),
  }
}

function normalizeQuestionAnswerResponse(payload: unknown): SubmitOfficialQuestionAnswerResponse {
  const record = requireRecord(
    unwrapPayload(payload),
    'Phản hồi lưu câu trả lời từng lượt không hợp lệ.',
  )
  const audioObjectKey = readNullableString(record, 'audioObjectKey')
  const questionItemId = readNullableString(record, 'questionItemId')
  const writtenAnswerText = readNullableString(record, 'writtenAnswerText')
  const recordingCount = readNumber(record, 'recordingCount')
  const playbackUrl = readNullableString(record, 'playbackUrl')
  return {
    submissionId: requiredString(record, 'submissionId', 'Thiếu mã bài nộp từng câu.', 'id'),
    ticketId: requiredString(record, 'ticketId', 'Thiếu mã vé thi.'),
    questionId: requiredString(record, 'questionId', 'Thiếu mã câu hỏi.', 'examQuestionId'),
    ...(questionItemId !== null ? { questionItemId } : {}),
    followUpIndex: readNumber(record, 'followUpIndex') ?? 0,
    ...(audioObjectKey !== null ? { audioObjectKey } : {}),
    audioHashSha256: readString(record, 'audioHashSha256') ?? '',
    ...(writtenAnswerText !== null ? { writtenAnswerText } : {}),
    status: readString(record, 'status') ?? 'RECORDED',
    canRequestFollowUp: readBoolean(record, 'canRequestFollowUp') ?? false,
    ...(recordingCount !== null ? { recordingCount } : {}),
    ...(playbackUrl !== null ? { playbackUrl } : {}),
  }
}

function normalizeNextFollowUpResponse(payload: unknown): NextOfficialFollowUpResponse {
  const record = requireRecord(unwrapPayload(payload), 'Phản hồi sinh câu hỏi phụ không hợp lệ.')
  return {
    hasMoreFollowUp: readBoolean(record, 'hasMoreFollowUp') ?? false,
    followUpIndex: readNumber(record, 'followUpIndex') ?? 0,
    maxFollowUpQuestions: readNumber(record, 'maxFollowUpQuestions') ?? 2,
    parentSubmissionId: readString(record, 'parentSubmissionId') ?? '',
    questionId: readString(record, 'questionId', 'examQuestionId') ?? '',
    followUpPrompt: readNullableString(record, 'followUpPrompt'),
  }
}

export const kioskExamService = {
  async getCurrentTicket(
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<KioskWorkstationTicket> {
    const response = await apiClient.get<unknown>('/official-exams/tickets/current', {
      headers: buildKioskHeaders(headers),
      ...(signal ? { signal } : {}),
    })
    return normalizeKioskWorkstationTicket(response.data)
  },

  async getTicketState(
    ticketId: string,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<KioskTicketState> {
    const response = await apiClient.get<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}`,
      {
        headers: buildKioskHeaders(headers),
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeKioskTicketState(response.data)
  },

  async checkInTicket(
    ticketId: string,
    payload: KioskCheckInRequest = {},
    headers?: KioskRequestHeaders,
  ): Promise<KioskCheckInResponse> {
    const mergedHeaders = buildKioskHeaders({
      ...headers,
      deviceId: headers?.deviceId ?? payload.deviceId,
      kioskVersion: headers?.kioskVersion ?? payload.kioskVersion,
    })
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in`,
      payload,
      { headers: mergedHeaders },
    )
    return normalizeKioskCheckIn(response.data)
  },

  async startExam(
    ticketId: string,
    headers?: KioskRequestHeaders,
  ): Promise<StartOfficialExamResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/start`,
      undefined,
      { headers: buildKioskHeaders(headers), timeout: 30_000 },
    )
    const record = requireRecord(unwrapPayload(response.data), 'Phản hồi bắt đầu làm bài không hợp lệ.')
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi bắt đầu thi thiếu mã vé.'),
      examStartedAt:
        readString(record, 'examStartedAt') ?? new Date().toISOString(),
      examDeadlineUtc: readNullableString(record, 'examDeadlineUtc'),
      activeSectionId: readNullableString(record, 'activeSectionId'),
      activeSlotId: readNullableString(record, 'activeSlotId'),
      activeSlotDeadlineUtc: readNullableString(record, 'activeSlotDeadlineUtc'),
      autoSubmittedOnTimeout: readBoolean(record, 'autoSubmittedOnTimeout') ?? false,
    }
  },

  async requestDirectCheckInVerification(
    ticketId: string,
    reason: string,
    headers?: KioskRequestHeaders,
  ): Promise<DirectCheckInVerificationResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/direct-check-in-verification/request`,
      { reason: reason.trim() },
      { headers: buildKioskHeaders(headers), timeout: 30_000 },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi yêu cầu xác minh trực tiếp không hợp lệ.',
    )
    return {
      ticketId: requiredString(record, 'ticketId', 'Phản hồi xác minh thiếu mã vé.'),
      shiftId: requiredString(record, 'shiftId', 'Phản hồi xác minh thiếu mã ca thi.'),
      status: (readNullableString(record, 'status') ??
        'PENDING') as DirectCheckInVerificationStatus,
      reason: readString(record, 'reason') ?? reason.trim(),
      requestedAtUtc:
        readString(record, 'requestedAtUtc') ?? new Date().toISOString(),
      confirmedByUserId: readNullableString(record, 'confirmedByUserId'),
      confirmedAtUtc: readNullableString(record, 'confirmedAtUtc'),
      note: readNullableString(record, 'note'),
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
        headers: buildKioskHeaders(headers),
        timeout: 30_000,
      },
    )
    return normalizeCheckInPhotoResponse(response.data)
  },

  async getCheckInPhotoUrl(
    ticketId: string,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<CheckInPhotoUrlResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/check-in-photo-url`,
      {
        headers: buildKioskHeaders(headers),
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeCheckInPhotoUrlResponse(response.data)
  },

  async heartbeat(
    ticketId: string,
    payload: KioskHeartbeatRequest = {},
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<KioskHeartbeatResponse> {
    const mergedHeaders = buildKioskHeaders({
      ...headers,
      deviceId: headers?.deviceId ?? payload.deviceId,
      kioskVersion: headers?.kioskVersion ?? payload.kioskVersion,
    })
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/heartbeat`,
      payload,
      {
        headers: mergedHeaders,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeKioskHeartbeatResponse(response.data)
  },

  async completeSection(
    ticketId: string,
    sectionId: string,
    payload: CompleteTicketSectionRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<CompleteTicketSectionResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/sections/${encodeURIComponent(sectionId)}/complete`,
      payload,
      {
        headers: buildKioskHeaders(headers),
        timeout: 60_000,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeCompleteSectionResponse(response.data)
  },

  async completeSlot(
    ticketId: string,
    slotId: string,
    payload: CompleteTicketSlotRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<CompleteTicketSlotResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/slots/${encodeURIComponent(slotId)}/complete`,
      payload,
      {
        headers: buildKioskHeaders(headers),
        timeout: 60_000,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeCompleteSlotResponse(response.data)
  },

  async consumeAudioPlay(
    ticketId: string,
    slotId: string,
    payload?: ConsumeSlotAudioPlayRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<ConsumeSlotAudioPlayResponse> {
    const body = payload?.clientAttemptId?.trim()
      ? { clientAttemptId: payload.clientAttemptId.trim() }
      : {}
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/slots/${encodeURIComponent(slotId)}/consume-audio-play`,
      body,
      {
        headers: buildKioskHeaders(headers),
        timeout: 30_000,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeConsumeAudioPlayResponse(response.data)
  },

  async saveWritingDraft(
    ticketId: string,
    questionId: string,
    payload: SaveWritingDraftRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<SaveWritingDraftResponse> {
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/writing-draft`,
      payload,
      {
        headers: buildKioskHeaders(headers),
        timeout: 30_000,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeSaveWritingDraftResponse(response.data)
  },

  async refreshMediaUrls(
    ticketId: string,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<RefreshKioskMediaUrlsResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/media-urls`,
      undefined,
      {
        headers: buildKioskHeaders(headers),
        timeout: 30_000,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeRefreshMediaUrlsResponse(response.data)
  },

  async logAntiCheat(
    payload: LogAntiCheatEventRequest,
    headers?: KioskRequestHeaders,
  ): Promise<LogAntiCheatEventResponse> {
    const body = {
      ...payload,
      clientEventId: payload.clientEventId?.trim() || generateClientEventId(),
    }
    const response = await apiClient.post<unknown>('/official-exams/anti-cheat/log', body, {
      headers: buildKioskHeaders(headers),
    })
    return normalizeLogAntiCheatResponse(response.data)
  },

  async createAudioUploadAuthorization(
    ticketId: string,
    expectedSha256Base64?: string | null,
    headers?: KioskRequestHeaders,
  ): Promise<AudioUploadAuthorization> {
    const body = expectedSha256Base64 ? { expectedSha256Base64 } : undefined
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio-upload-authorizations`,
      body,
      { headers: buildKioskHeaders(headers) },
    )
    return normalizeAuthorization(response.data)
  },

  async uploadAudio(authorization: AudioUploadAuthorization, audio: Blob): Promise<void> {
    await officialExamService.uploadAudio(authorization, audio)
  },

  async sealAudio(
    ticketId: string,
    payload: SealOfficialExamAudioRequest,
    headers?: KioskRequestHeaders,
  ): Promise<AudioSealResponse> {
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/audio`,
      payload,
      { headers: buildKioskHeaders(headers), timeout: 60_000 },
    )
    return normalizeAudioSeal(response.data)
  },

  async authorizeQuestionAudioUpload(
    ticketId: string,
    questionId: string,
    payload: AuthorizeQuestionAudioUploadRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<AudioUploadAuthorization> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/audio-upload-authorizations`,
      payload,
      {
        headers: buildKioskHeaders(headers),
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeAuthorization(response.data)
  },

  async createQuestionAudioUploadAuthorization(
    ticketId: string,
    questionId: string,
    payload: AuthorizeQuestionAudioUploadRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<AudioUploadAuthorization> {
    return this.authorizeQuestionAudioUpload(ticketId, questionId, payload, headers, signal)
  },

  async submitQuestionAnswer(
    ticketId: string,
    questionId: string,
    payload: SubmitOfficialQuestionAnswerRequest,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<SubmitOfficialQuestionAnswerResponse> {
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/questions/${encodeURIComponent(questionId)}/answers`,
      payload,
      {
        headers: buildKioskHeaders(headers),
        timeout: 60_000,
        ...(signal ? { signal } : {}),
      },
    )
    return normalizeQuestionAnswerResponse(response.data)
  },

  async selectRecording(
    ticketId: string,
    payload: import('@/types/kiosk.types').RecordingSelectionRequest,
    headers?: KioskRequestHeaders,
  ): Promise<import('@/types/kiosk.types').RecordingSelectionResult> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/recording-selection`,
      payload,
      { headers: buildKioskHeaders(headers) },
    )
    const record = requireRecord(
      unwrapPayload(response.data),
      'Phản hồi chọn lượt ghi âm không hợp lệ.',
    )
    return {
      selectedTakeNumber: readNumber(record, 'selectedTakeNumber') ?? payload.takeNumber,
      isFinalized: readBoolean(record, 'isFinalized') ?? payload.finalize,
      recordingCount: readNumber(record, 'recordingCount') ?? payload.expectedRecordingCount,
      submissionId: requiredString(record, 'submissionId', 'Thiếu mã bài nộp khi chọn lượt ghi âm.'),
    }
  },

  async requestNextFollowUp(
    ticketId: string,
    submissionId: string,
    headers?: KioskRequestHeaders,
  ): Promise<NextOfficialFollowUpResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submissions/${encodeURIComponent(submissionId)}/next-followup`,
      undefined,
      { headers: buildKioskHeaders(headers), timeout: 65_000 },
    )
    return normalizeNextFollowUpResponse(response.data)
  },

  async submitExam(
    ticketId: string,
    answers: OfficialExamAnswerSubmissionRequest[],
    headers?: KioskRequestHeaders,
    options?: { finalizePerTurn?: boolean; recordingLeaseToken?: string | null },
  ): Promise<SubmitOfficialExamResponse> {
    const payload: {
      answers: OfficialExamAnswerSubmissionRequest[]
      finalizePerTurn?: boolean
      recordingLeaseToken?: string | null
    } = { answers }
    if (options?.finalizePerTurn !== undefined) {
      payload.finalizePerTurn = Boolean(options.finalizePerTurn)
    }
    if (options?.recordingLeaseToken) {
      payload.recordingLeaseToken = options.recordingLeaseToken
    }
    const response = await apiClient.put<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submission`,
      payload,
      { headers: buildKioskHeaders(headers), timeout: 60_000 },
    )
    return normalizeSubmit(response.data)
  },

  async getSubmissionStatus(
    ticketId: string,
    headers?: KioskRequestHeaders,
    signal?: AbortSignal,
  ): Promise<OfficialExamSubmissionStatusResponse> {
    const response = await apiClient.get<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/submission`,
      {
        headers: buildKioskHeaders(headers),
        ...(signal ? { signal } : {}),
      },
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

  async lockTicket(ticketId: string): Promise<LockExamTicketResponse> {
    const response = await apiClient.post<unknown>(
      `/official-exams/tickets/${encodeURIComponent(ticketId)}/lock`,
      {
        ticketId,
      },
    )
    return normalizeLock(response.data)
  },
}

export type KioskExamService = typeof kioskExamService
