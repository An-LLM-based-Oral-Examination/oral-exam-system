using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20261226110000_RemovePracticeSections")]
public sealed class RemovePracticeSections : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Practice no longer maps this column. Keep existing data during Expand.
    }

    // Earlier deployments of this migration may already have dropped the column.
    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql("ALTER TABLE practice_sessions ADD COLUMN IF NOT EXISTS result_sections jsonb;");
}
