/**
 * Start the hosted server: the built site and its data routes behind the
 * sign-in gate (`server/accounts/gate.js`).
 *
 * It refuses to start without `WILDFIRE_ORIGIN`, the address people type,
 * because without one there would be no logins. TLS is not its business: put a
 * reverse proxy such as Caddy in front (`deploy/compose.yaml` does).
 */
import { access, constants, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { publicOrigin } from '../server/accounts/gate.js';
import { root, serve, setDefaults } from './serve.mjs';

function stop(message) {
  console.error(`Wildfire Watch did not start: ${message}`);
  process.exit(1);
}

/** Say now, in words, what would otherwise fail on somebody's first visit. */
async function writable(directory, what) {
  try {
    await mkdir(directory, { recursive: true });
    await access(directory, constants.W_OK);
  } catch (error) {
    stop(
      `${what} cannot be written to ${directory} (${error.code}). It must belong to user ${process.getuid?.() ?? 'node'}.`,
    );
  }
}

let origin;
try {
  origin = publicOrigin(process.env.WILDFIRE_ORIGIN);
} catch (error) {
  stop(error.message);
}
if (!origin)
  stop(
    'set WILDFIRE_ORIGIN to the address people will type, such as https://fires.example.org.',
  );
// Provider keys are set on the server, never through a browser.
setDefaults({ GEV_KEY_SETUP_TRUSTED_PEERS: 'none' });
await writable(
  path.resolve(root, process.env.WILDFIRE_DATA_DIR || '.wildfire'),
  'The logins',
);
await writable(path.join(root, '.gev-cache'), 'The cache');
if (process.env.WILDFIRE_ARCHIVE_DIR)
  await writable(process.env.WILDFIRE_ARCHIVE_DIR, 'The daily fire tables');

const port = Number(process.env.PORT) || 4173;
await serve({ host: process.env.HOST || '0.0.0.0', port });
console.log(`Wildfire Watch is running for ${origin} on port ${port}`);
