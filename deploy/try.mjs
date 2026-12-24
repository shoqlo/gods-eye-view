#!/usr/bin/env node
/**
 * Try Wildfire Watch: all of it, for one person, without a server.
 *
 *   node deploy/try.mjs            straight to the fires, no login
 *   node deploy/try.mjs --login    with the sign-in, as people you invite see it
 *
 * It installs and builds what is missing in this folder, starts the site with
 * the settings of the hosted server, and says where to open it. Only this
 * computer can reach it; in a GitHub codespace, only the account it belongs to.
 */
import { spawn } from 'node:child_process';
import {
  createWriteStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
} from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { format } from 'node:util';

const root = fileURLToPath(new URL('..', import.meta.url));
const at = (...parts) => path.join(root, ...parts);
const say = (text) => process.stdout.write(`${text}\n`);

function stop(message) {
  console.error(`\n${message}`);
  process.exit(1);
}

/** Run one step quietly, and show what it said only if it fails. */
async function step(what, command) {
  say(`${what} ...`);
  const start = Date.now();
  let output = '';
  const code = await new Promise((resolve) => {
    // npm is a script on Windows, which only a shell can start.
    const child = spawn(command, {
      cwd: root,
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PUPPETEER_SKIP_DOWNLOAD: '1' },
    });
    const keep = (chunk) => {
      output = `${output}${chunk}`.slice(-20_000);
    };
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    child.on('error', (error) => {
      keep(error.message);
      resolve(1);
    });
    child.on('close', resolve);
  });
  if (code !== 0)
    stop(
      `${output.trim()}\n\n"${command}" did not work; the reason is above. Run this again to retry.`,
    );
  say(`   done in ${Math.round((Date.now() - start) / 1000)} s`);
}

/** Whether node_modules holds what package-lock.json asks for. */
function installed() {
  try {
    const read = (file) => JSON.parse(readFileSync(file, 'utf8')).packages;
    const there = read(at('node_modules', '.package-lock.json'));
    return Object.entries(read(at('package-lock.json'))).every(
      ([name, { version, optional, link }]) =>
        !name || link || optional || there[name]?.version === version,
    );
  } catch {
    return false;
  }
}

/** Whether the built pages are newer than everything they are built from. */
function built() {
  const newest = (file) => {
    const about = statSync(file, { throwIfNoEntry: false });
    if (!about?.isDirectory()) return about?.mtimeMs ?? 0;
    return Math.max(
      0,
      ...readdirSync(file).map((name) => newest(path.join(file, name))),
    );
  };
  const made = newest(at('dist', 'index.html'));
  return ['src', 'public', 'build', 'index.html', 'package-lock.json'].every(
    (name) => newest(at(name)) < made,
  );
}

const isFree = (port) =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });

/** Whether Wildfire Watch answers there already. */
async function isRunning(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/wildfire`, {
      headers: { accept: 'text/html' },
      signal: AbortSignal.timeout(5_000),
    });
    return (await response.text()).includes('Wildfire Watch');
  } catch {
    return false;
  }
}

/** Show it in the browser of the computer this runs on. */
function openBrowser(url) {
  const [command, ...args] = {
    win32: ['cmd', '/c', 'start', '""', url],
    darwin: ['open', url],
  }[process.platform] ?? ['xdg-open', url];
  spawn(command, args, { stdio: 'ignore', windowsVerbatimArguments: true })
    // No browser here: the address is on the screen.
    .on('error', () => {})
    .unref();
}

/** What the server says goes to a file. Here it would only bury the link. */
function logTo(file) {
  const log = createWriteStream(file);
  for (const level of ['debug', 'log', 'info', 'warn', 'error'])
    console[level] = (...parts) =>
      log.write(`${new Date().toISOString()} ${format(...parts)}\n`);
}

/**
 * GitHub stops a codespace after half an hour without typing in it or output in
 * its terminal. Reading the site in another tab is neither, so the terminal says
 * something while somebody does: a page was opened in the last two hours, and
 * still asks for something. After that a forgotten tab does not use up the free
 * hours, and the codespace stops.
 * @returns {import('vite').Plugin}
 */
function sayInUse(everyMs = 10 * 60_000, atMostMs = 2 * 3_600_000) {
  let openedAt = -Infinity;
  let askedAt = -Infinity;
  setInterval(() => {
    const now = Date.now();
    if (now - askedAt < everyMs && now - openedAt < atMostMs)
      say(`   in use, ${new Date(now).toISOString().slice(11, 16)} UTC`);
  }, everyMs);
  return {
    name: 'in-use',
    enforce: 'pre',
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        askedAt = Date.now();
        if (req.headers.accept?.includes('text/html')) openedAt = askedAt;
        next();
      });
    },
  };
}

/** Wait until the first list of fires is complete, and say what is in it. */
async function firstList(port) {
  const url = `http://127.0.0.1:${port}/api/fire-watch?limit=1`;
  const number = (value) => value.toLocaleString('en-US');
  let last = null;
  for (const end = Date.now() + 120_000; Date.now() < end;) {
    const answer = await fetch(url).then(
      (response) => (response.ok ? response.json() : null),
      () => null,
    );
    last = answer ?? last;
    if (typeof last?.counts?.withCameras === 'number') break;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  if (!last)
    return say(
      '   NASA has not answered yet. The page keeps asking and fills by itself.',
    );
  const { burning, withCameras } = last.counts;
  const age = (Date.now() - last.dataTime) / 3_600_000;
  return say(
    `   ${number(burning)} places burning; the newest detection is ${age.toFixed(1)} hours old\n` +
      (withCameras === null
        ? '   the lists of cameras are still loading'
        : `   ${number(withCameras)} of them with a public camera in reach`),
  );
}

/* ---------------------------------------------------------------- start */

const [major, minor] = process.versions.node.split('.').map(Number);
if (!((major === 24 && minor >= 14) || major === 26))
  stop(
    `This needs Node 24 or 26, and here is ${process.versions.node}. Get it at https://nodejs.org and run this again.`,
  );

const withLogin = process.argv.includes('--login');
const inCodespace = Boolean(process.env.CODESPACE_NAME);
let port = Number(process.env.PORT) || 4173;

const { codespaceOrigin, codespacePlugin, onePersonPlugin } =
  await import('../server/standalone/trial.js');
const originOf = (number) =>
  codespaceOrigin(number) || `http://localhost:${number}`;
if (await isRunning(port)) {
  say(
    `Wildfire Watch is running already: ${originOf(port)}/wildfire\nTo start it again, stop it first with Ctrl+C where it runs.`,
  );
  process.exit(0);
}
// A codespace shows one port only. Elsewhere, step aside for another program.
while (!inCodespace && !(await isFree(port))) port += 1;
const origin = originOf(port);

say('Wildfire Watch, on trial. Ctrl+C stops it.\n');
if (!installed())
  await step(
    'Getting the parts (1 to 2 minutes, once)',
    'npm ci --no-audit --no-fund',
  );
if (!built())
  await step('Building the pages (1 to 2 minutes, once)', 'npm run build');

const { serve, setDefaults } = await import('./serve.mjs');
const keep = at('.wildfire', 'trial');
mkdirSync(keep, { recursive: true });
const log = path.join(keep, 'log.txt');
logTo(log);
setDefaults({
  NODE_ENV: 'production',
  WILDFIRE_ARCHIVE_DIR: path.join(keep, 'archive'),
});
Object.assign(process.env, {
  // Setting it is what turns the logins on.
  WILDFIRE_ORIGIN: withLogin ? origin : '',
  WILDFIRE_DATA_DIR: keep,
  GEV_ALLOWED_HOSTS: [process.env.GEV_ALLOWED_HOSTS, new URL(origin).hostname]
    .filter(Boolean)
    .join(),
});
// GitHub gives every program in a codespace a key to the repository. The site
// needs none.
if (inCodespace) delete process.env.GITHUB_TOKEN;
let start = `${origin}/wildfire`;
if (withLogin) {
  const { createPeople } = await import('../server/accounts/people.js');
  const people = createPeople({ dir: keep });
  if (!people.hasAdmin())
    start = `${origin}/welcome?code=${people.invite('you', { admin: true }).code}`;
}
say('Starting. The first list of fires takes about half a minute ...');
await serve({
  host: '127.0.0.1',
  port,
  plugins: [
    inCodespace && sayInUse(),
    inCodespace && codespacePlugin({ origin, port }),
    !withLogin && onePersonPlugin(),
  ],
});
if (!withLogin) await firstList(port);
say(`\nOpen  ${start}\n`);
say(`(What the server reports is in ${path.relative(process.cwd(), log)})`);
if (!inCodespace) openBrowser(start);
