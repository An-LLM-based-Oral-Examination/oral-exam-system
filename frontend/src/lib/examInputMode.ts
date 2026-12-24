import { extractProblemErrorCode } from '@/lib/userMessage'
import type { ExamInputMode } from '@/types/practice.types'

export const VOICE_ONLY_MODE_ERROR_CODE = 'VOICE_ONLY_MODE'

export const VOICE_ONLY_MODE_ERROR_MESSAGE =
  'Môn học áp dụng chế độ chỉ thu giọng nói (VoiceOnly) — không cho phép chỉnh sửa hoặc nhập văn bản thủ công. Vui lòng ghi âm lại.'

export function normalizeExamInputMode(value: unknown): ExamInputMode {
  if (typeof value === 'string' && value.trim().toLowerCase() === 'voiceonly') {
    return 'VoiceOnly'
  }
  return 'VoiceWithTranscriptEdit'
}

export function isVoiceOnlyModeError(error: unknown): boolean {
  const code = extractProblemErrorCode(error)?.toUpperCase()
  if (code === VOICE_ONLY_MODE_ERROR_CODE) return true
  if (typeof error === 'object' && error !== null) {
    const candidate = error as Record<string, unknown>
    const rawDetail = candidate.detail ?? candidate.Detail ?? candidate.error ?? candidate.message
    if (typeof rawDetail === 'string' && rawDetail.toUpperCase().includes(VOICE_ONLY_MODE_ERROR_CODE)) {
      return true
    }
  }
  return false
}
