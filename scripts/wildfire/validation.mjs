/** What the validation scripts beside it share. */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createFireWeatherGrid } from '../../server/providers/fireWeatherGrid.js';
import { CsvReader, DetectionLog } from '../../src/wildfire/detections.js';

const BASE = 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/';
export const VIIRS_FILES = Object.freeze([
  'noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv',
  'noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv',
  'suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_7d.csv',
]);
export const MODIS_FILE = 'modis-c6.1/csv/MODIS_C6_1_Global_7d.csv';

/**
 * Seven days of NASA FIRMS detections, from a folder or, without one, from NASA
 * (about 65 MB). A file that cannot be read is named and left out.
 */
export async function loadWeek(folder, files) {
  const log = new DetectionLog(1 << 20);
  for (const file of files) {
    const reader = new CsvReader(log);
    try {
      if (folder)
        reader.write(
          await readFile(path.join(folder, path.basename(file)), 'utf8'),
        );
      else {
        const response = await fetch(BASE + file, {
          signal: AbortSignal.timeout(180_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const decoder = new TextDecoder();
        for await (const chunk of response.body)
          reader.write(decoder.decode(chunk, { stream: true }));
      }
      reader.end();
      console.log(
        `  ${path.basename(file)}: ${reader.rows.toLocaleString('en-US')} detections`,
      );
    } catch (error) {
      console.log(`  ${path.basename(file)}: not used (${error.message})`);
    }
  }
  return log;
}

/**
 * The fire weather the server would have had at a moment in the past, or null
 * when NOAA's files cannot be read in three attempts.
 */
export async function forecastAt(now) {
  const grid = createFireWeatherGrid({ now: () => now });
  for (let attempt = 0; attempt < 3 && !grid.version; attempt += 1)
    await grid.refresh();
  return grid.version ? grid : null;
}

export const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length ? sorted[Math.floor(sorted.length / 2)] : NaN;
};
export const percent = (part, whole) =>
  whole ? `${Math.round((part / whole) * 100)}%` : 'n/a';
