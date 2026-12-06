using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddAssignedExamCode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "exam_code",
                table: "student_exam_tickets",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "uq_student_exam_tickets_exam_code",
                table: "student_exam_tickets",
                column: "exam_code",
                unique: true,
                filter: "exam_code IS NOT NULL");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_student_exam_tickets_exam_code",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "exam_code",
                table: "student_exam_tickets");
        }
    }
}
