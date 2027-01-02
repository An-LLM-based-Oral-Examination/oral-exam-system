import { Check } from 'lucide-react'

type AnswerItem = {
  id: string
  order: number
  prompt: string
  saved: boolean
  draft: boolean
  selected: boolean
  select?: () => void
}

export function AnswerItems({ items, locked, scale }: { items: AnswerItem[]; locked: boolean; scale: number }) {
  return (
    <ol aria-label="Danh sách câu hỏi con" style={{ fontSize: scale + '%' }}
      className="shrink-0 divide-y divide-blue-100 overflow-hidden rounded-none border border-[#bdd2e8] bg-white shadow-sm">
      {items.map(item => (
        <li key={item.id}>
          <button type="button" data-space-ignore="true" aria-pressed={item.selected}
            disabled={locked || !item.select} onClick={item.select}
            className="flex w-full items-center gap-3 border-l-[3px] border-transparent px-3 py-2 text-left text-[1.0625em] leading-snug text-[#142f54] transition-colors [@media(max-height:740px)]:py-1.5 [@media(max-height:660px)]:py-0.5 [@media(min-height:780px)]:py-3 [@media(min-height:780px)]:text-[1.125em] enabled:hover:bg-sky-50 aria-pressed:border-[#2166aa] aria-pressed:bg-[#eaf4ff] aria-pressed:font-semibold focus-visible:outline-offset-[-2px]">
            <span className={'min-w-11 shrink-0 rounded-lg px-2 py-1 text-center text-sm font-bold tabular-nums [@media(max-height:660px)]:py-0.5 ' +
              (item.selected ? 'bg-[#1c4d8d] text-white' : item.saved ? 'bg-emerald-50 text-emerald-800' : 'bg-[#edf4fb] text-[#234e7d]')}>Ý {item.order}</span>
            <span lang="en" className="min-w-0 flex-1 whitespace-pre-wrap break-words">{item.prompt}</span>
            {item.saved ? <Check className="size-5 shrink-0 rounded-full bg-emerald-50 p-0.5 text-emerald-700" aria-label="Đã lưu" /> :
              item.draft && <span className="size-2 shrink-0 rounded-full bg-amber-500" role="img" aria-label="Bản nháp" />}
          </button>
        </li>
      ))}
    </ol>
  )
}
