using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using OralExamination.Infrastructure.Persistence;

namespace OralExamination.Infrastructure.Migrations;

[DbContext(typeof(OralExamDbContext))]
[Migration("20261230120000_TimeBasedRoleplay")]
public sealed class TimeBasedRoleplay : Migration
{
    protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        -- A local preview may already have the six columns and the original 300s check.
        ALTER TABLE student_exam_tickets ADD COLUMN IF NOT EXISTS finished_roleplay_question_ids uuid[] NOT NULL DEFAULT '{}';
        ALTER TABLE exam_question_submissions
            ADD COLUMN IF NOT EXISTS roleplay_response_mode varchar(16),
            ADD COLUMN IF NOT EXISTS generated_follow_up_audio_object_key varchar(512),
            ADD COLUMN IF NOT EXISTS roleplay_speak_slowly boolean NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS roleplay_playback_state varchar(16) NOT NULL DEFAULT 'NOT_PLAYED',
            ADD COLUMN IF NOT EXISTS roleplay_audio_attempted_at timestamptz,
            DROP CONSTRAINT IF EXISTS ck_exam_question_submissions_roleplay,
            DROP CONSTRAINT ck_exam_question_submissions_follow_up_compensated_seconds,
            DROP CONSTRAINT ck_exam_question_submissions_follow_up_index,
            DROP CONSTRAINT ck_exam_question_submissions_follow_up_consistency;
        ALTER TABLE exam_question_submissions
            ADD CONSTRAINT ck_exam_question_submissions_follow_up_compensated_seconds CHECK (follow_up_compensated_seconds >= 0 AND (roleplay_response_mode IS NOT NULL OR follow_up_compensated_seconds <= 27)),
            ADD CONSTRAINT ck_exam_question_submissions_roleplay CHECK ((roleplay_response_mode IS NULL OR roleplay_response_mode IN ('TEXT_ONLY','AUDIO_ONLY','AUDIO_AND_TEXT')) AND roleplay_playback_state IN ('NOT_PLAYED','PLAYING','COMPLETED')),
            ADD CONSTRAINT ck_exam_question_submissions_follow_up_index CHECK (follow_up_index >= 0 AND (follow_up_index <= 5 OR roleplay_response_mode IS NOT NULL)),
            ADD CONSTRAINT ck_exam_question_submissions_follow_up_consistency CHECK ((is_follow_up = false AND parent_submission_id IS NULL AND follow_up_index = 0 AND follow_up_prompt IS NULL) OR (is_follow_up = true AND parent_submission_id IS NOT NULL AND follow_up_index >= 1 AND follow_up_prompt IS NOT NULL AND btrim(follow_up_prompt) <> ''));
        """);

    protected override void Down(MigrationBuilder migrationBuilder) => migrationBuilder.Sql("""
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM student_exam_tickets WHERE cardinality(finished_roleplay_question_ids) > 0)
               OR EXISTS (SELECT 1 FROM exam_question_submissions WHERE roleplay_response_mode IS NOT NULL)
               OR EXISTS (SELECT 1 FROM exam_structure_slots WHERE roleplay_rules_json::jsonb ->> 'responseMode' IS NOT NULL) THEN
                RAISE EXCEPTION 'Rollback blocked: time-based roleplay is in use';
            END IF;
        END $$;
        ALTER TABLE exam_question_submissions
            DROP CONSTRAINT ck_exam_question_submissions_roleplay,
            DROP CONSTRAINT ck_exam_question_submissions_follow_up_compensated_seconds,
            DROP CONSTRAINT ck_exam_question_submissions_follow_up_index,
            DROP CONSTRAINT ck_exam_question_submissions_follow_up_consistency,
            DROP COLUMN roleplay_response_mode,
            DROP COLUMN generated_follow_up_audio_object_key,
            DROP COLUMN roleplay_speak_slowly,
            DROP COLUMN roleplay_playback_state,
            DROP COLUMN roleplay_audio_attempted_at;
        ALTER TABLE student_exam_tickets DROP COLUMN finished_roleplay_question_ids;
        ALTER TABLE exam_question_submissions
            ADD CONSTRAINT ck_exam_question_submissions_follow_up_compensated_seconds CHECK (follow_up_compensated_seconds >= 0 AND follow_up_compensated_seconds <= 27),
            ADD CONSTRAINT ck_exam_question_submissions_follow_up_index CHECK (follow_up_index >= 0 AND follow_up_index <= 5),
            ADD CONSTRAINT ck_exam_question_submissions_follow_up_consistency CHECK ((is_follow_up = false AND parent_submission_id IS NULL AND follow_up_index = 0 AND follow_up_prompt IS NULL) OR (is_follow_up = true AND parent_submission_id IS NOT NULL AND follow_up_index >= 1 AND follow_up_index <= 5 AND follow_up_prompt IS NOT NULL AND btrim(follow_up_prompt) <> ''));
        """);
}
