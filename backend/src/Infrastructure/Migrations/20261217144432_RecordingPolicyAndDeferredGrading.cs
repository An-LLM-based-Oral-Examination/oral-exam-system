using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RecordingPolicyAndDeferredGrading : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "wait_for_section_state_id",
                table: "grading_jobs",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "allow_recording_playback",
                table: "exam_structure_slots",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<int>(
                name: "max_re_recordings",
                table: "exam_structure_slots",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<int>(
                name: "recording_count",
                table: "exam_question_submissions",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.CreateTable(
                name: "pending_recording_deletions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    object_key = table.Column<string>(type: "character varying(512)", maxLength: 512, nullable: false),
                    delete_after_utc = table.Column<DateTime>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_pending_recording_deletions", x => x.id);
                });

            migrationBuilder.CreateIndex(
                name: "IX_pending_recording_deletions_delete_after_utc",
                table: "pending_recording_deletions",
                column: "delete_after_utc");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "pending_recording_deletions");

            migrationBuilder.DropColumn(
                name: "wait_for_section_state_id",
                table: "grading_jobs");

            migrationBuilder.DropColumn(
                name: "allow_recording_playback",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "max_re_recordings",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "recording_count",
                table: "exam_question_submissions");
        }
    }
}
