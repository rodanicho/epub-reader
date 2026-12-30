// Classify one plain-text Wiktionary gloss (as returned by parse.js) into:
//   { kind: 'inflection' | 'redirect' | 'plain',
//     relation: string | null,   // inflection: past|pastpart|prespart|3sg|present|plural|comparative|superlative|inflection
//                                // redirect:   alternative|misspelling|abbreviation|clipping|contraction|synonym|acronym|initialism|other
//     redirectType: string|null, // exact redirect phrase, e.g. "alternative form"
//     lemmas: string[],          // referenced base words for inflection / redirect glosses
//     tier: 0 | 1 | 2,           // 0: plain or grammar/usage labels only; 1: context/domain/region/register labels;
//                                // 2: obsolete, archaic, dated, rare, dialectal, nonstandard, highly local dialect
//     labels: string[] }         // leading parenthetical usage labels, individual items
//
// Examples:
//   "simple past and past participle of have"                -> inflection, 'past', ['have'], tier 0
//   "comparative degree of good and well"                    -> inflection, 'comparative', ['good','well'], tier 0
//   "(obsolete) simple past of go"                           -> inflection, 'past', ['go'], tier 2
//   "(comparative form of far) More distant; relatively..."  -> inflection, 'comparative', ['far'], tier 0
//   "(chiefly preceded by the: superlative form of little…)" -> inflection, 'superlative', ['little'], tier 0
//   "Alternative form of wer (“man; wergeld”)."              -> redirect, 'alternative', ['wer'], tier 0
//   "(finance) An investor who sells commodities..."          -> plain, null, [], tier 1
//   "(obsolete) A course; a way, a path; a journey."          -> plain, null, [], tier 2
'use strict';

const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------
const OBSCURE_RE = /\b(?:obsolete|archaic|dated|rare|now\s+rare|very\s+rare|dialectal|dialect|nonstandard|non-standard|proscribed|uncommon|obsolete\s+outside|bermuda|appalachia|geordie|cockney|singlish|manglish|yorkshire|lancashire|newfoundland|west\s+coast\s+scottish|new\s+york\s+city|mle|eye\s+dialect|misspelling)\b/i;

// Labels that describe grammar / syntax / neutral usage notes (tier 0).
const GRAMMAR_RE = /^(?:not\s+comparable|comparable|transitive|intransitive|ambitransitive|ditransitive|monotransitive|ergative|countable|uncountable|singular|plural|auxiliary(?:\s+verb)?|copular(?:\s+verb)?|copulative(?:\s+verb)?|modal(?:\s+verb)?|impersonal|defective|reflexive|reciprocal|negative|attributive|predicative|literal(?:ly)?|in\s+combination|often\s+attributive|chiefly\s+in\s+the\s+plural|usually\s+in\s+the\s+plural|in\s+the\s+plural|in\s+the\s+singular|chiefly\s+in\s+the\s+singular|preceded\s+by\s+the|now\s+chiefly[^,;]*|chiefly\s+preceded\s+by\s+the|usually\s+with\s+[^,;]+|often\s+used\s+(?:after|before|with)\s+[^,;]+|used\s+(?:after|before|with)\s+[^,;]+|takes?\s+["“'][^"”']+["”']|with\s+["“'][^"”']+["”']|of\s+a\s+verb|of\s+a\s+noun|before\s+a\s+vowel|before\s+a\s+consonant)$/i;
// Leading adverbs that do not change a tier-0 usage label ("usually transitive", "chiefly in the plural").
const ADVERB_PREFIX = /^(?:chiefly|mainly|mostly|usually|often|especially|generally|typically|almost\s+always|commonly|frequently|sometimes|now|somewhat|rather|always)\s+/i;

function stripAdverb(label) {
  let prev, cur = label.trim();
  do { prev = cur; cur = cur.replace(ADVERB_PREFIX, '').trim(); } while (cur !== prev);
  return cur;
}

function isGrammarLabel(label) {
  const l = label.trim();
  if (GRAMMAR_RE.test(l)) return true;
  const core = stripAdverb(l);
  return core !== l && GRAMMAR_RE.test(core);
}

function labelTier(labels) {
  let tier = 0;
  for (const raw of labels) {
    const l = String(raw).trim();
    if (!l) continue;
    // Obscure markers win (also inside combined labels like "informal or dialectal").
    if (OBSCURE_RE.test(l)) return 2;
    if (isGrammarLabel(l)) continue;
    // Anything else is at least a context/domain/region/register label.
    tier = Math.max(tier, 1);
  }
  return tier;
}

// ---------------------------------------------------------------------------
// Inflection glosses
// ---------------------------------------------------------------------------
const INFL_WORD = /^(?:simple|past|present|tense|participle|gerund|indicative|subjunctive|imperative|active|passive|first-person|second-person|third-person|1st|2nd|3rd|person|singular|plural|nominative|accusative|genitive|dative|comparative|superlative|degree|form|inflected|inflection|preterite|and|or|also|nonstandard|strong|weak|informal|colloquial|variant|irregular|misconstructed)$/i;
const INFL_STRONG = /\b(?:past|participle|gerund|plural|comparative|superlative|third-person|3rd|first-person|second-person|inflected|inflection|preterite|present\s+tense|present)\b/;

function classifyInflection(rest) {
  const m = /^((?:[A-Za-z0-9-]+\s+)*?)(?:of)\b\s*(.+)$/i.exec(rest);
  if (!m) return null;
  const prefixWords = m[1].trim().split(/\s+/).filter(Boolean);
  if (!prefixWords.length) return null;
  if (!prefixWords.every(w => INFL_WORD.test(w))) return null;
  const p = prefixWords.join(' ').toLowerCase();
  if (!INFL_STRONG.test(p)) return null;
  let relation;
  if (/\bcomparative\b/.test(p)) relation = 'comparative';
  else if (/\bsuperlative\b/.test(p)) relation = 'superlative';
  else if (/\bpast\s+participle\b/.test(p) && !/\b(?:past\s+tense|simple\s+past|preterite|past)\b/.test(p.replace(/past\s+participle/g, ''))) relation = 'pastpart';
  else if (/\bpast\b/.test(p)) relation = 'past';
  else if (/\b(?:present\s+participle|gerund)\b/.test(p)) relation = 'prespart';
  else if (/\b(?:third-person|3rd)\b/.test(p)) relation = '3sg';
  else if (/\bplural\b/.test(p)) relation = 'plural';
  else if (/\bpresent\b/.test(p)) relation = 'present';
  else relation = 'inflection';
  return { relation, tail: m[2] };
}

// ---------------------------------------------------------------------------
// Redirect glosses (alternative forms, spellings, abbreviations, ...)
// ---------------------------------------------------------------------------
const REDIRECT_PHRASE = /^(?:an?\s+)?((?:alternative|alternate|variant|archaic|obsolete|dated|rare|uncommon|nonstandard|non-standard|informal|commonwealth|standard|non-oxford\s+british\s+english\s+standard|us\s+standard|british\s+standard|pre-reform|pre-1990|eye\s+dialect|pronunciation|deliberate|filter-avoidance|censored|misspelling|misspelt|syllabic|shortened|short|contracted|euphemistic|emphatic|elongated|letter-case|case|capitalization|initialism|acronym|abbreviation|clipping|contraction|synonym|ellipsis|romanization|transliteration|anglicization)(?:[\s-]+(?:form|spelling|dialect\s+spelling|letter-case\s+form|case\s+form|plural|misspelling|english\s+standard\s+spelling|standard\s+spelling|orthography|capitalization|or\s+misspelling|or\s+form))*)\s+(?:of|for)\b\s*(.+)$/i;
const REDIRECT_OK = /^(?:alternative|alternate|variant|archaic|obsolete|dated|rare|uncommon|nonstandard|non-standard|informal|commonwealth|standard|non-oxford|us\s+standard|british\s+standard|eye\s+dialect|pronunciation|deliberate|filter-avoidance|censored|misspelling|misspelt|syllabic|shortened|short\b|contracted|euphemistic|emphatic|elongated|initialism|acronym|abbreviation|clipping|contraction|synonym|ellipsis|romanization|transliteration|anglicization)/i;
const REDIRECT_REJECT = /^(?:letter-case|case|capitalization)(?:\s+(?:form|spelling))?$/i;

function redirectEnum(type) {
  if (/misspelling|misspelt|eye\s+dialect|pronunciation|filter-avoidance|censored|deliberate/.test(type)) return 'misspelling';
  if (/^(?:short|shortened|abbreviation|syllabic)/.test(type)) return 'abbreviation';
  if (/clipping/.test(type)) return 'clipping';
  if (/contraction|contracted/.test(type)) return 'contraction';
  if (/synonym/.test(type)) return 'synonym';
  if (/acronym/.test(type)) return 'acronym';
  if (/initialism/.test(type)) return 'initialism';
  if (/ellipsis|romanization|transliteration|anglicization/.test(type)) return 'other';
  return 'alternative';
}

function matchRedirect(rest) {
  const m = REDIRECT_PHRASE.exec(rest);
  if (!m) return null;
  const type = m[1].toLowerCase().replace(/\s+/g, ' ').trim();
  if (!REDIRECT_OK.test(type) || REDIRECT_REJECT.test(type)) return null;
  return { type, tail: m[2] };
}

// ---------------------------------------------------------------------------
// Lemma extraction from the tail of a form-of / redirect gloss
// ---------------------------------------------------------------------------
function cleanLemmaPart(s) {
  let t = String(s).replace(ZERO_WIDTH, '').trim();
  // Strip matching quote pairs only (keep internal quotes and leading apostrophes like 'em).
  for (;;) {
    const a = t[0], b = t[t.length - 1];
    if (a && b && ((a === '"' && b === '"') || (a === '“' && b === '”') || (a === '‘' && b === '’' && t.length > 1))) { t = t.slice(1, -1).trim(); continue; }
    break;
  }
  t = t.replace(/^["“”]+/, '').replace(/["“”]+$/, '').trim();
  t = t.replace(/[.,;:!?]+$/g, '').trim();
  t = t.replace(/\s+/g, ' ');
  if (!t || t.length > 60) return '';
  if (!/[A-Za-z0-9]/.test(t)) return '';
  if (/[.!?;]/.test(t)) return '';
  // Reject explanatory fragments.
  if (/\s/.test(t) && /^(?:a|an|the|this|that|it|which|who|someone|something|used|see|one|to)\b/i.test(t)) return '';
  return t;
}

function extractLemmas(tail, splitCoord) {
  let t = String(tail || '').replace(ZERO_WIDTH, '').trim();
  if (!t) return [];
  // Cut at the first top-level explanatory delimiter: parenthesis, bracket, colon, semicolon, sentence period.
  let cut = t.length;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '(' || ch === '[' || ch === ':' || ch === ';') { cut = i; break; }
    if (ch === '.' && (i + 1 === t.length || /\s/.test(t[i + 1]))) { cut = i; break; }
  }
  t = t.slice(0, cut).trim();
  if (!t) return [];
  // Normalize curly apostrophes to ASCII for lookup and display consistency.
  t = t.replace(/[’‘]/g, "'");
  const splitter = splitCoord ? /\s+(?:and|or)\s+|\s*\+\s*|\s*\/\s*/i : /\s*\+\s*|\s*\/\s*/;
  const raw = t.split(splitter).map(s => s.trim()).filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const part of raw) {
    const clean = cleanLemmaPart(part);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Core classification (no leading labels)
// ---------------------------------------------------------------------------
function classifyCore(rest) {
  const infl = classifyInflection(rest);
  if (infl) {
    const lemmas = extractLemmas(infl.tail, true);
    if (lemmas.length) return { kind: 'inflection', relation: infl.relation, redirectType: null, lemmas };
  }
  const red = matchRedirect(rest);
  if (red) {
    const lemmas = extractLemmas(red.tail, false);
    if (lemmas.length) return { kind: 'redirect', relation: redirectEnum(red.type), redirectType: red.type, lemmas };
  }
  return null;
}

// Find the matching ")" for the "(" at index 0; returns index or -1.
function matchParen(s) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

function splitLabelGroup(inner) {
  let buf = '', d = 0;
  const parts = [];
  for (const ch of inner) {
    if (ch === '(') d++;
    else if (ch === ')') d--;
    if (ch === ',' && d === 0) { parts.push(buf.trim()); buf = ''; }
    else buf += ch;
  }
  if (buf.trim()) parts.push(buf.trim());
  return parts.filter(Boolean);
}

// A leading "(...)" group may itself be a form-of gloss:
//   "(comparative form of far) More distant; …"
//   "(chiefly preceded by the: superlative form of little: most little.)"
// Returns { core, labels } or null.
function parenGloss(inner) {
  const direct = classifyCore(inner);
  if (direct) return { core: direct, labels: [] };
  const colon = inner.indexOf(':');
  if (colon > 0) {
    const prefix = inner.slice(0, colon).trim();
    const tail = inner.slice(colon + 1).trim();
    const core = classifyCore(tail);
    if (core) return { core, labels: splitLabelGroup(prefix) };
  }
  return null;
}

function looksLikeLabelGroup(inner) {
  const s = inner.trim();
  if (!s || s.length > 140) return false;
  if (/[;!?]/.test(s)) return false;
  // Must contain a letter and no sentence-like word runs.
  if (!/[A-Za-z]/.test(s)) return false;
  return true;
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------
function analyzeDef(def) {
  let rest = String(def || '').replace(ZERO_WIDTH, '').trim();
  const labels = [];
  while (rest[0] === '(') {
    const end = matchParen(rest);
    if (end < 0) break;
    const inner = rest.slice(1, end).trim();
    const pg = parenGloss(inner);
    if (pg) {
      const all = labels.concat(pg.labels || []);
      return { ...pg.core, tier: labelTier(all), labels: all };
    }
    if (!looksLikeLabelGroup(inner)) break;
    labels.push(...splitLabelGroup(inner));
    rest = rest.slice(end + 1).trimStart();
  }
  const tier = labelTier(labels);
  const core = classifyCore(rest);
  if (core) return { ...core, tier, labels };
  return { kind: 'plain', relation: null, redirectType: null, lemmas: [], tier, labels };
}

module.exports = { analyzeDef, extractLemmas, classifyInflection, matchRedirect, labelTier, stripLabel: null };
