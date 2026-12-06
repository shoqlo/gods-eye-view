import assert from 'node:assert/strict';
import test from 'node:test';
import {
  areaEmptyHint,
  areaFacts,
  areaStatusText,
  areasToCsv,
  countryOptions,
  decodeCriteria,
  defaultCriteria,
  describeAreasView,
  effectiveSort,
  encodeCriteria,
  findAreas,
  findFires,
  goalShows,
  matchesWatched,
  parseWatchedAreas,
  timelineBars,
  toggleWatchArea,
  withGoal,
} from './finder.js';

const NOW = Date.parse('2026-12-06T06:00:00Z');
const H = 3_600_000;
const area = (id, lat, lon, fields = {}) => ({
  id,
  centroid: { lat, lon },
  bounds: { south: lat - 0.1, north: lat + 0.1, west: lon - 0.1, east: lon + 0.1 },
  frp24: 100,
  frpPrev: 80,
  detections24: 20,
  detectionsPrev: 15,
  peakFrp: 40,
  firstSeen: NOW - 40 * H,
  lastSeen: NOW - 3 * H,
  status: 'steady',
  changePct: 25,
  timeline: Array.from({ length: 16 }, (_, i) => [i, i * 10]),
  place: { label: 'Western Australia, Australia', country: 'Australia' },
  ...fields,
});

const AREAS = [
  area('kimberley', -18.07, 123.0, { frp24: 11179, status: 'growing', changePct: 937 }),
  area('pilbara', -20.66, 121.12, { frp24: 5598, status: 'new', changePct: null, firstSeen: NOW - 5 * H }),
  area('sudan', 6.95, 27.7, {
    frp24: 9169,
    status: 'easing',
    changePct: -40,
    place: { label: 'Western Bahr el Ghazal, S. Sudan', country: 'S. Sudan' },
  }),
  area('nsw', -33.2, 150.4, {
    frp24: 50,
    status: 'quiet',
    changePct: -90,
    lastSeen: NOW - 20 * H,
    place: { label: 'New South Wales, Australia', country: 'Australia' },
  }),
];
const ids = (result) => result.rows.map((row) => row.area.id);

test('worldwide is the default, most active first, and shows no US incident list', () => {
  const criteria = defaultCriteria();
  assert.deepEqual(goalShows(criteria.goal), { areas: true, incidents: false });
  assert.deepEqual(ids(findAreas(AREAS, criteria)), ['kimberley', 'sudan', 'pilbara', 'nsw']);
  assert.deepEqual(findFires([{ id: 'x', score: 50, centroid: { lat: 1, lon: 1 } }], criteria).rows, []);
});

test('"growing now" keeps new and growing areas, new first then the biggest rise', () => {
  assert.deepEqual(ids(findAreas(AREAS, withGoal(defaultCriteria(), 'growing'))), ['pilbara', 'kimberley']);
});

test('"near a place" keeps areas within the distance, nearest first, and shows both lists', () => {
  const near = {
    ...withGoal(defaultCriteria(), 'near'),
    place: { lat: -17.96, lon: 122.24, label: 'Broome' },
    radiusKm: 500,
  };
  const result = findAreas(AREAS, near);
  assert.deepEqual(ids(result), ['kimberley', 'pilbara']);
  assert.ok(result.rows[0].distanceKm < result.rows[1].distanceKm);
  assert.deepEqual(goalShows('near'), { areas: true, incidents: true });
  assert.equal(findAreas(AREAS, withGoal(defaultCriteria(), 'near')).needsPlace, true);
});

test('area refinements: country, intensity, status and search', () => {
  const base = defaultCriteria();
  assert.deepEqual(ids(findAreas(AREAS, { ...base, country: 'S. Sudan' })), ['sudan']);
  assert.deepEqual(ids(findAreas(AREAS, { ...base, minFrp: 6000 })), ['kimberley', 'sudan']);
  assert.deepEqual(ids(findAreas(AREAS, { ...base, status: 'quiet' })), ['nsw']);
  assert.deepEqual(ids(findAreas(AREAS, { ...base, query: 'new south' })), ['nsw']);
  assert.deepEqual(countryOptions(AREAS), [
    { name: 'Australia', count: 3 },
    { name: 'S. Sudan', count: 1 },
  ]);
});

test('an order that does not apply to a list falls back to that list\'s own', () => {
  assert.equal(effectiveSort('risk', 'areas', false), 'activity');
  assert.equal(effectiveSort('activity', 'incidents', false), 'risk');
  assert.equal(effectiveSort('distance', 'areas', false), 'activity');
  assert.equal(effectiveSort('distance', 'areas', true), 'distance');
  assert.equal(effectiveSort('change', 'areas', true), 'change');
});

test('status text says how each area is changing', () => {
  assert.equal(areaStatusText(AREAS[0], NOW), 'Growing +937%');
  assert.equal(areaStatusText(AREAS[1], NOW), 'New today');
  assert.equal(areaStatusText(AREAS[2], NOW), 'Easing −40%');
  assert.equal(areaStatusText(AREAS[3], NOW), 'Quiet: last seen 20 h ago');
  assert.equal(areaStatusText({ status: 'growing', changePct: 4000 }, NOW), 'Growing +999%+');
  assert.equal(areaStatusText({ status: 'steady', changePct: 0 }, NOW), 'Steady ±0%');
  assert.equal(
    areaFacts(AREAS[0], { now: NOW, distanceKm: 81.8 }),
    '11,179 MW in 24 h · 20 detections · 82 km away · last seen 3 h ago',
  );
});

test('the sentence and the empty hints describe the area list', () => {
  assert.equal(
    describeAreasView(defaultCriteria(), { shown: 4, total: 4 }),
    '4 fire areas burning worldwide · most active first',
  );
  assert.equal(
    describeAreasView({ ...withGoal(defaultCriteria(), 'growing') }, { shown: 2, total: 4 }),
    '2 new or growing fire areas · biggest rise first',
  );
  assert.equal(
    describeAreasView({ ...defaultCriteria(), country: 'Australia', minFrp: 100 }, { shown: 1, total: 4 }),
    '1 of 4 fire areas · Australia · at least 100 MW',
  );
  assert.match(areaEmptyHint(withGoal(defaultCriteria(), 'watched'), { total: 4 }), /not watching/);
  assert.match(areaEmptyHint(defaultCriteria(), { total: 0 }), /No satellite fire detections/);
});

test('watching an area follows it by id, or finds it again nearby', () => {
  let watched = toggleWatchArea([], AREAS[0]);
  assert.equal(watched.length, 1);
  assert.equal(watched[0].detections24, 20);
  // The next refresh may give the same fire a new id; it is still matched.
  assert.ok(matchesWatched({ id: 'other-id', centroid: { lat: -18.1, lon: 123.05 } }, watched));
  assert.ok(!matchesWatched(AREAS[2], watched));
  watched = toggleWatchArea(watched, { ...AREAS[0], id: 'renamed' });
  assert.deepEqual(watched, []);
  const stored = JSON.stringify([{ id: 'a', lat: 1, lon: 2, label: 'X' }, { id: 5 }, 'junk']);
  assert.deepEqual(parseWatchedAreas(stored), [{ id: 'a', lat: 1, lon: 2, label: 'X', detections24: null }]);
  assert.deepEqual(parseWatchedAreas('nope'), []);
});

test('area filters survive a shared link', () => {
  const view = { ...withGoal(defaultCriteria(), 'growing'), country: 'Australia', minFrp: 100, status: 'new' };
  const link = encodeCriteria(view);
  assert.equal(link, '?goal=growing&co=Australia&frp=100&stat=new');
  assert.deepEqual(decodeCriteria(link), view);
  assert.equal(decodeCriteria('?stat=burning').status, '');
});

test('the activity chart and the CSV', () => {
  const bars = timelineBars(AREAS[0].timeline);
  assert.equal(bars.length, 16);
  assert.equal(bars[15], 1);
  assert.equal(bars[0], 0);
  assert.deepEqual(timelineBars([]), []);
  const csv = areasToCsv(findAreas(AREAS, defaultCriteria()).rows, { generatedAt: NOW });
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 5);
  assert.ok(lines[0].startsWith('rank,place,country,status,change_pct'));
  assert.match(lines[1], /^1,"Western Australia, Australia",Australia,growing,937,11179,80,20,15,40,/);
});
