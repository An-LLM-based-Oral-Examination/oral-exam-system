using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddSlotPresentationRules : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "item_groups_json",
                table: "exam_structure_slots",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "roleplay_rules_json",
                table: "exam_structure_slots",
                type: "jsonb",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "item_groups_json",
                table: "exam_structure_slots");

            migrationBuilder.DropColumn(
                name: "roleplay_rules_json",
                table: "exam_structure_slots");
        }
    }
}
