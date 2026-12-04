import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as oauth from 'oauth4webapi';
import { agentGrant, callTool, connectAgent } from '../src/agent-client.js';
import { authorizationURL, discover, exchangeCode } from '../src/identity.js';
import { DemoBrowser, testSite } from './support.js';

test('OAuth clients, page grants, database revisions, exact approvals and private assets', async (t) => {
  const site = await testSite(45870);
  const { config, store } = site;
  const clients = [];
  t.after(async () => {
    for (const client of clients) await client.close();
    await site.dispose();
  });
  const url = (path) => config.origin + path;
  const anonymous = await fetch(config.agentAudience, { method: 'POST' });
  assert.equal(anonymous.status, 401);
  const challenge = anonymous.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1];
  assert.equal((await (await fetch(challenge)).json()).authorization_servers[0], config.issuer);

  const oauthAgent = async (scopes) => {
    const grant = await agentGrant(config, scopes);
    const browser = new DemoBrowser();
    const callback = await browser.authorize(grant.url, config.issuer, config.agentCallback, 'demo-agent');
    const result = await grant.finish(callback);
    await assert.rejects(grant.finish(callback));
    const client = await connectAgent(config, result.access_token);
    clients.push(client);
    return { client, token: result.access_token };
  };
  const { client, token } = await oauthAgent();
  const tools = (await client.listTools()).tools.map((tool) => tool.name);
  assert(!tools.some((name) => /publish|shell|http|mail/.test(name)));
  const initial = await callTool(client, 'get_page_draft', { slug: 'home' });
  await assert.rejects(callTool(client, 'page_revisions', { slug: 'planning-notes' }), /404/);
  await assert.rejects(callTool(client, 'get_page_draft', { slug: 'contact' }), /404/);
  assert.equal((await fetch(url('/p/planning-notes'))).status, 404);
  assert.equal((await fetch(url('/media/river-woodland'))).status, 404);
  assert.equal((await fetch(url('/media/river-summer'))).status, 200);

  const { client: restricted } = await oauthAgent(['pages:read']);
  assert.equal((await callTool(restricted, 'get_page_draft', { slug: 'home' })).revisionId, initial.revisionId);
  await assert.rejects(callTool(restricted, 'archive_page_draft', { slug: 'home', expectedVersion: 1 }), /403/);

  const created = await callTool(client, 'create_page_draft', { slug: 'cleanup', document: { schemaVersion: 1, title: 'Cleanup',
    blocks: [{ type: 'heading', level: 1, text: 'Upcoming cleanup' }] } });
  assert.equal((await fetch(url('/p/cleanup'))).status, 404);
  const archived = await callTool(client, 'archive_page_draft', { slug: 'cleanup', expectedVersion: created.workspaceVersion });
  assert(archived.archived);
  assert.equal((await callTool(client, 'restore_page_draft', { slug: 'cleanup', expectedVersion: archived.workspaceVersion })).archived, false);

  const next = structuredClone(initial.document);
  next.blocks[0].text = 'A healthier river starts here.';
  next.blocks[2].assetId = 'river-woodland';
  next.blocks[4].items[0].value = '18';
  const edit = { slug: 'home', expectedVersion: initial.workspaceVersion, expectedDraftId: initial.revisionId, document: next };
  const writes = await Promise.allSettled([callTool(client, 'update_page_draft', edit), callTool(client, 'update_page_draft', edit)]);
  assert.deepEqual(writes.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
  assert.match(writes.find((result) => result.status === 'rejected').reason.message, /409/);
  const changed = writes.find((result) => result.status === 'fulfilled').value;
  assert.match(await (await fetch(url('/'))).text(), /Good things grow downstream/);
  assert.equal((await fetch(changed.previewUrl, { redirect: 'manual', headers: { Authorization: 'Bearer ' + token } })).status, 302);
  assert.equal((await fetch(url('/preview-media/' + changed.revisionId + '/river-woodland'))).status, 404);

  const insecure = { [oauth.allowInsecureRequests]: true };
  const metadata = await discover(config.issuer, insecure);
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const browserURL = authorizationURL(metadata, {
    clientId: config.browserId, redirect: config.callback, resource: config.browserAudience, scope: 'openid website:manage',
    verifierChallenge: await oauth.calculatePKCECodeChallenge(verifier), state,
  });
  const oauthBrowser = new DemoBrowser();
  const browserCallback = await oauthBrowser.authorize(browserURL, config.issuer, config.callback, 'demo-owner');
  const browserToken = await exchangeCode(metadata, { client_id: config.browserId }, oauth.ClientSecretBasic(config.browserSecret),
    browserCallback, state, verifier, config.browserAudience, insecure);
  assert.equal((await fetch(config.agentAudience, {
    method: 'POST', headers: { Authorization: 'Bearer ' + browserToken.access_token },
  })).status, 401);

  const owner = new DemoBrowser();
  await owner.signIn(config, 'demo-owner');
  assert.equal((await owner.fetch(config.agentAudience, { method: 'POST' })).status, 401);
  const ownerPreview = await owner.fetch(changed.previewUrl);
  assert.match(await ownerPreview.text(), /A healthier river starts here/);
  assert.match(ownerPreview.headers.get('cache-control'), /no-store/);
  assert.equal((await owner.fetch(url('/preview-media/' + changed.revisionId + '/river-woodland'))).status, 200);
  const review = await (await owner.fetch(changed.reviewUrl)).text();
  const csrf = review.match(/name="csrf" value="([^"]+)"/)[1];
  const post = (browser, action, values) => browser.fetch(url('/manage/pages/home/' + action), {
    method: 'POST', headers: { Origin: config.origin }, body: new URLSearchParams(values),
  });
  const fields = { csrf, version: changed.workspaceVersion, revision: changed.revisionId, confirm: 'yes', hash: changed.contentHash };
  assert.equal((await post(owner, 'approve', { ...fields, csrf: 'wrong' })).status, 403);
  assert.equal((await post(owner, 'approve', { ...fields, hash: '0'.repeat(64) })).status, 409);
  assert.equal((await post(owner, 'approve', fields)).status, 303);
  const approved = await (await owner.fetch(changed.reviewUrl)).text();
  const approval = approved.match(/name="approval" value="([^"]+)"/)[1];
  const second = await callTool(client, 'update_page_draft', { slug: 'home', expectedVersion: changed.workspaceVersion,
    expectedDraftId: changed.revisionId, document: { ...next, title: 'Edited Home' } });
  assert.equal((await post(owner, 'publish', { ...fields, approval })).status, 409);

  const editor = new DemoBrowser();
  await editor.signIn(config, 'demo-editor');
  assert.equal((await editor.fetch(url('/manage/mailing-list'))).status, 403);
  assert.equal((await editor.fetch(url('/manage/users'))).status, 403);
  assert.equal((await editor.fetch(url('/manage/pages/planning-notes'))).status, 404);
  const editorReview = await (await editor.fetch(second.reviewUrl)).text();
  const editorCsrf = editorReview.match(/name="csrf" value="([^"]+)"/)[1];
  assert.equal((await post(editor, 'approve', { csrf: editorCsrf, version: second.workspaceVersion,
    revision: second.revisionId, confirm: 'yes', hash: second.contentHash })).status, 403);

  const archivedHome = await callTool(client, 'archive_page_draft', { slug: 'home', expectedVersion: second.workspaceVersion });
  assert.match(await (await fetch(url('/'))).text(), /Good things grow downstream/);
  assert.equal((await callTool(client, 'restore_page_draft', { slug: 'home', expectedVersion: archivedHome.workspaceVersion })).archived, false);
  const rows = store.rows('SELECT revision_id, author_subject, approving_subject, used_at FROM approvals');
  assert.deepEqual({ ...rows[0] }, { revision_id: changed.revisionId, author_subject: 'demo-agent', approving_subject: 'demo-owner', used_at: null });
  const revisions = await callTool(client, 'page_revisions', { slug: 'home' });
  assert(revisions.audit.some((entry) => entry.action === 'approve-revision' && entry.actor_subject === 'demo-owner'));
  assert.throws(() => store.run('UPDATE revisions SET author_subject = ? WHERE id = ?', 'other', changed.revisionId), /immutable revision/);
});
