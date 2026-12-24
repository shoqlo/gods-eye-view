/**
 * Fire areas: worldwide satellite fire detections grouped into places that
 * are burning, with how each is changing.
 *
 * Input is a log of NASA FIRMS detections (VIIRS and MODIS), ideally the last
 * seven days (`detections.js`). The latest detections are binned on a 0.05°
 * grid (about 5 km) and touching cells are joined into one area. Older ones
 * give each area its past: its seven-day history, whether it is really new,
 * and whether it is a permanent source such as a volcano or a gas flare.
 *
 * How change is measured. A polar orbiter sees a place at about 13:30 and
 * 01:30 local solar time, data arrive about 3 h later, and a fire burns far
 * harder by day than by night. Comparing "the last 24 hours by the clock" with
 * the 24 before therefore compares different sets of passes, and the answer
 * drifts through the day with no new data. So time is cut into half days that
 * each hold one round of passes (07:30–19:30 and 19:30–07:30 local solar
 * time), and the latest day round and night round are compared with the same
 * rounds one day earlier:
 *
 *  - only VIIRS counts (one instrument type, one pixel size);
 *  - only satellites that reported in both rounds count, so an outage or a
 *    late satellite does not read as a fire dying down;
 *  - fire radiative power (FRP, megawatts) is averaged per satellite pass, so
 *    a place seen twice where swaths overlap does not read as twice the fire;
 *  - a change is only called growing or easing when it is larger than the
 *    noise expected from the readings themselves (see TREND_NOISE).
 *
 * What it is not: a perimeter, a forecast, or proof of a wildfire. Satellite
 * heat also comes from crop burning, volcanoes, gas flares and industry, and
 * cloud or smoke can hide a fire for a pass. The labels say so.
 *
 * Pure: no DOM, no network, no clock (callers pass `now`).
 */

import { SATELLITES } from './detections.js';

export const AREA_VERSION = '2.0.0';

export const CELL_DEG = 0.05;
export const HOUR_MS = 3_600_000;
/** One round of satellite passes. */
export const ROUND_MS = 12 * HOUR_MS;
/** Rounds start at 07:30 and 19:30 local solar time, far from any pass. */
const ROUND_START_MS = 7.5 * HOUR_MS;
/** VIIRS crosses about six hours into each round (13:30 and 01:30). */
const PASS_CENTRE_MS = 6 * HOUR_MS;

/** A change smaller than this is never called growing or easing. */
export const GROWING_PCT = 25;
export const EASING_PCT = -20; // the same factor as +25%, the other way

/**
 * Two days of an unchanged source still differ: view angle, cloud, and which
 * pixels cross the detection threshold. SOURCE is the spread (standard
 * deviation of the natural log of the ratio) seen between days on steady gas
 * flares and volcanoes with many detections; the spread from few detections is
 * added per area. SCORE is how many such spreads a change must exceed to be
 * named (1.64: about 1 in 20 each way by chance).
 */
export const TREND_NOISE = Object.freeze({ source: 0.3, score: 1.64 });

/**
 * Touching cells can chain across a whole savanna in the burning season. A
 * group wider than this is split into tiles of TILE_DEG, so an "area" stays a
 * place a person can look at rather than a region.
 */
export const MAX_SPAN_DEG = 1;
export const TILE_DEG = 0.5;

/** Below both of these an area is too faint to list (a stray hot pixel). */
const MIN_DETECTIONS = 3;
const MIN_PEAK_FRP = 20;
const FORWARD_SLACK_MS = 2 * HOUR_MS;
/**
 * Of the five hours around a pass, how many need a detection from anywhere in
 * the world to show that a satellite was working. On a quiet December night
 * one or two hours can be empty; an outage empties more.
 */
const WORKING_HOURS = 3;
/** Detections closer in time than this, from one satellite, are one pass. */
const SAME_PASS_MIN = 30;

/**
 * How far back the detections that make up an area reach: the latest day and
 * night rounds, the two before them, and up to a day's wait for a round to
 * finish. Older detections only add history to areas found this way.
 */
export const GROUP_MS = 58 * HOUR_MS;
/** Half-day rounds of history given with each area. */
export const HISTORY_ROUNDS = 14;

/**
 * A permanent heat source keeps burning in the same spot: a wildfire moves on
 * once it has used up its fuel. An area is set aside when most of its power
 * comes from 2-km spots that were lit on at least DAYS of the last seven.
 * Checked in December 2026 against 15 volcanoes, gas flares and steelworks
 * then visible: 12 were caught. A slow fire that smoulders for days in one
 * place can be caught too, so these areas are listed apart, never dropped.
 */
export const PERMANENT = Object.freeze({ spotDeg: 0.02, days: 5, share: 0.6 });
const finite = (value) => typeof value === 'number' && Number.isFinite(value);

/** Which half-day round of passes a moment falls in, at a longitude. */
export function roundOf(ms, lon) {
  return Math.floor((ms + (lon / 15) * HOUR_MS - ROUND_START_MS) / ROUND_MS);
}

/** When a round starts, UTC ms. */
export function roundStart(round, lon) {
  return round * ROUND_MS + ROUND_START_MS - (lon / 15) * HOUR_MS;
}

/** Whether a round is the daytime one. */
export function isDayRound(round) {
  return ((round % 2) + 2) % 2 === 0;
}

/**
 * Hours after the nominal pass time by which every pass of a round is over.
 * Away from the equator swaths overlap and passes spread over more hours.
 */
function passTailMs(lat) {
  return (1.25 + Math.abs(lat) / 40) * HOUR_MS;
}

/**
 * What each VIIRS satellite delivered: from when, until when, which hours.
 * Exported for `scripts/wildfire/validate-trend.mjs`.
 */
export class Coverage {
  constructor(log, newestMinute) {
    this.satellites = new Map();
    for (let i = 0; i < log.size; i += 1) {
      if (log.minute[i] > newestMinute || !log.isViirs(i)) continue;
      const satellite = log.satellite(i);
      let entry = this.satellites.get(satellite);
      if (!entry) {
        entry = {
          first: Infinity,
          last: -Infinity,
          hours: new Set(),
          hour: null,
        };
        this.satellites.set(satellite, entry);
      }
      const minute = log.minute[i];
      entry.first = Math.min(entry.first, minute);
      const hour = Math.floor(minute / 60);
      if (hour !== entry.hour) {
        entry.hours.add(hour);
        entry.hour = hour;
      }
      // North American real-time rows run hours ahead of the global product,
      // so they do not show that other regions have been delivered yet.
      if (!log.isRealTime(i)) entry.last = Math.max(entry.last, minute);
    }
    for (const entry of this.satellites.values()) {
      entry.first *= 60_000;
      entry.last *= 60_000;
    }
    this.memo = new Map();
  }
  latest() {
    let last = -Infinity;
    for (const entry of this.satellites.values())
      last = Math.max(last, entry.last);
    return last;
  }
  /**
   * Satellites that sent data from anywhere in the world around that round's
   * pass, and whose data go back far enough to hold all of it.
   */
  reporting(round, lon) {
    // Passes move slowly with longitude; half-degree steps share an answer.
    const key = `${round}:${Math.round(lon * 2)}`;
    let list = this.memo.get(key);
    if (list) return list;
    const centre = roundStart(round, lon) + PASS_CENTRE_MS;
    const from = Math.floor((centre - 2 * HOUR_MS) / HOUR_MS);
    list = [];
    for (const [satellite, entry] of this.satellites) {
      if (entry.first > centre - 2 * HOUR_MS) continue;
      let working = 0;
      for (let hour = from; hour <= from + 4; hour += 1)
        if (entry.hours.has(hour)) working += 1;
      if (working >= WORKING_HOURS) list.push(satellite);
    }
    this.memo.set(key, list);
    return list;
  }
  /** Reporting satellites whose data have moved past that round's passes. */
  finished(round, lat, lon) {
    const over = roundStart(round, lon) + PASS_CENTRE_MS + passTailMs(lat);
    return this.reporting(round, lon).filter(
      (satellite) => this.satellites.get(satellite).last >= over,
    );
  }
}

/** One number for a 0.05° cell. */
export const cellKey = (ci, cj) => (ci + 2000) * 10_000 + (cj + 5000);

/**
 * Group detections into fire areas.
 * @param {import('./detections.js').DetectionLog} log
 * @param {{now: number, keepPoints?: number}} options
 * @returns {Array<object>} areas, most powerful first
 */
export function buildFireAreas(log, { now, keepPoints = 600 } = {}) {
  if (!finite(now)) throw new TypeError('now is required');
  const newestMinute = Math.floor((now + FORWARD_SLACK_MS) / 60_000);
  const coverage = new Coverage(log, newestMinute);

  // Data time: the newest thing the satellites have told us. Everything about
  // an area is judged against this, never against the wall clock.
  let asOf = coverage.latest();
  if (!finite(asOf)) {
    let newest = -Infinity;
    for (let i = 0; i < log.size; i += 1)
      if (log.minute[i] <= newestMinute)
        newest = Math.max(newest, log.minute[i]);
    if (!finite(newest)) return [];
    asOf = newest * 60_000;
  }

  const groupFrom = (asOf - GROUP_MS) / 60_000;
  const cells = new Map();
  for (let i = 0; i < log.size; i += 1) {
    const minute = log.minute[i];
    if (minute < groupFrom || minute > newestMinute) continue;
    const ci = Math.floor(log.lat[i] / CELL_DEG);
    const cj = Math.floor(log.lon[i] / CELL_DEG);
    const key = cellKey(ci, cj);
    let cell = cells.get(key);
    if (!cell) {
      cell = { key, ci, cj, parent: key, recent: [], older: [] };
      cells.set(key, cell);
    }
    cell.recent.push(i);
  }

  // Older detections join the cell they fall in, or else one that touches it.
  const homes = new Map();
  for (let i = 0; i < log.size; i += 1) {
    if (log.minute[i] >= groupFrom) continue;
    const ci = Math.floor(log.lat[i] / CELL_DEG);
    const cj = Math.floor(log.lon[i] / CELL_DEG);
    const key = cellKey(ci, cj);
    let home = homes.get(key);
    if (home === undefined) {
      home = cells.get(key) ?? null;
      for (let di = -1; di <= 1 && !home; di += 1)
        for (let dj = -1; dj <= 1 && !home; dj += 1)
          home = cells.get(cellKey(ci + di, cj + dj)) ?? null;
      homes.set(key, home);
    }
    home?.older.push(i);
  }

  // Union touching cells (8-neighbourhood), path-halving find.
  const find = (key) => {
    let cell = cells.get(key);
    while (cell.parent !== key) {
      const parent = cells.get(cell.parent);
      cell.parent = parent.parent;
      key = cell.parent;
      cell = cells.get(key);
    }
    return key;
  };
  for (const [key, cell] of cells) {
    for (let di = -1; di <= 1; di += 1)
      for (let dj = -1; dj <= 1; dj += 1) {
        if (!di && !dj) continue;
        const other = cellKey(cell.ci + di, cell.cj + dj);
        if (!cells.has(other)) continue;
        const a = find(key);
        const b = find(other);
        if (a !== b) cells.get(a).parent = b;
      }
  }

  const groups = new Map();
  for (const [key, cell] of cells) {
    const root = find(key);
    let group = groups.get(root);
    if (!group) {
      group = [];
      groups.set(root, group);
    }
    group.push(cell);
  }

  const areas = [];
  for (const group of groups.values()) {
    for (const piece of splitWide(group)) {
      const area = summarise(piece, { log, asOf, coverage, keepPoints });
      if (area) areas.push(area);
    }
  }
  areas.sort((a, b) => b.powerMw - a.powerMw || b.detections - a.detections);
  return areas;
}

/** When the newest global satellite data in a log were taken, UTC ms. */
export function dataTime(log, now) {
  const latest = new Coverage(
    log,
    Math.floor((now + FORWARD_SLACK_MS) / 60_000),
  ).latest();
  return finite(latest) ? latest : null;
}

function splitWide(group) {
  let minI = Infinity;
  let maxI = -Infinity;
  let minJ = Infinity;
  let maxJ = -Infinity;
  for (const cell of group) {
    minI = Math.min(minI, cell.ci);
    maxI = Math.max(maxI, cell.ci);
    minJ = Math.min(minJ, cell.cj);
    maxJ = Math.max(maxJ, cell.cj);
  }
  const limit = MAX_SPAN_DEG / CELL_DEG;
  if (maxI - minI < limit && maxJ - minJ < limit) return [group];
  const per = Math.round(TILE_DEG / CELL_DEG);
  const tiles = new Map();
  for (const cell of group) {
    const key = `${Math.floor(cell.ci / per)}:${Math.floor(cell.cj / per)}`;
    let tile = tiles.get(key);
    if (!tile) {
      tile = [];
      tiles.set(key, tile);
    }
    tile.push(cell);
  }
  return [...tiles.values()];
}

/** Below this many matched readings on either day no percentage is given. */
export const MIN_READINGS_FOR_PCT = 5;
/** About the faintest single fire pixel VIIRS reports, MW. */
const FAINTEST_MW = 2;

/** How many separate passes a satellite's detections came from. */
function countPasses(minutes) {
  minutes.sort((a, b) => a - b);
  let passes = 1;
  for (let i = 1; i < minutes.length; i += 1)
    if (minutes[i] - minutes[i - 1] > SAME_PASS_MIN) passes += 1;
  return passes;
}

/**
 * Mean fire power per satellite pass in one round, over the given satellites.
 * A satellite that reported but saw nothing here counts as zero. `square` is
 * the sum of squared contributions: with few or uneven detections it is large
 * against the total, which is how the noise test knows not to trust them.
 */
export function roundPower(log, indices, satellites) {
  let total = 0;
  let square = 0;
  let readings = 0;
  for (const satellite of satellites) {
    const seen = indices.filter((i) => log.satellite(i) === satellite);
    if (!seen.length) continue;
    const passes = countPasses(seen.map((i) => log.minute[i]));
    const weight = 1 / (passes * satellites.length);
    for (const i of seen) {
      total += log.frp[i] * weight;
      square += (log.frp[i] * weight) ** 2;
    }
    readings += seen.length;
  }
  return { total, square, readings };
}

/** The latest day and night rounds against the same rounds a day earlier. */
function compareDays(log, rounds, { lat, lon }, { asOf, coverage }) {
  let latest = roundOf(asOf, lon);
  for (
    let step = 0;
    step < 4 && !coverage.finished(latest, lat, lon).length;
    step += 1
  )
    latest -= 1;

  const sum = { now: 0, before: 0, nowSquare: 0, beforeSquare: 0 };
  let nowReadings = 0;
  let beforeReadings = 0;
  let pairs = 0;
  for (const round of [latest, latest - 1]) {
    const dayBefore = coverage.reporting(round - 2, lon);
    const both = coverage
      .finished(round, lat, lon)
      .filter((satellite) => dayBefore.includes(satellite));
    if (!both.length) continue;
    const after = roundPower(log, rounds.get(round) ?? [], both);
    const earlier = roundPower(log, rounds.get(round - 2) ?? [], both);
    sum.now += after.total;
    sum.nowSquare += after.square;
    sum.before += earlier.total;
    sum.beforeSquare += earlier.square;
    nowReadings += after.readings;
    beforeReadings += earlier.readings;
    pairs += 1;
  }
  return {
    latest,
    since: roundStart(latest - 1, lon),
    previousSince: roundStart(latest - 3, lon),
    pairs,
    now: pairs ? sum.now / pairs : null,
    before: pairs ? sum.before / pairs : null,
    nowSquare: pairs ? sum.nowSquare / pairs ** 2 : 0,
    beforeSquare: pairs ? sum.beforeSquare / pairs ** 2 : 0,
    nowReadings,
    beforeReadings,
  };
}

/**
 * The satellites a round's power is averaged over: all that reported, or, for
 * a round still coming in, those that have already seen this place burn. One
 * that has not flown over yet is not a zero.
 */
function observers(log, indices, round, lon, { latest, coverage }) {
  if (round <= latest) return coverage.reporting(round, lon);
  return [...new Set(indices.map((i) => log.satellite(i)))];
}

/**
 * Mean power per pass for each of the last HISTORY_ROUNDS half-day rounds,
 * oldest first, plus the round in progress if it has already seen something.
 * `null` means no satellite data for that round; 0 means the satellites looked
 * and saw no fire (or it was hidden).
 */
function roundHistory(log, rounds, { lon }, { latest, coverage }) {
  const first = latest - HISTORY_ROUNDS + 1;
  const powerMw = [];
  const last = rounds.has(latest + 1) ? latest + 1 : latest;
  for (let round = first; round <= last; round += 1) {
    const indices = rounds.get(round) ?? [];
    const satellites = observers(log, indices, round, lon, {
      latest,
      coverage,
    });
    powerMw.push(
      satellites.length
        ? roundTo(roundPower(log, indices, satellites).total, 1)
        : null,
    );
  }
  return {
    from: Math.round(roundStart(first, lon)),
    stepMs: ROUND_MS,
    firstIsDay: isDayRound(first),
    inProgress: last > latest,
    powerMw,
  };
}

/** Whether most of an area's power comes from spots that burn day after day. */
function isPermanent(log, recent, older, asOf) {
  const spotOf = (i) =>
    Math.floor(log.lat[i] / PERMANENT.spotDeg) * 100_000 +
    Math.floor((log.lon[i] + 180) / PERMANENT.spotDeg);
  const asOfMinute = asOf / 60_000;
  const lit = new Map();
  const mark = (i) => {
    const day = Math.floor((asOfMinute - log.minute[i]) / 1440);
    if (day < 0 || day > 6) return;
    const spot = spotOf(i);
    lit.set(spot, (lit.get(spot) ?? 0) | (1 << day));
  };
  recent.forEach(mark);
  older.forEach(mark);
  let permanent = 0;
  let total = 0;
  for (const i of recent) {
    // The small constant keeps an area whose readings are all zero decidable.
    const power = log.frp[i] + 0.1;
    total += power;
    let days = 0;
    for (let bits = lit.get(spotOf(i)) ?? 0; bits; bits >>= 1) days += bits & 1;
    if (days >= PERMANENT.days) permanent += power;
  }
  return total > 0 && permanent / total >= PERMANENT.share;
}

const pct = (ratio) => Math.round((ratio - 1) * 100);

/**
 * How an area is changing.
 *  - new:     nothing seen here before the latest day and night rounds
 *  - back:    seen in the past week, nothing the day before, burning again
 *  - growing: more power per pass than a day earlier, by more than the noise
 *  - easing:  less power per pass, by more than the noise
 *  - steady:  no change that can be told from noise
 *  - quiet:   nothing seen in the latest day and night rounds (out, or hidden
 *             by cloud or smoke)
 * @returns {{status: string, changePct: ?number, changeRangePct: ?[number, number]}}
 */
export function describeTrend({
  firstSeen,
  lastSeen,
  seenEarlier = false,
  comparison,
  noise = TREND_NOISE,
}) {
  const none = { changePct: null, changeRangePct: null };
  if (lastSeen < comparison.since) return { status: 'quiet', ...none };
  if (firstSeen >= comparison.since && comparison.pairs)
    return { status: seenEarlier ? 'back' : 'new', ...none };
  if (!comparison.pairs) return { status: 'steady', ...none };

  // One faintest-possible pixel is added to both sides so that "nothing seen"
  // stays a finite, and very uncertain, number.
  const after = comparison.now + FAINTEST_MW;
  const earlier = comparison.before + FAINTEST_MW;
  const relative = (square, total) =>
    (square + FAINTEST_MW ** 2) / (total * total);
  const spread = Math.sqrt(
    relative(comparison.nowSquare, after) +
      relative(comparison.beforeSquare, earlier) +
      noise.source ** 2,
  );
  const log = Math.log(after / earlier);
  const ratio = Math.exp(log);
  const enough =
    comparison.nowReadings >= MIN_READINGS_FOR_PCT &&
    comparison.beforeReadings >= MIN_READINGS_FOR_PCT;
  const changePct = enough
    ? pct(comparison.now / Math.max(comparison.before, 1e-9))
    : null;
  const changeRangePct = enough
    ? [
        pct(Math.exp(log - noise.score * spread)),
        pct(Math.exp(log + noise.score * spread)),
      ]
    : null;
  let status = 'steady';
  if (Math.abs(log) > noise.score * spread) {
    if (pct(ratio) >= GROWING_PCT) status = 'growing';
    else if (pct(ratio) <= EASING_PCT) status = 'easing';
  }
  return { status, changePct, changeRangePct };
}

function summarise(group, { log, asOf, coverage, keepPoints }) {
  let peakFrp = 0;
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  let lonSum = 0;
  let latSum = 0;
  let first = Infinity;
  let last = -Infinity;
  const recent = [];
  const older = [];
  for (const cell of group) {
    south = Math.min(south, cell.ci * CELL_DEG);
    north = Math.max(north, (cell.ci + 1) * CELL_DEG);
    west = Math.min(west, cell.cj * CELL_DEG);
    east = Math.max(east, (cell.cj + 1) * CELL_DEG);
    for (const i of cell.recent) {
      recent.push(i);
      latSum += log.lat[i];
      lonSum += log.lon[i];
      peakFrp = Math.max(peakFrp, log.frp[i]);
      first = Math.min(first, log.ms(i));
      last = Math.max(last, log.ms(i));
    }
    for (const i of cell.older) older.push(i);
  }
  if (recent.length < MIN_DETECTIONS && peakFrp < MIN_PEAK_FRP) return null;

  const place = { lat: latSum / recent.length, lon: lonSum / recent.length };
  const rounds = new Map();
  for (const list of [recent, older])
    for (const i of list) {
      if (!log.isViirs(i)) continue;
      const round = roundOf(log.ms(i), place.lon);
      const bucket = rounds.get(round);
      if (bucket) bucket.push(i);
      else rounds.set(round, [i]);
    }
  const comparison = compareDays(log, rounds, place, { asOf, coverage });
  const { since, previousSince } = comparison;

  let detections = 0;
  let detectionsPrev = 0;
  let weight = 0;
  let latWeighted = 0;
  let lonWeighted = 0;
  let cellsNow = 0;
  let cellsPrev = 0;
  for (const cell of group) {
    let burning = false;
    let burned = false;
    for (const i of cell.recent) {
      const ms = log.ms(i);
      if (ms >= since) {
        detections += 1;
        burning = true;
        // Weight by power so the centre sits on the most intense burning; a
        // floor keeps zero-power detections from being ignored entirely.
        const w = log.frp[i] + 0.5;
        weight += w;
        latWeighted += log.lat[i] * w;
        lonWeighted += log.lon[i] * w;
      } else if (ms >= previousSince) {
        detectionsPrev += 1;
        burned = true;
      }
    }
    if (burning) cellsNow += 1;
    if (burned) cellsPrev += 1;
  }
  const centroid = weight
    ? { lat: latWeighted / weight, lon: lonWeighted / weight }
    : place;

  const trend = describeTrend({
    firstSeen: first,
    lastSeen: last,
    seenEarlier: older.length > 0,
    comparison,
  });
  const latestPass = lastPass(log, recent);
  let firstSeen = first;
  for (const i of older) firstSeen = Math.min(firstSeen, log.ms(i));

  // The strongest detections, for drawing; the newest win ties.
  const strongest = [...recent]
    .sort((a, b) => log.frp[b] - log.frp[a] || log.minute[b] - log.minute[a])
    .slice(0, keepPoints);
  return {
    id: null, // see assignAreaIds
    kind: isPermanent(log, recent, older, asOf) ? 'permanent' : 'fire',
    centroid: { lat: roundTo(centroid.lat, 4), lon: roundTo(centroid.lon, 4) },
    bounds: {
      south: roundTo(south, 3),
      west: roundTo(west, 3),
      north: roundTo(north, 3),
      east: roundTo(east, 3),
    },
    status: trend.status,
    changePct: trend.changePct,
    changeRangePct: trend.changeRangePct,
    powerMw: roundTo(
      trend.status === 'new' || trend.status === 'back'
        ? sinceFirstPower(log, rounds, place, { first, comparison, coverage })
        : (comparison.now ?? latestPass.powerMw),
      1,
    ),
    powerPrevMw:
      comparison.before === null ? null : roundTo(comparison.before, 1),
    latestPass,
    peakFrp: roundTo(peakFrp, 1),
    detections,
    detectionsPrev,
    cells: cellsNow,
    cellsPrev,
    firstSeen,
    lastSeen: last,
    since: Math.round(since),
    history: roundHistory(log, rounds, place, {
      latest: comparison.latest,
      coverage,
    }),
    points: strongest.map((i) => [
      roundTo(log.lat[i], 4),
      roundTo(log.lon[i], 4),
      roundTo(log.frp[i], 1),
      log.ms(i),
    ]),
    cellKeys: group.map((cell) => cell.key),
  };
}

/**
 * Mean power per pass of a fire that only just appeared: averaged from the
 * round it was first seen in, so the passes before it started do not halve it.
 */
function sinceFirstPower(
  log,
  rounds,
  { lon },
  { first, comparison, coverage },
) {
  const { latest } = comparison;
  let sum = 0;
  let count = 0;
  for (let round = roundOf(first, lon); round <= latest + 1; round += 1) {
    const indices = rounds.get(round) ?? [];
    if (round > latest && !indices.length) break;
    const satellites = observers(log, indices, round, lon, {
      latest,
      coverage,
    });
    if (!satellites.length) continue;
    sum += roundPower(log, indices, satellites).total;
    count += 1;
  }
  return count ? sum / count : 0;
}

/** What the newest satellite pass over an area measured. */
function lastPass(log, indices) {
  let newest = indices[0];
  for (const i of indices) if (log.minute[i] > log.minute[newest]) newest = i;
  let powerMw = 0;
  let detections = 0;
  for (const i of indices)
    if (
      log.satellite(i) === log.satellite(newest) &&
      log.minute[newest] - log.minute[i] <= SAME_PASS_MIN
    ) {
      powerMw += log.frp[i];
      detections += 1;
    }
  return {
    at: log.ms(newest),
    satellite: SATELLITES[log.satellite(newest)].name,
    powerMw: roundTo(powerMw, 1),
    detections,
  };
}

/** Counts by status for a list of areas. */
export function statusCounts(areas) {
  const counts = {
    new: 0,
    back: 0,
    growing: 0,
    steady: 0,
    easing: 0,
    quiet: 0,
  };
  for (const area of areas)
    if (counts[area.status] !== undefined) counts[area.status] += 1;
  return counts;
}

function roundTo(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/* ------------------------------------------------------------ identifiers */

/** How long a place remembers which fire area it belonged to. */
export const ID_MEMORY_MS = 14 * 24 * HOUR_MS;

/**
 * Give every area an identifier that lasts as long as the fire does. Each
 * 5-km cell remembers the area it last belonged to; a rebuilt area takes the
 * identifier most of its cells remember. When two fires join, the more
 * powerful one keeps its identifier; when one splits, the larger part does.
 * A place that has not burned for ID_MEMORY_MS starts again with a new one.
 *
 * @param {Array<object>} areas From `buildFireAreas`, most powerful first.
 * @param {Map<number, [string, number]>} memory cell key → [id, last ms]; updated.
 * @param {number} at Data time, UTC ms.
 */
export function assignAreaIds(areas, memory, at) {
  for (const [key, [, seen]] of memory)
    if (at - seen > ID_MEMORY_MS) memory.delete(key);
  // Every claim an area has on an old identifier, strongest claim first.
  const claims = [];
  areas.forEach((area, index) => {
    const votes = new Map();
    for (const key of area.cellKeys) {
      const id = memory.get(key)?.[0];
      if (id) votes.set(id, (votes.get(id) ?? 0) + 1);
    }
    for (const [id, count] of votes) claims.push({ index, id, count });
  });
  claims.sort((a, b) => b.count - a.count || a.index - b.index);
  const taken = new Set();
  const given = new Array(areas.length).fill(null);
  for (const { index, id } of claims) {
    if (given[index] || taken.has(id)) continue;
    given[index] = id;
    taken.add(id);
  }
  areas.forEach((area, index) => {
    let id = given[index];
    if (!id) {
      const day = new Date(area.firstSeen)
        .toISOString()
        .slice(2, 10)
        .replaceAll('-', '');
      const base = `f${day}-${Math.min(...area.cellKeys).toString(36)}`;
      id = base;
      for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
      taken.add(id);
    }
    area.id = id;
    for (const key of area.cellKeys) memory.set(key, [id, area.lastSeen]);
  });
  return areas;
}
