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
if ! docker ps --format '{{.Names}}' | grep -qx "$PG_CONTAINER"; then
  echo "ERROR: PostgreSQL container '${PG_CONTAINER}' is not running." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
backup_file="${BACKUP_DIR}/oralexam-before-exam-bank-sync-$(date -u +%Y%m%dT%H%M%SZ).dump"

trap 'rm -f "${backup_file}.tmp"' EXIT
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

echo "=== [4/4] Post-sync verification matrix (10 courses + 3NF integrity) ==="
docker exec -i "$PG_CONTAINER" psql -U "$PGUSER" -d "$PGDATABASE" -v ON_ERROR_STOP=1 <<'SQL'
SELECT c.code,
       (SELECT count(*) FROM public.course_question_types qt WHERE qt.course_id = c.id AND qt.is_active = TRUE) AS qtypes,
       (SELECT count(*) FROM public.exam_questions q WHERE q.course_id = c.id AND q.is_paper_copy = FALSE AND q.is_deleted = FALSE AND q.is_active = TRUE AND q.approval_status = 'APPROVED') AS bank_q,
       (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id WHERE s.course_id = c.id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL' AND s.is_active = TRUE AND s.is_sample_set = TRUE AND s.status = 'OFFICIAL') AS sample_set,
       (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id WHERE s.course_id = c.id AND es.is_active = TRUE AND es.structure_kind = 'OFFICIAL' AND s.is_active = TRUE AND s.is_sample_set = FALSE AND s.status = 'OFFICIAL') AS official_sets,
       (SELECT count(*) FROM public.classes cls WHERE cls.course_id = c.id AND cls.is_active = TRUE) AS active_classes
FROM public.courses c
WHERE c.is_active = TRUE
ORDER BY c.code;

SELECT
  (SELECT count(*) FROM public.exam_questions q WHERE q.is_deleted = FALSE AND (SELECT COALESCE(sum(rc.max_score),0) FROM public.rubric_criteria rc WHERE rc.rubric_id = q.rubric_id) <> 10.00) AS bad_rubric_sum_all,
  (SELECT count(*) FROM public.exam_sets s JOIN public.exam_structures es ON es.id = s.structure_id WHERE s.is_sample_set = TRUE AND s.is_active = TRUE AND es.is_active = FALSE) AS orphan_sample_sets,
  (SELECT count(*) FROM public.exam_set_questions esq JOIN public.exam_sets s ON s.id = esq.exam_set_id JOIN public.exam_structure_slots sl ON sl.id = esq.structure_slot_id JOIN public.exam_questions eq ON eq.id = esq.exam_question_id
   WHERE s.is_active = TRUE AND s.status <> 'REJECTED'
     AND (
       eq.question_type_id <> sl.question_type_id
       OR lower(eq.difficulty) <> lower(sl.difficulty)
       OR (sl.bloom_level IS NOT NULL AND lower(eq.bloom_level) <> lower(sl.bloom_level))
       OR (sl.min_sub_items > 0 AND (SELECT count(*) FROM public.exam_question_items eqi WHERE eqi.exam_question_id = eq.id) NOT BETWEEN sl.min_sub_items AND sl.max_sub_items)
       OR (sl.max_audio_plays IS NOT NULL AND eq.audio_object_key IS NULL)
     )) AS active_set_slot_rule_violations;

DO $$
DECLARE
  v_bad_rubric integer;
  v_orphan_sample integer;
  v_slot_violations integer;
BEGIN
  SELECT count(*) INTO v_bad_rubric
  FROM public.exam_questions q
  WHERE q.is_deleted = FALSE
    AND (SELECT COALESCE(sum(rc.max_score), 0) FROM public.rubric_criteria rc WHERE rc.rubric_id = q.rubric_id) <> 10.00;

  SELECT count(*) INTO v_orphan_sample
  FROM public.exam_sets s
  JOIN public.exam_structures es ON es.id = s.structure_id
  WHERE s.is_sample_set = TRUE AND s.is_active = TRUE AND es.is_active = FALSE;

  SELECT count(*) INTO v_slot_violations
  FROM public.exam_set_questions esq
  JOIN public.exam_sets s ON s.id = esq.exam_set_id
  JOIN public.exam_structure_slots sl ON sl.id = esq.structure_slot_id
  JOIN public.exam_questions eq ON eq.id = esq.exam_question_id
  WHERE s.is_active = TRUE AND s.status <> 'REJECTED'
    AND (
      eq.question_type_id <> sl.question_type_id
      OR lower(eq.difficulty) <> lower(sl.difficulty)
      OR (sl.bloom_level IS NOT NULL AND lower(eq.bloom_level) <> lower(sl.bloom_level))
      OR (sl.min_sub_items > 0 AND (SELECT count(*) FROM public.exam_question_items eqi WHERE eqi.exam_question_id = eq.id) NOT BETWEEN sl.min_sub_items AND sl.max_sub_items)
      OR (sl.max_audio_plays IS NOT NULL AND eq.audio_object_key IS NULL)
    );

  IF v_bad_rubric > 0 OR v_orphan_sample > 0 OR v_slot_violations > 0 THEN
    RAISE EXCEPTION 'Post-sync 3NF verification FAILED: bad_rubric=%, orphan_sample=%, slot_violations=%',
      v_bad_rubric, v_orphan_sample, v_slot_violations;
  END IF;
END $$;
SQL

echo "Sync complete! Backup preserved at: ${backup_file}"
