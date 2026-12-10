import { useEffect, useRef, useState } from 'react'
import { adminService } from '@/services/admin.service'
import { appealsService } from '@/services/appeals.service'
import { deadLetterQueueService } from '@/services/deadLetterQueue.service'
import { officialExamService } from '@/services/officialExam.service'

const BADGE_POLL_COOLDOWN_MS = 30_000

function isTodayLocal(value?: string | null): boolean {
  if (!value) return false
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return false
  return parsed.toDateString() === new Date().toDateString()
}

export interface OfficerSidebarBadges {
  exams: number
  monitor: number
  hasLiveShifts: boolean
  grades: number
  appeals: number
  dlq: number
}

const EMPTY_OFFICER_BADGES: OfficerSidebarBadges = {
  exams: 0,
  monitor: 0,
  hasLiveShifts: false,
  grades: 0,
  appeals: 0,
  dlq: 0,
}

export function useOfficerSidebarBadges(
  enabled: boolean,
  pathname: string,
): OfficerSidebarBadges {
  const [badges, setBadges] = useState<OfficerSidebarBadges>(EMPTY_OFFICER_BADGES)
  const lastFetchedAtRef = useRef<number>(0)

  useEffect(() => {
    if (!enabled || import.meta.env.MODE === 'test') return
    const now = Date.now()
    if (lastFetchedAtRef.current > 0 && now - lastFetchedAtRef.current < BADGE_POLL_COOLDOWN_MS) {
      return
    }
    let cancelled = false
    lastFetchedAtRef.current = now

    void Promise.allSettled([
      officialExamService.getSessions(),
      officialExamService.getShifts(),
      appealsService.list(),
      deadLetterQueueService.listForExaminationOfficer('pending'),
    ]).then(([sessionsRes, shiftsRes, appealsRes, dlqRes]) => {
      if (cancelled) return
      const sessions = sessionsRes.status === 'fulfilled' ? sessionsRes.value : null
      const shifts = shiftsRes.status === 'fulfilled' ? shiftsRes.value : null
      const appeals = appealsRes.status === 'fulfilled' ? appealsRes.value : null
      const dlqTasks = dlqRes.status === 'fulfilled' ? dlqRes.value : null

      const liveInProgressCount = shifts
        ? shifts.filter((s) => s.status.trim().toLowerCase() === 'in_progress').length
        : 0
      const todayOrLiveCount = shifts
        ? shifts.filter(
            (s) =>
              s.status.trim().toLowerCase() === 'in_progress' ||
              (s.status.trim().toLowerCase() === 'scheduled' && isTodayLocal(s.startTime)),
          ).length
        : 0
      const awaitingPublishCount = shifts
        ? shifts.filter(
            (s) => s.status.trim().toLowerCase() === 'completed' && !s.isGradesPublished,
          ).length
        : 0
      const awaitingAppealsCount = appeals
        ? appeals.filter((appeal) => {
            const st = appeal.status.trim().toUpperCase()
            if (['APPROVED', 'REJECTED', 'CANCELLED'].includes(st)) return false
            return (
              st === 'SUBMITTED_TO_EXAM_OFFICE' ||
              st === 'REGRADED_BY_LECTURER' ||
              !appeal.assignedTo
            )
          }).length
        : 0

      setBadges((prev) => ({
        exams: sessions ? sessions.length : prev.exams,
        monitor: shifts ? todayOrLiveCount : prev.monitor,
        hasLiveShifts: shifts ? liveInProgressCount > 0 : prev.hasLiveShifts,
        grades: shifts ? awaitingPublishCount : prev.grades,
        appeals: appeals ? awaitingAppealsCount : prev.appeals,
        dlq: dlqTasks ? dlqTasks.length : prev.dlq,
      }))
    })

    return () => {
      cancelled = true
    }
  }, [enabled, pathname])

  return enabled && import.meta.env.MODE !== 'test' ? badges : EMPTY_OFFICER_BADGES
}

export interface AdminSidebarBadges {
  unassignedCourses: number
  dlq: number
}

const EMPTY_ADMIN_BADGES: AdminSidebarBadges = {
  unassignedCourses: 0,
  dlq: 0,
}

export function useAdminSidebarBadges(enabled: boolean, pathname: string): AdminSidebarBadges {
  const [badges, setBadges] = useState<AdminSidebarBadges>(EMPTY_ADMIN_BADGES)
  const lastFetchedAtRef = useRef<number>(0)

  useEffect(() => {
    if (!enabled || import.meta.env.MODE === 'test') return
    const now = Date.now()
    if (lastFetchedAtRef.current > 0 && now - lastFetchedAtRef.current < BADGE_POLL_COOLDOWN_MS) {
      return
    }
    let cancelled = false
    lastFetchedAtRef.current = now

    void Promise.allSettled([
      adminService.getCourses(),
      adminService.getRuntimeDiagnostics(),
    ]).then(([coursesRes, diagRes]) => {
      if (cancelled) return
      const courses = coursesRes.status === 'fulfilled' ? coursesRes.value : null
      const diag = diagRes.status === 'fulfilled' ? diagRes.value : null

      const unassignedCount = courses
        ? courses.filter(
            (course) =>
              course.isActive && !course.departmentHeadUserId && !course.departmentHeadName,
          ).length
        : null
      const flows = diag?.deadLetterQueue?.byFlowType
      const adminDlq = flows
        ? (flows.practice ?? 0) + (flows.mockExam ?? 0) + (flows.inClassExam ?? 0)
        : null

      setBadges((prev) => ({
        unassignedCourses: unassignedCount !== null ? unassignedCount : prev.unassignedCourses,
        dlq: adminDlq !== null ? adminDlq : prev.dlq,
      }))
    })

    return () => {
      cancelled = true
    }
  }, [enabled, pathname])

  return enabled && import.meta.env.MODE !== 'test' ? badges : EMPTY_ADMIN_BADGES
}
