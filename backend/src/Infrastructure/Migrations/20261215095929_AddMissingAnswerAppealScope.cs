using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddMissingAnswerAppealScope : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<Guid>(
                name: "target_item_id",
                table: "appeal_requests",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "target_question_id",
                table: "appeal_requests",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_appeal_requests_scope",
                table: "appeal_requests",
                sql: "(target_item_id IS NULL OR target_question_id IS NOT NULL) AND (target_question_id IS NULL OR submission_id IS NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_appeal_requests_scope",
                table: "appeal_requests");

            migrationBuilder.DropColumn(
                name: "target_item_id",
                table: "appeal_requests");

            migrationBuilder.DropColumn(
                name: "target_question_id",
                table: "appeal_requests");
        }
    }
}
