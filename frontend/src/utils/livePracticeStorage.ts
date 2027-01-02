import { isLanguageCourse } from '@/lib/courseLanguage'
import type {
  LivePracticePersona,
  LivePracticeStoredTerminationReason,
  LivePracticeTurn,
} from '@/types/practice.types'

export function getDefaultPersonaForCourse(
  courseCode?: string,
  courseName?: string,
  academicProgramCode?: string | null,
): LivePracticePersona {
  const code = (courseCode ?? '').trim().toUpperCase()
  const name = (courseName ?? '').trim().toLowerCase()
  if (isLanguageCourse(code, academicProgramCode) || (!code && !academicProgramCode && name.includes('english'))) {
    return 'ent_examiner'
  }
  if (code.startsWith('SWR') || name.includes('requirement')) {
    return 'se_client'
  }
  return 'se_tech_lead'
}

export function getLivePersonaLabel(persona?: LivePracticePersona | null): string {
  switch (persona) {
    case 'se_client':
      return 'Khách hàng dự án (BA / Requirement)'
    case 'ent_examiner':
      return 'Giám khảo Speaking (Tiếng Anh)'
    case 'se_tech_lead':
    default:
      return 'Tech Lead chuyên ngành (SE)'
  }
}

export function getLiveTerminationReasonLabel(
  reason?: LivePracticeStoredTerminationReason | null,
): string {
  switch (reason) {
    case 'completed_by_student':
      return 'Hoàn thành buổi học'
    case 'time_limit_reached':
      return 'Hết thời lượng phiên'
    case 'idle_timeout':
      return 'Tự đóng do im lặng'
    case 'off_topic_terminated':
      return 'Đóng phiên do lạc đề quá giới hạn'
    case 'prompt_injection_terminated':
      return 'Đóng phiên do vi phạm quy tắc trò chuyện'
    case 'connection_lost':
      return 'Ngắt kết nối giữa phiên'
    case 'aborted':
      return 'Đã hủy sớm'
    default:
      return 'Đã kết thúc'
  }
}

const DRAFT_KEY_PREFIX = 'oralexam:live-practice-draft:'

/**
 * Bản sao đệm hội thoại lưu tạm trong sessionStorage để chống mất dữ liệu khi rớt mạng.
 * TUYỆT ĐỐI KHÔNG lưu ephemeralToken vào đây.
 */
export interface LivePracticeDraft {
  sessionId: string
  courseId: string
  courseCode: string
  courseName?: string
  isEnglishCourse?: boolean
  questionTitle?: string
  questionContent?: string
  cloCode?: string | null
  persona?: LivePracticePersona | null
  startedAtMs: number
  durationSeconds: number
  offTopicStrikes: number
  turns: LivePracticeTurn[]
}

function getStorageKey(sessionId: string): string {
  return `${DRAFT_KEY_PREFIX}${sessionId}`
}

export function saveLiveDraft(draft: LivePracticeDraft): void {
  if (typeof sessionStorage === 'undefined' || !draft.sessionId) return
  try {
    const safePayload: LivePracticeDraft = {
      sessionId: draft.sessionId,
      courseId: draft.courseId,
      courseCode: draft.courseCode,
      courseName: draft.courseName ?? '',
      isEnglishCourse: Boolean(draft.isEnglishCourse),
      ...(draft.questionTitle !== undefined ? { questionTitle: draft.questionTitle } : {}),
      ...(draft.questionContent !== undefined ? { questionContent: draft.questionContent } : {}),
      ...(draft.cloCode !== undefined ? { cloCode: draft.cloCode } : {}),
      ...(draft.persona !== undefined ? { persona: draft.persona } : {}),
      startedAtMs: draft.startedAtMs,
      durationSeconds: draft.durationSeconds,
      offTopicStrikes: draft.offTopicStrikes,
      turns: draft.turns,
    }
    sessionStorage.setItem(getStorageKey(draft.sessionId), JSON.stringify(safePayload))
  } catch {
    // Bỏ qua lỗi quota hoặc trình duyệt khóa sessionStorage.
  }
}

export function loadLiveDraft(sessionId: string): LivePracticeDraft | null {
  if (typeof sessionStorage === 'undefined' || !sessionId) return null
  try {
    const raw = sessionStorage.getItem(getStorageKey(sessionId))
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const record = parsed as Record<string, unknown>
    if (typeof record.sessionId !== 'string' || !Array.isArray(record.turns)) return null
    return {
      sessionId: record.sessionId,
      courseId: typeof record.courseId === 'string' ? record.courseId : '',
      courseCode: typeof record.courseCode === 'string' ? record.courseCode : '',
      courseName: typeof record.courseName === 'string' ? record.courseName : '',
      isEnglishCourse: Boolean(record.isEnglishCourse),
      questionTitle: typeof record.questionTitle === 'string' ? record.questionTitle : undefined,
      questionContent: typeof record.questionContent === 'string' ? record.questionContent : undefined,
      cloCode: typeof record.cloCode === 'string' ? record.cloCode : null,
      persona:
        record.persona === 'se_client' ||
        record.persona === 'ent_examiner' ||
        record.persona === 'se_tech_lead'
          ? record.persona
          : null,
      startedAtMs: typeof record.startedAtMs === 'number' ? record.startedAtMs : Date.now(),
      durationSeconds: typeof record.durationSeconds === 'number' ? record.durationSeconds : 0,
      offTopicStrikes: typeof record.offTopicStrikes === 'number' ? record.offTopicStrikes : 0,
      turns: parseLiveTranscriptArray(record.turns),
    }
  } catch {
    return null
  }
}

export function findRecoverableLiveDraft(courseId?: string): LivePracticeDraft | null {
  if (typeof sessionStorage === 'undefined') return null
  try {
    let latest: LivePracticeDraft | null = null
    for (let i = 0; i < sessionStorage.length; i += 1) {
      const key = sessionStorage.key(i)
      if (!key || !key.startsWith(DRAFT_KEY_PREFIX)) continue
      const sessionId = key.slice(DRAFT_KEY_PREFIX.length)
      const draft = loadLiveDraft(sessionId)
      if (!draft || draft.turns.length === 0) continue
      if (courseId && draft.courseId && draft.courseId !== courseId) continue
      if (!latest || draft.startedAtMs > latest.startedAtMs) {
        latest = draft
      }
    }
    return latest
  } catch {
    return null
  }
}

export function clearLiveDraft(sessionId: string): void {
  if (typeof sessionStorage === 'undefined' || !sessionId) return
  try {
    sessionStorage.removeItem(getStorageKey(sessionId))
  } catch {
    // Bỏ qua lỗi truy cập storage.
  }
}

function parseLiveTranscriptArray(items: unknown[]): LivePracticeTurn[] {
  const result: LivePracticeTurn[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    const rawRole = typeof record.role === 'string' ? record.role.trim().toLowerCase() : ''
    const role = rawRole === 'student' || rawRole === 'examiner' ? rawRole : null
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    const timestampMs =
      typeof record.timestampMs === 'number' && Number.isFinite(record.timestampMs)
        ? Math.max(0, Math.round(record.timestampMs))
        : 0
    if (role && text) {
      result.push({ role, text, timestampMs })
    }
  }
  return result
}

export function parseLiveTranscriptJson(raw?: string | null): LivePracticeTurn[] {
  if (!raw || !raw.trim()) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parseLiveTranscriptArray(parsed)
  } catch {
    return []
  }
}
