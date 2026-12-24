/**
 * A week of satellite fire detections, held compactly.
 *
 * NASA reports 100,000 or more detections a day. As JavaScript objects a week
 * of them would need several hundred megabytes; as columns of numbers it is
 * about 17 bytes each, some 13 MB. The fire-area engine (`areas.js`) reads
 * these columns directly.
 *
 * Pure: no DOM, no network, no clock.
 */

const MINUTE_MS = 60_000;

/** The polar-orbiting satellites FIRMS reports, by its `satellite` code. */
export const SATELLITES = Object.freeze([
  Object.freeze({ code: 'N', name: 'Suomi-NPP', viirs: true }),
  Object.freeze({ code: 'N20', name: 'NOAA-20', viirs: true }),
  Object.freeze({ code: 'N21', name: 'NOAA-21', viirs: true }),
  Object.freeze({ code: 'A', name: 'Aqua', viirs: false }),
  Object.freeze({ code: 'T', name: 'Terra', viirs: false }),
  Object.freeze({ code: '?', name: 'Unknown satellite', viirs: false }),
]);
const UNKNOWN = SATELLITES.length - 1;

/** Other spellings FIRMS products use for the same satellites. */
const ALIASES = Object.freeze({
  1: 'N20',
  2: 'N21',
  AQUA: 'A',
  TERRA: 'T',
});

/** The index in SATELLITES for a FIRMS satellite code. */
export function satelliteIndex(code) {
  const raw = String(code ?? '')
    .trim()
    .toUpperCase();
  const found = SATELLITES.findIndex(
    (entry) => entry.code === (ALIASES[raw] ?? raw),
  );
  return found === -1 ? UNKNOWN : found;
}

/**
 * Real-time rows (version "2.0RT" or "2.0URT") cover North America only and
 * arrive hours before the global near-real-time product ("2.0NRT").
 */
export function isRealTimeVersion(version) {
  return /(^|[^N])RT$/i.test(String(version ?? '').trim());
}

const REAL_TIME_BIT = 128;

/** FIRMS acq_date "YYYY-MM-DD" + acq_time unpadded "HHMM" (UTC) → epoch ms. */
export function acquiredMs(acqDate, acqTime) {
  if (typeof acqDate !== 'string' || acqDate.length !== 10) return NaN;
  const text = String(acqTime ?? '')
    .trim()
    .padStart(4, '0');
  if (!/^\d{4}$/.test(text)) return NaN;
  const ms = Date.parse(`${acqDate}T${text.slice(0, 2)}:${text.slice(2)}:00Z`);
  return Number.isFinite(ms) ? ms : NaN;
}

const COLUMNS = Object.freeze([
  ['lat', Float32Array],
  ['lon', Float32Array],
  ['frp', Float32Array],
  ['minute', Int32Array],
  ['source', Uint8Array],
]);

export class DetectionLog {
  constructor(capacity = 1024) {
    this.size = 0;
    for (const [name, Type] of COLUMNS) this[name] = new Type(capacity);
  }

  /** Build a log from FIRMS records, as parsed by `parseFirmsCsv`. */
  static from(records) {
    const log = new DetectionLog();
    log.addRecords(records);
    return log;
  }

  get capacity() {
    return this.lat.length;
  }

  #grow() {
    const next = Math.max(1024, this.capacity * 2);
    for (const [name, Type] of COLUMNS) {
      const wider = new Type(next);
      wider.set(this[name]);
      this[name] = wider;
    }
  }

  /** Add one detection. Positions that are not on Earth are dropped. */
  push(lat, lon, frp, ms, satellite, realTime = false) {
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      !Number.isFinite(ms) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    )
      return false;
    if (this.size === this.capacity) this.#grow();
    const i = this.size;
    this.lat[i] = lat;
    this.lon[i] = lon;
    this.frp[i] = Number.isFinite(frp) ? Math.max(0, frp) : 0;
    this.minute[i] = Math.round(ms / MINUTE_MS);
    this.source[i] = satellite | (realTime ? REAL_TIME_BIT : 0);
    this.size = i + 1;
    return true;
  }

  ms(i) {
    return this.minute[i] * MINUTE_MS;
  }
  satellite(i) {
    return this.source[i] & (REAL_TIME_BIT - 1);
  }
  isViirs(i) {
    return SATELLITES[this.satellite(i)]?.viirs === true;
  }
  isRealTime(i) {
    return (this.source[i] & REAL_TIME_BIT) !== 0;
  }

  addRecords(records) {
    const stamps = new Map();
    const codes = new Map();
    for (const record of Array.isArray(records) ? records : []) {
      if (!record) continue;
      const stamp = `${record.acqDate}:${record.acqTime}`;
      let ms = stamps.get(stamp);
      if (ms === undefined) {
        ms = acquiredMs(record.acqDate, record.acqTime);
        stamps.set(stamp, ms);
      }
      let satellite = codes.get(record.satellite);
      if (satellite === undefined) {
        satellite = satelliteIndex(record.satellite);
        codes.set(record.satellite, satellite);
      }
      this.push(
        record.lat,
        record.lon,
        record.frp,
        ms,
        satellite,
        record.realTime === true,
      );
    }
    return this;
  }

  /** Keep only the detections a test accepts, in place. */
  #filter(keep) {
    let write = 0;
    for (let read = 0; read < this.size; read += 1) {
      if (!keep(read)) continue;
      if (write !== read)
        for (const [name] of COLUMNS) this[name][write] = this[name][read];
      write += 1;
    }
    this.size = write;
    return this;
  }

  /** A copy holding only part of the log. */
  where(keep) {
    const copy = new DetectionLog(1024);
    for (let i = 0; i < this.size; i += 1) {
      if (!keep(i)) continue;
      if (copy.size === copy.capacity) copy.#grow();
      for (const [name] of COLUMNS) copy[name][copy.size] = this[name][i];
      copy.size += 1;
    }
    return copy;
  }

  /** Forget detections older than a moment. */
  dropBefore(ms) {
    const minute = Math.round(ms / MINUTE_MS);
    return this.#filter((i) => this.minute[i] >= minute);
  }

  #append(other, i) {
    if (this.size === this.capacity) this.#grow();
    for (const [name] of COLUMNS) this[name][this.size] = other[name][i];
    this.size += 1;
  }

  /** Per satellite, the first and last minute held. */
  #reach() {
    const reach = new Map();
    for (let i = 0; i < this.size; i += 1) {
      const satellite = this.satellite(i);
      const minute = this.minute[i];
      const entry = reach.get(satellite);
      if (!entry) reach.set(satellite, { first: minute, last: minute });
      else {
        entry.first = Math.min(entry.first, minute);
        entry.last = Math.max(entry.last, minute);
      }
    }
    return reach;
  }

  /**
   * Take in a newer delivery that repeats part of what is already here. For
   * each satellite in the delivery, everything held from the delivery's first
   * minute on is replaced; satellites it does not mention are left alone, so
   * one failed source never erases what is known.
   */
  merge(records) {
    const incoming = DetectionLog.from(records);
    const reach = incoming.#reach();
    this.#filter(
      (i) => this.minute[i] < (reach.get(this.satellite(i))?.first ?? Infinity),
    );
    for (let i = 0; i < incoming.size; i += 1) this.#append(incoming, i);
    return this;
  }

  /**
   * Take in an older, longer delivery (a week's file). It replaces what is
   * held inside its own time span, per satellite; anything newer stays.
   */
  absorb(other) {
    const reach = other.#reach();
    this.#filter((i) => {
      const span = reach.get(this.satellite(i));
      return !span || this.minute[i] < span.first || this.minute[i] > span.last;
    });
    for (let i = 0; i < other.size; i += 1) this.#append(other, i);
    return this;
  }

  /** First and last detection times held, UTC ms, or null when empty. */
  span() {
    if (!this.size) return null;
    let first = Infinity;
    let last = -Infinity;
    for (let i = 0; i < this.size; i += 1) {
      first = Math.min(first, this.minute[i]);
      last = Math.max(last, this.minute[i]);
    }
    return { first: first * MINUTE_MS, last: last * MINUTE_MS };
  }

  /** The log as bytes: a count, then each column. */
  toBytes() {
    const header = new Uint32Array([LOG_FORMAT, this.size]);
    const parts = [
      header,
      ...COLUMNS.map(([name]) => this[name].subarray(0, this.size)),
    ].map(
      (view) => new Uint8Array(view.buffer, view.byteOffset, view.byteLength),
    );
    const bytes = new Uint8Array(
      parts.reduce((total, part) => total + part.byteLength, 0),
    );
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.byteLength;
    }
    return bytes;
  }

  /** Read `toBytes()` back; null when the bytes are not a whole log. */
  static fromBytes(bytes) {
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8) return null;
    // A copy, because column views need their own alignment.
    const buffer = bytes.slice().buffer;
    const [format, size] = new Uint32Array(buffer, 0, 2);
    const width = COLUMNS.reduce(
      (total, [, Type]) => total + Type.BYTES_PER_ELEMENT,
      0,
    );
    if (format !== LOG_FORMAT || bytes.byteLength !== 8 + size * width)
      return null;
    const log = new DetectionLog(1);
    let offset = 8;
    for (const [name, Type] of COLUMNS) {
      log[name] = new Type(
        buffer.slice(offset, offset + size * Type.BYTES_PER_ELEMENT),
      );
      offset += size * Type.BYTES_PER_ELEMENT;
    }
    log.size = size;
    return log;
  }
}
const LOG_FORMAT = 0x46495231; // "FIR1"

/**
 * Reads FIRMS CSV that arrives in pieces, straight into a log, so a 30 MB
 * file never has to exist as one string.
 */
export class CsvReader {
  #log;
  #rest = '';
  #columns = null;
  #stamps = new Map();
  rows = 0;

  constructor(log) {
    this.#log = log;
  }

  write(text) {
    const lines = (this.#rest + text).split('\n');
    this.#rest = lines.pop();
    for (const line of lines) this.#line(line);
  }

  /** Finish; false when the text was not FIRMS CSV at all. */
  end() {
    if (this.#rest) this.#line(this.#rest);
    this.#rest = '';
    return this.#columns !== null;
  }

  #line(raw) {
    const line = raw.trim();
    if (!line) return;
    const cells = line.split(',');
    if (!this.#columns) {
      const names = cells.map((name) => name.trim().toLowerCase());
      const columns = {};
      for (const name of [
        'latitude',
        'longitude',
        'frp',
        'acq_date',
        'acq_time',
        'satellite',
        'version',
      ])
        columns[name] = names.indexOf(name);
      if (
        [
          columns.latitude,
          columns.longitude,
          columns.frp,
          columns.acq_date,
          columns.acq_time,
        ].some((index) => index === -1)
      )
        throw new Error('not FIRMS CSV');
      columns.count = names.length;
      this.#columns = columns;
      return;
    }
    const at = this.#columns;
    if (cells.length < at.count) return;
    if (!cells[at.latitude].trim() || !cells[at.longitude].trim()) return;
    const stamp = `${cells[at.acq_date]}:${cells[at.acq_time]}`;
    let ms = this.#stamps.get(stamp);
    if (ms === undefined) {
      ms = acquiredMs(cells[at.acq_date], cells[at.acq_time]);
      this.#stamps.set(stamp, ms);
    }
    const added = this.#log.push(
      Number(cells[at.latitude]),
      Number(cells[at.longitude]),
      Number(cells[at.frp]),
      ms,
      satelliteIndex(cells[at.satellite]),
      isRealTimeVersion(cells[at.version]),
    );
    if (added) this.rows += 1;
  }
}
