// Map configuration of the location step and the page CSP (provider plan PP3.T3; adapted from
// pwa/src/server/map-config.ts). As in the PWA (TE-DQ-04 (c)), no basemap of our own: the region's Neshan style needs
// Neshan's SDK, which this CSP refuses, so the pin map uses the built-in style. CARPAL_WEB_MAP_STYLE_URL lets an
// operator try a self-hosted style, whose origin the CSP then admits. No Edge-incompatible imports: the proxy uses it.
import { usableStyleUrl } from '@/features/map/style';
import { originsOf } from './security-headers';
import type { ServerEnv } from './env';

/** Origins of the map style and tiles that the page CSP admits: only an explicit CARPAL_WEB_MAP_STYLE_URL. */
export function mapTileOrigins(env: Pick<ServerEnv, 'CARPAL_WEB_MAP_STYLE_URL'>): string[] {
  return originsOf(env.CARPAL_WEB_MAP_STYLE_URL);
}

/** The style URL handed to the map, or null for the built-in style. */
export function mapStyleUrl(env: Pick<ServerEnv, 'CARPAL_WEB_MAP_STYLE_URL'>): string | null {
  return usableStyleUrl(env.CARPAL_WEB_MAP_STYLE_URL, mapTileOrigins(env));
}
