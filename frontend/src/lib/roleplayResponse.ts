import type { RoleplayResponseMode } from '@/types/mf04V3.types'

export const roleplayResponseLabels: Record<RoleplayResponseMode, string> = {
  TEXT_ONLY: 'Chỉ văn bản',
  AUDIO_ONLY: 'Chỉ âm thanh',
  AUDIO_AND_TEXT: 'Âm thanh và văn bản',
}
