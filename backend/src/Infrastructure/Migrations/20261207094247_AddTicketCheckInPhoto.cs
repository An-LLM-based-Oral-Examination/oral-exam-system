using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddTicketCheckInPhoto : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateTime>(
                name: "check_in_photo_captured_at",
                table: "student_exam_tickets",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "check_in_photo_object_key",
                table: "student_exam_tickets",
                type: "character varying(500)",
                maxLength: 500,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "check_in_photo_sha256",
                table: "student_exam_tickets",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "check_in_photo_captured_at",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "check_in_photo_object_key",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "check_in_photo_sha256",
                table: "student_exam_tickets");
        }
    }
}
