'use strict';

const form = document.getElementById('page-editor');
const blocks = document.getElementById('blocks');
const status = document.getElementById('editor-status');
const save = document.getElementById('save-draft');
const add = document.getElementById('add-block');

function setMoves() {
  const children = [...blocks.children];
  for (const [index, element] of children.entries()) {
    if (!index) continue;
    element.querySelector('[data-up]').disabled = index === 1;
    element.querySelector('[data-down]').disabled = index === children.length - 1;
  }
  add.disabled = children.length >= 20;
}

function value(element, field) {
  return element.querySelector('[data-field="' + field + '"]').value.trim();
}

function serialize(element) {
  const type = element.dataset.block;
  switch (type) {
    case 'heading': return { type, level: Number(value(element, 'level')), text: value(element, 'text') };
    case 'paragraph': return { type, text: value(element, 'text') };
    case 'image': return { type, assetId: value(element, 'assetId'), alt: value(element, 'alt'), caption: value(element, 'caption') };
    case 'contact': return { type, label: value(element, 'label'), detail: value(element, 'detail') };
    case 'metrics': return {
      type,
      items: [...element.querySelectorAll('[data-metric]')]
        .map((row) => ({ value: value(row, 'value'), label: value(row, 'label') }))
        .filter((item) => item.value || item.label),
    };
  }
}

add.addEventListener('click', () => {
  const type = document.getElementById('block-type').value;
  const template = document.getElementById('block-' + type);
  blocks.append(template.content.cloneNode(true));
  blocks.lastElementChild.querySelector('input, textarea, select').focus();
  setMoves();
});

blocks.addEventListener('click', (event) => {
  const button = event.target.closest('.block-controls button');
  if (!button) return;
  const block = button.closest('[data-block]');
  if (button.hasAttribute('data-remove')) {
    block.remove();
    add.focus();
  } else if (button.hasAttribute('data-up')) {
    blocks.insertBefore(block, block.previousElementSibling);
  } else {
    blocks.insertBefore(block.nextElementSibling, block);
  }
  setMoves();
  if (button.isConnected) (button.disabled ? block.querySelector('[data-remove]') : button).focus();
});

form.addEventListener('submit', (event) => {
  const doc = { schemaVersion: 1, title: value(form, 'title'), blocks: [...blocks.children].map(serialize) };
  if (doc.blocks.some((block) => block.type === 'metrics' && block.items.some((item) => !item.value || !item.label))) {
    event.preventDefault();
    status.textContent = 'Enter both a value and a label for each metric.';
    return;
  }
  form.elements.content.value = JSON.stringify(doc);
});

setMoves();
save.disabled = false;
