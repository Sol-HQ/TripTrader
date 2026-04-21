#!/usr/bin/env node
// @ts-check
/**
 * generate-config-map.mjs
 *
 * Walks the repo and emits docs/CONFIG-MAP.md — the single-source-of-truth
 * map of every configurable knob in KnighTrader:
 *
 *   - Every `process.env.X` read across apps/, services/, supabase/
 *   - Every .env.example declaration across the repo
 *   - Hard-coded wallet addresses / canonical mints in lib/tokens.ts
 *
 * For each env var the report shows:
 *   - tier (SECRET / PUBLIC / CONFIG)
 *   - usage count, files that read it (with line numbers)
 *   - whether it's declared in any .env.example
 *   - plain-English description pulled from the nearest comment in the
 *     .env.example where it's declared, when one exists
 *
 * Run manually: `node scripts/generate-config-map.mjs`
 *     or:      `pnpm config-map`
 *
 * Intentionally zero dependencies so it runs on a fresh clone without
 * `pnpm install` ever having been executed.
 */

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// ────────────────────────────────────────────────────────────────────────
//  Config
// ────────────────────────────────────────────────────────────────────────
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

const SCAN_ROOTS = ['apps', 'services', 'supabase', 'scripts'];
const IGNORE_DIR = new Set([
  'node_modules',
  '.next',
  '.turbo',
  'dist',
  'build',
  '.git',
  '.vercel',
  'coverage',
  '__generated__',
]);
const CODE_EXTS = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.sql']);

const OUTPUT_PATH = join(ROOT, 'docs', 'CONFIG-MAP.md');

// Regexes — kept deliberately simple so the scanner is fast + predictable.
// Require 2+ chars so stray `process.env.X` in JSDoc / examples don't register
// as real variables (the generator's own comments would otherwise self-match).
const ENV_READ = /process\.env\.([A-Z_][A-Z0-9_]+)/g;
const ENV_EXAMPLE_DECL = /^([A-Z_][A-Z0-9_]+)=/;

// Platform-provided env vars. These are set by the hosting/runtime, not by
// the operator, and it's normal for them to appear in code without an
// `.env.example` declaration.
const PLATFORM_VARS = new Set([
  'NODE_ENV',
  'VERCEL',
  'VERCEL_ENV',
  'VERCEL_URL',
  'CI',
  'NEXT_RUNTIME',
]);

// ────────────────────────────────────────────────────────────────────────
//  Utilities
// ────────────────────────────────────────────────────────────────────────
function* walk(dir) {
  for (const ent of readdirSync(dir)) {
    if (IGNORE_DIR.has(ent)) continue;
    const full = join(dir, ent);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) yield* walk(full);
    else yield full;
  }
}

function classify(name) {
  if (/_PRIVATE_KEY$|_SECRET_KEY$/.test(name)) return 'SECRET-WALLET';
  if (/^TELEGRAM_BOT_TOKEN$|_TOKEN$|_KEY$|_SECRET$|_API_KEY$|_ACCESS_TOKEN$/.test(name)) {
    return name.startsWith('NEXT_PUBLIC_') ? 'PUBLIC-BUNDLED' : 'SECRET';
  }
  if (name.startsWith('NEXT_PUBLIC_')) return 'PUBLIC-BUNDLED';
  if (/URL$|_URI$|_ENDPOINT$/.test(name)) return 'CONFIG-URL';
  return 'CONFIG';
}

function tierBadge(t) {
  switch (t) {
    case 'SECRET-WALLET': return '\ud83d\udd10 WALLET';
    case 'SECRET':         return '\ud83d\udd12 SECRET';
    case 'PUBLIC-BUNDLED': return '\ud83c\udf0d PUBLIC';
    case 'CONFIG-URL':     return '\ud83d\udd17 URL';
    default:                return '\u2699\ufe0f  CONFIG';
  }
}

function describeTier(t) {
  switch (t) {
    case 'SECRET-WALLET':
      return 'PRIMARY-only. Never in Vercel. Signing key \u2014 losing it = losing funds.';
    case 'SECRET':
      return 'Server-only. Safe in Vercel env vars. Never `NEXT_PUBLIC_`.';
    case 'PUBLIC-BUNDLED':
      return 'Shipped to browser at build time. Anyone who views source can read it.';
    case 'CONFIG-URL':
      return 'Endpoint string. Check scope before putting in a public bundle.';
    default:
      return 'Plain config value \u2014 flags, thresholds, toggles.';
  }
}

// ────────────────────────────────────────────────────────────────────────
//  Scan
// ────────────────────────────────────────────────────────────────────────
const envUsages = new Map(); // name -> [{file, line}]
const envExampleDecls = new Map(); // name -> [{file, line, description}]

function scanCodeFile(absPath) {
  const ext = absPath.slice(absPath.lastIndexOf('.')).toLowerCase();
  if (!CODE_EXTS.has(ext)) return;
  let text;
  try { text = readFileSync(absPath, 'utf-8'); } catch { return; }
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    ENV_READ.lastIndex = 0;
    while ((m = ENV_READ.exec(line))) {
      const name = m[1];
      const entry = envUsages.get(name) ?? [];
      entry.push({ file: relative(ROOT, absPath).replace(/\\/g, '/'), line: i + 1 });
      envUsages.set(name, entry);
    }
  }
}

function scanEnvExampleFile(absPath) {
  let text;
  try { text = readFileSync(absPath, 'utf-8'); } catch { return; }
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const m = ENV_EXAMPLE_DECL.exec(line);
    if (!m) continue;
    const name = m[1];
    // Pull the nearest comment block above as the description.
    const descriptionLines = [];
    for (let j = i - 1; j >= Math.max(0, i - 6); j--) {
      const t = lines[j].trim();
      if (!t.startsWith('#')) break;
      const stripped = t.replace(/^#+\s?/, '');
      if (!stripped) break;
      descriptionLines.unshift(stripped);
    }
    const entry = envExampleDecls.get(name) ?? [];
    entry.push({
      file: relative(ROOT, absPath).replace(/\\/g, '/'),
      line: i + 1,
      description: descriptionLines.join(' ').trim(),
    });
    envExampleDecls.set(name, entry);
  }
}

function scanAll() {
  for (const r of SCAN_ROOTS) {
    const abs = join(ROOT, r);
    try { statSync(abs); } catch { continue; }
    for (const f of walk(abs)) {
      if (f.endsWith('.env.example')) scanEnvExampleFile(f);
      else scanCodeFile(f);
    }
  }
  // Top-level .env.example too.
  const topExample = join(ROOT, '.env.example');
  try { statSync(topExample); scanEnvExampleFile(topExample); } catch { /* no-op */ }
}

// ────────────────────────────────────────────────────────────────────────
//  Canonical on-chain addresses (hard-coded mints / wallet address refs)
// ────────────────────────────────────────────────────────────────────────
function scanHardcodedAddresses() {
  const tokensFile = join(ROOT, 'apps', 'ops-console', 'lib', 'tokens.ts');
  const results = [];
  try {
    const text = readFileSync(tokensFile, 'utf-8');
    const mintRe = /mint:\s*'([1-9A-HJ-NP-Za-km-z]{32,44})'[\s\S]{0,200}?symbol:\s*'([^']+)'[\s\S]{0,200}?name:\s*'([^']+)'/g;
    let m;
    while ((m = mintRe.exec(text))) {
      results.push({ mint: m[1], symbol: m[2], name: m[3] });
    }
  } catch {
    // lib/tokens.ts may have been restructured.
  }
  return results;
}

// ────────────────────────────────────────────────────────────────────────
//  Render
// ────────────────────────────────────────────────────────────────────────
function renderMarkdown() {
  const now = new Date().toISOString();
  const allNames = new Set([...envUsages.keys(), ...envExampleDecls.keys()]);
  const sorted = [...allNames].sort();

  const grouped = {
    'SECRET-WALLET': [],
    'SECRET': [],
    'PUBLIC-BUNDLED': [],
    'CONFIG-URL': [],
    'CONFIG': [],
  };
  for (const name of sorted) {
    const tier = classify(name);
    grouped[tier].push(name);
  }

  const sections = [];
  sections.push(
    `# KnighTrader Config Map`,
    ``,
    `> Generated by \`scripts/generate-config-map.mjs\` on ${now}.`,
    `> Do not edit by hand \u2014 run \`pnpm config-map\` to refresh.`,
    ``,
    `This is the single source of truth for **every knob in the project**.`,
    `If it's configurable, it's in this map. Columns:`,
    ``,
    `- **Tier** \u2014 blast radius if leaked. See "Tier legend" below.`,
    `- **Declared** \u2014 is it in an \`.env.example\`? If yes, there is authoritative`,
    `  docs you can diff against. If no, the variable is only referenced in code.`,
    `- **Used** \u2014 number of code sites that read it. 0 means orphan \u2014 candidate`,
    `  for removal from \`.env.example\`.`,
    `- **Read by** \u2014 up to 6 call sites. Full list is at the bottom of each entry.`,
    ``,
    `---`,
    ``,
    `## Tier legend`,
    ``,
    `| Badge | Where it lives | Notes |`,
    `|---|---|---|`,
    `| \ud83d\udd10 WALLET | PRIMARY \`.env.local\` only | Signing keys. **Never** Vercel. |`,
    `| \ud83d\udd12 SECRET | PRIMARY + Vercel (server) | API keys, PAT, bearer tokens. |`,
    `| \ud83c\udf0d PUBLIC | shipped in browser bundle | \`NEXT_PUBLIC_*\` + anything in client code; visible to anyone. |`,
    `| \ud83d\udd17 URL | endpoint strings | Usually fine to publish, but double-check scope on private RPCs. |`,
    `| \u2699\ufe0f CONFIG | flags & thresholds | Plain config; safe anywhere. |`,
    ``,
    `---`,
    ``,
    `## Summary`,
    ``,
    `| Tier | Count |`,
    `|---|---|`,
    `| \ud83d\udd10 WALLET  | ${grouped['SECRET-WALLET'].length} |`,
    `| \ud83d\udd12 SECRET  | ${grouped['SECRET'].length} |`,
    `| \ud83c\udf0d PUBLIC  | ${grouped['PUBLIC-BUNDLED'].length} |`,
    `| \ud83d\udd17 URL     | ${grouped['CONFIG-URL'].length} |`,
    `| \u2699\ufe0f CONFIG  | ${grouped['CONFIG'].length} |`,
    `| **TOTAL** | **${sorted.length}** |`,
    ``,
    `---`,
    ``,
  );

  for (const tier of Object.keys(grouped)) {
    const names = grouped[tier];
    if (names.length === 0) continue;
    sections.push(`## ${tierBadge(tier)}`, ``, `_${describeTier(tier)}_`, ``);
    for (const name of names) {
      const uses = envUsages.get(name) ?? [];
      const decls = envExampleDecls.get(name) ?? [];
      const isPlatform = PLATFORM_VARS.has(name);
      const declared = decls.length > 0
        ? 'yes'
        : isPlatform
          ? '_platform-provided_'
          : '**no**';
      const description = decls.find((d) => d.description)?.description
        ?? (isPlatform ? '_Set automatically by the runtime/platform._' : '_(no description in .env.example)_');

      sections.push(`### \`${name}\``);
      sections.push('');
      sections.push(`${description}`);
      sections.push('');
      sections.push(`- **Declared:** ${declared} ${decls.length > 0 ? `(${decls.map((d) => `\`${d.file}:${d.line}\``).join(', ')})` : ''}`);
      sections.push(`- **Code reads:** ${uses.length}`);
      if (uses.length > 0) {
        const byFile = new Map();
        for (const u of uses) {
          const list = byFile.get(u.file) ?? [];
          list.push(u.line);
          byFile.set(u.file, list);
        }
        const rows = [...byFile.entries()].slice(0, 12);
        sections.push(`- **Read by:**`);
        for (const [f, lines] of rows) {
          sections.push(`   - \`${f}\` : L${lines.slice(0, 6).join(', L')}${lines.length > 6 ? ` (+${lines.length - 6} more)` : ''}`);
        }
        if (byFile.size > 12) {
          sections.push(`   - _\u2026 and ${byFile.size - 12} more files_`);
        }
      } else {
        sections.push(`- **Read by:** _(no code references \u2014 orphan)_`);
      }
      sections.push('');
    }
    sections.push(`---`, ``);
  }

  const addresses = scanHardcodedAddresses();
  if (addresses.length > 0) {
    sections.push(`## Hard-coded on-chain addresses`, ``);
    sections.push(`Pulled from \`apps/ops-console/lib/tokens.ts\`. Edit that file`);
    sections.push(`to add / remove blessed tokens; Quick-Add stores everything else`);
    sections.push(`in the \`watchlists\` Supabase table.`);
    sections.push(``);
    sections.push(`| Symbol | Name | Mint |`);
    sections.push(`|---|---|---|`);
    for (const a of addresses) {
      sections.push(`| \`${a.symbol}\` | ${a.name} | \`${a.mint}\` |`);
    }
    sections.push(``);
  }

  sections.push(
    `## Housekeeping`,
    ``,
    `- Orphan vars (declared but never read) are a cleanup target \u2014 they`,
    `  confuse onboarding. Grep for the name; if truly unused, delete from`,
    `  the relevant \`.env.example\`.`,
    `- Undeclared vars (code reads but no \`.env.example\` entry) should get`,
    `  documented. Operators can't set what they don't know about.`,
    `- \ud83c\udf0d PUBLIC entries above go into the browser bundle. Before adding`,
    `  a new \`NEXT_PUBLIC_*\` var, ask whether a server-side proxy + the`,
    `  non-public equivalent is possible (see \`lib/teo-config.ts\` for the`,
    `  pattern).`,
    ``,
  );

  return sections.join('\n');
}

// ────────────────────────────────────────────────────────────────────────
//  Main
// ────────────────────────────────────────────────────────────────────────
scanAll();
const md = renderMarkdown();
writeFileSync(OUTPUT_PATH, md, 'utf-8');
const vars = new Set([...envUsages.keys(), ...envExampleDecls.keys()]);
console.log(
  `config-map: wrote ${relative(ROOT, OUTPUT_PATH).replace(/\\/g, '/')} ` +
    `(${vars.size} vars, ${envUsages.size} referenced in code, ` +
    `${envExampleDecls.size} declared in .env.example files)`,
);
