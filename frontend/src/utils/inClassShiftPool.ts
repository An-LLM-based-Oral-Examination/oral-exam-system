import type {
  InClassApprovedBasketQuestion,
  InClassCloPoolStat,
  InClassCreatePoolMode,
  InClassDifficulty,
  InClassDifficultyCounts,
  InClassPoolQuestionTypeStats,
  InClassQuestionPoolMode,
  InClassShiftPoolStats,
  InClassShiftTypeAllocationInput,
} from '@/types/inClassShift.types'

export const PART4_ARCHETYPES: ReadonlySet<string> = new Set([
  'ORAL_REPRODUCTION',
  'AI_ROLEPLAY',
  'AUDIO_PROMPT_ORAL',
])

export function isPart4Archetype(archetypeCode?: string | null): boolean {
  if (!archetypeCode) return false
  return PART4_ARCHETYPES.has(archetypeCode.trim().toUpperCase())
}

export function isFollowUpCompatibleWithArchetype(archetypeCode?: string | null): boolean {
  if (!archetypeCode) return true
  const upper = archetypeCode.trim().toUpperCase()
  if (isPart4Archetype(upper)) return false
  return (
    upper !== 'TEXT_WRITING' &&
    upper !== 'ORAL_CLOZE_READ_ALOUD' &&
    upper !== 'STIMULUS_MULTI_ORAL'
  )
}

export const IN_CLASS_DIFFICULTIES: ReadonlyArray<{
  value: InClassDifficulty
  label: string
}> = [
  { value: 'easy', label: 'Dễ' },
  { value: 'medium', label: 'Trung bình' },
  { value: 'hard', label: 'Khó' },
]

export function getInClassDifficultyLabel(difficulty: InClassDifficulty): string {
  if (difficulty === 'easy') return 'Dễ'
  if (difficulty === 'medium') return 'Trung bình'
  return 'Khó'
}

export function formatDifficultyListLabel(difficulties: readonly InClassDifficulty[]): string {
  const ordered = IN_CLASS_DIFFICULTIES.map((item) => item.value).filter((value) =>
    difficulties.includes(value),
  )
  if (ordered.length === 0) return 'Chưa chọn mức'
  if (ordered.length === IN_CLASS_DIFFICULTIES.length) return 'Dễ · Trung bình · Khó'
  return ordered.map(getInClassDifficultyLabel).join(' · ')
}

export function formatPoolModeLabel(
  mode: InClassQuestionPoolMode,
  cloCodes?: readonly string[],
  cloCount = 0,
): string {
  if (mode === 'QUESTION_TYPES') {
    return 'Theo Loại câu hỏi (Part 1–2–3)'
  }
  if (mode === 'SELECTED_CLOS') {
    const cleanCodes = (cloCodes ?? []).map((item) => item.trim()).filter(Boolean)
    if (cleanCodes.length > 0) return `Theo CLO (${cleanCodes.join(', ')})`
    if (cloCount > 0) return `Theo CLO (${cloCount} CLO)`
    return 'Theo CLO'
  }
  if (mode === 'SELECTED_POOL') {
    return 'Bộ câu chọn sẵn (ca cũ)'
  }
  return 'Ngân hàng môn'
}

export function sumCountsForDifficulties(
  counts: InClassDifficultyCounts,
  selectedDifficulties: readonly InClassDifficulty[],
): number {
  let sum = 0
  for (const diff of selectedDifficulties) {
    sum += Math.max(0, counts[diff] || 0)
  }
  return sum
}

export interface CloAllocationPreviewItem {
  cloId: string
  cloCode: string
  description: string
  availableInSelectedDifficulties: number
  allocatedCount: number
}

export interface DifficultyAllocationPreviewItem {
  difficulty: InClassDifficulty
  label: string
  availableCount: number
  allocatedCount: number
}

export interface QuestionTypeAllocationPreviewItem {
  questionTypeId: string
  name: string
  archetypeCode: string
  availableInSelectedDifficulties: number
  allocatedCount: number
}

export interface InClassPoolEvaluation {
  isValid: boolean
  totalAvailable: number
  errors: string[]
  cloPreview: CloAllocationPreviewItem[]
  difficultyPreview: DifficultyAllocationPreviewItem[]
  typePreview?: QuestionTypeAllocationPreviewItem[]
}

function distributeBalanced(
  capacities: ReadonlyArray<{ id: string; available: number }>,
  targetTotal: number,
  requireAtLeastOneEach: boolean,
): Map<string, number> {
  const allocation = new Map<string, number>()
  for (const item of capacities) {
    allocation.set(item.id, 0)
  }
  if (targetTotal <= 0 || capacities.length === 0) return allocation

  let remaining = targetTotal

  if (requireAtLeastOneEach) {
    for (const item of capacities) {
      if (remaining <= 0) break
      if (item.available > 0) {
        allocation.set(item.id, 1)
        remaining -= 1
      }
    }
  }

  while (remaining > 0) {
    let progressed = false
    for (const item of capacities) {
      if (remaining <= 0) break
      const current = allocation.get(item.id) ?? 0
      if (current < item.available) {
        allocation.set(item.id, current + 1)
        remaining -= 1
        progressed = true
      }
    }
    if (!progressed) break
  }

  return allocation
}

export function evaluateInClassPoolSelection(params: {
  poolStats: InClassShiftPoolStats | null
  poolMode: InClassCreatePoolMode
  totalQuestionsPerStudent: number
  selectedDifficulties: readonly InClassDifficulty[]
  selectedCloIds: readonly string[]
  typeAllocations?: readonly InClassShiftTypeAllocationInput[]
  selectedQuestionIds?: readonly string[]
  basketQuestionsById?: ReadonlyMap<string, InClassApprovedBasketQuestion>
}): InClassPoolEvaluation {
  const {
    poolStats,
    poolMode,
    totalQuestionsPerStudent,
    selectedDifficulties,
    selectedCloIds,
    typeAllocations = [],
    selectedQuestionIds = [],
    basketQuestionsById,
  } = params

  const errors: string[] = []
  const orderedDiffs = IN_CLASS_DIFFICULTIES.map((item) => item.value).filter((diff) =>
    selectedDifficulties.includes(diff),
  )

  if (
    !Number.isInteger(totalQuestionsPerStudent) ||
    totalQuestionsPerStudent < 1 ||
    totalQuestionsPerStudent > 10
  ) {
    errors.push('Số câu mỗi sinh viên phải là số nguyên từ 1 đến 10.')
  }

  if (orderedDiffs.length === 0) {
    errors.push('Vui lòng chọn ít nhất một mức độ câu hỏi (Dễ, Trung bình hoặc Khó).')
  }

  if (!poolStats) {
    return {
      isValid: false,
      totalAvailable: 0,
      errors,
      cloPreview: [],
      difficultyPreview: [],
    }
  }

  const targetCount = Number.isInteger(totalQuestionsPerStudent)
    ? Math.max(0, Math.min(10, totalQuestionsPerStudent))
    : 0

  if (poolMode === 'ALL_COURSE_BANK') {
    const totalAvailable = sumCountsForDifficulties(poolStats.courseBankCounts, orderedDiffs)
    const zeroDiffs = orderedDiffs.filter(
      (diff) => (poolStats.courseBankCounts[diff] || 0) <= 0,
    )

    if (orderedDiffs.length > 0 && zeroDiffs.length > 0) {
      const missingLabels = zeroDiffs.map(getInClassDifficultyLabel).join(', ')
      errors.push(
        `Thiếu câu hỏi hợp lệ ở mức ${missingLabels} (0 câu đã duyệt trong ngân hàng môn). Không tự bù bằng mức ngoài lựa chọn.`,
      )
    }

    if (orderedDiffs.length > 0 && targetCount >= 1 && totalAvailable < targetCount) {
      const breakdown = orderedDiffs
        .map((diff) => `${getInClassDifficultyLabel(diff)}: ${poolStats.courseBankCounts[diff] || 0}`)
        .join(', ')
      errors.push(
        `Ngân hàng môn không đủ câu hỏi hợp lệ: cần ${targetCount} câu mỗi sinh viên nhưng chỉ có ${totalAvailable} câu (${breakdown}).`,
      )
    }

    const diffAlloc = distributeBalanced(
      orderedDiffs.map((diff) => ({
        id: diff,
        available: Math.max(0, poolStats.courseBankCounts[diff] || 0),
      })),
      Math.min(targetCount, totalAvailable),
      false,
    )

    const difficultyPreview: DifficultyAllocationPreviewItem[] = orderedDiffs.map((diff) => ({
      difficulty: diff,
      label: getInClassDifficultyLabel(diff),
      availableCount: Math.max(0, poolStats.courseBankCounts[diff] || 0),
      allocatedCount: diffAlloc.get(diff) ?? 0,
    }))

    return {
      isValid: errors.length === 0,
      totalAvailable,
      errors,
      cloPreview: [],
      difficultyPreview,
    }
  }

  if (poolMode === 'QUESTION_TYPES') {
    const activeTypesMap = new Map<string, InClassPoolQuestionTypeStats>()
    for (const qt of poolStats.questionTypes ?? []) {
      activeTypesMap.set(qt.questionTypeId, qt)
    }

    const activeAllocations = typeAllocations.filter((item) => item.questionCount > 0)
    if (activeAllocations.length === 0) {
      errors.push('Vui lòng chọn ít nhất một loại câu hỏi (Part 1–2–3) và số bài mỗi loại.')
      return {
        isValid: false,
        totalAvailable: 0,
        errors,
        cloPreview: [],
        difficultyPreview: [],
        typePreview: [],
      }
    }

    const seenTypeIds = new Set<string>()
    let allocatedSum = 0
    const aggregatedByDiff: InClassDifficultyCounts = { easy: 0, medium: 0, hard: 0, total: 0 }
    const typePreview: QuestionTypeAllocationPreviewItem[] = []

    const uniqueSelectedQids = Array.from(
      new Set(selectedQuestionIds.map((id) => id.trim()).filter(Boolean)),
    )
    const useBasket = uniqueSelectedQids.length > 0 && Boolean(basketQuestionsById)

    for (const alloc of activeAllocations) {
      if (seenTypeIds.has(alloc.questionTypeId)) {
        errors.push('Không được cấu hình trùng loại câu hỏi trong cùng một ca.')
        continue
      }
      seenTypeIds.add(alloc.questionTypeId)

      const stat = activeTypesMap.get(alloc.questionTypeId)
      if (!stat) {
        errors.push('Có loại câu hỏi không tồn tại hoặc không thuộc môn học này.')
        continue
      }
      if (isPart4Archetype(stat.archetypeCode)) {
        errors.push(
          `Loại "${stat.name}" thuộc Part 4 (thi thật) và không được phép dùng trong ca kiểm tra trên lớp (MF-05).`,
        )
        continue
      }
      if (!Number.isInteger(alloc.questionCount) || alloc.questionCount < 1 || alloc.questionCount > 10) {
        errors.push(`Số bài cho "${stat.name}" phải là số nguyên từ 1 đến 10.`)
      }
      allocatedSum += Math.max(0, Math.trunc(alloc.questionCount))

      let availableForType: number
      if (useBasket && basketQuestionsById) {
        const basketCounts: InClassDifficultyCounts = { easy: 0, medium: 0, hard: 0, total: 0 }
        for (const qid of uniqueSelectedQids) {
          const q = basketQuestionsById.get(qid)
          if (!q || q.questionTypeId !== alloc.questionTypeId) continue
          if (orderedDiffs.includes(q.difficulty)) {
            basketCounts[q.difficulty] += 1
            basketCounts.total += 1
          }
        }
        availableForType = basketCounts.total
        aggregatedByDiff.easy += basketCounts.easy
        aggregatedByDiff.medium += basketCounts.medium
        aggregatedByDiff.hard += basketCounts.hard
      } else {
        availableForType = sumCountsForDifficulties(stat.counts, orderedDiffs)
        aggregatedByDiff.easy += Math.max(0, stat.counts.easy || 0)
        aggregatedByDiff.medium += Math.max(0, stat.counts.medium || 0)
        aggregatedByDiff.hard += Math.max(0, stat.counts.hard || 0)
      }

      if (orderedDiffs.length > 0 && availableForType < alloc.questionCount) {
        errors.push(
          useBasket
            ? `Giỏ câu hỏi đã chọn cho "${stat.name}" chỉ có ${availableForType} câu hợp lệ, không đủ ${alloc.questionCount} câu.`
            : `Ngân hàng "${stat.name}" không đủ câu đã duyệt: cần ${alloc.questionCount} câu nhưng chỉ có ${availableForType} câu.`,
        )
      }

      typePreview.push({
        questionTypeId: stat.questionTypeId,
        name: stat.name,
        archetypeCode: String(stat.archetypeCode),
        availableInSelectedDifficulties: availableForType,
        allocatedCount: alloc.questionCount,
      })
    }

    if (targetCount >= 1 && allocatedSum !== targetCount) {
      errors.push(
        `Tổng số câu phân bổ theo loại (${allocatedSum}) phải bằng tổng số câu mỗi sinh viên (${targetCount}).`,
      )
    }

    aggregatedByDiff.total = sumCountsForDifficulties(aggregatedByDiff, orderedDiffs)
    const diffAlloc = distributeBalanced(
      orderedDiffs.map((diff) => ({
        id: diff,
        available: aggregatedByDiff[diff],
      })),
      Math.min(targetCount, aggregatedByDiff.total),
      false,
    )

    const difficultyPreview: DifficultyAllocationPreviewItem[] = orderedDiffs.map((diff) => ({
      difficulty: diff,
      label: getInClassDifficultyLabel(diff),
      availableCount: aggregatedByDiff[diff],
      allocatedCount: diffAlloc.get(diff) ?? 0,
    }))

    return {
      isValid: errors.length === 0,
      totalAvailable: aggregatedByDiff.total,
      errors,
      cloPreview: [],
      difficultyPreview,
      typePreview,
    }
  }

  // Chế độ SELECTED_CLOS
  const activeCloMap = new Map<string, InClassCloPoolStat>()
  for (const clo of poolStats.clos) {
    activeCloMap.set(clo.cloId, clo)
  }

  const uniqueCloIds = Array.from(new Set(selectedCloIds.map((id) => id.trim()).filter(Boolean)))
  const chosenClos: InClassCloPoolStat[] = []
  const invalidCloIds: string[] = []
  for (const id of uniqueCloIds) {
    const found = activeCloMap.get(id)
    if (found) chosenClos.push(found)
    else invalidCloIds.push(id)
  }

  if (invalidCloIds.length > 0) {
    errors.push('Có chuẩn đầu ra (CLO) đã chọn không còn hoạt động hoặc không thuộc môn học này.')
  }

  if (chosenClos.length === 0) {
    if (invalidCloIds.length === 0) {
      errors.push('Vui lòng chọn ít nhất một chuẩn đầu ra (CLO) đang hoạt động.')
    }
    return {
      isValid: false,
      totalAvailable: 0,
      errors,
      cloPreview: [],
      difficultyPreview: [],
    }
  }

  if (targetCount >= 1 && chosenClos.length > targetCount) {
    errors.push(
      `Số CLO đã chọn (${chosenClos.length}) không được vượt quá tổng số câu hỏi mỗi sinh viên (${targetCount}).`,
    )
  }

  const aggregatedByDiff: InClassDifficultyCounts = {
    easy: 0,
    medium: 0,
    hard: 0,
    total: 0,
  }
  const emptyClos: string[] = []

  for (const clo of chosenClos) {
    aggregatedByDiff.easy += Math.max(0, clo.counts.easy || 0)
    aggregatedByDiff.medium += Math.max(0, clo.counts.medium || 0)
    aggregatedByDiff.hard += Math.max(0, clo.counts.hard || 0)
    const cloValid = sumCountsForDifficulties(clo.counts, orderedDiffs)
    if (orderedDiffs.length > 0 && cloValid <= 0) {
      emptyClos.push(clo.cloCode)
    }
  }
  aggregatedByDiff.total = sumCountsForDifficulties(aggregatedByDiff, orderedDiffs)

  if (emptyClos.length > 0) {
    const diffText = orderedDiffs.map(getInClassDifficultyLabel).join(', ')
    errors.push(
      `Thiếu câu hỏi hợp lệ ở ${emptyClos.join(', ')} cho mức ${diffText} (0 câu). Hệ thống không tự bù bằng câu ngoài CLO/mức đã chọn.`,
    )
  }

  const zeroDiffsInClos = orderedDiffs.filter((diff) => aggregatedByDiff[diff] <= 0)
  if (orderedDiffs.length > 0 && zeroDiffsInClos.length > 0) {
    const missingDiffLabels = zeroDiffsInClos.map(getInClassDifficultyLabel).join(', ')
    errors.push(
      `Các CLO đã chọn chưa có câu hỏi ở mức ${missingDiffLabels} (0 câu).`,
    )
  }

  if (orderedDiffs.length > 0 && targetCount >= 1 && aggregatedByDiff.total < targetCount) {
    const perCloSummary = chosenClos
      .map((clo) => `${clo.cloCode}: ${sumCountsForDifficulties(clo.counts, orderedDiffs)} câu`)
      .join(', ')
    errors.push(
      `Tổng câu hợp lệ của các CLO đã chọn không đủ: cần ${targetCount} câu mỗi sinh viên nhưng chỉ có ${aggregatedByDiff.total} câu (${perCloSummary}).`,
    )
  }

  const cloAlloc = distributeBalanced(
    chosenClos.map((clo) => ({
      id: clo.cloId,
      available: sumCountsForDifficulties(clo.counts, orderedDiffs),
    })),
    Math.min(targetCount, aggregatedByDiff.total),
    chosenClos.length <= targetCount,
  )

  const diffAlloc = distributeBalanced(
    orderedDiffs.map((diff) => ({
      id: diff,
      available: aggregatedByDiff[diff],
    })),
    Math.min(targetCount, aggregatedByDiff.total),
    false,
  )

  const cloPreview: CloAllocationPreviewItem[] = chosenClos.map((clo) => ({
    cloId: clo.cloId,
    cloCode: clo.cloCode,
    description: clo.description,
    availableInSelectedDifficulties: sumCountsForDifficulties(clo.counts, orderedDiffs),
    allocatedCount: cloAlloc.get(clo.cloId) ?? 0,
  }))

  const difficultyPreview: DifficultyAllocationPreviewItem[] = orderedDiffs.map((diff) => ({
    difficulty: diff,
    label: getInClassDifficultyLabel(diff),
    availableCount: aggregatedByDiff[diff],
    allocatedCount: diffAlloc.get(diff) ?? 0,
  }))

  return {
    isValid: errors.length === 0,
    totalAvailable: aggregatedByDiff.total,
    errors,
    cloPreview,
    difficultyPreview,
  }
}
