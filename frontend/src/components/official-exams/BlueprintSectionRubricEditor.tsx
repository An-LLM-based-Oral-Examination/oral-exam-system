import { useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  Check,
  Ellipsis,
  FileSpreadsheet,
  Pencil,
  Plus,
  Scale,
  Trash2,
} from 'lucide-react'
import { FilterDropMenu } from '../common/FilterDropMenu'
import { ds } from '@/design/system'
import { roundWeight } from '@/lib/questionValidation'
import {
  buildInteractiveSpeakingBlueprintRubric,
  buildMonologueSpeakingBlueprintRubric,
  buildPenWritingBlueprintRubric,
} from '@/lib/speakingRubricTemplates'
import { userMessage } from '@/lib/userMessage'
import { cn } from '@/lib/utils'
import { officialBlueprintService } from '@/services/officialBlueprint.service'
import type { BlueprintRubricDto as Rubric } from '@/types/mf04V3.types'

interface Props {
  courseId: string
  sectionLocalId: string
  sectionTitle: string
  isEnglishCourse: boolean
  rubric: Rubric | null
  disabled?: boolean
  scope?: 'section' | 'slot'
  onChange: (rubric: Rubric | null) => void
  workspace?: RefObject<HTMLDivElement | null>
  onWorkspaceChange?: (close: (() => void) | null) => void
}

const templates = [
  {
    value: 'mono',
    label: 'Speaking – Monologue (4 tiêu chí)',
    build: buildMonologueSpeakingBlueprintRubric,
  },
  {
    value: 'interactive',
    label: 'Speaking – Interactive (5 tiêu chí)',
    build: buildInteractiveSpeakingBlueprintRubric,
  },
  { value: 'writing', label: 'Writing (4 tiêu chí)', build: buildPenWritingBlueprintRubric },
]
const outline = cn(ds.outlineButton, 'min-h-9 px-3 text-xs')
const link =
  'inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-2 text-xs font-bold text-[#1C4D8D] hover:bg-[#E7F3FB] disabled:opacity-50'
const label = 'grid min-w-0 content-start gap-1 text-xs font-semibold text-[#49698C]'
const field = cn(ds.field, 'w-full min-w-0 text-sm font-normal')
const descriptionField = cn(field, '[field-sizing:content] h-auto min-h-10 resize-none py-2')
const total = (r: Rubric) =>
  r.criteria.reduce((sum, c) => sum + Math.round((c.maxScore || 0) * 100), 0) / 100
const criterion = (index: number, score = 0) => ({
  id: null,
  criterionName: 'Tiêu chí ' + (index + 1),
  description: '',
  maxScore: score,
  weight: roundWeight(score),
  bloomLevel: null,
  orderIndex: index + 1,
  bandDescriptors: null,
})

export function BlueprintSectionRubricEditor({
  courseId,
  sectionLocalId,
  sectionTitle,
  isEnglishCourse,
  rubric,
  disabled = false,
  scope = 'section',
  onChange,
  workspace,
  onWorkspaceChange,
}: Props) {
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [menu, setMenu] = useState(false)
  const [detail, setDetail] = useState<{ data: Rubric; readOnly: boolean } | null>(null)
  const locked = disabled || busy
  function close() {
    setDetail(null)
    onWorkspaceChange?.(null)
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }))
  }
  function open(data: Rubric, readOnly = false) {
    setMenu(false)
    setError('')
    setDetail({ data, readOnly })
    onWorkspaceChange?.(close)
  }
  async function importFile(file?: File) {
    if (!file || locked) return
    if (!file.name.toLowerCase().endsWith('.xlsx')) return setError('Chỉ hỗ trợ tệp .xlsx.')
    if (file.size > 2 * 1024 * 1024) return setError('Tệp Excel tối đa 2 MB.')
    setBusy(true)
    setError('')
    try {
      const parsed = await officialBlueprintService.parseRubricXlsx(courseId, file)
      if (input.current) open(parsed)
    } catch (e) {
      setError(userMessage(e, 'Không đọc được bảng tiêu chí.'))
    } finally {
      setBusy(false)
    }
  }
  if (detail) {
    const view = (
      <RubricDetail
        initial={detail.data}
        readOnly={detail.readOnly}
        onClose={close}
        onApply={(next) => {
          onChange(next)
          close()
        }}
      />
    )
    return workspace?.current ? createPortal(view, workspace.current) : view
  }
  const choose = isEnglishCourse && (
    <FilterDropMenu
      label={rubric ? 'Đổi mẫu' : 'Chọn mẫu'}
      value=""
      options={templates}
      disabled={locked}
      menuMinWidth={300}
      wrapOptions
      triggerShape="rounded"
      className="min-w-40 flex-1"
      onChange={(value) => {
        const item = templates.find((t) => t.value === value)
        if (!item) return
        setError('')
        if (rubric) open(item.build())
        else onChange(item.build())
      }}
    />
  )
  const upload = (
    <button
      className={outline}
      type="button"
      disabled={locked}
      onClick={() => input.current?.click()}
    >
      <FileSpreadsheet className="size-4" />
      {busy ? 'Đang nhập…' : 'Nhập Excel'}
    </button>
  )
  return (
    <div className="min-w-0 space-y-2" id={'sec-rubric-name-' + sectionLocalId} tabIndex={-1}>
      <input
        hidden
        ref={input}
        type="file"
        accept=".xlsx"
        aria-label="Tệp tiêu chí"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          void importFile(file)
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-bold text-[#0F2854]">
          <Scale className="size-4" />
          {scope === 'slot' ? 'Tiêu chí chấm riêng của câu' : 'Tiêu chí chấm chung của phần'}
        </h4>
        {rubric && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              className={link}
              disabled={locked}
              onClick={() => open(rubric, true)}
            >
              Xem chi tiết
            </button>
            <button
              type="button"
              className={outline}
              ref={trigger}
              disabled={locked}
              onClick={() => open(rubric)}
            >
              <Pencil className="size-3.5" />
              Chỉnh sửa
            </button>
            <button
              className={link}
              aria-expanded={menu}
              aria-label="Tùy chọn tiêu chí"
              type="button"
              disabled={locked}
              onClick={() => setMenu(!menu)}
            >
              <Ellipsis
                className={cn(
                  'size-5 transition-transform duration-200 motion-reduce:transition-none',
                  menu && 'rotate-90',
                )}
              />
            </button>
          </div>
        )}
      </div>
      <div
        inert={Boolean(rubric && !menu)}
        className={cn(
          'grid transition-[grid-template-rows,opacity,margin] duration-200 ease-out motion-reduce:transition-none',
          rubric && !menu ? 'mb-0 grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 p-0.5">
            {choose}
            {upload}
            {rubric ? (
              <button
                type="button"
                disabled={locked}
                className={cn(link, 'text-[#c2415b]')}
                onClick={() => {
                  setMenu(false)
                  setError('')
                  onChange(null)
                }}
              >
                <Trash2 className="size-4" />
                Gỡ tiêu chí
              </button>
            ) : (
              <button
                type="button"
                ref={trigger}
                className={outline}
                disabled={locked}
                onClick={() =>
                  open({
                    id: null,
                    name: sectionTitle.trim() ? 'Rubric — ' + sectionTitle.trim() : 'Rubric',
                    description: '',
                    totalMaxScore: 10,
                    criteria: [criterion(0, 5), criterion(1, 5)],
                  })
                }
              >
                <Plus className="size-4" />
                Tạo mới
              </button>
            )}
          </div>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs text-[#c2415b]">
          {error}
        </p>
      )}
      {rubric && (
        <div className="overflow-hidden rounded-xl border border-[#B8D1EA] bg-white text-sm text-[#0F2854]">
          <div className="space-y-1 px-4 py-2 wrap-anywhere">
            <p className="font-bold">{rubric.name}</p>
            {rubric.description && <p className="text-xs text-[#49698C]">{rubric.description}</p>}
          </div>
          <table className="w-full text-right tabular-nums [&_td]:px-4 [&_td]:py-1 [&_th]:px-4 [&_th]:py-1.5">
            <thead className="bg-[#F1F7FC] text-xs text-[#49698C]">
              <tr>
                <th className="text-left">Tiêu chí</th>
                <th>Điểm</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE8F2]">
              {rubric.criteria.map((c, i) => (
                <tr key={i}>
                  <td className="text-left wrap-anywhere">{c.criterionName}</td>
                  <td>{c.maxScore}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="border-t border-[#B8D1EA] bg-[#F8FBFD] font-bold">
              <tr>
                <td className="text-left">Tổng</td>
                <td>{total(rubric)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  )
}

function RubricDetail({
  initial,
  readOnly,
  onClose,
  onApply,
}: {
  initial: Rubric
  readOnly: boolean
  onClose: () => void
  onApply: (next: Rubric) => void
}) {
  const [draft, setDraft] = useState(initial)
  const [view, setView] = useState(readOnly)
  const [index, setIndex] = useState(0)
  const [message, setMessage] = useState('')
  const rows = draft.criteria
  const current = rows[index]
  const bands = current?.bandDescriptors ?? []
  const score = total(draft)
  function patch(next: Partial<Rubric>) {
    setMessage('')
    setDraft({ ...draft, ...next })
  }
  function edit(change: Partial<Rubric['criteria'][number]>) {
    patch({ criteria: rows.map((c, i) => (i === index ? { ...c, ...change } : c)) })
  }
  function distribute() {
    patch({
      criteria: rows.map((c, i) => {
        const maxScore = (Math.floor(1000 / rows.length) + (i < 1000 % rows.length ? 1 : 0)) / 100
        return { ...c, maxScore, weight: roundWeight(maxScore) }
      }),
    })
  }
  function apply() {
    if (!draft.name.trim()) return setMessage('Thiếu tên Rubric.')
    if (rows.length < 2 || rows.length > 10) return setMessage('Cần từ 2 đến 10 tiêu chí.')
    const invalid = rows.findIndex(
      (c) =>
        !c.criterionName.trim() ||
        !(c.maxScore >= 0.01 && c.maxScore <= 10) ||
        c.bandDescriptors?.some((b) => !b.descriptor.trim()),
    )
    if (invalid >= 0) {
      setIndex(invalid)
      return setMessage('Tiêu chí ' + (invalid + 1) + ' thiếu tên, điểm hoặc mô tả mức điểm.')
    }
    if (score !== 10) return setMessage('Tổng điểm phải bằng 10.')
    onApply({
      ...draft,
      criteria: rows.map((c, i) => ({ ...c, orderIndex: i + 1, weight: roundWeight(c.maxScore) })),
    })
  }
  return (
    <div className="flex h-full min-h-0 flex-col text-sm text-[#0F2854]">
      <div className="flex shrink-0 items-center justify-between border-b border-[#DCE8F2] px-4 py-2">
        <button type="button" autoFocus className={link} onClick={onClose}>
          <ArrowLeft className="size-4" />
          Khung đề
        </button>
        <strong>{view ? 'Chi tiết Rubric' : 'Chỉnh sửa Rubric'}</strong>
        <span className="font-bold tabular-nums">{score} / 10 đ</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto md:flex md:flex-col">
        <div className="grid max-h-[30dvh] shrink-0 items-start gap-3 overflow-y-auto border-b border-[#DCE8F2] p-4 md:grid-cols-[2fr_3fr]">
          {view ? (
            <>
              <strong className="wrap-anywhere">{draft.name}</strong>
              <p className="wrap-anywhere text-[#49698C]">{draft.description}</p>
            </>
          ) : (
            <>
              <label className={label}>
                Tên Rubric
                <input
                  maxLength={200}
                  className={field}
                  value={draft.name}
                  onChange={(e) => patch({ name: e.target.value })}
                />
              </label>
              <label className={label}>
                Mô tả
                <textarea
                  rows={1}
                  maxLength={500}
                  className={descriptionField}
                  value={draft.description ?? ''}
                  onChange={(e) => patch({ description: e.target.value })}
                />
              </label>
            </>
          )}
        </div>
        <div className="grid min-h-0 flex-1 md:grid-cols-[28%_1fr]">
          <div className="space-y-1 overflow-y-auto border-r border-[#DCE8F2] bg-[#F8FBFD] p-3">
            {rows.map((c, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={index === i}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left hover:bg-[#E7F3FB]',
                  index === i && 'bg-[#E7F3FB] font-bold text-[#1C4D8D]',
                )}
                onClick={() => setIndex(i)}
              >
                <span className="wrap-anywhere">{c.criterionName || 'Tiêu chí ' + (i + 1)}</span>
                <span className="shrink-0 tabular-nums">{c.maxScore || 0} đ</span>
              </button>
            ))}
            {!view && (
              <div className="flex flex-wrap justify-between border-t border-[#DCE8F2] pt-2">
                <button
                  type="button"
                  className={link}
                  disabled={rows.length >= 10}
                  onClick={() => {
                    patch({ criteria: [...rows, criterion(rows.length)] })
                    setIndex(rows.length)
                  }}
                >
                  <Plus className="size-4" />
                  Thêm tiêu chí
                </button>
                <button type="button" className={link} disabled={!rows.length} onClick={distribute}>
                  Chia đều điểm
                </button>
              </div>
            )}
          </div>
          {current && (
            <div key={index} className="min-w-0 space-y-4 overflow-y-auto p-5">
              {view ? (
                <>
                  <h4 className="text-base font-bold wrap-anywhere">
                    {current.criterionName} · {current.maxScore} đ
                  </h4>
                  <p className="wrap-anywhere whitespace-pre-wrap">{current.description}</p>
                </>
              ) : (
                <>
                  <div className="flex items-end gap-3">
                    <label className={cn(label, 'flex-1')}>
                      Tên tiêu chí
                      <input
                        className={field}
                        maxLength={200}
                        value={current.criterionName}
                        onChange={(e) => edit({ criterionName: e.target.value })}
                      />
                    </label>
                    <label className={cn(label, 'w-24')}>
                      Điểm tối đa
                      <input
                        className={field}
                        type="number"
                        step="0.01"
                        min="0.01"
                        max="10"
                        value={Number.isFinite(current.maxScore) ? current.maxScore : ''}
                        onChange={(e) => edit({ maxScore: e.target.valueAsNumber })}
                      />
                    </label>
                    <button
                      type="button"
                      className={link}
                      aria-label="Xóa tiêu chí"
                      disabled={rows.length <= 2}
                      onClick={() => {
                        patch({ criteria: rows.filter((_, i) => i !== index) })
                        setIndex(Math.min(index, rows.length - 2))
                      }}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                  <label className={label}>
                    Mô tả tiêu chí
                    <textarea
                      className={descriptionField}
                      rows={1}
                      maxLength={500}
                      value={current.description ?? ''}
                      onChange={(e) => edit({ description: e.target.value })}
                    />
                  </label>
                </>
              )}
              {(bands.length > 0 || !view) && (
                <div className="flex items-center justify-between border-b border-[#DCE8F2] pb-2">
                  <strong>Mô tả từng mức điểm</strong>
                  {!view && (
                    <button
                      type="button"
                      className={link}
                      onClick={() =>
                        edit({
                          bandDescriptors: bands.length
                            ? null
                            : ['10', '8', '6', '4', '2', '<2'].map((band) => ({
                                band,
                                descriptor: '',
                              })),
                        })
                      }
                    >
                      {bands.length ? 'Xóa các mức điểm' : 'Thêm các mức điểm'}
                    </button>
                  )}
                </div>
              )}
              {bands.length > 0 && (
                <div className="divide-y divide-[#DCE8F2] overflow-hidden rounded-xl border border-[#DCE8F2] bg-white">
                  {bands.map((b, i) => (
                    <div
                      className={cn(
                        'grid min-h-12 items-center gap-3 px-3 py-2.5',
                        view
                          ? 'grid-cols-[3rem_minmax(0,1fr)]'
                          : 'grid-cols-[3rem_minmax(0,1fr)_auto]',
                      )}
                      key={b.band}
                    >
                      <strong className="rounded-lg bg-[#E7F3FB] px-1 py-1 text-center wrap-anywhere tabular-nums">
                        {b.band}
                      </strong>
                      {view ? (
                        <p className="wrap-anywhere whitespace-pre-wrap">{b.descriptor}</p>
                      ) : (
                        <>
                          <textarea
                            aria-label={'Mô tả mức điểm ' + b.band}
                            rows={1}
                            maxLength={1500}
                            className={descriptionField}
                            value={b.descriptor}
                            onChange={(e) =>
                              edit({
                                bandDescriptors: bands.map((item, j) =>
                                  j === i ? { ...item, descriptor: e.target.value } : item,
                                ),
                              })
                            }
                          />
                          <button
                            type="button"
                            aria-label={'Xóa mức điểm ' + b.band}
                            className={link}
                            onClick={() =>
                              edit({
                                bandDescriptors:
                                  bands.length === 1 ? null : bands.filter((_, j) => i !== j),
                              })
                            }
                          >
                            <Trash2 className="size-4" />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[#B8D1EA] bg-[#F8FBFD] px-4 py-3">
        {message && (
          <p role="alert" className="mr-auto text-xs text-[#c2415b]">
            {message}
          </p>
        )}
        <button type="button" className={outline} onClick={onClose}>
          {view ? 'Đóng' : 'Hủy'}
        </button>
        {view ? (
          <button type="button" className={ds.primaryButton} onClick={() => setView(false)}>
            Chỉnh sửa
          </button>
        ) : (
          <button type="button" className={ds.primaryButton} onClick={apply}>
            <Check className="size-4" />
            Áp dụng thay đổi
          </button>
        )}
      </div>
    </div>
  )
}
