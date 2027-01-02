import { describe, it, expect } from 'vitest'
import { bankRequests } from './bankRequests'
import type {
  ExamSetBankItemDto as Paper,
  CourseAuthoringAssignmentDto as Assignment,
} from '@/types/mf04V3.types'

const paper = (id: string, status: string, extra: Partial<Paper> = {}) =>
  ({
    id,
    status,
    createdBy: 'teacher',
    structureId: 'v1',
    courseId: 'course',
    ...extra,
  }) as Paper
const assignment = (extra: Partial<Assignment> = {}) =>
  ({
    id: 'a',
    courseId: 'course',
    setCount: 3,
    draft: 0,
    rejected: 0,
    approved: 0,
    needsRevision: 0,
    pending: 0,
    ...extra,
  }) as Assignment
describe('Bổ sung kho đề', () => {
  it('keeps a single assignment across submissions and excludes drafts and session papers', () => {
    const rows = bankRequests(
      [assignment({ pending: 1, approved: 1, rejected: 1 })],
      [
        paper('a1', 'SUBMITTED_FOR_REVIEW', { assignmentId: 'a' }),
        paper('a2', 'OFFICIAL', { assignmentId: 'a' }),
        paper('a3', 'REJECTED', { assignmentId: 'a' }),
        paper('a4', 'DRAFT', { assignmentId: 'a' }),
        paper('s', 'OFFICIAL', { assignmentId: 'shift', isSessionAssignment: true }),
        paper('d', 'DRAFT'),
        paper('z', 'REJECTED', { isSampleSet: true }),
      ],
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ state: 'pending', progress: 1, total: 3 })
    expect(rows[0].sets.map((p) => p.id)).toEqual(['a1', 'a2', 'a3'])
  })
  it('requires a replacement only for assigned papers', () => {
    expect(bankRequests([assignment({ approved: 2, rejected: 1 })], [])[0].state).toBe('revision')
    const group = { submissionBatchId: 'batch' }
    const rows = bankRequests([], [paper('1', 'OFFICIAL', group), paper('2', 'REJECTED', group)])
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({
      state: 'processed',
      label: 'Đã xử lý',
      progress: 2,
      total: 2,
      approved: 1,
      rejected: 1,
    })
    expect(bankRequests([], [paper('1', 'NEEDS_REVISION', group)])[0].state).toBe('processed')
    expect(bankRequests([assignment({ hasReturnedPapers: true })], [])[0].state).toBe('revision')
    expect(bankRequests([assignment({ readyDraftCount: 4 })], [])[0]).toMatchObject({
      progress: 3, spare: 1,
    })
  })
  it.each(['OFFICIAL', 'REJECTED'])('marks fully reviewed independent batches as processed (%s)', status => {
    const group = { submissionBatchId: 'batch' }
    const [row] = bankRequests([], [paper('1', status, group), paper('2', status, group)])
    expect(row).toMatchObject({ state: 'processed', progress: 2, total: 2 })
    expect(row.sets.map(p => p.status)).toEqual([status, status])
  })
  it('does not merge legacy, unrelated authors, frameworks or separate batches', () => {
    const row = (id: string, extra: Partial<Paper>) =>
      paper(id, 'SUBMITTED_FOR_REVIEW', { submissionBatchId: 'a', ...extra })
    expect(
      bankRequests(
        [],
        [
          row('1', {}),
          row('2', { createdBy: 'other' }),
          row('3', { structureId: 'v2' }),
          row('4', { submissionBatchId: 'b' }),
          row('5', { submissionBatchId: null }),
          row('6', { submissionBatchId: null }),
        ],
      ),
    ).toHaveLength(6)
  })
  it('counts an assignment before submission and completes it once approved', () => {
    expect(bankRequests([assignment({ draft: 3, readyDraftCount: 2 })], [])[0]).toMatchObject({
      state: 'draft',
      progress: 2,
    })
    expect(bankRequests([assignment({ approved: 3, rejected: 1 })], [])[0]).toMatchObject({
      state: 'done',
      progress: 3,
    })
  })
})
