// Map geometry of the location step (provider plan PP3.T3): the subset of pwa/src/features/map/geo.ts this app needs
// (distances, rounding to the contract's precision, the service-radius circle), copied unchanged. Pure functions.

export type Point = { lat: number; lng: number };

const EARTH_RADIUS_M = 6_371_008.8;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in metres. */
export function distanceM(a: Point, b: Point): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Coordinates rounded to 6 decimals (≈ 0.1 m): what the contract's GeoPoint needs, no more. */
export function roundPoint(p: Point, decimals = 6): Point {
  const k = 10 ** decimals;
  return { lat: Math.round(p.lat * k) / k, lng: Math.round(p.lng * k) / k };
}

/** A circle as a closed GeoJSON ring (lng, lat), `steps` segments: the service radius of a mobile provider. */
export function circleRing(center: Point, radiusKm: number, steps = 48): [number, number][] {
  const ring: [number, number][] = [];
  const d = (radiusKm * 1000) / EARTH_RADIUS_M;
  const lat1 = rad(center.lat);
  const lng1 = rad(center.lng);
  for (let i = 0; i <= steps; i++) {
    const bearing = (2 * Math.PI * (i % steps)) / steps;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(bearing));
    const lng2 = lng1 + Math.atan2(Math.sin(bearing) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
    ring.push([Math.round(((lng2 * 180) / Math.PI) * 1e6) / 1e6, Math.round(((lat2 * 180) / Math.PI) * 1e6) / 1e6]);
  }
  return ring;
}
