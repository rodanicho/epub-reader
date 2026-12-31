'use strict';

// End-to-end smoke test for the packaged Electron shell. It drives the real
// desktop app with the same standalone HTML that ships in the installers.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { zipSync, strToU8 } = require('fflate');
const { _electron: electron } = require('playwright-core');

const root = path.resolve(__dirname, '..');
const out = path.join(root, 'test-results');
const profile = path.join(out, 'desktop-profile');
const fixture = path.join(out, 'desktop-test.epub');

function makeFixture() {
  const paragraphs = Array.from({ length: 32 }, (_, index) =>
    `<p>Paragraph ${index + 1}. The quick brown fox jumps over the lazy dog while Alice wonders what the Mock Turtle said about the schoolroom and the beautiful soup. Curiosity and remarkable discoveries wait on every page of this completely offline story.</p>`
  ).join('');
  const zip = {
    mimetype: strToU8('application/epub+zip'),
    'META-INF/container.xml': strToU8('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'),
    'OPS/book.opf': strToU8('<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Desktop test book</dc:title><dc:creator>Test Author</dc:creator></metadata><manifest><item id="one" href="one.xhtml" media-type="application/xhtml+xml"/><item id="two" href="two.xhtml" media-type="application/xhtml+xml"/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest><spine><itemref idref="one"/><itemref idref="two"/></spine></package>'),
    'OPS/nav.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><nav><a href="one.xhtml">A beginning</a><a href="two.xhtml">The end</a></nav></body></html>'),
    'OPS/one.xhtml': strToU8('<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>A beginning</h1><p>Curiosity brings remarkable discoveries. <a href="two.xhtml">Next chapter</a></p><script>window.EPUB_SCRIPT_RAN=true</script><img src="https://invalid.example/track.png" onerror="window.EPUB_SCRIPT_RAN=true"/></body></html>'),
    'OPS/two.xhtml': strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>The end</h1>${paragraphs}</body></html>`)
  };
  return zipSync(zip);
}

async function waitForFullScreen(page) {
  // The bars and sidebar animate closed over ~0.32s; wait for the reading
  // column to reach its final full-screen size before measuring scroll state.
  await page.waitForFunction(() => {
    if (!document.body.classList.contains('chrome-hidden')) return false;
    const header = document.querySelector('body > header');
    const aside = document.querySelector('aside');
    return header.getBoundingClientRect().height < 1 && aside.getBoundingClientRect().width < 1;
  });
}

async function clickGutter(page) {
  // Click an empty margin beside the reading column. Compute it from the
  // layout because small CI screens clamp the window below its default size.
  const point = await page.evaluate(() => {
    const rect = document.getElementById('page').getBoundingClientRect();
    const x = rect.left >= 70 ? rect.left - 36 : rect.right + 36;
    return { x: Math.max(8, Math.min(innerWidth - 8, x)), y: Math.round(innerHeight / 2) };
  });
  await page.mouse.click(point.x, point.y);
}

function launchOptions() {
  const env = { ...process.env, EPUB_READER_USER_DATA: profile };
  for (const key of Object.keys(env)) if (/^electron_run_as_node$/i.test(key)) delete env[key];
  // Point EPUB_READER_EXECUTABLE at an installed/unpacked app to test the
  // packaged build instead of the source checkout.
  const executablePath = process.env.EPUB_READER_EXECUTABLE;
  if (executablePath) return { executablePath, args: [], cwd: root, env, timeout: 60000 };
  return { args: ['.'], cwd: root, env, timeout: 60000 };
}

async function main() {
  assert.ok(fs.existsSync(path.join(root, 'release', 'epub-reader.html')), 'Run "npm run build" before the desktop test.');
  fs.rmSync(profile, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(fixture, makeFixture());

  let app = await electron.launch(launchOptions());
  try {
    const page = await app.firstWindow({ timeout: 30000 });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.waitForFunction(() => window.epubReader && document.querySelector('#page p'));

    assert.equal(page.url(), 'app://epub-reader/index.html');
    assert.equal(await page.title(), 'epub-reader');
    assert.match(await page.locator('#title').textContent(), /Alice/);
    assert.equal(await page.evaluate(() => document.body.classList.contains('dark')), true);
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(0, 0, 0)');
    assert.equal(await page.locator('#library').count(), 0, 'the removed Library button must not return');
    assert.equal(await page.locator('#open').count(), 1);
    assert.equal(await page.evaluate(() => typeof window.require), 'undefined', 'Node APIs stay out of the renderer');
    assert.match(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content'), /default-src 'none'/);

    const info = await app.evaluate(async ({ app, BrowserWindow, Menu }) => {
      const window = BrowserWindow.getAllWindows()[0];
      for (let i = 0; i < 60 && !window.isVisible(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
      return {
        name: app.getName(),
        visible: window.isVisible(),
        backgroundColor: window.getBackgroundColor(),
        menuRemoved: Menu.getApplicationMenu() === null,
        menuBarVisible: window.isMenuBarVisible(),
        bounds: window.getBounds()
      };
    });
    assert.equal(info.name, 'epub-reader');
    assert.equal(info.visible, true, 'the window is shown once the page is ready');
    assert.match(info.backgroundColor, /^#000000(ff)?$/i, 'the initial window color is pure black');
    assert.equal(info.menuRemoved, true, 'the application menu is removed');
    assert.equal(info.menuBarVisible, false, 'no menu bar is shown');
    assert.ok(info.bounds.width >= 1000 && info.bounds.height >= 700, 'the default window is a comfortable reading size');

    // Full-screen reading controls behave like the desktop browser build.
    await clickGutter(page);
    await page.waitForFunction(() => !document.body.classList.contains('chrome-hidden'));
    assert.equal(await page.locator('#open').isVisible(), true);
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.locator('#darkMode').click();
    assert.equal(await background(), 'rgb(255, 255, 255)');
    await page.locator('#darkMode').click();
    assert.equal(await background(), 'rgb(0, 0, 0)');

    // Built-in lookup works immediately, offline.
    await page.evaluate(() => window.epubReader.lookup('remarkable', { left: 200, right: 300, top: 300, bottom: 330 }, 'It was a remarkable discovery.'));
    await page.waitForFunction(() => !document.getElementById('meaning').hidden && /Worthy/.test(document.getElementById('meaning').textContent));
    assert.deepEqual(await page.locator('#meaning > *').evaluateAll((nodes) => nodes.map((node) => node.tagName)), ['P']);
    await page.keyboard.press('Escape');

    // Open EPUB opens the books library, not a second library button.
    await page.locator('#open').click();
    await page.getByRole('heading', { name: 'Books', exact: true }).waitFor();
    assert.equal(await page.locator('#library').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Open EPUB files', exact: true }).count(), 1);
    assert.ok(await page.getByRole('button', { name: /Alice.*Adventures in Wonderland/ }).count() >= 1);
    const folderPicker = await page.evaluate(() => typeof window.showDirectoryPicker);
    assert.ok(['function', 'undefined'].includes(folderPicker), 'the PC books section either offers the folder picker or its file-picker fallback');
    console.log('PASS: desktop window, offline lookup, and library panel' + (folderPicker === 'function' ? ' (folder picker available)' : ' (file-picker fallback)'));

    // Import a real EPUB through the same hidden input the file picker uses.
    await page.locator('#epub').setInputFiles(fixture);
    await page.waitForFunction(() => document.getElementById('title').textContent === 'Desktop test book');
    await page.waitForFunction(() => /Added to your library/.test(document.getElementById('toast').textContent));
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.getElementById('overlay').hidden);
    assert.equal(await page.evaluate(() => window.EPUB_SCRIPT_RAN), undefined, 'EPUB scripts never run in the desktop app');

    const savedBooks = await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('epub-reader');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const get = database.transaction('books', 'readonly').objectStore('books').getAll();
        get.onerror = () => reject(get.error);
        get.onsuccess = () => resolve(get.result.map((item) => ({ id: item.id, title: item.title, author: item.author, bytes: item.bytes.byteLength })));
      };
    }));
    assert.equal(savedBooks.length, 1, 'the imported book is stored in IndexedDB');
    assert.equal(savedBooks[0].title, 'Desktop test book');
    assert.equal(savedBooks[0].author, 'Test Author');

    // Read into the second chapter, scroll, and let the reader save the position.
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.getElementById('chapter').textContent === '2 / 2');
    await waitForFullScreen(page);
    const before = await page.evaluate(() => {
      const scroll = document.getElementById('scroll');
      scroll.scrollTop = Math.round((scroll.scrollHeight - scroll.clientHeight) * 0.55);
      scroll.dispatchEvent(new Event('scroll'));
      window.__saveReadingPosition();
      const positions = JSON.parse(localStorage.getItem('positions'));
      const key = Object.keys(positions).find((name) => name.startsWith('book-'));
      return {
        top: scroll.scrollTop,
        savedTop: positions[key].top,
        savedChapter: positions[key].chapter,
        savedWidth: positions[key].width,
        savedRatio: positions[key].ratio,
        width: scroll.clientWidth,
        height: scroll.clientHeight,
        max: scroll.scrollHeight - scroll.clientHeight,
        key,
        lastBook: JSON.parse(localStorage.getItem('last-book'))
      };
    });
    assert.ok(before.top > 100, 'the second chapter scrolls');
    assert.equal(before.savedChapter, 1);
    assert.equal(before.lastBook, before.key);
    assert.ok(Math.abs(before.savedTop - before.top) <= 1);

    const preClose = await page.evaluate(() => {
      const scroll = document.getElementById('scroll');
      return {
        top: scroll.scrollTop,
        width: scroll.clientWidth,
        height: scroll.clientHeight,
        max: scroll.scrollHeight - scroll.clientHeight,
        expanded: document.body.classList.contains('expanded'),
        chromeHidden: document.body.classList.contains('chrome-hidden'),
        positions: localStorage.getItem('positions')
      };
    });
    await app.close();
    app = null;

    // Reopen the app with the same profile: last book, chapter, and scroll return.
    app = await electron.launch(launchOptions());
    const page2 = await app.firstWindow({ timeout: 30000 });
    const errors2 = [];
    page2.on('pageerror', (error) => errors2.push(error.message));
    await page2.waitForFunction(() => window.epubReader && document.querySelector('#page p'));
    try {
      await page2.waitForFunction(({ top, ratio }) => {
        const scroll = document.getElementById('scroll');
        if (document.getElementById('title').textContent !== 'Desktop test book' ||
            document.getElementById('chapter').textContent !== '2 / 2') return false;
        const max = Math.max(1, scroll.scrollHeight - scroll.clientHeight);
        // Same pixel offset when the layout matches; otherwise the reader
        // restores proportionally (font loading can shift reflow slightly).
        return Math.abs(scroll.scrollTop - top) <= 4 || Math.abs(scroll.scrollTop / max - ratio) <= 0.2;
      }, { top: before.savedTop, ratio: before.savedRatio }, { timeout: 15000 });
    } catch (error) {
      const state = await page2.evaluate(() => {
        const scroll = document.getElementById('scroll');
        return {
          title: document.getElementById('title').textContent,
          chapter: document.getElementById('chapter').textContent,
          top: scroll.scrollTop,
          max: scroll.scrollHeight - scroll.clientHeight,
          width: scroll.clientWidth,
          height: scroll.clientHeight,
          positions: localStorage.getItem('positions'),
          lastBook: localStorage.getItem('last-book')
        };
      });
      console.error('Restore state:', JSON.stringify(state), 'expected:', JSON.stringify(before), 'preClose:', JSON.stringify(preClose));
      throw error;
    }
    assert.match(await page2.locator('#page h1').textContent(), /The end/, 'the saved chapter is restored on launch');
    const restored = await page2.evaluate(() => {
      const scroll = document.getElementById('scroll');
      return { top: scroll.scrollTop, ratio: scroll.scrollTop / Math.max(1, scroll.scrollHeight - scroll.clientHeight) };
    });
    assert.ok(restored.top > 100 && restored.ratio > 0.2 && restored.ratio < 0.9, 'the saved reading position is restored');

    // The saved book is still listed in the library after relaunch.
    assert.equal(page2.url(), 'app://epub-reader/index.html');
    await clickGutter(page2);
    await page2.waitForFunction(() => !document.body.classList.contains('chrome-hidden'));
    await page2.locator('#open').click();
    await page2.getByRole('heading', { name: 'Books', exact: true }).waitFor();
    await page2.locator('#controls').getByRole('button', { name: 'Read', exact: true }).first().waitFor();
    const libraryText = await page2.locator('#dialog').textContent();
    assert.match(libraryText, /Desktop test book/);
    assert.ok(await page2.locator('#controls').getByRole('button', { name: 'Read', exact: true }).count() >= 1);
    await page2.keyboard.press('Escape');

    // Popups, external navigation, and network requests stay blocked. The
    // navigation attempt is last because a prevented navigation can leave
    // Playwright's navigation tracker waiting on the attempted URL.
    const popup = await page2.evaluate(() => {
      try { return window.open('https://example.com/') === null ? 'blocked' : 'opened'; } catch { return 'blocked'; }
    });
    assert.equal(popup, 'blocked');
    const network = await page2.evaluate(async () => {
      try { await fetch('https://example.com/', { mode: 'no-cors' }); return 'loaded'; } catch { return 'blocked'; }
    });
    assert.equal(network, 'blocked', 'network requests are blocked');
    await page2.evaluate(() => { location.href = 'https://example.com/'; });
    await page2.waitForTimeout(300);
    assert.equal(page2.url(), 'app://epub-reader/index.html', 'external navigation is blocked');
    assert.deepEqual(errors, [], 'no page errors during the first run');
    assert.deepEqual(errors2, [], 'no page errors after relaunch');
    console.log('PASS: desktop restart restores book, chapter, and scroll; library, offline lookup, and navigation guards verified.');
  } finally {
    if (app) await app.close().catch(() => {});
  }
}

main().catch((error) => {
  console.error(error.stack || error);
  process.exit(1);
});
