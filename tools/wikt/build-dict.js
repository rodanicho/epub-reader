// Build a compact, single-definition-per-word bundled dictionary from the
// English Wiktionary StarDict export in tools/wikt/en/.
//
// Output: data/wiktionary.json  (plain object: normalized word -> definition)
// Debug:  tools/wikt/build-report.json
//
// Usage: node --max-old-space-size=6144 tools/wikt/build-dict.js
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const v8 = require('v8');
const zlib = require('zlib');
const P = require('./parse');
const G = require('./gloss');

const ROOT = path.resolve(__dirname, '../..');
const DIR = path.join(__dirname, 'en/');
const OUT_DATA = path.join(ROOT, 'data/wiktionary.json');
const OUT_REPORT = path.join(__dirname, 'build-report.json');
const CACHE = path.join(__dirname, 'records.cache.bin');
const PRIORS_FILE = path.join(__dirname, 'pos-priors.json');
const FREQ_FILE = path.join(__dirname, 'en_50k.txt');

// ---------------------------------------------------------------------------
// Normalization (mirrors normalize() in src/files.js)
// ---------------------------------------------------------------------------
// Build regex from safe character class (inline to avoid escaping issues).
const EDGE_RE = /^[\s.,!?“”"'()[\]{}:;—…«»]+|[\s.,!?“”"'()[\]{}:;—…«»]+$/g;
function normKey(s) {
  return String(s).toLowerCase().normalize('NFC').replace(/’/g, "'").replace(/\s+/g, ' ').replace(EDGE_RE, '');
}
function cleanFreqKey(s) {
  return String(s).toLowerCase().normalize('NFC').replace(/\u2019/g, "'").trim();
}

// ---------------------------------------------------------------------------
// Record extraction: one clean definition (first non-obsolete sense) + POS,
// headword line and inflection forms.
// ---------------------------------------------------------------------------
function leadLabels(s) {
  const labels = [];
  let rest = s.trim();
  for (;;) {
    const m = /^\(([^()]*)\)\s*/.exec(rest);
    if (!m) break;
    labels.push(m[1]);
    rest = rest.slice(m[0].length);
  }
  return { labels, rest };
}
// Remove leading parenthetical label(s) containing the word "heading".
function dropHeadingLabels(s) {
  let rest = s.trim();
  for (;;) {
    const m = /^\(([^()]*)\)\s*/.exec(rest);
    if (!m || !/\bheading\b/i.test(m[1])) break;
    rest = rest.slice(m[0].length);
  }
  return rest;
}
function firstNestedText(nested, depth) {
  const items = P.topItems(nested.inner);
  if (!items.length || depth > 10) return '';
  const p = P.liParts(items[0]);
  return resolveLeadIn(p.own, p.nested, depth + 1);
}
// Given the own text of a <li> and its first nested list, return the gloss text.
function resolveLeadIn(own, nested, depth) {
  if (depth > 10) return own;
  if (!own) return nested ? firstNestedText(nested, depth) : '';
  if (!nested) return own;
  const { labels, rest } = leadLabels(own);
  const hasHeading = labels.some(l => /\bheading\b/i.test(l));
  if (/^Senses?\b/i.test(rest) || /[:：]$/.test(rest)) return firstNestedText(nested, depth);
  if (hasHeading) return dropHeadingLabels(own);
  // A lead-in fragment without sentence punctuation ("Mental senses related to ...").
  if (!/[.!?…]["\\"')\]]?$/.test(rest)) return firstNestedText(nested, depth);
  return own;
}

// Fast check (independent of gloss.js) for whether a gloss starts with an
// obscure/dated label such as "(obsolete)" or "(archaic, slang)".
function startsObscure(text) {
  let s = String(text || '').trim();
  while (s[0] === '(') {
    const e = s.indexOf(')');
    if (e < 0) break;
    const label = s.slice(1, e);
    if (/(?:^|,)\s*(?:obsolete|archaic|dated|rare|now\s+rare|dialectal|dialect|nonstandard|slang|vulgar|offensive|derogatory|derogative|poetic|literary|historical|now\s+historical|misspelling|eye\s+dialect)\b/i.test(label)) return true;
    s = s.slice(e + 1).trimStart();
  }
  return false;
}

function extractRecord(html) {
  const h4 = html.match(/<h4>([^<]+)<\/h4>/);
  const pos = h4 ? P.decode(h4[1]).trim() : '';
  const hlStart = html.indexOf('<p><span class="headword-line">');
  let headRaw = '', headline = '', listStart = 0;
  if (hlStart >= 0) {
    const pEnd = html.indexOf('</p>', hlStart);
    headRaw = html.slice(hlStart, pEnd < 0 ? html.length : pEnd);
    headline = P.tidy(P.text(headRaw));
    listStart = pEnd < 0 ? html.length : pEnd + 4;
  } else {
    listStart = h4 ? h4.index + h4[0].length : 0;
  }
  const list = P.firstList(html, listStart);
  let def = '', senseCount = 0;
  if (list) {
    const items = P.topItems(list.inner);
    senseCount = (list.inner.match(/<li\b/gi) || []).length;
    const cands = [];
    for (const it of items) {
      const parts = P.liParts(it);
      const text = resolveLeadIn(parts.own, parts.nested, 0).trim();
      if (text) cands.push(text);
    }
    if (cands.length) {
      // Keep all non-obscure senses joined with \n so the reader can show them all
      // and rank by context. The first sense becomes the primary def for scoring.
      const all = cands.filter(c => !startsObscure(c));
      def = all.length ? all.join('\n') : cands[0];
    }
  }
  return { pos, headline, headRaw, def, senseCount };
}

// ---------------------------------------------------------------------------
// Parse phase with binary cache
// ---------------------------------------------------------------------------
function parseCorpus() {
  const idx = fs.readFileSync(path.join(DIR, 'en-en.idx'));
  const dictFd = fs.openSync(path.join(DIR, 'en-en.dict'), 'r');
  const recs = [];
  let p = 0;
  while (p < idx.length) {
    const z = idx.indexOf(0, p);
    const key = idx.subarray(p, z).toString('utf8');
    const off = idx.readUInt32BE(z + 1), len = idx.readUInt32BE(z + 5);
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(dictFd, buf, 0, len, off);
    const html = buf.toString('utf8');
    const r = extractRecord(html);
    const forms = (r.def && r.headline) ? P.mineForms(r.headline, r.pos).map(f => [f.form, f.kind, f.q ? 1 : 0]) : [];
    recs.push({ key, norm: normKey(key), pos: r.pos, def: r.def, headline: r.headline, forms, senseCount: r.senseCount });
    p = z + 9;
  }
  fs.closeSync(dictFd);
  return recs;
}

function cacheVersion() {
  const h = crypto.createHash('sha1');
  h.update('v8');
  h.update(fs.readFileSync(path.join(__dirname, 'parse.js')));
  h.update(extractRecord.toString());
  h.update(resolveLeadIn.toString());
  h.update(startsObscure.toString());
  return h.digest('hex');
}
function loadRecords() {
  const ver = cacheVersion();
  if (fs.existsSync(CACHE)) {
    try {
      const data = v8.deserialize(fs.readFileSync(CACHE));
      if (data.version === ver) { console.log('Loaded record cache'); return data.recs; }
    } catch (e) { console.warn('Cache unreadable, reparsing:', e.message); }
  }
  console.log('Parsing StarDict records (this takes about 1-2 minutes)…');
  const t0 = Date.now();
  const recs = parseCorpus();
  console.log(`Parsed ${recs.length} records in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  fs.writeFileSync(CACHE, v8.serialize({ version: ver, recs }));
  return recs;
}

// ---------------------------------------------------------------------------
// Loading priors/frequency/syn
// ---------------------------------------------------------------------------
function loadPriors() {
  if (!fs.existsSync(PRIORS_FILE)) { console.warn('No pos-priors.json; continuing without priors'); return {}; }
  return JSON.parse(fs.readFileSync(PRIORS_FILE, 'utf8'));
}
function loadFreq() {
  const map = new Map();
  if (!fs.existsSync(FREQ_FILE)) return map;
  for (const line of fs.readFileSync(FREQ_FILE, 'utf8').split(/\r?\n/)) {
    const i = line.lastIndexOf(' ');
    if (i <= 0) continue;
    const w = cleanFreqKey(line.slice(0, i)), n = parseInt(line.slice(i + 1), 10);
    if (w && Number.isFinite(n)) map.set(w, n);
  }
  return map;
}

// ---------------------------------------------------------------------------
// Scoring helpers
// ---------------------------------------------------------------------------
const FAMILY = { Numeral: 'Number', Number: 'Number', 'Auxiliary verb': 'Verb' };
function fam(pos) { return FAMILY[pos] || pos; }

function topFamily(prior) {
  let best = null, bestN = -1;
  for (const k of Object.keys(prior).sort()) {
    if (prior[k] > bestN) { bestN = prior[k]; best = k; }
  }
  return best;
}

// Compatibility of a Wiktionary POS with the dominant corpus POS family.
function posFit(dom, pos, ctx) {
  if (!dom) return 0;
  const f = fam(pos);
  if (f === dom) return 100;
  if (dom === 'Article' && f === 'Determiner') return 92;
  if (dom === 'Determiner' && f === 'Article') return 88;
  if (dom === 'Adverb' && pos === 'Particle') return 80;
  if (dom === 'Particle' && pos === 'Preposition') return 60;
  if (dom === 'Pronoun' && f === 'Determiner') return 55;
  if (dom === 'Determiner' && f === 'Pronoun') return 50;
  if (dom === 'Proper noun' && f === 'Noun') return 50;
  // Past-participle forms tagged VBN/VBD in corpora often function as adjectives
  // ("tired", "excited", "married"): let a clean -ed adjective compete with verbs.
  if (dom === 'Verb' && ctx && ctx.endsEd && f === 'Adjective') return 125;
  return 0;
}

const Q_PLAIN0 = 40, Q_PLAIN1 = 28, Q_PLAIN2 = -90, Q_INFL = 28, Q_REDIR = 10;
function baseQuality(r) {
  if (!r.def) return -1e9;
  if (r.kind === 'plain') return r.tier === 0 ? Q_PLAIN0 : r.tier === 1 ? Q_PLAIN1 : Q_PLAIN2;
  if (r.kind === 'inflection') return Q_INFL;
  return Q_REDIR;
}
const INF_RELATIONS = new Set(['past', 'pastpart', 'prespart', '3sg', 'plural', 'comparative', 'superlative', 'inflection']);
function isInflection(rel) { return INF_RELATIONS.has(rel); }
function richness(r) { return 2.5 * Math.log2(1 + Math.max(1, r.senseCount || 1)); }
function orderIdx(groupPos) { return groupPos * 1e-3; }

// Relation hint -> preferred Wiktionary POS (used when there is no prior).
function hintFit(rel, pos) {
  const f = fam(pos);
  if (rel === 'past' || rel === 'pastpart' || rel === 'prespart' || rel === '3sg' || rel === 'inflection') return f === 'Verb';
  if (rel === 'plural') return f === 'Noun';
  if (rel === 'comparative' || rel === 'superlative') return f === 'Adjective' || f === 'Adverb';
  return false;
}

// How strongly to prefer resolving an inflected form to its lemma over showing
// the form's own lexical entry (when both exist).
function inflBase(lemmaFreq, formFreq) {
  const ratio = (lemmaFreq + 1) / (formFreq + 1);
  if (ratio >= 3) return 25;
  if (ratio >= 2) return 18;
  if (ratio >= 1.5) return 10;
  if (ratio >= 1.1) return 5;
  // When the inflected form is more frequent than the lemma (teeth > tooth, got > get),
  // still prefer the inflection if there's evidence (mined/inflection gloss).
  // Previously returned -12 which hurt cases like "teeth" -> plural of tooth.
  // Now return a moderate positive to still let inflections win over lexicalized senses.
  return 8;
}

const REL_LABEL = {
  past: 'Past tense of', pastpart: 'Past participle of', prespart: 'Present participle of',
  present: 'Present tense of',
  '3sg': 'Third-person singular of', plural: 'Plural of', comparative: 'Comparative of',
  superlative: 'Superlative of', inflection: 'Inflected form of'
};
const MINE_KIND_REL = { past: 'past', pastpart: 'pastpart', prespart: 'prespart', present: 'present', '3sg': '3sg', plural: 'plural', comp: 'comparative', superl: 'superlative' };

// Regular English inflection generation for morphological closeness (syn ranking).
function regularForms(lemma) {
  const out = new Set();
  const l = lemma;
  if (!/^[a-z][a-z'-]*$/.test(l)) return out;
  const add = s => out.add(s);
  // plural / 3sg
  add(l + 's'); add(l + 'es');
  if (/[^aeiou]y$/.test(l)) { add(l.slice(0, -1) + 'ies'); add(l.slice(0, -1) + 'ied'); add(l.slice(0, -1) + 'ier'); add(l.slice(0, -1) + 'iest'); }
  if (/[sxz]$/.test(l) || /(?:ch|sh)$/.test(l)) { add(l + 'es'); add(l + 'ed'); }
  if (/o$/.test(l)) add(l + 'es');
  // -e handling
  if (/e$/.test(l)) {
    add(l + 'd'); add(l.slice(0, -1) + 'ing'); add(l + 'r'); add(l + 'st');
  } else {
    add(l + 'ed'); add(l + 'ing'); add(l + 'er'); add(l + 'est');
    if (/[^aeiou][aeiou][bcdfgklmnprstvz]$/.test(l)) { const d = l + l.slice(-1); add(d + 'ed'); add(d + 'ing'); add(d + 'er'); add(d + 'est'); }
    if (/ie$/.test(l)) add(l.slice(0, -2) + 'ying');
  }
  if (/[^aeiou]y$/.test(l)) { add(l.slice(0, -1) + 'ying'); }
  if (/f$/.test(l)) add(l.slice(0, -1) + 'ves');
  if (/fe$/.test(l)) add(l.slice(0, -2) + 'ves');
  return out;
}
function suffixRel(form) {
  if (/ied$/.test(form)) return 'past';
  if (/ed$/.test(form)) return 'past';
  if (/ing$/.test(form)) return 'prespart';
  if (/iest$/.test(form)) return 'superlative';
  if (/est$/.test(form)) return 'superlative';
  if (/ier$/.test(form)) return 'comparative';
  if (/er$/.test(form)) return 'comparative';
  if (/ies$/.test(form)) return 'plural';
  if (/ves$/.test(form)) return 'plural';
  if (/(?:s|x|z|ch|sh)es$/.test(form)) return 'plural';
  if (/s$/.test(form) && !/ss$/.test(form)) return 'plural';
  if (/en$/.test(form)) return 'pastpart';
  return null;
}
function editDistance(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (Math.abs(m - n) > 3) return 9;
  let prev = new Array(n + 1), cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}
function morphBonus(form, lemma, relHint) {
  const regs = regularForms(lemma);
  if (regs.has(form)) {
    const implied = suffixRel(form);
    return (relHint && implied && (relHint === implied || (relHint === '3sg' && implied === 'plural'))) ? 18 : 12;
  }
  let d = 9;
  if (form.length <= 12 && lemma.length <= 12) d = editDistance(form, lemma);
  let s = d <= 1 ? 9 : d === 2 ? 4 : 0;
  if (!s && (form.startsWith(lemma) || lemma.startsWith(form))) {
    const diff = Math.abs(form.length - lemma.length);
    if (diff <= 3) s = 3;
  }
  return s;
}
function freqBonus(f) { return f > 0 ? 6 * Math.min(1, Math.log10(1 + f) / 6) : 0; }

// ---------------------------------------------------------------------------
// Synthetic "be" irregular forms — mineForms can't parse "highly irregular—See
// conjugation table" so we hard-code them with qualified (q) status.
// ---------------------------------------------------------------------------
const BE_FORMS = new Map([
  ['am', { rel: 'present', lemma: 'be', q: true }],
  ['are', { rel: 'present', lemma: 'be', q: true }],
  ['is', { rel: '3sg', lemma: 'be', q: true }],
  ['was', { rel: 'past', lemma: 'be', q: true }],
  ['were', { rel: 'past', lemma: 'be', q: true }],
  ['being', { rel: 'prespart', lemma: 'be', q: true }],
  ['been', { rel: 'pastpart', lemma: 'be', q: true }],
  ['be', { rel: null, lemma: 'be', q: false }],
]);

// Return the best be lemma index. We want the first plain Verb record for "be".
function bestBeIdx(recs, byNorm) {
  const idxs = byNorm.get('be');
  if (!idxs) return null;
  for (const ri of idxs) {
    const r = recs[ri];
    if (r.def && r.kind === 'plain' && fam(r.pos) === 'Verb') return ri;
  }
  return idxs[0];
}

// ---------------------------------------------------------------------------
// Main build
// ---------------------------------------------------------------------------
function main() {
  const recs = loadRecords();
  // Apply gloss classification (fast; can be re-run without reparsing).
  {
    const tg = Date.now();
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      if (r.def) {
        const a = G.analyzeDef(r.def);
        r.kind = a.kind; r.relation = a.relation; r.lemmas = a.lemmas; r.tier = a.tier; r.labels = a.labels;
      } else {
        r.kind = 'plain'; r.relation = null; r.lemmas = []; r.tier = 0; r.labels = [];
      }
    }
    const kinds = { plain: 0, inflection: 0, redirect: 0 };
    for (const r of recs) if (r.def) kinds[r.kind]++;
    console.log(`Classified ${recs.length} records in ${((Date.now() - tg) / 1000).toFixed(1)}s:`, JSON.stringify(kinds));
  }
  const priors = loadPriors();
  const freq = loadFreq();
  const t0 = Date.now();

  // Group records by normalized key.
  const byNorm = new Map();
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r.norm) continue;
    let a = byNorm.get(r.norm);
    if (!a) byNorm.set(r.norm, a = []);
    a.push(i);
  }

  // Mined inflection links: form -> lemma record(s).
  const formIndex = new Map();
  for (let i = 0; i < recs.length; i++) {
    const r = recs[i];
    if (!r.def || !r.forms || !r.forms.length) continue;
    for (const [form, kind, q] of r.forms) {
      const fn = normKey(form);
      if (!fn || fn === r.norm || /\s/.test(fn)) continue;
      let a = formIndex.get(fn);
      if (!a) formIndex.set(fn, a = []);
      a.push([i, kind, q ? 1 : 0]);
    }
  }
  console.log(`Indexed ${byNorm.size} keys, ${formIndex.size} mined forms in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Add synthetic BE forms to formIndex.
  const beRI = bestBeIdx(recs, byNorm);
  if (beRI !== null) {
    for (const [form, info] of BE_FORMS) {
      if (form === 'be') continue;
      const fn = normKey(form);
      let a = formIndex.get(fn);
      if (!a) formIndex.set(fn, a = []);
      // Only add if not already present (real mined forms > synthetic).
      if (!a.some(([ri]) => ri === beRI)) {
        const kind = info.rel; // 'present' stays 'present' for proper labeling
        a.push([beRI, kind, 1]); // q=1 (less reliable)
      }
    }
  }

  // Syn entries, filtered to keys we might output (union of direct, mined, synIndex keys).
  const potentialKeys = new Set([...byNorm.keys(), ...formIndex.keys()]);
  const synIndex = new Map();
  {
    const syn = fs.readFileSync(path.join(DIR, 'en-en.syn'));
    let p = 0, kept = 0;
    while (p < syn.length) {
      const z = syn.indexOf(0, p);
      const k = syn.subarray(p, z).toString('utf8');
      const n = syn.readUInt32BE(z + 1);
      p = z + 5;
      if (recs[n] === undefined || !recs[n].def) continue;
      const nk = normKey(k);
      if (!nk || /\s/.test(nk)) continue;
      if (!potentialKeys.has(nk)) continue;
      let a = synIndex.get(nk);
      if (!a) synIndex.set(nk, a = []);
      if (!a.includes(n)) a.push(n);
      kept++;
    }
    console.log(`Loaded ${kept} relevant syn entries for ${synIndex.size} keys`);
  }

  // Second syn pass: add entries for syn-only keys not in byNorm/formIndex.
  {
    const syn = fs.readFileSync(path.join(DIR, 'en-en.syn'));
    let p = 0;
    while (p < syn.length) {
      const z = syn.indexOf(0, p);
      const k = syn.subarray(p, z).toString('utf8');
      const n = syn.readUInt32BE(z + 1);
      p = z + 5;
      if (recs[n] === undefined || !recs[n].def) continue;
      const nk = normKey(k);
      if (!nk || /\s/.test(nk)) continue;
      if (potentialKeys.has(nk)) continue;
      let a = synIndex.get(nk);
      if (!a) synIndex.set(nk, a = []);
      if (!a.includes(n)) a.push(n);
    }
  }

  // Build the full key universe: union of direct keys, mined forms, and syn-only keys.
  // Also include BE_FORMS.
  for (const f of BE_FORMS.keys()) potentialKeys.add(normKey(f));
  for (const k of synIndex.keys()) potentialKeys.add(k);

  const beIdx = beRI; // captured for syn fallback be-preference
  const beFreq = freq.get('be') || 4200000;

  // ---- resolution helpers -------------------------------------------------
  // Resolve a lemma norm to the best target record for `dom` (no syn recursion).
  // Returns { recIdx, relation, lemmaNorm, scoreBase, strong } or null.
  function bestLemma(lemmaNorm, dom, relHint, depth) {
    const idxs = byNorm.get(lemmaNorm);
    if (!idxs) return null;
    let best = null;
    for (let gi = 0; gi < idxs.length; gi++) {
      const ri = idxs[gi], r = recs[ri];
      if (!r.def) continue;
      if (r.kind === 'plain') {
        let s = posFit(dom, r.pos, null) + baseQuality(r) + richness(r) + (r.key === r.key.toLowerCase() ? 1.5 : 0) - gi * 0.001;
        if (!dom && relHint && hintFit(relHint, r.pos)) s += 12;
        if (!best || s > best.s) best = { s, recIdx: ri, relation: relHint, lemmaNorm, plain: true };
      } else if (depth < 3) {
        // The target itself is a form-of/redirect entry: try its lemmas, keep raw as fallback.
        const rawS = posFit(dom, r.pos, null) + baseQuality(r) + richness(r) + (r.key === r.key.toLowerCase() ? 1.5 : 0) - gi * 0.001;
        if (!best || rawS > best.s) best = { s: rawS, recIdx: ri, relation: relHint, lemmaNorm, plain: false };
        for (const L of (r.lemmas || [])) {
          const ln = normKey(L);
          if (!ln || ln === lemmaNorm) continue;
          const sub = bestLemma(ln, dom, r.kind === 'inflection' ? r.relation : relHint, depth + 1);
          if (!sub) continue;
          // Carry outer inflection relation if the inner hop was only a redirect.
          let rel = sub.relation;
          if (sub.viaRedirect && relHint) rel = relHint;
          const subScore = sub.score + (r.kind === 'redirect' ? -4 : 0);
          if (!best || subScore > best.s) best = { s: subScore, recIdx: sub.recIdx, relation: rel, lemmaNorm: sub.lemmaNorm, plain: true, viaRedirect: sub.viaRedirect || r.kind === 'redirect' };
        }
      }
    }
    if (!best) return null;
    // Compute the target's own contribution (without the incoming form bonus).
    const t = recs[best.recIdx];
    const base = posFit(dom, t.pos, null) + baseQuality(t) + richness(t);
    return { recIdx: best.recIdx, relation: best.relation, lemmaNorm: best.lemmaNorm, plain: best.plain, base, posFitScore: posFit(dom, t.pos, null) };
  }

  function makeResolved(m, opts) {
    const t = recs[m.recIdx];
    const rel = m.relation || opts.relationHint || null;
    const formFreq = opts.formFreq || 0;
    const lemmaFreq = freq.get(m.lemmaNorm) || 0;
    let score = posFit(opts.dom, t.pos, opts.ctxForScore || null) + baseQuality(t) + richness(t);
    if (isInflection(rel)) score += inflBase(lemmaFreq, formFreq);
    if (!opts.dom && hintFit(rel, t.pos)) score += 12;
    if (opts.q) score -= 8;
    if (opts.extraPenalty) score += opts.extraPenalty;
    return {
      score, recIdx: m.recIdx, def: t.def, type: 'form', relation: rel, lemma: m.lemmaNorm,
      pos: t.pos, posFitScore: posFit(opts.dom, t.pos, opts.ctxForScore || null), origin: opts.origin
    };
  }

  // ---- choose the definition for one normalized key -----------------------
  const stats = { keys: 0, direct: 0, gloss: 0, mined: 0, syn: 0, rawInflection: 0, rawRedirect: 0, noDom: 0, dom: 0 };
  const debug = new Map();
  const DEBUG = new Set(DEBUG_WORDS);

  function choose(norm, idxs) {
    const prior = priors[norm];
    const dom = prior ? topFamily(prior) : null;
    if (dom) stats.dom++; else stats.noDom++;
    const formFreq = freq.get(norm) || 0;
    const ctx = { endsEd: /ed$/.test(norm) && norm.length > 3 };
    const cands = [];
    const strongs = []; // candidates matching the dominant POS strongly

    // 1. Direct records.
    if (idxs) {
      for (let gi = 0; gi < idxs.length; gi++) {
        const ri = idxs[gi], r = recs[ri];
        if (!r.def) continue;
        const low = (r.key === r.key.toLowerCase()) ? 1.5 : 0;
        const ord = gi * 0.001;
        const pf = posFit(dom, r.pos, ctx);
        const rich = richness(r);
        if (r.kind === 'plain') {
          const score = pf + baseQuality(r) + rich + low - ord;
          const c = { score, def: r.def, type: 'direct', pos: r.pos, recIdx: ri, tier: r.tier, posFitScore: pf, origin: 'direct' };
          cands.push(c);
          if (pf >= 88 && r.tier <= 1) strongs.push(c);
        } else {
          // Fallback: raw gloss text.
          const rawScore = pf + baseQuality(r) + rich + low - ord - 6;
          const raw = { score: rawScore, def: r.def, type: 'raw-' + r.kind, pos: r.pos, recIdx: ri, tier: r.tier, posFitScore: pf, origin: 'raw' };
          cands.push(raw);
          // Resolve referenced lemmas from the gloss.
          if (r.lemmas && r.lemmas.length) {
            for (let li = 0; li < r.lemmas.length; li++) {
              const ln = normKey(r.lemmas[li]);
              if (!ln || ln === norm) continue;
              const m = bestLemma(ln, dom, r.kind === 'inflection' ? r.relation : null, 0);
              if (!m) continue;
              const c = makeResolved(m, { dom, ctxForScore: ctx, formFreq, relationHint: r.kind === 'inflection' ? r.relation : null, origin: 'gloss', extraPenalty: (r.kind === 'redirect' ? -4 : 0) + (li > 0 ? -3 : 0) });
              c.score += low - ord - 6;
              cands.push(c);
              if (c.posFitScore >= 88 && recs[c.recIdx].tier <= 1) strongs.push(c);
            }
          }
        }
      }
    }

    // 2. Mined inflection links (lemma headword lines listing this surface form).
    //    Also handles synthetic BE_FORMS.
    const links = formIndex.get(norm);
    if (links) {
      for (let li = 0; li < links.length; li++) {
        const [lemmaRec, kind, q] = links[li];
        const lr = recs[lemmaRec];
        const rel = MINE_KIND_REL[kind] || 'inflection';
        const low = (lr.key === lr.key.toLowerCase()) ? 1.5 : 0;
        if (lr.kind === 'plain') {
          const pf = posFit(dom, lr.pos, ctx);
          // Try all plain records for this lemma, not just the one formIndex points to.
          // The mined link may point to the wrong etymology (e.g. "left" -> "leave (consequence)"
          // instead of "leave (depart)"). Score each and pick the best.
          const lemmaIdxs = byNorm.get(lr.norm) || [];
          let bestMined = null;
          for (const ri of lemmaIdxs) {
            const rr = recs[ri];
            if (!rr.def || rr.kind !== 'plain') continue;
            const pf2 = posFit(dom, rr.pos, ctx);
            if (!bestMined || pf2 > bestMined.pf) {
              bestMined = { recIdx: ri, pf: pf2, pos: rr.pos, tier: rr.tier };
            }
          }
          if (bestMined) {
            const m = { recIdx: bestMined.recIdx, relation: rel, lemmaNorm: lr.norm, plain: true };
            const c = makeResolved(m, { dom, ctxForScore: ctx, formFreq, relationHint: rel, origin: 'mined', q, extraPenalty: 0 });
            c.score += low - li * 0.0005;
            cands.push(c);
            if (c.posFitScore >= 88 && bestMined.tier <= 1) strongs.push(c);
          } else {
            // Fallback: use the original linked record.
            const m = { recIdx: lemmaRec, relation: rel, lemmaNorm: lr.norm, plain: true };
            const c = makeResolved(m, { dom, ctxForScore: ctx, formFreq, relationHint: rel, origin: 'mined', q, extraPenalty: 0 });
            c.score += low - li * 0.0005;
            cands.push(c);
            if (c.posFitScore >= 88 && lr.tier <= 1) strongs.push(c);
          }
        } else {
          // Lemma record itself is form-of/redirect: resolve its lemmas.
          for (const L of (lr.lemmas || [])) {
            const ln = normKey(L);
            if (!ln || ln === lr.norm || ln === norm) continue;
            const m = bestLemma(ln, dom, lr.kind === 'inflection' ? lr.relation : rel, 0);
            if (!m) continue;
            const c = makeResolved(m, { dom, ctxForScore: ctx, formFreq, relationHint: rel, origin: 'mined', q, extraPenalty: -2 });
            c.score += low - li * 0.0005;
            cands.push(c);
            if (c.posFitScore >= 88 && recs[c.recIdx].tier <= 1) strongs.push(c);
          }
        }
      }
    }

    // 3. Syn fallback: only if no strong candidate matches the dominant POS.
    if (!strongs.length) {
      const synList = synIndex.get(norm);
      if (synList) {
        const relHint = dom === 'Verb' ? 'past' : /ed$/.test(norm) ? 'past' : /ing$/.test(norm) ? 'prespart' : /ies$|ves$|s$/.test(norm) ? 'plural' : null;
        const seenLemma = new Set(); // deduplicate syn candidates by lemma norm
        for (const ti of synList) {
          const t = recs[ti];
          const ln = t.norm;
          if (!ln || ln === norm) continue;
          // Special case: prefer "be" over "bee" for be-forms when lemma freq is vastly higher.
          const isBeForm = beIdx !== null && norm !== 'be' && BE_FORMS.has(norm) && ln === 'be';

          let target = { recIdx: ti, relation: relHint, lemmaNorm: ln };
          let tt = t;
          // If target record is itself non-plain, try its lemma.
          if (t.kind !== 'plain') {
            let found = null;
            for (const L of (t.lemmas || [])) {
              const l2 = normKey(L);
              if (!l2 || l2 === ln) continue;
              const m = bestLemma(l2, dom, null, 0);
              if (m && m.plain) { found = m; break; }
            }
            if (!found) continue;
            target = found; tt = recs[found.recIdx];
          }
          // Deduplicate: skip if we've already seen this lemma norm.
          if (seenLemma.has(ln)) continue;
          seenLemma.add(ln);

          const pf = posFit(dom, tt.pos, ctx);
          const morph = morphBonus(norm, ln, relHint);
          const fb = freqBonus(freq.get(ln) || 0);
          let score = pf + baseQuality(tt) + richness(tt) + morph + fb;
          // When no morphological relation, rank by lemma frequency (prefer television over tidal volume for "tv").
          if (morph <= 0) {
            score += fb * 2;
            // Extra bonus if lemma is itself in the frequency list (common word).
            if ((freq.get(ln) || 0) > 1000) score += 10;
          }
          if (!dom && relHint && hintFit(relHint, tt.pos)) score += 12;
          // Prefer "be" over "bee" by a large margin.
          if (isBeForm) score += 30;
          const c = { score, recIdx: target.recIdx, def: tt.def, type: 'form', relation: target.relation || relHint, lemma: ln, pos: tt.pos, posFitScore: pf, origin: 'syn', morph };
          cands.push(c);
          if (pf >= 88 && tt.tier <= 1) strongs.push(c);
        }
      }
    }

    if (!cands.length) return null;
    cands.sort((a, b) => b.score - a.score);
    const best = cands[0];

    // Build display text from the best candidate's definition.
    let value = best.def;
    if (best.type === 'form' && best.relation && REL_LABEL[best.relation] && best.lemma && best.lemma !== norm) {
      value = REL_LABEL[best.relation] + ' ' + best.lemma + ': ' + value;
    }

    // Include senses from other direct plain records (different POS groups/etymologies)
    // for richer context-aware ranking at lookup time.
    if (idxs && idxs.length > 1) {
      const allSenses = new Set();
      // Start with the chosen value's individual senses.
      for (const s of (value||'').split('\n')) {
        const c = cleanDefinition(s);
        if (c) allSenses.add(c);
      }
      for (const ri of idxs) {
        const r = recs[ri];
        if (!r.def || r.kind !== 'plain') continue;
        // Skip records that are uppercase abbreviations normalized to lowercase.
        // For example "AM" (Abbreviation of Amazonas) normalized to key "am".
        const isUppercaseForm = /^[A-Z][A-Z0-9]*$/.test(r.key) && /[a-z]/.test(norm);
        if (isUppercaseForm) continue;
        // Skip abbreviation/acronym/prefix records by POS family.
        const posFam = fam(r.pos);
        if (posFam === 'Abbreviation' || posFam === 'Initialism' || posFam === 'Acronym' || posFam === 'Prefix' || posFam === 'Suffix' || posFam === 'Contraction' || posFam === 'Letter' || posFam === 'Symbol') continue;
        // Skip records whose first sense (stripped of labels) starts with an abbreviation keyword.
        const firstLine = r.def.split('\n')[0] || '';
        const stripped = firstLine.replace(/^\([^)]*\)\s*/g, '');
        if (/^(Abbreviation|Initialism|Acronym|Alternative form of|Shortened form of|Short for|Clipping of|Initialism of)\b/i.test(stripped)) continue;
        const lines = r.def.split('\n').filter(Boolean);
        for (const s of lines) {
          if (startsObscure(s)) continue;
          const c = cleanDefinition(s);
          if (c && !allSenses.has(c)) allSenses.add(c);
        }
      }
      if (allSenses.size > 1) value = [...allSenses].join('\n');
    }

    if (!value) return null;
    if (best.type === 'direct') stats.direct++;
    else if (best.type === 'form') stats[best.origin || 'gloss']++;
    else if (best.type === 'raw-inflection') stats.rawInflection++;
    else if (best.type === 'raw-redirect') stats.rawRedirect++;
    if (DEBUG.has(norm)) {
      debug.set(norm, {
        value, dom, prior: prior || null, score: +best.score.toFixed(1), type: best.type, origin: best.origin || best.type,
        pos: best.pos, lemma: best.lemma || null, relation: best.relation || null, formFreq,
        top: cands.slice(0, 6).map(c => ({ s: +c.score.toFixed(1), type: c.type + (c.origin ? '/' + c.origin : ''), pos: c.pos, lemma: c.lemma || null, rel: c.relation || null, def: String(c.def).slice(0, 70) }))
      });
    }
    return value;
  }

  // ---- run over all keys (union of direct, mined, syn) --------------------
  const allKeys = new Set([...byNorm.keys(), ...formIndex.keys(), ...synIndex.keys()]);
  for (const f of BE_FORMS.keys()) allKeys.add(normKey(f));
  const keys = [...allKeys].sort();
  const out = {};
  for (const k of keys) {
    if (k.length > 80) continue;
    if (!/\p{L}/u.test(k)) continue;
    if (/[\u0000-\u001f]/.test(k)) continue;
    const idxs = byNorm.get(k);
    const v = choose(k, idxs);
    if (v) out[k] = v;
  }
  stats.keys = Object.keys(out).length;
  fs.writeFileSync(OUT_DATA, JSON.stringify(out));
  console.log(`Wrote ${OUT_DATA}: ${stats.keys} entries, ${fs.statSync(OUT_DATA).size} bytes`);
  console.log(`gzip level 9: ${zlib.gzipSync(fs.readFileSync(OUT_DATA), { level: 9 }).length} bytes`);
  console.log('Selection stats:', JSON.stringify(stats));
  console.log(`Build time after parsing: ${((Date.now() - t0) / 1000).toFixed(1)}s`);

  // Random sample for review + curated debug words.
  let seed = 20261215;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const outKeys = Object.keys(out);
  const randomSample = [];
  for (let i = 0; i < 120; i++) { const k = outKeys[Math.floor(rnd() * outKeys.length)]; randomSample.push([k, out[k]]); }
  const curated = {};
  for (const w of CURATED) if (out[w] !== undefined) curated[w] = { value: out[w], debug: debug.get(w) || null };
  const report = { stats, dataBytes: fs.statSync(OUT_DATA).size, curated, debug: Object.fromEntries(debug), randomSample };
  fs.writeFileSync(OUT_REPORT, JSON.stringify(report, null, 1));
  console.log(`Wrote ${OUT_REPORT}`);
}

// Remove leftover citation/date brackets and tidy spacing; capitalize first letter.
// Preserves newline-separated senses so the reader can rank them by context.
function cleanDefinition(text) {
  let t = String(text);
  t = P.decode(t);
  const lines = t.split('\n');
  const cleaned = lines.map(line => {
    let l = line;
    l = l.replace(/\s*\[\s*(?:from|since|first attested|attested since|c\.|circa)\b[^\]]*\]/gi, '');
    l = l.replace(/\s*\[\s*\d+(?:st|nd|rd|th)\s*c\.?[^\]]*\]/gi, '');
    l = l.replace(/\s+/g, ' ').trim();
    l = l.replace(/\s+([,.;:!?])/g, '$1');
    if (/^[a-z]/.test(l)) l = l[0].toUpperCase() + l.slice(1);
    return l;
  }).filter(Boolean);
  return cleaned.join('\n') || null;
}

const DEBUG_WORDS = `the a an of to and in that it was his her she he they we you not with for as on at by from or but had have is are were been am said saw left found rose lay thought being running better best worse worst more most less least further farther elder eldest first second third one two once twice rabbit beginning tired remarkable curious curiosity peep peeped run ran sit sat go went be is was were been am are have had has do does did done say said leave left find found see saw feel felt fall fell rise rose lie lay bear bore speak spoke take took give gave get got make made know knew think thought come came go gone child children mouse mice wolf wolves tooth teeth foot feet person people man men woman women good better best bad worse worst little less least many more most much more most far farther further old elder eldest on for but as still just even now only while over down off out up i an left poland polish reading lead bank bark bat match ring light like mean might mine fine kind fair firm grave live close object present minute sound spring state train watch well will wound yard`.split(/\s+/);
const CURATED = [...new Set(DEBUG_WORDS)];

main();