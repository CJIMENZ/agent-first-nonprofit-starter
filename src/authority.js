export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const missing = () => new Problem(404, 'Page or revision unavailable.');
export const conflict = () => new Problem(409, 'The workspace changed. Reload its latest revision and try again.');
export const forbidden = () => new Problem(403, 'This account lacks permission for that action.');

export const demoPrincipals = {
  'demo-owner': { label: 'Morgan, website owner', role: 'owner', pages: [] },
  'demo-editor': { label: 'Riley, website editor', role: 'editor', pages: ['home', 'contact'] },
  'demo-agent': { label: 'Watershed draft assistant', role: 'agent', pages: ['home'] },
};

export const clientScopes = {
  browser: ['website:manage'],
  agent: ['pages:read', 'pages:draft', 'pages:archive'],
};

const agentScope = { read: 'pages:read', draft: 'pages:draft', archive: 'pages:archive' };
const browserEdit = new Set(['read', 'draft', 'archive']);
const ownerActions = new Set([...browserEdit, 'approve', 'publish', 'rollback', 'mailing-list', 'users']);

export function allowed(actor, action) {
  if (!actor) return false;
  if (actor.client === 'agent') {
    return actor.role === 'agent' && actor.scopes.includes(agentScope[action]);
  }
  return actor.client === 'browser' && actor.scopes.includes('website:manage') &&
    ((actor.role === 'owner' && ownerActions.has(action)) || (actor.role === 'editor' && browserEdit.has(action)));
}

export function requireAction(actor, action) {
  if (!allowed(actor, action)) throw forbidden();
}

export function canSee(actor, row) {
  return actor.role === 'owner' || actor.pages.includes(row.slug) || row.created_by === actor.subject;
}
