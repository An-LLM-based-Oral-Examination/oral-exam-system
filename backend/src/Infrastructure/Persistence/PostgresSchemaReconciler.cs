using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;

namespace OralExamination.Infrastructure.Persistence;

/// <summary>
/// Bộ đối soát và kiểm định fail-closed lược đồ PostgreSQL 16 cho 52 bảng 3NF (MF-04 v4.1).
/// Giữ phần SQL bổ sung cho các extension/functional index đặc thù PostgreSQL (pgcrypto, pg_trgm, lower(btrim))
/// và các probe fail-closed khi khởi động API.
/// </summary>
public static class PostgresSchemaReconciler
{
    public static string GetPreMigrationSql() =>
"""
DO $reconcile_pre$
BEGIN
    CREATE EXTENSION IF NOT EXISTS pgcrypto;
    BEGIN
        CREATE EXTENSION IF NOT EXISTS pg_trgm;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
END
$reconcile_pre$;
""";

    public static string GetPostMigrationSql() =>
"""
DO $reconcile_post$
BEGIN
    IF to_regclass('public.users') IS NOT NULL THEN
        CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email_lower ON users (lower(email));
        CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username_lower ON users (lower(username)) WHERE username IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS ix_users_student_code_lower ON users (lower(student_code)) WHERE student_code IS NOT NULL;
    END IF;

    IF to_regclass('public.course_question_types') IS NOT NULL THEN
        CREATE UNIQUE INDEX IF NOT EXISTS uq_course_question_types_course_name_ci
            ON course_question_types (course_id, lower(btrim(name)));
    END IF;

    IF to_regclass('public.exam_questions') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
        CREATE INDEX IF NOT EXISTS ix_exam_questions_content_trgm
            ON exam_questions USING gin (content gin_trgm_ops);
        CREATE INDEX IF NOT EXISTS ix_exam_questions_title_trgm
            ON exam_questions USING gin (title gin_trgm_ops);
    END IF;
END
$reconcile_post$;
""" + QuestionReviewRequestSchema.BackfillSql;

    public static async Task ReconcilePreMigrationAsync(OralExamDbContext context, CancellationToken cancellationToken = default)
    {
        if (!context.Database.IsRelational())
        {
            return;
        }

        await ValidatePracticeAnswersUniquePreflightAsync(context, cancellationToken);
        await context.Database.ExecuteSqlRawAsync(GetPreMigrationSql(), cancellationToken);
    }

    public static async Task ReconcilePostMigrationAsync(OralExamDbContext context, CancellationToken cancellationToken = default)
    {
        if (!context.Database.IsRelational())
        {
            return;
        }

        await context.Database.ExecuteSqlRawAsync(GetPostMigrationSql(), cancellationToken);
        await VerifyPracticeAnswersUniqueConstraintsAsync(context, cancellationToken);
        await VerifyOfficialExamSchemaInvariantsAsync(context, cancellationToken);
    }

    public static async Task ValidatePracticeAnswersUniquePreflightAsync(OralExamDbContext context, CancellationToken cancellationToken = default)
    {
        if (!context.Database.IsRelational())
        {
            return;
        }

        var conn = context.Database.GetDbConnection();
        var wasClosed = conn.State != ConnectionState.Open;
        if (wasClosed)
        {
            await conn.OpenAsync(cancellationToken);
        }

        try
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = "SELECT to_regclass('public.practice_answers') IS NOT NULL;";
            if ((bool)(await cmd.ExecuteScalarAsync(cancellationToken))! == false)
            {
                return;
            }

            cmd.CommandText = """
                SELECT id FROM practice_answers
                WHERE NOT ((is_follow_up = false AND parent_answer_id IS NULL)
                        OR (is_follow_up = true AND parent_answer_id IS NOT NULL))
                LIMIT 5;
                """;
            var invalidRows = new List<string>();
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    invalidRows.Add(reader[0]?.ToString() ?? string.Empty);
                }
            }

            if (invalidRows.Count > 0)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Phát hiện {invalidRows.Count}+ bản ghi practice_answers vi phạm ck_practice_answers_follow_up_parent: {string.Join(", ", invalidRows)}.");
            }

            cmd.CommandText = """
                SELECT session_id, question_id FROM practice_answers
                WHERE is_follow_up = false AND parent_answer_id IS NULL
                GROUP BY session_id, question_id HAVING COUNT(*) > 1 LIMIT 5;
                """;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                if (await reader.ReadAsync(cancellationToken))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Phát hiện trùng lặp câu trả lời chính trong practice_answers (Session={reader[0]}, Question={reader[1]}).");
                }
            }

            cmd.CommandText = """
                SELECT session_id, parent_answer_id FROM practice_answers
                WHERE is_follow_up = true AND parent_answer_id IS NOT NULL
                GROUP BY session_id, parent_answer_id HAVING COUNT(*) > 1 LIMIT 5;
                """;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                if (await reader.ReadAsync(cancellationToken))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Phát hiện trùng lặp câu trả lời phụ trong practice_answers (Session={reader[0]}, Parent={reader[1]}).");
                }
            }
        }
        finally
        {
            if (wasClosed && conn.State == ConnectionState.Open)
            {
                await conn.CloseAsync();
            }
        }
    }

    public static async Task VerifyPracticeAnswersUniqueConstraintsAsync(OralExamDbContext context, CancellationToken cancellationToken = default)
    {
        if (!context.Database.IsRelational())
        {
            return;
        }

        var conn = context.Database.GetDbConnection();
        var wasClosed = conn.State != ConnectionState.Open;
        if (wasClosed)
        {
            await conn.OpenAsync(cancellationToken);
        }

        try
        {
            using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                SELECT i.relname
                FROM pg_class t
                JOIN pg_index ix ON t.oid = ix.indrelid
                JOIN pg_class i ON i.oid = ix.indexrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public' AND t.relname = 'practice_answers' AND ix.indisunique = true AND ix.indisvalid = true
                  AND i.relname IN ('uq_practice_answers_session_question_main', 'uq_practice_answers_session_parent');
                """;
            var found = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    found.Add(reader.GetString(0));
                }
            }

            if (!found.Contains("uq_practice_answers_session_question_main") ||
                !found.Contains("uq_practice_answers_session_parent"))
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu partial unique index bắt buộc trên practice_answers!");
            }
        }
        finally
        {
            if (wasClosed && conn.State == ConnectionState.Open)
            {
                await conn.CloseAsync();
            }
        }
    }

    public static async Task VerifyOfficialExamSchemaInvariantsAsync(OralExamDbContext context, CancellationToken cancellationToken = default)
    {
        if (!context.Database.IsRelational())
        {
            return;
        }

        var conn = context.Database.GetDbConnection();
        var wasClosed = conn.State != ConnectionState.Open;
        if (wasClosed)
        {
            await conn.OpenAsync(cancellationToken);
        }

        try
        {
            using var cmd = conn.CreateCommand();

            // 1. Kiểm tra đủ các bảng 3NF v3 + v4.1 bắt buộc
            var requiredTables = new[]
            {
                "course_question_types",
                "exam_structure_sections",
                "exam_structure_slots",
                "exam_question_items",
                "exam_authoring_assignments",
                "official_exam_session_sets",
                "ticket_section_states",
                "ticket_slot_states",
                "official_exam_candidates",
                "student_exam_tickets"
            };
            var tableNamesSql = string.Join(", ", requiredTables.Select(t => $"'{t}'"));
            cmd.CommandText = $"""
                SELECT table_name FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_name IN ({tableNamesSql});
                """;
            var foundTables = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundTables.Add(reader.GetString(0));
                }
            }

            foreach (var table in requiredTables)
            {
                if (!foundTables.Contains(table))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu bảng 3NF bắt buộc '{table}'!");
                }
            }

            // 2. Kiểm tra đủ các CHECK constraint trọng yếu (đã validated trong schema public)
            var requiredChecks = new[]
            {
                "ck_course_question_types_display_order",
                "ck_course_question_types_name_nonempty",
                "ck_course_question_types_archetype",
                "ck_exam_struct_kind",
                "ck_exam_struct_version",
                "ck_exam_struct_parent_not_self",
                "ck_exam_struct_version_chain",
                "ck_exam_structure_sections_order",
                "ck_exam_structure_sections_duration",
                "ck_exam_structure_sections_slot_timers",
                "ck_exam_structure_slots_order",
                "ck_exam_structure_slots_diff",
                "ck_exam_structure_slots_bloom",
                "ck_exam_structure_slots_points",
                "ck_exam_structure_slots_input_mode",
                "ck_exam_structure_slots_buffer",
                "ck_exam_structure_slots_followup",
                "ck_exam_structure_slots_duration_seconds",
                "ck_exam_structure_slots_prep_seconds",
                "ck_exam_structure_slots_sub_items",
                "ck_exam_structure_slots_grading_mode",
                "ck_exam_structure_slots_max_audio_plays",
                "ck_exam_structure_slots_context_not_self",
                "ck_exam_question_items_order",
                "ck_exam_question_items_weight",
                "ck_exam_question_items_prompt_nonempty",
                "ck_exam_assignment_count",
                "ck_official_sessions_attempt_type",
                "ck_official_sessions_required_sets",
                "ck_official_sessions_reuse",
                "ck_session_sets_source_type",
                "ck_session_sets_revoke_audit",
                "ck_ticket_section_states_status",
                "ck_ticket_section_states_reason",
                "ck_ticket_section_states_seconds",
                "ck_ticket_section_states_machine",
                "ck_ticket_slot_states_order",
                "ck_ticket_slot_states_status",
                "ck_ticket_slot_states_reason",
                "ck_ticket_slot_states_seconds",
                "ck_ticket_slot_states_audio_plays",
                "ck_ticket_slot_states_machine",
                "ck_shifts_distinct_proctor_examiner",
                "ck_tickets_device_binding_consistency",
                "ck_submissions_grading_status",
                "ck_exam_question_submissions_draft_version",
                "ck_exam_question_submissions_follow_up_consistency",
                "ck_exam_sets_status"
            };
            var checkNamesSql = string.Join(", ", requiredChecks.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT conname FROM pg_constraint
                WHERE contype = 'c'
                  AND connamespace = 'public'::regnamespace
                  AND convalidated = true
                  AND conname IN ({checkNamesSql});
                """;
            var foundChecks = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundChecks.Add(reader.GetString(0));
                }
            }

            foreach (var check in requiredChecks)
            {
                if (!foundChecks.Contains(check))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu CHECK constraint '{check}'!");
                }
            }

            // 2b. Kiểm tra đủ 12 Composite Foreign Keys trọng yếu của lược đồ 3NF v4.1 (đã validated trong schema public)
            var requiredCompositeForeignKeys = new[]
            {
                "fk_exam_questions_clo_course",
                "fk_exam_questions_question_type_course",
                "fk_exam_structure_slots_section_structure",
                "fk_exam_structure_slots_context_source_structure",
                "fk_exam_authoring_assignments_structure_course",
                "fk_exam_sets_assignment_structure",
                "fk_exam_sets_structure_course",
                "fk_session_sets_exam_set_structure_course",
                "fk_session_sets_session_semester_course",
                "fk_tickets_candidate_student",
                "fk_ticket_slot_states_section_state_ticket",
                "fk_exam_submissions_question_item_question"
            };
            var fkNamesSql = string.Join(", ", requiredCompositeForeignKeys.Select(fk => $"'{fk}'"));
            cmd.CommandText = $"""
                SELECT conname FROM pg_constraint
                WHERE contype = 'f'
                  AND connamespace = 'public'::regnamespace
                  AND convalidated = true
                  AND conname IN ({fkNamesSql});
                """;
            var foundFks = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundFks.Add(reader.GetString(0));
                }
            }

            foreach (var fk in requiredCompositeForeignKeys)
            {
                if (!foundFks.Contains(fk))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu Composite Foreign Key '{fk}'!");
                }
            }

            // 3. Kiểm tra đủ các Unique / Covering / Functional Indexes bắt buộc (indisvalid = true)
            var requiredIndexes = new (string Table, string Index, bool MustBeUnique)[]
            {
                ("course_question_types", "uq_course_question_types_course_name_ci", true),
                ("exam_structures", "uq_exam_structures_active_official_course", true),
                ("exam_structures", "uq_exam_structures_official_course_version", true),
                ("exam_structures", "uq_exam_structures_parent_linear", true),
                ("exam_structure_sections", "uq_exam_structure_sections_order", true),
                ("exam_structure_slots", "uq_exam_structure_slots_section_order", true),
                ("exam_structure_slots", "uq_exam_structure_slots_global_order", true),
                ("exam_authoring_assignments", "uq_exam_authoring_assignments_session_lecturer_structure", true),
                ("exam_set_questions", "uq_exam_set_questions_cover", true),
                ("exam_set_questions", "uq_exam_set_questions_order", true),
                ("exam_set_questions", "uq_exam_set_questions_slot", true),
                ("official_exam_session_sets", "uq_session_sets_semester_exam_set_active", true),
                ("official_exam_candidates", "uq_official_exam_candidates_session_student", true),
                ("official_exam_sessions", "uq_official_exam_sessions_semester_course_attempt", true),
                ("student_exam_tickets", "uq_tickets_candidate", true),
                ("student_exam_tickets", "uq_tickets_shift_session_set", true),
                ("student_exam_tickets", "uq_tickets_shift_device", true),
                ("ticket_section_states", "uq_ticket_section_states_ticket_section", true),
                ("ticket_section_states", "uq_ticket_section_states_ticket_order", true),
                ("ticket_section_states", "uq_ticket_section_states_active_cover", true),
                ("exam_question_items", "uq_exam_question_items_order", true),
                ("exam_question_items", "ix_exam_question_items_question", false),
                ("ticket_slot_states", "uq_ticket_slot_states_ticket_slot", true),
                ("ticket_slot_states", "uq_ticket_slot_states_section_order", true),
                ("ticket_slot_states", "uq_ticket_slot_states_active_cover", true),
                ("exam_anti_cheat_logs", "uq_exam_anti_cheat_logs_ticket_client_event", true),
                ("exam_question_submissions", "uq_exam_submissions_ticket_question_item_followup", true),
                ("exam_question_submissions", "uq_exam_submissions_ticket_parent", true),
                ("exam_sets", "uq_exam_sets_active_course_set_code", true),
                ("exam_sets", "uq_exam_sets_active_sample_structure", true)
            };

            var indexNamesSql = string.Join(", ", requiredIndexes.Select(i => $"'{i.Index}'"));
            cmd.CommandText = $"""
                SELECT t.relname AS tbl, i.relname AS idx, ix.indisunique, ix.indnullsnotdistinct
                FROM pg_class t
                JOIN pg_index ix ON t.oid = ix.indrelid
                JOIN pg_class i ON i.oid = ix.indexrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public'
                  AND ix.indisvalid = true
                  AND i.relname IN ({indexNamesSql});
                """;
            var foundIndexes = new Dictionary<string, (string Table, bool IsUnique, bool NullsNotDistinct)>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundIndexes[reader.GetString(1)] = (reader.GetString(0), reader.GetBoolean(2), reader.GetBoolean(3));
                }
            }

            foreach (var (table, index, mustBeUnique) in requiredIndexes)
            {
                if (!foundIndexes.TryGetValue(index, out var info) || !string.Equals(info.Table, table, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu index '{index}' trên bảng '{table}'!");
                }

                if (mustBeUnique && !info.IsUnique)
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Index '{index}' trên bảng '{table}' không phải UNIQUE!");
                }
            }

            if (!foundIndexes["uq_exam_submissions_ticket_question_item_followup"].NullsNotDistinct)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index 'uq_exam_submissions_ticket_question_item_followup' bắt buộc phải cấu hình PG 16 NULLS NOT DISTINCT!");
            }

            // 4. Kiểm tra storage option fillfactor=80 trên 2 bảng hot-update (exam_question_submissions, ticket_slot_states)
            var requiredFillFactorTables = new[] { "exam_question_submissions", "ticket_slot_states" };
            var fillFactorTablesSql = string.Join(", ", requiredFillFactorTables.Select(t => $"'{t}'"));
            cmd.CommandText = $"""
                SELECT c.relname, COALESCE(array_to_string(c.reloptions, ','), '')
                FROM pg_class c
                JOIN pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = 'public'
                  AND c.relkind = 'r'
                  AND c.relname IN ({fillFactorTablesSql});
                """;
            var foundRelOptions = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundRelOptions[reader.GetString(0)] = reader.IsDBNull(1) ? string.Empty : reader.GetString(1);
                }
            }

            foreach (var table in requiredFillFactorTables)
            {
                if (!foundRelOptions.TryGetValue(table, out var relOpts)
                    || !relOpts.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                        .Any(opt => string.Equals(opt, "fillfactor=80", StringComparison.OrdinalIgnoreCase)))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Bảng '{table}' bắt buộc phải cấu hình WITH (fillfactor = 80) để giảm WAL/HOT-update bloat!");
                }
            }
        }
        finally
        {
            if (wasClosed && conn.State == ConnectionState.Open)
            {
                await conn.CloseAsync();
            }
        }
    }
}
