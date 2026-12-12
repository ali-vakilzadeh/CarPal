// PP1b.T6 (PRV-OQ-10): the "CarPal Workshop on your phone" link and its device-specific help.
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '@/lib/i18n/client';
import { BUNDLED, pickNamespaces } from '@/lib/i18n/dictionary';
import type { Locale } from '@/lib/i18n/locales';
import { deviceOf, WorkshopPanel } from './workshop-panel';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36';

function renderPanel(ua: string, locale: Locale = 'en', platform = 'Win32', touch = 0) {
  for (const [key, value] of Object.entries({ userAgent: ua, platform, maxTouchPoints: touch }))
    Object.defineProperty(navigator, key, { value, configurable: true });
  return render(
    <I18nProvider locale={locale} resources={pickNamespaces(BUNDLED[locale])}>
      <WorkshopPanel pwaUrl="https://pwa.carpals.ir" />
    </I18nProvider>,
  );
}

afterEach(() => {
  for (const key of ['userAgent', 'platform', 'maxTouchPoints']) delete (navigator as unknown as Record<string, unknown>)[key];
});

describe('workshop panel (PP1b.T6)', () => {
  it('tells the device apart; an iPad reporting a Mac counts as iOS', () => {
    expect(deviceOf(IPHONE, 'iPhone', 5)).toBe('ios');
    expect(deviceOf(MAC, 'MacIntel', 5)).toBe('ios');
    expect(deviceOf(MAC, 'MacIntel', 0)).toBe('desktop');
    expect(deviceOf(ANDROID, 'Linux armv8l', 5)).toBe('phone');
    expect(deviceOf(WINDOWS, 'Win32', 0)).toBe('desktop');
  });

  it('links to the Workshop app in the page language', () => {
    renderPanel(WINDOWS, 'fa');
    expect(screen.getByRole('link', { name: /کارپال تعمیرگاه/ })).toHaveAttribute('href', 'https://pwa.carpals.ir/fa/provider');
  });

  it('iPhone: open in Safari and add to the Home Screen; no QR code', () => {
    renderPanel(IPHONE, 'en', 'iPhone', 5);
    expect(screen.getByText(/open the link in Safari, then choose Share → Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('other phones: install from the browser menu', () => {
    renderPanel(ANDROID, 'en', 'Linux armv8l', 5);
    expect(screen.getByText(/install the app from the browser menu/)).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });

  it('a computer: the address as a QR code and as text', () => {
    renderPanel(WINDOWS);
    const qr = screen.getByRole('img', { name: 'QR code of the CarPal Workshop address' });
    expect(qr.querySelector('path')?.getAttribute('d')).toMatch(/^M\d+ \d+h1v1h-1z/);
    expect(screen.getByText('https://pwa.carpals.ir/en/provider')).toBeInTheDocument();
    expect(qr.outerHTML).not.toMatch(/style=|data:/);
  });
});
