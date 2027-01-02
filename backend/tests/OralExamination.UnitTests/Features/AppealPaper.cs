using OralExamination.Domain.Entities;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.UnitTests.Features;

internal static class AppealPaper
{
    public static void Assign(OralExamDbContext db, StudentExamTicket ticket, params Guid[] ids)
    {
        var session = db.OfficialExamSessions.Local.SingleOrDefault() ?? db.OfficialExamSessions.Single();
        var set = new ExamSet { SetCode = "APPEAL", CourseId = session.CourseId, StructureId = session.ExamStructureId ?? Guid.NewGuid() };
        foreach (var id in ids)
        {
            var question = db.ExamQuestions.Find(id) ?? new ExamQuestion { Id = id, Title = "Question", Content = "Prompt" };
            set.ExamSetQuestions.Add(new ExamSetQuestion { ExamQuestion = question, OrderIndex = set.ExamSetQuestions.Count + 1 });
        }
        ticket.SessionSet = new OfficialExamSessionSet
        {
            SessionId = session.Id, SemesterId = session.SemesterId, CourseId = set.CourseId,
            StructureId = set.StructureId, ExamSet = set
        };
        db.Add(ticket.SessionSet);
    }
}
