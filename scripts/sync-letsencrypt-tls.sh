#!/usr/bin/env bash
# ==============================================================================
# Oral Exam System — Idempotent Certbot Deploy-Hook Sync for Non-Root Nginx (UID 101)
# - Copies dereferenced fullchain.pem & privkey.pem from /etc/letsencrypt/live/<domain>/
#   into /opt/oralexam/tls/live/<domain>/ so nginxinc/nginx-unprivileged (UID 101) can read them
# - Applies strict ownership (101:101) and permissions (600 on privkey.pem)
# - Reloads oralexam-frontend container if currently running
# ==============================================================================
set -euo pipefail

LETSENCRYPT_DIR="${LETSENCRYPT_DIR:-/etc/letsencrypt}"
TLS_HOST_DIR="${TLS_HOST_DIR:-/opt/oralexam/tls}"
FRONTEND_CONTAINER="${FRONTEND_CONTAINER:-oralexam-frontend}"
NGINX_UID="${NGINX_UID:-101}"
NGINX_GID="${NGINX_GID:-101}"

if [[ -n "${1:-}" ]]; then
  TARGET_DOMAINS="${1}"
elif [[ -n "${RENEWED_DOMAINS:-}" ]]; then
  TARGET_DOMAINS="${RENEWED_DOMAINS}"
else
  TARGET_DOMAINS="${ORALEXAM_DOMAIN:-oralexam.io.vn}"
fi

[[ "${NGINX_UID}" =~ ^[0-9]+$ ]] || { echo "ERROR: NGINX_UID must be numeric" >&2; exit 2; }
[[ "${NGINX_GID}" =~ ^[0-9]+$ ]] || { echo "ERROR: NGINX_GID must be numeric" >&2; exit 2; }
[[ "${FRONTEND_CONTAINER}" =~ ^[a-zA-Z0-9_.-]+$ ]] || { echo "ERROR: Invalid FRONTEND_CONTAINER name" >&2; exit 2; }
[[ -n "${LETSENCRYPT_DIR}" && "${LETSENCRYPT_DIR}" != "/" ]] || { echo "ERROR: Invalid LETSENCRYPT_DIR" >&2; exit 2; }
[[ -n "${TLS_HOST_DIR}" && "${TLS_HOST_DIR}" != "/" ]] || { echo "ERROR: Invalid TLS_HOST_DIR" >&2; exit 2; }

install -d -m 755 "${TLS_HOST_DIR}" "${TLS_HOST_DIR}/live"

synced=0
for domain in ${TARGET_DOMAINS}; do
  [[ "${domain}" =~ ^[a-zA-Z0-9.-]+$ && "${domain}" != *".."* ]] || { echo "ERROR: Invalid domain '${domain}'" >&2; exit 2; }
  src_dir="${LETSENCRYPT_DIR}/live/${domain}"
  if [[ ! -f "${src_dir}/fullchain.pem" || ! -f "${src_dir}/privkey.pem" ]]; then
    echo "ERROR: Missing fullchain.pem or privkey.pem in ${src_dir}" >&2
    exit 1
  fi

  dest_dir="${TLS_HOST_DIR}/live/${domain}"
  install -d -m 755 "${dest_dir}"

  tmp_fullchain="$(mktemp "${dest_dir}/.fullchain.XXXXXX")"
  tmp_privkey="$(mktemp "${dest_dir}/.privkey.XXXXXX")"
  trap 'rm -f "${tmp_fullchain:-}" "${tmp_privkey:-}"' EXIT

  cp -L "${src_dir}/fullchain.pem" "${tmp_fullchain}"
  cp -L "${src_dir}/privkey.pem" "${tmp_privkey}"
  chmod 644 "${tmp_fullchain}"
  chmod 600 "${tmp_privkey}"
  chown "${NGINX_UID}:${NGINX_GID}" "${tmp_fullchain}" "${tmp_privkey}"

  mv -f "${tmp_fullchain}" "${dest_dir}/fullchain.pem"
  mv -f "${tmp_privkey}" "${dest_dir}/privkey.pem"
  trap - EXIT

  synced=$((synced + 1))
done

if [[ "${synced}" -eq 0 ]]; then
  echo "ERROR: No domains synced." >&2
  exit 1
fi

chown -R "${NGINX_UID}:${NGINX_GID}" "${TLS_HOST_DIR}"
find "${TLS_HOST_DIR}/live" -type f -name 'privkey.pem' -exec chmod 600 {} +
find "${TLS_HOST_DIR}/live" -type f -name 'fullchain.pem' -exec chmod 644 {} +

if command -v docker >/dev/null 2>&1; then
  if docker ps --format '{{.Names}}' | grep -qx "${FRONTEND_CONTAINER}"; then
    docker exec "${FRONTEND_CONTAINER}" nginx -t
    docker exec "${FRONTEND_CONTAINER}" nginx -s reload
  fi
fi

echo "Synced TLS certificates for (${TARGET_DOMAINS}) into ${TLS_HOST_DIR} (UID:GID ${NGINX_UID}:${NGINX_GID})."
