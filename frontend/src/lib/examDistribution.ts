import type { ExamDistributionMode } from '@/types/officialExam.types'

export function distributionDescription(mode?: ExamDistributionMode) {
  switch (mode) {
    case 'SHARED_PER_SHIFT':
      return 'Hệ thống chọn một đề chung cho mọi phòng cùng ca. Mỗi ca dùng một đề khác nhau.'
    case 'UNIQUE_PER_STUDENT':
      return 'Mỗi thí sinh trong phòng nhận đề khác nhau. Các phòng cùng ca có thể dùng chung bộ đề. Không dùng lại đề giữa các ca.'
    case 'LEGACY':
      return 'Đợt thi cũ giữ quy tắc không trùng đề trong cùng phòng.'
    default:
      return ''
  }
}

export function distributionModeBadgeLabel(mode?: ExamDistributionMode): string {
  switch (mode) {
    case 'SHARED_PER_SHIFT':
      return 'ENT/PEN · Chung 1 đề/ca · Khác đề giữa các ca'
    case 'UNIQUE_PER_STUDENT':
      return 'SE · Mỗi thí sinh trong phòng 1 đề riêng'
    case 'LEGACY':
      return 'Chế độ cũ · Không trùng đề trong phòng'
    default:
      return ''
  }
}
