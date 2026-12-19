#!/usr/bin/env bash
# shellcheck disable=SC2034 # CLIENT_PRIVATE_JWKS is read by render() through indirect expansion
# One-time (and re-runnable) server preparation for the CarPal business web portal on Ubuntu 24.04 LTS.
#
#   sudo bash /home/root/staging/frontend/business-web/deploy/portal-setup.sh
#
# Does: system packages (nginx, certbot, rsync), Node.js + pnpm, the service user carpal-portal, the folders, the
# cp-web-portal key pair (/carpal/config/oauth-portal-client-keys.json, when the backend's server-setup.sh has not made
# it), /carpal/config/portal.env with its private half, the backend settings the portal needs (UPDATE_BACKEND_ENV=1:
# the public half in CARPAL_OAUTH_CLIENT_JWKS and the origin in CARPAL_MEDIA_CORS_ORIGINS, then a backend restart), the
# systemd unit carpal-portal, the nginx site for web.<DOMAIN>, optionally the TLS certificate, and (FIRST_DEPLOY=1) the
# first release through portal-update.sh.
# Safe to re-run: the key file, portal.env and an nginx site with TLS blocks are never overwritten; backend.env is only
# changed when a value is missing or the portal's public key differs from the key file.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root

# ----------------------------------------------------------------------------- config
mkdir -p "$CONFIG_DIR"
if [[ ! -f "$SHARED_CONF" ]]; then
  {
    echo "# Server overrides of the CarPal deploy kits' defaults (created $(date +%F) by portal-setup.sh)."
    echo "DOMAIN=example.com"
    echo "LETSENCRYPT_EMAIL=admin@example.com"
    echo "STAGING_DIR=$STAGING_DIR"
  } >"$SHARED_CONF"
  chmod 640 "$SHARED_CONF"
  echo "Created $SHARED_CONF. Set DOMAIN and LETSENCRYPT_EMAIL (portal-only values go to $PORTAL_CONF), then run this script again."
  echo "Deploy the backend first (backend/deploy/deploy.md): the portal needs its running API and auth hosts."
  exit 0
fi
[[ "$DOMAIN" != "example.com" ]] || die "set DOMAIN in $SHARED_CONF first"
start_log
cd /

. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || warn "written for Ubuntu 24.04; found ${PRETTY_NAME:-unknown}"
[[ -f "$STAGING_DIR/frontend/business-web/package.json" ]] || warn "no repository in $STAGING_DIR yet (upload it before portal-update.sh)"

# --------------------------------------------------------------------------- packages
step "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q ca-certificates curl openssl rsync tar xz-utils python3 nginx certbot python3-certbot-nginx
ok "packages installed"

# ---------------------------------------------------------------------------- Node.js
step "Node.js and pnpm"
install_node

# ------------------------------------------------------------------- user and folders
step "Service user $PORTAL_SERVICE_USER and folders"
getent group "$PORTAL_SERVICE_GROUP" >/dev/null || groupadd --system "$PORTAL_SERVICE_GROUP"
id -u "$PORTAL_SERVICE_USER" >/dev/null 2>&1 ||
  useradd --system --gid "$PORTAL_SERVICE_GROUP" --home-dir "$PORTAL_ROOT" --no-create-home --shell /usr/sbin/nologin "$PORTAL_SERVICE_USER"
install -d -m 755 -o root -g root "$CARPAL_ROOT"
install -d -m 750 -o root -g "$PORTAL_SERVICE_GROUP" "$PORTAL_ROOT"
[[ -d "$PORTAL_SRC_DIR" ]] || install -d -m 750 -o root -g "$PORTAL_SERVICE_GROUP" "$PORTAL_SRC_DIR"
install -d -m 700 -o root -g root "$BACKUP_DIR" "$STAGING_DIR"
install -d -m 750 -o root -g root "$LOG_DIR"
# CONFIG_DIR may belong to the backend (root:carpal 750): systemd reads portal.env as root, so it stays as it is.
chmod o-rwx "$CONFIG_DIR"
ok "layout under $PORTAL_ROOT (user $PORTAL_SERVICE_USER, separate from the PWA's and the console's)"

# ------------------------------------------------------------------------ client key
step "cp-web-portal key pair $PORTAL_CLIENT_KEYS"
# The backend kit's generator: the uploaded one (it knows --portal), else the installed one.
GEN_KEYS=""
for f in "$STAGING_DIR/backend/deploy/gen-client-keys.mjs" "$BACKEND_DEPLOY_DIR/gen-client-keys.mjs"; do
  if [[ -f "$f" ]] && grep -q -- '--portal' "$f"; then GEN_KEYS="$f"; break; fi
done
if [[ ! -f "$PORTAL_CLIENT_KEYS" ]]; then
  [[ -n "$GEN_KEYS" ]] || die "no gen-client-keys.mjs with --portal: upload backend/deploy with the repository"
  (umask 077 && "$NODE_BIN/node" "$GEN_KEYS" --portal >"$PORTAL_CLIENT_KEYS.new") || { rm -f "$PORTAL_CLIENT_KEYS.new"; die "gen-client-keys.mjs --portal failed"; }
  grep -q '"cp-web-portal"' "$PORTAL_CLIENT_KEYS.new" && grep -q '"d":' "$PORTAL_CLIENT_KEYS.new" ||
    { rm -f "$PORTAL_CLIENT_KEYS.new"; die "gen-client-keys.mjs --portal wrote no cp-web-portal private key"; }
  mv -f "$PORTAL_CLIENT_KEYS.new" "$PORTAL_CLIENT_KEYS"
  ok "generated $PORTAL_CLIENT_KEYS"
else
  ok "$PORTAL_CLIENT_KEYS exists: kept (a new pair would need the backend's public key changed too)"
fi
chown root:root "$PORTAL_CLIENT_KEYS" && chmod 600 "$PORTAL_CLIENT_KEYS"
CLIENT_PRIVATE_JWKS="$(tr -d '\n' <"$PORTAL_CLIENT_KEYS")"
[[ "$CLIENT_PRIVATE_JWKS" == *'"cp-web-portal"'* && "$CLIENT_PRIVATE_JWKS" == *'"d":'* && "$CLIENT_PRIVATE_JWKS" != *"'"* ]] ||
  die "$PORTAL_CLIENT_KEYS does not hold the private key of cp-web-portal"
for other in oauth-client-keys.json oauth-admin-client-keys.json; do
  if [[ -f "$CONFIG_DIR/$other" ]] && grep -q '"cp-web-portal"' "$CONFIG_DIR/$other"; then
    warn "$CONFIG_DIR/$other holds a cp-web-portal key: the portal's key belongs in $PORTAL_CLIENT_KEYS only"
  fi
done

# ------------------------------------------------------------------------ portal.env
step "Service environment $PORTAL_ENV_FILE"
if [[ ! -f "$PORTAL_ENV_FILE" ]]; then
  (umask 027 && render "$DEPLOY_DIR/templates/portal.env.template" "$PORTAL_ENV_FILE" CLIENT_PRIVATE_JWKS)
  ok "generated portal.env (review it: deploy.md step 4)"
else
  [[ "$(env_value CARPAL_WEB_ORIGIN)" == "https://$PORTAL_HOST" ]] ||
    warn "portal.env CARPAL_WEB_ORIGIN is $(env_value CARPAL_WEB_ORIGIN), but this deployment serves https://$PORTAL_HOST"
  [[ "$(env_value CARPAL_WEB_CLIENT_PRIVATE_JWKS)" == "$CLIENT_PRIVATE_JWKS" ]] ||
    warn "portal.env CARPAL_WEB_CLIENT_PRIVATE_JWKS differs from $PORTAL_CLIENT_KEYS (sign-in answers invalid_client unless the backend has its public half)"
  ok "portal.env exists: left unchanged"
fi
chown root:"$PORTAL_SERVICE_GROUP" "$PORTAL_ENV_FILE"
chmod 640 "$PORTAL_ENV_FILE"
for other in pwa.env admin.env; do
  if [[ -f "$CONFIG_DIR/$other" ]] && grep -q 'cp-web-portal' "$CONFIG_DIR/$other"; then
    warn "$CONFIG_DIR/$other mentions cp-web-portal: remove the portal's key from that environment"
  fi
done

# ------------------------------------------------------------- backend settings
step "Backend settings the portal depends on"
if [[ -f "$BACKEND_ENV" ]]; then
  origin="https://$PORTAL_HOST"
  PORTAL_PUBLIC_JWKS="$("$NODE_BIN/node" -e '
    const k = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"))["cp-web-portal"];
    const { d, ...pub } = k; process.stdout.write(JSON.stringify({ keys: [pub] }));' "$PORTAL_CLIENT_KEYS")"
  # Reads backend.env, reports what is missing and (with --write) adds it. Prints names and states, never values.
  backend_env_tool() {
    BACKEND_ENV="$BACKEND_ENV" ORIGIN="$origin" PORTAL_PUBLIC_JWKS="$PORTAL_PUBLIC_JWKS" python3 - "$@" <<'PY'
import json, os, re, sys
path, origin = os.environ["BACKEND_ENV"], os.environ["ORIGIN"]
portal_key = json.loads(os.environ["PORTAL_PUBLIC_JWKS"])
write = "--write" in sys.argv[1:]
text = open(path, encoding="utf-8").read()

def get(name):
    m = None
    for m in re.finditer(r"^" + name + r"=(.*)$", text, re.M):
        pass
    if not m:
        return None
    v = m.group(1).strip()
    return v[1:-1] if len(v) >= 2 and v[0] == v[-1] and v[0] in "'\"" else v

def put(name, value):
    global text
    line = name + "='" + value + "'"
    if re.search(r"^" + name + r"=", text, re.M):
        text = re.sub(r"^" + name + r"=.*$", lambda _: line, text, flags=re.M)
    else:
        text = text.rstrip("\n") + "\n" + line + "\n"

changes, problems = [], []
jwks = json.loads(get("CARPAL_OAUTH_CLIENT_JWKS") or "{}")
if jwks.get("cp-web-portal") != portal_key:
    changes.append("CARPAL_OAUTH_CLIENT_JWKS: cp-web-portal public key " + ("replaced" if "cp-web-portal" in jwks else "added"))
    jwks["cp-web-portal"] = portal_key
    put("CARPAL_OAUTH_CLIENT_JWKS", json.dumps(jwks, separators=(",", ":")))
cors = json.loads(get("CARPAL_MEDIA_CORS_ORIGINS") or "[]")
if origin not in cors:
    changes.append("CARPAL_MEDIA_CORS_ORIGINS: " + origin + " added (uploads from the portal)")
    put("CARPAL_MEDIA_CORS_ORIGINS", json.dumps(cors + [origin], separators=(",", ":")))
redirects = json.loads(get("CARPAL_OAUTH_REDIRECT_URIS") or "{}")
if origin + "/bff/oauth/callback" not in redirects.get("cp-web-portal", []):
    problems.append("CARPAL_OAUTH_REDIRECT_URIS: cp-web-portal needs \"" + origin + "/bff/oauth/callback\" (sign-in fails without it)")
if origin not in json.loads(get("CARPAL_WEBAUTHN_ORIGINS") or "[]"):
    problems.append("CARPAL_WEBAUTHN_ORIGINS needs \"" + origin + "\" (passkeys)")
auth_origins = get("CARPAL_AUTH_WEB_ORIGINS")
if auth_origins and origin not in json.loads(auth_origins):
    problems.append("CARPAL_AUTH_WEB_ORIGINS is set but lacks \"" + origin + "\" (the sign-in steps are refused)")
if get("CARPAL_SIGNIN_URL"):
    problems.append("CARPAL_SIGNIN_URL is set: leave it unset (the portal's /id proxy serves <issuer>/signin)")
if write and changes:
    with open(path, "w", encoding="utf-8") as f:  # same inode: owner and mode stay
        f.write(text)
for c in changes:
    print(("changed " if write else "missing ") + c)
for p in problems:
    print("problem " + p)
PY
  }
  report="$(backend_env_tool)"
  while IFS= read -r l; do if [[ "$l" == problem* ]]; then warn "backend.env ${l#problem }"; fi; done <<<"$report"
  if ! grep -q '^missing ' <<<"$report"; then
    ok "backend.env has the portal's key and media origin"
  elif [[ "$UPDATE_BACKEND_ENV" == "1" ]]; then
    copy="$BACKUP_DIR/backend.env-$(date +%Y%m%d-%H%M%S)"
    install -m 600 -o root -g root "$BACKEND_ENV" "$copy"
    changed="$(backend_env_tool --write)"
    while IFS= read -r l; do if [[ "$l" == changed* ]]; then ok "backend.env ${l#changed }"; fi; done <<<"$changed"
    ok "previous backend.env kept in $copy"
    step "Restarting $BACKEND_SERVICE_NAME (it reads backend.env at start)"
    systemctl reset-failed "$BACKEND_SERVICE_NAME" 2>/dev/null || true
    systemctl restart "$BACKEND_SERVICE_NAME" || true   # the health loop decides
    for _ in $(seq 1 60); do curl -fsS --max-time 5 -o /dev/null "$BACKEND_HEALTH_URL" && break; sleep 2; done
    if ! curl -fsS --max-time 5 -o /dev/null "$BACKEND_HEALTH_URL"; then
      warn "the backend does not answer at $BACKEND_HEALTH_URL after the restart: restoring the previous backend.env"
      cat "$copy" >"$BACKEND_ENV"   # same file: owner and mode stay
      systemctl reset-failed "$BACKEND_SERVICE_NAME" 2>/dev/null || true
      systemctl restart "$BACKEND_SERVICE_NAME" || true
      for _ in $(seq 1 60); do curl -fsS --max-time 5 -o /dev/null "$BACKEND_HEALTH_URL" && break; sleep 2; done
      if curl -fsS --max-time 5 -o /dev/null "$BACKEND_HEALTH_URL"; then
        die "the backend refused the edited backend.env (journalctl -u $BACKEND_SERVICE_NAME); the previous file is back, the backend answers again, copy in $copy"
      fi
      die "the backend does not answer with the edited nor the previous backend.env (was it down before setup? journalctl -u $BACKEND_SERVICE_NAME); the previous file is back in place, copy in $copy"
    fi
    ok "backend answers again"
  else
    while IFS= read -r l; do
      if [[ "$l" == missing* ]]; then warn "backend.env ${l#missing } needed (UPDATE_BACKEND_ENV=0: edit it by hand, restart the backend)"; fi
    done <<<"$report"
  fi
  bget() { sed -n "s/^$1=//p" "$BACKEND_ENV" | tail -n 1 | sed "s/^'//; s/'\$//"; }
  [[ "$(bget CARPAL_API_AUDIENCE)" == "$(env_value CARPAL_API_AUDIENCE)" ]] ||
    warn "CARPAL_API_AUDIENCE differs: backend.env $(bget CARPAL_API_AUDIENCE), portal.env $(env_value CARPAL_API_AUDIENCE)"
  [[ "$(bget CARPAL_STRICT_AUTH)" == "$(env_value CARPAL_STRICT_AUTH)" ]] ||
    warn "CARPAL_STRICT_AUTH differs: backend.env $(bget CARPAL_STRICT_AUTH), portal.env $(env_value CARPAL_STRICT_AUTH)"
  [[ "$(bget CARPAL_WEBAUTHN_RP_ID)" == "$DOMAIN" ]] || warn "backend.env CARPAL_WEBAUTHN_RP_ID should be $DOMAIN (passkeys are bound to it)"
else
  warn "no $BACKEND_ENV here: give the backend the cp-web-portal public key (CARPAL_OAUTH_CLIENT_JWKS), redirect URI, WebAuthn and media origins for https://$PORTAL_HOST by hand (deploy.md 'Backend settings')"
fi
if curl -fsS --max-time 5 -o /dev/null "$BACKEND_HEALTH_URL"; then
  ok "backend answers at $BACKEND_HEALTH_URL"
else
  warn "backend does not answer at $BACKEND_HEALTH_URL (deploy and start it before portal-update.sh)"
fi

# -------------------------------------------------------------------------- systemd
step "systemd unit $PORTAL_SERVICE_NAME"
render "$DEPLOY_DIR/templates/carpal-portal.service" "$(unit_file)"
chmod 644 "$(unit_file)"
systemctl daemon-reload
systemctl enable "$PORTAL_SERVICE_NAME" >/dev/null
ok "installed and enabled (started by portal-update.sh after the build)"

# ---------------------------------------------------------------------------- nginx
step "nginx for $PORTAL_HOST"
nginx -t || die "nginx -t fails before setup touches the portal's site: fix the file it names (if that is the portal's own site or snippet from an earlier run, rm /etc/nginx/sites-enabled/carpal-portal and run setup again)"
had_link=0; [[ -L /etc/nginx/sites-enabled/carpal-portal ]] && had_link=1
install -m 644 "$DEPLOY_DIR/templates/nginx-carpal-portal-proxy.conf" /etc/nginx/snippets/carpal-portal-proxy.conf
site=/etc/nginx/sites-available/carpal-portal
other="$(grep -lE "server_name[^;]*[[:space:]]$PORTAL_HOST[[:space:];]" /etc/nginx/sites-enabled/* 2>/dev/null | grep -v '/carpal-portal$' || true)"
if [[ -n "$other" ]]; then
  die "$PORTAL_HOST is already served by $other: remove that server block first (the portal's limits live in $site)"
elif [[ -f "$site" ]] && grep -q "ssl_certificate" "$site"; then
  warn "$site already has certbot TLS blocks: left unchanged (re-render by hand if the template changed)"
  ln -sfn "$site" /etc/nginx/sites-enabled/carpal-portal
else
  render "$DEPLOY_DIR/templates/nginx-carpal-portal.conf" "$site"
  chmod 644 "$site"
  ln -sfn "$site" /etc/nginx/sites-enabled/carpal-portal
  ok "installed $site"
fi
if ! nginx -t; then
  if [[ "$had_link" == "0" ]]; then
    rm -f /etc/nginx/sites-enabled/carpal-portal
    die "nginx -t failed with the new portal site: it is disabled again, the other sites keep running (fix $site, then run setup again)"
  fi
  die "nginx -t failed with the portal's site or snippet; the site stays enabled and nginx keeps its running config: fix $site or /etc/nginx/snippets/carpal-portal-proxy.conf before any reload"
fi
systemctl enable --now nginx >/dev/null
systemctl reload nginx
ok "nginx configured"

# ----------------------------------------------------------------------------- TLS
step "TLS for $PORTAL_HOST"
if grep -qs "ssl_certificate" "$site" && certbot certificates 2>/dev/null | grep -qE "Domains:.*[[:space:]]$PORTAL_HOST([[:space:]]|$)"; then
  ok "a certificate for $PORTAL_HOST exists (certbot renews it automatically)"
elif [[ "$RUN_CERTBOT" == "1" ]]; then
  certbot --nginx --non-interactive --agree-tos --redirect --email "$LETSENCRYPT_EMAIL" -d "$PORTAL_HOST"
  ok "certificate issued; http redirects to https"
else
  warn "no certificate for $PORTAL_HOST yet. When DNS points here: certbot --nginx -d $PORTAL_HOST --email $LETSENCRYPT_EMAIL --agree-tos --redirect"
fi

# ------------------------------------------------------------------------- checks
mem_mb=$(($(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024))
swap_mb=$(($(awk '/SwapTotal/ {print $2}' /proc/meminfo) / 1024))
((mem_mb + swap_mb >= 4000)) || warn "RAM + swap is ${mem_mb}+${swap_mb} MB: next build needs about 4 GB (add swap, deploy.md 'Troubleshooting')"

finish
if [[ "$FIRST_DEPLOY" == "1" && -f "$STAGING_DIR/frontend/business-web/package.json" ]]; then
  echo
  echo "First release: running portal-update.sh"
  exec bash "$DEPLOY_DIR/portal-update.sh"
fi
cat <<EOF

Next (deploy.md "First deployment"):
  1. Review $PORTAL_ENV_FILE.
  2. Upload the repository with WinSCP to $STAGING_DIR (without node_modules, .next, .data, .tools).
  3. sudo bash $STAGING_DIR/frontend/business-web/deploy/portal-update.sh
EOF
