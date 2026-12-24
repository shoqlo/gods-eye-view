/** The trial for one person, as its own computer and GitHub's send requests. */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isAllowedHost,
  resolveAllowedHosts,
} from '../../build/allowedHosts.js';
import { admitSameSite } from '../providers/common/same-site.js';
import { codespaceOrigin, codespacePlugin, onePersonPlugin } from './trial.js';

const PORT = 4173;
const ENV = { CODESPACE_NAME: 'fluffy-space-waffle-x5v9' };
const ORIGIN = codespaceOrigin(PORT, ENV);
const HOST = new URL(ORIGIN).host;

/** The requests a site with these plugins lets through to a guarded route. */
function site(plugins, allowed) {
  const steps = [];
  for (const plugin of plugins)
    plugin.configurePreviewServer({
      middlewares: { use: (step) => steps.push(step) },
    });
  return (headers, { url = '/api/overpass', method = 'POST' } = {}) => {
    const req = {
      url,
      method,
      headers: { ...headers },
      socket: { remoteAddress: '127.0.0.1' },
    };
    const res = {
      statusCode: 200,
      setHeader() {},
      writeHead(status) {
        this.statusCode = status;
      },
      end(body) {
        this.body = body;
      },
    };
    let reached = false;
    const run = (i) => {
      if (i < steps.length) return steps[i](req, res, () => run(i + 1));
      if (!isAllowedHost(req.headers.host, resolveAllowedHosts(allowed)))
        return res.writeHead(403);
      reached = !admitSameSite(req, res);
      return undefined;
    };
    run(0);
    return { reached, req, res };
  };
}

const inCodespace = site(
  [codespacePlugin({ origin: ORIGIN, port: PORT }), onePersonPlugin()],
  new URL(ORIGIN).hostname,
);
const atHome = site([onePersonPlugin()]);

test('the address of a codespace, and none anywhere else', () => {
  assert.equal(ORIGIN, 'https://fluffy-space-waffle-x5v9-4173.app.github.dev');
  assert.equal(
    codespaceOrigin(80, {
      ...ENV,
      GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'preview.example',
    }),
    'https://fluffy-space-waffle-x5v9-80.preview.example',
  );
  assert.equal(codespaceOrigin(PORT, {}), '');
});

test('in a codespace the map’s own requests get through, whatever GitHub writes over', () => {
  const forwarded = {
    'x-forwarded-for': '203.0.113.9',
    'x-forwarded-host': HOST,
    'x-forwarded-proto': 'https',
    'sec-fetch-site': 'same-origin',
  };
  for (const [host, origin] of [
    [`localhost:${PORT}`, `http://localhost:${PORT}`],
    [`localhost:${PORT}`, `https://localhost:${PORT}`],
    [`localhost:${PORT}`, 'https://localhost'],
    [`localhost:${PORT}`, ORIGIN],
    [`127.0.0.1:${PORT}`, ORIGIN],
    [HOST, ORIGIN],
  ]) {
    const { reached, req } = inCodespace({ ...forwarded, host, origin });
    assert.equal(reached, true, `${host} ${origin}`);
    assert.equal(req.headers.host, HOST);
    assert.equal(req.account.name, 'you');
  }
  // A page has no Origin, nor has a program inside the codespace.
  assert.equal(inCodespace({ ...forwarded, host: HOST }).reached, true);
  assert.equal(inCodespace({ host: `localhost:${PORT}` }).reached, true);
});

test('another site gets nothing, in a codespace or at home', () => {
  const local = `localhost:${PORT}`;
  for (const [ask, host] of [
    [inCodespace, local],
    [inCodespace, HOST],
    [atHome, local],
  ])
    for (const headers of [
      { origin: 'https://evil.example' },
      { origin: 'null' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'cross-site', origin: `http://${local}` },
      // A neighbour on GitHub is another site too.
      { origin: 'https://somebody-else-4173.app.github.dev' },
    ])
      assert.equal(
        ask({ host, ...headers }).reached,
        false,
        `${host} ${JSON.stringify(headers)}`,
      );
  assert.equal(inCodespace({ host: 'evil.example' }).reached, false);
  assert.equal(atHome({ host: 'evil.example' }).reached, false);
});

test('at home the map’s own requests get through as they are', () => {
  const host = `localhost:${PORT}`;
  const { reached, req } = atHome({ host, origin: `http://${host}` });
  assert.equal(reached, true);
  assert.equal(req.account.name, 'you');
  assert.equal(req.account.admin, false);
});

test('keys and assistants are the owner’s, as on a hosted server', () => {
  for (const ask of [inCodespace, atHome])
    for (const url of ['/mcp', '/api/setup/status', '/x/../api/openai/chat']) {
      const { reached, res } = ask({ host: `localhost:${PORT}` }, { url });
      assert.equal(reached, false, url);
      assert.equal(res.statusCode, 404, url);
      assert.equal(JSON.parse(res.body).hosted, true);
    }
});
