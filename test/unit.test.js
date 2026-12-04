import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, contactSubmission, document } from '../src/blocks.js';
import { allowed } from '../src/authority.js';
import { safeReturn } from '../src/identity.js';
import { home } from '../src/fixtures.js';

const id = '5adf2872-b3d6-4bba-921d-b3b1f764a48f';

test('validates strict blocks and renders deterministic inert text', () => {
  const copy = structuredClone(home);
  copy.blocks[0].text = '<img src=x onerror=alert(1)>';
  copy.blocks[2].alt = '" onerror="alert(1)';
  const first = compile(copy, id);
  assert.deepEqual(first, compile(copy, id));
  assert.match(first.html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(first.html, /alt="&quot; onerror=&quot;alert\(1\)"/);
  assert.match(first.previewHtml, new RegExp('/preview-media/' + id + '/river-summer'));
  assert.doesNotMatch(first.html, /preview-media/);
  copy.blocks[2].assetId = '../../private';
  assert.equal(document.safeParse(copy).success, false);
  assert.equal(document.safeParse({ ...home, markup: '<script>x</script>' }).success, false);
  assert.equal(document.safeParse({ ...home, blocks: [home.blocks[1]] }).success, false);
  assert.equal(contactSubmission.safeParse({ email: 'fake@example.test', message: 'Hi', name: 'extra' }).success, false);
});

test('client, scope, role, and redirect boundaries are independent', () => {
  assert(!allowed({ role: 'owner', client: 'agent', scopes: ['website:manage', 'pages:read'] }, 'publish'));
  assert(!allowed({ role: 'editor', client: 'browser', scopes: ['website:manage'] }, 'approve'));
  assert(!allowed({ role: 'agent', client: 'agent', scopes: ['pages:read'] }, 'draft'));
  assert(allowed({ role: 'agent', client: 'agent', scopes: ['pages:archive'] }, 'archive'));
  assert.equal(safeReturn('//elsewhere.test'), '/manage');
  assert.equal(safeReturn('/manage/review/' + id), '/manage/review/' + id);
});
