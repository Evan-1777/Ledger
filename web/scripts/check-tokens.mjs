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

// 1. Verify web/src/styles/tokens.css matches .ui-design/tokens/tokens.css
const specTokensPath = join(repoRoot, '.ui-design', 'tokens', 'tokens.css');
const webTokensPath = join(webRoot, 'src', 'styles', 'tokens.css');
try {
  const specBuf = readFileSync(specTokensPath);
  const webBuf = readFileSync(webTokensPath);
  if (sha256(specBuf) !== sha256(webBuf)) {
    errors.push('web/src/styles/tokens.css 与 .ui-design/tokens/tokens.css 摘要不一致');
  }
} catch (err) {
  errors.push(`读取 tokens.css 失败: ${err.message}`);
}

// 2. Verify style import order in src/main.tsx
const mainTsx = readFileSync(join(webRoot, 'src', 'main.tsx'), 'utf8');
const radixIdx = mainTsx.indexOf("@radix-ui/themes/styles.css");
const tokensIdx = mainTsx.indexOf("./styles/tokens.css");
const appCssIdx = mainTsx.indexOf("./index.css");
if (!(radixIdx >= 0 && tokensIdx > radixIdx && appCssIdx > tokensIdx)) {
  errors.push('src/main.tsx 样式导入顺序错误，必须为 Radix -> tokens.css -> index.css');
}

// 3. Scan src/ for forbidden hardcoded colors, legacy v0.2.2 comments, or dead TODO markers in UI
function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const tsFiles = walk(join(webRoot, 'src'));
const hexColorRe = /#[0-9a-fA-F]{3,8}\b/g;
const hardcodedColorUtilityRe = /\b(?:bg|text|border)-(?:white|black)\b/g;
const legacyVersionRe = /v0\.2\.\d|v0\.1\.\d|v0\.3\.0/;

for (const file of tsFiles) {
  const rel = relative(webRoot, file);
  const content = readFileSync(file, 'utf8');
  const lines = content.split('\n');

  lines.forEach((line, idx) => {
    // Allow explicit splash hex sync in PreferencesContext.tsx and native status bar colors in lifecycle.ts
    const allowHex =
      rel === 'src/state/PreferencesContext.tsx' || rel === 'src/native/lifecycle.ts';
    const stripped = line.replace(/\/\/.*$/, '');
    if (!allowHex) {
      const hexHits = stripped.match(hexColorRe);
      if (hexHits) {
        errors.push(`${rel}:${idx + 1} 存在硬编码色值 (${hexHits.join(', ')})，请改用语义 Token`);
      }
    }
    const utilHits = stripped.match(hardcodedColorUtilityRe);
    if (utilHits) {
      errors.push(`${rel}:${idx + 1} 存在硬编码黑白工具类 (${utilHits.join(', ')})，请改用语义 Token`);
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
console.log(`Token & spec static check passed (${tsFiles.length} files verified against .ui-design).`);
