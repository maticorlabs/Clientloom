// The build check: every source file must be valid, and every relative import must exist.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = ['src', 'public', 'test', 'tools'].flatMap((folder) => fs.readdirSync(path.join(root, folder), { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(root, folder, f)));
const problems = [];
const exportsOf = new Map();
const parsed = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  try {
    const module = new vm.SourceTextModule(text, { identifier: file });
    parsed.push([file, module]);
    const names = new Set([...text.matchAll(/^export\s+(?:async\s+)?(?:const|let|function\*?|class)\s+([\w$]+)/gm)].map((m) => m[1]));
    for (const m of text.matchAll(/^export\s*\{([^}]+)\}/gm)) for (const part of m[1].split(',')) if (part.trim()) names.add(part.trim().split(/\s+as\s+/).at(-1));
    exportsOf.set(file, names);
  } catch (error) {
    problems.push(`${path.relative(root, file)}: ${error.message}`);
  }
  if (file.includes(`${path.sep}public${path.sep}`) && /\.innerHTML|insertAdjacentHTML|document\.write|\beval\(/.test(text)) problems.push(`${path.relative(root, file)}: inserts HTML from text`);
}
for (const [file] of parsed) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/^import\s+(?:([\w$]+)\s*,?\s*)?(?:\{([^}]*)\})?\s*(?:from\s*)?'(\.[^']+)'/gm)) {
    const target = path.resolve(path.dirname(file), m[3]);
    if (!exportsOf.has(target)) { problems.push(`${path.relative(root, file)}: ${m[3]} does not exist`); continue; }
    for (const part of (m[2] ?? '').split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0];
      if (name && !exportsOf.get(target).has(name)) problems.push(`${path.relative(root, file)}: ${m[3]} has no export "${name}"`);
    }
  }
}
if (problems.length) {
  process.stderr.write(`${problems.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write(`${files.length} files checked, no problems.\n`);
