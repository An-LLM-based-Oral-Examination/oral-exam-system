using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace OralExamination.Infrastructure.Migrations
{
    /// <inheritdoc />
    public partial class ShiftExamDistribution : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "uq_tickets_shift_session_set",
                table: "student_exam_tickets");

            migrationBuilder.AddColumn<bool>(
                name: "is_shared_distribution",
                table: "student_exam_tickets",
                type: "boolean",
                nullable: false,
                defaultValue: false);

            migrationBuilder.AddColumn<DateTime>(
                name: "original_end_time",
                table: "real_exam_session_shifts",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<DateTime>(
                name: "original_start_time",
                table: "real_exam_session_shifts",
                type: "timestamp with time zone",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "exam_distribution_mode",
                table: "official_exam_sessions",
                type: "character varying(24)",
                maxLength: 24,
                nullable: false,
                defaultValue: "UNIQUE_PER_STUDENT");

            migrationBuilder.Sql("""
                UPDATE real_exam_session_shifts
                SET original_start_time = start_time, original_end_time = end_time;

                UPDATE official_exam_sessions s SET exam_distribution_mode = CASE
                    WHEN EXISTS (SELECT 1 FROM real_exam_session_shifts r JOIN student_exam_tickets t ON t.shift_id = r.id
                                 WHERE r.session_id = s.id AND t.session_set_id IS NOT NULL) THEN 'LEGACY'
                    WHEN upper(coalesce(nullif(trim(p.code), ''), trim(c.code))) ~ '^(ENT|PEN)[0-9]*$' THEN 'SHARED_PER_SHIFT'
                    ELSE 'UNIQUE_PER_STUDENT' END
                FROM courses c LEFT JOIN academic_programs p ON p.id = c.academic_program_id WHERE c.id = s.course_id;

                ALTER TABLE official_exam_sessions ADD CONSTRAINT ck_session_distribution
                    CHECK (exam_distribution_mode IN ('SHARED_PER_SHIFT','UNIQUE_PER_STUDENT','LEGACY'));

                CREATE FUNCTION validate_exam_distribution() RETURNS trigger LANGUAGE plpgsql AS $$
                DECLARE
                    room real_exam_session_shifts%ROWTYPE;
                    mode text;
                    paper uuid;
                BEGIN
                    SELECT * INTO STRICT room FROM real_exam_session_shifts WHERE id = NEW.shift_id;
                    -- Serialize writers from all rooms before checking existing assignments.
                    SELECT exam_distribution_mode INTO STRICT mode FROM official_exam_sessions
                        WHERE id = room.session_id FOR NO KEY UPDATE;
                    NEW.is_shared_distribution := mode = 'SHARED_PER_SHIFT';
                    IF NEW.session_set_id IS NULL OR mode = 'LEGACY' THEN RETURN NEW; END IF;
                    SELECT exam_set_id INTO paper FROM official_exam_session_sets
                        WHERE id = NEW.session_set_id AND session_id = room.session_id AND revoked_at IS NULL;
                    IF paper IS NULL THEN
                        RAISE EXCEPTION 'Inactive or unrelated exam set' USING ERRCODE = '23514';
                    END IF;
                    IF EXISTS (
                        SELECT FROM student_exam_tickets t
                        JOIN real_exam_session_shifts r ON r.id = t.shift_id
                        JOIN official_exam_session_sets ss ON ss.id = t.session_set_id
                        WHERE r.session_id = room.session_id AND t.id <> NEW.id
                          AND CASE WHEN (coalesce(r.original_start_time,r.start_time), coalesce(r.original_end_time,r.end_time))
                                      = (coalesce(room.original_start_time,room.start_time), coalesce(room.original_end_time,room.end_time))
                              THEN (NEW.is_shared_distribution AND ss.exam_set_id <> paper)
                                OR (NOT NEW.is_shared_distribution AND t.shift_id = room.id AND ss.exam_set_id = paper)
                              ELSE ss.exam_set_id = paper END
                    ) THEN
                        RAISE EXCEPTION 'Exam paper allocation conflict' USING ERRCODE = '23505', CONSTRAINT = 'uq_tickets_shift_session_set';
                    END IF;
                    RETURN NEW;
                END $$;
                CREATE TRIGGER validate_exam_distribution BEFORE INSERT OR UPDATE OF shift_id, session_set_id, is_shared_distribution
                    ON student_exam_tickets FOR EACH ROW EXECUTE FUNCTION validate_exam_distribution();
                """);

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_session_set",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "session_set_id" },
                unique: true,
                filter: "session_set_id IS NOT NULL AND NOT is_shared_distribution");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            // Pre-check: index uq_tickets_shift_session_set bản cũ (mọi vé, không loại SHARED) sẽ nổ 23505 nếu phòng thi
            // đã có >= 2 vé chung một bộ đề (chế độ SHARED_PER_SHIFT cho ENT/PEN). Chặn sớm với hướng dẫn khôi phục rõ ràng.
            migrationBuilder.Sql("""
                DO $$
                DECLARE
                    duplicate_rooms integer;
                BEGIN
                    SELECT count(*) INTO duplicate_rooms FROM (
                        SELECT shift_id, session_set_id
                        FROM student_exam_tickets
                        WHERE session_set_id IS NOT NULL
                        GROUP BY shift_id, session_set_id
                        HAVING count(*) > 1
                    ) duplicated;
                    IF duplicate_rooms > 0 THEN
                        RAISE EXCEPTION 'Cannot revert ShiftExamDistribution: % room/paper pair(s) in student_exam_tickets share one exam set inside the same room (SHARED_PER_SHIFT data). The previous unique index uq_tickets_shift_session_set cannot be rebuilt without losing exam paper assignments. Do NOT delete tickets to force the rollback: restore the database from the backup taken before applying 20261218160050_ShiftExamDistribution, or keep this migration applied and roll forward instead.', duplicate_rooms
                            USING ERRCODE = '23505', CONSTRAINT = 'uq_tickets_shift_session_set';
                    END IF;
                END $$;
                """);

            migrationBuilder.Sql("""
                DROP TRIGGER validate_exam_distribution ON student_exam_tickets;
                DROP FUNCTION validate_exam_distribution();
                ALTER TABLE official_exam_sessions DROP CONSTRAINT ck_session_distribution;
                """);
            migrationBuilder.DropIndex(
                name: "uq_tickets_shift_session_set",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "is_shared_distribution",
                table: "student_exam_tickets");

            migrationBuilder.DropColumn(
                name: "original_end_time",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "original_start_time",
                table: "real_exam_session_shifts");

            migrationBuilder.DropColumn(
                name: "exam_distribution_mode",
                table: "official_exam_sessions");

            migrationBuilder.CreateIndex(
                name: "uq_tickets_shift_session_set",
                table: "student_exam_tickets",
                columns: new[] { "shift_id", "session_set_id" },
                unique: true,
                filter: "session_set_id IS NOT NULL");
        }
    }
}
