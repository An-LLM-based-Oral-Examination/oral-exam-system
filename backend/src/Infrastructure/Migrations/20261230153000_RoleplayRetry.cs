using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20261230153000_RoleplayRetry")]
public sealed class RoleplayRetry : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        ALTER TABLE exam_question_submissions
            ADD COLUMN roleplay_retry_attempts integer NOT NULL DEFAULT 0 CHECK (roleplay_retry_attempts BETWEEN 0 AND 2),
            ADD COLUMN pending_roleplay_prompt text;
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM exam_question_submissions WHERE roleplay_retry_attempts > 0 OR pending_roleplay_prompt IS NOT NULL) THEN
                RAISE EXCEPTION 'Cannot discard saved Roleplay retry progress';
            END IF;
        END $$;
        ALTER TABLE exam_question_submissions DROP COLUMN pending_roleplay_prompt, DROP COLUMN roleplay_retry_attempts;
        """);
}
