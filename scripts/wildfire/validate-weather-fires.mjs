#!/usr/bin/env node
/**
 * Does fire weather say what a fire will do? Replays the past five days. For
 * each it takes the detections known at that moment and the forecast files the
 * server would have read, and then looks at what the satellites saw in the 24
 * hours after.
 *
 *   node scripts/wildfire/validate-weather-fires.mjs [folder with the 7-day CSV files]
 *
 * Without a folder it downloads the detections from NASA. With the forecasts
 * that is about 400 MB and five minutes. It prints:
 *
 *  1. Fires already burning  the share that burned harder on the next day,
 *                            where the page would have said the weather is
 *                            rising, steady or falling. If fire weather
 *                            foretold fires, "rising" would stand well above
 *                            "falling".
 *  2. New fires              each quarter-degree square that lit, compared only
 *                            with itself on days it did not. 50% is chance.
 *
 * What it cannot see: one week is one season, and in most of the world small
 * farm and savanna burns outnumber wildfires, which people light on days that
 * suit them. The groups at the end look where wildfires dominate; they are
 * small, so read them as hints.
 */

import {
  CELL_DEG,
  HOUR_MS,
  buildFireAreas,
  cellKey,
  roundOf,
  roundPower,
} from '../../src/wildfire/areas.js';
import { FIRE_DANGER_CLASSES } from '../../src/data/fireWeather.js';
import { placeAt } from '../../server/providers/firePlaces.js';
import { VIIRS_FILES, forecastAt, loadWeek } from './validation.mjs';

const DAY_MS = 24 * HOUR_MS;
const DAYS_BACK = [5, 4, 3, 2, 1];
const TRENDS = ['rising', 'steady', 'falling'];

console.log('Reading seven days of NASA FIRMS detections');
const log = await loadWeek(process.argv[2], VIIRS_FILES);
if (!log.size) {
  console.error('No detections could be read.');
  process.exit(1);
}

let last = 0;
const satellites = new Set();
const inCell = new Map();
for (let i = 0; i < log.size; i += 1) {
  last = Math.max(last, log.ms(i));
  satellites.add(log.satellite(i));
  const key = cellKey(
    Math.floor(log.lat[i] / CELL_DEG),
    Math.floor(log.lon[i] / CELL_DEG),
  );
  const list = inCell.get(key);
  if (list) list.push(i);
  else inCell.set(key, [i]);
}

/** Megawatts per pass in one half day, in these cells. */
const powerIn = (cells, round) =>
  roundPower(
    log,
    [...cells]
      .flatMap((key) => inCell.get(key) ?? [])
      .filter((i) => roundOf(log.ms(i), log.lon[i]) === round),
    [...satellites],
  ).total;

/* ------------------------------------------------- the squares that lit */

/** The quarter-degree square of a point, as [row, column] of the forecast. */
const squareOf = (lat, lon) => [
  Math.round(lat * 4),
  ((Math.round(lon * 4) % 1440) + 1440) % 1440,
];
const everBurned = new Map();
for (let i = 0; i < log.size; i += 1) {
  const square = squareOf(log.lat[i], log.lon[i]);
  everBurned.set(square.join(), square);
}
const beside = (set, [row, column]) =>
  [-1, 0, 1].some((down) =>
    [-1, 0, 1].some((right) =>
      set.has([row + down, (column + right + 1440) % 1440].join()),
    ),
  );

/* ---------------------------------------------------------- the replay */

const fires = [];
const squares = [];
for (const back of DAYS_BACK) {
  const now = last - back * DAY_MS;
  const grid = await forecastAt(now);
  if (!grid) {
    console.log(
      `  ${new Date(now).toISOString()}: LEFT OUT, no forecast files`,
    );
    continue;
  }
  const known = log.where((i) => log.ms(i) <= now);
  for (const area of buildFireAreas(known, { now, keepPoints: 1e6 })) {
    if (area.status === 'quiet' || area.kind === 'permanent') continue;
    const { lat, lon } = area.centroid;
    const { country } = placeAt(lat, lon);
    if (!country) continue;
    // The fire may move, so the cells around it count as well.
    const cells = new Set();
    for (const [y, x] of area.points)
      for (const down of [-1, 0, 1])
        for (const right of [-1, 0, 1])
          cells.add(
            cellKey(
              Math.floor(y / CELL_DEG) + down,
              Math.floor(x / CELL_DEG) + right,
            ),
          );
    const round = roundOf(now, lon);
    const today = (powerIn(cells, round - 1) + powerIn(cells, round - 2)) / 2;
    const next = (powerIn(cells, round + 1) + powerIn(cells, round)) / 2;
    if (!(today > 0)) continue;
    const weather = grid.at(lat, lon);
    fires.push({
      group: `${country} ${back}`,
      country,
      today,
      next,
      danger: weather.danger,
      trend: weather.trend.direction,
      ahead: weather.trend.nextPeakFfwi,
      change: weather.trend.nextPeakFfwi - weather.trend.pastPeakFfwi,
      rain: weather.rain_72h_mm,
    });
  }
  const before = new Set();
  const after = new Set();
  for (let i = 0; i < log.size; i += 1) {
    const age = now - log.ms(i);
    const square = squareOf(log.lat[i], log.lon[i]).join();
    if (age >= 0 && age < 2 * DAY_MS) before.add(square);
    if (age < 0 && age >= -DAY_MS) after.add(square);
  }
  for (const [name, square] of everBurned) {
    if (beside(before, square)) continue;
    const weather = grid.at(square[0] / 4, square[1] / 4);
    squares.push({
      name,
      lit: after.has(name),
      danger: weather.danger,
      ahead: weather.trend.nextPeakFfwi,
      change: weather.trend.nextPeakFfwi - weather.trend.pastPeakFfwi,
      rain: weather.rain_72h_mm,
    });
  }
  console.log(`  ${new Date(now).toISOString()}: forecast ${grid.about.run}`);
}

/* ---------------------------------------------------------- arithmetic */

/** A share with its 95% margin (Agresti-Coull, so "none of 32" is not ±0). */
function share(rows, test) {
  if (rows.length < 30) return `too few (${rows.length})`;
  const hits = rows.filter(test).length;
  const n = rows.length + 1.96 ** 2;
  const p = (hits + 1.96 ** 2 / 2) / n;
  const margin = 196 * Math.sqrt((p * (1 - p)) / n);
  return `${((100 * hits) / rows.length).toFixed(0)}% ±${margin.toFixed(0)} (${rows.length})`;
}

function ranks(values) {
  const order = values
    .map((value, index) => [value, index])
    .sort((a, b) => a[0] - b[0]);
  const out = new Array(values.length);
  for (let start = 0; start < order.length;) {
    let end = start;
    while (end + 1 < order.length && order[end + 1][0] === order[start][0])
      end += 1;
    for (let k = start; k <= end; k += 1) out[order[k][1]] = (start + end) / 2;
    start = end + 1;
  }
  return out;
}

/** Spearman's rank correlation. */
function correlation(xs, ys) {
  const [a, b] = [ranks(xs), ranks(ys)];
  const middle = (xs.length - 1) / 2;
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < a.length; i += 1) {
    ab += (a[i] - middle) * (b[i] - middle);
    aa += (a[i] - middle) ** 2;
    bb += (b[i] - middle) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

/** Each value against the mean of the same country on the same day. */
function withinGroup(rows, values) {
  const groups = new Map();
  rows.forEach(({ group }, i) => {
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(i);
  });
  const out = [...values];
  for (const members of groups.values()) {
    const mean =
      members.reduce((sum, i) => sum + values[i], 0) / members.length;
    for (const i of members) out[i] = values[i] - mean;
  }
  return out;
}

const harder = (row) => row.next > row.today;
const signed = (value) =>
  `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(3)}`;

/* ------------------------------------------------------------ results */

console.log(
  '\n1. Fires already burning: the share that burned harder next day',
);
for (const [title, floor] of [
  ['all fires', 0],
  ['5 MW per pass or more', 5],
  ['25 MW per pass or more', 25],
]) {
  const rows = fires.filter((row) => row.today >= floor);
  console.log(`   ${title}: ${share(rows, harder)}`);
  for (const trend of TRENDS)
    console.log(
      `     weather ${trend.padEnd(8)} ${share(
        rows.filter((row) => row.trend === trend),
        harder,
      )}`,
    );
  for (const danger of FIRE_DANGER_CLASSES)
    console.log(
      `     class ${danger.padEnd(10)} ${share(
        rows.filter((row) => row.danger === danger),
        harder,
      )}`,
    );
  const outcome = rows.map((row) => Math.log((row.next + 1) / (row.today + 1)));
  const inside = withinGroup(rows, outcome);
  console.log(
    `     rank correlation with the next day's change (chance: ±${(1.96 / Math.sqrt(rows.length)).toFixed(3)})`,
  );
  for (const [label, key] of [
    ['the change in fire weather', 'change'],
    ['the fire weather ahead', 'ahead'],
    ['rain in the last 72 h', 'rain'],
  ]) {
    const values = rows.map((row) => row[key]);
    console.log(
      `       ${label.padEnd(28)} ${signed(correlation(values, outcome))}, within one country on one day ${signed(correlation(withinGroup(rows, values), inside))}`,
    );
  }
}

console.log('\n   Where wildfires dominate in this season (5 MW or more)');
const summer = ['Australia', 'Argentina', 'Chile', 'Paraguay', 'Bolivia'];
for (const [title, countries] of [
  ['southern summer', summer],
  ...['Argentina', 'Australia', 'Chile'].map((name) => [name, [name]]),
  ['United States', ['United States of America']],
]) {
  const rows = fires.filter(
    (row) => countries.includes(row.country) && row.today >= 5,
  );
  const parts = TRENDS.map(
    (trend) =>
      `${trend} ${share(
        rows.filter((row) => row.trend === trend),
        harder,
      )}`,
  );
  console.log(`     ${title.padEnd(16)} ${parts.join(', ')}`);
}

console.log(
  '\n2. New fires: the day a square lit against its own quiet days (chance: 50%)',
);
const own = new Map();
for (const row of squares) {
  if (!own.has(row.name)) own.set(row.name, []);
  own.get(row.name).push(row);
}
for (const [label, key] of [
  ['fire weather ahead', 'ahead'],
  ['change in fire weather', 'change'],
  ['rain in the last 72 h', 'rain'],
]) {
  const signs = [];
  for (const days of own.values()) {
    const quiet = days.filter((row) => !row.lit);
    if (quiet.length < 2) continue;
    const usual = quiet.reduce((sum, row) => sum + row[key], 0) / quiet.length;
    for (const row of days)
      if (row.lit && row[key] !== usual) signs.push(row[key] > usual);
  }
  console.log(`     ${label.padEnd(24)} higher in ${share(signs, Boolean)}`);
}
console.log('   The share of quiet squares that lit within a day');
console.log(`     ${'all'.padEnd(10)} ${share(squares, (row) => row.lit)}`);
for (const danger of FIRE_DANGER_CLASSES)
  console.log(
    `     ${danger.padEnd(10)} ${share(
      squares.filter((row) => row.danger === danger),
      (row) => row.lit,
    )}`,
  );
console.log(`\nData to ${new Date(last).toISOString().slice(0, 16)}Z.`);
