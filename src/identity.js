import { randomBytes } from 'node:crypto';
import * as oauth from 'oauth4webapi';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { clientScopes, Problem } from './authority.js';

const nonce = () => randomBytes(32).toString('base64url');
const localOAuth = { [oauth.allowInsecureRequests]: true };
const authError = () => new Problem(401, 'Sign in from an authorized account.');
const maxSessionSeconds = 900;

class ExpiringEntries {
  entries = new Map();

  put(value, seconds) {
    const time = Date.now();
    for (const [id, entry] of this.entries) if (entry.until <= time) this.entries.delete(id);
    if (this.entries.size >= 1000) throw new Problem(503, 'Sign-in is busy. Try again shortly.');
    const id = nonce();
    this.entries.set(id, { value, until: time + seconds * 1000 });
    return id;
  }

  take(id, consume = false) {
    const entry = this.entries.get(id);
    if (consume || (entry && entry.until <= Date.now())) this.entries.delete(id);
    if (entry?.until > Date.now()) return entry.value;
  }

  delete(id) { this.entries.delete(id); }
}

export function cookie(req, name) {
  return (req.get('cookie') ?? '').split(';').map((pair) => pair.trim())
    .find((pair) => pair.startsWith(name + '='))?.slice(name.length + 1);
}

export function safeReturn(value) {
  return typeof value === 'string' && /^\/(?:manage(?:\/[a-z0-9-]+)*|preview\/[a-f0-9-]+)$/.test(value) ? value : '/manage';
}

export async function discover(issuer, options) {
  const expected = new URL(issuer);
  const raw = await oauth.discoveryRequest(expected, options);
  return oauth.processDiscoveryResponse(expected, raw);
}

export function authorizationURL(metadata, { clientId, redirect, scope, verifierChallenge, state, resource }) {
  const url = new URL(metadata.authorization_endpoint);
  for (const [key, value] of Object.entries({
    client_id: clientId, redirect_uri: redirect, response_type: 'code', scope,
    code_challenge_method: 'S256', code_challenge: verifierChallenge, state, resource, prompt: 'login',
  })) url.searchParams.set(key, value);
  return url;
}

export async function exchangeCode(metadata, client, clientAuth, callback, state, verifier, resource, options) {
  const params = oauth.validateAuthResponse(metadata, client, callback, state);
  const response = await oauth.authorizationCodeGrantRequest(
    metadata, client, clientAuth, params, callback.origin + callback.pathname, verifier,
    { ...options, additionalParameters: new URLSearchParams({ resource }) },
  );
  return oauth.processAuthorizationCodeResponse(metadata, client, response);
}

export async function identity(config) {
  const options = config.external ? {} : localOAuth;
  const metadata = await discover(config.issuer, options);
  const keys = new URL(metadata.jwks_uri);
  if (config.external && (keys.protocol !== 'https:' || keys.username || keys.password)) throw new Error('Use HTTPS for the identity JWKS.');
  const jwks = createRemoteJWKSet(keys);
  const sessions = new ExpiringEntries();
  const flows = new ExpiringEntries();
  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure: config.external, path: '/' };
  const sessionCookie = config.external ? '__Host-site_session' : 'site_session';
  const flowCookie = config.external ? '__Host-site_oauth' : 'site_oauth';

  async function verify(token, client) {
    const clientId = client === 'browser' ? config.browserId : config.agentId;
    const audience = client === 'browser' ? config.browserAudience : config.agentAudience;
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer: config.issuer, audience, typ: 'at+jwt', algorithms: ['RS256', 'ES256'],
        requiredClaims: ['sub', 'exp', 'iat', 'client_id', 'scope'],
      });
      const person = Object.hasOwn(config.principals, payload.sub) && config.principals[payload.sub];
      if (!person || payload.client_id !== clientId || payload.aud !== audience ||
          typeof payload.scope !== 'string' || (client === 'agent') !== (person.role === 'agent')) throw authError();
      const scopes = payload.scope.split(/ +/).filter((scope) => clientScopes[client].includes(scope));
      if (!scopes.length) throw authError();
      return { actor: { ...person, client, subject: payload.sub, scopes }, expires: payload.exp };
    } catch {
      throw authError();
    }
  }

  function session(req) { return sessions.take(cookie(req, sessionCookie)); }

  return {
    session,
    async start(req, res) {
      const verifier = oauth.generateRandomCodeVerifier();
      const state = oauth.generateRandomState();
      const id = flows.put({ verifier, state, next: safeReturn(req.query.next) }, 300);
      res.cookie(flowCookie, id, { ...cookieOptions, maxAge: 300_000 });
      res.redirect(302, authorizationURL(metadata, {
        clientId: config.browserId, redirect: config.callback, scope: 'openid website:manage',
        verifierChallenge: await oauth.calculatePKCECodeChallenge(verifier), state, resource: config.browserAudience,
      }).href);
    },
    async finish(req, res) {
      const flow = flows.take(cookie(req, flowCookie), true);
      res.clearCookie(flowCookie, cookieOptions);
      if (!flow) throw authError();
      try {
        const token = await exchangeCode(metadata, { client_id: config.browserId }, oauth.ClientSecretBasic(config.browserSecret),
          new URL(req.originalUrl, config.origin), flow.state, flow.verifier, config.browserAudience, options);
        const { actor, expires } = await verify(token.access_token, 'browser');
        const seconds = Math.min(maxSessionSeconds, expires - Math.floor(Date.now() / 1000));
        if (seconds <= 0) throw authError();
        sessions.delete(cookie(req, sessionCookie));
        const id = sessions.put({ actor, csrf: nonce() }, seconds);
        res.cookie(sessionCookie, id, { ...cookieOptions, maxAge: seconds * 1000 });
        res.redirect(303, flow.next);
      } catch {
        throw authError();
      }
    },
    logout(req, res) {
      sessions.delete(cookie(req, sessionCookie));
      res.clearCookie(sessionCookie, cookieOptions);
      res.redirect(303, '/');
    },
    async agent(req) {
      const bearer = /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(req.get('authorization') ?? '');
      if (!bearer) throw authError();
      return (await verify(bearer[1], 'agent')).actor;
    },
  };
}
