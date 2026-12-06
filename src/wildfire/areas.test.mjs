import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BINS,
  acquiredMs,
  buildFireAreas,
  describeTrend,
  statusCounts,
} from './areas.js';

const NOW = Date.parse('2026-12-06T06:00:00Z');
const H = 3_600_000;

/** A FIRMS-shaped record `hoursAgo` before NOW. */
function detection(lat, lon, frp, hoursAgo) {
  const at = new Date(NOW - hoursAgo * H);
  return {
    lat,
    lon,
    frp,
    acqDate: at.toISOString().slice(0, 10),
    acqTime: String(at.getUTCHours() * 100 + at.getUTCMinutes()),
  };
}

test('FIRMS acquisition times parse with or without zero padding', () => {
  assert.equal(acquiredMs('2026-12-06', '45'), Date.parse('2026-12-06T00:45:00Z'));
  assert.equal(acquiredMs('2026-12-06', '0530'), Date.parse('2026-12-06T05:30:00Z'));
  assert.ok(Number.isNaN(acquiredMs('2026-12-6', '1')));
});

test('touching detections join into one area; separate fires stay apart', () => {
  const records = [
    // A fire near Broome that grew today: two cells side by side.
    detection(-17.9, 122.2, 40, 30),
    detection(-17.9, 122.26, 50, 5),
    detection(-17.92, 122.24, 60, 4),
    detection(-17.88, 122.21, 30, 3),
    // A separate fire 300 km away, burning yesterday only.
    detection(-20.5, 121.0, 80, 40),
    detection(-20.51, 121.01, 70, 36),
    detection(-20.5, 121.02, 60, 30),
  ];
  const areas = buildFireAreas(records, { now: NOW });
  assert.equal(areas.length, 2);
  const [broome, other] = areas;
  assert.equal(broome.detections, 4);
  assert.equal(broome.detections24, 3);
  assert.equal(broome.frp24, 140);
  assert.equal(broome.frpPrev, 40);
  assert.equal(broome.status, 'growing');
  assert.equal(broome.changePct, 250);
  assert.ok(broome.bounds.west <= 122.2 && broome.bounds.east >= 122.26);
  assert.equal(other.status, 'quiet');
  assert.equal(other.frp24, 0);
  // Most active first.
  assert.ok(broome.frp24 >= other.frp24);
});

test('a fire first seen today is new, and the timeline places each pass', () => {
  const records = [detection(10, 20, 30, 2), detection(10.01, 20.01, 25, 2), detection(10, 20.02, 10, 14)];
  const [area] = buildFireAreas(records, { now: NOW });
  assert.equal(area.status, 'new');
  assert.equal(area.timeline.length, BINS);
  assert.deepEqual(area.timeline.at(-1), [2, 55]);
  assert.equal(area.timeline.reduce((sum, [count]) => sum + count, 0), 3);
  assert.deepEqual(area.points[0].slice(0, 3), [10, 20, 30]);
});

test('detections older than 48 h, or with bad times or positions, are ignored', () => {
  const records = [
    detection(1, 1, 50, 49),
    { lat: 1, lon: 1, frp: 50, acqDate: 'bad', acqTime: '1' },
    { lat: Number.NaN, lon: 1, frp: 50, acqDate: '2026-12-06', acqTime: '100' },
  ];
  assert.deepEqual(buildFireAreas(records, { now: NOW }), []);
});

test('a single faint hot pixel is not listed, a single strong one is', () => {
  assert.equal(buildFireAreas([detection(5, 5, 2, 1)], { now: NOW }).length, 0);
  assert.equal(buildFireAreas([detection(5, 5, 45, 1)], { now: NOW }).length, 1);
});

test('a chain of touching cells wider than a degree is split into tiles', () => {
  const records = [];
  for (let i = 0; i < 60; i += 1) records.push(detection(8, 20 + i * 0.05, 30, 3));
  const areas = buildFireAreas(records, { now: NOW });
  assert.ok(areas.length >= 6, `${areas.length} areas`);
  for (const area of areas) assert.ok(area.bounds.east - area.bounds.west <= 0.55);
});

test('trend rules: new, quiet, growing, easing and steady', () => {
  const day = 24 * H;
  const base = { first: NOW - 2 * day, last: NOW - H, now: NOW };
  assert.equal(describeTrend({ ...base, first: NOW - H, frp24: 10, frpPrev: 0 }).status, 'new');
  assert.equal(describeTrend({ ...base, last: NOW - 20 * H, frp24: 5, frpPrev: 50 }).status, 'quiet');
  assert.deepEqual(describeTrend({ ...base, frp24: 150, frpPrev: 100 }), { status: 'growing', changePct: 50 });
  assert.deepEqual(describeTrend({ ...base, frp24: 50, frpPrev: 100 }), { status: 'easing', changePct: -50 });
  assert.deepEqual(describeTrend({ ...base, frp24: 110, frpPrev: 100 }), { status: 'steady', changePct: 10 });
});

test('status counts cover every status', () => {
  assert.deepEqual(statusCounts([{ status: 'new' }, { status: 'new' }, { status: 'quiet' }]), {
    new: 2,
    growing: 0,
    steady: 0,
    easing: 0,
    quiet: 1,
  });
});

test('a world-sized input stays fast', () => {
  const records = [];
  for (let i = 0; i < 150_000; i += 1)
    records.push(detection(-40 + (i % 800) * 0.1, -100 + Math.floor(i / 800) * 0.7, (i % 50) + 1, i % 47));
  const started = performance.now();
  const areas = buildFireAreas(records, { now: NOW });
  assert.ok(areas.length > 0);
  assert.ok(performance.now() - started < 3000, 'built within 3 s');
});
