'use client';
// "Small workshop without a computer? Use CarPal Workshop on your phone" (provider plan PP1b.T6, PRV-OQ-10): a large
// link to pwa.<DOMAIN>/<locale>/provider under the sign-in. The text under it depends on the device, read after
// hydration (the server render shows the link alone): on an iPhone or iPad, open it in Safari and choose Share → Add to
// Home Screen; on other phones, install it from the browser menu; on a computer, the address as a QR code to scan with
// the phone, and the address itself.
import { useMemo } from 'react';
import { encode } from 'uqr';
import { buttonClass } from '@/components/ds/button';
import { useBrowserValue } from '@/lib/browser';
import { useLocale, useT } from '@/lib/i18n/client';

export type Device = 'ios' | 'phone' | 'desktop';

/** iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad. */
export function deviceOf(userAgent: string, platform: string, maxTouchPoints: number): Device {
  if (/iPhone|iPad|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  if (/Android|Mobi/i.test(userAgent)) return 'phone';
  return 'desktop';
}

const readDevice = (): Device => deviceOf(navigator.userAgent, navigator.platform, navigator.maxTouchPoints);

export function WorkshopPanel({ pwaUrl }: { pwaUrl: string }) {
  const t = useT();
  const locale = useLocale();
  const device = useBrowserValue<Device | null>(readDevice, null);
  const href = `${pwaUrl}/${locale}/provider`;
  return (
    <aside className="cpw-workshop" data-testid="workshop-panel" data-device={device ?? undefined}>
      <a className={buttonClass({ variant: 'secondary', block: true, className: 'cpw-workshop-button' })} href={href}>
        <span className="cp-btn-label">{t('web.workshop.button')}</span>
      </a>
      {device === 'ios' ? <p className="cpw-text-caption">{t('web.workshop.ios')}</p> : null}
      {device === 'phone' ? <p className="cpw-text-caption">{t('web.workshop.phone')}</p> : null}
      {device === 'desktop' ? (
        <div className="cpw-workshop-qr">
          <QrCode value={href} label={t('web.workshop.qrLabel')} />
          <div className="flex flex-col gap-2">
            <p className="cpw-text-caption">{t('web.workshop.desktop')}</p>
            <p className="cpw-text-caption cpw-url">{href}</p>
          </div>
        </div>
      ) : null}
    </aside>
  );
}

/**
 * The QR code as one SVG path (copied from pwa/src/features/onboarding/qr.tsx): no canvas, no inline style or data URL
 * (CSP), dark modules on a light ground in every theme.
 */
function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: 'M', border: 2 });
    let d = '';
    qr.data.forEach((row, y) =>
      row.forEach((dark, x) => {
        if (dark) d += `M${x} ${y}h1v1h-1z`;
      }),
    );
    return { size: qr.size, path: d };
  }, [value]);
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} className="cpw-qr" shapeRendering="crispEdges">
      <rect width={size} height={size} className="cpw-qr-ground" />
      <path d={path} className="cpw-qr-dots" />
    </svg>
  );
}
