# Deploying the CarPal business web portal

The business web portal (`frontend/business-web`, client `cp-web-portal`) runs on the same Ubuntu 24.04 server as the
backend, at `https://web.<DOMAIN>` (`PORTAL_HOST`). It is a Next.js server with its own BFF on `127.0.0.1:3400`,
behind nginx. This kit follows the other kits: WinSCP uploads the repository to `/home/root/staging`, then two bash
scripts run as root.

| File                                  | What it does                                                                                                          |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `portal-setup.sh`                     | once (safe to re-run): packages, Node.js, user `carpal-portal`, key, `portal.env`, backend settings, unit, nginx, TLS |
| `portal-update.sh`                    | every release: copy, build, swap, start, health checks, automatic rollback                                            |
| `portal-deploy.conf.example`          | defaults; overrides go to `/carpal/config/deploy.conf` (shared) or `/carpal/config/portal-deploy.conf`                |
| `templates/portal.env.template`       | `/carpal/config/portal.env`, written once                                                                             |
| `templates/carpal-portal.service`     | the systemd unit (hardened; `next start` on 127.0.0.1 only)                                                           |
| `templates/nginx-carpal-portal*.conf` | the nginx site for `web.<DOMAIN>` and its proxy settings, with per-address limits on sign-in                          |

## Requirements

- The backend kit has run (`backend/deploy/deploy.md`), the backend answers on `127.0.0.1:8080` and serves at least
  the contract version the portal was generated for (`src/lib/api/generated/operations.ts`; `portal-update.sh` checks
  the `carpal-contract` header).
- DNS: an A/AAAA record for `web.<DOMAIN>` that points at this server (the landing host's wildcard record does not).
  Check it from outside, for example `nslookup web.<DOMAIN> 1.1.1.1`, before certbot.
- RAM + swap of about 4 GB for `next build` (the 2 GB staging server has a 2 GB swap file).

## Backend settings

The backend template already writes the portal's redirect URI (`cp-web-portal` in `CARPAL_OAUTH_REDIRECT_URIS`) and
passkey origin (`CARPAL_WEBAUTHN_ORIGINS`). Two more settings depend on the portal's key and origin:

| Setting                     | Value                                                                        |
| --------------------------- | ---------------------------------------------------------------------------- |
| `CARPAL_OAUTH_CLIENT_JWKS`  | carries the public key of `cp-web-portal` (`oauth-portal-client-keys.json`)  |
| `CARPAL_MEDIA_CORS_ORIGINS` | lists `https://web.<DOMAIN>`: the portal's browsers upload to the media host |

With `UPDATE_BACKEND_ENV=1` (the default), `portal-setup.sh` adds whichever is missing, keeps the old file in
`/carpal/backups/backend.env-<time>` and restarts the backend. The restart interrupts the PWA's and the console's
backend calls for a few seconds. With `UPDATE_BACKEND_ENV=0` it only warns, and you edit `backend.env` and restart.
It also warns when the redirect URI, the WebAuthn origin, `CARPAL_API_AUDIENCE` or `CARPAL_STRICT_AUTH` do not match.

The key pair lives in `/carpal/config/oauth-portal-client-keys.json` (root only). The backend's `server-setup.sh`
makes it on new servers; on a server set up before the portal, `portal-setup.sh` makes it with the uploaded
`backend/deploy/gen-client-keys.mjs --portal`. Neither script ever replaces an existing key file. Rotation:
backend `deploy.md` "Client keys".

## First deployment

1. Upload the repository with WinSCP to `/home/root/staging`: at least `frontend/business-web`, `shared` and
   `backend/deploy`, without `node_modules`, `.next`, `test-results` and `.data`.
2. Optional: put portal-only overrides in `/carpal/config/portal-deploy.conf`. On the staging server:
   `PORTAL_ENV=staging` and `RUN_CERTBOT=1` once DNS points at it.
3. `sudo bash /home/root/staging/frontend/business-web/deploy/portal-setup.sh`
4. It writes `/carpal/config/portal.env` once. Review it; it is never overwritten. With `FIRST_DEPLOY=1` the setup
   ends by running `portal-update.sh`, which builds and starts the first release. Afterwards put `FIRST_DEPLOY=0` in
   `/carpal/config/portal-deploy.conf`: otherwise every re-run of the setup redeploys and signs business users out.
5. Check `https://web.<DOMAIN>/` (below).

## Updates

Upload the changed repository to `/home/root/staging`, then:

```bash
sudo bash /home/root/staging/frontend/business-web/deploy/portal-update.sh
```

Run `pnpm check` on the PC first: the server runs typecheck and the build, not the unit tests (they read `backend/`
and `Docs/`, which the kit does not upload). The portal is down from the stop to the end of the health check (a few
minutes), and the restart signs every business user out (`CARPAL_WEB_SESSION_STORE=lite`). The apps on this server
share root's pnpm store: after an update, restart and check every app service once (`carpal-pwa`, `carpal-admin`,
`carpal-portal`).

## After each deployment

- `https://web.<DOMAIN>/` redirects to `/<locale>/…` and, signed out, through `/bff/login` to
  `https://web.<DOMAIN>/id/signin?interaction_id=…`. An error page instead of the sign-in form usually means the
  backend lacks the portal's redirect URI or public key (`journalctl -u carpal-backend`).
- Sign in with a business account and open the dashboard: that is the only check of `private_key_jwt` at
  `/oauth/token` and of the DPoP-bound API calls.
- `journalctl -u carpal-portal -n 100` shows no `Invalid business web environment`.

## Rollback

`portal-update.sh` keeps the previous release in `/carpal/backups/portal-<time>` and puts it back by itself when the
new one does not build or answer (`AUTO_ROLLBACK=1`). By hand:

```bash
systemctl stop carpal-portal
mv /carpal/portal/src /carpal/backups/portal-broken-$(date +%s)
mv /carpal/backups/portal-<time> /carpal/portal/src
systemctl start carpal-portal
```

## Changing the host

`portal.env` is written once, so a new `PORTAL_HOST` does not reach it: edit `CARPAL_WEB_ORIGIN` there, the backend's
`CARPAL_OAUTH_REDIRECT_URIS`, `CARPAL_WEBAUTHN_ORIGINS` and `CARPAL_MEDIA_CORS_ORIGINS`, re-render the nginx site
(remove `/etc/nginx/sites-available/carpal-portal`, run `portal-setup.sh`), then certbot.

## Troubleshooting

- **The service stops at start:** `journalctl -u carpal-portal` names the bad `portal.env` key
  (`src/server/env.ts`).
- **Sign-in answers `invalid_client`:** the backend's `CARPAL_OAUTH_CLIENT_JWKS` lacks the public half of the key in
  `portal.env`. Run `portal-setup.sh` again (it compares them) or follow backend `deploy.md` "Client keys".
- **Uploads fail with a CORS error:** `CARPAL_MEDIA_CORS_ORIGINS` lacks `https://web.<DOMAIN>`.
- **`next build` is killed:** not enough memory. Add swap (`fallocate -l 2G /swapfile2 && chmod 600 /swapfile2 &&
mkswap /swapfile2 && swapon /swapfile2`) or stop other services during the build.
- **`$'\r': command not found`:** the scripts were uploaded with Windows line ends. The kit's `.gitattributes` keeps
  LF; upload from a fresh checkout, or run `sed -i 's/\r$//' *.sh templates/*`.
- **Web push:** the push card stays hidden until the backend's push sender exists (PRV-BR-06) and
  `CARPAL_WEB_VAPID_PUBLIC_KEY` is set in `portal.env`.
