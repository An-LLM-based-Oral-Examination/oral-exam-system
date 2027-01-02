using System;
using System.Collections.Generic;
using System.Data;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;

namespace OralExamination.Infrastructure.Persistence;

/// <summary>
/// Bộ đối soát và kiểm định fail-closed lược đồ PostgreSQL 16 cho 60 bảng 3NF (MF-04 v4.1 + Kiosk Security + Azure Speech PA + CT-1 English Practice Bank).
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

    IF to_regclass('public.exam_structures') IS NOT NULL THEN
        DROP INDEX IF EXISTS uq_exam_structures_active_official_group;
        CREATE UNIQUE INDEX IF NOT EXISTS uq_exam_structures_active_official_course
            ON exam_structures (course_id)
            WHERE structure_kind = 'OFFICIAL' AND is_active = true;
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
        await ValidateOfficialExamSessionsUniquePreflightAsync(context, cancellationToken);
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
        await VerifyPracticeLiveVoiceSchemaInvariantsAsync(context, cancellationToken);
        await VerifyOfficialExamSchemaInvariantsAsync(context, cancellationToken);
        await VerifyEnglishPracticeBankSchemaInvariantsAsync(context, cancellationToken);
        await VerifyWave4AndRoleplaySchemaInvariantsAsync(context, cancellationToken);
    }

    public static async Task VerifyWave4AndRoleplaySchemaInvariantsAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken = default)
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
            var requiredColumns = new (string Table, string Column)[]
            {
                ("in_class_shift_participants", "suspension_reason"),
                ("in_class_shift_participants", "suspended_by"),
                ("in_class_shift_participants", "suspended_at"),
                ("in_class_shift_participants", "closed_part_count"),
                ("in_class_shift_participants", "part_clock_start"),
                ("in_class_shift_participants", "writing_drafts"),
                ("in_class_exam_submissions", "cloze_audio"),
                ("mock_exam_sessions", "grading_claimed_at"),
                ("mock_exam_sessions", "closed_part_count"),
                ("mock_exam_answers", "cloze_audio"),
                ("student_exam_tickets", "finished_roleplay_question_ids"),
                ("exam_question_submissions", "roleplay_response_mode"),
                ("exam_question_submissions", "generated_follow_up_audio_object_key"),
                ("exam_question_submissions", "roleplay_speak_slowly"),
                ("exam_question_submissions", "roleplay_playback_state"),
                ("exam_question_submissions", "roleplay_audio_attempted_at"),
                ("exam_question_submissions", "roleplay_retry_attempts"),
                ("exam_question_submissions", "pending_roleplay_prompt")
            };
            var columnNamesSql = string.Join(", ", requiredColumns.Select(c => $"'{c.Table}.{c.Column}'"));
            cmd.CommandText = $"""
                SELECT table_name || '.' || column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name || '.' || column_name IN ({columnNamesSql});
                """;
            var foundColumns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundColumns.Add(reader.GetString(0));
                }
            }

            foreach (var (table, column) in requiredColumns)
            {
                if (!foundColumns.Contains($"{table}.{column}"))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột bắt buộc '{column}' trên bảng '{table}' (Migrations #35-#41)!");
                }
            }

            var requiredChecks = new[]
            {
                "ck_in_class_suspension",
                "ck_in_class_shift_participants_status",
                "ck_exam_question_submissions_roleplay",
                "ck_exam_question_submissions_follow_up_index",
                "ck_exam_question_submissions_follow_up_compensated_seconds",
                "ck_exam_question_submissions_follow_up_consistency"
            };
            var checkNamesSql = string.Join(", ", requiredChecks.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT conname, pg_get_constraintdef(oid)
                FROM pg_constraint
                WHERE contype = 'c'
                  AND connamespace = 'public'::regnamespace
                  AND conrelid IN (
                      'public.in_class_shift_participants'::regclass,
                      'public.exam_question_submissions'::regclass)
                  AND convalidated = true
                  AND conname IN ({checkNamesSql});
                """;
            var foundChecks = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundChecks[reader.GetString(0)] = reader.GetString(1);
                }
            }

            foreach (var check in requiredChecks)
            {
                if (!foundChecks.ContainsKey(check))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu CHECK constraint '{check}' (Migrations #35-#37)!");
                }
            }

            if (!foundChecks["ck_in_class_shift_participants_status"].Contains("SUSPENDED", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: CHECK constraint 'ck_in_class_shift_participants_status' chưa cho phép trạng thái 'SUSPENDED'!");
            }

            if (!foundChecks["ck_exam_question_submissions_follow_up_index"].Contains("roleplay_response_mode", StringComparison.OrdinalIgnoreCase)
                || !foundChecks["ck_exam_question_submissions_follow_up_compensated_seconds"].Contains("roleplay_response_mode", StringComparison.OrdinalIgnoreCase)
                || foundChecks["ck_exam_question_submissions_follow_up_consistency"].Contains("<= 5", StringComparison.Ordinal))
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Các CHECK constraint hội thoại theo thời gian trên 'exam_question_submissions' chưa được nâng cấp theo Migration TimeBasedRoleplay (#36)!");
            }

            cmd.CommandText = """
                SELECT pg_get_constraintdef(oid)
                FROM pg_constraint
                WHERE contype = 'c'
                  AND conrelid = 'public.exam_question_submissions'::regclass
                  AND convalidated = true;
                """;
            var hasRoleplayRetryRangeCheck = false;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    var def = reader.GetString(0);
                    if (def.Contains("roleplay_retry_attempts", StringComparison.OrdinalIgnoreCase)
                        && def.Contains("0", StringComparison.Ordinal)
                        && def.Contains("2", StringComparison.Ordinal))
                    {
                        hasRoleplayRetryRangeCheck = true;
                        break;
                    }
                }
            }

            if (!hasRoleplayRetryRangeCheck)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu CHECK constraint giới hạn 'roleplay_retry_attempts' (0..2) trên bảng 'exam_question_submissions'!");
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

    public static async Task ValidateOfficialExamSessionsUniquePreflightAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken = default)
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
            cmd.CommandText = "SELECT to_regclass('public.official_exam_sessions') IS NOT NULL;";
            if ((bool)(await cmd.ExecuteScalarAsync(cancellationToken))! == false)
            {
                return;
            }

            cmd.CommandText = """
                SELECT semester_id, course_id, exam_attempt_type, COUNT(*) AS dup_count
                FROM official_exam_sessions
                GROUP BY semester_id, course_id, exam_attempt_type
                HAVING COUNT(*) > 1
                LIMIT 5;
                """;
            var duplicates = new List<string>();
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    duplicates.Add(
                        $"semester={reader[0]}, course={reader[1]}, attempt={reader[2]} (count={reader[3]})");
                }
            }

            if (duplicates.Count > 0)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Pre-migration preflight phát hiện đợt thi trùng (semester_id, course_id, exam_attempt_type) trong official_exam_sessions trước khi áp dụng uq_official_exam_sessions_semester_course_attempt: {string.Join("; ", duplicates)}. Hãy xóa bớt đợt thi trùng trước khi nâng cấp.");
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
                SELECT EXISTS (
                    SELECT 1
                    FROM information_schema.columns
                    WHERE table_schema = 'public'
                      AND table_name = 'practice_answers'
                      AND column_name = 'question_item_id'
                );
                """;
            var hasPracticeQuestionItemId = (bool)(await cmd.ExecuteScalarAsync(cancellationToken))!;

            cmd.CommandText = hasPracticeQuestionItemId
                ? """
                    SELECT session_id, question_id, question_item_id FROM practice_answers
                    WHERE is_follow_up = false AND parent_answer_id IS NULL
                    GROUP BY session_id, question_id, question_item_id HAVING COUNT(*) > 1 LIMIT 5;
                    """
                : """
                    SELECT session_id, question_id FROM practice_answers
                    WHERE is_follow_up = false AND parent_answer_id IS NULL
                    GROUP BY session_id, question_id HAVING COUNT(*) > 1 LIMIT 5;
                    """;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                if (await reader.ReadAsync(cancellationToken))
                {
                    var itemSuffix = hasPracticeQuestionItemId ? $", Item={reader[2]}" : string.Empty;
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Phát hiện trùng lặp câu trả lời chính trong practice_answers (Session={reader[0]}, Question={reader[1]}{itemSuffix}).");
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

            cmd.CommandText = "SELECT to_regclass('public.mock_exam_answers') IS NOT NULL;";
            if ((bool)(await cmd.ExecuteScalarAsync(cancellationToken))!)
            {
                cmd.CommandText = """
                    SELECT EXISTS (
                        SELECT 1
                        FROM information_schema.columns
                        WHERE table_schema = 'public'
                          AND table_name = 'mock_exam_answers'
                          AND column_name = 'question_item_id'
                    );
                    """;
                var hasMockQuestionItemId = (bool)(await cmd.ExecuteScalarAsync(cancellationToken))!;

                cmd.CommandText = hasMockQuestionItemId
                    ? """
                        SELECT session_id, question_id, question_item_id FROM mock_exam_answers
                        WHERE is_follow_up = false AND parent_answer_id IS NULL
                        GROUP BY session_id, question_id, question_item_id HAVING COUNT(*) > 1 LIMIT 5;
                        """
                    : """
                        SELECT session_id, question_id FROM mock_exam_answers
                        WHERE is_follow_up = false AND parent_answer_id IS NULL
                        GROUP BY session_id, question_id HAVING COUNT(*) > 1 LIMIT 5;
                        """;
                using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
                {
                    if (await reader.ReadAsync(cancellationToken))
                    {
                        var itemSuffix = hasMockQuestionItemId ? $", Item={reader[2]}" : string.Empty;
                        throw new InvalidOperationException(
                            $"[FAIL CLOSED] Phát hiện trùng lặp câu trả lời chính trong mock_exam_answers (Session={reader[0]}, Question={reader[1]}{itemSuffix}).");
                    }
                }
            }

            cmd.CommandText = "SELECT to_regclass('public.in_class_exam_submissions') IS NOT NULL;";
            if ((bool)(await cmd.ExecuteScalarAsync(cancellationToken))!)
            {
                cmd.CommandText = """
                    SELECT EXISTS (
                        SELECT 1
                        FROM information_schema.columns
                        WHERE table_schema = 'public'
                          AND table_name = 'in_class_exam_submissions'
                          AND column_name = 'question_item_id'
                    );
                    """;
                var hasInClassQuestionItemId = (bool)(await cmd.ExecuteScalarAsync(cancellationToken))!;

                cmd.CommandText = hasInClassQuestionItemId
                    ? """
                        SELECT shift_id, student_id, question_id, question_item_id, follow_up_index
                        FROM in_class_exam_submissions
                        GROUP BY shift_id, student_id, question_id, question_item_id, follow_up_index
                        HAVING COUNT(*) > 1 LIMIT 5;
                        """
                    : """
                        SELECT shift_id, student_id, question_id, follow_up_index
                        FROM in_class_exam_submissions
                        GROUP BY shift_id, student_id, question_id, follow_up_index
                        HAVING COUNT(*) > 1 LIMIT 5;
                        """;
                using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
                {
                    if (await reader.ReadAsync(cancellationToken))
                    {
                        throw new InvalidOperationException(
                            $"[FAIL CLOSED] Phát hiện trùng lặp bài nộp trong in_class_exam_submissions (Shift={reader[0]}, Student={reader[1]}, Question={reader[2]}).");
                    }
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

            // 1. T8A-F013: Bắt buộc bảng practice_answers phải tồn tại
            cmd.CommandText = "SELECT to_regclass('public.practice_answers') IS NOT NULL;";
            var tableExists = (bool)(await cmd.ExecuteScalarAsync(cancellationToken))!;
            if (!tableExists)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Bảng practice_answers không tồn tại trong cơ sở dữ liệu!");
            }

            // 2. T8A-F013 / T8A-F015 / T8A-F018: Xác nhận check constraint ck_practice_answers_follow_up_parent tồn tại, validated và đúng semantic
            cmd.CommandText = """
                SELECT conname, convalidated, pg_get_constraintdef(oid) AS condef
                FROM pg_constraint
                WHERE conrelid = 'public.practice_answers'::regclass
                  AND conname = 'ck_practice_answers_follow_up_parent';
                """;
            var constraintFound = false;
            using (var checkReader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                if (await checkReader.ReadAsync(cancellationToken))
                {
                    constraintFound = true;
                    var isValidated = checkReader.GetBoolean(1);
                    var conDef = checkReader.GetString(2);

                    if (!isValidated)
                    {
                        throw new InvalidOperationException(
                            "[FAIL CLOSED] Startup Verification Probe: Check constraint ck_practice_answers_follow_up_parent chưa được xác thực (convalidated = false)!");
                    }

                    ValidatePracticeAnswersCheckConstraintDefinition(conDef);
                }
            }

            if (!constraintFound)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu check constraint ck_practice_answers_follow_up_parent trên bảng practice_answers!");
            }

            // 3. T8A-F013 / T8A-F015 / T8A-F018 / CT-1: Xác nhận 2 partial unique index hợp lệ (indisvalid, indisunique, đúng số cột + PG16 NULLS NOT DISTINCT, đúng predicate filter)
            cmd.CommandText = """
                SELECT
                    i.relname AS indexname,
                    ix.indisunique AS is_unique,
                    ix.indisvalid AS is_valid,
                    ix.indnatts AS key_count,
                    ix.indnullsnotdistinct AS nulls_not_distinct,
                    COALESCE(pg_get_expr(ix.indpred, ix.indrelid), '') AS predicate_expr,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 1, false), '') AS col1,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 2, false), '') AS col2,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 3, false), '') AS col3
                FROM pg_class t
                JOIN pg_index ix ON t.oid = ix.indrelid
                JOIN pg_class i ON i.oid = ix.indexrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public'
                  AND t.relname = 'practice_answers'
                  AND i.relname IN ('uq_practice_answers_session_question_main', 'uq_practice_answers_session_parent');
                """;

            var indexDict = new Dictionary<string, (bool IsUnique, bool IsValid, short KeyCount, bool NullsNotDistinct, string PredicateExpr, string Col1, string Col2, string Col3)>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    var indexName = reader.GetString(0);
                    var isUnique = reader.GetBoolean(1);
                    var isValid = reader.GetBoolean(2);
                    var keyCount = reader.GetInt16(3);
                    var nullsNotDistinct = reader.GetBoolean(4);
                    var predicateExpr = reader.GetString(5);
                    var col1 = reader.GetString(6).Trim().Trim('"').ToLowerInvariant();
                    var col2 = reader.GetString(7).Trim().Trim('"').ToLowerInvariant();
                    var col3 = reader.GetString(8).Trim().Trim('"').ToLowerInvariant();
                    indexDict[indexName] = (isUnique, isValid, keyCount, nullsNotDistinct, predicateExpr, col1, col2, col3);
                }
            }

            if (!indexDict.TryGetValue("uq_practice_answers_session_question_main", out var mainIdx))
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu unique index uq_practice_answers_session_question_main trên practice_answers!");
            }
            if (!mainIdx.IsValid)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_question_main không hợp lệ (indisvalid = false)!");
            }
            if (!mainIdx.IsUnique)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_question_main không phải unique (indisunique = false)!");
            }
            if (mainIdx.KeyCount != 3)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_question_main phải có đúng 3 key columns! Hiện tại có {mainIdx.KeyCount} columns.");
            }
            if (mainIdx.Col1 != "session_id" || mainIdx.Col2 != "question_id" || mainIdx.Col3 != "question_item_id")
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_question_main sai thứ tự hoặc danh sách cột! Cần 'session_id, question_id, question_item_id', tìm thấy: '{mainIdx.Col1}, {mainIdx.Col2}, {mainIdx.Col3}'.");
            }
            if (!mainIdx.NullsNotDistinct)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_question_main bắt buộc phải cấu hình PG 16 NULLS NOT DISTINCT!");
            }

            ValidatePracticeAnswersIndexPredicate("uq_practice_answers_session_question_main", mainIdx.PredicateExpr, isMainAnswerIndex: true);

            if (!indexDict.TryGetValue("uq_practice_answers_session_parent", out var fuIdx))
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu unique index uq_practice_answers_session_parent trên practice_answers!");
            }
            if (!fuIdx.IsValid)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_parent không hợp lệ (indisvalid = false)!");
            }
            if (!fuIdx.IsUnique)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_parent không phải unique (indisunique = false)!");
            }
            if (fuIdx.KeyCount != 2)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_parent phải có đúng 2 key columns! Hiện tại có {fuIdx.KeyCount} columns.");
            }
            if (fuIdx.Col1 != "session_id" || fuIdx.Col2 != "parent_answer_id")
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Index uq_practice_answers_session_parent sai thứ tự hoặc danh sách cột! Cần 'session_id, parent_answer_id', tìm thấy: '{fuIdx.Col1}, {fuIdx.Col2}'.");
            }

            ValidatePracticeAnswersIndexPredicate("uq_practice_answers_session_parent", fuIdx.PredicateExpr, isMainAnswerIndex: false);
        }
        finally
        {
            if (wasClosed && conn.State == ConnectionState.Open)
            {
                await conn.CloseAsync();
            }
        }
    }

    private static void ValidatePracticeAnswersCheckConstraintDefinition(string conDef)
    {
        if (string.IsNullOrWhiteSpace(conDef))
        {
            throw new InvalidOperationException("[FAIL CLOSED] Startup Verification Probe: Định nghĩa check constraint rỗng!");
        }

        var norm = conDef.Trim().ToLowerInvariant();
        if (norm.StartsWith("check", StringComparison.Ordinal))
        {
            norm = norm.Substring(5).Trim();
        }
        norm = Regex.Replace(norm, @"\s+", " ").Trim();

        var branches = SplitPracticeBooleanExpression(norm, "or");
        if (branches.Length != 2)
        {
            throw new InvalidOperationException(
                $"[FAIL CLOSED] Startup Verification Probe: Check constraint ck_practice_answers_follow_up_parent phải có đúng 2 nhánh nối bằng OR! " +
                $"Hiện tại phát hiện {branches.Length} nhánh (từ chối mọi mệnh đề dư thừa như OR TRUE hoặc thiếu nhánh). Định nghĩa: '{conDef}'.");
        }

        var hasValidMainBranch = false;
        var hasValidFollowUpBranch = false;

        foreach (var branch in branches)
        {
            var terms = SplitPracticeBooleanExpression(branch, "and");
            if (terms.Length != 2)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Mỗi nhánh trong ck_practice_answers_follow_up_parent phải có đúng 2 điều kiện nối bằng AND! " +
                    $"Nhánh '{branch}' có {terms.Length} điều kiện (từ chối điều kiện dư thừa). Định nghĩa: '{conDef}'.");
            }

            var termSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var term in terms)
            {
                var atom = StripPracticeOuterParentheses(term);
                if (atom.Contains('(') || atom.Contains(')') || atom.Contains(" and ", StringComparison.Ordinal) || atom.Contains(" or ", StringComparison.Ordinal))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Nhóm điều kiện không hợp lệ trong ck_practice_answers_follow_up_parent: '{conDef}'.");
                }
                termSet.Add(atom);
            }

            var isMainIsFollowUp = termSet.Contains("is_follow_up = false") || termSet.Contains("not is_follow_up");
            var isMainParentNull = termSet.Contains("parent_answer_id is null");
            if (isMainIsFollowUp && isMainParentNull)
            {
                if (hasValidMainBranch)
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Check constraint ck_practice_answers_follow_up_parent có 2 nhánh Main trùng nhau! Định nghĩa: '{conDef}'.");
                }
                hasValidMainBranch = true;
                continue;
            }

            var isFollowUpIsFollowUp = termSet.Contains("is_follow_up = true")
                || (termSet.Contains("is_follow_up") && !termSet.Contains("not is_follow_up") && !termSet.Contains("is_follow_up = false"));
            var isFollowUpParentNotNull = termSet.Contains("parent_answer_id is not null");
            if (isFollowUpIsFollowUp && isFollowUpParentNotNull)
            {
                if (hasValidFollowUpBranch)
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Check constraint ck_practice_answers_follow_up_parent có 2 nhánh Follow-up trùng nhau! Định nghĩa: '{conDef}'.");
                }
                hasValidFollowUpBranch = true;
                continue;
            }

            throw new InvalidOperationException(
                $"[FAIL CLOSED] Startup Verification Probe: Nhánh '{branch}' trong ck_practice_answers_follow_up_parent không hợp lệ! " +
                $"Chỉ chấp nhận 'is_follow_up = false AND parent_answer_id IS NULL' hoặc 'is_follow_up = true AND parent_answer_id IS NOT NULL'. Định nghĩa: '{conDef}'.");
        }

        if (!hasValidMainBranch || !hasValidFollowUpBranch)
        {
            throw new InvalidOperationException(
                $"[FAIL CLOSED] Startup Verification Probe: ck_practice_answers_follow_up_parent thiếu nhánh Main hoặc Follow-up hợp lệ! Định nghĩa: '{conDef}'.");
        }
    }

    private static string[] SplitPracticeBooleanExpression(string expression, string logicalOperator)
    {
        expression = StripPracticeOuterParentheses(expression);
        var parts = new List<string>();
        var depth = 0;
        var start = 0;
        var marker = $" {logicalOperator} ";
        for (var i = 0; i < expression.Length; i++)
        {
            if (expression[i] == '(') depth++;
            else if (expression[i] == ')') depth--;
            if (depth < 0)
            {
                throw new InvalidOperationException("[FAIL CLOSED] Startup Verification Probe: Biểu thức SQL sai cấu trúc ngoặc.");
            }

            if (depth == 0 && i + marker.Length <= expression.Length &&
                string.Compare(expression, i, marker, 0, marker.Length, StringComparison.Ordinal) == 0)
            {
                parts.Add(StripPracticeOuterParentheses(expression.Substring(start, i - start).Trim()));
                i += marker.Length - 1;
                start = i + 1;
            }
        }

        if (depth != 0)
        {
            throw new InvalidOperationException("[FAIL CLOSED] Startup Verification Probe: Biểu thức SQL sai cấu trúc ngoặc.");
        }

        parts.Add(StripPracticeOuterParentheses(expression.Substring(start).Trim()));
        return parts.ToArray();
    }

    private static string StripPracticeOuterParentheses(string expression)
    {
        expression = expression.Trim();
        while (expression.Length >= 2 && expression[0] == '(' && expression[^1] == ')')
        {
            var depth = 0;
            var enclosesAll = true;
            for (var i = 0; i < expression.Length; i++)
            {
                if (expression[i] == '(') depth++;
                else if (expression[i] == ')') depth--;
                if (depth < 0)
                {
                    throw new InvalidOperationException("[FAIL CLOSED] Startup Verification Probe: Biểu thức SQL sai cấu trúc ngoặc.");
                }

                if (depth == 0 && i < expression.Length - 1)
                {
                    enclosesAll = false;
                    break;
                }
            }

            if (!enclosesAll || depth != 0)
            {
                break;
            }

            expression = expression.Substring(1, expression.Length - 2).Trim();
        }

        return expression;
    }

    private static void ValidatePracticeAnswersIndexPredicate(string indexName, string predicateExpr, bool isMainAnswerIndex)
    {
        if (string.IsNullOrWhiteSpace(predicateExpr))
        {
            throw new InvalidOperationException(
                $"[FAIL CLOSED] Startup Verification Probe: Predicate filter của index {indexName} không được rỗng!");
        }

        var norm = predicateExpr.Trim().ToLowerInvariant();
        if (norm.StartsWith("where", StringComparison.Ordinal))
        {
            norm = norm.Substring(5).Trim();
        }
        norm = Regex.Replace(norm, @"[()]+", " ");
        norm = Regex.Replace(norm, @"\s+", " ").Trim();

        if (norm.Contains(" or ", StringComparison.Ordinal))
        {
            throw new InvalidOperationException(
                $"[FAIL CLOSED] Startup Verification Probe: Predicate filter của index {indexName} không được chứa toán tử OR! " +
                $"Hiện tại phát hiện OR trong: '{predicateExpr}'.");
        }

        var terms = norm.Split(new[] { " and " }, StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries);
        if (terms.Length != 2)
        {
            throw new InvalidOperationException(
                $"[FAIL CLOSED] Startup Verification Probe: Predicate filter của index {indexName} phải có đúng 2 điều kiện nối bằng AND! " +
                $"Hiện tại phát hiện {terms.Length} điều kiện (từ chối điều kiện dư thừa). Hiện tại: '{predicateExpr}'.");
        }

        var termSet = new HashSet<string>(terms, StringComparer.OrdinalIgnoreCase);

        if (isMainAnswerIndex)
        {
            var hasIsFollowUpFalse = termSet.Contains("is_follow_up = false") || termSet.Contains("not is_follow_up");
            var hasParentNull = termSet.Contains("parent_answer_id is null");
            if (!hasIsFollowUpFalse || !hasParentNull)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Index {indexName} sai predicate filter! " +
                    $"Cần đúng 2 điều kiện 'is_follow_up = false' và 'parent_answer_id IS NULL'. Hiện tại: '{predicateExpr}'.");
            }
        }
        else
        {
            var hasIsFollowUpTrue = termSet.Contains("is_follow_up = true")
                || (termSet.Contains("is_follow_up") && !termSet.Contains("not is_follow_up") && !termSet.Contains("is_follow_up = false"));
            var hasParentNotNull = termSet.Contains("parent_answer_id is not null");
            if (!hasIsFollowUpTrue || !hasParentNotNull)
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Index {indexName} sai predicate filter! " +
                    $"Cần đúng 2 điều kiện 'is_follow_up = true' và 'parent_answer_id IS NOT NULL'. Hiện tại: '{predicateExpr}'.");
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

            // 1. Kiểm tra đủ các bảng 3NF v3 + v4.1 + Kiosk Security bắt buộc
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
                "student_exam_tickets",
                "kiosk_emergency_exit_challenges",
                "pronunciation_assessments",
                "exam_recovery_incidents",
                "pending_recording_deletions",
                "recording_takes"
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
                "ck_exam_sets_status",
                "ck_appeal_requests_scope",
                "ck_pronunciation_assessments_mode",
                "ck_pronunciation_assessments_scores",
                "ck_pronunciation_assessments_counts",
                "ck_session_distribution"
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

            // 2c. Kiểm tra 2 Foreign Keys của Migration #25 (AddBlueprintRubricsAndBandDescriptors) đã validated
            var requiredBlueprintRubricForeignKeys = new[]
            {
                "FK_exam_structure_sections_rubrics_rubric_id",
                "FK_exam_structure_slots_rubrics_rubric_id"
            };
            var bpFkNamesSql = string.Join(", ", requiredBlueprintRubricForeignKeys.Select(fk => $"'{fk}'"));
            cmd.CommandText = $"""
                SELECT conname FROM pg_constraint
                WHERE contype = 'f'
                  AND connamespace = 'public'::regnamespace
                  AND convalidated = true
                  AND conname IN ({bpFkNamesSql});
                """;
            var foundBpFks = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundBpFks.Add(reader.GetString(0));
                }
            }

            foreach (var fk in requiredBlueprintRubricForeignKeys)
            {
                if (!foundBpFks.Contains(fk))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu Foreign Key '{fk}' của Migration #25!");
                }
            }

            // 3. Kiểm tra đủ các Unique / Covering / Functional Indexes bắt buộc (indisvalid = true)
            var requiredIndexes = new (string Table, string Index, bool MustBeUnique)[]
            {
                ("course_question_types", "uq_course_question_types_course_name_ci", true),
                ("exam_structures", "uq_exam_structures_active_official_course", true),
                ("exam_structures", "uq_exam_structures_official_group_version", true),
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
                ("student_exam_tickets", "uq_student_exam_tickets_exam_code", true),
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
                ("exam_sets", "uq_exam_sets_active_sample_structure", true),
                ("kiosk_emergency_exit_challenges", "ux_kiosk_exit_challenges_hash", true),
                ("kiosk_emergency_exit_challenges", "ix_kiosk_exit_challenges_ticket_expires", false),
                ("pronunciation_assessments", "uq_pronunciation_assessments_exam_submission_id", true),
                ("exam_recovery_incidents", "IX_exam_recovery_incidents_TicketId_Status", false),
                ("exam_recovery_incidents", "IX_exam_recovery_incidents_TicketId", true),
                ("exam_structure_sections", "ix_exam_structure_sections_rubric", false),
                ("exam_structure_slots", "ix_exam_structure_slots_rubric", false),
                ("pending_recording_deletions", "IX_pending_recording_deletions_delete_after_utc", false),
                ("recording_takes", "IX_recording_takes_object_key", true)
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

            // 5. Kiểm tra 3 cột 3NF ảnh xác thực check-in trên bảng student_exam_tickets
            var requiredTicketCheckInPhotoColumns = new[]
            {
                "check_in_photo_object_key",
                "check_in_photo_sha256",
                "check_in_photo_captured_at"
            };
            var ticketPhotoColsSql = string.Join(", ", requiredTicketCheckInPhotoColumns.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'student_exam_tickets'
                  AND column_name IN ({ticketPhotoColsSql});
                """;
            var foundTicketPhotoColumns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundTicketPhotoColumns.Add(reader.GetString(0));
                }
            }

            foreach (var col in requiredTicketCheckInPhotoColumns)
            {
                if (!foundTicketPhotoColumns.Contains(col))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc '{col}' trên bảng 'student_exam_tickets'!");
                }
            }

            // 6. Kiểm tra 4 cột 3NF trên bảng exam_structure_slots (presentation rules + scoring/authoring rules) và 2 cột trên exam_structure_sections
            var requiredSlotPresentationColumns = new[]
            {
                "item_groups_json",
                "roleplay_rules_json",
                "scoring_rule_notes",
                "authoring_guideline_notes"
            };
            var slotPresentationColsSql = string.Join(", ", requiredSlotPresentationColumns.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'exam_structure_slots'
                  AND column_name IN ({slotPresentationColsSql});
                """;
            var foundSlotPresentationColumns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundSlotPresentationColumns.Add(reader.GetString(0));
                }
            }

            foreach (var col in requiredSlotPresentationColumns)
            {
                if (!foundSlotPresentationColumns.Contains(col))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc '{col}' trên bảng 'exam_structure_slots'!");
                }
            }

            var requiredSectionRuleColumns = new[]
            {
                "scoring_rule_notes",
                "authoring_guideline_notes"
            };
            var sectionRuleColsSql = string.Join(", ", requiredSectionRuleColumns.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'exam_structure_sections'
                  AND column_name IN ({sectionRuleColsSql});
                """;
            var foundSectionRuleColumns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundSectionRuleColumns.Add(reader.GetString(0));
                }
            }

            foreach (var col in requiredSectionRuleColumns)
            {
                if (!foundSectionRuleColumns.Contains(col))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc '{col}' trên bảng 'exam_structure_sections'!");
                }
            }

            // 7. Kiểm tra cột 3NF của Migration #15 (appeal_requests) và Migration #17 (real_exam_session_shifts.grading_finalized_at)
            var requiredAppealScopeColumns = new[]
            {
                "target_question_id",
                "target_item_id"
            };
            var appealScopeColsSql = string.Join(", ", requiredAppealScopeColumns.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'appeal_requests'
                  AND column_name IN ({appealScopeColsSql});
                """;
            var foundAppealScopeColumns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundAppealScopeColumns.Add(reader.GetString(0));
                }
            }

            foreach (var col in requiredAppealScopeColumns)
            {
                if (!foundAppealScopeColumns.Contains(col))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc '{col}' trên bảng 'appeal_requests'!");
                }
            }

            cmd.CommandText = """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'real_exam_session_shifts'
                  AND column_name = 'grading_finalized_at';
                """;
            var hasShiftGradingFinalizedAt = false;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                hasShiftGradingFinalizedAt = await reader.ReadAsync(cancellationToken);
            }

            if (!hasShiftGradingFinalizedAt)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc 'grading_finalized_at' trên bảng 'real_exam_session_shifts'!");
            }

            // 8. Kiểm tra các cột 3NF của 4 migration PR #101 (chính sách ghi âm, chấm hoãn theo Phần, duyệt từng từ, chọn lượt ghi âm, phân phối đề theo ca)
            var requiredPr101Columns = new (string Table, string Column)[]
            {
                ("grading_jobs", "wait_for_section_state_id"),
                ("exam_structure_slots", "allow_recording_playback"),
                ("exam_structure_slots", "max_re_recordings"),
                ("exam_question_submissions", "recording_count"),
                ("exam_question_submissions", "requires_pronunciation_review"),
                ("exam_question_submissions", "recording_finalized"),
                ("exam_question_submissions", "selected_take_number"),
                ("student_exam_tickets", "is_shared_distribution"),
                ("real_exam_session_shifts", "original_start_time"),
                ("real_exam_session_shifts", "original_end_time"),
                ("official_exam_sessions", "exam_distribution_mode"),
                ("recording_takes", "submission_id"),
                ("recording_takes", "take_number"),
                ("recording_takes", "object_key"),
                ("recording_takes", "hash"),
                ("recording_takes", "verified_at"),
                ("student_exam_tickets", "resume_state"),
                ("student_exam_tickets", "compensated_seconds"),
                ("student_exam_tickets", "pending_answer_count"),
                ("student_exam_tickets", "last_sync_at"),
                ("exam_recovery_incidents", "CompensationSeconds"),
                ("pending_recording_deletions", "object_key"),
                ("pending_recording_deletions", "delete_after_utc"),
                ("exam_structure_sections", "rubric_id"),
                ("exam_structure_slots", "rubric_id"),
                ("rubric_criteria", "band_descriptors_json")
            };
            var pr101ColumnsSql = string.Join(", ", requiredPr101Columns.Select(c => $"'{c.Table}.{c.Column}'"));
            cmd.CommandText = $"""
                SELECT table_name || '.' || column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name || '.' || column_name IN ({pr101ColumnsSql});
                """;
            var foundPr101Columns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundPr101Columns.Add(reader.GetString(0));
                }
            }

            foreach (var (table, column) in requiredPr101Columns)
            {
                if (!foundPr101Columns.Contains($"{table}.{column}"))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc '{column}' trên bảng '{table}'!");
                }
            }

            // 8b. Kiểm tra đúng kiểu jsonb cho rubric_criteria.band_descriptors_json (Migration #25)
            cmd.CommandText = """
                SELECT data_type
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'rubric_criteria'
                  AND column_name = 'band_descriptors_json';
                """;
            var bandDescriptorsDataType = await cmd.ExecuteScalarAsync(cancellationToken) as string;
            if (!string.Equals(bandDescriptorsDataType, "jsonb", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Cột 'rubric_criteria.band_descriptors_json' phải có kiểu 'jsonb' (hiện tại: '{bandDescriptorsDataType ?? "null"}')!");
            }

            // 9. Hàm + trigger validate_exam_distribution (chống trùng bộ đề giữa các phòng/ca ở tầng CSDL, migration ShiftExamDistribution)
            cmd.CommandText = """
                SELECT EXISTS (
                    SELECT 1
                    FROM pg_proc p
                    JOIN pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = 'public'
                      AND p.proname = 'validate_exam_distribution'
                      AND p.prorettype = 'trigger'::regtype
                ) AS has_function,
                EXISTS (
                    SELECT 1
                    FROM pg_trigger tg
                    JOIN pg_class c ON c.oid = tg.tgrelid
                    JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = 'public'
                      AND c.relname = 'student_exam_tickets'
                      AND tg.tgname = 'validate_exam_distribution'
                      AND NOT tg.tgisinternal
                      AND tg.tgenabled <> 'D'
                ) AS has_trigger;
                """;
            var hasDistributionFunction = false;
            var hasDistributionTrigger = false;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                if (await reader.ReadAsync(cancellationToken))
                {
                    hasDistributionFunction = reader.GetBoolean(0);
                    hasDistributionTrigger = reader.GetBoolean(1);
                }
            }

            if (!hasDistributionFunction)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu hàm CSDL 'validate_exam_distribution' (migration ShiftExamDistribution)!");
            }

            if (!hasDistributionTrigger)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu hoặc bị vô hiệu hóa trigger 'validate_exam_distribution' trên bảng 'student_exam_tickets' (migration ShiftExamDistribution)!");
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

    public static async Task VerifyPracticeLiveVoiceSchemaInvariantsAsync(OralExamDbContext context, CancellationToken cancellationToken = default)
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

            var requiredChecks = new[]
            {
                "ck_practice_sessions_mode",
                "ck_practice_sessions_live_persona",
                "ck_practice_sessions_live_duration",
                "ck_practice_sessions_live_strikes",
                "ck_practice_sessions_live_termination",
                "ck_practice_sessions_live_fields",
                "ck_courses_max_live_practice_per_day"
            };
            var checkNamesSql = string.Join(", ", requiredChecks.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT conname, pg_get_constraintdef(oid)
                FROM pg_constraint
                WHERE contype = 'c'
                  AND connamespace = 'public'::regnamespace
                  AND convalidated = true
                  AND conname IN ({checkNamesSql});
                """;
            var foundChecks = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundChecks[reader.GetString(0)] = reader.GetString(1);
                }
            }

            foreach (var check in requiredChecks)
            {
                if (!foundChecks.ContainsKey(check))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu CHECK constraint Phase 3 Live '{check}'!");
                }
            }

            if (!foundChecks["ck_practice_sessions_mode"].Contains("live_voice", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Constraint ck_practice_sessions_mode chưa cho phép 'live_voice': '{foundChecks["ck_practice_sessions_mode"]}'.");
            }

            if (!foundChecks["ck_practice_sessions_live_fields"].Contains("live_summary_text", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Constraint ck_practice_sessions_live_fields chưa ràng buộc 'live_summary_text': '{foundChecks["ck_practice_sessions_live_fields"]}'.");
            }

            cmd.CommandText = """
                SELECT column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name = 'practice_sessions'
                  AND column_name = 'live_summary_text';
                """;
            var hasLiveSummaryColumn = false;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                hasLiveSummaryColumn = await reader.ReadAsync(cancellationToken);
            }

            if (!hasLiveSummaryColumn)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF bắt buộc 'live_summary_text' trên bảng 'practice_sessions'!");
            }

            cmd.CommandText = """
                SELECT
                    ix.indisvalid AS is_valid,
                    ix.indnkeyatts AS key_count,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 1, false), '') AS col1,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 2, false), '') AS col2,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 3, false), '') AS col3,
                    COALESCE(pg_get_indexdef(ix.indexrelid, 4, false), '') AS col4
                FROM pg_class t
                JOIN pg_index ix ON t.oid = ix.indrelid
                JOIN pg_class i ON i.oid = ix.indexrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public'
                  AND t.relname = 'practice_sessions'
                  AND i.relname = 'ix_practice_sessions_student_course_mode_started';
                """;
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                if (!await reader.ReadAsync(cancellationToken))
                {
                    throw new InvalidOperationException(
                        "[FAIL CLOSED] Startup Verification Probe: Thiếu ESR index 'ix_practice_sessions_student_course_mode_started' trên bảng 'practice_sessions'!");
                }

                var isValid = reader.GetBoolean(0);
                var keyCount = reader.GetInt16(1);
                var col1 = reader.GetString(2).Trim().Trim('"').ToLowerInvariant();
                var col2 = reader.GetString(3).Trim().Trim('"').ToLowerInvariant();
                var col3 = reader.GetString(4).Trim().Trim('"').ToLowerInvariant();
                var col4 = reader.GetString(5).Trim().Trim('"').ToLowerInvariant();

                if (!isValid)
                {
                    throw new InvalidOperationException(
                        "[FAIL CLOSED] Startup Verification Probe: Index 'ix_practice_sessions_student_course_mode_started' không hợp lệ (indisvalid = false)!");
                }

                if (keyCount != 4 ||
                    col1 != "student_id" ||
                    col2 != "course_id" ||
                    col3 != "practice_mode" ||
                    col4 != "started_at")
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Index 'ix_practice_sessions_student_course_mode_started' sai thứ tự hoặc danh sách cột! Cần 'student_id, course_id, practice_mode, started_at', tìm thấy ({keyCount} keys): '{col1}, {col2}, {col3}, {col4}'.");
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

    public static async Task VerifyEnglishPracticeBankSchemaInvariantsAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken = default)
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

            var requiredTables = new[]
            {
                "practice_question_items",
                "in_class_shift_type_allocations",
                "in_class_shift_selected_questions"
            };
            var tableNamesSql = string.Join(", ", requiredTables.Select(t => $"'{t}'"));
            cmd.CommandText = $"""
                SELECT table_name
                FROM information_schema.tables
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
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu bảng 3NF CT-1 bắt buộc '{table}'!");
                }
            }

            var requiredColumns = new (string Table, string Column)[]
            {
                ("practice_questions", "question_type_id"),
                ("practice_questions", "audio_object_key"),
                ("practice_questions", "authoring_config_json"),
                ("practice_sessions", "selected_question_type_ids"),
                ("practice_answers", "question_item_id"),
                ("practice_answers", "input_modality"),
                ("mock_exam_answers", "question_item_id"),
                ("mock_exam_answers", "input_modality"),
                ("in_class_exam_submissions", "question_item_id"),
                ("in_class_exam_submissions", "input_modality")
            };
            var colNamesSql = string.Join(", ", requiredColumns.Select(c => $"'{c.Table}.{c.Column}'"));
            cmd.CommandText = $"""
                SELECT table_name || '.' || column_name
                FROM information_schema.columns
                WHERE table_schema = 'public'
                  AND table_name || '.' || column_name IN ({colNamesSql});
                """;
            var foundCols = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundCols.Add(reader.GetString(0));
                }
            }

            foreach (var (table, column) in requiredColumns)
            {
                if (!foundCols.Contains($"{table}.{column}"))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu cột 3NF CT-1 bắt buộc '{column}' trên bảng '{table}'!");
                }
            }

            var requiredChecks = new[]
            {
                "ck_practice_question_items_order",
                "ck_practice_question_items_weight",
                "ck_practice_questions_authoring_config_size",
                "ck_practice_answers_input_modality",
                "ck_mock_answers_input_modality",
                "ck_in_class_exam_submissions_input_modality",
                "ck_in_class_shift_type_allocations_count",
                "ck_in_class_exam_shifts_pool_mode"
            };
            var checkNamesSql = string.Join(", ", requiredChecks.Select(c => $"'{c}'"));
            cmd.CommandText = $"""
                SELECT conname, pg_get_constraintdef(oid)
                FROM pg_constraint
                WHERE contype = 'c'
                  AND connamespace = 'public'::regnamespace
                  AND convalidated = true
                  AND conname IN ({checkNamesSql});
                """;
            var foundChecks = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundChecks[reader.GetString(0)] = reader.GetString(1);
                }
            }

            foreach (var check in requiredChecks)
            {
                if (!foundChecks.ContainsKey(check))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu CHECK constraint CT-1 '{check}'!");
                }
            }

            if (!foundChecks["ck_in_class_exam_shifts_pool_mode"].Contains("QUESTION_TYPES", StringComparison.OrdinalIgnoreCase))
            {
                throw new InvalidOperationException(
                    $"[FAIL CLOSED] Startup Verification Probe: Constraint ck_in_class_exam_shifts_pool_mode chưa cho phép 'QUESTION_TYPES': '{foundChecks["ck_in_class_exam_shifts_pool_mode"]}'.");
            }

            var requiredForeignKeys = new[]
            {
                "fk_practice_questions_question_type_course",
                "fk_practice_question_items_question",
                "fk_practice_answers_question_item_question",
                "fk_mock_exam_answers_question_item_question",
                "fk_in_class_submissions_question_item_question",
                "fk_in_class_shift_type_allocations_shift",
                "fk_in_class_shift_type_allocations_question_type",
                "fk_in_class_shift_selected_questions_shift",
                "fk_in_class_shift_selected_questions_question"
            };
            var fkNamesSql = string.Join(", ", requiredForeignKeys.Select(fk => $"'{fk}'"));
            cmd.CommandText = $"""
                SELECT conname
                FROM pg_constraint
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

            foreach (var fk in requiredForeignKeys)
            {
                if (!foundFks.Contains(fk))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu Foreign Key CT-1 '{fk}'!");
                }
            }

            var requiredIndexes = new (string Table, string Index, bool MustBeUnique, bool MustBeNullsNotDistinct)[]
            {
                ("practice_question_items", "uq_practice_question_items_question_order", true, false),
                ("practice_questions", "ix_practice_questions_course_type_diff_active", false, false),
                ("practice_answers", "ix_practice_answers_question_item", false, false),
                ("mock_exam_answers", "uq_mock_exam_answers_session_question_item", true, true),
                ("mock_exam_answers", "ix_mock_exam_answers_question_item", false, false),
                ("in_class_shift_type_allocations", "uq_in_class_shift_type_allocations_shift_type", true, false),
                ("in_class_shift_type_allocations", "ix_in_class_shift_type_allocations_question_type", false, false),
                ("in_class_shift_selected_questions", "ix_in_class_shift_selected_questions_question", false, false),
                ("in_class_exam_submissions", "uq_in_class_exam_submissions_shift_student", true, true),
                ("in_class_exam_submissions", "ix_in_class_exam_submissions_question_item", false, false)
            };
            var idxNamesSql = string.Join(", ", requiredIndexes.Select(i => $"'{i.Index}'"));
            cmd.CommandText = $"""
                SELECT
                    t.relname AS tbl,
                    i.relname AS idx,
                    ix.indisunique,
                    ix.indnullsnotdistinct,
                    ix.indnatts,
                    COALESCE(pg_get_expr(ix.indpred, ix.indrelid), '') AS pred
                FROM pg_class t
                JOIN pg_index ix ON t.oid = ix.indrelid
                JOIN pg_class i ON i.oid = ix.indexrelid
                JOIN pg_namespace n ON n.oid = t.relnamespace
                WHERE n.nspname = 'public'
                  AND ix.indisvalid = true
                  AND i.relname IN ({idxNamesSql});
                """;
            var foundIndexes = new Dictionary<string, (string Table, bool IsUnique, bool NullsNotDistinct, short KeyCount, string Pred)>(StringComparer.OrdinalIgnoreCase);
            using (var reader = await cmd.ExecuteReaderAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    foundIndexes[reader.GetString(1)] = (
                        reader.GetString(0),
                        reader.GetBoolean(2),
                        reader.GetBoolean(3),
                        reader.GetInt16(4),
                        reader.GetString(5));
                }
            }

            foreach (var (table, index, mustBeUnique, mustBeNullsNotDistinct) in requiredIndexes)
            {
                if (!foundIndexes.TryGetValue(index, out var info) || !string.Equals(info.Table, table, StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Thiếu index CT-1 '{index}' trên bảng '{table}'!");
                }
                if (mustBeUnique && !info.IsUnique)
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Index CT-1 '{index}' trên bảng '{table}' phải là UNIQUE!");
                }
                if (mustBeNullsNotDistinct && !info.NullsNotDistinct)
                {
                    throw new InvalidOperationException(
                        $"[FAIL CLOSED] Startup Verification Probe: Index CT-1 '{index}' trên bảng '{table}' bắt buộc phải cấu hình PG 16 NULLS NOT DISTINCT!");
                }
            }

            if (foundIndexes["uq_mock_exam_answers_session_question_item"].KeyCount != 3)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index 'uq_mock_exam_answers_session_question_item' phải có đúng 3 key columns!");
            }
            ValidatePracticeAnswersIndexPredicate(
                "uq_mock_exam_answers_session_question_item",
                foundIndexes["uq_mock_exam_answers_session_question_item"].Pred,
                isMainAnswerIndex: true);

            if (foundIndexes["uq_in_class_exam_submissions_shift_student"].KeyCount != 5)
            {
                throw new InvalidOperationException(
                    "[FAIL CLOSED] Startup Verification Probe: Index 'uq_in_class_exam_submissions_shift_student' phải có đúng 5 key columns!");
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
