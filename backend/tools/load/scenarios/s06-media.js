// S-06 Media uploads: media.upload_init, the signed PUT to the storage host (our own: never a third party), and
// media.upload_complete, then media.get until the scan and processing sweep are done. SAMPLE_IMAGE: a JPEG to upload
// (relative to this script; a few hundred kB loads the image processing as real photos do); default: a 32x32 JPEG.
import encoding from 'k6/encoding';
import crypto from 'k6/crypto';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { api, think } from '../lib/browser.js';
import { requirePwa } from '../lib/env.js';
import { owner } from '../lib/garage.js';
import { options as profile } from '../lib/profiles.js';
import { summary } from '../lib/summary.js';

requirePwa();

// A 32x32 grey JPEG (made with sharp).
const SMALL_JPEG =
  '/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAgACADASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAAAP/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAWAQEBAQAAAAAAAAAAAAAAAAAAAwT/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwAA0IAAAAAAP//Z';
const IMAGE = __ENV.SAMPLE_IMAGE ? open(__ENV.SAMPLE_IMAGE, 'b') : encoding.b64decode(SMALL_JPEG);
const CHECKSUM = crypto.sha256(IMAGE, 'base64');

export const options = profile(['media.upload_init', 'media.upload_put', 'media.upload_complete', 'media.get', 'me.get']);

let me = null;

export default function media() {
  const o = owner();
  if (!o) return;
  if (!me) {
    const r = api('GET', '/v1/me', undefined, { name: 'me.get' });
    me = r.status === 200 ? r.json('id') : null;
    if (!me) return;
  }
  const init = api(
    'POST',
    '/v1/media/uploads',
    {
      purpose: 'vehicle_photo',
      owner: { type: 'user', id: me },
      mime_type: 'image/jpeg',
      file_size_bytes: IMAGE.byteLength,
      checksum_sha256: CHECKSUM,
    },
    { name: 'media.upload_init', idem: true },
  );
  if (!check(init, { 'upload ticket': (r) => r.status === 201 || r.status === 200 })) return;
  const t = init.json();
  const put = http.put(t.url, IMAGE, { headers: t.headers, tags: { name: 'media.upload_put' } });
  if (!check(put, { 'bytes stored': (r) => r.status >= 200 && r.status < 300 })) return;
  const done = api('POST', `/v1/media/uploads/${t.upload_id}/complete`, undefined, { name: 'media.upload_complete', idem: true });
  if (!check(done, { 'upload complete (202)': (r) => r.status === 202 })) return;
  const mediaId = done.json('id');
  for (let i = 0; i < 20; i++) {
    sleep(1);
    const a = api('GET', `/v1/media/${mediaId}`, undefined, { name: 'media.get' });
    const status = a.status === 200 ? a.json('scan_status') : null;
    if (status && status !== 'pending') {
      check(a, { 'scanned clean': () => status === 'clean' });
      break;
    }
  }
  think(2, 3);
}

export const handleSummary = summary('S-06');
