using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;
using OralExamination.Infrastructure.Persistence;
using Xunit;

namespace OralExamination.UnitTests.Domain;

public class DomainEntitiesAndDbContextTests
{
    private OralExamDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<OralExamDbContext>()
            .UseInMemoryDatabase(databaseName: Guid.NewGuid().ToString())
            .Options;

        return new OralExamDbContext(options);
    }


    [Fact(DisplayName = "1. OralExamDbContext khởi tạo thành công và chứa đủ 60 thực thể trong Model")]
    public void DbContext_Must_Contain_Exactly_60_Entity_Types()
    {
        using var context = CreateDbContext();
        var entityTypes = context.Model.GetEntityTypes().ToList();

        entityTypes.Should().HaveCount(60,
            "the schema includes practice_question_items, in_class_shift_type_allocations, and in_class_shift_selected_questions");

        var expectedEntities = new[]
        {
            typeof(User),
            typeof(RefreshToken),
            typeof(Semester),
            typeof(AcademicProgram),
            typeof(Course),
            typeof(CourseOffering),
            typeof(CourseClo),
            typeof(CourseQuestionType),
            typeof(CourseLecturer),
            typeof(QuestionReviewRequest),
            typeof(QuestionReviewRequestItem),
            typeof(Class),
            typeof(ClassEnrollment),
            typeof(Rubric),
            typeof(RubricCriterion),
            typeof(PracticeQuestion),
            typeof(PracticeQuestionItem),
            typeof(ExamQuestion),
            typeof(ExamQuestionItem),
            typeof(PracticeSession),
            typeof(PracticeAnswer),
            typeof(AiEvaluation),
            typeof(AiEvaluationDetail),
            typeof(ExamStructure),
            typeof(ExamStructureSection),
            typeof(ExamStructureSlot),
            typeof(ExamAuthoringAssignment),
            typeof(ExamSet),
            typeof(ExamSetQuestion),
            typeof(OfficialExamSessionSet),
            typeof(TicketSectionState),
            typeof(TicketSlotState),
            typeof(KioskEmergencyExitChallenge),
            typeof(MockExamQuota),
            typeof(MockExamSession),
            typeof(MockExamAnswer),
            typeof(OfficialExamSession),
            typeof(OfficialExamCandidate),
            typeof(RealExamSessionShift),
            typeof(StudentExamTicket),
            typeof(ExamQuestionSubmission),
            typeof(PronunciationAssessment),
            typeof(ExamRecoveryIncident),
            typeof(RecordingTake),
            typeof(PendingRecordingDeletion),
            typeof(LecturerAudit),
            typeof(LecturerAuditDetail),
            typeof(AppealRequest),
            typeof(DeadLetterQueue),
            typeof(GradingJob),
            typeof(ExamAntiCheatLog),
            typeof(AuditLog),
            typeof(SystemConfig),
            typeof(InClassExamShift),
            typeof(InClassShiftTypeAllocation),
            typeof(InClassShiftSelectedQuestion),
            typeof(InClassShiftPassword),
            typeof(InClassShiftParticipant),
            typeof(InClassExamSubmission),
            typeof(Notification)
        };

        foreach (var type in expectedEntities)
        {
            var entity = context.Model.FindEntityType(type);
            entity.Should().NotBeNull($"Thực thể {type.Name} bắt buộc phải được đăng ký trong Model");
        }
    }

    [Fact(DisplayName = "2. 60 Entities ánh xạ chính xác 100% tên bảng PostgreSQL theo chuẩn snake_case")]
    public void Entities_Must_Map_To_Correct_Database_Tables()
    {
        using var context = CreateDbContext();

        var tableMap = new (Type EntityType, string ExpectedTable)[]
        {
            (typeof(User), "users"),
            (typeof(RefreshToken), "refresh_tokens"),
            (typeof(Semester), "semesters"),
            (typeof(AcademicProgram), "academic_programs"),
            (typeof(Course), "courses"),
            (typeof(CourseOffering), "course_offerings"),
            (typeof(CourseQuestionType), "course_question_types"),
            (typeof(CourseLecturer), "course_lecturers"),
            (typeof(QuestionReviewRequest), "question_review_requests"),
            (typeof(QuestionReviewRequestItem), "question_review_request_items"),
            (typeof(Class), "classes"),
            (typeof(ClassEnrollment), "class_enrollments"),
            (typeof(Rubric), "rubrics"),
            (typeof(RubricCriterion), "rubric_criteria"),
            (typeof(PracticeQuestion), "practice_questions"),
            (typeof(PracticeQuestionItem), "practice_question_items"),
            (typeof(ExamQuestion), "exam_questions"),
            (typeof(ExamQuestionItem), "exam_question_items"),
            (typeof(PracticeSession), "practice_sessions"),
            (typeof(PracticeAnswer), "practice_answers"),
            (typeof(AiEvaluation), "ai_evaluations"),
            (typeof(AiEvaluationDetail), "ai_evaluation_details"),
            (typeof(ExamStructure), "exam_structures"),
            (typeof(ExamStructureSection), "exam_structure_sections"),
            (typeof(ExamStructureSlot), "exam_structure_slots"),
            (typeof(ExamAuthoringAssignment), "exam_authoring_assignments"),
            (typeof(ExamSet), "exam_sets"),
            (typeof(ExamSetQuestion), "exam_set_questions"),
            (typeof(OfficialExamSessionSet), "official_exam_session_sets"),
            (typeof(TicketSectionState), "ticket_section_states"),
            (typeof(TicketSlotState), "ticket_slot_states"),
            (typeof(KioskEmergencyExitChallenge), "kiosk_emergency_exit_challenges"),
            (typeof(MockExamQuota), "mock_exam_quotas"),
            (typeof(MockExamSession), "mock_exam_sessions"),
            (typeof(MockExamAnswer), "mock_exam_answers"),
            (typeof(OfficialExamSession), "official_exam_sessions"),
            (typeof(OfficialExamCandidate), "official_exam_candidates"),
            (typeof(RealExamSessionShift), "real_exam_session_shifts"),
            (typeof(StudentExamTicket), "student_exam_tickets"),
            (typeof(ExamQuestionSubmission), "exam_question_submissions"),
            (typeof(PronunciationAssessment), "pronunciation_assessments"),
            (typeof(ExamRecoveryIncident), "exam_recovery_incidents"),
            (typeof(RecordingTake), "recording_takes"),
            (typeof(PendingRecordingDeletion), "pending_recording_deletions"),
            (typeof(LecturerAudit), "lecturer_audits"),
            (typeof(LecturerAuditDetail), "lecturer_audit_details"),
            (typeof(AppealRequest), "appeal_requests"),
            (typeof(DeadLetterQueue), "dead_letter_queues"),
            (typeof(GradingJob), "grading_jobs"),
            (typeof(CourseClo), "course_clos"),
            (typeof(ExamAntiCheatLog), "exam_anti_cheat_logs"),
            (typeof(AuditLog), "audit_logs"),
            (typeof(SystemConfig), "system_configs"),
            (typeof(InClassExamShift), "in_class_exam_shifts"),
            (typeof(InClassShiftTypeAllocation), "in_class_shift_type_allocations"),
            (typeof(InClassShiftSelectedQuestion), "in_class_shift_selected_questions"),
            (typeof(InClassShiftPassword), "in_class_shift_passwords"),
            (typeof(InClassShiftParticipant), "in_class_shift_participants"),
            (typeof(InClassExamSubmission), "in_class_exam_submissions"),
            (typeof(Notification), "notifications")
        };

        foreach (var (entityType, expectedTable) in tableMap)
        {
            var efEntity = context.Model.FindEntityType(entityType);
            efEntity.Should().NotBeNull();
            efEntity!.GetTableName().Should().Be(expectedTable, $"Entity {entityType.Name} phải ánh xạ bảng {expectedTable}");
        }
    }

    [Fact(DisplayName = "3. Ràng buộc bất biến Composite Unique Indexes trên các thực thể cốt lõi")]
    public void Core_Entities_Must_Configure_Composite_Unique_Indexes()
    {
        using var context = CreateDbContext();

        // 1. class_enrollments (class_id, student_id)
        var enrollmentType = context.Model.FindEntityType(typeof(ClassEnrollment))!;
        var enrollmentUnique = enrollmentType.GetIndexes().FirstOrDefault(i => i.IsUnique && i.Properties.Count == 2);
        enrollmentUnique.Should().NotBeNull("Mỗi sinh viên chỉ được ghi danh 1 lần vào mỗi lớp");

        // 2. exam_set_questions (exam_set_id, exam_question_id)
        var esqType = context.Model.FindEntityType(typeof(ExamSetQuestion))!;
        var esqUnique = esqType.GetIndexes().FirstOrDefault(i => i.IsUnique && i.Properties.Count == 2);
        esqUnique.Should().NotBeNull("Một câu hỏi không được trùng lặp trong cùng một bộ đề");

        // 3. mock_exam_quotas (student_id, course_id, quota_date)
        var quotaType = context.Model.FindEntityType(typeof(MockExamQuota))!;
        var quotaUnique = quotaType.GetIndexes().FirstOrDefault(i => i.IsUnique && i.Properties.Count == 3);
        quotaUnique.Should().NotBeNull("Mỗi sinh viên chỉ có 1 hạn ngạch mỗi môn theo ngày");

        // 4. student_exam_tickets (shift_id, seat_number) và (shift_id, student_id)
        var ticketType = context.Model.FindEntityType(typeof(StudentExamTicket))!;
        var ticketSeatUnique = ticketType.GetIndexes().FirstOrDefault(i => i.IsUnique && i.Properties.Any(p => p.Name == nameof(StudentExamTicket.SeatNumber)));
        ticketSeatUnique.Should().NotBeNull("Mỗi số máy tại kíp thi chỉ cấp cho duy nhất 1 thí sinh");

        // 5. exam_question_submissions: PG 16 NULLS NOT DISTINCT unique index + follow-up parent unique index
        var submissionType = context.Model.FindEntityType(typeof(ExamQuestionSubmission))!;
        var subUnique = submissionType.GetIndexes().FirstOrDefault(i => i.IsUnique && i.Properties.Count == 2);
        subUnique.Should().NotBeNull("Mỗi vé thi chỉ có 1 bản nộp duy nhất cho mỗi câu hỏi");
        var subNullsNotDistinct = submissionType.GetIndexes()
            .SingleOrDefault(i => i.GetDatabaseName() == "uq_exam_submissions_ticket_question_item_followup");
        subNullsNotDistinct.Should().NotBeNull();
        subNullsNotDistinct!.IsUnique.Should().BeTrue();
        subNullsNotDistinct.Properties.Should().HaveCount(4);
        subNullsNotDistinct.GetAreNullsDistinct().Should().BeFalse("PG 16 NULLS NOT DISTINCT bắt buộc trên exam_question_submissions");

        // 5b. exam_question_items: không chứa audio_url công khai trên exam_questions
        typeof(ExamQuestion).GetProperty("AudioUrl").Should().BeNull("Cấm lưu audio_url công khai trên ExamQuestion");
        context.Model.FindEntityType(typeof(ExamQuestion))!.FindProperty(nameof(ExamQuestion.AudioObjectKey))!
            .GetColumnName().Should().Be("audio_object_key");

        // 6. course_lecturers (course_id, lecturer_user_id, semester_id)
        var clType = context.Model.FindEntityType(typeof(CourseLecturer))!;
        var clUnique = clType.GetIndexes().FirstOrDefault(i => i.IsUnique && i.Properties.Count == 3);
        clUnique.Should().NotBeNull("Mỗi giảng viên chỉ được phân công 1 lần cho mỗi môn học trong học kỳ");

        var offeringLecturerUnique = clType.GetIndexes().SingleOrDefault(i =>
            i.IsUnique &&
            i.Properties.Select(p => p.Name).SequenceEqual(new[]
            {
                nameof(CourseLecturer.CourseOfferingId),
                nameof(CourseLecturer.LecturerUserId)
            }));
        offeringLecturerUnique.Should().NotBeNull(
            "mỗi giảng viên chỉ có một assignment trong cùng course offering");
    }

    [Fact(DisplayName = "4. Ràng buộc Check Constraints trong EF Core Code-First DbContext cho Rubric 10.0 và Quota thi thử động UsedCount >= 0")]
    public void DbContext_Must_Configure_Domain_Check_Constraints()
    {
        using var context = CreateDbContext();
        var model = context.GetService<IDesignTimeModel>().Model;

        // 1. Rubric TotalMaxScore = 10.0
        var rubricType = model.FindEntityType(typeof(Rubric))!;
        var rubricCheck = rubricType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_rubrics_total_score");
        rubricCheck.Should().NotBeNull("Rubric phải có Check Constraint ck_rubrics_total_score");
        rubricCheck!.Sql.Should().Be("total_max_score = 10.00");

        // 2. RubricCriterion MaxScore > 0 AND <= 10.0
        var criterionType = model.FindEntityType(typeof(RubricCriterion))!;
        var critCheck = criterionType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_rubric_criteria_score");
        critCheck.Should().NotBeNull("RubricCriterion phải có Check Constraint ck_rubric_criteria_score");
        critCheck!.Sql.Should().Be("max_score > 0 AND max_score <= 10.00");

        // 3. MockExamQuota UsedCount >= 0 (Hạn ngạch động theo môn)
        var quotaType = model.FindEntityType(typeof(MockExamQuota))!;
        var quotaCheck = quotaType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_mock_exam_quotas_count");
        quotaCheck.Should().NotBeNull("MockExamQuota phải có Check Constraint ck_mock_exam_quotas_count");
        quotaCheck!.Sql.Should().Be("used_count >= 0");

        // 4. StudentExamTicket Seat 1..40
        var ticketType = model.FindEntityType(typeof(StudentExamTicket))!;
        var ticketCheck = ticketType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_tickets_seat");
        ticketCheck.Should().NotBeNull("StudentExamTicket phải có Check Constraint ck_tickets_seat");
        ticketCheck!.Sql.Should().Be("seat_number >= 1 AND seat_number <= 40");

        // 5. DeadLetterQueue status, flow_type and managed_by_role check constraints
        var dlqType = model.FindEntityType(typeof(DeadLetterQueue))!;
        var dlqCheck = dlqType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_dlq_status");
        dlqCheck.Should().NotBeNull("DeadLetterQueue phải có Check Constraint ck_dlq_status");
        dlqCheck!.Sql.Should().Be("status IN ('pending', 'resolved', 'abandoned')");

        var dlqFlowCheck = dlqType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_dlq_flow_type");
        dlqFlowCheck.Should().NotBeNull("DeadLetterQueue phải có Check Constraint ck_dlq_flow_type");
        dlqFlowCheck!.Sql.Should().Be("flow_type IN ('PRACTICE', 'MOCK_EXAM', 'OFFICIAL_EXAM', 'IN_CLASS_EXAM')");

        var dlqRoleCheck = dlqType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_dlq_managed_role");
        dlqRoleCheck.Should().NotBeNull("DeadLetterQueue phải có Check Constraint ck_dlq_managed_role");
        dlqRoleCheck!.Sql.Should().Be("managed_by_role IN ('admin', 'examination_officer', 'lecturer')");

        // 5b. In-class exam shifts and submissions check constraints
        var inClassShiftType = model.FindEntityType(typeof(InClassExamShift))!;
        var inClassStatusCheck = inClassShiftType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_shifts_status");
        inClassStatusCheck.Should().NotBeNull();
        inClassStatusCheck!.Sql.Should().Be("status IN ('SCHEDULED', 'IN_PROGRESS', 'FINALIZED', 'CLOSED')");

        var inClassTimeCheck = inClassShiftType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_shifts_time");
        inClassTimeCheck.Should().NotBeNull();
        inClassTimeCheck!.Sql.Should().Be("end_time >= start_time");

        var inClassPoolCheck = inClassShiftType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_shifts_pool_mode");
        inClassPoolCheck.Should().NotBeNull();
        inClassPoolCheck!.Sql.Should().Be("question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL', 'QUESTION_TYPES')");

        var inClassTotalQCheck = inClassShiftType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_shifts_total_questions");
        inClassTotalQCheck.Should().NotBeNull();
        inClassTotalQCheck!.Sql.Should().Be("total_questions_per_student >= 1 AND total_questions_per_student <= 10");

        var inClassMaxFollowUpCheck = inClassShiftType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_shifts_max_followup");
        inClassMaxFollowUpCheck.Should().NotBeNull();
        inClassMaxFollowUpCheck!.Sql.Should().Be("max_follow_up_questions >= 0 AND max_follow_up_questions <= 5");

        var inClassDurationCheck = inClassShiftType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_shifts_exam_duration");
        inClassDurationCheck.Should().NotBeNull();
        inClassDurationCheck!.Sql.Should().Be("exam_duration_minutes IS NULL OR (exam_duration_minutes >= 1 AND exam_duration_minutes <= 60)");

        var inClassPartType = model.FindEntityType(typeof(InClassShiftParticipant))!;
        var inClassPartCheck = inClassPartType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_shift_participants_status");
        inClassPartCheck.Should().NotBeNull();
        inClassPartCheck!.Sql.Should().Be("status IN ('JOINED', 'IN_PROGRESS', 'SUBMITTED', 'GRADED', 'FINALIZED', 'ABSENT', 'SUSPENDED')");

        var inClassSubmType = model.FindEntityType(typeof(InClassExamSubmission))!;
        var inClassSubmCheck = inClassSubmType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_submissions_status");
        inClassSubmCheck.Should().NotBeNull();
        inClassSubmCheck!.Sql.Should().Be("status IN ('SUBMITTED', 'AI_GRADED', 'AUDITED')");

        var inClassSubmFollowUpCheck = inClassSubmType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_in_class_exam_submissions_followup_index");
        inClassSubmFollowUpCheck.Should().NotBeNull();
        inClassSubmFollowUpCheck!.Sql.Should().Be("follow_up_index >= 0 AND follow_up_index <= 5");

        var examQuestionType = model.FindEntityType(typeof(ExamQuestion))!;
        var examQuestionApprovalCheck = examQuestionType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_exam_questions_approval_status");
        examQuestionApprovalCheck.Should().NotBeNull();
        examQuestionApprovalCheck!.Sql.Should().Be("approval_status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'APPROVED', 'NEEDS_REVISION', 'REJECTED')");

        var examQuestionCurationCheck = examQuestionType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_exam_questions_bank_curation_status");
        examQuestionCurationCheck.Should().NotBeNull();
        examQuestionCurationCheck!.Sql.Should().Be("bank_curation_status IN ('BANK_READY', 'PENDING_CURATION', 'CURATED_INTO_BANK', 'EXCLUDED_FROM_BANK')");

        var practiceAnswerType = model.FindEntityType(typeof(PracticeAnswer))!;
        var practiceAnswerFollowUpCheck = practiceAnswerType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_practice_answers_follow_up_parent");
        practiceAnswerFollowUpCheck.Should().NotBeNull();
        practiceAnswerFollowUpCheck!.Sql.Should().Be("(is_follow_up = false AND parent_answer_id IS NULL) OR (is_follow_up = true AND parent_answer_id IS NOT NULL)");

        // 5c. Wave 2 M1 + M2 MF-04 check constraints (8 constraints)
        var officialSessionType = model.FindEntityType(typeof(OfficialExamSession))!;
        officialSessionType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_official_sessions_attempt_type")?.Sql
            .Should().Be("exam_attempt_type IN ('FE', 'RE')");

        var officialShiftType = model.FindEntityType(typeof(RealExamSessionShift))!;
        officialShiftType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_shifts_distinct_proctor_examiner")?.Sql
            .Should().Be("proctor_user_id IS NULL OR examiner_user_id IS NULL OR proctor_user_id <> examiner_user_id");
        officialShiftType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_shifts_certificate_hash_len")?.Sql
            .Should().Be("certificate_hash IS NULL OR length(certificate_hash) = 64");

        ticketType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_tickets_device_unlock_count")?.Sql
            .Should().Be("device_unlock_count >= 0");
        ticketType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_tickets_device_binding_consistency")?.Sql
            .Should().Be("(device_id IS NULL AND device_session_token_hash IS NULL) OR (device_id IS NOT NULL)");

        var examSubmissionType = model.FindEntityType(typeof(ExamQuestionSubmission))!;
        examSubmissionType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_exam_question_submissions_follow_up_index")?.Sql
            .Should().Be("follow_up_index >= 0 AND (follow_up_index <= 5 OR roleplay_response_mode IS NOT NULL)");
        examSubmissionType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_exam_question_submissions_follow_up_consistency")?.Sql
            .Should().Be("(is_follow_up = false AND parent_submission_id IS NULL AND follow_up_index = 0 AND follow_up_prompt IS NULL) OR (is_follow_up = true AND parent_submission_id IS NOT NULL AND follow_up_index >= 1 AND follow_up_prompt IS NOT NULL AND btrim(follow_up_prompt) <> '')");
        examSubmissionType.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_exam_question_submissions_transcript_edit_ratio")?.Sql
            .Should().Be("transcript_edit_ratio IS NULL OR (transcript_edit_ratio >= 0 AND transcript_edit_ratio <= 1)");

        // 6. Toàn bộ Check Constraints từ các bảng phải được cấu hình đầy đủ với SQL biểu thức hợp lệ
        var allCheckConstraints = model.GetEntityTypes()
            .SelectMany(e => e.GetCheckConstraints())
            .ToList();
        allCheckConstraints.Count.Should().Be(137, "the model includes the time-based roleplay constraint");
        var roleplay = model.FindEntityType(typeof(ExamQuestionSubmission))!.GetCheckConstraints()
            .Single(c => c.Name == "ck_exam_question_submissions_roleplay");
        roleplay.Sql.Should().Contain("roleplay_response_mode IS NULL")
            .And.Contain("'TEXT_ONLY','AUDIO_ONLY','AUDIO_AND_TEXT'")
            .And.Contain("'NOT_PLAYED','PLAYING','COMPLETED'");
        model.FindEntityType(typeof(PracticeSession))!.GetCheckConstraints()
            .Single(c => c.Name == "ck_practice_sessions_mode").Sql.Should().Contain("'live_voice'");
        model.FindEntityType(typeof(PracticeSession))!.GetCheckConstraints()
            .Single(c => c.Name == "ck_practice_sessions_live_fields").Sql.Should().Contain("live_quota_refunded = false");
        model.FindEntityType(typeof(Course))!.GetCheckConstraints()
            .Single(c => c.Name == "ck_courses_max_live_practice_per_day").Sql.Should().Contain("max_live_practice_per_day <= 20");
        model.FindEntityType(typeof(OfficialExamSession))!.GetCheckConstraints()
            .Single(c => c.Name == "ck_official_sessions_reuse").Sql.Should().Be("reuse_percent BETWEEN 10 AND 50");
        model.FindEntityType(typeof(TicketSlotState))!.GetCheckConstraints()
            .Single(c => c.Name == "ck_ticket_slot_states_machine").Sql.Should().Contain("allocated_seconds IS NOT NULL").And.Contain("allocated_seconds IS NULL");
        model.FindEntityType(typeof(ExamStructureSlot))!.FindProperty(nameof(ExamStructureSlot.KeepStimulusVisible))!
            .ValueGenerated.Should().Be(ValueGenerated.Never);
        allCheckConstraints.Should().OnlyContain(c => !string.IsNullOrWhiteSpace(c.Name) && !string.IsNullOrWhiteSpace(c.Sql));
    }

    [Fact(DisplayName = "5. Thực thể có thể lưu trữ và truy vấn in-memory mà không xung đột")]
    public void Entities_Can_Be_Added_And_Persisted_In_Memory()
    {
        using var context = CreateDbContext();

        var user = new User
        {
            Id = Guid.NewGuid(),
            Email = "reviewer_test@fpt.edu.vn",
            FullName = "Reviewer Test User",
            Role = "student",
            IsActive = true
        };

        var semester = new Semester
        {
            Id = Guid.NewGuid(),
            Code = "FA26",
            Name = "Fall 2026",
            StartDate = new DateOnly(2026, 9, 1),
            EndDate = new DateOnly(2026, 12, 31),
            IsActive = true
        };

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "PRN231",
            Name = "Building Cross-Platform Back-End Applications with .NET",
            Credits = 3,
            SemesterId = semester.Id,
            HasFollowUp = true,
            IsActive = true
        };

        context.Users.Add(user);
        context.Semesters.Add(semester);
        context.Courses.Add(course);
        context.SaveChanges();

        var retrievedCourse = context.Courses.FirstOrDefault(c => c.Code == "PRN231");
        retrievedCourse.Should().NotBeNull();
        retrievedCourse!.HasFollowUp.Should().BeTrue();
    }

    [Fact(DisplayName = "6. Khóa ngoại và Quan hệ điều hướng giữa các thực thể cốt lõi hợp lệ")]
    public void ForeignKeys_And_Navigations_Must_Be_Valid()
    {
        using var context = CreateDbContext();

        // Course -> Rubrics
        var courseType = context.Model.FindEntityType(typeof(Course))!;
        var rubricNav = courseType.FindNavigation(nameof(Course.Rubrics));
        rubricNav.Should().NotBeNull();
        rubricNav!.IsCollection.Should().BeTrue();

        // PracticeAnswer -> PracticeSession & PracticeQuestion
        var answerType = context.Model.FindEntityType(typeof(PracticeAnswer))!;
        var sessionNav = answerType.FindNavigation(nameof(PracticeAnswer.Session));
        sessionNav.Should().NotBeNull();

        // OfficialExamSession -> RealExamSessionShifts (Shifts)
        var officialSessionType = context.Model.FindEntityType(typeof(OfficialExamSession))!;
        var shiftsNav = officialSessionType.FindNavigation(nameof(OfficialExamSession.Shifts));
        shiftsNav.Should().NotBeNull();
        shiftsNav!.IsCollection.Should().BeTrue();

        // StudentExamTicket -> ExamQuestionSubmissions (Submissions)
        var ticketType = context.Model.FindEntityType(typeof(StudentExamTicket))!;
        var submissionsNav = ticketType.FindNavigation(nameof(StudentExamTicket.Submissions));
        submissionsNav.Should().NotBeNull();
        submissionsNav!.IsCollection.Should().BeTrue();

        var classOfferingForeignKey = context.Model.FindEntityType(typeof(Class))!
            .GetForeignKeys()
            .Single(fk => fk.Properties.Single().Name == nameof(Class.CourseOfferingId));
        classOfferingForeignKey.DeleteBehavior.Should().Be(DeleteBehavior.Restrict);

        var lecturerOfferingForeignKey = context.Model.FindEntityType(typeof(CourseLecturer))!
            .GetForeignKeys()
            .Single(fk => fk.Properties.Single().Name == nameof(CourseLecturer.CourseOfferingId));
        lecturerOfferingForeignKey.DeleteBehavior.Should().Be(DeleteBehavior.Restrict);
    }

    [Fact(DisplayName = "7. Dữ liệu mẫu (Seed Data) trong EF Core Code-First sử dụng 100% UUID hợp lệ theo chuẩn RFC 4122")]
    public void SeedData_Must_Only_Use_Valid_Hexadecimal_UUIDs()
    {
        using var context = CreateDbContext();
        var model = context.GetService<IDesignTimeModel>().Model;

        var entityTypes = model.GetEntityTypes();
        var seedGuids = new List<Guid>();

        foreach (var entityType in entityTypes)
        {
            var seedData = entityType.GetSeedData();
            foreach (var data in seedData)
            {
                foreach (var val in data.Values)
                {
                    if (val is Guid g)
                    {
                        seedGuids.Add(g);
                    }
                }
            }
        }

        seedGuids.Count.Should().BeGreaterThan(0, "EF Core Code-First Seed Data phải có chứa các giá trị UUID");

        foreach (var guid in seedGuids)
        {
            var uuidStr = guid.ToString();
            var isValid = Guid.TryParse(uuidStr, out _);
            isValid.Should().BeTrue($"Chuỗi UUID '{uuidStr}' trong EF Core Seed Data bắt buộc phải là số hex hợp lệ theo RFC 4122");
            guid.Should().NotBe(Guid.Empty, "UUID của dữ liệu mẫu không được là Guid.Empty");
        }
    }

    [Fact(DisplayName = "8. OralExamDbContext triển khai đúng chuẩn IApplicationDbContext cho Dependency Inversion")]
    public void OralExamDbContext_Must_Implement_IApplicationDbContext()
    {
        using var context = CreateDbContext();
        context.Should().BeAssignableTo<OralExamination.Application.Common.Interfaces.IApplicationDbContext>();

        var appDb = (OralExamination.Application.Common.Interfaces.IApplicationDbContext)context;
        appDb.Users.Should().NotBeNull();
        appDb.Courses.Should().NotBeNull();
        appDb.Semesters.Should().NotBeNull();
        appDb.Classes.Should().NotBeNull();
        appDb.ClassEnrollments.Should().NotBeNull();
        appDb.Rubrics.Should().NotBeNull();
        appDb.RubricCriteria.Should().NotBeNull();
        appDb.PracticeQuestions.Should().NotBeNull();
        appDb.ExamQuestions.Should().NotBeNull();
        appDb.ExamQuestionItems.Should().NotBeNull();
        appDb.PracticeSessions.Should().NotBeNull();
        appDb.PracticeAnswers.Should().NotBeNull();
        appDb.AiEvaluations.Should().NotBeNull();
        appDb.AiEvaluationDetails.Should().NotBeNull();
        appDb.ExamStructures.Should().NotBeNull();
        appDb.CourseQuestionTypes.Should().NotBeNull();
        appDb.ExamStructureSections.Should().NotBeNull();
        appDb.ExamStructureSlots.Should().NotBeNull();
        appDb.ExamAuthoringAssignments.Should().NotBeNull();
        appDb.ExamSets.Should().NotBeNull();
        appDb.ExamSetQuestions.Should().NotBeNull();
        appDb.OfficialExamSessionSets.Should().NotBeNull();
        appDb.TicketSectionStates.Should().NotBeNull();
        appDb.TicketSlotStates.Should().NotBeNull();
        appDb.MockExamQuotas.Should().NotBeNull();
        appDb.MockExamSessions.Should().NotBeNull();
        appDb.MockExamAnswers.Should().NotBeNull();
        appDb.OfficialExamSessions.Should().NotBeNull();
        appDb.OfficialExamCandidates.Should().NotBeNull();
        appDb.RealExamSessionShifts.Should().NotBeNull();
        appDb.StudentExamTickets.Should().NotBeNull();
        appDb.ExamQuestionSubmissions.Should().NotBeNull();
        appDb.LecturerAudits.Should().NotBeNull();
        appDb.LecturerAuditDetails.Should().NotBeNull();
        appDb.AppealRequests.Should().NotBeNull();
        appDb.DeadLetterQueues.Should().NotBeNull();
        appDb.GradingJobs.Should().NotBeNull();
        appDb.AuditLogs.Should().NotBeNull();
    }

    [Fact(DisplayName = "9. Service Collection đăng ký đầy đủ Application và Infrastructure Services")]
    public void ServiceCollection_Must_Register_Application_And_Infrastructure()
    {
        var services = new Microsoft.Extensions.DependencyInjection.ServiceCollection();
        var configuration = new Microsoft.Extensions.Configuration.ConfigurationBuilder()
            .AddInMemoryCollection(new System.Collections.Generic.Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Database=oral_exam;Username=postgres;Password=postgres"
            })
            .Build();

        OralExamination.Application.DependencyInjection.AddApplication(services);
        OralExamination.Infrastructure.DependencyInjection.AddInfrastructure(services, configuration);

        var serviceProvider = services.BuildServiceProvider();
        using var scope = serviceProvider.CreateScope();

        var dbContext = scope.ServiceProvider.GetService<OralExamDbContext>();
        dbContext.Should().NotBeNull("OralExamDbContext phải được đăng ký trong DI");

        var appDbContext = scope.ServiceProvider.GetService<OralExamination.Application.Common.Interfaces.IApplicationDbContext>();
        appDbContext.Should().NotBeNull("IApplicationDbContext phải được đăng ký dưới dạng Scoped trong DI");
    }

    [Fact(DisplayName = "10. OralExamDbContext Model chứa đầy đủ các chỉ mục phức hợp và CheckedInAt bắt buộc")]
    public void Model_Must_Contain_Required_Composite_Indexes_And_CheckedInAt()
    {
        using var context = CreateDbContext();

        // 1. StudentExamTicket.CheckedInAt is NOT NULL
        var ticketEntity = context.Model.FindEntityType(typeof(StudentExamTicket))!;
        var checkedInAtProp = ticketEntity.FindProperty(nameof(StudentExamTicket.CheckedInAt))!;
        checkedInAtProp.IsNullable.Should().BeFalse("checked_in_at trong student_exam_tickets phải là NOT NULL");

        // 2. PracticeQuestion composite index on (course_id, difficulty, is_active)
        var pqEntity = context.Model.FindEntityType(typeof(PracticeQuestion))!;
        var pqIndex = pqEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_practice_questions_course");
        pqIndex.Should().NotBeNull("Chỉ mục ix_practice_questions_course phải được cấu hình trên practice_questions");

        // 3. ExamQuestion composite index on (course_id, difficulty, is_active)
        var eqEntity = context.Model.FindEntityType(typeof(ExamQuestion))!;
        var eqIndex = eqEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_exam_questions_course");
        eqIndex.Should().NotBeNull("Chỉ mục ix_exam_questions_course phải được cấu hình trên exam_questions");

        // 4. DeadLetterQueue composite index on (status, created_at)
        var dlqEntity = context.Model.FindEntityType(typeof(DeadLetterQueue))!;
        var dlqIndex = dlqEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_dead_letter_queues_status");
        dlqIndex.Should().NotBeNull("Chỉ mục ix_dead_letter_queues_status phải được cấu hình trên dead_letter_queues");

        // 5. AuditLog composite index on (entity_name, entity_id)
        var alEntity = context.Model.FindEntityType(typeof(AuditLog))!;
        var alIndex = alEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_audit_logs_entity");
        alIndex.Should().NotBeNull("Chỉ mục ix_audit_logs_entity phải được cấu hình trên audit_logs");
    }

    [Fact(DisplayName = "11. DomainEnums UserRole và AppealStatus chứa đầy đủ hằng số chuẩn")]
    public void DomainEnums_UserRole_And_AppealStatus_Must_Contain_Standard_Values()
    {
        // 1. UserRole constants
        UserRole.Admin.Should().Be("admin");
        UserRole.DepartmentHead.Should().Be("department_head");
        UserRole.ExaminationOfficer.Should().Be("examination_officer");
        UserRole.Lecturer.Should().Be("lecturer");
        UserRole.Proctor.Should().Be("proctor");
        UserRole.Student.Should().Be("student");
        UserRole.All.Should().BeEquivalentTo(new[] { "admin", "department_head", "examination_officer", "lecturer", "proctor", "student" });

        // 2. AppealStatus constants
        AppealStatus.SubmittedToExamOffice.Should().Be("SUBMITTED_TO_EXAM_OFFICE");
        AppealStatus.AssignedToLecturer.Should().Be("ASSIGNED_TO_LECTURER");
        AppealStatus.RegradedByLecturer.Should().Be("REGRADED_BY_LECTURER");
        AppealStatus.Approved.Should().Be("APPROVED");
        AppealStatus.Rejected.Should().Be("REJECTED");
        AppealStatus.Cancelled.Should().Be("CANCELLED");
        AppealStatus.All.Should().BeEquivalentTo(new[] { "SUBMITTED_TO_EXAM_OFFICE", "ASSIGNED_TO_LECTURER", "REGRADED_BY_LECTURER", "APPROVED", "REJECTED", "CANCELLED" });
    }

    [Fact(DisplayName = "12. Cấu hình động Course và CotTrace AiEvaluation lưu trữ và ánh xạ chính xác")]
    public void Course_Dynamic_Config_And_AiEvaluation_CotTrace_Must_Persist()
    {
        using var context = CreateDbContext();

        var course = new Course
        {
            Id = Guid.NewGuid(),
            Code = "SWD392_TEST",
            Name = "Software Architecture and Design Test",
            Credits = 3,
            SemesterId = Guid.NewGuid(),
            HasFollowUp = true,
            TranscriptBufferSeconds = 90,
            MaxFollowUpQuestions = 3,
            IsActive = true
        };

        var aiEval = new AiEvaluation
        {
            Id = Guid.NewGuid(),
            AnswerType = "exam",
            TotalScore = 8.50m,
            Feedback = "Bài làm lập luận tốt",
            ConfidenceScore = 0.95m,
            CotTrace = "Step 1: Analyzed architecture principles. Step 2: Evaluated Clean Architecture layering."
        };

        course.TranscriptBufferSeconds.Should().Be(90);
        course.MaxFollowUpQuestions.Should().Be(3);
        aiEval.CotTrace.Should().Contain("Step 1: Analyzed architecture principles");

        var courseEntity = context.Model.FindEntityType(typeof(Course))!;
        courseEntity.FindProperty(nameof(Course.TranscriptBufferSeconds))!.GetColumnName().Should().Be("transcript_buffer_seconds");
        courseEntity.FindProperty(nameof(Course.MaxFollowUpQuestions))!.GetColumnName().Should().Be("max_follow_up_questions");

        var aiEvalEntity = context.Model.FindEntityType(typeof(AiEvaluation))!;
        aiEvalEntity.FindProperty(nameof(AiEvaluation.CotTrace))!.GetColumnName().Should().Be("cot_trace");
    }

    [Fact(DisplayName = "13. Thực thể AppealRequest ánh xạ đầy đủ khóa ngoại, chỉ mục và trạng thái mặc định")]
    public void AppealRequest_Entity_And_Navigations_Must_Be_Properly_Configured()
    {
        using var context = CreateDbContext();

        var appeal = new AppealRequest
        {
            Id = Guid.NewGuid(),
            TicketId = Guid.NewGuid(),
            StudentId = Guid.NewGuid(),
            SessionId = Guid.NewGuid(),
            Reason = "Xin phúc khảo do ồn micro khi trả lời câu hỏi 2",
            AssignedTo = Guid.NewGuid()
        };

        appeal.Status.Should().Be("SUBMITTED_TO_EXAM_OFFICE");
        appeal.CreatedAt.Should().BeCloseTo(DateTime.UtcNow, TimeSpan.FromSeconds(5));

        var appealType = context.Model.FindEntityType(typeof(AppealRequest))!;
        appealType.Should().NotBeNull();
        appealType.GetTableName().Should().Be("appeal_requests");

        // Indexes
        var ticketIndex = appealType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_appeal_requests_ticket");
        ticketIndex.Should().NotBeNull();
        var studentIndex = appealType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_appeal_requests_student");
        studentIndex.Should().NotBeNull();
        var sessionIndex = appealType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_appeal_requests_session");
        sessionIndex.Should().NotBeNull();
        var assignedIndex = appealType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_appeal_requests_assigned");
        assignedIndex.Should().NotBeNull();

        // Foreign keys
        appealType.FindNavigation(nameof(AppealRequest.Ticket)).Should().NotBeNull();
        appealType.FindNavigation(nameof(AppealRequest.Student)).Should().NotBeNull();
        appealType.FindNavigation(nameof(AppealRequest.Session)).Should().NotBeNull();
        appealType.FindNavigation(nameof(AppealRequest.AssignedToUser)).Should().NotBeNull();
    }

    [Fact(DisplayName = "14. Ràng buộc Check Constraints cho appeal_requests và cấu hình động trong EF Core Code-First DbContext")]
    public void DbContext_Must_Configure_AppealRequests_And_DynamicConfig_Constraints()
    {
        using var context = CreateDbContext();
        var model = context.GetService<IDesignTimeModel>().Model;

        // 1. courses constraints
        var courseType = model.FindEntityType(typeof(Course))!;
        var bufferCheck = courseType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_courses_transcript_buffer");
        bufferCheck.Should().NotBeNull("Course phải có ck_courses_transcript_buffer");
        bufferCheck!.Sql.Should().Be("transcript_buffer_seconds >= 10 AND transcript_buffer_seconds <= 300");

        var followUpCheck = courseType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_courses_max_follow_up");
        followUpCheck.Should().NotBeNull("Course phải có ck_courses_max_follow_up");
        followUpCheck!.Sql.Should().Be("max_follow_up_questions >= 1 AND max_follow_up_questions <= 5");

        // 2. appeal_requests constraints
        var appealType = model.FindEntityType(typeof(AppealRequest))!;
        var appealStatusCheck = appealType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_appeal_requests_status");
        appealStatusCheck.Should().NotBeNull("AppealRequest phải có ck_appeal_requests_status");
        appealStatusCheck!.Sql.Should().Be("status IN ('SUBMITTED_TO_EXAM_OFFICE', 'ASSIGNED_TO_LECTURER', 'REGRADED_BY_LECTURER', 'APPROVED', 'REJECTED', 'CANCELLED')");

        var appealScoresCheck = appealType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_appeal_requests_scores");
        appealScoresCheck.Should().NotBeNull("AppealRequest phải có ck_appeal_requests_scores");
        appealScoresCheck!.Sql.Should().Be("(original_score IS NULL OR (original_score >= 0 AND original_score <= 10.00)) AND (proposed_score IS NULL OR (proposed_score >= 0 AND proposed_score <= 10.00))");

        appealType.GetCheckConstraints().Single(c => c.Name == "ck_appeal_requests_scope").Sql
            .Should().Be("(target_item_id IS NULL OR target_question_id IS NOT NULL) AND (target_question_id IS NULL OR submission_id IS NULL)");

        // 3. ai_evaluations cot_trace
        var aiEvalType = model.FindEntityType(typeof(AiEvaluation))!;
        var cotTraceProp = aiEvalType.FindProperty(nameof(AiEvaluation.CotTrace));
        cotTraceProp.Should().NotBeNull("AiEvaluation phải có trường CotTrace");
        cotTraceProp!.GetColumnName().Should().Be("cot_trace");

        // 4. mock_exam_answers -> practice_questions
        var mockAnswerType = model.FindEntityType(typeof(MockExamAnswer))!;
        var questionFk = mockAnswerType.GetForeignKeys()
            .FirstOrDefault(fk => fk.PrincipalEntityType.ClrType == typeof(PracticeQuestion));
        questionFk.Should().NotBeNull("MockExamAnswer phải có khóa ngoại trỏ tới PracticeQuestion");
        questionFk!.DeleteBehavior.Should().Be(DeleteBehavior.Restrict);
    }

    [Fact(DisplayName = "15. MockExamAnswer ánh xạ chính xác tới PracticeQuestion thay vì ExamQuestion theo EF Core DbContext Model")]
    public void MockExamAnswer_Must_Reference_PracticeQuestion_Properly()
    {
        using var context = CreateDbContext();

        var mockAnswerType = context.Model.FindEntityType(typeof(MockExamAnswer))!;
        var questionNav = mockAnswerType.FindNavigation(nameof(MockExamAnswer.Question));
        questionNav.Should().NotBeNull("MockExamAnswer phải điều hướng tới PracticeQuestion");
        questionNav!.TargetEntityType.ClrType.Should().Be(typeof(PracticeQuestion));

        var questionFk = mockAnswerType.FindProperty(nameof(MockExamAnswer.QuestionId));
        questionFk.Should().NotBeNull();
        questionFk!.GetColumnName().Should().Be("question_id");

        var practiceType = context.Model.FindEntityType(typeof(PracticeQuestion))!;
        var mockAnswersNav = practiceType.FindNavigation(nameof(PracticeQuestion.MockExamAnswers));
        mockAnswersNav.Should().NotBeNull("PracticeQuestion phải có collection điều hướng MockExamAnswers");
        mockAnswersNav!.IsCollection.Should().BeTrue();
    }

    [Fact(DisplayName = "16. Hợp đồng IAiGradingService chuẩn hóa đầu vào chỉ nhận Transcript text, không nhận Audio")]
    public void IAiGradingService_Must_Enforce_TranscriptOnly_Input_Contract()
    {
        var serviceType = typeof(OralExamination.Application.Common.Interfaces.IAiGradingService);
        serviceType.Should().NotBeNull();
        serviceType.IsInterface.Should().BeTrue();

        var gradeMethod = serviceType.GetMethod(nameof(OralExamination.Application.Common.Interfaces.IAiGradingService.GradeAnswerAsync));
        gradeMethod.Should().NotBeNull();

        var requestType = typeof(OralExamination.Application.Common.Interfaces.AiGradingRequest);
        var transcriptProp = requestType.GetProperty(nameof(OralExamination.Application.Common.Interfaces.AiGradingRequest.Transcript));
        transcriptProp.Should().NotBeNull("AiGradingRequest phải có trường Transcript dạng string");
        transcriptProp!.PropertyType.Should().Be(typeof(string));

        // RÀNG BUỘC BẤT BIẾN: Tuyệt đối KHÔNG có thuộc tính Audio trong AiGradingRequest
        var audioProps = requestType.GetProperties()
            .Where(p => p.Name.Contains("Audio", StringComparison.OrdinalIgnoreCase))
            .ToList();
        audioProps.Should().BeEmpty("Đầu vào chấm điểm của AI chỉ là bản transcript nhận từ hệ thống, TUYỆT ĐỐI không nhận audio.");

        var resultType = typeof(OralExamination.Application.Common.Interfaces.AiGradingResult);
        resultType.GetProperty(nameof(OralExamination.Application.Common.Interfaces.AiGradingResult.Score)).Should().NotBeNull();
        resultType.GetProperty(nameof(OralExamination.Application.Common.Interfaces.AiGradingResult.ConfidenceScore)).Should().NotBeNull();
        resultType.GetProperty(nameof(OralExamination.Application.Common.Interfaces.AiGradingResult.IsSuspicious)).Should().NotBeNull();
        resultType.GetProperty(nameof(OralExamination.Application.Common.Interfaces.AiGradingResult.SuspiciousReason)).Should().NotBeNull();
        resultType.GetProperty(nameof(OralExamination.Application.Common.Interfaces.AiGradingResult.CotTrace)).Should().NotBeNull();
    }

    [Fact(DisplayName = "17. Đồng bộ EF Core <-> PostgreSQL 16 & 6 hạng mục tối ưu 3NF (Anti-Column-Stuffing & DB Persistence)")]
    public void DbContext_Must_Enforce_Postgres16_Conventions_And_Six_3nf_Schema_Optimizations()
    {
        using var context = CreateDbContext();
        var model = context.GetService<IDesignTimeModel>().Model;

        var entitiesWithIsActive = new[]
        {
            typeof(User),
            typeof(Semester),
            typeof(Course),
            typeof(Class),
            typeof(Rubric),
            typeof(PracticeQuestion),
            typeof(ExamQuestion),
            typeof(ExamStructure),
            typeof(ExamSet)
        };

        foreach (var type in entitiesWithIsActive)
        {
            var entityType = model.FindEntityType(type)!;
            var isActiveProp = entityType.FindProperty("IsActive")!;
            isActiveProp.ValueGenerated.Should().Be(
                ValueGenerated.Never,
                $"{type.Name}.IsActive phải cấu hình ValueGeneratedNever để không bị bẫy CLR sentinel false biến thành true khi INSERT trên PostgreSQL 16");
        }

        var auditLogType = model.FindEntityType(typeof(AuditLog))!;
        var oldValuesConverter = auditLogType.FindProperty(nameof(AuditLog.OldValues))!.GetValueConverter();
        var newValuesConverter = auditLogType.FindProperty(nameof(AuditLog.NewValues))!.GetValueConverter();
        oldValuesConverter.Should().NotBeNull();
        newValuesConverter.Should().NotBeNull();

        var convertedPlain = (string?)newValuesConverter!.ConvertToProvider("[SUSPENDED] Vi phạm quy chế");
        convertedPlain.Should().Be("\"[SUSPENDED] Vi phạm quy chế\"");
        var restoredPlain = (string?)newValuesConverter.ConvertFromProvider(convertedPlain);
        restoredPlain.Should().Be("[SUSPENDED] Vi phạm quy chế");

        var validJsonObj = "{\"status\":\"IN_PROGRESS\"}";
        var convertedJson = (string?)oldValuesConverter!.ConvertToProvider(validJsonObj);
        convertedJson.Should().Be(validJsonObj);
        var restoredJson = (string?)oldValuesConverter.ConvertFromProvider(convertedJson);
        restoredJson.Should().Be(validJsonObj);

        // 1. practice_answers.prompt_text & composite index
        var paEntity = context.Model.FindEntityType(typeof(PracticeAnswer))!;
        paEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_practice_answers_status_submitted").Should().NotBeNull();
        var paPromptProp = paEntity.FindProperty(nameof(PracticeAnswer.PromptText));
        paPromptProp.Should().NotBeNull("PracticeAnswer phải có cột PromptText lưu nội dung câu hỏi phụ");
        paPromptProp!.GetColumnName().Should().Be("prompt_text");

        var paProcessingStartedAtProp = paEntity.FindProperty(nameof(PracticeAnswer.ProcessingStartedAt));
        paProcessingStartedAtProp.Should().NotBeNull("PracticeAnswer phải có cột ProcessingStartedAt cho stale recovery");
        paProcessingStartedAtProp!.GetColumnName().Should().Be("processing_started_at");

        var icsEntity = model.FindEntityType(typeof(InClassExamSubmission))!;
        var icsProcessingStartedAtProp = icsEntity.FindProperty(nameof(InClassExamSubmission.ProcessingStartedAt));
        icsProcessingStartedAtProp.Should().NotBeNull("InClassExamSubmission phải có cột ProcessingStartedAt cho stale recovery");
        icsProcessingStartedAtProp!.GetColumnName().Should().Be("processing_started_at");

        // 2. practice_sessions.selected_question_ids (jsonb) tách biệt với selected_difficulties
        var psEntity = model.FindEntityType(typeof(PracticeSession))!;
        var psQuestionIdsProp = psEntity.FindProperty(nameof(PracticeSession.SelectedQuestionIdsJson));
        psQuestionIdsProp.Should().NotBeNull("PracticeSession phải có cột SelectedQuestionIdsJson độc lập với SelectedDifficulties");
        psQuestionIdsProp!.GetColumnName().Should().Be("selected_question_ids");
        psQuestionIdsProp!.FindAnnotation("Relational:ColumnType")!.Value.Should().Be("jsonb");

        // 3. mock_exam_answers.initial_voice_transcript lưu xuống DB (không còn [NotMapped])
        var mockAnswerEntity = context.Model.FindEntityType(typeof(MockExamAnswer))!;
        var initialVoiceProp = mockAnswerEntity.FindProperty(nameof(MockExamAnswer.InitialVoiceTranscript));
        initialVoiceProp.Should().NotBeNull("MockExamAnswer.InitialVoiceTranscript phải được lưu xuống DB thay vì [NotMapped]");
        initialVoiceProp!.GetColumnName().Should().Be("initial_voice_transcript");

        // 4. ai_evaluations check constraint bổ sung 'mock_exam' & 'in_class' + student_id / in_class_submission_id
        var aiEvalType = model.FindEntityType(typeof(AiEvaluation))!;
        var typeCheck = aiEvalType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_ai_evaluations_type");
        typeCheck.Should().NotBeNull();
        typeCheck!.Sql.Should().Be("answer_type IN ('practice', 'mock_exam', 'exam', 'in_class')");
        aiEvalType.FindProperty(nameof(AiEvaluation.StudentId))!.GetColumnName().Should().Be("student_id");
        aiEvalType.FindProperty(nameof(AiEvaluation.InClassSubmissionId))!.GetColumnName().Should().Be("in_class_submission_id");
        aiEvalType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_ai_evaluations_student").Should().NotBeNull();
        var uqPracticeEval = aiEvalType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "uq_ai_evaluations_practice_answer");
        uqPracticeEval.Should().NotBeNull();
        uqPracticeEval!.IsUnique.Should().BeTrue();
        uqPracticeEval.GetFilter().Should().Be("practice_answer_id IS NOT NULL");

        var uqMockEval = aiEvalType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "uq_ai_evaluations_mock_exam_answer");
        uqMockEval.Should().NotBeNull();
        uqMockEval!.IsUnique.Should().BeTrue();
        uqMockEval.GetFilter().Should().Be("mock_exam_answer_id IS NOT NULL");

        var uqInClassEval = aiEvalType.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "uq_ai_evaluations_in_class_submission");
        uqInClassEval.Should().NotBeNull();
        uqInClassEval!.IsUnique.Should().BeTrue();
        uqInClassEval.GetFilter().Should().Be("in_class_submission_id IS NOT NULL");

        // 5. lecturer_audit_details.submission_id + FK + Index
        var auditDetailEntity = context.Model.FindEntityType(typeof(LecturerAuditDetail))!;
        var submissionIdProp = auditDetailEntity.FindProperty(nameof(LecturerAuditDetail.SubmissionId));
        submissionIdProp.Should().NotBeNull("LecturerAuditDetail phải có cột SubmissionId để phân biệt các câu hỏi trong cùng 1 vé thi");
        submissionIdProp!.GetColumnName().Should().Be("submission_id");
        auditDetailEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_lecturer_audit_details_submission").Should().NotBeNull();

        // 6. Composite indexes cho MockExamSession và AuditLog
        var msEntity = context.Model.FindEntityType(typeof(MockExamSession))!;
        msEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_mock_exam_sessions_status_expires").Should().NotBeNull();
        msEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_mock_exam_sessions_student_status").Should().NotBeNull();

        var alEntity = context.Model.FindEntityType(typeof(AuditLog))!;
        alEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_audit_logs_user_action_entity").Should().NotBeNull();

        // 7. Các cột 3NF mới (PracticeSession.TotalScore, PracticeAnswer.OrderIndex, Course mock exam configs) & ESR Indexes
        var psTotalScoreProp = psEntity.FindProperty(nameof(PracticeSession.TotalScore));
        psTotalScoreProp.Should().NotBeNull("PracticeSession phải có cột TotalScore chuẩn 3NF");
        psTotalScoreProp!.GetColumnName().Should().Be("total_score");
        psEntity.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_practice_sessions_score").Should().NotBeNull();
        context.Model.FindEntityType(typeof(PracticeSession))!.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_practice_sessions_student_status").Should().NotBeNull();

        var paOrderProp = paEntity.FindProperty(nameof(PracticeAnswer.OrderIndex));
        paOrderProp.Should().NotBeNull("PracticeAnswer phải có cột OrderIndex tường minh thay vì encode vào Guid");
        paOrderProp!.GetColumnName().Should().Be("order_index");
        paEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_practice_answers_session_order").Should().NotBeNull();

        var courseEntity = model.FindEntityType(typeof(Course))!;
        courseEntity.FindProperty(nameof(Course.Description))!.GetColumnName().Should().Be("description");
        courseEntity.FindProperty(nameof(Course.MockExamDurationMinutes))!.GetColumnName().Should().Be("mock_exam_duration_minutes");
        courseEntity.FindProperty(nameof(Course.MockExamTotalQuestions))!.GetColumnName().Should().Be("mock_exam_total_questions");
        courseEntity.FindProperty(nameof(Course.MockExamBloomDistribution))!.GetColumnName().Should().Be("mock_exam_bloom_distribution");
        courseEntity.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_courses_mock_duration").Should().NotBeNull();
        courseEntity.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_courses_mock_questions").Should().NotBeNull();

        aiEvalType.GetCheckConstraints().FirstOrDefault(c => c.Name == "ck_ai_evaluations_xor").Should().NotBeNull();
        mockAnswerEntity.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_mock_exam_answers_session_order").Should().NotBeNull();
        context.Model.FindEntityType(typeof(PracticeQuestion))!.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_practice_questions_active_approved").Should().NotBeNull();
        context.Model.FindEntityType(typeof(ExamQuestion))!.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_exam_questions_active_approved").Should().NotBeNull();
        context.Model.FindEntityType(typeof(InClassExamSubmission))!.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "uq_in_class_exam_submissions_shift_student" && i.IsUnique).Should().NotBeNull();
        context.Model.FindEntityType(typeof(Class))!.GetIndexes().FirstOrDefault(i => i.GetDatabaseName() == "ix_classes_active_semester_course_created").Should().NotBeNull();
    }

    [Fact(DisplayName = "3. PracticeSessionStatus.All phải khớp 100% ràng buộc CHECK ck_practice_sessions_status trong DbContext")]
    public void PracticeSessionStatus_All_Must_Match_DbContext_CheckConstraint()
    {
        using var context = CreateDbContext();
        var model = context.GetService<IDesignTimeModel>().Model;
        var psEntity = model.FindEntityType(typeof(PracticeSession))!;
        var statusCheck = psEntity.GetCheckConstraints()
            .FirstOrDefault(c => c.Name == "ck_practice_sessions_status");

        statusCheck.Should().NotBeNull();
        PracticeSessionStatus.TimedOut.Should().Be("timed_out");
        PracticeSessionStatus.All.Should().BeEquivalentTo(new[]
        {
            PracticeSessionStatus.InProgress,
            PracticeSessionStatus.Completed,
            PracticeSessionStatus.Abandoned,
            PracticeSessionStatus.TimedOut
        });
        foreach (var status in PracticeSessionStatus.All)
        {
            statusCheck!.Sql.Should().Contain($"'{status}'");
        }
    }

    [Fact(DisplayName = "18. Phase 3 Live Voice: Kiểm tra đủ 7 CHECK constraints, index ESR 4 cột, độ dài/kiểu cột và 5 SystemConfig mặc định")]
    public void DbContext_Must_Configure_Phase3LiveVoiceConstraints_Index_Columns_And_SeededConfigs()
    {
        using var context = CreateDbContext();
        var model = context.GetService<IDesignTimeModel>().Model;

        var psEntity = model.FindEntityType(typeof(PracticeSession))!;
        var psChecks = psEntity.GetCheckConstraints().ToDictionary(c => c.Name!, c => c.Sql!);
        psChecks.Should().ContainKey("ck_practice_sessions_mode");
        psChecks["ck_practice_sessions_mode"].Should().Be("practice_mode IN ('per_question', 'full_session', 'live_voice')");
        psChecks.Should().ContainKey("ck_practice_sessions_live_persona");
        psChecks["ck_practice_sessions_live_persona"].Should().Be("live_persona IS NULL OR live_persona IN ('se_tech_lead', 'se_client', 'ent_examiner')");
        psChecks.Should().ContainKey("ck_practice_sessions_live_duration");
        psChecks["ck_practice_sessions_live_duration"].Should().Be("live_duration_seconds IS NULL OR live_duration_seconds >= 0");
        psChecks.Should().ContainKey("ck_practice_sessions_live_strikes");
        psChecks["ck_practice_sessions_live_strikes"].Should().Be("live_off_topic_strikes >= 0");
        psChecks.Should().ContainKey("ck_practice_sessions_live_termination");
        psChecks["ck_practice_sessions_live_termination"].Should().Be("live_termination_reason IS NULL OR live_termination_reason IN ('completed_by_student', 'time_limit_reached', 'idle_timeout', 'off_topic_terminated', 'prompt_injection_terminated', 'aborted', 'connection_lost')");
        psChecks.Should().ContainKey("ck_practice_sessions_live_fields");
        psChecks["ck_practice_sessions_live_fields"].Should().Be("(practice_mode = 'live_voice') OR (live_persona IS NULL AND live_duration_seconds IS NULL AND live_termination_reason IS NULL AND live_transcript_json IS NULL AND live_summary_text IS NULL AND live_off_topic_strikes = 0 AND live_quota_refunded = false)");

        var courseEntity = model.FindEntityType(typeof(Course))!;
        var courseQuotaCheck = courseEntity.GetCheckConstraints().Single(c => c.Name == "ck_courses_max_live_practice_per_day");
        courseQuotaCheck.Sql.Should().Be("max_live_practice_per_day IS NULL OR (max_live_practice_per_day >= 0 AND max_live_practice_per_day <= 20)");

        var esrIndex = psEntity.GetIndexes().SingleOrDefault(i => i.GetDatabaseName() == "ix_practice_sessions_student_course_mode_started");
        esrIndex.Should().NotBeNull();
        esrIndex!.Properties.Select(p => p.Name).Should().Equal(
            nameof(PracticeSession.StudentId),
            nameof(PracticeSession.CourseId),
            nameof(PracticeSession.PracticeMode),
            nameof(PracticeSession.StartedAt));

        var livePersonaProp = psEntity.FindProperty(nameof(PracticeSession.LivePersona))!;
        livePersonaProp.GetColumnName().Should().Be("live_persona");
        livePersonaProp.GetMaxLength().Should().Be(32);

        var liveTermProp = psEntity.FindProperty(nameof(PracticeSession.LiveTerminationReason))!;
        liveTermProp.GetColumnName().Should().Be("live_termination_reason");
        liveTermProp.GetMaxLength().Should().Be(40);

        var liveTranscriptProp = psEntity.FindProperty(nameof(PracticeSession.LiveTranscriptJson))!;
        liveTranscriptProp.GetColumnName().Should().Be("live_transcript_json");
        liveTranscriptProp.FindAnnotation("Relational:ColumnType")!.Value.Should().Be("jsonb");

        var liveSummaryProp = psEntity.FindProperty(nameof(PracticeSession.LiveSummaryText))!;
        liveSummaryProp.GetColumnName().Should().Be("live_summary_text");
        liveSummaryProp.FindAnnotation("Relational:ColumnType")!.Value.Should().Be("text");
        liveSummaryProp.IsNullable.Should().BeTrue();

        var liveQuotaRefundedProp = psEntity.FindProperty(nameof(PracticeSession.LiveQuotaRefunded))!;
        liveQuotaRefundedProp.GetColumnName().Should().Be("live_quota_refunded");
        liveQuotaRefundedProp.IsNullable.Should().BeFalse();

        var maxLiveProp = courseEntity.FindProperty(nameof(Course.MaxLivePracticePerDay))!;
        maxLiveProp.GetColumnName().Should().Be("max_live_practice_per_day");
        maxLiveProp.IsNullable.Should().BeTrue();

        var sysCfgEntity = model.FindEntityType(typeof(SystemConfig))!;
        var seededLiveConfigs = sysCfgEntity.GetSeedData()
            .Where(d => d.TryGetValue(nameof(SystemConfig.Key), out var k) && k is string s && s.StartsWith("Practice:Live", StringComparison.Ordinal))
            .ToDictionary(d => (string)d[nameof(SystemConfig.Key)]!, d => ((Guid)d[nameof(SystemConfig.Id)]!, (string)d[nameof(SystemConfig.Value)]!));

        seededLiveConfigs.Should().HaveCount(5);
        seededLiveConfigs["Practice:LiveEnabled"].Should().Be((Guid.Parse("00000000-0000-0000-0000-000000000033"), "true"));
        seededLiveConfigs["Practice:LiveMaxSessionsPerCoursePerDay"].Should().Be((Guid.Parse("00000000-0000-0000-0000-000000000034"), "3"));
        seededLiveConfigs["Practice:LiveMaxDurationSeconds"].Should().Be((Guid.Parse("00000000-0000-0000-0000-000000000035"), "300"));
        seededLiveConfigs["Practice:LiveIdleTimeoutSeconds"].Should().Be((Guid.Parse("00000000-0000-0000-0000-000000000036"), "45"));
        seededLiveConfigs["Practice:LiveMaxOffTopicStrikes"].Should().Be((Guid.Parse("00000000-0000-0000-0000-000000000037"), "2"));
    }
}


