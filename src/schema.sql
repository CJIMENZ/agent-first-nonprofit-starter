CREATE TABLE IF NOT EXISTS pages (
  slug TEXT PRIMARY KEY, created_by TEXT NOT NULL, workspace_version INTEGER NOT NULL DEFAULT 0,
  draft_id TEXT REFERENCES revisions(id), published_id TEXT REFERENCES revisions(id), archived_at TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS revisions (
  id TEXT PRIMARY KEY, page_slug TEXT NOT NULL REFERENCES pages(slug), parent_id TEXT REFERENCES revisions(id),
  schema_version INTEGER NOT NULL CHECK (schema_version = 1), render_version INTEGER NOT NULL CHECK (render_version = 1),
  canonical TEXT NOT NULL, html TEXT NOT NULL, preview_html TEXT NOT NULL, content_hash TEXT NOT NULL,
  author_subject TEXT NOT NULL, author_client TEXT NOT NULL, created_at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS revisions_page ON revisions(page_slug, created_at);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, media_type TEXT NOT NULL CHECK (media_type = 'image/jpeg'),
  bytes BLOB NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS revision_assets (
  revision_id TEXT NOT NULL REFERENCES revisions(id), asset_id TEXT NOT NULL REFERENCES assets(id),
  PRIMARY KEY (revision_id, asset_id)
) STRICT;
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, page_slug TEXT NOT NULL REFERENCES pages(slug), revision_id TEXT NOT NULL REFERENCES revisions(id),
  content_hash TEXT NOT NULL, author_subject TEXT NOT NULL, author_client TEXT NOT NULL,
  approving_subject TEXT NOT NULL, base_published_id TEXT REFERENCES revisions(id),
  workspace_version INTEGER NOT NULL, approved_at TEXT NOT NULL, used_at TEXT,
  UNIQUE (page_slug, revision_id, workspace_version, approving_subject)
) STRICT;
CREATE TABLE IF NOT EXISTS audit (
  id INTEGER PRIMARY KEY, page_slug TEXT NOT NULL REFERENCES pages(slug), action TEXT NOT NULL,
  actor_subject TEXT NOT NULL, actor_client TEXT NOT NULL, revision_id TEXT REFERENCES revisions(id),
  previous_published_id TEXT REFERENCES revisions(id), approval_id TEXT REFERENCES approvals(id), at TEXT NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS audit_page ON audit(page_slug, id);
CREATE TABLE IF NOT EXISTS outbox (
  id TEXT PRIMARY KEY, reply_email TEXT NOT NULL, message TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status = 'disabled'), created_at TEXT NOT NULL
) STRICT;
CREATE TRIGGER IF NOT EXISTS revisions_no_update BEFORE UPDATE ON revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER IF NOT EXISTS revisions_no_delete BEFORE DELETE ON revisions BEGIN SELECT RAISE(ABORT, 'immutable revision'); END;
CREATE TRIGGER IF NOT EXISTS assets_no_update BEFORE UPDATE ON assets BEGIN SELECT RAISE(ABORT, 'immutable asset'); END;
CREATE TRIGGER IF NOT EXISTS assets_no_delete BEFORE DELETE ON assets BEGIN SELECT RAISE(ABORT, 'immutable asset'); END;
CREATE TRIGGER IF NOT EXISTS revision_assets_no_update BEFORE UPDATE ON revision_assets BEGIN SELECT RAISE(ABORT, 'immutable revision asset'); END;
CREATE TRIGGER IF NOT EXISTS revision_assets_no_delete BEFORE DELETE ON revision_assets BEGIN SELECT RAISE(ABORT, 'immutable revision asset'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit BEGIN SELECT RAISE(ABORT, 'append-only audit'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit BEGIN SELECT RAISE(ABORT, 'append-only audit'); END;
