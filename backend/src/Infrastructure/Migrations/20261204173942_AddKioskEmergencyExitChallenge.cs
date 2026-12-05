using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class AddKioskEmergencyExitChallenge : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "kiosk_emergency_exit_challenges",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    ticket_id = table.Column<Guid>(type: "uuid", nullable: false),
                    issued_by = table.Column<Guid>(type: "uuid", nullable: false),
                    device_id = table.Column<string>(type: "character varying(128)", maxLength: 128, nullable: false),
                    kiosk_session_token_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    challenge_hash = table.Column<string>(type: "character varying(64)", maxLength: 64, nullable: false),
                    reason = table.Column<string>(type: "character varying(500)", maxLength: 500, nullable: false),
                    created_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    expires_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: false),
                    consumed_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true),
                    consumed_by = table.Column<Guid>(type: "uuid", nullable: true),
                    revoked_at = table.Column<DateTime>(type: "timestamp with time zone", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_kiosk_emergency_exit_challenges", x => x.id);
                    table.ForeignKey(
                        name: "FK_kiosk_emergency_exit_challenges_student_exam_tickets_ticket~",
                        column: x => x.ticket_id,
                        principalTable: "student_exam_tickets",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_kiosk_emergency_exit_challenges_users_consumed_by",
                        column: x => x.consumed_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                    table.ForeignKey(
                        name: "FK_kiosk_emergency_exit_challenges_users_issued_by",
                        column: x => x.issued_by,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Restrict);
                });

            migrationBuilder.CreateIndex(
                name: "IX_kiosk_emergency_exit_challenges_consumed_by",
                table: "kiosk_emergency_exit_challenges",
                column: "consumed_by");

            migrationBuilder.CreateIndex(
                name: "IX_kiosk_emergency_exit_challenges_issued_by",
                table: "kiosk_emergency_exit_challenges",
                column: "issued_by");

            migrationBuilder.CreateIndex(
                name: "ix_kiosk_exit_challenges_ticket_expires",
                table: "kiosk_emergency_exit_challenges",
                columns: new[] { "ticket_id", "expires_at" });

            migrationBuilder.CreateIndex(
                name: "ux_kiosk_exit_challenges_hash",
                table: "kiosk_emergency_exit_challenges",
                column: "challenge_hash",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "kiosk_emergency_exit_challenges");
        }
    }
}
