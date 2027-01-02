export interface AdminRoleOption {
  value: string
  label: string
  shortLabel: string
}

export const ADMIN_ROLE_OPTIONS: readonly AdminRoleOption[] = [
  { value: 'student', label: 'Sinh viên', shortLabel: 'Sinh viên' },
  { value: 'lecturer', label: 'Giảng viên', shortLabel: 'Giảng viên' },
  { value: 'department_head', label: 'Trưởng bộ môn', shortLabel: 'Trưởng BM' },
  {
    value: 'examination_officer',
    label: 'Cán bộ khảo thí',
    shortLabel: 'Khảo thí',
  },
  { value: 'proctor', label: 'Giám thị phòng thi', shortLabel: 'Giám thị' },
  { value: 'admin', label: 'Quản trị viên', shortLabel: 'Quản trị viên' },
]

export const USER_STATUS_FILTER_OPTIONS = [
  { value: 'all', label: 'Tất cả trạng thái' },
  { value: 'active', label: 'Đang hoạt động' },
  { value: 'locked', label: 'Đã khóa' },
] as const

export const NOTIFICATION_TYPE_OPTIONS = [
  { value: 'SYSTEM_ANNOUNCEMENT', label: 'Thông báo hệ thống' },
  { value: 'ACADEMIC_NOTICE', label: 'Thông báo học vụ' },
  { value: 'MAINTENANCE_ALERT', label: 'Cảnh báo bảo trì' },
  { value: 'SECURITY_ALERT', label: 'Cảnh báo bảo mật' },
] as const

export const WORKFLOW_NOTIFICATION_TYPE_OPTIONS = [
  { value: 'EXAM_PREPARATION_REQUESTED', label: 'Yêu cầu chuẩn bị đề thi' },
  { value: 'EXAM_AUTHORING_ASSIGNED', label: 'Phân công soạn đề thi' },
  { value: 'EXAM_AUTHORING_ASSIGNMENT_REMOVED', label: 'Hủy phân công soạn đề' },
  { value: 'EXAM_SET_SUBMITTED', label: 'Nộp bộ đề chờ duyệt' },
  { value: 'EXAM_SET_APPROVED', label: 'Duyệt bộ đề thi' },
  { value: 'EXAM_SET_NEEDS_REVISION', label: 'Yêu cầu chỉnh sửa bộ đề' },
  { value: 'EXAM_SET_RETURNED_FOR_REVISION', label: 'Trả bộ đề về chỉnh sửa' },
  { value: 'EXAM_SET_REJECTED', label: 'Từ chối bộ đề thi' },
  { value: 'EXAM_PREPARATION_HANDED_OVER', label: 'Bàn giao bộ đề thi' },
  { value: 'QUESTION_REVIEW_SUBMITTED', label: 'Gửi duyệt câu hỏi' },
  { value: 'QUESTION_REVIEW_DECIDED', label: 'Kết quả duyệt câu hỏi' },
  { value: 'OFFICIAL_GRADE_PUBLISHED', label: 'Công bố điểm thi chính thức' },
  { value: 'APPEAL_SUBMITTED', label: 'Nộp yêu cầu phúc khảo' },
  { value: 'APPEAL_FORWARDED', label: 'Chuyển tiếp yêu cầu phúc khảo' },
  { value: 'APPEAL_ASSIGNED', label: 'Phân công chấm phúc khảo' },
  { value: 'APPEAL_REASSIGNED_OUT', label: 'Chuyển đổi phân công chấm phúc khảo' },
  { value: 'APPEAL_REGRADED', label: 'Đã chấm lại phúc khảo' },
  { value: 'APPEAL_DECIDED', label: 'Quyết định phúc khảo' },
] as const

export const ALL_NOTIFICATION_FILTER_TYPE_OPTIONS = [
  ...NOTIFICATION_TYPE_OPTIONS,
  ...WORKFLOW_NOTIFICATION_TYPE_OPTIONS,
] as const

export const CLO_BLOOM_LEVEL_LABELS: Record<string, string> = {
  Remember: 'Nhớ',
  Understand: 'Hiểu',
  Apply: 'Vận dụng',
  Analyze: 'Phân tích',
  Evaluate: 'Đánh giá',
  Create: 'Sáng tạo',
}

export function getBloomLevelLabel(level: string): string {
  const trimmed = level.trim()
  return CLO_BLOOM_LEVEL_LABELS[trimmed] ?? trimmed
}

export const NOTIFICATION_READ_FILTER_OPTIONS = [
  { value: 'all', label: 'Tất cả trạng thái đọc' },
  { value: 'unread', label: 'Chưa đọc' },
  { value: 'read', label: 'Đã đọc' },
] as const

export const NOTIFICATION_SCOPE_OPTIONS = [
  { value: 'ALL_ACTIVE', label: 'Toàn bộ tài khoản đang hoạt động' },
  { value: 'ROLE', label: 'Theo vai trò' },
  { value: 'USER', label: 'Một tài khoản cụ thể' },
] as const

export const AUDIT_ENTITY_PRESETS = [
  { value: '', label: 'Tất cả đối tượng' },
  { value: 'users', label: 'Tài khoản' },
  { value: 'semesters', label: 'Học kỳ' },
  { value: 'course_offerings', label: 'Môn mở theo kỳ' },
  { value: 'academic_programs', label: 'Chương trình ĐT' },
  { value: 'courses', label: 'Môn học' },
  { value: 'course_clos', label: 'Chuẩn đầu ra (CLO)' },
  { value: 'system_configs', label: 'Cấu hình luyện tập' },
  { value: 'notifications', label: 'Thông báo hệ thống' },
  { value: 'dead_letter_queues', label: 'Bài chấm lỗi' },
] as const

export const AUDIT_ACTION_PRESETS = [
  { value: '', label: 'Tất cả hành động' },
  { value: 'USER_CREATED', label: 'Tạo tài khoản' },
  { value: 'USERS_BULK_IMPORTED', label: 'Nhập tài khoản hàng loạt' },
  { value: 'USER_UPDATED', label: 'Cập nhật hồ sơ tài khoản' },
  { value: 'USER_ROLE_CHANGED', label: 'Đổi vai trò' },
  { value: 'USER_STATUS_CHANGED', label: 'Khóa/Mở tài khoản' },
  { value: 'USER_PASSWORD_RESET', label: 'Cấp lại mật khẩu' },
  { value: 'SEMESTER_CREATED', label: 'Tạo học kỳ' },
  { value: 'SEMESTER_UPDATED', label: 'Cập nhật học kỳ' },
  {
    value: 'SEMESTER_COURSE_OFFERINGS_SYNCED',
    label: 'Đồng bộ môn mở theo kỳ',
  },
  { value: 'ACADEMIC_PROGRAM_CREATED', label: 'Tạo chương trình ĐT' },
  {
    value: 'ACADEMIC_PROGRAM_UPDATED',
    label: 'Cập nhật chương trình ĐT',
  },
  {
    value: 'ACADEMIC_PROGRAM_DEPARTMENT_HEAD_ASSIGNED',
    label: 'Gán Trưởng BM ngành',
  },
  { value: 'COURSE_CREATED', label: 'Tạo môn học' },
  { value: 'COURSE_UPDATED', label: 'Cập nhật môn học' },
  { value: 'COURSE_DEPARTMENT_HEAD_ASSIGNED',
    label: 'Gán Trưởng BM môn học',
  },
  { value: 'COURSE_CLO_CREATED', label: 'Tạo chuẩn đầu ra (CLO)' },
  { value: 'COURSE_CLO_UPDATED', label: 'Cập nhật chuẩn đầu ra (CLO)' },
  { value: 'COURSE_CLO_DELETED', label: 'Xóa chuẩn đầu ra (CLO)' },
  { value: 'SYSTEM_CONFIG_UPDATED', label: 'Sửa cấu hình luyện tập' },
  { value: 'NOTIFICATION_DISPATCHED', label: 'Phát thông báo' },
  { value: 'NOTIFICATION_DELETED', label: 'Thu hồi thông báo' },
  { value: 'DLQ_TASK_RESOLVED', label: 'Đánh dấu xử lý bài chấm lỗi' },
  { value: 'OFFICIAL_EXAM_DATA_RESET', label: 'Dọn dữ liệu thi thật' },
] as const

const ADMIN_ROLE_ALIASES: Record<string, string> = {
  student: 'student',
  lecturer: 'lecturer',
  instructor: 'lecturer',
  departmenthead: 'department_head',
  department_head: 'department_head',
  examinationofficer: 'examination_officer',
  examination_officer: 'examination_officer',
  proctor: 'proctor',
  admin: 'admin',
}

export function normalizeAdminRoleValue(role: string): string {
  const trimmed = role.trim()
  if (!trimmed) return ''
  const compact = trimmed.toLowerCase()
  return ADMIN_ROLE_ALIASES[compact] ?? compact
}

export function getAdminRoleShortLabel(role: string): string {
  const normalized = normalizeAdminRoleValue(role)
  const matched = ADMIN_ROLE_OPTIONS.find((item) => item.value === normalized)
  return matched ? matched.shortLabel : role
}

const ADMIN_ROLE_BADGE_CLASSES: Record<string, string> = {
  admin:
    'inline-flex items-center gap-1 rounded-full border border-indigo-300 bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-800',
  department_head:
    'inline-flex items-center gap-1 rounded-full border border-purple-300 bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-800',
  examination_officer:
    'inline-flex items-center gap-1 rounded-full border border-orange-300 bg-orange-50 px-2.5 py-0.5 text-xs font-semibold text-orange-800',
  proctor:
    'inline-flex items-center gap-1 rounded-full border border-teal-300 bg-teal-50 px-2.5 py-0.5 text-xs font-semibold text-teal-800',
  lecturer:
    'inline-flex items-center gap-1 rounded-full border border-[#94b8da] bg-[#edf5fd] px-2.5 py-0.5 text-xs font-semibold text-[#1C4D8D]',
  student:
    'inline-flex items-center gap-1 rounded-full border border-[#B6C7DA] bg-[#F1F5FA] px-2.5 py-0.5 text-xs font-semibold text-[#0F2854]',
}

export function getAdminRoleBadgeClass(role: string): string {
  const normalized = normalizeAdminRoleValue(role)
  return (
    ADMIN_ROLE_BADGE_CLASSES[normalized] ??
    'inline-flex items-center gap-1 rounded-full border border-[#B6C7DA] bg-[#F1F5FA] px-2.5 py-0.5 text-xs font-semibold text-[#0F2854]'
  )
}

export function getNotificationTypeLabel(type: string): string {
  const normalized = type.trim().toUpperCase()
  const matched = ALL_NOTIFICATION_FILTER_TYPE_OPTIONS.find((item) => item.value === normalized)
  return matched ? matched.label : type
}

const AUDIT_ENTITY_LABELS: Record<string, string> = {
  users: 'Tài khoản',
  user: 'Tài khoản',
  semesters: 'Học kỳ',
  semester: 'Học kỳ',
  course_offerings: 'Môn mở theo kỳ',
  courseoffering: 'Môn mở theo kỳ',
  course_offering: 'Môn mở theo kỳ',
  academic_programs: 'Chương trình ĐT',
  academicprogram: 'Chương trình ĐT',
  academic_program: 'Chương trình ĐT',
  courses: 'Môn học',
  course: 'Môn học',
  course_clos: 'Chuẩn đầu ra (CLO)',
  courseclo: 'Chuẩn đầu ra (CLO)',
  course_clo: 'Chuẩn đầu ra (CLO)',
  classes: 'Lớp học phần',
  class: 'Lớp học phần',
  class_enrollments: 'Danh sách lớp học',
  classenrollment: 'Danh sách lớp học',
  class_enrollment: 'Danh sách lớp học',
  system_configs: 'Cấu hình luyện tập',
  systemconfig: 'Cấu hình luyện tập',
  notifications: 'Thông báo hệ thống',
  notification: 'Thông báo hệ thống',
  dead_letter_queues: 'Bài chấm lỗi',
  deadletterqueue: 'Bài chấm lỗi',
  official_exam_sessions: 'Kỳ thi chính thức',
  officialexamsession: 'Kỳ thi chính thức',
  official_exam_session: 'Kỳ thi chính thức',
  real_exam_session_shifts: 'Ca thi chính thức',
  realexamsessionshift: 'Ca thi chính thức',
  real_exam_session_shift: 'Ca thi chính thức',
  student_exam_tickets: 'Vé thi chính thức',
  studentexamticket: 'Vé thi chính thức',
  student_exam_ticket: 'Vé thi chính thức',
  appeal_requests: 'Yêu cầu phúc khảo',
  appealrequest: 'Yêu cầu phúc khảo',
  appeal_request: 'Yêu cầu phúc khảo',
  exam_sets: 'Bộ đề thi',
  examset: 'Bộ đề thi',
  exam_set: 'Bộ đề thi',
  exam_structures: 'Khung đề thi',
  examstructure: 'Khung đề thi',
  exam_questions: 'Câu hỏi thi',
  examquestion: 'Câu hỏi thi',
  exam_authoring_assignments: 'Phân công soạn đề',
  exam_recovery_incidents: 'Sự cố khôi phục ca thi',
  exam_anti_cheat_logs: 'Cảnh báo giám sát thi',
  course_question_types: 'Loại câu hỏi môn học',
  ticket_slot_states: 'Lượt làm bài theo khung đề',
  rubrics: 'Biểu điểm chấm (Rubric)',
  examsystemfault: 'Cảnh báo dịch vụ phòng thi',
  official_exam_data: 'Dữ liệu thi chính thức',
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  BOOTSTRAP_ADMIN_CREATED: 'Khởi tạo tài khoản quản trị',
  BOOTSTRAP_ADMIN_REACTIVATED: 'Kích hoạt lại tài khoản quản trị',
  USER_CREATED: 'Tạo tài khoản',
  USERS_BULK_IMPORTED: 'Nhập tài khoản hàng loạt',
  USER_UPDATED: 'Cập nhật hồ sơ tài khoản',
  USER_ROLE_CHANGED: 'Đổi vai trò',
  USER_STATUS_CHANGED: 'Khóa/Mở tài khoản',
  USER_PASSWORD_RESET: 'Cấp lại mật khẩu',
  LOGIN_FAILED: 'Đăng nhập sai thông tin',
  LOGIN_TEMPORARILY_LOCKED: 'Tạm khóa đăng nhập do nhập sai nhiều lần',
  KIOSK_LOGIN_ROLE_DENIED: 'Từ chối vai trò đăng nhập Kiosk',
  SEMESTER_CREATED: 'Tạo học kỳ',
  SEMESTER_UPDATED: 'Cập nhật học kỳ',
  SEMESTER_COURSE_OFFERINGS_SYNCED: 'Đồng bộ môn mở theo kỳ',
  ACADEMIC_PROGRAM_CREATED: 'Tạo chương trình ĐT',
  ACADEMIC_PROGRAM_UPDATED: 'Cập nhật chương trình ĐT',
  ACADEMIC_PROGRAM_DEPARTMENT_HEAD_ASSIGNED: 'Gán Trưởng BM ngành',
  COURSE_CREATED: 'Tạo môn học',
  COURSE_UPDATED: 'Cập nhật môn học',
  COURSE_DEPARTMENT_HEAD_ASSIGNED: 'Gán Trưởng BM môn học',
  COURSE_CLO_CREATED: 'Tạo chuẩn đầu ra (CLO)',
  COURSE_CLO_UPDATED: 'Cập nhật chuẩn đầu ra (CLO)',
  COURSE_CLO_DELETED: 'Xóa chuẩn đầu ra (CLO)',
  COURSE_OFFERING_LECTURERS_SYNCED: 'Đồng bộ giảng viên phụ trách môn',
  CLASS_CREATED: 'Tạo lớp học phần',
  CLASS_UPDATED: 'Cập nhật lớp học phần',
  CLASS_DELETED: 'Xóa lớp học phần',
  CLASS_JOINED: 'Sinh viên vào lớp học phần',
  STUDENT_ADDED_TO_CLASS: 'Thêm sinh viên vào lớp',
  CLASS_STUDENT_ASSIGNED: 'Xếp sinh viên vào lớp',
  STUDENT_REMOVED_FROM_CLASS: 'Xóa sinh viên khỏi lớp',
  CLASS_STUDENT_DROPPED: 'Rút sinh viên khỏi lớp',
  SYSTEM_CONFIG_UPDATED: 'Sửa cấu hình luyện tập',
  NOTIFICATION_DISPATCHED: 'Phát thông báo',
  NOTIFICATION_DELETED: 'Thu hồi thông báo',
  DLQ_TASK_RESOLVED: 'Đánh dấu xử lý bài chấm lỗi',
  OFFICIAL_EXAM_DATA_RESET: 'Dọn dữ liệu thi thật',
  CREATE_RUBRIC: 'Tạo biểu điểm chấm',
  UPDATE_RUBRIC: 'Cập nhật biểu điểm chấm',
  DELETE_RUBRIC: 'Xóa biểu điểm chấm',
  CREATE_COURSE_QUESTION_TYPE: 'Tạo loại câu hỏi môn học',
  UPDATE_COURSE_QUESTION_TYPE: 'Cập nhật loại câu hỏi môn học',
  DELETE_COURSE_QUESTION_TYPE: 'Xóa loại câu hỏi môn học',
  CREATE_EXAM_STRUCTURE: 'Tạo khung đề thi',
  UPDATE_EXAM_STRUCTURE: 'Cập nhật khung đề thi',
  SAVE_OFFICIAL_BLUEPRINT: 'Lưu khung đề thi chính thức',
  UPGRADE_OFFICIAL_BLUEPRINT_VERSION: 'Nâng phiên bản khung đề thi',
  ACTIVATE_OFFICIAL_BLUEPRINT_VERSION: 'Kích hoạt phiên bản khung đề thi',
  APPEAL_STATUS_CHANGED: 'Cập nhật trạng thái phúc khảo',
  APPEAL_REASSIGNED: 'Đổi giảng viên chấm phúc khảo',
  OFFICIAL_SHIFT_CERTIFICATE_SUPERSEDED: 'Cấp lại biên bản điểm ca thi',
  SHIFT_GRADING_FINALIZED: 'Hoàn tất khóa sổ điểm ca thi',
  LOCK_TICKET_GRADE: 'Khóa điểm vé thi',
  OVERRIDE_SCORE: 'Giám khảo chấm hậu kiểm',
  OFFICIAL_SHIFT_ABSENT_MARKED: 'Chốt vắng thí sinh ca thi',
  OFFICIAL_SHIFT_STAFF_REASSIGNED: 'Đổi giám thị / giám khảo ca thi',
  PROCTOR_VIOLATION_RECORDED: 'Ghi nhận biên bản vi phạm',
  PROCTOR_ATTENDANCE_UPDATED: 'Cập nhật điểm danh phòng thi',
  SERVICE_FAILURE: 'Gián đoạn dịch vụ phòng thi',
  SERVICE_RECOVERED: 'Khôi phục dịch vụ phòng thi',
  AI_UNAVAILABLE: 'Dịch vụ AI tạm gián đoạn',
}

export function getAuditEntityLabel(entityName: string): string {
  const normalized = entityName.trim().toLowerCase()
  return AUDIT_ENTITY_LABELS[normalized] ?? entityName
}

export function getAuditActionLabel(action: string): string {
  const normalized = action.trim().toUpperCase()
  return AUDIT_ACTION_LABELS[normalized] ?? action
}
