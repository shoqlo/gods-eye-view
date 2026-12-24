/**
 * The last week of satellite fire detections, kept on the server.
 *
 * The live FIRMS feed carries about two days (less with a MAP_KEY, whose
 * "two days" are the current and previous UTC dates). Telling a new fire from
 * one that came out from under cloud, or a wildfire from a gas flare, needs a
 * week. This keeps one, in `.gev-cache/fire-history.bin` (about 13 MB):
 *
 *  - on first start it reads NASA's public seven-day files (about 65 MB);
 *  - after that every two-day delivery is merged in, so nothing is downloaded
 *    twice and a restart costs nothing;
 *  - if the server was off for more than a day, or the files could not be read,
 *    it tries NASA's seven-day files again, at most every ten minutes.
 *
 * Without it the fire list still works; it only knows less about the past.
 */

import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { CsvReader, DetectionLog } from '../../src/wildfire/detections.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
/** Seven whole days plus the wait for the newest passes. */
const KEEP_MS = 7.5 * DAY_MS;
/** With at least this much history a restart does not need NASA's files. */
const ENOUGH_MS = 6 * DAY_MS;
/** The two-day feed closes a gap up to this long since the last detection. */
const MAX_GAP_MS = 20 * HOUR_MS;
const RETRY_MS = 10 * 60_000;
const SEED_TIMEOUT_MS = 120_000;
const SEED_MAX_BYTES = 200 * 1024 * 1024;

const BASE = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/';
export const SEED_FILES = Object.freeze([
  'noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv',
  'noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv',
  'suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv',
  'modis-c6.1/csv/MODIS_C6_1_Global_7d.csv',
]);

/** Read one seven-day file into its own log, piece by piece. */
async function readSeedFile(file, fetchImpl) {
  const log = new DetectionLog(1 << 16);
  const reader = new CsvReader(log);
  const response = await fetchImpl(BASE + file, {
    signal: AbortSignal.timeout(SEED_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${response.status}`);
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > SEED_MAX_BYTES) throw new Error('file larger than expected');
    reader.write(decoder.decode(chunk, { stream: true }));
  }
  if (!reader.end()) throw new Error('empty file');
  return log;
}

export function createFireHistory({
  cacheDir = path.join(process.cwd(), '.gev-cache'),
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  seedAllowed = () => String(process.env.FIRMS_KEYLESS ?? '') !== '0',
  warn = console.warn,
} = {}) {
  const file = cacheDir ? path.join(cacheDir, 'fire-history.bin') : null;
  let log = new DetectionLog(1024);
  let loading = null;
  let lastAttempt = -Infinity;
  let seeding = null;
  let writing = Promise.resolve();

  /** Whether the history reaches back a week without a hole near the end. */
  function complete() {
    const span = log.span();
    return Boolean(
      span &&
      now() - span.first >= ENOUGH_MS &&
      now() - span.last <= MAX_GAP_MS,
    );
  }

  async function readDisk() {
    if (!file) return;
    try {
      const saved = DetectionLog.fromBytes(
        new Uint8Array(await fsp.readFile(file)),
      );
      if (saved) log = saved.dropBefore(now() - KEEP_MS);
      else warn('[fire-history] saved history was unreadable; starting again');
    } catch (error) {
      if (error?.code !== 'ENOENT')
        warn('[fire-history] could not read saved history:', error?.message);
    }
  }

  /** One write at a time, each beside and then renamed over the last. */
  function writeDisk() {
    writing = writing.then(saveNow);
    return writing;
  }

  async function saveNow() {
    if (!file || !log.size) return;
    try {
      await fsp.mkdir(cacheDir, { recursive: true });
      await fsp.writeFile(`${file}.part`, log.toBytes());
      await fsp.rename(`${file}.part`, file);
    } catch (error) {
      warn('[fire-history] could not save history:', error?.message);
    }
  }

  async function seed() {
    lastAttempt = now();
    let read = 0;
    for (const name of SEED_FILES) {
      try {
        const part = await readSeedFile(name, fetchImpl);
        // Whatever is newer than NASA's file is already here; keep it.
        const span = part.span();
        if (span) {
          log.absorb(part);
          read += 1;
        }
      } catch (error) {
        warn(
          `[fire-history] ${path.basename(name)} not read:`,
          error?.message || error,
        );
      }
    }
    if (read) {
      log.dropBefore(now() - KEEP_MS);
      await writeDisk();
    }
    return read > 0;
  }

  return {
    /** The log itself. Read it only between awaits: `merge` changes it. */
    get log() {
      return log;
    },

    /** Load what is on disk; safe to call many times. */
    load() {
      loading ??= readDisk();
      return loading;
    },

    /**
     * Fetch NASA's seven-day files if the history is short. Resolves to true
     * when they added something. One attempt at a time, ten minutes apart.
     */
    async fill() {
      await this.load();
      if (seeding) return seeding;
      if (!seedAllowed() || complete() || now() - lastAttempt < RETRY_MS)
        return false;
      seeding = seed().finally(() => {
        seeding = null;
      });
      return seeding;
    },

    /** Add a two-day delivery and forget what is over a week old. */
    async merge(records) {
      await this.load();
      if (Array.isArray(records) && records.length) {
        log.merge(records);
        log.dropBefore(now() - KEEP_MS);
        await writeDisk();
      }
      return log;
    },

    complete,
  };
}
