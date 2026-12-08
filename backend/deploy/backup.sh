#!/usr/bin/env bash
# Nightly backup: 0-predeploy.sh --no-stop (databases, roles, config, runtime data, uploads, code) into
# /carpal/backups/<timestamp>/, then, when configured, an encrypted copy of that folder off the server.
#
#   sudo bash backup.sh --install   install the carpal-backup timer (nightly at BACKUP_TIME); safe to re-run
#   sudo bash backup.sh             run one backup now (what the timer runs)
#   sudo bash backup.sh --status    the timer, the last run and the newest backups
#
# Off-server copy (both settings in /carpal/config/deploy.conf; without them the backup stays on this disk only):
#   BACKUP_AGE_RECIPIENT  the public key (age1...) of an age key pair whose private key never comes to this server
#   BACKUP_REMOTE         an rsync-over-ssh target such as backup@host:/srv/carpal-backups/ ; the ssh key is
#                         BACKUP_SSH_KEY (default /carpal/config/backup_ed25519, 600) and the host must be in
#                         /root/.ssh/known_hosts. Retention on the target is the target's job.
# The copy is one file <timestamp>.tar.age (tar of the backup folder, encrypted with age). Restore:
#   age -d -i key.txt 20261208-031500.tar.age | tar -x     then follow deploy.md "Backups, restore and rollback".
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root

BACKUP_TIME="${BACKUP_TIME:-03:15}"
BACKUP_AGE_RECIPIENT="${BACKUP_AGE_RECIPIENT:-}"
BACKUP_REMOTE="${BACKUP_REMOTE:-}"
BACKUP_SSH_KEY="${BACKUP_SSH_KEY:-$CONFIG_DIR/backup_ed25519}"
# The timer runs the copy of this script in the deployed code tree, which 1-sync.sh keeps current.
DEPLOYED_SCRIPT="$BACKEND_DIR/deploy/backup.sh"

case "${1:-}" in
--install)
  start_log
  step "Installing the nightly backup timer (daily at $BACKUP_TIME, server time $(date +%Z))"
  [[ -f "$DEPLOYED_SCRIPT" ]] || die "$DEPLOYED_SCRIPT not found: deploy the code first (update.sh)"
  cat >/etc/systemd/system/carpal-backup.service <<EOF
[Unit]
Description=CarPal nightly backup (databases, config, data, uploads)
After=$(pg_unit).service

[Service]
Type=oneshot
Nice=10
IOSchedulingClass=idle
ExecStart=/bin/bash $DEPLOYED_SCRIPT
EOF
  cat >/etc/systemd/system/carpal-backup.timer <<EOF
[Unit]
Description=CarPal nightly backup

[Timer]
OnCalendar=*-*-* $BACKUP_TIME:00
RandomizedDelaySec=10m
Persistent=true

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload
  systemctl enable --now carpal-backup.timer >/dev/null
  ok "next run: $(systemctl show carpal-backup.timer -p NextElapseUSecRealtime --value)"
  if [[ -n "$BACKUP_AGE_RECIPIENT" && -n "$BACKUP_REMOTE" ]]; then
    command -v age >/dev/null || { apt-get install -y -qq age >/dev/null && ok "installed age"; }
    ok "off-server copy to $BACKUP_REMOTE (encrypted with age)"
  else
    warn "BACKUP_AGE_RECIPIENT and BACKUP_REMOTE are not set: backups stay on this server only (same disk)"
  fi
  finish
  exit 0
  ;;
--status)
  systemctl list-timers carpal-backup.timer --no-pager || true
  systemctl status carpal-backup.service --no-pager -n 15 || true
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' -printf '%f\n' 2>/dev/null | sort | tail -n 5
  exit 0
  ;;
"") ;;
*) die "unknown option $1 (use --install, --status or no option)" ;;
esac

# One backup at a time (a manual run and the timer, or two manual runs).
exec 9>/run/carpal-backup.lock
flock -n 9 || die "another backup is running"

bash "$DEPLOY_DIR/0-predeploy.sh" --no-stop

start_log
NEWEST="$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '20*' | sort | tail -n 1)"
[[ -n "$NEWEST" && -f "$NEWEST/MANIFEST" ]] || die "no complete backup folder in $BACKUP_DIR"

if [[ -z "$BACKUP_AGE_RECIPIENT" || -z "$BACKUP_REMOTE" ]]; then
  warn "no off-server copy configured (BACKUP_AGE_RECIPIENT, BACKUP_REMOTE): $(basename "$NEWEST") is on this disk only"
  finish
  exit 0
fi

step "Encrypted off-server copy of $(basename "$NEWEST") -> $BACKUP_REMOTE"
command -v age >/dev/null || die "age is not installed (run backup.sh --install)"
[[ -f "$BACKUP_SSH_KEY" ]] || die "ssh key $BACKUP_SSH_KEY not found"
OUT="$BACKUP_DIR/$(basename "$NEWEST").tar.age"
trap 'rm -f "$OUT"' EXIT
tar -C "$BACKUP_DIR" -cf - "$(basename "$NEWEST")" | age -r "$BACKUP_AGE_RECIPIENT" -o "$OUT"
chmod 600 "$OUT"
for i in 1 2 3; do
  if rsync -a --partial -e "ssh -i $BACKUP_SSH_KEY -o BatchMode=yes -o ConnectTimeout=30" "$OUT" "$BACKUP_REMOTE"; then
    ok "copied $(du -h "$OUT" | cut -f1) to $BACKUP_REMOTE"
    break
  fi
  ((i == 3)) && die "off-server copy failed 3 times; the local backup $(basename "$NEWEST") is complete"
  warn "copy attempt $i failed; retrying in 60 s"
  sleep 60
done
finish
