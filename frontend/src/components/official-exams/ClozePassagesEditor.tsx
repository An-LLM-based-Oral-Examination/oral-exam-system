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
  freeform?: boolean
  onChange: (content: string, items: ExamQuestionItemDraft[]) => void
}

const marker = /\[([1-9]\d?):([A-Za-z'-]*_+)\]/g
const sentinelMarker = /\[([1-9]\d?|NEW):([A-Za-z'-]*_+)\]/g
const leadingOuterNoise = /^[\s.,;:!?()"“”]+/
const trailingOuterNoise = /[\s.,;:!?()"“”]+$/

function trimWordSelection(
  text: string,
  rawStart: number,
  rawEnd: number,
): { start: number; end: number; word: string } {
  if (rawEnd <= rawStart) {
    return { start: rawStart, end: rawStart, word: '' }
  }
  const raw = text.slice(rawStart, rawEnd)
  const leadLen = raw.match(leadingOuterNoise)?.[0].length ?? 0
  const trailLen = raw.match(trailingOuterNoise)?.[0].length ?? 0
  const start = rawStart + leadLen
  const end = rawEnd - trailLen
  if (start >= end) {
    return { start: rawStart, end: rawStart, word: '' }
  }
  return { start, end, word: text.slice(start, end) }
}

export function ClozePassagesEditor({
  passages,
  total,
  content,
  items,
  disabled,
  error,
  freeform = false,
  onChange,
}: Props) {
  const [selection, setSelection] = useState<{ part: number; start: number; word: string }>()
  const [prefix, setPrefix] = useState(0)
  const [selectionHint, setSelectionHint] = useState('')
  const safePassages = Math.max(1, passages)
  const maxBlanks = freeform ? Math.max(total, 20) : total
  const parts = content.split(/\r?\n[ \t]*\r?\n/)
  while (parts.length < safePassages) parts.push('')
  const blanks = [...content.matchAll(marker)]
  function save(text: string, source = items) {
    const next: ExamQuestionItemDraft[] = []
    const normalized = text.replace(marker, (raw, n, hint) => {
      const item = source[Number(n) - 1]
      if (!item?.promptText) return raw
      next.push({ ...item, orderIndex: next.length + 1 })
      return '[' + next.length + ':' + hint + ']'
    })
    setSelection(undefined)
    setSelectionHint('')
    onChange(normalized, next)
  }
  function applySelection(part: number, text: string, rawStart: number, rawEnd: number) {
    if (rawEnd <= rawStart) return
    const { start, end, word } = trimWordSelection(text, rawStart, rawEnd)
    if (!word) {
      setSelection(undefined)
      setSelectionHint('')
      return
    }
    const insideExistingBlank = text.lastIndexOf('[', start) > text.lastIndexOf(']', start)
    if (
      insideExistingBlank ||
      !/^[A-Za-z'-]+$/.test(word) ||
      !/[A-Za-z]/.test(word) ||
      /[A-Za-z'-]/.test((text[start - 1] ?? '') + (text[end] ?? ''))
    ) {
      setSelection(undefined)
      setSelectionHint(
        insideExistingBlank
          ? 'Không thể chọn bên trong từ khuyết đã tạo.'
          : 'Mỗi chỗ khuyết chỉ được ẩn đúng 1 từ đơn (chữ cái tiếng Anh, gạch nối hoặc nháy đơn, không có khoảng trắng).',
      )
      return
    }
    setSelectionHint('')
    setSelection({ part, start, word })
    setPrefix(0)
  }
  function insert() {
    if (!selection || blanks.length >= maxBlanks) return
    const { part, start, word } = selection
    const text = parts[part]
    if (text.slice(start, start + word.length) !== word) return
    const safePrefix = Math.max(0, Math.min(prefix, word.length - 1))
    const hint = word.slice(0, safePrefix) + '_'.repeat(word.length - safePrefix)
    const nextParts = [...parts]
    nextParts[part] = text.slice(0, start) + '[NEW:' + hint + ']' + text.slice(start + word.length)
    const next: ExamQuestionItemDraft[] = []
    const normalized = nextParts.join('\n\n').replace(sentinelMarker, (raw, n, h) => {
      if (n === 'NEW') {
        next.push({
          ...createEmptySubItems(1)[0],
          promptText: word,
          expectedAnswer: word,
          orderIndex: next.length + 1,
        })
        return '[' + next.length + ':' + h + ']'
      }
      const item = items[Number(n) - 1]
      if (!item?.promptText) return raw
      next.push({ ...item, orderIndex: next.length + 1 })
      return '[' + next.length + ':' + h + ']'
    })
    setSelection(undefined)
    setSelectionHint('')
    onChange(normalized, next)
  }
  function removeBlank(match: RegExpExecArray | RegExpMatchArray) {
    const start = match.index
    if (start === undefined) return
    const raw = match[0]
    const itemIndex = Number(match[1]) - 1
    const word = items[itemIndex]?.promptText ?? ''
    save(content.slice(0, start) + word + content.slice(start + raw.length))
  }
  return (
    <fieldset disabled={disabled} className="grid gap-3 rounded-xl border border-blue-200 p-4">
      <legend className="px-2 font-semibold text-blue-950">
        {freeform ? `Từ khuyết · ${blanks.length} từ` : `Từ khuyết · ${blanks.length}/${total}`}
      </legend>
      {parts.map((text, part) => (
        <div key={part} className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={`cloze-passage-${part}`} className="text-sm font-semibold">
              {part === 0 ? 'Nội dung câu hỏi · Đoạn 1' : `Đoạn ${part + 1}`}
            </label>
            {freeform && parts.length > 1 && (
              <button
                type="button"
                className="rounded border border-blue-200 px-2 py-1 text-xs text-blue-900 hover:bg-blue-50"
                onClick={() => {
                  const nextParts = parts.filter((_, idx) => idx !== part)
                  save(nextParts.join('\n\n'))
                }}
              >
                Xóa đoạn {part + 1}
              </button>
            )}
          </div>
          <textarea
            id={`cloze-passage-${part}`}
            className="rounded-lg border border-blue-200 p-3 font-normal"
            rows={4}
            placeholder="Nhập đoạn văn rồi bôi đen đúng 1 từ cần ẩn"
            value={text}
            onChange={(event) => {
              const nextParts = [...parts]
              nextParts[part] = event.target.value.replace(/\r?\n[ \t]*\r?\n+/g, '\n')
              const candidateText = nextParts.join('\n\n')
              const candidateBlanks = [...candidateText.matchAll(marker)]
              if (blanks.length > 0) {
                const seenIndices = new Set<number>()
                let markersValid = candidateBlanks.length === blanks.length
                if (markersValid) {
                  for (const m of candidateBlanks) {
                    const num = Number(m[1])
                    const hint = m[2]
                    const existing = items[num - 1]
                    if (
                      !existing?.promptText ||
                      seenIndices.has(num) ||
                      hint.length !== existing.promptText.length
                    ) {
                      markersValid = false
                      break
                    }
                    const prefixPart = hint.replace(/_+$/, '')
                    if (
                      prefixPart.length > 0 &&
                      !existing.promptText.toLowerCase().startsWith(prefixPart.toLowerCase())
                    ) {
                      markersValid = false
                      break
                    }
                    seenIndices.add(num)
                  }
                }
                if (!markersValid) {
                  setSelection(undefined)
                  setSelectionHint(
                    'Không sửa trực tiếp ký hiệu [n:___] trong ô văn bản. Hãy bấm nút × trên thẻ từ khuyết bên dưới nếu muốn khôi phục hoặc đổi từ.',
                  )
                  return
                }
              } else if (candidateBlanks.length > 0) {
                setSelection(undefined)
                setSelectionHint(
                  'Hãy bôi đen từ trong đoạn văn và bấm "Tạo từ khuyết" thay vì gõ tay ký hiệu [n:___].',
                )
                return
              }
              save(candidateText)
            }}
            onDoubleClick={(event) => {
              const el = event.currentTarget
              const rawStart = el.selectionStart
              const rawEnd = el.selectionEnd
              const { start, end, word } = trimWordSelection(text, rawStart, rawEnd)
              if (word && (start !== rawStart || end !== rawEnd)) {
                el.setSelectionRange(start, end)
              }
              applySelection(part, text, start, end)
            }}
            onSelect={(event) => {
              const { selectionStart, selectionEnd } = event.currentTarget
              applySelection(part, text, selectionStart, selectionEnd)
            }}
          />
          {selection?.part === part && blanks.length < maxBlanks && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <strong>{selection.word}</strong>
              <label>
                Ký tự gợi ý{' '}
                <select
                  className="rounded border p-2"
                  value={prefix}
                  onChange={(e) => setPrefix(Number(e.target.value))}
                >
                  {Array.from(selection.word, (_, n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="rounded-lg bg-blue-800 px-3 py-2 text-white"
                onClick={insert}
              >
                Tạo từ khuyết
              </button>
            </div>
          )}
          {selection?.part === part && blanks.length >= maxBlanks && (
            <p className="text-xs font-medium text-amber-700">
              Đã đạt tối đa {maxBlanks} từ khuyết cho câu hỏi này.
            </p>
          )}
          <p className="whitespace-pre-wrap text-sm text-blue-900">{text.replace(marker, '($1) $2')}</p>
        </div>
      ))}
      {freeform && (
        <div>
          <button
            type="button"
            className="rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-900 hover:bg-blue-50"
            onClick={() => save([...parts, ''].join('\n\n'))}
          >
            + Thêm đoạn văn
          </button>
        </div>
      )}
      {selectionHint && <p className="text-xs font-medium text-amber-700">{selectionHint}</p>}
      <div className="flex flex-wrap gap-2">
        {blanks.map((match, i) => {
          const [, n, hint] = match
          const itemIndex = Number(n) - 1
          return (
            <button
              key={`${n}-${i}`}
              type="button"
              className="rounded border border-blue-200 px-3 py-2 text-sm"
              aria-label={'Bỏ chỗ khuyết ' + n}
              onClick={() => removeBlank(match)}
            >
              {n}. {items[itemIndex]?.promptText} · {hint} ×
            </button>
          )
        })}
      </div>
      <FieldError message={error} />
    </fieldset>
  )
}
