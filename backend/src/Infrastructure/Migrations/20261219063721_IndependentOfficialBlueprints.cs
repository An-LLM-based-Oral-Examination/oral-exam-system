using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class IndependentOfficialBlueprints : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_exam_structures_active_official_course",
                table: "exam_structures");

            migrationBuilder.DropIndex(
                name: "uq_exam_structures_official_course_version",
                table: "exam_structures");

            migrationBuilder.AddColumn<Guid>(
                name: "blueprint_group_id",
                table: "exam_structures",
                type: "uuid",
                nullable: false,
                defaultValue: new Guid("00000000-0000-0000-0000-000000000000"));

            // Each legacy course had exactly one official version chain. Preserve every FK.
            migrationBuilder.Sql("""
                UPDATE exam_structures SET blueprint_group_id = course_id;
                UPDATE exam_sets SET is_active = FALSE WHERE is_sample_set AND is_active;
                """);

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

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_official_group_version",
                table: "exam_structures",
                columns: new[] { "course_id", "blueprint_group_id", "version" },
                unique: true,
                filter: "structure_kind = 'OFFICIAL'");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "ix_exam_structures_course",
                table: "exam_structures");

            migrationBuilder.DropIndex(
                name: "uq_exam_structures_active_official_group",
                table: "exam_structures");

            migrationBuilder.DropIndex(
                name: "uq_exam_structures_official_group_version",
                table: "exam_structures");

            migrationBuilder.DropColumn(
                name: "blueprint_group_id",
                table: "exam_structures");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_active_official_course",
                table: "exam_structures",
                column: "course_id",
                unique: true,
                filter: "structure_kind = 'OFFICIAL' AND is_active = true");

            migrationBuilder.CreateIndex(
                name: "uq_exam_structures_official_course_version",
                table: "exam_structures",
                columns: new[] { "course_id", "version" },
                unique: true,
                filter: "structure_kind = 'OFFICIAL'");
        }
    }
}
