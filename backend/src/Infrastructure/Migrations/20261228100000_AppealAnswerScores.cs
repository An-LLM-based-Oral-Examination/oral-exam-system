using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20261228100000_AppealAnswerScores")]
public sealed class AppealAnswerScores : Migration
{
    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.DropColumn("answer_scores", "appeal_requests");

    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.AddColumn<string>("answer_scores", "appeal_requests", type: "jsonb", nullable: true);
}
