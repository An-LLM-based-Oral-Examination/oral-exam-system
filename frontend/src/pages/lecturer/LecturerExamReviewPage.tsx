import { ClipboardCheck, FileCheck2 } from 'lucide-react'
import { officialExamService } from '@/services/officialExam.service'
import type { OfficialExamSession } from '@/types/officialExam.types'
import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ds } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { AppealManagementPage } from './AppealManagementPage'
import { AuditShiftList } from './AuditShiftList'
import { AuditEvidencePage } from './AuditEvidencePage'

export function LecturerExamReviewPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const active = location.pathname.startsWith(ROUTE_PATHS.lecturer.appeals) ? 'appeals' : 'audit'
  const [auditCount, setAuditCount] = useState<number>()
  const [appealCount, setAppealCount] = useState<number>()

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
    return <Navigate replace to={`${ROUTE_PATHS.lecturer.audit}/${encodeURIComponent(legacyShiftId)}`} />
  }

  return (
    <div className="space-y-4">
      <section className={ds.section}>
        <SectionHeader icon={FileCheck2} title="Công tác chấm thi"
          hint="Kiểm tra điểm từng bài theo ca thi và chấm lại bài theo đơn phúc khảo." />
        <div className="px-4 py-3 sm:px-5">
          <StatusTabs label="Hậu kiểm và phúc khảo" value={active} variant="pills"
            className="grid w-full grid-cols-2 border-[#9EB7D2] bg-white [&>button]:h-10 [&>button]:justify-center [&>button]:gap-2 [&>button]:rounded-[14px] [&>button]:px-1 [&>button]:text-sm [&>button]:font-bold sm:[&>button]:text-[15px] [&>button[aria-selected=true]]:bg-none [&>button[aria-selected=true]]:bg-[#1C4D8D] [&>button[aria-selected=false]:hover]:bg-[#F4FBFD]"
            options={[
              { value: 'audit', label: <><FileCheck2 className="size-4" aria-hidden="true" /> Hậu kiểm theo ca</>, count: auditCount },
              { value: 'appeals', label: <><ClipboardCheck className="size-4" aria-hidden="true" /> Chấm phúc khảo</>, count: appealCount },
            ]}
            onChange={(tab) => { if (tab !== active) navigate({ pathname: ROUTE_PATHS.lecturer[tab], search: location.search }) }} />
        </div>
      </section>
      <AuditShiftList sessions={sessions} active={active === 'audit'} onWorkCount={setAuditCount} />
      <AppealManagementPage sessions={sessions} workspaceActive={active === 'appeals'} onWorkCount={setAppealCount} />
    </div>
  )
}
