import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fireWatchProxy, parseFireWatchQuery } from './fireWatch.js';
import { createFireHistory } from './fireHistory.js';
import { placeAt } from './firePlaces.js';
import {
  DAY,
  HOUR,
  fire,
  heartbeat,
  pass,
  passTime,
  record,
} from '../../src/testSupport/fireWorld.mjs';

const TODAY = Date.parse('2026-12-20T00:00:00Z');
const DATA_END = TODAY + 17 * HOUR;
const NOW = DATA_END + 3 * HOUR;

const KIMBERLEY = { lat: -17.9, lon: 122.6 };
const NSW = { lat: -33.2, lon: 150.4 };
const GHANA = { lat: 8.0, lon: -1.2 };
const LAGOS_FLARE = { lat: 4.6, lon: 7.0 };
const OFFSHORE = { lat: 0, lon: -30 };

/** Seven days of detections: five fires, each with its own story. */
function detections({ to = DATA_END, extra = [] } = {}) {
  const week = (power) =>
    Object.fromEntries([0, -1, -2, -3, -4, -5, -6].map((d) => [d, power]));
  return [
    ...heartbeat({ from: TODAY - 8 * DAY, to }),
    // Growing fourfold.
    ...fire(KIMBERLEY, TODAY, {
      0: [800, 80],
      '-1': [200, 20],
      '-2': [200, 20],
    }),
    // New this afternoon.
    ...fire(NSW, TODAY, { 0: [90, 0] }),
    // Steady, and the strongest.
    ...fire(GHANA, TODAY, {
      0: [1500, 100],
      '-1': [1500, 100],
      '-2': [1500, 100],
    }),
    // A gas flare, and something burning far out at sea.
    ...fire(LAGOS_FLARE, TODAY, week([60, 60])),
    ...fire(OFFSHORE, TODAY, { 0: [70, 0] }),
    // Out since yesterday.
    ...fire({ lat: 40.3, lon: -120.9 }, TODAY, { '-2': [300, 50] }),
    ...extra,
  ];
}

const CAMERAS = {
  version: 1,
  keepFresh() {},
  count: (point) => (Math.abs(point.lat - NSW.lat) < 1 ? 3 : 0),
};

/** Hot and dry in Australia, mild everywhere else. */
const weatherOf = (lat, lon) =>
  lon > 100
    ? {
        danger: lat < -30 ? 'extreme' : 'very_high',
        trend: {
          direction: 'rising',
          changePct: 40,
          pastPeakFfwi: 40,
          nextPeakFfwi: 56,
        },
        drivers: [],
      }
    : {
        danger: 'low',
        trend: {
          direction: 'steady',
          changePct: 0,
          pastPeakFfwi: 5,
          nextPeakFfwi: 5,
        },
        drivers: [],
      };
const weatherGrid = () => ({
  version: 'one',
  about: { status: 'ok', model: 'GFS', run: '2026-12-20T12:00:00.000Z' },
  asked: 0,
  refresh: async () => {},
  at(lat, lon) {
    this.asked += 1;
    return this.version && weatherOf(lat, lon);
  },
});

function setup({
  entry = {
    at: 1,
    mode: 'public',
    stale: false,
    sources: ['NOAA-20'],
    fires: detections(),
  },
  cacheDir = null,
  cameras = CAMERAS,
  now = NOW,
  weather = weatherGrid(),
  archive = undefined,
} = {}) {
  const state = { entry, now, reads: 0, places: 0 };
  const plugin = fireWatchProxy({
    readDetections: async () => {
      state.reads += 1;
      if (state.entry instanceof Error) throw state.entry;
      return state.entry;
    },
    history: createFireHistory({
      cacheDir,
      now: () => state.now,
      seedAllowed: () => false,
      warn: () => {},
    }),
    cacheDir,
    now: () => state.now,
    lookupPlace: (lat, lon) => {
      state.places += 1;
      return placeAt(lat, lon);
    },
    cameras,
    weather,
    archive,
  });
  let handler;
  plugin.configureServer({
    middlewares: { use: (_path, fn) => (handler = fn) },
  });
  const call = async (url = '/', method = 'GET') => {
    const res = {
      headersSent: false,
      writeHead(status, headers) {
        this.status = status;
        this.headers = headers;
      },
      end(body) {
        this.body = body;
      },
    };
    await handler(
      { url, method, headers: {}, socket: { remoteAddress: '127.0.0.1' } },
      res,
    );
    const json = /json/.test(res.headers?.['Content-Type'] ?? '')
      ? JSON.parse(res.body)
      : null;
    return { status: res.status, headers: res.headers, body: res.body, json };
  };
  return { state, call, plugin, ...plugin.api };
}

const countries = ({ json }) => json.areas.map((area) => area.place.country);

test('the query is parsed and clamped', () => {
  const base = {
    limit: 300,
    near: null,
    statuses: [],
    country: '',
    minPower: 0,
    query: '',
    sort: 'activity',
    quiet: false,
    permanent: false,
    cameras: false,
    watch: null,
    csv: false,
  };
  assert.deepEqual(parseFireWatchQuery(''), base);
  assert.deepEqual(
    parseFireWatchQuery(
      '?limit=5000&lat=-17.9&lon=122.2&r=99999&status=new,bogus&country=Australia&minPower=50&q=Wales&sort=newest&quiet=1&permanent=1&cameras=1&format=csv',
    ),
    {
      ...base,
      limit: 1000,
      near: { lat: -17.9, lon: 122.2, radiusKm: 2000 },
      statuses: ['new'],
      country: 'Australia',
      minPower: 50,
      query: 'Wales',
      sort: 'newest',
      quiet: true,
      permanent: true,
      cameras: true,
      csv: true,
    },
  );
  assert.equal(parseFireWatchQuery('?lat=1&lon=1').sort, 'distance');
  assert.deepEqual(
    parseFireWatchQuery(
      '?lat=200&lon=1&limit=abc&minPower=-3&sort=toString&format=exe',
    ),
    base,
  );
  assert.deepEqual(parseFireWatchQuery('?watch=a~1~2,broken,b~95~0').watch, [
    { id: 'a', lat: 1, lon: 2 },
  ]);
});

test('fires worldwide, most powerful first, with their place and trend', async () => {
  const { call } = setup();
  const answer = await call('/');
  assert.equal(answer.status, 200);
  assert.deepEqual(
    answer.json.areas.map((area) => [
      area.place.state ?? area.place.country,
      area.status,
      area.changePct,
    ]),
    [
      [answer.json.areas[0].place.state, 'steady', 0],
      ['Western Australia', 'growing', 300],
      ['New South Wales', 'new', null],
    ],
  );
  assert.equal(answer.json.areas[0].place.country, 'Ghana');
  assert.deepEqual(answer.json.counts, {
    burning: 3,
    quiet: 1,
    permanent: 2,
    byStatus: { new: 1, back: 0, growing: 1, steady: 1, easing: 0, quiet: 1 },
    withCameras: 1,
    matched: 3,
    returned: 3,
  });
  assert.deepEqual(answer.json.countries, [
    { name: 'Australia', count: 2 },
    { name: 'Ghana', count: 1 },
  ]);
  assert.equal(answer.json.dataTime, DATA_END);
  const [first] = answer.json.areas;
  assert.equal(first.points, undefined, 'the list carries no drawing points');
  assert.equal(first.cellKeys, undefined);
  assert.equal(first.history.powerMw.length, 14);
  assert.ok(
    answer.json.limitations.some((line) =>
      /not confirmed wildfires/.test(line),
    ),
  );
  assert.ok(
    answer.json.limitations.some((line) => /does not predict/.test(line)),
  );
});

test('volcanoes, flares and heat at sea are apart, and can be asked for', async () => {
  const { call } = setup();
  const all = await call('/?permanent=1&quiet=1');
  const kinds = Object.fromEntries(
    all.json.areas.map((area) => [area.place.country ?? 'sea', area.kind]),
  );
  assert.equal(kinds.Nigeria, 'permanent');
  assert.equal(kinds.sea, 'permanent');
  assert.equal(kinds.Ghana, 'fire');
  assert.ok(all.json.areas.some((area) => area.status === 'quiet'));
});

test('filters look at every fire in the world, not the first page', async () => {
  const { call } = setup();
  assert.deepEqual(countries(await call('/?limit=1')), ['Ghana']);
  assert.equal((await call('/?limit=1')).json.counts.matched, 3);
  assert.deepEqual(countries(await call('/?limit=1&country=Australia')), [
    'Australia',
  ]);
  assert.equal(
    (await call('/?q=new%20south')).json.areas[0].place.state,
    'New South Wales',
  );
  assert.equal((await call('/?q=ghana')).json.counts.matched, 1);
  assert.equal((await call('/?minPower=100')).json.counts.matched, 2);
  assert.deepEqual(
    (await call('/?status=new,growing')).json.areas.map((area) => area.status),
    ['growing', 'new'],
  );
  assert.deepEqual(countries(await call('/?cameras=1')), ['Australia']);
  // "Newest" and "most power gained" are worldwide orders too.
  assert.equal(
    (await call('/?sort=newest&limit=1')).json.areas[0].status,
    'new',
  );
  assert.equal(
    (await call('/?sort=change&limit=1')).json.areas[0].status,
    'growing',
  );
});

test('near a place: within the distance, nearest first, quiet ones on request', async () => {
  const { call } = setup();
  const near = await call('/?lat=-17.96&lon=122.24&r=100');
  assert.equal(near.json.counts.matched, 1);
  assert.ok(
    near.json.areas[0].distanceKm > 30 && near.json.areas[0].distanceKm < 50,
  );
  assert.equal(
    (await call('/?lat=40.3&lon=-120.9&r=50')).json.counts.matched,
    0,
  );
  assert.equal(
    (await call('/?lat=40.3&lon=-120.9&r=50&quiet=1')).json.counts.matched,
    1,
  );
});

test('the CSV holds every match, whatever the page limit', async () => {
  const { call } = setup();
  const csv = await call('/?limit=1&format=csv&permanent=1&quiet=1');
  assert.equal(csv.status, 200);
  assert.match(csv.headers['Content-Type'], /text\/csv/);
  assert.match(
    csv.headers['Content-Disposition'],
    /fire-areas-2026-12-20T1700Z\.csv/,
  );
  const lines = csv.body.trimEnd().split('\r\n');
  assert.equal(lines.length, 1 + 6);
  assert.match(
    lines[0],
    /^\ufeffrank,area_id,place,country,kind,status,change_pct/,
  );
});

test('followed fires are found anywhere, by name or by where they were', async () => {
  const { call } = setup();
  const list = (await call('/?quiet=1&limit=1000')).json.areas;
  const quiet = list.find((area) => area.status === 'quiet');
  const ghana = list.find((area) => area.place.country === 'Ghana');
  const watch = [
    `${quiet.id}~40.3~-120.9`,
    `renamed~${ghana.centroid.lat + 0.02}~${ghana.centroid.lon}`,
    'gone~10~10',
  ].join(',');
  const { json } = await call(`/?watch=${encodeURIComponent(watch)}`);
  assert.deepEqual(json.followed, [
    { id: quiet.id, areaId: quiet.id },
    { id: 'renamed', areaId: ghana.id },
    { id: 'gone', areaId: null },
  ]);
  assert.equal(json.counts.matched, 2, 'the quiet one stays listed');
  const narrowed = await call(
    `/?watch=${encodeURIComponent(watch)}&minPower=100`,
  );
  assert.deepEqual(
    countries(narrowed),
    ['Ghana'],
    'the page’s filters still apply',
  );
  assert.equal(narrowed.json.followed.length, 3);
});

test('one area comes with its detections for drawing', async () => {
  const { call } = setup();
  const { id } = (await call('/')).json.areas[1];
  const detail = await call(`/area?id=${encodeURIComponent(id)}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.area.id, id);
  // Two satellites, four passes, ten detections each: the last two and a bit
  // days. Older ones only add to the history.
  assert.equal(detail.json.area.points.length, 80);
  assert.equal((await call('/area?id=nope')).status, 404);
});

test('areas are rebuilt only when detections change, and keep their names', async () => {
  const { state, call, refresh } = setup();
  const first = await call('/');
  const placesAfter = state.places;
  state.now += 10 * 60_000;
  await refresh();
  assert.equal((await call('/')).json.generatedAt, first.json.generatedAt);
  assert.equal(state.places, placesAfter);

  // The next delivery: this evening's data, with the NSW fire seen again.
  const to = TODAY + DAY + 4 * HOUR;
  state.now = to + 3 * HOUR;
  state.entry = {
    ...state.entry,
    at: 2,
    fires: detections({
      to,
      extra: pass(NSW, passTime(TODAY + DAY, NSW.lon, 'night'), 200),
    }),
  };
  await refresh();
  const second = await call('/');
  assert.equal(second.json.dataTime, to);
  const nsw = (answer) =>
    answer.json.areas.find((area) => area.place.state === 'New South Wales');
  assert.equal(nsw(second).id, nsw(first).id);
  assert.ok(nsw(second).lastSeen > nsw(first).lastSeen);
});

test('names survive a restart', async (t) => {
  const cacheDir = await mkdtemp(path.join(os.tmpdir(), 'fire-watch-'));
  t.after(() => rm(cacheDir, { recursive: true, force: true }));
  const before = (await setup({ cacheDir }).call('/')).json.areas.map(
    (area) => area.id,
  );
  const after = (await setup({ cacheDir }).call('/')).json.areas.map(
    (area) => area.id,
  );
  assert.deepEqual(after, before);
});

test('a failing feed keeps the last fires, marked as stale', async () => {
  const { state, call, refresh } = setup();
  await call('/');
  state.entry = { ...state.entry, stale: true };
  await refresh();
  const stale = await call('/');
  assert.equal(stale.status, 200);
  assert.equal(stale.json.source.stale, true);
  assert.equal(stale.json.counts.burning, 3);
  const { warn } = console;
  console.warn = () => {};
  try {
    state.entry = new Error('unreachable');
    await refresh();
  } finally {
    console.warn = warn;
  }
  assert.equal((await call('/')).status, 200);
});

test('many people asking at once cause one build', async () => {
  const { state, call } = setup();
  const answers = await Promise.all(
    Array.from({ length: 40 }, () => call('/')),
  );
  assert.ok(answers.every((answer) => answer.status === 200));
  assert.equal(state.reads, 1);
});

test('unknown camera lists are "not known", never "none"', async () => {
  const { call } = setup({
    cameras: { version: null, keepFresh() {}, count: () => null },
  });
  const { json } = await call('/');
  assert.equal(json.counts.withCameras, null);
  assert.equal(json.areas[0].cameras, null);
});

/** An archive in memory. */
function shelf() {
  const tables = new Map();
  return {
    tables,
    days: async () => [...tables.keys()].sort(),
    read: async (day) => tables.get(day) ?? null,
    async keep(day, makeTable) {
      if (tables.has(day)) return false;
      tables.set(day, makeTable());
      return true;
    },
  };
}

test('the first complete list of a day is kept, with every area in it', async () => {
  const archive = shelf();
  const { state, call, refresh, keepToday } = setup({ archive });
  assert.equal(await keepToday(), false, 'nothing is built yet');
  await refresh();
  assert.equal(await keepToday(), true);
  assert.equal(await keepToday(), false, 'once a day');

  const list = await call('/archive');
  assert.deepEqual(list.json.days, ['2026-12-20']);
  const { status, headers, body } = await call('/archive?day=2026-12-20');
  assert.equal(status, 200);
  assert.match(headers['Content-Type'], /^text\/csv/);
  assert.match(headers['Content-Disposition'], /"fire-areas-2026-12-20\.csv"/);
  // The same table as the full list of that moment, quiet and permanent too.
  const now = await call('/?format=csv&quiet=1&permanent=1');
  assert.equal(body, now.body);
  assert.match(body, /,permanent,/);
  assert.match(body, /,quiet,/);
  assert.equal((await call('/archive?day=2026-12-19')).status, 404);
  assert.equal((await call('/archive?day=')).status, 404);

  // The next day has its own.
  state.now += DAY;
  state.entry = {
    ...state.entry,
    at: 2,
    fires: detections({ to: DATA_END + DAY }),
  };
  await refresh();
  assert.equal(await keepToday(), true);
  assert.deepEqual([...archive.tables.keys()], ['2026-12-20', '2026-12-21']);
});

test('a list that would mislead later is not kept', async () => {
  const fires = detections();
  const good = { at: 1, mode: 'public', stale: false, sources: [], fires };
  const kept = async (options) => {
    const { refresh, keepToday } = setup({ archive: shelf(), ...options });
    await refresh();
    return keepToday();
  };
  assert.equal(
    await kept({ entry: { ...good, stale: true } }),
    false,
    'old detections',
  );
  const short = fires.filter(({ acqDate }) => acqDate >= '2026-12-18');
  assert.ok(short.length && short.length < fires.length);
  assert.equal(
    await kept({ entry: { ...good, fires: short } }),
    false,
    'half a week',
  );
});

/** One column of a CSV without quoted line breaks. */
const column = (csv, name) => {
  const [head, ...rows] = csv.replace('\ufeff', '').trim().split(/\r?\n/);
  // Only the place has commas in it; count from the end, after it.
  const fromEnd = head.split(',').length - head.split(',').indexOf(name);
  return rows.map((row) => row.split(',').at(-fromEnd));
};

test('the table of a day waits for weather and cameras, but not all day', async () => {
  const silent = {
    ...weatherGrid(),
    version: null,
    about: { status: 'unavailable' },
  };
  const blind = { ...CAMERAS, version: null, count: () => null };
  for (const [name, missing] of [
    ['weather_class', { weather: silent }],
    ['cameras_in_reach', { cameras: blind }],
  ]) {
    const archive = shelf();
    const { state, refresh, keepToday } = setup({ archive, ...missing });
    await refresh();
    assert.equal(await keepToday(), false, `${name} is missing`);
    state.now += 2 * HOUR;
    assert.equal(await keepToday(), false, `${name} is still missing`);
    state.now += HOUR;
    assert.equal(
      await keepToday(),
      true,
      'better a table with a gap than none',
    );
    const cells = column(archive.tables.get('2026-12-20'), name);
    assert.ok(cells.length > 4 && cells.every((cell) => cell === ''));
  }

  // The forecast comes late: the table is written then, and says which it was.
  const weather = {
    ...weatherGrid(),
    version: null,
    about: { status: 'unavailable' },
  };
  const archive = shelf();
  const { refresh, keepToday } = setup({ archive, weather });
  await refresh();
  assert.equal(await keepToday(), false);
  weather.version = 'one';
  weather.about = weatherGrid().about;
  assert.equal(await keepToday(), true);
  const table = archive.tables.get('2026-12-20');
  assert.ok(column(table, 'weather_class').every(Boolean));
  assert.ok(
    column(table, 'weather_run_utc').every(
      (run) => run === '2026-12-20T12:00:00.000Z',
    ),
  );
});

test('nobody catches the list with half its weather', async () => {
  // Far more fires than are worked out in one go.
  const many = Array.from({ length: 1500 }, (_, i) =>
    record(
      -20 + (i % 50) * 0.3,
      122 + Math.floor(i / 50) * 0.3,
      30,
      passTime(TODAY, 125, 'day'),
    ),
  );
  const fires = detections({ extra: many });
  const weather = { ...weatherGrid(), version: null };
  const archive = shelf();
  const entry = { at: 1, mode: 'public', stale: false, sources: [], fires };
  const { state, call, refresh, keepToday } = setup({
    archive,
    entry,
    weather,
  });
  await refresh();

  // The first forecast is in. A visitor's request starts to work it out; the
  // table of the day is due in the same moment.
  weather.version = 'one';
  await call('/?limit=1');
  assert.ok(weather.asked < 2 * 1500, 'still at work');
  assert.equal(await keepToday(), true);
  const kept = column(archive.tables.get('2026-12-20'), 'weather_class');
  assert.ok(kept.length > 1000, `${kept.length} areas`);
  assert.equal(kept.filter((cell) => !cell).length, 0, 'rows without weather');

  // A second forecast arrives while the first is worked out: never both.
  weather.at = () => ({ ...weatherOf(0, 0), danger: weather.version });
  weather.version = 'before';
  await call('/?limit=1');
  await new Promise((resolve) => setTimeout(resolve, 100));
  weather.version = 'two';
  await call('/?limit=1');
  for (const _ of [1, 2]) await new Promise((resolve) => setImmediate(resolve));
  weather.version = 'three';
  archive.tables.clear();
  let saving = true;
  const saved = keepToday().finally(() => (saving = false));
  while (saving) {
    const { body } = await call('/?format=csv&quiet=1&permanent=1');
    const seen = new Set(column(body, 'weather_class'));
    assert.equal(seen.size, 1, `one forecast at a time: ${[...seen]}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(await saved, true);
  const cells = column(archive.tables.get('2026-12-20'), 'weather_class');
  assert.deepEqual([...new Set(cells)], ['three']);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const { body: later } = await call('/?format=csv&quiet=1&permanent=1');
  assert.deepEqual([...new Set(column(later, 'weather_class'))], ['three']);

  // New detections: whoever downloads meanwhile gets the old list or the new.
  state.entry = { ...entry, at: 2 };
  let working = true;
  const rebuilt = refresh().finally(() => (working = false));
  let downloads = 0;
  while (working) {
    const { body } = await call('/?format=csv&quiet=1&permanent=1');
    assert.equal(
      column(body, 'weather_class').filter((cell) => !cell).length,
      0,
    );
    downloads += 1;
    await new Promise((resolve) => setImmediate(resolve));
  }
  await rebuilt;
  assert.ok(downloads > 1);
});

test('a hosted server writes the table once cameras and weather are in', async () => {
  const archive = shelf();
  const cameras = { ...CAMERAS, version: null, count: () => null };
  let arrive;
  cameras.keepFresh = () =>
    new Promise((resolve) => {
      arrive = () => {
        Object.assign(cameras, CAMERAS, { keepFresh: () => null });
        resolve();
      };
    });
  const { plugin } = setup({ archive, cameras });
  const httpServer = new EventEmitter();
  plugin.configurePreviewServer({ middlewares: { use() {} }, httpServer });
  httpServer.emit('listening');
  await new Promise((resolve) => setTimeout(resolve, 150));
  assert.equal(archive.tables.size, 0, 'the camera lists are still coming');
  arrive();
  await new Promise((resolve) => setTimeout(resolve, 150));
  httpServer.emit('close');
  assert.ok(
    column(archive.tables.get('2026-12-20'), 'cameras_in_reach').includes('3'),
  );
});

test('unknown routes, writes and missing detections are refused cleanly', async () => {
  const { call } = setup({ entry: null });
  assert.equal((await call('/')).status, 502);
  assert.equal((await call('/', 'POST')).status, 405);
  assert.equal((await call('/elsewhere')).status, 404);
});

test('every fire comes with the weather over it, ready to sort by', async () => {
  const weather = weatherGrid();
  const { call } = setup({ weather });
  const { json } = await call('/?sort=weather');
  assert.deepEqual(json.weather, weather.about);
  assert.deepEqual(countries({ json }), ['Australia', 'Australia', 'Ghana']);
  const [first, second, third] = json.areas;
  // Extreme before very high, whatever the fires' power.
  assert.ok(first.centroid.lat < -30);
  assert.deepEqual(first.weather, {
    danger: 'extreme',
    direction: 'rising',
    changePct: 40,
    pastPeakFfwi: 40,
    nextPeakFfwi: 56,
  });
  assert.equal(second.weather.danger, 'very_high');
  assert.equal(third.weather.danger, 'low');

  const { body } = await call('/?format=csv&sort=weather');
  const [head, line] = body.replace('\ufeff', '').split('\r\n');
  const row = Object.fromEntries(
    head
      .split(',')
      .map((name, i) => [name, line.split(',').at(i - head.split(',').length)]),
  );
  assert.equal(row.weather_class, 'extreme');
  assert.equal(row.weather_index, '56');
  assert.equal(row.weather_index_prev, '40');
  assert.equal(row.weather_change_pct, '40');
  assert.equal(row.weather_run_utc, '2026-12-20T12:00:00.000Z');
});

test('the weather is worked out once per picture, and again for a new one', async () => {
  const weather = weatherGrid();
  const { call } = setup({ weather });
  await call('/');
  const once = weather.asked;
  assert.ok(once > 0);
  await call('/');
  await new Promise(setImmediate);
  assert.equal(weather.asked, once);

  weather.version = 'two';
  await call('/');
  await new Promise(setImmediate);
  assert.equal(weather.asked, 2 * once);

  // Gone when NOAA has been silent for too long, rather than out of date.
  weather.version = null;
  await call('/');
  await new Promise(setImmediate);
  const { json } = await call('/?sort=weather');
  assert.deepEqual(
    json.areas.map((area) => area.weather),
    [null, null, null],
  );
});
