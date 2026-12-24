import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_BANDS,
  areaEmptyHint,
  clearRefinements,
  csvFileName,
  decodeCriteria,
  defaultCriteria,
  describeFireWeather,
  describeView,
  emptyHint,
  encodeCriteria,
  findFires,
  fireAltitudeM,
  globeLink,
  parseCoordinates,
  parseWatchlist,
  refinementCount,
  rowsView,
  stateCode,
  stateOptions,
  CSV_COLUMNS,
  WORLD_VIEW,
  toCsv,
  toggleWatch,
  withGoal,
} from './finder.js';
import { RISK_BANDS } from './risk.js';

const NOW = Date.parse('2026-08-14T18:00:00Z');
const DAY = 86_400_000;
const REDDING = { lat: 40.5865, lon: -122.3917, label: 'Redding, California' };

/** Zones in the engine's ranked order, highest score first. */
const zones = [
  {
    id: 'park',
    name: 'Park Fire',
    state: 'US-CA',
    county: 'Butte',
    score: 81,
    band: 'critical',
    acres: 120000,
    containedPct: 12,
    discoveredAt: NOW - 1 * DAY,
    centroid: { lat: 39.95, lon: -121.8 },
    bounds: { west: -122.1, east: -121.5, south: 39.7, north: 40.2 },
    components: { hazard: 70, exposure: 55, wind: 60, recency: 100 },
    exposureDetail: { withinRadius: 2, downwind: 1, nearestKm: 9.4 },
    wind: { speedMs: 7.2 },
    confidence: 'high',
    reasons: ['extreme behaviour', 'wind aimed at 1 asset'],
    ageHours: 2,
    riskVersion: '1.0.0',
  },
  {
    id: 'smith',
    name: 'Smith River Complex',
    state: 'US-CA',
    county: 'Del Norte',
    score: 52,
    band: 'elevated',
    acres: 8000,
    containedPct: null,
    discoveredAt: NOW - 20 * DAY,
    centroid: { lat: 41.85, lon: -123.9 },
    components: { hazard: 40, exposure: 0, wind: 45, recency: 85 },
    exposureDetail: { withinRadius: 0, downwind: 0, nearestKm: null },
    confidence: 'medium',
    reasons: ['little containment'],
  },
  {
    id: 'sisi',
    name: 'Sisi',
    state: 'US-OR',
    county: 'Lane',
    score: 27,
    band: 'low',
    acres: null,
    containedPct: 95,
    discoveredAt: NOW - 2 * DAY,
    centroid: { lat: 43.9, lon: -122.6 },
    components: { hazard: 10, exposure: 20, wind: 30, recency: 55 },
    exposureDetail: { withinRadius: 1, downwind: 0, nearestKm: 22 },
    confidence: 'low',
    reasons: ['no acute signal in the current record'],
  },
  {
    id: 'nowhere',
    name: '=HYPERLINK("http://example.test","click")',
    state: null,
    score: 12,
    band: 'low',
    acres: 3,
    containedPct: 0,
    discoveredAt: null,
    centroid: null,
    components: { hazard: 5, exposure: 0, wind: 45, recency: 15 },
    exposureDetail: null,
    reasons: [],
  },
];

/** The US incident list, ranked by risk (the worldwide list is the default). */
const incidentCriteria = () => withGoal(defaultCriteria(), 'attention');

const ids = (result) => result.rows.map((row) => row.zone.id);
const context = { now: NOW, bands: RISK_BANDS };

test('the default view is every fire in the engine order', () => {
  const result = findFires(zones, incidentCriteria(), context);
  assert.deepEqual(ids(result), ['park', 'smith', 'sisi', 'nowhere']);
  assert.equal(result.needsPlace, false);
});

test('the finder uses the same band floors as the engine', () => {
  assert.deepEqual(
    DEFAULT_BANDS.map((band) => [band.id, band.min]),
    RISK_BANDS.map((band) => [band.id, band.min]),
  );
});

test('"near a place" waits for a place, then keeps fires within the radius, nearest first', () => {
  const waiting = findFires(zones, withGoal(incidentCriteria(), 'near'), context);
  assert.equal(waiting.needsPlace, true);
  assert.deepEqual(waiting.rows, []);

  const near = { ...withGoal(incidentCriteria(), 'near'), place: REDDING, radiusKm: 250 };
  const result = findFires(zones, near, context);
  assert.deepEqual(ids(result), ['park', 'smith']);
  assert.ok(result.rows[0].distanceKm < result.rows[1].distanceKm);
  assert.ok(Math.abs(result.rows[0].distanceKm - 86.8) < 0.5, `${result.rows[0].distanceKm}`);

  const tight = findFires(zones, { ...near, radiusKm: 25 }, context);
  assert.deepEqual(ids(tight), []);
});

test('"near infrastructure" keeps fires with assets close or downwind, most exposed first', () => {
  const result = findFires(zones, withGoal(incidentCriteria(), 'assets'), context);
  assert.deepEqual(ids(result), ['park', 'sisi']);
});

test('"new fires" keeps fires discovered in the last three days, newest first', () => {
  const result = findFires(zones, withGoal(incidentCriteria(), 'new'), context);
  assert.deepEqual(ids(result), ['park', 'sisi']);
});

test('"my watchlist" keeps only watched fires', () => {
  const result = findFires(zones, withGoal(incidentCriteria(), 'watched'), {
    ...context,
    watched: new Set(['sisi', 'gone']),
  });
  assert.deepEqual(ids(result), ['sisi']);
});

test('refinements narrow the list and treat missing data as documented', () => {
  const base = incidentCriteria();
  assert.deepEqual(ids(findFires(zones, { ...base, state: 'CA' }, context)), ['park', 'smith']);
  assert.deepEqual(ids(findFires(zones, { ...base, minBand: 'elevated' }, context)), ['park', 'smith']);
  // A size floor hides fires with no reported size.
  assert.deepEqual(ids(findFires(zones, { ...base, minAcres: 1 }, context)), ['park', 'smith', 'nowhere']);
  // Hiding contained fires keeps fires whose containment is not reported.
  assert.deepEqual(
    ids(findFires(zones, { ...base, hideContainedPct: 90 }, context)),
    ['park', 'smith', 'nowhere'],
  );
  // Search covers name, county, state code and state name, ignoring case and accents.
  assert.deepEqual(ids(findFires(zones, { ...base, query: 'del norte' }, context)), ['smith']);
  assert.deepEqual(ids(findFires(zones, { ...base, query: 'OREGON' }, context)), ['sisi']);
  assert.deepEqual(ids(findFires(zones, { ...base, query: 'Párk' }, context)), ['park']);
});

test('sorting by size or newest puts unknown values last', () => {
  const bySize = findFires(zones, { ...incidentCriteria(), sort: 'size' }, context);
  assert.deepEqual(ids(bySize), ['park', 'smith', 'nowhere', 'sisi']);
  const byNewest = findFires(zones, { ...incidentCriteria(), sort: 'newest' }, context);
  assert.deepEqual(ids(byNewest), ['park', 'sisi', 'smith', 'nowhere']);
});

test('switching goal keeps the refinements and the place, clearing keeps the goal', () => {
  const refined = { ...incidentCriteria(), state: 'CA', query: 'x', place: REDDING };
  const switched = withGoal(refined, 'new');
  assert.equal(switched.goal, 'new');
  assert.equal(switched.sort, 'newest');
  assert.equal(switched.state, 'CA');
  assert.equal(switched.place, REDDING);
  assert.equal(refinementCount(switched), 2);
  const cleared = clearRefinements(switched);
  assert.equal(cleared.goal, 'new');
  assert.equal(cleared.place, REDDING);
  assert.equal(refinementCount(cleared), 0);
});

test('the summary sentence says what is on screen and why', () => {
  const near = { ...withGoal(incidentCriteria(), 'near'), place: REDDING, minBand: 'high' };
  assert.equal(
    describeView(near, { shown: 1, total: 4, bands: RISK_BANDS }),
    '1 of 4 active US incidents · within 100 km of Redding, California · High or above',
  );
  assert.equal(
    describeView(incidentCriteria(), { shown: 4, total: 4, bands: RISK_BANDS }),
    '4 active US incidents · highest risk first',
  );
  assert.equal(
    describeView({ ...incidentCriteria(), state: 'OR', minAcres: 1000 }, { shown: 0, total: 4 }),
    '0 of 4 active US incidents · Oregon · at least 1,000 acres',
  );
});

test('an old record stays out of the way, except on the watchlist', () => {
  const old = { ...zones[0], id: 'old', active: false };
  const listed = (criteria, watched = new Set()) =>
    findFires([...zones, old], criteria, { now: NOW, watched })
      .rows.map(({ zone }) => zone.id)
      .includes('old');
  assert.equal(listed(incidentCriteria()), false);
  assert.equal(listed({ ...incidentCriteria(), old: true }), true);
  assert.equal(
    listed(withGoal(incidentCriteria(), 'watched'), new Set(['old'])),
    true,
  );
  const asked = decodeCriteria(
    encodeCriteria({ ...incidentCriteria(), old: true }),
  );
  assert.equal(asked.old, true);
  assert.equal(refinementCount(asked), 1);
  assert.equal(decodeCriteria('').old, false);
});

test('camera lists that are still loading are not "no cameras"', () => {
  const criteria = withGoal(defaultCriteria(), 'cameras');
  assert.match(
    areaEmptyHint(criteria, { total: 5, camerasKnown: false }),
    /still loading/,
  );
  assert.match(areaEmptyHint(criteria, { total: 5 }), /No burning area has/);
});

test('empty results explain themselves for each goal', () => {
  assert.match(emptyHint(withGoal(incidentCriteria(), 'near'), { total: 4 }), /Type a town/);
  assert.match(
    emptyHint({ ...withGoal(incidentCriteria(), 'near'), place: REDDING, radiusKm: 50 }, { total: 4 }),
    /No reported fire within 50 km of Redding, California\. Try 100 km\./,
  );
  assert.match(emptyHint(withGoal(incidentCriteria(), 'watched'), { total: 4 }), /watchlist is empty/);
  assert.match(emptyHint(incidentCriteria(), { total: 0 }), /No US incident is active/);
});

test('a view survives the trip through a shared link', () => {
  const view = {
    ...withGoal(incidentCriteria(), 'near'),
    place: REDDING,
    radiusKm: 250,
    state: 'CA',
    minBand: 'elevated',
    minAcres: 1000,
    hideContainedPct: 50,
    query: 'river',
    sort: 'size',
  };
  const link = encodeCriteria(view);
  assert.match(link, /^\?goal=near&place=Redding/);
  const back = decodeCriteria(link, { bands: RISK_BANDS });
  assert.deepEqual(back, { ...view, place: { ...REDDING, lat: 40.5865, lon: -122.3917 } });
  assert.equal(encodeCriteria(defaultCriteria()), '');
});

test('a malformed link falls back to defaults field by field', () => {
  const back = decodeCriteria(
    '?goal=hack&lat=999&lon=1&r=-5&st=California&band=ultra&acres=abc&cont=500&sort=chaos&q=' +
      'x'.repeat(500),
  );
  assert.equal(back.goal, 'world');
  assert.equal(back.place, null);
  assert.equal(back.radiusKm, 1);
  assert.equal(back.state, '');
  assert.equal(back.minBand, '');
  assert.equal(back.minAcres, 0);
  assert.equal(back.hideContainedPct, 100);
  assert.equal(back.sort, 'activity');
  assert.equal(back.query.length, 80);
});

test('coordinates typed into the place box are recognised', () => {
  assert.deepEqual(parseCoordinates('40.5865, -122.3917'), { lat: 40.5865, lon: -122.3917 });
  assert.deepEqual(parseCoordinates(' -33.9  151.2 '), { lat: -33.9, lon: 151.2 });
  assert.deepEqual(parseCoordinates('51.5°, -0.12°'), { lat: 51.5, lon: -0.12 });
  assert.equal(parseCoordinates('Redding'), null);
  assert.equal(parseCoordinates('95, 10'), null);
});

test('state codes and the state menu come from the feed', () => {
  assert.equal(stateCode({ state: 'US-CA' }), 'CA');
  assert.equal(stateCode({ state: 'or' }), 'OR');
  assert.equal(stateCode({ state: null }), '');
  assert.deepEqual(stateOptions(zones), [
    { code: 'CA', name: 'California', count: 2 },
    { code: 'OR', name: 'Oregon', count: 1 },
  ]);
});

test('the globe link opens fire mode at the fire', () => {
  const link = globeLink(zones[0].centroid, { altitudeM: fireAltitudeM(zones[0]) });
  assert.match(link, /^\/\?map#v=2&lat=39\.\d{4}&lon=-121\.8000&alt=\d+&heading=0&pitch=-60&l=w\.2\.k$/);
  // Where a public camera is in reach, the cameras come on as well.
  assert.match(globeLink(zones[0].centroid, { cameras: 2 }), /&l=w\.2\.k\.c$/);
  assert.match(globeLink(zones[0].centroid, { cameras: 0 }), /&l=w\.2\.k$/);
  assert.equal(globeLink(null), '/?map');
  const alt = fireAltitudeM(zones[0]);
  assert.ok(alt >= 20_000 && alt <= 600_000);
  assert.equal(fireAltitudeM({}), 60_000);
});

test('the globe link has the fire in the middle of the picture', () => {
  const EARTH_M = 6_371_000;
  for (const altitudeM of [20_000, 60_000, 600_000, 3_000_000])
    for (const lat of [-41, 0, 39.95, 66]) {
      const view = new URLSearchParams(
        globeLink({ lat, lon: 10 }, { altitudeM }).split('#')[1],
      );
      // Stand where the link says and walk along the line of sight, in the
      // plane of the meridian, until it meets the ground.
      const stand = (Number(view.get('lat')) * Math.PI) / 180;
      const lean = ((90 + Number(view.get('pitch'))) * Math.PI) / 180;
      const up = [Math.cos(stand), Math.sin(stand)];
      const north = [-Math.sin(stand), Math.cos(stand)];
      const height = EARTH_M + Number(view.get('alt'));
      const from = up.map((value) => value * height);
      const sight = [0, 1].map(
        (i) => -up[i] * Math.cos(lean) + north[i] * Math.sin(lean),
      );
      const b = from[0] * sight[0] + from[1] * sight[1];
      const reach = -b - Math.sqrt(b * b - (height ** 2 - EARTH_M ** 2));
      const seen = [0, 1].map((i) => from[i] + sight[i] * reach);
      const seenLat = (Math.atan2(seen[1], seen[0]) * 180) / Math.PI;
      const offM = Math.abs(seenLat - lat) * 111_195;
      assert.ok(offM < 0.001 * altitudeM, `${lat} from ${altitudeM}: ${offM} m`);
    }
});

test('the watchlist is read defensively and toggled immutably', () => {
  assert.deepEqual([...parseWatchlist('["a","b",3]')], ['a', 'b']);
  assert.deepEqual([...parseWatchlist('not json')], []);
  assert.deepEqual([...parseWatchlist('{"a":1}')], []);
  const start = new Set(['a']);
  const added = toggleWatch(start, 'b');
  assert.deepEqual([...start], ['a']);
  assert.deepEqual([...added], ['a', 'b']);
  assert.deepEqual([...toggleWatch(added, 'a')], ['b']);
});

test('the CSV is escaped, formula-safe and self-describing', () => {
  const result = findFires(zones, incidentCriteria(), context);
  const csv = toCsv(result.rows, { generatedAt: NOW, riskVersion: '1.0.0' });
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 5);
  assert.ok(lines[0].startsWith('rank,name,state,county,band,score'));
  assert.ok(lines[1].startsWith('1,Park Fire,CA,Butte,critical,81,120000,12,'));
  assert.match(lines[1], /,extreme behaviour; wind aimed at 1 asset,39\.95,-121\.8,park,1\.0\.0,2026-08-14T18:00:00\.000Z$/);
  // Whether it still burns, and whether satellites could be asked.
  const at = (text, line, name) =>
    text.split('\r\n')[line].split(',')[CSV_COLUMNS.indexOf(name)];
  const [park, ...others] = result.rows;
  const hot = { ...park, zone: { ...park.zone, active: true, heat: { detections: 7 } } };
  const cold = { ...park, zone: { ...park.zone, active: false } };
  const table = toCsv([hot, cold, ...others], { generatedAt: NOW });
  assert.equal(at(table, 1, 'active'), 'yes');
  assert.equal(at(table, 1, 'satellite_detections_48h'), '7');
  assert.equal(at(table, 2, 'active'), 'no');
  assert.equal(at(table, 2, 'satellite_detections_48h'), '0');
  const unasked = toCsv([cold], { generatedAt: NOW, heatKnown: false });
  assert.equal(at(unasked, 1, 'satellite_detections_48h'), '');
  // A name that would run as a formula is neutralised and quoted.
  assert.match(lines[4], /^4,"'=HYPERLINK\(""http:\/\/example\.test"",""click""\)",/);
  // Negative numbers are numbers, not text, and are left alone.
  assert.match(lines[1], /,-121\.8,/);
  assert.equal(csvFileName(withGoal(incidentCriteria(), 'near'), NOW), 'wildfire-watch-2026-08-14-near.csv');
});

test('fire weather is described in plain words', () => {
  const card = describeFireWeather({
    danger: 'very_high',
    peak_24h: { time: '2026-08-14T22:00:00.000Z', ffwi: 58.3 },
    red_flag_hours_24h: 3,
    drivers: ['humidity down to 11%', 'wind 38 km/h'],
  });
  assert.deepEqual(card, {
    level: 'very_high',
    rank: 3,
    label: 'Very high',
    redFlagHours: 3,
    lines: [
      'Worst hour: 22:00 UTC (fire weather index 58 of 100).',
      'Why: humidity down to 11%, wind 38 km/h.',
    ],
  });
  assert.equal(describeFireWeather({ danger: 'apocalyptic' }), null);
  assert.equal(describeFireWeather(null), null);
});

test('the globe overview frames every listed fire', () => {
  const result = findFires(zones, incidentCriteria(), context);
  const view = rowsView(result.rows);
  // Park, Smith and Sisi have positions; the fourth has none and is ignored.
  assert.ok(Math.abs(view.point.lat - (39.95 + 43.9) / 2) < 1e-9);
  assert.ok(Math.abs(view.point.lon - (-121.8 + -123.9) / 2) < 1e-9);
  assert.ok(view.altitudeM > 400_000 && view.altitudeM < 6_000_000, `${view.altitudeM}`);
  assert.equal(rowsView([]), null);
  assert.equal(rowsView([{ zone: { centroid: null } }]), null);
});

test('fires all round the world get the whole Earth, from above most of them', () => {
  const at = (lat, lon) => ({ zone: { centroid: { lat, lon } } });
  // Most burn in Africa, either side of the equator. The middle of the map
  // between the westernmost and the easternmost is elsewhere.
  const view = rowsView([
    at(9, -1),
    at(8, 20),
    at(-10, 25),
    at(-12, 30),
    at(-17, 178),
    at(32, -10),
  ]);
  assert.ok(view.point.lon > 0 && view.point.lon < 45, `${view.point.lon}`);
  assert.ok(Math.abs(view.point.lat) < 15, `${view.point.lat}`);
  const link = new URLSearchParams(
    globeLink(view.point, view).split('#')[1],
  );
  assert.equal(link.get('pitch'), '-90', 'a leaning view would show the sky');
  assert.equal(Number(link.get('alt')), WORLD_VIEW.altitudeM);
  assert.ok(Math.abs(Number(link.get('lat')) - view.point.lat) < 1e-3);
});
