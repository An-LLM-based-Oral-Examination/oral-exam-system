using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

#pragma warning disable CA1814 // Prefer jagged arrays over multidimensional

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddPracticeLiveVoiceMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_mode",
                table: "practice_sessions");

            migrationBuilder.AddColumn<int>(
                name: "live_duration_seconds",
                table: "practice_sessions",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "live_off_topic_strikes",
                table: "practice_sessions",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "live_persona",
                table: "practice_sessions",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);

            migrationBuilder.AddColumn<bool>(
                name: "live_quota_refunded",
                table: "practice_sessions",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<string>(
                name: "live_termination_reason",
                table: "practice_sessions",
                type: "character varying(40)",
                maxLength: 40,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "live_transcript_json",
                table: "practice_sessions",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "max_live_practice_per_day",
                table: "courses",
                type: "integer",
                nullable: true);

            migrationBuilder.InsertData(
                table: "system_configs",
                columns: new[] { "id", "description", "key", "updated_at", "value" },
                values: new object[,]
                {
                    { new Guid("00000000-0000-0000-0000-000000000033"), "Bật/tắt chế độ luyện tập phỏng vấn phản biện trực tiếp (Gemini Live) toàn hệ thống", "Practice:LiveEnabled", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "true" },
                    { new Guid("00000000-0000-0000-0000-000000000034"), "Số phiên luyện phỏng vấn Live tối đa mỗi ngày theo từng môn học (0-20)", "Practice:LiveMaxSessionsPerCoursePerDay", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "3" },
                    { new Guid("00000000-0000-0000-0000-000000000035"), "Thời lượng tối đa cho mỗi phiên luyện phỏng vấn Live (60-600 giây)", "Practice:LiveMaxDurationSeconds", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "300" },
                    { new Guid("00000000-0000-0000-0000-000000000036"), "Thời gian im lặng tối đa trước khi tự ngắt phiên phỏng vấn Live (15-120 giây)", "Practice:LiveIdleTimeoutSeconds", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "45" },
                    { new Guid("00000000-0000-0000-0000-000000000037"), "Số lần cảnh báo lạc đề tối đa trước khi ngắt phiên phỏng vấn Live (1-5)", "Practice:LiveMaxOffTopicStrikes", new DateTime(2026, 1, 1, 0, 0, 0, 0, DateTimeKind.Utc), "2" }
                });

            migrationBuilder.CreateIndex(
                name: "ix_practice_sessions_student_course_mode_started",
                table: "practice_sessions",
                columns: new[] { "student_id", "course_id", "practice_mode", "started_at" });

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_duration",
                table: "practice_sessions",
                sql: "live_duration_seconds IS NULL OR live_duration_seconds >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_fields",
                table: "practice_sessions",
                sql: "(practice_mode = 'live_voice') OR (live_persona IS NULL AND live_duration_seconds IS NULL AND live_termination_reason IS NULL AND live_transcript_json IS NULL AND live_off_topic_strikes = 0 AND live_quota_refunded = false)");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_persona",
                table: "practice_sessions",
                sql: "live_persona IS NULL OR live_persona IN ('se_tech_lead', 'se_client', 'ent_examiner')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_strikes",
                table: "practice_sessions",
                sql: "live_off_topic_strikes >= 0");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_live_termination",
                table: "practice_sessions",
                sql: "live_termination_reason IS NULL OR live_termination_reason IN ('completed_by_student', 'time_limit_reached', 'idle_timeout', 'off_topic_terminated', 'prompt_injection_terminated', 'aborted', 'connection_lost')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_mode",
                table: "practice_sessions",
                sql: "practice_mode IN ('per_question', 'full_session', 'live_voice')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_courses_max_live_practice_per_day",
                table: "courses",
                sql: "max_live_practice_per_day IS NULL OR (max_live_practice_per_day >= 0 AND max_live_practice_per_day <= 20)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_practice_sessions_student_course_mode_started",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_duration",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_fields",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_persona",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_strikes",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_live_termination",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_practice_sessions_mode",
                table: "practice_sessions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_courses_max_live_practice_per_day",
                table: "courses");

            migrationBuilder.DeleteData(
                table: "system_configs",
                keyColumn: "id",
                keyValue: new Guid("00000000-0000-0000-0000-000000000033"));

            migrationBuilder.DeleteData(
                table: "system_configs",
                keyColumn: "id",
                keyValue: new Guid("00000000-0000-0000-0000-000000000034"));

            migrationBuilder.DeleteData(
                table: "system_configs",
                keyColumn: "id",
                keyValue: new Guid("00000000-0000-0000-0000-000000000035"));

            migrationBuilder.DeleteData(
                table: "system_configs",
                keyColumn: "id",
                keyValue: new Guid("00000000-0000-0000-0000-000000000036"));

            migrationBuilder.DeleteData(
                table: "system_configs",
                keyColumn: "id",
                keyValue: new Guid("00000000-0000-0000-0000-000000000037"));

            migrationBuilder.DropColumn(
                name: "live_duration_seconds",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "live_off_topic_strikes",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "live_persona",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "live_quota_refunded",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "live_termination_reason",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "live_transcript_json",
                table: "practice_sessions");

            migrationBuilder.DropColumn(
                name: "max_live_practice_per_day",
                table: "courses");

            migrationBuilder.AddCheckConstraint(
                name: "ck_practice_sessions_mode",
                table: "practice_sessions",
                sql: "practice_mode IN ('per_question', 'full_session')");
        }
    }
}
