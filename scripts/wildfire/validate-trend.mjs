#!/usr/bin/env node
/**
 * Does the fire trend mean anything? Checks with a known right answer, run on
 * the last seven days of NASA FIRMS detections.
 *
 *   node scripts/wildfire/validate-trend.mjs [folder with the 7-day CSV files]
 *
 * Without a folder it downloads the files (about 65 MB) from NASA. It takes
 * about a minute and prints:
 *
 *  1. Time of day   the median change of all fires, by the reader's local time.
 *                   A fair method gives about the same answer at every hour.
 *  2. Nothing new   the share of fires whose status changes when the clock
 *                   moves on but no new data arrive. It must be zero.
 *  3. Steady fires  what the method says about volcanoes and gas flares, which
 *                   hardly change from day to day. "Growing" and "easing" are
 *                   false alarms.
 *  4. Two witnesses when one satellite alone says a fire is growing or easing,
 *                   how often another satellite alone moved the same way.
 *                   Chance is 50%.
 *  5. Tomorrow      whether today's status says anything about the next day,
 *                   against the base rate for all fires.
 *
 * What it cannot see: cloud and smoke hide a fire from every satellite alike,
 * so agreement between satellites does not rule them out; seven days are one
 * season; and nothing here compares with ground reports.
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CsvReader,
  DetectionLog,
  SATELLITES,
} from '../../src/wildfire/detections.js';
import {
  CELL_DEG,
  Coverage,
  HOUR_MS,
  buildFireAreas,
  cellKey,
  roundOf,
  roundPower,
} from '../../src/wildfire/areas.js';

const BASE = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/';
const FILES = [
  'noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv',
  'noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv',
  'suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv',
  'modis-c6.1/csv/MODIS_C6_1_Global_7d.csv',
];
/** NASA delivers global detections about three hours after the pass. */
const LATENCY_MS = 3 * HOUR_MS;
const DAY_MS = 24 * HOUR_MS;

async function load(folder) {
  const log = new DetectionLog(1 << 20);
  for (const file of FILES) {
    const reader = new CsvReader(log);
    try {
      if (folder)
        reader.write(
          await readFile(path.join(folder, path.basename(file)), 'utf8'),
        );
      else {
        const response = await fetch(BASE + file, {
          signal: AbortSignal.timeout(180_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const decoder = new TextDecoder();
        for await (const chunk of response.body)
          reader.write(decoder.decode(chunk, { stream: true }));
      }
      reader.end();
      console.log(
        `  ${path.basename(file)}: ${reader.rows.toLocaleString('en-US')} detections`,
      );
    } catch (error) {
      console.log(`  ${path.basename(file)}: not used (${error.message})`);
    }
  }
  return log;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
};
const percent = (part, whole) =>
  whole ? `${Math.round((part / whole) * 100)}%` : 'n/a';
const change = (log2) =>
  `${2 ** log2 >= 1 ? '+' : '−'}${Math.abs(Math.round((2 ** log2 - 1) * 100))}%`;
const readings = (area) => area.detections + area.detectionsPrev;
const named = (area) => area.status === 'growing' || area.status === 'easing';

console.log('Reading seven days of NASA FIRMS detections');
const log = await load(process.argv[2]);
if (!log.size) {
  console.error('No detections could be read.');
  process.exit(1);
}
const last = new Coverage(log, Infinity).latest();
const upTo = (ms) => log.where((i) => log.ms(i) <= ms);

/* 1 and 3: replay moments seven hours apart, so every local hour is met. */
const bands = new Map();
const steady = { few: {}, many: {} };
for (let step = 0; step < 14; step += 1) {
  const asOf = last - step * 7 * HOUR_MS;
  const known = upTo(asOf);
  for (const area of buildFireAreas(known, {
    now: asOf + LATENCY_MS,
    keepPoints: 0,
  })) {
    if (area.kind === 'permanent') {
      const bucket = readings(area) >= 40 ? steady.many : steady.few;
      bucket[area.status] = (bucket[area.status] ?? 0) + 1;
      continue;
    }
    if (
      area.powerPrevMw === null ||
      area.status === 'new' ||
      area.status === 'back' ||
      readings(area) < 20
    )
      continue;
    const local =
      (((asOf + LATENCY_MS) / HOUR_MS) % 24) + area.centroid.lon / 15;
    const band = Math.floor((((local % 24) + 24) % 24) / 6) * 6;
    if (!bands.has(band)) bands.set(band, []);
    bands
      .get(band)
      .push(Math.log2((area.powerMw + 2) / (area.powerPrevMw + 2)));
  }
}
console.log('\n1. Median change of all fires, by the reader’s local time');
for (const band of [...bands.keys()].sort((a, b) => a - b))
  console.log(
    `   ${String(band).padStart(2, '0')}–${String(band + 6).padStart(2, '0')} h   ${change(median(bands.get(band))).padStart(5)}   (${bands.get(band).length} fires)`,
  );

/* 2: the same data, read three and six hours later. */
const base = buildFireAreas(log, { now: last + LATENCY_MS, keepPoints: 0 });
let moved = 0;
for (const hours of [3, 6]) {
  const later = buildFireAreas(log, {
    now: last + LATENCY_MS + hours * HOUR_MS,
    keepPoints: 0,
  });
  const byCells = new Map(later.map((area) => [area.cellKeys.join(), area]));
  for (const area of base) {
    const same = byCells.get(area.cellKeys.join());
    if (
      !same ||
      same.status !== area.status ||
      same.changePct !== area.changePct
    )
      moved += 1;
  }
}
console.log(
  `\n2. Statuses that changed with the clock alone: ${moved} of ${base.length}`,
);

console.log('\n3. Volcanoes and gas flares (should read "no clear change")');
for (const [label, counts] of [
  ['under 40 readings', steady.few],
  ['40 or more', steady.many],
]) {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(
    `   ${label.padEnd(18)} growing ${percent(counts.growing ?? 0, total)}, easing ${percent(counts.easing ?? 0, total)}, no clear change ${percent(counts.steady ?? 0, total)}   (${total})`,
  );
}

/* 4: one satellite against another. */
const code = (wanted) => SATELLITES.findIndex((entry) => entry.code === wanted);
const agree = { growing: [0, 0], easing: [0, 0] };
for (let step = 0; step < 6; step += 1) {
  const asOf = last - step * 13 * HOUR_MS;
  const from = asOf - 60 * HOUR_MS;
  const only = (satellite) =>
    log.where(
      (i) =>
        log.satellite(i) === satellite &&
        log.ms(i) <= asOf &&
        log.ms(i) >= from,
    );
  const options = { now: asOf + LATENCY_MS, keepPoints: 0 };
  const first = buildFireAreas(only(code('N20')), options);
  const second = new Map();
  for (const area of buildFireAreas(only(code('N21')), options))
    for (const key of area.cellKeys) second.set(key, area);
  for (const area of first) {
    if (!named(area)) continue;
    const votes = new Map();
    for (const key of area.cellKeys) {
      const other = second.get(key);
      if (other) votes.set(other, (votes.get(other) ?? 0) + 1);
    }
    const [other] = [...votes].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (
      !other ||
      other.powerPrevMw === null ||
      !(other.powerMw + other.powerPrevMw > 0) ||
      other.powerMw === other.powerPrevMw
    )
      continue;
    agree[area.status][1] += 1;
    if (other.powerMw > other.powerPrevMw === (area.status === 'growing'))
      agree[area.status][0] += 1;
  }
}
console.log(
  '\n4. NOAA-20 names a change; NOAA-21 alone moved the same way (chance: 50%)',
);
for (const status of ['growing', 'easing'])
  console.log(
    `   ${status.padEnd(8)} ${percent(...agree[status])} of ${agree[status][1]}`,
  );

/* 5: today's status against the same rounds one day later. */
const cover = new Coverage(log, Infinity);
const byCell = new Map();
for (let i = 0; i < log.size; i += 1) {
  if (!log.isViirs(i)) continue;
  const key = cellKey(
    Math.floor(log.lat[i] / CELL_DEG),
    Math.floor(log.lon[i] / CELL_DEG),
  );
  const list = byCell.get(key);
  if (list) list.push(i);
  else byCell.set(key, [i]);
}
const outcomes = {};
for (let day = 1; day <= 4; day += 1) {
  const asOf = last - day * DAY_MS;
  for (const area of buildFireAreas(upTo(asOf), {
    now: asOf + LATENCY_MS,
    keepPoints: 0,
  })) {
    if (
      area.kind === 'permanent' ||
      area.status === 'quiet' ||
      !(area.powerMw >= 5)
    )
      continue;
    const lon = area.centroid.lon;
    const next = roundOf(area.since, lon) + 2;
    // The fire may move, so tomorrow counts the cells around it as well.
    const around = new Set();
    for (const key of area.cellKeys)
      for (const di of [-10_000, 0, 10_000])
        for (const dj of [-1, 0, 1]) around.add(key + di + dj);
    const seen = [...around].flatMap((key) => byCell.get(key) ?? []);
    let sum = 0;
    let rounds = 0;
    for (const round of [next, next + 1]) {
      const satellites = cover.reporting(round, lon);
      if (!satellites.length) continue;
      sum += roundPower(
        log,
        seen.filter((i) => roundOf(log.ms(i), lon) === round),
        satellites,
      ).total;
      rounds += 1;
    }
    if (rounds < 2) continue;
    for (const group of ['any fire', area.status]) {
      const row = (outcomes[group] ??= { total: 0, harder: 0, gone: 0 });
      row.total += 1;
      if (sum / 2 > area.powerMw) row.harder += 1;
      if (sum === 0) row.gone += 1;
    }
  }
}
console.log(
  '\n5. The next day, for fires of 5 MW or more (is the status a forecast?)',
);
for (const group of ['any fire', 'new', 'back', 'growing', 'steady', 'easing'])
  if (outcomes[group])
    console.log(
      `   ${group.padEnd(9)} burned harder ${percent(outcomes[group].harder, outcomes[group].total).padStart(4)}, not seen again ${percent(outcomes[group].gone, outcomes[group].total).padStart(4)}   (${outcomes[group].total})`,
    );
console.log(`\nData to ${new Date(last).toISOString().slice(0, 16)}Z.`);
