// PW8 (unit): the "Set up this phone" rules: which install path a browser has, the device's setup record and the
// notification preferences that turn business pushes on.
import type { NotificationPreference } from '@carpal/api-contracts';
import { describe, expect, it } from 'vitest';
import { businessPushOn, installPathOf, isIos, parseSetupDone, pushNeedsInstall, withBusinessPush } from './setup-model';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const IPHONE_IN_APP =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 350.0';
const IPAD_DESKTOP_MODE =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const path = (ua: string, o: { touch?: number; standalone?: boolean; prompt?: boolean } = {}) =>
  installPathOf({ ua, maxTouchPoints: o.touch ?? 5, standalone: o.standalone ?? false, prompt: o.prompt ?? false });

describe('install path (PW8.T3)', () => {
  it('gives iOS Safari the Share steps and the other iOS browsers "open in Safari"', () => {
    expect(path(IPHONE_SAFARI)).toBe('ios-safari');
    expect(path(IPHONE_CHROME)).toBe('ios-other');
    expect(path(IPHONE_IN_APP)).toBe('ios-other');
  });

  it('tells iPadOS (a Mac user agent) from a Mac by touch', () => {
    expect(isIos(IPAD_DESKTOP_MODE, 5)).toBe(true);
    expect(isIos(IPAD_DESKTOP_MODE, 0)).toBe(false);
    expect(path(IPAD_DESKTOP_MODE)).toBe('ios-safari');
    expect(path(IPAD_DESKTOP_MODE, { touch: 0 })).toBe('none');
  });

  it("uses the browser's own prompt where there is one, and nothing once installed", () => {
    expect(path(ANDROID_CHROME, { prompt: true })).toBe('prompt');
    expect(path(ANDROID_CHROME)).toBe('none');
    expect(path(ANDROID_CHROME, { standalone: true, prompt: true })).toBe('installed');
    expect(path(IPHONE_SAFARI, { standalone: true })).toBe('installed');
  });

  it('asks iOS to install before web push', () => {
    expect(pushNeedsInstall('ios-safari')).toBe(true);
    expect(pushNeedsInstall('ios-other')).toBe(true);
    expect(pushNeedsInstall('installed')).toBe(false);
    expect(pushNeedsInstall('prompt')).toBe(false);
  });
});

describe('setup record and business push preferences (PW8.T3)', () => {
  it('reads only "done" as a finished setup', () => {
    expect(parseSetupDone('done')).toBe(true);
    expect(parseSetupDone(null)).toBe(false);
    expect(parseSetupDone('yes')).toBe(false);
  });

  it('switches push on for appointments and reviews, adds missing rows and keeps the others', () => {
    const stored: NotificationPreference[] = [
      { channel: 'push', category: 'appointments', enabled: false, frequency: 'immediate' },
      { channel: 'email', category: 'reviews', enabled: true, frequency: 'daily' },
      { channel: 'push', category: 'marketing', enabled: false, frequency: 'weekly' },
    ] as NotificationPreference[];
    expect(businessPushOn(stored)).toBe(false);
    const next = withBusinessPush(stored);
    expect(next).toEqual([
      { channel: 'push', category: 'appointments', enabled: true, frequency: 'immediate' },
      { channel: 'email', category: 'reviews', enabled: true, frequency: 'daily' },
      { channel: 'push', category: 'marketing', enabled: false, frequency: 'weekly' },
      { channel: 'push', category: 'reviews', enabled: true, frequency: 'immediate' },
    ]);
    expect(businessPushOn(next)).toBe(true);
    expect(stored[0]!.enabled).toBe(false);
  });
});
