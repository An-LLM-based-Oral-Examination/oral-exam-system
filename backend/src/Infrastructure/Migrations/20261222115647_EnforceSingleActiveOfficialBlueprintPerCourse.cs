using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class EnforceSingleActiveOfficialBlueprintPerCourse : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_exam_structures_course",
                table: "exam_structures");

            migrationBuilder.DropIndex(
                name: "uq_exam_structures_active_official_group",
                table: "exam_structures");

            migrationBuilder.Sql("""
                WITH ranked AS (
                    SELECT id,
                           ROW_NUMBER() OVER (
                               PARTITION BY course_id
                               ORDER BY created_at DESC, version DESC, id DESC
                           ) AS rn
                    FROM exam_structures
                    WHERE structure_kind = 'OFFICIAL' AND is_active = true
                )
                UPDATE exam_structures
                SET is_active = false
                WHERE id IN (SELECT id FROM ranked WHERE rn > 1);
                """);

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_active_official_course",
                table: "exam_structures",
                column: "course_id",
                unique: true,
                filter: "structure_kind = 'OFFICIAL' AND is_active = true");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_exam_structures_active_official_course",
                table: "exam_structures");

            migrationBuilder.CreateIndex(
                name: "ix_exam_structures_course",
                table: "exam_structures",
                column: "course_id");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_active_official_group",
                table: "exam_structures",
                columns: new[] { "course_id", "blueprint_group_id" },
                unique: true,
                filter: "structure_kind = 'OFFICIAL' AND is_active = true");
        }
    }
}
