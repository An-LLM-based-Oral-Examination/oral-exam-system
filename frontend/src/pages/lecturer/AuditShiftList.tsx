import { Eye, CalendarClock, ClipboardCheck, MapPin } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { EmptyState } from '@/components/common/EmptyState'
import { RowListPagination } from '@/components/common/ListPagination'
import { RefreshButton } from '@/components/common/RefreshButton'
import { reviewCourseFilter } from './reviewCourseFilter'
import { ReviewHeaderFilters } from './ReviewListFilters'
import { SectionListError, SectionListLoading } from '@/components/common/SectionListState'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ds, SECTION_LIST_PAGE_SIZE } from '@/design/system'
import { SectionHeader } from '@/design/ui'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { canonicalRole } from '@/routes/routeAccess'
import { ROUTE_PATHS } from '@/routes/routePaths'
import { officialExamService } from '@/services/officialExam.service'
import type { ExamShift, OfficialExamSession } from '@/types/officialExam.types'
import { countPendingAuditTickets, formatAuditShiftWindow, getShiftAuditPriority, getShiftStatusBadgeMeta } from './auditStatus'

type ShiftFilter = 'all' | 'attention' | 'reviewed' | 'published'

const endedStatuses = new Set(['completed', 'closed', 'finalized', 'published'])

const published = (shift: ExamShift) => shift.isGradesPublished || shift.status.trim().toLowerCase() === 'published'
const reviewed = (shift: ExamShift) => !published(shift) && Boolean(shift.gradingFinalizedAt)
const needsAttention = (shift: ExamShift) => !published(shift) && !shift.gradingFinalizedAt

export function AuditShiftList({ active, onWorkCount, sessions }: { sessions: OfficialExamSession[]; active: boolean; onWorkCount: (count: number | undefined) => void }) {
  const { user } = useAuth()
  const isDepartmentHead = canonicalRole(user?.role) === 'DepartmentHead'
  const auditBasePath = isDepartmentHead ? ROUTE_PATHS.departmentHead.audit : ROUTE_PATHS.lecturer.audit
  const [shifts, setShifts] = useState<ExamShift[]>([])
  const [course, setCourse] = useState('ALL')
  const [allLockedIds, setAllLockedIds] = useState<Set<string>>(new Set())
  const [counts, setCounts] = useState<Record<string, number | null>>({})
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [reload, setReload] = useState(0)
  const [filter, setFilter] = useState<ShiftFilter>('attention')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      setLoading(true)
      setFailed(false)
      setCounts({})
      setAllLockedIds(new Set())
      onWorkCount(undefined)
      try {
        const assigned = await officialExamService.getShifts(
          isDepartmentHead ? {} : { examinerUserId: user?.id },
          signal,
        )
        if (signal.aborted) return
        const list = assigned.filter((shift) => endedStatuses.has(shift.status.trim().toLowerCase()))
        setShifts(list)
        onWorkCount(list.filter(needsAttention).length)
        setLoading(false)
        const allLocked = new Set<string>()
        const nextCounts: Record<string, number | null> = {}
        for (let start = 0; start < list.length && !signal.aborted; start += 4) {
          const batch = await Promise.all(list.slice(start, start + 4).map(async (shift) => {
            if (published(shift) || shift.gradingFinalizedAt) {
              return [shift.id, 0] as const
            }
            try {
              const evidence = await officialExamService.getAuditEvidence(shift.id, signal)
              if (evidence.length && evidence.every((item) => item.isLocked)) allLocked.add(shift.id)
              return [shift.id, countPendingAuditTickets(evidence, shift)] as const
            } catch {
              return [shift.id, null] as const
            }
          }))
          if (signal.aborted) return
          Object.assign(nextCounts, Object.fromEntries(batch))
          setAllLockedIds(new Set(allLocked))
          setCounts({ ...nextCounts })
        }
      } catch {
        if (!signal.aborted) setFailed(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [isDepartmentHead, onWorkCount, reload, user?.id])

  if (!active) return null
  const sessionsById = new Map(sessions.map((session) => [session.id, session]))
  const sessionIds = new Set(shifts.map((shift) => shift.sessionId))
  const available = sessions.filter((session) => sessionIds.has(session.id))
  const { options: courseOptions, selectedCourse } = reviewCourseFilter(available, course)
  const query = search.trim().toLocaleLowerCase('vi-VN')
  const searched = shifts.filter((shift) => {
    const session = sessionsById.get(shift.sessionId)
    if (selectedCourse !== 'ALL' && session?.courseId !== selectedCourse) return false
    return [shift.shiftName, shift.roomLab, session?.courseCode, session?.courseName, session?.title]
      .join(' ').toLocaleLowerCase('vi-VN').includes(query)
  })
  const matches = { attention: needsAttention, reviewed, published }
  const filtered = searched.filter((shift) => filter === 'all' || matches[filter](shift))
    .sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) ||
      getShiftAuditPriority(a) - getShiftAuditPriority(b) || Date.parse(b.startTime) - Date.parse(a.startTime))
  const pageCount = Math.max(1, Math.ceil(filtered.length / SECTION_LIST_PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)

  return (
    <section className={ds.section}>
      <SectionHeader icon={ClipboardCheck} title={isDepartmentHead ? 'Ca thi thuộc môn phụ trách' : 'Ca thi được phân công'} badge={`${filtered.length} ca`}
        hint="Chọn ca thi đã kết thúc để xem bài làm và thực hiện hậu kiểm."
        action={<ReviewHeaderFilters options={courseOptions} course={selectedCourse}
          onCourse={(value) => { setCourse(value); setPage(1) }}
          label="Tìm ca hậu kiểm" placeholder="Tìm ca, môn hoặc phòng…" search={search}
          onSearch={(value) => { setSearch(value); setPage(1) }}>
          <RefreshButton busy={loading} onClick={() => setReload((value) => value + 1)} />
        </ReviewHeaderFilters>} />
      <div className={ds.listFilters}>
        <StatusTabs label="Trạng thái ca hậu kiểm" value={filter} onChange={(value) => { setFilter(value); setPage(1) }} options={[
          { value: 'attention', label: 'Chờ hậu kiểm', dotClass: 'bg-[#d99a10]', count: searched.filter(needsAttention).length },
          { value: 'reviewed', label: 'Đã hậu kiểm', dotClass: 'bg-[#16836a]', count: searched.filter(reviewed).length },
          { value: 'published', label: 'Đã công bố', dotClass: 'bg-[#16836a]', count: searched.filter(published).length },
          { value: 'all', label: 'Tất cả', dotClass: 'bg-[#4988C4]', count: searched.length },
        ]} />
      </div>
      {loading ? <SectionListLoading label="Đang tải ca hậu kiểm…" /> : failed ? <SectionListError title="Không tải được danh sách ca hậu kiểm" onRetry={() => setReload((value) => value + 1)} /> : filtered.length === 0 ? (
        <div className={ds.listState}><EmptyState icon={ClipboardCheck} title={shifts.length ? 'Chưa có ca phù hợp' : 'Chưa có ca thi được phân công nào đã kết thúc'} /></div>
      ) : (
        <div className={ds.rowList}>
          {filtered.slice((currentPage - 1) * SECTION_LIST_PAGE_SIZE, currentPage * SECTION_LIST_PAGE_SIZE).map((shift) => {
            const session = sessionsById.get(shift.sessionId)
            const status = getShiftStatusBadgeMeta(shift, allLockedIds.has(shift.id))
            const shiftWindow = formatAuditShiftWindow(shift)
            const count = counts[shift.id]
            return (
              <Link key={shift.id} to={`${auditBasePath}/${encodeURIComponent(shift.id)}`}
                className={cn(ds.dividedListRow, ds.listRowHover, 'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 lg:grid-cols-[minmax(0,4.5fr)_minmax(0,3fr)_minmax(10rem,2fr)_auto] lg:gap-5')}>
                <div className="col-span-2 flex min-w-0 items-center gap-3 lg:col-span-1">
                  <span className={cn(ds.listRowIcon, 'shrink-0')}><ClipboardCheck className="size-5" aria-hidden="true" /></span>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <strong className="wrap-anywhere text-base leading-snug text-[#0F2854]">{shift.shiftName}</strong>
                      {session?.courseCode && <span className={ds.infoChip}>{session.courseCode}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#1E3A5F]">
                      {shift.roomLab && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" aria-hidden="true" />{shift.roomLab}</span>}
                    </div>
                  </div>
                </div>
                <div className="col-span-2 flex flex-col gap-1 text-sm font-semibold text-[#1E3A5F] lg:col-span-1">
                  {shiftWindow && <span className="inline-flex items-center gap-1">
                    <CalendarClock className="size-3.5" aria-hidden="true" />{shiftWindow}
                  </span>}
                  <span className={cn('text-xs font-medium', (count ?? 0) > 0 ? 'font-bold text-[#B8344B]' : 'text-[#526D8F]')}>{count == null
                    ? (count === null ? 'Chưa tải được tiến độ' : 'Đang tải tiến độ…') : `${count} bài cần hậu kiểm`}</span>
                </div>
                <span className={cn('justify-self-start rounded-full border px-2.5 py-1 text-center text-xs font-semibold lg:justify-self-center', status.className)}>{status.label}</span>
                <span className={cn(ds.outlineButton, ds.listRowAction, 'hover:-translate-y-0.5 hover:border-[#1C4D8D] hover:bg-[#E7F3FB] hover:shadow-[0_8px_16px_rgba(15,40,84,0.14)]')}>
                  <Eye className="size-4" aria-hidden="true" /> Xem ca
                </span>
              </Link>
            )
          })}
        </div>
      )}
      {pageCount > 1 && <RowListPagination label="Phân trang ca hậu kiểm" page={currentPage} pageCount={pageCount} onPageChange={setPage} />}
    </section>
  )
}
