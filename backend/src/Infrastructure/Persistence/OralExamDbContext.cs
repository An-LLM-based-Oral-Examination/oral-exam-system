using System;
using System.Text.Encodings.Web;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Interfaces;
using OralExamination.Domain.Entities;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext : DbContext, IApplicationDbContext
{
    public OralExamDbContext(DbContextOptions<OralExamDbContext> options)
        : base(options)
    {
    }

    public virtual DbSet<User> Users { get; set; }
    public virtual DbSet<RefreshToken> RefreshTokens { get; set; }
    public virtual DbSet<Semester> Semesters { get; set; }
    public virtual DbSet<AcademicProgram> AcademicPrograms { get; set; }
    public virtual DbSet<Course> Courses { get; set; }
    public virtual DbSet<CourseOffering> CourseOfferings { get; set; }
    public virtual DbSet<CourseClo> CourseClos { get; set; }
    public virtual DbSet<QuestionReviewRequest> QuestionReviewRequests { get; set; }
    public virtual DbSet<QuestionReviewRequestItem> QuestionReviewRequestItems { get; set; }
    public virtual DbSet<CourseLecturer> CourseLecturers { get; set; } = null!;
    public virtual DbSet<Class> Classes { get; set; }
    public virtual DbSet<ClassEnrollment> ClassEnrollments { get; set; }
    public virtual DbSet<Rubric> Rubrics { get; set; }
    public virtual DbSet<RubricCriterion> RubricCriteria { get; set; }
    public virtual DbSet<PracticeQuestion> PracticeQuestions { get; set; }
    public DbSet<PracticeQuestionItem> PracticeQuestionItems => Set<PracticeQuestionItem>();
    public virtual DbSet<ExamQuestion> ExamQuestions { get; set; }
    public DbSet<ExamQuestionItem> ExamQuestionItems => Set<ExamQuestionItem>();
    public virtual DbSet<PracticeSession> PracticeSessions { get; set; }
    public virtual DbSet<PracticeAnswer> PracticeAnswers { get; set; }
    public virtual DbSet<AiEvaluation> AiEvaluations { get; set; }
    public virtual DbSet<AiEvaluationDetail> AiEvaluationDetails { get; set; }
    public virtual DbSet<ExamStructure> ExamStructures { get; set; }
    public DbSet<CourseQuestionType> CourseQuestionTypes => Set<CourseQuestionType>();
    public DbSet<ExamStructureSection> ExamStructureSections => Set<ExamStructureSection>();
    public DbSet<ExamStructureSlot> ExamStructureSlots => Set<ExamStructureSlot>();
    public DbSet<ExamAuthoringAssignment> ExamAuthoringAssignments => Set<ExamAuthoringAssignment>();
    public virtual DbSet<ExamSet> ExamSets { get; set; }
    public virtual DbSet<ExamSetQuestion> ExamSetQuestions { get; set; }
    public DbSet<OfficialExamSessionSet> OfficialExamSessionSets => Set<OfficialExamSessionSet>();
    public DbSet<TicketSectionState> TicketSectionStates => Set<TicketSectionState>();
    public DbSet<TicketSlotState> TicketSlotStates => Set<TicketSlotState>();
    public virtual DbSet<MockExamQuota> MockExamQuotas { get; set; }
    public virtual DbSet<MockExamSession> MockExamSessions { get; set; }
    public virtual DbSet<MockExamAnswer> MockExamAnswers { get; set; }
    public virtual DbSet<OfficialExamSession> OfficialExamSessions { get; set; }
    public virtual DbSet<OfficialExamCandidate> OfficialExamCandidates { get; set; } = null!;
    public virtual DbSet<RealExamSessionShift> RealExamSessionShifts { get; set; }
    public virtual DbSet<ExamRecoveryIncident> ExamRecoveryIncidents { get; set; }
    public virtual DbSet<StudentExamTicket> StudentExamTickets { get; set; }
    public virtual DbSet<ExamQuestionSubmission> ExamQuestionSubmissions { get; set; }
    public DbSet<PronunciationAssessment> PronunciationAssessments => Set<PronunciationAssessment>();
    public virtual DbSet<ExamAntiCheatLog> ExamAntiCheatLogs { get; set; }
    public DbSet<KioskEmergencyExitChallenge> KioskEmergencyExitChallenges => Set<KioskEmergencyExitChallenge>();
    public virtual DbSet<LecturerAudit> LecturerAudits { get; set; }
    public virtual DbSet<LecturerAuditDetail> LecturerAuditDetails { get; set; }
    public virtual DbSet<AppealRequest> AppealRequests { get; set; }
    public virtual DbSet<DeadLetterQueue> DeadLetterQueues { get; set; }
    public DbSet<PendingRecordingDeletion> PendingRecordingDeletions => Set<PendingRecordingDeletion>();
    public virtual DbSet<GradingJob> GradingJobs { get; set; }
    public virtual DbSet<AuditLog> AuditLogs { get; set; }
    public virtual DbSet<SystemConfig> SystemConfigs { get; set; } = null!;
    public virtual DbSet<InClassExamShift> InClassExamShifts { get; set; } = null!;
    public DbSet<InClassShiftTypeAllocation> InClassShiftTypeAllocations => Set<InClassShiftTypeAllocation>();
    public DbSet<InClassShiftSelectedQuestion> InClassShiftSelectedQuestions => Set<InClassShiftSelectedQuestion>();
    public virtual DbSet<InClassShiftPassword> InClassShiftPasswords { get; set; } = null!;
    public virtual DbSet<InClassShiftParticipant> InClassShiftParticipants { get; set; } = null!;
    public virtual DbSet<InClassExamSubmission> InClassExamSubmissions { get; set; } = null!;
    public virtual DbSet<Notification> Notifications { get; set; } = null!;

    private static readonly JsonSerializerOptions JsonbSerializerOptions = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static readonly ValueConverter<string?, string?> JsonbStringConverter = new(
        v => NormalizeToJsonb(v),
        v => RestoreFromJsonb(v));

    private static string? NormalizeToJsonb(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        if ((trimmed.StartsWith('{') && trimmed.EndsWith('}')) ||
            (trimmed.StartsWith('[') && trimmed.EndsWith(']')) ||
            (trimmed.StartsWith('"') && trimmed.EndsWith('"')))
        {
            try
            {
                using var doc = JsonDocument.Parse(trimmed);
                if (doc.RootElement.ValueKind is JsonValueKind.Object or JsonValueKind.Array or JsonValueKind.String)
                {
                    return trimmed;
                }
            }
            catch (JsonException)
            {
                // Chuỗi bắt đầu bằng ký tự giống JSON (ví dụ "[SUSPENDED] ...") nhưng là plain text -> đóng gói thành JSON string bên dưới
            }
        }

        return JsonSerializer.Serialize(value, JsonbSerializerOptions);
    }

    private static string? RestoreFromJsonb(string? dbValue)
    {
        if (string.IsNullOrWhiteSpace(dbValue))
        {
            return dbValue;
        }

        var trimmed = dbValue.Trim();
        if (trimmed.StartsWith('"') && trimmed.EndsWith('"'))
        {
            try
            {
                return JsonSerializer.Deserialize<string>(trimmed) ?? dbValue;
            }
            catch (JsonException)
            {
                return dbValue;
            }
        }

        return dbValue;
    }

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        modelBuilder.Entity<QuestionReviewRequest>(entity =>
        {
            entity.ToTable("question_review_requests");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Version).IsConcurrencyToken();
            entity.Property(e => e.Notes).HasMaxLength(1000);
            entity.HasOne(e => e.Course).WithMany().HasForeignKey(e => e.CourseId).OnDelete(DeleteBehavior.Restrict);
            entity.HasOne(e => e.Lecturer).WithMany().HasForeignKey(e => e.SubmittedBy).OnDelete(DeleteBehavior.Restrict);
            entity.HasIndex(e => new { e.CourseId, e.SubmittedAt });
        });
        modelBuilder.Entity<QuestionReviewRequestItem>(entity =>
        {
            entity.ToTable("question_review_request_items");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.UsageScope).HasMaxLength(20);
            entity.Property(e => e.Decision).HasMaxLength(30).IsConcurrencyToken();
            entity.Property(e => e.ReviewNotes).HasMaxLength(2000);
            entity.HasOne(e => e.Request).WithMany(e => e.Items).HasForeignKey(e => e.RequestId).OnDelete(DeleteBehavior.Cascade);
            entity.HasIndex(e => new { e.UsageScope, e.QuestionId }).IsUnique().HasFilter("\"Decision\" = 'PENDING'");
            entity.HasIndex(e => new { e.RequestId, e.QuestionId, e.UsageScope }).IsUnique();
            entity.HasIndex(e => e.ReviewedBy, "ix_question_review_request_items_reviewed_by");
        });

        // 1. users
        modelBuilder.Entity<User>(entity =>
        {
            entity.ToTable("users", t =>
            {
                t.HasCheckConstraint("ck_users_role", "role IN ('admin', 'department_head', 'examination_officer', 'lecturer', 'proctor', 'student')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Email).HasColumnName("email").HasMaxLength(255).IsRequired();
            entity.HasIndex(e => e.Email).IsUnique().HasDatabaseName("ix_users_email");
            entity.Property(e => e.FullName).HasColumnName("full_name").HasMaxLength(150).IsRequired();
            entity.Property(e => e.StudentCode).HasColumnName("student_code").HasMaxLength(20);
            entity.HasIndex(e => e.StudentCode).IsUnique().HasDatabaseName("ix_users_student_code");
            entity.Property(e => e.Username).HasColumnName("username").HasMaxLength(50);
            entity.HasIndex(e => e.Username).IsUnique().HasDatabaseName("ix_users_username");
            entity.Property(e => e.Role).HasColumnName("role").HasMaxLength(20).HasDefaultValue("student").IsRequired();
            entity.Property(e => e.PasswordHash).HasColumnName("password_hash").HasMaxLength(256);
            entity.Property(e => e.MustChangePassword).HasColumnName("must_change_password").HasDefaultValue(false);
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.AuthVersion).HasColumnName("auth_version").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
        });

        // 1b. refresh_tokens
        modelBuilder.Entity<RefreshToken>(entity =>
        {
            entity.ToTable("refresh_tokens");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.UserId).HasColumnName("user_id").IsRequired();
            entity.Property(e => e.TokenHash).HasColumnName("token_hash").HasMaxLength(128).IsRequired();
            entity.HasIndex(e => e.TokenHash).IsUnique().HasDatabaseName("ix_refresh_tokens_token_hash");
            entity.Property(e => e.ExpiresAt).HasColumnName("expires_at").IsRequired();
            entity.Property(e => e.RevokedAt).HasColumnName("revoked_at");
            entity.Property(e => e.ReplacedByTokenHash).HasColumnName("replaced_by_token_hash").HasMaxLength(128);
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.UserId).HasDatabaseName("ix_refresh_tokens_user");

            entity.HasOne(d => d.User)
                .WithMany(p => p.RefreshTokens)
                .HasForeignKey(d => d.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 2. academic_programs
        modelBuilder.Entity<AcademicProgram>(entity =>
        {
            entity.ToTable("academic_programs");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Code).HasColumnName("code").HasMaxLength(20).IsRequired();
            entity.HasIndex(e => e.Code).IsUnique().HasDatabaseName("ix_academic_programs_code");
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(200).IsRequired();
            entity.Property(e => e.DepartmentHeadUserId).HasColumnName("department_head_user_id");
            entity.HasIndex(e => e.DepartmentHeadUserId).HasDatabaseName("ix_academic_programs_department_head");
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(e => e.DepartmentHeadUser)
                .WithMany()
                .HasForeignKey(e => e.DepartmentHeadUserId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 2b. semesters
        modelBuilder.Entity<Semester>(entity =>
        {
            entity.ToTable("semesters", t =>
            {
                t.HasCheckConstraint("ck_semesters_dates", "end_date > start_date");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Code).HasColumnName("code").HasMaxLength(20).IsRequired();
            entity.HasIndex(e => e.Code).IsUnique().HasDatabaseName("ix_semesters_code");
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(100).IsRequired();
            entity.Property(e => e.StartDate).HasColumnName("start_date").IsRequired();
            entity.Property(e => e.EndDate).HasColumnName("end_date").IsRequired();
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
        });

        // 3. courses
        modelBuilder.Entity<Course>(entity =>
        {
            entity.ToTable("courses", t =>
            {
                t.HasCheckConstraint("ck_courses_credits", "credits >= 1 AND credits <= 10");
                t.HasCheckConstraint("ck_courses_transcript_buffer", "transcript_buffer_seconds >= 10 AND transcript_buffer_seconds <= 300");
                t.HasCheckConstraint("ck_courses_max_follow_up", "max_follow_up_questions >= 1 AND max_follow_up_questions <= 5");
                t.HasCheckConstraint("ck_courses_mock_quota", "max_mock_exams_per_day >= 1");
                t.HasCheckConstraint("ck_courses_mock_duration", "mock_exam_duration_minutes > 0");
                t.HasCheckConstraint("ck_courses_mock_questions", "mock_exam_total_questions > 0");
                t.HasCheckConstraint("ck_courses_input_mode", "exam_input_mode IN ('VoiceOnly', 'VoiceWithTranscriptEdit')");
                t.HasCheckConstraint("ck_courses_max_live_practice_per_day", "max_live_practice_per_day IS NULL OR (max_live_practice_per_day >= 0 AND max_live_practice_per_day <= 20)");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Code).HasColumnName("code").HasMaxLength(20).IsRequired();
            entity.HasIndex(e => e.Code).IsUnique().HasDatabaseName("ix_courses_code");
            entity.HasIndex(e => e.SemesterId).HasDatabaseName("ix_courses_semester");
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(200).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description");
            entity.Property(e => e.Credits).HasColumnName("credits").HasDefaultValue(3);
            entity.Property(e => e.AcademicProgramId).HasColumnName("academic_program_id");
            entity.HasIndex(e => e.AcademicProgramId).HasDatabaseName("ix_courses_academic_program");
            entity.Property(e => e.SemesterId).HasColumnName("semester_id").IsRequired();
            entity.Property(e => e.DepartmentHeadUserId).HasColumnName("department_head_user_id");
            entity.HasIndex(e => e.DepartmentHeadUserId).HasDatabaseName("ix_courses_department_head");
            entity.Property(e => e.HasFollowUp).HasColumnName("has_follow_up").HasDefaultValue(false);
            entity.Property(e => e.TranscriptBufferSeconds).HasColumnName("transcript_buffer_seconds").HasDefaultValue(60);
            entity.Property(e => e.MaxFollowUpQuestions).HasColumnName("max_follow_up_questions").HasDefaultValue(2);
            entity.Property(e => e.MaxMockExamsPerDay).HasColumnName("max_mock_exams_per_day").HasDefaultValue(3);
            entity.Property(e => e.MaxLivePracticePerDay).HasColumnName("max_live_practice_per_day");
            entity.Property(e => e.MockExamDurationMinutes).HasColumnName("mock_exam_duration_minutes").HasDefaultValue(30);
            entity.Property(e => e.MockExamTotalQuestions).HasColumnName("mock_exam_total_questions").HasDefaultValue(5);
            entity.Property(e => e.MockExamDifficultyDistribution).HasColumnName("mock_exam_difficulty_distribution");
            entity.Property(e => e.MockExamBloomDistribution)
                .HasColumnName("mock_exam_bloom_distribution")
                .HasColumnType("jsonb")
                .HasDefaultValueSql("'{\"Remember\": 1, \"Understand\": 2, \"Apply\": 2}'::jsonb")
                .IsRequired();
            entity.Property(e => e.ExamInputMode)
                .HasColumnName("exam_input_mode")
                .HasMaxLength(30)
                .HasDefaultValue("VoiceWithTranscriptEdit")
                .IsRequired();
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(d => d.DepartmentHeadUser)
                .WithMany()
                .HasForeignKey(d => d.DepartmentHeadUserId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.AcademicProgram)
                .WithMany(p => p.Courses)
                .HasForeignKey(d => d.AcademicProgramId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.Semester)
                .WithMany(p => p.Courses)
                .HasForeignKey(d => d.SemesterId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 3a. course_offerings
        modelBuilder.Entity<CourseOffering>(entity =>
        {
            entity.ToTable("course_offerings");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.SemesterId).HasColumnName("semester_id").IsRequired();
            entity.Property(e => e.IsEnabled).HasColumnName("is_enabled").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasIndex(e => new { e.CourseId, e.SemesterId })
                .IsUnique()
                .HasDatabaseName("uq_course_offerings_course_semester");
            entity.HasIndex(e => e.SemesterId).HasDatabaseName("ix_course_offerings_semester");

            entity.HasOne(e => e.Course)
                .WithMany(c => c.CourseOfferings)
                .HasForeignKey(e => e.CourseId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Semester)
                .WithMany(s => s.CourseOfferings)
                .HasForeignKey(e => e.SemesterId)
                .OnDelete(DeleteBehavior.Restrict);
        });


        // 3b. course_clos
        modelBuilder.Entity<CourseClo>(entity =>
        {
            entity.ToTable("course_clos", t =>
            {
                t.HasCheckConstraint("ck_course_clos_bloom", "bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CloCode).HasColumnName("clo_code").HasMaxLength(50).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description").IsRequired();
            entity.Property(e => e.BloomLevel).HasColumnName("bloom_level").HasMaxLength(20).HasDefaultValue("Understand").IsRequired();
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_course_clos_course_id");
            entity.HasIndex(e => new { e.CourseId, e.CloCode }).IsUnique().HasDatabaseName("uq_course_clos_course_code");

            entity.HasOne(e => e.Course)
                .WithMany(c => c.CourseClos)
                .HasForeignKey(e => e.CourseId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_course_clos_course");
        });

        // 3c. course_lecturers (R5 Academic Hierarchy)
        modelBuilder.Entity<CourseLecturer>(entity =>
        {
            entity.ToTable("course_lecturers");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CourseOfferingId).HasColumnName("course_offering_id");
            entity.Property(e => e.LecturerUserId).HasColumnName("lecturer_user_id").IsRequired();
            entity.Property(e => e.AssignedByUserId).HasColumnName("assigned_by_user_id").IsRequired();
            entity.Property(e => e.SemesterId).HasColumnName("semester_id");
            entity.Property(e => e.AssignedAt).HasColumnName("assigned_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasIndex(e => new { e.CourseId, e.IsActive }).HasDatabaseName("ix_course_lecturers_course");
            entity.HasIndex(e => new { e.LecturerUserId, e.IsActive }).HasDatabaseName("ix_course_lecturers_lecturer");
            entity.HasIndex(e => new { e.CourseId, e.LecturerUserId, e.SemesterId }).IsUnique().HasDatabaseName("uq_course_lecturers");
            entity.HasIndex(e => new { e.CourseOfferingId, e.LecturerUserId })
                .IsUnique()
                .HasDatabaseName("uq_course_offering_lecturers");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.CourseLecturers)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.CourseOffering)
                .WithMany(o => o.LecturerAssignments)
                .HasForeignKey(d => d.CourseOfferingId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.LecturerUser)
                .WithMany()
                .HasForeignKey(d => d.LecturerUserId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.AssignedByUser)
                .WithMany()
                .HasForeignKey(d => d.AssignedByUserId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.Semester)
                .WithMany()
                .HasForeignKey(d => d.SemesterId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 4. classes
        modelBuilder.Entity<Class>(entity =>
        {
            entity.ToTable("classes", t =>
            {
                t.HasCheckConstraint("ck_classes_max_students", "max_students > 0");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Code).HasColumnName("code").HasMaxLength(50).IsRequired();
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(150).HasDefaultValue("").IsRequired();
            entity.Property(e => e.JoinCode).HasColumnName("join_code").HasMaxLength(20).IsRequired();
            entity.Property(e => e.JoinPasswordHash).HasColumnName("join_password_hash").HasMaxLength(256);
            entity.Property(e => e.JoinPasswordProtected).HasColumnName("join_password_protected").HasMaxLength(1024);
            entity.Property(e => e.IsJoinEnabled).HasColumnName("is_join_enabled").HasDefaultValue(true);
            entity.Property(e => e.AllowSelfEnrollment).HasColumnName("allow_self_enrollment").HasDefaultValue(true);
            entity.HasIndex(e => e.Code).IsUnique().HasDatabaseName("ix_classes_code");
            entity.HasIndex(e => e.JoinCode).IsUnique().HasDatabaseName("ix_classes_join_code");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_classes_course");
            entity.HasIndex(e => e.SemesterId).HasDatabaseName("ix_classes_semester");
            entity.HasIndex(e => e.LecturerId).HasDatabaseName("ix_classes_lecturer");
            entity.HasIndex(e => e.CourseOfferingId).HasDatabaseName("ix_classes_course_offering");
            entity.HasIndex(e => new { e.IsActive, e.SemesterId, e.CourseId, e.CreatedAt })
                .HasDatabaseName("ix_classes_active_semester_course_created");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CourseOfferingId).HasColumnName("course_offering_id");
            entity.Property(e => e.SemesterId).HasColumnName("semester_id").IsRequired();
            entity.Property(e => e.LecturerId).HasColumnName("lecturer_id");
            entity.Property(e => e.MaxStudents).HasColumnName("max_students").HasDefaultValue(35);
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.Classes)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.Semester)
                .WithMany(p => p.Classes)
                .HasForeignKey(d => d.SemesterId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.CourseOffering)
                .WithMany(o => o.Classes)
                .HasForeignKey(d => d.CourseOfferingId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.Lecturer)
                .WithMany(p => p.InstructedClasses)
                .HasForeignKey(d => d.LecturerId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 5. class_enrollments
        modelBuilder.Entity<ClassEnrollment>(entity =>
        {
            entity.ToTable("class_enrollments", t =>
            {
                t.HasCheckConstraint("ck_class_enrollment_status", "status IN ('enrolled', 'dropped', 'completed')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ClassId).HasColumnName("class_id").IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.EnrolledAt).HasColumnName("enrolled_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("enrolled");
            entity.Property(e => e.JoinedViaCode).HasColumnName("joined_via_code").HasDefaultValue(false);
            entity.Property(e => e.JoinMethod).HasColumnName("join_method").HasMaxLength(30).HasDefaultValue("assigned").IsRequired();
            entity.HasIndex(e => e.StudentId).HasDatabaseName("ix_class_enrollments_student");
            entity.HasIndex(e => new { e.ClassId, e.StudentId }).IsUnique().HasDatabaseName("uq_class_enrollments");

            entity.HasOne(d => d.Class)
                .WithMany(p => p.Enrollments)
                .HasForeignKey(d => d.ClassId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Student)
                .WithMany(p => p.Enrollments)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 6. rubrics
        modelBuilder.Entity<Rubric>(entity =>
        {
            entity.ToTable("rubrics", t =>
            {
                t.HasCheckConstraint("ck_rubrics_total_score", "total_max_score = 10.00");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(200).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description");
            entity.Property(e => e.TotalMaxScore).HasColumnName("total_max_score").HasPrecision(4, 2).HasDefaultValue(10.00m);
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_rubrics_course");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.Rubrics)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 7. rubric_criteria
        modelBuilder.Entity<RubricCriterion>(entity =>
        {
            entity.ToTable("rubric_criteria", t =>
            {
                t.HasCheckConstraint("ck_rubric_criteria_score", "max_score > 0 AND max_score <= 10.00");
                t.HasCheckConstraint("ck_rubric_criteria_weight", "weight > 0 AND weight <= 1.00");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.RubricId).HasColumnName("rubric_id").IsRequired();
            entity.Property(e => e.CriterionName).HasColumnName("criterion_name").HasMaxLength(200).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description");
            entity.Property(e => e.MaxScore).HasColumnName("max_score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.Weight).HasColumnName("weight").HasPrecision(3, 2).IsRequired();
            entity.Property(e => e.BloomLevel).HasColumnName("bloom_level").HasMaxLength(20);
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1);
            entity.Property(e => e.BandDescriptorsJson).HasColumnName("band_descriptors_json").HasColumnType("jsonb");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.RubricId).HasDatabaseName("ix_rubric_criteria_rubric");

            entity.HasOne(d => d.Rubric)
                .WithMany(p => p.Criteria)
                .HasForeignKey(d => d.RubricId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 8. practice_questions
        modelBuilder.Entity<PracticeQuestion>(entity =>
        {
            entity.ToTable("practice_questions", t =>
            {
                t.HasCheckConstraint("ck_practice_questions_diff", "difficulty IN ('easy', 'medium', 'hard')");
                t.HasCheckConstraint("ck_practice_questions_bloom", "bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                t.HasCheckConstraint("ck_practice_questions_approval_status", "approval_status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'APPROVED', 'NEEDS_REVISION', 'REJECTED')");
                t.HasCheckConstraint("ck_practice_questions_authoring_config_size", "authoring_config_json IS NULL OR octet_length(authoring_config_json::text) <= 8192");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CloId).HasColumnName("clo_id");
            entity.Property(e => e.QuestionTypeId).HasColumnName("question_type_id");
            entity.Property(e => e.RubricId).HasColumnName("rubric_id").IsRequired();
            entity.Property(e => e.Title).HasColumnName("title").HasMaxLength(300).IsRequired();
            entity.Property(e => e.Content).HasColumnName("content").IsRequired();
            entity.Property(e => e.SampleAnswer).HasColumnName("sample_answer");
            entity.Property(e => e.KeyPoints).HasColumnName("key_points").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb");
            entity.Property(e => e.Difficulty).HasColumnName("difficulty").HasMaxLength(20).HasDefaultValue("medium");
            entity.Property(e => e.BloomLevel).HasColumnName("bloom_level").HasMaxLength(20).HasDefaultValue("Understand");
            entity.Property(e => e.HasFollowUp).HasColumnName("has_follow_up").HasDefaultValue(false);
            entity.Property(e => e.FollowUpPrompt).HasColumnName("follow_up_prompt");
            entity.Property(e => e.ImageUrl).HasColumnName("image_url").HasMaxLength(1000);
            entity.Property(e => e.ImageDescription).HasColumnName("image_description");
            entity.Property(e => e.AudioObjectKey).HasColumnName("audio_object_key").HasMaxLength(512);
            entity.Property(e => e.AuthoringConfigJson).HasColumnName("authoring_config_json").HasColumnType("jsonb");
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.IsDeleted).HasColumnName("is_deleted").HasDefaultValue(false).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => new { e.CourseId, e.Difficulty, e.IsActive }).HasDatabaseName("ix_practice_questions_course");
            entity.HasIndex(e => new { e.CourseId, e.QuestionTypeId, e.Difficulty, e.IsActive })
                .HasDatabaseName("ix_practice_questions_course_type_diff_active");
            entity.HasIndex(e => e.RubricId).HasDatabaseName("ix_practice_questions_rubric");
            entity.Property(e => e.ApprovalStatus).HasColumnName("approval_status").HasMaxLength(30).HasDefaultValue("APPROVED").IsRequired();
            entity.Property(e => e.Source).HasColumnName("source").HasMaxLength(50).HasDefaultValue("manual").IsRequired();
            entity.Property(e => e.ApprovedBy).HasColumnName("approved_by");
            entity.Property(e => e.ApprovedAt).HasColumnName("approved_at");
            entity.HasIndex(e => new { e.ApprovedBy, e.ApprovalStatus, e.ApprovedAt })
                .HasDatabaseName("ix_practice_questions_approver_status_time");
            entity.Property(e => e.SubmittedBy).HasColumnName("submitted_by");
            entity.Property(e => e.ReviewNotes).HasColumnName("review_notes");
            entity.HasIndex(e => e.CloId).HasDatabaseName("ix_practice_questions_clo");
            entity.HasIndex(e => e.ApprovalStatus).HasDatabaseName("ix_practice_questions_approval_status");
            entity.HasIndex(e => new { e.CourseId, e.IsActive, e.ApprovalStatus, e.Difficulty }).HasDatabaseName("ix_practice_questions_active_approved");
            entity.HasIndex(e => e.ApprovedBy).HasDatabaseName("ix_practice_questions_approved");
            entity.HasIndex(e => e.SubmittedBy).HasDatabaseName("ix_practice_questions_submitted");

            entity.HasOne(e => e.ApprovedByUser)
                .WithMany()
                .HasForeignKey(e => e.ApprovedBy)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(e => e.SubmittedByUser)
                .WithMany()
                .HasForeignKey(e => e.SubmittedBy)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.Course)
                .WithMany(p => p.PracticeQuestions)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Rubric)
                .WithMany(p => p.PracticeQuestions)
                .HasForeignKey(d => d.RubricId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.Clo)
                .WithMany()
                .HasForeignKey(d => d.CloId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.QuestionType)
                .WithMany(t => t.PracticeQuestions)
                .HasForeignKey(d => new { d.QuestionTypeId, d.CourseId })
                .HasPrincipalKey(t => new { t.Id, t.CourseId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_practice_questions_question_type_course");
        });

        // 8b. practice_question_items (3NF — #58)
        modelBuilder.Entity<PracticeQuestionItem>(entity =>
        {
            entity.ToTable("practice_question_items", t =>
            {
                t.HasCheckConstraint("ck_practice_question_items_order", "order_index >= 1");
                t.HasCheckConstraint("ck_practice_question_items_weight", "internal_weight > 0");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.PracticeQuestionId })
                .HasName("uq_practice_question_items_id_question");

            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.PracticeQuestionId).HasColumnName("practice_question_id").IsRequired();
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.PromptText).HasColumnName("prompt_text").IsRequired();
            entity.Property(e => e.ExpectedAnswer).HasColumnName("expected_answer").IsRequired();
            entity.Property(e => e.ScoringNotes).HasColumnName("scoring_notes");
            entity.Property(e => e.InternalWeight).HasColumnName("internal_weight").HasPrecision(6, 4).HasDefaultValue(1.0000m).IsRequired();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();

            entity.HasIndex(e => new { e.PracticeQuestionId, e.OrderIndex })
                .IsUnique()
                .HasDatabaseName("uq_practice_question_items_question_order");

            entity.HasOne(e => e.PracticeQuestion)
                .WithMany(q => q.Items)
                .HasForeignKey(e => e.PracticeQuestionId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_practice_question_items_question");
        });

        // 9. exam_questions
        modelBuilder.Entity<ExamQuestion>(entity =>
        {
            entity.ToTable("exam_questions", t =>
            {
                t.HasCheckConstraint("ck_exam_questions_diff", "difficulty IN ('easy', 'medium', 'hard')");
                t.HasCheckConstraint("ck_exam_questions_bloom", "bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                t.HasCheckConstraint("ck_exam_questions_approval_status", "approval_status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'APPROVED', 'NEEDS_REVISION', 'REJECTED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CloId).HasColumnName("clo_id");
            entity.Property(e => e.StructureId).HasColumnName("structure_id");
            entity.Property(e => e.RubricId).HasColumnName("rubric_id").IsRequired();
            entity.Property(e => e.Title).HasColumnName("title").HasMaxLength(300).IsRequired();
            entity.Property(e => e.Content).HasColumnName("content").IsRequired();
            entity.Property(e => e.SampleAnswer).HasColumnName("sample_answer");
            entity.Property(e => e.KeyPoints).HasColumnName("key_points").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb");
            entity.Property(e => e.Difficulty).HasColumnName("difficulty").HasMaxLength(20).HasDefaultValue("medium");
            entity.Property(e => e.BloomLevel).HasColumnName("bloom_level").HasMaxLength(20).HasDefaultValue("Understand");
            entity.Property(e => e.ApprovedBy).HasColumnName("approved_by");
            entity.Property(e => e.ApprovedAt).HasColumnName("approved_at");
            entity.HasIndex(e => new { e.ApprovedBy, e.ApprovalStatus, e.ApprovedAt })
                .HasDatabaseName("ix_exam_questions_approver_status_time");
            entity.Property(e => e.Source).HasColumnName("source").HasMaxLength(50).HasDefaultValue("manual");
            entity.Property(e => e.ApprovalStatus).HasColumnName("approval_status").HasMaxLength(30).HasDefaultValue("DRAFT");
            entity.Property(e => e.SubmittedBy).HasColumnName("submitted_by");
            entity.Property(e => e.ReviewNotes).HasColumnName("review_notes");
            entity.Property(e => e.ImageUrl).HasColumnName("image_url").HasMaxLength(1000);
            entity.Property(e => e.ImageDescription).HasColumnName("image_description");
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.IsDeleted).HasColumnName("is_deleted").HasDefaultValue(false).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => new { e.CourseId, e.Difficulty, e.IsActive }).HasDatabaseName("ix_exam_questions_course");
            entity.HasIndex(e => e.RubricId).HasDatabaseName("ix_exam_questions_rubric");
            entity.HasIndex(e => e.ApprovedBy).HasDatabaseName("ix_exam_questions_approved");
            entity.HasIndex(e => e.ApprovalStatus).HasDatabaseName("ix_exam_questions_approval_status");
            entity.HasIndex(e => new { e.CourseId, e.IsActive, e.ApprovalStatus, e.Difficulty }).HasDatabaseName("ix_exam_questions_active_approved");
            entity.HasIndex(e => e.SubmittedBy).HasDatabaseName("ix_exam_questions_submitted");
            entity.HasIndex(e => e.CloId).HasDatabaseName("ix_exam_questions_clo");
            entity.HasIndex(e => e.StructureId).HasDatabaseName("ix_exam_questions_structure");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.ExamQuestions)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Rubric)
                .WithMany(p => p.ExamQuestions)
                .HasForeignKey(d => d.RubricId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.ApprovedByUser)
                .WithMany(p => p.ApprovedExamQuestions)
                .HasForeignKey(d => d.ApprovedBy)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.SubmittedByUser)
                .WithMany()
                .HasForeignKey(d => d.SubmittedBy)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.Structure)
                .WithMany()
                .HasForeignKey(d => d.StructureId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 10. practice_sessions
        modelBuilder.Entity<PracticeSession>(entity =>
        {
            entity.ToTable("practice_sessions", t =>
            {
                t.HasCheckConstraint("ck_practice_sessions_mode", "practice_mode IN ('per_question', 'full_session', 'live_voice')");
                t.HasCheckConstraint("ck_practice_sessions_status", "status IN ('in_progress', 'completed', 'abandoned', 'timed_out')");
                t.HasCheckConstraint("ck_practice_sessions_score", "total_score IS NULL OR (total_score >= 0 AND total_score <= 10.00)");
                t.HasCheckConstraint("ck_practice_sessions_live_persona", "live_persona IS NULL OR live_persona IN ('se_tech_lead', 'se_client', 'ent_examiner')");
                t.HasCheckConstraint("ck_practice_sessions_live_duration", "live_duration_seconds IS NULL OR live_duration_seconds >= 0");
                t.HasCheckConstraint("ck_practice_sessions_live_strikes", "live_off_topic_strikes >= 0");
                t.HasCheckConstraint("ck_practice_sessions_live_termination", "live_termination_reason IS NULL OR live_termination_reason IN ('completed_by_student', 'time_limit_reached', 'idle_timeout', 'off_topic_terminated', 'prompt_injection_terminated', 'aborted', 'connection_lost')");
                t.HasCheckConstraint("ck_practice_sessions_live_fields", "(practice_mode = 'live_voice') OR (live_persona IS NULL AND live_duration_seconds IS NULL AND live_termination_reason IS NULL AND live_transcript_json IS NULL AND live_summary_text IS NULL AND live_off_topic_strikes = 0 AND live_quota_refunded = false)");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.PracticeMode).HasColumnName("practice_mode").HasMaxLength(20).HasDefaultValue("per_question");
            entity.Property(e => e.StartedAt).HasColumnName("started_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.CompletedAt).HasColumnName("completed_at");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("in_progress");
            entity.Property(e => e.TotalScore).HasColumnName("total_score").HasPrecision(4, 2);
            entity.Property(e => e.LastActivityAt).HasColumnName("last_activity_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.SelectedDifficulties).HasColumnName("selected_difficulties").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb");
            entity.Property(e => e.SelectedQuestionIdsJson).HasColumnName("selected_question_ids").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb");
            entity.Property(e => e.SelectedQuestionTypeIdsJson).HasColumnName("selected_question_type_ids").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
            entity.Property(e => e.LivePersona).HasColumnName("live_persona").HasMaxLength(32);
            entity.Property(e => e.LiveDurationSeconds).HasColumnName("live_duration_seconds");
            entity.Property(e => e.LiveOffTopicStrikes).HasColumnName("live_off_topic_strikes").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.LiveTerminationReason).HasColumnName("live_termination_reason").HasMaxLength(40);
            entity.Property(e => e.LiveTranscriptJson).HasColumnName("live_transcript_json").HasColumnType("jsonb");
            entity.Property(e => e.LiveSummaryText).HasColumnName("live_summary_text").HasColumnType("text");
            entity.Property(e => e.LiveQuotaRefunded).HasColumnName("live_quota_refunded").HasDefaultValue(false).IsRequired();
            entity.HasIndex(e => new { e.StudentId, e.StartedAt }).HasDatabaseName("ix_practice_sessions_student");
            entity.HasIndex(e => new { e.StudentId, e.Status, e.StartedAt }).HasDatabaseName("ix_practice_sessions_student_status");
            entity.HasIndex(e => new { e.StudentId, e.CourseId, e.PracticeMode, e.StartedAt }).HasDatabaseName("ix_practice_sessions_student_course_mode_started");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_practice_sessions_course");
            entity.HasIndex(e => new { e.Status, e.LastActivityAt }).HasDatabaseName("ix_practice_sessions_last_activity");

            entity.HasOne(d => d.Student)
                .WithMany(p => p.PracticeSessions)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Course)
                .WithMany(p => p.PracticeSessions)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 11. practice_answers
        modelBuilder.Entity<PracticeAnswer>(entity =>
        {
            entity.ToTable("practice_answers", t =>
            {
                t.HasCheckConstraint("ck_practice_answers_status", "status IN ('pending', 'grading', 'graded', 'failed')");
                t.HasCheckConstraint("ck_practice_answers_follow_up_parent", "(is_follow_up = false AND parent_answer_id IS NULL) OR (is_follow_up = true AND parent_answer_id IS NOT NULL)");
                t.HasCheckConstraint("ck_practice_answers_input_modality", "input_modality IN ('VOICE', 'TEXT')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.SessionId).HasColumnName("session_id").IsRequired();
            entity.Property(e => e.QuestionId).HasColumnName("question_id").IsRequired();
            entity.Property(e => e.QuestionItemId).HasColumnName("question_item_id");
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1);
            entity.Property(e => e.AnswerText).HasColumnName("answer_text").IsRequired();
            entity.Property(e => e.InputModality).HasColumnName("input_modality").HasMaxLength(16).HasDefaultValue("VOICE").IsRequired();
            entity.Property(e => e.IsFollowUp).HasColumnName("is_follow_up").HasDefaultValue(false);
            entity.Property(e => e.ParentAnswerId).HasColumnName("parent_answer_id");
            entity.Property(e => e.PromptText).HasColumnName("prompt_text");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("pending");
            entity.Property(e => e.ProcessingStartedAt).HasColumnName("processing_started_at");
            entity.Property(e => e.SubmittedAt).HasColumnName("submitted_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.SessionId).HasDatabaseName("ix_practice_answers_session");
            entity.HasIndex(e => new { e.SessionId, e.OrderIndex, e.SubmittedAt }).HasDatabaseName("ix_practice_answers_session_order");
            entity.HasIndex(e => e.QuestionId).HasDatabaseName("ix_practice_answers_question");
            entity.HasIndex(e => new { e.QuestionItemId, e.QuestionId })
                .HasFilter("question_item_id IS NOT NULL")
                .HasDatabaseName("ix_practice_answers_question_item");
            entity.HasIndex(e => e.StudentId).HasDatabaseName("ix_practice_answers_student");
            entity.HasIndex(e => e.ParentAnswerId).HasDatabaseName("ix_practice_answers_parent");
            entity.HasIndex(e => new { e.Status, e.SubmittedAt }).HasDatabaseName("ix_practice_answers_status_submitted");
            entity.HasIndex(e => new { e.SessionId, e.QuestionId, e.QuestionItemId })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasFilter("is_follow_up = false AND parent_answer_id IS NULL")
                .HasDatabaseName("uq_practice_answers_session_question_main");
            entity.HasIndex(e => new { e.SessionId, e.ParentAnswerId })
                .IsUnique()
                .HasFilter("is_follow_up = true AND parent_answer_id IS NOT NULL")
                .HasDatabaseName("uq_practice_answers_session_parent");

            entity.HasOne(d => d.Session)
                .WithMany(p => p.Answers)
                .HasForeignKey(d => d.SessionId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Question)
                .WithMany(p => p.PracticeAnswers)
                .HasForeignKey(d => d.QuestionId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.QuestionItem)
                .WithMany(i => i.PracticeAnswers)
                .HasForeignKey(d => new { d.QuestionItemId, d.QuestionId })
                .HasPrincipalKey(i => new { i.Id, i.PracticeQuestionId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_practice_answers_question_item_question");

            entity.HasOne(d => d.Student)
                .WithMany(p => p.PracticeAnswers)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.ParentAnswer)
                .WithMany(p => p.FollowUpAnswers)
                .HasForeignKey(d => d.ParentAnswerId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 12. ai_evaluations
        modelBuilder.Entity<AiEvaluation>(entity =>
        {
            entity.ToTable("ai_evaluations", t =>
            {
                t.HasCheckConstraint("ck_ai_evaluations_type", "answer_type IN ('practice', 'mock_exam', 'exam', 'in_class')");
                t.HasCheckConstraint("ck_ai_evaluations_score", "total_score >= 0 AND total_score <= 10.00");
                t.HasCheckConstraint("ck_ai_evaluations_xor",
                    "(answer_type = 'practice' AND practice_answer_id IS NOT NULL AND mock_exam_answer_id IS NULL AND exam_submission_id IS NULL AND in_class_submission_id IS NULL) OR " +
                    "(answer_type = 'mock_exam' AND mock_exam_answer_id IS NOT NULL AND practice_answer_id IS NULL AND exam_submission_id IS NULL AND in_class_submission_id IS NULL) OR " +
                    "(answer_type = 'exam' AND exam_submission_id IS NOT NULL AND practice_answer_id IS NULL AND mock_exam_answer_id IS NULL AND in_class_submission_id IS NULL) OR " +
                    "(answer_type = 'in_class' AND in_class_submission_id IS NOT NULL AND practice_answer_id IS NULL AND mock_exam_answer_id IS NULL AND exam_submission_id IS NULL)");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.AnswerType).HasColumnName("answer_type").HasMaxLength(20).IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id");
            entity.Property(e => e.PracticeAnswerId).HasColumnName("practice_answer_id");
            entity.Property(e => e.ExamSubmissionId).HasColumnName("exam_submission_id");
            entity.Property(e => e.MockExamAnswerId).HasColumnName("mock_exam_answer_id");
            entity.Property(e => e.InClassSubmissionId).HasColumnName("in_class_submission_id");
            entity.Property(e => e.TotalScore).HasColumnName("total_score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.Feedback).HasColumnName("feedback");
            entity.Property(e => e.ConfidenceScore).HasColumnName("confidence_score").HasPrecision(3, 2);
            entity.Property(e => e.CotTrace).HasColumnName("cot_trace");
            entity.Property(e => e.FollowUpPrompt).HasColumnName("follow_up_prompt");
            entity.Property(e => e.EvaluatedAt).HasColumnName("evaluated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.StudentId).HasDatabaseName("ix_ai_evaluations_student");
            entity.HasIndex(e => e.PracticeAnswerId)
                .IsUnique()
                .HasFilter("practice_answer_id IS NOT NULL")
                .HasDatabaseName("uq_ai_evaluations_practice_answer");
            entity.HasIndex(e => e.ExamSubmissionId)
                .IsUnique()
                .HasFilter("exam_submission_id IS NOT NULL")
                .HasDatabaseName("uq_ai_evaluations_exam_submission");
            entity.HasIndex(e => e.MockExamAnswerId)
                .IsUnique()
                .HasFilter("mock_exam_answer_id IS NOT NULL")
                .HasDatabaseName("uq_ai_evaluations_mock_exam_answer");
            entity.HasIndex(e => e.InClassSubmissionId)
                .IsUnique()
                .HasFilter("in_class_submission_id IS NOT NULL")
                .HasDatabaseName("uq_ai_evaluations_in_class_submission");

            entity.HasOne(d => d.Student)
                .WithMany()
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.PracticeAnswer)
                .WithMany(p => p.AiEvaluations)
                .HasForeignKey(d => d.PracticeAnswerId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.ExamSubmission)
                .WithMany(p => p.AiEvaluations)
                .HasForeignKey(d => d.ExamSubmissionId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.MockExamAnswer)
                .WithMany(p => p.AiEvaluations)
                .HasForeignKey(d => d.MockExamAnswerId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.InClassSubmission)
                .WithMany(p => p.AiEvaluations)
                .HasForeignKey(d => d.InClassSubmissionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 13. ai_evaluation_details
        modelBuilder.Entity<AiEvaluationDetail>(entity =>
        {
            entity.ToTable("ai_evaluation_details", t =>
            {
                t.HasCheckConstraint("ck_ai_eval_detail_score", "score >= 0");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.EvaluationId).HasColumnName("evaluation_id").IsRequired();
            entity.Property(e => e.CriterionId).HasColumnName("criterion_id").IsRequired();
            entity.Property(e => e.Score).HasColumnName("score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.Comment).HasColumnName("comment");
            entity.HasIndex(e => e.EvaluationId).HasDatabaseName("ix_ai_eval_details_evaluation");
            entity.HasIndex(e => e.CriterionId).HasDatabaseName("ix_ai_eval_details_criterion");

            entity.HasOne(d => d.Evaluation)
                .WithMany(p => p.Details)
                .HasForeignKey(d => d.EvaluationId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Criterion)
                .WithMany(p => p.AiEvaluationDetails)
                .HasForeignKey(d => d.CriterionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 14. exam_structures
        modelBuilder.Entity<ExamStructure>(entity =>
        {
            entity.ToTable("exam_structures", t =>
            {
                t.HasCheckConstraint("ck_exam_struct_duration", "duration_minutes > 0");
                t.HasCheckConstraint("ck_exam_struct_questions", "total_questions > 0");
                t.HasCheckConstraint("ck_exam_struct_required_sets", "required_set_count >= 1");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CreatedBy).HasColumnName("created_by").IsRequired();
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(200).IsRequired();
            entity.Property(e => e.TotalQuestions).HasColumnName("total_questions").HasDefaultValue(5);
            entity.Property(e => e.DurationMinutes).HasColumnName("duration_minutes").HasDefaultValue(30);
            entity.Property(e => e.BloomDistribution).HasColumnName("bloom_distribution").HasColumnType("jsonb").HasDefaultValueSql("'{}'::jsonb");
            entity.Property(e => e.RequiredSetCount).HasColumnName("required_set_count").HasDefaultValue(1);
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_exam_structures_course");
            entity.HasIndex(e => e.CreatedBy).HasDatabaseName("ix_exam_structures_created_by");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.ExamStructures)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.CreatedByUser)
                .WithMany(p => p.CreatedExamStructures)
                .HasForeignKey(d => d.CreatedBy)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 15. exam_sets
        modelBuilder.Entity<ExamSet>(entity =>
        {
            entity.ToTable("exam_sets", t =>
            {
                t.HasCheckConstraint("ck_exam_sets_status", "status IN ('DRAFT', 'SUBMITTED_FOR_REVIEW', 'OFFICIAL', 'REJECTED', 'NEEDS_REVISION')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.StructureId).HasColumnName("structure_id").IsRequired();
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.CreatedBy).HasColumnName("created_by");
            entity.Property(e => e.SetCode).HasColumnName("set_code").HasMaxLength(50).IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(30).HasDefaultValue("DRAFT").IsRequired();
            entity.Property(e => e.ApprovedBy).HasColumnName("approved_by");
            entity.Property(e => e.ReviewNotes).HasColumnName("review_notes");
            entity.Property(e => e.SubmittedAt).HasColumnName("submitted_at");
            entity.Property(e => e.ApprovedAt).HasColumnName("approved_at");
            entity.Property(e => e.GeneratedAt).HasColumnName("generated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.IsSampleSet).HasColumnName("is_sample_set").HasDefaultValue(false);
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();

            entity.HasIndex(e => e.StructureId).HasDatabaseName("ix_exam_sets_structure");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_exam_sets_course");
            entity.HasIndex(e => e.CreatedBy).HasDatabaseName("ix_exam_sets_creator");
            entity.HasIndex(e => e.ApprovedBy).HasDatabaseName("ix_exam_sets_approver");
            entity.HasIndex(e => e.Status).HasDatabaseName("ix_exam_sets_status");
            entity.HasIndex(e => new { e.CourseId, e.IsSampleSet }).HasDatabaseName("ix_exam_sets_sample");
            entity.HasIndex(e => e.StructureId, "uq_exam_sets_active_sample_structure")
                .IsUnique()
                .HasFilter("is_sample_set = true AND is_active = true AND status <> 'REJECTED'");
            entity.HasIndex(e => new { e.CourseId, e.SetCode }, "uq_exam_sets_active_course_set_code")
                .IsUnique()
                .HasFilter("is_active = true");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.ExamSets)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Creator)
                .WithMany()
                .HasForeignKey(d => d.CreatedBy)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.Approver)
                .WithMany()
                .HasForeignKey(d => d.ApprovedBy)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 16. exam_set_questions
        modelBuilder.Entity<ExamSetQuestion>(entity =>
        {
            entity.ToTable("exam_set_questions");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ExamSetId).HasColumnName("exam_set_id").IsRequired();
            entity.Property(e => e.ExamQuestionId).HasColumnName("exam_question_id").IsRequired();
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1);
            entity.HasIndex(e => e.ExamSetId).HasDatabaseName("ix_exam_set_questions_set");
            entity.HasIndex(e => e.ExamQuestionId).HasDatabaseName("ix_exam_set_questions_question");

            entity.HasOne(d => d.ExamSet)
                .WithMany(p => p.ExamSetQuestions)
                .HasForeignKey(d => d.ExamSetId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.ExamQuestion)
                .WithMany(p => p.ExamSetQuestions)
                .HasForeignKey(d => d.ExamQuestionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 17. mock_exam_quotas
        modelBuilder.Entity<MockExamQuota>(entity =>
        {
            entity.ToTable("mock_exam_quotas", t =>
            {
                t.HasCheckConstraint("ck_mock_exam_quotas_count", "used_count >= 0");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.QuotaDate).HasColumnName("quota_date").IsRequired();
            entity.Property(e => e.UsedCount).HasColumnName("used_count").HasDefaultValue(0);
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => new { e.StudentId, e.CourseId, e.QuotaDate }).IsUnique().HasDatabaseName("ix_mock_exam_quotas_lookup");

            entity.HasOne(d => d.Student)
                .WithMany(p => p.MockExamQuotas)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Course)
                .WithMany(p => p.MockExamQuotas)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 18. mock_exam_sessions
        modelBuilder.Entity<MockExamSession>(entity =>
        {
            entity.ToTable("mock_exam_sessions", t =>
            {
                t.HasCheckConstraint("ck_mock_sessions_status", "status IN ('in_progress', 'submitted', 'graded', 'abandoned')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.HasFollowUp).HasColumnName("has_follow_up").HasDefaultValue(false);
            entity.Property(e => e.StartedAt).HasColumnName("started_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.ExpiresAt).HasColumnName("expires_at").IsRequired();
            entity.Property(e => e.PausedAt).HasColumnName("paused_at").IsConcurrencyToken();
            entity.Property(e => e.ClosedPartCount).HasColumnName("closed_part_count");
            entity.Property(e => e.GradingClaimedAt).HasColumnName("grading_claimed_at");
            entity.Property(e => e.SubmittedAt).HasColumnName("submitted_at");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("in_progress");
            entity.Property(e => e.TotalScore).HasColumnName("total_score").HasPrecision(4, 2);
            entity.HasIndex(e => new { e.StudentId, e.StartedAt }).HasDatabaseName("ix_mock_exam_sessions_student");
            entity.HasIndex(e => new { e.StudentId, e.Status, e.StartedAt }).HasDatabaseName("ix_mock_exam_sessions_student_status");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_mock_exam_sessions_course");
            entity.HasIndex(e => new { e.Status, e.ExpiresAt }).HasDatabaseName("ix_mock_exam_sessions_status_expires");

            entity.HasOne(d => d.Student)
                .WithMany(p => p.MockExamSessions)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Course)
                .WithMany(p => p.MockExamSessions)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 19. mock_exam_answers
        modelBuilder.Entity<MockExamAnswer>(entity =>
        {
            entity.ToTable("mock_exam_answers", t =>
            {
                t.HasCheckConstraint("ck_mock_answers_status", "status IN ('pending', 'answered', 'graded', 'failed')");
                t.HasCheckConstraint("ck_mock_answers_input_modality", "input_modality IN ('VOICE', 'TEXT')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.SessionId).HasColumnName("session_id").IsRequired();
            entity.Property(e => e.QuestionId).HasColumnName("question_id").IsRequired();
            entity.Property(e => e.QuestionItemId).HasColumnName("question_item_id");
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1);
            entity.Property(e => e.AnswerText).HasColumnName("answer_text");
            entity.Property(e => e.InputModality).HasColumnName("input_modality").HasMaxLength(16).HasDefaultValue("VOICE").IsRequired();
            entity.Property(e => e.InitialVoiceTranscript).HasColumnName("initial_voice_transcript");
            entity.Property(e => e.TimeTakenSeconds).HasColumnName("time_taken_seconds").HasDefaultValue(0);
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("answered");
            entity.Property(e => e.AnsweredAt).HasColumnName("answered_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.IsFollowUp).HasColumnName("is_follow_up").HasDefaultValue(false);
            entity.Property(e => e.ParentAnswerId).HasColumnName("parent_answer_id");
            entity.Property(e => e.PromptText).HasColumnName("prompt_text");
            entity.HasIndex(e => e.SessionId).HasDatabaseName("ix_mock_exam_answers_session");
            entity.HasIndex(e => new { e.SessionId, e.OrderIndex }).HasDatabaseName("ix_mock_exam_answers_session_order");
            entity.HasIndex(e => e.QuestionId).HasDatabaseName("ix_mock_exam_answers_question");
            entity.HasIndex(e => new { e.QuestionItemId, e.QuestionId })
                .HasFilter("question_item_id IS NOT NULL")
                .HasDatabaseName("ix_mock_exam_answers_question_item");
            entity.HasIndex(e => new { e.SessionId, e.QuestionId, e.QuestionItemId })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasFilter("is_follow_up = false AND parent_answer_id IS NULL")
                .HasDatabaseName("uq_mock_exam_answers_session_question_item");
            entity.HasIndex(e => e.ParentAnswerId).HasDatabaseName("ix_mock_exam_answers_parent");

            entity.HasOne(d => d.Session)
                .WithMany(p => p.Answers)
                .HasForeignKey(d => d.SessionId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Question)
                .WithMany(p => p.MockExamAnswers)
                .HasForeignKey(d => d.QuestionId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.QuestionItem)
                .WithMany(i => i.MockExamAnswers)
                .HasForeignKey(d => new { d.QuestionItemId, d.QuestionId })
                .HasPrincipalKey(i => new { i.Id, i.PracticeQuestionId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_mock_exam_answers_question_item_question");

            entity.HasOne(d => d.ParentAnswer)
                .WithMany(p => p.FollowUpAnswers)
                .HasForeignKey(d => d.ParentAnswerId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 20. official_exam_sessions
        modelBuilder.Entity<OfficialExamSession>(entity =>
        {
            entity.ToTable("official_exam_sessions", t =>
            {
                t.HasCheckConstraint("ck_official_sessions_status", "status IN ('scheduled', 'in_progress', 'grading', 'auditing', 'concluded', 'cancelled')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.SemesterId).HasColumnName("semester_id").IsRequired();
            entity.Property(e => e.ExamStructureId).HasColumnName("exam_structure_id");
            entity.Property(e => e.Title).HasColumnName("title").HasMaxLength(255).IsRequired();
            entity.Property(e => e.ExamDate).HasColumnName("exam_date").IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("scheduled");
            entity.Property(e => e.CreatedBy).HasColumnName("created_by");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_official_exam_sessions_course");
            entity.HasIndex(e => e.SemesterId).HasDatabaseName("ix_official_exam_sessions_semester");
            entity.HasIndex(e => e.ExamStructureId).HasDatabaseName("ix_official_exam_sessions_structure");
            entity.HasIndex(e => e.CreatedBy).HasDatabaseName("ix_official_exam_sessions_creator");

            entity.HasOne(d => d.Course)
                .WithMany(p => p.OfficialExamSessions)
                .HasForeignKey(d => d.CourseId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Semester)
                .WithMany(p => p.OfficialExamSessions)
                .HasForeignKey(d => d.SemesterId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.ExamStructure)
                .WithMany(p => p.OfficialExamSessions)
                .HasForeignKey(d => d.ExamStructureId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.CreatedByUser)
                .WithMany()
                .HasForeignKey(d => d.CreatedBy)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 21. real_exam_session_shifts
        modelBuilder.Entity<RealExamSessionShift>(entity =>
        {
            entity.ToTable("real_exam_session_shifts", t =>
            {
                t.HasCheckConstraint("ck_shifts_time", "end_time > start_time");
                t.HasCheckConstraint("ck_shifts_status", "status IN ('scheduled', 'in_progress', 'completed', 'cancelled')");
                t.HasCheckConstraint("ck_shifts_max_seats", "max_seats >= 1 AND max_seats <= 40");
                t.HasCheckConstraint("ck_shifts_check_in_photo_policy", "check_in_photo_policy IN ('REQUIRED_WITH_PROCTOR_FALLBACK', 'REQUIRED_PHOTO_ONLY', 'DISABLED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.SessionId).HasColumnName("session_id").IsRequired();
            entity.Property(e => e.ShiftName).HasColumnName("shift_name").HasMaxLength(100).IsRequired();
            entity.Property(e => e.RoomLab).HasColumnName("room_lab").HasMaxLength(50).IsRequired();
            entity.Property(e => e.MaxSeats).HasColumnName("max_seats").HasDefaultValue(24).IsRequired();
            entity.Property(e => e.StartTime).HasColumnName("start_time").IsRequired();
            entity.Property(e => e.EndTime).HasColumnName("end_time").IsRequired();
            entity.Property(e => e.ProctorUserId).HasColumnName("proctor_user_id");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("scheduled");
            entity.Property(e => e.CheckInPhotoPolicy).HasColumnName("check_in_photo_policy").HasMaxLength(40).HasDefaultValue("REQUIRED_WITH_PROCTOR_FALLBACK").IsRequired();
            entity.Property(e => e.AllowMultipleDisplays).HasColumnName("allow_multiple_displays").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.EnforceUniqueDevice).HasColumnName("enforce_unique_device").HasDefaultValue(true).IsRequired();
            entity.Property(e => e.EnableKeyboardLockdown).HasColumnName("enable_keyboard_lockdown").HasDefaultValue(true).IsRequired();
            entity.Property(e => e.EnableFocusMonitoring).HasColumnName("enable_focus_monitoring").HasDefaultValue(true).IsRequired();
            entity.Property(e => e.PolicyVersion).HasColumnName("policy_version").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.ExtensionSettingsJson).HasColumnName("extension_settings_json").HasColumnType("jsonb");
            entity.Property(e => e.IsExamPublished).HasColumnName("is_exam_published").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.PublishedAt).HasColumnName("published_at");
            entity.Property(e => e.GradingFinalizedAt).HasColumnName("grading_finalized_at");
            entity.Property(e => e.ExaminerUserId).HasColumnName("examiner_user_id");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.SessionId).HasDatabaseName("ix_real_exam_shifts_session");
            entity.HasIndex(e => e.ProctorUserId).HasDatabaseName("ix_real_exam_shifts_proctor");
            entity.HasIndex(e => e.ExaminerUserId).HasDatabaseName("ix_real_exam_shifts_examiner");

            entity.HasOne(d => d.Session)
                .WithMany(p => p.Shifts)
                .HasForeignKey(d => d.SessionId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.ProctorUser)
                .WithMany(p => p.ProctoredShifts)
                .HasForeignKey(d => d.ProctorUserId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.ExaminerUser)
                .WithMany()
                .HasForeignKey(d => d.ExaminerUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 22. student_exam_tickets
        modelBuilder.Entity<ExamRecoveryIncident>(entity =>
        {
            entity.ToTable("exam_recovery_incidents");
            entity.Property(i => i.CompensationSeconds).HasDefaultValue(0);
            entity.HasIndex(i => i.TicketId).IsUnique().HasFilter("\"Kind\" = 'SESSION_INTERRUPTED' AND \"Status\" IN ('OPEN','FORWARDED','APPROVED')");
            entity.HasKey(i => i.Id);
            entity.HasOne<StudentExamTicket>().WithMany().HasForeignKey(i => i.TicketId).OnDelete(DeleteBehavior.Restrict);
            entity.HasIndex(i => new { i.TicketId, i.Status });
            entity.Property(i => i.Kind).HasMaxLength(40);
            entity.Property(i => i.Status).HasMaxLength(30);
            entity.Property(i => i.CaptureId).HasMaxLength(128);
            entity.Property(i => i.Reason).HasMaxLength(500);
        });

        modelBuilder.Entity<StudentExamTicket>(entity =>
        {
            entity.Property(t => t.FinishedRoleplayQuestionIds).HasColumnName("finished_roleplay_question_ids")
                .HasColumnType("uuid[]").HasDefaultValueSql("'{}'::uuid[]");
            entity.Property(t => t.ResumeState).HasColumnName("resume_state").HasMaxLength(24);
            entity.Property(t => t.CompensatedSeconds).HasColumnName("compensated_seconds").HasDefaultValue(0);
            entity.Property(t => t.PendingAnswerCount).HasColumnName("pending_answer_count").HasDefaultValue(0);
            entity.Property(t => t.LastSyncAt).HasColumnName("last_sync_at");
            entity.ToTable("student_exam_tickets", t =>
            {
                t.HasCheckConstraint("ck_tickets_seat", "seat_number >= 1 AND seat_number <= 40");
                t.HasCheckConstraint("ck_tickets_status", "status IN ('SCHEDULED', 'IN_PROGRESS', 'SUBMITTED', 'AI_GRADED', 'AUDITED', 'PUBLISHED', 'LOCKED')");
                t.HasCheckConstraint("ck_tickets_ack_status", "student_acknowledgement_status IN ('PENDING', 'ACKNOWLEDGED', 'APPEALED')");
                t.HasCheckConstraint("ck_tickets_direct_check_in_verification_status", "direct_check_in_verification_status IN ('NONE', 'PENDING', 'CONFIRMED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.ExamCode).HasColumnName("exam_code").HasMaxLength(64);
            entity.Property(e => e.SeatNumber).HasColumnName("seat_number").IsRequired();
            entity.Property(e => e.IpAddress).HasColumnName("ip_address").HasMaxLength(45);
            entity.Property(e => e.AudioObjectKey).HasColumnName("audio_object_key").HasMaxLength(512);
            entity.Property(e => e.AudioR2Url).HasColumnName("audio_r2_url").HasMaxLength(1024);
            entity.Property(e => e.AudioHashSha256).HasColumnName("audio_hash_sha256").HasMaxLength(64);
            entity.Property(e => e.AudioVerifiedAt).HasColumnName("audio_verified_at");
            entity.Property(e => e.CheckInPhotoObjectKey).HasColumnName("check_in_photo_object_key").HasMaxLength(500);
            entity.Property(e => e.CheckInPhotoSha256).HasColumnName("check_in_photo_sha256").HasMaxLength(64);
            entity.Property(e => e.CheckInPhotoCapturedAt).HasColumnName("check_in_photo_captured_at");
            entity.Property(e => e.DirectCheckInVerificationStatus).HasColumnName("direct_check_in_verification_status").HasMaxLength(20).HasDefaultValue("NONE").IsRequired();
            entity.Property(e => e.DirectCheckInVerificationRequestedAt).HasColumnName("direct_check_in_verification_requested_at");
            entity.Property(e => e.DirectCheckInVerificationReason).HasColumnName("direct_check_in_verification_reason").HasMaxLength(500);
            entity.Property(e => e.DirectCheckInVerificationConfirmedBy).HasColumnName("direct_check_in_verification_confirmed_by");
            entity.Property(e => e.DirectCheckInVerificationConfirmedAt).HasColumnName("direct_check_in_verification_confirmed_at");
            entity.Property(e => e.DirectCheckInVerificationNote).HasColumnName("direct_check_in_verification_note").HasMaxLength(500);
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("SCHEDULED");
            entity.Property(e => e.StudentAcknowledgementStatus).HasColumnName("student_acknowledgement_status").HasMaxLength(20).HasDefaultValue("PENDING").IsRequired();
            entity.Property(e => e.GradesPublishedAt).HasColumnName("grades_published_at");
            entity.Property(e => e.IsLocked).HasColumnName("is_locked").HasDefaultValue(false);
            entity.Property(e => e.CheckedInAt).HasColumnName("checked_in_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();
            entity.Property(e => e.SubmittedAt).HasColumnName("submitted_at");
            entity.HasIndex(e => e.ShiftId).HasDatabaseName("ix_student_exam_tickets_shift");
            entity.HasIndex(e => e.StudentId).HasDatabaseName("ix_student_exam_tickets_student");
            entity.HasIndex(e => e.ExamCode).IsUnique().HasFilter("exam_code IS NOT NULL")
                .HasDatabaseName("uq_student_exam_tickets_exam_code");
            entity.HasIndex(e => new { e.ShiftId, e.SeatNumber }).IsUnique().HasDatabaseName("uq_tickets_seat");
            entity.HasIndex(e => new { e.ShiftId, e.StudentId }).IsUnique().HasDatabaseName("uq_tickets_student");

            entity.HasOne(d => d.Shift)
                .WithMany(p => p.StudentExamTickets)
                .HasForeignKey(d => d.ShiftId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Student)
                .WithMany(p => p.ExamTickets)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.DirectCheckInVerificationConfirmedByUser)
                .WithMany()
                .HasForeignKey(d => d.DirectCheckInVerificationConfirmedBy)
                .OnDelete(DeleteBehavior.Restrict);
        });


        // 22b. exam_anti_cheat_logs
        modelBuilder.Entity<ExamAntiCheatLog>(entity =>
        {
            entity.ToTable("exam_anti_cheat_logs", t =>
            {
                t.HasCheckConstraint("ck_anti_cheat_severity", "severity IN ('low', 'medium', 'high', 'critical')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TicketId).HasColumnName("ticket_id").IsRequired();
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.EventType).HasColumnName("event_type").HasMaxLength(50).IsRequired();
            entity.Property(e => e.Severity).HasColumnName("severity").HasMaxLength(20).HasDefaultValue("medium").IsRequired();
            entity.Property(e => e.Details).HasColumnName("details");
            entity.Property(e => e.ViolationCount).HasColumnName("violation_count").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.OccurredAt).HasColumnName("occurred_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasIndex(e => e.TicketId).HasDatabaseName("ix_exam_anti_cheat_logs_ticket");
            entity.HasIndex(e => e.ShiftId).HasDatabaseName("ix_exam_anti_cheat_logs_shift");
            entity.HasIndex(e => e.StudentId).HasDatabaseName("ix_exam_anti_cheat_logs_student");
            entity.HasIndex(e => e.OccurredAt).HasDatabaseName("ix_exam_anti_cheat_logs_occurred");

            entity.HasOne(e => e.Ticket)
                .WithMany(t => t.AntiCheatLogs)
                .HasForeignKey(e => e.TicketId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_anti_cheat_logs_ticket");

            entity.HasOne(e => e.Shift)
                .WithMany(s => s.AntiCheatLogs)
                .HasForeignKey(e => e.ShiftId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_anti_cheat_logs_shift");

            entity.HasOne(e => e.Student)
                .WithMany(u => u.AntiCheatLogs)
                .HasForeignKey(e => e.StudentId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_anti_cheat_logs_student");
        });

        // 23. exam_question_submissions
        modelBuilder.Entity<ExamQuestionSubmission>(entity =>
        {
            entity.Property(e => e.RequiresPronunciationReview).HasColumnName("requires_pronunciation_review");
            entity.Property(e => e.SelectedTakeNumber).HasColumnName("selected_take_number");
            entity.Property(e => e.RecordingFinalized).HasColumnName("recording_finalized");
            entity.Property(e => e.RecordingCount).HasColumnName("recording_count");
            entity.ToTable("exam_question_submissions", t =>
            {
                t.HasCheckConstraint("ck_submissions_grading_status", "grading_status IN ('draft', 'pending', 'transcribing', 'transcribed', 'ai_graded', 'audited', 'failed')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TicketId).HasColumnName("ticket_id").IsRequired();
            entity.Property(e => e.ExamQuestionId).HasColumnName("exam_question_id").IsRequired();
            entity.Property(e => e.AudioR2Url).HasColumnName("audio_r2_url");
            entity.Property(e => e.AudioHashSha256).HasColumnName("audio_hash_sha256").HasMaxLength(64);
            entity.Property(e => e.TranscriptWhisper).HasColumnName("transcript_whisper");
            entity.Property(e => e.TimestampsWhisper).HasColumnName("timestamps_whisper").HasColumnType("jsonb");
            entity.Property(e => e.TimeSpentSeconds).HasColumnName("time_spent_seconds").HasDefaultValue(0);
            entity.Property(e => e.AiScore).HasColumnName("ai_score").HasPrecision(4, 2);
            entity.Property(e => e.FinalScore).HasColumnName("final_score").HasPrecision(4, 2);
            entity.Property(e => e.GradingStatus).HasColumnName("grading_status").HasMaxLength(20).HasDefaultValue("pending");
            entity.Property(e => e.IsSuspicious).HasColumnName("is_suspicious").HasDefaultValue(false);
            entity.Property(e => e.SuspiciousReason).HasColumnName("suspicious_reason");
            entity.Property(e => e.GradingStartedAt).HasColumnName("grading_started_at");
            entity.Property(e => e.SubmittedAt).HasColumnName("submitted_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.TicketId).HasDatabaseName("ix_exam_question_submissions_ticket");
            entity.HasIndex(e => e.ExamQuestionId).HasDatabaseName("ix_exam_question_submissions_question");

            entity.HasOne(d => d.Ticket)
                .WithMany(p => p.Submissions)
                .HasForeignKey(d => d.TicketId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.ExamQuestion)
                .WithMany(p => p.Submissions)
                .HasForeignKey(d => d.ExamQuestionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 23b. pronunciation_assessments (3NF bảng #54 — 1:1 với exam_question_submissions)
        modelBuilder.Entity<PronunciationAssessment>(entity =>
        {
            entity.ToTable("pronunciation_assessments", t =>
            {
                t.HasCheckConstraint("ck_pronunciation_assessments_mode", "assessment_mode IN ('SCRIPTED', 'UNSCRIPTED')");
                t.HasCheckConstraint(
                    "ck_pronunciation_assessments_scores",
                    "accuracy_score BETWEEN 0 AND 100 AND fluency_score BETWEEN 0 AND 100 AND pronunciation_score BETWEEN 0 AND 100 AND (prosody_score IS NULL OR prosody_score BETWEEN 0 AND 100) AND (completeness_score IS NULL OR completeness_score BETWEEN 0 AND 100)");
                t.HasCheckConstraint(
                    "ck_pronunciation_assessments_counts",
                    "pause_count >= 0 AND mispronounced_word_count >= 0 AND omission_count >= 0 AND (speech_rate_wpm IS NULL OR speech_rate_wpm >= 0)");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ExamSubmissionId).HasColumnName("exam_submission_id").IsRequired();
            entity.Property(e => e.Provider).HasColumnName("provider").HasMaxLength(40).HasDefaultValue("azure_speech").IsRequired();
            entity.Property(e => e.AssessmentMode).HasColumnName("assessment_mode").HasMaxLength(20).HasDefaultValue("UNSCRIPTED").IsRequired();
            entity.Property(e => e.Locale).HasColumnName("locale").HasMaxLength(20).HasDefaultValue("en-US").IsRequired();
            entity.Property(e => e.AccuracyScore).HasColumnName("accuracy_score").HasPrecision(5, 2).IsRequired();
            entity.Property(e => e.FluencyScore).HasColumnName("fluency_score").HasPrecision(5, 2).IsRequired();
            entity.Property(e => e.ProsodyScore).HasColumnName("prosody_score").HasPrecision(5, 2);
            entity.Property(e => e.CompletenessScore).HasColumnName("completeness_score").HasPrecision(5, 2);
            entity.Property(e => e.PronunciationScore).HasColumnName("pronunciation_score").HasPrecision(5, 2).IsRequired();
            entity.Property(e => e.SpeechRateWpm).HasColumnName("speech_rate_wpm").HasPrecision(6, 2);
            entity.Property(e => e.PauseCount).HasColumnName("pause_count").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.MispronouncedWordCount).HasColumnName("mispronounced_word_count").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.OmissionCount).HasColumnName("omission_count").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.WordDetailsJson)
                .HasColumnName("word_details_json")
                .HasColumnType("jsonb")
                .HasDefaultValue("[]")
                .IsRequired();
            entity.Property(e => e.AssessedAt).HasColumnName("assessed_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();

            entity.HasIndex(e => e.ExamSubmissionId)
                .IsUnique()
                .HasDatabaseName("uq_pronunciation_assessments_exam_submission_id");

            entity.HasOne(e => e.ExamSubmission)
                .WithOne(s => s.PronunciationAssessment)
                .HasForeignKey<PronunciationAssessment>(e => e.ExamSubmissionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<RecordingTake>(entity =>
        {
            entity.ToTable("recording_takes");
            entity.HasKey(e => new { e.SubmissionId, e.TakeNumber });
            entity.HasOne<ExamQuestionSubmission>().WithMany(e => e.RecordingTakes)
                .HasForeignKey(e => e.SubmissionId).OnDelete(DeleteBehavior.Cascade);
            entity.Property(e => e.SubmissionId).HasColumnName("submission_id");
            entity.Property(e => e.TakeNumber).HasColumnName("take_number");
            entity.Property(e => e.ObjectKey).HasColumnName("object_key");
            entity.HasIndex(e => e.ObjectKey).IsUnique();
            entity.Property(e => e.Hash).HasColumnName("hash");
            entity.Property(e => e.VerifiedAt).HasColumnName("verified_at");
            entity.Property(e => e.InitialTranscript).HasColumnName("initial_transcript");
            entity.Property(e => e.Transcript).HasColumnName("transcript");
            entity.Property(e => e.EditRatio).HasColumnName("edit_ratio");
            entity.Property(e => e.Timestamps).HasColumnName("timestamps");
            entity.Property(e => e.TimeSpentSeconds).HasColumnName("time_spent_seconds");
        });

        modelBuilder.Entity<PendingRecordingDeletion>(entity =>
        {
            entity.ToTable("pending_recording_deletions");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id");
            entity.Property(e => e.ObjectKey).HasColumnName("object_key").HasMaxLength(512);
            entity.Property(e => e.DeleteAfterUtc).HasColumnName("delete_after_utc");
            entity.HasIndex(e => e.DeleteAfterUtc);
        });

        modelBuilder.Entity<GradingJob>(entity =>
        {
            entity.Property(e => e.WaitForSectionStateId).HasColumnName("wait_for_section_state_id");
            entity.ToTable("grading_jobs", t =>
            {
                t.HasCheckConstraint("ck_grading_jobs_status", "status IN ('pending', 'processing', 'completed', 'failed')");
                t.HasCheckConstraint("ck_grading_jobs_attempt_count", "attempt_count >= 0");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.SubmissionId).HasColumnName("submission_id").IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("pending");
            entity.Property(e => e.AttemptCount).HasColumnName("attempt_count").HasDefaultValue(0);
            entity.Property(e => e.NextAttemptAt).HasColumnName("next_attempt_at");
            entity.Property(e => e.LockedUntil).HasColumnName("locked_until");
            entity.Property(e => e.LastError).HasColumnName("last_error");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.CompletedAt).HasColumnName("completed_at");
            entity.HasIndex(e => e.SubmissionId).IsUnique().HasDatabaseName("uq_grading_jobs_submission");
            entity.HasIndex(e => new { e.Status, e.NextAttemptAt, e.LockedUntil }).HasDatabaseName("ix_grading_jobs_dispatch");
            entity.HasOne(e => e.Submission)
                .WithOne(e => e.GradingJob)
                .HasForeignKey<GradingJob>(e => e.SubmissionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 24. lecturer_audits
        modelBuilder.Entity<LecturerAudit>(entity =>
        {
            entity.ToTable("lecturer_audits", t =>
            {
                t.HasCheckConstraint("ck_lecturer_audits_scores", "original_ai_score >= 0 AND audited_score >= 0");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TicketId).HasColumnName("ticket_id").IsRequired();
            entity.Property(e => e.LecturerId).HasColumnName("lecturer_id").IsRequired();
            entity.Property(e => e.OriginalAiScore).HasColumnName("original_ai_score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.AuditedScore).HasColumnName("audited_score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.OverrideReason).HasColumnName("override_reason").IsRequired();
            entity.Property(e => e.IsLocked).HasColumnName("is_locked").HasDefaultValue(false);
            entity.Property(e => e.AuditedAt).HasColumnName("audited_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.TicketId).IsUnique().HasDatabaseName("ix_lecturer_audits_ticket");
            entity.HasIndex(e => e.LecturerId).HasDatabaseName("ix_lecturer_audits_lecturer");

            entity.HasOne(d => d.Ticket)
                .WithOne(p => p.LecturerAudit)
                .HasForeignKey<LecturerAudit>(d => d.TicketId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Lecturer)
                .WithMany(p => p.LecturerAudits)
                .HasForeignKey(d => d.LecturerId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 25. lecturer_audit_details
        modelBuilder.Entity<LecturerAuditDetail>(entity =>
        {
            entity.ToTable("lecturer_audit_details", t =>
            {
                t.HasCheckConstraint("ck_audit_details_scores", "ai_score >= 0 AND audited_score >= 0");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.AuditId).HasColumnName("audit_id").IsRequired();
            entity.Property(e => e.CriterionId).HasColumnName("criterion_id").IsRequired();
            entity.Property(e => e.SubmissionId).HasColumnName("submission_id");
            entity.Property(e => e.AiScore).HasColumnName("ai_score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.AuditedScore).HasColumnName("audited_score").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.LecturerComment).HasColumnName("lecturer_comment");
            entity.HasIndex(e => e.AuditId).HasDatabaseName("ix_lecturer_audit_details_audit");
            entity.HasIndex(e => e.CriterionId).HasDatabaseName("ix_lecturer_audit_details_criterion");
            entity.HasIndex(e => e.SubmissionId).HasDatabaseName("ix_lecturer_audit_details_submission");

            entity.HasOne(d => d.Audit)
                .WithMany(p => p.Details)
                .HasForeignKey(d => d.AuditId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Criterion)
                .WithMany(p => p.LecturerAuditDetails)
                .HasForeignKey(d => d.CriterionId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.Submission)
                .WithMany()
                .HasForeignKey(d => d.SubmissionId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 26. dead_letter_queues
        modelBuilder.Entity<DeadLetterQueue>(entity =>
        {
            entity.ToTable("dead_letter_queues", t =>
            {
                t.HasCheckConstraint("ck_dlq_status", "status IN ('pending', 'resolved', 'abandoned')");
                t.HasCheckConstraint("ck_dlq_flow_type", "flow_type IN ('PRACTICE', 'MOCK_EXAM', 'OFFICIAL_EXAM', 'IN_CLASS_EXAM')");
                t.HasCheckConstraint("ck_dlq_managed_role", "managed_by_role IN ('admin', 'examination_officer', 'lecturer')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TaskType).HasColumnName("task_type").HasMaxLength(50).IsRequired();
            entity.Property(e => e.CorrelationId).HasColumnName("correlation_id");
            entity.Property(e => e.PayloadJson).HasColumnName("payload_json").HasColumnType("jsonb").IsRequired();
            entity.Property(e => e.ErrorMessage).HasColumnName("error_message").IsRequired();
            entity.Property(e => e.RetryCount).HasColumnName("retry_count").HasDefaultValue(0);
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("pending");
            entity.Property(e => e.FlowType).HasColumnName("flow_type").HasMaxLength(30).IsRequired().HasDefaultValue("OFFICIAL_EXAM");
            entity.Property(e => e.ManagedByRole).HasColumnName("managed_by_role").HasMaxLength(30).IsRequired().HasDefaultValue("examination_officer");
            entity.Property(e => e.ResolvedByUserId).HasColumnName("resolved_by_user_id");
            entity.Property(e => e.ResolutionNotes).HasColumnName("resolution_notes");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.NextRetryAt).HasColumnName("next_retry_at");
            entity.Property(e => e.LastAttemptAt).HasColumnName("last_attempt_at");
            entity.Property(e => e.ResolvedAt).HasColumnName("resolved_at");
            entity.HasIndex(e => new { e.Status, e.CreatedAt }).HasDatabaseName("ix_dead_letter_queues_status");
            entity.HasIndex(e => new { e.Status, e.NextRetryAt }).HasDatabaseName("ix_dead_letter_queues_retry");
            entity.HasIndex(e => new { e.TaskType, e.CorrelationId, e.Status }).HasDatabaseName("ix_dead_letter_queues_correlation");
            entity.HasIndex(e => new { e.FlowType, e.Status }).HasDatabaseName("ix_dlq_flow_status");
            entity.HasIndex(e => new { e.ManagedByRole, e.Status }).HasDatabaseName("ix_dlq_managed_role");

            entity.HasOne(e => e.ResolvedByUser)
                .WithMany()
                .HasForeignKey(e => e.ResolvedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 27. audit_logs
        modelBuilder.Entity<AuditLog>(entity =>
        {
            entity.ToTable("audit_logs");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.UserId).HasColumnName("user_id");
            entity.Property(e => e.Action).HasColumnName("action").HasMaxLength(50).IsRequired();
            entity.Property(e => e.EntityName).HasColumnName("entity_name").HasMaxLength(100).IsRequired();
            entity.Property(e => e.EntityId).HasColumnName("entity_id");
            entity.Property(e => e.OldValues).HasColumnName("old_values").HasColumnType("jsonb").HasConversion(JsonbStringConverter);
            entity.Property(e => e.NewValues).HasColumnName("new_values").HasColumnType("jsonb").HasConversion(JsonbStringConverter);
            entity.Property(e => e.IpAddress).HasColumnName("ip_address").HasMaxLength(45);
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.HasIndex(e => e.UserId).HasDatabaseName("ix_audit_logs_user");
            entity.HasIndex(e => new { e.EntityName, e.EntityId }).HasDatabaseName("ix_audit_logs_entity");
            entity.HasIndex(e => e.CreatedAt).HasDatabaseName("ix_audit_logs_created");
            entity.HasIndex(e => new { e.UserId, e.Action, e.EntityId }).HasDatabaseName("ix_audit_logs_user_action_entity");

            entity.HasOne(d => d.User)
                .WithMany(p => p.AuditLogs)
                .HasForeignKey(d => d.UserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 28. appeal_requests
        modelBuilder.Entity<AppealRequest>(entity =>
        {
            entity.ToTable("appeal_requests", t =>
            {
                t.HasCheckConstraint("ck_appeal_requests_scope", "(target_item_id IS NULL OR target_question_id IS NOT NULL) AND (target_question_id IS NULL OR submission_id IS NULL)");
                t.HasCheckConstraint("ck_appeal_requests_status", "status IN ('SUBMITTED_TO_EXAM_OFFICE', 'ASSIGNED_TO_LECTURER', 'REGRADED_BY_LECTURER', 'APPROVED', 'REJECTED', 'CANCELLED')");
                t.HasCheckConstraint("ck_appeal_requests_scores", "(original_score IS NULL OR (original_score >= 0 AND original_score <= 10.00)) AND (proposed_score IS NULL OR (proposed_score >= 0 AND proposed_score <= 10.00))");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TicketId).HasColumnName("ticket_id").IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.SessionId).HasColumnName("session_id").IsRequired();
            entity.Property(e => e.SubmissionId).HasColumnName("submission_id");
            entity.Property(e => e.AnswerScoresJson).HasColumnName("answer_scores").HasColumnType("jsonb");
            entity.Property(e => e.TargetQuestionId).HasColumnName("target_question_id");
            entity.Property(e => e.TargetItemId).HasColumnName("target_item_id");
            entity.Property(e => e.Reason).HasColumnName("reason").IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(40).HasDefaultValue("SUBMITTED_TO_EXAM_OFFICE").IsRequired();
            entity.Property(e => e.AssignedTo).HasColumnName("assigned_to");
            entity.Property(e => e.ReviewedBy).HasColumnName("reviewed_by");
            entity.Property(e => e.Decision).HasColumnName("decision").HasMaxLength(50);
            entity.Property(e => e.OriginalScore).HasColumnName("original_score").HasPrecision(4, 2);
            entity.Property(e => e.ProposedScore).HasColumnName("proposed_score").HasPrecision(4, 2);
            entity.Property(e => e.ReviewNotes).HasColumnName("review_notes");
            entity.Property(e => e.DecisionNotes).HasColumnName("decision_notes");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.ResolvedAt).HasColumnName("resolved_at");

            entity.HasIndex(e => e.TicketId).HasDatabaseName("ix_appeal_requests_ticket");
            entity.HasIndex(e => e.StudentId).HasDatabaseName("ix_appeal_requests_student");
            entity.HasIndex(e => e.SessionId).HasDatabaseName("ix_appeal_requests_session");
            entity.HasIndex(e => new { e.AssignedTo, e.Status }).HasDatabaseName("ix_appeal_requests_assigned");
            entity.HasIndex(e => new { e.Status, e.CreatedAt }).HasDatabaseName("ix_appeal_requests_status");

            entity.HasOne(d => d.Ticket)
                .WithMany()
                .HasForeignKey(d => d.TicketId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Student)
                .WithMany()
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Session)
                .WithMany()
                .HasForeignKey(d => d.SessionId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Submission)
                .WithMany()
                .HasForeignKey(d => d.SubmissionId)
                .OnDelete(DeleteBehavior.SetNull);

            entity.HasOne(d => d.AssignedToUser)
                .WithMany()
                .HasForeignKey(d => d.AssignedTo)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.ReviewedByUser)
                .WithMany()
                .HasForeignKey(d => d.ReviewedBy)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 29. system_configs
        modelBuilder.Entity<SystemConfig>(entity =>
        {
            entity.ToTable("system_configs");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Key).HasColumnName("key").HasMaxLength(100).IsRequired();
            entity.HasIndex(e => e.Key).IsUnique().HasDatabaseName("ix_system_configs_key");
            entity.Property(e => e.Value).HasColumnName("value").HasMaxLength(500).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            entity.HasData(
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000027"),
                    Key = "MaxPracticeQuestionsPerSession",
                    Value = "10",
                    Description = "Số lượng câu hỏi luyện tập tối đa trong một phiên do Admin cấu hình",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000028"),
                    Key = "MinMixedPracticeQuestions",
                    Value = "3",
                    Description = "Số lượng câu hỏi luyện tập tối thiểu cho chế độ Dễ đến Khó do Admin cấu hình",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000029"),
                    Key = "MaxMixedPracticeQuestions",
                    Value = "10",
                    Description = "Số lượng câu hỏi luyện tập tối đa cho chế độ Dễ đến Khó do Admin cấu hình",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000030"),
                    Key = "TranscriptBufferSeconds",
                    Value = "60",
                    Description = "Thời gian đệm hiệu đính transcript mặc định (giây) do Admin cấu hình",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000031"),
                    Key = "MaxPracticeFollowUpQuestions",
                    Value = "2",
                    Description = "Số lượng câu hỏi follow-up luyện tập tối đa do Admin cấu hình (1-5 câu)",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000032"),
                    Key = "SessionInactivityTimeoutMinutes",
                    Value = "5",
                    Description = "Thời gian timeout không tương tác của phiên luyện tập (phút)",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000033"),
                    Key = "Practice:LiveEnabled",
                    Value = "true",
                    Description = "Bật/tắt chế độ luyện tập phỏng vấn phản biện trực tiếp (Gemini Live) toàn hệ thống",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000034"),
                    Key = "Practice:LiveMaxSessionsPerCoursePerDay",
                    Value = "3",
                    Description = "Số phiên luyện phỏng vấn Live tối đa mỗi ngày theo từng môn học (0-20)",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000035"),
                    Key = "Practice:LiveMaxDurationSeconds",
                    Value = "300",
                    Description = "Thời lượng tối đa cho mỗi phiên luyện phỏng vấn Live (60-600 giây)",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000036"),
                    Key = "Practice:LiveIdleTimeoutSeconds",
                    Value = "45",
                    Description = "Thời gian im lặng tối đa trước khi tự ngắt phiên phỏng vấn Live (15-120 giây)",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new SystemConfig
                {
                    Id = Guid.Parse("00000000-0000-0000-0000-000000000037"),
                    Key = "Practice:LiveMaxOffTopicStrikes",
                    Value = "2",
                    Description = "Số lần cảnh báo lạc đề tối đa trước khi ngắt phiên phỏng vấn Live (1-5)",
                    UpdatedAt = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                }
            );
        });

        // 30. in_class_exam_shifts
        modelBuilder.Entity<InClassExamShift>(entity =>
        {
            entity.ToTable("in_class_exam_shifts", t =>
            {
                t.HasCheckConstraint("ck_in_class_exam_shifts_status", "status IN ('SCHEDULED', 'IN_PROGRESS', 'FINALIZED', 'CLOSED')");
                t.HasCheckConstraint("ck_in_class_exam_shifts_time", "end_time >= start_time");
                t.HasCheckConstraint("ck_in_class_exam_shifts_pool_mode", "question_pool_mode IN ('ALL_COURSE_BANK', 'SELECTED_CLOS', 'SELECTED_POOL', 'QUESTION_TYPES')");
                t.HasCheckConstraint("ck_in_class_exam_shifts_total_questions", "total_questions_per_student >= 1 AND total_questions_per_student <= 10");
                t.HasCheckConstraint("ck_in_class_exam_shifts_exam_duration", "exam_duration_minutes IS NULL OR (exam_duration_minutes >= 1 AND exam_duration_minutes <= 60)");
                t.HasCheckConstraint("ck_in_class_exam_shifts_max_followup", "max_follow_up_questions >= 0 AND max_follow_up_questions <= 5");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ClassId).HasColumnName("class_id").IsRequired();
            entity.Property(e => e.LecturerId).HasColumnName("lecturer_id").IsRequired();
            entity.Property(e => e.ShiftName).HasColumnName("shift_name").HasMaxLength(255).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description");
            entity.Property(e => e.QuestionPoolMode).HasColumnName("question_pool_mode").HasMaxLength(30).HasDefaultValue("ALL_COURSE_BANK").IsRequired();
            entity.Property(e => e.SelectedQuestionIdsJson).HasColumnName("selected_question_ids").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
            entity.Property(e => e.SelectedDifficultiesJson).HasColumnName("selected_difficulties").HasColumnType("jsonb").HasDefaultValueSql("'[\"easy\",\"medium\",\"hard\"]'::jsonb").IsRequired();
            entity.Property(e => e.SelectedCloIdsJson).HasColumnName("selected_clo_ids").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
            entity.Property(e => e.TotalQuestionsPerStudent).HasColumnName("total_questions_per_student").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.HasFollowUp).HasColumnName("has_follow_up").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.MaxFollowUpQuestions).HasColumnName("max_follow_up_questions").HasDefaultValue(2).IsRequired();
            entity.Property(e => e.IsAutoPublishGrades).HasColumnName("is_auto_publish_grades").HasDefaultValue(true).IsRequired();
            entity.Property(e => e.StartTime).HasColumnName("start_time").IsRequired();
            entity.Property(e => e.EndTime).HasColumnName("end_time").IsRequired();
            entity.Property(e => e.ExamDurationMinutes).HasColumnName("exam_duration_minutes");
            entity.Property(e => e.TotpSecretKey).HasColumnName("totp_secret_key").HasMaxLength(128).IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("SCHEDULED").IsRequired();
            entity.Property(e => e.IsLocked).HasColumnName("is_locked").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.FinalizedAt).HasColumnName("finalized_at");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at");

            // ESR Index: Equality (ClassId, Status) -> Sort (CreatedAt DESC)
            entity.HasIndex(e => new { e.ClassId, e.Status, e.CreatedAt })
                .HasDatabaseName("ix_in_class_exam_shifts_class_status_created");

            entity.HasIndex(e => e.LecturerId)
                .HasDatabaseName("ix_in_class_exam_shifts_lecturer");

            entity.HasOne(d => d.Class)
                .WithMany(p => p.InClassExamShifts)
                .HasForeignKey(d => d.ClassId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Lecturer)
                .WithMany(p => p.InstructedInClassShifts)
                .HasForeignKey(d => d.LecturerId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 30b. in_class_shift_type_allocations (3NF — #59)
        modelBuilder.Entity<InClassShiftTypeAllocation>(entity =>
        {
            entity.ToTable("in_class_shift_type_allocations", t =>
            {
                t.HasCheckConstraint("ck_in_class_shift_type_allocations_count", "question_count BETWEEN 1 AND 10");
            });

            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.QuestionTypeId).HasColumnName("question_type_id").IsRequired();
            entity.Property(e => e.QuestionCount).HasColumnName("question_count").IsRequired();

            entity.HasIndex(e => new { e.ShiftId, e.QuestionTypeId })
                .IsUnique()
                .HasDatabaseName("uq_in_class_shift_type_allocations_shift_type");
            entity.HasIndex(e => e.QuestionTypeId)
                .HasDatabaseName("ix_in_class_shift_type_allocations_question_type");

            entity.HasOne(e => e.Shift)
                .WithMany(s => s.TypeAllocations)
                .HasForeignKey(e => e.ShiftId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_in_class_shift_type_allocations_shift");

            entity.HasOne(e => e.QuestionType)
                .WithMany(qt => qt.InClassShiftTypeAllocations)
                .HasForeignKey(e => e.QuestionTypeId)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_in_class_shift_type_allocations_question_type");
        });

        // 30c. in_class_shift_selected_questions (3NF — #60)
        modelBuilder.Entity<InClassShiftSelectedQuestion>(entity =>
        {
            entity.ToTable("in_class_shift_selected_questions");

            entity.HasKey(e => new { e.ShiftId, e.PracticeQuestionId });
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.PracticeQuestionId).HasColumnName("practice_question_id").IsRequired();

            entity.HasIndex(e => e.PracticeQuestionId)
                .HasDatabaseName("ix_in_class_shift_selected_questions_question");

            entity.HasOne(e => e.Shift)
                .WithMany(s => s.SelectedQuestions)
                .HasForeignKey(e => e.ShiftId)
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_in_class_shift_selected_questions_shift");

            entity.HasOne(e => e.PracticeQuestion)
                .WithMany()
                .HasForeignKey(e => e.PracticeQuestionId)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_in_class_shift_selected_questions_question");
        });

        // 31. in_class_shift_passwords
        modelBuilder.Entity<InClassShiftPassword>(entity =>
        {
            entity.ToTable("in_class_shift_passwords");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.PlainCode).HasColumnName("plain_code").HasMaxLength(10).IsRequired();
            entity.Property(e => e.PasswordHash).HasColumnName("password_hash").HasMaxLength(255).IsRequired();
            entity.Property(e => e.ValidFrom).HasColumnName("valid_from").IsRequired();
            entity.Property(e => e.ValidTo).HasColumnName("valid_to").IsRequired();
            entity.Property(e => e.GraceUntil).HasColumnName("grace_until");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");

            // Unique constraint chống ghi đúp mã OTP trong cùng một cửa sổ 5 phút khi giảng viên/dashboard polling đồng thời
            entity.HasIndex(e => new { e.ShiftId, e.ValidFrom })
                .IsUnique()
                .HasDatabaseName("uq_in_class_shift_passwords_shift_valid_from");

            // ESR Index: Equality (ShiftId) -> Range (ValidFrom, ValidTo)
            entity.HasIndex(e => new { e.ShiftId, e.ValidFrom, e.ValidTo })
                .HasDatabaseName("ix_in_class_shift_passwords_shift_valid");

            entity.HasOne(d => d.Shift)
                .WithMany(p => p.Passwords)
                .HasForeignKey(d => d.ShiftId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 32. in_class_shift_participants
        modelBuilder.Entity<InClassShiftParticipant>(entity =>
        {
            entity.ToTable("in_class_shift_participants", t =>
            {
                t.HasCheckConstraint("ck_in_class_shift_participants_status", "status IN ('JOINED', 'IN_PROGRESS', 'SUBMITTED', 'GRADED', 'FINALIZED', 'ABSENT', 'SUSPENDED')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.AssignedQuestionId).HasColumnName("assigned_question_id");
            entity.Property(e => e.AssignedQuestionIdsJson).HasColumnName("assigned_question_ids").HasColumnType("jsonb").HasDefaultValueSql("'[]'::jsonb").IsRequired();
            entity.Property(e => e.TotalAiScore).HasColumnName("total_ai_score").HasPrecision(4, 2);
            entity.Property(e => e.TotalFinalScore).HasColumnName("total_final_score").HasPrecision(4, 2);
            entity.Property(e => e.JoinedAt).HasColumnName("joined_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.FinishedAt).HasColumnName("finished_at");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("JOINED").IsRequired();

            entity.Property(e => e.ClosedPartCount).HasColumnName("closed_part_count");
            entity.Property(e => e.WritingDraftsJson).HasColumnName("writing_drafts").HasColumnType("jsonb");
            entity.Property(e => e.PartClockStart).HasColumnName("part_clock_start");
            entity.Property(e => e.SuspensionReason).HasColumnName("suspension_reason").HasMaxLength(500);
            entity.Property(e => e.SuspendedBy).HasColumnName("suspended_by");
            entity.Property(e => e.SuspendedAt).HasColumnName("suspended_at").IsConcurrencyToken();

            // Unique constraint on (ShiftId, StudentId)
            entity.HasIndex(e => new { e.ShiftId, e.StudentId })
                .IsUnique()
                .HasDatabaseName("uq_in_class_shift_participants_shift_student");

            // ESR Index: Equality (StudentId, ShiftId)
            entity.HasIndex(e => new { e.StudentId, e.ShiftId })
                .HasDatabaseName("ix_in_class_shift_participants_student");

            entity.HasIndex(e => e.AssignedQuestionId)
                .HasDatabaseName("ix_in_class_shift_participants_assigned_question");

            entity.HasOne(d => d.Shift)
                .WithMany(p => p.Participants)
                .HasForeignKey(d => d.ShiftId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Student)
                .WithMany(p => p.InClassShiftParticipations)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.AssignedQuestion)
                .WithMany()
                .HasForeignKey(d => d.AssignedQuestionId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        // 33. in_class_exam_submissions
        modelBuilder.Entity<InClassExamSubmission>(entity =>
        {
            entity.ToTable("in_class_exam_submissions", t =>
            {
                t.HasCheckConstraint("ck_in_class_exam_submissions_status", "status IN ('SUBMITTED', 'AI_GRADED', 'AUDITED')");
                t.HasCheckConstraint("ck_in_class_exam_submissions_followup_index", "follow_up_index >= 0 AND follow_up_index <= 5");
                t.HasCheckConstraint("ck_in_class_exam_submissions_input_modality", "input_modality IN ('VOICE', 'TEXT')");
            });
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ShiftId).HasColumnName("shift_id").IsRequired();
            entity.Property(e => e.StudentId).HasColumnName("student_id").IsRequired();
            entity.Property(e => e.QuestionId).HasColumnName("question_id").IsRequired();
            entity.Property(e => e.QuestionItemId).HasColumnName("question_item_id");
            entity.Property(e => e.InputModality).HasColumnName("input_modality").HasMaxLength(16).HasDefaultValue("VOICE").IsRequired();
            entity.Property(e => e.IsFollowUp).HasColumnName("is_follow_up").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.ParentSubmissionId).HasColumnName("parent_submission_id");
            entity.Property(e => e.FollowUpIndex).HasColumnName("follow_up_index").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.FollowUpPrompt).HasColumnName("follow_up_prompt");
            entity.Property(e => e.Transcript).HasColumnName("transcript").IsRequired();
            entity.Property(e => e.AiScore).HasColumnName("ai_score").HasPrecision(4, 2);
            entity.Property(e => e.AiConfidenceScore).HasColumnName("ai_confidence_score").HasPrecision(3, 2);
            entity.Property(e => e.CotTrace).HasColumnName("cot_trace");
            entity.Property(e => e.AiFeedback).HasColumnName("ai_feedback");
            entity.Property(e => e.FinalScore).HasColumnName("final_score").HasPrecision(4, 2);
            entity.Property(e => e.LecturerNotes).HasColumnName("lecturer_notes");
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue("SUBMITTED").IsRequired().IsConcurrencyToken();
            entity.Property(e => e.ProcessingStartedAt).HasColumnName("processing_started_at");
            entity.Property(e => e.SubmittedAt).HasColumnName("submitted_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.GradedAt).HasColumnName("graded_at");

            // Unique constraint trên (ShiftId, StudentId, QuestionId, QuestionItemId, FollowUpIndex) hỗ trợ làm N câu hỏi + câu con + follow-up nhưng chống nộp đúp cùng 1 lượt
            entity.HasIndex(e => new { e.ShiftId, e.StudentId, e.QuestionId, e.QuestionItemId, e.FollowUpIndex })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasDatabaseName("uq_in_class_exam_submissions_shift_student");

            entity.HasIndex(e => new { e.QuestionItemId, e.QuestionId })
                .HasFilter("question_item_id IS NOT NULL")
                .HasDatabaseName("ix_in_class_exam_submissions_question_item");

            // ESR Index: Equality (ShiftId, StudentId) -> Sort (SubmittedAt DESC)
            entity.HasIndex(e => new { e.ShiftId, e.StudentId, e.SubmittedAt })
                .HasDatabaseName("ix_in_class_exam_submissions_shift_student");

            // ESR Index: Equality (StudentId) -> Sort (SubmittedAt DESC)
            entity.HasIndex(e => new { e.StudentId, e.SubmittedAt })
                .HasDatabaseName("ix_in_class_exam_submissions_student");

            entity.HasIndex(e => e.QuestionId)
                .HasDatabaseName("ix_in_class_exam_submissions_question");

            entity.HasIndex(e => e.ParentSubmissionId)
                .HasDatabaseName("ix_in_class_exam_submissions_parent");

            entity.HasOne(d => d.Shift)
                .WithMany(p => p.Submissions)
                .HasForeignKey(d => d.ShiftId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Student)
                .WithMany(p => p.InClassExamSubmissions)
                .HasForeignKey(d => d.StudentId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(d => d.Question)
                .WithMany()
                .HasForeignKey(d => d.QuestionId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(d => d.QuestionItem)
                .WithMany(i => i.InClassExamSubmissions)
                .HasForeignKey(d => new { d.QuestionItemId, d.QuestionId })
                .HasPrincipalKey(i => new { i.Id, i.PracticeQuestionId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_in_class_submissions_question_item_question");

            entity.HasOne(d => d.ParentSubmission)
                .WithMany()
                .HasForeignKey(d => d.ParentSubmissionId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        // 34. notifications
        modelBuilder.Entity<Notification>(entity =>
        {
            entity.ToTable("notifications");
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.UserId).HasColumnName("user_id").IsRequired();
            entity.Property(e => e.Title).HasColumnName("title").HasMaxLength(255).IsRequired();
            entity.Property(e => e.Message).HasColumnName("message").IsRequired();
            entity.Property(e => e.Type).HasColumnName("type").HasMaxLength(50).IsRequired();
            entity.Property(e => e.IsRead).HasColumnName("is_read").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP");
            entity.Property(e => e.ReadAt).HasColumnName("read_at");
            entity.Property(e => e.RelatedEntityName).HasColumnName("related_entity_name").HasMaxLength(100);
            entity.Property(e => e.RelatedEntityId).HasColumnName("related_entity_id");
            entity.Property(e => e.MetadataJson).HasColumnName("metadata_json");

            // ESR Index: Equality (UserId, IsRead) -> Sort (CreatedAt DESC)
            entity.HasIndex(e => new { e.UserId, e.IsRead, e.CreatedAt })
                .HasDatabaseName("IX_notifications_user_id_is_read_created_at");

            entity.HasOne(d => d.User)
                .WithMany(p => p.Notifications)
                .HasForeignKey(d => d.UserId)
                .OnDelete(DeleteBehavior.Cascade);
        });

        OnModelCreatingOfficialExamWave2(modelBuilder);
        OnModelCreatingQuestionCuration(modelBuilder);
        OnModelCreatingOfficialBlueprint(modelBuilder);
    }

    partial void OnModelCreatingOfficialExamWave2(ModelBuilder modelBuilder);
    partial void OnModelCreatingQuestionCuration(ModelBuilder modelBuilder);
    partial void OnModelCreatingOfficialBlueprint(ModelBuilder modelBuilder);

    public Task<T> ExecuteShiftAllocationAsync<T>(
        Guid shiftId,
        Func<CancellationToken, Task<T>> allocate,
        CancellationToken cancellationToken)
    {
        if (!Database.IsRelational())
        {
            return allocate(cancellationToken);
        }

        return Database.CreateExecutionStrategy().ExecuteAsync(async token =>
        {
            try
            {
                await using var transaction = await Database.BeginTransactionAsync(token);
                await AcquireShiftAllocationLockAsync(shiftId, token);
                var result = await allocate(token);
                await transaction.CommitAsync(token);
                return result;
            }
            catch
            {
                ChangeTracker.Clear();
                throw;
            }
        }, cancellationToken);
    }

    private Task<int> AcquireShiftAllocationLockAsync(Guid shiftId, CancellationToken cancellationToken)
    {
        var shiftHash = BitConverter.ToInt64(shiftId.ToByteArray(), 0);
        return Database.ExecuteSqlInterpolatedAsync($"SELECT pg_advisory_xact_lock({shiftHash})", cancellationToken);
    }

    public async Task<IAsyncDisposable?> BeginShiftAllocationLockScopeAsync(Guid shiftId, CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return null;
        }

        var transaction = await Database.BeginTransactionAsync(cancellationToken);
        await AcquireShiftAllocationLockAsync(shiftId, cancellationToken);

        return new TransactionLockScope(Database, transaction);
    }

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, SemaphoreSlim> InMemoryRefreshTokenLocks = new();

    public Task<T> ExecuteRefreshTokenRotationAsync<T>(Func<CancellationToken, Task<T>> rotate, CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational()) return rotate(cancellationToken);

        var attempt = 0;
        return Database.CreateExecutionStrategy().ExecuteAsync(async token =>
        {
            // A failed attempt may have already changed tracked tokens before rollback.
            // Reload them under a new transaction and advisory lock on the next attempt.
            if (attempt++ > 0) ChangeTracker.Clear();
            return await rotate(token);
        }, cancellationToken);
    }

    public async Task<IRefreshTokenLockScope> BeginRefreshTokenLockScopeAsync(string tokenHash, CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            var sem = InMemoryRefreshTokenLocks.GetOrAdd(tokenHash, _ => new SemaphoreSlim(1, 1));
            var acquired = await sem.WaitAsync(0, cancellationToken);
            return new InMemoryRefreshTokenLockScope(sem, acquired);
        }

        var transaction = await Database.BeginTransactionAsync(cancellationToken);
        try
        {
            var tokenBytes = System.Text.Encoding.UTF8.GetBytes("refresh_token:" + tokenHash);
            var lockKey = BitConverter.ToInt64(System.Security.Cryptography.SHA256.HashData(tokenBytes), 0);

            var acquiredDb = await Database.SqlQueryRaw<bool>(
                "SELECT pg_try_advisory_xact_lock({0}) as \"Value\"", lockKey)
                .SingleAsync(cancellationToken);

            return new PostgreSqlRefreshTokenLockScope(this, tokenHash, transaction, acquiredDb);
        }
        catch
        {
            await transaction.DisposeAsync();
            throw;
        }
    }

    private sealed class PostgreSqlRefreshTokenLockScope : IRefreshTokenLockScope
    {
        private readonly OralExamDbContext _context;
        private readonly string _tokenHash;
        private readonly Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction _transaction;
        private bool _completed;
        private bool _commitAttempted;
        public bool HasLock { get; }

        public PostgreSqlRefreshTokenLockScope(OralExamDbContext context, string tokenHash,
            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction, bool hasLock)
        {
            _context = context;
            _tokenHash = tokenHash;
            _transaction = transaction;
            HasLock = hasLock;
        }

        public async Task CommitAsync(CancellationToken cancellationToken = default)
        {
            if (_completed) return;
            var original = _context.ChangeTracker.Entries<RefreshToken>()
                .Select(entry => entry.Entity).SingleOrDefault(token => token.TokenHash == _tokenHash);
            var replacement = original?.ReplacedByTokenHash is { } replacementHash
                ? _context.ChangeTracker.Entries<RefreshToken>().Select(entry => entry.Entity)
                    .SingleOrDefault(token => token.TokenHash == replacementHash && token.UserId == original.UserId)
                : null;
            try
            {
                _commitAttempted = true;
                await _transaction.CommitAsync(cancellationToken);
            }
            catch (Exception commitError) when (commitError is TimeoutException or Npgsql.NpgsqlException or System.IO.IOException)
            {
                // The server may have committed even though its acknowledgement was lost.
                // Read the exact proposed hashes on a fresh connection, without the failed
                // context's transaction, interceptors or tracked entities.
                if (original is null || replacement is null || !original.RevokedAt.HasValue)
                    throw;
                bool committed;
                try
                {
                    committed = await VerifyRotationCommittedAsync(original, replacement, cancellationToken);
                }
                catch (Exception verificationError)
                {
                    throw new AggregateException("Refresh-token commit outcome could not be verified.", commitError, verificationError);
                }
                if (!committed) throw;
            }
            _completed = true;
        }

        private async Task<bool> VerifyRotationCommittedAsync(RefreshToken original, RefreshToken replacement,
            CancellationToken cancellationToken)
        {
            var options = new DbContextOptionsBuilder<OralExamDbContext>()
                .UseNpgsql(_context.Database.GetConnectionString(), database => database.CommandTimeout(5)).Options;
            await using var verification = new OralExamDbContext(options);
            return await verification.RefreshTokens.AsNoTracking().AnyAsync(token =>
                token.Id == original.Id && token.UserId == original.UserId && token.TokenHash == _tokenHash &&
                token.RevokedAt == original.RevokedAt && token.ReplacedByTokenHash == replacement.TokenHash &&
                verification.RefreshTokens.Any(next => next.Id == replacement.Id && next.UserId == original.UserId &&
                    next.TokenHash == replacement.TokenHash && next.RevokedAt == null && next.ExpiresAt > DateTime.UtcNow) &&
                verification.Users.Any(user => user.Id == original.UserId && user.IsActive &&
                    user.AuthVersion == original.User.AuthVersion), cancellationToken);
        }

        public async Task RollbackAsync(CancellationToken cancellationToken = default)
        {
            if (_completed) return;
            await _transaction.RollbackAsync(cancellationToken);
            _completed = true;
        }

        public async ValueTask DisposeAsync()
        {
            try
            {
                // A commit error may mean the server already completed the transaction.
                // Dispose lets Npgsql roll back only if it is still pending, preserving
                // the original commit/verification error instead of masking it.
                if (!_completed && !_commitAttempted)
                {
                    await _transaction.RollbackAsync();
                }
            }
            finally
            {
                await _transaction.DisposeAsync();
            }
        }
    }

    private sealed class InMemoryRefreshTokenLockScope : IRefreshTokenLockScope
    {
        private readonly SemaphoreSlim _semaphore;
        private bool _disposed;
        public bool HasLock { get; }

        public InMemoryRefreshTokenLockScope(SemaphoreSlim semaphore, bool hasLock)
        {
            _semaphore = semaphore;
            HasLock = hasLock;
        }

        public Task CommitAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

        public Task RollbackAsync(CancellationToken cancellationToken = default) => Task.CompletedTask;

        public ValueTask DisposeAsync()
        {
            if (!_disposed)
            {
                if (HasLock)
                {
                    _semaphore.Release();
                }
                _disposed = true;
            }
            return ValueTask.CompletedTask;
        }
    }

    public async Task<int> MarkAllNotificationsReadAsync(Guid userId, DateTime readAtUtc, CancellationToken cancellationToken = default)
    {
        if (Database.IsRelational())
        {
            return await Notifications
                .Where(n => n.UserId == userId && !n.IsRead)
                .ExecuteUpdateAsync(
                    setters => setters
                        .SetProperty(n => n.IsRead, true)
                        .SetProperty(n => n.ReadAt, readAtUtc),
                    cancellationToken);
        }

        var unread = await Notifications
            .Where(n => n.UserId == userId && !n.IsRead)
            .ToListAsync(cancellationToken);

        if (unread.Count == 0)
        {
            return 0;
        }

        foreach (var notification in unread)
        {
            notification.IsRead = true;
            notification.ReadAt = readAtUtc;
        }

        await SaveChangesAsync(cancellationToken);
        return unread.Count;
    }

    private sealed class TransactionLockScope : IAsyncDisposable
    {
        private readonly Microsoft.EntityFrameworkCore.Infrastructure.DatabaseFacade _database;
        private readonly Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction _transaction;
        private bool _disposed;

        public TransactionLockScope(
            Microsoft.EntityFrameworkCore.Infrastructure.DatabaseFacade database,
            Microsoft.EntityFrameworkCore.Storage.IDbContextTransaction transaction)
        {
            _database = database;
            _transaction = transaction;
        }

        public async ValueTask DisposeAsync()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            try
            {
                if (_database.CurrentTransaction == _transaction)
                {
                    await _transaction.RollbackAsync();
                }
            }
            finally
            {
                await _transaction.DisposeAsync();
            }
        }
    }
}
