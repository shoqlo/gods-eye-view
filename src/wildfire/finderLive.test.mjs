import assert from 'node:assert/strict';
import test from 'node:test';
import {
  describeFireWeather,
  describeWeatherTrend,
  officialNear,
  officialText,
} from './finder.js';

const GRAFTON = { lat: -29.5422, lon: 152.9465 };
const KIMBERLEY = { lat: -18.07, lon: 123.0 };
const RFS = [
  {
    title: 'AYRES RD, CLIFDEN',
    lat: -29.5418,
    lon: 152.9466,
    alertLevel: 'Advice',
    type: 'Bush Fire',
    status: 'Being controlled',
    sizeHa: 139,
    agency: 'NSW Rural Fire Service',
  },
  {
    title: 'Far away',
    lat: -35,
    lon: 149,
    alertLevel: 'Not Applicable',
    type: 'Hazard Reduction',
    status: 'Under control',
    sizeHa: null,
    agency: 'NSW Rural Fire Service',
  },
  { title: 'no position', lat: null, lon: 1 },
];

test('the official incident at a fire area is found and described', () => {
  const match = officialNear(GRAFTON, RFS);
  assert.equal(match.incident.title, 'AYRES RD, CLIFDEN');
  assert.ok(match.km < 1);
  assert.equal(officialNear(KIMBERLEY, RFS), null);
  assert.equal(officialNear(null, RFS), null);
  assert.equal(
    officialText(match.incident),
    'Advice · Bush Fire · Being controlled · 139 ha · NSW Rural Fire Service',
  );
  // A planned burn says so, rather than reading as a wildfire.
  assert.equal(
    officialText(RFS[1]),
    'Hazard Reduction · Under control · NSW Rural Fire Service',
  );
});

test('fire weather is described as weather, with its change in numbers', () => {
  const assessment = {
    danger: 'very_high',
    peak_24h: { time: '2026-08-14T22:00:00.000Z', ffwi: 58.3 },
    red_flag_hours_24h: 3,
    drivers: ['humidity down to 11%', 'wind 38 km/h'],
    trend: { direction: 'rising', changePct: 45, pastPeakFfwi: 40, nextPeakFfwi: 58 },
  };
  const card = describeFireWeather(assessment);
  assert.equal(card.label, 'Very high');
  assert.equal(card.redFlagHours, 3);
  assert.deepEqual(card.lines, [
    'Worst hour: 22:00 UTC (fire weather index 58 of 100).',
    'Why: humidity down to 11%, wind 38 km/h.',
  ]);
  assert.equal(
    describeWeatherTrend(assessment.trend),
    'Rising +45%: worst hour ahead 58 of 100, against 40 in the last 24 hours.',
  );
  assert.equal(
    describeWeatherTrend({ direction: 'steady', changePct: null, pastPeakFfwi: 0, nextPeakFfwi: 1 }),
    'Steady: worst hour ahead 1 of 100, against 0 in the last 24 hours.',
  );
  assert.equal(describeWeatherTrend(null), '');
  assert.equal(describeWeatherTrend({ direction: 'rising' }), '');
  assert.equal(describeFireWeather(null), null);
});

test('nothing in the finder claims to predict a fire', async () => {
  const { readFile } = await import('node:fs/promises');
  const files = ['finder.js', 'finderPage.js'];
  for (const file of files) {
    const text = await readFile(new URL(file, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /likely to (intensify|grow|ease)|could (flare|reignite)|outlook/i, file);
  }
});
