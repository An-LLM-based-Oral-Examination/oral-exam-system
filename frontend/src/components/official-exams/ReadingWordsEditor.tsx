import { RequiredMark } from '@/components/common/RequiredMark'
import { FieldError } from '@/components/common/formField'
import { createEmptySubItems, type ExamQuestionItemDraft } from '@/lib/examPaperAuthoring'

interface ReadingWordsEditorProps {
  items: ExamQuestionItemDraft[]
  min: number
  max: number
  disabled: boolean
  errors: Record<string, string | undefined>
  onChange: (items: ExamQuestionItemDraft[]) => void
}

export function ReadingWordsEditor({
  items,
  min,
  max,
  disabled,
  errors,
  onChange,
}: ReadingWordsEditorProps) {
  const count = Math.max(items.length, min)
  const rows = [...items, ...createEmptySubItems(count - items.length)]
  function commit(next: ExamQuestionItemDraft[]) {
    onChange(next.map((item, i) => ({ ...item, orderIndex: i + 1 })))
  }

  return (
    <fieldset disabled={disabled} className="rounded-xl border border-[#CBD8E6] p-3">
      <legend className="px-1 text-sm font-semibold text-[#0F2854]">
        Từ cần đọc · {min === max ? min : `${min}–${max}`} từ
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {rows.map((item, index) => {
          const error = errors[`item-${index}-prompt`] ?? errors[`item-${index}-expected`]
          return (
            <div key={item.id ?? index}>
              <div className="flex items-center gap-2">
                <label className="flex min-w-0 grow items-center gap-2 text-sm font-semibold">
                  <span className="shrink-0">Từ {index + 1}<RequiredMark /></span>
                  <input
                    className="min-w-0 flex-1 rounded-lg border border-[#9EB7D2] px-2 py-1.5"
                    value={item.promptText}
                    aria-invalid={Boolean(error)}
                    onChange={(event) => {
                      const word = event.target.value
                      commit(
                        rows.map((row, i) =>
                          i === index
                            ? { ...row, promptText: word, expectedAnswer: word.trim() }
                            : row,
                        ),
                      )
                    }}
                  />
                </label>
                {!disabled && count > min && (
                  <button
                    type="button"
                    aria-label={`Xóa từ ${index + 1}`}
                    className="text-sm font-medium text-[#9f1239]"
                    onClick={() => commit(rows.filter((_, i) => i !== index))}
                  >
                    Xóa
                  </button>
                )}
              </div>
              <FieldError message={error} />
            </div>
          )
        })}
      </div>
      {!disabled && count < max && (
        <button
          type="button"
          className="mt-3 text-sm font-bold text-[#1C4D8D]"
          onClick={() => commit([...rows, ...createEmptySubItems(1)])}
        >
          + Thêm từ
        </button>
      )}
      <FieldError message={errors.items} />
    </fieldset>
  )
}
