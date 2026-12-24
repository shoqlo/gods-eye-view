/**
 * Public cameras near a fire, from every network the server knows:
 *
 *   GET /api/fire-cameras?lat=..&lon=..&limit=1..12
 *
 *  - ALERTCalifornia's fire-lookout cameras (mountain tops, pan and zoom);
 *  - the app's own camera catalog (road and public webcams, many countries).
 *
 * The lists are read once here instead of by every browser, so the page stays
 * light and the count of cameras per fire covers every fire in the world, not
 * just the ones on screen (`/api/fire-watch?cameras=1`).
 *
 * "In reach" is a claim, so it is kept modest: 60 km for a mountain-top
 * lookout, 25 km for a road camera, and only cameras that sent a picture in
 * the last hour where the network says so. `facing` says whether the camera
 * points at the fire right now, when its direction is known. Pictures are not
 * relayed here: each entry says where to load its frame.
 */

import { readCctvSources } from './cctv.js';
import { isVideoFeedType } from './cctv/normalize.js';

const ALERT_LIST =
  'https://cameras.alertcalifornia.org/public-camera-data/all_cameras-v3.json';
const ALERT_FRAMES = 'https://cameras.alertcalifornia.org/public-camera-data/';
const ALERT_MAX_BYTES = 8 * 1024 * 1024;

export const LOOKOUT_REACH_KM = 60;
export const ROADSIDE_REACH_KM = 25;
const MAX_REACH_KM = Math.max(LOOKOUT_REACH_KM, ROADSIDE_REACH_KM);

const REFRESH_MS = 5 * 60_000;
/** A lookout that has sent nothing for this long is treated as off. */
const OFFLINE_MS = 60 * 60_000;
/** Added to half the field of view: smoke is wider than its source. */
const FACING_MARGIN_DEG = 5;
const DEFAULT_LIMIT = 4;
const MAX_LIMIT = 12;

const RADIANS = Math.PI / 180;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * RADIANS;
  const dLon = (b.lon - a.lon) * RADIANS;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * RADIANS) *
      Math.cos(b.lat * RADIANS) *
      Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

/** Compass bearing from one point to another, 0–360. */
export function bearingDeg(from, to) {
  const y =
    Math.sin((to.lon - from.lon) * RADIANS) * Math.cos(to.lat * RADIANS);
  const x =
    Math.cos(from.lat * RADIANS) * Math.sin(to.lat * RADIANS) -
    Math.sin(from.lat * RADIANS) *
      Math.cos(to.lat * RADIANS) *
      Math.cos((to.lon - from.lon) * RADIANS);
  return (Math.atan2(y, x) / RADIANS + 360) % 360;
}

/** Whether a camera points at a place: true, false, or null when unknown. */
export function isFacing(camera, point) {
  if (!finite(camera.headingDeg) || !finite(camera.fovDeg)) return null;
  const off = Math.abs(
    ((bearingDeg(camera, point) - camera.headingDeg + 540) % 360) - 180,
  );
  return off <= camera.fovDeg / 2 + FACING_MARGIN_DEG;
}

/** ALERTCalifornia's list → cameras. Off-line ones are left out. */
export function mapLookouts(body, now) {
  const out = [];
  for (const feature of Array.isArray(body?.features) ? body.features : []) {
    const props = feature?.properties;
    const [lon, lat] = feature?.geometry?.coordinates ?? [];
    const stream = Array.isArray(props?.stream_ids)
      ? props.stream_ids[0]
      : null;
    if (!finite(lat) || !finite(lon) || typeof stream !== 'string') continue;
    const lastFrameAt = finite(props.last_frame_ts)
      ? props.last_frame_ts * 1000
      : null;
    if (lastFrameAt === null || now - lastFrameAt > OFFLINE_MS) continue;
    out.push({
      id: `alertca-${props.id ?? stream}`,
      name: String(props.name ?? props.id ?? stream).slice(0, 120),
      lat,
      lon,
      kind: 'lookout',
      headingDeg: finite(props.az_current) ? props.az_current : null,
      fovDeg: finite(props.fov) ? props.fov : null,
      lastFrameAt,
      frame: `${ALERT_FRAMES}${encodeURIComponent(stream)}/latest-frame.jpg`,
      // The line they ask for: alertcalifornia.org/images-and-video
      credit: 'ALERTCalifornia | UC San Diego',
      reachKm: LOOKOUT_REACH_KM,
    });
  }
  return out;
}

/** The app's camera catalog → cameras. Direction only where it is known. */
export function mapRoadside(sources) {
  const out = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    if (!source?.id || !finite(source.lat) || !finite(source.lon)) continue;
    // Moving video without a still picture plays on the 3D map only.
    if (isVideoFeedType(source.feedType) && !source.snapshotUrl) continue;
    const known = source.headingConfidence === 'high';
    out.push({
      id: String(source.id),
      name: String(source.name || source.id).slice(0, 120),
      lat: source.lat,
      lon: source.lon,
      kind: 'roadside',
      headingDeg: known && finite(source.headingDeg) ? source.headingDeg : null,
      fovDeg: known && finite(source.fovDeg) ? source.fovDeg : null,
      lastFrameAt: null,
      frame: `/api/cctv/frame/${encodeURIComponent(source.id)}`,
      credit: String(
        source.credit || source.provider || source.city || 'Public camera',
      ).slice(0, 160),
      reachKm: ROADSIDE_REACH_KM,
    });
  }
  return out;
}

const cellOf = (lat, lon) => `${Math.floor(lat)}:${Math.floor(lon)}`;

/** Cameras in one-degree cells, so asking about 8,000 fires stays instant. */
export function indexCameras(cameras) {
  const cells = new Map();
  for (const camera of cameras) {
    const key = cellOf(camera.lat, camera.lon);
    const cell = cells.get(key);
    if (cell) cell.push(camera);
    else cells.set(key, [camera]);
  }
  /**
   * Cameras in reach of a point: those facing it first, then nearest. A mountain
   * top that faces it sees far more than a road camera that does.
   */
  function near(point) {
    const dLat = MAX_REACH_KM / 110;
    const dLon = dLat / Math.max(0.15, Math.cos(point.lat * RADIANS));
    const found = [];
    for (
      let lat = Math.floor(point.lat - dLat);
      lat <= Math.floor(point.lat + dLat);
      lat += 1
    )
      for (
        let lon = Math.floor(point.lon - dLon);
        lon <= Math.floor(point.lon + dLon);
        lon += 1
      )
        for (const camera of cells.get(`${lat}:${((lon + 540) % 360) - 180}`) ??
          []) {
          const km = distanceKm(point, camera);
          if (km <= camera.reachKm)
            found.push({ camera, km, facing: isFacing(camera, point) });
        }
    const rank = ({ camera, facing }) =>
      facing === true ? (camera.kind === 'lookout' ? 0 : 1) : 2;
    return found.sort((a, b) => rank(a) - rank(b) || a.km - b.km);
  }
  return { size: cameras.length, near };
}

export function createFireCameras({
  readCatalog = readCctvSources,
  fetchImpl = (...args) => globalThis.fetch(...args),
  now = () => Date.now(),
} = {}) {
  let index = null;
  let version = 0;
  let loadedAt = -Infinity;
  let loading = null;
  const networks = {
    lookouts: { ok: false, count: 0, list: [] },
    roadside: { ok: false, count: 0, list: [] },
  };

  async function readLookouts() {
    const response = await fetchImpl(ALERT_LIST, {
      signal: AbortSignal.timeout(20_000),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error(`HTTP ${response.status}`);
    }
    const text = await response.text();
    if (text.length > ALERT_MAX_BYTES) throw new Error('list too large');
    return mapLookouts(JSON.parse(text), now());
  }

  /** One network failing keeps its last list and never hides the other. */
  async function take(name, read) {
    try {
      const list = await read();
      networks[name] = { ok: list.length > 0, count: list.length, list };
    } catch (error) {
      networks[name] = { ...networks[name], ok: false };
      console.warn(`[fire-cameras] ${name}:`, error?.message || error);
    }
  }

  function refresh() {
    loading ??= Promise.all([
      take('lookouts', readLookouts),
      take('roadside', async () => mapRoadside(await readCatalog())),
    ])
      .then(() => {
        loadedAt = now();
        const all = [...networks.lookouts.list, ...networks.roadside.list];
        // No list could be read: "not known" is not the same as "none".
        if (!all.length) return;
        index = indexCameras(all);
        version += 1;
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }

  /**
   * Start a refresh when due. Returns the one under way, or null; answers to
   * people never wait for it after the first.
   */
  function keepFresh() {
    return now() - loadedAt > REFRESH_MS ? refresh() : loading;
  }

  return {
    refresh,
    keepFresh,
    /** Changes whenever the lists do; null until the first are in. */
    get version() {
      return index ? version : null;
    },
    /** How many cameras are in reach of a point, or null when not known. */
    count(point) {
      return index ? index.near(point).length : null;
    },
    async near(point) {
      if (loadedAt === -Infinity) await refresh();
      else keepFresh();
      return index?.near(point) ?? [];
    },
    networks: () =>
      Object.fromEntries(
        Object.entries(networks).map(([name, { ok, count }]) => [
          name,
          { ok, count },
        ]),
      ),
  };
}

/** The one instance the page and the fire list share. */
export const fireCameras = createFireCameras();

export function fireCamerasProxy({ cameras = fireCameras } = {}) {
  async function handler(req, res) {
    const send = (status, body) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
    const url = new URL(req.url || '/', 'http://localhost');
    if (url.pathname !== '/' && url.pathname !== '')
      return send(404, { error: 'unknown_route' });
    const read = (key) => {
      const raw = url.searchParams.get(key);
      return raw === null || raw.trim() === '' ? NaN : Number(raw);
    };
    const point = { lat: read('lat'), lon: read('lon') };
    if (!(Math.abs(point.lat) <= 90) || !(Math.abs(point.lon) <= 180))
      return send(400, { error: 'lat_lon_required' });
    const limit = Math.min(
      MAX_LIMIT,
      Math.max(1, Math.round(read('limit')) || DEFAULT_LIMIT),
    );
    const found = await cameras.near(point);
    const networks = cameras.networks();
    if (!networks.lookouts.count && !networks.roadside.count)
      return send(502, { error: 'camera_lists_unavailable' });
    send(200, {
      networks,
      total: found.length,
      cameras: found.slice(0, limit).map(({ camera, km, facing }) => {
        const { reachKm: _reachKm, ...rest } = camera;
        return { ...rest, km: Math.round(km * 10) / 10, facing };
      }),
    });
  }

  const install = ({ middlewares }) =>
    void middlewares.use('/api/fire-cameras', handler);
  return {
    name: 'fire-cameras',
    configureServer: install,
    configurePreviewServer: install,
  };
}
