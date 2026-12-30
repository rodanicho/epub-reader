const fs = require('node:fs');
const sharp = require('sharp');

const tree = `android/res`;
const densities = {mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192};
const foreground = {mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432};

const book = fs.readFileSync('node_modules/lucide-static/icons/book-open.svg', 'utf8')
  .replace(/^[^<]*<!--.*-->/, '')
  .replace('stroke-width="2"', 'stroke-width="1.55"')
  .replace(/<svg[^>]*>/, '<g fill="none" stroke="#fff6df" stroke-linecap="round" stroke-linejoin="round">')
  .replace('</svg>', '</g>');
const glyph = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="432" height="432"><g transform="translate(84 84) scale(11)">${book}</g></svg>`);

(async () => {
  for (const [density, size] of Object.entries(densities)) {
    const dir = `${tree}/mipmap-${density}`;
    fs.mkdirSync(dir, {recursive: true});
    await sharp('release/web/512.png').resize(size, size).png().toFile(`${dir}/ic_launcher.png`);
  }
  for (const [density, size] of Object.entries(foreground)) {
    const dir = `${tree}/drawable-${density}`;
    fs.mkdirSync(dir, {recursive: true});
    await sharp(glyph).resize(size, size).png().toFile(`${dir}/ic_launcher_foreground.png`);
  }
  fs.mkdirSync(`${tree}/mipmap-anydpi-v26`, {recursive: true});
  fs.writeFileSync(`${tree}/mipmap-anydpi-v26/ic_launcher.xml`,
    `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/accent" />\n    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n</adaptive-icon>\n`);
  fs.mkdirSync(`${tree}/mipmap-anydpi-v33`, {recursive: true});
  fs.writeFileSync(`${tree}/mipmap-anydpi-v33/ic_launcher.xml`,
    `<?xml version="1.0" encoding="utf-8"?>\n<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/accent" />\n    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n    <monochrome android:drawable="@drawable/ic_launcher_foreground" />\n</adaptive-icon>\n`);
  console.log('Android icons generated');
})();
