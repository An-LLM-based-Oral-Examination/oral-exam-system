using System;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Features.Practice;

public class PracticeConstraintProbeStructureTests
{
    private const string BaselineMigrationId = "20261201144056_InitialCleanBaseline";
    private const string ExpectedFollowUpParentCheckSql =
        "(is_follow_up = false AND parent_answer_id IS NULL) OR (is_follow_up = true AND parent_answer_id IS NOT NULL)";

    private static string LoadBaselineMigrationSource()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(
                dir.FullName,
                "src",
                "Infrastructure",
                "Migrations",
                $"{BaselineMigrationId}.cs");
            if (File.Exists(candidate))
            {
                return File.ReadAllText(candidate);
            }

            dir = dir.Parent;
        }

        throw new FileNotFoundException($"Could not locate {BaselineMigrationId}.cs from {AppContext.BaseDirectory}.");
    }

    [Fact(DisplayName = "EF Model: PracticeAnswer định nghĩa chính xác CHECK ck_practice_answers_follow_up_parent và 2 partial unique index")]
    public void EfModel_PracticeAnswer_DeclaresExactFollowUpParentCheck_AndPartialUniqueIndexes()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseNpgsql("Host=localhost;Database=oral_exam_practice_probe_test;Username=postgres;Password=postgres")
            .Options;
        using var db = new OralExamDbContext(options);

        var designModel = db.GetService<IDesignTimeModel>().Model;
        var entity = designModel.FindEntityType(typeof(PracticeAnswer));
        entity.Should().NotBeNull();

        var checkConstraint = entity!.GetCheckConstraints()
            .SingleOrDefault(c => c.Name == "ck_practice_answers_follow_up_parent");
        checkConstraint.Should().NotBeNull();
        checkConstraint!.Sql.Should().Be(ExpectedFollowUpParentCheckSql);

        var indexes = entity!.GetIndexes().ToList();
        indexes.Should().Contain(idx =>
            idx.GetDatabaseName() == "uq_practice_answers_session_question_main"
            && idx.IsUnique
            && idx.GetFilter() == "is_follow_up = false AND parent_answer_id IS NULL");
        indexes.Should().Contain(idx =>
            idx.GetDatabaseName() == "uq_practice_answers_session_parent"
            && idx.IsUnique
            && idx.GetFilter() == "is_follow_up = true AND parent_answer_id IS NOT NULL");
    }

    [Fact(DisplayName = "InitialCleanBaseline: Khai báo nguyên vẹn ck_practice_answers_follow_up_parent và 2 partial unique index chống nộp trùng")]
    public void InitialCleanBaseline_DeclaresExactFollowUpParentCheck_AndPartialUniqueIndexes()
    {
        var baselineSource = LoadBaselineMigrationSource();

        baselineSource.Should().Contain(
            $"table.CheckConstraint(\"ck_practice_answers_follow_up_parent\", \"{ExpectedFollowUpParentCheckSql}\");");
        baselineSource.Should().Contain("name: \"uq_practice_answers_session_question_main\"");
        baselineSource.Should().Contain("filter: \"is_follow_up = false AND parent_answer_id IS NULL\"");
        baselineSource.Should().Contain("name: \"uq_practice_answers_session_parent\"");
        baselineSource.Should().Contain("filter: \"is_follow_up = true AND parent_answer_id IS NOT NULL\"");
    }

    [Fact(DisplayName = "PostgresSchemaReconciler: Các probe fail-closed cho practice_answers an toàn trên non-relational DbContext")]
    public async Task PracticeAnswersFailClosedProbes_NoOpSafely_OnInMemoryContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase($"practice-probe-{Guid.NewGuid():N}")
            .Options;
        await using var db = new OralExamDbContext(options);

        Func<Task> runProbes = async () =>
        {
            await PostgresSchemaReconciler.ValidatePracticeAnswersUniquePreflightAsync(db);
            await PostgresSchemaReconciler.VerifyPracticeAnswersUniqueConstraintsAsync(db);
        };

        await runProbes.Should().NotThrowAsync();
    }
}
