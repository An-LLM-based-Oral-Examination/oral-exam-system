using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20261222143000_FollowUpVoiceWait")]
public sealed class FollowUpVoiceWait : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => SetLimit(migrationBuilder, 27);

    // Refuse rollback if existing receipts exceed the old cap. Never truncate verified time.
    protected override void Down(MigrationBuilder migrationBuilder) => SetLimit(migrationBuilder, 15);

    private static void SetLimit(MigrationBuilder builder, int seconds)
    {
        const string name = "ck_exam_question_submissions_follow_up_compensated_seconds";
        const string table = "exam_question_submissions";
        builder.DropCheckConstraint(name, table);
        builder.AddCheckConstraint(name, table, $"follow_up_compensated_seconds >= 0 AND follow_up_compensated_seconds <= {seconds}");
    }
}
