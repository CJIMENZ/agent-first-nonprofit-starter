import express from 'express';
import helmet from 'helmet';
import { randomBytes } from 'node:crypto';
import { exportJWK, generateKeyPair } from 'jose';
import { Provider, errors } from 'oidc-provider';
import { escapeHtml as h } from './blocks.js';
import { clientScopes } from './authority.js';

export async function demoIdentity(config) {
  if (config.external) throw new Error('Demo identity must remain local.');
  const { privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...await exportJWK(privateKey), kid: 'ephemeral-demo', alg: 'RS256', use: 'sig' };
  const provider = new Provider(config.issuer, {
    jwks: { keys: [jwk] },
    cookies: { keys: [randomBytes(32).toString('hex')] },
    clients: [
      { client_id: config.browserId, client_secret: config.browserSecret, redirect_uris: [config.callback], token_endpoint_auth_method: 'client_secret_basic' },
      { client_id: config.agentId, redirect_uris: [config.agentCallback], token_endpoint_auth_method: 'none', application_type: 'native' },
    ],
    pkce: { required: () => true },
    ttl: { AccessToken: 900, AuthorizationCode: 60, IdToken: 900, Interaction: 300, Session: 1800, Grant: 1800 },
    findAccount: (_ctx, sub) => Object.hasOwn(config.principals, sub) ? { accountId: sub, claims: () => ({ sub }) } : undefined,
    interactions: { url: (_ctx, interaction) => '/choose/' + interaction.uid },
    features: {
      devInteractions: { enabled: false },
      resourceIndicators: {
        enabled: true,
        getResourceServerInfo(_ctx, resource, client) {
          const flavor = client.clientId === config.browserId ? 'browser' : 'agent';
          const target = flavor === 'browser' ? config.browserAudience : config.agentAudience;
          if (resource !== target) throw new errors.InvalidTarget('Resource unavailable for this client.');
          return { scope: clientScopes[flavor].join(' '), audience: target, accessTokenTTL: 900, accessTokenFormat: 'jwt' };
        },
      },
    },
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ strictTransportSecurity: false, referrerPolicy: { policy: 'strict-origin' }, contentSecurityPolicy: { directives: { upgradeInsecureRequests: null, formAction: ["'self'", config.origin, new URL(config.agentCallback).origin] } } }));
  app.use((req, res, next) => {
    if (req.get('host') !== new URL(config.issuer).host) return res.sendStatus(421);
    res.set('Cache-Control', 'no-store');
    next();
  });

  app.get('/choose/:uid', async (req, res) => {
    const interaction = await provider.interactionDetails(req, res);
    if (interaction.uid !== req.params.uid) return res.sendStatus(400);
    const isAgent = interaction.params.client_id === config.agentId;
    const isLogin = interaction.prompt.name === 'login';
    const choices = Object.entries(config.principals)
      .filter(([, value]) => isAgent === (value.role === 'agent'))
      .map(([sub, value]) => '<button name="subject" value="' + h(sub) + '">' + h(value.label) + '</button>').join(' ');
    const controls = isLogin ? choices : '<p>Requested permissions: ' + h(interaction.params.scope) + '</p><button>Authorize</button>';
    res.type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Local identity</title><body><main><h1>Sedgewater Commons local identity</h1><p>Choose a fictional account for ' +
      (isAgent ? 'the draft assistant' : 'Manage Website') + '.</p><form method="post">' + controls + '</form></main></body></html>');
  });

  app.post('/choose/:uid', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (req.get('origin') !== config.issuer) return res.sendStatus(403);
    const { uid, params, prompt, grantId, session } = await provider.interactionDetails(req, res);
    if (uid !== req.params.uid) return res.sendStatus(400);
    const isAgent = params.client_id === config.agentId;
    if (prompt.name === 'login') {
      const subject = req.body.subject;
      if (!Object.hasOwn(config.principals, subject) || isAgent !== (config.principals[subject].role === 'agent')) return res.sendStatus(403);
      return provider.interactionFinished(req, res, { login: { accountId: subject } }, { mergeWithLastSubmission: false });
    }
    if (prompt.name !== 'consent' || !session?.accountId || !Object.hasOwn(config.principals, session.accountId) ||
        isAgent !== (config.principals[session.accountId].role === 'agent')) return res.sendStatus(403);
    const grant = grantId ? await provider.Grant.find(grantId) : new provider.Grant({ accountId: session.accountId, clientId: params.client_id });
    if (prompt.details.missingOIDCScope) grant.addOIDCScope(prompt.details.missingOIDCScope.join(' '));
    for (const [resource, scopes] of Object.entries(prompt.details.missingResourceScopes ?? {})) grant.addResourceScope(resource, scopes.join(' '));
    await provider.interactionFinished(req, res, { consent: { grantId: await grant.save() } }, { mergeWithLastSubmission: true });
  });

  app.use(provider.callback());
  app.use((_error, _req, res, _next) => res.status(400).send('Local authorization could not continue. Start sign-in again.'));
  return app;
}
