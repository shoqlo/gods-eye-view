import assert from 'node:assert/strict';
import test from 'node:test';
import { FIELDS, GRID, unpackField } from './fireWeatherFields.js';
import { createFireWeatherGrid, planFireWeather } from './fireWeatherGrid.js';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-24T11:30:00Z');
const CELLS = GRID.nx * GRID.ny;
const square = (lat, lon) =>
  ((90 - lat) / GRID.cellDeg) * GRID.nx + lon / GRID.cellDeg;

test('the picture is a day behind and a day ahead, from runs already published', () => {
  for (const now of [NOW, NOW - 7 * HOUR, NOW + 6 * HOUR, NOW + 11.4 * HOUR]) {
    const plan = planFireWeather(now);
    assert.equal(plan.steps.length, 16);
    assert.ok(plan.at <= now && now - plan.at < 3 * HOUR);
    assert.equal(plan.steps[0].time, plan.at - 21 * HOUR);
    assert.equal(plan.steps.at(-1).time, plan.at + 24 * HOUR);
    for (const { time, run } of [...plan.steps, ...plan.rain]) {
      // NOAA needs up to five hours to publish a run.
      assert.ok(now - run >= 5 * HOUR, 'a run that exists');
      assert.equal(new Date(run).getUTCHours() % 6, 0);
      assert.ok(time - run >= 3 * HOUR, 'a forecast hour with gusts and rain');
    }
    // Twelve totals of six hours, one after the other: three days of rain.
    assert.equal(plan.rain.length, 12);
    plan.rain.forEach(({ time, run }, i) => {
      assert.equal(time - run, 6 * HOUR);
      assert.equal(time, plan.rain[0].time + i * 6 * HOUR);
    });
    assert.ok(plan.at - plan.rain.at(-1).time < 6 * HOUR);
  }
});

test('a field is kept in one byte per square, finely enough for the index', async () => {
  const message = (value) => ({
    ni: GRID.nx,
    nj: GRID.ny,
    lo1: 0,
    la1: 90,
    values: new Float64Array(CELLS).fill(value),
  });
  const kept = async (name, ...values) => {
    const bytes = await unpackField(name, values, async (value) =>
      message(value),
    );
    assert.equal(bytes.length, CELLS);
    return FIELDS[name].read(bytes[12_345]);
  };
  const near = (actual, expected, by) =>
    assert.ok(Math.abs(actual - expected) <= by, `${actual}, not ${expected}`);
  near(await kept('temperature', 273.15 + 41.3), 41.3, 0.25);
  near(await kept('temperature', 273.15 - 38.6), -38.6, 0.25);
  near(await kept('humidity', 7.4), 7.4, 0.5);
  // East and north components, m/s, become one speed in km/h.
  near(await kept('wind', -6, 8), 36, 0.5);
  near(await kept('gust', 25), 90, 0.5);
  near(await kept('rain', 3.3), 3.3, 0.13);
  assert.equal(await kept('land', 1), true);
  assert.equal(await kept('land', 0), false);

  await assert.rejects(
    unpackField('humidity', [1], async () => ({ ...message(1), ni: 720 })),
    /not the grid it should be/,
  );
});

/* ------------------------------------------------- a made-up archive */

const MILD = { temperature: 18, humidity: 70, wind: 8, gust: 12 };
const SANTA_ANA = { temperature: 36, humidity: 8, wind: 45, gust: 80 };
/** Bytes as `unpackField` would leave them. */
const asByte = {
  temperature: (celsius) => FIELDS.temperature.store(celsius + 273.15),
  humidity: FIELDS.humidity.store,
  wind: (kmh) => FIELDS.gust.store(kmh / 3.6),
  gust: (kmh) => FIELDS.gust.store(kmh / 3.6),
  rain: FIELDS.rain.store,
};
const VARIABLES = [
  'TMP:2 m above ground',
  'RH:2 m above ground',
  'UGRD:10 m above ground',
  'VGRD:10 m above ground',
  'GUST:surface',
  'APCP:surface',
  'LAND:surface',
  'PRMSL:mean sea level',
];

/** NOAA's bucket and the decoder, with the weather `world(time)` says. */
function archive({ world = () => MILD, rainMm = 0, land = () => 1 } = {}) {
  const state = { files: [], down: false, unpackers: 0, stopped: 0 };
  const layer = new Map();
  const filled = (name, value) => {
    const key = `${name}:${value}`;
    if (!layer.has(key))
      layer.set(key, new Uint8Array(CELLS).fill(asByte[name](value)));
    return layer.get(key);
  };
  return {
    state,
    fetchImpl: async (url, { headers } = {}) => {
      if (state.down) throw new Error('unreachable');
      const [, day, hour, step] =
        /gfs\.(\d{8})\/(\d\d)\/atmos\/gfs\.t\d\dz\.pgrb2\.0p25\.f(\d{3})/.exec(
          url,
        );
      if (url.endsWith('.idx')) {
        state.files.push(`${day}/${hour} f${step}`);
        return new Response(
          VARIABLES.map(
            (name, i) => `${i + 1}:${i * 100}:d=${day}${hour}:${name}:x:`,
          ).join('\n'),
        );
      }
      const [, start, end] = /bytes=(\d+)-(\d+)/.exec(headers.Range);
      const run = Date.parse(
        `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}T${hour}:00:00Z`,
      );
      const text = `${VARIABLES[start / 100]}|${run + Number(step) * HOUR}`;
      return new Response(text.padEnd(end - start + 1), { status: 206 });
    },
    createUnpacker: () => {
      state.unpackers += 1;
      return {
        unpack: async (name, packed) => {
          const asked = packed.map((part) => String(part).trim().split('|'));
          assert.deepEqual(
            asked.map(([variable]) => variable),
            FIELDS[name].from.map((from) => from.join(':')),
          );
          const time = Number(asked[0][1]);
          if (name === 'rain') return filled('rain', rainMm);
          if (name === 'land')
            return Uint8Array.from({ length: CELLS }, (_, i) => land(i));
          return filled(name, world(time)[name]);
        },
        stop: async () => (state.stopped += 1),
      };
    },
  };
}

test('the worst hour ahead is found, with its change against the day behind', async () => {
  let now = NOW;
  const source = archive({
    world: (time) =>
      time === Date.parse('2026-12-24T21:00:00Z') ? SANTA_ANA : MILD,
  });
  const grid = createFireWeatherGrid({ ...source, now: () => now });
  assert.equal(grid.at(34, -118), null, 'nothing before it is loaded');
  assert.equal(grid.version, null);
  assert.deepEqual(grid.about, { status: 'unavailable' });

  await grid.refresh();
  assert.equal(source.state.stopped, 1, 'the decoder is let go');
  const { danger, peak_24h: peak, trend, ...rest } = grid.at(34, -118);
  assert.equal(danger, 'extreme');
  assert.equal(peak.time, '2026-12-24T21:00:00.000Z');
  assert.equal(peak.relative_humidity_pct, 8);
  assert.ok(Math.abs(peak.wind_kph - 45) <= 0.5);
  assert.equal(trend.direction, 'rising');
  assert.ok(trend.nextPeakFfwi > 60 && trend.pastPeakFfwi < 10);
  // One step of three hours over the red-flag thresholds.
  assert.equal(rest.red_flag_hours_24h, 3);
  assert.equal(rest.rain_72h_mm, 0);
  assert.deepEqual(grid.about, {
    status: 'ok',
    model: 'NOAA GFS 0.25°',
    run: '2026-12-24T06:00:00.000Z',
    fetchedAt: NOW,
  });

  // Once that hour lies behind, the same place is falling.
  now = Date.parse('2026-12-25T00:10:00Z');
  await grid.refresh();
  assert.equal(grid.at(34, -118).trend.direction, 'falling');
  assert.equal(grid.at(34, -118).danger, 'low');
});

test('three days of rain are added up and lower the class', async () => {
  const windy = () => ({ ...SANTA_ANA, humidity: 22, gust: 50 });
  const load = async (rainMm) => {
    const grid = createFireWeatherGrid({
      ...archive({ world: windy, rainMm }),
      now: () => NOW,
    });
    await grid.refresh();
    return grid.at(10, 10);
  };
  const [dry, wet] = [await load(0), await load(1.5)];
  assert.equal(wet.rain_72h_mm, 18);
  assert.notEqual(wet.danger, dry.danger);
});

test('a fire on the coast gets the weather on land, not out at sea', async () => {
  const ashore = square(-33.75, 151.25);
  const source = archive({ land: (i) => (i === ashore ? 1 : 0) });
  const grid = createFireWeatherGrid({
    ...source,
    createUnpacker: () => {
      const unpacker = source.createUnpacker();
      return {
        ...unpacker,
        unpack: async (name, packed) => {
          const bytes = await unpacker.unpack(name, packed);
          if (name !== 'humidity') return bytes;
          const copy = bytes.slice();
          copy[ashore] = 12;
          return copy;
        },
      };
    },
    now: () => NOW,
  });
  await grid.refresh();
  const humidity = (lat, lon) =>
    grid.at(lat, lon).peak_24h.relative_humidity_pct;
  // Nearer to the next square east, which is water.
  assert.equal(humidity(-33.75, 151.45), 12);
  assert.equal(humidity(-33.75, 152), 70);
  // Both ends of the map, and longitudes written either way.
  assert.equal(humidity(-33.75, 151.45 - 360), 12);
  for (const [lat, lon] of [
    [90, 0],
    [-90, 180],
    [0, 179.99],
    [0, -180],
  ])
    assert.equal(humidity(lat, lon), 70);
  assert.equal(grid.at(NaN, 0), null);
  assert.equal(grid.at(91, 0), null);
});

test('a refresh fetches only what is new, and nothing when nothing is', async () => {
  let now = NOW;
  const source = archive();
  const grid = createFireWeatherGrid({ ...source, now: () => now });
  await Promise.all([grid.refresh(), grid.refresh()]);
  // 16 steps, 12 rain totals and the coastlines, once.
  assert.equal(source.state.files.length, 29);
  const first = grid.version;

  now += 20 * 60_000;
  await grid.refresh();
  assert.equal(source.state.files.length, 29);
  assert.equal(source.state.unpackers, 1);

  now += HOUR;
  await grid.refresh();
  // The new last step, and the rain total finished at noon.
  assert.deepEqual(source.state.files.slice(29).sort(), [
    '20261224/06 f006',
    '20261224/06 f030',
  ]);
  assert.notEqual(grid.version, first);
});

test('when NOAA cannot be reached the last picture stays, for half a day', async () => {
  let now = NOW;
  const warnings = [];
  const source = archive();
  const grid = createFireWeatherGrid({
    ...source,
    now: () => now,
    warn: (...words) => warnings.push(words.join(' ')),
  });
  await grid.refresh();
  const { version } = grid;

  source.state.down = true;
  now += 3 * HOUR;
  await grid.refresh();
  assert.match(warnings[0], /unreachable/);
  assert.equal(grid.version, version, 'the old picture still answers');
  assert.ok(grid.at(1, 1));
  assert.equal(source.state.stopped, 2, 'and the decoder is let go');

  // Not asked again for five minutes.
  now += 60_000;
  await grid.refresh();
  assert.equal(warnings.length, 1);
  now += 5 * 60_000;
  await grid.refresh();
  assert.equal(warnings.length, 2);

  now = NOW + 11 * HOUR;
  assert.equal(grid.version, null, 'half a day ahead is not a day ahead');
  assert.equal(grid.at(1, 1), null);

  source.state.down = false;
  await grid.refresh();
  assert.ok(grid.at(1, 1));
});

test('the real decoder runs on a thread of its own and says what is wrong', async () => {
  const warnings = [];
  const { fetchImpl } = archive();
  // No GRIB file at all: the thread must report it and then end, or this
  // test would never finish.
  const grid = createFireWeatherGrid({
    fetchImpl,
    now: () => NOW,
    warn: (...words) => warnings.push(words.join(' ')),
  });
  await grid.refresh();
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /not refreshed: \S/);
  assert.doesNotMatch(warnings[0], /the decoder stopped/);
  assert.equal(grid.version, null);
});
