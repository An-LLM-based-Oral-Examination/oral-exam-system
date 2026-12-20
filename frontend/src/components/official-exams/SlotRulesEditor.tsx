import type { ItemGroupRule, RoleplayRules } from '@/types/mf04V3.types'

import { rulesError } from '@/lib/paperPresentation'

type Props = {
  code?: string | null
  archetypeCode?: string | null
  groups: ItemGroupRule[]
  roles?: RoleplayRules | null
  onGroups: (value: ItemGroupRule[]) => void
  onRoles: (value: RoleplayRules | null) => void
}

const field = 'mt-1 w-full rounded-lg border border-[#4988C4] bg-white px-2 py-2 text-sm'
const panel =
  'col-span-full space-y-3 rounded-xl border border-[#bed6ee] bg-[#f4faff] p-3 text-xs font-semibold text-[#0F2854]'
export function SlotRulesEditor({ code, archetypeCode, groups, roles, onGroups, onRoles }: Props) {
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
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={!!roles}
            onChange={(e) => onRoles(e.target.checked ? { minCues: 0, maxCues: 10 } : null)}
          />
          Bắt buộc vai sinh viên và vai giám khảo AI
        </label>
        {roles && (
          <div className="flex gap-3">
            {(['minCues', 'maxCues'] as const).map((key) => (
              <label key={key}>
                Số gợi ý {key === 'minCues' ? 'tối thiểu' : 'tối đa'}
                <input
                  className={field}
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
        {error && (
          <p role="alert" className="text-rose-700">
            {error}
          </p>
        )}
      </div>
    )
  if (!isMultiItemGroup)
    return null
  const total = groups.reduce((n, g) => n + g.count, 0)
  return (
    <div className={panel}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Nhóm câu hỏi {groups.length > 0 && '· ' + total + ' câu'}</strong>
        <button
          type="button"
          className="rounded-lg border border-[#4988C4] bg-white px-3 py-2 text-[#1C4D8D]"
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
      {groups.map((g, i) => {
        const patch = (change: Partial<ItemGroupRule>) =>
          onGroups(groups.map((row, j) => (i === j ? { ...row, ...change } : row)))
        return (
          <div
            key={i}
            className="grid grid-cols-2 items-end gap-2 lg:grid-cols-[1fr_2fr_1fr_1fr_auto]"
          >
            <label>
              Mã nhóm
              <input
                className={field}
                maxLength={40}
                value={g.code}
                onChange={(e) => patch({ code: e.target.value.toUpperCase() })}
              />
            </label>
            <label>
              Tên nhóm
              <input
                className={field}
                maxLength={100}
                value={g.label}
                onChange={(e) => patch({ label: e.target.value })}
              />
            </label>
            <label>
              Số câu
              <input
                className={field}
                type="number"
                min={1}
                max={20}
                value={g.count || ''}
                onChange={(e) => patch({ count: Number(e.target.value) })}
              />
            </label>
            <label>
              Trọng số / câu
              <input
                className={field}
                type="number"
                min={0.01}
                max={100}
                step={0.01}
                value={g.weight || ''}
                onChange={(e) => patch({ weight: Number(e.target.value) })}
              />
            </label>
            <button
              type="button"
              className="p-2 text-rose-700"
              aria-label={'Xóa nhóm ' + (i + 1)}
              onClick={() => onGroups(groups.filter((_, j) => j !== i))}
            >
              Xóa
            </button>
          </div>
        )
      })}
      {error && (
        <p role="alert" className="text-rose-700">
          {error}
        </p>
      )}
    </div>
  )
}
