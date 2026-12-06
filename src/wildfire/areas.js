/**
 * Fire areas: worldwide satellite fire detections grouped into places that
 * are burning, with how each is changing.
 *
 * Input is 48 h of NASA FIRMS detections (VIIRS and MODIS). Detections are
 * binned on a 0.05° grid (about 5 km), and touching cells are joined into one
 * area. For each area the last 24 h is compared with the 24 h before it:
 * the two windows hold the same satellite passes (each polar orbiter crosses a
 * point about twice a day), so the change in total fire radiative power (FRP,
 * megawatts) is a fair, if coarse, measure of whether the fire is growing.
 *
 * What it is not: a perimeter, a spread forecast, or proof of a wildfire.
 * Satellite heat also comes from crop burning, gas flares and industry, and
 * cloud or smoke can hide a fire for a pass — a "quiet" area may only be
 * hidden. The labels say so.
 *
 * Pure: no DOM, no network, no clock (callers pass `now`).
 */

export const CELL_DEG = 0.05;
export const WINDOW_MS = 24 * 3_600_000;
export const BIN_MS = 3 * 3_600_000;
export const BINS = 16; // 48 h of 3-hour bins, oldest first
export const AREA_VERSION = '1.0.0';

/** Change thresholds, as a share of the previous day's FRP. */
export const GROWING_PCT = 25;
export const EASING_PCT = -25;
/**
 * An area with no detection for this long is "quiet", not active. A polar
 * orbiter sees a point about every 12 h and data arrive about 3 h later, so a
 * shorter limit would call burning fires quiet between passes.
 */
export const ACTIVE_WITHIN_MS = 18 * 3_600_000;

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
const FORWARD_SLACK_MS = 2 * 3_600_000;

const finite = (value) => typeof value === 'number' && Number.isFinite(value);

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

const cellKey = (ci, cj) => (ci + 2000) * 10_000 + (cj + 5000);

/**
 * Group detections into fire areas.
 * @param {Array<{lat:number, lon:number, frp:number, acqDate:string, acqTime:string|number}>} records
 * @param {{now: number, keepPoints?: number}} options
 * @returns {Array<object>} areas, most active first (by last-24 h FRP)
 */
export function buildFireAreas(records, { now, keepPoints = 600 } = {}) {
  if (!finite(now)) throw new TypeError('now is required');
  const oldest = now - 2 * WINDOW_MS;
  const split = now - WINDOW_MS;
  const firstBin = now - BINS * BIN_MS;
  const memo = new Map();
  const cells = new Map();

  for (const record of Array.isArray(records) ? records : []) {
    const { lat, lon } = record ?? {};
    if (!finite(lat) || !finite(lon)) continue;
    const stamp = `${record.acqDate}:${record.acqTime}`;
    let ms = memo.get(stamp);
    if (ms === undefined) {
      ms = acquiredMs(record.acqDate, record.acqTime);
      memo.set(stamp, ms);
    }
    if (!finite(ms) || ms < oldest || ms > now + FORWARD_SLACK_MS) continue;
    const ci = Math.floor(lat / CELL_DEG);
    const cj = Math.floor(lon / CELL_DEG);
    const key = cellKey(ci, cj);
    let cell = cells.get(key);
    if (!cell) {
      cell = { ci, cj, parent: key, points: [] };
      cells.set(key, cell);
    }
    cell.points.push({
      lat,
      lon,
      frp: finite(record.frp) ? Math.max(0, record.frp) : 0,
      ms,
    });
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
      const area = summarise(piece, { now, split, firstBin, keepPoints });
      if (area) areas.push(area);
    }
  }
  areas.sort((a, b) => b.frp24 - a.frp24 || b.detections24 - a.detections24);
  return areas;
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

function summarise(group, { now, split, firstBin, keepPoints }) {
  let detections = 0;
  let detections24 = 0;
  let detectionsPrev = 0;
  let frp24 = 0;
  let frpPrev = 0;
  let peakFrp = 0;
  let first = Infinity;
  let last = -Infinity;
  let firstCell = null;
  let cells24 = 0;
  let cellsPrev = 0;
  let weight = 0;
  let latSum = 0;
  let lonSum = 0;
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  const bins = Array.from({ length: BINS }, () => ({ detections: 0, frp: 0 }));
  const points = [];

  for (const cell of group) {
    let recent = false;
    let previous = false;
    south = Math.min(south, cell.ci * CELL_DEG);
    north = Math.max(north, (cell.ci + 1) * CELL_DEG);
    west = Math.min(west, cell.cj * CELL_DEG);
    east = Math.max(east, (cell.cj + 1) * CELL_DEG);
    for (const point of cell.points) {
      detections += 1;
      peakFrp = Math.max(peakFrp, point.frp);
      if (point.ms < first) {
        first = point.ms;
        firstCell = cell;
      }
      last = Math.max(last, point.ms);
      if (point.ms >= split) {
        detections24 += 1;
        frp24 += point.frp;
        recent = true;
        // Weight by FRP so the centre sits on the most intense burning; a
        // floor keeps zero-FRP detections from being ignored entirely.
        const w = point.frp + 0.5;
        weight += w;
        latSum += point.lat * w;
        lonSum += point.lon * w;
      } else {
        detectionsPrev += 1;
        frpPrev += point.frp;
        previous = true;
      }
      const bin = Math.floor((point.ms - firstBin) / BIN_MS);
      if (bin >= 0 && bin < BINS) {
        bins[bin].detections += 1;
        bins[bin].frp += point.frp;
      } else if (bin >= BINS) {
        bins[BINS - 1].detections += 1;
        bins[BINS - 1].frp += point.frp;
      }
      points.push(point);
    }
    if (recent) cells24 += 1;
    if (previous) cellsPrev += 1;
  }

  if (detections < MIN_DETECTIONS && peakFrp < MIN_PEAK_FRP) return null;

  if (!weight) {
    // Nothing in the last 24 h: centre on everything seen.
    for (const point of points) {
      const w = point.frp + 0.5;
      weight += w;
      latSum += point.lat * w;
      lonSum += point.lon * w;
    }
  }

  // Keep the strongest points for drawing; the newest win ties.
  points.sort((a, b) => b.frp - a.frp || b.ms - a.ms);
  const kept = points
    .slice(0, keepPoints)
    .map((point) => [
      round(point.lat, 4),
      round(point.lon, 4),
      round(point.frp, 1),
      point.ms,
    ]);

  const trend = describeTrend({ frp24, frpPrev, first, last, now });
  return {
    id: `fa_${firstCell.ci}_${firstCell.cj}`,
    centroid: {
      lat: round(latSum / weight, 4),
      lon: round(lonSum / weight, 4),
    },
    bounds: {
      south: round(south, 3),
      west: round(west, 3),
      north: round(north, 3),
      east: round(east, 3),
    },
    detections,
    detections24,
    detectionsPrev,
    frp24: round(frp24, 1),
    frpPrev: round(frpPrev, 1),
    peakFrp: round(peakFrp, 1),
    cells24,
    cellsPrev,
    firstSeen: first,
    lastSeen: last,
    status: trend.status,
    changePct: trend.changePct,
    spreadChangePct: cellsPrev
      ? Math.round(((cells24 - cellsPrev) / cellsPrev) * 100)
      : null,
    timeline: bins.map((bin) => [bin.detections, round(bin.frp, 1)]),
    points: kept,
  };
}

/**
 * How an area is changing, from today's and yesterday's FRP.
 *  - new:     first detected in the last 24 h
 *  - quiet:   nothing detected for 12 h (out, or hidden by cloud or smoke)
 *  - growing: FRP up 25% or more on the previous 24 h
 *  - easing:  FRP down 25% or more
 *  - steady:  in between
 */
export function describeTrend({ frp24, frpPrev, first, last, now }) {
  if (first >= now - WINDOW_MS) return { status: 'new', changePct: null };
  if (!(last >= now - ACTIVE_WITHIN_MS)) {
    return {
      status: 'quiet',
      changePct:
        frpPrev > 0 ? Math.round(((frp24 - frpPrev) / frpPrev) * 100) : null,
    };
  }
  if (!(frpPrev > 0)) return { status: 'growing', changePct: null };
  const changePct = Math.round(((frp24 - frpPrev) / frpPrev) * 100);
  if (changePct >= GROWING_PCT) return { status: 'growing', changePct };
  if (changePct <= EASING_PCT) return { status: 'easing', changePct };
  return { status: 'steady', changePct };
}

/** Counts by status for a list of areas. */
export function statusCounts(areas) {
  const counts = { new: 0, growing: 0, steady: 0, easing: 0, quiet: 0 };
  for (const area of areas)
    if (counts[area.status] !== undefined) counts[area.status] += 1;
  return counts;
}

function round(value, digits) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
