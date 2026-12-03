using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

#pragma warning disable CA1814 // Prefer jagged arrays over multidimensional

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class InitialCleanBaseline : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(
                """
                CREATE EXTENSION IF NOT EXISTS pgcrypto;
                DO $$
                BEGIN
                    CREATE EXTENSION IF NOT EXISTS pg_trgm;
                EXCEPTION WHEN OTHERS THEN NULL;
                END
                $$;
                """);

            migrationBuilder.CreateTable(
                name: "semesters",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    code = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    start_date = table.Column<DateOnly>(type: "date", nullable: false),
                    end_date = table.Column<DateOnly>(type: "date", nullable: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_semesters", x => x.id);
                    table.CheckConstraint("ck_semesters_dates", "end_date > start_date");
                });

            migrationBuilder.CreateTable(
                name: "system_configs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    key = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    value = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_system_configs", x => x.id);
                });

            migrationBuilder.CreateTable(
                name: "users",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    email = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    full_name = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false),
                    student_code = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    username = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    role = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "student"),
                    password_hash = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    must_change_password = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    auth_version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_users", x => x.id);
                    table.CheckConstraint("ck_users_role", "role IN ('admin', 'department_head', 'examination_officer', 'lecturer', 'proctor', 'student')");
                });

            migrationBuilder.CreateTable(
                name: "academic_programs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    code = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    department_head_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_academic_programs", x => x.id);
                    table.ForeignKey(
                        name: "FK_academic_programs_users_department_head_user_id",
                        column: x => x.department_head_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "audit_logs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    action = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    entity_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    entity_id = table.Column<Guid>(type: "uuid", nullable: true),
                    old_values = table.Column<string>(type: "jsonb", nullable: true),
                    new_values = table.Column<string>(type: "jsonb", nullable: true),
                    ip_address = table.Column<string>(type: "character varying(45)", maxLength: 45, nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_audit_logs", x => x.id);
                    table.ForeignKey(
                        name: "FK_audit_logs_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "dead_letter_queues",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    task_type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    correlation_id = table.Column<Guid>(type: "uuid", nullable: true),
                    payload_json = table.Column<string>(type: "jsonb", nullable: false),
                    error_message = table.Column<string>(type: "text", nullable: false),
                    retry_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "pending"),
                    flow_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "OFFICIAL_EXAM"),
                    managed_by_role = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "examination_officer"),
                    resolved_by_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    resolution_notes = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    next_retry_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    last_attempt_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    resolved_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_dead_letter_queues", x => x.id);
                    table.CheckConstraint("ck_dlq_flow_type", "flow_type IN ('PRACTICE', 'MOCK_EXAM', 'OFFICIAL_EXAM', 'IN_CLASS_EXAM')");
                    table.CheckConstraint("ck_dlq_managed_role", "managed_by_role IN ('admin', 'examination_officer', 'lecturer')");
                    table.CheckConstraint("ck_dlq_status", "status IN ('pending', 'resolved', 'abandoned')");
                    table.ForeignKey(
                        name: "FK_dead_letter_queues_users_resolved_by_user_id",
                        column: x => x.resolved_by_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "notifications",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    message = table.Column<string>(type: "text", nullable: false),
                    type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    is_read = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    read_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    related_entity_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: true),
                    related_entity_id = table.Column<Guid>(type: "uuid", nullable: true),
                    metadata_json = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_notifications", x => x.id);
                    table.ForeignKey(
                        name: "FK_notifications_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "refresh_tokens",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    token_hash = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    expires_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    revoked_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    replaced_by_token_hash = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_refresh_tokens", x => x.id);
                    table.ForeignKey(
                        name: "FK_refresh_tokens_users_user_id",
                        column: x => x.user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "courses",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    code = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    credits = table.Column<int>(type: "integer", nullable: false, defaultValue: 3),
                    academic_program_id = table.Column<Guid>(type: "uuid", nullable: true),
                    semester_id = table.Column<Guid>(type: "uuid", nullable: false),
                    has_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    transcript_buffer_seconds = table.Column<int>(type: "integer", nullable: false, defaultValue: 60),
                    max_follow_up_questions = table.Column<int>(type: "integer", nullable: false, defaultValue: 2),
                    max_mock_exams_per_day = table.Column<int>(type: "integer", nullable: false, defaultValue: 3),
                    mock_exam_duration_minutes = table.Column<int>(type: "integer", nullable: false, defaultValue: 30),
                    mock_exam_total_questions = table.Column<int>(type: "integer", nullable: false, defaultValue: 5),
                    mock_exam_difficulty_distribution = table.Column<string>(type: "text", nullable: true),
                    mock_exam_bloom_distribution = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{\"Remember\": 1, \"Understand\": 2, \"Apply\": 2}'::jsonb"),
                    exam_input_mode = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "VoiceWithTranscriptEdit"),
                    department_head_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_courses", x => x.id);
                    table.CheckConstraint("ck_courses_credits", "credits >= 1 AND credits <= 10");
                    table.CheckConstraint("ck_courses_input_mode", "exam_input_mode IN ('VoiceOnly', 'VoiceWithTranscriptEdit')");
                    table.CheckConstraint("ck_courses_max_follow_up", "max_follow_up_questions >= 1 AND max_follow_up_questions <= 5");
                    table.CheckConstraint("ck_courses_mock_duration", "mock_exam_duration_minutes > 0");
                    table.CheckConstraint("ck_courses_mock_questions", "mock_exam_total_questions > 0");
                    table.CheckConstraint("ck_courses_mock_quota", "max_mock_exams_per_day >= 1");
                    table.CheckConstraint("ck_courses_transcript_buffer", "transcript_buffer_seconds >= 10 AND transcript_buffer_seconds <= 300");
                    table.ForeignKey(
                        name: "FK_courses_academic_programs_academic_program_id",
                        column: x => x.academic_program_id,
                        principalTable: "academic_programs",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_courses_semesters_semester_id",
                        column: x => x.semester_id,
                        principalTable: "semesters",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_courses_users_department_head_user_id",
                        column: x => x.department_head_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "course_clos",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    clo_code = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    description = table.Column<string>(type: "text", nullable: false),
                    bloom_level = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "Understand"),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_course_clos", x => x.id);
                    table.UniqueConstraint("uq_course_clos_id_course", x => new { x.id, x.course_id });
                    table.CheckConstraint("ck_course_clos_bloom", "bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                    table.ForeignKey(
                        name: "fk_course_clos_course",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "course_offerings",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    semester_id = table.Column<Guid>(type: "uuid", nullable: false),
                    is_enabled = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_course_offerings", x => x.id);
                    table.ForeignKey(
                        name: "FK_course_offerings_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_course_offerings_semesters_semester_id",
                        column: x => x.semester_id,
                        principalTable: "semesters",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "course_question_types",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    code = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: true),
                    name = table.Column<string>(type: "character varying(120)", maxLength: 120, nullable: false),
                    description = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true),
                    display_order = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_course_question_types", x => x.id);
                    table.UniqueConstraint("uq_course_question_types_id_course", x => new { x.id, x.course_id });
                    table.CheckConstraint("ck_course_question_types_display_order", "display_order >= 1");
                    table.CheckConstraint("ck_course_question_types_name_nonempty", "length(btrim(name)) > 0");
                    table.ForeignKey(
                        name: "FK_course_question_types_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_course_question_types_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "exam_structures",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    structure_kind = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "MOCK"),
                    version = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    parent_structure_id = table.Column<Guid>(type: "uuid", nullable: true),
                    easy_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    medium_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    hard_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    total_questions = table.Column<int>(type: "integer", nullable: false, defaultValue: 5),
                    duration_minutes = table.Column<int>(type: "integer", nullable: false, defaultValue: 30),
                    bloom_distribution = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'{}'::jsonb"),
                    required_set_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_structures", x => x.id);
                    table.UniqueConstraint("uq_exam_structures_id_course", x => new { x.id, x.course_id });
                    table.CheckConstraint("ck_exam_struct_duration", "duration_minutes > 0");
                    table.CheckConstraint("ck_exam_struct_kind", "structure_kind IN ('MOCK', 'OFFICIAL')");
                    table.CheckConstraint("ck_exam_struct_parent_not_self", "parent_structure_id IS NULL OR parent_structure_id <> id");
                    table.CheckConstraint("ck_exam_struct_questions", "total_questions > 0");
                    table.CheckConstraint("ck_exam_struct_required_sets", "required_set_count >= 1");
                    table.CheckConstraint("ck_exam_struct_version", "version >= 1");
                    table.CheckConstraint("ck_exam_struct_version_chain", "(version = 1 AND parent_structure_id IS NULL) OR (version > 1 AND parent_structure_id IS NOT NULL)");
                    table.ForeignKey(
                        name: "FK_exam_structures_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_exam_structures_exam_structures_parent_structure_id",
                        column: x => x.parent_structure_id,
                        principalTable: "exam_structures",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_structures_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "mock_exam_quotas",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    quota_date = table.Column<DateOnly>(type: "date", nullable: false),
                    used_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_mock_exam_quotas", x => x.id);
                    table.CheckConstraint("ck_mock_exam_quotas_count", "used_count >= 0");
                    table.ForeignKey(
                        name: "FK_mock_exam_quotas_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_mock_exam_quotas_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "mock_exam_sessions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    has_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    expires_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    paused_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    submitted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "in_progress"),
                    total_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_mock_exam_sessions", x => x.id);
                    table.CheckConstraint("ck_mock_sessions_status", "status IN ('in_progress', 'submitted', 'graded', 'abandoned')");
                    table.ForeignKey(
                        name: "FK_mock_exam_sessions_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_mock_exam_sessions_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "practice_sessions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    practice_mode = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "per_question"),
                    started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    completed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "in_progress"),
                    total_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    last_activity_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    selected_difficulties = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    selected_question_ids = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_practice_sessions", x => x.id);
                    table.CheckConstraint("ck_practice_sessions_mode", "practice_mode IN ('per_question', 'full_session')");
                    table.CheckConstraint("ck_practice_sessions_score", "total_score IS NULL OR (total_score >= 0 AND total_score <= 10.00)");
                    table.CheckConstraint("ck_practice_sessions_status", "status IN ('in_progress', 'completed', 'abandoned', 'timed_out')");
                    table.ForeignKey(
                        name: "FK_practice_sessions_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_practice_sessions_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "question_review_requests",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    CourseId = table.Column<Guid>(type: "uuid", nullable: false),
                    SubmittedBy = table.Column<Guid>(type: "uuid", nullable: false),
                    SubmittedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    Notes = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    Version = table.Column<long>(type: "bigint", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_question_review_requests", x => x.Id);
                    table.ForeignKey(
                        name: "FK_question_review_requests_courses_CourseId",
                        column: x => x.CourseId,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_question_review_requests_users_SubmittedBy",
                        column: x => x.SubmittedBy,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "rubrics",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    total_max_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false, defaultValue: 10.00m),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_rubrics", x => x.id);
                    table.CheckConstraint("ck_rubrics_total_score", "total_max_score = 10.00");
                    table.ForeignKey(
                        name: "FK_rubrics_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "classes",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    code = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    name = table.Column<string>(type: "character varying(150)", maxLength: 150, nullable: false, defaultValue: ""),
                    join_code = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    join_password_hash = table.Column<string>(type: "character varying(256)", maxLength: 256, nullable: true),
                    join_password_protected = table.Column<string>(type: "character varying(1024)", maxLength: 1024, nullable: true),
                    is_join_enabled = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    allow_self_enrollment = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    semester_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_offering_id = table.Column<Guid>(type: "uuid", nullable: true),
                    lecturer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    max_students = table.Column<int>(type: "integer", nullable: false, defaultValue: 35),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_classes", x => x.id);
                    table.CheckConstraint("ck_classes_max_students", "max_students > 0");
                    table.ForeignKey(
                        name: "FK_classes_course_offerings_course_offering_id",
                        column: x => x.course_offering_id,
                        principalTable: "course_offerings",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_classes_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_classes_semesters_semester_id",
                        column: x => x.semester_id,
                        principalTable: "semesters",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_classes_users_lecturer_id",
                        column: x => x.lecturer_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "course_lecturers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_offering_id = table.Column<Guid>(type: "uuid", nullable: true),
                    lecturer_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    assigned_by_user_id = table.Column<Guid>(type: "uuid", nullable: false),
                    semester_id = table.Column<Guid>(type: "uuid", nullable: true),
                    assigned_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_course_lecturers", x => x.id);
                    table.ForeignKey(
                        name: "FK_course_lecturers_course_offerings_course_offering_id",
                        column: x => x.course_offering_id,
                        principalTable: "course_offerings",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_course_lecturers_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_course_lecturers_semesters_semester_id",
                        column: x => x.semester_id,
                        principalTable: "semesters",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_course_lecturers_users_assigned_by_user_id",
                        column: x => x.assigned_by_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_course_lecturers_users_lecturer_user_id",
                        column: x => x.lecturer_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_structure_sections",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    structure_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    title = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    duration_minutes = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_structure_sections", x => x.id);
                    table.UniqueConstraint("uq_exam_structure_sections_id_structure", x => new { x.id, x.structure_id });
                    table.CheckConstraint("ck_exam_structure_sections_duration", "duration_minutes >= 1 AND duration_minutes <= 180");
                    table.CheckConstraint("ck_exam_structure_sections_order", "order_index >= 1");
                    table.ForeignKey(
                        name: "FK_exam_structure_sections_exam_structures_structure_id",
                        column: x => x.structure_id,
                        principalTable: "exam_structures",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "official_exam_sessions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    semester_id = table.Column<Guid>(type: "uuid", nullable: false),
                    exam_structure_id = table.Column<Guid>(type: "uuid", nullable: true),
                    title = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    exam_attempt_type = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false, defaultValue: "FE"),
                    exam_date = table.Column<DateOnly>(type: "date", nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "scheduled"),
                    required_set_count = table.Column<int>(type: "integer", nullable: true),
                    reuse_percent = table.Column<int>(type: "integer", nullable: false, defaultValue: 30),
                    preparation_deadline = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    preparation_notes = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    preparation_requested_by = table.Column<Guid>(type: "uuid", nullable: true),
                    preparation_requested_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    handed_over_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    handed_over_by = table.Column<Guid>(type: "uuid", nullable: true),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_official_exam_sessions", x => x.id);
                    table.UniqueConstraint("uq_official_exam_sessions_id_semester_course", x => new { x.id, x.semester_id, x.course_id });
                    table.CheckConstraint("ck_official_sessions_attempt_type", "exam_attempt_type IN ('FE', 'RE')");
                    table.CheckConstraint("ck_official_sessions_required_sets", "required_set_count IS NULL OR required_set_count > 0");
                    table.CheckConstraint("ck_official_sessions_reuse", "reuse_percent BETWEEN 10 AND 50");
                    table.CheckConstraint("ck_official_sessions_status", "status IN ('scheduled', 'in_progress', 'grading', 'auditing', 'concluded', 'cancelled')");
                    table.ForeignKey(
                        name: "FK_official_exam_sessions_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_official_exam_sessions_exam_structures_exam_structure_id",
                        column: x => x.exam_structure_id,
                        principalTable: "exam_structures",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_official_exam_sessions_semesters_semester_id",
                        column: x => x.semester_id,
                        principalTable: "semesters",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_official_exam_sessions_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_official_exam_sessions_users_handed_over_by",
                        column: x => x.handed_over_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_official_exam_sessions_users_preparation_requested_by",
                        column: x => x.preparation_requested_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "question_review_request_items",
                columns: table => new
                {
                    Id = table.Column<Guid>(type: "uuid", nullable: false),
                    RequestId = table.Column<Guid>(type: "uuid", nullable: false),
                    QuestionId = table.Column<Guid>(type: "uuid", nullable: false),
                    UsageScope = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    SnapshotJson = table.Column<string>(type: "text", nullable: true),
                    Decision = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false),
                    ReviewNotes = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    ReviewedBy = table.Column<Guid>(type: "uuid", nullable: true),
                    ReviewedAt = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_question_review_request_items", x => x.Id);
                    table.ForeignKey(
                        name: "FK_question_review_request_items_question_review_requests_Requ~",
                        column: x => x.RequestId,
                        principalTable: "question_review_requests",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_questions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    is_paper_copy = table.Column<bool>(type: "boolean", nullable: false),
                    origin_question_id = table.Column<Guid>(type: "uuid", nullable: true),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    clo_id = table.Column<Guid>(type: "uuid", nullable: true),
                    question_type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    structure_id = table.Column<Guid>(type: "uuid", nullable: true),
                    rubric_id = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    content = table.Column<string>(type: "text", nullable: false),
                    sample_answer = table.Column<string>(type: "text", nullable: true),
                    key_points = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    difficulty = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "medium"),
                    bloom_level = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "Understand"),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    approved_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    source = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false, defaultValue: "manual"),
                    approval_status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "DRAFT"),
                    submitted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    review_notes = table.Column<string>(type: "text", nullable: true),
                    image_url = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    image_description = table.Column<string>(type: "text", nullable: true),
                    bank_curation_status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "BANK_READY"),
                    curated_by = table.Column<Guid>(type: "uuid", nullable: true),
                    curated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    is_deleted = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_questions", x => x.id);
                    table.CheckConstraint("ck_exam_questions_approval_status", "approval_status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'APPROVED', 'NEEDS_REVISION', 'REJECTED')");
                    table.CheckConstraint("ck_exam_questions_bank_curation_status", "bank_curation_status IN ('BANK_READY', 'PENDING_CURATION', 'CURATED_INTO_BANK', 'EXCLUDED_FROM_BANK')");
                    table.CheckConstraint("ck_exam_questions_bloom", "bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                    table.CheckConstraint("ck_exam_questions_diff", "difficulty IN ('easy', 'medium', 'hard')");
                    table.ForeignKey(
                        name: "FK_exam_questions_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_exam_questions_exam_questions_origin_question_id",
                        column: x => x.origin_question_id,
                        principalTable: "exam_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_questions_exam_structures_structure_id",
                        column: x => x.structure_id,
                        principalTable: "exam_structures",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_exam_questions_rubrics_rubric_id",
                        column: x => x.rubric_id,
                        principalTable: "rubrics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_questions_users_approved_by",
                        column: x => x.approved_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_exam_questions_users_curated_by",
                        column: x => x.curated_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_exam_questions_users_submitted_by",
                        column: x => x.submitted_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_exam_questions_clo_course",
                        columns: x => new { x.clo_id, x.course_id },
                        principalTable: "course_clos",
                        principalColumns: new[] { "id", "course_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_exam_questions_question_type_course",
                        columns: x => new { x.question_type_id, x.course_id },
                        principalTable: "course_question_types",
                        principalColumns: new[] { "id", "course_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "practice_questions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    clo_id = table.Column<Guid>(type: "uuid", nullable: true),
                    rubric_id = table.Column<Guid>(type: "uuid", nullable: false),
                    title = table.Column<string>(type: "character varying(300)", maxLength: 300, nullable: false),
                    content = table.Column<string>(type: "text", nullable: false),
                    sample_answer = table.Column<string>(type: "text", nullable: true),
                    key_points = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    difficulty = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "medium"),
                    bloom_level = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "Understand"),
                    has_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    follow_up_prompt = table.Column<string>(type: "text", nullable: true),
                    image_url = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true),
                    image_description = table.Column<string>(type: "text", nullable: true),
                    approval_status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "APPROVED"),
                    source = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false, defaultValue: "manual"),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    approved_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    submitted_by = table.Column<Guid>(type: "uuid", nullable: true),
                    review_notes = table.Column<string>(type: "text", nullable: true),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    is_deleted = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_practice_questions", x => x.id);
                    table.CheckConstraint("ck_practice_questions_approval_status", "approval_status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'APPROVED', 'NEEDS_REVISION', 'REJECTED')");
                    table.CheckConstraint("ck_practice_questions_bloom", "bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                    table.CheckConstraint("ck_practice_questions_diff", "difficulty IN ('easy', 'medium', 'hard')");
                    table.ForeignKey(
                        name: "FK_practice_questions_course_clos_clo_id",
                        column: x => x.clo_id,
                        principalTable: "course_clos",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_practice_questions_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_practice_questions_rubrics_rubric_id",
                        column: x => x.rubric_id,
                        principalTable: "rubrics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_practice_questions_users_approved_by",
                        column: x => x.approved_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_practice_questions_users_submitted_by",
                        column: x => x.submitted_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "rubric_criteria",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    rubric_id = table.Column<Guid>(type: "uuid", nullable: false),
                    criterion_name = table.Column<string>(type: "character varying(200)", maxLength: 200, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    max_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    weight = table.Column<decimal>(type: "numeric(3,2)", precision: 3, scale: 2, nullable: false),
                    bloom_level = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_rubric_criteria", x => x.id);
                    table.CheckConstraint("ck_rubric_criteria_score", "max_score > 0 AND max_score <= 10.00");
                    table.CheckConstraint("ck_rubric_criteria_weight", "weight > 0 AND weight <= 1.00");
                    table.ForeignKey(
                        name: "FK_rubric_criteria_rubrics_rubric_id",
                        column: x => x.rubric_id,
                        principalTable: "rubrics",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "class_enrollments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    enrolled_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "enrolled"),
                    joined_via_code = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    join_method = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "assigned")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_class_enrollments", x => x.id);
                    table.CheckConstraint("ck_class_enrollment_status", "status IN ('enrolled', 'dropped', 'completed')");
                    table.ForeignKey(
                        name: "FK_class_enrollments_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_class_enrollments_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "in_class_exam_shifts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    class_id = table.Column<Guid>(type: "uuid", nullable: false),
                    lecturer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    shift_name = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    description = table.Column<string>(type: "text", nullable: true),
                    question_pool_mode = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "ALL_COURSE_BANK"),
                    selected_question_ids = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    selected_difficulties = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[\"easy\",\"medium\",\"hard\"]'::jsonb"),
                    selected_clo_ids = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    total_questions_per_student = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    has_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    max_follow_up_questions = table.Column<int>(type: "integer", nullable: false, defaultValue: 2),
                    is_auto_publish_grades = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true),
                    start_time = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    end_time = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    exam_duration_minutes = table.Column<int>(type: "integer", nullable: true),
                    totp_secret_key = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "SCHEDULED"),
                    is_locked = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    finalized_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_in_class_exam_shifts", x => x.id);
                    table.CheckConstraint("ck_in_class_exam_shifts_exam_duration", "exam_duration_minutes IS NULL OR (exam_duration_minutes >= 1 AND exam_duration_minutes <= 60)");
                    table.CheckConstraint("ck_in_class_exam_shifts_max_followup", "max_follow_up_questions >= 0 AND max_follow_up_questions <= 5");
                    table.CheckConstraint("ck_in_class_exam_shifts_pool_mode", "question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL')");
                    table.CheckConstraint("ck_in_class_exam_shifts_status", "status IN ('SCHEDULED', 'IN_PROGRESS', 'FINALIZED', 'CLOSED')");
                    table.CheckConstraint("ck_in_class_exam_shifts_time", "end_time >= start_time");
                    table.CheckConstraint("ck_in_class_exam_shifts_total_questions", "total_questions_per_student >= 1 AND total_questions_per_student <= 10");
                    table.ForeignKey(
                        name: "FK_in_class_exam_shifts_classes_class_id",
                        column: x => x.class_id,
                        principalTable: "classes",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_in_class_exam_shifts_users_lecturer_id",
                        column: x => x.lecturer_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "exam_structure_slots",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    section_id = table.Column<Guid>(type: "uuid", nullable: false),
                    structure_id = table.Column<Guid>(type: "uuid", nullable: false),
                    slot_order_in_section = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    global_order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    question_type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    clo_id = table.Column<Guid>(type: "uuid", nullable: true),
                    difficulty = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "medium"),
                    bloom_level = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: true),
                    max_points = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    input_mode = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "VoiceWithTranscriptEdit"),
                    transcript_buffer_seconds = table.Column<int>(type: "integer", nullable: true),
                    has_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    max_follow_up_questions = table.Column<int>(type: "integer", nullable: false, defaultValue: 0)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_structure_slots", x => x.id);
                    table.CheckConstraint("ck_exam_structure_slots_bloom", "bloom_level IS NULL OR bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                    table.CheckConstraint("ck_exam_structure_slots_buffer", "(input_mode = 'VoiceOnly' AND transcript_buffer_seconds IS NULL) OR (input_mode = 'VoiceWithTranscriptEdit' AND transcript_buffer_seconds BETWEEN 10 AND 300)");
                    table.CheckConstraint("ck_exam_structure_slots_diff", "difficulty IN ('easy', 'medium', 'hard')");
                    table.CheckConstraint("ck_exam_structure_slots_followup", "(has_follow_up = false AND max_follow_up_questions = 0) OR (has_follow_up = true AND max_follow_up_questions BETWEEN 1 AND 5)");
                    table.CheckConstraint("ck_exam_structure_slots_input_mode", "input_mode IN ('VoiceOnly', 'VoiceWithTranscriptEdit')");
                    table.CheckConstraint("ck_exam_structure_slots_order", "slot_order_in_section >= 1 AND global_order_index >= 1");
                    table.CheckConstraint("ck_exam_structure_slots_points", "max_points > 0 AND max_points <= 10.00");
                    table.ForeignKey(
                        name: "FK_exam_structure_slots_course_clos_clo_id",
                        column: x => x.clo_id,
                        principalTable: "course_clos",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_structure_slots_course_question_types_question_type_id",
                        column: x => x.question_type_id,
                        principalTable: "course_question_types",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_structure_slots_exam_structures_structure_id",
                        column: x => x.structure_id,
                        principalTable: "exam_structures",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_exam_structure_slots_section_structure",
                        columns: x => new { x.section_id, x.structure_id },
                        principalTable: "exam_structure_sections",
                        principalColumns: new[] { "id", "structure_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "exam_authoring_assignments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: true),
                    structure_id = table.Column<Guid>(type: "uuid", nullable: false),
                    lecturer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    assigned_by = table.Column<Guid>(type: "uuid", nullable: false),
                    set_count = table.Column<int>(type: "integer", nullable: false),
                    deadline = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    notes = table.Column<string>(type: "character varying(2000)", maxLength: 2000, nullable: true),
                    assigned_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_authoring_assignments", x => x.id);
                    table.UniqueConstraint("uq_exam_authoring_assignments_id_structure", x => new { x.id, x.structure_id });
                    table.CheckConstraint("ck_exam_assignment_count", "set_count > 0");
                    table.ForeignKey(
                        name: "FK_exam_authoring_assignments_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_authoring_assignments_official_exam_sessions_session_id",
                        column: x => x.session_id,
                        principalTable: "official_exam_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_authoring_assignments_users_assigned_by",
                        column: x => x.assigned_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_authoring_assignments_users_lecturer_id",
                        column: x => x.lecturer_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_exam_authoring_assignments_structure_course",
                        columns: x => new { x.structure_id, x.course_id },
                        principalTable: "exam_structures",
                        principalColumns: new[] { "id", "course_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "official_exam_candidates",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    imported_by = table.Column<Guid>(type: "uuid", nullable: true),
                    imported_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_official_exam_candidates", x => x.id);
                    table.UniqueConstraint("uq_official_exam_candidates_id_student", x => new { x.id, x.student_id });
                    table.ForeignKey(
                        name: "FK_official_exam_candidates_official_exam_sessions_session_id",
                        column: x => x.session_id,
                        principalTable: "official_exam_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_official_exam_candidates_users_imported_by",
                        column: x => x.imported_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_official_exam_candidates_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "real_exam_session_shifts",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    shift_name = table.Column<string>(type: "character varying(100)", maxLength: 100, nullable: false),
                    room_lab = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    max_seats = table.Column<int>(type: "integer", nullable: false, defaultValue: 24),
                    start_time = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    end_time = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    proctor_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "scheduled"),
                    is_exam_published = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    published_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    examiner_user_id = table.Column<Guid>(type: "uuid", nullable: true),
                    certificate_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    certificate_thumbprint = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    certificate_signed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_real_exam_session_shifts", x => x.id);
                    table.CheckConstraint("ck_shifts_certificate_hash_len", "certificate_hash IS NULL OR length(certificate_hash) = 64");
                    table.CheckConstraint("ck_shifts_distinct_proctor_examiner", "proctor_user_id IS NULL OR examiner_user_id IS NULL OR proctor_user_id <> examiner_user_id");
                    table.CheckConstraint("ck_shifts_max_seats", "max_seats >= 1 AND max_seats <= 40");
                    table.CheckConstraint("ck_shifts_status", "status IN ('scheduled', 'in_progress', 'completed', 'cancelled')");
                    table.CheckConstraint("ck_shifts_time", "end_time > start_time");
                    table.ForeignKey(
                        name: "FK_real_exam_session_shifts_official_exam_sessions_session_id",
                        column: x => x.session_id,
                        principalTable: "official_exam_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_real_exam_session_shifts_users_examiner_user_id",
                        column: x => x.examiner_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_real_exam_session_shifts_users_proctor_user_id",
                        column: x => x.proctor_user_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                });

            migrationBuilder.CreateTable(
                name: "mock_exam_answers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    answer_text = table.Column<string>(type: "text", nullable: true),
                    initial_voice_transcript = table.Column<string>(type: "text", nullable: true),
                    time_taken_seconds = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "answered"),
                    answered_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    is_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    parent_answer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    prompt_text = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_mock_exam_answers", x => x.id);
                    table.CheckConstraint("ck_mock_answers_status", "status IN ('pending', 'answered', 'graded', 'failed')");
                    table.ForeignKey(
                        name: "FK_mock_exam_answers_mock_exam_answers_parent_answer_id",
                        column: x => x.parent_answer_id,
                        principalTable: "mock_exam_answers",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_mock_exam_answers_mock_exam_sessions_session_id",
                        column: x => x.session_id,
                        principalTable: "mock_exam_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_mock_exam_answers_practice_questions_question_id",
                        column: x => x.question_id,
                        principalTable: "practice_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "practice_answers",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    answer_text = table.Column<string>(type: "text", nullable: false),
                    is_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    parent_answer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    prompt_text = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "pending"),
                    processing_started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    submitted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_practice_answers", x => x.id);
                    table.CheckConstraint("ck_practice_answers_follow_up_parent", "(is_follow_up = false AND parent_answer_id IS NULL) OR (is_follow_up = true AND parent_answer_id IS NOT NULL)");
                    table.CheckConstraint("ck_practice_answers_status", "status IN ('pending', 'grading', 'graded', 'failed')");
                    table.ForeignKey(
                        name: "FK_practice_answers_practice_answers_parent_answer_id",
                        column: x => x.parent_answer_id,
                        principalTable: "practice_answers",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_practice_answers_practice_questions_question_id",
                        column: x => x.question_id,
                        principalTable: "practice_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_practice_answers_practice_sessions_session_id",
                        column: x => x.session_id,
                        principalTable: "practice_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_practice_answers_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "in_class_exam_submissions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    is_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    parent_submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    follow_up_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    follow_up_prompt = table.Column<string>(type: "text", nullable: true),
                    transcript = table.Column<string>(type: "text", nullable: false),
                    ai_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    ai_confidence_score = table.Column<decimal>(type: "numeric(3,2)", precision: 3, scale: 2, nullable: true),
                    cot_trace = table.Column<string>(type: "text", nullable: true),
                    ai_feedback = table.Column<string>(type: "text", nullable: true),
                    final_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    lecturer_notes = table.Column<string>(type: "text", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "SUBMITTED"),
                    processing_started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    submitted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    graded_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_in_class_exam_submissions", x => x.id);
                    table.CheckConstraint("ck_in_class_exam_submissions_followup_index", "follow_up_index >= 0 AND follow_up_index <= 5");
                    table.CheckConstraint("ck_in_class_exam_submissions_status", "status IN ('SUBMITTED', 'AI_GRADED', 'AUDITED')");
                    table.ForeignKey(
                        name: "FK_in_class_exam_submissions_in_class_exam_shifts_shift_id",
                        column: x => x.shift_id,
                        principalTable: "in_class_exam_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_in_class_exam_submissions_in_class_exam_submissions_parent_~",
                        column: x => x.parent_submission_id,
                        principalTable: "in_class_exam_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_in_class_exam_submissions_practice_questions_question_id",
                        column: x => x.question_id,
                        principalTable: "practice_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_in_class_exam_submissions_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "in_class_shift_participants",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    assigned_question_id = table.Column<Guid>(type: "uuid", nullable: true),
                    assigned_question_ids = table.Column<string>(type: "jsonb", nullable: false, defaultValueSql: "'[]'::jsonb"),
                    total_ai_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    total_final_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    joined_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    finished_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "JOINED")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_in_class_shift_participants", x => x.id);
                    table.CheckConstraint("ck_in_class_shift_participants_status", "status IN ('JOINED', 'IN_PROGRESS', 'SUBMITTED', 'GRADED', 'FINALIZED', 'ABSENT')");
                    table.ForeignKey(
                        name: "FK_in_class_shift_participants_in_class_exam_shifts_shift_id",
                        column: x => x.shift_id,
                        principalTable: "in_class_exam_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_in_class_shift_participants_practice_questions_assigned_que~",
                        column: x => x.assigned_question_id,
                        principalTable: "practice_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_in_class_shift_participants_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "in_class_shift_passwords",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    plain_code = table.Column<string>(type: "character varying(10)", maxLength: 10, nullable: false),
                    password_hash = table.Column<string>(type: "character varying(255)", maxLength: 255, nullable: false),
                    valid_from = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    valid_to = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    grace_until = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_in_class_shift_passwords", x => x.id);
                    table.ForeignKey(
                        name: "FK_in_class_shift_passwords_in_class_exam_shifts_shift_id",
                        column: x => x.shift_id,
                        principalTable: "in_class_exam_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_sets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    assignment_id = table.Column<Guid>(type: "uuid", nullable: true),
                    structure_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    created_by = table.Column<Guid>(type: "uuid", nullable: true),
                    set_code = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    status = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "DRAFT"),
                    approved_by = table.Column<Guid>(type: "uuid", nullable: true),
                    review_notes = table.Column<string>(type: "text", nullable: true),
                    submitted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    approved_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    generated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    is_sample_set = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    is_active = table.Column<bool>(type: "boolean", nullable: false, defaultValue: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_sets", x => x.id);
                    table.UniqueConstraint("uq_exam_sets_id_structure_course", x => new { x.id, x.structure_id, x.course_id });
                    table.CheckConstraint("ck_exam_sets_status", "status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'OFFICIAL', 'REJECTED', 'NEEDS_REVISION')");
                    table.ForeignKey(
                        name: "FK_exam_sets_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_exam_sets_users_approved_by",
                        column: x => x.approved_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_exam_sets_users_created_by",
                        column: x => x.created_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "fk_exam_sets_assignment_structure",
                        columns: x => new { x.assignment_id, x.structure_id },
                        principalTable: "exam_authoring_assignments",
                        principalColumns: new[] { "id", "structure_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_exam_sets_structure_course",
                        columns: x => new { x.structure_id, x.course_id },
                        principalTable: "exam_structures",
                        principalColumns: new[] { "id", "course_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "exam_set_questions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    exam_set_id = table.Column<Guid>(type: "uuid", nullable: false),
                    structure_slot_id = table.Column<Guid>(type: "uuid", nullable: true),
                    source_question_id = table.Column<Guid>(type: "uuid", nullable: true),
                    is_bank_question = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    exam_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_set_questions", x => x.id);
                    table.ForeignKey(
                        name: "FK_exam_set_questions_exam_questions_exam_question_id",
                        column: x => x.exam_question_id,
                        principalTable: "exam_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_set_questions_exam_sets_exam_set_id",
                        column: x => x.exam_set_id,
                        principalTable: "exam_sets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_exam_set_questions_exam_structure_slots_structure_slot_id",
                        column: x => x.structure_slot_id,
                        principalTable: "exam_structure_slots",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "official_exam_session_sets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    semester_id = table.Column<Guid>(type: "uuid", nullable: false),
                    course_id = table.Column<Guid>(type: "uuid", nullable: false),
                    exam_set_id = table.Column<Guid>(type: "uuid", nullable: false),
                    structure_id = table.Column<Guid>(type: "uuid", nullable: false),
                    source_type = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: false, defaultValue: "FROM_BANK"),
                    handed_over_by = table.Column<Guid>(type: "uuid", nullable: false),
                    handed_over_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    revoked_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    revoked_by = table.Column<Guid>(type: "uuid", nullable: true),
                    revoke_reason = table.Column<string>(type: "character varying(1000)", maxLength: 1000, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_official_exam_session_sets", x => x.id);
                    table.CheckConstraint("ck_session_sets_revoke_audit", "revoked_at IS NULL OR (revoked_at >= handed_over_at AND revoked_by IS NOT NULL AND revoke_reason IS NOT NULL AND length(btrim(revoke_reason)) > 0)");
                    table.CheckConstraint("ck_session_sets_source_type", "source_type IN ('FROM_BANK', 'NEW_AUTHORED')");
                    table.ForeignKey(
                        name: "FK_official_exam_session_sets_courses_course_id",
                        column: x => x.course_id,
                        principalTable: "courses",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_official_exam_session_sets_exam_structures_structure_id",
                        column: x => x.structure_id,
                        principalTable: "exam_structures",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_official_exam_session_sets_semesters_semester_id",
                        column: x => x.semester_id,
                        principalTable: "semesters",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_official_exam_session_sets_users_handed_over_by",
                        column: x => x.handed_over_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_official_exam_session_sets_users_revoked_by",
                        column: x => x.revoked_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_session_sets_exam_set_structure_course",
                        columns: x => new { x.exam_set_id, x.structure_id, x.course_id },
                        principalTable: "exam_sets",
                        principalColumns: new[] { "id", "structure_id", "course_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_session_sets_session_semester_course",
                        columns: x => new { x.session_id, x.semester_id, x.course_id },
                        principalTable: "official_exam_sessions",
                        principalColumns: new[] { "id", "semester_id", "course_id" },
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "student_exam_tickets",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    candidate_id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_set_id = table.Column<Guid>(type: "uuid", nullable: true),
                    seat_number = table.Column<int>(type: "integer", nullable: false),
                    ip_address = table.Column<string>(type: "character varying(45)", maxLength: 45, nullable: true),
                    device_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    device_locked_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    device_session_token_hash = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    device_unlock_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    last_device_unlocked_by = table.Column<Guid>(type: "uuid", nullable: true),
                    last_device_unlocked_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    exam_started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    exam_deadline_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    audio_object_key = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    audio_r2_url = table.Column<string>(type: "character varying(1024)", maxLength: 1024, nullable: true),
                    audio_hash_sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    audio_verified_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "SCHEDULED"),
                    student_acknowledgement_status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "PENDING"),
                    is_locked = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    checked_in_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    submitted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    grades_published_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_student_exam_tickets", x => x.id);
                    table.CheckConstraint("ck_tickets_ack_status", "student_acknowledgement_status IN ('PENDING', 'ACKNOWLEDGED', 'APPEALED')");
                    table.CheckConstraint("ck_tickets_device_binding_consistency", "(device_id IS NULL AND device_session_token_hash IS NULL) OR (device_id IS NOT NULL)");
                    table.CheckConstraint("ck_tickets_device_unlock_count", "device_unlock_count >= 0");
                    table.CheckConstraint("ck_tickets_seat", "seat_number >= 1 AND seat_number <= 40");
                    table.CheckConstraint("ck_tickets_status", "status IN ('SCHEDULED', 'IN_PROGRESS', 'SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED', 'LOCKED')");
                    table.ForeignKey(
                        name: "FK_student_exam_tickets_real_exam_session_shifts_shift_id",
                        column: x => x.shift_id,
                        principalTable: "real_exam_session_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_student_exam_tickets_users_last_device_unlocked_by",
                        column: x => x.last_device_unlocked_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_student_exam_tickets_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_tickets_candidate_student",
                        columns: x => new { x.candidate_id, x.student_id },
                        principalTable: "official_exam_candidates",
                        principalColumns: new[] { "id", "student_id" },
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_tickets_session_set",
                        column: x => x.session_set_id,
                        principalTable: "official_exam_session_sets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "exam_anti_cheat_logs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    event_type = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: false),
                    severity = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "medium"),
                    details = table.Column<string>(type: "text", nullable: true),
                    client_event_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: true),
                    violation_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    occurred_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_anti_cheat_logs", x => x.id);
                    table.CheckConstraint("ck_anti_cheat_severity", "severity IN ('low', 'medium', 'high', 'critical')");
                    table.ForeignKey(
                        name: "fk_anti_cheat_logs_shift",
                        column: x => x.shift_id,
                        principalTable: "real_exam_session_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_anti_cheat_logs_student",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_anti_cheat_logs_ticket",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "exam_question_submissions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    exam_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    is_follow_up = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    parent_submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    follow_up_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    follow_up_prompt = table.Column<string>(type: "text", nullable: true),
                    generated_follow_up_prompt = table.Column<string>(type: "text", nullable: true),
                    initial_voice_transcript = table.Column<string>(type: "text", nullable: true),
                    transcript_edit_ratio = table.Column<decimal>(type: "numeric(5,4)", precision: 5, scale: 4, nullable: true),
                    audio_object_key = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: true),
                    audio_verified_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    audio_r2_url = table.Column<string>(type: "text", nullable: true),
                    audio_hash_sha256 = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: true),
                    transcript_whisper = table.Column<string>(type: "text", nullable: true),
                    timestamps_whisper = table.Column<string>(type: "jsonb", nullable: true),
                    time_spent_seconds = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    ai_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    final_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    grading_status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "pending"),
                    is_suspicious = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    suspicious_reason = table.Column<string>(type: "text", nullable: true),
                    grading_started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    submitted_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_question_submissions", x => x.id);
                    table.CheckConstraint("ck_exam_question_submissions_follow_up_consistency", "(is_follow_up = false AND parent_submission_id IS NULL AND follow_up_index = 0 AND follow_up_prompt IS NULL) OR (is_follow_up = true AND parent_submission_id IS NOT NULL AND follow_up_index >= 1 AND follow_up_index <= 5 AND follow_up_prompt IS NOT NULL AND btrim(follow_up_prompt) <> '')");
                    table.CheckConstraint("ck_exam_question_submissions_follow_up_index", "follow_up_index >= 0 AND follow_up_index <= 5");
                    table.CheckConstraint("ck_exam_question_submissions_transcript_edit_ratio", "transcript_edit_ratio IS NULL OR (transcript_edit_ratio >= 0 AND transcript_edit_ratio <= 1)");
                    table.CheckConstraint("ck_submissions_grading_status", "grading_status IN ('pending', 'transcribing', 'transcribed', 'ai_graded', 'audited', 'failed')");
                    table.ForeignKey(
                        name: "FK_exam_question_submissions_exam_questions_exam_question_id",
                        column: x => x.exam_question_id,
                        principalTable: "exam_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_exam_question_submissions_parent_submission_id",
                        column: x => x.parent_submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_exam_question_submissions_student_exam_tickets_ticket_id",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "lecturer_audits",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    lecturer_id = table.Column<Guid>(type: "uuid", nullable: false),
                    original_ai_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    audited_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    override_reason = table.Column<string>(type: "text", nullable: false),
                    is_locked = table.Column<bool>(type: "boolean", nullable: false, defaultValue: false),
                    audited_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_lecturer_audits", x => x.id);
                    table.CheckConstraint("ck_lecturer_audits_scores", "original_ai_score >= 0 AND audited_score >= 0");
                    table.ForeignKey(
                        name: "FK_lecturer_audits_student_exam_tickets_ticket_id",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_lecturer_audits_users_lecturer_id",
                        column: x => x.lecturer_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ticket_section_states",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    section_id = table.Column<Guid>(type: "uuid", nullable: false),
                    section_order_index = table.Column<int>(type: "integer", nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "NOT_STARTED"),
                    allocated_seconds = table.Column<int>(type: "integer", nullable: false),
                    carry_over_seconds = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    deadline_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    completed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    completion_reason = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    unused_seconds_carried_out = table.Column<int>(type: "integer", nullable: false, defaultValue: 0)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ticket_section_states", x => x.id);
                    table.CheckConstraint("ck_ticket_section_states_machine", "(status = 'NOT_STARTED' AND started_at IS NULL AND deadline_utc IS NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR (status = 'IN_PROGRESS' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR (status = 'COMPLETED' AND completion_reason = 'MANUAL_NEXT' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NOT NULL AND unused_seconds_carried_out >= 0) OR (status = 'COMPLETED' AND completion_reason IN ('EXAM_SUBMITTED', 'TICKET_LOCKED') AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND unused_seconds_carried_out = 0) OR (status = 'TIMED_OUT' AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND completion_reason = 'SECTION_TIMEOUT' AND unused_seconds_carried_out = 0)");
                    table.CheckConstraint("ck_ticket_section_states_reason", "completion_reason IS NULL OR completion_reason IN ('MANUAL_NEXT', 'SECTION_TIMEOUT', 'EXAM_SUBMITTED', 'TICKET_LOCKED')");
                    table.CheckConstraint("ck_ticket_section_states_seconds", "allocated_seconds > 0 AND carry_over_seconds >= 0 AND unused_seconds_carried_out >= 0");
                    table.CheckConstraint("ck_ticket_section_states_status", "status IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'TIMED_OUT')");
                    table.ForeignKey(
                        name: "FK_ticket_section_states_exam_structure_sections_section_id",
                        column: x => x.section_id,
                        principalTable: "exam_structure_sections",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ticket_section_states_student_exam_tickets_ticket_id",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "ai_evaluations",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    answer_type = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: true),
                    practice_answer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    exam_submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    mock_exam_answer_id = table.Column<Guid>(type: "uuid", nullable: true),
                    in_class_submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    total_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    feedback = table.Column<string>(type: "text", nullable: true),
                    confidence_score = table.Column<decimal>(type: "numeric(3,2)", precision: 3, scale: 2, nullable: true),
                    cot_trace = table.Column<string>(type: "text", nullable: true),
                    follow_up_prompt = table.Column<string>(type: "text", nullable: true),
                    evaluated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_evaluations", x => x.id);
                    table.CheckConstraint("ck_ai_evaluations_score", "total_score >= 0 AND total_score <= 10.00");
                    table.CheckConstraint("ck_ai_evaluations_type", "answer_type IN ('practice', 'mock_exam', 'exam', 'in_class')");
                    table.CheckConstraint("ck_ai_evaluations_xor", "(answer_type = 'practice' AND practice_answer_id IS NOT NULL AND mock_exam_answer_id IS NULL AND exam_submission_id IS NULL AND in_class_submission_id IS NULL) OR (answer_type = 'mock_exam' AND mock_exam_answer_id IS NOT NULL AND practice_answer_id IS NULL AND exam_submission_id IS NULL AND in_class_submission_id IS NULL) OR (answer_type = 'exam' AND exam_submission_id IS NOT NULL AND practice_answer_id IS NULL AND mock_exam_answer_id IS NULL AND in_class_submission_id IS NULL) OR (answer_type = 'in_class' AND in_class_submission_id IS NOT NULL AND practice_answer_id IS NULL AND mock_exam_answer_id IS NULL AND exam_submission_id IS NULL)");
                    table.ForeignKey(
                        name: "FK_ai_evaluations_exam_question_submissions_exam_submission_id",
                        column: x => x.exam_submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_evaluations_in_class_exam_submissions_in_class_submissio~",
                        column: x => x.in_class_submission_id,
                        principalTable: "in_class_exam_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_evaluations_mock_exam_answers_mock_exam_answer_id",
                        column: x => x.mock_exam_answer_id,
                        principalTable: "mock_exam_answers",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_evaluations_practice_answers_practice_answer_id",
                        column: x => x.practice_answer_id,
                        principalTable: "practice_answers",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_evaluations_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "appeal_requests",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    student_id = table.Column<Guid>(type: "uuid", nullable: false),
                    session_id = table.Column<Guid>(type: "uuid", nullable: false),
                    submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    reason = table.Column<string>(type: "text", nullable: false),
                    status = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false, defaultValue: "SUBMITTED_TO_EXAM_OFFICE"),
                    assigned_to = table.Column<Guid>(type: "uuid", nullable: true),
                    reviewed_by = table.Column<Guid>(type: "uuid", nullable: true),
                    decision = table.Column<string>(type: "character varying(50)", maxLength: 50, nullable: true),
                    original_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    proposed_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: true),
                    review_notes = table.Column<string>(type: "text", nullable: true),
                    decision_notes = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    resolved_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_appeal_requests", x => x.id);
                    table.CheckConstraint("ck_appeal_requests_scores", "(original_score IS NULL OR (original_score >= 0 AND original_score <= 10.00)) AND (proposed_score IS NULL OR (proposed_score >= 0 AND proposed_score <= 10.00))");
                    table.CheckConstraint("ck_appeal_requests_status", "status IN ('SUBMITTED_TO_EXAM_OFFICE', 'ASSIGNED_TO_LECTURER', 'REGRADED_BY_LECTURER', 'APPROVED', 'REJECTED', 'CANCELLED')");
                    table.ForeignKey(
                        name: "FK_appeal_requests_exam_question_submissions_submission_id",
                        column: x => x.submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_appeal_requests_official_exam_sessions_session_id",
                        column: x => x.session_id,
                        principalTable: "official_exam_sessions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_appeal_requests_student_exam_tickets_ticket_id",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_appeal_requests_users_assigned_to",
                        column: x => x.assigned_to,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_appeal_requests_users_reviewed_by",
                        column: x => x.reviewed_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_appeal_requests_users_student_id",
                        column: x => x.student_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "grading_jobs",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    submission_id = table.Column<Guid>(type: "uuid", nullable: false),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "pending"),
                    attempt_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    next_attempt_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    locked_until = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    last_error = table.Column<string>(type: "text", nullable: true),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    completed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_grading_jobs", x => x.id);
                    table.CheckConstraint("ck_grading_jobs_attempt_count", "attempt_count >= 0");
                    table.CheckConstraint("ck_grading_jobs_status", "status IN ('pending', 'processing', 'completed', 'failed')");
                    table.ForeignKey(
                        name: "FK_grading_jobs_exam_question_submissions_submission_id",
                        column: x => x.submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "lecturer_audit_details",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    audit_id = table.Column<Guid>(type: "uuid", nullable: false),
                    criterion_id = table.Column<Guid>(type: "uuid", nullable: false),
                    submission_id = table.Column<Guid>(type: "uuid", nullable: true),
                    ai_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    audited_score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    lecturer_comment = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_lecturer_audit_details", x => x.id);
                    table.CheckConstraint("ck_audit_details_scores", "ai_score >= 0 AND audited_score >= 0");
                    table.ForeignKey(
                        name: "FK_lecturer_audit_details_exam_question_submissions_submission~",
                        column: x => x.submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.SetNull);
                    table.ForeignKey(
                        name: "FK_lecturer_audit_details_lecturer_audits_audit_id",
                        column: x => x.audit_id,
                        principalTable: "lecturer_audits",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_lecturer_audit_details_rubric_criteria_criterion_id",
                        column: x => x.criterion_id,
                        principalTable: "rubric_criteria",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ai_evaluation_details",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    evaluation_id = table.Column<Guid>(type: "uuid", nullable: false),
                    criterion_id = table.Column<Guid>(type: "uuid", nullable: false),
                    score = table.Column<decimal>(type: "numeric(4,2)", precision: 4, scale: 2, nullable: false),
                    comment = table.Column<string>(type: "text", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ai_evaluation_details", x => x.id);
                    table.CheckConstraint("ck_ai_eval_detail_score", "score >= 0");
                    table.ForeignKey(
                        name: "FK_ai_evaluation_details_ai_evaluations_evaluation_id",
                        column: x => x.evaluation_id,
                        principalTable: "ai_evaluations",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_ai_evaluation_details_rubric_criteria_criterion_id",
                        column: x => x.criterion_id,
                        principalTable: "rubric_criteria",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.InsertData(
                table: "system_configs",
                columns: new[] { "id", "description", "key", "updated_at", "value" },
                values: new object[,]
                {
                    { new Guid("00000000-0000-0000-0000-000000000027"), "Số lượng câu hỏi luyện tập tối đa trong một phiên do Admin cấu hình", "MaxPracticeQuestionsPerSession", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "10" },
                    { new Guid("00000000-0000-0000-0000-000000000028"), "Số lượng câu hỏi luyện tập tối thiểu cho chế độ Dễ đến Khó do Admin cấu hình", "MinMixedPracticeQuestions", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "3" },
                    { new Guid("00000000-0000-0000-0000-000000000029"), "Số lượng câu hỏi luyện tập tối đa cho chế độ Dễ đến Khó do Admin cấu hình", "MaxMixedPracticeQuestions", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "10" },
                    { new Guid("00000000-0000-0000-0000-000000000030"), "Thời gian đệm hiệu đính transcript mặc định (giây) do Admin cấu hình", "TranscriptBufferSeconds", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "60" },
                    { new Guid("00000000-0000-0000-0000-000000000031"), "Số lượng câu hỏi follow-up luyện tập tối đa do Admin cấu hình (1-5 câu)", "MaxPracticeFollowUpQuestions", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "2" },
                    { new Guid("00000000-0000-0000-0000-000000000032"), "Thời gian timeout không tương tác của phiên luyện tập (phút)", "SessionInactivityTimeoutMinutes", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "5" }
                });

            migrationBuilder.CreateIndex(
                name: "ix_academic_programs_code",
                table: "academic_programs",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_academic_programs_department_head",
                table: "academic_programs",
                column: "department_head_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_ai_eval_details_criterion",
                table: "ai_evaluation_details",
                column: "criterion_id");

            migrationBuilder.CreateIndex(
                name: "ix_ai_eval_details_evaluation",
                table: "ai_evaluation_details",
                column: "evaluation_id");

            migrationBuilder.CreateIndex(
                name: "ix_ai_evaluations_student",
                table: "ai_evaluations",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "uq_ai_evaluations_exam_submission",
                table: "ai_evaluations",
                column: "exam_submission_id",
                unique: true,
                filter: "exam_submission_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_ai_evaluations_in_class_submission",
                table: "ai_evaluations",
                column: "in_class_submission_id",
                unique: true,
                filter: "in_class_submission_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_ai_evaluations_mock_exam_answer",
                table: "ai_evaluations",
                column: "mock_exam_answer_id",
                unique: true,
                filter: "mock_exam_answer_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_ai_evaluations_practice_answer",
                table: "ai_evaluations",
                column: "practice_answer_id",
                unique: true,
                filter: "practice_answer_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_appeal_requests_assigned",
                table: "appeal_requests",
                columns: new[] { "assigned_to", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_appeal_requests_reviewed_by",
                table: "appeal_requests",
                column: "reviewed_by");

            migrationBuilder.CreateIndex(
                name: "ix_appeal_requests_session",
                table: "appeal_requests",
                column: "session_id");

            migrationBuilder.CreateIndex(
                name: "ix_appeal_requests_status",
                table: "appeal_requests",
                columns: new[] { "status", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_appeal_requests_student",
                table: "appeal_requests",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "IX_appeal_requests_submission_id",
                table: "appeal_requests",
                column: "submission_id");

            migrationBuilder.CreateIndex(
                name: "ix_appeal_requests_ticket",
                table: "appeal_requests",
                column: "ticket_id");

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_created",
                table: "audit_logs",
                column: "created_at");

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_entity",
                table: "audit_logs",
                columns: new[] { "entity_name", "entity_id" });

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_user",
                table: "audit_logs",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_audit_logs_user_action_entity",
                table: "audit_logs",
                columns: new[] { "user_id", "action", "entity_id" });

            migrationBuilder.CreateIndex(
                name: "ix_class_enrollments_student",
                table: "class_enrollments",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "uq_class_enrollments",
                table: "class_enrollments",
                columns: new[] { "class_id", "student_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_classes_active_semester_course_created",
                table: "classes",
                columns: new[] { "is_active", "semester_id", "course_id", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_classes_code",
                table: "classes",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_classes_course",
                table: "classes",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_classes_course_offering",
                table: "classes",
                column: "course_offering_id");

            migrationBuilder.CreateIndex(
                name: "ix_classes_join_code",
                table: "classes",
                column: "join_code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_classes_lecturer",
                table: "classes",
                column: "lecturer_id");

            migrationBuilder.CreateIndex(
                name: "ix_classes_semester",
                table: "classes",
                column: "semester_id");

            migrationBuilder.CreateIndex(
                name: "ix_course_clos_course_id",
                table: "course_clos",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "uq_course_clos_course_code",
                table: "course_clos",
                columns: new[] { "course_id", "clo_code" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_course_lecturers_assigned_by_user_id",
                table: "course_lecturers",
                column: "assigned_by_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_course_lecturers_course",
                table: "course_lecturers",
                columns: new[] { "course_id", "is_active" });

            migrationBuilder.CreateIndex(
                name: "ix_course_lecturers_lecturer",
                table: "course_lecturers",
                columns: new[] { "lecturer_user_id", "is_active" });

            migrationBuilder.CreateIndex(
                name: "IX_course_lecturers_semester_id",
                table: "course_lecturers",
                column: "semester_id");

            migrationBuilder.CreateIndex(
                name: "uq_course_lecturers",
                table: "course_lecturers",
                columns: new[] { "course_id", "lecturer_user_id", "semester_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_course_offering_lecturers",
                table: "course_lecturers",
                columns: new[] { "course_offering_id", "lecturer_user_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_course_offerings_semester",
                table: "course_offerings",
                column: "semester_id");

            migrationBuilder.CreateIndex(
                name: "uq_course_offerings_course_semester",
                table: "course_offerings",
                columns: new[] { "course_id", "semester_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_course_question_types_course_display",
                table: "course_question_types",
                columns: new[] { "course_id", "is_active", "display_order" });

            migrationBuilder.CreateIndex(
                name: "ix_course_question_types_created_by",
                table: "course_question_types",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_courses_academic_program",
                table: "courses",
                column: "academic_program_id");

            migrationBuilder.CreateIndex(
                name: "ix_courses_code",
                table: "courses",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_courses_department_head",
                table: "courses",
                column: "department_head_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_courses_semester",
                table: "courses",
                column: "semester_id");

            migrationBuilder.CreateIndex(
                name: "ix_dead_letter_queues_correlation",
                table: "dead_letter_queues",
                columns: new[] { "task_type", "correlation_id", "status" });

            migrationBuilder.CreateIndex(
                name: "IX_dead_letter_queues_resolved_by_user_id",
                table: "dead_letter_queues",
                column: "resolved_by_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_dead_letter_queues_retry",
                table: "dead_letter_queues",
                columns: new[] { "status", "next_retry_at" });

            migrationBuilder.CreateIndex(
                name: "ix_dead_letter_queues_status",
                table: "dead_letter_queues",
                columns: new[] { "status", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_dlq_flow_status",
                table: "dead_letter_queues",
                columns: new[] { "flow_type", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_dlq_managed_role",
                table: "dead_letter_queues",
                columns: new[] { "managed_by_role", "status" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_anti_cheat_logs_occurred",
                table: "exam_anti_cheat_logs",
                column: "occurred_at");

            migrationBuilder.CreateIndex(
                name: "ix_exam_anti_cheat_logs_shift",
                table: "exam_anti_cheat_logs",
                column: "shift_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_anti_cheat_logs_shift_occurred",
                table: "exam_anti_cheat_logs",
                columns: new[] { "shift_id", "occurred_at" },
                descending: new[] { false, true });

            migrationBuilder.CreateIndex(
                name: "ix_exam_anti_cheat_logs_student",
                table: "exam_anti_cheat_logs",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_anti_cheat_logs_ticket",
                table: "exam_anti_cheat_logs",
                column: "ticket_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_anti_cheat_logs_ticket_occurred",
                table: "exam_anti_cheat_logs",
                columns: new[] { "ticket_id", "occurred_at" },
                descending: new[] { false, true });

            migrationBuilder.CreateIndex(
                name: "uq_exam_anti_cheat_logs_ticket_client_event",
                table: "exam_anti_cheat_logs",
                columns: new[] { "ticket_id", "client_event_id" },
                unique: true,
                filter: "client_event_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_exam_authoring_assignments_assigned_by",
                table: "exam_authoring_assignments",
                column: "assigned_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_authoring_assignments_course_lecturer",
                table: "exam_authoring_assignments",
                columns: new[] { "course_id", "lecturer_id" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_authoring_assignments_lecturer",
                table: "exam_authoring_assignments",
                column: "lecturer_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_authoring_assignments_session",
                table: "exam_authoring_assignments",
                column: "session_id");

            migrationBuilder.CreateIndex(
                name: "IX_exam_authoring_assignments_structure_id_course_id",
                table: "exam_authoring_assignments",
                columns: new[] { "structure_id", "course_id" });

            migrationBuilder.CreateIndex(
                name: "uq_exam_authoring_assignments_session_lecturer_structure",
                table: "exam_authoring_assignments",
                columns: new[] { "session_id", "lecturer_id", "structure_id" },
                unique: true,
                filter: "session_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_exam_question_submissions_parent",
                table: "exam_question_submissions",
                column: "parent_submission_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_question_submissions_question",
                table: "exam_question_submissions",
                column: "exam_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_question_submissions_ticket",
                table: "exam_question_submissions",
                column: "ticket_id");

            migrationBuilder.CreateIndex(
                name: "uq_exam_submissions_ticket_parent",
                table: "exam_question_submissions",
                columns: new[] { "ticket_id", "parent_submission_id" },
                unique: true,
                filter: "is_follow_up = true AND parent_submission_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_exam_submissions_ticket_question_turn",
                table: "exam_question_submissions",
                columns: new[] { "ticket_id", "exam_question_id", "follow_up_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_active_approved",
                table: "exam_questions",
                columns: new[] { "course_id", "is_active", "approval_status", "difficulty" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_approval_status",
                table: "exam_questions",
                column: "approval_status");

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_approved",
                table: "exam_questions",
                column: "approved_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_approver_status_time",
                table: "exam_questions",
                columns: new[] { "approved_by", "approval_status", "approved_at" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_clo",
                table: "exam_questions",
                column: "clo_id");

            migrationBuilder.CreateIndex(
                name: "IX_exam_questions_clo_id_course_id",
                table: "exam_questions",
                columns: new[] { "clo_id", "course_id" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_course",
                table: "exam_questions",
                columns: new[] { "course_id", "difficulty", "is_active" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_course_curation_pool",
                table: "exam_questions",
                columns: new[] { "course_id", "is_deleted", "is_active", "approval_status", "bank_curation_status" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_course_type_diff_active",
                table: "exam_questions",
                columns: new[] { "course_id", "question_type_id", "difficulty", "is_active" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_curated_by",
                table: "exam_questions",
                column: "curated_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_origin_question_id",
                table: "exam_questions",
                column: "origin_question_id",
                unique: true,
                filter: "origin_question_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "IX_exam_questions_question_type_id_course_id",
                table: "exam_questions",
                columns: new[] { "question_type_id", "course_id" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_rubric",
                table: "exam_questions",
                column: "rubric_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_structure",
                table: "exam_questions",
                column: "structure_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_questions_submitted",
                table: "exam_questions",
                column: "submitted_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_set_questions_question",
                table: "exam_set_questions",
                column: "exam_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_set_questions_set",
                table: "exam_set_questions",
                column: "exam_set_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_set_questions_slot",
                table: "exam_set_questions",
                column: "structure_slot_id");

            migrationBuilder.CreateIndex(
                name: "uq_exam_set_questions_cover",
                table: "exam_set_questions",
                columns: new[] { "exam_set_id", "exam_question_id" },
                unique: true)
                .Annotation("Npgsql:IndexInclude", new[] { "structure_slot_id", "order_index" });

            migrationBuilder.CreateIndex(
                name: "uq_exam_set_questions_order",
                table: "exam_set_questions",
                columns: new[] { "exam_set_id", "order_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_exam_set_questions_slot",
                table: "exam_set_questions",
                columns: new[] { "exam_set_id", "structure_slot_id" },
                unique: true,
                filter: "structure_slot_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_approver",
                table: "exam_sets",
                column: "approved_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_assignment",
                table: "exam_sets",
                column: "assignment_id");

            migrationBuilder.CreateIndex(
                name: "IX_exam_sets_assignment_id_structure_id",
                table: "exam_sets",
                columns: new[] { "assignment_id", "structure_id" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_course",
                table: "exam_sets",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_creator",
                table: "exam_sets",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_sample",
                table: "exam_sets",
                columns: new[] { "course_id", "is_sample_set" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_status",
                table: "exam_sets",
                column: "status");

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_structure",
                table: "exam_sets",
                column: "structure_id");

            migrationBuilder.CreateIndex(
                name: "IX_exam_sets_structure_id_course_id",
                table: "exam_sets",
                columns: new[] { "structure_id", "course_id" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_sets_structure_status_active",
                table: "exam_sets",
                columns: new[] { "structure_id", "is_active", "status", "is_sample_set" });

            migrationBuilder.CreateIndex(
                name: "uq_exam_sets_active_course_set_code",
                table: "exam_sets",
                columns: new[] { "course_id", "set_code" },
                unique: true,
                filter: "is_active = true");

            migrationBuilder.CreateIndex(
                name: "uq_exam_sets_active_sample_structure",
                table: "exam_sets",
                column: "structure_id",
                unique: true,
                filter: "is_sample_set = true AND is_active = true AND status <> 'REJECTED'");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structure_sections_order",
                table: "exam_structure_sections",
                columns: new[] { "structure_id", "order_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_structure_slots_clo",
                table: "exam_structure_slots",
                column: "clo_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_structure_slots_question_type",
                table: "exam_structure_slots",
                column: "question_type_id");

            migrationBuilder.CreateIndex(
                name: "IX_exam_structure_slots_section_id_structure_id",
                table: "exam_structure_slots",
                columns: new[] { "section_id", "structure_id" });

            migrationBuilder.CreateIndex(
                name: "uq_exam_structure_slots_global_order",
                table: "exam_structure_slots",
                columns: new[] { "structure_id", "global_order_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_exam_structure_slots_section_order",
                table: "exam_structure_slots",
                columns: new[] { "section_id", "slot_order_in_section" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_structures_course_kind_active",
                table: "exam_structures",
                columns: new[] { "course_id", "structure_kind", "is_active" });

            migrationBuilder.CreateIndex(
                name: "ix_exam_structures_created_by",
                table: "exam_structures",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_active_official_course",
                table: "exam_structures",
                column: "course_id",
                unique: true,
                filter: "structure_kind = 'OFFICIAL' AND is_active = true");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_official_course_version",
                table: "exam_structures",
                columns: new[] { "course_id", "version" },
                unique: true,
                filter: "structure_kind = 'OFFICIAL'");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_parent_linear",
                table: "exam_structures",
                column: "parent_structure_id",
                unique: true,
                filter: "parent_structure_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_grading_jobs_dispatch",
                table: "grading_jobs",
                columns: new[] { "status", "next_attempt_at", "locked_until" });

            migrationBuilder.CreateIndex(
                name: "uq_grading_jobs_submission",
                table: "grading_jobs",
                column: "submission_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_shifts_class_status_created",
                table: "in_class_exam_shifts",
                columns: new[] { "class_id", "status", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_shifts_lecturer",
                table: "in_class_exam_shifts",
                column: "lecturer_id");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_submissions_parent",
                table: "in_class_exam_submissions",
                column: "parent_submission_id");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_submissions_question",
                table: "in_class_exam_submissions",
                column: "question_id");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_submissions_shift_student",
                table: "in_class_exam_submissions",
                columns: new[] { "shift_id", "student_id", "submitted_at" });

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_submissions_student",
                table: "in_class_exam_submissions",
                columns: new[] { "student_id", "submitted_at" });

            migrationBuilder.CreateIndex(
                name: "uq_in_class_exam_submissions_shift_student",
                table: "in_class_exam_submissions",
                columns: new[] { "shift_id", "student_id", "question_id", "follow_up_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_in_class_shift_participants_assigned_question",
                table: "in_class_shift_participants",
                column: "assigned_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_shift_participants_student",
                table: "in_class_shift_participants",
                columns: new[] { "student_id", "shift_id" });

            migrationBuilder.CreateIndex(
                name: "uq_in_class_shift_participants_shift_student",
                table: "in_class_shift_participants",
                columns: new[] { "shift_id", "student_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_in_class_shift_passwords_shift_valid",
                table: "in_class_shift_passwords",
                columns: new[] { "shift_id", "valid_from", "valid_to" });

            migrationBuilder.CreateIndex(
                name: "uq_in_class_shift_passwords_shift_valid_from",
                table: "in_class_shift_passwords",
                columns: new[] { "shift_id", "valid_from" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_lecturer_audit_details_audit",
                table: "lecturer_audit_details",
                column: "audit_id");

            migrationBuilder.CreateIndex(
                name: "ix_lecturer_audit_details_criterion",
                table: "lecturer_audit_details",
                column: "criterion_id");

            migrationBuilder.CreateIndex(
                name: "ix_lecturer_audit_details_submission",
                table: "lecturer_audit_details",
                column: "submission_id");

            migrationBuilder.CreateIndex(
                name: "ix_lecturer_audits_lecturer",
                table: "lecturer_audits",
                column: "lecturer_id");

            migrationBuilder.CreateIndex(
                name: "ix_lecturer_audits_ticket",
                table: "lecturer_audits",
                column: "ticket_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_answers_parent",
                table: "mock_exam_answers",
                column: "parent_answer_id");

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_answers_question",
                table: "mock_exam_answers",
                column: "question_id");

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_answers_session",
                table: "mock_exam_answers",
                column: "session_id");

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_answers_session_order",
                table: "mock_exam_answers",
                columns: new[] { "session_id", "order_index" });

            migrationBuilder.CreateIndex(
                name: "IX_mock_exam_quotas_course_id",
                table: "mock_exam_quotas",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_quotas_lookup",
                table: "mock_exam_quotas",
                columns: new[] { "student_id", "course_id", "quota_date" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_sessions_course",
                table: "mock_exam_sessions",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_sessions_status_expires",
                table: "mock_exam_sessions",
                columns: new[] { "status", "expires_at" });

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_sessions_student",
                table: "mock_exam_sessions",
                columns: new[] { "student_id", "started_at" });

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_sessions_student_status",
                table: "mock_exam_sessions",
                columns: new[] { "student_id", "status", "started_at" });

            migrationBuilder.CreateIndex(
                name: "IX_notifications_user_id_is_read_created_at",
                table: "notifications",
                columns: new[] { "user_id", "is_read", "created_at" });

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_candidates_imported_by",
                table: "official_exam_candidates",
                column: "imported_by");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_candidates_session_imported_at",
                table: "official_exam_candidates",
                columns: new[] { "session_id", "imported_at" },
                descending: new[] { false, true });

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_candidates_student",
                table: "official_exam_candidates",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "uq_official_exam_candidates_session_student",
                table: "official_exam_candidates",
                columns: new[] { "session_id", "student_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_official_exam_session_sets_exam_set_id_structure_id_course_~",
                table: "official_exam_session_sets",
                columns: new[] { "exam_set_id", "structure_id", "course_id" });

            migrationBuilder.CreateIndex(
                name: "IX_official_exam_session_sets_session_id_semester_id_course_id",
                table: "official_exam_session_sets",
                columns: new[] { "session_id", "semester_id", "course_id" });

            migrationBuilder.CreateIndex(
                name: "ix_session_sets_course",
                table: "official_exam_session_sets",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_session_sets_exam_set",
                table: "official_exam_session_sets",
                column: "exam_set_id");

            migrationBuilder.CreateIndex(
                name: "ix_session_sets_handed_over_by",
                table: "official_exam_session_sets",
                column: "handed_over_by");

            migrationBuilder.CreateIndex(
                name: "ix_session_sets_revoked_by",
                table: "official_exam_session_sets",
                column: "revoked_by");

            migrationBuilder.CreateIndex(
                name: "ix_session_sets_session_active",
                table: "official_exam_session_sets",
                columns: new[] { "session_id", "revoked_at" });

            migrationBuilder.CreateIndex(
                name: "ix_session_sets_structure",
                table: "official_exam_session_sets",
                column: "structure_id");

            migrationBuilder.CreateIndex(
                name: "uq_session_sets_semester_exam_set_active",
                table: "official_exam_session_sets",
                columns: new[] { "semester_id", "exam_set_id" },
                unique: true,
                filter: "revoked_at IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_course",
                table: "official_exam_sessions",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_creator",
                table: "official_exam_sessions",
                column: "created_by");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_handed_over_by",
                table: "official_exam_sessions",
                column: "handed_over_by");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_prep_requested_by",
                table: "official_exam_sessions",
                column: "preparation_requested_by");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_semester",
                table: "official_exam_sessions",
                column: "semester_id");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_semester_attempt_date",
                table: "official_exam_sessions",
                columns: new[] { "semester_id", "exam_attempt_type", "exam_date" },
                descending: new[] { false, false, true });

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_structure",
                table: "official_exam_sessions",
                column: "exam_structure_id");

            migrationBuilder.CreateIndex(
                name: "uq_official_exam_sessions_semester_course_attempt",
                table: "official_exam_sessions",
                columns: new[] { "semester_id", "course_id", "exam_attempt_type" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_parent",
                table: "practice_answers",
                column: "parent_answer_id");

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_question",
                table: "practice_answers",
                column: "question_id");

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_session",
                table: "practice_answers",
                column: "session_id");

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_session_order",
                table: "practice_answers",
                columns: new[] { "session_id", "order_index", "submitted_at" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_status_submitted",
                table: "practice_answers",
                columns: new[] { "status", "submitted_at" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_student",
                table: "practice_answers",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "uq_practice_answers_session_parent",
                table: "practice_answers",
                columns: new[] { "session_id", "parent_answer_id" },
                unique: true,
                filter: "is_follow_up = true AND parent_answer_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_practice_answers_session_question_main",
                table: "practice_answers",
                columns: new[] { "session_id", "question_id" },
                unique: true,
                filter: "is_follow_up = false AND parent_answer_id IS NULL");

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_active_approved",
                table: "practice_questions",
                columns: new[] { "course_id", "is_active", "approval_status", "difficulty" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_approval_status",
                table: "practice_questions",
                column: "approval_status");

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_approved",
                table: "practice_questions",
                column: "approved_by");

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_approver_status_time",
                table: "practice_questions",
                columns: new[] { "approved_by", "approval_status", "approved_at" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_clo",
                table: "practice_questions",
                column: "clo_id");

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_course",
                table: "practice_questions",
                columns: new[] { "course_id", "difficulty", "is_active" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_rubric",
                table: "practice_questions",
                column: "rubric_id");

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_submitted",
                table: "practice_questions",
                column: "submitted_by");

            migrationBuilder.CreateIndex(
                name: "ix_practice_sessions_course",
                table: "practice_sessions",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_practice_sessions_last_activity",
                table: "practice_sessions",
                columns: new[] { "status", "last_activity_at" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_sessions_student",
                table: "practice_sessions",
                columns: new[] { "student_id", "started_at" });

            migrationBuilder.CreateIndex(
                name: "ix_practice_sessions_student_status",
                table: "practice_sessions",
                columns: new[] { "student_id", "status", "started_at" });

            migrationBuilder.CreateIndex(
                name: "IX_question_review_request_items_RequestId_QuestionId_UsageSco~",
                table: "question_review_request_items",
                columns: new[] { "RequestId", "QuestionId", "UsageScope" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_question_review_request_items_reviewed_by",
                table: "question_review_request_items",
                column: "ReviewedBy");

            migrationBuilder.CreateIndex(
                name: "IX_question_review_request_items_UsageScope_QuestionId",
                table: "question_review_request_items",
                columns: new[] { "UsageScope", "QuestionId" },
                unique: true,
                filter: "\"Decision\" = 'PENDING'");

            migrationBuilder.CreateIndex(
                name: "IX_question_review_requests_CourseId_SubmittedAt",
                table: "question_review_requests",
                columns: new[] { "CourseId", "SubmittedAt" });

            migrationBuilder.CreateIndex(
                name: "IX_question_review_requests_SubmittedBy",
                table: "question_review_requests",
                column: "SubmittedBy");

            migrationBuilder.CreateIndex(
                name: "ix_real_exam_shifts_certificate_hash",
                table: "real_exam_session_shifts",
                column: "certificate_hash");

            migrationBuilder.CreateIndex(
                name: "ix_real_exam_shifts_examiner",
                table: "real_exam_session_shifts",
                column: "examiner_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_real_exam_shifts_proctor",
                table: "real_exam_session_shifts",
                column: "proctor_user_id");

            migrationBuilder.CreateIndex(
                name: "ix_real_exam_shifts_session",
                table: "real_exam_session_shifts",
                column: "session_id");

            migrationBuilder.CreateIndex(
                name: "ix_real_exam_shifts_session_status_time",
                table: "real_exam_session_shifts",
                columns: new[] { "session_id", "status", "start_time", "end_time" });

            migrationBuilder.CreateIndex(
                name: "ix_real_exam_shifts_status_time",
                table: "real_exam_session_shifts",
                columns: new[] { "status", "start_time", "end_time" });

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_token_hash",
                table: "refresh_tokens",
                column: "token_hash",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_refresh_tokens_user",
                table: "refresh_tokens",
                column: "user_id");

            migrationBuilder.CreateIndex(
                name: "ix_rubric_criteria_rubric",
                table: "rubric_criteria",
                column: "rubric_id");

            migrationBuilder.CreateIndex(
                name: "ix_rubrics_course",
                table: "rubrics",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "ix_semesters_code",
                table: "semesters",
                column: "code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "IX_student_exam_tickets_candidate_id_student_id",
                table: "student_exam_tickets",
                columns: new[] { "candidate_id", "student_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_student_exam_tickets_device_id",
                table: "student_exam_tickets",
                column: "device_id",
                filter: "device_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "ix_student_exam_tickets_last_unlocked_by",
                table: "student_exam_tickets",
                column: "last_device_unlocked_by");

            migrationBuilder.CreateIndex(
                name: "ix_student_exam_tickets_session_set",
                table: "student_exam_tickets",
                column: "session_set_id");

            migrationBuilder.CreateIndex(
                name: "ix_student_exam_tickets_shift",
                table: "student_exam_tickets",
                column: "shift_id");

            migrationBuilder.CreateIndex(
                name: "ix_student_exam_tickets_student",
                table: "student_exam_tickets",
                column: "student_id");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_candidate",
                table: "student_exam_tickets",
                column: "candidate_id",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_tickets_seat",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "seat_number" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "device_id" },
                unique: true,
                filter: "device_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_session_set",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "session_set_id" },
                unique: true,
                filter: "session_set_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_student",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "student_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_system_configs_key",
                table: "system_configs",
                column: "key",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ticket_section_states_section",
                table: "ticket_section_states",
                column: "section_id");

            migrationBuilder.CreateIndex(
                name: "uq_ticket_section_states_active_cover",
                table: "ticket_section_states",
                column: "ticket_id",
                unique: true,
                filter: "status = 'IN_PROGRESS'")
                .Annotation("Npgsql:IndexInclude", new[] { "section_id", "section_order_index", "deadline_utc", "allocated_seconds", "carry_over_seconds" });

            migrationBuilder.CreateIndex(
                name: "uq_ticket_section_states_ticket_order",
                table: "ticket_section_states",
                columns: new[] { "ticket_id", "section_order_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_ticket_section_states_ticket_section",
                table: "ticket_section_states",
                columns: new[] { "ticket_id", "section_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_email",
                table: "users",
                column: "email",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_student_code",
                table: "users",
                column: "student_code",
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_users_username",
                table: "users",
                column: "username",
                unique: true);

            migrationBuilder.Sql(
                """
                CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email_lower ON users (lower(email));
                CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username_lower ON users (lower(username)) WHERE username IS NOT NULL;
                CREATE UNIQUE INDEX IF NOT EXISTS ix_users_student_code_lower ON users (lower(student_code)) WHERE student_code IS NOT NULL;
                CREATE UNIQUE INDEX IF NOT EXISTS uq_course_question_types_course_name_ci ON course_question_types (course_id, lower(btrim(name)));
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
                        CREATE INDEX IF NOT EXISTS ix_exam_questions_content_trgm ON exam_questions USING gin (content gin_trgm_ops);
                        CREATE INDEX IF NOT EXISTS ix_exam_questions_title_trgm ON exam_questions USING gin (title gin_trgm_ops);
                    END IF;
                END
                $$;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "ai_evaluation_details");

            migrationBuilder.DropTable(
                name: "appeal_requests");

            migrationBuilder.DropTable(
                name: "audit_logs");

            migrationBuilder.DropTable(
                name: "class_enrollments");

            migrationBuilder.DropTable(
                name: "course_lecturers");

            migrationBuilder.DropTable(
                name: "dead_letter_queues");

            migrationBuilder.DropTable(
                name: "exam_anti_cheat_logs");

            migrationBuilder.DropTable(
                name: "exam_set_questions");

            migrationBuilder.DropTable(
                name: "grading_jobs");

            migrationBuilder.DropTable(
                name: "in_class_shift_participants");

            migrationBuilder.DropTable(
                name: "in_class_shift_passwords");

            migrationBuilder.DropTable(
                name: "lecturer_audit_details");

            migrationBuilder.DropTable(
                name: "mock_exam_quotas");

            migrationBuilder.DropTable(
                name: "notifications");

            migrationBuilder.DropTable(
                name: "question_review_request_items");

            migrationBuilder.DropTable(
                name: "refresh_tokens");

            migrationBuilder.DropTable(
                name: "system_configs");

            migrationBuilder.DropTable(
                name: "ticket_section_states");

            migrationBuilder.DropTable(
                name: "ai_evaluations");

            migrationBuilder.DropTable(
                name: "exam_structure_slots");

            migrationBuilder.DropTable(
                name: "lecturer_audits");

            migrationBuilder.DropTable(
                name: "rubric_criteria");

            migrationBuilder.DropTable(
                name: "question_review_requests");

            migrationBuilder.DropTable(
                name: "exam_question_submissions");

            migrationBuilder.DropTable(
                name: "in_class_exam_submissions");

            migrationBuilder.DropTable(
                name: "mock_exam_answers");

            migrationBuilder.DropTable(
                name: "practice_answers");

            migrationBuilder.DropTable(
                name: "exam_structure_sections");

            migrationBuilder.DropTable(
                name: "exam_questions");

            migrationBuilder.DropTable(
                name: "student_exam_tickets");

            migrationBuilder.DropTable(
                name: "in_class_exam_shifts");

            migrationBuilder.DropTable(
                name: "mock_exam_sessions");

            migrationBuilder.DropTable(
                name: "practice_questions");

            migrationBuilder.DropTable(
                name: "practice_sessions");

            migrationBuilder.DropTable(
                name: "course_question_types");

            migrationBuilder.DropTable(
                name: "real_exam_session_shifts");

            migrationBuilder.DropTable(
                name: "official_exam_candidates");

            migrationBuilder.DropTable(
                name: "official_exam_session_sets");

            migrationBuilder.DropTable(
                name: "classes");

            migrationBuilder.DropTable(
                name: "course_clos");

            migrationBuilder.DropTable(
                name: "rubrics");

            migrationBuilder.DropTable(
                name: "exam_sets");

            migrationBuilder.DropTable(
                name: "course_offerings");

            migrationBuilder.DropTable(
                name: "exam_authoring_assignments");

            migrationBuilder.DropTable(
                name: "official_exam_sessions");

            migrationBuilder.DropTable(
                name: "exam_structures");

            migrationBuilder.DropTable(
                name: "courses");

            migrationBuilder.DropTable(
                name: "academic_programs");

            migrationBuilder.DropTable(
                name: "semesters");

            migrationBuilder.DropTable(
                name: "users");
        }
    }
}
