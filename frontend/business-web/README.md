# CarPal business web app

The browser app for businesses on CarPal: workshops and other service providers, parts vendors and fleets. Package
`@carpal/business-web`, Next.js 16 (App Router) with React 19, planned in `frontend/provider-dev-plan.json` (stages
PP1 onward). It is served from `web.carpals.ir` and talks to the backend through its own BFF, the OAuth client
`cp-web-portal`.

Stage PP1 (this state) holds the foundation only: the package, the BFF and the organization contract generator. There
are no business pages yet. PP1b adds sign-in end to end, the organization picker and the first E2E test; PP2 adds the
shell, the design system and the theme.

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
| `pnpm e2e` | Playwright on port 3500 (no specs until PP1b) |

## Layout

- `src/server/bff/`: the BFF, copied from `pwa/src/server/bff` (provenance noted at the top of each file). It is
  framework-free Request/Response code: session cookie `__Host-cp_sid`, OAuth authorization code with PKCE,
  `private_key_jwt` and DPoP-bound tokens, CSRF, CarPal-Forwarded-Client signing, the `/id` proxy to the auth host,
  and the allowlist forwarder. A shared BFF package for the PWA, the console and this app is planned before PP2
  (R-01/R-12, console GD-03).
- `src/server/bff/allowlist.ts`: the portal audience (SEC-WEB-5). It lets through consumer routes ({me}, {pub} and
  consumer operations) and every organization route on the api host (`/v1/orgs/{org_id}/…`). Admin-plane, auth-host
  and storage operations, and any unknown path, answer 404.
- `src/app/`: route handlers `/bff/*`, `/api/*` and `/id/*`, plus the placeholder home, 404 and 500 pages.
- `src/lib/api/generated/`: generated from `@carpal/api-contracts` by `tools/contract/generate.ts`. It holds the
  organization operations, their role groups, the membership roles and the role table. Never edit it by hand.
- `src/lib/i18n/`: the app's own `web` namespace plus the shared `common` and `format` namespaces. The language cookie
  is `cpw_locale`, kept apart from the PWA's and the console's because cookies on localhost are shared across ports.

## Environment

See `.env.example`. Every variable of this app is named `CARPAL_WEB_*`, except the shared backend URLs
(`CARPAL_API_URL`, `CARPAL_AUTH_URL`, `CARPAL_STORAGE_URL`, `CARPAL_API_AUDIENCE`, `CARPAL_STRICT_AUTH`). The client
private key (`CARPAL_WEB_CLIENT_PRIVATE_JWKS`) never goes into git.

## Shared UI

`@carpal/business-ui` has no toolchain of its own (R-05). This app compiles it through tsconfig paths and include,
vitest `dedupe` and `fs.allow`, and Next's `transpilePackages`. Its own tests and lint run in `pwa`.
