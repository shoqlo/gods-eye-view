/**
 * Fire weather for the whole world, held in memory: what `/api/fire-watch`
 * puts beside every fire and `/api/fire-weather` answers from.
 *
 * Source: NOAA's Global Forecast System from its public bucket: public domain,
 * no key and no daily allowance. Every three hours from a day ago to a day
 * ahead, on the model's own 0.25° grid: temperature, humidity, wind and gusts,
 * plus the rain of the last three days. A past hour is what the model said of
 * it three to eight hours before, so both days come from the same instrument.
 *
 * What it is not: a local forecast. One square is up to 28 km wide and
 * averages a ridge with the valley below it, so canyon winds and sea breezes
 * are missed.
 *
 * A published field never changes, so a refresh fetches only what is new: all
 * of it (about 65 MB) at the start, then one more step every three hours and
 * the day ahead whenever NOAA publishes, four times a day.
 */

import { Worker } from 'node:worker_threads';
import { assessFireWeather } from '../../src/data/fireWeather.js';
import { FIELDS, GRID } from './fireWeatherFields.js';
import { fetchRange, fetchText, parseGfsIdx } from './wind/gfs.js';
import {
  GFS_BUCKET,
  gfsObjectKey,
  selectLatestGfsCycle,
} from './wind/catalog.js';

const HOUR = 3_600_000;
const STEP_HOURS = 3;
const STEP = STEP_HOURS * HOUR;
/** NOAA starts a run every six hours. */
const CYCLE = 6 * HOUR;

const REFRESH_TIMEOUT_MS = 10 * 60_000;
/** After a failure, and while a new run is still being published. */
const RETRY_MS = 5 * 60_000;
/** Past this most of the day ahead is behind us: better none than half. */
const EXPIRES_MS = 12 * HOUR;
const PARALLEL_FILES = 3;

const STEP_FIELDS = Object.freeze(['temperature', 'humidity', 'wind', 'gust']);

const floorTo = (ms, step) => Math.floor(ms / step) * step;

/** How much more water the air could take up, in kPa (Tetens). */
function vapourPressureDeficitKpa(temperatureC, humidityPct) {
  const saturated =
    0.6108 * Math.exp((17.27 * temperatureC) / (temperatureC + 237.3));
  return saturated * (1 - humidityPct / 100);
}

/**
 * Which forecasts make up the picture at one moment: 16 three-hour steps, the
 * day behind and the day ahead, and twelve six-hour rain totals.
 * @returns {{id: string, at: number, run: number,
 *   steps: Array<{time: number, run: number}>,
 *   rain: Array<{time: number, run: number}>}}
 */
export function planFireWeather(nowMs) {
  const latest = selectLatestGfsCycle(nowMs);
  const run = Date.UTC(
    Number(latest.date.slice(0, 4)),
    Number(latest.date.slice(4, 6)) - 1,
    Number(latest.date.slice(6, 8)),
    latest.hour,
  );
  const at = floorTo(nowMs, STEP);
  const steps = [];
  for (let time = at - 21 * HOUR; time <= at + 24 * HOUR; time += STEP)
    steps.push({ time, run: Math.min(run, floorTo(time - STEP, CYCLE)) });
  const rain = [];
  const lastTotal = floorTo(at, CYCLE);
  for (let i = 11; i >= 0; i -= 1) {
    const time = lastTotal - i * CYCLE;
    rain.push({ time, run: time - CYCLE });
  }
  return { id: `${at}:${run}`, at, run, steps, rain };
}

const fileUrl = ({ time, run }) => {
  const day = new Date(run);
  return `https://${GFS_BUCKET}.s3.amazonaws.com/${gfsObjectKey({
    date: day.toISOString().slice(0, 10).replaceAll('-', ''),
    hour: day.getUTCHours(),
    forecastHour: (time - run) / HOUR,
  })}`;
};

/** A thread that unpacks fields until it is stopped. */
function startUnpacker() {
  const worker = new Worker(new URL('./fireWeatherWorker.js', import.meta.url));
  const waiting = new Map();
  let last = 0;
  const failAll = (error) => {
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  worker.on('message', ({ id, bytes, error }) => {
    const job = waiting.get(id);
    waiting.delete(id);
    if (error) job?.reject(new Error(error));
    else job?.resolve(bytes);
  });
  worker.on('error', failAll);
  worker.on('exit', () => failAll(new Error('the decoder stopped')));
  return {
    unpack: (name, packed) =>
      new Promise((resolve, reject) => {
        last += 1;
        waiting.set(last, { resolve, reject });
        worker.postMessage({ id: last, name, packed });
      }),
    stop: () => worker.terminate(),
  };
}

export function createFireWeatherGrid({
  fetchImpl = fetch,
  createUnpacker = startUnpacker,
  now = () => Date.now(),
  warn = (...words) => console.warn('[fire-weather]', ...words),
} = {}) {
  /** Everything loaded so far, by what it is. */
  const parts = new Map();
  let snapshot = null;
  let loading = null;
  let failedAt = -Infinity;

  /** Some fields of one file: `{ temperature: Uint8Array, … }`. */
  async function readFields(entry, names, { unpack, signal }) {
    const url = fileUrl(entry);
    const { messages } = parseGfsIdx(
      (await fetchText({ url: `${url}.idx`, fetchImpl, signal })).toString(),
    );
    const fetchMessage = ([variable, level]) => {
      const index = messages.findIndex(
        (message) => message.variable === variable && message.level === level,
      );
      if (index < 0 || !messages[index + 1])
        throw new Error(`no ${variable} at ${level}`);
      return fetchRange({
        url,
        start: messages[index].offset,
        end: messages[index + 1].offset - 1,
        fetchImpl,
        signal,
      });
    };
    return Object.fromEntries(
      await Promise.all(
        names.map(async (name) => [
          name,
          await unpack(
            name,
            await Promise.all(FIELDS[name].from.map(fetchMessage)),
          ),
        ]),
      ),
    );
  }

  async function load() {
    const plan = planFireWeather(now());
    if (snapshot?.id === plan.id) return;
    const wanted = new Map();
    for (const entry of plan.steps)
      wanted.set(`step:${entry.run}:${entry.time}`, [entry, STEP_FIELDS]);
    for (const entry of plan.rain)
      wanted.set(`rain:${entry.run}:${entry.time}`, [entry, ['rain']]);
    // Coastlines stay where they are: read once.
    wanted.set('land', [plan.steps[0], ['land']]);

    const missing = [...wanted].filter(([key]) => !parts.has(key));
    const unpacker = createUnpacker();
    try {
      const work = {
        unpack: unpacker.unpack,
        signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      };
      await Promise.all(
        Array.from({ length: PARALLEL_FILES }, async () => {
          for (let next = missing.shift(); next; next = missing.shift()) {
            const [key, [entry, names]] = next;
            parts.set(key, await readFields(entry, names, work));
          }
        }),
      );
    } finally {
      await unpacker.stop();
    }
    const part = (kind, { run, time }) => parts.get(`${kind}:${run}:${time}`);
    snapshot = {
      ...plan,
      fetchedAt: now(),
      steps: plan.steps.map((entry) => ({ ...entry, ...part('step', entry) })),
      rain: plan.rain.map((entry) => part('rain', entry).rain),
      land: parts.get('land').land,
    };
    for (const key of parts.keys()) if (!wanted.has(key)) parts.delete(key);
  }

  /** Bring the picture up to date; one at a time. Never throws. */
  function refresh() {
    if (!loading && now() - failedAt >= RETRY_MS)
      loading = load()
        .catch((error) => {
          failedAt = now();
          warn('not refreshed:', error?.message || error);
        })
        .finally(() => {
          loading = null;
        });
    return loading ?? Promise.resolve();
  }

  const current = () =>
    snapshot && now() - snapshot.at < EXPIRES_MS ? snapshot : null;

  /**
   * The square that speaks for a point: the nearest of the four around it that
   * is land, so a fire on the coast is not given the weather out at sea.
   */
  function squareOf(land, lat, lon) {
    const y = (90 - lat) / GRID.cellDeg;
    const x = (((lon % 360) + 360) % 360) / GRID.cellDeg;
    const narrow = Math.cos((lat * Math.PI) / 180);
    let best = null;
    for (const row of [Math.floor(y), Math.floor(y) + 1])
      for (const column of [Math.floor(x), Math.floor(x) + 1]) {
        const index = Math.min(GRID.ny - 1, row) * GRID.nx + (column % GRID.nx);
        const far =
          Math.hypot(row - y, (column - x) * narrow) + (land[index] ? 0 : 10);
        if (!best || far < best.far) best = { index, far };
      }
    return best.index;
  }

  /**
   * The fire weather at a point, in the form of `assessFireWeather`.
   * @returns {?object} null while nothing is loaded.
   */
  function at(lat, lon) {
    const data = current();
    if (!data || !(Math.abs(lat) <= 90) || !Number.isFinite(lon)) return null;
    const square = squareOf(data.land, lat, lon);
    const hourly = {
      time: [],
      temperature_2m: [],
      relative_humidity_2m: [],
      wind_speed_10m: [],
      wind_gusts_10m: [],
      vapour_pressure_deficit: [],
      precipitation: [],
    };
    for (const step of data.steps) {
      const read = (name) => FIELDS[name].read(step[name][square]);
      const temperature = read('temperature');
      const humidity = read('humidity');
      hourly.time.push(new Date(step.time).toISOString());
      hourly.temperature_2m.push(temperature);
      hourly.relative_humidity_2m.push(humidity);
      hourly.wind_speed_10m.push(read('wind'));
      hourly.wind_gusts_10m.push(read('gust'));
      hourly.vapour_pressure_deficit.push(
        vapourPressureDeficitKpa(temperature, humidity),
      );
      hourly.precipitation.push(null);
    }
    // One total for the three days, on the step that is now.
    hourly.precipitation[data.steps.findIndex(({ time }) => time === data.at)] =
      data.rain.reduce((sum, mm) => sum + FIELDS.rain.read(mm[square]), 0);
    return assessFireWeather({ hourly }, now(), { stepHours: STEP_HOURS });
  }

  return {
    refresh,
    at,
    /** Changes with the picture; null while there is none. */
    get version() {
      return current()?.id ?? null;
    },
    /** What the picture is made of, for whoever quotes it. */
    get about() {
      const data = current();
      return data
        ? {
            status: 'ok',
            model: 'NOAA GFS 0.25°',
            run: new Date(data.run).toISOString(),
            fetchedAt: data.fetchedAt,
          }
        : { status: 'unavailable' };
    },
  };
}

/** One picture for every route that needs it. */
export const fireWeatherGrid = createFireWeatherGrid();
