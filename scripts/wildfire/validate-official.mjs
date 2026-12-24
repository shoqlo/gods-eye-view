#!/usr/bin/env node
/**
 * Do satellites see the fires that a fire service lists, and does the service
 * list what satellites see? New South Wales, at this moment.
 *
 *   node scripts/wildfire/validate-official.mjs
 *
 * Reads the public list of the NSW Rural Fire Service, with its outlines, and
 * seven days of NASA FIRMS detections over Australia (a few megabytes). It takes
 * a few seconds and prints:
 *
 *  1. Seen     how many of the listed bush and grass fires had a detection on
 *              them, or within 1 km, during the week.
 *  2. Listed   how many places where the page shows a fire now are on the list.
 *
 * Each has a control: the same places moved 50 km. A method that finds as much
 * there finds nothing.
 *
 * What it cannot see: the list drops a fire when nobody attends it any more, and
 * leaves out most planned and farm burning; the time a fire started is not in it;
 * and it is one state at one moment. Run it on many days before believing it.
 */

import { mapRfsIncidents } from '../../server/providers/fireAlerts.js';
import { HOUR_MS, buildFireAreas } from '../../src/wildfire/areas.js';
import { loadWeek, percent } from './validation.mjs';

const LIST = 'https://www.rfs.nsw.gov.au/feeds/majorIncidents.json';
const FILES = [
  'noaa-20-viirs-c2/csv/J1_VIIRS_C2_Australia_NewZealand_7d.csv',
  'noaa-21-viirs-c2/csv/J2_VIIRS_C2_Australia_NewZealand_7d.csv',
  'suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Australia_NewZealand_7d.csv',
  'modis-c6.1/csv/MODIS_C6_1_Australia_NewZealand_7d.csv',
];
/** A detection is the middle of a pixel 0.4 to 1 km wide. */
const NEAR_KM = 1;
const AWAY_KM = 50;
const KM_PER_DEG = 111.2;

/** Every outer ring in a GeoJSON geometry, and its points as rings of one. */
function ringsOf(geometry) {
  if (geometry?.type === 'GeometryCollection')
    return geometry.geometries.flatMap(ringsOf);
  if (geometry?.type === 'Point') return [[geometry.coordinates]];
  if (geometry?.type === 'Polygon') return [geometry.coordinates[0]];
  if (geometry?.type === 'MultiPolygon')
    return geometry.coordinates.map((polygon) => polygon[0]);
  return [];
}

/** How far a point is from a ring, in km; 0 inside it. */
function kmFrom(ring, lat, lon) {
  const wide = Math.cos((lat * Math.PI) / 180) * KM_PER_DEG;
  const flat = ring.map(([x, y]) => [(x - lon) * wide, (y - lat) * KM_PER_DEG]);
  let inside = false;
  let nearest = Infinity;
  flat.forEach(([x, y], i) => {
    const [px, py] = flat[(i || flat.length) - 1];
    const [dx, dy] = [x - px, y - py];
    const along = dx || dy ? -(px * dx + py * dy) / (dx * dx + dy * dy) : 0;
    const t = Math.min(1, Math.max(0, along));
    nearest = Math.min(nearest, Math.hypot(px + t * dx, py + t * dy));
    if (y > 0 !== py > 0 && (dx * -py) / dy + px > 0) inside = !inside;
  });
  return inside ? 0 : nearest;
}

const moved = (ring, [east, north]) =>
  ring.map(([lon, lat]) => [
    lon + (east * AWAY_KM) / (Math.cos((lat * Math.PI) / 180) * KM_PER_DEG),
    lat + (north * AWAY_KM) / KM_PER_DEG,
  ]);
const DIRECTIONS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const response = await fetch(LIST, { signal: AbortSignal.timeout(30_000) });
if (!response.ok) throw new Error(`The official list: HTTP ${response.status}`);
const body = await response.json();
// One at a time, so that each incident keeps its outline.
const listed = body.features
  .flatMap((feature) =>
    mapRfsIncidents({ features: [feature] }).map((incident) => ({
      ...incident,
      sizeHa: incident.sizeHa ?? 0,
      rings: ringsOf(feature.geometry),
    })),
  )
  .sort((a, b) => b.sizeHa - a.sizeHa);
const wild = listed.filter((fire) =>
  /bush|grass|scrub|forest/i.test(fire.type),
);
console.log('Reading seven days of NASA FIRMS detections over Australia');
const log = await loadWeek(process.argv[2], FILES);
const now = Date.now();

/** The detection nearest to a set of rings: how far, and how long ago. */
function nearestTo(rings) {
  let best = { km: Infinity, hours: NaN };
  for (let i = 0; i < log.size; i += 1) {
    const [lat, lon] = [log.lat[i], log.lon[i]];
    const [x, y] = rings[0][0];
    if (Math.abs(lat - y) > 2 || Math.abs(lon - x) > 2) continue;
    const km = Math.min(...rings.map((ring) => kmFrom(ring, lat, lon)));
    const hours = (now - log.ms(i)) / HOUR_MS;
    if (km < best.km || (km === best.km && hours < best.hours))
      best = { km, hours };
  }
  return best;
}

console.log(`\n1. Seen: ${wild.length} bush and grass fires on the list`);
const large = wild.filter((fire) => fire.sizeHa >= 10);
let seen = 0;
let seenLarge = 0;
let control = 0;
for (const fire of wild) {
  const { km, hours } = nearestTo(fire.rings);
  const hit = km <= NEAR_KM;
  seen += hit;
  seenLarge += hit && large.includes(fire);
  for (const way of DIRECTIONS)
    control +=
      nearestTo(fire.rings.map((ring) => moved(ring, way))).km <= NEAR_KM;
  console.log(
    `  ${hit ? 'seen    ' : 'not seen'} ${String(fire.sizeHa).padStart(6)} ha  ${String(fire.status).padEnd(16)} ${fire.title}${hit ? `, last ${Math.round(hours)} h ago` : ''}`,
  );
}
console.log(
  `  ${seen} of ${wild.length} seen (${percent(seen, wild.length)}); of 10 ha or more ${seenLarge} of ${large.length} (${percent(seenLarge, large.length)}); moved ${AWAY_KM} km ${percent(control, wild.length * 4)}`,
);

/** New South Wales: along its rivers to within some 20 km, and far out to sea. */
const STATE = [
  [141, -29],
  [149, -29],
  [150.3, -28.55],
  [151.2, -28.85],
  [152, -28.9],
  [152.5, -28.3],
  [153.55, -28.16],
  [155, -28.16],
  [151, -37.5],
  [149.98, -37.5],
  [148.2, -36.8],
  [148, -36.05],
  [146.9, -36.1],
  [145.5, -35.8],
  [144.75, -36.1],
  [144.1, -35.6],
  [143.55, -35.35],
  [142.8, -34.6],
  [142.2, -34.2],
  [141, -34],
];
const shown = buildFireAreas(log, { now }).filter(
  (area) =>
    area.kind === 'fire' &&
    area.status !== 'quiet' &&
    kmFrom(STATE, area.centroid.lat, area.centroid.lon) === 0,
);
console.log(`\n2. Listed: ${shown.length} fires the page shows there now`);
let onList = 0;
control = 0;
for (const area of shown) {
  const touches = (rings) =>
    area.points.some(([lat, lon]) =>
      rings.some((ring) => kmFrom(ring, lat, lon) <= NEAR_KM),
    );
  const match = listed.find((fire) => touches(fire.rings));
  onList += Boolean(match);
  for (const way of DIRECTIONS)
    control += listed.some((fire) =>
      touches(fire.rings.map((ring) => moved(ring, way))),
    );
  console.log(
    `  ${match ? 'listed    ' : 'not listed'} ${area.powerMw.toFixed(1).padStart(6)} MW  ${area.status.padEnd(7)} ${area.centroid.lat.toFixed(2)}, ${area.centroid.lon.toFixed(2)}${match ? `  ${match.title} (${match.type}, ${match.status})` : ''}`,
  );
}
console.log(
  `  ${onList} of ${shown.length} on the list (${percent(onList, shown.length)}); moved ${AWAY_KM} km ${percent(control, shown.length * 4)}`,
);
