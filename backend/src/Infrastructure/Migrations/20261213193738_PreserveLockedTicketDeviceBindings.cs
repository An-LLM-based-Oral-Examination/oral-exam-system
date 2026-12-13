using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class PreserveLockedTicketDeviceBindings : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "device_id" },
                unique: true,
                filter: "device_id IS NOT NULL AND status IN ('SCHEDULED', 'IN_PROGRESS', 'LOCKED')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_device",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "device_id" },
                unique: true,
                filter: "device_id IS NOT NULL AND status IN ('SCHEDULED', 'IN_PROGRESS')");
        }
    }
}
