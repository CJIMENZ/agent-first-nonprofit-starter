import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { contactSubmission, document, revisionId, slug, version } from './blocks.js';
import { allowed, forbidden, missing, Problem } from './authority.js';
import { mcpRoutes } from './mcp.js';
import * as view from './views.js';

function confirm(body) {
  if (body.confirm !== 'yes') throw new Problem(400, 'Confirm this exact action before continuing.');
}

const validVersion = (value) => z.coerce.number().pipe(version).parse(value);
const readId = (value) => revisionId.parse(value);

export function application(config, identity, store) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');
  app.use(helmet({
    strictTransportSecurity: config.external,
    referrerPolicy: { policy: 'strict-origin' },
    contentSecurityPolicy: { directives: {
      imgSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], formAction: ["'self'"],
      upgradeInsecureRequests: config.external ? [] : null,
    } },
  }));
  app.use((req, res, next) => {
    const host = new URL(config.origin).host;
    if (req.get('host') !== host) return res.sendStatus(421);
    if (req.path === '/mcp' && req.get('origin') && req.get('origin') !== config.origin) return res.sendStatus(403);
    next();
  });
  app.use(['/manage', '/auth', '/oauth', '/preview', '/preview-media'], (_req, res, next) => {
    res.set({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' });
    next();
  });
  const readForm = express.urlencoded({ extended: false, limit: '100kb', parameterLimit: 12 });
  const json = express.json({ limit: '100kb' });
  const html = (res, page) => res.type('html').send(page);
  const redirect = (res, target) => res.redirect(303, target);
  const workspace = (res, page) => redirect(res, '/manage/pages/' + page);
  const reloadReview = (res, id) => redirect(res, '/manage/review/' + id);

  for (const [route, name, type] of [['/style.css', 'style.css', 'css'], ['/editor.js', 'editor.js', 'js']]) {
    app.get(route, (_req, res) => res.type(type).sendFile(fileURLToPath(new URL('../public/' + name, import.meta.url))));
  }

  function live(req, res, page) {
    const row = store.publicRevision(page);
    if (!row) throw missing();
    res.set('Cache-Control', 'no-store');
    html(res, view.publicPage(page, row, req.query.saved === '1'));
  }
  app.get('/', (req, res) => live(req, res, 'home'));
  app.get('/contact', (req, res) => live(req, res, 'contact'));
  app.get('/p/:slug', (req, res) => {
    const address = slug.safeParse(req.params.slug);
    if (!address.success || ['home', 'contact'].includes(address.data)) throw missing();
    live(req, res, address.data);
  });

  const localContactLimit = rateLimit({ windowMs: 60_000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false });
  app.post('/contact', localContactLimit, readForm, (req, res) => {
    if (req.get('origin') !== config.origin) throw forbidden();
    if (!store.publicRevision('contact')) throw missing();
    store.queueContact(contactSubmission.parse(req.body));
    redirect(res, '/contact?saved=1');
  });

  function media(res, asset) {
    if (!asset) throw missing();
    res.set('Cache-Control', 'no-store').type(asset.media_type).send(Buffer.from(asset.bytes));
  }
  app.get('/media/:asset', (req, res) => media(res, store.publicAsset(req.params.asset)));

  app.get('/auth/login', identity.start);
  app.get('/oauth/callback', identity.finish);

  function browser(req, res, next) {
    const session = identity.session(req);
    if (!session) {
      if (req.method !== 'GET' && req.method !== 'HEAD') throw forbidden();
      return res.redirect(302, '/auth/login?next=' + encodeURIComponent(req.path));
    }
    req.session = session;
    next();
  }

  function guard(req, _res, next) {
    if (req.get('origin') !== config.origin || req.body?.csrf !== req.session.csrf) throw forbidden();
    next();
  }

  app.get('/preview/:id', browser, (req, res) => {
    const { revision } = store.revision(req.session.actor, req.params.id);
    html(res, view.previewPage(revision, req.session));
  });
  app.get('/preview-media/:id/:asset', (req, res) => {
    const session = identity.session(req);
    if (!session) throw missing();
    media(res, store.previewAsset(session.actor, req.params.id, req.params.asset));
  });
  app.get('/manage', browser, (req, res) => html(res, view.manageIndex(store.list(req.session.actor), req.session)));
  app.get('/manage/new', browser, (req, res) => {
    if (!allowed(req.session.actor, 'draft')) throw forbidden();
    html(res, view.newPage(req.session));
  });
  app.get('/manage/pages/:slug', browser, (req, res) => {
    const { session } = req;
    const { page, revision } = store.draft(session.actor, req.params.slug);
    html(res, view.managePage({
      page, revision, session, history: store.history(session.actor, page.slug),
      assets: store.assetChoices(), canRollback: allowed(session.actor, 'rollback'), rollback: store.previousPublication(page),
    }));
  });
  app.get('/manage/review/:id', browser, (req, res) => {
    const { session } = req;
    const { page, revision } = store.revision(session.actor, req.params.id);
    html(res, view.reviewPage({
      page, revision, session, canApprove: allowed(session.actor, 'approve'), approval: store.approval(session.actor, page),
    }));
  });
  for (const area of ['mailing-list', 'users']) {
    app.get('/manage/' + area, browser, (req, res) => {
      if (!allowed(req.session.actor, area)) throw forbidden();
      html(res, view.staged(area, req.session));
    });
  }
  app.post('/manage/logout', browser, readForm, guard, identity.logout);
  app.post('/manage/new', browser, readForm, guard, (req, res) => {
    const title = z.string().trim().min(1).max(100).parse(req.body.title);
    const address = slug.parse(req.body.slug);
    store.create(req.session.actor, address, { schemaVersion: 1, title, blocks: [{ type: 'heading', level: 1, text: title }] });
    workspace(res, address);
  });
  app.post('/manage/pages/:slug/save', browser, readForm, guard, (req, res) => {
    let doc;
    try { doc = JSON.parse(req.body.content); } catch { throw new Problem(400, 'Invalid draft data.'); }
    store.update(req.session.actor, req.params.slug, validVersion(req.body.version), readId(req.body.draft), document.parse(doc));
    workspace(res, req.params.slug);
  });
  for (const action of ['archive', 'restore']) {
    app.post('/manage/pages/:slug/' + action, browser, readForm, guard, (req, res) => {
      store.archive(req.session.actor, req.params.slug, validVersion(req.body.version), action === 'archive');
      workspace(res, req.params.slug);
    });
  }
  app.post('/manage/pages/:slug/approve', browser, readForm, guard, (req, res) => {
    confirm(req.body);
    const id = readId(req.body.revision);
    store.approve(req.session.actor, req.params.slug, id, validVersion(req.body.version), z.string().regex(/^[a-f0-9]{64}$/).parse(req.body.hash));
    reloadReview(res, id);
  });
  app.post('/manage/pages/:slug/publish', browser, readForm, guard, (req, res) => {
    store.publish(req.session.actor, req.params.slug, readId(req.body.revision), validVersion(req.body.version), readId(req.body.approval));
    workspace(res, req.params.slug);
  });
  app.post('/manage/pages/:slug/rollback', browser, readForm, guard, (req, res) => {
    confirm(req.body);
    store.rollback(req.session.actor, req.params.slug, readId(req.body.target), validVersion(req.body.version), readId(req.body.current));
    workspace(res, req.params.slug);
  });

  mcpRoutes(app, config, identity, store, json);

  app.use(() => { throw missing(); });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error instanceof Problem ? error.status : error instanceof z.ZodError ? 400 : [400, 413].includes(error.status) ? error.status : 500;
    const message = error instanceof Problem ? error.message :
      error instanceof z.ZodError ? error.issues.map((item) => item.path.join('.') + ' ' + item.message).join(' ').slice(0, 350) :
      status === 400 ? 'The request body is invalid.' :
      status === 413 ? 'The request is too large.' : 'The site could not complete that request.';
    if (status >= 500) console.error('Site request failed:', error.name, error.code ?? '');
    res.set('Cache-Control', 'no-store').status(status);
    if (req.path === '/mcp') return res.json({ error: message });
    html(res, view.errorPage(status, message, req.session));
  });
  return app;
}
