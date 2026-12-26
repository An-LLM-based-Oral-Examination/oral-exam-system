import { describe, expect, it } from 'vitest'
import { getRoleHomePath, isRouteAllowedForRole } from '@/routes/routeAccess'
import type { UserRole } from '@/types/auth.types'

describe('role route matrix', () => {
  const homes: Array<[UserRole, string]> = [
    ['Student', '/student/overview'],
    ['Instructor', '/lecturer/dashboard'],
    ['DepartmentHead', '/department-head/dashboard'],
    ['ExaminationOfficer', '/examination-officer/dashboard'],
    ['Admin', '/admin/dashboard'],
    ['Proctor', '/proctor'],
  ]

  it.each(homes)('redirects %s to its own portal', (role, expectedPath) => {
    expect(getRoleHomePath(role)).toBe(expectedPath)
  })

  const allowed: Array<[UserRole, string]> = [
    ['Instructor', '/lecturer/classes'],
    ['Instructor', '/proctor'],
    ['Instructor', '/proctor/attendance'],
    ['DepartmentHead', '/department-head/question-review'],
    ['DepartmentHead', '/department-head/ai-calibration'],
    ['ExaminationOfficer', '/examination-officer/exams/123'],
    ['Admin', '/admin/dashboard'],
    ['Admin', '/admin/ai-calibration'],
    ['Admin', '/admin/users'],
    ['Admin', '/admin/semesters'],
    ['Admin', '/admin/courses'],
    ['Admin', '/admin/configs'],
    ['Admin', '/admin/notifications'],
    ['Admin', '/admin/audit-logs'],
    ['Admin', '/admin/dlq'],
    ['admin', '/admin/users'],
    ['ExaminationOfficer', '/official-exams/manage'],
    ['DepartmentHead', '/question-bank'],
    ['Student', '/practice/session'],
    ['Admin', '/dlq'],
    ['Student', '/profile'],
    ['Instructor', '/profile'],
    ['DepartmentHead', '/profile'],
    ['ExaminationOfficer', '/profile'],
    ['Proctor', '/profile'],
    ['Admin', '/profile'],
    ['Student', '/verify/grades'],
    ['Student', '/verify/grades/abc123'],
    ['ExaminationOfficer', '/verify/grades/abc123'],
    ['Proctor', '/verify/grades/abc123'],
  ]

  it.each(allowed)('allows %s to access %s', (role, pathname) => {
    expect(isRouteAllowedForRole(role, pathname)).toBe(true)
  })

  const forbidden: Array<[UserRole, string]> = [
    ['Instructor', '/admin/users'],
    ['Instructor', '/examination-officer/exams'],
    ['Instructor', '/lecturer/dlq'],
    ['Instructor', '/dlq'],
    ['DepartmentHead', '/lecturer/classes'],
    ['DepartmentHead', '/examination-officer/dlq'],
    ['DepartmentHead', '/department-head/appeals'],
    ['DepartmentHead', '/appeals'],
    ['ExaminationOfficer', '/lecturer/audit'],
    ['ExaminationOfficer', '/admin/dashboard'],
    ['ExaminationOfficer', '/admin/dlq'],
    ['DepartmentHead', '/admin/users'],
    ['Student', '/admin/audit-logs'],
    ['Admin', '/lecturer/classes'],
    ['Admin', '/examination-officer/exams'],
    ['DepartmentHead', '/question-bank/create'],
    ['Admin', '/appeals'],
    ['Student', '/lecturer/dashboard'],
    ['Proctor', '/student/overview'],
    ['Proctor', '/lecturer/dashboard'],
    ['Proctor', '/department-head/dashboard'],
    ['Proctor', '/examination-officer/dashboard'],
    ['Proctor', '/admin/dashboard'],
    ['Student', '/department-head/dashboard'],
    ['Student', '/examination-officer/dashboard'],
    ['Student', '/proctor/attendance'],
    ['Student', '/admin/dashboard'],
    ['Student', '/admin/ai-calibration'],
    ['Student', '/department-head/ai-calibration'],
    ['Student', '/examination-officer/ai-calibration'],
    ['Instructor', '/admin/ai-calibration'],
    ['Instructor', '/department-head/ai-calibration'],
    ['Instructor', '/examination-officer/ai-calibration'],
    ['Proctor', '/admin/ai-calibration'],
    ['Proctor', '/department-head/ai-calibration'],
    ['Proctor', '/examination-officer/ai-calibration'],
    ['DepartmentHead', '/admin/ai-calibration'],
    ['DepartmentHead', '/examination-officer/ai-calibration'],
    ['ExaminationOfficer', '/department-head/ai-calibration'],
    ['ExaminationOfficer', '/admin/ai-calibration'],
    ['ExaminationOfficer', '/examination-officer/ai-calibration'],
    ['Admin', '/department-head/ai-calibration'],
    ['Admin', '/examination-officer/ai-calibration'],
  ]

  it.each(forbidden)('denies %s from %s', (role, pathname) => {
    expect(isRouteAllowedForRole(role, pathname)).toBe(false)
  })

  it('never grants an unknown role the Admin portal by default', () => {
    expect(isRouteAllowedForRole('UnknownRole' as UserRole, '/admin/dashboard')).toBe(false)
  })

  it.each([
    ['/admin-malicious', 'Admin'],
    ['/lecturer-fake', 'Instructor'],
    ['/studentx', 'Student'],
    ['/examination-officer-malicious', 'ExaminationOfficer'],
    ['/verify/grades-malicious', 'Student'],
  ] as Array<[string, UserRole]>)('does not treat %s as a protected namespace prefix', (path, role) => {
    expect(isRouteAllowedForRole(role, path)).toBe(false)
  })
})
