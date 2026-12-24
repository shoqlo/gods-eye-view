import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AREA_CSV_COLUMNS,
  areaEmptyHint,
  areaFacts,
  areaName,
  areaStatusText,
  areaWeatherText,
  areasToCsv,
  countryOptions,
  decodeCriteria,
  defaultCriteria,
  describeAreasView,
  describeHistory,
  effectiveSort,
  encodeCriteria,
  findFires,
  goalShows,
  historyBars,
  matchesAreaQuery,
  matchesWatched,
  parseWatchParameter,
  parseWatchedAreas,
  refinementCount,
  signed,
  sortAreaRows,
  toggleWatchArea,
  watchNews,
  watchParameter,
  withGoal,
} from './finder.js';

const NOW = Date.parse('2026-12-06T06:00:00Z');
const H = 3_600_000;
const area = (id, lat, lon, fields = {}) => ({
  id,
  kind: 'fire',
  centroid: { lat, lon },
  bounds: { south: lat - 0.1, north: lat + 0.1, west: lon - 0.1, east: lon + 0.1 },
  status: 'steady',
  changePct: 25,
  changeRangePct: [-20, 95],
  powerMw: 100,
  powerPrevMw: 80,
  latestPass: { at: NOW - 3 * H, satellite: 'NOAA-21', powerMw: 90, detections: 9 },
  peakFrp: 40,
  detections: 20,
  detectionsPrev: 15,
  cells: 4,
  cellsPrev: 3,
  firstSeen: NOW - 40 * H,
  lastSeen: NOW - 3 * H,
  since: NOW - 20 * H,
  place: { near: null, label: 'Western Australia, Australia', country: 'Australia' },
  ...fields,
});

const KIMBERLEY = area('kimberley', -18.07, 123.0, {
  powerMw: 1179,
  powerPrevMw: 300,
  status: 'growing',
  changePct: 293,
  place: {
    near: '88 km E of Broome',
    label: 'Western Australia, Australia',
    country: 'Australia',
  },
});
const PILBARA = area('pilbara', -20.66, 121.12, {
  powerMw: 598,
  powerPrevMw: 0,
  status: 'new',
  changePct: null,
  firstSeen: NOW - 5 * H,
});
const SUDAN = area('sudan', 6.95, 27.7, {
  powerMw: 916,
  powerPrevMw: 1526,
  status: 'easing',
  changePct: -40,
  place: { near: null, label: 'Western Bahr el Ghazal, South Sudan', country: 'South Sudan' },
});
const NSW = area('nsw', -33.2, 150.4, {
  powerMw: 0,
  powerPrevMw: 50,
  status: 'quiet',
  changePct: null,
  lastSeen: NOW - 30 * H,
  latestPass: { at: NOW - 30 * H, satellite: 'NOAA-20', powerMw: 4.2, detections: 2 },
  place: { near: null, label: 'New South Wales, Australia', country: 'Australia' },
});
const rows = (list, km = () => null) => list.map((entry) => ({ area: entry, distanceKm: km(entry) }));
const ids = (list) => list.map((row) => row.area.id);

test('worldwide is the default and shows no US incident list', () => {
  const criteria = defaultCriteria();
  assert.deepEqual(goalShows(criteria.goal), { areas: true, incidents: false });
  assert.deepEqual(goalShows('near'), { areas: true, incidents: true });
  assert.deepEqual(goalShows('cameras'), { areas: true, incidents: false });
  assert.deepEqual(findFires([{ id: 'x', score: 50, centroid: { lat: 1, lon: 1 } }], criteria).rows, []);
});

test('orders: power, megawatts gained, newest, and distance', () => {
  const all = rows([NSW, SUDAN, PILBARA, KIMBERLEY]);
  assert.deepEqual(ids(sortAreaRows(all, 'activity', false)), ['kimberley', 'sudan', 'pilbara', 'nsw']);
  // +879 MW, +598 MW, −50 MW, −610 MW: a percentage would put tiny fires first.
  assert.deepEqual(ids(sortAreaRows(all, 'change', false)), ['kimberley', 'pilbara', 'nsw', 'sudan']);
  assert.equal(ids(sortAreaRows(all, 'newest', false))[0], 'pilbara');
  const km = { nsw: 5, sudan: 900, pilbara: 40, kimberley: null };
  const placed = rows([KIMBERLEY, SUDAN, PILBARA, NSW], (entry) => km[entry.id]);
  assert.deepEqual(ids(sortAreaRows(placed, 'distance', true)), ['nsw', 'pilbara', 'sudan', 'kimberley']);
  assert.equal(ids(sortAreaRows(placed, 'distance', false))[0], 'kimberley', 'no place: by power');
});

test('an order that does not apply to a list falls back to that list’s own', () => {
  assert.equal(effectiveSort('risk', 'areas', false), 'activity');
  assert.equal(effectiveSort('activity', 'incidents', false), 'risk');
  assert.equal(effectiveSort('distance', 'areas', false), 'activity');
  assert.equal(effectiveSort('distance', 'areas', true), 'distance');
  assert.equal(effectiveSort('change', 'areas', true), 'change');
});

test('search looks at the town, the region, the country and the identifier', () => {
  assert.equal(areaName(KIMBERLEY), '88 km E of Broome, Western Australia, Australia');
  assert.equal(areaName({ id: 'x' }), 'Fire area');
  for (const text of ['broome', 'WESTERN aus', 'kimberley', ''])
    assert.equal(matchesAreaQuery(KIMBERLEY, text), true, text);
  assert.equal(matchesAreaQuery(KIMBERLEY, 'sudan'), false);
  assert.deepEqual(countryOptions([KIMBERLEY, PILBARA, SUDAN, { place: {} }]), [
    { name: 'Australia', count: 2 },
    { name: 'South Sudan', count: 1 },
  ]);
});

test('percentages are written the way people say them', () => {
  assert.equal(signed(45), '+45%');
  assert.equal(signed(-30), '−30%');
  assert.equal(signed(0), '±0%');
  assert.equal(signed(899), '+899%');
  assert.equal(signed(4000), 'more than tenfold');
});

test('each status says what it rests on', () => {
  const text = (entry, context) => areaStatusText(entry, NOW, context);
  assert.equal(text(KIMBERLEY), '+293% on the day before');
  assert.equal(text(SUDAN), '−40% on the day before');
  assert.equal(text({ ...KIMBERLEY, changePct: null }), 'Clearly stronger, but too few readings for a percentage');
  assert.equal(text({ ...SUDAN, changePct: null }), 'Clearly weaker, but too few readings for a percentage');
  assert.equal(text(area('a', 1, 1)), '+25% on the day before, but could be −20% to +95%');
  assert.equal(text(area('a', 1, 1, { changePct: null })), 'Too few readings to tell');
  assert.equal(text(NSW), 'Last seen 30 h ago');
  assert.equal(text({ ...SUDAN, status: 'back' }), 'Seen earlier this week, but not the day before');
  // "New" can only claim as many days as the record goes back.
  assert.equal(text(PILBARA, { historyFrom: PILBARA.since - 6.2 * 24 * H }), 'No heat seen here in the 6 days before');
  assert.equal(text(PILBARA, { historyFrom: PILBARA.since - 30 * H }), 'First seen in the last day');
  assert.equal(text(PILBARA), 'First seen in the last day');
  assert.match(text({ ...KIMBERLEY, kind: 'permanent' }), /volcano, gas flare or industry/);
});

test('the facts line gives power per pass, never a daily sum', () => {
  assert.equal(
    areaFacts(KIMBERLEY, { now: NOW, distanceKm: 81.8 }),
    '1,179 MW per satellite pass · 20 detections · last seen 3 h ago · 82 km away',
  );
  assert.equal(areaFacts(NSW, { now: NOW }), '4.2 MW when last seen');
  assert.equal(areaFacts(area('a', 1, 1, { detections: 1 }), { now: NOW, distanceKm: 3.21 }), '100 MW per satellite pass · 1 detection · last seen 3 h ago · 3.2 km away');
});

test('the sentence above the list describes exactly what was asked', () => {
  const say = (criteria, counts) => describeAreasView({ ...defaultCriteria(), ...criteria }, counts);
  assert.equal(say({}, { shown: 100, total: 5492 }), '5,492 fire areas burning worldwide · most powerful first · showing 100');
  assert.equal(say({}, { shown: 1, total: 1 }), '1 fire area burning worldwide');
  assert.equal(
    describeAreasView(withGoal(defaultCriteria(), 'growing'), { shown: 2, total: 2 }),
    '2 fire areas new, burning again or growing worldwide · most power gained first',
  );
  assert.equal(
    say({ country: 'Australia', minPower: 100, status: 'easing', permanent: true, query: 'broome' }, { shown: 3, total: 3 }),
    '3 fire areas marked “Easing” · Australia · at least 100 MW per pass · matching “broome” · including volcanoes, gas flares and industry · most powerful first',
  );
  assert.equal(
    describeAreasView(
      { ...withGoal(defaultCriteria(), 'near'), place: { lat: 1, lon: 1, label: 'Broome' }, radiusKm: 250 },
      { shown: 2, total: 2 },
    ),
    '2 fire areas within 250 km of Broome · nearest first',
  );
});

test('an empty list says why, and what to do', () => {
  const near = { ...withGoal(defaultCriteria(), 'near'), place: { lat: 1, lon: 1, label: 'X' } };
  assert.match(areaEmptyHint(defaultCriteria(), { total: 0 }), /No satellite fire detections are available/);
  assert.match(areaEmptyHint(withGoal(defaultCriteria(), 'near'), { total: 9 }), /Type a town/);
  assert.match(areaEmptyHint(near, { total: 9 }), /within 100 km in the last two days\. Try 250 km/);
  assert.match(areaEmptyHint(withGoal(defaultCriteria(), 'watched'), { total: 9 }), /not following any/);
  assert.match(
    areaEmptyHint({ ...withGoal(defaultCriteria(), 'watched'), country: 'Chile' }, { total: 9 }),
    /None of the fires you follow matches/,
  );
  assert.match(areaEmptyHint({ ...defaultCriteria(), country: 'Chile' }, { total: 9 }), /Clear them/);
  assert.match(areaEmptyHint(withGoal(defaultCriteria(), 'cameras'), { total: 9 }), /View from space/);
});

test('following a fire: by name, or found again near where it was', () => {
  let watched = toggleWatchArea([], KIMBERLEY);
  assert.deepEqual(watched, [
    {
      id: 'kimberley',
      lat: -18.07,
      lon: 123,
      label: '88 km E of Broome, Western Australia, Australia',
      lastSeen: NOW - 3 * H,
      status: 'growing',
    },
  ]);
  assert.ok(matchesWatched({ id: 'renamed', centroid: { lat: -18.1, lon: 123.05 } }, watched));
  assert.ok(!matchesWatched(SUDAN, watched));
  watched = toggleWatchArea(watched, { ...KIMBERLEY, id: 'renamed' });
  assert.deepEqual(watched, []);
  let full = [];
  for (let i = 0; i < 120; i += 1) full = toggleWatchArea(full, area(`a${i}`, -60 + i, i));
  assert.equal(full.length, 100, 'the list has a limit');
});

test('stored watchlists are read defensively, old ones included', () => {
  const stored = JSON.stringify([
    { id: 'a', lat: 1, lon: 2, label: 'X', detections24: 12 },
    { id: 5 },
    { id: 'b', lat: 200, lon: 2, label: 'off Earth' },
    'junk',
  ]);
  assert.deepEqual(parseWatchedAreas(stored), [
    { id: 'a', lat: 1, lon: 2, label: 'X', lastSeen: null, status: null },
  ]);
  assert.deepEqual(parseWatchedAreas('nope'), []);
  assert.deepEqual(parseWatchedAreas(null), []);
});

test('the watch parameter survives the trip to the server', () => {
  const list = [KIMBERLEY, SUDAN].reduce(toggleWatchArea, []);
  assert.deepEqual(
    parseWatchParameter(watchParameter(list)),
    list.map(({ id, lat, lon }) => ({ id, lat, lon })),
  );
  assert.deepEqual(parseWatchParameter(''), []);
  assert.deepEqual(parseWatchParameter(null), []);
});

test('news about a followed fire', () => {
  const [entry] = toggleWatchArea([], KIMBERLEY);
  assert.equal(watchNews(entry, KIMBERLEY), '');
  assert.equal(watchNews(entry, { ...KIMBERLEY, lastSeen: NOW }), 'seen again');
  assert.equal(watchNews(entry, { ...KIMBERLEY, lastSeen: NOW, status: 'easing' }), 'seen again, now “Easing”');
  assert.equal(watchNews(entry, { ...KIMBERLEY, status: 'quiet' }), 'gone quiet');
  assert.equal(watchNews(entry, null), 'no heat seen for two days');
  assert.equal(watchNews({ ...entry, status: null }, null), '', 'said once');
});

test('the week chart keeps "nothing seen" apart from "no data"', () => {
  const history = {
    from: NOW,
    stepMs: 12 * H,
    firstIsDay: false,
    inProgress: true,
    powerMw: [0, 50, null, 100, 20, 200, 10],
  };
  const bars = historyBars(history);
  assert.deepEqual(bars.map((bar) => bar.day), [false, true, false, true, false, true, false]);
  assert.deepEqual(bars.map((bar) => bar.value), [0, 50, null, 100, 20, 200, 10]);
  assert.equal(bars[5].height, 1);
  assert.equal(bars[2].height, 0);
  assert.deepEqual(bars.map((bar) => bar.latest), [false, false, false, false, true, true, true]);
  assert.equal(bars[1].from, NOW + 12 * H);
  assert.equal(
    describeHistory(history),
    'Fire power per satellite pass over the past week, in megawatts, oldest first. Afternoon passes: 50, 100, 200. Night passes: 0, no data, 20, 10.',
  );
  assert.deepEqual(historyBars(null), []);
  assert.equal(describeHistory(undefined), '');
});

test('area filters survive a shared link', () => {
  const view = {
    ...withGoal(defaultCriteria(), 'growing'),
    country: 'Australia',
    minPower: 100,
    status: 'back',
    permanent: true,
  };
  const link = encodeCriteria(view);
  assert.equal(link, '?goal=growing&co=Australia&mw=100&stat=back&perm=1');
  assert.deepEqual(decodeCriteria(link), view);
  assert.equal(refinementCount(view), 4);
  assert.equal(decodeCriteria('?stat=burning&mw=-5&perm=yes').status, '');
  assert.equal(decodeCriteria('?mw=-5').minPower, 0);
  assert.equal(decodeCriteria('?perm=yes').permanent, false);
});

test('the CSV explains itself and cannot run as a formula', () => {
  const weather = {
    danger: 'very_high',
    direction: 'rising',
    changePct: 24,
    pastPeakFfwi: 45.1,
    nextPeakFfwi: 55.9,
  };
  const csv = areasToCsv(
    rows([{ ...KIMBERLEY, weather }, { ...NSW, place: { label: '=HYPERLINK("x")', country: 'A, B' } }], () => 12.34),
    {
      generatedAt: NOW,
      dataTime: NOW - 3 * H,
      version: '2.0.0',
      weatherRun: '2026-12-06T00:00:00.000Z',
    },
  );
  const lines = csv.trimEnd().split('\r\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[0], AREA_CSV_COLUMNS.join(','));
  const cells = lines[1].match(/("([^"]|"")*"|[^,]*)(,|$)/g).slice(0, AREA_CSV_COLUMNS.length);
  assert.equal(cells.length, AREA_CSV_COLUMNS.length);
  assert.match(
    lines[1],
    /^1,kimberley,"88 km E of Broome, Western Australia, Australia",Australia,fire,growing,293,-20,95,1179,300,20,15,40,2026-12-06T03:00:00.000Z,NOAA-21,90,/,
  );
  assert.match(
    lines[1],
    /,12\.3,very_high,55\.9,45\.1,24,2026-12-06T00:00:00\.000Z,2026-12-06T03:00:00\.000Z,2026-12-06T06:00:00\.000Z,2\.0\.0$/,
  );
  // Without a forecast its columns are empty, the run included.
  assert.match(lines[2], /,12\.3,,,,,,2026-12-06T03:00:00\.000Z,/);
  assert.match(lines[2], /^2,nsw,"'=HYPERLINK\(""x""\)","A, B",fire,quiet,,/);
});

test('the weather over a fire is one plain line, and an order of its own', () => {
  const weather = (danger, direction, changePct, nextPeakFfwi = 50) => ({
    danger,
    direction,
    changePct,
    nextPeakFfwi,
  });
  assert.equal(
    areaWeatherText(weather('very_high', 'rising', 24)),
    'Fire weather next 24 h: Very high, rising +24%',
  );
  assert.equal(
    areaWeatherText(weather('low', 'falling', -31)),
    'Fire weather next 24 h: Low, falling −31%',
  );
  // A change within the noise gets no number.
  assert.equal(
    areaWeatherText(weather('high', 'steady', -9)),
    'Fire weather next 24 h: High, steady',
  );
  assert.equal(
    areaWeatherText(weather('high', 'unknown', null)),
    'Fire weather next 24 h: High',
  );
  assert.equal(areaWeatherText(null), '');
  assert.equal(areaWeatherText({ danger: 'constructor' }), '');

  const list = [
    area('none', 0, 0, { powerMw: 900 }),
    area('strong', 0, 0, { powerMw: 500, weather: weather('high', 'steady', 0, 40) }),
    area('worse', 0, 0, { powerMw: 5, weather: weather('high', 'steady', 0, 48) }),
    area('worst', 0, 0, { powerMw: 1, weather: weather('extreme', 'steady', 0, 30) }),
  ];
  assert.deepEqual(
    sortAreaRows(
      list.map((entry) => ({ area: entry, distanceKm: null })),
      'weather',
      false,
    ).map((row) => row.area.id),
    ['worst', 'worse', 'strong', 'none'],
  );
  assert.equal(decodeCriteria('?sort=weather').sort, 'weather');
  assert.equal(effectiveSort('weather', 'incidents', false), 'risk');
});
