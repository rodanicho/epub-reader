// Context-aware word sense disambiguation.
//
// An optional, on-device word-sense model (Ettin-150m-WSD fine-tuned on Wiktionary)
// reads the sentence around a looked-up word and ranks the Wiktionary senses of that
// word, so the definition card can show the one sense that fits the sentence. The
// model, its tokenizer and ONNX Runtime Web are only loaded after the reader agrees
// to a one-time download; everything then stays in IndexedDB and works offline.
//
// ONNX Runtime and the tokenizer library are injected as plain scripts from base64
// blobs embedded in the HTML, outside the app bundle, so they keep their own modern
// JavaScript and are compiled by the browser only when the model is used.
import {gunzipSync, strFromU8} from 'fflate';

export const WSD_MODEL = {
  url: 'https://huggingface.co/andrepaim/Ettin-150m-WSD-wiktionary/resolve/main/onnx/model.int8.onnx',
  bytes: 203516610,
  sha256: '6BAC203419A0AD43B09B3806C22ABB4870C48ADF21657F3EF2A73A5D8369D6E4',
  revision: 'sha256:49bc2634bcf696171f367b59cedb961fcd71bb7d825ad6680ef5ed1ed8d25be3',
  template: 'compact-v1'
};
export const WSD_RUNTIME = {
  urls: [
    'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.30.0/dist/ort-wasm-simd-threaded.wasm',
    'https://unpkg.com/onnxruntime-web@1.30.0/dist/ort-wasm-simd-threaded.wasm'
  ],
  bytes: 14239897,
  sha256: '3398C10D07D229BD91B364548E130E0E51A8E5704B88C7C083EBBEB78842DEE2'
};
// Caps chosen from the model's validation benchmarks: at most 24 meanings and
// 1600 characters of prompt. Longer prompts take noticeably longer to score.
export const WSD_LIMITS = {maxCandidates: 24, maxPromptChars: 1600, minCandidates: 2};

const LOGIT_COUNT = 128;
const MASK = '[MASK]';
const STORAGE_KEY = 'wsd-enabled';
// Literal prompt markers and control tokens the model reads as special tokens.
const UNSAFE = /\*|\[(?:MASK|CLS|SEP|PAD|UNK|unused\d+)\]|[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const ENGLISH = new Set(('the of and to in is are was were be been being that this these those for with as by on at from it its we our they their which or not but can has have had an will would should may also than such into between each used using he she his her who there'
  + ' i you your my what how when where why all if does did just more very about out up after before then now here some any only because could must might too much many one like get got go going know think want need make made him them us').split(' '));
const FOREIGN = new Set(('de da das dos que não nao uma um para com por em os ela ele seu sua são é ao à na no'
  + ' el la los las del con y es una lo muy pero más como'
  + ' le les et des du est une pour dans sur ce qui pas très avec'
  + ' und der das ist nicht mit ein eine zu von dem sich auch wird'
  + ' il di che della sono gli'
  + ' het een zijn niet').split(' '));
for (const word of ['no', 'na']) FOREIGN.delete(word);

// ---------------------------------------------------------------------------
// Pure helpers (also used by tests and the offline validation scripts)
// ---------------------------------------------------------------------------

/** Flattens [{form, senses}] into unique, whitespace-normalised candidates, in order. */
export function senseCandidates(entries) {
  const seen = new Set(), out = [];
  for (const entry of entries || []) {
    for (const raw of entry.senses || []) {
      const text = String(raw).replace(/\s+/g, ' ').trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push({form: entry.form, text});
    }
  }
  return out;
}

/**
 * A conservative check that a passage is English: Latin script, few accented
 * letters, and at least one common English word and not more foreign function words.
 */
export function looksEnglish(passage) {
  let LETTERS = null, LATIN = null;
  try { LETTERS = new RegExp('\\p{L}', 'gu'); LATIN = new RegExp('\\p{Script=Latin}', 'u'); } catch (e) {}
  const letters = LETTERS ? (String(passage).match(LETTERS) || []) : (String(passage).match(/[A-Za-z\u00C0-\u024F]/g) || []);
  if (!letters.length) return false;
  const latin = LATIN ? letters.filter(l => LATIN.test(l)) : letters.filter(l => /[A-Za-z\u00C0-\u024F]/.test(l));
  if (latin.length / letters.length < 0.9) return false;
  if (latin.filter(l => !/[a-z]/i.test(l)).length / latin.length > 0.05) return false;
  const words = String(passage).toLowerCase().match(/[a-z]+/g) || [];
  const english = words.filter(w => ENGLISH.has(w)).length;
  const foreign = words.filter(w => FOREIGN.has(w)).length;
  if (words.length < 6) return foreign === 0;
  return english >= 1 && english >= 2 * foreign;
}

/**
 * The compact-v1 prompt: the passage with the target between asterisks, one
 * lettered line per offered meaning, "none of the above", then the mask.
 */
export function buildWsdPrompt(marked, candidates, format, count) {
  const n = count === undefined ? candidates.length : count;
  const choices = [];
  for (let i = 0; i < n; i++) choices.push(format.letters[i] + '. ' + candidates[i]);
  const none = format.letters[format.nota_index] + '. ' + format.none_text;
  return marked + '\n' + choices.join('\n') + '\n' + none + '\n' + format.separator + ' ' + format.mask_token;
}

/**
 * Softmax over the offered meanings plus "none of the above". Returns the
 * meanings sorted by probability (highest first), or null when the model finds
 * that none of the offered meanings fits as well as the best one.
 */
export function rankByLogits(logits, count, format) {
  const nota = format.nota_index;
  if (!logits || logits.length <= nota || count < 2 || count > nota) return null;
  const temperature = format.temperature > 0 ? format.temperature : 1;
  const scores = [];
  for (let i = 0; i < count; i++) scores.push(logits[i] / temperature);
  scores.push(logits[nota] / temperature);
  for (const value of scores) if (typeof value !== 'number' || !isFinite(value)) return null;
  const maximum = Math.max.apply(null, scores);
  const exp = scores.map(v => Math.exp(v - maximum));
  let total = 0;
  for (const value of exp) total += value;
  const probabilities = exp.map(v => v / total);
  const none = probabilities.pop();
  for (let i = 0; i < probabilities.length; i++) if (probabilities[i] > 0 && probabilities[i] > none) {
    const order = probabilities.map((p, i) => ({p, i})).sort((a, b) => b.p - a.p || a.i - b.i);
    return {order: order.map(x => x.i), probabilities, none};
  }
  return null;
}

const ABBR = /(?:^|[\s(“"'(])(?:mr|mrs|ms|dr|prof|st|mt|jr|sr|vs|etc|no|vol|fig|e\.g|i\.e|[a-z])\.$/i;

function cleanChunk(text) {
  return String(text).replace(/\s+/g, ' ').replace(/^[\s,;:—–-]+/, '').replace(/[\s,;:—–-]+$/, '');
}

function findWord(text, word) {
  const lower = text.toLowerCase(), needle = word.toLowerCase();
  if (!needle) return -1;
  const wordChar = /[A-Za-z0-9\u00C0-\u024F']/;
  let i = -1;
  while ((i = lower.indexOf(needle, i + 1)) >= 0) {
    const before = text[i - 1], after = text[i + needle.length];
    if ((before === undefined || !wordChar.test(before)) && (after === undefined || !wordChar.test(after))) return i;
  }
  const direct = text.indexOf(word);
  return direct >= 0 ? direct : lower.indexOf(needle);
}

/**
 * Extracts the clause-bounded passage around text[start, end): the sentence that
 * contains the word (abbreviations like "Mr." do not end it), cut at punctuation
 * that starts a new clause, and at most ~150 characters before and ~170 after.
 * The result carries both the plain passage and the passage with *word* marked.
 */
export function contextFromSpan(text, start, end, word, limits) {
  text = String(text || '');
  if (!text || start < 0 || end <= start || end > text.length) return null;
  word = String(word === undefined ? text.slice(start, end) : word).replace(/\s+/g, ' ').trim();
  if (!word) return null;
  const maxB = (limits && limits.before) || 150, maxA = (limits && limits.after) || 170;
  let before = text.slice(0, start).replace(/\s+/g, ' '), after = text.slice(end).replace(/\s+/g, ' ');

  // ----- before: start after the previous sentence, then after the last clause break -----
  let b = before;
  {
    const re = /[.!?…]["'”’)\]]*\s+/g; let m, cut = 0;
    while ((m = re.exec(b))) {
      if (b[m.index] === '.' && ABBR.test(b.slice(Math.max(0, m.index - 8), m.index + 1))) continue;
      cut = m.index + m[0].length;
    }
    b = b.slice(cut);
  }
  const sentenceBefore = b;
  if (b.length > maxB) {
    const tail = b.slice(b.length - maxB);
    const cut = Math.max(tail.lastIndexOf(':'), tail.lastIndexOf(';'), tail.lastIndexOf('—'), tail.lastIndexOf('–'));
    if (cut >= 0) b = tail.slice(cut + 1);
    else { const m = tail.match(/\s\S/); b = m ? tail.slice(m.index + 1) : tail; }
  }
  if (b.length > 110) {
    const tail = b.slice(b.length - 110);
    const cut = Math.max(tail.lastIndexOf(','), tail.lastIndexOf(':'), tail.lastIndexOf(';'), tail.lastIndexOf('—'));
    if (cut >= 0) b = tail.slice(cut + 1);
  }
  {
    const cut = Math.max(b.lastIndexOf(':'), b.lastIndexOf(';'), b.lastIndexOf('—'), b.lastIndexOf('–'));
    if (cut >= 0) b = b.slice(cut + 1);
  }
  b = cleanChunk(b);

  // ----- after: stop at the end of the sentence, then at the first clause break -----
  let a = after;
  {
    const re = /[.!?…]["'”’)\]]*(?=\s|$)/g; let m;
    while ((m = re.exec(a))) {
      if (a[m.index] === '.' && ABBR.test(a.slice(Math.max(0, m.index - 8), m.index + 1))) continue;
      a = a.slice(0, m.index + m[0].length);
      break;
    }
  }
  const sentenceAfter = a;
  if (a.length > maxA) {
    const head = a.slice(0, maxA);
    const cut = Math.max(head.lastIndexOf(','), head.lastIndexOf(':'), head.lastIndexOf(';'), head.lastIndexOf('—'));
    if (cut > 30) a = head.slice(0, cut + 1);
    else a = head.replace(/\s+\S*$/, '');
  }
  {
    const term = /[.!?…]["'”’)\]]*\s*$/.test(a);
    const comma = a.search(/[,;:—–]/);
    if (comma >= 12) a = a.slice(0, comma) + (term ? '.' : '');
  }
  a = a.replace(/\s+/g, ' ').replace(/^\s+/, '').replace(/\s+$/, '');

  const safe = s => s.replace(/\*/g, '');
  b = safe(b); a = safe(a);
  const target = safe(word);
  const beforePart = b ? b + (/[“"'‘(\[]$/.test(b) ? '' : ' ') : '';
  const attach = /^[,.;:!?…]/.test(a);
  const afterPart = a ? (attach ? '' : ' ') + a : '';
  const plain = (beforePart + target + afterPart).trim();
  const marked = (beforePart + '*' + target + '*' + afterPart).trim();
  const sentence = (sentenceBefore + word + sentenceAfter).trim();
  if (sentence === word) return null;
  const fullMarked = (sentenceBefore + '*' + safe(word) + '*' + sentenceAfter).replace(/\s+/g, ' ').trim();
  // Bound secondary evidence to the same block and exclude the target sentence.
  const surrounding = before.slice(0, before.length - sentenceBefore.length).slice(-400) + ' ' + after.slice(sentenceAfter.length, sentenceAfter.length + 400);
  return {plain, marked, fullMarked, before: b, after: a, sentence, sentenceBefore, sentenceAfter, surrounding};
}

/** Clause-bounded context for a target word inside a plain sentence or paragraph. */
export function contextFromText(text, word) {
  text = String(text || ''); word = String(word || '').replace(/\s+/g, ' ').trim();
  if (!word) return null;
  const at = findWord(text, word);
  if (at < 0) return null;
  return contextFromSpan(text, at, at + word.length, text.slice(at, at + word.length));
}

const BLOCK = /^(P|LI|BLOCKQUOTE|DD|DT|H[1-6]|TD|TH|FIGCAPTION|PRE|DIV|SECTION|ARTICLE|MAIN|ASIDE)$/;

/**
 * Clause-bounded context around a DOM Range (a selection or a tapped word),
 * gathering text from the nearest enclosing block element so sentences broken
 * up by inline markup stay whole.
 */
export function contextFromRange(range, word) {
  if (!range || !range.startContainer) return null;
  let el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement, block = null;
  while (el && el.nodeType === 1) {
    if (BLOCK.test(el.tagName)) { block = el; break; }
    el = el.parentElement;
  }
  if (!block || !block.contains(range.endContainer)) return null;
  const text = block.textContent || '';
  if (!text.trim()) return null;
  let start = 0, selected = '';
  try {
    const pre = document.createRange();
    pre.selectNodeContents(block);
    pre.setEnd(range.startContainer, range.startOffset);
    start = pre.toString().length;
    selected = range.toString();
  } catch (e) { return null; }
  const trimmed = selected.replace(/^\s+/, '').replace(/\s+$/, '');
  if (!trimmed) return null;
  start += selected.length - selected.replace(/^\s+/, '').length;
  const end = Math.min(text.length, start + trimmed.length);
  const found = contextFromSpan(text, start, end, text.slice(start, end));
  if (found) return {...found, block, text, start, end};
  return contextFromText(text, word);
}

// ---------------------------------------------------------------------------
// Runtime, storage and download
// ---------------------------------------------------------------------------

function readFormat(assets) {
  try {
    const metadata = assets && assets.metadata, calibration = (assets && assets.calibration) || {}, config = assets && assets.tokenizerConfig;
    if (!metadata || !config) return null;
    if (metadata.template_version !== WSD_MODEL.template || metadata.model_revision !== WSD_MODEL.revision) return null;
    const letters = metadata.letters, nota = metadata.nota_index;
    if (!Array.isArray(letters) || !letters.length) return null;
    for (const letter of letters) if (typeof letter !== 'string' || !letter.length) return null;
    if (typeof nota !== 'number' || nota < 2 || nota >= LOGIT_COUNT || letters.length <= nota) return null;
    if (typeof metadata.none_text !== 'string' || !metadata.none_text || typeof metadata.separator !== 'string' || !metadata.separator) return null;
    if (typeof metadata.max_length !== 'number' || metadata.max_length < 1 || typeof config.mask_token !== 'string' || !config.mask_token) return null;
    const temperature = calibration.temperature === undefined ? 1 : calibration.temperature;
    if (typeof temperature !== 'number' || !isFinite(temperature) || temperature <= 0) return null;
    return {
      letters, nota_index: nota, none_text: metadata.none_text, separator: metadata.separator,
      mask_token: config.mask_token, max_length: metadata.max_length, temperature
    };
  } catch (e) { return null; }
}

function decodeBase64(node) {
  const text = (node && node.textContent ? node.textContent : '').replace(/\s+/g, '');
  const raw = atob(text), bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function decodeText(node) {
  const bytes = decodeBase64(node);
  if (typeof TextDecoder === 'function') return new TextDecoder().decode(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return decodeURIComponent(escape(s));
}

function injectScript(code) {
  const script = document.createElement('script');
  script.textContent = code;
  document.head.appendChild(script);
}

function toBytes(value) {
  if (!value) return null;
  if (typeof Uint8Array === 'function' && value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value.buffer instanceof ArrayBuffer) return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
  return null;
}

// Browsers cap a single IndexedDB value (Chromium rejects values over ~127 MB), so the
// model is saved as several independent 32 MB records and joined again when loading.
const CHUNK = 32 * 1024 * 1024;
const MODEL_CHUNKS = Math.ceil(WSD_MODEL.bytes / CHUNK);
const chunkKey = i => 'model:' + i;
const chunkLength = i => Math.min(CHUNK, WSD_MODEL.bytes - i * CHUNK);

async function saveModel(store, bytes) {
  for (let i = 0; i < MODEL_CHUNKS; i++) {
    const start = i * CHUNK, end = start + chunkLength(i);
    const part = new Uint8Array(end - start);
    part.set(bytes.subarray(start, end));
    await store('models', 'put', {id: chunkKey(i), bytes: part});
  }
}

async function loadModel(store) {
  const parts = [];
  for (let i = 0; i < MODEL_CHUNKS; i++) {
    const record = await store('models', 'get', chunkKey(i)), part = toBytes(record && record.bytes);
    if (!part || part.length !== chunkLength(i)) return null;
    parts.push(part);
  }
  const out = new Uint8Array(WSD_MODEL.bytes);
  let at = 0;
  for (let i = 0; i < parts.length; i++) { out.set(parts[i], at); at += parts[i].length; parts[i] = null; }
  return out;
}

async function deleteModels(store) {
  for (const key of ['wasm', 'model', 'meta'].concat(Array.from({length: MODEL_CHUNKS}, (_, i) => chunkKey(i)))) {
    try { await store('models', 'delete', key); } catch (e) {}
  }
}

async function sha256Hex(bytes) {
  if (!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)) throw Error('This browser cannot verify downloads.');
  const digest = await window.crypto.subtle.digest('SHA-256', bytes), view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) hex += (view[i] < 16 ? '0' : '') + view[i].toString(16);
  return hex.toUpperCase();
}

async function fetchVerified(urls, expectedBytes, expectedSha, onProgress, signal) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let receivedAny = false;
    try {
      const options = {credentials: 'omit', cache: 'no-store'};
      if (signal) options.signal = signal;
      const res = await fetch(urls[attempt % urls.length], options);
      if (!res.ok) throw Error('The download server answered ' + res.status + '.');
      const out = new Uint8Array(expectedBytes);
      let got = 0;
      if (onProgress) onProgress(0);
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          const chunk = part.value;
          if (!chunk || !chunk.length) continue;
          receivedAny = true;
          if (got + chunk.length > expectedBytes) {
            try { reader.cancel(); } catch (e) {}
            throw Error('The downloaded file is larger than expected.');
          }
          out.set(chunk, got);
          got += chunk.length;
          if (onProgress) onProgress(got);
        }
      } else {
        const whole = new Uint8Array(await res.arrayBuffer());
        receivedAny = true;
        if (whole.length !== expectedBytes) throw Error('The downloaded file has the wrong size.');
        out.set(whole); got = whole.length;
        if (onProgress) onProgress(got);
      }
      if (got !== expectedBytes) throw Error('The download stopped early.');
      const digest = await sha256Hex(out);
      if (expectedSha && digest !== expectedSha) throw Error('The downloaded file did not pass its security check.');
      return out;
    } catch (e) {
      lastError = e;
      if (signal && signal.aborted) throw Error('Download cancelled.');
      if (attempt === 0 && e && e.name === 'AbortError') throw Error('Download cancelled.');
      if (attempt === 1) break;
      // A cancelled read or a one-off network error: give the server one more try.
      await new Promise(resolve => setTimeout(resolve, receivedAny ? 400 : 900));
    }
  }
  throw lastError || Error('The download failed.');
}

export function createWsd(opts) {
  const store = opts.store, assets = opts.assets || {};
  const onChange = opts.onChange || function () {};
  const format = readFormat(assets);
  const totalBytes = WSD_MODEL.bytes + WSD_RUNTIME.bytes;
  const modelMB = Math.round(WSD_MODEL.bytes / 1048576), runtimeMB = Math.round(WSD_RUNTIME.bytes / 1048576);

  let meta = null, enabled = false, phase = 'off', error = '', progress = {done: 0, total: totalBytes};
  let session = null, tokenizer = null, maskId = -1, ortRef = null, loadingPromise = null, loadingDone = null;
  let runtimeLoaded = false, retryAfter = 0, lastError = null, abortController = null, lastNotify = 0, initialized = false;
  let testRanker = null;

  function supported() {
    if (window.AndroidLibrary) return false;
    if (typeof WebAssembly !== 'object' || !WebAssembly || typeof WebAssembly.instantiate !== 'function') return false;
    if (typeof BigInt !== 'function' || typeof BigInt64Array === 'undefined') return false;
    if (typeof TextDecoder !== 'function' || typeof Blob !== 'function' || typeof Uint8Array !== 'function') return false;
    // Downloads are verified with SHA-256 before use.
    if (!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)) return false;
    return !!format;
  }
  function memoryIssue() {
    if (window.AndroidLibrary) return 'android';
    if (!supported()) return 'unsupported';
    const conn = navigator.connection;
    if (conn && conn.saveData) return 'save-data';
    const mem = navigator.deviceMemory;
    if (typeof mem === 'number' && mem > 0 && mem < 4) return 'low-memory';
    return '';
  }
  function lowMemoryWarning() {
    const mem = navigator.deviceMemory;
    return typeof mem === 'number' && mem > 0 && mem < 4;
  }
  function notify(progressOnly) {
    const now = Date.now();
    if (progressOnly && now - lastNotify < 300) return;
    lastNotify = now;
    try { onChange(); } catch (e) { console.error(e); }
  }
  function loadSetting(key, fallback) {
    try { const value = JSON.parse(localStorage.getItem(key)); return value === null || value === undefined ? fallback : value; } catch (e) { return fallback; }
  }
  function saveSetting(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {} }

  async function releaseSession() {
    if (loadingPromise) { try { await loadingPromise; } catch (e) {} }
    const old = session;
    session = null; tokenizer = null; maskId = -1; ortRef = null;
    if (old) { try { await old.release(); } catch (e) {} }
    if (phase === 'loaded' || phase === 'loading') phase = meta ? 'ready' : 'off';
  }

  function ensureSession() {
    if (session) return Promise.resolve(session);
    if (loadingPromise) return loadingPromise;
    if (!meta) return Promise.reject(Error('The context model has not been downloaded.'));
    if (!supported()) return Promise.reject(Error('Context-aware definitions are not available in this browser.'));
    if (Date.now() < retryAfter) return Promise.reject(lastError || Error('The context model could not be loaded.'));
    loadingPromise = (async () => {
      phase = 'loading'; error = ''; notify();
      try {
        const wasmRec = await store('models', 'get', 'wasm'), wasm = toBytes(wasmRec && wasmRec.bytes);
        const model = await loadModel(store);
        if (!model || model.length !== WSD_MODEL.bytes || !wasm || wasm.length !== WSD_RUNTIME.bytes) {
          const e = Error('The saved context model is incomplete. Download it again.'); e.incomplete = true; throw e;
        }
        if (!runtimeLoaded) {
          injectScript(decodeText(document.getElementById('wsd-ort')));
          injectScript(decodeText(document.getElementById('wsd-tokenizer-js')));
          runtimeLoaded = true;
        }
        const ort = window.ort, HFTok = window.HFTok;
        if (!ort || !ort.InferenceSession || !HFTok || !HFTok.Tokenizer) throw Error('The context runtime could not be started.');
        const tokenizerJson = JSON.parse(strFromU8(gunzipSync(decodeBase64(document.getElementById('wsd-tokenizer')))));
        const tok = new HFTok.Tokenizer(tokenizerJson, assets.tokenizerConfig);
        const mask = tok.token_to_id(format.mask_token);
        if (mask === undefined || mask === null) throw Error('The context tokenizer is missing its mask token.');
        ort.env.wasm.numThreads = 1;
        ort.env.wasm.proxy = false;
        ort.env.wasm.wasmBinary = wasm;
        const next = await ort.InferenceSession.create(model, {executionProviders: ['wasm'], graphOptimizationLevel: 'all'});
        session = next; tokenizer = tok; maskId = mask; ortRef = ort; retryAfter = 0; lastError = null;
        phase = 'loaded'; error = ''; notify();
        return next;
      } catch (e) {
        session = null; tokenizer = null; ortRef = null; maskId = -1;
        if (e && e.incomplete) {
          meta = null; enabled = false; phase = 'off'; saveSetting(STORAGE_KEY, 'off');
          await deleteModels(store);
        }
        else phase = meta ? 'ready' : 'off';
        error = (e && e.message) || String(e); lastError = e instanceof Error ? e : Error(error);
        retryAfter = Date.now() + 15000;
        notify();
        throw lastError;
      } finally {
        loadingPromise = null;
      }
    })();
    loadingDone = loadingPromise.catch(function () {});
    return loadingPromise;
  }

  function warm() {
    if (!meta || !enabled || !supported() || memoryIssue()) return;
    setTimeout(() => { if (meta && enabled && phase === 'ready') ensureSession().catch(function () {}); }, 1500);
  }

  function validMeta(record) {
    return !!(record && record.revision === WSD_MODEL.revision && record.bytes === WSD_MODEL.bytes && record.wasmBytes === WSD_RUNTIME.bytes);
  }
  function init() {
    return Promise.resolve().then(() => store('models', 'get', 'meta')).then(record => {
      if (!validMeta(record)) return null;
      return store('models', 'getAllKeys').then(keys => {
        keys = keys || [];
        if (keys.indexOf('wasm') < 0) return null;
        for (let i = 0; i < MODEL_CHUNKS; i++) if (keys.indexOf(chunkKey(i)) < 0) return null;
        return record;
      });
    }).catch(() => null).then(record => {
      if (record) return record;
      // Remove anything left behind by a download that was interrupted.
      return store('models', 'getAllKeys').then(keys => keys && keys.length ? deleteModels(store).then(() => null) : null).catch(() => null);
    }).then(record => {
      meta = record || null;
      const saved = loadSetting(STORAGE_KEY, 'on');
      enabled = !!meta && saved !== 'off';
      phase = meta ? 'ready' : 'off';
      progress = {done: meta ? totalBytes : 0, total: totalBytes};
      initialized = true;
      notify();
      warm();
    });
  }

  async function startDownload() {
    if (phase === 'downloading' || phase === 'saving' || phase === 'loading' || phase === 'loaded' || meta) return;
    const issue = memoryIssue();
    if (!supported()) throw Error(issue === 'android' ? 'The context model is not included in the Android app.' : 'Context-aware definitions are not available in this browser.');
    if (issue === 'save-data') throw Error('Data Saver is on. Turn it off to download the context model.');
    if (issue === 'low-memory') throw Error('This device reports too little memory for the context model.');
    if (navigator.storage && navigator.storage.estimate) {
      try {
        const estimate = await navigator.storage.estimate();
        const free = (estimate.quota || 0) - (estimate.usage || 0);
        if (estimate.quota && free < totalBytes + 80 * 1024 * 1024) throw Error('Not enough free storage for the context model (about ' + Math.round(totalBytes / 1048576) + ' MB needed).');
      } catch (e) { if (/Not enough free storage/.test(e && e.message)) throw e; }
    }
    phase = 'downloading'; error = ''; progress = {done: 0, total: totalBytes};
    abortController = typeof AbortController === 'function' ? new AbortController() : null;
    const signal = abortController ? abortController.signal : undefined;
    const cancelled = () => !!(signal && signal.aborted);
    notify();
    try {
      const wasm = await fetchVerified(WSD_RUNTIME.urls, WSD_RUNTIME.bytes, WSD_RUNTIME.sha256, got => {
        progress = {done: got, total: totalBytes}; notify(true);
      }, signal);
      if (cancelled()) throw Error('Download cancelled.');
      const model = await fetchVerified([WSD_MODEL.url], WSD_MODEL.bytes, WSD_MODEL.sha256, got => {
        progress = {done: WSD_RUNTIME.bytes + got, total: totalBytes}; notify(true);
      }, signal);
      if (cancelled()) throw Error('Download cancelled.');
      phase = 'saving'; notify();
      const record = {id: 'meta', revision: WSD_MODEL.revision, bytes: WSD_MODEL.bytes, wasmBytes: WSD_RUNTIME.bytes, at: Date.now()};
      try {
        await store('models', 'put', {id: 'wasm', bytes: wasm});
        await saveModel(store, model);
        await store('models', 'put', record);
      } catch (saveError) {
        await deleteModels(store);
        if (saveError && saveError.name === 'QuotaExceededError') throw Error('Not enough free storage on this device to save the context model.');
        throw saveError;
      }
      meta = record; enabled = true; saveSetting(STORAGE_KEY, 'on');
      if (navigator.storage && navigator.storage.persist) { try { navigator.storage.persist().catch(function () {}); } catch (e) {} }
      phase = 'ready'; progress = {done: totalBytes, total: totalBytes}; error = ''; notify();
      abortController = null;
      ensureSession().catch(function () {});
    } catch (e) {
      const wasCancel = cancelled() || /Download cancelled/.test((e && e.message) || '');
      abortController = null;
      if (!wasCancel) { try { await deleteModels(store); } catch (ignored) {} }
      phase = meta ? 'ready' : 'off';
      if (wasCancel) { error = ''; notify(); throw Error('Download cancelled.'); }
      error = (e && e.message) || String(e); notify(); throw e;
    }
  }

  function cancelDownload() {
    if (phase !== 'downloading' || !abortController) return;
    try { abortController.abort(); } catch (e) {}
  }

  async function remove() {
    cancelDownload();
    await releaseSession();
    try { await deleteModels(store); } catch (e) {}
    meta = null; enabled = false; error = ''; retryAfter = 0; lastError = null;
    phase = 'off'; progress = {done: 0, total: totalBytes};
    saveSetting(STORAGE_KEY, 'off');
    notify();
  }

  function setEnabled(on) {
    if (on && !meta) return;
    enabled = !!on;
    saveSetting(STORAGE_KEY, enabled ? 'on' : 'off');
    if (!enabled) {
      releaseSession().then(() => notify(), () => notify());
    } else {
      notify();
      if (meta && phase === 'ready' && supported() && !memoryIssue()) ensureSession().catch(function () {});
    }
  }

  function eligible() {
    if (testRanker) return true;
    if (!meta || !enabled || !supported()) return false;
    return phase === 'ready' || phase === 'loading' || phase === 'loaded';
  }

  async function disambiguate(senses, marked, options) {
    const list = (senses || []).map(s => String(s).replace(/\s+/g, ' ').trim());
    if (list.length < 2 || !marked) return null;
    if (testRanker) {
      try { const ranked = await testRanker(list.slice(), String(marked)); return Array.isArray(ranked) && ranked.length === list.length ? ranked : null; } catch (e) { return null; }
    }
    if (!format) return null;
    marked = String(marked).replace(/\s+/g, ' ').trim();
    if (!marked || marked.indexOf('*') < 0) return null;
    if (/\[(?:MASK|CLS|SEP|PAD|UNK|unused\d+)\]/.test(marked) || marked.indexOf(format.separator) >= 0) return null;
    if (!looksEnglish(marked.replace(/\*/g, ' '))) return null;
    try { await ensureSession(); } catch (e) { return null; }
    const active = session, tok = tokenizer, mask = maskId, ort = ortRef;
    if (!active || !tok || !ort || mask < 0) return null;
    if (typeof BigInt !== 'function' || typeof BigInt64Array === 'undefined') return null;
    const limits = Object.assign({}, WSD_LIMITS, options || {});
    // Unique, clean, safe senses keep their original positions.
    const valid = [];
    for (let i = 0; i < list.length; i++) {
      const text = list[i];
      if (!text || UNSAFE.test(text) || text.indexOf(format.mask_token) >= 0 || text.indexOf(format.separator) >= 0) continue;
      valid.push({index: i, text});
    }
    if (valid.length < 2) return null;
    const pool = valid.slice(0, limits.maxCandidates).map(v => v.text);
    let used = 0, ids = null, maskPos = -1;
    for (let count = pool.length; count >= 2; count--) {
      const prompt = buildWsdPrompt(marked, pool, format, count);
      if (prompt.length > limits.maxPromptChars) continue;
      let encoded;
      try { encoded = tok.encode(prompt).ids; } catch (e) { return null; }
      if (!encoded || encoded.length > format.max_length) continue;
      let position = -1, masks = 0;
      for (let i = 0; i < encoded.length; i++) if (encoded[i] === mask) { masks++; position = i; }
      if (masks !== 1) return null;
      used = count; ids = encoded; maskPos = position; break;
    }
    if (!ids || used < 2) return null;
    let logits = null;
    try {
      const tensor = ort.Tensor;
      const input = new BigInt64Array(ids.length);
      for (let i = 0; i < ids.length; i++) input[i] = BigInt(ids[i]);
      const attention = new BigInt64Array(ids.length);
      attention.fill(BigInt(1));
      const output = await active.run({
        input_ids: new tensor('int64', input, [1, ids.length]),
        attention_mask: new tensor('int64', attention, [1, ids.length]),
        prediction_positions: new tensor('int64', BigInt64Array.of(BigInt(maskPos)), [1])
      });
      const result = output && output.logits, data = result && result.data;
      if (data && data.length >= LOGIT_COUNT) { logits = new Array(LOGIT_COUNT); for (let i = 0; i < LOGIT_COUNT; i++) logits[i] = data[i]; }
      try { if (result && result.dispose) result.dispose(); } catch (e) {}
    } catch (e) { return null; }
    const ranked = rankByLogits(logits, used, format);
    if (!ranked) return null;
    const out = [], taken = new Set();
    for (const position of ranked.order) { const v = valid[position]; out.push(v.text); taken.add(v.index); }
    for (let i = 0; i < valid.length && out.length < list.length; i++) if (!taken.has(valid[i].index)) { out.push(valid[i].text); taken.add(valid[i].index); }
    for (let i = 0; i < list.length && out.length < list.length; i++) if (!taken.has(i)) out.push(list[i]);
    return out;
  }

  function state() {
    return {
      phase, enabled, eligible: eligible(), error: error || '', hasModel: !!meta, supported: supported(), android: !!window.AndroidLibrary, initialized,
      issue: memoryIssue(), lowMemory: lowMemoryWarning(), loaded: !!session, ready: !!session,
      progress: {done: progress.done, total: progress.total}, modelBytes: WSD_MODEL.bytes, runtimeBytes: WSD_RUNTIME.bytes,
      totalMB: Math.round(totalBytes / 1048576), modelMB, runtimeMB, canRetry: Date.now() >= retryAfter && !loadingPromise
    };
  }

  return {
    init, state, eligible, ensureSession, disambiguate, startDownload, cancelDownload, remove, setEnabled,
    sessionReady: () => !!session || !!testRanker,
    // test hooks
    setTestRanker(fn) { testRanker = typeof fn === 'function' ? fn : null; if (testRanker) { phase = 'loaded'; } else if (phase === 'loaded' && !session) phase = meta ? 'ready' : 'off'; notify(); },
    // pure helpers, handy for tests and debugging
    contextFromRange, contextFromText, contextFromSpan, rankByLogits, looksEnglish, buildWsdPrompt, format
  };
}
