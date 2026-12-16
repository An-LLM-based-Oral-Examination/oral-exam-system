#!/usr/bin/env bash
# ==============================================================================
# SAFE VPS PRODUCTION DATA SYNC — PEN BLUEPRINTS, QUESTION BANK, SETS & CLASSES
# ==============================================================================
# Quy trình chuẩn an toàn cho VPS Production (/opt/oralexam):
#   0. Pre-flight check: Đọc POSTGRES_USER / POSTGRES_DB từ .env (không execute),
#      kiểm tra container oralexam-postgres đang chạy và tệp SQL tồn tại.
#   1. Step 1: Sao lưu nhị phân bắt buộc (pg_dump -Fc) trước khi ghi dữ liệu.
#   2. Step 2: Kiểm định toàn vẹn tệp sao lưu (pg_restore -l).
#   3. Step 3: Thực thi ops/sql/sync_official_exam_pen_and_bank.sql trong 1 transaction
#              nguyên tử (-v ON_ERROR_STOP=1), idempotent 100%.
#   4. Step 4: Truy vấn hậu kiểm ma trận sẵn sàng cả 10/10 môn và toàn vẹn 3NF.
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env}"
SQL_FILE="${SQL_FILE:-${REPO_ROOT}/ops/sql/sync_official_exam_pen_and_bank.sql}"

read_env_value() {
  local key="$1"
  local env_file="${2:-.env}"
  if [[ -z "$key" || ! -r "$env_file" ]]; then
    printf '%s' ""
    return 0
  fi
  local escaped_key=""
  escaped_key="$(printf '%s' "$key" | sed 's/[][\.^$*+?(){}|]/\\&/g')"
  local line=""
  line="$(grep -E "^[[:space:]]*(export[[:space:]]+)?${escaped_key}=" "$env_file" 2>/dev/null | tail -n1 || true)"
  if [[ -z "$line" ]]; then
    printf '%s' ""
    return 0
  fi
  line="${line%$'\r'}"
  local raw="${line#*=}"
  raw="${raw#"${raw%%[![:space:]]*}"}"
  raw="${raw%"${raw##*[![:space:]]}"}"
  if [[ -z "$raw" ]]; then
    printf '%s' ""
    return 0
  fi
  local dq_re='^"(([^"\\]|\\.)*)"([[:space:]]*(#.*)?)?$'
  local sq_re="^'([^']*)'([[:space:]]*(#.*)?)?$"
  if [[ "$raw" =~ $dq_re ]]; then
    local val="${BASH_REMATCH[1]}"
    if [[ "$val" == *\\* ]]; then
      local unescaped=""
      local i=0
      local len=${#val}
      local ch next
      while (( i < len )); do
        ch="${val:i:1}"
        if [[ "$ch" == "\\" ]] && (( i + 1 < len )); then
          next="${val:i+1:1}"
          if [[ "$next" == '"' || "$next" == "\\" ]]; then
            unescaped+="$next"
            i=$((i + 2))
            continue
          fi
        fi
        unescaped+="$ch"
        i=$((i + 1))
      done
      val="$unescaped"
    fi
    printf '%s' "$val"
    return 0
  elif [[ "$raw" =~ $sq_re ]]; then
    printf '%s' "${BASH_REMATCH[1]}"
    return 0
  fi
  if [[ "$raw" == \#* ]]; then
    raw=""
  else
    local comment_re='^(.*)[[:space:]]+#(.*)$'
    while [[ "$raw" =~ $comment_re ]]; do
      raw="${BASH_REMATCH[1]}"
    done
  fi
  raw="${raw#"${raw%%[![:space:]]*}"}"
  raw="${raw%"${raw##*[![:space:]]}"}"
  printf '%s' "$raw"
}

_env_pg_user="$(read_env_value "POSTGRES_USER" "$ENV_FILE")"
_env_pg_db="$(read_env_value "POSTGRES_DB" "$ENV_FILE")"

PG_CONTAINER="${PG_CONTAINER:-oralexam-postgres}"
PGUSER="${PGUSER:-${_env_pg_user:-oralexam}}"
PGDATABASE="${PGDATABASE:-${_env_pg_db:-oralexam_db}}"
BACKUP_DIR="${BACKUP_DIR:-/opt/oralexam/backups}"

if [[ ! -r "$SQL_FILE" ]]; then
  echo "ERROR: Missing or unreadable SQL file: ${SQL_FILE}" >&2
  exit 1
fi

command -v docker >/dev/null 2>&1 || { echo "ERROR: docker is required" >&2; exit 1; }
if ! docker ps --format '{{.Names}}' | grep -Fxq -- "$PG_CONTAINER"; then
  echo "ERROR: PostgreSQL container '${PG_CONTAINER}' is not running." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
backup_file="${BACKUP_DIR}/oralexam-before-exam-bank-sync-$(date -u +%Y%m%dT%H%M%SZ).dump"

on_exit() {
  local rc=$?
  rm -f "${backup_file}.tmp"
  if (( rc != 0 )) && [[ -s "${backup_file}" ]]; then
    echo "ERROR: Sync or post-verification failed (exit ${rc}). Backup preserved at: ${backup_file}" >&2
    echo "Recovery command:" >&2
    echo "  docker exec -i \"${PG_CONTAINER}\" pg_restore -c --if-exists -U \"${PGUSER}\" -d \"${PGDATABASE}\" < \"${backup_file}\"" >&2
  fi
}
trap on_exit EXIT
echo "=== [1/4] Creating mandatory pre-sync backup: ${backup_file} ==="
(
  umask 077
  docker exec -e PGUSER="$PGUSER" -e PGDATABASE="$PGDATABASE" "$PG_CONTAINER" \
    sh -c 'pg_dump -Fc -U "$PGUSER" -d "$PGDATABASE"' > "${backup_file}.tmp"
)
test -s "${backup_file}.tmp"

echo "=== [2/4] Verifying backup archive integrity (pg_restore -l) ==="
docker exec -i "$PG_CONTAINER" pg_restore -l < "${backup_file}.tmp" >/dev/null
mv "${backup_file}.tmp" "$backup_file"
chmod 600 "$backup_file"

echo "=== [3/4] Executing atomic idempotent sync: ${SQL_FILE} ==="
docker exec -i "$PG_CONTAINER" psql -U "$PGUSER" -d "$PGDATABASE" -v ON_ERROR_STOP=1 -q >/dev/null < "$SQL_FILE"

echo "=== [4/4] Post-sync verification matrix (10 courses: 6 ENT PEN401 + 4 SE Pure-Oral + 3NF integrity) ==="
docker exec -i "$PG_CONTAINER" psql -U "$PGUSER" -d "$PGDATABASE" -v ON_ERROR_STOP=1 <<'SQL'
SELECT c.code,
       (SELECT count(*) FROM public.course_question_types qt WHERE qt.course_id = c.id AND qt.is_active = TRUE) AS qtypes,
       (SELECT count(DISTINCT qt.archetype_code) FROM public.course_question_types qt WHERE qt.course_id = c.id AND qt.is_active = TRUE) AS archetypes,
       (SELECT count(*) FROM public.exam_structure_slots sl JOIN public.exam_structures es ON es.id = sl.structure_id WHERE es.course_id = c.id AND es.structure_kind = 'OFFICIAL' AND es.is_active = TRUE) AS bp_slots,
       (SELECT es.duration_minutes FROM public.exam_structures es WHERE es.course_id = c.id AND es.structure_kind = 'OFFICIAL' AND es.is_active = TRUE ORDER BY es.version DESC LIMIT 1) AS bp_min,
       (SELECT count(*) FROM public.exam_questions q WHERE q.course_id = c.id AND q.is_paper_copy = FALSE AND q.is_deleted = FALSE AND q.is_active = TRUE AND q.approval_status = 'APPROVED') AS bank_q,
       (SELECT count(*) FROM public.practice_questions pq WHERE pq.course_id = c.id AND pq.is_deleted = FALSE AND pq.is_active = TRUE AND pq.approval_status = 'APPROVED') AS practice_q,
       (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id WHERE s.course_id = c.id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL' AND s.is_active = TRUE AND s.is_sample_set = TRUE AND s.status <> 'REJECTED') AS sample_set,
       (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id WHERE s.course_id = c.id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL' AND s.is_active = TRUE AND s.is_sample_set = FALSE AND s.status = 'OFFICIAL') AS official_sets,
       (SELECT count(*) FROM public.classes cls WHERE cls.course_id = c.id AND cls.is_active = TRUE) AS active_classes
FROM public.courses c
WHERE c.is_active = TRUE
ORDER BY c.code;

CREATE TEMP TABLE _v_3nf_check AS
SELECT
  (SELECT count(*) FROM public.exam_questions q WHERE q.is_deleted = FALSE AND (SELECT COALESCE(sum(rc.max_score),0) FROM public.rubric_criteria rc WHERE rc.rubric_id = q.rubric_id) <> 10.00) AS bad_rubric_sum_all,
  (SELECT count(*) FROM public.practice_questions pq WHERE pq.is_deleted = FALSE AND (SELECT COALESCE(sum(rc.max_score),0) FROM public.rubric_criteria rc WHERE rc.rubric_id = pq.rubric_id) <> 10.00) AS bad_practice_rubric_sum,
  (SELECT count(*) FROM public.exam_questions q JOIN public.course_question_types qt ON qt.id = q.question_type_id
   WHERE q.is_deleted = FALSE AND qt.archetype_code = 'TEXT_WRITING'
     AND (q.is_paper_copy = FALSE OR EXISTS (
            SELECT 1 FROM public.exam_set_questions esq
            JOIN public.exam_sets s ON s.id = esq.exam_set_id
            JOIN public.exam_structures es ON es.id = s.structure_id
            WHERE esq.exam_question_id = q.id AND s.is_active = TRUE AND es.is_active = TRUE
          ))
     AND EXISTS (SELECT 1 FROM public.rubric_criteria rc WHERE rc.rubric_id = q.rubric_id AND rc.criterion_name ILIKE '%pronunciation%')) AS writing_pronunciation_rubric_violations,
  (SELECT count(*) FROM public.exam_structures es
   WHERE es.structure_kind = 'OFFICIAL' AND es.is_active = TRUE
     AND (SELECT COALESCE(sum(sl.max_points), 0) FROM public.exam_structure_slots sl WHERE sl.structure_id = es.id) <> 10.00) AS bad_blueprint_points_sum,
  (SELECT count(*) FROM public.exam_structure_slots sl
   JOIN public.exam_structures es ON es.id = sl.structure_id
   JOIN public.course_question_types qt ON qt.id = sl.question_type_id
   LEFT JOIN public.exam_structure_slots src ON src.id = sl.context_source_slot_id AND src.structure_id = sl.structure_id
   WHERE es.structure_kind = 'OFFICIAL' AND es.is_active = TRUE
     AND (
       ((qt.archetype_code = 'ORAL_REPRODUCTION' OR sl.grading_mode = 'CROSS_BLOCK_CHECK') AND (src.id IS NULL OR src.global_order_index >= sl.global_order_index))
       OR (sl.context_source_slot_id IS NOT NULL AND (src.id IS NULL OR src.global_order_index >= sl.global_order_index))
     )) AS bad_context_source_dag,
  (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id WHERE s.is_sample_set = TRUE AND s.is_active = TRUE AND es.is_active = FALSE) AS orphan_sample_sets,
  (
    (SELECT count(*) FROM public.exam_set_questions esq
     JOIN public.exam_sets s ON s.id = esq.exam_set_id
     JOIN public.exam_structures es ON es.id = s.structure_id AND es.is_active = TRUE
     LEFT JOIN public.exam_structure_slots sl ON sl.id = esq.structure_slot_id AND sl.structure_id = s.structure_id
     JOIN public.exam_questions eq ON eq.id = esq.exam_question_id
     WHERE s.is_active = TRUE AND s.status <> 'REJECTED'
       AND (
         sl.id IS NULL
         OR eq.question_type_id <> sl.question_type_id
         OR ((SELECT count(*) FROM public.exam_question_items eqi WHERE eqi.exam_question_id = eq.id) NOT BETWEEN sl.min_sub_items AND sl.max_sub_items)
         OR (sl.max_audio_plays IS NOT NULL AND eq.audio_object_key IS NULL)
       ))
    + (SELECT count(*) FROM public.exam_sets s
       JOIN public.exam_structures es ON es.id = s.structure_id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL'
       WHERE s.is_active = TRUE AND (s.status IN ('OFFICIAL', 'SUBMITTED_FOR_REVIEW') OR s.is_sample_set = TRUE)
         AND (
           (SELECT count(*) FROM public.exam_set_questions esq WHERE esq.exam_set_id = s.id)
             <> (SELECT count(*) FROM public.exam_structure_slots sl WHERE sl.structure_id = es.id)
           OR (SELECT count(DISTINCT esq.structure_slot_id) FROM public.exam_set_questions esq WHERE esq.exam_set_id = s.id)
             <> (SELECT count(*) FROM public.exam_structure_slots sl WHERE sl.structure_id = es.id)
         ))
  ) AS active_set_structural_violations,
  (SELECT count(*) FROM public.exam_set_questions esq
   JOIN public.exam_sets s ON s.id = esq.exam_set_id
   JOIN public.exam_structures es ON es.id = s.structure_id AND es.is_active = TRUE
   LEFT JOIN public.exam_structure_slots sl ON sl.id = esq.structure_slot_id AND sl.structure_id = s.structure_id
   JOIN public.exam_questions eq ON eq.id = esq.exam_question_id
   WHERE s.is_active = TRUE AND s.status <> 'REJECTED'
     AND (
       s.is_sample_set = TRUE
       OR s.set_code ~ '-(PEN8?|ORAL4?)-F[0-9]{2}$'
     )
     AND (
       sl.id IS NULL
       OR eq.question_type_id <> sl.question_type_id
       OR lower(eq.difficulty) <> lower(sl.difficulty)
       OR (sl.bloom_level IS NOT NULL AND lower(eq.bloom_level) <> lower(sl.bloom_level))
       OR ((SELECT count(*) FROM public.exam_question_items eqi WHERE eqi.exam_question_id = eq.id) NOT BETWEEN sl.min_sub_items AND sl.max_sub_items)
       OR (sl.max_audio_plays IS NOT NULL AND eq.audio_object_key IS NULL)
     )) AS synced_set_strict_slot_violations,
  (
    (SELECT count(*) FROM public.course_question_types qt JOIN public.courses c ON c.id = qt.course_id
     WHERE c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE AND qt.is_active = TRUE
       AND (qt.archetype_code = 'TEXT_WRITING'
            OR (qt.code = 'CASE_MULTI_ORAL' AND (qt.name ILIKE '%audio%' OR COALESCE(qt.description, '') ILIKE '%audio%'))))
    + (SELECT count(*) FROM public.exam_structure_slots sl
       JOIN public.exam_structures es ON es.id = sl.structure_id
       JOIN public.courses c ON c.id = es.course_id
       JOIN public.course_question_types qt ON qt.id = sl.question_type_id
       WHERE c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
         AND es.structure_kind = 'OFFICIAL' AND es.is_active = TRUE
         AND (qt.archetype_code = 'TEXT_WRITING' OR sl.max_audio_plays IS NOT NULL OR sl.input_mode <> 'VoiceOnly' OR sl.grading_mode <> 'TRANSCRIPT_RUBRIC'))
    + (SELECT count(*) FROM public.exam_questions q
       JOIN public.courses c ON c.id = q.course_id
       JOIN public.course_question_types qt ON qt.id = q.question_type_id
       WHERE c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
         AND q.is_paper_copy = FALSE AND q.is_deleted = FALSE AND q.is_active = TRUE
         AND (qt.archetype_code = 'TEXT_WRITING' OR q.audio_object_key IS NOT NULL))
    + (SELECT count(*) FROM public.exam_set_questions esq
       JOIN public.exam_sets s ON s.id = esq.exam_set_id AND s.is_active = TRUE AND s.status <> 'REJECTED'
       JOIN public.exam_structures es ON es.id = s.structure_id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL'
       JOIN public.courses c ON c.id = s.course_id AND c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
       JOIN public.exam_questions eq ON eq.id = esq.exam_question_id
       WHERE eq.audio_object_key IS NOT NULL)
  ) AS se_pure_oral_violations,
  (SELECT count(*) FROM public.exam_structure_slots sl
   JOIN public.exam_structures es ON es.id = sl.structure_id AND es.structure_kind = 'OFFICIAL' AND es.is_active = TRUE
   JOIN public.courses c ON c.id = es.course_id AND c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
   WHERE (
     SELECT count(*) FROM public.exam_questions q
     WHERE q.course_id = c.id
       AND q.question_type_id = sl.question_type_id
       AND lower(q.difficulty) = lower(sl.difficulty)
       AND (sl.bloom_level IS NULL OR lower(q.bloom_level) = lower(sl.bloom_level))
       AND q.is_paper_copy = FALSE AND q.is_deleted = FALSE AND q.is_active = TRUE AND q.approval_status = 'APPROVED'
       AND q.bank_curation_status IN ('BANK_READY', 'CURATED_INTO_BANK')
       AND q.audio_object_key IS NULL
       AND (SELECT count(*) FROM public.exam_question_items eqi WHERE eqi.exam_question_id = q.id) BETWEEN sl.min_sub_items AND sl.max_sub_items
   ) < 16) AS se_slot_bank_below_16,
  (SELECT count(*) FROM public.course_clos clo
   JOIN public.courses c ON c.id = clo.course_id AND c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
   WHERE clo.is_active = TRUE
     AND (
       NOT EXISTS (
         SELECT 1 FROM public.exam_questions q
         WHERE q.course_id = c.id AND q.clo_id = clo.id
           AND q.is_paper_copy = FALSE AND q.is_deleted = FALSE AND q.is_active = TRUE AND q.approval_status = 'APPROVED'
       )
       OR NOT EXISTS (
         SELECT 1 FROM public.practice_questions pq
         WHERE pq.course_id = c.id AND pq.clo_id = clo.id
           AND pq.is_deleted = FALSE AND pq.is_active = TRUE AND pq.approval_status = 'APPROVED'
       )
     )) AS se_uncovered_clos,
  (SELECT count(*) FROM public.courses c
   WHERE c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
     AND (
       SELECT count(*) FROM public.practice_questions pq
       WHERE pq.course_id = c.id AND pq.is_deleted = FALSE AND pq.is_active = TRUE AND pq.approval_status = 'APPROVED'
     ) < 36) AS se_thin_practice_bank,
  (SELECT COALESCE(sum(d.cnt - 1), 0) FROM (
     SELECT s.course_id, esq.source_question_id, count(*) AS cnt
     FROM public.exam_set_questions esq
     JOIN public.exam_sets s ON s.id = esq.exam_set_id
     JOIN public.exam_structures es ON es.id = s.structure_id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL'
     JOIN public.courses c ON c.id = s.course_id AND c.code IN ('PRN231', 'SWD392', 'SWR302', 'SWT301') AND c.is_active = TRUE
     WHERE s.is_active = TRUE AND s.is_sample_set = FALSE AND s.status = 'OFFICIAL'
       AND s.set_code ~ '-ORAL4?-F[0-9]{2}$'
       AND esq.source_question_id IS NOT NULL
     GROUP BY s.course_id, esq.source_question_id
     HAVING count(*) > 1
   ) d) AS se_synced_set_overlap,
  (SELECT count(*) FROM (VALUES
     ('ENT001', 4),('ENT104', 4),('ENT203', 4),('ENT303', 4),('ENT403', 4),('ENT503', 4),
     ('PRN231', 12),('SWD392', 12),('SWR302', 12),('SWT301', 12)
   ) AS managed(code, min_sets)
   LEFT JOIN public.courses c ON c.code = managed.code AND c.is_active = TRUE
   WHERE c.id IS NULL
     OR (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id
         WHERE s.course_id = c.id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL'
           AND s.is_active = TRUE AND s.is_sample_set = TRUE AND s.status <> 'REJECTED') <> 1
     OR (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id
         WHERE s.course_id = c.id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL'
           AND s.is_active = TRUE AND s.is_sample_set = FALSE AND s.status = 'OFFICIAL') < managed.min_sets
  ) AS course_readiness_gaps;

SELECT * FROM _v_3nf_check;

DO $$
DECLARE
  v_rec record;
BEGIN
  SELECT * INTO v_rec FROM _v_3nf_check;
  IF v_rec.bad_rubric_sum_all > 0
     OR v_rec.bad_practice_rubric_sum > 0
     OR v_rec.writing_pronunciation_rubric_violations > 0
     OR v_rec.bad_blueprint_points_sum > 0
     OR v_rec.bad_context_source_dag > 0
     OR v_rec.orphan_sample_sets > 0
     OR v_rec.active_set_structural_violations > 0
     OR v_rec.synced_set_strict_slot_violations > 0
     OR v_rec.se_pure_oral_violations > 0
     OR v_rec.se_slot_bank_below_16 > 0
     OR v_rec.se_uncovered_clos > 0
     OR v_rec.se_thin_practice_bank > 0
     OR v_rec.se_synced_set_overlap > 0
     OR v_rec.course_readiness_gaps > 0 THEN
    RAISE EXCEPTION 'Post-sync 3NF verification FAILED: bad_rubric=%, bad_pq_rubric=%, writing_pron=%, bad_bp_sum=%, bad_dag=%, orphan_sample=%, structural_violations=%, strict_slot_violations=%, se_oral_violations=%, se_slot_lt16=%, se_uncovered_clos=%, se_thin_pq=%, se_overlap=%, readiness_gaps=%',
      v_rec.bad_rubric_sum_all, v_rec.bad_practice_rubric_sum,
      v_rec.writing_pronunciation_rubric_violations,
      v_rec.bad_blueprint_points_sum, v_rec.bad_context_source_dag,
      v_rec.orphan_sample_sets, v_rec.active_set_structural_violations,
      v_rec.synced_set_strict_slot_violations,
      v_rec.se_pure_oral_violations, v_rec.se_slot_bank_below_16,
      v_rec.se_uncovered_clos, v_rec.se_thin_practice_bank,
      v_rec.se_synced_set_overlap, v_rec.course_readiness_gaps;
  END IF;
END $$;
SQL

echo "Sync complete! Backup preserved at: ${backup_file}"
