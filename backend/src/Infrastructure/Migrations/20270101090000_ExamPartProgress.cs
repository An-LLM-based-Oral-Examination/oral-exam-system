using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20270101090000_ExamPartProgress")]
public sealed class ExamPartProgress : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<int>("closed_part_count", "mock_exam_sessions", nullable: true);
        migrationBuilder.AddColumn<int>("closed_part_count", "in_class_shift_participants", nullable: true);
        migrationBuilder.AddColumn<System.DateTime>("part_clock_start", "in_class_shift_participants", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("closed_part_count", "mock_exam_sessions");
        migrationBuilder.DropColumn("closed_part_count", "in_class_shift_participants");
        migrationBuilder.DropColumn("part_clock_start", "in_class_shift_participants");
    }
}
