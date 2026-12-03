# Load tests (k6)

The load-test harness of the test editions (`BE-Integration-plan.json` T1.11, `stress_scenarios` S-01 to S-10). The
scripts play the real browser paths through the PWA's BFF: cookies, CSRF, `/id` with proof of work, and the BFF's own
token calls with `private_key_jwt` and DPoP. Each run writes a result file with p50/p95/p99, errors and throughput.

## Rules

- **Never load from the app server.** Run k6 on a separate machine, inside an announced window.
- **Target only the rehearsal or test-edition deployment.** There is no default URL, so `PWA_URL` (and `CONSOLE_URL`
  for S-08) must be set every time. Never point a run at production users.
- **Never load a third party** (TE-DQ-09). S-01 requests map pins only, never Neshan style or tile URLs. S-05 starts
  triage only with `TRIAGE=1`, and only when the backend's AI is a local mock. S-02 sends no mail unless
  `SEND_CODES=1` is set with a catch-all domain you own.
- **Rate limits.** After PB-12 every virtual user from one load machine shares one visitor address, so they share
  every per-address limit:
  - _Capacity runs_ (`load`, `soak`, `spike`) need raised windows for the run. Enable the commented
    `CARPAL_RATE_LIMITS` line in the rehearsal server's `backend.env` (see `deploy/templates/backend.env.template`),
    restart, run, then put the line back and restart again. Announce both changes.
  - _A separate `PROFILE=limits` run_ (5 VUs for 1 minute) with the normal limits proves that the limits fire. Its
    result file counts the `429` answers in `rate_limited`, and these are not counted as errors.

## Install

k6 is a single binary, from <https://grafana.com/docs/k6/latest/set-up/install-k6/>, on the load machine. On a
developer machine without an install, unzip a release into `backend/.tools/k6/`, which git ignores.

## Seeded accounts

Sign-up through `/id` needs the email code, which a script cannot read on the server. The signed-in scenarios (S-03
to S-06, S-09, S-10) therefore use accounts that are seeded on the server:

```sh
# on the rehearsal server (not on production), from /carpal/app/backend with backend.env loaded
CARPAL_LOAD_PASSWORD='<a long password>' pnpm load:seed-users 200 --allow-non-dev --out /tmp/users.json
```

- The tool creates `load-0001@load.carpal.test` and onwards. The accounts are active, with a verified email and the
  terms and privacy versions in force accepted.
- It writes `{ password, users, vehicle }`. Copy that file to the load machine as `backend/tools/load/data/users.json`,
  or name it with `USERS_FILE`. The `data/` and `results/` folders are git-ignored.
- Running it again keeps the accounts that exist and adds the missing ones. Keep `CARPAL_LOAD_PASSWORD` the same
  between runs.
- Each VU signs in once with its own account and adds one vehicle the first time it runs.

## Running

```sh
cd backend/tools/load
mkdir -p results                                                        # k6 does not create it
k6 run -e PWA_URL=https://pwa.<rehearsal host> -e PROFILE=smoke scenarios/s01-discovery.js
k6 run -e PWA_URL=… -e PROFILE=load -e VUS=50 -e HOLD=15m scenarios/s04-garage.js
k6 run -e PWA_URL=… -e PROFILE=soak -e VUS=100 scenarios/mixed.js      # S-09
k6 run -e PWA_URL=… -e PROFILE=spike -e VUS=100 scenarios/mixed.js     # S-10
k6 run -e PWA_URL=… -e PROFILE=limits scenarios/s01-discovery.js       # the limits fire
```

Profiles (`lib/profiles.js`), all sized by `VUS` (default 10):

| Profile  | Shape                                                                                    |
| -------- | ---------------------------------------------------------------------------------------- |
| `smoke`  | 1 VU, 1 iteration. Checks that the script still works. Run it first, after every deploy. |
| `load`   | Ramps to `VUS` over 2 min, holds for `HOLD` (default 10m), then ramps down.              |
| `soak`   | 50 % of `VUS` for `SOAK_DURATION` (default 4h).                                          |
| `spike`  | `VUS`, then 5x `VUS` for 2 min, then back to `VUS`.                                      |
| `limits` | 5 VUs for 1 min against the normal rate limits. `429` is expected.                       |

`DEBUG=1` prints every answer of 400 and above. Failed checks are listed at the end of the text summary and in the
result file (`failed_checks`).

Result files go to `results/<scenario>-<profile>-<time>.json`, or to the folder named by `OUT_DIR`. Each file holds:

- latency p50/p95/p99 and maximum, overall and per call (`by_name`);
- throughput, the error rate, the `429` count and the checks passed;
- any thresholds that failed.

## Scenarios

| Id   | Script                      | What it drives                                                                                                        | Notes                                                                                                                                                          |
| ---- | --------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-01 | `s01-discovery.js`          | SSR pages (home, city directory, search, shop), `search.run` with facets, `search.page`, `map.pins`, `public.org_get` | Guests only.                                                                                                                                                   |
| S-02 | `s02-signup.js`             | `/bff/login` → authorize → `auth.signup` with PoW and the texts in force                                              | Accounts stay unverified on `.test`. `SEND_CODES=1` queues the code mail, for the SMTP hourly limit.                                                           |
| S-03 | `s03-signin.js`             | Full hosted sign-in per iteration (PoW, BFF token call, session), `/bff/session`, logout                              | For "08:00 after a restart", restart the backend, then run `spike`.                                                                                            |
| S-04 | `s04-garage.js`             | `vehicles.list`/`get`, `mileage_add` (IDEM), `reminders.list`, `documents_list`                                       |                                                                                                                                                                |
| S-05 | `s05-booking.js`            | `search.run` → `appointments.create` (submit) → cancel → `appointments.list`                                          | Needs providers in `CITY` (the T1.08 demo providers). The provider side is played by the test team's provider accounts.                                        |
| S-06 | `s06-media.js`              | `upload_init` → signed PUT to our storage host → `upload_complete` → `media.get` until scanned                        | Set `SAMPLE_IMAGE=<jpeg>` for a realistic size.                                                                                                                |
| S-07 | `s07-scheduler.js`          | S-01's load, tagged S-07                                                                                              | Run it while the reminder and odometer-prompt sweep runs over the vehicles S-04 created, then compare with a plain S-01 run.                                   |
| S-08 | `s08-admin.js`              | Console queues (verifications, moderation, DSR, support), `admin.orgs_search` incl. `possible_duplicate=true`         | Needs `CONSOLE_URL` and `CONSOLE_COOKIE`: a staff member signs in by hand and copies the `Cookie` header. Few VUs. 10x data comes from the rehearsal data set. |
| S-09 | `mixed.js`, `PROFILE=soak`  | S-01..S-05 mixed (50/5/10/25/10 %)                                                                                    | Watch the backend's memory: sessions, rate windows and idempotency keys live in memory in lite mode.                                                           |
| S-10 | `mixed.js`, `PROFILE=spike` | The same mix at 5x                                                                                                    | `429` rather than `5xx`; recovery without a restart.                                                                                                           |

## Smoke runs on a developer machine

The BFF's cookies are `__Host-` and `Secure`, so the PWA must be served over https, even locally. The 2026-12-02 smoke
run used this setup:

- the strict backend from `pnpm int:env backend`;
- the built PWA on port 3001, started with the `pnpm int:env env` variables and `CARPAL_PWA_ORIGIN=https://localhost:3000`;
- a small Node TLS proxy on port 3000 with a self-signed certificate (the origin the dev redirect URIs name);
- k6 run with `--insecure-skip-tls-verify`.

Results:

- **S-01, S-02, S-03, S-04, S-06 and S-07:** passed their smoke run.
- **S-05:** cannot pass locally. The dev data has no provider in Tehran, so the request step needs the demo providers
  of T1.08.
- **S-08:** not executed, because it needs a staff session cookie.
- **`limits`:** gave no `429` locally, as expected. `pnpm int:env backend` raises every limit 100x
  (`CARPAL_RATE_LIMIT_SCALE=100`), so run it on the rehearsal server.

## Not covered yet

- **The mobile client's direct path to `api.`** (DPoP and PoW without the BFF): Test Edition 1 has no mobile client,
  so every script goes through the PWA's BFF. Add it with the mobile app (TE2).
- **Provider-side load** (portal transitions, inventory): this arrives with the provider journeys (TE2).
