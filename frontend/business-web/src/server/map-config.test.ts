import { describe, expect, it } from 'vitest';
import { mapStyleUrl, mapTileOrigins } from './map-config';

describe('map configuration of the location step (PP3.T3)', () => {
  it('uses the built-in style and admits no origin without a configured style', () => {
    expect(mapTileOrigins({})).toEqual([]);
    expect(mapStyleUrl({})).toBeNull();
  });

  it('admits the origin of a configured style and hands the style to the map', () => {
    const env = { CARPAL_WEB_MAP_STYLE_URL: 'https://tiles.example/styles/basic.json' };
    expect(mapTileOrigins(env)).toEqual(['https://tiles.example']);
    expect(mapStyleUrl(env)).toBe('https://tiles.example/styles/basic.json');
  });

  it('refuses a plain-http style off localhost', () => {
    expect(mapStyleUrl({ CARPAL_WEB_MAP_STYLE_URL: 'http://tiles.example/s.json' })).toBeNull();
    expect(mapStyleUrl({ CARPAL_WEB_MAP_STYLE_URL: 'http://localhost:8090/s.json' })).toBe('http://localhost:8090/s.json');
  });
});
