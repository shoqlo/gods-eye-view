import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// bindPanelDisclosure throws on its retired `buttons`/`onChange` options, and
// the Fire Watch panel mounts during application start: passing them stopped
// the whole globe from loading. The panel must wire its own collapse button.
test('the Fire Watch panel binds disclosure with Escape only', () => {
  const source = readFileSync(new URL('./fireWatch.js', import.meta.url), 'utf8');
  const call = source.slice(
    source.indexOf('bindPanelDisclosure({'),
    source.indexOf('});', source.indexOf('bindPanelDisclosure({')),
  );
  assert.ok(call.length > 0, 'the panel binds its disclosure');
  assert.doesNotMatch(call, /\bbuttons\s*:/);
  // `onChange` inside the Escape handler (collapsePanelOnEscape) is fine; only
  // the panel-level options before `onEscape` must not carry it.
  assert.doesNotMatch(call.slice(0, call.indexOf('onEscape')), /onChange\s*:/);
  assert.match(source, /collapseButton\.addEventListener\('click', onCollapseClick\)/);
  assert.match(source, /collapseButton\.removeEventListener\('click', onCollapseClick\)/);
});
