import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(import.meta.url);
const ts = require('typescript');
let JSDOM;
for (const candidate of ['jsdom', '../../bb-plugin-agent-board/node_modules/jsdom/lib/api.js']) {
  try { ({ JSDOM } = require(candidate)); break; } catch {}
}
if (!JSDOM) throw new Error('Install jsdom to run compact DOM regression checks');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bb-trim-test-'));
try {
  fs.writeFileSync(path.join(scratch, 'package.json'), '{"type":"module"}');
  for (const name of ['sidebarMarkers', 'stylesheet', 'dom', 'motion']) {
    const source = fs.readFileSync(new URL(`../lib/${name}.ts`, import.meta.url), 'utf8');
    const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText
      .replace(/from "(\.\/[^".]+)"/g, 'from "$1.js"');
    fs.writeFileSync(path.join(scratch, `${name}.js`), js);
  }
  const dom = new JSDOM('<!doctype html><body><aside data-sidebar="panel"><div id="wa" data-sidebar-windowed-item><div id="a" class="bb-sidebar-hover-actions-row"><a data-sidebar-thread-id="a"></a></div></div><div id="wb" data-sidebar-windowed-item><div id="b" class="bb-sidebar-hover-actions-row"><a data-sidebar-thread-id="b"></a></div></div><div id="p" data-sidebar-windowed-item data-sidebar-windowed-nav="c:proj_personal"></div></aside><main id="chat"></main></body>');
  let reduced = false;
  dom.window.matchMedia = () => ({ matches: reduced });
  for (const key of ['window', 'document', 'Element', 'HTMLElement', 'NodeFilter', 'MutationObserver', 'Event']) globalThis[key] = key === 'window' ? dom.window : dom.window[key];
  globalThis.CSS = { escape: value => value };
  let nextFrame = 0;
  const frames = new Map();
  globalThis.requestAnimationFrame = fn => { frames.set(++nextFrame, fn); return nextFrame; };
  globalThis.cancelAnimationFrame = id => frames.delete(id);
  async function flush() {
    for (let n = 0; n < 100; n++) {
      await Promise.resolve();
      if (!frames.size) return;
      const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn());
    }
    throw new Error('Marker observer failed to settle');
  }
  const styles = await import(pathToFileURL(path.join(scratch, 'stylesheet.js')));
  const managed = new Set(['a', 'b', 'c']);
  const markers = await import(pathToFileURL(path.join(scratch, 'sidebarMarkers.js')));
  markers.syncSidebarMarkers(managed, new Set(['b', 'c']), new Map([['a', 7], ['b', 13], ['c', 19]]));
  await flush();
  assert.equal(document.getElementById('wa').style.getPropertyValue('--bb-trim-margin-delay'), '13ms');
  assert.equal(document.getElementById('wb').style.getPropertyValue('--bb-trim-margin-delay'), '19ms');
  styles.applyHideStylesheet(managed, new Set(['b', 'c']), true);
  await flush();
  assert.equal(document.getElementById('a').hasAttribute('data-sidebar-trim-managed'), true);
  assert.equal(document.getElementById('a').hasAttribute('data-sidebar-trim-hidden'), false);
  assert.equal(document.getElementById('b').hasAttribute('data-sidebar-trim-hidden'), true);
  assert.equal(document.getElementById('p').hasAttribute('data-sidebar-trim-placeholder-hidden'), true);
  const sheet = document.getElementById('bb-plugin-sidebar-trim-rows');
  const css = sheet.textContent;
  assert.ok(css.length < 3000, `Compact CSS exceeded budget: ${css.length}`);
  assert.ok(css.includes('transition:max-height'));
  assert.ok(!css.includes('data-sidebar-thread-id='));
  const inventory = new Set(Array.from({ length: 10000 }, (_, i) => `thread_${i}`));
  inventory.add('a'); inventory.add('b'); inventory.add('c');
  styles.applyHideStylesheet(inventory, new Set(['c']), true);
  await flush();
  assert.equal(sheet.textContent, css, 'Inventory changes must not rewrite compact CSS');
  assert.equal(document.getElementById('b').hasAttribute('data-sidebar-trim-hidden'), false);
  const placeholder = document.getElementById('p');
  placeholder.innerHTML = '<div id="c" class="bb-sidebar-hover-actions-row"><a data-sidebar-thread-id="c"></a></div>';
  await flush();
  assert.equal(placeholder.hasAttribute('data-sidebar-trim-placeholder-hidden'), false);
  assert.equal(document.getElementById('c').hasAttribute('data-sidebar-trim-hidden'), true);
  document.querySelector('#c a').setAttribute('data-sidebar-thread-id', 'a');
  await flush();
  assert.equal(document.getElementById('c').hasAttribute('data-sidebar-trim-hidden'), false);
  const chat = document.getElementById('chat');
  chat.innerHTML = '<a data-sidebar-thread-id="b"></a>';
  await flush();
  assert.equal(chat.querySelector('[data-sidebar-trim-managed]'), null);
  document.querySelector('aside').insertAdjacentHTML('beforeend', '<div>' + '<span></span>'.repeat(500) + '</div>');
  styles.applyHideStylesheet(managed, new Set(['a']), true);
  const firstBatch = [...frames.values()]; frames.clear(); firstBatch.forEach(fn => fn());
  assert.equal(document.getElementById('a').hasAttribute('data-sidebar-trim-hidden'), true);
  styles.applyHideStylesheet(managed, new Set(['b']), true);
  await flush();
  assert.equal(document.getElementById('a').hasAttribute('data-sidebar-trim-hidden'), false,
    'A changed decision must recheck rows already visited in a partial walk');
  reduced = true;
  styles.applyHideStylesheet(managed, new Set(['b']), true);
  await flush();
  assert.ok(sheet.textContent.includes('transition:none!important'));
  reduced = false;
  styles.applyHideStylesheet(inventory, new Set(['b']), false);
  await flush();
  assert.ok(sheet.textContent.length < 3000);
  assert.ok(sheet.textContent.includes('var(--bb-trim-delay,0ms)'));
  assert.ok(document.getElementById('b').style.getPropertyValue('--bb-trim-delay').endsWith('ms'));
  styles.clearHideStylesheet();
  assert.equal(document.querySelector('[data-sidebar-trim-managed],[data-sidebar-trim-hidden],[data-sidebar-trim-placeholder-hidden]'), null);
  document.querySelector('#b a').setAttribute('data-sidebar-thread-id', 'c');
  await flush();
  assert.equal(frames.size, 0, 'Cleanup must stop observing');
  assert.equal(document.querySelector('[style*="--bb-trim-delay"]'), null);
  console.log('PASS: marker lifecycle, materialization, recycled ids, 10,000-thread CSS budget, preserved motion, cleanup');
  dom.window.close();
} finally { fs.rmSync(scratch, { recursive: true, force: true }); }
