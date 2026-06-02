#!/usr/bin/env node
/**
 * claudit — audit what Claude Code loads into context at session start.
 *
 * Why this exists
 * ---------------
 * Claude Code reads memory files (CLAUDE.md / CLAUDE.local.md) into the context
 * window at the START OF EVERY SESSION — before your first prompt. Per the docs,
 * splitting instructions into `@path` imports helps organization but DOES NOT
 * reduce context: imported files are expanded inline and still load at launch.
 *
 * The trap: a tidy-looking CLAUDE.md that `@imports` a pile of rule files quietly
 * loads ALL of them, every session, whether the task needs them or not. You pay
 * those tokens on turn one and on every /compact.
 *
 * The escape hatch (also documented): nested CLAUDE.md files in subdirectories are
 * NOT loaded at launch — they load only when Claude reads a file in that subtree.
 * So the fix is usually to convert eager `@imports` into an on-demand routing
 * table (plain path references Claude reads when a task matches) plus subtree-scoped
 * CLAUDE.md files.
 *
 * This tool measures the eager load, shows the biggest offenders, and tells you
 * what's already on-demand (and therefore free at startup).
 *
 * Usage:
 *   node claudit.js [path-to-project]   # defaults to cwd
 *   node claudit.js --json              # machine-readable output
 *   node claudit.js --no-user           # skip ~/.claude user memory
 *
 * Token numbers are estimates (~4 chars/token). For exact counts use a tokenizer;
 * the ratios and the offender ranking are what you act on.
 *
 * MIT licensed. No dependencies. Reads files; never writes or sends anything.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

// ---- args ----------------------------------------------------------------
const argv = process.argv.slice(2);
const asJson = argv.includes('--json');
const skipUser = argv.includes('--no-user');
const targetArg = argv.find((a) => !a.startsWith('--'));
const startDir = path.resolve(targetArg || process.cwd());

const MAX_IMPORT_DEPTH = 5; // Claude Code resolves nested imports up to 5 levels
const CHARS_PER_TOKEN = 4; // rough industry heuristic for mixed prose/code
const BIG_FILE_LINES = 200; // docs note: files over ~200 lines hurt adherence

// ---- ansi helpers (degrade gracefully when piped) -------------------------
const tty = process.stdout.isTTY && !asJson;
const c = (code) => (s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = c('1');
const dim = c('2');
const red = c('31');
const green = c('32');
const yellow = c('33');
const cyan = c('36');

const estTokens = (chars) => Math.round(chars / CHARS_PER_TOKEN);
const fmt = (n) => n.toLocaleString('en-US');

// ---- read a file safely ---------------------------------------------------
function readFileSafe(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Strip fenced code blocks and inline code spans before scanning for imports.
 * Claude Code does NOT evaluate @imports inside code, so neither do we —
 * otherwise documentation examples would be miscounted as real imports.
 */
function stripCode(md) {
  return md
    .replace(/```[\s\S]*?```/g, '') // fenced blocks
    .replace(/~~~[\s\S]*?~~~/g, '') // alt fenced blocks
    .replace(/`[^`\n]*`/g, ''); // inline spans
}

/** Find @import directives in a memory file's body. */
function findImports(md) {
  const body = stripCode(md);
  const out = [];
  // @path tokens: @ followed by a path-like run, stopping at whitespace.
  const re = /(^|\s)@([^\s)]+)/g;
  let m;
  while ((m = re.exec(body)) !== null) {
    const raw = m[2].replace(/[.,;:]+$/, ''); // trim trailing punctuation
    if (raw) out.push(raw);
  }
  return out;
}

/** Resolve an @import path the way Claude Code does: relative to the importing file. */
function resolveImport(spec, fromFile) {
  if (spec.startsWith('~')) {
    return path.join(os.homedir(), spec.slice(1).replace(/^[/\\]/, ''));
  }
  if (path.isAbsolute(spec)) return spec;
  return path.resolve(path.dirname(fromFile), spec);
}

// ---- expand a root memory file + its eager imports ------------------------
const visited = new Set();
const nodes = []; // { file, chars, lines, depth, root, viaImport }

function ingest(file, depth, rootLabel, viaImport) {
  const abs = path.resolve(file);
  if (visited.has(abs)) return;
  if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return;
  visited.add(abs);

  const text = readFileSafe(abs);
  if (text == null) return;

  const chars = text.length;
  const lines = text.split('\n').length;
  nodes.push({ file: abs, chars, lines, depth, root: rootLabel, viaImport });

  if (depth >= MAX_IMPORT_DEPTH) return;
  for (const spec of findImports(text)) {
    ingest(resolveImport(spec, abs), depth + 1, rootLabel, spec);
  }
}

// ---- collect the eager-load set (what loads at session start) -------------
// 1. cwd -> filesystem root: any CLAUDE.md / CLAUDE.local.md along the way.
const chain = [];
let cur = startDir;
while (true) {
  chain.push(cur);
  const parent = path.dirname(cur);
  if (parent === cur) break;
  cur = parent;
}
for (const dir of chain) {
  ingest(path.join(dir, 'CLAUDE.md'), 0, 'project chain', null);
  ingest(path.join(dir, 'CLAUDE.local.md'), 0, 'project chain', null);
  // a project may keep memory under .claude/
  ingest(path.join(dir, '.claude', 'CLAUDE.md'), 0, 'project chain', null);
}

// 2. user memory
if (!skipUser) {
  ingest(path.join(os.homedir(), '.claude', 'CLAUDE.md'), 0, 'user memory', null);
  ingest(path.join(os.homedir(), '.claude', 'CLAUDE.local.md'), 0, 'user memory', null);
}

// 3. managed policy (org-wide, cannot be excluded)
const policyPaths =
  process.platform === 'darwin'
    ? ['/Library/Application Support/ClaudeCode/CLAUDE.md']
    : ['/etc/claude-code/CLAUDE.md'];
for (const p of policyPaths) ingest(p, 0, 'managed policy', null);

// ---- find on-demand memory (nested CLAUDE.md under cwd, NOT loaded at launch)
const onDemand = [];
function scanSubtree(dir, depth) {
  if (depth > 6) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      scanSubtree(full, depth + 1);
    } else if (e.name === 'CLAUDE.md' && full !== path.join(startDir, 'CLAUDE.md')) {
      const text = readFileSafe(full);
      if (text != null) onDemand.push({ file: full, chars: text.length });
    }
  }
}
scanSubtree(startDir, 0);

// ---- crunch numbers -------------------------------------------------------
const totalChars = nodes.reduce((s, n) => s + n.chars, 0);
const totalTokens = estTokens(totalChars);
const importCount = nodes.filter((n) => n.viaImport).length;
const bigFiles = nodes.filter((n) => n.lines > BIG_FILE_LINES);
const offenders = [...nodes].sort((a, b) => b.chars - a.chars);

const rel = (p) => {
  const r = path.relative(startDir, p);
  return r.startsWith('..') ? p.replace(os.homedir(), '~') : r;
};

// ---- json mode ------------------------------------------------------------
if (asJson) {
  console.log(
    JSON.stringify(
      {
        startDir,
        estimatedStartupTokens: totalTokens,
        totalBytes: totalChars,
        eagerFileCount: nodes.length,
        importCount,
        filesOver200Lines: bigFiles.map((n) => ({ file: n.file, lines: n.lines })),
        eagerlyLoaded: offenders.map((n) => ({
          file: n.file,
          source: n.root,
          viaImport: n.viaImport || null,
          bytes: n.chars,
          lines: n.lines,
          estTokens: estTokens(n.chars),
        })),
        onDemandNestedClaudeMd: onDemand.map((n) => ({
          file: n.file,
          bytes: n.chars,
          estTokens: estTokens(n.chars),
        })),
      },
      null,
      2
    )
  );
  process.exit(0);
}

// ---- human report ---------------------------------------------------------
const line = dim('─'.repeat(60));
console.log('');
console.log(bold(cyan('  Claude Code — Session-Start Context Audit')));
console.log(dim('  ' + startDir));
console.log('  ' + line);

if (nodes.length === 0) {
  console.log('');
  console.log('  No CLAUDE.md / CLAUDE.local.md found in the load path.');
  console.log(dim('  Nothing loads at session start from memory files. ✓'));
  console.log('');
  process.exit(0);
}

// headline
console.log('');
console.log(
  '  ' +
    bold('~' + fmt(totalTokens) + ' tokens') +
    ' load before your first prompt' +
    dim('  (' + fmt(totalChars) + ' bytes across ' + nodes.length + ' files)')
);
const pctOf200k = ((totalTokens / 200000) * 100).toFixed(1);
console.log(dim('  ≈ ' + pctOf200k + '% of a 200k context window, every session.'));

// eager imports flag
console.log('');
if (importCount > 0) {
  console.log(
    '  ' +
      yellow('⚠ ' + importCount + ' file(s) pulled in via @import') +
      ' — these load eagerly,'
  );
  console.log(dim('    every session, regardless of whether the task needs them.'));
} else {
  console.log('  ' + green('✓ No @import chains') + ' — nothing is eagerly fanned out.');
}

// big files
if (bigFiles.length > 0) {
  console.log('');
  console.log('  ' + yellow('⚠ ' + bigFiles.length + ' file(s) over ' + BIG_FILE_LINES + ' lines') +
    ' — large memory files');
  console.log(dim('    consume more context and can reduce instruction adherence.'));
}

// offender table
console.log('');
console.log('  ' + bold('Biggest contributors to startup load:'));
console.log('');
const top = offenders.slice(0, 12);
for (const n of top) {
  const share = ((n.chars / totalChars) * 100).toFixed(0).padStart(3) + '%';
  const toks = ('~' + fmt(estTokens(n.chars))).padStart(8);
  const tag = n.viaImport ? yellow('@import') : dim(n.root);
  console.log(
    '  ' + dim(share) + '  ' + toks + dim(' tok') + '  ' + rel(n.file) + '  ' + tag
  );
}
if (offenders.length > top.length) {
  console.log(dim('  … and ' + (offenders.length - top.length) + ' more'));
}

// on-demand (the good column)
console.log('');
if (onDemand.length > 0) {
  const odTokens = estTokens(onDemand.reduce((s, n) => s + n.chars, 0));
  console.log(
    '  ' +
      green('✓ ' + onDemand.length + ' nested CLAUDE.md file(s)') +
      ' load ON DEMAND' +
      dim(' (~' + fmt(odTokens) + ' tok)')
  );
  console.log(dim('    These cost nothing at startup — only when Claude touches that subtree.'));
}

// verdict
console.log('');
console.log('  ' + line);
console.log('');
if (importCount > 0 || totalTokens > 8000) {
  console.log('  ' + bold(yellow('Opportunity:')) + ' a chunk of this could be on-demand.');
  console.log('');
  console.log(dim('  The pattern that usually wins:'));
  console.log(dim('   • Keep the root CLAUDE.md lean (under ~200 lines).'));
  console.log(dim('   • Replace eager @imports of task-specific rules with a routing'));
  console.log(dim('     table — plain path references Claude reads when a task matches.'));
  console.log(dim('   • Push subtree-specific rules into a CLAUDE.md inside that subtree,'));
  console.log(dim('     so they load only when Claude works there.'));
  console.log('');
  console.log(dim('  See the companion CLAUDE.routing-template.md for the shape.'));
} else {
  console.log('  ' + green('Looks lean.') + ' Startup load is modest and not fanned out by imports.');
}
console.log('');
