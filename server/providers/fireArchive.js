/**
 * One table a day of every fire area in the world, kept for good.
 *
 * This server cannot make the list of a past day again: NASA's quick files reach
 * back a week, and a status depends on which passes had arrived when it was
 * worked out. (The detections alone stay in NASA's archive, corrected after some
 * five months: https://firms.modaps.eosdis.nasa.gov/download/.) So a hosted server writes the first list it
 * finishes after midnight UTC, weather and cameras included, to
 * `WILDFIRE_ARCHIVE_DIR`, compressed (about half a megabyte a day).
 * `/api/fire-watch/archive` hands the tables out.
 *
 * Without that setting, as on a private machine, nothing is kept.
 */
import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';

const compress = promisify(gzip);
const expand = promisify(gunzip);

const FILE = /^fire-areas-(\d{4}-\d{2}-\d{2})\.csv\.gz$/;

export function createFireArchive({
  dir = process.env.WILDFIRE_ARCHIVE_DIR,
  warn = (...args) => console.warn(...args),
} = {}) {
  const fileOf = (day) => path.join(dir, `fire-areas-${day}.csv.gz`);

  /** The days there is a table for (YYYY-MM-DD), oldest first. */
  async function days() {
    if (!dir) return [];
    // Read every time: a restored backup counts at once.
    const names = await fsp.readdir(dir).catch(() => []);
    return names
      .map((name) => FILE.exec(name)?.[1])
      .filter(Boolean)
      .sort();
  }

  /** Write the table of a day, unless it is there. Never throws. */
  async function keep(day, makeTable) {
    if (!dir || (await days()).includes(day)) return false;
    try {
      await fsp.mkdir(dir, { recursive: true });
      const part = `${fileOf(day)}.part`;
      await fsp.writeFile(part, await compress(makeTable()));
      await fsp.rename(part, fileOf(day));
      return true;
    } catch (error) {
      warn(`[fire-archive] the table of ${day} was not saved:`, error?.message);
      return false;
    }
  }

  /** The table of a day as text, or null when there is none. */
  async function read(day) {
    // Only a day that is listed becomes a file name.
    if (!(await days()).includes(day)) return null;
    try {
      return (await expand(await fsp.readFile(fileOf(day)))).toString();
    } catch (error) {
      warn(`[fire-archive] the table of ${day} is unreadable:`, error?.message);
      return null;
    }
  }

  return { days, keep, read };
}

/** The archive of this server. */
export const fireArchive = createFireArchive();
