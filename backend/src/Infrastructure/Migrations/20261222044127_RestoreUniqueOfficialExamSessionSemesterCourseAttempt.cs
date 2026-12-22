using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class RestoreUniqueOfficialExamSessionSemesterCourseAttempt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_official_exam_sessions_semester_course_attempt",
                table: "official_exam_sessions");

            migrationBuilder.CreateIndex(
                name: "uq_official_exam_sessions_semester_course_attempt",
                table: "official_exam_sessions",
                columns: new[] { "semester_id", "course_id", "exam_attempt_type" },
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_official_exam_sessions_semester_course_attempt",
                table: "official_exam_sessions");

            migrationBuilder.CreateIndex(
                name: "ix_official_exam_sessions_semester_course_attempt",
                table: "official_exam_sessions",
                columns: new[] { "semester_id", "course_id", "exam_attempt_type" });
        }
    }
}
