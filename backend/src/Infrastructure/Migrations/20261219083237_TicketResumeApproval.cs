using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class TicketResumeApproval : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "compensated_seconds",
                table: "student_exam_tickets",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<string>(
                name: "resume_state",
                table: "student_exam_tickets",
                type: "character varying(24)",
                maxLength: 24,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "CompensationSeconds",
                table: "exam_recovery_incidents",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.CreateIndex(
                name: "IX_exam_recovery_incidents_TicketId",
                table: "exam_recovery_incidents",
                column: "TicketId",
                unique: true,
                filter: "\"Kind\" = 'SESSION_INTERRUPTED' AND \"Status\" IN ('OPEN','FORWARDED','APPROVED')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_exam_recovery_incidents_TicketId",
                table: "exam_recovery_incidents");

            migrationBuilder.DropColumn(
                name: "compensated_seconds",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "resume_state",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "CompensationSeconds",
                table: "exam_recovery_incidents");
        }
    }
}
