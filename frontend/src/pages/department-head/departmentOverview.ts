import apiClient from '@/services/api.client'
import { useEffect, useState } from 'react'
import { bankPapers, isBankPaper, requestKey } from '@/lib/bankRequests'
import { pickCurrentSemester } from '@/lib/semester'
import { classService } from '@/services/class.service'
import { courseCloService } from '@/services/courseClo.service'
import { lecturerAssignmentService } from '@/services/lecturerAssignment.service'
import { examPreparationService } from '@/services/examPreparation.service'
import {
  questionReviewRequestService,
  type ReviewRequest,
} from '@/services/questionReviewRequest.service'
import type { ManagedCloCourse } from '@/types/courseClo.types'
import type { ExamPreparation } from '@/types/examPreparation.types'

export type Task = {
  id: string
  courseId: string
  code: string
  author: string
  submittedAt?: string | null
  pending: number
}
export type DepartmentActivity = {
  id: string
  kind: 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION' | 'BANK' | 'HANDOVER'
  code: string
  courseId: string
  subject: string
  at: string
  count: number
}
type Data = {
  activity: DepartmentActivity[]
  courses: number
  lecturers: number
  semester: string
  preparations: ExamPreparation[]
  questions: Task[]
  papers: Task[]
}
export function timestamp(value?: string | null) {
  const t = Date.parse(value ?? '')
  return Number.isFinite(t) ? t : Infinity
}
function oldest(a: Task, b: Task) {
  return timestamp(a.submittedAt) - timestamp(b.submittedAt)
}

async function questions(signal: AbortSignal) {
  const rows = new Map<string, ReviewRequest>()
  await Promise.all(
    ['PENDING', 'IN_PROGRESS'].map(async (status) => {
      let page = 1
      while (!signal.aborted) {
        const result = await questionReviewRequestService.list({ status, page }, signal)
        for (const row of result.items) if (row.pending > 0) rows.set(row.id, row)
        if (
          !result.items.length ||
          page * (result.pageSize || result.items.length) >= result.totalCount
        )
          break
        page++
      }
    }),
  )
  return Array.from(rows.values(), (r) => ({
    id: r.id,
    courseId: r.courseId,
    code: r.courseCode,
    author: r.lecturerName,
    submittedAt: r.submittedAt,
    pending: r.pending,
  })).sort(oldest)
}

// Limit per-course requests on large departments.
async function collect<T, U>(items: T[], signal: AbortSignal, read: (item: T) => Promise<U[]>) {
  const batches: U[] = []
  for (let i = 0; i < items.length && !signal.aborted; i += 4) {
    const batch = await Promise.all(items.slice(i, i + 4).map(read))
    batches.push(...batch.flat())
  }
  return batches
}
async function papers(courses: ManagedCloCourse[], signal: AbortSignal) {
  const groups = new Map<string, Task>()
  const codes = new Map(courses.map((c) => [c.id, c.code]))
  const sets = await collect(courses, signal, (c) =>
    bankPapers(c.id, signal, 'SUBMITTED_FOR_REVIEW'),
  )
  for (const item of sets) {
    if (!isBankPaper(item) || item.status !== 'SUBMITTED_FOR_REVIEW') continue
    const id = requestKey(item)
    const task = groups.get(id) ?? {
      id,
      courseId: item.courseId,
      code: codes.get(item.courseId) ?? '',
      author: item.createdByName || 'Giảng viên',
      submittedAt: item.submittedAt,
      pending: 0,
    }
    task.pending++
    if (timestamp(item.submittedAt) < timestamp(task.submittedAt))
      task.submittedAt = item.submittedAt
    groups.set(id, task)
  }
  return [...groups.values()].sort(oldest)
}

export function useDepartmentOverview() {
  const [settled, setSettled] = useState(0)
  const [revision, refresh] = useState(0)
  const [data, setData] = useState<Partial<Data>>({})
  const [errors, setErrors] = useState<(keyof Data)[]>([])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    function load<K extends keyof Data>(key: K, promise: Promise<Data[K]>) {
      void promise.then(
        (value) => {
          if (signal.aborted) return
          setData((current) => ({ ...current, [key]: value }))
          if (key === 'questions')
            window.dispatchEvent(
              new CustomEvent('question-queue-updated', { detail: (value as Task[]).length }),
            )
          if (key === 'papers')
            window.dispatchEvent(
              new CustomEvent('exam-bank-updated', { detail: (value as Task[]).length }),
            )
        },
        () => {
          if (!signal.aborted) setErrors((current) => [...current, key])
        },
      ).finally(() => {
        if (!signal.aborted) setSettled(count => count + 1)
      })
    }
    const semester = classService.listSemesters().then((rows) => {
      const term = pickCurrentSemester(rows)
      if (!term) throw new Error('Chưa có học kỳ')
      return term
    })
    const courses = courseCloService.getManagedCourses()
    load(
      'semester',
      semester.then((term) => term.code),
    )
    load(
      'courses',
      courses.then((rows) => rows.length),
    )
    load(
      'activity',
      apiClient
        .get<DepartmentActivity[]>('/department-head/recent-activity', { signal })
        .then((response) => response.data),
    )
    load('questions', questions(signal))
    load(
      'papers',
      courses.then((rows) => papers(rows, signal)),
    )
    load(
      'preparations',
      Promise.all([semester, examPreparationService.list(undefined, signal)]).then(([term, rows]) =>
        rows
          .filter((r) => r.semesterId === term.id)
          .sort((a, b) => timestamp(a.deadline) - timestamp(b.deadline)),
      ),
    )
    load(
      'lecturers',
      Promise.all([semester, courses, lecturerAssignmentService.offerings(signal)]).then(
        async ([term, managed, rows]) => {
          const ids = new Set(managed.map((c) => c.id))
          const offerings = rows.filter(
            (r) => r.isOfferingEnabled && r.semesterId === term.id && ids.has(r.courseId),
          )
          const people = await collect(offerings, signal, (r) =>
            lecturerAssignmentService.assignments(r.courseOfferingId, signal),
          )
          return new Set(people.filter((p) => p.isActive).map((p) => p.lecturerId)).size
        },
      ),
    )
    return () => controller.abort()
  }, [revision])
  const busy = settled < 7
  function reload() {
    setSettled(0)
    setErrors([])
    refresh((v) => v + 1)
  }
  return { data, errors, busy, reload }
}
