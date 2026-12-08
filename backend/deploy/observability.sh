#!/usr/bin/env bash
# Observability for the test editions (BE-Integration-plan T1.12). Run once after server-setup.sh, and again after
# changing it; every step is idempotent:
#   sudo bash /home/root/staging/backend/deploy/observability.sh
#
# 1. sysstat: CPU, memory, swap, disk and network every 15 s, kept 31 days (sar -f /var/log/sysstat/sa<DD>).
# 2. Process metrics: every 15 s, resident memory and CPU time of each carpal-* service and the database connection
#    count, to /carpal/logs/metrics/proc-YYYYMMDD.csv (kept 35 days). The backend logs its own heap and event-loop
#    lag ('runtime' lines, CARPAL_RUNTIME_METRICS_INTERVAL_S in backend.env).
# 3. PostgreSQL: pg_stat_statements, statements slower than 500 ms in the server log. RESTARTS PostgreSQL once (and
#    then the backend) when the preload setting is new.
# 4. Logs: journald kept 30 days (at most 2 GB), nginx logs rotated daily and kept 30 days.
# 5. Alert: every 5 minutes, 5xx answers and error lines of the last 5 minutes from the journal; over the threshold a
#    warning goes to the journal (tag carpal-alert) and /carpal/logs/alerts.log. Mail to the owner comes from the
#    outside uptime check (deploy.md "Observability") until real SMTP is set.
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
require_root
start_log

ALERT_5XX="${ALERT_5XX:-5}"       # 5xx answers in 5 minutes
ALERT_ERRORS="${ALERT_ERRORS:-10}" # "level":"error" lines in 5 minutes
METRICS_DIR="$LOG_DIR/metrics"

# --------------------------------------------------------------------------- 1. sysstat
step "sysstat every 15 s, kept 31 days"
command -v sar >/dev/null || apt-get install -y -q sysstat
sed -i 's/^ENABLED=.*/ENABLED="true"/' /etc/default/sysstat
sed -i 's/^HISTORY=.*/HISTORY=31/' /etc/sysstat/sysstat
install -d -m 755 /etc/systemd/system/sysstat-collect.timer.d /etc/systemd/system/sysstat-collect.service.d
cat >/etc/systemd/system/sysstat-collect.timer.d/carpal.conf <<'EOF'
# T1.12: one run a minute; each run takes 4 samples 15 s apart.
[Timer]
OnCalendar=
OnCalendar=*:*:00
AccuracySec=1s
EOF
# sa1 itself: debian-sa1 is the cron wrapper and exits at once when systemd runs (T1.12 staging).
cat >/etc/systemd/system/sysstat-collect.service.d/carpal.conf <<'EOF'
[Service]
ExecStart=
ExecStart=/usr/lib/sysstat/sa1 15 4
EOF
systemctl daemon-reload
systemctl enable --now sysstat.service sysstat-collect.timer >/dev/null
systemctl restart sysstat-collect.timer
ok "sar -f /var/log/sysstat/sa<DD> reads a day (sar -r memory, -u cpu, -d disk, -n DEV network)"

# --------------------------------------------------------------------------- 2. process metrics
step "Process metrics every 15 s in $METRICS_DIR"
install -d -m 750 -o root -g root "$METRICS_DIR"
cat >/usr/local/sbin/carpal-procstat <<EOF
#!/usr/bin/env bash
# T1.12 (observability.sh): one CSV line per carpal-* service: time, service, pid, rss_kb, cpu_ticks (utime+stime,
# cumulative), db_connections (all of PostgreSQL). Columns stay fixed; read with any spreadsheet.
set -u
dir="$METRICS_DIR"
f="\$dir/proc-\$(date -u +%Y%m%d).csv"
[[ -f "\$f" ]] || echo "time_utc,service,pid,rss_kb,cpu_ticks,db_connections" >"\$f"
now="\$(date -u +%Y-%m-%dT%H:%M:%SZ)"
conns="\$(runuser -u postgres -- psql -p $PG_PORT -Atc 'SELECT count(*) FROM pg_stat_activity' 2>/dev/null || echo)"
for unit in \$(systemctl list-units 'carpal-*.service' --state=running --no-legend --plain | awk '{print \$1}'); do
  pid="\$(systemctl show "\$unit" -p MainPID --value)"
  [[ "\$pid" =~ ^[1-9][0-9]*\$ && -r /proc/\$pid/stat ]] || continue
  rss="\$(awk '/^VmRSS:/ {print \$2}' /proc/\$pid/status)"
  ticks="\$(awk '{print \$14+\$15}' /proc/\$pid/stat)"
  echo "\$now,\${unit%.service},\$pid,\$rss,\$ticks,\$conns" >>"\$f"
done
find "\$dir" -name 'proc-*.csv' -mtime +35 -delete
EOF
chmod 750 /usr/local/sbin/carpal-procstat
cat >/etc/systemd/system/carpal-procstat.service <<'EOF'
[Unit]
Description=CarPal process metrics sample (T1.12)
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/carpal-procstat
EOF
cat >/etc/systemd/system/carpal-procstat.timer <<'EOF'
[Unit]
Description=CarPal process metrics every 15 s (T1.12)
[Timer]
OnBootSec=60s
OnUnitActiveSec=15s
AccuracySec=1s
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now carpal-procstat.timer >/dev/null
ok "carpal-procstat.timer"

# --------------------------------------------------------------------------- 3. PostgreSQL
step "PostgreSQL: pg_stat_statements and the 500 ms slow-query log"
PG_CONF_DIR="/etc/postgresql/$PG_VERSION/$PG_CLUSTER/conf.d"
install -d -m 755 -o postgres -g postgres "$PG_CONF_DIR"
PG_SNIPPET="$PG_CONF_DIR/carpal-observability.conf"
new_preload=1
[[ -f "$PG_SNIPPET" ]] && grep -q "pg_stat_statements" "$PG_SNIPPET" && new_preload=0
cat >"$PG_SNIPPET" <<'EOF'
# T1.12 (backend/deploy/observability.sh)
shared_preload_libraries = 'pg_stat_statements'
pg_stat_statements.track = top
pg_stat_statements.max = 5000
log_min_duration_statement = 500
log_lock_waits = on
log_temp_files = 10MB
EOF
chown postgres:postgres "$PG_SNIPPET" && chmod 644 "$PG_SNIPPET"
if ((new_preload)); then
  warn "restarting PostgreSQL to load pg_stat_statements (a few seconds); the backend is stopped meanwhile"
  backend_was_up=0
  service_active && backend_was_up=1 && systemctl stop "$SERVICE_NAME"
  systemctl restart "$(pg_unit)"
  ((backend_was_up)) && systemctl start "$SERVICE_NAME"
else
  runuser -u postgres -- psql -p "$PG_PORT" -qAtc 'SELECT pg_reload_conf()' >/dev/null
fi
runuser -u postgres -- psql -p "$PG_PORT" -d "$DB_NAME" -qc 'CREATE EXTENSION IF NOT EXISTS pg_stat_statements' >/dev/null
ok "top statements: sudo -u postgres psql -d $DB_NAME -c 'SELECT calls, round(mean_exec_time) ms, query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20'"

# --------------------------------------------------------------------------- 4. log retention
step "Logs kept 30 days"
install -d -m 755 /etc/systemd/journald.conf.d
cat >/etc/systemd/journald.conf.d/carpal.conf <<'EOF'
# T1.12: the backend, PWA and console log to journald; keep the test's logs for 30 days.
[Journal]
Storage=persistent
MaxRetentionSec=30day
SystemMaxUse=2G
EOF
systemctl restart systemd-journald
if [[ -f /etc/logrotate.d/nginx ]]; then
  sed -i -E 's/^(\s*)(weekly|monthly)$/\1daily/; s/^(\s*)rotate [0-9]+$/\1rotate 30/' /etc/logrotate.d/nginx
fi
ok "journald 30 days / 2 GB; nginx daily, 30 files"

# --------------------------------------------------------------------------- 5. alert
step "Error-rate alert every 5 minutes (5xx > $ALERT_5XX or errors > $ALERT_ERRORS)"
cat >/usr/local/sbin/carpal-alert <<EOF
#!/usr/bin/env bash
# T1.12 (observability.sh): counts the backend's 5xx answers and error lines of the last 5 minutes.
set -u
log="\$(journalctl -u '$SERVICE_NAME' --since '-5min' --no-pager -o cat 2>/dev/null)"
e5="\$(grep -c '"status":5[0-9][0-9]' <<<"\$log")"
er="\$(grep -c '"level":"error"' <<<"\$log")"
if ((e5 > $ALERT_5XX || er > $ALERT_ERRORS)); then
  msg="CarPal backend: \$e5 answers 5xx and \$er error lines in the last 5 minutes (journalctl -u $SERVICE_NAME --since -5min)"
  logger -p user.warning -t carpal-alert "\$msg"
  echo "\$(date -u +%Y-%m-%dT%H:%M:%SZ) \$msg" >>"$LOG_DIR/alerts.log"
fi
EOF
chmod 750 /usr/local/sbin/carpal-alert
cat >/etc/systemd/system/carpal-alert.service <<'EOF'
[Unit]
Description=CarPal error-rate check (T1.12)
[Service]
Type=oneshot
ExecStart=/usr/local/sbin/carpal-alert
EOF
cat >/etc/systemd/system/carpal-alert.timer <<'EOF'
[Unit]
Description=CarPal error-rate check every 5 minutes (T1.12)
[Timer]
OnCalendar=*:0/5
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now carpal-alert.timer >/dev/null
ok "alerts: journalctl -t carpal-alert, $LOG_DIR/alerts.log"

finish
