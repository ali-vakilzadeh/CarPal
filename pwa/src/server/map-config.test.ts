// PB-10 / TE-DQ-04 (c): no basemap in Test Edition 1. The region's Neshan style and origins are neither used nor
// admitted by the CSP; only an explicit CARPAL_PWA_MAP_STYLE_URL is.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fallbackConfig } from './config';
import { mapStyleUrl, mapTileOrigins } from './map-config';

const env = vi.hoisted(() => ({ value: {} as { CARPAL_PWA_MAP_STYLE_URL?: string } }));
vi.mock('./env', () => ({ serverEnv: () => env.value }));

afterEach(() => {
  env.value = {};
});

describe('map configuration (TE-DQ-04 (c))', () => {
  it('uses the built-in style and adds no map origin to the CSP by default', () => {
    expect(mapStyleUrl(fallbackConfig('en').region)).toBeNull();
    expect(mapTileOrigins({})).toEqual([]);
    expect(mapTileOrigins({}).some((o) => o.includes('neshan'))).toBe(false);
  });

  it('admits an explicit style URL from the environment, and only its origin', () => {
    env.value = { CARPAL_PWA_MAP_STYLE_URL: 'https://tiles.carpals.ir/ir-pilot/style.json' };
    expect(mapTileOrigins(env.value)).toEqual(['https://tiles.carpals.ir']);
    expect(mapStyleUrl(fallbackConfig('en').region)).toBe('https://tiles.carpals.ir/ir-pilot/style.json');
  });
});
