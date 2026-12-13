using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPracticeLiveSummaryText : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_fields",
                table: "practice_sessions");

            migrationBuilder.AddColumn<string>(
                name: "live_summary_text",
                table: "practice_sessions",
                type: "text",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_fields",
                table: "practice_sessions",
                sql: "(practice_mode = 'live_voice') OR (live_persona IS NULL AND live_duration_seconds IS NULL AND live_termination_reason IS NULL AND live_transcript_json IS NULL AND live_summary_text IS NULL AND live_off_topic_strikes = 0 AND live_quota_refunded = false)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_fields",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "live_summary_text",
                table: "practice_sessions");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_fields",
                table: "practice_sessions",
                sql: "(practice_mode = 'live_voice') OR (live_persona IS NULL AND live_duration_seconds IS NULL AND live_termination_reason IS NULL AND live_transcript_json IS NULL AND live_off_topic_strikes = 0 AND live_quota_refunded = false)");
        }
    }
}
