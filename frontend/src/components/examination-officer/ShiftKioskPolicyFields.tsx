import type { CheckInPhotoPolicy } from '@/types/officialExam.types'
import { cn } from '@/lib/utils'
import { eoUi } from './eoUi'

import { DEFAULT_SHIFT_KIOSK_POLICY, type ShiftKioskPolicy } from './shiftKioskPolicy'

const flags = [
  [
    'allowMultipleDisplays',
    'Cho phép nhiều màn hình',
    'Cho phép trình chiếu Duplicate hoặc Extend mà không tính vi phạm nhiều màn hình.',
  ],
  [
    'enforceUniqueDevice',
    'Kiểm tra trùng thiết bị trong ca',
    'Khi tắt, máy được dùng lại sau khi vé trước kết thúc; các phiên đang hoạt động vẫn không được dùng chung máy.',
  ],
  [
    'enableKeyboardLockdown',
    'Khóa phím Windows và tổ hợp chuyển ứng dụng',
    'Khi bật, Desktop chặn phím Windows, Alt+Tab, Alt+Esc, Alt+F4 và Ctrl+Esc sau đăng nhập.',
  ],
  [
    'enableFocusMonitoring',
    'Giám sát mất focus',
    'Khi tắt, chuyển cửa sổ để demo không bị tính vi phạm mất focus. Khóa bàn phím được cấu hình riêng.',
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
      <legend className="px-1 text-xs font-bold text-[#1E3A5F]">Chính sách thiết bị Kiosk</legend>
      {showCamera ? (
        <label className="grid gap-1 text-xs font-semibold text-[#1E3A5F]">
          Ảnh điểm danh
          <select
            className={eoUi.selectField}
            value={value.checkInPhotoPolicy ?? DEFAULT_SHIFT_KIOSK_POLICY.checkInPhotoPolicy}
            onChange={(event) =>
              onChange('checkInPhotoPolicy', event.target.value as CheckInPhotoPolicy)
            }
          >
            <option value="REQUIRED_WITH_PROCTOR_FALLBACK">
              Bắt buộc ảnh, cho phép Giám thị đối chiếu khi không có camera
            </option>
            <option value="REQUIRED_PHOTO_ONLY">Bắt buộc chụp ảnh</option>
            <option value="DISABLED">Tắt kiểm tra ảnh</option>
          </select>
        </label>
      ) : null}
      {flags.map(([key, label, description]) => (
        <label key={key} className="flex items-start gap-3 text-xs text-[#334155]">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-[#1C4D8D]"
            checked={value[key] ?? DEFAULT_SHIFT_KIOSK_POLICY[key]}
            onChange={(event) => onChange(key, event.target.checked)}
          />
          <span>
            <strong className="block text-[#1E3A5F]">{label}</strong>
            {description}
          </span>
        </label>
      ))}
    </fieldset>
  )
}
