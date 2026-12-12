// Types of the business web dictionary (copied from the admin console). Namespaces: the shared ones it uses from
// shared/i18n/locales (common, format, states, notifications; auth, the hosted sign-in's, PP1b; and provider, the CarPal Workshop dictionary, whose
// business notification texts and status words the Web UI shares, PRV-GD-08; media, the upload kit's, PP4), plus its own 'web' namespace in
// src/lib/i18n/locales/<lang>.json. A message key is "<namespace>.<path>"; plural variants (_one, _other …) are
// addressed by their base key plus a `count` variable.
import type sharedEn from '@carpal/i18n/locales/en.json';
import type webEn from './locales/en.json';

/** Shared namespaces this app loads (the rest of shared/i18n belongs to the consumer apps); 'auth' only on /id pages. */
export const SHARED_NAMESPACES = ['common', 'format', 'states', 'notifications', 'provider', 'auth', 'media'] as const;
export type SharedNamespace = (typeof SHARED_NAMESPACES)[number];

export type Dictionary = Pick<typeof sharedEn, SharedNamespace> & typeof webEn;
export type Namespace = keyof Dictionary;
/** A loaded slice of the dictionary: some namespaces of one language. */
export type Resources = { [N in Namespace]?: Dictionary[N] };

type PluralSuffix = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';
type StripPlural<K extends string> = K extends `${infer Base}_${PluralSuffix}` ? Base : K;
type Leaves<T, P extends string = ''> = {
  [K in keyof T & string]: T[K] extends string ? StripPlural<`${P}${K}`> : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];

/** Dotted keys of the English dictionary (the reference language). */
export type MessageKey = Leaves<Dictionary>;

export type MessageVars = Record<string, string | number>;

/** Translates a key in the bound language; falls back to the key itself when it is unknown. */
export type Translate = (key: MessageKey, vars?: MessageVars) => string;
