// Run with the locked HYPERFRAMES_CLI, HYPERFRAMES_DEPENDENCY_MODULE_ROOT and Chrome path.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';

const cli = process.env.HYPERFRAMES_CLI;
assert(cli, 'Expected the locked HYPERFRAMES_CLI');
const require = createRequire(cli);
const puppeteer = require('puppeteer-core');
const sharp = require('sharp');
const npm = path.join(process.env.HYPERFRAMES_DEPENDENCY_MODULE_ROOT, 'node_modules');
const python = process.env.PYTHON || 'python3';
const work = process.cwd();
const card = '.studio/designs/history-map';
const hostFont = '.studio/fonts/source-han-sans/SourceHanSansCN-Regular.otf';
const license = '.studio/fonts/source-han-sans/LICENSE.txt';
const root = await fs.mkdtemp(path.join(await fs.realpath(os.tmpdir()), 'cross-card-page-'));
const assetConfig = path.join(root, 'assets.json');
const pythonEnv = {...process.env, HYPERFRAMES_AI_CONFIG: '', HYPERFRAMES_AI_WORK_ROOT: '', HYPERFRAMES_AI_ASSET_ROOT: '',
  HYPERFRAMES_AI_ASSET_CONFIG: assetConfig, HYPERFRAMES_AI_RESOLVED_CONFIG: '', HYPERFRAMES_AI_HOME: '', HYPERFRAMES_AI_REVIEW: '0'};
const hostLock = {schema_version: 1, resolver_version: 1, contract_version: 1, assets: [], ratio: '16:9',
  capabilities: {bindings: {theme: 'optional', background: 'optional'}},
  selection: {theme: null, background: null, motion: {}}, parameters: {theme: {}, background: {}, motion: {}},
  card_fonts: {fonts: [{family: 'Host', path: 'host.otf', license: 'LICENSE.txt'}]}};
const writeJson = (file, value) => fs.writeFile(file, JSON.stringify(value));
const copy = async (source, target) => {
  await fs.mkdir(path.dirname(target), {recursive: true});
  await fs.copyFile(source, target);
};
const tool = path.join(root, 'tool');
const fixtureCard = path.join(tool, card);
const project = path.join(root, 'project');
const binding = path.join(root, 'binding.json');
const install = async (target, ref) => {
  await writeJson(binding, {schema_version: 3, component_ref: ref, scene: 'S01', usage: {role: 'auxiliary', required: true}});
  return JSON.parse(execFileSync(python, ['-B', '-c', `
import sys
from pathlib import Path
sys.path.insert(0, '.studio')
from work import main
raise SystemExit(main(['--json', 'component', 'install', sys.argv[1], '--project', sys.argv[2],
                     '--binding-file', sys.argv[3]], root=Path(sys.argv[4])))
`, ref, target, binding, tool], {env: pythonEnv, encoding: 'utf8'}));
};
let cases = 0;
async function inspect(target, duration = 6) {
  const request = path.join(root, 'request.json');
  await writeJson(request, {project: target, scenes: [{id: 'S01', start: 0, duration}]});
  const result = JSON.parse(execFileSync(process.execPath, ['.studio/text_inventory.mjs', request],
    {encoding: 'utf8', timeout: 120_000}));
  assert.equal(result.complete, true);
  return result;
}

let browser;
try {
  await fs.mkdir(project);
  await writeJson(assetConfig, {asset_root: path.join(root, 'store'), asset_source_roots: [root]});
  await copy('windows-npm.lock.json', path.join(tool, 'windows-npm.lock.json'));
  await copy(path.join(npm, 'three/build/three.min.js'), path.join(tool, 'runtime/npm/node_modules/three/build/three.min.js'));
  for (const script of ['gsap.min.js', 'MotionPathPlugin.min.js']) {
    await copy(path.join(npm, 'gsap/dist', script), path.join(tool, 'runtime/npm/node_modules/gsap/dist', script));
  }
  await copy(path.join(card, 'design.json'), path.join(fixtureCard, 'design.json'));
  await fs.cp(path.join(card, 'assets/map-page'), path.join(fixtureCard, 'assets/map-page'), {recursive: true});
  const installed = await install(project, 'history-map/map-page');
  const entry = installed.component.vendor_path + '/index.js';
  assert.equal(entry, 'vendor/components/history-map/map-page/v1/index.js');
  assert.equal((JSON.parse(await fs.readFile(path.join(project, 'project-config.json'), 'utf8'))).snapshot_dependencies[0],
    'runtime/three.min.js');
  await copy(hostFont, path.join(project, 'host.otf'));
  await copy(license, path.join(project, 'LICENSE.txt'));
  await copy('.studio/runtime/appearance.js', path.join(project, 'runtime/appearance.js'));
  await writeJson(path.join(project, 'appearance-lock.json'), hostLock);
  await fs.writeFile(path.join(project, 'index.html'), `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<style>
  body {margin:0; background:#221810}
  main, section, canvas, .hf-page-overlay {position:absolute; inset:0; width:1920px; height:1080px}
  #title, #captions {position:absolute; right:40px; bottom:80px; color:white; font-size:44px}
  #captions {bottom:20px}
</style>
<main data-composition-id="page-fixture" data-start="0" data-duration="6" data-width="1920" data-height="1080">
  <div id="stage" data-hf-layer="stage">
    <section id="wrapper" style="display:none" data-hf-page="p1" data-hf-page-asset="history-map/map-page">
      <canvas width="1920" height="1080"></canvas>
      <div class="hf-page-overlay"></div>
      <div id="isolated" data-hf-layer="text" data-appearance-text data-appearance-card
           style="font-family:monospace;color:red;background-color:blue"></div>
    </section>
    <div id="title" data-hf-layer="text" data-appearance-text>历史地图</div>
    <div id="captions" data-hf-layer="captions">字幕</div>
  </div>
</main>
<script src="runtime/three.min.js"></script><script src="runtime/appearance.js"></script>
<script type="module">
  import * as page from './${entry}';
  const stage = document.getElementById('stage'), wrapper = document.getElementById('wrapper');
  let appearance, instance;
  const ready = (async () => {
    appearance = await HarnessAppearance.load();
    appearance.theme = {tokens: {colors: {text: '#ffffff'}, surface: {color: '#000000'}}};
    instance = page.create({canvas: wrapper.querySelector('canvas'), overlay: wrapper.querySelector('.hf-page-overlay'),
      fontFamily: appearance.fontFamily, seed: 101, quality: 'medium'});
    await instance.ready;
    instance.apply(0);
    window.hiddenLayout = instance.layoutAt(0);
    HarnessAppearance.apply(stage, appearance);
    wrapper.style.display = 'block';
    instance.apply(0);
  })();
  function onSeek(event) {
    const pending = ready.then(() => instance.apply(event.detail.time));
    event.detail.waitUntil?.(pending);
  }
  window.addEventListener('hf-seek', onSeek);
  window.__example = {ready, get instance() { return instance; }, meta: page.meta, dispose() {
    window.removeEventListener('hf-seek', onSeek);
    instance.dispose();
    appearance.dispose();
  }};
</script>`);

  browser = await puppeteer.launch({executablePath: process.env.HYPERFRAMES_BROWSER_PATH || process.env.CHROME_PATH || '/usr/bin/google-chrome',
    headless: true, args: process.platform === 'linux' || process.env.HYPERFRAMES_BROWSER_NO_SANDBOX === '1' ? ['--no-sandbox'] : []});
  const page = await browser.newPage();
  const errors = [], denied = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewport({width: 1920, height: 1080, deviceScaleFactor: 1});
  await page.setRequestInterception(true);
  let serving = project;
  page.on('request', async request => {
    const url = new URL(request.url());
    if (url.protocol === 'data:') return request.continue();
    if (url.pathname === '/favicon.ico') return request.abort();
    try {
      assert.equal(url.origin, 'http://fixture.test');
      const file = await fs.realpath(path.join(serving, decodeURIComponent(url.pathname)));
      assert(file.startsWith(serving + path.sep));
      const types = {'.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
        '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.webp': 'image/webp'};
      await request.respond({status: 200, body: await fs.readFile(file),
        contentType: types[path.extname(file)] || 'application/octet-stream'});
    } catch (error) { denied.push(`${url.href} ${error.message}`); await request.abort(); }
  });
  await page.goto('http://fixture.test/index.html');
  const initial = await page.evaluate(async () => {
    await window.__example.ready;
    const {instance, meta} = window.__example;
    const isolated = document.querySelector('#isolated').style;
    let rejectsTexture;
    try { instance.textureFrame(1.5); } catch (error) { rejectsTexture = error instanceof TypeError; }
    return {hidden: window.hiddenLayout, meta, rejectsTexture,
      isolated: [isolated.fontFamily, isolated.color, isolated.backgroundColor],
      sources: window.__hfTextSources.size, isSet: window.__hfTextSources instanceof Set};
  });
  assert.deepEqual(initial.hidden, []);
  assert.equal(initial.meta.surface, 'composite');
  assert.equal(initial.meta.textureFrame, 'none');
  assert.equal(initial.rejectsTexture, true);
  assert.deepEqual(initial.isolated, ['monospace', 'red', 'blue']);
  assert.equal(initial.sources, 1);
  assert.equal(initial.isSet, true);

  const seek = seconds => page.evaluate(async seconds => {
    const pending = [];
    window.dispatchEvent(new CustomEvent('hf-seek', {detail: {time: seconds, waitUntil: promise => pending.push(promise)}}));
    await Promise.all(pending);
  }, seconds);
  const screenshot = async () => {
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    return Buffer.from(await page.screenshot());
  };
  let first, repeated, lastLayout;
  const times = [0, 1.5, 3.5, 5.2, 1.5];
  for (const [index, time] of times.entries()) {
    await seek(time);
    const layout = await page.evaluate(time => window.__example.instance.layoutAt(time), time);
    assert(layout.length > 0);
    for (const {x, y, w, h} of layout) assert(w > 0 && h > 0 && x >= 120 && y >= 110 && x + w <= 1800 && y + h <= 800);
    if (index === 1) { first = await screenshot(); lastLayout = layout; }
    if (index === times.length - 1) { repeated = await screenshot(); assert.deepEqual(layout, lastLayout); }
  }
  const [pixels, repeatedPixels] = await Promise.all([first, repeated].map(frame => sharp(frame).raw().toBuffer()));
  assert.equal(pixels.length, repeatedPixels.length);
  let maximum = 0;
  for (let i = 0; i < pixels.length; i++) maximum = Math.max(maximum, Math.abs(pixels[i] - repeatedPixels[i]));
  assert(maximum <= 1, `seek pixel delta ${maximum}/255`);
  const direct = await inspect(project);
  assert.equal(direct.dom_fonts?.coverage, true, JSON.stringify(direct.dom_fonts));
  assert.equal(direct.page_fonts?.coverage, true, JSON.stringify(direct.page_fonts));
  cases++;

  await page.evaluate(() => { window.__example.dispose(); window.__example.dispose(); });
  assert.deepEqual(await page.evaluate(() => ({sources: window.__hfTextSources.size,
    plates: document.querySelectorAll('.hm-page-plate').length, sheets: [...document.styleSheets].filter(sheet => sheet.href?.endsWith('map-page.css')).length})),
  {sources: 0, plates: 0, sheets: 0});
  const disposed = await screenshot();
  await seek(5.2);
  assert.deepEqual(await screenshot(), disposed);
  cases++;

  // Materialize and run the intact world/plates example, hiding only its overlay for initialization.
  const example = path.join(root, 'history-example');
  execFileSync(python, ['-B', '.studio/design_examples.py', 'history-map', '--output', example, '--runtime-root', tool], {env: pythonEnv});
  const exampleHtml = path.join(example, 'index.html');
  const html = (await fs.readFile(exampleHtml, 'utf8')).replace('id="map-text"', 'id="map-text" style="display:none"')
    .replace('<script type="module" src="scene.js">', `<script>
      window.addEventListener('hf-seek', () => { document.querySelector('#map-text').style.display = 'block'; });
    </script><script type="module" src="scene.js">`);
  await fs.writeFile(exampleHtml, html);
  serving = example;
  await page.setCacheEnabled(false);
  await page.goto('http://fixture.test/index.html');
  const hidden = await page.evaluate(async () => {
    await window.__example.ready;
    return window.__example.film.layoutAt(2);
  });
  assert.deepEqual(hidden, []);
  await seek(2);
  const examplePlates = await page.evaluate(() => ({boxes: window.__example.film.layoutAt(2),
    sources: window.__hfTextSources.size, isSet: window.__hfTextSources instanceof Set}));
  assert(examplePlates.boxes.length && examplePlates.boxes.every(box => box.w > 0 && box.h > 0));
  assert.equal(examplePlates.sources, 1);
  assert.equal(examplePlates.isSet, true);
  assert.deepEqual((await inspect(example, 18)).items, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(denied, []);
  cases++;
  await browser.close();
  browser = null;

  // Distinct font aliases and OpenType names for the host and both self-contained pages.
  const fixture = path.join(root, 'fonts');
  await fs.mkdir(fixture);
  const pkg = path.join(tool, '.studio/designs/pkg');
  await fs.mkdir(pkg);
  await writeJson(path.join(pkg, 'design.json'), {id: 'pkg', version: 1, type: 'material', assets: {directory: 'assets'}, runtime: {}});
  const candidates = [
    [process.env.TEST_FONT, '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', '/System/Library/Fonts/Supplemental/Arial.ttf'],
    [process.env.TEST_FONT_2, '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf', '/System/Library/Fonts/Supplemental/Georgia.ttf'],
  ];
  for (const [index, choices] of candidates.entries()) {
    const source = choices.find(file => file && existsSync(file));
    assert(source, 'Expected a real local font fixture');
    const id = index === 0 ? 'page-a' : 'page-b';
    const asset = path.join(pkg, 'assets', id);
    await copy(source, path.join(asset, 'page.ttf'));
    await fs.writeFile(path.join(asset, 'LICENSE'), 'Local font test fixture only');
    await fs.writeFile(path.join(asset, 'index.js'), 'export const fixture = true;');
    await writeJson(path.join(asset, 'asset.json'), {schema_version: 1, id, version: 1, kind: 'module', entry: 'index.js',
      dependencies: ['page.ttf', 'LICENSE'], page: {surface: 'dom', texture_frame: 'none', appearance_isolation: 'self-contained',
        fonts: [{path: 'page.ttf', license: 'LICENSE', family: index === 0 ? 'SheetA' : 'SheetB'}]}});
    await install(fixture, `pkg/${id}`);
  }
  await copy(hostFont, path.join(fixture, 'host.otf'));
  await copy(hostFont, path.join(fixture, 'rogue.otf'));
  const lockPath = path.join(fixture, 'appearance-lock.json');
  const {card_fonts, ...unlocked} = hostLock;
  async function fontPage({a = 'SheetA', owner = 'pkg/page-a', host = 'HarnessFont_H', declared = true, empty = false} = {}) {
    await writeJson(lockPath, declared ? hostLock : unlocked);
    await fs.writeFile(path.join(fixture, 'index.html'), `<!doctype html><meta charset="utf-8"><style>
      @font-face {font-family: SheetA; src: url(vendor/components/pkg/page-a/v1/page.ttf)}
      @font-face {font-family: SheetB; src: url(vendor/components/pkg/page-b/v1/page.ttf)}
      ${declared ? '@font-face {font-family: HarnessFont_H; src: url(host.otf)}' : '@font-face {font-family: Rogue; src: url(rogue.otf)}'}
      body {font-size:48px}
    </style>
    ${declared ? `<div data-hf-layer="text" style="font-family:${host}">Host title</div>
      <div data-hf-layer="captions" style="font-family:HarnessFont_H">Host captions</div>` : ''}
    <section data-hf-page="a" ${owner === null ? '' : `data-hf-page-asset="${owner}"`}>
      <span data-hf-layer="text" style="font-family:${a}">${empty ? '' : 'Page Alpha'}</span>
    </section>
    <section data-hf-page="b" data-hf-page-asset="pkg/page-b" style="font-family:SheetB">Page Beta</section>`);
    cases++;
    return inspect(fixture);
  }
  const valid = await fontPage();
  assert.equal(valid.dom_fonts.coverage, true, JSON.stringify(valid.dom_fonts));
  assert.equal(valid.page_fonts.coverage, true, JSON.stringify(valid.page_fonts));
  for (const config of [{a: 'SheetB'}, {a: 'Rogue', declared: false}, {a: 'serif'}]) {
    const result = await fontPage(config);
    assert.equal(result.page_fonts.coverage, false);
    assert(result.page_fonts.missing.every(item => item.page === 'a'));
  }
  for (const owner of [null, '', 'pkg/unknown']) {
    const result = await fontPage({a: 'Rogue', declared: false, owner, empty: owner === ''});
    assert.equal(result.page_fonts.coverage, false);
    assert(result.page_fonts.missing.some(item => item.page === 'a' && item.reason === 'undeclared_page_asset'));
  }
  const escapedHost = await fontPage({host: 'SheetA'});
  assert.equal(escapedHost.dom_fonts.coverage, false);
  assert.equal(escapedHost.page_fonts.coverage, true);
  const local = await fontPage({a: 'Rogue', owner: 'project', declared: false});
  assert.equal(local.page_fonts.coverage, true);
  const vendorAsLocal = await fontPage({a: 'SheetB', owner: 'project', declared: false});
  assert.equal(vendorAsLocal.page_fonts.coverage, false);
  console.log(JSON.stringify({cases, seeks: times.length, maximumPixelDelta: maximum, externalRequests: denied.length,
    browserErrors: errors.length, directPage: direct.page_fonts.coverage, host: direct.dom_fonts.coverage}));
} finally {
  await browser?.close();
  await fs.rm(root, {recursive: true, force: true});
}
