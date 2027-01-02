import type {
  CourseAuthoringAssignmentDto as Assignment,
  ExamSetBankItemDto as Paper,
} from '@/types/mf04V3.types'
import { examSetBankService } from '@/services/examSetBank.service'

export const bankStates = [
  { value: 'draft', label: 'Đã giao', dotClass: 'bg-blue-500' },
  { value: 'pending', label: 'Chờ duyệt', dotClass: 'bg-amber-500' },
  { value: 'revision', label: 'Cần bổ sung', dotClass: 'bg-rose-500' },
  { value: 'done', label: 'Hoàn thành', dotClass: 'bg-emerald-600' },
  { value: 'processed', label: 'Đã xử lý', dotClass: 'bg-sky-600' },
  { value: 'all', label: 'Tất cả', dotClass: 'bg-slate-500' },
]
export const isApproved = (p: Paper) => ['OFFICIAL', 'HANDED_OVER'].includes(p.status)
export const isBankPaper = (p: Paper) =>
  !p.isSampleSet && p.isActive !== false && !p.isSessionAssignment && p.status !== 'DRAFT'
export function requestKey(p: Paper) {
  return (
    p.assignmentId ||
    (p.submissionBatchId && p.createdBy
      ? [p.courseId, p.createdBy, p.structureId, p.submissionBatchId].join(':')
      : p.id)
  )
}

export function bankRequests(assignments: Assignment[], papers: Paper[]) {
  const assigned = new Map(assignments.filter((a) => !a.sessionId).map((a) => [a.id, a]))
  const groups = new Map<string, Paper[]>()
  for (const a of assigned.values()) groups.set(a.id, [])
  for (const p of papers) {
    if (!isBankPaper(p) || (p.assignmentId && !assigned.has(p.assignmentId))) continue
    const key = requestKey(p)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key)!.push(p)
  }
  return Array.from(groups, ([id, sets]) => {
    const a = assigned.get(id)
    const first = sets[0]
    const total = a?.setCount ?? sets.length
    const pending = a?.pending ?? sets.filter((p) => p.status === 'SUBMITTED_FOR_REVIEW').length
    const approved = a?.approved ?? sets.filter(isApproved).length
    const revision = a?.needsRevision ?? sets.filter((p) => p.status === 'NEEDS_REVISION').length
    const rejected = a?.rejected ?? sets.filter((p) => p.status === 'REJECTED').length
    const state = pending
      ? 'pending'
      : a && approved >= total
        ? 'done'
        : a && (revision || approved || rejected || a.hasReturnedPapers)
          ? 'revision'
          : a
            ? 'draft'
            : 'processed'
    const progress =
      state === 'draft'
        ? (a?.readyDraftCount ?? a?.draft ?? 0)
        : a
          ? approved
          : approved + rejected + revision
    const label =
      state === 'draft'
        ? a?.readyDraftCount == null
          ? 'Bản nháp'
          : 'Đã soạn'
        : a
          ? 'Đã duyệt'
          : 'Đã xử lý'
    return {
      id,
      assignment: a,
      sets,
      courseId: a?.courseId ?? first.courseId,
      author: a?.lecturerName ?? first?.createdByName ?? 'Giảng viên',
      version: a?.structureVersion ?? first?.structureVersion,
      structureId: a?.structureId ?? first?.structureId,
      name: a?.structureName || first?.structureName || 'Khung đề',
      sent: sets
        .map((p) => p.submittedAt)
        .filter((v): v is string => !!v)
        .sort()
        .at(-1),
      total,
      pending,
      approved,
      revision,
      rejected,
      state,
      progress: Math.min(progress, total),
      spare: Math.max(0, approved + pending + (a?.readyDraftCount ?? 0) - total),
      label,
    }
  })
}
export type BankRequest = ReturnType<typeof bankRequests>[number]

// Collect every page before grouping. A single assignment can span several API pages.
export async function bankPapers(courseId: string, signal: AbortSignal, status?: string) {
  const rows: Paper[] = []
  let pageNumber = 1
  while (!signal.aborted) {
    const page = await examSetBankService.list(
      courseId,
      { pageNumber, pageSize: 100, status },
      signal,
    )
    rows.push(...page.items)
    if (!page.items.length || pageNumber >= (page.totalPages || 1)) break
    pageNumber++
  }
  return rows
}

export async function pendingBankCount(ids: string[], signal: AbortSignal) {
  const rows = await Promise.all(ids.map((id) => bankPapers(id, signal, 'SUBMITTED_FOR_REVIEW')))
  return new Set(
    rows
      .flat()
      .filter((p) => isBankPaper(p) && p.status === 'SUBMITTED_FOR_REVIEW')
      .map(requestKey),
  ).size
}
