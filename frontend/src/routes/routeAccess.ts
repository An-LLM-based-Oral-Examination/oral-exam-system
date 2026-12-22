import type { UserRole } from '@/types/auth.types'

export type CanonicalRole =
  'Student' | 'Instructor' | 'DepartmentHead' | 'ExaminationOfficer' | 'Proctor' | 'Admin'

export const PORTAL_HOME_BY_ROLE: Record<CanonicalRole, string> = {
  Student: '/student/overview',
  Instructor: '/lecturer/dashboard',
  DepartmentHead: '/department-head/dashboard',
  ExaminationOfficer: '/examination-officer/dashboard',
  Proctor: '/proctor',
  Admin: '/admin/dashboard',
}

const PORTAL_PREFIXES: Record<string, UserRole[]> = {
  '/lecturer': ['Instructor'],
  '/department-head': ['DepartmentHead'],
  '/examination-officer': ['ExaminationOfficer'],
  '/admin': ['Admin'],
  '/proctor': ['Proctor', 'Instructor'],
  '/student': ['Student'],
  '/practice': ['Student'],
  '/mock-exam': ['Student'],
  '/exam': ['Student'],

  '/in-class-exam': ['Student'],
  '/classes': ['Student'],
}

const DISABLED_ROLE_SUBROUTES = [
  '/lecturer/dlq',
  '/department-head/appeals',
  '/examination-officer/ai-calibration',
] as const

const LEGACY_PREFIXES: Record<string, UserRole[]> = {
  '/question-bank/create': ['Instructor'],
  '/lecturer/classes': ['Instructor'],
  '/lecturer/audit': ['Instructor'],
  '/question-bank': ['Instructor', 'DepartmentHead'],
  '/in-class-shifts': ['Instructor'],
  '/official-exams/manage': ['ExaminationOfficer'],
  '/appeals': ['Instructor', 'ExaminationOfficer'],
  '/dlq': ['ExaminationOfficer', 'Admin'],
  '/department/clos': ['DepartmentHead'],
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

export function canonicalRole(role: UserRole | unknown): CanonicalRole | null {
  if (role === 'Student' || role === 'student') return 'Student'
  if (role === 'Instructor' || role === 'Lecturer' || role === 'lecturer') return 'Instructor'
  if (role === 'DepartmentHead' || role === 'department_head') return 'DepartmentHead'
  if (role === 'ExaminationOfficer' || role === 'examination_officer') return 'ExaminationOfficer'
  if (role === 'Proctor' || role === 'proctor') return 'Proctor'
  if (role === 'Admin' || role === 'admin') return 'Admin'
  return null
}

export function getRoleHomePath(role: UserRole): string {
  const normalizedRole = canonicalRole(role)
  return normalizedRole ? PORTAL_HOME_BY_ROLE[normalizedRole] : '/unauthorized'
}

export function isRouteAllowedForRole(role: UserRole, pathname: string): boolean {
  const normalizedRole = canonicalRole(role)
  if (!normalizedRole) return false
  if (DISABLED_ROLE_SUBROUTES.some((prefix) => matchesPrefix(pathname, prefix))) return false
  const portalRule = Object.entries(PORTAL_PREFIXES).find(([prefix]) =>
    matchesPrefix(pathname, prefix),
  )
  if (portalRule) return portalRule[1].includes(normalizedRole)

  const legacyRule = Object.entries(LEGACY_PREFIXES).find(([prefix]) =>
    matchesPrefix(pathname, prefix),
  )
  if (legacyRule) return legacyRule[1].includes(normalizedRole)

  if (pathname === '/profile' || matchesPrefix(pathname, '/verify/grades')) return true
  return pathname === '/' || pathname === '/change-password' || pathname === '/unauthorized'
}
