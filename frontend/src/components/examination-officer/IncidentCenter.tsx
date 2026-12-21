import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronRight, RefreshCw } from 'lucide-react'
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
  waiting: 'Chờ vào lại',
  done: 'Đã xử lý',
  denied: 'Từ chối',
  history: 'Lịch sử',
}
const kinds: Record<string, string> = {
  SESSION_INTERRUPTED: 'Gián đoạn thi',
  DISCIPLINE: 'Đề nghị đình chỉ',
  SYNC_TIMEOUT: 'Quá hạn đồng bộ',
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
function optionLabel(key: Filter, value: string, row: IncidentRow) {
  if (key === 'sessionId') return row.sessionTitle
  if (key === 'startTime')
    return new Date(value).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' })
  if (key === 'kind') return kinds[value] ?? value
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
  const [params, setParams] = useSearchParams()
  const focus = params.get('incident')
  const [rows, setRows] = useState<IncidentRow[]>([])
  const [tab, setTab] = useState<keyof typeof labels>('pending')
  const history = tab === 'history'
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<Partial<Record<Filter, string>>>({})
  const [checked, check] = useState<string[]>([])
  const [preview, setPreview] = useState<IncidentRow[]>()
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
  const keys = Object.keys(filters) as Filter[]
  const term = searchable(search)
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
    .sort(
      (a, b) => (Date.parse(a.queuedAt) - Date.parse(b.queuedAt)) * (tab === 'pending' ? 1 : -1),
    )
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize)),
    current = Math.min(page, pages)
  const visible = filtered.slice((current - 1) * pageSize, current * pageSize)
  const shared = filtered.filter(
    (row) => row.kind === 'SESSION_INTERRUPTED' && row.groupId && row.status === 'FORWARDED',
  )
  const selected = shared.filter((row) => checked.includes(row.id))
  return (
    <section className={eoUi.card} aria-label="Xử lý sự cố thi">
      <div className="space-y-3 border-b border-blue-200 bg-sky-50 px-4 py-3">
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
          <Button size="sm" variant="outline" onClick={refresh}>
            <RefreshCw className="size-4" />
            Làm mới
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
          {keys.map((key) => {
            const choices = new Map(
              rows
                .filter((row) => row[key] && (key !== 'kind' || !isArchivedRecording(row.kind)))
                .map((r) => [r[key], optionLabel(key, r[key], r)]),
            )
            if (filter[key] && !choices.has(filter[key])) choices.set(filter[key], filter[key])
            return (
              <FilterDropMenu
                key={key}
                label={filters[key]}
                value={filter[key] || ''}
                options={[
                  { value: '', label: filters[key] },
                  ...Array.from(choices, ([value, label]) => ({ value, label })),
                ]}
                onChange={(value) => {
                  setFilter({ ...filter, [key]: value })
                  resetSelection()
                }}
              />
            )
          })}
          <div className="relative">
            <SearchField
              value={search}
              aria-label="Tìm sự cố"
              placeholder="MSSV, tên, phòng…"
              className={eoUi.inputField}
              onChange={(e) => {
                setSearch(e.target.value)
                resetSelection()
              }}
            />
          </div>
        </div>
      </div>
      {error && (
        <p className="p-3 text-sm text-rose-800" role="alert">
          {error}
        </p>
      )}
      {focus && !focused && !loading && !error && (
        <div role="alert" className="flex items-center gap-2 px-4 py-2 text-sm">
          Yêu cầu không còn trong danh sách.{' '}
          <Button variant="outline" size="sm" onClick={() => select()}>
            Đóng
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2 p-3 text-sm text-blue-950">
        <strong>{filtered.length} yêu cầu</strong>
        {tab === 'pending' && <span className="text-xs text-slate-600">· Chờ lâu nhất trước</span>}
        {(term || keys.some((key) => filter[key])) && (
          <button
            className="font-semibold text-blue-800 underline"
            onClick={() => {
              setFilter({})
              setSearch('')
              resetSelection()
            }}
          >
            Xóa lọc
          </button>
        )}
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
      {loading ? (
        <p role="status" className="p-6 text-center">
          Đang tải sự cố…
        </p>
      ) : !visible.length ? (
        <p className="p-8 text-center text-sm text-slate-600">
          {error ? 'Chưa có dữ liệu.' : 'Không có yêu cầu phù hợp.'}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table aria-label="Danh sách sự cố" className="w-full text-left text-sm text-blue-950">
            <thead className="bg-blue-50 text-xs text-slate-700">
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
                  className="cursor-pointer hover:bg-sky-50"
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
                    <p className="font-mono text-xs text-slate-600">{row.studentCode}</p>
                  </td>
                  <td className="px-4 py-3">
                    {isArchivedRecording(row.kind) ? 'Sự cố ghi âm' : (kinds[row.kind] ?? row.kind)}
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
                      {isArchivedRecording(row.kind) ? 'Đã lưu trữ' : labels[row.bucket]}
                    </span>
                  </td>
                  <td className="px-4 py-3">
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
