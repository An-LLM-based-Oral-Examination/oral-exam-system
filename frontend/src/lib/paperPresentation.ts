import type { ExamQuestionItemInput, ItemGroupRule, QuestionArchetype, RoleplayRules } from '@/types/mf04V3.types'

interface Presentation {
  studentRole?: string
  examinerRole?: string
  cues?: string[]
  textFormat?: string
  groups?: { label: string; count: number }[]
}
export interface PresentationQuestionItem {
  orderIndex: number
  promptText: string
  expectedAnswer?: string | null
  internalWeight?: number
  promptTtsAudioKey?: string | null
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
  const cues = changes.cues ?? (existing as Presentation).cues
  return JSON.stringify({
    ...data,
    presentation: {
      ...existing,
      ...changes,
      ...(Array.isArray(cues)
        ? {
            cues: cues
              .filter((cue): cue is string => typeof cue === 'string')
              .map((cue) => cue.trim())
              .filter(Boolean),
          }
        : {}),
      version: 1,
    },
  })
}
export function normalizePresentationConfig(raw: string | null | undefined) {
  const trimmed = raw?.trim() ?? ''
  const presentation = config(raw).presentation
  if (!presentation || typeof presentation !== 'object' || Array.isArray(presentation))
    return trimmed || null
  return mergePresentation(raw, {})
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
export function roleError(
  raw?: string | null,
  rules?: RoleplayRules | null,
  required = Boolean(rules),
) {
  const card = readPresentation(raw)
  if ((card.studentRole?.length ?? 0) > 150 || (card.examinerRole?.length ?? 0) > 150)
    return 'Mỗi vai tối đa 150 ký tự.'
  if (required && (!card.studentRole?.trim() || !card.examinerRole?.trim()))
    return 'Điền vai sinh viên và vai giám khảo AI.'
  const rawPresentation = config(raw).presentation
  const presentation =
    rawPresentation && typeof rawPresentation === 'object' && !Array.isArray(rawPresentation)
      ? (rawPresentation as Record<string, unknown>)
      : undefined
  const rawCues = presentation?.cues
  if (
    rawCues !== undefined &&
    (!Array.isArray(rawCues) || rawCues.some((cue) => typeof cue !== 'string'))
  )
    return 'Danh sách gợi ý hội thoại không hợp lệ.'
  const cues = ((rawCues as string[] | undefined) ?? []).map((cue) => cue.trim()).filter(Boolean)
  if (
    cues.length < (rules?.minCues ?? 0) ||
    cues.length > (rules?.maxCues ?? 10) ||
    cues.some((cue) => !cue.trim() || cue.length > 300)
  )
    return 'Kiểm tra số gợi ý và độ dài tối đa 300 ký tự mỗi ý.'
}

/** Checks question-bank content without assuming a particular blueprint slot. */
export function questionPresentationError(
  archetype: QuestionArchetype,
  raw: string | null | undefined,
  content: string,
  items: readonly ExamQuestionItemInput[],
  complete = true,
) {
  if (archetype === 'AI_ROLEPLAY')
    return roleError(raw, { minCues: 0, maxCues: 10 }, complete)
  if (archetype === 'STIMULUS_MULTI_ORAL') {
    const presentation = config(raw).presentation
    if (
      presentation &&
      typeof presentation === 'object' &&
      !Array.isArray(presentation) &&
      'groups' in presentation &&
      presentation.groups != null
    )
      return presentationGroupsError(raw, items, complete)
  }
  if (archetype !== 'ORAL_CLOZE_READ_ALOUD') return
  return clozeQuestionError(content, items, complete)
}

export function presentationGroupsError(
  raw: string | null | undefined,
  items: readonly PresentationQuestionItem[],
  complete = true,
) {
  const rawPresentation = config(raw).presentation
  if (!rawPresentation || typeof rawPresentation !== 'object' || Array.isArray(rawPresentation))
    return
  const groupsValue = (rawPresentation as Record<string, unknown>).groups
  if (groupsValue === undefined) return
  if (!Array.isArray(groupsValue)) return 'Danh sách nhóm câu hỏi không hợp lệ.'

  const labels = new Set<string>()
  let totalItems = 0
  for (const groupValue of groupsValue) {
    if (!groupValue || typeof groupValue !== 'object' || Array.isArray(groupValue))
      return 'Mỗi nhóm cần tên và số câu hợp lệ.'
    const group = groupValue as Record<string, unknown>
    const label = group.label
    const count = group.count
    if (typeof label !== 'string' || !label.trim() || label !== label.trim())
      return 'Mỗi nhóm cần tên không rỗng, không có khoảng trắng thừa.'
    if (label.length > 100) return 'Tên nhóm tối đa 100 ký tự.'
    const normalizedLabel = label.toLocaleLowerCase()
    if (labels.has(normalizedLabel)) return 'Tên nhóm câu hỏi phải duy nhất.'
    labels.add(normalizedLabel)
    if (typeof count !== 'number' || !Number.isInteger(count) || count < 1)
      return 'Số câu trong mỗi nhóm phải là số nguyên dương.'
    totalItems += count
    if (totalItems > 20) return 'Mỗi câu hỏi chỉ được tối đa 20 câu hỏi con.'
  }

  if ((totalItems > items.length && complete) || items.length > totalItems)
    return `Tổng số câu con trong nhóm (${totalItems}) phải khớp với danh sách câu hỏi (${items.length}).`
  const orderedItems = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  if (orderedItems.some((item, index) => item.orderIndex !== index + 1))
    return 'Thứ tự câu hỏi con phải liên tục từ 1.'
}

export function clozeQuestionError(
  content: string,
  items: readonly PresentationQuestionItem[],
  complete = true,
) {
  const trimmedContent = content.trim()
  const paragraphs = trimmedContent.split(/\r?\n[ \t]*\r?\n/)
  const markers = [...trimmedContent.matchAll(/\[([1-9]\d?):([A-Za-z'-]*_+)\]/g)]
  const openingBracketCount = (trimmedContent.match(/\[/g) ?? []).length
  const closingBracketCount = (trimmedContent.match(/\]/g) ?? []).length
  const malformedMarkers =
    openingBracketCount !== markers.length ||
    closingBracketCount !== markers.length ||
    markers.length > 20 ||
    markers.some((marker, index) => Number(marker[1]) !== index + 1)
  const incompletePassages =
    complete &&
    (paragraphs.some((paragraph) => !/\[([1-9]\d*):([A-Za-z'-]*_+)\]/.test(paragraph)) ||
      markers.length !== items.length)
  if (malformedMarkers || incompletePassages)
    return 'Mỗi đoạn cần ít nhất một marker hợp lệ và số marker phải khớp với danh sách từ khuyết.'

  const orderedItems = [...items].sort((left, right) => left.orderIndex - right.orderIndex)
  if (
    orderedItems.some((item, index) => {
      const marker = markers[index]
      const target = item.promptText.trim()
      const expectedAnswer = item.expectedAnswer?.trim() ?? ''
      const hint = marker?.[2] ?? ''
      const prefix = hint.replace(/_+$/, '')
      return (
        item.orderIndex !== index + 1 ||
        (marker !== undefined && Number(marker[1]) !== index + 1) ||
        !/^[A-Za-z'-]+$/.test(target) ||
        item.internalWeight !== 1 ||
        (marker !== undefined &&
          (!target.toLowerCase().startsWith(prefix.toLowerCase()) || target.length !== hint.length)) ||
        ((complete || expectedAnswer.length > 0) && target.toLowerCase() !== expectedAnswer.toLowerCase()) ||
        Boolean(item.promptTtsAudioKey?.trim())
      )
    })
  )
    return 'Kiểm tra thứ tự marker, từ khuyết, đáp án chuẩn và độ dài gợi ý.'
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
