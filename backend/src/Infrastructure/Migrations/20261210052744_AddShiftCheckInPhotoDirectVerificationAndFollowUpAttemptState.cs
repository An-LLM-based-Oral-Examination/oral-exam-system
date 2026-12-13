using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddShiftCheckInPhotoDirectVerificationAndFollowUpAttemptState : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "direct_check_in_verification_confirmed_at",
                table: "student_exam_tickets",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<Guid>(
                name: "direct_check_in_verification_confirmed_by",
                table: "student_exam_tickets",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "direct_check_in_verification_note",
                table: "student_exam_tickets",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "direct_check_in_verification_reason",
                table: "student_exam_tickets",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "direct_check_in_verification_requested_at",
                table: "student_exam_tickets",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "direct_check_in_verification_status",
                table: "student_exam_tickets",
                type: "character varying(20)",
                maxLength: 20,
                nullable: false,
                defaultValue: "NONE");

            migrationBuilder.AddColumn<string>(
                name: "check_in_photo_policy",
                table: "real_exam_session_shifts",
                type: "character varying(40)",
                maxLength: 40,
                nullable: false,
                defaultValue: "REQUIRED_WITH_PROCTOR_FALLBACK");

            migrationBuilder.AddColumn<int>(
                name: "follow_up_compensated_seconds",
                table: "exam_question_submissions",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.AddColumn<Guid>(
                name: "follow_up_correlation_id",
                table: "exam_question_submissions",
                type: "uuid",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "follow_up_generation_completed_at",
                table: "exam_question_submissions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "follow_up_generation_started_at",
                table: "exam_question_submissions",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "follow_up_generation_status",
                table: "exam_question_submissions",
                type: "character varying(32)",
                maxLength: 32,
                nullable: true);

            migrationBuilder.CreateIndex(
                name: "IX_student_exam_tickets_direct_check_in_verification_confirmed~",
                table: "student_exam_tickets",
                column: "direct_check_in_verification_confirmed_by");

            migrationBuilder.AddCheckConstraint(
                name: "ck_tickets_direct_check_in_verification_status",
                table: "student_exam_tickets",
                sql: "direct_check_in_verification_status IN ('NONE', 'PENDING', 'CONFIRMED')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_shifts_check_in_photo_policy",
                table: "real_exam_session_shifts",
                sql: "check_in_photo_policy IN ('REQUIRED_WITH_PROCTOR_FALLBACK', 'REQUIRED_PHOTO_ONLY', 'DISABLED')");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_question_submissions_follow_up_compensated_seconds",
                table: "exam_question_submissions",
                sql: "follow_up_compensated_seconds >= 0 AND follow_up_compensated_seconds <= 15");

            migrationBuilder.AddCheckConstraint(
                name: "ck_exam_question_submissions_follow_up_generation_status",
                table: "exam_question_submissions",
                sql: "follow_up_generation_status IS NULL OR follow_up_generation_status IN ('PROCESSING', 'GENERATED', 'SKIPPED_SYSTEM_ERROR', 'SKIPPED_NO_FOLLOWUP')");

            migrationBuilder.AddForeignKey(
                name: "FK_student_exam_tickets_users_direct_check_in_verification_con~",
                table: "student_exam_tickets",
                column: "direct_check_in_verification_confirmed_by",
                principalTable: "users",
                principalColumn: "id",
                onDelete: ReferentialAction.Restrict);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropForeignKey(
                name: "FK_student_exam_tickets_users_direct_check_in_verification_con~",
                table: "student_exam_tickets");

            migrationBuilder.DropIndex(
                name: "IX_student_exam_tickets_direct_check_in_verification_confirmed~",
                table: "student_exam_tickets");

            migrationBuilder.DropCheckConstraint(
                name: "ck_tickets_direct_check_in_verification_status",
                table: "student_exam_tickets");

            migrationBuilder.DropCheckConstraint(
                name: "ck_shifts_check_in_photo_policy",
                table: "real_exam_session_shifts");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_question_submissions_follow_up_compensated_seconds",
                table: "exam_question_submissions");

            migrationBuilder.DropCheckConstraint(
                name: "ck_exam_question_submissions_follow_up_generation_status",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "direct_check_in_verification_confirmed_at",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "direct_check_in_verification_confirmed_by",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "direct_check_in_verification_note",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "direct_check_in_verification_reason",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "direct_check_in_verification_requested_at",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "direct_check_in_verification_status",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "check_in_photo_policy",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "follow_up_compensated_seconds",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "follow_up_correlation_id",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "follow_up_generation_completed_at",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "follow_up_generation_started_at",
                table: "exam_question_submissions");

            migrationBuilder.DropColumn(
                name: "follow_up_generation_status",
                table: "exam_question_submissions");
        }
    }
}
