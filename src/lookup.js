import {readFile, dictionary} from './files.js';
import {
  state, $, el, dialog, closeDialog, dialogOpen, toast, activeDict, setDictionary,
  ensureDict, lookup, dictSuggest, searchDict, formatDef, store, idbGet, idbSet, idbDel
} from './state.js';

let meaningRect = null;
let selectionTimer;
export function closeMeaning() {
  state.meaningToken++;
  const box = $('#meaning');
  if (!box.hidden) { box.hidden = true; box.textContent = ''; }
}
function copyText(text) {
  const fallback = () => {
    const area = el('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); toast('Copied'); }
    catch (e) { toast('Could not copy'); }
    document.body.removeChild(area);
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast('Copied'), fallback);
  } else fallback();
}
function speak(text) {
  try {
    if (!window.speechSynthesis) throw new Error('no speech');
    speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'en-US';
    utterance.rate = .9;
    speechSynthesis.speak(utterance);
  } catch (e) { toast('Speech is not available on this device.'); }
}
function place(rect) {
  const box = $('#meaning');
  rect = rect || meaningRect;
  if (!rect) return;
  box.hidden = false;
  box.style.visibility = 'hidden';
  box.style.width = Math.min(370, window.innerWidth - 20) + 'px';
  box.style.left = '10px';
  box.style.top = '10px';
  const width = box.offsetWidth, height = box.offsetHeight, margin = 10;
  let left = rect.left + rect.width / 2 - width / 2;
  left = Math.max(margin, Math.min(left, window.innerWidth - width - margin));
  let top = rect.bottom + 9;
  if (top + height > window.innerHeight - margin) top = rect.top - height - 9;
  if (top < margin) top = margin;
  if (top + height > window.innerHeight - margin) top = Math.max(margin, window.innerHeight - height - margin);
  box.style.left = left + 'px';
  box.style.top = top + 'px';
  box.style.visibility = '';
}
function renderMeaning(data) {
  const box = $('#meaning');
  box.textContent = '';
  const head = el('div', 'headline');
  head.appendChild(el('span', null, data.dict ? data.dict.name : 'Dictionary'));
  const close = el('button', 'close');
  close.innerHTML = assets.icons.x;
  close.title = 'Close';
  close.addEventListener('click', closeMeaning);
  head.appendChild(close);
  box.appendChild(head);
  if (data.loading) { box.appendChild(el('div', 'loader', 'Looking up…')); return; }
  if (data.error) { box.appendChild(el('p', null, data.error)); return; }
  if (!data.entries || !data.entries.length) {
    const missing = data.missing && data.missing.length ? data.missing[0] : '';
    box.appendChild(el('p', null, 'No entry for “' + missing + '”.'));
    const suggestions = dictSuggest(missing, 6);
    if (suggestions.length) {
      box.appendChild(el('p', 'dictnote', 'Did you mean…'));
      const chips = el('div', 'chips');
      suggestions.forEach(word => {
        const button = el('button', null, word);
        button.addEventListener('click', () => showMeaning(word, meaningRect));
        chips.appendChild(button);
      });
      box.appendChild(chips);
    }
    return;
  }
  data.entries.forEach(entry => {
    const wrap = el('div', 'entry');
    wrap.appendChild(el('h3', null, entry.word));
    let text = formatDef(entry.def);
    if (text.length > 2400) text = text.slice(0, 2400) + '…';
    wrap.appendChild(el('p', 'def', text));
    const actions = el('div', 'actions');
    const menuButton = el('button', null, 'More');
    const menu = el('div', 'menu');
    menu.hidden = true;
    menu.classList.add('menu-popup');

    const speakButton = el('button', null, 'Speak');
    speakButton.addEventListener('click', () => speak(entry.word));
    const copyButton = el('button', null, 'Copy');
    copyButton.addEventListener('click', () => copyText(entry.word + ': ' + entry.def));
    const fullButton = el('button', null, 'Full entry');
    fullButton.addEventListener('click', () => openDictionary(entry.word));

    menu.appendChild(speakButton);
    menu.appendChild(copyButton);
    menu.appendChild(fullButton);

    menuButton.addEventListener('click', (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
    });

    document.addEventListener('click', () => menu.hidden = true);

    actions.appendChild(menuButton);
    actions.appendChild(menu);
    wrap.appendChild(actions);
    box.appendChild(wrap);
  });
  if (data.missing && data.missing.length) {
    box.appendChild(el('p', 'dictnote', 'No entry for ' + data.missing.join(', ') + '.'));
  }
  const source = el('div', 'source');
  source.innerHTML = assets.icons['book-a'];
  source.appendChild(el('span', null, (data.dict ? data.dict.name : '') + ' · offline'));
  box.appendChild(source);
}
export function showMeaning(text, rect) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200).split(' ').filter(Boolean);
  if (!words.length) return;
  const unique = [];
  words.forEach(word => {
    const clean = word.replace(/^[\s.,!?“”"'()[\]{}:;—…«»]+|[\s.,!?“”"'()[\]{}:;—…«»]+$/g, '');
    if (clean && !unique.some(other => other.toLowerCase() === clean.toLowerCase())) unique.push(clean);
  });
  if (!unique.length) return;
  const picked = unique.slice(0, 3);
  meaningRect = rect;
  state.meaningRect = rect;
  const token = ++state.meaningToken;
  const box = $('#meaning');
  box.hidden = false;
  box.style.visibility = 'hidden';
  renderMeaning({loading: true, dict: activeDict()});
  place(rect);
  box.style.visibility = '';
  const finish = dict => {
    if (token !== state.meaningToken) return;
    const entries = [], missing = [];
    picked.forEach(word => {
      const hit = lookup(word);
      if (hit && !entries.some(entry => entry.word === hit.word)) entries.push(hit);
      else if (!hit) missing.push(word);
    });
    renderMeaning({entries, missing, dict});
    place(rect);
    if (entries.length) {
      state.recent = entries.map(entry => entry.word).concat(state.recent)
        .filter((word, index, all) => all.indexOf(word) === index).slice(0, 20);
      store.set('recent', state.recent);
    }
  };
  if (activeDict()) finish(activeDict());
  else ensureDict().then(finish).catch(() => {
    if (token === state.meaningToken) { renderMeaning({error: 'The dictionary could not be loaded.'}); place(rect); }
  });
}
function checkSelection() {
  if (!state.settings || !state.settings.lookup) return;
  if (dialogOpen()) return;
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return;
  const range = selection.getRangeAt(0);
  const page = $('#page');
  if (!page.contains(range.commonAncestorContainer)) return;
  const text = selection.toString().replace(/\s+/g, ' ').trim();
  if (!text) return;
  let rect = range.getBoundingClientRect();
  if ((!rect || (!rect.width && !rect.height)) && range.getClientRects().length) {
    const rects = range.getClientRects();
    rect = rects[rects.length - 1];
  }
  if (!rect) return;
  showMeaning(text, rect);
}

function showEntry(word) {
  const hit = lookup(word);
  if (!hit) { dictionaryProblem('Dictionary', 'No entry for “' + word + '”.'); return; }
  dialog('Dictionary', box => {
    const back = el('button', 'wide');
    back.innerHTML = assets.icons['chevron-left'] + '<span>All words</span>';
    back.addEventListener('click', () => paintDictionary(''));
    box.appendChild(back);
    const entry = el('div', 'entry');
    entry.appendChild(el('h3', null, hit.word));
    entry.appendChild(el('p', 'def', formatDef(hit.def)));
    const actions = el('div', 'actions');
    const speakButton = el('button', null, 'Speak');
    speakButton.addEventListener('click', () => speak(hit.word));
    const copyButton = el('button', null, 'Copy');
    copyButton.addEventListener('click', () => copyText(hit.word + ': ' + hit.def));
    actions.appendChild(speakButton);
    actions.appendChild(copyButton);
    entry.appendChild(actions);
    box.appendChild(entry);
    const source = el('p', 'dictnote', (activeDict() ? activeDict().name : '') + ' · offline definition');
    box.appendChild(source);
  });
}
function dictionaryProblem(title, message) {
  dialog(title, box => {
    box.appendChild(el('p', null, message));
    const close = el('button', 'primary', 'Close');
    close.addEventListener('click', closeDialog);
    box.appendChild(close);
  });
}
export function openDictionary(word) {
  if (word && lookup(word)) { showEntry(word); return; }
  paintDictionary(word || '');
}
function paintDictionary(query) {
  state.dictQuery = query || '';
  dialog('Dictionary', box => {
    const status = el('div');
    box.appendChild(status);
    const search = el('input');
    search.type = 'search';
    search.placeholder = 'Look up a word…';
    search.value = query || '';
    search.setAttribute('autocomplete', 'off');
    box.appendChild(search);
    const results = el('div', 'results');
    box.appendChild(results);
    const note = el('p', 'dictnote', 'The built-in dictionary is available offline. To add another, import a StarDict .zip or select its .ifo, .idx and .dict files together. JSON and TSV are also accepted.');
    box.appendChild(note);
    const licenses = el('button', 'wide', 'Licenses & sources');
    licenses.addEventListener('click', () => dialog('Licenses & sources', inner => {
      const back = el('button', 'wide');
      back.innerHTML = assets.icons['chevron-left'] + '<span>Back to dictionary</span>';
      back.addEventListener('click', () => paintDictionary(state.dictQuery || ''));
      inner.appendChild(back);
      const pre = el('pre');
      pre.textContent = assets.licenses;
      inner.appendChild(pre);
    }));
    box.appendChild(licenses);
    const drawStatus = () => {
      status.textContent = '';
      const current = activeDict();
      const row = el('div', 'row');
      const info = el('span');
      info.appendChild(el('b', null, current ? current.name : 'Loading dictionary…'));
      info.appendChild(el('small', null, current ? current.count.toLocaleString() + ' entries · ' + (state.customDict ? 'imported' : 'built in') : 'One moment'));
      row.appendChild(info);
      const actions = el('div');
      const importer = el('button', null, 'Import…');
      importer.addEventListener('click', () => $('#dict').click());
      actions.appendChild(importer);
      if (state.customDict) {
        const builtin = el('button', null, 'Built-in');
        builtin.addEventListener('click', () => {
          setDictionary(null);
          store.set('dictChoice', 'bundled');
          idbDel('dictionary').catch(() => {});
          drawStatus();
          drawResults();
          ensureDict().then(() => { drawStatus(); drawResults(); }).catch(() => {});
          toast('Using the built-in dictionary');
        });
        actions.appendChild(builtin);
      }
      row.appendChild(actions);
      status.appendChild(row);
    };
    const drawResults = () => {
      results.textContent = '';
      if (!activeDict()) {
        results.appendChild(el('div', 'loader', 'Loading dictionary…'));
        return;
      }
      const text = search.value.trim();
      if (!text) {
        if (state.recent.length) {
          results.appendChild(el('p', 'dictnote', 'Recent words'));
          const chips = el('div', 'chips');
          state.recent.slice(0, 12).forEach(word => {
            const button = el('button', null, word);
            button.addEventListener('click', () => { search.value = word; drawResults(); });
            chips.appendChild(button);
          });
          results.appendChild(chips);
        } else {
          results.appendChild(el('p', 'dictnote', 'Try a word:'));
          const chips = el('div', 'chips');
          ['garden', 'curiosity', 'remarkable', 'tyrannical'].forEach(word => {
            const button = el('button', null, word);
            button.addEventListener('click', () => { search.value = word; drawResults(); });
            chips.appendChild(button);
          });
          results.appendChild(chips);
        }
        return;
      }
      const found = searchDict(text, 12);
      if (!found.length) {
        results.appendChild(el('p', 'dictnote', 'No headwords match “' + text + '”.'));
        return;
      }
      found.forEach(word => {
        const button = el('button');
        button.appendChild(el('b', null, word));
        const definition = formatDef(activeDict().words[word] || '').replace(/\s+/g, ' ');
        button.appendChild(el('small', null, definition.slice(0, 115) + (definition.length > 115 ? '…' : '')));
        button.addEventListener('click', () => showEntry(word));
        results.appendChild(button);
      });
    };
    let timer;
    search.addEventListener('input', () => {
      state.dictQuery = search.value;
      clearTimeout(timer);
      timer = setTimeout(drawResults, 70);
    });
    drawStatus();
    drawResults();
    if (!activeDict()) {
      ensureDict().then(() => {
        if (!document.body.contains(status)) return;
        drawStatus();
        drawResults();
      }).catch(() => {
        if (document.body.contains(status)) {
          status.textContent = '';
          status.appendChild(el('p', 'dictnote', 'The built-in dictionary could not be loaded.'));
        }
      });
    }
    if (query) setTimeout(() => { try { search.focus(); search.select(); } catch (e) {} }, 50);
  });
}
export async function saveDictionary(map, name) {
  const files = [];
  let total = 0;
  const keys = Object.keys(map);
  for (let i = 0; i < keys.length; i++) {
    const bytes = map[keys[i]];
    total += bytes.length;
    if (total > 180 * 1024 * 1024) throw new Error('This dictionary is too large to remember between sessions.');
    files.push({name: keys[i], bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)});
  }
  await idbSet('dictionary', {name, files, savedAt: Date.now()});
}
async function importDictionary(files) {
  toast('Reading dictionary…', 10000);
  try {
    const map = {};
    let total = 0;
    for (let i = 0; i < files.length; i++) {
      if (files[i].size > 200 * 1024 * 1024) throw new Error(files[i].name + ' is too large.');
      map[files[i].name] = await readFile(files[i]);
      total += files[i].size;
    }
    await new Promise(resolve => setTimeout(resolve, 40));
    const parsed = dictionary(map);
    setDictionary({name: parsed.name, words: parsed.words, count: parsed.count});
    state.dictKeys = null;
    toast('Using ' + parsed.name + ' · ' + parsed.count.toLocaleString() + ' entries', 4500);
    if (dialogOpen()) paintDictionary(state.dictQuery || '');
    if (total < 180 * 1024 * 1024) {
      saveDictionary(map, parsed.name).catch(() => toast('Dictionary ready, but it could not be saved for next time.', 4500));
    }
  } catch (error) {
    dictionaryProblem('Dictionary problem', error.message || String(error));
  }
}
export async function loadSavedDictionary() {
  try {
    const saved = await idbGet('dictionary');
    if (!saved || !saved.files || !saved.files.length) return false;
    toast('Loading saved dictionary…', 7000);
    const map = {};
    saved.files.forEach(file => { map[file.name] = new Uint8Array(file.bytes); });
    await new Promise(resolve => setTimeout(resolve, 30));
    const parsed = dictionary(map);
    setDictionary({name: parsed.name || saved.name, words: parsed.words, count: parsed.count});
    toast('Using ' + (parsed.name || saved.name) + ' · ' + parsed.count.toLocaleString() + ' entries', 4000);
    if (dialogOpen()) paintDictionary(state.dictQuery || '');
    return true;
  } catch (error) { return false; /* a stale dictionary should never block reading */ }
}
export function initLookup() {
  document.addEventListener('selectionchange', () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      if (!dialogOpen()) checkSelection();
    }, 220);
  });
  ['mouseup', 'touchend'].forEach(type => {
    $('#page').addEventListener(type, () => setTimeout(() => {
      if (!dialogOpen()) checkSelection();
    }, 45));
  });
  $('#dict').addEventListener('change', event => {
    const files = Array.prototype.slice.call(event.target.files || []);
    event.target.value = '';
    if (files.length) importDictionary(files);
  });
  document.addEventListener('chapterchange', closeMeaning);
  document.addEventListener('bookchange', closeMeaning);
  const outside = event => {
    if (!$('#meaning').contains(event.target)) closeMeaning();
  };
  document.addEventListener('mousedown', outside, true);
  document.addEventListener('touchstart', outside, true);
  state.recent = store.get('recent', []) || [];
}
