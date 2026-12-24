/** The hosting files in `deploy/`, as far as they can be run without Docker. */
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const read = (name) => readFileSync(path.join(root, 'deploy', name), 'utf8');

function run(command, args, env = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      {
        cwd: root,
        env: { PATH: process.env.PATH, ...env },
        timeout: 20_000,
      },
      (error, stdout, stderr) =>
        resolve({ code: error ? error.code : 0, stdout, stderr }),
    );
  });
}

function folder(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wildfire-deploy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the server does not start without logins', async (t) => {
  const none = await run('node', ['deploy/start.mjs']);
  assert.equal(none.code, 1);
  assert.match(none.stderr, /set WILDFIRE_ORIGIN/);
  const wrong = await run('node', ['deploy/start.mjs'], {
    WILDFIRE_ORIGIN: 'http://fires.example.org',
    WILDFIRE_DATA_DIR: folder(t),
  });
  assert.equal(wrong.code, 1);
  assert.match(wrong.stderr, /Wildfire Watch did not start: .*https/);
});

test('logins from the command line', async (t) => {
  const env = {
    WILDFIRE_ORIGIN: 'https://fires.example.org',
    WILDFIRE_DATA_DIR: folder(t),
  };
  const people = (...args) => run('node', ['deploy/people.mjs', ...args], env);
  const invited = await people('invite', 'Ana@uni.example', 'ben', '--admin');
  assert.equal(invited.code, 0, invited.stderr);
  assert.match(
    invited.stdout,
    /^ana@uni\.example: https:\/\/fires\.example\.org\/welcome\?code=[\w-]{43}\nben: /,
  );
  assert.match((await people('list')).stdout, /^ben +may invite +invited/m);
  assert.match((await people('remove', 'ana@uni.example')).stdout, /removed/);
  assert.doesNotMatch((await people('list')).stdout, /ana/);
  const wrong = await people('invite', 'not a name');
  assert.equal(wrong.code, 1);
  assert.match(wrong.stderr, /^A name is/);
  assert.equal((await people('dance')).code, 2);
});

test('the script reads as shell, and explains itself', async () => {
  const checked = await run('bash', ['-n', 'deploy/wildfire.sh']);
  assert.equal(checked.code, 0, checked.stderr);
  const help = await run('bash', ['deploy/wildfire.sh']);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /setup +install, ask three questions, start/);
  assert.equal((await run('bash', ['deploy/wildfire.sh', 'dance'])).code, 2);
});

test('the files name each other and the settings correctly', () => {
  for (const name of [
    'compose.yaml',
    'Caddyfile',
    'Dockerfile',
    '.env.example',
  ])
    assert.ok(existsSync(path.join(root, 'deploy', name)), name);
  const settings = new Set(
    [...read('.env.example').matchAll(/^(?:# )?([A-Z_]+)=/gm)].map(
      ([, name]) => name,
    ),
  );
  for (const [, name] of read('compose.yaml').matchAll(/\$\{([A-Z_]+)/g))
    assert.ok(settings.has(name), `${name} is not in .env.example`);
  // The app is reached through Caddy only: just one service publishes ports.
  assert.equal(read('compose.yaml').match(/^ {4}ports:/gm).length, 1);
  assert.match(read('compose.yaml'), /read_only: true/);
  // Both images are pinned. The site is built and run on one Node, which may be
  // newer than the one CI tests with (security releases) but never older.
  assert.match(read('compose.yaml'), /image: caddy:\S+@sha256:[0-9a-f]{64}/);
  const node = /^FROM (node:(\d+)\.(\d+)\.(\d+)\S*@sha256:[0-9a-f]{64})( |$)/gm;
  const age = ([, , major, minor, patch]) =>
    major * 1e6 + minor * 1e3 + Number(patch);
  const [build, run, ...more] = [...read('Dockerfile').matchAll(node)];
  assert.equal(build[1], run[1]);
  assert.equal(more.length, 0);
  const [ci] = readFileSync(path.join(root, 'Dockerfile'), 'utf8').matchAll(
    node,
  );
  assert.ok(age(run) >= age(ci), `${run[1]} is older than ${ci[1]}`);
});
