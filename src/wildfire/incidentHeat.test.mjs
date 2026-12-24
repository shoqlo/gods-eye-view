import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REPORTED_WITHIN_MS,
  heatInPerimeters,
  isActive,
} from './incidentHeat.js';

/** A square of 0.1 degrees with its south-west corner at 40 N, 120 W. */
const square = [
  [
    [-120, 40],
    [-119.9, 40],
    [-119.9, 40.1],
    [-120, 40.1],
    [-120, 40],
  ],
];
const row = { stableId: 'a', polygons: [square] };
const fire = (lat, lon, extra = {}) => ({
  lat,
  lon,
  frp: 5,
  confidence: 'nominal',
  acqDate: '2026-12-24',
  acqTime: '930',
  ...extra,
});

test('heat counts inside a perimeter and just outside its edge', () => {
  const seen = heatInPerimeters(
    [row],
    [
      fire(40.05, -119.95),
      fire(40.05, -119.95, { frp: 80, acqTime: '1015' }),
      fire(40.108, -119.95), // 0.9 km north of the middle of the edge
      fire(40.115, -119.95), // 1.7 km north
      fire(40.05, -119.5), // far off, in the same degree
      fire(-40.05, 119.95), // another continent
      fire(40.05, -119.95, { confidence: 'low', acqTime: '1100' }),
    ],
  );
  assert.deepEqual(seen.get('a'), {
    lastSeenAt: Date.UTC(2026, 11, 24, 10, 15),
    detections: 3,
    strongestMw: 80,
  });
});

test('an incident across a degree line is found from both sides', () => {
  const across = {
    stableId: 'b',
    polygons: [
      [
        [
          [-120.05, 39.95],
          [-119.95, 39.95],
          [-119.95, 40.05],
          [-120.05, 40.05],
        ],
      ],
    ],
  };
  const seen = heatInPerimeters(
    [across],
    [fire(39.96, -120.04), fire(40.04, -119.96)],
  );
  assert.equal(seen.get('b').detections, 2);
});

test('no outline, no heat, no crash', () => {
  assert.equal(
    heatInPerimeters([{ stableId: 'c' }, null], [fire(1, 1)]).size,
    0,
  );
  assert.equal(heatInPerimeters([row], []).size, 0);
});

test('active: reported within a week, or hot now', () => {
  const now = Date.UTC(2026, 11, 24);
  assert.equal(isActive({ updatedAt: now - REPORTED_WITHIN_MS }, now), true);
  assert.equal(
    isActive({ updatedAt: now - REPORTED_WITHIN_MS - 1 }, now),
    false,
  );
  assert.equal(isActive({ updatedAt: null }, now), false);
  assert.equal(
    isActive({ updatedAt: now - 100 * REPORTED_WITHIN_MS, heat: {} }, now),
    true,
  );
});
