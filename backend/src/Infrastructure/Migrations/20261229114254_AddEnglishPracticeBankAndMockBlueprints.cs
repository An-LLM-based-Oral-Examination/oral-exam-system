using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddEnglishPracticeBankAndMockBlueprints : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_practice_answers_session_question_main",
                table: "practice_answers");

            migrationBuilder.DropIndex(
                name: "uq_in_class_exam_submissions_shift_student",
                table: "in_class_exam_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_in_class_exam_shifts_pool_mode",
                table: "in_class_exam_shifts");

            migrationBuilder.AddColumn<string>(
                name: "selected_question_type_ids",
                table: "practice_sessions",
                type: "jsonb",
                nullable: false,
                defaultValueSql: "'[]'::jsonb");

            migrationBuilder.AddColumn<string>(
                name: "audio_object_key",
                table: "practice_questions",
                type: "character varying(512)",
                maxLength: 512,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "authoring_config_json",
                table: "practice_questions",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "question_type_id",
                table: "practice_questions",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "input_modality",
                table: "practice_answers",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "VOICE");

            migrationBuilder.AddColumn<Guid>(
                name: "question_item_id",
                table: "practice_answers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "input_modality",
                table: "mock_exam_answers",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "VOICE");

            migrationBuilder.AddColumn<Guid>(
                name: "question_item_id",
                table: "mock_exam_answers",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "input_modality",
                table: "in_class_exam_submissions",
                type: "character varying(16)",
                maxLength: 16,
                nullable: false,
                defaultValue: "VOICE");

            migrationBuilder.AddColumn<Guid>(
                name: "question_item_id",
                table: "in_class_exam_submissions",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "in_class_shift_selected_questions",
                columns: table => new
                {
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    practice_question_id = table.Column<Guid>(type: "uuid", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_in_class_shift_selected_questions", x => new { x.shift_id, x.practice_question_id });
                    table.ForeignKey(
                        name: "fk_in_class_shift_selected_questions_question",
                        column: x => x.practice_question_id,
                        principalTable: "practice_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_in_class_shift_selected_questions_shift",
                        column: x => x.shift_id,
                        principalTable: "in_class_exam_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "in_class_shift_type_allocations",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    shift_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_type_id = table.Column<Guid>(type: "uuid", nullable: false),
                    question_count = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_in_class_shift_type_allocations", x => x.id);
                    table.CheckConstraint("ck_in_class_shift_type_allocations_count", "question_count BETWEEN 1 AND 10");
                    table.ForeignKey(
                        name: "fk_in_class_shift_type_allocations_question_type",
                        column: x => x.question_type_id,
                        principalTable: "course_question_types",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "fk_in_class_shift_type_allocations_shift",
                        column: x => x.shift_id,
                        principalTable: "in_class_exam_shifts",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "practice_question_items",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    practice_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    prompt_text = table.Column<string>(type: "text", nullable: false),
                    expected_answer = table.Column<string>(type: "text", nullable: false),
                    scoring_notes = table.Column<string>(type: "text", nullable: true),
                    internal_weight = table.Column<decimal>(type: "numeric(6,4)", precision: 6, scale: 4, nullable: false, defaultValue: 1.0000m),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP"),
                    updated_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_practice_question_items", x => x.id);
                    table.UniqueConstraint("uq_practice_question_items_id_question", x => new { x.id, x.practice_question_id });
                    table.CheckConstraint("ck_practice_question_items_order", "order_index >= 1");
                    table.CheckConstraint("ck_practice_question_items_weight", "internal_weight > 0");
                    table.ForeignKey(
                        name: "fk_practice_question_items_question",
                        column: x => x.practice_question_id,
                        principalTable: "practice_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "ix_practice_questions_course_type_diff_active",
                table: "practice_questions",
                columns: new[] { "course_id", "question_type_id", "difficulty", "is_active" });

            migrationBuilder.CreateIndex(
                name: "IX_practice_questions_question_type_id_course_id",
                table: "practice_questions",
                columns: new[] { "question_type_id", "course_id" });

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_questions_authoring_config_size",
                table: "practice_questions",
                sql: "authoring_config_json IS NULL OR octet_length(authoring_config_json::text) <= 8192");

            migrationBuilder.CreateIndex(
                name: "ix_practice_answers_question_item",
                table: "practice_answers",
                columns: new[] { "question_item_id", "question_id" },
                filter: "question_item_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_practice_answers_session_question_main",
                table: "practice_answers",
                columns: new[] { "session_id", "question_id", "question_item_id" },
                unique: true,
                filter: "is_follow_up = false AND parent_answer_id IS NULL")
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_answers_input_modality",
                table: "practice_answers",
                sql: "input_modality IN ('VOICE', 'TEXT')");

            migrationBuilder.CreateIndex(
                name: "ix_mock_exam_answers_question_item",
                table: "mock_exam_answers",
                columns: new[] { "question_item_id", "question_id" },
                filter: "question_item_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_mock_exam_answers_session_question_item",
                table: "mock_exam_answers",
                columns: new[] { "session_id", "question_id", "question_item_id" },
                unique: true,
                filter: "is_follow_up = false AND parent_answer_id IS NULL")
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_mock_answers_input_modality",
                table: "mock_exam_answers",
                sql: "input_modality IN ('VOICE', 'TEXT')");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_exam_submissions_question_item",
                table: "in_class_exam_submissions",
                columns: new[] { "question_item_id", "question_id" },
                filter: "question_item_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_in_class_exam_submissions_shift_student",
                table: "in_class_exam_submissions",
                columns: new[] { "shift_id", "student_id", "question_id", "question_item_id", "follow_up_index" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_in_class_exam_submissions_input_modality",
                table: "in_class_exam_submissions",
                sql: "input_modality IN ('VOICE', 'TEXT')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_in_class_exam_shifts_pool_mode",
                table: "in_class_exam_shifts",
                sql: "question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL', 'QUESTION_TYPES')");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_shift_selected_questions_question",
                table: "in_class_shift_selected_questions",
                column: "practice_question_id");

            migrationBuilder.CreateIndex(
                name: "ix_in_class_shift_type_allocations_question_type",
                table: "in_class_shift_type_allocations",
                column: "question_type_id");

            migrationBuilder.CreateIndex(
                name: "uq_in_class_shift_type_allocations_shift_type",
                table: "in_class_shift_type_allocations",
                columns: new[] { "shift_id", "question_type_id" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_practice_question_items_question_order",
                table: "practice_question_items",
                columns: new[] { "practice_question_id", "order_index" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "fk_in_class_submissions_question_item_question",
                table: "in_class_exam_submissions",
                columns: new[] { "question_item_id", "question_id" },
                principalTable: "practice_question_items",
                principalColumns: new[] { "id", "practice_question_id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_mock_exam_answers_question_item_question",
                table: "mock_exam_answers",
                columns: new[] { "question_item_id", "question_id" },
                principalTable: "practice_question_items",
                principalColumns: new[] { "id", "practice_question_id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_practice_answers_question_item_question",
                table: "practice_answers",
                columns: new[] { "question_item_id", "question_id" },
                principalTable: "practice_question_items",
                principalColumns: new[] { "id", "practice_question_id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_practice_questions_question_type_course",
                table: "practice_questions",
                columns: new[] { "question_type_id", "course_id" },
                principalTable: "course_question_types",
                principalColumns: new[] { "id", "course_id" },
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_in_class_submissions_question_item_question",
                table: "in_class_exam_submissions");

            migrationBuilder.DropForeignKey(
                name: "fk_mock_exam_answers_question_item_question",
                table: "mock_exam_answers");

            migrationBuilder.DropForeignKey(
                name: "fk_practice_answers_question_item_question",
                table: "practice_answers");

            migrationBuilder.DropForeignKey(
                name: "fk_practice_questions_question_type_course",
                table: "practice_questions");

            migrationBuilder.DropTable(
                name: "in_class_shift_selected_questions");

            migrationBuilder.DropTable(
                name: "in_class_shift_type_allocations");

            migrationBuilder.DropTable(
                name: "practice_question_items");

            migrationBuilder.DropIndex(
                name: "ix_practice_questions_course_type_diff_active",
                table: "practice_questions");

            migrationBuilder.DropIndex(
                name: "IX_practice_questions_question_type_id_course_id",
                table: "practice_questions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_questions_authoring_config_size",
                table: "practice_questions");

            migrationBuilder.DropIndex(
                name: "ix_practice_answers_question_item",
                table: "practice_answers");

            migrationBuilder.DropIndex(
                name: "uq_practice_answers_session_question_main",
                table: "practice_answers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_answers_input_modality",
                table: "practice_answers");

            migrationBuilder.DropIndex(
                name: "ix_mock_exam_answers_question_item",
                table: "mock_exam_answers");

            migrationBuilder.DropIndex(
                name: "uq_mock_exam_answers_session_question_item",
                table: "mock_exam_answers");

            migrationBuilder.DropCheckConstraint(
                name: "ck_mock_answers_input_modality",
                table: "mock_exam_answers");

            migrationBuilder.DropIndex(
                name: "ix_in_class_exam_submissions_question_item",
                table: "in_class_exam_submissions");

            migrationBuilder.DropIndex(
                name: "uq_in_class_exam_submissions_shift_student",
                table: "in_class_exam_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_in_class_exam_submissions_input_modality",
                table: "in_class_exam_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_in_class_exam_shifts_pool_mode",
                table: "in_class_exam_shifts");

            migrationBuilder.DropColumn(
                name: "selected_question_type_ids",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "audio_object_key",
                table: "practice_questions");

            migrationBuilder.DropColumn(
                name: "authoring_config_json",
                table: "practice_questions");

            migrationBuilder.DropColumn(
                name: "question_type_id",
                table: "practice_questions");

            migrationBuilder.DropColumn(
                name: "input_modality",
                table: "practice_answers");

            migrationBuilder.DropColumn(
                name: "question_item_id",
                table: "practice_answers");

            migrationBuilder.DropColumn(
                name: "input_modality",
                table: "mock_exam_answers");

            migrationBuilder.DropColumn(
                name: "question_item_id",
                table: "mock_exam_answers");

            migrationBuilder.DropColumn(
                name: "input_modality",
                table: "in_class_exam_submissions");

            migrationBuilder.DropColumn(
                name: "question_item_id",
                table: "in_class_exam_submissions");

            migrationBuilder.CreateIndex(
                name: "uq_practice_answers_session_question_main",
                table: "practice_answers",
                columns: new[] { "session_id", "question_id" },
                unique: true,
                filter: "is_follow_up = false AND parent_answer_id IS NULL");

            migrationBuilder.CreateIndex(
                name: "uq_in_class_exam_submissions_shift_student",
                table: "in_class_exam_submissions",
                columns: new[] { "shift_id", "student_id", "question_id", "follow_up_index" },
                unique: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_in_class_exam_shifts_pool_mode",
                table: "in_class_exam_shifts",
                sql: "question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL')");
        }
    }
}
