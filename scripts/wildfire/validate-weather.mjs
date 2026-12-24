#!/usr/bin/env node
/**
 * Is the fire weather right? Compares what the page would have said with what
 * weather stations measured, in the past 24 hours and the 24 hours after.
 *
 *   node scripts/wildfire/validate-weather.mjs [YYYY-MM-DD ...]
 *
 * Without dates it takes eight mornings (06:30 UTC) spread over 2025. For each
 * it reads the forecast files the server would have read at that moment, and
 * puts the same arithmetic over the hourly reports of about 2,600 stations: at
 * most five in every 5-degree square, picked at random, so that no country
 * decides the answer. About 600 MB of downloads and ten minutes.
 *
 * What it cannot see: a forecast square is 28 km wide and a station is a point,
 * so part of every difference is the landscape and not an error; stations stand
 * at airports and in towns more than in forests; and nothing here says whether
 * fire weather leads to fire (scripts/wildfire/validate-weather-fires.mjs).
 */

import { gunzipSync } from 'node:zlib';
import {
  FIRE_DANGER_CLASSES,
  assessFireWeather,
  assessHour,
} from '../../src/data/fireWeather.js';
import { forecastAt, median } from './validation.mjs';

const STATIONS = 'https://noaa-isd-pds.s3.amazonaws.com/';
const DAYS = [
  '2025-01-08',
  '2025-02-12',
  '2025-03-14',
  '2025-04-20',
  '2025-05-25',
  '2025-06-28',
  '2025-07-20',
  '2025-08-14',
];
const PER_SQUARE = 5;
const MAX_LATITUDE = 65;
const STEP_HOURS = 3;
const HOUR_MS = 3_600_000;

const days = process.argv.slice(2);
if (!days.length) days.push(...DAYS);
if (!days.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day))) {
  console.error('Give days as YYYY-MM-DD.');
  process.exit(1);
}

/* ------------------------------------------------------------ stations */

/** The same numbers on every run, so that a result can be repeated. */
function randomNumbers(seed) {
  let state = seed;
  return () => (state = (state * 16_807) % 2_147_483_647) / 2_147_483_647;
}

/** At most five stations from every 5-degree square with reports up to `end`. */
async function pickStations(end) {
  const response = await fetch(`${STATIONS}isd-history.csv`);
  if (!response.ok) throw new Error(`station list: HTTP ${response.status}`);
  const squares = new Map();
  const lines = (await response.text()).trim().split('\n').slice(1);
  for (const line of lines) {
    const [usaf, wban, , country, , , lat, lon, metres, , last] = line
      .replace(/^"|"\s*$/g, '')
      .split('","');
    const [y, x] = [Number(lat), Number(lon)];
    if (!lat || !lon || (y === 0 && x === 0)) continue;
    if (Math.abs(y) > MAX_LATITUDE || last < end) continue;
    const square = `${Math.floor(y / 5)}:${Math.floor(x / 5)}`;
    if (!squares.has(square)) squares.set(square, []);
    squares.get(square).push({
      id: `${usaf}-${wban}`,
      country,
      lat: y,
      lon: x,
      metres: Number(metres),
    });
  }
  const random = randomNumbers(7);
  return [...squares.values()].flatMap((list) =>
    list
      .map((station) => [random(), station])
      .sort((a, b) => a[0] - b[0])
      .slice(0, PER_SQUARE)
      .map(([, station]) => station),
  );
}

/** One station's year: hour since 1970 → [temperature, dew point, wind m/s]. */
async function readStation(station, year) {
  const response = await fetch(
    `${STATIONS}isd-lite/data/${year}/${station.id}-${year}.gz`,
    { signal: AbortSignal.timeout(30_000) },
  );
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const hours = new Map();
  const text = gunzipSync(await response.arrayBuffer()).toString();
  for (const line of text.split('\n')) {
    if (!line) continue;
    const [y, month, day, hour, temperature, dewPoint, , , wind] = line
      .trim()
      .split(/\s+/)
      .map(Number);
    if ([temperature, dewPoint, wind].includes(-9999)) continue;
    hours.set(Date.UTC(y, month - 1, day, hour) / HOUR_MS, [
      temperature / 10,
      dewPoint / 10,
      wind / 10,
    ]);
  }
  return hours.size > 1000 ? { ...station, hours } : null;
}

async function readStations(year) {
  const waiting = await pickStations(`${year}0820`);
  console.log(`${waiting.length} stations picked`);
  const read = [];
  await Promise.all(
    Array.from({ length: 24 }, async () => {
      for (let next = waiting.pop(); next; next = waiting.pop()) {
        // A station that cannot be read is one station less.
        const station = await readStation(next, year).catch(() => null);
        if (station) read.push(station);
      }
    }),
  );
  console.log(`${read.length} of them reported in ${year}`);
  return read.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Saturation vapour pressure in kPa (Tetens). */
const saturation = (celsius) =>
  0.6108 * Math.exp((17.27 * celsius) / (celsius + 237.3));

/** The page's own arithmetic, over what a station measured. */
function measuredWeather(station, now) {
  const middle = Math.floor(now / (STEP_HOURS * HOUR_MS)) * STEP_HOURS;
  const steps = Array.from(
    { length: 16 },
    (_, i) => middle + STEP_HOURS * (i - 7),
  );
  const seen = steps.map(
    (hour) =>
      station.hours.get(hour) ??
      station.hours.get(hour - 1) ??
      station.hours.get(hour + 1),
  );
  // One missing report on either side is allowed, not more.
  for (const half of [seen.slice(0, 8), seen.slice(8)])
    if (half.filter(Boolean).length < 7) return null;
  const humidity = seen.map(
    (report) =>
      report &&
      Math.min(100, (100 * saturation(report[1])) / saturation(report[0])),
  );
  const values = (read) => seen.map((r, i) => (r ? read(r, i) : null));
  const hourly = {
    time: steps.map((hour) => new Date(hour * HOUR_MS).toISOString()),
    temperature_2m: values((r) => r[0]),
    relative_humidity_2m: values((r, i) => humidity[i]),
    wind_speed_10m: values((r) => r[2] * 3.6),
    vapour_pressure_deficit: values(
      (r, i) => saturation(r[0]) * (1 - humidity[i] / 100),
    ),
  };
  return assessFireWeather({ hourly }, now, { stepHours: STEP_HOURS });
}

/**
 * The numbers to compare. `level` is the class the page shows: the Fosberg and
 * Hot-Dry-Windy indices and the red-flag screen together. Few stations report
 * gusts and rain, so on both sides those two are left out of it.
 */
function summary(weather) {
  const worst = weather.peak_24h;
  const [temperature, humidity, wind] = [
    worst.temperature_c,
    worst.relative_humidity_pct,
    worst.wind_kph,
  ];
  return {
    past: weather.trend.pastPeakFfwi,
    next: weather.trend.nextPeakFfwi,
    direction: weather.trend.direction,
    temperature,
    humidity,
    wind,
    level: assessHour({
      temperatureC: temperature,
      relativeHumidityPct: humidity,
      windKmh: wind,
      vapourPressureDeficitKpa: saturation(temperature) * (1 - humidity / 100),
    }).level,
  };
}

/* ---------------------------------------------------------- arithmetic */

const mean = (values) => values.reduce((a, b) => a + b, 0) / values.length;
const share = (rows, test) =>
  rows.length ? rows.filter(test).length / rows.length : NaN;
const percent = (value) =>
  Number.isFinite(value) ? `${Math.round(value * 100)}%` : 'n/a';
const signed = (value, digits = 1) =>
  `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(digits)}`;

function correlation(xs, ys) {
  const [mx, my] = [mean(xs), mean(ys)];
  let [xy, xx, yy] = [0, 0, 0];
  xs.forEach((x, i) => {
    xy += (x - mx) * (ys[i] - my);
    xx += (x - mx) ** 2;
    yy += (ys[i] - my) ** 2;
  });
  return { r: xy / Math.sqrt(xx * yy), slope: xy / xx };
}

/* ------------------------------------------------------------- compare */

const byYear = new Map();
for (const day of days) {
  const year = day.slice(0, 4);
  if (!byYear.has(year)) byYear.set(year, []);
  byYear.get(year).push(day);
}

const rows = [];
for (const [year, itsDays] of byYear) {
  const stations = await readStations(year);
  for (const day of itsDays) {
    const now = Date.parse(`${day}T06:30:00Z`);
    const grid = await forecastAt(now);
    if (!grid) {
      console.log(`${day}: LEFT OUT, no forecast files`);
      continue;
    }
    for (const station of stations) {
      const measured = measuredWeather(station, now);
      const model = grid.at(station.lat, station.lon);
      if (!measured || !model) continue;
      rows.push({
        day,
        id: station.id,
        country: station.country,
        metres: station.metres,
        station: summary(measured),
        model: summary(model),
      });
    }
    console.log(`${day}: forecast of ${grid.about.run}, ${rows.length} rows`);
  }
}
if (!rows.length) {
  console.error('Nothing could be compared.');
  process.exit(1);
}

const stationsSeen = new Set(rows.map((row) => row.id)).size;
const countries = new Set(rows.map((row) => row.country)).size;
console.log(
  `\n${rows.length} station-days: ${stationsSeen} stations in ${countries} countries`,
);

console.log('\n1. The worst hour of the next 24, model against station');
const compare = (label, group) => {
  if (group.length < 30) return;
  const station = group.map((row) => row.station.next);
  const model = group.map((row) => row.model.next);
  const off = model.map((value, i) => value - station[i]);
  const apart = group.map((row) =>
    Math.abs(row.model.level - row.station.level),
  );
  console.log(
    `   ${label.padEnd(24)} median ${median(station).toFixed(0).padStart(3)} measured, ${median(model).toFixed(0).padStart(3)} forecast; bias ${signed(mean(off)).padStart(5)}, typical error ${median(off.map(Math.abs)).toFixed(1).padStart(4)}, correlation ${correlation(station, model).r.toFixed(2)}; same class ${percent(share(apart, (d) => d === 0))}, within one ${percent(share(apart, (d) => d <= 1))}   (${group.length})`,
  );
};
compare('all', rows);
for (const day of days)
  compare(
    day,
    rows.filter((row) => row.day === day),
  );
for (const [label, test] of [
  ['United States', (row) => row.country === 'US'],
  ['Australia', (row) => row.country === 'AS'],
  ['above 1,000 m', (row) => row.metres >= 1000],
  ['measured 50 or more', (row) => row.station.next >= 50],
  ['forecast 50 or more', (row) => row.model.next >= 50],
])
  compare(label, rows.filter(test));
for (const [label, test] of [
  ['Very high or Extreme', (level) => level >= 3],
  ['High or above', (level) => level >= 2],
]) {
  const saying = rows.filter((row) => test(row.model.level));
  const having = rows.filter((row) => test(row.station.level));
  console.log(
    `   the page says ${label} (${saying.length}): the station has it ${percent(share(saying, (row) => test(row.station.level)))}; a station has it (${having.length}): the page said so ${percent(share(having, (row) => test(row.model.level)))}`,
  );
}
const bias = (key) =>
  signed(mean(rows.map((row) => row.model[key] - row.station[key])));
console.log(
  `   at that hour the model is off by ${bias('humidity')} points of humidity, ${bias('wind')} km/h of wind, ${bias('temperature')} °C`,
);

for (const [title, said, held] of [
  ['2. When the forecast said … the station measured', 'model', 'station'],
  ['3. When the station measured … the forecast had said', 'station', 'model'],
]) {
  console.log(`\n${title}`);
  FIRE_DANGER_CLASSES.forEach((name, index) => {
    const group = rows.filter((row) => row[said].level === index);
    if (!group.length) return;
    const spread = FIRE_DANGER_CLASSES.map(
      (other, k) =>
        `${other} ${percent(share(group, (row) => row[held].level === k))}`,
    );
    console.log(
      `   ${name.padEnd(10)} ${spread.join(', ')}   (${group.length})`,
    );
  });
}

console.log('\n4. The trend: what the station did when the page said');
const wentUp = (row) => row.station.next > row.station.past;
const wentDown = (row) => row.station.next < row.station.past;
const changePct = ({ past, next }) => ((next - past) / Math.max(past, 1)) * 100;
for (const direction of ['rising', 'steady', 'falling']) {
  const group = rows.filter((row) => row.model.direction === direction);
  const did = ['rising', 'steady', 'falling'].map(
    (other) =>
      `${other} ${percent(share(group, (row) => row.station.direction === other))}`,
  );
  console.log(
    `   ${direction.padEnd(8)} index up ${percent(share(group, wentUp))}, down ${percent(share(group, wentDown))}; by the page’s own rule: ${did.join(', ')}; median change ${signed(median(group.map((row) => changePct(row.model))), 0)}% forecast, ${signed(median(group.map((row) => changePct(row.station))), 0)}% measured   (${group.length})`,
  );
}

console.log('\n5. Against doing nothing: the error of three ways to tell');
const typical = (label, guess) => {
  const errors = rows.map((row) => guess(row) - row.station.next);
  console.log(
    `   ${label.padEnd(56)} typical ${median(errors.map(Math.abs)).toFixed(1)}, root mean square ${Math.sqrt(mean(errors.map((e) => e * e))).toFixed(1)}`,
  );
};
const { slope } = correlation(
  rows.map((row) => row.model.next - row.model.past),
  rows.map((row) => row.station.next - row.station.past),
);
typical('the forecast', (row) => row.model.next);
typical('tomorrow like today, at the same station', (row) => row.station.past);
typical(
  `the station today and ${slope.toFixed(1)} × the forecast change`,
  (row) => row.station.past + slope * (row.model.next - row.model.past),
);
