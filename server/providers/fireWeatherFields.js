/**
 * What the worldwide fire weather reads from a GFS file, and how it is kept:
 * one byte per square and field. That is fine enough for an index whose
 * classes are 15 points apart, and 24 hours either way fit in 85 MB.
 */

import { decodeWindGribMessage } from './wind/decode.js';

/** The model's own grid, from the north pole down and Greenwich eastwards. */
export const GRID = Object.freeze({ nx: 1440, ny: 721, cellDeg: 0.25 });
const CELLS = GRID.nx * GRID.ny;

const byte = (value) => Math.max(0, Math.min(255, Math.round(value)));
/** Metres per second in steps of 0.25, read back in km/h. */
const speed = {
  store: (metresPerSecond) => byte(metresPerSecond * 4),
  read: (stored) => (stored / 4) * 3.6,
};

/**
 * `from`: the messages a field is made of. `store`: what they hold at one
 * square, as a byte. `read`: that byte as a value again.
 */
export const FIELDS = Object.freeze({
  /** °C in steps of 0.5, from kelvin. */
  temperature: {
    from: [['TMP', '2 m above ground']],
    store: (kelvin) => byte((kelvin - 273.15 + 60) * 2),
    read: (stored) => stored / 2 - 60,
  },
  /** Percent. */
  humidity: {
    from: [['RH', '2 m above ground']],
    store: byte,
    read: (stored) => Math.min(100, stored),
  },
  wind: {
    from: [
      ['UGRD', '10 m above ground'],
      ['VGRD', '10 m above ground'],
    ],
    store: (east, north) => speed.store(Math.sqrt(east * east + north * north)),
    read: speed.read,
  },
  gust: { from: [['GUST', 'surface']], ...speed },
  /** Millimetres since the run began, in steps of 0.25. */
  rain: {
    from: [['APCP', 'surface']],
    store: (mm) => byte(mm * 4),
    read: (stored) => stored / 4,
  },
  land: {
    from: [['LAND', 'surface']],
    store: (share) => (share >= 0.5 ? 1 : 0),
    read: Boolean,
  },
});

/**
 * One field for the whole world, from its packed messages.
 * @param {keyof typeof FIELDS} name
 * @param {Uint8Array[]} packed In the order of the field's `from`.
 * @param {typeof decodeWindGribMessage} [decode]
 * @returns {Promise<Uint8Array>}
 */
export async function unpackField(
  name,
  packed,
  decode = decodeWindGribMessage,
) {
  const parts = [];
  for (const message of packed) {
    const { ni, nj, lo1, la1, values } = await decode(message);
    if (
      ni !== GRID.nx ||
      nj !== GRID.ny ||
      lo1 !== 0 ||
      la1 !== 90 ||
      values?.length !== CELLS
    )
      throw new Error(`${name}: not the grid it should be`);
    parts.push(values);
  }
  const { store } = FIELDS[name];
  const [a, b] = parts;
  const bytes = new Uint8Array(CELLS);
  for (let i = 0; i < CELLS; i += 1) bytes[i] = store(a[i], b?.[i]);
  return bytes;
}
