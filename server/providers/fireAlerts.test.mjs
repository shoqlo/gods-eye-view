import assert from 'node:assert/strict';
import test from 'node:test';
import {
  fireAlertsProxy,
  firstPoint,
  mapRfsIncidents,
  parseRfsDescription,
  parseRfsTime,
} from './fireAlerts.js';

// The shape of the live NSW RFS feed, trimmed (checked 2026-12-06).
const RFS = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'GeometryCollection',
        geometries: [
          { type: 'Point', coordinates: [152.94655073, -29.541805456] },
          { type: 'GeometryCollection', geometries: [{ type: 'Polygon', coordinates: [[[152.96, -29.37], [152.97, -29.37], [152.97, -29.38], [152.96, -29.37]]] }] },
        ],
      },
      properties: {
        title: 'AYRES RD, CLIFDEN',
        category: 'Advice',
        guid: 'https://incidents.rfs.nsw.gov.au/api/v1/incidents/688649',
        pubDate: '5/12/2026 10:11:00 PM',
        description:
          'ALERT LEVEL: Advice <br />LOCATION: AYRES RD, CLIFDEN 2460 <br />COUNCIL AREA: Clarence Valley <br />STATUS: Being controlled <br />TYPE: Bush Fire <br />FIRE: Yes <br />SIZE: 139 ha <br />RESPONSIBLE AGENCY: Rural Fire Service <br />UPDATED: 6 Dec 2026 09:11',
      },
    },
    { type: 'Feature', geometry: null, properties: { title: 'No position' } },
  ],
};

test('the RFS description lines become fields', () => {
  const fields = parseRfsDescription(RFS.features[0].properties.description);
  assert.equal(fields.STATUS, 'Being controlled');
  assert.equal(fields.SIZE, '139 ha');
  assert.equal(fields['COUNCIL AREA'], 'Clarence Valley');
});

test('the first point is found inside nested geometry collections', () => {
  assert.deepEqual(firstPoint(RFS.features[0].geometry), { lat: -29.541805456, lon: 152.94655073 });
  assert.equal(firstPoint(null), null);
});

test('RFS incidents map to the common shape; incidents without a position are dropped', () => {
  assert.deepEqual(mapRfsIncidents(RFS), [
    {
      id: 'nsw-rfs:688649',
      agency: 'NSW Rural Fire Service',
      region: 'New South Wales, Australia',
      title: 'AYRES RD, CLIFDEN',
      alertLevel: 'Advice',
      status: 'Being controlled',
      type: 'Bush Fire',
      sizeHa: 139,
      updated: '2026-12-05T22:11:00.000Z',
      lat: -29.541805456,
      lon: 152.94655073,
      link: 'https://www.rfs.nsw.gov.au/fire-information/fires-near-me',
    },
  ]);
});

test('the feed’s UTC time is read as UTC, whatever the hour', () => {
  assert.equal(parseRfsTime('24/12/2026 5:59:00 AM'), '2026-12-24T05:59:00.000Z');
  assert.equal(parseRfsTime('5/12/2026 12:01:00 AM'), '2026-12-05T00:01:00.000Z');
  assert.equal(parseRfsTime('5/12/2026 12:01:00 PM'), '2026-12-05T12:01:00.000Z');
  assert.equal(parseRfsTime('yesterday'), null);
  assert.equal(parseRfsTime(undefined), null);
});

test('incidents that are not fires in the landscape are left out', () => {
  const incident = (type, fire = 'Yes') => ({
    ...RFS.features[0],
    properties: {
      ...RFS.features[0].properties,
      description: `STATUS: Under control <br />TYPE: ${type} <br />FIRE: ${fire} <br />SIZE: 1,390 ha`,
    },
  });
  const types = (features) => mapRfsIncidents({ features }).map((entry) => entry.type);
  assert.deepEqual(
    types([
      incident('Bush Fire'),
      incident('Grass Fire'),
      incident('Hazard Reduction'),
      incident('Flood/Storm/Tree Down', 'No'),
      incident('MVA/Transport', 'No'),
      incident('Structure Fire'),
      incident('Car Fire'),
    ]),
    ['Bush Fire', 'Grass Fire', 'Hazard Reduction'],
  );
  assert.equal(mapRfsIncidents({ features: [incident('Bush Fire')] })[0].sizeHa, 1390);
});

async function call(plugin, url = '/') {
  let handler;
  plugin.configureServer({ middlewares: { use: (_p, fn) => (handler = fn) } });
  const res = {
    status: 0,
    body: '',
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

test('the route serves every feed, caches, and reports a failing feed', async () => {
  let calls = 0;
  let fail = false;
  let now = 1_000_000;
  const plugin = fireAlertsProxy({
    now: () => now,
    fetchImpl: async () => {
      calls += 1;
      if (fail) throw new Error('down');
      return new Response(JSON.stringify(RFS));
    },
  });
  const first = await call(plugin);
  assert.equal(first.status, 200);
  assert.equal(first.json.incidents.length, 1);
  assert.deepEqual(first.json.sources.map((s) => [s.id, s.ok, s.count]), [['nsw-rfs', true, 1]]);
  await call(plugin);
  assert.equal(calls, 1, 'served from cache within five minutes');
  now += 10 * 60_000;
  fail = true;
  const stale = await call(plugin);
  assert.equal(stale.json.incidents.length, 1, 'last good incidents kept while the feed is down');
  assert.equal(stale.json.sources[0].ok, false);
  assert.equal((await call(plugin, '/x')).status, 404);
});
