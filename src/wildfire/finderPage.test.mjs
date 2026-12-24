// The finder page end to end over happy-dom: the real markup from the server
// route and the real page script, talking to the real fire-list, camera and
// alert handlers. Only what lies beyond this server is made up: NASA's
// detections, the agency feed, the camera lists, the forecast and the map.
import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { assertSameNode } from '../testSupport/domAssert.mjs';
import { fireAlertsProxy } from '../../server/providers/fireAlerts.js';
import {
  createFireCameras,
  fireCamerasProxy,
} from '../../server/providers/fireCameras.js';
import { createFireHistory } from '../../server/providers/fireHistory.js';
import { placeAt } from '../../server/providers/firePlaces.js';
import { fireWatchProxy } from '../../server/providers/fireWatch.js';
import { fireWeatherProxy } from '../../server/providers/regional/fire-weather.js';
import { townSearchProxy } from '../../server/providers/townSearch.js';
import { WILDFIRE_PAGE_HTML } from '../../server/providers/wildfirePage.js';
import {
  DAY,
  HOUR,
  fire,
  heartbeat,
  pass,
  passTime,
} from '../testSupport/fireWorld.mjs';
import { RISK_BANDS } from './risk.js';

const TODAY = Date.parse('2026-12-20T00:00:00Z');
const DATA_END = TODAY + 17 * HOUR;
const NOW = DATA_END + 3 * HOUR;
mock.timers.enable({ apis: ['Date'], now: NOW });

/* --------------------------------------------------------- the world */

const KIMBERLEY = { lat: -17.9, lon: 122.6 };
const NSW = { lat: -33.2, lon: 150.4 };
const GHANA = { lat: 8.0, lon: -1.2 };
const CALIFORNIA = { lat: 40.3, lon: -120.9 };
/** Enough small fires to need a second page. */
const AMAZON = Array.from({ length: 130 }, (_, i) => ({
  lat: -5 - Math.floor(i / 13) * 0.4,
  lon: -60 + (i % 13) * 0.4,
  pixels: 3,
}));

function detections(to = DATA_END, extra = []) {
  return [
    ...heartbeat({ from: TODAY - 8 * DAY, to }),
    ...fire(GHANA, TODAY, {
      0: [1500, 100],
      '-1': [1500, 100],
      '-2': [1500, 100],
    }),
    ...fire(KIMBERLEY, TODAY, {
      0: [800, 80],
      '-1': [200, 20],
      '-2': [200, 20],
    }),
    ...fire(NSW, TODAY, { 0: [90, 0] }),
    ...fire(CALIFORNIA, TODAY, { '-2': [300, 50] }),
    ...AMAZON.flatMap((place) => fire(place, TODAY, { '-1': [30, 0] })),
    ...extra,
  ];
}

let delivery = {
  at: 1,
  mode: 'public',
  stale: false,
  sources: ['NOAA-20', 'NOAA-21'],
  fires: detections(),
};
const cameras = createFireCameras({
  fetchImpl: async () => new Response('{"features":[]}'),
  readCatalog: async () => [
    {
      id: 'nsw-1',
      name: 'Great Western Hwy at Katoomba',
      lat: -33.3,
      lon: 150.35,
      credit: 'Live Traffic NSW',
    },
    {
      id: 'nsw-dead',
      name: 'Bells Line of Road',
      lat: -33.28,
      lon: 150.45,
      credit: 'Live Traffic NSW',
    },
    // A city with more cameras than the page shows at first, and no fire.
    ...Array.from({ length: 14 }, (_, i) => ({
      id: `tallinn-${i}`,
      name: `Tallinn ${i}`,
      lat: 59.4 + i / 1000,
      lon: 24.7,
      credit: 'Tallinn',
    })),
  ],
});
/** The worldwide forecast: dangerous in Australia, mild elsewhere. */
const forecast = {
  version: 'one',
  about: {
    status: 'ok',
    model: 'NOAA GFS 0.25°',
    run: '2026-12-20T12:00:00.000Z',
    fetchedAt: NOW - HOUR,
  },
  refresh: async () => {},
  at: (_lat, lon) =>
    forecast.version && {
      danger: lon > 100 || lon < -122 ? 'very_high' : 'low',
      peak_24h: { time: '2026-12-20T22:00:00.000Z', ffwi: 58.3 },
      red_flag_hours_24h: 3,
      drivers: ['humidity down to 11%', 'wind 38 km/h'],
      trend: {
        direction: 'rising',
        changePct: 45,
        pastPeakFfwi: 40,
        nextPeakFfwi: 58,
      },
    },
};
const fireWatch = fireWatchProxy({
  weather: forecast,
  readDetections: async () => delivery,
  history: createFireHistory({
    cacheDir: null,
    seedAllowed: () => false,
    warn: () => {},
  }),
  cacheDir: null,
  cameras,
  // A place name that tries to be markup.
  lookupPlace: (lat, lon) => {
    const place = placeAt(lat, lon);
    return place.country === 'Ghana'
      ? { ...place, near: '<b>Kintampo</b>' }
      : place;
  },
});
const fireAlerts = fireAlertsProxy({
  feeds: [
    {
      id: 'nsw-rfs',
      agency: 'NSW Rural Fire Service',
      region: 'New South Wales, Australia',
      url: 'https://example.invalid/feed',
      map: (body) => body,
    },
  ],
  fetchImpl: async () =>
    new Response(
      JSON.stringify([
        {
          id: 'nsw-rfs:1',
          agency: 'NSW Rural Fire Service',
          title: 'BELLS LINE OF ROAD',
          alertLevel: 'Watch and Act',
          status: 'Out of control',
          type: 'Bush Fire',
          sizeHa: 850,
          updated: new Date(NOW - HOUR).toISOString(),
          lat: -33.21,
          lon: 150.41,
          link: 'https://www.rfs.nsw.gov.au/fire-information/fires-near-me',
        },
      ]),
    ),
});

const band = (id) => RISK_BANDS.find((entry) => entry.id === id);
const zone = (fields) => ({
  bandLabel: band(fields.band).label,
  bandColour: band(fields.band).colour,
  ageHours: 3,
  riskVersion: '1.0.0',
  confidence: 'medium',
  flags: [],
  components: { hazard: 40, exposure: 10, wind: 45, recency: 85 },
  exposureDetail: { withinRadius: 0, downwind: 0, nearestKm: null },
  ...fields,
});
const RISK = {
  generatedAt: NOW - 180_000,
  riskVersion: '1.0.0',
  bands: RISK_BANDS.map(({ id, label, min, colour }) => ({
    id,
    label,
    min,
    colour,
  })),
  counts: { scored: 3, returned: 3, truncated: false },
  conditions: {
    perimeters: { status: 'ok', fetchedAt: NOW - 120_000 },
    wind: { status: 'ok' },
    heat: { status: 'ok' },
  },
  zones: [
    zone({
      id: 'park',
      name: 'Park Fire',
      state: 'US-CA',
      county: 'Butte',
      score: 81,
      band: 'critical',
      acres: 120000,
      containedPct: 12,
      discoveredAt: NOW - DAY,
      centroid: { lat: 39.95, lon: -121.8 },
      bounds: { west: -122.1, east: -121.5, south: 39.7, north: 40.2 },
      exposureDetail: { withinRadius: 2, downwind: 1, nearestKm: 9.4 },
      reasons: ['extreme behaviour', 'wind aimed at 1 asset'],
      updatedAt: NOW - 2 * HOUR,
      heat: { lastSeenAt: NOW - 3 * HOUR, detections: 40, strongestMw: 310 },
    }),
    zone({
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
      reasons: ['little containment'],
    }),
    zone({
      id: 'evil',
      name: '<img src=x onerror="globalThis.__pwned=1">',
      state: 'US-OR',
      county: 'Lane',
      score: 20,
      band: 'low',
      acres: 40,
      containedPct: 5,
      discoveredAt: NOW - 2 * DAY,
      centroid: { lat: 43.9, lon: -122.6 },
      reasons: ['no acute signal in the current record'],
    }),
    zone({
      id: 'last-spring',
      name: 'Last Spring Burn',
      state: 'US-CO',
      category: 'RX',
      active: false,
      score: 10,
      band: 'low',
      updatedAt: NOW - 230 * DAY,
      discoveredAt: NOW - 231 * DAY,
      centroid: { lat: 39, lon: -105 },
    }),
  ],
};
/* -------------------------------------------------------- the server */

function mounted(plugin) {
  let handler;
  plugin.configureServer({
    middlewares: { use: (_path, fn) => (handler = fn) },
  });
  return (url) =>
    new Promise((resolve) => {
      const res = {
        headersSent: false,
        writeHead(status, headers) {
          this.status = status;
          this.headers = headers;
        },
        end(body) {
          resolve(
            new Response(body, { status: this.status, headers: this.headers }),
          );
        },
      };
      handler(
        {
          url: url || '/',
          method: 'GET',
          headers: {},
          socket: { remoteAddress: '127.0.0.1' },
        },
        res,
      );
    });
}
const routes = {
  '/api/fire-watch': mounted(fireWatch),
  '/api/fire-cameras': mounted(fireCamerasProxy({ cameras })),
  '/api/fire-alerts': mounted(fireAlerts),
  '/api/towns': mounted(townSearchProxy()),
  '/api/fire-weather': mounted(
    fireWeatherProxy({
      grid: forecast,
      fetchJson: async () => {
        throw new Error('no network in a test');
      },
    }),
  ),
};

const requests = [];
let fireListDown = false;
let signedOut = false;
let pictureAgeMs = 4 * 60_000;
/** Himawari's frames at night: black in daylight colours, grey in infrared. */
const FRAME_BYTES = {
  Himawari_AHI_Band3_Red_Visible_1km: 2690,
  Himawari_AHI_Band13_Clean_Infrared: 6200,
};
globalThis.fetch = async (input) => {
  const url = String(input);
  requests.push(url);
  const frame = FRAME_BYTES[/LAYERS=(Himawari\w+)/.exec(url)?.[1]];
  if (frame) return new Response(new Uint8Array(frame));
  const reply = (body, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  if (signedOut) return reply({ error: 'sign_in_needed' }, 401);
  for (const [mount, handle] of Object.entries(routes))
    if (url.startsWith(mount)) {
      if (fireListDown && mount === '/api/fire-watch')
        return reply({ error: 'fire_detections_unavailable' }, 502);
      return handle(url.slice(mount.length));
    }
  if (url.startsWith('/api/fire-risk')) return reply(RISK);
  if (url.startsWith('/api/cctv/frame/'))
    return new Response(new Uint8Array(64), {
      headers: {
        'content-type': 'image/jpeg',
        // A dead camera is answered with a drawing, and the header says so.
        'x-cctv-source': url.includes('dead') ? 'synthetic' : 'upstream-image',
        ...(url.includes('nsw-1') && {
          'x-cctv-taken': new Date(Date.now() - pictureAgeMs).toISOString(),
        }),
      },
    });
  return reply({ error: 'not found' }, 404);
};
const lastRequest = (start) =>
  requests.filter((url) => url.startsWith(start)).at(-1);

/* ---------------------------------------------------------- the page */

URL.createObjectURL = () => 'blob:picture';
URL.revokeObjectURL = () => {};
const intervals = [];
globalThis.setInterval = (callback, ms) => {
  intervals.push({ callback, ms });
  return intervals.length;
};
/** What the page does every five minutes. */
const fiveMinutes = () =>
  intervals.find((entry) => entry.ms === 5 * 60_000).callback();

document.body.innerHTML = WILDFIRE_PAGE_HTML.slice(
  WILDFIRE_PAGE_HTML.indexOf('<body>') + '<body>'.length,
  WILDFIRE_PAGE_HTML.indexOf('<script type="module"'),
);
history.replaceState(null, '', '/wildfire');
localStorage.setItem('gev.fire-watch.watched', JSON.stringify(['smith']));
// A watchlist saved by the previous version: a fire that is now quiet, under
// a name the server no longer uses, and one where nothing burns any more.
localStorage.setItem(
  'gev.fire-watch.areas',
  JSON.stringify([
    { id: 'fa_old_name', ...CALIFORNIA, label: 'Lassen fire', detections24: 5 },
    {
      id: 'fa_gone',
      lat: 10,
      lon: 10,
      label: 'Old fire in Nigeria',
      detections24: 5,
    },
  ]),
);

async function settle(predicate, label) {
  for (let i = 0; i < 400; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${label}`);
}

const $ = (id) => document.getElementById(id);
const text = (id) => $(id).textContent;
const incidentRows = () => [...document.querySelectorAll('#results li.row')];
const areaRows = () => [...document.querySelectorAll('#areas li.row')];
const names = () =>
  areaRows().map((row) => row.querySelector('.name').firstChild.textContent);
const rowNamed = (pattern) =>
  areaRows().find((row) =>
    pattern.test(row.querySelector('.name').textContent),
  );
const goal = (id) => document.querySelector(`[data-goal="${id}"]`);
const count = (id) =>
  document.querySelector(`[data-count="${id}"]`).textContent;
const button = (host, label) =>
  [...host.querySelectorAll('button')].find(
    (node) => node.textContent === label,
  );
function choose(id, value) {
  $(id).value = value;
  $(id).dispatchEvent(new Event('change'));
}
function open(row) {
  const details = row.querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  return row.querySelector('.detail');
}
/** The worldwide list, whatever its length: old fires go quiet as days pass. */
const worldwide = () => /burning worldwide/.test(text('areas-summary'));
const listed = (predicate, label) =>
  settle(
    () => $('areas').getAttribute('aria-busy') === 'false' && predicate(),
    label,
  );

// The hosted server reads the camera lists as it starts.
await cameras.refresh();
await import('./finderPage.js');
await settle(
  () => areaRows().length > 0 && /active US incidents/.test(text('status')),
  'the first view',
);

test('the page opens on fires worldwide, most powerful first', () => {
  assert.match(
    text('status'),
    /^133 fire areas burning worldwide · newest satellite detection 3 h ago · 3 active US incidents/,
  );
  assert.equal(
    text('areas-summary'),
    '133 fire areas burning worldwide · most powerful first · showing 100',
  );
  assert.equal($('incidents-section').hidden, true);
  assert.equal(areaRows().length, 100);
  const [ghana, kimberley, nsw] = areaRows().map((row) => row.textContent);
  assert.match(ghana, /NO CLEAR CHANGE/);
  assert.match(ghana, /\+?±0% on the day before, but could be −\d+% to \+\d+%/);
  assert.match(kimberley, /GROWING/);
  assert.match(kimberley, /Western Australia, Australia/);
  assert.match(kimberley, /\+300% on the day before/);
  assert.match(kimberley, /440 MW per satellite pass/);
  assert.match(nsw, /NEW/);
  assert.equal(areaRows()[0].querySelectorAll('.spark i').length, 14);
});

test('each goal shows its count, from the whole world', () => {
  assert.equal(count('world'), '133 areas');
  assert.equal(count('growing'), '132 areas');
  assert.equal(count('cameras'), '1 area');
  assert.equal(count('near'), 'choose a place');
  assert.equal(count('attention'), '3 fires');
  assert.equal(count('assets'), '1 fire');
  assert.equal(count('watched'), '2 areas · 1 fire');
});

test('"Show more" brings the rest of the list', async () => {
  assert.equal($('more-areas').hidden, false);
  assert.equal(text('more-areas'), 'Show 33 more');
  $('more-areas').click();
  await listed(() => areaRows().length === 133, 'the whole list');
  assert.equal($('more-areas').hidden, true);
});

test('names from outside are shown as text, never run as markup', () => {
  const ghana = rowNamed(/Kintampo/);
  assert.equal(ghana.querySelector('.name b'), null);
  assert.match(ghana.querySelector('.name').textContent, /^<b>Kintampo<\/b>, /);
});

test('"Growing now" asks for new, relit and growing fires, biggest gain first', async () => {
  goal('growing').click();
  await listed(
    () => /new, burning again or growing/.test(text('areas-summary')),
    'the list',
  );
  const asked = new URL(lastRequest('/api/fire-watch?'), 'http://x')
    .searchParams;
  assert.equal(asked.get('status'), 'new,back,growing');
  assert.equal(asked.get('sort'), 'change');
  assert.match(names()[0], /Western Australia/);
  assert.match(location.search, /goal=growing/);
});

test('a filter searches every fire, not the ones on screen', async () => {
  goal('world').click();
  await listed(() => areaRows().length === 100, 'the worldwide list');
  assert.deepEqual(
    [...$('country').options].map((entry) => entry.textContent),
    ['All countries', 'Australia (2)', 'Brazil (130)', 'Ghana (1)'],
  );
  choose('country', 'Australia');
  await listed(() => areaRows().length === 2, 'the Australian fires');
  assert.equal(
    text('areas-summary'),
    '2 fire areas burning · Australia · most powerful first',
  );
  choose('power', '100');
  await listed(() => areaRows().length === 1, 'the strong one');
  assert.equal(text('refine-count'), '(2 active)');
  assert.match(location.search, /co=Australia&mw=100/);
  $('clear').click();
  await listed(() => areaRows().length === 100, 'every fire again');
  // Typing waits for a pause, then searches town and region names.
  $('q').value = 'new south';
  $('q').dispatchEvent(new Event('input'));
  await listed(() => areaRows().length === 1, 'the search');
  assert.match(names()[0], /New South Wales/);
  $('clear').click();
  await listed(() => areaRows().length === 100, 'every fire again');
});

test('Download CSV saves every matching fire, not just the page', async () => {
  goal('world').click();
  await listed(() => areaRows().length === 100, 'the worldwide list');
  const clicked = [];
  const { click } = HTMLAnchorElement.prototype;
  HTMLAnchorElement.prototype.click = function record() {
    clicked.push(this.getAttribute('href'));
  };
  try {
    $('download').click();
  } finally {
    HTMLAnchorElement.prototype.click = click;
  }
  assert.equal(clicked.length, 1);
  assert.match(clicked[0], /format=csv/);
  const csv = await (await fetch(clicked[0])).text();
  const total = Number(text('areas-summary').match(/^[\d,]+/)[0]);
  assert.equal(csv.trim().split('\r\n').length, total + 1);
  assert.match(text('flash'), new RegExp(`Saving ${total} fire areas`));
});

test('opening a fire shows its change with the uncertainty, its week, and the weather', async () => {
  const detail = open(rowNamed(/Western Australia/));
  assert.match(
    detail.textContent,
    /440 MWFire power per satellite pass, latest day and night/,
  );
  assert.match(detail.textContent, /110 MWThe same passes one day earlier/);
  assert.match(
    detail.textContent,
    /\+300%Change\. The true value is likely between \+\d+% and \+\d+%/,
  );
  assert.match(
    detail.textContent,
    /Latest pass: NOAA-21, 2026-12-20 \d\d:\d\d UTC/,
  );
  assert.match(detail.textContent, /not a confirmed wildfire/);
  // The chart: one slot per half day, described in words, with its numbers.
  assert.equal(detail.querySelectorAll('.week-bars .slot').length, 14);
  assert.match(
    detail.querySelector('.week-plot').getAttribute('aria-label'),
    /Afternoon passes: .*200, 800\./,
  );
  assert.equal(detail.querySelectorAll('.week-table td').length, 28);
  assert.match(
    detail.querySelector('.week-table').textContent,
    /Sun 20 Dec, afternoon passes800 MW$/,
  );
  await settle(() => /Very high/.test(detail.textContent), 'the weather');
  assert.match(
    detail.textContent,
    /Rising \+45%: worst hour ahead 58 of 100, against 40/,
  );
  assert.match(
    detail.textContent,
    /From NOAA’s worldwide forecast of 12:00 UTC.*not a forecast of the fire/,
  );
  await settle(
    () => /No live public camera is in reach/.test(detail.textContent),
    'the camera answer',
  );
});

test('live cameras: a dead one says so instead of showing a stand-in picture', async () => {
  const nsw = rowNamed(/New South Wales/);
  assert.match(nsw.textContent, /2 live public cameras in reach/);
  assert.match(
    nsw.textContent,
    /Official: Watch and Act · Bush Fire · Out of control · 850 ha · NSW Rural Fire Service/,
  );
  const detail = open(nsw);
  assert.match(
    detail.textContent,
    /BELLS LINE OF ROAD \(\d+ km from the satellite centre\).*updated 60 min ago/,
  );
  await settle(
    () =>
      detail.querySelectorAll('figure.cam').length === 2 &&
      /not answering right now/.test(detail.textContent),
    'the cameras',
  );
  const [dead, live] = [...detail.querySelectorAll('figure.cam')].sort(
    (a, b) =>
      a.textContent.includes('Bells')
        ? -1
        : b.textContent.includes('Bells')
          ? 1
          : 0,
  );
  assert.match(dead.textContent, /not answering right now/);
  assert.equal(dead.querySelector('button').hidden, true);
  assert.equal(dead.querySelector('img').getAttribute('src'), null);
  await settle(
    () => live.querySelector('img').getAttribute('src'),
    'the live picture',
  );
  assert.match(
    live.textContent,
    /Great Western Hwy at Katoomba · 13 km away · road or public camera · Live Traffic NSW · taken 4 min ago$/,
  );
  assert.match(detail.textContent, /Live pictures, not video/);
});

test('a camera picture says when it is too old to be live', async () => {
  const live = [...document.querySelectorAll('figure.cam')].find((figure) =>
    figure.textContent.includes('Katoomba'),
  );
  pictureAgeMs = 3 * HOUR;
  const refresh = intervals.findLast((entry) => entry.ms === 10_000).callback;
  const asked = () =>
    requests.filter((url) => url.includes('/frame/nsw-1')).length;
  const before = asked();
  refresh();
  refresh();
  assert.equal(asked(), before, 'a picture in the list waits for the third');
  refresh();
  await settle(
    () => / · old picture, taken 3 h ago$/.test(live.textContent),
    'the warning',
  );
  assert.equal(
    live.querySelector('figcaption .old').textContent.length > 0,
    true,
  );

  // Filling the screen brings a new one at once, and then every ten seconds.
  live.querySelector('img').dispatchEvent(new Event('load'));
  live.querySelector('button').click();
  assert.equal(live.classList.contains('large'), true);
  assert.equal(asked(), before + 2);
  refresh();
  assert.equal(asked(), before + 3);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  assert.equal(live.classList.contains('large'), false);

  // Nobody looks at the pictures of a fire that is closed.
  live.closest('details').open = false;
  refresh();
  refresh();
  refresh();
  assert.equal(asked(), before + 3);
  live.closest('details').open = true;
  pictureAgeMs = 4 * 60_000;
});

test('"View from space" draws the detections on the satellite frame', async () => {
  const detail = rowNamed(/Western Australia/).querySelector('.detail');
  button(detail, 'View from space').click();
  await settle(
    () => detail.querySelector('.sat svg circle'),
    'the detection dots',
  );
  assert.equal(detail.querySelectorAll('.sat svg circle').length, 80);
  assert.equal(detail.querySelectorAll('.sat svg circle.recent').length, 40);
  assert.match(
    detail.querySelector('.loc > .sat img').getAttribute('src'),
    /^https:\/\/gibs\.earthdata\.nasa\.gov\//,
  );
  const orbit = detail.querySelector('.orbit');
  assert.match(
    orbit.textContent,
    /Watch from orbit: Himawari, every 10 minutes/,
  );
  assert.equal(orbit.querySelectorAll('ellipse.ring').length, 1);
  // It is night there, so the loop goes to the infrared view by itself.
  await settle(
    () => orbit.querySelector('.sat img').getAttribute('src'),
    'the loop from orbit',
  );
  assert.equal(orbit.querySelector('select').value, 'heat');
  assert.match(
    orbit.textContent,
    /frame 18 of 18\. It is dark there now, so this is the infrared view\. Warm ground is dark.*The ring marks the fire/,
  );
  // Asked for the daylight view anyway, it says why there is nothing.
  orbit.querySelector('select').value = 'visible';
  orbit.querySelector('select').dispatchEvent(new Event('change'));
  await settle(
    () => /has no daylight frame here/.test(orbit.textContent),
    'the explanation',
  );
  assert.equal(orbit.querySelector('select').value, 'visible');
  assert.doesNotMatch(
    detail.textContent,
    /ALERTCalifornia/,
    'no Californian cameras in Australia',
  );
});

test('a link to one fire opens that fire', async () => {
  const row = rowNamed(/Western Australia/);
  let copied = '';
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (value) => void (copied = value) },
  });
  button(row.querySelector('.detail'), 'Copy link to this fire').click();
  await settle(() => copied, 'the link');
  const link = new URL(copied);
  assert.equal(link.searchParams.get('goal'), 'near');
  assert.equal(link.searchParams.get('r'), '25');
  assert.equal(link.hash, `#${row.dataset.id}`);
  const answer = await (
    await fetch(
      `/api/fire-watch?lat=${link.searchParams.get('lat')}&lon=${link.searchParams.get('lon')}&r=25&quiet=1`,
    )
  ).json();
  assert.deepEqual(
    answer.areas.map((entry) => entry.id),
    [row.dataset.id],
  );
});

test('newer data never pulls the list out from under an open fire', async () => {
  const to = TODAY + DAY + 4 * HOUR;
  mock.timers.setTime(to + 3 * HOUR);
  delivery = {
    ...delivery,
    at: 2,
    fires: detections(
      to,
      pass(NSW, passTime(TODAY + DAY, NSW.lon, 'night'), 200),
    ),
  };
  await fireWatch.api.refresh();
  const reading = rowNamed(/Western Australia/);
  const space = reading.querySelector('.loc');
  assert.ok(space, 'the satellite view is open');
  const asked = requests.length;
  fiveMinutes();
  await settle(
    () =>
      /newer data is ready/.test(text('status')) &&
      requests.slice(asked).some((url) => url.startsWith('/api/fire-alerts')),
    'the offer',
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertSameNode(rowNamed(/Western Australia/), reading, 'the open row');
  assertSameNode(reading.querySelector('.loc'), space, 'its satellite view');
  document.querySelector('#status button').click();
  assert.doesNotMatch(text('status'), /newer data is ready/);
  assert.ok(rowNamed(/Western Australia/) !== reading, 'updated once asked');
  assert.equal(
    rowNamed(/Western Australia/).querySelector('details').open,
    true,
  );
  assert.match(
    rowNamed(/New South Wales/).textContent,
    /Seen again since you opened this page/,
  );
});

test('following fires: found under a new name, kept when quiet, honest when gone', async () => {
  assert.equal(
    $('watch-alert').hidden,
    true,
    'an old watchlist raises no false alarm',
  );
  goal('watched').click();
  await listed(() => areaRows().length === 2, 'the watchlist');
  const [quiet, gone] = areaRows();
  assert.match(quiet.textContent, /QUIET/);
  assert.match(quiet.textContent, /California/);
  assert.match(
    gone.textContent,
    /Old fire in Nigeria.*No heat seen here for two days/,
  );
  button(gone, 'Stop following').click();
  await listed(() => areaRows().length === 1, 'the shorter watchlist');
  assert.equal(
    JSON.parse(localStorage.getItem('gev.fire-watch.areas')).length,
    1,
  );
});

test('a followed fire that is seen again raises an alert, anywhere on the page', async () => {
  goal('world').click();
  await listed(worldwide, 'the worldwide list');
  const nsw = rowNamed(/New South Wales/);
  button(open(nsw), 'Watch').click();
  assert.equal(nsw.querySelector('.star').hidden, false);
  await settle(() => requests.at(-1).includes('watch='), 'the follow request');
  goal('attention').click(); // the person looks at something else

  const to = TODAY + DAY + 9 * HOUR;
  mock.timers.setTime(to + 3 * HOUR);
  delivery = {
    ...delivery,
    at: 3,
    fires: detections(to, [
      ...pass(NSW, passTime(TODAY + DAY, NSW.lon, 'night'), 200),
      ...pass(NSW, passTime(TODAY + DAY, NSW.lon, 'day'), 900),
    ]),
  };
  await fireWatch.api.refresh();
  fiveMinutes();
  await settle(() => !$('watch-alert').hidden, 'the alert');
  // The Californian fire went out of the two-day window in the meantime.
  assert.match(
    text('watch-alert'),
    /^2 of the fires you follow have news: Lassen fire \(no heat seen for two days\), .*New South Wales, Australia \(seen again, now “Growing”\)/,
  );
  assert.equal(document.title, '(2) Wildfire Watch');
  button($('watch-alert'), 'Mark as seen').click();
  assert.equal($('watch-alert').hidden, true);
  assert.equal(document.title, 'Wildfire Watch');
});

test('the US incident list: refine by state, clear', () => {
  assert.equal($('areas-section').hidden, true);
  assert.equal($('incidents-section').hidden, false);
  assert.deepEqual(
    incidentRows().map((row) => row.dataset.id),
    ['park', 'smith', 'evil'],
  );
  const state = $('state');
  assert.equal(state.closest('label').hidden, false);
  assert.equal($('country').closest('label').hidden, true);
  choose('state', 'OR');
  assert.match(text('summary'), /^1 of 3 active US incidents · Oregon/);
  assert.equal(text('refine-count'), '(1 active)');
  $('clear').click();
  assert.equal(incidentRows().length, 3);
});

test('an incident says when it was reported and what satellites see', () => {
  const [park, smith] = incidentRows();
  // The clock of this test has moved on since the list was made.
  const later = (Date.now() - NOW) / HOUR;
  assert.ok(park.textContent.includes(`reported ${later + 2} h ago`));
  assert.ok(
    park.textContent.includes(
      `satellites saw heat inside it ${later + 3} h ago`,
    ),
  );
  assert.match(smith.textContent, /no heat seen by satellite in 48 h/);
});

test('records nobody updates any more appear only when asked for', () => {
  assert.equal(text('summary'), '3 active US incidents · highest risk first');
  assert.equal(text('old-count'), ' (1)');
  const box = $('old');
  assert.equal(box.closest('label').hidden, false);
  box.checked = true;
  box.dispatchEvent(new Event('change'));
  assert.equal(incidentRows().length, 4);
  assert.match(text('summary'), /^4 US incidents · old records included/);
  assert.match(location.search, /old=1/);
  const old = incidentRows().find((row) => row.dataset.id === 'last-spring');
  assert.match(old.textContent, /prescribed burn/);
  assert.match(old.textContent, /last reported 23\d days ago/);
  $('clear').click();
  assert.equal(incidentRows().length, 3);
  assert.equal(box.checked, false);
});

test('an answer without wind, as after a restart, is asked for again soon, once', async () => {
  const { conditions } = RISK;
  const { setTimeout: wait } = globalThis;
  const soon = [];
  globalThis.setTimeout = (callback, ms, ...rest) =>
    ms === 35_000 ? soon.push(callback) : wait(callback, ms, ...rest);
  const asked = () =>
    requests.filter((url) => url.startsWith('/api/fire-risk')).length;
  try {
    RISK.conditions = { ...conditions, wind: { status: 'unavailable' } };
    fiveMinutes();
    await settle(
      () => /wind data unavailable/.test(text('status')),
      'the answer without wind',
    );
    assert.equal(soon.length, 1);
    // Still nothing: no more hurry until the next round.
    const before = asked();
    await soon[0]();
    assert.equal(asked(), before + 1);
    assert.equal(soon.length, 1);
    fiveMinutes();
    await settle(() => soon.length === 2, 'the next round');
    RISK.conditions = conditions;
    await soon[1]();
    assert.doesNotMatch(text('status'), /wind data unavailable/);
    assert.equal(soon.length, 2);
  } finally {
    globalThis.setTimeout = wait;
    RISK.conditions = conditions;
  }
});

test('incident names are shown as text, and opening one explains the score', () => {
  const evil = incidentRows().find((row) => row.dataset.id === 'evil');
  assert.equal(evil.querySelector('img'), null);
  assert.equal(globalThis.__pwned, undefined);
  const park = incidentRows().find((row) => row.dataset.id === 'park');
  const detail = open(park);
  assert.match(detail.textContent, /Why this score/);
  assert.match(
    detail.textContent,
    /2 datacenter or dam sites within 25 km · nearest 9\.4 km · 1 downwind/,
  );
  button(detail, 'Watch').click();
  assert.deepEqual(
    JSON.parse(localStorage.getItem('gev.fire-watch.watched')).sort(),
    ['park', 'smith'],
  );
});

test('an open incident, and the keyboard, survive answers that arrive meanwhile', async () => {
  const park = incidentRows().find((row) => row.dataset.id === 'park');
  assert.equal(park.querySelector('details').open, true);
  const smith = incidentRows().find((row) => row.dataset.id === 'smith');
  smith.querySelector('summary').focus();
  const asked = requests.length;
  fiveMinutes();
  await settle(
    () =>
      requests.slice(asked).some((url) => url.startsWith('/api/fire-alerts')),
    'the refresh',
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertSameNode(
    incidentRows().find((row) => row.dataset.id === 'park'),
    park,
  );
  assert.equal(document.activeElement.closest('li').dataset.id, 'smith');
});

test('near a place: its fire weather, its fires, and what to try when there are none', async () => {
  goal('near').click();
  $('place-input').value = 'Redding';
  $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await listed(
    () => /Redding, California, United States/.test(text('summary')),
    'the town',
  );
  assert.match(
    text('place-choices'),
    /Other matches:Redding, Scotland, United Kingdom/,
  );
  await settle(() => /Very high/.test(text('weather')), 'the weather card');
  assert.match(
    text('weather'),
    /Rising \+45%: worst hour ahead 58 of 100, against 40/,
  );
  assert.match(text('weather'), /not an official fire-danger rating/);
  assert.equal($('incidents-section').hidden, false);
  assert.match(
    text('areas-empty'),
    /No satellite has seen fire within 100 km in the last two days\. Try 250 km/,
  );

  $('place-input').value = 'Nowhere Junction';
  $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(() => /No town called/.test(text('place-note')), 'no such town');
  assert.match(text('summary'), /Redding/, 'and the last place stays');

  $('place-input').value = '-17.96, 122.24';
  $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  choose('radius', '25');
  await listed(
    () => /within 25 km .*Try 50 km/.test(text('areas-empty')),
    'nothing close',
  );
  choose('radius', '50');
  await listed(() => areaRows().length === 1, 'the quiet fire further out');
  assert.match(
    text('areas-summary'),
    /^1 fire area within 50 km of -17\.960, 122\.240/,
  );
  assert.match(
    areaRows()[0].textContent,
    /QUIET.*Last seen \d+ h ago.*39 km away/,
  );
  assert.equal(count('near'), '1 area');
});

test('near a place: the live cameras there, even where nothing burns', async () => {
  goal('near').click();
  $('place-input').value = '59.4, 24.7';
  $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  const box = $('place-cams');
  await settle(() => /59\.400, 24\.700/.test(box.textContent), 'the place');
  assert.equal(box.hidden, false);
  assert.equal(box.textContent, 'Live cameras near 59.400, 24.700');
  assert.equal(box.querySelector('figure'), null, 'none until it is opened');

  box.open = true;
  box.dispatchEvent(new Event('toggle'));
  await settle(
    () => box.querySelectorAll('figure').length === 4,
    'the cameras',
  );
  assert.match(box.textContent, /those pointing at 59\.400, 24\.700 first/);
  button(box, 'Show 8 more').click();
  await settle(() => box.querySelectorAll('figure').length === 12, 'the rest');
  assert.match(box.textContent, /2 more in reach are on the 3D map\./);
  assert.equal(button(box, 'Show 8 more'), undefined);

  // Another place starts afresh, and says so when it has none.
  $('place-input').value = '-17.96, 122.24';
  $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(() => /-17\.960, 122\.240/.test(box.textContent), 'the next');
  assert.equal(box.open, false);
  box.open = true;
  box.dispatchEvent(new Event('toggle'));
  await settle(() => /No live public camera/.test(box.textContent), 'none');
  assert.doesNotMatch(box.textContent, /View from space/);
  goal('world').click();
  assert.equal(box.hidden, true);
});

test('"Watch live" lists the fires with a live public camera in reach', async () => {
  goal('cameras').click();
  await listed(() => areaRows().length === 1, 'the camera list');
  assert.match(names()[0], /New South Wales/);
  assert.match(
    text('areas-summary'),
    /^1 fire area with a live public camera in reach/,
  );
});

test('when the fire list fails the page says so, keeps working, and recovers', async () => {
  fireListDown = true;
  goal('growing').click();
  await settle(() => !$('areas-empty').hidden, 'the message');
  assert.match(
    text('areas-empty'),
    /Worldwide satellite fires are unavailable/,
  );
  assert.equal(
    areaRows().length,
    0,
    'the previous answer is not passed off as this one',
  );
  goal('attention').click();
  assert.equal(incidentRows().length, 3);
  fireListDown = false;
  goal('world').click();
  await listed(worldwide, 'the list again');
  assert.ok(areaRows().length > 0);
  assert.equal($('areas-empty').hidden, true);
});

test('a state or a country is a list of its fires, not a distance from a point', async () => {
  const offered = async (name) => {
    goal('near').click();
    $('place-input').value = name;
    $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
    await settle(
      () => /is a whole \w[\w ]*, not one place/.test(text('place-note')),
      'the question back',
    );
    return $('place-choices').querySelector('button');
  };
  const state = await offered('western australia');
  assert.equal(state.textContent, 'All fires in Western Australia, Australia');
  state.click();
  await listed(
    () => /q=Western\+Australia&co=Australia/.test(location.search),
    'the state',
  );
  const query = new URL(lastRequest('/api/fire-watch'), location.href)
    .searchParams;
  assert.equal(query.get('country'), 'Australia');
  assert.equal(query.get('q'), 'Western Australia');
  assert.equal(query.has('lat'), false);

  (await offered('brasil')).click();
  await listed(() => /[?&]co=Brazil$/.test(location.search), 'the country');
  assert.equal($('q').value, '');
  $('clear').click();
  await listed(() => !/co=/.test(location.search), 'the whole world again');
});

test('the list says what the weather over each fire will be, and can lead with the worst', async () => {
  goal('world').click();
  await listed(worldwide, 'every fire');
  choose('sort', 'weather');
  await listed(
    () => /most dangerous weather ahead first/.test(text('areas-summary')),
    'the new order',
  );
  assert.match(lastRequest('/api/fire-watch'), /sort=weather/);
  const [first] = $('areas').children;
  assert.match(first.textContent, /Australia/);
  assert.match(
    first.querySelector('.wx-line').textContent,
    /^Fire weather next 24 h: Very high, rising \+45%$/,
  );
  assert.match(
    rowNamed(/Kintampo/).querySelector('.wx-line').textContent,
    /: Low, rising/,
  );
});

test('without a forecast the page says so and what happens next', async () => {
  forecast.version = null;
  goal('near').click();
  $('place-input').value = 'Paradise, California';
  $('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(
    () => /No forecast to show yet.*tries again/.test(text('weather')),
    'the explanation',
  );
  forecast.version = 'two';
});

test('when the server has signed the person out, the page says so and leads back', async () => {
  assert.equal($('signed-out').hidden, true);
  signedOut = true;
  goal('growing').click();
  await settle(() => !$('signed-out').hidden, 'the notice');
  assert.match(text('signed-out'), /You are signed out\. Sign in again/);
  assert.equal(
    $('signed-out').querySelector('a').getAttribute('href'),
    `/login?next=${encodeURIComponent(location.pathname + location.search)}`,
  );
  signedOut = false;
});
