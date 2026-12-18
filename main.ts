// SPDX-License-Identifier: MIT
// Flatten a JSON array of objects into a dotted-column CSV table.
// Columns are discovered through a trie keyed by individual path segments,
// so repeated rows never rebuild or re-hash long dotted names; a dotted key
// and the equivalent nested path resolve to the same trie node (same column).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const inDir = process.env.MAKEFUN_INPUT_DIR || '/input';
const outDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
const file = readdirSync(inDir)[0];
const rows = JSON.parse(readFileSync(inDir + '/' + file, 'utf8'));

// Trie node: { name: full dotted name, idx: column index, kids: {key: node} }
const root = { name: '', idx: -1, col: 0, kids: Object.create(null) };
const byName = Object.create(null); // dotted name -> node (merges dotted keys)
const names = []; // every column name, first-seen order

function child(node, key) {
  let c = node.kids[key];
  if (c === undefined) {
    const name = node === root ? key : node.name + '.' + key;
    c = byName[name];
    if (c === undefined) {
      c = { name, idx: -1, col: 0, kids: Object.create(null) };
      byName[name] = c;
    }
    node.kids[key] = c;
  }
  return c;
}

// CSV-escape one field: quote only when it holds , " LF or CR.
const NEEDS_QUOTE = /[",\n\r]/;
function esc(s) {
  return NEEDS_QUOTE.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// An array cell is its compact JSON text. That text never holds a literal
// LF or CR (JSON escapes them), so only a comma or a quote forces quoting.
function escArray(v) {
  const s = JSON.stringify(v);
  if (s.indexOf('"') >= 0) return '"' + s.replace(/"/g, '""') + '"';
  return s.indexOf(',') >= 0 ? '"' + s + '"' : s;
}

// Walk one object, appending [node, cell, node, cell, ...] to `flat`.
function walk(obj, node, flat) {
  for (const key in obj) {
    const v = obj[key];
    const c = child(node, key);
    if (v === null) {
      flat.push(c, '');
      if (!c.col) { c.col = 1; names.push(c.name); }
    } else if (typeof v === 'object') {
      if (Array.isArray(v)) {
        flat.push(c, escArray(v));
        if (!c.col) { c.col = 1; names.push(c.name); }
      } else {
        walk(v, c, flat);
      }
    } else if (typeof v === 'string') {
      flat.push(c, esc(v));
      if (!c.col) { c.col = 1; names.push(c.name); }
    } else if (typeof v === 'number') {
      flat.push(c, '' + v);
      if (!c.col) { c.col = 1; names.push(c.name); }
    } else { // boolean
      flat.push(c, v ? 'true' : 'false');
      if (!c.col) { c.col = 1; names.push(c.name); }
    }
  }
}

const flatRows = new Array(rows.length);
for (let i = 0; i < rows.length; i++) {
  const flat = [];
  walk(rows[i], root, flat);
  flatRows[i] = flat;
}

names.sort(); // JavaScript default order: UTF-16 code units
const nCols = names.length;
for (let i = 0; i < nCols; i++) byName[names[i]].idx = i;

const out = [];
out.push(names.map(esc).join(','), '\n');

// Cached runs of commas for sparse rows.
const commaRuns = [''];
function commas(n) {
  let s = commaRuns[n];
  if (s === undefined) s = commaRuns[n] = ','.repeat(n);
  return s;
}

for (let r = 0; r < flatRows.length; r++) {
  const flat = flatRows[r];
  const n = flat.length / 2;
  if (n === 0) {
    out.push(nCols > 1 ? commas(nCols - 1) : '', '\n');
  } else if (n * 2 >= nCols) {
    // Dense row: fill a full-width array and join it.
    const cells = new Array(nCols).fill('');
    for (let i = 0; i < flat.length; i += 2) cells[flat[i].idx] = flat[i + 1];
    out.push(cells.join(','), '\n');
  } else {
    // Sparse row: insertion-sort the few entries by column, then emit
    // comma runs for the gaps instead of materialising empty cells.
    for (let i = 2; i < flat.length; i += 2) {
      const node = flat[i], cell = flat[i + 1], idx = node.idx;
      let j = i - 2;
      while (j >= 0 && flat[j].idx > idx) {
        flat[j + 2] = flat[j];
        flat[j + 3] = flat[j + 1];
        j -= 2;
      }
      flat[j + 2] = node;
      flat[j + 3] = cell;
    }
    let pos = 0; // column of the previous entry (virtual entry before 0)
    for (let i = 0; i < flat.length; i += 2) {
      const idx = flat[i].idx;
      out.push(commas(i === 0 ? idx : idx - pos), flat[i + 1]);
      pos = idx;
    }
    const tail = nCols - 1 - pos;
    if (tail > 0) out.push(commas(tail));
    out.push('\n');
  }
}

writeFileSync(outDir + '/' + file.replace(/\.in$/, '.out'), out.join(''));
