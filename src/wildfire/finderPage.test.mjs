// The finder page end to end over happy-dom: the real markup from the server
// route, the real page script, and a fake fetch standing in for the APIs.
import '../testSupport/registerDom.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { WILDFIRE_PAGE_HTML } from '../../server/providers/wildfirePage.js';
import { RISK_BANDS } from './risk.js';

const NOW = Date.now();
const H = 3_600_000;
const DAY = 24 * H;

const band = (id) => RISK_BANDS.find((entry) => entry.id === id);
const zone = (fields) => ({
  bandLabel: band(fields.band).label,
  bandColour: band(fields.band).colour,
  ageHours: 3,
  riskVersion: '1.0.0',
  confidence: 'medium',
  flags: [],
  components: { hazard: 40, exposure: 10, wind: 45, recency: 85 },
  ...fields,
});

const PAYLOAD = {
  generatedAt: NOW - 180_000,
  riskVersion: '1.0.0',
  bands: RISK_BANDS.map(({ id, label, min, colour }) => ({ id, label, min, colour })),
  counts: { scored: 3, returned: 3, truncated: false },
  conditions: { perimeters: { status: 'ok', fetchedAt: NOW - 120_000 }, wind: { status: 'ok' } },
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
      exposureDetail: { withinRadius: 0, downwind: 0, nearestKm: null },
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
      exposureDetail: { withinRadius: 0, downwind: 0, nearestKm: null },
      reasons: ['no acute signal in the current record'],
    }),
  ],
};

const area = (id, lat, lon, fields) => ({
  id,
  centroid: { lat, lon },
  bounds: { south: lat - 0.1, north: lat + 0.1, west: lon - 0.1, east: lon + 0.1 },
  frpPrev: 1000,
  detectionsPrev: 40,
  peakFrp: 300,
  cells24: 6,
  cellsPrev: 4,
  spreadChangePct: 50,
  firstSeen: NOW - 40 * H,
  lastSeen: NOW - 3 * H,
  timeline: Array.from({ length: 16 }, (_, i) => [i % 4 ? 0 : 10, i % 4 ? 0 : i * 20]),
  ...fields,
});

// The fire-watch answer; `detections` lets a later refresh show growth.
let kimberleyDetections = 154;
const areas = () => [
  area('fa_kimberley', -18.07, 123.0, {
    frp24: 11179,
    detections24: kimberleyDetections,
    status: 'growing',
    changePct: 937,
    place: { label: 'Western Australia, Australia', country: 'Australia' },
  }),
  area('fa_sudan', 6.95, 27.7, {
    frp24: 9169,
    detections24: 483,
    status: 'easing',
    changePct: -40,
    place: { label: '<b>Western Bahr el Ghazal</b>, S. Sudan', country: 'S. Sudan' },
  }),
  area('fa_nsw', -33.2, 150.4, {
    frp24: 50,
    detections24: 4,
    status: 'new',
    changePct: null,
    firstSeen: NOW - 5 * H,
    place: { label: 'New South Wales, Australia', country: 'Australia' },
  }),
];

function distance(a, b) {
  const r = Math.PI / 180;
  const s =
    Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

const requests = [];
globalThis.fetch = async (input) => {
  const url = String(input);
  requests.push(url);
  const reply = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  if (url.startsWith('/api/fire-risk')) return reply(PAYLOAD);
  if (url.startsWith('/api/fire-watch/area')) {
    const id = new URL(url, 'http://x').searchParams.get('id');
    const found = areas().find((entry) => entry.id === id);
    return found
      ? reply({ area: { ...found, points: [[found.centroid.lat, found.centroid.lon, 120, NOW - H]] } })
      : reply({ error: 'unknown_area' }, 404);
  }
  if (url.startsWith('/api/fire-watch')) {
    const params = new URL(url, 'http://x').searchParams;
    let list = areas();
    if (params.has('lat')) {
      const point = { lat: Number(params.get('lat')), lon: Number(params.get('lon')) };
      list = list.filter((entry) => distance(point, entry.centroid) <= Number(params.get('r')));
    }
    return reply({
      generatedAt: NOW - 60_000,
      source: { mode: 'public', fetchedAt: NOW - 600_000, stale: false },
      counts: { areas: 3, matched: list.length, returned: list.length },
      areas: list,
    });
  }
  if (url.startsWith('/api/fire-alerts'))
    return reply({
      sources: [{ id: 'nsw-rfs', ok: true }],
      incidents: [
        {
          id: 'nsw-rfs:1',
          agency: 'NSW Rural Fire Service',
          title: 'BELLS LINE OF ROAD',
          alertLevel: 'Watch and Act',
          status: 'Out of control',
          sizeHa: 850,
          updated: '6 Dec 2026 09:11',
          lat: -33.21,
          lon: 150.41,
          link: 'https://www.rfs.nsw.gov.au/fire-information/fires-near-me',
        },
      ],
    });
  if (url.startsWith('/api/cctv/sources'))
    return reply({
      sources: [
        { id: 'nsw-1', name: 'Great Western Hwy at Katoomba', lat: -33.3, lon: 150.35, feedType: 'image', credit: 'Live Traffic NSW' },
        { id: 'far-away', name: 'Tallinn', lat: 59.4, lon: 24.7, feedType: 'image' },
      ],
    });
  if (url.startsWith('https://cameras.alertcalifornia.org')) return reply({ features: [] });
  if (url.startsWith('/api/fire-weather'))
    return reply({
      status: 'ready',
      assessment: {
        danger: 'very_high',
        peak_24h: { time: '2026-08-14T22:00:00.000Z', ffwi: 58.3 },
        red_flag_hours_24h: 3,
        drivers: ['humidity down to 11%', 'wind 38 km/h'],
        trend: { direction: 'rising', changePct: 45, pastPeakFfwi: 40, nextPeakFfwi: 58 },
      },
    });
  if (url.startsWith('/api/geocode'))
    return reply({
      status: 'ok',
      results: [
        {
          geometry: { location: { lat: 40.5865, lng: -122.3917 } },
          formatted_address: 'Redding, Shasta County, California, United States',
        },
        {
          geometry: { location: { lat: 38.1, lng: -122.1 } },
          formatted_address: 'Redding Street, Somewhere, California, United States',
        },
      ],
    });
  return reply({ error: 'not found' }, 404);
};
// The page refreshes on an interval; the test keeps the callbacks and runs the
// five-minute refresh itself (the first interval the page registers).
const intervals = [];
globalThis.setInterval = (callback) => {
  intervals.push(callback);
  return intervals.length;
};

document.body.innerHTML = WILDFIRE_PAGE_HTML.slice(
  WILDFIRE_PAGE_HTML.indexOf('<body>') + '<body>'.length,
  WILDFIRE_PAGE_HTML.indexOf('<script type="module"'),
);
history.replaceState(null, '', '/wildfire');
localStorage.setItem('gev.fire-watch.watched', JSON.stringify(['smith']));

async function settle(predicate, label) {
  for (let i = 0; i < 300; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.fail(`timed out waiting for ${label}`);
}

const text = (id) => document.getElementById(id).textContent;
const incidentRows = () => [...document.querySelectorAll('#results li.row')];
const areaRows = () => [...document.querySelectorAll('#areas li.row')];
const goal = (id) => document.querySelector(`[data-goal="${id}"]`);
const count = (id) => document.querySelector(`[data-count="${id}"]`).textContent;

await import('./finderPage.js');
await settle(() => areaRows().length > 0 && incidentRows().length === 0 && text('status').includes('US incidents'), 'the first view');

test('the page opens on live fires worldwide, most active first', () => {
  assert.match(text('status'), /^3 fire areas worldwide from satellites, read 10 min ago · 3 US incidents ranked/);
  assert.deepEqual(areaRows().map((row) => row.dataset.id), ['fa_kimberley', 'fa_sudan', 'fa_nsw']);
  assert.equal(text('areas-summary'), '3 fire areas burning worldwide · most active first');
  assert.equal(document.getElementById('incidents-section').hidden, true);
  const first = areaRows()[0].textContent;
  assert.match(first, /GROWING/);
  assert.match(first, /Western Australia, Australia/);
  assert.match(first, /Growing \+937%/);
  assert.match(first, /11,179 MW in 24 h · 154 detections/);
  assert.equal(areaRows()[0].querySelectorAll('svg.spark rect').length, 16);
});

test('each goal shows its count', () => {
  assert.equal(count('world'), '3 areas');
  assert.equal(count('growing'), '2 areas');
  assert.equal(count('near'), 'choose a place');
  assert.equal(count('attention'), '3 fires');
  assert.equal(count('assets'), '1 fire');
});

test('"Growing now" lists new areas first, then the biggest rise', () => {
  goal('growing').click();
  assert.deepEqual(areaRows().map((row) => row.dataset.id), ['fa_nsw', 'fa_kimberley']);
  assert.match(location.search, /goal=growing/);
  assert.equal(text('areas-summary'), '2 new or growing fire areas · biggest rise first');
});

test('area names from the feed are shown as text, never run as markup', () => {
  goal('world').click();
  const sudan = areaRows().find((row) => row.dataset.id === 'fa_sudan');
  assert.equal(sudan.querySelector('b'), null);
  assert.match(sudan.querySelector('.name').textContent, /<b>Western Bahr el Ghazal<\/b>/);
});

test('opening a fire area: how it is changing, live cameras nearby, watch it', async () => {
  const nsw = areaRows().find((row) => row.dataset.id === 'fa_nsw');
  const details = nsw.querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  const detail = nsw.querySelector('.detail');
  assert.match(detail.textContent, /How it is changing/);
  assert.match(detail.textContent, /New today/);
  assert.match(detail.textContent, /Burning footprint: 6 5-km cells/);
  assert.match(nsw.querySelector('.row-actions a').getAttribute('href'), /^\/#v=2&lat=-33\.2000&lon=150\.4000/);
  await settle(() => detail.querySelector('.cams figure'), 'the nearby camera');
  const camera = detail.querySelector('.cams figure');
  assert.match(camera.textContent, /Great Western Hwy at Katoomba · 12 km/);
  assert.match(camera.querySelector('img').getAttribute('src'), /^\/api\/cctv\/frame\/nsw-1\?t=\d+$/);
  assert.equal(detail.querySelectorAll('.cams figure').length, 1, 'cameras far away are left out');

  const watch = [...detail.querySelectorAll('.row-actions button')].find((button) => button.textContent === 'Watch');
  watch.click();
  const stored = JSON.parse(localStorage.getItem('gev.fire-watch.areas'));
  assert.deepEqual(stored.map((entry) => entry.id), ['fa_nsw']);
  assert.equal(nsw.querySelector('.star').hidden, false);
  details.open = false;
});

test('View from space draws the detections on the satellite frame', async () => {
  const kimberley = areaRows().find((row) => row.dataset.id === 'fa_kimberley');
  const details = kimberley.querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  const space = [...kimberley.querySelectorAll('.row-actions button')].find((button) => button.textContent === 'View from space');
  space.click();
  await settle(() => kimberley.querySelector('.sat svg circle'), 'the detection dots');
  assert.equal(kimberley.querySelectorAll('.sat svg circle.recent').length, 1);
  assert.match(kimberley.querySelector('.loc > .sat img').getAttribute('src'), /^https:\/\/gibs\.earthdata\.nasa\.gov\//);
  // The Kimberley is under Himawari: the 10-minute loop is offered too.
  assert.match(kimberley.querySelector('.orbit').textContent, /Watch from orbit: Himawari, every 10 minutes/);
  details.open = false;
});

test('a watched fire with new detections raises an alert, and Mark as seen clears it', async () => {
  // Watch the Kimberley fire from the worldwide list.
  const kimberley = areaRows().find((row) => row.dataset.id === 'fa_kimberley');
  const details = kimberley.querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  [...kimberley.querySelectorAll('.row-actions button')].find((button) => button.textContent === 'Watch').click();
  details.open = false;
  goal('watched').click();
  await settle(() => areaRows().length === 2, 'the watched list');
  assert.deepEqual(areaRows().map((row) => row.dataset.id).sort(), ['fa_kimberley', 'fa_nsw']);
  assert.equal(document.getElementById('watch-alert').hidden, true);

  // The next five-minute refresh brings 36 more detections.
  kimberleyDetections = 190;
  intervals[0]();
  await settle(() => !document.getElementById('watch-alert').hidden, 'the alert');
  assert.match(text('watch-alert'), /1 watched fire area has new detections: Western Australia, Australia \(\+36\)/);
  assert.equal(document.title, '(1) Wildfire Watch');
  const row = areaRows().find((entry) => entry.dataset.id === 'fa_kimberley');
  assert.match(row.textContent, /\+36 new detections since you opened this page/);
  document.querySelector('#watch-alert button').click();
  assert.equal(document.getElementById('watch-alert').hidden, true);
  assert.equal(document.title, 'Wildfire Watch');
});

test('the US incident list still works: refine by state, Clear', () => {
  goal('attention').click();
  assert.equal(document.getElementById('areas-section').hidden, true);
  assert.equal(document.getElementById('incidents-section').hidden, false);
  assert.deepEqual(incidentRows().map((row) => row.dataset.id), ['park', 'smith', 'evil']);
  const state = document.getElementById('state');
  assert.equal(state.closest('label').hidden, false);
  assert.equal(document.getElementById('country').closest('label').hidden, true);
  state.value = 'OR';
  state.dispatchEvent(new Event('change'));
  assert.match(text('summary'), /^1 of 3 fires · Oregon/);
  assert.equal(text('refine-count'), '(1 active)');
  document.getElementById('clear').click();
  assert.equal(incidentRows().length, 3);
});

test('incident names are shown as text, and opening one explains the score', () => {
  const evil = incidentRows().find((row) => row.dataset.id === 'evil');
  assert.equal(evil.querySelector('img'), null);
  assert.equal(globalThis.__pwned, undefined);
  const park = incidentRows().find((row) => row.dataset.id === 'park');
  const details = park.querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  const detail = park.querySelector('.detail').textContent;
  assert.match(detail, /Why this score/);
  assert.match(detail, /2 datacenter or dam sites within 25 km · nearest 9\.4 km · 1 downwind/);
  const watch = [...park.querySelectorAll('.row-actions button')].find((button) => button.textContent === 'Watch');
  watch.click();
  assert.deepEqual(JSON.parse(localStorage.getItem('gev.fire-watch.watched')).sort(), ['park', 'smith']);
});

test('a background refresh never pulls the list out from under an open fire', async () => {
  const before = incidentRows().length;
  document.dispatchEvent(new Event('visibilitychange'));
  await settle(() => /newer data is ready/.test(text('status')), 'the deferred refresh');
  assert.equal(incidentRows().length, before);
  document.querySelector('#status button').click();
  assert.doesNotMatch(text('status'), /newer data is ready/);
});

test('near a place: fire weather with its trend, nearby fire areas and US incidents', async () => {
  goal('near').click();
  const input = document.getElementById('place-input');
  input.value = 'Redding';
  document.getElementById('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(() => /Redding, Shasta County, California/.test(text('summary')), 'the geocoded place');
  assert.match(text('place-choices'), /Other matches:Redding Street/);
  await settle(() => /Very high/.test(text('weather')), 'the weather card');
  assert.match(text('weather'), /Rising \(\+45%\): worst hour ahead 58 vs 40 in the last 24 h\./);
  assert.equal(document.getElementById('areas-section').hidden, false);
  assert.equal(document.getElementById('incidents-section').hidden, false);
  assert.match(text('areas-summary'), /^0 fire areas within 100 km of Redding/);
  assert.match(text('areas-empty'), /No satellite fire detection within 100 km/);

  input.value = '-33.25, 150.45';
  document.getElementById('place-form').dispatchEvent(new Event('submit', { cancelable: true }));
  await settle(() => areaRows().some((row) => row.dataset.id === 'fa_nsw'), 'the coordinates search');
  assert.match(text('areas-summary'), /^1 fire area within 100 km of -33\.250, 150\.450/);
});

test('Download CSV saves the fire areas on screen', async () => {
  let saved = null;
  URL.createObjectURL = (blob) => {
    saved = blob;
    return 'blob:test';
  };
  URL.revokeObjectURL = () => {};
  goal('world').click();
  await settle(() => areaRows().length === 3, 'the worldwide list');
  document.getElementById('download').click();
  const csv = await saved.text();
  assert.match(csv, /^﻿?rank,place,country,status,change_pct/);
  assert.equal(csv.trim().split('\r\n').length, 4);
  assert.match(text('flash'), /Saved 3 fire areas/);
});

test('"Watch live" lists fire areas that have a public camera in reach', async () => {
  goal('cameras').click();
  await settle(() => areaRows().length === 1, 'the camera list');
  assert.equal(areaRows()[0].dataset.id, 'fa_nsw');
  assert.match(text('areas-summary'), /^1 fire area with a public camera within 60 km/);
  assert.match(areaRows()[0].textContent, /1 public camera within 60 km: watch it live/);
});

test('a fire area shows the official alert and, when opened, its outlook', async () => {
  const nsw = areaRows().find((row) => row.dataset.id === 'fa_nsw');
  assert.match(nsw.textContent, /Official: Watch and Act · Out of control · 850 ha · NSW Rural Fire Service/);
  const details = nsw.querySelector('details');
  details.open = true;
  details.dispatchEvent(new Event('toggle'));
  const detail = nsw.querySelector('.detail');
  assert.match(detail.textContent, /What the fire service says/);
  assert.match(detail.querySelector('a[href^="https://www.rfs.nsw.gov.au"]').textContent, /Official incident information/);
  await settle(() => detail.querySelector('.outlook')?.dataset.outlook, 'the outlook');
  // New fire + rising fire weather (+45%) → likely to intensify.
  assert.equal(detail.querySelector('.outlook').dataset.outlook, 'intensify');
  assert.match(detail.querySelector('.outlook').textContent, /Likely to intensify.*rising \(\+45%\)/s);
  details.open = false;
});
