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
import { fileURLToPath } from 'node:url';
import { publicOrigin } from '../server/accounts/gate.js';

const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * Every camera in fire country. A network that is over its limit drops the
 * cameras farthest from a city first, which is where the fires are, so these
 * are set above what each network has. City networks are kept small.
 */
const DEFAULTS = Object.freeze({
  CCTV_MAX_SOURCES: '12000',
  CCTV_CALTRANS_DISTRICTS: '1,2,3,4,5,6,7,8,9,10,11,12',
  CCTV_CALTRANS_MAX_SOURCES: '4000',
  CCTV_DRIVEBC_MAX_SOURCES: '1200',
  CCTV_WSDOT_MAX_SOURCES: '2000',
  CCTV_NSW_MAX_SOURCES: '1000',
  // Texas without Houston, Dallas, Fort Worth and Beaumont.
  CCTV_TXDOT_DISTRICTS:
    'AUS,SAT,AMA,LBB,CHS,ABL,SJT,ODA,ELP,BWD,WFS,BRY,TYL,LFK,ATL,PAR,WAC,CRP,LRD,PHR,YKM',
  CCTV_TXDOT_MAX_SOURCES: '2000',
  CCTV_HK_MAX_SOURCES: '60',
  CCTV_TFL_MAX_SOURCES: '40',
  CCTV_TALLINN_MAX_SOURCES: '40',
  CCTV_TORONTO_MAX_SOURCES: '40',
  CCTV_TAIWAN_MAX_SOURCES: '200',
  // Provider keys are set on the server, never through a browser.
  GEV_KEY_SETUP_TRUSTED_PEERS: 'none',
});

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
for (const [name, value] of Object.entries(DEFAULTS))
  if (!process.env[name]) process.env[name] = value;
await writable(
  path.resolve(root, process.env.WILDFIRE_DATA_DIR || '.wildfire'),
  'The logins',
);
await writable(path.join(root, '.gev-cache'), 'The cache');
if (process.env.WILDFIRE_ARCHIVE_DIR)
  await writable(process.env.WILDFIRE_ARCHIVE_DIR, 'The daily fire tables');

// Read as a module. Vite's own way of loading a config file writes a copy next
// to node_modules, which is not writable here.
const [{ preview }, { standaloneConfig }] = await Promise.all([
  import('vite'),
  import('../server/standalone/vite.config.js'),
]);
const port = Number(process.env.PORT) || 4173;
const config = standaloneConfig({ command: 'serve', mode: 'production' });
const server = await preview({
  ...config,
  configFile: false,
  root,
  preview: {
    ...config.preview,
    host: process.env.HOST || '0.0.0.0',
    port,
    strictPort: true,
  },
});
console.log(`Wildfire Watch is running for ${origin} on port ${port}`);

for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => {
    // Let answers under way finish; long-lived streams do not hold it up.
    setTimeout(() => process.exit(0), 3_000).unref();
    server.httpServer.close(() => process.exit(0));
    server.httpServer.closeIdleConnections?.();
  });
