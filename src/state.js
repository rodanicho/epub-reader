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
  library: [], texts: null, settings: null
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
const defaults = {theme: 'paper', size: 19, leading: 1.72, font: 'serif', width: 710};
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
export function isMobile() { return window.innerWidth <= 900; }
