// Map configuration for pages and the CSP (GD-12, P6.T3, PB-10).
// TE-DQ-04 answer (c), default accepted 2026-12-02 for Test Edition 1: the PWA shows no basemap of its own, as the
// console does (OQ-16 (c)). Neshan's vector tiles need Neshan's SDK (blob worker, key in localStorage), which the
// PWA's CSP and Web Storage rules refuse. So the maps use the built-in style (plain background, pins, radius), and
// every place offers "Directions" with the region's navigation apps, Neshan first (DirectionsMenu,
// RegionConfig.navigation_apps), which open the real map in a new tab. The region's style_url and its Neshan
// origins are therefore neither fetched nor listed in the CSP. CARPAL_PWA_MAP_STYLE_URL still lets an operator
// try a self-hosted style (option (b), plain tiles), which the CSP then admits.
import 'server-only';
import type { RegionConfig } from '@carpal/api-contracts';
import { usableStyleUrl } from '@/features/map/style';
import { originsOf } from './security-headers';
import { serverEnv } from './env';

/** Origins of the map style and tiles that the page CSP admits: only an explicit CARPAL_PWA_MAP_STYLE_URL. */
export function mapTileOrigins(env: { CARPAL_PWA_MAP_STYLE_URL?: string | undefined } = serverEnv()): string[] {
  return originsOf(env.CARPAL_PWA_MAP_STYLE_URL);
}

/** The style URL a page hands to the map component, or null for the built-in style (TE-DQ-04 (c)). */
export function mapStyleUrl(_regionConfig: Pick<RegionConfig, 'map'>): string | null {
  const env = serverEnv();
  return usableStyleUrl(env.CARPAL_PWA_MAP_STYLE_URL, mapTileOrigins(env));
}
