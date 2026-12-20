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
