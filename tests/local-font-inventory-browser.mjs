// Set HYPERFRAMES_CLI and HYPERFRAMES_BROWSER_PATH (or CHROME_PATH) before running; TEST_FONT, TEST_FONT_2 optional.
// Run from the repository root. PYTHON names an interpreter that can import the test suite (PYTHON=skip omits the entry check).
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fontNameIdentifiers} from '../.studio/font_cmap.mjs';

const fontCandidates = [
  process.env.TEST_FONT,
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/System/Library/Fonts/Supplemental/Arial.ttf',
].filter(Boolean);
const fontSource = fontCandidates.find(candidate => fsSync.existsSync(candidate));
assert.ok(fontSource, `Expected a local font fixture among: ${fontCandidates.join(', ')}`);

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'local-font-inventory-'));
try {
  const project = path.join(root, 'project');
  await fs.mkdir(project);
  await fs.copyFile(fontSource, path.join(project, 'local.ttf'));
  const lock = {
    schema_version: 1,
    resolver_version: 1,
    contract_version: 1,
    assets: [],
    ratio: '16:9',
    capabilities: {bindings: {theme: 'optional', background: 'optional'}},
    selection: {theme: null, background: null, motion: {}},
    parameters: {theme: {}, background: {}, motion: {}},
  };
  await fs.writeFile(path.join(project, 'appearance-lock.json'), JSON.stringify(lock));
  const request = path.join(root, 'request.json');
  await fs.writeFile(request, JSON.stringify({project, scenes: [{id: 'S01', start: 0, duration: 2}]}));

  const writePage = async ({text, drawFamily, itemFamily = drawFamily, withFontFace = true}) => {
    const fontCss = withFontFace
      ? '@font-face { font-family: LocalFace; src: url(local.ttf); }'
      : '';
    const readyJs = withFontFace
      ? "document.fonts.load('32px LocalFace')"
      : 'Promise.resolve()';
    await fs.writeFile(path.join(project, 'index.html'), `<!doctype html><meta charset="utf-8">
<style>${fontCss}</style>
<canvas width="400" height="200"></canvas>
<script>
  const item = {
    scene: 'S01',
    asset: 'fixture',
    id: 'title',
    text: ${JSON.stringify(text)},
    start: 0,
    end: 2,
    embedded: true,
    font_family: ${JSON.stringify(itemFamily)},
  };
  const canvas = document.querySelector('canvas').getContext('2d');
  window.__hfTextSources = new Set([() => [{...item}]]);
  window.__example = {ready: ${readyJs}};
  window.addEventListener('hf-seek', () => {
    canvas.clearRect(0, 0, 400, 200);
    canvas.font = '32px ' + ${JSON.stringify(drawFamily)};
    canvas.fillText(item.text, 5, 45);
  });
</script>`);
  };

  const inspect = () => JSON.parse(execFileSync(
    process.execPath,
    ['.studio/text_inventory.mjs', request],
    {encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe']},
  ));

  await writePage({text: 'Local ASCII 123', drawFamily: 'LocalFace'});
  const covered = inspect();
  assert.equal(covered.complete, true);
  assert.equal(covered.dom_fonts, null);
  assert.equal(covered.items.length, 1);
  assert.equal(covered.items[0].font_coverage, true);

  await writePage({text: 'Missing 龘', drawFamily: 'LocalFace'});
  const missingGlyph = inspect();
  assert.equal(missingGlyph.dom_fonts, null);
  assert.equal(missingGlyph.items[0].font_coverage, false);

  await writePage({text: 'System fallback', itemFamily: 'LocalFace', drawFamily: 'sans-serif'});
  const systemFallback = inspect();
  assert.equal(systemFallback.dom_fonts, null);
  assert.equal(systemFallback.items[0].font_coverage, false);

  await writePage({text: 'No font face', drawFamily: 'LocalFace', withFontFace: false});
  const noFontFace = inspect();
  assert.equal(noFontFace.dom_fonts, null);
  assert.equal(noFontFace.items[0].font_coverage, false);

  // --- Closure, provenance and lock cases -------------------------------------------------
  const secondCandidates = [process.env.TEST_FONT_2, '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    '/System/Library/Fonts/Supplemental/Georgia.ttf'].filter(Boolean);
  const secondSource = secondCandidates.find(candidate => fsSync.existsSync(candidate)) || fontSource;
  await fs.copyFile(fontSource, path.join(project, 'twin.ttf'));
  await fs.copyFile(secondSource, path.join(project, 'other.ttf'));
  const dataUrl = 'data:font/ttf;base64,' + (await fs.readFile(fontSource)).toString('base64');
  const setLock = async value => {
    const file = path.join(project, 'appearance-lock.json');
    if (value === undefined) await fs.rm(file, {force: true});
    else await fs.writeFile(file, typeof value === 'string' ? value : JSON.stringify(value));
  };
  const page = async ({css = '', head = '', text = 'Local ASCII 123', drawFamily = 'LocalFace', ready = "document.fonts.load('32px LocalFace')"}) => {
    await fs.writeFile(path.join(project, 'index.html'), `<!doctype html><meta charset="utf-8">${head}
<style>${css}</style>
<canvas width="400" height="200"></canvas>
<script>
  const item = {scene: 'S01', asset: 'fixture', id: 'title', text: ${JSON.stringify(text)}, start: 0, end: 2,
    embedded: true, font_family: ${JSON.stringify(drawFamily)}};
  const canvas = document.querySelector('canvas').getContext('2d');
  window.__hfTextSources = new Set([() => [{...item}]]);
  window.__example = {ready: ${ready}};
  window.addEventListener('hf-seek', () => {
    canvas.clearRect(0, 0, 400, 200);
    canvas.font = '32px ' + ${JSON.stringify(drawFamily)};
    canvas.fillText(item.text, 5, 45);
  });
</script>`);
  };
  const failure = () => {
    try { inspect(); } catch (error) { return String(error.stderr || error.message); }
    assert.fail('the collector must exit with an error');
  };
  const reasons = result => result.items[0].missing_characters.map(item => item.reason);
  const closureFace = '@font-face { font-family: LocalFace; src: url(local.ttf); }';

  // Closure @font-face: covered, nothing missing.
  await page({css: closureFace});
  assert.deepEqual(inspect().items[0].missing_characters, []);

  // Missing glyph: reported per character with its code point.
  await page({css: closureFace, text: 'Missing 龘'});
  const glyph = inspect().items[0];
  assert.equal(glyph.font_coverage, false);
  assert.deepEqual(glyph.missing_characters.map(({char, codepoint}) => [char, codepoint]), [['龘', 'U+9F98']]);
  assert.ok(['not_custom_font', 'cmap_missing'].includes(glyph.missing_characters[0].reason), glyph.missing_characters[0].reason);

  // local() is a system font source, never the closure.
  const local = [...fontNameIdentifiers(await fs.readFile(fontSource))][0];
  await page({css: `@font-face { font-family: LocalFace; src: local(${JSON.stringify(local)}), url(local.ttf); }`});
  const fromLocal = inspect();
  assert.equal(fromLocal.items[0].font_coverage, false, 'local() face');
  assert.ok(reasons(fromLocal).every(reason => ['not_custom_font', 'ambiguous_non_closure_font_source'].includes(reason)), reasons(fromLocal).join());

  // data: embedded font used for drawing.
  await page({css: `@font-face { font-family: LocalFace; src: url(${dataUrl}); }`});
  const fromData = inspect();
  assert.equal(fromData.items[0].font_coverage, false, 'data: face');
  assert.ok(reasons(fromData).every(reason => reason === 'ambiguous_non_closure_font_source'), reasons(fromData).join());

  // An unrelated preloaded closure font does not disturb coverage.
  await page({css: closureFace, head: '<link rel="preload" href="other.ttf" as="font" type="font/ttf" crossorigin>'});
  assert.equal(inspect().items[0].font_coverage, true, 'unrelated preload');

  // Same OpenType name from a different source, local fallback path: data: twin declared but unused.
  await page({css: closureFace + `@font-face { font-family: Twin; src: url(${dataUrl}); }`});
  const fallbackTwin = inspect();
  assert.equal(fallbackTwin.items[0].font_coverage, false, 'same-name data: twin on the fallback path');
  assert.ok(reasons(fallbackTwin).every(reason => reason === 'ambiguous_font_provenance'), reasons(fallbackTwin).join());

  // Declared card fonts: the declared file passes, an undeclared same-name twin is rejected.
  const declared = {...lock, card_fonts: {fonts: [{path: 'local.ttf'}]}};
  await setLock(declared);
  await page({css: closureFace});
  assert.equal(inspect().items[0].font_coverage, true, 'declared closure font');
  await page({css: closureFace + '@font-face { font-family: Twin; src: url(twin.ttf); }'});
  const declaredTwin = inspect();
  assert.equal(declaredTwin.items[0].font_coverage, false, 'same-name undeclared twin on the declared path');
  assert.ok(reasons(declaredTwin).every(reason => reason === 'ambiguous_font_provenance'), reasons(declaredTwin).join());

  // Declared but empty card fonts: no local fallback.
  await setLock({...lock, card_fonts: {fonts: []}});
  await page({css: closureFace});
  const emptyDeclared = inspect();
  assert.equal(emptyDeclared.items[0].font_coverage, false, 'declared empty card_fonts');
  assert.ok(reasons(emptyDeclared).every(reason => reason === 'ambiguous_non_closure_font_source'), reasons(emptyDeclared).join());

  // No appearance lock and no component lock: the closure font still counts.
  await setLock(undefined);
  await page({css: closureFace});
  assert.equal(inspect().items[0].font_coverage, true, 'double-unlocked canvas project');

  // A damaged or non-object lock is an error, never "no declarations".
  await setLock('{damaged');
  assert.match(failure(), /JSON/);
  await setLock('[]');
  assert.match(failure(), /must be a JSON object/);

  // A font symlinked from outside the project is refused.
  await setLock(lock);
  const outside = path.join(root, 'outside.ttf');
  await fs.copyFile(fontSource, outside);
  await fs.symlink(outside, path.join(project, 'escape.ttf'));
  await page({css: '@font-face { font-family: LocalFace; src: url(escape.ttf); }'});
  assert.match(failure(), /escaped/);
  await setLock({...lock, card_fonts: {fonts: [{path: 'escape.ttf'}]}});
  await page({css: closureFace});
  assert.match(failure(), /escaped/);
  await fs.rm(path.join(project, 'escape.ttf'));
  await setLock(lock);

  // A FontFace built from fetched bytes counts as the closure file only with exactly that file's bytes.
  const bufferPage = async tamper => fs.writeFile(path.join(project, 'index.html'), `<!doctype html><meta charset="utf-8">
<canvas width="400" height="200"></canvas>
<script>
  const item = {scene: 'S01', asset: 'fixture', id: 'title', text: 'Buffer ASCII 123', start: 0, end: 2, embedded: true, font_family: 'LocalFace'};
  const canvas = document.querySelector('canvas').getContext('2d');
  window.__hfTextSources = new Set([() => [{...item}]]);
  window.__example = {ready: fetch('local.ttf').then(response => response.arrayBuffer()).then(buffer => {
    if (${tamper}) {
      // Same length, still a valid font: flip the head table's checksum adjustment.
      const view = new DataView(buffer);
      for (let index = 0; index < view.getUint16(4); index++) {
        const record = 12 + index * 16;
        if (String.fromCharCode(...new Uint8Array(buffer, record, 4)) === 'head') view.setUint8(view.getUint32(record + 8) + 8, view.getUint8(view.getUint32(record + 8) + 8) ^ 0xff);
      }
    }
    const face = new FontFace('LocalFace', buffer);
    document.fonts.add(face);
    return face.load();
  })};
  window.addEventListener('hf-seek', () => {
    canvas.clearRect(0, 0, 400, 200);
    canvas.font = '32px LocalFace';
    canvas.fillText(item.text, 5, 45);
  });
</script>`);
  await bufferPage(false);
  assert.equal(inspect().items[0].font_coverage, true, 'FontFace from the unchanged closure file');
  await bufferPage(true);
  const tampered = inspect();
  assert.equal(tampered.items[0].font_coverage, false, 'FontFace from same-length changed bytes');
  assert.ok(reasons(tampered).every(reason => reason === 'ambiguous_non_closure_font_source'), reasons(tampered).join());

  // Any canvas context needs a registered texts() inventory, even offscreen with no <canvas> in the page.
  const offscreen = async register => fs.writeFile(path.join(project, 'index.html'), `<!doctype html><meta charset="utf-8">
<p>no canvas element</p>
<script>
  ${register ? 'window.__hfTextSources = new Set([() => []]);' : ''}
  new OffscreenCanvas(8, 8).getContext('2d').fillRect(0, 0, 4, 4);
</script>`);
  await offscreen(false);
  assert.match(failure(), /registered texts\(\) inventory/);
  await offscreen(true);
  assert.deepEqual(inspect().items, [], 'graphics-only offscreen canvas with an empty inventory');
  // A capability probe that gets no context draws nothing and needs no registration.
  await fs.writeFile(path.join(project, 'index.html'), `<!doctype html><meta charset="utf-8">
<p>DOM only</p>
<script>window.__probe = document.createElement('canvas').getContext('no-such-context');</script>`);
  const probed = inspect();
  assert.equal(probed.complete, true, 'failed getContext probe');
  assert.deepEqual(probed.items, []);

  // text check and preview diagnose report identical blocking errors from the real collector.
  if (process.env.PYTHON !== 'skip') {
    execFileSync(process.env.PYTHON || 'python3', ['-m', 'unittest', '-q', 'test_work_text_and_storyboard.TextCheckEntriesBrowserTest'], {
      cwd: path.join(process.cwd(), 'tests'), stdio: ['ignore', 'inherit', 'inherit'], timeout: 300000,
      env: {...process.env, MODULE_TEXTS_BROWSER: '1', TEST_FONT: fontSource}});
  }

  console.log('local-font inventory browser regression passed');
} finally {
  await fs.rm(root, {recursive: true, force: true});
}
