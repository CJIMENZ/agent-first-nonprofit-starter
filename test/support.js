import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configure } from '../src/config.js';
import { serve } from '../src/server.js';

export async function testSite(startPort) {
  const dir = await mkdtemp(join(tmpdir(), 'watershed-test-'));
  for (let port = startPort; port < startPort + 70; port += 3) {
    try {
      const site = await serve(configure({ PORT: port, DATABASE_PATH: join(dir, 'test.sqlite') }));
      return {
        ...site,
        async dispose() {
          await site.close();
          await rm(dir, { recursive: true, force: true });
        },
      };
    } catch (error) {
      if (error.code !== 'EADDRINUSE') {
        await rm(dir, { recursive: true, force: true });
        throw error;
      }
    }
  }
  await rm(dir, { recursive: true, force: true });
  throw new Error('No test ports available.');
}

export class DemoBrowser {
  jar = new Map();

  fetch = async (url, options = {}) => {
    const headers = new Headers(options.headers);
    headers.set('Cookie', [...this.jar].map(([key, value]) => key + '=' + value).join('; '));
    const response = await fetch(url, { ...options, headers, redirect: 'manual' });
    for (const cookie of response.headers.getSetCookie()) {
      const [key, value] = cookie.split(';', 1)[0].split('=');
      if (value) this.jar.set(key, value); else this.jar.delete(key);
    }
    return response;
  };

  async authorize(start, issuer, target, subject) {
    let url = new URL(start);
    for (let i = 0; i < 15; i++) {
      if (url.origin + url.pathname === target) return url;
      const response = await this.fetch(url);
      if (response.status >= 300 && response.status < 400) {
        url = new URL(response.headers.get('location'), url);
      } else {
        assert.equal(response.status, 200, 'authorization page: ' + url.pathname + ' ' + await response.clone().text());
        assert.equal(url.origin, issuer);
        assert.match(url.pathname, /^\/choose\//);
        const text = await response.text();
        const fields = text.includes('name="subject"') ? { subject } : {};
        const post = await this.fetch(url, {
          method: 'POST', headers: { Origin: issuer }, body: new URLSearchParams(fields),
        });
        assert.ok(post.status >= 300 && post.status < 400, 'interaction submit status ' + post.status + ': ' + await post.clone().text());
        url = new URL(post.headers.get('location'), url);
      }
    }
    throw new Error('Authorization did not reach the registered callback.');
  }

  async signIn(config, subject, next = '/manage') {
    const start = config.origin + '/auth/login?next=' + encodeURIComponent(next);
    const callback = await this.authorize(start, config.issuer, config.callback, subject);
    const completed = await this.fetch(callback);
    assert.equal(completed.status, 303, 'browser callback: ' + await completed.clone().text());
    assert.equal(completed.headers.get('location'), next);
  }
}
