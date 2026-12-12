'use client';
// PW-SYS-01 "Set up this phone" (provider-dev-plan PW8, /<locale>/provider/setup): the first run after sign-in on a
// device, and again from the Workshop menu. 1 Your business: pick the business (me.memberships_list); it becomes the
// active business, with its role and verification. 2 Add to Home Screen: the browser's install prompt, the iOS Safari
// Share steps, or "Open this page in Safari" in the other iOS browsers. 3 New requests on this phone: web push, asked
// only after a tap (never on load), then push switched on for appointments and reviews (notification_prefs.put
// replaces every row). 4 The Sunlight theme for bright workshops. Done records the setup on this device
// (setup-model.ts), so the entry page opens Today next time.
import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react';
import { Button } from '@/components/ds/button';
import { cx } from '@/components/ds/cx';
import { Icon } from '@/components/ds/icon';
import { useTheme } from '@/components/shell/theme-controller';
import { forgetInstallEvent, PushOutcome, useInstallEvent, usePush } from '@/features/pwa';
import { apiQueryKey, useApiClient } from '@/lib/api/query';
import { usePwaConfig } from '@/lib/config/client';
import { useLocale, useT } from '@/lib/i18n/client';
import type { MessageKey } from '@/lib/i18n/keys';
import { useActiveBusiness, useWorkshop } from './context';
import { workshopPath, type Business } from './model';
import { businessPushOn, installPathOf, pushNeedsInstall, SETUP_STORE_KEY, withBusinessPush, type InstallPath } from './setup-model';

// ---------------------------------------------------------------- device state

const SETUP_EVENT = 'cp:ws:setup';

function subscribeSetup(l: () => void): () => void {
  window.addEventListener(SETUP_EVENT, l);
  window.addEventListener('storage', l);
  return () => {
    window.removeEventListener(SETUP_EVENT, l);
    window.removeEventListener('storage', l);
  };
}

function readSetup(): string | null {
  try {
    return localStorage.getItem(SETUP_STORE_KEY);
  } catch {
    return null;
  }
}

/** The stored setup record: undefined before hydration (the server knows nothing about this device). */
export function useSetupRecord(): string | null | undefined {
  return useSyncExternalStore(subscribeSetup, readSetup, () => undefined);
}

export function markSetupDone(): void {
  try {
    localStorage.setItem(SETUP_STORE_KEY, 'done');
  } catch {
    // storage blocked: the setup simply shows again
  }
  window.dispatchEvent(new Event(SETUP_EVENT));
}

const STANDALONE = '(display-mode: standalone)';

function subscribeDisplay(l: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined;
  const mq = window.matchMedia(STANDALONE);
  mq.addEventListener('change', l);
  return () => mq.removeEventListener('change', l);
}

function readStandalone(): boolean {
  const media = typeof window.matchMedia === 'function' && window.matchMedia(STANDALONE).matches;
  return media || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** How this browser installs the Workshop (null during server render). */
export function useInstallPath(): InstallPath | null {
  const prompt = useInstallEvent({ workshop: true });
  const standalone = useSyncExternalStore(subscribeDisplay, readStandalone, () => null);
  if (standalone === null) return null;
  return installPathOf({ ua: navigator.userAgent, maxTouchPoints: navigator.maxTouchPoints ?? 0, standalone, prompt: !!prompt });
}

// ---------------------------------------------------------------- business push

/**
 * Web push for business notifications on this browser: subscribe (the permission prompt follows the tap), then
 * switch push on for appointments and reviews. One subscription per browser serves personal and business pushes
 * (DI-71); there is no business-only switch per device until PRV-BR-09.
 */
export function useBusinessPush() {
  const push = usePush();
  const api = useApiClient();
  const queryClient = useQueryClient();
  const [prefsFailed, setPrefsFailed] = useState(false);
  const turnOn = async (fresh = false) => {
    setPrefsFailed(false);
    const result = await push.turnOn(fresh);
    if (result !== 'on') return;
    try {
      const prefs = await api.api('notification_prefs.get');
      if (!businessPushOn(prefs.items)) {
        const saved = await api.api('notification_prefs.put', { body: { items: withBusinessPush(prefs.items) } });
        queryClient.setQueryData(apiQueryKey('notification_prefs.get'), saved);
      }
    } catch {
      setPrefsFailed(true);
    }
  };
  return { ...push, turnOn, prefsFailed };
}

/** The push switch of the Workshop menu (PW8.T3), a list item; nothing when this browser or deployment has no web push. */
export function WorkshopPushSwitch() {
  const t = useT();
  const push = useBusinessPush();
  if (push.status === 'unsupported') return null;
  const on = push.status === 'on';
  return (
    <li className="pwa-stack-sm">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        className="pwa-menu-item"
        disabled={push.busy || push.status === 'denied'}
        onClick={() => void (on ? push.turnOff() : push.turnOn())}
      >
        <Icon name="bell" size={20} />
        <span className="pwa-stack-xs">
          <span>{t('provider.setup.push.switch')}</span>
          <span className="pwa-text-caption">
            {t(push.status === 'denied' ? 'provider.setup.push.denied' : on ? 'provider.setup.push.onHint' : 'provider.setup.push.offHint')}
          </span>
        </span>
        <span className={cx('pwa-ws-switch-state', on && 'is-on')} aria-hidden="true" />
      </button>
      <PushOutcome outcome={push.outcome} busy={push.busy} onFresh={() => void push.turnOn(true)} />
    </li>
  );
}

// ---------------------------------------------------------------- the screen

const roleKey = (b: Business) => `provider.business.role.${b.role}` as MessageKey;

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="pwa-ws-setup-step" aria-labelledby={`ws-setup-${n}`}>
      <h2 id={`ws-setup-${n}`} className="pwa-ws-setup-title">
        <span className="pwa-ws-setup-n" aria-hidden="true">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function BusinessStep() {
  const t = useT();
  const { businesses, select } = useWorkshop();
  const active = useActiveBusiness();
  const list = businesses ?? [];
  // A radio group: one tab stop, the arrow keys choose (WAI-ARIA radio group pattern).
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step || list.length < 2) return;
    e.preventDefault();
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight');
    const at = Math.max(
      0,
      list.findIndex((b) => b.orgId === active.orgId),
    );
    const next = list[(at + (rtl ? -step : step) + list.length) % list.length]!;
    select(next.orgId);
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[list.indexOf(next)]?.focus();
  };
  return (
    <Step n={1} title={t('provider.setup.business.title')}>
      <p className="m-0 pwa-text-caption">{t('provider.setup.business.text')}</p>
      <div className="pwa-ws-setup-list" role="radiogroup" aria-label={t('provider.setup.business.title')} onKeyDown={onKeyDown}>
        {list.map((b) => {
          const checked = b.orgId === active.orgId;
          return (
            <button
              key={b.orgId}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              className={cx('pwa-ws-setup-option', checked && 'is-active')}
              onClick={() => select(b.orgId)}
            >
              <Icon name={checked ? 'check' : 'store'} size={20} />
              <span className="pwa-stack-xs">
                <bdi>{b.name}</bdi>
                <span className="pwa-text-caption">
                  {t(roleKey(b))} ·{' '}
                  {t(b.verification === 'verified' ? 'provider.business.verified' : 'provider.business.verificationPending')}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </Step>
  );
}

function InstallStep({ path }: { path: InstallPath | null }) {
  const t = useT();
  const prompt = useInstallEvent({ workshop: true });
  const [busy, setBusy] = useState(false);
  const install = async () => {
    if (!prompt) return;
    setBusy(true);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } finally {
      forgetInstallEvent();
      setBusy(false);
    }
  };
  return (
    <Step n={2} title={t('provider.setup.install.title')}>
      {path === 'installed' ? (
        <p className="m-0 pwa-ws-setup-done">
          <Icon name="check" size={20} /> {t('provider.setup.install.installed')}
        </p>
      ) : path === 'prompt' ? (
        <>
          <p className="m-0 pwa-text-caption">{t('provider.setup.install.promptText')}</p>
          <Button icon="download" loading={busy} onClick={() => void install()}>
            {t('provider.setup.install.button')}
          </Button>
        </>
      ) : path === 'ios-safari' ? (
        <ol className="pwa-ws-setup-steps">
          <li>
            {t('provider.setup.install.iosShare')} <Icon name="share" size={20} />
          </li>
          <li>{t('provider.setup.install.iosAdd')}</li>
          <li>{t('provider.setup.install.iosOpen')}</li>
        </ol>
      ) : path === 'ios-other' ? (
        <>
          <p className="m-0">{t('provider.setup.install.iosOther')}</p>
          <ol className="pwa-ws-setup-steps">
            <li>{t('provider.setup.install.iosOtherCopy')}</li>
            <li>
              {t('provider.setup.install.iosShare')} <Icon name="share" size={20} />
            </li>
            <li>{t('provider.setup.install.iosAdd')}</li>
          </ol>
        </>
      ) : (
        <p className="m-0 pwa-text-caption">{t('provider.setup.install.none')}</p>
      )}
    </Step>
  );
}

function PushStep({ path }: { path: InstallPath | null }) {
  const t = useT();
  const { vapidPublicKey } = usePwaConfig();
  const push = useBusinessPush();
  let body: ReactNode;
  if (!vapidPublicKey) body = <p className="m-0 pwa-text-caption">{t('provider.setup.push.later')}</p>;
  else if (push.status === 'unsupported')
    body = (
      <p className="m-0 pwa-text-caption">
        {t(path && pushNeedsInstall(path) ? 'provider.setup.push.installFirst' : 'provider.setup.push.unsupported')}
      </p>
    );
  else if (push.status === 'on')
    body = (
      <p className="m-0 pwa-ws-setup-done">
        <Icon name="check" size={20} /> {t('provider.setup.push.on')}
      </p>
    );
  else if (push.status === 'denied') body = <p className="m-0 pwa-text-caption">{t('provider.setup.push.denied')}</p>;
  else
    body = (
      <>
        <p className="m-0 pwa-text-caption">{t('provider.setup.push.text')}</p>
        <Button icon="bell" loading={push.busy} onClick={() => void push.turnOn()}>
          {t('provider.setup.push.button')}
        </Button>
      </>
    );
  return (
    <Step n={3} title={t('provider.setup.push.title')}>
      {body}
      <PushOutcome outcome={push.outcome} busy={push.busy} onFresh={() => void push.turnOn(true)} />
      {push.prefsFailed ? (
        <p className="pwa-error-text m-0" role="alert">
          {t('provider.setup.push.prefsFailed')}
        </p>
      ) : null}
    </Step>
  );
}

function ThemeStep() {
  const t = useT();
  const { choice, setChoice } = useTheme();
  const sun = choice === 'sun';
  return (
    <Step n={4} title={t('provider.setup.theme.title')}>
      <p className="m-0 pwa-text-caption">{t('provider.setup.theme.text')}</p>
      {sun ? (
        <p className="m-0 pwa-ws-setup-done">
          <Icon name="check" size={20} /> {t('provider.setup.theme.on')}
        </p>
      ) : (
        <Button variant="secondary" onClick={() => setChoice('sun')}>
          {t('provider.setup.theme.button')}
        </Button>
      )}
    </Step>
  );
}

/** /<locale>/provider/setup */
export function WorkshopSetup() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const path = useInstallPath();
  const finish = () => {
    markSetupDone();
    router.push(workshopPath(locale, 'today'));
  };
  return (
    <div className="pwa-ws-page pwa-ws-setup">
      <div className="pwa-ws-page-head">
        <h1 className="pwa-ws-title">{t('provider.setup.title')}</h1>
      </div>
      <p className="m-0">{t('provider.setup.intro')}</p>
      <BusinessStep />
      <InstallStep path={path} />
      <PushStep path={path} />
      <ThemeStep />
      <Button variant="primary" block onClick={finish}>
        {t('provider.setup.done')}
      </Button>
    </div>
  );
}
