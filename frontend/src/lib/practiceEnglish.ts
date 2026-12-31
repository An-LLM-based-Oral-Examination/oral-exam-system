import type {
  BatchPracticeAnswer,
  NextPracticeQuestion,
  PracticeAnswerDetail,
  PracticeAnswerMetadata,
  PracticeQuestion,
  PracticeSessionDetail,
} from '@/types/practice.types'
import { sanitizeSafeMediaUrl } from '@/lib/mf04V4Archetypes'

export type PracticeAnswerMode = 'voice' | 'text'

const DEFAULT_MIN_ANSWER_LENGTH = 10

export function expandPracticeQuestions(questions: PracticeQuestion[]): PracticeQuestion[] {
  return questions.flatMap((question) => {
    if (question.parentQuestionId || question.archetypeCode !== 'STIMULUS_MULTI_ORAL' || !question.items?.length) {
      return [question]
    }
    const itemCount = question.items.length
    // Drafts and progress use one stable key per answer. Restore the parent ID at submission.
    return [...question.items].sort((left, right) => left.orderIndex - right.orderIndex).map((item, index) => ({
      ...question,
      parentQuestionId: question.questionId,
      questionId: item.id,
      content: question.content + '\n' + item.promptText,
      stimulusContent: question.content,
      itemPrompt: item.promptText,
      itemPosition: { number: index + 1, total: itemCount },
    }))
  })
}

export function practiceStepAnswer(answer: PracticeAnswerDetail): PracticeAnswerDetail {
  return answer.questionItemId ? { ...answer, questionId: answer.questionItemId } : answer
}

export function practiceSteps(session: PracticeSessionDetail): PracticeSessionDetail {
  // Chỉ gắn khóa theo câu con khi câu hỏi thật sự được tách, để Điền khuyết nộp theo ô vẫn khớp câu gốc.
  const questions = expandPracticeQuestions(session.questions)
  const stepIds = new Set(questions.map((question) => question.questionId))
  return {
    ...session,
    questions,
    answers: session.answers.map((answer) =>
      answer.questionItemId && stepIds.has(answer.questionItemId) ? practiceStepAnswer(answer) : answer,
    ),
  }
}

export function toPracticeQuestions(next: NextPracticeQuestion): PracticeQuestion[] {
  return expandPracticeQuestions([{ ...next, questionId: next.id }])
}

export function acceptsPracticeText(question?: PracticeQuestion | null) {
  return question?.archetypeCode === 'TEXT_WRITING' || question?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
}

/** Dạng bài quyết định cách trả lời trước, cấu hình VoiceOnly của môn chỉ áp dụng cho dạng nói thông thường. */
export function resolvePracticeMode(
  question: PracticeQuestion | null | undefined,
  preferred: PracticeAnswerMode,
  isVoiceOnlyCourse: boolean,
): PracticeAnswerMode {
  switch (question?.archetypeCode) {
    case 'TEXT_WRITING':
      return 'text'
    case 'ORAL_CLOZE_READ_ALOUD':
      return preferred
    case 'STIMULUS_MULTI_ORAL':
      return 'voice'
    default:
      return isVoiceOnlyCourse ? 'voice' : preferred
  }
}

export function minPracticeAnswerLength(question?: PracticeQuestion | null) {
  // Một từ cần điền hoặc một câu trả lời ngắn cho ý con vẫn là bài làm hợp lệ.
  return question?.archetypeCode === 'ORAL_CLOZE_READ_ALOUD' || question?.parentQuestionId
    ? 1
    : DEFAULT_MIN_ANSWER_LENGTH
}

export function answerFields(question: PracticeQuestion, mode: PracticeAnswerMode) {
  const questionId = question.parentQuestionId ?? question.questionId
  switch (question.archetypeCode) {
    case 'STIMULUS_MULTI_ORAL':
      return { questionId, questionItemId: question.parentQuestionId ? question.questionId : null, inputModality: 'VOICE' as const }
    case 'TEXT_WRITING':
      return { questionId, questionItemId: null, inputModality: 'TEXT' as const }
    case 'ORAL_CLOZE_READ_ALOUD':
      // Always submit the entire passage, even when switching between text and voice.
      return { questionId, questionItemId: null, inputModality: mode === 'voice' ? 'VOICE' as const : 'TEXT' as const }
    default:
      return { questionId }
  }
}

/** Chỉ Điền khuyết cần nhớ cách trả lời trong bản nháp; các dạng khác suy ra từ loại câu. */
export function draftModality(question: PracticeQuestion, mode: PracticeAnswerMode): PracticeAnswerMetadata {
  return question.archetypeCode === 'ORAL_CLOZE_READ_ALOUD'
    ? { inputModality: mode === 'text' ? 'TEXT' : 'VOICE' }
    : {}
}

export function batchFields(questions: PracticeQuestion[], draft: BatchPracticeAnswer) {
  const question = questions.find(entry => entry.questionId === draft.questionId)
  if (!question) throw new Error('Không tìm thấy câu hỏi của bản nháp.')
  return { ...draft, ...answerFields(question, draft.inputModality === 'TEXT' ? 'text' : 'voice') }
}

/** Số thứ tự các ô trống, khớp `orderIndex` mà backend dùng để đối chiếu đáp án. */
export function clozeBlankNumbers(question?: PracticeQuestion | null): number[] {
  if (question?.archetypeCode !== 'ORAL_CLOZE_READ_ALOUD') return []
  return [...new Set((question.items ?? []).map((item) => item.orderIndex))].sort((a, b) => a - b)
}

const CLOZE_SEPARATOR = '; '
const CLOZE_ENTRY = /^\((\d{1,2})\) ([\s\S]*)$/

export function parseClozeAnswer(value: string): Record<number, string> {
  const answers: Record<number, string> = {}
  for (const entry of value.split(CLOZE_SEPARATOR)) {
    const match = CLOZE_ENTRY.exec(entry)
    if (match) answers[Number(match[1])] = match[2]
  }
  return answers
}

/** Ghi theo dạng `(1) từ; (2) từ`; ô bỏ trống được lược để không lệch thứ tự. */
export function formatClozeAnswer(answers: Record<number, string>): string {
  return Object.keys(answers)
    .map(Number)
    .sort((a, b) => a - b)
    .map((number) => [number, answers[number].replace(/[,;|()\r\n]+/g, ' ')] as const)
    .filter(([, word]) => word.trim().length > 0)
    .map(([number, word]) => `(${number}) ${word.trimStart()}`)
    .join(CLOZE_SEPARATOR)
}

/** Chỉ phát link có chữ ký; đường dẫn R2 công khai bị từ chối. */
export function safePracticeAudioUrl(rawUrl?: string | null): string | null {
  const safe = sanitizeSafeMediaUrl(rawUrl)
  if (!safe || !/^https?:\/\//i.test(safe)) return safe
  const parsed = new URL(safe)
  const host = parsed.hostname.toLowerCase()
  if (host !== 'r2.dev' && !host.endsWith('.r2.dev')) return safe
  const isSigned = [...parsed.searchParams].some(
    ([key, value]) => ['x-amz-signature', 'signature'].includes(key.toLowerCase()) && Boolean(value.trim()),
  )
  return isSigned ? safe : null
}

/** Điểm phiên theo cùng cách tính của backend: gộp ý con theo trọng số rồi mới chia đều cho số câu. */
export function averagePracticeScore(
  questions: PracticeQuestion[],
  scoreOf: (question: PracticeQuestion) => number,
): number {
  const groups = new Map<string, { weighted: number; weight: number }>()
  for (const question of questions) {
    const key = question.parentQuestionId ?? question.questionId
    const rawWeight = question.parentQuestionId
      ? question.items?.find((item) => item.id === question.questionId)?.internalWeight
      : 1
    const weight = rawWeight && rawWeight > 0 ? rawWeight : 1
    const group = groups.get(key) ?? { weighted: 0, weight: 0 }
    group.weighted += scoreOf(question) * weight
    group.weight += weight
    groups.set(key, group)
  }
  const total = [...groups.values()].reduce((sum, group) => sum + group.weighted / group.weight, 0)
  return Math.round((total / Math.max(1, groups.size)) * 100) / 100
}
