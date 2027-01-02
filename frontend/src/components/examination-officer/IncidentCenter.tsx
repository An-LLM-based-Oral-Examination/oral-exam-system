import { compareQueuedIssues, deliveryLabels } from '@/lib/examRecoveryRules'
import { RecoveryCause } from '../official-exams/RecoveryCause'
import { useEffect, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import {
  ChevronDown,
  ChevronRight,
  CircleAlert,
  History,
  RefreshCw,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { EmptyState } from '@/components/common/EmptyState'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { StatusTabs } from '@/components/common/StatusTabs'
import { ListPagination } from '@/components/common/ListPagination'
import { SearchField } from '@/components/common/SearchField'
import { Button } from '@/components/common/Button'
import { FormDialog } from '@/design/overlays'
import { isArchivedRecording } from '@/services/examRecovery.service'
import { listIncidents, type IncidentRow } from '@/services/incidentCenter.service'
import { searchable } from '@/components/official-exams/room/roomStatus'
import { userMessage } from '@/lib/userMessage'
import { eoUi } from './eoUi'
import { IncidentReview } from './IncidentReview'
import { ApproveIncidentsDialog } from './ApproveIncidentsDialog'

const labels = {
  pending: 'Chờ xử lý',
  waiting: 'Chờ vào lại / gửi bài',
  done: 'Đã xử lý',
  denied: 'Từ chối',
  history: 'Lịch sử',
}
const emptyStates = {
  pending: ['Không có sự cố chờ xử lý', 'Các yêu cầu mới từ phòng thi sẽ xuất hiện tại đây.'],
  waiting: ['Không còn yêu cầu đang chờ', 'Chưa có sinh viên chờ vào lại hoặc chờ gửi bài.'],
  done: ['Chưa có sự cố đã xử lý', 'Các yêu cầu đã được xử lý sẽ xuất hiện tại đây.'],
  denied: ['Chưa có yêu cầu bị từ chối', 'Các yêu cầu bị từ chối sẽ xuất hiện tại đây.'],
  history: ['Chưa có lịch sử sự cố', 'Lịch sử xử lý sự cố sẽ xuất hiện tại đây.'],
} as const
const kinds: Record<string, string> = {
  SESSION_INTERRUPTED: 'Gián đoạn thi',
  DISCIPLINE: 'Đề nghị đình chỉ',
  ...deliveryLabels,
  STORAGE_ERROR: 'Lỗi lưu bài',
  VERSION_CONFLICT: 'Xung đột bản nháp',
}
const pageSize = 20
const filters = {
  sessionId: 'Tất cả kỳ thi',
  courseCode: 'Tất cả môn',
  startTime: 'Tất cả ca',
  roomLab: 'Tất cả phòng',
  kind: 'Tất cả loại',
}
type Filter = keyof typeof filters
const keys = Object.keys(filters) as Filter[]
const advancedKeys = keys.filter((key) => key !== 'kind')
function optionLabel(key: Filter, value: string, row: IncidentRow) {
  if (key === 'sessionId') return row.sessionTitle
  if (key === 'startTime')
    return new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
  if (key === 'kind') return kinds[value] ?? 'Sự cố khác'
  return value
}
function WaitTime({ since }: { since: string }) {
  const [now, tick] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const seconds = Math.max(0, Math.floor((now - Date.parse(since)) / 1000))
  return (
    <time
      dateTime={since}
      title={new Date(since).toLocaleString('vi-VN')}
      className={
        'font-bold tabular-nums ' +
        (seconds >= 300 ? 'text-rose-700' : seconds >= 120 ? 'text-amber-700' : 'text-slate-700')
      }
    >
      {String(Math.floor(seconds / 60)).padStart(2, '0')}:{String(seconds % 60).padStart(2, '0')}
    </time>
  )
}
export function IncidentCenter() {
  const [expanded, setExpanded] = useState(false)
  const [params, setParams] = useSearchParams()
  const focus = params.get('incident')
  const shiftId = params.get('shiftId')
  const [allRows, setRows] = useState<IncidentRow[]>([])
  const rows = shiftId ? allRows.filter((row) => row.shiftId === shiftId) : allRows
  const roomLabel = [rows[0]?.roomLab, rows[0]?.shiftName].filter(Boolean).join(' · ') || 'Phòng đã chọn'
  const [tab, setTab] = useState<keyof typeof labels>('pending')
  const history = tab === 'history'
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Partial<Record<Filter, string>>>({})
  const [checked, check] = useState<string[]>([])
  const [preview, setPreview] = useState<IncidentRow[]>()
  const [selectionScope, setSelectionScope] = useState(shiftId)
  if (selectionScope !== shiftId) {
    setSelectionScope(shiftId)
    check([])
    setPage(1)
    setPreview(undefined)
  }
  useEffect(() => {
    let epoch = 0
    const load = async () => {
      const key = ++epoch
      try {
        const data = await listIncidents(history)
        if (epoch !== key) return
        setRows(history ? data : data.filter((row) => !isArchivedRecording(row.kind)))
        setError('')
        check((ids) =>
          ids.filter((id) => data.some((row) => row.id === id && row.bucket === 'pending')),
        )
      } catch (e) {
        if (epoch === key) setError(userMessage(e, 'Không tải được danh sách sự cố.'))
      } finally {
        if (epoch === key) setLoading(false)
      }
    }
    void load()
    window.addEventListener('oes:incidents', load)
    return () => {
      epoch++
      window.removeEventListener('oes:incidents', load)
    }
  }, [history])
  function resetSelection() {
    check([])
    setPage(1)
  }
  function refresh() {
    setLoading(true)
    window.dispatchEvent(new Event('oes:incidents'))
    window.dispatchEvent(new Event('oes:refresh-incidents'))
  }
  function select(id?: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        if (id) next.set('incident', id)
        else next.delete('incident')
        return next
      },
      { replace: true },
    )
  }
  function complete() {
    select()
    setPreview(undefined)
    check([])
    refresh()
  }
  const focused = rows.find((row) => row.id === focus)
  const interruptionId = useLocation().state?.interruptionId
  const origin = focused?.kind === 'DISCIPLINE' && interruptionId
    ? rows.find((row) =>
        row.id === interruptionId && row.kind === 'SESSION_INTERRUPTED' &&
        row.ticketId === focused.ticketId && row.shiftId === focused.shiftId,
      )
    : undefined
  const term = searchable(search)
  const activeKeys = keys.filter((key) => filter[key])
  const activeAdvancedKeys = activeKeys.filter((key) => key !== 'kind')
  const hasFilters = Boolean(shiftId || term || activeKeys.length)
  const [emptyTitle, emptyDescription] = emptyStates[tab]
  function changeFilter(key: Filter, value: string) {
    setFilter({ ...filter, [key]: value })
    resetSelection()
  }
  function removeRoomFilter() {
    if (shiftId) {
      const next = new URLSearchParams(params)
      next.delete('shiftId')
      setParams(next, { replace: true })
    }
  }
  function clearFilters() {
    removeRoomFilter()
    setFilter({})
    setSearch('')
    resetSelection()
  }
  function filterMenu(key: Filter) {
    const choices = new Map(
      rows
        .filter((row) => row[key] && (key !== 'kind' || !isArchivedRecording(row.kind)))
        .map((row) => [row[key], optionLabel(key, row[key], row)] as const),
    )
    const value = filter[key] || ''
    if (value && !choices.has(value)) choices.set(value, value)
    return (
      <FilterDropMenu
        key={key}
        label={filters[key]}
        value={value}
        buttonClassName={eoUi.filterButton}
        matchTriggerWidth
        followTrigger
        wrapOptions
        options={[
          { value: '', label: filters[key] },
          ...Array.from(choices, ([value, label]) => ({ value, label })),
        ]}
        onChange={(next) => changeFilter(key, next)}
      />
    )
  }
  const scoped = rows.filter(
    (row) =>
      keys.every((key) => !filter[key] || row[key] === filter[key]) &&
      (!term ||
        searchable(
          [
            row.fullName,
            row.studentCode,
            row.roomLab,
            row.shiftName,
            row.courseCode,
            row.seatNumber,
          ].join(' '),
        ).includes(term)),
  )
  const filtered = scoped
    .filter((row) =>
      history ? row.bucket === 'done' || row.bucket === 'denied' : row.bucket === tab,
    )
    .sort(tab === 'pending' ? compareQueuedIssues : (a, b) => Date.parse(b.queuedAt) - Date.parse(a.queuedAt))
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    current = Math.min(page, pages)
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const shared = filtered.filter(
    (row) => row.kind === 'SESSION_INTERRUPTED' && row.groupId && row.status === 'FORWARDED' && !row.pendingDisciplineId,
  )
  const selected = shared.filter((row) => checked.includes(row.id))
  return (
    <section className={eoUi.card} aria-label="Xử lý sự cố thi">
      <div className="border-b border-[#CBD8E6] bg-[#F4FBFD] px-3 py-3 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <StatusTabs
            variant="pills"
            label="Trạng thái sự cố"
            value={tab}
            options={(Object.keys(labels) as (keyof typeof labels)[]).map((value) => ({
              value,
              label: labels[value],
              count:
                value === 'history'
                  ? undefined
                  : scoped.filter(
                      (row) =>
                        row.bucket === value &&
                        (!history ||
                          (row.shiftStatus === 'in_progress' && !isArchivedRecording(row.kind))),
                    ).length,
            }))}
            onChange={(next) => {
              if ((next === 'history') !== history) {
                setLoading(true)
                setRows([])
              }
              setTab(next)
              resetSelection()
            }}
          />
          <button type="button" onClick={refresh} disabled={loading} className={eoUi.contentPageActionOutline}>
            <RefreshCw aria-hidden="true" className={loading ? 'size-4 animate-spin' : 'size-4'} /> Làm mới
          </button>
        </div>
        {(rows.length > 0 || hasFilters) && (
          <>
            <div className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_auto]">
              <div className="relative min-w-0 max-md:col-span-2">
                <SearchField
                  value={search}
                  aria-label="Tìm sự cố"
                  placeholder="MSSV, họ tên, phòng thi…"
                  className={eoUi.inputField}
                  onChange={(event) => {
                    setSearch(event.target.value)
                    resetSelection()
                  }}
                />
              </div>
              {filterMenu('kind')}
              <Button
                variant="outline"
                aria-controls="incident-filters"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                <SlidersHorizontal className="size-4" />
                Bộ lọc
                {activeAdvancedKeys.length > 0 && ` (${activeAdvancedKeys.length})`}
                <ChevronDown className={expanded ? 'size-4 rotate-180' : 'size-4'} />
              </Button>
            </div>
            <div id="incident-filters" className="exam-fold" aria-hidden={!expanded} inert={!expanded}>
              <div>
                <div className="grid gap-2 pt-2 sm:grid-cols-2 xl:grid-cols-4">
                  {advancedKeys.map(filterMenu)}
                </div>
              </div>
            </div>
            {hasFilters && (
              <div className="exam-enter mt-2 flex flex-wrap items-center gap-2">
                {shiftId && (
                  <button
                    className={`${eoUi.pillBrand} max-w-full cursor-pointer hover:bg-blue-100`}
                    aria-label={`Bỏ lọc ${roomLabel}`}
                    onClick={removeRoomFilter}
                  >
                    <span className="truncate">{roomLabel}</span>
                    <X className="size-3.5 shrink-0" />
                  </button>
                )}
                {activeKeys.map((key) => {
                  const value = filter[key] || ''
                  const row = rows.find((item) => item[key] === value)
                  const label = row ? optionLabel(key, value, row) : value
                  return (
                    <button
                      key={key}
                      className={`${eoUi.pillBrand} max-w-full cursor-pointer hover:bg-blue-100`}
                      aria-label={`Bỏ lọc ${label}`}
                      onClick={() => changeFilter(key, '')}
                    >
                      <span className="truncate">{label}</span>
                      <X className="size-3.5 shrink-0" />
                    </button>
                  )
                })}
                <Button variant="ghost" size="sm" onClick={clearFilters}>
                  Xóa bộ lọc
                </Button>
              </div>
            )}
          </>
        )}
      </div>
      {error && (
        <div role="alert">
          <EmptyState
            icon={CircleAlert}
            className="m-4 border-rose-200 bg-rose-50 [&>svg]:text-rose-700"
            title="Không thể tải danh sách sự cố"
            description={error}
            action={<Button variant="outline" onClick={refresh}>Thử lại</Button>}
          />
        </div>
      )}
      {focus && !focused && !loading && !error && (
        <div role="alert" className="flex items-center gap-2 px-4 py-2 text-sm">
          Yêu cầu không còn trong danh sách.{' '}
          <Button variant="outline" size="sm" onClick={() => select()}>
            Đóng
          </Button>
        </div>
      )}
      {filtered.length > 0 && (shared.length > 0 || hasFilters) && (
        <div className="flex flex-wrap items-center gap-2 p-3 text-sm text-blue-950">
          <strong className="text-sm font-semibold">{filtered.length} {tab === 'pending' ? 'yêu cầu chờ xử lý' : 'yêu cầu'}</strong>
          {shared.length > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.length === shared.length}
                  onChange={(e) => check(e.target.checked ? shared.map((row) => row.id) : [])}
                />
                Chọn tất cả yêu cầu chung ({shared.length})
              </label>
              <Button
                size="sm"
                disabled={!selected.length || !!error}
                onClick={() => setPreview(selected)}
              >
                Duyệt hàng loạt ({selected.length})
              </Button>
            </div>
          )}
        </div>
      )}
      {loading ? (
        <p role="status" className="p-6 text-center">
          Đang tải sự cố…
        </p>
      ) : !visible.length ? (
        !error && (
          <EmptyState
            icon={hasFilters ? SearchX : history ? History : ShieldCheck}
            className={hasFilters || history
              ? 'm-4'
              : 'm-4 [&>svg]:size-12 [&>svg]:rounded-full [&>svg]:bg-emerald-50 [&>svg]:p-2 [&>svg]:text-emerald-700'}
            title={hasFilters ? 'Không tìm thấy yêu cầu phù hợp' : emptyTitle}
            description={hasFilters ? 'Thử thay đổi từ khóa hoặc xóa bộ lọc.' : emptyDescription}
          />
        )
      ) : (
        <div key={tab} className="exam-enter overflow-x-auto">
          <table aria-label="Danh sách sự cố" className="exam-incidents w-full text-left text-sm text-blue-950">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-700">
              <tr>
                {[
                  'Phòng / Ghế',
                  'Sinh viên',
                  'Sự cố',
                  'Trạng thái',
                  tab === 'pending' ? 'Đã chờ' : 'Tiếp nhận',
                  '',
                ].map((col) => (
                  <th key={col} className="px-4 py-3">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((row) => (
                <tr
                  key={row.id}
                  className="cursor-pointer focus-within:bg-sky-50 hover:bg-sky-50"
                  onClick={(e) => {
                    if (!(e.target as HTMLElement).closest('input,button,label')) select(row.id)
                  }}
                >
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      {shared.includes(row) && (
                        <input
                          type="checkbox"
                          aria-label={'Chọn ' + row.studentCode}
                          checked={checked.includes(row.id)}
                          onChange={(e) =>
                            check(
                              e.target.checked
                                ? [...checked, row.id]
                                : checked.filter((id) => id !== row.id),
                            )
                          }
                        />
                      )}
                      <div>
                        <strong>
                          {row.roomLab} · #{row.seatNumber}
                        </strong>
                        <p className="text-xs text-slate-600">
                          {row.courseCode} ·{' '}
                          {new Date(row.startTime).toLocaleTimeString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <strong>{row.fullName}</strong>
                    <p className="mt-0.5 text-xs text-slate-600">{row.studentCode}</p>
                  </td>
                  <td className="px-4 py-3">
                    {isArchivedRecording(row.kind) ? 'Sự cố ghi âm' : (kinds[row.kind] ?? 'Sự cố khác')}
                    {row.kind === 'SESSION_INTERRUPTED' && <RecoveryCause compact cause={row.cause} />}
                    {row.kind === 'SESSION_INTERRUPTED' && row.pendingDisciplineId && (
                      <p className="text-xs font-medium text-amber-800">Chờ xem xét đình chỉ</p>
                    )}
                    {shared.includes(row) && (
                      <p className="text-xs text-slate-600">
                        {row.batchEligible ? 'Sự cố chung' : row.exclusion || 'Xem xét riêng'}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={
                        'inline-block rounded-full px-2 py-1 text-xs font-semibold whitespace-nowrap ' +
                        {
                          pending: 'bg-amber-50 text-amber-900',
                          waiting: 'bg-sky-50 text-sky-900',
                          done: 'bg-green-50 text-green-900',
                          denied: 'bg-rose-50 text-rose-900',
                        }[row.bucket]
                      }
                    >
                      {row.status === 'EXPIRED' ? 'Đã hết hạn' : isArchivedRecording(row.kind)
                        ? 'Đã lưu trữ'
                        : row.status === 'LATE_ALLOWED'
                          ? 'Chờ gửi bài'
                          : row.status === 'UPLOAD_REJECTED'
                            ? 'Cần duyệt lại'
                            : row.bucket === 'waiting'
                              ? 'Chờ vào lại'
                              : labels[row.bucket]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-xs text-slate-600 lg:hidden">{tab === 'pending' ? 'Đã chờ ' : 'Tiếp nhận '}</span>
                    {row.bucket === 'pending' ? (
                      <WaitTime since={row.queuedAt} />
                    ) : (
                      new Date(row.queuedAt).toLocaleString('vi-VN')
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={'Xem sự cố ' + row.studentCode}
                      onClick={() => select(row.id)}
                    >
                      Xem
                      <ChevronRight className="size-4" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <ListPagination
          label="Phân trang sự cố"
          page={current}
          pageCount={pages}
          onPageChange={setPage}
        />
      )}
      {focused && isArchivedRecording(focused.kind) ? (
        <FormDialog
          title="Lịch sử sự cố ghi âm"
          contextName={[focused.courseCode, focused.roomLab].join(' · ')}
          variant="calm"
          onClose={() => select()}
        >
          <div className="space-y-2 text-sm text-blue-950">
            <strong>
              Ghế {focused.seatNumber} · {focused.fullName} · {focused.studentCode}
            </strong>
            <p>{new Date(focused.queuedAt).toLocaleString('vi-VN')}</p>
            <p>
              {focused.status === 'RECORDING_GRANTED'
                ? 'Đã cấp lượt ghi âm'
                : focused.status === 'RESOLVED'
                  ? 'Đã xử lý'
                  : 'Đã lưu trữ'}
            </p>
            {focused.reason && <p className="break-words whitespace-pre-line">{focused.reason}</p>}
          </div>
        </FormDialog>
      ) : (
        focused && (
          <IncidentReview
            key={focused.id}
            row={focused}
            backToInterruption={origin ? () => select(origin.id) : undefined}
            close={() => select()}
            complete={complete}
          />
        )
      )}
      {preview && (
        <ApproveIncidentsDialog
          selected={preview}
          rows={rows}
          close={() => setPreview(undefined)}
          complete={complete}
        />
      )}
    </section>
  )
}
