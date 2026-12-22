using System;
using System.Threading.Tasks;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Features.OfficialExams.Common;
using OralExamination.Domain.Entities;
using Xunit;

namespace OralExamination.UnitTests.Features.OfficialExams;

public partial class ResumeAndClozeTests
{
    [Theory]
    [InlineData(false, false, "INDIVIDUAL_ONLY")]
    [InlineData(true, true, "REVIEW_REQUIRED")]
    [InlineData(true, false, "")]
    public async Task BatchApproval_RechecksRiskUnderTicketLock_AndRetainsAudit(bool group, bool high, string error)
    {
        await using var db = CreateDb();
        var start = new DateTime(2026,12,20,9,0,0,DateTimeKind.Utc);
        var s = await SeedSessionTicketAsync(db,start,start.AddMinutes(30),start.AddMinutes(30),resumeState:"HOLD");
        var handler = new RecoveryHandler(db, new MutableTimeProvider(start.AddMinutes(3)));
        var incident = Guid.NewGuid();
        var reported = new IncidentReport(incident, "SESSION_INTERRUPTED", start.AddMinutes(2));
        (await handler.Handle(new RecoveryRequest(s.Student.Id,s.Ticket.Id,new SyncReport(0,reported),
            DeviceId:s.DeviceId,SessionToken:s.Token),default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new IncidentInbox(s.Officer.Id,Seen:incident),default)).IsSuccess.Should().BeFalse();
        var forward = new RecoveryDecision("FORWARD","Xác minh tại phòng"){BatchId=group?Guid.NewGuid():null};
        (await handler.Handle(new RecoveryRequest(s.Proctor.Id,incident,Decision:forward),default)).IsSuccess.Should().BeTrue();
        (await handler.Handle(new IncidentInbox(s.Proctor.Id),default)).IsSuccess.Should().BeFalse();
        (await handler.Handle(new IncidentInbox(s.Proctor.Id,Room:Guid.NewGuid()),default)).IsSuccess.Should().BeFalse();
        for(var i=0;i<2;i++)
            (await handler.Handle(new IncidentInbox(s.Officer.Id,Seen:incident),default)).IsSuccess.Should().BeTrue();
        (await db.AuditLogs.CountAsync(a=>a.EntityId==incident && a.Action=="INCIDENT_VIEWED")).Should().Be(1);
        if(high)
        {
            db.ExamAntiCheatLogs.Add(new ExamAntiCheatLog{TicketId=s.Ticket.Id,ShiftId=s.Shift.Id,
                StudentId=s.Student.Id,Severity="HIGH",EventType="UNAUTHORIZED_DEVICE",OccurredAt=start.AddMinutes(3)});
            await db.SaveChangesAsync();
        }
        var approve = new RecoveryRequest(s.Officer.Id,incident,Decision:new RecoveryDecision("APPROVE_RESUME","Sự cố chung"){BatchId=Guid.NewGuid()});
        (await handler.Handle(approve,default)).Error.Should().Be(error);
        s.Ticket.ResumeState.Should().Be(error==""?"RESUME_READY":"HOLD");
        (await handler.Handle(approve,default)).IsSuccess.Should().BeFalse();
        (await db.AuditLogs.CountAsync(a=>a.EntityId==incident && a.Action=="GROUP_APPROVED")).Should().Be(error==""?1:0);
    }
}
