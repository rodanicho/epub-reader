import {epub} from './files.js';
import {
  state, $, $$, el, store, toast, base64FromBytes, bytesFromBase64,
  idbBooks, idbSet, idbDel, isMobile
} from './state.js';

export const SAMPLE_ID = 'sample-alice';
const BLOCK = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|SECTION|ARTICLE|TD|TH|TR|FIGURE|FIGCAPTION|PRE|BR|HR|HEADER|FOOTER)$/;
const numerals = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
export function roman(number) {
  let out = '';
  numerals.forEach(pair => {
    while (number >= pair[0]) { out += pair[1]; number -= pair[0]; }
  });
  return out;
}
export function sampleBook() {
  const chapters = assets.alice.map(chapter => ({title: chapter.title}));
  return {
    id: SAMPLE_ID, name: 'alice.epub', title: 'Alice’s Adventures in Wonderland',
    author: 'Lewis Carroll', cover: assets.rabbit, chapters,
    render(index) {
      const chapter = assets.alice[index];
      const fragment = document.createDocumentFragment();
      const head = el('header');
      head.appendChild(el('p', 'number', 'Chapter ' + roman(index + 1)));
      head.appendChild(el('h1', null, chapter.title));
      fragment.appendChild(head);
      const body = el('div');
      const paragraph = (text, cls) => {
        const p = el('p', cls);
        const parts = text.split(/_([^_]+)_/g);
        parts.forEach((part, i) => {
          if (!part) return;
          p.appendChild(i % 2 ? el('em', null, part) : document.createTextNode(part));
        });
        return p;
      };
      chapter.paras.forEach((text, i) => body.appendChild(paragraph(text, i === 0 ? 'lead' : null)));
      if (index === 0) {
        const image = new Image();
        image.className = 'rabbit';
        image.src = assets.rabbit;
        image.alt = 'The White Rabbit, by John Tenniel';
        body.insertBefore(image, body.firstChild);
      }
      fragment.appendChild(body);
      return fragment;
    }
  };
}

export async function libraryItems() {
  let items = [];
  try { items = await idbBooks(); } catch (e) { /* fall back below */ }
  const local = store.get('books', []);
  for (let i = 0; i < local.length; i++) {
    const item = local[i];
    if (item && item.id && !items.some(other => other.id === item.id)) items.push(item);
  }
  return items.filter(item => item && item.id).sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
}
export async function rememberBook(book, bytes) {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const item = {
    id: book.id, name: book.name || book.title, title: book.title, author: book.author || '',
    cover: book.cover || '', bytes: copy, savedAt: Date.now()
  };
  try { await idbSet('book:' + book.id, item); return true; }
  catch (e) {
    if (bytes.length > 3.5 * 1024 * 1024) return false;
    const list = store.get('books', []).filter(old => old.id !== book.id);
    list.push({id: item.id, name: item.name, title: item.title, author: item.author, cover: item.cover, data: base64FromBytes(bytes), savedAt: Date.now()});
    while (list.length > 4) list.shift();
    return store.set('books', list);
  }
}
export async function removeBook(id) {
  try { await idbDel('book:' + id); } catch (e) { /* ignore */ }
  store.set('books', store.get('books', []).filter(item => item.id !== id));
}
export function adopt(book, options) {
  options = options || {};
  if (state.book && state.book.dispose) {
    try { state.book.dispose(); } catch (e) { /* ignore */ }
  }
  state.book = book;
  state.chapter = 0;
  state.positions = {};
  state.texts = null;
  state.bookmarks = (store.get('marks', {}) || {})[book.id] || [];
  state.tab = 'contents';
  $('#cover').textContent = '';
  if (book.cover) {
    const image = new Image();
    image.src = book.cover;
    image.alt = '';
    if (book.id === SAMPLE_ID) { image.style.objectFit = 'contain'; image.style.padding = '3px'; }
    $('#cover').appendChild(image);
    $('#cover').style.background = '#f1e6d2';
  } else {
    $('#cover').innerHTML = assets.icons['book-open'];
  }
  $('#title').textContent = book.title;
  $('#author').textContent = book.author || '';
  $('#running').textContent = book.title;
  document.title = book.title + ' — epub-reader';
  const progress = (store.get('progress', {}) || {})[book.id] || {chapter: 0, ratio: 0};
  const chapter = Math.max(0, Math.min(book.chapters.length - 1, progress.chapter || 0));
  state.positions[chapter] = progress.ratio || 0;
  renderSidebar();
  showChapter(chapter, progress.ratio || 0);
  store.set('last', book.id);
  if (options.remember && options.bytes) {
    rememberBook(book, options.bytes).then(saved => {
      if (!saved) toast('Book opened, but it could not be added to the library.', 4000);
      else state.library = null;
    });
  }
  document.dispatchEvent(new CustomEvent('bookchange'));
}
export function showChapter(index, ratio) {
  const book = state.book;
  if (!book) return;
  index = Math.max(0, Math.min(book.chapters.length - 1, index));
  state.chapter = index;
  let fragment;
  try { fragment = book.render(index, true); }
  catch (e) {
    $('#page').textContent = 'This section could not be displayed.';
    toast('This section could not be displayed.', 4000);
    return;
  }
  const page = $('#page');
  page.textContent = '';
  page.appendChild(fragment);
  $('#chapter').textContent = (index + 1) + ' / ' + book.chapters.length;
  $('#prev').disabled = index === 0;
  $('#next').disabled = index === book.chapters.length - 1;
  state.userMoved = false;
  renderSidebar();
  restoreRatio(typeof ratio === 'number' ? ratio : (state.positions[index] || 0));
  updateProgressUI();
  updateBookmarkButton();
  closeSidebar();
  document.dispatchEvent(new CustomEvent('chapterchange'));
}
let restoreToken = 0;
export function userMoved() {
  state.userMoved = true;
  restoreToken++;
}
function restoreRatio(ratio) {
  const scroll = $('#scroll');
  const token = ++restoreToken;
  state.restoring = true;
  const apply = () => {
    if (token !== restoreToken) return;
    const max = Math.max(0, scroll.scrollHeight - scroll.clientHeight);
    scroll.scrollTop = Math.max(0, Math.min(1, ratio)) * max;
  };
  apply();
  requestAnimationFrame(() => { apply(); requestAnimationFrame(apply); });
  setTimeout(() => { apply(); state.restoring = false; }, 260);
  Array.prototype.forEach.call(pageImages(), image => {
    if (image.complete || image.dataset.bound) return;
    image.dataset.bound = '1';
    image.addEventListener('load', () => {
      if (!state.userMoved) restoreRatio(currentRatio());
    });
  });
}
function pageImages() { return document.querySelectorAll('#page img'); }
export function currentRatio() {
  const scroll = $('#scroll');
  const max = scroll.scrollHeight - scroll.clientHeight;
  return max > 0 ? Math.max(0, Math.min(1, scroll.scrollTop / max)) : 0;
}
let saveTimer;
export function onScroll() {
  if (!state.book) return;
  const ratio = currentRatio();
  state.positions[state.chapter] = ratio;
  updateProgressUI();
  updateBookmarkButton();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProgress, 450);
}
export function saveProgress() {
  if (!state.book) return;
  const all = store.get('progress', {}) || {};
  all[state.book.id] = {chapter: state.chapter, ratio: currentRatio()};
  store.set('progress', all);
  store.set('last', state.book.id);
}
export function updateProgressUI() {
  const book = state.book;
  if (!book) return;
  const ratio = currentRatio();
  const overall = (state.chapter + ratio) / book.chapters.length;
  const slider = $('#progress');
  if (!state.dragging) slider.value = Math.round(overall * 1000);
  $('#percent').textContent = Math.round(overall * 100) + '%';
}
export function jumpTo(value) {
  const book = state.book;
  if (!book) return;
  const target = Math.max(0, Math.min(1, value)) * book.chapters.length;
  const chapter = Math.min(book.chapters.length - 1, Math.floor(target));
  showChapter(chapter, Math.max(0, target - chapter));
}
export function step(delta) {
  if (!state.book) return;
  showChapter(state.chapter + delta, 0);
}
export function renderSidebar() {
  const book = state.book;
  if (!book) return;
  $('#contents').classList.toggle('active', state.tab === 'contents');
  $('#marks').classList.toggle('active', state.tab === 'marks');
  const box = $('#chapters');
  box.textContent = '';
  if (state.tab === 'contents') {
    let active = null;
    book.chapters.forEach((chapter, index) => {
      const button = el('button', 'chapter');
      if (index === state.chapter) { button.className = 'chapter active'; active = button; }
      button.appendChild(el('b', null, String(index + 1)));
      button.appendChild(el('span', null, chapter.title));
      button.addEventListener('click', () => {
        showChapter(index, state.positions[index] || 0);
        closeSidebar();
      });
      box.appendChild(button);
    });
    if (active) requestAnimationFrame(() => {
      try { active.scrollIntoView({block: 'nearest'}); } catch (e) { /* ignore */ }
    });
  } else {
    if (!state.bookmarks.length) {
      const empty = el('div', 'empty');
      empty.innerHTML = assets.icons.bookmark;
      empty.appendChild(el('p', null, 'No bookmarks yet. Use the bookmark button in the toolbar to mark your place.'));
      box.appendChild(empty);
    } else {
      state.bookmarks.slice().sort((a, b) => a.chapter - b.chapter || a.ratio - b.ratio).forEach(mark => {
        const row = el('div', 'bookrow');
        const meta = el('button', 'meta');
        meta.appendChild(el('strong', null, book.chapters[mark.chapter].title));
        meta.appendChild(el('small', null, (mark.text || 'Page ' + Math.round(mark.ratio * 100) + '%').slice(0, 120)));
        meta.addEventListener('click', () => { showChapter(mark.chapter, mark.ratio); closeSidebar(); });
        const del = el('button', 'del');
        del.innerHTML = assets.icons['trash-2'];
        del.title = 'Remove bookmark';
        del.addEventListener('click', () => {
          state.bookmarks = state.bookmarks.filter(other => other !== mark);
          saveMarks();
          renderSidebar();
          updateBookmarkButton();
        });
        row.appendChild(meta);
        row.appendChild(del);
        box.appendChild(row);
      });
    }
  }
}
export function closeSidebar() {
  if (isMobile()) document.body.classList.remove('expanded');
}
export function toggleSidebar() {
  document.body.classList.toggle('expanded');
}
export function visibleSnippet() {
  const top = $('#scroll').getBoundingClientRect().top;
  const nodes = document.querySelectorAll('#page p:not(.number), #page h1, #page h2, #page h3, #page li, #page blockquote');
  for (let i = 0; i < nodes.length; i++) {
    const rect = nodes[i].getBoundingClientRect();
    if (rect.bottom > top + 8 && rect.top < window.innerHeight - 70) {
      return (nodes[i].textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    }
  }
  return '';
}
export function toggleBookmark() {
  if (!state.book) return;
  const ratio = currentRatio();
  const existing = state.bookmarks.find(mark => mark.chapter === state.chapter && Math.abs(mark.ratio - ratio) < 0.025);
  if (existing) {
    state.bookmarks = state.bookmarks.filter(mark => mark !== existing);
    toast('Bookmark removed');
  } else {
    state.bookmarks.push({chapter: state.chapter, ratio, text: visibleSnippet(), at: Date.now()});
    toast('Bookmark added');
  }
  saveMarks();
  updateBookmarkButton();
  if (state.tab === 'marks') renderSidebar();
}
export function saveMarks() {
  if (!state.book) return;
  const all = store.get('marks', {}) || {};
  all[state.book.id] = state.bookmarks.slice(-300);
  store.set('marks', all);
}
export function updateBookmarkButton() {
  if (!state.book) return;
  const ratio = currentRatio();
  const active = state.bookmarks.some(mark => mark.chapter === state.chapter && Math.abs(mark.ratio - ratio) < 0.025);
  $('#bookmark').classList.toggle('active', active);
}
export function plainText(fragment) {
  const box = document.createElement('div');
  box.appendChild(fragment);
  let out = '';
  (function walk(node) {
    if (node.nodeType === 3) { out += node.nodeValue; return; }
    if (node.nodeType !== 1) return;
    const block = BLOCK.test(node.nodeName);
    if (block) out += ' ';
    for (let child = node.firstChild; child; child = child.nextSibling) walk(child);
    if (block) out += ' ';
  })(box);
  return out.replace(/\s+/g, ' ').trim();
}
export function ensureTexts() {
  if (state.texts) return Promise.resolve(state.texts);
  return new Promise(resolve => {
    const texts = [];
    let index = 0;
    const book = state.book;
    const step = () => {
      const end = Math.min(book.chapters.length, index + 4);
      for (; index < end; index++) {
        let text = '';
        try { text = plainText(book.render(index, false)); } catch (e) { /* skip */ }
        texts.push(text);
      }
      if (index < book.chapters.length) setTimeout(step, 0);
      else { state.texts = texts; resolve(texts); }
    };
    step();
  });
}
export async function searchBook(query) {
  const needle = String(query || '').trim();
  if (needle.length < 2) return [];
  const texts = await ensureTexts();
  const lower = needle.toLowerCase();
  const out = [];
  for (let chapter = 0; chapter < texts.length && out.length < 80; chapter++) {
    const hay = texts[chapter].toLowerCase();
    let from = 0;
    while (out.length < 80) {
      const at = hay.indexOf(lower, from);
      if (at < 0) break;
      out.push({
        chapter, at,
        snippet: texts[chapter].slice(Math.max(0, at - 55), at + needle.length + 75)
      });
      from = at + lower.length;
    }
  }
  return out;
}
export function findInPage(query) {
  const needle = String(query || '').toLowerCase();
  if (!needle) return;
  const walker = document.createTreeWalker($('#page'), NodeFilter.SHOW_TEXT, null, false);
  let node, found = null;
  while ((node = walker.nextNode())) {
    if (!node.nodeValue) continue;
    const at = node.nodeValue.toLowerCase().indexOf(needle);
    if (at >= 0) { found = {node, at}; break; }
  }
  if (!found) { toast('No match on this page'); return; }
  const range = document.createRange();
  range.setStart(found.node, found.at);
  range.setEnd(found.node, found.at + needle.length);
  const mark = document.createElement('mark');
  mark.className = 'found';
  try { range.surroundContents(mark); }
  catch (e) { mark.appendChild(range.extractContents()); range.insertNode(mark); }
  try { mark.scrollIntoView({block: 'center', behavior: 'smooth'}); }
  catch (e) { mark.scrollIntoView(); }
  setTimeout(() => {
    const parent = mark.parentNode;
    if (!parent) return;
    parent.replaceChild(document.createTextNode(mark.textContent), mark);
    parent.normalize();
  }, 4000);
}
export async function openStored(item) {
  const bytes = item.bytes ? new Uint8Array(item.bytes) : bytesFromBase64(item.data || '');
  const book = epub(bytes, item.name || item.title);
  book.id = item.id;
  book.name = item.name || item.title;
  adopt(book, {bytes, remember: false});
  return book;
}
export function openBytes(bytes, name, remember) {
  const book = epub(bytes, name);
  let hash = 2166136261;
  const count = Math.min(bytes.length, 65536);
  for (let i = 0; i < count; i++) hash = Math.imul(hash ^ bytes[i], 16777619) >>> 0;
  book.id = 'b' + hash.toString(36) + '-' + bytes.length.toString(36);
  book.name = name;
  adopt(book, {bytes, remember: remember !== false});
  return book;
}
