#!/usr/bin/env node
/*
 * check-ste.js — Simplified Technical English checks on procedural content.
 *
 * AUTHORING.md asks that *procedures* be written in Simplified Technical
 * English, derived from ASD-STE100. Conceptual prose is deliberately out of
 * scope: STE was designed for maintenance instructions, and it flattens
 * architecture writing. So this checker reads only the containers that hold
 * steps, and ignores the rest of the page.
 *
 * What counts as a procedure here:
 *   .collapsible-body   the body of a numbered step
 *   <ol><li>            an ordered instruction list
 *
 * What is never read: <pre>, <code>, <kbd>, <script>, <style>, attributes,
 * headings, tables, callouts, and any <ul> (which on this site carries
 * reference lists, not instructions).
 *
 * ── On the dictionary ──────────────────────────────────────────────────────
 * ASD-STE100 has two parts: Part 1 writing rules, Part 2 a controlled
 * dictionary of approved words. Part 2 is copyright ASD, Brussels, all rights
 * reserved, and redistribution is prohibited. This repository is public, so
 * the dictionary is NOT vendored here and never should be.
 *
 * The rules implemented below are structural: sentence length, voice, and
 * sentence shape. They are derived from the specification's rules rather than
 * reproduced from it.
 *
 * If you have obtained the specification from stemg@asd-ste100.org, put a
 * newline-separated word list at the path in STE_DICT (default
 * workspace/ste/approved-words.txt, which is gitignored). When that file
 * exists the vocabulary check runs as well. When it does not, the checker
 * says so once and skips it. Never commit that file.
 *
 * Usage:
 *   node docs/shared/scripts/check-ste.js                  fail on any rise
 *   node docs/shared/scripts/check-ste.js --all            list the backlog
 *   node docs/shared/scripts/check-ste.js --file <path>    one page, verbose
 *   node docs/shared/scripts/check-ste.js --update-baseline
 */

'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const DOCS = path.join(ROOT, 'docs');
const BASELINE_FILE = path.join(__dirname, 'ste-baseline.json');
const STE_DICT = path.join(ROOT, 'workspace', 'ste', 'approved-words.txt');

/* Thresholds. Measured from the four pages written in STE during the 2026-10
 * trial (PR #114), which sit at a mean of 10.0 words and 3% over twenty. The
 * twenty-word limit is the specification's own for procedures. */
const MAX_WORDS = 20;

/* panorama-cli/web-help is a scraped vendor mirror. check-links and
 * check-em-dashes already skip it; so does this. */
const SKIP_PATH_RE = /(^|\/)(web-help|node_modules|\.git)(\/|$)/;

/* Product names, CLI tokens and placeholders that must never be counted as
 * prose words or flagged as unapproved vocabulary. Extend this rather than
 * rewording correct product terminology. */
const TERM_EXEMPT = [
  /\bPAN-OS\b/gi, /\bPanorama\b/gi, /\bPrisma\b/gi, /\bAIRS\b/gi, /\bSCM\b/gi,
  /\bStrata Cloud Manager\b/gi, /\bPortkey\b/gi, /\bTSG\b/gi, /\bVM-Series\b/gi,
  /\bGlobalProtect\b/gi, /\bCloud NGFW\b/gi, /\bNGFW\b/gi, /\bOrganisation ID\b/gi,
  /\bMCP\b/gi, /\bOIDC\b/gi, /\bSAML\b/gi, /\bSCIM\b/gi, /\bJWT\b/gi, /\bKMS\b/gi,
];

/* ── Extraction ──────────────────────────────────────────────────────────── */

function stripUnreadable(html) {
  return html
    .replace(/<(script|style|pre|code|kbd|textarea)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

/* Pull the inner HTML of every region matching an opening tag with a class,
 * tracking nesting so a collapsible inside a collapsible closes correctly. */
function regionsByClass(html, cls) {
  const out = [];
  const open = new RegExp(`<div\\b[^>]*class="[^"]*\\b${cls}\\b[^"]*"[^>]*>`, 'gi');
  let m;
  while ((m = open.exec(html))) {
    let i = m.index + m[0].length;
    let depth = 1;
    const tag = /<\/?div\b[^>]*>/gi;
    tag.lastIndex = i;
    let t;
    while (depth > 0 && (t = tag.exec(html))) {
      depth += t[0].startsWith('</') ? -1 : 1;
      if (depth === 0) { out.push(html.slice(i, t.index)); break; }
    }
  }
  return out;
}

function orderedListItems(html) {
  const out = [];
  const ol = /<ol\b[^>]*>([\s\S]*?)<\/ol>/gi;
  let m;
  while ((m = ol.exec(html))) {
    const li = /<li\b[^>]*>([\s\S]*?)<\/li>/gi;
    let n;
    while ((n = li.exec(m[1]))) out.push(n[1]);
  }
  return out;
}

/* Tables inside a step are reference material, not instructions. Flattening
 * one produces a single run-on "sentence" of cell labels, which is noise
 * rather than a finding, so they are removed before the text is read. */
function toText(fragment) {
  return fragment
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, ' ')
    // Block boundaries terminate a sentence. Without this a heading runs into
    // the paragraph below it and the pair is measured as one long sentence.
    .replace(/<\/(p|li|h[1-6]|div|dt|dd|figcaption|blockquote)\s*>/gi, ' \u0003 ')
    .replace(/<br\s*\/?>/gi, ' \u0003 ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;|&ndash;/gi, ' ')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function sentencesOf(text) {
  // Protect version numbers and abbreviations from the sentence splitter.
  const guarded = text
    .replace(/\b(\d+)\.(\d+)/g, '$1\u0001$2')
    .replace(/\b(e\.g|i\.e|etc|vs|Inc|Ltd|No)\./gi, '$1\u0002');
  return guarded
    // \u0003 marks a block boundary inserted by toText.
    .split(/\u0003|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map(s => s.replace(/\u0001/g, '.').replace(/\u0002/g, '.').trim())
    .filter(s => s.split(/\s+/).length >= 3);
}

function wordCount(sentence) {
  let s = sentence;
  for (const re of TERM_EXEMPT) s = s.replace(re, 'X');
  return s.split(/\s+/).filter(w => /[A-Za-z]/.test(w)).length;
}

const PASSIVE_RE = /\b(is|are|was|were|be|been|being)\s+(?:\w+ly\s+)?(\w+(?:ed|en))\b/i;
/* Common adjectives that end -ed and are not passives. */
const NOT_PASSIVE = /\b(is|are|was|were|be|been|being)\s+(?:\w+ly\s+)?(required|based|named|related|advanced|detailed|limited|enabled|disabled|shared|managed|unexpected|interested|experienced)\b/i;

/* ── Analysis ────────────────────────────────────────────────────────────── */

/* A step body holds two kinds of writing. The instructions and the
 * Verification callout tell the reader what to do and what to confirm, and
 * those are procedures. A warning, danger or note callout explains why
 * something matters, what is uncertain, or what breaks: that is conceptual
 * prose that happens to sit inside a step, and STE flattens it.
 *
 * Measured on the first page converted under this rule, those three callout
 * kinds were 63% of the text the checker read, which is the opposite of
 * "procedures only". They are removed here. callout-success is kept.
 */
const EXPLANATORY_CALLOUT = /<div\b[^>]*class="[^"]*\bcallout-(warning|danger|note)\b[^"]*"[^>]*>/i;

function stripExplanatoryCallouts(html) {
  let out = html;
  for (;;) {
    const m = EXPLANATORY_CALLOUT.exec(out);
    if (!m) return out;
    let i = m.index + m[0].length;
    let depth = 1;
    const tag = /<\/?div\b[^>]*>/gi;
    tag.lastIndex = i;
    let t, end = out.length;
    while (depth > 0 && (t = tag.exec(out))) {
      depth += t[0].startsWith('</') ? -1 : 1;
      if (depth === 0) { end = tag.lastIndex; break; }
    }
    out = out.slice(0, m.index) + ' ' + out.slice(end);
  }
}

function analyze(html, dict) {
  const clean = stripExplanatoryCallouts(stripUnreadable(html));

  // A step body usually contains its own <ol>. Collect the bodies first, then
  // remove them before looking for ordered lists, or every numbered
  // instruction inside a step is measured twice and the baseline is inflated.
  const bodies = regionsByClass(clean, 'collapsible-body');
  let outsideBodies = clean;
  for (const b of bodies) outsideBodies = outsideBodies.replace(b, ' ');

  const fragments = [...bodies, ...orderedListItems(outsideBodies)];

  const findings = [];
  let sentenceCount = 0;

  for (const frag of fragments) {
    const text = toText(frag);
    if (!text) continue;
    for (const sentence of sentencesOf(text)) {
      sentenceCount++;
      const n = wordCount(sentence);
      if (n > MAX_WORDS) {
        findings.push({ rule: 'length', words: n, text: sentence });
      }
      if (PASSIVE_RE.test(sentence) && !NOT_PASSIVE.test(sentence)) {
        findings.push({ rule: 'passive', words: n, text: sentence });
      }
      if (dict) {
        for (const raw of sentence.split(/\s+/)) {
          const w = raw.toLowerCase().replace(/[^a-z-]/g, '');
          if (w.length > 3 && !dict.has(w)) {
            findings.push({ rule: 'vocabulary', word: w, text: sentence });
            break;
          }
        }
      }
    }
  }
  return { findings, sentenceCount };
}

/* ── Walk ────────────────────────────────────────────────────────────────── */

function walk(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, e.name);
    const rel = path.relative(ROOT, abs);
    if (SKIP_PATH_RE.test(rel)) continue;
    if (e.isDirectory()) walk(abs, out);
    else if (e.isFile() && e.name.endsWith('.html')) out.push(abs);
  }
  return out;
}

function loadDict() {
  if (!fs.existsSync(STE_DICT)) return null;
  const words = fs.readFileSync(STE_DICT, 'utf8')
    .split('\n').map(w => w.trim().toLowerCase()).filter(Boolean);
  return new Set(words);
}

function loadBaseline() {
  if (!fs.existsSync(BASELINE_FILE)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
    return parsed.counts || {};
  } catch (err) {
    console.error(`Cannot parse ${BASELINE_FILE}: ${err.message}`);
    process.exit(2);
  }
}

function writeBaseline(counts) {
  const body = {
    _comment: [
      'Known Simplified Technical English violations in procedural content,',
      'per file. Generated by check-ste.js --update-baseline. The check fails',
      'when a count rises above its entry here, or when an unlisted file gains',
      'its first violation. Lower a number only by rewriting the procedure and',
      'running --update-baseline. Never hand-edit this to make a check pass.',
      '',
      'Scope is procedures only: .collapsible-body and <ol><li>. Conceptual',
      'prose is deliberately not checked. See AUTHORING.md.',
    ],
    _thresholds: { maxWords: MAX_WORDS },
    counts,
  };
  fs.writeFileSync(BASELINE_FILE, JSON.stringify(body, null, 2) + '\n');
}

/* ── Main ────────────────────────────────────────────────────────────────── */

function main() {
  const args = process.argv.slice(2);
  const dict = loadDict();

  if (args[0] === '--file') {
    const target = path.resolve(args[1]);
    const { findings, sentenceCount } = analyze(fs.readFileSync(target, 'utf8'), dict);
    console.log(`\n${path.relative(ROOT, target)}  (${sentenceCount} procedural sentence(s))\n`);
    if (!findings.length) { console.log('  No findings.\n'); return 0; }
    for (const f of findings) {
      const label = f.rule === 'length' ? `${f.words} words` : f.rule;
      console.log(`  [${label}] ${f.text.slice(0, 150)}`);
    }
    console.log('');
    return 0;
  }

  const files = walk(DOCS, []);
  const counts = {};
  let totalSentences = 0;
  const detail = {};

  for (const abs of files) {
    const rel = path.relative(ROOT, abs);
    const { findings, sentenceCount } = analyze(fs.readFileSync(abs, 'utf8'), dict);
    totalSentences += sentenceCount;
    if (findings.length) { counts[rel] = findings.length; detail[rel] = findings; }
  }

  if (args.includes('--update-baseline')) {
    writeBaseline(counts);
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    console.log(`\nBaseline written: ${total} finding(s) in ${Object.keys(counts).length} file(s).`);
    console.log(`Scanned ${totalSentences} procedural sentence(s) across ${files.length} page(s).\n`);
    return 0;
  }

  if (args.includes('--all')) {
    const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    console.log(`\nSTE backlog, procedures only. ${rows.length} file(s):\n`);
    for (const [rel, n] of rows) console.log(`  ${String(n).padStart(4)}  ${rel}`);
    const total = rows.reduce((a, r) => a + r[1], 0);
    console.log(`\n  ${total} finding(s) across ${totalSentences} procedural sentence(s).\n`);
    if (!dict) console.log('  Vocabulary check skipped: no dictionary at workspace/ste/approved-words.txt\n');
    return 0;
  }

  const baseline = loadBaseline();
  const risen = [];
  for (const [rel, n] of Object.entries(counts)) {
    const was = baseline[rel] || 0;
    if (n > was) risen.push({ rel, was, now: n });
  }

  if (risen.length) {
    console.log('\ncheck-ste: Simplified Technical English findings above the baseline:\n');
    for (const r of risen) {
      console.log(`  ${r.rel}  (${r.was} allowed, ${r.now} found)`);
      for (const f of (detail[r.rel] || []).slice(0, 3)) {
        const label = f.rule === 'length' ? `${f.words} words` : f.rule;
        console.log(`      [${label}] ${f.text.slice(0, 120)}`);
      }
    }
    console.log('\nProcedures must be written in Simplified Technical English: one');
    console.log('instruction per sentence, active voice, twenty words or fewer.');
    console.log('See the Simplified Technical English section of AUTHORING.md.');
    console.log('Never hand-edit ste-baseline.json to make this pass.\n');
    return 1;
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  console.log(`STE check passed. ${total} known finding(s) in ${Object.keys(counts).length} file(s), none new.`);
  if (!dict) console.log('  (vocabulary check skipped: no dictionary present)');
  return 0;
}

process.exit(main());
