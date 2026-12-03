// Set HYPERFRAMES_CLI and HYPERFRAMES_BROWSER_PATH (or CHROME_PATH) before running; TEST_FONT optional.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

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

  console.log('local-font inventory browser regression passed');
} finally {
  await fs.rm(root, {recursive: true, force: true});
}
