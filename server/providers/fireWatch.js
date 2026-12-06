/**
 * `/api/fire-watch`: live fire areas worldwide, with how each is changing.
 *
 *   GET /api/fire-watch                 the most active areas (default 300)
 *       ?limit=1..1000                  how many
 *       &lat=..&lon=..&r=km             only areas within r km of a point,
 *                                       nearest first is the caller's choice
 *       &status=new,growing,...         only these statuses
 *       &country=Australia              only this country (as labelled)
 *       &minFrp=100                     only areas with at least this FRP in 24 h
 *       &q=text                         place label contains text
 *   GET /api/fire-watch/area?id=fa_..   one area with its detections
 *
 * Built from the FIRMS proxy's 48 h of detections (readFirmsDetections), so it
 * needs no key and makes no upstream request of its own. Areas are rebuilt
 * only when the FIRMS entry changes (about every 30 min); every request in
 * between is a slice of the same result, served before the rate limiter.
 */

import { makeRateLimiter, clientKey } from './common/rate-limit.js';
import { readFirmsDetections } from './firms.js';
import { placeAt } from './firePlaces.js';
import {
  AREA_VERSION,
  buildFireAreas,
  statusCounts,
} from '../../src/wildfire/areas.js';

const DEFAULT_LIMIT = 300;
const MAX_LIMIT = 1000;
const STATUSES = ['new', 'growing', 'steady', 'easing', 'quiet'];

const LIMITATIONS = Object.freeze([
  'Satellite heat detections, not confirmed wildfires: crop burning, gas flares and industry also show.',
  'Each place is seen about twice a day per satellite; cloud and smoke can hide a fire, so "quiet" may mean hidden.',
  'Change compares fire radiative power in the last 24 h with the 24 h before: a measure of intensity, not burned area.',
  'Not a spread forecast and not a life-safety product. Follow official warnings.',
]);

function distanceKm(a, b) {
  const radians = Math.PI / 180;
  const dLat = (b.lat - a.lat) * radians;
  const dLon = (b.lon - a.lon) * radians;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * radians) *
      Math.cos(b.lat * radians) *
      Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/** Parse and clamp the query; anything malformed falls back to a default. */
export function parseFireWatchQuery(search) {
  const params = new URLSearchParams(search);
  const number = (key) => {
    const raw = params.get(key);
    if (raw === null || raw.trim() === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
  };
  const limit = number('limit');
  const lat = number('lat');
  const lon = number('lon');
  const radius = number('r');
  const near =
    lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
      ? { lat, lon, radiusKm: Math.min(2000, Math.max(1, radius ?? 250)) }
      : null;
  const statuses = String(params.get('status') ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => STATUSES.includes(value));
  const minFrp = number('minFrp');
  return {
    limit: Math.min(MAX_LIMIT, Math.max(1, Math.round(limit ?? DEFAULT_LIMIT))),
    near,
    statuses,
    country: String(params.get('country') ?? '')
      .trim()
      .slice(0, 120),
    minFrp: minFrp !== null && minFrp > 0 ? minFrp : 0,
    query: String(params.get('q') ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 80),
  };
}

/** Strip the drawing points, label the place, add distance when asked. */
function listEntry(area, near) {
  const { points: _points, ...rest } = area;
  return near
    ? {
        ...rest,
        distanceKm: Math.round(distanceKm(near, area.centroid) * 10) / 10,
      }
    : rest;
}

export function fireWatchProxy({
  readDetections = readFirmsDetections,
  now = () => Date.now(),
  lookupPlace = placeAt,
} = {}) {
  let built = null; // { at, areas, generatedAt, source }
  let building = null;
  const places = new Map();
  const allow = makeRateLimiter({ windowMs: 60_000, max: 60, globalMax: 600 });

  function label(area) {
    let place = places.get(area.id);
    if (!place) {
      place = lookupPlace(area.centroid.lat, area.centroid.lon);
      places.set(area.id, place);
      if (places.size > 20_000) places.delete(places.keys().next().value);
    }
    area.place = place;
    return area;
  }

  /** The current areas, rebuilt only when the detections change. */
  async function current() {
    const entry = await readDetections();
    if (!entry) return built;
    if (built && built.at === entry.at) {
      built.source.stale = entry.stale;
      return built;
    }
    building ??= Promise.resolve()
      .then(() => {
        const at = now();
        const areas = buildFireAreas(entry.fires, { now: at });
        built = {
          at: entry.at,
          generatedAt: at,
          areas,
          counts: statusCounts(areas),
          source: {
            mode: entry.mode ?? 'keyed',
            fetchedAt: entry.at,
            stale: entry.stale,
            satellites: entry.sources,
          },
        };
        return built;
      })
      .finally(() => {
        building = null;
      });
    return building;
  }

  async function handler(req, res) {
    const send = (status, body) => {
      if (res.headersSent) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
    const url = new URL(req.url || '/', 'http://localhost');
    const path = url.pathname;
    if (path !== '/' && path !== '' && path !== '/area')
      return send(404, { error: 'unknown_route' });
    // Built answers cost nothing to slice; only a request that would build
    // new areas is counted (behind Caddy every user shares one bucket).
    if (!built && !building && !allow(clientKey(req)))
      return send(429, { error: 'rate_limited' });

    let data;
    try {
      data = await current();
    } catch (error) {
      console.warn('[fire-watch] build failed:', error?.message || error);
      data = built;
    }
    if (!data) return send(502, { error: 'fire_detections_unavailable' });

    if (path === '/area') {
      const id = url.searchParams.get('id') ?? '';
      const area = data.areas.find((entry) => entry.id === id);
      if (!area) return send(404, { error: 'unknown_area' });
      return send(200, {
        generatedAt: data.generatedAt,
        version: AREA_VERSION,
        area: label({ ...area }),
        limitations: LIMITATIONS,
      });
    }

    const query = parseFireWatchQuery(url.search);
    let areas = data.areas;
    if (query.statuses.length)
      areas = areas.filter((area) => query.statuses.includes(area.status));
    if (query.minFrp)
      areas = areas.filter((area) => area.frp24 >= query.minFrp);
    if (query.near)
      areas = areas.filter(
        (area) => distanceKm(query.near, area.centroid) <= query.near.radiusKm,
      );
    // Country and text match the place label, looked up (and cached) per
    // area; only areas that passed the cheaper filters are labelled.
    if (query.country || query.query)
      areas = areas.filter((area) => {
        const place = label({ ...area }).place;
        if (query.country && place.country !== query.country) return false;
        if (
          query.query &&
          !`${place.label} ${area.id}`.toLowerCase().includes(query.query)
        )
          return false;
        return true;
      });
    const listed = areas
      .slice(0, query.limit)
      .map((area) => label(listEntry(area, query.near)));
    send(200, {
      generatedAt: data.generatedAt,
      version: AREA_VERSION,
      source: data.source,
      counts: {
        areas: data.areas.length,
        matched: areas.length,
        returned: listed.length,
        byStatus: data.counts,
      },
      areas: listed,
      limitations: LIMITATIONS,
    });
  }

  return {
    name: 'fire-watch',
    configureServer({ middlewares }) {
      middlewares.use('/api/fire-watch', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/fire-watch', handler);
    },
  };
}
