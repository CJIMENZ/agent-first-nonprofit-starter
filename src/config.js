import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { z } from 'zod';
import { demoPrincipals } from './authority.js';

const principalSchema = z.record(z.string().min(1), z.strictObject({
  label: z.string().min(1),
  role: z.enum(['owner', 'editor', 'agent']),
  pages: z.array(z.string()),
}));

function cleanUrl(value, label, loopbackOnly = false) {
  const parsed = new URL(value);
  const loopback = parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1';
  if ((loopbackOnly ? !loopback : parsed.protocol !== 'https:') || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error('Invalid ' + label + ' URL.');
  }
  return parsed.href.replace(/\/$/, '');
}

export function configure(env = process.env) {
  const port = z.coerce.number().int().min(1024).max(65533).parse(env.PORT ?? 4310);
  const external = env.IDENTITY_MODE === 'external';
  if (env.IDENTITY_MODE && !['demo', 'external'].includes(env.IDENTITY_MODE)) throw new Error('Unknown identity mode.');
  const localOrigin = 'http://127.0.0.1:' + port;
  const origin = cleanUrl(external ? env.SITE_ORIGIN : localOrigin, 'site', !external);
  if (new URL(origin).origin !== origin) throw new Error('SITE_ORIGIN must be an origin without a path.');
  const config = {
    external, port, origin,
    issuer: cleanUrl(external ? env.OAUTH_ISSUER : 'http://127.0.0.1:' + (port + 1), 'issuer', !external),
    browserAudience: origin + '/manage', agentAudience: origin + '/mcp',
    browserId: external ? env.OAUTH_BROWSER_CLIENT_ID : 'watershed-browser',
    browserSecret: external ? env.OAUTH_BROWSER_CLIENT_SECRET : randomBytes(36).toString('base64url'),
    agentId: external ? env.OAUTH_MCP_CLIENT_ID : 'watershed-mcp',
    callback: origin + '/oauth/callback',
    agentCallback: 'http://127.0.0.1:' + (port + 2) + '/callback',
    principals: external ? principalSchema.parse(JSON.parse(env.SITE_PRINCIPALS ?? '{}')) : demoPrincipals,
    dbPath: resolve(env.DATABASE_PATH ?? '.data/site.sqlite'),
  };
  if (!config.browserId || !config.browserSecret || !config.agentId || config.browserId === config.agentId ||
      !Object.values(config.principals).some((principal) => principal.role === 'owner')) {
    throw new Error('Supply distinct OAuth client IDs, a browser secret, and at least one authorized owner.');
  }
  return config;
}
