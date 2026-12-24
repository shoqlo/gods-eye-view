/**
 * What opens when somebody types the bare address: the fires. The 3D map, with
 * everything the globe can show, is one step further, at `/?map`.
 *
 * Install it before the sign-in gate, so that signing in leads to the fires too.
 * The development server does not use it: there `/` is the map.
 */
const MAP_PATH = '/?map';
const FIRES_PATH = '/wildfire';

export { FIRES_PATH, MAP_PATH };

export function frontDoor(req, res, next) {
  if (req.url !== '/' || !['GET', 'HEAD'].includes(req.method)) return next();
  // Pages only: a program that asks for `/` gets the answer it always got.
  if (!String(req.headers.accept ?? '').includes('text/html')) return next();
  res.writeHead(303, { Location: FIRES_PATH, 'Cache-Control': 'no-store' });
  return res.end();
}

/** @returns {import('vite').Plugin} */
export function frontDoorPlugin() {
  return {
    name: 'front-door',
    enforce: 'pre',
    configurePreviewServer(server) {
      server.middlewares.use(frontDoor);
    },
  };
}
