import type { ExamQuestionItemInput, ItemGroupRule, QuestionArchetype, RoleplayRules } from '@/types/mf04V3.types'

interface Presentation {
  studentRole?: string
  examinerRole?: string
  cues?: string[]
  textFormat?: string
  groups?: { label: string; count: number }[]
}
function config(raw?: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || '{}')
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {}
  } catch {
    return {}
  }
}
export function mergeWordLimits(raw: string | null | undefined, limits: string | null | undefined) {
  const data = config(raw)
  for (const key of ['minWords', 'maxWords', 'MinWords', 'MaxWords']) delete data[key]
  const updated = { ...data, ...config(limits) }
  return Object.keys(updated).length ? JSON.stringify(updated) : null
}
export function readPresentation(raw?: string | null): Presentation {
  const card = config(raw).presentation as Presentation | undefined
  return {
    studentRole: typeof card?.studentRole === 'string' ? card.studentRole : undefined,
    examinerRole: typeof card?.examinerRole === 'string' ? card.examinerRole : undefined,
    textFormat: typeof card?.textFormat === 'string' ? card.textFormat : undefined,
    groups:
      Array.isArray(card?.groups) &&
      card.groups.every(
        (g) => typeof g?.label === 'string' && Number.isInteger(g.count) && g.count > 0,
      )
        ? card.groups
        : undefined,
    cues: Array.isArray(card?.cues) ? card.cues.filter((x) => typeof x === 'string') : undefined,
  }
}
export function mergePresentation(raw: string | null | undefined, changes: Presentation) {
  const data = config(raw)
  const card = data.presentation
  const existing = card && typeof card === 'object' && !Array.isArray(card) ? card : {}
  return JSON.stringify({
    ...data,
    presentation: { ...existing, ...changes, version: 1 },
  })
}
export function paperConfig(raw: string | null | undefined, groups?: ItemGroupRule[] | null) {
  const card = readPresentation(raw)
  if (groups?.[0]?.passageCount) return raw?.trim() || null
  if (!groups?.length && !card.cues) return raw?.trim() || null
  return mergePresentation(raw, {
    ...(groups?.length ? { groups: groups.map(({ label, count }) => ({ label, count })) } : {}),
    cues: card.cues?.map((s) => s.trim()).filter(Boolean),
  })
}
export function roleError(raw?: string | null, rules?: RoleplayRules | null) {
  const card = readPresentation(raw)
  if (rules && (!card.studentRole?.trim() || !card.examinerRole?.trim()))
    return 'Điền vai sinh viên và vai giám khảo AI.'
  if ((card.studentRole?.length ?? 0) > 150 || (card.examinerRole?.length ?? 0) > 150)
    return 'Mỗi vai tối đa 150 ký tự.'
  const cues = card.cues?.filter((x) => x.trim()) ?? []
  if (
    cues.length < (rules?.minCues ?? 0) ||
    cues.length > (rules?.maxCues ?? 10) ||
    cues.some((x) => x.length > 300)
  )
    return 'Kiểm tra số gợi ý và độ dài tối đa 300 ký tự mỗi ý.'
}

/** Checks question-bank content without assuming a particular blueprint slot. */
export function questionPresentationError(
  archetype: QuestionArchetype,
  raw: string | null | undefined,
  content: string,
  items: readonly ExamQuestionItemInput[],
) {
  if (archetype === 'AI_ROLEPLAY') return roleError(raw, { minCues: 0, maxCues: 10 })
  if (archetype === 'STIMULUS_MULTI_ORAL') {
    const presentation = config(raw).presentation
    if (presentation && typeof presentation === 'object' && !Array.isArray(presentation) &&
      'groups' in presentation && presentation.groups != null) {
      const groups = readPresentation(raw).groups
      if (!groups?.length || groups.some((group) => !group.label.trim() || group.label.length > 100) ||
        groups.reduce((total, group) => total + group.count, 0) !== items.length)
        return 'Nhóm câu hỏi và tổng số câu con phải khớp với danh sách câu hỏi.'
    }
  }
  if (archetype !== 'ORAL_CLOZE_READ_ALOUD') return
  const blanks = [...content.matchAll(/\[([1-9][0-9]?):([A-Za-z'-]*_+)\]/g)]
  const markerCount = [...content.matchAll(/\[[^\]\r\n]*:[^\]\r\n]*\]/g)].length
  if (!items.length || blanks.length !== items.length || markerCount !== blanks.length)
    return 'Số chỗ khuyết hợp lệ phải khớp với danh sách từ khuyết.'
  if (content.trim().split(/\r?\n[ \t]*\r?\n/).some((passage) =>
    !/\[([1-9][0-9]?):([A-Za-z'-]*_+)\]/.test(passage)))
    return 'Mỗi đoạn đọc điền khuyết cần ít nhất một chỗ khuyết.'
  for (const [index, item] of items.entries()) {
    const [, ordinal, hint] = blanks[index]
    const word = item.promptText.trim()
    if (Number(ordinal) !== index + 1 || item.orderIndex !== index + 1 ||
      !/^[A-Za-z'-]+$/.test(word) || word.toLowerCase() !== item.expectedAnswer?.trim().toLowerCase() ||
      !word.toLowerCase().startsWith(hint.replace(/_+$/, '').toLowerCase()) || word.length !== hint.length ||
      item.promptTtsAudioKey?.trim())
      return `Kiểm tra thứ tự, gợi ý và đáp án của từ khuyết thứ ${index + 1}.`
  }
}
export function groupRows(groups?: ItemGroupRule[] | null) {
  return groups?.flatMap((g) => Array.from({ length: g.count }, () => g)) ?? []
}

export function rulesError(groups: ItemGroupRule[], roles?: RoleplayRules | null) {
  if (groups[0]?.passageCount != null) {
    const { passageCount, count } = groups[0]
    if (!Number.isInteger(passageCount) || passageCount < 1 || passageCount > count)
      return 'Số đoạn phải từ 1 đến tổng số từ.'
  }
  if (
    roles &&
    (!Number.isInteger(roles.minCues) ||
      !Number.isInteger(roles.maxCues) ||
      roles.minCues < 0 ||
      roles.maxCues > 10 ||
      roles.minCues > roles.maxCues)
  )
    return 'Số gợi ý phải từ 0 đến 10, tối thiểu không vượt quá tối đa.'
  if (groups.some((g) => !g.label.trim())) return 'Nhập tên nhóm.'
  if (groups.some((g) => g.label.trim().length > 100)) return 'Tên nhóm tối đa 100 ký tự.'
  if (groups.some((g) => !g.code)) return 'Nhập mã nhóm.'
  if (groups.some((g) => g.code.length > 40)) return 'Mã nhóm tối đa 40 ký tự.'
  if (groups.some((g) => !/^[A-Z][A-Z0-9_]*$/.test(g.code)))
    return 'Mã bắt đầu bằng chữ hoa, chỉ dùng A–Z, 0–9 và _.'
  if (
    new Set(groups.map((g) => g.code)).size !== groups.length ||
    new Set(groups.map((g) => g.label.trim().toLowerCase())).size !== groups.length
  )
    return 'Mã và tên mỗi nhóm phải duy nhất.'
  if (
    groups.some(
      (g) =>
        !Number.isInteger(g.count) ||
        g.count < 1 ||
        !(g.weight > 0 && g.weight <= 100) ||
        Number(g.weight.toFixed(2)) !== g.weight,
    )
  )
    return 'Mỗi nhóm cần số câu nguyên dương và trọng số từ 0,01 đến 100 với tối đa hai chữ số thập phân.'
  if (groups.reduce((sum, g) => sum + g.count, 0) > 20) return 'Mỗi bài có tối đa 20 câu con.'
}

export function groupLabel(config?: string | null, order?: number | null) {
  if (!order || order < 1) return null
  let end = 0
  return readPresentation(config).groups?.find(group => {
    end += group.count
    return order <= end
  })?.label
}
