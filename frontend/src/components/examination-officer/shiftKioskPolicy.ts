import type { CheckInPhotoPolicy } from '@/types/officialExam.types'

export interface ShiftKioskPolicy {
  checkInPhotoPolicy?: CheckInPhotoPolicy
  allowMultipleDisplays?: boolean
  enforceUniqueDevice?: boolean
  enableKeyboardLockdown?: boolean
  enableFocusMonitoring?: boolean
}

export const DEFAULT_SHIFT_KIOSK_POLICY = {
  checkInPhotoPolicy: 'REQUIRED_WITH_PROCTOR_FALLBACK',
  allowMultipleDisplays: false,
  enforceUniqueDevice: true,
  enableKeyboardLockdown: true,
  enableFocusMonitoring: true,
} satisfies Required<ShiftKioskPolicy>
