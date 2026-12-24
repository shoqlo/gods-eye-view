/**
 * `/api/fire-alerts`: official fire incidents and warning levels from public
 * agency feeds, normalised to one shape so the finder can put the official
 * word next to what the satellites see.
 *
 * Feeds are adapters in FEEDS: each names its agency, fetches one public,
 * keyless URL and maps it to incidents. Adding a country is adding an adapter.
 *
 *   NSW Rural Fire Service major incidents (New South Wales, Australia)
 *
 * The US is covered separately by the NIFC perimeters behind /api/fire-risk.
 *
 * Every incident: { id, agency, region, title, alertLevel, status, type,
 * sizeHa, updated, lat, lon, link }. alertLevel keeps the agency's own words
 * (for NSW: Emergency Warning, Watch and Act, Advice, Not Applicable).
 */

import { readResponseJsonCapped } from './common/http.js';

const TTL_MS = 5 * 60_000;
const STALE_MS = 6 * 60 * 60_000;
const MAX_BYTES = 8 * 1024 * 1024;

/** Pull `KEY: value` pairs out of the RFS description's `<br />` lines. */
export function parseRfsDescription(text) {
  const fields = {};
  for (const line of String(text ?? '').split(/<br\s*\/?>/i)) {
    const match = line.match(/^\s*([A-Z ]+):\s*(.*?)\s*$/);
    if (match)
      fields[match[1].trim()] = match[2].replace(/<[^>]*>/g, '').trim();
  }
  return fields;
}

/** The first Point in a GeoJSON geometry (RFS wraps it in a collection). */
export function firstPoint(geometry) {
  if (!geometry) return null;
  if (geometry.type === 'Point' && Array.isArray(geometry.coordinates)) {
    const [lon, lat] = geometry.coordinates;
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  }
  if (geometry.type === 'GeometryCollection')
    for (const part of geometry.geometries ?? []) {
      const point = firstPoint(part);
      if (point) return point;
    }
  return null;
}

/** Attended by the fire service, but not a fire in the landscape. */
const NOT_LANDSCAPE = /structure|building|car fire|vehicle|mva|transport/i;

/**
 * The feed's `pubDate`, "24/12/2026 5:59:00 AM", as an ISO time. It is in UTC;
 * the description repeats it in Sydney time without saying so.
 */
export function parseRfsTime(text) {
  const match = String(text ?? '')
    .trim()
    .match(
      /^(\d{1,2})\/(\d{1,2})\/(\d{4}) (\d{1,2}):(\d{2}):(\d{2}) (AM|PM)$/i,
    );
  if (!match) return null;
  const [, day, month, year, hour, minute, second, half] = match;
  const hours = (Number(hour) % 12) + (/pm/i.test(half) ? 12 : 0);
  const at = Date.UTC(year, month - 1, day, hours, minute, second);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/**
 * NSW RFS major incidents GeoJSON → incidents. The feed also carries floods,
 * fallen trees and road crashes (`FIRE: No`) and building or car fires; those
 * say nothing about a wildfire next to them and are left out.
 */
export function mapRfsIncidents(body) {
  const out = [];
  for (const feature of Array.isArray(body?.features) ? body.features : []) {
    const props = feature?.properties ?? {};
    const point = firstPoint(feature?.geometry);
    if (!point) continue;
    const fields = parseRfsDescription(props.description);
    if (/^no$/i.test(fields.FIRE ?? '')) continue;
    if (NOT_LANDSCAPE.test(fields.TYPE ?? '')) continue;
    const size = Number.parseFloat(
      String(fields.SIZE ?? '').replace(/[^0-9.]/g, ''),
    );
    out.push({
      id: `nsw-rfs:${String(props.guid ?? props.title ?? '')
        .split('/')
        .pop()}`,
      agency: 'NSW Rural Fire Service',
      region: 'New South Wales, Australia',
      title: String(props.title ?? 'Incident').slice(0, 200),
      alertLevel: String(
        props.category ?? fields['ALERT LEVEL'] ?? 'Unknown',
      ).slice(0, 60),
      status: fields.STATUS ?? null,
      type: fields.TYPE ?? null,
      sizeHa: Number.isFinite(size) ? size : null,
      updated: parseRfsTime(props.pubDate),
      lat: point.lat,
      lon: point.lon,
      link: 'https://www.rfs.nsw.gov.au/fire-information/fires-near-me',
    });
  }
  return out;
}

export const FEEDS = Object.freeze([
  Object.freeze({
    id: 'nsw-rfs',
    agency: 'NSW Rural Fire Service',
    region: 'New South Wales, Australia',
    url: 'https://www.rfs.nsw.gov.au/feeds/majorIncidents.json',
    map: mapRfsIncidents,
  }),
]);

export function fireAlertsProxy({
  feeds = FEEDS,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
} = {}) {
  const cache = new Map(); // feed id → { at, incidents }
  let inflight = null;

  async function readFeed(feed) {
    const signal = AbortSignal.timeout(20_000);
    const response = await fetchImpl(feed.url, {
      signal,
      redirect: 'error',
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${response.status}`);
    }
    return feed.map(await readResponseJsonCapped(response, MAX_BYTES, signal));
  }

  async function refresh() {
    const at = now();
    await Promise.all(
      feeds.map(async (feed) => {
        const previous = cache.get(feed.id);
        if (previous && at - previous.at < TTL_MS) return;
        try {
          cache.set(feed.id, { at, incidents: await readFeed(feed), ok: true });
        } catch (error) {
          console.warn(
            `[fire-alerts] ${feed.id} failed:`,
            error?.message || error,
          );
          if (previous && at - previous.at < STALE_MS)
            cache.set(feed.id, { ...previous, ok: false });
          else
            cache.set(feed.id, {
              at: previous?.at ?? null,
              incidents: [],
              ok: false,
            });
        }
      }),
    );
  }

  async function handler(req, res) {
    const send = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
    const path = (req.url || '/').split('?')[0];
    if (path !== '/' && path !== '')
      return send(404, { error: 'unknown_route' });
    inflight ??= refresh().finally(() => {
      inflight = null;
    });
    await inflight;
    const sources = feeds.map((feed) => {
      const entry = cache.get(feed.id);
      return {
        id: feed.id,
        agency: feed.agency,
        region: feed.region,
        ok: entry?.ok ?? false,
        fetchedAt: entry?.at ?? null,
        count: entry?.incidents.length ?? 0,
      };
    });
    send(200, {
      generatedAt: now(),
      sources,
      incidents: feeds.flatMap((feed) => cache.get(feed.id)?.incidents ?? []),
    });
  }

  return {
    name: 'fire-alerts',
    configureServer({ middlewares }) {
      middlewares.use('/api/fire-alerts', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/fire-alerts', handler);
    },
  };
}
