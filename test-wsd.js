// Real-model test for context-aware definitions (optional; needs models/model.int8.onnx).
// The reader is served from a local HTTPS server and the model/runtime CDN requests are
// redirected to local copies, so the real Ettin ONNX model runs end-to-end in Chrome
// without touching the Internet. Run with: node test-wsd.js
const assert = require('node:assert/strict'), fs = require('fs'), path = require('path'), https = require('https');
const { chromium } = require('playwright-core');
const root = __dirname, out = path.join(root, 'test-results');
const MODEL_BYTES = 203516610, CHUNK = 32 * 1024 * 1024;
const CHUNK_KEYS = Array.from({ length: Math.ceil(MODEL_BYTES / CHUNK) }, (_, i) => 'model:' + i);

async function main() {
  const model = path.join(root, 'models/model.int8.onnx');
  if (!fs.existsSync(model)) { console.log('SKIP: models/model.int8.onnx is not present.'); return; }
  fs.mkdirSync(out, { recursive: true });
  const files = {
    '/': ['release/epub-reader.html', 'text/html; charset=utf-8'],
    '/model.int8.onnx': ['models/model.int8.onnx', 'application/octet-stream'],
    '/ort-wasm-simd-threaded.wasm': ['node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'application/wasm']
  };
  const server = https.createServer({
    key: fs.readFileSync(path.join(root, 'test-fixtures/local-key.pem')),
    cert: fs.readFileSync(path.join(root, 'test-fixtures/local-cert.pem'))
  }, (req, res) => {
    const entry = files[req.url.split('?')[0]];
    if (!entry) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('not found'); }
    const file = path.join(root, entry[0]);
    res.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': entry[1], 'Content-Length': fs.statSync(file).size });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'https://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
  const sockets = new Set();
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, ignoreHTTPSErrors: true });
    const page = await context.newPage(), errors = [], requests = [], blocked = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/huggingface\.co|jsdelivr\.net|unpkg\.com/.test(r.url())) requests.push(r.url()); });
    const remoteModel = route => route.continue({ url: base + '/model.int8.onnx' });
    const remoteWasm = route => route.continue({ url: base + '/ort-wasm-simd-threaded.wasm' });
    await page.route('https://huggingface.co/**', remoteModel);
    await page.route('https://cdn.jsdelivr.net/**', remoteWasm);
    await page.route('https://unpkg.com/**', remoteWasm);
    await page.goto(base + '/');
    await page.waitForFunction(() => window.epubReader?.wsd.state().initialized && document.querySelector('#page p'));
    const state = () => page.evaluate(() => window.epubReader.wsd.state());
    const modelKeys = () => page.evaluate(() => new Promise((resolve, reject) => {
      const req = indexedDB.open('epub-reader');
      req.onsuccess = () => {
        const tx = req.result.transaction('models', 'readonly'), q = tx.objectStore('models').getAllKeys();
        q.onsuccess = () => resolve(q.result.sort());
        q.onerror = () => reject(q.error);
      };
      req.onerror = () => reject(req.error);
    }));
    const clickEmpty = async () => { await page.mouse.click(1400, 500); await page.waitForTimeout(460); };
    const lookupPeeped = () => page.evaluate(async () => {
      const walker = document.createTreeWalker(document.getElementById('page'), NodeFilter.SHOW_TEXT); let node;
      while ((node = walker.nextNode())) {
        const at = node.nodeValue.indexOf('peeped');
        if (at >= 0) {
          const range = document.createRange(); range.setStart(node, at); range.setEnd(node, at + 6);
          await window.epubReader.lookup('peeped', range.getBoundingClientRect(), range);
          return true;
        }
      }
      return false;
    });

    // Before the opt-in download, nothing is fetched and the dictionary panel offers the model.
    let st = await state();
    assert.deepEqual([st.phase, st.hasModel, st.enabled, st.supported, st.eligible, st.totalMB], ['off', false, false, true, false, 208]);
    assert.equal(st.initialized, true);
    assert.equal(requests.length, 0);
    await clickEmpty();
    await page.locator('#appearance').click();
    await page.locator('#dictionary').click();
    await page.waitForFunction(() => document.querySelector('#controls .wsd-section'));
    assert.match(await page.locator('#controls .wsd-section').textContent(), /Context-aware definitions/);
    assert.match(await page.locator('#controls .wsd-section').textContent(), /Download · 208 MB/);
    assert.equal(requests.length, 0, 'opening the panel does not download anything');
    await page.locator('#close').click();
    await page.waitForFunction(() => document.getElementById('overlay').hidden);

    // The bundled lookup works without fetching the model, with just the definition displayed.
    assert.equal(await lookupPeeped(), true);
    await page.waitForFunction(() => /look forth from concealment/.test(document.querySelector('#meaning').textContent));
    assert.match(await page.locator('#meaning').textContent(), /look forth from concealment/);
    assert.deepEqual(await page.locator('#meaning > *').evaluateAll(nodes => nodes.map(node => node.tagName)), ['P']);
    assert.equal(requests.length, 0);
    await page.keyboard.press('Escape');
    await page.locator('#appearance').click();
    await page.locator('#dictionary').click();
    await page.locator('#controls .wsd-section').getByRole('button', { name: /Download.*208 MB/ }).click();
    await page.waitForFunction(() => {
      const s = window.epubReader.wsd.state();
      return s.phase === 'loaded' || !!s.error;
    }, null, { timeout: 120000 });
    st = await state();
    assert.equal(st.error, '');
    assert.equal(st.phase, 'loaded');
    assert.equal(st.hasModel, true);
    assert.equal(st.enabled, true);
    assert.deepEqual(requests, [
      'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/ort-wasm-simd-threaded.wasm',
      'https://huggingface.co/andrepaim/Ettin-150m-WSD-wiktionary/resolve/main/onnx/model.int8.onnx'
    ], 'runtime and model are fetched from the expected hosts, once');
    assert.deepEqual(await modelKeys(), ['meta', ...CHUNK_KEYS, 'wasm'], 'the 203 MB model is stored in chunks that fit IndexedDB limits');
    assert.equal(await page.evaluate(() => localStorage.getItem('wsd-enabled')), '"on"');
    await page.locator('#close').click();
    await page.evaluate(() => {
      const w = window.epubReader.wsd, run = w.disambiguate;
      window.modelResults = [];
      w.disambiguate = async (...args) => {
        const ranked = await run(...args);
        window.modelResults.push(ranked && ranked[0]);
        return ranked;
      };
    });
    assert.equal(await lookupPeeped(), true);
    assert.match(await page.locator('#meaning').textContent(), /look forth from concealment/);
    assert.doesNotMatch(await page.locator('#meaning').textContent(), /baby bird/);
    assert.deepEqual(await page.locator('#meaning > *').evaluateAll(nodes => nodes.map(node => node.tagName)), ['P']);
    assert.ok((await page.evaluate(() => window.modelResults)).length === 1);
    assert.equal(await lookupPeeped(), true);
    assert.equal(await page.evaluate(() => window.modelResults.length), 1, 'cached sentence skips inference');
    await page.keyboard.press('Escape');

    // The dictionary panel reflects the downloaded model.
    await page.locator('#appearance').click();
    await page.locator('#dictionary').click();
    await page.waitForFunction(() => /Ready/.test(document.querySelector('#controls .wsd-section').textContent));
    assert.match(await page.locator('#controls .wsd-section').textContent(), /Enabled/);
    await page.screenshot({ path: path.join(out, 'wsd-panel.png') });
    await page.locator('#close').click();
    await page.waitForFunction(() => document.getElementById('overlay').hidden);

    // A different sentence selects the financial sense of bank.
    await page.evaluate(() => window.epubReader.lookup('bank', { left: 200, right: 300, top: 300, bottom: 330 }, 'She deposited the cheque at the bank on Monday.'));
    assert.match(await page.locator('#meaning').textContent(), /To put into a bank|institution where one can place and borrow money/i);
    await page.keyboard.press('Escape');

    // Offline afterwards: the saved model loads from IndexedDB after a reload with the model
    // hosts unreachable (page itself still served locally, as when the HTML is on disk).
    await page.unroute('https://huggingface.co/**');
    await page.unroute('https://cdn.jsdelivr.net/**');
    await page.unroute('https://unpkg.com/**');
    const offline = route => { blocked.push(route.request().url()); return route.abort(); };
    await page.route('https://huggingface.co/**', offline);
    await page.route('https://cdn.jsdelivr.net/**', offline);
    await page.route('https://unpkg.com/**', offline);
    await page.reload();
    await page.waitForFunction(() => window.epubReader && document.querySelector('#page p'));
    await page.waitForFunction(() => { const s = window.epubReader.wsd.state(); return s.phase === 'loaded' || !!s.error; }, null, { timeout: 60000 });
    st = await state();
    assert.equal(st.error, '');
    assert.equal(st.phase, 'loaded');
    assert.equal(st.enabled, true);
    assert.deepEqual(blocked, [], 'the stored model loads without any network request');

    // Turning the model off from the dictionary panel returns to word-matching order.
    await clickEmpty();
    await page.locator('#appearance').click();
    await page.locator('#dictionary').click();
    await page.waitForFunction(() => /Enabled/.test(document.querySelector('#controls .wsd-section').textContent));
    await page.locator('#controls .wsd-section').getByRole('button', { name: 'Enabled', exact: true }).click();
    await page.waitForFunction(() => /Turned off for now/.test(document.querySelector('#controls .wsd-section').textContent));
    st = await state();
    assert.deepEqual([st.enabled, st.phase, st.hasModel], [false, 'ready', true]);
    await page.locator('#close').click();
    assert.equal(await lookupPeeped(), true);
    assert.match(await page.locator('#meaning').textContent(), /look forth from concealment/);
    await page.keyboard.press('Escape');

    // Removing the model frees its storage and restores the download offer.
    await page.locator('#appearance').click();
    await page.locator('#dictionary').click();
    await page.waitForFunction(() => /Disabled/.test(document.querySelector('#controls .wsd-section').textContent));
    await page.locator('#controls .wsd-section').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => /Remove context model\?/.test(document.getElementById('dialog').textContent));
    await page.locator('#controls').getByRole('button', { name: 'Remove', exact: true }).click();
    await page.waitForFunction(() => { const s = window.epubReader.wsd.state(); return !s.hasModel && s.phase === 'off'; });
    await page.waitForFunction(() => /Download · 208 MB/.test(document.querySelector('#controls .wsd-section').textContent));
    assert.deepEqual(await modelKeys(), [], 'removing the model deletes every stored record');
    assert.deepEqual(errors, []);
    console.log('PASS: real word-sense model — opt-in download from dictionary settings, IndexedDB chunk storage (' + CHUNK_KEYS.length + ' chunks), definition-only popup, Alice "peeped" in context, cached repeat, bank money sense, offline reload, disable and remove.');
  } finally {
    for (const socket of sockets) socket.destroy();
    server.close();
    await browser.close();
  }
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
