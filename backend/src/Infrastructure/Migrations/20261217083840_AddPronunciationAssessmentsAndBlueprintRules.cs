using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPronunciationAssessmentsAndBlueprintRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "authoring_guideline_notes",
                table: "exam_structure_slots",
                type: "character varying(2000)",
                maxLength: 2000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "scoring_rule_notes",
                table: "exam_structure_slots",
                type: "character varying(2000)",
                maxLength: 2000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "authoring_guideline_notes",
                table: "exam_structure_sections",
                type: "character varying(2000)",
                maxLength: 2000,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "scoring_rule_notes",
                table: "exam_structure_sections",
                type: "character varying(2000)",
                maxLength: 2000,
                nullable: true);

            migrationBuilder.CreateTable(
                name: "pronunciation_assessments",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false, defaultValueSql: "gen_random_uuid()"),
                    exam_submission_id = table.Column<Guid>(type: "uuid", nullable: false),
                    provider = table.Column<string>(type: "character varying(40)", maxLength: 40, nullable: false, defaultValue: "azure_speech"),
                    assessment_mode = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "UNSCRIPTED"),
                    locale = table.Column<string>(type: "character varying(20)", maxLength: 20, nullable: false, defaultValue: "en-US"),
                    accuracy_score = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    fluency_score = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    prosody_score = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: true),
                    completeness_score = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: true),
                    pronunciation_score = table.Column<decimal>(type: "numeric(5,2)", precision: 5, scale: 2, nullable: false),
                    speech_rate_wpm = table.Column<decimal>(type: "numeric(6,2)", precision: 6, scale: 2, nullable: true),
                    pause_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    mispronounced_word_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    omission_count = table.Column<int>(type: "integer", nullable: false, defaultValue: 0),
                    word_details_json = table.Column<string>(type: "jsonb", nullable: false, defaultValue: "[]"),
                    assessed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false, defaultValueSql: "CURRENT_TIMESTAMP")
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pronunciation_assessments", x => x.id);
                    table.CheckConstraint("ck_pronunciation_assessments_counts", "pause_count >= 0 AND mispronounced_word_count >= 0 AND omission_count >= 0 AND (speech_rate_wpm IS NULL OR speech_rate_wpm >= 0)");
                    table.CheckConstraint("ck_pronunciation_assessments_mode", "assessment_mode IN ('SCRIPTED', 'UNSCRIPTED')");
                    table.CheckConstraint("ck_pronunciation_assessments_scores", "accuracy_score BETWEEN 0 AND 100 AND fluency_score BETWEEN 0 AND 100 AND pronunciation_score BETWEEN 0 AND 100 AND (prosody_score IS NULL OR prosody_score BETWEEN 0 AND 100) AND (completeness_score IS NULL OR completeness_score BETWEEN 0 AND 100)");
                    table.ForeignKey(
                        name: "FK_pronunciation_assessments_exam_question_submissions_exam_su~",
                        column: x => x.exam_submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "uq_pronunciation_assessments_exam_submission_id",
                table: "pronunciation_assessments",
                column: "exam_submission_id",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "pronunciation_assessments");

            migrationBuilder.DropColumn(
                name: "authoring_guideline_notes",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "scoring_rule_notes",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "authoring_guideline_notes",
                table: "exam_structure_sections");

            migrationBuilder.DropColumn(
                name: "scoring_rule_notes",
                table: "exam_structure_sections");
        }
    }
}
