using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddBlueprintRubricsAndBandDescriptors : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "band_descriptors_json",
                table: "rubric_criteria",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "rubric_id",
                table: "exam_structure_slots",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "rubric_id",
                table: "exam_structure_sections",
                type: "uuid",
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "ix_exam_structure_slots_rubric",
                table: "exam_structure_slots",
                column: "rubric_id");

            migrationBuilder.CreateIndex(
                name: "ix_exam_structure_sections_rubric",
                table: "exam_structure_sections",
                column: "rubric_id");

            migrationBuilder.AddForeignKey(
                name: "FK_exam_structure_sections_rubrics_rubric_id",
                table: "exam_structure_sections",
                column: "rubric_id",
                principalTable: "rubrics",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);

            migrationBuilder.AddForeignKey(
                name: "FK_exam_structure_slots_rubrics_rubric_id",
                table: "exam_structure_slots",
                column: "rubric_id",
                principalTable: "rubrics",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_exam_structure_sections_rubrics_rubric_id",
                table: "exam_structure_sections");

            migrationBuilder.DropForeignKey(
                name: "FK_exam_structure_slots_rubrics_rubric_id",
                table: "exam_structure_slots");

            migrationBuilder.DropIndex(
                name: "ix_exam_structure_slots_rubric",
                table: "exam_structure_slots");

            migrationBuilder.DropIndex(
                name: "ix_exam_structure_sections_rubric",
                table: "exam_structure_sections");

            migrationBuilder.DropColumn(
                name: "band_descriptors_json",
                table: "rubric_criteria");

            migrationBuilder.DropColumn(
                name: "rubric_id",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "rubric_id",
                table: "exam_structure_sections");
        }
    }
}
