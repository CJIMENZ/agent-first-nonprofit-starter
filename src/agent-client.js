import * as oauth from 'oauth4webapi';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { clientScopes } from './authority.js';
import { authorizationURL, discover, exchangeCode } from './identity.js';

export async function agentGrant(config, scopes = clientScopes.agent) {
  const options = config.external ? {} : { [oauth.allowInsecureRequests]: true };
  const metadata = await discover(config.issuer, options);
  const verifier = oauth.generateRandomCodeVerifier();
  const state = oauth.generateRandomState();
  const client = { client_id: config.agentId };
  return {
    url: authorizationURL(metadata, {
      clientId: config.agentId, redirect: config.agentCallback, resource: config.agentAudience,
      scope: ['openid', ...scopes].join(' '), verifierChallenge: await oauth.calculatePKCECodeChallenge(verifier), state,
    }),
    async finish(callback) {
      return exchangeCode(metadata, client, oauth.None(), callback, state, verifier, config.agentAudience, options);
    },
  };
}

export async function connectAgent(config, accessToken) {
  const transport = new StreamableHTTPClientTransport(new URL(config.agentAudience), {
    requestInit: { headers: { Authorization: 'Bearer ' + accessToken } },
  });
  const client = new Client({ name: 'sedgewater-demo-client', version: '1.0.0' });
  await client.connect(transport);
  return client;
}

export async function callTool(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  if (result.isError) throw new Error(result.content[0]?.text ?? 'Tool returned an error.');
  return result.structuredContent;
}
