using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Services;

/// <summary>
/// Dọn dữ liệu vận hành thi thật MF-04 trong một transaction PostgreSQL duy nhất (kèm ghi AuditLog nguyên tử).
/// Tuyệt đối KHÔNG TRUNCATE bảng dùng chung <c>ai_evaluations</c>/<c>ai_evaluation_details</c>; chỉ xóa các bản ghi
/// chấm AI thuộc MF-04 (<c>exam_submission_id IS NOT NULL</c>) để bảo toàn 100% dữ liệu chấm AI của MF-01/02/05.
/// </summary>
public sealed class OfficialExamDataResetService(OralExamDbContext context) : IOfficialExamDataResetService
{
    // Các bảng lá chỉ thuộc MF-04 (không có bảng ngoài danh sách trỏ FK tới) nên có thể TRUNCATE an toàn không dùng CASCADE.
    private static readonly string[] LeafTablesToTruncate =
    [
        "lecturer_audit_details",
        "lecturer_audits",
        "grading_jobs",
        "appeal_requests",
        "ticket_slot_states",
        "ticket_section_states",
        "exam_anti_cheat_logs",
        "kiosk_emergency_exit_challenges"
    ];

    // Các bảng MF-04 được bảng ngoài danh sách TRUNCATE tham chiếu bằng FK
    // (ai_evaluations -> exam_question_submissions -> student_exam_tickets -> shifts/session_sets/candidates -> sessions,
    // và exam_sets -> exam_authoring_assignments/sessions) nên xóa bằng DELETE theo thứ tự con -> cha.
    private static readonly string[] OperationalTablesToDelete =
    [
        "exam_question_submissions",
        "student_exam_tickets",
        "official_exam_session_sets",
        "official_exam_candidates",
        "real_exam_session_shifts"
    ];

    private static readonly string[] ParentTablesToDelete =
    [
        "exam_authoring_assignments",
        "official_exam_sessions"
    ];

    // Xóa toàn bộ bản sao câu hỏi (kể cả bản sao mồ côi đã bị gỡ khỏi exam_set_questions trước đó)
    // và câu hỏi tạo tay inline chưa đưa vào ngân hàng (is_paper_copy = FALSE, is_active = FALSE, PENDING_CURATION),
    // đồng thời giữ nguyên mọi câu thuộc Đề mẫu (is_sample_set = TRUE) hoặc đã được đưa vào ngân hàng / có bản ghi sống trỏ origin_question_id.
    private const string DoomedExamQuestionsSql = """
        CREATE TEMP TABLE reset_doomed_questions ON COMMIT DROP AS
        SELECT q.id, q.rubric_id
        FROM public.exam_questions q
        WHERE (
                q.is_paper_copy = TRUE
                OR (q.is_paper_copy = FALSE AND q.is_active = FALSE AND q.bank_curation_status = 'PENDING_CURATION')
              )
          AND NOT EXISTS (
                SELECT 1
                FROM public.exam_set_questions esq
                JOIN public.exam_sets s ON s.id = esq.exam_set_id
                WHERE s.is_sample_set = TRUE
                  AND (esq.exam_question_id = q.id OR esq.source_question_id = q.id)
              )
          AND NOT EXISTS (
                SELECT 1
                FROM public.exam_questions o
                WHERE o.origin_question_id = q.id
                  AND (
                      (o.is_paper_copy = FALSE AND NOT (o.is_active = FALSE AND o.bank_curation_status = 'PENDING_CURATION'))
                      OR EXISTS (
                          SELECT 1
                          FROM public.exam_set_questions esq2
                          JOIN public.exam_sets s2 ON s2.id = esq2.exam_set_id
                          WHERE s2.is_sample_set = TRUE
                            AND (esq2.exam_question_id = o.id OR esq2.source_question_id = o.id)
                      )
                  )
              )
        """;

    // Rubric riêng của bản sao/câu tạo tay đã xóa; chỉ xóa khi không còn câu hỏi nào (thi/luyện tập) tham chiếu.
    private const string OrphanPaperRubricsSql = """
        DELETE FROM public.rubrics r
        WHERE r.id IN (SELECT rubric_id FROM reset_doomed_questions)
          AND NOT EXISTS (SELECT 1 FROM public.exam_questions q WHERE q.rubric_id = r.id)
          AND NOT EXISTS (SELECT 1 FROM public.practice_questions p WHERE p.rubric_id = r.id)
        """;

    // Thông báo MF-04 cũ trỏ tới kỳ thi/ca thi/phân công/bộ đề không phải Đề mẫu/vé thi/phúc khảo đã bị xóa.
    private const string OfficialExamNotificationsPredicateSql = """
        (
            LOWER(COALESCE(related_entity_name, '')) IN (
                'official_exam_session', 'official_exam_sessions', 'officialexamsession',
                'real_exam_session_shift', 'real_exam_session_shifts', 'realexamsessionshift',
                'exam_authoring_assignment', 'exam_authoring_assignments', 'examauthoringassignment',
                'exam_set', 'exam_sets', 'examset',
                'student_exam_ticket', 'student_exam_tickets', 'studentexamticket', 'studentexamtickets',
                'appeal_request', 'appeal_requests', 'appealrequest', 'appealrequests'
            )
            OR type IN (
                'EXAM_PREPARATION_REQUESTED',
                'EXAM_AUTHORING_ASSIGNED',
                'EXAM_AUTHORING_ASSIGNMENT_REMOVED',
                'EXAM_SET_SUBMITTED',
                'EXAM_SET_APPROVED',
                'EXAM_SET_NEEDS_REVISION',
                'EXAM_SET_REJECTED',
                'EXAM_PREPARATION_HANDED_OVER'
            )
            OR type LIKE 'APPEAL_%'
        )
        AND NOT (
            LOWER(COALESCE(related_entity_name, '')) IN ('exam_set', 'exam_sets', 'examset')
            AND related_entity_id IN (SELECT id FROM public.exam_sets WHERE is_sample_set = TRUE)
        )
        """;

    public async Task<Result<OfficialExamDataResetSummary>> ResetAsync(Guid actorAdminId, CancellationToken cancellationToken)
    {
        if (!context.Database.IsNpgsql())
        {
            throw new InvalidOperationException("Dọn dữ liệu thi thật chỉ hỗ trợ PostgreSQL.");
        }

        // Bắt buộc bọc trong CreateExecutionStrategy() để tương thích với NpgsqlRetryingExecutionStrategy
        // (EnableRetryOnFailure trong DependencyInjection) khi mở user-initiated Serializable transaction.
        var strategy = context.Database.CreateExecutionStrategy();
        return await strategy.ExecuteAsync(async () =>
        {
            context.ChangeTracker.Clear();
            await using var transaction = await context.Database.BeginTransactionAsync(IsolationLevel.Serializable, cancellationToken);

            var activeShiftsCount = await CountAsync(
                "SELECT count(*) FROM public.real_exam_session_shifts WHERE LOWER(status) = 'in_progress'",
                cancellationToken);
            if (activeShiftsCount > 0)
            {
                await transaction.RollbackAsync(cancellationToken);
                return Result<OfficialExamDataResetSummary>.Failure(
                    $"CONFLICT: OFFICIAL_EXAM_RESET_ACTIVE_SHIFT — Không thể dọn dữ liệu thi thật khi đang có {activeShiftsCount} ca thi ở trạng thái đang diễn ra (in_progress). Vui lòng kết thúc các ca thi trước.");
            }

            var activeGradingJobsCount = await CountAsync(
                "SELECT count(*) FROM public.grading_jobs WHERE LOWER(status) IN ('pending', 'processing')",
                cancellationToken);
            if (activeGradingJobsCount > 0)
            {
                await transaction.RollbackAsync(cancellationToken);
                return Result<OfficialExamDataResetSummary>.Failure(
                    $"CONFLICT: OFFICIAL_EXAM_RESET_ACTIVE_GRADING_JOBS — Không thể dọn dữ liệu thi thật khi đang có {activeGradingJobsCount} tác vụ chấm điểm MF-04 đang chờ hoặc đang xử lý (pending/processing). Vui lòng chờ hệ thống xử lý xong.");
            }

            var deleted = new Dictionary<string, long>(StringComparer.Ordinal);

            foreach (var table in LeafTablesToTruncate.Concat(OperationalTablesToDelete).Concat(ParentTablesToDelete))
            {
                // Tên bảng lấy từ danh sách hằng cố định phía trên, không nhận từ người dùng.
                deleted[table] = await CountAsync($"SELECT count(*) FROM public.\"{table}\"", cancellationToken);
            }

            deleted["ai_evaluation_details(OFFICIAL_EXAM)"] = await CountAsync(
                "SELECT count(*) FROM public.ai_evaluation_details d JOIN public.ai_evaluations e ON e.id = d.evaluation_id WHERE e.exam_submission_id IS NOT NULL",
                cancellationToken);
            deleted["ai_evaluations(OFFICIAL_EXAM)"] = await CountAsync(
                "SELECT count(*) FROM public.ai_evaluations WHERE exam_submission_id IS NOT NULL",
                cancellationToken);
            deleted["dead_letter_queues(OFFICIAL_EXAM)"] = await CountAsync(
                "SELECT count(*) FROM public.dead_letter_queues WHERE flow_type = 'OFFICIAL_EXAM'",
                cancellationToken);
            deleted["notifications(OFFICIAL_EXAM)"] = await CountAsync(
                $"SELECT count(*) FROM public.notifications WHERE {OfficialExamNotificationsPredicateSql}",
                cancellationToken);

            // Xóa riêng bản ghi chấm AI của MF-04 (cascade sang ai_evaluation_details của MF-04), giữ nguyên 100% dữ liệu MF-01/02/05.
            await context.Database.ExecuteSqlRawAsync(
                "DELETE FROM public.ai_evaluations WHERE exam_submission_id IS NOT NULL", cancellationToken);

            // exam_sets.assignment_id có FK RESTRICT tới exam_authoring_assignments: gỡ liên kết trước khi xóa toàn bộ bộ đề
            // không phải Đề mẫu (exam_sets WHERE is_sample_set = FALSE) và danh sách phân công; chỉ giữ lại Đề mẫu (is_sample_set = TRUE).
            await context.Database.ExecuteSqlRawAsync(
                "UPDATE public.exam_sets SET assignment_id = NULL WHERE assignment_id IS NOT NULL", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(
                "DELETE FROM public.dead_letter_queues WHERE flow_type = 'OFFICIAL_EXAM'", cancellationToken);

            var truncateSql = "TRUNCATE TABLE " + string.Join(", ", LeafTablesToTruncate.Select(t => $"public.\"{t}\""));
            await context.Database.ExecuteSqlRawAsync(truncateSql, cancellationToken);

            // Xóa toàn bộ bài nộp MF-04 (parent_submission_id có ON DELETE CASCADE), sau đó xóa theo thứ tự con -> cha.
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.exam_question_submissions", cancellationToken);
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.student_exam_tickets", cancellationToken);
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.official_exam_session_sets", cancellationToken);
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.official_exam_candidates", cancellationToken);
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.real_exam_session_shifts", cancellationToken);

            // Xóa toàn bộ bộ đề không phải Đề mẫu (bao gồm cả bộ đề đã lưu trong ngân hàng bộ đề) để câu hỏi ngân hàng được chọn lại từ đầu;
            // chỉ giữ lại Đề mẫu (is_sample_set = TRUE), ngân hàng câu hỏi và các bản sao đã được đưa vào ngân hàng (có bản ghi sống trỏ origin_question_id).
            deleted["exam_sets(non-sample)"] = await CountAsync(
                "SELECT count(*) FROM public.exam_sets WHERE is_sample_set = FALSE", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(DoomedExamQuestionsSql, cancellationToken);
            deleted["exam_questions(paper copies & pending inline)"] = await CountAsync("SELECT count(*) FROM reset_doomed_questions", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(
                "DELETE FROM public.exam_set_questions WHERE exam_set_id IN (SELECT id FROM public.exam_sets WHERE is_sample_set = FALSE)",
                cancellationToken);
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.exam_sets WHERE is_sample_set = FALSE", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(
                "UPDATE public.exam_questions SET origin_question_id = NULL WHERE id IN (SELECT id FROM reset_doomed_questions) AND origin_question_id IS NOT NULL",
                cancellationToken);
            await context.Database.ExecuteSqlRawAsync(
                "DELETE FROM public.exam_question_items WHERE exam_question_id IN (SELECT id FROM reset_doomed_questions)", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(
                "DELETE FROM public.exam_questions WHERE id IN (SELECT id FROM reset_doomed_questions)", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(OrphanPaperRubricsSql, cancellationToken);
            // Thứ tự quan trọng: assignments phải xóa trước sessions (FK RESTRICT).
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.exam_authoring_assignments", cancellationToken);
            await context.Database.ExecuteSqlRawAsync("DELETE FROM public.official_exam_sessions", cancellationToken);
            await context.Database.ExecuteSqlRawAsync(
                $"DELETE FROM public.notifications WHERE {OfficialExamNotificationsPredicateSql}", cancellationToken);

            var summary = new OfficialExamDataResetSummary(deleted);

            // Ghi AuditLog nguyên tử BÊN TRONG cùng transaction reset: nếu lưu AuditLog thất bại thì toàn bộ thao tác xóa sẽ rollback.
            context.AuditLogs.Add(new AuditLog
            {
                Id = Guid.NewGuid(),
                UserId = actorAdminId == Guid.Empty ? null : actorAdminId,
                Action = "OFFICIAL_EXAM_DATA_RESET",
                EntityName = "official_exam_data",
                NewValues = JsonSerializer.Serialize(new { summary.TotalDeletedRows, summary.DeletedRows }),
                CreatedAt = DateTime.UtcNow
            });
            await context.SaveChangesAsync(cancellationToken);

            await transaction.CommitAsync(cancellationToken);
            return Result<OfficialExamDataResetSummary>.Success(summary);
        });
    }

    private async Task<long> CountAsync(string sql, CancellationToken cancellationToken)
    {
        var connection = context.Database.GetDbConnection();
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        command.Transaction = context.Database.CurrentTransaction?.GetDbTransaction();
        var scalar = await command.ExecuteScalarAsync(cancellationToken);
        return Convert.ToInt64(scalar);
    }
}
