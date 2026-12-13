import type { SystemConfigItem } from '@/services/admin.service'

export interface MF01ConfigRule {
  label: string
  valueType?: 'integer' | 'boolean'
  min: number
  max: number
  defaultValue: string
  description: string
  validate?: (val: number, allConfigs: SystemConfigItem[]) => string | null
}

export const MF01_CONFIG_RULES: Record<string, MF01ConfigRule> = {
  MaxPracticeFollowUpQuestions: {
    label: 'Số câu hỏi phụ tối đa',
    min: 1,
    max: 5,
    defaultValue: '2',
    description: 'Số câu hỏi phụ tối đa khi điểm câu gốc trong [4.0, 8.0] (1 đến 5, mặc định 2).',
  },
  MaxPracticeQuestionsPerSession: {
    label: 'Số câu hỏi tối đa mỗi phiên đơn',
    min: 1,
    max: 50,
    defaultValue: '10',
    description:
      'Số lượng câu hỏi luyện tập tối đa trong một phiên đơn mức độ (1 đến 50 câu, mặc định 10).',
  },
  MinMixedPracticeQuestions: {
    label: 'Số câu hỏi tối thiểu (phiên hỗn hợp)',
    min: 3,
    max: 50,
    defaultValue: '3',
    description: 'Số câu hỏi tối thiểu trong phiên luyện tập hỗn hợp (3 đến 50 câu, không vượt quá số tối đa).',
    validate: (val, allConfigs) => {
      if (!Number.isInteger(val) || val < 3 || val > 50) {
        return 'Giá trị phải nằm trong khoảng từ 3 đến 50.'
      }
      const maxCfg = allConfigs.find(c => c.key === 'MaxMixedPracticeQuestions')
      if (maxCfg) {
        const maxVal = parseInt(maxCfg.value, 10)
        if (!isNaN(maxVal) && val > maxVal) {
          return `Số câu tối thiểu (${val}) không được lớn hơn số câu tối đa (${maxVal}).`
        }
      }
      return null
    },
  },
  MaxMixedPracticeQuestions: {
    label: 'Số câu hỏi tối đa (phiên hỗn hợp)',
    min: 3,
    max: 50,
    defaultValue: '10',
    description: 'Số câu hỏi tối đa trong phiên luyện tập hỗn hợp (3 đến 50 câu, không nhỏ hơn số tối thiểu).',
    validate: (val, allConfigs) => {
      if (!Number.isInteger(val) || val < 3 || val > 50) {
        return 'Giá trị phải nằm trong khoảng từ 3 đến 50.'
      }
      const minCfg = allConfigs.find(c => c.key === 'MinMixedPracticeQuestions')
      if (minCfg) {
        const minVal = parseInt(minCfg.value, 10)
        if (!isNaN(minVal) && val < minVal) {
          return `Số câu tối đa (${val}) không được nhỏ hơn số câu tối thiểu (${minVal}).`
        }
      }
      return null
    },
  },
  TranscriptBufferSeconds: {
    label: 'Thời gian đệm nghe lại & sửa đáp án (giây)',
    min: 10,
    max: 300,
    defaultValue: '60',
    description: 'Thời gian đệm nghe lại âm thanh và chỉnh sửa nội dung (10 đến 300 giây, mặc định 60 giây).',
  },
  SessionInactivityTimeoutMinutes: {
    label: 'Thời gian tự động đóng phiên (phút)',
    min: 1,
    max: 60,
    defaultValue: '5',
    description: 'Thời gian không tương tác trước khi tự động đóng phiên (1 đến 60 phút, mặc định 5 phút).',
  },
}

export const LIVE_PRACTICE_CONFIG_RULES: Record<string, MF01ConfigRule> = {
  'Practice:LiveEnabled': {
    label: 'Bật chế độ Trợ giảng AI Live',
    valueType: 'boolean',
    min: 0,
    max: 1,
    defaultValue: 'true',
    description: 'Công tắc bật/tắt toàn cục chế độ trò chuyện giọng nói thời gian thực cùng Trợ giảng AI Live (true hoặc false).',
  },
  'Practice:LiveMaxSessionsPerCoursePerDay': {
    label: 'Hạn ngạch Trợ giảng AI Live / môn / ngày',
    valueType: 'integer',
    min: 0,
    max: 20,
    defaultValue: '3',
    description: 'Số phiên Trợ giảng AI Live mặc định mỗi ngày cho từng môn học theo GMT+7 (0 đến 20, mặc định 3).',
  },
  'Practice:LiveMaxDurationSeconds': {
    label: 'Thời lượng tối đa mỗi phiên Trợ giảng AI Live (giây)',
    valueType: 'integer',
    min: 60,
    max: 600,
    defaultValue: '300',
    description: 'Thời lượng tối đa của một phiên Trợ giảng AI Live tính bằng giây (60 đến 600 giây, mặc định 300 giây).',
  },
  'Practice:LiveIdleTimeoutSeconds': {
    label: 'Thời gian im lặng tự đóng phiên Trợ giảng AI Live (giây)',
    valueType: 'integer',
    min: 15,
    max: 120,
    defaultValue: '45',
    description: 'Số giây sinh viên im lặng liên tiếp trước khi hệ thống tự đóng phiên (15 đến 120 giây, mặc định 45 giây).',
  },
  'Practice:LiveMaxOffTopicStrikes': {
    label: 'Số lần cảnh báo lạc đề tối đa',
    valueType: 'integer',
    min: 1,
    max: 5,
    defaultValue: '2',
    description: 'Số lần nhắc lạc đề tối đa trước khi tự động đóng phiên Trợ giảng AI Live (1 đến 5 lần, mặc định 2).',
  },
}

export const ALL_PRACTICE_CONFIG_RULES: Record<string, MF01ConfigRule> = {
  ...MF01_CONFIG_RULES,
  ...LIVE_PRACTICE_CONFIG_RULES,
}
