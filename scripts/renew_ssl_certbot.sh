#!/usr/bin/env bash
# ==============================================================================
# Oral Exam System — Let's Encrypt SSL Renewal & Non-Root Nginx Reload (AZ-N02)
# - Ensures /etc/letsencrypt/{live,archive} is readable by container GID 101 (nginx)
# - Atomically syncs certificates to DEMO_TLS_DIR (/opt/oralexam/tls) when active
# - Runs certbot renew via webroot (/var/www/certbot)
# - Reloads oralexam-frontend and verifies strict HTTPS /healthz (no -k)
# ==============================================================================
set -euo pipefail

DOMAIN="${ORALEXAM_DOMAIN:-oralexam.io.vn}"
CERTBOT_WEBROOT="${CERTBOT_WEBROOT:-/var/www/certbot}"
FRONTEND_CONTAINER="${FRONTEND_CONTAINER:-oralexam-frontend}"
LETSENCRYPT_DIR="${LETSENCRYPT_DIR:-/etc/letsencrypt}"
DEMO_TLS_DIR="${DEMO_TLS_DIR:-/opt/oralexam/tls}"
NGINX_GID="${NGINX_GID:-101}"
CERTBOT_USE_DOCKER="${CERTBOT_USE_DOCKER:-false}"
FORCE_SYNC_DEMO_TLS="${FORCE_SYNC_DEMO_TLS:-false}"
SYNC_ONLY=false

if [[ "${1:-}" == "--sync-permissions-only" ]]; then
  SYNC_ONLY=true
fi

# Strict validation to prevent unsafe paths or shell argument tampering
[[ "${NGINX_GID}" =~ ^[0-9]+$ ]] || { echo "ERROR: NGINX_GID must be numeric" >&2; exit 2; }
[[ "${FRONTEND_CONTAINER}" =~ ^[a-zA-Z0-9_.-]+$ ]] || { echo "ERROR: Invalid FRONTEND_CONTAINER name" >&2; exit 2; }
[[ -n "${DOMAIN}" && "${DOMAIN}" =~ ^[a-zA-Z0-9.-]+$ ]] || { echo "ERROR: Invalid DOMAIN" >&2; exit 2; }
[[ -n "${LETSENCRYPT_DIR}" && "${LETSENCRYPT_DIR}" != "/" ]] || { echo "ERROR: Invalid LETSENCRYPT_DIR" >&2; exit 2; }
[[ -n "${DEMO_TLS_DIR}" && "${DEMO_TLS_DIR}" != "/" ]] || { echo "ERROR: Invalid DEMO_TLS_DIR" >&2; exit 2; }

command -v curl >/dev/null 2>&1 || { echo "curl is required" >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "docker is required" >&2; exit 1; }

sync_demo_tls_atomically() {
  if [[ ! -d "${DEMO_TLS_DIR}" && "${FORCE_SYNC_DEMO_TLS}" != "true" ]]; then
    return 0
  fi

  install -d -m 750 -g "${NGINX_GID}" "${DEMO_TLS_DIR}" || return 1

  local stage=""
  stage="$(mktemp -d "${DEMO_TLS_DIR}/.sync-stage.XXXXXX")" || return 1
  if [[ -z "${stage}" || ! -d "${stage}" ]]; then
    echo "ERROR: Failed to create TLS staging directory under ${DEMO_TLS_DIR}" >&2
    return 1
  fi
  chmod 700 "${stage}" || { rm -rf "${stage}"; return 1; }

  if ! cp -a "${LETSENCRYPT_DIR}/live" "${LETSENCRYPT_DIR}/archive" "${stage}/"; then
    rm -rf "${stage}"
    echo "ERROR: Failed to stage Let's Encrypt certificates into ${stage}" >&2
    return 1
  fi

  chgrp -R "${NGINX_GID}" "${stage}/live" "${stage}/archive" || { rm -rf "${stage}"; return 1; }
  chmod -R u=rwX,g=rX,o= "${stage}/live" "${stage}/archive" || { rm -rf "${stage}"; return 1; }

  rm -rf "${DEMO_TLS_DIR}/.prev-live" "${DEMO_TLS_DIR}/.prev-archive" || { rm -rf "${stage}"; return 1; }

  # Swap archive first so relative symlinks inside live/ always resolve cleanly
  if [[ -d "${DEMO_TLS_DIR}/archive" ]]; then
    mv "${DEMO_TLS_DIR}/archive" "${DEMO_TLS_DIR}/.prev-archive" || { rm -rf "${stage}"; return 1; }
  fi
  if ! mv "${stage}/archive" "${DEMO_TLS_DIR}/archive"; then
    [[ -d "${DEMO_TLS_DIR}/.prev-archive" ]] && mv "${DEMO_TLS_DIR}/.prev-archive" "${DEMO_TLS_DIR}/archive" || true
    rm -rf "${stage}"
    echo "ERROR: Failed to promote staged archive directory" >&2
    return 1
  fi

  if [[ -d "${DEMO_TLS_DIR}/live" ]]; then
    mv "${DEMO_TLS_DIR}/live" "${DEMO_TLS_DIR}/.prev-live" || { rm -rf "${stage}"; return 1; }
  fi
  if ! mv "${stage}/live" "${DEMO_TLS_DIR}/live"; then
    [[ -d "${DEMO_TLS_DIR}/.prev-live" ]] && mv "${DEMO_TLS_DIR}/.prev-live" "${DEMO_TLS_DIR}/live" || true
    rm -rf "${stage}"
    echo "ERROR: Failed to promote staged live directory" >&2
    return 1
  fi

  rm -rf "${DEMO_TLS_DIR}/.prev-live" "${DEMO_TLS_DIR}/.prev-archive" "${stage}" || return 1
  chgrp "${NGINX_GID}" "${DEMO_TLS_DIR}" || return 1
  chmod 750 "${DEMO_TLS_DIR}" || return 1
}

sync_cert_permissions_and_reload() {
  if [[ -d "${LETSENCRYPT_DIR}/live" && -d "${LETSENCRYPT_DIR}/archive" ]]; then
    chgrp -R "${NGINX_GID}" "${LETSENCRYPT_DIR}/live" "${LETSENCRYPT_DIR}/archive"
    chmod -R u+rwX,g+rX,o-rwx "${LETSENCRYPT_DIR}/live" "${LETSENCRYPT_DIR}/archive"
    sync_demo_tls_atomically
  fi
  if docker ps --format '{{.Names}}' | grep -qx "${FRONTEND_CONTAINER}"; then
    docker exec "${FRONTEND_CONTAINER}" nginx -t
    docker exec "${FRONTEND_CONTAINER}" nginx -s reload
  fi
}

if [[ "$SYNC_ONLY" == "true" ]]; then
  sync_cert_permissions_and_reload
else
  mkdir -p "${CERTBOT_WEBROOT}"

  if [[ "${CERTBOT_USE_DOCKER}" == "true" ]]; then
    docker run --rm \
      -v "${LETSENCRYPT_DIR}:/etc/letsencrypt" \
      -v "${CERTBOT_WEBROOT}:/var/www/certbot" \
      certbot/certbot renew --webroot -w /var/www/certbot --non-interactive
  else
    command -v certbot >/dev/null 2>&1 || { echo "certbot binary not found (or set CERTBOT_USE_DOCKER=true)" >&2; exit 1; }
    certbot renew --webroot -w "${CERTBOT_WEBROOT}" --non-interactive
  fi

  sync_cert_permissions_and_reload
fi

if ! curl -fsS --max-time 10 --resolve "${DOMAIN}:443:127.0.0.1" "https://${DOMAIN}/healthz" >/dev/null; then
  echo "HTTPS healthz check failed for https://${DOMAIN}/healthz after SSL renewal/reload" >&2
  exit 1
fi

echo "SSL certificate renewal & HTTPS /healthz verification succeeded for ${DOMAIN}."
