/**
 * The built site and its data routes, as people use them: shared by the hosted
 * server (`start.mjs`) and by the trial for one person (`try.mjs`).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { frontDoorPlugin } from '../server/standalone/front-door.js';

export const root = fileURLToPath(new URL('..', import.meta.url));

/**
 * Every camera in fire country. A network that is over its limit drops the
 * cameras farthest from a city first, which is where the fires are, so these
 * are set above what each network has. City networks are kept small.
 */
const CAMERAS = Object.freeze({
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
});

/** Settings somebody has already made win. */
export function setDefaults(settings) {
  for (const [name, value] of Object.entries(settings))
    if (!process.env[name]) process.env[name] = value;
}

/**
 * Start it. `plugins` see a request before anything else does.
 * @param {{host: string, port: number, plugins?: import('vite').Plugin[]}} options
 */
export async function serve({ host, port, plugins = [] }) {
  setDefaults(CAMERAS);
  // Read as a module. Vite's own way of loading a config file writes a copy next
  // to node_modules, which is not writable on a hosted server.
  const [{ preview }, { standaloneConfig }] = await Promise.all([
    import('vite'),
    import('../server/standalone/vite.config.js'),
  ]);
  const config = standaloneConfig({ command: 'serve', mode: 'production' });
  const server = await preview({
    ...config,
    plugins: [...plugins, frontDoorPlugin(), ...config.plugins],
    configFile: false,
    root: path.resolve(root),
    preview: { ...config.preview, host, port, strictPort: true },
  });
  for (const signal of ['SIGTERM', 'SIGINT'])
    process.once(signal, () => {
      // Let answers under way finish; long-lived streams do not hold it up.
      setTimeout(() => process.exit(0), 3_000).unref();
      server.httpServer.close(() => process.exit(0));
      server.httpServer.closeIdleConnections?.();
    });
  return server;
}
