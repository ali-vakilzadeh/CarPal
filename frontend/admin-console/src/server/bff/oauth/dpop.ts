// DPoP (RFC 9449) for the admin BFF: the shared web BFF's module (@carpal/bff, provider plan PP2.T0; this file was a
// copy of pwa/src/server/bff/oauth/dpop.ts from AC3.T1 until then). One ES256 key pair per signed-in staff session
// (made at the OAuth callback) binds its access and refresh tokens; every admin-api call and refresh carries a proof
// made with it (SEC-AU-6, backend S12).
export * from '@carpal/bff/dpop';
