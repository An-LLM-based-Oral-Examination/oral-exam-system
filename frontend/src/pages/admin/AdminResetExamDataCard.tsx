import { useEffect, useState, type FormEvent } from 'react'
import { DatabaseZap, Loader2, ShieldAlert } from 'lucide-react'
import { extractProblemDetails, type NormalizedProblem } from '@/lib/problemDetails'
import { cn } from '@/lib/utils'
import {
  adminService,
  type OfficialExamDataResetResult,
  type OfficialExamDataResetStatus,
} from '@/services/admin.service'
import { AdminStateBanner } from '@/pages/admin/components/AdminStateBanner'
import { adminUi } from '@/pages/admin/components/adminUi'

const RESET_TABLE_LABELS: Record<string, string> = {
  lecturer_audit_details: 'Chi tiết hậu kiểm giảng viên',
  lecturer_audits: 'Bản ghi hậu kiểm giảng viên',
  grading_jobs: 'Tác vụ chấm điểm thi thật',
  appeal_requests: 'Yêu cầu phúc khảo',
  pronunciation_assessments: 'Đánh giá phát âm chi tiết',
  recording_takes: 'Lượt ghi âm bài thi',
  ticket_slot_states: 'Trạng thái câu hỏi theo khung đề',
  ticket_section_states: 'Trạng thái phần thi',
  exam_anti_cheat_logs: 'Nhật ký giám sát vi phạm',
  exam_recovery_incidents: 'Biên bản sự cố & khôi phục phòng thi',
  kiosk_emergency_exit_challenges: 'Mã thoát khẩn cấp Kiosk',
  exam_question_submissions: 'Bài nộp câu hỏi thi thật',
  student_exam_tickets: 'Vé thi chính thức',
  official_exam_session_sets: 'Bộ đề bàn giao vào kỳ thi',
  official_exam_candidates: 'Danh sách thí sinh dự thi',
  real_exam_session_shifts: 'Ca / Phòng thi chính thức',
  exam_authoring_assignments: 'Phân công soạn đề thi',
  official_exam_sessions: 'Kỳ thi chính thức',
  'ai_evaluation_details(official_exam)': 'Chi tiết tiêu chí chấm AI (thi thật)',
  'ai_evaluations(official_exam)': 'Bản ghi chấm điểm AI (thi thật)',
  'dead_letter_queues(official_exam)': 'Hàng đợi chấm lỗi (thi thật)',
  'notifications(official_exam)': 'Thông báo liên quan thi thật',
  'exam_sets(non-sample)': 'Bộ đề thi chính thức (trừ bộ đề đã duyệt trong ngân hàng)',
  'exam_sets(non-sample-non-official)': 'Bộ đề thi chính thức (trừ bộ đề đã duyệt trong ngân hàng)',
  'exam_questions(paper copies & pending inline)': 'Bản sao câu hỏi & câu tạo tay chờ/không nhập kho',
  'exam_questions(paper copies & pending/excluded inline)': 'Bản sao câu hỏi & câu tạo tay chờ/không nhập kho',
}

function getResetTableLabel(tableName: string): string {
  return RESET_TABLE_LABELS[tableName.trim().toLowerCase()] ?? tableName
}

interface AdminResetExamDataCardProps {
  onResetSuccess?: () => void
}

/**
 * Nút dọn dữ liệu thi thật (MF-04) để test lại luồng. Chỉ hiển thị khi BE bật tính năng
 * (Development hoặc Admin:AllowDataReset=true); luôn bắt buộc gõ cụm xác nhận.
 */
export function AdminResetExamDataCard({ onResetSuccess }: AdminResetExamDataCardProps = {}) {
  const [status, setStatus] = useState<OfficialExamDataResetStatus | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const [confirmation, setConfirmation] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [problem, setProblem] = useState<NormalizedProblem | null>(null)
  const [result, setResult] = useState<OfficialExamDataResetResult | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    // Khối chức năng phụ: mọi lỗi (kể cả BE cũ chưa có endpoint) chỉ làm ẩn nút, không ảnh hưởng trang tổng quan.
    Promise.resolve()
      .then(() => adminService.getOfficialExamDataResetStatus(controller.signal))
      .then(setStatus)
      .catch(() => setStatus(null))
    return () => controller.abort()
  }, [])

  if (!status?.enabled) return null

  const canSubmit = confirmation.trim() === status.confirmationPhrase && !isSubmitting

  const handleReset = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    if (!canSubmit) return
    setIsSubmitting(true)
    setProblem(null)
    setResult(null)
    try {
      setResult(await adminService.resetOfficialExamData(confirmation.trim()))
      setConfirmation('')
      setIsOpen(false)
      onResetSuccess?.()
    } catch (error) {
      setProblem(extractProblemDetails(error, 'Không thể dọn dữ liệu thi thật. Vui lòng thử lại.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const deletedEntries = result
    ? Object.entries(result.deletedRows).filter(([, count]) => count > 0)
    : []

  return (
    <section
      aria-label="Dọn dữ liệu thi thật"
      className={cn(adminUi.card, 'border-rose-400')}
    >
      <div className="flex flex-col gap-3 border-b-[1.5px] border-rose-300 bg-[linear-gradient(180deg,#FEF2F2_0%,#FFF7F7_100%)] px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-[linear-gradient(135deg,#BE123C_0%,#F43F5E_100%)] text-white shadow-[0_6px_14px_-4px_rgba(190,18,60,0.42)]">
            <ShieldAlert className="size-4.5" strokeWidth={2} aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-bold tracking-[0.08em] text-rose-700 uppercase">
              Bảo trì hệ thống
            </p>
            <h2 className="mt-0.5 text-[15px] font-bold tracking-[-0.015em] text-[#0F2854]">
              Dọn dữ liệu thi thật (môi trường kiểm thử)
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[#2B476B]">
              Xóa kỳ thi, ca thi, danh sách thí sinh, vé, bài nộp, điểm và phúc khảo thi thật; giữ
              nguyên tài khoản, môn học, chuẩn đầu ra, khung đề, ngân hàng câu hỏi và{' '}
              <strong>bộ đề đã duyệt trong ngân hàng</strong>.
            </p>
          </div>
        </div>
        {!isOpen && (
          <button
            type="button"
            className={cn(adminUi.btnMobileDanger, 'shrink-0 whitespace-nowrap')}
            onClick={() => {
              setIsOpen(true)
              setResult(null)
              setProblem(null)
            }}
          >
            <DatabaseZap className="size-4 shrink-0" aria-hidden="true" />
            Dọn dữ liệu thi thật
          </button>
        )}
      </div>

      {(isOpen || problem || result) && (
        <div className="space-y-3 bg-white p-5">
          {isOpen && (
            <form
              onSubmit={(event) => void handleReset(event)}
              className="space-y-2.5 rounded-xl border-[1.5px] border-rose-300 bg-rose-50/90 p-4"
            >
              <label className="block text-sm font-semibold text-rose-800" htmlFor="reset-exam-confirm">
                Hành động không thể hoàn tác. Gõ <code className="font-bold">{status.confirmationPhrase}</code>{' '}
                để xác nhận:
              </label>
              <input
                id="reset-exam-confirm"
                className={adminUi.input}
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                disabled={isSubmitting}
                autoComplete="off"
                placeholder={status.confirmationPhrase}
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  className={cn(adminUi.btnMobileDanger, 'whitespace-nowrap')}
                  disabled={!canSubmit}
                >
                  {isSubmitting && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
                  {isSubmitting ? 'Đang dọn dữ liệu…' : 'Xác nhận xóa'}
                </button>
                <button
                  type="button"
                  className={cn(adminUi.btnMobileNeutral, 'whitespace-nowrap')}
                  disabled={isSubmitting}
                  onClick={() => {
                    setIsOpen(false)
                    setConfirmation('')
                  }}
                >
                  Hủy
                </button>
              </div>
            </form>
          )}

          {problem && <AdminStateBanner problem={problem} />}

          {result && (
            <div role="status" className="rounded-xl border-[1.5px] border-emerald-500 bg-emerald-50 p-3.5 text-sm text-emerald-900">
              <p className="font-semibold">
                Đã dọn {result.totalDeletedRows.toLocaleString('vi-VN')} dòng dữ liệu thi thật.
              </p>
              {deletedEntries.length > 0 && (
                <ul className="mt-1.5 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
                  {deletedEntries.map(([table, count]) => (
                    <li key={table}>
                      <span className="font-semibold text-emerald-950">{getResetTableLabel(table)}</span>:{' '}
                      {count.toLocaleString('vi-VN')}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
