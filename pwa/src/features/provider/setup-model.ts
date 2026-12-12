// "Set up this phone" (PW-SYS-01, provider-dev-plan PW8.T1/T3): pure rules for the first run on a device. Which
// install path the browser has (the browser's own prompt, the iOS Safari Share steps, or "open this page in Safari"
// for the other iOS browsers, which cannot add web apps to the Home Screen), whether the app already runs installed,
// whether this device finished the setup, and the notification preferences that turn business pushes on.
import type { NotificationCategory, NotificationPreference } from '@carpal/api-contracts';

/** How this browser installs the Workshop. */
export type InstallPath =
  /** Already on the Home Screen (standalone). */
  | 'installed'
  /** Chromium's install prompt is available (beforeinstallprompt on a Workshop page). */
  | 'prompt'
  /** iOS / iPadOS Safari: Share → Add to Home Screen. */
  | 'ios-safari'
  /** Another iOS browser or an in-app browser: open this page in Safari first. */
  | 'ios-other'
  /** Nothing to offer (desktop browsers without a prompt, Firefox): the browser's own menu, if any. */
  | 'none';

const IOS_OTHER = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|Telegram|MicroMessenger/;

/** iOS or iPadOS (iPadOS reports a Mac user agent; only touch tells them apart). */
export function isIos(ua: string, maxTouchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
}

export function installPathOf(o: { ua: string; maxTouchPoints: number; standalone: boolean; prompt: boolean }): InstallPath {
  if (o.standalone) return 'installed';
  if (isIos(o.ua, o.maxTouchPoints)) return IOS_OTHER.test(o.ua) || !/Safari\//.test(o.ua) ? 'ios-other' : 'ios-safari';
  return o.prompt ? 'prompt' : 'none';
}

/** Web push on iOS works only in the Home Screen app (Safari 16.4+), never in a Safari tab. */
export function pushNeedsInstall(path: InstallPath): boolean {
  return path === 'ios-safari' || path === 'ios-other';
}

/** This device finished (or skipped) "Set up this phone": the entry page then opens Today. Device-wide, no user data. */
export const SETUP_STORE_KEY = 'cp:ws:setup';

export function parseSetupDone(raw: string | null): boolean {
  return raw === 'done';
}

/** The categories a business push carries (new requests and customer messages; reviews and approvals). */
export const BUSINESS_PUSH_CATEGORIES: readonly NotificationCategory[] = ['appointments', 'reviews'];

/**
 * notification_prefs.put replaces every row: the stored rows with push switched on for the business categories
 * (a missing row is added as immediate). The contract has one push channel per account (DI-71, PRV-BR-09).
 */
export function withBusinessPush(items: readonly NotificationPreference[]): NotificationPreference[] {
  const out = items.map((p) => (p.channel === 'push' && BUSINESS_PUSH_CATEGORIES.includes(p.category) ? { ...p, enabled: true } : p));
  for (const category of BUSINESS_PUSH_CATEGORIES)
    if (!out.some((p) => p.channel === 'push' && p.category === category))
      out.push({ channel: 'push', category, enabled: true, frequency: 'immediate' });
  return out;
}

/** Whether withBusinessPush would change anything (skip the put when push is already on for both). */
export function businessPushOn(items: readonly NotificationPreference[]): boolean {
  return BUSINESS_PUSH_CATEGORIES.every((c) => items.some((p) => p.channel === 'push' && p.category === c && p.enabled));
}
