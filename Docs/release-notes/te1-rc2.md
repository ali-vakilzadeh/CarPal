# Release notes: te1-rc2

Second release candidate of Test Edition 1, 2026-12-11. It contains the fixes from the recovery, rollback and key-rotation rehearsals on the reinstalled staging server. Only the deploy kits and their documents changed since [te1-rc1](te1-rc1.md): no application code, no migrations, no new settings.

## What changed

| File                                  | Change                                                                                                                                                                                                                                                                       |
| :------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backend/deploy/deploy.md`, Rollback  | **The old database commands deleted the database and then could not restore it**: the `postgres` user cannot read `/carpal/backups`. The corrected commands also check each dump before anything is deleted. Do not use the Rollback section of te1-rc1 or any earlier copy. |
| `backend/deploy/deploy.md`, new parts | Exact commands for moving to a new server, for replacing the client keys and for replacing the database role passwords. The key commands no longer show private keys on the screen.                                                                                          |
| `backend/deploy/0-predeploy.sh`       | Backups now include the TLS certificates (`letsencrypt.tar.gz`). The file holds private keys, like `config.tar.gz`. It was created and checksummed on staging; the recovery itself used certificates saved by hand, not this file.                                           |
| `pwa/deploy/pwa-setup.sh`             | On a new server with a restored `pwa.env`, Redis gets the password from that file. Before, it got a new one and sign-in sessions could not work.                                                                                                                             |
| `pwa-update.sh`, `admin-update.sh`    | No false `ERROR` line on the first release.                                                                                                                                                                                                                                  |

## Updating

Upload and run the usual update. On a test server, check that `admin.env` has `CARPAL_ADMIN_ENV=staging`: the template writes `prod`, and the console then warns that changes affect real users.

## Rehearsal results (staging, 2026-12-11)

| Rehearsal                                                 | Result                                                                                                                                                                                                                                                                  |
| :-------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Recovery from a backup onto an empty server               | 28 minutes from the first command to the last check (limit: 4 hours). Sign-in with an existing password, the demo shops and an encrypted photo all worked. The mail server accepted a test email; its arrival in the inbox was not checked. No event was lost or stuck. |
| Rollback of an update, including the databases            | 54 seconds with the corrected commands. All data was back.                                                                                                                                                                                                              |
| New client keys and new passwords for nine database roles | Done in 11 seconds. Sign-in on the PWA works with the new keys. Staff sign-in to the console with its new key is not tested yet: it needs a security key.                                                                                                               |

## Known limits

Those of te1-rc1 still apply, with these changes:

- `admin-2@carpals.ir` now has an administrator account. Actions that need a second approver can be used once both administrators have signed in for the first time.
- Missing pages now show their message on staging too.
- **A lost server still means lost data unless somebody copied a backup away by hand.** Automatic copies to another machine start with the production server.
