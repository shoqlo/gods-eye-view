import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LOOKOUT_REACH_KM,
  ROADSIDE_REACH_KM,
  bearingDeg,
  createFireCameras,
  fireCamerasProxy,
  indexCameras,
  isFacing,
  mapLookouts,
  mapRoadside,
} from './fireCameras.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const FIRE = { lat: 39.0, lon: -121.0 };

/** The shape of ALERTCalifornia's list, trimmed (checked 2026-12-24). */
const lookout = (id, lat, lon, extra = {}) => ({
  type: 'Feature',
  geometry: { type: 'Point', coordinates: [lon, lat, 900] },
  properties: {
    id,
    name: `Lookout ${id}`,
    stream_ids: [id],
    last_frame_ts: (NOW - 2 * 60_000) / 1000,
    az_current: 0,
    fov: 60,
    ...extra,
  },
});
const LOOKOUTS = {
  features: [
    lookout('south-facing-north', 38.7, -121.0, { az_current: 0 }),
    lookout('north-facing-north', 39.1, -121.0, { az_current: 0 }),
    lookout('silent', 39.0, -121.05, {
      last_frame_ts: (NOW - 3 * 3_600_000) / 1000,
    }),
    lookout('far', 41.0, -121.0),
    { geometry: null, properties: { id: 'nowhere' } },
  ],
};
const CATALOG = [
  { id: 'road-1', name: 'I-80 at Colfax', lat: 39.1, lon: -120.95, credit: 'Caltrans' },
  { id: 'road-40km', name: 'Too far for a road camera', lat: 39.36, lon: -121.0 },
  { id: 'broken', lat: null, lon: 1 },
];

function cameras({ fetchImpl, readCatalog, now = () => NOW } = {}) {
  return createFireCameras({
    now,
    fetchImpl: fetchImpl ?? (async () => new Response(JSON.stringify(LOOKOUTS))),
    readCatalog: readCatalog ?? (async () => CATALOG),
  });
}

async function call(service, url) {
  let handler;
  fireCamerasProxy({ cameras: service }).configureServer({
    middlewares: { use: (_path, fn) => (handler = fn) },
  });
  const res = {
    writeHead(status) {
      this.status = status;
    },
    end(body) {
      this.body = body;
    },
  };
  await handler({ method: 'GET', url }, res);
  return { status: res.status, json: JSON.parse(res.body) };
}

test('bearing and "pointing at the fire"', () => {
  assert.ok(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 1, lon: 0 })) < 0.01);
  assert.ok(Math.abs(bearingDeg({ lat: 0, lon: 0 }, { lat: 0, lon: 1 }) - 90) < 0.01);
  const camera = { lat: 0, lon: 0, headingDeg: 350, fovDeg: 40 };
  assert.equal(isFacing(camera, { lat: 1, lon: 0 }), true, 'across north');
  assert.equal(isFacing(camera, { lat: -1, lon: 0 }), false);
  assert.equal(isFacing({ lat: 0, lon: 0, headingDeg: null }, FIRE), null);
});

test('lookouts that stopped sending pictures are left out', () => {
  const list = mapLookouts(LOOKOUTS, NOW);
  assert.deepEqual(
    list.map((camera) => camera.id),
    ['alertca-south-facing-north', 'alertca-north-facing-north', 'alertca-far'],
  );
  assert.equal(
    list[0].frame,
    'https://cameras.alertcalifornia.org/public-camera-data/south-facing-north/latest-frame.jpg',
  );
  assert.deepEqual(mapLookouts(null, NOW), []);
});

test('a road camera’s direction is only used when it is known for sure', () => {
  const [guess, sure] = mapRoadside([
    { id: 'a', lat: 1, lon: 1, headingDeg: 90, fovDeg: 60, headingConfidence: 'low' },
    { id: 'b', lat: 1, lon: 1, headingDeg: 90, fovDeg: 60, headingConfidence: 'high' },
  ]);
  assert.equal(guess.headingDeg, null);
  assert.equal(sure.headingDeg, 90);
  assert.equal(sure.frame, '/api/cctv/frame/b');
});

test('a camera with moving video only is left to the 3D map', () => {
  const at = { lat: 1, lon: 1 };
  assert.deepEqual(
    mapRoadside([
      { id: 'video', ...at, feedType: 'hls', snapshotUrl: '' },
      { id: 'both', ...at, feedType: 'hls', snapshotUrl: 'https://example.org/a.jpg' },
      { id: 'picture', ...at, feedType: 'image' },
    ]).map((camera) => camera.id),
    ['both', 'picture'],
  );
});

test('cameras in reach: facing the fire first, then nearest', async () => {
  const { status, json } = await call(cameras(), `/?lat=${FIRE.lat}&lon=${FIRE.lon}`);
  assert.equal(status, 200);
  assert.deepEqual(
    json.cameras.map((camera) => [camera.id, camera.facing]),
    [
      ['alertca-south-facing-north', true],
      ['alertca-north-facing-north', false],
      ['road-1', null],
    ],
  );
  assert.equal(json.total, 3);
  for (const camera of json.cameras)
    assert.ok(
      camera.km <=
        (camera.kind === 'lookout' ? LOOKOUT_REACH_KM : ROADSIDE_REACH_KM),
    );
  assert.equal(json.cameras[0].reachKm, undefined);
  assert.equal((await call(cameras(), '/?lat=39&lon=-121&limit=1')).json.cameras.length, 1);
});

test('a mountain top that faces the fire comes before a nearer road camera', () => {
  // All of them stand south of the point, and most look north.
  const camera = (id, kind, km, headingDeg) => ({
    id,
    kind,
    lat: 40 - km / 111,
    lon: -120,
    headingDeg,
    fovDeg: 60,
    reachKm: 60,
  });
  const index = indexCameras([
    camera('road, away', 'roadside', 1, 180),
    camera('road', 'roadside', 5, 0),
    camera('top, away', 'lookout', 8, 180),
    camera('top', 'lookout', 20, 0),
    camera('further top', 'lookout', 30, 0),
  ]);
  assert.deepEqual(
    index.near({ lat: 40, lon: -120 }).map((found) => found.camera.id),
    ['top', 'further top', 'road', 'road, away', 'top, away'],
  );
});

test('the search works across the antimeridian and near the poles', () => {
  const camera = { id: 'x', lat: 66, lon: 179.95, reachKm: 60 };
  const index = indexCameras([camera]);
  assert.equal(index.near({ lat: 66, lon: -179.95 }).length, 1);
  assert.equal(index.near({ lat: 66, lon: 178 }).length, 0);
});

test('one network failing keeps the other, and its own last list', async () => {
  let now = NOW;
  let down = false;
  const service = cameras({
    now: () => now,
    fetchImpl: async () => {
      if (down) throw new Error('down');
      return new Response(JSON.stringify(LOOKOUTS));
    },
  });
  await service.refresh();
  assert.deepEqual(service.networks(), {
    lookouts: { ok: true, count: 3 },
    roadside: { ok: true, count: 2 },
  });
  down = true;
  now += 60_000;
  await service.refresh();
  assert.deepEqual(service.networks().lookouts, { ok: false, count: 3 });
  assert.equal(service.count(FIRE), 3);
});

test('bad requests and a total failure are said plainly', async () => {
  assert.equal((await call(cameras(), '/')).status, 400);
  assert.equal((await call(cameras(), '/?lat=95&lon=0')).status, 400);
  assert.equal((await call(cameras(), '/other')).status, 404);
  const dead = cameras({
    fetchImpl: async () => new Response('no', { status: 503 }),
    readCatalog: async () => [],
  });
  const answer = await call(dead, '/?lat=1&lon=1');
  assert.equal(answer.status, 502);
  assert.equal(answer.json.error, 'camera_lists_unavailable');
  // "Not known" is not "none", and nobody waits for the dead lists again.
  assert.equal(dead.version, null);
  assert.equal(dead.count(FIRE), null);
  assert.equal(dead.keepFresh(), null);
});
