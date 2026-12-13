using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddShiftKioskPolicyColumns : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets");

            migrationBuilder.AddColumn<bool>(
                name: "allow_multiple_displays",
                table: "real_exam_session_shifts",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<bool>(
                name: "enforce_unique_device",
                table: "real_exam_session_shifts",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<bool>(
                name: "enable_keyboard_lockdown",
                table: "real_exam_session_shifts",
                type: "boolean",
                nullable: false,
                defaultValue: true);

            migrationBuilder.AddColumn<string>(
                name: "extension_settings_json",
                table: "real_exam_session_shifts",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "policy_version",
                table: "real_exam_session_shifts",
                type: "integer",
                nullable: false,
                defaultValue: 1);

            migrationBuilder.Sql(
                """
                UPDATE real_exam_session_shifts AS shift
                SET allow_multiple_displays = TRUE
                FROM system_configs AS config
                WHERE config.key = 'OfficialExam:' || replace(shift.id::text, '-', '') || ':AllowMultipleDisplays'
                  AND lower(config.value) = 'true';
                """);

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "device_id" },
                unique: true,
                filter: "device_id IS NOT NULL AND status IN ('SCHEDULED', 'IN_PROGRESS')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "allow_multiple_displays",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "enforce_unique_device",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "enable_keyboard_lockdown",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "extension_settings_json",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "policy_version",
                table: "real_exam_session_shifts");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "device_id" },
                unique: true,
                filter: "device_id IS NOT NULL");
        }
    }
}
