using System;
using System.Data;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.EntityFrameworkCore;
using OralExamination.Application.Common.Models;
using OralExamination.Domain.Entities;
using OralExamination.Domain.Enums;

namespace OralExamination.Infrastructure.Persistence;

public partial class OralExamDbContext
{
    partial void OnModelCreatingOfficialBlueprint(ModelBuilder modelBuilder)
    {
        // Composite FK principal key on course_clos(id, course_id)
        modelBuilder.Entity<CourseClo>(entity =>
        {
            entity.HasAlternateKey(e => new { e.Id, e.CourseId })
                .HasName("uq_course_clos_id_course");
        });

        // 1. course_question_types (MOI — 3NF per-course question categories + v4.1 archetype_code)
        modelBuilder.Entity<CourseQuestionType>(entity =>
        {
            entity.ToTable("course_question_types", t =>
            {
                t.HasCheckConstraint("ck_course_question_types_display_order", "display_order >= 1");
                t.HasCheckConstraint("ck_course_question_types_name_nonempty", "length(btrim(name)) > 0");
                t.HasCheckConstraint(
                    "ck_course_question_types_archetype",
                    "archetype_code IN ('ORAL_STANDARD', 'STIMULUS_MULTI_ORAL', 'ORAL_CLOZE_READ_ALOUD', 'TEXT_WRITING', 'ORAL_REPRODUCTION', 'AI_ROLEPLAY', 'AUDIO_PROMPT_ORAL')");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.CourseId })
                .HasName("uq_course_question_types_id_course");

            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.Code).HasColumnName("code").HasMaxLength(40);
            entity.Property(e => e.Name).HasColumnName("name").HasMaxLength(120).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description").HasMaxLength(500);
            entity.Property(e => e.ArchetypeCode)
                .HasColumnName("archetype_code")
                .HasMaxLength(40)
                .HasDefaultValue(QuestionArchetype.OralStandard)
                .IsRequired();
            entity.Property(e => e.DisplayOrder).HasColumnName("display_order").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.IsActive).HasColumnName("is_active").HasDefaultValue(true).ValueGeneratedNever();
            entity.Property(e => e.CreatedBy).HasColumnName("created_by").IsRequired();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();

            entity.HasIndex(e => new { e.CourseId, e.IsActive, e.DisplayOrder })
                .HasDatabaseName("ix_course_question_types_course_display");
            entity.HasIndex(e => e.CreatedBy)
                .HasDatabaseName("ix_course_question_types_created_by");

            entity.HasOne(e => e.Course)
                .WithMany(c => c.QuestionTypes)
                .HasForeignKey(e => e.CourseId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.CreatedByUser)
                .WithMany()
                .HasForeignKey(e => e.CreatedBy)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 2. exam_structures upgrades (MOCK | OFFICIAL + linear v1 -> v2 version chain)
        modelBuilder.Entity<ExamStructure>(entity =>
        {
            entity.ToTable("exam_structures", t =>
            {
                t.HasCheckConstraint("ck_exam_struct_kind", "structure_kind IN ('MOCK', 'OFFICIAL')");
                t.HasCheckConstraint("ck_exam_struct_version", "version >= 1");
                t.HasCheckConstraint("ck_exam_struct_parent_not_self", "parent_structure_id IS NULL OR parent_structure_id <> id");
                t.HasCheckConstraint(
                    "ck_exam_struct_version_chain",
                    "(version = 1 AND parent_structure_id IS NULL) OR (version > 1 AND parent_structure_id IS NOT NULL)");
            });

            entity.HasAlternateKey(e => new { e.Id, e.CourseId })
                .HasName("uq_exam_structures_id_course");

            entity.Property(e => e.StructureKind)
                .HasColumnName("structure_kind")
                .HasMaxLength(20)
                .HasDefaultValue(ExamStructureKind.Mock)
                .IsRequired();
            entity.Property(e => e.Version).HasColumnName("version").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.ParentStructureId).HasColumnName("parent_structure_id");
            entity.Property(e => e.EasyCount).HasColumnName("easy_count").HasDefaultValue(0);
            entity.Property(e => e.MediumCount).HasColumnName("medium_count").HasDefaultValue(0);
            entity.Property(e => e.HardCount).HasColumnName("hard_count").HasDefaultValue(0);

            entity.HasIndex(e => new { e.CourseId, e.StructureKind, e.IsActive })
                .HasDatabaseName("ix_exam_structures_course_kind_active");
            entity.Property(e => e.BlueprintGroupId).HasColumnName("blueprint_group_id");
            entity.HasIndex(e => new { e.CourseId, e.BlueprintGroupId })
                .IsUnique()
                .HasFilter("structure_kind = 'OFFICIAL' AND is_active = true")
                .HasDatabaseName("uq_exam_structures_active_official_group");
            entity.HasIndex(e => new { e.CourseId, e.BlueprintGroupId, e.Version })
                .IsUnique()
                .HasFilter("structure_kind = 'OFFICIAL'")
                .HasDatabaseName("uq_exam_structures_official_group_version");
            entity.HasIndex(e => e.ParentStructureId)
                .IsUnique()
                .HasFilter("parent_structure_id IS NOT NULL")
                .HasDatabaseName("uq_exam_structures_parent_linear");

            entity.HasOne(e => e.ParentStructure)
                .WithOne(e => e.ChildStructure)
                .HasForeignKey<ExamStructure>(e => e.ParentStructureId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 3. exam_structure_sections (MOI + v4.1 strict slot timers & carry-over)
        modelBuilder.Entity<ExamStructureSection>(entity =>
        {
            entity.ToTable("exam_structure_sections", t =>
            {
                t.HasCheckConstraint("ck_exam_structure_sections_order", "order_index >= 1");
                t.HasCheckConstraint("ck_exam_structure_sections_duration", "duration_minutes >= 1 AND duration_minutes <= 180");
                t.HasCheckConstraint("ck_exam_structure_sections_slot_timers", "has_strict_slot_timers = true OR allow_slot_carry_over = false");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.StructureId })
                .HasName("uq_exam_structure_sections_id_structure");

            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.StructureId).HasColumnName("structure_id").IsRequired();
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.Title).HasColumnName("title").HasMaxLength(200).IsRequired();
            entity.Property(e => e.Description).HasColumnName("description").HasMaxLength(1000);
            entity.Property(e => e.DurationMinutes).HasColumnName("duration_minutes").IsRequired();
            entity.Property(e => e.HasStrictSlotTimers).HasColumnName("has_strict_slot_timers").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.AllowSlotCarryOver).HasColumnName("allow_slot_carry_over").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.ScoringRuleNotes).HasColumnName("scoring_rule_notes").HasMaxLength(2000);
            entity.Property(e => e.AuthoringGuidelineNotes).HasColumnName("authoring_guideline_notes").HasMaxLength(2000);
            entity.Property(e => e.RubricId).HasColumnName("rubric_id");

            entity.HasIndex(e => new { e.StructureId, e.OrderIndex })
                .IsUnique()
                .HasDatabaseName("uq_exam_structure_sections_order");
            entity.HasIndex(e => e.RubricId)
                .HasDatabaseName("ix_exam_structure_sections_rubric");

            entity.HasOne(e => e.Structure)
                .WithMany(s => s.Sections)
                .HasForeignKey(e => e.StructureId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Rubric)
                .WithMany()
                .HasForeignKey(e => e.RubricId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 4. exam_structure_slots (MOI — Composite FK #1 -> exam_structure_sections & Composite FK #11 self-ref DAG)
        modelBuilder.Entity<ExamStructureSlot>(entity =>
        {
            entity.ToTable("exam_structure_slots", t =>
            {
                t.HasCheckConstraint("ck_exam_structure_slots_order", "slot_order_in_section >= 1 AND global_order_index >= 1");
                t.HasCheckConstraint("ck_exam_structure_slots_diff", "difficulty IN ('easy', 'medium', 'hard')");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_bloom",
                    "bloom_level IS NULL OR bloom_level IN ('Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create')");
                t.HasCheckConstraint("ck_exam_structure_slots_points", "max_points > 0 AND max_points <= 10.00");
                t.HasCheckConstraint("ck_exam_structure_slots_input_mode", "input_mode IN ('VoiceOnly', 'VoiceWithTranscriptEdit')");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_buffer",
                    "(input_mode = 'VoiceOnly' AND transcript_buffer_seconds IS NULL) OR (input_mode = 'VoiceWithTranscriptEdit' AND transcript_buffer_seconds BETWEEN 10 AND 300)");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_followup",
                    "(has_follow_up = false AND max_follow_up_questions = 0) OR (has_follow_up = true AND max_follow_up_questions BETWEEN 1 AND 5)");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_duration_seconds",
                    "duration_seconds IS NULL OR (duration_seconds >= 15 AND duration_seconds <= 10800)");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_prep_seconds",
                    "prep_seconds IS NULL OR (prep_seconds >= 0 AND prep_seconds <= 600)");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_sub_items",
                    "min_sub_items >= 0 AND max_sub_items >= min_sub_items AND max_sub_items <= 20");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_grading_mode",
                    "grading_mode IN ('TRANSCRIPT_RUBRIC', 'AUDIO_NATIVE_RUBRIC', 'TEXT_RUBRIC', 'CROSS_BLOCK_CHECK')");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_max_audio_plays",
                    "max_audio_plays IS NULL OR (max_audio_plays >= 1 AND max_audio_plays <= 5)");
                t.HasCheckConstraint(
                    "ck_exam_structure_slots_context_not_self",
                    "context_source_slot_id IS NULL OR context_source_slot_id <> id");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.StructureId })
                .HasName("uq_exam_structure_slots_id_structure");

            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.SectionId).HasColumnName("section_id").IsRequired();
            entity.Property(e => e.StructureId).HasColumnName("structure_id").IsRequired();
            entity.Property(e => e.SlotOrderInSection).HasColumnName("slot_order_in_section").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.GlobalOrderIndex).HasColumnName("global_order_index").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.QuestionTypeId).HasColumnName("question_type_id").IsRequired();
            entity.Property(e => e.CloId).HasColumnName("clo_id");
            entity.Property(e => e.Difficulty).HasColumnName("difficulty").HasMaxLength(20).HasDefaultValue("medium").IsRequired();
            entity.Property(e => e.BloomLevel).HasColumnName("bloom_level").HasMaxLength(20);
            entity.Property(e => e.MaxPoints).HasColumnName("max_points").HasPrecision(4, 2).IsRequired();
            entity.Property(e => e.InputMode).HasColumnName("input_mode").HasMaxLength(30).HasDefaultValue(ExamInputMode.VoiceWithTranscriptEdit).IsRequired();
            entity.Property(e => e.TranscriptBufferSeconds).HasColumnName("transcript_buffer_seconds");
            entity.Property(e => e.HasFollowUp).HasColumnName("has_follow_up").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.MaxFollowUpQuestions).HasColumnName("max_follow_up_questions").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.DurationSeconds).HasColumnName("duration_seconds");
            entity.Property(e => e.PrepSeconds).HasColumnName("prep_seconds");
            entity.Property(e => e.MinSubItems).HasColumnName("min_sub_items").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.MaxSubItems).HasColumnName("max_sub_items").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.ItemGroupsJson).HasColumnName("item_groups_json").HasColumnType("jsonb");
            entity.Property(e => e.RoleplayRulesJson).HasColumnName("roleplay_rules_json").HasColumnType("jsonb");
            entity.Property(e => e.ContextSourceSlotId).HasColumnName("context_source_slot_id");
            entity.Property(e => e.GradingMode)
                .HasColumnName("grading_mode")
                .HasMaxLength(30)
                .HasDefaultValue(SlotGradingMode.TranscriptRubric)
                .IsRequired();
            entity.Property(e => e.MaxAudioPlays).HasColumnName("max_audio_plays");
            entity.Property(e => e.MaxReRecordings).HasColumnName("max_re_recordings");
            entity.Property(e => e.AllowRecordingPlayback).HasColumnName("allow_recording_playback");
            entity.Property(e => e.AllowNotepad).HasColumnName("allow_notepad").HasDefaultValue(false).IsRequired();
            entity.Property(e => e.KeepStimulusVisible)
                .HasColumnName("keep_stimulus_visible")
                .HasDefaultValue(true)
                .ValueGeneratedNever()
                .IsRequired();
            entity.Property(e => e.ScoringRuleNotes).HasColumnName("scoring_rule_notes").HasMaxLength(2000);
            entity.Property(e => e.AuthoringGuidelineNotes).HasColumnName("authoring_guideline_notes").HasMaxLength(2000);
            entity.Property(e => e.RubricId).HasColumnName("rubric_id");

            entity.HasIndex(e => new { e.SectionId, e.SlotOrderInSection })
                .IsUnique()
                .HasDatabaseName("uq_exam_structure_slots_section_order");
            entity.HasIndex(e => new { e.StructureId, e.GlobalOrderIndex })
                .IsUnique()
                .HasDatabaseName("uq_exam_structure_slots_global_order");
            entity.HasIndex(e => e.QuestionTypeId).HasDatabaseName("ix_exam_structure_slots_question_type");
            entity.HasIndex(e => e.CloId).HasDatabaseName("ix_exam_structure_slots_clo");
            entity.HasIndex(e => e.RubricId).HasDatabaseName("ix_exam_structure_slots_rubric");
            entity.HasIndex(e => new { e.ContextSourceSlotId, e.StructureId })
                .HasFilter("context_source_slot_id IS NOT NULL")
                .HasDatabaseName("ix_exam_structure_slots_context_source");

            // Composite FK #1: (section_id, structure_id) -> exam_structure_sections(id, structure_id)
            entity.HasOne(e => e.Section)
                .WithMany(s => s.Slots)
                .HasForeignKey(e => new { e.SectionId, e.StructureId })
                .HasPrincipalKey(s => new { s.Id, s.StructureId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_structure_slots_section_structure");

            // Composite FK #11: (context_source_slot_id, structure_id) -> exam_structure_slots(id, structure_id)
            entity.HasOne(e => e.ContextSourceSlot)
                .WithMany()
                .HasForeignKey(e => new { e.ContextSourceSlotId, e.StructureId })
                .HasPrincipalKey(s => new { s.Id, s.StructureId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_structure_slots_context_source_structure");

            entity.HasOne(e => e.Structure)
                .WithMany(s => s.Slots)
                .HasForeignKey(e => e.StructureId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.QuestionType)
                .WithMany(t => t.StructureSlots)
                .HasForeignKey(e => e.QuestionTypeId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Clo)
                .WithMany()
                .HasForeignKey(e => e.CloId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Rubric)
                .WithMany()
                .HasForeignKey(e => e.RubricId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 5. exam_questions upgrades — Composite FK #2 (question_type_id, course_id), Composite FK #3 (clo_id, course_id) & v4.1 private R2 audio key
        modelBuilder.Entity<ExamQuestion>(entity =>
        {
            entity.Property(e => e.IsPaperCopy).HasColumnName("is_paper_copy");
            entity.Property(e => e.OriginQuestionId).HasColumnName("origin_question_id");
            entity.Property(e => e.QuestionTypeId).HasColumnName("question_type_id").IsRequired();
            entity.Property(e => e.AudioObjectKey).HasColumnName("audio_object_key").HasMaxLength(500);
            entity.Property(e => e.AuthoringConfigJson).HasColumnName("authoring_config_json").HasColumnType("jsonb");

            // OriginQuestionId chỉ gán 1-1 khi TBM promote câu tạo tay riêng tư từ bộ đề vào Ngân hàng chung
            // (PaperCopy của các bộ đề lưu nguồn ở exam_set_questions.source_question_id, OriginQuestionId = NULL).
            entity.HasIndex(e => e.OriginQuestionId)
                .IsUnique()
                .HasFilter("origin_question_id IS NOT NULL")
                .HasDatabaseName("ix_exam_questions_origin_question_id");
            entity.HasIndex(e => new { e.CourseId, e.QuestionTypeId, e.Difficulty, e.IsActive })
                .HasDatabaseName("ix_exam_questions_course_type_diff_active");

            entity.HasOne<ExamQuestion>()
                .WithMany()
                .HasForeignKey(e => e.OriginQuestionId)
                .OnDelete(DeleteBehavior.Restrict);

            // Composite FK #2: (question_type_id, course_id) -> course_question_types(id, course_id)
            entity.HasOne(e => e.QuestionType)
                .WithMany(t => t.ExamQuestions)
                .HasForeignKey(e => new { e.QuestionTypeId, e.CourseId })
                .HasPrincipalKey(t => new { t.Id, t.CourseId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_questions_question_type_course");

            // Composite FK #3: (clo_id, course_id) -> course_clos(id, course_id)
            entity.HasOne(e => e.Clo)
                .WithMany()
                .HasForeignKey(e => new { e.CloId, e.CourseId })
                .HasPrincipalKey(c => new { c.Id, c.CourseId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_questions_clo_course");
        });

        // 6. official_exam_sessions upgrades (merged 8 ExamPreparation columns + AlternateKey for Composite FK #7)
        modelBuilder.Entity<OfficialExamSession>(entity =>
        {
            entity.ToTable("official_exam_sessions", t =>
            {
                t.HasCheckConstraint("ck_official_sessions_required_sets", "required_set_count IS NULL OR required_set_count > 0");
                t.HasCheckConstraint("ck_official_sessions_reuse", "reuse_percent BETWEEN 10 AND 50");
            });

            entity.HasAlternateKey(e => new { e.Id, e.SemesterId, e.CourseId })
                .HasName("uq_official_exam_sessions_id_semester_course");

            entity.Property(e => e.ExamDistributionMode).HasColumnName("exam_distribution_mode").HasMaxLength(24);
            entity.Property(e => e.RequiredSetCount).HasColumnName("required_set_count");
            entity.Property(e => e.ReusePercent).HasColumnName("reuse_percent").HasDefaultValue(30).IsRequired();
            entity.Property(e => e.PreparationDeadline).HasColumnName("preparation_deadline");
            entity.Property(e => e.PreparationNotes).HasColumnName("preparation_notes").HasMaxLength(2000);
            entity.Property(e => e.PreparationRequestedBy).HasColumnName("preparation_requested_by");
            entity.Property(e => e.PreparationRequestedAt).HasColumnName("preparation_requested_at");
            entity.Property(e => e.HandedOverAt).HasColumnName("handed_over_at");
            entity.Property(e => e.HandedOverBy).HasColumnName("handed_over_by");

            entity.HasIndex(e => e.PreparationRequestedBy).HasDatabaseName("ix_official_exam_sessions_prep_requested_by");
            entity.HasIndex(e => e.HandedOverBy).HasDatabaseName("ix_official_exam_sessions_handed_over_by");

            entity.HasOne(e => e.PreparationRequestedByUser)
                .WithMany()
                .HasForeignKey(e => e.PreparationRequestedBy)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.HandedOverByUser)
                .WithMany()
                .HasForeignKey(e => e.HandedOverBy)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 7. exam_authoring_assignments (CourseId + nullable SessionId + Composite FK #4 -> exam_structures)
        modelBuilder.Entity<ExamAuthoringAssignment>(entity =>
        {
            entity.ToTable("exam_authoring_assignments", t =>
            {
                t.HasCheckConstraint("ck_exam_assignment_count", "set_count > 0");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.StructureId })
                .HasName("uq_exam_authoring_assignments_id_structure");

            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.SessionId).HasColumnName("session_id");
            entity.Property(e => e.StructureId).HasColumnName("structure_id").IsRequired();
            entity.Property(e => e.LecturerId).HasColumnName("lecturer_id").IsRequired();
            entity.Property(e => e.AssignedBy).HasColumnName("assigned_by").IsRequired();
            entity.Property(e => e.SetCount).HasColumnName("set_count").IsRequired();
            entity.Property(e => e.Deadline).HasColumnName("deadline").IsRequired();
            entity.Property(e => e.Notes).HasColumnName("notes").HasMaxLength(2000);
            entity.Property(e => e.AssignedAt).HasColumnName("assigned_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();

            entity.HasIndex(e => new { e.SessionId, e.LecturerId, e.StructureId })
                .IsUnique()
                .HasFilter("session_id IS NOT NULL")
                .HasDatabaseName("uq_exam_authoring_assignments_session_lecturer_structure");
            entity.HasIndex(e => new { e.CourseId, e.LecturerId })
                .HasDatabaseName("ix_exam_authoring_assignments_course_lecturer");
            entity.HasIndex(e => e.SessionId).HasDatabaseName("ix_exam_authoring_assignments_session");
            entity.HasIndex(e => e.LecturerId).HasDatabaseName("ix_exam_authoring_assignments_lecturer");
            entity.HasIndex(e => e.AssignedBy).HasDatabaseName("ix_exam_authoring_assignments_assigned_by");

            entity.HasOne(e => e.Course)
                .WithMany(c => c.ExamAuthoringAssignments)
                .HasForeignKey(e => e.CourseId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Session)
                .WithMany(s => s.AuthoringAssignments)
                .HasForeignKey(e => e.SessionId)
                .OnDelete(DeleteBehavior.Restrict);

            // Composite FK #4: (structure_id, course_id) -> exam_structures(id, course_id)
            entity.HasOne(e => e.Structure)
                .WithMany(s => s.AuthoringAssignments)
                .HasForeignKey(e => new { e.StructureId, e.CourseId })
                .HasPrincipalKey(s => new { s.Id, s.CourseId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_authoring_assignments_structure_course");

            entity.HasOne(e => e.Lecturer)
                .WithMany()
                .HasForeignKey(e => e.LecturerId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.AssignedByUser)
                .WithMany()
                .HasForeignKey(e => e.AssignedBy)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 8. exam_sets upgrades — Composite FK #5 (structure_id, course_id) & Composite FK #6 (assignment_id, structure_id)
        modelBuilder.Entity<ExamSet>(entity =>
        {
            entity.HasAlternateKey(e => new { e.Id, e.StructureId, e.CourseId })
                .HasName("uq_exam_sets_id_structure_course");

            entity.Property(e => e.AssignmentId).HasColumnName("assignment_id");
            entity.HasIndex(e => e.AssignmentId).HasDatabaseName("ix_exam_sets_assignment");

            // Composite FK #5: (structure_id, course_id) -> exam_structures(id, course_id)
            entity.HasOne(e => e.Structure)
                .WithMany(s => s.ExamSets)
                .HasForeignKey(e => new { e.StructureId, e.CourseId })
                .HasPrincipalKey(s => new { s.Id, s.CourseId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_sets_structure_course");

            // Composite FK #6: (assignment_id, structure_id) -> exam_authoring_assignments(id, structure_id)
            entity.HasOne(e => e.Assignment)
                .WithMany(a => a.ExamSets)
                .HasForeignKey(e => new { e.AssignmentId, e.StructureId })
                .HasPrincipalKey(a => new { a.Id, a.StructureId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_sets_assignment_structure");
        });

        // 9. exam_set_questions upgrades — StructureSlotId + Covering Index #1 (INCLUDE)
        modelBuilder.Entity<ExamSetQuestion>(entity =>
        {
            entity.Property(e => e.StructureSlotId).HasColumnName("structure_slot_id");
            entity.Property(e => e.SourceQuestionId).HasColumnName("source_question_id");
            entity.Property(e => e.IsBankQuestion).HasColumnName("is_bank_question").HasDefaultValue(false);

            entity.HasIndex(e => new { e.ExamSetId, e.ExamQuestionId })
                .IsUnique()
                .IncludeProperties(e => new { e.StructureSlotId, e.OrderIndex })
                .HasDatabaseName("uq_exam_set_questions_cover");
            entity.HasIndex(e => new { e.ExamSetId, e.OrderIndex })
                .IsUnique()
                .HasDatabaseName("uq_exam_set_questions_order");
            entity.HasIndex(e => new { e.ExamSetId, e.StructureSlotId })
                .IsUnique()
                .HasFilter("structure_slot_id IS NOT NULL")
                .HasDatabaseName("uq_exam_set_questions_slot");
            entity.HasIndex(e => e.StructureSlotId).HasDatabaseName("ix_exam_set_questions_slot");

            entity.HasOne(e => e.StructureSlot)
                .WithMany(s => s.ExamSetQuestions)
                .HasForeignKey(e => e.StructureSlotId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 10. official_exam_session_sets (MOI — Composite FK #7 & #8 + ban same-semester FE/RE reuse)
        modelBuilder.Entity<OfficialExamSessionSet>(entity =>
        {
            entity.ToTable("official_exam_session_sets", t =>
            {
                t.HasCheckConstraint("ck_session_sets_source_type", "source_type IN ('FROM_BANK', 'NEW_AUTHORED')");
                t.HasCheckConstraint(
                    "ck_session_sets_revoke_audit",
                    "revoked_at IS NULL OR (revoked_at >= handed_over_at AND revoked_by IS NOT NULL AND revoke_reason IS NOT NULL AND length(btrim(revoke_reason)) > 0)");
            });

            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.SessionId).HasColumnName("session_id").IsRequired();
            entity.Property(e => e.SemesterId).HasColumnName("semester_id").IsRequired();
            entity.Property(e => e.CourseId).HasColumnName("course_id").IsRequired();
            entity.Property(e => e.ExamSetId).HasColumnName("exam_set_id").IsRequired();
            entity.Property(e => e.StructureId).HasColumnName("structure_id").IsRequired();
            entity.Property(e => e.SourceType).HasColumnName("source_type").HasMaxLength(30).HasDefaultValue(SessionSetSourceType.FromBank).IsRequired();
            entity.Property(e => e.HandedOverBy).HasColumnName("handed_over_by").IsRequired();
            entity.Property(e => e.HandedOverAt).HasColumnName("handed_over_at").HasDefaultValueSql("CURRENT_TIMESTAMP").IsRequired();
            entity.Property(e => e.RevokedAt).HasColumnName("revoked_at");
            entity.Property(e => e.RevokedBy).HasColumnName("revoked_by");
            entity.Property(e => e.RevokeReason).HasColumnName("revoke_reason").HasMaxLength(1000);

            entity.HasIndex(e => new { e.SemesterId, e.ExamSetId })
                .IsUnique()
                .HasFilter("revoked_at IS NULL")
                .HasDatabaseName("uq_session_sets_semester_exam_set_active");
            entity.HasIndex(e => new { e.SessionId, e.RevokedAt })
                .HasDatabaseName("ix_session_sets_session_active");
            entity.HasIndex(e => e.CourseId).HasDatabaseName("ix_session_sets_course");
            entity.HasIndex(e => e.ExamSetId).HasDatabaseName("ix_session_sets_exam_set");
            entity.HasIndex(e => e.StructureId).HasDatabaseName("ix_session_sets_structure");
            entity.HasIndex(e => e.HandedOverBy).HasDatabaseName("ix_session_sets_handed_over_by");
            entity.HasIndex(e => e.RevokedBy).HasDatabaseName("ix_session_sets_revoked_by");

            // Composite FK #7: (session_id, semester_id, course_id) -> official_exam_sessions(id, semester_id, course_id)
            entity.HasOne(e => e.Session)
                .WithMany(s => s.SessionSets)
                .HasForeignKey(e => new { e.SessionId, e.SemesterId, e.CourseId })
                .HasPrincipalKey(s => new { s.Id, s.SemesterId, s.CourseId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_session_sets_session_semester_course");

            // Composite FK #8: (exam_set_id, structure_id, course_id) -> exam_sets(id, structure_id, course_id)
            entity.HasOne(e => e.ExamSet)
                .WithMany(s => s.SessionSets)
                .HasForeignKey(e => new { e.ExamSetId, e.StructureId, e.CourseId })
                .HasPrincipalKey(s => new { s.Id, s.StructureId, s.CourseId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_session_sets_exam_set_structure_course");

            entity.HasOne(e => e.Course)
                .WithMany()
                .HasForeignKey(e => e.CourseId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Semester)
                .WithMany()
                .HasForeignKey(e => e.SemesterId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.Structure)
                .WithMany(s => s.SessionSets)
                .HasForeignKey(e => e.StructureId)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.HandedOverByUser)
                .WithMany()
                .HasForeignKey(e => e.HandedOverBy)
                .OnDelete(DeleteBehavior.Restrict);

            entity.HasOne(e => e.RevokedByUser)
                .WithMany()
                .HasForeignKey(e => e.RevokedBy)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 11. official_exam_candidates & student_exam_tickets — Composite FK #9 + pure 3NF session_set_id
        modelBuilder.Entity<OfficialExamCandidate>(entity =>
        {
            entity.HasAlternateKey(e => new { e.Id, e.StudentId })
                .HasName("uq_official_exam_candidates_id_student");
        });

        modelBuilder.Entity<StudentExamTicket>(entity =>
        {
            entity.Property(e => e.CandidateId).HasColumnName("candidate_id").IsRequired();
            entity.Property(e => e.SessionSetId).HasColumnName("session_set_id");
            entity.Property(e => e.ExamStartedAt).HasColumnName("exam_started_at");
            entity.Property(e => e.ExamDeadlineUtc).HasColumnName("exam_deadline_utc");

            entity.HasIndex(e => e.CandidateId)
                .IsUnique()
                .HasDatabaseName("uq_tickets_candidate");
            entity.HasIndex(e => e.SessionSetId)
                .HasDatabaseName("ix_student_exam_tickets_session_set");
            entity.Property<bool>("IsSharedDistribution").HasColumnName("is_shared_distribution").ValueGeneratedOnAddOrUpdate();
            entity.HasIndex(e => new { e.ShiftId, e.SessionSetId })
                .IsUnique()
                .HasFilter("session_set_id IS NOT NULL AND NOT is_shared_distribution")
                .HasDatabaseName("uq_tickets_shift_session_set");

            // Composite FK #9: (candidate_id, student_id) -> official_exam_candidates(id, student_id)
            entity.HasOne(e => e.Candidate)
                .WithOne(c => c.Ticket)
                .HasForeignKey<StudentExamTicket>(e => new { e.CandidateId, e.StudentId })
                .HasPrincipalKey<OfficialExamCandidate>(c => new { c.Id, c.StudentId })
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_tickets_candidate_student");

            entity.HasOne(e => e.SessionSet)
                .WithMany(s => s.StudentExamTickets)
                .HasForeignKey(e => e.SessionSetId)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_tickets_session_set");
        });

        // 12. ticket_section_states (MOI — State-Machine CHECK + Covering Index #2 INCLUDE)
        modelBuilder.Entity<TicketSectionState>(entity =>
        {
            entity.ToTable("ticket_section_states", t =>
            {
                t.HasCheckConstraint(
                    "ck_ticket_section_states_status",
                    "status IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'TIMED_OUT')");
                t.HasCheckConstraint(
                    "ck_ticket_section_states_reason",
                    "completion_reason IS NULL OR completion_reason IN ('MANUAL_NEXT', 'SECTION_TIMEOUT', 'EXAM_SUBMITTED', 'TICKET_LOCKED')");
                t.HasCheckConstraint(
                    "ck_ticket_section_states_seconds",
                    "allocated_seconds > 0 AND carry_over_seconds >= 0 AND unused_seconds_carried_out >= 0");
                t.HasCheckConstraint(
                    "ck_ticket_section_states_machine",
                    "(status = 'NOT_STARTED' AND started_at IS NULL AND deadline_utc IS NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR " +
                    "(status = 'IN_PROGRESS' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR " +
                    "(status = 'COMPLETED' AND completion_reason = 'MANUAL_NEXT' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NOT NULL AND unused_seconds_carried_out >= 0) OR " +
                    "(status = 'COMPLETED' AND completion_reason IN ('EXAM_SUBMITTED', 'TICKET_LOCKED') AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND unused_seconds_carried_out = 0) OR " +
                    "(status = 'TIMED_OUT' AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND completion_reason = 'SECTION_TIMEOUT' AND unused_seconds_carried_out = 0)");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.TicketId })
                .HasName("uq_ticket_section_states_id_ticket");
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TicketId).HasColumnName("ticket_id").IsRequired();
            entity.Property(e => e.SectionId).HasColumnName("section_id").IsRequired();
            entity.Property(e => e.SectionOrderIndex).HasColumnName("section_order_index").IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue(TicketSectionStatus.NotStarted).IsRequired();
            entity.Property(e => e.AllocatedSeconds).HasColumnName("allocated_seconds").IsRequired();
            entity.Property(e => e.CarryOverSeconds).HasColumnName("carry_over_seconds").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.StartedAt).HasColumnName("started_at");
            entity.Property(e => e.DeadlineUtc).HasColumnName("deadline_utc");
            entity.Property(e => e.CompletedAt).HasColumnName("completed_at");
            entity.Property(e => e.CompletionReason).HasColumnName("completion_reason").HasMaxLength(30);
            entity.Property(e => e.UnusedSecondsCarriedOut).HasColumnName("unused_seconds_carried_out").HasDefaultValue(0).IsRequired();

            entity.HasIndex(e => new { e.TicketId, e.SectionId })
                .IsUnique()
                .HasDatabaseName("uq_ticket_section_states_ticket_section");
            entity.HasIndex(e => new { e.TicketId, e.SectionOrderIndex })
                .IsUnique()
                .HasDatabaseName("uq_ticket_section_states_ticket_order");
            entity.HasIndex(e => e.TicketId)
                .IsUnique()
                .HasFilter("status = 'IN_PROGRESS'")
                .IncludeProperties(e => new { e.SectionId, e.SectionOrderIndex, e.DeadlineUtc, e.AllocatedSeconds, e.CarryOverSeconds })
                .HasDatabaseName("uq_ticket_section_states_active_cover");
            entity.HasIndex(e => e.SectionId).HasDatabaseName("ix_ticket_section_states_section");

            entity.HasOne(e => e.Ticket)
                .WithMany(t => t.SectionStates)
                .HasForeignKey(e => e.TicketId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.Section)
                .WithMany(s => s.TicketSectionStates)
                .HasForeignKey(e => e.SectionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 13. exam_question_items (MOI v4.1 — 8 cột thuần 3NF, không rubric_id riêng, không thời gian riêng)
        modelBuilder.Entity<ExamQuestionItem>(entity =>
        {
            entity.ToTable("exam_question_items", t =>
            {
                t.HasCheckConstraint("ck_exam_question_items_order", "order_index >= 1");
                t.HasCheckConstraint("ck_exam_question_items_weight", "internal_weight > 0");
                t.HasCheckConstraint("ck_exam_question_items_prompt_nonempty", "length(btrim(prompt_text)) > 0");
            });

            entity.HasKey(e => e.Id);
            entity.HasAlternateKey(e => new { e.Id, e.ExamQuestionId })
                .HasName("uq_exam_question_items_id_question");

            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.ExamQuestionId).HasColumnName("exam_question_id").IsRequired();
            entity.Property(e => e.OrderIndex).HasColumnName("order_index").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.PromptText).HasColumnName("prompt_text").IsRequired();
            entity.Property(e => e.ExpectedAnswer).HasColumnName("expected_answer");
            entity.Property(e => e.ScoringNotes).HasColumnName("scoring_notes");
            entity.Property(e => e.InternalWeight).HasColumnName("internal_weight").HasPrecision(5, 2).HasDefaultValue(1.00m).IsRequired();
            entity.Property(e => e.PromptTtsAudioKey).HasColumnName("prompt_tts_audio_key").HasMaxLength(500);

            entity.HasIndex(e => new { e.ExamQuestionId, e.OrderIndex })
                .IsUnique()
                .HasDatabaseName("uq_exam_question_items_order");
            entity.HasIndex(e => e.ExamQuestionId)
                .HasDatabaseName("ix_exam_question_items_question");

            entity.HasOne(e => e.ExamQuestion)
                .WithMany(q => q.Items)
                .HasForeignKey(e => e.ExamQuestionId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 14. ticket_slot_states (MOI v4.1 — Composite FK #12 + 2-branch State-Machine CHECK + Covering Index + fillfactor=80)
        modelBuilder.Entity<TicketSlotState>(entity =>
        {
            entity.ToTable("ticket_slot_states", t =>
            {
                t.HasCheckConstraint("ck_ticket_slot_states_order", "slot_order_in_section >= 1");
                t.HasCheckConstraint(
                    "ck_ticket_slot_states_status",
                    "status IN ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'TIMED_OUT')");
                t.HasCheckConstraint(
                    "ck_ticket_slot_states_reason",
                    "completion_reason IS NULL OR completion_reason IN ('MANUAL_NEXT', 'SLOT_TIMEOUT', 'SECTION_TIMEOUT', 'EXAM_SUBMITTED', 'TICKET_LOCKED')");
                t.HasCheckConstraint(
                    "ck_ticket_slot_states_seconds",
                    "(allocated_seconds IS NULL OR allocated_seconds > 0) AND carry_over_seconds >= 0 AND unused_seconds_carried_out >= 0");
                t.HasCheckConstraint(
                    "ck_ticket_slot_states_audio_plays",
                    "audio_play_count >= 0 AND (max_audio_plays IS NULL OR (max_audio_plays >= 1 AND audio_play_count <= max_audio_plays))");
                t.HasCheckConstraint(
                    "ck_ticket_slot_states_machine",
                    "(allocated_seconds IS NOT NULL AND (" +
                        "(status = 'NOT_STARTED' AND started_at IS NULL AND deadline_utc IS NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR " +
                        "(status = 'IN_PROGRESS' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NULL AND completion_reason IS NULL AND unused_seconds_carried_out = 0) OR " +
                        "(status = 'COMPLETED' AND completion_reason = 'MANUAL_NEXT' AND started_at IS NOT NULL AND deadline_utc IS NOT NULL AND completed_at IS NOT NULL AND unused_seconds_carried_out >= 0) OR " +
                        "(status = 'COMPLETED' AND completion_reason IN ('EXAM_SUBMITTED', 'TICKET_LOCKED') AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND unused_seconds_carried_out = 0) OR " +
                        "(status = 'TIMED_OUT' AND ((started_at IS NOT NULL AND deadline_utc IS NOT NULL) OR (started_at IS NULL AND deadline_utc IS NULL)) AND completed_at IS NOT NULL AND completion_reason IN ('SLOT_TIMEOUT', 'SECTION_TIMEOUT') AND unused_seconds_carried_out = 0)" +
                    ")) OR " +
                    "(allocated_seconds IS NULL AND deadline_utc IS NULL AND carry_over_seconds = 0 AND unused_seconds_carried_out = 0 AND (" +
                        "(status = 'NOT_STARTED' AND started_at IS NULL AND completed_at IS NULL AND completion_reason IS NULL) OR " +
                        "(status = 'IN_PROGRESS' AND completed_at IS NULL AND completion_reason IS NULL) OR " +
                        "(status = 'COMPLETED' AND completed_at IS NOT NULL AND completion_reason IN ('MANUAL_NEXT', 'EXAM_SUBMITTED', 'TICKET_LOCKED')) OR " +
                        "(status = 'TIMED_OUT' AND completed_at IS NOT NULL AND completion_reason = 'SECTION_TIMEOUT')" +
                    "))");
            });

            entity.HasStorageParameter("fillfactor", 80);

            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.TicketId).HasColumnName("ticket_id").IsRequired();
            entity.Property(e => e.SectionStateId).HasColumnName("section_state_id").IsRequired();
            entity.Property(e => e.SlotId).HasColumnName("slot_id").IsRequired();
            entity.Property(e => e.SlotOrderInSection).HasColumnName("slot_order_in_section").HasDefaultValue(1).IsRequired();
            entity.Property(e => e.Status).HasColumnName("status").HasMaxLength(20).HasDefaultValue(TicketSlotStatus.NotStarted).IsRequired();
            entity.Property(e => e.AllocatedSeconds).HasColumnName("allocated_seconds");
            entity.Property(e => e.CarryOverSeconds).HasColumnName("carry_over_seconds").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.StartedAt).HasColumnName("started_at");
            entity.Property(e => e.DeadlineUtc).HasColumnName("deadline_utc");
            entity.Property(e => e.CompletedAt).HasColumnName("completed_at");
            entity.Property(e => e.CompletionReason).HasColumnName("completion_reason").HasMaxLength(30);
            entity.Property(e => e.UnusedSecondsCarriedOut).HasColumnName("unused_seconds_carried_out").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.AudioPlayCount).HasColumnName("audio_play_count").HasDefaultValue(0).IsRequired();
            entity.Property(e => e.MaxAudioPlays).HasColumnName("max_audio_plays");
            entity.Property(e => e.LastAudioPlayedAt).HasColumnName("last_audio_played_at");

            entity.HasIndex(e => new { e.TicketId, e.SlotId })
                .IsUnique()
                .HasDatabaseName("uq_ticket_slot_states_ticket_slot");
            entity.HasIndex(e => new { e.SectionStateId, e.SlotOrderInSection })
                .IsUnique()
                .HasDatabaseName("uq_ticket_slot_states_section_order");
            entity.HasIndex(e => e.TicketId)
                .IsUnique()
                .HasFilter("status = 'IN_PROGRESS' AND allocated_seconds IS NOT NULL")
                .IncludeProperties(e => new
                {
                    e.SlotId,
                    e.SectionStateId,
                    e.DeadlineUtc,
                    e.AllocatedSeconds,
                    e.CarryOverSeconds,
                    e.AudioPlayCount,
                    e.MaxAudioPlays
                })
                .HasDatabaseName("uq_ticket_slot_states_active_cover");
            entity.HasIndex(e => new { e.SectionStateId, e.TicketId })
                .HasDatabaseName("ix_ticket_slot_states_section_state");
            entity.HasIndex(e => e.SlotId)
                .HasDatabaseName("ix_ticket_slot_states_slot");

            // Composite FK #12: (section_state_id, ticket_id) -> ticket_section_states(id, ticket_id) CASCADE
            entity.HasOne(e => e.SectionState)
                .WithMany(s => s.SlotStates)
                .HasForeignKey(e => new { e.SectionStateId, e.TicketId })
                .HasPrincipalKey(s => new { s.Id, s.TicketId })
                .OnDelete(DeleteBehavior.Cascade)
                .HasConstraintName("fk_ticket_slot_states_section_state_ticket");

            entity.HasOne(e => e.Ticket)
                .WithMany(t => t.SlotStates)
                .HasForeignKey(e => e.TicketId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.Slot)
                .WithMany(s => s.TicketSlotStates)
                .HasForeignKey(e => e.SlotId)
                .OnDelete(DeleteBehavior.Restrict);
        });

        // 15. exam_question_submissions upgrades (v4.1 — Composite FK #10, PG 16 NULLS NOT DISTINCT, Writing draft + fillfactor=80)
        modelBuilder.Entity<ExamQuestionSubmission>(entity =>
        {
            entity.ToTable("exam_question_submissions", t =>
            {
                t.HasCheckConstraint("ck_exam_question_submissions_draft_version", "draft_version >= 0");
            });

            entity.HasStorageParameter("fillfactor", 80);

            entity.Property(e => e.QuestionItemId).HasColumnName("question_item_id");
            entity.Property(e => e.WrittenAnswerText).HasColumnName("written_answer_text");
            entity.Property(e => e.DraftVersion).HasColumnName("draft_version").HasDefaultValue(0).IsRequired();

            entity.HasIndex(e => new { e.TicketId, e.ExamQuestionId, e.QuestionItemId, e.FollowUpIndex })
                .IsUnique()
                .AreNullsDistinct(false)
                .HasDatabaseName("uq_exam_submissions_ticket_question_item_followup");
            entity.HasIndex(e => new { e.QuestionItemId, e.ExamQuestionId })
                .HasFilter("question_item_id IS NOT NULL")
                .HasDatabaseName("ix_exam_question_submissions_question_item");

            // Composite FK #10: (question_item_id, exam_question_id) -> exam_question_items(id, exam_question_id) RESTRICT
            entity.HasOne(e => e.QuestionItem)
                .WithMany(i => i.Submissions)
                .HasForeignKey(e => new { e.QuestionItemId, e.ExamQuestionId })
                .HasPrincipalKey(i => new { i.Id, i.ExamQuestionId })
                .IsRequired(false)
                .OnDelete(DeleteBehavior.Restrict)
                .HasConstraintName("fk_exam_submissions_question_item_question");
        });
    }

    public async Task<T> ExecuteCourseBlueprintLockAsync<T>(
        Guid courseId,
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return await action(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            var key = $"oes:course-blueprint:{courseId:N}";
            await Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({key}, 0))",
                cancellationToken);
            var result = await action(cancellationToken);
            if (result is Result { IsSuccess: false })
            {
                await transaction.RollbackAsync(cancellationToken);
                ChangeTracker.Clear();
                return result;
            }
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    public async Task<T> ExecuteCourseSemesterHandoverLockAsync<T>(
        Guid courseId,
        Guid semesterId,
        Func<CancellationToken, Task<T>> action,
        CancellationToken cancellationToken = default)
    {
        if (!Database.IsRelational())
        {
            return await action(cancellationToken);
        }

        var attempt = 0;
        return await Database.CreateExecutionStrategy().ExecuteAsync(async () =>
        {
            if (attempt++ > 0)
            {
                ChangeTracker.Clear();
            }

            await using var transaction = await Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, cancellationToken);
            var courseKey = $"oes:course-blueprint:{courseId:N}";
            await Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({courseKey}, 0))",
                cancellationToken);
            var handoverKey = $"oes:course-semester-handover:{courseId:N}:{semesterId:N}";
            await Database.ExecuteSqlInterpolatedAsync(
                $"SELECT pg_advisory_xact_lock(hashtextextended({handoverKey}, 0))",
                cancellationToken);
            var result = await action(cancellationToken);
            if (result is Result { IsSuccess: false })
            {
                await transaction.RollbackAsync(cancellationToken);
                ChangeTracker.Clear();
                return result;
            }
            await transaction.CommitAsync(cancellationToken);
            return result;
        });
    }

    private bool _allowOfficialBlueprintActivationSwitch;

    public async Task DisableOfficialBlueprintAsync(Guid structureId, CancellationToken ct)
    {
        _allowOfficialBlueprintActivationSwitch = true;
        try
        {
            var target = await ExamStructures.SingleAsync(s => s.Id == structureId, ct);
            target.IsActive = false;
            await SaveChangesAsync(ct);
        }
        finally { _allowOfficialBlueprintActivationSwitch = false; }
    }

    public async Task<List<Guid>> SwitchActiveOfficialBlueprintVersionAsync(
        Guid courseId,
        Guid targetStructureId,
        CancellationToken cancellationToken = default)
    {
        _allowOfficialBlueprintActivationSwitch = true;
        try
        {
            var groupId = await ExamStructures.Where(s => s.Id == targetStructureId && s.CourseId == courseId)
                .Select(s => s.BlueprintGroupId).SingleAsync(cancellationToken);
            var activeOthers = await ExamStructures
                .Where(s => s.CourseId == courseId
                    && s.StructureKind == ExamStructureKind.Official
                    && s.IsActive
                    && s.BlueprintGroupId == groupId && s.Id != targetStructureId)
                .ToListAsync(cancellationToken);

            var previousIds = activeOthers.Select(s => s.Id).ToList();
            if (activeOthers.Count > 0)
            {
                foreach (var other in activeOthers)
                {
                    other.IsActive = false;
                }
                // Lưu tắt bản cũ trước để không vi phạm partial unique index uq_exam_structures_active_official_group trên PostgreSQL.
                await SaveChangesAsync(cancellationToken);
            }

            var target = await ExamStructures
                .FirstOrDefaultAsync(
                    s => s.Id == targetStructureId
                        && s.CourseId == courseId
                        && s.StructureKind == ExamStructureKind.Official,
                    cancellationToken);
            if (target is not null && !target.IsActive)
            {
                target.IsActive = true;
                await SaveChangesAsync(cancellationToken);
            }

            return previousIds;
        }
        finally
        {
            _allowOfficialBlueprintActivationSwitch = false;
        }
    }
}
