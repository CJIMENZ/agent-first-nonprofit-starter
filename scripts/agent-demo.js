import { createServer } from 'node:http';
import { once } from 'node:events';
import { agentGrant, callTool, connectAgent } from '../src/agent-client.js';
import { configure } from '../src/config.js';

const command = process.argv[2] ?? 'get';
if (!['get', 'home-example'].includes(command)) throw new Error('Use get or home-example.');
const config = configure();
if (config.external) throw new Error('This interactive demo client is for the loopback identity fixture.');
const grant = await agentGrant(config);
const target = new URL(config.agentCallback);

let complete;
let fail;
const reply = new Promise((resolve, reject) => { complete = resolve; fail = reject; });
const loopback = createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' || req.headers.host !== target.host || !req.url.startsWith('/callback?')) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Callback received. Return to the terminal for the result.');
  complete(new URL(req.url, target.origin));
});
loopback.listen(Number(target.port), '127.0.0.1');
await once(loopback, 'listening');
const timeout = setTimeout(() => fail(new Error('Authorization timed out.')), 180_000);
console.log('Open this URL in your browser, choose the draft assistant, then select Authorize.\n' + grant.url.href);

try {
  const token = await grant.finish(await reply);
  const client = await connectAgent(config, token.access_token);
  try {
    const draft = await callTool(client, 'get_page_draft', { slug: 'home' });
    if (command === 'get') {
      console.log(JSON.stringify(draft, null, 2));
    } else {
      const heading = draft.document.blocks.find((block) => block.type === 'heading' && block.level === 1);
      const photo = draft.document.blocks.find((block) => block.type === 'image');
      const metrics = draft.document.blocks.find((block) => block.type === 'metrics');
      if (!heading || !photo || !metrics) throw new Error('This example expects the seeded Home blocks.');
      heading.text = 'A healthier river starts here.';
      Object.assign(photo, {
        assetId: 'river-woodland', alt: 'A river below a forested bank', caption: 'Moosehorn National Wildlife Refuge. Photo by USFWS.',
      });
      metrics.items[0].value = '18';
      const changed = await callTool(client, 'update_page_draft', {
        slug: 'home', expectedVersion: draft.workspaceVersion, expectedDraftId: draft.revisionId, document: draft.document,
      });
      console.log('Saved Home draft ' + changed.revisionId + '\nPreview: ' + changed.previewUrl + '\nReview: ' + changed.reviewUrl);
    }
  } finally {
    await client.close();
  }
} finally {
  clearTimeout(timeout);
  loopback.close();
  loopback.closeAllConnections();
}
