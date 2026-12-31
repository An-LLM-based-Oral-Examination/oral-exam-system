import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { RecordingMicButton } from '@/components/audio/RecordingMicButton'
import { apiClient } from '@/services/api.client'

export type WordCell = { order: number; saved: boolean; draft: boolean; failed: boolean }
type Navigation = {
  current: number
  cells?: WordCell[]
  onSelect?: (order: number) => void
  locked?: boolean
}

function state(cell: WordCell) {
  return cell.saved ? 'Đã lưu' : cell.failed ? 'Gửi thất bại' : cell.draft ? 'Chưa gửi' : 'Chưa ghi âm'
}

function color(cell: WordCell) {
  return cell.saved ? 'bg-emerald-100 text-emerald-900' : cell.failed ? 'bg-rose-100 text-rose-900'
    : cell.draft ? 'bg-amber-100 text-amber-950' : 'bg-slate-100 text-slate-700'
}

export function ClozePassage({ text, current, cells, onSelect, locked }: Navigation & { text: string }) {
  const parts = text.split(/(\[\d+:[^\]\n]*_+\]|\b[a-zA-Z'-]*_{2,})/g)
  return <span className="whitespace-pre-wrap">{parts.map((part, i) => {
    if (i % 2 === 0) return part
    const order = Number(part.match(/^\[(\d+):/)?.[1] ?? (i + 1) / 2)
    const label = part.replace(/^\[(\d+):(.+)\]$/, '($1) $2')
    const cell = cells?.find(c => c.order === order)
    const active = current === order
    if (!cell || !onSelect) return <mark key={i} aria-current={active ? 'step' : undefined}>{label}</mark>
    return <button key={i} type="button" disabled={locked} data-space-ignore="true"
      onClick={() => onSelect(order)} aria-current={active ? 'step' : undefined}
      aria-label={'Ô ' + order + ', ' + state(cell)}
      className={'mx-0.5 my-1 rounded-md px-2 font-bold ' + color(cell) +
        (active ? ' ring-2 ring-blue-700 ring-offset-1' : ' hover:underline')}>
      {label}{cell.saved && <Check className="ml-1 inline size-4" />}
    </button>
  })}</span>
}

export function WordAnswer({ current, cells, onSelect, locked, recording, level, spectrum, clip, toggle, retry, warning }:
  Required<Navigation> & {
    recording: boolean; level: number; spectrum?: readonly number[]; clip?: Blob; toggle: () => void; retry: () => void; warning: string
  }) {
  const cell = cells.find(c => c.order === current)
  if (!cell) return null
  const savedCount = cells.filter(c => c.saved).length
  const done = savedCount === cells.length
  return <div role="group" className="@container flex flex-auto flex-col text-[#0F2854]" aria-label="Trả lời từng từ">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#cfdeef] pb-3">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Các ô trống">
        <h3 className="mr-2 hidden text-sm font-bold @min-[34rem]:block">Các ô trống</h3>
        {cells.map(c => <button key={c.order} type="button" disabled={locked || recording}
          data-space-ignore="true" aria-label={'Chọn ô ' + c.order + ', ' + state(c)}
          aria-pressed={c.order === current} onClick={() => onSelect(c.order)}
          className={'inline-flex min-h-9 min-w-9 items-center justify-center gap-1 rounded-lg border px-2 font-bold transition ' +
            (c.order === current ? 'border-[#1c4d8d] bg-[#1c4d8d] text-white shadow-sm' :
              'border-slate-200 enabled:hover:border-blue-500 ' + color(c))}>
          {c.order}{c.saved ? <Check size={16} /> : c.failed ? ' !' : c.draft ? ' ●' : ''}
        </button>)}
      </div>
      <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-sm font-semibold text-emerald-800 tabular-nums">
        {savedCount}/{cells.length} từ đã lưu
      </span>
    </div>
    <div className="flex flex-auto flex-col items-center justify-center gap-1 px-3 py-2 text-center">
      <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
        <strong className="text-lg leading-snug font-bold">{done ? 'Đã hoàn thành đoạn văn' : cell.saved ? 'Đã lưu ô ' + current :
          clip && !recording ? 'Chưa lưu được ô ' + current : 'Ô trống số ' + current}</strong>
        <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' + (recording ? 'bg-rose-50 text-rose-800' : color(cell))}>
          {recording ? 'Đang ghi âm' : state(cell)}
        </span>
      </div>
      {cell.saved ? <Check className="my-3 size-16 rounded-full bg-emerald-50 p-4 text-emerald-700" /> :
          <RecordingMicButton recording={recording} processing={false} level={level} spectrum={spectrum}
            elapsedLabel="Dừng" startLabel={clip ? 'Ghi lại' : undefined}
            disabled={locked} onClick={toggle} />}
      <div className="text-balance">
        {cell.saved ? !done && <p className="text-sm text-slate-600">Chọn ô chưa trả lời để tiếp tục.</p> :
          clip && !recording ? <button type="button" disabled={locked} data-space-ignore="true" onClick={retry}
            className="rounded-lg border border-blue-200 px-3 py-2 text-sm font-semibold text-[#1C4D8D] hover:bg-blue-50 disabled:opacity-50">
            Thử gửi lại
          </button> : <p className="text-sm leading-5 text-slate-600">Bản ghi tự gửi khi dừng. Bạn không thể ghi lại sau khi lưu.</p>}
      </div>
    </div>
    {warning && <p role="alert" className="px-4 pb-3 text-sm text-amber-900">{warning}</p>}
  </div>
}

export function WordRecording({ kind, id }: { kind: 'mock' | 'class'; id: string }) {
  const [url, setUrl] = useState('')
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(false)
  useEffect(() => () => { if (url) URL.revokeObjectURL(url) }, [url])
  async function load() {
    setLoading(true)
    try {
      const result = await apiClient.get<Blob>('/cloze-audio/' + kind + '/' + id, { responseType: 'blob' })
      setUrl(URL.createObjectURL(result.data))
    } catch {
      setError(true)
    } finally {
      setLoading(false)
    }
  }
  return url ? <audio controls aria-label="Bản ghi từng từ" className="max-w-full" src={url} /> :
    <button type="button" disabled={loading} className="font-semibold text-blue-800 underline"
      onClick={() => void load()}>{loading ? 'Đang tải…' : error ? 'Tải lại bản ghi' : 'Nghe lại từ'}</button>
}
