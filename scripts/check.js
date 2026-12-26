#!/usr/bin/env node
/**
 * BridgePulse Verification Script
 * Checks: syntax, zero external URLs, .nojekyll, zero /Users/ paths, zero em/en dashes.
 * Exit code 0 = all checks pass, 1 = failures found.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname, relative } from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let passCount = 0;
let failCount = 0;
const failures = [];

function pass(msg) {
  passCount++;
  console.log(`  PASS  ${msg}`);
}

function fail(msg) {
  failCount++;
  failures.push(msg);
  console.log(`  FAIL  ${msg}`);
}

function section(name) {
  console.log(`\n${name}`);
  console.log('-'.repeat(name.length));
}

// ---------------------------------------------------------------------------
// Recursively collect files
// ---------------------------------------------------------------------------

function collectFiles(dir, extensions, excludeDirs = ['.git', 'node_modules']) {
  const files = [];
  const entries = readdirSync(dir);
  for (const entry of entries) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (stat.isDirectory()) {
      if (!excludeDirs.includes(entry)) {
        files.push(...collectFiles(fullPath, extensions, excludeDirs));
      }
    } else if (extensions.includes(extname(entry))) {
      files.push(fullPath);
    }
  }
  return files;
}

// ---------------------------------------------------------------------------
// Check 1: node --check on all JS files
// ---------------------------------------------------------------------------

section('1. JavaScript Syntax Check (node --check)');

const jsFiles = collectFiles(ROOT, ['.js']);
for (const file of jsFiles) {
  const rel = relative(ROOT, file);
  try {
    execSync(`node --check "${file}"`, { stdio: 'pipe' });
    pass(`node --check ${rel}`);
  } catch (err) {
    fail(`node --check ${rel}: ${err.stderr?.toString().trim() || err.message}`);
  }
}

// ---------------------------------------------------------------------------
// Check 2: Zero external runtime URLs in HTML/CSS/JS
// ---------------------------------------------------------------------------

section('2. Zero External Runtime URLs');

const urlPatterns = [
  { pattern: /https?:\/\/(?!localhost|127\.0\.0\.1|www\.w3\.org|w3\.org)/gi, name: 'http(s):// URL' },
  { pattern: /@import\s+url/gi, name: 'CSS @import url' },
  { pattern: /cdn\./gi, name: 'CDN reference' },
  { pattern: /unpkg\.com/gi, name: 'unpkg CDN' },
  { pattern: /cdnjs/gi, name: 'cdnjs CDN' },
  { pattern: /jsdelivr/gi, name: 'jsDelivr CDN' },
  { pattern: /googleapis\.com/gi, name: 'Google APIs' },
  { pattern: /gstatic\.com/gi, name: 'Google Static' },
  { pattern: /fonts\.google/gi, name: 'Google Fonts' },
  { pattern: /cloudflare/gi, name: 'Cloudflare' },
  { pattern: /<script[^>]+src=["']https?:/gi, name: 'External script src' },
  { pattern: /<link[^>]+href=["']https?:/gi, name: 'External link href' },
];

const webFiles = collectFiles(ROOT, ['.html', '.css', '.js']);
// Filter out test files and check script for URL check (they may reference URLs in comments)
const runtimeFiles = webFiles.filter((f) => {
  const rel = relative(ROOT, f);
  return !rel.startsWith('tests/') && !rel.startsWith('scripts/');
});

let urlFound = false;
for (const file of runtimeFiles) {
  const rel = relative(ROOT, file);
  const content = readFileSync(file, 'utf-8');
  for (const { pattern, name } of urlPatterns) {
    const matches = content.match(pattern);
    if (matches) {
      // Filter out SVG namespace and comment references
      const filtered = matches.filter((m) => {
        if (m.includes('w3.org')) return false; // SVG namespace, not a runtime fetch
        return true;
      });
      if (filtered.length > 0) {
        fail(`${rel}: found ${name}: ${filtered.slice(0, 3).join(', ')}`);
        urlFound = true;
      }
    }
  }
}
if (!urlFound) {
  pass(`No external runtime URLs in ${runtimeFiles.length} runtime files`);
}

// Also check for Math.random() in engine and app files
section('2b. Zero Math.random() in engine/app code');

const noRandomFiles = collectFiles(join(ROOT, 'js'), ['.js']);
let randomFound = false;
for (const file of noRandomFiles) {
  const rel = relative(ROOT, file);
  const content = readFileSync(file, 'utf-8');
  // Remove comments before checking
  const withoutComments = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*/g, '');
  if (withoutComments.includes('Math.random')) {
    fail(`${rel}: contains Math.random()`);
    randomFound = true;
  }
}
if (!randomFound) {
  pass(`No Math.random() in ${noRandomFiles.length} JS files under js/`);
}

// ---------------------------------------------------------------------------
// Check 3: .nojekyll is 0 bytes
// ---------------------------------------------------------------------------

section('3. .nojekyll File Check');

try {
  const stat = statSync(join(ROOT, '.nojekyll'));
  if (stat.size === 0) {
    pass('.nojekyll exists and is 0 bytes');
  } else {
    fail(`.nojekyll is ${stat.size} bytes, expected 0`);
  }
} catch {
  fail('.nojekyll file not found');
}

// ---------------------------------------------------------------------------
// Check 4: Zero /Users/ paths in tracked files
// ---------------------------------------------------------------------------

section('4. Zero /Users/ Paths in Tracked Files');

const allFiles = collectFiles(ROOT, ['.js', '.html', '.css', '.json', '.md', '.nojekyll', '.gitignore']);
// Exclude the check script itself and test files (they reference the pattern in detection logic)
const filesToCheck = allFiles.filter((f) => {
  const rel = relative(ROOT, f);
  return !rel.startsWith('scripts/') && !rel.startsWith('tests/');
});
let usersPathFound = false;
for (const file of filesToCheck) {
  const rel = relative(ROOT, file);
  if (rel.startsWith('.git/')) continue;
  try {
    const content = readFileSync(file, 'utf-8');
    // Look for actual user home directory paths (e.g., /Users/name/...)
    if (/\/Users\/[a-z]/i.test(content)) {
      fail(`${rel}: contains /Users/ path`);
      usersPathFound = true;
    }
  } catch {
    // Skip binary files
  }
}
if (!usersPathFound) {
  pass(`No /Users/ paths in ${filesToCheck.length} files`);
}

// ---------------------------------------------------------------------------
// Check 5: Zero em dashes or en dashes in README.md and DEVPOST_SUBMISSION_PACK.md
// ---------------------------------------------------------------------------

section('5. Zero Em/En Dashes in Documentation');

const docFiles = ['README.md', 'DEVPOST_SUBMISSION_PACK.md'];
let dashFound = false;
for (const docFile of docFiles) {
  try {
    const content = readFileSync(join(ROOT, docFile), 'utf-8');
    const emDashCount = (content.match(/\u2014/g) || []).length; // em dash
    const enDashCount = (content.match(/\u2013/g) || []).length; // en dash
    if (emDashCount > 0 || enDashCount > 0) {
      fail(`${docFile}: found ${emDashCount} em dashes and ${enDashCount} en dashes`);
      dashFound = true;
    } else {
      pass(`${docFile}: no em/en dashes`);
    }
  } catch {
    fail(`${docFile}: file not found`);
    dashFound = true;
  }
}

// ---------------------------------------------------------------------------
// Check 6: AI disclosure present in docs
// ---------------------------------------------------------------------------

section('6. AI-Assisted Development Disclosure');

for (const docFile of docFiles) {
  try {
    const content = readFileSync(join(ROOT, docFile), 'utf-8').toLowerCase();
    if (content.includes('ai-assisted') || content.includes('ai assisted') || content.includes('artificial intelligence')) {
      pass(`${docFile}: contains AI disclosure`);
    } else {
      fail(`${docFile}: missing AI-assisted development disclosure`);
    }
  } catch {
    // Already reported in check 5
  }
}

// ---------------------------------------------------------------------------
// Check 7: Required files exist
// ---------------------------------------------------------------------------

section('7. Required Files Exist');

const requiredFiles = [
  'index.html',
  'styles.css',
  'package.json',
  'LICENSE',
  'js/app.js',
  'js/engine/beam.js',
  'js/engine/fatigue.js',
  'js/engine/pavement.js',
  'js/engine/optimizer.js',
  'js/engine/presets.js',
  'js/engine/export.js',
  'scripts/check.js',
  '.nojekyll',
  '.gitignore',
];

for (const file of requiredFiles) {
  try {
    statSync(join(ROOT, file));
    pass(`${file} exists`);
  } catch {
    fail(`${file} is missing`);
  }
}

// ---------------------------------------------------------------------------
// Check 8: Test files exist
// ---------------------------------------------------------------------------

section('8. Test Files Exist');

const testFiles = collectFiles(join(ROOT, 'tests'), ['.js']);
if (testFiles.length >= 4) {
  pass(`Found ${testFiles.length} test files`);
} else {
  fail(`Expected at least 4 test files, found ${testFiles.length}`);
}

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

console.log('\n' + '='.repeat(50));
console.log(`Results: ${passCount} passed, ${failCount} failed`);
console.log('='.repeat(50));

if (failCount > 0) {
  console.log('\nFailures:');
  for (const f of failures) {
    console.log(`  - ${f}`);
  }
  process.exit(1);
} else {
  console.log('\nAll checks passed.');
  process.exit(0);
}
