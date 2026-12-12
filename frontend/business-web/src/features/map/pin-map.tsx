'use client';
// The pin map of the location step (provider plan PP3.T3, Docs/11 P-ONB-02): a smaller relative of the PWA's
// MapCanvas (pwa/src/features/map/map-canvas.tsx), without places, clusters or a legend. MapLibre loads on demand with
// the configured style or the built-in one; the pin is fixed at the map's centre (drawn by the page), so moving the
// map moves the pin. A mobile workshop's service radius is drawn as a circle around the centre. Zoom buttons and the
// attribution are always visible; MapLibre pans with the arrow keys and zooms with + and - while the map has focus.
// Controls mirror in RTL; the canvas does not (dir=ltr). When WebGL or the library fails, onFailed() lets the step
// go on without the map (typed address only).
import type { GeoJSONSource, Map as MlMap, StyleSpecification } from 'maplibre-gl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '@/components/ds/icon-button';
import { useT } from '@/lib/i18n/client';
import { circleRing, type Point } from './geo';
import { loadMapLibre, webglSupported } from './maplibre';
import { RADIUS_SOURCE, fallbackStyle, loadStyle, radiusLayers, type MapColors } from './style';

export const ATTRIBUTION = '© OpenStreetMap contributors';

export interface PinMapProps {
  center: Point;
  zoom: number;
  styleUrl: string | null;
  /** Accessible name of the map region. */
  label: string;
  /** Service radius around the centre (km), or null for none. */
  radiusKm: number | null;
  /** After every move; byUser is false for moves the page asked for. */
  onMove: (center: Point, byUser: boolean) => void;
  onFailed: () => void;
  overlay?: ReactNode;
}

type Status = 'loading' | 'ready' | 'failed';

function tokenColors(): MapColors {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { background: v('--surface-sunken', '#eef0f2'), radiusFill: v('--accent', '#1d4ed8'), radiusLine: v('--accent', '#1d4ed8') };
}

export function radiusData(center: Point, radiusKm: number | null) {
  return {
    type: 'FeatureCollection' as const,
    features:
      radiusKm && radiusKm > 0
        ? [
            {
              type: 'Feature' as const,
              properties: {},
              geometry: { type: 'Polygon' as const, coordinates: [circleRing(center, radiusKm)] },
            },
          ]
        : [],
  };
}

export default function PinMap(p: PinMapProps) {
  const t = useT();
  const holder = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MlMap | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const latest = useRef(p);
  /** Set by the zoom buttons: their moves count as the user's. */
  const userMove = useRef(false);
  useEffect(() => {
    latest.current = p;
  });

  useEffect(() => {
    let cancelled = false;
    let map: MlMap | null = null;
    const failed = () => {
      if (cancelled) return;
      setStatus('failed');
      latest.current.onFailed();
    };
    if (!webglSupported()) {
      queueMicrotask(failed);
      return;
    }
    void (async () => {
      try {
        const [ml, remote] = await Promise.all([loadMapLibre(), loadStyle(latest.current.styleUrl)]);
        if (cancelled || !holder.current) return;
        const colors = tokenColors();
        const style: StyleSpecification = remote ?? fallbackStyle(colors);
        const { center, zoom } = latest.current;
        map = new ml.Map({
          container: holder.current,
          style,
          center: [center.lng, center.lat],
          zoom,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
        });
        mapRef.current = map;
        map.touchZoomRotate.disableRotation();
        map.keyboard.disableRotation();
        const circle = () => {
          const c = map!.getCenter();
          (map!.getSource(RADIUS_SOURCE) as GeoJSONSource | undefined)?.setData(
            radiusData({ lat: c.lat, lng: c.lng }, latest.current.radiusKm),
          );
        };
        map.on('load', () => {
          if (cancelled || !map) return;
          if (!map.getSource(RADIUS_SOURCE)) {
            map.addSource(RADIUS_SOURCE, { type: 'geojson', data: radiusData(latest.current.center, null) });
            for (const layer of radiusLayers(colors)) map.addLayer(layer);
          }
          circle();
          setStatus('ready');
        });
        map.on('error', (e) => {
          if (!map?.loaded() && remote) map?.setStyle(fallbackStyle(colors));
          console.warn('map error', e.error?.message);
        });
        map.on('move', circle);
        map.on('moveend', (e) => {
          if (!map) return;
          const c = map.getCenter();
          latest.current.onMove({ lat: c.lat, lng: c.lng }, ('originalEvent' in e && !!e.originalEvent) || userMove.current);
          userMove.current = false;
        });
      } catch (err) {
        console.warn('map unavailable', err);
        failed();
      }
    })();
    return () => {
      cancelled = true;
      mapRef.current = null;
      map?.remove();
    };
  }, []);

  // The circle follows a changed radius.
  useEffect(() => {
    const map = mapRef.current;
    if (status !== 'ready' || !map) return;
    const c = map.getCenter();
    (map.getSource(RADIUS_SOURCE) as GeoJSONSource | undefined)?.setData(radiusData({ lat: c.lat, lng: c.lng }, p.radiusKm));
  }, [status, p.radiusKm]);

  const zoomBy = (d: number) => {
    userMove.current = true;
    if (d > 0) mapRef.current?.zoomIn();
    else mapRef.current?.zoomOut();
  };

  return (
    <div className="cpw-map" data-map-status={status}>
      <div ref={holder} className="cpw-map-canvas" dir="ltr" role="region" aria-label={p.label} />
      {status === 'loading' ? (
        <p className="cpw-map-loading cpw-text-caption" role="status">
          {t('web.map.loading')}
        </p>
      ) : null}
      {p.overlay ? <div className="cpw-map-overlay">{p.overlay}</div> : null}
      {status === 'ready' ? (
        <div className="cpw-map-controls">
          <IconButton icon="plus" label={t('web.map.zoomIn')} onClick={() => zoomBy(1)} />
          <IconButton icon="minus" label={t('web.map.zoomOut')} onClick={() => zoomBy(-1)} />
        </div>
      ) : null}
      <p className="cpw-map-attribution">{ATTRIBUTION}</p>
    </div>
  );
}
