"""Public history example and a silent Work's actual registration path."""
import atexit
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

if __package__:
    from .test_work_cli import REPO, WORK_CLI as cli
else:
    from test_work_cli import REPO, WORK_CLI as cli
import design_examples
import designs
import storage

CARD = REPO / '.studio/designs/history-map'
PLATES = 'history-map/plates'
VENDOR_PLATES = f'vendor/components/{PLATES}'
THREE = 'runtime/three.min.js'
HOST_THREE = 'runtime/npm/node_modules/three/build/three.min.js'
GSAP_FILES = ('gsap.min.js', 'MotionPathPlugin.min.js')
HOST_GSAP_DIST = 'runtime/npm/node_modules/gsap/dist'


def fixture_host(root):
    shutil.copyfile(REPO / 'windows-npm.lock.json', root / 'windows-npm.lock.json')
    for name in (HOST_THREE, *(f'{HOST_GSAP_DIST}/{name}' for name in GSAP_FILES)):
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text('// test fixture for ' + Path(name).name + '\n', encoding='utf-8')
    return root / HOST_THREE


class HistoryMapTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ, {
            'HYPERFRAMES_AI_WORK_ROOT': '', 'HYPERFRAMES_AI_CONFIG': '',
            'HYPERFRAMES_AI_ASSET_CONFIG': '', 'HYPERFRAMES_AI_RESOLVED_CONFIG': '',
            'HYPERFRAMES_AI_HOME': '', 'HYPERFRAMES_AI_REVIEW': '0',
        }))
        temp_root = Path(tempfile.gettempdir()).resolve()
        self.enterContext(patch.object(tempfile, 'tempdir', str(temp_root)))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        shutil.copytree(REPO / '.studio/templates', self.root / '.studio/templates')
        self.three = fixture_host(self.root)

    def invoke(self, *args, status=0):
        with redirect_stdout(io.StringIO()) as out, redirect_stderr(io.StringIO()) as err:
            actual = cli.main(['--json', *args], root=self.root)
        self.assertEqual(status, actual, out.getvalue() + err.getvalue())
        return out.getvalue().strip() if status == 0 else err.getvalue().strip()

    def new(self, status=0):
        return self.invoke('new', '历史地图夹具', '--workflow', 'hyperframes_video',
                           '--purpose', 'test', '--design', 'history-map', '--detached', '--separate', status=status)

    def test_builtin_example_dependencies_and_artwork_provenance(self):
        card = designs.get('history-map')
        self.assertEqual('0.160.0', card['runtime']['three'])
        self.assertNotIn('english', designs.capabilities(card)['checks'])
        self.assertEqual(4, card['version'])
        destination = self.root / 'example'
        design_examples.build('history-map', destination, runtime_root=self.root)
        manifest = design_examples.manifest('history-map')
        self.assertEqual(4, manifest['version'])
        plates = {item['target']: item['version'] for item in manifest['files']
                   if item['source'].startswith('assets/plates/')}
        self.assertEqual({f'{VENDOR_PLATES}/v3/{name}': '3'
                          for name in ('asset.json', 'plates.css', 'plates.js')}, plates)
        config = cli.read_json(destination / 'project-config.json')
        self.assertEqual({f'{VENDOR_PLATES}/v3/plates.{ext}' for ext in ('css', 'js')},
                         {name for name in config['snapshot_dependencies'] if name.startswith(VENDOR_PLATES)})
        world = {item['target']: item['version'] for item in manifest['files']
                 if item['source'].startswith('assets/world/')}
        self.assertTrue(world)
        self.assertEqual({'3'}, set(world.values()))
        self.assertEqual({f'vendor/components/history-map/world/v3/{name}'
                          for name in ('index.js', 'batches.js', 'card.js', 'asset.json')},
                         {name for name in world if name.rsplit('/', 1)[-1] in
                          ('index.js', 'batches.js', 'card.js', 'asset.json')})
        self.assertEqual(3, cli.read_json(CARD / 'assets/world/asset.json')['version'])
        napoleon = (destination / 'napoleon.js').read_text(encoding='utf-8')
        self.assertIn(f'./{VENDOR_PLATES}/v3/plates.js', napoleon)
        self.assertIn('./vendor/components/history-map/world/v3/index.js', napoleon)
        self.assertIn('vendor/components/history-map/world/v3/index.js', config['snapshot_dependencies'])
        self.assertIn(f'{PLATES}@v3', (destination / 'ANIMATION_PLAN.md').read_text(encoding='utf-8'))
        self.assertEqual(self.three.read_bytes(), (destination / THREE).read_bytes())
        self.assertEqual(['MotionPathPlugin'], card['runtime']['plugins'])
        html = (destination / 'index.html').read_text(encoding='utf-8')
        self.assertLess(html.index('runtime/gsap.min.js'), html.index('runtime/MotionPathPlugin.min.js'))
        self.assertLess(html.index('runtime/MotionPathPlugin.min.js'), html.index('scene.js'))
        for name in GSAP_FILES:
            self.assertEqual((self.root / HOST_GSAP_DIST / name).read_bytes(),
                             (destination / 'runtime' / name).read_bytes())
            self.assertFalse((CARD / 'runtime' / name).exists())
        self.assertFalse((CARD / THREE).exists())
        self.assertEqual({'world', 'plates', 'map-page'}, {p.name for p in (CARD / 'assets').iterdir()})
        rows = dict(re.findall(r'^\| `([^`]+\.webp)` \| .*? `([0-9a-f]{64})` \|$',
                               (CARD / 'ASSETS.md').read_text(encoding='utf-8'), re.M))
        self.assertEqual({p.relative_to(CARD).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
                          for p in CARD.rglob('*.webp')}, rows)
        self.assertLess(sum((CARD / path).stat().st_size for path in rows), 15_000_000)
        manifest = json.loads((REPO / '.studio/release-sources.json').read_text(encoding='utf-8'))
        self.assertEqual({p.relative_to(REPO).as_posix() for p in CARD.rglob('*') if p.is_file()},
                         {name for name in manifest['files'] if name.startswith('.studio/designs/history-map/')})

    DOM = r'''
class Element {
  constructor() {
    this.ownerDocument = document;
    this.children = [];
    this.dataset = {};
    this.style = {
      setProperty() {},
      set cssText(value) {
        this.visibility = value.includes('visibility: hidden') ? 'hidden' : '';
        delete this.opacity;
      },
    };
    this.offsetWidth = 160;
    this.offsetHeight = 50;
  }
  get isConnected() { return true; }
  getClientRects() { return [this]; }
  appendChild(child) { child.parent = this; this.children.push(child); }
  addEventListener(type, callback) {
    if (type === 'load') queueMicrotask(callback);
  }
  setAttribute() {}
  querySelectorAll(selector) {
    return this.children.filter(child => child.className?.split(' ').includes(selector.slice(1)));
  }
  remove() { this.parent.children.splice(this.parent.children.indexOf(this), 1); }
}
const document = globalThis.document = {
  createElement(tag) {
    const element = new Element();
    if (tag === 'link') element.sheet = {};
    return element;
  },
  createElementNS() { return new Element(); },
};
document.head = new Element();
'''

    def test_plate_date_lifetimes_and_font_families(self):
        node = shutil.which('node')
        if node is None:
            self.skipTest('Node is required to import the plates module')
        script = self.DOM + r'''
import assert from 'node:assert/strict';
const { createPlates } = await import(process.argv[1]);

for (const [fontFamily, expected] of [
  ['Inter', '"Inter", "Source Han Sans CN", sans-serif'],
  ['Inter, serif', 'Inter, serif'],
  ['"Example Serif", sans-serif', '"Example Serif", sans-serif'],
  ['"Example Serif"', '"Example Serif"'],
  ["'Example Serif'", "'Example Serif'"],
]) {
  const overlay = new Element();
  const plates = createPlates(overlay, { fontFamily });
  assert.equal(overlay.children[0].style.fontFamily, expected);
  await plates.ready;
  plates.dispose();
}

const overlay = new Element();
const plates = createPlates(overlay, { mode: 'page' });
await plates.ready;
const date = at => ({ at, year: 1805, date: '12月2日' });
const activeDates = time => plates.layoutAt(time).filter(item => item.kind === 'date').map(item => item.id);
const dateNode = at => overlay.children[0].children.find(child => child.dataset.id === `date@${at}`);
const textIntervals = () => plates.texts().filter(item => item.kind === 'date').map(({ start, end }) => [start, end]);
const banner = { id: 'title', text: '地图', from: 0, to: 9, anchor: { x: 220, y: 150 } };
const placedBanner = time => plates.layoutAt(time).find(item => item.id === banner.id);

plates.load({ date: [{ ...date(1), to: 3 }, { ...date(4), to: 7 }, { ...date(6), to: 8 }], banners: [banner] });
assert.deepEqual(activeDates(0.99), []);
assert.deepEqual(activeDates(1), ['date@1']);
assert.deepEqual(activeDates(2.99), ['date@1']);
plates.apply(2.5);
assert.equal(Number(dateNode(1).style.opacity), 1);
plates.apply(2.75);
const alpha = Number(dateNode(1).style.opacity);
assert.ok(alpha > 0 && alpha < 1, `exit opacity: ${alpha}`);
assert.equal(dateNode(1).style.visibility, 'visible');
plates.apply(3);
assert.equal(dateNode(1).style.visibility, 'hidden');
assert.deepEqual(activeDates(3), []);
assert.deepEqual(activeDates(3.5), []);
assert.deepEqual(placedBanner(3), placedBanner(0.99));
assert.notDeepEqual(placedBanner(2.75), placedBanner(3));
plates.apply(2.75);
assert.equal(Number(dateNode(1).style.opacity), alpha);

assert.deepEqual(activeDates(4), ['date@4']);
assert.deepEqual(activeDates(5.99), ['date@4']);
plates.apply(5.9);
assert.equal(Number(dateNode(4).style.opacity), 1);
assert.deepEqual(activeDates(6), ['date@6']);
assert.deepEqual(activeDates(7), ['date@6']);
plates.apply(7.75);
const lastAlpha = Number(dateNode(6).style.opacity);
assert.ok(lastAlpha > 0 && lastAlpha < 1, `last date exit opacity: ${lastAlpha}`);
assert.deepEqual(activeDates(8), []);
assert.deepEqual(textIntervals(), [[1, 3], [4, 6], [6, 8]]);

plates.load({ date: [date(1), date(4)] });
assert.deepEqual(activeDates(3.99), ['date@1']);
assert.deepEqual(activeDates(4), ['date@4']);
assert.deepEqual(activeDates(99), ['date@4']);
assert.deepEqual(textIntervals(), [[1, 4], [4, Infinity]]);
plates.dispose();
'''
        module = (CARD / 'assets/plates/plates.js').as_uri()
        result = subprocess.run([node, '--input-type=module', '-e', script, module],
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(0, result.returncode, result.stderr)

    def test_work_copies_runtime_and_preserves_local_bytes(self):
        work_id = self.new()
        work = cli.locate_work(self.root, work_id)[0]
        project = work / 'variants/variant1/project'
        original = self.three.read_bytes()
        self.assertEqual(original, (project / THREE).read_bytes())
        self.assertFalse((project / THREE).is_symlink())
        self.assertIn(THREE, cli.read_json(project / 'project-config.json')['snapshot_dependencies'])
        self.three.unlink()
        self.assertEqual(original, (project / THREE).read_bytes())
        self.assertIn('Host runtime does not provide: three.min.js', self.new(status=2))
        self.assertEqual([work], list(work.parent.iterdir()))

    def test_reselect_materializes_runtime_and_keeps_existing_dependencies(self):
        work_id = self.invoke('new', '历史地图重选夹具', '--workflow', 'hyperframes_video',
                              '--purpose', 'test', '--design', 'stage-light', '--detached', '--separate')
        variant = cli.locate_work(self.root, work_id)[0] / 'variants/variant1'
        project = variant / 'project'
        config = project / 'project-config.json'
        cli.write_json(config, {'snapshot_dependencies': ['media.txt'], 'authored': True})
        for name in ('DESIGN.md', 'index.html', 'media.txt'):
            (project / name).write_text('authored', encoding='utf-8')
        reselect = ('--work', work_id, '--variant', 'variant1', 'variant', 'reselect', '--design', 'history-map')
        self.assertEqual('preview', json.loads(self.invoke(*reselect))['status'])
        self.assertFalse((project / THREE).exists())
        (project / THREE).parent.mkdir(exist_ok=True)
        (project / THREE).write_bytes(b'authored runtime')
        state = variant / 'variant.yaml'
        before = state.read_bytes()
        self.assertIn('Project runtime differs from host', self.invoke(*reselect, '--apply', status=2))
        self.assertEqual(before, state.read_bytes())
        self.assertEqual(b'authored runtime', (project / THREE).read_bytes())
        (project / THREE).unlink()
        self.assertEqual('reselected', json.loads(self.invoke(*reselect, '--apply'))['status'])
        self.assertEqual(self.three.read_bytes(), (project / THREE).read_bytes())
        self.assertEqual({'snapshot_dependencies': ['media.txt', THREE], 'authored': True}, cli.read_json(config))
        self.assertIn(THREE, storage.snapshot_files(project))
        self.assertEqual('authored', (project / 'index.html').read_text(encoding='utf-8'))

    def test_design_update_supplies_runtime_to_older_history_variant(self):
        import design_snapshot
        work_id = self.new()
        variant = cli.locate_work(self.root, work_id)[0] / 'variants/variant1'
        project = variant / 'project'
        receipt = design_snapshot.freeze(variant, 'history-map')
        state = cli.read_json(variant / 'variant.yaml')
        cli.adopt_card_files(state, receipt)
        cli.write_variant(variant, state)
        (project / THREE).unlink()
        cli.write_json(project / 'project-config.json', {'snapshot_dependencies': []})
        for name in ('DESIGN.md', 'index.html'):
            (project / name).touch()
        with patch.object(cli, 'command_preview_open', return_value={'status': 'fixture'}):
            self.invoke('--work', work_id, '--variant', 'variant1', 'variant', 'design-update')
        self.assertEqual(self.three.read_bytes(), (project / THREE).read_bytes())
        self.assertIn(THREE, storage.snapshot_files(project))
        design_snapshot.verify(variant / receipt['path'], receipt)

    def test_frozen_v1_plates_survive_card_update_and_can_be_explicitly_reinstalled(self):
        self.check_frozen_plates_upgrade(1)

    def test_frozen_v2_plates_survive_card_update_and_can_be_explicitly_reinstalled(self):
        self.check_frozen_plates_upgrade(2)

    def check_frozen_plates_upgrade(self, old_version):
        import design_snapshot

        work_id = self.new()
        variant = cli.locate_work(self.root, work_id)[0] / 'variants/variant1'
        project = variant / 'project'
        selector = ('--work', work_id, '--variant', 'variant1')
        old_vendor, latest = f'{VENDOR_PLATES}/v{old_version}', f'{VENDOR_PLATES}/v3'
        old_files = {f'{old_vendor}/plates.{ext}' for ext in ('css', 'js')}
        latest_files = {f'{latest}/plates.{ext}' for ext in ('css', 'js')}

        # Preserve the old card and asset identities using a self-contained legacy module fixture.
        old_card = self.root / 'legacy-card'
        shutil.copytree(CARD / 'assets', old_card / 'assets')
        cli.write_json(old_card / 'design.json', {**cli.read_json(CARD / 'design.json'), 'version': old_version})
        old_plates = old_card / 'assets/plates'
        asset = old_plates / 'asset.json'
        cli.write_json(asset, {**cli.read_json(asset), 'version': old_version})
        legacy_entry = b'''export function createPlates(overlay) {
  let dates;
  return {
    ready: Promise.resolve(),
    load(spec) { dates = spec.date; },
    apply(t) { overlay.textContent = dates.filter(date => date.at <= t).at(-1)?.date ?? ''; },
  };
}
'''
        (old_plates / 'plates.js').write_bytes(legacy_entry)
        with patch.object(designs, 'card_path', return_value=old_card):
            receipt = design_snapshot.freeze(variant, 'history-map')
        state = cli.read_json(variant / 'variant.yaml')
        cli.adopt_card_files(state, receipt)
        cli.write_variant(variant, state)
        self.assertEqual(old_version, state['design_version'])

        for name in ('SCRIPT.md', 'RESEARCH.md'):
            shutil.copyfile(CARD / 'example' / name, cli.input_path(variant, name))
        plan = variant / 'ANIMATION_PLAN.md'
        plan.write_text('---\n' + json.dumps(cli.read_frontmatter(plan)) + '\n---\n'
                        f'\n## S01\n\n在地图上显示日期牌 `{PLATES}@v{old_version}`。\n', encoding='utf-8')
        (project / 'DESIGN.md').write_text('# 日期牌迁移夹具\n', encoding='utf-8')
        (project / 'index.html').write_text('''<!doctype html>
<div data-composition-id="fixture" data-start="0" data-duration="2" data-width="1920" data-height="1080">
  <div data-hf-layer="background"></div>
  <div data-hf-layer="stage" data-scene-id="S01" data-start="0" data-duration="2"></div>
  <div data-hf-layer="overlay"></div>
  <div data-hf-layer="text"></div>
</div>
<script type="module" src="scene.js"></script>
''', encoding='utf-8')
        scene = project / 'scene.js'
        scene.write_text(f"import {{ createPlates }} from './{old_vendor}/plates.js';\n"
                         '''const plates = createPlates(document.querySelector('[data-hf-layer="text"]'));
plates.load({date: [{at: 0, year: 1805, date: '12月2日'}]});
await plates.ready;
plates.apply(1);
''', encoding='utf-8')
        config_path = project / 'project-config.json'
        config = cli.read_json(config_path)
        config['snapshot_dependencies'].extend(sorted(old_files))
        cli.write_json(config_path, config)
        self.invoke(*selector, 'plan', 'refresh')
        binding = self.root / 'binding.json'
        cli.write_json(binding, {'schema_version': 3, 'component_ref': PLATES, 'scene': 'S01',
                                 'usage': {'role': 'auxiliary', 'required': True}})
        install = ('component', 'install', PLATES, '--binding-file', str(binding), '--purpose', 'plan')
        lock = project / 'COMPONENT_LOCK.json'
        self.invoke(*selector, *install)
        old_lock = lock.read_bytes()
        old_scene, old_config = scene.read_bytes(), config_path.read_bytes()
        self.assertEqual(legacy_entry, (project / old_vendor / 'plates.js').read_bytes())

        # Run the real preview command and its closure checks without launching Studio in CI.
        transport = self.root / 'cli.js'
        transport.write_text('// Studio transport fixture\n', encoding='utf-8')
        self.enterContext(patch.dict(os.environ, {'HYPERFRAMES_CLI': str(transport)}))
        studio = self.enterContext(patch.object(cli.studio_preview, 'start', return_value={
            'port': 3101, 'studioUrl': 'http://127.0.0.1:3101/',
        }))
        update = json.loads(self.invoke(*selector, 'variant', 'design-update'))
        self.assertIn(PLATES, update['reinstall_assets'])
        self.assertEqual('current', update['preview']['target'])
        self.assertEqual(project.resolve(), studio.call_args.args[1])
        self.assertEqual(4, cli.read_json(variant / 'variant.yaml')['design_version'])
        self.assertEqual((old_scene, old_config, old_lock), (scene.read_bytes(), config_path.read_bytes(), lock.read_bytes()))
        self.assertEqual(legacy_entry, (project / old_vendor / 'plates.js').read_bytes())
        verified = json.loads(self.invoke(*selector, 'component', 'verify'))
        self.assertEqual([f'{PLATES}@v{old_version}'], [item['component_ref'] for item in verified['components']])
        self.invoke(*selector, 'plan', 'refresh')
        registration = self.invoke(*selector, 'preview', 'register', '--purpose', 'plan')
        old_snapshot = variant / 'previews' / registration / 'source-snapshot'
        self.assertLessEqual(old_files, set(storage.snapshot_files(old_snapshot)))

        self.invoke(*selector, *install)
        self.assertFalse((project / old_vendor).exists())
        self.assertEqual((old_scene, old_config), (scene.read_bytes(), config_path.read_bytes()))
        scene.write_text(scene.read_text(encoding='utf-8').replace(old_vendor, latest), encoding='utf-8')
        config['snapshot_dependencies'] = [name.replace(old_vendor, latest) for name in config['snapshot_dependencies']]
        cli.write_json(config_path, config)
        plan.write_text(plan.read_text(encoding='utf-8').replace(f'{PLATES}@v{old_version}', f'{PLATES}@v3'), encoding='utf-8')
        self.invoke(*selector, 'plan', 'refresh')
        verified = json.loads(self.invoke(*selector, 'component', 'verify'))
        self.assertEqual([f'{PLATES}@v3'], [item['component_ref'] for item in verified['components']])
        opened = json.loads(self.invoke(*selector, 'preview', 'open', 'current', '--no-open'))
        self.assertEqual(str(project.resolve()), opened['project'])
        registration = self.invoke(*selector, 'preview', 'register', '--purpose', 'plan')
        snapshot = variant / 'previews' / registration / 'source-snapshot'
        self.assertLessEqual(latest_files, set(storage.snapshot_files(snapshot)))
        self.assertEqual((CARD / 'assets/plates/plates.js').read_bytes(), (snapshot / latest / 'plates.js').read_bytes())
        self.assertFalse((snapshot / old_vendor).exists())
        self.assertEqual(legacy_entry, (old_snapshot / old_vendor / 'plates.js').read_bytes())
        design_snapshot.verify(variant / receipt['path'], receipt)

    THREE_SANDBOX = r'''
import assert from 'node:assert/strict';

const live = { geometry: new Set(), material: new Set(), texture: new Set(), batch: new Set() };
class Resource {
  constructor(kind) { this.pool = live[kind]; this.pool.add(this); this.disposed = false; }
  dispose() { this.pool.delete(this); this.disposed = true; }
}
class Vector3 {
  constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
  set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
  setScalar(value) { return this.set(value, value, value); }
  copy(v) { return this.set(v.x, v.y, v.z); }
  clone() { return new Vector3(this.x, this.y, this.z); }
  add(v) { this.x += v.x; this.y += v.y; this.z += v.z; return this; }
  sub(v) { this.x -= v.x; this.y -= v.y; this.z -= v.z; return this; }
  subVectors(a, b) { return this.set(a.x - b.x, a.y - b.y, a.z - b.z); }
  addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
  setLength(l) { const old = this.length(); return old === 0 ? this.set(0, 0, 0) : this.multiplyScalar(l / old); }
  lengthSq() { return this.x * this.x + this.y * this.y + this.z * this.z; }
  multiplyScalar(s) { this.x *= s; this.y *= s; this.z *= s; return this; }
  length() { return Math.hypot(this.x, this.y, this.z); }
  distanceTo(v) { return Math.hypot(this.x - v.x, this.y - v.y, this.z - v.z); }
  equals(v) { return this.x === v.x && this.y === v.y && this.z === v.z; }
}
class Vector2 {
  constructor(x = 0, y = 0) { this.x = x; this.y = y; }
  set(x, y) { this.x = x; this.y = y; return this; }
}
class Color {
  constructor(value = 0xffffff) {
    if (value instanceof Color) { this.r = value.r; this.g = value.g; this.b = value.b; }
    else if (typeof value === 'number') { this.r = (value >> 16 & 255) / 255; this.g = (value >> 8 & 255) / 255; this.b = (value & 255) / 255; }
    else { this.r = this.g = this.b = 1; }
  }
  setScalar(v) { this.r = this.g = this.b = v; return this; }
  setRGB(red, green, blue) { Object.assign(this, { r: red, g: green, b: blue }); }
  clone() { return new Color(this); }
}
class Matrix4 {
  constructor() { this.elements = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
  copy(m) { this.elements = m.elements.slice(); return this; }
  multiplyMatrices(a, b) {
    const ae = a.elements, be = b.elements, te = new Array(16).fill(0);
    for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) sum += ae[k * 4 + row] * be[col * 4 + k];
      te[col * 4 + row] = sum;
    }
    this.elements = te; return this;
  }
  multiply(m) { return this.multiplyMatrices(this, m); }
  makeScale(x, y, z) { this.elements = [x, 0, 0, 0, 0, y, 0, 0, 0, 0, z, 0, 0, 0, 0, 1]; return this; }
  makeRotationX(t) { const c = Math.cos(t), s = Math.sin(t); this.elements = [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]; return this; }
  setPosition(x, y, z) { this.elements[12] = x; this.elements[13] = y; this.elements[14] = z; return this; }
}
class Sphere {
  constructor(center = new Vector3(), radius = -1) { this.center = center; this.radius = radius; }
  copy(s) { this.center.copy(s.center); this.radius = s.radius; return this; }
  makeEmpty() { this.center.set(0, 0, 0); this.radius = -1; return this; }
  isEmpty() { return this.radius < 0; }
  expandByPoint(point) {
    if (this.isEmpty()) { this.center.copy(point); this.radius = 0; return this; }
    const offset = new Vector3().subVectors(point, this.center);
    const lengthSq = offset.lengthSq();
    if (lengthSq > this.radius * this.radius) {
      const length = Math.sqrt(lengthSq);
      const delta = (length - this.radius) * 0.5;
      this.center.addScaledVector(offset, delta / length);
      this.radius += delta;
    }
    return this;
  }
  union(sphere) {
    if (sphere.radius < 0) return this;
    if (this.radius < 0) { this.copy(sphere); return this; }
    if (this.center.equals(sphere.center)) {
      this.radius = Math.max(this.radius, sphere.radius);
    } else {
      const far = new Vector3().subVectors(sphere.center, this.center).setLength(sphere.radius);
      this.expandByPoint(new Vector3().copy(sphere.center).add(far));
      this.expandByPoint(new Vector3().copy(sphere.center).sub(far));
    }
    return this;
  }
  applyMatrix4(m) {
    const e = m.elements, x = this.center.x, y = this.center.y, z = this.center.z;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    const iw = w ? 1 / w : 1;
    this.center.set((e[0] * x + e[4] * y + e[8] * z + e[12]) * iw,
      (e[1] * x + e[5] * y + e[9] * z + e[13]) * iw,
      (e[2] * x + e[6] * y + e[10] * z + e[14]) * iw);
    const sx = Math.hypot(e[0], e[1], e[2]), sy = Math.hypot(e[4], e[5], e[6]), sz = Math.hypot(e[8], e[9], e[10]);
    this.radius *= Math.max(sx, sy, sz);
    return this;
  }
}
class Frustum {
  constructor() { this.tag = 0; }
  setFromProjectionMatrix(m) { this.tag = m.elements[0]; return this; }
  intersectsSphere(sphere) { return Frustum.filter ? Frustum.filter(this.tag, sphere) : true; }
}
class Float32BufferAttribute {
  constructor(array, itemSize) { this.array = Float32Array.from(array); this.itemSize = itemSize; this.needsUpdate = false; }
  setUsage() { return this; }
}
class InstancedBufferAttribute extends Float32BufferAttribute {
  constructor(array, itemSize) { super(array, itemSize); this.isInstancedBufferAttribute = true; }
  setX(index, value) { this.array[index] = value; return this; }
}
class BufferGeometry extends Resource {
  constructor() { super('geometry'); this.kind = 'BufferGeometry'; this.attributes = {}; this.boundingSphere = null; }
  setAttribute(name, attribute) { this.attributes[name] = attribute; return this; }
  setIndex(index) { this.index = index; return this; }
  computeBoundingSphere() {
    const p = this.attributes.position?.array;
    if (!p) { if (!this.boundingSphere) this.boundingSphere = new Sphere(new Vector3(), 0); return; }
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (let i = 0; i < p.length; i += 3) {
      minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
      minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
      minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]);
    }
    const center = new Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    let radius = 0;
    for (let i = 0; i < p.length; i += 3) radius = Math.max(radius, Math.hypot(p[i] - center.x, p[i + 1] - center.y, p[i + 2] - center.z));
    this.boundingSphere = new Sphere(center, radius);
  }
}
class PlaneGeometry extends BufferGeometry {
  constructor(w = 1, h = 1) {
    super(); this.kind = 'Plane';
    const hw = w / 2, hh = h / 2;
    this.attributes.position = { array: [-hw, -hh, 0, hw, -hh, 0, hw, hh, 0, -hw, hh, 0] };
    this.computeBoundingSphere();
  }
  translate(x, y, z) {
    const points = this.attributes.position.array;
    for (let index = 0; index < points.length; index += 3) {
      points[index] += x; points[index + 1] += y; points[index + 2] += z;
    }
    return this;
  }
}
class CylinderGeometry extends BufferGeometry {
  constructor() { super(); this.kind = 'Cylinder'; this.boundingSphere = new Sphere(new Vector3(), 0.23); }
}
class SphereGeometry extends BufferGeometry {
  constructor(r = 1) { super(); this.kind = 'Sphere'; this.boundingSphere = new Sphere(new Vector3(), r); }
}
class BoxGeometry extends BufferGeometry {
  constructor(w = 1, h = 1, d = 1) { super(); this.kind = 'Box'; this.boundingSphere = new Sphere(new Vector3(), Math.hypot(w, h, d) / 2); }
}
class InstancedMesh extends Resource {
  constructor(geometry, material, count) {
    super('batch');
    this.geometry = geometry; this.material = material; this.capacity = count; this.count = count;
    this.visible = true; this.frustumCulled = false; this.boundingSphere = null; this.instanceColor = null;
    this.castShadow = false; this.receiveShadow = false; this.renderOrder = 0; this.disposed = false;
    this.instanceMatrix = new InstancedBufferAttribute(new Float32Array(count * 16), 16);
    this.matrixWorld = new Matrix4();
  }
  setMatrixAt(index, m) { this.instanceMatrix.array.set(m.elements, index * 16); }
  getMatrixAt(index, m) { m.elements = Array.from(this.instanceMatrix.array.slice(index * 16, index * 16 + 16)); }
  setColorAt(index, color) {
    if (!this.instanceColor) this.instanceColor = new InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    this.instanceColor.array[index * 3] = color.r;
    this.instanceColor.array[index * 3 + 1] = color.g;
    this.instanceColor.array[index * 3 + 2] = color.b;
  }
}
let materialId = 0;
class Material extends Resource {
  constructor(params = {}) {
    super('material');
    Object.assign(this, params);
    this.id = ++materialId;
    this.color = params.color instanceof Color ? params.color : new Color(params.color);
    this.onBeforeCompile = undefined;
  }
  clone() {
    const m = new this.constructor();
    Object.assign(m, this);
    m.id = ++materialId; m.color = this.color.clone(); m.disposed = false;
    return m;
  }
  customProgramCacheKey() { return this.onBeforeCompile ? this.onBeforeCompile.toString() : ''; }
}
class MeshStandardMaterial extends Material {}
class MeshPhysicalMaterial extends Material {}
class MeshBasicMaterial extends Material {}
class MeshDepthMaterial extends Material {}
class MeshDistanceMaterial extends Material {}
let textureId = 0;
class CanvasTexture extends Resource {
  constructor(image) {
    super('texture');
    this.isTexture = true; this.image = image; this.id = ++textureId; this.colorSpace = ''; this.repeat = new Vector2();
  }
  clone() { return new CanvasTexture(this.image); }
}
class Canvas {
  constructor() { this.width = 0; this.height = 0; }
  getContext() {
    return {
      fillStyle: '', strokeStyle: '', lineWidth: 1,
      createRadialGradient() { return { addColorStop() {} }; },
      createLinearGradient() { return { addColorStop() {} }; },
      fillRect() {}, strokeRect() {},
      drawImage() {}, beginPath() {}, moveTo() {}, bezierCurveTo() {}, fill() {},
      getImageData() { return { data: new Uint8ClampedArray(4) }; },
    };
  }
}
const THREE = {
  Vector2, Vector3, Color, Matrix4, Sphere, Frustum,
  Float32BufferAttribute, InstancedBufferAttribute, BufferGeometry,
  PlaneGeometry, CylinderGeometry, SphereGeometry, BoxGeometry, InstancedMesh,
  MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, MeshDepthMaterial, MeshDistanceMaterial,
  CanvasTexture, ShapeUtils: { triangulateShape(contour) {
    const tris = [];
    for (let i = 1; i < contour.length - 1; i++) tris.push([0, i, i + 1]);
    return tris;
  } },
  DynamicDrawUsage: 35048, SRGBColorSpace: 'srgb',
};
globalThis.THREE = THREE;
globalThis.window = globalThis;
'''

    def test_world_batches_pins_cards_bounds_and_dispose(self):
        node = shutil.which('node')
        if node is None:
            self.skipTest('Node is required to import the world batches module')
        script = self.THREE_SANDBOX + r'''
globalThis.document = { createElement: () => new Canvas() };
const { createCardBatches } = await import(process.argv[1]);

class Scene {
  constructor() { this.children = []; }
  add(object) { object.parent = this; this.children.push(object); }
  remove(object) { const i = this.children.indexOf(object); if (i >= 0) this.children.splice(i, 1); }
}
const camera = { projectionMatrix: new Matrix4(), matrixWorldInverse: new Matrix4() };
const groupAt = position => ({
  visible: true,
  matrixWorld: new Matrix4().setPosition(...position),
  updateMatrixWorld() {},
});
function makeCard({ texId = 1, solid = true, bumpMap = null, bumpScale = undefined, height = 1, thick = 0.012, color = 0xffffff, position = [0, 0, 0] } = {}) {
  const dc = { aspect: 1, floorV: 0, polys: [[[0, 0], [1, 0], [1, 1], [0, 1]]] };
  const front = new MeshStandardMaterial({ roughness: 0.86 });
  front.color = new Color(color);
  if (bumpMap) front.bumpMap = bumpMap;
  if (bumpScale !== undefined) front.bumpScale = bumpScale;
  if (solid) front.onBeforeCompile = function paperSurface() {};
  const mesh = {
    geometry: new PlaneGeometry(1, 1), material: front,
    matrixWorld: new Matrix4().setPosition(...position),
    castShadow: true, receiveShadow: true, visible: true,
    customDepthMaterial: new MeshDepthMaterial(),
  };
  if (solid) mesh.customDistanceMaterial = new MeshDistanceMaterial();
  const blob = {
    material: new MeshBasicMaterial({ opacity: 0.5 }),
    geometry: new PlaneGeometry(1, 1),
    matrixWorld: new Matrix4().setPosition(position[0], 0.003, position[2]),
    visible: true,
  };
  return {
    root: { visible: true, updateMatrixWorld() {} }, mesh, front,
    tex: { id: texId }, blob, width: height, height, floorV: 0, dc, thick, solid,
  };
}
const near = (a, b) => Math.abs(a - b) < 1e-6;

{
  const scene = new Scene();
  const glossy = [];
  const batches = createCardBatches(THREE, scene, { resources: {}, env: null, glossy });
  assert.equal(batches.addPin(groupAt([1, 0, 2]), { height: 0.46, color: 0x2b4f8c, flagColor: '#3a62b8' }), true);
  batches.setEnvIntensity(0.7);
  batches.update(camera);
  const meshes = scene.children.filter(object => object instanceof InstancedMesh);
  assert.equal(meshes.length, 4);
  const blobs = meshes.find(mesh => mesh.geometry.kind === 'Plane');
  const needle = meshes.find(mesh => mesh.geometry.kind === 'Cylinder');
  const head = meshes.find(mesh => mesh.geometry.kind === 'Sphere');
  const flag = meshes.find(mesh => mesh.geometry.kind === 'Box');
  assert.equal(blobs.count, 1);
  assert.ok(blobs.material.map);
  assert.equal(needle.count, 1);
  assert.equal(needle.castShadow, true);
  assert.equal(needle.receiveShadow, false);
  assert.equal(needle.material.envMapIntensity, 0.7);
  assert.equal(head.count, 1);
  assert.equal(head.castShadow, true);
  assert.equal(head.receiveShadow, false);
  assert.equal(head.material.envMapIntensity, 0.7);
  assert.ok(near(head.instanceColor.array[0], 0x2b / 255));
  assert.equal(flag.count, 1);
  assert.equal(flag.castShadow, true);
  assert.equal(flag.material.customProgramCacheKey(), 'pin-flag-atlas');
  assert.equal(flag.geometry.attributes.flagOffset.array[0], 8);
  assert.equal(flag.material.map.image.width, 144);
  assert.deepEqual(glossy, [needle.material, head.material]);
  for (const mesh of meshes) {
    assert.ok(mesh.boundingSphere && mesh.boundingSphere.radius > 0);
    assert.equal(mesh.frustumCulled, true);
  }
  assert.equal(batches.addPin(groupAt([0, 0, 0]), { color: 0xffffff }), false);
  const geometries = meshes.map(mesh => mesh.geometry);
  batches.dispose();
  batches.dispose();
  assert.equal(scene.children.length, 0);
  assert.ok(meshes.every(mesh => mesh.disposed));
  assert.ok(geometries.every(geometry => geometry.disposed));
}

{
  const scene = new Scene();
  const batches = createCardBatches(THREE, scene, { resources: {}, env: null, glossy: [] });
  const bumpA = { id: 11 }, bumpB = { id: 12 };
  const cards = [
    makeCard({ texId: 5, solid: false, bumpMap: bumpA, bumpScale: 0.35, position: [0, 0, 0] }),
    makeCard({ texId: 5, solid: false, bumpMap: bumpB, bumpScale: 0.35, position: [1, 0, 0] }),
    makeCard({ texId: 5, solid: false, bumpMap: bumpA, bumpScale: 0.7, position: [2, 0, 0] }),
    makeCard({ texId: 5, solid: false, bumpMap: bumpA, bumpScale: 0.35, position: [3, 0, 0] }),
  ];
  for (const card of cards) batches.add(card);
  batches.update(camera);
  const planes = scene.children.filter(object => object instanceof InstancedMesh &&
    object.geometry.kind === 'Plane' && object.customDepthMaterial);
  assert.equal(planes.length, 3);
  assert.deepEqual(planes.map(mesh => mesh.count).sort((a, b) => a - b), [1, 1, 2]);
  assert.ok(cards.every(card => card.mesh.visible === false));
  batches.dispose();
}

{
  const scene = new Scene();
  const batches = createCardBatches(THREE, scene, { resources: {}, env: null, glossy: [] });
  const dupA = makeCard({ texId: 7, solid: true, height: 1.5, thick: 0.02, position: [0, 0, 0] });
  const dupB = makeCard({ texId: 7, solid: true, height: 1.5, thick: 0.02, position: [2, 0, 0] });
  const single = makeCard({ texId: 8, solid: true, height: 1, position: [5, 0, 0] });
  for (const card of [dupA, dupB, single]) batches.add(card);
  batches.update(camera);
  const solid = scene.children.find(object => object instanceof InstancedMesh && object.geometry.kind === 'BufferGeometry');
  assert.ok(solid);
  assert.equal(solid.count, 2);
  assert.equal(dupA.mesh.visible, false);
  assert.equal(dupB.mesh.visible, false);
  assert.equal(single.mesh.visible, true);
  assert.equal(solid.material.onBeforeCompile, dupA.front.onBeforeCompile);
  assert.equal(solid.material.customProgramCacheKey(), dupA.front.customProgramCacheKey());
  assert.equal(solid.customDepthMaterial, dupA.mesh.customDepthMaterial);
  assert.equal(solid.customDistanceMaterial, dupA.mesh.customDistanceMaterial);
  assert.ok(near(dupA.unitToSolid.elements[0], 1.5));
  assert.ok(near(dupA.unitToSolid.elements[5], 1.5));
  assert.ok(near(dupA.unitToSolid.elements[10], 0.02));
  for (const mesh of scene.children.filter(object => object instanceof InstancedMesh)) {
    assert.ok(mesh.boundingSphere && mesh.boundingSphere.radius > 0);
    assert.equal(mesh.frustumCulled, true);
  }
  for (const card of [dupA, dupB, single]) card.root.visible = false;
  batches.update(camera);
  assert.ok(scene.children.filter(object => object instanceof InstancedMesh).every(mesh => mesh.visible === false));
  const geometry = solid.geometry, material = solid.material;
  batches.dispose();
  batches.dispose();
  assert.equal(scene.children.length, 0);
  assert.equal(geometry.disposed, true);
  assert.equal(material.disposed, true);
  assert.equal(solid.disposed, true);
  // 借用的深度/距离材质不归批次所有，由 world.dispose() 统一释放
  assert.equal(dupA.mesh.customDepthMaterial.disposed, false);
  assert.equal(dupA.mesh.customDistanceMaterial.disposed, false);
}

{
  const scene = new Scene();
  const batches = createCardBatches(THREE, scene, { resources: {}, env: null, glossy: [] });
  const shadowCamera = { projectionMatrix: new Matrix4().makeScale(2, 2, 2), matrixWorldInverse: new Matrix4() };
  batches.addPin(groupAt([1, 0, 2]), { color: 0x2b4f8c, flagColor: '#3a62b8' });
  batches.addPin(groupAt([9, 0, 2]), { color: 0xff0000, flagColor: '#3a62b8' });
  // 主视锥（tag=1）全越界；阴影视锥（tag=2）只放行 x<5。
  Frustum.filter = (tag, sphere) => tag === 1 ? false : sphere.center.x < 5;
  batches.update(camera, [shadowCamera]);
  const pins = scene.children.filter(object => object instanceof InstancedMesh);
  const needle = pins.find(mesh => mesh.geometry.kind === 'Cylinder');
  const head = pins.find(mesh => mesh.geometry.kind === 'Sphere');
  const flag = pins.find(mesh => mesh.geometry.kind === 'Box');
  assert.equal(needle.count, 1);
  assert.equal(head.count, 1);
  assert.equal(flag.count, 1);
  assert.ok(near(needle.instanceMatrix.array[12], 1));
  // 主视锥内的实例保留
  Frustum.filter = (tag, sphere) => tag === 1 ? sphere.center.x > 8 : false;
  batches.update(camera, [shadowCamera]);
  assert.equal(needle.count, 1);
  assert.equal(head.count, 1);
  assert.ok(near(needle.instanceMatrix.array[12], 9));
  // 主/影均越界剔除
  Frustum.filter = () => false;
  batches.update(camera, [shadowCamera]);
  assert.equal(needle.count, 0);
  assert.equal(head.count, 0);
  assert.equal(flag.count, 0);
  assert.equal(needle.visible, false);
  // 未传 shadowCameras 保持旧回退语义：投射阴影的批次不因视锥裁剪而清空
  batches.update(camera);
  assert.equal(needle.count, 2);
  assert.equal(head.count, 2);
  Frustum.filter = null;
  batches.dispose();
}
'''
        result = subprocess.run([node, '--input-type=module', '-e', script,
                                 (CARD / 'assets/world/batches.js').as_uri()],
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(0, result.returncode, result.stderr)

    def probe_world_apply(self, *modes):
        """Run the example's create/apply/dispose with a fixed scene and an all-in-view renderer."""
        node = shutil.which('node')
        if node is None:
            self.skipTest('Node is required to run the history-map example')
        entry = (CARD / 'example/napoleon.js').read_text(encoding='utf-8')
        timeline, marker, _ = entry.partition('async function build(')
        self.assertTrue(marker)
        for asset in ('world', 'plates'):
            timeline = timeline.replace(f'./vendor/components/history-map/{asset}/v3/',
                                        (CARD / 'assets' / asset).as_uri() + '/')
        fixture = self.root / 'fixed.mjs'
        fixture.write_text(timeline + r'''
function platesSpec() { return { date: [{ at: 0, year: 1805, date: '12月1日' }] }; }
function build(world, state) {
  const { count, split } = world.renderer.canvas;
  const paper = { canvas: {}, aspect: 1, floorV: 0, polys: [[[0, 0], [1, 0], [1, 1], [0, 1]]] };
  state.candle = world.candle();
  world.S = state;
  state.fireAt = state.fire2At = [0, 0, 0];
  const fog = world.fogSheet();
  state.updaters = [time => fog.set(time, time < 4.1 ? 0.4 : 0)];
  for (let index = 0; index < count; index++) {
    const x = (index % 8) * 0.15, z = Math.floor(index / 8) * 0.15;
    const pin = world.pin(0x2b4f8c, '#3a62b8');
    state.pins.push({ apply() { pin.position.set(x, 0, z); } });
    for (const solid of [true, false]) {
      const card = world.makeCard(paper, { solid, batch: !split, height: 0.1 });
      state.cards.push({ apply() { card.set({ x, z: z + (solid ? 0.05 : 0.1) }); } });
    }
  }
}
''', encoding='utf-8')
        script = self.DOM + self.THREE_SANDBOX + r'''
const makeElement = document.createElement;
document.createElement = tag => tag === 'canvas' ? new Canvas() : makeElement(tag);
globalThis.Image = class {
  set src(url) { this.width = this.height = 1; this.onload(); }
};
class Group {
  children = [];
  visible = true;
  userData = {};
  position = new Vector3();
  rotation = new Vector3();
  scale = new Vector3(1, 1, 1);
  quaternion = { copy() {} };
  matrixWorld = new Matrix4();
  add(child) { child.parent = this; this.children.push(child); }
  remove(child) { this.children.splice(this.children.indexOf(child), 1); child.parent = null; }
  clear() { this.children.length = 0; }
  traverse(visit) {
    visit(this);
    for (const child of this.children) child.traverse ? child.traverse(visit) : visit(child);
  }
  updateMatrixWorld() {
    const { x, y, z } = this.position;
    this.matrixWorld.setPosition(x, y, z);
    if (this.parent) this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrixWorld);
    for (const child of this.children) child.updateMatrixWorld?.();
  }
}
class Mesh extends Group {
  constructor(geometry, material) { super(); this.geometry = geometry; this.material = material; }
}
class Camera extends Group {
  projectionMatrix = new Matrix4();
  matrixWorldInverse = new Matrix4();
  up = new Vector3();
  clone() { return new Camera(); }
  lookAt() {}
  updateProjectionMatrix() {}
}
class Light extends Group {
  color = new Color();
  groundColor = new Color();
  target = new Group();
  shadow = { mapSize: new Vector2(), camera: new Camera(), updateMatrices() {}, dispose() {} };
}
class Target {
  texture = new CanvasTexture();
  constructor(width, height, options) { this.depth = options?.depthTexture; }
  dispose() { this.texture.dispose(); this.depth?.dispose(); }
}
class Renderer {
  shadowMap = {};
  constructor({ canvas }) { this.canvas = canvas; }
  setPixelRatio() {}
  setSize() {}
  setRenderTarget(target) { this.target = target; }
  render(scene, camera) {
    const frame = this.frame;
    frame.renders++;
    const main = scene === this.world.scene;
    if (!main) frame.post++;
    const shadows = main && this.shadowMap.enabled
      ? Object.values(this.world.lights).filter(light => light.visible && light.castShadow).length : 0;
    function submit(object) {
      if (!object.visible) return;
      if (object.geometry) {
        const instances = object instanceof InstancedMesh ? object.count : 1;
        if (!instances) return;
        const groups = Array.isArray(object.material) ? object.geometry.groups.length : 1;
        const draws = groups * (1 + (object.castShadow ? shadows : 0));
        frame.draws += draws;
        if (object instanceof InstancedMesh) frame.batches += draws;
        if (main) frame.visible += instances;
        else frame.postDraws += draws;
      }
      object.children?.forEach(submit);
    }
    submit(scene);
  }
  dispose() { this.disposed = true; }
  forceContextLoss() { this.lost = true; }
}
Object.assign(THREE, {
  REVISION: '160', Group, Scene: Group, Mesh, PerspectiveCamera: Camera, OrthographicCamera: Camera,
  HemisphereLight: Light, DirectionalLight: Light, SpotLight: Light, PointLight: Light,
  FogExp2: class { color = new Color(); }, LatheGeometry: BufferGeometry, CapsuleGeometry: BufferGeometry,
  ShaderMaterial: Material, Texture: CanvasTexture, DepthTexture: CanvasTexture,
  WebGLRenderer: Renderer, WebGLRenderTarget: Target,
  PMREMGenerator: class { fromEquirectangular() { return new Target(); } dispose() {} },
});
const { create } = await import(process.argv[1]);
const resources = () => Object.fromEntries(Object.entries(live).map(([name, pool]) => [name, pool.size]));
const results = {};
for (const mode of process.argv.slice(2)) {
  const count = mode === 'small' ? 2 : 64;
  const film = create({ canvas: { count, split: mode === 'split' }, overlay: new Element(), quality: 'medium', seed: 1 });
  await film.ready;
  const { renderer, lights, S, scene } = film.world;
  renderer.world = film.world;
  if (mode === 'repeat') {
    const render = renderer.render.bind(renderer);
    renderer.render = (...args) => {
      render(...args);
      if (renderer.target === null) render(...args);
    };
  }
  const frames = [];
  for (const time of [2, 3.8, 4, 4.2, 4, 3.8, 2, 4.2, 2, 4, 3.8, 4.2, 4, 2]) {
    const frame = renderer.frame = { time, renders: 0, post: 0, postDraws: 0, draws: 0, batches: 0, visible: 0 };
    film.apply(time);
    frame.live = resources();
    frame.candle = [lights.candle.visible, lights.candle.castShadow, S.candle.flame.visible, S.candle.halo.visible];
    frames.push(frame);
  }
  film.dispose();
  film.dispose();
  assert.ok(renderer.disposed && renderer.lost);
  assert.equal(scene.children.length, 0);
  results[mode] = { frames, remaining: resources() };
}
console.log(JSON.stringify(results));
'''
        result = subprocess.run([node, '--input-type=module', '-e', script, fixture.as_uri(), *modes],
                                capture_output=True, text=True, timeout=15)
        self.assertEqual(0, result.returncode, result.stderr)
        return json.loads(result.stdout)

    def check_world_budget(self, mode, frame, reference=None):
        # Table, candle, fog and six batches. Each shadow adds seven draws, including five batches.
        scene_draws = 14 if frame['time'] == 4.2 else 17
        shadows = 2 if frame['time'] == 3.8 else 1
        limits = {'renders': 12, 'post': 11, 'postDraws': 11, 'draws': scene_draws + 7 * shadows + 11,
                  'batches': 6 + 5 * shadows}
        for key, limit in limits.items():
            if reference:
                limit = min(limit, reference[key])
            if frame[key] > limit:
                self.fail(f"[PERF-BUDGET] history-map/medium/{mode}@{frame['time']} "
                          f"{key}={frame[key]} limit={limit}")

    def test_world_apply_budget_and_seek_lifetime(self):
        results = self.probe_world_apply('small', 'large')
        for mode, count in (('small', 2), ('large', 64)):
            frames = results[mode]['frames']
            baseline = frames[0]['live']
            self.assertTrue(all(baseline.values()), baseline)
            for frame, small in zip(frames, results['small']['frames'], strict=True):
                try:
                    self.check_world_budget(mode, frame, small)
                except AssertionError as error:
                    # unittest's footer alone fills the five lines retained by mh.
                    atexit.register(print, str(error), file=sys.stderr)
                    raise
                self.assertEqual((12, 11, 11), (frame['renders'], frame['post'], frame['postDraws']))
                self.assertGreater(frame['batches'], 0)
                time = frame['time']
                self.assertEqual(8 * count + (8 if time == 4.2 else 11), frame['visible'])
                self.assertEqual([time < 4.1, time < 4, time < 4.1, time < 4.1], frame['candle'])
                self.assertEqual(baseline, frame['live'], f'{mode}@{time}')
            self.assertEqual(dict.fromkeys(baseline, 0), results[mode]['remaining'])

    def test_world_apply_budget_rejects_unbatched_cards_and_repeated_post(self):
        results = self.probe_world_apply('large', 'split', 'repeat')
        normal = results['large']['frames'][0]
        self.check_world_budget('large', normal)
        for mode, metric in (('split', 'draws'), ('repeat', 'renders')):
            frame = results[mode]['frames'][0]
            self.assertEqual(normal['visible'], frame['visible'])
            self.assertEqual(normal['candle'], frame['candle'])
            with self.assertRaisesRegex(AssertionError, rf'^\[PERF-BUDGET\] history-map/medium/{mode}@2 '
                                                       rf'{metric}=\d+ limit=\d+$'):
                self.check_world_budget(mode, frame)

    def test_no_voice_plan_and_executable_snapshot(self):
        work_id = self.new()
        work = cli.locate_work(self.root, work_id)[0]
        variant = work / 'variants/variant1'
        project = variant / 'project'
        selector = ('--work', work_id, '--variant', 'variant1')
        example = design_examples.build('history-map', self.root / 'example', runtime_root=self.root)
        for name in ('SCRIPT.md', 'RESEARCH.md'):
            shutil.copyfile(example / name, cli.input_path(variant, name))
        plan = variant / 'ANIMATION_PLAN.md'
        plan.write_text('---\n' + json.dumps(cli.read_frontmatter(plan)) + '\n---\n' +
                        cli.document_body(example / plan.name), encoding='utf-8')
        for item in design_examples.manifest('history-map')['files']:
            name = item['target']
            if name in {'SCRIPT.md', 'RESEARCH.md', 'ANIMATION_PLAN.md', 'project-config.json'}:
                continue
            target = project / name
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(example / name, target)
        for name in GSAP_FILES:
            shutil.copyfile(example / 'runtime' / name, project / 'runtime' / name)
        config_path = project / 'project-config.json'
        config = cli.read_json(config_path)
        config['snapshot_dependencies'] = sorted(set(config['snapshot_dependencies']) |
                                                 set(cli.read_json(example / config_path.name)['snapshot_dependencies']))
        cli.write_json(config_path, config)
        self.invoke(*selector, 'plan', 'refresh')
        report = json.loads(self.invoke(*selector, 'plan', 'check'))
        self.assertEqual('diagnostic_only', report['status'])
        self.assertFalse([item for item in report['findings'] if re.search(r'voice|tts|alignment|cue|caption', item['kind'])],
                         report['findings'])
        registered = self.invoke(*selector, 'preview', 'register', '--purpose', 'plan')
        frozen = variant / 'previews' / registered / 'source-snapshot'
        self.assertEqual(self.three.read_bytes(), (frozen / THREE).read_bytes())
        closure = storage.snapshot_files(frozen)
        self.assertIn(THREE, closure)
        for name in GSAP_FILES:
            relative = f'runtime/{name}'
            self.assertIn(relative, closure)
            self.assertEqual((self.root / HOST_GSAP_DIST / name).read_bytes(), (frozen / relative).read_bytes())
        self.assertNotIn('<audio', (frozen / 'index.html').read_text(encoding='utf-8'))
