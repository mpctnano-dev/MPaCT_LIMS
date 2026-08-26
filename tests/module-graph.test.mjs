import assert from 'node:assert/strict';
import { access, readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

const jsDir = new URL('../js/', import.meta.url);
const moduleNames = (await readdir(jsDir)).filter((name) => name.endsWith('.js'));

test('every relative import in js/ resolves to a file that exists', async () => {
  const missing = [];
  for (const name of moduleNames) {
    const source = await readFile(new URL(name, jsDir), 'utf8');
    for (const [, specifier] of source.matchAll(/from\s+'(\.\/[^']+)'/g)) {
      try {
        await access(new URL(specifier, jsDir));
      } catch {
        missing.push(`${name} -> ${specifier}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('every module referenced by a page script exists', async () => {
  const siteDir = new URL('../', import.meta.url);
  const pages = (await readdir(siteDir)).filter((name) => name.endsWith('.html'));
  const missing = [];
  for (const page of pages) {
    const html = await readFile(new URL(page, siteDir), 'utf8');
    for (const [, source] of html.matchAll(/<script[^>]+src="([^"]+)"/g)) {
      if (source.startsWith('http')) continue;
      try {
        await access(new URL(source, siteDir));
      } catch {
        missing.push(`${page} -> ${source}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});
