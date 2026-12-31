'use strict';

// Generates the committed desktop icon assets from the same grey book mark used
// by the web and Android builds. Run after `npm run build` (for release/web/512.png).

const fs = require('node:fs');
const path = require('node:path');
const sharp = require('sharp');

const root = path.resolve(__dirname, '..');
const source = path.join(root, 'release', 'web', '512.png');
const assets = path.join(__dirname, 'assets');
const iconsDir = path.join(assets, 'icons');
const sizes = [16, 24, 32, 48, 64, 128, 256, 512];
const icoSizes = [16, 24, 32, 48, 64, 128, 256];

function createIco(pngs, sizes) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // icon type
  header.writeUInt16LE(pngs.length, 4);

  const entries = Buffer.alloc(16 * pngs.length);
  let offset = header.length + entries.length;
  pngs.forEach((png, index) => {
    const at = index * 16;
    entries.writeUInt8(sizes[index] >= 256 ? 0 : sizes[index], at);
    entries.writeUInt8(sizes[index] >= 256 ? 0 : sizes[index], at + 1);
    entries.writeUInt8(0, at + 2);
    entries.writeUInt8(0, at + 3);
    entries.writeUInt16LE(1, at + 4); // planes
    entries.writeUInt16LE(32, at + 6); // bits per pixel
    entries.writeUInt32LE(png.length, at + 8);
    entries.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });

  return Buffer.concat([header, entries, ...pngs]);
}

async function main() {
  if (!fs.existsSync(source)) throw new Error('Run "npm run build" first so release/web/512.png exists.');
  fs.mkdirSync(iconsDir, { recursive: true });

  const iconPngs = [];
  for (const size of sizes) {
    const png = await sharp(source).resize(size, size).png().toBuffer();
    iconPngs.push(png);
    fs.writeFileSync(path.join(iconsDir, `${size}x${size}.png`), png);
  }
  fs.writeFileSync(path.join(assets, 'icon.png'), iconPngs[iconPngs.length - 1]);

  const icoPngs = iconPngs.slice(0, icoSizes.length);
  fs.writeFileSync(path.join(assets, 'icon.ico'), createIco(icoPngs, icoSizes));
  console.log('Desktop icons generated.');
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
