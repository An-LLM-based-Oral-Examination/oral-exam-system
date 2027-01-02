using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20270101100000_ClozeAudio")]
public sealed class ClozeAudio : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.AddColumn<byte[]>("cloze_audio", "mock_exam_answers", nullable: true);
        migrationBuilder.AddColumn<byte[]>("cloze_audio", "in_class_exam_submissions", nullable: true);
    }

    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropColumn("cloze_audio", "mock_exam_answers");
        migrationBuilder.DropColumn("cloze_audio", "in_class_exam_submissions");
    }
}
