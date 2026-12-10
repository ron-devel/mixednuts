import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const home = readFileSync('src/index.html', 'utf8');
const linked = [...home.matchAll(/href="\/([^"]+)\/"/g)].map((m) => m[1]);
const folders = readdirSync('src/nuts', { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => `nuts/${entry.name}`);

test('every nut on the home page exists', () => {
  assert.ok(linked.length > 0);
  for (const path of linked) assert.ok(existsSync(`src/${path}/index.html`), `${path} has no page`);
});
test('every nut in the bag is on the home page', () => {
  for (const path of folders) assert.ok(linked.includes(path), `${path} is not linked from the home page`);
});
test('every nut shows the stage and the version, and leads back home', () => {
  for (const path of folders) {
    const page = readFileSync(`src/${path}/index.html`, 'utf8');
    for (const part of ['class="stage"', 'class="version"', 'src="/build.js"', 'src="/app.js"', 'href="/"']) {
      assert.ok(page.includes(part), `${path} lacks ${part}`);
    }
  }
});
