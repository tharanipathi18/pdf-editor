import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptsDir, '..');

const testFiles = fs
  .readdirSync(scriptsDir)
  .filter((name) => name.startsWith('test-') && name.endsWith('.js'))
  .sort();

if (testFiles.length === 0) {
  console.error('No scripts/test-*.js files found.');
  process.exit(1);
}

const results = [];

for (const fileName of testFiles) {
  const fullPath = path.join(scriptsDir, fileName);
  console.log(`\n=== Running scripts/${fileName} ===`);
  const res = spawnSync(process.execPath, [fullPath], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  const ok = !res.error && res.status === 0;
  results.push({
    fileName,
    ok,
    status: res.status,
    signal: res.signal,
    error: res.error ? res.error.message : null,
  });
}

const passed = results.filter((r) => r.ok).length;
const failed = results.length - passed;

console.log('\n=== JS Test Summary ===');
for (const r of results) {
  if (r.ok) {
    console.log(`  PASS  scripts/${r.fileName}`);
  } else {
    const reason = r.error || (r.signal ? `signal ${r.signal}` : `exit ${r.status}`);
    console.log(`  FAIL  scripts/${r.fileName} (${reason})`);
  }
}
console.log(`Total: ${results.length}, Passed: ${passed}, Failed: ${failed}`);

process.exit(failed > 0 ? 1 : 0);
