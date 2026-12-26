import { useWorkspaceNavigation } from '@/components/layout/WorkspaceNavigation'
import { useAuth } from '@/hooks/useAuth'
import { canonicalRole } from '@/routes/routeAccess'
import { officialExamService } from '@/services/officialExam.service'
import type { OfficialExamSession } from '@/types/officialExam.types'
import { useEffect, useState } from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { AppealManagementPage } from './AppealManagementPage'
import { AuditShiftList } from './AuditShiftList'
import { AuditEvidencePage } from './AuditEvidencePage'

const ignoreCount = () => undefined

export function LecturerExamReviewPage() {
  const { user } = useAuth()
  const isDepartmentHead = canonicalRole(user?.role) === 'DepartmentHead'
  const auditBasePath = isDepartmentHead ? ROUTE_PATHS.departmentHead.audit : ROUTE_PATHS.lecturer.audit
  const location = useLocation()
  const navigation = useWorkspaceNavigation()
  const active = !isDepartmentHead && location.pathname.startsWith(ROUTE_PATHS.lecturer.appeals) ? 'appeals' : 'audit'
  const { shiftId } = useParams<{ shiftId: string }>()
  const [sessions, setSessions] = useState<OfficialExamSession[]>([])
  useEffect(() => {
    if (shiftId || typeof officialExamService.getSessions !== 'function') return
    const controller = new AbortController()
    void officialExamService.getSessions({}, controller.signal).then((items) => {
      if (!controller.signal.aborted) setSessions(items)
    }).catch(() => {
      if (!controller.signal.aborted) setSessions([])
    })
    return () => controller.abort()
  }, [shiftId])

  const legacyShiftId = new URLSearchParams(location.search).get('shiftId')
  if (shiftId) return <AuditEvidencePage key={shiftId} detailShiftId={shiftId} />
  if (active === 'audit' && legacyShiftId) {
    return <Navigate replace to={`${auditBasePath}/${encodeURIComponent(legacyShiftId)}`} />
  }

  return (
    <div className="space-y-4">
      <AuditShiftList sessions={sessions} active={active === 'audit'} onWorkCount={navigation?.setAudit ?? ignoreCount} />
      {!isDepartmentHead && (
        <AppealManagementPage sessions={sessions} workspaceActive={active === 'appeals'} onWorkCount={navigation?.setAppeals} />
      )}
    </div>
  )
}
