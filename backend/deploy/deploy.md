# Deploying the CarPal backend on a VPS

This guide installs the CarPal backend on one Ubuntu server, deploys it from a staging folder that you fill with WinSCP, and updates it in a few commands. The scripts next to this file do the work. This guide explains what they do, in which order, and what to check.

> **Read "What this deployment is" first.** Today the backend can run in **lite mode** only: one Node.js process, the PostgreSQL that runs on the server, and no external mail, SMS or push service. That suits a test or pilot server. It is not yet a public production setup. The gaps are listed in [Known limitations](#known-limitations), and each one maps to an item of `backend/BE-Integration-plan.json` → `carried_items`.

Contents:

1. [What this deployment is](#what-this-deployment-is)
2. [Server layout](#server-layout)
3. [Server requirements](#server-requirements)
4. [What gets installed](#what-gets-installed)
5. [The scripts](#the-scripts)
6. [First deployment](#first-deployment)
7. [Updating](#updating)
8. [Database changes](#database-changes)
9. [Configuration](#configuration)
10. [Backups, restore and rollback](#backups-restore-and-rollback)
11. [Operations](#operations)
12. [Known limitations](#known-limitations)
13. [Troubleshooting](#troubleshooting)

---

## What this deployment is

```
            Internet (HTTPS)
                  │
        ┌─────────▼──────────┐   TLS (Let's Encrypt), per-client rate limits,
        │       nginx        │   body-size limits
        └─┬────────┬───────┬─┘
api.<domain>  id.<domain>  media.<domain>        (admin-api.<domain>: not published)
          │        │       │
   127.0.0.1:8080  :8082   :8083       :8081
        ┌─▼────────▼───────▼────────────▼─┐
        │  carpal-backend (systemd)       │  ONE Node.js process: api, auth, admin-api,
        │  node dist/apps/dev/main.js     │  worker (outbox, consumers, scheduler),
        └──────┬───────────────────┬──────┘  signed-URL storage listener
               │                   │
   PostgreSQL 16 (127.0.0.1:5432)  /carpal/data  (lite runtime files)
   data in /carpal/db              /carpal/upload (media objects)
```

- **One process.** The backend has four deployables (api, admin-api, auth, worker) plus a storage listener. In lite mode they share in-process adapters: key-value store, event bus, job queue and search index (GD-04). So they must run in **one** process, the same entry point `pnpm dev` uses. The full-mode adapters (Redis, NATS, OpenSearch, S3, SMTP, SMS, push) are still skeletons, so separate services are not possible yet. **The pilot runs one backend process.** Since S26c the backend enforces it: outside dev it takes `/carpal/data/backend.lock` at start (its pid inside) and a second backend process against the same data refuses to start (`CARPAL_INFRA=lite: another backend process (pid …) uses …`). A lock left by a crash or a reboot is taken over at the next start (the lock records the boot and the entry script, so a reused pid does not block it). The operator commands (`staff-bootstrap.sh`, `staff-break-glass.sh`, `seed-consent-texts.sh`, `mail-test.sh`) are not backend processes and run next to it as before.
- **External PostgreSQL.** The database is the Ubuntu PostgreSQL 16 service (`CARPAL_DB_MODE=external`), with its data directory under `/carpal/db`. The embedded PostgreSQL used on developer machines is not used here. `pnpm db:setup` installs `Docs/43.db_setup.sql` on the first run and applies pending migrations after that. This path was tested against a PostgreSQL 16 server during S9c.
- **Environment `staging`, strict authentication on.** It has real secrets, and responses are not re-validated against the contract. `CARPAL_STRICT_AUTH=1`: the consumer PWA's tokens are DPoP-bound and it authenticates with `private_key_jwt`. `prod` waits for the rest of NI-01 (see [Configuration](#environment-choice)).
- **Code, data and secrets are separate.** Code lives in `/carpal/backend/src`, data in `/carpal/data`, `/carpal/upload` and `/carpal/db`, and secrets in `/carpal/config`. An update replaces the code and never touches the data.

### Public hosts

Production uses `DOMAIN=carpals.ir`. Every host comes from `DOMAIN`, and `deploy.conf` can override each one.

| Host                   | Serves                              | Reached by                                                          |
| :--------------------- | :---------------------------------- | :------------------------------------------------------------------ |
| `api.carpals.ir`       | the backend API (8080)              | every client outside this server, such as the mobile app            |
| `id.carpals.ir`        | the authorization server (8082)     | the same clients, for sign-in and tokens                            |
| `media.carpals.ir`     | signed uploads and downloads (8083) | browsers and apps                                                   |
| `pwa.carpals.ir`       | the consumer PWA (3000)             | browsers                                                            |
| `carpals.ir`           | a 301 to `https://www.carpals.ir`   | browsers                                                            |
| `www.carpals.ir`       | the landing site (`landing/`)       | browsers and QR codes                                               |
| `fleet.carpals.ir`     | the web app's fleet view (later)    | will redirect to `web.`; shows the coming-soon page until then      |
| `web.carpals.ir`       | the business web portal (3400)      | its own kit, `frontend/business-web/deploy/`; run it after this kit |
| `admin-api.carpals.ir` | the admin plane (8081)              | not published ([Admin plane](#admin-plane))                         |

`www.<DOMAIN>` and `<DOMAIN>` are the landing site, which runs on cPanel hosting (`landing/deploy/deploy.md`), so leave their DNS alone. That host also has a wildcard DNS record, which catches every name without its own record. So `pwa.`, `api.`, `id.`, `media.` and (with the portal) `web.<DOMAIN>` each need their own A/AAAA record pointing at this server, or certbot fails.

`carpals.ir` is the Iran market's domain. Another market has its own domain and its own deployment, so keep hosts in `deploy.conf` and `backend.env` rather than in code.

A client on this server, such as the PWA's BFF, connects to `127.0.0.1:8080` directly. Its tokens and DPoP proofs still name `https://api.carpals.ir`, because `CARPAL_API_AUDIENCE` is the API's identity whichever way a client connects. A client on another server uses `https://api.carpals.ir`.

## Server layout

```
/carpal/                              root:root     755  (traversable; everything below is restricted)
├── backend/                          root:carpal   750
│   └── src/                          root:carpal   750  CODE — replaced by 1-sync.sh on every update
│       ├── backend/                                     the Node.js package (@carpal/backend)
│       │   ├── dist/                                    build output (2-build.sh)
│       │   ├── node_modules/                            dependencies (2-build.sh, kept between updates)
│       │   ├── deploy/                                  these scripts and templates
│       │   └── .data -> /carpal/data                    symlink (the backend's fixed data path)
│       ├── Docs/                                        contract (40), database baseline (43), taxonomy (44)
│       ├── shared/                                      region config, OpenAPI file
│       ├── database/                                    migrations
│       └── .release                                     what was synced, and when
├── config/                           root:carpal   750  SECRETS — never inside the code folder
│   ├── backend.env                   root:carpal   640  service environment (systemd EnvironmentFile)
│   ├── db-admin.env                  root:root     600  PostgreSQL superuser login (database tools only)
│   └── deploy.conf                   root:carpal   640  settings of these scripts
├── data/                             carpal:carpal 750  RUNTIME FILES (lite mode)
│   ├── outbox-mail.jsonl                                every e-mail the backend "sends"
│   ├── outbox-sms.jsonl, outbox-push.jsonl              every SMS / push message
│   ├── dead-letter.jsonl                                events no consumer could handle
│   ├── backend.lock                                     pid of the running backend (one process, S26c)
│   └── objects -> /carpal/upload                        symlink
├── upload/                           carpal:carpal 750  MEDIA OBJECTS (uploads, thumbnails, exports)
├── db/                               postgres      700  POSTGRESQL DATA (16/main)
├── backups/                          root:root     700  one folder per 0-predeploy.sh run
│   └── 20261025-101500/                                 code.tar.gz, config.tar.gz, carpal.dump,
│                                                        carpal_analytics.dump, globals.sql, data.tar.gz,
│                                                        upload/, MANIFEST, SHA256SUMS
└── logs/                             root:root     750  deploy-YYYYMMDD.log (the service logs to journald)

/home/root/staging/                   root          700  WinSCP upload target: the whole repository
/etc/systemd/system/carpal-backend.service               installed from templates/carpal-backend.service
/etc/nginx/sites-available/carpal                        installed from templates/nginx-carpal.conf
/etc/nginx/snippets/carpal-proxy.conf                    shared proxy settings
/opt/node-v24.x.y-linux-x64, /opt/node                   Node.js; /usr/local/bin/{node,npm,npx,corepack,pnpm}
```

The service runs as the system user **`carpal`**. It can read the code and `backend.env`, and it can write only `/carpal/data` and `/carpal/upload`. systemd enforces this too: `ProtectSystem=strict`, with `ReadWritePaths` set to those two folders. `3-permissions.sh` checks it on every deployment. It also checks that the service user cannot read the superuser login or change the code.

Why the symlinks: the backend writes its lite-mode files to `backend/.data`. That path is fixed in the code (`libs/config/paths.ts`). Media objects go to `backend/.data/objects`. The links send both outside the code folder, and `1-sync.sh` never copies or deletes `.data`.

All paths come from `deploy.conf`, so change them there (see `deploy.conf.example`), not in the scripts.

## Server requirements

|           | Minimum                                                                        | Notes                                                                                                                        |
| :-------- | :----------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------- |
| OS        | **Ubuntu 24.04 LTS** (x86-64 or arm64)                                         | PostgreSQL 16 and pgvector come from the Ubuntu archive. Other releases need the PGDG repository.                            |
| CPU / RAM | 2 vCPU, **4 GB RAM** (or 2 GB plus 2 GB swap)                                  | `tsc` and the unit tests need memory during `2-build.sh`. Runtime needs much less.                                           |
| Disk      | 40 GB SSD                                                                      | Code with `node_modules` and the pnpm store is under 1 GB. Plan for uploads, the database and `KEEP_BACKUPS` copies of both. |
| DNS       | A/AAAA records for `api.`, `id.`, `media.`, `pwa.` and `admin.` (console kit)  | Needed before `certbot`. `admin-api.` only if you publish it (`EXPOSE_ADMIN_API=1`).                                         |
| Access    | SSH as root (or sudo), WinSCP with SFTP                                        |                                                                                                                              |
| Outbound  | HTTPS to `nodejs.org`, `registry.npmjs.org`, the Ubuntu mirrors, Let's Encrypt | For setup and `pnpm install`.                                                                                                |

Add swap on a small server:

```bash
fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
```

## What gets installed

`server-setup.sh` installs and configures all of this:

| Component                      | Version / source                                                                 | Why                                                                                                                                     |
| :----------------------------- | :------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| Node.js                        | `backend/.node-version` (24.x LTS), official tarball, SHA-256 checked, in `/opt` | Runtime and build (`engines: node >= 24.7`, `crypto.argon2`).                                                                           |
| pnpm                           | through corepack, the exact version in `backend/package.json` `packageManager`   | The project uses pnpm and `pnpm-lock.yaml`, not npm.                                                                                    |
| PostgreSQL 16 + pgvector       | Ubuntu packages `postgresql-16`, `postgresql-16-pgvector`                        | Database. With pgvector present, `ai_mcp.embeddings` uses real vectors instead of the lite shim. pg_trgm is part of the server package. |
| nginx                          | Ubuntu package                                                                   | TLS termination, per-client rate limits, body limits, host routing.                                                                     |
| certbot + nginx plugin         | Ubuntu packages                                                                  | Let's Encrypt certificates and renewal (systemd timer).                                                                                 |
| rsync, curl, openssl, xz-utils | Ubuntu packages                                                                  | Sync, health checks, secret generation, Node.js unpacking.                                                                              |
| ufw                            | Ubuntu package                                                                   | Firewall. Enabled only with `ENABLE_UFW=1`.                                                                                             |

Not installed, because lite mode doesn't use them: Docker, Redis, NATS, OpenSearch, MinIO, an SMTP server.

## The scripts

All scripts are in `backend/deploy/`. Run them as root with `bash <script>`. They need no execute bit, and each run is logged to `/carpal/logs/deploy-YYYYMMDD.log`.

| Script                          | When                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| :------------------------------ | :-------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server-setup.sh`               | Once (safe to re-run) | Installs packages, Node.js and pnpm. Creates the `carpal` user and the folder layout. Moves the PostgreSQL cluster to `/carpal/db`. Generates `backend.env` and `db-admin.env` with random secrets. Installs the systemd unit and the nginx site. Never overwrites existing secrets, config or databases.                                                                                                                                                                                      |
| `0-predeploy.sh`                | Every update          | Stops the service and makes the backup folder private. Backs up the code, the config, both databases, the roles, the runtime data and the uploads (uploads as hard-linked snapshots, so they are fast). Prunes old backups. `--no-stop` backs up while running.                                                                                                                                                                                                                                |
| `1-sync.sh`                     | Every deployment      | Copies `backend/ Docs/ shared/ database/` from staging to `/carpal/backend/src` with `rsync --delete`. Never touches `node_modules`, `dist`, `.data`, `.tools`, `.env` or `.git`. Creates the data symlinks and fixes Windows line endings in the scripts. `--dry-run` shows the changes. Refuses to run while the service is up.                                                                                                                                                              |
| `2-build.sh`                    | Every deployment      | `pnpm install --frozen-lockfile`, a clean `pnpm build`, the contract checks (`contract:check`, `openapi:check`, `contract:coverage --strict`), `typecheck`, the unit tests, then `pnpm db:setup` and a check that no migration is left pending. Stops if `Docs/43` changed without a migration. Then the preflight (`pnpm preflight`, S26c): the backend's startup checks against `backend.env` and the database, and a warning for template keys `backend.env` lacks. `--skip-db`, `--quick`. |
| `3-permissions.sh`              | Every deployment      | Owners and modes from the [layout](#server-layout), then an access check run as the service user.                                                                                                                                                                                                                                                                                                                                                                                              |
| `4-start.sh`                    | Every deployment      | Restarts the service and waits for `/v1/health`. Then checks that auth, admin-api and storage answer, and that storage sends `Cross-Origin-Resource-Policy: cross-origin` (R-23). On failure it prints the last 80 log lines.                                                                                                                                                                                                                                                                  |
| `update.sh`                     | Every update          | Runs 0 → 1 → 2 → 3 → 4 and stops at the first failure.                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `staff-bootstrap.sh`            | Once, then as needed  | Creates the staff accounts of `/carpal/config/staff-bootstrap.json` that do not exist (initial password from `CARPAL_STAFF_INITIAL_PASSWORD`); `--reissue <email>` gives an expired initial password 7 more days ([Admin plane](#admin-plane)).                                                                                                                                                                                                                                                |
| `staff-break-glass.sh`          | Emergencies           | Resets one staff account's security keys and recovery codes, with a reason ([Admin plane](#admin-plane)).                                                                                                                                                                                                                                                                                                                                                                                      |
| `mail-test.sh`                  | After mail changes    | Sends one test message with the `backend.env` mail settings from this server ([Email](#email)).                                                                                                                                                                                                                                                                                                                                                                                                |
| `seed-consent-texts.sh`         | Once per text version | Loads the reviewed consent texts as drafts ([Consent texts](#consent-texts)).                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `observability.sh`              | Once (safe to re-run) | Metrics, slow-query log, log retention and the error-rate alert ([Observability](#observability)). Restarts PostgreSQL and the backend the first time.                                                                                                                                                                                                                                                                                                                                         |
| `backup.sh`                     | Once (`--install`)    | Nightly backup timer: runs `0-predeploy.sh --no-stop`, then an optional age-encrypted copy off the server ([Backups](#backups-restore-and-rollback)).                                                                                                                                                                                                                                                                                                                                          |
| `lib.sh`, `deploy.conf.example` | —                     | Shared helpers and default settings.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `templates/`                    | —                     | `backend.env`, `db-admin.env`, the systemd unit and the nginx site, with `@PLACEHOLDERS@`.                                                                                                                                                                                                                                                                                                                                                                                                     |

## First deployment

### 1. DNS

Add A/AAAA records for `api.<domain>`, `id.<domain>`, `media.<domain>` and `pwa.<domain>` (the consumer PWA) pointing at the server. Leave `www.<domain>` and the bare `<domain>` on the landing site's host ([Public hosts](#public-hosts)). `admin-api.<domain>` is optional (see [Admin plane](#admin-plane)).

### 2. Upload the repository and prepare the server

Upload the repository to `/home/root/staging/` once, as in [step 4](#4-upload-the-code-with-winscp), so the setup script is on the server. Then:

```bash
bash /home/root/staging/backend/deploy/server-setup.sh     # first run: creates /carpal/config/deploy.conf, stops
nano /carpal/config/deploy.conf                            # set DOMAIN, LETSENCRYPT_EMAIL (optional: ENABLE_UFW=1)
bash /home/root/staging/backend/deploy/server-setup.sh     # second run: installs everything
```

The second run ends with the next commands to type. If the Ubuntu package created a default PostgreSQL cluster under `/var/lib/postgresql`, the script replaces it with one in `/carpal/db`. It only does this while that cluster is empty. If it holds databases, the script stops (see [Troubleshooting](#troubleshooting)).

### 3. Review the secrets and public names

```bash
nano /carpal/config/backend.env
```

Check these values:

- `CARPAL_ISSUER`, `CARPAL_API_AUDIENCE`, `CARPAL_MEDIA_BASE_URL`: the public `https://` names. Tokens carry the issuer and audience, so changing them later signs everybody out.
- `CARPAL_OAUTH_REDIRECT_URIS`, `CARPAL_WEBAUTHN_RP_ID`, `CARPAL_WEBAUTHN_ORIGINS`: the exact app and web origins of your clients. The consumer PWA is `https://pwa.<domain>` (`WEB_HOST`) and the business portal is `https://web.<domain>` (`PORTAL_HOST`).
- `CARPAL_LINK_BASE_URL`, `CARPAL_MEDIA_CORS_ORIGINS`: emailed links open `<PWA origin>/l/…`, so the link base names the PWA origin. The browsers of the PWA and of the business portal upload to the media host, so the CORS list names both origins.
- `CARPAL_SIGNIN_URL`: the hosted sign-in UI (a frontend). The default is `<issuer>/signin`.
- `CARPAL_MCP_MODE`: `unavailable` (AI answers 503, everything else works) or `stub` (deterministic demo results).

Copy `/carpal/config/backend.env` and `db-admin.env` to a password manager now. `CARPAL_MASTER_SECRET` derives the token signing keys **and the encryption key of private uploads**. Losing or changing it signs everybody out and makes encrypted media unreadable.

### 4. Upload the code with WinSCP

1. Connect with **SFTP** as root, and go to `/home/root/staging/`.
2. **Preferences → Transfer → Default → Transfer mode: Binary.** Text mode rewrites line endings, which breaks the contract checksum checks (`contract:check`) and the scripts.
3. Set a **file mask** that excludes local build output and data: `| node_modules/; .data/; .tools/; dist/; .git/; coverage/`. `backend/.data` on a developer machine holds a whole local database and its files. Never upload it.
4. Upload the **repository root**, the folder that holds `backend/`, `Docs/`, `shared/` and `database/`. Other folders (`frontend/`, `mobile/`, …) may come along; `1-sync.sh` ignores them.

**Without WinSCP** (scp or rsync from a script, as on the 2026-12-07 rehearsal): send the same folders with the same exclusions, for example `tar czf wt.tgz --exclude=node_modules --exclude=.data --exclude=.tools --exclude=dist --exclude=.git --exclude=coverage backend Docs shared database`, then on the server `cd /home/root/staging && rm -rf backend Docs shared database && tar xzf /root/wt.tgz`. Line endings no longer matter for `contract:check` (the generator hashes Docs/40 with LF line endings since T2.2 F1), but the `.sh` files must keep LF.

For later updates, **Commands → Synchronize** (local → remote, with "Delete files", the same file mask, and comparison by time and size) uploads only what changed.

### 5. Build and start

```bash
bash /home/root/staging/backend/deploy/1-sync.sh
bash /carpal/backend/src/backend/deploy/2-build.sh       # first run: installs the Docs/43 baseline
bash /carpal/backend/src/backend/deploy/3-permissions.sh
bash /carpal/backend/src/backend/deploy/4-start.sh
```

On the first run, `2-build.sh` installs the database baseline: the cluster roles with the passwords from `backend.env`, both databases, all tables, row-level security, and the seeds for the environment. `4-start.sh` ends with `ok api: {"status":"ok"}`.

### 6. TLS

```bash
certbot --nginx -d api.<domain> -d id.<domain> -d media.<domain> -d pwa.<domain> --email <you> --agree-tos --redirect
```

certbot adds the TLS server blocks to `/etc/nginx/sites-available/carpal` and installs a renewal timer (`systemctl list-timers | grep certbot`). After that, `server-setup.sh` leaves the site file alone. If you change the template later, apply the change by hand.

### 7. Check from outside

```bash
curl -s https://api.<domain>/v1/health                               # {"status":"ok"}
curl -s https://id.<domain>/.well-known/openid-configuration | head -c 300
curl -s -D - -o /dev/null https://api.<domain>/v1/health | grep -i -E 'strict-transport|carpal-contract'   # GET: HEAD answers 405
```

## Updating

After uploading the new code to `/home/root/staging/` (WinSCP Synchronize):

```bash
bash /home/root/staging/backend/deploy/update.sh            # 0 → 1 → 2 → 3 → 4
```

Or step by step, which is useful when you want to look at the output between steps:

```bash
bash /home/root/staging/backend/deploy/0-predeploy.sh      # stop + backup
bash /home/root/staging/backend/deploy/1-sync.sh           # --dry-run first if unsure
bash /carpal/backend/src/backend/deploy/2-build.sh         # --quick skips checks and unit tests
bash /carpal/backend/src/backend/deploy/3-permissions.sh
bash /carpal/backend/src/backend/deploy/4-start.sh
```

Run steps 0 and 1 from the **staging** copy, so the newest scripts are used. Run steps 2 to 4 from the **production** copy, which `1-sync.sh` has just refreshed. `update.sh` does exactly this.

How long an update takes:

- **Downtime** runs from `0-predeploy.sh` to `4-start.sh`.
- **`pnpm install`** takes seconds when `node_modules` is kept and the lockfile didn't change.
- **The build and checks** take a few minutes.
- **`2-build.sh --quick`** skips the checks and unit tests. Use it for an urgent fix, when CI has already tested the commit.
- **If the build or the checks fail**, the service stays stopped. Fix the problem and re-run from `2-build.sh`, or [roll back](#rollback).

**Integration tests never run on the server.** They write test fixtures into whatever database they reach, and the embedded test cluster cannot run as root. GitHub Actions runs them on every push (`.github/workflows/backend-ci.yml`), so deploy commits whose CI run is green.

## Database changes

- `Docs/43.db_setup.sql` is the **baseline of a fresh install only**. `pnpm db:setup` records its SHA-256. Later runs apply only the numbered files in `database/migrations/` (`NNNN_name.sql`, see `database/migrations/README.md`), once each, in name order.
- During development the team changed Docs/43 in place and ran `pnpm db:reset`. **On the server, that would erase all data.** Once the server holds real data, every schema change needs a migration file. Keep Docs/43 and Docs/42 in step with it, so fresh installs match migrated ones.
- `2-build.sh` runs `pnpm db:status` first. If it reports `Docs/43.db_setup.sql changed since install` **and no migration is pending**, the build stops instead of starting code that expects a schema the database doesn't have. Add the migration and deploy again. Only set `ALLOW_BASELINE_DRIFT=1` when you know the change is already applied (for example, a comment-only edit). When migrations are pending, a changed Docs/43 is expected (each migration keeps it in step): the build applies them and goes on.
- After `pnpm db:setup`, `2-build.sh` runs `db:status` again and stops unless every migration is applied (`0 pending`) and the baseline reads `up to date`. A run that applies migrations records the Docs/43 it ran with (`core.schema_info` row `baseline.migrated_sha256`), so a migrated database counts as up to date until Docs/43 changes again.
- **The backend refinement (S13–S25b) adds migrations `0100` to `0115`** (`0100_s11_pilot_readiness.sql` … `0115_s25a_rules_and_delivery_health.sql`), and **S26 adds `0116_s26a_pilot_access_and_messages.sql` and `0117_s26b_odometer_prompt.sql`** (S26c adds none). A server installed before them takes all of them in name order on its next `update.sh`; a fresh install gets the same schema from Docs/43 and then runs them once (they are idempotent). Check afterwards: `Migrations: 18 applied, 0 pending` in the build log.
- `0-predeploy.sh` dumps both databases before every update, so a failed migration can be [rolled back](#rollback).

## Configuration

### Environment choice

| `CARPAL_ENV` | Use                     | What changes                                                                                                                                                      |
| :----------- | :---------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dev`        | Developer machines only | Public development master secret; responses validated against the contract; AI stub.                                                                              |
| `staging`    | **This server, today**  | Real secrets required; AI defaults to `unavailable`; strict authentication on (`CARPAL_STRICT_AUTH=1`, the PWA must match).                                       |
| `prod`       | Later                   | Waits for the rest of NI-01 (App Attest / Play Integrity, DPoP-Nonce on the API hosts, risk-based sign-in, breached passwords) and for real mail and SMS (NI-07). |

### Files

- `/carpal/config/backend.env`: everything the service reads. It uses `KEY=value` with JSON values in single quotes, so both systemd and bash read it. The template documents every key, and `backend/.env.example` lists the defaults. The backend validates the whole file at startup and refuses to start on an invalid value, naming the key.
- `/carpal/config/db-admin.env`: the PostgreSQL superuser login. Only `2-build.sh` uses it (for `pnpm db:setup` and `db:status`). The running service never sees it.
- `/carpal/config/deploy.conf`: the folders, host names, build switches and backup retention of these scripts. Defaults are in `deploy.conf.example`.

- `/carpal/config/oauth-client-keys.json`: the key pairs of `cp-web-consumer` and `cp-ssr`, root only. `server-setup.sh` makes it once. The public halves are in `backend.env` (`CARPAL_OAUTH_CLIENT_JWKS`), the private halves in `pwa.env` (`CARPAL_PWA_CLIENT_PRIVATE_JWKS`). Back it up with `backend.env`.
- `/carpal/config/oauth-admin-client-keys.json`: the key pair of `cp-web-admin` (the admin console, S12), root only, made once by `server-setup.sh`. It is a separate file because `pwa-setup.sh` copies `oauth-client-keys.json` whole into `pwa.env`: the PWA must never hold the staff client's key. Its public half is in `CARPAL_OAUTH_CLIENT_JWKS` too; the private half goes to the admin console's env (frontend/admin-console/deploy, stage AC11). Back it up with `backend.env`.
- `/carpal/config/oauth-portal-client-keys.json`: the key pair of `cp-web-portal` (the business web portal, PRV-BR-10), root only, made once by `server-setup.sh` or, on a server set up before the portal, by the portal kit's `portal-setup.sh`. A separate file for the same reason: neither the PWA nor the console may hold it. Its public half is in `CARPAL_OAUTH_CLIENT_JWKS`; the private half goes to `portal.env` (`frontend/business-web/deploy/`). Back it up with `backend.env`.
- `/carpal/config/staff-bootstrap.json`: the base staff accounts for `staff-bootstrap.sh` ([Admin plane](#admin-plane)), root only. Names and email addresses, no passwords.

After changing `backend.env`, restart: `bash /carpal/backend/src/backend/deploy/4-start.sh`.

### Client keys

To replace the keys (rehearsed on 2026-12-11 without the portal), as root. The block writes the environment file of each app installed on the server (backend, PWA, console, portal; a file that does not exist is skipped, so a server without the portal gets no stray `portal.env`) and shows no key:

```bash
cp -a /carpal/config /carpal/config.before-rotation && cd /carpal/config && umask 077
GEN=/home/root/staging/backend/deploy/gen-client-keys.mjs
put() { [[ -f "$1" ]] || return 0; { grep -v "^$2=" "$1"; printf "%s='%s'\n" "$2" "$3"; } >"$1.new" && cat "$1.new" >"$1" && rm "$1.new"; }   # keeps owner and mode; skips a missing file
node $GEN >oauth-client-keys.json                  # cp-web-bff and cp-ssr (the PWA)
node $GEN --admin >oauth-admin-client-keys.json    # cp-web-admin (the console, S12)
node $GEN --portal >oauth-portal-client-keys.json  # cp-web-portal (the business web portal)
put backend.env CARPAL_OAUTH_CLIENT_JWKS "$(node $GEN --public oauth-client-keys.json oauth-admin-client-keys.json oauth-portal-client-keys.json)"
put pwa.env CARPAL_PWA_CLIENT_PRIVATE_JWKS "$(node $GEN --private oauth-client-keys.json)"
put admin.env CARPAL_ADMIN_CLIENT_PRIVATE_JWKS "$(node $GEN --private oauth-admin-client-keys.json)"
put portal.env CARPAL_WEB_CLIENT_PRIVATE_JWKS "$(node $GEN --private oauth-portal-client-keys.json)"
for u in carpal-backend carpal-pwa carpal-admin carpal-portal; do systemctl is-active --quiet $u && systemctl restart $u; done
```

No rebuild is needed. Token requests fail until every service runs with the new keys, and everyone signs in again. To go back, copy the files from `/carpal/config.before-rotation` and restart the same services; once sign-in works, delete that folder.

### Database role passwords

To replace the passwords of the nine login roles (rehearsed on 2026-12-11), as root, after the `cp -a`, `cd`, `umask` and `put` lines above:

```bash
systemctl stop carpal-backend
{ echo "SET pg_stat_statements.track_utility = off;"       # keeps the passwords out of the statement statistics
  for role in migrator auth api admin_api worker ai readonly analytics_writer analytics_reader; do
    pw="$(openssl rand -hex 24)"
    put backend.env "CARPAL_DB_PASSWORD_${role^^}" "$pw"
    echo "ALTER ROLE carpal_$role PASSWORD '$pw';"
  done; } | (cd /tmp && runuser -u postgres -- psql -q -d carpal -v ON_ERROR_STOP=1 --single-transaction)
bash /carpal/backend/src/backend/deploy/4-start.sh
```

The superuser password is in `db-admin.env`: change it there and run `server-setup.sh` again, which sets it (this part was not rehearsed).

If `psql` reports an error, no password in the database has changed: copy `backend.env` back from `/carpal/config.before-rotation` and run `4-start.sh`.

A backup holds the keys and passwords of its own time. After a rotation, take a new backup (`backup.sh`) and treat the older ones as holding the old secrets; a restored database needs the `globals.sql` and `backend.env` of the same backup.

### Startup checks (S26c, NI-18)

Outside dev the backend refuses to start on a development shortcut, and the message names what to fix (`4-start.sh` prints it; `2-build.sh` runs the same checks as `pnpm preflight` before the restart, so a refused update stops in the build step):

| Check                                                   | Message names                                                | Fix                                                                                                                                   |
| :------------------------------------------------------ | :----------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------ |
| The development master secret                           | `CARPAL_MASTER_SECRET`                                       | A random secret (`server-setup.sh` makes one).                                                                                        |
| A development role password (`<role>_dev`, the default) | `CARPAL_DB_PASSWORD_<ROLE>`                                  | A random password in `backend.env`, and `ALTER ROLE <role> PASSWORD '…'` in psql.                                                     |
| A missing or `http://` media origin                     | `CARPAL_MEDIA_BASE_URL`                                      | `https://media.<domain>` (signed media URLs name it).                                                                                 |
| PostgreSQL without durability                           | `PostgreSQL fsync`, `synchronous_commit`, `full_page_writes` | Remove the setting from `/etc/postgresql/16/main/postgresql.conf` (or `conf.d`), restart PostgreSQL. The Ubuntu defaults are durable. |
| A second backend process                                | `CARPAL_INFRA=lite`                                          | Stop the other one (`systemctl status carpal-backend`); one backend process per server.                                               |
| Raw uploads stored before S26c in plain text            | (none: migrated)                                             | The backend encrypts them once at start (log `raw uploads encrypted at rest`); new uploads are encrypted as they arrive.              |

**Key rotation.** `CARPAL_MASTER_SECRET` derives the token signing keys, the storage URL signing key and the encryption key of private media and raw uploads. It cannot be rotated in place yet: a new value signs everybody out, breaks every signed media URL in flight and makes every encrypted object unreadable. Rotate it only after a compromise, and then plan the re-encryption of `/carpal/upload` with the old and new secret side by side (not built; NP-13 in `backend/BE-Integration-plan.json`). The client keys rotate as in [Client keys](#client-keys); database role passwords as in [Database role passwords](#database-role-passwords); the SMTP and Neshan keys rotate in their panels plus `backend.env` and a restart. Keep the old `backend.env` in the backups (`config.tar.gz`) until the new one has worked for a day.

### Client addresses and the auth host (S26c, NI-19)

- **Behind nginx.** `CARPAL_TRUSTED_PROXIES='["127.0.0.1","::1"]'` (in the template since S26c; add it to an older `backend.env`) lets the backend read `X-Forwarded-For` from nginx: the per-IP rate limits, the staff recovery limits and the audit IP prefixes then see each client. The header is ignored from any other address, and of its addresses only the last one that is not a trusted proxy counts (the one nginx saw), so a client cannot forge its own. Without the key the backend sees `127.0.0.1` for everybody, as before.
- **Behind the BFFs.** The PWA, the admin console and the business web portal call the backend from this server (127.0.0.1) and strip `X-Forwarded-For`. They state their visitor's address in a header signed with their `private_key_jwt` key (`CarPal-Forwarded-Client`, Docs/40 §1.3); the backend checks it against `CARPAL_OAUTH_CLIENT_JWKS`. All send it (console AC14b.T7, PWA PB-12 on 2026-12-02, the portal since PP1), so `backend.env` no longer raises the IP windows of `CARPAL_RATE_LIMITS` (the Docs/40 §2.8 defaults apply). A BFF without its key sends no header, and then all its visitors count against 127.0.0.1 (see Known limitations 3). Server rendering (`cp-ssr`) without the header uses its own larger buckets (`ssr.read`, `ssr.search`).
- **Cross-site requests on `id.<domain>`.** A browser `POST` to `/v1/auth/*` must carry `Sec-Fetch-Site: same-origin` (when it carries the header) and an `Origin` of the issuer or a BFF web origin (`CARPAL_AUTH_WEB_ORIGINS`, default the issuer plus `CARPAL_WEBAUTHN_ORIGINS`); otherwise `403 CSRF_FAILED`. The mobile app sends neither header and is not affected.

### Exchange rate

Prices are stored in USD. `admin.exchange_rate_update` sets the USD → IRR rate that every client shows (GD-41), and the seed is a **placeholder (1,000,000 IRR per USD)**. If the IRR row is ever missing, the backend creates it at start from `CARPAL_DEFAULT_IRR_PER_USD` (default 1000000; audited as system, never overwriting a rate an administrator set), so `config.client` always serves a rate (backend S26a).

**Every morning (owner decision 2026-11-16).** The rial moves daily, so a platform admin sets the rate each morning. The rates list shows whether each rate was set today (Tehran time) and how old it is. When the rate was not set by `CARPAL_RATE_REMINDER_HOUR` (default 9, Tehran time), every active ADM gets one reminder that day, in the console and by email (staff notice `exchange_rate_reminder`); none once the rate is set. **A daily move of more than 20 % (a sharp devaluation) still waits for a second ADM** (four eyes): on such a day two administrators must be reachable in the morning. Set the real rate in the admin console ([Admin plane](#admin-plane)): a platform admin opens **Settings → Exchange rates**, chooses IRR, enters the amount per US dollar (the page previews sample prices at the current and the new rate) and saves it with a reason. The change is audited. Clients see it within five minutes (config.client). A change of more than 20 % waits until a **second** platform admin approves it on **Pending approvals** (up to 72 hours; the console asks the approver for their security key again when their last key check is older than 5 minutes, SEC-ADM-2). The first real rate is usually far from the placeholder, so two of the pilot's admins must be ready (the staff bootstrap below creates all four).

Fallback, only while the console is not reachable yet (before its deploy kit, stage AC11 of `frontend/admin-console/dev-plan.json`, or if it is down): the server operator sets the rate once in SQL, as root:

```bash
set -a; . /carpal/config/db-admin.env; set +a
PGPASSWORD="$CARPAL_DB_SUPERUSER_PASSWORD" psql -h 127.0.0.1 -U postgres carpal \
  -c "UPDATE admin.exchange_rates SET per_usd = 1050000, reason = 'Initial rate, ticket 1' WHERE currency = 'IRR'"
```

This skips the audit entry and the second approver of the staff operation, so use it for the bootstrap only.

### Email

Since backend S26a the backend sends mail through the **carpals.ir mailbox on the cPanel host** (authenticated SMTP submission to `mail.carpals.ir`), never from the API server itself: the domain's SPF record ends in `-all` and lists only the mail hosts, so mail sent directly from this server would be rejected or marked as spam. Roundcube (webmail) is only the reader of that mailbox; the backend does not use it. Step by step for cPanel: [email_setup_guide.md](email_setup_guide.md).

1. In cPanel → **Email Accounts**, create the sending mailbox (default `noreply@carpals.ir`) with a long random password. Ask the host for the plan's **hourly sending limit**.
2. From this server, check that the mail server answers on 465 (or 587):

   ```bash
   openssl s_client -connect mail.carpals.ir:465 -servername mail.carpals.ir -brief </dev/null
   ```

   It must print `Verification: OK` and the mail server's banner. If it hangs, the hosting firewall blocks this server: ask the host to allow outgoing SMTP from `185.110.190.201`, or try 587 (`openssl s_client -starttls smtp -connect mail.carpals.ir:587`).

3. In `/carpal/config/backend.env` set `CARPAL_MAIL_TRANSPORT=smtp` and `CARPAL_SMTP_URL='smtps://noreply%40carpals.ir:<password>@mail.carpals.ir:465'` (percent-encode `@ : / %` in the password: `%40 %3A %2F %25`), keep `CARPAL_MAIL_FROM='CarPal <noreply@carpals.ir>'`, and set `CARPAL_MAIL_MAX_PER_HOUR` below the host's limit (default 300). Outside dev the backend refuses plain SMTP and a certificate that does not verify.
4. Send a test message from this server, then restart:

   ```bash
   sudo bash /carpal/backend/src/backend/deploy/mail-test.sh you@example.com
   sudo bash /carpal/backend/src/backend/deploy/4-start.sh
   ```

Above the hourly limit, normal notifications wait for the next hour; sign-in codes and security notices always go first. A failed send is retried (a 4xx answer or a lost connection) or recorded as failed for good (a 5xx answer); the admin console shows it in **Notifications → Delivery health** (provider `smtp`). **DNS:** SPF and DKIM are already published by cPanel (`default._domainkey.carpals.ir`); DMARC is `p=none` (monitoring); move it to `p=quarantine` once the pilot's reports are clean. Transactional mail only: the host's banner forbids bulk mail, so marketing mail needs its own provider later.

### SMS

Until the owner chooses an SMS provider (DQ-28), `CARPAL_SMS_PROVIDER=mock`: the SMS gateway behaves like a provider (message ids, delivery statuses, failures) but **no text message leaves the server**. One-time codes are only in `/carpal/data/outbox-sms.jsonl` (readable by root only), the backend log warns every hour, the admin console's System health shows the provider `mock`, and `config.client` tells the PWA to hide phone sign-up and sign-in (`auth.phone_signin_available = false`; people use email). Adding the chosen provider is one adapter in `libs/sms/providers/` (see `vendor-adapter.example.ts`) and its keys `CARPAL_SMS_API_KEY`, `CARPAL_SMS_SENDER_LINE`, `CARPAL_SMS_OTP_TEMPLATE`.

### Maps and address search (Neshan)

Since S26b (owner decision 2026-11-16, DQ-29) the basemap and the address search come from Neshan (www.neshan.org). Two keys, both created in the Neshan panel by the owner:

- **Service key** (backend, never sent to a client): `CARPAL_NESHAN_SERVICE_KEY` and `CARPAL_GEOCODER=neshan` in `/carpal/config/backend.env`. Without `CARPAL_GEOCODER` the backend uses the fixture list only when `CARPAL_ENV=dev` and answers 503 for address search otherwise (staging and prod never serve fixture addresses). `fixture` is refused outside dev. A Neshan outage answers 503 `UNAVAILABLE` (the location editor keeps working by typed address); results are cached for 24 hours. System health in the admin console shows the provider and the requests of today and of 30 days (quota and cost).
- **Web map key** (browsers): restricted in the Neshan panel to `pwa.carpals.ir`, `admin.carpals.ir`, `web.carpals.ir` and `fleet.carpals.ir`; the PWA reads it from `CARPAL_PWA_NESHAN_MAP_KEY`, the console from `CARPAL_ADMIN_NESHAN_MAP_KEY` (their own env files; not in `config.client`). The clients' CSP lists the origins of `region.map.origins`. **Not used in TE1:** the PWA and the console show no basemap yet (TE-DQ-04 c, `pwa/src/server/map-config.ts`), so only the service key is set; add the web map key when the basemap ships.

**Unverified:** Neshan's documentation answered 503 on 2026-11-16 and 2026-11-17, so the endpoints in `libs/geo/neshan-geocoder.ts` (and the test fixtures) come from earlier knowledge, not from a recording. Make one live check on staging with the real key (search, geocode, reverse) before go-live; the adapter header says what to change if an answer differs.

### Monthly odometer prompt

Rule field `odometer_prompt_days` (admin console, Notification rules: default 30, 0 = off, otherwise 14-90). The worker's hourly rule `vehicle.odometer_prompts` asks owners of active personal vehicles (not fleet vehicles, DQ-27) from the digest hour on (Asia/Tehran). Nothing to configure at deployment; migration 0117 is applied by the update script.

### Consent texts

The 13 consent texts are seeded from the owner's reviewed file (backend S26a.T5): review `database/seeds/consent-texts.template.json`, save the approved copy as `consent-texts.json` (`meta.status` `approved`, no `[bracketed]` placeholder left), copy it to `/carpal/config/consent-texts.json` and run, as root:

```bash
sudo bash /carpal/backend/src/backend/deploy/seed-consent-texts.sh
```

Each text becomes a **draft** version of its consent type's document; published versions are never changed, and a second run creates nothing. Then publish each draft in the admin console (**Policies**, A-POL-01): an effective date and a second administrator's approval (four eyes).

### Closed test editions (T1.09)

For Test Editions 1 and 2, sign-up is invite-only and nothing is indexed.

- **Invited testers.** Write the testers' addresses to `/carpal/config/signup-invites.txt`, one per line, with `#`
  for comments. Give the file `chmod 640` and the backend's group. Then set
  `CARPAL_SIGNUP_INVITE_FILE=/carpal/config/signup-invites.txt` in `backend.env` and restart once. After that, edits
  to the file apply without a restart. Any other address gets the usual "check your email" answer, but no account is
  made and no mail is sent. If the file is missing or unreadable, sign-up is closed for everyone and the log says
  `signup invite file unreadable`.
- **No indexing.** `templates/nginx-carpal-proxy.conf` and the PWA's `nginx-carpal-pwa-proxy.conf` add
  `X-Robots-Tag: noindex, nofollow` to every answer of pwa., api., id. and media. The snippets are copied to
  `/etc/nginx/snippets/` at setup. On a server set up before 2026-12-02, copy them again and run
  `nginx -t && systemctl reload nginx`. The admin console sends noindex itself. Check with
  `curl -sI https://<host>/ | grep -i x-robots`. Delete the `add_header X-Robots-Tag` line for the public launch.
- **Console access.** Set `ADMIN_GATE=ip_allowlist` with the staff addresses in `admin-deploy.conf`; see
  `frontend/admin-console/deploy/deploy.md`, "Access gate". Other addresses then get 403 from nginx, and the security keys still apply.
- **Landing page.** During the tests, deploy a landing page that does not link to pwa.: the current pages link to
  it about 25 times. Or leave www. out until the public launch.

### Admin plane

`admin-api` listens on `127.0.0.1:8081` and is **not published**. SEC-ADM-1 puts it behind a private network. Staff use it through the admin console (frontend/admin-console, client `cp-web-admin`, host `admin.<domain>` = `ADMIN_CONSOLE_HOST` in `deploy.conf`): its BFF calls admin-api on the server itself, so admin-api stays unpublished. The console has its own kit, `frontend/admin-console/deploy/` (`admin-setup.sh`, `admin-update.sh`; its `deploy.md` and the staff `runbook.md`); run it after this kit. The console depends on these backend settings, which the template already writes and `admin-setup.sh` checks:

| backend.env                  | value for the console                                                                                           |
| :--------------------------- | :-------------------------------------------------------------------------------------------------------------- |
| `CARPAL_OAUTH_REDIRECT_URIS` | `cp-web-admin` lists `https://<ADMIN_CONSOLE_HOST>/bff/oauth/callback`                                          |
| `CARPAL_WEBAUTHN_ORIGINS`    | contains `https://<ADMIN_CONSOLE_HOST>` (staff security keys); `CARPAL_WEBAUTHN_RP_ID` stays `<DOMAIN>`         |
| `CARPAL_AUTH_WEB_ORIGINS`    | unset (the default takes the WebAuthn origins), or a list that contains `https://<ADMIN_CONSOLE_HOST>`          |
| `CARPAL_OAUTH_CLIENT_JWKS`   | carries the public key of `cp-web-admin` (`oauth-admin-client-keys.json`; the private half goes to `admin.env`) |
| `CARPAL_ADMIN_API_AUDIENCE`  | `https://<ADMIN_HOST>` (admin-api); the console's `CARPAL_ADMIN_API_AUDIENCE` must be the same value            |
| `CARPAL_STRICT_AUTH`         | the same value as the console's (`1`)                                                                           |
| `CARPAL_SIGNIN_URL`          | unset (the console's `/id` proxy serves `<issuer>/signin`, as the PWA's does)                                   |

`CARPAL_MEDIA_CORS_ORIGINS` needs no console entry: the console shows display copies in `<img>`/`<video>` (they need `Cross-Origin-Resource-Policy: cross-origin`, not CORS) and opens other files in a new tab. Reach admin-api by hand through an SSH tunnel: `ssh -L 8081:127.0.0.1:8081 root@<server>`. To publish it to fixed addresses only, set `EXPOSE_ADMIN_API=1` and `ADMIN_ALLOW_IPS="203.0.113.10"` in `deploy.conf`, then re-run `server-setup.sh` before certbot, or edit the nginx site by hand after it.

**Staff accounts (first run).** The pilot has **four ADM** (owner decision DQ-16): three main administrators who do the daily admin work, and one **backup administrator** whose holder and credentials are not disclosed. Four-eyes changes need a second ADM, and recovering an ADM's lost key needs two other ADMs, so with four the platform keeps both working while one administrator is away or locked out. It also needs one MOD and one CRV (only CRV decides Path 2 review approvals); one person may hold several roles, but the backup administrator holds no other role.

**The backup administrator.** A normal ADM account in the system (it appears in the console's staff list to other ADMs, and everything it does is audited like any account), kept out of daily use. Only the owner knows who holds it. Its one-time password, its two security keys and its sheet of recovery codes are kept sealed and apart (for example the keys in one safe and the sheet in another), never in the staff spec's comments, chats or tickets. Use it only when fewer than two main ADMs can act: to approve a four-eyes change or a recovery, or to enable an administrator again. After each use, and once a quarter, the holder signs in once to check that the key still works (the sign-in is audited and the main ADMs can see it). If its sheet or a key may have been seen, create a new sheet and replace the key at once. Its email should be an address only the holder reads, because sign-in codes and security notices go there.

With four ADMs an ADM's lost key is recovered in the console by two other ADMs (backend S16b); the break-glass command below is only for when fewer than two other ADMs are active. Copy `templates/staff-bootstrap.json.example` to `/carpal/config/staff-bootstrap.json`, put the real names and addresses in it and run, as root:

```bash
sudo bash /carpal/backend/src/backend/deploy/staff-bootstrap.sh
```

It creates the accounts that do not exist; accounts that exist are reported and never changed, so it is safe to run again. The admin console's setup script runs it on its first install.

**Initial password (backend S26a, DQ-25).** The template lists the three main administrators `admin100@carpals.ir`, `admin200@carpals.ir` and `admin300@carpals.ir` (owner decision 2026-11-16; each mailbox must be read by its holder only, because the sign-in codes go there); fill in the backup ADM, the MOD and the CRV when they are named (the command warns while the pilot minimum is not met). Put the owner's initial password in `/carpal/config/backend.env` as `CARPAL_STAFF_INITIAL_PASSWORD='…'` **before** running the script: every account it creates gets that password (it is never printed, logged or written to git). Without it each new account gets a one-time password printed once. Give the password to each holder on a separate channel (not the email that receives the codes). Either way the password must be changed at the first console sign-in, within **7 days**: after the password the console asks for the code sent to the email and then a new password of at least 12 characters (not a known breached password, not the initial one); only then comes the security key. No token is issued before the change. After 7 days the initial password is refused like a wrong password; set a new one with:

```bash
sudo bash /carpal/backend/src/backend/deploy/staff-bootstrap.sh --reissue admin200@carpals.ir
```

(audited as `staff.initial_password_reissued`; refused for an account that already chose its own password, which recovers through the console or break glass). The initial password may stay in `backend.env` for the next staff accounts; remove it once every account has signed in.

On the first console sign-in a staff member enters the email and that password, then the code sent to the email (until real email is set up, [Email](#email), it is in `/carpal/data/outbox-mail.jsonl`), then a new password, then registers a **device-bound** passkey: a security key, or a platform passkey that is not synced (Windows Hello; synced iCloud or Google passkeys are refused, SEC-ADM-2). After that every sign-in is password + passkey at `aal3`. Later role changes go through the console (`admin.platform_role_grant`, four eyes).

**Recovery codes and backup keys (S16a).** The first key comes with a sheet of 10 recovery codes (`XXXX-XXXX-XXXX-XXXX-XXXX`), shown once: the staff member writes or prints it and keeps it sealed, apart from the keys. Staff who enrolled before S16a have none; the console asks them to create a set. In the console each staff member can add a backup key (plan two keys per person, OQ-14), remove a key (never the last one) and create a new sheet (the old one stops working). Each of these needs a sign-in within the last 5 minutes.

**Lost security key: recovery in the console (S16b).** The staff member opens "Lost my security key" on the console sign-in and gives their email, their password (or says it is forgotten), one code from their sheet and the code then sent to their email. Every other active ADM gets an email; it only points to the console's recovery queue, nothing can be approved from it. Two ADMs other than the requester each check the person outside CarPal (a call to a number you already know, in person or a video call; never a number or address given in the request), then approve in the console after signing in again; any ADM can reject. The request expires 24 hours after it was opened. The staff member then finishes on the same browser: a new password if it was forgotten, a new device-bound key, a new sheet of codes. Their old keys, codes and sessions stop working, and for 72 hours the account cannot approve changes, grant or revoke roles, enable staff or approve a recovery. Every step is in the audit log (actions `staff.recovery_*`). A disabled staff member cannot recover; enable them first (four eyes).

**Lost security key, fewer than two other admins (break glass).** A lost key normally comes back through the console's recovery flow, which two other ADMs approve (backend S16b). When fewer than two other ADMs are active, or the console cannot be used, the server operator resets the account's keys from the server shell, as root:

```bash
sudo bash /carpal/backend/src/backend/deploy/staff-break-glass.sh <staff email> "<who asked, how you checked it was them>"
```

It disables every security key and the open recovery codes of that account, writes an audit entry as actor `system` with your reason (action `staff.break_glass`), and the running backend then ends the account's sessions and emails the account and every other active ADM (event `staff.break_glass`; if the backend is stopped, at its next start). The next console sign-in asks for the password, a code sent to the account's email and a new device-bound key, and shows a new sheet of recovery codes. Check the person's identity out of band first (a call to a known number, in person), because the command trusts whoever can reach the account's email and password. It refuses unknown accounts and accounts without an active platform role (a disabled staff member is enabled in the console first, four eyes). This replaces the earlier "SQL on the server" fallback (R-08).

The baseline also seeds a bootstrap admin (`CARPAL_ADMIN_EMAIL`) without a password. Either leave it unused, or give it a password with a password reset (the reset link goes to the PWA's `/l/pr` page) and it enrols a passkey on its first console sign-in like the others. Listing its address in `staff-bootstrap.json` adopts it: while it has no sign-in method yet it gets the role and the initial password like a new account (printed as `adopted`).

## Backups, restore and rollback

`0-predeploy.sh` writes `/carpal/backups/<timestamp>/`:

| File                                   | Content                                                                                                 |
| :------------------------------------- | :------------------------------------------------------------------------------------------------------ |
| `code.tar.gz`                          | `/carpal/backend/src`, including `dist/`. `node_modules` is included only with `BACKUP_NODE_MODULES=1`. |
| `config.tar.gz`                        | `/carpal/config` (secrets: keep backups private)                                                        |
| `letsencrypt.tar.gz`                   | `/etc/letsencrypt` (certificates, their private keys and the Let's Encrypt account; since te1-rc2)      |
| `carpal.dump`, `carpal_analytics.dump` | `pg_dump -Fc` of both databases                                                                         |
| `globals.sql`                          | Roles and their password hashes (`pg_dumpall --globals-only`)                                           |
| `data.tar.gz`                          | `/carpal/data` (outbox files, dead letters)                                                             |
| `upload/`                              | Copy of `/carpal/upload`. Unchanged files are hard links to the previous backup, so they cost no space. |
| `MANIFEST`, `SHA256SUMS`               | When, what release, and checksums                                                                       |

The newest `KEEP_BACKUPS` folders are kept. They sit on the same disk, so also copy them off the server regularly, for example `rsync -a /carpal/backups/ backup-host:/carpal-backups/` from a cron job. The `upload/` folders are hard-linked, so use `rsync -aH` to keep them small.

### Nightly backup

`sudo bash backup.sh --install` installs the `carpal-backup` timer: every night at `BACKUP_TIME` (default 03:15 server time, up to 10 minutes later) it runs `0-predeploy.sh --no-stop`. `pg_dump` takes a consistent snapshot while the service runs. Nightly and update backups share the `KEEP_BACKUPS` folders, so 7 keeps about a week. `sudo bash backup.sh` runs one now; `--status` shows the timer, the last run and the newest folders.

**Off the server.** Without an off-server copy, a lost disk loses the backups too. Set both in `/carpal/config/deploy.conf` and run `--install` again:

| Setting                | Value                                                                                                                                                                                                                                          |
| :--------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BACKUP_AGE_RECIPIENT` | The public key (`age1...`) of an [age](https://age-encryption.org) key pair made on the owner's machine (`age-keygen -o carpal-backup.key`). The private key never comes to the server; keep it with the secrets, without it nothing restores. |
| `BACKUP_REMOTE`        | An rsync-over-ssh target, e.g. `backup@host:/srv/carpal-backups/`. The ssh key is `BACKUP_SSH_KEY` (default `/carpal/config/backup_ed25519`, mode 600), and the host must already be in `/root/.ssh/known_hosts`.                              |

Each night one file `<timestamp>.tar.age` goes to the target; delete old ones there (retention is the target's job). To restore: `age -d -i carpal-backup.key <timestamp>.tar.age | tar -x`, then proceed as in "Moving to a new server" below. A failed run shows in `systemctl status carpal-backup` and `systemctl --failed`; add that to the daily look ([Observability](#observability)).

### Rollback

Pick the backup taken just before the failed update:

```bash
B=/carpal/backups/20261025-101500           # the backup to return to
systemctl stop carpal-backend

# 1. Code (and its build)
mv /carpal/backend/src /carpal/backend/src.failed-$(date +%s)
mkdir -p /carpal/backend/src && tar -xzf $B/code.tar.gz -C /carpal/backend/src
ln -sfn /carpal/data /carpal/backend/src/backend/.data
bash /carpal/backend/src/backend/deploy/2-build.sh --quick --skip-db      # node_modules + dist for that code

# 2. Databases: only if the failed update migrated them. Everything written since the backup is lost.
#    The dumps are read by root (<): the postgres user cannot open files in /carpal/backups.
cd /tmp
for db in carpal carpal_analytics; do
  runuser -u postgres -- pg_restore --list <"$B/$db.dump" >/dev/null || break     # an unreadable dump: nothing is dropped
  runuser -u postgres -- dropdb --if-exists "$db"
  runuser -u postgres -- pg_restore --create -d postgres <"$B/$db.dump"
done

# 3. Uploads: rarely needed (updates never change them)
# rsync -a --delete $B/upload/ /carpal/upload/

bash /carpal/backend/src/backend/deploy/3-permissions.sh
bash /carpal/backend/src/backend/deploy/4-start.sh
```

`pg_restore --create` recreates each database with its owner, locale and per-database role settings. The roles themselves are cluster-wide and survive an update. `globals.sql` restores them on a new server (`runuser -u postgres -- psql -d postgres <globals.sql`) before the dumps. Once the rollback works, delete `/carpal/backend/src.failed-*`.

### Moving to a new server

Also the recovery after a lost server. Rehearsed on 2026-12-11: 28 minutes from an empty Ubuntu 24.04 to a checked system (limit: 4 hours). The old `backend.env` comes back with the configuration; with another `CARPAL_MASTER_SECRET` the encrypted uploads cannot be read.

1. Point DNS at the new server, add swap, and upload the repository to the staging folder, as for a [first deployment](#first-deployment). Copy the backup folder to the server too, outside `/carpal` (mode 700).
2. Run `server-setup.sh` twice (the first run writes `deploy.conf`; set `DOMAIN` and `LETSENCRYPT_EMAIL` before the second).
3. Restore, as root:

   ```bash
   B=/home/root/restore/20261211-143940         # the backup folder
   (cd $B && sha256sum -c SHA256SUMS)
   cd /tmp
   tar -xzf $B/config.tar.gz -C /carpal          # replaces the configuration server-setup.sh made
   runuser -u postgres -- psql -d postgres <$B/globals.sql     # "role already exists" errors are expected
   for db in carpal carpal_analytics; do
     runuser -u postgres -- dropdb --if-exists "$db"
     runuser -u postgres -- pg_restore --create -d postgres <"$B/$db.dump"
   done
   tar -xzf $B/data.tar.gz -C /carpal/data
   rsync -a $B/upload/ /carpal/upload/
   ```

4. Run steps 1 to 4 (`1-sync.sh` to `4-start.sh`). `2-build.sh` must print `0 pending`.
5. Certificates: with `letsencrypt.tar.gz` in the backup, `tar -xzf $B/letsencrypt.tar.gz -C /etc`. Then run the `certbot --nginx` command of the first deployment with `--reinstall` added. Without the file, leave `--reinstall` out: certbot requests new certificates (Let's Encrypt allows 5 per week for the same names).
6. Run `pwa-setup.sh`, then `admin-setup.sh` (both keep the restored `pwa.env` and `admin.env`), then `certbot --nginx --reinstall -d admin.<domain>`.
7. The timers and the PostgreSQL tuning are not in the backup: run `observability.sh` and `backup.sh --install`.
8. Check: sign in with an existing account, open a stored photo, and run `mail-test.sh`. Then delete the copied backup folder.

## Operations

| Task                    | Command                                                                                                                                 |
| :---------------------- | :-------------------------------------------------------------------------------------------------------------------------------------- |
| Status                  | `systemctl status carpal-backend`                                                                                                       |
| Live log                | `journalctl -u carpal-backend -f` (JSON lines; pipe through `jq` if installed)                                                          |
| Errors of the last hour | `journalctl -u carpal-backend --since -1h -p warning`                                                                                   |
| Restart                 | `bash /carpal/backend/src/backend/deploy/4-start.sh` (or `systemctl restart carpal-backend`)                                            |
| Health                  | `curl -s http://127.0.0.1:8080/v1/health` (uptime monitors: use GET; HEAD answers 405 by design, T2.2 F4)                               |
| Mail the backend "sent" | `tail -n 5 /carpal/data/outbox-mail.jsonl` (verification links, codes, invitations)                                                     |
| Database status         | `cd /carpal/backend/src/backend && set -a && . /carpal/config/backend.env && . /carpal/config/db-admin.env && set +a && pnpm db:status` |
| psql                    | `runuser -u postgres -- psql -d carpal`                                                                                                 |
| Deploy logs             | `ls /carpal/logs/`                                                                                                                      |
| Disk                    | `du -sh /carpal/*`                                                                                                                      |
| Certificates            | `certbot certificates`, renewal test `certbot renew --dry-run`                                                                          |

Expected startup warnings in the log: `GD-06` (strict auth off), `GD-04` (lite infrastructure) and `GD-05` (501 for unimplemented operations). With `CARPAL_MCP_MODE=stub` you also get `GD-35`.

## Observability

`observability.sh` (T1.12) sets up what a test edition needs to read a load run or an incident afterwards. Run it once after `server-setup.sh`; it is safe to run again. The first run restarts PostgreSQL (to load `pg_stat_statements`) and then the backend, so run it outside a test window.

| What                             | Where to read it                                                                                                                                                                                                                |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CPU, memory, swap, disk, network | `sar -u`, `sar -r`, `sar -S`, `sar -d`, `sar -n DEV` (every 15 s, 31 days; another day: `sar -r -f /var/log/sysstat/sa<DD>`)                                                                                                    |
| Memory and CPU time per service  | `/carpal/logs/metrics/proc-YYYYMMDD.csv` (every 15 s, all `carpal-*` services plus the PostgreSQL connection count, 35 days)                                                                                                    |
| Backend heap and event-loop lag  | `journalctl -u carpal-backend -o cat \| grep '"msg":"runtime"'` (every `CARPAL_RUNTIME_METRICS_INTERVAL_S` seconds, 15 in the template; 0 turns it off)                                                                         |
| Requests and latency             | `journalctl -u carpal-backend -o cat \| grep '"msg":"request"'` (`status`, `latency_ms`, `operation` per request)                                                                                                               |
| Slow and frequent statements     | Statements over 500 ms in `journalctl -u postgresql@16-main`; totals: `runuser -u postgres -- psql -d carpal -c 'SELECT calls, round(mean_exec_time) ms, query FROM pg_stat_statements ORDER BY total_exec_time DESC LIMIT 20'` |
| Error-rate alert                 | `journalctl -t carpal-alert` and `/carpal/logs/alerts.log`: every 5 minutes, more than 5 answers 5xx or 10 error lines in the last 5 minutes (`ALERT_5XX`, `ALERT_ERRORS`)                                                      |
| Log retention                    | journald 30 days (at most 2 GB); nginx logs rotated daily, 30 kept                                                                                                                                                              |

**Owner actions** (outside the server):

1. **Outside uptime check.** Point a free uptime monitor at `https://api.<domain>/v1/health`, `https://pwa.<domain>/` and `https://admin.<domain>/` every 5 minutes, with mail to the admin address. Use **GET**: `/v1/health` answers HEAD with 405 by design (T2.2 F4). Until real SMTP is set this is the only alert that reaches a person.
2. **Daily look during a test edition.** `journalctl -t carpal-alert --since -1d`, `systemctl status carpal-backup`, `sar -r` (memory and swap), `df -h /carpal`, and the System health page of the admin console.

## Known limitations

These come from lite mode and the current state of the code. They are not caused by these scripts. Each one is tracked in `backend/BE-Integration-plan.json` (`carried_items`) or `risk_control_plan.json`.

1. **No outgoing SMS or push; mail only once set up.** Mail goes out through the cPanel mailbox once `CARPAL_MAIL_TRANSPORT=smtp` is set ([Email](#email)); until then it is written to `/carpal/data/outbox-mail.jsonl`. SMS runs on the mock provider ([SMS](#sms)) and push on the file sink: those messages are only in `/carpal/data/outbox-*.jsonl`. The SMS provider is DQ-28, push is NI-07.
2. **Restarts sign everybody out.** Sessions, rate-limit windows, idempotency records and queued jobs are in memory. A restart (every deployment) drops them. Events are safe: the outbox lives in PostgreSQL and is relayed after the restart. Media processing is re-queued by its sweep. Other background jobs that were waiting in the queue may have to be requested again. The search index is rebuilt from the database at startup (`CARPAL_SEARCH_REBUILD_ON_START`). Redis, NATS and OpenSearch adapters (full mode) are NI-06.
3. **Client IP behind the BFFs.** Since S26c the backend reads `X-Forwarded-For` from nginx (`CARPAL_TRUSTED_PROXIES`), so the mobile app's and other direct clients' requests are counted per client. The PWA and the admin console send the signed `CarPal-Forwarded-Client` header for their browsers (console AC14b.T7; PWA PB-12, 2026-12-02), so `backend.env.template` no longer raises the IP windows (`CARPAL_RATE_LIMITS` commented out: the 40 §2.8 defaults apply) and nginx keeps per-client limits with the contract's values (`templates/nginx-carpal.conf`). On a server that already has a `backend.env`, remove the `CARPAL_RATE_LIMITS` line by hand once the new PWA and console are deployed with their `private_key_jwt` keys. Left: a BFF without its key sends no header, so its visitors share the `127.0.0.1` bucket and their audit `ip_prefix` is `127.0.0.0`; the BFF's own `/oauth/token` calls (refresh, anonymous grant) also come from `127.0.0.1`.
4. **`prod` is not reachable yet** ([Environment choice](#environment-choice)). App attestation and the rest of NI-01, and the portal and admin BFFs (NI-08).
5. **The admin plane's only browser path is the admin console** on `admin.<domain>`, deployed with its own kit (`frontend/admin-console/deploy/`; [Admin plane](#admin-plane)). Until that kit has run there is none. The backend side (S12: DPoP + `private_key_jwt` for `cp-web-admin`, staff passkey enrolment, `admin.staff_me`, the staff bootstrap) is in place.
6. **AI is off** (`CARPAL_MCP_MODE=unavailable`) until the real MCP gateway exists (NI-09). `stub` is fine for demos.
7. **Media domain.** 40 SEC-UP wants media on a separate registrable domain. Since S26b (NI-22) the planned media host is `media.carpals.ir`, a subdomain of the apps' own registrable domain, so the separation SEC-UP asks for is not there yet (owner point: register a second domain for media before public launch). `media.<domain>` works, but then user uploads are served from the same registrable domain as the apps, which weakens the origin isolation SEC-UP asks for. Whatever host serves media, it must answer `Cross-Origin-Resource-Policy: cross-origin` (the storage listener does; `4-start.sh` checks it). Never add `same-origin` in nginx or a CDN: the PWA and the admin console show display copies in `<img>` from another origin, and the browser would block them (R-23).
8. **One server, one process.** There is no high availability. Load scales only vertically, until full mode exists.
9. **Redacted images and a CDN (full mode, later).** In lite mode, `admin.case_action` `apply_redaction` replaces the display copy and the thumbnail on this server at once, and signed links are `no-store`. Once media is served through a CDN (full mode), the old display and thumbnail copies may stay in the CDN cache until they expire, because the backend does not purge the CDN yet (deferred to the next phase, NP-06 in `backend/BE-Integration-plan.json` → `carried_items`). Until then, keep the CDN cache time of media short, or purge the two keys by hand after a redaction.

## Troubleshooting

| Symptom                                                                | Cause and fix                                                                                                                                                                                                                   |
| :--------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `$'\r': command not found`                                             | The scripts were saved or uploaded with Windows line endings. Set WinSCP to Binary mode, or run once: `sed -i 's/\r$//' /home/root/staging/backend/deploy/*.sh`. `backend/deploy/.gitattributes` keeps LF on Windows checkouts. |
| `contract:check` / `openapi:check` fail on the server but pass locally | Files changed in transfer (WinSCP Text mode), or the upload is incomplete. Re-upload in Binary mode.                                                                                                                            |
| `server-setup.sh`: cluster "holds databases"                           | The default cluster under `/var/lib/postgresql` is in use. Dump it, or move it with `pg_dropcluster`/`pg_createcluster -d /carpal/db/16/main` by hand.                                                                          |
| `2-build.sh`: `Docs/43.db_setup.sql changed since install`             | A schema change without a migration ([Database changes](#database-changes)).                                                                                                                                                    |
| `2-build.sh`: `JavaScript heap out of memory`                          | Too little RAM. Add swap, or lower the work: `RUN_TYPECHECK=0` in `deploy.conf`. CI type-checks every push.                                                                                                                     |
| `4-start.sh`: not healthy, log says `Invalid configuration:`           | A value in `backend.env` failed validation. The message names the key.                                                                                                                                                          |
| Log or `2-build.sh`: `startup check failed: …` / `preflight: …`        | A development shortcut the pilot must not run with; the message names the setting ([Startup checks](#startup-checks-s26c-ni-18)).                                                                                               |
| `403 CSRF_FAILED` from `id.<domain>`                                   | A browser page on an origin that is not allowed posted to `/v1/auth/*`. Add the origin to `CARPAL_AUTH_WEB_ORIGINS` if it is one of yours.                                                                                      |
| Log: `password authentication failed for user "carpal_api"`            | The role passwords in `backend.env` differ from the ones installed. Restore the old `backend.env`, or set the role password in psql (`ALTER ROLE carpal_api PASSWORD '…'`).                                                     |
| `502 Bad Gateway` from nginx                                           | The service is down or still starting: `systemctl status carpal-backend`, `journalctl -u carpal-backend -n 100`.                                                                                                                |
| `429` for many users at once                                           | The per-client nginx limits are too tight for users behind carrier NAT. Raise `rate`/`burst` in `/etc/nginx/sites-available/carpal`, then `nginx -t && systemctl reload nginx`.                                                 |
| Uploads fail with `413`                                                | Bigger than `client_max_body_size` on `media.<domain>` (105 MB). The backend's own limit is 100 MiB.                                                                                                                            |
| `3-permissions.sh`: `cannot write uploads`                             | `/carpal/data/objects` is not a link to `/carpal/upload`. Re-run `1-sync.sh`.                                                                                                                                                   |
