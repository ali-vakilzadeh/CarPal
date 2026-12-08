// R-13 (BE-Integration-plan T2.1): the Trusted Types 'default' policy, again from the client bootstrap bundle.
// A page that throws notFound() or forbidden() is server-rendered by Next.js 16 as an empty error shell
// (<html id="__next_error__">) without the root layout, so the inline TRUSTED_TYPES_BOOT_SCRIPT (src/lib/theme.ts)
// never runs there; the Turbopack runtime's next script.src assignment was then refused and the page stayed blank.
// This file runs before the app hydrates on every page. Where the inline script already ran, the policy exists
// and this does nothing (a second 'default' policy would throw).
import { installTrustedTypesDefaultPolicy } from '@/lib/trusted-types';

installTrustedTypesDefaultPolicy();
