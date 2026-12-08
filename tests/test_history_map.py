"""Public history example and a silent Work's actual registration path."""
from contextlib import redirect_stderr, redirect_stdout
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch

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
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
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
        self.assertEqual(3, card['version'])
        destination = self.root / 'example'
        design_examples.build('history-map', destination, runtime_root=self.root)
        manifest = design_examples.manifest('history-map')
        self.assertEqual(3, manifest['version'])
        plates = {item['target']: item['version'] for item in manifest['files']
                   if item['source'].startswith('assets/plates/')}
        self.assertEqual({f'{VENDOR_PLATES}/v3/{name}': '3'
                          for name in ('asset.json', 'plates.css', 'plates.js')}, plates)
        config = cli.read_json(destination / 'project-config.json')
        self.assertEqual({f'{VENDOR_PLATES}/v3/plates.{ext}' for ext in ('css', 'js')},
                         {name for name in config['snapshot_dependencies'] if name.startswith(VENDOR_PLATES)})
        napoleon = (destination / 'napoleon.js').read_text(encoding='utf-8')
        self.assertIn(f'./{VENDOR_PLATES}/v3/plates.js', napoleon)
        self.assertIn('./vendor/components/history-map/world/v2/index.js', napoleon)
        self.assertIn('vendor/components/history-map/world/v2/index.js', config['snapshot_dependencies'])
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

    def test_plate_date_lifetimes_and_font_families(self):
        node = shutil.which('node')
        if node is None:
            self.skipTest('Node is required to import the plates module')
        script = r'''
import assert from 'node:assert/strict';
const { createPlates } = await import(process.argv[1]);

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
        self.assertEqual(3, cli.read_json(variant / 'variant.yaml')['design_version'])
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
