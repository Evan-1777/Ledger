#!/usr/bin/env node
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const webRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(webRoot);

const errors = [];

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

// 1. Verify tokens.css & primitives.css match .ui-design v3.3.0
const syncedFiles = [
  ['.ui-design/tokens/tokens.css', 'src/styles/tokens.css'],
  ['.ui-design/primitives/primitives.css', 'src/styles/primitives.css'],
];
for (const [specRel, webRel] of syncedFiles) {
  try {
    const specBuf = readFileSync(join(repoRoot, specRel));
    const webBuf = readFileSync(join(webRoot, webRel));
    if (sha256(specBuf) !== sha256(webBuf)) {
      errors.push(`web/${webRel} 与 ${specRel} 摘要不一致`);
    }
  } catch (err) {
    errors.push(`读取 ${webRel} 失败: ${err.message}`);
  }
}

// 2. Verify style import order in src/main.tsx: tokens.css -> primitives.css -> index.css
const mainTsx = readFileSync(join(webRoot, 'src', 'main.tsx'), 'utf8');
const tokensIdx = mainTsx.indexOf('./styles/tokens.css');
const primitivesIdx = mainTsx.indexOf('./styles/primitives.css');
const appCssIdx = mainTsx.indexOf('./index.css');
if (!(tokensIdx >= 0 && primitivesIdx > tokensIdx && appCssIdx > primitivesIdx)) {
  errors.push('src/main.tsx 样式导入顺序错误，必须为 tokens.css -> primitives.css -> index.css');
}

// 3. Scan src/ (excluding vendor-copied src/styles/tokens.css & src/styles/primitives.css)
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx|css)$/.test(name)) out.push(full);
  }
  return out;
}

const allFiles = walk(join(webRoot, 'src')).filter((file) => {
  const rel = relative(webRoot, file);
  return (
    rel !== 'src/styles/tokens.css' &&
    rel !== 'src/styles/primitives.css' &&
    !rel.startsWith('src/ui/')
  );
});

const hexColorRe = /#[0-9a-fA-F]{3,8}\b/g;
const hardcodedColorUtilityRe = /\b(?:bg|text|border)-(?:white|black)\b/g;
const legacyTokenRe = /--ui-control-switcher-outline|--ui-shadow-float|@radix-ui\/themes/;
const legacyVersionRe = /v0\.4\.0|v0\.3\.0|v0\.2\.\d|v0\.1\.\d/;
const coarseAnyPointerRe = /any-pointer\s*:\s*coarse/;
const visibleShortcutRe = /<kbd\b|⌘K|⌘N|⌘↵/;

for (const file of allFiles) {
  const rel = relative(webRoot, file);
  const content = readFileSync(file, 'utf8');
  const lines = content.split('\n');
  const isCss = rel.endsWith('.css');

  lines.forEach((line, idx) => {
    const allowHex =
      rel === 'src/state/PreferencesContext.tsx' || rel === 'src/native/lifecycle.ts';
    const stripped = isCss ? line.replace(/\/\*.*?\*\//g, '') : line.replace(/\/\/.*$/, '');
    if (!allowHex && !isCss) {
      const hexHits = stripped.match(hexColorRe);
      if (hexHits) {
        errors.push(`${rel}:${idx + 1} 存在硬编码色值 (${hexHits.join(', ')})，请改用语义 Token`);
      }
    }
    if (!isCss) {
      const utilHits = stripped.match(hardcodedColorUtilityRe);
      if (utilHits) {
        errors.push(`${rel}:${idx + 1} 存在硬编码黑白工具类 (${utilHits.join(', ')})，请改用语义 Token`);
      }
      if (visibleShortcutRe.test(stripped)) {
        errors.push(`${rel}:${idx + 1} 存在可见快捷键字符或 <kbd> 标签，请移除`);
      }
    }
    if (legacyTokenRe.test(stripped)) {
      errors.push(`${rel}:${idx + 1} 残留已废弃依赖或令牌: ${line.trim()}`);
    }
    if (coarseAnyPointerRe.test(stripped)) {
      errors.push(`${rel}:${idx + 1} 禁止使用 any-pointer: coarse，请改为 (hover: none) and (pointer: coarse)`);
    }
    if (legacyVersionRe.test(line)) {
      errors.push(`${rel}:${idx + 1} 残留旧规范版本标记: ${line.trim()}`);
    }
  });
}

if (errors.length > 0) {
  console.error(`Token & spec static check failed (${errors.length}):`);
  for (const err of errors) console.error(`  - ${err}`);
  process.exit(1);
}
console.log(`Token & spec static check passed (${allFiles.length} files verified against .ui-design v3.3.0).`);
