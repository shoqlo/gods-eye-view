import assert from 'node:assert/strict';
import test from 'node:test';
import { fireWatchProxy, parseFireWatchQuery } from './fireWatch.js';
import { placeAt } from './firePlaces.js';

const NOW = Date.parse('2026-12-06T06:00:00Z');
const H = 3_600_000;
const detection = (lat, lon, frp, hoursAgo) => {
  const at = new Date(NOW - hoursAgo * H);
  return {
    lat,
    lon,
    frp,
    acqDate: at.toISOString().slice(0, 10),
    acqTime: String(at.getUTCHours() * 100 + at.getUTCMinutes()),
  };
};

const FIRES = [
  // Kimberley, Western Australia: growing.
  detection(-17.9, 122.2, 40, 30),
  detection(-17.9, 122.26, 90, 5),
  detection(-17.92, 122.24, 60, 4),
  // New South Wales: new today.
  detection(-33.2, 150.4, 30, 3),
  detection(-33.21, 150.41, 25, 2),
  detection(-33.2, 150.42, 20, 2),
];

function setup(entry = { at: 1, mode: 'public', stale: false, sources: [], fires: FIRES }) {
  const state = { entry, reads: 0, places: 0 };
  const plugin = fireWatchProxy({
    readDetections: async () => {
      state.reads += 1;
      return state.entry;
    },
    now: () => NOW,
    lookupPlace: (lat, lon) => {
      state.places += 1;
      return placeAt(lat, lon);
    },
  });
  let handler;
  plugin.configureServer({ middlewares: { use: (_path, fn) => (handler = fn) } });
  const call = async (url = '/', method = 'GET') => {
    const res = {
      headersSent: false,
      status: 0,
      body: '',
      writeHead(status) {
        this.status = status;
      },
      end(body) {
        this.body = body;
      },
    };
    await handler({ url, method, headers: {}, socket: { remoteAddress: '127.0.0.1' } }, res);
    return { status: res.status, json: res.body ? JSON.parse(res.body) : null };
  };
  return { state, call };
}

test('the query is parsed and clamped', () => {
  assert.deepEqual(
    parseFireWatchQuery(
      '?limit=5000&lat=-17.9&lon=122.2&r=99999&status=new,bogus&country=Australia&minFrp=50&q=Wales',
    ),
    {
      limit: 1000,
      near: { lat: -17.9, lon: 122.2, radiusKm: 2000 },
      statuses: ['new'],
      country: 'Australia',
      minFrp: 50,
      query: 'wales',
    },
  );
  assert.deepEqual(parseFireWatchQuery('?lat=200&lon=1&limit=abc&minFrp=-3'), {
    limit: 300,
    near: null,
    statuses: [],
    country: '',
    minFrp: 0,
    query: '',
  });
});


test('lists areas worldwide, most active first, labelled with their place', async () => {
  const { call } = setup();
  const { status, json } = await call('/');
  assert.equal(status, 200);
  assert.equal(json.source.mode, 'public');
  assert.equal(json.counts.areas, 2);
  assert.deepEqual(
    json.areas.map((area) => [area.place.label, area.status]),
    [
      ['Western Australia, Australia', 'growing'],
      ['New South Wales, Australia', 'new'],
    ],
  );
  assert.equal(json.areas[0].points, undefined, 'the list carries no drawing points');
  assert.ok(json.limitations.some((line) => /not confirmed wildfires/.test(line)));
});

test('a place filter keeps nearby areas and says how far each is', async () => {
  const { call } = setup();
  const { json } = await call('/?lat=-17.96&lon=122.24&r=100');
  assert.equal(json.counts.matched, 1);
  assert.ok(json.areas[0].distanceKm < 10);
  const country = await call('/?country=Australia&q=new%20south');
  assert.deepEqual(
    country.json.areas.map((area) => area.place.label),
    ['New South Wales, Australia'],
  );
  assert.equal((await call('/?minFrp=100')).json.counts.matched, 1);
  const statusOnly = await call('/?status=new');
  assert.deepEqual(statusOnly.json.areas.map((area) => area.status), ['new']);
});

test('areas are rebuilt only when the detections change, and places are looked up once', async () => {
  const { state, call } = setup();
  const first = await call('/');
  await call('/?limit=1');
  await call('/');
  const placesAfter = state.places;
  assert.equal((await call('/')).json.generatedAt, first.json.generatedAt);
  assert.equal(state.places, placesAfter);
  state.entry = { ...state.entry, at: 2, fires: FIRES.slice(0, 3) };
  const rebuilt = await call('/');
  assert.equal(rebuilt.json.counts.areas, 1);
});

test('one area comes with its detections for drawing', async () => {
  const { call } = setup();
  const list = await call('/');
  const id = list.json.areas[0].id;
  const detail = await call(`/area?id=${encodeURIComponent(id)}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.json.area.id, id);
  assert.equal(detail.json.area.points.length, 3);
  assert.equal((await call('/area?id=nope')).status, 404);
});

test('unknown routes, writes and missing detections are refused cleanly', async () => {
  const { call } = setup(null);
  assert.equal((await call('/')).status, 502);
  assert.equal((await call('/', 'POST')).status, 405);
  assert.equal((await call('/elsewhere')).status, 404);
});
