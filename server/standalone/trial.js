/**
 * What the trial for one person (`deploy/try.mjs`) needs beyond the hosted
 * server: somebody signed in without a login, and, in a GitHub codespace, the
 * address people see.
 */
import { admitPerson } from '../accounts/gate.js';

/**
 * Whoever asks counts as a person signed in to a hosted server, so the trial
 * shows what people will get there. That includes what they will not get: the
 * provider keys and the assistants, which are the owner's (`gate.js`).
 * @returns {import('vite').Plugin}
 */
export function onePersonPlugin() {
  const you = Object.freeze({ name: 'you', admin: false });
  return {
    name: 'one-person',
    configurePreviewServer(server) {
      server.middlewares.use((req, res, next) =>
        admitPerson(you, req, res, next),
      );
    },
  };
}

/** The address of a port of this codespace, or '' outside one. */
export function codespaceOrigin(port, env = process.env) {
  const name = env.CODESPACE_NAME;
  if (!name) return '';
  const domain =
    env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
  return `https://${name}-${port}.${domain}`;
}

/**
 * GitHub shows a port of a codespace to its owner at an https address of its
 * own. On the way in it writes `localhost` over the Host, and over the page's
 * Origin where there is one. The map's own requests then look as if another
 * site had sent them, and are refused. This puts the address people see back.
 *
 * A Host or an Origin that is neither of the two stays as it is, and is still
 * refused.
 * @param {{origin: string, port: number}} options `origin` as people see it.
 * @returns {import('vite').Plugin}
 */
export function codespacePlugin({ origin, port }) {
  const { host } = new URL(origin);
  const inside = [`localhost:${port}`, `127.0.0.1:${port}`];
  const own = [...inside, 'localhost'].flatMap((name) => [
    `http://${name}`,
    `https://${name}`,
  ]);
  return {
    name: 'codespace-address',
    // Before the check of the Host, which knows the public address only.
    enforce: 'pre',
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        const { headers } = req;
        if (inside.includes(headers.host)) headers.host = host;
        if (own.includes(headers.origin)) headers.origin = origin;
        headers['x-forwarded-proto'] = 'https';
        next();
      });
    },
  };
}
