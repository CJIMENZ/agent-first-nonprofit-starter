import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { application } from './app.js';
import { configure } from './config.js';
import { demoIdentity } from './demo-identity.js';
import { loadDemoAssets } from './fixtures.js';
import { identity } from './identity.js';
import { Store } from './store.js';

async function listen(app, port) {
  const server = app.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

export async function serve(config = configure()) {
  await mkdir(dirname(config.dbPath), { recursive: true, mode: 0o700 });
  const store = new Store(config.dbPath, await loadDemoAssets());
  let issuer;
  try {
    if (!config.external) issuer = await listen(await demoIdentity(config), config.port + 1);
    const authority = await identity(config);
    const server = await listen(application(config, authority, store), config.port);
    return {
      config, store, server,
      async close() {
        const servers = [server, issuer].filter(Boolean);
        await Promise.all(servers.map((item) => new Promise((resolve, reject) => {
          item.close((error) => error ? reject(error) : resolve());
          item.closeAllConnections();
        })));
        store.db.close();
      },
    };
  } catch (error) {
    issuer?.close();
    store.db.close();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const running = await serve();
  console.log('Sedgewater Commons at ' + running.config.origin);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void running.close(); });
}
