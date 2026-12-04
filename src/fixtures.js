import { readFile } from 'node:fs/promises';
import sharp from 'sharp';

const imageFiles = [
  ['river-summer', 'River through riparian woodland', 'river-summer.jpg'],
  ['river-woodland', 'Woodland river at Moosehorn', 'river-woodland.jpg'],
];

export async function loadDemoAssets() {
  return Promise.all(imageFiles.map(async ([id, label, file]) => {
    const source = await readFile(new URL('../fixtures/' + file, import.meta.url));
    if (source.length > 2_000_000) throw new Error('Oversized demo image.');
    const image = sharp(source, { failOn: 'warning', limitInputPixels: 2_000_000 });
    const meta = await image.metadata();
    if (meta.format !== 'jpeg' || !meta.width || !meta.height) throw new Error('Expected JPEG fixture bytes.');
    const data = await image.jpeg({ quality: 85 }).toBuffer();
    return { id, label, data, type: 'image/jpeg' };
  }));
}

export const home = {
  schemaVersion: 1, title: 'Home',
  blocks: [
    { type: 'heading', level: 1, text: 'Good things grow downstream.' },
    { type: 'paragraph', text: 'Sedgewater Commons brings neighbors together to care for local rivers, restore native habitat, and keep the water we share healthy.' },
    { type: 'image', assetId: 'river-summer', alt: 'A broad river winding through green banks and riparian woodland', caption: 'Riparian woodland along the San Joaquin River. Photo by Lee Eastman / USFWS.' },
    { type: 'heading', level: 2, text: 'Our work in the watershed' },
    { type: 'metrics', items: [
      { value: '12', label: 'Miles of river cared for' },
      { value: '240', label: 'Volunteer hours this season' },
      { value: '1,800', label: 'Native plants established' },
    ] },
  ],
};

export const contact = {
  schemaVersion: 1, title: 'Contact Us',
  blocks: [
    { type: 'heading', level: 1, text: 'Contact us' },
    { type: 'paragraph', text: 'Interested in volunteering, working together, or learning more about the watershed? We’d like to hear from you.' },
    { type: 'contact', label: 'General inquiries', detail: 'Volunteer days, community partnerships, and watershed programs.' },
  ],
};

export const privatePage = {
  schemaVersion: 1, title: 'Planning notes',
  blocks: [{ type: 'heading', level: 1, text: 'Private planning notes' }],
};
