# Agent-first nonprofit website starter

Sedgewater Commons is a fictional watershed nonprofit. This starter includes a public Home and Contact Us, a signed-in block editor, and a Streamable HTTP MCP for drafting. Site changes publish from SQLite without a build or deploy.

## Run locally

Use Node.js 24 or newer and npm.

```sh
npm ci
npm start
```

Open [the local website](http://127.0.0.1:4310) and select **Manage Website**. Choose Morgan for the owner workflow or Riley for the editor role. The separate local identity provider listens on port 4311. It issues real OAuth authorization codes and signed access tokens for fictional accounts. Its account chooser is a loopback fixture. There are no passwords to set up.

`PORT` sets the first of three adjacent ports. `DATABASE_PATH` defaults to `.data/site.sqlite`. To run another clean demo, use a new database path and port.

## Voice-to-website example

> Change the Home heading to “A healthier river starts here.” Use the woodland river photo and change the miles of river cared for to 18. Give me the preview link.

Run the equivalent scoped MCP calls through the local demo client. Leave `npm start` running in another terminal.

```sh
npm run demo:agent -- home-example
```

1. Open the CLI’s authorization URL. Choose the draft assistant and authorize the requested scopes. The client prints private preview and review links.
2. Open the preview link and sign in as Morgan. Check the changed heading, photo, and metric. A fresh anonymous browser still sees the original Home.
3. Follow **Review this revision**, then **Page workspace**. Edit the heading, image fields, or metric in the browser and select **Save draft**. This creates another revision.
4. Select **Review draft**. Confirm and approve the exact revision, then separately select **Publish approved revision**. Refresh the public Home.
5. In the workspace, check the rollback confirmation and select **Roll back publication**. Refresh Home again. The workspace shows the revision and audit records.

The CLI represents the commands an OAuth-capable voice client would issue. Speech input and hosted client onboarding are outside the fixture.

## MCP and access

The resource is `/mcp`. An unauthenticated request advertises OAuth protected resource metadata at `/.well-known/oauth-protected-resource/mcp`. The fixture pre-registers a native client with a loopback callback on port 4312. The local diagnostic command `npm run demo:agent -- get` reads the current Home draft through MCP.

| Scope | Tools |
| --- | --- |
| `pages:read` | `get_page_draft`, `page_revisions`, `list_demo_images` |
| `pages:draft` | `create_page_draft`, `update_page_draft` |
| `pages:archive` | `archive_page_draft`, `restore_page_draft` |

The first read returns the workspace version, draft ID and typed document. Update requires both version and ID. Archive and restore require the version. Archiving pauses the draft workspace and keeps the existing published revision live. Morgan can see all workspaces. Riley can edit Home, Contact Us, and pages Riley creates. The assistant can access Home and pages it creates. Authentication and authorization are checked server-side even when a caller already has a link.

## Architecture and provider setup

- **Identity** uses one issuer and two client registrations. The confidential browser client uses authorization code with PKCE and state, then issues an opaque, server-side browser session with CSRF protection. The MCP client uses its own bearer token, audience, client ID, and draft scopes. The application maps verified subjects to roles and page grants.
- **Revisions** store schema-versioned JSON, deterministic public and preview HTML, a content hash, render version, author, and parent. Express serves the published pointer. Zod validates typed blocks, and the renderer escapes all editable text. SQLite transactions bind publication to the exact reviewed ID, content hash, author and client, workspace version, existing public pointer, and approving owner. Publication consumes that approval. Rollback selects the previous public pointer and records a new audit event.
- **Media** uses immutable fixture JPEGs that are decoded and re-encoded, referenced through asset IDs. A public route resolves an asset only when a currently published revision references it. Preview media requires a browser session and a page grant to the exact revision. To use object storage, replace the local byte store behind those authorization checks with an immutable private bucket and short-lived, purpose-bound URLs or an authenticated proxy. Asset upload is staged.
- **Contact and administration** capture only reply email and message in a disabled local outbox. The outbox is the future delivery adapter boundary. Mailing list and Users are owner-only, read-only areas. In a future mail workflow, require a separate exact approval for each test send or send, including the immutable message, sender, recipient set, action and requesting actor. Consume approvals once and send through an idempotent provider adapter.
- **Deployment tradeoff** uses one loopback process with SQLite and in-memory sessions. Before hosted use, put the app behind HTTPS, configure durable session storage and backups, and implement operational rate limits, retention and monitored delivery before enabling any provider. The current app keeps contact delivery disabled in every mode.

For an external issuer, use `.env.example` as the configuration contract and run `node --env-file=.env src/server.js`. Register distinct OAuth clients, both using PKCE S256. The browser client uses `client_secret_basic` and the exact `/oauth/callback` URL. Configure resource indicators for the exact `SITE_ORIGIN/manage` and `SITE_ORIGIN/mcp` audiences. The issuer must publish discovery and JWKS over HTTPS and issue RS256 or ES256 `at+jwt` access tokens with `sub`, `client_id`, `scope`, `iat` and `exp`. The browser requests `openid website:manage`. Register the MCP client with its own redirect and only the draft scopes it needs. Grant subjects through `SITE_PRINCIPALS`. For example, map the issuer’s subject to `{"provider-subject":{"label":"Website owner","role":"owner","pages":[]}}` and add separate mappings for editors and assistants. The real local provider and browser flow are tested. External provider credentials and compatibility are unverified.

## Verify

```sh
npm test
npx playwright install chromium
npm run test:browser
```

Set `CHROMIUM_EXECUTABLE` to use a compatible installed Chromium instead. Set `SMOKE_EVIDENCE_DIR` to save screenshots outside the checkout. The tests create fresh temporary databases and cover the browser workflow at 1440 px and 390 px.

Code and copy were written independently for this starter. The photo credits and licensing are in [fixtures/PROVENANCE.md](fixtures/PROVENANCE.md).
