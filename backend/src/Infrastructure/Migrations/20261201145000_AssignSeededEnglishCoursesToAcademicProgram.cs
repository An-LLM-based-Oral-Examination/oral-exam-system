using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

/// <summary>
/// Idempotent data backfill: assign ENT* courses to the English academic program.
/// Must run after <c>InitialCleanBaseline</c> (creates academic_programs / courses).
/// </summary>
[DbContext(typeof(OralExamDbContext))]
[Migration("20261201145000_AssignSeededEnglishCoursesToAcademicProgram")]
public sealed class AssignSeededEnglishCoursesToAcademicProgram : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.Sql("""
            DO $assign_ent$
            BEGIN
                IF to_regclass('public.academic_programs') IS NULL
                   OR to_regclass('public.courses') IS NULL THEN
                    RETURN;
                END IF;

                INSERT INTO academic_programs (code, name, is_active)
                SELECT 'ENT', 'Chương trình Tiếng Anh', TRUE
                WHERE EXISTS (
                    SELECT 1 FROM courses
                    WHERE code IN ('ENT001', 'ENT104', 'ENT203', 'ENT303', 'ENT403', 'ENT503')
                      AND academic_program_id IS NULL
                )
                ON CONFLICT (code) DO NOTHING;

                UPDATE courses AS course
                SET academic_program_id = program.id
                FROM academic_programs AS program
                WHERE program.code = 'ENT'
                  AND course.code IN ('ENT001', 'ENT104', 'ENT203', 'ENT303', 'ENT403', 'ENT503')
                  AND course.academic_program_id IS NULL;
            END
            $assign_ent$;
            """);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Keep catalog assignments, which can also be made or edited by administrators.
    }
}
