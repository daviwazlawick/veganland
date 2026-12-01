// Uso: node scripts/check-i18n.mjs [--strict]
// 1) Confere se todas as chaves existem nas 6 línguas (src/i18n e src/v2/strings.js).
// 2) Lista texto literal dentro de <Text> nas telas (aviso; com --strict também falha).
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const LANGS = ['pt', 'en', 'es', 'fr', 'de', 'it'];
const strict = process.argv.includes('--strict');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'i18n-'));
let failed = false;

async function load(file, name) {
  const out = path.join(tmp, name + '.mjs');
  fs.writeFileSync(out, fs.readFileSync(file, 'utf8'));
  return import(pathToFileURL(out).href);
}
function flatten(o, p = '', acc = new Set()) {
  for (const [k, v] of Object.entries(o || {})) {
    const key = p ? `${p}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, acc);
    else acc.add(key);
  }
  return acc;
}
function parity(label, byLang) {
  const all = new Set(LANGS.flatMap(l => [...byLang[l]]));
  let n = 0;
  for (const l of LANGS) {
    const missing = [...all].filter(k => !byLang[l].has(k));
    if (missing.length) {
      n += missing.length;
      console.log(`  [${label}] ${l}: faltam ${missing.length}: ${missing.slice(0, 8).join(', ')}${missing.length > 8 ? ' …' : ''}`);
    }
  }
  return n;
}

const app = {};
for (const l of LANGS) app[l] = flatten((await load(path.join(ROOT, 'src/i18n', `${l}.js`), `app-${l}`)).default);
const v2mod = await load(path.join(ROOT, 'src/v2/strings.js'), 'v2');
const v2 = {};
for (const l of LANGS) v2[l] = flatten(v2mod.s2(l));
console.log('Paridade de chaves');
const missing = parity('i18n', app) + parity('v2', v2);
if (missing) failed = true; else console.log('  ok: todas as chaves existem nas 6 línguas');

const dirs = ['src/screens', 'src/v2', 'src/components'];
const ALLOW = /^(kcal|ml|kg|cm|min|reps|g|NovaQI|VeganLand|AI|OK|PDF|Apple|Google|Anthropic|Claude)$/i;
const hits = [];
function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (p.endsWith('.js') && !p.includes('strings')) scan(p);
  }
}
function scan(p) {
  const lines = fs.readFileSync(p, 'utf8').split('\n');
  lines.forEach((line, i) => {
    const re = /<Text[^>]*>([^<{}]+)</g;
    let m;
    while ((m = re.exec(line))) {
      const txt = m[1].trim();
      if (txt.length < 3 || !/[A-Za-zÀ-ÿ]{3,}/.test(txt) || ALLOW.test(txt)) continue;
      hits.push(`${path.relative(ROOT, p)}:${i + 1}: ${txt}`);
    }
  });
}
for (const d of dirs) walk(path.join(ROOT, d));
console.log(`\nTexto literal em <Text>: ${hits.length}`);
hits.slice(0, 40).forEach(h => console.log('  ' + h));
if (hits.length > 40) console.log(`  … +${hits.length - 40}`);
if (strict && hits.length) failed = true;
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
