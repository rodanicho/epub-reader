import {bundled, normalize, candidates} from './files.js';

export const $ = s => document.querySelector(s);
export const $$ = s => Array.prototype.slice.call(document.querySelectorAll(s));
export const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};
export const state = {
  book: null, chapter: 0, positions: {}, bookmarks: [], tab: 'contents',
  dict: null, dictKeys: null, customDict: null, recent: [], library: [],
  texts: null, settings: null, meaningToken: 0
};
export const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('epub-reader.' + key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('epub-reader.' + key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
};
const defaults = {theme: 'paper', size: 19, leading: 1.72, font: 'serif', width: 710, lookup: true};
export function loadSettings() {
  const saved = store.get('settings', null);
  state.settings = Object.assign({}, defaults, saved || {});
  if (!saved && window.innerWidth > 900) state.settings.size = 20;
  applySettings();
}
export function saveSettings() {
  store.set('settings', state.settings);
  applySettings();
}
export function applySettings() {
  const s = state.settings || defaults;
  document.body.classList.toggle('dark', s.theme === 'dark');
  document.body.classList.toggle('white', s.theme === 'white');
  document.body.classList.toggle('sans', s.font === 'sans');
  const page = $('#page');
  if (page) {
    page.style.setProperty('--reading-size', s.size + 'px');
    page.style.setProperty('--reading-leading', s.leading);
    page.style.setProperty('--reading-width', s.width + 'px');
  }
}
export function injectIcons(root) {
  const scope = root || document;
  Array.prototype.forEach.call(scope.querySelectorAll('[data-icon]'), node => {
    const svg = assets.icons[node.getAttribute('data-icon')];
    if (svg) node.innerHTML = svg;
  });
}
let toastTimer;
export function toast(message, ms) {
  const node = $('#toast');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { node.hidden = true; }, ms || 2600);
}
export function dialog(title, build) {
  $('#dialog h2').textContent = title;
  const box = $('#controls');
  box.textContent = '';
  build(box);
  $('#overlay').hidden = false;
  try { $('#close').focus({preventScroll: true}); } catch (e) { $('#close').focus(); }
}
export function closeDialog() { $('#overlay').hidden = true; }
export function dialogOpen() { return !$('#overlay').hidden; }

let dbPromise;
export function idb() {
  if (!window.indexedDB) return Promise.reject(new Error('Storage is not available here.'));
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    let req;
    try { req = indexedDB.open('epub-reader', 1); } catch (e) { reject(e); return; }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Storage is not available here.'));
    req.onblocked = () => reject(new Error('Storage is busy in another tab.'));
  });
  return dbPromise;
}
export async function idbGet(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const req = db.transaction('kv').objectStore('kv').get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function idbSet(key, value) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').put(value, key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
export async function idbDel(key) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('kv', 'readwrite');
    tx.objectStore('kv').delete(key);
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
  });
}
export async function idbBooks() {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const out = [];
    const req = db.transaction('kv').objectStore('kv').openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return resolve(out);
      if (String(cursor.key).indexOf('book:') === 0) out.push(cursor.value);
      cursor.continue();
    };
    req.onerror = () => reject(req.error);
  });
}
export function bytesFromBase64(text) {
  const binary = atob(String(text).replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
export function base64FromBytes(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}
let dictPromise;
export function ensureDict() {
  if (state.dict) return Promise.resolve(state.dict);
  if (dictPromise) return dictPromise;
  dictPromise = new Promise((resolve, reject) => {
    setTimeout(() => {
      try {
        const words = bundled(document.getElementById('words').textContent.trim());
        state.dict = {name: 'Wiktionary (English)', words, count: Object.keys(words).length};
        resolve(state.dict);
      } catch (e) { dictPromise = null; reject(e); }
    }, 30);
  });
  return dictPromise;
}
export function activeDict() { return state.customDict || state.dict; }
export function setDictionary(custom) {
  state.customDict = custom || null;
  state.dictKeys = null;
}
export function lookup(word) {
  const dict = activeDict();
  if (!dict) return null;
  const query = normalize(word);
  if (!query) return null;
  const tries = candidates(query);
  for (let i = 0; i < tries.length; i++) {
    if (dict.words[tries[i]]) return {word: tries[i], def: dict.words[tries[i]]};
  }
  if (query.indexOf('-') > 0) {
    const parts = query.split('-');
    for (let i = 0; i < parts.length; i++) {
      const options = candidates(parts[i]);
      for (let j = 0; j < options.length; j++) {
        if (dict.words[options[j]]) return {word: options[j], def: dict.words[options[j]]};
      }
    }
  }
  return null;
}
export function dictSuggest(query, limit) {
  const dict = activeDict();
  if (!dict) return [];
  const q = normalize(query);
  if (!q) return [];
  const keys = state.dictKeys || (state.dictKeys = Object.keys(dict.words));
  const exact = [], start = [], near = [];
  limit = limit || 8;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === q) { exact.push(key); continue; }
    if (key.indexOf(q) === 0) {
      start.push(key);
      if (start.length >= limit) break;
    } else if (q.length >= 3 && near.length < limit && key.indexOf(q.slice(0, 3)) === 0 && Math.abs(key.length - q.length) < 4) {
      near.push(key);
    }
  }
  return exact.concat(start, near).slice(0, limit);
}
export function searchDict(query, limit) {
  const dict = activeDict();
  if (!dict) return [];
  const q = normalize(query);
  if (!q) return [];
  const keys = state.dictKeys || (state.dictKeys = Object.keys(dict.words));
  const exact = [], start = [], inside = [];
  limit = limit || 12;
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (key === q) exact.push(key);
    else if (key.indexOf(q) === 0) { start.push(key); if (start.length >= limit) break; }
    else if (inside.length < 5 && key.indexOf(q) > 0) inside.push(key);
  }
  return exact.concat(start, inside).slice(0, limit);
}
export function formatDef(text) {
  return String(text)
    .replace(/\r/g, '')
    .replace(/([.;:])\s+(\d{1,2}\.\s)/g, '$1\n$2')
    .replace(/\s+Syn\.\s+--/g, '\nSyn. --')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
export function isMobile() { return window.innerWidth <= 900; }
