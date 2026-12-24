/**
 * The US risk list reads two of this server's own routes over loopback. Those
 * requests carry a key made afresh each time the server starts, so the sign-in
 * gate can tell them from a visitor's. Being on the same machine proves
 * nothing: everything a reverse proxy passes on arrives from there too.
 */
import { randomBytes } from 'node:crypto';
import { sameText } from './people.js';

const HEADER = 'x-wildfire-internal';
const KEY = randomBytes(32).toString('base64url');

export const INTERNAL_HEADERS = Object.freeze({ [HEADER]: KEY });

export const isInternal = (req) =>
  typeof req.headers?.[HEADER] === 'string' &&
  sameText(req.headers[HEADER], KEY);
