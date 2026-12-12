// /manifests/<locale>.webmanifest (P12.T1): the web app manifest of each page language (features/pwa/manifest.ts).
// /manifests/workshop-<locale>.webmanifest (provider-dev-plan PW8.T1): the CarPal Workshop manifest, linked only from
// /<locale>/provider pages.
import { manifestFor, workshopManifestFor } from '@/features/pwa';
import { isLocale } from '@/lib/i18n/locales';

export async function GET(_req: Request, { params }: { params: Promise<{ file: string }> }): Promise<Response> {
  const { file } = await params;
  const base = file.endsWith('.webmanifest') ? file.slice(0, -'.webmanifest'.length) : '';
  const workshop = base.startsWith('workshop-');
  const locale = workshop ? base.slice('workshop-'.length) : base;
  if (!isLocale(locale)) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
  const manifest = workshop ? workshopManifestFor(locale) : manifestFor(locale);
  return new Response(JSON.stringify(manifest), {
    headers: { 'content-type': 'application/manifest+json; charset=utf-8', 'cache-control': 'public, max-age=3600' },
  });
}
