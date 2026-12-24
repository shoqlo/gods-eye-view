/**
 * A small world of satellite passes for the fire-area tests.
 *
 * A polar orbiter crosses every place at about 13:30 and 01:30 local solar
 * time. These helpers write FIRMS records at those moments, plus a faint
 * "heartbeat" that proves each satellite kept reporting: without it the engine
 * would, correctly, refuse to compare days it has no data for.
 */

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** One detection in the shape `parseFirmsCsv` gives. */
export function record(lat, lon, frp, ms, satellite = 'N20', extra = {}) {
  const at = new Date(ms);
  return {
    lat,
    lon,
    frp,
    acqDate: at.toISOString().slice(0, 10),
    acqTime: String(at.getUTCHours() * 100 + at.getUTCMinutes()),
    satellite,
    ...extra,
  };
}

/**
 * One faint hot pixel an hour from each satellite, every one alone far out in
 * the Southern Ocean: too weak and lonely to be listed as a fire.
 */
export function heartbeat({
  from,
  to,
  satellites = ['N20', 'N21'],
  silent = () => false,
}) {
  const out = [];
  let n = 0;
  for (let ms = from; ms <= to; ms += HOUR)
    for (const satellite of satellites) {
      n += 1;
      if (silent(satellite, ms)) continue;
      out.push(
        record(
          -70 + Math.floor(n / 150) * 0.5,
          -179 + (n % 150) * 0.5,
          1,
          ms,
          satellite,
        ),
      );
    }
  return out;
}

/** When satellites cross a longitude: `day` 13:30, `night` 01:30 local. */
export function passTime(dateMs, lon, part) {
  return dateMs + (part === 'day' ? 13.5 : 1.5) * HOUR - (lon / 15) * HOUR;
}

/** The two satellites cross about 50 minutes apart. */
const OFFSET = { N20: -25 * 60_000, N21: 25 * 60_000, N: 0 };

/**
 * What the satellites saw of one fire on one pass: `powerMw` in total for each
 * satellite, spread over `pixels` detections a few hundred metres apart.
 */
export function pass(
  { lat, lon, pixels = 10, satellites = ['N20', 'N21'], shift = 0 },
  at,
  powerMw,
) {
  const out = [];
  if (!(powerMw > 0)) return out;
  for (const satellite of satellites)
    for (let i = 0; i < pixels; i += 1)
      out.push(
        record(
          lat + (i % 5) * 0.004,
          lon + shift + Math.floor(i / 5) * 0.004,
          powerMw / pixels,
          at + (OFFSET[satellite] ?? 0),
          satellite,
        ),
      );
  return out;
}

/**
 * A fire's whole record. `days` maps a day offset from `today` (0, -1, …) to
 * `[dayPower, nightPower]` in MW per pass; the night is the one that ends on
 * that day's morning.
 */
export function fire(place, today, days) {
  return Object.entries(days).flatMap(([offset, [day, night]]) => {
    const date = today + Number(offset) * DAY;
    return [
      ...pass(place, passTime(date, place.lon, 'night'), night),
      ...pass(place, passTime(date, place.lon, 'day'), day),
    ];
  });
}
