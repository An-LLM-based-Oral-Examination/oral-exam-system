using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RecordingTakeChoices : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<bool>(
                name: "recording_finalized",
                table: "exam_question_submissions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<int>(
                name: "selected_take_number",
                table: "exam_question_submissions",
                type: "integer",
                nullable: true);

            migrationBuilder.CreateTable(
                name: "recording_takes",
                columns: table => new
                {
                    submission_id = table.Column<Guid>(type: "uuid", nullable: false),
                    take_number = table.Column<int>(type: "integer", nullable: false),
                    object_key = table.Column<string>(type: "text", nullable: false),
                    hash = table.Column<string>(type: "text", nullable: false),
                    verified_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    initial_transcript = table.Column<string>(type: "text", nullable: true),
                    transcript = table.Column<string>(type: "text", nullable: true),
                    edit_ratio = table.Column<decimal>(type: "numeric", nullable: true),
                    timestamps = table.Column<string>(type: "text", nullable: true),
                    time_spent_seconds = table.Column<int>(type: "integer", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_recording_takes", x => new { x.submission_id, x.take_number });
                    table.ForeignKey(
                        name: "FK_recording_takes_exam_question_submissions_submission_id",
                        column: x => x.submission_id,
                        principalTable: "exam_question_submissions",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_recording_takes_object_key",
                table: "recording_takes",
                column: "object_key",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "recording_takes");

            migrationBuilder.DropColumn(
                name: "recording_finalized",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "selected_take_number",
                table: "exam_question_submissions");
        }
    }
}
