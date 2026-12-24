/**
 * Unpacks weather fields on a thread of its own (`fireWeatherGrid.js` starts
 * and ends it): the decoder needs some 300 MB and a tenth of a second per
 * field, and never gives the memory back while its thread lives.
 */

import { parentPort } from 'node:worker_threads';
import { unpackField } from './fireWeatherFields.js';

// One at a time, in the order they came.
let turn = Promise.resolve();
parentPort.on('message', ({ id, name, packed }) => {
  turn = turn.then(async () => {
    try {
      const bytes = await unpackField(name, packed);
      parentPort.postMessage({ id, bytes }, [bytes.buffer]);
    } catch (error) {
      parentPort.postMessage({ id, error: String(error?.message ?? error) });
    }
  });
});
