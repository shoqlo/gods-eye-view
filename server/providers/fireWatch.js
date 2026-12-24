/**
 * `/api/fire-watch`: live fire areas worldwide, with how each is changing.
 *
 *   GET /api/fire-watch                 the most powerful fires (default 300)
 *       ?limit=1..1000                  how many
 *       &sort=activity|change|newest|distance|weather
 *       &lat=..&lon=..&r=km             only areas within r km of a point
 *       &status=new,growing,...         only these statuses
 *       &country=Australia              only this country (as labelled)
 *       &minPower=25                    at least this many MW per pass
 *       &q=text                         place label contains text
 *       &quiet=1                        also areas not seen in the last day
 *       &permanent=1                    also volcanoes, gas flares, industry
 *       &cameras=1                      only with a live public camera in reach
 *       &watch=id~lat~lon,...           only the areas a person follows, quiet
 *                                       and permanent ones included
 *   GET /api/fire-watch?format=csv      the same query as a CSV file, complete
 *   GET /api/fire-watch/area?id=..      one area with its detections
 *   GET /api/fire-watch/archive         the days there is a full table for
 *       ?day=YYYY-MM-DD                 that table, as CSV (`fireArchive.js`)
 *
 * Built from the FIRMS proxy's detections and a week of history
 * (`fireHistory.js`). Areas are rebuilt only when new detections arrive, about
 * every 30 minutes, in the background: a request is always a slice of the last
 * finished build and never waits for NASA, except the very first one. The fire
 * weather over each area (`fireWeatherGrid.js`) is worked out beside it.
 */

import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { makeRateLimiter, clientKey } from './common/rate-limit.js';
import { readFirmsDetections } from './firms.js';
import { fireArchive } from './fireArchive.js';
import { createFireHistory } from './fireHistory.js';
import { placeAt } from './firePlaces.js';
import {
  AREA_VERSION,
  assignAreaIds,
  buildFireAreas,
  dataTime,
  statusCounts,
} from '../../src/wildfire/areas.js';
import {
  AREA_SORT_IDS,
  AREA_STATUSES,
  WATCH_MATCH_KM,
  areasToCsv,
  countryOptions,
  distanceKm,
  matchesAreaQuery,
  parseWatchParameter,
  sortAreaRows,
} from '../../src/wildfire/finder.js';
import { fireCameras } from './fireCameras.js';
import { fireWeatherGrid } from './fireWeatherGrid.js';

const DEFAULT_LIMIT = 300;
const MAX_LIMIT = 1000;
/** How often to look for newer detections, whether or not anyone is asking. */
const KEEP_WARM_MS = 5 * 60_000;
/** How long the table of a day waits for a source that does not answer. */
const TABLE_PATIENCE_MS = 3 * 60 * 60_000;
/** Labelling this many places takes a few tens of milliseconds. */
const LABEL_BATCH = 400;

const LIMITATIONS = Object.freeze([
  'Satellite heat detections, not confirmed wildfires: crop burning shows too. Volcanoes, gas flares and industry are set apart when they burn in one spot for days, but some are missed.',
  'Each place is seen about twice a day by each satellite, and data arrive about three hours later. Cloud and smoke can hide a fire, so "quiet" may mean hidden.',
  'Change compares fire radiative power per satellite pass with the same passes one day earlier: a measure of intensity, not burned area.',
  'Status describes the last day. It does not predict the next one. Not a life-safety product: follow official warnings.',
  'Fire weather comes from a global model with one value per 0.25° (28 km). It describes the air, not the fire: rising fire weather did not reliably come before a stronger fire.',
]);
const ARCHIVE_NOTE =
  'One table a day: the first list finished after midnight UTC, with every fire area in the world, quiet ones and permanent heat sources included. Add ?day=YYYY-MM-DD for the table.';
const ATTRIBUTION =
  'NASA FIRMS (LANCE), VIIRS and MODIS active fire detections. Fire weather: NOAA GFS. Place names: Natural Earth.';

const breathe = () => new Promise((resolve) => setImmediate(resolve));
const isoDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const csvHeaders = (name) => ({
  'Content-Type': 'text/csv; charset=utf-8',
  'Content-Disposition': `attachment; filename="${name}.csv"`,
});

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
    .filter((value) => AREA_STATUSES.includes(value));
  const minPower = number('minPower');
  const sort = params.get('sort');
  return {
    limit: Math.min(MAX_LIMIT, Math.max(1, Math.round(limit ?? DEFAULT_LIMIT))),
    near,
    statuses,
    country: String(params.get('country') ?? '')
      .trim()
      .slice(0, 120),
    minPower: minPower !== null && minPower > 0 ? minPower : 0,
    query: String(params.get('q') ?? '')
      .trim()
      .slice(0, 80),
    sort: AREA_SORT_IDS.includes(sort) ? sort : near ? 'distance' : 'activity',
    quiet: params.get('quiet') === '1',
    permanent: params.get('permanent') === '1',
    cameras: params.get('cameras') === '1',
    watch: params.has('watch')
      ? parseWatchParameter(params.get('watch'))
      : null,
    csv: params.get('format') === 'csv',
  };
}

/**
 * The areas a query asks for, in the order it asks for.
 * @param {Array<object>} areas
 * @param {object} query From `parseFireWatchQuery`.
 * @param {(area: object) => ?number} [cameraCount]
 * @returns {Array<{area: object, distanceKm: ?number}>}
 */
export function selectAreas(areas, query, cameraCount = () => null) {
  const rows = [];
  for (const area of areas) {
    if (area.kind === 'permanent' && !query.permanent) continue;
    if (query.statuses.length) {
      if (!query.statuses.includes(area.status)) continue;
    } else if (area.status === 'quiet' && !query.quiet) continue;
    if (query.minPower && !(area.powerMw >= query.minPower)) continue;
    if (query.country && area.place.country !== query.country) continue;
    if (!matchesAreaQuery(area, query.query)) continue;
    const km = query.near ? distanceKm(query.near, area.centroid) : null;
    if (query.near && km > query.near.radiusKm) continue;
    if (query.cameras && !(cameraCount(area) > 0)) continue;
    rows.push({ area, distanceKm: km });
  }
  return sortAreaRows(rows, query.sort, Boolean(query.near));
}

/**
 * The areas behind a watchlist: each entry by its identifier, or else the
 * nearest area still burning where it was.
 * @returns {{areas: Array<object>, found: Array<{id: string, areaId: ?string}>}}
 */
export function followAreas(areas, byId, watch) {
  const hits = new Map();
  const found = watch.map((entry) => {
    let hit = byId.get(entry.id) ?? null;
    if (!hit) {
      let best = WATCH_MATCH_KM;
      for (const area of areas) {
        // A cheap latitude test first: there are thousands of areas.
        if (Math.abs(area.centroid.lat - entry.lat) > 0.2) continue;
        const km = distanceKm(entry, area.centroid);
        if (km <= best) {
          best = km;
          hit = area;
        }
      }
    }
    if (hit) hits.set(hit.id, hit);
    return { id: entry.id, areaId: hit?.id ?? null };
  });
  return { areas: [...hits.values()], found };
}

/** The identifiers of past areas, so a fire keeps its name across restarts. */
async function readIds(file) {
  try {
    const saved = JSON.parse(await fsp.readFile(file, 'utf8'));
    return new Map(
      (Array.isArray(saved) ? saved : []).filter(
        (entry) =>
          Array.isArray(entry) &&
          Number.isFinite(entry[0]) &&
          typeof entry[1]?.[0] === 'string' &&
          Number.isFinite(entry[1]?.[1]),
      ),
    );
  } catch {
    return new Map();
  }
}

export function fireWatchProxy({
  readDetections = readFirmsDetections,
  history = createFireHistory(),
  cacheDir = path.join(process.cwd(), '.gev-cache'),
  now = () => Date.now(),
  lookupPlace = placeAt,
  cameras = fireCameras,
  weather = fireWeatherGrid,
  archive = fireArchive,
  keepWarmMs = KEEP_WARM_MS,
} = {}) {
  let built = null;
  let building = null;
  let ids = null;
  const idFile = cacheDir ? path.join(cacheDir, 'fire-area-ids.json') : null;
  const places = new Map();
  const allow = makeRateLimiter({ windowMs: 60_000, max: 60, globalMax: 600 });

  let cameraCounts = { version: null, build: null, byId: new Map(), areas: 0 };

  /** Cameras in reach of each area, counted again when either list changes. */
  function countCameras() {
    const version = cameras.version;
    if (version === null) return;
    if (cameraCounts.version === version && cameraCounts.build === built)
      return;
    const byId = new Map();
    let areas = 0;
    for (const area of built.areas) {
      const count = cameras.count(area.centroid);
      byId.set(area.id, count);
      if (count > 0 && area.kind === 'fire' && area.status !== 'quiet')
        areas += 1;
    }
    cameraCounts = { version, build: built, byId, areas };
  }
  const cameraCount = (area) => cameraCounts.byId.get(area.id) ?? null;

  /**
   * The fire weather over every area, again when a new forecast is in. Resolves
   * when it is there, also for whoever asks while it is being worked out.
   */
  async function rateWeather(build = built) {
    // Again if a newer forecast came in meanwhile.
    while (build && build.rating?.version !== weather.version) {
      build.rating = {
        version: weather.version,
        done: rate(build).catch((error) =>
          console.warn('[fire-watch] no weather:', error?.message),
        ),
      };
      await build.rating.done;
    }
    await build?.rating.done;
  }

  /**
   * Every area gets its weather at the same moment. Otherwise a download, or
   * the table of the day, could catch the list half done.
   */
  async function rate(build) {
    const { version } = weather;
    const { run } = weather.about;
    const ahead = [];
    for (const { centroid } of build.areas) {
      ahead.push(weather.at(centroid.lat, centroid.lon));
      if (ahead.length % LABEL_BATCH === 0) await breathe();
    }
    // Partly from one forecast and partly from the next: leave it to that one.
    if (weather.version !== version) return;
    build.weatherRun = run;
    build.areas.forEach((area, i) => {
      area.weather = ahead[i] && {
        danger: ahead[i].danger,
        ...ahead[i].trend,
      };
    });
  }

  const followWeather = () => weather.refresh().then(() => rateWeather());

  /** Rows of `selectAreas` as a CSV file that says when and how it was made. */
  function tableOf(rows, data) {
    const table = areasToCsv(
      rows.map(({ area, distanceKm: km }) => ({
        area: { ...area, cameras: cameraCount(area) },
        distanceKm: km,
      })),
      {
        generatedAt: data.generatedAt,
        dataTime: data.asOf,
        version: AREA_VERSION,
        weatherRun: data.weatherRun,
      },
    );
    // The byte-order mark makes spreadsheet programs read it as UTF-8.
    return `\ufeff${table}`;
  }

  /** The day whose table is due, and since when it has been. */
  let due = { day: null, since: 0 };

  /** The first complete list of a new day (UTC) goes into the archive. */
  async function keepToday() {
    const data = built;
    // Half a week of history, or yesterday's detections, would mislead.
    if (!data?.seeded || data.source.stale) return false;
    const day = isoDay(data.generatedAt);
    if ((await archive.days()).includes(day)) return false;
    if (due.day !== day) due = { day, since: now() };
    await rateWeather(data);
    // A newer list came while that was worked out: the next round takes it.
    if (built !== data) return false;
    // Weather and camera lists take up to a minute after a start. The table is
    // written once, so a column that is empty now stays empty for good. A
    // source that is down all night must not cost the whole day, though.
    const whole = weather.version && cameras.version;
    if (!whole && now() - due.since < TABLE_PATIENCE_MS) return false;
    countCameras();
    const table = tableOf(
      selectAreas(data.areas, parseFireWatchQuery('quiet=1&permanent=1')),
      data,
    );
    return archive.keep(day, () => table);
  }

  /** Everything about an area but its drawing points and internal keys. */
  function listEntry({ area, distanceKm: km }) {
    const { points: _points, cellKeys: _cellKeys, ...rest } = area;
    return {
      ...rest,
      cameras: cameraCount(area),
      ...(km === null ? null : { distanceKm: Math.round(km * 10) / 10 }),
    };
  }

  /** Fires barely move, so a place is looked up once per 0.05° (5 km). */
  function placeOf(area) {
    const key = `${Math.round(area.centroid.lat * 20)}:${Math.round(area.centroid.lon * 20)}`;
    let place = places.get(key);
    if (!place) {
      place = lookupPlace(area.centroid.lat, area.centroid.lon);
      places.set(key, place);
      if (places.size > 60_000) places.delete(places.keys().next().value);
    }
    return place;
  }

  async function build(entry) {
    const log = await history.merge(entry.fires);
    const at = now();
    const areas = buildFireAreas(log, { now: at });
    const asOf = dataTime(log, at) ?? at;
    const span = log.span();
    await breathe();
    ids ??= idFile ? await readIds(idFile) : new Map();
    assignAreaIds(areas, ids, asOf);
    for (let i = 0; i < areas.length; i += 1) {
      const area = areas[i];
      area.place = placeOf(area);
      // Nothing out at sea is a wildfire: it is a platform, a ship or a
      // volcano on an island too small for the map.
      if (!area.place.country) area.kind = 'permanent';
      if (i % LABEL_BATCH === LABEL_BATCH - 1) await breathe();
    }
    const fires = areas.filter((area) => area.kind === 'fire');
    const byStatus = statusCounts(fires);
    const next = {
      at: entry.at,
      seeded: history.complete(),
      generatedAt: at,
      asOf,
      areas,
      byId: new Map(areas.map((area) => [area.id, area])),
      counts: {
        burning: fires.length - byStatus.quiet,
        quiet: byStatus.quiet,
        permanent: areas.length - fires.length,
        byStatus,
      },
      countries: countryOptions(
        fires.filter((area) => area.status !== 'quiet'),
      ),
      source: {
        mode: entry.mode ?? 'keyed',
        fetchedAt: entry.at,
        stale: entry.stale,
        satellites: entry.sources,
        historyFrom: span?.first ?? null,
      },
    };
    await rateWeather(next);
    built = next;
    if (idFile)
      await fsp
        .mkdir(cacheDir, { recursive: true })
        .then(() => fsp.writeFile(`${idFile}.part`, JSON.stringify([...ids])))
        .then(() => fsp.rename(`${idFile}.part`, idFile))
        .catch((error) =>
          console.warn('[fire-watch] ids not saved:', error?.message),
        );
    return built;
  }

  /** Bring the build up to date; one at a time. Never throws. */
  function refresh() {
    building ??= (async () => {
      try {
        // The week of history first: without it every fire looks new.
        if (!built) await history.fill();
        const entry = await readDetections({ wait: true });
        if (!entry) return built;
        if (
          built &&
          built.at === entry.at &&
          built.seeded === history.complete()
        ) {
          built.source.stale = entry.stale;
          return built;
        }
        return await build(entry);
      } catch (error) {
        console.warn('[fire-watch] build failed:', error?.message || error);
        return built;
      }
    })().finally(() => {
      building = null;
      // A history that could not be read at the start is tried again later.
      if (built && !history.complete())
        history.fill().then(
          (added) => added && refresh(),
          () => {},
        );
    });
    return building;
  }

  /** What to answer from: the last build at once, or the first one when ready. */
  async function current() {
    if (!built) return refresh();
    if (!building && now() - built.generatedAt > keepWarmMs) refresh();
    return built;
  }

  async function handler(req, res) {
    const send = (status, body, headers = {}) => {
      if (res.headersSent) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...headers,
      });
      res.end(typeof body === 'string' ? body : JSON.stringify(body));
    };
    if (req.method !== 'GET') return send(405, { error: 'method_not_allowed' });
    const url = new URL(req.url || '/', 'http://localhost');
    const route = url.pathname;
    if (!['', '/', '/area', '/archive'].includes(route))
      return send(404, { error: 'unknown_route' });
    if (route === '/archive') {
      const day = url.searchParams.get('day');
      if (day === null)
        return send(200, { days: await archive.days(), about: ARCHIVE_NOTE });
      const table = await archive.read(day);
      return table === null
        ? send(404, { error: 'no_table_for_that_day' })
        : send(200, table, csvHeaders(`fire-areas-${day}`));
    }
    // Built answers cost nothing to slice; only a request that would build
    // new areas is counted (behind Caddy every user shares one bucket).
    if (!built && !building && !allow(clientKey(req)))
      return send(429, { error: 'rate_limited' });

    const data = await current();
    if (!data) return send(502, { error: 'fire_detections_unavailable' });
    const about = {
      generatedAt: data.generatedAt,
      dataTime: data.asOf,
      version: AREA_VERSION,
    };

    cameras.keepFresh();
    countCameras();
    followWeather();

    if (route === '/area') {
      const area = data.byId.get(url.searchParams.get('id') ?? '');
      if (!area) return send(404, { error: 'unknown_area' });
      return send(200, {
        ...about,
        source: data.source,
        area: {
          ...listEntry({ area, distanceKm: null }),
          points: area.points,
        },
        limitations: LIMITATIONS,
        attribution: ATTRIBUTION,
      });
    }

    const query = parseFireWatchQuery(url.search);
    const followed = query.watch
      ? followAreas(data.areas, data.byId, query.watch)
      : null;
    // Followed areas stay listed when they go quiet or turn out permanent; the
    // rest of the query narrows them like any other list.
    const rows = selectAreas(
      followed?.areas ?? data.areas,
      followed ? { ...query, near: null, quiet: true, permanent: true } : query,
      cameraCount,
    );
    if (query.csv) {
      const day = new Date(data.asOf)
        .toISOString()
        .slice(0, 16)
        .replace(':', '');
      return send(200, tableOf(rows, data), csvHeaders(`fire-areas-${day}Z`));
    }
    const listed = rows.slice(0, query.limit).map(listEntry);
    send(200, {
      ...about,
      source: data.source,
      weather: weather.about,
      counts: {
        ...data.counts,
        withCameras: cameraCounts.version === null ? null : cameraCounts.areas,
        matched: rows.length,
        returned: listed.length,
      },
      countries: data.countries,
      areas: listed,
      ...(followed ? { followed: followed.found } : null),
      limitations: LIMITATIONS,
      attribution: ATTRIBUTION,
    });
  }

  function install({ middlewares }) {
    middlewares.use('/api/fire-watch', handler);
  }

  /** On a hosted server, build at start and stay fresh with nobody asking. */
  function installHosted(server) {
    install(server);
    if (!(keepWarmMs > 0) || !server.httpServer) return;
    let timer = null;
    server.httpServer.once('listening', () => {
      const stayFresh = () => {
        const cameraLists = cameras.keepFresh();
        // One after the other: both need a lot of memory while they load.
        refresh()
          .then(followWeather)
          .then(() => cameraLists)
          .then(keepToday)
          .catch((error) =>
            console.warn('[fire-watch] not fresh:', error?.message),
          );
      };
      stayFresh();
      timer = setInterval(stayFresh, keepWarmMs);
      timer.unref?.();
    });
    server.httpServer.once('close', () => clearInterval(timer));
  }

  return {
    name: 'fire-watch',
    api: { refresh, keepToday },
    configureServer: install,
    configurePreviewServer: installHosted,
  };
}
