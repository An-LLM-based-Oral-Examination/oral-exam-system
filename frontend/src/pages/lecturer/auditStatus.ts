import type { AuditEvidenceItem, AuditMainSubmissionItem, ExamShift } from '@/types/officialExam.types'
import { isAbsentOverrideReason, isSuspendedOverrideReason } from '@/components/examination-officer/eoFormatters'
import { CONFIDENCE_THRESHOLD, submissionNeedsAttention } from './reviewSections'

export type ReviewGroup = 'attention' | 'ai-graded' | 'waiting' | 'reviewed'

export const SUBMISSION_GRACE_PERIOD_MS = 2 * 60 * 1000

const INTERNAL_REASON_TAG_FALLBACKS: ReadonlyArray<[RegExp, string]> = [
  [/\[AZURE_PA_SERVICE_ERROR\]\s*/gi, 'Dịch vụ đánh giá phát âm Azure tạm thời gián đoạn — vui lòng nghe trực tiếp bản ghi âm.'],
  [/\[AZURE_PA_AUDIO_OVERSIZED\]\s*/gi, 'Tệp ghi âm vượt ngưỡng dung lượng phân tích phát âm tự động — vui lòng nghe trực tiếp bản ghi âm.'],
  [/\[AZURE_PA_NO_SPEECH\]\s*/gi, 'Không nhận diện được giọng nói trong bản ghi âm.'],
  [/\[WHISPER_EMPTY_AUDIO_NATIVE_FALLBACK\]\s*/gi, 'Bóc băng STT trống — AI đã chấm trực tiếp từ tệp âm thanh.'],
  [/\[AZURE_PRONUNCIATION_DELTA\]\s*/gi, 'Điểm phát âm AI lệch lớn so với phân tích phát âm Azure Speech.'],
  [/\[DUAL_MODEL_DEGRADED_GEMINI_DOWN\]\s*/gi, 'Bài được chấm ở chế độ 1 mô hình dự phòng (Gemini tạm gián đoạn), cần Giảng viên kiểm tra lại.'],
  [/\[DUAL_MODEL_DEGRADED\]\s*/gi, 'Bài được chấm ở chế độ 1 mô hình dự phòng, cần Giảng viên kiểm tra lại.'],
  [/\[SYSTEM_FALLBACK\]\s*/gi, 'Bài được chấm bằng cơ chế dự phòng, bắt buộc Giảng viên hậu kiểm.'],
]

export function parseSuspiciousReasons(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return []
  const cleaned: string[] = []
  const seen = new Set<string>()
  for (const segment of raw.split(/\r?\n|\s+\|\s+/)) {
    let text = segment.trim()
    if (!text) continue
    let fallbackLabel: string | null = null
    for (const [pattern, label] of INTERNAL_REASON_TAG_FALLBACKS) {
      pattern.lastIndex = 0
      if (pattern.test(text)) {
        fallbackLabel ??= label
        pattern.lastIndex = 0
        text = text.replace(pattern, '').trim()
      }
      pattern.lastIndex = 0
    }
    const finalLine = text || fallbackLabel || ''
    if (finalLine && !seen.has(finalLine)) {
      seen.add(finalLine)
      cleaned.push(finalLine)
    }
  }
  return cleaned
}

export function getEffectiveShiftEndMs(shift: Pick<ExamShift, 'endTime' | 'extendedEndTime'> | null): number {
  if (!shift) return Number.NaN
  const baseEndMs = Date.parse(shift.endTime)
  const extendedEndMs = shift.extendedEndTime ? Date.parse(shift.extendedEndTime) : Number.NaN
  if (Number.isFinite(extendedEndMs) && (!Number.isFinite(baseEndMs) || extendedEndMs > baseEndMs)) {
    return extendedEndMs
  }
  return baseEndMs
}

export function isKioskAutoLocked(candidate: Pick<AuditEvidenceItem, 'status' | 'isLocked' | 'overrideReason'>) {
  return (
    candidate.status.toUpperCase() === 'LOCKED' &&
    !candidate.isLocked &&
    !isSuspendedOverrideReason(candidate.overrideReason)
  )
}

export function isShiftEndedForAudit(shift: ExamShift | null): boolean {
  if (!shift) return false
  const normalized = shift.status.trim().toLowerCase()
  if (normalized === 'scheduled' || normalized === 'cancelled') {
    return false
  }
  if (
    normalized === 'completed' ||
    normalized === 'closed' ||
    normalized === 'published' ||
    normalized === 'finalized'
  ) {
    return true
  }
  const endMs = getEffectiveShiftEndMs(shift)
  return Number.isFinite(endMs) && endMs + SUBMISSION_GRACE_PERIOD_MS <= Date.now()
}

export function isSuspendedCandidate(candidate: Pick<AuditEvidenceItem, 'overrideReason'>): boolean {
  return isSuspendedOverrideReason(candidate.overrideReason)
}

export function isAbsentCandidate(
  candidate: Pick<AuditEvidenceItem, 'status' | 'overrideReason'>,
  shiftEnded: boolean,
): boolean {
  if (isSuspendedCandidate(candidate)) return false
  if (isAbsentOverrideReason(candidate.overrideReason)) return true
  return shiftEnded && candidate.status.toUpperCase() === 'SCHEDULED'
}

export function formatAuditShiftWindow(shift: ExamShift) {
  const start = new Date(shift.startTime)
  const end = new Date(shift.endTime)
  if (!Number.isFinite(+start) || !Number.isFinite(+end)) return ''
  const time = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Saigon' })
  const date = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Saigon' })
  const startDate = date.format(start)
  const endDate = date.format(end)
  return startDate === endDate
    ? `${time.format(start)} - ${time.format(end)} · ${startDate}`
    : `${time.format(start)} · ${startDate} - ${time.format(end)} · ${endDate}`
}

export function getShiftAuditPriority(shift: ExamShift): number {
  const normalized = shift.status.toLowerCase()
  if ((normalized === 'completed' || normalized === 'closed') && !shift.isGradesPublished) {
    return 0
  }
  if (normalized === 'in_progress' || normalized === 'active') {
    return 1
  }
  if (
    ((normalized === 'completed' || normalized === 'closed') && Boolean(shift.isGradesPublished)) ||
    normalized === 'published' ||
    normalized === 'finalized'
  ) {
    return 2
  }
  if (normalized === 'scheduled') {
    return 3
  }
  return 4
}

function getShiftStatusLabel(status: string): string {
  switch (status.toLowerCase()) {
    case 'scheduled':
      return 'Đã lên lịch'
    case 'in_progress':
    case 'active':
      return 'Đang diễn ra'
    case 'completed':
    case 'closed':
      return 'Đã kết thúc'
    case 'published':
    case 'finalized':
      return 'Đã công bố điểm'
    default:
      return status
  }
}

export function getShiftStatusBadgeMeta(shift: ExamShift, allTicketsLocked = false): { label: string; className: string } {
  if (shift.isGradesPublished || shift.status.toLowerCase() === 'published') {
    return { label: 'Đã công bố điểm', className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]' }
  }
  if (shift.gradingFinalizedAt) {
    return { label: 'Đã hoàn tất hậu kiểm', className: 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]' }
  }
  if (allTicketsLocked) {
    return { label: 'Chờ hoàn tất', className: 'border-[#D6C6F8] bg-[#F2ECFF] text-[#6541A1]' }
  }
  const priority = getShiftAuditPriority(shift)
  if (priority === 0) {
    return {
      label: 'Chờ hậu kiểm',
      className: 'border-[#efdbaf] bg-[#fff8e8] text-[#925812]',
    }
  }
  if (priority === 1) {
    return {
      label: 'Đang diễn ra',
      className: 'border-[#9EB7D2] bg-[#E7F3FB] text-[#1C4D8D]',
    }
  }
  if (priority === 2) {
    return {
      label: 'Đã công bố điểm',
      className: 'border-[#b7e4cf] bg-[#e8f8f1] text-[#14765e]',
    }
  }
  if (priority === 3) {
    return {
      label: 'Đã lên lịch',
      className: 'border-[#CBD8E6] bg-[#F4F7FA] text-[#1E3A5F]',
    }
  }
  return {
    label: getShiftStatusLabel(shift.status),
    className: 'border-[#CBD8E6] bg-[#F4F7FA] text-[#1E3A5F]',
  }
}

export function pendingPronunciationCount(candidate: AuditEvidenceItem): number {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) return 0
  return candidate.mainSubmissions?.filter(sub => sub.requiresPronunciationReview).length ?? 0
}

export function needsLecturerAttention(candidate: AuditEvidenceItem) {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) return false
  return pendingPronunciationCount(candidate) > 0 || candidate.isSuspicious || Boolean(candidate.mainSubmissions?.some(submissionNeedsAttention)) ||
    (candidate.confidenceScore != null && candidate.confidenceScore < CONFIDENCE_THRESHOLD)
}

export function hasCompleteScore(candidate: AuditEvidenceItem) {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) {
    return true
  }
  if (candidate.mainSubmissions && candidate.mainSubmissions.length > 0) {
    return candidate.mainSubmissions.every(
      (sub) => sub.finalScore !== null || sub.aiScore !== null,
    )
  }
  return candidate.finalScore !== null || candidate.aiScore !== null
}

/**
 * Vé đã được giám khảo xác nhận hậu kiểm. Từ KT-14, "Lưu xác nhận hậu kiểm" không khóa vé nên
 * `isManuallyReviewed` (chỉ tính vé khóa lẻ) vẫn là false; nhận biết qua nhãn [CONFIRMED].
 * Sửa điểm lại sẽ thay nhãn này, nên vé cần được lưu xác nhận lần nữa.
 */
export function isReviewedCandidate(
  candidate: Pick<AuditEvidenceItem, 'status' | 'isLocked' | 'isManuallyReviewed' | 'overrideReason'>,
): boolean {
  return Boolean(candidate.isManuallyReviewed) || (
    (candidate.isLocked || candidate.status.trim().toUpperCase() === 'AUDITED') &&
    /^\s*\[CONFIRMED\]/i.test(candidate.overrideReason ?? '')
  )
}

export function isPendingEvaluation(candidate: AuditEvidenceItem) {
  if (isSuspendedCandidate(candidate) || isAbsentOverrideReason(candidate.overrideReason)) {
    return false
  }
  const normalizedStatus = candidate.status.trim().toUpperCase()
  const isReviewed =
    candidate.isLocked ||
    candidate.isManuallyReviewed ||
    normalizedStatus === 'PUBLISHED' ||
    normalizedStatus === 'AUDITED' ||
    Boolean(candidate.overrideReason?.trim())
  if (candidate.mainSubmissions && candidate.mainSubmissions.length > 0) {
    return (
      !hasCompleteScore(candidate) ||
      (!isReviewed && candidate.mainSubmissions.every((sub) => sub.confidenceScore === null))
    )
  }
  return !hasCompleteScore(candidate) || (candidate.confidenceScore === null && !isReviewed)
}

export function isPublishedShift(shift: ExamShift | null, evidence: AuditEvidenceItem[]) {
  return Boolean(shift?.isGradesPublished) || shift?.status.toLowerCase() === 'published' ||
    evidence.some((candidate) => candidate.status.toUpperCase() === 'PUBLISHED')
}

export function isRealMainSubmission(
  sub: Pick<AuditMainSubmissionItem, 'answerStatus' | 'submissionId'>,
): boolean {
  return sub.answerStatus !== 'MISSING' && !sub.submissionId.startsWith('missing:')
}

export function hasCandidateSubmissions(
  candidate: Pick<AuditEvidenceItem, 'submissionId' | 'mainSubmissions'>,
): boolean {
  return (
    Boolean(candidate.submissionId) ||
    Boolean(candidate.mainSubmissions?.some((sub) => isRealMainSubmission(sub)))
  )
}

export function isZeroSubmissionKioskAutoLocked(
  candidate: Pick<
    AuditEvidenceItem,
    'status' | 'isLocked' | 'overrideReason' | 'submissionId' | 'mainSubmissions' | 'audioR2Url'
  >,
): boolean {
  return (
    isKioskAutoLocked(candidate) &&
    !hasCandidateSubmissions(candidate) &&
    !candidate.audioR2Url?.trim()
  )
}

export function reviewGroup(candidate: AuditEvidenceItem, shiftEnded: boolean, published: boolean): ReviewGroup | 'finalized' | null {
  if (isSuspendedCandidate(candidate) || isAbsentCandidate(candidate, shiftEnded)) return null
  if (!isKioskAutoLocked(candidate) && !candidate.hasNoAnswers && !candidate.submissionId && !candidate.mainSubmissions?.length) return null
  if (!published && !candidate.isLocked && pendingPronunciationCount(candidate)) return 'attention'
  if (isReviewedCandidate(candidate)) return 'reviewed'
  // Saving the last word must keep this ticket in the drawer until the lecturer locks it,
  // unless Azure PA auto-approved all Cloze items cleanly without any manual edits.
  const clozedSubs = (candidate.mainSubmissions ?? []).filter(
    (sub) => sub.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' && sub.questionItemId && sub.answerStatus === 'RECORDED',
  )
  const isAutoApprovedCloze =
    clozedSubs.length > 0 &&
    pendingPronunciationCount(candidate) === 0 &&
    !candidate.auditedByName &&
    !candidate.overrideReason &&
    (candidate.finalScore == null || candidate.aiScore == null || candidate.finalScore === candidate.aiScore) &&
    (candidate.pronunciationAssessmentStatus === 'AVAILABLE' ||
      clozedSubs.every((sub) => sub.pronunciationAssessmentStatus === 'AVAILABLE'))
  if (!published && !candidate.isLocked && ['AI_GRADED', 'AUDITED'].includes(candidate.status.toUpperCase()) &&
    clozedSubs.length > 0 && !isAutoApprovedCloze) {
    return 'attention'
  }
  const finalized = candidate.isLocked || published
  if (isKioskAutoLocked(candidate) || needsLecturerAttention(candidate)) {
    return finalized ? 'finalized' : 'attention'
  }
  if (candidate.hasNoAnswers && hasCompleteScore(candidate)) return 'ai-graded'
  if (isPendingEvaluation(candidate)) return finalized ? 'finalized' : 'waiting'
  return 'ai-graded'
}

export function countPendingAuditTickets(evidence: AuditEvidenceItem[], shift: ExamShift | null) {
  if (isPublishedShift(shift, evidence)) return 0
  const ended = isShiftEndedForAudit(shift)
  return new Set(
    evidence
      .filter((candidate) => {
        if (ended && isZeroSubmissionKioskAutoLocked(candidate)) return false
        return reviewGroup(candidate, ended, false) === 'attention'
      })
      .map((candidate) => candidate.ticketId),
  ).size
}
