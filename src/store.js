import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { compile, slug as slugSchema } from './blocks.js';
import { allowed, canSee, conflict, missing, Problem, requireAction } from './authority.js';
import { contact, home, privatePage } from './fixtures.js';

const now = () => new Date().toISOString();
const seedActor = { subject: 'fixture', client: 'system' };

export class Store {
  constructor(path, assets) {
    this.db = new DatabaseSync(path, { timeout: 5000 });
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
    this.write(() => {
      for (const asset of assets) this.run('INSERT OR IGNORE INTO assets VALUES (?, ?, ?, ?)', asset.id, asset.label, asset.type, asset.data);
      for (const [slug, doc, live] of [['home', home, true], ['contact', contact, true], ['planning-notes', privatePage, false]]) {
        if (this.row('SELECT slug FROM pages WHERE slug = ?', slug)) continue;
        this.run('INSERT INTO pages (slug, created_by) VALUES (?, ?)', slug, seedActor.subject);
        const id = this.addRevision(slug, null, doc, seedActor);
        this.run('UPDATE pages SET draft_id = ?, published_id = ?, workspace_version = 1 WHERE slug = ?', id, live ? id : null, slug);
        if (live) this.audit(slug, 'seed-publish', seedActor, id);
      }
    });
  }

  row(sql, ...values) { return this.db.prepare(sql).get(...values); }
  rows(sql, ...values) { return this.db.prepare(sql).all(...values); }
  run(sql, ...values) { return this.db.prepare(sql).run(...values); }

  write(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  access(actor, slug, action = 'read') {
    requireAction(actor, action);
    const page = this.row('SELECT * FROM pages WHERE slug = ?', slug);
    if (!page || !canSee(actor, page)) throw missing();
    return page;
  }

  list(actor) {
    requireAction(actor, 'read');
    return this.rows('SELECT pages.*, revisions.canonical FROM pages JOIN revisions ON revisions.id = pages.draft_id ORDER BY pages.slug')
      .filter((row) => canSee(actor, row)).map(({ canonical, ...row }) => ({ ...row, title: JSON.parse(canonical).title }));
  }

  revision(actor, id) {
    requireAction(actor, 'read');
    const revision = this.row('SELECT * FROM revisions WHERE id = ?', id);
    if (!revision) throw missing();
    const page = this.access(actor, revision.page_slug);
    return { page, revision };
  }

  draft(actor, slug) {
    const page = this.access(actor, slug);
    const revision = this.row('SELECT * FROM revisions WHERE id = ?', page.draft_id);
    return { page, revision };
  }

  history(actor, slug) {
    this.access(actor, slug);
    return {
      revisions: this.rows('SELECT id, parent_id, content_hash, author_subject, author_client, created_at FROM revisions WHERE page_slug = ? ORDER BY rowid DESC', slug),
      audit: this.rows('SELECT action, actor_subject, actor_client, revision_id, previous_published_id, approval_id, at FROM audit WHERE page_slug = ? ORDER BY id DESC', slug),
    };
  }

  addRevision(slug, parent, doc, actor) {
    const id = randomUUID();
    const { canonical, html, previewHtml, hash, assetIds } = compile(doc, id);
    for (const assetId of assetIds) {
      if (!this.row('SELECT id FROM assets WHERE id = ?', assetId)) throw new Problem(400, 'Select an available image.');
    }
    this.run('INSERT INTO revisions VALUES (?, ?, ?, 1, 1, ?, ?, ?, ?, ?, ?, ?)',
      id, slug, parent, canonical, html, previewHtml, hash, actor.subject, actor.client, now());
    for (const assetId of assetIds) this.run('INSERT INTO revision_assets VALUES (?, ?)', id, assetId);
    return id;
  }

  audit(slug, action, actor, revision, previous = null, approval = null) {
    this.run('INSERT INTO audit (page_slug, action, actor_subject, actor_client, revision_id, previous_published_id, approval_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      slug, action, actor.subject, actor.client, revision, previous, approval, now());
  }

  snapshot(slug) {
    const page = this.row('SELECT * FROM pages WHERE slug = ?', slug);
    const revision = this.row('SELECT * FROM revisions WHERE id = ?', page.draft_id);
    return { page, revision };
  }

  create(actor, slug, doc) {
    requireAction(actor, 'draft');
    slugSchema.parse(slug);
    if (['home', 'contact', 'planning-notes'].includes(slug)) throw new Problem(409, 'Use a different page address.');
    return this.write(() => {
      const inserted = this.run('INSERT INTO pages (slug, created_by) VALUES (?, ?) ON CONFLICT DO NOTHING', slug, actor.subject);
      if (!inserted.changes) throw new Problem(409, 'Use a different page address.');
      const id = this.addRevision(slug, null, doc, actor);
      this.run('UPDATE pages SET draft_id = ?, workspace_version = 1 WHERE slug = ?', id, slug);
      this.audit(slug, 'create-draft', actor, id);
      return this.snapshot(slug);
    });
  }

  update(actor, slug, expected, expectedDraft, doc) {
    return this.write(() => {
      const page = this.access(actor, slug, 'draft');
      if (page.workspace_version !== expected || page.draft_id !== expectedDraft || page.archived_at) throw conflict();
      const id = this.addRevision(slug, page.draft_id, doc, actor);
      this.run('UPDATE pages SET draft_id = ?, workspace_version = workspace_version + 1 WHERE slug = ?', id, slug);
      this.audit(slug, 'save-draft', actor, id);
      return this.snapshot(slug);
    });
  }

  archive(actor, slug, expected, archived) {
    return this.write(() => {
      const page = this.access(actor, slug, 'archive');
      if (page.workspace_version !== expected || Boolean(page.archived_at) === archived) throw conflict();
      this.run('UPDATE pages SET archived_at = ?, workspace_version = workspace_version + 1 WHERE slug = ?', archived ? now() : null, slug);
      this.audit(slug, archived ? 'archive-draft' : 'restore-draft', actor, page.draft_id, page.published_id);
      return this.snapshot(slug);
    });
  }

  approve(actor, slug, id, expected, hash) {
    return this.write(() => {
      const page = this.access(actor, slug, 'approve');
      if (page.workspace_version !== expected || page.draft_id !== id || page.published_id === id || page.archived_at) throw conflict();
      const revision = this.row('SELECT * FROM revisions WHERE id = ?', id);
      if (revision.content_hash !== hash) throw conflict();
      const existing = this.approval(actor, page);
      if (existing) return existing.id;
      const approval = randomUUID();
      this.run('INSERT INTO approvals VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
        approval, slug, id, hash, revision.author_subject, revision.author_client, actor.subject, page.published_id, expected, now());
      this.audit(slug, 'approve-revision', actor, id, page.published_id, approval);
      return approval;
    });
  }

  approval(actor, page) {
    if (!allowed(actor, 'publish')) return;
    return this.row('SELECT * FROM approvals WHERE page_slug = ? AND revision_id = ? AND workspace_version = ? AND approving_subject = ? AND used_at IS NULL',
      page.slug, page.draft_id, page.workspace_version, actor.subject);
  }

  publish(actor, slug, id, expected, approvalId) {
    return this.write(() => {
      const page = this.access(actor, slug, 'publish');
      if (page.workspace_version !== expected || page.draft_id !== id || page.published_id === id || page.archived_at) throw conflict();
      const approval = this.approval(actor, page);
      const revision = this.row('SELECT * FROM revisions WHERE id = ?', id);
      if (!approval || approval.id !== approvalId || approval.base_published_id !== page.published_id ||
          approval.content_hash !== revision.content_hash || approval.author_subject !== revision.author_subject ||
          approval.author_client !== revision.author_client) throw conflict();
      this.run('UPDATE approvals SET used_at = ? WHERE id = ?', now(), approval.id);
      this.setPublished(slug, id);
      this.audit(slug, 'publish', actor, id, page.published_id, approval.id);
    });
  }

  previousPublication(page) {
    if (!page.published_id) return;
    return this.row("SELECT revision_id FROM audit WHERE page_slug = ? AND action IN ('seed-publish', 'publish', 'rollback') AND revision_id <> ? ORDER BY id DESC LIMIT 1",
      page.slug, page.published_id)?.revision_id;
  }

  rollback(actor, slug, target, expected, current) {
    return this.write(() => {
      const page = this.access(actor, slug, 'rollback');
      if (page.workspace_version !== expected || page.published_id !== current || this.previousPublication(page) !== target) throw conflict();
      this.setPublished(slug, target);
      this.audit(slug, 'rollback', actor, target, current);
    });
  }

  setPublished(slug, id) {
    this.run('UPDATE pages SET published_id = ?, workspace_version = workspace_version + 1 WHERE slug = ?', id, slug);
  }

  publicRevision(slug) {
    return this.row('SELECT r.html, r.canonical FROM pages p JOIN revisions r ON p.published_id = r.id WHERE p.slug = ?', slug);
  }

  assetChoices() { return this.rows('SELECT id, label FROM assets ORDER BY id'); }

  publicAsset(id) {
    return this.row('SELECT a.media_type, a.bytes FROM assets a WHERE id = ? AND EXISTS (SELECT 1 FROM pages p JOIN revision_assets x ON x.revision_id = p.published_id WHERE x.asset_id = a.id)', id);
  }

  previewAsset(actor, revision, asset) {
    this.revision(actor, revision);
    return this.row('SELECT a.media_type, a.bytes FROM assets a JOIN revision_assets x ON x.asset_id = a.id WHERE x.revision_id = ? AND a.id = ?', revision, asset);
  }

  queueContact({ email, message }) {
    this.run("INSERT INTO outbox VALUES (?, ?, ?, 'disabled', ?)", randomUUID(), email, message, now());
  }
}
