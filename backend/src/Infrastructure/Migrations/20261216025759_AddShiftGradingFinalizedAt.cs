using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddShiftGradingFinalizedAt : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "grading_finalized_at",
                table: "real_exam_session_shifts",
                type: "timestamp with time zone",
                nullable: true);

            // Only an explicit handoff is evidence of finalization, never individual locks.
            migrationBuilder.Sql("""
                UPDATE real_exam_session_shifts AS s
                SET grading_finalized_at = h.finalized_at
                FROM (
                    SELECT entity_id, MAX(created_at) AS finalized_at
                    FROM audit_logs
                    WHERE entity_name = 'real_exam_session_shifts'
                      AND action = 'SHIFT_GRADING_FINALIZED'
                    GROUP BY entity_id
                ) AS h
                WHERE s.id = h.entity_id;
                """);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "grading_finalized_at",
                table: "real_exam_session_shifts");
        }
    }
}
