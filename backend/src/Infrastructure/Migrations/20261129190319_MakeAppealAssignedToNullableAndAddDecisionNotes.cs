using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class MakeAppealAssignedToNullableAndAddDecisionNotes : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<Guid>(
                name: "assigned_to",
                table: "appeal_requests",
                type: "uuid",
                nullable: true,
                oldClrType: typeof(Guid),
                oldType: "uuid");

            migrationBuilder.AddColumn<string>(
                name: "decision_notes",
                table: "appeal_requests",
                type: "text",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("""
                DO $$
                BEGIN
                    IF EXISTS (SELECT 1 FROM appeal_requests WHERE assigned_to IS NULL) THEN
                        RAISE EXCEPTION 'Cannot rollback MakeAppealAssignedToNullableAndAddDecisionNotes while appeal_requests rows with assigned_to IS NULL exist.';
                    END IF;
                END $$;
                """);

            migrationBuilder.DropColumn(
                name: "decision_notes",
                table: "appeal_requests");

            migrationBuilder.AlterColumn<Guid>(
                name: "assigned_to",
                table: "appeal_requests",
                type: "uuid",
                nullable: false,
                oldClrType: typeof(Guid),
                oldType: "uuid",
                oldNullable: true);
        }
    }
}
