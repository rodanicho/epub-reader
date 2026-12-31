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

// Keep the target sentence separate from nearby evidence for sense and spelling choices.
export function contextFromSpan(text, start, end) {
  text = String(text || '');
  if (start < 0 || end <= start || end > text.length || !text.slice(start, end).trim()) return null;
  const maxB = 150;
  const before = text.slice(0, start).replace(/\s+/g, ' '), after = text.slice(end).replace(/\s+/g, ' ');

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

  // Stop at the end of the sentence.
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
  if (!sentenceBefore.trim() && !sentenceAfter.trim()) return null;
  // Bound secondary evidence to the same block and exclude the target sentence.
  const surrounding = before.slice(0, before.length - sentenceBefore.length).slice(-400) + ' ' + after.slice(sentenceAfter.length, sentenceAfter.length + 400);
  return {before: b, sentenceBefore, sentenceAfter, surrounding};
}

export function contextFromText(text, word) {
  text = String(text || ''); word = String(word || '').replace(/\s+/g, ' ').trim();
  if (!word) return null;
  const at = findWord(text, word);
  if (at < 0) return null;
  return contextFromSpan(text, at, at + word.length);
}

const BLOCK = /^(P|LI|BLOCKQUOTE|DD|DT|H[1-6]|TD|TH|FIGCAPTION|PRE|DIV|SECTION|ARTICLE|MAIN|ASIDE)$/;

/**
 * Context around a DOM Range (a selection or a tapped word),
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
  const found = contextFromSpan(text, start, end);
  if (found) return {...found, block, text, start, end};
  return contextFromText(text, word);
}
