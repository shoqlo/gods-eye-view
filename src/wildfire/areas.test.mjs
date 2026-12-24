import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ID_MEMORY_MS,
  assignAreaIds,
  buildFireAreas,
  dataTime,
  isDayRound,
  roundOf,
  roundStart,
  statusCounts,
} from './areas.js';
import { DetectionLog } from './detections.js';
import {
  DAY,
  HOUR,
  fire,
  heartbeat,
  pass,
  passTime,
  record,
} from '../testSupport/fireWorld.mjs';

// Fires sit on the Greenwich meridian, where local solar time is UTC.
const TODAY = Date.parse('2026-12-20T00:00:00Z');
/** The newest data: after today's afternoon passes, before tonight's. */
const DATA_END = TODAY + 17 * HOUR;
const NOW = DATA_END + 3 * HOUR;
const HERE = { lat: 10, lon: 0 };

function world(records, { to = DATA_END, ...options } = {}) {
  return DetectionLog.from([
    ...heartbeat({ from: TODAY - 8 * DAY, to, ...options }),
    ...records.filter(
      (entry) =>
        Date.parse(
          `${entry.acqDate}T${entry.acqTime.padStart(4, '0').replace(/(..)(..)/, '$1:$2')}Z`,
        ) <= to,
    ),
  ]);
}
const build = (records, options = {}) =>
  buildFireAreas(world(records, options), { now: options.now ?? NOW });
const only = (records, options) => {
  const areas = build(records, options);
  assert.equal(areas.length, 1, `${areas.length} areas`);
  return areas[0];
};

test('rounds follow local solar time: one day and one night round a day', () => {
  for (const lon of [-120, 0, 123, 179.9]) {
    const day = passTime(TODAY, lon, 'day');
    const night = passTime(TODAY, lon, 'night');
    assert.equal(roundOf(day, lon), roundOf(night, lon) + 1);
    assert.equal(isDayRound(roundOf(day, lon)), true);
    assert.equal(isDayRound(roundOf(night, lon)), false);
    assert.equal(roundOf(roundStart(5, lon), lon), 5);
    // Two satellites, 50 minutes apart, are always in the same round.
    assert.equal(
      roundOf(day - 25 * 60_000, lon),
      roundOf(day + 25 * 60_000, lon),
    );
  }
});

test('the passing of time alone never changes a status', () => {
  // The fault that started version 2: "the last 24 hours" moved past old
  // passes, and an unchanged fire read as dying down, then as growing.
  const records = fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] });
  const log = world(records);
  const first = buildFireAreas(log, { now: DATA_END });
  assert.equal(first[0].status, 'steady');
  for (let hours = 1; hours <= 24; hours += 1)
    assert.deepEqual(
      buildFireAreas(log, { now: DATA_END + hours * HOUR }),
      first,
      `${hours} h later`,
    );
});

test('an unchanged fire stays unchanged at every hour data arrive', () => {
  const records = fire(HERE, TODAY, {
    1: [100, 20],
    0: [100, 20],
    '-1': [100, 20],
    '-2': [100, 20],
  });
  for (let hours = 0; hours <= 24; hours += 1) {
    const to = DATA_END + hours * HOUR;
    const area = only(records, { to, now: to + 3 * HOUR });
    assert.equal(area.status, 'steady', `${hours} h later`);
    assert.equal(area.changePct, 0, `${hours} h later`);
    assert.equal(area.powerMw, 60, 'the mean of an afternoon and a night pass');
  }
});

test('a fire that burns harder grows, and one that fades eases', () => {
  const grew = only(fire(HERE, TODAY, { 0: [400, 80], '-1': [100, 20], '-2': [100, 20] }));
  assert.equal(grew.status, 'growing');
  assert.equal(grew.changePct, 300);
  assert.equal(grew.powerMw, 240);
  assert.equal(grew.powerPrevMw, 60);
  const [low, high] = grew.changeRangePct;
  assert.ok(low > 0 && low < 300 && high > 300, `range ${low}..${high}`);

  const faded = only(fire(HERE, TODAY, { 0: [25, 5], '-1': [100, 20], '-2': [100, 20] }));
  assert.equal(faded.status, 'easing');
  assert.equal(faded.changePct, -75);
});

test('a change within the noise is "steady", with its range', () => {
  const area = only(fire(HERE, TODAY, { 0: [130, 26], '-1': [100, 20], '-2': [100, 20] }));
  assert.equal(area.status, 'steady');
  assert.equal(area.changePct, 30);
  assert.ok(area.changeRangePct[0] < 0 && area.changeRangePct[1] > 30);
});

test('too few readings give no percentage', () => {
  const area = only(
    fire({ ...HERE, pixels: 1 }, TODAY, { 0: [60, 0], '-1': [30, 0], '-2': [30, 0] }),
  );
  assert.equal(area.changePct, null);
  assert.equal(area.changeRangePct, null);
  assert.equal(area.status, 'steady', 'doubling on two pixels proves nothing');
});

test('one very hot pixel does not make a fire "growing"', () => {
  const records = fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] });
  const area = only([
    ...records,
    record(10.01, 0.01, 300, passTime(TODAY, 0, 'day') - 25 * 60_000, 'N20'),
  ]);
  assert.ok(area.changePct > 100, `${area.changePct}%`);
  assert.equal(area.status, 'steady');
});

test('a satellite that stops reporting does not read as a fire dying down', () => {
  const quiet = TODAY - 2 * HOUR; // NOAA-21 silent since last evening
  const records = fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] });
  const area = only(
    records.filter((entry) => {
      const today = entry.acqDate === '2026-12-20';
      return !(entry.satellite === 'N21' && today);
    }),
    { silent: (satellite, ms) => satellite === 'N21' && ms >= quiet },
  );
  assert.equal(area.changePct, 0);
  assert.equal(area.status, 'steady');
});

test('a place seen twice where swaths overlap does not count twice', () => {
  const records = fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] });
  const again = pass(
    { ...HERE, satellites: ['N20'] },
    passTime(TODAY, 0, 'day') + 101 * 60_000,
    100,
  );
  assert.equal(only([...records, ...again]).changePct, 0);
});

test('MODIS detections are shown but never compared', () => {
  const records = fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] });
  const aqua = Array.from({ length: 5 }, (_, i) =>
    record(10 + i * 0.01, 0, 900, passTime(TODAY, 0, 'day'), 'A'),
  );
  const area = only([...records, ...aqua]);
  assert.equal(area.changePct, 0);
  assert.equal(area.peakFrp, 900);
});

test('North American real-time rows do not make other passes look finished', () => {
  // Real-time rows run hours ahead of the global product.
  const records = [
    ...fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] }),
    record(40, -100, 5, TODAY + 16 * HOUR, 'N20', { realTime: true }),
    record(40, -100.2, 5, TODAY + 16 * HOUR, 'N21', { realTime: true }),
  ];
  const to = TODAY + 12 * HOUR; // global data end before today's afternoon pass
  const log = DetectionLog.from([
    ...heartbeat({ from: TODAY - 8 * DAY, to }),
    ...records.filter(
      (entry) =>
        entry.realTime || !(entry.acqDate === '2026-12-20' && Number(entry.acqTime) > 1200),
    ),
  ]);
  assert.equal(dataTime(log, TODAY + 17 * HOUR), to);
  const area = buildFireAreas(log, { now: TODAY + 17 * HOUR }).find((entry) => entry.centroid.lon === 0 || entry.centroid.lat < 11);
  assert.equal(area.status, 'steady', 'the unfinished afternoon is not a zero');
  assert.equal(area.changePct, 0);
});

test('new, burning again, and quiet', () => {
  const lit = only(fire(HERE, TODAY, { 0: [100, 0] }));
  assert.equal(lit.status, 'new');
  assert.equal(lit.changePct, null);
  assert.equal(lit.powerMw, 100, 'the night before it started does not halve it');

  const relit = only(fire(HERE, TODAY, { 0: [100, 0], '-4': [80, 0] }));
  assert.equal(relit.status, 'back');
  assert.ok(relit.firstSeen < TODAY - 3 * DAY);

  const out = only(fire(HERE, TODAY, { '-1': [100, 0], '-2': [100, 0] }));
  assert.equal(out.status, 'quiet');
  assert.equal(out.powerMw, 0);
  assert.equal(out.latestPass.powerMw, 100);
});

test('heat that never moves is permanent; a fire front is not', () => {
  const week = Object.fromEntries([0, -1, -2, -3, -4, -5, -6].map((day) => [day, [50, 40]]));
  assert.equal(only(fire(HERE, TODAY, week)).kind, 'permanent');
  const front = [0, -1, -2, -3, -4, -5, -6].flatMap((day) =>
    fire({ ...HERE, shift: (6 + day) * 0.05 }, TODAY, { [day]: [50, 40] }),
  );
  for (const area of build(front)) assert.equal(area.kind, 'fire');
});

test('the week of history separates "no fire seen" from "no satellite"', () => {
  const dark = TODAY - 3 * DAY;
  const area = only(fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-5': [40, 0] }), {
    silent: (_satellite, ms) => ms >= dark && ms < dark + DAY,
  });
  const { history } = area;
  assert.equal(history.powerMw.length, 14);
  assert.equal(history.firstIsDay, false);
  assert.equal(history.inProgress, false);
  // Oldest first, night then day, ending with this afternoon.
  assert.deepEqual(history.powerMw.slice(-4), [20, 100, 20, 100]);
  assert.deepEqual(history.powerMw.slice(2, 4), [0, 40], 'five days ago');
  assert.deepEqual(history.powerMw.slice(6, 8), [null, null], 'the dark day');
});

test('a round still coming in is shown, marked, and not compared', () => {
  // NOAA-20 has flown over this afternoon, NOAA-21 has not: it is not a zero.
  const to = TODAY + 13.5 * HOUR;
  const area = only(fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] }), {
    to,
    now: to + 3 * HOUR,
  });
  assert.equal(area.history.inProgress, true);
  assert.equal(area.history.powerMw.length, 15);
  assert.equal(area.history.powerMw.at(-1), 100);
  assert.equal(area.status, 'steady');
  assert.equal(area.changePct, 0);
  const lit = only(fire(HERE, TODAY, { 0: [100, 0] }), { to, now: to + 3 * HOUR });
  assert.equal(lit.status, 'new');
  assert.equal(lit.powerMw, 100);
});

test('an hour without a detection anywhere is not an outage', () => {
  const gap = TODAY + 13 * HOUR; // the very hour of the afternoon pass
  const area = only(
    fire({ ...HERE, satellites: ['N20'] }, TODAY, { 0: [100, 20], '-1': [100, 20], '-2': [100, 20] }),
    { satellites: ['N20'], silent: (_satellite, ms) => ms === gap },
  );
  assert.equal(area.changePct, 0);
  assert.deepEqual(area.history.powerMw.slice(-2), [20, 100]);
});

test('touching detections join; separate fires and lone faint pixels do not', () => {
  const areas = build([
    ...fire(HERE, TODAY, { 0: [100, 20], '-1': [100, 20] }),
    ...fire({ lat: 12, lon: 0 }, TODAY, { 0: [300, 20], '-1': [100, 20] }),
    record(20, 0, 2, passTime(TODAY, 0, 'day')), // a stray faint pixel
    record(25, 0, 45, passTime(TODAY, 0, 'day')), // a lone but strong one
  ]);
  assert.deepEqual(
    areas.map((area) => Math.round(area.centroid.lat)),
    [12, 10, 25],
    'most powerful first, the faint pixel left out',
  );
  assert.ok(areas[1].bounds.south <= 10 && areas[1].bounds.north >= 10.016);
  assert.equal(areas[1].points.length, 80);
});

test('a chain of touching cells wider than a degree is split into tiles', () => {
  const chain = Array.from({ length: 60 }, (_, i) =>
    pass({ lat: 8, lon: i * 0.05, pixels: 1 }, passTime(TODAY, 0, 'day'), 30),
  ).flat();
  const areas = build(chain);
  assert.ok(areas.length >= 6, `${areas.length} areas`);
  for (const area of areas)
    assert.ok(area.bounds.east - area.bounds.west <= 0.55);
});

test('an empty log, or one without a usable time, gives no areas', () => {
  assert.deepEqual(buildFireAreas(new DetectionLog(), { now: NOW }), []);
  assert.equal(dataTime(new DetectionLog(), NOW), null);
  assert.throws(() => buildFireAreas(new DetectionLog(), {}), TypeError);
});

test('status counts cover every status', () => {
  assert.deepEqual(
    statusCounts([{ status: 'new' }, { status: 'new' }, { status: 'quiet' }]),
    { new: 2, back: 0, growing: 0, steady: 0, easing: 0, quiet: 1 },
  );
});

test('a fire keeps its identifier while it burns, through splits and joins', () => {
  const memory = new Map();
  const area = (keys, extra = {}) => ({
    cellKeys: keys,
    firstSeen: TODAY,
    lastSeen: TODAY,
    ...extra,
  });
  const [first, second] = assignAreaIds([area([1, 2, 3]), area([10])], memory, TODAY);
  assert.match(first.id, /^f261220-[a-z0-9]+$/);
  assert.notEqual(first.id, second.id);
  // It spreads, and its name follows it.
  const [spread] = assignAreaIds([area([2, 3, 4, 5])], memory, TODAY + DAY);
  assert.equal(spread.id, first.id);
  // It splits: the larger part keeps the name, the other gets its own.
  const [large, small] = assignAreaIds([area([3, 4, 5]), area([2])], memory, TODAY + DAY);
  assert.equal(large.id, first.id);
  assert.notEqual(small.id, first.id);
  // Two fires join: the name most of the joined area remembers.
  const [joined] = assignAreaIds([area([2, 3, 4, 5, 10])], memory, TODAY + DAY);
  assert.equal(joined.id, first.id);
  // A place that has not burned for two weeks starts afresh.
  const late = TODAY + DAY + ID_MEMORY_MS + HOUR;
  const [later] = assignAreaIds(
    [area([3], { firstSeen: late, lastSeen: late })],
    memory,
    late,
  );
  assert.notEqual(later.id, first.id);
});

test('a world-sized week stays fast', () => {
  const log = world([]);
  for (let i = 0; i < 700_000; i += 1)
    log.push(
      -40 + ((i * 7) % 900) * 0.1,
      -100 + Math.floor(i / 900) * 0.25,
      (i % 50) + 1,
      DATA_END - (i % 160) * HOUR,
      i % 2 ? 1 : 2,
    );
  const started = performance.now();
  const areas = buildFireAreas(log, { now: NOW });
  const took = performance.now() - started;
  assert.ok(areas.length > 1000, `${areas.length} areas`);
  assert.ok(took < 8000, `built in ${Math.round(took)} ms`);
});
