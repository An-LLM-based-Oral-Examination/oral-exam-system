import { useState } from 'react'
import { createEmptySubItems, type ExamQuestionItemDraft } from '@/lib/examPaperAuthoring'
import { FieldError } from '@/components/common/formField'

interface Props {
  passages: number
  total: number
  content: string
  items: ExamQuestionItemDraft[]
  disabled: boolean
  error?: string
  onChange: (content: string, items: ExamQuestionItemDraft[]) => void
}

const marker = /\[([1-9]\d?):([A-Za-z'-]*_+)\]/g
export function ClozePassagesEditor({passages,total,content,items,disabled,error,onChange}: Props) {
  const [selection,setSelection] = useState<{part:number;start:number;word:string}>()
  const [prefix,setPrefix] = useState(0)
  const safePassages = Math.max(1, passages)
  const parts = content.split(/\r?\n[ \t]*\r?\n/)
  while (parts.length < safePassages) parts.push('')
  const blanks = [...content.matchAll(marker)]
  function save(text: string, source = items) {
    const next: ExamQuestionItemDraft[] = []
    const normalized = text.replace(marker, (raw,n,hint) => {
      const item = source[Number(n)-1]
      if (!item?.promptText) return raw
      next.push({...item,orderIndex:next.length+1})
      return '['+next.length+':'+hint+']'
    })
    setSelection(undefined)
    onChange(normalized,next)
  }
  function insert() {
    if(!selection) return
    const {part,start,word} = selection
    const text = parts[part]
    if(text.slice(start,start+word.length)!==word) return
    const hint = word.slice(0,prefix)+'_'.repeat(word.length-prefix)
    const nextParts = [...parts]
    nextParts[part]=text.slice(0,start)+'['+(items.length+1)+':'+hint+']'+text.slice(start+word.length)
    save(nextParts.join('\n\n'),[...items,{...createEmptySubItems(1)[0],promptText:word,expectedAnswer:word}])
  }
  function removeBlank(match: RegExpExecArray | RegExpMatchArray, index: number) {
    const start = match.index
    if (start === undefined) return
    const raw = match[0]
    const word = items[index]?.promptText ?? ''
    save(content.slice(0, start) + word + content.slice(start + raw.length))
  }
  return <fieldset disabled={disabled} className="grid gap-3 rounded-xl border border-blue-200 p-4">
    <legend className="px-2 font-semibold text-blue-950">Từ khuyết · {blanks.length}/{total}</legend>
    {parts.map((text,part)=><div key={part} className="grid gap-2">
      <label className="grid gap-2 text-sm font-semibold">Đoạn {part+1}
        <textarea className="rounded-lg border border-blue-200 p-3 font-normal" rows={4}
          placeholder="Nhập đoạn văn rồi bôi đen từ cần ẩn" value={text}
          onChange={event=>{const nextParts=[...parts];nextParts[part]=event.target.value.replace(/\r?\n[ \t]*\r?\n+/g,'\n');save(nextParts.join('\n\n'))}}
          onSelect={event=>{
            const {selectionStart:start,selectionEnd:end}=event.currentTarget
            const word=text.slice(start,end)
            if(!/^[A-Za-z'-]+$/.test(word)||/[A-Za-z'-]/.test((text[start-1]??'')+(text[end]??''))||
              text.lastIndexOf('[',start)>text.lastIndexOf(']',start))return
            setSelection({part,start,word});setPrefix(0)
          }}/>
      </label>
      {selection?.part===part && blanks.length<total && <div className="flex flex-wrap items-center gap-3 text-sm">
        <strong>{selection.word}</strong>
        <label>Ký tự gợi ý <select className="rounded border p-2" value={prefix} onChange={e=>setPrefix(Number(e.target.value))}>
          {Array.from(selection.word,(_,n)=><option key={n} value={n}>{n}</option>)}
        </select></label>
        <button type="button" className="rounded-lg bg-blue-800 px-3 py-2 text-white" onClick={insert}>Tạo từ khuyết</button>
      </div>}
      <p className="whitespace-pre-wrap text-sm text-blue-900">{text.replace(marker,'($1) $2')}</p>
    </div>)}
    <div className="flex flex-wrap gap-2">
      {blanks.map((match,i)=>{const [,n,hint]=match;return <button key={i} type="button" className="rounded border border-blue-200 px-3 py-2 text-sm"
        aria-label={'Bỏ chỗ khuyết '+n} onClick={()=>removeBlank(match,i)}>
        {n}. {items[i]?.promptText} · {hint} ×
      </button>})}
    </div>
    <FieldError message={error}/>
  </fieldset>
}
