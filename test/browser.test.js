import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { agentGrant, callTool, connectAgent } from '../src/agent-client.js';
import { DemoBrowser, testSite } from './support.js';

const layouts = [
  ['desktop', { viewport: { width: 1440, height: 1000 } }, 45970],
  ['mobile', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }, 46070],
];

async function capture(page, name) {
  const dir = process.env.SMOKE_EVIDENCE_DIR;
  if (!dir) return;
  await mkdir(dir, { recursive: true });
  await page.screenshot({ path: join(dir, name + '.jpg'), type: 'jpeg', quality: 80, fullPage: true, scale: 'css' });
}

async function fits(page) {
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'layout overflow at ' + page.url());
}

async function heading(page, name) {
  await page.getByRole('heading', { name, exact: true, level: 1 }).waitFor();
}

async function photo(page, alt) {
  const image = page.getByRole('img', { name: alt });
  await image.waitFor();
  assert(await image.evaluate(async (element) => { await element.decode(); return element.naturalWidth > 0; }));
}

test('Chromium smoke for the public site and owner workflow', { timeout: 60000 }, async (t) => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, headless: true });
  t.after(() => browser.close());

  for (const [layout, device, startPort] of layouts) {
    await t.test(layout, { timeout: 27000 }, async (t) => {
      const site = await testSite(startPort);
      const { config, store } = site;
      const oldTitle = 'Good things grow downstream.';
      const agentTitle = 'A healthier river starts here.';
      const ownerTitle = 'Our neighbors make rivers healthier.';
      const alt = 'A river below a forested bank';
      const context = await browser.newContext(device);
      const guest = await browser.newContext(device);
      context.setDefaultTimeout(7000);
      guest.setDefaultTimeout(7000);
      let client;
      t.after(async () => {
        await client?.close();
        await context.close();
        await guest.close();
        await site.dispose();
      });
      const visitor = await guest.newPage();
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      assert.equal((await visitor.goto(config.origin)).status(), 200);
      await heading(visitor, oldTitle);
      await visitor.getByRole('banner').getByRole('link', { name: 'Sedgewater Commons' }).waitFor();
      await photo(visitor, 'A broad river winding through green banks and riparian woodland');
      await fits(visitor);
      await capture(visitor, layout + '-home');
      await visitor.getByRole('link', { name: 'Contact Us', exact: true }).click();
      await heading(visitor, 'Contact us');
      await visitor.getByText('Local demo only.', { exact: false }).waitFor();
      await fits(visitor);
      await capture(visitor, layout + '-contact');
      await visitor.getByLabel('Reply email').fill('volunteer@example.test');
      await visitor.getByLabel('Message').fill('I am interested in a fictional cleanup.');
      const [contactResponse] = await Promise.all([
        visitor.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname === '/contact'),
        visitor.getByRole('button', { name: 'Save demo inquiry' }).click(),
      ]);
      assert.equal(contactResponse.status(), 303);
      await visitor.getByRole('status').filter({ hasText: 'Saved to the local outbox.' }).waitFor();
      const outbox = store.row('SELECT reply_email, message, status FROM outbox');
      assert.deepEqual({ ...outbox }, { reply_email: 'volunteer@example.test', message: 'I am interested in a fictional cleanup.', status: 'disabled' });

      const grant = await agentGrant(config);
      const agentBrowser = new DemoBrowser();
      const callback = await agentBrowser.authorize(grant.url, config.issuer, config.agentCallback, 'demo-agent');
      client = await connectAgent(config, (await grant.finish(callback)).access_token);
      const seed = await callTool(client, 'get_page_draft', { slug: 'home' });
      const changedDoc = structuredClone(seed.document);
      changedDoc.blocks[0].text = agentTitle;
      Object.assign(changedDoc.blocks[2], { assetId: 'river-woodland', alt, caption: 'Moosehorn National Wildlife Refuge. Photo by USFWS.' });
      changedDoc.blocks[4].items[0].value = '18';
      const draft = await callTool(client, 'update_page_draft', {
        slug: 'home', expectedVersion: seed.workspaceVersion, expectedDraftId: seed.revisionId, document: changedDoc,
      });

      await page.goto(draft.previewUrl);
      await page.getByRole('button', { name: 'Morgan, website owner' }).click();
      await page.getByRole('button', { name: 'Authorize' }).click();
      await page.waitForURL(draft.previewUrl, { timeout: 7000 });
      await heading(page, agentTitle);
      await photo(page, alt);
      await page.getByText('18', { exact: true }).waitFor();
      await page.getByText('Private preview', { exact: true }).waitFor();
      assert.equal((await guest.request.get(config.origin + '/media/river-woodland')).status(), 404);
      await visitor.goto(config.origin);
      await heading(visitor, oldTitle);

      await page.getByRole('link', { name: 'Review this revision' }).click();
      await heading(page, 'Review Home');
      await page.getByRole('link', { name: 'Page workspace' }).click();
      await heading(page, 'Home');
      assert.equal(await page.getByLabel('Heading text').first().inputValue(), agentTitle);
      assert.equal(await page.getByLabel('Photo', { exact: true }).inputValue(), 'river-woodland');
      assert.equal(await page.getByLabel('Metric 1 value', { exact: true }).inputValue(), '18');
      await page.getByLabel('Heading text').first().fill(ownerTitle);
      await page.getByLabel('Caption').fill('A woodland river at Moosehorn. Photo by USFWS.');
      await page.getByLabel('Metric 1 value', { exact: true }).fill('21');
      await page.getByLabel('Add a block').selectOption('paragraph');
      await page.getByRole('button', { name: 'Add block', exact: true }).click();
      await page.getByLabel('Paragraph text').last().fill('Volunteer crews return next month.');
      await page.getByRole('button', { name: 'Move Paragraph up' }).last().click();
      await fits(page);
      await capture(page, layout + '-editor');
      const [saveResponse] = await Promise.all([
        page.waitForResponse((response) => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/save')),
        page.getByRole('button', { name: 'Save draft', exact: true }).click(),
      ]);
      assert.equal(saveResponse.status(), 303);
      await page.waitForLoadState();
      assert.equal(await page.getByLabel('Heading text').first().inputValue(), ownerTitle);
      await page.getByRole('link', { name: 'Review draft', exact: true }).click();
      await heading(page, 'Review Home');
      await page.getByRole('heading', { name: ownerTitle }).waitFor();
      await page.getByText('21', { exact: true }).waitFor();
      await page.getByText('Volunteer crews return next month.', { exact: true }).waitFor();
      assert.notEqual(page.url(), draft.reviewUrl);
      await capture(page, layout + '-review');
      await visitor.goto(config.origin);
      await heading(visitor, oldTitle);

      await page.getByLabel('I reviewed and approve this exact revision.').check();
      await page.getByRole('button', { name: 'Approve revision' }).click();
      await page.getByRole('status').filter({ hasText: 'This exact revision is approved' }).waitFor();
      await visitor.goto(config.origin);
      await heading(visitor, oldTitle);
      await page.getByRole('button', { name: 'Publish approved revision' }).click();
      await heading(page, 'Home');
      await visitor.goto(config.origin);
      await heading(visitor, ownerTitle);
      await photo(visitor, alt);
      await visitor.getByText('21', { exact: true }).waitFor();
      assert.equal((await guest.request.get(config.origin + '/media/river-woodland')).status(), 200);
      await fits(visitor);
      await capture(visitor, layout + '-published');

      await page.getByLabel('Restore the previous public revision').check();
      await page.getByRole('button', { name: 'Roll back publication' }).click();
      await page.locator('.history').getByText('rollback', { exact: true }).waitFor();
      await visitor.goto(config.origin);
      await heading(visitor, oldTitle);
      assert.equal((await guest.request.get(config.origin + '/media/river-woodland')).status(), 404);
      const events = store.rows("SELECT action, actor_subject FROM audit WHERE page_slug = 'home' ORDER BY id DESC LIMIT 3");
      assert.deepEqual(events.map((entry) => [entry.action, entry.actor_subject]), [
        ['rollback', 'demo-owner'], ['publish', 'demo-owner'], ['approve-revision', 'demo-owner'],
      ]);
      await page.getByRole('link', { name: 'Manage Website', exact: true }).click();
      await heading(page, 'Manage Website');
      await page.getByRole('link', { name: 'Mailing list' }).click();
      await heading(page, 'Mailing list');
      await page.getByRole('link', { name: 'Users' }).click();
      await heading(page, 'Users');
      await page.getByRole('button', { name: 'Sign out' }).click();
      await heading(page, oldTitle);
      assert.deepEqual(errors, []);
    });
  }
});
