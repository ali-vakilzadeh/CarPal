// The settings of the business set-up's step forms (region, time zone, map, Workshop address), read on the server for
// the set-up (/provider/start, PP3) and the profile editor (/provider/profile, PP7).
import 'server-only';
import region from '@carpal/region-config/ir-pilot.json';
import { regionCountry, type SetupSettings } from '@/features/onboarding';
import { serverEnv } from '@/server/env';
import { mapStyleUrl } from '@/server/map-config';

export function setupSettings(): SetupSettings {
  const env = serverEnv();
  return {
    center: region.map.default_center,
    zoom: region.map.default_zoom,
    smsCodes: region.sms_country_codes,
    country: regionCountry(region.region_key),
    timeZone: env.CARPAL_WEB_DEFAULT_TIME_ZONE,
    styleUrl: mapStyleUrl(env),
    pwaUrl: env.CARPAL_WEB_PWA_URL.replace(/\/$/, ''),
  };
}
