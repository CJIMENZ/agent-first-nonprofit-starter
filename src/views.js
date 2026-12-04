import { escapeHtml as h } from './blocks.js';

const brand = '<a class="brand" href="/"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span><span>Sedgewater<br>Commons</span></a>';
const link = (href, label, extra = '') => '<a href="' + h(href) + '"' + extra + '>' + h(label) + '</a>';
const hidden = (name, value) => '<input type="hidden" name="' + h(name) + '" value="' + h(value) + '">';
const current = (condition) => condition ? ' aria-current="page"' : '';
const button = (label, kind = 'button') => '<button class="' + kind + '" type="submit">' + h(label) + '</button>';
const area = (field, label, value, max, rows = 3, required = true) =>
  '<label>' + h(label) + '<textarea data-field="' + field + '" maxlength="' + max + '" rows="' + rows + '"' + (required ? ' required' : '') + '>' + h(value) + '</textarea></label>';
const field = (name, label, value, max, required = true) =>
  '<label>' + h(label) + '<input data-field="' + name + '" value="' + h(value) + '" maxlength="' + max + '"' + (required ? ' required' : '') + '></label>';
const pageURL = (slug) => '/manage/pages/' + slug;
const previewURL = (id) => '/preview/' + id;
const reviewURL = (id) => '/manage/review/' + id;
const friendly = (value) => new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';

function shell(title, body, { active, session, admin, script } = {}) {
  const adminNav = session && admin ? '<div class="manage-nav"><div class="wrap manage-inner"><nav aria-label="Administration">' +
    link('/manage', 'Pages', current(active === 'pages')) + link('/manage/mailing-list', 'Mailing list', current(active === 'mailing-list')) +
    link('/manage/users', 'Users', current(active === 'users')) + '</nav><form action="/manage/logout" method="post">' +
    hidden('csrf', session.csrf) + '<span>' + h(session.actor.label) + '</span>' + button('Sign out', 'flat') + '</form></div></div>' : '';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + h(title) + ' | Sedgewater Commons</title><link rel="stylesheet" href="/style.css">' +
    (script ? '<script src="/editor.js" defer></script>' : '') + '</head><body><a class="skip" href="#main">Skip to content</a>' +
    '<header class="site-header"><div class="wrap site-inner">' + brand + '<nav aria-label="Main">' +
    link('/', 'Home', current(active === 'home')) + link('/contact', 'Contact Us', current(active === 'contact')) +
    link('/manage', 'Manage Website', ' class="manage-link"' + current(Boolean(admin))) + '</nav></div></header>' + adminNav +
    '<main id="main">' + body + '</main><footer class="site-footer"><div class="wrap site-inner">' + brand +
    '<p>A fictional watershed nonprofit.</p>' + link('/contact', 'Get in touch') + '</div></footer></body></html>';
}

const contactForm = (sent) => '<section class="contact-form panel"><h2>Send an inquiry</h2>' +
  '<p class="notice" id="contact-mode">Local demo only. Use fictional details. Submitted inquiries stay in the local outbox.</p>' +
  (sent ? '<p class="success" role="status">Saved to the local outbox.</p>' : '') +
  '<form action="/contact" method="post" aria-describedby="contact-mode"><label>Reply email<input type="email" name="email" maxlength="254" autocomplete="email" required></label>' +
  '<label>Message<textarea name="message" rows="6" maxlength="1500" required></textarea></label>' + button('Save demo inquiry') + '</form></section>';

export function publicPage(slug, row, sent = false) {
  const title = JSON.parse(row.canonical).title;
  if (slug === 'contact') {
    return shell(title, '<div class="wrap contact-grid"><article>' + row.html + '</article>' + contactForm(sent) + '</div>', { active: slug });
  }
  const cta = slug === 'home' ? '<section class="home-cta"><div><h2>Care for your local river</h2><p>Ask about volunteering or partnering on a watershed project.</p></div>' +
    link('/contact', 'Get in touch', ' class="button"') + '</section>' : '';
  return shell(title, '<article class="wrap story">' + row.html + cta + '</article>', { active: slug });
}

export function errorPage(status, message, session) {
  return shell(status === 404 ? 'Page unavailable' : 'Request unavailable',
    '<section class="wrap narrow"><h1>' + (status === 404 ? 'Page unavailable' : 'Request unavailable') +
    '</h1><p>' + h(message) + '</p>' + link(session ? '/manage' : '/', session ? 'Return to Manage Website' : 'Return home', ' class="button"') + '</section>');
}

export function manageIndex(pages, session) {
  const lines = pages.map((page) => '<li>' + link(pageURL(page.slug), page.title) + '<span>' +
    (page.archived_at ? 'Draft archived' : page.draft_id === page.published_id ? 'Published' : page.published_id ? 'Draft changes' : 'Draft only') + '</span></li>').join('');
  return shell('Manage Website', '<section class="wrap work"><header class="work-title"><div><h1>Manage Website</h1><p>Open a page to edit blocks, review drafts, or see its revision history.</p></div>' +
    link('/manage/new', 'New page', ' class="button"') + '</header><ul class="panel page-list">' + lines + '</ul></section>',
    { admin: true, active: 'pages', session });
}

export function newPage(session) {
  return shell('New page', '<section class="wrap narrow work"><h1>New page</h1><form class="panel stack" action="/manage/new" method="post">' +
    hidden('csrf', session.csrf) + '<label>Page name<input name="title" required maxlength="100"></label><label>Page address<input name="slug" placeholder="river-projects" pattern="[a-z0-9]+(-[a-z0-9]+)*" maxlength="48" required></label>' +
    button('Create draft') + '</form></section>', { admin: true, active: 'pages', session });
}

function blockFields(item, assets, index) {
  switch (item.type) {
    case 'heading': {
      const level = index === 0 ? '<input data-field="level" type="hidden" value="1">' : '<label>Heading level<select data-field="level" aria-label="Heading level">' +
        [2, 3].map((level) => '<option value="' + level + '"' + (item.level === level ? ' selected' : '') + '>Level ' + level + '</option>').join('') + '</select></label>';
      return field('text', 'Heading text', item.text, 160) + level;
    }
    case 'paragraph': return area('text', 'Paragraph text', item.text, 3000, 4);
    case 'metrics': return '<div class="metric-fields">' + Array.from({ length: 4 }, (_, i) => {
      const row = item.items[i] ?? { value: '', label: '' };
      return '<div class="metric-pair" data-metric>' + field('value', 'Metric ' + (i + 1) + ' value', row.value, 32, i === 0) +
        field('label', 'Metric ' + (i + 1) + ' label', row.label, 100, i === 0) + '</div>';
    }).join('') + '</div>';
    case 'image': return '<label>Photo<select data-field="assetId" aria-label="Photo" required>' + assets.map((asset) =>
      '<option value="' + h(asset.id) + '"' + (asset.id === item.assetId ? ' selected' : '') + '>' + h(asset.label) + '</option>').join('') +
      '</select></label>' + field('alt', 'Alternative text', item.alt, 200) + field('caption', 'Caption', item.caption, 220, false);
    case 'contact': return field('label', 'Contact label', item.label, 100) + field('detail', 'Contact detail', item.detail, 220);
  }
}

const names = { heading: 'Heading', paragraph: 'Paragraph', metrics: 'Metric cards', image: 'Image', contact: 'Contact detail' };
function blockCard(item, assets, index) {
  return '<fieldset data-block="' + item.type + '" class="block"><legend>' + names[item.type] + '</legend>' + blockFields(item, assets, index) +
    (index === 0 ? '' : '<div class="block-controls"><button type="button" data-up aria-label="Move ' + names[item.type] + ' up">Move up</button>' +
    '<button type="button" data-down aria-label="Move ' + names[item.type] + ' down">Move down</button><button type="button" data-remove>Remove</button></div>') + '</fieldset>';
}

function editor(revision, page, doc, assets, session) {
  const templates = [
    { type: 'heading', level: 2, text: '' }, { type: 'paragraph', text: '' }, { type: 'metrics', items: [] },
    { type: 'image', assetId: '', alt: '', caption: '' }, { type: 'contact', label: '', detail: '' },
  ].map((item) => '<template id="block-' + item.type + '">' + blockCard(item, assets, -1) + '</template>').join('');
  return '<form id="page-editor" class="panel stack" action="' + pageURL(page.slug) + '/save" method="post">' +
    hidden('csrf', session.csrf) + hidden('version', page.workspace_version) + hidden('draft', revision.id) + hidden('content', '') +
    '<h2>Content blocks</h2>' + field('title', 'Page name', doc.title, 100) +
    '<div id="blocks">' + doc.blocks.map((item, index) => blockCard(item, assets, index)).join('') + '</div>' +
    '<div class="toolbar"><label>Add a block<select id="block-type" aria-label="Add a block">' + Object.entries(names).map(([key, label]) =>
      '<option value="' + key + '">' + label + '</option>').join('') + '</select></label><button id="add-block" class="flat" type="button">Add block</button></div>' +
    '<div class="toolbar"><button class="button" id="save-draft" disabled>Save draft</button><span id="editor-status" role="status"></span></div>' +
    '<noscript>Enable JavaScript to use the block editor.</noscript>' + templates + '</form>';
}

export function managePage({ page, revision, history, assets, session, canRollback, rollback }) {
  const doc = JSON.parse(revision.canonical);
  const base = pageURL(page.slug);
  const live = page.slug === 'home' ? '/' : page.slug === 'contact' ? '/contact' : '/p/' + page.slug;
  const actions = '<div class="toolbar">' + link(previewURL(revision.id), 'Preview draft', ' class="flat"') +
    link(reviewURL(revision.id), 'Review draft', ' class="flat"') + (page.published_id ? link(live, 'View published page', ' class="flat"') : '') + '</div>';
  const visibility = '<form method="post" action="' + base + (page.archived_at ? '/restore' : '/archive') + '">' +
    hidden('csrf', session.csrf) + hidden('version', page.workspace_version) + button(page.archived_at ? 'Restore draft workspace' : 'Archive draft workspace', 'flat') + '</form>';
  const revert = canRollback && rollback ? '<form class="stack" method="post" action="' + base + '/rollback">' +
    hidden('csrf', session.csrf) + hidden('version', page.workspace_version) + hidden('current', page.published_id) + hidden('target', rollback) +
    '<label class="check"><input type="checkbox" name="confirm" value="yes" required> Restore the previous public revision</label>' +
    button('Roll back publication', 'flat') + '</form>' : '';
  const revisions = history.revisions.map((entry) => '<li>' +
    link(previewURL(entry.id), entry.id.slice(0, 8)) + ' <span>' + h(entry.author_subject) + ' · ' + h(entry.author_client) +
    (entry.id === page.draft_id ? ' · Draft' : '') + (entry.id === page.published_id ? ' · Published' : '') + '</span><time>' + friendly(entry.created_at) + '</time></li>').join('');
  const audit = history.audit.map((entry) => '<li><strong>' + h(entry.action) + '</strong><span>' + h(entry.actor_subject) + ' · ' + h(entry.actor_client) +
    (entry.revision_id ? ' · ' + h(entry.revision_id.slice(0, 8)) : '') + '</span><time>' + friendly(entry.at) + '</time></li>').join('');
  return shell(doc.title + ' settings', '<section class="wrap work">' + link('/manage', '← All pages') +
    '<header class="work-title"><div><h1>' + h(doc.title) + '</h1><p>' + (page.archived_at ? 'Draft workspace archived.' : page.published_id ? 'A published revision is live.' : 'This page is private.') +
    '</p></div>' + actions + '</header><div class="manage-grid">' +
    (page.archived_at ? '<div class="panel"><h2>Archived draft</h2><p>Restore the workspace to continue editing.</p></div>' : editor(revision, page, doc, assets, session)) +
    '<aside class="stack"><section class="panel stack"><h2>Workspace</h2><p>Archiving pauses editing. Any current public revision stays live.</p>' +
    visibility + revert + '</section><section class="panel"><h2>Revisions</h2><ul class="history">' + revisions + '</ul></section>' +
    '<section class="panel"><h2>Audit trail</h2><ul class="history">' + audit + '</ul></section></aside></div></section>',
    { admin: true, active: 'pages', session, script: !page.archived_at });
}

export function previewPage(revision, session) {
  const doc = JSON.parse(revision.canonical);
  return shell('Preview of ' + doc.title, '<div class="preview-banner"><div class="wrap toolbar"><strong>Private preview</strong><span>Revision ' +
    h(revision.id.slice(0, 8)) + '</span>' + link(reviewURL(revision.id), 'Review this revision') + '</div></div><article class="wrap story">' +
    revision.preview_html + '</article>', { session });
}

export function reviewPage({ page, revision, session, canApprove, approval }) {
  const doc = JSON.parse(revision.canonical);
  const base = pageURL(page.slug);
  const data = hidden('csrf', session.csrf) + hidden('version', page.workspace_version) + hidden('revision', revision.id);
  const showActions = canApprove && revision.id === page.draft_id && revision.id !== page.published_id && !page.archived_at;
  const approve = '<form action="' + base + '/approve" method="post" class="stack">' + data + hidden('hash', revision.content_hash) +
    '<label class="check"><input type="checkbox" name="confirm" value="yes" required> I reviewed and approve this exact revision.</label>' + button('Approve revision') + '</form>';
  const publish = approval ? '<form action="' + base + '/publish" method="post" class="stack">' + data + hidden('approval', approval.id) +
    '<p class="success" role="status">This exact revision is approved by ' + h(approval.approving_subject) + '.</p>' + button('Publish approved revision') + '</form>' : '';
  return shell('Review ' + doc.title, '<section class="wrap work">' + link(base, '← Page workspace') + '<header class="work-title"><div><h1>Review ' +
    h(doc.title) + '</h1><p>Authored by ' + h(revision.author_subject) + ' via ' + h(revision.author_client) + '.</p></div>' +
    link(previewURL(revision.id), 'Open private preview', ' class="flat"') + '</header><div class="manage-grid"><article class="panel review-copy">' +
    revision.preview_html + '</article><aside class="panel stack"><h2>Revision details</h2><dl><dt>Revision ID</dt><dd><code>' + h(revision.id) +
    '</code></dd><dt>Content SHA-256</dt><dd><code>' + h(revision.content_hash) + '</code></dd></dl>' +
    (showActions ? publish || approve : '<p>The owner can approve the active, unpublished draft.</p>') + '</aside></div></section>',
    { admin: true, active: 'pages', session });
}

export function staged(area, session) {
  const text = area === 'users' ? '<h1>Users</h1><p>Manage identity assignments in the authorization provider and the app’s role mapping. This starter keeps user administration read-only.</p>' +
    '<ul><li>Owners can approve, publish, and roll back site revisions.</li><li>Editors can work on assigned pages.</li><li>Draft assistants use their own OAuth client and page grants.</li></ul>' :
    '<h1>Mailing list</h1><p>Subscriber management and delivery are staged. This starter captures contact inquiries in a disabled local outbox.</p>' +
    '<p>Test sends and campaign sends will require an owner to approve the exact content, sender, and recipients before delivery.</p>';
  return shell(area === 'users' ? 'Users' : 'Mailing list', '<section class="wrap narrow work">' + text + '</section>',
    { admin: true, active: area, session });
}
