import { createHash } from 'node:crypto';
import { z } from 'zod';

const field = (max) => z.string().trim().min(1).max(max);
export const slug = z.string().min(1).max(48).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const revisionId = z.uuid();
export const version = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const assetId = slug;
export const block = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('heading'), level: z.union([z.literal(1), z.literal(2), z.literal(3)]), text: field(160) }),
  z.strictObject({ type: z.literal('paragraph'), text: field(3000) }),
  z.strictObject({ type: z.literal('metrics'), items: z.array(z.strictObject({ value: field(32), label: field(100) })).min(1).max(4) }),
  z.strictObject({ type: z.literal('image'), assetId, alt: field(200), caption: z.string().trim().max(220) }),
  z.strictObject({ type: z.literal('contact'), label: field(100), detail: field(220) }),
]);
export const document = z.strictObject({
  schemaVersion: z.literal(1),
  title: field(100),
  blocks: z.array(block).min(1).max(20).refine(
    (blocks) => blocks[0].type === 'heading' && blocks[0].level === 1 &&
      !blocks.slice(1).some((item) => item.type === 'heading' && item.level === 1),
    'Begin with one level 1 heading and use levels 2 or 3 for subsequent headings.',
  ),
});
export const contactSubmission = z.strictObject({
  email: z.email().max(254),
  message: field(1500),
});

export const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[character]);

function renderBlock(item, mediaPath) {
  const h = escapeHtml;
  switch (item.type) {
    case 'heading': return '<h' + item.level + '>' + h(item.text) + '</h' + item.level + '>';
    case 'paragraph': return '<p class="copy">' + h(item.text) + '</p>';
    case 'metrics': return '<dl class="metrics">' + item.items.map(({ value, label }) =>
      '<div><dt>' + h(label) + '</dt><dd>' + h(value) + '</dd></div>').join('') + '</dl>';
    case 'image': return '<figure><img src="' + mediaPath(item.assetId) + '" alt="' + h(item.alt) + '">' +
      (item.caption ? '<figcaption>' + h(item.caption) + '</figcaption>' : '') + '</figure>';
    case 'contact': return '<dl class="contact-detail"><div><dt>' + h(item.label) + '</dt><dd>' + h(item.detail) + '</dd></div></dl>';
  }
}

export function compile(input, revision) {
  const doc = document.parse(input);
  const canonical = JSON.stringify(doc);
  const html = doc.blocks.map((item) => renderBlock(item, (id) => '/media/' + id)).join('');
  const previewHtml = doc.blocks.map((item) => renderBlock(item, (id) => '/preview-media/' + revisionId.parse(revision) + '/' + id)).join('');
  const hash = createHash('sha256').update(JSON.stringify([1, canonical, html])).digest('hex');
  const assetIds = [...new Set(doc.blocks.filter((item) => item.type === 'image').map((item) => item.assetId))];
  return { canonical, html, previewHtml, hash, assetIds };
}
