using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20261229140000_InClassSuspension")]
public sealed class InClassSuspension : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        ALTER TABLE in_class_shift_participants
          ADD COLUMN suspension_reason varchar(500),
          ADD COLUMN suspended_by uuid,
          ADD COLUMN suspended_at timestamptz,
          DROP CONSTRAINT ck_in_class_shift_participants_status,
          ADD CONSTRAINT ck_in_class_shift_participants_status CHECK (status IN ('JOINED','IN_PROGRESS','SUBMITTED','GRADED','FINALIZED','ABSENT','SUSPENDED')),
          ADD CONSTRAINT ck_in_class_suspension CHECK (
            (status = 'SUSPENDED' AND suspended_at IS NOT NULL AND suspended_by IS NOT NULL
             AND coalesce(trim(suspension_reason),'') <> '' AND total_final_score IS NOT DISTINCT FROM 0)
            OR (status <> 'SUSPENDED' AND suspended_at IS NULL AND suspended_by IS NULL AND suspension_reason IS NULL));
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        ALTER TABLE in_class_shift_participants
          DROP CONSTRAINT ck_in_class_suspension,
          DROP CONSTRAINT ck_in_class_shift_participants_status,
          ADD CONSTRAINT ck_in_class_shift_participants_status CHECK (status IN ('JOINED','IN_PROGRESS','SUBMITTED','GRADED','FINALIZED','ABSENT')),
          DROP COLUMN suspension_reason, DROP COLUMN suspended_by, DROP COLUMN suspended_at;
        """);
}
