// The UI language of the current request (copied from the admin console, GD-05): the proxy's x-carpal-locale header;
// when the proxy did not run (a path outside its matcher), the same negotiation from the cookie and Accept-Language.
import 'server-only';
import { cookies, headers } from 'next/headers';
import { LOCALE_COOKIE, LOCALE_HEADER, isLocale, negotiateLocale, type Locale } from '@/lib/i18n/locales';
import { serverEnv } from './env';

export async function requestLocale(): Promise<Locale> {
  const [h, c] = await Promise.all([headers(), cookies()]);
  const fromProxy = h.get(LOCALE_HEADER);
  if (isLocale(fromProxy)) return fromProxy;
  return negotiateLocale(h.get('accept-language'), c.get(LOCALE_COOKIE)?.value, serverEnv().CARPAL_WEB_DEFAULT_LOCALE);
}

export async function requestNonce(): Promise<string | undefined> {
  return (await headers()).get('x-nonce') ?? undefined;
}
