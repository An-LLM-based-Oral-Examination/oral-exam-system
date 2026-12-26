using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Authentication;

namespace OralExamination.Infrastructure.Persistence;

public static partial class DevelopmentDataSeeder
{
    public static readonly Guid DepartmentHeadEntUserId = Guid.Parse("00000000-0000-0000-000b-000000000001");

    private static readonly ConcurrentDictionary<(string Password, string SeedKey), string> CachedTeamSyncHashes = new();

    private static readonly string[] TeamSyncEntCourseCodes =
        ["ENT001", "ENT104", "ENT203", "ENT303", "ENT403", "ENT503"];

    private static readonly string[] TeamSyncSeCourseCodes =
        ["PRN231", "SWT301", "SWR302", "SWD392"];

    private static readonly (int Index, string FullName)[] TeamSyncSeStudents =
    [
        (1, "Nguyen Van An"),
        (2, "Tran Thi Binh"),
        (3, "Le Minh Cuong"),
        (4, "Pham Thuy Dung"),
        (5, "Hoang Gia Dat"),
        (6, "Vu Ngoc Ha"),
        (7, "Dang Quoc Huy"),
        (8, "Bui Khanh Linh"),
        (9, "Do Thanh Long"),
        (10, "Ngo Phuong Mai"),
        (11, "Duong Minh Quan"),
        (12, "Ly Ngoc Anh"),
        (13, "Vo Thanh Tung"),
        (14, "Truong Bao Ngoc"),
        (15, "Phan Gia Khang"),
        (16, "Huynh Thao Nhi"),
        (17, "Mai Quoc Viet"),
        (18, "Cao Minh Thu"),
        (19, "Dinh Tuan Kiet"),
        (20, "Lam Phuong Uyen"),
        (21, "Ta Hoang Phuc"),
        (22, "Nguyen Khanh Vy"),
        (23, "Tran Duc Manh"),
        (24, "Le Quynh Nhu"),
        (25, "Pham Nhat Minh"),
        (26, "Hoang My Duyen"),
        (27, "Vu Trong Nghia")
    ];

    private static readonly (int Index, string FullName)[] TeamSyncEntStudents =
    [
        (1, "Nguyen Anh Tuan"),
        (2, "Tran Ngoc Linh"),
        (3, "Le Hoang Nam"),
        (4, "Pham Minh Thu"),
        (5, "Hoang Khanh Duy"),
        (6, "Vu Thao Vy"),
        (7, "Dang Tien Dat"),
        (8, "Bui Gia Han"),
        (9, "Do Duc Thinh"),
        (10, "Ngo Bao Tram"),
        (11, "Duong Thanh Binh"),
        (12, "Ly Minh Chau"),
        (13, "Vo Quoc Khanh"),
        (14, "Truong My Linh"),
        (15, "Phan Hoang Phuc"),
        (16, "Huynh Ngoc Mai"),
        (17, "Mai Gia Bao"),
        (18, "Cao Thao Nguyen"),
        (19, "Dinh Minh Khoa"),
        (20, "Lam Quynh Anh"),
        (21, "Ta Tuan Anh"),
        (22, "Nguyen Thuy Tien"),
        (23, "Tran Minh Quan"),
        (24, "Le Khanh Huyen"),
        (25, "Pham Gia Huy"),
        (26, "Hoang Phuong Nhi"),
        (27, "Vu Duc Long")
    ];

    private static readonly (int Index, string FullName)[] TeamSyncEntLecturers =
    [
        (1, "Nguyen Phuong Thao"),
        (2, "Tran Gia Huy"),
        (3, "Ly Minh Chau"),
        (4, "Pham Quoc Bao"),
        (5, "Vo Hoang Yen")
    ];

    private sealed record TeamSyncAccountSeed(
        Guid Id,
        string Username,
        string Email,
        string FullName,
        string Role,
        string Password,
        string? StudentCode = null);

    private static Guid MakeTeamSyncGuid(int group, int index) =>
        Guid.Parse($"00000000-0000-0000-000b-{group:D4}{index:D8}");

    private static string GetCachedSeedPasswordHash(string password, string seedKey) =>
        CachedTeamSyncHashes.GetOrAdd(
            (password, seedKey),
            static key => Pbkdf2PasswordHasher.HashForSeed(key.Password, key.SeedKey));

    internal static async Task EnsureTeamSyncAccountsAndPenUpgradeAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken)
    {
        var userByUsername = await UpsertTeamSyncAccountsAsync(context, cancellationToken);
        var headEntId = userByUsername.TryGetValue("headent", out var headEntUser)
            ? headEntUser.Id
            : DepartmentHeadEntUserId;

        await EnsureEntDepartmentHeadOwnershipAsync(context, headEntId, cancellationToken);
        await EnsureTeamSyncCourseLecturersAsync(context, userByUsername, headEntId, cancellationToken);
        await EnsureTeamSyncClassEnrollmentsAsync(context, userByUsername, cancellationToken);
        await EnsurePartOnlyBlueprintMetadataAsync(context, cancellationToken);
    }

    private static List<TeamSyncAccountSeed> BuildTeamSyncAccountSeeds()
    {
        var accounts = new List<TeamSyncAccountSeed>
        {
            new(DepartmentHeadEntUserId, "headent", "headent@fe.edu.vn", "Truong Bo Mon ENT", UserRole.DepartmentHead, "head@123"),
            new(MakeTeamSyncGuid(1, 1), "proctor1", "proctor1@fe.edu.vn", "Giam Thi 1", UserRole.Proctor, "proctor@123"),
            new(MakeTeamSyncGuid(1, 2), "proctor2", "proctor2@fe.edu.vn", "Giam Thi 2", UserRole.Proctor, "proctor@123"),
            new(MakeTeamSyncGuid(1, 3), "proctor3", "proctor3@fe.edu.vn", "Giam Thi 3", UserRole.Proctor, "proctor@123"),
            new(MakeTeamSyncGuid(2, 1), "lecturer1", "lecturer1@fe.edu.vn", "Giang Vien 1", UserRole.Lecturer, "lecturer@123"),
            new(MakeTeamSyncGuid(2, 5), "lecturer5", "lecturer5@fe.edu.vn", "Giang Vien 5", UserRole.Lecturer, "lecturer@123")
        };

        for (var i = 0; i < TeamSyncEntCourseCodes.Length; i++)
        {
            var code = TeamSyncEntCourseCodes[i];
            var suffix = code.ToLowerInvariant();
            var idx = i + 1;

            accounts.Add(new(
                MakeTeamSyncGuid(3, idx),
                $"giamthi{suffix}",
                $"giamthi{suffix}@fe.edu.vn",
                $"Giám thị {code}",
                UserRole.Proctor,
                "Giamthi@123"));

            accounts.Add(new(
                MakeTeamSyncGuid(3, 100 + idx),
                $"giamthi{suffix}re",
                $"giamthi{suffix}re@fe.edu.vn",
                $"Giám thị RE {code}",
                UserRole.Proctor,
                "Giamthi@123"));

            accounts.Add(new(
                MakeTeamSyncGuid(4, idx),
                $"giamkhao{suffix}",
                $"giamkhao{suffix}@fe.edu.vn",
                $"Giám khảo {code}",
                UserRole.Lecturer,
                "Giamkhao@123"));

            accounts.Add(new(
                MakeTeamSyncGuid(4, 100 + idx),
                $"giamkhao{suffix}re",
                $"giamkhao{suffix}re@fe.edu.vn",
                $"Giám khảo RE {code}",
                UserRole.Lecturer,
                "Giamkhao@123"));
        }

        foreach (var (index, fullName) in TeamSyncEntLecturers)
        {
            accounts.Add(new(
                MakeTeamSyncGuid(5, index),
                $"lecturer_ent{index}",
                $"lecturer.ent{index}@fe.edu.vn",
                fullName,
                UserRole.Lecturer,
                "lecturer@123"));
        }

        foreach (var (index, fullName) in TeamSyncSeStudents)
        {
            var studentCode = $"SE18{index:D4}";
            accounts.Add(new(
                MakeTeamSyncGuid(6, index),
                $"student{index}",
                $"student{index}@fpt.edu.vn",
                fullName,
                UserRole.Student,
                "student@123",
                studentCode));
        }

        foreach (var (index, fullName) in TeamSyncEntStudents)
        {
            var studentCode = $"EN18{index:D4}";
            accounts.Add(new(
                MakeTeamSyncGuid(7, index),
                $"student_ent{index}",
                $"student.ent{index}@fpt.edu.vn",
                fullName,
                UserRole.Student,
                "student@123",
                studentCode));
        }

        return accounts;
    }

    private static async Task<Dictionary<string, User>> UpsertTeamSyncAccountsAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken)
    {
        var seeds = BuildTeamSyncAccountSeeds();
        var existingUsers = await context.Users.ToListAsync(cancellationToken);
        var resolvedByUsername = new Dictionary<string, User>(StringComparer.OrdinalIgnoreCase);

        foreach (var seed in seeds)
        {
            var existing = existingUsers.FirstOrDefault(u =>
                u.Id == seed.Id
                || (!string.IsNullOrWhiteSpace(u.Email) && string.Equals(u.Email, seed.Email, StringComparison.OrdinalIgnoreCase))
                || (!string.IsNullOrWhiteSpace(u.Username) && string.Equals(u.Username, seed.Username, StringComparison.OrdinalIgnoreCase))
                || (!string.IsNullOrWhiteSpace(seed.StudentCode)
                    && !string.IsNullOrWhiteSpace(u.StudentCode)
                    && string.Equals(u.StudentCode, seed.StudentCode, StringComparison.OrdinalIgnoreCase)));

            if (existing is null)
            {
                var created = new User
                {
                    Id = seed.Id,
                    Email = seed.Email,
                    FullName = seed.FullName,
                    Username = seed.Username,
                    StudentCode = seed.StudentCode,
                    PasswordHash = GetCachedSeedPasswordHash(seed.Password, seed.StudentCode ?? seed.Username),
                    MustChangePassword = false,
                    Role = seed.Role,
                    IsActive = true,
                    CreatedAt = SeedTimestampUtc,
                    UpdatedAt = SeedTimestampUtc
                };
                context.Users.Add(created);
                existingUsers.Add(created);
                resolvedByUsername[seed.Username] = created;
            }
            else
            {
                existing.IsActive = true;
                existing.MustChangePassword = false;
                if (string.IsNullOrWhiteSpace(existing.Username)
                    && !existingUsers.Any(u => u.Id != existing.Id
                        && !string.IsNullOrWhiteSpace(u.Username)
                        && string.Equals(u.Username, seed.Username, StringComparison.OrdinalIgnoreCase)))
                {
                    existing.Username = seed.Username;
                }
                if (string.IsNullOrWhiteSpace(existing.FullName))
                {
                    existing.FullName = seed.FullName;
                }
                if (string.IsNullOrWhiteSpace(existing.StudentCode)
                    && !string.IsNullOrWhiteSpace(seed.StudentCode)
                    && !existingUsers.Any(u => u.Id != existing.Id
                        && !string.IsNullOrWhiteSpace(u.StudentCode)
                        && string.Equals(u.StudentCode, seed.StudentCode, StringComparison.OrdinalIgnoreCase)))
                {
                    existing.StudentCode = seed.StudentCode;
                }
                if (string.IsNullOrWhiteSpace(existing.PasswordHash))
                {
                    existing.PasswordHash = GetCachedSeedPasswordHash(seed.Password, seed.StudentCode ?? seed.Username);
                }

                resolvedByUsername[seed.Username] = existing;
            }
        }

        await context.SaveChangesAsync(cancellationToken);
        return resolvedByUsername;
    }

    private static async Task EnsureEntDepartmentHeadOwnershipAsync(
        OralExamDbContext context,
        Guid headEntId,
        CancellationToken cancellationToken)
    {
        var englishProgram = await context.AcademicPrograms
            .FirstOrDefaultAsync(p => p.Code == SpeechCourseLanguage.EnglishProgramCode, cancellationToken);
        if (englishProgram is not null)
        {
            englishProgram.DepartmentHeadUserId = headEntId;
            englishProgram.IsActive = true;
            englishProgram.UpdatedAt = SeedTimestampUtc;
        }

        var entCourses = await context.Courses
            .Where(c => TeamSyncEntCourseCodes.Contains(c.Code))
            .ToListAsync(cancellationToken);
        foreach (var course in entCourses)
        {
            course.DepartmentHeadUserId = headEntId;
            if (englishProgram is not null)
            {
                course.AcademicProgramId = englishProgram.Id;
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static async Task EnsureTeamSyncCourseLecturersAsync(
        OralExamDbContext context,
        Dictionary<string, User> userByUsername,
        Guid headEntId,
        CancellationToken cancellationToken)
    {
        var semester = await context.Semesters
            .FirstOrDefaultAsync(s => s.Id == SemesterFa26Id || s.Code == "FA26", cancellationToken);
        var semesterId = semester?.Id ?? SemesterFa26Id;

        var allTargetCodes = TeamSyncSeCourseCodes.Concat(TeamSyncEntCourseCodes).ToArray();
        var courses = await context.Courses
            .Where(c => allTargetCodes.Contains(c.Code))
            .ToListAsync(cancellationToken);
        var courseByCode = courses.ToDictionary(c => c.Code, StringComparer.OrdinalIgnoreCase);

        var offeringsByCourseId = (await context.CourseOfferings
            .Where(o => o.SemesterId == semesterId)
            .ToListAsync(cancellationToken))
            .ToDictionary(o => o.CourseId, o => o.Id);

        var existingAssignments = await context.CourseLecturers.ToListAsync(cancellationToken);

        var headSeUser = await context.Users.AsNoTracking()
            .FirstOrDefaultAsync(
                u => u.Id == DepartmentHeadUserId
                    || (u.Username != null && u.Username.ToLower() == "headse"),
                cancellationToken);
        var headSeId = headSeUser?.Id ?? DepartmentHeadUserId;

        void UpsertAssignment(Guid courseId, Guid lecturerUserId, Guid assignedByUserId)
        {
            offeringsByCourseId.TryGetValue(courseId, out var offeringId);
            var existing = existingAssignments.FirstOrDefault(cl =>
                cl.CourseId == courseId
                && cl.LecturerUserId == lecturerUserId
                && (cl.SemesterId == semesterId
                    || (offeringId != Guid.Empty && cl.CourseOfferingId == offeringId)));

            existing ??= existingAssignments.FirstOrDefault(cl =>
                cl.CourseId == courseId
                && cl.LecturerUserId == lecturerUserId
                && cl.SemesterId == null);

            if (existing is null)
            {
                var created = new CourseLecturer
                {
                    Id = Guid.NewGuid(),
                    CourseId = courseId,
                    CourseOfferingId = offeringId == Guid.Empty ? null : offeringId,
                    LecturerUserId = lecturerUserId,
                    AssignedByUserId = assignedByUserId,
                    SemesterId = semesterId,
                    AssignedAt = SeedTimestampUtc,
                    IsActive = true,
                    CreatedAt = SeedTimestampUtc,
                    UpdatedAt = SeedTimestampUtc
                };
                context.CourseLecturers.Add(created);
                existingAssignments.Add(created);
            }
            else
            {
                if (offeringId != Guid.Empty)
                {
                    existing.CourseOfferingId ??= offeringId;
                }
                existing.SemesterId ??= semesterId;
                existing.IsActive = true;
                existing.UpdatedAt = SeedTimestampUtc;
            }
        }

        // General SE lecturers (lecturer1, lecturer5) -> 4 SE courses
        foreach (var seCode in TeamSyncSeCourseCodes)
        {
            if (!courseByCode.TryGetValue(seCode, out var seCourse))
            {
                continue;
            }

            foreach (var username in new[] { "lecturer1", "lecturer5" })
            {
                if (userByUsername.TryGetValue(username, out var lecturer))
                {
                    UpsertAssignment(seCourse.Id, lecturer.Id, headSeId);
                }
            }
        }

        // General ENT lecturers (lecturer_ent1..5) + FE/RE ENT examiners -> 6 ENT courses
        foreach (var entCode in TeamSyncEntCourseCodes)
        {
            if (!courseByCode.TryGetValue(entCode, out var entCourse))
            {
                continue;
            }

            foreach (var (index, _) in TeamSyncEntLecturers)
            {
                if (userByUsername.TryGetValue($"lecturer_ent{index}", out var entLecturer))
                {
                    UpsertAssignment(entCourse.Id, entLecturer.Id, headEntId);
                }
            }

            var suffix = entCode.ToLowerInvariant();
            foreach (var examinerUsername in new[] { $"giamkhao{suffix}", $"giamkhao{suffix}re" })
            {
                if (userByUsername.TryGetValue(examinerUsername, out var examiner))
                {
                    UpsertAssignment(entCourse.Id, examiner.Id, headEntId);
                }
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static async Task EnsureTeamSyncClassEnrollmentsAsync(
        OralExamDbContext context,
        Dictionary<string, User> userByUsername,
        CancellationToken cancellationToken)
    {
        var activeClasses = await context.Classes
            .Where(c => c.IsActive)
            .ToListAsync(cancellationToken);

        var courses = await context.Courses
            .Where(c => TeamSyncSeCourseCodes.Contains(c.Code) || TeamSyncEntCourseCodes.Contains(c.Code))
            .ToListAsync(cancellationToken);
        var courseIdByCode = courses.ToDictionary(c => c.Code, c => c.Id, StringComparer.OrdinalIgnoreCase);

        var seClassPreferredIds = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase)
        {
            ["PRN231"] = ClassPrn231Id,
            ["SWT301"] = ClassSwt301Id,
            ["SWR302"] = ClassSwr302Id,
            ["SWD392"] = ClassSwd392Id
        };

        var entClassPreferredIds = new Dictionary<string, Guid>(StringComparer.OrdinalIgnoreCase)
        {
            ["ENT001"] = ClassEnt001Id,
            ["ENT104"] = ClassEnt104Id,
            ["ENT203"] = ClassEnt203Id,
            ["ENT303"] = ClassEnt303Id,
            ["ENT403"] = ClassEnt403Id,
            ["ENT503"] = ClassEnt503Id
        };

        Class? ResolveActiveClass(string courseCode, Dictionary<string, Guid> preferredMap)
        {
            if (preferredMap.TryGetValue(courseCode, out var preferredId))
            {
                var byId = activeClasses.FirstOrDefault(c => c.Id == preferredId);
                if (byId is not null)
                {
                    return byId;
                }
            }

            if (courseIdByCode.TryGetValue(courseCode, out var courseId))
            {
                return activeClasses.FirstOrDefault(c => c.CourseId == courseId);
            }

            return null;
        }

        var targetSeClasses = TeamSyncSeCourseCodes
            .Select(code => ResolveActiveClass(code, seClassPreferredIds))
            .Where(c => c is not null)
            .Cast<Class>()
            .ToList();

        var targetEntClasses = TeamSyncEntCourseCodes
            .Select(code => ResolveActiveClass(code, entClassPreferredIds))
            .Where(c => c is not null)
            .Cast<Class>()
            .ToList();

        var allTargetClassIds = targetSeClasses.Concat(targetEntClasses).Select(c => c.Id).Distinct().ToArray();
        if (allTargetClassIds.Length == 0)
        {
            return;
        }

        var existingEnrollments = await context.ClassEnrollments
            .Where(e => allTargetClassIds.Contains(e.ClassId))
            .ToListAsync(cancellationToken);
        var existingPairs = existingEnrollments
            .Select(e => (e.ClassId, e.StudentId))
            .ToHashSet();
        var enrolledCountByClass = existingEnrollments
            .Where(e => string.Equals(e.Status, "enrolled", StringComparison.OrdinalIgnoreCase))
            .GroupBy(e => e.ClassId)
            .ToDictionary(g => g.Key, g => g.Count());

        void EnrollStudent(Class targetClass, User student)
        {
            if (existingPairs.Add((targetClass.Id, student.Id)))
            {
                context.ClassEnrollments.Add(new ClassEnrollment
                {
                    Id = Guid.NewGuid(),
                    ClassId = targetClass.Id,
                    StudentId = student.Id,
                    EnrolledAt = SeedTimestampUtc,
                    Status = "enrolled",
                    JoinedViaCode = false,
                    JoinMethod = "assigned"
                });

                var newCount = enrolledCountByClass.GetValueOrDefault(targetClass.Id) + 1;
                enrolledCountByClass[targetClass.Id] = newCount;
                if (newCount > targetClass.MaxStudents)
                {
                    targetClass.MaxStudents = newCount;
                }
            }
        }

        foreach (var (index, _) in TeamSyncSeStudents)
        {
            if (!userByUsername.TryGetValue($"student{index}", out var student))
            {
                continue;
            }

            foreach (var seClass in targetSeClasses)
            {
                EnrollStudent(seClass, student);
            }
        }

        foreach (var (index, _) in TeamSyncEntStudents)
        {
            if (!userByUsername.TryGetValue($"student_ent{index}", out var student))
            {
                continue;
            }

            foreach (var entClass in targetEntClasses)
            {
                EnrollStudent(entClass, student);
            }
        }

        foreach (var cls in targetSeClasses.Concat(targetEntClasses).DistinctBy(c => c.Id))
        {
            var currentEnrolled = enrolledCountByClass.GetValueOrDefault(cls.Id);
            if (currentEnrolled > cls.MaxStudents)
            {
                cls.MaxStudents = currentEnrolled;
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    private static async Task EnsurePartOnlyBlueprintMetadataAsync(
        OralExamDbContext context,
        CancellationToken cancellationToken)
    {
        var allTargetCodes = TeamSyncSeCourseCodes.Concat(TeamSyncEntCourseCodes).ToArray();
        var courses = await context.Courses
            .Where(c => c.IsActive && allTargetCodes.Contains(c.Code))
            .ToListAsync(cancellationToken);
        if (courses.Count == 0)
        {
            return;
        }

        var courseById = courses.ToDictionary(c => c.Id);
        var courseIds = courses.Select(c => c.Id).ToArray();

        // 1. Làm sạch wording cũ nhắc tới đọc thầm 30s / 4 phút chuẩn bị trên mô tả loại câu ENT (giữ nguyên Code/Name/ArchetypeCode và tôn trọng tùy chỉnh TBM)
        var entCourseIds = courses
            .Where(c => c.Code.StartsWith("ENT", StringComparison.OrdinalIgnoreCase))
            .Select(c => c.Id)
            .ToHashSet();
        if (entCourseIds.Count > 0)
        {
            var entTypes = await context.CourseQuestionTypes
                .Where(qt => entCourseIds.Contains(qt.CourseId) && qt.IsActive && qt.Code != null)
                .ToListAsync(cancellationToken);
            foreach (var qt in entTypes)
            {
                var desc = qt.Description ?? string.Empty;
                var hasLegacyPrepWording =
                    desc.Contains("30s", StringComparison.OrdinalIgnoreCase)
                    || desc.Contains("30 giây", StringComparison.OrdinalIgnoreCase)
                    || desc.Contains("4 phút chuẩn bị", StringComparison.OrdinalIgnoreCase);
                if (!hasLegacyPrepWording)
                {
                    continue;
                }

                var updatedDesc = qt.Code!.ToUpperInvariant() switch
                {
                    "READ_ALOUD_CLOZE" => "Hoàn thành 5 từ khuyết theo chữ cái đầu trong đoạn văn ngắn rồi bấm Micro đọc số thứ tự kèm từ đã điền (ví dụ: \"one [word], two [word]...\").",
                    "READING_MULTI_ORAL" => "Đọc bài đọc học thuật (giữ nguyên văn bản trên màn hình) và trả lời miệng ngắn gọn 3 câu hỏi con.",
                    "LISTENING_SPEAKING" => "Đọc thông báo ngắn, nghe hội thoại R2 riêng tư tối đa 2 lượt kèm bảng nháp và trả lời miệng các câu hỏi con.",
                    "ORAL_REPRODUCTION" => "Ẩn bài viết Part 3 và trình bày miệng 1 ưu điểm hoặc nhược điểm đã viết (đối chiếu chéo với Part 3).",
                    "AI_ROLEPLAY" => "Đọc thẻ tình huống (Cue Card) rồi giao tiếp đóng vai với giám khảo AI kèm tối đa 2 lượt hỏi đáp mở rộng.",
                    "CUE_CARD_MULTI" => "Thẻ chủ đề / tình huống PEN kèm bảng nháp và chuỗi câu hỏi gợi ý trả lời miệng.",
                    _ => desc
                };

                if (!string.Equals(desc, updatedDesc, StringComparison.Ordinal))
                {
                    qt.Description = updatedDesc;
                    qt.UpdatedAt = SeedTimestampUtc;
                }
            }
        }

        // 2. Backfill metadata Part-only v2.1 CHỈ cho các khung đề OFFICIAL do Seeder khởi tạo và CHƯA bị tham chiếu
        //    (bảo vệ tuyệt đối khung đề tùy chỉnh của TBM và tuân thủ ExamPaperProtection / OneWayLock)
        var seederOwnedStructureIds = new HashSet<Guid>
        {
            StructurePrn231Id,
            StructurePrn231V41Id,
            StructurePrn231SeV3Id,
            StructureSwd392SeV1Id,
            StructureSwr302SeV1Id,
            StructureSwt301SeV1Id,
            StructureEnt001Id,
            StructureEnt104Id,
            StructureEnt203Id,
            StructureEnt303Id,
            StructureEnt403Id,
            StructureEnt503Id
        };

        var activeOfficialStructures = await context.ExamStructures
            .Include(s => s.Sections)
                .ThenInclude(sec => sec.Slots)
            .AsSplitQuery()
            .Where(s => courseIds.Contains(s.CourseId)
                && seederOwnedStructureIds.Contains(s.Id)
                && s.StructureKind == ExamStructureKind.Official
                && s.IsActive)
            .ToListAsync(cancellationToken);

        var candidateStructureIds = activeOfficialStructures.Select(s => s.Id).ToArray();
        if (candidateStructureIds.Length > 0)
        {
            var referencedIds = new HashSet<Guid>();

            foreach (var id in await context.ExamSets.AsNoTracking()
                .Where(s => candidateStructureIds.Contains(s.StructureId) && !s.IsSampleSet && (s.IsActive || s.SessionSets.Any()))
                .Select(s => s.StructureId)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var id in await context.OfficialExamSessionSets.AsNoTracking()
                .Where(ss => candidateStructureIds.Contains(ss.StructureId))
                .Select(ss => ss.StructureId)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var id in await context.OfficialExamSessions.AsNoTracking()
                .Where(os => os.ExamStructureId.HasValue && candidateStructureIds.Contains(os.ExamStructureId.Value))
                .Select(os => os.ExamStructureId!.Value)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var id in await context.ExamAuthoringAssignments.AsNoTracking()
                .Where(a => candidateStructureIds.Contains(a.StructureId))
                .Select(a => a.StructureId)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var id in await context.ExamSetQuestions.AsNoTracking()
                .Where(esq => esq.StructureSlotId.HasValue && esq.StructureSlot != null && candidateStructureIds.Contains(esq.StructureSlot.StructureId))
                .Select(esq => esq.StructureSlot!.StructureId)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var id in await context.TicketSectionStates.AsNoTracking()
                .Where(ts => ts.Section != null && candidateStructureIds.Contains(ts.Section.StructureId))
                .Select(ts => ts.Section!.StructureId)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var id in await context.TicketSlotStates.AsNoTracking()
                .Where(ts => ts.Slot != null && candidateStructureIds.Contains(ts.Slot.StructureId))
                .Select(ts => ts.Slot!.StructureId)
                .Distinct()
                .ToListAsync(cancellationToken))
            {
                referencedIds.Add(id);
            }

            foreach (var structure in activeOfficialStructures)
            {
                if (referencedIds.Contains(structure.Id)
                    || !courseById.TryGetValue(structure.CourseId, out var course))
                {
                    continue;
                }

                var isSeCourse = TeamSyncSeCourseCodes.Contains(course.Code, StringComparer.OrdinalIgnoreCase);
                var isEntCourse = course.Code.StartsWith("ENT", StringComparison.OrdinalIgnoreCase);

                foreach (var section in structure.Sections)
                {
                    section.HasStrictSlotTimers = false;
                    section.AllowSlotCarryOver = false;

                    if (isSeCourse)
                    {
                        if (string.IsNullOrWhiteSpace(section.ScoringRuleNotes))
                        {
                            section.ScoringRuleNotes = section.OrderIndex switch
                            {
                                1 => SeSection1ScoringRuleNotes,
                                2 => SeSection2ScoringRuleNotes,
                                _ => section.ScoringRuleNotes
                            };
                        }

                        if (string.IsNullOrWhiteSpace(section.AuthoringGuidelineNotes))
                        {
                            section.AuthoringGuidelineNotes = section.OrderIndex switch
                            {
                                1 => SeSection1AuthoringGuidelineNotes,
                                2 => SeSection2AuthoringGuidelineNotes,
                                _ => section.AuthoringGuidelineNotes
                            };
                        }
                    }
                    else if (isEntCourse)
                    {
                        if (string.IsNullOrWhiteSpace(section.ScoringRuleNotes))
                        {
                            section.ScoringRuleNotes = section.OrderIndex switch
                            {
                                1 => EntSection1ScoringRuleNotes,
                                2 => EntSection2ScoringRuleNotes,
                                3 => EntSection3ScoringRuleNotes,
                                4 => EntSection4ScoringRuleNotes,
                                _ => section.ScoringRuleNotes
                            };
                        }

                        if (string.IsNullOrWhiteSpace(section.AuthoringGuidelineNotes))
                        {
                            section.AuthoringGuidelineNotes = section.OrderIndex switch
                            {
                                1 => EntSection1AuthoringGuidelineNotes,
                                2 => EntSection2AuthoringGuidelineNotes,
                                3 => EntSection3AuthoringGuidelineNotes,
                                4 => EntSection4AuthoringGuidelineNotes,
                                _ => section.AuthoringGuidelineNotes
                            };
                        }
                    }

                    foreach (var slot in section.Slots)
                    {
                        slot.PrepSeconds = null;
                        slot.DurationSeconds = null;

                        if (isSeCourse)
                        {
                            if (string.IsNullOrWhiteSpace(slot.ScoringRuleNotes))
                            {
                                slot.ScoringRuleNotes = (section.OrderIndex, slot.SlotOrderInSection) switch
                                {
                                    (1, 1) => SeSlot1ScoringRuleNotes,
                                    (1, 2) => SeSlot2ScoringRuleNotes,
                                    (2, 1) => SeSlot3ScoringRuleNotes,
                                    (2, 2) => SeSlot4ScoringRuleNotes,
                                    _ => slot.ScoringRuleNotes
                                };
                            }

                            if (string.IsNullOrWhiteSpace(slot.AuthoringGuidelineNotes))
                            {
                                slot.AuthoringGuidelineNotes = (section.OrderIndex, slot.SlotOrderInSection) switch
                                {
                                    (1, 1) => SeSlot1AuthoringGuidelineNotes,
                                    (1, 2) => SeSlot2AuthoringGuidelineNotes,
                                    (2, 1) => SeSlot3AuthoringGuidelineNotes,
                                    (2, 2) => SeSlot4AuthoringGuidelineNotes,
                                    _ => slot.AuthoringGuidelineNotes
                                };
                            }
                        }
                    }
                }
            }
        }

        await context.SaveChangesAsync(cancellationToken);
    }

    internal const string SeSection1ScoringRuleNotes =
        "Chấm vấn đáp trực tiếp theo barem 3 tiêu chí thang 10.00 (Độ chính xác kiến thức chuyên môn 4.00đ, Phân tích nguyên nhân & đánh đổi kỹ thuật 3.50đ, Áp dụng thực tế & diễn đạt mạch lạc 2.50đ). Thí sinh trả lời trực tiếp bằng giọng nói (VoiceOnly) và tự do phân bổ thời gian giữa các câu trong Phần.";

    internal const string SeSection1AuthoringGuidelineNotes =
        "Gồm 2 câu hỏi lý thuyết nền tảng (Slot 1 Easy/Understand 2.00đ; Slot 2 Medium/Apply 2.00đ). Đáp án mẫu dài tối thiểu 50 ký tự, nêu rõ cơ chế cốt lõi và từ khóa kỹ thuật cần kiểm tra.";

    internal const string SeSection2ScoringRuleNotes =
        "Chấm vấn đáp tình huống thực tế và bài tự luận kỹ thuật theo barem thang 10.00. Câu tình huống có tối đa 2 lượt hỏi phụ (Follow-up) để đào sâu năng lực phân tích; bài tự luận chấm trực tiếp theo tiêu chí kỹ thuật.";

    internal const string SeSection2AuthoringGuidelineNotes =
        "Gồm Slot 1 tình huống phân tích chuyên sâu (Hard/Analyze 3.00đ, bật Follow-up tối đa 2 lượt) và Slot 2 tự luận kỹ thuật (Medium/Evaluate 3.00đ, độ dài 150–300 từ).";

    internal const string SeSlot1ScoringRuleNotes =
        "Kiểm tra hiểu biết bản chất khái niệm và nguyên lý nền tảng (2.00đ).";

    internal const string SeSlot1AuthoringGuidelineNotes =
        "Soạn câu hỏi lý thuyết trọng tâm (Easy/Understand), gắn đúng CLO của môn học.";

    internal const string SeSlot2ScoringRuleNotes =
        "Kiểm tra khả năng vận dụng kiến thức vào tình huống kỹ thuật chuẩn (2.00đ).";

    internal const string SeSlot2AuthoringGuidelineNotes =
        "Soạn câu hỏi vận dụng kiến thức chuẩn (Medium/Apply), có ví dụ đối chiếu cụ thể.";

    internal const string SeSlot3ScoringRuleNotes =
        "Phân tích nguyên nhân gốc, đánh đổi kiến trúc/kỹ thuật và phản biện trực tiếp qua tối đa 2 lượt AI Follow-up (3.00đ).";

    internal const string SeSlot3AuthoringGuidelineNotes =
        "Soạn tình huống kỹ thuật có chiều sâu phân tích/trade-off (Hard/Analyze) để AI khai thác tối đa 2 câu hỏi phụ.";

    internal const string SeSlot4ScoringRuleNotes =
        "Đánh giá bài viết kỹ thuật theo barem 3 tiêu chí thang 10.00 (đầy đủ yêu cầu chuyên môn, chiều sâu phân tích/so sánh và bố cục mạch lạc — 3.00đ).";

    internal const string SeSlot4AuthoringGuidelineNotes =
        "Soạn yêu cầu bài luận kỹ thuật (Medium/Evaluate, 150–300 từ) có tiêu chí đánh giá và đáp án mẫu rõ ràng.";

    private const string EntSection1ScoringRuleNotes =
        "Thí sinh chỉ cần bấm Micro đọc số thứ tự kèm từ đã điền (ví dụ: \"one [word], two [word], three [word], four [word], five [word]\"), không cần đọc lại cả đoạn văn. Bảng quy đổi 5 chỗ trống (1.0 / 0.5 / 0.0 mỗi chỗ trống, tổng tối đa 5.0đ quy đổi về thang 10.00): 1.0đ khi đúng từ mục tiêu và đủ âm cuối ngữ pháp (-s/-es/-ed); 0.5đ khi đúng gốc từ nhưng thiếu âm cuối hoặc sai dạng số ít/số nhiều/thì; 0.0đ khi sai từ hoặc bỏ trống.";

    private const string EntSection1AuthoringGuidelineNotes =
        "Tổng 10 chỗ trống phân bổ qua 2 đoạn văn (5 chỗ trống/đoạn). Difficulty mix chuẩn PEN: 3 easy, 4 average, 3 challenging. Đáp án mẫu bắt buộc giữ chuẩn [Key: (1) ..., (5) ...] ở cuối để hệ thống trích chính xác 5 từ mục tiêu cho Azure Speech Scripted Mode.";

    private const string EntSection2ScoringRuleNotes =
        "Chấm trả lời ngắn theo 2 tiêu chí trọng tâm: Độ chính xác nội dung theo bài đọc/băng nghe (7.0đ) và Phát âm & Diễn đạt rõ ràng (3.0đ, đối chiếu Azure Speech PA1). Cho phép thí sinh diễn đạt lại bằng ngôn từ tự nhiên miễn đúng ý chính.";

    private const string EntSection2AuthoringGuidelineNotes =
        "Bài 2.1 gồm 3 câu hỏi đọc hiểu; Bài 2.2 gồm 5 câu hỏi nghe hội thoại (tối đa 2 lượt nghe R2, bật sổ ghi chú). Mỗi câu con ghi rõ đáp án mong đợi ngắn gọn.";

    private const string EntSection3ScoringRuleNotes =
        "Chấm bài luận 2 đoạn văn (khoảng 150–180 từ) phân tích ưu điểm và nhược điểm theo 4 tiêu chí PEN Writing (Task Response, Coherence & Cohesion, Lexical Resource, Grammatical Range & Accuracy — mỗi tiêu chí 2.5đ). Phạt tỷ lệ nếu quá ngắn hoặc thiếu 1 vế ưu/nhược điểm.";

    private const string EntSection3AuthoringGuidelineNotes =
        "Chủ đề liên kết cùng mạch nội dung Part 2; yêu cầu rõ bố cục 2 đoạn văn ưu điểm – nhược điểm, độ dài mục tiêu 150–180 từ.";

    private const string EntSection4ScoringRuleNotes =
        "Chấm theo 5 tiêu chí Speaking PEN (Ideas & Content Development, Pronunciation, Grammar & Accuracy, Vocabulary & Lexical Resource, Fluency & Cohesion — mỗi tiêu chí 2.0đ), kết hợp báo cáo âm học Azure Speech PA1.";

    private const string EntSection4AuthoringGuidelineNotes =
        "Gồm 3 tác vụ nối tiếp: 4A tái hiện ý đã viết ở Part 3, 4B đóng vai theo Cue Card có AI hỏi phụ, 4C trả lời câu hỏi âm thanh mở rộng.";
}
