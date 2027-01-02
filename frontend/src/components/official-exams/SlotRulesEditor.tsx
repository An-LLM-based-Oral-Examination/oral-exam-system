import { Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { FilterSwitch } from '@/components/common/FilterSwitch'
import { fieldLabelClass } from '@/components/common/formFieldClasses'
import { ds } from '@/design/system'
import { cn } from '@/lib/utils'
import type { ItemGroupRule, RoleplayResponseMode, RoleplayRules } from '@/types/mf04V3.types'
import { roleplayResponseLabels } from '@/lib/roleplayResponse'

import { rulesError } from '@/lib/paperPresentation'

type Props = {
  showRequiredErrors?: boolean
  limits?: ReactNode
  code?: string | null
  archetypeCode?: string | null
  groups: ItemGroupRule[]
  roles?: RoleplayRules | null
  onGroups: (value: ItemGroupRule[]) => void
  onRoles: (value: RoleplayRules | null) => void
}

const field = cn(ds.field, 'block h-10 min-w-0 pr-2 pl-3 text-sm tracking-normal')
const columns = 'grid grid-cols-[7rem_minmax(0,1fr)_5rem_5rem_2.5rem] items-center gap-2'
const numberField = cn(field, 'text-left tabular-nums')
const panel = 'mt-3 space-y-3 border-t border-[#DCE8F2] pt-3 text-sm text-[#0F2854]'
export function SlotRulesEditor({
  limits,
  code,
  archetypeCode,
  groups,
  roles,
  onGroups,
  onRoles,
  showRequiredErrors = false,
}: Props) {
  const error = rulesError(groups, roles)
  const normalizedArchetype = archetypeCode?.trim().toUpperCase() ?? ''
  const isRoleplay = normalizedArchetype === 'AI_ROLEPLAY' || code === 'AI_ROLEPLAY'
  const isMultiItemGroup =
    normalizedArchetype === 'STIMULUS_MULTI_ORAL' ||
    (!normalizedArchetype &&
      ['LISTENING_SPEAKING', 'READING_MULTI_ORAL', 'CUE_CARD_MULTI'].includes(code ?? ''))
  if (isRoleplay)
    return (
      <div className={panel}>
        {limits}
        <label className={cn(fieldLabelClass(), 'flex flex-wrap items-center justify-between gap-2')}>
          Phản hồi của AI
          <select
            className={cn(field, 'w-full sm:w-auto')}
            value={roles?.responseMode ?? ''}
            onChange={(event) => onRoles({
              minCues: roles?.minCues ?? 0,
              maxCues: roles?.maxCues ?? 10,
              responseMode: event.target.value as RoleplayResponseMode,
            })}
          >
            {!roles?.responseMode && <option value="" disabled>Giữ cấu hình cũ</option>}
            {Object.entries(roleplayResponseLabels).map(([mode, label]) =>
              <option key={mode} value={mode}>{label}</option>)}
          </select>
        </label>
        {roles?.responseMode && (
          <p className="text-xs text-slate-600">
            Hội thoại không giới hạn số lượt trong thời gian làm bài.
            {roles.responseMode === 'AUDIO_ONLY' && ' Mỗi phản hồi chỉ phát một lần. Sinh viên có thể hỏi lại bằng lời.'}
            {roles.responseMode === 'AUDIO_AND_TEXT' && ' Sinh viên có thể nghe lại hoặc đọc lời thoại.'}
          </p>
        )}
        <div className="grid items-center gap-3 sm:grid-cols-2">
          {!roles?.responseMode && <FilterSwitch
            formField
            checked={!!roles}
            label="Bắt buộc phân vai"
            title="Bắt buộc vai sinh viên và vai giám khảo AI"
            onChange={(checked) => onRoles(checked ? { minCues: 0, maxCues: 10 } : null)}
          />}
          {roles && (
            <div className="grid grid-cols-2 gap-3 sm:col-span-2">
              {(['minCues', 'maxCues'] as const).map((key) => (
                <label
                  key={key}
                  className={cn(
                    fieldLabelClass(),
                    'flex min-w-0 items-center justify-between gap-2',
                  )}
                >
                  {key === 'minCues' ? 'Gợi ý tối thiểu' : 'Gợi ý tối đa'}
                  <input
                    className={cn(ds.field, 'h-10 w-16 shrink-0 px-2 text-center tabular-nums')}
                    type="number"
                    min={0}
                    max={10}
                    value={Number.isNaN(roles[key]) ? '' : roles[key]}
                    onChange={(e) => onRoles({ ...roles, [key]: e.target.valueAsNumber })}
                  />
                </label>
              ))}
            </div>
          )}
        </div>
        {error && (
          <p role="alert" className="text-rose-700">
            {error}
          </p>
        )}
      </div>
    )
  if (!isMultiItemGroup) return limits ? <div className={panel}>{limits}</div> : null
  const total = groups.reduce((n, g) => n + g.count, 0)
  return (
    <div className={panel}>
      {limits}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold">
          Nhóm câu hỏi{' '}
          {groups.length > 0 && (
            <span className="ml-1 inline-flex rounded-full border border-[#B5D0EA] bg-[#E7F3FB] px-2 py-0.5 text-xs font-semibold text-[#1C4D8D]">
              {groups.length} nhóm · {total} câu con
            </span>
          )}
        </span>
        <button
          type="button"
          className={cn(ds.outlineButton, ds.listRowAction)}
          disabled={total >= 20}
          onClick={() => {
            let id = groups.length + 1
            while (groups.some((g) => g.code === 'GROUP_' + id)) id++
            onGroups([...groups, { code: 'GROUP_' + id, label: '', count: 1, weight: 1 }])
          }}
        >
          + Thêm nhóm
        </button>
      </div>

      {groups.length > 0 && (
        <div className="overflow-x-auto">
          <div className="min-w-[29rem] space-y-2 p-0.5">
            <div className={cn(columns, fieldLabelClass())}>
              <span>Mã nhóm</span>
              <span>Tên nhóm</span>
              <span>Số câu</span>
              <span title="Áp dụng cho từng câu trong nhóm">Trọng số</span>
            </div>{' '}
            {groups.map((g, i) => {
              const patch = (change: Partial<ItemGroupRule>) =>
                onGroups(groups.map((row, j) => (i === j ? { ...row, ...change } : row)))
              return (
                <div key={i} className={columns} role="group" aria-label={'Nhóm ' + (i + 1)}>
                  <input
                    aria-label="Mã nhóm"
                    className={field}
                    placeholder="GROUP_1"
                    maxLength={40}
                    value={g.code}
                    onChange={(e) => patch({ code: e.target.value.toUpperCase() })}
                  />

                  <input
                    aria-label="Tên nhóm"
                    className={field}
                    placeholder="Ví dụ: Từ vựng"
                    maxLength={100}
                    value={g.label}
                    onChange={(e) => patch({ label: e.target.value })}
                  />

                  <input
                    aria-label="Số câu"
                    className={numberField}
                    type="number"
                    min={1}
                    max={20}
                    value={g.count || ''}
                    onChange={(e) => patch({ count: Number(e.target.value) })}
                  />

                  <input
                    aria-label="Trọng số"
                    className={numberField}
                    type="number"
                    min={0.01}
                    max={100}
                    step={0.01}
                    value={g.weight || ''}
                    onChange={(e) => patch({ weight: Number(e.target.value) })}
                  />

                  <button
                    type="button"
                    className={cn(ds.dangerOutlineButton, 'h-10 w-10 self-end p-0')}
                    aria-label={'Xóa nhóm ' + (i + 1)}
                    title={'Xóa nhóm ' + (i + 1)}
                    onClick={() => onGroups(groups.filter((_, j) => j !== i))}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {error && (showRequiredErrors || groups.every((group) => group.label.trim())) && (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      )}
    </div>
  )
}
