import { pendingBankCount } from '@/lib/bankRequests'
import { courseCloService } from '@/services/courseClo.service'
import apiClient from '@/services/api.client'
import { inClassShiftService } from '@/services/inClassShift.service'
import { canJoinStudentShift, officialTicketStatus, readOfficialTickets } from '@/lib/studentExamSchedule'
import { useEffect, useState } from 'react'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { appealsService } from '@/services/appeals.service'
import { officialExamService } from '@/services/officialExam.service'
import { questionReviewRequestService } from '@/services/questionReviewRequest.service'
import { questionService } from '@/services/question.service'
import { useWorkspaceNavigation } from './WorkspaceNavigation'

export function useWorkBadges(role: string | null, userId: string | undefined, pathname: string): Record<string, number | undefined> {
  const { audit, appeals, authoring, preparation, setAudit, setAppeals, revision } = useWorkspaceNavigation() ?? {}
  const departmentDashboard = pathname === ROUTE_PATHS.departmentHead.dashboard
  const [bank, setBank] = useState<number>()
  useEffect(() => {
    if (role !== 'DepartmentHead' || !userId) return
    const controller = new AbortController()
    const { signal } = controller
    function update(event: Event) {
      controller.abort()
      setBank((event as CustomEvent<number>).detail)
    }
    window.addEventListener('exam-bank-updated', update)
    if (!departmentDashboard) void courseCloService.getManagedCourses().then(async courses => {
      if (signal.aborted) return
      const count = await pendingBankCount(courses.map(c => c.id), signal)
      if (!signal.aborted) setBank(count)
    }).catch(() => {})
    return () => {
      controller.abort()
      window.removeEventListener('exam-bank-updated', update)
    }
  }, [role, userId, revision, departmentDashboard])
  const [pending, setPending] = useState<number>()
  const [revisionNeeded, setRevisionNeeded] = useState<number>()
  const [studentCounts, setStudentCounts] = useState<{ userId: string; classes?: number; exams?: number }>()
  const studentPage = role === 'Student' ? pathname : undefined
  useEffect(() => {
    if (!studentPage || !userId) return
    const controller = new AbortController()
    const { signal } = controller
    const refresh = async () => {
      const [classes, exams] = await Promise.allSettled([
        inClassShiftService.listStudentShifts(),
        apiClient.get<unknown>('/student/dashboard', { signal }),
      ])
      if (signal.aborted) return
      const now = Date.now()
      const tickets = exams.status === 'fulfilled' ? readOfficialTickets(exams.value.data) : []
      const active = tickets.filter(ticket => {
        const status = officialTicketStatus(ticket, now)
        return status === 'upcoming' || status === 'live'
      })
      setStudentCounts({
        userId,
        classes: classes.status === 'fulfilled' ? classes.value.filter(canJoinStudentShift).length : undefined,
        exams: exams.status === 'fulfilled' ? new Set(active.map(t => t.shiftId || t.ticketId)).size : undefined,
      })
    }
    void refresh()
    const timer = window.setInterval(() => {
      if (!document.hidden) void refresh()
    }, 60000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [studentPage, userId])
  const inReview = pathname === ROUTE_PATHS.lecturer.audit || pathname.startsWith(ROUTE_PATHS.lecturer.appeals)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    if (role === 'DepartmentHead' && departmentDashboard) {
      const update = (event: Event) => setPending((event as CustomEvent<number>).detail)
      window.addEventListener('question-queue-updated', update)
      return () => window.removeEventListener('question-queue-updated', update)
    }
    if (role === 'DepartmentHead') {
      void Promise.all(['PENDING', 'IN_PROGRESS'].map(status =>
        questionReviewRequestService.list({ status, page: 1 }, signal)
      )).then(rows => {
        if (!signal.aborted) setPending(rows.reduce((sum, row) => sum + row.totalCount, 0))
      }).catch(() => {})
    }
    if (role === 'Instructor' && userId) {
      void questionService.getQuestions({
        submittedBy: userId,
        usageScope: 'practice',
        approvalStatus: 'NEEDS_REVISION',
        pageNumber: 1,
        pageSize: 1,
      }).then(result => {
        if (!signal.aborted) setRevisionNeeded(result.totalCount)
      }).catch(() => {})
    }
    if (role === 'Instructor' && userId && !inReview && setAudit && setAppeals) {
      void officialExamService.getShifts({ examinerUserId: userId }, signal).then(rows => {
        if (!signal.aborted) setAudit(rows.filter(row => ['completed', 'closed', 'finalized'].includes(row.status.trim().toLowerCase()) && !row.isGradesPublished && !row.gradingFinalizedAt).length)
      }).catch(() => {})
      void appealsService.list({}).then(rows => {
        if (!signal.aborted) setAppeals(rows.filter(row => row.status.toUpperCase() === 'ASSIGNED_TO_LECTURER' && (!row.assignedTo || row.assignedTo === userId)).length)
      }).catch(() => {})
    }
    return () => controller.abort()
  }, [role, userId, inReview, departmentDashboard, revision, setAudit, setAppeals])
  return {
    '/classes': studentPage && studentCounts?.userId === userId ? studentCounts?.classes : undefined,
    '/exam': studentPage && studentCounts?.userId === userId ? studentCounts?.exams : undefined,
    [ROUTE_PATHS.lecturer.questionBank]: role === 'Instructor' ? revisionNeeded : undefined,
    '/lecturer/exam-authoring': authoring,
    [ROUTE_PATHS.lecturer.audit]: audit,
    [ROUTE_PATHS.lecturer.appeals]: appeals,
    [ROUTE_PATHS.departmentHead.questionReview]: pending,
    '/department-head/exam-structures?view=bank': role === 'DepartmentHead' ? bank : undefined,
    '/department-head/exam-structures': role === 'DepartmentHead' ? preparation : undefined,
  }
}
