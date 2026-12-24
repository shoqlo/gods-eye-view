/**
 * Is a reported US incident still burning?
 *
 * The incident feed keeps a record until somebody closes it, which can take
 * months. On 24 December 2026 it listed 19 open incidents: 2 had been updated
 * in the last day, 9 not for two months, and 3 were prescribed burns. Being on
 * the list says nothing about today.
 *
 * So an incident counts as active when it was reported in the last week, or
 * when satellites saw heat inside its perimeter in the last two days. Heat that
 * is not seen proves nothing by itself: cloud, smoke and tree cover hide fires.
 */
import { acquisitionMsUtc } from '../data/firmsCsv.js';
import { parseVertex } from './risk.js';

export const REPORTED_WITHIN_MS = 7 * 24 * 60 * 60 * 1000;
/** A detection is the centre of a pixel 0.4 to 1.6 km wide. */
const MARGIN_KM = 1;
const KM_PER_DEGREE = 111.2;

const cellOf = (lat, lon) =>
  (Math.floor(lat) + 90) * 360 + (Math.floor(lon) + 180);

function insideRing(ring, lon, lat) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const { lon: x1, lat: y1 } = ring[i];
    const { lon: x2, lat: y2 } = ring[j];
    if (
      y1 > lat !== y2 > lat &&
      lon < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1
    )
      inside = !inside;
  }
  return inside;
}

/** Whether a point lies in a perimeter, or within the margin of its edge. */
function touches(rings, lon, lat) {
  const kmPerLon = KM_PER_DEGREE * Math.cos((lat * Math.PI) / 180);
  for (const ring of rings) {
    if (insideRing(ring, lon, lat)) return true;
    for (let i = 0; i < ring.length; i += 1) {
      // Distance to the edge from this corner to the next.
      const ax = (ring[i].lon - lon) * kmPerLon;
      const ay = (ring[i].lat - lat) * KM_PER_DEGREE;
      const next = ring[(i + 1) % ring.length];
      const dx = (next.lon - lon) * kmPerLon - ax;
      const dy = (next.lat - lat) * KM_PER_DEGREE - ay;
      const length = dx * dx + dy * dy;
      const along = length
        ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / length))
        : 0;
      if (Math.hypot(ax + along * dx, ay + along * dy) <= MARGIN_KM)
        return true;
    }
  }
  return false;
}

/**
 * Satellite detections inside each incident's perimeter.
 *
 * @param {Array<object>} rows Incidents of `/api/fire-perimeters`.
 * @param {Array<object>} fires Detections of the last 48 h (`/api/firms`).
 * @returns {Map<string, {lastSeenAt: number, detections: number, strongestMw: number|null}>}
 */
export function heatInPerimeters(rows, fires) {
  const cells = new Map();
  for (const row of rows) {
    const rings = (row?.polygons ?? []).map((polygon) =>
      (polygon?.[0] ?? []).map(parseVertex).filter(Boolean),
    );
    const corners = rings.flat();
    if (!row?.stableId || !corners.length) continue;
    const lons = corners.map(({ lon }) => lon);
    const lats = corners.map(({ lat }) => lat);
    const south = Math.min(...lats) - 0.02;
    const north = Math.max(...lats) + 0.02;
    const west = Math.min(...lons) - 0.04;
    const east = Math.max(...lons) + 0.04;
    const incident = { id: row.stableId, rings, south, north, west, east };
    for (let lat = Math.floor(south); lat <= Math.floor(north); lat += 1)
      for (let lon = Math.floor(west); lon <= Math.floor(east); lon += 1) {
        const cell = cellOf(lat, lon);
        const list = cells.get(cell);
        if (list) list.push(incident);
        else cells.set(cell, [incident]);
      }
  }
  const heat = new Map();
  for (const fire of fires) {
    const near = cells.get(cellOf(fire.lat, fire.lon));
    // "Low" is mostly sun glint and warm bare ground.
    if (!near || fire.confidence === 'low') continue;
    for (const { id, rings, south, north, west, east } of near) {
      if (
        fire.lat < south ||
        fire.lat > north ||
        fire.lon < west ||
        fire.lon > east ||
        !touches(rings, fire.lon, fire.lat)
      )
        continue;
      const at = acquisitionMsUtc(fire.acqDate, fire.acqTime);
      const seen = heat.get(id) ?? {
        lastSeenAt: 0,
        detections: 0,
        strongestMw: null,
      };
      seen.detections += 1;
      if (at > seen.lastSeenAt) seen.lastSeenAt = at;
      if (Number.isFinite(fire.frp))
        seen.strongestMw = Math.max(seen.strongestMw ?? 0, fire.frp);
      heat.set(id, seen);
    }
  }
  return heat;
}

/** Reported in the last week, or hot in the last two days. */
export function isActive({ updatedAt, heat }, now) {
  return (
    Boolean(heat) ||
    (Number.isFinite(updatedAt) && now - updatedAt <= REPORTED_WITHIN_MS)
  );
}
