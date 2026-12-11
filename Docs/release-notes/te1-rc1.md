# Release notes: te1-rc1

First release candidate of Test Edition 1 (car owner PWA and admin console), 2026-12-11. The backend, the PWA and the admin console are in the same commit and share this tag. This is the first tag in the repository, so changes are counted from commit `e19ea09` (2026-11-26), where the integration plan `backend/BE-Integration-plan.json` starts.

**Not ready for testers yet.** The second install, the restore drill and the rollback rehearsal (plan T2.2 and T2.3) run after the staging VPS is reinstalled. Fixes from them go into `te1-rc2`.

## Versions

| Part                      | Version                                                       |
| :------------------------ | :------------------------------------------------------------ |
| API contract              | 1.5.0 (frozen, unchanged since the start of the plan)         |
| Database migrations       | 0100 to 0117 (18 files), none new since the start of the plan |
| Next.js (PWA and console) | 16.4.5                                                        |
| Server                    | Ubuntu 24.04, PostgreSQL 16, lite mode (one backend process)  |

A correct install prints `Migrations: 18 applied` and `Baseline: up to date`.

## Settings

Complete lists with comments are in the templates. These are the differences since the start of the plan.

### `backend.env`

| Setting                             | Change  | Meaning                                                                                                                                                                         |
| :---------------------------------- | :------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `CARPAL_SIGNUP_INVITE_FILE`         | new     | Only addresses in this file can sign up. **Set it for a closed test** (`/carpal/config/signup-invites.txt`): the template has it commented out, and without it sign-up is open. |
| `CARPAL_RUNTIME_METRICS_INTERVAL_S` | new     | Seconds between memory and event-loop log lines. Template: 15. 0 turns them off.                                                                                                |
| `CARPAL_RATE_LIMITS`                | removed | Commented out in the template. Delete the line from an existing `backend.env`: each visitor now has their own limit, so the raised values are no longer needed.                 |
| `CARPAL_MAIL_FROM`                  | changed | The default sender is now `noreply@carpals.ir` (was `no-reply@`). It must match the mailbox in `CARPAL_SMTP_URL`.                                                               |

For real email, set `CARPAL_MAIL_TRANSPORT=smtp` and `CARPAL_SMTP_URL`. The host must be `mail.carpals.ir`: `smtp.carpals.ir` shows a self-signed certificate, and the backend refuses it. See `backend/deploy/email_setup_guide.md`.

### `pwa.env`

| Setting                      | Change  | Meaning                                                                   |
| :--------------------------- | :------ | :------------------------------------------------------------------------ |
| `CARPAL_PWA_WORKSHOP_SIGNUP` | new     | 0 hides Workshop sign-up. Keep 0 for Test Edition 1.                      |
| `CARPAL_PWA_TERMS_VERSION`   | removed | The PWA now reads the version in force from the backend. Delete the line. |
| `CARPAL_PWA_PRIVACY_VERSION` | removed | The same.                                                                 |

### Deploy kits

| File                                   | Change                                                                                                                                                             |
| :------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `deploy.conf` (backend)                | New: `BACKUP_TIME`, `BACKUP_AGE_RECIPIENT`, `BACKUP_REMOTE`, `BACKUP_SSH_KEY`. Leave the last three empty during the tests: backups then stay on the server.       |
| `pwa-deploy.conf`, `admin-deploy.conf` | `RUN_UNIT_TESTS` is 0 by default. Run `pnpm check` on the PC before the upload.                                                                                    |
| nginx site of the backend              | Sign-in limit per address raised from 2 to 10 requests a minute, burst 30. On an existing server change the `carpal_signin` line by hand: certbot edits that file. |
| `admin.env`                            | No change.                                                                                                                                                         |

## What changed

**Car owner PWA**

- Legal and consent texts come from the backend, in the version in force.
- Sign-in and sign-up use email only while SMS is not connected.
- Support requests are inside the app (Settings, Help).
- The garage asks for the monthly odometer reading.
- Maps show the built-in background. No map provider is contacted.
- Missing and forbidden pages show a proper message. Before this release the production build showed a blank page.
- Each visitor has their own rate limit.

**Backend**

- Sign-up can be limited to invited addresses.
- A lost database connection no longer stops the backend.
- `staff-bootstrap.sh` can give the first administrator (`CARPAL_ADMIN_EMAIL`) a password. Before, that account could never sign in.
- `pnpm load:seed-providers` creates demo shops for the tests. It refuses to run in production.

**Provider Workshop**

- Replies to reviews and questions are in the code, but Workshop sign-up stays closed until Test Edition 2.

**Operations**

- `backup.sh`: nightly backup with a timer.
- `observability.sh`: server and service metrics, slow statements, an error-rate alert.
- `backend/tools/load`: the load-test scenarios.
- The three deploy kits no longer share installed files, so updating one app cannot break another.

## Known limits

- **Every backend restart or deployment signs everybody out.** No data is lost. Tell testers before a deployment.
- **Address search does not work.** Neshan refuses the search service for our key (error 485). Geocoding and reverse geocoding work.
- **Legal and consent texts on staging are placeholders.** The final texts must be in place before testers are invited.
- **There is only one administrator.** Actions that need a second approver wait until `admin-2@carpals.ir` has an account.
- **Backups stay on the server** during the tests. The copy to another machine is switched on with the production server.
- **SMS and push do not leave the server.**

Open security points: `backend/deploy/security-register.md`.

## Tests

- Backend integration suite: 1038 of 1041 passed. The other 3 were test problems (fixed dates, leftover accounts), were fixed, and passed on the rerun of their suites.
- PWA: `pnpm check` passed (875 tests). Strict end-to-end run: 94 passed, 4 failed, 6 skipped and 4 did not run. The 4 failures passed when run alone.
- Admin console: strict end-to-end run, 85 passed, 5 skipped, 0 failed.
- These runs are from 2026-12-08. The only application code changed since then is the default sender address in the backend, checked with its unit tests and type check.
