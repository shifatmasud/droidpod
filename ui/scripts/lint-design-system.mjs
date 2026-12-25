#!/usr/bin/env node
/**
 * Shade-DS design-system lint for the DroidPod owner UI (ui/).
 *
 * Fails (exit 1) on hardcoded design values outside the token files:
 *   1. colors      hex / rgb() / hsl() / named CSS colors
 *   2. borders     plain CSS border / borderWidth / borderStyle /
 *                  borderColor / outline, except `none`/`0` resets.
 *                  Borders must use Theme.tsx getBorder1px /
 *                  getBorder1pxEdge / getOutline2px (custom 1px
 *                  box-shadow technique, never a plain CSS border).
 *   3. spacing     px/rem/em literals (except 0) and non-zero numeric
 *                  literals for margin/padding/gap/width/height/
 *                  fontSize/borderRadius/letterSpacing/inset/etc.
 *                  Use shadeTokens.Space/Radius/Type/Height (theme.ts)
 *                  or the theme-shim equivalents in core components.
 *   4. raw controls <button>/<input> outside src/shared/components/core/**
 *                  (the reusable Shade-DS primitives define them once;
 *                  pages/shells must reuse Button/Input/Toggle/
 *                  SegmentedTab). <select>/<textarea> anywhere: add a
 *                  core component first, never a one-off raw control.
 *   5. fonts       literal fontFamily values (use shadeFonts tokens).
 *
 * Token files (the only place raw values may live):
 *   src/shared/theme.ts, src/shared/components/core/sub-components/theme-shim.ts
 * index.html may carry a meta theme-color hex only when that exact
 * value exists in theme.ts (pre-JS browser chrome).
 *
 * Run: npm run lint:ds   (also wired into CI's ui job)
 * Self-test: node scripts/lint-design-system.mjs --self-test
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const TOKEN_FILES = new Set([
  'src/shared/theme.ts',
  'src/shared/components/core/sub-components/theme-shim.ts',
]);
const NAMED_COLORS = [
  'white', 'black', 'red', 'blue', 'green', 'yellow', 'purple',
  'orange', 'pink', 'gray', 'grey', 'brown', 'cyan', 'magenta',
];
const SPACING_PROPS = [
  'margin', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft',
  'padding', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
  'gap', 'rowGap', 'columnGap',
  'width', 'height', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight',
  'fontSize', 'lineHeight', 'letterSpacing', 'fontWeight',
  'borderRadius', 'top', 'left', 'right', 'bottom', 'inset', 'flexBasis',
];

/** Blank out comments, preserving line numbers and string contents. */
function stripComments(src) {
  let out = '';
  let i = 0;
  let state = 'code';
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1] ?? '';
    if (state === 'code') {
      if (c === '/' && n === '/') { state = 'line'; out += '  '; i += 2; }
      else if (c === '/' && n === '*') { state = 'block'; out += '  '; i += 2; }
      else if (c === "'") { state = 'sq'; out += c; i += 1; }
      else if (c === '"') { state = 'dq'; out += c; i += 1; }
      else if (c === '`') { state = 'tpl'; out += c; i += 1; }
      else { out += c; i += 1; }
    } else if (state === 'line') {
      if (c === '\n') { state = 'code'; out += c; } else out += ' ';
      i += 1;
    } else if (state === 'block') {
      if (c === '*' && n === '/') { state = 'code'; out += '  '; i += 2; }
      else { out += c === '\n' ? '\n' : ' '; i += 1; }
    } else {
      out += c;
      if (c === '\\') { out += n; i += 2; continue; }
      if ((state === 'sq' && c === "'") || (state === 'dq' && c === '"') ||
          (state === 'tpl' && c === '`')) state = 'code';
      if (c === '\n' && state !== 'tpl') state = 'code';
      i += 1;
    }
  }
  return out;
}

export function lintSource(rawSrc, relPath, tokenHexes = new Set()) {
  const violations = [];
  if (TOKEN_FILES.has(relPath)) return violations;
  const src = stripComments(rawSrc);
  const lines = src.split('\n');
  const isCore = relPath.startsWith('src/shared/components/core/');
  const isHtml = relPath.endsWith('.html');
  const push = (line, rule, text) =>
    violations.push({ file: relPath, line, rule, text: text.trim().slice(0, 160) });

  lines.forEach((text, idx) => {
    const line = idx + 1;
    for (const m of text.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) {
      const allowedMeta = isHtml && /name="theme-color"/.test(text) &&
        tokenHexes.has(m[0].toLowerCase());
      if (!allowedMeta) push(line, 'hardcoded-color', `${m[0]} — use a shadeTokens color token`);
    }
    if (/\b(?:rgba?|hsla?)\s*\(/.test(text)) {
      push(line, 'hardcoded-color', 'rgb()/hsl() literal — use a shadeTokens color token');
    }
    const named = new RegExp(
      `(?:color|background|backgroundColor|fill|stroke|borderColor)\\s*:\\s*['"](${NAMED_COLORS.join('|')})['"]`);
    if (named.test(text)) push(line, 'hardcoded-color', 'named CSS color — use a shadeTokens color token');

    const borderDecl = text.match(
      /\b(border|borderTop|borderRight|borderBottom|borderLeft|borderWidth|borderStyle|borderColor|outline)\s*:\s*([^,}\n]+)/);
    if (borderDecl) {
      const value = borderDecl[2].trim();
      const isReset = /^['"]?(none|0)['"]?$/.test(value) || value === '0';
      if (!isReset) {
        push(line, 'plain-border',
          `${borderDecl[1]}: ${value} — use getBorder1px/getBorder1pxEdge/getOutline2px`);
      }
    }
    if (isHtml && /\bborder\s*:\s*(?!none\b|0\b)/.test(text)) {
      push(line, 'plain-border', 'plain CSS border in index.html');
    }

    for (const m of text.matchAll(/(?<![\w$.])(\d+(?:\.\d+)?)(px|rem|em)\b/g)) {
      if (Number(m[1]) !== 0) {
        push(line, 'hardcoded-spacing', `${m[0]} — use shadeTokens.Space/Radius/Type`);
      }
    }
    const propRe = new RegExp(
      `\\b(${SPACING_PROPS.join('|')})\\s*:\\s*(-?\\d+(?:\\.\\d+)?)\\b`, 'g');
    for (const m of text.matchAll(propRe)) {
      if (Number(m[2]) !== 0) {
        push(line, 'hardcoded-spacing', `${m[1]}: ${m[2]} — use a shadeTokens token`);
      }
    }
    for (const m of text.matchAll(/\b(width|height|size)=\{(\d+(?:\.\d+)?)\}/g)) {
      if (Number(m[2]) !== 0) {
        push(line, 'hardcoded-spacing', `${m[1]}={${m[2]}} — use a shadeTokens token`);
      }
    }

    for (const m of text.matchAll(/<(button|input|select|textarea)\b/g)) {
      if ((m[1] === 'button' || m[1] === 'input') && isCore) continue;
      push(line, 'raw-control',
        `<${m[1]}> — reuse the Shade-DS core component (Button/Input/Toggle/SegmentedTab)`);
    }

    const font = text.match(/\bfontFamily\s*:\s*['"]([^'"]+)['"]/);
    if (font && !/inherit/.test(font[1])) {
      push(line, 'hardcoded-font', `fontFamily: '${font[1]}' — use shadeFonts tokens`);
    }
  });
  return violations;
}

function collect(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) collect(p, acc);
    else if (/\.(ts|tsx|css)$/.test(name)) acc.push(p);
  }
  return acc;
}

function selfTest() {
  const bad = [
    "const a = <button style={{ color: '#fff', padding: '10px 14px', border: '1px solid red', fontSize: 14 }}>x</button>;",
    "const b = <input style={{ marginTop: 8 }} />;",
    "const c = { background: 'rgb(1,2,3)', width: 720, fontFamily: 'system-ui' };",
  ].join('\n');
  const found = lintSource(bad, 'src/App.tsx');
  const rules = new Set(found.map((v) => v.rule));
  const need = ['hardcoded-color', 'plain-border', 'hardcoded-spacing', 'raw-control', 'hardcoded-font'];
  const missing = need.filter((r) => !rules.has(r));
  const clean = lintSource(
    "const ok = <Button label='x' style={{ padding: S.XL, ...getBorder1px(c), border: 'none', margin: 0 }} />;",
    'src/App.tsx');
  if (missing.length || clean.length) {
    console.error('lint self-test FAILED', { missing, clean });
    process.exit(1);
  }
  console.log(`lint self-test ok (${found.length} seeded violations caught, clean sample passes)`);
}

if (process.argv.includes('--self-test')) {
  selfTest();
} else {
  const themeSrc = readFileSync(join(root, 'src/shared/theme.ts'), 'utf8');
  const tokenHexes = new Set(
    [...themeSrc.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()));
  const files = [...collect(join(root, 'src')), join(root, 'index.html')];
  let all = [];
  for (const file of files) {
    const rel = relative(root, file).split(sep).join('/');
    all = all.concat(lintSource(readFileSync(file, 'utf8'), rel, tokenHexes));
  }
  if (all.length) {
    console.error(`Shade-DS lint: ${all.length} violation(s)\n`);
    for (const v of all) console.error(`${v.file}:${v.line} [${v.rule}] ${v.text}`);
    console.error('\nFix by reusing Shade-DS tokens/components (src/shared/theme.ts, src/shared/components/core/*).');
    process.exit(1);
  }
  console.log(`Shade-DS lint ok: 0 violations in ${files.length} UI files`);
}
