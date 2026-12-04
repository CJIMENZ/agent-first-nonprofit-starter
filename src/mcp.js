import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { document, revisionId, slug, version } from './blocks.js';
import { Problem } from './authority.js';

export function mcpRoutes(app, config, identity, store, json) {
  const metadataPath = '/.well-known/oauth-protected-resource/mcp';
  const resourceMetadata = config.origin + metadataPath;
  const resource = {
    resource: config.agentAudience,
    authorization_servers: [config.issuer],
    scopes_supported: ['pages:read', 'pages:draft', 'pages:archive'],
    bearer_methods_supported: ['header'],
  };
  app.get([metadataPath, '/.well-known/oauth-protected-resource'], (_req, res) => res.json(resource));

  async function authorize(req, res, next) {
    res.set('Cache-Control', 'no-store');
    try {
      req.agentActor = await identity.agent(req);
      next();
    } catch {
      res.set('WWW-Authenticate', 'Bearer resource_metadata="' + resourceMetadata + '"');
      res.status(401).json({ error: 'unauthorized' });
    }
  }

  app.post('/mcp', authorize, json, async (req, res) => {
    const actor = req.agentActor;
    const server = new McpServer({ name: 'sedgewater-website', version: '1.0.0' });
    const format = ({ page, revision }) => ({
      slug: page.slug,
      workspaceVersion: page.workspace_version,
      revisionId: revision.id,
      publishedRevisionId: page.published_id,
      archived: Boolean(page.archived_at),
      contentHash: revision.content_hash,
      previewUrl: config.origin + '/preview/' + revision.id,
      reviewUrl: config.origin + '/manage/review/' + revision.id,
      document: JSON.parse(revision.canonical),
    });
    function tool(name, description, inputSchema, hints, run) {
      server.registerTool(name, { description, inputSchema, annotations: { openWorldHint: false, ...hints } }, (input) => {
        try {
          const data = run(input);
          return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
        } catch (error) {
          const expected = error instanceof Problem || error instanceof z.ZodError;
          const status = error instanceof Problem ? error.status : expected ? 400 : 500;
          return { isError: true, content: [{ type: 'text', text: JSON.stringify({ status, message: expected ? error.message : 'The draft operation failed.' }) }] };
        }
      });
    }
    const read = { readOnlyHint: true };
    const change = { destructiveHint: false, idempotentHint: false };
    const pageInput = { slug };
    const snapshotInput = { slug, expectedVersion: version };
    tool('get_page_draft', 'Read the current typed draft and its private links for a page in your grant.', pageInput, read,
      (input) => format(store.draft(actor, input.slug)));
    tool('create_page_draft', 'Create a private page using typed blocks. Returns login-protected preview and review links.', { slug, document }, change,
      (input) => format(store.create(actor, input.slug, input.document)));
    tool('update_page_draft', 'Save an immutable revision using the current workspace version and draft revision ID. Returns private preview and review links.',
      { ...snapshotInput, expectedDraftId: revisionId, document }, change,
      (input) => format(store.update(actor, input.slug, input.expectedVersion, input.expectedDraftId, input.document)));
    tool('page_revisions', 'List revisions and audit events for a page in your grant.', pageInput, read,
      (input) => store.history(actor, input.slug));
    tool('archive_page_draft', 'Archive the editable workspace reversibly. Any existing public revision stays live.', snapshotInput, change,
      (input) => format(store.archive(actor, input.slug, input.expectedVersion, true)));
    tool('restore_page_draft', 'Restore an archived draft workspace from its current workspace version.', snapshotInput, change,
      (input) => format(store.archive(actor, input.slug, input.expectedVersion, false)));
    tool('list_demo_images', 'List the approved local photo IDs available to structured page drafts.', {}, read,
      () => {
        store.access(actor, 'home');
        return { images: store.assetChoices() };
      });

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => { void server.close().catch(() => {}); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  app.all('/mcp', authorize, (_req, res) => res.set('Allow', 'POST').sendStatus(405));
}
