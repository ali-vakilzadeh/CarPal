// S-01 Anonymous discovery (stress_scenarios): server-rendered pages (cp-ssr), search with facets, map pins and a
// provider profile, as a guest. Map pins only: never the style or tile URLs (Neshan is a third party, TE-DQ-09).
import { check } from 'k6';
import { api, page, think } from '../lib/browser.js';
import { CITY, LOCALE, requirePwa } from '../lib/env.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

requirePwa();

const QUERIES = ['brake noise', 'oil change', 'clunk over bumps', 'battery', 'air conditioning', 'tyres'];
// Tehran's centre and a city-sized box (the pilot region); CITY changes only the directory and search city.
const VIEWPORT = { center: { lat: 35.6892, lng: 51.389 }, zoom: 12, bbox: { south: 35.6, west: 51.25, north: 35.78, east: 51.55 } };

export const options = profile([
  'ssr.home',
  'ssr.city',
  'ssr.search',
  'search.run',
  'search.page',
  'map.pins',
  'public.org_get',
  'ssr.shop',
]);

export default function discovery() {
  const home = page(`/${LOCALE}`, 'ssr.home');
  check(home, { 'home 200': (r) => r.status === 200 });
  // A city directory page (/<locale>/<city>/<facet>) linked from the home page.
  const dir = new RegExp(`href="(/${LOCALE}/${CITY}/[a-z0-9-]+)"`).exec(String(home.body));
  if (dir) check(page(dir[1], 'ssr.city'), { 'city directory 200': (r) => r.status === 200 });
  const q = QUERIES[Math.floor(Math.random() * QUERIES.length)];
  check(page(`/${LOCALE}/search?q=${encodeURIComponent(q)}`, 'ssr.search'), { 'search page 200': (r) => r.status === 200 });

  const run = api(
    'POST',
    '/v1/search',
    { query_text: q, search_mode: 'all', entry_point: 'search_box', location: { mode: 'chosen_city', city_key: CITY }, facets: true },
    { name: 'search.run' },
  );
  check(run, { 'search.run 200': (r) => r.status === 200 });
  // The next page of results, when there is one (search.page takes the cursor of the first answer).
  const session = run.status === 200 ? run.json('session_id') : null;
  const cursor = run.status === 200 ? run.json('next_cursor') : null;
  if (session && cursor)
    check(api('GET', `/v1/search/${session}/results?cursor=${encodeURIComponent(cursor)}&limit=20`, undefined, { name: 'search.page' }), {
      'search.page 200': (r) => r.status === 200,
    });

  check(api('POST', '/v1/map/pins', { viewport: VIEWPORT, layers: ['providers'] }, { name: 'map.pins' }), {
    'map.pins 200': (r) => r.status === 200,
  });

  const slug = run.status === 200 ? (/"slug":"([a-z0-9-]+)"/.exec(run.body) || [])[1] : null;
  if (slug) {
    check(api('GET', `/v1/public/orgs/${slug}`, undefined, { name: 'public.org_get' }), { 'org 200': (r) => r.status === 200 });
    check(page(`/${LOCALE}/shop/${slug}`, 'ssr.shop'), { 'shop page 200 or 404 (a seller)': (r) => r.status === 200 || r.status === 404 });
  }
  think(1, 2);
}

export const handleSummary = summary('S-01');
