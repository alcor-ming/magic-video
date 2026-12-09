"""Public page contracts through the Work CLI, frozen receipts and installation rollback."""
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

from test_history_map import CARD, REPO, THREE, fixture_host
from test_work_cli import WORK_CLI as cli
import test_work_text_and_storyboard as text_fixtures
from test_release_cli import RELEASE
import asset_contract
import asset_store
import component_harness
import design_examples
import design_snapshot
import designs
import module_texts
import visual_plan


PAGE = 'history-map/map-page'
REFERENCES = [PAGE, 'history-map/world', 'history-map/plates']


def tree_bytes(project):
    return {path.relative_to(project).as_posix(): path.read_bytes() if path.is_file() else None
            for path in project.rglob('*')}


class CrossCardPageTest(unittest.TestCase):
    def setUp(self):
        temporary = self.enterContext(tempfile.TemporaryDirectory(prefix='cross-card-'))
        self.base = Path(temporary).resolve()
        self.root = self.base / 'tool'
        self.cards = self.base / 'cards'
        self.builtins = self.root / '.studio/designs'
        self.builtins.mkdir(parents=True)
        for identity in ('stage-full', 'stage-light', 'history-map'):
            shutil.copytree(REPO / '.studio/designs' / identity, self.builtins / identity)
        shutil.copytree(REPO / '.studio/templates', self.root / '.studio/templates')
        self.three = fixture_host(self.root)
        config = self.base / 'assets.json'
        cli.write_json(config, {'design_root': str(self.cards), 'asset_root': str(self.base / 'store'),
                                'asset_source_roots': [str(self.base)]})
        self.enterContext(patch.dict(os.environ, {
            'HYPERFRAMES_AI_ASSET_CONFIG': str(config), 'HYPERFRAMES_AI_CONFIG': '',
            'HYPERFRAMES_AI_RESOLVED_CONFIG': '', 'HYPERFRAMES_AI_WORK_ROOT': '',
            'HYPERFRAMES_AI_HOME': '', 'HYPERFRAMES_AI_REVIEW': '0',
        }))
        self.enterContext(patch.object(designs, 'CARD_DIR', self.builtins))

    def call(self, *args, status=0):
        with redirect_stdout(io.StringIO()) as output, redirect_stderr(io.StringIO()) as errors:
            result = cli.main(['--json', *args], root=self.root)
        self.assertEqual(status, result, output.getvalue() + errors.getvalue())
        return output.getvalue().strip() if result == 0 else errors.getvalue().strip()

    def user_card(self):
        self.call('design', 'new', 'page-host', '--from', 'stage-light')
        path = self.cards / 'page-host/design.json'
        data = cli.read_json(path)
        self.assertNotIn('three', data.get('runtime', {}))
        cli.write_json(path, {**data, 'references': REFERENCES})
        return path.parent

    def new(self, design='page-host'):
        identity = self.call('new', f'{design} fixture', '--workflow', 'hyperframes_video', '--purpose', 'test',
                             '--design', design, '--detached', '--separate')
        variant = cli.locate_work(self.root, identity)[0] / 'variants/variant1'
        return ('--work', identity, '--variant', 'variant1'), variant

    def confirm_plan(self, scope, variant, *, status=0):
        plan_path = variant / 'ANIMATION_PLAN.md'
        return self.call(*scope, 'workflow', 'advance', 'plan', '--sha256', cli.file_sha256(plan_path), status=status)

    def test_page_metadata_and_complete_closure(self):
        asset = self.base / 'asset'
        asset.mkdir()
        for name in ('index.js', 'guide.md', 'face.ttf', 'LICENSE.txt'):
            (asset / name).write_text('fixture' if name != 'index.js' else 'export const fixture = true;')
        page = {'surface': 'composite', 'texture_frame': 'none', 'appearance_isolation': 'self-contained',
                'guide': 'guide.md', 'fonts': [{'family': 'Fixture', 'path': 'face.ttf', 'license': 'LICENSE.txt',
                                              'style': 'italic', 'weight': '100 900'}]}
        metadata = {'schema_version': 1, 'kind': 'module', 'id': 'fixture', 'version': 1, 'entry': 'index.js',
                    'dependencies': ['face.ttf', 'LICENSE.txt'], 'page': page}
        path = asset / 'asset.json'
        for fields in ({}, {'schema_version': 2, 'parameters': {}, 'compatibility': {}, 'contract_version': 1}):
            cli.write_json(path, {**metadata, **fields})
            result = asset_contract.validate_card_asset(asset)
            self.assertEqual({'asset.json', 'index.js', 'guide.md', 'face.ttf', 'LICENSE.txt'}, set(result['files']))
        for invalid in ({'surface': 'canvas'}, {'texture_frame': True}, {'appearance_isolation': 'shared'},
                        {'width': True}, {'height': 300}, {'safe_zone': [0, 0, 2000, 800]},
                        {'safe_zone': [0, 0, 120, float('inf')]}, {'guide': '../guide.md'}, {'guide': 'LICENSE.txt'},
                        {'fonts': [{**page['fonts'][0], 'path': 'guide.md'}]},
                        {'fonts': [{**page['fonts'][0], 'license': 'guide.md'}]},
                        {'fonts': [{**page['fonts'][0], 'weight': '900 100'}]}, {'unknown': True}):
            with self.subTest(invalid=invalid), self.assertRaises(component_harness.ComponentError):
                cli.write_json(path, {**metadata, 'page': {**page, **invalid}})
                asset_contract.validate_card_asset(asset)
        for invalid in ({'runtime': {'versions': {'three': ''}}}, {'runtime': {'versions': {'three': 160}}}):
            cli.write_json(path, {**metadata, **invalid})
            with self.assertRaisesRegex(component_harness.ComponentError, 'runtime version'):
                asset_contract.validate_card_asset(asset)
        with self.assertRaisesRegex(component_harness.ComponentError, 'Only module'):
            asset_contract.validate_page({**metadata, 'kind': 'media'}, asset)

    def test_component_list_and_interface_expose_page_and_guide(self):
        result = json.loads(self.call('component', 'list'))
        row = next(row for row in result['assets'] if row['component_ref'] == PAGE)
        details = json.loads(self.call('component', 'interface', PAGE))
        self.assertEqual(row['page'], details['interface']['page'])
        self.assertEqual('PAGE_GUIDE.md', row['page']['guide'])
        self.assertIn('直接挂载', details['interface']['usage'])
        self.assertLess(sum(path.stat().st_size for path in (CARD / 'assets/map-page').iterdir()), 40_000)

    def test_reference_runtime_new_reselect_and_repair_offline(self):
        self.user_card()
        validated = json.loads(self.call('design', 'validate', 'page-host'))
        self.assertTrue(validated['ok'])
        card = designs.get('page-host', root=self.root)
        self.assertEqual(['0.160.0'], designs.effective_three_specs(card, root=self.root))
        self.assertIn(THREE, [row['target'] for row, _ in design_examples.runtime_manifest('page-host', repo=self.root)])
        scope, variant = self.new()
        project = variant / 'project'
        self.assertEqual(self.three.read_bytes(), (project / THREE).read_bytes())
        self.assertIn(THREE, cli.read_json(project / 'project-config.json')['snapshot_dependencies'])
        other_scope, other = self.new('stage-full')
        self.assertFalse((other / 'project' / THREE).exists())
        self.call(*other_scope, 'variant', 'reselect', '--design', 'page-host', '--apply')
        self.assertEqual(self.three.read_bytes(), (other / 'project' / THREE).read_bytes())
        self.assertIn(THREE, cli.read_json(other / 'project/project-config.json')['snapshot_dependencies'])

        self.confirm_plan(scope, variant)
        state_file = variant / 'variant.yaml'
        frozen_state = state_file.read_bytes()
        (project / THREE).unlink()
        cli.write_json(project / 'project-config.json', {'snapshot_dependencies': [], 'authored': True})
        self.cards.rename(self.base / 'unmounted-cards')
        with patch.object(design_snapshot, 'stage', side_effect=AssertionError('live card stage')), \
                patch.object(designs, '_locate', side_effect=AssertionError('live card lookup')):
            self.call(*scope, 'variant', 'design-update', '--repair-runtime')
        self.assertEqual(frozen_state, state_file.read_bytes())
        self.assertEqual(self.three.read_bytes(), (project / THREE).read_bytes())
        self.assertEqual({'snapshot_dependencies': [THREE], 'authored': True}, cli.read_json(project / 'project-config.json'))

    def test_first_install_preflight_leaves_project_unchanged(self):
        project = self.base / 'project'
        project.mkdir()
        config = project / 'project-config.json'
        cli.write_json(config, {'snapshot_dependencies': 'bad'})
        before = tree_bytes(project)
        self.assertIn('snapshot_dependencies', self.install(project, 'S01', status=2))
        self.assertEqual(before, tree_bytes(project))
        cli.write_json(config, {})
        self.three.unlink()
        before = tree_bytes(project)
        self.assertIn('Host runtime does not provide', self.install(project, 'S01', status=2))
        self.assertEqual(before, tree_bytes(project))

    def install(self, project, scene, *, status=0):
        binding = self.base / 'binding.json'
        cli.write_json(binding, {'schema_version': 3, 'component_ref': PAGE, 'scene': scene,
                                 'usage': {'role': 'auxiliary', 'required': True}})
        return self.call('component', 'install', PAGE, '--project', str(project), '--binding-file', str(binding),
                         '--destination-binding', f'component-bindings/{scene}.json', status=status)

    def test_upgrade_rolls_back_vendor_both_bindings_lock_runtime_and_config(self):
        project = self.base / 'project'
        project.mkdir()
        for scene in ('S01', 'S02'):
            self.install(project, scene)
        asset = self.builtins / PAGE.split('/')[0] / 'assets/map-page/asset.json'
        cli.write_json(asset, {**cli.read_json(asset), 'version': 2})
        config = project / 'project-config.json'
        data = cli.read_json(config)
        data['snapshot_dependencies'].remove(THREE)
        cli.write_json(config, data)
        old_vendor = project / 'vendor/components/history-map/map-page/v1'
        lock_path = project / 'COMPONENT_LOCK.json'
        before = tree_bytes(project)
        self.assertTrue(old_vendor.is_dir())
        for name in ('component-bindings/S01.json', 'component-bindings/S02.json', lock_path.name, THREE, config.name):
            self.assertIsInstance(before[name], bytes)
        real_replace = os.replace
        attempted = []

        def fail_config(source, destination):
            if Path(destination) == config and Path(source).name.startswith('extra-'):
                attempted.append(destination)
                self.assertFalse(old_vendor.exists())
                self.assertEqual(PAGE + '@v2', cli.read_json(lock_path)['components'][0]['component_ref'])
                for scene in ('S01', 'S02'):
                    self.assertEqual(PAGE + '@v2', cli.read_json(project / f'component-bindings/{scene}.json')['component_ref'])
                raise OSError('injected project-config.json publish failure')
            return real_replace(source, destination)

        with patch.object(component_harness.os, 'replace', side_effect=fail_config):
            self.assertIn('injected project-config.json publish failure', self.install(project, 'S01', status=2))
        self.assertEqual([config], attempted)
        self.assertEqual(before, tree_bytes(project))
        self.install(project, 'S01')
        self.assertFalse(old_vendor.exists())
        self.assertIn(THREE, cli.read_json(config)['snapshot_dependencies'])

    def test_live_and_frozen_guides_fail_on_tamper_or_omission(self):
        self.user_card()
        scope, variant = self.new()
        live = json.loads(self.call(*scope, 'workflow', 'stage', 'plan'))
        self.assertEqual(live['files'], live['read_files'][:len(live['files'])])
        self.assertEqual(1, len(live['referenced_page_guides']))
        self.assertTrue(live['referenced_page_guides'][0].endswith('history-map/assets/map-page/PAGE_GUIDE.md'))
        self.assertEqual(live['referenced_page_guides'], live['read_files'][-1:])
        self.confirm_plan(scope, variant)
        state = cli.read_json(variant / 'variant.yaml')
        directory = variant / state['design_files']['path']
        guide = directory / 'references' / PAGE / 'PAGE_GUIDE.md'
        frozen = json.loads(self.call(*scope, 'workflow', 'stage', 'draft'))
        self.assertEqual([guide.relative_to(self.root).as_posix()], frozen['referenced_page_guides'])
        original = guide.read_bytes()
        guide.write_bytes(original + b'changed')
        self.assertIn('Frozen card files changed', self.call(*scope, 'workflow', 'stage', 'draft', status=2))
        guide.unlink()
        self.assertIn('Frozen card files changed', self.call(*scope, 'workflow', 'stage', 'draft', status=2))

    def test_reference_direction_at_freeze_discovery_validation_and_distribution(self):
        private = self.user_card()
        private_asset = private / 'assets/sample'
        private_asset.mkdir(parents=True)
        cli.write_json(private_asset / 'asset.json', {'schema_version': 1, 'id': 'sample', 'kind': 'module',
                                                     'version': 1, 'entry': 'index.js'})
        (private_asset / 'index.js').write_text('export const sample = true;')
        distribution = self.base / 'distribution'
        shipped = distribution / '.studio/designs'
        shutil.copytree(self.builtins, shipped)
        shutil.copytree(private, shipped / private.name)
        RELEASE.validate_distribution(distribution, [private.name])
        variant = self.root / 'frozen'
        design_snapshot.freeze(variant, private.name)
        scope, work_variant = self.new('stage-full')
        path = self.builtins / 'stage-full/design.json'
        cli.write_json(path, {**cli.read_json(path), 'references': ['page-host/sample']})
        with self.assertRaisesRegex(designs.DesignError, 'cannot reference user card'):
            design_snapshot.stage('stage-full')
        self.assertIn('cannot reference user card', self.confirm_plan(scope, work_variant, status=2))
        self.assertFalse((work_variant / 'vendor/designs').exists())
        self.assertIn('Design validation failed', self.call('design', 'validate', 'stage-full', status=2))
        discovery = asset_store.discover_components(self.root, include_references=True)
        self.assertTrue(any('cannot reference user card' in row['error'] for row in discovery['errors']))
        shutil.copyfile(path, shipped / 'stage-full/design.json')
        with self.assertRaisesRegex(RELEASE.ReleaseError, 'references a non-public card'):
            RELEASE.validate_distribution(distribution, [private.name])


class PageDraftTest(text_fixtures.DraftFixture):
    def test_page_coverage_registers_v3_and_blocks_acceptance(self):
        self.composition.write_text(self.composition.read_text() + '<div data-hf-page="p1">Page</div>')
        self.collected = {'complete': True, 'items': [], 'page_fonts': {
            'coverage': False, 'missing': [{'page': 'p1', 'reason': 'undeclared_page_asset'}],
        }}
        draft = self.register()
        metadata = self.metadata(draft)
        self.assertEqual(3, metadata['module_texts_version'])
        self.assertIn('module_texts_version 3', module_texts.rollback_accept_guard(metadata, self.project))
        hits = visual_plan.rollback_scan(self.root)['module_texts_v2']
        self.assertTrue(any(Path(hit['path']).name == draft for hit in hits))
        self.open(draft)
        with self.assertRaisesRegex(cli.HarnessError, 'Page font closure'):
            self.call('preview', 'accept', draft)

    def test_appearance_runtime_alone_preserves_ordinary_versions(self):
        runtime = self.project / 'runtime/appearance.js'
        runtime.parent.mkdir(exist_ok=True)
        shutil.copyfile(REPO / '.studio/runtime/appearance.js', runtime)
        self.assertIn('[data-hf-page]', runtime.read_text())
        self.assertFalse(module_texts.has_page_font_scope(self.project))
        plain = self.register()
        self.assertEqual(1, self.metadata(plain)['module_texts_version'])
        self.canvas()
        canvas = self.register()
        self.assertEqual(2, self.metadata(canvas)['module_texts_version'])
        self.open(canvas)
        self.call('preview', 'accept', canvas, '--confirm-embedded', 'S01')

    def test_runtime_discovered_pages_also_register_v3(self):
        self.canvas()
        self.collected = {**deepcopy(self.collected), 'page_fonts': {'coverage': True, 'missing': []}}
        draft = self.register()
        self.assertEqual(3, self.metadata(draft)['module_texts_version'])
        self.open(draft)
        self.call('preview', 'accept', draft, '--confirm-embedded', 'S01')
