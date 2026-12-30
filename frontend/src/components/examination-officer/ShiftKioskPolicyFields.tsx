import type { CheckInPhotoPolicy } from '@/types/officialExam.types'
import { FilterDropMenu } from '@/components/common/FilterDropMenu'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'

import { DEFAULT_SHIFT_KIOSK_POLICY, type ShiftKioskPolicy } from './shiftKioskPolicy'

const flags = [
  [
    'allowMultipleDisplays',
    'Cho phép nhiều màn hình',
  ],
  [
    'enforceUniqueDevice',
    'Kiểm tra trùng thiết bị trong ca',
  ],
  [
    'enableKeyboardLockdown',
    'Khóa phím Windows và tổ hợp chuyển ứng dụng',
  ],
  [
    'enableFocusMonitoring',
    'Giám sát mất focus',
  ],
] as const

interface ShiftKioskPolicyFieldsProps {
  value: ShiftKioskPolicy
  disabled?: boolean
  showCamera?: boolean
  onChange: (key: keyof ShiftKioskPolicy, value: ShiftKioskPolicy[keyof ShiftKioskPolicy]) => void
}

export function ShiftKioskPolicyFields({
  value,
  disabled,
  showCamera = false,
  onChange,
}: ShiftKioskPolicyFieldsProps) {
  return (
    <fieldset className={cn(eoUi.insetBox, 'grid gap-3 px-4 py-3')} disabled={disabled}>
      <legend className="px-1 text-xs font-bold text-[#1E3A5F]">Cấu hình chung</legend>
      {showCamera ? (
        <div className="grid min-w-0 gap-1 text-xs font-semibold text-[#1E3A5F]">
          <span>Ảnh điểm danh</span>
          <FilterDropMenu
            label="Ảnh điểm danh"
            value={value.checkInPhotoPolicy ?? DEFAULT_SHIFT_KIOSK_POLICY.checkInPhotoPolicy}
            options={[
              {
                value: 'REQUIRED_WITH_PROCTOR_FALLBACK',
                label: 'Bắt buộc ảnh, cho phép Giám thị đối chiếu khi không có camera',
              },
              { value: 'REQUIRED_PHOTO_ONLY', label: 'Bắt buộc chụp ảnh' },
              { value: 'DISABLED', label: 'Tắt kiểm tra ảnh' },
            ]}
            onChange={(nextPolicy) =>
              onChange('checkInPhotoPolicy', nextPolicy as CheckInPhotoPolicy)
            }
            buttonClassName="h-10"
            wrapOptions
          />
        </div>
      ) : null}
      {flags.map(([key, label]) => (
        <label key={key} className="flex items-start gap-3 text-xs text-[#334155]">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[#1C4D8D]"
            checked={value[key] ?? DEFAULT_SHIFT_KIOSK_POLICY[key]}
            onChange={(event) => onChange(key, event.target.checked)}
          />
          <span>
            <strong className="block text-[#1E3A5F]">{label}</strong>
          </span>
        </label>
      ))}
    </fieldset>
  )
}
