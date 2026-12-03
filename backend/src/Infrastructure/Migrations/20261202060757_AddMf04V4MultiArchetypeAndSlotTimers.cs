using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddMf04V4MultiArchetypeAndSlotTimers : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_exam_submissions_ticket_question_turn",
                table: "exam_question_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_submissions_grading_status",
                table: "exam_question_submissions");

            migrationBuilder.AlterTable(
                name: "exam_question_submissions")
                .Annotation("Npgsql:StorageParameter:fillfactor", 80);

            migrationBuilder.AddColumn<bool>(
                name: "allow_notepad",
                table: "exam_structure_slots",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<Guid>(
                name: "context_source_slot_id",
                table: "exam_structure_slots",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "duration_seconds",
                table: "exam_structure_slots",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "grading_mode",
                table: "exam_structure_slots",
                type: "character varying(30)",
                maxLength: 30,
                nullable: false,
                defaultValue: "TRANSCRIPT_RUBRIC");

            migrationBuilder.AddColumn<bool>(
                name: "keep_stimulus_visible",
                table: "exam_structure_slots",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<int>(
                name: "max_audio_plays",
                table: "exam_structure_slots",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "max_sub_items",
                table: "exam_structure_slots",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "min_sub_items",
                table: "exam_structure_slots",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "prep_seconds",
                table: "exam_structure_slots",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "allow_slot_carry_over",
                table: "exam_structure_sections",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "has_strict_slot_timers",
                table: "exam_structure_sections",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "audio_object_key",
                table: "exam_questions",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "authoring_config_json",
                table: "exam_questions",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "draft_version",
                table: "exam_question_submissions",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<Guid>(
                name: "question_item_id",
                table: "exam_question_submissions",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "written_answer_text",
                table: "exam_question_submissions",
                type: "text",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "archetype_code",
                table: "course_question_types",
                type: "character varying(40)",
                maxLength: 40,
                nullable: false,
                defaultValue: "ORAL_STANDARD");

            migrationBuilder.AddUniqueConstraint(
                name: "uq_ticket_section_states_id_ticket",
                table: "ticket_section_states",
                columns: new[] { "id", "ticket_id" });

            migrationBuilder.AddUniqueConstraint(
                name: "uq_exam_structure_slots_id_structure",
                table: "exam_structure_slots",
                columns: new[] { "id", "structure_id" });

            migrationBuilder.CreateTable(
                name: "exam_question_items",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    exam_question_id = table.Column<Guid>(type: "uuid", nullable: false),
                    order_index = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    prompt_text = table.Column<string>(type: "text", nullable: false),
                    expected_answer = table.Column<string>(type: "text", nullable: true),
                    scoring_notes = table.Column<string>(type: "text", nullable: true),
                    internal_weight = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false, defaultValue: 1.00m),
                    prompt_tts_audio_key = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_exam_question_items", x => x.id);
                    table.UniqueConstraint("uq_exam_question_items_id_question", x => new { x.id, x.exam_question_id });
                    table.CheckConstraint("ck_exam_question_items_order", "order_index >= 1");
                    table.CheckConstraint("ck_exam_question_items_prompt_nonempty", "length(btrim(prompt_text)) > 0");
                    table.CheckConstraint("ck_exam_question_items_weight", "internal_weight > 0");
                    table.ForeignKey(
                        name: "FK_exam_question_items_exam_questions_exam_question_id",
                        column: x => x.exam_question_id,
                        principalTable: "exam_questions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateTable(
                name: "ticket_slot_states",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    section_state_id = table.Column<Guid>(type: "uuid", nullable: false),
                    slot_id = table.Column<Guid>(type: "uuid", nullable: false),
                    slot_order_in_section = table.Column<int>(type: "integer", nullable: false, defaultValue: 1),
                    status = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "NOT_STARTED"),
                    allocated_seconds = table.Column<int>(type: "integer", nullable: true),
                    carry_over_seconds = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    started_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    deadline_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    completed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    completion_reason = table.Column<string>(type: "character varying(30)", maxLength: 30, nullable: true),
                    unused_seconds_carried_out = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    audio_play_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    max_audio_plays = table.Column<int>(type: "integer", nullable: true),
                    last_audio_played_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_ticket_slot_states", x => x.id);
                    table.CheckConstraint("ck_ticket_slot_states_audio_plays", "audio_play_count >= 0 AND (max_audio_plays IS NULL OR (max_audio_plays >= 1 AND audio_play_count <= max_audio_plays))");
                    table.CheckConstraint("ck_ticket_slot_states_machine", "(allocated_seconds IS NOT NULL AND ((status = 'NOT_STARTED' AND started_at IS NULL AND deadline_utc IS NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR (status = 'IN_PROGRESS' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR (status = 'COMPLETED' AND completion_reason = 'MANUAL_NEXT' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NOT NULL AND unused_seconds_carried_out >= 0) OR (status = 'COMPLETED' AND completion_reason IN ('EXAM_SUBMITTED', 'TICKET_LOCKED') AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND unused_seconds_carried_out = 0) OR (status = 'TIMED_OUT' AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND completion_reason IN ('SLOT_TIMEOUT', 'SECTION_TIMEOUT') AND unused_seconds_carried_out = 0))) OR (allocated_seconds IS NULL AND deadline_utc IS NULL AND carry_over_seconds = 0 AND unused_seconds_carried_out = 0 AND ((status = 'NOT_STARTED' AND started_at IS NULL AND completed_at IS NULL AND completion_reason IS NULL) OR (status = 'IN_PROGRESS' AND completed_at IS NULL AND completion_reason IS NULL) OR (status = 'COMPLETED' AND completed_at IS NOT NULL AND completion_reason IN ('MANUAL_NEXT', 'EXAM_SUBMITTED', 'TICKET_LOCKED')) OR (status = 'TIMED_OUT' AND completed_at IS NOT NULL AND completion_reason = 'SECTION_TIMEOUT')))");
                    table.CheckConstraint("ck_ticket_slot_states_order", "slot_order_in_section >= 1");
                    table.CheckConstraint("ck_ticket_slot_states_reason", "completion_reason IS NULL OR completion_reason IN ('MANUAL_NEXT', 'SLOT_TIMEOUT', 'SECTION_TIMEOUT', 'EXAM_SUBMITTED', 'TICKET_LOCKED')");
                    table.CheckConstraint("ck_ticket_slot_states_seconds", "(allocated_seconds IS NULL OR allocated_seconds > 0) AND carry_over_seconds >= 0 AND unused_seconds_carried_out >= 0");
                    table.CheckConstraint("ck_ticket_slot_states_status", "status IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'TIMED_OUT')");
                    table.ForeignKey(
                        name: "FK_ticket_slot_states_exam_structure_slots_slot_id",
                        column: x => x.slot_id,
                        principalTable: "exam_structure_slots",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_ticket_slot_states_student_exam_tickets_ticket_id",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "fk_ticket_slot_states_section_state_ticket",
                        columns: x => new { x.section_state_id, x.ticket_id },
                        principalTable: "ticket_section_states",
                        principalColumns: new[] { "id", "ticket_id" },
                        onDelete: ReferentialAction.Cascade);
                })
                .Annotation("Npgsql:StorageParameter:fillfactor", 80);

            migrationBuilder.CreateIndex(
                name: "ix_exam_structure_slots_context_source",
                table: "exam_structure_slots",
                columns: new[] { "context_source_slot_id", "structure_id" },
                filter: "context_source_slot_id IS NOT NULL");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_slots_context_not_self",
                table: "exam_structure_slots",
                sql: "context_source_slot_id IS NULL OR context_source_slot_id <> id");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_slots_duration_seconds",
                table: "exam_structure_slots",
                sql: "duration_seconds IS NULL OR (duration_seconds >= 15 AND duration_seconds <= 10800)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_slots_grading_mode",
                table: "exam_structure_slots",
                sql: "grading_mode IN ('TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC', 'TEXT_RUBRIC', 'CROSS_BLOCK_CHECK')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_slots_max_audio_plays",
                table: "exam_structure_slots",
                sql: "max_audio_plays IS NULL OR (max_audio_plays >= 1 AND max_audio_plays <= 5)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_slots_prep_seconds",
                table: "exam_structure_slots",
                sql: "prep_seconds IS NULL OR (prep_seconds >= 0 AND prep_seconds <= 600)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_slots_sub_items",
                table: "exam_structure_slots",
                sql: "min_sub_items >= 0 AND max_sub_items >= min_sub_items AND max_sub_items <= 20");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_structure_sections_slot_timers",
                table: "exam_structure_sections",
                sql: "has_strict_slot_timers = true OR allow_slot_carry_over = false");

            migrationBuilder.CreateIndex(
                name: "ix_exam_question_submissions_question_item",
                table: "exam_question_submissions",
                columns: new[] { "question_item_id", "exam_question_id" },
                filter: "question_item_id IS NOT NULL");

            migrationBuilder.CreateIndex(
                name: "uq_exam_submissions_ticket_question_item_followup",
                table: "exam_question_submissions",
                columns: new[] { "ticket_id", "exam_question_id", "question_item_id", "follow_up_index" },
                unique: true)
                .Annotation("Npgsql:NullsDistinct", false);

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_question_submissions_draft_version",
                table: "exam_question_submissions",
                sql: "draft_version >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_submissions_grading_status",
                table: "exam_question_submissions",
                sql: "grading_status IN ('draft', 'pending', 'transcribing', 'transcribed', 'ai_graded', 'audited', 'failed')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_course_question_types_archetype",
                table: "course_question_types",
                sql: "archetype_code IN ('ORAL_STANDARD', 'STIMULUS_MULTI_ORAL', 'ORAL_CLOZE_READ_ALOUD', 'TEXT_WRITING', 'ORAL_REPRODUCTION', 'AI_ROLEPLAY', 'AUDIO_PROMPT_ORAL')");

            migrationBuilder.CreateIndex(
                name: "ix_exam_question_items_question",
                table: "exam_question_items",
                column: "exam_question_id");

            migrationBuilder.CreateIndex(
                name: "uq_exam_question_items_order",
                table: "exam_question_items",
                columns: new[] { "exam_question_id", "order_index" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_ticket_slot_states_section_state",
                table: "ticket_slot_states",
                columns: new[] { "section_state_id", "ticket_id" });

            migrationBuilder.CreateIndex(
                name: "ix_ticket_slot_states_slot",
                table: "ticket_slot_states",
                column: "slot_id");

            migrationBuilder.CreateIndex(
                name: "uq_ticket_slot_states_active_cover",
                table: "ticket_slot_states",
                column: "ticket_id",
                unique: true,
                filter: "status = 'IN_PROGRESS' AND allocated_seconds IS NOT NULL")
                .Annotation("Npgsql:IndexInclude", new[] { "slot_id", "section_state_id", "deadline_utc", "allocated_seconds", "carry_over_seconds", "audio_play_count", "max_audio_plays" });

            migrationBuilder.CreateIndex(
                name: "uq_ticket_slot_states_section_order",
                table: "ticket_slot_states",
                columns: new[] { "section_state_id", "slot_order_in_section" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "uq_ticket_slot_states_ticket_slot",
                table: "ticket_slot_states",
                columns: new[] { "ticket_id", "slot_id" },
                unique: true);

            migrationBuilder.AddForeignKey(
                name: "fk_exam_submissions_question_item_question",
                table: "exam_question_submissions",
                columns: new[] { "question_item_id", "exam_question_id" },
                principalTable: "exam_question_items",
                principalColumns: new[] { "id", "exam_question_id" },
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "fk_exam_structure_slots_context_source_structure",
                table: "exam_structure_slots",
                columns: new[] { "context_source_slot_id", "structure_id" },
                principalTable: "exam_structure_slots",
                principalColumns: new[] { "id", "structure_id" },
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "fk_exam_submissions_question_item_question",
                table: "exam_question_submissions");

            migrationBuilder.DropForeignKey(
                name: "fk_exam_structure_slots_context_source_structure",
                table: "exam_structure_slots");

            migrationBuilder.DropTable(
                name: "exam_question_items");

            migrationBuilder.DropTable(
                name: "ticket_slot_states");

            migrationBuilder.DropUniqueConstraint(
                name: "uq_ticket_section_states_id_ticket",
                table: "ticket_section_states");

            migrationBuilder.DropUniqueConstraint(
                name: "uq_exam_structure_slots_id_structure",
                table: "exam_structure_slots");

            migrationBuilder.DropIndex(
                name: "ix_exam_structure_slots_context_source",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_slots_context_not_self",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_slots_duration_seconds",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_slots_grading_mode",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_slots_max_audio_plays",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_slots_prep_seconds",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_slots_sub_items",
                table: "exam_structure_slots");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_structure_sections_slot_timers",
                table: "exam_structure_sections");

            migrationBuilder.DropIndex(
                name: "ix_exam_question_submissions_question_item",
                table: "exam_question_submissions");

            migrationBuilder.DropIndex(
                name: "uq_exam_submissions_ticket_question_item_followup",
                table: "exam_question_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_question_submissions_draft_version",
                table: "exam_question_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_submissions_grading_status",
                table: "exam_question_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_course_question_types_archetype",
                table: "course_question_types");

            migrationBuilder.DropColumn(
                name: "allow_notepad",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "context_source_slot_id",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "duration_seconds",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "grading_mode",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "keep_stimulus_visible",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "max_audio_plays",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "max_sub_items",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "min_sub_items",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "prep_seconds",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "allow_slot_carry_over",
                table: "exam_structure_sections");

            migrationBuilder.DropColumn(
                name: "has_strict_slot_timers",
                table: "exam_structure_sections");

            migrationBuilder.DropColumn(
                name: "audio_object_key",
                table: "exam_questions");

            migrationBuilder.DropColumn(
                name: "authoring_config_json",
                table: "exam_questions");

            migrationBuilder.DropColumn(
                name: "draft_version",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "question_item_id",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "written_answer_text",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "archetype_code",
                table: "course_question_types");

            migrationBuilder.AlterTable(
                name: "exam_question_submissions")
                .OldAnnotation("Npgsql:StorageParameter:fillfactor", 80);

            migrationBuilder.CreateIndex(
                name: "uq_exam_submissions_ticket_question_turn",
                table: "exam_question_submissions",
                columns: new[] { "ticket_id", "exam_question_id", "follow_up_index" },
                unique: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_submissions_grading_status",
                table: "exam_question_submissions",
                sql: "grading_status IN ('pending', 'transcribing', 'transcribed', 'ai_graded', 'audited', 'failed')");
        }
    }
}
