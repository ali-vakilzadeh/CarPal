# CarPal business web app

The browser app for businesses on CarPal: workshops and other service providers, parts vendors and fleets. Package
`@carpal/business-web`, Next.js 16 (App Router) with React 19, planned in `frontend/provider-dev-plan.json` (stages
PP1 onward). It is served from `web.carpals.ir` and talks to the backend through its own BFF, the OAuth client
`cp-web-portal`.

Built so far: the foundation (PP1: package, BFF, organization contract generator), the shell with locale routing,
design system, role gating and notifications (PP2), and sign-in under `/id` with the workshop panel (PP1b). Accounts
are created in the CarPal app, not here (PRV-OQ-18). Business pages follow from PP3.

## Requirements

- Node 24 and pnpm (as for the PWA and the admin console).
- The linked packages in `../../shared` (`@carpal/api-contracts`, `@carpal/business-ui`, `@carpal/i18n`,
  `@carpal/region-config`). They ship TypeScript sources; this app compiles them.
- For sign-in against a real backend: `backend/tools/int-env.mjs`, which writes the portal's client key and the local
  redirect URIs (ports 3400 and 3500).

## Commands

| Command | What it does |
| --- | --- |
| `pnpm dev` | Dev server on http://localhost:3400 |
| `pnpm build` / `pnpm start` | Production build, served on port 3400 |
| `pnpm lint` | ESLint, then the logical-CSS check |
| `pnpm typecheck` | Next route types, then `tsc --noEmit` |
| `pnpm test` | Vitest unit tests (BFF, i18n, contract generator) |
| `pnpm contract:gen` / `contract:check` | Write or check `src/lib/api/generated` from the shared registry |
| `pnpm i18n:check` | The `web` namespace and the shared ones are complete in fa and en |
| `pnpm check` | lint, typecheck, test, contract:check, i18n:check |
| `pnpm e2e` | Build, then Playwright on port 3500 (needs a backend; see "Strict sign-in") |

## Layout

- `src/server/bff/index.ts`: this app's settings for the shared BFF `@carpal/bff` (`shared/bff`, since PP2.T0):
  client `cp-web-portal`, no guests, session cookie `__Host-cpw_sid`, 8 h idle / 7 days, OAuth code with PKCE,
  `private_key_jwt` and DPoP-bound tokens, CSRF, the `/id` proxy to the auth host and the allowlist forwarder.
- `src/server/bff/allowlist.ts`: the portal audience (SEC-WEB-5). It lets through consumer routes ({me}, {pub} and
  consumer operations) and every organization route on the api host (`/v1/orgs/{org_id}/…`). Admin-plane, auth-host
  and storage operations, and any unknown path, answer 404.
- `src/app/`: route handlers `/bff/*`, `/api/*` and `/id/*`; the hosted sign-in page `/id/signin` (its own root
  layout); the localized pages under `[locale]`.
- `src/features/auth/`: the hosted sign-in (copied from the PWA) and the workshop panel, which sends small shops to
  CarPal Workshop on the phone, with a QR code on a desktop (PRV-OQ-10).
- `src/lib/api/generated/`: generated from `@carpal/api-contracts` by `tools/contract/generate.ts`. It holds the
  organization operations, their role groups, the membership roles and the role table. Never edit it by hand.
- `src/lib/i18n/`: the app's own `web` namespace plus the shared `common` and `format` namespaces. The language cookie
  is `cpw_locale`, kept apart from the PWA's and the console's because cookies on localhost are shared across ports.

## Environment

See `.env.example`. Every variable of this app is named `CARPAL_WEB_*`, except the shared backend URLs
(`CARPAL_API_URL`, `CARPAL_AUTH_URL`, `CARPAL_STORAGE_URL`, `CARPAL_API_AUDIENCE`, `CARPAL_STRICT_AUTH`). The client
private key (`CARPAL_WEB_CLIENT_PRIVATE_JWKS`) never goes into git.

## Strict sign-in

The E2E suite (`tests/e2e`) signs in against a strict local backend. Users are created the way the CarPal app does
it (`tests/e2e/account.ts`, the public client `cp-mobile`), so no strict proxy is needed. In `backend/`:

1. `pnpm int:env init --force` (writes the portal key and the redirect URIs for ports 3400 and 3500).
2. `pnpm int:env backend` in a second shell; it is ready when http://127.0.0.1:8080/v1/health answers 200.
3. In one shell, `eval "$(pnpm -s int:env env)"` (it holds private keys: never print it), then here `pnpm build` and
   `CARPAL_E2E_STRICT=1 CARPAL_STRICT_AUTH=1 pnpm exec playwright test`.

## Shared UI

`@carpal/business-ui` has no toolchain of its own (R-05). This app compiles it through tsconfig paths and include,
vitest `dedupe` and `fs.allow`, and Next's `transpilePackages`. Its own tests and lint run in `pwa`.
