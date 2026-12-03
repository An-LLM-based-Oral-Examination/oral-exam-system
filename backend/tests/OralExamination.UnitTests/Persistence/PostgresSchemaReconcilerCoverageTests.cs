using System;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using FluentAssertions;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Persistence;

/// <summary>
/// Unit test suite kiểm chứng tính toàn diện (Coverage & Completeness) của clean-slate baseline
/// 20261201144056_InitialCleanBaseline (50 bảng 3NF) và PostgresSchemaReconciler v3:
/// - Toàn bộ 50 bảng vật lý 3NF đều được khởi tạo và rollback đầy đủ trong InitialCleanBaseline.
/// - Các cột trọng yếu (crucial columns) và ràng buộc CHECK (ck_users_role 6 roles, ck_ai_evaluations_type,
///   ck_ai_evaluations_xor, MF-04 v3 blueprint/session-set/section-state) được định nghĩa nguyên bản.
/// - PostgresSchemaReconciler v3 giữ đúng các khối DO $reconcile_pre$ & DO $reconcile_post$ idempotent.
/// </summary>
public class PostgresSchemaReconcilerCoverageTests
{
    private const string BaselineMigrationId = "20261201144056_InitialCleanBaseline";
    private const string Mf04V4MigrationId = "20261202060757_AddMf04V4MultiArchetypeAndSlotTimers";

    private static readonly string[] ExpectedAll50Tables =
    [
        "academic_programs",
        "ai_evaluation_details",
        "ai_evaluations",
        "appeal_requests",
        "audit_logs",
        "class_enrollments",
        "classes",
        "course_clos",
        "course_lecturers",
        "course_offerings",
        "course_question_types",
        "courses",
        "dead_letter_queues",
        "exam_anti_cheat_logs",
        "exam_authoring_assignments",
        "exam_question_submissions",
        "exam_questions",
        "exam_set_questions",
        "exam_sets",
        "exam_structure_sections",
        "exam_structure_slots",
        "exam_structures",
        "grading_jobs",
        "in_class_exam_shifts",
        "in_class_exam_submissions",
        "in_class_shift_participants",
        "in_class_shift_passwords",
        "lecturer_audit_details",
        "lecturer_audits",
        "mock_exam_answers",
        "mock_exam_quotas",
        "mock_exam_sessions",
        "notifications",
        "official_exam_candidates",
        "official_exam_session_sets",
        "official_exam_sessions",
        "practice_answers",
        "practice_questions",
        "practice_sessions",
        "question_review_request_items",
        "question_review_requests",
        "real_exam_session_shifts",
        "refresh_tokens",
        "rubric_criteria",
        "rubrics",
        "semesters",
        "student_exam_tickets",
        "system_configs",
        "ticket_section_states",
        "users"
    ];

    private static string LoadMigrationSource(string migrationId)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(
                dir.FullName,
                "src",
                "Infrastructure",
                "Migrations",
                $"{migrationId}.cs");
            if (File.Exists(candidate))
            {
                return File.ReadAllText(candidate);
            }

            dir = dir.Parent;
        }

        throw new FileNotFoundException($"Could not locate {migrationId}.cs from {AppContext.BaseDirectory}.");
    }

    private static string LoadBaselineMigrationSource() => LoadMigrationSource(BaselineMigrationId);

    private static string ExtractCreateTableBlock(string migrationSource, string tableName)
    {
        var marker = $"migrationBuilder.CreateTable(\r\n                name: \"{tableName}\"";
        var startIndex = migrationSource.IndexOf(marker, StringComparison.Ordinal);
        if (startIndex < 0)
        {
            marker = $"migrationBuilder.CreateTable(\n                name: \"{tableName}\"";
            startIndex = migrationSource.IndexOf(marker, StringComparison.Ordinal);
        }

        startIndex.Should().BeGreaterOrEqualTo(0, because: $"InitialCleanBaseline phải tạo bảng '{tableName}'");
        var nextIndex = migrationSource.IndexOf("migrationBuilder.", startIndex + marker.Length, StringComparison.Ordinal);
        return nextIndex > startIndex
            ? migrationSource[startIndex..nextIndex]
            : migrationSource[startIndex..];
    }

    [Fact(DisplayName = "InitialCleanBaseline: Tạo và rollback đầy đủ toàn bộ 50 bảng CSDL 3NF")]
    public void InitialCleanBaseline_Should_Create_And_Drop_All50Tables()
    {
        var baselineSource = LoadBaselineMigrationSource();
        baselineSource.Should().NotBeNullOrWhiteSpace();

        var createdTables = Regex.Matches(baselineSource, @"migrationBuilder\.CreateTable\(\s*name:\s*""([a-z0-9_]+)""", RegexOptions.IgnoreCase)
            .Select(m => m.Groups[1].Value.ToLowerInvariant())
            .Distinct()
            .ToHashSet();

        var droppedTables = Regex.Matches(baselineSource, @"migrationBuilder\.DropTable\(\s*name:\s*""([a-z0-9_]+)""", RegexOptions.IgnoreCase)
            .Select(m => m.Groups[1].Value.ToLowerInvariant())
            .Distinct()
            .ToHashSet();

        ExpectedAll50Tables.Should().HaveCount(50);
        createdTables.Should().HaveCount(50);
        droppedTables.Should().HaveCount(50);

        foreach (var expectedTable in ExpectedAll50Tables)
        {
            createdTables.Should().Contain(
                expectedTable,
                because: $"Bảng '{expectedTable}' bắt buộc phải được khởi tạo trong InitialCleanBaseline");
            droppedTables.Should().Contain(
                expectedTable,
                because: $"Bảng '{expectedTable}' bắt buộc phải được xóa trong Down() của InitialCleanBaseline");
        }
    }

    [Fact(DisplayName = "InitialCleanBaseline: Bảng ai_evaluations có đầy đủ student_id, in_class_submission_id, follow_up_prompt")]
    public void InitialCleanBaseline_Should_Contain_CrucialColumns_For_AiEvaluations()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var block = ExtractCreateTableBlock(baselineSource, "ai_evaluations");

        block.Should().Contain("student_id = table.Column<Guid>");
        block.Should().Contain("in_class_submission_id = table.Column<Guid>");
        block.Should().Contain("practice_answer_id = table.Column<Guid>");
        block.Should().Contain("mock_exam_answer_id = table.Column<Guid>");
        block.Should().Contain("exam_submission_id = table.Column<Guid>");
        block.Should().Contain("follow_up_prompt = table.Column<string>");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Bảng practice_sessions & practice_answers có đầy đủ selected_question_ids, total_score, order_index, prompt_text")]
    public void InitialCleanBaseline_Should_Contain_CrucialColumns_For_PracticeSessionsAndAnswers()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var sessionsBlock = ExtractCreateTableBlock(baselineSource, "practice_sessions");
        var answersBlock = ExtractCreateTableBlock(baselineSource, "practice_answers");

        sessionsBlock.Should().Contain("selected_question_ids = table.Column<string>(type: \"jsonb\"");
        sessionsBlock.Should().Contain("selected_difficulties = table.Column<string>(type: \"jsonb\"");
        sessionsBlock.Should().Contain("total_score = table.Column<decimal>");

        answersBlock.Should().Contain("order_index = table.Column<int>");
        answersBlock.Should().Contain("prompt_text = table.Column<string>");
        answersBlock.Should().Contain("processing_started_at = table.Column<DateTime>");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Bảng mock_exam_answers có đầy đủ initial_voice_transcript, is_follow_up, parent_answer_id, order_index")]
    public void InitialCleanBaseline_Should_Contain_CrucialColumns_For_MockExamAnswers()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var block = ExtractCreateTableBlock(baselineSource, "mock_exam_answers");

        block.Should().Contain("initial_voice_transcript = table.Column<string>");
        block.Should().Contain("is_follow_up = table.Column<bool>");
        block.Should().Contain("parent_answer_id = table.Column<Guid>");
        block.Should().Contain("prompt_text = table.Column<string>");
        block.Should().Contain("order_index = table.Column<int>");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Bảng exam_sets, official_exam_session_sets, exam_structures, exam_structure_slots và lecturer_audit_details có đủ các cột v3")]
    public void InitialCleanBaseline_Should_Contain_CrucialColumns_For_ExamSetsAndStructures()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var examSetsBlock = ExtractCreateTableBlock(baselineSource, "exam_sets");
        var sessionSetsBlock = ExtractCreateTableBlock(baselineSource, "official_exam_session_sets");
        var structuresBlock = ExtractCreateTableBlock(baselineSource, "exam_structures");
        var slotsBlock = ExtractCreateTableBlock(baselineSource, "exam_structure_slots");
        var auditDetailsBlock = ExtractCreateTableBlock(baselineSource, "lecturer_audit_details");

        // exam_sets
        examSetsBlock.Should().Contain("assignment_id = table.Column<Guid>");
        examSetsBlock.Should().Contain("created_by = table.Column<Guid>");
        examSetsBlock.Should().Contain("approved_at = table.Column<DateTime>");
        examSetsBlock.Should().Contain("approved_by = table.Column<Guid>");
        examSetsBlock.Should().Contain("submitted_at = table.Column<DateTime>");
        examSetsBlock.Should().Contain("status = table.Column<string>");
        examSetsBlock.Should().Contain("review_notes = table.Column<string>");
        examSetsBlock.Should().Contain("is_sample_set = table.Column<bool>");

        // official_exam_session_sets (v3 handover junction)
        sessionSetsBlock.Should().Contain("session_id = table.Column<Guid>");
        sessionSetsBlock.Should().Contain("exam_set_id = table.Column<Guid>");
        sessionSetsBlock.Should().Contain("handed_over_at = table.Column<DateTime>");
        sessionSetsBlock.Should().Contain("handed_over_by = table.Column<Guid>");
        sessionSetsBlock.Should().Contain("revoked_at = table.Column<DateTime>");

        // exam_structures & 3NF exam_structure_slots
        structuresBlock.Should().Contain("structure_kind = table.Column<string>");
        structuresBlock.Should().Contain("version = table.Column<int>");
        structuresBlock.Should().Contain("parent_structure_id = table.Column<Guid>");
        structuresBlock.Should().Contain("required_set_count = table.Column<int>");
        slotsBlock.Should().Contain("section_id = table.Column<Guid>");
        slotsBlock.Should().Contain("question_type_id = table.Column<Guid>");
        slotsBlock.Should().Contain("max_points = table.Column<decimal>");

        // lecturer_audit_details
        auditDetailsBlock.Should().Contain("submission_id = table.Column<Guid>");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Bảng classes có đầy đủ join_password_hash, join_code và không còn join_password_plain")]
    public void InitialCleanBaseline_Should_Contain_CrucialColumns_For_Classes()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var classesBlock = ExtractCreateTableBlock(baselineSource, "classes");

        baselineSource.Should().NotContain("join_password_plain");
        classesBlock.Should().Contain("join_password_hash = table.Column<string>");
        classesBlock.Should().Contain("join_code = table.Column<string>");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Bảng practice_answers, in_class_exam_submissions, appeal_requests và ai_evaluations đồng bộ AZ-B07/AZ-B10")]
    public void InitialCleanBaseline_Should_Contain_ProcessingStartedAt_AppealVarchar40_And_AiEvalPartialUniqueIndexes()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var practiceAnswersBlock = ExtractCreateTableBlock(baselineSource, "practice_answers");
        var inClassSubmissionsBlock = ExtractCreateTableBlock(baselineSource, "in_class_exam_submissions");
        var appealBlock = ExtractCreateTableBlock(baselineSource, "appeal_requests");

        practiceAnswersBlock.Should().Contain("processing_started_at = table.Column<DateTime>");
        inClassSubmissionsBlock.Should().Contain("processing_started_at = table.Column<DateTime>");
        appealBlock.Should().Contain("status = table.Column<string>(type: \"character varying(40)\", maxLength: 40, nullable: false, defaultValue: \"SUBMITTED_TO_EXAM_OFFICE\")");
        appealBlock.Should().Contain("decision_notes = table.Column<string>(type: \"text\", nullable: true)");
        appealBlock.Should().Contain("assigned_to = table.Column<Guid>(type: \"uuid\", nullable: true)");

        baselineSource.Should().Contain("name: \"uq_ai_evaluations_practice_answer\"");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_mock_exam_answer\"");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_in_class_submission\"");
        baselineSource.Should().Contain("name: \"uq_ai_evaluations_exam_submission\"");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Ràng buộc ck_ai_evaluations_type bao gồm giá trị 'in_class' cho MF-05")]
    public void InitialCleanBaseline_Should_Contain_CheckConstraint_AiEvaluationsType_With_InClass()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var block = ExtractCreateTableBlock(baselineSource, "ai_evaluations");

        block.Should().Contain("ck_ai_evaluations_type");
        block.Should().Contain("answer_type IN ('practice', 'mock_exam', 'exam', 'in_class')");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Ràng buộc ck_ai_evaluations_xor xử lý đúng XOR cho 'in_class' và in_class_submission_id")]
    public void InitialCleanBaseline_Should_Contain_CheckConstraint_AiEvaluationsXor_With_InClass()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var block = ExtractCreateTableBlock(baselineSource, "ai_evaluations");

        block.Should().Contain("ck_ai_evaluations_xor");
        block.Should().Contain("in_class_submission_id IS NOT NULL");
        block.Should().Contain("answer_type = 'in_class'");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Ràng buộc ck_users_role chứa đầy đủ 6 roles RBAC")]
    public void InitialCleanBaseline_Should_Contain_CheckConstraint_UsersRole_With_AllSixRoles()
    {
        var baselineSource = LoadBaselineMigrationSource();
        var usersBlock = ExtractCreateTableBlock(baselineSource, "users");

        var expectedRoles = new[] { "admin", "department_head", "examination_officer", "lecturer", "proctor", "student" };
        usersBlock.Should().Contain("ck_users_role");

        foreach (var role in expectedRoles)
        {
            usersBlock.Should().Contain($"'{role}'", because: $"Role '{role}' bắt buộc phải nằm trong check constraint ck_users_role");
        }
    }

    [Fact(DisplayName = "PostgresSchemaReconciler: PreMigrationSql được bọc an toàn trong DO $reconcile_pre$ và subtransaction pg_trgm")]
    public void GetPreMigrationSql_Should_BeIdempotent_And_ProtectTrgmWithSubtransaction()
    {
        var sql = PostgresSchemaReconciler.GetPreMigrationSql();

        sql.Should().StartWith("DO $reconcile_pre$");
        sql.Should().Contain("CREATE EXTENSION IF NOT EXISTS pgcrypto;");
        sql.Should().Contain("BEGIN");
        sql.Should().Contain("CREATE EXTENSION IF NOT EXISTS pg_trgm;");
        sql.Should().Contain("EXCEPTION WHEN OTHERS THEN NULL;");

        var dollarTags = Regex.Matches(sql, @"\$reconcile_pre\$");
        dollarTags.Should().HaveCount(2, "Khối DO $reconcile_pre$ chỉ được có đúng 1 thẻ mở và 1 thẻ đóng");
    }

    [Fact(DisplayName = "PostgresSchemaReconciler: PostMigrationSql tạo functional & trigram index idempotent với to_regclass và nối backfill ON CONFLICT DO NOTHING")]
    public void GetPostMigrationSql_Should_BeIdempotent_WithToRegclassGuards_AndBackfill()
    {
        var sql = PostgresSchemaReconciler.GetPostMigrationSql();

        sql.Should().StartWith("DO $reconcile_post$");
        sql.Should().Contain("IF to_regclass('public.users') IS NOT NULL THEN");
        sql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email_lower");
        sql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username_lower");
        sql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_student_code_lower");
        sql.Should().Contain("IF to_regclass('public.course_question_types') IS NOT NULL THEN");
        sql.Should().Contain("CREATE UNIQUE INDEX IF NOT EXISTS uq_course_question_types_course_name_ci");
        sql.Should().Contain("IF to_regclass('public.exam_questions') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN");
        sql.Should().Contain("CREATE INDEX IF NOT EXISTS ix_exam_questions_content_trgm");
        sql.Should().Contain("CREATE INDEX IF NOT EXISTS ix_exam_questions_title_trgm");
        sql.Should().Contain("ON CONFLICT DO NOTHING;");
    }

    [Fact(DisplayName = "PostgresSchemaReconciler: GetPostMigrationSql phải có đúng 2 thẻ $reconcile_post$ và không lặp END")]
    public void GetPostMigrationSql_Should_HaveMatchingDollarQuotes_AndNoDuplicateEndTags()
    {
        var sql = PostgresSchemaReconciler.GetPostMigrationSql();
        var dollarTags = Regex.Matches(sql, @"\$reconcile_post\$");
        dollarTags.Should().HaveCount(2, "Khối DO $reconcile_post$ chỉ được có đúng 1 thẻ mở và 1 thẻ đóng");

        var duplicateEndMatch = Regex.Match(sql, @"END\s+\$reconcile_post\$;\s+END\s+\$reconcile_post\$;");
        duplicateEndMatch.Success.Should().BeFalse("Không được xuất hiện duplicate 'END $reconcile_post$;'");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Phủ đầy đủ MF-04 v3 Blueprint, CourseQuestionTypes, OfficialExamSessionSets và TicketSectionStates")]
    public void InitialCleanBaseline_Should_Cover_Mf04V3_BlueprintAndSectionStateInvariants()
    {
        var baselineSource = LoadBaselineMigrationSource();

        // Tables
        baselineSource.Should().Contain("name: \"course_question_types\"");
        baselineSource.Should().Contain("name: \"exam_structure_sections\"");
        baselineSource.Should().Contain("name: \"exam_structure_slots\"");
        baselineSource.Should().Contain("name: \"official_exam_session_sets\"");
        baselineSource.Should().Contain("name: \"ticket_section_states\"");

        // CHECK constraints verified by PostgresSchemaReconciler.VerifyOfficialExamSchemaInvariantsAsync
        baselineSource.Should().Contain("ck_exam_struct_kind");
        baselineSource.Should().Contain("ck_exam_struct_version_chain");
        baselineSource.Should().Contain("ck_exam_structure_slots_points");
        baselineSource.Should().Contain("ck_exam_structure_slots_buffer");
        baselineSource.Should().Contain("ck_exam_structure_slots_followup");
        baselineSource.Should().Contain("ck_session_sets_revoke_audit");
        baselineSource.Should().Contain("ck_ticket_section_states_machine");
        baselineSource.Should().Contain("ck_exam_sets_status");

        // Unique / Covering indexes verified by VerifyOfficialExamSchemaInvariantsAsync
        baselineSource.Should().Contain("uq_course_question_types_course_name_ci");
        baselineSource.Should().Contain("uq_exam_structures_active_official_course");
        baselineSource.Should().Contain("uq_exam_structures_official_course_version");
        baselineSource.Should().Contain("uq_exam_structures_parent_linear");
        baselineSource.Should().Contain("uq_exam_set_questions_cover");
        baselineSource.Should().Contain("uq_session_sets_semester_exam_set_active");
        baselineSource.Should().Contain("uq_tickets_candidate");
        baselineSource.Should().Contain("uq_tickets_shift_session_set");
        baselineSource.Should().Contain("uq_ticket_section_states_active_cover");
        baselineSource.Should().Contain("uq_exam_sets_active_course_set_code");
        baselineSource.Should().Contain("uq_exam_sets_active_sample_structure");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Phủ đầy đủ M1 + M2 + M3 MF-04 (official_exam_candidates, FE/RE, BYOD device binding, Follow-up 3NF, PAdES certificate, curation)")]
    public void InitialCleanBaseline_Should_Contain_OfficialExamWave2_M1M2M3_SchemaInvariants()
    {
        var baselineSource = LoadBaselineMigrationSource();

        // M1: official_exam_candidates & official_exam_sessions.exam_attempt_type
        var sessionsBlock = ExtractCreateTableBlock(baselineSource, "official_exam_sessions");
        var shiftsBlock = ExtractCreateTableBlock(baselineSource, "real_exam_session_shifts");
        var ticketsBlock = ExtractCreateTableBlock(baselineSource, "student_exam_tickets");
        var antiCheatBlock = ExtractCreateTableBlock(baselineSource, "exam_anti_cheat_logs");
        var submissionsBlock = ExtractCreateTableBlock(baselineSource, "exam_question_submissions");
        var practiceQuestionsBlock = ExtractCreateTableBlock(baselineSource, "practice_questions");
        var examQuestionsBlock = ExtractCreateTableBlock(baselineSource, "exam_questions");

        baselineSource.Should().Contain("name: \"official_exam_candidates\"");
        baselineSource.Should().Contain("name: \"uq_official_exam_candidates_session_student\"");
        sessionsBlock.Should().Contain("exam_attempt_type = table.Column<string>(type: \"character varying(10)\", maxLength: 10, nullable: false, defaultValue: \"FE\")");
        sessionsBlock.Should().Contain("ck_official_sessions_attempt_type");
        baselineSource.Should().Contain("name: \"uq_official_exam_sessions_semester_course_attempt\"");
        shiftsBlock.Should().Contain("ck_shifts_distinct_proctor_examiner");

        // M2: PAdES certificate columns on real_exam_session_shifts
        shiftsBlock.Should().Contain("certificate_hash = table.Column<string>(type: \"character varying(64)\"");
        shiftsBlock.Should().Contain("certificate_thumbprint = table.Column<string>(type: \"character varying(64)\"");
        shiftsBlock.Should().Contain("certificate_signed_at = table.Column<DateTime>");
        shiftsBlock.Should().Contain("ck_shifts_certificate_hash_len");
        baselineSource.Should().Contain("name: \"ix_real_exam_shifts_certificate_hash\"");

        // M2: BYOD device binding on student_exam_tickets
        ticketsBlock.Should().Contain("device_id = table.Column<string>(type: \"character varying(128)\"");
        ticketsBlock.Should().Contain("device_session_token_hash = table.Column<string>(type: \"character varying(128)\"");
        ticketsBlock.Should().Contain("device_unlock_count = table.Column<int>(type: \"integer\", nullable: false, defaultValue: 0)");
        ticketsBlock.Should().Contain("ck_tickets_device_binding_consistency");
        ticketsBlock.Should().Contain("ck_tickets_device_unlock_count");
        baselineSource.Should().Contain("name: \"uq_tickets_shift_device\"");

        // M2: Offline anti-cheat client_event_id
        antiCheatBlock.Should().Contain("client_event_id = table.Column<string>(type: \"character varying(128)\"");
        baselineSource.Should().Contain("name: \"uq_exam_anti_cheat_logs_ticket_client_event\"");

        // M2: Follow-up 3NF & edit cap on exam_question_submissions
        submissionsBlock.Should().Contain("is_follow_up = table.Column<bool>(type: \"boolean\", nullable: false, defaultValue: false)");
        submissionsBlock.Should().Contain("follow_up_index = table.Column<int>(type: \"integer\", nullable: false, defaultValue: 0)");
        submissionsBlock.Should().Contain("initial_voice_transcript = table.Column<string>");
        submissionsBlock.Should().Contain("transcript_edit_ratio = table.Column<decimal>(type: \"numeric(5,4)\"");
        submissionsBlock.Should().Contain("audio_object_key = table.Column<string>(type: \"character varying(512)\"");
        submissionsBlock.Should().Contain("generated_follow_up_prompt = table.Column<string>");
        submissionsBlock.Should().Contain("ck_exam_question_submissions_follow_up_consistency");
        submissionsBlock.Should().Contain("ck_exam_question_submissions_transcript_edit_ratio");
        baselineSource.Should().Contain("name: \"uq_exam_submissions_ticket_question_turn\"");
        baselineSource.Should().Contain("name: \"uq_exam_submissions_ticket_parent\"");

        // practice_questions: approved_at & is_deleted
        practiceQuestionsBlock.Should().Contain("is_deleted = table.Column<bool>(type: \"boolean\", nullable: false, defaultValue: false)");
        practiceQuestionsBlock.Should().Contain("approved_at = table.Column<DateTime>(type: \"timestamp with time zone\", nullable: true)");

        // M3: MF-03 ExamQuestion bank curation & pg_trgm GIN indexes + exam_sets ESR index
        baselineSource.Should().Contain("CREATE EXTENSION IF NOT EXISTS pg_trgm");
        examQuestionsBlock.Should().Contain("bank_curation_status = table.Column<string>(type: \"character varying(30)\", maxLength: 30, nullable: false, defaultValue: \"BANK_READY\")");
        examQuestionsBlock.Should().Contain("curated_by = table.Column<Guid>(type: \"uuid\", nullable: true)");
        examQuestionsBlock.Should().Contain("curated_at = table.Column<DateTime>(type: \"timestamp with time zone\", nullable: true)");
        examQuestionsBlock.Should().Contain("ck_exam_questions_bank_curation_status");
        examQuestionsBlock.Should().Contain("FK_exam_questions_users_curated_by");
        baselineSource.Should().Contain("name: \"ix_exam_questions_course_curation_pool\"");
        baselineSource.Should().Contain("ix_exam_questions_content_trgm");
        baselineSource.Should().Contain("ix_exam_questions_title_trgm");
        baselineSource.Should().Contain("name: \"ix_exam_sets_structure_status_active\"");
    }

    [Fact(DisplayName = "MF-04 v4.1 Migration: Thuần additive 50 -> 52 bảng 3NF, 3 Composite FK mới, PG 16 NULLS NOT DISTINCT, fillfactor=80 và 0 audio_url")]
    public void Mf04V4Migration_Should_BePurelyAdditive_AndEnforceAllV4Invariants()
    {
        var v4Source = LoadMigrationSource(Mf04V4MigrationId);
        var upEnd = v4Source.IndexOf("protected override void Down(", StringComparison.Ordinal);
        upEnd.Should().BeGreaterThan(0);
        var upBody = v4Source[..upEnd];

        // 0 destructive DropTable / DropColumn in Up()
        upBody.Should().NotContain("migrationBuilder.DropTable(");
        upBody.Should().NotContain("migrationBuilder.DropColumn(");

        // No public audio_url column on exam_questions
        v4Source.Should().NotContain("audio_url");

        // 2 new tables
        upBody.Should().Contain("name: \"exam_question_items\"");
        upBody.Should().Contain("name: \"ticket_slot_states\"");

        // 3 new composite FKs (#10, #11, #12)
        upBody.Should().Contain("name: \"fk_exam_submissions_question_item_question\"");
        upBody.Should().Contain("name: \"fk_exam_structure_slots_context_source_structure\"");
        upBody.Should().Contain("name: \"fk_ticket_slot_states_section_state_ticket\"");

        // PG 16 NULLS NOT DISTINCT + Covering Index + Fast Index
        upBody.Should().Contain("name: \"uq_exam_submissions_ticket_question_item_followup\"");
        upBody.Should().Contain(".Annotation(\"Npgsql:NullsDistinct\", false)");
        upBody.Should().Contain("name: \"uq_ticket_slot_states_active_cover\"");
        upBody.Should().Contain("name: \"ix_exam_question_items_question\"");

        // 2-branch State-Machine CHECK & fillfactor=80
        upBody.Should().Contain("ck_ticket_slot_states_machine");
        upBody.Should().Contain(".Annotation(\"Npgsql:StorageParameter:fillfactor\", 80)");
        upBody.Should().Contain("ck_submissions_grading_status");
        upBody.Should().Contain("'draft'");
    }
}
