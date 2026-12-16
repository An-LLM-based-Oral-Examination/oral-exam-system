using API.Controllers.v1;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Infrastructure.Persistence;
using OralExamination.Infrastructure.Services;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

var key = Console.ReadLine()!.Trim();
var path = key.Split('/');
var examiner = new User { Email="examiner@example.invalid", FullName="Examiner", Role=UserRole.Lecturer };
var reviewer = new User { Email="reviewer@example.invalid", FullName="Reviewer", Role=UserRole.Lecturer };
var shift = new RealExamSessionShift { Id=Guid.Parse(path[1]), SessionId=Guid.NewGuid(), RoomLab="Test", ShiftName="Check", ExaminerUserId=examiner.Id };
var ticket = new StudentExamTicket { Id=Guid.Parse(path[2]), ShiftId=shift.Id, StudentId=Guid.NewGuid(), SeatNumber=1, Status=ExamTicketStatus.Published };
var sub = new ExamQuestionSubmission { Id=Guid.NewGuid(), TicketId=ticket.Id, ExamQuestionId=Guid.NewGuid(), GradingStatus="audited", AudioObjectKey=key };
var appeal = new AppealRequest { TicketId=ticket.Id, StudentId=ticket.StudentId, SessionId=shift.SessionId, Reason="Waveform test", Status=AppealStatus.AssignedToLecturer, AssignedTo=reviewer.Id, SubmissionId=sub.Id };
var b = WebApplication.CreateBuilder();
b.Logging.ClearProviders();
b.WebHost.UseTestServer();
b.Services.AddControllers().AddApplicationPart(typeof(OfficialExamsController).Assembly);
b.Services.AddAuthentication();
b.Services.AddAuthorization();
b.Services.AddApplication();
b.Services.AddDbContext<OralExamDbContext>(o=>o.UseInMemoryDatabase("local", x=>x.EnableNullChecks(false)));
b.Services.AddScoped<IApplicationDbContext>(s=>s.GetRequiredService<OralExamDbContext>());
b.Services.AddSingleton<IStorageService,CloudflareR2StorageService>();
await using var app=b.Build();
using(var scope = app.Services.CreateScope()){
 var db=scope.ServiceProvider.GetRequiredService<OralExamDbContext>();
 db.AddRange(examiner,reviewer,shift,ticket,sub,appeal);
 await db.SaveChangesAsync();
}
app.Use(async (ctx,next)=>{
 var id=ctx.Request.Headers["X-Verify-Role"]=="audit"? examiner.Id : reviewer.Id;
 ctx.User=new ClaimsPrincipal(new ClaimsIdentity(new[]{new Claim("sub",id.ToString()),new Claim(ClaimTypes.Role,UserRole.Lecturer)},"InMemory"));
 await next();
});
app.UseAuthorization();
app.MapControllers();
await app.StartAsync();
using var client=app.GetTestClient();
var root=$"/api/v1/official-exams/tickets/{ticket.Id}/";
var urlResponse=await client.GetAsync(root+"audio-playback-url?submissionId="+sub.Id);
if(!urlResponse.IsSuccessStatusCode) throw new Exception("Failed to sign: "+(int)urlResponse.StatusCode);
var url=JsonDocument.Parse(await urlResponse.Content.ReadAsStringAsync()).RootElement.GetProperty("downloadUrl").GetString();
Console.WriteLine(JsonSerializer.Serialize(new {ticket=ticket.Id, sub=sub.Id, url}));
while(Console.ReadLine() is { } line){
 var req = JsonDocument.Parse(line).RootElement;
 var msg = new HttpRequestMessage(HttpMethod.Get,req.GetProperty("path").GetString());
 msg.Headers.Add("X-Verify-Role",req.GetProperty("role").GetString());
 using var res=await client.SendAsync(msg);
 Console.WriteLine(JsonSerializer.Serialize(new {status=(int)res.StatusCode,mime=res.Content.Headers.ContentType?.MediaType,noStore=res.Headers.CacheControl?.NoStore, data=Convert.ToBase64String(await res.Content.ReadAsByteArrayAsync())}));
}
