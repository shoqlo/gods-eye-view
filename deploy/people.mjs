#!/usr/bin/env node
/**
 * Logins from the server's own command line, for when nobody who may invite can
 * sign in. Day to day, use the People page.
 *
 *   node deploy/people.mjs list
 *   node deploy/people.mjs invite ana@uni.example [--admin]
 *   node deploy/people.mjs remove ana@uni.example
 *
 * Inviting somebody who already has a login gives them a link to choose a new
 * password; the old one works until they do.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { publicOrigin } from '../server/accounts/gate.js';
import {
  AccountError,
  cleanName,
  createPeople,
} from '../server/accounts/people.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const people = createPeople({
  dir: path.resolve(root, process.env.WILDFIRE_DATA_DIR || '.wildfire'),
});
const [command, ...rest] = process.argv.slice(2);
const admin = rest.includes('--admin');
const names = rest.filter((word) => word !== '--admin');

try {
  if (command === 'list') {
    const day = (time) => time.slice(0, 10);
    for (const {
      name,
      admin: may,
      active,
      seen,
      invitedUntil,
    } of people.list())
      console.log(
        [
          name.padEnd(32),
          may ? 'may invite' : '          ',
          active
            ? `last here ${seen ? day(seen) : 'never'}`
            : invitedUntil
              ? `invited, link works until ${day(invitedUntil)}`
              : 'invited, link expired',
        ].join('  '),
      );
  } else if (command === 'invite' && names.length) {
    const origin = publicOrigin(process.env.WILDFIRE_ORIGIN);
    if (!origin) throw new AccountError('WILDFIRE_ORIGIN is not set.');
    // Check them all before making a link for any of them.
    for (const name of names.map(cleanName)) {
      const { code } = people.invite(name, { admin: admin || undefined });
      console.log(`${name}: ${origin}/welcome?code=${code}`);
    }
    console.log('Each link works once, for 7 days.');
  } else if (command === 'remove' && names.length) {
    for (const name of names) {
      people.remove(name);
      console.log(`${name} is removed and signed out.`);
    }
  } else {
    console.error(
      'Use: people.mjs list | invite NAME... [--admin] | remove NAME...',
    );
    process.exitCode = 2;
  }
} catch (error) {
  if (!(error instanceof AccountError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
